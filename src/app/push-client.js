// src/app/push-client.js — Đăng ký Service Worker, quản lý vòng đời Web Push thiết bị và kích hoạt hàng đợi /api/push.

const PUSH_OWNER_UID_KEY = 'kv_push_owner_uid';

let swRegistrationPromise = null;
let cachedPublicKey = undefined;
let cachedVapidStatus = 'unknown'; // 'unknown' | 'configured' | 'unconfigured'
let pushFlushInFlight = false;
let accountSyncInFlightUid = null;
let accountSyncInFlightPromise = null;

// PostgrestFilterBuilder chỉ có .then (không có .catch); luôn bọc try/catch cho RPC best-effort
async function runBestEffortRpc(sb, fnName, params) {
  if (!sb?.rpc) return null;
  try {
    return await sb.rpc(fnName, params);
  } catch {
    return null;
  }
}

function readPushOwnerUid() {
  try {
    return String(localStorage.getItem(PUSH_OWNER_UID_KEY) || '').trim();
  } catch {
    return '';
  }
}

function writePushOwnerUid(uid) {
  const clean = String(uid || '').trim();
  if (!clean) return;
  try {
    localStorage.setItem(PUSH_OWNER_UID_KEY, clean);
  } catch {
    // Bỏ qua nếu localStorage bị chặn
  }
}

function clearPushOwnerUid() {
  try {
    localStorage.removeItem(PUSH_OWNER_UID_KEY);
  } catch {
    // Bỏ qua nếu localStorage bị chặn
  }
}

async function resolveCurrentUserId(sb, explicitUid = null) {
  const direct = String(explicitUid || (typeof window !== 'undefined' ? window.KV_ME?.id : '') || '').trim();
  if (direct) return direct;
  try {
    const { data } = (await sb?.auth?.getUser?.()) || {};
    return String(data?.user?.id || '').trim();
  } catch {
    return '';
  }
}

function extractSubscriptionKeys(sub) {
  const jsonSub = sub?.toJSON ? sub.toJSON() : null;
  return {
    endpoint: jsonSub?.endpoint || sub?.endpoint || '',
    p256dh: jsonSub?.keys?.p256dh || '',
    auth: jsonSub?.keys?.auth || '',
  };
}

export function isPushSupported() {
  return (
    typeof window !== 'undefined' &&
    window.location?.protocol !== 'file:' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function urlBase64ToUint8Array(base64String) {
  const clean = String(base64String || '').trim();
  const padding = '='.repeat((4 - (clean.length % 4)) % 4);
  const base64 = (clean + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function registerKnowVerseServiceWorker() {
  if (!isPushSupported()) return Promise.resolve(null);
  if (swRegistrationPromise) return swRegistrationPromise;

  swRegistrationPromise = navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then((reg) => reg)
    .catch((err) => {
      console.warn('[KV_PUSH] Không đăng ký được Service Worker:', err?.message || err);
      swRegistrationPromise = null;
      return null;
    });
  return swRegistrationPromise;
}

export async function fetchVapidPublicKey({ force = false } = {}) {
  if (!force && cachedVapidStatus !== 'unknown') return cachedPublicKey ?? null;
  if (typeof window === 'undefined' || window.location?.protocol === 'file:') {
    cachedPublicKey = null;
    cachedVapidStatus = 'unconfigured';
    return null;
  }
  try {
    const res = await fetch('/api/push', { method: 'GET', cache: 'no-store' });
    if (!res.ok) return null;
    const payload = await res.json();
    if (payload?.configured && payload?.publicKey) {
      cachedPublicKey = String(payload.publicKey);
      cachedVapidStatus = 'configured';
      return cachedPublicKey;
    }
    if (payload && payload.configured === false) {
      cachedPublicKey = null;
      cachedVapidStatus = 'unconfigured';
    }
    return null;
  } catch {
    return null;
  }
}

export async function getDevicePushState() {
  if (!isPushSupported()) {
    return { supported: false, configured: false, permission: 'unsupported', subscribed: false, endpoint: null };
  }
  const permission = Notification.permission || 'default';
  const [publicKey, reg] = await Promise.all([fetchVapidPublicKey(), registerKnowVerseServiceWorker()]);
  let sub = null;
  try {
    sub = reg ? await reg.pushManager.getSubscription() : null;
  } catch {
    sub = null;
  }
  return {
    supported: true,
    configured: Boolean(publicKey),
    permission,
    subscribed: Boolean(sub && permission === 'granted'),
    endpoint: sub?.endpoint || null,
  };
}

export async function enableDevicePush(sb = window.KV_SB, { silent = false } = {}) {
  if (!isPushSupported()) return { ok: false, error: 'unsupported' };
  if (!sb) return { ok: false, error: 'not_authenticated' };
  if (cachedVapidStatus === 'unconfigured') return { ok: false, error: 'vapid_not_configured' };

  let permission = Notification.permission;
  if (permission === 'default') {
    if (silent) return { ok: false, error: 'permission_required' };
    // Gọi đồng bộ trước mọi await fetch để giữ user-gesture trên iOS Safari PWA
    try {
      permission = await Notification.requestPermission();
    } catch {
      return { ok: false, error: 'permission_dismissed' };
    }
  }
  if (permission !== 'granted') {
    return { ok: false, error: permission === 'denied' ? 'permission_denied' : 'permission_dismissed' };
  }

  const publicKey = cachedPublicKey || (await fetchVapidPublicKey({ force: true }));
  if (!publicKey) return { ok: false, error: 'vapid_not_configured' };

  let reg = null;
  try {
    reg = (await registerKnowVerseServiceWorker()) || (await navigator.serviceWorker.ready);
  } catch {
    return { ok: false, error: 'sw_unavailable' };
  }
  if (!reg?.pushManager) return { ok: false, error: 'sw_unavailable' };

  let sub = null;
  try {
    sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }
  } catch (err) {
    console.warn('[KV_PUSH] Không đăng ký được PushSubscription:', err?.message || err);
    return { ok: false, error: 'subscribe_failed' };
  }

  const { endpoint, p256dh, auth } = extractSubscriptionKeys(sub);
  if (!endpoint || !p256dh || !auth) {
    return { ok: false, error: 'invalid_subscription' };
  }

  const { data, error } = await sb.rpc('upsert_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: p256dh,
    p_auth: auth,
    p_user_agent: navigator.userAgent || null,
  });
  if (error) {
    return { ok: false, error: error.message || 'rpc_failed' };
  }

  const ownerUid = await resolveCurrentUserId(sb);
  if (ownerUid) writePushOwnerUid(ownerUid);

  await runBestEffortRpc(sb, 'update_notification_prefs', {
    p_prefs: {
      push: {
        review_result: true,
        class_posts: true,
        join_requests: true,
      },
    },
  });

  return { ok: true, endpoint, subscriptionCount: Number(data?.subscription_count || 1) };
}

export async function disableDevicePush(sb = window.KV_SB) {
  clearPushOwnerUid();
  if (!isPushSupported()) return { ok: true };
  let endpoint = null;
  try {
    const reg = await registerKnowVerseServiceWorker();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub) {
      endpoint = sub.endpoint || null;
      await sub.unsubscribe().catch(() => {});
    }
  } catch {
    // Bỏ qua lỗi cục bộ
  }

  if (sb && endpoint) {
    await runBestEffortRpc(sb, 'delete_push_subscription', { p_endpoint: endpoint });
  }

  // Đồng bộ tắt cờ push trên DB (best-effort để không làm hỏng luồng tắt thiết bị)
  if (sb) {
    await runBestEffortRpc(sb, 'update_notification_prefs', {
      p_prefs: {
        push: {
          review_result: false,
          class_posts: false,
          join_requests: false,
        },
      },
    });
  }
  return { ok: true };
}

// Đồng bộ quyền sở hữu PushSubscription trên trình duyệt khi đăng nhập / đổi tài khoản để tránh nhận nhầm push của tài khoản khác.
export async function syncDevicePushAccount(sb = window.KV_SB, userId = null, { rebind = false } = {}) {
  const uid = await resolveCurrentUserId(sb, userId);
  if (!uid || !isPushSupported()) return { ok: true, action: 'noop' };

  if (!rebind && accountSyncInFlightPromise && accountSyncInFlightUid === uid) {
    return accountSyncInFlightPromise;
  }

  const runSync = async () => {
    const prevOwner = readPushOwnerUid();
    let sub = null;
    try {
      const reg = await registerKnowVerseServiceWorker();
      sub = reg?.pushManager ? await reg.pushManager.getSubscription() : null;
    } catch {
      return { ok: false, action: 'sw_unavailable' };
    }

    if (!sub) {
      if (prevOwner && prevOwner !== uid) clearPushOwnerUid();
      return { ok: true, action: 'no_subscription' };
    }

    if (prevOwner === uid) {
      return { ok: true, action: 'unchanged' };
    }

    // Khác tài khoản trước đó trên cùng thiết bị: mặc định gỡ đăng ký cũ để tài khoản mới không nhận nhầm push
    if (prevOwner && prevOwner !== uid && !rebind) {
      await sub.unsubscribe().catch(() => {});
      clearPushOwnerUid();
      return { ok: true, action: 'unsubscribed_other_account', previousOwner: prevOwner };
    }

    // Re-bind đăng ký hiện có sang tài khoản vừa đăng nhập (hữu ích cho đăng ký cũ trước khi có kv_push_owner_uid hoặc khi rebind=true)
    const { endpoint, p256dh, auth } = extractSubscriptionKeys(sub);
    if (sb && endpoint && p256dh && auth) {
      const rpcRes = await runBestEffortRpc(sb, 'upsert_push_subscription', {
        p_endpoint: endpoint,
        p_p256dh: p256dh,
        p_auth: auth,
        p_user_agent: navigator.userAgent || null,
      });
      if (rpcRes && !rpcRes.error) {
        writePushOwnerUid(uid);
        return { ok: true, action: 'rebound', previousOwner: prevOwner || null };
      }
    }

    await sub.unsubscribe().catch(() => {});
    clearPushOwnerUid();
    return { ok: true, action: 'unsubscribed_stale', previousOwner: prevOwner || null };
  };

  if (rebind) return runSync();

  accountSyncInFlightUid = uid;
  const p = runSync().finally(() => {
    if (accountSyncInFlightPromise === p) {
      accountSyncInFlightPromise = null;
      accountSyncInFlightUid = null;
    }
  });
  accountSyncInFlightPromise = p;
  return p;
}

export async function triggerPushOutbox({ force = false } = {}) {
  if (pushFlushInFlight && !force) return { ok: false, skipped: true };
  const sb = window.KV_SB;
  if (!sb?.auth?.getSession) return { ok: false, error: 'no_session' };
  pushFlushInFlight = true;
  try {
    const { data } = await sb.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return { ok: false, error: 'unauthorized' };

    const res = await fetch('/api/push', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ action: 'flush' }),
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, status: res.status, error: payload?.error || `http_${res.status}` };
    return { ok: true, ...payload };
  } catch (err) {
    return { ok: false, error: err?.message || 'network_error' };
  } finally {
    pushFlushInFlight = false;
  }
}
