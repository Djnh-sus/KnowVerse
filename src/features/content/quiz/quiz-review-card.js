// src/features/content/quiz/quiz-review-card.js — Thẻ xem lại câu hỏi dùng chung cho màn kết quả Quiz và màn giáo viên xem chi tiết bài làm.
import { renderDoc, renderOptionContent } from '../../editor/doc.js';
import { gradeSingleQuestion } from './quiz-engine.js';
import { h } from '../../../ui/dom.js';

const MCQ_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TF_LETTERS = ['a', 'b', 'c', 'd'];

function formatBoolVi(val, emptyText = 'Trống') {
  if (val === true) return 'Đúng';
  if (val === false) return 'Sai';
  return emptyText;
}

function getTypeLabel(qtype) {
  if (qtype === 'tf') return 'Đúng / Sai';
  if (qtype === 'short') return 'Trả lời ngắn';
  return 'Trắc nghiệm';
}

function resolvePoints(q, isCorrect, rawPoints, response) {
  if (typeof rawPoints === 'number' && Number.isFinite(rawPoints)) return rawPoints;
  if (isCorrect) return 1;
  if (q?.qtype === 'tf') {
    return gradeSingleQuestion(q, response ? { values: response.values } : null).points;
  }
  return 0;
}

function buildMcqReviewBody(q, response, isTeacher) {
  const displayOpts = Array.isArray(q.displayOpts)
    ? q.displayOpts
    : (Array.isArray(q.options) ? q.options : []).map((opt, origIdx) => ({ opt, origIdx }));
  const correctOrig = Number.isInteger(Number(q.answer?.index)) ? Number(q.answer.index) : -1;
  const chosenOrig = typeof response?.index === 'number' ? response.index : null;
  const optsEl = h('div', { className: 'kv-q-options' });

  displayOpts.forEach((optItem, optIdx) => {
    const letter = MCQ_LETTERS[optIdx] || String.fromCharCode(65 + optIdx);
    const isRight = optItem.origIdx === correctOrig;
    const isPicked = chosenOrig !== null && optItem.origIdx === chosenOrig;

    const optBody = h('span', { className: 'kv-q-opt-body' });
    renderOptionContent(optItem.opt, optBody);

    let roleBadge = null;
    if (isTeacher) {
      if (isRight && isPicked) roleBadge = h('span', { className: 'kv-review-pill is-ok' }, 'Chọn đúng');
      else if (isRight) roleBadge = h('span', { className: 'kv-review-pill is-ok' }, 'Đáp án đúng');
      else if (isPicked) roleBadge = h('span', { className: 'kv-review-pill is-wrong' }, 'Học sinh chọn');
    }

    optsEl.appendChild(
      h(
        'div',
        {
          className: `kv-q-opt-static${isRight ? ' is-correct' : ''}${isPicked && !isRight ? ' is-wrong-pick' : ''}`,
        },
        h('span', { className: 'kv-q-opt-letter' }, isTeacher ? `${letter}.` : letter),
        optBody,
        roleBadge
      )
    );
  });

  if (isTeacher && chosenOrig === null) {
    optsEl.appendChild(h('p', { className: 'kv-app-meta', style: { margin: '2px 0 0' } }, 'Học sinh bỏ trống câu này.'));
  }

  return optsEl;
}

function buildTfReviewBody(q, response, isTeacher) {
  const expVals = Array.isArray(q.answer?.values) ? q.answer.values : [];
  const usrVals = Array.isArray(response?.values) ? response.values : [];
  const tfItems = Array.isArray(q.displayTfOpts)
    ? q.displayTfOpts
    : (Array.isArray(q.options) ? q.options : []).slice(0, 4).map((opt, origIdx) => ({ opt, origIdx }));
  const tfReview = h('div', { className: 'kv-q-tf-list' });

  tfItems.forEach((tfItem, dispIdx) => {
    const stmtEl = h('div', { className: 'kv-q-tf-stmt' });
    renderOptionContent(tfItem.opt ?? '', stmtEl);

    const rawExp = expVals[tfItem.origIdx];
    const hasExp = typeof rawExp === 'boolean';
    const exp = hasExp ? rawExp : null;
    const usr = usrVals[tfItem.origIdx];
    const hasUsr = typeof usr === 'boolean';
    const subOk = hasExp && hasUsr && usr === exp;

    const statusNode = isTeacher
      ? h(
          'div',
          { className: 'kv-pill-row', style: { flexShrink: 0 } },
          h('span', { className: `kv-review-pill ${hasExp ? (subOk ? 'is-ok' : 'is-wrong') : ''}` }, `Chọn: ${formatBoolVi(hasUsr ? usr : null, 'Bỏ trống')}`),
          h('span', { className: 'kv-chip' }, `Đáp án: ${hasExp ? formatBoolVi(exp) : 'Chưa rõ'}`)
        )
      : h(
          'span',
          { className: `kv-review-pill ${hasExp ? (subOk ? 'is-ok' : 'is-wrong') : ''}` },
          `Đáp án: ${hasExp ? formatBoolVi(exp) : 'Chưa rõ'} (Bạn chọn: ${formatBoolVi(hasUsr ? usr : null)})`
        );

    tfReview.appendChild(
      h(
        'div',
        { className: `kv-q-tf-row${isTeacher ? ` kv-q-opt-static${subOk ? ' is-correct' : hasUsr ? ' is-wrong-pick' : ''}` : ''}` },
        h('span', { className: 'kv-q-opt-letter' }, `${TF_LETTERS[dispIdx] || String.fromCharCode(97 + dispIdx)})`),
        stmtEl,
        statusNode
      )
    );
  });

  return tfReview;
}

function buildShortReviewBody(q, response, isCorrect, isTeacher) {
  const pickedText = String(response?.text ?? '').trim();
  const accepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted.filter(Boolean) : [];

  if (isTeacher) {
    return h(
      'div',
      { className: 'kv-app-stack', style: { gap: '6px' } },
      h(
        'div',
        { className: `kv-q-opt-static ${isCorrect ? 'is-correct' : 'is-wrong-pick'}` },
        h('strong', null, 'Bài làm:'),
        h('span', null, pickedText || 'Bỏ trống')
      ),
      h(
        'div',
        { className: 'kv-q-opt-static is-correct' },
        h('strong', null, 'Đáp án đúng:'),
        h('span', null, accepted.length ? accepted.join(' hoặc ') : 'Chưa thiết lập')
      )
    );
  }

  return h(
    'div',
    { className: 'kv-short-review' },
    h('p', { className: 'kv-app-meta' }, `Câu trả lời của bạn: ${pickedText || '(Bỏ trống)'}`),
    h('p', { className: 'kv-app-desc', style: { color: '#a7f3d0', marginTop: '4px' } }, `Đáp án chấp nhận: ${accepted.join(' / ')}`)
  );
}

/**
 * Dựng thẻ xem lại 1 câu hỏi (MCQ / Đúng-Sai 4 ý bán phần / Trả lời ngắn + lời giải KaTeX/bảng).
 * @param {{ q: object, numberLabel?: number|string, isCorrect: boolean, points?: number, response?: object|null, variant?: 'student'|'teacher', sb?: object }} opts
 */
export function buildQuestionReviewCard({
  q,
  numberLabel,
  isCorrect = false,
  points = undefined,
  response = null,
  variant = 'student',
  sb = null,
} = {}) {
  const isTeacher = variant === 'teacher';
  const ok = Boolean(isCorrect);
  const resolvedPoints = resolvePoints(q, ok, points, response);
  const badgeCls = ok ? 'is-ok' : resolvedPoints > 0 ? 'is-part' : 'is-wrong';
  const badgeTxt = ok ? 'Đúng' : resolvedPoints > 0 ? `+${resolvedPoints} điểm` : 'Sai';
  const numText = numberLabel != null ? `Câu ${numberLabel}` : `Câu ${q.position ?? 1}`;

  const qCard = h('div', {
    className: isTeacher ? `kv-q-card kv-q-review kv-app-stack ${badgeCls}` : `kv-app-card kv-q-card kv-q-review ${badgeCls}`,
  });

  qCard.appendChild(
    h(
      'div',
      { className: 'kv-q-head' },
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: 'kv-chip kv-q-num-badge' }, numText),
        h('span', { className: isTeacher ? 'kv-chip kv-q-type-tag' : 'kv-app-meta kv-q-type-tag', style: isTeacher ? undefined : { margin: '0' } }, getTypeLabel(q.qtype))
      ),
      h('span', { className: `kv-review-pill ${badgeCls}` }, badgeTxt)
    )
  );

  const stemEl = h('div', { className: isTeacher ? 'kv-doc-body kv-q-stem' : 'kv-q-stem' });
  renderDoc(q.content, stemEl, sb ? { sb } : undefined);
  qCard.appendChild(stemEl);

  if (q.qtype === 'tf' && Array.isArray(q.options)) {
    qCard.appendChild(buildTfReviewBody(q, response, isTeacher));
  } else if (q.qtype === 'mcq' && (Array.isArray(q.displayOpts) || Array.isArray(q.options))) {
    qCard.appendChild(buildMcqReviewBody(q, response, isTeacher));
  } else {
    qCard.appendChild(buildShortReviewBody(q, response, ok, isTeacher));
  }

  if (q.explain && typeof q.explain === 'object') {
    const expBody = h('div', { className: isTeacher ? 'kv-doc-body' : undefined });
    renderDoc(q.explain, expBody, sb ? { sb } : undefined);
    const hasVisibleExplain = Boolean(expBody.textContent.trim() || expBody.querySelector('img, table, .katex, svg'));
    if (hasVisibleExplain) {
      qCard.appendChild(
        h(
          'div',
          { className: 'kv-q-explain' },
          h('strong', { className: 'kv-q-explain-lbl' }, isTeacher ? 'Giải thích:' : 'Lời giải:'),
          expBody
        )
      );
    }
  }

  return qCard;
}
