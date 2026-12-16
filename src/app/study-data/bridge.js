// src/app/study-data/bridge.js — Cầu nối dữ liệu sang window.StudyData (gắn hook getSectionItems & nạp payload).
import {
  buildEmptySectionBuckets,
  buildContributionSectionItem,
  buildQuizHeaderActions,
} from '../lesson-filters.js';
import { formatDate } from '../../ui/dom.js';
import { buildSubjectConfigs } from './transform.js';

const subjectMetaStore = new Map();

export function clearDemoAssignments() {
  const SD = typeof window !== 'undefined' ? window.StudyData : null;
  if (!SD) return;
  SD.setClassSubjectAssignments?.([], { silent: true });
}

export function installSectionItemsHook(getEffectiveGrade) {
  const SD = typeof window !== 'undefined' ? window.StudyData : null;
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

export function applyPayloadToStudyData(payload) {
  const SD = typeof window !== 'undefined' ? window.StudyData : null;
  if (!SD) return;

  SD.setClassSubjectAssignments?.(payload.classAssignments || [], { silent: true });
  SD.setClassHomeroomTeachers?.(payload.classHomeroomTeachers || [], { silent: true });

  const subjectConfigs = buildSubjectConfigs(payload);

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
    if (!target) continue;
    target.id = item.raw.id;
    target.gradeId = item.raw.grade_id;
    target.schoolId = item.raw.school_id || null;
    target.isHidden = Boolean(item.raw.is_hidden);
    target.dbLessons = item.dbLessons;
    target.publishedBySection = item.publishedBySection;
    target.teacherPosts = item.teacherPosts;
  }

  window.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed', { detail: { type: 'adapter' } }));
  window.dispatchEvent(
    new CustomEvent('kv:data', {
      detail: { gradeId: payload.gradeId, scopeKey: payload.scopeKey },
    })
  );
}
