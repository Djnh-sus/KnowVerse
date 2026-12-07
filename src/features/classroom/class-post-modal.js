// src/features/classroom/class-post-modal.js — Wrapper tương thích, chuyển toàn bộ luồng Tạo/Sửa bài giao lớp sang trình đăng bài thống nhất.
import { openCreateContributionModal } from '../editor/editor-modal.js';
import { getScope } from '../../app/scope.js';
import { showToast } from '../../ui/toast.js';

export function openClassPostModal({
  classId = null,
  subjectId = null,
  subjectName = '',
  subjectGradeId = null,
  sectionKey = null,
  lockSubject = false,
  availableSubjects = [],
  managedClasses = null,
  post = null,
  onSaved = null,
} = {}) {
  const scope = getScope();
  const resolvedClassId = classId || (scope.type === 'class' ? scope.id : null);
  if (!resolvedClassId && !post?.class_id) {
    showToast('Vui lòng chọn phạm vi Lớp trước khi giao bài cho lớp.');
    return;
  }

  const activeSubjectId = post?.subject_id || subjectId || availableSubjects[0]?.id || null;
  const resolvedSubName =
    subjectName ||
    availableSubjects.find((s) => s.id === activeSubjectId)?.name ||
    '';

  const defaultKind =
    sectionKey === 'tu-luyen'
      ? 'quiz'
      : sectionKey === 'tai-len'
        ? 'summary'
        : 'knowledge';

  openCreateContributionModal({
    teacherAssignMode: true,
    classId: post?.class_id || resolvedClassId,
    defaultClassId: post?.class_id || resolvedClassId,
    defaultScope: 'class',
    subjectId: activeSubjectId,
    subjectName: resolvedSubName,
    gradeId: subjectGradeId || null,
    defaultKind,
    assignSection: sectionKey || post?.section || null,
    lockSubject: Boolean(lockSubject && activeSubjectId),
    lockKind: false,
    managedClasses,
    editClassPost: post || null,
    initialTitle: post?.title || '',
    initialBody: post?.body || null,
    onSaved,
  });
}
