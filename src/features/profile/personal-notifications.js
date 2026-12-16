// src/features/profile/personal-notifications.js — Quản lý thông báo realtime, tự đồng bộ phạm vi Trường/Lớp tức thì, cache SWR 0ms & trang "Thông báo".
import { isMissingSchemaError } from '../../app/capabilities.js';
import { getMe, refreshSession, dedupeMyStudentClasses } from '../../app/session.js';
import { reloadScopes, setScope } from '../../app/scope.js';
import { createScopedCache, invalidateCache } from '../../app/data-cache.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../ui/dom.js';
import { openShellPage } from '../../ui/shell/full-page.js';
import { showToast, showActionToast } from '../../ui/toast.js';

const NOTIF_CACHE_TTL_MS = 60 * 1000;
const NOTIF_MAX_ITEMS = 50;
const RESYNC_HIDDEN_THRESHOLD_MS = 60 * 1000;
const RESYNC_COOLDOWN_MS = 5 * 1000;

const notifCache = createScopedCache('notifications', {
  maxEntries: 1,
  ttlMs: NOTIF_CACHE_TTL_MS,
});

// Bộ đệm tạm các tin realtime đến khi hộp thư còn lạnh (chưa từng fetch danh sách đầy đủ)
const pendingRealtimeByUser = new Map();

let unreadCount = 0;
let realtimeChannel = null;
let realtimeUserId = null;
let membershipRefreshTimer = 0;
let pendingMembershipHint = null;
let lastAnnouncementKey = '';
let lastAnnouncementAt = 0;
let activeNotifListener = null;
let hiddenAt = 0;
let lastResyncAt = 0;
let resyncListenersBound = false;

function normalizeNotifRow(row) {
  if (!row || typeof row !== 'object') return null;
  return {
    id: row.id,
    kind: row.kind || null,
    title: row.title || '',
    body: row.body || '',
    link_ref: row.link_ref && typeof row.link_ref === 'object' ? row.link_ref : null,
    is_read: Boolean(row.is_read),
    created_at: row.created_at || null,
  };
}

function buildNotifSignature(rows) {
  if (!Array.isArray(rows) || !rows.length) return '0';
  return `${rows.length}:${rows.map((r) => `${r.id}:${r.is_read ? 1 : 0}`).join(',')}`;
}

export function getUnreadCount() {
  return unreadCount;
}

export function updateNotifBadge(count) {
  unreadCount = Math.max(0, Number(count) || 0);
  window.KV_SHELL?.setNotifBadge?.(unreadCount);
}

export function hasCachedNotifications(me = getMe()) {
  if (!me?.id) return false;
  return Boolean(notifCache.get(me.id, { touch: false }));
}

function readShownNotifIds(uid) {
  if (!uid) return new Set();
  try {
    const raw = localStorage.getItem(`kv_shown_review_notifs_${uid}`);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveShownNotifIds(uid, setObj) {
  if (!uid) return;
  try {
    const arr = Array.from(setObj).slice(-120);
    localStorage.setItem(`kv_shown_review_notifs_${uid}`, JSON.stringify(arr));
  } catch {
    // Bỏ qua nếu bộ nhớ bị khóa
  }
}

function announceReviewToasts(uid, rows) {
  const shown = readShownNotifIds(uid);
  const freshReviews = rows.filter((n) => n && !n.is_read && n.kind === 'review_result' && n.id && !shown.has(n.id));
  if (!freshReviews.length) return;

  freshReviews.forEach((n) => shown.add(n.id));
  saveShownNotifIds(uid, shown);

  const approvedList = freshReviews.filter(
    (n) => n.link_ref?.approved === true || String(n.title || '').includes('đã được duyệt')
  );
  if (approvedList.length === 1) {
    const postTitle = String(approvedList[0].body || '').trim();
    showToast(
      postTitle
        ? `Bài "${postTitle}" đã được duyệt. Xem chi tiết tại mục Thông báo.`
        : 'Bài viết đã được duyệt. Xem chi tiết tại mục Thông báo.',
      5200
    );
  } else if (approvedList.length > 1) {
    showToast(`Bạn có ${approvedList.length} bài viết đã được duyệt. Xem tại mục Thông báo.`, 5200);
  } else {
    const latest = freshReviews[0];
    showToast(
      latest.body ? `${latest.title}: ${latest.body}` : latest.title || 'Có kết quả duyệt bài mới.',
      4800
    );
  }
}

async function fetchNotificationsFromDb(sb, uid, limit = NOTIF_MAX_ITEMS) {
  const { data, error } = await sb
    .from('notifications')
    .select('id, kind, title, body, link_ref, is_read, created_at')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .range(0, Math.max(0, limit - 1));

  if (error) return { rows: null, error };
  const rows = (Array.isArray(data) ? data : []).map(normalizeNotifRow).filter(Boolean).slice(0, NOTIF_MAX_ITEMS);
  return { rows, error: null };
}

function mergePendingRealtimeRows(uid, dbRows) {
  const pending = pendingRealtimeByUser.get(uid);
  if (!Array.isArray(pending) || !pending.length) return dbRows;
  pendingRealtimeByUser.delete(uid);

  const seen = new Set(dbRows.map((r) => r?.id).filter(Boolean));
  const extras = pending.filter((r) => r?.id && !seen.has(r.id));
  if (!extras.length) return dbRows;

  return [...extras, ...dbRows]
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
    .slice(0, NOTIF_MAX_ITEMS);
}

function fetchNotificationsDeduped(sb, uid) {
  return notifCache.fetchDeduped(
    uid,
    async () => {
      const res = await fetchNotificationsFromDb(sb, uid, NOTIF_MAX_ITEMS);
      if (res.error) throw res.error;
      return mergePendingRealtimeRows(uid, res.rows || []);
    },
    { shouldCache: (val) => Array.isArray(val) }
  );
}

async function resolveAccurateUnreadCount(sb, uid, rows, requestedLimit = NOTIF_MAX_ITEMS) {
  const localUnread = rows.filter((r) => !r.is_read).length;
  if (rows.length < requestedLimit || localUnread < requestedLimit) {
    return localUnread;
  }
  try {
    const { count, error } = await sb
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', uid)
      .eq('is_read', false);
    if (!error && typeof count === 'number') {
      return Math.max(localUnread, count);
    }
  } catch {
    // Bỏ qua lỗi phụ
  }
  return localUnread;
}

export async function refreshUnreadNotifications(me, { announceReview = false } = {}) {
  const sb = window.KV_SB;
  if (!sb || !me?.id) {
    updateNotifBadge(0);
    return [];
  }

  let rows = null;
  try {
    rows = await fetchNotificationsDeduped(sb, me.id);
  } catch {
    rows = null;
  }

  if (Array.isArray(rows)) {
    const totalUnread = await resolveAccurateUnreadCount(sb, me.id, rows, NOTIF_MAX_ITEMS);
    updateNotifBadge(totalUnread);
    if (typeof activeNotifListener === 'function') {
      activeNotifListener(rows);
    }
    if (announceReview && rows.length > 0) {
      announceReviewToasts(me.id, rows);
    }
    return rows;
  }

  updateNotifBadge(0);
  return [];
}

export function preloadNotificationsIfNeeded(me = getMe()) {
  if (!me?.id) return Promise.resolve();
  const cached = notifCache.get(me.id, { touch: false });
  if (cached && !cached.isStale) return Promise.resolve(cached.value);
  return refreshUnreadNotifications(me, { announceReview: false });
}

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

export function teardownRealtimeNotifications() {
  clearTimeout(membershipRefreshTimer);
  membershipRefreshTimer = 0;
  pendingMembershipHint = null;
  pendingRealtimeByUser.clear();
  unbindResyncListeners();
  if (realtimeChannel && window.KV_SB) {
    try {
      window.KV_SB.removeChannel(realtimeChannel);
    } catch {
      // Bỏ qua
    }
  }
  realtimeChannel = null;
  realtimeUserId = null;
}

function shouldDedupeAnnouncement(key) {
  const now = Date.now();
  if (key && key === lastAnnouncementKey && now - lastAnnouncementAt < 4000) {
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
  }, 240);
}

function upsertRealtimeNotificationIntoCache(uid, rawRow) {
  const row = normalizeNotifRow(rawRow);
  if (!uid || !row?.id) return null;
  const existing = notifCache.get(uid, { touch: false });
  if (!existing || !Array.isArray(existing.value)) {
    // Hộp thư còn lạnh (chưa từng fetch danh sách đầy đủ): không tạo cache tươi 60s chỉ có 1 phần tử [row]
    const prevPending = Array.isArray(pendingRealtimeByUser.get(uid)) ? pendingRealtimeByUser.get(uid) : [];
    const nextPending = [row, ...prevPending.filter((item) => item && item.id !== row.id)].slice(0, NOTIF_MAX_ITEMS);
    pendingRealtimeByUser.set(uid, nextPending);
    return null;
  }
  const filtered = existing.value.filter((item) => item && item.id !== row.id);
  const nextRows = [row, ...filtered].slice(0, NOTIF_MAX_ITEMS);
  notifCache.set(uid, nextRows);
  return nextRows;
}

function setCachedNotificationsReadState(uid, idsSet, isRead) {
  if (!uid) return null;
  const existing = notifCache.get(uid, { touch: false });
  if (!existing || !Array.isArray(existing.value)) return null;
  const nextRows = existing.value.map((item) => {
    if (!item) return item;
    if (!idsSet || idsSet.has(item.id)) {
      return item.is_read === isRead ? item : { ...item, is_read: isRead };
    }
    return item;
  });
  notifCache.set(uid, nextRows);
  return nextRows;
}

function markCachedNotificationsRead(uid, idsSet) {
  return setCachedNotificationsReadState(uid, idsSet, true);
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
      (payload) => {
        const row = payload?.new;
        if (!row) return;
        const nextRows = upsertRealtimeNotificationIntoCache(me.id, row);
        if (!row.is_read) {
          updateNotifBadge(unreadCount + 1);
        }
        if (nextRows && typeof activeNotifListener === 'function') {
          activeNotifListener(nextRows);
        }

        const ref = row.link_ref && typeof row.link_ref === 'object' ? row.link_ref : null;
        if (row.kind === 'join_result' && ref?.approved === true && (ref.type === 'school' || ref.type === 'class')) {
          const targetId = ref.type === 'class' ? ref.class_id || null : ref.school_id || null;
          scheduleLiveMembershipRefresh({
            targetScope: { type: ref.type, id: targetId },
            message: row.title || (ref.type === 'class' ? 'Bạn đã được duyệt vào lớp mới.' : 'Bạn đã được duyệt vào trường mới.'),
          });
          return;
        }

        if (row.kind === 'class_post') {
          invalidateDataCache();
          invalidateCache('', { namespace: 'class-posts' });
        }

        if (!row.is_read) {
          if (row.kind === 'review_result' && row.id) {
            const shown = readShownNotifIds(me.id);
            shown.add(row.id);
            saveShownNotifIds(me.id, shown);
            const msg = row.body ? `${row.title || 'Thông báo'}: "${row.body}"` : row.title;
            if (msg) showToast(msg, 4800);
          } else if (row.title) {
            showToast(row.title, 3600);
          }
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'class_members',
        filter: `student_id=eq.${me.id}`,
      },
      (payload) => {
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
    )
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'class_members',
        filter: `student_id=eq.${me.id}`,
      },
      () => {
        scheduleLiveMembershipRefresh(null);
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'school_join_requests',
        filter: `user_id=eq.${me.id}`,
      },
      (payload) => {
        const row = payload?.new;
        if (row?.status === 'approved' && row.school_id) {
          scheduleLiveMembershipRefresh({
            targetScope: { type: 'school', id: row.school_id },
            message: 'Yêu cầu vào trường của bạn đã được duyệt.',
          });
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'class_join_requests',
        filter: `user_id=eq.${me.id}`,
      },
      (payload) => {
        const row = payload?.new;
        if (row?.status === 'approved' && row.class_id) {
          scheduleLiveMembershipRefresh({
            targetScope: { type: 'class', id: row.class_id },
            message: 'Yêu cầu vào lớp của bạn đã được duyệt.',
          });
        }
      }
    )
    .subscribe((status) => {
      if (realtimeChannel !== ch || realtimeUserId !== me.id) return;
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
        triggerNotificationResync();
      }
    });
  realtimeChannel = ch;
}

function handleNotificationNavigation(ref, { modal, hasClasses, switchToClassPosts, redraw }) {
  if (!ref?.type) {
    redraw();
    return;
  }
  if (ref.type === 'review') {
    modal.close(true);
    window.KV_MANAGE?.open?.('review');
  } else if (ref.type === 'class_requests') {
    modal.close(true);
    window.KV_MANAGE?.open?.('classes');
  } else if (ref.type === 'class_post') {
    if (hasClasses) {
      switchToClassPosts();
    } else {
      modal.close(true);
      window.KV_MANAGE?.open?.('classes');
    }
  } else if (ref.type === 'class') {
    if (hasClasses && ref.approved) {
      switchToClassPosts();
    } else {
      modal.close(true);
      window.KV_ONBOARDING?.openJoinDialog?.('class');
    }
  } else if (ref.type === 'school_requests') {
    modal.close(true);
    window.KV_MANAGE?.open?.('school');
  } else if (ref.type === 'revision' && ref.contribution_id) {
    modal.close(true);
    window.KV_MY_POSTS?.openModal?.(ref.contribution_id);
  } else if (ref.type === 'school') {
    modal.close(true);
    window.KV_ONBOARDING?.openJoinDialog?.('school');
  } else {
    redraw();
  }
}

function buildNotificationCard(item, ctx) {
  const ref = item.link_ref && typeof item.link_ref === 'object' ? item.link_ref : null;
  const openNotif = () => {
    if (!item.is_read) {
      item.is_read = true;
      markCachedNotificationsRead(ctx.me?.id, new Set([item.id]));
      updateNotifBadge(unreadCount - 1);
      ctx.syncTabs?.();
      ctx.syncMarkBar?.();
      Promise.resolve(ctx.sb.rpc('mark_notifications_read', { p_ids: [item.id] }))
        .then((res) => {
          if (res?.error) throw res.error;
        })
        .catch(() => {
          item.is_read = false;
          setCachedNotificationsReadState(ctx.me?.id, new Set([item.id]), false);
          updateNotifBadge(unreadCount + 1);
          ctx.syncTabs?.();
          ctx.onReadStateChanged?.();
          showToast('Không thể cập nhật trạng thái đã đọc. Vui lòng thử lại.');
        });
    }
    handleNotificationNavigation(ref, ctx);
  };

  return h(
    'div',
    {
      className: 'kv-app-card',
      role: 'button',
      tabindex: '0',
      style: {
        cursor: 'pointer',
        ...(!item.is_read ? { borderColor: 'rgba(255,255,255,0.42)' } : {}),
      },
      onClick: openNotif,
      onKeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openNotif();
        }
      },
    },
    h(
      'div',
      { className: 'kv-q-head is-single-action is-align-top' },
      h('strong', null, item.title || 'Thông báo'),
      h(
        'div',
        { className: 'kv-pill-row' },
        !item.is_read ? h('span', { className: 'kv-review-pill is-warn' }, 'Mới') : null,
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(item.created_at))
      )
    ),
    item.body ? h('p', { className: 'kv-app-desc', style: { marginTop: '4px' } }, item.body) : null
  );
}

function renderNotificationList(listHost, allRows, query, ctx) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const rows = q
    ? allRows.filter((n) => `${n.title || ''} ${n.body || ''}`.toLowerCase().includes(q))
    : allRows;

  if (!rows.length) {
    listHost.appendChild(
      renderStateBox('empty', q ? 'Không có thông báo nào khớp từ khóa.' : 'Bạn chưa có thông báo nào.')
    );
    return;
  }

  rows.forEach((n) => listHost.appendChild(buildNotificationCard(n, ctx)));
}

/**
 * Dựng giao diện tab Thông báo:
 * - Nếu đã có cache (kể cả stale): vẽ đồng bộ tức thì 0ms (không trả Promise, không hiện loader); nếu stale thì âm thầm revalidate nền.
 * - Nếu chưa có cache (cold): trả Promise tải dữ liệu và để full-page.js giữ 1 lớp loader 12 chấm duy nhất.
 */
export function renderNotificationsTab(ctx) {
  const { sb, me, host, ws, syncTabs, setTabCleanup } = ctx;
  let notifFilter = '';
  let allRows = [];
  let lastSig = '';
  let disposed = false;

  const markBarSlot = h('div', { style: { display: 'flex', justifyContent: 'flex-end' }, hidden: true });
  const listHost = h('div', { className: 'kv-app-stack' });

  const syncMarkBar = () => {
    clearEl(markBarSlot);
    const unreadIds = allRows.filter((r) => !r.is_read).map((r) => r.id);
    if (!unreadIds.length) {
      markBarSlot.hidden = true;
      return;
    }
    markBarSlot.hidden = false;
    markBarSlot.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: async () => {
            const idsToMark = allRows.filter((r) => !r.is_read).map((r) => r.id);
            if (!idsToMark.length) return;
            const prevSnapshot = allRows.map((r) => ({ ...r }));
            const prevUnread = unreadCount;
            allRows = allRows.map((r) => (r.is_read ? r : { ...r, is_read: true }));
            lastSig = buildNotifSignature(allRows);
            markCachedNotificationsRead(me.id, null);
            updateNotifBadge(0);
            syncTabs?.();
            syncMarkBar();
            redraw();

            let mErr = null;
            try {
              const { error } = await sb.rpc('mark_notifications_read', { p_ids: idsToMark });
              mErr = error || null;
            } catch (err) {
              mErr = err;
            }
            if (mErr) {
              allRows = prevSnapshot;
              lastSig = buildNotifSignature(allRows);
              notifCache.set(me.id, prevSnapshot);
              updateNotifBadge(Math.max(prevUnread, allRows.filter((r) => !r.is_read).length));
              syncTabs?.();
              if (!disposed && host.isConnected) {
                syncMarkBar();
                redraw();
              }
              showToast('Không thể đánh dấu đã đọc. Vui lòng kiểm tra mạng và thử lại.');
              return;
            }
            showToast('Đã đánh dấu tất cả là đã đọc.');
          },
        },
        'Đánh dấu đã đọc tất cả'
      )
    );
  };

  const onReadStateChanged = () => {
    lastSig = buildNotifSignature(allRows);
    if (!disposed && host.isConnected) {
      syncMarkBar();
      redraw();
    }
  };

  const redraw = () =>
    renderNotificationList(listHost, allRows, notifFilter, {
      ...ctx,
      redraw,
      syncMarkBar,
      onReadStateChanged,
    });

  const mountRows = (rows) => {
    allRows = (Array.isArray(rows) ? rows : []).map((r) => ({ ...r }));
    lastSig = buildNotifSignature(allRows);
    clearEl(host);
    host.append(markBarSlot, listHost);
    syncMarkBar();
    redraw();
  };

  const listener = (nextRows) => {
    if (disposed || !host.isConnected) return;
    const nextSig = buildNotifSignature(nextRows);
    if (nextSig === lastSig) return;
    mountRows(nextRows);
  };
  activeNotifListener = listener;
  setTabCleanup?.(() => {
    disposed = true;
    if (activeNotifListener === listener) {
      activeNotifListener = null;
    }
  });

  ws.setTopBar({
    title: 'Thông báo',
    searchPlaceholder: 'Tìm thông báo theo tiêu đề hoặc nội dung...',
    debounceMs: 120,
    onSearch: (q) => {
      notifFilter = q || '';
      redraw();
    },
  });

  if (!sb || !me?.id) {
    clearEl(host);
    host.appendChild(renderStateBox('empty', 'Chưa có thông báo nào.'));
    return;
  }

  const cachedEntry = notifCache.get(me.id);
  if (cachedEntry && Array.isArray(cachedEntry.value)) {
    mountRows(cachedEntry.value);
    if (cachedEntry.isStale) {
      fetchNotificationsDeduped(sb, me.id)
        .then(async (freshRows) => {
          if (!Array.isArray(freshRows)) return;
          const totalUnread = await resolveAccurateUnreadCount(sb, me.id, freshRows, NOTIF_MAX_ITEMS);
          updateNotifBadge(totalUnread);
          syncTabs?.();
          if (disposed || !host.isConnected) return;
          const nextSig = buildNotifSignature(freshRows);
          if (nextSig !== lastSig) {
            mountRows(freshRows);
          }
        })
        .catch(() => {});
    }
    return;
  }

  // Cold load: đi chung fetchDeduped với refreshUnreadNotifications để không bắn 2 request song song;
  // không vẽ thêm renderStateBox('loading') vì full-page.js đang giữ loader 12 chấm duy nhất.
  return (async () => {
    let rows = null;
    try {
      rows = await fetchNotificationsDeduped(sb, me.id);
    } catch (err) {
      if (disposed) return;
      clearEl(host);
      host.appendChild(
        renderStateBox(
          isMissingSchemaError(err) ? 'empty' : 'error',
          isMissingSchemaError(err)
            ? 'Hộp thư thông báo hiện chưa mở trên máy chủ.'
            : 'Không tải được thông báo.'
        )
      );
      return;
    }

    if (disposed) return;
    const safeRows = Array.isArray(rows) ? rows : [];
    const totalUnread = await resolveAccurateUnreadCount(sb, me.id, safeRows, NOTIF_MAX_ITEMS);
    if (disposed) return;
    updateNotifBadge(totalUnread);
    syncTabs?.();
    mountRows(safeRows);
  })();
}

/**
 * Mở trang Thông báo toàn màn hình trực tiếp (nhẹ, không kéo personal-hub/profile-page/editor-modal).
 * @param {{ isNavCurrent?: () => boolean }} [opts]
 */
export function openNotificationsPage({ isNavCurrent = null } = {}) {
  if (isNavCurrent && !isNavCurrent()) return;
  const sb = window.KV_SB;
  const me = getMe();
  if (!me) return;

  const hasClasses = dedupeMyStudentClasses(me).length > 0;
  const skipLoader = hasCachedNotifications(me);

  return openShellPage({
    id: 'notifications',
    dockKey: 'notifications',
    title: 'Thông báo',
    loadLabel: 'Đang tải thông báo...',
    skipLoader,
    render(pageCtx) {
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

      return renderNotificationsTab({
        sb,
        me,
        host: cardHost,
        ws: pageCtx.ws,
        modal: pageCtx.modal,
        hasClasses,
        syncTabs: () => updateNotifBadge(getUnreadCount()),
        switchToClassPosts: () => window.KV_PERSONAL?.openClasses?.(),
        setTabCleanup: (fn) => {
          tabCleanup = fn;
        },
      });
    },
  });
}
