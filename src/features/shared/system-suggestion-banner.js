// src/features/shared/system-suggestion-banner.js — Thẻ đề xuất nội dung mới từ hệ thống dùng chung cho Môn học & Bài học trường.
import { h } from '../../ui/dom.js';

const MAX_DISMISSED_IDS = 500;

export function readDismissedSuggestionIds(storageKey) {
  if (!storageKey) return new Set();
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return new Set();
    return new Set(arr.map((x) => String(x || '').trim()).filter(Boolean));
  } catch {
    return new Set();
  }
}

export function addDismissedSuggestionIds(storageKey, ids) {
  if (!storageKey || !Array.isArray(ids) || !ids.length) return;
  try {
    const set = readDismissedSuggestionIds(storageKey);
    ids.forEach((id) => {
      const clean = String(id || '').trim();
      if (clean) set.add(clean);
    });
    const list = Array.from(set).slice(-MAX_DISMISSED_IDS);
    window.localStorage.setItem(storageKey, JSON.stringify(list));
  } catch {
    // Bỏ qua khi trình duyệt chặn localStorage
  }
}

export function formatSuggestionPreviewNames(names, { maxShow = 3, unit = 'mục' } = {}) {
  const clean = (Array.isArray(names) ? names : []).map((n) => String(n || '').trim()).filter(Boolean);
  if (!clean.length) return '';
  if (clean.length <= maxShow) return clean.join(', ');
  const shown = clean.slice(0, maxShow).join(', ');
  return `${shown} và ${clean.length - maxShow} ${unit} khác`;
}

/**
 * Dựng thẻ đề xuất gọn ở đầu danh sách (nền đục, viền liền 1px, nút không xuống dòng).
 */
export function createSystemSuggestionCard({
  title,
  summary = '',
  addAllLabel = 'Thêm tất cả',
  pickLabel = 'Chọn thêm',
  dismissLabel = 'Bỏ qua',
  onAddAll,
  onPick,
  onDismiss,
}) {
  let busy = false;

  const addAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        if (busy) return;
        busy = true;
        setBusy(true);
        try {
          await onAddAll?.();
        } finally {
          busy = false;
          if (card.isConnected) setBusy(false);
        }
      },
    },
    addAllLabel
  );

  const pickBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        if (busy) return;
        onPick?.();
      },
    },
    pickLabel
  );

  const dismissBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm kv-sys-suggest-dismiss',
      onClick: () => {
        if (busy) return;
        onDismiss?.();
      },
    },
    dismissLabel
  );

  function setBusy(nextBusy) {
    addAllBtn.disabled = nextBusy;
    pickBtn.disabled = nextBusy;
    dismissBtn.disabled = nextBusy;
    addAllBtn.textContent = nextBusy ? 'Đang thêm...' : addAllLabel;
  }

  const card = h(
    'div',
    { className: 'kv-sys-suggest-card' },
    h(
      'div',
      { className: 'kv-sys-suggest-info' },
      h('span', { className: 'kv-sys-suggest-title' }, title),
      summary ? h('p', { className: 'kv-sys-suggest-summary', title: summary }, summary) : null
    ),
    h('div', { className: 'kv-sys-suggest-actions' }, addAllBtn, pickBtn, dismissBtn)
  );

  return card;
}
