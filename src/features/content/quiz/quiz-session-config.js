// src/features/content/quiz/quiz-session-config.js — Khối cấu hình phiên làm bài dùng chung cho màn chuẩn bị Quiz và Ngân hàng đề.
import { buildSegmentedControl } from '../../../ui/segmented-control.js';
import { createSlidingTabs } from '../../../ui/select.js';
import {
  normalizeTypeQuotas,
  sumTypeQuotas,
  formatTypeQuotaSummary,
  openQuizTypeQuotaModal,
} from '../../editor/quiz-type-quota-modal.js';
import { h } from '../../../ui/dom.js';

export const DEFAULT_TIME_CHOICES = Object.freeze([
  { sec: 0, label: 'Không giới hạn' },
  { sec: 600, label: '10 phút' },
  { sec: 900, label: '15 phút' },
  { sec: 1800, label: '30 phút' },
  { sec: 2700, label: '45 phút' },
]);

export function formatSessionConfigSummary(
  { effectiveCount, totalQuestions, effectiveTypeQuotas, shuffleQuestions, shuffleOptions, timeLimitSec },
  { includeTime = false, compactOptLabel = false } = {}
) {
  const quotaTxt = effectiveTypeQuotas ? ` (${formatTypeQuotaSummary(effectiveTypeQuotas)})` : '';
  const orderNote = shuffleQuestions ? 'Xáo câu: Bật' : 'Giữ thứ tự câu';
  const optNote = shuffleOptions
    ? 'Xáo phương án: Bật'
    : compactOptLabel
      ? 'Giữ phương án'
      : 'Giữ thứ tự phương án';
  const parts = [`${effectiveCount}/${totalQuestions} câu${quotaTxt}`, orderNote, optNote];
  if (includeTime) {
    parts.push(timeLimitSec > 0 ? `${Math.round(timeLimitSec / 60)} phút` : 'Không giới hạn');
  }
  return parts.join(' · ');
}

function buildLockedChipRow(label, chipText) {
  return h(
    'div',
    { className: 'kv-up-setting-row' },
    h('span', { className: 'kv-up-setting-label' }, label),
    h('span', { className: 'kv-chip' }, chipText)
  );
}

function buildToggleRow(label, ariaLabel, initialOn, onToggle) {
  const seg = buildSegmentedControl({
    items: [
      { value: 'on', label: 'Bật' },
      { value: 'off', label: 'Tắt' },
    ],
    value: initialOn ? 'on' : 'off',
    fullWidth: true,
    ariaLabel,
    onChange: (val) => onToggle(val === 'on'),
  });
  return h(
    'div',
    { className: 'kv-up-setting-row' },
    h('span', { className: 'kv-up-setting-label' }, label),
    h('div', { className: 'kv-up-setting-ctrl is-w-sm' }, seg.element)
  );
}

/**
 * Tạo 4 hàng điều khiển cấu hình phiên làm bài: Số câu & phân bổ dạng câu, Xáo câu, Xáo phương án, Thời gian.
 */
export function createQuizSessionConfigUI({
  totalQuestions,
  availCounts,
  initialState = {},
  locks = {},
  hideCountRow = false,
  timeChoices = DEFAULT_TIME_CHOICES,
  timeRowClassName = '',
  maxCountWarnText = null,
  getExternalTypeQuotas = null,
  onManualCountEdit = null,
  onChange = null,
} = {}) {
  const total = Math.max(0, Number(totalQuestions) || 0);
  const lockedQuotas = locks.lockedQuotas || null;
  const lockedCount = locks.lockedCount ?? null;
  const hasAuthorShuffleLock = Boolean(locks.hasAuthorShuffleLock);
  const hasAuthorShuffleOptLock = Boolean(locks.hasAuthorShuffleOptLock);
  const presetTimeSec = Number(locks.presetTimeSec) > 0 ? Number(locks.presetTimeSec) : 0;

  let countMode = initialState.countMode === 'custom' ? 'custom' : 'all';
  let customCount = Math.max(1, Math.min(total || 1, Math.floor(Number(initialState.customCount) || total || 1)));
  let customTypeQuotas = initialState.customTypeQuotas
    ? normalizeTypeQuotas(initialState.customTypeQuotas, availCounts)
    : null;
  let shuffleQuestions = initialState.shuffleQuestions !== false;
  let shuffleOptions = initialState.shuffleOptions !== false;
  let chosenTimeSec = presetTimeSec > 0 ? presetTimeSec : Number(initialState.timeLimitSec) || 0;

  const getEffectiveTypeQuotas = () => {
    if (lockedQuotas) return lockedQuotas;
    const ext = typeof getExternalTypeQuotas === 'function' ? getExternalTypeQuotas() : null;
    if (ext) return ext;
    if (countMode === 'custom' && availCounts?.typesCount >= 2) {
      return normalizeTypeQuotas(customTypeQuotas, availCounts);
    }
    return null;
  };

  const getEffectiveCount = () => {
    if (total <= 0) return 0;
    const effQ = getEffectiveTypeQuotas();
    if (effQ) return sumTypeQuotas(effQ);
    if (lockedCount !== null) return lockedCount;
    if (countMode === 'all') return total;
    return Math.max(1, Math.min(total, Math.floor(Number(customCount) || 1)));
  };

  const getState = () => ({
    countMode,
    customCount,
    customTypeQuotas,
    shuffleQuestions,
    shuffleOptions,
    timeLimitSec: chosenTimeSec,
    totalQuestions: total,
    effectiveCount: getEffectiveCount(),
    effectiveTypeQuotas: getEffectiveTypeQuotas(),
  });

  const emitChange = (reason) => onChange?.(getState(), reason);

  // 1. Hàng chọn số câu mỗi lượt làm + phân bổ dạng câu
  let countRow = null;
  let countInputEl = null;

  if (hideCountRow) {
    countRow = null;
  } else if (lockedCount !== null) {
    const lockedQuotaTxt = lockedQuotas ? ` (${formatTypeQuotaSummary(lockedQuotas)})` : '';
    countRow = buildLockedChipRow('Số câu mỗi lượt làm', `Quy định: ${lockedCount}/${total} câu${lockedQuotaTxt}`);
  } else {
    const countWarnEl = h(
      'span',
      {
        className: 'kv-app-err',
        hidden: true,
        style: { margin: 0, fontSize: '12px', flex: '1 0 100%', textAlign: 'right' },
      },
      ''
    );

    const quotaBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm kv-quiz-quota-btn',
        hidden: !availCounts || availCounts.typesCount < 2,
        onClick: () => {
          openQuizTypeQuotaModal({
            availCounts,
            initialQuotas: getEffectiveTypeQuotas() || customTypeQuotas,
            onApply: (nextQ) => {
              countMode = 'custom';
              customTypeQuotas = normalizeTypeQuotas(nextQ, availCounts);
              if (customTypeQuotas) {
                customCount = sumTypeQuotas(customTypeQuotas);
                countInputEl.value = String(customCount);
                countWarnEl.hidden = true;
              }
              onManualCountEdit?.({ reason: 'quota', customTypeQuotas, customCount });
              syncQuotaBtnLabel();
              emitChange('quota');
            },
          });
        },
      },
      'Phân bổ dạng câu'
    );

    const syncQuotaBtnLabel = () => {
      if (!availCounts || availCounts.typesCount < 2) {
        quotaBtn.hidden = true;
        return;
      }
      quotaBtn.hidden = false;
      const activeQ = getEffectiveTypeQuotas();
      const lbl = activeQ ? formatTypeQuotaSummary(activeQ) : '';
      quotaBtn.textContent = lbl ? `Dạng câu: ${lbl}` : 'Phân bổ dạng câu';
      quotaBtn.classList.toggle('is-applied', Boolean(lbl));
    };

    countInputEl = h('input', {
      type: 'text',
      className: 'kv-app-input kv-quiz-count-input',
      inputMode: 'numeric',
      pattern: '[0-9]*',
      maxLength: 3,
      value: String(customCount),
      'aria-label': 'Số câu muốn làm mỗi lượt',
      onInput: () => {
        customTypeQuotas = null;
        onManualCountEdit?.({ reason: 'input', customTypeQuotas: null });
        syncQuotaBtnLabel();
        const digitsOnly = countInputEl.value.replace(/\D+/g, '');
        if (digitsOnly !== countInputEl.value) countInputEl.value = digitsOnly;
        if (!digitsOnly) {
          countWarnEl.hidden = true;
          return;
        }
        const num = Math.floor(Number(digitsOnly));
        if (!Number.isFinite(num) || num < 1) {
          customCount = 1;
          countWarnEl.textContent = 'Số câu tối thiểu là 1.';
          countWarnEl.hidden = false;
        } else if (num > total) {
          customCount = total;
          countInputEl.value = String(total);
          countWarnEl.textContent =
            typeof maxCountWarnText === 'function'
              ? maxCountWarnText(total)
              : `Không thể lớn hơn tổng số câu (${total} câu).`;
          countWarnEl.hidden = false;
        } else {
          customCount = num;
          countWarnEl.hidden = true;
        }
        emitChange('count-input');
      },
      onBlur: () => {
        const parsed = Math.floor(Number(countInputEl.value.replace(/\D+/g, '')));
        const clamped =
          Number.isFinite(parsed) && parsed > 0
            ? Math.min(total, parsed)
            : Math.min(total, Math.max(1, customCount || total));
        customCount = clamped;
        countInputEl.value = String(clamped);
        countWarnEl.hidden = true;
        emitChange('count-blur');
      },
    });

    const showCustomInitially = countMode === 'custom' || Boolean(getExternalTypeQuotas?.());
    const customCountBox = h(
      'div',
      { className: 'kv-quiz-count-inline', hidden: !showCustomInitially },
      countInputEl,
      h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, `/ ${total} câu`),
      quotaBtn
    );

    const countModeSeg = buildSegmentedControl({
      items: [
        { value: 'all', label: `Toàn bộ (${total})` },
        { value: 'custom', label: 'Tùy chỉnh', disabled: total <= 1 },
      ],
      value: showCustomInitially ? 'custom' : countMode,
      fullWidth: true,
      ariaLabel: 'Số câu mỗi lượt làm',
      onChange: (val) => {
        countMode = val === 'custom' ? 'custom' : 'all';
        customCountBox.hidden = countMode !== 'custom';
        if (countMode === 'all') {
          customTypeQuotas = null;
          countWarnEl.hidden = true;
        } else {
          if (customCount >= total && total > 1 && !customTypeQuotas) {
            customCount = Math.min(20, Math.max(1, Math.floor(total / 2)));
          }
          countInputEl.value = String(customCount);
          countWarnEl.hidden = true;
        }
        onManualCountEdit?.({ reason: 'mode', countMode, customCount, customTypeQuotas });
        syncQuotaBtnLabel();
        emitChange('count-mode');
        if (countMode === 'custom') requestAnimationFrame(() => countInputEl.focus());
      },
    });

    syncQuotaBtnLabel();

    countRow = h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, 'Số câu mỗi lượt làm'),
      h(
        'div',
        { className: 'kv-up-setting-ctrl kv-quiz-count-ctrl' },
        customCountBox,
        h('div', { className: 'kv-quiz-seg-wrap is-wide' }, countModeSeg.element)
      ),
      countWarnEl
    );
  }

  // 2. Xáo trộn câu hỏi
  const shuffleRow = hasAuthorShuffleLock
    ? buildLockedChipRow('Xáo trộn câu hỏi', `Quy định: ${shuffleQuestions ? 'Bật xáo câu' : 'Giữ thứ tự gốc'}`)
    : buildToggleRow('Xáo trộn câu hỏi', 'Xáo trộn thứ tự câu hỏi', shuffleQuestions, (on) => {
        shuffleQuestions = on;
        emitChange('shuffle');
      });

  // 3. Xáo trộn phương án
  const shuffleOptRow = hasAuthorShuffleOptLock
    ? buildLockedChipRow(
        'Xáo trộn phương án',
        `Quy định: ${shuffleOptions ? 'Bật xáo phương án' : 'Giữ nguyên phương án'}`
      )
    : buildToggleRow('Xáo trộn phương án', 'Xáo trộn phương án A/B/C/D và a/b/c/d', shuffleOptions, (on) => {
        shuffleOptions = on;
        emitChange('shuffle-opt');
      });

  // 4. Thời gian làm bài
  const timePickerWrap = h('div', {
    className: timeRowClassName ? `kv-pill-row ${timeRowClassName}` : 'kv-pill-row',
    style: timeRowClassName ? undefined : { justifyContent: 'flex-end' },
  });
  let timeTabsCtrl = null;
  if (presetTimeSec > 0) {
    timePickerWrap.appendChild(h('span', { className: 'kv-chip' }, `Quy định: ${Math.round(presetTimeSec / 60)} phút`));
  } else {
    const matchedTime = timeChoices.some((tc) => tc.sec === chosenTimeSec)
      ? chosenTimeSec
      : (timeChoices[0]?.sec ?? 0);
    chosenTimeSec = matchedTime;
    timeTabsCtrl = createSlidingTabs({
      items: timeChoices.map((tc) => ({ key: String(tc.sec), label: tc.label })),
      activeKey: String(chosenTimeSec),
      ariaLabel: 'Thời gian làm bài',
      className: 'is-compact kv-quiz-time-tabs',
      onChange: (val) => {
        chosenTimeSec = Number(val) || 0;
        emitChange('time');
      },
    });
    timePickerWrap.appendChild(timeTabsCtrl.element);
  }

  const timeRow = h(
    'div',
    { className: 'kv-up-setting-row' },
    h('span', { className: 'kv-up-setting-label' }, 'Thời gian làm bài'),
    timePickerWrap
  );

  return {
    rows: [countRow, shuffleRow, shuffleOptRow, timeRow].filter(Boolean),
    getState,
    focusCountInput() {
      countInputEl?.focus?.();
    },
    destroy() {
      timeTabsCtrl?.destroy?.();
      timeTabsCtrl = null;
    },
  };
}
