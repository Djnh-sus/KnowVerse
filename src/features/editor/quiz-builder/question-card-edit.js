// src/features/editor/quiz-builder/question-card-edit.js — Thẻ chỉnh sửa từng câu hỏi (Trắc nghiệm, Đúng/Sai, Trả lời ngắn).
import { docToInlineText } from '../tiptap-editor.js';
import { docToMarkdown, markdownToDoc } from '../markdown-bridge.js';
import { createCustomSelect, createCheckPill } from '../../../ui/select.js';
import { createLiveMathPreviewBox } from '../quiz-preview-card.js';
import { h } from '../../../ui/dom.js';
import { convertQuestionType } from './question-model.js';
import { buildOrderAndDeleteButtons, getCardErrorBadgeText } from './question-card-preview.js';

function buildOptionEditorField(rawVal, placeholder, onValChange, onBlurFlush) {
  const optStr =
    typeof rawVal === 'string'
      ? rawVal
      : rawVal && typeof rawVal === 'object' && rawVal.type === 'doc'
        ? docToMarkdown(rawVal)
        : docToInlineText(rawVal);

  if (optStr.includes('\n')) {
    return h('textarea', {
      className: 'kv-app-textarea',
      rows: Math.min(6, Math.max(3, optStr.split('\n').length)),
      placeholder,
      value: optStr,
      onInput: (e) => onValChange(e.target.value),
      onBlur: onBlurFlush,
    });
  }

  return h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder,
    value: optStr,
    onInput: (e) => onValChange(e.target.value),
    onBlur: onBlurFlush,
  });
}

function buildMcqOptionsSection(q, idx, { livePreview, rerenderCard, emitChangeNow, scheduleEmitChange, flushEmitChange }) {
  const optsWrap = h('div', { className: 'kv-q-builder-opts' });
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];

  q.options.forEach((optText, oIdx) => {
    const isAns = q.answer?.index === oIdx;
    const radioBtn = h(
      'button',
      {
        type: 'button',
        className: `kv-tf-btn${isAns ? ' is-selected' : ''}`,
        title: 'Chọn làm đáp án đúng',
        onClick: () => {
          q.answer = { index: oIdx };
          rerenderCard(idx);
          emitChangeNow();
        },
      },
      isAns ? `✓ ${letters[oIdx]}` : letters[oIdx]
    );
    const optInput = buildOptionEditorField(
      optText,
      `Phương án ${letters[oIdx]}`,
      (nextVal) => {
        q.options[oIdx] = nextVal;
        livePreview.scheduleRefresh();
        scheduleEmitChange();
      },
      flushEmitChange
    );
    const rmOptBtn =
      q.options.length > 2
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-tb-btn',
              title: 'Xóa phương án',
              onClick: () => {
                q.options.splice(oIdx, 1);
                if (q.answer?.index === oIdx) q.answer = { index: null };
                else if (Number.isInteger(q.answer?.index) && q.answer.index > oIdx) {
                  q.answer = { index: q.answer.index - 1 };
                }
                rerenderCard(idx);
                emitChangeNow();
              },
            },
            '×'
          )
        : null;
    optsWrap.appendChild(h('div', { className: 'kv-inline-form is-nowrap-desktop' }, radioBtn, optInput, rmOptBtn));
  });

  const noShufflePill = createCheckPill({
    label: 'Giữ nguyên thứ tự phương án',
    checked: Boolean(q.no_shuffle),
    onChange: (checked) => {
      q.no_shuffle = checked;
      emitChangeNow();
    },
  });

  const addOptRow = h(
    'div',
    { className: 'kv-inline-form kv-q-builder-actions', style: { justifyContent: 'space-between' } },
    q.options.length < 6
      ? h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: () => {
              q.options.push('');
              rerenderCard(idx);
              emitChangeNow();
            },
          },
          '+ Thêm phương án'
        )
      : h('span', null),
    noShufflePill.element
  );

  return [optsWrap, addOptRow];
}

function buildTfOptionsSection(q, idx, { livePreview, rerenderCard, emitChangeNow, scheduleEmitChange, flushEmitChange }) {
  const tfLetters = ['a', 'b', 'c', 'd'];
  const tfWrap = h('div', { className: 'kv-q-builder-opts' });

  [0, 1, 2, 3].forEach((i) => {
    const curVal = q.answer?.values?.[i];
    const optInput = buildOptionEditorField(
      q.options[i],
      `Ý ${tfLetters[i]}) ...`,
      (nextVal) => {
        q.options[i] = nextVal;
        livePreview.scheduleRefresh();
        scheduleEmitChange();
      },
      flushEmitChange
    );
    const setTfValue = (val) => {
      if (!Array.isArray(q.answer?.values)) q.answer = { values: [null, null, null, null] };
      q.answer.values[i] = val;
      rerenderCard(idx);
      emitChangeNow();
    };
    const btnT = h(
      'button',
      {
        type: 'button',
        className: `kv-tf-btn${curVal === true ? ' is-selected' : ''}`,
        onClick: () => setTfValue(true),
      },
      'Đúng'
    );
    const btnF = h(
      'button',
      {
        type: 'button',
        className: `kv-tf-btn${curVal === false ? ' is-selected' : ''}`,
        onClick: () => setTfValue(false),
      },
      'Sai'
    );
    tfWrap.appendChild(
      h('div', { className: 'kv-q-tf-edit-row' }, optInput, h('div', { className: 'kv-q-tf-edit-btns' }, btnT, btnF))
    );
  });

  return [tfWrap];
}

function buildShortAnswerSection(q, { livePreview, scheduleEmitChange, flushEmitChange }) {
  const rawAccepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted.join(' | ') : '';
  const ansInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Đáp án đúng (nhiều đáp án ngăn bằng dấu |, VD: 42 | 42,0)',
    value: rawAccepted,
    onInput: (e) => {
      const parts = e.target.value
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      q.answer = { accepted: parts };
      livePreview.scheduleRefresh();
      scheduleEmitChange();
    },
    onBlur: flushEmitChange,
  });

  return [
    h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-meta' }, 'Đáp án chấp nhận:'), ansInput),
  ];
}

export function mountEditableQuestionCard(
  card,
  q,
  idx,
  {
    isBad,
    total,
    showDoneBtn,
    localCleanups,
    onChangeQuestion,
    onDoneEdit,
    onMoveUp,
    onMoveDown,
    onDelete,
    rerenderCard,
    emitChangeNow,
    scheduleEmitChange,
    flushEmitChange,
  }
) {
  const typeSelect = createCustomSelect({
    options: [
      { value: 'mcq', label: 'Trắc nghiệm' },
      { value: 'tf', label: 'Đúng / Sai (4 ý)' },
      { value: 'short', label: 'Trả lời ngắn' },
    ],
    value: q.qtype,
    searchable: false,
    ariaLabel: `Loại câu hỏi ${idx + 1}`,
    style: { width: 'auto', minWidth: '165px', maxWidth: '100%', minHeight: '36px' },
    onChange: (nextType) => {
      const converted = convertQuestionType(q, nextType);
      onChangeQuestion?.(idx, converted);
    },
  });
  localCleanups.push(() => typeSelect.destroy());

  const doneBtn = showDoneBtn
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => onDoneEdit?.(q, idx),
        },
        'Xong'
      )
    : null;

  card.appendChild(
    h(
      'div',
      { className: 'kv-q-head kv-q-builder-head' },
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
        h(
          'span',
          { className: 'kv-review-pill is-bad kv-q-card-err-pill', hidden: !isBad },
          getCardErrorBadgeText(q)
        ),
        typeSelect.element
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        doneBtn,
        ...buildOrderAndDeleteButtons(idx, total, { onMoveUp, onMoveDown, onDelete })
      )
    )
  );

  const livePreview = createLiveMathPreviewBox(q);
  localCleanups.push(() => livePreview.destroy());

  const stemMd = docToMarkdown(q.content);
  const stemArea = h('textarea', {
    className: 'kv-app-textarea',
    rows: Math.min(8, Math.max(2, stemMd ? stemMd.split('\n').length : 2)),
    placeholder: 'Nhập nội dung câu hỏi (hỗ trợ định dạng chữ, công thức và bảng)...',
    value: stemMd,
    onInput: (e) => {
      q.content = markdownToDoc(e.target.value);
      livePreview.scheduleRefresh();
      scheduleEmitChange();
    },
    onBlur: flushEmitChange,
  });
  card.appendChild(stemArea);

  const sectionCtx = { livePreview, rerenderCard, emitChangeNow, scheduleEmitChange, flushEmitChange };
  const answerNodes =
    q.qtype === 'mcq'
      ? buildMcqOptionsSection(q, idx, sectionCtx)
      : q.qtype === 'tf'
        ? buildTfOptionsSection(q, idx, sectionCtx)
        : buildShortAnswerSection(q, sectionCtx);
  card.append(...answerNodes);

  const expMd = q.explain ? docToMarkdown(q.explain) : '';
  const expInput = h('textarea', {
    className: 'kv-app-textarea',
    rows: expMd.includes('\n') ? Math.min(6, Math.max(2, expMd.split('\n').length)) : 2,
    placeholder: 'Lời giải hoặc giải thích đáp án (tùy chọn)...',
    value: expMd,
    onInput: (e) => {
      const val = e.target.value;
      q.explain = val.trim() ? markdownToDoc(val) : null;
      livePreview.scheduleRefresh();
      scheduleEmitChange();
    },
    onBlur: flushEmitChange,
  });
  card.appendChild(h('div', { className: 'kv-q-builder-explain' }, expInput));
  card.appendChild(livePreview.element);
}
