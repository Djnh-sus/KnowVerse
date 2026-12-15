// src/features/content/quiz-anti-cheat.js — Ghi nhận và cảnh báo lượt rời màn hình & câu trả lời quá nhanh (không khóa bài).
const DEDUPE_MS = 1200;
const MAX_EVENTS = 50;

// Ngưỡng phản hồi nhanh bất thường: < 1.5 giây với NLC/TLN, < 2.5 giây với câu Đúng/Sai 4 ý
export const FAST_ANSWER_THRESHOLD_MS = Object.freeze({
  mcq: 1500,
  short: 1500,
  tf: 2500,
});

/**
 * Kiểm tra xem thời gian trả lời 1 câu có dưới ngưỡng nhanh bất thường hay không.
 * @param {number} elapsedMs
 * @param {'mcq'|'tf'|'short'} [qtype]
 */
export function isAbnormallyFastAnswer(elapsedMs, qtype = 'mcq') {
  const ms = Number(elapsedMs);
  if (!Number.isFinite(ms) || ms < 0) return false;
  const threshold = FAST_ANSWER_THRESHOLD_MS[qtype] ?? FAST_ANSWER_THRESHOLD_MS.mcq;
  return ms < threshold;
}

/**
 * Tạo bộ ghi nhận và cảnh báo cho 1 lượt làm bài tự luyện.
 * Chỉ ghi log gửi kèm save_attempt để giáo viên tham khảo, không tự động khóa hay nộp bài.
 * @param {{ onLeave?: (summary: { count: number, latest: object }) => void, getQuestionIndex?: () => number|null }} [opts]
 */
export function createQuizAntiCheatMonitor({ onLeave = null, getQuestionIndex = null } = {}) {
  let count = 0;
  const events = [];
  const fastEvents = [];
  const flaggedFastQuestions = new Set();

  let lastTriggerAt = 0;
  let lastAnswerAt = Date.now();
  let activeAwayEvent = null;
  let activeAwayStartedAt = 0;
  let destroyed = false;

  const finalizeAwayDuration = () => {
    if (!activeAwayEvent || !activeAwayStartedAt) return;
    const awaySec = Math.max(1, Math.round((Date.now() - activeAwayStartedAt) / 1000));
    activeAwayEvent.away_sec = awaySec;
    activeAwayEvent = null;
    activeAwayStartedAt = 0;
  };

  const recordLeave = (reason) => {
    if (destroyed) return;
    const now = Date.now();
    if (now - lastTriggerAt < DEDUPE_MS) return;
    lastTriggerAt = now;
    count += 1;

    const rawIdx = typeof getQuestionIndex === 'function' ? getQuestionIndex() : null;
    const qIndex = Number.isInteger(rawIdx) && rawIdx >= 0 ? rawIdx : null;
    const ev = {
      at: new Date(now).toISOString(),
      reason,
      question_index: qIndex,
      away_sec: 0,
    };
    if (events.length < MAX_EVENTS) {
      events.push(ev);
    }
    activeAwayEvent = ev;
    activeAwayStartedAt = now;
    onLeave?.({ count, latest: ev });
  };

  const handleVisibilityChange = () => {
    if (document.hidden) {
      recordLeave('hidden');
    } else {
      finalizeAwayDuration();
    }
  };

  const handleWindowBlur = () => {
    if (document.hidden) {
      recordLeave('hidden');
      return;
    }
    recordLeave('blur');
  };

  const handleWindowFocus = () => {
    finalizeAwayDuration();
  };

  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('blur', handleWindowBlur);
  window.addEventListener('focus', handleWindowFocus);

  return {
    recordAnswer(questionIndex, qtype = 'mcq') {
      if (destroyed) return false;
      const now = Date.now();
      const elapsedMs = now - lastAnswerAt;
      lastAnswerAt = now;

      const idx = Number.isInteger(questionIndex) && questionIndex >= 0 ? questionIndex : null;
      if (idx === null || flaggedFastQuestions.has(idx)) return false;

      if (isAbnormallyFastAnswer(elapsedMs, qtype)) {
        flaggedFastQuestions.add(idx);
        if (fastEvents.length < MAX_EVENTS) {
          fastEvents.push({
            at: new Date(now).toISOString(),
            question_index: idx,
            qtype,
            elapsed_ms: Math.max(0, Math.round(elapsedMs)),
          });
        }
        return true;
      }
      return false;
    },
    getSummary() {
      finalizeAwayDuration();
      return {
        count,
        events: events.map((ev) => ({ ...ev })),
        fastCount: fastEvents.length,
        fastEvents: fastEvents.map((ev) => ({ ...ev })),
      };
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      finalizeAwayDuration();
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
    },
  };
}
