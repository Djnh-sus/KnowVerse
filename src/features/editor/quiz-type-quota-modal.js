// src/features/editor/quiz-type-quota-modal.js — Tiện ích đếm dạng câu & hộp thoại phân bổ số câu theo từng dạng (NLC / Đ/S / TLN).
import { h, clearEl } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';

export const QUIZ_TYPE_ORDER = Object.freeze(['mcq', 'tf', 'short']);

export const QUIZ_TYPE_META = Object.freeze({
  mcq: { key: 'mcq', part: 'Phần I', label: 'Nhiều lựa chọn', shortLabel: 'NLC' },
  tf: { key: 'tf', part: 'Phần II', label: 'Đúng / Sai', shortLabel: 'Đ/S' },
  short: { key: 'short', part: 'Phần III', label: 'Trả lời ngắn', shortLabel: 'TLN' },
});

/**
 * Đếm số lượng câu hỏi theo 3 dạng (mcq / tf / short).
 * @param {Array<object>} questions
 */
export function countQuestionsByType(questions) {
  const counts = { mcq: 0, tf: 0, short: 0 };
  for (const q of Array.isArray(questions) ? questions : []) {
    const t = q?.qtype;
    if (t === 'mcq' || t === 'tf' || t === 'short') {
      counts[t] += 1;
    } else if (q) {
      counts.mcq += 1;
    }
  }
  const typesCount = QUIZ_TYPE_ORDER.filter((t) => counts[t] > 0).length;
  const total = counts.mcq + counts.tf + counts.short;
  return { ...counts, typesCount, total };
}

/**
 * Chuẩn hóa đối tượng phân bổ số câu theo từng dạng, giới hạn theo số câu hiện có.
 * Trả về null nếu không hợp lệ hoặc tổng bằng 0.
 */
export function normalizeTypeQuotas(rawQuotas, availCounts) {
  if (!rawQuotas || typeof rawQuotas !== 'object') return null;
  const avail = availCounts || { mcq: 200, tf: 200, short: 200 };
  const out = { mcq: 0, tf: 0, short: 0 };
  let hasAnyKey = false;

  for (const key of QUIZ_TYPE_ORDER) {
    if (rawQuotas[key] !== undefined && rawQuotas[key] !== null && rawQuotas[key] !== '') {
      hasAnyKey = true;
    }
    const maxVal = Math.max(0, Math.floor(Number(avail[key]) || 0));
    const parsed = Math.floor(Number(rawQuotas[key]) || 0);
    out[key] = Math.max(0, Math.min(maxVal, Number.isFinite(parsed) ? parsed : 0));
  }

  if (!hasAnyKey) return null;
  const total = out.mcq + out.tf + out.short;
  return total > 0 ? out : null;
}

export function sumTypeQuotas(quotas) {
  if (!quotas || typeof quotas !== 'object') return 0;
  return QUIZ_TYPE_ORDER.reduce((acc, k) => acc + Math.max(0, Math.floor(Number(quotas[k]) || 0)), 0);
}

export function formatTypeQuotaSummary(quotas) {
  if (!quotas || typeof quotas !== 'object') return '';
  return QUIZ_TYPE_ORDER
    .filter((k) => Number(quotas[k]) > 0)
    .map((k) => `${Number(quotas[k])} ${QUIZ_TYPE_META[k].shortLabel}`)
    .join(' · ');
}

/**
 * Mở hộp thoại giữa màn hình cho phép chọn số câu của từng dạng (tương thích desktop & mobile).
 * @param {{ availCounts: { mcq: number, tf: number, short: number, total: number }, initialQuotas?: object|null, onApply?: (quotas: { mcq: number, tf: number, short: number }|null) => void }} cfg
 */
export function openQuizTypeQuotaModal({ availCounts, initialQuotas = null, onApply = null, onClose = null } = {}) {
  const avail = {
    mcq: Math.max(0, Math.floor(Number(availCounts?.mcq) || 0)),
    tf: Math.max(0, Math.floor(Number(availCounts?.tf) || 0)),
    short: Math.max(0, Math.floor(Number(availCounts?.short) || 0)),
  };
  const totalAvail = avail.mcq + avail.tf + avail.short;

  const normInit = normalizeTypeQuotas(initialQuotas, avail);
  const draft = {
    mcq: normInit ? normInit.mcq : avail.mcq,
    tf: normInit ? normInit.tf : avail.tf,
    short: normInit ? normInit.short : avail.short,
  };

  openOverlay({
    id: 'kvQuizTypeQuotaModal',
    title: 'Phân bổ dạng câu',
    subtitle: 'Chọn số câu theo từng dạng. Bài làm xếp theo thứ tự NLC, Đúng / Sai, Trả lời ngắn.',
    size: 'sm',
    onClose,
    renderBody(body, modal) {
      const listEl = h('div', { className: 'kv-app-stack kv-quota-type-list' });
      const summaryEl = h('div', { className: 'kv-quota-type-summary' });
      const errEl = h('p', { className: 'kv-app-err', hidden: true, style: { margin: '4px 0 0' } }, '');
      const inputMap = new Map();

      const applyBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          onClick: () => {
            const sum = sumTypeQuotas(draft);
            if (sum <= 0) {
              errEl.textContent = 'Cần chọn ít nhất 1 câu hỏi.';
              errEl.hidden = false;
              return;
            }
            onApply?.({ mcq: draft.mcq, tf: draft.tf, short: draft.short });
            modal.close();
          },
        },
        'Áp dụng'
      );

      const syncUI = () => {
        const sum = sumTypeQuotas(draft);
        const parts = formatTypeQuotaSummary(draft);
        clearEl(summaryEl);
        summaryEl.append(
          h('strong', null, `Tổng mỗi lượt: ${sum}/${totalAvail} câu`),
          h('span', { className: 'kv-app-meta', style: { margin: 0 } }, parts || 'Chưa chọn câu nào')
        );
        errEl.hidden = sum > 0;
        applyBtn.disabled = sum <= 0;
        for (const [k, ctrl] of inputMap.entries()) {
          ctrl.input.value = String(draft[k]);
          ctrl.dec.disabled = draft[k] <= 0;
          ctrl.inc.disabled = draft[k] >= avail[k];
        }
      };

      QUIZ_TYPE_ORDER.forEach((key) => {
        const maxVal = avail[key];
        if (maxVal <= 0) return;
        const meta = QUIZ_TYPE_META[key];

        const inp = h('input', {
          type: 'text',
          className: 'kv-app-input kv-quiz-count-input kv-quota-step-input',
          inputMode: 'numeric',
          pattern: '[0-9]*',
          maxLength: 3,
          value: String(draft[key]),
          'aria-label': `Số câu ${meta.label}`,
          onInput: () => {
            const clean = inp.value.replace(/\D+/g, '');
            if (clean !== inp.value) inp.value = clean;
            const parsed = clean === '' ? 0 : Math.floor(Number(clean));
            draft[key] = Math.max(0, Math.min(maxVal, Number.isFinite(parsed) ? parsed : 0));
            syncUI();
          },
        });

        const decBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn kv-quota-step-btn',
            'aria-label': `Giảm số câu ${meta.label}`,
            onClick: () => {
              draft[key] = Math.max(0, draft[key] - 1);
              syncUI();
            },
          },
          '−'
        );

        const incBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn kv-quota-step-btn',
            'aria-label': `Tăng số câu ${meta.label}`,
            onClick: () => {
              draft[key] = Math.min(maxVal, draft[key] + 1);
              syncUI();
            },
          },
          '+'
        );

        inputMap.set(key, { input: inp, dec: decBtn, inc: incBtn });

        listEl.appendChild(
          h(
            'div',
            { className: 'kv-quota-type-row' },
            h(
              'div',
              { className: 'kv-quota-type-info' },
              h('strong', { className: 'kv-quota-type-title' }, `${meta.part} · ${meta.label}`),
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `Hiện có ${maxVal} câu`)
            ),
            h('div', { className: 'kv-quota-stepper' }, decBtn, inp, incBtn)
          )
        );
      });

      const fillAllBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost',
          onClick: () => {
            draft.mcq = avail.mcq;
            draft.tf = avail.tf;
            draft.short = avail.short;
            syncUI();
          },
        },
        'Lấy toàn bộ'
      );

      const closeBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost',
          onClick: () => modal.close(),
        },
        'Đóng'
      );

      body.append(
        listEl,
        summaryEl,
        errEl,
        h(
          'div',
          { className: 'kv-quota-type-footer' },
          fillAllBtn,
          h('div', { className: 'kv-pill-row' }, closeBtn, applyBtn)
        )
      );

      syncUI();
    },
  });
}
