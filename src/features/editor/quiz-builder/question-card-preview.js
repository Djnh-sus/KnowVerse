// src/features/editor/quiz-builder/question-card-preview.js — Thẻ xem trước câu hỏi & nhóm nút đổi thứ tự / xóa câu.
import { QTYPE_DISPLAY_LABEL, renderQuestionPreviewBody } from '../quiz-preview-card.js';
import { h } from '../../../ui/dom.js';

export function buildOrderAndDeleteButtons(idx, total, { onMoveUp, onMoveDown, onDelete }) {
  const moveUpBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-tb-btn',
      disabled: idx === 0,
      title: 'Đưa câu lên trên',
      onClick: () => {
        if (idx > 0) onMoveUp?.(idx);
      },
    },
    '↑'
  );

  const moveDownBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-tb-btn',
      disabled: idx >= total - 1,
      title: 'Đưa câu xuống dưới',
      onClick: () => {
        if (idx < total - 1) onMoveDown?.(idx);
      },
    },
    '↓'
  );

  const delBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => onDelete?.(idx),
    },
    'Xóa'
  );

  return [moveUpBtn, moveDownBtn, delBtn];
}

export function getCardErrorBadgeText(q) {
  if (!q) return 'Cần sửa';
  if (q.qtype === 'mcq') {
    const opts = Array.isArray(q.options) ? q.options : [];
    const ansIdx = q.answer?.index;
    const missingAns = !Number.isInteger(ansIdx) || ansIdx < 0 || ansIdx >= opts.length;
    if (missingAns) return 'Thiếu đáp án';
  } else if (q.qtype === 'tf') {
    const vals = Array.isArray(q.answer?.values) ? q.answer.values : [];
    if (vals.length !== 4 || vals.some((v) => typeof v !== 'boolean')) return 'Thiếu đáp án';
  } else if (q.qtype === 'short') {
    const acc = Array.isArray(q.answer?.accepted) ? q.answer.accepted.filter((s) => String(s || '').trim()) : [];
    if (!acc.length) return 'Thiếu đáp án';
  }
  return 'Cần sửa';
}

export function mountPreviewQuestionCard(
  card,
  q,
  idx,
  { isBad, total, onStartEdit, onMoveUp, onMoveDown, onDelete }
) {
  const editBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => onStartEdit?.(q, idx),
    },
    'Sửa'
  );

  const errPill = h(
    'span',
    { className: 'kv-review-pill is-bad kv-q-card-err-pill', hidden: !isBad },
    getCardErrorBadgeText(q)
  );

  const head = h(
    'div',
    { className: 'kv-q-head kv-q-builder-head' },
    h(
      'div',
      { className: 'kv-pill-row' },
      h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
      errPill,
      h('span', { className: 'kv-chip' }, QTYPE_DISPLAY_LABEL[q.qtype] || 'Trắc nghiệm')
    ),
    h('div', { className: 'kv-pill-row' }, editBtn, ...buildOrderAndDeleteButtons(idx, total, { onMoveUp, onMoveDown, onDelete }))
  );

  const previewBody = h('div', { className: 'kv-app-stack kv-q-preview-body' });
  renderQuestionPreviewBody(previewBody, q);
  card.append(head, previewBody);
}
