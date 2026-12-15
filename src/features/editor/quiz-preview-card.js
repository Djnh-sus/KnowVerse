// src/features/editor/quiz-preview-card.js — Hiển thị xem trước câu hỏi trắc nghiệm đã render KaTeX, định dạng & bảng (MCQ / Đúng-Sai / Trả lời ngắn).
import { renderDoc, renderOptionContent } from './doc.js';
import { docToInlineText } from './tiptap-editor.js';
import { docToMarkdown, hasMarkdownPipeTable } from './markdown-bridge.js';
import { h, clearEl } from '../../ui/dom.js';

const MCQ_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TF_LETTERS = ['a', 'b', 'c', 'd'];
const MATH_DELIM_RE = /\$[^$\n]+\$|\\\(|\\\[/;
const RICH_MARKDOWN_RE =
  /\$[^$\n]+\$|\\\(|\\\[|\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*?\*|\+\+[^+\n]+\+\+|<u>[\s\S]+?<\/u>|(?<!~)~[^\s~][^~\n]{0,30}~(?!~)|\^[^\s^][^\^\n]{0,30}\^|`[^`\n]+`/;
const RICH_BLOCK_TYPES = new Set([
  'mathInline',
  'mathBlock',
  'table',
  'heading',
  'blockquote',
  'bulletList',
  'orderedList',
  'codeBlock',
  'image',
]);

export const QTYPE_DISPLAY_LABEL = {
  mcq: 'Trắc nghiệm',
  tf: 'Đúng / Sai (4 ý)',
  short: 'Trả lời ngắn',
};

function hasMathNodeInDoc(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (doc.type === 'mathInline' || doc.type === 'mathBlock') return true;
  if (Array.isArray(doc.content)) {
    return doc.content.some(hasMathNodeInDoc);
  }
  return false;
}

function hasRichNodeInDoc(doc) {
  if (!doc || typeof doc !== 'object') return false;
  if (RICH_BLOCK_TYPES.has(doc.type)) return true;
  if (doc.type === 'text' && Array.isArray(doc.marks) && doc.marks.length > 0) return true;
  if (Array.isArray(doc.content)) {
    return doc.content.some(hasRichNodeInDoc);
  }
  return false;
}

function hasRichMarkdownText(str) {
  const s = String(str || '');
  if (!s) return false;
  return RICH_MARKDOWN_RE.test(s) || hasMarkdownPipeTable(s);
}

/**
 * Kiểm tra câu hỏi đã có nội dung chưa (câu có sẵn -> mặc định Xem trước KaTeX; câu mới rỗng -> mở thẳng Chỉnh sửa).
 */
export function hasQuestionContent(q) {
  if (!q || typeof q !== 'object') return false;
  if (docToMarkdown(q.content).trim().length > 0) return true;
  if (q.qtype === 'short') {
    return Array.isArray(q.answer?.accepted) && q.answer.accepted.some((s) => String(s || '').trim().length > 0);
  }
  if (Array.isArray(q.options)) {
    return q.options.some((o) => (typeof o === 'string' ? o : docToMarkdown(o)).trim().length > 0);
  }
  return false;
}

/**
 * Kiểm tra câu hỏi có chứa công thức Toán/LaTeX hay không.
 */
export function hasQuestionMath(q) {
  if (!q || typeof q !== 'object') return false;
  if (hasMathNodeInDoc(q.content) || hasMathNodeInDoc(q.explain)) return true;
  if (MATH_DELIM_RE.test(docToInlineText(q.content))) return true;
  if (q.explain && MATH_DELIM_RE.test(docToInlineText(q.explain))) return true;
  if (Array.isArray(q.options)) {
    for (const opt of q.options) {
      const txt = typeof opt === 'string' ? opt : docToInlineText(opt);
      if (MATH_DELIM_RE.test(txt)) return true;
    }
  }
  if (q.qtype === 'short' && Array.isArray(q.answer?.accepted)) {
    for (const ans of q.answer.accepted) {
      if (MATH_DELIM_RE.test(String(ans || ''))) return true;
    }
  }
  return false;
}

/**
 * Kiểm tra câu hỏi có công thức, định dạng (đậm/nghiêng/gạch chân/sub/sup/code) hoặc bảng để bật khung xem trước trực tiếp.
 */
export function hasQuestionRichFormatting(q) {
  if (!q || typeof q !== 'object') return false;
  if (hasRichNodeInDoc(q.content) || hasRichNodeInDoc(q.explain)) return true;
  if (hasRichMarkdownText(docToMarkdown(q.content))) return true;
  if (q.explain && hasRichMarkdownText(docToMarkdown(q.explain))) return true;
  if (Array.isArray(q.options)) {
    for (const opt of q.options) {
      if (opt && typeof opt === 'object' && opt.type === 'doc') {
        if (hasRichNodeInDoc(opt)) return true;
      } else if (hasRichMarkdownText(typeof opt === 'string' ? opt : docToInlineText(opt))) {
        return true;
      }
    }
  }
  if (q.qtype === 'short' && Array.isArray(q.answer?.accepted)) {
    for (const ans of q.answer.accepted) {
      if (hasRichMarkdownText(String(ans || ''))) return true;
    }
  }
  return false;
}

function buildStemBlock(q) {
  const stemText = docToMarkdown(q?.content).trim();
  const stemBox = h('div', { className: 'kv-q-stem kv-q-preview-stem' });
  if (!stemText) {
    stemBox.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa nhập nội dung câu hỏi.'));
    return stemBox;
  }
  renderDoc(q.content, stemBox);
  return stemBox;
}

function buildMcqPreviewBlock(q) {
  const opts = Array.isArray(q?.options) ? q.options : [];
  const ansIdx = Number.isInteger(q?.answer?.index) ? q.answer.index : -1;
  const wrap = h('div', { className: 'kv-q-preview-opts' });

  opts.forEach((optVal, oIdx) => {
    const isCorrect = oIdx === ansIdx;
    const textBox = h('div', { className: 'kv-q-preview-opt-body' });
    const rawText = typeof optVal === 'string' ? optVal : docToInlineText(optVal);
    if (rawText.trim()) {
      renderOptionContent(optVal, textBox);
    } else {
      textBox.appendChild(h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '(Trống)'));
    }

    wrap.appendChild(
      h(
        'div',
        { className: `kv-q-opt-static${isCorrect ? ' is-correct' : ''}` },
        h('span', { className: 'kv-q-opt-letter' }, MCQ_LETTERS[oIdx] || String(oIdx + 1)),
        textBox,
        isCorrect ? h('span', { className: 'kv-review-pill is-ok' }, 'Đáp án đúng') : null
      )
    );
  });

  if (ansIdx < 0) {
    wrap.appendChild(h('p', { className: 'kv-app-meta kv-q-preview-warn' }, 'Chưa chọn đáp án đúng.'));
  }
  return wrap;
}

function buildTfPreviewBlock(q) {
  const opts = Array.isArray(q?.options) ? q.options : [];
  const vals = Array.isArray(q?.answer?.values) ? q.answer.values : [];
  const wrap = h('div', { className: 'kv-q-preview-opts' });

  [0, 1, 2, 3].forEach((i) => {
    const val = typeof vals[i] === 'boolean' ? vals[i] : null;
    const textBox = h('div', { className: 'kv-q-preview-opt-body' });
    const rawText = typeof opts[i] === 'string' ? opts[i] : docToInlineText(opts[i]);
    if (rawText.trim()) {
      renderOptionContent(opts[i], textBox);
    } else {
      textBox.appendChild(h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '(Trống)'));
    }

    const badge =
      val === true
        ? h('span', { className: 'kv-review-pill is-ok' }, 'Đúng')
        : val === false
          ? h('span', { className: 'kv-review-pill is-bad' }, 'Sai')
          : h('span', { className: 'kv-review-pill is-warn' }, 'Chưa chọn');

    wrap.appendChild(
      h(
        'div',
        { className: `kv-q-opt-static${val === true ? ' is-correct' : ''}` },
        h('span', { className: 'kv-q-opt-letter' }, `${TF_LETTERS[i]})`),
        textBox,
        badge
      )
    );
  });

  return wrap;
}

function buildShortPreviewBlock(q) {
  const accepted = Array.isArray(q?.answer?.accepted)
    ? q.answer.accepted.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const wrap = h('div', { className: 'kv-q-preview-opts' });

  if (!accepted.length) {
    wrap.appendChild(h('p', { className: 'kv-app-meta kv-q-preview-warn' }, 'Chưa nhập đáp án chấp nhận.'));
    return wrap;
  }

  const valBox = h('div', { className: 'kv-q-preview-opt-body' });
  accepted.forEach((ans, idx) => {
    if (idx > 0) valBox.appendChild(h('span', { className: 'kv-app-meta', style: { margin: '0 6px' } }, '|'));
    const part = h('span', { style: { display: 'inline' } });
    renderOptionContent(ans, part);
    valBox.appendChild(part);
  });

  wrap.appendChild(
    h(
      'div',
      { className: 'kv-q-opt-static is-correct' },
      h('span', { className: 'kv-review-pill is-ok' }, 'Đáp án'),
      valBox
    )
  );
  return wrap;
}

function buildExplainPreviewBlock(q) {
  if (!q?.explain) return null;
  const txt = docToMarkdown(q.explain).trim();
  if (!txt) return null;
  const expBody = h('div', { className: 'kv-q-preview-explain-body' });
  renderDoc(q.explain, expBody);
  return h(
    'div',
    { className: 'kv-q-preview-explain' },
    h('span', { className: 'kv-q-preview-explain-lbl' }, 'Giải thích'),
    expBody
  );
}

/**
 * Render phần thân xem trước KaTeX của 1 câu hỏi vào host.
 * @param {HTMLElement} host
 * @param {object} q
 */
export function renderQuestionPreviewBody(host, q) {
  if (!host || !q) return;
  clearEl(host);
  const answerBlock =
    q.qtype === 'tf'
      ? buildTfPreviewBlock(q)
      : q.qtype === 'short'
        ? buildShortPreviewBlock(q)
        : buildMcqPreviewBlock(q);
  const explainBlock = buildExplainPreviewBlock(q);

  host.append(...[buildStemBlock(q), answerBlock, explainBlock].filter(Boolean));
}

/**
 * Dựng khung xem trước KaTeX trực tiếp gọn gàng (hiển thị khi đang sửa câu có công thức Toán).
 * @param {object} q
 * @returns {{ element: HTMLElement, scheduleRefresh: () => void, destroy: () => void }}
 */
export function createLiveMathPreviewBox(q) {
  const bodyHost = h('div', { className: 'kv-app-stack kv-q-live-preview-body' });
  const element = h(
    'div',
    { className: 'kv-q-live-preview', hidden: true },
    h('span', { className: 'kv-q-live-preview-lbl' }, 'Xem trước định dạng & công thức'),
    bodyHost
  );

  let timer = 0;
  const paint = () => {
    timer = 0;
    const show = hasQuestionRichFormatting(q) || hasQuestionMath(q);
    element.hidden = !show;
    if (show) renderQuestionPreviewBody(bodyHost, q);
  };

  paint();

  return {
    element,
    scheduleRefresh() {
      if (timer) clearTimeout(timer);
      timer = window.setTimeout(paint, 140);
    },
    destroy() {
      if (timer) clearTimeout(timer);
      timer = 0;
    },
  };
}
