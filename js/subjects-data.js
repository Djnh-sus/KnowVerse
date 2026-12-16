/**
 * js/subjects-data.js
 * Facade điều phối nguồn chân lý duy nhất (window.StudyData) kết nối 3 module nền:
 *  - window.KVStudyIconPaths       (js/study-data/icon-paths.js)
 *  - window.KVStudyColorEngine     (js/study-data/color-engine.js)
 *  - window.KVStudyClassAssignments (js/study-data/class-assignments.js)
 * Bảo toàn 100% API `window.StudyData` và giữ nguyên tham chiếu `StudyData.SUBJECTS` (mutate in-place).
 */
(function (global) {
  'use strict';

  const iconPaths = global.KVStudyIconPaths;
  const colorEngine = global.KVStudyColorEngine;
  const assignments = global.KVStudyClassAssignments;

  const GRADES = [
    { grade: 10, label: 'Khối 10', status: 'Sắp mở', active: false },
    { grade: 11, label: 'Khối 11', status: 'Sắp mở', active: false },
    { grade: 12, label: 'Khối 12', status: 'Đang mở', active: true },
  ];

  const DEFAULT_SATELLITES = [
    { text: '★ Lý thuyết', kind: 'symbol' },
    { text: '✦ Công thức', kind: 'formula' },
    { text: '⚡ Luyện tập', kind: 'symbol' },
    { text: '✦', kind: 'icon' },
    { text: 'Chuyên đề', kind: 'symbol' },
    { text: 'Ôn tập', kind: 'symbol' },
    { text: 'Đề luyện', kind: 'symbol' },
    { text: 'Tóm tắt', kind: 'symbol' },
  ];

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

  const sectionIcons = iconPaths?.SECTION_ICON_SVGS || {};
  const SUBJECT_SECTIONS = [
    {
      key: 'ly-thuyet',
      title: 'Lý thuyết',
      desc: 'Bài học theo chương trình, mọi người cùng đóng góp.',
      teacherDesc: 'Bài giảng của lớp.',
      uploadLabel: '+ Đóng góp bài học',
      teacherUploadLabel: '+ Giao bài học',
      angleDeg: -145,
      iconLabel: 'Lý thuyết',
      iconSvg: sectionIcons['ly-thuyet'] || '',
    },
    {
      key: 'tu-luyen',
      title: 'Luyện tập',
      desc: 'Làm theo bộ đề hoặc câu hỏi ngẫu nhiên.',
      teacherDesc: 'Bài tập và đề luyện của lớp.',
      uploadLabel: '+ Thêm bộ đề',
      teacherUploadLabel: '+ Giao bài tập',
      angleDeg: -35,
      iconLabel: 'Luyện tập',
      iconSvg: sectionIcons['tu-luyen'] || '',
    },
    {
      key: 'tai-len',
      title: 'Tóm tắt và công thức',
      desc: 'Tóm tắt, công thức do mọi người tải lên.',
      teacherDesc: 'Tóm tắt và công thức của lớp.',
      uploadLabel: '+ Thêm tóm tắt',
      teacherUploadLabel: '+ Thêm tài liệu lớp',
      angleDeg: 90,
      iconLabel: 'Công thức',
      iconSvg: sectionIcons['tai-len'] || '',
    },
  ];

  const CONTENT_SOURCES = [
    { key: 'community', label: 'Chung' },
    { key: 'teacher', label: 'Lớp học' },
  ];

  // Giữ nguyên tham chiếu object SUBJECTS để mọi module 3D/2D destructure từ đầu luôn đọc đúng dữ liệu mới nhất
  const SUBJECTS = {};
  const subjectListeners = new Set();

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

  function normalizeSatellites(rawSats) {
    const source = Array.isArray(rawSats) && rawSats.length ? rawSats : DEFAULT_SATELLITES;
    return source.map((s) => (
      typeof s === 'string'
        ? { text: s, kind: 'symbol' }
        : { text: String(s?.text || '✦'), kind: s?.kind || 'symbol' }
    ));
  }

  function pickNextColorPair(excludeKeys = [], indexHint = null) {
    return colorEngine.pickNextColorPair(excludeKeys, indexHint, SUBJECTS);
  }

  function parseColorPair(input, opts = {}) {
    return colorEngine.parseColorPair(input, { subjects: SUBJECTS, ...opts });
  }

  function resolveSubjectTheme(colorInput, opts = {}) {
    return colorEngine.resolveSubjectTheme(colorInput, { subjects: SUBJECTS, ...opts });
  }

  function getSubjectItemIconSvg(subjectName, seedOrIndex = 0) {
    return iconPaths.getSubjectItemIconSvg(SUBJECTS[subjectName] || null, subjectName, seedOrIndex);
  }

  function normalizeSubjectConfig(name, config = {}, indexHint = 0, usedKeys = []) {
    const cfg = config && typeof config === 'object' ? config : {};
    const theme = resolveSubjectTheme(cfg, { usedKeys, indexHint });
    const rawGlow = typeof cfg.glow === 'string' && cfg.glow.trim() && !colorEngine.hasExplicitColorInput(cfg)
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
      deco: iconPaths.normalizeDecoList(rawDeco, name),
      satellites: normalizeSatellites(rawSats),
      lessons: Array.isArray(cfg.lessons) ? [...cfg.lessons] : [],
      quizzes: Array.isArray(cfg.quizzes) ? [...cfg.quizzes] : [],
      summaries: Array.isArray(cfg.summaries) ? [...cfg.summaries] : [],
    };
  }

  function hasSatellitesOrOrderPatch(patch) {
    return Boolean(patch && typeof patch === 'object' && (patch.satellites !== undefined || patch.sort !== undefined));
  }

  function hasContentPatch(patch) {
    return Boolean(
      patch && typeof patch === 'object' &&
      (patch.lessons !== undefined || patch.quizzes !== undefined || patch.summaries !== undefined)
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

  function addSubject(name, config = {}, options = {}) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    if (SUBJECTS[cleanName] && !options.overwrite) return null;
    const normalized = normalizeSubjectConfig(cleanName, config, Object.keys(SUBJECTS).length);
    SUBJECTS[cleanName] = normalized;
    emitSubjectsChange({ type: 'add', name: cleanName, subject: normalized, colorChanged: true, structureChanged: true });
    return normalized;
  }

  function updateSubject(name, patch = {}) {
    const cleanName = String(name || '').trim();
    const cur = SUBJECTS[cleanName];
    if (!cur || !patch || typeof patch !== 'object') return null;

    const colorChanged = colorEngine.hasExplicitColorInput(patch);
    const structureChanged = hasStructuralPatch(patch);
    const satellitesChanged = hasSatellitesOrOrderPatch(patch);
    const contentChanged = hasContentPatch(patch);

    let nextTheme = cur.theme;
    if (colorChanged) {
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
        ? iconPaths.normalizeDecoList(patch.deco, cleanName)
        : (Array.isArray(nextVisuals?.deco) && nextVisuals.deco.length ? iconPaths.normalizeDecoList(nextVisuals.deco, cleanName) : cur.deco),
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

  function removeSubject(name) {
    const cleanName = String(name || '').trim();
    if (!Object.prototype.hasOwnProperty.call(SUBJECTS, cleanName)) return false;
    delete SUBJECTS[cleanName];
    emitSubjectsChange({ type: 'remove', name: cleanName, colorChanged: true, structureChanged: true });
    return true;
  }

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

    emitSubjectsChange({ type: 'reset', name: null, colorChanged: true, structureChanged: true });
    return SUBJECTS;
  }

  function onSubjectsChange(listener) {
    if (typeof listener !== 'function') return () => {};
    subjectListeners.add(listener);
    return () => {
      subjectListeners.delete(listener);
    };
  }

  function getSectionItems(subjectName, sectionKey, options = {}) {
    return assignments.resolveSectionItems(SUBJECTS, subjectName, sectionKey, options);
  }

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
        const center = [Math.cos(angle) * orbitRx, Math.sin(angle) * orbitRy, 0];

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
    COLOR_PALETTE: colorEngine.getFrozenColorPalette(),
    SUBJECTS,
    SUBJECT_SECTIONS,
    CONTENT_SOURCES,
    parseHexColor: colorEngine.parseHexColor,
    parseColorPair,
    computeCardSurface: colorEngine.computeCardSurface,
    resolveSubjectTheme,
    getColorPalette: colorEngine.getColorPalette,
    getHomeTheme: colorEngine.getHomeTheme,
    getSubjectDisplayName,
    getSubjectTheme,
    getSubjectItemIconSvg,
    pickNextColorPair,
    hexToGlow: colorEngine.hexToGlow,
    getContrastRatio: colorEngine.getContrastRatio,
    getSubjectNames,
    getSubjects,
    addSubject,
    updateSubject,
    removeSubject,
    setSubjects,
    onSubjectsChange,
    normalizeSearchText,
    getSectionItems,
    hasAssignedTeacher: assignments.hasAssignedTeacher,
    getClassSubjectAssignment: assignments.getClassSubjectAssignment,
    getClassSubjectAssignments: assignments.getClassSubjectAssignments,
    assignClassSubjectTeacher: assignments.assignClassSubjectTeacher,
    unassignClassSubjectTeacher: assignments.unassignClassSubjectTeacher,
    setClassSubjectAssignments: assignments.setClassSubjectAssignments,
    setClassHomeroomTeachers: assignments.setClassHomeroomTeachers,
    getClassHomeroomTeacher: assignments.getClassHomeroomTeacher,
    canManageTeacherContent: assignments.canManageTeacherContent,
    setTeacherSectionItems: assignments.setTeacherSectionItems,
    onClassAssignmentsChange: assignments.onClassAssignmentsChange,
    buildGraphFromSubjects,
  };
})(window);
