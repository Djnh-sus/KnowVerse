// src/features/editor/composer/draft-autosave.js — Tự lưu nháp cục bộ (debounce 1.2s, <= 400KB, < 48h) & cảnh báo rời trang beforeunload.
import { h, clearEl } from '../../../ui/dom.js';

export const AUTOSAVE_DEBOUNCE_MS = 1200;
export const MAX_DRAFT_BYTES = 400 * 1024;
export const DRAFT_TTL_MS = 48 * 60 * 60 * 1000;

export function buildAutosaveKey(userId, subjectId, kind) {
  const u = String(userId || 'anon').trim();
  const s = String(subjectId || 'none').trim();
  const k = String(kind || 'knowledge').trim();
  return `kv_draft_v1_${u}_${s}_${k}`;
}

function getUtf8ByteLength(str) {
  try {
    if (typeof TextEncoder === 'function') {
      return new TextEncoder().encode(str).length;
    }
  } catch {
    // Fallback ước lượng theo độ dài chuỗi
  }
  return str.length * 2;
}

function hasMeaningfulDraftContent(draft) {
  if (!draft || typeof draft !== 'object') return false;
  if (String(draft.title || '').trim()) return true;
  if (String(draft.rawText || '').trim()) return true;
  if (String(draft.html || '').trim()) return true;
  if (Array.isArray(draft.questions) && draft.questions.length > 0) return true;
  if (draft.doc && Array.isArray(draft.doc.content) && draft.doc.content.length > 0) return true;
  return false;
}

export function readSavedDraft(key) {
  if (!key) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const savedAt = Number(parsed?.savedAt || 0);
    if (!savedAt || Date.now() - savedAt >= DRAFT_TTL_MS) {
      window.localStorage.removeItem(key);
      return null;
    }
    if (!hasMeaningfulDraftContent(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function writeSavedDraft(key, snapshot) {
  if (!key || !snapshot || !hasMeaningfulDraftContent(snapshot)) return false;
  try {
    const payload = { ...snapshot, savedAt: Date.now() };
    let serialized = JSON.stringify(payload);
    if (getUtf8ByteLength(serialized) > MAX_DRAFT_BYTES && payload.doc && payload.rawText) {
      // Nếu vượt 400 KB, bỏ bản doc dư thừa vì có thể dựng lại từ rawText
      const trimmed = { ...payload, doc: null };
      serialized = JSON.stringify(trimmed);
    }
    if (getUtf8ByteLength(serialized) > MAX_DRAFT_BYTES) {
      return false;
    }
    window.localStorage.setItem(key, serialized);
    return true;
  } catch {
    return false;
  }
}

export function clearSavedDraft(key) {
  if (!key) return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Bỏ qua lỗi quyền truy cập storage
  }
}

export function formatDraftTimeLabel(savedAt) {
  const dt = new Date(Number(savedAt || Date.now()));
  if (Number.isNaN(dt.getTime())) return 'vừa xong';
  const timeStr = dt.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const now = new Date();
  const isSameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (isSameDay) return timeStr;
  const dateStr = dt.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
  return `${timeStr} ngày ${dateStr}`;
}

/**
 * Đăng ký cảnh báo rời trang trình duyệt khi còn thay đổi chưa lưu.
 * Trả về hàm gỡ đăng ký khi đóng modal hoặc lưu xong.
 */
export function bindBeforeUnloadGuard(isDirtyFn) {
  const handleBeforeUnload = (e) => {
    if (typeof isDirtyFn === 'function' && !isDirtyFn()) return;
    e.preventDefault();
    e.returnValue = '';
  };
  window.addEventListener('beforeunload', handleBeforeUnload);
  return () => {
    window.removeEventListener('beforeunload', handleBeforeUnload);
  };
}

/**
 * Bộ điều khiển tự lưu nháp trình soạn bài (localStorage + banner khôi phục).
 */
export function createDraftAutosaveController({
  getKey,
  getSnapshot,
  isDirty,
  onRestore,
  onDiscard = null,
}) {
  let debounceTimer = 0;

  const cancelTimer = () => {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = 0;
    }
  };

  function scheduleSave() {
    cancelTimer();
    debounceTimer = window.setTimeout(() => {
      debounceTimer = 0;
      if (!isDirty?.()) return;
      const key = getKey?.();
      const snapshot = getSnapshot?.();
      if (!key || !snapshot) return;
      writeSavedDraft(key, snapshot);
    }, AUTOSAVE_DEBOUNCE_MS);
  }

  function clearCurrentDraft() {
    cancelTimer();
    const key = getKey?.();
    if (key) clearSavedDraft(key);
  }

  function renderRestoreBanner(host, { skip = false } = {}) {
    if (!host) return false;
    clearEl(host);
    if (skip) {
      host.hidden = true;
      return false;
    }
    const key = getKey?.();
    const draft = readSavedDraft(key);
    if (!draft) {
      host.hidden = true;
      return false;
    }

    const timeLabel = formatDraftTimeLabel(draft.savedAt);
    const restoreBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        onClick: () => {
          clearEl(host);
          host.hidden = true;
          onRestore?.(draft);
        },
      },
      'Khôi phục'
    );
    const discardBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => {
          clearSavedDraft(key);
          clearEl(host);
          host.hidden = true;
          onDiscard?.();
        },
      },
      'Bỏ nháp'
    );

    const banner = h(
      'div',
      {
        className: 'kv-banner-warn',
        style: {
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '10px',
          flexWrap: 'wrap',
        },
      },
      h('span', null, `Có bản nháp chưa lưu từ ${timeLabel}.`),
      h('div', { className: 'kv-pill-row' }, restoreBtn, discardBtn)
    );

    host.hidden = false;
    host.appendChild(banner);
    return true;
  }

  function destroy() {
    cancelTimer();
  }

  return {
    scheduleSave,
    clearCurrentDraft,
    renderRestoreBanner,
    destroy,
  };
}
