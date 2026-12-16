/**
 * js/lite/lite-theme.js
 * Lớp Presenter mỏng đọc hệ màu 2 tông giàu chiều sâu từ nguồn duy nhất window.StudyData:
 * - Nền trang chính Lite 2D dùng tông xanh-đen sâu cùng họ bảng Cài đặt (#05070d) kết hợp họa tiết trắng & ánh sắc môn trầm.
 * - Thẻ dùng gradient 2 màu thuần suy từ đúng 2 màu đã chọn + viền 1.5px 2 màu sáng rõ hơn nền.
 * - applyCardVars() đổ đủ toàn bộ biến CSS lên từng thẻ / stage / hero / detail panel để không chớp xám khi morph.
 */
(function (global) {
  'use strict';

  const DEEP_BG = '#09090b';
  const cache = new Map();
  let unsubscribeSubjects = null;
  let currentKey = null;
  let currentSig = null;
  let rootBaseApplied = false;

  function sd() {
    return global.StudyData || {};
  }

  function slugOf(name) {
    if (!name || name === 'home') return 'home';
    const subjects = sd().SUBJECTS || {};
    const info = subjects[name];
    if (info && typeof info.slug === 'string' && info.slug.trim()) {
      return info.slug.trim();
    }
    return String(name)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'mon-hoc';
  }

  function nameOfSlug(slug) {
    const clean = String(slug || '').trim().toLowerCase();
    if (!clean) return null;
    const subjects = sd().SUBJECTS || {};
    return Object.keys(subjects).find((name) => slugOf(name) === clean) || null;
  }

  function rgb(hex) {
    const study = sd();
    const clean = typeof study.parseHexColor === 'function' ? study.parseHexColor(hex) : null;
    if (clean) {
      const n = parseInt(clean.slice(1), 16);
      return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
    }
    let h = String(hex || '').replace('#', '').trim();
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return '223, 229, 235';
    const n = parseInt(h, 16);
    return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`;
  }

  function computeSurfaceColors(accentHex, darkHex) {
    const study = sd();
    if (typeof study.computeCardSurface === 'function') {
      return study.computeCardSurface(accentHex, darkHex);
    }
    return {
      bg1: '#161b2b',
      bg2: '#0b0e18',
      bg1Hover: '#1e253a',
      bg2Hover: '#101524',
      bd1: 'rgba(255, 255, 255, 0.26)',
      bd2: 'rgba(255, 255, 255, 0.12)',
      bd1Hover: 'rgba(255, 255, 255, 0.50)',
      bd2Hover: 'rgba(255, 255, 255, 0.24)',
      rimTop: 'rgba(255, 255, 255, 0.16)',
      iconBg: 'radial-gradient(circle at 38% 28%, rgba(255, 255, 255, 0.18) 0%, #0b0e18 100%)',
      iconBorder: 'rgba(255, 255, 255, 0.32)',
      arrowBg: 'linear-gradient(145deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.06) 100%)',
      arrowBorder: 'rgba(255, 255, 255, 0.28)',
      washA: 'rgba(148, 163, 184, 0.08)',
      washB: 'rgba(51, 65, 85, 0.05)',
    };
  }

  function buildSignature(key, tokens) {
    return `${key}|${tokens.light}|${tokens.dark}|${tokens.surface?.bg1 || ''}|${tokens.surface?.bg2 || ''}`;
  }

  function getTheme(key) {
    const study = sd();
    const subjects = study.SUBJECTS || {};
    const isHome = !key || key === 'home' || !subjects[key];
    const resolvedKey = isHome ? 'home' : key;
    const info = isHome ? null : subjects[resolvedKey];

    const tokens = isHome
      ? (typeof study.getHomeTheme === 'function' ? study.getHomeTheme() : {})
      : (typeof study.getSubjectTheme === 'function'
          ? study.getSubjectTheme(resolvedKey)
          : study.resolveSubjectTheme?.(info)) || {};

    const light = tokens.light || tokens.accent || '#f4f4f5';
    const dark = tokens.dark || tokens.accentDark || '#a1a1aa';
    const surface = tokens.surface || computeSurfaceColors(light, dark);
    const sig = buildSignature(resolvedKey, { light, dark, surface });

    const cached = cache.get(resolvedKey);
    if (cached && cached.sig === sig) return cached;

    const theme = {
      ...tokens,
      key: resolvedKey,
      sig,
      slug: isHome ? 'home' : slugOf(resolvedKey),
      light,
      dark,
      accent: light,
      accentDark: dark,
      lightRgb: tokens.lightRgb || rgb(light),
      darkRgb: tokens.darkRgb || rgb(dark),
      bgHex: DEEP_BG,
      surface,
      cardBg1: surface.bg1,
      cardBg2: surface.bg2,
      cardBorder: tokens.cardBorder || surface.bd1,
      btnGrad: tokens.btnGrad || `linear-gradient(135deg, ${light}, ${dark})`,
      onAccent: tokens.onAccent || '#09090b',
      soft: tokens.soft || '#a1a1aa',
    };
    cache.set(resolvedKey, theme);
    return theme;
  }

  function clearCache(key) {
    if (typeof key === 'string' && key) cache.delete(key);
    else cache.clear();
    currentSig = null;
  }

  function resolveThemeFromArg(subjectOrInfo) {
    if (typeof subjectOrInfo === 'string') {
      return getTheme(subjectOrInfo);
    }
    if (subjectOrInfo && typeof subjectOrInfo === 'object') {
      if (subjectOrInfo.name && sd().SUBJECTS?.[subjectOrInfo.name]) {
        return getTheme(subjectOrInfo.name);
      }
      if (subjectOrInfo.theme) {
        const t = subjectOrInfo.theme;
        const light = t.light || t.accent || '#7dd3fc';
        const dark = t.dark || t.accentDark || '#0284c7';
        const surface = t.surface || computeSurfaceColors(light, dark);
        return {
          ...t,
          light,
          dark,
          accent: light,
          accentDark: dark,
          lightRgb: t.lightRgb || rgb(light),
          darkRgb: t.darkRgb || rgb(dark),
          bgHex: DEEP_BG,
          surface,
        };
      }
      const light = subjectOrInfo.accent || subjectOrInfo.colors?.light || '#7dd3fc';
      const dark = subjectOrInfo.accentDark || subjectOrInfo.colors?.dark || '#0284c7';
      const resolved = sd().resolveSubjectTheme?.({ light, dark }) || {};
      const surface = resolved.surface || computeSurfaceColors(light, dark);
      return {
        ...resolved,
        light,
        dark,
        accent: light,
        accentDark: dark,
        lightRgb: resolved.lightRgb || rgb(light),
        darkRgb: resolved.darkRgb || rgb(dark),
        bgHex: DEEP_BG,
        surface,
      };
    }
    return getTheme('home');
  }

  function writeSurfaceVars(styleObj, theme) {
    const s = theme.surface || computeSurfaceColors(theme.light, theme.dark);
    styleObj.setProperty('--bg', DEEP_BG);
    styleObj.setProperty('--lite-bg', DEEP_BG);
    styleObj.setProperty('--lite-wash-a', s.washA || `rgba(${theme.lightRgb}, 0.10)`);
    styleObj.setProperty('--lite-wash-b', s.washB || `rgba(${theme.darkRgb}, 0.065)`);
    styleObj.setProperty('--accent', theme.light);
    styleObj.setProperty('--accent-rgb', theme.lightRgb);
    styleObj.setProperty('--accent-dark', theme.dark);
    styleObj.setProperty('--accent-dark-rgb', theme.darkRgb);
    styleObj.setProperty('--support', theme.dark);
    styleObj.setProperty('--support-rgb', theme.darkRgb);
    styleObj.setProperty('--glow', theme.glow2d || theme.glow || `rgba(${theme.lightRgb}, 0.28)`);
    styleObj.setProperty('--glow-dark', theme.glow2dDark || theme.glowDark || `rgba(${theme.darkRgb}, 0.34)`);
    styleObj.setProperty('--soft', theme.soft || '#a1a1aa');
    styleObj.setProperty('--btn-grad', theme.btnGrad);
    styleObj.setProperty('--on-accent', theme.onAccent || '#09090b');

    styleObj.setProperty('--card-accent', theme.light);
    styleObj.setProperty('--card-accent-rgb', theme.lightRgb);
    styleObj.setProperty('--card-accent-dark', theme.dark);
    styleObj.setProperty('--card-accent-dark-rgb', theme.darkRgb);
    styleObj.setProperty('--card-glow', theme.glow2d || theme.glow || `rgba(${theme.lightRgb}, 0.28)`);
    styleObj.setProperty('--card-glow-dark', theme.glow2dDark || theme.glowDark || `rgba(${theme.darkRgb}, 0.34)`);
    styleObj.setProperty('--card-spot', theme.cardSpot || `rgba(${theme.lightRgb}, 0.12)`);
    styleObj.setProperty('--card-bg-1', s.bg1);
    styleObj.setProperty('--card-bg-2', s.bg2);
    styleObj.setProperty('--card-bg-1-hover', s.bg1Hover);
    styleObj.setProperty('--card-bg-2-hover', s.bg2Hover);
    styleObj.setProperty('--card-bd-1', s.bd1);
    styleObj.setProperty('--card-bd-2', s.bd2);
    styleObj.setProperty('--card-bd-1-hover', s.bd1Hover);
    styleObj.setProperty('--card-bd-2-hover', s.bd2Hover);
    styleObj.setProperty('--card-rim-top', s.rimTop || `rgba(${theme.lightRgb}, 0.28)`);
    styleObj.setProperty('--card-border', theme.cardBorder || s.bd1);
    styleObj.setProperty('--card-icon-bg', s.iconBg);
    styleObj.setProperty('--card-icon-border', s.iconBorder);
    styleObj.setProperty('--card-arrow-bg', s.arrowBg);
    styleObj.setProperty('--card-arrow-border', s.arrowBorder);
    styleObj.setProperty('--card-btn-grad', theme.btnGrad);

    styleObj.setProperty('--sc-accent', theme.light);
    styleObj.setProperty('--sc-accent-dark', theme.dark);
    styleObj.setProperty('--sc-bg-top', s.bg1);
    styleObj.setProperty('--sc-bg-bottom', s.bg2);
    styleObj.setProperty('--sc-bg-top-hover', s.bg1Hover);
    styleObj.setProperty('--sc-bg-bottom-hover', s.bg2Hover);
    styleObj.setProperty('--sc-border-top', s.bd1);
    styleObj.setProperty('--sc-border-bottom', s.bd2);
    styleObj.setProperty('--sc-border-top-hover', s.bd1Hover);
    styleObj.setProperty('--sc-border-bottom-hover', s.bd2Hover);
    styleObj.setProperty('--sc-rim-top', s.rimTop || `rgba(${theme.lightRgb}, 0.28)`);
  }

  function applyCardVars(el, subjectOrInfo) {
    if (!el || !subjectOrInfo) return;
    const theme = resolveThemeFromArg(subjectOrInfo);
    writeSurfaceVars(el.style, theme);
  }

  function applyTheme(key, opts) {
    const force = Boolean(opts && opts.force);
    const theme = getTheme(key);
    if (!force && currentKey === theme.key && currentSig === theme.sig) {
      return theme;
    }
    currentKey = theme.key;
    currentSig = theme.sig;

    if (!rootBaseApplied || force) {
      rootBaseApplied = true;
      const root = document.documentElement;
      if (root) {
        root.style.setProperty('--bg', DEEP_BG);
        root.style.setProperty('--lite-bg', DEEP_BG);
      }
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', DEEP_BG);
    }

    // Chỉ ghi biến màu lên #liteHeader (~15 node) thay vì document.body để tránh Recalculate Style toàn tài liệu khi mở/đóng môn
    const header = document.getElementById('liteHeader');
    if (header) {
      writeSurfaceVars(header.style, theme);
      header.style.setProperty('--lite-accent', theme.light);
      header.style.setProperty('--lite-accent-dark', theme.dark);
      header.dataset.theme = theme.slug || 'home';
    }

    // Ghi 2 biến ánh màu môn trực tiếp lên 1 node lá .lite-bg-layer (0 node con, không gây style recalc toàn trang).
    // Khi đóng môn về 'home', giữ nguyên màu môn vừa đóng trong 220ms fade-out để không chớp xám trước khi tắt.
    if (theme.key !== 'home') {
      const washLayer = document.querySelector('#liteShell .lite-bg-layer');
      if (washLayer) {
        const s = theme.surface || computeSurfaceColors(theme.light, theme.dark);
        washLayer.style.setProperty('--lite-wash-a', s.washA || `rgba(${theme.lightRgb}, 0.10)`);
        washLayer.style.setProperty('--lite-wash-b', s.washB || `rgba(${theme.darkRgb}, 0.065)`);
      }
    }
    return theme;
  }

  function init() {
    if (!unsubscribeSubjects && typeof sd().onSubjectsChange === 'function') {
      unsubscribeSubjects = sd().onSubjectsChange((detail) => {
        if (detail && detail.name && (detail.type === 'update' || detail.type === 'remove')) {
          clearCache(detail.name);
        } else {
          clearCache();
        }
      });
    }
    applyTheme('home', { force: true });
  }

  global.LiteTheme = {
    init,
    getTheme,
    applyTheme,
    applyCardVars,
    computeSurfaceColors,
    clearCache,
    slugOf,
    nameOfSlug,
    rgb,
  };
})(window);
