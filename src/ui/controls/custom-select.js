// src/ui/controls/custom-select.js — Custom Dropdown kính tối thay thế <select> mặc định (dùng popover-engine).
import { h, clearEl } from '../dom.js';
import { iconChevronDown, iconCheck, iconSearch } from '../icons.js';
import { createFloatingPopover } from '../popover-engine.js';

export function normalizeSelectOptions(rawList) {
  return (rawList || []).map((item) => {
    if (item && typeof item === 'object') {
      return {
        value: String(item.value ?? ''),
        label: String(item.label ?? item.value ?? ''),
        sub: item.sub ? String(item.sub) : '',
        swatch: item.swatch || null,
        disabled: Boolean(item.disabled),
      };
    }
    return { value: String(item ?? ''), label: String(item ?? ''), sub: '', swatch: null, disabled: false };
  });
}

export function renderSwatchNode(swatch) {
  if (!swatch) return null;
  const bg =
    typeof swatch === 'string'
      ? swatch
      : swatch.light && swatch.dark
        ? `linear-gradient(135deg, ${swatch.light}, ${swatch.dark})`
        : swatch.light || swatch.dark || null;
  if (!bg) return null;
  return h('span', {
    className: 'kv-cselect-dot',
    'aria-hidden': 'true',
    style: { background: bg },
  });
}

/**
 * Custom Dropdown kính tối thay thế hoàn toàn <select> mặc định của trình duyệt.
 * Menu gắn nổi lên document.body để không bao giờ bị cắt bởi overflow của modal/card.
 *
 * @param {object} cfg
 * @param {Array<{value: string, label: string, sub?: string, swatch?: string|{light:string,dark:string}, disabled?: boolean}>} cfg.options
 */
export function createCustomSelect({
  options = [],
  value = '',
  placeholder = 'Chọn...',
  searchable = 'auto',
  searchPlaceholder = 'Tìm nhanh...',
  disabled = false,
  ariaLabel = '',
  className = '',
  style = null,
  onChange = null,
} = {}) {
  let opts = normalizeSelectOptions(options);
  let curValue = value !== undefined && value !== null ? String(value) : opts[0]?.value ?? '';
  if (!opts.some((o) => o.value === curValue) && opts.length > 0 && value === undefined) {
    curValue = opts[0].value;
  }
  let isDisabled = Boolean(disabled);
  let activeIdx = -1;
  let filterText = '';

  const labelSpan = h('span', { className: 'kv-cselect-label' });
  const leadSlot = h('span', { className: 'kv-cselect-lead', hidden: true });
  const chevSpan = h('span', { className: 'kv-cselect-chev', 'aria-hidden': 'true' }, iconChevronDown());

  const trigger = h(
    'button',
    {
      type: 'button',
      className: `kv-cselect${className ? ` ${className}` : ''}`,
      disabled: isDisabled,
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-label': ariaLabel || null,
      style,
    },
    h('span', { className: 'kv-cselect-main' }, leadSlot, labelSpan),
    chevSpan
  );

  const searchInput = h('input', {
    type: 'search',
    className: 'kv-cselect-search-input',
    placeholder: searchPlaceholder,
    autocomplete: 'off',
  });
  const searchBox = h('div', { className: 'kv-cselect-search' }, iconSearch(), searchInput);
  const listEl = h('div', { className: 'kv-cselect-list', role: 'listbox', 'data-lenis-prevent': '' });
  const menu = h('div', { className: 'kv-cselect-menu', hidden: true }, searchBox, listEl);

  function syncTrigger() {
    const found = opts.find((o) => o.value === curValue);
    clearEl(leadSlot);
    if (found) {
      labelSpan.textContent = found.label;
      trigger.classList.remove('is-placeholder');
      const dot = renderSwatchNode(found.swatch);
      if (dot) {
        leadSlot.appendChild(dot);
        leadSlot.hidden = false;
      } else {
        leadSlot.hidden = true;
      }
    } else {
      labelSpan.textContent = placeholder;
      trigger.classList.add('is-placeholder');
      leadSlot.hidden = true;
    }
    trigger.disabled = isDisabled;
  }

  function getFilteredOptions() {
    const q = filterText.trim().toLowerCase();
    if (!q) return opts;
    return opts.filter((o) => `${o.label} ${o.sub}`.toLowerCase().includes(q));
  }

  function selectValue(nextVal, notify = false) {
    const str = String(nextVal ?? '');
    const changed = str !== curValue;
    curValue = str;
    syncTrigger();
    if (changed && notify) {
      onChange?.(curValue, opts.find((o) => o.value === curValue) || null);
    }
  }

  function renderOptions() {
    clearEl(listEl);
    const filtered = getFilteredOptions();
    if (!filtered.length) {
      listEl.appendChild(h('div', { className: 'kv-cselect-empty' }, 'Không có mục phù hợp'));
      return;
    }
    filtered.forEach((opt, idx) => {
      const isSelected = opt.value === curValue;
      const dot = renderSwatchNode(opt.swatch);
      const row = h(
        'button',
        {
          type: 'button',
          role: 'option',
          disabled: opt.disabled,
          'aria-selected': String(isSelected),
          className: `kv-cselect-opt${isSelected ? ' is-selected' : ''}${idx === activeIdx ? ' is-focused' : ''}`,
          onClick: (e) => {
            e.stopPropagation();
            if (opt.disabled) return;
            selectValue(opt.value, true);
            popover.close();
            trigger.focus({ preventScroll: true });
          },
        },
        h(
          'span',
          { className: 'kv-cselect-opt-main' },
          dot,
          h(
            'span',
            { className: 'kv-cselect-opt-text' },
            h('span', { className: 'kv-cselect-opt-label' }, opt.label),
            opt.sub ? h('span', { className: 'kv-cselect-opt-sub' }, opt.sub) : null
          )
        ),
        isSelected ? h('span', { className: 'kv-cselect-check', 'aria-hidden': 'true' }, iconCheck()) : null
      );
      listEl.appendChild(row);
    });
  }

  const popover = createFloatingPopover({
    triggerEl: trigger,
    popoverEl: menu,
    navId: 'kv-select-dropdown',
    minWidth: 190,
    minSpaceBelow: 210,
    minHeight: 140,
    maxHeight: 290,
    offsetY: 6,
    enterY: 5,
    enterDuration: 0.18,
    exitDuration: 0.12,
    onKeyDown: (e) => {
      const filtered = getFilteredOptions();
      const enabledIndices = [];
      filtered.forEach((o, i) => {
        if (!o.disabled) enabledIndices.push(i);
      });
      if (!enabledIndices.length) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        const curPos = enabledIndices.indexOf(activeIdx);
        activeIdx = enabledIndices[(curPos + 1) % enabledIndices.length];
        renderOptions();
        listEl.children[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        const curPos = enabledIndices.indexOf(activeIdx);
        activeIdx = enabledIndices[(curPos <= 0 ? enabledIndices.length : curPos) - 1];
        renderOptions();
        listEl.children[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
      } else if (e.key === 'Enter' && document.activeElement !== searchInput) {
        const picked = activeIdx >= 0 ? filtered[activeIdx] : null;
        if (picked && !picked.disabled) {
          e.preventDefault();
          selectValue(picked.value, true);
          popover.close();
          trigger.focus({ preventScroll: true });
        }
      }
    },
  });

  function openMenu() {
    if (popover.isOpen() || isDisabled || !opts.length) return;
    filterText = '';
    searchInput.value = '';
    const showSearch = searchable === true || (searchable === 'auto' && opts.length >= 7);
    searchBox.hidden = !showSearch;

    activeIdx = Math.max(
      0,
      opts.findIndex((o) => o.value === curValue)
    );
    renderOptions();
    popover.open();

    requestAnimationFrame(() => {
      const selEl = listEl.querySelector('.kv-cselect-opt.is-selected');
      selEl?.scrollIntoView?.({ block: 'nearest' });
      if (showSearch) searchInput.focus({ preventScroll: true });
    });
  }

  trigger.addEventListener('click', () => {
    if (popover.isOpen()) popover.close();
    else openMenu();
  });

  trigger.addEventListener('keydown', (e) => {
    if (!popover.isOpen() && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === ' ' || e.key === 'Enter')) {
      e.preventDefault();
      openMenu();
    }
  });

  searchInput.addEventListener('input', () => {
    filterText = searchInput.value;
    activeIdx = 0;
    renderOptions();
  });

  syncTrigger();

  return {
    element: trigger,
    get value() {
      return curValue;
    },
    set value(v) {
      selectValue(v, false);
    },
    setOptions(nextOptions, nextVal = curValue) {
      opts = normalizeSelectOptions(nextOptions);
      if (nextVal !== undefined && opts.some((o) => o.value === String(nextVal))) {
        curValue = String(nextVal);
      } else {
        curValue = opts[0]?.value ?? '';
      }
      syncTrigger();
      if (popover.isOpen()) {
        renderOptions();
        popover.position();
      }
    },
    setDisabled(flag) {
      isDisabled = Boolean(flag);
      if (isDisabled && popover.isOpen()) popover.close(true);
      syncTrigger();
    },
    destroy() {
      popover.destroy();
    },
  };
}

/**
 * Chuẩn hóa danh sách lựa chọn Giáo viên để phân quyền cấp trường/lớp:
 * - Luôn lọc chỉ những người có quyền Giáo viên trong trường.
 * - Khi chưa gán ai: không hiện dòng "Chưa phân quyền" thừa, dùng placeholder "Chọn giáo viên...".
 * - Khi đã gán người: thêm dòng đầu "Bỏ phân công" để gỡ nhanh khi cần.
 */
export function buildTeacherSelectConfig(teachers = [], currentTeacherId = '', emptyHint = 'Trường chưa có giáo viên') {
  const validTeachers = (teachers || []).filter((t) => t && t.id);
  const cur = String(currentTeacherId || '');
  const options = [];
  if (cur) {
    options.push({ value: '', label: 'Bỏ phân công' });
  }
  validTeachers.forEach((t) => {
    options.push({
      value: String(t.id),
      label: t.display_name || 'Giáo viên',
      sub: t.sub || '',
    });
  });
  return {
    options,
    value: cur,
    placeholder: validTeachers.length ? 'Chọn giáo viên...' : emptyHint,
    disabled: !validTeachers.length && !cur,
    searchable: true,
    searchPlaceholder: 'Tìm tên giáo viên...',
  };
}
