/* js/portal/asset-manifest.js
 * Nguồn sự thật duy nhất cho danh sách CSS / JS theo chế độ (3D Hố đen vs Giao diện Nhẹ)
 * và bộ nạp tài nguyên có gắn phiên bản chống Version Skew.
 */
(() => {
  'use strict';

  const IS_FILE_PROTOCOL = window.location.protocol === 'file:';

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
      'js/ui/detail-content.js',
      'js/lite/lite-detail.js',
      'js/lite/lite-app.js',
    ],
  };

  const MODE_LABELS = {
    '3d': 'Không gian 3D (Hố đen)',
    lite: 'Giao diện Nhẹ (2D)',
  };

  const LITE_MOTION_CHOICES = [
    { key: 'full', label: 'Đầy đủ' },
    { key: 'fast', label: 'Nhanh' },
  ];

  function withAssetVersion(href) {
    if (IS_FILE_PROTOCOL) return href;
    const ver = typeof window.__KV_ASSET_VER__ === 'string' ? window.__KV_ASSET_VER__.trim() : '';
    if (!ver || typeof href !== 'string') return href;
    if (!/^(?:js|styles)\//.test(href)) return href;
    if (/[?&]v=/.test(href)) return href;
    const sep = href.includes('?') ? '&' : '?';
    return `${href}${sep}v=${encodeURIComponent(ver)}`;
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
    // 3D: nạp song song CSS trước để .sbbh có kích thước chuẩn, sau đó tải song song các script (giữ thứ tự nhờ async=false)
    await Promise.all(cssList.map(loadStylesheet));
    await Promise.all(jsList.map(loadScript));
  }

  window.KVPortalParts = window.KVPortalParts || {};
  window.KVPortalParts.assetManifest = {
    IS_FILE_PROTOCOL,
    MODE_CSS,
    MODE_JS,
    MODE_LABELS,
    LITE_MOTION_CHOICES,
    withAssetVersion,
    loadStylesheet,
    loadScript,
    loadModeAssets,
  };
})();
