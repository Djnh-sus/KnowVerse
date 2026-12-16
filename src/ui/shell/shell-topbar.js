// src/ui/shell/shell-topbar.js — Thanh tiêu đề, nút Quay về, bộ điều hợp tìm kiếm/hành động & dựng DOM tầng view cho trang toàn màn.
import { h, clearEl, iconSearch, iconClose } from '../dom.js';
import { createSvgIcon } from '../icons.js';

const NARROW_BREAKPOINT_PX = 900;

/**
 * Kiểm tra viewport hiện tại có thuộc giao diện hẹp (<= 900px) hay không.
 * @returns {boolean}
 */
export function isNarrowShellViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= NARROW_BREAKPOINT_PX;
}

/**
 * Tạo icon mũi tên quay lại đồng bộ với nút mở môn (.lite-back).
 * @returns {SVGSVGElement}
 */
export function iconShellBackChevron() {
  return createSvgIcon([{ d: 'M15 18l-6-6 6-6' }], { strokeWidth: 2 });
}

/**
 * Tạo nút "Quay về" dạng vuông bo góc đồng bộ với màn Quản lý; tự thu gọn thành icon X trên màn hình <= 640px.
 * @param {{ label?: string, onClick: () => void }} opts
 * @returns {HTMLButtonElement}
 */
export function createShellBackButton({ label = 'Quay về', onClick }) {
  return h(
    'button',
    {
      type: 'button',
      className: 'kv-shell-back-pill',
      'aria-label': label,
      title: label,
      onClick,
    },
    h('span', { className: 'kv-shell-back-icon kv-back-icon-chevron', 'aria-hidden': 'true' }, iconShellBackChevron()),
    h('span', { className: 'kv-shell-back-label' }, label),
    h('span', { className: 'kv-shell-back-close', 'aria-hidden': 'true' }, iconClose())
  );
}

/**
 * Tạo bộ điều hợp thanh tìm kiếm/hành động chuẩn (tự ghép nút Quay về kế thanh tìm kiếm khi trang con có thanh tìm kiếm).
 * @param {HTMLElement} barSlot
 * @param {{ backBtn?: HTMLElement|null, headEl?: HTMLElement|null, backHomeSlot?: HTMLElement|null, onLayoutChange?: Function|null }} [opts]
 * @returns {{ setTopBar: Function, destroy: Function }}
 */
export function createShellTopBarAdapter(
  barSlot,
  { backBtn = null, headEl = null, backHomeSlot = null, onLayoutChange = null } = {}
) {
  let searchTimer = null;
  let searchInputEl = null;

  const restoreBackButtonHome = () => {
    if (backBtn && backHomeSlot && backBtn.parentNode !== backHomeSlot) {
      backHomeSlot.appendChild(backBtn);
    }
    headEl?.classList.remove('is-title-only');
  };

  const setTopBar = ({
    searchPlaceholder = '',
    debounceMs = 120,
    onSearch = null,
    actions = [],
  } = {}) => {
    clearTimeout(searchTimer);
    restoreBackButtonHome();
    clearEl(barSlot);
    const hasSearch = typeof onSearch === 'function' && Boolean(searchPlaceholder);
    const actionNodes = (Array.isArray(actions) ? actions : []).filter(Boolean);
    if (!hasSearch && !actionNodes.length) {
      onLayoutChange?.();
      return;
    }

    const searchBox = hasSearch
      ? (() => {
          searchInputEl = h('input', {
            type: 'search',
            className: 'kv-app-input kv-shell-search-input',
            placeholder: searchPlaceholder,
            'aria-label': searchPlaceholder,
          });
          searchInputEl.addEventListener('input', () => {
            clearTimeout(searchTimer);
            const val = searchInputEl.value;
            searchTimer = setTimeout(() => onSearch(val), debounceMs);
          });
          return h(
            'div',
            { className: 'kv-shell-search-box' },
            h('span', { className: 'kv-shell-search-icon', 'aria-hidden': 'true' }, iconSearch()),
            searchInputEl
          );
        })()
      : null;

    const actionsWrap = actionNodes.length
      ? h('div', { className: 'kv-shell-bar-actions' }, actionNodes)
      : null;

    const dockBackIntoBar = Boolean(backBtn && hasSearch);
    if (dockBackIntoBar) {
      headEl?.classList.add('is-title-only');
    }

    if (searchBox || actionsWrap) {
      barSlot.appendChild(
        h(
          'div',
          { className: `kv-shell-toolbar${dockBackIntoBar ? ' has-back-btn' : ''}` },
          searchBox,
          actionsWrap,
          dockBackIntoBar ? backBtn : null
        )
      );
    }
    onLayoutChange?.();
  };

  return {
    setTopBar,
    setHeaderExtra() {},
    setActiveTab() {},
    setTabs() {},
    destroy() {
      clearTimeout(searchTimer);
    },
  };
}

/**
 * Tạo đối tượng modal giả tương thích ngược cho các module tab cũ.
 * @param {(opts?: object) => void} onRequestClose
 * @param {(fn: Function) => void} onAddCleanup
 * @param {HTMLElement} rootEl
 * @param {((fn: Function|null) => void)|null} [onSetBeforeClose]
 * @returns {object}
 */
export function createPageModalBridge(onRequestClose, onAddCleanup, rootEl, onSetBeforeClose = null) {
  const handleClose = (arg) => {
    const opts = arg === true ? { immediate: true } : arg && typeof arg === 'object' ? arg : {};
    onRequestClose(opts);
  };
  return {
    overlay: rootEl,
    panel: rootEl,
    body: rootEl,
    locked: false,
    onCleanup: onAddCleanup,
    setBeforeClose(fn) {
      onSetBeforeClose?.(typeof fn === 'function' ? fn : null);
    },
    setCloseLabel() {},
    setHeaderExtra() {},
    setSize() {},
    setTitle() {},
    requestClose: handleClose,
    close: handleClose,
  };
}

/**
 * Tạo một tầng view toàn màn với tiêu đề căn giữa ở trên cùng (phía trên thanh tìm kiếm) và vùng loader độc lập.
 * @param {{ isSubView?: boolean, title?: string, showTitle?: boolean, hideHeader?: boolean, backLabel?: string, onBack?: () => void, onSyncLenis?: (entry: object) => void }} opts
 * @returns {object}
 */
export function buildViewLayer({
  isSubView = false,
  title = '',
  showTitle = true,
  hideHeader = false,
  backLabel = 'Quay về',
  onBack = null,
  onSyncLenis = null,
}) {
  const cleanups = [];
  const barSlot = h('div', { className: 'kv-shell-bar-slot' });
  const contentEl = h('div', { className: 'kv-shell-content kv-shell-stack' });
  const containerEl = h('div', { className: 'kv-shell-container' });

  let headEl = null;
  let backBtn = null;
  let backHomeSlot = null;
  if (isSubView && !hideHeader) {
    backBtn = createShellBackButton({ label: backLabel, onClick: () => onBack?.() });
    backHomeSlot = h('div', { className: 'kv-shell-subhead-right' }, backBtn);
    headEl = h(
      'div',
      { className: 'kv-shell-subhead' },
      h('div', { className: 'kv-shell-subhead-left', 'aria-hidden': 'true' }),
      title ? h('h2', { className: 'kv-shell-subtitle' }, title) : h('span'),
      backHomeSlot
    );
    containerEl.append(headEl, barSlot, contentEl);
  } else if (!isSubView && showTitle && title) {
    headEl = h(
      'header',
      { className: 'kv-shell-page-head is-centered' },
      h('h1', { className: 'kv-shell-page-title' }, title)
    );
    containerEl.append(headEl, barSlot, contentEl);
  } else {
    containerEl.append(barSlot, contentEl);
  }

  const scrollEl = h(
    'div',
    {
      className: `kv-shell-scroll${isSubView ? ' is-subview' : ''}`,
      'data-lenis-prevent': '',
    },
    containerEl
  );

  const loaderStageEl = h('div', { className: 'kv-shell-loader-stage', hidden: true });
  const layerEl = h(
    'div',
    { className: `kv-shell-layer${isSubView ? ' is-subview' : ' is-root'}` },
    loaderStageEl,
    scrollEl
  );

  const entry = {
    isSubView,
    layerEl,
    loaderStageEl,
    scrollEl,
    containerEl,
    headEl,
    barSlot,
    contentEl,
    wsAdapter: null,
    lenisCtrl: null,
    cleanups,
    savedScrollTop: 0,
    swipeCleanup: null,
    navId: null,
    beforeClose: null,
  };

  const syncLenisBounds = () => {
    requestAnimationFrame(() => {
      if (!layerEl.isConnected || layerEl.hidden || layerEl.classList.contains('is-obscured')) return;
      onSyncLenis?.(entry);
    });
  };

  const wsAdapter = createShellTopBarAdapter(barSlot, {
    backBtn,
    headEl,
    backHomeSlot,
    onLayoutChange: syncLenisBounds,
  });
  entry.wsAdapter = wsAdapter;
  cleanups.push(() => wsAdapter.destroy());

  window.addEventListener('resize', syncLenisBounds, { passive: true });
  cleanups.push(() => window.removeEventListener('resize', syncLenisBounds));

  return entry;
}

/**
 * Thu thập các khối hiển thị trên cùng (tiêu đề, thanh tìm kiếm, các thẻ nội dung) để chạy 1 lần từ trên xuống.
 * @param {object} entry
 * @returns {HTMLElement[]}
 */
export function collectRevealBlocks(entry) {
  const blocks = [];
  if (entry.headEl) blocks.push(entry.headEl);
  if (entry.barSlot && entry.barSlot.children.length > 0) blocks.push(entry.barSlot);

  // Nếu là khung Quản lý (.kv-mws) thì tách đúng các khối lá để tránh nháy backdrop-filter trên thẻ bọc
  const mwsRoot = entry.contentEl.querySelector(':scope > .kv-shell-manage-wrap > .kv-mws');
  if (mwsRoot) {
    const narrow = isNarrowShellViewport();
    const parts = narrow
      ? [mwsRoot.querySelector('.kv-mws-mobile-bar'), mwsRoot.querySelector('.kv-mws-stage')]
      : [
          mwsRoot.querySelector('.kv-mws-sidebar'),
          mwsRoot.querySelector('.kv-mws-top-row'),
          mwsRoot.querySelector('.kv-mws-stage'),
        ];
    for (const part of parts) {
      if (part instanceof HTMLElement && !part.hidden) blocks.push(part);
    }
    return blocks;
  }

  const inner = Array.from(entry.contentEl.children).filter(
    (el) => el instanceof HTMLElement && !el.hidden && !el.classList.contains('kv-sr-only')
  );
  blocks.push(...inner);
  return blocks;
}
