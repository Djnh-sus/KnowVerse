// src/ui/shell/full-page.js — Khung trang toàn màn nền sao bỏ chấm: ẩn nội dung hoàn toàn lúc load 12 chấm, tiêu đề lớn căn giữa trên cùng, rộng 900px (~0.8x).
import { h, clearEl, svgEl, iconSearch } from '../dom.js';
import { attachScopedLenis } from '../modal.js';
import {
  isShellMotionReduced,
  createPageLoaderElement,
  revealTopToBottom,
} from './page-loader.js';

const NARROW_BREAKPOINT_PX = 900;
const SWIPE_EDGE_MIN_PX = 76;
const SWIPE_EDGE_RATIO = 0.3;
const SWIPE_LOCK_DX = 16;
const SWIPE_COMMIT_RATIO = 0.28;
const SWIPE_COMMIT_VELOCITY = 0.42;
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
 * Kiểm tra phần tử chạm có nằm trong vùng cuộn ngang riêng không để tránh tranh chấp cử chỉ vuốt quay lại.
 * @param {EventTarget|null} target
 * @param {HTMLElement} stopAtEl
 * @returns {boolean}
 */
function isInsideHorizontalScrollable(target, stopAtEl) {
  let node = target instanceof Element ? target : null;
  while (node && node !== stopAtEl) {
    if (node.matches('input, textarea, select, [data-no-swipe-back]')) {
      return true;
    }
    const style = window.getComputedStyle(node);
    const ox = style.overflowX;
    if ((ox === 'auto' || ox === 'scroll') && node.scrollWidth > node.clientWidth + 4 && node.scrollLeft > 0) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

/**
 * Gắn cử chỉ vuốt từ trái qua phải (chỉ ở giao diện hẹp <= 900px) để quay lại mục cha an toàn.
 * @param {HTMLElement} activeLayerEl
 * @param {HTMLElement|null} underLayerEl
 * @param {() => void} onCommitBack
 * @returns {() => void}
 */
function attachSwipeBackGesture(activeLayerEl, underLayerEl, onCommitBack) {
  let tracking = false;
  let lockedAxis = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastTime = 0;
  let velocityX = 0;

  const resetVisuals = () => {
    activeLayerEl.classList.remove('is-swiping');
    if (window.gsap) {
      window.gsap.to(activeLayerEl, {
        x: 0,
        duration: 0.22,
        ease: 'power3.out',
        clearProps: 'transform',
      });
      if (underLayerEl) {
        window.gsap.to(underLayerEl, {
          xPercent: -18,
          opacity: 0.52,
          duration: 0.22,
          ease: 'power3.out',
        });
      }
    } else {
      activeLayerEl.style.transform = '';
    }
  };

  const onTouchStart = (e) => {
    if (!isNarrowShellViewport() || e.touches.length !== 1) return;
    const t = e.touches[0];
    const edgeWidth = Math.max(SWIPE_EDGE_MIN_PX, window.innerWidth * SWIPE_EDGE_RATIO);
    if (t.clientX > edgeWidth) return;
    if (isInsideHorizontalScrollable(e.target, activeLayerEl)) return;

    tracking = true;
    lockedAxis = null;
    startX = t.clientX;
    startY = t.clientY;
    lastX = t.clientX;
    lastTime = Date.now();
    velocityX = 0;
  };

  const onTouchMove = (e) => {
    if (!tracking || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;

    if (!lockedAxis) {
      if (Math.abs(dx) < SWIPE_LOCK_DX && Math.abs(dy) < SWIPE_LOCK_DX) return;
      if (dx > 0 && dx > Math.abs(dy) * 1.45) {
        lockedAxis = 'x';
        activeLayerEl.classList.add('is-swiping');
        if (underLayerEl) underLayerEl.hidden = false;
      } else {
        lockedAxis = 'y';
        tracking = false;
        return;
      }
    }

    if (lockedAxis !== 'x') return;
    const clampedDx = Math.max(0, Math.min(window.innerWidth, dx));
    const now = Date.now();
    const dt = Math.max(1, now - lastTime);
    velocityX = (t.clientX - lastX) / dt;
    lastX = t.clientX;
    lastTime = now;

    const progress = clampedDx / Math.max(1, window.innerWidth);
    activeLayerEl.style.transform = `translate3d(${clampedDx}px, 0, 0)`;
    if (underLayerEl) {
      underLayerEl.style.transform = `translate3d(${(-18 + 18 * progress).toFixed(2)}%, 0, 0)`;
      underLayerEl.style.opacity = String((0.52 + 0.48 * progress).toFixed(3));
    }
    e.preventDefault();
  };

  const onTouchEnd = () => {
    if (!tracking) return;
    tracking = false;
    if (lockedAxis !== 'x') return;
    lockedAxis = null;

    const dx = Math.max(0, lastX - startX);
    const ratio = dx / Math.max(1, window.innerWidth);
    if (ratio >= SWIPE_COMMIT_RATIO || velocityX >= SWIPE_COMMIT_VELOCITY) {
      activeLayerEl.classList.remove('is-swiping');
      onCommitBack();
    } else {
      resetVisuals();
    }
  };

  activeLayerEl.addEventListener('touchstart', onTouchStart, { passive: true });
  activeLayerEl.addEventListener('touchmove', onTouchMove, { passive: false });
  activeLayerEl.addEventListener('touchend', onTouchEnd, { passive: true });
  activeLayerEl.addEventListener('touchcancel', onTouchEnd, { passive: true });

  return () => {
    activeLayerEl.removeEventListener('touchstart', onTouchStart);
    activeLayerEl.removeEventListener('touchmove', onTouchMove);
    activeLayerEl.removeEventListener('touchend', onTouchEnd);
    activeLayerEl.removeEventListener('touchcancel', onTouchEnd);
  };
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
 * Khôi phục vị trí cuộn của một tầng view sau khi quay lại.
 * @param {object} entry
 */
function restoreEntryScroll(entry) {
  if (!entry?.scrollEl) return;
  const targetTop = Number(entry.savedScrollTop) || 0;
  requestAnimationFrame(() => {
    entry.scrollEl.scrollTop = targetTop;
    if (entry.lenisCtrl?.instance) {
      entry.lenisCtrl.instance.scrollTo(targetTop, { immediate: true });
    }
  });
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
 * - Màn hẹp (<= 900px): trượt phải -> trái + gắn vuốt trái -> phải quay lại + nút Quay về.
 * - Màn rộng (> 900px): mờ đi -> hiện loader 12 chấm -> load xong hiện từ trên xuống + nút Quay về.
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

  const narrow = isNarrowShellViewport();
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

  if (narrow && !reduced && window.gsap) {
    stageHostEl.appendChild(nextEntry.layerEl);
    nextEntry.swipeCleanup = attachSwipeBackGesture(nextEntry.layerEl, parentEntry?.layerEl || null, () => {
      popShellSubView();
    });

    window.gsap.set(nextEntry.layerEl, { xPercent: 100, opacity: 1 });
    window.gsap.to(nextEntry.layerEl, {
      xPercent: 0,
      duration: 0.28,
      ease: 'power3.out',
      clearProps: 'transform',
    });
    if (parentEntry) {
      window.gsap.to(parentEntry.layerEl, {
        xPercent: -18,
        opacity: 0.52,
        duration: 0.28,
        ease: 'power3.out',
        onComplete: () => {
          if (viewStack[viewStack.length - 1] === nextEntry) {
            parentEntry.layerEl.hidden = true;
          }
        },
      });
    }

    await executeIsolatedLoad(nextEntry, () => render(ctx), {
      loadLabel,
      isStillValid: () => mySeq === pageSessionSeq && viewStack.includes(nextEntry),
    });
    return;
  }

  if (parentEntry) {
    if (!reduced) await blurDimOutLayer(parentEntry.layerEl);
    if (mySeq !== pageSessionSeq) return;
    parentEntry.layerEl.hidden = true;
    parentEntry.layerEl.style.opacity = '';
  }

  stageHostEl.appendChild(nextEntry.layerEl);
  if (narrow) {
    nextEntry.swipeCleanup = attachSwipeBackGesture(nextEntry.layerEl, parentEntry?.layerEl || null, () => {
      popShellSubView();
    });
  }

  await executeIsolatedLoad(nextEntry, () => render(ctx), {
    loadLabel,
    isStillValid: () => mySeq === pageSessionSeq && viewStack.includes(nextEntry),
  });
}

/**
 * Quay lại tầng trang cha trước đó và khôi phục đúng vị trí cuộn cũ.
 */
export async function popShellSubView() {
  if (viewStack.length <= 1) return;

  const popped = viewStack.pop();
  const parentEntry = viewStack[viewStack.length - 1];
  const narrow = isNarrowShellViewport();
  const reduced = isShellMotionReduced();

  emitDepthChange();

  if (narrow && !reduced && window.gsap) {
    parentEntry.layerEl.hidden = false;
    restoreEntryScroll(parentEntry);

    window.gsap.killTweensOf([popped.layerEl, parentEntry.layerEl]);
    window.gsap.to(parentEntry.layerEl, {
      xPercent: 0,
      opacity: 1,
      duration: 0.26,
      ease: 'power3.out',
      clearProps: 'transform,opacity',
    });
    await new Promise((resolve) => {
      window.gsap.to(popped.layerEl, {
        xPercent: 100,
        duration: 0.26,
        ease: 'power3.out',
        onComplete: resolve,
      });
    });
    destroyViewEntry(popped);
    return;
  }

  if (!reduced) {
    await blurDimOutLayer(popped.layerEl);
  }
  destroyViewEntry(popped);

  parentEntry.layerEl.hidden = false;
  parentEntry.layerEl.style.opacity = '';
  parentEntry.layerEl.style.transform = '';
  restoreEntryScroll(parentEntry);
  revealTopToBottom(parentEntry.containerEl, { targets: collectRevealBlocks(parentEntry) });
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
