// src/features/editor/picker/picker-list.js — Lọc, gom nhóm theo bộ đề & hiển thị danh sách chọn câu hỏi Ngân hàng đề.
import { extractPlainText } from '../doc.js';
import { TAG_MODE_LABEL, getExamPeriodLabel } from '../../admin/system-bank-viewer-modal.js';
import { createCheckPill } from '../../../ui/select.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';

const QTYPE_SHORT = {
  mcq: 'NLC',
  tf: 'Đ/S',
  short: 'TLN',
};

function makeFreshQuestionKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function cloneBankItemToComposerQuestion(item) {
  return {
    question_key: makeFreshQuestionKey(),
    qtype: item.qtype || 'mcq',
    content: item.content || { type: 'doc', content: [{ type: 'paragraph' }] },
    options: item.qtype === 'short' ? null : item.options || null,
    answer: item.answer || {},
    explain: item.explain || null,
    no_shuffle: Boolean(item.no_shuffle),
    canonical_hash: item.canonical_hash || null,
    math_skeleton_hash: item.math_skeleton_hash || null,
  };
}

export function getQuestionPreviewText(item) {
  const fromDoc = extractPlainText(item?.content, 240);
  if (fromDoc) return fromDoc;
  if (typeof item?.preview === 'string' && item.preview.trim()) return item.preview.trim();
  return '(Câu hỏi hình ảnh / bảng / công thức)';
}

export function summarizeSelectedQuestions(selectedById) {
  let mcq = 0;
  let tf = 0;
  let short = 0;
  for (const it of selectedById.values()) {
    if (it.qtype === 'tf') tf += 1;
    else if (it.qtype === 'short') short += 1;
    else mcq += 1;
  }
  const total = mcq + tf + short;
  const parts = [mcq ? `${mcq} NLC` : '', tf ? `${tf} Đ/S` : '', short ? `${short} TLN` : ''].filter(Boolean);
  return {
    total,
    text: total ? `Đã chọn ${total} câu (${parts.join(' · ')})` : 'Đã chọn 0 câu',
  };
}

function filterBankItems(items, activeType, query) {
  const result = [];
  for (const it of items) {
    if (activeType !== 'all' && it.qtype !== activeType) continue;
    if (query) {
      const preview = getQuestionPreviewText(it);
      const periodLbl = it.exam_period ? getExamPeriodLabel(it.exam_period) : '';
      const hay = `${preview} ${it.set_title || ''} ${periodLbl}`.toLowerCase();
      if (!hay.includes(query)) continue;
    }
    result.push(it);
  }
  return result;
}

function groupBankItemsBySet(filtered) {
  const groups = new Map();
  for (const it of filtered) {
    const gKey = it.set_id || '__system_bank__';
    if (!groups.has(gKey)) {
      groups.set(gKey, {
        title: it.set_title || 'Bộ đề hệ thống',
        tagMode: it.tag_mode || '',
        examPeriod: it.exam_period || '',
        items: [],
      });
    }
    groups.get(gKey).items.push(it);
  }
  return groups;
}

function toggleGroupSelection(items, allSelected, selectedById) {
  for (const it of items) {
    if (allSelected) selectedById.delete(it.id);
    else selectedById.set(it.id, it);
  }
}

function buildBankQuestionRow(it, selectedById, onSelectionChange) {
  const pill = createCheckPill({
    label: QTYPE_SHORT[it.qtype] || 'NLC',
    checked: selectedById.has(it.id),
    onChange: (on) => {
      if (on) selectedById.set(it.id, it);
      else selectedById.delete(it.id);
      onSelectionChange();
    },
  });

  return h(
    'div',
    {
      className: 'kv-compact-row',
      style: { alignItems: 'flex-start', cursor: 'pointer' },
      onClick: (e) => {
        if (e.target.closest('button')) return;
        const nextOn = !selectedById.has(it.id);
        if (nextOn) selectedById.set(it.id, it);
        else selectedById.delete(it.id);
        pill.checked = nextOn;
        onSelectionChange();
      },
    },
    h(
      'div',
      { style: { minWidth: 0, flex: '1' } },
      h(
        'div',
        { className: 'kv-compact-title', style: { whiteSpace: 'normal', lineHeight: 1.42 } },
        getQuestionPreviewText(it)
      )
    ),
    pill.element
  );
}

function buildBankSetGroupCard(grp, selectedById, { onSelectionChange, onRerender }) {
  const allSelected = grp.items.every((it) => selectedById.has(it.id));
  const toggleSetBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        toggleGroupSelection(grp.items, allSelected, selectedById);
        onSelectionChange();
        onRerender();
      },
    },
    allSelected ? 'Bỏ chọn bộ này' : `Chọn cả bộ (${grp.items.length})`
  );

  const tagBadgeText = grp.examPeriod
    ? getExamPeriodLabel(grp.examPeriod)
    : TAG_MODE_LABEL[grp.tagMode] || '';

  const qList = h('div', { className: 'kv-app-stack', style: { gap: '6px' } });
  for (const it of grp.items) {
    qList.appendChild(buildBankQuestionRow(it, selectedById, onSelectionChange));
  }

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head is-single-action kv-sysbank-picker-set-head' },
      h(
        'div',
        { className: 'kv-pill-row', style: { minWidth: 0 } },
        h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, grp.title),
        tagBadgeText ? h('span', { className: 'kv-chip' }, tagBadgeText) : null
      ),
      toggleSetBtn
    ),
    qList
  );
}

export function renderBankQuestionList(listHost, state, { onSelectionChange, onRerender }) {
  clearEl(listHost);

  if (state.filterMode === 'lessons' && state.selectedLessonIds.length === 0) {
    listHost.appendChild(
      renderStateBox('empty', 'Chọn ít nhất 1 bài học ở bộ lọc phía trên để xem câu hỏi tương ứng.')
    );
    return false;
  }

  const filtered = filterBankItems(state.fetchedItems, state.activeType, state.query);
  if (!filtered.length) {
    const emptyMsg =
      state.query || state.activeType !== 'all' || state.filterMode !== 'all'
        ? 'Không có câu hỏi nào khớp bộ lọc hiện tại.'
        : 'Môn học này chưa có câu hỏi nào trong Ngân hàng đề hệ thống.';
    listHost.appendChild(renderStateBox('empty', emptyMsg));
    return false;
  }

  const groups = groupBankItemsBySet(filtered);
  for (const grp of groups.values()) {
    listHost.appendChild(buildBankSetGroupCard(grp, state.selectedById, { onSelectionChange, onRerender }));
  }
  return true;
}
