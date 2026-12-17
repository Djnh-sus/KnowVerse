// src/features/content/quiz/quiz-header-bar.js — Gắn nút Nộp bài lên thanh tiêu đề trên cùng và dựng thanh trạng thái 1 hàng gọn.
import { formatSec } from './quiz-engine.js';
import { h, clearEl } from '../../../ui/dom.js';

/**
 * Gắn nút "Nộp bài" vào góc phải thanh đầu trang (.kv-page-bar) và dựng thanh trạng thái 1 hàng (.kv-quiz-topstrip-row).
 */
export function mountQuizAttemptHeader({
  modal = null,
  topStrip,
  navCtrl,
  totalQuestions,
  hasDeadline = false,
  initialRemainingSec = 0,
  onSubmitClick,
  onRestoreHeader = null,
}) {
  const submitBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm kv-quiz-submit-btn',
      onClick: () => onSubmitClick?.(),
    },
    'Nộp bài'
  );

  const mountedInPageBar = Boolean(modal && typeof modal.setHeaderExtra === 'function');
  if (mountedInPageBar) {
    modal.panel?.classList?.add('is-quiz-attempt');
    modal.setHeaderExtra(submitBtn);
  }

  clearEl(topStrip);
  topStrip.hidden = false;

  const progValEl = h('strong', { className: 'kv-quiz-prog-val' }, `0/${totalQuestions}`);
  const progressEl = h(
    'span',
    { className: 'kv-quiz-progress' },
    h('span', { className: 'kv-quiz-prog-lbl' }, 'Đã làm: '),
    progValEl
  );

  const tabWarnBadge = h('span', { className: 'kv-review-pill is-warn kv-quiz-leave-chip', hidden: true }, '');
  const timerBadge = h(
    'span',
    { className: 'kv-quiz-timer' },
    hasDeadline ? formatSec(initialRemainingSec) : 'Không giới hạn'
  );

  const rightSlot = h(
    'div',
    { className: 'kv-quiz-topstrip-right' },
    tabWarnBadge,
    timerBadge,
    navCtrl.toggleBtn,
    mountedInPageBar ? null : submitBtn
  );

  const topRow = h('div', { className: 'kv-quiz-topstrip-row' }, progressEl, rightSlot);
  topStrip.append(topRow, navCtrl.drawerEl);

  let cleaned = false;

  return {
    submitBtn,
    setProgress(answered, total) {
      progValEl.textContent = `${answered}/${total}`;
    },
    setRemainingSec(leftSec) {
      if (!hasDeadline) return;
      timerBadge.textContent = formatSec(leftSec);
      timerBadge.classList.toggle('is-urgent', leftSec <= 60);
    },
    setLeaveCount(totalLeaves) {
      if (totalLeaves <= 0) return;
      tabWarnBadge.textContent = `Rời trang: ${totalLeaves}`;
      tabWarnBadge.hidden = false;
    },
    setSubmitDisabled(disabled) {
      submitBtn.disabled = Boolean(disabled);
    },
    destroy() {
      if (cleaned) return;
      cleaned = true;
      if (mountedInPageBar) {
        modal.panel?.classList?.remove('is-quiz-attempt');
        if (typeof onRestoreHeader === 'function') {
          onRestoreHeader();
        } else {
          modal.setHeaderExtra(null);
        }
      }
    },
  };
}
