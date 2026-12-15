// src/features/content/quiz-submit-confirm.js — Hộp thoại xác nhận nộp bài kiểu Azota/LMS giúp tránh bấm nhầm và nhảy nhanh tới câu còn trống.
import { h } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';

function formatRemainSec(sec) {
  const safe = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * Tính nhanh tình trạng hoàn thành bài làm (số câu đã làm, câu còn trống hoặc Đúng/Sai chưa đủ 4 ý).
 * @param {Array<object>} questions
 * @param {Map<string, object>} responses
 */
export function computeQuizSubmitSummary(questions, responses) {
  const list = Array.isArray(questions) ? questions : [];
  let answered = 0;
  let partialTf = 0;
  const missingItems = [];

  list.forEach((q, idx) => {
    const r = responses instanceof Map ? responses.get(q.id) : null;
    if (q.qtype === 'mcq') {
      if (r && typeof r.origIndex === 'number') {
        answered += 1;
      } else {
        missingItems.push({ index: idx, number: idx + 1, partial: false });
      }
      return;
    }

    if (q.qtype === 'tf') {
      const vals = Array.isArray(r?.values) ? r.values : [];
      const filled = vals.filter((v) => typeof v === 'boolean').length;
      if (filled >= 4) {
        answered += 1;
      } else {
        if (filled > 0) partialTf += 1;
        missingItems.push({ index: idx, number: idx + 1, partial: filled > 0, filled });
      }
      return;
    }

    if (r && String(r.text || '').trim()) {
      answered += 1;
    } else {
      missingItems.push({ index: idx, number: idx + 1, partial: false });
    }
  });

  return {
    total: list.length,
    answered,
    unanswered: list.length - answered,
    partialTf,
    missingItems,
  };
}

/**
 * Mở hộp thoại xác nhận nộp bài giữa màn hình.
 * @param {{
 *   summary: ReturnType<typeof computeQuizSubmitSummary>,
 *   remainingSec?: number,
 *   timeLimitSec?: number,
 *   onConfirm: () => void,
 *   onJumpToQuestion?: (index: number) => void,
 *   onDismiss?: () => void,
 * }} opts
 */
export function openQuizSubmitConfirmDialog({
  summary,
  remainingSec = 0,
  timeLimitSec = 0,
  onConfirm,
  onJumpToQuestion = null,
  onDismiss = null,
}) {
  const total = Number(summary?.total || 0);
  const answered = Number(summary?.answered || 0);
  const unanswered = Math.max(0, Number(summary?.unanswered || 0));
  const missingItems = Array.isArray(summary?.missingItems) ? summary.missingItems : [];
  let confirmed = false;

  return openOverlay({
    id: 'kvQuizSubmitConfirmOverlay',
    title: 'Xác nhận nộp bài',
    subtitle: unanswered > 0 ? `Còn ${unanswered} câu chưa hoàn thành` : 'Đã hoàn thành toàn bộ câu hỏi',
    size: 'narrow',
    isDialog: true,
    closeOnBackdrop: true,
    onClose: () => {
      if (!confirmed) onDismiss?.();
    },
    renderBody(body, modal) {
      const statBoxes = [
        h(
          'div',
          { className: 'kv-stat-box' },
          h('span', { className: 'kv-stat-val' }, `${answered}/${total}`),
          h('span', { className: 'kv-stat-lbl' }, 'Câu đã làm')
        ),
        h(
          'div',
          { className: `kv-stat-box${unanswered > 0 ? ' is-warn-box' : ' is-ok-box'}` },
          h('span', { className: 'kv-stat-val' }, String(unanswered)),
          h('span', { className: 'kv-stat-lbl' }, 'Câu còn trống')
        ),
      ];

      if (timeLimitSec > 0) {
        statBoxes.push(
          h(
            'div',
            { className: 'kv-stat-box' },
            h('span', { className: 'kv-stat-val' }, formatRemainSec(remainingSec)),
            h('span', { className: 'kv-stat-lbl' }, 'Thời gian còn lại')
          )
        );
      }

      const statGrid = h('div', { className: 'kv-stat-grid kv-submit-confirm-stats' }, ...statBoxes);

      const noticeEl = h(
        'div',
        { className: unanswered > 0 ? 'kv-banner-warn' : 'kv-banner-ok', style: { marginTop: '12px' } },
        unanswered > 0
          ? `Còn ${unanswered} câu chưa hoàn thành. Chọn số câu bên dưới để kiểm tra trước khi nộp.`
          : 'Tất cả câu hỏi đã có câu trả lời. Sau khi nộp, bài làm sẽ được chấm điểm và lưu kết quả.'
      );

      let missingWrap = null;
      if (missingItems.length > 0) {
        const chips = missingItems.slice(0, 40).map((item) =>
          h(
            'button',
            {
              type: 'button',
              className: `kv-submit-missing-chip${item.partial ? ' is-partial' : ''}`,
              title: item.partial ? `Câu ${item.number} mới chọn ${item.filled}/4 ý` : `Đi tới Câu ${item.number}`,
              onClick: () => {
                modal.close(true);
                onJumpToQuestion?.(item.index);
              },
            },
            item.partial ? `Câu ${item.number} (${item.filled}/4)` : `Câu ${item.number}`
          )
        );
        if (missingItems.length > 40) {
          chips.push(h('span', { className: 'kv-app-meta', style: { margin: 0, alignSelf: 'center' } }, `+${missingItems.length - 40} câu khác`));
        }
        missingWrap = h(
          'div',
          { className: 'kv-submit-missing-box' },
          h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Các câu chưa hoàn thành:'),
          h('div', { className: 'kv-submit-missing-grid' }, ...chips)
        );
      }

      const continueBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost',
          onClick: () => modal.close(),
        },
        'Làm tiếp'
      );

      const confirmBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          onClick: () => {
            confirmed = true;
            modal.close(true);
            onConfirm?.();
          },
        },
        'Nộp bài'
      );

      const footer = h('div', { className: 'kv-app-actions-end kv-submit-confirm-actions' }, continueBtn, confirmBtn);

      body.append(...[statGrid, noticeEl, missingWrap, footer].filter(Boolean));
      requestAnimationFrame(() => {
        (unanswered > 0 ? continueBtn : confirmBtn).focus({ preventScroll: true });
      });
    },
  });
}
