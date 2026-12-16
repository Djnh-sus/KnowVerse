// src/features/content/quiz/quiz-autosave.js — Lưu nháp bài đang làm (localStorage, TTL 24 giờ) và hàng đợi gửi lại kết quả khi rớt mạng.
const DRAFT_PREFIX = 'kv_quiz_draft_v1_';
const PENDING_KEY = 'kv_quiz_pending_submit_v1';
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const DRAFT_MAX_BYTES = 500 * 1024;
const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const PENDING_MAX_ENTRIES = 20;
const AUTOSAVE_DEBOUNCE_MS = 400;

function readStorage(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function removeStorage(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    /* bỏ qua: trình duyệt chặn localStorage */
  }
}

function byteLength(str) {
  try {
    return new Blob([str]).size;
  } catch {
    return str.length * 2;
  }
}

/** Khóa phạm vi bài làm: cùng bài/chế độ thì cùng khóa, để khôi phục đúng nháp. */
export function buildDraftScopeKey({
  mode = 'set',
  contributionId = null,
  classPostId = null,
  subjectId = null,
  lessonId = null,
  variant = '',
} = {}) {
  const parts = [
    mode || 'set',
    classPostId ? `cp:${classPostId}` : '',
    contributionId ? `c:${contributionId}` : '',
    subjectId ? `s:${subjectId}` : '',
    lessonId ? `l:${lessonId}` : '',
    variant || '',
  ].filter(Boolean);
  return parts.join('|');
}

export function draftStorageKey(userId, scopeKey) {
  return `kv_quiz_draft_v1_${userId || 'anon'}_${scopeKey}`;
}

function packQuestionOrder(questions) {
  return questions.map((q) => ({
    id: q.id,
    o: Array.isArray(q.displayOpts) ? q.displayOpts.map((it) => it.origIdx) : null,
    t: Array.isArray(q.displayTfOpts) ? q.displayTfOpts.map((it) => it.origIdx) : null,
  }));
}

function buildDraftBody({ questions, responses, flags, startedAt, deadlineAt, timeLimitSec, antiCheat, sessionCfg, resolved }) {
  return {
    v: 1,
    startedAt,
    deadlineAt: deadlineAt || 0,
    timeLimitSec: timeLimitSec || 0,
    total: questions.length,
    responses: Array.from(responses.entries()),
    flags: Array.from(flags),
    antiCheat: antiCheat || null,
    sessionCfg: sessionCfg || null,
    resolved: resolved || null,
  };
}

/**
 * Ghi nháp. Ưu tiên lưu trọn danh sách câu đã trộn; nếu quá 500 KB thì chỉ lưu thứ tự câu/phương án.
 * @returns {boolean} true nếu ghi thành công.
 */
export function saveQuizDraft(userId, scopeKey, snapshot, answeredCount = 0) {
  const now = Date.now();
  const base = { ...buildDraftBody(snapshot), savedAt: now, expiresAt: now + DRAFT_TTL_MS, answered: answeredCount };
  const key = draftStorageKey(userId, scopeKey);

  let json = JSON.stringify({ ...base, questions: snapshot.questions });
  if (byteLength(json) > DRAFT_MAX_BYTES) {
    json = JSON.stringify({ ...base, order: packQuestionOrder(snapshot.questions) });
    if (byteLength(json) > DRAFT_MAX_BYTES) return false;
  }
  return writeStorage(key, json);
}

export function loadQuizDraft(userId, scopeKey) {
  const key = draftStorageKey(userId, scopeKey);
  const raw = readStorage(key);
  if (!raw) return null;
  try {
    const draft = JSON.parse(raw);
    if (!draft || draft.v !== 1 || Number(draft.expiresAt) < Date.now()) {
      removeStorage(key);
      return null;
    }
    if (!Array.isArray(draft.questions) && !Array.isArray(draft.order)) {
      removeStorage(key);
      return null;
    }
    return draft;
  } catch {
    removeStorage(key);
    return null;
  }
}

export function clearQuizDraft(userId, scopeKey) {
  removeStorage(draftStorageKey(userId, scopeKey));
}

/** Dọn các nháp đã quá hạn 24 giờ (gọi nhẹ khi mở Quiz). */
export function purgeExpiredQuizDrafts() {
  try {
    const stale = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (!key || !key.startsWith(DRAFT_PREFIX)) continue;
      try {
        const draft = JSON.parse(window.localStorage.getItem(key) || 'null');
        if (!draft || Number(draft.expiresAt) < Date.now()) stale.push(key);
      } catch {
        stale.push(key);
      }
    }
    stale.forEach(removeStorage);
  } catch {
    /* bỏ qua */
  }
}

/** Dựng lại danh sách câu đã trộn từ nháp (đủ câu thì dùng ngay, thiếu thì đối chiếu với đề vừa tải). */
export function restoreQuestionsFromDraft(draft, rawQuestions = []) {
  if (Array.isArray(draft?.questions) && draft.questions.length) return draft.questions;
  if (!Array.isArray(draft?.order) || !draft.order.length) return null;

  const byId = new Map((Array.isArray(rawQuestions) ? rawQuestions : []).map((q) => [q.id, q]));
  const restored = [];
  for (const slot of draft.order) {
    const base = byId.get(slot.id);
    if (!base) return null;
    const pick = (orderIdxs) =>
      Array.isArray(orderIdxs) && Array.isArray(base.options)
        ? orderIdxs.map((origIdx) => ({ opt: base.options[origIdx], origIdx }))
        : null;
    restored.push({ ...base, displayOpts: pick(slot.o), displayTfOpts: pick(slot.t) });
  }
  return restored;
}

/**
 * Bộ tự lưu nháp: gom nhiều thao tác liên tiếp thành 1 lần ghi, ghi ngay khi ẩn trang.
 * @param {{ userId: string, scopeKey: string, getSnapshot: () => object, getAnswered: () => number }} opts
 */
export function createDraftAutosaver({ userId, scopeKey, getSnapshot, getAnswered }) {
  let timer = 0;
  let disposed = false;

  const writeNow = () => {
    if (timer) {
      window.clearTimeout(timer);
      timer = 0;
    }
    if (disposed) return;
    saveQuizDraft(userId, scopeKey, getSnapshot(), getAnswered());
  };

  const onHide = () => {
    if (document.visibilityState === 'hidden') writeNow();
  };

  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', writeNow);

  return {
    schedule() {
      if (disposed || timer) return;
      timer = window.setTimeout(writeNow, AUTOSAVE_DEBOUNCE_MS);
    },
    flush: writeNow,
    clear() {
      disposed = true;
      if (timer) window.clearTimeout(timer);
      timer = 0;
      clearQuizDraft(userId, scopeKey);
    },
    dispose() {
      disposed = true;
      if (timer) window.clearTimeout(timer);
      timer = 0;
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', writeNow);
    },
  };
}

// ---------------------------------------------------------------------------
// Hàng đợi gửi lại kết quả (offline submit retry)
// ---------------------------------------------------------------------------

function readPendingQueue() {
  const raw = readStorage(PENDING_KEY);
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const now = Date.now();
    return list.filter((it) => it && it.attempt && Array.isArray(it.answers) && now - Number(it.savedAt || 0) < PENDING_TTL_MS);
  } catch {
    return [];
  }
}

function writePendingQueue(list) {
  if (!list.length) {
    removeStorage(PENDING_KEY);
    return true;
  }
  return writeStorage(PENDING_KEY, JSON.stringify(list.slice(-PENDING_MAX_ENTRIES)));
}

export function isNetworkLikeError(err) {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  if (Number(err.status) === 0) return true;
  const text = `${err.message || ''} ${err.details || ''}`;
  return /failed to fetch|networkerror|network request failed|load failed|timed? ?out|err_internet|offline/i.test(text);
}

/** Đưa bài đã nộp vào hàng đợi cục bộ. Trả về id mục hàng đợi, hoặc '' nếu không ghi được. */
export function enqueuePendingSubmit({ userId, title = '', attempt, answers }) {
  if (!attempt || !Array.isArray(answers)) return '';
  const id = `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const queue = readPendingQueue();
  queue.push({ id, userId: userId || null, title, savedAt: Date.now(), attempt, answers });
  return writePendingQueue(queue) ? id : '';
}

export function getPendingSubmits(userId) {
  return readPendingQueue().filter((it) => !it.userId || !userId || it.userId === userId);
}

export function removePendingSubmit(id) {
  writePendingQueue(readPendingQueue().filter((it) => it.id !== id));
}

/**
 * Gửi lại 1 mục trong hàng đợi.
 * - ok: lưu thành công, đã xóa khỏi hàng đợi.
 * - networkError: vẫn rớt mạng, giữ lại để thử tiếp.
 * - rejected: máy chủ từ chối (hết lượt, quá hạn...), đã bỏ khỏi hàng đợi.
 */
export async function retryPendingSubmit(sb, id) {
  const entry = readPendingQueue().find((it) => it.id === id);
  if (!entry) return { ok: true, missing: true };
  try {
    const res = await sb.rpc('save_attempt', { p_attempt: entry.attempt, p_answers: entry.answers });
    if (!res.error) {
      removePendingSubmit(id);
      return { ok: true };
    }
    if (isNetworkLikeError(res.error)) return { ok: false, networkError: true, error: res.error };
    removePendingSubmit(id);
    return { ok: false, rejected: true, error: res.error };
  } catch (err) {
    if (isNetworkLikeError(err)) return { ok: false, networkError: true, error: err };
    removePendingSubmit(id);
    return { ok: false, rejected: true, error: err };
  }
}

/** Gửi lại toàn bộ hàng đợi của người dùng hiện tại. Trả về số mục đã lưu thành công. */
export async function flushPendingSubmits(sb, userId, { onSaved = null } = {}) {
  if (!sb) return 0;
  let saved = 0;
  for (const entry of getPendingSubmits(userId)) {
    const res = await retryPendingSubmit(sb, entry.id);
    if (res.ok && !res.missing) {
      saved += 1;
      onSaved?.(entry);
    } else if (res.networkError) {
      break;
    }
  }
  return saved;
}

let onlineFlushInstalled = false;

/** Cài 1 lần duy nhất: khi trình duyệt báo `online` thì tự gửi lại các kết quả đang chờ. */
export function installOnlineFlush({ getSb, getUserId, onFlushed = null }) {
  if (onlineFlushInstalled || typeof window === 'undefined') return;
  onlineFlushInstalled = true;
  window.addEventListener('online', async () => {
    const saved = await flushPendingSubmits(getSb?.(), getUserId?.());
    if (saved > 0) onFlushed?.(saved);
  });
}
