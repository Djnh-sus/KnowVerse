// src/features/profile/notifications/notifications-realtime.js — Kênh realtime Thông báo, tự đồng bộ phạm vi Trường/Lớp & resync khi nối lại mạng/tab.
import { getMe, refreshSession } from '../../../app/session.js';
import { reloadScopes, setScope } from '../../../app/scope.js';
import { invalidateCache } from '../../../app/data-cache.js';
import { invalidateDataCache, loadForCurrentState } from '../../../app/study-data-adapter.js';
import { showToast, showActionToast } from '../../../ui/toast.js';
import {
  clearPendingRealtimeNotifications,
  getUnreadCount,
  markShownNotifId,
  notifyActiveNotifListener,
  refreshUnreadNotifications,
  updateNotifBadge,
  upsertRealtimeNotificationIntoCache,
} from './notifications-store.js';

const RESYNC_HIDDEN_THRESHOLD_MS = 60 * 1000;
const RESYNC_COOLDOWN_MS = 5 * 1000;
const ANNOUNCEMENT_DEDUPE_MS = 4000;
const MEMBERSHIP_REFRESH_DEBOUNCE_MS = 240;

let realtimeChannel = null;
let realtimeUserId = null;
let membershipRefreshTimer = 0;
let pendingMembershipHint = null;
let lastAnnouncementKey = '';
let lastAnnouncementAt = 0;
let hiddenAt = 0;
let lastResyncAt = 0;
let resyncListenersBound = false;

function triggerNotificationResync() {
  const me = getMe();
  if (!me?.id || !window.KV_SB || me.id !== realtimeUserId) return;
  const now = Date.now();
  if (now - lastResyncAt < RESYNC_COOLDOWN_MS) return;
  lastResyncAt = now;
  refreshUnreadNotifications(me, { announceReview: false }).catch(() => {});
}

function onBrowserOnline() {
  triggerNotificationResync();
}

function onDocumentVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    hiddenAt = Date.now();
  } else if (document.visibilityState === 'visible') {
    if (hiddenAt > 0 && Date.now() - hiddenAt >= RESYNC_HIDDEN_THRESHOLD_MS) {
      triggerNotificationResync();
    }
    hiddenAt = 0;
  }
}

function bindResyncListeners() {
  if (resyncListenersBound || typeof window === 'undefined') return;
  resyncListenersBound = true;
  window.addEventListener('online', onBrowserOnline);
  document.addEventListener('visibilitychange', onDocumentVisibilityChange);
}

function unbindResyncListeners() {
  if (!resyncListenersBound || typeof window === 'undefined') return;
  resyncListenersBound = false;
  hiddenAt = 0;
  window.removeEventListener('online', onBrowserOnline);
  document.removeEventListener('visibilitychange', onDocumentVisibilityChange);
}

function shouldDedupeAnnouncement(key) {
  const now = Date.now();
  if (key && key === lastAnnouncementKey && now - lastAnnouncementAt < ANNOUNCEMENT_DEDUPE_MS) {
    return true;
  }
  lastAnnouncementKey = key || '';
  lastAnnouncementAt = now;
  return false;
}

async function applyLiveMembershipRefresh(hint) {
  try {
    await refreshSession();
    await reloadScopes();
    invalidateDataCache();
    invalidateCache('', { namespace: 'class-posts' });
    loadForCurrentState({ force: true });
    window.KnowVersePortal?.refreshAccountOverlay?.();
  } catch (err) {
    console.warn('[KV_NOTIF] Không tự làm mới được phạm vi Trường/Lớp:', err?.message || err);
  }

  if (!hint?.targetScope?.type) return;
  const dedupeKey = `${hint.targetScope.type}:${hint.targetScope.id || ''}`;
  if (shouldDedupeAnnouncement(dedupeKey)) return;

  const text =
    hint.message ||
    (hint.targetScope.type === 'class'
      ? 'Bạn vừa được duyệt vào lớp mới. Phạm vi lớp đã sẵn sàng.'
      : 'Bạn vừa được duyệt vào trường mới. Phạm vi trường đã sẵn sàng.');

  showActionToast(text, {
    actionLabel: 'Chuyển ngay',
    duration: 8000,
    onAction: () => {
      setScope(hint.targetScope);
      if (window.KV_SHELL?.getActivePageId?.()) {
        window.KV_SHELL.closePage?.();
      }
    },
  });
}

function scheduleLiveMembershipRefresh(hint = null) {
  if (hint?.targetScope) {
    pendingMembershipHint = {
      ...(pendingMembershipHint || {}),
      ...hint,
      message: hint.message || pendingMembershipHint?.message || '',
    };
  }
  clearTimeout(membershipRefreshTimer);
  membershipRefreshTimer = window.setTimeout(() => {
    const snap = pendingMembershipHint;
    pendingMembershipHint = null;
    applyLiveMembershipRefresh(snap);
  }, MEMBERSHIP_REFRESH_DEBOUNCE_MS);
}

function announceIncomingNotificationToast(uid, row) {
  if (row.kind === 'review_result' && row.id) {
    markShownNotifId(uid, row.id);
    const msg = row.body ? `${row.title || 'Thông báo'}: "${row.body}"` : row.title;
    if (msg) showToast(msg, 4800);
    return;
  }
  if (row.title) {
    showToast(row.title, 3600);
  }
}

function handleNotificationInsert(uid, payload) {
  const row = payload?.new;
  if (!row) return;
  const nextRows = upsertRealtimeNotificationIntoCache(uid, row);
  if (!row.is_read) {
    updateNotifBadge(getUnreadCount() + 1);
  }
  if (nextRows) {
    notifyActiveNotifListener(nextRows);
  }

  const ref = row.link_ref && typeof row.link_ref === 'object' ? row.link_ref : null;
  if (row.kind === 'join_result' && ref?.approved === true && (ref.type === 'school' || ref.type === 'class')) {
    const targetId = ref.type === 'class' ? ref.class_id || null : ref.school_id || null;
    scheduleLiveMembershipRefresh({
      targetScope: { type: ref.type, id: targetId },
      message:
        row.title || (ref.type === 'class' ? 'Bạn đã được duyệt vào lớp mới.' : 'Bạn đã được duyệt vào trường mới.'),
    });
    return;
  }

  if (row.kind === 'class_post') {
    invalidateDataCache();
    invalidateCache('', { namespace: 'class-posts' });
  }

  if (!row.is_read) {
    announceIncomingNotificationToast(uid, row);
  }
}

function handleClassMemberInsert(payload) {
  const classId = payload?.new?.class_id || null;
  scheduleLiveMembershipRefresh(
    classId
      ? {
          targetScope: { type: 'class', id: classId },
          message: 'Bạn vừa được thêm vào một lớp học mới.',
        }
      : null
  );
}

function handleSchoolJoinUpdate(payload) {
  const row = payload?.new;
  if (row?.status === 'approved' && row.school_id) {
    scheduleLiveMembershipRefresh({
      targetScope: { type: 'school', id: row.school_id },
      message: 'Yêu cầu vào trường của bạn đã được duyệt.',
    });
  }
}

function handleClassJoinUpdate(payload) {
  const row = payload?.new;
  if (row?.status === 'approved' && row.class_id) {
    scheduleLiveMembershipRefresh({
      targetScope: { type: 'class', id: row.class_id },
      message: 'Yêu cầu vào lớp của bạn đã được duyệt.',
    });
  }
}

export function teardownRealtimeNotifications() {
  clearTimeout(membershipRefreshTimer);
  membershipRefreshTimer = 0;
  pendingMembershipHint = null;
  clearPendingRealtimeNotifications();
  unbindResyncListeners();
  if (realtimeChannel && window.KV_SB) {
    try {
      window.KV_SB.removeChannel(realtimeChannel);
    } catch {
      // Bỏ qua lỗi khi đóng kênh realtime
    }
  }
  realtimeChannel = null;
  realtimeUserId = null;
}

export function setupRealtimeNotifications(me) {
  const sb = window.KV_SB;
  if (!sb || !me?.id) {
    teardownRealtimeNotifications();
    return;
  }
  if (realtimeChannel && realtimeUserId === me.id) return;
  teardownRealtimeNotifications();
  realtimeUserId = me.id;
  bindResyncListeners();

  const ch = sb
    .channel(`kv-notifs-${me.id}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${me.id}`,
      },
      (payload) => handleNotificationInsert(me.id, payload)
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'class_members',
        filter: `student_id=eq.${me.id}`,
      },
      handleClassMemberInsert
    )
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'class_members',
        filter: `student_id=eq.${me.id}`,
      },
      () => scheduleLiveMembershipRefresh(null)
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'school_join_requests',
        filter: `user_id=eq.${me.id}`,
      },
      handleSchoolJoinUpdate
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'class_join_requests',
        filter: `user_id=eq.${me.id}`,
      },
      handleClassJoinUpdate
    )
    .subscribe((status) => {
      if (realtimeChannel !== ch || realtimeUserId !== me.id) return;
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        triggerNotificationResync();
      }
    });

  realtimeChannel = ch;
}
