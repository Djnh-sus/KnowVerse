// src/features/upload/marker-applier.js — Tầng 2 (Facade): Tái dựng nguyên văn câu hỏi & tài liệu từ chỉ số dòng AI nhẹ đánh dấu (lossless).
import {
  computeQuizDiagnostics,
  hasExplicitAnswerKeyHeading,
} from './structure-scanner.js';
import {
  recordCompactAnswerKey,
  applyCompactQuestionsChunk,
} from './marker/compact-quiz.js';
import { applyLegacyQuestionsChunk } from './marker/legacy-quiz.js';
export { applyScanMarkersToDoc } from './marker/doc-markers.js';

function collectChunkAnswerKeys(chunkEntries, hasExplicitKeyHeading) {
  let title = '';
  const byPartAnswerKey = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const globalAnswerKey = new Map();

  for (const entry of chunkEntries || []) {
    const res = entry?.result;
    if (!res) continue;
    if (!title && res.title) title = String(res.title).trim();
    const allowAiAnswerKey = hasExplicitKeyHeading || hasExplicitAnswerKeyHeading(entry?.lines);
    if (allowAiAnswerKey) {
      for (const k of res.answer_key || []) {
        recordCompactAnswerKey(k, byPartAnswerKey, globalAnswerKey);
      }
    }
  }

  const hasPartKeys =
    byPartAnswerKey.get('mcq').size > 0 ||
    byPartAnswerKey.get('tf').size > 0 ||
    byPartAnswerKey.get('short').size > 0;

  return { title, byPartAnswerKey, globalAnswerKey, hasPartKeys };
}

/**
 * Tái dựng danh sách câu hỏi từ các mảnh kết quả mode='scan' (hỗ trợ cả định dạng siêu gọn compact_questions lẫn object cũ)
 * và mảng dòng gốc từng mảnh (nguyên chữ gốc 100%, không mất ký tự dù AI nhận bản đồ skeleton rút gọn).
 */
export function applyScanMarkersToQuiz(
  chunkEntries,
  { externalAnswerKey = null, externalExplainKey = null, hasExplicitKeyHeading = false } = {}
) {
  const { title, byPartAnswerKey, globalAnswerKey, hasPartKeys } = collectChunkAnswerKeys(
    chunkEntries,
    hasExplicitKeyHeading
  );
  const questions = [];
  const warnings = [];
  const keyCtx = {
    byPartAnswerKey,
    globalAnswerKey,
    hasPartKeys,
    partCounters: { mcq: 0, tf: 0, short: 0 },
    externalAnswerKey,
    externalExplainKey,
  };

  for (const entry of chunkEntries || []) {
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    const res = entry?.result;
    if (!res) continue;

    // 1) Định dạng siêu gọn mới: compact_questions = ["qtype|stemStart-stemEnd|optSpec|answer|expStart-expEnd"]
    if (Array.isArray(res.compact_questions) && res.compact_questions.length > 0) {
      applyCompactQuestionsChunk(lines, res.compact_questions, keyCtx, questions);
      continue;
    }

    // 2) Fallback định dạng object cũ (res.questions)
    if (Array.isArray(res.questions)) {
      applyLegacyQuestionsChunk(lines, res.questions, keyCtx, questions);
    }
  }

  const diagnostics = computeQuizDiagnostics(questions, {
    source: 'ai_scan',
    answerKeyAppliedCount:
      globalAnswerKey.size +
      byPartAnswerKey.get('mcq').size +
      byPartAnswerKey.get('tf').size +
      byPartAnswerKey.get('short').size,
  });

  return {
    title,
    questions,
    unknownAnswerCount: diagnostics.missingAnswerCount,
    diagnostics,
    warnings: [...warnings, ...diagnostics.warnings],
  };
}
