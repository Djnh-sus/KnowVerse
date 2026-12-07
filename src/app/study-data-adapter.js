// src/app/study-data-adapter.js — Nạp Khối / Môn / Bài học / Bài tập lớp từ Supabase vào window.StudyData cho cả 3D & Nhẹ.
import { getMe, onMeChange } from './session.js';
import { getScope, getScopeKey, onScopeChange } from './scope.js';
import { probeSchema05b, isMissingSchemaError } from './capabilities.js';
import {
  filterLessonsForScope,
  buildEmptySectionBuckets,
  groupPublishedContributions,
  buildContributionSectionItem,
  buildQuizHeaderActions,
} from './lesson-filters.js';
import { formatDate } from '../ui/dom.js';

// Lưu cấu hình gốc (màu exact2d, icon, vệ tinh) của 5 môn mặc định trước khi thay dữ liệu động
const BASE_SUBJECT_SEEDS = new Map();
const dataCache = new Map();
const subjectMetaStore = new Map();
let currentGrade = 12;
let loadSeq = 0;

function captureBaseSubjectSeeds() {
  const SD = window.StudyData;
  if (!SD || BASE_SUBJECT_SEEDS.size > 0) return;
  for (const [name, info] of Object.entries(SD.SUBJECTS || {})) {
    BASE_SUBJECT_SEEDS.set(name, {
      paletteKey: info.paletteKey,
      colors: info.colors ? { ...info.colors } : { light: info.accent, dark: info.accentDark },
      icon: info.icon || null,
      deco: Array.isArray(info.deco) ? [...info.deco] : undefined,
      satellites: Array.isArray(info.satellites) ? info.satellites.map((s) => ({ ...s })) : undefined,
    });
  }
  // Xóa dữ liệu giáo viên mẫu demo-12a2 để dùng dữ liệu thật từ DB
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
  loadForCurrentState();
}

export function invalidateDataCache() {
  dataCache.clear();
}

async function syncGradesFromDb(sb) {
  const SD = window.StudyData;
  if (!sb || !SD || !Array.isArray(SD.GRADES)) return;
  const { data, error } = await sb.from('grades').select('id, name, is_open').order('id');
  if (error || !Array.isArray(data) || !data.length) return;
  for (const row of data) {
    const target = SD.GRADES.find((g) => g.grade === Number(row.id));
    if (target) {
      target.active = Boolean(row.is_open);
      target.status = row.is_open ? 'Đang mở' : 'Sắp mở';
    }
  }
}

function filterVisibleSubjects(rows, scope, me) {
  return rows.filter((s) => {
    if (!s) return false;
    // Ẩn môn is_hidden với người dùng thường
    if (s.is_hidden) {
      const canSeeHidden =
        me?.isAdmin || (s.school_id && me?.managedSchoolIds?.includes(s.school_id));
      if (!canSeeHidden) return false;
    }
    // Môn riêng của trường: chỉ hiện khi đang chọn phạm vi Trường đó hoặc Lớp thuộc trường đó
    if (s.school_id) {
      if (scope.type === 'school' && scope.id === s.school_id) return true;
      if (scope.type === 'class' && scope.schoolId === s.school_id) return true;
      return false;
    }
    return true;
  });
}

function resolveSubjectDisplayNames(subjects) {
  // Ưu tiên môn hệ thống trước môn riêng của trường để giữ nguyên tên gốc của môn hệ thống
  const ordered = [...subjects].sort((a, b) => {
    const aCustom = a.school_id ? 1 : 0;
    const bCustom = b.school_id ? 1 : 0;
    if (aCustom !== bCustom) return aCustom - bCustom;
    return Number(a.sort ?? 0) - Number(b.sort ?? 0);
  });

  const usedLower = new Set();
  const nameById = new Map();

  for (let idx = 0; idx < ordered.length; idx += 1) {
    const sub = ordered[idx];
    const baseName = String(sub.name || '').trim() || `Môn ${idx + 1}`;
    let displayName = baseName;
    if (usedLower.has(displayName.toLowerCase())) {
      if (sub.school_id) {
        const schoolCandidate = `${baseName} (Trường)`;
        displayName = !usedLower.has(schoolCandidate.toLowerCase())
          ? schoolCandidate
          : `${baseName} (${sub.slug || idx + 1})`;
      } else {
        displayName = `${baseName} (${sub.slug || idx + 1})`;
      }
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
    const isFrozenSeed = !sub.school_id && BASE_SUBJECT_SEEDS.has(sub.name);
    const base = isFrozenSeed ? BASE_SUBJECT_SEEDS.get(sub.name) || {} : {};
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
      ...base,
      id: sub.id,
      gradeId: sub.grade_id,
      name: displayName,
      slug: sub.slug,
      sort: sub.sort ?? idx + 1,
      count: totalPublished,
      lessons: publishedBySection['ly-thuyet'].map((p) => p.title),
      quizzes: publishedBySection['tu-luyen'].map((p) => p.title),
      summaries: publishedBySection['tai-len'].map((p) => p.title),
    };
    // Giữ nguyên tuyệt đối bảng màu exact2d đã đóng băng cho 5 môn mặc định (Toán, Lý, Hóa, Sinh, Tin);
    // các môn mới (môn riêng của trường / môn hệ thống mới) nhận màu tùy chỉnh từ DB nếu có
    if (!isFrozenSeed) {
      if (sub.color_light) cfg.color_light = sub.color_light;
      if (sub.color_dark) cfg.color_dark = sub.color_dark;
      if (sub.icon_key) cfg.icon_key = sub.icon_key;
    }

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

  SD.setSubjects(subjectConfigs.map((x) => x.cfg));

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

export async function loadForCurrentState(options = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) return null;

  const scope = getScope();
  const gradeId = getEffectiveGrade();
  const scopeKey = getScopeKey(scope);
  const cacheKey = `${gradeId}::${scopeKey}`;

  if (!options.force && dataCache.has(cacheKey)) {
    const cached = dataCache.get(cacheKey);
    applyPayloadToStudyData(cached);
    return cached;
  }

  const seq = ++loadSeq;
  const has05b = await probeSchema05b(sb);

  await syncGradesFromDb(sb);

  let subjectRows = [];
  let subjectQueryFailed = false;
  if (has05b) {
    // Thử đọc cả 3 cột màu & icon của 06a (color_light, color_dark, icon_key); nếu DB chưa chạy 06a thì fallback sang 05b
    const res06 = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, sort, is_hidden, school_id, color_light, color_dark, icon_key')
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

  if (seq !== loadSeq) return null;
  // Nếu mạng chập chờn gây lỗi truy vấn, giữ nguyên giao diện môn học hiện có thay vì xóa trắng danh sách môn
  if (subjectQueryFailed && subjectRows.length === 0) return null;

  const visibleSubjects = filterVisibleSubjects(subjectRows, scope, me);
  const subjectIds = visibleSubjects.map((s) => s.id).filter(Boolean);

  const lessonsBySubject = new Map();
  let publishedBySubject = new Map();
  if (subjectIds.length > 0) {
    const [lessonRes, publishedRes] = await Promise.all([
      fetchLessonsForSubjects(sb, subjectIds),
      fetchPublishedContributionsForScope(sb, subjectIds, scope, has05b),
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
        .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
        .eq('class_id', scope.id)
        .eq('state', 'active')
        .in('subject_id', subjectIds)
        .order('created_at', { ascending: false })
        .range(0, 99);
      if (res.error && isMissingSchemaError(res.error)) {
        res = await sb
          .from('class_posts')
          .select('id, class_id, subject_id, author_id, kind, title, body, due_at, contribution_id, state, created_at')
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
          'id, subject_id, lesson_id, author_id, kind, scope, class_id, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name, is_teacher, role), revisions!revisions_contribution_id_fkey(id, title)'
        )
        .eq('scope', 'class')
        .eq('class_id', scope.id)
        .eq('state', 'active')
        .eq('visibility', 'scope')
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
      const secLabels = SECTION_LABEL_MAP[targetSection];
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
          title: pubRev.title || 'Tài liệu giáo viên',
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
              title: pubRev.title || 'Tài liệu giáo viên',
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

  if (seq !== loadSeq) return null;

  const payload = {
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

  dataCache.set(cacheKey, payload);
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

async function fetchPublishedContributionsForScope(sb, subjectIds, scope, has05b) {
  let q = sb
    .from('contributions')
    .select(
      'id, subject_id, lesson_id, author_id, kind, scope, school_id, class_id, published_revision_id, created_at, lessons(id, title, subject_id), profiles!contributions_author_id_fkey(display_name), revisions!revisions_contribution_id_fkey(id, title, reviewed_at)'
    )
    .in('subject_id', subjectIds)
    .eq('state', 'active')
    .not('published_revision_id', 'is', null)
    .order('created_at', { ascending: false });

  if (has05b) {
    q = q.eq('visibility', 'scope').eq('scope', scope?.type || 'public');
    if (scope?.type === 'school' && scope.id) q = q.eq('school_id', scope.id);
    if (scope?.type === 'class' && scope.id) q = q.eq('class_id', scope.id);
  }

  const res = await q.range(0, 499);
  if (res.error) {
    console.error('[KV_ADAPTER] Lỗi tải danh sách bài đã duyệt:', res.error);
    return [];
  }
  return Array.isArray(res.data) ? res.data : [];
}

function handleScopeChanged() {
  if (!getMe()) return;
  const key = `${getEffectiveGrade()}::${getScopeKey(getScope())}`;
  if (dataCache.has(key)) {
    applyPayloadToStudyData(dataCache.get(key));
  }
  loadForCurrentState({ force: true });
}

export function getSubjectRecord(subjectName) {
  return window.StudyData?.SUBJECTS?.[subjectName] || null;
}

export function initStudyDataAdapter() {
  captureBaseSubjectSeeds();
  installSectionItemsHook();
  // Nếu 3D/2D đã mount sớm (chuyển giao diện qua handoff), báo ngay để bảng chi tiết đang mở dùng hook mới
  window.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed', { detail: { type: 'hook-installed' } }));

  onMeChange((me) => {
    invalidateDataCache();
    if (!me) return;
    loadForCurrentState({ force: true });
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
    reload: () => loadForCurrentState({ force: true }),
    getSubjectRecord,
  };

  if (getMe()) {
    loadForCurrentState({ force: true });
  }
}
