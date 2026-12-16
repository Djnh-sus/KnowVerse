// src/ui/shell/shell-view-stack.js — Ngăn xếp trang toàn màn (#kvShellPage), chu trình load cô lập 12 chấm & điều hướng trang con.
import { h, clearEl, renderStateBox } from '../dom.js';
import { attachScopedLenis } from '../modal.js';
import { getGsap } from '../motion.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import {
  isShellMotionReduced,
  createPageLoaderElement,
  revealTopToBottom,
} from './page-loader.js';
import {
  applyEntryScrollSync,
  syncEntryLenis,
  restoreEntryScroll,
  restoreLiteHostScroll,
} from './shell-scroll-sync.js';
import {
  buildViewLayer,
  collectRevealBlocks,
  createPageModalBridge,
} from './shell-topbar.js';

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
let pendingOpenPrevTop = null;

function waitMs(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

function emitDepthChange() {
  if (typeof depthListener === 'function') {
    const hideDock = Boolean(activePageId) && !DOCK_PAGE_KEYS.has(activeDockKey);
    depthListener({ depth: viewStack.length, pageId: activePageId, dockKey: activeDockKey, hideDock });
  }
}

function blurDimOutLayer(el) {
  const gsap = getGsap();
  if (!el || !el.isConnected || !gsap || isShellMotionReduced()) return Promise.resolve();
  gsap.killTweensOf(el);
  return new Promise((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      el.style.filter = '';
      el.style.willChange = '';
      resolve();
    };
    el.style.willChange = 'opacity, filter';
    // Tan sương tự nhiên hơn: opacity hạ đều trong 200ms, blur nhẹ 4px tăng chậm dần trong 150ms (40ms–190ms) rồi dọn will-change tức thì
    const tl = gsap.timeline({
      onComplete: done,
      onInterrupt: done,
    });
    tl.to(el, { opacity: 0, duration: 0.2, ease: 'power1.inOut', onInterrupt: done }, 0);
    tl.to(el, { filter: 'blur(4px)', duration: 0.15, ease: 'sine.inOut', onInterrupt: done }, 0.04);
  });
}

function finalizeRevealEntry(entry) {
  entry.loaderStageEl.hidden = true;
  clearEl(entry.loaderStageEl);
  syncEntryLenis(entry, attachScopedLenis);
  if ((entry.scrollEl.scrollTop || 0) > 1) {
    applyEntryScrollSync(entry, 0);
  }
  entry.scrollEl.classList.remove('is-loading-hidden');
  entry.lenisCtrl?.instance?.dimensions?.resize?.();

  const revealBlocks = collectRevealBlocks(entry);
  const gsap = getGsap();
  if (gsap && revealBlocks.length) {
    gsap.killTweensOf(revealBlocks);
    gsap.set(revealBlocks, { clearProps: 'transform,opacity,visibility' });
  }
  revealTopToBottom(entry.containerEl, { targets: revealBlocks });
}

const LOAD_TIMEOUT_MS = 35000;

function withLoadTimeout(promise) {
  let timer = null;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Load timeout')), LOAD_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Khi tải lỗi/quá hạn: gỡ loader và hiện khung lỗi sẵn có thay vì để màn trắng hoặc loader quay mãi.
function showLoadFailure(entry, err) {
  entry.loaderStageEl.hidden = true;
  clearEl(entry.loaderStageEl);
  entry.scrollEl.classList.remove('is-loading-hidden');
  console.error('[KV_SHELL] Tải trang thất bại:', err);
  if (entry.containerEl && !entry.contentEl?.children?.length) {
    entry.contentEl.appendChild(
      renderStateBox('error', 'Không tải được dữ liệu. Kiểm tra kết nối rồi mở lại trang này.')
    );
  }
}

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
        await withLoadTimeout(renderResult);
      } catch (err) {
        if (!isStillValid()) return;
        showLoadFailure(entry, err);
        return;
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
    await withLoadTimeout(renderResult);
  } catch (err) {
    if (!isStillValid()) return;
    showLoadFailure(entry, err);
    return;
  }

  if (!isStillValid()) return;
  const elapsed = Date.now() - startedAt;
  if (minHold > elapsed) {
    await waitMs(minHold - elapsed);
  }
  if (!isStillValid()) return;

  const gsap = getGsap();
  if (gsap && !reduced) {
    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      gsap.to(loaderEl, {
        autoAlpha: 0,
        scale: 0.9,
        duration: 0.13,
        ease: 'power2.out',
        onComplete: done,
        onInterrupt: done,
      });
    });
  }
  if (!isStillValid()) return;

  finalizeRevealEntry(entry);
}

/**
 * Đẩy một trang con mới vào trong trang hiện tại:
 * mờ lớp cũ -> (loader 12 chấm nếu cold) -> hiện từ trên xuống + nút Quay về.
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
    onSyncLenis: (entry) => syncEntryLenis(entry, attachScopedLenis),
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
    isSubView: true,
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
    goBack: () => popShellSubView(),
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
      parentEntry.layerEl.style.willChange = '';
      if (!parentEntry.layerEl.classList.contains('is-obscured')) {
        parentEntry.layerEl.style.opacity = '';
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
 * Quay lại tầng trang cha trước đó và khôi phục đúng vị trí cuộn cũ.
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

    const gsap = getGsap();
    if (gsap) gsap.killTweensOf(parentEntry.layerEl);
    parentEntry.layerEl.style.opacity = '0';
    parentEntry.layerEl.style.transform = '';
    parentEntry.layerEl.style.filter = '';
    parentEntry.layerEl.style.willChange = '';
    parentEntry.layerEl.style.pointerEvents = '';
    parentEntry.layerEl.hidden = false;
    parentEntry.layerEl.classList.remove('is-obscured');
    if ('inert' in parentEntry.layerEl) parentEntry.layerEl.inert = false;
    const restoredTop = restoreEntryScroll(parentEntry);
    emitDepthChange();
    if (restoredTop > 0 && gsap) {
      gsap.fromTo(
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
 * Hủy chuyển trang đang chờ mờ (blurDimOutLayer) nếu người dùng đổi ý quay lại trang hiện tại.
 */
export function cancelPendingShellOpen() {
  if (!pendingOpenPrevTop) return;
  pageSessionSeq += 1;
  const entry = pendingOpenPrevTop;
  pendingOpenPrevTop = null;
  const gsap = getGsap();
  if (gsap && entry.layerEl) gsap.killTweensOf(entry.layerEl);
  if (entry.layerEl && entry.layerEl.isConnected && !entry.layerEl.classList.contains('is-obscured')) {
    entry.layerEl.style.opacity = '';
    entry.layerEl.style.filter = '';
    entry.layerEl.style.willChange = '';
    entry.layerEl.style.pointerEvents = '';
    entry.lenisCtrl?.resume?.();
  }
}

/**
 * Mở một trang chức năng chính toàn màn hình (Bài tập, Quản lý, Thông báo, Cá nhân).
 * @param {{ id: string, dockKey?: string, title?: string, showTitle?: boolean, loadLabel?: string, skipLoader?: boolean, isNavCurrent?: (() => boolean)|null, render: (ctx: object) => Promise<void>|void }} opts
 */
export async function openShellPage({
  id,
  dockKey = id,
  title = 'Trang chức năng',
  showTitle = true,
  loadLabel = 'Đang tải...',
  skipLoader = false,
  isNavCurrent = null,
  render,
}) {
  if (!id || typeof render !== 'function') return;
  if (isNavCurrent && !isNavCurrent()) return;

  const root = ensureShellRoot();
  const mySeq = ++pageSessionSeq;
  const gsap = getGsap();
  if (gsap) gsap.killTweensOf(root);
  const wasOpen = Boolean(activePageId);
  const wasClosing = !wasOpen && document.body.classList.contains('kv-shell-open') && !root.hidden;
  if (!wasClosing) root.style.opacity = '';

  if (wasOpen && !isShellMotionReduced() && viewStack.length > 0) {
    const prevTop = viewStack[viewStack.length - 1];
    pendingOpenPrevTop = prevTop;
    prevTop.lenisCtrl?.pause?.();
    if (prevTop.layerEl) prevTop.layerEl.style.pointerEvents = 'none';
    await blurDimOutLayer(prevTop.layerEl);
    if (pendingOpenPrevTop === prevTop) pendingOpenPrevTop = null;
    if (mySeq !== pageSessionSeq || (isNavCurrent && !isNavCurrent())) {
      if (
        viewStack[viewStack.length - 1] === prevTop &&
        prevTop.layerEl?.isConnected &&
        !prevTop.layerEl.classList.contains('is-obscured')
      ) {
        prevTop.layerEl.style.opacity = '';
        prevTop.layerEl.style.filter = '';
        prevTop.layerEl.style.willChange = '';
        prevTop.layerEl.style.pointerEvents = '';
        prevTop.lenisCtrl?.resume?.();
      }
      return;
    }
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
      if (gsap) gsap.killTweensOf(accountMenu);
      accountMenu._closing = false;
      accountMenu.hidden = true;
      accountMenu.style.pointerEvents = '';
      document.getElementById('avatar')?.setAttribute('aria-expanded', 'false');
      removeNavLayer('kv-portal-menu');
    }
  }

  if (!wasOpen && gsap && !isShellMotionReduced()) {
    if (wasClosing) {
      gsap.to(root, { opacity: 1, duration: 0.16, ease: 'power2.out', clearProps: 'opacity' });
    } else {
      gsap.fromTo(
        root,
        { opacity: 0 },
        { opacity: 1, duration: 0.18, ease: 'power2.out', clearProps: 'opacity' }
      );
    }
  } else if (wasClosing) {
    root.style.opacity = '';
  }

  const rootEntry = buildViewLayer({
    isSubView: false,
    title,
    showTitle,
    onSyncLenis: (entry) => syncEntryLenis(entry, attachScopedLenis),
  });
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
    isSubView: false,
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
    goBack: () => closeShellPage(),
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
 * Mở một trang con nếu đang ở trong shell, ngược lại mở làm trang gốc toàn màn hình.
 * @param {{ id?: string, dockKey?: string, title?: string, showTitle?: boolean, hideHeader?: boolean, backLabel?: string, loadLabel?: string, skipLoader?: boolean, render: (ctx: object) => Promise<void>|void }} opts
 */
export function openOrPushShellView({
  id = 'shell-view',
  dockKey = id,
  title = 'Trang chức năng',
  showTitle = true,
  hideHeader = false,
  backLabel = 'Quay về',
  loadLabel = 'Đang tải...',
  skipLoader = false,
  render,
} = {}) {
  if (typeof render !== 'function') return Promise.resolve();
  if (activePageId) {
    return pushShellSubView({
      title,
      hideHeader,
      backLabel,
      loadLabel,
      skipLoader,
      render,
    });
  }
  return openShellPage({
    id,
    dockKey,
    title,
    showTitle,
    loadLabel,
    skipLoader,
    render,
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
  pendingOpenPrevTop = null;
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
    if (!canRestoreLiteHost()) return;
    restoreLiteHostScroll(savedHostWindowScrollY, { startLenis: false });
  };

  const finalize = () => {
    if (closeSeq !== pageSessionSeq) return;
    while (viewStack.length > 0) {
      destroyViewEntry(viewStack.pop());
    }
    if (shellRootEl) {
      shellRootEl.style.opacity = '';
      shellRootEl.hidden = true;
      delete shellRootEl.dataset.pageId;
      delete shellRootEl.dataset.hideDock;
    }
    document.body.classList.remove('kv-shell-open');
    const restoreY = savedHostWindowScrollY;
    savedHostWindowScrollY = null;
    if (canRestoreLiteHost()) {
      restoreLiteHostScroll(restoreY, { startLenis: true });
    }
    if (!document.body.classList.contains('kv-modal-open')) {
      window.KnowVerse3D?.setOverlayOpen?.(false);
    }
    emitDepthChange();
    if (!silent && typeof closeListener === 'function') {
      closeListener({ pageId: closingPageId });
    }
  };

  const gsap = getGsap();
  if (immediate || !gsap || isShellMotionReduced()) {
    window.LiteApp?.clearReturnReveal?.();
    finalize();
    return;
  }

  // Khôi phục sẵn vị trí cuộn nền khi #kvShellPage vẫn còn đục 100% để không giật ở cuối nhịp mờ
  syncHostWindowScroll();
  const willPlayLiteReturn = canRestoreLiteHost() && typeof window.LiteApp?.prepareReturnReveal === 'function';
  if (willPlayLiteReturn) {
    window.LiteApp.prepareReturnReveal();
  }

  let revealPlayed = false;
  let revealTimer = null;
  if (willPlayLiteReturn) {
    revealTimer = gsap.delayedCall(0.065, () => {
      revealTimer = null;
      if (closeSeq !== pageSessionSeq || revealPlayed) return;
      revealPlayed = true;
      window.LiteApp?.playReturnReveal?.();
    });
  }

  let doneClosing = false;
  const onFadeEnd = () => {
    if (doneClosing) return;
    doneClosing = true;
    if (closeSeq !== pageSessionSeq) {
      revealTimer?.kill?.();
      revealTimer = null;
      if (willPlayLiteReturn) window.LiteApp?.clearReturnReveal?.();
      return;
    }
    if (willPlayLiteReturn && !revealPlayed) {
      revealTimer?.kill?.();
      revealTimer = null;
      revealPlayed = true;
      window.LiteApp?.playReturnReveal?.();
    }
    finalize();
  };
  gsap.killTweensOf(shellRootEl);
  gsap.to(shellRootEl, {
    opacity: 0,
    duration: 0.16,
    ease: 'power2.out',
    onComplete: onFadeEnd,
    onInterrupt: onFadeEnd,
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
