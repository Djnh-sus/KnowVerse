/**
 * js/subjects-data.js
 * Cấu hình dữ liệu Khối lớp, Môn học, Công thức vệ tinh bay quanh,
 * dữ liệu danh sách cho 3 phân hệ (Lý thuyết, Tự luyện, Tóm tắt & Công thức),
 * và bộ Hook/API quản lý Thêm / Sửa / Xóa môn học động (đồng bộ tức thì cho 3D & Giao diện Nhẹ).
 */
(function (global) {
  'use strict';

  const GRADES = [
    { grade: 10, label: 'Khối 10', status: 'Sắp mở', active: false },
    { grade: 11, label: 'Khối 11', status: 'Sắp mở', active: false },
    { grade: 12, label: 'Khối 12', status: 'Đang mở', active: true },
  ];

  const FALLBACK_PALETTE = [
    { accent: '#7dd3fc', glow: 'rgba(125, 211, 252, 0.34)' },
    { accent: '#c084fc', glow: 'rgba(192, 132, 252, 0.34)' },
    { accent: '#fbbf24', glow: 'rgba(251, 191, 36, 0.34)' },
    { accent: '#34d399', glow: 'rgba(52, 211, 153, 0.34)' },
    { accent: '#f472b6', glow: 'rgba(244, 114, 182, 0.34)' },
    { accent: '#fb923c', glow: 'rgba(251, 146, 60, 0.34)' },
    { accent: '#a3e635', glow: 'rgba(163, 230, 53, 0.34)' },
    { accent: '#38bdf8', glow: 'rgba(56, 189, 248, 0.34)' },
  ];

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

  // Giữ nguyên tham chiếu object SUBJECTS để mọi module destructure từ đầu luôn đọc đúng dữ liệu mới nhất
  const SUBJECTS = {
    'Toán': {
      count: 8,
      accent: '#7dd3fc',
      glow: 'rgba(125, 211, 252, 0.34)',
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
      lessons: [],
      quizzes: [],
      summaries: [],
    },
    'Lý': {
      count: 8,
      accent: '#c084fc',
      glow: 'rgba(192, 132, 252, 0.34)',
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
      lessons: [],
      quizzes: [],
      summaries: [],
    },
    'Hóa': {
      count: 8,
      accent: '#fbbf24',
      glow: 'rgba(251, 191, 36, 0.34)',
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
      lessons: [],
      quizzes: [],
      summaries: [],
    },
    'Sinh': {
      count: 9,
      accent: '#34d399',
      glow: 'rgba(52, 211, 153, 0.34)',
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
      lessons: [],
      quizzes: [],
      summaries: [],
    },
    'Tin': {
      count: 6,
      accent: '#f472b6',
      glow: 'rgba(244, 114, 182, 0.34)',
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
      lessons: [],
      quizzes: [],
      summaries: [],
    },
  };

  /**
   * 3 Hành tinh mục tiêu & Bảng rút gọn (khi vừa bấm vào môn chỉ hiện Tiêu đề + Mô tả).
   * Khi bấm vào bảng bất kỳ sẽ phóng to thành Modal List ở giữa màn hình.
   */
  const SUBJECT_SECTIONS = [
    {
      key: 'ly-thuyet',
      title: 'Lý thuyết',
      desc: 'Bài học theo chương trình, mọi người cùng đóng góp.',
      uploadLabel: '+ Đóng góp bài học',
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
      uploadLabel: '+ Thêm bộ đề Quiz',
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
      uploadLabel: '+ Tải lên file HTML',
      angleDeg: 90,
      iconLabel: 'Công thức',
      iconSvg: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
      </svg>`,
    },
  ];

  // ---------- Tiện ích chuẩn hóa & Hook sự kiện Thêm / Sửa / Xóa môn ----------
  const subjectListeners = new Set();

  function hexToGlow(hex, alpha = 0.34) {
    let h = String(hex || '').trim().replace(/^#/, '');
    if (h.length === 3) h = h.split('').map((c) => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) return `rgba(125, 211, 252, ${alpha})`;
    const n = parseInt(h, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  function normalizeSearchText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .trim();
  }

  function normalizeSubjectConfig(config = {}, indexHint = 0) {
    const pal = FALLBACK_PALETTE[indexHint % FALLBACK_PALETTE.length];
    const accent = (typeof config.accent === 'string' && config.accent.trim()) ? config.accent.trim() : pal.accent;
    const glow = (typeof config.glow === 'string' && config.glow.trim()) ? config.glow.trim() : hexToGlow(accent);
    const rawSats = Array.isArray(config.satellites) && config.satellites.length
      ? config.satellites
      : DEFAULT_SATELLITES;

    return {
      count: Math.max(1, Number(config.count) || 6),
      accent,
      glow,
      satellites: rawSats.map((s) => (
        typeof s === 'string' ? { text: s, kind: 'symbol' } : { text: String(s?.text || '✦'), kind: s?.kind || 'symbol' }
      )),
      lessons: Array.isArray(config.lessons) ? [...config.lessons] : [],
      quizzes: Array.isArray(config.quizzes) ? [...config.quizzes] : [],
      summaries: Array.isArray(config.summaries) ? [...config.summaries] : [],
    };
  }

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

  /**
   * Hook thêm môn học mới (hoặc ghi đè nếu truyền overwrite: true).
   * Tự động cập nhật quỹ đạo 3D, bảng Tìm môn góc trái và Giao diện Nhẹ.
   */
  function addSubject(name, config = {}, options = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return false;
    if (SUBJECTS[cleanName] && !options.overwrite) return false;
    const idx = Object.keys(SUBJECTS).length;
    SUBJECTS[cleanName] = normalizeSubjectConfig(config, idx);
    emitSubjectsChange({ type: 'add', name: cleanName });
    return true;
  }

  /**
   * Hook cập nhật thông tin một môn học hiện có (màu sắc, công thức vệ tinh, bài học...).
   */
  function updateSubject(name, patch = {}) {
    const cleanName = String(name || '').trim();
    const cur = SUBJECTS[cleanName];
    if (!cur) return false;
    const nextAccent = (typeof patch.accent === 'string' && patch.accent.trim()) ? patch.accent.trim() : cur.accent;
    const nextGlow = (typeof patch.glow === 'string' && patch.glow.trim())
      ? patch.glow.trim()
      : (patch.accent ? hexToGlow(nextAccent) : cur.glow);
    SUBJECTS[cleanName] = {
      ...cur,
      ...patch,
      accent: nextAccent,
      glow: nextGlow,
      satellites: Array.isArray(patch.satellites) && patch.satellites.length
        ? patch.satellites.map((s) => (typeof s === 'string' ? { text: s, kind: 'symbol' } : s))
        : cur.satellites,
    };
    emitSubjectsChange({ type: 'update', name: cleanName });
    return true;
  }

  /**
   * Hook xóa một môn học khỏi hệ thống.
   * Nếu người dùng đang mở đúng môn đó ở 3D, camera sẽ tự động thu mượt về toàn cảnh.
   */
  function removeSubject(name) {
    const cleanName = String(name || '').trim();
    if (!Object.prototype.hasOwnProperty.call(SUBJECTS, cleanName)) return false;
    delete SUBJECTS[cleanName];
    emitSubjectsChange({ type: 'remove', name: cleanName });
    return true;
  }

  /**
   * Hook thay thế toàn bộ danh sách môn học (ví dụ khi tải danh sách môn từ Supabase về).
   */
  function setSubjects(nextSubjectsMap = {}) {
    if (!nextSubjectsMap || typeof nextSubjectsMap !== 'object') return false;
    for (const k of Object.keys(SUBJECTS)) {
      delete SUBJECTS[k];
    }
    Object.entries(nextSubjectsMap).forEach(([rawName, cfg], idx) => {
      const cleanName = String(rawName || '').trim();
      if (!cleanName) return;
      SUBJECTS[cleanName] = normalizeSubjectConfig(cfg || {}, idx);
    });
    emitSubjectsChange({ type: 'reset', name: null });
    return true;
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

  function getSectionItems(subjectName, sectionKey) {
    const info = SUBJECTS[subjectName];
    if (!info) return [];
    if (sectionKey === 'ly-thuyet') {
      return (info.lessons || []).map((name, i) => ({
        index: i + 1,
        title: typeof name === 'string' ? `Bài ${i + 1}: ${name}` : (name?.title || `Bài ${i + 1}`),
        meta: (typeof name === 'object' && name?.meta) || `Môn ${subjectName} · Lý thuyết`,
        tag: (typeof name === 'object' && name?.tag) || 'Bài học',
        action: 'Đọc bài ↗',
      }));
    }
    if (sectionKey === 'tu-luyen') {
      return (info.quizzes || []).map((q, i) => ({
        index: i + 1,
        title: q.title,
        meta: q.meta,
        tag: q.tag,
        action: 'Làm bài →',
      }));
    }
    return (info.summaries || []).map((s, i) => ({
      index: i + 1,
      title: s.title,
      meta: s.meta,
      tag: s.tag,
      action: 'Mở xem ↗',
    }));
  }

  /**
   * Dựng đồ thị quỹ đạo elip chuẩn bất biến cho N môn học quanh hố đen:
   * - Giữ đúng bố cục elip ngang cân đối của màn hình full (Rx = 1.14, Ry = 0.84).
   * - Chia đều góc 2π / N cho mọi số lượng môn; tự nới nhẹ bán kính khi N > 6 để không đè nhau.
   */
  function buildGraphFromSubjects() {
    const nodes = [];
    const edges = [];
    const regions = {};

    const entries = Object.entries(SUBJECTS);
    const total = entries.length;
    // Giữ tỉ lệ elip chuẩn full-screen (Sinh ở đỉnh -90° khi có 5 môn theo thứ tự Toán, Lý, Hóa, Sinh, Tin)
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
        glow: info.glow,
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
    SUBJECTS,
    SUBJECT_SECTIONS,
    getSubjectNames,
    getSubjects,
    addSubject,
    updateSubject,
    removeSubject,
    setSubjects,
    onSubjectsChange,
    normalizeSearchText,
    getSectionItems,
    buildGraphFromSubjects,
  };
})(window);
