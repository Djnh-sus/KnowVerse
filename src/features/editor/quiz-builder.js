// src/features/editor/quiz-builder.js — Bộ soạn câu hỏi trắc nghiệm (mcq / tf / short) giữ cố định question_key.
import { plainTextToDoc, docToInlineText } from './tiptap-editor.js';
import { cleanHtmlToMarkdown, cleanTipTapDocHtml } from '../upload/html-cleaner.js';
import { createCustomSelect, createCheckPill } from '../../ui/select.js';
import { h, clearEl } from '../../ui/dom.js';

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

export function createEmptyQuestion(qtype = 'mcq') {
  const base = {
    question_key: newUuid(),
    qtype,
    content: plainTextToDoc(''),
    explain: null,
    no_shuffle: false,
  };
  if (qtype === 'tf') {
    return { ...base, options: ['', '', '', ''], answer: { values: [true, true, false, false] } };
  }
  if (qtype === 'short') {
    return { ...base, options: null, answer: { accepted: [''] } };
  }
  return { ...base, options: ['', '', '', ''], answer: { index: 0 } };
}

export function normalizeIncomingQuestion(raw, idx = 0) {
  const qtype = ['mcq', 'tf', 'short'].includes(raw?.qtype) ? raw.qtype : 'mcq';
  const question_key = raw?.question_key || newUuid();
  const content =
    raw?.content && typeof raw.content === 'object' && raw.content.type === 'doc'
      ? cleanTipTapDocHtml(raw.content)
      : plainTextToDoc(typeof raw?.content === 'string' ? cleanHtmlToMarkdown(raw.content) : '');

  const explain =
    raw?.explain && typeof raw.explain === 'object' && raw.explain.type === 'doc'
      ? cleanTipTapDocHtml(raw.explain)
      : typeof raw?.explain === 'string' && raw.explain.trim()
        ? plainTextToDoc(cleanHtmlToMarkdown(raw.explain))
        : null;

  if (qtype === 'tf') {
    const rawOpts = Array.isArray(raw?.options) ? raw.options : [];
    const options = [0, 1, 2, 3].map((i) => {
      const o = rawOpts[i];
      return cleanHtmlToMarkdown(typeof o === 'string' ? o : docToInlineText(o), { inline: true });
    });
    const rawVals = Array.isArray(raw?.answer?.values) ? raw.answer.values : [];
    const values = [0, 1, 2, 3].map((i) => (typeof rawVals[i] === 'boolean' ? rawVals[i] : null));
    return { question_key, position: idx + 1, qtype, content, options, answer: { values }, explain, no_shuffle: true };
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
    };
  }

  const rawOpts = Array.isArray(raw?.options) && raw.options.length >= 2 ? raw.options : ['', '', '', ''];
  const options = rawOpts.slice(0, 6).map((o) => cleanHtmlToMarkdown(typeof o === 'string' ? o : docToInlineText(o), { inline: true }));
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
  };
}

export function mountQuizBuilder(hostEl, { initialQuestions = [], onChange = null } = {}) {
  let questions = Array.isArray(initialQuestions) && initialQuestions.length
    ? initialQuestions.map((q, i) => normalizeIncomingQuestion(q, i))
    : [createEmptyQuestion('mcq')];

  let invalidKeys = new Set();

  const emitChange = () => {
    onChange?.(getPayload());
  };

  function getPayload() {
    return questions.map((q, idx) => ({
      question_key: q.question_key,
      position: idx + 1,
      qtype: q.qtype,
      content: q.content,
      options:
        q.qtype === 'short'
          ? null
          : (Array.isArray(q.options) ? q.options : []).map((opt) =>
              typeof opt === 'string' ? opt.trim() : docToInlineText(opt)
            ),
      answer:
        q.qtype === 'short'
          ? {
              accepted: (Array.isArray(q.answer?.accepted) ? q.answer.accepted : [])
                .map((s) => String(s || '').trim())
                .filter(Boolean),
            }
          : q.answer,
      explain: q.explain,
      no_shuffle: Boolean(q.no_shuffle),
      content_hash: computeQuestionContentHash(q.content, q.qtype),
    }));
  }

  const toolbar = h(
    'div',
    { className: 'kv-lesson-toolbar' },
    h(
      'div',
      { className: 'kv-pill-row' },
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => {
            if (questions.length >= 200) return;
            questions.push(createEmptyQuestion('mcq'));
            renderList();
            emitChange();
          },
        },
        '+ Trắc nghiệm'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => {
            if (questions.length >= 200) return;
            questions.push(createEmptyQuestion('tf'));
            renderList();
            emitChange();
          },
        },
        '+ Đúng / Sai (4 ý)'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => {
            if (questions.length >= 200) return;
            questions.push(createEmptyQuestion('short'));
            renderList();
            emitChange();
          },
        },
        '+ Trả lời ngắn'
      )
    ),
    h('span', { className: 'kv-app-meta', id: 'kvQuizCountMeta' }, '')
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

  function renderList() {
    const prevScrollTop = listScrollWrap.scrollTop;
    itemCleanups.splice(0).forEach((fn) => fn());
    const countEl = toolbar.querySelector('#kvQuizCountMeta');
    if (countEl) countEl.textContent = `${questions.length}/200 câu · Hỗ trợ công thức $LaTeX$ trong đề bài`;
    clearEl(listWrap);

    questions.forEach((q, idx) => {
      const isBad = invalidKeys.has(q.question_key);
      const card = h('div', {
        className: `kv-q-card${isBad ? ' is-invalid' : ''}`,
        dataset: { qKey: q.question_key },
      });

      const typeSelect = createCustomSelect({
        options: [
          { value: 'mcq', label: 'Trắc nghiệm (MCQ)' },
          { value: 'tf', label: 'Đúng / Sai (4 ý)' },
          { value: 'short', label: 'Trả lời ngắn' },
        ],
        value: q.qtype,
        searchable: false,
        ariaLabel: `Loại câu hỏi ${idx + 1}`,
        style: { width: 'auto', minWidth: '175px', maxWidth: '100%', minHeight: '36px' },
        onChange: (nextType) => {
          const keptKey = q.question_key;
          const keptContent = q.content;
          const keptExplain = q.explain;
          const fresh = createEmptyQuestion(nextType);
          questions[idx] = { ...fresh, question_key: keptKey, content: keptContent, explain: keptExplain };
          renderList();
          emitChange();
        },
      });
      itemCleanups.push(() => typeSelect.destroy());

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
            questions.splice(idx, 1);
            renderList();
            emitChange();
          },
        },
        'Xóa'
      );

      card.appendChild(
        h(
          'div',
          { className: 'kv-q-head' },
          h(
            'div',
            { className: 'kv-pill-row' },
            h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
            isBad ? h('span', { className: 'kv-review-pill is-bad' }, 'Cần sửa') : null,
            typeSelect.element
          ),
          h('div', { className: 'kv-pill-row' }, moveUpBtn, moveDownBtn, delBtn)
        )
      );

      // Đề bài
      const stemArea = h('textarea', {
        className: 'kv-app-textarea',
        rows: 2,
        placeholder: 'Nhập nội dung câu hỏi (có thể dùng $x^2 + 1$ cho công thức)...',
        value: docToInlineText(q.content),
        onInput: (e) => {
          q.content = plainTextToDoc(e.target.value);
          emitChange();
        },
      });
      card.appendChild(stemArea);

      // Phần đáp án theo loại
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
          const optInput = h('input', {
            type: 'text',
            className: 'kv-app-input',
            placeholder: `Phương án ${letters[oIdx]}`,
            value: typeof optText === 'string' ? optText : docToInlineText(optText),
            onInput: (e) => {
              q.options[oIdx] = e.target.value;
              emitChange();
            },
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
          optsWrap.appendChild(h('div', { className: 'kv-inline-form' }, radioBtn, optInput, rmOptBtn));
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
          const optInput = h('input', {
            type: 'text',
            className: 'kv-app-input',
            placeholder: `Ý ${tfLetters[i]}) ...`,
            value: typeof q.options[i] === 'string' ? q.options[i] : docToInlineText(q.options[i]),
            onInput: (e) => {
              q.options[i] = e.target.value;
              emitChange();
            },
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
          tfWrap.appendChild(h('div', { className: 'kv-inline-form' }, optInput, btnT, btnF));
        });
        card.appendChild(tfWrap);
      } else {
        // short
        const rawAccepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted.join(' | ') : '';
        const ansInput = h('input', {
          type: 'text',
          className: 'kv-app-input',
          placeholder: 'Đáp án đúng (nhiều đáp án ngăn bằng dấu |, VD: 42 | 42,0)',
          value: rawAccepted,
          onInput: (e) => {
            const parts = e.target.value.split('|').map((s) => s.trim()).filter(Boolean);
            q.answer = { accepted: parts };
            emitChange();
          },
        });
        card.appendChild(
          h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-meta' }, 'Đáp án chấp nhận:'), ansInput)
        );
      }

      // Giải thích (tùy chọn)
      const expInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        placeholder: 'Giải thích đáp án (tùy chọn)...',
        value: q.explain ? docToInlineText(q.explain) : '',
        onInput: (e) => {
          const val = e.target.value.trim();
          q.explain = val ? plainTextToDoc(val) : null;
          emitChange();
        },
      });
      card.appendChild(h('div', { className: 'kv-q-builder-explain' }, expInput));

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
      const target = listWrap.querySelector(`.kv-q-card[data-q-key="${CSS.escape(qKey)}"]`);
      target?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    },
    destroy() {
      itemCleanups.splice(0).forEach((fn) => fn());
    },
  };
}
