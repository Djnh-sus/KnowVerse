// src/app/push-client.js — Đăng ký Service Worker, quản lý đăng ký Web Push thiết bị và kích hoạt hàng đợi /api/push.

let swRegistrationPromise = null;
let cachedPublicKey = undefined;
let cachedVapidStatus = 'unknown'; // 'unknown' | 'configured' | 'unconfigured'
let pushFlushInFlight = false;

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
    if (!res.ok) {
      return null;
    }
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

  const jsonSub = sub.toJSON ? sub.toJSON() : null;
  const endpoint = jsonSub?.endpoint || sub.endpoint || '';
  const p256dh = jsonSub?.keys?.p256dh || '';
  const auth = jsonSub?.keys?.auth || '';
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

  await sb
    .rpc('update_notification_prefs', {
      p_prefs: {
        push: {
          review_result: true,
          class_posts: true,
          join_requests: true,
        },
      },
    })
    .catch(() => {});

  return { ok: true, endpoint, subscriptionCount: Number(data?.subscription_count || 1) };
}

export async function disableDevicePush(sb = window.KV_SB) {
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
    await sb.rpc('delete_push_subscription', { p_endpoint: endpoint }).catch(() => {});
  }
  return { ok: true };
}

export async function sendDeviceTestPush() {
  const sb = window.KV_SB;
  if (!sb?.auth?.getSession) return { ok: false, error: 'no_session' };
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
      body: JSON.stringify({ action: 'test' }),
    });
    const payload = await res.json().catch(() => ({}));
    return res.ok && payload?.ok ? { ok: true, ...payload } : { ok: false, error: payload?.error || `http_${res.status}` };
  } catch (err) {
    return { ok: false, error: err?.message || 'network_error' };
  }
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
