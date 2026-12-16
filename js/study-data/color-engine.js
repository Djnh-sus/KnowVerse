/**
 * js/study-data/color-engine.js
 * Hệ màu 2 tông chuẩn WCAG 2.1 AA (1 nhạt `light` + 1 đậm `dark`), bộ lọc chống nâu bùn
 * (Anti-Muddy-Brown), tính bề mặt thẻ 2 màu jewel (`computeCardSurface`) và ánh xạ preset.
 */
(function (global) {
  'use strict';

  const DEFAULT_HOME_DECO = [
    'star', 'planet', 'integral', 'orbit', 'atom', 'comet', 'star',
    'benzene', 'constellation', 'dna', 'planet', 'code', 'star', 'orbit',
  ];

  /**
   * Bảng 14 cặp màu chuẩn (1 màu nhạt `light` + 1 màu đậm `dark`) tách đều góc hue và độ tương phản
   * trên nền tối, không dùng chung mã hex giữa các preset.
   */
  const COLOR_PALETTE = [
    {
      key: 'cyan',
      label: 'Xanh băng điện',
      light: '#22d3ee',
      dark: '#0284c7',
      exact2d: {
        bg: ['#02070d', '#051220', '#081d31'],
        bgHex: '#040a14',
        baseRgb: '4, 10, 20',
        midRgb: '8, 30, 52',
        soft: '#a5f3fc',
      },
    },
    {
      key: 'purple',
      label: 'Tím UV sâu',
      light: '#a855f7',
      dark: '#5b21b6',
      exact2d: {
        bg: ['#06030e', '#0e0720', '#160c30'],
        bgHex: '#080515',
        baseRgb: '8, 5, 21',
        midRgb: '26, 12, 56',
        soft: '#d8b4fe',
      },
    },
    {
      key: 'amber',
      label: 'Vàng nắng',
      light: '#facc15',
      dark: '#b45309',
      exact2d: {
        bg: ['#05060c', '#0a0b15', '#100f1b'],
        bgHex: '#070810',
        baseRgb: '7, 8, 16',
        midRgb: '18, 18, 32',
        soft: '#fef08a',
      },
    },
    {
      key: 'emerald',
      label: 'Xanh lục bảo',
      light: '#22c55e',
      dark: '#15803d',
      exact2d: {
        bg: ['#030905', '#06160d', '#092314'],
        bgHex: '#040e08',
        baseRgb: '4, 14, 8',
        midRgb: '10, 36, 20',
        soft: '#bbf7d0',
      },
    },
    {
      key: 'pink',
      label: 'Hồng fuchsia',
      light: '#f472b6',
      dark: '#a21caf',
      exact2d: {
        bg: ['#08030b', '#14061b', '#200a2a'],
        bgHex: '#0b0410',
        baseRgb: '11, 4, 16',
        midRgb: '36, 11, 46',
        soft: '#f5d0fe',
      },
    },
    { key: 'rose', label: 'Đỏ ruby', light: '#ff5c6c', dark: '#b91c1c', exact2d: null },
    { key: 'indigo', label: 'Xanh hoàng gia', light: '#60a5fa', dark: '#1d4ed8', exact2d: null },
    { key: 'teal', label: 'Xanh ngọc bích', light: '#2dd4bf', dark: '#0f766e', exact2d: null },
    { key: 'orange', label: 'Cam lửa', light: '#fb923c', dark: '#c2410c', exact2d: null },
    { key: 'lime', label: 'Xanh chanh neon', light: '#bef264', dark: '#4d7c0f', exact2d: null },
    { key: 'sky-violet', label: 'Cực quang Lam-Tím', light: '#38bdf8', dark: '#7e22ce', exact2d: null },
    { key: 'sunset', label: 'Hoàng hôn Đào-Đỏ', light: '#fdba74', dark: '#be123c', exact2d: null },
    { key: 'mint-ocean', label: 'Bạc hà-Biển sâu', light: '#6ee7b7', dark: '#1e3a8a', exact2d: null },
    { key: 'lavender-rose', label: 'Bạc tinh vân', light: '#cbd5e1', dark: '#475569', exact2d: null },
  ];

  /** Ánh xạ cặp hex mặc định cũ sang mã preset mới để tự nâng cấp tương phản. */
  const LEGACY_PRESET_PAIR_MAP = new Map([
    ['#7dd3fc|#0284c7', 'cyan'],
    ['#38bdf8|#1d4ed8', 'cyan'],
    ['#c084fc|#7c3aed', 'purple'],
    ['#c084fc|#4f46e5', 'purple'],
    ['#fbbf24|#f59e0b', 'amber'],
    ['#fbbf24|#ea580c', 'amber'],
    ['#34d399|#10b981', 'emerald'],
    ['#2ee89a|#0f766e', 'emerald'],
    ['#f472b6|#db2777', 'pink'],
    ['#fb5ca8|#be185d', 'pink'],
    ['#fb7185|#e11d48', 'rose'],
    ['#818cf8|#4f46e5', 'indigo'],
    ['#2dd4bf|#0d9488', 'teal'],
    ['#fb923c|#ea580c', 'orange'],
    ['#a3e635|#65a30d', 'lime'],
    ['#38bdf8|#7c3aed', 'sky-violet'],
    ['#fbbf24|#db2777', 'sunset'],
    ['#5eead4|#0284c7', 'mint-ocean'],
    ['#c4b5fd|#ec4899', 'lavender-rose'],
  ]);

  const HOME_SURFACE = {
    bg1: '#18181b',
    bg2: '#111113',
    bg1Hover: '#222226',
    bg2Hover: '#161619',
    bd1: 'rgba(255, 255, 255, 0.22)',
    bd2: 'rgba(255, 255, 255, 0.10)',
    bd1Hover: 'rgba(255, 255, 255, 0.42)',
    bd2Hover: 'rgba(255, 255, 255, 0.20)',
    iconBg: 'radial-gradient(circle at 38% 28%, rgba(255, 255, 255, 0.16) 0%, #111113 100%)',
    iconBorder: 'rgba(255, 255, 255, 0.28)',
    arrowBg: 'linear-gradient(145deg, rgba(255, 255, 255, 0.14) 0%, rgba(255, 255, 255, 0.06) 100%)',
    arrowBorder: 'rgba(255, 255, 255, 0.24)',
    washA: 'rgba(255, 255, 255, 0.04)',
    washB: 'rgba(255, 255, 255, 0.02)',
  };

  const HOME_THEME = {
    key: 'home',
    slug: 'home',
    light: '#f4f4f5',
    dark: '#a1a1aa',
    rawLight: '#f4f4f5',
    rawDark: '#a1a1aa',
    accent: '#f4f4f5',
    accentDark: '#a1a1aa',
    support: '#a1a1aa',
    lightRgb: '244, 244, 245',
    darkRgb: '161, 161, 170',
    accentRgb: '244, 244, 245',
    accentDarkRgb: '161, 161, 170',
    supportRgb: '161, 161, 170',
    glow: 'rgba(244, 244, 245, 0.22)',
    glowDark: 'rgba(161, 161, 170, 0.22)',
    glow2d: 'rgba(244, 244, 245, 0.22)',
    glow2dDark: 'rgba(161, 161, 170, 0.22)',
    gradient: 'linear-gradient(135deg, #f4f4f5, #a1a1aa)',
    btnGrad: 'linear-gradient(135deg, #f4f4f5, #d4d4d8)',
    onAccent: '#09090b',
    bg: ['#09090b', '#09090b', '#09090b'],
    bgHex: '#09090b',
    baseRgb: '9, 9, 11',
    midRgb: '17, 17, 19',
    soft: '#a1a1aa',
    cardSpot: 'rgba(255, 255, 255, 0.06)',
    cardBg1: HOME_SURFACE.bg1,
    cardBg2: HOME_SURFACE.bg2,
    cardBorder: HOME_SURFACE.bd1,
    surface: HOME_SURFACE,
    paletteKey: null,
    isMuddyGuarded: false,
    deco: global.KVStudyIconPaths?.HOME_DECO || DEFAULT_HOME_DECO,
  };

  function clampNum(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function byteToHex(n) {
    return Math.round(clampNum(n, 0, 255)).toString(16).padStart(2, '0');
  }

  function rgbObjToHex(r, g, b) {
    return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
  }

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
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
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
    if (hue < 60) { r1 = c; g1 = x; }
    else if (hue < 120) { r1 = x; g1 = c; }
    else if (hue < 180) { g1 = c; b1 = x; }
    else if (hue < 240) { g1 = x; b1 = c; }
    else if (hue < 300) { r1 = x; b1 = c; }
    else { r1 = c; b1 = x; }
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

  function ensureStopContrast(stopHex, fgHex, minRatio = 4.55) {
    if (getContrastRatio(stopHex, fgHex) >= minRatio) return stopHex;
    const { h, s, l } = hexToHsl(stopHex);
    const brighten = fgHex === '#060913';
    let lo = brighten ? l : 0.04;
    let hi = brighten ? 0.94 : l;
    let best = hslToHex(h, s, brighten ? hi : lo);
    for (let i = 0; i < 20; i += 1) {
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
    };
  }

  function getColorPalette() {
    return COLOR_PALETTE.map(clonePreset);
  }

  function getFrozenColorPalette() {
    return COLOR_PALETTE.map((p) => Object.freeze(clonePreset(p)));
  }

  function getHomeTheme() {
    return {
      ...HOME_THEME,
      bg: [...HOME_THEME.bg],
      deco: [...HOME_THEME.deco],
      surface: { ...HOME_SURFACE },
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

  function collectUsedPaletteKeys(subjectsMap, extraExclude = []) {
    const used = new Set(Array.isArray(extraExclude) ? extraExclude : []);
    if (subjectsMap && typeof subjectsMap === 'object') {
      for (const info of Object.values(subjectsMap)) {
        if (info && info.paletteKey) used.add(info.paletteKey);
      }
    }
    return used;
  }

  function pickNextColorPair(excludeKeys = [], indexHint = null, subjectsMap = null) {
    const used = collectUsedPaletteKeys(subjectsMap, excludeKeys);
    const subjectValues = subjectsMap && typeof subjectsMap === 'object' ? Object.values(subjectsMap) : [];
    const usedLightSet = new Set(
      subjectValues
        .map((info) => info && info.accent && info.accent.toLowerCase())
        .filter(Boolean)
    );
    const unused = COLOR_PALETTE.find((p) => !used.has(p.key) && !usedLightSet.has(p.light));
    if (unused) return clonePreset(unused);
    const unusedByKey = COLOR_PALETTE.find((p) => !used.has(p.key));
    if (unusedByKey) return clonePreset(unusedByKey);
    const idx = typeof indexHint === 'number' && indexHint >= 0
      ? indexHint % COLOR_PALETTE.length
      : subjectValues.length % COLOR_PALETTE.length;
    return clonePreset(COLOR_PALETTE[idx]);
  }

  function parseColorPair(input, opts = {}) {
    let candLight = null;
    let candDark = null;
    let reqPaletteKey = typeof opts.paletteKey === 'string' ? opts.paletteKey.trim().toLowerCase() : null;

    if (typeof input === 'string') {
      const trimmed = input.trim();
      const byKey = COLOR_PALETTE.find((p) => p.key === trimmed.toLowerCase());
      if (byKey) {
        return { light: byKey.light, dark: byKey.dark, rawLight: byKey.light, rawDark: byKey.dark, paletteKey: byKey.key };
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
        if (!candLight) candLight = parseHexColor(input.light ?? input.accent ?? input.color_light ?? input.color);
        if (!candDark) candDark = parseHexColor(input.dark ?? input.accentDark ?? input.color_dark ?? input.support);
      }
    }

    if (candLight || candDark) {
      let rawLight = candLight;
      let rawDark = candDark;

      if (rawLight && rawDark) {
        const legacyKey = LEGACY_PRESET_PAIR_MAP.get(`${rawLight.toLowerCase()}|${rawDark.toLowerCase()}`);
        const mappedPreset = legacyKey ? COLOR_PALETTE.find((p) => p.key === legacyKey) : null;
        if (mappedPreset) {
          return {
            light: mappedPreset.light,
            dark: mappedPreset.dark,
            rawLight: mappedPreset.light,
            rawDark: mappedPreset.dark,
            paletteKey: mappedPreset.key,
          };
        }
      }

      if (rawLight && !rawDark) {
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
      return { light, dark, rawLight, rawDark, paletteKey: exactPreset ? exactPreset.key : null };
    }

    if (reqPaletteKey) {
      const preset = COLOR_PALETTE.find((p) => p.key === reqPaletteKey);
      if (preset) {
        return { light: preset.light, dark: preset.dark, rawLight: preset.light, rawDark: preset.dark, paletteKey: preset.key };
      }
    }

    const picked = pickNextColorPair(opts.usedKeys, opts.indexHint, opts.subjects);
    return { light: picked.light, dark: picked.dark, rawLight: picked.light, rawDark: picked.dark, paletteKey: picked.key };
  }

  function isMuddyHue(hsl) {
    return Boolean(hsl && hsl.s >= 0.14 && hsl.h >= 20 && hsl.h <= 92);
  }

  function findHexAtLuminance(h, s, targetY, maxL) {
    let lo = 0.02;
    let hi = maxL;
    if (relativeLuminance(hslToHex(h, s, hi)) <= targetY) {
      return hslToHex(h, s, hi);
    }
    for (let i = 0; i < 18; i += 1) {
      const mid = (lo + hi) * 0.5;
      if (relativeLuminance(hslToHex(h, s, mid)) < targetY) lo = mid;
      else hi = mid;
    }
    return hslToHex(h, s, (lo + hi) * 0.5);
  }

  function computeJewelSaturation(s, minS, maxS) {
    if (s < 0.14) return s;
    if (s < 0.35) return clampNum(s * 1.12, 0.14, 0.42);
    return clampNum(s * 0.90, minS, maxS);
  }

  function shiftAnalogousDarkHue(h) {
    if (h >= 130 && h <= 235) return (h + 16) % 360;
    if (h > 235 && h <= 300) return (h - 16 + 360) % 360;
    if (h > 300 && h <= 345) return (h + 14) % 360;
    if (h >= 68 && h < 130) return (h + 20) % 360;
    if (h >= 15 && h < 68) return (h - 16 + 360) % 360;
    return (h - 14 + 360) % 360;
  }

  function computeCardSurface(lightHex, darkHex) {
    const cleanLight = parseHexColor(lightHex) || '#38bdf8';
    const cleanDark = parseHexColor(darkHex) || derivePartnerColor(cleanLight, 'dark');
    const lightRgb = hexToRgbStr(cleanLight);
    const darkRgb = hexToRgbStr(cleanDark);
    const lightHsl = hexToHsl(cleanLight);
    const darkHsl = hexToHsl(cleanDark);

    const chromaticLight = lightHsl.s >= 0.35;
    const chromaticDark = darkHsl.s >= 0.35;

    let h1 = lightHsl.h;
    let h2 = darkHsl.h;
    if (chromaticLight && h1 >= 42 && h1 <= 64) {
      h1 = Math.max(34, h1 - 8);
    }
    if (chromaticLight && chromaticDark && hueDistance(lightHsl.h, darkHsl.h) < 14) {
      h2 = shiftAnalogousDarkHue(darkHsl.h);
    } else if (chromaticDark && h2 >= 36 && h2 <= 64) {
      h2 = Math.max(22, h2 - 14);
    }

    const s1 = computeJewelSaturation(lightHsl.s, 0.72, 0.86);
    const s2 = computeJewelSaturation(darkHsl.s, 0.68, 0.84);

    const bg1 = findHexAtLuminance(h1, s1, 0.078, 0.33);
    const bg2 = findHexAtLuminance(h2, s2, 0.013, 0.14);
    const bg1Hover = findHexAtLuminance(h1, clampNum(s1 + 0.04, 0, 0.90), 0.108, 0.38);
    const bg2Hover = findHexAtLuminance(h2, clampNum(s2 + 0.04, 0, 0.88), 0.022, 0.19);

    const bd1Hex = chromaticLight
      ? hslToHex(lightHsl.h, clampNum(Math.max(lightHsl.s, 0.88), 0.88, 1), clampNum(lightHsl.l, 0.64, 0.76))
      : hslToHex(lightHsl.h, lightHsl.s, 0.74);
    const bd2Hex = chromaticDark
      ? hslToHex(h2, clampNum(Math.max(darkHsl.s, 0.80), 0.80, 0.95), clampNum(darkHsl.l, 0.42, 0.56))
      : hslToHex(darkHsl.h, darkHsl.s, 0.48);

    const bd1Rgb = hexToRgbStr(bd1Hex);
    const bd2Rgb = hexToRgbStr(bd2Hex);

    return {
      bg1,
      bg2,
      bg1Hover,
      bg2Hover,
      bd1: `rgba(${bd1Rgb}, 0.96)`,
      bd2: `rgba(${bd2Rgb}, 0.82)`,
      bd1Hover: `rgba(${bd1Rgb}, 1)`,
      bd2Hover: `rgba(${bd2Rgb}, 0.96)`,
      rimTop: `rgba(${bd1Rgb}, 0.44)`,
      iconBg: `radial-gradient(circle at 34% 26%, rgba(${bd1Rgb}, 0.42) 0%, rgba(${bd2Rgb}, 0.24) 56%, ${bg2} 100%)`,
      iconBorder: `rgba(${bd1Rgb}, 0.92)`,
      arrowBg: `linear-gradient(145deg, rgba(${bd1Rgb}, 0.28) 0%, rgba(${bd2Rgb}, 0.18) 100%)`,
      arrowBorder: `rgba(${bd1Rgb}, 0.86)`,
      washA: `rgba(${lightRgb}, 0.12)`,
      washB: `rgba(${darkRgb}, 0.08)`,
    };
  }

  function resolveSubjectTheme(colorInput, opts = {}) {
    const pair = parseColorPair(colorInput, opts);
    const { light, dark, rawLight, rawDark, paletteKey } = pair;
    const preset = paletteKey ? COLOR_PALETTE.find((p) => p.key === paletteKey) : null;
    const exact2d = opts.exact2d || (preset && preset.exact2d) || null;

    const lightRgb = hexToRgbStr(light);
    const darkRgb = hexToRgbStr(dark);
    const lightHsl = hexToHsl(light);
    const darkHsl = hexToHsl(dark);

    const lightMuddy = isMuddyHue(lightHsl);
    const darkMuddy = isMuddyHue(darkHsl);
    const isMuddyGuarded = lightMuddy || darkMuddy;
    const surface = computeCardSurface(light, dark);

    let bg;
    let bgHex;
    let baseRgb;
    let midRgb;
    let soft;

    if (exact2d) {
      bg = [...exact2d.bg];
      bgHex = exact2d.bgHex;
      baseRgb = exact2d.baseRgb;
      midRgb = exact2d.midRgb;
      soft = exact2d.soft;
    } else {
      const bgSourceHsl = !darkMuddy && darkHsl.s >= 0.06
        ? darkHsl
        : (!lightMuddy && lightHsl.s >= 0.06 ? lightHsl : null);

      if (!bgSourceHsl) {
        bg = ['#05060c', '#0a0b15', '#100f1b'];
        bgHex = '#070810';
        baseRgb = '7, 8, 16';
        midRgb = '18, 18, 32';
      } else {
        const bgSat = clampNum(bgSourceHsl.s * 0.60, 0.18, 0.50);
        bg = [
          hslToHex(bgSourceHsl.h, bgSat, 0.036),
          hslToHex(bgSourceHsl.h, bgSat, 0.072),
          hslToHex(bgSourceHsl.h, clampNum(bgSat + 0.04, 0.20, 0.54), 0.108),
        ];
        bgHex = hslToHex(bgSourceHsl.h, bgSat, 0.048);
        baseRgb = hexToRgbStr(bgHex);
        midRgb = hexToRgbStr(hslToHex(bgSourceHsl.h, clampNum(bgSat + 0.06, 0.22, 0.56), 0.12));
      }
      soft = hslToHex(lightHsl.h, lightHsl.s < 0.06 ? 0.06 : clampNum(lightHsl.s * 0.34, 0.14, 0.40), 0.82);
    }

    const glow = `rgba(${lightRgb}, 0.34)`;
    const glowDark = `rgba(${darkRgb}, 0.34)`;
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
      glow2d: `rgba(${lightRgb}, 0.28)`,
      glow2dDark: `rgba(${darkRgb}, 0.36)`,
      gradient: `linear-gradient(135deg, ${light}, ${dark})`,
      btnGrad,
      onAccent,
      bg,
      bgHex,
      baseRgb,
      midRgb,
      soft,
      cardSpot: `rgba(${lightRgb}, ${isMuddyGuarded ? '0.07' : '0.14'})`,
      cardBg1: surface.bg1,
      cardBg2: surface.bg2,
      cardBorder: `color-mix(in srgb, ${light} 58%, color-mix(in srgb, ${dark} 42%, rgba(255, 255, 255, 0.22)))`,
      surface,
      paletteKey,
      isMuddyGuarded,
    };
  }

  global.KVStudyColorEngine = {
    COLOR_PALETTE,
    HOME_SURFACE,
    HOME_THEME,
    parseHexColor,
    hexToRgbObj,
    hexToRgbStr,
    hexToGlow,
    getContrastRatio,
    hasExplicitColorInput,
    clonePreset,
    getColorPalette,
    getFrozenColorPalette,
    getHomeTheme,
    pickNextColorPair,
    parseColorPair,
    computeCardSurface,
    resolveSubjectTheme,
  };
})(window);
