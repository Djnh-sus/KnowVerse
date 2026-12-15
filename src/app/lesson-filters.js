// src/app/lesson-filters.js — Helper dùng chung cho lọc bài học theo phạm vi, gom bài đăng theo 3 mục và dựng nút tác vụ đầu bảng.

export function mapKindToSectionKey(kind) {
  if (kind === 'quiz') return 'tu-luyen';
  if (kind === 'summary' || kind === 'artifact') return 'tai-len';
  return 'ly-thuyet';
}

export function filterLessonsForScope(rows, scope) {
  const list = Array.isArray(rows) ? rows : [];
  const activeSchoolId =
    scope?.type === 'school'
      ? scope.id || scope.schoolId || null
      : scope?.type === 'class'
        ? scope.schoolId || null
        : null;

  return list.filter((les) => {
    if (!les) return false;
    if (!les.school_id) return true;
    return Boolean(activeSchoolId && les.school_id === activeSchoolId);
  });
}

export function buildEmptySectionBuckets() {
  return { 'ly-thuyet': [], 'tu-luyen': [], 'tai-len': [] };
}

export function getContributionKindMeta(kind) {
  if (kind === 'quiz') return { tag: 'Bộ đề', action: 'Làm đề →' };
  if (kind === 'artifact') return { tag: 'HTML tương tác', action: 'Mở trang ↗' };
  if (kind === 'summary') return { tag: 'Tóm tắt', action: 'Đọc bài ↗' };
  return { tag: 'Lý thuyết', action: 'Đọc bài ↗' };
}

export function groupPublishedContributions(rows) {
  const bySubject = new Map();
  for (const row of rows || []) {
    const subjectId = row?.subject_id || row?.lessons?.subject_id || null;
    if (!subjectId || !row?.published_revision_id) continue;
    const revs = Array.isArray(row.revisions) ? row.revisions : [];
    const pubRev = revs.find((r) => r.id === row.published_revision_id) || null;
    if (!pubRev) continue;

    if (!bySubject.has(subjectId)) {
      bySubject.set(subjectId, buildEmptySectionBuckets());
    }
    const secKey = mapKindToSectionKey(row.kind);
    bySubject.get(subjectId)[secKey].push({
      contributionId: row.id,
      revisionId: pubRev.id,
      subjectId,
      lessonId: row.lesson_id || null,
      lessonTitle: row.lessons?.title || '',
      kind: row.kind || 'knowledge',
      scope: row.scope || 'public',
      visibility: row.visibility || 'scope',
      schoolId: row.school_id || null,
      classId: row.class_id || null,
      title: pubRev.title || 'Chưa đặt tiêu đề',
      authorId: row.author_id || null,
      authorName: row.profiles?.display_name || 'Thành viên',
      publishedAt: pubRev.reviewed_at || row.created_at || null,
      ratingAvg: row.rating_avg != null ? Number(row.rating_avg) : null,
      ratingCount: Number(row.rating_count || 0),
      myStars: row.my_stars != null ? Number(row.my_stars) : 0,
    });
  }
  return bySubject;
}

export function buildContributionSectionItem(entry, subjectMeta, index, formatDateFn) {
  const kindMeta = getContributionKindMeta(entry.kind);
  const dateText = entry.publishedAt && typeof formatDateFn === 'function' ? formatDateFn(entry.publishedAt) : '';
  const metaParts = [entry.authorName, entry.lessonTitle, dateText].filter(Boolean);
  const visibility = entry.visibility || 'scope';
  const visibilityTag =
    visibility === 'private' ? 'Riêng tư' : visibility === 'unlisted' ? 'Không công khai' : '';

  return {
    index: index + 1,
    iconSeed: entry.contributionId || index,
    title: entry.title,
    meta: metaParts.join(' · ') || `Môn ${subjectMeta.subjectName}`,
    tag: kindMeta.tag,
    visibility,
    visibilityTag,
    ratingAvg: entry.ratingAvg != null ? Number(entry.ratingAvg) : null,
    ratingCount: Number(entry.ratingCount || 0),
    myStars: Number(entry.myStars || 0),
    action: kindMeta.action,
    ref: {
      type: 'contribution',
      ...subjectMeta,
      contributionId: entry.contributionId,
      revisionId: entry.revisionId,
      lessonId: entry.lessonId,
      lessonTitle: entry.lessonTitle,
      kind: entry.kind,
      sectionKey: mapKindToSectionKey(entry.kind),
      card: {
        contribution_id: entry.contributionId,
        revision_id: entry.revisionId,
        subject_id: entry.subjectId,
        lesson_id: entry.lessonId,
        title: entry.title,
        kind: entry.kind,
        visibility,
        author_id: entry.authorId,
        author_name: entry.authorName,
        published_at: entry.publishedAt,
        scope: entry.scope,
        rating_avg: entry.ratingAvg != null ? Number(entry.ratingAvg) : null,
        rating_count: Number(entry.ratingCount || 0),
        my_stars: Number(entry.myStars || 0),
      },
    },
  };
}

export function buildQuizHeaderActions(subjectMeta, lessons = []) {
  if (!subjectMeta?.subjectId) return [];
  const lessonRefs = (Array.isArray(lessons) ? lessons : []).map((l) => ({ id: l.id, title: l.title }));
  const subject = subjectMeta.subjectName || '';
  const subjectId = subjectMeta.subjectId;
  const gradeId = subjectMeta.gradeId ?? null;
  return [
    {
      key: 'study-bank-card',
      layout: 'expandable-card',
      label: 'Ngân hàng đề & Ôn câu sai',
      subLabel: 'Kho đề chuẩn hệ thống · Tự động gom câu sai',
      parts: [
        {
          key: 'bank',
          label: 'Ngân hàng đề',
          subLabel: 'Kho đề chuẩn · lọc theo bài & kỳ',
          icon: 'bank',
          ref: {
            type: 'system_bank',
            ...subjectMeta,
            subject,
            subjectId,
            gradeId,
            initialTab: 'bank',
            lessons: lessonRefs,
            sectionKey: 'tu-luyen',
          },
        },
        {
          key: 'wrong',
          label: 'Ôn câu sai',
          subLabel: 'Tự động gom câu sai để ôn lại',
          icon: 'wrong',
          ref: {
            type: 'wrong_review',
            ...subjectMeta,
            subject,
            subjectId,
            gradeId,
            initialTab: 'wrong',
            lessons: lessonRefs,
            sectionKey: 'tu-luyen',
          },
        },
      ],
    },
  ];
}
