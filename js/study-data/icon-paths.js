/**
 * js/study-data/icon-paths.js
 * Nguồn duy nhất (Single Source of Truth) cho toàn bộ đường nét SVG môn học, mục học,
 * phân hệ và biểu tượng trang trí nền dùng chung cho cả 3D (`subjects-data.js`) và Giao diện Nhẹ (`lite-icons.js`).
 */
(function (global) {
  'use strict';

  const STAR_PATH = 'M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1L12 21.5l-2.1-7.4L2.5 12l7.4-2.1z';

  const DEFAULT_DECO = ['star', 'planet', 'orbit', 'comet', 'constellation', 'star', 'planet'];

  const HOME_DECO = [
    'star', 'planet', 'integral', 'orbit', 'atom', 'comet', 'star',
    'benzene', 'constellation', 'dna', 'planet', 'code', 'star', 'orbit',
  ];

  const DEFAULT_SUBJECT_DECOS = {
    'Toán': ['integral', 'triangle', 'pi', 'parabola', 'sigma', 'compass', 'infinity', 'sqrt', 'axes', 'pi', 'integral', 'triangle', 'sigma', 'parabola'],
    'Lý': ['atom', 'bolt', 'wave', 'magnet', 'emc', 'lens', 'pendulum', 'spring', 'atom', 'wave', 'bolt', 'magnet', 'emc', 'lens'],
    'Hóa': ['benzene', 'flask', 'tile', 'molecule', 'water', 'tube', 'bubbles', 'benzene', 'flask', 'molecule', 'tile', 'tube', 'water', 'bubbles'],
    'Sinh': ['dna', 'leaf', 'cell', 'microscope', 'chromosome', 'pulse', 'leaf', 'dna', 'cell', 'chromosome', 'microscope', 'leaf', 'pulse', 'cell'],
    'Tin': ['code', 'chip', 'binary', 'cursor', 'wifi', 'database', 'terminal', 'gear', 'code', 'binary', 'chip', 'terminal', 'cursor', 'database'],
  };

  /** Ánh xạ tên môn mặc định -> khóa icon trong ITEM_ICON_PATHS. */
  const SUBJECT_ICON_KEYS = {
    'Toán': 'integral',
    'Lý': 'atom',
    'Hóa': 'flask',
    'Sinh': 'dna',
    'Tin': 'code',
  };

  /** Bộ đường nét SVG tối giản (24×24) dùng chung cho icon môn, icon bài đăng và trang trí nền. */
  const ITEM_ICON_PATHS = {
    star: `<path d="${STAR_PATH}"/>`,
    planet: '<circle cx="12" cy="12" r="5.2"/><ellipse cx="12" cy="12" rx="10.5" ry="3.4" transform="rotate(-22 12 12)"/>',
    orbit: '<circle cx="12" cy="12" r="9.2" stroke-dasharray="2.2 2.6"/><circle cx="21.2" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
    comet: '<path d="M3 21L14.5 9.5"/><circle cx="17" cy="7" r="2.8"/>',
    constellation: '<path d="M3 17l5-7 6 3 7-9"/><circle cx="3" cy="17" r="1.3" fill="currentColor" stroke="none"/><circle cx="8" cy="10" r="1.3" fill="currentColor" stroke="none"/><circle cx="14" cy="13" r="1.3" fill="currentColor" stroke="none"/><circle cx="21" cy="4" r="1.3" fill="currentColor" stroke="none"/>',

    // Toán
    integral: '<path d="M15.5 4c-1.6-1-3.4-.2-3.7 1.7l-1.6 12.6c-.3 1.9-2.1 2.7-3.7 1.7"/><path d="M8.2 12h7.6"/>',
    sqrt: '<path d="M2 13h3l3 7 5-16h9"/>',
    infinity: '<path d="M12 12c-2-2.6-3.5-4-5.5-4a4 4 0 0 0 0 8c2 0 3.5-1.4 5.5-4zm0 0c2 2.6 3.5 4 5.5 4a4 4 0 0 0 0-8c-2 0-3.5 1.4-5.5 4z"/>',
    triangle: '<path d="M3 20h18L8 5z"/>',
    parabola: '<path d="M2 20h20M12 22V2"/><path d="M4.5 5c2.2 9 4.6 12 7.5 12s5.3-3 7.5-12"/>',
    axes: '<path d="M12 13V3M12 13l8 5M12 13l-8 5"/>',
    compass: '<circle cx="12" cy="4" r="1.6"/><path d="M11.2 5.5L6 21M12.8 5.5L18 21M8 15h8"/>',

    // Lý
    atom: '<circle cx="12" cy="12" r="1.6" fill="currentColor" stroke="none"/><ellipse cx="12" cy="12" rx="9.5" ry="3.7" transform="rotate(30 12 12)"/><ellipse cx="12" cy="12" rx="9.5" ry="3.7" transform="rotate(-30 12 12)"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    magnet: '<path d="M5 3v9a7 7 0 0 0 14 0V3h-4v9a3 3 0 0 1-6 0V3z"/>',
    wave: '<path d="M1 12c2.2-6 4.4-6 6.6 0s4.4 6 6.6 0 4.4-6 6.6 0"/>',
    lens: '<path d="M12 2c2.6 3 2.6 17 0 20M12 2c-2.6 3-2.6 17 0 20"/>',
    pendulum: '<path d="M4 3h16M12 3l5 13"/><circle cx="17.8" cy="18" r="2.4"/>',
    spring: '<path d="M12 1v3l-5 2 10 3-10 3 10 3-5 2v6"/>',

    // Hóa
    benzene: '<path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z"/><circle cx="12" cy="12" r="4.4"/>',
    flask: '<path d="M9 3h6M10 3v5.8L4.8 18a2.2 2.2 0 0 0 1.9 3.3h10.6a2.2 2.2 0 0 0 1.9-3.3L14 8.8V3"/><path d="M6.8 15.5h10.4"/>',
    tube: '<path d="M8 3h8M9.5 3v14.5a2.5 2.5 0 0 0 5 0V3"/><path d="M9.5 12h5"/>',
    molecule: '<circle cx="6" cy="7" r="2.4"/><circle cx="18" cy="7" r="2"/><circle cx="12" cy="17" r="2.8"/><path d="M7.4 9.3l3.2 5.2M16.9 8.7l-3.4 5.8"/>',
    bubbles: '<circle cx="8" cy="15" r="3.6"/><circle cx="16" cy="8" r="2.4"/>',

    // Sinh
    dna: '<path d="M7 3c0 4.5 10 4.5 10 9s-10 4.5-10 9"/><path d="M17 3c0 4.5-10 4.5-10 9s10 4.5 10 9"/><path d="M8.5 5h7M8.5 19h7"/>',
    leaf: '<path d="M5 19C5 9.5 11 4 20 4c0 9-5.5 15-15 15z"/><path d="M5 19l9-9"/>',
    cell: '<circle cx="12" cy="12" r="9.2"/><circle cx="12.5" cy="11.5" r="3"/>',
    microscope: '<path d="M5 21h14M8 21a6.5 6.5 0 0 1 9.5-9"/><path d="M9.5 3.5l4 2-3.2 6.5-4-2z"/>',
    chromosome: '<path d="M7 3c2.5 4 2.5 5 5 9s2.5 5 5 9M17 3c-2.5 4-2.5 5-5 9s-2.5 5-5 9"/>',
    pulse: '<path d="M2 12h4.5l2-5 4 10 2.5-6 1.5 1H22"/>',

    // Tin
    code: '<path d="M8 7.5L3.5 12 8 16.5"/><path d="M16 7.5l4.5 4.5-4.5 4.5"/><path d="M13.5 5l-3 14"/>',
    chip: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5"/>',
    cursor: '<path d="M5 3l14 7.5-6.2 1.8L10 19z"/>',
    wifi: '<path d="M2 9a14.5 14.5 0 0 1 20 0M6 13a9 9 0 0 1 12 0"/><circle cx="12" cy="18.5" r="1.2" fill="currentColor" stroke="none"/>',
    database: '<ellipse cx="12" cy="5" rx="8" ry="2.8"/><path d="M4 5v14c0 1.6 3.6 2.8 8 2.8s8-1.2 8-2.8V5"/>',
    terminal: '<rect x="2.5" y="4" width="19" height="16" rx="2.5"/><path d="M7 10l3 2.5L7 15M12.5 15.5H17"/>',
    gear: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/>',

    // Văn, Ngoại ngữ, Xã hội, STEM, Nghệ thuật
    book: '<path d="M2.5 5.5A3 3 0 0 1 5.5 2.5H12v17.5H5.5a3 3 0 0 0-3 2V5.5z"/><path d="M21.5 5.5a3 3 0 0 0-3-3H12V20h6.5a3 3 0 0 1 3 2V5.5z"/>',
    feather: '<path d="M20.2 3.8a5.5 5.5 0 0 0-7.8 0L5 11.2V19h7.8l7.4-7.4a5.5 5.5 0 0 0 0-7.8z"/><path d="M16 8L2.5 21.5"/><path d="M17.5 15H9"/>',
    scroll: '<path d="M8 21h10a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2z"/><path d="M6 7H4.2a1.5 1.5 0 0 0 0 3H6"/><path d="M10 8h6M10 12h6M10 16h4"/>',
    speech: '<path d="M20.5 11.5a8.5 8.5 0 0 1-12.2 7.6L3.5 20.5l1.4-4.9A8.5 8.5 0 1 1 20.5 11.5z"/><path d="M8 10.5h8M8 14h5"/>',
    languages: '<path d="M4 5h10M9 3v2M6 5c0 4.5 2.5 7.5 6 9"/><path d="M12 5c-.8 3.6-3.2 6.8-7 9"/><path d="M14 19l3.2-8.5L20.5 19M15.2 16.2h4.1"/>',
    headphones: '<path d="M4 13a8 8 0 0 1 16 0"/><rect x="3" y="13" width="4" height="7" rx="1.5"/><rect x="17" y="13" width="4" height="7" rx="1.5"/>',
    globe: '<circle cx="12" cy="12" r="9.2"/><ellipse cx="12" cy="12" rx="4.2" ry="9.2"/><path d="M3 12h18M4.8 7.5h14.4M4.8 16.5h14.4"/>',
    mountain: '<path d="M2.5 19.5L9.5 7l4.5 7 3-4.5 4.5 10z"/><path d="M7.4 11l2.1 1.6 2-1.4"/>',
    map_pin: '<path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 1 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.4"/>',
    hourglass: '<path d="M6 3h12M6 21h12"/><path d="M7.5 3v3.5c0 2.5 4.5 4 4.5 5.5s-4.5 3-4.5 5.5V21"/><path d="M16.5 3v3.5c0 2.5-4.5 4-4.5 5.5s4.5 3 4.5 5.5V21"/>',
    pillar: '<path d="M3 6.5L12 3l9 3.5H3z"/><path d="M3 20.5h18"/><path d="M6 9v9M10 9v9M14 9v9M18 9v9"/>',
    scales: '<path d="M12 3v17M7 20h10M5 7h14"/><path d="M5 7l-2.5 6.5a3 3 0 0 0 5 0L5 7z"/><path d="M19 7l-2.5 6.5a3 3 0 0 0 5 0L19 7z"/>',
    shield: '<path d="M12 2.5L4.5 5.5v6c0 5 3.4 8.5 7.5 10 4.1-1.5 7.5-5 7.5-10v-6L12 2.5z"/><path d="M9 12l2.2 2.2 4-4.2"/>',
    chart: '<path d="M3.5 20.5h17"/><path d="M5.5 16l4-4.5 3.5 2.5 5.5-7"/><path d="M15 7h3.5v3.5"/>',
    coins: '<ellipse cx="10" cy="7" rx="6" ry="2.6"/><path d="M4 7v5c0 1.4 2.7 2.6 6 2.6s6-1.2 6-2.6V7"/><path d="M4 12v5c0 1.4 2.7 2.6 6 2.6s6-1.2 6-2.6v-5"/>',
    wrench: '<path d="M14.7 6.3a4.5 4.5 0 0 0-5.4 6.1L4 17.7a1.8 1.8 0 0 0 2.5 2.5l5.3-5.3a4.5 4.5 0 0 0 6.1-5.4l-2.6 2.6-2.2-2.2 2.6-2.6z"/>',
    rocket: '<path d="M12 2.5c3.8 2.2 5.5 6.4 5.5 11.2l-3.5 2.3H10l-3.5-2.3C6.5 8.9 8.2 4.7 12 2.5z"/><circle cx="12" cy="10" r="1.8"/><path d="M6.5 13.5L3.5 16v3l3-1M17.5 13.5l3 2.5v3l-3-1M10 19.5l2 2 2-2"/>',
    bulb: '<path d="M9 18h6M10 21h4"/><path d="M8.5 14.5C7 13.3 6 11.5 6 9.5a6 6 0 1 1 12 0c0 2-1 3.8-2.5 5-.7.6-1 1.4-1 2.2h-5c0-.8-.3-1.6-1-2.2z"/>',
    music: '<path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    palette: '<path d="M12 3a9 9 0 1 0 0 18h1.5a2.2 2.2 0 0 0 1.6-3.7 2.2 2.2 0 0 1 1.6-3.7H18a3 3 0 0 0 3-3A7.6 7.6 0 0 0 12 3z"/><circle cx="7.5" cy="10.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="10.5" cy="7.5" r="1.1" fill="currentColor" stroke="none"/><circle cx="15" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
    brush: '<path d="M18.5 3.5l2 2-8.5 8.5-2-2 8.5-8.5z"/><path d="M10 12c-2.5 0-4.5 1.8-4.5 4.2 0 1.3-.8 2.3-2 2.8 1.4 1 3.6 1.5 5.4 1 2.2-.6 3.6-2.4 3.6-4.5 0-1.2-.5-2.3-1.3-3"/>',
    trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H4.5v2.5A3 3 0 0 0 7.5 11"/><path d="M16 6h3.5v2.5a3 3 0 0 1-3 3"/><path d="M12 13v5M8.5 20h7"/>',
    heart: '<path d="M12 20.2s-7.5-4.7-7.5-10A4.5 4.5 0 0 1 12 6.8a4.5 4.5 0 0 1 7.5 3.4c0 5.3-7.5 10-7.5 10z"/>',
    brain: '<path d="M9.5 4a3.5 3.5 0 0 0-3.3 4.6A3.5 3.5 0 0 0 6 15a3.5 3.5 0 0 0 6 2.5V4.5A3.5 3.5 0 0 0 9.5 4z"/><path d="M14.5 4a3.5 3.5 0 0 1 3.3 4.6A3.5 3.5 0 0 1 18 15a3.5 3.5 0 0 1-6 2.5V4.5A3.5 3.5 0 0 1 14.5 4z"/>',
    graduation: '<path d="M2 9.5L12 4.5l10 5-10 5-10-5z"/><path d="M6 11.8v4.7c0 1.6 2.7 3 6 3s6-1.4 6-3v-4.7"/><path d="M21 10v5.5"/>',
  };

  /** Các ký hiệu chữ bổ sung chỉ dùng làm họa tiết trang trí hoặc icon tùy chọn ở Giao diện Nhẹ. */
  const DECO_TEXT_SPECS = {
    pi: { t: 'π', size: 17 },
    sigma: { t: 'Σ', size: 16 },
    emc: { t: 'E=mc²', size: 8 },
    tile: { d: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/>', texts: [{ t: 'Fe', x: 12.5, y: 15.5, size: 8 }] },
    water: { t: 'H₂O', size: 9 },
    binary: { t: '0101', size: 8 },
  };

  /** Icon SVG của 3 phân hệ chính (Lý thuyết, Luyện tập, Tóm tắt & Công thức). */
  const SECTION_ICON_SVGS = {
    'ly-thuyet':
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/>' +
      '<path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/>' +
      '</svg>',
    'tu-luyen':
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<circle cx="12" cy="12" r="9"/>' +
      '<circle cx="12" cy="12" r="5"/>' +
      '<circle cx="12" cy="12" r="1.5" fill="currentColor"/>' +
      '</svg>',
    'tai-len':
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>' +
      '</svg>',
  };

  function hashIconSeed(seed) {
    if (typeof seed === 'number' && Number.isFinite(seed)) return Math.abs(Math.floor(seed));
    const str = String(seed ?? '');
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function inferDecoByName(subjectName, info) {
    const norm = String(info?.fullName || subjectName || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    if (/toan/.test(norm)) return DEFAULT_SUBJECT_DECOS['Toán'];
    if (/\bly\b|vat ly/.test(norm)) return DEFAULT_SUBJECT_DECOS['Lý'];
    if (/hoa/.test(norm)) return DEFAULT_SUBJECT_DECOS['Hóa'];
    if (/sinh/.test(norm)) return DEFAULT_SUBJECT_DECOS['Sinh'];
    if (/tin/.test(norm)) return DEFAULT_SUBJECT_DECOS['Tin'];
    if (/van/.test(norm)) return ['book', 'feather', 'scroll'];
    if (/anh|ngoai ngu/.test(norm)) return ['languages', 'speech', 'headphones'];
    if (/dia/.test(norm)) return ['globe', 'mountain', 'map_pin'];
    if (/su/.test(norm)) return ['hourglass', 'pillar', 'scroll'];
    if (/gdcd|kinh te|phap luat|gdktpl/.test(norm)) return ['scales', 'shield', 'chart'];
    if (/cong nghe|stem/.test(norm)) return ['wrench', 'gear', 'bulb'];
    return DEFAULT_DECO;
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

  function getSubjectItemIconSvg(subjectInfo, subjectName, seedOrIndex = 0) {
    const rawPool = [];
    if (subjectInfo?.visuals?.card_icon) rawPool.push(subjectInfo.visuals.card_icon);
    if (subjectInfo?.icon) rawPool.push(subjectInfo.icon);
    const decoList =
      (Array.isArray(subjectInfo?.visuals?.deco) && subjectInfo.visuals.deco.length && subjectInfo.visuals.deco) ||
      (Array.isArray(subjectInfo?.theme?.deco) && subjectInfo.theme.deco.length && subjectInfo.theme.deco) ||
      DEFAULT_SUBJECT_DECOS[subjectName] ||
      null;
    if (decoList) rawPool.push(...decoList);
    if (!rawPool.length) rawPool.push(...inferDecoByName(subjectName, subjectInfo));

    const pool = [];
    for (const key of rawPool) {
      const clean = String(key || '').trim();
      if (clean && ITEM_ICON_PATHS[clean] && !pool.includes(clean)) {
        pool.push(clean);
      }
    }
    const finalPool = pool.length ? pool : ['star', 'planet', 'orbit', 'comet'];
    const pickedKey = finalPool[hashIconSeed(seedOrIndex) % finalPool.length];
    const inner = ITEM_ICON_PATHS[pickedKey] || ITEM_ICON_PATHS.star;
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;
  }

  function getSubjectInnerMarkup(subjectName) {
    const key = SUBJECT_ICON_KEYS[subjectName];
    return (key && ITEM_ICON_PATHS[key]) || ITEM_ICON_PATHS.star;
  }

  function buildDecoCatalog() {
    const catalog = {};
    for (const [key, pathMarkup] of Object.entries(ITEM_ICON_PATHS)) {
      catalog[key] = { d: pathMarkup };
    }
    for (const [key, spec] of Object.entries(DECO_TEXT_SPECS)) {
      catalog[key] = spec.texts
        ? { ...spec, texts: spec.texts.map((t) => ({ ...t })) }
        : { ...spec };
    }
    return catalog;
  }

  global.KVStudyIconPaths = {
    STAR_PATH,
    DEFAULT_DECO,
    HOME_DECO,
    DEFAULT_SUBJECT_DECOS,
    SUBJECT_ICON_KEYS,
    ITEM_ICON_PATHS,
    DECO_TEXT_SPECS,
    SECTION_ICON_SVGS,
    hashIconSeed,
    normalizeDecoList,
    getSubjectItemIconSvg,
    getSubjectInnerMarkup,
    buildDecoCatalog,
  };
})(window);
