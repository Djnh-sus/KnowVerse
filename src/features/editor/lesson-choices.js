// src/features/editor/lesson-choices.js — Nạp & lọc danh sách môn học, bài học theo phạm vi đăng bài (Chung / Trường / Lớp).
import { getMe } from '../../app/session.js';
import { getScope } from '../../app/scope.js';
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { filterLessonsForScope } from '../../app/lesson-filters.js';

function collectUserClassIds(me, targetClassId) {
  return Array.from(
    new Set(
      [
        targetClassId,
        ...(Array.isArray(me?.classes) ? me.classes.map((c) => c?.class_id) : []),
        ...(Array.isArray(me?.managedClasses) ? me.managedClasses.map((c) => c?.class_id) : []),
      ].filter(Boolean)
    )
  );
}

async function fetchSubjectsRaw(sb, has05b) {
  if (!has05b) {
    return sb.from('subjects').select('id, grade_id, name, slug, sort').order('grade_id').order('sort');
  }
  const res = await sb
    .from('subjects')
    .select('id, grade_id, name, full_name, slug, sort, is_hidden, school_id, color_light, color_dark')
    .order('grade_id')
    .order('sort');
  if (res.error && isMissingSchemaError(res.error)) {
    return sb
      .from('subjects')
      .select('id, grade_id, name, slug, sort, is_hidden, school_id')
      .order('grade_id')
      .order('sort');
  }
  return res;
}

function buildClassSubjectMap(classSubsRes, has05b, myClassIds) {
  if (!has05b || myClassIds.length === 0 || classSubsRes?.error || !Array.isArray(classSubsRes?.data)) {
    return null;
  }
  const map = new Map();
  for (const r of classSubsRes.data) {
    if (!map.has(r.subject_id)) map.set(r.subject_id, new Set());
    map.get(r.subject_id).add(r.class_id);
  }
  return map;
}

function resolveVisibleSubjects({ subjects, openGrades, curScope, me, targetClassId, preSubjectId, classSubjectMap }) {
  const scopeSchoolId =
    curScope?.type === 'school'
      ? curScope.id
      : curScope?.type === 'class'
        ? curScope.schoolId
        : null;
  const baseVisible = subjects.filter(
    (s) => !s.is_hidden && (!openGrades || openGrades.has(Number(s.grade_id)))
  );
  const targetClassObj = targetClassId
    ? [...(me?.classes || []), ...(me?.managedClasses || [])].find((c) => c?.class_id === targetClassId)
    : null;
  const targetClassSchoolId = targetClassObj?.school_id || null;
  const preSubRow = preSubjectId ? baseVisible.find((s) => s.id === preSubjectId) : null;
  const effectiveSchoolId = preSubRow
    ? preSubRow.school_id || null
    : targetClassSchoolId || scopeSchoolId;

  if (targetClassId && classSubjectMap && !preSubjectId) {
    return baseVisible.filter((s) => classSubjectMap.get(s.id)?.has(targetClassId));
  }
  const scopedSubs = baseVisible.filter((s) =>
    effectiveSchoolId ? s.school_id === effectiveSchoolId : !s.school_id
  );
  return scopedSubs.length ? scopedSubs : baseVisible;
}

function groupLessonsBySubject(list) {
  const map = new Map();
  for (const les of list) {
    if (!map.has(les.subject_id)) map.set(les.subject_id, []);
    map.get(les.subject_id).push(les);
  }
  return map;
}

export async function fetchLessonChoices(sb, preSubjectId, preGradeId, { classId = null } = {}) {
  const has05b = await probeSchema05b(sb);
  const me = getMe();
  const curScope = getScope();
  const targetClassId = classId || (curScope?.type === 'class' ? curScope.id : null);
  const myClassIds = collectUserClassIds(me, targetClassId);

  const gradesPromise = sb.from('grades').select('id, is_open');
  const classSubsPromise =
    has05b && myClassIds.length > 0
      ? sb.from('class_subjects').select('class_id, subject_id').in('class_id', myClassIds)
      : Promise.resolve({ data: null, error: null });

  const subRes = await fetchSubjectsRaw(sb, has05b);
  const [gradesRes, classSubsRes] = await Promise.all([gradesPromise, classSubsPromise]);
  const openGrades =
    !gradesRes?.error && Array.isArray(gradesRes?.data) && gradesRes.data.length > 0
      ? new Set(gradesRes.data.filter((g) => g.is_open).map((g) => Number(g.id)))
      : null;

  const classSubjectMap = buildClassSubjectMap(classSubsRes, has05b, myClassIds);
  const visibleSubs = resolveVisibleSubjects({
    subjects: subRes.data || [],
    openGrades,
    curScope,
    me,
    targetClassId,
    preSubjectId,
    classSubjectMap,
  });

  if (!visibleSubs.length) {
    return {
      subjects: [],
      lessonsBySubject: new Map(),
      allLessonsBySubject: new Map(),
      defaultSub: null,
      classSubjectMap,
    };
  }

  const subIds = visibleSubs.map((s) => s.id);
  let lesRes = await sb
    .from('lessons')
    .select('id, subject_id, school_id, title, sort')
    .in('subject_id', subIds)
    .order('sort');
  if (lesRes.error && isMissingSchemaError(lesRes.error)) {
    lesRes = await sb
      .from('lessons')
      .select('id, subject_id, title, sort')
      .in('subject_id', subIds)
      .order('sort');
  }

  const rawLessons = lesRes.data || [];
  const allLessonsBySubject = groupLessonsBySubject(rawLessons);
  const lessonsBySubject = groupLessonsBySubject(filterLessonsForScope(rawLessons, getScope()));

  let defaultSub = preSubjectId ? visibleSubs.find((s) => s.id === preSubjectId) : null;
  if (!defaultSub && preGradeId) {
    defaultSub = visibleSubs.find((s) => Number(s.grade_id) === Number(preGradeId));
  }

  return {
    subjects: visibleSubs,
    lessonsBySubject,
    allLessonsBySubject,
    defaultSub: defaultSub || visibleSubs[0],
    classSubjectMap,
  };
}

export function getLessonsForPostingScope(
  allLessonsBySubject,
  subjectId,
  {
    scopeType = 'public',
    classId = null,
    assignClassIds = null,
    isClassAssignment = false,
    selectedSubject = null,
    me = null,
    curScope = null,
  } = {}
) {
  const rawList = allLessonsBySubject?.get?.(subjectId) || [];
  const effType = isClassAssignment ? 'class' : scopeType;

  if (effType === 'public') {
    return filterLessonsForScope(rawList, { type: 'public', id: null, schoolId: null });
  }

  if (effType === 'class') {
    const firstAssignCid =
      isClassAssignment && assignClassIds ? Array.from(assignClassIds)[0] || null : null;
    const activeCid = firstAssignCid || classId || (curScope?.type === 'class' ? curScope.id : null);
    const cls = (me?.classes || []).find((c) => c && c.class_id === activeCid);
    const schoolId =
      cls?.school_id ||
      selectedSubject?.school_id ||
      (curScope?.type === 'class' ? curScope.schoolId : null) ||
      (curScope?.type === 'school' ? curScope.id : null) ||
      me?.schoolId ||
      me?.managedSchoolIds?.[0] ||
      null;
    return filterLessonsForScope(rawList, { type: 'class', id: activeCid, schoolId });
  }

  const schoolId =
    selectedSubject?.school_id ||
    (curScope?.type === 'school' ? curScope.id : null) ||
    me?.schoolId ||
    me?.managedSchoolIds?.[0] ||
    null;
  return filterLessonsForScope(rawList, { type: 'school', id: schoolId, schoolId });
}
