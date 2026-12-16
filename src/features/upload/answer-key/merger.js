// src/features/upload/answer-key/merger.js — Ghép không phá hủy đáp án & lời giải từ AnswerKeySet vào danh sách questions[].
import { markdownToDoc } from '../../editor/markdown-bridge.js';
import { cleanHtmlToMarkdown } from '../html-cleaner.js';
import { LETTERS, parseTfAnswerString } from '../shared/quiz-tokens.js';
import { isPlaceholderKeyValue, normalizeShortAnswerValue, parseMcqLetter } from './key-set.js';

function questionHasAnswer(q) {
  if (!q) return false;
  if (q.qtype === 'mcq') return Number.isInteger(q.answer?.index);
  if (q.qtype === 'tf') {
    return Array.isArray(q.answer?.values) && q.answer.values.length === 4 && q.answer.values.every((v) => typeof v === 'boolean');
  }
  if (q.qtype === 'short') {
    return Array.isArray(q.answer?.accepted) && q.answer.accepted.some((s) => String(s || '').trim().length > 0);
  }
  return false;
}

function lookupFromKeySet(answerKeySet, partHint, qNum) {
  if (!answerKeySet) return '';
  if (typeof answerKeySet.lookup === 'function') return answerKeySet.lookup(partHint, qNum) || '';
  if (answerKeySet.answers instanceof Map) {
    return answerKeySet.answers.get(`${partHint}:${qNum}`) || answerKeySet.answers.get(`any:${qNum}`) || '';
  }
  return '';
}

function lookupExplainFromKeySet(answerKeySet, partHint, qNum) {
  if (!answerKeySet) return '';
  if (typeof answerKeySet.lookupExplain === 'function') return answerKeySet.lookupExplain(partHint, qNum) || '';
  if (answerKeySet.explains instanceof Map) {
    return answerKeySet.explains.get(`${partHint}:${qNum}`) || answerKeySet.explains.get(`any:${qNum}`) || '';
  }
  return '';
}

function applyRawAnswerToQuestion(q, part, rawAns, hadAnswerBefore) {
  if (!rawAns) return { applied: false, overwritten: false };
  if (part === 'mcq') {
    const letter = parseMcqLetter(rawAns);
    const optLen = Array.isArray(q.options) ? q.options.length : 4;
    const ansIdx = letter ? LETTERS.indexOf(letter) : -1;
    if (ansIdx >= 0 && ansIdx < optLen) {
      const overwritten = hadAnswerBefore && q.answer.index !== ansIdx;
      q.answer = { index: ansIdx };
      return { applied: true, overwritten };
    }
    return { applied: false, overwritten: false };
  }
  if (part === 'tf') {
    const vals = parseTfAnswerString(rawAns);
    if (vals && vals.some((v) => typeof v === 'boolean')) {
      const prev = Array.isArray(q.answer?.values) ? q.answer.values : [null, null, null, null];
      const nextVals = [0, 1, 2, 3].map((k) => (typeof vals[k] === 'boolean' ? vals[k] : prev[k] ?? null));
      const overwritten = hadAnswerBefore && JSON.stringify(prev) !== JSON.stringify(nextVals);
      q.answer = { values: nextVals };
      return { applied: true, overwritten };
    }
    return { applied: false, overwritten: false };
  }
  if (part === 'short') {
    const accepted = normalizeShortAnswerValue(rawAns)
      .split('|')
      .map((s) => s.trim())
      .filter((s) => s && !isPlaceholderKeyValue(s));
    if (accepted.length) {
      const prev = Array.isArray(q.answer?.accepted) ? q.answer.accepted.filter(Boolean) : [];
      const overwritten = hadAnswerBefore && JSON.stringify(prev) !== JSON.stringify(accepted);
      q.answer = { accepted };
      return { applied: true, overwritten };
    }
  }
  return { applied: false, overwritten: false };
}

/**
 * Ghép không phá hủy đáp án & lời giải từ AnswerKeySet vào danh sách questions[].
 * Khớp ưu tiên (partHint/qtype, sourceQNum) -> fallback thứ tự 1-based trong từng dạng (mcq / tf / short).
 */
export function mergeAnswerKeyIntoQuestions(questions, answerKeySet) {
  const list = Array.isArray(questions) ? questions : [];
  if (!list.length || !answerKeySet) {
    const missing = list.filter((q) => !questionHasAnswer(q)).length;
    return {
      questions: list.map((q) => ({ ...q })),
      matchedCount: 0,
      overwrittenCount: 0,
      missingAfterCount: missing,
      explainsAddedCount: 0,
    };
  }

  const partOrdinals = { mcq: 0, tf: 0, short: 0 };
  let matchedCount = 0;
  let overwrittenCount = 0;
  let explainsAddedCount = 0;

  const merged = list.map((origQ, idx) => {
    const q = {
      ...origQ,
      answer: origQ.answer ? { ...origQ.answer } : origQ.answer,
    };
    const part = ['mcq', 'tf', 'short'].includes(q.qtype) ? q.qtype : 'mcq';
    partOrdinals[part] += 1;

    const candidates = [];
    if (Number.isInteger(q.sourceQNum) && q.sourceQNum > 0) candidates.push(q.sourceQNum);
    if (!candidates.includes(partOrdinals[part])) candidates.push(partOrdinals[part]);
    if (!candidates.includes(idx + 1)) candidates.push(idx + 1);

    let rawAns = '';
    let matchedNum = null;
    for (const num of candidates) {
      const hit = lookupFromKeySet(answerKeySet, part, num);
      if (hit) {
        rawAns = hit;
        matchedNum = num;
        break;
      }
    }

    const hadAnswerBefore = questionHasAnswer(q);
    const { applied, overwritten } = applyRawAnswerToQuestion(q, part, rawAns, hadAnswerBefore);
    if (overwritten) overwrittenCount += 1;
    if (applied) matchedCount += 1;

    if (!q.explain) {
      const expNum = matchedNum || candidates[0];
      let expStr = lookupExplainFromKeySet(answerKeySet, part, expNum);
      if (!expStr && candidates[1] && candidates[1] !== expNum) {
        expStr = lookupExplainFromKeySet(answerKeySet, part, candidates[1]);
      }
      if (expStr) {
        q.explain = markdownToDoc(cleanHtmlToMarkdown(expStr, { inline: false }));
        explainsAddedCount += 1;
      }
    }

    return q;
  });

  const missingAfterCount = merged.filter((q) => !questionHasAnswer(q)).length;
  return {
    questions: merged,
    matchedCount,
    overwrittenCount,
    missingAfterCount,
    explainsAddedCount,
  };
}
