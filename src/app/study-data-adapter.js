// src/app/study-data-adapter.js — Điều phối nạp Khối / Môn / Bài học / Bài tập lớp từ Supabase vào window.StudyData (SWR + coalesce 16ms).
import { getMe, onMeChange } from './session.js';
import { getScope, getScopeKey, onScopeChange } from './scope.js';
import { createScopedCache } from './data-cache.js';
import { probeSchema05b } from './capabilities.js';
import { groupPublishedContributions } from './lesson-filters.js';
import {
  syncGradesFromDb,
  resetGradesSyncCache,
  fetchSubjectsForScope,
  fetchClassSubjectsSafe,
  fetchLessonsForSubjects,
  fetchPublishedContributionsForScope,
  fetchClassPostsForScope,
} from './study-data/queries.js';
import {
  filterVisibleSubjects,
  resolveSubjectDisplayNames,
  groupLessonsBySubject,
  transformClassScopeData,
} from './study-data/transform.js';
import {
  clearDemoAssignments,
  installSectionItemsHook,
  applyPayloadToStudyData,
} from './study-data/bridge.js';

const STUDY_DATA_TTL_MS = 5 * 60 * 1000;
const LOAD_COALESCE_MS = 16;
const studyDataCache = createScopedCache('study-data', {
  maxEntries: 4,
  ttlMs: STUDY_DATA_TTL_MS,
});

let currentGrade = 12;
let loadSeq = 0;
let activeLoadSeq = 0;
let coalescedTimer = 0;
let coalescedOpts = null;
let coalescedWaiters = [];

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
  resetGradesSyncCache();
}

export function getSubjectRecord(subjectName) {
  return window.StudyData?.SUBJECTS?.[subjectName] || null;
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
    cancelPendingCoalescedLoads();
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

async function fetchStatePayload(sb, me, scope, gradeId, scopeKey, isStillCurrent = () => true) {
  const has05b = await probeSchema05b(sb);

  const [, { subjectRows, subjectQueryFailed }, classSubsRes] = await Promise.all([
    syncGradesFromDb(sb),
    fetchSubjectsForScope(sb, gradeId, has05b),
    fetchClassSubjectsSafe(sb, scope, has05b),
  ]);

  if (!isStillCurrent()) return null;
  // Giữ nguyên giao diện môn học hiện có nếu mạng lỗi hoặc fail-closed class_subjects (tránh lộ môn của trường)
  if ((subjectQueryFailed && subjectRows.length === 0) || !classSubsRes.ok) {
    if (window.StudyData) window.StudyData.__kvSubjectsLoaded = true;
    window.dispatchEvent(new CustomEvent('kv:subjects-ready', { detail: { count: 0, error: true } }));
    return null;
  }

  const visibleSubjects = filterVisibleSubjects(subjectRows, scope, me, classSubsRes.allowedClassSubjectIds);
  const subjectIds = visibleSubjects.map((s) => s.id).filter(Boolean);

  let lessonsBySubject = new Map();
  let publishedBySubject = new Map();
  if (subjectIds.length > 0) {
    const [lessonRows, publishedRows] = await Promise.all([
      fetchLessonsForSubjects(sb, subjectIds),
      fetchPublishedContributionsForScope(sb, subjectIds, scope, has05b, me),
    ]);
    lessonsBySubject = groupLessonsBySubject(lessonRows, scope);
    publishedBySubject = groupPublishedContributions(publishedRows);
  }

  const displayNameById = resolveSubjectDisplayNames(visibleSubjects);
  const rawClassData = await fetchClassPostsForScope(sb, scope, subjectIds, has05b);
  if (!isStillCurrent()) return null;

  const { classAssignments, classHomeroomTeachers, classPostsBySubject } = transformClassScopeData({
    scope,
    me,
    visibleSubjects,
    displayNameById,
    rawClassData,
  });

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
  window.dispatchEvent(new CustomEvent('kv:subjects-loading', { detail: { reason, seq, gradeId, scopeKey } }));
  try {
    const payload = await fetchStatePayload(sb, me, scope, gradeId, scopeKey, () => seq === loadSeq);
    if (!payload || seq !== loadSeq) return null;
    studyDataCache.set(cacheKey, payload);
    applyPayloadToStudyData(payload);
    return payload;
  } finally {
    if (activeLoadSeq === seq) {
      activeLoadSeq = 0;
      window.dispatchEvent(new CustomEvent('kv:subjects-load-end', { detail: { reason, seq, gradeId, scopeKey } }));
    }
  }
}

export function initStudyDataAdapter() {
  clearDemoAssignments();
  installSectionItemsHook(getEffectiveGrade);
  // Nếu 3D/2D đã mount sớm (chuyển giao diện qua handoff), báo ngay để bảng chi tiết đang mở dùng hook mới
  window.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed', { detail: { type: 'hook-installed' } }));

  onMeChange((me) => {
    studyDataCache.clear();
    if (!me) {
      resetGradesSyncCache();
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

  onScopeChange(() => {
    if (!getMe()) return;
    loadForCurrentState({ reason: 'scope' });
  });

  window.addEventListener('kv:gradechange', (e) => {
    const g = Number(e?.detail?.grade);
    if ([10, 11, 12].includes(g)) setSelectedGrade(g);
  });

  window.KV_ADAPTER = {
    getEffectiveGrade,
    setSelectedGrade,
    invalidateDataCache,
    isLoading: () => activeLoadSeq > 0,
    reload: () => loadForCurrentState({ force: true }),
    getSubjectRecord,
  };

  if (getMe()) loadForCurrentState({ force: true });
}
