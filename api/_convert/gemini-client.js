// api/_convert/gemini-client.js — Xây dựng chuỗi model dự phòng, cấu hình thinking và gọi Gemini API.
import { DEFAULT_SCAN_FALLBACKS, DEFAULT_FORMAT_FALLBACKS } from './constants.js';

export function buildThinkingConfig(modelName, mode) {
  const lower = String(modelName || '').toLowerCase();
  if (lower.includes('gemini-2.5')) {
    return { thinkingBudget: 0 };
  }
  if (lower.includes('flash-lite')) {
    return { thinkingLevel: 'minimal' };
  }
  // gemini-3.x-flash hỗ trợ low/medium/high (không hỗ trợ minimal)
  return { thinkingLevel: 'low' };
}

export function buildModelCandidates(mode, primaryLite, primaryDeep) {
  const rawList =
    mode === 'scan'
      ? [primaryLite, ...DEFAULT_SCAN_FALLBACKS]
      : [primaryDeep, ...DEFAULT_FORMAT_FALLBACKS];
  const seen = new Set();
  const out = [];
  for (const name of rawList) {
    const clean = String(name || '').trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

export async function callGeminiOnce({
  apiKey,
  model,
  mode,
  kind = '',
  systemInstruction,
  userPrompt,
  responseSchema,
  timeoutMs,
  includeThinking = true,
  externalSignal = null,
}) {
  if (externalSignal?.aborted) {
    return { ok: false, status: 499, errStatus: 'ABORTED', errMsg: '', timeout: false, canceled: true };
  }
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const generationConfig = {
    responseMimeType: 'application/json',
    responseSchema,
    temperature: kind === 'quiz' || mode === 'dedupe_verify' ? 0 : mode === 'scan' ? 0.1 : 0.2,
    maxOutputTokens: 8192,
  };
  if (includeThinking) {
    generationConfig.thinkingConfig = buildThinkingConfig(model, mode);
  }

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const gRes = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig,
      }),
    });

    if (!gRes.ok) {
      let errStatus = '';
      let errMsg = '';
      try {
        const errJson = await gRes.json();
        errStatus = String(errJson?.error?.status || '').slice(0, 48);
        errMsg = String(errJson?.error?.message || '').slice(0, 140);
      } catch {
        // Không đọc được chi tiết lỗi JSON
      }
      return { ok: false, status: gRes.status, errStatus, errMsg, timeout: false, canceled: false };
    }

    const gJson = await gRes.json();
    const rawText = gJson?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!rawText || typeof rawText !== 'string') {
      return { ok: false, status: 502, errStatus: 'EMPTY_OUTPUT', errMsg: '', timeout: false, canceled: false };
    }
    return { ok: true, status: 200, rawText, canceled: false };
  } catch (err) {
    const canceled = Boolean(externalSignal?.aborted);
    const isTimeout = !canceled && err?.name === 'AbortError';
    return {
      ok: false,
      status: canceled ? 499 : isTimeout ? 504 : 502,
      errStatus: canceled ? 'ABORTED' : isTimeout ? 'TIMEOUT' : 'FETCH_ERROR',
      errMsg: String(err?.message || '').slice(0, 120),
      timeout: isTimeout,
      canceled,
    };
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function callGeminiWithThinkingFallback({
  apiKey,
  model,
  mode,
  kind = '',
  systemInstruction,
  userPrompt,
  responseSchema,
  timeoutCapMs,
  fallbackTimeoutCapMs = timeoutCapMs,
  getRemainingMs = null,
  minRemainingMs = 2000,
  externalSignal = null,
  shouldStop = null,
}) {
  const rem1 = typeof getRemainingMs === 'function' ? getRemainingMs() : timeoutCapMs;
  let callRes = await callGeminiOnce({
    apiKey,
    model,
    mode,
    kind,
    systemInstruction,
    userPrompt,
    responseSchema,
    timeoutMs: Math.min(timeoutCapMs, rem1),
    includeThinking: true,
    externalSignal,
  });

  if (shouldStop?.() || callRes.canceled || externalSignal?.aborted) {
    return callRes;
  }

  if (!callRes.ok && callRes.status === 400 && /thinking/i.test(callRes.errMsg || '')) {
    const rem2 = typeof getRemainingMs === 'function' ? getRemainingMs() : fallbackTimeoutCapMs;
    if (rem2 >= minRemainingMs) {
      callRes = await callGeminiOnce({
        apiKey,
        model,
        mode,
        kind,
        systemInstruction,
        userPrompt,
        responseSchema,
        timeoutMs: Math.min(fallbackTimeoutCapMs, rem2),
        includeThinking: false,
        externalSignal,
      });
    }
  }

  return callRes;
}
