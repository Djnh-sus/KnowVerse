// src/app/study-data/transform.js — Chuẩn hóa danh sách môn, nhóm bài học và định dạng thẻ bài giao lớp ('Tài liệu lớp học').
import { filterLessonsForScope, buildEmptySectionBuckets } from '../lesson-filters.js';
import { formatDate } from '../../ui/dom.js';

const SECTION_LABEL_MAP = {
  'ly-thuyet': { tag: 'Lý thuyết GV', meta: 'Lý thuyết lớp' },
  'tu-luyen': { tag: 'Bài tập GV', meta: 'Bài tập lớp' },
  'tai-len': { tag: 'Tóm tắt GV', meta: 'Tài liệu lớp' },
};

export function resolveActiveSchoolId(scope) {
  if (scope?.type === 'school') return scope.id || null;
  if (scope?.type === 'class') return scope.schoolId || null;
  return null;
}

export function filterVisibleSubjects(rows, scope, me, allowedClassSubjectIds = null) {
  const activeSchoolId = resolveActiveSchoolId(scope);
  return (rows || []).filter((s) => {
    if (!s) return false;
    if (s.is_hidden) {
      const canSeeHidden =
        scope?.type !== 'class' &&
        (me?.isAdmin || (s.school_id && me?.managedSchoolIds?.includes(s.school_id)));
      if (!canSeeHidden) return false;
    }
    if (activeSchoolId) {
      if (s.school_id !== activeSchoolId) return false;
      if (scope?.type === 'class' && allowedClassSubjectIds instanceof Set) {
        return allowedClassSubjectIds.has(s.id);
      }
      return true;
    }
    return !s.school_id;
  });
}

export function resolveSubjectDisplayNames(subjects) {
  const ordered = [...(subjects || [])].sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0));
  const usedLower = new Set();
  const nameById = new Map();

  for (let idx = 0; idx < ordered.length; idx += 1) {
    const sub = ordered[idx];
    const baseName = String(sub.name || '').trim() || `Môn ${idx + 1}`;
    let displayName = baseName;
    if (usedLower.has(displayName.toLowerCase())) {
      displayName = `${baseName} (${sub.slug || idx + 1})`;
      if (usedLower.has(displayName.toLowerCase())) {
        displayName = `${baseName} #${idx + 1}`;
      }
    }
    usedLower.add(displayName.toLowerCase());
    nameById.set(sub.id, displayName);
  }
  return nameById;
}

export function groupLessonsBySubject(lessonRows, scope) {
  const lessonsBySubject = new Map();
  const scopedLessons = filterLessonsForScope(lessonRows, scope);
  for (const les of scopedLessons) {
    if (!lessonsBySubject.has(les.subject_id)) {
      lessonsBySubject.set(les.subject_id, []);
    }
    lessonsBySubject.get(les.subject_id).push(les);
  }
  return lessonsBySubject;
}

function formatClassPostCard(post) {
  const targetSection = ['ly-thuyet', 'tu-luyen', 'tai-len'].includes(post.section)
    ? post.section
    : post.kind === 'notice'
      ? 'ly-thuyet'
      : 'tu-luyen';
  const isNoticeOnly = post.kind === 'notice' && !post.contribution_id;
  const secLabels = isNoticeOnly
    ? { tag: 'Dặn dò GV', meta: 'Dặn dò lớp' }
    : SECTION_LABEL_MAP[targetSection];
  const dueStr = post.due_at ? ` · Hạn: ${formatDate(post.due_at)}` : '';
  return {
    targetSection,
    item: {
      title: post.title,
      meta: `${secLabels.meta}${dueStr}`,
      tag: secLabels.tag,
      action: 'Mở xem →',
      ref: {
        type: 'class_post',
        postId: post.id,
        classId: post.class_id,
        subjectId: post.subject_id,
        post,
      },
    },
  };
}

function formatTeacherClassContributionCard(c, pubRev) {
  const isArtifact = c.kind === 'artifact';
  const authorName = c.profiles?.display_name || 'Giáo viên';
  const lessonTitle = c.lessons?.title || '';
  return {
    title: pubRev.title || 'Tài liệu lớp học',
    meta: [isArtifact ? 'HTML tương tác' : 'Tóm tắt & Công thức', authorName, lessonTitle]
      .filter(Boolean)
      .join(' · '),
    tag: isArtifact ? 'HTML GV' : 'Tóm tắt GV',
    action: 'Mở xem →',
    ref: {
      type: 'contribution',
      kind: c.kind,
      lessonTitle,
      card: {
        contribution_id: c.id,
        revision_id: pubRev.id,
        title: pubRev.title || 'Tài liệu lớp học',
        kind: c.kind,
        author_id: c.author_id,
        author_name: authorName,
        published_at: c.created_at,
        scope: c.scope || 'class',
      },
    },
  };
}

// Biến đổi kết quả truy vấn phạm vi Lớp thành danh sách phân công GV, GVCN và thẻ bài giao lớp theo từng môn.
export function transformClassScopeData({ scope, me, visibleSubjects, displayNameById, rawClassData }) {
  const classAssignments = [];
  const classHomeroomTeachers = [];
  const classPostsBySubject = new Map();
  if (!rawClassData) return { classAssignments, classHomeroomTeachers, classPostsBySubject };

  const { teachersRes, postsRes, classRes, contribRes } = rawClassData;
  const subjById = new Map(visibleSubjects.map((s) => [s.id, s]));
  const subjectTeacherIdsBySub = new Map();

  const homeroomTeacherId =
    classRes?.data?.homeroom_teacher_id ||
    (me?.classes?.some((c) => c.class_id === scope.id && c.my_role === 'homeroom') ? me.id : null);

  if (homeroomTeacherId) {
    classHomeroomTeachers.push({
      classId: scope.id,
      className: scope.name,
      teacherId: homeroomTeacherId,
    });
  }

  for (const row of teachersRes?.data || []) {
    const sub = subjById.get(row.subject_id);
    if (!sub) continue;
    if (!subjectTeacherIdsBySub.has(row.subject_id)) {
      subjectTeacherIdsBySub.set(row.subject_id, new Set());
    }
    if (row.teacher_id) subjectTeacherIdsBySub.get(row.subject_id).add(row.teacher_id);
    classAssignments.push({
      classId: scope.id,
      className: scope.name,
      subjectName: displayNameById.get(sub.id) || sub.name,
      teacherId: row.teacher_id,
      teacherName: row.profiles?.display_name || 'Giáo viên bộ môn',
    });
  }

  const ensureBucket = (subId) => {
    if (!classPostsBySubject.has(subId)) {
      classPostsBySubject.set(subId, buildEmptySectionBuckets());
    }
    return classPostsBySubject.get(subId);
  };

  const linkedContributionIds = new Set();
  for (const post of postsRes?.data || []) {
    if (post.contribution_id) linkedContributionIds.add(post.contribution_id);
    const { targetSection, item } = formatClassPostCard(post);
    ensureBucket(post.subject_id)[targetSection].push(item);
  }

  if (!contribRes?.error && Array.isArray(contribRes?.data)) {
    for (const c of contribRes.data) {
      if (linkedContributionIds.has(c.id)) continue;
      const subId = c.subject_id || c.lessons?.subject_id;
      if (!subId || !subjById.has(subId)) continue;
      const subTeachers = subjectTeacherIdsBySub.get(subId);
      const isTeacherAuthor =
        (homeroomTeacherId && c.author_id === homeroomTeacherId) ||
        Boolean(subTeachers && c.author_id && subTeachers.has(c.author_id)) ||
        Boolean(c.profiles?.is_teacher) ||
        c.profiles?.role === 'admin';
      if (!isTeacherAuthor) continue;

      const pubRev = (c.revisions || []).find((r) => r.id === c.published_revision_id);
      if (!pubRev) continue;

      ensureBucket(subId)['tai-len'].push(formatTeacherClassContributionCard(c, pubRev));
    }
  }

  return { classAssignments, classHomeroomTeachers, classPostsBySubject };
}

export function buildSubjectConfigs(payload) {
  const { subjects, displayNameById, lessonsBySubject, publishedBySubject, classPostsBySubject } = payload;
  const resolvedNames = displayNameById || resolveSubjectDisplayNames(subjects);

  return (subjects || []).map((sub, idx) => {
    const displayName = resolvedNames.get(sub.id) || sub.name;
    const dbLessons = lessonsBySubject.get(sub.id) || [];
    const publishedBySection = publishedBySubject?.get(sub.id) || buildEmptySectionBuckets();
    const totalPublished =
      publishedBySection['ly-thuyet'].length +
      publishedBySection['tu-luyen'].length +
      publishedBySection['tai-len'].length;
    const teacherPosts = classPostsBySubject.get(sub.id) || buildEmptySectionBuckets();

    const cfg = {
      id: sub.id,
      gradeId: sub.grade_id,
      name: displayName,
      fullName: sub.full_name && String(sub.full_name).trim() ? String(sub.full_name).trim() : undefined,
      slug: sub.slug,
      sort: sub.sort ?? idx + 1,
      count: totalPublished,
      lessons: publishedBySection['ly-thuyet'].map((p) => p.title),
      quizzes: publishedBySection['tu-luyen'].map((p) => p.title),
      summaries: publishedBySection['tai-len'].map((p) => p.title),
    };
    if (sub.color_light) cfg.color_light = sub.color_light;
    if (sub.color_dark) cfg.color_dark = sub.color_dark;
    if (sub.visuals && typeof sub.visuals === 'object') cfg.visuals = sub.visuals;

    return { cfg, displayName, dbLessons, publishedBySection, teacherPosts, raw: sub };
  });
}
