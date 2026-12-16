// src/ui/select.js — Bộ Custom Dropdown kính tối, Nút chọn khối (Check Pill) & Thanh tab nền trắng trượt (Sliding Segmented Bar).
import { h, clearEl, svgEl, iconSearch } from './dom.js';
import { prefersReducedMotion } from './modal.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../app/nav-stack.js';

let openDropdownCloser = null;
const SELECT_NAV_ID = 'kv-select-dropdown';

function iconChevronDown() {
  return svgEl(
    '0 0 24 24',
    [{ tag: 'polyline', points: '6 9 12 15 18 9' }],
    { strokeWidth: 2 }
  );
}

function iconCheckSmall() {
  return svgEl(
    '0 0 24 24',
    [{ tag: 'polyline', points: '20 6 9 17 4 12' }],
    { strokeWidth: 2.4 }
  );
}

export function iconArrowLeft() {
  return svgEl(
    '0 0 24 24',
    [
      { tag: 'line', x1: 19, y1: 12, x2: 5, y2: 12 },
      { tag: 'polyline', points: '12 19 5 12 12 5' },
    ],
    { strokeWidth: 2 }
  );
}

function renderSwatchNode(swatch) {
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
  let opts = normalizeOptions(options);
  let curValue = value !== undefined && value !== null ? String(value) : opts[0]?.value ?? '';
  if (!opts.some((o) => o.value === curValue) && opts.length > 0 && value === undefined) {
    curValue = opts[0].value;
  }
  let isDisabled = Boolean(disabled);
  let isOpen = false;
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

  // Floating menu trên body
  const searchInput = h('input', {
    type: 'search',
    className: 'kv-cselect-search-input',
    placeholder: searchPlaceholder,
    autocomplete: 'off',
  });
  const searchBox = h('div', { className: 'kv-cselect-search' }, iconSearch(), searchInput);
  const listEl = h('div', { className: 'kv-cselect-list', role: 'listbox', 'data-lenis-prevent': '' });
  const menu = h('div', { className: 'kv-cselect-menu', hidden: true }, searchBox, listEl);

  function normalizeOptions(rawList) {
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

  function positionMenu() {
    if (!isOpen || !trigger.isConnected) {
      closeMenu(true);
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const minW = Math.max(rect.width, 190);
    const width = Math.min(Math.max(minW, rect.width), vw - 16);
    let left = rect.left;
    if (left + width > vw - 8) left = Math.max(8, vw - width - 8);

    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const preferAbove = spaceBelow < 210 && spaceAbove > spaceBelow;
    const maxH = Math.max(140, Math.min(290, preferAbove ? spaceAbove - 6 : spaceBelow - 6));

    menu.style.width = `${Math.round(width)}px`;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.maxHeight = `${Math.round(maxH)}px`;
    menu.classList.toggle('is-above', preferAbove);

    if (preferAbove) {
      menu.style.top = 'auto';
      menu.style.bottom = `${Math.round(vh - rect.top + 6)}px`;
    } else {
      menu.style.bottom = 'auto';
      menu.style.top = `${Math.round(rect.bottom + 6)}px`;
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
            closeMenu();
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
        isSelected ? h('span', { className: 'kv-cselect-check', 'aria-hidden': 'true' }, iconCheckSmall()) : null
      );
      listEl.appendChild(row);
    });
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

  const onDocPointerDown = (e) => {
    if (!isOpen) return;
    if (trigger.contains(e.target) || menu.contains(e.target)) return;
    closeMenu();
  };

  const onDocKeyDown = (e) => {
    if (!isOpen) return;
    const filtered = getFilteredOptions().filter((o) => !o.disabled);
    if (!filtered.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % filtered.length;
      renderOptions();
      listEl.children[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + filtered.length) % filtered.length;
      renderOptions();
      listEl.children[activeIdx]?.scrollIntoView?.({ block: 'nearest' });
    } else if (e.key === 'Enter' && document.activeElement !== searchInput) {
      if (activeIdx >= 0 && filtered[activeIdx]) {
        e.preventDefault();
        selectValue(filtered[activeIdx].value, true);
        closeMenu();
        trigger.focus({ preventScroll: true });
      }
    }
  };

  let posRafId = 0;
  const schedulePositionMenu = () => {
    if (posRafId) return;
    posRafId = requestAnimationFrame(() => {
      posRafId = 0;
      if (isOpen) positionMenu();
    });
  };
  const cancelScheduledPosition = () => {
    if (posRafId) {
      cancelAnimationFrame(posRafId);
      posRafId = 0;
    }
  };

  const onViewportChange = (e) => {
    if (!isOpen) return;
    if (e && e.target && menu.contains(e.target)) return;
    schedulePositionMenu();
  };

  function openMenu() {
    if (isOpen || isDisabled || !opts.length) return;
    if (openDropdownCloser && openDropdownCloser !== closeMenu) {
      openDropdownCloser(true);
    }
    openDropdownCloser = closeMenu;
    isOpen = true;
    filterText = '';
    searchInput.value = '';
    const showSearch = searchable === true || (searchable === 'auto' && opts.length >= 7);
    searchBox.hidden = !showSearch;

    activeIdx = Math.max(
      0,
      opts.findIndex((o) => o.value === curValue)
    );
    renderOptions();

    if (!menu.isConnected) document.body.appendChild(menu);
    menu.hidden = false;
    trigger.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
    positionMenu();

    document.addEventListener('pointerdown', onDocPointerDown, true);
    document.addEventListener('keydown', onDocKeyDown, true);
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
    pushNavLayer({
      id: SELECT_NAV_ID,
      priority: NAV_PRIORITIES.POPOVER,
      trackHistory: false,
      isOpen: () => isOpen && trigger.isConnected,
      onBack: () => {
        closeMenu();
        trigger.focus({ preventScroll: true });
      },
    });

    requestAnimationFrame(() => {
      const selEl = listEl.querySelector('.kv-cselect-opt.is-selected');
      selEl?.scrollIntoView?.({ block: 'nearest' });
      if (showSearch) searchInput.focus({ preventScroll: true });
    });

    if (window.gsap && !prefersReducedMotion()) {
      window.gsap.killTweensOf(menu);
      window.gsap.fromTo(
        menu,
        { autoAlpha: 0, y: menu.classList.contains('is-above') ? 5 : -5, scale: 0.97 },
        { autoAlpha: 1, y: 0, scale: 1, duration: 0.18, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }
      );
    }
  }

  function closeMenu(immediate = false) {
    if (!isOpen) return;
    isOpen = false;
    if (openDropdownCloser === closeMenu) {
      openDropdownCloser = null;
      removeNavLayer(SELECT_NAV_ID);
    }
    trigger.classList.remove('is-open');
    trigger.setAttribute('aria-expanded', 'false');
    cancelScheduledPosition();
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    document.removeEventListener('keydown', onDocKeyDown, true);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);

    const finish = () => {
      if (!isOpen) {
        menu.hidden = true;
        menu.remove();
      }
    };

    if (immediate || !window.gsap || prefersReducedMotion()) {
      if (window.gsap) window.gsap.killTweensOf(menu);
      finish();
      return;
    }
    window.gsap.killTweensOf(menu);
    window.gsap.to(menu, {
      autoAlpha: 0,
      y: menu.classList.contains('is-above') ? 4 : -4,
      scale: 0.98,
      duration: 0.12,
      ease: 'power2.in',
      onComplete: () => {
        window.gsap.set(menu, { clearProps: 'transform,opacity,visibility' });
        finish();
      },
    });
  }

  trigger.addEventListener('click', () => {
    if (isOpen) closeMenu();
    else openMenu();
  });

  trigger.addEventListener('keydown', (e) => {
    if (!isOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === ' ' || e.key === 'Enter')) {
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
      opts = normalizeOptions(nextOptions);
      if (nextVal !== undefined && opts.some((o) => o.value === String(nextVal))) {
        curValue = String(nextVal);
      } else {
        curValue = opts[0]?.value ?? '';
      }
      syncTrigger();
      if (isOpen) {
        renderOptions();
        positionMenu();
      }
    },
    setDisabled(flag) {
      isDisabled = Boolean(flag);
      if (isDisabled && isOpen) closeMenu(true);
      syncTrigger();
    },
    destroy() {
      closeMenu(true);
    },
  };
}

/**
 * Nút chọn nhiều khối (Khối 10 · Khối 11 · Khối 12) dạng pill kính tối thay thế checkbox mặc định.
 */
export function createGradeCheckPills({
  grades = [10, 11, 12],
  initial = [10, 11, 12],
  minSelected = 1,
  onChange = null,
} = {}) {
  const selected = new Set((initial || []).map(Number));
  const wrap = h('div', { className: 'kv-check-pill-group', role: 'group', 'aria-label': 'Chọn khối lớp' });
  const btns = new Map();

  function sync() {
    for (const [g, btn] of btns.entries()) {
      const on = selected.has(g);
      btn.classList.toggle('is-checked', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  grades.forEach((g) => {
    const num = Number(g);
    const btn = h(
      'button',
      {
        type: 'button',
        className: 'kv-check-pill',
        'aria-pressed': String(selected.has(num)),
        onClick: () => {
          if (selected.has(num)) {
            if (selected.size <= minSelected) return;
            selected.delete(num);
          } else {
            selected.add(num);
          }
          sync();
          onChange?.(getSelected());
        },
      },
      h('span', { className: 'kv-check-pill-box', 'aria-hidden': 'true' }, iconCheckSmall()),
      h('span', null, `Khối ${num}`)
    );
    btns.set(num, btn);
    wrap.appendChild(btn);
  });

  sync();

  function getSelected() {
    return grades.map(Number).filter((g) => selected.has(g));
  }

  return {
    element: wrap,
    getSelected,
    setSelected(list) {
      selected.clear();
      (list || []).forEach((g) => selected.add(Number(g)));
      sync();
    },
    reset() {
      selected.clear();
      (initial || []).forEach((g) => selected.add(Number(g)));
      sync();
    },
  };
}

/**
 * Một nút bật/tắt dạng Check Pill đơn lẻ (thay <input type="checkbox"> đơn lẻ).
 */
export function createCheckPill({ label = '', checked = false, onChange = null } = {}) {
  let state = Boolean(checked);
  const btn = h(
    'button',
    {
      type: 'button',
      className: `kv-check-pill${state ? ' is-checked' : ''}`,
      'aria-pressed': String(state),
      onClick: () => {
        state = !state;
        btn.classList.toggle('is-checked', state);
        btn.setAttribute('aria-pressed', String(state));
        onChange?.(state);
      },
    },
    h('span', { className: 'kv-check-pill-box', 'aria-hidden': 'true' }, iconCheckSmall()),
    h('span', null, label)
  );
  return {
    element: btn,
    get checked() {
      return state;
    },
    set checked(v) {
      state = Boolean(v);
      btn.classList.toggle('is-checked', state);
      btn.setAttribute('aria-pressed', String(state));
    },
  };
}

/**
 * Dropdown chọn nhiều mục kính tối gắn nổi lên document.body (dùng chọn nhiều lớp cho môn hoặc nhiều môn cho lớp).
 * Không đóng menu khi tích/bỏ tích từng dòng, có chọn nhanh Tất cả / Bỏ chọn và hỗ trợ trạng thái rỗng rõ ràng.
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
  const normalizeOpts = (rawList) =>
    (rawList || []).map((item) => {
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

  let opts = normalizeOpts(options);
  let selected = new Set((values || []).map((v) => String(v)));
  let isDisabled = Boolean(disabled);
  let isOpen = false;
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

  function positionMenu() {
    if (!isOpen || !trigger.isConnected) {
      closeMenu(true);
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const minW = Math.max(rect.width, 220);
    const width = Math.min(Math.max(minW, rect.width), vw - 16);
    let left = rect.left;
    if (left + width > vw - 8) left = Math.max(8, vw - width - 8);

    const spaceBelow = vh - rect.bottom - 10;
    const spaceAbove = rect.top - 10;
    const preferAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
    const maxH = Math.max(150, Math.min(310, preferAbove ? spaceAbove - 6 : spaceBelow - 6));

    menu.style.width = `${Math.round(width)}px`;
    menu.style.left = `${Math.round(left)}px`;
    menu.style.maxHeight = `${Math.round(maxH)}px`;
    menu.classList.toggle('is-above', preferAbove);

    if (preferAbove) {
      menu.style.top = 'auto';
      menu.style.bottom = `${Math.round(vh - rect.top + 6)}px`;
    } else {
      menu.style.bottom = 'auto';
      menu.style.top = `${Math.round(rect.bottom + 6)}px`;
    }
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

    const q = filterText.trim().toLowerCase();
    const filtered = q ? opts.filter((o) => `${o.label} ${o.sub}`.toLowerCase().includes(q)) : opts;
    if (!filtered.length) {
      listEl.appendChild(h('div', { className: 'kv-cselect-empty' }, 'Không có mục phù hợp'));
      return;
    }

    const enabledCount = opts.filter((o) => !o.disabled).length;
    selectAllBtn.disabled = selected.size >= enabledCount;
    clearAllBtn.disabled = selected.size === 0;

    filtered.forEach((opt) => {
      const isSelected = selected.has(opt.value);
      const dot = renderSwatchNode(opt.swatch);
      const row = h(
        'button',
        {
          type: 'button',
          role: 'option',
          disabled: opt.disabled,
          'aria-selected': String(isSelected),
          className: `kv-cselect-opt kv-mselect-opt${isSelected ? ' is-selected' : ''}`,
          onClick: (e) => {
            e.stopPropagation();
            if (opt.disabled) return;
            if (selected.has(opt.value)) selected.delete(opt.value);
            else selected.add(opt.value);
            syncTrigger();
            renderOptions();
            emitChange();
          },
        },
        h(
          'span',
          { className: 'kv-cselect-opt-main' },
          h('span', { className: 'kv-check-pill-box kv-mselect-box', 'aria-hidden': 'true' }, iconCheckSmall()),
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

  const onDocPointerDown = (e) => {
    if (!isOpen) return;
    if (trigger.contains(e.target) || menu.contains(e.target)) return;
    closeMenu();
  };

  let posRafId = 0;
  const schedulePositionMenu = () => {
    if (posRafId) return;
    posRafId = requestAnimationFrame(() => {
      posRafId = 0;
      if (isOpen) positionMenu();
    });
  };
  const cancelScheduledPosition = () => {
    if (posRafId) {
      cancelAnimationFrame(posRafId);
      posRafId = 0;
    }
  };

  const onViewportChange = (e) => {
    if (!isOpen) return;
    if (e && e.target && menu.contains(e.target)) return;
    schedulePositionMenu();
  };

  function openMenu() {
    if (isOpen || isDisabled) return;
    if (openDropdownCloser && openDropdownCloser !== closeMenu) {
      openDropdownCloser(true);
    }
    openDropdownCloser = closeMenu;
    isOpen = true;
    filterText = '';
    searchInput.value = '';
    renderOptions();

    if (!menu.isConnected) document.body.appendChild(menu);
    menu.hidden = false;
    trigger.classList.add('is-open');
    trigger.setAttribute('aria-expanded', 'true');
    positionMenu();

    document.addEventListener('pointerdown', onDocPointerDown, true);
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
    pushNavLayer({
      id: SELECT_NAV_ID,
      priority: NAV_PRIORITIES.POPOVER,
      trackHistory: false,
      isOpen: () => isOpen && trigger.isConnected,
      onBack: () => {
        closeMenu();
        trigger.focus({ preventScroll: true });
      },
    });

    if (window.gsap && !prefersReducedMotion()) {
      window.gsap.killTweensOf(menu);
      window.gsap.fromTo(
        menu,
        { autoAlpha: 0, y: menu.classList.contains('is-above') ? 6 : -6, scale: 0.97 },
        { autoAlpha: 1, y: 0, scale: 1, duration: 0.18, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }
      );
    }
    if (!searchBox.hidden) requestAnimationFrame(() => searchInput.focus({ preventScroll: true }));
  }

  function closeMenu(immediate = false) {
    if (!isOpen) return;
    isOpen = false;
    if (openDropdownCloser === closeMenu) {
      openDropdownCloser = null;
      removeNavLayer(SELECT_NAV_ID);
    }
    trigger.classList.remove('is-open');
    trigger.setAttribute('aria-expanded', 'false');
    cancelScheduledPosition();
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);

    if (immediate || !window.gsap || prefersReducedMotion()) {
      if (window.gsap) window.gsap.killTweensOf(menu);
      menu.hidden = true;
      menu.remove();
      return;
    }
    window.gsap.killTweensOf(menu);
    window.gsap.to(menu, {
      autoAlpha: 0,
      y: menu.classList.contains('is-above') ? 4 : -4,
      scale: 0.98,
      duration: 0.13,
      ease: 'power2.in',
      onComplete: () => {
        if (!isOpen) {
          menu.hidden = true;
          menu.remove();
          window.gsap.set(menu, { clearProps: 'transform,opacity,visibility' });
        }
      },
    });
  }

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    if (isOpen) closeMenu();
    else openMenu();
  });

  searchInput.addEventListener('input', () => {
    filterText = searchInput.value;
    renderOptions();
  });

  syncTrigger();

  return {
    element: trigger,
    getValues,
    setValues(nextValues = [], notify = false) {
      selected = new Set((nextValues || []).map((v) => String(v)));
      syncTrigger();
      if (isOpen) renderOptions();
      if (notify) emitChange();
    },
    setOptions(nextOptions = [], nextValues = undefined) {
      opts = normalizeOpts(nextOptions);
      if (nextValues !== undefined) {
        selected = new Set((nextValues || []).map((v) => String(v)));
      }
      syncTrigger();
      if (isOpen) renderOptions();
    },
    setDisabled(flag) {
      isDisabled = Boolean(flag);
      if (isDisabled && isOpen) closeMenu(true);
      syncTrigger();
    },
    close: () => closeMenu(true),
    destroy() {
      closeMenu(true);
      menu.remove();
    },
  };
}

/**
 * Thanh chọn ngang có nền pill trắng trượt mượt trên GPU (dùng cho chọn Khối: Chung 3 khối | Khối 10 | Khối 11 | Khối 12, trạng thái Báo lỗi...).
 */
export function createSlidingTabs({
  items = [],
  activeKey = null,
  ariaLabel = 'Chuyển mục',
  className = '',
  onChange = null,
} = {}) {
  let list = Array.isArray(items) ? [...items] : [];
  let curKey = activeKey ?? list[0]?.key ?? null;
  const btns = new Map();

  const thumb = h('span', { className: 'kv-slide-tabs-thumb', 'aria-hidden': 'true' });
  const root = h(
    'div',
    {
      className: `kv-slide-tabs${className ? ` ${className}` : ''}`,
      role: 'tablist',
      'aria-label': ariaLabel,
    },
    thumb
  );

  let tabMetrics = null;
  let lastRootW = 0;
  let appliedThumbW = 0;
  let thumbReady = false;
  const thumbState = { x: 0, w: 0 };

  function measureTabs(force = false) {
    if (!btns.size) return null;
    const rootRect = root.getBoundingClientRect();
    if (rootRect.width <= 0) return null;
    if (!force && tabMetrics && Math.abs(rootRect.width - lastRootW) < 0.5) {
      return tabMetrics;
    }
    const originLeft = rootRect.left + root.clientLeft - root.scrollLeft;
    const next = new Map();
    for (const [key, btn] of btns.entries()) {
      const r = btn.getBoundingClientRect();
      next.set(key, { x: r.left - originLeft, w: r.width });
    }
    tabMetrics = next;
    lastRootW = rootRect.width;
    return tabMetrics;
  }

  function syncThumb(animate = true, forceMeasure = false) {
    const metrics = measureTabs(forceMeasure || !thumbReady);
    const target = metrics?.get(curKey);
    if (!target || target.w <= 0) {
      thumb.style.opacity = '0';
      return;
    }
    const x = target.x;
    const w = target.w;
    const wasReady = thumbReady;
    thumbReady = true;

    if (!animate || !wasReady || !window.gsap || prefersReducedMotion()) {
      if (window.gsap) window.gsap.killTweensOf(thumb);
      appliedThumbW = w;
      thumbState.x = x;
      thumbState.w = w;
      thumb.style.width = `${w}px`;
      if (window.gsap) {
        window.gsap.set(thumb, { x, scaleX: 1, opacity: 1, force3D: true });
      } else {
        thumb.style.transform = `translate3d(${x}px, 0, 0) scaleX(1)`;
        thumb.style.opacity = '1';
      }
      return;
    }

    const startX = thumbState.x;
    const startW = thumbState.w > 0 ? thumbState.w : w;
    if (Math.abs(appliedThumbW - w) >= 0.25) {
      appliedThumbW = w;
      thumb.style.width = `${w}px`;
    }
    const startScaleX = w > 0 ? startW / w : 1;

    window.gsap.killTweensOf(thumb);
    const tween = window.gsap.fromTo(
      thumb,
      { x: startX, scaleX: startScaleX, opacity: 1, force3D: true },
      {
        x,
        scaleX: 1,
        opacity: 1,
        duration: 0.28,
        ease: 'power3.out',
        force3D: true,
        overwrite: 'auto',
        onUpdate: () => {
          const p = typeof tween.ratio === 'number' ? tween.ratio : tween.progress();
          thumbState.x = startX + (x - startX) * p;
          thumbState.w = startW + (w - startW) * p;
        },
        onComplete: () => {
          thumbState.x = x;
          thumbState.w = w;
        },
      }
    );
  }

  function render() {
    clearEl(root);
    btns.clear();
    tabMetrics = null;
    lastRootW = 0;
    appliedThumbW = 0;
    thumbReady = false;
    root.appendChild(thumb);
    list.forEach((it) => {
      const isAct = it.key === curKey;
      const btn = h(
        'button',
        {
          type: 'button',
          role: 'tab',
          disabled: Boolean(it.disabled),
          'aria-selected': String(isAct),
          className: `kv-slide-tab${isAct ? ' is-active' : ''}`,
          onClick: () => {
            if (it.disabled || it.key === curKey) return;
            curKey = it.key;
            for (const [k, b] of btns.entries()) {
              const on = k === curKey;
              b.classList.toggle('is-active', on);
              b.setAttribute('aria-selected', String(on));
            }
            syncThumb(true);
            onChange?.(curKey, it);
          },
        },
        it.label,
        it.badge != null ? h('span', { className: 'kv-slide-tab-badge' }, String(it.badge)) : null
      );
      btns.set(it.key, btn);
      root.appendChild(btn);
    });
    requestAnimationFrame(() => syncThumb(false, true));
  }

  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => syncThumb(false, true)) : null;
  ro?.observe(root);
  render();

  return {
    element: root,
    get value() {
      return curKey;
    },
    setActive(nextKey, animate = true) {
      curKey = nextKey;
      for (const [k, b] of btns.entries()) {
        const on = k === curKey;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-selected', String(on));
      }
      requestAnimationFrame(() => syncThumb(animate));
    },
    setItems(nextItems, nextKey = curKey) {
      list = Array.isArray(nextItems) ? [...nextItems] : [];
      curKey = list.some((x) => x.key === nextKey) ? nextKey : list[0]?.key ?? null;
      render();
    },
    destroy() {
      ro?.disconnect();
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

/**
 * Cặp chọn "Môn học" + "Khối" nằm ngang kế bên nhau (thay cho 1 dropdown gộp dài "Khối 10 · Toán"...).
 */
export function createSubjectGradePicker({
  subjects = [],
  value = '',
  resolveSwatch = null,
  includeAllGradesOption = false,
  allGradesLabel = 'Cả 3 khối',
  fullWidth = false,
  ariaLabelSubject = 'Chọn môn học',
  ariaLabelGrade = 'Chọn khối lớp',
  onChange = null,
} = {}) {
  let rawSubjects = Array.isArray(subjects) ? [...subjects] : [];
  let groups = [];
  let activeGroupKey = '';
  let activeGrade = '';

  function buildGroups(rows) {
    const map = new Map();
    for (const s of rows || []) {
      if (!s || !s.id) continue;
      const isCustom = Boolean(s.school_id);
      const baseSlug = String(s.slug || s.name || s.id).trim().toLowerCase();
      const key = `${isCustom ? `custom:${s.school_id}` : 'sys'}:${baseSlug}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          slug: baseSlug,
          name: s.name || 'Môn học',
          fullName: String(s.full_name || s.fullName || '').trim() || s.name || 'Môn học',
          isCustom,
          sample: s,
          byGrade: new Map(),
          rows: [],
        });
      }
      const g = map.get(key);
      g.rows.push(s);
      g.byGrade.set(String(s.grade_id), s);
    }
    return Array.from(map.values());
  }

  function resolveInitialState(targetId) {
    groups = buildGroups(rawSubjects);
    if (!groups.length) {
      activeGroupKey = '';
      activeGrade = '';
      return;
    }
    const foundRow = targetId ? rawSubjects.find((s) => String(s.id) === String(targetId)) : null;
    if (foundRow) {
      const g = groups.find((grp) => grp.rows.some((r) => String(r.id) === String(foundRow.id))) || groups[0];
      activeGroupKey = g.key;
      activeGrade = String(foundRow.grade_id);
      return;
    }
    const g0 = groups[0];
    activeGroupKey = g0.key;
    if (includeAllGradesOption && targetId === 'all') {
      activeGrade = 'all';
    } else {
      const sortedGrades = Array.from(g0.byGrade.keys()).sort((a, b) => Number(a) - Number(b));
      activeGrade = sortedGrades[0] || '';
    }
  }

  resolveInitialState(value);

  function buildSubjectOptions() {
    return groups.map((g) => ({
      value: g.key,
      label: g.fullName,
      swatch: typeof resolveSwatch === 'function' ? resolveSwatch(g.sample) : null,
    }));
  }

  function buildGradeOptionsForGroup(grp) {
    if (!grp) return [];
    const sorted = Array.from(grp.byGrade.keys()).sort((a, b) => Number(a) - Number(b));
    const opts = sorted.map((gr) => ({ value: String(gr), label: `Khối ${gr}` }));
    if (includeAllGradesOption && sorted.length > 1) {
      opts.unshift({ value: 'all', label: allGradesLabel });
    }
    return opts;
  }

  const subSelect = createCustomSelect({
    options: buildSubjectOptions(),
    value: activeGroupKey,
    placeholder: 'Chọn môn...',
    searchable: true,
    searchPlaceholder: 'Tìm môn học...',
    ariaLabel: ariaLabelSubject,
    className: 'kv-sgp-subject',
    onChange: (nextGroupKey) => {
      activeGroupKey = nextGroupKey;
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      const gradeOpts = buildGradeOptionsForGroup(grp);
      if (!gradeOpts.some((o) => o.value === activeGrade)) {
        activeGrade = gradeOpts[0]?.value || '';
      }
      gradeSelect.setOptions(gradeOpts, activeGrade);
      gradeSelect.setDisabled(gradeOpts.length <= 1 && !includeAllGradesOption);
      emitChange();
    },
  });

  const initialGroup = groups.find((g) => g.key === activeGroupKey) || null;
  const initialGradeOpts = buildGradeOptionsForGroup(initialGroup);

  const gradeSelect = createCustomSelect({
    options: initialGradeOpts,
    value: activeGrade,
    placeholder: 'Khối...',
    searchable: false,
    ariaLabel: ariaLabelGrade,
    className: 'kv-sgp-grade',
    disabled: initialGradeOpts.length <= 1 && !includeAllGradesOption,
    onChange: (nextGrade) => {
      activeGrade = nextGrade;
      emitChange();
    },
  });

  function getCurrentRow() {
    const grp = groups.find((g) => g.key === activeGroupKey) || null;
    if (!grp) return null;
    if (activeGrade === 'all') return grp.sample || grp.rows[0] || null;
    return grp.byGrade.get(String(activeGrade)) || grp.rows[0] || null;
  }

  function emitChange() {
    const grp = groups.find((g) => g.key === activeGroupKey) || null;
    const row = getCurrentRow();
    const outVal = activeGrade === 'all' ? `all:${grp?.slug || ''}` : row?.id || '';
    onChange?.(outVal, row, {
      grade: activeGrade === 'all' ? 'all' : Number(activeGrade) || null,
      group: grp,
    });
  }

  const root = h(
    'div',
    { className: `kv-subject-grade-picker${fullWidth ? ' is-full' : ''}` },
    subSelect.element,
    gradeSelect.element
  );

  return {
    element: root,
    get value() {
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      if (activeGrade === 'all') return `all:${grp?.slug || ''}`;
      return getCurrentRow()?.id || '';
    },
    set value(nextId) {
      resolveInitialState(nextId);
      subSelect.setOptions(buildSubjectOptions(), activeGroupKey);
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      const gradeOpts = buildGradeOptionsForGroup(grp);
      gradeSelect.setOptions(gradeOpts, activeGrade);
      gradeSelect.setDisabled(gradeOpts.length <= 1 && !includeAllGradesOption);
    },
    getSubjectRow: getCurrentRow,
    getGrade() {
      return activeGrade === 'all' ? 'all' : Number(activeGrade) || null;
    },
    getSubjectGroup() {
      return groups.find((g) => g.key === activeGroupKey) || null;
    },
    setSubjects(nextSubjects, nextValue = undefined) {
      rawSubjects = Array.isArray(nextSubjects) ? [...nextSubjects] : [];
      resolveInitialState(nextValue !== undefined ? nextValue : getCurrentRow()?.id);
      subSelect.setOptions(buildSubjectOptions(), activeGroupKey);
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      const gradeOpts = buildGradeOptionsForGroup(grp);
      gradeSelect.setOptions(gradeOpts, activeGrade);
      gradeSelect.setDisabled(gradeOpts.length <= 1 && !includeAllGradesOption);
    },
    destroy() {
      subSelect.destroy();
      gradeSelect.destroy();
    },
  };
}
