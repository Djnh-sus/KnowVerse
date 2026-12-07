// src/features/classroom/class-subjects-tab.js — Tab "Môn của lớp" / phân quyền GV bộ môn.
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { renderSubjectHead } from '../admin/subject-style-picker.js';
import { openClassPostModal } from './class-post-modal.js';
import { createCustomSelect, buildTeacherSelectConfig } from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

function buildClassSubjectRow(sub, { sb, activeClass, grouped, schoolTeachers, assignedMap, selectCleanups, onAssignedPost }) {
  let curTeacher = assignedMap.get(sub.id) || '';
  let teacherSelectEl = null;

  if (activeClass.isHomeroom && !activeClass.is_archived) {
    const makeCfg = (tid) => buildTeacherSelectConfig(schoolTeachers, tid);
    const sel = createCustomSelect({
      ...makeCfg(curTeacher),
      ariaLabel: `Giáo viên quản lý môn ${sub.name}`,
      style: { width: '180px', flex: '0 0 auto' },
      onChange: async (nextVal) => {
        const val = nextVal || null;
        const { error: tErr } = await sb.rpc('set_class_subject_teacher', {
          p_class: activeClass.class_id,
          p_subject: sub.id,
          p_teacher: val,
        });
        if (tErr) {
          showToast(translateError(tErr));
          const revertCfg = makeCfg(curTeacher);
          sel.setOptions(revertCfg.options, revertCfg.value);
          return;
        }
        curTeacher = val || '';
        const nextCfg = makeCfg(curTeacher);
        sel.setOptions(nextCfg.options, nextCfg.value);
        showToast(
          val
            ? `Đã phân quyền quản lý môn ${sub.name} cho lớp ${activeClass.name}.`
            : `Đã gỡ phân công giáo viên môn ${sub.name}.`
        );
        await refreshSession().catch(() => {});
      },
    });
    selectCleanups.push(() => sel.destroy());
    teacherSelectEl = sel.element;
  } else if (!activeClass.isHomeroom) {
    teacherSelectEl = h(
      'span',
      { className: 'kv-role-chip', dataset: { roleKind: 'class_subject' } },
      `QL môn ${sub.name} · Lớp ${activeClass.name}`
    );
  }

  const assignPostBtn = !activeClass.is_archived
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          style: { flexShrink: 0, whiteSpace: 'nowrap' },
          onClick: () =>
            openClassPostModal({
              classId: activeClass.class_id,
              subjectId: sub.id,
              subjectName: sub.name,
              lockSubject: true,
              availableSubjects: [sub],
              managedClasses: grouped,
              onSaved: onAssignedPost,
            }),
        },
        'Giao bài'
      )
    : null;

  return h(
    'div',
    { className: 'kv-compact-row is-multi-action', style: { gap: '10px' } },
    h(
      'div',
      { style: { minWidth: 0, flex: '1 1 0' } },
      renderSubjectHead({
        subject: sub,
        name: sub.name,
        isCustom: !!sub.school_id,
        meta: `Lớp ${activeClass.name} · Khối ${sub.grade_id}`,
      })
    ),
    h('div', { className: 'kv-pill-row', style: { flexWrap: 'wrap' } }, teacherSelectEl, assignPostBtn)
  );
}

export async function renderClassSubjectsTab({
  sb,
  activeClass,
  grouped,
  bodyHost,
  ws,
  fetchClassSubjects,
  setSubCleanup,
  onAssignedPost,
}) {
  ws.setTopBar({
    title: activeClass.isHomeroom
      ? `Môn của lớp · Lớp ${activeClass.name}`
      : `Môn phụ trách · Lớp ${activeClass.name}`,
  });

  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học của lớp...'));

  const [clsSubjects, schoolTeachersRes, cstRes] = await Promise.all([
    fetchClassSubjects(activeClass),
    activeClass.isHomeroom
      ? sb
          .from('profiles')
          .select('id, display_name, avatar_path')
          .eq('school_id', activeClass.school_id)
          .eq('is_teacher', true)
          .order('display_name')
      : Promise.resolve({ data: [] }),
    sb.from('class_subject_teachers').select('subject_id, teacher_id').eq('class_id', activeClass.class_id),
  ]);

  const visibleSubjects = activeClass.isHomeroom
    ? clsSubjects
    : clsSubjects.filter((s) => activeClass.subjectIdList.includes(s.id));

  const schoolTeachers = Array.isArray(schoolTeachersRes.data) ? schoolTeachersRes.data : [];
  const assignedMap = new Map((cstRes.data || []).map((r) => [r.subject_id, r.teacher_id]));
  const selectCleanups = [];
  setSubCleanup(() => selectCleanups.forEach((fn) => fn()));

  await swapLoadingToContent(bodyHost, () => {
    if (!visibleSubjects.length) {
      bodyHost.appendChild(renderStateBox('empty', 'Chưa có môn học nào trong lớp này.'));
      return;
    }

    if (activeClass.isHomeroom) {
      bodyHost.appendChild(
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          `Phân quyền quản lý môn của lớp ${activeClass.name}, hoặc bấm "Giao bài" để đăng bài vào môn tương ứng.`
        )
      );
    }

    const listCard = h('div', { className: 'kv-app-stack' });
    visibleSubjects.forEach((sub) => {
      listCard.appendChild(
        buildClassSubjectRow(sub, {
          sb,
          activeClass,
          grouped,
          schoolTeachers,
          assignedMap,
          selectCleanups,
          onAssignedPost,
        })
      );
    });
    bodyHost.appendChild(listCard);
  });
}
