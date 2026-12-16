// src/features/editor/quiz-author-settings.js — Bảng cài đặt bộ đề cho tác giả (thời gian, số câu, phân bổ dạng câu, xáo trộn).
import { createCustomSelect } from '../../ui/select.js';
import { buildSegmentedControl } from '../../ui/segmented-control.js';
import { h, clearEl } from '../../ui/dom.js';
import {
  countQuestionsByType,
  normalizeTypeQuotas,
  sumTypeQuotas,
  formatTypeQuotaSummary,
  openQuizTypeQuotaModal,
} from './quiz-type-quota-modal.js';

export const QUIZ_TIME_LIMIT_OPTIONS = [
  { value: '0', label: 'Tự do' },
  { value: '600', label: '10 phút' },
  { value: '900', label: '15 phút' },
  { value: '1800', label: '30 phút' },
  { value: '2700', label: '45 phút' },
  { value: '3600', label: '60 phút' },
];

function buildSettingRow(label, controlEl, extraEl = null, ctrlClass = 'kv-up-setting-ctrl') {
  return h(
    'div',
    { className: 'kv-up-setting-row' },
    h('span', { className: 'kv-up-setting-label' }, label),
    h('div', { className: ctrlClass }, controlEl),
    extraEl
  );
}

export function mountQuizAuthorSettings(
  hostEl,
  {
    timeLimitSec = 0,
    sessionQuestionCount = null,
    typeQuotas = null,
    shuffleQuestions = true,
    shuffleOptions = true,
    totalQuestions = 0,
    questions = null,
    onChange = null,
  } = {}
) {
  let curTimeLimitSec = Number(timeLimitSec) > 0 ? Number(timeLimitSec) : 0;
  let curTypeCounts = Array.isArray(questions)
    ? countQuestionsByType(questions)
    : { mcq: 0, tf: 0, short: 0, typesCount: 0, total: Math.max(0, Math.floor(Number(totalQuestions) || 0)) };
  let curTotal = curTypeCounts.total;
  let curTypeQuotas = curTypeCounts.typesCount >= 2 ? normalizeTypeQuotas(typeQuotas, curTypeCounts) : null;
  const initFixed = curTypeQuotas
    ? sumTypeQuotas(curTypeQuotas)
    : Number.isInteger(Number(sessionQuestionCount)) && Number(sessionQuestionCount) > 0
      ? Math.floor(Number(sessionQuestionCount))
      : null;
  let countMode = initFixed ? 'fixed' : 'learner';
  let fixedCount = initFixed || Math.min(20, Math.max(1, curTotal || 10));
  let curShuffle = shuffleQuestions !== false;
  let curShuffleOptions = shuffleOptions !== false;

  const getValues = () => {
    const activeQuotas =
      countMode === 'fixed' && curTypeCounts.typesCount >= 2
        ? normalizeTypeQuotas(curTypeQuotas, curTypeCounts)
        : null;
    const safeFixed = activeQuotas
      ? sumTypeQuotas(activeQuotas)
      : curTotal > 0
        ? Math.max(1, Math.min(curTotal, Math.floor(Number(fixedCount) || 1)))
        : Math.max(1, Math.floor(Number(fixedCount) || 1));
    return {
      timeLimitSec: curTimeLimitSec,
      sessionQuestionCount: countMode === 'fixed' ? safeFixed : null,
      typeQuotas: activeQuotas,
      shuffleQuestions: curShuffle,
      shuffleOptions: curShuffleOptions,
    };
  };

  const emit = () => onChange?.(getValues());

  const timeSel = createCustomSelect({
    options: QUIZ_TIME_LIMIT_OPTIONS,
    value: String(curTimeLimitSec),
    searchable: false,
    ariaLabel: 'Thời gian làm bài',
    style: { minWidth: '0', width: '100%' },
    onChange: (val) => {
      curTimeLimitSec = Number(val) || 0;
      emit();
    },
  });

  const countCapEl = h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, '');
  const countWarnEl = h(
    'span',
    {
      className: 'kv-app-err',
      hidden: true,
      style: { margin: 0, fontSize: '12px', flex: '1 0 100%', textAlign: 'right' },
    },
    ''
  );

  const countInput = h('input', {
    type: 'text',
    className: 'kv-app-input kv-quiz-count-input',
    inputMode: 'numeric',
    pattern: '[0-9]*',
    maxLength: 3,
    value: String(fixedCount),
    'aria-label': 'Số câu cố định mỗi lượt làm',
    onInput: () => {
      curTypeQuotas = null;
      const digitsOnly = countInput.value.replace(/\D+/g, '');
      if (digitsOnly !== countInput.value) countInput.value = digitsOnly;
      if (!digitsOnly) {
        countWarnEl.hidden = true;
        syncQuotaButton();
        return;
      }
      const num = Math.floor(Number(digitsOnly));
      const upper = curTotal > 0 ? curTotal : 200;
      if (!Number.isFinite(num) || num < 1) {
        fixedCount = 1;
        countWarnEl.textContent = 'Số câu tối thiểu là 1.';
        countWarnEl.hidden = false;
      } else if (num > upper) {
        fixedCount = upper;
        countInput.value = String(upper);
        countWarnEl.textContent =
          curTotal > 0
            ? `Không được lớn hơn tổng số câu hiện có (${curTotal} câu).`
            : 'Tối đa 200 câu mỗi lượt làm.';
        countWarnEl.hidden = false;
      } else {
        fixedCount = num;
        countWarnEl.hidden = true;
      }
      syncQuotaButton();
      emit();
    },
    onBlur: () => {
      const upper = curTotal > 0 ? curTotal : 200;
      const parsed = Math.floor(Number(countInput.value.replace(/\D+/g, '')));
      const clamped =
        Number.isFinite(parsed) && parsed > 0
          ? Math.min(upper, parsed)
          : Math.min(upper, Math.max(1, fixedCount || 1));
      fixedCount = clamped;
      countInput.value = String(clamped);
      countWarnEl.hidden = true;
      syncQuotaButton();
      emit();
    },
  });

  const quotaBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm kv-quiz-quota-btn',
      hidden: true,
      onClick: () => {
        if (curTypeCounts.typesCount < 2) return;
        openQuizTypeQuotaModal({
          availCounts: curTypeCounts,
          initialQuotas: curTypeQuotas,
          onApply: (nextQuotas) => {
            curTypeQuotas = normalizeTypeQuotas(nextQuotas, curTypeCounts);
            if (curTypeQuotas) {
              fixedCount = sumTypeQuotas(curTypeQuotas);
              countInput.value = String(fixedCount);
              countWarnEl.hidden = true;
            }
            syncQuotaButton();
            emit();
          },
        });
      },
    },
    'Phân bổ dạng câu'
  );

  const syncQuotaButton = () => {
    const showBtn = countMode === 'fixed' && curTypeCounts.typesCount >= 2;
    quotaBtn.hidden = !showBtn;
    if (!showBtn) return;
    const summary = curTypeQuotas ? formatTypeQuotaSummary(curTypeQuotas) : '';
    quotaBtn.textContent = summary ? `Dạng câu: ${summary}` : 'Phân bổ dạng câu';
    quotaBtn.classList.toggle('is-primary', Boolean(summary));
    quotaBtn.classList.toggle('is-ghost', !Boolean(summary));
  };

  const fixedSubBox = h(
    'div',
    { className: 'kv-quiz-count-inline', hidden: countMode !== 'fixed' },
    countInput,
    countCapEl,
    quotaBtn
  );

  const syncCountUI = () => {
    fixedSubBox.hidden = countMode !== 'fixed';
    if (curTypeQuotas) {
      curTypeQuotas = curTypeCounts.typesCount >= 2 ? normalizeTypeQuotas(curTypeQuotas, curTypeCounts) : null;
      if (curTypeQuotas) {
        fixedCount = sumTypeQuotas(curTypeQuotas);
        countInput.value = String(fixedCount);
      }
    }
    if (curTotal > 0 && fixedCount > curTotal) {
      fixedCount = curTotal;
      countInput.value = String(curTotal);
    }
    countCapEl.textContent = curTotal > 0 ? `/ ${curTotal} câu` : 'câu';
    syncQuotaButton();
  };

  const countModeSeg = buildSegmentedControl({
    items: [
      { value: 'learner', label: 'Tùy chỉnh', title: 'Người làm tự chọn toàn bộ hoặc số câu tùy ý' },
      { value: 'fixed', label: 'Cố định', title: 'Khóa số câu mỗi lượt làm' },
    ],
    value: countMode,
    fullWidth: true,
    ariaLabel: 'Chế độ số câu mỗi lượt làm',
    onChange: (val) => {
      countMode = val === 'fixed' ? 'fixed' : 'learner';
      if (countMode === 'fixed') {
        if (curTotal > 0 && (fixedCount < 1 || fixedCount > curTotal)) {
          fixedCount = Math.min(curTotal, Math.max(1, fixedCount || curTotal));
        }
        countInput.value = String(fixedCount);
        countWarnEl.hidden = true;
      }
      syncCountUI();
      emit();
      if (countMode === 'fixed') requestAnimationFrame(() => countInput.focus());
    },
  });

  const shuffleSeg = buildSegmentedControl({
    items: [
      { value: 'on', label: 'Bật', title: 'Xáo trộn thứ tự câu hỏi mỗi lượt làm' },
      { value: 'off', label: 'Tắt', title: 'Giữ đúng thứ tự câu hỏi gốc' },
    ],
    value: curShuffle ? 'on' : 'off',
    fullWidth: true,
    ariaLabel: 'Xáo trộn câu hỏi',
    onChange: (val) => {
      curShuffle = val === 'on';
      emit();
    },
  });

  const shuffleOptSeg = buildSegmentedControl({
    items: [
      { value: 'on', label: 'Bật', title: 'Xáo trộn phương án A/B/C/D và ý a/b/c/d mỗi lượt làm' },
      { value: 'off', label: 'Tắt', title: 'Giữ nguyên thứ tự phương án gốc' },
    ],
    value: curShuffleOptions ? 'on' : 'off',
    fullWidth: true,
    ariaLabel: 'Xáo trộn phương án',
    onChange: (val) => {
      curShuffleOptions = val === 'on';
      emit();
    },
  });

  const root = h(
    'div',
    { className: 'kv-quiz-author-settings' },
    buildSettingRow('Thời gian làm bài', timeSel.element),
    h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, 'Số câu mỗi lượt làm'),
      h(
        'div',
        { className: 'kv-up-setting-ctrl kv-quiz-count-ctrl' },
        fixedSubBox,
        h('div', { className: 'kv-quiz-seg-wrap' }, countModeSeg.element)
      ),
      countWarnEl
    ),
    buildSettingRow('Xáo trộn câu hỏi', shuffleSeg.element, null, 'kv-up-setting-ctrl is-w-sm'),
    buildSettingRow('Xáo trộn phương án', shuffleOptSeg.element, null, 'kv-up-setting-ctrl is-w-sm')
  );

  syncCountUI();
  clearEl(hostEl);
  hostEl.appendChild(root);

  return {
    element: root,
    getValues,
    setTotalQuestions(nextTotal) {
      const prevFixed = fixedCount;
      curTotal = Math.max(0, Math.floor(Number(nextTotal) || 0));
      curTypeCounts = { ...curTypeCounts, total: curTotal };
      syncCountUI();
      if (countMode === 'fixed' && curTotal > 0 && prevFixed !== fixedCount) {
        emit();
      }
    },
    setQuestionPool(nextQuestions) {
      const prevFixed = fixedCount;
      const prevQuotasJson = JSON.stringify(curTypeQuotas);
      curTypeCounts = countQuestionsByType(nextQuestions);
      curTotal = curTypeCounts.total;
      syncCountUI();
      if (countMode === 'fixed' && (prevFixed !== fixedCount || prevQuotasJson !== JSON.stringify(curTypeQuotas))) {
        emit();
      }
    },
    destroy() {
      timeSel.destroy();
    },
  };
}
