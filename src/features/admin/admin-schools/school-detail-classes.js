// src/features/admin/admin-schools/school-detail-classes.js — Mục "Lớp & Phân quyền Lớp" trong chi tiết trường (Admin).
import { refreshSession } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { createClassSubjectTeacherSelect } from '../../shared/class-subject-teacher-control.js';
import { createCustomSelect, buildTeacherSelectConfig } from '../../../ui/select.js';
import { h, renderStateBox } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

export async function loadSchoolDetailClassesData({ sb, school }) {
  const [clsRes, teachersRes, subRes] = await Promise.all([
    sb
      .from('classes')
      .select('id, name, grade_id, homeroom_teacher_id, is_archived')
      .eq('school_id', school.id)
      .order('grade_id')
      .order('name'),
    sb
      .from('profiles')
      .select('id, display_name')
      .eq('school_id', school.id)
      .eq('is_teacher', true)
      .order('display_name'),
    sb
      .from('subjects')
      .select('id, name, full_name, grade_id, is_hidden, color_light, color_dark')
      .eq('school_id', school.id)
      .order('sort'),
  ]);

  if (clsRes.error) throw clsRes.error;
  if (teachersRes.error) throw teachersRes.error;
  if (subRes.error) throw subRes.error;

  const classes = clsRes.data || [];
  const teachers = teachersRes.data || [];
  const subs = (subRes.data || []).filter((s) => !s.is_hidden);
  const classIds = classes.map((c) => c.id);

  let cstList = [];
  let enabledByClass = null;
  if (classIds.length > 0) {
    const [cstRes, csRes] = await Promise.all([
      sb
        .from('class_subject_teachers')
        .select('class_id, subject_id, teacher_id')
        .in('class_id', classIds),
      sb
        .from('class_subjects')
        .select('class_id, subject_id')
        .in('class_id', classIds),
    ]);
    if (!cstRes.error && Array.isArray(cstRes.data)) {
      cstList = cstRes.data;
    }
    if (!csRes.error && Array.isArray(csRes.data)) {
      enabledByClass = new Map();
      for (const r of csRes.data) {
        if (!enabledByClass.has(r.class_id)) enabledByClass.set(r.class_id, new Set());
        enabledByClass.get(r.class_id).add(r.subject_id);
      }
    }
  }

  return { classes, teachers, subs, cstList, enabledByClass };
}

export function renderSchoolDetailClassesView(
  detailStage,
  { classes, teachers, subs, cstList, enabledByClass },
  { sb, innerCleanups, onReload }
) {
  if (!classes.length) {
    detailStage.appendChild(renderStateBox('empty', 'Trường này hiện chưa có lớp học nào.'));
    return;
  }

  classes.forEach((cls) => {
    const hrSel = createCustomSelect({
      ...buildTeacherSelectConfig(teachers, cls.homeroom_teacher_id || ''),
      ariaLabel: `GV quản lý lớp ${cls.name}`,
      style: { minWidth: '215px', maxWidth: '250px' },
      onChange: async (nextVal) => {
        const { error } = await sb.rpc('update_class', {
          p_class: cls.id,
          p_name: cls.name,
          p_homeroom: nextVal || null,
          p_archived: cls.is_archived,
        });
        if (error) showToast(translateError(error));
        else {
          showToast(`Đã cập nhật Quản lý lớp ${cls.name}.`);
          await refreshSession().catch(() => {});
          onReload();
        }
      },
    });
    innerCleanups.push(() => hrSel.destroy());

    const subBox = h('div', {
      hidden: true,
      className: 'kv-app-stack',
      style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--line)' },
    });
    const enabledSet = enabledByClass ? enabledByClass.get(cls.id) || new Set() : null;
    const clsSubs = subs.filter(
      (s) => Number(s.grade_id) === Number(cls.grade_id) && (!enabledSet || enabledSet.has(s.id))
    );
    if (!clsSubs.length) {
      subBox.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Lớp này hiện chưa bật môn học nào.'));
    }

    clsSubs.forEach((sub) => {
      const found = cstList.find((r) => r.class_id === cls.id && r.subject_id === sub.id);
      const subSel = createClassSubjectTeacherSelect({
        sb,
        classId: cls.id,
        className: cls.name,
        subjectId: sub.id,
        subjectName: sub.name,
        teachers,
        initialTeacherId: found?.teacher_id || '',
        style: { minWidth: '215px', maxWidth: '250px' },
        toastAssigned: `Đã cập nhật QL môn ${sub.name} · Lớp ${cls.name}.`,
        toastRemoved: `Đã gỡ QL môn ${sub.name} · Lớp ${cls.name}.`,
      });
      innerCleanups.push(() => subSel.destroy());
      subBox.appendChild(
        h('div', { className: 'kv-compact-row' }, h('span', { className: 'kv-compact-title' }, sub.name), subSel.element)
      );
    });

    const toggleSubBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => {
          subBox.hidden = !subBox.hidden;
          toggleSubBtn.textContent = subBox.hidden ? 'Môn của lớp' : 'Thu gọn môn';
        },
      },
      'Môn của lớp'
    );

    detailStage.appendChild(
      h(
        'div',
        { className: 'kv-app-card' },
        h(
          'div',
          { className: 'kv-q-head is-multi-action' },
          h('strong', null, `Lớp ${cls.name} (Khối ${cls.grade_id})`),
          h('div', { className: 'kv-pill-row' }, hrSel.element, toggleSubBtn)
        ),
        subBox
      )
    );
  });
}
