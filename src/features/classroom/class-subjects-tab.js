// src/features/classroom/class-subjects-tab.js — Tab "Môn của lớp" gọn 1 nút "Quản lý" mở màn quản lý môn (Bài tập môn + Phân công giáo viên).
import { renderSubjectHead } from '../admin/subject-style-picker.js';
import { openClassSubjectManageView } from './class-subject-manage-shell.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';

function buildClassSubjectRow(sub, { me, activeClass, grouped, schoolTeachers, assignedMap, teacherNameMap, onAssignedPost }) {
  const curTeacherId = assignedMap.get(sub.id) || '';
  const teacherName = curTeacherId ? teacherNameMap.get(curTeacherId) || 'Giáo viên bộ môn' : '';
  const teacherChip = activeClass.isHomeroom
    ? h('span', { className: 'kv-chip' }, teacherName ? `GV: ${teacherName}` : 'Chưa gán giáo viên')
    : h('span', { className: 'kv-role-chip', dataset: { roleKind: 'class_subject' } }, `QL môn ${sub.name}`);

  const manageBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      style: { flexShrink: 0, whiteSpace: 'nowrap' },
      onClick: () =>
        openClassSubjectManageView({
          me,
          subject: sub,
          activeClass,
          grouped,
          schoolTeachers,
          initialTeacherId: assignedMap.get(sub.id) || '',
          onTeacherUpdated: (nextId) => {
            if (nextId) assignedMap.set(sub.id, nextId);
            else assignedMap.delete(sub.id);
            const nextName = nextId ? teacherNameMap.get(nextId) || 'Giáo viên bộ môn' : '';
            if (activeClass.isHomeroom) {
              teacherChip.textContent = nextName ? `GV: ${nextName}` : 'Chưa gán giáo viên';
            }
          },
          onAssignedPost,
        }),
    },
    'Quản lý'
  );

  return h(
    'div',
    { className: 'kv-compact-row', style: { gap: '10px' } },
    h(
      'div',
      { style: { minWidth: 0, flex: '1 1 0' } },
      renderSubjectHead({
        subject: sub,
        name: sub.name,
        isCustom: !!sub.school_id,
        meta: `Lớp ${activeClass.name} · Khối ${sub.grade_id}`,
      }),
      h('div', { className: 'kv-pill-row', style: { marginTop: '6px' } }, teacherChip)
    ),
    manageBtn
  );
}

export async function renderClassSubjectsTab({
  sb,
  me,
  activeClass,
  grouped,
  bodyHost,
  ws,
  fetchClassSubjects,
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
  const teacherNameMap = new Map(schoolTeachers.map((t) => [t.id, t.display_name || 'Giáo viên']));
  const assignedMap = new Map((cstRes.data || []).map((r) => [r.subject_id, r.teacher_id]));

  await swapLoadingToContent(bodyHost, () => {
    if (!visibleSubjects.length) {
      bodyHost.appendChild(renderStateBox('empty', 'Chưa có môn học nào trong lớp này.'));
      return;
    }

    bodyHost.appendChild(
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        activeClass.isHomeroom
          ? 'Chọn Quản lý trên từng môn để giao bài, xem tiến độ bài tập môn và phân công giáo viên phụ trách.'
          : 'Chọn Quản lý trên từng môn để giao bài và xem báo cáo kết quả của lớp.'
      )
    );

    const listCard = h('div', { className: 'kv-app-stack' });
    visibleSubjects.forEach((sub) => {
      listCard.appendChild(
        buildClassSubjectRow(sub, {
          me,
          activeClass,
          grouped,
          schoolTeachers,
          assignedMap,
          teacherNameMap,
          onAssignedPost,
        })
      );
    });
    bodyHost.appendChild(listCard);
  });
}
