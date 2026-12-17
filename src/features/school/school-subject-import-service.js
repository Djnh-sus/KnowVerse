// src/features/school/school-subject-import-service.js — Dịch vụ phát hiện và nhập môn học từ hệ thống vào trường.
import { isMissingSchemaError } from '../../app/capabilities.js';
import { getSubjectFullName } from '../admin/subject-style-picker.js';
import { slugifyVi } from '../../ui/dom.js';

function normalizeSubjectSlug(row) {
  return String(row?.slug || slugifyVi(row?.name || '')).trim().toLowerCase();
}

/**
 * Tải danh sách môn học hệ thống đang hiển thị (school_id IS NULL, không ẩn).
 */
export async function fetchActiveSystemSubjects(sb) {
  let res = await sb
    .from('subjects')
    .select('id, grade_id, name, full_name, slug, sort, is_hidden, color_light, color_dark, visuals')
    .is('school_id', null)
    .eq('is_hidden', false)
    .order('sort', { ascending: true })
    .order('grade_id', { ascending: true });

  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, sort, is_hidden')
      .is('school_id', null)
      .eq('is_hidden', false)
      .order('sort', { ascending: true })
      .order('grade_id', { ascending: true });
  }
  if (res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

/**
 * Đối chiếu môn hệ thống với toàn bộ môn hiện có của trường (bao gồm cả môn đang ẩn) theo (grade_id, slug).
 */
export function buildSystemSubjectImportCatalog(systemRows, schoolRows) {
  const existingKeys = new Set();
  for (const r of Array.isArray(schoolRows) ? schoolRows : []) {
    const slug = normalizeSubjectSlug(r);
    const grade = Number(r?.grade_id);
    if (slug && Number.isFinite(grade)) {
      existingKeys.add(`${grade}:${slug}`);
    }
  }

  const bySlug = new Map();
  for (const sys of Array.isArray(systemRows) ? systemRows : []) {
    const slug = normalizeSubjectSlug(sys);
    const grade = Number(sys?.grade_id);
    if (!slug || !Number.isFinite(grade)) continue;

    if (!bySlug.has(slug)) {
      bySlug.set(slug, {
        slug,
        name: String(sys.name || '').trim(),
        fullName: getSubjectFullName(sys),
        sample: sys,
        sort: Number(sys.sort ?? 0),
        allRows: [],
        missingRows: [],
        existingGrades: [],
      });
    }
    const g = bySlug.get(slug);
    g.allRows.push(sys);
    if (existingKeys.has(`${grade}:${slug}`)) {
      if (!g.existingGrades.includes(grade)) g.existingGrades.push(grade);
    } else {
      g.missingRows.push(sys);
    }
  }

  const groups = Array.from(bySlug.values())
    .map((g) => {
      const allGrades = Array.from(new Set(g.allRows.map((r) => Number(r.grade_id)))).sort((a, b) => a - b);
      const missingGrades = Array.from(new Set(g.missingRows.map((r) => Number(r.grade_id)))).sort((a, b) => a - b);
      const existingGrades = [...g.existingGrades].sort((a, b) => a - b);
      return {
        ...g,
        allGrades,
        missingGrades,
        existingGrades,
        alreadyExists: missingGrades.length === 0,
        isPartialMissing: missingGrades.length > 0 && existingGrades.length > 0,
      };
    })
    .sort((a, b) => a.sort - b.sort || a.fullName.localeCompare(b.fullName, 'vi'));

  const missingGroups = groups.filter((g) => !g.alreadyExists);
  return { groups, missingGroups };
}

/**
 * Lọc danh sách nhóm môn hệ thống mới chưa bị người quản lý bỏ qua trên máy này.
 */
export function filterUndismissedSystemSubjects(catalog, dismissedRowIds) {
  const dismissed = dismissedRowIds instanceof Set ? dismissedRowIds : new Set();
  const visibleGroups = [];
  const visibleRowIds = [];

  for (const g of catalog?.missingGroups || []) {
    const freshRows = g.missingRows.filter((r) => !dismissed.has(String(r.id)));
    if (!freshRows.length) continue;
    const freshGrades = Array.from(new Set(freshRows.map((r) => Number(r.grade_id)))).sort((a, b) => a - b);
    visibleGroups.push({
      ...g,
      missingRows: freshRows,
      missingGrades: freshGrades,
    });
    freshRows.forEach((r) => visibleRowIds.push(String(r.id)));
  }

  return { visibleGroups, visibleRowIds };
}

/**
 * Nhập danh sách nhóm môn hệ thống đã chọn vào trường bằng RPC `school_create_subject`.
 */
export async function importSystemSubjectGroupsToSchool({ sb, schoolId, selectedGroups }) {
  const list = Array.isArray(selectedGroups) ? selectedGroups.filter((g) => g?.missingGrades?.length > 0) : [];
  if (!list.length) return { insertedSubjects: 0, insertedGradeRows: 0, limitSkipped: 0 };

  let insertedSubjects = 0;
  let insertedGradeRows = 0;
  let limitSkipped = 0;

  for (const g of list) {
    const { data, error } = await sb.rpc('school_create_subject', {
      p_school: schoolId,
      p_name: g.name,
      p_slug: g.slug,
      p_grades: g.missingGrades,
      p_color_light: g.sample?.color_light || null,
      p_color_dark: g.sample?.color_dark || null,
      p_full_name: g.fullName || null,
      p_visuals: g.sample?.visuals || null,
    });
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (msg.includes('subject_limit_reached')) {
        limitSkipped += 1;
        continue;
      }
      throw error;
    }
    const addedRows = Number(data) || 0;
    if (addedRows > 0) {
      insertedSubjects += 1;
      insertedGradeRows += addedRows;
    }
  }

  return { insertedSubjects, insertedGradeRows, limitSkipped };
}
