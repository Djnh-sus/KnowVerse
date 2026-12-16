// src/features/shared/subject-grade-picker.js — Cặp chọn "Môn học" + "Khối" nằm ngang kế bên nhau.
import { h } from '../../ui/dom.js';
import { createCustomSelect } from '../../ui/controls/custom-select.js';

/**
 * Cặp chọn "Môn học" + "Khối" nằm ngang kế bên nhau (thay cho 1 dropdown gộp dài "Khối 10 · Toán"...).
 */
export function createSubjectGradePicker({
  subjects = [],
  value = '',
  resolveSwatch = null,
  includeAllGradesOption = false,
  allGradesLabel = 'Cả 3 khối',
  fullWidth = false,
  ariaLabelSubject = 'Chọn môn học',
  ariaLabelGrade = 'Chọn khối lớp',
  onChange = null,
} = {}) {
  let rawSubjects = Array.isArray(subjects) ? [...subjects] : [];
  let groups = [];
  let activeGroupKey = '';
  let activeGrade = '';

  function buildGroups(rows) {
    const map = new Map();
    for (const s of rows || []) {
      if (!s || !s.id) continue;
      const isCustom = Boolean(s.school_id);
      const baseSlug = String(s.slug || s.name || s.id).trim().toLowerCase();
      const key = `${isCustom ? `custom:${s.school_id}` : 'sys'}:${baseSlug}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          slug: baseSlug,
          name: s.name || 'Môn học',
          fullName: String(s.full_name || s.fullName || '').trim() || s.name || 'Môn học',
          isCustom,
          sample: s,
          byGrade: new Map(),
          rows: [],
        });
      }
      const g = map.get(key);
      g.rows.push(s);
      g.byGrade.set(String(s.grade_id), s);
    }
    return Array.from(map.values());
  }

  function resolveInitialState(targetId) {
    groups = buildGroups(rawSubjects);
    if (!groups.length) {
      activeGroupKey = '';
      activeGrade = '';
      return;
    }
    const foundRow = targetId ? rawSubjects.find((s) => String(s.id) === String(targetId)) : null;
    if (foundRow) {
      const g = groups.find((grp) => grp.rows.some((r) => String(r.id) === String(foundRow.id))) || groups[0];
      activeGroupKey = g.key;
      activeGrade = String(foundRow.grade_id);
      return;
    }
    const g0 = groups[0];
    activeGroupKey = g0.key;
    if (includeAllGradesOption && targetId === 'all') {
      activeGrade = 'all';
    } else {
      const sortedGrades = Array.from(g0.byGrade.keys()).sort((a, b) => Number(a) - Number(b));
      activeGrade = sortedGrades[0] || '';
    }
  }

  resolveInitialState(value);

  function buildSubjectOptions() {
    return groups.map((g) => ({
      value: g.key,
      label: g.fullName,
      swatch: typeof resolveSwatch === 'function' ? resolveSwatch(g.sample) : null,
    }));
  }

  function buildGradeOptionsForGroup(grp) {
    if (!grp) return [];
    const sorted = Array.from(grp.byGrade.keys()).sort((a, b) => Number(a) - Number(b));
    const opts = sorted.map((gr) => ({ value: String(gr), label: `Khối ${gr}` }));
    if (includeAllGradesOption && sorted.length > 1) {
      opts.unshift({ value: 'all', label: allGradesLabel });
    }
    return opts;
  }

  const subSelect = createCustomSelect({
    options: buildSubjectOptions(),
    value: activeGroupKey,
    placeholder: 'Chọn môn...',
    searchable: true,
    searchPlaceholder: 'Tìm môn học...',
    ariaLabel: ariaLabelSubject,
    className: 'kv-sgp-subject',
    onChange: (nextGroupKey) => {
      activeGroupKey = nextGroupKey;
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      const gradeOpts = buildGradeOptionsForGroup(grp);
      if (!gradeOpts.some((o) => o.value === activeGrade)) {
        activeGrade = gradeOpts[0]?.value || '';
      }
      gradeSelect.setOptions(gradeOpts, activeGrade);
      gradeSelect.setDisabled(gradeOpts.length <= 1 && !includeAllGradesOption);
      emitChange();
    },
  });

  const initialGroup = groups.find((g) => g.key === activeGroupKey) || null;
  const initialGradeOpts = buildGradeOptionsForGroup(initialGroup);

  const gradeSelect = createCustomSelect({
    options: initialGradeOpts,
    value: activeGrade,
    placeholder: 'Khối...',
    searchable: false,
    ariaLabel: ariaLabelGrade,
    className: 'kv-sgp-grade',
    disabled: initialGradeOpts.length <= 1 && !includeAllGradesOption,
    onChange: (nextGrade) => {
      activeGrade = nextGrade;
      emitChange();
    },
  });

  function getCurrentRow() {
    const grp = groups.find((g) => g.key === activeGroupKey) || null;
    if (!grp) return null;
    if (activeGrade === 'all') return grp.sample || grp.rows[0] || null;
    return grp.byGrade.get(String(activeGrade)) || grp.rows[0] || null;
  }

  function emitChange() {
    const grp = groups.find((g) => g.key === activeGroupKey) || null;
    const row = getCurrentRow();
    const outVal = activeGrade === 'all' ? `all:${grp?.slug || ''}` : row?.id || '';
    onChange?.(outVal, row, {
      grade: activeGrade === 'all' ? 'all' : Number(activeGrade) || null,
      group: grp,
    });
  }

  const root = h(
    'div',
    { className: `kv-subject-grade-picker${fullWidth ? ' is-full' : ''}` },
    subSelect.element,
    gradeSelect.element
  );

  return {
    element: root,
    get value() {
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      if (activeGrade === 'all') return `all:${grp?.slug || ''}`;
      return getCurrentRow()?.id || '';
    },
    set value(nextId) {
      resolveInitialState(nextId);
      subSelect.setOptions(buildSubjectOptions(), activeGroupKey);
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      const gradeOpts = buildGradeOptionsForGroup(grp);
      gradeSelect.setOptions(gradeOpts, activeGrade);
      gradeSelect.setDisabled(gradeOpts.length <= 1 && !includeAllGradesOption);
    },
    getSubjectRow: getCurrentRow,
    getGrade() {
      return activeGrade === 'all' ? 'all' : Number(activeGrade) || null;
    },
    getSubjectGroup() {
      return groups.find((g) => g.key === activeGroupKey) || null;
    },
    setSubjects(nextSubjects, nextValue = undefined) {
      rawSubjects = Array.isArray(nextSubjects) ? [...nextSubjects] : [];
      resolveInitialState(nextValue !== undefined ? nextValue : getCurrentRow()?.id);
      subSelect.setOptions(buildSubjectOptions(), activeGroupKey);
      const grp = groups.find((g) => g.key === activeGroupKey) || null;
      const gradeOpts = buildGradeOptionsForGroup(grp);
      gradeSelect.setOptions(gradeOpts, activeGrade);
      gradeSelect.setDisabled(gradeOpts.length <= 1 && !includeAllGradesOption);
    },
    destroy() {
      subSelect.destroy();
      gradeSelect.destroy();
    },
  };
}
