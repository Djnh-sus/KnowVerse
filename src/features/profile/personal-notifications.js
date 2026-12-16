// src/features/profile/personal-notifications.js — Facade mỏng re-export hệ thống Thông báo (store, realtime, view).
export {
  getUnreadCount,
  updateNotifBadge,
  hasCachedNotifications,
  refreshUnreadNotifications,
  preloadNotificationsIfNeeded,
} from './notifications/notifications-store.js';

export {
  setupRealtimeNotifications,
  teardownRealtimeNotifications,
} from './notifications/notifications-realtime.js';

export {
  renderNotificationsTab,
  openNotificationsPage,
} from './notifications/notifications-view.js';
