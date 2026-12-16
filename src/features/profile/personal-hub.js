// src/features/profile/personal-hub.js — Điều phối các trang toàn màn Cá nhân, Thông báo và Bài tập lớp.
import { getMe, onMeChange } from '../../app/session.js';
import { openShellPage } from '../../ui/shell/full-page.js';
import {
  updateNotifBadge,
  refreshUnreadNotifications,
  setupRealtimeNotifications,
  teardownRealtimeNotifications,
  openNotificationsPage,
} from './personal-notifications.js';
import { openClassPostsPage } from './personal-class-posts.js';
import {
  renderProfilePage,
  openFavoritesSubView,
  openHistorySubView,
  openMyPostsSubView,
} from './profile-page.js';

export { openNotificationsPage, openClassPostsPage };

/**
 * Mở trang Cá nhân toàn màn hình (Hồ sơ, lối tắt Yêu thích/Lịch sử/Bài đăng và toàn bộ Cài đặt mở sẵn).
 * @param {{ initialSubView?: 'favorites'|'history'|'my_posts'|null, focusContributionId?: string|null, isNavCurrent?: () => boolean }} [opts]
 */
export async function openProfilePage({
  initialSubView = null,
  focusContributionId = null,
  isNavCurrent = null,
} = {}) {
  if (isNavCurrent && !isNavCurrent()) return;
  const me = getMe();
  if (!me) return;

  let capturedCtx = null;
  await openShellPage({
    id: 'profile',
    dockKey: 'profile',
    title: 'Cá nhân',
    loadLabel: 'Đang tải trang cá nhân...',
    skipLoader: true,
    render(pageCtx) {
      capturedCtx = pageCtx;
      renderProfilePage(pageCtx);
    },
  });

  if (!capturedCtx || (isNavCurrent && !isNavCurrent())) return;
  if (initialSubView === 'favorites') {
    openFavoritesSubView(capturedCtx);
  } else if (initialSubView === 'history') {
    openHistorySubView(capturedCtx);
  } else if (initialSubView === 'my_posts') {
    openMyPostsSubView(capturedCtx, focusContributionId);
  }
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
