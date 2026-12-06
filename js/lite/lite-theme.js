/**
 * js/lite/lite-theme.js
 * Lớp Presenter mỏng của Giao diện Nhẹ đọc trực tiếp hệ token 2 màu (light + dark)
 * từ nguồn chân lý duy nhất `window.StudyData` (js/subjects-data.js):
 * - Không còn bảng PALETTES hardcode theo tên môn hay biến chết --spark.
 * - Đổ trọn bộ CSS custom properties lên `document.body.style` và lên từng thẻ qua `applyCardVars()`.
 * - Tự động xóa cache nền SVG khi danh sách môn học Thêm / Sửa / Xóa qua `StudyData.onSubjectsChange`.
 */
(function (global) {
  'use strict';

  const Study = global.StudyData;
  const { SUBJECTS } = Study;
  const Icons = global.LiteIcons;

  const DEFAULT_DECO = ['star', 'planet', 'orbit', 'comet', 'constellation', 'star', 'planet'];
  const TILE = 440;
  const SLOTS = [
    [44, 52, 34, -12, 0.08], [156, 34, 26, 18, 0.055], [276, 72, 40, 8, 0.07], [392, 44, 28, -20, 0.05],
    [92, 166, 30, 24, 0.06], [216, 178, 46, -6, 0.08], [346, 176, 32, 14, 0.055], [38, 290, 40, 6, 0.07],
    [146, 270, 28, -18, 0.05], [266, 300, 34, 22, 0.075], [392, 290, 42, -10, 0.06], [86, 392, 30, 12, 0.055],
    [206, 400, 26, -24, 0.07], [326, 396, 36, 4, 0.05],
  ];

  const cache = new Map();
  let unsubscribeSubjects = null;

  function slugOf(name) {
    if (!name || name === 'home') return 'home';
    const info = SUBJECTS[name];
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
    return Object.keys(SUBJECTS).find((n) => slugOf(n) === clean) || null;
  }

  function rgb(hex) {
    const clean = Study.parseHexColor ? Study.parseHexColor(hex) : null;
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

  function buildSignature(key, tokens, decoList, iconKey) {
    return `${key}|${tokens.light}|${tokens.dark}|${tokens.bgHex}|${iconKey || ''}|${decoList.join(',')}`;
  }

  function getTheme(key) {
    const isHome = !key || key === 'home' || !SUBJECTS[key];
    const resolvedKey = isHome ? 'home' : key;
    const info = isHome ? null : SUBJECTS[resolvedKey];
    const tokens = isHome
      ? Study.getHomeTheme()
      : (Study.getSubjectTheme(resolvedKey) || Study.resolveSubjectTheme(info));
    const decoList = isHome
      ? tokens.deco
      : (Array.isArray(info?.deco) && info.deco.length ? info.deco : DEFAULT_DECO);
    const iconKey = isHome ? null : (info?.icon || null);
    const sig = buildSignature(resolvedKey, tokens, decoList, iconKey);

    const cached = cache.get(resolvedKey);
    if (cached && cached.sig === sig) return cached;

    const theme = {
      key: resolvedKey,
      sig,
      slug: isHome ? 'home' : slugOf(resolvedKey),
      icon: iconKey,
      deco: decoList,
      ...tokens,
      background: '',
    };
    cache.set(resolvedKey, theme);
    return theme;
  }

  function clearCache(key) {
    if (typeof key === 'string' && key) {
      cache.delete(key);
    } else {
      cache.clear();
    }
  }

  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const url = (markup) => `url("data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}")`;
  const FONT = "Georgia, 'Times New Roman', serif";

  function decoMarkup(ic, color, strokeWidth) {
    let out = '';
    if (ic.d) {
      out += `<g fill="none" stroke="${color}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${ic.d.replace(/%C%/g, color).replace(/currentColor/g, color)}</g>`;
    }
    if (ic.t) {
      out += `<text x="12" y="${ic.y || 17}" text-anchor="middle" font-family="${FONT}" font-size="${ic.size || 16}"${ic.italic ? ' font-style="italic"' : ''} fill="${color}">${esc(ic.t)}</text>`;
    }
    if (ic.texts) {
      for (const t of ic.texts) {
        out += `<text x="${t.x}" y="${t.y}" text-anchor="middle" font-family="${FONT}" font-size="${t.size}" fill="${color}">${esc(t.t)}</text>`;
      }
    }
    return out;
  }

  function buildPattern(theme) {
    let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}">`;
    SLOTS.forEach(([x, y, size, rot, op], i) => {
      const ic = Icons.deco[theme.deco[i % theme.deco.length]] || Icons.deco.star;
      if (!ic) return;
      const k = size / 24;
      const sw = (1.32 / k).toFixed(2);
      // Xen kẽ nhẹ màu nhạt (light) và màu đậm (dark) cho họa tiết nền chìm thêm chiều sâu 2 tông
      const slotColor = i % 3 === 1 ? theme.dark : theme.light;
      s += `<g opacity="${op}" transform="translate(${x} ${y}) rotate(${rot}) scale(${k.toFixed(3)}) translate(-12 -12)">${decoMarkup(ic, slotColor, sw)}</g>`;
    });
    return s + '</svg>';
  }

  function buildMark(theme) {
    let inner = Icons.deco.planet.d;
    if (theme.key !== 'home') {
      if (theme.icon && Icons.deco[theme.icon]?.d) {
        inner = Icons.deco[theme.icon].d;
      } else {
        inner = Icons.subjectInner(theme.key);
      }
    }
    const markup = inner.replace(/currentColor/g, theme.light).replace(/%C%/g, theme.light);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 -1 26 26"><g fill="none" stroke="${theme.light}" stroke-width=".42" stroke-linecap="round" stroke-linejoin="round" opacity=".06">${markup}</g></svg>`;
  }

  function buildBackground(theme) {
    if (theme.background) return theme.background;
    const [c0, c1, c2] = theme.bg;
    const layers = [
      `${url(buildMark(theme))} right -12vmin bottom -10vmin / min(80vmin, 640px) no-repeat`,
      `${url(buildPattern(theme))} 0 0 / ${TILE}px ${TILE}px repeat`,
      `radial-gradient(54% 42% at 88% 4%, rgba(${theme.darkRgb}, .095), transparent 68%)`,
      `radial-gradient(48% 40% at 6% 96%, rgba(${theme.lightRgb}, .04), transparent 66%)`,
      `linear-gradient(160deg, ${c0} 0%, ${c1} 54%, ${c2} 100%)`,
    ];
    theme.background = layers.join(', ');
    return theme.background;
  }

  let layers = [];
  let activeIndex = -1;
  let currentKey = null;
  let currentSig = null;

  function init(layerEls) {
    layers = Array.from(layerEls || []);
    if (!unsubscribeSubjects && typeof Study.onSubjectsChange === 'function') {
      unsubscribeSubjects = Study.onSubjectsChange((detail) => {
        if (detail && detail.name && (detail.type === 'update' || detail.type === 'remove')) {
          clearCache(detail.name);
        } else {
          clearCache();
        }
      });
    }
  }

  /**
   * Đổ bộ biến 2 màu trực tiếp lên `.lite-subject-card`, `.lite-subject-stage`, hoặc `.lite-subject-hero`
   * để thẻ môn & 3 thẻ phân hệ giữ nguyên màu môn suốt nhịp thu về Trang chủ (không bị chớp xám khi body đổi sang theme `home`).
   */
  function applyCardVars(el, subjectName) {
    if (!el || !subjectName || !SUBJECTS[subjectName]) return;
    const theme = getTheme(subjectName);
    const st = el.style;
    st.setProperty('--bg', theme.bgHex);
    st.setProperty('--accent', theme.light);
    st.setProperty('--accent-rgb', theme.lightRgb);
    st.setProperty('--accent-dark', theme.dark);
    st.setProperty('--accent-dark-rgb', theme.darkRgb);
    st.setProperty('--support', theme.dark);
    st.setProperty('--support-rgb', theme.darkRgb);
    st.setProperty('--glow', theme.glow2d);
    st.setProperty('--glow-dark', theme.glow2dDark);
    st.setProperty('--soft', theme.soft);
    st.setProperty('--btn-grad', theme.btnGrad);
    st.setProperty('--card-accent', theme.light);
    st.setProperty('--card-accent-rgb', theme.lightRgb);
    st.setProperty('--card-accent-dark', theme.dark);
    st.setProperty('--card-accent-dark-rgb', theme.darkRgb);
    st.setProperty('--card-glow', theme.glow2d);
    st.setProperty('--card-glow-dark', theme.glow2dDark);
    st.setProperty('--card-spot', theme.cardSpot);
    st.setProperty('--card-bg-1', theme.cardBg1);
    st.setProperty('--card-bg-2', theme.cardBg2);
    st.setProperty('--card-border', theme.cardBorder);
    st.setProperty('--card-btn-grad', theme.btnGrad);
    st.setProperty('--on-accent', theme.onAccent);
  }

  function setVars(theme) {
    const target = document.body || document.documentElement;
    const st = target.style;
    st.setProperty('--bg', theme.bgHex);
    st.setProperty('--base-rgb', theme.baseRgb);
    st.setProperty('--mid-rgb', theme.midRgb);
    st.setProperty('--accent', theme.light);
    st.setProperty('--accent-rgb', theme.lightRgb);
    st.setProperty('--accent-dark', theme.dark);
    st.setProperty('--accent-dark-rgb', theme.darkRgb);
    st.setProperty('--support', theme.dark);
    st.setProperty('--support-rgb', theme.darkRgb);
    st.setProperty('--glow', theme.glow2d);
    st.setProperty('--glow-dark', theme.glow2dDark);
    st.setProperty('--soft', theme.soft);
    st.setProperty('--btn-grad', theme.btnGrad);
    st.setProperty('--on-accent', theme.onAccent);

    st.setProperty('--card-accent', theme.light);
    st.setProperty('--card-accent-rgb', theme.lightRgb);
    st.setProperty('--card-accent-dark', theme.dark);
    st.setProperty('--card-accent-dark-rgb', theme.darkRgb);
    st.setProperty('--card-glow', theme.glow2d);
    st.setProperty('--card-glow-dark', theme.glow2dDark);
    st.setProperty('--card-spot', theme.cardSpot);
    st.setProperty('--card-bg-1', theme.cardBg1);
    st.setProperty('--card-bg-2', theme.cardBg2);
    st.setProperty('--card-border', theme.cardBorder);
    st.setProperty('--card-btn-grad', theme.btnGrad);

    if (document.documentElement) {
      document.documentElement.style.setProperty('--bg', theme.bgHex);
    }
    if (document.body) {
      document.body.dataset.theme = theme.slug;
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', theme.bgHex || theme.bg[0]);
  }

  function applyTheme(key, opts = {}) {
    const force = Boolean(opts && opts.force);
    const theme = getTheme(key);
    if (!force && currentKey === theme.key && currentSig === theme.sig) {
      return theme;
    }
    currentKey = theme.key;
    currentSig = theme.sig;
    setVars(theme);
    if (!layers.length) return theme;

    const nextIndex = activeIndex === 0 ? 1 : 0;
    const next = layers[nextIndex];
    const prev = activeIndex >= 0 ? layers[activeIndex] : null;
    next.style.background = buildBackground(theme);

    if (!prev) {
      next.classList.add('is-on', 'no-fade');
      requestAnimationFrame(() => next.classList.remove('no-fade'));
    } else {
      next.classList.add('is-on');
      prev.classList.remove('is-on');
    }
    activeIndex = nextIndex;
    return theme;
  }

  global.LiteTheme = {
    init,
    getTheme,
    applyTheme,
    applyCardVars,
    clearCache,
    slugOf,
    nameOfSlug,
    rgb,
  };
})(window);
