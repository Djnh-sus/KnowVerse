// src/features/shared/class-subject-teacher-control.js — Điều khiển chọn giáo viên bộ môn theo lớp dùng chung.
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { renderSubjectSquareSwatch } from '../admin/subject-ui-parts.js';
import { createCustomSelect, buildTeacherSelectConfig } from '../../ui/select.js';
import { h } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

/**
 * Tạo dropdown chọn GV bộ môn cho 1 cặp (lớp, môn) gắn sẵn RPC `set_class_subject_teacher`
 * và tự động hoàn tác lựa chọn khi có lỗi.
 */
export function createClassSubjectTeacherSelect({
  sb,
  classId,
  className = '',
  subjectId,
  subjectName = 'Môn học',
  teachers = [],
  initialTeacherId = '',
  disabled = false,
  ariaLabel = null,
  style = null,
  toastAssigned = null,
  toastRemoved = null,
  onChanged = null,
} = {}) {
  let currentTeacher = initialTeacherId || '';
  const makeCfg = (tid) => buildTeacherSelectConfig(teachers, tid);

  const selCtrl = createCustomSelect({
    ...makeCfg(currentTeacher),
    ariaLabel: ariaLabel || `GV môn ${subjectName}${className ? ` lớp ${className}` : ''}`,
    style: style || { width: '164px', minWidth: '150px', maxWidth: '176px', minHeight: '36px' },
    disabled: Boolean(disabled),
    onChange: async (nextVal) => {
      const val = nextVal || null;
      const { error } = await sb.rpc('set_class_subject_teacher', {
        p_class: classId,
        p_subject: subjectId,
        p_teacher: val,
      });
      if (error) {
        showToast(translateError(error));
        const rev = makeCfg(currentTeacher);
        selCtrl.setOptions(rev.options, rev.value);
        return;
      }
      currentTeacher = nextVal || '';
      const nxt = makeCfg(currentTeacher);
      selCtrl.setOptions(nxt.options, nxt.value);
      const assignedMsg =
        toastAssigned ||
        `Đã gán giáo viên môn ${subjectName}${className ? ` cho lớp ${className}` : ''}.`;
      const removedMsg =
        toastRemoved ||
        `Đã gỡ giáo viên môn ${subjectName}${className ? ` khỏi lớp ${className}` : ''}.`;
      showToast(val ? assignedMsg : removedMsg);
      await refreshSession().catch(() => {});
      onChanged?.(currentTeacher);
    },
  });

  return {
    element: selCtrl.element,
    getValue: () => currentTeacher,
    setValue(nextTeacherId) {
      currentTeacher = nextTeacherId || '';
      const cfg = makeCfg(currentTeacher);
      selCtrl.setOptions(cfg.options, cfg.value);
    },
    destroy: () => selCtrl.destroy(),
  };
}

/**
 * Dựng 1 dòng phân công GV bộ môn theo lớp (tên môn + chấm màu tùy chọn + bộ chọn GV + nút bổ sung).
 */
export function buildClassSubjectTeacherRow({
  sb,
  cls,
  sub,
  teachers = [],
  teacherId = '',
  disabled = false,
  showSwatch = true,
  selectStyle = null,
  toastAssigned = null,
  toastRemoved = null,
  extraActions = [],
  onChanged = null,
} = {}) {
  const displayName = sub.full_name || sub.name;
  const ctrl = createClassSubjectTeacherSelect({
    sb,
    classId: cls.id,
    className: cls.name,
    subjectId: sub.id,
    subjectName: displayName,
    teachers,
    initialTeacherId: teacherId,
    disabled,
    style: selectStyle,
    toastAssigned,
    toastRemoved,
    onChanged,
  });

  const actions = Array.isArray(extraActions) ? extraActions.filter(Boolean) : [];
  const rowEl = h(
    'div',
    { className: 'kv-compact-row is-multi-action kv-class-sub-row' },
    h(
      'div',
      { className: 'kv-class-sub-info' },
      h(
        'div',
        { className: 'kv-class-sub-head' },
        showSwatch ? renderSubjectSquareSwatch(sub, 'sm') : null,
        h('span', { className: 'kv-compact-title' }, displayName)
      )
    ),
    h('div', { className: 'kv-class-sub-actions' }, ctrl.element, ...actions)
  );

  return {
    element: rowEl,
    select: ctrl,
    destroy: () => ctrl.destroy(),
  };
}
