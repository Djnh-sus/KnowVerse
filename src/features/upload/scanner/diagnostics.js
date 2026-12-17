// src/features/upload/scanner/diagnostics.js — Khung bao câu hỏi cho AI, kiểm tra thiếu đáp án & chẩn đoán bộ đề.
import { isAnswerKeyHeadingLine } from '../answer-key/key-set.js';

export function hasExplicitAnswerKeyHeading(lines) {
  if (!Array.isArray(lines) || !lines.length) return false;
  return lines.some((ln) => isAnswerKeyHeadingLine(String(ln || '').trim()));
}

export function wrapQuestionEnvelope(text, { idx = 1, key = '' } = {}) {
  const safeKey = String(key || '').replace(/["\r\n<>]/g, '');
  const keyAttr = safeKey ? ` key="${safeKey}"` : '';
  return `<<<KV_Q idx="${idx}"${keyAttr}>>>\n${String(text || '').trim()}\n<<</KV_Q>>>`;
}

export function wrapQuestionsForAi(items) {
  if (!Array.isArray(items) || !items.length) return '';
  return items
    .map((item, i) => {
      if (typeof item === 'string') return wrapQuestionEnvelope(item, { idx: i + 1 });
      const body = typeof item?.text === 'string' ? item.text : JSON.stringify(item?.payload ?? item);
      return wrapQuestionEnvelope(body, { idx: item?.idx || i + 1, key: item?.key || '' });
    })
    .join('\n\n');
}

export function unwrapQuestionEnvelopes(text) {
  const src = String(text || '');
  const out = [];
  const re = /<<<KV_Q\s+idx="(\d+)"(?:\s+key="([^"]*)")?>>>\s*\n([\s\S]*?)\n<<<\/KV_Q>>>/g;
  let m;
  while ((m = re.exec(src)) !== null) {
    out.push({ idx: Number(m[1]), key: m[2] || '', body: m[3].trim() });
  }
  return out;
}

export function isQuestionMissingAnswer(q) {
  if (!q) return true;
  if (q.qtype === 'mcq') return !Number.isInteger(q.answer?.index);
  if (q.qtype === 'tf') {
    return (
      !Array.isArray(q.answer?.values) ||
      q.answer.values.some((v) => typeof v !== 'boolean') ||
      !Array.isArray(q.options) ||
      q.options.length !== 4 ||
      q.options.some((o) => !String(o || '').trim())
    );
  }
  if (q.qtype === 'short') {
    return !Array.isArray(q.answer?.accepted) || !q.answer.accepted.some((s) => String(s || '').trim().length > 0);
  }
  return true;
}

export function computeQuizDiagnostics(questions, extra = {}) {
  const list = Array.isArray(questions) ? questions : [];
  let mcq = 0;
  let tf = 0;
  let short = 0;
  let missingAnswerCount = 0;
  let oversizedOptionCount = 0;
  const questionIssues = [];

  for (let i = 0; i < list.length; i += 1) {
    const q = list[i];
    if (q.qtype === 'mcq') mcq += 1;
    else if (q.qtype === 'tf') tf += 1;
    else short += 1;

    const missing = isQuestionMissingAnswer(q);
    const oversized = Array.isArray(q.options) && q.options.some((o) => String(o || '').length > 260);
    if (missing) missingAnswerCount += 1;
    if (oversized) oversizedOptionCount += 1;
    if (missing || oversized) {
      questionIssues.push({ index: i, missing, oversized });
    }
  }

  const skippedEssayCount = Number(extra.skippedEssayCount) || 0;
  const mathtypeWarnings = Array.isArray(extra.mathtypeWarnings) ? extra.mathtypeWarnings : [];
  const warnings = [];
  if (missingAnswerCount > 0) {
    warnings.push(`${missingAnswerCount}/${list.length} câu chưa có đáp án.`);
  }
  if (oversizedOptionCount > 0) {
    warnings.push(`${oversizedOptionCount} câu có phương án dài bất thường, nên quét lại cấu trúc bằng AI.`);
  }
  if (skippedEssayCount > 0) {
    warnings.push(`Đã bỏ qua ${skippedEssayCount} câu tự luận.`);
  }
  if (mathtypeWarnings.length > 0) {
    warnings.push(`${mathtypeWarnings.length} công thức MathType cần kiểm tra lại.`);
  }

  const confidence =
    list.length === 0
      ? 'low'
      : oversizedOptionCount > 0 || (short === list.length && list.length === 1)
        ? 'low'
        : missingAnswerCount > 0
          ? 'medium'
          : 'high';

  return {
    total: list.length,
    mcq,
    tf,
    short,
    missingAnswerCount,
    oversizedOptionCount,
    skippedEssayCount,
    mathtypeWarnings,
    questionIssues,
    answerKeyAppliedCount: extra.answerKeyAppliedCount || 0,
    explainAppliedCount: extra.explainAppliedCount || 0,
    source: extra.source || 'local_text',
    confidence,
    warnings,
  };
}

/**
 * Đề xuất có nên bật AI nhẹ quét cấu trúc (Flash-Lite) không.
 */
export function shouldRecommendAiScan(scanResult, rawText, kind) {
  const len = String(rawText || '').trim().length;
  if (!len) return { recommended: false, reason: '' };

  if (kind === 'quiz') {
    const qs = scanResult?.questions || [];
    const diag = scanResult?.diagnostics;
    if (diag?.source === 'json_quiz') return { recommended: false, reason: '' };
    if (len > 450 && qs.length <= 1) {
      return { recommended: true, reason: 'Văn bản dài nhưng chỉ tách được 1 câu, nên quét lại cấu trúc bằng AI.' };
    }
    if (diag?.oversizedOptionCount > 0) {
      return { recommended: true, reason: 'Có phương án dài bất thường, nên dùng AI tách lại câu hỏi và đáp án.' };
    }
    if (qs.length > 0 && diag?.short === qs.length && /[A-D][.)]\s+/i.test(rawText)) {
      return { recommended: true, reason: 'Phát hiện ký hiệu A/B/C/D chưa tách đúng định dạng, nên quét lại cấu trúc bằng AI.' };
    }
    return { recommended: false, reason: '' };
  }

  const hasMarkdownStruct = /^#{2,3}\s+|^\s*[-*+]\s+|^\s*\d+\.\s+/m.test(rawText);
  if (len > 500 && !hasMarkdownStruct) {
    return { recommended: true, reason: 'Văn bản chưa phân chia đề mục, có thể dùng AI đánh dấu cấu trúc.' };
  }
  return { recommended: false, reason: '' };
}
