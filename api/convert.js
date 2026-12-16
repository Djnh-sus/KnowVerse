// api/convert.js — Vercel Serverless Function điều phối 4 chế độ AI (subject_visuals, dedupe_verify, scan, format).
// Bảo mật: KHÔNG đặt khóa ở frontend, KHÔNG bật CORS mở, KHÔNG log văn bản người dùng hay khóa bí mật.
import { sendJson, isSameOrigin, readJsonBody, extractBearer } from './_server-utils.js';
import {
  MAX_BODY_BYTES,
  MAX_TEXT_CHARS,
  DEFAULT_FORMAT_MODEL,
  DEFAULT_SCAN_MODEL,
  ALLOWED_KINDS,
  ALLOWED_MODES,
  clipStr,
  escapeClosingPromptTag,
  isLikelyRawJsonText,
} from './_convert/constants.js';
import { buildModelCandidates } from './_convert/gemini-client.js';
import { raceGeminiCandidates } from './_convert/hedged-race.js';
import { fetchTakeQuotaWithRetry, refundQuotaBestEffort } from './_convert/supabase-quota.js';
import {
  buildScanSystemInstruction,
  buildScanResponseSchema,
  buildFormatSystemInstruction,
  buildFormatResponseSchema,
} from './_convert/prompts-schemas.js';
import { handleSubjectVisualsRequest } from './_convert/subject-visuals.js';
import { handleDedupeVerifyRequest } from './_convert/dedupe-verify.js';

function buildConvertUserPrompt(promptBodyText, context, part) {
  const safeCtx = [];
  if (context?.subject) safeCtx.push(`Môn: ${escapeClosingPromptTag(clipStr(context.subject, 80), 'tai_lieu')}`);
  if (context?.grade) safeCtx.push(`Khối: ${clipStr(context.grade, 10)}`);
  if (context?.lesson) safeCtx.push(`Bài học: ${escapeClosingPromptTag(clipStr(context.lesson, 160), 'tai_lieu')}`);
  if (part?.index && part?.total) safeCtx.push(`Phần ${Number(part.index)}/${Number(part.total)}`);

  const safePromptBody = escapeClosingPromptTag(promptBodyText, 'tai_lieu');
  return [
    safeCtx.length ? `Ngữ cảnh: ${safeCtx.join(' · ')}` : '',
    '<tai_lieu>',
    safePromptBody,
    '</tai_lieu>',
  ]
    .filter(Boolean)
    .join('\n');
}

export default async function handler(req, res) {
  const startedAt = Date.now();
  const clientAbort = new AbortController();
  const onResClose = () => {
    if (!res.writableEnded) clientAbort.abort();
  };
  res.on?.('close', onResClose);

  try {
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'bad_request' });
    if (!isSameOrigin(req)) return sendJson(res, 403, { error: 'forbidden' });

    const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
    if (!contentType.includes('application/json')) return sendJson(res, 400, { error: 'bad_request' });

    const env = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      GEMINI_MODEL: process.env.GEMINI_MODEL || DEFAULT_FORMAT_MODEL,
      GEMINI_LITE_MODEL: process.env.GEMINI_LITE_MODEL || DEFAULT_SCAN_MODEL,
      SUPABASE_URL: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY || process.env.VITE_SUPABASE_PUBLISHABLE_KEY,
    };
    if (!env.GEMINI_API_KEY || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
      console.error('[api/convert] server_misconfigured', { ms: Date.now() - startedAt });
      return sendJson(res, 500, { error: 'server_misconfigured' });
    }

    const bodyParsed = await readJsonBody(req, MAX_BODY_BYTES);
    if (bodyParsed.error === 'too_large') return sendJson(res, 413, { error: 'too_large' });
    if (bodyParsed.error || !bodyParsed.data) return sendJson(res, 400, { error: 'bad_request' });

    const { kind, mode: rawMode, text, part, context } = bodyParsed.data;
    const modeCtx = { req, res, bodyData: bodyParsed.data, startedAt, clientAbortSignal: clientAbort.signal, ...env };
    if (rawMode === 'subject_visuals') return await handleSubjectVisualsRequest(modeCtx);
    if (rawMode === 'dedupe_verify') return await handleDedupeVerifyRequest(modeCtx);

    const mode = ALLOWED_MODES.has(rawMode) ? rawMode : 'format';
    if (!ALLOWED_KINDS.has(kind) || typeof text !== 'string' || !text.trim()) {
      return sendJson(res, 400, { error: 'bad_request' });
    }
    if (text.length > MAX_TEXT_CHARS) return sendJson(res, 413, { error: 'too_large' });

    const token = extractBearer(req);
    if (!token) return sendJson(res, 401, { error: 'unauthorized' });

    const sbBase = env.SUPABASE_URL.replace(/\/+$/, '');
    const sbHeaders = { apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` };
    const quotaRes = await fetchTakeQuotaWithRetry(sbBase, sbHeaders);
    if (!quotaRes.ok) {
      if (quotaRes.logTag) {
        console.error(`[api/convert] ${quotaRes.logTag}`, {
          ...(quotaRes.httpStatus ? { status: quotaRes.httpStatus } : {}),
          ms: Date.now() - startedAt,
        });
      }
      return sendJson(res, quotaRes.status, { error: quotaRes.error });
    }

    const quotaInfo = quotaRes.data;
    const quotaUserId = quotaInfo?.user_id || null;
    const shouldRefund = Boolean(!quotaInfo?.unlimited && quotaUserId);
    const publicQuota = quotaInfo && typeof quotaInfo === 'object' ? { ...quotaInfo } : quotaInfo;
    if (publicQuota && 'user_id' in publicQuota) delete publicQuota.user_id;

    if (clientAbort.signal.aborted) return;

    const effectiveMode = mode === 'scan' && isLikelyRawJsonText(text) ? 'format' : mode;
    const candidates = buildModelCandidates(effectiveMode, env.GEMINI_LITE_MODEL, env.GEMINI_MODEL);
    const normalizedLines = text.replace(/\r\n?/g, '\n').split('\n');
    const promptBodyText =
      effectiveMode === 'scan' ? normalizedLines.map((ln, idx) => `L${idx + 1} | ${ln}`).join('\n') : text;
    const userPrompt = buildConvertUserPrompt(promptBodyText, context, part);
    const systemInstruction =
      effectiveMode === 'scan' ? buildScanSystemInstruction(kind) : buildFormatSystemInstruction(kind);
    const responseSchema =
      effectiveMode === 'scan' ? buildScanResponseSchema(kind) : buildFormatResponseSchema(kind);

    const failAndRefund = async (status, errorCode, logTag, meta = {}) => {
      console.error(`[api/convert] ${logTag}`, { mode: effectiveMode, ms: Date.now() - startedAt, ...meta });
      if (shouldRefund) await refundQuotaBestEffort(sbBase, quotaUserId);
      return sendJson(res, status, { error: errorCode });
    };

    const raceRes = await raceGeminiCandidates({
      candidates,
      apiKey: env.GEMINI_API_KEY,
      effectiveMode,
      kind,
      lineCount: normalizedLines.length,
      systemInstruction,
      userPrompt,
      responseSchema,
      startedAt,
      clientAbortSignal: clientAbort.signal,
    });

    if (raceRes.aborted || clientAbort.signal.aborted) return;
    if (raceRes.ok) {
      return sendJson(res, 200, {
        ok: true,
        kind,
        mode: effectiveMode,
        model: raceRes.model,
        result: raceRes.result,
        quota: publicQuota,
      });
    }

    const { lastFailure, allOverloaded, allTimeout, sawOverload } = raceRes;
    if (allTimeout && lastFailure?.status === 504) {
      return await failAndRefund(504, 'timeout', 'timeout', lastFailure || {});
    }
    if (allOverloaded && sawOverload) {
      return await failAndRefund(503, 'ai_overloaded', 'gemini_overloaded', lastFailure || {});
    }
    return await failAndRefund(502, 'ai_failed', 'gemini_all_failed', lastFailure || {});
  } finally {
    res.off?.('close', onResClose);
  }
}
