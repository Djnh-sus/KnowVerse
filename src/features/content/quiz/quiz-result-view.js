// src/features/content/quiz/quiz-result-view.js — Màn tổng kết Quiz: thống kê theo dạng câu, bộ lọc xem lại, làm lại câu vừa sai & gửi lại khi rớt mạng.
import { extractErrorCode, translateError } from '../../../app/errors.js';
import { createContributionRatingWidget } from '../reader-view.js';
import {
  QUIZ_TYPE_LABELS,
  collectRetryQuestions,
  filterGradedItems,
  formatSec,
} from './quiz-engine.js';
import { buildQuestionReviewCard } from './quiz-review-card.js';
import { retryPendingSubmit } from './quiz-autosave.js';
import { invalidateAfterAttemptSaved } from './quiz-submit.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

const TYPE_KEYS = ['mcq', 'tf', 'short'];

function buildTypeBreakdownRow(byType) {
  const chips = [];
  for (const key of TYPE_KEYS) {
    const stat = byType?.[key];
    if (!stat || stat.total <= 0) continue;
    const partTxt = stat.partial > 0 ? ` (${stat.partial} bán phần)` : '';
    chips.push(
      h(
        'span',
        { className: 'kv-quiz-type-stat' },
        h('span', { className: 'kv-quiz-type-stat-lbl' }, QUIZ_TYPE_LABELS[key]),
        h('strong', { className: 'kv-quiz-type-stat-val' }, `${stat.correct}/${stat.total}${partTxt}`)
      )
    );
  }
  if (!chips.length) return null;
  return h('div', { className: 'kv-quiz-type-breakdown' }, ...chips);
}

function buildSaveStatusBanner({ sb, saveErr, pendingSubmitId, onAttemptSaved, onSynced }) {
  if (!saveErr) return null;

  if (!pendingSubmitId) {
    return h(
      'div',
      { className: 'kv-banner-err', style: { marginTop: '12px' } },
      `Chưa lưu được kết quả lên máy chủ: ${translateError(saveErr, 'Hãy thử kiểm tra lại sau.')}`
    );
  }

  const msgEl = h(
    'span',
    { className: 'kv-quiz-retry-msg' },
    'Chưa lưu được kết quả lên máy chủ do mất mạng. Bài đã được lưu tạm trên máy và sẽ tự gửi khi có mạng.'
  );

  let busy = false;
  const retryBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        if (busy || !sb) return;
        busy = true;
        retryBtn.disabled = true;
        retryBtn.textContent = 'Đang gửi lại...';
        const res = await retryPendingSubmit(sb, pendingSubmitId);
        busy = false;
        if (res.ok) {
          bannerEl.className = 'kv-banner-ok kv-quiz-retry-banner';
          msgEl.textContent = 'Đã lưu kết quả lên máy chủ thành công.';
          retryBtn.remove();
          invalidateAfterAttemptSaved(onAttemptSaved);
          onSynced?.();
          showToast('Đã lưu kết quả bài làm lên máy chủ.');
          return;
        }
        if (res.networkError) {
          retryBtn.disabled = false;
          retryBtn.textContent = 'Thử lưu lại kết quả';
          showToast('Vẫn chưa có kết nối mạng. Thử lại sau vài giây.');
          return;
        }
        bannerEl.className = 'kv-banner-err kv-quiz-retry-banner';
        msgEl.textContent = `Máy chủ không nhận bài lưu lại: ${translateError(res.error, 'Yêu cầu đã hết hiệu lực.')}`;
        retryBtn.remove();
      },
    },
    'Thử lưu lại kết quả'
  );

  const bannerEl = h('div', { className: 'kv-banner-err kv-quiz-retry-banner' }, msgEl, retryBtn);
  return bannerEl;
}

/**
 * Hiển thị màn tổng kết bài làm kèm danh sách xem lại từng câu.
 */
export function renderQuizResultView({
  sb,
  host,
  topStrip,
  modal,
  mode,
  contributionId = null,
  classPostMeta = null,
  latestContribMeta = null,
  latestMyStars = 0,
  onRated = null,
  gradedItems,
  summary,
  durationSec,
  autoSubmitted = false,
  saveErr = null,
  pendingSubmitId = '',
  priorClassPostAttempts = 0,
  onAttemptSaved = null,
  onRetryHub = null,
  onRetrySame = null,
  onRetryWrong = null,
  onAfterFilterRender = null,
}) {
  topStrip.hidden = true;
  clearEl(host);

  const dueAt = classPostMeta?.dueAt || null;
  const maxAttempts =
    Number.isInteger(Number(classPostMeta?.maxAttempts)) && Number(classPostMeta.maxAttempts) > 0
      ? Number(classPostMeta.maxAttempts)
      : null;
  const saveErrCode = extractErrorCode(saveErr);
  const isExpiredNow = Boolean(dueAt && Date.now() > new Date(dueAt).getTime());
  const nextUsedAttempts = !saveErr
    ? priorClassPostAttempts + 1
    : saveErrCode === 'max_attempts_reached' && maxAttempts
      ? maxAttempts
      : priorClassPostAttempts;
  const isCapReachedNow = Boolean(maxAttempts && nextUsedAttempts >= maxAttempts);
  const canRetry = !(isExpiredNow || isCapReachedNow);
  const retryBlockedNote = isExpiredNow
    ? 'Bài tập đã quá hạn nộp nên không thể làm thêm lượt mới.'
    : isCapReachedNow
      ? `Bạn đã dùng đủ ${nextUsedAttempts}/${maxAttempts} lượt làm bài cho phép.`
      : '';

  const wrongRetryQuestions = collectRetryQuestions(gradedItems);

  const ratingBar =
    mode === 'set' &&
    contributionId &&
    (!latestContribMeta || (latestContribMeta.state !== 'hidden' && latestContribMeta.visibility !== 'private'))
      ? createContributionRatingWidget({
          contributionId,
          authorId: latestContribMeta?.author_id || null,
          initialMyStars: latestMyStars,
          compact: false,
          promptText: 'Chấm sao đánh giá bộ đề này:',
          ownText: 'Đây là bộ đề đóng góp của bạn.',
          onRated: (starVal) => onRated?.(starVal),
        })
      : null;

  const saveBannerEl = buildSaveStatusBanner({
    sb,
    saveErr,
    pendingSubmitId,
    onAttemptSaved,
  });

  const attemptStatusEl =
    classPostMeta && (maxAttempts || isExpiredNow)
      ? h(
          'div',
          { className: 'kv-pill-row', style: { marginTop: '10px' } },
          maxAttempts
            ? h(
                'span',
                { className: `kv-chip${isCapReachedNow ? ' is-warn' : ''}` },
                `Số lượt đã dùng: ${Math.min(nextUsedAttempts, maxAttempts)}/${maxAttempts}`
              )
            : null,
          isExpiredNow ? h('span', { className: 'kv-chip is-warn' }, 'Đã quá hạn nộp') : null
        )
      : null;

  const retryWrongBtn =
    canRetry && wrongRetryQuestions.length > 0 && typeof onRetryWrong === 'function'
      ? h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost kv-quiz-retry-wrong-btn',
            onClick: () => onRetryWrong(wrongRetryQuestions),
          },
          `Làm lại các câu vừa sai (${wrongRetryQuestions.length})`
        )
      : null;

  const footerEl = canRetry
    ? typeof onRetryHub === 'function'
      ? h(
          'div',
          { className: 'kv-app-actions-end kv-quiz-result-actions' },
          retryWrongBtn,
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost',
              onClick: () => {
                modal.close();
                onRetryHub();
              },
            },
            'Chọn lọc & làm lượt mới'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary',
              onClick: () => onRetrySame?.(),
            },
            'Làm lại ngay'
          )
        )
      : h(
          'div',
          { className: 'kv-app-actions-end kv-quiz-result-actions' },
          retryWrongBtn,
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary',
              onClick: () => onRetrySame?.(),
            },
            'Làm lại đề này'
          )
        )
    : h(
        'div',
        { className: 'kv-app-actions-end', style: { marginTop: '14px', alignItems: 'center', gap: '10px' } },
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, retryBlockedNote),
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost',
            onClick: () => modal.close(),
          },
          'Đóng'
        )
      );

  const summaryCard = h(
    'div',
    { className: 'kv-app-card kv-quiz-summary' },
    h(
      'div',
      { className: 'kv-stat-grid' },
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, `${summary.score.toFixed(2)} / 10`),
        h('span', { className: 'kv-stat-lbl' }, 'Điểm số')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, `${summary.fullCorrect} / ${gradedItems.length}`),
        h('span', { className: 'kv-stat-lbl' }, 'Câu trọn điểm')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, formatSec(durationSec)),
        h('span', { className: 'kv-stat-lbl' }, autoSubmitted ? 'Hết giờ' : 'Thời gian làm')
      )
    ),
    buildTypeBreakdownRow(summary.byType),
    saveBannerEl,
    attemptStatusEl,
    ratingBar,
    footerEl
  );

  // Bộ lọc danh sách câu xem lại: Tất cả / Chỉ câu sai / Chưa trọn điểm
  const indexedItems = gradedItems.map((item, origIdx) => ({ ...item, origIdx }));
  const wrongCount = indexedItems.filter((it) => !it.is_correct && it.points <= 0).length;
  const notFullCount = indexedItems.filter((it) => !it.is_correct).length;
  let activeFilter = 'all';

  const filterBar = h('div', { className: 'kv-subtabs kv-quiz-result-filters', role: 'tablist', 'aria-label': 'Lọc câu xem lại' });
  const reviewList = h('div', { className: 'kv-app-stack', style: { marginTop: '10px' } });

  const filterTabs = [
    { key: 'all', label: `Tất cả (${gradedItems.length})` },
    { key: 'wrong', label: `Chỉ câu sai (${wrongCount})` },
    { key: 'not_full', label: `Chưa trọn điểm (${notFullCount})` },
  ];

  const drawReviewList = (notifyResize = false) => {
    clearEl(filterBar);
    filterTabs.forEach((tab) => {
      const on = activeFilter === tab.key;
      filterBar.appendChild(
        h(
          'button',
          {
            type: 'button',
            role: 'tab',
            'aria-selected': String(on),
            className: `kv-subtab${on ? ' is-active' : ''}`,
            onClick: () => {
              if (activeFilter === tab.key) return;
              activeFilter = tab.key;
              drawReviewList(true);
            },
          },
          tab.label
        )
      );
    });

    clearEl(reviewList);
    const shown = filterGradedItems(indexedItems, activeFilter);
    if (!shown.length) {
      reviewList.appendChild(
        renderStateBox(
          'empty',
          activeFilter === 'wrong'
            ? 'Không có câu sai hoàn toàn nào trong lượt này.'
            : 'Bạn đã đạt trọn điểm ở tất cả các câu hỏi.',
          null,
          { inline: true }
        )
      );
    } else {
      shown.forEach((item) => {
        reviewList.appendChild(
          buildQuestionReviewCard({
            q: item.q,
            numberLabel: item.origIdx + 1,
            isCorrect: item.is_correct,
            points: item.points,
            response: item.dbResponse,
            variant: 'student',
            sb,
          })
        );
      });
    }
    if (notifyResize) onAfterFilterRender?.();
  };

  drawReviewList(false);
  host.append(summaryCard, filterBar, reviewList);
}
