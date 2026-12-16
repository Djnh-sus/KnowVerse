/* js/portal.js
 * Bộ điều phối đăng nhập, chọn giao diện mỗi lần đăng nhập và thanh tài khoản dùng chung (3D Hố đen vs Giao diện Nhẹ).
 * - Trước khi đăng nhập (body.locked) và lúc chọn giao diện (body.choosing-mode):
 *   chỉ hiển thị nền 1 màu (#000000), không nạp hay dựng bất kỳ giao diện nào phía sau.
 * - Hiện bảng chọn giao diện sau mỗi lần đăng nhập; đồng thời vẫn lưu lựa chọn gần nhất theo thiết bị (localStorage)
 *   để sẵn sàng nối đồng bộ người dùng qua Supabase về sau.
 * - Quản lý menu Avatar 3 lựa chọn:
 *   1) Thông tin tài khoản (kèm khung Bài đăng của bản thân để trống)
 *   2) Cài đặt (danh sách các thanh ngang; thanh đầu là Giao diện hiển thị, bấm nút Đổi mới mở bảng chọn giao diện)
 *   3) Đăng xuất
 */
(() => {
  'use strict';

  const MODE_STORAGE_KEY = 'knowverse_device_ui_mode';
  // Cờ "đã chọn giao diện cho lượt đăng nhập này" (lưu id user). Xóa khi đăng xuất / đăng nhập mới.
  const MODE_CHOSEN_KEY = 'knowverse_mode_chosen_uid';
  const LITE_MOTION_KEY = 'knowverse_lite_motion';
  const SWITCH_HANDOFF_KEY = 'knowverse_switch_handoff';
  const WINDOW_NAME_PREFIX = 'KV_SWITCH_HANDOFF:';
  const ALWAYS_ASK_MODE_ON_LOGIN = true;
  const IS_FILE_PROTOCOL = window.location.protocol === 'file:';

  const LITE_MOTION_CHOICES = [
    { key: 'full', label: 'Đầy đủ' },
    { key: 'fast', label: 'Nhanh' },
  ];

  const MODE_CSS = {
    '3d': [
      'styles/blackhole.css',
      'styles/hubs.css',
      'styles/grade-core.css',
      'styles/scope-finder.css',
      'styles/subject-finder.css',
      'styles/subject-system.css',
      'styles/section-card.css',
      'styles/panel.css',
      'styles/detail-modal.css',
      'styles/responsive.css',
    ],
    lite: [
      'styles/scope-finder.css',
      'styles/section-card.css',
      'styles/lite-base.css',
      'styles/lite-bg.css',
      'styles/lite-header.css',
      'styles/lite-home.css',
      'styles/lite-subject.css',
      'styles/lite-detail.css',
      'styles/lite-motion.css',
    ],
  };

  const MODE_JS = {
    '3d': [
      'js/engine/sky.js',
      'js/engine/accretion.js',
      'js/engine/lens.js',
      'js/engine/blackhole.js',
      'js/ui/motion.js',
      'js/ui/hubs.js',
      'js/ui/grade-core.js',
      'js/ui/scope-finder.js',
      'js/ui/subject-finder.js',
      'js/ui/section-card.js',
      'js/ui/panel.js',
      'js/ui/detail-modal.js',
      'js/ui/subject-system.js',
      'js/app.js',
    ],
    lite: [
      'js/lite/lite-icons.js',
      'js/lite/lite-theme.js',
      'js/lite/lite-state.js',
      'js/lite/lite-motion.js',
      'js/lite/lite-morph-stage.js',
      'js/lite/lite-morph-detail.js',
      'js/ui/scope-finder.js',
      'js/ui/section-card.js',
      'js/lite/lite-header.js',
      'js/lite/lite-home.js',
      'js/lite/lite-subject.js',
      'js/lite/lite-detail.js',
      'js/lite/lite-app.js',
    ],
  };

  const MODE_LABELS = {
    '3d': 'Không gian 3D (Hố đen)',
    lite: 'Giao diện Nhẹ (2D)',
  };

  const $ = (s) => document.querySelector(s);

  const memoryStore = {};
  const state = {
    user: null,
    mode: null,
    isBooting: false,
    bootedMode: null,
    bootReady: false,
    handoffActive: false,
    isLoggingOut: false,
  };

  let toastTimer = 0;

  // ---------- Lưu trữ an toàn trên file:/// + Điểm nối Supabase sau này ----------
  function isValidMode(mode) {
    return mode === '3d' || mode === 'lite';
  }

  function getSavedMode() {
    try {
      const val = window.localStorage.getItem(MODE_STORAGE_KEY);
      if (isValidMode(val)) return val;
    } catch {
      // Dự phòng trong bộ nhớ nếu trình duyệt khóa storage trên file:///
    }
    const mem = memoryStore[MODE_STORAGE_KEY];
    return isValidMode(mem) ? mem : null;
  }

  function saveMode(mode) {
    if (!isValidMode(mode)) return;
    memoryStore[MODE_STORAGE_KEY] = mode;
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // Bỏ qua khi không ghi được localStorage
    }
    if (typeof portal.onModeSaved === 'function') {
      portal.onModeSaved(mode, state.user);
    }
  }

  function isModeChosenFor(user) {
    if (!user || !user.id) return false;
    try {
      return window.localStorage.getItem(MODE_CHOSEN_KEY) === user.id;
    } catch {
      return memoryStore[MODE_CHOSEN_KEY] === user.id;
    }
  }

  function markModeChosen(user) {
    if (!user || !user.id) return;
    memoryStore[MODE_CHOSEN_KEY] = user.id;
    try {
      window.localStorage.setItem(MODE_CHOSEN_KEY, user.id);
    } catch {
      // Bỏ qua
    }
  }

  function clearModeChosen() {
    delete memoryStore[MODE_CHOSEN_KEY];
    try {
      window.localStorage.removeItem(MODE_CHOSEN_KEY);
    } catch {
      // Bỏ qua
    }
  }

  function clearSavedMode() {
    delete memoryStore[MODE_STORAGE_KEY];
    try {
      window.localStorage.removeItem(MODE_STORAGE_KEY);
    } catch {
      // Bỏ qua
    }
  }

  function isValidLiteMotion(val) {
    return val === 'full' || val === 'fast';
  }

  function getLiteMotionPref() {
    try {
      const saved = window.localStorage.getItem(LITE_MOTION_KEY);
      if (isValidLiteMotion(saved)) return saved;
    } catch {
      // Bỏ qua
    }
    const mem = memoryStore[LITE_MOTION_KEY];
    if (isValidLiteMotion(mem)) return mem;
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'fast' : 'full';
  }

  function syncDocumentMotionAttr() {
    if (state.mode === 'lite') {
      document.documentElement.dataset.motion = getLiteMotionPref();
    } else {
      delete document.documentElement.dataset.motion;
    }
  }

  function setLiteMotionPref(val) {
    if (!isValidLiteMotion(val)) return;
    memoryStore[LITE_MOTION_KEY] = val;
    try {
      window.localStorage.setItem(LITE_MOTION_KEY, val);
    } catch {
      // Bỏ qua
    }
    syncDocumentMotionAttr();
    if (state.mode === 'lite' && window.LiteApp && typeof window.LiteApp.setMotionPref === 'function') {
      window.LiteApp.setMotionPref(val);
    }
    syncSettingsDisplayUI();
  }

  // Ở chế độ 3D luôn giữ nguyên 100% chuyển động mặc định; chỉ đọc mức hiệu ứng khi đang ở Giao diện Nhẹ
  function effectivePortalMotion() {
    return state.mode === 'lite' ? getLiteMotionPref() : 'full';
  }

  function writeSwitchHandoff(payload) {
    const raw = JSON.stringify(payload);
    try {
      window.sessionStorage.setItem(SWITCH_HANDOFF_KEY, raw);
    } catch {
      // Fallback sang window.name cho môi trường hạn chế sessionStorage
    }
    try {
      window.name = WINDOW_NAME_PREFIX + raw;
    } catch {
      // Bỏ qua
    }
  }

  function consumeSwitchHandoff() {
    let raw = null;
    try {
      raw = window.sessionStorage.getItem(SWITCH_HANDOFF_KEY);
      window.sessionStorage.removeItem(SWITCH_HANDOFF_KEY);
    } catch {
      raw = null;
    }
    try {
      if (typeof window.name === 'string' && window.name.startsWith(WINDOW_NAME_PREFIX)) {
        if (!raw) raw = window.name.slice(WINDOW_NAME_PREFIX.length);
        window.name = '';
      }
    } catch {
      // Bỏ qua
    }
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      if (data && data.user && data.user.name && isValidMode(data.mode)) {
        return data;
      }
    } catch {
      return null;
    }
    return null;
  }

  function hasAuthHash() {
    const h = window.location.hash || '';
    return /(?:^#|&)(?:access_token|refresh_token|provider_token|error_code|error_description|type)=/i.test(h);
  }

  function hasLiteRouteHash() {
    const h = window.location.hash || '';
    return /^#\/?(?:mon=|[a-z0-9-]+\/(?:ly-thuyet|tu-luyen|cong-thuc)(?:[/?#]|$))/i.test(h);
  }

  function clearUrlHash() {
    if (!window.location.hash) return;
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      window.location.hash = '';
    }
  }

  // ---------- Toast dùng chung ----------
  function toast(text, options = {}) {
    const el = $('#toast');
    if (!el || !text) return;
    const holdMs = Number(options && options.duration) > 0 ? Number(options.duration) : 2400;
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    const motion = effectivePortalMotion();
    if (window.gsap) {
      window.gsap.killTweensOf(el);
      if (motion === 'full') {
        window.gsap.fromTo(
          el,
          { opacity: 0, xPercent: -50, x: 0, y: 10, scale: 0.94 },
          { opacity: 1, xPercent: -50, x: 0, y: 0, scale: 1, duration: 0.28, ease: 'power3.out' }
        );
      } else {
        window.gsap.set(el, { clearProps: 'transform,opacity' });
      }
    }
    toastTimer = setTimeout(() => {
      const m = effectivePortalMotion();
      if (window.gsap && m !== 'fast') {
        window.gsap.to(el, {
          opacity: 0,
          y: -6,
          duration: 0.22,
          ease: 'power2.in',
          onComplete: () => {
            el.hidden = true;
            el.style.opacity = '';
            el.style.transform = '';
          },
        });
      } else {
        el.hidden = true;
        el.style.opacity = '';
        el.style.transform = '';
      }
    }, holdMs);
  }

  // ---------- Màn chờ đen kèm vòng xoay (#kvBoot) ----------
  let bootEnded = false;
  let bootSafetyTimer = 0;
  let veilOutTimer = 0;

  const afterPaint = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));
  const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

  function isBootVeilOn() {
    const c = document.documentElement.classList;
    const veil = $('#kvBoot');
    return (
      (c.contains('kv-boot') && !c.contains('kv-reveal')) ||
      !!(veil && veil.classList.contains('is-active') && !veil.classList.contains('is-out'))
    );
  }

  function showVeil() {
    clearTimeout(veilOutTimer);
    clearTimeout(bootSafetyTimer);
    bootEnded = false;
    bootSafetyTimer = setTimeout(endBoot, 6000);
    const veil = $('#kvBoot');
    if (!veil || isBootVeilOn()) return Promise.resolve();

    veil.hidden = false;
    veil.classList.remove('is-out', 'is-dots-on', 'is-dots-Instant');
    if (effectivePortalMotion() === 'fast') {
      veil.classList.remove('is-enter');
      veil.classList.add('is-active', 'is-dots-Instant', 'is-dots-on');
      return Promise.resolve();
    }

    // Bước 1: Fade màn đen phủ kín xong -> Bước 2: Pop up vòng chấm xoay lên ở chính tâm
    return new Promise((resolve) => {
      let fadedIn = false;
      const onFadeDone = () => {
        if (fadedIn) return;
        fadedIn = true;
        veil.classList.add('is-dots-on');
        setTimeout(resolve, 210);
      };
      veil.classList.add('is-active', 'is-enter');
      void veil.offsetWidth;
      requestAnimationFrame(() => {
        veil.classList.remove('is-enter');
      });
      veil.addEventListener('transitionend', (e) => {
        if (e.target === veil) onFadeDone();
      });
      setTimeout(onFadeDone, 360);
    });
  }

  function endBoot(onRevealed) {
    if (bootEnded) {
      if (typeof onRevealed === 'function') onRevealed();
      return;
    }
    bootEnded = true;
    clearTimeout(bootSafetyTimer);
    clearTimeout(veilOutTimer);

    const root = document.documentElement;
    delete root.dataset.kvSwitching;
    const veil = $('#kvBoot');
    const wasActive = veil && (root.classList.contains('kv-boot') || veil.classList.contains('is-active'));
    if (!wasActive) {
      root.classList.remove('kv-boot', 'kv-reveal');
      if (typeof onRevealed === 'function') onRevealed();
      return;
    }

    if (effectivePortalMotion() === 'fast') {
      root.classList.remove('kv-boot', 'kv-reveal');
      veil.classList.remove('is-active', 'is-out', 'is-enter', 'is-dots-on', 'is-dots-Instant');
      veil.hidden = true;
      if (typeof onRevealed === 'function') onRevealed();
      return;
    }

    // Bước 1: Thu ẩn vòng chấm xoay trước trên nền đen -> Bước 2: Fade out màn đen mượt ra giao diện
    veil.hidden = false;
    const hadDots = veil.classList.contains('is-dots-on');
    veil.classList.remove('is-dots-Instant', 'is-dots-on');

    const startFadeOut = () => {
      root.classList.add('kv-reveal');
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        clearTimeout(veilOutTimer);
        root.classList.remove('kv-boot', 'kv-reveal');
        veil.classList.remove('is-active', 'is-out', 'is-enter', 'is-dots-on', 'is-dots-Instant');
        veil.hidden = true;
        if (typeof onRevealed === 'function') onRevealed();
      };
      requestAnimationFrame(() => veil.classList.add('is-out'));
      veil.addEventListener('transitionend', (e) => {
        if (e.target === veil) done();
      });
      veilOutTimer = setTimeout(done, 460);
    };

    if (hadDots) {
      setTimeout(startFadeOut, 150);
    } else {
      startFadeOut();
    }
  }

  // ---------- Nạp CSS / JS theo chế độ đã chọn ----------
  function withAssetVersion(url) {
    if (IS_FILE_PROTOCOL) return url;
    const ver = typeof window.__KV_ASSET_VER__ === 'string' ? window.__KV_ASSET_VER__.trim() : '';
    if (!ver || typeof url !== 'string') return url;
    if (!/^(?:js|styles)\//.test(url)) return url;
    if (/[?&]v=/.test(url)) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}v=${encodeURIComponent(ver)}`;
  }

  function loadStylesheet(href) {
    const existing = document.querySelector(`link[rel="stylesheet"][data-portal-href="${href}"]`);
    if (existing) {
      existing.disabled = false;
      return Promise.resolve();
    }
    const resolvedHref = withAssetVersion(href);
    return new Promise((resolve) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = resolvedHref;
      link.dataset.portalHref = href;
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      link.addEventListener('load', done, { once: true });
      link.addEventListener('error', done, { once: true });
      setTimeout(done, 4000);
      const portalCssLink = document.querySelector('link[href^="styles/portal.css"]');
      if (portalCssLink && portalCssLink.parentNode) {
        portalCssLink.parentNode.insertBefore(link, portalCssLink);
      } else {
        document.head.appendChild(link);
      }
      if (link.sheet) done();
    });
  }

  function loadScript(src) {
    const existing = document.querySelector(`script[data-portal-src="${src}"]`);
    if (existing) return Promise.resolve();
    const resolvedSrc = withAssetVersion(src);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = resolvedSrc;
      s.async = false;
      s.dataset.portalSrc = src;
      s.addEventListener('load', () => resolve(), { once: true });
      s.addEventListener('error', () => reject(new Error(`Không nạp được script: ${src}`)), { once: true });
      setTimeout(() => reject(new Error(`Quá thời gian nạp script: ${src}`)), 10000);
      document.body.appendChild(s);
    });
  }

  async function loadModeAssets(mode) {
    const cssList = MODE_CSS[mode] || [];
    const jsList = MODE_JS[mode] || [];
    if (mode === 'lite') {
      // Nhẹ: CSS và JS tải song song; script có async=false nên vẫn thực thi đúng thứ tự khai báo
      await Promise.all([...cssList.map(loadStylesheet), ...jsList.map(loadScript)]);
      return;
    }
    // 3D: nạp song song CSS trước để .sbbh có kích thước chuẩn, sau đó tải song song 11 script (giữ nguyên thứ tự thực thi nhờ async=false)
    await Promise.all(cssList.map(loadStylesheet));
    await Promise.all(jsList.map(loadScript));
  }

  // ---------- Tiện ích Modal chung ----------
  function closeIconMarkup() {
    return `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <line x1="18" y1="6" x2="6" y2="18"/>
        <line x1="6" y1="6" x2="18" y2="18"/>
      </svg>
    `;
  }

  const PORTAL_NAV_MODAL_IDS = new Set(['accountOverlay', 'settingsOverlay', 'modeSwitchOverlay']);

  function animateModalOpen(overlay, options = {}) {
    if (!overlay) return;
    if (PORTAL_NAV_MODAL_IDS.has(overlay.id)) {
      window.KV_NAV_STACK?.push?.({
        id: `kv-portal-${overlay.id}`,
        priority: 20,
        trackHistory: true,
        isOpen: () => Boolean(overlay && !overlay.hidden && !overlay._closing),
        onBack: () => {
          if (overlay.id === 'modeSwitchOverlay') {
            dismissModeSwitchOverlay(overlay);
            return;
          }
          closePortalModal(overlay);
        },
      });
    }
    const keepBackdrop = !!(options && options.keepBackdrop);
    overlay._closing = false;
    overlay.style.pointerEvents = '';
    overlay.classList.remove('is-handoff-out');
    overlay.classList.toggle('is-handoff-in', keepBackdrop);
    const panel = overlay.querySelector('.kv-modal-panel');
    if (!window.gsap) return;

    window.gsap.killTweensOf([overlay, panel].filter(Boolean));
    const motion = effectivePortalMotion();
    if (motion === 'fast') {
      window.gsap.set([overlay, panel].filter(Boolean), { clearProps: 'transform,opacity' });
      return;
    }
    if (keepBackdrop) {
      window.gsap.set(overlay, { clearProps: 'opacity' });
    } else {
      window.gsap.fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.24, ease: 'power2.out', clearProps: 'opacity' });
    }
    if (panel) {
      window.gsap.fromTo(
        panel,
        { opacity: 0, y: 20, scale: 0.87 },
        {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.36,
          ease: 'back.out(1.3)',
          clearProps: 'transform,opacity',
        }
      );
    }
  }

  let portalSavedLiteScrollY = null;

  function syncModalBodyState() {
    const hasPortalOpen = ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].some((sel) => {
      const el = $(sel);
      return el && !el.hidden && !el._closing;
    });
    const hasAppOpen = Boolean(document.querySelector('.kv-app-overlay:not([hidden])'));
    const hasOpen = hasPortalOpen || hasAppOpen;
    const wasOpen = document.body.classList.contains('kv-modal-open');
    const isLiteHost = document.body.classList.contains('lite') && !document.body.classList.contains('kv-shell-open');

    if (hasOpen && !wasOpen && isLiteHost) {
      portalSavedLiteScrollY = Math.max(0, window.scrollY || 0);
      window.LiteMotionFX?.stopPageLenis?.();
    }

    document.body.classList.toggle('kv-modal-open', hasOpen);
    window.KnowVerse3D?.setOverlayOpen?.(hasOpen || document.body.classList.contains('kv-shell-open'));

    if (!hasOpen && wasOpen && isLiteHost && !document.body.classList.contains('scroll-locked')) {
      const restoreY = typeof portalSavedLiteScrollY === 'number' ? portalSavedLiteScrollY : null;
      portalSavedLiteScrollY = null;
      if (restoreY !== null && Math.abs((window.scrollY || 0) - restoreY) > 1) {
        if (window.LiteMotionFX?.scrollPageInstant) {
          window.LiteMotionFX.scrollPageInstant(restoreY);
        } else {
          window.scrollTo({ top: restoreY, left: 0, behavior: 'instant' });
        }
      }
      window.LiteMotionFX?.startPageLenis?.();
    }
  }

  function closePortalModal(overlay, options = {}) {
    if (!overlay || overlay.hidden) return;
    if (PORTAL_NAV_MODAL_IDS.has(overlay.id)) {
      window.KV_NAV_STACK?.remove?.(`kv-portal-${overlay.id}`);
    }
    const immediate = !!(options && options.immediate);
    const handoffOut = !!(options && options.handoffOut);
    const panel = overlay.querySelector('.kv-modal-panel');
    const finish = () => {
      overlay._closing = false;
      overlay.hidden = true;
      overlay.style.pointerEvents = '';
      overlay.classList.remove('is-handoff-out', 'is-handoff-in');
      if (overlay.id === 'settingsOverlay') {
        collapseAllSettingGroups(overlay);
      }
      if (window.gsap) {
        window.gsap.set([overlay, panel].filter(Boolean), { clearProps: 'transform,opacity' });
      }
      syncModalBodyState();
    };

    const motion = effectivePortalMotion();
    if (immediate || !window.gsap || motion === 'fast') {
      if (window.gsap) window.gsap.killTweensOf([overlay, panel].filter(Boolean));
      finish();
      return;
    }

    if (overlay._closing) return;
    overlay._closing = true;
    overlay.style.pointerEvents = 'none';
    if (handoffOut) {
      overlay.classList.remove('is-handoff-in');
      overlay.classList.add('is-handoff-out');
    }
    syncModalBodyState();
    window.gsap.killTweensOf([overlay, panel].filter(Boolean));

    if (handoffOut) {
      window.gsap.set(overlay, { clearProps: 'opacity' });
      if (!panel) {
        finish();
        return;
      }
      // Ở chế độ Đầy đủ / 3D: bảng cũ thu gọn lùi lại phía sau trong khi bảng mới bung ra phía trên
      window.gsap.to(panel, {
        opacity: 0,
        y: 12,
        scale: 0.86,
        duration: 0.24,
        ease: 'power2.in',
        onComplete: finish,
      });
      return;
    }

    if (panel) {
      window.gsap.to(panel, {
        opacity: 0,
        y: 16,
        scale: 0.88,
        duration: 0.22,
        ease: 'power2.in',
      });
    }
    window.gsap.to(overlay, {
      opacity: 0,
      duration: 0.22,
      ease: 'power2.in',
      onComplete: finish,
    });
  }

  function closeOtherInfoModalsForHandoff(targetSelector) {
    let hadOpen = false;
    ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].forEach((sel) => {
      if (sel === targetSelector) return;
      const el = $(sel);
      if (el && !el.hidden && !el._closing) {
        hadOpen = true;
        closePortalModal(el, { handoffOut: true });
      }
    });
    return hadOpen;
  }

  function closeOpenPortalOverlaysForShell() {
    ['#modeSwitchOverlay', '#accountOverlay', '#settingsOverlay'].forEach((sel) => {
      const ov = $(sel);
      if (ov && !ov.hidden && !ov._closing) {
        closePortalModal(ov);
      }
    });
  }

  function dismissModeSwitchOverlay(overlay) {
    const sw = overlay || $('#modeSwitchOverlay');
    if (!sw || sw.hidden || sw._closing) return false;
    if (window.KV_SHELL?.openProfile) {
      closePortalModal(sw);
      if (window.KV_SHELL.getActivePageId?.() !== 'profile') {
        window.KV_SHELL.openProfile();
      }
      return true;
    }
    openSettingsModal({ expandDisplay: true });
    return true;
  }

  function closeAnyInfoModal() {
    if (dismissModeSwitchOverlay()) {
      return true;
    }
    const acc = $('#accountOverlay');
    if (acc && !acc.hidden && !acc._closing) {
      closePortalModal(acc);
      return true;
    }
    const set = $('#settingsOverlay');
    if (set && !set.hidden && !set._closing) {
      closePortalModal(set);
      return true;
    }
    return false;
  }

  // ---------- Modal 1: Thông tin tài khoản & Bài đăng của bản thân ----------
  function formatShortDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function firstGraphemeChar(name) {
    const clean = String(name || 'B').trim();
    if (!clean) return 'B';
    const chars = Array.from(clean);
    return (chars[0] || 'B').toUpperCase();
  }

  function isReducedMotionActive() {
    if (effectivePortalMotion() === 'fast') return true;
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function buildEmptyStageEl(title, desc) {
    const box = document.createElement('div');
    box.className = 'kv-empty-stage';
    const t = document.createElement('p');
    t.className = 'kv-empty-title';
    t.textContent = title;
    const d = document.createElement('p');
    d.className = 'kv-empty-desc';
    d.textContent = desc;
    box.append(t, d);
    return box;
  }

  function renderAccountTabContent(overlay) {
    if (!overlay) return;
    const bodyEl = overlay.querySelector('#kvAccountTabBody');
    const titleEl = overlay.querySelector('#kvAccountSecTitle');
    const countEl = overlay.querySelector('#kvPostsCount');
    if (!bodyEl) return;
    bodyEl.replaceChildren();

    const user = state.user;
    if (titleEl) titleEl.textContent = 'Bài đăng của bản thân';
    if (!user || !user.id) {
      if (countEl) countEl.textContent = '0';
      bodyEl.appendChild(buildEmptyStageEl('Chưa có bài đăng nào', 'Bài bạn đăng sẽ hiện ở đây.'));
      return;
    }

    const loading = document.createElement('p');
    loading.className = 'kv-empty-desc';
    loading.textContent = 'Đang tải danh sách bài đăng...';
    bodyEl.appendChild(loading);

    const loadPosts = window.KV_MY_POSTS?.fetchBriefList
      ? window.KV_MY_POSTS.fetchBriefList()
      : window.KV_AUTH?.fetchMyContributions
        ? window.KV_AUTH.fetchMyContributions(user.id)
        : Promise.resolve([]);

    Promise.resolve(loadPosts)
      .then((rows) => {
        if (!bodyEl.isConnected) return;
        bodyEl.replaceChildren();
        const list = Array.isArray(rows) ? rows : [];
        if (countEl) countEl.textContent = String(list.length);
        if (!list.length) {
          bodyEl.appendChild(buildEmptyStageEl('Chưa có bài đăng nào', 'Bấm "+ Tạo bài" để soạn kiến thức, bộ đề hoặc tóm tắt.'));
          return;
        }
        const wrap = document.createElement('div');
        wrap.className = 'kv-account-list';
        list.slice(0, 30).forEach((item) => {
          const row = document.createElement('button');
          row.type = 'button';
          row.className = 'kv-account-row';

          const main = document.createElement('div');
          main.className = 'kv-account-row-main';
          const rTitle = document.createElement('p');
          rTitle.className = 'kv-account-row-title';
          rTitle.textContent = item.title || 'Bài đóng góp';
          const rMeta = document.createElement('p');
          rMeta.className = 'kv-account-row-meta';
          const metaParts = [item.kindLabel || item.kind || 'Nội dung'];
          if (item.statusLabel) metaParts.push(item.statusLabel);
          if (item.created_at) metaParts.push(formatShortDate(item.created_at));
          rMeta.textContent = metaParts.join(' · ');
          main.append(rTitle, rMeta);

          const chip = document.createElement('span');
          chip.className = 'kv-chip';
          chip.textContent = item.statusLabel || (item.published_revision_id ? 'Đã duyệt' : 'Nháp / Chờ');

          row.append(main, chip);
          row.addEventListener('click', () => {
            if (window.KV_MY_POSTS?.openModal) {
              closePortalModal(overlay, { immediate: true });
              window.KV_MY_POSTS.openModal(item.id);
            }
          });
          wrap.appendChild(row);
        });
        bodyEl.appendChild(wrap);
      })
      .catch(() => {
        if (!bodyEl.isConnected) return;
        bodyEl.replaceChildren();
        bodyEl.appendChild(buildEmptyStageEl('Chưa tải được bài đăng', 'Thử mở lại sau giây lát.'));
      });
  }

  function ensureAccountOverlay() {
    let overlay = $('#accountOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'accountOverlay';
    overlay.className = 'kv-portal-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'kvAccountTitle');

    overlay.innerHTML = `
      <div class="kv-modal-panel is-narrow">
        <div class="kv-sheet-top">
          <div>
            <h2 id="kvAccountTitle" class="kv-modal-title">Thông tin tài khoản</h2>
          </div>
          <button type="button" class="kv-close-btn" data-close-modal aria-label="Đóng bảng tài khoản">
            ${closeIconMarkup()}
          </button>
        </div>

        <div class="kv-profile-card">
          <div class="kv-profile-head">
            <div class="kv-profile-avatar-wrap">
              <div id="kvProfileAvatar" class="kv-profile-avatar">B</div>
              <button type="button" id="kvEditProfileBtn" class="kv-avatar-edit-badge" title="Chỉnh sửa hồ sơ" aria-label="Chỉnh sửa hồ sơ">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/>
                </svg>
              </button>
            </div>

            <div class="kv-profile-identity">
              <h3 id="kvProfileName" class="kv-profile-name">Bạn</h3>
              <p id="kvProfileEmail" class="kv-profile-email">Chưa liên kết email</p>
            </div>

            <button type="button" id="kvProfileInfoBtn" class="kv-profile-info-btn" aria-expanded="false" aria-controls="kvProfileInfoDrawer" title="Chi tiết tài khoản, Trường & Lớp" aria-label="Chi tiết tài khoản">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9.5"/>
                <line x1="12" y1="8" x2="12" y2="12.5"/>
                <circle cx="12" cy="16" r="0.6" fill="currentColor"/>
              </svg>
            </button>
          </div>

          <p id="kvProfileBio" class="kv-profile-bio" hidden></p>

          <div id="kvProfileInfoDrawer" class="kv-profile-info-drawer">
            <div class="kv-profile-info-inner">
              <div class="kv-profile-footer">
                <div class="kv-profile-org-actions">
                  <button type="button" id="kvProfileSchoolBtn" class="kv-profile-org-btn">
                    <span class="kv-profile-btn-ico" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M3 10l9-5 9 5-9 5-9-5z"/>
                        <path d="M6 12v5c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-5"/>
                      </svg>
                    </span>
                    <span id="kvProfileSchoolLabel" class="kv-profile-org-label">Trường học</span>
                  </button>
                  <button type="button" id="kvProfileClassBtn" class="kv-profile-org-btn">
                    <span class="kv-profile-btn-ico" aria-hidden="true">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                        <circle cx="9" cy="7" r="4"/>
                        <path d="M23 21v-2a4 4 0 0 0-3-3.87"/>
                        <path d="M16 3.13a4 4 0 0 1 0 7.75"/>
                      </svg>
                    </span>
                    <span id="kvProfileClassLabel" class="kv-profile-org-label">Lớp học</span>
                  </button>
                </div>

                <div class="kv-profile-meta-tags" aria-label="Thông tin tài khoản">
                  <span id="kvProfileProvider" class="kv-meta-tag">Email</span>
                  <span id="kvProfileRole" class="kv-meta-tag is-role" hidden>Thành viên</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="kv-section">
          <div class="kv-section-head">
            <div class="kv-section-title-wrap">
              <h3 id="kvAccountSecTitle" class="kv-section-title">Bài đăng của bản thân</h3>
              <span id="kvPostsCount" class="kv-chip">0</span>
            </div>
            <div class="kv-section-head-right">
              <button type="button" id="kvManageMyPostsBtn" class="kv-action-btn">Quản lý</button>
              <button type="button" id="kvNewPostStub" class="kv-action-btn">+ Tạo bài</button>
              <div id="kvAccountStarsBox" class="kv-profile-stars" title="Điểm đánh giá trung bình (0-5) và số lượt đánh giá" aria-label="Điểm đánh giá trung bình">
                <svg class="kv-star-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"/>
                </svg>
                <span id="kvProfileStarsAvg" class="kv-star-avg">0.0</span>
                <span id="kvProfileStarsCount" class="kv-star-count">(0)</span>
              </div>
            </div>
          </div>

          <div id="kvAccountTabBody" class="kv-account-tab-body" data-lenis-prevent></div>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-close-modal]')) {
        closePortalModal(overlay);
      }
    });

    const infoBtn = overlay.querySelector('#kvProfileInfoBtn');
    const infoDrawer = overlay.querySelector('#kvProfileInfoDrawer');
    infoBtn?.addEventListener('click', () => {
      const nextOpen = !infoDrawer?.classList.contains('is-open');
      infoDrawer?.classList.toggle('is-open', nextOpen);
      infoBtn.classList.toggle('is-active', nextOpen);
      infoBtn.setAttribute('aria-expanded', String(nextOpen));
    });

    overlay.querySelector('#kvProfileSchoolBtn')?.addEventListener('click', () => {
      closePortalModal(overlay, { immediate: true });
      window.KV_ONBOARDING?.openJoinDialog?.('school');
    });

    overlay.querySelector('#kvProfileClassBtn')?.addEventListener('click', () => {
      closePortalModal(overlay, { immediate: true });
      window.KV_ONBOARDING?.openJoinDialog?.('class');
    });

    overlay.querySelector('#kvEditProfileBtn')?.addEventListener('click', () => {
      closePortalModal(overlay, { immediate: true });
      if (window.KV_SETTINGS?.runAction) {
        window.KV_SETTINGS.runAction('edit-profile');
      } else if (window.KV_PROFILE?.openEditDialog) {
        window.KV_PROFILE.openEditDialog({ returnToSettings: true });
      }
    });

    overlay.querySelector('#kvManageMyPostsBtn')?.addEventListener('click', () => {
      if (window.KV_MY_POSTS?.openModal) {
        closePortalModal(overlay, { immediate: true });
        window.KV_MY_POSTS.openModal();
      } else {
        toast('Đang tải trình quản lý bài viết, vui lòng thử lại sau giây lát.');
      }
    });

    overlay.querySelector('#kvNewPostStub')?.addEventListener('click', () => {
      if (window.KV_EDITOR?.openCreate) {
        closePortalModal(overlay, { immediate: true });
        window.KV_EDITOR.openCreate({});
      } else {
        toast('Đang tải trình soạn bài, vui lòng thử lại sau giây lát.');
      }
    });

    return overlay;
  }

  function refreshAccountOverlay() {
    const overlay = $('#accountOverlay');
    if (!overlay) return;
    const user = state.user || { name: 'Bạn', email: '', provider: 'email' };
    const me = window.KV_ME || null;

    const avatarEl = overlay.querySelector('#kvProfileAvatar');
    const nameEl = overlay.querySelector('#kvProfileName');
    const emailEl = overlay.querySelector('#kvProfileEmail');
    const bioEl = overlay.querySelector('#kvProfileBio');
    const providerEl = overlay.querySelector('#kvProfileProvider');
    const roleEl = overlay.querySelector('#kvProfileRole');
    const schoolBtn = overlay.querySelector('#kvProfileSchoolBtn');
    const schoolLabelEl = overlay.querySelector('#kvProfileSchoolLabel');
    const classBtn = overlay.querySelector('#kvProfileClassBtn');
    const classLabelEl = overlay.querySelector('#kvProfileClassLabel');
    const starsAvgEl = overlay.querySelector('#kvProfileStarsAvg');
    const starsCountEl = overlay.querySelector('#kvProfileStarsCount');

    const displayName = me?.name || user.name || 'Bạn';
    const initialChar = firstGraphemeChar(displayName);
    const avtPath = me?.avatarPath || user.avatarPath || null;
    if (avatarEl) {
      const mountAvtImg = (url) => {
        const img = document.createElement('img');
        img.src = url;
        img.alt = displayName;
        img.onerror = () => {
          if (avatarEl.isConnected) {
            avatarEl.replaceChildren();
            avatarEl.textContent = initialChar;
          }
        };
        avatarEl.replaceChildren(img);
      };
      const syncUrl = avtPath && window.KV_PROFILE?.getCachedAvatarUrlSync?.(avtPath);
      if (syncUrl) {
        mountAvtImg(syncUrl);
      } else {
        avatarEl.replaceChildren();
        avatarEl.textContent = initialChar;
        if (avtPath && window.KV_PROFILE?.resolveAvatarUrl) {
          window.KV_PROFILE.resolveAvatarUrl(avtPath)
            .then((url) => {
              if (!url || !avatarEl.isConnected) return;
              mountAvtImg(url);
            })
            .catch(() => {});
        }
      }
    }
    if (nameEl) {
      nameEl.textContent = displayName;
      nameEl.title = displayName;
    }
    if (emailEl) {
      const emailText = user.email || (user.id ? 'Đăng nhập bằng Google' : 'Chưa liên kết email (chế độ mẫu)');
      emailEl.textContent = emailText;
      emailEl.title = emailText;
    }
    if (bioEl) {
      const bioText = me?.bio || '';
      bioEl.textContent = bioText;
      bioEl.title = bioText;
      bioEl.hidden = !bioText;
    }
    if (providerEl) {
      providerEl.textContent = user.provider === 'google' ? 'Google' : user.id ? 'Email' : 'Email mẫu';
    }
    if (roleEl) {
      if (user.id) {
        roleEl.hidden = false;
        const primaryBadge =
          Array.isArray(me?.roleBadges) && me.roleBadges.length > 0 ? me.roleBadges[0].label : null;
        roleEl.textContent =
          primaryBadge ||
          (me?.isAdmin || user.role === 'admin'
            ? 'Admin Web'
            : me?.isTeacher
              ? me?.schoolName
                ? `Giáo viên · ${me.schoolName}`
                : 'Giáo viên'
              : 'Thành viên');
      } else {
        roleEl.hidden = true;
      }
    }
    if (schoolBtn && schoolLabelEl) {
      const schoolFull = me?.schoolName ? `Trường: ${me.schoolName}` : '+ Tham gia trường';
      schoolLabelEl.textContent = schoolFull;
      schoolBtn.title = schoolFull;
      schoolBtn.classList.toggle('is-joined', Boolean(me?.schoolName));
    }
    if (classBtn && classLabelEl) {
      const studentClasses = Array.isArray(me?.studentClasses)
        ? me.studentClasses
        : Array.isArray(me?.classes)
          ? me.classes.filter((c) => c && c.my_role === 'student')
          : [];
      const firstCls = studentClasses.length ? studentClasses[0] : null;
      const classFull = firstCls
        ? `Lớp: ${firstCls.name}${studentClasses.length > 1 ? ` (+${studentClasses.length - 1})` : ''}`
        : '+ Tham gia lớp';
      classLabelEl.textContent = classFull;
      classBtn.title = classFull;
      classBtn.classList.toggle('is-joined', Boolean(firstCls));
    }

    if (starsAvgEl) starsAvgEl.textContent = '0.0';
    if (starsCountEl) starsCountEl.textContent = '(0)';

    if (user.id && window.KV_AUTH && typeof window.KV_AUTH.fetchMyStarStats === 'function') {
      window.KV_AUTH.fetchMyStarStats(user.id)
        .then((stats) => {
          if (!stats || typeof stats !== 'object') return;
          const rawAvg = Number(stats.avg);
          const rawCount = Number(stats.count);
          if (starsAvgEl && Number.isFinite(rawAvg)) {
            starsAvgEl.textContent = Math.max(0, Math.min(5, rawAvg)).toFixed(1);
          }
          if (starsCountEl && Number.isFinite(rawCount) && rawCount >= 0) {
            starsCountEl.textContent = `(${Math.floor(rawCount)})`;
          }
        })
        .catch(() => {});
    }

    renderAccountTabContent(overlay);
  }

  function openAccountModal() {
    closeAccountMenu(true);
    if (window.KV_SHELL?.openProfile) {
      closeOpenPortalOverlaysForShell();
      if (window.KV_SHELL.getActivePageId?.() !== 'profile') {
        window.KV_SHELL.openProfile();
      }
      return;
    }
    const keepBackdrop = closeOtherInfoModalsForHandoff('#accountOverlay');
    const overlay = ensureAccountOverlay();
    refreshAccountOverlay();
    overlay.hidden = false;
    syncModalBodyState();
    animateModalOpen(overlay, { keepBackdrop });
  }

  // ---------- Modal 2: Cài đặt (Mục mở rộng "Giao diện & Hiển thị" + các mục chức năng) ----------
  function syncMotionSegGroups() {
    const motionPref = getLiteMotionPref();
    const activeIdx = Math.max(0, LITE_MOTION_CHOICES.findIndex((c) => c.key === motionPref));
    document.querySelectorAll('.kv-seg[data-motion-seg]').forEach((segEl) => {
      segEl.style.setProperty('--seg-idx', String(activeIdx));
      segEl.querySelectorAll('.kv-seg-btn[data-motion-choice]').forEach((btn) => {
        const active = btn.dataset.motionChoice === motionPref;
        btn.setAttribute('aria-checked', active ? 'true' : 'false');
        btn.tabIndex = active ? 0 : -1;
      });
    });
  }

  function bindMotionSegGroup(segGroup) {
    if (!segGroup) return;
    segGroup.querySelectorAll('.kv-seg-btn[data-motion-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        setLiteMotionPref(btn.dataset.motionChoice);
      });
    });
    segGroup.addEventListener('keydown', (e) => {
      const dir =
        e.key === 'ArrowRight' || e.key === 'ArrowDown'
          ? 1
          : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
            ? -1
            : 0;
      if (!dir) return;
      e.preventDefault();
      const cur = getLiteMotionPref();
      const idx = LITE_MOTION_CHOICES.findIndex((c) => c.key === cur);
      const next = LITE_MOTION_CHOICES[(idx + dir + LITE_MOTION_CHOICES.length) % LITE_MOTION_CHOICES.length];
      setLiteMotionPref(next.key);
      segGroup.querySelector(`.kv-seg-btn[data-motion-choice="${next.key}"]`)?.focus();
    });
  }

  function buildMotionRowMarkup() {
    const motionButtonsMarkup = LITE_MOTION_CHOICES.map(
      (c) => `<button type="button" class="kv-seg-btn" role="radio" data-motion-choice="${c.key}">${c.label}</button>`
    ).join('');
    return `
      <div class="kv-setting-row kv-mode-motion-row">
        <div class="kv-setting-left">
          <span class="kv-setting-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
            </svg>
          </span>
          <div class="kv-setting-meta">
            <h3 class="kv-setting-name">Chuyển động &amp; Hiệu ứng</h3>
            <p class="kv-setting-desc">Áp dụng cho Giao diện Nhẹ</p>
          </div>
        </div>
        <div class="kv-setting-right">
          <div class="kv-seg" data-motion-seg role="radiogroup" aria-label="Chọn mức chuyển động và hiệu ứng" style="--seg-idx: 0">
            <span class="kv-seg-thumb" aria-hidden="true"></span>
            ${motionButtonsMarkup}
          </div>
        </div>
      </div>
    `;
  }

  function syncSettingsDisplayUI() {
    syncMotionSegGroups();
    const overlay = $('#settingsOverlay');
    if (!overlay) return;

    const modeLabel = MODE_LABELS[state.mode] || 'Chưa chọn';
    const motionPref = getLiteMotionPref();
    const activeIdx = Math.max(0, LITE_MOTION_CHOICES.findIndex((c) => c.key === motionPref));
    const choice = LITE_MOTION_CHOICES[activeIdx] || LITE_MOTION_CHOICES[0];

    const summaryEl = overlay.querySelector('#kvDisplayGroupSummary');
    if (summaryEl) {
      summaryEl.textContent =
        state.mode === 'lite'
          ? `${modeLabel} · Hiệu ứng: ${choice.label}`
          : `${modeLabel} · Hiệu ứng Nhẹ: ${choice.label}`;
    }

    const modeDescEl = overlay.querySelector('#kvSettingModeDesc');
    if (modeDescEl) {
      modeDescEl.textContent = `Đang dùng: ${modeLabel}`;
    }

    const secSummaryEl = overlay.querySelector('#kvSecurityGroupSummary');
    if (secSummaryEl) {
      const user = state.user;
      if (user?.provider === 'google') {
        secSummaryEl.textContent = 'Đăng nhập bằng Google · Mật khẩu và bảo mật';
      } else if (user?.email) {
        secSummaryEl.textContent = `${user.email} · Mật khẩu và bảo mật`;
      } else {
        secSummaryEl.textContent = 'Đổi mật khẩu hoặc xóa tài khoản';
      }
    }

    window.KV_SETTINGS?.syncInlineSettings?.(overlay);
  }

  function setSettingGroupExpanded(overlay, groupKey, expanded) {
    if (!overlay || !groupKey) return;
    const group = overlay.querySelector(`.kv-setting-group[data-setting-group="${groupKey}"]`);
    if (!group) return;
    const headBtn = group.querySelector('.kv-setting-group-head');
    const wrap = group.querySelector('.kv-setting-group-wrap');
    if (!headBtn || !wrap) return;

    const open = !!expanded;
    group.classList.toggle('is-open', open);
    headBtn.setAttribute('aria-expanded', String(open));
    if ('inert' in wrap) wrap.inert = !open;
  }

  function chevronMarkup() {
    return `
      <span class="kv-setting-chev" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <polyline points="6 9 12 15 18 9"/>
        </svg>
      </span>
    `;
  }

  function ensureSettingsOverlay() {
    let overlay = $('#settingsOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'settingsOverlay';
    overlay.className = 'kv-portal-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'kvSettingsTitle');

    const motionButtonsMarkup = LITE_MOTION_CHOICES.map(
      (c) => `<button type="button" class="kv-seg-btn" role="radio" data-motion-choice="${c.key}">${c.label}</button>`
    ).join('');

    overlay.innerHTML = `
      <div class="kv-modal-panel is-narrow">
        <div class="kv-sheet-top">
          <div>
            <h2 id="kvSettingsTitle" class="kv-modal-title">Cài đặt</h2>
          </div>
          <button type="button" class="kv-close-btn" data-close-modal aria-label="Đóng cài đặt">
            ${closeIconMarkup()}
          </button>
        </div>

        <div class="kv-setting-list" data-lenis-prevent>
          <!-- 1. Tài khoản & Bảo mật -->
          <div id="kvSecurityGroup" class="kv-setting-group is-primary-row" data-setting-group="security">
            <button type="button" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvSecurityGroupBody">
              <div class="kv-setting-left">
                <span class="kv-setting-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                  </svg>
                </span>
                <div class="kv-setting-meta">
                  <h3 class="kv-setting-name">Tài khoản &amp; Bảo mật</h3>
                  <p id="kvSecurityGroupSummary" class="kv-setting-desc">Hồ sơ, mật khẩu và bảo mật</p>
                </div>
              </div>
              ${chevronMarkup()}
            </button>

            <div class="kv-setting-group-wrap">
              <div class="kv-setting-group-inner">
                <div id="kvSecurityGroupBody" class="kv-setting-group-body">
                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Chỉnh sửa hồ sơ</h4>
                      <p class="kv-setting-desc">Cập nhật ảnh đại diện, tên hiển thị và lời giới thiệu</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-row-btn" data-setting-action="edit-profile">Chỉnh sửa</button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Đổi mật khẩu</h4>
                      <p class="kv-setting-desc">Cập nhật hoặc đặt lại mật khẩu đăng nhập</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-row-btn is-secondary" data-setting-action="change-password">Đổi mật khẩu</button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Xóa tài khoản</h4>
                      <p class="kv-setting-desc">Xóa vĩnh viễn tài khoản và dữ liệu cá nhân</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-row-btn is-danger" data-setting-action="delete-account">Xóa</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 2. Giao diện & Hiển thị -->
          <div id="kvDisplayGroup" class="kv-setting-group" data-setting-group="display">
            <button type="button" id="kvDisplayGroupBtn" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvDisplayGroupBody">
              <div class="kv-setting-left">
                <span class="kv-setting-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="2.5" y="3.5" width="19" height="13" rx="2.2"/>
                    <line x1="8" y1="20.5" x2="16" y2="20.5"/>
                    <line x1="12" y1="16.5" x2="12" y2="20.5"/>
                  </svg>
                </span>
                <div class="kv-setting-meta">
                  <h3 class="kv-setting-name">Giao diện &amp; Hiển thị</h3>
                  <p id="kvDisplayGroupSummary" class="kv-setting-desc">Chế độ giao diện và hiệu ứng</p>
                </div>
              </div>
              ${chevronMarkup()}
            </button>

            <div id="kvDisplayGroupWrap" class="kv-setting-group-wrap">
              <div class="kv-setting-group-inner">
                <div id="kvDisplayGroupBody" class="kv-setting-group-body">
                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Chế độ giao diện</h4>
                      <p id="kvSettingModeDesc" class="kv-setting-desc">Đang dùng: Không gian 3D (Hố đen)</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" id="kvOpenModeSwitchBtn" class="kv-row-btn">Đổi giao diện</button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow" data-lite-motion-row>
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Chuyển động &amp; Hiệu ứng</h4>
                      <p id="kvMotionSettingDesc" class="kv-setting-desc">Áp dụng cho Giao diện Nhẹ</p>
                    </div>
                    <div class="kv-setting-right">
                      <div class="kv-seg" data-motion-seg role="radiogroup" aria-label="Chuyển động và hiệu ứng Giao diện Nhẹ" style="--seg-idx: 0">
                        <span class="kv-seg-thumb" aria-hidden="true"></span>
                        ${motionButtonsMarkup}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 3. Thông báo học tập -->
          <div id="kvNotifGroup" class="kv-setting-group" data-setting-group="notifications">
            <button type="button" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvNotifGroupBody">
              <div class="kv-setting-left">
                <span class="kv-setting-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/>
                    <path d="M13.73 21a2 2 0 0 1-3.46 0"/>
                  </svg>
                </span>
                <div class="kv-setting-meta">
                  <h3 class="kv-setting-name">Thông báo học tập</h3>
                  <p id="kvNotifGroupSummary" class="kv-setting-desc">Thông báo trên web và email</p>
                </div>
              </div>
              ${chevronMarkup()}
            </button>

            <div class="kv-setting-group-wrap">
              <div class="kv-setting-group-inner">
                <div id="kvNotifGroupBody" class="kv-setting-group-body">
                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Thông báo trên thiết bị</h4>
                      <p class="kv-setting-desc" data-push-device-desc="1">Nhận tin bài tập và kết quả duyệt ngay khi không mở trang.</p>
                    </div>
                    <div class="kv-setting-right kv-pill-row">
                      <button type="button" class="kv-row-btn is-secondary" data-push-test-btn="1" hidden>Gửi thử</button>
                      <button type="button" class="kv-switch" role="switch" aria-checked="false" aria-label="Bật thông báo trên thiết bị này" data-push-device-switch="1">
                        <span class="kv-switch-knob" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Kết quả duyệt bài</h4>
                      <p class="kv-setting-desc">Nhận thông báo khi bài đóng góp có kết quả duyệt</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo kết quả duyệt bài" data-notif-channel="web" data-notif-key="review_result">
                        <span class="kv-switch-knob" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Bài tập và thông báo lớp</h4>
                      <p class="kv-setting-desc">Nhận thông báo khi lớp có bài tập hoặc tin mới</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo bài tập lớp" data-notif-channel="web" data-notif-key="class_posts">
                        <span class="kv-switch-knob" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Yêu cầu vào trường, lớp</h4>
                      <p class="kv-setting-desc">Nhận thông báo về yêu cầu tham gia trường, lớp</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo yêu cầu trường và lớp" data-notif-channel="web" data-notif-key="join_requests">
                        <span class="kv-switch-knob" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Thông báo qua email</h4>
                      <p class="kv-setting-desc">Nhận email khi có bài cần duyệt hoặc kết quả duyệt</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-switch" role="switch" aria-checked="true" aria-label="Bật thông báo qua email" data-notif-channel="email" data-notif-key="review_result">
                        <span class="kv-switch-knob" aria-hidden="true"></span>
                      </button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Hộp thư thông báo</h4>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-row-btn is-secondary" data-setting-action="open-inbox">Mở hộp thư</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- 4. Góp ý & Báo lỗi -->
          <div id="kvFeedbackGroup" class="kv-setting-group" data-setting-group="feedback">
            <button type="button" class="kv-setting-group-head" aria-expanded="false" aria-controls="kvFeedbackGroupBody">
              <div class="kv-setting-left">
                <span class="kv-setting-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>
                  </svg>
                </span>
                <div class="kv-setting-meta">
                  <h3 class="kv-setting-name">Góp ý &amp; Báo lỗi</h3>
                  <p class="kv-setting-desc">Gửi phản hồi hoặc theo dõi trạng thái xử lý</p>
                </div>
              </div>
              ${chevronMarkup()}
            </button>

            <div class="kv-setting-group-wrap">
              <div class="kv-setting-group-inner">
                <div id="kvFeedbackGroupBody" class="kv-setting-group-body">
                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Gửi góp ý hoặc báo lỗi</h4>
                      <p class="kv-setting-desc">Gửi trực tiếp tới quản trị viên</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-row-btn" data-setting-action="feedback-compose">Viết góp ý</button>
                    </div>
                  </div>

                  <div class="kv-setting-subrow">
                    <div class="kv-setting-submeta">
                      <h4 class="kv-setting-subname">Góp ý đã gửi</h4>
                      <p class="kv-setting-desc">Theo dõi trạng thái và phản hồi</p>
                    </div>
                    <div class="kv-setting-right">
                      <button type="button" class="kv-row-btn is-secondary" data-setting-action="feedback-history">Xem lịch sử</button>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-close-modal]')) {
        closePortalModal(overlay);
      }
    });

    overlay.querySelectorAll('.kv-setting-group[data-setting-group]').forEach((group) => {
      const key = group.dataset.settingGroup;
      const headBtn = group.querySelector('.kv-setting-group-head');
      const wrap = group.querySelector('.kv-setting-group-wrap');
      if (wrap && 'inert' in wrap) wrap.inert = true;

      headBtn?.addEventListener('click', () => {
        const isOpen = group.classList.contains('is-open');
        setSettingGroupExpanded(overlay, key, !isOpen);
      });
    });

    overlay.querySelector('#kvOpenModeSwitchBtn')?.addEventListener('click', () => {
      openModeSwitchModal();
    });

    bindMotionSegGroup(overlay.querySelector('.kv-seg[data-motion-seg]'));

    overlay.querySelectorAll('.kv-switch[data-notif-channel]').forEach((sw) => {
      sw.addEventListener('click', () => {
        const channel = sw.dataset.notifChannel;
        const key = sw.dataset.notifKey;
        const nextVal = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', String(nextVal));
        if (window.KV_SETTINGS?.toggleNotifPref) {
          window.KV_SETTINGS.toggleNotifPref(channel, key, nextVal, overlay);
        }
      });
    });

    const pushSwitch = overlay.querySelector('[data-push-device-switch]');
    if (pushSwitch) {
      pushSwitch.addEventListener('click', () => {
        const nextVal = pushSwitch.getAttribute('aria-checked') !== 'true';
        pushSwitch.setAttribute('aria-checked', String(nextVal));
        window.KV_SETTINGS?.toggleDevicePush?.(nextVal, overlay);
      });
    }

    const pushTestBtn = overlay.querySelector('[data-push-test-btn]');
    if (pushTestBtn) {
      pushTestBtn.addEventListener('click', () => {
        window.KV_SETTINGS?.sendTestPush?.(pushTestBtn);
      });
    }

    overlay.querySelectorAll('[data-setting-action]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.settingAction;
        if (!window.KV_SETTINGS?.runAction) {
          toast('Đang tải tính năng, vui lòng thử lại sau giây lát.');
          return;
        }
        closePortalModal(overlay, { immediate: true });
        window.KV_SETTINGS.runAction(action);
      });
    });

    return overlay;
  }

  function collapseAllSettingGroups(overlay) {
    if (!overlay) return;
    overlay.querySelectorAll('.kv-setting-group[data-setting-group]').forEach((group) => {
      setSettingGroupExpanded(overlay, group.dataset.settingGroup, false);
    });
    const list = overlay.querySelector('.kv-setting-list');
    if (list) list.scrollTop = 0;
  }

  function openSettingsModal(options = {}) {
    closeAccountMenu(true);
    if (window.KV_SHELL?.openProfile) {
      closeOpenPortalOverlaysForShell();
      if (window.KV_SHELL.getActivePageId?.() !== 'profile') {
        window.KV_SHELL.openProfile();
      }
      return;
    }
    const keepBackdrop = closeOtherInfoModalsForHandoff('#settingsOverlay');
    const overlay = ensureSettingsOverlay();
    collapseAllSettingGroups(overlay);
    if (options && options.expandDisplay) {
      setSettingGroupExpanded(overlay, 'display', true);
    }
    if (options && options.expandGroup) {
      setSettingGroupExpanded(overlay, options.expandGroup, true);
    }
    syncSettingsDisplayUI();

    overlay.hidden = false;
    syncModalBodyState();
    animateModalOpen(overlay, { keepBackdrop });
  }

  // ---------- Modal 2B: Bảng đổi giao diện (chỉ mở khi bấm nút Đổi trong Cài đặt) ----------
  function ensureModeSwitchOverlay() {
    let overlay = $('#modeSwitchOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'modeSwitchOverlay';
    overlay.className = 'kv-portal-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'kvSwitchTitle');

    overlay.innerHTML = `
      <div class="kv-modal-panel kv-mode-panel">
        <div class="kv-sheet-top">
          <div>
            <h2 id="kvSwitchTitle" class="kv-modal-title">Chọn giao diện hiển thị</h2>
          </div>
          <button type="button" class="kv-close-btn" data-close-switch aria-label="Đóng bảng đổi giao diện">
            ${closeIconMarkup()}
          </button>
        </div>

        <div class="kv-mode-grid">
          <button type="button" class="kv-mode-card" data-switch-mode="3d">
            <div class="kv-mode-top">
              <div class="kv-mode-heading">
                <span class="kv-mode-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="4.2"/>
                    <ellipse cx="12" cy="12" rx="10.2" ry="4" transform="rotate(-18 12 12)"/>
                  </svg>
                </span>
                <h3 class="kv-mode-name">Không gian 3D (Hố đen)</h3>
              </div>
              <span class="kv-mode-tags">
                <span class="kv-mode-tag is-highlight" data-active-badge="3d" hidden>Đang dùng</span>
              </span>
            </div>
            <p class="kv-mode-desc">Không gian 3D tương tác quanh hố đen, phù hợp thiết bị cấu hình cao.</p>
            <span class="kv-mode-cta" data-switch-cta="3d">Chuyển sang 3D →</span>
          </button>

          <button type="button" class="kv-mode-card" data-switch-mode="lite">
            <div class="kv-mode-top">
              <div class="kv-mode-heading">
                <span class="kv-mode-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3.5" y="4.5" width="7.2" height="15" rx="2"/>
                    <rect x="13.3" y="4.5" width="7.2" height="6.4" rx="2"/>
                    <rect x="13.3" y="13.1" width="7.2" height="6.4" rx="2"/>
                  </svg>
                </span>
                <h3 class="kv-mode-name">Giao diện Nhẹ (2D)</h3>
              </div>
              <span class="kv-mode-tags">
                <span class="kv-mode-tag is-highlight" data-active-badge="lite" hidden>Đang dùng</span>
              </span>
            </div>
            <p class="kv-mode-desc">Giao diện 2D gọn nhẹ, tối ưu cho điện thoại và thiết bị cấu hình thấp.</p>
            <span class="kv-mode-cta" data-switch-cta="lite">Chuyển sang Nhẹ →</span>
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('[data-close-switch]')) {
        closePortalModal(overlay);
      }
    });

    overlay.querySelectorAll('[data-switch-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetMode = btn.dataset.switchMode;
        if (!isValidMode(targetMode) || targetMode === state.mode) return;
        switchMode(targetMode);
      });
    });

    return overlay;
  }

  function openModeSwitchModal() {
    closeAccountMenu(true);
    const keepBackdrop = closeOtherInfoModalsForHandoff('#modeSwitchOverlay');
    const overlay = ensureModeSwitchOverlay();
    const current = state.mode;

    overlay.querySelectorAll('[data-switch-mode]').forEach((btn) => {
      const m = btn.dataset.switchMode;
      const isCurrent = m === current;
      btn.classList.toggle('is-active', isCurrent);
      btn.disabled = isCurrent;
      const badge = btn.querySelector(`[data-active-badge="${m}"]`);
      const cta = btn.querySelector(`[data-switch-cta="${m}"]`);
      if (badge) badge.hidden = !isCurrent;
      if (cta) {
        cta.textContent = isCurrent
          ? 'Đang sử dụng'
          : m === '3d'
            ? 'Chuyển sang 3D →'
            : 'Chuyển sang Nhẹ →';
      }
    });

    overlay.hidden = false;
    syncModalBodyState();
    animateModalOpen(overlay, { keepBackdrop });
  }

  // ---------- Tài khoản góc phải (#me / #avatar / #menu — bung ra và thu vào từ phía sau #avatar) ----------
  function closeAccountMenu(immediate = false) {
    const menu = $('#menu');
    const avatar = $('#avatar');
    window.KV_NAV_STACK?.remove?.('kv-portal-menu');
    if (!menu || menu.hidden) return;
    if (avatar) avatar.setAttribute('aria-expanded', 'false');

    const finish = () => {
      menu._closing = false;
      menu.hidden = true;
      menu.style.pointerEvents = '';
      if (window.gsap) window.gsap.set(menu, { clearProps: 'transform,opacity' });
    };

    const motion = effectivePortalMotion();
    if (immediate || !window.gsap || motion === 'fast') {
      if (window.gsap) window.gsap.killTweensOf(menu);
      finish();
      return;
    }

    if (menu._closing) return;
    menu._closing = true;
    menu.style.pointerEvents = 'none';
    window.gsap.killTweensOf(menu);

    window.gsap.to(menu, {
      opacity: 0,
      scale: 0.16,
      duration: 0.22,
      ease: 'power2.in',
      onComplete: finish,
    });
  }

  function openAccountMenu() {
    const menu = $('#menu');
    const avatar = $('#avatar');
    if (!menu || !avatar) return;

    menu._closing = false;
    menu.style.pointerEvents = '';
    menu.hidden = false;
    avatar.setAttribute('aria-expanded', 'true');
    window.KV_NAV_STACK?.push?.({
      id: 'kv-portal-menu',
      priority: 25,
      trackHistory: false,
      isOpen: () => Boolean(menu && !menu.hidden && !menu._closing),
      onBack: () => closeAccountMenu(),
    });

    if (!window.gsap) return;
    window.gsap.killTweensOf(menu);
    const motion = effectivePortalMotion();
    if (motion === 'fast') {
      window.gsap.set(menu, { clearProps: 'transform,opacity' });
      return;
    }
    window.gsap.fromTo(
      menu,
      { opacity: 0, scale: 0.16 },
      { opacity: 1, scale: 1, duration: 0.35, ease: 'back.out(1.28)', clearProps: 'transform,opacity' }
    );
  }

  function syncTopAccount(user) {
    const me = $('#me');
    const letterEl = $('#avatarLetter');
    const whoEl = $('#who');
    const metaEl = $('#whoMeta');
    const providerEl = $('#whoProvider');
    const displayName = user?.name || 'Bạn';
    const email = (user?.email || '').trim();
    const provider = String(user?.provider || '').toLowerCase();

    if (letterEl) letterEl.textContent = displayName[0].toUpperCase();
    if (whoEl) whoEl.textContent = displayName;
    if (metaEl) {
      metaEl.textContent = email;
      metaEl.hidden = !email;
    }
    if (providerEl) {
      const providerLabel =
        provider === 'google'
          ? 'Tài khoản Google'
          : email
            ? 'Tài khoản Email'
            : '';
      providerEl.textContent = providerLabel;
      providerEl.hidden = !providerLabel;
    }
    if (me) me.hidden = false;
    window.KV_PROFILE?.syncOuterTopAvatar?.();
    window.KV_SHELL?.refreshDockVisibility?.();
  }

  function bindAccountControls() {
    const avatar = $('#avatar');
    const menu = $('#menu');

    if (avatar && menu) {
      avatar.addEventListener('click', (e) => {
        e.stopPropagation();
        if (menu.hidden || menu._closing) {
          openAccountMenu();
        } else {
          closeAccountMenu();
        }
      });
    }

    $('#logout')?.addEventListener('click', logout);

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#me')) closeAccountMenu();
    });

    // Capture phase để đóng modal/menu của portal trước khi Esc ảnh hưởng tới 3D hoặc Lite bên dưới
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key !== 'Escape') return;
        if (window.KV_NAV_STACK?.hasActive?.()) return;
        if (closeAnyInfoModal()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          return;
        }
        const m = $('#menu');
        if (m && !m.hidden) {
          e.preventDefault();
          e.stopImmediatePropagation();
          closeAccountMenu();
        }
      },
      true
    );
  }

  // ---------- Bảng hỏi chọn giao diện sau mỗi lần đăng nhập (Mode Picker) ----------
  function ensureModeOverlay() {
    let overlay = $('#modeOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'modeOverlay';
    overlay.className = 'kv-portal-overlay';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'kvModeTitle');

    overlay.innerHTML = `
      <div class="kv-modal-panel kv-mode-panel">
        <div class="kv-modal-head">
          <h2 id="kvModeTitle" class="kv-modal-title">Chọn giao diện hiển thị</h2>
        </div>

        <div class="kv-mode-grid">
          <button type="button" class="kv-mode-card" data-mode="3d">
            <div class="kv-mode-top">
              <div class="kv-mode-heading">
                <span class="kv-mode-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <circle cx="12" cy="12" r="4.2"/>
                    <ellipse cx="12" cy="12" rx="10.2" ry="4" transform="rotate(-18 12 12)"/>
                    <circle cx="18.5" cy="7.2" r="1" fill="currentColor" stroke="none"/>
                  </svg>
                </span>
                <h3 class="kv-mode-name">Không gian 3D (Hố đen)</h3>
              </div>
            </div>
            <p class="kv-mode-desc">Không gian 3D tương tác quanh hố đen, phù hợp thiết bị cấu hình cao.</p>
            <span class="kv-mode-cta">Vào giao diện 3D →</span>
          </button>

          <button type="button" class="kv-mode-card" data-mode="lite">
            <div class="kv-mode-top">
              <div class="kv-mode-heading">
                <span class="kv-mode-icon" aria-hidden="true">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                    <rect x="3.5" y="4.5" width="7.2" height="15" rx="2"/>
                    <rect x="13.3" y="4.5" width="7.2" height="6.4" rx="2"/>
                    <rect x="13.3" y="13.1" width="7.2" height="6.4" rx="2"/>
                  </svg>
                </span>
                <h3 class="kv-mode-name">Giao diện Nhẹ (2D)</h3>
              </div>
            </div>
            <p class="kv-mode-desc">Giao diện 2D gọn nhẹ, tối ưu cho điện thoại và thiết bị cấu hình thấp.</p>
            <span class="kv-mode-cta">Vào giao diện Nhẹ →</span>
          </button>
        </div>

        ${buildMotionRowMarkup()}

        <div class="kv-mode-foot">
          <span id="kvModeUserLabel">Tài khoản: Bạn</span>
          <button type="button" id="kvModeBackLogin" class="kv-link-btn">Đổi tài khoản khác</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    bindMotionSegGroup(overlay.querySelector('.kv-seg[data-motion-seg]'));

    overlay.querySelectorAll('.kv-mode-card[data-mode]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (state.isBooting) return;
        const chosen = btn.dataset.mode;
        if (!isValidMode(chosen)) return;
        saveMode(chosen);
        markModeChosen(state.user);
        overlay.querySelectorAll('.kv-mode-card[data-mode]').forEach((b) => {
          b.disabled = true;
        });
        await showVeil();
        document.body.classList.remove('choosing-mode');
        overlay.hidden = true;
        bootMode(chosen, state.user, { showToast: true, reason: 'saved', settleMs: 140 });
      });
    });

    $('#kvModeBackLogin')?.addEventListener('click', async () => {
      if (state.isBooting || state.isLoggingOut) return;
      state.isLoggingOut = true;
      try {
        await window.KV_AUTH?.signOut?.();
      } catch {
        // Bỏ qua lỗi mạng nếu chỉ đang đổi tài khoản cục bộ
      } finally {
        state.isLoggingOut = false;
      }
      state.user = null;
      overlay.hidden = true;
      showLoginStep();
    });

    return overlay;
  }

  function showModePicker(user) {
    const overlay = ensureModeOverlay();
    const label = $('#kvModeUserLabel');
    if (label) {
      label.textContent = user.email ? `Đang đăng nhập: ${user.name} (${user.email})` : `Đang đăng nhập: ${user.name}`;
    }

    overlay.querySelectorAll('.kv-mode-card[data-mode]').forEach((b) => {
      b.disabled = false;
    });

    document.body.classList.remove('locked');
    document.body.classList.add('choosing-mode');
    syncMotionSegGroups();
    overlay.hidden = false;
    window.KV_SHELL?.refreshDockVisibility?.();
    animateModalOpen(overlay);
    endBoot();
  }

  function waitForSubjectsReady(timeoutMs = 4500, reason = '') {
    if (IS_FILE_PROTOCOL || window.StudyData?.__kvSubjectsLoaded) {
      return Promise.resolve();
    }
    if (!window.KV_SB && reason !== 'switch') {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let settled = false;
      let pollId = 0;
      let timerId = 0;
      let fallbackReloadId = 0;

      function done() {
        if (settled) return;
        settled = true;
        clearTimeout(timerId);
        clearTimeout(fallbackReloadId);
        clearInterval(pollId);
        window.removeEventListener('kv:subjects-ready', done);
        resolve();
      }

      window.addEventListener('kv:subjects-ready', done, { once: true });
      timerId = setTimeout(done, timeoutMs);

      pollId = setInterval(() => {
        if (window.StudyData?.__kvSubjectsLoaded) {
          done();
        }
      }, 60);

      // Không gọi KV_ADAPTER.reload() ngay lập tức vì initStudyDataAdapter đang tải (gọi đè sẽ hủy loadSeq).
      // Chỉ kích dự phòng 1 lần nếu sau 1.5s vẫn chưa thấy cờ __kvSubjectsLoaded.
      fallbackReloadId = setTimeout(() => {
        if (settled || window.StudyData?.__kvSubjectsLoaded) return;
        if (window.KV_ADAPTER?.isLoading?.()) return;
        if (window.KV_ADAPTER?.reload) {
          Promise.resolve(window.KV_ADAPTER.reload())
            .then(() => {
              if (window.StudyData?.__kvSubjectsLoaded) done();
            })
            .catch(() => done());
        }
      }, 1500);
    });
  }

  // ---------- Khởi chạy chế độ đã chọn (3D hoặc Nhẹ) ----------
  async function bootMode(mode, user, options = {}) {
    if (!isValidMode(mode) || !user || state.isBooting) return;
    state.isBooting = true;
    state.bootReady = false;
    state.mode = mode;
    state.user = user;
    syncDocumentMotionAttr();

    const sceneEl = $('#scene');
    const uiEl = $('#ui');
    const hintEl = $('#hint');
    const liteShell = $('#liteShell');
    let deferLiteIntro = false;

    try {
      if (mode === 'lite') {
        if (sceneEl) sceneEl.hidden = true;
        if (uiEl) uiEl.hidden = true;
        if (hintEl) hintEl.hidden = true;
        if (liteShell) {
          liteShell.style.visibility = 'hidden';
          liteShell.hidden = false;
        }

        document.documentElement.classList.add('lite-root');
        document.body.classList.remove('locked', 'choosing-mode', 'booting-3d');
        document.body.classList.add('lite', 'is-locked');

        await loadModeAssets('lite');
        if (liteShell) liteShell.style.visibility = '';
        deferLiteIntro = getLiteMotionPref() !== 'fast' && isBootVeilOn();
        if (window.LiteApp && typeof window.LiteApp.login === 'function') {
          window.LiteApp.login(user.name, { deferIntro: deferLiteIntro });
        } else {
          document.body.classList.remove('is-locked');
        }
      } else {
        if (liteShell) liteShell.hidden = true;
        if (sceneEl) sceneEl.hidden = false;
        if (uiEl) uiEl.hidden = false;

        document.documentElement.classList.remove('lite-root');
        // Gỡ locked trước khi nạp blackhole.js để #scene có clientWidth/clientHeight thật (không bị 0x0)
        document.body.classList.remove('lite', 'is-locked', 'choosing-mode', 'locked');
        document.body.classList.add('booting-3d');

        await loadModeAssets('3d');
        document.body.classList.remove('booting-3d');
        if (window.KnowVerse3D && typeof window.KnowVerse3D.enter === 'function') {
          window.KnowVerse3D.enter(user.name);
        }
      }

      state.bootedMode = mode;
      syncTopAccount(user);
      syncSettingsDisplayUI();
      window.KV_SCOPE?.syncScopeToMountedMode?.();

      // Chờ tải xong danh sách môn từ DB trước khi ẩn màn chờ #kvBoot để tránh giật khung trống
      await waitForSubjectsReady(4500, options.reason || '');

      if (mode === 'lite' && deferLiteIntro && window.LiteApp?.prepareHomeIntro) {
        window.LiteApp.prepareHomeIntro();
      }

      if (options.settleMs > 0) {
        await waitMs(options.settleMs);
      }

      afterPaint(() => {
        endBoot(() => {
          state.bootReady = true;
          window.dispatchEvent(new CustomEvent('kv:portal-ready', { detail: { mode } }));
          if (deferLiteIntro && window.LiteApp && typeof window.LiteApp.playHomeIntroBounce === 'function') {
            window.LiteApp.playHomeIntroBounce();
          }
          if (options.showToast) {
            const prefix = options.reason === 'switch' ? 'Đã chuyển sang' : 'Đã mở';
            toast(`${prefix}: ${MODE_LABELS[mode]}`);
          }
        });
      });
    } catch (err) {
      if (liteShell) liteShell.style.visibility = '';
      endBoot(() => {
        toast((err && err.message) || 'Không khởi tạo được giao diện.');
      });
    } finally {
      state.isBooting = false;
    }
  }

  // ---------- Đăng nhập / Chuyển chế độ / Đăng xuất ----------
  function handleAuthenticated(user) {
    state.user = user;
    const loginEl = $('#login');
    const proceed = async () => {
      if (loginEl) {
        loginEl.hidden = true;
        loginEl.style.opacity = '';
        loginEl.style.transform = '';
      }
      document.body.classList.remove('locked');
      document.body.classList.add('choosing-mode');
      const savedMode = getSavedMode();
      const willAutoBoot = Boolean(savedMode && (!ALWAYS_ASK_MODE_ON_LOGIN || isModeChosenFor(user)));

      if (!willAutoBoot) {
        endBoot();
        if (window.KV_ONBOARDING?.beforeModeSelect) {
          try {
            await window.KV_ONBOARDING.beforeModeSelect(user);
          } catch (err) {
            console.error('[KV_PORTAL] onboarding error:', err);
          }
        }
        showModePicker(user);
        return;
      }

      let needsOnboardingCheck = false;
      if (window.KV_ONBOARDING?.beforeModeSelect && user?.id && !user.schoolId) {
        try {
          needsOnboardingCheck = window.localStorage.getItem(`knowverse_school_prompt_done_${user.id}`) !== '1';
        } catch {
          needsOnboardingCheck = true;
        }
      }
      if (needsOnboardingCheck) {
        endBoot();
        try {
          await window.KV_ONBOARDING.beforeModeSelect(user);
        } catch (err) {
          console.error('[KV_PORTAL] onboarding error:', err);
        }
      }

      if (!isBootVeilOn()) {
        await showVeil();
      }
      bootMode(savedMode, user, { showToast: false, reason: 'auto' });
    };

    if (loginEl && !loginEl.hidden && window.gsap && !isBootVeilOn()) {
      window.gsap.to(loginEl, {
        opacity: 0,
        scale: 0.96,
        duration: 0.26,
        ease: 'power2.in',
        onComplete: proceed,
      });
    } else {
      proceed();
    }
  }

  function showLoginStep() {
    state.bootReady = false;
    delete document.documentElement.dataset.motion;
    document.body.classList.remove('choosing-mode', 'booting-3d', 'kv-modal-open');
    document.body.classList.add('locked');
    const modeOverlay = $('#modeOverlay');
    if (modeOverlay) modeOverlay.hidden = true;
    const loginEl = $('#login');
    if (loginEl) {
      loginEl.hidden = false;
      loginEl.style.opacity = '';
      loginEl.style.transform = '';
    }
    endBoot();
  }

  function loginFromAuth(authUser) {
    if (!authUser) return;
    // Nếu vừa reload để đổi giao diện 3D <-> Nhẹ thì chỉ cập nhật hồ sơ mới, không mở lại bảng hỏi giao diện
    if (state.bootedMode || state.isBooting || state.handoffActive) {
      state.user = authUser;
      syncTopAccount(authUser);
      return;
    }
    handleAuthenticated(authUser);
  }

  function onRemoteSignOut() {
    if (state.isLoggingOut) return;
    if (state.bootedMode || state.isBooting || document.body.classList.contains('choosing-mode')) {
      consumeSwitchHandoff();
      clearUrlHash();
      window.location.reload();
    }
  }

  async function switchMode(newMode) {
    if (!isValidMode(newMode) || !state.user || state.isBooting) return;
    saveMode(newMode);
    markModeChosen(state.user);
    if (state.bootedMode === newMode) {
      toast(`Đang sử dụng ${MODE_LABELS[newMode]}`);
      return;
    }
    closeAccountMenu(true);

    // Giữ nguyên lớp nền tối của modal phía dưới khi #kvBoot phủ đen lên để không bị nháy sáng giữa chừng
    const motion = effectivePortalMotion();
    ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].forEach((sel) => {
      const ov = $(sel);
      if (!ov || ov.hidden) return;
      ov.style.pointerEvents = 'none';
      const panel = ov.querySelector('.kv-modal-panel');
      if (panel && window.gsap && motion !== 'fast') {
        window.gsap.killTweensOf(panel);
        window.gsap.to(panel, { opacity: 0, scale: 0.9, y: 12, duration: 0.24, ease: 'power2.in' });
      }
    });

    await showVeil();
    writeSwitchHandoff({ user: state.user, mode: newMode });
    clearUrlHash();
    window.location.reload();
  }

  async function logout() {
    if (state.isLoggingOut) return;
    state.isLoggingOut = true;
    closeAccountMenu(true);
    ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].forEach((s) => closePortalModal($(s), { immediate: true }));
    try {
      await window.KV_AUTH?.signOut?.();
    } catch {
      // Vẫn tiếp tục dọn phiên trình duyệt để người dùng thoát hẳn về màn đăng nhập
    }
    state.user = null;
    state.mode = null;
    state.bootReady = false;
    try {
      window.sessionStorage.removeItem('kv_pending_deep_route_v1');
    } catch {
      // Bỏ qua
    }
    clearUrlHash();
    window.location.reload();
  }

  // ---------- Khởi tạo Portal ----------
  function init() {
    bindAccountControls();
    bootSafetyTimer = setTimeout(endBoot, 6000); // chốt an toàn: mạng treo / lỗi nạp cũng không che mãi

    // Kiểm tra xem có đang chuyển thẳng giữa 3D <-> Nhẹ sau khi đổi trong Cài đặt không
    const handoff = consumeSwitchHandoff();
    if (handoff) {
      state.handoffActive = true;
      const loginEl = $('#login');
      if (loginEl) loginEl.hidden = true;
      bootMode(handoff.mode, handoff.user, { showToast: true, reason: 'switch', settleMs: 160 }).finally(() => {
        state.handoffActive = false;
      });
      return;
    }

    // Luôn bắt đầu sạch ở màn hình đăng nhập 1 màu (giữ nguyên hash nếu là callback xác thực Supabase hoặc đang mở deep route)
    let hasStoredDeep = false;
    try {
      hasStoredDeep = Boolean(window.sessionStorage.getItem('kv_pending_deep_route_v1'));
    } catch {
      hasStoredDeep = false;
    }
    if (!hasAuthHash() && !hasLiteRouteHash() && !window.__kvInitialRoute && !window.__kvPendingDeepRoute && !hasStoredDeep) {
      clearUrlHash();
    }
    document.body.className = 'locked';

    if (IS_FILE_PROTOCOL) {
      endBoot(); // chạy cục bộ không có bước khôi phục phiên
      // Dự phòng đăng nhập mẫu khi người dùng mở trực tiếp bằng file:/// (trình duyệt chặn ES module)
      toast('Đang chạy chế độ ngoại tuyến (dữ liệu mẫu).', { duration: 3200 });
      const emailEl = $('#email');
      const passEl = $('#pass');
      const emailErr = $('[data-err="email"]');
      const passErr = $('[data-err="pass"]');
      const backAuthBtn = $('#kvBackAuth');
      const googleBtn = $('#google');
      const orRow = $('#loginForm .or');
      const emailEntryBtn = $('#kvEmailEntry');
      const submitBtn = $('#loginForm button[type="submit"]');

      const setLocalView = (showEmailForm) => {
        if (backAuthBtn) backAuthBtn.hidden = !showEmailForm;
        if (googleBtn) googleBtn.hidden = showEmailForm;
        if (orRow) orRow.hidden = showEmailForm;
        if (emailEntryBtn) emailEntryBtn.hidden = showEmailForm;
        if (emailEl?.closest('label')) emailEl.closest('label').hidden = !showEmailForm;
        if (passEl?.closest('label')) passEl.closest('label').hidden = !showEmailForm;
        if (submitBtn) submitBtn.hidden = !showEmailForm;
        if (emailErr) emailErr.textContent = '';
        if (passErr) passErr.textContent = '';
        emailEl?.classList.remove('is-invalid');
        passEl?.classList.remove('is-invalid');
      };

      emailEntryBtn?.addEventListener('click', () => {
        setLocalView(true);
        emailEl?.focus();
      });
      backAuthBtn?.addEventListener('click', () => setLocalView(false));
      emailEl?.addEventListener('input', () => {
        if (emailErr) emailErr.textContent = '';
        emailEl.classList.remove('is-invalid');
      });
      passEl?.addEventListener('input', () => {
        if (passErr) passErr.textContent = '';
        passEl.classList.remove('is-invalid');
      });

      $('#loginForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (state.isBooting) return;
        const email = (emailEl?.value || '').trim();
        const pw = passEl?.value || '';
        let bad = false;
        if (!email) {
          if (emailErr) emailErr.textContent = 'Chưa nhập email';
          emailEl?.classList.add('is-invalid');
          bad = true;
        }
        if (!pw) {
          if (passErr) passErr.textContent = 'Chưa nhập mật khẩu';
          passEl?.classList.add('is-invalid');
          bad = true;
        }
        if (bad) return;
        const name = (email.split('@')[0] || 'Bạn').trim() || 'Bạn';
        handleAuthenticated({ name, email, provider: 'email' });
      });

      googleBtn?.addEventListener('click', () => {
        if (state.isBooting) return;
        handleAuthenticated({ name: 'Bạn', email: '', provider: 'google' });
      });
    } else {
      // Khi chạy trên HTTP/Vite: chặn submit thuần đề phòng user bấm trước khi /src/main.js nạp xong
      $('#loginForm')?.addEventListener('submit', (e) => e.preventDefault());
    }
  }

  const portal = {
    state,
    get currentUser() {
      return state.user;
    },
    get currentMode() {
      return state.mode;
    },
    getSavedMode,
    saveMode,
    clearSavedMode,
    getLiteMotionPref,
    setLiteMotionPref,
    showLoginStep,
    loginFromAuth,
    onRemoteSignOut,
    clearModeChosen,
    showVeil,
    endBoot,
    openAccountModal,
    refreshAccountOverlay,
    syncTopAccount,
    openSettingsModal,
    openModeSwitchModal,
    switchMode,
    logout,
    toast,
    onModeSaved: null,
  };

  window.KnowVersePortal = portal;
  init();
})();
