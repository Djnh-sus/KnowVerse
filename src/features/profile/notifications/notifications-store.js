// src/features/profile/notifications/notifications-store.js — Trạng thái, bộ đệm SWR 0ms, bộ đệm realtime lạnh và truy vấn RPC cho Thông báo.
import { getMe } from '../../../app/session.js';
import { createScopedCache } from '../../../app/data-cache.js';
import { showToast } from '../../../ui/toast.js';

const NOTIF_CACHE_TTL_MS = 60 * 1000;
export const NOTIF_MAX_ITEMS = 50;

const notifCache = createScopedCache('notifications', {
  maxEntries: 1,
  ttlMs: NOTIF_CACHE_TTL_MS,
});

// Bộ đệm tạm các tin realtime đến khi hộp thư còn lạnh (chưa từng fetch danh sách đầy đủ)
const pendingRealtimeByUser = new Map();
// Lưu tổng số chưa đọc chính xác trả về từ RPC gộp 06y (khớp theo chữ ký danh sách) để tránh gọi vòng thứ 2
const summaryUnreadByUser = new Map();

// Cờ phiên phát hiện DB live chưa áp dụng migration 06y để fallback êm không báo lỗi
let summaryRpcUnavailable = false;
let markAllRpcUnavailable = false;

let unreadCount = 0;
let activeNotifListener = null;

function isMissingRpcError(err, fnName) {
  if (!err) return false;
  const code = String(err.code || '').toUpperCase();
  if (code === 'PGRST202' || code === '42883') return true;
  const msg = String(err.message || err.details || err.hint || '').toLowerCase();
  const target = String(fnName || '').toLowerCase();
  return msg.includes('could not find the function') || (Boolean(target) && msg.includes(target));
}

export function normalizeNotifRow(row) {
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

export function buildNotifSignature(rows) {
  if (!Array.isArray(rows) || !rows.length) return '0';
  return `${rows.length}:${rows.map((r) => `${r.id}:${r.is_read ? 1 : 0}`).join(',')}`;
}

export function getUnreadCount() {
  return unreadCount;
}

export function updateNotifBadge(count) {
  unreadCount = Math.max(0, Number(count) || 0);
  if (typeof window !== 'undefined') {
    window.KV_SHELL?.setNotifBadge?.(unreadCount);
  }
}

export function hasCachedNotifications(me = getMe()) {
  if (!me?.id) return false;
  return Boolean(notifCache.get(me.id, { touch: false }));
}

export function getCachedNotificationsEntry(uid, opts) {
  if (!uid) return null;
  return notifCache.get(uid, opts);
}

export function setCachedNotifications(uid, rows) {
  if (!uid) return;
  summaryUnreadByUser.delete(uid);
  notifCache.set(uid, rows);
}

export function clearPendingRealtimeNotifications() {
  pendingRealtimeByUser.clear();
  summaryUnreadByUser.clear();
}

export function setActiveNotifListener(fn) {
  activeNotifListener = typeof fn === 'function' ? fn : null;
}

export function clearActiveNotifListener(fn) {
  if (activeNotifListener === fn) {
    activeNotifListener = null;
  }
}

export function notifyActiveNotifListener(rows) {
  if (typeof activeNotifListener === 'function') {
    activeNotifListener(rows);
  }
}

export function readShownNotifIds(uid) {
  if (!uid) return new Set();
  try {
    const raw = localStorage.getItem(`kv_shown_review_notifs_${uid}`);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

export function saveShownNotifIds(uid, setObj) {
  if (!uid) return;
  try {
    const arr = Array.from(setObj).slice(-120);
    localStorage.setItem(`kv_shown_review_notifs_${uid}`, JSON.stringify(arr));
  } catch {
    // Bỏ qua nếu bộ nhớ trình duyệt bị khóa
  }
}

export function markShownNotifId(uid, notifId) {
  if (!uid || !notifId) return;
  const shown = readShownNotifIds(uid);
  shown.add(notifId);
  saveShownNotifIds(uid, shown);
}

function announceReviewToasts(uid, rows) {
  const shown = readShownNotifIds(uid);
  const freshReviews = rows.filter(
    (n) => n && !n.is_read && n.kind === 'review_result' && n.id && !shown.has(n.id)
  );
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
    return;
  }
  if (approvedList.length > 1) {
    showToast(`Bạn có ${approvedList.length} bài viết đã được duyệt. Xem tại mục Thông báo.`, 5200);
    return;
  }
  const latest = freshReviews[0];
  showToast(
    latest.body ? `${latest.title}: ${latest.body}` : latest.title || 'Có kết quả duyệt bài mới.',
    4800
  );
}

async function fetchNotificationsFromDb(sb, uid, limit = NOTIF_MAX_ITEMS) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || NOTIF_MAX_ITEMS, 200));
  const { data, error } = await sb
    .from('notifications')
    .select('id, kind, title, body, link_ref, is_read, created_at')
    .eq('user_id', uid)
    .order('created_at', { ascending: false })
    .range(0, Math.max(0, safeLimit - 1));

  if (error) return { rows: null, unreadCount: null, fromSummaryRpc: false, error };
  const rows = (Array.isArray(data) ? data : []).map(normalizeNotifRow).filter(Boolean).slice(0, safeLimit);
  return { rows, unreadCount: null, fromSummaryRpc: false, error: null };
}

async function fetchNotificationsSummaryFromDb(sb, uid, limit = NOTIF_MAX_ITEMS) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || NOTIF_MAX_ITEMS, 200));

  if (!summaryRpcUnavailable && typeof sb?.rpc === 'function') {
    const { data, error } = await sb.rpc('my_notifications_summary', { p_limit: safeLimit });
    if (!error) {
      const payload = data && typeof data === 'object' ? data : {};
      const rawRows = Array.isArray(payload.rows) ? payload.rows : [];
      const rows = rawRows.map(normalizeNotifRow).filter(Boolean).slice(0, safeLimit);
      const rawUnread = Number(payload.unread_count);
      const serverUnread = Number.isFinite(rawUnread) && rawUnread >= 0 ? Math.trunc(rawUnread) : null;
      return { rows, unreadCount: serverUnread, fromSummaryRpc: true, error: null };
    }
    if (!isMissingRpcError(error, 'my_notifications_summary')) {
      return { rows: null, unreadCount: null, fromSummaryRpc: false, error };
    }
    summaryRpcUnavailable = true;
  }

  return fetchNotificationsFromDb(sb, uid, safeLimit);
}

function mergePendingRealtimeRows(uid, dbRows, limit = NOTIF_MAX_ITEMS) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || NOTIF_MAX_ITEMS, 200));
  const pending = pendingRealtimeByUser.get(uid);
  if (!Array.isArray(pending) || !pending.length) {
    return { rows: dbRows, extraUnread: 0 };
  }
  pendingRealtimeByUser.delete(uid);

  const seen = new Set(dbRows.map((r) => r?.id).filter(Boolean));
  const extras = pending.filter((r) => r?.id && !seen.has(r.id));
  if (!extras.length) {
    return { rows: dbRows, extraUnread: 0 };
  }

  const extraUnread = extras.filter((r) => !r.is_read).length;
  const rows = [...extras, ...dbRows]
    .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime())
    .slice(0, safeLimit);
  return { rows, extraUnread };
}

export function fetchNotificationsDeduped(sb, uid, limit = NOTIF_MAX_ITEMS) {
  const safeLimit = Math.max(1, Math.min(Number(limit) || NOTIF_MAX_ITEMS, 200));
  return notifCache.fetchDeduped(
    uid,
    async () => {
      const res = await fetchNotificationsSummaryFromDb(sb, uid, safeLimit);
      if (res.error) throw res.error;
      const { rows, extraUnread } = mergePendingRealtimeRows(uid, res.rows || [], safeLimit);
      if (res.fromSummaryRpc && typeof res.unreadCount === 'number') {
        const localUnread = rows.filter((r) => !r.is_read).length;
        const exactUnread = Math.max(localUnread, res.unreadCount + extraUnread);
        summaryUnreadByUser.set(uid, {
          count: exactUnread,
          signature: buildNotifSignature(rows),
        });
        const currentUid = getMe()?.id;
        if (!currentUid || currentUid === uid) {
          updateNotifBadge(exactUnread);
        }
      } else {
        summaryUnreadByUser.delete(uid);
      }
      return rows;
    },
    { shouldCache: (val) => Array.isArray(val) }
  );
}

export async function resolveAccurateUnreadCount(sb, uid, rows, requestedLimit = NOTIF_MAX_ITEMS) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const cachedSummary = uid ? summaryUnreadByUser.get(uid) : null;
  if (cachedSummary && cachedSummary.signature === buildNotifSignature(safeRows)) {
    return cachedSummary.count;
  }

  const localUnread = safeRows.filter((r) => !r.is_read).length;
  if (safeRows.length < requestedLimit) {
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
    // Bỏ qua lỗi phụ khi đếm chính xác tổng chưa đọc
  }
  return localUnread;
}

export function upsertRealtimeNotificationIntoCache(uid, rawRow) {
  const row = normalizeNotifRow(rawRow);
  if (!uid || !row?.id) return null;
  summaryUnreadByUser.delete(uid);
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

export function setCachedNotificationsReadState(uid, idsSet, isRead) {
  if (!uid) return null;
  summaryUnreadByUser.delete(uid);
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

export function markCachedNotificationsRead(uid, idsSet) {
  return setCachedNotificationsReadState(uid, idsSet, true);
}

export async function markNotificationsReadOnServer(sb, ids) {
  const res = await sb.rpc('mark_notifications_read', { p_ids: ids });
  if (res?.error) throw res.error;
  return res;
}

export async function markAllNotificationsReadOnServer(sb, fallbackIds = null) {
  if (!markAllRpcUnavailable && typeof sb?.rpc === 'function') {
    const res = await sb.rpc('mark_all_notifications_read');
    if (!res?.error) return res;
    if (!isMissingRpcError(res.error, 'mark_all_notifications_read')) {
      throw res.error;
    }
    markAllRpcUnavailable = true;
  }
  const pIds = Array.isArray(fallbackIds) && fallbackIds.length > 0 ? fallbackIds : null;
  return markNotificationsReadOnServer(sb, pIds);
}

export async function refreshUnreadNotifications(me, { announceReview = false } = {}) {
  const sb = typeof window !== 'undefined' ? window.KV_SB : null;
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
    notifyActiveNotifListener(rows);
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
