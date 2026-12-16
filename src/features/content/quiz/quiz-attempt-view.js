// src/features/content/quiz/quiz-attempt-view.js — Màn làm bài Quiz: đồng hồ theo wall-clock, bảng nhảy câu, gắn cờ xem lại, tự lưu nháp & anti-cheat.
import { renderDoc, renderOptionContent } from '../../editor/doc.js';
import { openReportContributionDialog } from '../reader-view.js';
import { createQuizAntiCheatMonitor } from '../quiz-anti-cheat.js';
import { computeQuizSubmitSummary, openQuizSubmitConfirmDialog } from '../quiz-submit-confirm.js';
import { countAnswered, formatSec, isQuestionAnswered } from './quiz-engine.js';
import { createDraftAutosaver } from './quiz-autosave.js';
import { h, clearEl, svgEl } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

function iconFlagTiny() {
  return svgEl(
    '0 0 24 24',
    [
      { tag: 'path', d: 'M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z' },
      { tag: 'line', x1: '4', y1: '22', x2: '4', y2: '15' },
    ],
    { strokeWidth: 2, width: 14, height: 14, className: 'kv-q-flag-icon' }
  );
}

function iconGridTiny() {
  return svgEl(
    '0 0 24 24',
    [
      { tag: 'rect', x: '3', y: '3', width: '7', height: '7', rx: '1.5' },
      { tag: 'rect', x: '14', y: '3', width: '7', height: '7', rx: '1.5' },
      { tag: 'rect', x: '3', y: '14', width: '7', height: '7', rx: '1.5' },
      { tag: 'rect', x: '14', y: '14', width: '7', height: '7', rx: '1.5' },
    ],
    { strokeWidth: 2, width: 14, height: 14, className: 'kv-quiz-nav-icon' }
  );
}

function mergeAntiCheatSummary(prev, current) {
  const prevEvents = Array.isArray(prev?.events) ? prev.events : [];
  const prevFast = Array.isArray(prev?.fastEvents) ? prev.fastEvents : [];
  return {
    count: (Number(prev?.count) || 0) + (Number(current?.count) || 0),
    events: [...prevEvents, ...(current?.events || [])].slice(0, 30),
    fastCount: (Number(prev?.fastCount) || 0) + (Number(current?.fastCount) || 0),
    fastEvents: [...prevFast, ...(current?.fastEvents || [])].slice(0, 30),
  };
}

function buildQuestionNavigator(questions, { onJump }) {
  let isOpen = false;
  const legendEl = h('div', { className: 'kv-quiz-nav-legend' });
  const gridEl = h('div', { className: 'kv-quiz-nav-grid', role: 'navigation', 'aria-label': 'Bảng nhảy câu hỏi' });
  const cellBtns = questions.map((q, idx) =>
    h(
      'button',
      {
        type: 'button',
        className: 'kv-quiz-nav-btn',
        'aria-label': `Đi tới câu ${idx + 1}`,
        onClick: () => onJump(idx),
      },
      String(idx + 1)
    )
  );
  gridEl.append(...cellBtns);

  const drawerEl = h('div', { className: 'kv-quiz-nav-drawer', hidden: true }, legendEl, gridEl);

  const toggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm kv-quiz-nav-toggle',
      'aria-expanded': 'false',
      onClick: () => {
        isOpen = !isOpen;
        drawerEl.hidden = !isOpen;
        toggleBtn.setAttribute('aria-expanded', String(isOpen));
        toggleBtn.classList.toggle('is-active', isOpen);
      },
    },
    iconGridTiny(),
    h('span', null, 'Bảng câu')
  );

  const sync = (responses, flags, activeIdx) => {
    let answered = 0;
    let flagged = 0;
    questions.forEach((q, idx) => {
      const done = isQuestionAnswered(q, responses.get(q.id));
      const isFlagged = flags.has(q.id);
      if (done) answered += 1;
      if (isFlagged) flagged += 1;
      const btn = cellBtns[idx];
      btn.classList.toggle('is-answered', done);
      btn.classList.toggle('is-flagged', isFlagged);
      btn.classList.toggle('is-active', idx === activeIdx);
    });
    const unanswered = questions.length - answered;
    clearEl(legendEl);
    legendEl.append(
      h('span', { className: 'kv-quiz-nav-stat is-answered' }, `Đã làm: ${answered}`),
      h('span', { className: 'kv-quiz-nav-stat' }, `Chưa làm: ${unanswered}`),
      h('span', { className: 'kv-quiz-nav-stat is-flagged' }, `Đánh dấu: ${flagged}`)
    );
  };

  return { toggleBtn, drawerEl, sync };
}

function buildQuestionInputBody(q, idx, { responses, antiCheatCtrl, onAnswerChange, onFocusQuestion }) {
  const existing = responses.get(q.id) || null;

  if (q.qtype === 'mcq' && Array.isArray(q.displayOpts)) {
    const optGroup = h('div', { className: 'kv-q-options' });
    const optBtns = q.displayOpts.map((item, optIdx) => {
      const letter = String.fromCharCode(65 + optIdx);
      const optTextEl = h('span', { className: 'kv-q-opt-body' });
      renderOptionContent(item.opt, optTextEl);
      const isInitSelected = typeof existing?.origIndex === 'number' && existing.origIndex === item.origIdx;

      return h(
        'button',
        {
          type: 'button',
          className: `kv-q-opt-btn${isInitSelected ? ' is-selected' : ''}`,
          onClick: () => {
            onFocusQuestion(idx);
            if (!responses.has(q.id)) antiCheatCtrl?.recordAnswer?.(idx, 'mcq');
            responses.set(q.id, { origIndex: item.origIdx, dispIndex: optIdx });
            optBtns.forEach((b, j) => b.classList.toggle('is-selected', j === optIdx));
            onAnswerChange();
          },
        },
        h('span', { className: 'kv-q-opt-letter' }, letter),
        optTextEl
      );
    });
    optGroup.append(...optBtns);
    return optGroup;
  }

  if (q.qtype === 'tf' && Array.isArray(q.options)) {
    const tfState = Array.isArray(existing?.values)
      ? [0, 1, 2, 3].map((i) => (typeof existing.values[i] === 'boolean' ? existing.values[i] : null))
      : [null, null, null, null];
    let tfCompletedOnce = tfState.every((v) => typeof v === 'boolean');
    const tfItems = Array.isArray(q.displayTfOpts)
      ? q.displayTfOpts
      : q.options.slice(0, 4).map((opt, origIdx) => ({ opt, origIdx }));
    const tfWrap = h('div', { className: 'kv-q-tf-list' });

    tfItems.forEach((tfItem, dispIdx) => {
      const subLetter = String.fromCharCode(97 + dispIdx);
      const stmtEl = h('div', { className: 'kv-q-tf-stmt' });
      renderOptionContent(tfItem.opt, stmtEl);

      const curVal = tfState[tfItem.origIdx];
      const btnTrue = h('button', { type: 'button', className: `kv-tf-btn${curVal === true ? ' is-selected' : ''}` }, 'Đúng');
      const btnFalse = h('button', { type: 'button', className: `kv-tf-btn${curVal === false ? ' is-selected' : ''}` }, 'Sai');

      const pickVal = (val) => {
        onFocusQuestion(idx);
        tfState[tfItem.origIdx] = val;
        responses.set(q.id, { values: [...tfState] });
        btnTrue.classList.toggle('is-selected', val === true);
        btnFalse.classList.toggle('is-selected', val === false);
        if (!tfCompletedOnce && tfState.every((v) => typeof v === 'boolean')) {
          tfCompletedOnce = true;
          antiCheatCtrl?.recordAnswer?.(idx, 'tf');
        }
        onAnswerChange();
      };

      btnTrue.addEventListener('click', () => pickVal(true));
      btnFalse.addEventListener('click', () => pickVal(false));

      tfWrap.appendChild(
        h(
          'div',
          { className: 'kv-q-tf-row' },
          h('span', { className: 'kv-q-opt-letter' }, `${subLetter})`),
          stmtEl,
          h('div', { className: 'kv-q-tf-btns' }, btnTrue, btnFalse)
        )
      );
    });
    return tfWrap;
  }

  let shortRecordedOnce = Boolean(String(existing?.text || '').trim());
  const inp = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Nhập đáp án của bạn...',
    value: typeof existing?.text === 'string' ? existing.text : '',
    onInput: () => {
      onFocusQuestion(idx);
      responses.set(q.id, { text: inp.value });
      onAnswerChange();
    },
    onBlur: () => {
      if (!shortRecordedOnce && inp.value.trim()) {
        shortRecordedOnce = true;
        antiCheatCtrl?.recordAnswer?.(idx, 'short');
      }
    },
  });
  return h('div', { style: { marginTop: '10px' } }, inp);
}

/**
 * Hiển thị màn làm bài đầy đủ tính năng và trả về bộ điều khiển `{ destroy() }`.
 */
export function mountQuizAttemptView({
  host,
  topStrip,
  title,
  source,
  questions,
  timeLimitSec = 0,
  userId = 'anon',
  scopeKey = '',
  sessionCfg = null,
  resolvedIds = null,
  resumedDraft = null,
  onSubmit = null,
}) {
  const responses = new Map(Array.isArray(resumedDraft?.responses) ? resumedDraft.responses : []);
  const flags = new Set(Array.isArray(resumedDraft?.flags) ? resumedDraft.flags : []);
  const priorAntiCheat = resumedDraft?.antiCheat || null;

  const startedAt = Number(resumedDraft?.startedAt) || Date.now();
  const effectiveTimeLimitSec = Number(resumedDraft?.timeLimitSec ?? timeLimitSec) || 0;
  const deadlineAt =
    Number(resumedDraft?.deadlineAt) > 0
      ? Number(resumedDraft.deadlineAt)
      : effectiveTimeLimitSec > 0
        ? startedAt + effectiveTimeLimitSec * 1000
        : 0;

  let timerId = 0;
  let submitting = false;
  let destroyed = false;
  let activeQuestionIdx = 0;
  let submitConfirmHandle = null;

  const getRemainingSec = () => (deadlineAt > 0 ? Math.max(0, Math.ceil((deadlineAt - Date.now()) / 1000)) : 0);

  const closeSubmitConfirmIfOpen = () => {
    if (!submitConfirmHandle) return;
    const hdl = submitConfirmHandle;
    submitConfirmHandle = null;
    hdl.close(true);
  };

  const stopTimer = () => {
    if (timerId) {
      window.clearInterval(timerId);
      timerId = 0;
    }
  };

  const jumpToQuestionCard = (targetIdx) => {
    const cardEl = host.querySelector(`.kv-q-card[data-q-index="${targetIdx}"]`);
    if (!cardEl) return;
    activeQuestionIdx = targetIdx;
    navCtrl.sync(responses, flags, activeQuestionIdx);
    cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    cardEl.classList.remove('is-jump-highlight');
    void cardEl.offsetWidth;
    cardEl.classList.add('is-jump-highlight');
    window.setTimeout(() => cardEl.classList.remove('is-jump-highlight'), 1600);
  };

  const navCtrl = buildQuestionNavigator(questions, { onJump: jumpToQuestionCard });

  // Thanh trạng thái cố định phía trên danh sách câu hỏi
  clearEl(topStrip);
  topStrip.hidden = false;

  const progressEl = h('span', { className: 'kv-quiz-progress' }, '');
  const tabWarnBadge = h('span', { className: 'kv-review-pill is-warn', hidden: true }, '');
  const timerBadge = h(
    'span',
    { className: 'kv-quiz-timer' },
    deadlineAt > 0 ? `Còn lại ${formatSec(getRemainingSec())}` : 'Không giới hạn'
  );
  const submitBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => requestManualSubmit(),
    },
    'Nộp bài'
  );

  const topRow = h(
    'div',
    { className: 'kv-quiz-topstrip-row' },
    h('div', { className: 'kv-quiz-top-left' }, progressEl, navCtrl.toggleBtn),
    h('div', { className: 'kv-quiz-top-right' }, tabWarnBadge, timerBadge, submitBtn)
  );
  topStrip.append(topRow, navCtrl.drawerEl);

  const tabWarnBanner = h('div', { className: 'kv-banner-warn', hidden: true, style: { marginBottom: '12px' } }, '');
  const applyLeaveWarning = (totalLeaves) => {
    if (totalLeaves <= 0) return;
    tabWarnBadge.textContent = `Rời màn hình: ${totalLeaves}`;
    tabWarnBadge.hidden = false;
    tabWarnBanner.textContent = `Đã ghi nhận ${totalLeaves} lần rời màn hình làm bài. Bạn vẫn có thể tiếp tục.`;
    tabWarnBanner.hidden = false;
  };
  applyLeaveWarning(Number(priorAntiCheat?.count) || 0);

  let antiCheatCtrl = createQuizAntiCheatMonitor({
    getQuestionIndex: () => activeQuestionIdx,
    onLeave: ({ count }) => {
      const totalLeaves = (Number(priorAntiCheat?.count) || 0) + count;
      applyLeaveWarning(totalLeaves);
      showToast(`Bạn vừa rời màn hình làm bài (${totalLeaves} lần).`, 3600);
      autosaver.schedule();
    },
  });

  const autosaver = createDraftAutosaver({
    userId,
    scopeKey,
    getAnswered: () => countAnswered(questions, responses),
    getSnapshot: () => ({
      questions,
      responses,
      flags,
      startedAt,
      deadlineAt,
      timeLimitSec: effectiveTimeLimitSec,
      antiCheat: mergeAntiCheatSummary(priorAntiCheat, antiCheatCtrl?.getSummary?.()),
      sessionCfg,
      resolved: resolvedIds,
    }),
  });

  const syncProgressUI = () => {
    const answered = countAnswered(questions, responses);
    progressEl.textContent = `Đã trả lời: ${answered}/${questions.length}`;
    navCtrl.sync(responses, flags, activeQuestionIdx);
  };

  const triggerSubmit = (autoSubmitted) => {
    if (submitting || destroyed) return;
    submitting = true;
    closeSubmitConfirmIfOpen();
    stopTimer();
    document.removeEventListener('visibilitychange', onClockWake);
    window.removeEventListener('focus', onClockWake);
    const antiCheatSummary = mergeAntiCheatSummary(priorAntiCheat, antiCheatCtrl?.getSummary?.());
    antiCheatCtrl?.destroy?.();
    antiCheatCtrl = null;
    autosaver.dispose();
    submitBtn.disabled = true;

    const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
    onSubmit?.({
      questions,
      responses,
      startedAt,
      durationSec,
      timeLimitSec: effectiveTimeLimitSec,
      antiCheatSummary,
      autoSubmitted,
    });
  };

  const requestManualSubmit = () => {
    if (submitting || destroyed) return;
    closeSubmitConfirmIfOpen();
    const summary = computeQuizSubmitSummary(questions, responses);
    submitConfirmHandle = openQuizSubmitConfirmDialog({
      summary,
      remainingSec: getRemainingSec(),
      timeLimitSec: effectiveTimeLimitSec,
      onJumpToQuestion: (qIdx) => {
        submitConfirmHandle = null;
        jumpToQuestionCard(qIdx);
      },
      onDismiss: () => {
        submitConfirmHandle = null;
      },
      onConfirm: () => {
        submitConfirmHandle = null;
        triggerSubmit(false);
      },
    });
  };

  // Đồng hồ đếm ngược bám theo wall-clock deadlineAt (không trôi khi khóa màn hình / đổi tab)
  const syncWallClock = () => {
    if (deadlineAt <= 0 || submitting || destroyed) return;
    const left = getRemainingSec();
    timerBadge.textContent = `Còn lại ${formatSec(left)}`;
    timerBadge.classList.toggle('is-urgent', left <= 60);
    if (left <= 0) {
      stopTimer();
      closeSubmitConfirmIfOpen();
      showToast('Đã hết giờ, đang tự động nộp bài.');
      triggerSubmit(true);
    }
  };

  const onClockWake = () => {
    if (!document.hidden) syncWallClock();
  };

  if (deadlineAt > 0) {
    document.addEventListener('visibilitychange', onClockWake);
    window.addEventListener('focus', onClockWake);
    timerId = window.setInterval(syncWallClock, 1000);
  }

  // Dựng danh sách thẻ câu hỏi
  clearEl(host);
  const list = h('div', { className: 'kv-app-stack' });

  questions.forEach((q, idx) => {
    const card = h('section', { className: 'kv-app-card kv-q-card', dataset: { qIndex: String(idx) } });
    const qTypeLabel =
      q.qtype === 'mcq' ? 'Trắc nghiệm' : q.qtype === 'tf' ? 'Đúng / Sai (4 ý)' : 'Trả lời ngắn';

    const flagLabelEl = h('span', null, flags.has(q.id) ? 'Đã gắn cờ' : 'Xem lại');
    const flagBtn = h(
      'button',
      {
        type: 'button',
        className: `kv-q-flag-btn${flags.has(q.id) ? ' is-flagged' : ''}`,
        'aria-pressed': String(flags.has(q.id)),
        title: 'Đánh dấu để xem lại trước khi nộp',
        onClick: () => {
          activeQuestionIdx = idx;
          if (flags.has(q.id)) flags.delete(q.id);
          else flags.add(q.id);
          const on = flags.has(q.id);
          flagBtn.classList.toggle('is-flagged', on);
          flagBtn.setAttribute('aria-pressed', String(on));
          flagLabelEl.textContent = on ? 'Đã gắn cờ' : 'Xem lại';
          navCtrl.sync(responses, flags, activeQuestionIdx);
          autosaver.schedule();
        },
      },
      iconFlagTiny(),
      flagLabelEl
    );

    const reportBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-link-btn kv-q-report-btn',
        onClick: () => {
          const isSystemQ = q.question_source === 'system_bank' || source === 'system_bank';
          openReportContributionDialog(
            isSystemQ
              ? { systemQuestionId: q.id, title: `Câu ${idx + 1} (${title})` }
              : { questionId: q.id, title: `Câu ${idx + 1} (${title})` }
          );
        },
      },
      'Báo lỗi câu'
    );

    const head = h(
      'div',
      { className: 'kv-q-head' },
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
        h('span', { className: 'kv-app-meta kv-q-type-tag', style: { margin: '0' } }, qTypeLabel)
      ),
      h('div', { className: 'kv-q-head-actions' }, flagBtn, reportBtn)
    );

    const stemBox = h('div', { className: 'kv-q-stem' });
    renderDoc(q.content, stemBox);

    const inputBody = buildQuestionInputBody(q, idx, {
      responses,
      antiCheatCtrl,
      onFocusQuestion: (qIdx) => {
        activeQuestionIdx = qIdx;
      },
      onAnswerChange: () => {
        syncProgressUI();
        autosaver.schedule();
      },
    });

    card.append(head, stemBox, inputBody);
    list.appendChild(card);
  });

  host.append(tabWarnBanner, list);
  syncProgressUI();

  // Lưu nháp lần đầu để nếu tải lại ngay vẫn giữ đúng thứ tự câu và đồng hồ
  if (!resumedDraft && scopeKey) autosaver.flush();

  // Kiểm tra trường hợp mở lại nháp đã hết giờ
  if (deadlineAt > 0) syncWallClock();

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      stopTimer();
      document.removeEventListener('visibilitychange', onClockWake);
      window.removeEventListener('focus', onClockWake);
      closeSubmitConfirmIfOpen();
      if (!submitting) autosaver.flush();
      autosaver.dispose();
      antiCheatCtrl?.destroy?.();
      antiCheatCtrl = null;
    },
  };
}
