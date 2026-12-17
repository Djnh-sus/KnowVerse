// src/features/admin/lessons/lesson-service.js — Dịch vụ tải bài học hệ thống & nhập hàng loạt vào môn học của trường.
import { isMissingSchemaError } from '../../../app/capabilities.js';
import { slugifyVi } from '../../../ui/dom.js';

function normalizeLessonTitle(title) {
  return String(title || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function normalizeLessonSlug(slug, title) {
  return String(slug || slugifyVi(title || '')).trim().toLowerCase();
}

/**
 * Tải metadata môn đích nếu caller không truyền sẵn subjectMeta.
 */
export async function resolveTargetSubjectMeta(sb, subjectId, providedMeta = null) {
  if (providedMeta && providedMeta.id === subjectId && providedMeta.grade_id != null) {
    return providedMeta;
  }
  const { data, error } = await sb
    .from('subjects')
    .select('id, grade_id, slug, name, full_name, school_id')
    .eq('id', subjectId)
    .maybeSingle();
  if (error) throw error;
  return data || providedMeta || { id: subjectId };
}

/**
 * Tải danh sách môn học hệ thống (school_id IS NULL), ưu tiên cùng khối lớp.
 */
export async function fetchSystemSubjectsForGrade(sb, gradeId = null) {
  let query = sb
    .from('subjects')
    .select('id, grade_id, slug, name, full_name, sort')
    .is('school_id', null)
    .order('sort', { ascending: true })
    .order('name', { ascending: true });

  if (gradeId != null) {
    query = query.eq('grade_id', Number(gradeId));
  }

  const { data, error } = await query;
  if (error) throw error;
  return Array.isArray(data) ? data : [];
}

/**
 * Tìm đúng môn hệ thống khớp theo slug hoặc tên chuẩn hóa (trả null nếu là môn riêng trường không có trên hệ thống).
 */
export function findExactMatchingSystemSubject(systemSubjects, targetMeta) {
  if (!Array.isArray(systemSubjects) || !systemSubjects.length || !targetMeta) return null;
  const targetSlug = String(targetMeta?.slug || slugifyVi(targetMeta?.name || '')).trim().toLowerCase();
  const targetName = normalizeLessonTitle(targetMeta?.full_name || targetMeta?.name);

  if (targetSlug) {
    const bySlug = systemSubjects.find(
      (s) => String(s.slug || slugifyVi(s.name || '')).trim().toLowerCase() === targetSlug
    );
    if (bySlug) return bySlug;
  }
  if (targetName) {
    const byName = systemSubjects.find(
      (s) => normalizeLessonTitle(s.full_name || s.name) === targetName || normalizeLessonTitle(s.name) === targetName
    );
    if (byName) return byName;
  }
  return null;
}

/**
 * Chọn môn hệ thống khớp nhất với môn trường hiện tại theo (grade_id, slug) -> tên (fallback về môn đầu tiên).
 */
export function pickMatchingSystemSubject(systemSubjects, targetMeta) {
  if (!Array.isArray(systemSubjects) || !systemSubjects.length) return null;
  return findExactMatchingSystemSubject(systemSubjects, targetMeta) || systemSubjects[0];
}

/**
 * Tải danh sách bài học hệ thống (school_id IS NULL) của 1 môn hệ thống.
 */
export async function fetchSystemLessonsForSubject(sb, systemSubjectId) {
  if (!systemSubjectId) return [];
  let res = await sb
    .from('lessons')
    .select('id, subject_id, school_id, title, slug, sort')
    .eq('subject_id', systemSubjectId)
    .is('school_id', null)
    .order('sort', { ascending: true })
    .order('title', { ascending: true });

  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('lessons')
      .select('id, subject_id, title, slug, sort')
      .eq('subject_id', systemSubjectId)
      .order('sort', { ascending: true })
      .order('title', { ascending: true });
  }
  if (res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

/**
 * Đánh dấu các bài học hệ thống đã tồn tại trong danh sách bài học hiện tại của trường.
 */
export function annotateSystemLessonsWithExisting(systemLessons, currentLessons) {
  const existingSlugs = new Set();
  const existingTitles = new Set();
  for (const cur of Array.isArray(currentLessons) ? currentLessons : []) {
    const slug = normalizeLessonSlug(cur?.slug, cur?.title);
    const title = normalizeLessonTitle(cur?.title);
    if (slug) existingSlugs.add(slug);
    if (title) existingTitles.add(title);
  }

  return (Array.isArray(systemLessons) ? systemLessons : []).map((les) => {
    const slug = normalizeLessonSlug(les.slug, les.title);
    const titleNorm = normalizeLessonTitle(les.title);
    const alreadyExists = Boolean((slug && existingSlugs.has(slug)) || (titleNorm && existingTitles.has(titleNorm)));
    return {
      ...les,
      normalizedSlug: slug,
      alreadyExists,
    };
  });
}

/**
 * Nhập hàng loạt bài học hệ thống vào môn học của trường (dùng RPC 07a, có fallback create_school_lesson).
 */
export async function importSystemLessonsToSchool({ sb, schoolId, targetSubjectId, selectedLessons }) {
  const list = Array.isArray(selectedLessons) ? selectedLessons.filter((l) => l?.id) : [];
  if (!list.length) return { inserted: 0, skipped: 0, ids: [] };

  const rpcRes = await sb.rpc('school_import_system_lessons', {
    p_school: schoolId,
    p_subject: targetSubjectId,
    p_lesson_ids: list.map((l) => l.id),
  });

  if (!rpcRes.error) {
    const out = rpcRes.data && typeof rpcRes.data === 'object' ? rpcRes.data : {};
    return {
      inserted: Number(out.inserted || 0),
      skipped: Number(out.skipped || 0),
      ids: Array.isArray(out.ids) ? out.ids : [],
    };
  }

  if (!isMissingSchemaError(rpcRes.error)) {
    throw rpcRes.error;
  }

  // Fallback tương thích khi DB chưa áp migration 07a: gọi tuần tự create_school_lesson
  let inserted = 0;
  let skipped = 0;
  const ids = [];
  for (const les of list) {
    const slug = normalizeLessonSlug(les.slug, les.title);
    const title = String(les.title || '').trim();
    if (!title || !slug) {
      skipped += 1;
      continue;
    }
    const { data, error } = await sb.rpc('create_school_lesson', {
      p_school: schoolId,
      p_subject: targetSubjectId,
      p_title: title,
      p_slug: slug,
      p_sort: null,
    });
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (msg.includes('slug_taken') || msg.includes('duplicate') || error.code === '23505') {
        skipped += 1;
        continue;
      }
      throw error;
    }
    inserted += 1;
    if (data) ids.push(data);
  }
  return { inserted, skipped, ids };
}
