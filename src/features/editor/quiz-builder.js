// src/features/editor/quiz-builder.js — Bộ soạn câu hỏi trắc nghiệm (mcq / tf / short) giữ cố định question_key.
import { docToInlineText } from './tiptap-editor.js';
import { docToMarkdown, markdownToDoc, hasMarkdownPipeTable } from './markdown-bridge.js';
import { computeQuestionFingerprints } from '../upload/question-fingerprint.js';
import { cleanHtmlToMarkdown, cleanTipTapDocHtml } from '../upload/html-cleaner.js';
import { createCustomSelect, createCheckPill, createSlidingTabs } from '../../ui/select.js';
import {
  QTYPE_DISPLAY_LABEL,
  hasQuestionContent,
  renderQuestionPreviewBody,
  createLiveMathPreviewBox,
} from './quiz-preview-card.js';
import { h, clearEl } from '../../ui/dom.js';

function normalizeOptionText(opt) {
  const rawStr =
    typeof opt === 'string'
      ? opt
      : opt && typeof opt === 'object' && opt.type === 'doc'
        ? docToMarkdown(opt)
        : docToInlineText(opt);
  const hasTable = hasMarkdownPipeTable(rawStr);
  const cleaned = cleanHtmlToMarkdown(rawStr, { inline: !hasTable });
  return hasTable ? docToMarkdown(markdownToDoc(cleaned)) : cleaned;
}

function newUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  });
}

function computeQuestionContentHash(contentDoc, qtype) {
  const norm = `${qtype || 'mcq'}:${docToInlineText(contentDoc).toLowerCase().replace(/\s+/g, ' ').trim()}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < norm.length; i += 1) {
    const code = norm.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

export function createEmptyQuestion(qtype = 'mcq', { emptyAnswer = true } = {}) {
  const base = {
    question_key: newUuid(),
    qtype,
    content: markdownToDoc(''),
    explain: null,
    no_shuffle: false,
  };
  if (qtype === 'tf') {
    return {
      ...base,
      options: ['', '', '', ''],
      answer: { values: emptyAnswer ? [null, null, null, null] : [true, true, false, false] },
    };
  }
  if (qtype === 'short') {
    return { ...base, options: null, answer: { accepted: [''] } };
  }
  return { ...base, options: ['', '', '', ''], answer: { index: emptyAnswer ? null : 0 } };
}

export function normalizeIncomingQuestion(raw, idx = 0) {
  const qtype = ['mcq', 'tf', 'short'].includes(raw?.qtype) ? raw.qtype : 'mcq';
  const question_key = raw?.question_key || newUuid();
  const content =
    raw?.content && typeof raw.content === 'object' && raw.content.type === 'doc'
      ? cleanTipTapDocHtml(raw.content)
      : markdownToDoc(typeof raw?.content === 'string' ? cleanHtmlToMarkdown(raw.content, { inline: false }) : '');

  const explain =
    raw?.explain && typeof raw.explain === 'object' && raw.explain.type === 'doc'
      ? cleanTipTapDocHtml(raw.explain)
      : typeof raw?.explain === 'string' && raw.explain.trim()
        ? markdownToDoc(cleanHtmlToMarkdown(raw.explain, { inline: false }))
        : null;

  const meta = {
    ...(raw?.sourceQNum != null ? { sourceQNum: raw.sourceQNum } : {}),
    ...(raw?.partHint ? { partHint: raw.partHint } : {}),
  };

  if (qtype === 'tf') {
    const rawOpts = Array.isArray(raw?.options) ? raw.options : [];
    const options = [0, 1, 2, 3].map((i) => normalizeOptionText(rawOpts[i]));
    const rawVals = Array.isArray(raw?.answer?.values) ? raw.answer.values : [];
    const values = [0, 1, 2, 3].map((i) => (typeof rawVals[i] === 'boolean' ? rawVals[i] : null));
    return { question_key, position: idx + 1, qtype, content, options, answer: { values }, explain, no_shuffle: true, ...meta };
  }

  if (qtype === 'short') {
    const accepted = Array.isArray(raw?.answer?.accepted)
      ? raw.answer.accepted.map((s) => cleanHtmlToMarkdown(String(s || ''), { inline: true }))
      : [''];
    return {
      question_key,
      position: idx + 1,
      qtype,
      content,
      options: null,
      answer: { accepted: accepted.length ? accepted : [''] },
      explain,
      no_shuffle: false,
      ...meta,
    };
  }

  const rawOpts = Array.isArray(raw?.options) && raw.options.length >= 2 ? raw.options : ['', '', '', ''];
  const options = rawOpts.slice(0, 6).map((o) => normalizeOptionText(o));
  const ansIdx = Number.isInteger(raw?.answer?.index) ? raw.answer.index : null;
  return {
    question_key,
    position: idx + 1,
    qtype: 'mcq',
    content,
    options,
    answer: { index: ansIdx },
    explain,
    no_shuffle: Boolean(raw?.no_shuffle),
    ...meta,
  };
}

export function mountQuizBuilder(hostEl, { initialQuestions = [], onChange = null } = {}) {
  let questions = Array.isArray(initialQuestions) && initialQuestions.length
    ? initialQuestions.map((q, i) => normalizeIncomingQuestion(q, i))
    : [createEmptyQuestion('mcq')];

  let invalidKeys = new Set();
  let viewMode = 'preview';
  const editingKeys = new Set();
  for (const q of questions) {
    if (!hasQuestionContent(q)) editingKeys.add(q.question_key);
  }

  const emitChange = () => {
    onChange?.(getPayload());
  };

  function getPayload() {
    return questions.map((q, idx) => {
      const normalizedOpts =
        q.qtype === 'short'
          ? null
          : (Array.isArray(q.options) ? q.options : []).map((opt) =>
              typeof opt === 'string'
                ? opt.trim()
                : opt && typeof opt === 'object' && opt.type === 'doc'
                  ? docToMarkdown(opt)
                  : docToInlineText(opt)
            );
      const normalizedAns =
        q.qtype === 'short'
          ? {
              accepted: (Array.isArray(q.answer?.accepted) ? q.answer.accepted : [])
                .map((s) => String(s || '').trim())
                .filter(Boolean),
            }
          : q.answer;
      const fp = computeQuestionFingerprints({
        qtype: q.qtype,
        content: q.content,
        options: normalizedOpts,
        answer: normalizedAns,
      });
      return {
        question_key: q.question_key,
        position: idx + 1,
        qtype: q.qtype,
        content: q.content,
        options: normalizedOpts,
        answer: normalizedAns,
        explain: q.explain,
        no_shuffle: Boolean(q.no_shuffle),
        content_hash: fp?.content_hash || computeQuestionContentHash(q.content, q.qtype),
        canonical_hash: fp?.canonical_hash || null,
        math_skeleton_hash: fp?.math_skeleton_hash || null,
        ...(q.sourceQNum != null ? { sourceQNum: q.sourceQNum } : {}),
        ...(q.partHint ? { partHint: q.partHint } : {}),
      };
    });
  }

  const addQuestionAndEdit = (qtype) => {
    if (questions.length >= 200) return;
    const fresh = createEmptyQuestion(qtype);
    questions.push(fresh);
    editingKeys.add(fresh.question_key);
    renderList();
    emitChange();
    listScrollWrap.scrollTop = listScrollWrap.scrollHeight;
  };

  const modeTabs = createSlidingTabs({
    items: [
      { key: 'preview', label: 'Xem trước' },
      { key: 'edit', label: 'Chỉnh sửa' },
    ],
    activeKey: viewMode,
    ariaLabel: 'Chế độ hiển thị bộ câu hỏi',
    onChange: (nextKey) => {
      viewMode = nextKey === 'edit' ? 'edit' : 'preview';
      if (viewMode === 'preview') editingKeys.clear();
      renderList();
    },
  });

  const countMetaEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');

  const toolbar = h(
    'div',
    { className: 'kv-lesson-toolbar kv-quiz-builder-toolbar' },
    h(
      'div',
      { className: 'kv-pill-row' },
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => addQuestionAndEdit('mcq'),
        },
        '+ Trắc nghiệm'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => addQuestionAndEdit('tf'),
        },
        '+ Đúng / Sai (4 ý)'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => addQuestionAndEdit('short'),
        },
        '+ Trả lời ngắn'
      )
    ),
    h('div', { className: 'kv-pill-row kv-quiz-builder-mode-right' }, countMetaEl, modeTabs.element)
  );

  const listWrap = h('div', { className: 'kv-app-stack kv-quiz-builder-list' });
  const listScrollWrap = h(
    'div',
    { className: 'kv-quiz-builder-scroll', 'data-lenis-prevent': '' },
    listWrap
  );
  const itemCleanups = [];
  clearEl(hostEl);
  hostEl.append(toolbar, listScrollWrap);

  function buildOrderAndDeleteButtons(idx) {
    const moveUpBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-tb-btn',
        disabled: idx === 0,
        title: 'Đưa câu lên trên',
        onClick: () => {
          if (idx === 0) return;
          [questions[idx - 1], questions[idx]] = [questions[idx], questions[idx - 1]];
          renderList();
          emitChange();
        },
      },
      '↑'
    );

    const moveDownBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-tb-btn',
        disabled: idx === questions.length - 1,
        title: 'Đưa câu xuống dưới',
        onClick: () => {
          if (idx >= questions.length - 1) return;
          [questions[idx + 1], questions[idx]] = [questions[idx], questions[idx + 1]];
          renderList();
          emitChange();
        },
      },
      '↓'
    );

    const delBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-danger is-sm',
        onClick: () => {
          editingKeys.delete(questions[idx]?.question_key);
          questions.splice(idx, 1);
          renderList();
          emitChange();
        },
      },
      'Xóa'
    );

    return [moveUpBtn, moveDownBtn, delBtn];
  }

  function mountPreviewQuestionCard(card, q, idx, isBad) {
    const editBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => {
          editingKeys.add(q.question_key);
          renderList();
        },
      },
      'Sửa'
    );

    const head = h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
        isBad ? h('span', { className: 'kv-review-pill is-bad' }, 'Cần sửa') : null,
        h('span', { className: 'kv-chip' }, QTYPE_DISPLAY_LABEL[q.qtype] || 'Trắc nghiệm')
      ),
      h('div', { className: 'kv-pill-row' }, editBtn, ...buildOrderAndDeleteButtons(idx))
    );

    const previewBody = h('div', { className: 'kv-app-stack kv-q-preview-body' });
    renderQuestionPreviewBody(previewBody, q);
    card.append(head, previewBody);
  }

  function mountEditableQuestionCard(card, q, idx, isBad) {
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
        const keptKey = q.question_key;
        const keptContent = q.content;
        const keptExplain = q.explain;
        const fresh = createEmptyQuestion(nextType, { emptyAnswer: true });
        questions[idx] = { ...fresh, question_key: keptKey, content: keptContent, explain: keptExplain };
        renderList();
        emitChange();
      },
    });
    itemCleanups.push(() => typeSelect.destroy());

    const doneBtn =
      viewMode === 'preview'
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: () => {
                editingKeys.delete(q.question_key);
                renderList();
              },
            },
            'Xong'
          )
        : null;

    card.appendChild(
      h(
        'div',
        { className: 'kv-q-head is-single-action' },
        h(
          'div',
          { className: 'kv-pill-row' },
          h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
          isBad ? h('span', { className: 'kv-review-pill is-bad' }, 'Cần sửa') : null,
          typeSelect.element
        ),
        h('div', { className: 'kv-pill-row' }, doneBtn, ...buildOrderAndDeleteButtons(idx))
      )
    );

    const livePreview = createLiveMathPreviewBox(q);
    itemCleanups.push(() => livePreview.destroy());

    const stemMd = docToMarkdown(q.content);
    const stemArea = h('textarea', {
      className: 'kv-app-textarea',
      rows: Math.min(8, Math.max(2, stemMd ? stemMd.split('\n').length : 2)),
      placeholder: 'Nhập nội dung câu hỏi (**đậm**, *nghiêng*, ++gạch chân++, ~sub~, ^sup^, $LaTeX$, | bảng |)...',
      value: stemMd,
      onInput: (e) => {
        q.content = markdownToDoc(e.target.value);
        livePreview.scheduleRefresh();
        emitChange();
      },
    });
    card.appendChild(stemArea);

    const buildOptionEditorField = (rawVal, placeholder, onValChange) => {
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
        });
      }
      return h('input', {
        type: 'text',
        className: 'kv-app-input',
        placeholder,
        value: optStr,
        onInput: (e) => onValChange(e.target.value),
      });
    };

    if (q.qtype === 'mcq') {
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
              renderList();
              emitChange();
            },
          },
          isAns ? `✓ ${letters[oIdx]}` : letters[oIdx]
        );
        const optInput = buildOptionEditorField(optText, `Phương án ${letters[oIdx]}`, (nextVal) => {
          q.options[oIdx] = nextVal;
          livePreview.scheduleRefresh();
          emitChange();
        });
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
                    renderList();
                    emitChange();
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
          emitChange();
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
                  renderList();
                  emitChange();
                },
              },
              '+ Thêm phương án'
            )
          : h('span', null),
        noShufflePill.element
      );
      card.append(optsWrap, addOptRow);
    } else if (q.qtype === 'tf') {
      const tfLetters = ['a', 'b', 'c', 'd'];
      const tfWrap = h('div', { className: 'kv-q-builder-opts' });
      [0, 1, 2, 3].forEach((i) => {
        const curVal = q.answer?.values?.[i];
        const optInput = buildOptionEditorField(q.options[i], `Ý ${tfLetters[i]}) ...`, (nextVal) => {
          q.options[i] = nextVal;
          livePreview.scheduleRefresh();
          emitChange();
        });
        const btnT = h(
          'button',
          {
            type: 'button',
            className: `kv-tf-btn${curVal === true ? ' is-selected' : ''}`,
            onClick: () => {
              if (!Array.isArray(q.answer?.values)) q.answer = { values: [null, null, null, null] };
              q.answer.values[i] = true;
              renderList();
              emitChange();
            },
          },
          'Đúng'
        );
        const btnF = h(
          'button',
          {
            type: 'button',
            className: `kv-tf-btn${curVal === false ? ' is-selected' : ''}`,
            onClick: () => {
              if (!Array.isArray(q.answer?.values)) q.answer = { values: [null, null, null, null] };
              q.answer.values[i] = false;
              renderList();
              emitChange();
            },
          },
          'Sai'
        );
        tfWrap.appendChild(h('div', { className: 'kv-inline-form is-nowrap-desktop' }, optInput, btnT, btnF));
      });
      card.appendChild(tfWrap);
    } else {
      const rawAccepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted.join(' | ') : '';
      const ansInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        placeholder: 'Đáp án đúng (nhiều đáp án ngăn bằng dấu |, VD: 42 | 42,0)',
        value: rawAccepted,
        onInput: (e) => {
          const parts = e.target.value.split('|').map((s) => s.trim()).filter(Boolean);
          q.answer = { accepted: parts };
          livePreview.scheduleRefresh();
          emitChange();
        },
      });
      card.appendChild(
        h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-meta' }, 'Đáp án chấp nhận:'), ansInput)
      );
    }

    const expMd = q.explain ? docToMarkdown(q.explain) : '';
    const expInput = h('textarea', {
      className: 'kv-app-textarea',
      rows: expMd.includes('\n') ? Math.min(6, Math.max(2, expMd.split('\n').length)) : 2,
      placeholder: 'Giải thích đáp án (tùy chọn, hỗ trợ Markdown, bảng & $LaTeX$)...',
      value: expMd,
      onInput: (e) => {
        const val = e.target.value;
        q.explain = val.trim() ? markdownToDoc(val) : null;
        livePreview.scheduleRefresh();
        emitChange();
      },
    });
    card.appendChild(h('div', { className: 'kv-q-builder-explain' }, expInput));
    card.appendChild(livePreview.element);
  }

  function renderList() {
    const prevScrollTop = listScrollWrap.scrollTop;
    itemCleanups.splice(0).forEach((fn) => fn());
    countMetaEl.textContent = `${questions.length}/200 câu`;
    clearEl(listWrap);

    questions.forEach((q, idx) => {
      const isBad = invalidKeys.has(q.question_key);
      const isEditing = viewMode === 'edit' || editingKeys.has(q.question_key);
      const card = h('div', {
        className: `kv-q-card${isBad ? ' is-invalid' : ''}${isEditing ? ' is-editing' : ' is-preview'}`,
        dataset: { qKey: q.question_key },
      });

      if (isEditing) {
        mountEditableQuestionCard(card, q, idx, isBad);
      } else {
        mountPreviewQuestionCard(card, q, idx, isBad);
      }

      listWrap.appendChild(card);
    });
    listScrollWrap.scrollTop = prevScrollTop;
  }

  renderList();

  return {
    getQuestions: getPayload,
    setInvalidKeys(keySet) {
      invalidKeys = keySet instanceof Set ? keySet : new Set();
      listWrap.querySelectorAll('.kv-q-card').forEach((card) => {
        const k = card.dataset.qKey;
        card.classList.toggle('is-invalid', invalidKeys.has(k));
      });
    },
    scrollToQuestion(qKey) {
      if (qKey && viewMode === 'preview' && !editingKeys.has(qKey)) {
        editingKeys.add(qKey);
        renderList();
      }
      const target = listWrap.querySelector(`.kv-q-card[data-q-key="${CSS.escape(qKey)}"]`);
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    },
    destroy() {
      itemCleanups.splice(0).forEach((fn) => fn());
      modeTabs.destroy();
    },
  };
}
