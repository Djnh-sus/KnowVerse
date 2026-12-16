// src/ui/controls/multi-select.js — Dropdown chọn nhiều mục kính tối (dùng popover-engine + điều hướng bàn phím đầy đủ).
import { h, clearEl } from '../dom.js';
import { iconChevronDown, iconCheck, iconSearch } from '../icons.js';
import { createFloatingPopover } from '../popover-engine.js';
import { normalizeSelectOptions, renderSwatchNode } from './custom-select.js';

/**
 * Dropdown chọn nhiều mục kính tối gắn nổi lên document.body (dùng chọn nhiều lớp cho môn hoặc nhiều môn cho lớp).
 * Không đóng menu khi tích/bỏ tích từng dòng, có chọn nhanh Tất cả / Bỏ chọn và hỗ trợ điều hướng bàn phím.
 *
 * @param {object} cfg
 * @param {Array<{value: string, label: string, sub?: string, swatch?: string|{light:string,dark:string}, disabled?: boolean}>} cfg.options
 */
export function createMultiSelectDropdown({
  options = [],
  values = [],
  placeholder = 'Chọn...',
  emptyText = 'Không có mục nào',
  summaryUnit = 'mục',
  searchable = 'auto',
  searchPlaceholder = 'Tìm nhanh...',
  disabled = false,
  ariaLabel = '',
  className = '',
  style = null,
  onChange = null,
} = {}) {
  let opts = normalizeSelectOptions(options);
  let selected = new Set((values || []).map((v) => String(v)));
  let isDisabled = Boolean(disabled);
  let activeIdx = -1;
  let filterText = '';

  const labelSpan = h('span', { className: 'kv-cselect-label' });
  const chevSpan = h('span', { className: 'kv-cselect-chev', 'aria-hidden': 'true' }, iconChevronDown());

  const trigger = h(
    'button',
    {
      type: 'button',
      className: `kv-cselect kv-mselect${className ? ` ${className}` : ''}`,
      disabled: isDisabled,
      'aria-haspopup': 'listbox',
      'aria-expanded': 'false',
      'aria-label': ariaLabel || null,
      style,
    },
    h('span', { className: 'kv-cselect-main' }, labelSpan),
    chevSpan
  );

  const searchInput = h('input', {
    type: 'search',
    className: 'kv-cselect-search-input',
    placeholder: searchPlaceholder,
    autocomplete: 'off',
  });
  const searchBox = h('div', { className: 'kv-cselect-search' }, iconSearch(), searchInput);

  const selectAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-mselect-bulk-btn',
      onClick: (e) => {
        e.stopPropagation();
        opts.forEach((o) => {
          if (!o.disabled) selected.add(o.value);
        });
        syncTrigger();
        renderOptions();
        emitChange();
      },
    },
    'Chọn tất cả'
  );
  const clearAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-mselect-bulk-btn',
      onClick: (e) => {
        e.stopPropagation();
        selected.clear();
        syncTrigger();
        renderOptions();
        emitChange();
      },
    },
    'Bỏ chọn'
  );
  const bulkBar = h('div', { className: 'kv-mselect-bulk' }, selectAllBtn, clearAllBtn);
  const listEl = h('div', {
    className: 'kv-cselect-list',
    role: 'listbox',
    'aria-multiselectable': 'true',
    'data-lenis-prevent': '',
  });
  const menu = h('div', { className: 'kv-cselect-menu kv-mselect-menu', hidden: true }, bulkBar, searchBox, listEl);

  function pruneSelected() {
    const valid = new Set(opts.map((o) => o.value));
    for (const v of Array.from(selected)) {
      if (!valid.has(v)) selected.delete(v);
    }
  }

  function emitChange() {
    onChange?.(getValues());
  }

  function getValues() {
    return opts.filter((o) => selected.has(o.value)).map((o) => o.value);
  }

  function getFilteredOptions() {
    const q = filterText.trim().toLowerCase();
    return q ? opts.filter((o) => `${o.label} ${o.sub}`.toLowerCase().includes(q)) : opts;
  }

  function syncTrigger() {
    pruneSelected();
    const picked = opts.filter((o) => selected.has(o.value));
    if (!opts.length) {
      labelSpan.textContent = emptyText;
      trigger.classList.add('is-placeholder');
    } else if (!picked.length) {
      labelSpan.textContent = placeholder;
      trigger.classList.add('is-placeholder');
    } else if (picked.length === opts.length) {
      labelSpan.textContent =
        opts.length <= 3
          ? picked.map((o) => o.label).join(', ')
          : `Tất cả (${opts.length} ${summaryUnit})`;
      trigger.classList.remove('is-placeholder');
    } else if (picked.length <= 2) {
      labelSpan.textContent = picked.map((o) => o.label).join(', ');
      trigger.classList.remove('is-placeholder');
    } else {
      labelSpan.textContent = `Đã chọn ${picked.length}/${opts.length} ${summaryUnit}: ${picked.slice(0, 2).map((o) => o.label).join(', ')}…`;
      trigger.classList.remove('is-placeholder');
    }
    trigger.disabled = isDisabled;
  }

  function toggleOptionValue(val) {
    if (selected.has(val)) selected.delete(val);
    else selected.add(val);
    syncTrigger();
    renderOptions();
    emitChange();
  }

  function renderOptions() {
    clearEl(listEl);
    bulkBar.hidden = opts.length === 0;
    const showSearch = opts.length > 0 && (searchable === true || (searchable === 'auto' && opts.length >= 6));
    searchBox.hidden = !showSearch;

    if (!opts.length) {
      listEl.appendChild(h('div', { className: 'kv-cselect-empty' }, emptyText));
      return;
    }

    const filtered = getFilteredOptions();
    if (!filtered.length) {
      listEl.appendChild(h('div', { className: 'kv-cselect-empty' }, 'Không có mục phù hợp'));
      return;
    }

    if (activeIdx >= filtered.length) {
      activeIdx = filtered.findIndex((o) => !o.disabled);
    }

    const enabledCount = opts.filter((o) => !o.disabled).length;
    selectAllBtn.disabled = selected.size >= enabledCount;
    clearAllBtn.disabled = selected.size === 0;

    filtered.forEach((opt, idx) => {
      const isSelected = selected.has(opt.value);
      const dot = renderSwatchNode(opt.swatch);
      const row = h(
        'button',
        {
          type: 'button',
          role: 'option',
          disabled: opt.disabled,
          'aria-selected': String(isSelected),
          className: `kv-cselect-opt kv-mselect-opt${isSelected ? ' is-selected' : ''}${idx === activeIdx ? ' is-focused' : ''}`,
          onClick: (e) => {
            e.stopPropagation();
            if (opt.disabled) return;
            activeIdx = idx;
            toggleOptionValue(opt.value);
          },
        },
        h(
          'span',
          { className: 'kv-cselect-opt-main' },
          h('span', { className: 'kv-check-pill-box kv-mselect-box', 'aria-hidden': 'true' }, iconCheck()),
          dot,
          h(
            'span',
            { className: 'kv-cselect-opt-text' },
            h('span', { className: 'kv-cselect-opt-label' }, opt.label),
            opt.sub ? h('span', { className: 'kv-cselect-opt-sub' }, opt.sub) : null
          )
        )
      );
      listEl.appendChild(row);
    });
  }

  const popover = createFloatingPopover({
    triggerEl: trigger,
    popoverEl: menu,
    navId: 'kv-select-dropdown',
    minWidth: 220,
    minSpaceBelow: 220,
    minHeight: 150,
    maxHeight: 310,
    offsetY: 6,
    enterY: 6,
    enterDuration: 0.18,
    exitDuration: 0.13,
    onKeyDown: (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        popover.close();
        trigger.focus({ preventScroll: true });
        return;
      }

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
        return;
      }

      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const curPos = enabledIndices.indexOf(activeIdx);
        activeIdx = enabledIndices[(curPos <= 0 ? enabledIndices.length : curPos) - 1];
        renderOptions();
        listEl.children[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
        return;
      }

      const isBulkTarget = e.target === selectAllBtn || e.target === clearAllBtn;
      if (isBulkTarget) return;

      const isToggleKey =
        e.key === 'Enter' ||
        (e.key === ' ' && document.activeElement !== searchInput);
      if (isToggleKey && activeIdx >= 0 && filtered[activeIdx] && !filtered[activeIdx].disabled) {
        e.preventDefault();
        toggleOptionValue(filtered[activeIdx].value);
        listEl.children[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
      }
    },
  });

  function openMenu() {
    if (popover.isOpen() || isDisabled) return;
    filterText = '';
    searchInput.value = '';
    activeIdx = opts.findIndex((o) => !o.disabled);
    renderOptions();
    popover.open();
    if (!searchBox.hidden) requestAnimationFrame(() => searchInput.focus({ preventScroll: true }));
  }

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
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
    const filtered = getFilteredOptions();
    activeIdx = filtered.findIndex((o) => !o.disabled);
    renderOptions();
  });

  syncTrigger();

  return {
    element: trigger,
    getValues,
    setValues(nextValues = [], notify = false) {
      selected = new Set((nextValues || []).map((v) => String(v)));
      syncTrigger();
      if (popover.isOpen()) renderOptions();
      if (notify) emitChange();
    },
    setOptions(nextOptions = [], nextValues = undefined) {
      opts = normalizeSelectOptions(nextOptions);
      if (nextValues !== undefined) {
        selected = new Set((nextValues || []).map((v) => String(v)));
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
    close: () => popover.close(true),
    destroy() {
      popover.destroy();
    },
  };
}
