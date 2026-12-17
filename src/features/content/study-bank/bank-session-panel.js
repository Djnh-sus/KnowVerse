// src/features/content/study-bank/bank-session-panel.js — Khối thống kê pool khớp lọc, mẫu Đề chuẩn và cấu hình phiên dùng chung cho Ngân hàng đề.
import {
  formatTypeQuotaSummary,
  normalizeTypeQuotas,
  openQuizTypeQuotaModal,
  sumTypeQuotas,
} from '../../editor/quiz-type-quota-modal.js';
import { createQuizSessionConfigUI, formatSessionConfigSummary } from '../quiz/quiz-session-config.js';
import { HUB_TIME_CHOICES } from './bank-constants.js';
import { createSlidingTabs } from '../../../ui/select.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';

function buildSingleTypeInitialQuota(availCounts, customCount) {
  if (!availCounts || availCounts.typesCount !== 1) return null;
  const count = Math.max(1, Math.floor(Number(customCount) || 1));
  if (availCounts.mcq > 0) return { mcq: Math.min(availCounts.mcq, count), tf: 0, short: 0 };
  if (availCounts.tf > 0) return { mcq: 0, tf: Math.min(availCounts.tf, count), short: 0 };
  if (availCounts.short > 0) return { mcq: 0, tf: 0, short: Math.min(availCounts.short, count) };
  return null;
}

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
  let presetTabsCtrl = null;
  const isBankTab = state.activeTab === 'bank';

  if (isBankTab) {
    const activePresetKey =
      state.presetMode === 'standard' && stdQuotas
        ? 'standard'
        : state.countMode === 'custom'
          ? 'custom'
          : 'all';

    const stdLabel = stdQuotas
      ? `Đề chuẩn (${formatTypeQuotaSummary(stdQuotas)})`
      : 'Đề chuẩn (12 NLC · 4 Đ/S · 6 TLN)';

    const openCustomQuotaModal = (prevKey) => {
      let applied = false;
      const singleInit =
        !state.customTypeQuotas && state.countMode === 'custom'
          ? buildSingleTypeInitialQuota(state.availCounts, state.customCount)
          : null;
      const initialQuotas =
        state.customTypeQuotas || singleInit || (prevKey === 'standard' && stdQuotas ? stdQuotas : null);

      openQuizTypeQuotaModal({
        availCounts: state.availCounts,
        initialQuotas,
        onApply: (nextQ) => {
          applied = true;
          const normalized = normalizeTypeQuotas(nextQ, state.availCounts);
          if (!normalized) return;
          const nextTotal = sumTypeQuotas(normalized);
          state.presetMode = 'custom';
          if (nextTotal >= total) {
            state.countMode = 'all';
            state.customTypeQuotas = null;
            state.customCount = total;
          } else {
            state.countMode = 'custom';
            state.customTypeQuotas = state.availCounts.typesCount >= 2 ? normalized : null;
            state.customCount = nextTotal;
          }
          onRerender?.();
        },
        onClose: () => {
          if (!applied) {
            presetTabsCtrl?.setActive(prevKey, true);
          }
        },
      });
    };

    const customEffCount =
      activePresetKey === 'custom'
        ? state.customTypeQuotas
          ? sumTypeQuotas(state.customTypeQuotas)
          : Math.max(1, Math.min(total, Math.floor(Number(state.customCount) || 1)))
        : null;

    presetTabsCtrl = createSlidingTabs({
      items: [
        { key: 'all', label: `Toàn bộ (${total})` },
        {
          key: 'standard',
          label: stdLabel,
          disabled: !stdQuotas,
          title: stdQuotas
            ? `Tự động chọn ${formatTypeQuotaSummary(stdQuotas)}`
            : 'Cần có đủ 3 dạng NLC, Đ/S và TLN để dùng mẫu đề chuẩn',
        },
        {
          key: 'custom',
          label: 'Tùy chỉnh',
          badge: customEffCount,
          disabled: total <= 1,
          title:
            total <= 1
              ? 'Cần ít nhất 2 câu để tùy chỉnh số câu'
              : 'Mở bảng phân bổ số câu theo từng dạng NLC · Đ/S · TLN',
        },
      ],
      activeKey: activePresetKey,
      ariaLabel: 'Chọn mẫu đề và số câu',
      className: 'is-compact kv-bank-hub-preset-tabs',
      onChange: (nextKey) => {
        if (nextKey === 'all') {
          state.presetMode = 'custom';
          state.countMode = 'all';
          state.customTypeQuotas = null;
          onRerender?.();
          return;
        }
        if (nextKey === 'standard') {
          if (!stdQuotas) return;
          state.presetMode = 'standard';
          state.countMode = 'custom';
          state.customTypeQuotas = { ...stdQuotas };
          state.customCount = sumTypeQuotas(stdQuotas);
          if (state.chosenTimeSec === 0) state.chosenTimeSec = 2700;
          onRerender?.();
          return;
        }
        if (nextKey === 'custom') {
          openCustomQuotaModal(activePresetKey);
        }
      },
      onReselect: (key) => {
        if (key === 'custom') openCustomQuotaModal('custom');
      },
    });

    const customSummaryNote =
      activePresetKey === 'custom'
        ? h(
            'div',
            { className: 'kv-bank-hub-custom-note' },
            h(
              'span',
              { className: 'kv-bank-hub-custom-txt' },
              state.customTypeQuotas
                ? `Đang chọn ${customEffCount}/${total} câu (${formatTypeQuotaSummary(state.customTypeQuotas)})`
                : `Đang chọn ${customEffCount}/${total} câu`
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'kv-link-btn',
                onClick: () => openCustomQuotaModal('custom'),
              },
              'Chỉnh lại'
            )
          )
        : null;

    sessionCardEl.appendChild(
      h(
        'div',
        { className: 'kv-up-setting-row kv-bank-hub-preset-row' },
        h('span', { className: 'kv-up-setting-label' }, 'Mẫu đề & số câu'),
        h('div', { className: 'kv-bank-hub-preset-ctrl' }, presetTabsCtrl.element),
        customSummaryNote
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
    hideCountRow: isBankTab,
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
    getExternalTypeQuotas: () => (isBankTab && state.presetMode === 'standard' ? stdQuotas : null),
    onManualCountEdit: ({ reason }) => {
      if (state.presetMode !== 'custom') {
        state.presetMode = 'custom';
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

  return {
    destroy() {
      presetTabsCtrl?.destroy?.();
      presetTabsCtrl = null;
      configUI?.destroy?.();
    },
  };
}
