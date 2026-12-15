// src/features/editor/contribution-helpers.js — Helper dùng chung cho đăng bài (có/không gắn bài học) và xác định phạm vi trường.
import { isMissingSchemaError } from '../../app/capabilities.js';

export const UNASSIGNED_LESSON_LABEL = 'Không gắn bài học (chung của môn)';

export function buildLessonSelectOptions(lessonList) {
  const list = Array.isArray(lessonList) ? lessonList : [];
  return [
    { value: '', label: UNASSIGNED_LESSON_LABEL },
    ...list.map((l) => ({
      value: l.id,
      label: l.school_id ? `${l.title} (Riêng trường)` : l.title,
    })),
  ];
}

export function resolveSchoolPostingAccess(me, selectedSubject, curScope) {
  const managedIds = Array.isArray(me?.managedSchoolIds) ? me.managedSchoolIds : [];
  const subSchoolId = selectedSubject?.school_id || null;

  if (subSchoolId) {
    const canPostToSubSchool =
      Boolean(me?.isAdmin) ||
      me?.schoolId === subSchoolId ||
      managedIds.includes(subSchoolId);
    const label =
      (me?.schoolId === subSchoolId && me?.schoolName) ||
      (curScope?.type === 'school' && curScope.id === subSchoolId && curScope.name) ||
      'Trường của môn này';
    return { hasSchool: canPostToSubSchool, schoolLabel: label };
  }

  const hasOwnSchool = Boolean(me?.schoolId || managedIds.length > 0);
  const label =
    me?.schoolName ||
    (curScope?.type === 'school' && curScope.name) ||
    'Trường đang tham gia';
  return { hasSchool: hasOwnSchool, schoolLabel: label };
}

export function buildDraftMetaKey({ subjectId, lessonId, kind, scope, classId, visibility }) {
  return [
    subjectId || '',
    lessonId || '',
    kind || '',
    scope || '',
    scope === 'class' ? classId || '' : '',
    visibility || '',
  ].join('|');
}

export async function createContributionOnServer(
  sb,
  {
    subjectId,
    lessonId = null,
    kind = 'knowledge',
    title = 'Bản nháp mới',
    scope = 'public',
    classId = null,
    visibility = 'scope',
    isClassAssignment = false,
    has05b = true,
  }
) {
  const cleanTitle = String(title || '').trim() || 'Bản nháp mới';
  const cleanLesson = lessonId || null;

  if (subjectId) {
    let v2 = await sb.rpc('create_contribution_v2', {
      p_subject: subjectId,
      p_lesson: cleanLesson,
      p_kind: kind,
      p_title: cleanTitle,
      p_scope: has05b ? scope : 'public',
      p_class: has05b && scope === 'class' ? classId || null : null,
      p_visibility: has05b ? visibility : 'scope',
      p_is_class_assignment: Boolean(isClassAssignment),
    });
    if (v2.error && isMissingSchemaError(v2.error)) {
      v2 = await sb.rpc('create_contribution_v2', {
        p_subject: subjectId,
        p_lesson: cleanLesson,
        p_kind: kind,
        p_title: cleanTitle,
        p_scope: has05b ? scope : 'public',
        p_class: has05b && scope === 'class' ? classId || null : null,
        p_visibility: has05b ? visibility : 'scope',
      });
    }
    if (!v2.error) {
      return Array.isArray(v2.data) ? v2.data[0] : v2.data;
    }
    if (!isMissingSchemaError(v2.error) || !cleanLesson) {
      throw v2.error;
    }
  }

  if (!cleanLesson) {
    throw new Error('Máy chủ chưa bật chế độ đăng bài không gắn bài học.');
  }

  let res;
  if (has05b) {
    res = await sb.rpc('create_contribution', {
      p_lesson: cleanLesson,
      p_kind: kind,
      p_title: cleanTitle,
      p_scope: scope,
      p_class: scope === 'class' ? classId || null : null,
      p_visibility: visibility,
    });
    if (res.error && isMissingSchemaError(res.error)) {
      res = await sb.rpc('create_contribution', {
        p_lesson: cleanLesson,
        p_kind: kind,
        p_title: cleanTitle,
        p_scope: scope,
        p_class: scope === 'class' ? classId || null : null,
      });
    }
  } else {
    res = await sb.rpc('create_contribution', {
      p_lesson: cleanLesson,
      p_kind: kind,
      p_title: cleanTitle,
    });
  }
  if (res.error) throw res.error;
  return Array.isArray(res.data) ? res.data[0] : res.data;
}
