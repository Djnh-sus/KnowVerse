// src/ui/shell/full-page.js — Khung trang toàn màn nền sao bỏ chấm: ẩn nội dung hoàn toàn lúc load 12 chấm, tiêu đề lớn căn giữa trên cùng, rộng 900px (~0.8x).
import { h, clearEl, svgEl, iconSearch, iconClose } from '../dom.js';
import { attachScopedLenis } from '../modal.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import {
  isShellMotionReduced,
  createPageLoaderElement,
  revealTopToBottom,
} from './page-loader.js';

const NARROW_BREAKPOINT_PX = 900;
const MIN_LOAD_BEAT_MS = 170;
const SHELL_ROOT_NAV_ID = 'kv-shell-root';
const DOCK_PAGE_KEYS = new Set(['home', 'classes', 'manage', 'notifications', 'profile']);

let shellRootEl = null;
let stageHostEl = null;
let activePageId = null;
let activeDockKey = null;
let pageSessionSeq = 0;
let subNavSeq = 0;
let viewStack = [];
let depthListener = null;
let closeListener = null;
let savedHostWindowScrollY = null;
let isPoppingSubView = false;

/**
 * Kiểm tra viewport hiện tại có thuộc giao diện hẹp (<= 900px) hay không.
 * @returns {boolean}
 */
export function isNarrowShellViewport() {
  return typeof window !== 'undefined' && window.innerWidth <= NARROW_BREAKPOINT_PX;
}

/**
 * Chờ ngắn (ms) cho nhịp loader ổn định, tránh chớp màn hình.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function waitMs(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Tạo icon mũi tên quay lại đồng bộ với nút mở môn (.lite-back).
 * @returns {SVGSVGElement}
 */
export function iconShellBackChevron() {
  return svgEl('0 0 24 24', [{ d: 'M15 18l-6-6 6-6' }], { strokeWidth: 2 });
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
 * Khởi tạo DOM gốc #kvShellPage (nền sao bỏ chấm, không hộp đặc ngoài) nếu chưa tồn tại.
 * @returns {HTMLElement}
 */
function ensureShellRoot() {
  if (shellRootEl && shellRootEl.isConnected) return shellRootEl;

  stageHostEl = h('div', { className: 'kv-shell-stage-host' });
  shellRootEl = h(
    'section',
    {
      id: 'kvShellPage',
      className: 'kv-shell-page',
      role: 'region',
      'aria-label': 'Trang chức năng',
      hidden: true,
    },
    h('div', { className: 'kv-shell-starfield', 'aria-hidden': 'true' }),
    stageHostEl
  );
  document.body.appendChild(shellRootEl);
  return shellRootEl;
}

/**
 * Dọn sạch toàn bộ cleanup và Lenis của một tầng view khi đóng.
 * @param {object} entry
 * @param {{ keepRootNav?: boolean, skipHistory?: boolean }} [opts]
 */
function destroyViewEntry(entry, { keepRootNav = false, skipHistory = false } = {}) {
  if (!entry) return;
  if (entry.navId && !(keepRootNav && entry.navId === SHELL_ROOT_NAV_ID)) {
    const navId = entry.navId;
    entry.navId = null;
    removeNavLayer(navId, { skipHistory });
  }
  entry.swipeCleanup?.();
  entry.lenisCtrl?.destroy?.();
  for (const fn of entry.cleanups) {
    try {
      fn();
    } catch {
      // Bỏ qua lỗi dọn dẹp phụ
    }
  }
  entry.cleanups.length = 0;
  entry.layerEl?.remove();
}

/**
 * Thông báo thay đổi độ sâu tầng trang con (để tự ẩn/hiện thanh công cụ nổi).
 */
function emitDepthChange() {
  if (typeof depthListener === 'function') {
    const hideDock = Boolean(activePageId) && !DOCK_PAGE_KEYS.has(activeDockKey);
    depthListener({ depth: viewStack.length, pageId: activePageId, dockKey: activeDockKey, hideDock });
  }
}

/**
 * Gán đồng bộ vị trí cuộn cho cả DOM gốc lẫn Lenis cục bộ để tránh nháy ở đầu trang.
 * @param {object} entry
 * @param {number} targetTop
 */
function applyEntryScrollSync(entry, targetTop) {
  if (!entry?.scrollEl) return;
  const y = Math.max(0, Number(targetTop) || 0);
  const lenis = entry.lenisCtrl?.instance;
  if (lenis) {
    lenis.dimensions?.resize?.();
    const prevY = entry.scrollEl.scrollTop || 0;
    lenis.scrollTo?.(y, { immediate: true, force: true });
    if (Math.abs((entry.scrollEl.scrollTop || 0) - y) > 1) {
      entry.scrollEl.scrollTop = y;
    }
    if (Math.abs((entry.scrollEl.scrollTop || 0) - prevY) > 1) {
      lenis.preventNextNativeScrollEvent?.();
    }
    lenis.reset?.();
    return;
  }
  entry.scrollEl.scrollTop = y;
}

/**
 * Kiểm tra tầng view có chứa khung Quản lý (.kv-mws / .kv-shell-manage-wrap) đã tự quản lý cuộn riêng hay không.
 * @param {object} entry
 * @returns {boolean}
 */
function hasOwnScrollWorkspace(entry) {
  return Boolean(entry?.contentEl?.querySelector('.kv-mws, :scope > .kv-shell-manage-wrap'));
}

/**
 * Gắn hoặc đồng bộ Lenis cho tầng view, tránh tạo Lenis bọc ngoài thừa khi trang con là .kv-mws.
 * @param {object} entry
 */
function syncEntryLenis(entry) {
  if (!entry || !entry.layerEl?.isConnected) return;
  if (hasOwnScrollWorkspace(entry)) {
    if (entry.lenisCtrl) {
      entry.lenisCtrl.destroy();
      entry.lenisCtrl = null;
    }
    return;
  }
  if (!entry.lenisCtrl) {
    entry.lenisCtrl = attachScopedLenis(entry.scrollEl, entry.containerEl);
  }
  if (entry.layerEl.hidden || entry.layerEl.classList.contains('is-obscured')) return;
  const lenis = entry.lenisCtrl?.instance;
  if (!lenis) return;
  if (lenis.isScrolling === 'smooth') {
    lenis.dimensions?.resize?.();
  } else {
    lenis.resize?.();
  }
}

/**
 * Khôi phục vị trí cuộn của một tầng view đồng bộ ngay khi quay lại.
 * @param {object} entry
 * @returns {number}
 */
function restoreEntryScroll(entry) {
  if (!entry?.scrollEl) return 0;
  entry.lenisCtrl?.resume?.();
  const targetTop = Math.max(0, Number(entry.savedScrollTop) || 0);
  applyEntryScrollSync(entry, targetTop);
  const lenis = entry.lenisCtrl?.instance;
  if (lenis) {
    lenis.start?.();
    if (Math.abs((lenis.targetScroll ?? 0) - (entry.scrollEl.scrollTop || 0)) > 1) {
      lenis.reset?.();
    }
  }
  return targetTop;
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
 * @returns {object}
 */
function createPageModalBridge(onRequestClose, onAddCleanup, rootEl, onSetBeforeClose = null) {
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
 * @param {{ isSubView: boolean, title?: string, showTitle?: boolean, backLabel?: string, onBack?: () => void }} opts
 * @returns {object}
 */
function buildViewLayer({
  isSubView = false,
  title = '',
  showTitle = true,
  hideHeader = false,
  backLabel = 'Quay về',
  onBack = null,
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
      syncEntryLenis(entry);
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
function collectRevealBlocks(entry) {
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

/**
 * Làm mờ lớp cũ trước khi chuyển sang trạng thái load.
 * @param {HTMLElement|null} el
 * @returns {Promise<void>}
 */
function blurDimOutLayer(el) {
  if (!el || !window.gsap || isShellMotionReduced()) return Promise.resolve();
  window.gsap.killTweensOf(el);
  return new Promise((resolve) => {
    window.gsap.to(el, {
      opacity: 0,
      filter: 'blur(5px)',
      duration: 0.13,
      ease: 'power2.out',
      onComplete: () => {
        el.style.filter = '';
        resolve();
      },
    });
  });
}

/**
 * Hoàn tất mở nội dung và chạy hiệu ứng hiện từ trên xuống gọn mượt.
 * @param {object} entry
 */
function finalizeRevealEntry(entry) {
  entry.loaderStageEl.hidden = true;
  clearEl(entry.loaderStageEl);
  syncEntryLenis(entry);
  if ((entry.scrollEl.scrollTop || 0) > 1) {
    applyEntryScrollSync(entry, 0);
  }
  entry.scrollEl.classList.remove('is-loading-hidden');
  entry.lenisCtrl?.instance?.dimensions?.resize?.();

  // Chỉ reset đúng các khối top-level sắp reveal (tránh đụng transform của thumb thanh trượt bên trong)
  const revealBlocks = collectRevealBlocks(entry);
  if (window.gsap && revealBlocks.length) {
    window.gsap.killTweensOf(revealBlocks);
    window.gsap.set(revealBlocks, { clearProps: 'transform,opacity,visibility' });
  }
  revealTopToBottom(entry.containerEl, { targets: revealBlocks });
}

/**
 * Chạy chu trình load chuẩn cô lập hoàn toàn:
 * - Nếu skipLoader = true hoặc renderTask() hoàn thành đồng bộ (không trả Promise): bỏ qua loader 12 chấm và MIN_LOAD_BEAT_MS, chỉ hiện chuyển cảnh mượt 0ms.
 * - Nếu bất đồng bộ (cold load): ẩn nội dung -> hiện loader 12 chấm -> chờ tải xong -> tắt loader -> hiện từ trên xuống 1 lần duy nhất.
 * @param {object} entry
 * @param {() => Promise<void>|void} renderTask
 * @param {{ loadLabel?: string, isStillValid: () => boolean, skipLoader?: boolean }} opts
 */
async function executeIsolatedLoad(entry, renderTask, { loadLabel = 'Đang tải...', isStillValid, skipLoader = false }) {
  const reduced = isShellMotionReduced();
  const minHold = reduced ? 0 : MIN_LOAD_BEAT_MS;

  entry.scrollEl.classList.add('is-loading-hidden');
  clearEl(entry.loaderStageEl);
  entry.loaderStageEl.hidden = true;

  let renderResult;
  const startedAt = Date.now();
  try {
    renderResult = renderTask();
  } catch (err) {
    if (!isStillValid()) return;
    entry.loaderStageEl.hidden = true;
    clearEl(entry.loaderStageEl);
    entry.scrollEl.classList.remove('is-loading-hidden');
    throw err;
  }

  const isThenable = Boolean(renderResult && typeof renderResult.then === 'function');
  if (skipLoader || !isThenable) {
    if (isThenable) {
      try {
        await renderResult;
      } catch (err) {
        if (!isStillValid()) return;
        entry.scrollEl.classList.remove('is-loading-hidden');
        throw err;
      }
    }
    if (!isStillValid()) return;
    finalizeRevealEntry(entry);
    return;
  }

  const loaderEl = createPageLoaderElement({ label: loadLabel, fullscreen: true });
  entry.loaderStageEl.appendChild(loaderEl);
  entry.loaderStageEl.hidden = false;

  try {
    await renderResult;
  } catch (err) {
    if (!isStillValid()) return;
    entry.loaderStageEl.hidden = true;
    clearEl(entry.loaderStageEl);
    entry.scrollEl.classList.remove('is-loading-hidden');
    throw err;
  }

  if (!isStillValid()) return;
  const elapsed = Date.now() - startedAt;
  if (minHold > elapsed) {
    await waitMs(minHold - elapsed);
  }
  if (!isStillValid()) return;

  // Tắt loader mượt rồi mới mở nội dung thật -> không bao giờ lộ tiêu đề hay ô tìm kiếm trước khi load xong
  if (window.gsap && !reduced) {
    await new Promise((resolve) => {
      window.gsap.to(loaderEl, {
        autoAlpha: 0,
        scale: 0.9,
        duration: 0.13,
        ease: 'power2.out',
        onComplete: resolve,
      });
    });
  }
  if (!isStillValid()) return;

  finalizeRevealEntry(entry);
}

/**
 * Đẩy một trang con mới vào trong trang hiện tại:
 * dùng thống nhất trên mọi cỡ màn hình: mờ lớp cũ -> (loader 12 chấm nếu cold) -> hiện từ trên xuống + nút Quay về.
 * @param {{ title?: string, hideHeader?: boolean, backLabel?: string, loadLabel?: string, skipLoader?: boolean, render: (ctx: object) => Promise<void>|void }} opts
 */
export async function pushShellSubView({
  title = '',
  hideHeader = false,
  backLabel = 'Quay về',
  loadLabel = 'Đang tải...',
  skipLoader = false,
  render,
}) {
  if (!activePageId || !stageHostEl || typeof render !== 'function') return;

  const mySeq = pageSessionSeq;
  const parentEntry = viewStack[viewStack.length - 1] || null;
  if (parentEntry) {
    parentEntry.savedScrollTop = Math.max(0, parentEntry.scrollEl.scrollTop || 0);
    parentEntry.lenisCtrl?.pause?.();
    parentEntry.layerEl.style.pointerEvents = 'none';
  }

  const nextEntry = buildViewLayer({
    isSubView: true,
    title,
    hideHeader,
    backLabel,
    onBack: () => {
      if (nextEntry.beforeClose?.() === false) return;
      popShellSubView();
    },
  });
  const setBeforeClose = (fn) => {
    nextEntry.beforeClose = typeof fn === 'function' ? fn : null;
  };
  nextEntry.navId = `kv-shell-sub-${++subNavSeq}`;

  const reduced = isShellMotionReduced();

  const ctx = {
    host: nextEntry.contentEl,
    scrollEl: nextEntry.scrollEl,
    containerEl: nextEntry.containerEl,
    barSlot: nextEntry.barSlot,
    ws: nextEntry.wsAdapter,
    modal: createPageModalBridge(
      () => popShellSubView(),
      (fn) => typeof fn === 'function' && nextEntry.cleanups.push(fn),
      nextEntry.layerEl,
      setBeforeClose
    ),
    setBeforeClose,
    onCleanup: (fn) => typeof fn === 'function' && nextEntry.cleanups.push(fn),
    pushSubView: pushShellSubView,
    popSubView: popShellSubView,
    closePage: closeShellPage,
  };

  viewStack.push(nextEntry);
  pushNavLayer({
    id: nextEntry.navId,
    priority: NAV_PRIORITIES.SUBVIEW,
    trackHistory: true,
    isOpen: () => viewStack.includes(nextEntry),
    onBack: () => {
      if (nextEntry.beforeClose?.() === false) return false;
      popShellSubView();
      return true;
    },
  });
  emitDepthChange();

  if (parentEntry) {
    if (!reduced) await blurDimOutLayer(parentEntry.layerEl);
    if (mySeq !== pageSessionSeq || !viewStack.includes(nextEntry)) {
      parentEntry.layerEl.style.pointerEvents = '';
      parentEntry.layerEl.style.filter = '';
      if (!parentEntry.layerEl.classList.contains('is-obscured')) {
        parentEntry.lenisCtrl?.resume?.();
      }
      return;
    }
    parentEntry.layerEl.classList.add('is-obscured');
    if ('inert' in parentEntry.layerEl) parentEntry.layerEl.inert = true;
    parentEntry.layerEl.style.opacity = '';
    parentEntry.layerEl.style.pointerEvents = '';
  }

  stageHostEl.appendChild(nextEntry.layerEl);

  await executeIsolatedLoad(nextEntry, () => render(ctx), {
    loadLabel,
    skipLoader,
    isStillValid: () => mySeq === pageSessionSeq && viewStack.includes(nextEntry),
  });
}

/**
 * Quay lại tầng trang cha trước đó và khôi phục đúng vị trí cuộn cũ (thống nhất hiệu ứng mờ -> hiện trên mọi cỡ màn).
 */
export async function popShellSubView() {
  if (viewStack.length <= 1 || isPoppingSubView) return;

  isPoppingSubView = true;
  const mySeq = pageSessionSeq;
  try {
    const popped = viewStack.pop();
    const parentEntry = viewStack[viewStack.length - 1];
    const reduced = isShellMotionReduced();

    if (popped?.navId) {
      const navId = popped.navId;
      popped.navId = null;
      removeNavLayer(navId);
    }
    popped?.lenisCtrl?.pause?.();
    if (popped?.layerEl) popped.layerEl.style.pointerEvents = 'none';

    if (!reduced) {
      await blurDimOutLayer(popped.layerEl);
    }
    destroyViewEntry(popped);
    if (mySeq !== pageSessionSeq || !parentEntry?.layerEl?.isConnected) return;

    parentEntry.layerEl.style.opacity = '0';
    parentEntry.layerEl.style.transform = '';
    parentEntry.layerEl.style.filter = '';
    parentEntry.layerEl.style.pointerEvents = '';
    parentEntry.layerEl.hidden = false;
    parentEntry.layerEl.classList.remove('is-obscured');
    if ('inert' in parentEntry.layerEl) parentEntry.layerEl.inert = false;
    const restoredTop = restoreEntryScroll(parentEntry);
    emitDepthChange();
    if (restoredTop > 0 && window.gsap) {
      window.gsap.killTweensOf(parentEntry.layerEl);
      window.gsap.fromTo(
        parentEntry.layerEl,
        { opacity: 0 },
        {
          opacity: 1,
          duration: reduced ? 0.11 : 0.2,
          ease: 'power2.out',
          clearProps: 'opacity',
        }
      );
    } else {
      parentEntry.layerEl.style.opacity = '';
      revealTopToBottom(parentEntry.containerEl, { targets: collectRevealBlocks(parentEntry) });
    }
  } finally {
    isPoppingSubView = false;
  }
}

/**
 * Mở một trang chức năng chính toàn màn hình (Bài tập, Quản lý, Thông báo, Cá nhân):
 * nếu đã có cache/render đồng bộ thì mở tức thì không hiện loader 12 chấm, ngược lại hiện loader 12 chấm rồi reveal từ trên xuống.
 * @param {{ id: string, dockKey?: string, title?: string, showTitle?: boolean, loadLabel?: string, skipLoader?: boolean, render: (ctx: object) => Promise<void>|void }} opts
 */
export async function openShellPage({
  id,
  dockKey = id,
  title = 'Trang chức năng',
  showTitle = true,
  loadLabel = 'Đang tải...',
  skipLoader = false,
  render,
}) {
  if (!id || typeof render !== 'function') return;

  const root = ensureShellRoot();
  const mySeq = ++pageSessionSeq;
  if (window.gsap) window.gsap.killTweensOf(root);
  const wasOpen = Boolean(activePageId);
  const wasClosing = !wasOpen && document.body.classList.contains('kv-shell-open') && !root.hidden;
  if (!wasClosing) root.style.opacity = '';

  if (wasOpen && !isShellMotionReduced() && viewStack.length > 0) {
    const prevTop = viewStack[viewStack.length - 1];
    prevTop.lenisCtrl?.pause?.();
    if (prevTop.layerEl) prevTop.layerEl.style.pointerEvents = 'none';
    await blurDimOutLayer(prevTop.layerEl);
    if (mySeq !== pageSessionSeq) return;
  }
  while (viewStack.length > 0) {
    destroyViewEntry(viewStack.pop(), { keepRootNav: wasOpen });
  }

  if (!wasOpen && !wasClosing && document.body.classList.contains('lite')) {
    savedHostWindowScrollY = Math.max(0, window.scrollY || 0);
    window.LiteMotionFX?.stopPageLenis?.();
  }

  activePageId = id;
  activeDockKey = dockKey;
  root.setAttribute('aria-label', title);
  root.dataset.pageId = id;
  root.dataset.hideDock = DOCK_PAGE_KEYS.has(dockKey) ? '0' : '1';
  root.hidden = false;
  document.body.classList.add('kv-shell-open');
  window.KnowVerse3D?.setOverlayOpen?.(true);

  if (id === 'profile') {
    const accountMenu = document.getElementById('menu');
    if (accountMenu && !accountMenu.hidden) {
      if (window.gsap) window.gsap.killTweensOf(accountMenu);
      accountMenu._closing = false;
      accountMenu.hidden = true;
      accountMenu.style.pointerEvents = '';
      document.getElementById('avatar')?.setAttribute('aria-expanded', 'false');
      removeNavLayer('kv-portal-menu');
    }
  }

  if (!wasOpen && window.gsap && !isShellMotionReduced()) {
    if (wasClosing) {
      window.gsap.to(root, { opacity: 1, duration: 0.16, ease: 'power2.out', clearProps: 'opacity' });
    } else {
      window.gsap.fromTo(
        root,
        { opacity: 0 },
        { opacity: 1, duration: 0.18, ease: 'power2.out', clearProps: 'opacity' }
      );
    }
  } else if (wasClosing) {
    root.style.opacity = '';
  }

  const rootEntry = buildViewLayer({ isSubView: false, title, showTitle });
  const setBeforeClose = (fn) => {
    rootEntry.beforeClose = typeof fn === 'function' ? fn : null;
  };
  rootEntry.navId = SHELL_ROOT_NAV_ID;
  viewStack.push(rootEntry);
  stageHostEl.appendChild(rootEntry.layerEl);
  pushNavLayer({
    id: SHELL_ROOT_NAV_ID,
    priority: NAV_PRIORITIES.PAGE,
    trackHistory: true,
    isOpen: () => activePageId === id && viewStack.length >= 1,
    onBack: () => {
      if (rootEntry.beforeClose?.() === false) return false;
      closeShellPage();
      return true;
    },
  });
  emitDepthChange();

  const ctx = {
    host: rootEntry.contentEl,
    scrollEl: rootEntry.scrollEl,
    containerEl: rootEntry.containerEl,
    barSlot: rootEntry.barSlot,
    ws: rootEntry.wsAdapter,
    modal: createPageModalBridge(
      (opts) => closeShellPage(opts),
      (fn) => typeof fn === 'function' && rootEntry.cleanups.push(fn),
      rootEntry.layerEl,
      setBeforeClose
    ),
    setBeforeClose,
    onCleanup: (fn) => typeof fn === 'function' && rootEntry.cleanups.push(fn),
    pushSubView: pushShellSubView,
    popSubView: popShellSubView,
    closePage: closeShellPage,
  };

  await executeIsolatedLoad(rootEntry, () => render(ctx), {
    loadLabel,
    skipLoader,
    isStillValid: () => mySeq === pageSessionSeq && activePageId === id,
  });
}

/**
 * Đóng trang chức năng toàn màn hình và quay lại Trang chủ (3D hoặc Nhẹ).
 * @param {{ immediate?: boolean, silent?: boolean }} [opts]
 */
export function closeShellPage({ immediate = false, silent = false } = {}) {
  if (!activePageId || !shellRootEl) return;

  const closingPageId = activePageId;
  const closeSeq = ++pageSessionSeq;
  activePageId = null;
  activeDockKey = null;

  for (let i = viewStack.length - 1; i >= 0; i -= 1) {
    const entry = viewStack[i];
    if (entry?.navId) {
      const navId = entry.navId;
      entry.navId = null;
      removeNavLayer(navId);
    }
  }
  removeNavLayer(SHELL_ROOT_NAV_ID);

  const canRestoreLiteHost = () =>
    document.body.classList.contains('lite') &&
    !document.body.classList.contains('kv-modal-open') &&
    !document.body.classList.contains('scroll-locked');

  const syncHostWindowScroll = () => {
    const restoreY = typeof savedHostWindowScrollY === 'number' ? savedHostWindowScrollY : null;
    if (restoreY === null || !canRestoreLiteHost()) return;
    if (Math.abs((window.scrollY || 0) - restoreY) > 1) {
      if (window.LiteMotionFX?.scrollPageInstant) {
        window.LiteMotionFX.scrollPageInstant(restoreY);
      } else {
        window.scrollTo({ top: restoreY, left: 0, behavior: 'instant' });
      }
    }
  };

  const finalize = () => {
    if (closeSeq !== pageSessionSeq) return;
    while (viewStack.length > 0) {
      destroyViewEntry(viewStack.pop());
    }
    if (shellRootEl) {
      shellRootEl.hidden = true;
      delete shellRootEl.dataset.pageId;
      delete shellRootEl.dataset.hideDock;
    }
    document.body.classList.remove('kv-shell-open');
    if (canRestoreLiteHost()) {
      syncHostWindowScroll();
      savedHostWindowScrollY = null;
      window.LiteMotionFX?.startPageLenis?.();
    } else {
      savedHostWindowScrollY = null;
    }
    if (!document.body.classList.contains('kv-modal-open')) {
      window.KnowVerse3D?.setOverlayOpen?.(false);
    }
    emitDepthChange();
    if (!silent && typeof closeListener === 'function') {
      closeListener({ pageId: closingPageId });
    }
  };

  if (immediate || !window.gsap || isShellMotionReduced()) {
    finalize();
    return;
  }

  // Khôi phục sẵn vị trí cuộn nền khi #kvShellPage vẫn còn đục 100% để không giật ở cuối nhịp mờ
  syncHostWindowScroll();
  window.gsap.killTweensOf(shellRootEl);
  window.gsap.to(shellRootEl, {
    opacity: 0,
    duration: 0.16,
    ease: 'power2.out',
    onComplete: () => {
      shellRootEl.style.opacity = '';
      finalize();
    },
  });
}

/**
 * Trả về mã trang toàn màn đang mở (hoặc null nếu đang ở Trang chủ).
 * @returns {string|null}
 */
export function getActiveShellPageId() {
  return activePageId;
}

/**
 * Trả về độ sâu ngăn xếp trang con hiện tại (0 = Trang chủ, 1 = trang chính, >= 2 = trang con).
 * @returns {number}
 */
export function getShellViewDepth() {
  return viewStack.length;
}

/**
 * Đăng ký callback đồng bộ trạng thái độ sâu và đóng trang với thanh công cụ nổi.
 * @param {{ onDepthChange?: Function, onClose?: Function }} hooks
 */
export function setShellLifecycleHooks({ onDepthChange = null, onClose = null } = {}) {
  depthListener = onDepthChange;
  closeListener = onClose;
}

export { createPageLoaderElement, revealTopToBottom };
