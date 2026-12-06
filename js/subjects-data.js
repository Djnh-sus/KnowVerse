/**
 * js/subjects-data.js
 * Nguồn chân lý duy nhất (Single Source of Truth) cho Khối lớp, Môn học,
 * Hệ màu 2 tông (1 nhạt `light` + 1 đậm `dark`) dùng chung cho cả 3D & Giao diện Nhẹ 2D,
 * Công thức vệ tinh bay quanh, dữ liệu 3 phân hệ (Lý thuyết, Tự luyện, Tóm tắt & Công thức),
 * và bộ Hook/API quản lý Thêm / Sửa / Xóa / Nạp danh sách môn học động (sẵn sàng nối Supabase).
 */
(function (global) {
  'use strict';

  const GRADES = [
    { grade: 10, label: 'Khối 10', status: 'Sắp mở', active: false },
    { grade: 11, label: 'Khối 11', status: 'Sắp mở', active: false },
    { grade: 12, label: 'Khối 12', status: 'Đang mở', active: true },
  ];

  /**
   * Bảng 14 cặp màu chuẩn (1 màu nhạt `light` + 1 màu đậm `dark`).
   * 5 cặp đầu tiên gắn `exact2d` bảo toàn tuyệt đối 100% thông số nền/thẻ 2D đã đóng băng cho Toán, Lý, Hóa, Sinh, Tin.
   */
  const COLOR_PALETTE = [
    {
      key: 'cyan',
      label: 'Xanh bầu trời',
      light: '#7dd3fc',
      dark: '#0284c7',
      exact2d: {
        bg: ['#03060e', '#06101f', '#0a182d'],
        bgHex: '#040814',
        baseRgb: '4, 8, 20',
        midRgb: '10, 24, 52',
        soft: '#b4d0eb',
        glow2d: 'rgba(125, 211, 252, 0.42)',
        cardSpot: 'rgba(56, 189, 248, 0.26)',
        cardBg1: 'rgba(18, 44, 84, 0.9)',
        cardBg2: 'rgba(8, 16, 34, 0.96)',
        cardBorder: 'color-mix(in srgb, #7dd3fc 60%, rgba(255, 255, 255, 0.34))',
      },
    },
    {
      key: 'purple',
      label: 'Tím điện',
      light: '#c084fc',
      dark: '#7c3aed',
      exact2d: {
        bg: ['#05040d', '#0c081c', '#130d2a'],
        bgHex: '#070514',
        baseRgb: '7, 5, 20',
        midRgb: '22, 13, 50',
        soft: '#cfbced',
        glow2d: 'rgba(192, 132, 252, 0.44)',
        cardSpot: 'rgba(168, 85, 247, 0.26)',
        cardBg1: 'rgba(40, 24, 82, 0.9)',
        cardBg2: 'rgba(13, 10, 30, 0.96)',
        cardBorder: 'color-mix(in srgb, #c084fc 60%, rgba(255, 255, 255, 0.34))',
      },
    },
    {
      key: 'amber',
      label: 'Vàng hổ phách',
      light: '#fbbf24',
      dark: '#f59e0b',
      exact2d: {
        // Nền Đen Chàm Lạnh kết hợp ánh Vàng Hổ Phách -> khử hoàn toàn màu nâu bùn
        bg: ['#05060c', '#0a0b15', '#100f1b'],
        bgHex: '#070810',
        baseRgb: '7, 8, 16',
        midRgb: '18, 18, 32',
        soft: '#e6d5b8',
        glow2d: 'rgba(251, 191, 36, 0.42)',
        cardSpot: 'rgba(251, 191, 36, 0.22)',
        cardBg1: 'rgba(34, 30, 44, 0.92)',
        cardBg2: 'rgba(11, 12, 22, 0.96)',
        cardBorder: 'color-mix(in srgb, #fbbf24 60%, rgba(255, 255, 255, 0.34))',
      },
    },
    {
      key: 'emerald',
      label: 'Xanh ngọc lục bảo',
      light: '#34d399',
      dark: '#10b981',
      exact2d: {
        bg: ['#030907', '#061511', '#091f19'],
        bgHex: '#040d0b',
        baseRgb: '4, 13, 11',
        midRgb: '9, 34, 27',
        soft: '#b2dfc9',
        glow2d: 'rgba(52, 211, 153, 0.42)',
        cardSpot: 'rgba(52, 211, 153, 0.24)',
        cardBg1: 'rgba(16, 52, 44, 0.9)',
        cardBg2: 'rgba(7, 18, 17, 0.96)',
        cardBorder: 'color-mix(in srgb, #34d399 60%, rgba(255, 255, 255, 0.34))',
      },
    },
    {
      key: 'pink',
      label: 'Hồng neon',
      light: '#f472b6',
      dark: '#db2777',
      exact2d: {
        bg: ['#07040a', '#120715', '#1b0b1e'],
        bgHex: '#0a050e',
        baseRgb: '10, 5, 14',
        midRgb: '32, 12, 34',
        soft: '#e8bcd2',
        glow2d: 'rgba(244, 114, 182, 0.44)',
        cardSpot: 'rgba(244, 114, 182, 0.24)',
        cardBg1: 'rgba(54, 22, 48, 0.9)',
        cardBg2: 'rgba(15, 9, 20, 0.96)',
        cardBorder: 'color-mix(in srgb, #f472b6 60%, rgba(255, 255, 255, 0.34))',
      },
    },
    { key: 'rose', label: 'Đỏ san hô', light: '#fb7185', dark: '#e11d48', exact2d: null },
    { key: 'indigo', label: 'Xanh chàm', light: '#818cf8', dark: '#4f46e5', exact2d: null },
    { key: 'teal', label: 'Xanh mòng két', light: '#2dd4bf', dark: '#0d9488', exact2d: null },
    { key: 'orange', label: 'Cam rực', light: '#fb923c', dark: '#ea580c', exact2d: null },
    { key: 'lime', label: 'Xanh chanh', light: '#a3e635', dark: '#65a30d', exact2d: null },
    { key: 'sky-violet', label: 'Cực quang Xanh–Tím', light: '#38bdf8', dark: '#7c3aed', exact2d: null },
    { key: 'sunset', label: 'Hoàng hôn Vàng–Hồng', light: '#fbbf24', dark: '#db2777', exact2d: null },
    { key: 'mint-ocean', label: 'Bạc hà–Đại dương', light: '#5eead4', dark: '#0284c7', exact2d: null },
    { key: 'lavender-rose', label: 'Oải hương–Hồng đào', light: '#c4b5fd', dark: '#ec4899', exact2d: null },
  ];

  const HOME_THEME = {
    key: 'home',
    slug: 'home',
    light: '#dfe5eb',
    dark: '#1d5be0',
    rawLight: '#dfe5eb',
    rawDark: '#1d5be0',
    accent: '#dfe5eb',
    accentDark: '#1d5be0',
    support: '#1d5be0',
    lightRgb: '223, 229, 235',
    darkRgb: '29, 91, 224',
    accentRgb: '223, 229, 235',
    accentDarkRgb: '29, 91, 224',
    supportRgb: '29, 91, 224',
    glow: 'rgba(223, 229, 235, 0.28)',
    glowDark: 'rgba(29, 91, 224, 0.28)',
    glow2d: 'rgba(223, 229, 235, 0.28)',
    glow2dDark: 'rgba(29, 91, 224, 0.28)',
    gradient: 'linear-gradient(135deg, #dfe5eb, #94a3b8)',
    btnGrad: 'linear-gradient(135deg, #dfe5eb, #cbd5e1)',
    onAccent: '#060913',
    bg: ['#03040a', '#060812', '#090d19'],
    bgHex: '#04050a',
    baseRgb: '4, 5, 10',
    midRgb: '10, 15, 32',
    soft: '#9aa6ba',
    cardSpot: 'rgba(148, 163, 184, 0.14)',
    cardBg1: 'rgba(20, 28, 48, 0.92)',
    cardBg2: 'rgba(9, 13, 24, 0.96)',
    cardBorder: 'rgba(223, 229, 235, 0.28)',
    paletteKey: null,
    isMuddyGuarded: false,
    deco: ['star', 'planet', 'integral', 'orbit', 'atom', 'comet', 'star', 'benzene', 'constellation', 'dna', 'planet', 'code', 'star', 'orbit'],
  };

  const DEFAULT_DECO = ['star', 'planet', 'orbit', 'comet', 'constellation', 'star', 'planet'];

  const DEFAULT_SUBJECT_DECOS = {
    'Toán': ['integral', 'triangle', 'pi', 'parabola', 'sigma', 'compass', 'infinity', 'sqrt', 'axes', 'pi', 'integral', 'triangle', 'sigma', 'parabola'],
    'Lý': ['atom', 'bolt', 'wave', 'magnet', 'emc', 'lens', 'pendulum', 'spring', 'atom', 'wave', 'bolt', 'magnet', 'emc', 'lens'],
    'Hóa': ['benzene', 'flask', 'tile', 'molecule', 'water', 'tube', 'bubbles', 'benzene', 'flask', 'molecule', 'tile', 'tube', 'water', 'bubbles'],
    'Sinh': ['dna', 'leaf', 'cell', 'microscope', 'chromosome', 'pulse', 'leaf', 'dna', 'cell', 'chromosome', 'microscope', 'leaf', 'pulse', 'cell'],
    'Tin': ['code', 'chip', 'binary', 'cursor', 'wifi', 'database', 'terminal', 'gear', 'code', 'binary', 'chip', 'terminal', 'cursor', 'database'],
  };

  const DEFAULT_SATELLITES = [
    { text: '★ Lý thuyết', kind: 'symbol' },
    { text: '✦ Công thức', kind: 'formula' },
    { text: '⚡ Tự luyện', kind: 'symbol' },
    { text: '✦', kind: 'icon' },
    { text: 'Chuyên đề', kind: 'symbol' },
    { text: 'Ôn tập', kind: 'symbol' },
    { text: 'Đề luyện', kind: 'symbol' },
    { text: 'Tóm tắt', kind: 'symbol' },
  ];

  // ---------- Toán học Màu sắc, Anti-Muddy-Brown & WCAG 2.1 AA ----------
  function clampNum(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function byteToHex(n) {
    const b = Math.round(clampNum(n, 0, 255));
    return b.toString(16).padStart(2, '0');
  }

  function rgbObjToHex(r, g, b) {
    return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
  }

  /**
   * Chuẩn hóa màu đơn (#RGB, #RRGGBB, rgb(r,g,b), { r, g, b }) về '#rrggbb' chữ thường.
   * Trả `null` nếu sai định dạng hoặc kênh RGB nằm ngoài [0, 255].
   */
  function parseHexColor(input) {
    if (input == null) return null;
    if (typeof input === 'string') {
      const s = input.trim();
      const hexMatch = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(s);
      if (hexMatch) {
        let h = hexMatch[1].toLowerCase();
        if (h.length === 3) h = h.split('').map((c) => c + c).join('');
        return `#${h}`;
      }
      const rgbMatch = /^rgba?\(\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:\s*,\s*(-?\d+(?:\.\d+)?))?\s*\)$/i.exec(s);
      if (rgbMatch) {
        const r = Number(rgbMatch[1]);
        const g = Number(rgbMatch[2]);
        const b = Number(rgbMatch[3]);
        if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
        if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
        return rgbObjToHex(r, g, b);
      }
      return null;
    }
    if (typeof input === 'object' && !Array.isArray(input) && ('r' in input || 'g' in input || 'b' in input)) {
      const r = Number(input.r);
      const g = Number(input.g);
      const b = Number(input.b);
      if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return null;
      if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) return null;
      return rgbObjToHex(r, g, b);
    }
    return null;
  }

  function hexToRgbObj(hex) {
    const clean = parseHexColor(hex) || '#7dd3fc';
    const n = parseInt(clean.slice(1), 16);
    return {
      r: (n >> 16) & 255,
      g: (n >> 8) & 255,
      b: n & 255,
    };
  }

  function hexToRgbStr(hex) {
    const { r, g, b } = hexToRgbObj(hex);
    return `${r}, ${g}, ${b}`;
  }

  function hexToGlow(hex, alpha = 0.34) {
    const clean = parseHexColor(hex);
    if (!clean) return `rgba(125, 211, 252, ${alpha})`;
    const { r, g, b } = hexToRgbObj(clean);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function hexToHsl(hex) {
    const { r: r255, g: g255, b: b255 } = hexToRgbObj(hex);
    const r = r255 / 255;
    const g = g255 / 255;
    const b = b255 / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    let s = 0;
    const l = (max + min) * 0.5;

    if (d > 1e-6) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
      else if (max === g) h = ((b - r) / d + 2) * 60;
      else h = ((r - g) / d + 4) * 60;
    }
    return { h, s, l };
  }

  function hslToHex(h, s, l) {
    const hue = ((Number(h) % 360) + 360) % 360;
    const sat = clampNum(Number(s), 0, 1);
    const lig = clampNum(Number(l), 0, 1);
    if (sat <= 1e-5) {
      const v = lig * 255;
      return rgbObjToHex(v, v, v);
    }
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = lig - c * 0.5;
    let r1 = 0;
    let g1 = 0;
    let b1 = 0;
    if (hue < 60) { r1 = c; g1 = x; b1 = 0; }
    else if (hue < 120) { r1 = x; g1 = c; b1 = 0; }
    else if (hue < 180) { r1 = 0; g1 = c; b1 = x; }
    else if (hue < 240) { r1 = 0; g1 = x; b1 = c; }
    else if (hue < 300) { r1 = x; g1 = 0; b1 = c; }
    else { r1 = c; g1 = 0; b1 = x; }
    return rgbObjToHex((r1 + m) * 255, (g1 + m) * 255, (b1 + m) * 255);
  }

  function hueDistance(h1, h2) {
    const diff = Math.abs(h1 - h2) % 360;
    return diff > 180 ? 360 - diff : diff;
  }

  function relativeLuminance(hex) {
    const { r, g, b } = hexToRgbObj(hex);
    const toLinear = (v255) => {
      const v = v255 / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  }

  function getContrastRatio(hexA, hexB) {
    const l1 = relativeLuminance(hexA);
    const l2 = relativeLuminance(hexB);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }

  /**
   * Tự suy màu đối ứng (đậm hoặc nhạt) khi người dùng chỉ truyền 1 màu đơn.
   */
  function derivePartnerColor(baseHex, targetRole) {
    const { h, s, l } = hexToHsl(baseHex);
    const isAchromatic = s < 0.06;
    const isCool = h >= 160 && h <= 290;
    if (targetRole === 'dark') {
      let nextL = clampNum(l - 0.18, 0.30, 0.54);
      if (Math.abs(nextL - l) < 0.08) {
        nextL = clampNum(l > 0.44 ? l - 0.14 : l + 0.14, 0.24, 0.62);
      }
      const nextS = isAchromatic ? s : clampNum(s + 0.08, 0.42, 0.92);
      const nextH = isAchromatic ? h : (h + (isCool ? 8 : -8) + 360) % 360;
      return hslToHex(nextH, nextS, nextL);
    }
    let nextL = clampNum(l + 0.22, 0.62, 0.78);
    if (Math.abs(nextL - l) < 0.08) {
      nextL = clampNum(l < 0.68 ? l + 0.14 : l - 0.14, 0.46, 0.80);
    }
    const nextS = isAchromatic ? s : clampNum(s + 0.06, 0.58, 0.96);
    const nextH = isAchromatic ? h : (h + (isCool ? -8 : 8) + 360) % 360;
    return hslToHex(nextH, nextS, nextL);
  }

  function clampDisplayLightness(hex, minL, maxL) {
    const { h, s, l } = hexToHsl(hex);
    if (l >= minL && l <= maxL) return hex;
    return hslToHex(h, s, clampNum(l, minL, maxL));
  }

  /**
   * Điều chỉnh nhẹ độ sáng HSL của 1 điểm dừng (giữ nguyên 100% hue & độ tươi)
   * sao cho đạt chuẩn WCAG 2.1 AA >= 4.5:1 với `fgHex` ('#060913' hoặc '#f8fafc').
   */
  function ensureStopContrast(stopHex, fgHex, minRatio = 4.55) {
    if (getContrastRatio(stopHex, fgHex) >= minRatio) return stopHex;
    const { h, s, l } = hexToHsl(stopHex);
    const brighten = fgHex === '#060913';
    let lo = brighten ? l : 0.04;
    let hi = brighten ? 0.94 : l;
    let best = hslToHex(h, s, brighten ? hi : lo);
    for (let i = 0; i < 20; i++) {
      const mid = (lo + hi) * 0.5;
      const cand = hslToHex(h, s, mid);
      if (getContrastRatio(cand, fgHex) >= minRatio) {
        best = cand;
        if (brighten) hi = mid;
        else lo = mid;
      } else if (brighten) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return best;
  }

  function computeButtonGradientTokens(lightHex, darkHex) {
    const DARK_FG = '#060913';
    const LIGHT_FG = '#f8fafc';
    const minDark = Math.min(getContrastRatio(lightHex, DARK_FG), getContrastRatio(darkHex, DARK_FG));
    const minLight = Math.min(getContrastRatio(lightHex, LIGHT_FG), getContrastRatio(darkHex, LIGHT_FG));

    if (Math.max(minDark, minLight) >= 4.5) {
      const onAccent = minDark >= minLight ? DARK_FG : LIGHT_FG;
      return {
        onAccent,
        btnStart: lightHex,
        btnEnd: darkHex,
        btnGrad: `linear-gradient(135deg, ${lightHex}, ${darkHex})`,
      };
    }

    const maxDark = Math.max(getContrastRatio(lightHex, DARK_FG), getContrastRatio(darkHex, DARK_FG));
    const maxLight = Math.max(getContrastRatio(lightHex, LIGHT_FG), getContrastRatio(darkHex, LIGHT_FG));
    const onAccent = (maxDark >= 4.5 && maxDark >= maxLight)
      ? DARK_FG
      : (maxLight >= 4.5 ? LIGHT_FG : (maxDark >= maxLight ? DARK_FG : LIGHT_FG));

    const btnStart = ensureStopContrast(lightHex, onAccent, 4.55);
    let btnEnd = ensureStopContrast(darkHex, onAccent, 4.55);
    if (btnStart === btnEnd) {
      const hsl = hexToHsl(btnEnd);
      const nudged = hslToHex(hsl.h, hsl.s, clampNum(hsl.l + (onAccent === DARK_FG ? 0.06 : -0.06), 0.08, 0.92));
      if (getContrastRatio(nudged, onAccent) >= 4.5) btnEnd = nudged;
    }
    return {
      onAccent,
      btnStart,
      btnEnd,
      btnGrad: `linear-gradient(135deg, ${btnStart}, ${btnEnd})`,
    };
  }

  function clonePreset(p) {
    return {
      key: p.key,
      label: p.label,
      light: p.light,
      dark: p.dark,
      accent: p.light,
      accentDark: p.dark,
      exact2d: p.exact2d ? { ...p.exact2d, bg: [...p.exact2d.bg] } : null,
    };
  }

  function getColorPalette() {
    return COLOR_PALETTE.map(clonePreset);
  }

  function getHomeTheme() {
    return {
      ...HOME_THEME,
      bg: [...HOME_THEME.bg],
      deco: [...HOME_THEME.deco],
    };
  }

  function slugifySubjectName(name) {
    const s = String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    return s || 'mon-hoc';
  }

  function normalizeSearchText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .trim();
  }

  // Giữ nguyên tham chiếu object SUBJECTS để mọi module destructure từ đầu luôn đọc đúng dữ liệu mới nhất
  const SUBJECTS = {};

  function collectUsedPaletteKeys(extraExclude = []) {
    const used = new Set(Array.isArray(extraExclude) ? extraExclude : []);
    for (const info of Object.values(SUBJECTS)) {
      if (info && info.paletteKey) used.add(info.paletteKey);
    }
    return used;
  }

  function pickNextColorPair(excludeKeys = [], indexHint = null) {
    const used = collectUsedPaletteKeys(excludeKeys);
    const usedLightSet = new Set(
      Object.values(SUBJECTS)
        .map((info) => info && info.accent && info.accent.toLowerCase())
        .filter(Boolean)
    );
    const unused = COLOR_PALETTE.find((p) => !used.has(p.key) && !usedLightSet.has(p.light));
    if (unused) return clonePreset(unused);
    const unusedByKey = COLOR_PALETTE.find((p) => !used.has(p.key));
    if (unusedByKey) return clonePreset(unusedByKey);
    const idx = typeof indexHint === 'number' && indexHint >= 0
      ? indexHint % COLOR_PALETTE.length
      : Object.keys(SUBJECTS).length % COLOR_PALETTE.length;
    return clonePreset(COLOR_PALETTE[idx]);
  }

  /**
   * Chuẩn hóa mọi dạng đầu vào màu thành cặp { light, dark, rawLight, rawDark, paletteKey }.
   */
  function parseColorPair(input, opts = {}) {
    let candLight = null;
    let candDark = null;
    let reqPaletteKey = typeof opts.paletteKey === 'string' ? opts.paletteKey.trim().toLowerCase() : null;

    if (typeof input === 'string') {
      const trimmed = input.trim();
      const byKey = COLOR_PALETTE.find((p) => p.key === trimmed.toLowerCase());
      if (byKey) {
        return {
          light: byKey.light,
          dark: byKey.dark,
          rawLight: byKey.light,
          rawDark: byKey.dark,
          paletteKey: byKey.key,
        };
      }
      candLight = parseHexColor(trimmed);
    } else if (Array.isArray(input)) {
      candLight = parseHexColor(input[0]);
      candDark = parseHexColor(input[1]);
    } else if (input && typeof input === 'object') {
      if ('r' in input || 'g' in input || 'b' in input) {
        candLight = parseHexColor(input);
      } else {
        if (typeof input.paletteKey === 'string' && input.paletteKey.trim()) {
          reqPaletteKey = input.paletteKey.trim().toLowerCase();
        }
        if (Array.isArray(input.colors)) {
          candLight = parseHexColor(input.colors[0]);
          candDark = parseHexColor(input.colors[1]);
        } else if (input.colors && typeof input.colors === 'object') {
          candLight = parseHexColor(input.colors.light ?? input.colors.accent);
          candDark = parseHexColor(input.colors.dark ?? input.colors.accentDark ?? input.colors.support);
        }
        if (!candLight) {
          candLight = parseHexColor(input.light ?? input.accent ?? input.color_light ?? input.color);
        }
        if (!candDark) {
          candDark = parseHexColor(input.dark ?? input.accentDark ?? input.color_dark ?? input.support);
        }
      }
    }

    // 1. Có ít nhất 1 đầu màu hợp lệ
    if (candLight || candDark) {
      let rawLight = candLight;
      let rawDark = candDark;

      if (rawLight && !rawDark) {
        // Nếu truyền kèm paletteKey khớp đầu light thì ưu tiên cặp chuẩn đó
        const presetMatch = reqPaletteKey
          ? COLOR_PALETTE.find((p) => p.key === reqPaletteKey && p.light === rawLight)
          : null;
        rawDark = presetMatch ? presetMatch.dark : derivePartnerColor(rawLight, 'dark');
      } else if (!rawLight && rawDark) {
        const presetMatch = reqPaletteKey
          ? COLOR_PALETTE.find((p) => p.key === reqPaletteKey && p.dark === rawDark)
          : null;
        rawLight = presetMatch ? presetMatch.light : derivePartnerColor(rawDark, 'light');
      }

      let light = rawLight;
      let dark = rawDark;
      const hslL = hexToHsl(light);
      const hslD = hexToHsl(dark);
      const sameTone = hslL.s < 0.06 || hslD.s < 0.06 || hueDistance(hslL.h, hslD.h) <= 35;

      // Cùng tông mà đầu light tối hơn đầu dark -> tự hoán đổi để light luôn là đầu nhạt/sáng
      if (sameTone && hslL.l < hslD.l) {
        const tmp = light;
        light = dark;
        dark = tmp;
      }

      light = clampDisplayLightness(light, 0.46, 0.80);
      dark = clampDisplayLightness(dark, 0.24, 0.62);

      if (light === dark) {
        const adjusted = hexToHsl(dark);
        dark = hslToHex(adjusted.h, adjusted.s, clampNum(adjusted.l - 0.16, 0.24, 0.62));
        if (light === dark) {
          light = hslToHex(adjusted.h, adjusted.s, clampNum(adjusted.l + 0.16, 0.46, 0.80));
        }
      }

      const exactPreset = COLOR_PALETTE.find((p) => p.light === light && p.dark === dark);
      return {
        light,
        dark,
        rawLight,
        rawDark,
        paletteKey: exactPreset ? exactPreset.key : null,
      };
    }

    // 2. Chọn theo mã preset
    if (reqPaletteKey) {
      const preset = COLOR_PALETTE.find((p) => p.key === reqPaletteKey);
      if (preset) {
        return {
          light: preset.light,
          dark: preset.dark,
          rawLight: preset.light,
          rawDark: preset.dark,
          paletteKey: preset.key,
        };
      }
    }

    // 3. Tự cấp cặp màu chưa trùng trong COLOR_PALETTE
    const picked = pickNextColorPair(opts.usedKeys, opts.indexHint);
    return {
      light: picked.light,
      dark: picked.dark,
      rawLight: picked.light,
      rawDark: picked.dark,
      paletteKey: picked.key,
    };
  }

  /**
   * Sinh trọn bộ token 3 tầng (Primitive -> Semantic -> Component) cho cả 3D & Lite 2D.
   */
  function resolveSubjectTheme(colorInput, opts = {}) {
    const pair = parseColorPair(colorInput, opts);
    const { light, dark, rawLight, rawDark, paletteKey } = pair;
    const preset = paletteKey ? COLOR_PALETTE.find((p) => p.key === paletteKey) : null;
    const exact2d = opts.exact2d || (preset && preset.exact2d) || null;

    const lightRgb = hexToRgbStr(light);
    const darkRgb = hexToRgbStr(dark);
    const lightHsl = hexToHsl(light);
    const darkHsl = hexToHsl(dark);

    // Quy tắc khử nâu bùn / rêu xỉn (Anti-Muddy-Brown): hue vàng/hổ phách/cam/ô-liu-chanh [20°, 92°], S >= 0.14
    const isMuddyGuarded = darkHsl.s >= 0.14 && darkHsl.h >= 20 && darkHsl.h <= 92;

    let bg;
    let bgHex;
    let baseRgb;
    let midRgb;
    let soft;
    let glow2d;
    let cardSpot;
    let cardBg1;
    let cardBg2;
    let cardBorder;

    if (exact2d) {
      bg = [...exact2d.bg];
      bgHex = exact2d.bgHex;
      baseRgb = exact2d.baseRgb;
      midRgb = exact2d.midRgb;
      soft = exact2d.soft;
      glow2d = exact2d.glow2d;
      cardSpot = exact2d.cardSpot;
      cardBg1 = exact2d.cardBg1;
      cardBg2 = exact2d.cardBg2;
      cardBorder = exact2d.cardBorder;
    } else {
      if (isMuddyGuarded) {
        bg = ['#05060c', '#0a0b15', '#100f1b'];
        bgHex = '#070810';
        baseRgb = '7, 8, 16';
        midRgb = '18, 18, 32';
        cardBg1 = 'rgba(34, 30, 44, 0.92)';
        cardBg2 = 'rgba(11, 12, 22, 0.96)';
      } else {
        const bgSat = darkHsl.s < 0.06 ? 0.04 : clampNum(darkHsl.s * 0.62, 0.18, 0.52);
        const c0 = hslToHex(darkHsl.h, bgSat, 0.038);
        const c1 = hslToHex(darkHsl.h, bgSat, 0.076);
        const c2 = hslToHex(darkHsl.h, clampNum(bgSat + 0.04, 0.06, 0.56), 0.115);
        bg = [c0, c1, c2];
        bgHex = hslToHex(darkHsl.h, bgSat, 0.052);
        baseRgb = hexToRgbStr(bgHex);
        midRgb = hexToRgbStr(hslToHex(darkHsl.h, clampNum(bgSat + 0.06, 0.08, 0.58), 0.125));
        const cb1 = hexToRgbObj(hslToHex(darkHsl.h, darkHsl.s < 0.06 ? 0.08 : clampNum(darkHsl.s * 0.60, 0.24, 0.56), 0.195));
        const cb2 = hexToRgbObj(hslToHex(darkHsl.h, darkHsl.s < 0.06 ? 0.06 : clampNum(darkHsl.s * 0.54, 0.20, 0.48), 0.082));
        cardBg1 = `rgba(${cb1.r}, ${cb1.g}, ${cb1.b}, 0.90)`;
        cardBg2 = `rgba(${cb2.r}, ${cb2.g}, ${cb2.b}, 0.96)`;
      }
      soft = hslToHex(lightHsl.h, lightHsl.s < 0.06 ? 0.06 : clampNum(lightHsl.s * 0.42, 0.14, 0.46), 0.81);
      glow2d = `rgba(${lightRgb}, 0.42)`;
      cardSpot = `rgba(${lightRgb}, ${isMuddyGuarded ? '0.22' : '0.24'})`;
      cardBorder = `color-mix(in srgb, ${light} 54%, color-mix(in srgb, ${dark} 46%, rgba(255, 255, 255, 0.34)))`;
    }

    const glow = `rgba(${lightRgb}, 0.34)`;
    const glowDark = `rgba(${darkRgb}, 0.34)`;
    const glow2dDark = `rgba(${darkRgb}, 0.40)`;
    const gradient = `linear-gradient(135deg, ${light}, ${dark})`;
    const { onAccent, btnGrad } = computeButtonGradientTokens(light, dark);

    return {
      light,
      dark,
      rawLight,
      rawDark,
      accent: light,
      accentDark: dark,
      support: dark,
      lightRgb,
      darkRgb,
      accentRgb: lightRgb,
      accentDarkRgb: darkRgb,
      supportRgb: darkRgb,
      glow,
      glow3d: glow,
      glowDark,
      glow2d,
      glow2dDark,
      gradient,
      btnGrad,
      onAccent,
      bg,
      bgHex,
      baseRgb,
      midRgb,
      soft,
      cardSpot,
      cardBg1,
      cardBg2,
      cardBorder,
      paletteKey,
      isMuddyGuarded,
    };
  }

  function normalizeSatellites(rawSats) {
    const source = Array.isArray(rawSats) && rawSats.length ? rawSats : DEFAULT_SATELLITES;
    return source.map((s) => (
      typeof s === 'string'
        ? { text: s, kind: 'symbol' }
        : { text: String(s?.text || '✦'), kind: s?.kind || 'symbol' }
    ));
  }

  function normalizeDecoList(rawDeco, subjectName) {
    if (Array.isArray(rawDeco) && rawDeco.length) {
      return rawDeco.map((d) => String(d || 'star').trim()).filter(Boolean);
    }
    if (subjectName && DEFAULT_SUBJECT_DECOS[subjectName]) {
      return [...DEFAULT_SUBJECT_DECOS[subjectName]];
    }
    return [...DEFAULT_DECO];
  }

  function normalizeSubjectConfig(name, config = {}, indexHint = 0, usedKeys = []) {
    const cfg = config && typeof config === 'object' ? config : {};
    const theme = resolveSubjectTheme(cfg, { usedKeys, indexHint });
    const rawGlow = typeof cfg.glow === 'string' && cfg.glow.trim() && !hasExplicitColorInput(cfg)
      ? cfg.glow.trim()
      : theme.glow;
    const rawSlug = typeof cfg.slug === 'string' && cfg.slug.trim()
      ? slugifySubjectName(cfg.slug)
      : slugifySubjectName(name);
    const sortVal = Number.isFinite(Number(cfg.sort)) ? Math.max(0, Math.trunc(Number(cfg.sort))) : indexHint;
    const iconVal = typeof (cfg.icon ?? cfg.icon_key) === 'string' && String(cfg.icon ?? cfg.icon_key).trim()
      ? String(cfg.icon ?? cfg.icon_key).trim()
      : null;

    return {
      id: cfg.id != null ? String(cfg.id) : null,
      gradeId: cfg.gradeId ?? cfg.grade_id ?? 12,
      slug: rawSlug,
      sort: sortVal,
      count: Math.max(0, Number.isFinite(Number(cfg.count)) ? Number(cfg.count) : 6),
      accent: theme.light,
      accentDark: theme.dark,
      colors: { light: theme.light, dark: theme.dark },
      glow: rawGlow,
      glowDark: theme.glowDark,
      paletteKey: theme.paletteKey,
      theme,
      icon: iconVal,
      deco: normalizeDecoList(cfg.deco, name),
      satellites: normalizeSatellites(cfg.satellites),
      lessons: Array.isArray(cfg.lessons) ? [...cfg.lessons] : [],
      quizzes: Array.isArray(cfg.quizzes) ? [...cfg.quizzes] : [],
      summaries: Array.isArray(cfg.summaries) ? [...cfg.summaries] : [],
    };
  }

  function hasExplicitColorInput(obj) {
    if (!obj || typeof obj !== 'object') return false;
    return (
      obj.colors !== undefined ||
      obj.light !== undefined ||
      obj.dark !== undefined ||
      obj.accent !== undefined ||
      obj.accentDark !== undefined ||
      obj.support !== undefined ||
      obj.color !== undefined ||
      obj.color_light !== undefined ||
      obj.color_dark !== undefined ||
      obj.paletteKey !== undefined
    );
  }

  function hasSatellitesOrOrderPatch(patch) {
    if (!patch || typeof patch !== 'object') return false;
    return patch.satellites !== undefined || patch.sort !== undefined;
  }

  function hasContentPatch(patch) {
    if (!patch || typeof patch !== 'object') return false;
    return (
      patch.lessons !== undefined ||
      patch.quizzes !== undefined ||
      patch.summaries !== undefined
    );
  }

  function hasStructuralPatch(patch) {
    if (!patch || typeof patch !== 'object') return false;
    return (
      hasSatellitesOrOrderPatch(patch) ||
      hasContentPatch(patch) ||
      patch.icon !== undefined ||
      patch.icon_key !== undefined ||
      patch.deco !== undefined ||
      patch.slug !== undefined
    );
  }

  // Khởi tạo 5 môn mặc định qua cùng bộ chuẩn hóa 2 màu để bảo đảm 100% nhất quán
  const INITIAL_SUBJECTS_SEED = [
    {
      name: 'Toán',
      count: 8,
      paletteKey: 'cyan',
      colors: { light: '#7dd3fc', dark: '#0284c7' },
      satellites: [
        { text: '∫ f(x)dx', kind: 'formula' },
        { text: 'π ≈ 3.14', kind: 'symbol' },
        { text: '∑ aₙ', kind: 'symbol' },
        { text: "f'(x) = 0", kind: 'formula' },
        { text: 'z = a + bi', kind: 'formula' },
        { text: 'log₂(x)', kind: 'formula' },
        { text: 'Oxyz', kind: 'symbol' },
        { text: 'lim x→∞', kind: 'formula' },
      ],
    },
    {
      name: 'Lý',
      count: 8,
      paletteKey: 'purple',
      colors: { light: '#c084fc', dark: '#7c3aed' },
      satellites: [
        { text: 'E = mc²', kind: 'formula' },
        { text: 'Φ = B·S·cosα', kind: 'formula' },
        { text: 'λ = v / f', kind: 'formula' },
        { text: '⚛', kind: 'icon' },
        { text: 'pV = nRT', kind: 'formula' },
        { text: 'F = qvB', kind: 'formula' },
        { text: 'ΔU = A + Q', kind: 'formula' },
        { text: 'ω = 2πf', kind: 'symbol' },
      ],
    },
    {
      name: 'Hóa',
      count: 8,
      paletteKey: 'amber',
      colors: { light: '#fbbf24', dark: '#f59e0b' },
      satellites: [
        { text: 'H₂SO₄', kind: 'formula' },
        { text: 'C₆H₆', kind: 'formula' },
        { text: 'pH = -lg[H⁺]', kind: 'formula' },
        { text: '⬢', kind: 'icon' },
        { text: "R-COO-R'", kind: 'formula' },
        { text: '⇄ Kc', kind: 'symbol' },
        { text: 'Fe³⁺ + 3e', kind: 'formula' },
        { text: 'ΔH°₂₉₈', kind: 'symbol' },
      ],
    },
    {
      name: 'Sinh',
      count: 9,
      paletteKey: 'emerald',
      colors: { light: '#34d399', dark: '#10b981' },
      satellites: [
        { text: 'DNA ⇋ RNA', kind: 'formula' },
        { text: 'ATP ⚡', kind: 'symbol' },
        { text: 'AaBb × aabb', kind: 'formula' },
        { text: '🧬', kind: 'icon' },
        { text: 'mARN → Chuỗi', kind: 'formula' },
        { text: '2n = 46', kind: 'symbol' },
        { text: 'p²+2pq+q²=1', kind: 'formula' },
        { text: 'Operon Lac', kind: 'symbol' },
      ],
    },
    {
      name: 'Tin',
      count: 6,
      paletteKey: 'pink',
      colors: { light: '#f472b6', dark: '#db2777' },
      satellites: [
        { text: '</>', kind: 'icon' },
        { text: 'O(n log n)', kind: 'formula' },
        { text: '{ JSON }', kind: 'symbol' },
        { text: '010110', kind: 'symbol' },
        { text: 'SELECT *', kind: 'formula' },
        { text: 'AI / ML', kind: 'symbol' },
        { text: 'TCP/IP', kind: 'symbol' },
        { text: 'fn(x) => y', kind: 'formula' },
      ],
    },
  ];

  INITIAL_SUBJECTS_SEED.forEach((seed, idx) => {
    SUBJECTS[seed.name] = normalizeSubjectConfig(seed.name, seed, idx);
  });

  /**
   * 3 Hành tinh mục tiêu & Bảng rút gọn (khi vừa bấm vào môn chỉ hiện Tiêu đề + Mô tả).
   * Khi bấm vào bảng bất kỳ sẽ phóng to thành Modal List ở giữa màn hình.
   */
  const SUBJECT_SECTIONS = [
    {
      key: 'ly-thuyet',
      title: 'Lý thuyết',
      desc: 'Bài học theo chương trình, mọi người cùng đóng góp.',
      teacherDesc: 'Bài giảng, lý thuyết do giáo viên bộ môn giao cho lớp.',
      uploadLabel: '+ Đóng góp bài học',
      teacherUploadLabel: '+ Giao bài học',
      angleDeg: -145,
      iconLabel: 'Lý thuyết',
      iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>
        <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>
      </svg>`,
    },
    {
      key: 'tu-luyen',
      title: 'Tự luyện',
      desc: 'Làm theo bộ đề hoặc câu hỏi ngẫu nhiên.',
      teacherDesc: 'Bài tập, đề luyện do giáo viên bộ môn giao cho lớp.',
      uploadLabel: '+ Thêm bộ đề Quiz',
      teacherUploadLabel: '+ Giao bài tập',
      angleDeg: -35,
      iconLabel: 'Tự luyện',
      iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="9"/>
        <circle cx="12" cy="12" r="5"/>
        <circle cx="12" cy="12" r="1.5" fill="currentColor"/>
      </svg>`,
    },
    {
      key: 'tai-len',
      title: 'Tóm tắt và công thức',
      desc: 'Tóm tắt, công thức do mọi người tải lên.',
      teacherDesc: 'Tóm tắt, công thức do giáo viên bộ môn gửi cho lớp.',
      uploadLabel: '+ Thêm tóm tắt',
      teacherUploadLabel: '+ Đăng tài liệu GV',
      angleDeg: 90,
      iconLabel: 'Công thức',
      iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
      </svg>`,
    },
  ];

  const CONTENT_SOURCES = [
    { key: 'community', label: 'Chung' },
    { key: 'teacher', label: 'Giáo viên' },
  ];

  // ---------- Tiện ích đọc màu & Hook sự kiện Thêm / Sửa / Xóa môn ----------
  const subjectListeners = new Set();

  function emitSubjectsChange(detail) {
    const payload = {
      ...detail,
      names: Object.keys(SUBJECTS),
      subjects: SUBJECTS,
    };
    for (const fn of subjectListeners) {
      try {
        fn(payload);
      } catch (err) {
        console.error('[StudyData] onSubjectsChange listener error:', err);
      }
    }
    try {
      global.dispatchEvent(new CustomEvent('knowverse:subjects-changed', { detail: payload }));
    } catch (_) {
      // Bỏ qua nếu môi trường không hỗ trợ CustomEvent
    }
  }

  function getSubjectNames() {
    return Object.keys(SUBJECTS);
  }

  function getSubjects() {
    return Object.entries(SUBJECTS).map(([name, info]) => ({ name, ...info }));
  }

  function getSubjectTheme(subjectName) {
    const clean = String(subjectName || '').trim();
    const info = SUBJECTS[clean];
    if (!info) return null;
    if (!info.theme) {
      info.theme = resolveSubjectTheme({ colors: info.colors || { light: info.accent, dark: info.accentDark } });
    }
    return info.theme;
  }

  /**
   * Hook thêm môn học mới (hoặc ghi đè nếu truyền overwrite: true).
   * Tự động chuẩn hóa 2 màu và đồng bộ quỹ đạo 3D, bảng Tìm môn góc trái cùng Giao diện Nhẹ 2D.
   */
  function addSubject(name, config = {}, options = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    if (SUBJECTS[cleanName] && !options.overwrite) return null;
    const idx = Object.keys(SUBJECTS).length;
    const normalized = normalizeSubjectConfig(cleanName, config, idx);
    SUBJECTS[cleanName] = normalized;
    emitSubjectsChange({
      type: 'add',
      name: cleanName,
      subject: normalized,
      colorChanged: true,
      structureChanged: true,
    });
    return normalized;
  }

  /**
   * Hook cập nhật thông tin một môn học hiện có (2 màu đậm-nhạt, công thức vệ tinh, bài học...).
   * Gắn rõ cờ `colorChanged` và `structureChanged` để 3D & 2D cập nhật tại chỗ (in-place) không làm vỡ close-morph.
   */
  function updateSubject(name, patch = {}) {
    const cleanName = String(name || '').trim();
    const cur = SUBJECTS[cleanName];
    if (!cur || !patch || typeof patch !== 'object') return null;

    const colorChanged = hasExplicitColorInput(patch);
    const structureChanged = hasStructuralPatch(patch);
    const satellitesChanged = hasSatellitesOrOrderPatch(patch);
    const contentChanged = hasContentPatch(patch);

    let nextTheme = cur.theme;
    if (colorChanged) {
      // Cho phép cập nhật riêng từng đầu màu (chỉ đổi light hoặc chỉ đổi dark) hoặc đổi cả cặp
      let colorSeed = patch;
      if (
        !patch.colors &&
        patch.paletteKey === undefined &&
        patch.color === undefined &&
        ((patch.light !== undefined || patch.accent !== undefined || patch.color_light !== undefined) !==
          (patch.dark !== undefined || patch.accentDark !== undefined || patch.color_dark !== undefined || patch.support !== undefined))
      ) {
        const mergedLight = patch.light ?? patch.accent ?? patch.color_light ?? cur.colors?.light ?? cur.accent;
        const mergedDark = patch.dark ?? patch.accentDark ?? patch.color_dark ?? patch.support ?? cur.colors?.dark ?? cur.accentDark;
        colorSeed = { colors: { light: mergedLight, dark: mergedDark } };
      }
      nextTheme = resolveSubjectTheme(colorSeed);
    }

    const nextGlow = typeof patch.glow === 'string' && patch.glow.trim() && !colorChanged
      ? patch.glow.trim()
      : nextTheme.glow;

    const updated = {
      ...cur,
      id: patch.id !== undefined ? (patch.id != null ? String(patch.id) : null) : cur.id,
      gradeId: patch.gradeId ?? patch.grade_id ?? cur.gradeId,
      slug: typeof patch.slug === 'string' && patch.slug.trim() ? slugifySubjectName(patch.slug) : cur.slug,
      sort: patch.sort !== undefined && Number.isFinite(Number(patch.sort)) ? Math.max(0, Math.trunc(Number(patch.sort))) : cur.sort,
      count: patch.count !== undefined && Number.isFinite(Number(patch.count)) ? Math.max(0, Number(patch.count)) : cur.count,
      accent: nextTheme.light,
      accentDark: nextTheme.dark,
      colors: { light: nextTheme.light, dark: nextTheme.dark },
      glow: nextGlow,
      glowDark: nextTheme.glowDark,
      paletteKey: nextTheme.paletteKey,
      theme: nextTheme,
      icon: (patch.icon !== undefined || patch.icon_key !== undefined)
        ? (String(patch.icon ?? patch.icon_key ?? '').trim() || null)
        : cur.icon,
      deco: Array.isArray(patch.deco) && patch.deco.length ? normalizeDecoList(patch.deco, cleanName) : cur.deco,
      satellites: Array.isArray(patch.satellites) && patch.satellites.length
        ? normalizeSatellites(patch.satellites)
        : cur.satellites,
      lessons: Array.isArray(patch.lessons) ? [...patch.lessons] : cur.lessons,
      quizzes: Array.isArray(patch.quizzes) ? [...patch.quizzes] : cur.quizzes,
      summaries: Array.isArray(patch.summaries) ? [...patch.summaries] : cur.summaries,
    };

    SUBJECTS[cleanName] = updated;
    emitSubjectsChange({
      type: 'update',
      name: cleanName,
      subject: updated,
      colorChanged,
      structureChanged,
      satellitesChanged,
      contentChanged,
    });
    return updated;
  }

  /**
   * Hook xóa một môn học khỏi hệ thống.
   */
  function removeSubject(name) {
    const cleanName = String(name || '').trim();
    if (!Object.prototype.hasOwnProperty.call(SUBJECTS, cleanName)) return false;
    delete SUBJECTS[cleanName];
    emitSubjectsChange({
      type: 'remove',
      name: cleanName,
      colorChanged: true,
      structureChanged: true,
    });
    return true;
  }

  /**
   * Hook thay thế toàn bộ danh sách môn học (chấp nhận cả Object map lẫn Array rows từ Supabase).
   */
  function setSubjects(nextSubjectsInput = {}) {
    if (!nextSubjectsInput || typeof nextSubjectsInput !== 'object') return null;
    for (const k of Object.keys(SUBJECTS)) {
      delete SUBJECTS[k];
    }

    const usedKeys = [];
    if (Array.isArray(nextSubjectsInput)) {
      const sorted = [...nextSubjectsInput]
        .filter((item) => item && typeof item === 'object')
        .sort((a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0));

      sorted.forEach((row, idx) => {
        const cleanName = String(row.name || row.title || '').trim();
        if (!cleanName) return;
        const normalized = normalizeSubjectConfig(cleanName, row, idx, usedKeys);
        if (normalized.paletteKey) usedKeys.push(normalized.paletteKey);
        SUBJECTS[cleanName] = normalized;
      });
    } else {
      Object.entries(nextSubjectsInput).forEach(([rawName, cfg], idx) => {
        const cleanName = String(rawName || '').trim();
        if (!cleanName) return;
        const normalized = normalizeSubjectConfig(cleanName, cfg || {}, idx, usedKeys);
        if (normalized.paletteKey) usedKeys.push(normalized.paletteKey);
        SUBJECTS[cleanName] = normalized;
      });
    }

    emitSubjectsChange({
      type: 'reset',
      name: null,
      colorChanged: true,
      structureChanged: true,
    });
    return SUBJECTS;
  }

  /**
   * Đăng ký lắng nghe sự kiện thêm / sửa / xóa môn. Trả về hàm hủy đăng ký.
   */
  function onSubjectsChange(listener) {
    if (typeof listener !== 'function') return () => {};
    subjectListeners.add(listener);
    return () => {
      subjectListeners.delete(listener);
    };
  }

  // ---------- Phân quyền Giáo viên bộ môn theo Lớp & Dữ liệu mục Giáo viên ----------
  const classAssignmentListeners = new Set();
  const classSubjectAssignments = new Map();
  const classHomeroomTeachers = new Map();

  function normalizeClassToken(val) {
    return String(val || '')
      .trim()
      .replace(/^lớp\s+/i, '')
      .toLowerCase();
  }

  function extractClassSpec(classRef) {
    if (!classRef) return null;
    if (typeof classRef === 'string') {
      const clean = classRef.trim();
      if (!clean) return null;
      return { id: normalizeClassToken(clean), name: clean };
    }
    if (typeof classRef === 'object') {
      const rawId = classRef.id != null ? String(classRef.id).trim() : '';
      const rawName = String(classRef.name || classRef.label || '').trim();
      if (!rawId && !rawName) return null;
      return {
        id: rawId ? rawId.toLowerCase() : normalizeClassToken(rawName),
        name: rawName || rawId,
      };
    }
    return null;
  }

  function findAssignmentEntry(classRef, subjectName) {
    const spec = extractClassSpec(classRef);
    const sub = String(subjectName || '').trim();
    if (!spec || !sub) return null;

    const directKey = `${spec.id}::${sub}`;
    if (classSubjectAssignments.has(directKey)) {
      return classSubjectAssignments.get(directKey);
    }
    const nameToken = normalizeClassToken(spec.name);
    if (!nameToken) return null;
    for (const entry of classSubjectAssignments.values()) {
      if (entry.subjectName === sub && normalizeClassToken(entry.className) === nameToken) {
        return entry;
      }
    }
    return null;
  }

  function emitClassAssignmentsChange(detail = {}) {
    const payload = {
      ...detail,
      assignments: getClassSubjectAssignments(),
    };
    for (const fn of classAssignmentListeners) {
      try {
        fn(payload);
      } catch (err) {
        console.error('[StudyData] onClassAssignmentsChange listener error:', err);
      }
    }
    try {
      global.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed', { detail: payload }));
    } catch (_) {
      // Bỏ qua nếu môi trường không hỗ trợ CustomEvent
    }
  }

  function assignClassSubjectTeacher(classRef, subjectName, teacherInfo = {}, options = {}) {
    const spec = extractClassSpec(classRef);
    const sub = String(subjectName || '').trim();
    if (!spec || !sub) return false;

    const existing = findAssignmentEntry(spec, sub);
    const key = existing ? existing.key : `${spec.id}::${sub}`;
    const prevItems = existing ? existing.items : { 'ly-thuyet': [], 'tu-luyen': [], 'tai-len': [] };

    const entry = {
      key,
      classId: spec.id,
      className: spec.name,
      subjectName: sub,
      teacherId: teacherInfo?.teacherId != null ? String(teacherInfo.teacherId) : (teacherInfo?.id != null ? String(teacherInfo.id) : null),
      teacherName: String(teacherInfo?.teacherName || teacherInfo?.name || 'Giáo viên bộ môn').trim() || 'Giáo viên bộ môn',
      items: {
        'ly-thuyet': Array.isArray(teacherInfo?.lessons) ? [...teacherInfo.lessons] : prevItems['ly-thuyet'],
        'tu-luyen': Array.isArray(teacherInfo?.quizzes) ? [...teacherInfo.quizzes] : prevItems['tu-luyen'],
        'tai-len': Array.isArray(teacherInfo?.summaries) ? [...teacherInfo.summaries] : prevItems['tai-len'],
      },
    };
    classSubjectAssignments.set(key, entry);
    if (!options.silent) {
      emitClassAssignmentsChange({ type: 'assign', classId: entry.classId, className: entry.className, subjectName: sub });
    }
    return true;
  }

  function unassignClassSubjectTeacher(classRef, subjectName, options = {}) {
    const existing = findAssignmentEntry(classRef, subjectName);
    if (!existing) return false;
    classSubjectAssignments.delete(existing.key);
    if (!options.silent) {
      emitClassAssignmentsChange({ type: 'unassign', classId: existing.classId, className: existing.className, subjectName: existing.subjectName });
    }
    return true;
  }

  function setClassSubjectAssignments(entries = [], options = {}) {
    classSubjectAssignments.clear();
    if (Array.isArray(entries)) {
      entries.forEach((item) => {
        if (!item) return;
        assignClassSubjectTeacher(
          { id: item.classId || item.id, name: item.className || item.name },
          item.subjectName || item.subject,
          item,
          { silent: true }
        );
      });
    }
    if (!options.silent) {
      emitClassAssignmentsChange({ type: 'reset' });
    }
    return true;
  }

  function getClassSubjectAssignment(classRef, subjectName) {
    const entry = findAssignmentEntry(classRef, subjectName);
    if (!entry) return null;
    return {
      classId: entry.classId,
      className: entry.className,
      subjectName: entry.subjectName,
      teacherId: entry.teacherId,
      teacherName: entry.teacherName,
    };
  }

  function getClassSubjectAssignments() {
    return Array.from(classSubjectAssignments.values()).map((entry) => ({
      classId: entry.classId,
      className: entry.className,
      subjectName: entry.subjectName,
      teacherId: entry.teacherId,
      teacherName: entry.teacherName,
    }));
  }

  function findHomeroomEntry(classRef) {
    const spec = extractClassSpec(classRef);
    if (!spec) return null;
    if (classHomeroomTeachers.has(spec.id)) {
      return classHomeroomTeachers.get(spec.id);
    }
    const nameToken = normalizeClassToken(spec.name);
    if (!nameToken) return null;
    for (const entry of classHomeroomTeachers.values()) {
      if (normalizeClassToken(entry.className) === nameToken) {
        return entry;
      }
    }
    return null;
  }

  function setClassHomeroomTeachers(entries = [], options = {}) {
    classHomeroomTeachers.clear();
    if (Array.isArray(entries)) {
      entries.forEach((item) => {
        if (!item) return;
        const spec = extractClassSpec({ id: item.classId || item.id, name: item.className || item.name });
        const teacherId = item.teacherId != null ? String(item.teacherId).trim() : '';
        if (!spec || !teacherId) return;
        classHomeroomTeachers.set(spec.id, {
          classId: spec.id,
          className: spec.name,
          teacherId,
        });
      });
    }
    if (!options.silent) {
      emitClassAssignmentsChange({ type: 'homeroom-reset' });
    }
    return true;
  }

  function getClassHomeroomTeacher(classRef) {
    const entry = findHomeroomEntry(classRef);
    if (!entry) return null;
    return {
      classId: entry.classId,
      className: entry.className,
      teacherId: entry.teacherId,
    };
  }

  function hasAssignedTeacher(classRef, subjectName) {
    return Boolean(findAssignmentEntry(classRef, subjectName));
  }

  function canManageTeacherContent(classRef, subjectName, user) {
    const spec = extractClassSpec(classRef);
    const sub = String(subjectName || '').trim();
    if (!spec || !sub || !user) return false;
    if (user.role === 'admin') return true;
    const entry = findAssignmentEntry(spec, sub);
    if (entry && user.id && entry.teacherId && String(user.id) === String(entry.teacherId)) return true;
    const homeroom = findHomeroomEntry(spec);
    if (homeroom && user.id && homeroom.teacherId && String(user.id) === String(homeroom.teacherId)) return true;
    if (Array.isArray(user.teachingAssignments)) {
      return user.teachingAssignments.some((a) => {
        const subOk = String(a?.subjectName || a?.subject || '').trim() === sub;
        const clsOk =
          (a?.classId && String(a.classId).toLowerCase() === spec.id) ||
          (a?.className && normalizeClassToken(a.className) === normalizeClassToken(spec.name));
        return subOk && clsOk;
      });
    }
    return false;
  }

  function setTeacherSectionItems(classRef, subjectName, sectionKey, list = [], options = {}) {
    const entry = findAssignmentEntry(classRef, subjectName);
    if (!entry || !Object.prototype.hasOwnProperty.call(entry.items, sectionKey)) return false;
    entry.items[sectionKey] = Array.isArray(list) ? [...list] : [];
    if (!options.silent) {
      emitClassAssignmentsChange({
        type: 'items',
        classId: entry.classId,
        className: entry.className,
        subjectName: entry.subjectName,
        sectionKey,
      });
    }
    return true;
  }

  function onClassAssignmentsChange(listener) {
    if (typeof listener !== 'function') return () => {};
    classAssignmentListeners.add(listener);
    return () => {
      classAssignmentListeners.delete(listener);
    };
  }

  // Dữ liệu phân quyền giáo viên bộ môn mẫu cho Lớp 12A2 (dùng xét quyền giao bài; thanh Chung | Giáo viên luôn hiện cho mọi môn ở phạm vi Lớp)
  setClassSubjectAssignments(
    [
      { classId: 'demo-12a2', className: '12A2', subjectName: 'Toán', teacherId: 'demo-gv-toan', teacherName: 'Cô Nguyễn Lan' },
      { classId: 'demo-12a2', className: '12A2', subjectName: 'Lý', teacherId: 'demo-gv-ly', teacherName: 'Thầy Trần Minh' },
      { classId: 'demo-12a2', className: '12A2', subjectName: 'Sinh', teacherId: 'demo-gv-sinh', teacherName: 'Cô Lê Thảo' },
    ],
    { silent: true }
  );

  function formatSectionList(rawList, subjectName, sectionKey, isTeacher = false) {
    const list = Array.isArray(rawList) ? rawList : [];
    if (sectionKey === 'ly-thuyet') {
      return list.map((name, i) => ({
        index: i + 1,
        title: typeof name === 'string' ? `Bài ${i + 1}: ${name}` : (name?.title || `Bài ${i + 1}`),
        meta: (typeof name === 'object' && name?.meta) || (isTeacher ? `Môn ${subjectName} · Giáo viên giao` : `Môn ${subjectName} · Lý thuyết`),
        tag: (typeof name === 'object' && name?.tag) || (isTeacher ? 'Giáo viên' : 'Bài học'),
        action: (typeof name === 'object' && name?.action) || 'Đọc bài ↗',
      }));
    }
    if (sectionKey === 'tu-luyen') {
      return list.map((q, i) => ({
        index: i + 1,
        title: typeof q === 'string' ? q : (q?.title || `Bài tập ${i + 1}`),
        meta: (typeof q === 'object' && q?.meta) || (isTeacher ? `Môn ${subjectName} · Bài tập lớp` : `Môn ${subjectName} · Tự luyện`),
        tag: (typeof q === 'object' && q?.tag) || (isTeacher ? 'Bài tập GV' : 'Bộ đề'),
        action: (typeof q === 'object' && q?.action) || 'Làm bài →',
      }));
    }
    return list.map((s, i) => ({
      index: i + 1,
      title: typeof s === 'string' ? s : (s?.title || `Tài liệu ${i + 1}`),
      meta: (typeof s === 'object' && s?.meta) || (isTeacher ? `Môn ${subjectName} · Giáo viên gửi` : `Môn ${subjectName} · Tóm tắt`),
      tag: (typeof s === 'object' && s?.tag) || (isTeacher ? 'Giáo viên' : 'Tóm tắt'),
      action: (typeof s === 'object' && s?.action) || 'Mở xem ↗',
    }));
  }

  function getSectionItems(subjectName, sectionKey, options = {}) {
    const info = SUBJECTS[subjectName];
    if (!info) return [];
    if (options && options.source === 'teacher') {
      const entry = findAssignmentEntry(options.classInfo, subjectName);
      if (!entry) return [];
      return formatSectionList(entry.items[sectionKey], subjectName, sectionKey, true);
    }
    if (sectionKey === 'ly-thuyet') {
      return formatSectionList(info.lessons, subjectName, sectionKey, false);
    }
    if (sectionKey === 'tu-luyen') {
      return formatSectionList(info.quizzes, subjectName, sectionKey, false);
    }
    return formatSectionList(info.summaries, subjectName, sectionKey, false);
  }

  /**
   * Dựng đồ thị quỹ đạo elip chuẩn bất biến cho N môn học quanh hố đen:
   * - Giữ đúng bố cục elip ngang cân đối của màn hình full.
   * - Chia đều góc 2π / N cho mọi số lượng môn; tự nới nhẹ bán kính khi N > 6 để không đè nhau.
   */
  function buildGraphFromSubjects() {
    const nodes = [];
    const edges = [];
    const regions = {};

    const entries = Object.entries(SUBJECTS);
    const total = entries.length;
    const orbitScale = total <= 6 ? 1 : 1 + (total - 6) * 0.115;
    const orbitRx = 1.06 * orbitScale;
    const orbitRy = 0.88 * orbitScale;
    const startAngle = total === 5 ? (54 * Math.PI) / 180 : -Math.PI / 2;

    entries.forEach(([name, info], idx) => {
      const angle = startAngle + (idx / Math.max(1, total)) * Math.PI * 2;
      const cx = Math.cos(angle) * orbitRx;
      const cy = Math.sin(angle) * orbitRy;
      const center = [cx, cy, 0];

      regions[name] = {
        center,
        orbitAngle: angle,
        orbitRx,
        orbitRy,
        spread: [0.18, 0.18, 0.16],
        density: 900,
        accent: info.accent,
        accentDark: info.accentDark,
        glow: info.glow,
        glowDark: info.glowDark,
      };

      nodes.push({
        title: name,
        shortTitle: name,
        region: name,
        degree: 1,
        isPrimaryStar: true,
        ideas: [],
      });
    });

    return { nodes, edges, regions };
  }

  global.StudyData = {
    GRADES,
    COLOR_PALETTE: COLOR_PALETTE.map((p) => Object.freeze(clonePreset(p))),
    SUBJECTS,
    SUBJECT_SECTIONS,
    CONTENT_SOURCES,
    parseHexColor,
    parseColorPair,
    resolveSubjectTheme,
    getColorPalette,
    getHomeTheme,
    getSubjectTheme,
    pickNextColorPair,
    hexToGlow,
    getContrastRatio,
    getSubjectNames,
    getSubjects,
    addSubject,
    updateSubject,
    removeSubject,
    setSubjects,
    onSubjectsChange,
    normalizeSearchText,
    getSectionItems,
    hasAssignedTeacher,
    getClassSubjectAssignment,
    getClassSubjectAssignments,
    assignClassSubjectTeacher,
    unassignClassSubjectTeacher,
    setClassSubjectAssignments,
    setClassHomeroomTeachers,
    getClassHomeroomTeacher,
    canManageTeacherContent,
    setTeacherSectionItems,
    onClassAssignmentsChange,
    buildGraphFromSubjects,
  };
})(window);
