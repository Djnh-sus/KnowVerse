// src/ui/datetime-picker.js — Bộ chọn ngày giờ kính tối đồng bộ giao diện KnowVerse (dùng popover-engine).
import { h, clearEl } from './dom.js';
import { iconCalendar, iconChevronLeft, iconChevronRight } from './icons.js';
import { createFloatingPopover } from './popover-engine.js';

const PICKER_NAV_ID = 'kv-datetime-picker';
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const MINUTE_CHOICES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 59];

function pad2(n) {
  return String(Math.max(0, Math.floor(Number(n) || 0))).padStart(2, '0');
}

function parseDateValue(raw) {
  if (!raw) return null;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : new Date(raw.getTime());
  const str = String(raw).trim();
  if (!str) return null;
  const m = str.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatLocalValue(d) {
  if (!d) return '';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function formatDisplayLabel(d) {
  if (!d) return '';
  return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()} · ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

function buildMonthGrid(year, month) {
  const first = new Date(year, month, 1);
  const startOffset = (first.getDay() + 6) % 7; // Monday = 0
  const gridStart = new Date(year, month, 1 - startOffset);
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
    cells.push({
      date: cellDate,
      inMonth: cellDate.getMonth() === month,
    });
  }
  return cells;
}

function isSameDay(a, b) {
  return Boolean(
    a &&
      b &&
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
  );
}

/**
 * Tạo bộ chọn ngày & giờ kính tối thay thế <input type="datetime-local">.
 * Trả về cả `element` lẫn `el` để tương thích ngược mọi nơi gọi.
 * @param {{ value?: string|Date|null, placeholder?: string, disabled?: boolean, ariaLabel?: string, onChange?: (localStr: string, isoStr: string|null) => void }} [cfg]
 */
export function createCustomDateTimePicker({
  value = '',
  placeholder = 'Chọn hạn nộp (không bắt buộc)',
  disabled = false,
  ariaLabel = 'Chọn ngày và giờ',
  onChange = null,
} = {}) {
  let selectedDate = parseDateValue(value);
  let viewYear = (selectedDate || new Date()).getFullYear();
  let viewMonth = (selectedDate || new Date()).getMonth();
  let isDisabled = Boolean(disabled);

  const labelEl = h('span', { className: 'kv-cselect-label' });
  const iconWrap = h('span', { className: 'kv-dtp-trigger-ico', 'aria-hidden': 'true' }, iconCalendar());

  const trigger = h(
    'button',
    {
      type: 'button',
      className: 'kv-cselect kv-dtp-trigger',
      disabled: isDisabled,
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
      'aria-label': ariaLabel,
    },
    h('span', { className: 'kv-cselect-main' }, labelEl),
    iconWrap
  );

  const monthTitle = h('span', { className: 'kv-dtp-month-title' });
  const prevBtn = h('button', { type: 'button', className: 'kv-dtp-nav-btn', 'aria-label': 'Tháng trước' }, iconChevronLeft());
  const nextBtn = h('button', { type: 'button', className: 'kv-dtp-nav-btn', 'aria-label': 'Tháng sau' }, iconChevronRight());
  const calHead = h('div', { className: 'kv-dtp-cal-head' }, prevBtn, monthTitle, nextBtn);

  const weekdayRow = h(
    'div',
    { className: 'kv-dtp-weekdays' },
    WEEKDAYS.map((wd) => h('span', { className: 'kv-dtp-wd' }, wd))
  );
  const daysGrid = h('div', { className: 'kv-dtp-days' });
  const calCol = h('div', { className: 'kv-dtp-cal' }, calHead, weekdayRow, daysGrid);

  const hourList = h('div', { className: 'kv-dtp-time-list', 'data-lenis-prevent': '' });
  const minuteList = h('div', { className: 'kv-dtp-time-list', 'data-lenis-prevent': '' });
  const timeCol = h(
    'div',
    { className: 'kv-dtp-time' },
    h('div', { className: 'kv-dtp-time-head' }, h('span', null, 'Giờ'), h('span', null, 'Phút')),
    h('div', { className: 'kv-dtp-time-cols' }, hourList, minuteList)
  );

  const clearBtn = h('button', { type: 'button', className: 'kv-app-btn is-ghost kv-btn-compact kv-dtp-clear' }, 'Xóa hạn');
  const todayBtn = h('button', { type: 'button', className: 'kv-app-btn is-ghost kv-btn-compact' }, 'Hôm nay');
  const doneBtn = h('button', { type: 'button', className: 'kv-app-btn kv-btn-compact is-primary' }, 'Xong');
  const footer = h('div', { className: 'kv-dtp-footer' }, clearBtn, h('div', { className: 'kv-dtp-footer-right' }, todayBtn, doneBtn));

  const popoverEl = h(
    'div',
    {
      className: 'kv-dtp-popover',
      role: 'dialog',
      'aria-label': ariaLabel,
      'data-lenis-prevent': '',
      hidden: true,
    },
    h('div', { className: 'kv-dtp-body' }, calCol, timeCol),
    footer
  );

  function notifyChange() {
    const localStr = formatLocalValue(selectedDate);
    const isoStr = selectedDate ? selectedDate.toISOString() : null;
    onChange?.(localStr, isoStr);
  }

  function syncTrigger() {
    if (selectedDate) {
      labelEl.textContent = formatDisplayLabel(selectedDate);
      trigger.classList.remove('is-placeholder');
    } else {
      labelEl.textContent = placeholder;
      trigger.classList.add('is-placeholder');
    }
    trigger.disabled = isDisabled;
  }

  function ensureWorkingDate() {
    if (!selectedDate) {
      const now = new Date();
      selectedDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 0, 0);
    }
    return selectedDate;
  }

  function renderCalendar() {
    monthTitle.textContent = `Tháng ${viewMonth + 1}, ${viewYear}`;
    clearEl(daysGrid);
    const today = new Date();
    const cells = buildMonthGrid(viewYear, viewMonth);

    cells.forEach(({ date, inMonth }) => {
      const active = isSameDay(date, selectedDate);
      const isToday = isSameDay(date, today);
      const btn = h(
        'button',
        {
          type: 'button',
          className: `kv-dtp-day${inMonth ? '' : ' is-outside'}${isToday ? ' is-today' : ''}${active ? ' is-selected' : ''}`,
          onClick: () => {
            const base = selectedDate || new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 0, 0);
            selectedDate = new Date(date.getFullYear(), date.getMonth(), date.getDate(), base.getHours(), base.getMinutes(), 0, 0);
            viewYear = selectedDate.getFullYear();
            viewMonth = selectedDate.getMonth();
            syncTrigger();
            renderCalendar();
            renderTimeLists();
            notifyChange();
          },
        },
        String(date.getDate())
      );
      daysGrid.appendChild(btn);
    });
  }

  function renderTimeLists() {
    clearEl(hourList);
    clearEl(minuteList);
    const curHour = selectedDate ? selectedDate.getHours() : 23;
    const curMin = selectedDate ? selectedDate.getMinutes() : 59;

    for (let hr = 0; hr < 24; hr += 1) {
      const active = Boolean(selectedDate) && curHour === hr;
      const btn = h(
        'button',
        {
          type: 'button',
          className: `kv-dtp-time-btn${active ? ' is-selected' : ''}`,
          onClick: () => {
            const d = ensureWorkingDate();
            d.setHours(hr);
            syncTrigger();
            renderCalendar();
            renderTimeLists();
            notifyChange();
          },
        },
        pad2(hr)
      );
      hourList.appendChild(btn);
    }

    const mins = MINUTE_CHOICES.includes(curMin) ? MINUTE_CHOICES : [...MINUTE_CHOICES, curMin].sort((a, b) => a - b);
    mins.forEach((mn) => {
      const active = Boolean(selectedDate) && curMin === mn;
      const btn = h(
        'button',
        {
          type: 'button',
          className: `kv-dtp-time-btn${active ? ' is-selected' : ''}`,
          onClick: () => {
            const d = ensureWorkingDate();
            d.setMinutes(mn);
            syncTrigger();
            renderCalendar();
            renderTimeLists();
            notifyChange();
          },
        },
        pad2(mn)
      );
      minuteList.appendChild(btn);
    });
  }

  function scrollTimeSelectionIntoView() {
    const selH = hourList.querySelector('.is-selected');
    const selM = minuteList.querySelector('.is-selected');
    if (selH) selH.scrollIntoView({ block: 'center', behavior: 'instant' });
    if (selM) selM.scrollIntoView({ block: 'center', behavior: 'instant' });
  }

  const popover = createFloatingPopover({
    triggerEl: trigger,
    popoverEl,
    navId: PICKER_NAV_ID,
    matchTriggerWidth: false,
    fixedWidth: 392,
    estimatedHeight: 346,
    offsetY: 6,
    enterY: 4,
    enterDuration: 0.15,
    exitDuration: 0.12,
    removeOnClose: false,
  });

  function openPopover() {
    if (isDisabled || popover.isOpen()) return;
    const ref = selectedDate || new Date();
    viewYear = ref.getFullYear();
    viewMonth = ref.getMonth();
    renderCalendar();
    renderTimeLists();
    popover.open();
    scrollTimeSelectionIntoView();
  }

  trigger.addEventListener('click', () => {
    if (popover.isOpen()) popover.close(false);
    else openPopover();
  });

  prevBtn.addEventListener('click', () => {
    viewMonth -= 1;
    if (viewMonth < 0) {
      viewMonth = 11;
      viewYear -= 1;
    }
    renderCalendar();
  });

  nextBtn.addEventListener('click', () => {
    viewMonth += 1;
    if (viewMonth > 11) {
      viewMonth = 0;
      viewYear += 1;
    }
    renderCalendar();
  });

  clearBtn.addEventListener('click', () => {
    selectedDate = null;
    syncTrigger();
    renderCalendar();
    renderTimeLists();
    notifyChange();
    popover.close(false);
  });

  todayBtn.addEventListener('click', () => {
    const now = new Date();
    selectedDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 0, 0);
    viewYear = selectedDate.getFullYear();
    viewMonth = selectedDate.getMonth();
    syncTrigger();
    renderCalendar();
    renderTimeLists();
    notifyChange();
  });

  doneBtn.addEventListener('click', () => {
    popover.close(false);
  });

  syncTrigger();

  return {
    element: trigger,
    el: trigger,
    getValue() {
      return formatLocalValue(selectedDate);
    },
    getIsoString() {
      return selectedDate ? selectedDate.toISOString() : null;
    },
    setValue(nextVal, { silent = true } = {}) {
      selectedDate = parseDateValue(nextVal);
      if (selectedDate) {
        viewYear = selectedDate.getFullYear();
        viewMonth = selectedDate.getMonth();
      }
      syncTrigger();
      if (popover.isOpen()) {
        renderCalendar();
        renderTimeLists();
      }
      if (!silent) notifyChange();
    },
    setDisabled(flag) {
      isDisabled = Boolean(flag);
      if (isDisabled) popover.close(true);
      syncTrigger();
    },
    destroy() {
      popover.destroy();
    },
  };
}
