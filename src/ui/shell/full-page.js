// src/ui/shell/full-page.js — Khung trang toàn màn nền sao bỏ chấm: ẩn nội dung hoàn toàn lúc load 12 chấm, tiêu đề lớn căn giữa trên cùng, rộng 900px (~0.8x).
import { h, clearEl, svgEl, iconSearch } from '../dom.js';
import { attachScopedLenis } from '../modal.js';
import {
  isShellMotionReduced,
  createPageLoaderElement,
  revealTopToBottom,
} from './page-loader.js';

const NARROW_BREAKPOINT_PX = 900;
const MIN_LOAD_BEAT_MS = 170;

let shellRootEl = null;
let stageHostEl = null;
let activePageId = null;
let activeDockKey = null;
let pageSessionSeq = 0;
let viewStack = [];
let depthListener = null;
let closeListener = null;
let keyListenerBound = false;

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
 * Tạo nút "Quay về" dạng viên thuốc giống hệt lúc mở môn học.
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
      onClick,
    },
    h('span', { className: 'kv-shell-back-icon', 'aria-hidden': 'true' }, iconShellBackChevron()),
    h('span', null, label)
  );
}

/**
 * Kiểm tra có hộp thoại hoặc menu nào đang nằm phía trên vỏ trang toàn màn hay không.
 * @returns {boolean}
 */
function hasHigherOverlayOpen() {
  if (document.querySelector('.kv-app-overlay:not([hidden])')) return true;
  if (document.querySelector('.kv-portal-overlay:not([hidden]):not(.is-closing)')) return true;
  const menu = document.getElementById('menu');
  if (menu && !menu.hidden) return true;
  return false;
}

/**
 * Gắn sự kiện phím Escape để quay lại mục cha khi đang ở trang con.
 */
function ensureEscapeListener() {
  if (keyListenerBound) return;
  keyListenerBound = true;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !activePageId) return;
    if (hasHigherOverlayOpen()) return;
    if (viewStack.length > 1) {
      e.preventDefault();
      e.stopImmediatePropagation();
      popShellSubView();
    }
  });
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
  ensureEscapeListener();
  return shellRootEl;
}

/**
 * Dọn sạch toàn bộ cleanup và Lenis của một tầng view khi đóng.
 * @param {object} entry
 */
function destroyViewEntry(entry) {
  if (!entry) return;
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
    depthListener({ depth: viewStack.length, pageId: activePageId, dockKey: activeDockKey });
  }
}

/**
 * Gán đồng bộ vị trí cuộn cho cả DOM gốc lẫn Lenis cục bộ để tránh nháy ở đầu trang.
 * @param {object} entry
 * @param {number} targetTop
 */
function applyEntryScrollSync(entry, targetTop) {
  if (!entry?.scrollEl) return;
  entry.scrollEl.scrollTop = targetTop;
  const lenis = entry.lenisCtrl?.instance;
  if (lenis) {
    lenis.resize?.();
    lenis.scrollTo?.(targetTop, { immediate: true, force: true });
  }
}

/**
 * Khôi phục vị trí cuộn của một tầng view đồng bộ ngay khi quay lại.
 * @param {object} entry
 * @returns {number}
 */
function restoreEntryScroll(entry) {
  if (!entry?.scrollEl) return 0;
  const targetTop = Math.max(0, Number(entry.savedScrollTop) || 0);
  applyEntryScrollSync(entry, targetTop);
  entry.lenisCtrl?.instance?.start?.();
  requestAnimationFrame(() => {
    if (!entry.scrollEl?.isConnected || entry.layerEl?.hidden) return;
    if (Math.abs(entry.scrollEl.scrollTop - targetTop) > 1) {
      applyEntryScrollSync(entry, targetTop);
    }
  });
  return targetTop;
}

/**
 * Tạo bộ điều hợp thanh tìm kiếm/hành động chuẩn (tương thích ws.setTopBar của các tab Cá nhân cũ).
 * @param {HTMLElement} barSlot
 * @returns {{ setTopBar: Function, destroy: Function }}
 */
export function createShellTopBarAdapter(barSlot) {
  let searchTimer = null;
  let searchInputEl = null;

  const setTopBar = ({
    searchPlaceholder = '',
    debounceMs = 120,
    onSearch = null,
    actions = [],
  } = {}) => {
    clearTimeout(searchTimer);
    clearEl(barSlot);
    const hasSearch = typeof onSearch === 'function' && Boolean(searchPlaceholder);
    const actionNodes = (Array.isArray(actions) ? actions : []).filter(Boolean);
    if (!hasSearch && !actionNodes.length) return;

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

    if (searchBox || actionsWrap) {
      barSlot.appendChild(h('div', { className: 'kv-shell-toolbar' }, searchBox, actionsWrap));
    }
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
function createPageModalBridge(onRequestClose, onAddCleanup, rootEl) {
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
    setBeforeClose() {},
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
  if (isSubView && !hideHeader) {
    const backBtn = createShellBackButton({ label: backLabel, onClick: () => onBack?.() });
    headEl = h(
      'div',
      { className: 'kv-shell-subhead' },
      h('div', { className: 'kv-shell-subhead-left' }, backBtn),
      title ? h('h2', { className: 'kv-shell-subtitle' }, title) : h('span'),
      h('div', { className: 'kv-shell-subhead-right', 'aria-hidden': 'true' })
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

  const wsAdapter = createShellTopBarAdapter(barSlot);
  cleanups.push(() => wsAdapter.destroy());

  const lenisCtrl = attachScopedLenis(scrollEl, containerEl);

  return {
    isSubView,
    layerEl,
    loaderStageEl,
    scrollEl,
    containerEl,
    headEl,
    barSlot,
    contentEl,
    wsAdapter,
    lenisCtrl,
    cleanups,
    savedScrollTop: 0,
    swipeCleanup: null,
  };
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
 * Chạy chu trình load chuẩn cô lập hoàn toàn:
 * ẩn sạch toàn bộ nội dung -> hiện mỗi loader 12 chấm -> chờ tải xong -> tắt loader -> hiện từ trên xuống 1 lần duy nhất.
 * @param {object} entry
 * @param {() => Promise<void>|void} renderTask
 * @param {{ loadLabel?: string, isStillValid: () => boolean }} opts
 */
async function executeIsolatedLoad(entry, renderTask, { loadLabel = 'Đang tải...', isStillValid }) {
  const reduced = isShellMotionReduced();
  const minHold = reduced ? 0 : MIN_LOAD_BEAT_MS;

  entry.scrollEl.classList.add('is-loading-hidden');
  clearEl(entry.loaderStageEl);
  const loaderEl = createPageLoaderElement({ label: loadLabel, fullscreen: true });
  entry.loaderStageEl.appendChild(loaderEl);
  entry.loaderStageEl.hidden = false;

  const startedAt = Date.now();
  try {
    await renderTask();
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

  entry.loaderStageEl.hidden = true;
  clearEl(entry.loaderStageEl);
  entry.scrollEl.classList.remove('is-loading-hidden');

  // Chỉ reset đúng các khối top-level sắp reveal (tránh đụng transform của thumb thanh trượt bên trong)
  const revealBlocks = collectRevealBlocks(entry);
  if (window.gsap && revealBlocks.length) {
    window.gsap.killTweensOf(revealBlocks);
    window.gsap.set(revealBlocks, { clearProps: 'transform,opacity,visibility' });
  }
  revealTopToBottom(entry.containerEl, { targets: revealBlocks });
}

/**
 * Đẩy một trang con mới vào trong trang hiện tại:
 * dùng thống nhất trên mọi cỡ màn hình: mờ lớp cũ -> loader 12 chấm -> load xong hiện từ trên xuống + nút Quay về.
 * @param {{ title?: string, backLabel?: string, loadLabel?: string, render: (ctx: object) => Promise<void>|void }} opts
 */
export async function pushShellSubView({
  title = '',
  hideHeader = false,
  backLabel = 'Quay về',
  loadLabel = 'Đang tải...',
  render,
}) {
  if (!activePageId || !stageHostEl || typeof render !== 'function') return;

  const mySeq = pageSessionSeq;
  const parentEntry = viewStack[viewStack.length - 1] || null;
  if (parentEntry) {
    parentEntry.savedScrollTop = parentEntry.scrollEl.scrollTop;
  }

  const nextEntry = buildViewLayer({
    isSubView: true,
    title,
    hideHeader,
    backLabel,
    onBack: () => popShellSubView(),
  });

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
      nextEntry.layerEl
    ),
    onCleanup: (fn) => typeof fn === 'function' && nextEntry.cleanups.push(fn),
    pushSubView: pushShellSubView,
    popSubView: popShellSubView,
    closePage: closeShellPage,
  };

  viewStack.push(nextEntry);
  emitDepthChange();

  if (parentEntry) {
    if (!reduced) await blurDimOutLayer(parentEntry.layerEl);
    if (mySeq !== pageSessionSeq) return;
    parentEntry.savedScrollTop = parentEntry.scrollEl.scrollTop;
    parentEntry.lenisCtrl?.instance?.stop?.();
    parentEntry.layerEl.hidden = true;
    parentEntry.layerEl.style.opacity = '';
  }

  stageHostEl.appendChild(nextEntry.layerEl);

  await executeIsolatedLoad(nextEntry, () => render(ctx), {
    loadLabel,
    isStillValid: () => mySeq === pageSessionSeq && viewStack.includes(nextEntry),
  });
}

/**
 * Quay lại tầng trang cha trước đó và khôi phục đúng vị trí cuộn cũ (thống nhất hiệu ứng mờ -> hiện trên mọi cỡ màn).
 */
export async function popShellSubView() {
  if (viewStack.length <= 1) return;

  const popped = viewStack.pop();
  const parentEntry = viewStack[viewStack.length - 1];
  const reduced = isShellMotionReduced();

  emitDepthChange();

  if (!reduced) {
    await blurDimOutLayer(popped.layerEl);
  }
  destroyViewEntry(popped);

  parentEntry.layerEl.hidden = false;
  parentEntry.layerEl.style.opacity = '';
  parentEntry.layerEl.style.transform = '';
  const restoredTop = restoreEntryScroll(parentEntry);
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
    revealTopToBottom(parentEntry.containerEl, { targets: collectRevealBlocks(parentEntry) });
  }
}

/**
 * Mở một trang chức năng chính toàn màn hình (Bài tập, Quản lý, Thông báo, Cá nhân):
 * luôn ẩn nội dung cũ -> xoay loader 12 chấm -> tải xong mới hiện từ trên xuống.
 * @param {{ id: string, dockKey?: string, title?: string, showTitle?: boolean, loadLabel?: string, render: (ctx: object) => Promise<void>|void }} opts
 */
export async function openShellPage({
  id,
  dockKey = id,
  title = 'Trang chức năng',
  showTitle = true,
  loadLabel = 'Đang tải...',
  render,
}) {
  if (!id || typeof render !== 'function') return;

  const root = ensureShellRoot();
  const mySeq = ++pageSessionSeq;
  if (window.gsap) window.gsap.killTweensOf(root);
  root.style.opacity = '';
  const wasOpen = Boolean(activePageId);

  if (wasOpen && !isShellMotionReduced() && viewStack.length > 0) {
    const prevTop = viewStack[viewStack.length - 1];
    await blurDimOutLayer(prevTop.layerEl);
    if (mySeq !== pageSessionSeq) return;
  }
  while (viewStack.length > 0) {
    destroyViewEntry(viewStack.pop());
  }

  activePageId = id;
  activeDockKey = dockKey;
  root.setAttribute('aria-label', title);
  root.dataset.pageId = id;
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
    }
  }

  if (!wasOpen && window.gsap && !isShellMotionReduced()) {
    window.gsap.fromTo(
      root,
      { opacity: 0 },
      { opacity: 1, duration: 0.18, ease: 'power2.out', clearProps: 'opacity' }
    );
  }

  const rootEntry = buildViewLayer({ isSubView: false, title, showTitle });
  viewStack.push(rootEntry);
  stageHostEl.appendChild(rootEntry.layerEl);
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
      rootEntry.layerEl
    ),
    onCleanup: (fn) => typeof fn === 'function' && rootEntry.cleanups.push(fn),
    pushSubView: pushShellSubView,
    popSubView: popShellSubView,
    closePage: closeShellPage,
  };

  await executeIsolatedLoad(rootEntry, () => render(ctx), {
    loadLabel,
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

  const finalize = () => {
    if (closeSeq !== pageSessionSeq) return;
    while (viewStack.length > 0) {
      destroyViewEntry(viewStack.pop());
    }
    if (shellRootEl) {
      shellRootEl.hidden = true;
      delete shellRootEl.dataset.pageId;
    }
    document.body.classList.remove('kv-shell-open');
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
