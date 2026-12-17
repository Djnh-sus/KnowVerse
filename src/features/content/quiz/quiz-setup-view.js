// src/features/content/quiz/quiz-setup-view.js — Màn chuẩn bị trước khi làm bài: cấu hình phiên, thông tin bài giao lớp và thẻ khôi phục nháp dở.
import { renderDoc } from '../../editor/doc.js';
import { countQuestionsByType, normalizeTypeQuotas, sumTypeQuotas } from '../../editor/quiz-type-quota-modal.js';
import { createQuizSessionConfigUI, formatSessionConfigSummary } from './quiz-session-config.js';
import { formatSec } from './quiz-engine.js';
import { h, clearEl, formatDateTime } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

function normalizeCompareText(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function buildClassMetaChips(classPostMeta, { dueAt, maxAttempts, usedAttempts, isExpired }) {
  if (!classPostMeta) return null;
  const chips = [];
  if (dueAt) {
    chips.push(h('span', { className: `kv-chip${isExpired ? ' is-warn' : ''}` }, `Hạn nộp: ${formatDateTime(dueAt)}`));
  }
  if (maxAttempts) {
    chips.push(h('span', { className: 'kv-chip' }, `Số lượt: ${usedAttempts}/${maxAttempts}`));
  }
  if (!chips.length) return null;
  return h('div', { className: 'kv-pill-row kv-quiz-setup-chips' }, ...chips);
}

function buildClassNoticeBanner(classPostMeta, { title, blockedReason }) {
  if (!classPostMeta && !blockedReason) return null;
  const body = classPostMeta?.body;
  const noteBox =
    body && typeof body === 'object' && body.kind !== 'quiz'
      ? (() => {
          const nb = h('div', { className: 'kv-doc-body' });
          renderDoc(body, nb);
          const normNote = normalizeCompareText(nb.textContent);
          const normTitle = normalizeCompareText(title);
          const hasRichMedia = Boolean(nb.querySelector('img, audio, video, iframe, table, .katex'));
          if (!hasRichMedia && (!normNote || normNote === normTitle)) return null;
          return nb;
        })()
      : null;

  if (!noteBox && !blockedReason) return null;

  return h(
    'div',
    {
      className: `${blockedReason ? 'kv-banner-err' : 'kv-app-card'} kv-quiz-setup-banner`,
    },
    noteBox,
    blockedReason ? h('p', { className: 'kv-quiz-setup-block-msg' }, blockedReason) : null
  );
}

function buildDraftResumeCard(draft, { onResume, onDiscard }) {
  if (!draft) return null;
  const answered = Math.max(0, Number(draft.answered) || 0);
  const total = Math.max(1, Number(draft.total) || 1);
  const deadlineAt = Number(draft.deadlineAt) || 0;
  let timeNote = '';
  if (deadlineAt > 0) {
    const leftSec = Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000));
    timeNote = leftSec > 0 ? ` · Còn lại ${formatSec(leftSec)}` : ' · Đã hết thời gian làm bài';
  }

  let cardEl = null;
  cardEl = h(
    'div',
    { className: 'kv-quiz-draft-banner' },
    h(
      'div',
      { className: 'kv-quiz-draft-info' },
      h('strong', { className: 'kv-quiz-draft-title' }, `Bạn có bài làm đang dở (${answered}/${total} câu).`),
      timeNote ? h('span', { className: 'kv-quiz-draft-meta' }, timeNote.replace(/^ · /, '')) : null
    ),
    h(
      'div',
      { className: 'kv-quiz-draft-actions' },
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => onResume?.(draft),
        },
        'Tiếp tục làm'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => {
            onDiscard?.();
            cardEl?.remove();
          },
        },
        'Bắt đầu lại'
      )
    )
  );
  return cardEl;
}

/**
 * Hiển thị màn cấu hình trước khi bắt đầu làm bài.
 */
export function renderQuizSetupView({
  host,
  topStrip,
  title,
  rawQuestions,
  authorPresets,
  classPostMeta = null,
  existingDraft = null,
  onResumeDraft = null,
  onDiscardDraft = null,
  onStart = null,
}) {
  topStrip.hidden = true;
  clearEl(host);

  const presetTimeSec = Number(authorPresets?.presetTimeSec) > 0 ? Number(authorPresets.presetTimeSec) : 0;
  const totalQuestions = rawQuestions.length;
  const availCounts = countQuestionsByType(rawQuestions);
  const lockedQuotas =
    availCounts.typesCount >= 2 ? normalizeTypeQuotas(authorPresets?.presetTypeQuotas, availCounts) : null;
  const lockedCount = lockedQuotas
    ? sumTypeQuotas(lockedQuotas)
    : Number.isInteger(authorPresets?.presetQuestionCount) && authorPresets.presetQuestionCount > 0
      ? Math.max(1, Math.min(totalQuestions, authorPresets.presetQuestionCount))
      : null;
  const hasAuthorShuffleLock = typeof authorPresets?.presetShuffle === 'boolean';
  const hasAuthorShuffleOptLock = typeof authorPresets?.presetShuffleOptions === 'boolean';

  const dueAt = classPostMeta?.dueAt || null;
  const maxAttempts =
    Number.isInteger(Number(classPostMeta?.maxAttempts)) && Number(classPostMeta.maxAttempts) > 0
      ? Number(classPostMeta.maxAttempts)
      : null;
  const usedAttempts = Number(authorPresets?.priorClassPostAttempts || 0);
  const isExpired = Boolean(dueAt && Date.now() > new Date(dueAt).getTime());
  const isAttemptCapReached = Boolean(maxAttempts && usedAttempts >= maxAttempts);
  const blockedReason = isExpired
    ? 'Bài tập đã quá hạn nộp.'
    : isAttemptCapReached
      ? `Bạn đã hoàn thành đủ ${usedAttempts}/${maxAttempts} lượt làm bài.`
      : '';

  const summaryDescEl = h('p', { className: 'kv-app-desc', style: { margin: '4px 0 0' } }, '');

  const configUI = createQuizSessionConfigUI({
    totalQuestions,
    availCounts,
    initialState: {
      countMode: 'all',
      customCount: totalQuestions,
      shuffleQuestions: hasAuthorShuffleLock ? authorPresets.presetShuffle : true,
      shuffleOptions: hasAuthorShuffleOptLock
        ? authorPresets.presetShuffleOptions
        : hasAuthorShuffleLock
          ? authorPresets.presetShuffle
          : true,
      timeLimitSec: presetTimeSec > 0 ? presetTimeSec : 0,
    },
    locks: {
      lockedCount,
      lockedQuotas,
      hasAuthorShuffleLock,
      hasAuthorShuffleOptLock,
      presetTimeSec,
    },
    onChange: (state) => {
      summaryDescEl.textContent = `${formatSessionConfigSummary(state)}.`;
    },
  });

  summaryDescEl.textContent = `${formatSessionConfigSummary(configUI.getState())}.`;

  const startBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary',
      disabled: Boolean(blockedReason),
      style: { marginTop: '16px', minWidth: '200px' },
      onClick: () => {
        if (blockedReason) return;
        if (dueAt && Date.now() > new Date(dueAt).getTime()) {
          startBtn.disabled = true;
          startBtn.textContent = 'Không thể làm tiếp';
          showToast('Bài tập đã quá hạn nộp.');
          return;
        }
        const cfg = configUI.getState();
        onStart?.({
          timeLimitSec: cfg.timeLimitSec,
          count: cfg.effectiveCount,
          typeQuotas: cfg.effectiveTypeQuotas,
          shuffleQuestions: cfg.shuffleQuestions,
          shuffleOptions: cfg.shuffleOptions,
          priorClassPostAttempts: usedAttempts,
        });
      },
    },
    blockedReason ? 'Không thể làm tiếp' : 'Bắt đầu làm bài'
  );

  const classMetaChips = buildClassMetaChips(classPostMeta, {
    dueAt,
    maxAttempts,
    usedAttempts,
    isExpired,
  });

  const classNoticeBanner = buildClassNoticeBanner(classPostMeta, {
    title,
    blockedReason,
  });

  const draftCard = !blockedReason
    ? buildDraftResumeCard(existingDraft, {
        onResume: (draft) => onResumeDraft?.(draft),
        onDiscard: () => onDiscardDraft?.(),
      })
    : null;

  const setupRows = h('div', { className: 'kv-quiz-setup-card' }, ...configUI.rows);

  host.appendChild(
    h(
      'div',
      { className: 'kv-empty-stage kv-manage-empty-fill' },
      h('p', { className: 'kv-app-card-title', style: { fontSize: '18px' } }, title),
      summaryDescEl,
      classMetaChips,
      classNoticeBanner,
      draftCard,
      setupRows,
      startBtn
    )
  );

  return {
    destroy() {
      configUI.destroy?.();
    },
  };
}
