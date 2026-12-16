// src/features/settings/notification-prefs-service.js — Trạng thái và RPC thuần cho tuỳ chọn thông báo (web/email/push) + thông báo trên thiết bị; không đụng DOM, không toast.
import { getMe } from '../../app/session.js';
import {
  getDevicePushState,
  enableDevicePush,
  disableDevicePush,
} from '../../app/push-client.js';

const DEFAULT_NOTIF_PREFS = {
  web: { review_result: true, class_posts: true, join_requests: true },
  email: { review_result: true, class_posts: true, join_requests: true },
  push: { review_result: true, class_posts: true, join_requests: true },
};

/** Các công tắc hiển thị trên giao diện (email chỉ có một công tắc gộp). */
export const NOTIF_ITEMS = [
  { channel: 'web', key: 'review_result' },
  { channel: 'web', key: 'class_posts' },
  { channel: 'web', key: 'join_requests' },
  { channel: 'email', key: 'review_result' },
];

const NOTIF_CHANNELS = ['web', 'email', 'push'];

let cachedPrefsUserId = null;
let cachedPrefs = structuredClone(DEFAULT_NOTIF_PREFS);
let remoteSyncedUserId = null;
let remoteSyncInFlightUid = null;

/**
 * Khóa localStorage lưu tuỳ chọn thông báo theo người dùng.
 * @param {string|null} uid
 * @returns {string}
 */
function notifStorageKey(uid) {
  return `kv_notif_prefs_${uid || 'guest'}`;
}

/**
 * Ghi bản tuỳ chọn hiện tại vào localStorage (lỗi bộ nhớ bị bỏ qua).
 * @param {string|null} uid
 */
function persistLocalPrefs(uid) {
  try {
    localStorage.setItem(notifStorageKey(uid), JSON.stringify(cachedPrefs));
  } catch {
    // Bỏ qua lỗi ghi bộ nhớ cục bộ
  }
}

/**
 * Gộp dữ liệu từ máy chủ vào bản cache theo từng kênh.
 * @param {object} data
 */
function mergeRemotePrefs(data) {
  for (const channel of NOTIF_CHANNELS) {
    if (data[channel]) cachedPrefs[channel] = { ...cachedPrefs[channel], ...data[channel] };
  }
}

/**
 * Đọc tuỳ chọn đã lưu cục bộ, nạp vào cache và trả về.
 * @param {string|null} uid
 * @returns {object}
 */
function loadLocalNotifPrefs(uid) {
  const next = structuredClone(DEFAULT_NOTIF_PREFS);
  try {
    const saved = localStorage.getItem(notifStorageKey(uid));
    if (saved) {
      const parsed = JSON.parse(saved);
      for (const channel of NOTIF_CHANNELS) {
        if (parsed?.[channel]) next[channel] = { ...next[channel], ...parsed[channel] };
      }
    }
  } catch {
    // Bỏ qua lỗi đọc bộ nhớ cục bộ
  }
  cachedPrefsUserId = uid || 'guest';
  cachedPrefs = next;
  return next;
}

/**
 * Lấy tuỳ chọn thông báo của một người dùng (đọc cache, đổi người thì nạp lại từ localStorage).
 * @param {string|null} uid
 * @returns {object}
 */
export function getNotifPrefs(uid) {
  const key = uid || 'guest';
  if (cachedPrefsUserId !== key) return loadLocalNotifPrefs(uid);
  return cachedPrefs;
}

/**
 * Tuỳ chọn thông báo của người dùng đang đăng nhập.
 * @returns {object}
 */
export function getCurrentNotifPrefs() {
  return getNotifPrefs(getMe()?.id || null);
}

/**
 * Giá trị bật/tắt của một công tắc (công tắc email gộp review_result và class_posts).
 * @param {object} prefs
 * @param {{ channel: string, key: string }} item
 * @returns {boolean}
 */
export function isNotifItemOn(prefs, item) {
  if (item.channel === 'email' && item.key === 'review_result') {
    return prefs.email?.review_result !== false || prefs.email?.class_posts !== false;
  }
  return prefs[item.channel]?.[item.key] !== false;
}

/**
 * Tóm tắt số mục thông báo đang bật để hiển thị dưới tiêu đề nhóm.
 * @param {object} prefs
 * @returns {string}
 */
export function summarizeNotifPrefs(prefs) {
  const onCount = NOTIF_ITEMS.filter((item) => isNotifItemOn(prefs, item)).length;
  if (onCount === 0) return 'Đã tắt tất cả thông báo';
  if (onCount === NOTIF_ITEMS.length) return 'Đang bật tất cả thông báo';
  return `Đang bật ${onCount}/${NOTIF_ITEMS.length} mục thông báo`;
}

/**
 * Đồng bộ tuỳ chọn từ máy chủ (mỗi người dùng chỉ một lần, không gọi chồng).
 * @param {(prefs: object) => void} [onUpdate] Gọi khi cache vừa được cập nhật từ máy chủ.
 */
export function syncRemoteNotifPrefs(onUpdate) {
  const uid = getMe()?.id || null;
  const sb = window.KV_SB;
  if (!sb || !uid || remoteSyncedUserId === uid || remoteSyncInFlightUid === uid) return;

  remoteSyncInFlightUid = uid;
  sb.rpc('my_notification_prefs')
    .then(({ data, error }) => {
      if (error || !data || typeof data !== 'object') return;
      remoteSyncedUserId = uid;
      mergeRemotePrefs(data);
      persistLocalPrefs(uid);
      onUpdate?.(cachedPrefs);
    })
    .catch(() => {})
    .finally(() => {
      if (remoteSyncInFlightUid === uid) remoteSyncInFlightUid = null;
    });
}

/**
 * Lưu một công tắc thông báo: cập nhật cache + localStorage ngay, rồi đẩy lên máy chủ.
 * @param {string} channel 'web' | 'email' | 'push'
 * @param {string} key
 * @param {boolean} nextVal
 * @param {(prefs: object) => void} [onUpdate] Gọi ngay sau khi cập nhật cục bộ và sau khi nhận kết quả từ máy chủ.
 * @returns {Promise<'remote'|'local'>} Nơi đã lưu thành công.
 */
export async function saveNotifPref(channel, key, nextVal, onUpdate) {
  const uid = getMe()?.id || null;
  const prefs = getNotifPrefs(uid);
  const boolVal = Boolean(nextVal);
  if (!prefs[channel]) prefs[channel] = {};
  // Kênh email chỉ có một công tắc nên bật/tắt chung cả ba loại tin
  const patchPayload =
    channel === 'email'
      ? { review_result: boolVal, class_posts: boolVal, join_requests: boolVal }
      : { [key]: boolVal };
  Object.assign(prefs[channel], patchPayload);
  onUpdate?.(prefs);

  try {
    localStorage.setItem(notifStorageKey(uid), JSON.stringify(prefs));
  } catch {
    // Bỏ qua lỗi ghi bộ nhớ cục bộ
  }

  const sb = window.KV_SB;
  if (!sb || !uid) return 'local';
  const { data, error } = await sb.rpc('update_notification_prefs', {
    p_prefs: { [channel]: patchPayload },
  });
  if (error) return 'local';
  if (data && typeof data === 'object') {
    mergeRemotePrefs(data);
    onUpdate?.(cachedPrefs);
  }
  return 'remote';
}

/**
 * Trạng thái thông báo trên thiết bị này dạng dữ liệu thuần để giao diện tự vẽ.
 * @returns {Promise<{ disabled: boolean, checked: boolean, desc: string }>}
 */
export async function readDevicePushView() {
  const st = await getDevicePushState();

  if (!st.supported) {
    return {
      disabled: true,
      checked: false,
      desc: 'Trình duyệt này chưa hỗ trợ nhận thông báo trên thiết bị.',
    };
  }
  if (!st.configured) {
    return {
      disabled: true,
      checked: false,
      desc: 'Tính năng thông báo trên thiết bị hiện chưa mở.',
    };
  }

  let desc = 'Nhận tin bài tập và kết quả duyệt ngay khi không mở trang.';
  if (st.subscribed) {
    desc = 'Đang bật. Thông báo bài tập và kết quả duyệt sẽ hiện ngay trên máy này.';
  } else if (st.permission === 'denied') {
    desc = 'Trình duyệt đang chặn thông báo. Bật lại quyền ở thanh địa chỉ.';
  }
  return { disabled: false, checked: Boolean(st.subscribed), desc };
}

/**
 * Chuyển mã lỗi bật thông báo thành câu thông báo cho người dùng.
 * @param {string} code
 * @returns {{ message: string, duration?: number }}
 */
function describeEnablePushFailure(code) {
  if (code === 'permission_denied') {
    return { message: 'Trình duyệt đang chặn thông báo. Hãy bật lại quyền ở thanh địa chỉ.', duration: 4200 };
  }
  if (code === 'permission_dismissed') return { message: 'Bạn chưa cấp quyền hiển thị thông báo trên thiết bị này.' };
  if (code === 'vapid_not_configured') return { message: 'Tính năng thông báo trên thiết bị hiện chưa sẵn sàng.' };
  if (code === 'unsupported') return { message: 'Trình duyệt hoặc thiết bị này chưa hỗ trợ nhận thông báo.' };
  return { message: 'Chưa thể bật thông báo lúc này.' };
}

/**
 * Bật hoặc tắt thông báo trên thiết bị này.
 * @param {boolean} nextVal
 * @returns {Promise<{ ok: boolean, message: string, duration?: number }>}
 */
export async function setDevicePush(nextVal) {
  const sb = window.KV_SB;
  if (!sb || !getMe()?.id) return { ok: false, message: 'Bạn cần đăng nhập để bật thông báo.' };

  try {
    if (!nextVal) {
      await disableDevicePush(sb);
      return { ok: true, message: 'Đã tắt thông báo trên thiết bị này.' };
    }
    const res = await enableDevicePush(sb);
    if (!res.ok) return { ok: false, ...describeEnablePushFailure(res.error) };
    return { ok: true, message: 'Đã bật thông báo trên thiết bị này.' };
  } catch {
    return { ok: false, message: 'Chưa thể cập nhật thông báo lúc này.' };
  }
}
