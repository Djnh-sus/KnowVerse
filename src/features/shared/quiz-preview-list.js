// src/features/shared/quiz-preview-list.js — Thành phần xem nhanh câu hỏi (giữ nguyên render rich-doc & Đ/S KaTeX) dùng chung.
import { renderDoc, renderOptionContent, extractPlainText } from '../editor/doc.js';
import { h, renderStateBox } from '../../ui/dom.js';
import { getQtypeLabel } from './labels.js';

const MCQ_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TF_LETTERS = ['a', 'b', 'c', 'd'];

function hasRichNode(doc) {
  return Array.isArray(doc?.content) && doc.content.some((n) => n?.type === 'table' || n?.type === 'image');
}

function hasOptionContent(optVal) {
  if (typeof optVal === 'string') return optVal.trim().length > 0;
  return Boolean(extractPlainText(optVal, 20) || hasRichNode(optVal));
}

/**
 * Dựng khối đáp án cho 1 câu hỏi (Trắc nghiệm, Đúng/Sai 4 ý rich-doc KaTeX, hoặc Trả lời ngắn).
 */
export function renderQuestionAnswersBlock(q, { sb = null, variant = 'bank' } = {}) {
  const docOpts = sb ? { sb } : undefined;
  const wrapCls = variant === 'review' ? 'kv-q-options' : 'kv-q-preview-opts';
  const bodyCls = variant === 'review' ? 'kv-q-opt-body' : 'kv-q-preview-opt-body';
  const wrap = h('div', { className: wrapCls });

  if (q.qtype === 'tf') {
    const opts = Array.isArray(q.options) ? q.options : [];
    const vals = Array.isArray(q.answer?.values) ? q.answer.values : [];
    const count = variant === 'review' ? Math.max(opts.length, 4) : 4;
    for (let i = 0; i < count; i += 1) {
      const val = typeof vals[i] === 'boolean' ? vals[i] : null;
      const optVal = opts[i];
      if (variant === 'review' && i >= opts.length && val === null) continue;
      const bodyEl = h('div', { className: bodyCls });
      if (hasOptionContent(optVal)) {
        renderOptionContent(optVal, bodyEl, docOpts);
      } else {
        bodyEl.appendChild(h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '(Trống)'));
      }

      const badge =
        val === true
          ? h('span', { className: 'kv-review-pill is-ok', style: { flexShrink: 0 } }, 'Đúng')
          : val === false
            ? h('span', { className: 'kv-review-pill is-bad', style: { flexShrink: 0 } }, 'Sai')
            : h('span', { className: 'kv-review-pill is-warn', style: { flexShrink: 0 } }, 'Chưa chọn');

      wrap.appendChild(
        h(
          'div',
          { className: `kv-q-opt-static${val === true ? ' is-correct' : ''}` },
          h('span', { className: 'kv-q-opt-letter' }, `${TF_LETTERS[i] || i + 1})`),
          bodyEl,
          badge
        )
      );
    }
    return wrap;
  }

  if (q.qtype === 'short') {
    const accepted = Array.isArray(q.answer?.accepted)
      ? q.answer.accepted.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    if (!accepted.length) {
      wrap.appendChild(h('p', { className: 'kv-app-meta kv-q-preview-warn' }, 'Chưa có đáp án chấp nhận.'));
      return wrap;
    }
    const valBox = h('div', { className: bodyCls });
    accepted.forEach((ans, idx) => {
      if (idx > 0) valBox.appendChild(h('span', { className: 'kv-app-meta', style: { margin: '0 6px' } }, '|'));
      const part = h('span', { style: { display: 'inline' } });
      renderOptionContent(ans, part, docOpts);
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

  const opts = Array.isArray(q.options) ? q.options : [];
  const ansIdx = Number.isInteger(q.answer?.index) ? q.answer.index : -1;
  opts.forEach((optVal, oIdx) => {
    const isCorrect = oIdx === ansIdx;
    const bodyEl = h('div', { className: bodyCls });
    if (hasOptionContent(optVal)) {
      renderOptionContent(optVal, bodyEl, docOpts);
    } else {
      bodyEl.appendChild(h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '(Trống)'));
    }

    wrap.appendChild(
      h(
        'div',
        { className: `kv-q-opt-static${isCorrect ? ' is-correct' : ''}` },
        h('span', { className: 'kv-q-opt-letter' }, MCQ_LETTERS[oIdx] || String(oIdx + 1)),
        bodyEl,
        isCorrect ? h('span', { className: 'kv-review-pill is-ok' }, 'Đáp án đúng') : null
      )
    );
  });

  if (ansIdx < 0) {
    wrap.appendChild(h('p', { className: 'kv-app-meta kv-q-preview-warn' }, 'Chưa chọn đáp án đúng.'));
  }
  return wrap;
}

/**
 * Dựng 1 thẻ xem nhanh câu hỏi đầy đủ (tiêu đề, đề bài rich-doc, đáp án, giải thích).
 */
export function renderQuestionPreviewCard(
  q,
  displayIndex,
  {
    sb = null,
    variant = 'bank',
    extraBadges = [],
    headerRight = null,
    footerEl = null,
    showValidityPill = false,
  } = {}
) {
  const docOpts = sb ? { sb } : undefined;
  const stemBox = h('div', { className: variant === 'review' ? 'kv-q-stem' : 'kv-q-stem kv-q-preview-stem' });
  const stemPlain = extractPlainText(q.content, 40);
  if (stemPlain || hasRichNode(q.content)) {
    renderDoc(q.content, stemBox, docOpts);
  } else {
    stemBox.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, '(Câu hỏi trống)'));
  }

  let explainBox = null;
  if (q.explain && (extractPlainText(q.explain, 20) || hasRichNode(q.explain))) {
    const expBody = h('div', { className: variant === 'review' ? null : 'kv-q-preview-explain-body' });
    renderDoc(q.explain, expBody, docOpts);
    explainBox =
      variant === 'review'
        ? h('div', { className: 'kv-q-explain' }, h('strong', null, 'Giải thích: '), expBody)
        : h(
            'div',
            { className: 'kv-q-preview-explain' },
            h('span', { className: 'kv-q-preview-explain-lbl' }, 'Giải thích'),
            expBody
          );
  }

  const isInvalid = q.valid === false;
  const cardCls =
    variant === 'review'
      ? `kv-q-card${isInvalid ? ' is-invalid' : ''}`
      : 'kv-sysbank-q-item';

  const headBadges = [
    h('span', { className: variant === 'review' ? 'kv-chip' : 'kv-chip kv-sysbank-q-num' }, `Câu ${displayIndex}`),
    h('span', { className: 'kv-chip' }, getQtypeLabel(q.qtype)),
    q.no_shuffle ? h('span', { className: 'kv-chip' }, 'Giữ thứ tự') : null,
    showValidityPill
      ? isInvalid
        ? h('span', { className: 'kv-review-pill is-bad' }, 'Câu chưa hợp lệ')
        : h('span', { className: 'kv-review-pill is-ok' }, 'Hợp lệ')
      : isInvalid
        ? h('span', { className: 'kv-review-pill is-bad' }, 'Cần kiểm tra')
        : null,
    ...(Array.isArray(extraBadges) ? extraBadges : []),
  ].filter(Boolean);

  return h(
    variant === 'review' ? 'div' : 'article',
    { className: cardCls },
    h(
      'div',
      { className: variant === 'review' ? 'kv-q-head' : 'kv-sysbank-q-head' },
      h('div', { className: 'kv-pill-row' }, ...headBadges),
      headerRight
    ),
    stemBox,
    renderQuestionAnswersBlock(q, { sb, variant }),
    explainBox,
    footerEl
  );
}

/**
 * Dựng toàn bộ danh sách câu hỏi xem nhanh vào container đích.
 */
export function renderQuizPreviewList(
  container,
  questions,
  {
    sb = null,
    variant = 'bank',
    emptyText = 'Bộ đề chưa có câu hỏi nào.',
    showValidityPill = false,
    getExtraBadges = null,
    getHeaderRight = null,
    getFooterEl = null,
  } = {}
) {
  const list = Array.isArray(questions) ? questions : [];
  if (!list.length) {
    container.appendChild(renderStateBox('empty', emptyText));
    return;
  }
  list.forEach((q, idx) => {
    const num = idx + 1;
    container.appendChild(
      renderQuestionPreviewCard(q, num, {
        sb,
        variant,
        showValidityPill,
        extraBadges: typeof getExtraBadges === 'function' ? getExtraBadges(q, num) : [],
        headerRight: typeof getHeaderRight === 'function' ? getHeaderRight(q, num) : null,
        footerEl: typeof getFooterEl === 'function' ? getFooterEl(q, num) : null,
      })
    );
  });
}
