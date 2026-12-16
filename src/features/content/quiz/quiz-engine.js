// src/features/content/quiz/quiz-engine.js — Lõi thuần của Quiz: trộn câu, chọn câu theo hạn mức, chấm điểm và thống kê (không đụng DOM).
import { selectDiverseQuestions } from '../../upload/question-fingerprint.js';
import { QUIZ_TYPE_ORDER, countQuestionsByType, normalizeTypeQuotas } from '../../editor/quiz-type-quota-modal.js';

export const QUIZ_TYPE_LABELS = Object.freeze({
  mcq: 'Trắc nghiệm',
  tf: 'Đúng/Sai',
  short: 'Trả lời ngắn',
});

export function shuffle(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function normalizeShortText(str) {
  return String(str ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function formatSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function resolveQuestionType(q) {
  return q?.qtype === 'tf' || q?.qtype === 'short' ? q.qtype : 'mcq';
}

function pickFromPool(poolItems, takeCount, { dedupe, shouldShuffleQ, preferNewest }) {
  const safeTake = Math.max(1, Math.min(poolItems.length, Math.floor(Number(takeCount) || poolItems.length)));
  if (dedupe) {
    const ordered = shouldShuffleQ && !preferNewest ? shuffle(poolItems) : [...poolItems];
    const diverse = selectDiverseQuestions(ordered, { limit: safeTake, preferNewest: Boolean(preferNewest) });
    return shouldShuffleQ && preferNewest ? shuffle(diverse) : diverse;
  }
  const ordered = shouldShuffleQ ? shuffle(poolItems) : [...poolItems];
  return ordered.slice(0, safeTake);
}

function selectByQuotas(list, normQuotas, pickOpts) {
  const buckets = { mcq: [], tf: [], short: [] };
  for (const q of list) buckets[resolveQuestionType(q)].push(q);
  const selected = [];
  for (const qtype of QUIZ_TYPE_ORDER) {
    const take = normQuotas[qtype] || 0;
    if (take <= 0 || !buckets[qtype].length) continue;
    selected.push(...pickFromPool(buckets[qtype], take, pickOpts));
  }
  return selected;
}

function selectByCount(list, count, pickOpts) {
  const parsedCount = Number(count);
  const safeCount =
    Number.isFinite(parsedCount) && parsedCount > 0
      ? Math.max(1, Math.min(list.length, Math.floor(parsedCount)))
      : list.length;
  return pickFromPool(list, safeCount, pickOpts);
}

function attachDisplayOptions(q, shouldShuffleOpt) {
  const keepOrder = !shouldShuffleOpt || q.no_shuffle;
  if (q.qtype === 'mcq' && Array.isArray(q.options)) {
    const indexed = q.options.map((opt, origIdx) => ({ opt, origIdx }));
    return { ...q, displayOpts: keepOrder ? indexed : shuffle(indexed), displayTfOpts: null };
  }
  if (q.qtype === 'tf' && Array.isArray(q.options)) {
    const indexed = q.options.slice(0, 4).map((opt, origIdx) => ({ opt, origIdx }));
    return { ...q, displayOpts: null, displayTfOpts: keepOrder ? indexed : shuffle(indexed) };
  }
  return { ...q, displayOpts: null, displayTfOpts: null };
}

export function prepareRunQuestions(
  rawQuestions,
  {
    count = null,
    typeQuotas = null,
    shuffleQuestions = true,
    shuffleOptions = undefined,
    dedupe = false,
    preferNewest = false,
  } = {}
) {
  const list = Array.isArray(rawQuestions) ? rawQuestions : [];
  if (!list.length) return [];

  const shouldShuffleQ = Boolean(shuffleQuestions);
  const shouldShuffleOpt = typeof shuffleOptions === 'boolean' ? shuffleOptions : shouldShuffleQ;
  const normQuotas = normalizeTypeQuotas(typeQuotas, countQuestionsByType(list));
  const pickOpts = { dedupe, shouldShuffleQ, preferNewest };

  const selected = normQuotas ? selectByQuotas(list, normQuotas, pickOpts) : selectByCount(list, count, pickOpts);
  return selected.map((q) => attachDisplayOptions(q, shouldShuffleOpt));
}

function gradeMcq(q, userResp) {
  const correctIdx = Number(q.answer?.index);
  const chosenOrig = userResp && typeof userResp.origIndex === 'number' ? userResp.origIndex : null;
  const ok = chosenOrig !== null && chosenOrig === correctIdx;
  return {
    points: ok ? 1 : 0,
    is_correct: ok,
    dbResponse: chosenOrig !== null ? { index: chosenOrig } : null,
  };
}

function gradeTf(q, userResp) {
  const expected = Array.isArray(q.answer?.values) ? q.answer.values : [];
  const chosen = Array.isArray(userResp?.values) ? userResp.values : [null, null, null, null];
  let rightCount = 0;
  for (let i = 0; i < 4; i += 1) {
    if (typeof chosen[i] === 'boolean' && typeof expected[i] === 'boolean' && chosen[i] === expected[i]) {
      rightCount += 1;
    }
  }
  return {
    points: Math.round((rightCount / 4) * 1000) / 1000,
    is_correct: rightCount === 4,
    dbResponse: { values: chosen.map((v) => (typeof v === 'boolean' ? v : null)) },
  };
}

function gradeShort(q, userResp) {
  const accepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted : [];
  const rawText = typeof userResp?.text === 'string' ? userResp.text : '';
  const normUser = normalizeShortText(rawText);
  const ok = Boolean(normUser) && accepted.some((acc) => normalizeShortText(acc) === normUser);
  return { points: ok ? 1 : 0, is_correct: ok, dbResponse: { text: rawText.trim() } };
}

export function gradeSingleQuestion(q, userResp) {
  if (q.qtype === 'mcq') return gradeMcq(q, userResp);
  if (q.qtype === 'tf') return gradeTf(q, userResp);
  return gradeShort(q, userResp);
}

/** Chấm toàn bộ danh sách câu theo Map `responses` (key = question id). */
export function gradeAllQuestions(questions, responses) {
  return questions.map((q) => ({ q, ...gradeSingleQuestion(q, responses.get(q.id)) }));
}

/** Câu đã có đáp án hợp lệ chưa (dùng cho thanh tiến độ, bảng nhảy câu và thẻ nháp). */
export function isQuestionAnswered(q, resp) {
  if (!resp) return false;
  if (q.qtype === 'mcq') return typeof resp.origIndex === 'number';
  if (q.qtype === 'tf') return Array.isArray(resp.values) && resp.values.every((v) => typeof v === 'boolean');
  return Boolean(String(resp.text || '').trim());
}

export function countAnswered(questions, responses) {
  let answered = 0;
  for (const q of questions) {
    if (isQuestionAnswered(q, responses.get(q.id))) answered += 1;
  }
  return answered;
}

/** Điểm tổng (thang 10) + thống kê đúng / bán phần / sai theo từng dạng câu. */
export function summarizeGradedItems(gradedItems) {
  const byType = {
    mcq: { total: 0, correct: 0, partial: 0, wrong: 0, points: 0 },
    tf: { total: 0, correct: 0, partial: 0, wrong: 0, points: 0 },
    short: { total: 0, correct: 0, partial: 0, wrong: 0, points: 0 },
  };
  let totalPoints = 0;
  let fullCorrect = 0;
  let notFullCount = 0;

  for (const item of gradedItems) {
    totalPoints += item.points;
    const bucket = byType[resolveQuestionType(item.q)];
    bucket.total += 1;
    bucket.points += item.points;
    if (item.is_correct) {
      fullCorrect += 1;
      bucket.correct += 1;
    } else {
      notFullCount += 1;
      if (item.points > 0) bucket.partial += 1;
      else bucket.wrong += 1;
    }
  }

  const score = Math.round(((10 * totalPoints) / Math.max(1, gradedItems.length)) * 100) / 100;
  return { totalPoints, fullCorrect, notFullCount, score, byType };
}

/** Bộ lọc xem lại: all | wrong (điểm 0) | not_full (chưa trọn điểm, gồm cả bán phần). */
export function filterGradedItems(gradedItems, filterKey) {
  if (filterKey === 'wrong') return gradedItems.filter((it) => !it.is_correct && it.points <= 0);
  if (filterKey === 'not_full') return gradedItems.filter((it) => !it.is_correct);
  return gradedItems;
}

/** Trích các câu chưa trọn điểm (bản gốc, bỏ cấu hình trộn) để mở phiên luyện lại. */
export function collectRetryQuestions(gradedItems) {
  return gradedItems
    .filter((it) => !it.is_correct)
    .map(({ q }) => {
      const { displayOpts, displayTfOpts, ...rest } = q;
      return rest;
    });
}
