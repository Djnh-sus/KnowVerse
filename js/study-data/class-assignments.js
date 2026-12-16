/**
 * js/study-data/class-assignments.js
 * Phân quyền Giáo viên bộ môn / Giáo viên chủ nhiệm theo Lớp, quản lý mục bài học theo lớp
 * và định dạng danh sách mục cho 3 phân hệ (Lý thuyết, Luyện tập, Tóm tắt & Công thức).
 */
(function (global) {
  'use strict';

  const classAssignmentListeners = new Set();
  const classSubjectAssignments = new Map();
  const classHomeroomTeachers = new Map();

  function normalizeClassToken(val) {
    return String(val || '')
      .trim()
      .replace(/^lớp\s+/i, '')
      .toLowerCase();
  }

  function extractClassSpec(classRef) {
    if (!classRef) return null;
    if (typeof classRef === 'string') {
      const clean = classRef.trim();
      if (!clean) return null;
      return { id: normalizeClassToken(clean), name: clean };
    }
    if (typeof classRef === 'object') {
      const rawId = classRef.id != null ? String(classRef.id).trim() : '';
      const rawName = String(classRef.name || classRef.label || '').trim();
      if (!rawId && !rawName) return null;
      return {
        id: rawId ? rawId.toLowerCase() : normalizeClassToken(rawName),
        name: rawName || rawId,
      };
    }
    return null;
  }

  function findAssignmentEntry(classRef, subjectName) {
    const spec = extractClassSpec(classRef);
    const sub = String(subjectName || '').trim();
    if (!spec || !sub) return null;

    const directKey = `${spec.id}::${sub}`;
    if (classSubjectAssignments.has(directKey)) {
      return classSubjectAssignments.get(directKey);
    }
    const nameToken = normalizeClassToken(spec.name);
    if (!nameToken) return null;
    for (const entry of classSubjectAssignments.values()) {
      if (entry.subjectName === sub && normalizeClassToken(entry.className) === nameToken) {
        return entry;
      }
    }
    return null;
  }

  function findHomeroomEntry(classRef) {
    const spec = extractClassSpec(classRef);
    if (!spec) return null;
    if (classHomeroomTeachers.has(spec.id)) {
      return classHomeroomTeachers.get(spec.id);
    }
    const nameToken = normalizeClassToken(spec.name);
    if (!nameToken) return null;
    for (const entry of classHomeroomTeachers.values()) {
      if (normalizeClassToken(entry.className) === nameToken) {
        return entry;
      }
    }
    return null;
  }

  function getClassSubjectAssignments() {
    return Array.from(classSubjectAssignments.values()).map((entry) => ({
      classId: entry.classId,
      className: entry.className,
      subjectName: entry.subjectName,
      teacherId: entry.teacherId,
      teacherName: entry.teacherName,
    }));
  }

  function emitClassAssignmentsChange(detail = {}) {
    const payload = {
      ...detail,
      assignments: getClassSubjectAssignments(),
    };
    for (const fn of classAssignmentListeners) {
      try {
        fn(payload);
      } catch (err) {
        console.error('[StudyData] onClassAssignmentsChange listener error:', err);
      }
    }
    try {
      global.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed', { detail: payload }));
    } catch (_) {
      // Bỏ qua nếu môi trường không hỗ trợ CustomEvent
    }
  }

  function assignClassSubjectTeacher(classRef, subjectName, teacherInfo = {}, options = {}) {
    const spec = extractClassSpec(classRef);
    const sub = String(subjectName || '').trim();
    if (!spec || !sub) return false;

    const existing = findAssignmentEntry(spec, sub);
    const key = existing ? existing.key : `${spec.id}::${sub}`;
    const prevItems = existing ? existing.items : { 'ly-thuyet': [], 'tu-luyen': [], 'tai-len': [] };

    const entry = {
      key,
      classId: spec.id,
      className: spec.name,
      subjectName: sub,
      teacherId: teacherInfo?.teacherId != null
        ? String(teacherInfo.teacherId)
        : (teacherInfo?.id != null ? String(teacherInfo.id) : null),
      teacherName: String(teacherInfo?.teacherName || teacherInfo?.name || 'Giáo viên bộ môn').trim() || 'Giáo viên bộ môn',
      items: {
        'ly-thuyet': Array.isArray(teacherInfo?.lessons) ? [...teacherInfo.lessons] : prevItems['ly-thuyet'],
        'tu-luyen': Array.isArray(teacherInfo?.quizzes) ? [...teacherInfo.quizzes] : prevItems['tu-luyen'],
        'tai-len': Array.isArray(teacherInfo?.summaries) ? [...teacherInfo.summaries] : prevItems['tai-len'],
      },
    };
    classSubjectAssignments.set(key, entry);
    if (!options.silent) {
      emitClassAssignmentsChange({ type: 'assign', classId: entry.classId, className: entry.className, subjectName: sub });
    }
    return true;
  }

  function unassignClassSubjectTeacher(classRef, subjectName, options = {}) {
    const existing = findAssignmentEntry(classRef, subjectName);
    if (!existing) return false;
    classSubjectAssignments.delete(existing.key);
    if (!options.silent) {
      emitClassAssignmentsChange({
        type: 'unassign',
        classId: existing.classId,
        className: existing.className,
        subjectName: existing.subjectName,
      });
    }
    return true;
  }

  function setClassSubjectAssignments(entries = [], options = {}) {
    classSubjectAssignments.clear();
    if (Array.isArray(entries)) {
      entries.forEach((item) => {
        if (!item) return;
        assignClassSubjectTeacher(
          { id: item.classId || item.id, name: item.className || item.name },
          item.subjectName || item.subject,
          item,
          { silent: true }
        );
      });
    }
    if (!options.silent) {
      emitClassAssignmentsChange({ type: 'reset' });
    }
    return true;
  }

  function getClassSubjectAssignment(classRef, subjectName) {
    const entry = findAssignmentEntry(classRef, subjectName);
    if (!entry) return null;
    return {
      classId: entry.classId,
      className: entry.className,
      subjectName: entry.subjectName,
      teacherId: entry.teacherId,
      teacherName: entry.teacherName,
    };
  }

  function setClassHomeroomTeachers(entries = [], options = {}) {
    classHomeroomTeachers.clear();
    if (Array.isArray(entries)) {
      entries.forEach((item) => {
        if (!item) return;
        const spec = extractClassSpec({ id: item.classId || item.id, name: item.className || item.name });
        const teacherId = item.teacherId != null ? String(item.teacherId).trim() : '';
        if (!spec || !teacherId) return;
        classHomeroomTeachers.set(spec.id, {
          classId: spec.id,
          className: spec.name,
          teacherId,
        });
      });
    }
    if (!options.silent) {
      emitClassAssignmentsChange({ type: 'homeroom-reset' });
    }
    return true;
  }

  function getClassHomeroomTeacher(classRef) {
    const entry = findHomeroomEntry(classRef);
    if (!entry) return null;
    return {
      classId: entry.classId,
      className: entry.className,
      teacherId: entry.teacherId,
    };
  }

  function hasAssignedTeacher(classRef, subjectName) {
    return Boolean(findAssignmentEntry(classRef, subjectName));
  }

  function canManageTeacherContent(classRef, subjectName, user) {
    const spec = extractClassSpec(classRef);
    const sub = String(subjectName || '').trim();
    if (!spec || !sub || !user) return false;
    if (user.role === 'admin') return true;
    const entry = findAssignmentEntry(spec, sub);
    if (entry && user.id && entry.teacherId && String(user.id) === String(entry.teacherId)) return true;
    const homeroom = findHomeroomEntry(spec);
    if (homeroom && user.id && homeroom.teacherId && String(user.id) === String(homeroom.teacherId)) return true;
    if (Array.isArray(user.teachingAssignments)) {
      return user.teachingAssignments.some((a) => {
        const subOk = String(a?.subjectName || a?.subject || '').trim() === sub;
        const clsOk =
          (a?.classId && String(a.classId).toLowerCase() === spec.id) ||
          (a?.className && normalizeClassToken(a.className) === normalizeClassToken(spec.name));
        return subOk && clsOk;
      });
    }
    return false;
  }

  function setTeacherSectionItems(classRef, subjectName, sectionKey, list = [], options = {}) {
    const entry = findAssignmentEntry(classRef, subjectName);
    if (!entry || !Object.prototype.hasOwnProperty.call(entry.items, sectionKey)) return false;
    entry.items[sectionKey] = Array.isArray(list) ? [...list] : [];
    if (!options.silent) {
      emitClassAssignmentsChange({
        type: 'items',
        classId: entry.classId,
        className: entry.className,
        subjectName: entry.subjectName,
        sectionKey,
      });
    }
    return true;
  }

  function onClassAssignmentsChange(listener) {
    if (typeof listener !== 'function') return () => {};
    classAssignmentListeners.add(listener);
    return () => {
      classAssignmentListeners.delete(listener);
    };
  }

  function formatSectionList(rawList, subjectName, sectionKey, isTeacher = false) {
    const list = Array.isArray(rawList) ? rawList : [];
    if (sectionKey === 'ly-thuyet') {
      return list.map((name, i) => ({
        index: i + 1,
        title: typeof name === 'string' ? `Bài ${i + 1}: ${name}` : (name?.title || `Bài ${i + 1}`),
        meta: (typeof name === 'object' && name?.meta) || (isTeacher ? `Môn ${subjectName} · Giáo viên giao` : `Môn ${subjectName} · Lý thuyết`),
        tag: (typeof name === 'object' && name?.tag) || (isTeacher ? 'Lớp học' : 'Bài học'),
        action: (typeof name === 'object' && name?.action) || 'Đọc bài ↗',
      }));
    }
    if (sectionKey === 'tu-luyen') {
      return list.map((q, i) => ({
        index: i + 1,
        title: typeof q === 'string' ? q : (q?.title || `Bài tập ${i + 1}`),
        meta: (typeof q === 'object' && q?.meta) || (isTeacher ? `Môn ${subjectName} · Bài tập lớp` : `Môn ${subjectName} · Luyện tập`),
        tag: (typeof q === 'object' && q?.tag) || (isTeacher ? 'Bài tập lớp' : 'Bộ đề'),
        action: (typeof q === 'object' && q?.action) || 'Làm bài →',
      }));
    }
    return list.map((s, i) => ({
      index: i + 1,
      title: typeof s === 'string' ? s : (s?.title || `Tài liệu ${i + 1}`),
      meta: (typeof s === 'object' && s?.meta) || (isTeacher ? `Môn ${subjectName} · Giáo viên gửi` : `Môn ${subjectName} · Tóm tắt`),
      tag: (typeof s === 'object' && s?.tag) || (isTeacher ? 'Lớp học' : 'Tóm tắt'),
      action: (typeof s === 'object' && s?.action) || 'Mở xem ↗',
    }));
  }

  function resolveSectionItems(subjectsMap, subjectName, sectionKey, options = {}) {
    const info = subjectsMap?.[subjectName];
    if (!info) return [];
    if (options && options.source === 'teacher') {
      const entry = findAssignmentEntry(options.classInfo, subjectName);
      if (!entry) return [];
      return formatSectionList(entry.items[sectionKey], subjectName, sectionKey, true);
    }
    if (sectionKey === 'ly-thuyet') {
      return formatSectionList(info.lessons, subjectName, sectionKey, false);
    }
    if (sectionKey === 'tu-luyen') {
      return formatSectionList(info.quizzes, subjectName, sectionKey, false);
    }
    return formatSectionList(info.summaries, subjectName, sectionKey, false);
  }

  // Dữ liệu phân quyền giáo viên bộ môn mẫu cho Lớp 12A2 (dự phòng khi chạy file:/// không có Supabase)
  setClassSubjectAssignments(
    [
      { classId: 'demo-12a2', className: '12A2', subjectName: 'Toán', teacherId: 'demo-gv-toan', teacherName: 'Cô Nguyễn Lan' },
      { classId: 'demo-12a2', className: '12A2', subjectName: 'Lý', teacherId: 'demo-gv-ly', teacherName: 'Thầy Trần Minh' },
      { classId: 'demo-12a2', className: '12A2', subjectName: 'Sinh', teacherId: 'demo-gv-sinh', teacherName: 'Cô Lê Thảo' },
    ],
    { silent: true }
  );

  global.KVStudyClassAssignments = {
    normalizeClassToken,
    extractClassSpec,
    findAssignmentEntry,
    assignClassSubjectTeacher,
    unassignClassSubjectTeacher,
    setClassSubjectAssignments,
    getClassSubjectAssignment,
    getClassSubjectAssignments,
    setClassHomeroomTeachers,
    getClassHomeroomTeacher,
    hasAssignedTeacher,
    canManageTeacherContent,
    setTeacherSectionItems,
    onClassAssignmentsChange,
    formatSectionList,
    resolveSectionItems,
  };
})(window);
