// src/features/pwa/sw-update.js — Theo dõi cập nhật Service Worker an toàn (trì hoãn hiện banner khi đang làm Quiz) & đồng bộ lại Web Push khi trình duyệt xoay khóa.
import { h, svgEl } from '../../ui/dom.js';
import { syncDevicePushAccount } from '../../app/push-client.js';

const BANNER_ID = 'kvSwUpdateBanner';
const QUIZ_CHECK_INTERVAL_MS = 1800;

let initialized = false;
let activeRegistration = null;
let waitingWorker = null;
let dismissedWorker = null;
let bannerEl = null;
let pendingBanner = false;
let reloadRequested = false;
let hasReloaded = false;
let deferObserver = null;
let deferTimer = 0;

/**
 * Kiểm tra học sinh có đang ở trong màn làm bài Quiz (chưa nộp) hay không.
 * Dựa theo DOM thực tế của quiz-runner.js + quiz-attempt-view.js:
 * - Khi làm bài: `.kv-quiz-stage .kv-quiz-topstrip` hiện (`hidden === false`) với `.kv-quiz-topstrip-row`
 *   và `.kv-quiz-stage .kv-quiz-host` chứa `.kv-q-card[data-q-index]`.
 * - Khi ở màn chuẩn bị hoặc sau khi nộp (màn kết quả): `topStrip.hidden === true` và không còn `.kv-q-card[data-q-index]`.
 */
export function isQuizSessionActive(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelector !== 'function') return false;
  const topStrip = root.querySelector('.kv-quiz-stage .kv-quiz-topstrip');
  if (topStrip && !topStrip.hidden && topStrip.querySelector('.kv-quiz-topstrip-row')) {
    return true;
  }
  if (root.querySelector('.kv-quiz-stage .kv-quiz-host .kv-q-card[data-q-index]')) {
    return true;
  }
  return false;
}

function iconUpdateSpark() {
  return svgEl(
    '0 0 24 24',
    [
      { d: 'M21 12a9 9 0 1 1-2.64-6.36' },
      { tag: 'polyline', points: '21 3 21 9 15 9' },
    ],
    { strokeWidth: 2 }
  );
}

function stopQuizDeferWatcher() {
  if (deferObserver) {
    deferObserver.disconnect();
    deferObserver = null;
  }
  if (deferTimer) {
    window.clearInterval(deferTimer);
    deferTimer = 0;
  }
}

function removeBanner() {
  const el = bannerEl || document.getElementById(BANNER_ID);
  bannerEl = null;
  if (el && el.parentNode) {
    el.remove();
  }
}

function flushPendingBannerIfSafe() {
  if (!pendingBanner) {
    stopQuizDeferWatcher();
    return;
  }
  if (isQuizSessionActive()) return;
  pendingBanner = false;
  stopQuizDeferWatcher();
  if (waitingWorker && waitingWorker !== dismissedWorker) {
    showUpdateBanner();
  }
}

function startQuizDeferWatcher() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (!deferObserver && typeof MutationObserver === 'function' && document.body) {
    deferObserver = new MutationObserver(() => {
      flushPendingBannerIfSafe();
    });
    deferObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ['class', 'hidden'],
      childList: true,
      subtree: true,
    });
  }
  if (!deferTimer) {
    deferTimer = window.setInterval(flushPendingBannerIfSafe, QUIZ_CHECK_INTERVAL_MS);
  }
}

function triggerReloadWithWaitingWorker(reloadBtn, laterBtn) {
  if (hasReloaded) return;
  const target = activeRegistration?.waiting || waitingWorker;
  reloadRequested = true;
  if (reloadBtn) {
    reloadBtn.disabled = true;
    reloadBtn.textContent = 'Đang cập nhật...';
  }
  if (laterBtn) {
    laterBtn.disabled = true;
  }

  if (target && typeof target.postMessage === 'function') {
    target.postMessage({ type: 'SKIP_WAITING' });
    return;
  }

  hasReloaded = true;
  window.location.reload();
}

function showUpdateBanner() {
  if (typeof document === 'undefined' || !document.body) return;
  if (isQuizSessionActive()) {
    pendingBanner = true;
    startQuizDeferWatcher();
    return;
  }
  if (bannerEl && bannerEl.isConnected) return;

  let laterBtn = null;
  let reloadBtn = null;

  laterBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm kv-sw-update-later',
      onClick: () => {
        dismissedWorker = activeRegistration?.waiting || waitingWorker;
        pendingBanner = false;
        stopQuizDeferWatcher();
        removeBanner();
      },
    },
    'Để sau'
  );

  reloadBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm kv-sw-update-reload',
      onClick: () => triggerReloadWithWaitingWorker(reloadBtn, laterBtn),
    },
    'Tải lại'
  );

  const banner = h(
    'aside',
    {
      id: BANNER_ID,
      className: 'kv-sw-update-banner',
      role: 'status',
      'aria-live': 'polite',
    },
    h('span', { className: 'kv-sw-update-banner-icon', 'aria-hidden': 'true' }, iconUpdateSpark()),
    h('span', { className: 'kv-sw-update-banner-text' }, 'KnowVerse có bản cập nhật mới'),
    h('div', { className: 'kv-sw-update-banner-actions' }, laterBtn, reloadBtn)
  );

  bannerEl = banner;
  document.body.appendChild(banner);
}

function handleWaitingWorker(worker) {
  if (!worker) return;
  waitingWorker = worker;
  if (worker === dismissedWorker) return;

  if (isQuizSessionActive()) {
    pendingBanner = true;
    startQuizDeferWatcher();
    return;
  }

  pendingBanner = false;
  stopQuizDeferWatcher();
  showUpdateBanner();
}

function attachRegistration(reg) {
  if (!reg) return;
  activeRegistration = reg;

  if (reg.waiting && navigator.serviceWorker.controller) {
    handleWaitingWorker(reg.waiting);
  }

  reg.addEventListener('updatefound', () => {
    const installing = reg.installing;
    if (!installing) return;
    installing.addEventListener('statechange', () => {
      if (installing.state === 'installed' && navigator.serviceWorker.controller) {
        handleWaitingWorker(reg.waiting || installing);
      }
    });
  });
}

async function handlePushSubscriptionChanged() {
  try {
    const sb = window.KV_SB;
    const uid = window.KV_ME?.id || null;
    if (!sb || !uid) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
    await syncDevicePushAccount(sb, uid, { rebind: true });
  } catch {
    // Âm thầm bỏ qua khi đồng bộ lại subscription gặp lỗi tạm thời
  }
}

export function initSwUpdateMonitor(registrationPromiseOrNull = null) {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (window.location?.protocol === 'file:') return;
  if (initialized) return;
  initialized = true;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hasReloaded) return;
    if (!reloadRequested) return;
    if (isQuizSessionActive()) {
      reloadRequested = false;
      pendingBanner = true;
      startQuizDeferWatcher();
      return;
    }
    hasReloaded = true;
    window.location.reload();
  });

  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event?.data?.type === 'kv:push-sub-changed') {
      handlePushSubscriptionChanged();
    }
  });

  Promise.resolve(registrationPromiseOrNull)
    .then((reg) => {
      if (reg) return reg;
      return navigator.serviceWorker.getRegistration?.('/')?.catch?.(() => null) || null;
    })
    .then((reg) => {
      if (reg) attachRegistration(reg);
    })
    .catch(() => {});
}
