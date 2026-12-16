// src/features/admin/admin-schools/school-detail-subjects.js — Mục "Phân quyền Môn trường" trong chi tiết trường (Admin).
import { refreshSession } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { resolveSubjectSwatch } from '../subject-style-picker.js';
import {
  createCustomSelect,
  buildTeacherSelectConfig,
  createSubjectGradePicker,
} from '../../../ui/select.js';
import { h } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

export async function loadSchoolDetailSubjectsData({ sb, school }) {
  const [subRes, teachersRes, sstRes] = await Promise.all([
    sb
      .from('subjects')
      .select('id, grade_id, name, full_name, slug, is_hidden, school_id, color_light, color_dark')
      .eq('school_id', school.id)
      .order('sort')
      .order('grade_id'),
    sb
      .from('profiles')
      .select('id, display_name')
      .eq('school_id', school.id)
      .eq('is_teacher', true)
      .order('display_name'),
    sb
      .from('school_subject_teachers')
      .select('subject_id, teacher_id, profiles(display_name), subjects(name, grade_id)')
      .eq('school_id', school.id),
  ]);
  if (subRes.error) throw subRes.error;
  if (teachersRes.error) throw teachersRes.error;
  if (sstRes.error) throw sstRes.error;

  return {
    subs: (subRes.data || []).filter((s) => !s.is_hidden),
    teachers: teachersRes.data || [],
    sstRows: sstRes.data || [],
  };
}

export function renderSchoolDetailSubjectsView(
  detailStage,
  { subs, teachers, sstRows },
  { sb, school, innerCleanups, onReload }
) {
  const subPicker = createSubjectGradePicker({
    subjects: subs,
    includeAllGradesOption: true,
    allGradesLabel: 'Cả 3 khối',
    resolveSwatch: resolveSubjectSwatch,
  });
  const tSel = createCustomSelect({
    ...buildTeacherSelectConfig(teachers, ''),
    ariaLabel: 'Chọn giáo viên trường',
    style: { minWidth: '215px', maxWidth: '260px' },
  });
  innerCleanups.push(
    () => subPicker.destroy(),
    () => tSel.destroy()
  );

  const assignBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      disabled: !teachers.length || !subs.length,
      onClick: async () => {
        if (!tSel.value) {
          showToast('Hãy chọn giáo viên của trường.');
          return;
        }
        const grp = subPicker.getSubjectGroup();
        const row = subPicker.getSubjectRow();
        const targets = subPicker.getGrade() === 'all' ? grp?.rows || [] : row ? [row] : [];
        if (!targets.length) return;
        assignBtn.disabled = true;
        const resList = await Promise.all(
          targets.map((r) =>
            sb.rpc('set_school_subject_teacher', {
              p_school: school.id,
              p_subject: r.id,
              p_teacher: tSel.value,
              p_on: true,
            })
          )
        );
        const err = resList.find((x) => x.error)?.error;
        if (err) {
          showToast(translateError(err));
          assignBtn.disabled = false;
        } else {
          showToast('Đã phân quyền Quản lý môn của trường.');
          await refreshSession().catch(() => {});
          onReload();
        }
      },
    },
    '+ Gán QL môn trường'
  );

  detailStage.appendChild(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Phân quyền Quản lý môn của trường (Cấp 3)'),
      !teachers.length
        ? h(
            'p',
            { className: 'kv-app-meta', style: { margin: 0 } },
            'Trường chưa có Giáo viên nào. Hãy sang mục "Thành viên & Giáo viên" để cấp quyền Giáo viên trước.'
          )
        : null,
      h('div', { className: 'kv-inline-form' }, subPicker.element, tSel.element, assignBtn),
      h(
        'div',
        { className: 'kv-pill-row' },
        sstRows.length
          ? sstRows.map((a) =>
              h(
                'span',
                { className: 'kv-role-chip', dataset: { roleKind: 'school_subject' } },
                `QL môn trường · ${a.subjects?.name || 'Môn'} (K${a.subjects?.grade_id || '?'}) · ${a.profiles?.display_name || a.teacher_id} `,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-author-inline',
                    style: { marginLeft: '4px', textDecoration: 'none' },
                    onClick: async () => {
                      const { error } = await sb.rpc('set_school_subject_teacher', {
                        p_school: school.id,
                        p_subject: a.subject_id,
                        p_teacher: a.teacher_id,
                        p_on: false,
                      });
                      if (error) showToast(translateError(error));
                      else {
                        showToast('Đã gỡ quyền Quản lý môn trường.');
                        await refreshSession().catch(() => {});
                        onReload();
                      }
                    },
                  },
                  '×'
                )
              )
            )
          : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa có phân công Quản lý môn trường nào.')
      )
    )
  );
}
