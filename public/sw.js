// public/sw.js — Service Worker cho PWA KnowVerse: cache theo tầng an toàn, trang ngoại tuyến nội tuyến, cập nhật không ngắt Quiz & Web Push.

// Khi build Vite, vite.config.js tự thay __KV_SW_VER__ trong dist/sw.js thành mã build; ở dev vẫn hoạt động an toàn.
const SW_VERSION = '__KV_SW_VER__';
const STATIC_CACHE = 'kv-static-' + SW_VERSION;
const RUNTIME_CACHE = 'kv-runtime-' + SW_VERSION;

const PRECACHE_URLS = ['/manifest.webmanifest', '/favicon.png', '/icons/icon-192.png'];

const OFFLINE_HTML = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover" />
  <meta name="theme-color" content="#09090b" />
  <title>Bạn đang ngoại tuyến · KnowVerse</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      min-height: 100%;
      background:
        radial-gradient(640px 360px at 50% 0%, rgba(255, 255, 255, 0.06), transparent 72%),
        #09090b;
      color: #eef1f6;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      -webkit-font-smoothing: antialiased;
    }
    body {
      min-height: 100dvh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: max(20px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom));
    }
    .card {
      width: 100%;
      max-width: 400px;
      padding: 28px 24px 24px;
      border-radius: 20px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(20, 20, 24, 0.88);
      box-shadow: 0 22px 54px rgba(0, 0, 0, 0.64), inset 0 1px 0 rgba(255, 255, 255, 0.08);
      text-align: center;
    }
    .icon {
      width: 48px;
      height: 48px;
      margin: 0 auto 16px;
      border-radius: 14px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.06);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #eef1f6;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.015em;
      line-height: 1.3;
    }
    p {
      margin: 0 0 20px;
      font-size: 14px;
      line-height: 1.55;
      color: #a1a1aa;
    }
    button {
      appearance: none;
      border: 0;
      border-radius: 12px;
      min-height: 44px;
      padding: 10px 22px;
      background: #f4f4f5;
      color: #09090b;
      font: inherit;
      font-size: 14px;
      font-weight: 700;
      cursor: pointer;
      transition: opacity 150ms ease, transform 100ms ease;
    }
    button:hover { opacity: 0.92; }
    button:active { transform: scale(0.97); }
    button:focus-visible { outline: 2px solid #eef1f6; outline-offset: 3px; }
  </style>
</head>
<body>
  <main class="card" role="main">
    <div class="icon" aria-hidden="true">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
        <line x1="2" y1="2" x2="22" y2="22"></line>
        <path d="M8.5 16.5a5 5 0 0 1 7 0"></path>
        <path d="M2 8.82a15 15 0 0 1 4.17-2.65"></path>
        <path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"></path>
        <path d="M16.85 11.25a10 10 0 0 1 2.22 1.68"></path>
        <path d="M5 13a10 10 0 0 1 5.24-2.76"></path>
        <line x1="12" y1="20" x2="12.01" y2="20"></line>
      </svg>
    </div>
    <h1>Bạn đang ngoại tuyến</h1>
    <p>Kiểm tra lại kết nối mạng rồi bấm Thử lại để tiếp tục học trên KnowVerse.</p>
    <button type="button" onclick="location.reload()">Thử lại</button>
  </main>
</body>
</html>`;

function isStaticCachePath(pathname) {
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/vendor/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/favicon.png' ||
    pathname === '/manifest.webmanifest'
  );
}

function isRuntimeCachePath(pathname) {
  return pathname.startsWith('/js/') || pathname.startsWith('/styles/');
}

function isCacheableResponse(res) {
  return Boolean(res && res.ok && res.type === 'basic');
}

function createOfflineResponse() {
  return new Response(OFFLINE_HTML, {
    status: 503,
    statusText: 'Service Unavailable',
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

async function handleCacheFirst(req) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(req);
  if (cached) return cached;

  const res = await fetch(req);
  if (isCacheableResponse(res)) {
    cache.put(req, res.clone()).catch(() => {});
  }
  return res;
}

async function handleStaleWhileRevalidate(req, event) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(req);
  const networkPromise = fetch(req).then((res) => {
    if (isCacheableResponse(res)) {
      cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  });

  if (cached) {
    event.waitUntil(networkPromise.catch(() => {}));
    return cached;
  }
  return networkPromise;
}

async function handleNavigationNetworkFirst(req) {
  try {
    return await fetch(req);
  } catch {
    return createOfflineResponse();
  }
}

// Không gọi self.skipWaiting() mù quáng khi install để tránh cắt ngang phiên làm Quiz.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((path) =>
            fetch(new Request(path, { cache: 'reload' }))
              .then((res) => (isCacheableResponse(res) ? cache.put(path, res) : undefined))
              .catch(() => {})
          )
        )
      )
      .catch(() => {})
  );
});

self.addEventListener('message', (event) => {
  if (event?.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('kv-') && key !== STATIC_CACHE && key !== RUNTIME_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .catch(() => {})
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (!req || req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  // Network-Only: cross-origin (Supabase/external), /api/* và chính /sw.js
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/api') return;
  if (url.pathname === '/sw.js') return;

  // Navigation: Network-First + trang ngoại tuyến nội tuyến KnowVerse
  if (req.mode === 'navigate') {
    event.respondWith(handleNavigationNetworkFirst(req));
    return;
  }

  // Cache-First cho tài nguyên tĩnh đã băm / icon / manifest
  if (isStaticCachePath(url.pathname)) {
    event.respondWith(handleCacheFirst(req));
    return;
  }

  // Stale-While-Revalidate cho /js/* và /styles/* (tôn trọng query ?v= khác nhau)
  if (isRuntimeCachePath(url.pathname)) {
    event.respondWith(handleStaleWhileRevalidate(req, event));
  }
});

function parsePushPayload(event) {
  if (!event || !event.data) {
    return { title: 'KnowVerse', body: 'Bạn có thông báo học tập mới.', url: '/', tag: 'knowverse-general' };
  }
  try {
    const parsed = event.data.json();
    if (parsed && typeof parsed === 'object') {
      return {
        title: String(parsed.title || 'KnowVerse').slice(0, 120),
        body: String(parsed.body || '').slice(0, 260),
        url: typeof parsed.url === 'string' && parsed.url.startsWith('/') ? parsed.url : '/',
        tag: String(parsed.tag || parsed.kind || 'knowverse-notif').slice(0, 80),
        linkRef: parsed.linkRef || null,
      };
    }
  } catch {
    // Fallback text payload
  }
  const txt = event.data.text ? String(event.data.text() || '') : '';
  return {
    title: 'KnowVerse',
    body: txt.slice(0, 260) || 'Bạn có thông báo học tập mới.',
    url: '/',
    tag: 'knowverse-general',
    linkRef: null,
  };
}

self.addEventListener('push', (event) => {
  const data = parsePushPayload(event);
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body || 'Mở KnowVerse để xem chi tiết.',
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      tag: data.tag,
      renotify: true,
      data: {
        url: data.url,
        linkRef: data.linkRef,
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payload = event.notification?.data || {};
  const targetPath = typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/';
  const targetFullUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        try {
          const cUrl = new URL(client.url);
          if (cUrl.origin === self.location.origin) {
            client.postMessage({
              type: 'kv:push-click',
              url: targetPath,
              linkRef: payload.linkRef || null,
            });
            return client.focus();
          }
        } catch {
          // Bỏ qua client lỗi URL
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetFullUrl);
      }
      return undefined;
    })
  );
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((windowClients) => {
        for (const client of windowClients) {
          try {
            const cUrl = new URL(client.url);
            if (cUrl.origin === self.location.origin) {
              client.postMessage({ type: 'kv:push-sub-changed' });
            }
          } catch {
            // Bỏ qua client lỗi URL
          }
        }
      })
      .catch(() => {})
  );
});
