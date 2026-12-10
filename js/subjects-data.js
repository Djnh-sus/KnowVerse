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
        // Nền Đen Obsidian Lạnh kết hợp điểm nhấn Vàng Nắng -> khử hoàn toàn màu nâu bùn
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

  /**
   * Ánh xạ các cặp hex mặc định cũ (từ 06l, 06m và bảng preset cũ) sang mã preset mới tương ứng
   * để các môn trên DB đang giữ màu mặc định cũ tự nâng cấp tương phản mà vẫn bảo toàn 100% màu tùy chỉnh riêng.
   */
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

  /** Bộ đường nét SVG tối giản (24×24) dùng cho icon đại diện bài đăng theo từng môn ở cả 3D và Giao diện Nhẹ. */
  const ITEM_ICON_PATHS = {
    star: '<path d="M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1L12 21.5l-2.1-7.4L2.5 12l7.4-2.1z"/>',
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

  function getSubjectItemIconSvg(subjectName, seedOrIndex = 0) {
    const info = SUBJECTS[subjectName] || null;
    const rawPool = [];
    if (info?.visuals?.card_icon) rawPool.push(info.visuals.card_icon);
    if (info?.icon) rawPool.push(info.icon);
    const decoList =
      (Array.isArray(info?.visuals?.deco) && info.visuals.deco.length && info.visuals.deco) ||
      (Array.isArray(info?.theme?.deco) && info.theme.deco.length && info.theme.deco) ||
      DEFAULT_SUBJECT_DECOS[subjectName] ||
      null;
    if (decoList) rawPool.push(...decoList);

    if (!rawPool.length) {
      const norm = String(info?.fullName || subjectName || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      if (/toan/.test(norm)) rawPool.push(...DEFAULT_SUBJECT_DECOS['Toán']);
      else if (/\bly\b|vat ly/.test(norm)) rawPool.push(...DEFAULT_SUBJECT_DECOS['Lý']);
      else if (/hoa/.test(norm)) rawPool.push(...DEFAULT_SUBJECT_DECOS['Hóa']);
      else if (/sinh/.test(norm)) rawPool.push(...DEFAULT_SUBJECT_DECOS['Sinh']);
      else if (/tin/.test(norm)) rawPool.push(...DEFAULT_SUBJECT_DECOS['Tin']);
      else if (/van/.test(norm)) rawPool.push('book', 'feather', 'scroll');
      else if (/anh|ngoai ngu/.test(norm)) rawPool.push('languages', 'speech', 'headphones');
      else if (/dia/.test(norm)) rawPool.push('globe', 'mountain', 'map_pin');
      else if (/su/.test(norm)) rawPool.push('hourglass', 'pillar', 'scroll');
      else if (/gdcd|kinh te|phap luat|gdktpl/.test(norm)) rawPool.push('scales', 'shield', 'chart');
      else if (/cong nghe|stem/.test(norm)) rawPool.push('wrench', 'gear', 'bulb');
      else rawPool.push(...DEFAULT_DECO);
    }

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
      surface: { ...HOME_SURFACE },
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

      // Tự ánh xạ cặp hex mặc định cũ từ DB sang cặp màu tương phản mới (không ảnh hưởng màu tự chỉnh riêng)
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

  function isMuddyHue(hsl) {
    return Boolean(hsl && hsl.s >= 0.14 && hsl.h >= 20 && hsl.h <= 92);
  }

  /**
   * Tìm giá trị HSL lightness sao cho màu (h, s, L) đạt đúng độ sáng tương đối WCAG `targetY`
   * (có trần `maxL` để xanh dương/tím không bị chói quá mức).
   */
  function findHexAtLuminance(h, s, targetY, maxL) {
    let lo = 0.02;
    let hi = maxL;
    if (relativeLuminance(hslToHex(h, s, hi)) <= targetY) {
      return hslToHex(h, s, hi);
    }
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) * 0.5;
      if (relativeLuminance(hslToHex(h, s, mid)) < targetY) lo = mid;
      else hi = mid;
    }
    return hslToHex(h, s, (lo + hi) * 0.5);
  }

  /**
   * Giữ độ bão hòa jewel giàu sắc cho màu có sắc độ rõ, đồng thời bảo toàn tông xám/trung tính
   * khi người dùng cố ý chọn cặp màu ghi hoặc bạc.
   */
  function computeJewelSaturation(s, minS, maxS) {
    if (s < 0.14) return s;
    if (s < 0.35) return clampNum(s * 1.12, 0.14, 0.42);
    return clampNum(s * 0.90, minS, maxS);
  }

  /**
   * Tạo độ lệch hue tương đồng (14°–20°) cho đầu đậm khi 2 màu đầu vào trùng hue,
   * giúp mọi thẻ (kể cả dữ liệu cũ trong DB) đều có chiều sâu 2 tông rực sắc thay vì bệt đơn điệu.
   */
  function shiftAnalogousDarkHue(h) {
    if (h >= 130 && h <= 235) return (h + 16) % 360;
    if (h > 235 && h <= 300) return (h - 16 + 360) % 360;
    if (h > 300 && h <= 345) return (h + 14) % 360;
    if (h >= 68 && h < 130) return (h + 20) % 360;
    if (h >= 15 && h < 68) return (h - 16 + 360) % 360;
    return (h - 14 + 360) % 360;
  }

  /**
   * Tính bề mặt thẻ 2 màu jewel giàu độ tương phản suy trực tiếp từ đúng 2 màu đã chọn (kể cả tùy chỉnh):
   * - Không trộn xám gây bạc màu; giữ độ bão hòa thuần sắc (68%–82%) và hiệu chuẩn đúng relative luminance
   *   (bg1 ~0.072 -> tương phản chữ trắng ~8.6:1 AAA; bg2 ~0.014 -> dải chuyển sâu 5.1x trên thẻ).
   * - Vàng/hổ phách được ấm hóa nhẹ sang đồng/hổ phách cháy để triệt tiêu hoàn toàn sắc nâu bùn/rêu xỉn.
   * - Viền 1.5px 2 màu sáng bật rõ hơn nền + mép sáng trên mảnh (rimTop), không dùng hào quang mờ 0-offset.
   */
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

    // Quy tắc khử nâu bùn / rêu xỉn (Anti-Muddy-Brown) kiểm tra độc lập cả light & dark: hue [20°, 92°], S >= 0.14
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
        const c0 = hslToHex(bgSourceHsl.h, bgSat, 0.036);
        const c1 = hslToHex(bgSourceHsl.h, bgSat, 0.072);
        const c2 = hslToHex(bgSourceHsl.h, clampNum(bgSat + 0.04, 0.20, 0.54), 0.108);
        bg = [c0, c1, c2];
        bgHex = hslToHex(bgSourceHsl.h, bgSat, 0.048);
        baseRgb = hexToRgbStr(bgHex);
        midRgb = hexToRgbStr(hslToHex(bgSourceHsl.h, clampNum(bgSat + 0.06, 0.22, 0.56), 0.12));
      }
      soft = hslToHex(lightHsl.h, lightHsl.s < 0.06 ? 0.06 : clampNum(lightHsl.s * 0.34, 0.14, 0.40), 0.82);
    }

    const cardBg1 = surface.bg1;
    const cardBg2 = surface.bg2;
    const cardSpot = `rgba(${lightRgb}, ${isMuddyGuarded ? '0.07' : '0.14'})`;
    const cardBorder = `color-mix(in srgb, ${light} 58%, color-mix(in srgb, ${dark} 42%, rgba(255, 255, 255, 0.22)))`;

    const glow = `rgba(${lightRgb}, 0.34)`;
    const glowDark = `rgba(${darkRgb}, 0.34)`;
    const glow2d = `rgba(${lightRgb}, 0.28)`;
    const glow2dDark = `rgba(${darkRgb}, 0.36)`;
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
      surface,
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

  const DEFAULT_FULL_NAMES = {
    'Toán': 'Toán học',
    'Lý': 'Vật lý',
    'Hóa': 'Hóa học',
    'Sinh': 'Sinh học',
    'Tin': 'Tin học',
  };

  // 4 vòng quỹ đạo elip đồng tâm xen kẽ góc (tổng trần = 23 môn/khối):
  // Vòng 1 (5 môn) giữ nguyên 100% vị trí & tỉ lệ 1.00 của 5 môn gốc.
  const ORBIT_RINGS = [
    { capacity: 5, scale: 1.00, startDeg: 54 },
    { capacity: 5, scale: 1.54, startDeg: 90 },
    { capacity: 6, scale: 2.08, startDeg: 60 },
    { capacity: 7, scale: 2.62, startDeg: 80 },
  ];
  const MAX_SUBJECTS_PER_GRADE = ORBIT_RINGS.reduce((sum, r) => sum + r.capacity, 0);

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
    const visuals = cfg.visuals && typeof cfg.visuals === 'object' ? cfg.visuals : null;
    const rawIcon = visuals?.card_icon ?? cfg.icon ?? cfg.icon_key ?? null;
    const iconVal = typeof rawIcon === 'string' && rawIcon.trim() ? rawIcon.trim() : null;
    const rawFullName = cfg.fullName ?? cfg.full_name ?? null;
    const fullName = typeof rawFullName === 'string' && rawFullName.trim()
      ? rawFullName.trim()
      : (DEFAULT_FULL_NAMES[name] || name);
    const rawDeco = Array.isArray(visuals?.deco) && visuals.deco.length ? visuals.deco : cfg.deco;
    const rawSats = Array.isArray(visuals?.satellites) && visuals.satellites.length ? visuals.satellites : cfg.satellites;

    return {
      id: cfg.id != null ? String(cfg.id) : null,
      gradeId: cfg.gradeId ?? cfg.grade_id ?? 12,
      fullName,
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
      visuals,
      deco: normalizeDecoList(rawDeco, name),
      satellites: normalizeSatellites(rawSats),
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
      patch.visuals !== undefined ||
      patch.fullName !== undefined ||
      patch.full_name !== undefined ||
      patch.deco !== undefined ||
      patch.slug !== undefined
    );
  }

  // SUBJECTS khởi đầu rỗng và được nạp 100% từ Supabase DB qua study-data-adapter.js
  // (không tạo sẵn 5 môn cứng trong mã nguồn).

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

  function getSubjectDisplayName(subjectName) {
    const clean = String(subjectName || '').trim();
    const info = SUBJECTS[clean];
    return (info && typeof info.fullName === 'string' && info.fullName.trim()) || clean;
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

    const nextVisuals = patch.visuals !== undefined ? patch.visuals : cur.visuals;
    const nextFullName =
      patch.fullName !== undefined || patch.full_name !== undefined
        ? (String(patch.fullName ?? patch.full_name ?? '').trim() || cleanName)
        : cur.fullName;
    const updated = {
      ...cur,
      id: patch.id !== undefined ? (patch.id != null ? String(patch.id) : null) : cur.id,
      gradeId: patch.gradeId ?? patch.grade_id ?? cur.gradeId,
      fullName: nextFullName,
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
      visuals: nextVisuals,
      icon: patch.icon !== undefined
        ? (String(patch.icon ?? '').trim() || null)
        : patch.icon_key !== undefined
          ? (String(patch.icon_key ?? '').trim() || null)
          : (nextVisuals?.card_icon ? String(nextVisuals.card_icon).trim() : cur.icon),
      deco: Array.isArray(patch.deco) && patch.deco.length
        ? normalizeDecoList(patch.deco, cleanName)
        : (Array.isArray(nextVisuals?.deco) && nextVisuals.deco.length ? normalizeDecoList(nextVisuals.deco, cleanName) : cur.deco),
      satellites: Array.isArray(patch.satellites) && patch.satellites.length
        ? normalizeSatellites(patch.satellites)
        : (Array.isArray(nextVisuals?.satellites) && nextVisuals.satellites.length ? normalizeSatellites(nextVisuals.satellites) : cur.satellites),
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
   * Dựng đồ thị quỹ đạo elip nhiều vòng đồng tâm xen kẽ góc cho N môn học quanh hố đen:
   * - Vòng 1 (trong cùng): tối đa 5 môn (scale 1.00, giữ nguyên 100% vị trí 5 môn gốc).
   * - Thêm môn nữa tự tràn ra Vòng 2 (5 môn), Vòng 3 (6 môn), Vòng 4 (7 môn) với góc lệch xen kẽ (trần 23 môn).
   */
  function buildGraphFromSubjects() {
    const nodes = [];
    const edges = [];
    const regions = {};

    const entries = Object.entries(SUBJECTS).slice(0, MAX_SUBJECTS_PER_GRADE);
    let cursor = 0;

    for (let ringIdx = 0; ringIdx < ORBIT_RINGS.length && cursor < entries.length; ringIdx += 1) {
      const ring = ORBIT_RINGS[ringIdx];
      const slice = entries.slice(cursor, cursor + ring.capacity);
      cursor += slice.length;
      const countInRing = slice.length;
      const orbitScale = ring.scale;
      const orbitRx = 1.06 * orbitScale;
      const orbitRy = 0.88 * orbitScale;
      const startAngle =
        ringIdx === 0 && countInRing !== 5
          ? -Math.PI / 2
          : (ring.startDeg * Math.PI) / 180;

      slice.forEach(([name, info], posInRing) => {
        const angle = startAngle + (posInRing / Math.max(1, countInRing)) * Math.PI * 2;
        const cx = Math.cos(angle) * orbitRx;
        const cy = Math.sin(angle) * orbitRy;
        const center = [cx, cy, 0];

        regions[name] = {
          center,
          orbitAngle: angle,
          orbitScale,
          ringIndex: ringIdx,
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
          title: info.fullName || name,
          shortTitle: name,
          region: name,
          degree: 1,
          isPrimaryStar: true,
          ideas: [],
        });
      });
    }

    return { nodes, edges, regions };
  }

  global.StudyData = {
    GRADES,
    ORBIT_RINGS: ORBIT_RINGS.map((r) => Object.freeze({ ...r })),
    MAX_SUBJECTS_PER_GRADE,
    COLOR_PALETTE: COLOR_PALETTE.map((p) => Object.freeze(clonePreset(p))),
    SUBJECTS,
    SUBJECT_SECTIONS,
    CONTENT_SOURCES,
    parseHexColor,
    parseColorPair,
    computeCardSurface,
    resolveSubjectTheme,
    getColorPalette,
    getHomeTheme,
    getSubjectDisplayName,
    getSubjectTheme,
    getSubjectItemIconSvg,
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
