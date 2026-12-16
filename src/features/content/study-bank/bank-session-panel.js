// src/features/content/study-bank/bank-session-panel.js — Khối thống kê pool khớp lọc, mẫu Đề chuẩn và cấu hình phiên dùng chung cho Ngân hàng đề.
import { formatTypeQuotaSummary, sumTypeQuotas } from '../../editor/quiz-type-quota-modal.js';
import { createQuizSessionConfigUI, formatSessionConfigSummary } from '../quiz/quiz-session-config.js';
import { HUB_TIME_CHOICES } from './bank-constants.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';

function renderEmptyPoolState(poolSummaryCardEl, state, { onSwitchTab, onResetFilter }) {
  let emptyMsg = '';
  let emptyAction = null;
  if (state.activeTab === 'wrong') {
    if (state.totalWrongQuestions === 0) {
      emptyMsg = 'Bạn chưa có câu nào làm sai ở môn này.';
      emptyAction = { label: 'Chuyển sang Ngân hàng đề', onClick: () => onSwitchTab?.('bank') };
    } else {
      emptyMsg = 'Không có câu sai nào khớp bộ lọc đang chọn.';
      emptyAction = { label: 'Xem toàn bộ câu sai', onClick: () => onResetFilter?.('all') };
    }
  } else if (state.totalBankQuestions === 0) {
    emptyMsg = 'Môn này chưa có bộ đề nào trong Ngân hàng đề hệ thống.';
  } else {
    emptyMsg = 'Không có câu nào khớp bộ lọc đang chọn. Thử đổi bài hoặc chọn Tất cả.';
    emptyAction = { label: 'Xem tất cả câu của môn', onClick: () => onResetFilter?.('all') };
  }
  poolSummaryCardEl.appendChild(renderStateBox('empty', emptyMsg, emptyAction, { inline: true }));
}

export function renderBankSessionPanel({
  store,
  poolSummaryCardEl,
  sessionCardEl,
  ctaBarEl,
  onRetryFetch,
  onSwitchTab,
  onResetFilter,
  onRerender,
  onStartQuiz,
  onLayoutResize,
}) {
  const { state } = store;
  clearEl(poolSummaryCardEl);
  clearEl(sessionCardEl);
  clearEl(ctaBarEl);

  if (state.poolLoading) {
    poolSummaryCardEl.appendChild(renderStateBox('loading', 'Đang lọc câu hỏi...', null, { inline: true }));
    sessionCardEl.hidden = true;
    ctaBarEl.hidden = true;
    onLayoutResize?.();
    return;
  }

  if (state.poolError) {
    poolSummaryCardEl.appendChild(
      renderStateBox('error', state.poolError, { label: 'Thử lại', onClick: () => onRetryFetch?.() }, { inline: true })
    );
    sessionCardEl.hidden = true;
    ctaBarEl.hidden = true;
    onLayoutResize?.();
    return;
  }

  if (state.filterNotice) {
    poolSummaryCardEl.appendChild(h('p', { className: 'kv-bank-hub-empty-msg' }, state.filterNotice));
    sessionCardEl.hidden = true;
    ctaBarEl.hidden = true;
    onLayoutResize?.();
    return;
  }

  const total = state.availCounts.total;
  if (total === 0) {
    sessionCardEl.hidden = true;
    ctaBarEl.hidden = true;
    renderEmptyPoolState(poolSummaryCardEl, state, { onSwitchTab, onResetFilter });
    onLayoutResize?.();
    return;
  }

  // Thống kê tổng số câu độc lập theo dạng (tabular-nums)
  const dupTrimmed = Math.max(0, state.rawMatchedCount - total);
  const countPills = h(
    'div',
    { className: 'kv-bank-hub-counts-row' },
    h('span', { className: 'kv-bank-hub-count-total' }, `Tổng ${total} câu độc lập`),
    h('span', { className: 'kv-bank-hub-count-sep', 'aria-hidden': 'true' }, '·'),
    h('span', { className: 'kv-bank-hub-type-chip' }, `${state.availCounts.mcq} NLC`),
    h('span', { className: 'kv-bank-hub-type-chip' }, `${state.availCounts.tf} Đ/S`),
    h('span', { className: 'kv-bank-hub-type-chip' }, `${state.availCounts.short} TLN`)
  );

  poolSummaryCardEl.append(
    h(
      'div',
      { className: 'kv-bank-hub-summary-head' },
      countPills,
      dupTrimmed > 0 ? h('span', { className: 'kv-bank-hub-dedupe-note' }, `Đã lọc gọn ${dupTrimmed} câu trùng`) : null
    )
  );

  const stdQuotas = store.clampSessionLimits();
  sessionCardEl.hidden = false;
  ctaBarEl.hidden = false;

  const summaryMetaEl = h('p', { className: 'kv-bank-hub-session-summary' }, '');

  let customPresetBtn = null;
  let stdPresetBtn = null;
  const syncPresetButtons = () => {
    if (customPresetBtn) {
      customPresetBtn.classList.toggle('is-active', state.presetMode === 'custom');
      customPresetBtn.setAttribute('aria-pressed', String(state.presetMode === 'custom'));
    }
    if (stdPresetBtn) {
      stdPresetBtn.classList.toggle('is-active', state.presetMode === 'standard');
      stdPresetBtn.setAttribute('aria-pressed', String(state.presetMode === 'standard'));
    }
  };

  if (state.activeTab === 'bank') {
    const stdLabel = stdQuotas
      ? `Đề chuẩn (${formatTypeQuotaSummary(stdQuotas)})`
      : 'Đề chuẩn (12 NLC · 4 Đ/S · 6 TLN)';

    customPresetBtn = h(
      'button',
      {
        type: 'button',
        className: `kv-bank-hub-preset-btn${state.presetMode === 'custom' ? ' is-active' : ''}`,
        'aria-pressed': String(state.presetMode === 'custom'),
        onClick: () => {
          if (state.presetMode === 'custom') return;
          state.presetMode = 'custom';
          state.customTypeQuotas = null;
          onRerender?.();
        },
      },
      'Tùy chỉnh'
    );

    stdPresetBtn = h(
      'button',
      {
        type: 'button',
        className: `kv-bank-hub-preset-btn${state.presetMode === 'standard' ? ' is-active' : ''}`,
        disabled: !stdQuotas,
        title: stdQuotas
          ? `Tự động chọn ${formatTypeQuotaSummary(stdQuotas)}`
          : 'Cần có đủ 3 dạng NLC, Đ/S và TLN để dùng mẫu đề chuẩn',
        'aria-pressed': String(state.presetMode === 'standard'),
        onClick: () => {
          if (!stdQuotas || state.presetMode === 'standard') return;
          state.presetMode = 'standard';
          state.countMode = 'custom';
          state.customTypeQuotas = { ...stdQuotas };
          state.customCount = sumTypeQuotas(stdQuotas);
          if (state.chosenTimeSec === 0) state.chosenTimeSec = 2700;
          onRerender?.();
        },
      },
      stdLabel
    );

    sessionCardEl.appendChild(
      h(
        'div',
        { className: 'kv-bank-hub-preset-row' },
        h('span', { className: 'kv-up-setting-label' }, 'Mẫu đề nhanh'),
        h('div', { className: 'kv-bank-hub-preset-pills' }, customPresetBtn, stdPresetBtn)
      )
    );
  }

  const syncSummaryFromConfig = (cfgState) => {
    summaryMetaEl.textContent = formatSessionConfigSummary(cfgState, {
      includeTime: true,
      compactOptLabel: true,
    });
  };

  const configUI = createQuizSessionConfigUI({
    totalQuestions: total,
    availCounts: state.availCounts,
    initialState: {
      countMode: state.presetMode === 'standard' ? 'custom' : state.countMode,
      customCount: state.customCount,
      customTypeQuotas: state.customTypeQuotas,
      shuffleQuestions: state.shuffleQuestions,
      shuffleOptions: state.shuffleOptions,
      timeLimitSec: state.chosenTimeSec,
    },
    timeChoices: HUB_TIME_CHOICES,
    timeRowClassName: 'kv-bank-hub-time-row',
    maxCountWarnText: (t) => `Tối đa ${t} câu khớp bộ lọc.`,
    getExternalTypeQuotas: () => (state.activeTab === 'bank' && state.presetMode === 'standard' ? stdQuotas : null),
    onManualCountEdit: ({ reason }) => {
      if (state.presetMode !== 'custom') {
        state.presetMode = 'custom';
        syncPresetButtons();
      }
      if (reason === 'quota') {
        state.countMode = 'custom';
      }
    },
    onChange: (cfgState, reason) => {
      state.countMode = cfgState.countMode;
      state.customCount = cfgState.customCount;
      state.customTypeQuotas = cfgState.customTypeQuotas;
      state.shuffleQuestions = cfgState.shuffleQuestions;
      state.shuffleOptions = cfgState.shuffleOptions;
      state.chosenTimeSec = cfgState.timeLimitSec;
      syncSummaryFromConfig(cfgState);
      if (reason === 'quota') onRerender?.();
    },
  });

  sessionCardEl.append(...configUI.rows);
  syncSummaryFromConfig(configUI.getState());

  const startBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary kv-bank-hub-start-btn',
      onClick: () => {
        const cfg = configUI.getState();
        if (cfg.effectiveCount <= 0 || !state.dedupedPool.length) return;
        onStartQuiz?.({
          timeLimitSec: cfg.timeLimitSec,
          count: cfg.effectiveCount,
          typeQuotas: cfg.effectiveTypeQuotas,
          shuffleQuestions: cfg.shuffleQuestions,
          shuffleOptions: cfg.shuffleOptions,
        });
      },
    },
    'Bắt đầu làm bài'
  );

  ctaBarEl.append(summaryMetaEl, startBtn);
  onLayoutResize?.();
}
