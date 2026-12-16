// src/app/study-data-adapter.js — Nạp Khối / Môn / Bài học / Bài tập lớp từ Supabase vào window.StudyData cho cả 3D & Nhẹ.
import { getMe, onMeChange } from './session.js';
import { getScope, getScopeKey, onScopeChange } from './scope.js';
import { createScopedCache } from './data-cache.js';
import { probeSchema05b, isMissingSchemaError } from './capabilities.js';
import {
  filterLessonsForScope,
  buildEmptySectionBuckets,
  groupPublishedContributions,
  buildContributionSectionItem,
  buildQuizHeaderActions,
} from './lesson-filters.js';
import { formatDate } from '../ui/dom.js';

const STUDY_DATA_TTL_MS = 5 * 60 * 1000;
const LOAD_COALESCE_MS = 16;
const studyDataCache = createScopedCache('study-data', {
  maxEntries: 4,
  ttlMs: STUDY_DATA_TTL_MS,
});
const subjectMetaStore = new Map();
let currentGrade = 12;
let loadSeq = 0;
let activeLoadSeq = 0;
let gradesSynced = false;
let gradesSyncPromise = null;
let coalescedTimer = 0;
let coalescedOpts = null;
let coalescedWaiters = [];

function clearDemoAssignments() {
  const SD = window.StudyData;
  if (!SD) return;
  SD.setClassSubjectAssignments?.([], { silent: true });
}

function installSectionItemsHook() {
  const SD = window.StudyData;
  if (!SD || SD.__kvHookInstalled) return;
  SD.__kvHookInstalled = true;

  SD.getSectionItems = function kvGetSectionItems(subjectName, sectionKey, options = {}) {
    const info = SD.SUBJECTS?.[subjectName];
    if (!info) return [];
    const meta = subjectMetaStore.get(subjectName) || null;

    // Nguồn Giáo viên (tab Giáo viên khi ở phạm vi Lớp)
    if (options && options.source === 'teacher') {
      const teacherMap = info.teacherPosts || meta?.teacherPosts;
      const rawPosts = Array.isArray(teacherMap?.[sectionKey]) ? teacherMap[sectionKey] : [];
      return rawPosts.map((post, idx) => ({
        index: idx + 1,
        title: post.title,
        meta: post.meta,
        tag: post.tag,
        action: post.action || 'Xem chi tiết →',
        ref: post.ref,
      }));
    }

    const publishedBuckets = info.publishedBySection || meta?.publishedBySection || buildEmptySectionBuckets();
    const subjectMeta = {
      subjectId: info.id || meta?.id || null,
      subjectName,
      gradeId: info.gradeId || meta?.gradeId || getEffectiveGrade(),
      isSchoolSubject: Boolean(info.schoolId || meta?.schoolId),
    };

    const entries = Array.isArray(publishedBuckets[sectionKey]) ? publishedBuckets[sectionKey] : [];
    return entries.map((entry, idx) => buildContributionSectionItem(entry, subjectMeta, idx, formatDate));
  };

  SD.getSectionHeaderActions = function kvGetSectionHeaderActions(subjectName, sectionKey, options = {}) {
    if (sectionKey !== 'tu-luyen' || options?.source === 'teacher') return [];
    const info = SD.SUBJECTS?.[subjectName];
    const meta = subjectMetaStore.get(subjectName) || null;
    const subjectId = info?.id || meta?.id || null;
    if (!info || !subjectId) return [];
    const subjectMeta = {
      subjectId,
      subjectName,
      gradeId: info.gradeId || meta?.gradeId || getEffectiveGrade(),
      isSchoolSubject: Boolean(info.schoolId || meta?.schoolId),
    };
    return buildQuizHeaderActions(subjectMeta, info.dbLessons || meta?.dbLessons || []);
  };
}

export function getEffectiveGrade() {
  const scope = getScope();
  if (scope.type === 'class' && Number.isFinite(Number(scope.gradeId))) {
    return Number(scope.gradeId);
  }
  return currentGrade;
}

export function setSelectedGrade(gradeId) {
  const g = Number(gradeId);
  if (![10, 11, 12].includes(g)) return;
  if (currentGrade === g) return;
  currentGrade = g;
  loadForCurrentState({ reason: 'grade' });
}

export function invalidateDataCache() {
  studyDataCache.clear();
  gradesSynced = false;
}

async function syncGradesFromDb(sb, { force = false } = {}) {
  const SD = window.StudyData;
  if (!sb || !SD || !Array.isArray(SD.GRADES)) return;
  if (gradesSynced && !force) return;
  if (gradesSyncPromise && !force) return gradesSyncPromise;

  const task = (async () => {
    try {
      const { data, error } = await sb.from('grades').select('id, name, is_open').order('id');
      if (error || !Array.isArray(data) || !data.length) return;
      for (const row of data) {
        const target = SD.GRADES.find((g) => g.grade === Number(row.id));
        if (target) {
          target.active = Boolean(row.is_open);
          target.status = row.is_open ? 'Đang mở' : 'Sắp mở';
        }
      }
      gradesSynced = true;
    } finally {
      if (gradesSyncPromise === task) gradesSyncPromise = null;
    }
  })();

  gradesSyncPromise = task;
  return task;
}

function resolveActiveSchoolId(scope) {
  if (scope?.type === 'school') return scope.id || null;
  if (scope?.type === 'class') return scope.schoolId || null;
  return null;
}

function filterVisibleSubjects(rows, scope, me, allowedClassSubjectIds = null) {
  const activeSchoolId = resolveActiveSchoolId(scope);
  return rows.filter((s) => {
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

function resolveSubjectDisplayNames(subjects) {
  const ordered = [...subjects].sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0));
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

function applyPayloadToStudyData(payload) {
  const SD = window.StudyData;
  if (!SD) return;

  const {
    subjects,
    displayNameById,
    lessonsBySubject,
    publishedBySubject,
    classAssignments,
    classHomeroomTeachers,
    classPostsBySubject,
  } = payload;
  const resolvedNames = displayNameById || resolveSubjectDisplayNames(subjects);

  SD.setClassSubjectAssignments?.(classAssignments || [], { silent: true });
  SD.setClassHomeroomTeachers?.(classHomeroomTeachers || [], { silent: true });

  const subjectConfigs = subjects.map((sub, idx) => {
    const displayName = resolvedNames.get(sub.id) || sub.name;
    const dbLessons = lessonsBySubject.get(sub.id) || [];
    const publishedBySection = publishedBySubject?.get(sub.id) || buildEmptySectionBuckets();
    const totalPublished =
      publishedBySection['ly-thuyet'].length +
      publishedBySection['tu-luyen'].length +
      publishedBySection['tai-len'].length;
    const teacherPosts = classPostsBySubject.get(sub.id) || {
      'ly-thuyet': [],
      'tu-luyen': [],
      'tai-len': [],
    };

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

  // Nạp metadata trước khi gọi SD.setSubjects() để các listener onSubjectsChange đọc ngay đúng số mục & danh sách bài
  subjectMetaStore.clear();
  for (const item of subjectConfigs) {
    subjectMetaStore.set(item.displayName, {
      id: item.raw.id,
      gradeId: item.raw.grade_id,
      schoolId: item.raw.school_id || null,
      isHidden: Boolean(item.raw.is_hidden),
      dbLessons: item.dbLessons,
      publishedBySection: item.publishedBySection,
      teacherPosts: item.teacherPosts,
    });
  }

  SD.__kvSubjectsLoaded = true;
  SD.setSubjects(subjectConfigs.map((x) => x.cfg));
  window.dispatchEvent(new CustomEvent('kv:subjects-ready', { detail: { count: subjectConfigs.length } }));

  // Gắn metadata bài học DB & bài đăng đã duyệt lên từng môn trong StudyData.SUBJECTS
  for (const item of subjectConfigs) {
    const target = SD.SUBJECTS[item.displayName];
    if (target) {
      target.id = item.raw.id;
      target.gradeId = item.raw.grade_id;
      target.schoolId = item.raw.school_id || null;
      target.isHidden = Boolean(item.raw.is_hidden);
      target.dbLessons = item.dbLessons;
      target.publishedBySection = item.publishedBySection;
      target.teacherPosts = item.teacherPosts;
    }
  }

  window.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed', { detail: { type: 'adapter' } }));
  window.dispatchEvent(
    new CustomEvent('kv:data', {
      detail: { gradeId: payload.gradeId, scopeKey: payload.scopeKey },
    })
  );
}

function cancelPendingCoalescedLoads() {
  if (coalescedTimer) {
    clearTimeout(coalescedTimer);
    coalescedTimer = 0;
  }
  coalescedOpts = null;
  if (coalescedWaiters.length) {
    const waiters = coalescedWaiters;
    coalescedWaiters = [];
    for (const w of waiters) w.resolve(null);
  }
}

function flushCoalescedLoad() {
  coalescedTimer = 0;
  const opts = coalescedOpts || {};
  const waiters = coalescedWaiters;
  coalescedOpts = null;
  coalescedWaiters = [];

  const promise = runLoadForCurrentState(opts);
  for (const w of waiters) {
    promise.then(w.resolve, w.reject);
  }
}

export function loadForCurrentState(options = {}) {
  if (!window.KV_SB || !getMe()) return Promise.resolve(null);
  if (options.immediate) {
    return runLoadForCurrentState(options);
  }
  if (!coalescedOpts) {
    coalescedOpts = { ...options };
  } else {
    coalescedOpts = {
      ...coalescedOpts,
      ...options,
      force: Boolean(coalescedOpts.force || options.force),
      reason: options.reason || coalescedOpts.reason || 'auto',
    };
  }
  return new Promise((resolve, reject) => {
    coalescedWaiters.push({ resolve, reject });
    if (!coalescedTimer) {
      coalescedTimer = window.setTimeout(flushCoalescedLoad, LOAD_COALESCE_MS);
    }
  });
}

async function runLoadForCurrentState(options = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) return null;

  const scope = getScope();
  const gradeId = getEffectiveGrade();
  const scopeKey = getScopeKey(scope);
  const cacheKey = `${gradeId}::${scopeKey}`;
  const reason = options.reason || 'auto';

  if (!options.force) {
    const cached = studyDataCache.get(cacheKey);
    if (cached && cached.value) {
      const hitSeq = ++loadSeq;
      activeLoadSeq = 0;
      applyPayloadToStudyData(cached.value);
      window.dispatchEvent(
        new CustomEvent('kv:subjects-load-end', {
          detail: { reason, seq: hitSeq, gradeId, scopeKey, fromCache: true },
        })
      );
      if (cached.isStale) {
        const expectedUid = me.id;
        studyDataCache
          .fetchDeduped(cacheKey, () => fetchStatePayload(sb, me, scope, gradeId, scopeKey), {
            shouldCache: (val) => Boolean(val),
          })
          .then((fresh) => {
            if (!fresh || hitSeq !== loadSeq) return;
            if (getMe()?.id !== expectedUid) return;
            if (getEffectiveGrade() !== gradeId || getScopeKey(getScope()) !== scopeKey) return;
            applyPayloadToStudyData(fresh);
          })
          .catch(() => {});
      }
      return cached.value;
    }
  }

  const seq = ++loadSeq;
  activeLoadSeq = seq;
  window.dispatchEvent(
    new CustomEvent('kv:subjects-loading', {
      detail: { reason, seq, gradeId, scopeKey },
    })
  );
  try {
    return await executeLoadForState(seq, sb, me, scope, gradeId, scopeKey, cacheKey);
  } finally {
    if (activeLoadSeq === seq) {
      activeLoadSeq = 0;
      window.dispatchEvent(
        new CustomEvent('kv:subjects-load-end', {
          detail: { reason, seq, gradeId, scopeKey },
        })
      );
    }
  }
}

async function fetchStatePayload(sb, me, scope, gradeId, scopeKey, isStillCurrent = () => true) {
  const has05b = await probeSchema05b(sb);

  const gradesPromise = syncGradesFromDb(sb);
  const subjectsPromise = (async () => {
    let subjectRows = [];
    let subjectQueryFailed = false;
    if (has05b) {
      // Đọc cột full_name, màu 2 tông và visuals AI (06k); fallback sang 05b nếu DB cũ
      const res06 = await sb
        .from('subjects')
        .select('id, grade_id, name, full_name, slug, sort, is_hidden, school_id, color_light, color_dark, visuals')
        .eq('grade_id', gradeId)
        .order('sort', { ascending: true });
      if (!res06.error && Array.isArray(res06.data)) {
        subjectRows = res06.data;
      } else if (res06.error && isMissingSchemaError(res06.error)) {
        const res05 = await sb
          .from('subjects')
          .select('id, grade_id, name, slug, sort, is_hidden, school_id')
          .eq('grade_id', gradeId)
          .order('sort', { ascending: true });
        if (!res05.error && Array.isArray(res05.data)) {
          subjectRows = res05.data;
        } else {
          const fb = await sb
            .from('subjects')
            .select('id, grade_id, name, slug, sort')
            .eq('grade_id', gradeId)
            .order('sort', { ascending: true });
          if (fb.error) subjectQueryFailed = true;
          subjectRows = Array.isArray(fb.data) ? fb.data : [];
        }
      } else if (res06.error) {
        subjectQueryFailed = true;
      }
    } else {
      const fb = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, sort')
        .eq('grade_id', gradeId)
        .order('sort', { ascending: true });
      if (fb.error) subjectQueryFailed = true;
      subjectRows = Array.isArray(fb.data) ? fb.data : [];
    }
    return { subjectRows, subjectQueryFailed };
  })();

  const classSubsPromise =
    has05b && scope.type === 'class' && scope.id
      ? sb.from('class_subjects').select('subject_id').eq('class_id', scope.id)
      : Promise.resolve(null);

  const [, { subjectRows, subjectQueryFailed }, csRes] = await Promise.all([
    gradesPromise,
    subjectsPromise,
    classSubsPromise,
  ]);

  if (!isStillCurrent()) return null;
  // Nếu mạng chập chờn gây lỗi truy vấn, giữ nguyên giao diện môn học hiện có thay vì xóa trắng danh sách môn
  if (subjectQueryFailed && subjectRows.length === 0) {
    if (window.StudyData) window.StudyData.__kvSubjectsLoaded = true;
    window.dispatchEvent(new CustomEvent('kv:subjects-ready', { detail: { count: 0, error: true } }));
    return null;
  }

  let allowedClassSubjectIds = null;
  if (has05b && scope.type === 'class' && scope.id && csRes) {
    if (csRes.error) {
      if (!isMissingSchemaError(csRes.error)) {
        // Không bỏ qua bước lọc theo lớp khi class_subjects lỗi mạng (tránh lộ toàn bộ môn của trường)
        console.warn('[KV_ADAPTER] Lỗi tải danh sách môn của lớp:', csRes.error);
        if (window.StudyData) window.StudyData.__kvSubjectsLoaded = true;
        window.dispatchEvent(new CustomEvent('kv:subjects-ready', { detail: { count: 0, error: true } }));
        return null;
      }
    } else if (Array.isArray(csRes.data)) {
      allowedClassSubjectIds = new Set(csRes.data.map((r) => r.subject_id));
    } else {
      allowedClassSubjectIds = new Set();
    }
  }
  if (!isStillCurrent()) return null;

  const visibleSubjects = filterVisibleSubjects(subjectRows, scope, me, allowedClassSubjectIds);
  const subjectIds = visibleSubjects.map((s) => s.id).filter(Boolean);

  const lessonsBySubject = new Map();
  let publishedBySubject = new Map();
  if (subjectIds.length > 0) {
    const [lessonRes, publishedRes] = await Promise.all([
      fetchLessonsForSubjects(sb, subjectIds),
      fetchPublishedContributionsForScope(sb, subjectIds, scope, has05b, me),
    ]);

    const scopedLessons = filterLessonsForScope(lessonRes, scope);
    for (const les of scopedLessons) {
      if (!lessonsBySubject.has(les.subject_id)) {
        lessonsBySubject.set(les.subject_id, []);
      }
      lessonsBySubject.get(les.subject_id).push(les);
    }
    publishedBySubject = groupPublishedContributions(publishedRes);
  }

  const displayNameById = resolveSubjectDisplayNames(visibleSubjects);
  const classAssignments = [];
  const classHomeroomTeachers = [];
  const classPostsBySubject = new Map();

  if (has05b && scope.type === 'class' && scope.id && subjectIds.length > 0) {
    const fetchPosts = async () => {
      let res = await sb
        .from('class_posts')
        .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, max_attempts, last_reminded_at, contribution_id, state, created_at')
        .eq('class_id', scope.id)
        .eq('state', 'active')
        .in('subject_id', subjectIds)
        .order('created_at', { ascending: false })
        .range(0, 99);
      if (res.error && isMissingSchemaError(res.error)) {
        res = await sb
          .from('class_posts')
          .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
          .eq('class_id', scope.id)
          .eq('state', 'active')
          .in('subject_id', subjectIds)
          .order('created_at', { ascending: false })
          .range(0, 99);
      }
      return res;
    };

    const [teachersRes, postsRes, classRes, contribRes] = await Promise.all([
      sb
        .from('class_subject_teachers')
        .select('class_id, subject_id, teacher_id, profiles(display_name)')
        .eq('class_id', scope.id),
      fetchPosts(),
      sb
        .from('classes')
        .select('id, homeroom_teacher_id')
        .eq('id', scope.id)
        .maybeSingle(),
      sb
        .from('contributions')
        .select(
          'id, subject_id, lesson_id, author_id, kind, scope, class_id, is_class_assignment, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name, is_teacher, role), revisions!revisions_contribution_id_fkey(id, title)'
        )
        .eq('scope', 'class')
        .eq('class_id', scope.id)
        .eq('state', 'active')
        .eq('visibility', 'scope')
        .eq('is_class_assignment', false)
        .in('kind', ['summary', 'artifact'])
        .not('published_revision_id', 'is', null)
        .order('created_at', { ascending: false })
        .range(0, 99),
    ]);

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

    for (const row of teachersRes.data || []) {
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
        classPostsBySubject.set(subId, {
          'ly-thuyet': [],
          'tu-luyen': [],
          'tai-len': [],
        });
      }
      return classPostsBySubject.get(subId);
    };

    const SECTION_LABEL_MAP = {
      'ly-thuyet': { tag: 'Lý thuyết GV', meta: 'Lý thuyết lớp' },
      'tu-luyen': { tag: 'Bài tập GV', meta: 'Bài tập lớp' },
      'tai-len': { tag: 'Tóm tắt GV', meta: 'Tài liệu lớp' },
    };

    const linkedContributionIds = new Set();
    for (const post of postsRes.data || []) {
      if (post.contribution_id) linkedContributionIds.add(post.contribution_id);
      const bucket = ensureBucket(post.subject_id);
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
      const formatted = {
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
      };
      bucket[targetSection].push(formatted);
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

        const isArtifact = c.kind === 'artifact';
        const authorName = c.profiles?.display_name || 'Giáo viên';
        const lessonTitle = c.lessons?.title || '';
        const bucket = ensureBucket(subId);
        bucket['tai-len'].push({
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
        });
      }
    }
  }

  if (!isStillCurrent()) return null;

  return {
    gradeId,
    scopeKey,
    subjects: visibleSubjects,
    displayNameById,
    lessonsBySubject,
    publishedBySubject,
    classAssignments,
    classHomeroomTeachers,
    classPostsBySubject,
  };
}

async function executeLoadForState(seq, sb, me, scope, gradeId, scopeKey, cacheKey) {
  const payload = await fetchStatePayload(sb, me, scope, gradeId, scopeKey, () => seq === loadSeq);
  if (!payload || seq !== loadSeq) return null;

  studyDataCache.set(cacheKey, payload);
  applyPayloadToStudyData(payload);
  return payload;
}

async function fetchLessonsForSubjects(sb, subjectIds) {
  let res = await sb
    .from('lessons')
    .select('id, subject_id, school_id, title, slug, sort')
    .in('subject_id', subjectIds)
    .order('sort', { ascending: true });
  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('lessons')
      .select('id, subject_id, title, slug, sort')
      .in('subject_id', subjectIds)
      .order('sort', { ascending: true });
  }
  return Array.isArray(res.data) ? res.data : [];
}

async function fetchPublishedContributionsForScope(sb, subjectIds, scope, has05b, me) {
  let q = sb
    .from('contributions')
    .select(
      'id, subject_id, lesson_id, author_id, kind, scope, visibility, school_id, class_id, is_class_assignment, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name), revisions!revisions_contribution_id_fkey(id, title, reviewed_at)'
    )
    .in('subject_id', subjectIds)
    .eq('state', 'active')
    .eq('is_class_assignment', false)
    .not('published_revision_id', 'is', null)
    .order('created_at', { ascending: false });

  if (has05b) {
    q = q.eq('scope', scope?.type || 'public');
    if (scope?.type === 'school' && scope.id) q = q.eq('school_id', scope.id);
    if (scope?.type === 'class' && scope.id) q = q.eq('class_id', scope.id);
    if (me?.id) {
      q = q.or(`visibility.eq.scope,and(author_id.eq.${me.id},visibility.in.(unlisted,private))`);
    } else {
      q = q.eq('visibility', 'scope');
    }
  }

  let res = await q.range(0, 499);
  if (res.error && isMissingSchemaError(res.error)) {
    const fb = await sb
      .from('contributions')
      .select(
        'id, subject_id, lesson_id, author_id, kind, scope, school_id, class_id, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name), revisions!revisions_contribution_id_fkey(id, title, reviewed_at)'
      )
      .in('subject_id', subjectIds)
      .eq('state', 'active')
      .not('published_revision_id', 'is', null)
      .order('created_at', { ascending: false })
      .range(0, 499);
    res = fb;
  }

  if (res.error) {
    console.error('[KV_ADAPTER] Lỗi tải danh sách bài đã duyệt:', res.error);
    return [];
  }
  const rows = (Array.isArray(res.data) ? res.data : []).filter((r) => !r?.is_class_assignment);
  if (!rows.length) return rows;

  // Nạp điểm sao trung bình & lượt xem bằng 1 lượt RPC gộp (06p), dự phòng cặp (môn, loại) nếu RPC chưa sẵn sàng
  const scopeIds = rows
    .filter((row) => row?.id && (!row.visibility || row.visibility === 'scope'))
    .map((row) => row.id);

  if (scopeIds.length > 0) {
    const statsById = new Map();
    let batchOk = false;
    try {
      const batchRes = await sb.rpc('list_scope_contribution_stats', {
        p_contributions: scopeIds,
      });
      if (!batchRes.error && Array.isArray(batchRes.data)) {
        batchOk = true;
        for (const card of batchRes.data) {
          if (card?.contribution_id) {
            statsById.set(card.contribution_id, {
              rating_avg: card.rating_avg != null ? Number(card.rating_avg) : null,
              rating_count: Number(card.rating_count || 0),
              my_stars: card.my_stars != null ? Number(card.my_stars) : 0,
              view_count: Number(card.view_count || 0),
            });
          }
        }
      }
    } catch {
      batchOk = false;
    }

    if (!batchOk) {
      const pairMap = new Map();
      for (const row of rows) {
        const subId = row?.subject_id || row?.lessons?.subject_id;
        const kind = row?.kind;
        if (!subId || !kind) continue;
        if (row.visibility && row.visibility !== 'scope') continue;
        const key = `${subId}::${kind}`;
        if (!pairMap.has(key)) pairMap.set(key, { subjectId: subId, kind });
      }
      if (pairMap.size > 0) {
        const pScope = has05b ? scope?.type || 'public' : null;
        const pScopeId = has05b && scope?.type !== 'public' ? scope?.id || null : null;
        const cardResults = await Promise.all(
          Array.from(pairMap.values()).map(({ subjectId, kind }) =>
            Promise.resolve(
              sb.rpc('list_subject_contribution_cards', {
                p_subject: subjectId,
                p_kind: kind,
                p_scope: pScope,
                p_scope_id: pScopeId,
                p_unassigned_only: false,
              })
            ).catch(() => ({ data: null }))
          )
        );
        for (const r of cardResults) {
          if (!r?.error && Array.isArray(r?.data)) {
            for (const card of r.data) {
              if (card?.contribution_id) {
                statsById.set(card.contribution_id, {
                  rating_avg: card.rating_avg != null ? Number(card.rating_avg) : null,
                  rating_count: Number(card.rating_count || 0),
                  my_stars: card.my_stars != null ? Number(card.my_stars) : 0,
                  view_count: Number(card.view_count || 0),
                });
              }
            }
          }
        }
      }
    }

    if (statsById.size > 0) {
      for (const row of rows) {
        const st = statsById.get(row.id);
        if (st) {
          row.rating_avg = st.rating_avg;
          row.rating_count = st.rating_count;
          row.my_stars = st.my_stars;
          row.view_count = st.view_count;
        }
      }
    }
  }

  return rows;
}

function handleScopeChanged() {
  if (!getMe()) return;
  loadForCurrentState({ reason: 'scope' });
}

export function getSubjectRecord(subjectName) {
  return window.StudyData?.SUBJECTS?.[subjectName] || null;
}

export function initStudyDataAdapter() {
  clearDemoAssignments();
  installSectionItemsHook();
  // Nếu 3D/2D đã mount sớm (chuyển giao diện qua handoff), báo ngay để bảng chi tiết đang mở dùng hook mới
  window.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed', { detail: { type: 'hook-installed' } }));

  onMeChange((me) => {
    studyDataCache.clear();
    if (!me) {
      gradesSynced = false;
      cancelPendingCoalescedLoads();
      if (activeLoadSeq > 0) {
        const cancelledSeq = ++loadSeq;
        activeLoadSeq = 0;
        window.dispatchEvent(
          new CustomEvent('kv:subjects-load-end', {
            detail: { reason: 'logout', seq: cancelledSeq, gradeId: getEffectiveGrade(), scopeKey: getScopeKey(getScope()) },
          })
        );
      }
      return;
    }
    loadForCurrentState({ force: true, reason: 'me' });
  });

  onScopeChange(handleScopeChanged);

  window.addEventListener('kv:gradechange', (e) => {
    const g = Number(e?.detail?.grade);
    if ([10, 11, 12].includes(g)) {
      setSelectedGrade(g);
    }
  });

  window.KV_ADAPTER = {
    getEffectiveGrade,
    setSelectedGrade,
    invalidateDataCache,
    isLoading: () => activeLoadSeq > 0,
    reload: () => loadForCurrentState({ force: true }),
    getSubjectRecord,
  };

  if (getMe()) {
    loadForCurrentState({ force: true });
  }
}
