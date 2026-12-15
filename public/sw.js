// public/sw.js — Service Worker cho PWA KnowVerse: nhận Web Push, mở đúng đường dẫn khi bấm thông báo (không cache API/Supabase).

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(fetch(req));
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
