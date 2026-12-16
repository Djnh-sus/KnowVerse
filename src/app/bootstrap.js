// src/app/bootstrap.js — Điểm khởi chạy gọn nhẹ: khởi tạo lõi shell, cầu nối toàn cục, deep-link và preload rảnh sau kv:portal-ready.
import '../ui/styles.css';

import { initNavStack } from './nav-stack.js';
import { initSession, onMeChange } from './session.js';
import { initDataCacheLifecycle } from './data-cache.js';
import { initScope } from './scope.js';
import { initStudyDataAdapter } from './study-data-adapter.js';
import { registerKnowVerseServiceWorker, syncDevicePushAccount } from './push-client.js';
import { initSwUpdateMonitor } from '../features/pwa/sw-update.js';
import {
  initGlobalBridges,
  loadNotifMod,
  loadClassPostsMod,
  getLoadedNotifModPromise,
} from './global-bridges.js';
import { handleEmailReviewTokenOnLoad, createDeepLinkCoordinator } from './deep-link-coordinator.js';
import { schedulePostUpdatePushPrompt } from '../features/pwa/push-prompt.js';
import { initManageShell } from '../ui/manage-shell.js';
import { initShellCoordinator } from '../ui/shell/shell-coordinator.js';
import { initProfileFeature } from '../features/profile/profile-edit.js';

let bootstrapped = false;
let latestMe = null;
let idlePreloadTimer = 0;
let idlePreloadHandle = 0;
let preloadedUserId = null;
let syncedPushUid = null;

function cancelIdleBackgroundPreload() {
  if (idlePreloadTimer) {
    clearTimeout(idlePreloadTimer);
    idlePreloadTimer = 0;
  }
  if (idlePreloadHandle && typeof window.cancelIdleCallback === 'function') {
    window.cancelIdleCallback(idlePreloadHandle);
    idlePreloadHandle = 0;
  }
}

function scheduleIdleBackgroundPreload(me) {
  if (!me?.id || !window.KnowVersePortal?.state?.bootReady) return;
  if (preloadedUserId === me.id) return;
  cancelIdleBackgroundPreload();
  const targetUid = me.id;

  const runPreload = () => {
    idlePreloadHandle = 0;
    if (!latestMe?.id || latestMe.id !== targetUid) return;
    preloadedUserId = targetUid;
    loadNotifMod()
      .then((m) => {
        if (!latestMe?.id || latestMe.id !== targetUid) return;
        return m.preloadNotificationsIfNeeded?.(latestMe);
      })
      .catch(() => {});
    loadClassPostsMod()
      .then((m) => {
        if (!latestMe?.id || latestMe.id !== targetUid) return;
        if (m.dedupeMyStudentClasses(latestMe).length > 0) {
          return m.preloadClassPosts(latestMe);
        }
      })
      .catch(() => {});
  };

  idlePreloadTimer = window.setTimeout(() => {
    idlePreloadTimer = 0;
    if (!latestMe?.id || latestMe.id !== targetUid) return;
    if (typeof window.requestIdleCallback === 'function') {
      idlePreloadHandle = window.requestIdleCallback(runPreload, { timeout: 1500 });
    } else {
      runPreload();
    }
  }, 700);
}

export function bootstrapApp() {
  if (bootstrapped) return;
  bootstrapped = true;

  // Lõi khởi động nhẹ (không kéo TipTap, KaTeX, Mammoth, JSZip hay các trang quản trị ở màn hình đăng nhập)
  initNavStack();
  initSession();
  initDataCacheLifecycle();
  initScope();
  initStudyDataAdapter();
  initManageShell();
  initProfileFeature();
  initShellCoordinator();
  initGlobalBridges();
  handleEmailReviewTokenOnLoad();

  const deepLinks = createDeepLinkCoordinator({ getLatestMe: () => latestMe });

  onMeChange((me) => {
    latestMe = me || null;
    if (!me?.id) {
      deepLinks.reset();
      preloadedUserId = null;
      syncedPushUid = null;
      cancelIdleBackgroundPreload();
      schedulePostUpdatePushPrompt(null);
      const loadedNotif = getLoadedNotifModPromise();
      if (loadedNotif) {
        loadedNotif
          .then((m) => {
            m.teardownRealtimeNotifications();
            m.updateNotifBadge(0);
          })
          .catch(() => {});
      }
      return;
    }

    loadNotifMod()
      .then((m) => {
        if (!latestMe?.id) return;
        m.refreshUnreadNotifications(latestMe, { announceReview: true });
        m.setupRealtimeNotifications(latestMe);
      })
      .catch(() => {});

    deepLinks.tryConsumeInitialDeepRoute();
    scheduleIdleBackgroundPreload(latestMe);
    const targetUid = latestMe.id;
    const syncPromise =
      syncedPushUid !== targetUid
        ? ((syncedPushUid = targetUid), syncDevicePushAccount(window.KV_SB, targetUid).catch(() => {}))
        : Promise.resolve();
    if (!deepLinks.hasHandledInitialRoute()) {
      syncPromise.finally(() => {
        if (latestMe?.id === targetUid && !deepLinks.hasHandledInitialRoute()) {
          schedulePostUpdatePushPrompt(latestMe);
        }
      });
    }
  });

  window.addEventListener('kv:portal-ready', () => {
    deepLinks.tryConsumeInitialDeepRoute();
    if (latestMe?.id) {
      scheduleIdleBackgroundPreload(latestMe);
      if (!deepLinks.hasHandledInitialRoute()) {
        schedulePostUpdatePushPrompt(latestMe);
      }
    }
  });

  // Đăng ký Service Worker PWA, theo dõi cập nhật an toàn (không ngắt Quiz) và nhận sự kiện bấm thông báo
  initSwUpdateMonitor(registerKnowVerseServiceWorker());
  deepLinks.bindPushClickListener();
}
