// src/features/pwa/install-app.js
// Mục "Cài app" nằm trong menu avatar (id="installApp" trong index.html, ngay trên Đăng xuất).
// Chỉ bật/tắt mục menu, đăng ký Service Worker và xử lý khi người dùng bấm cài.

const IOS_HINT = 'Bấm nút Chia sẻ rồi chọn "Thêm vào MH chính"';

let initialized = false;

function isStandalone() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isIos() {
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

function closeAvatarMenu() {
  const menu = document.getElementById('menu');
  const avatar = document.getElementById('avatar');
  if (avatar) avatar.setAttribute('aria-expanded', 'false');
  if (!menu) return;
  menu._closing = false;
  menu.hidden = true;
  menu.style.pointerEvents = '';
  if (window.gsap) window.gsap.set(menu, { clearProps: 'transform,opacity' });
}

function registerServiceWorkerNow() {
  navigator.serviceWorker.register('/sw.js').catch((err) => {
    console.warn('[KV_PWA] Không đăng ký được Service Worker:', err);
  });
}

function registerServiceWorker() {
  if (window.location.protocol === 'file:') return;
  if (!('serviceWorker' in navigator)) return;
  if (document.readyState === 'complete') {
    registerServiceWorkerNow();
    return;
  }
  window.addEventListener('load', registerServiceWorkerNow, { once: true });
}

function bindIosInstallAction(item) {
  item.hidden = false;
  item.addEventListener('click', () => {
    closeAvatarMenu();
    window.KnowVersePortal?.toast?.(IOS_HINT, { duration: 6000 });
  });
}

function bindPromptInstallAction(item) {
  let deferredPrompt = window.__kvInstallPrompt || null;
  if (deferredPrompt) {
    item.hidden = false;
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    window.__kvInstallPrompt = e;
    item.hidden = false;
  });

  item.addEventListener('click', async () => {
    const promptEvent = deferredPrompt || window.__kvInstallPrompt;
    if (!promptEvent) return;
    closeAvatarMenu();
    deferredPrompt = null;
    window.__kvInstallPrompt = null;
    item.hidden = true;
    promptEvent.prompt();
    try {
      await promptEvent.userChoice;
    } catch {
      /* bỏ qua nếu người dùng hủy */
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    window.__kvInstallPrompt = null;
    item.hidden = true;
  });
}

export function initPwaInstall() {
  if (initialized) return;
  initialized = true;

  registerServiceWorker();

  const item = document.getElementById('installApp');
  if (!item) return;
  item.hidden = true;

  if (window.location.protocol === 'file:' || isStandalone()) return;

  if (isIos()) {
    bindIosInstallAction(item);
    return;
  }

  bindPromptInstallAction(item);
}
