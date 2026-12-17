// src/features/editor/composer-tools/ai-client.js — Gọi API /api/convert tuần tự theo từng phần kèm retry, abort & ghép đáp án ngoài.
import { translateError } from '../../../app/errors.js';
import { chunkText, MAX_TOTAL_CHARS } from '../../upload/file-extract.js';
import { maskKvImagesForAi, restoreKvImagesInAiResult } from '../../upload/image-import.js';
import { buildSkeletonTextForScan, chunkQuizByQuestions } from './ai-chunker.js';

const KEY_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function formatAnswerKeyValueForLookup(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    if (Number.isInteger(val.index)) return KEY_LETTERS[val.index] || '';
    if (Array.isArray(val.values)) {
      const joined = val.values.map((v) => (v === true ? 'Đ' : v === false ? 'S' : '?')).join('');
      return /[ĐS]/.test(joined) ? joined : '';
    }
    if (Array.isArray(val.accepted)) {
      return val.accepted.map((s) => String(s || '').trim()).filter(Boolean).join(' | ');
    }
    if (typeof val.raw === 'string') return val.raw.trim();
    if (typeof val.value === 'string') return val.value.trim();
  }
  return '';
}

function lookupFromKeyObject(keyObj, partHint, qNum, { isExplain = false } = {}) {
  if (!keyObj) return '';
  if (typeof keyObj.lookup === 'function') {
    const hit = keyObj.lookup(partHint, qNum);
    return typeof hit === 'string' ? hit : formatAnswerKeyValueForLookup(hit);
  }
  const map = isExplain
    ? keyObj.explains instanceof Map
      ? keyObj.explains
      : keyObj instanceof Map
        ? keyObj
        : null
    : keyObj.answers instanceof Map
      ? keyObj.answers
      : keyObj instanceof Map
        ? keyObj
        : null;
  if (!map || map.size === 0) return '';

  const num = Number(qNum);
  const candidates = [];
  if (partHint && Number.isFinite(num)) {
    candidates.push(`${partHint}:${num}`, `${partHint}_${num}`, `${partHint}-${num}`);
  }
  if (Number.isFinite(num)) {
    candidates.push(`all:${num}`, `global:${num}`, `any:${num}`, String(num), num);
  }
  for (const k of candidates) {
    if (map.has(k)) {
      const found = map.get(k);
      const formatted = isExplain ? String(found || '').trim() : formatAnswerKeyValueForLookup(found);
      if (formatted) return formatted;
    }
  }
  return '';
}

function mergeExternalKeyLookups(primary, secondary, opts = {}) {
  if (!primary && !secondary) return null;
  if (!primary && typeof secondary?.lookup === 'function') return secondary;
  if (!secondary && typeof primary?.lookup === 'function') return primary;
  return {
    lookup(partHint, qNum) {
      const first = lookupFromKeyObject(primary, partHint, qNum, opts);
      if (first) return first;
      return lookupFromKeyObject(secondary, partHint, qNum, opts);
    },
  };
}

function sleepWithAbort(signal, ms) {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(tid);
      resolve();
    };
    const tid = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

function mapStatusToErrorCode(status, respError) {
  if (respError) return respError;
  if (status === 429) return 'quota_ai_reached';
  if (status === 401) return 'unauthorized';
  if (status === 403) return 'banned';
  if (status === 503) return 'ai_overloaded';
  if (status === 504) return 'timeout';
  return 'ai_failed';
}

function isHardStopStatus(status, code) {
  return (
    status === 401 ||
    status === 403 ||
    status === 429 ||
    code === 'quota_ai_reached' ||
    code === 'unauthorized' ||
    code === 'banned'
  );
}

function isTransientStatus(status, code) {
  return status === 503 || status === 504 || code === 'ai_overloaded' || code === 'timeout';
}

async function requestChunkWithRetry({
  chunkStr,
  chunkIndex,
  totalChunks,
  mode,
  selectedKind,
  selectedSubject,
  lessonTitle,
  token,
  abortCtrl,
  onQuota,
}) {
  const { maskedText, tokenToMarkdown } = maskKvImagesForAi(chunkStr);
  const payloadText = mode === 'scan' ? buildSkeletonTextForScan(maskedText) : maskedText;
  let lastCode = 'ai_failed';
  let lastErr = null;
  let hardStop = false;
  let aborted = false;

  // Tự thử lại tối đa 1 lần cho lỗi quá tải/timeout tạm thời (503/504) để không đánh rơi 1 phần giữa chừng
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (attempt > 0) {
      await sleepWithAbort(abortCtrl.signal, 1200);
      if (abortCtrl.signal.aborted) {
        return { ok: false, aborted: true, hardStop: true, err: lastErr, code: lastCode };
      }
    }
    try {
      const reqBody = {
        kind: selectedKind,
        mode,
        text: payloadText,
        part: { index: chunkIndex + 1, total: totalChunks },
        context: {
          subject: selectedSubject?.name || '',
          grade: selectedSubject?.grade_id || undefined,
          lesson: lessonTitle || undefined,
        },
      };
      const res = await fetch('/api/convert', {
        method: 'POST',
        signal: abortCtrl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(reqBody),
      });
      const resp = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastCode = mapStatusToErrorCode(res.status, resp?.error);
        lastErr = new Error(lastCode);
        if (isHardStopStatus(res.status, lastCode)) {
          hardStop = true;
          break;
        }
        if (attempt === 0 && isTransientStatus(res.status, lastCode)) {
          continue;
        }
        break;
      }

      if (resp.quota) onQuota?.(resp.quota);
      const restoredResult =
        tokenToMarkdown.size > 0 ? restoreKvImagesInAiResult(resp.result, tokenToMarkdown) : resp.result;
      return {
        ok: true,
        aborted: false,
        hardStop: false,
        entry: {
          chunkIndex,
          result: restoredResult,
          mode: resp.mode || mode,
          // Luôn giữ dòng gốc đầy đủ (không bị rút gọn) để marker-applier tái dựng nguyên văn 100%
          lines: chunkStr.replace(/\r\n?/g, '\n').split('\n'),
          model: resp.model || '',
        },
      };
    } catch (err) {
      if (abortCtrl.signal.aborted) {
        aborted = true;
        hardStop = true;
        break;
      }
      if (/failed to fetch|networkerror|load failed/i.test(String(err?.message || ''))) {
        console.warn(
          `[KV_AI] Lỗi kết nối /api/convert (phần ${chunkIndex + 1}/${totalChunks}, lần ${attempt + 1}):`,
          err?.message || err
        );
        lastCode = 'ai_network_error';
        lastErr = new Error('ai_network_error');
      } else {
        lastErr = err;
      }
      if (attempt === 0) continue;
    }
  }

  return { ok: false, aborted, hardStop, err: lastErr, code: lastCode };
}

function buildEmptyResult({
  mode,
  missingAuth = false,
  truncatedChars = 0,
  externalAnswerKey = null,
  externalExplainKey = null,
  hasExplicitKeyHeading = false,
  sourceUnitsByKey = new Map(),
}) {
  return {
    okEntries: [],
    okResults: [],
    mode,
    failed: [],
    missingAuth,
    truncatedChars,
    aborted: false,
    externalAnswerKey,
    externalExplainKey,
    hasExplicitKeyHeading,
    sourceUnitsByKey,
  };
}

export async function runAiConvertChunks({
  sb,
  rawText,
  customChunks = null,
  selectedKind,
  selectedSubject,
  lessonTitle,
  aiMode = 'scan',
  externalAnswerKey: presetAnswerKey = null,
  externalExplainKey: presetExplainKey = null,
  abortCtrl,
  onProgress,
  onQuota,
}) {
  const hasCustom = Array.isArray(customChunks) && customChunks.length > 0;
  const raw = String(rawText || '').trim();
  const initialAnswerKey = mergeExternalKeyLookups(presetAnswerKey, null, { isExplain: false });
  const initialExplainKey = mergeExternalKeyLookups(presetExplainKey, null, { isExplain: true });

  if ((!hasCustom && !raw) || selectedKind === 'artifact') {
    return buildEmptyResult({
      mode: aiMode,
      externalAnswerKey: initialAnswerKey,
      externalExplainKey: initialExplainKey,
      hasExplicitKeyHeading: Boolean(presetAnswerKey),
    });
  }

  const mode = aiMode === 'format' ? 'format' : 'scan';
  const truncatedChars = hasCustom ? 0 : Math.max(0, raw.length - MAX_TOTAL_CHARS);
  const trimmed = truncatedChars > 0 ? raw.slice(0, MAX_TOTAL_CHARS) : raw;

  let chunks = [];
  let externalAnswerKey = initialAnswerKey;
  let externalExplainKey = initialExplainKey;
  let hasExplicitKeyHeading = Boolean(presetAnswerKey);
  let sourceUnitsByKey = new Map();

  if (hasCustom) {
    chunks = customChunks;
  } else if (selectedKind === 'quiz') {
    const split = chunkQuizByQuestions(trimmed, { mode });
    chunks = split.chunks;
    externalAnswerKey = mergeExternalKeyLookups(presetAnswerKey, split.externalAnswerKey, { isExplain: false });
    externalExplainKey = mergeExternalKeyLookups(presetExplainKey, split.externalExplainKey, { isExplain: true });
    hasExplicitKeyHeading = Boolean(split.hasExplicitKeyHeading || presetAnswerKey);
    sourceUnitsByKey = split.sourceUnitsByKey || new Map();
  } else {
    const maxChunk = mode === 'scan' ? 12000 : 4500;
    const maxParts = mode === 'scan' ? 5 : 12;
    chunks = chunkText(trimmed, maxChunk, maxParts);
  }

  if (!chunks.length) {
    return buildEmptyResult({
      mode,
      truncatedChars,
      externalAnswerKey,
      externalExplainKey,
      hasExplicitKeyHeading,
      sourceUnitsByKey,
    });
  }

  let token = '';
  try {
    const { data: sessData } = await sb.auth.getSession();
    token = sessData?.session?.access_token || '';
  } catch (err) {
    console.warn('[KV_AI] Không đọc được phiên đăng nhập:', err?.message || err);
  }
  if (!token) {
    return buildEmptyResult({
      mode,
      missingAuth: true,
      truncatedChars,
      externalAnswerKey,
      externalExplainKey,
      hasExplicitKeyHeading,
      sourceUnitsByKey,
    });
  }

  const entries = new Array(chunks.length).fill(null);
  const failed = [];
  let aborted = false;
  let consecutiveFailures = 0;

  for (let i = 0; i < chunks.length; i += 1) {
    if (abortCtrl.signal.aborted) {
      aborted = true;
      break;
    }
    if (i > 0) {
      await sleepWithAbort(abortCtrl.signal, 250);
      if (abortCtrl.signal.aborted) {
        aborted = true;
        break;
      }
    }

    onProgress?.(i + 1, chunks.length, Math.round(((i + 0.35) / chunks.length) * 100), {
      index: i,
      total: chunks.length,
      status: 'active',
    });

    const outcome = await requestChunkWithRetry({
      chunkStr: chunks[i],
      chunkIndex: i,
      totalChunks: chunks.length,
      mode,
      selectedKind,
      selectedSubject,
      lessonTitle,
      token,
      abortCtrl,
      onQuota,
    });

    if (outcome.ok) {
      consecutiveFailures = 0;
      entries[i] = outcome.entry;
      onProgress?.(i + 1, chunks.length, Math.round(((i + 1) / chunks.length) * 100), {
        index: i,
        total: chunks.length,
        status: 'done',
      });
      continue;
    }

    if (outcome.aborted) {
      aborted = true;
      break;
    }

    onProgress?.(i + 1, chunks.length, Math.round(((i + 1) / chunks.length) * 100), {
      index: i,
      total: chunks.length,
      status: 'error',
    });
    failed.push(translateError(outcome.err || new Error(outcome.code)));
    consecutiveFailures += 1;
    if (outcome.hardStop || consecutiveFailures >= 2) break;
  }

  const okEntries = entries.filter(Boolean);
  const resolvedMode = okEntries.length > 0 && okEntries.every((e) => e.mode === 'format') ? 'format' : mode;
  return {
    okEntries,
    okResults: okEntries.map((e) => e.result),
    mode: resolvedMode,
    failed,
    missingAuth: false,
    truncatedChars,
    aborted,
    externalAnswerKey,
    externalExplainKey,
    hasExplicitKeyHeading,
    sourceUnitsByKey,
  };
}
