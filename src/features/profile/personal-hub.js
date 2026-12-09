// src/features/profile/personal-hub.js — Điều phối các trang toàn màn Cá nhân, Thông báo và Bài tập lớp.
import { getMe, onMeChange } from '../../app/session.js';
import { h } from '../../ui/dom.js';
import { openShellPage } from '../../ui/shell/full-page.js';
import {
  getUnreadCount,
  updateNotifBadge,
  refreshUnreadNotifications,
  setupRealtimeNotifications,
  teardownRealtimeNotifications,
  renderNotificationsTab,
} from './personal-notifications.js';
import { dedupeMyStudentClasses, renderClassPostsTab } from './personal-class-posts.js';
import {
  renderProfilePage,
  openFavoritesSubView,
  openHistorySubView,
  openMyPostsSubView,
} from './profile-page.js';

/**
 * Mở trang Cá nhân toàn màn hình (Hồ sơ, lối tắt Yêu thích/Lịch sử/Bài đăng và toàn bộ Cài đặt mở sẵn).
 * @param {{ initialSubView?: 'favorites'|'history'|'my_posts'|null, focusContributionId?: string|null }} [opts]
 */
export async function openProfilePage({ initialSubView = null, focusContributionId = null } = {}) {
  const me = getMe();
  if (!me) return;

  let capturedCtx = null;
  await openShellPage({
    id: 'profile',
    dockKey: 'profile',
    title: 'Cá nhân',
    loadLabel: 'Đang tải trang cá nhân...',
    render(pageCtx) {
      capturedCtx = pageCtx;
      renderProfilePage(pageCtx);
    },
  });

  if (!capturedCtx) return;
  if (initialSubView === 'favorites') {
    openFavoritesSubView(capturedCtx);
  } else if (initialSubView === 'history') {
    openHistorySubView(capturedCtx);
  } else if (initialSubView === 'my_posts') {
    openMyPostsSubView(capturedCtx, focusContributionId);
  }
}

/**
 * Mở trang Thông báo toàn màn hình (giữ nguyên bố cục danh sách thông báo cũ bên trong thẻ kính mờ).
 */
export async function openNotificationsPage() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!me) return;

  const hasClasses = dedupeMyStudentClasses(me).length > 0;

  await openShellPage({
    id: 'notifications',
    dockKey: 'notifications',
    title: 'Thông báo',
    loadLabel: 'Đang tải thông báo...',
    async render(pageCtx) {
      const cardHost = h('div', { className: 'kv-shell-card kv-app-stack' });
      pageCtx.host.append(cardHost);

      let tabCleanup = null;
      pageCtx.onCleanup(() => {
        try {
          tabCleanup?.();
        } catch {
          // Bỏ qua
        }
      });

      await renderNotificationsTab({
        sb,
        me,
        host: cardHost,
        ws: pageCtx.ws,
        modal: pageCtx.modal,
        hasClasses,
        syncTabs: () => updateNotifBadge(getUnreadCount()),
        switchToClassPosts: () => openClassPostsPage(),
        setTabCleanup: (fn) => {
          tabCleanup = fn;
        },
      });
    },
  });
}

/**
 * Mở trang Bài tập của tôi (bài của các lớp học sinh đang tham gia) ở chế độ toàn màn hình.
 */
export async function openClassPostsPage() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!me) return;

  const myClasses = dedupeMyStudentClasses(me);

  await openShellPage({
    id: 'classes',
    dockKey: 'classes',
    title: 'Bài tập của tôi',
    loadLabel: 'Đang tải bài tập...',
    async render(pageCtx) {
      const cardHost = h('div', { className: 'kv-shell-card kv-app-stack' });
      pageCtx.host.append(cardHost);

      let tabCleanup = null;
      pageCtx.onCleanup(() => {
        try {
          tabCleanup?.();
        } catch {
          // Bỏ qua
        }
      });

      await renderClassPostsTab({
        sb,
        me,
        host: cardHost,
        ws: pageCtx.ws,
        modal: pageCtx.modal,
        myClasses,
        setTabCleanup: (fn) => {
          tabCleanup = fn;
        },
      });
    },
  });
}

/**
 * Hàm điều hướng tương thích ngược cho các điểm gọi cũ (KV_PERSONAL.openModal).
 * @param {'profile'|'favorites'|'history'|'notifications'|'class_posts'|'my_posts'} [initialTab]
 */
export function openPersonalHub(initialTab = 'profile') {
  if (initialTab === 'notifications') return openNotificationsPage();
  if (initialTab === 'class_posts') return openClassPostsPage();
  if (initialTab === 'favorites') return openProfilePage({ initialSubView: 'favorites' });
  if (initialTab === 'history') return openProfilePage({ initialSubView: 'history' });
  if (initialTab === 'my_posts') return openProfilePage({ initialSubView: 'my_posts' });
  return openProfilePage();
}

/**
 * Khởi tạo tính năng Cá nhân, Thông báo realtime và đăng ký API toàn cục window.KV_PERSONAL.
 */
export function initPersonalHubFeature() {
  onMeChange((me) => {
    if (me?.id) {
      refreshUnreadNotifications(me, { announceReview: true });
      setupRealtimeNotifications(me);
    } else {
      teardownRealtimeNotifications();
      updateNotifBadge(0);
    }
  });

  window.KV_PERSONAL = {
    openModal: openPersonalHub,
    openProfile: openProfilePage,
    openNotifications: openNotificationsPage,
    openClasses: openClassPostsPage,
    refreshUnread: () => refreshUnreadNotifications(getMe()),
  };
}
