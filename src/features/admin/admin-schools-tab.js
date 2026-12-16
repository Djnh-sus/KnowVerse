// src/features/admin/admin-schools-tab.js — Tab "Trường học" (danh sách trường & quản lý chi tiết trường).
import { probeSchema05b } from '../../app/capabilities.js';
import { getMe, refreshSession, fetchSchoolManagersWithProfiles } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { resolveSubjectSwatch } from './subject-style-picker.js';
import {
  createCustomSelect,
  buildTeacherSelectConfig,
  createSubjectGradePicker,
  createSlidingTabs,
  iconArrowLeft,
} from '../../ui/select.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { createMiniAvatar, animateSubviewSwap } from '../../ui/list-rows.js';
import { h, clearEl, slugifyVi, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import { showToast } from '../../ui/toast.js';

function buildAdminAvatarBtn(userId, displayName, avatarPath) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'T',
    onOpenProfile: openPublicProfileCard,
  });
}

async function renderSchoolDetailMembers(detailStage, { sb, me, school, innerCleanups, onReload }) {
  const [membersRes, mgrsRes] = await Promise.all([
    sb
      .from('profiles')
      .select('id, display_name, avatar_path, is_teacher, created_at')
      .eq('school_id', school.id)
      .order('is_teacher', { ascending: false })
      .order('display_name')
      .range(0, 149),
    fetchSchoolManagersWithProfiles(sb, { schoolId: school.id, limit: 200 }),
  ]);

  if (membersRes.error || mgrsRes.error) {
    await swapLoadingToContent(detailStage, () => {
      detailStage.appendChild(renderStateBox('error', translateError(membersRes.error || mgrsRes.error)));
    });
    return;
  }

  const members = membersRes.data || [];
  const mgrs = mgrsRes.data || [];
  const badgeMap = new Map();
  if (members.length > 0) {
    const bRes = await sb.rpc('list_user_role_badges', {
      p_users: members.map((m) => m.id),
      p_school: school.id,
    });
    if (!bRes.error && Array.isArray(bRes.data)) {
      bRes.data.forEach((r) => {
        if (r?.user_id && Array.isArray(r.badges)) badgeMap.set(r.user_id, r.badges);
      });
    }
  }

  await swapLoadingToContent(detailStage, () => {
    const mgrPicker = createUserPicker({
      preferSchoolId: school.id,
      placeholder: 'Tìm tài khoản theo tên hoặc email để cấp quyền Quản lý trường...',
      actionLabel: 'Gán QL trường',
      onSelect: async (u) => {
        const { error } = await sb.rpc('admin_assign_school_manager', { p_school: school.id, p_user: u.id });
        if (error) showToast(translateError(error));
        else {
          showToast(`Đã cấp quyền Quản lý trường cho ${u.display_name}.`);
          if (u.id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
          onReload();
        }
      },
    });
    innerCleanups.push(() => mgrPicker.destroy());

    detailStage.appendChild(
      h(
        'div',
        { className: 'kv-app-card kv-app-stack' },
        h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Người quản lý trường (Cấp 2)'),
        mgrPicker.element,
        h(
          'div',
          { className: 'kv-pill-row' },
          mgrs.length
            ? mgrs.map((m) =>
                h(
                  'span',
                  { className: 'kv-role-chip', dataset: { roleKind: 'school_manager' } },
                  `QL trường · ${m.profiles?.display_name || m.user_id} `,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-author-inline',
                      style: { marginLeft: '4px', textDecoration: 'none' },
                      onClick: async () => {
                        const { error } = await sb.rpc('admin_remove_school_manager', {
                          p_school: school.id,
                          p_user: m.user_id,
                        });
                        if (error) showToast(translateError(error));
                        else {
                          showToast('Đã gỡ Quản lý trường.');
                          if (m.user_id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                          onReload();
                        }
                      },
                    },
                    '×'
                  )
                )
              )
            : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán người quản lý trường.')
        )
      )
    );

    const addMemPicker = createUserPicker({
      preferSchoolId: school.id,
      placeholder: 'Tìm theo tên hoặc email để thêm tài khoản vào trường...',
      actionLabel: 'Thêm vào trường',
      onSelect: async (u) => {
        const { error } = await sb.rpc('school_add_member', { p_school: school.id, p_user: u.id });
        if (error) showToast(translateError(error));
        else {
          showToast(`Đã thêm ${u.display_name} vào trường ${school.name}.`);
          onReload();
        }
      },
    });
    innerCleanups.push(() => addMemPicker.destroy());

    const memCard = h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, `Thành viên trong trường (${members.length})`),
      addMemPicker.element
    );

    if (!members.length) {
      memCard.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Trường chưa có thành viên nào.'));
    } else {
      members.forEach((m) => {
        const badges = badgeMap.get(m.id) || [];
        memCard.appendChild(
          h(
            'div',
            { className: 'kv-compact-row is-multi-action', style: { gap: '10px' } },
            h(
              'div',
              { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
              buildAdminAvatarBtn(m.id, m.display_name, m.avatar_path),
              h(
                'div',
                { style: { minWidth: 0, flex: 1 } },
                h('div', { className: 'kv-compact-title' }, m.display_name || m.id),
                badges.length
                  ? h(
                      'div',
                      { className: 'kv-pill-row', style: { marginTop: '3px', gap: '5px' } },
                      ...badges.map((b) =>
                        h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)
                      )
                    )
                  : null
              )
            ),
            h(
              'div',
              { className: 'kv-pill-row' },
              h(
                'button',
                {
                  type: 'button',
                  className: `kv-app-btn is-sm ${m.is_teacher ? 'is-ghost' : 'is-primary'}`,
                  onClick: async () => {
                    const { error } = await sb.rpc('school_set_teacher', {
                      p_school: school.id,
                      p_user: m.id,
                      p_on: !m.is_teacher,
                    });
                    if (error) showToast(translateError(error));
                    else {
                      showToast(!m.is_teacher ? 'Đã cấp Giáo viên trường.' : 'Đã gỡ Giáo viên trường.');
                      if (m.id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                      onReload();
                    }
                  },
                },
                m.is_teacher ? '✓ Giáo viên (Gỡ)' : '+ Cấp Giáo viên'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-danger is-sm',
                  onClick: () => {
                    openConfirmDialog({
                      title: 'Xóa thành viên khỏi trường?',
                      message: `Xóa "${m.display_name || m.id}" khỏi trường "${school.name}"? Nếu người này còn giữ vai trò (GVCN/GVBM/Quản lý), cần gỡ vai trò trước.`,
                      confirmText: 'Xóa khỏi trường',
                      danger: true,
                      onConfirm: async () => {
                        const { error } = await sb.rpc('school_remove_member', {
                          p_school: school.id,
                          p_user: m.id,
                        });
                        if (error) {
                          showToast(translateError(error));
                          return false;
                        }
                        showToast('Đã xóa tài khoản khỏi trường.');
                        if (m.id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                        onReload();
                        return true;
                      },
                    });
                  },
                },
                'Xóa khỏi trường'
              )
            )
          )
        );
      });
    }

    detailStage.appendChild(memCard);
  });
}

async function renderSchoolDetailSubjects(detailStage, { sb, school, innerCleanups, onReload }) {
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

  const subs = (subRes.data || []).filter((s) => !s.is_hidden);
  const teachers = teachersRes.data || [];
  const sstRows = sstRes.data || [];

  await swapLoadingToContent(detailStage, () => {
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
    innerCleanups.push(() => subPicker.destroy(), () => tSel.destroy());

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
  });
}

async function renderSchoolDetailClasses(detailStage, { sb, school, innerCleanups, onReload }) {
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

  if (clsRes.error || teachersRes.error || subRes.error) {
    await swapLoadingToContent(detailStage, () => {
      detailStage.appendChild(
        renderStateBox('error', translateError(clsRes.error || teachersRes.error || subRes.error))
      );
    });
    return;
  }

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

  await swapLoadingToContent(detailStage, () => {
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
        let curT = found?.teacher_id || '';
        const makeCfg = (tid) => buildTeacherSelectConfig(teachers, tid);
        const subSel = createCustomSelect({
          ...makeCfg(curT),
          ariaLabel: `GV môn ${sub.name} lớp ${cls.name}`,
          style: { minWidth: '215px', maxWidth: '250px' },
          onChange: async (nextVal) => {
            const { error } = await sb.rpc('set_class_subject_teacher', {
              p_class: cls.id,
              p_subject: sub.id,
              p_teacher: nextVal || null,
            });
            if (error) showToast(translateError(error));
            else {
              curT = nextVal || '';
              const nxt = makeCfg(curT);
              subSel.setOptions(nxt.options, nxt.value);
              showToast(`Đã cập nhật QL môn ${sub.name} · Lớp ${cls.name}.`);
              await refreshSession().catch(() => {});
            }
          },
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
  });
}

function buildCreateSchoolDrawer(sb, onCreated) {
  const nameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Tên trường mới (VD: THPT Chuyên Lê Hồng Phong)',
  });
  const slugInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Mã slug (tự sinh)',
    style: { maxWidth: '190px' },
  });
  let slugTouched = false;
  nameInput.addEventListener('input', () => {
    if (!slugTouched) slugInput.value = slugifyVi(nameInput.value);
  });
  slugInput.addEventListener('input', () => {
    slugTouched = Boolean(slugInput.value.trim());
  });

  const addDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const toggleCreateBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        addDrawer.hidden = !addDrawer.hidden;
        toggleCreateBtn.textContent = addDrawer.hidden ? '+ Tạo trường học' : 'Đóng khung tạo';
        if (!addDrawer.hidden) requestAnimationFrame(() => nameInput.focus());
      },
    },
    '+ Tạo trường học'
  );

  const addSchoolBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const name = nameInput.value.trim();
        const slug = (slugInput.value.trim() || slugifyVi(name)).toLowerCase();
        if (!name || !slug) {
          showToast('Cần nhập tên và mã trường hợp lệ.');
          return;
        }
        addSchoolBtn.disabled = true;
        try {
          const { error } = await sb.rpc('admin_create_school', { p_name: name, p_slug: slug });
          if (error) throw error;
          nameInput.value = '';
          slugInput.value = '';
          slugTouched = false;
          addDrawer.hidden = true;
          toggleCreateBtn.textContent = '+ Tạo trường học';
          showToast(`Đã tạo trường ${name}.`);
          onCreated();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          addSchoolBtn.disabled = false;
        }
      },
    },
    'Lưu trường mới'
  );

  addDrawer.append(
    h('span', { className: 'kv-app-card-title' }, 'Tạo trường học mới'),
    h('div', { className: 'kv-inline-form' }, nameInput, slugInput, addSchoolBtn)
  );

  return { addDrawer, toggleCreateBtn };
}

function buildAdminSchoolCard(s, { sb, me, mgrs, pickers, onOpenDetail, onReload }) {
  const pickerHost = h('div', { hidden: true, style: { marginTop: '8px' } });
  let pickerCtrl = null;

  const toggleAddMgrBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        pickerHost.hidden = !pickerHost.hidden;
        if (!pickerHost.hidden && !pickerCtrl) {
          pickerCtrl = createUserPicker({
            preferSchoolId: s.id,
            placeholder: 'Tìm theo tên hoặc email để gán Quản lý trường...',
            actionLabel: 'Gán QL trường',
            onSelect: async (u) => {
              const { error } = await sb.rpc('admin_assign_school_manager', { p_school: s.id, p_user: u.id });
              if (error) {
                showToast(translateError(error));
                return;
              }
              showToast(`Đã gán ${u.display_name} làm Quản lý trường ${s.name}.`);
              if (u.id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
              onReload();
            },
          });
          pickers.push(pickerCtrl);
          pickerHost.appendChild(pickerCtrl.element);
        }
      },
    },
    '+ Thêm QL trường'
  );

  const detailBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => onOpenDetail(s),
    },
    'Quản lý chi tiết →'
  );

  const delSchoolBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: 'Xóa trường học?',
          message: `Xóa trường "${s.name}"? Chỉ xóa được khi trường chưa có lớp học và chưa có bài đóng góp.`,
          confirmText: 'Xóa trường',
          danger: true,
          onConfirm: async () => {
            const { error: dErr } = await sb.rpc('admin_delete_school', { p_school: s.id });
            if (dErr) {
              showToast(translateError(dErr));
              return false;
            }
            showToast(`Đã xóa trường ${s.name}.`);
            onReload();
            return true;
          },
        });
      },
    },
    'Xóa'
  );

  const mgrRow = h(
    'div',
    { className: 'kv-pill-row', style: { marginTop: '8px' } },
    mgrs.length
      ? mgrs.map((m) =>
          h(
            'span',
            { className: 'kv-role-chip', dataset: { roleKind: 'school_manager' } },
            `QL trường · ${m.profiles?.display_name || m.user_id} `,
            h(
              'button',
              {
                type: 'button',
                className: 'kv-author-inline',
                style: { marginLeft: '4px', textDecoration: 'none' },
                title: 'Gỡ quyền Quản lý trường',
                onClick: async () => {
                  const { error } = await sb.rpc('admin_remove_school_manager', {
                    p_school: s.id,
                    p_user: m.user_id,
                  });
                  if (error) showToast(translateError(error));
                  else {
                    showToast('Đã gỡ Quản lý trường.');
                    if (m.user_id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                    onReload();
                  }
                },
              },
              '×'
            )
          )
        )
      : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán người quản lý trường')
  );

  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-multi-action' },
      h(
        'div',
        null,
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, s.name),
        h('p', { className: 'kv-app-meta', style: { margin: 0 } }, `Mã: ${s.slug}`)
      ),
      h('div', { className: 'kv-pill-row' }, toggleAddMgrBtn, detailBtn, delSchoolBtn)
    ),
    mgrRow,
    pickerHost
  );
}

export async function renderAdminSchoolsTab({ sb, me, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);
  let schoolFilter = '';
  let cachedSchools = [];
  let cachedMgrsBySchool = new Map();
  let activeSchoolId = null;
  let detailDisposer = null;
  const pickers = [];
  const DETAIL_NAV_ID = 'kv-admin-school-detail';

  const syncDetailNavLayer = (isDetailOpen) => {
    if (isDetailOpen) {
      pushNavLayer({
        id: DETAIL_NAV_ID,
        priority: NAV_PRIORITIES.SUBVIEW,
        trackHistory: false,
        isOpen: () => Boolean(activeSchoolId && bodyHost.isConnected),
        onBack: () => {
          if (!activeSchoolId) return;
          renderSchoolsListShell();
          animateSubviewSwap(bodyHost, -1);
        },
      });
    } else {
      removeNavLayer(DETAIL_NAV_ID);
    }
  };

  const cleanupDetail = () => {
    activeSchoolId = null;
    removeNavLayer(DETAIL_NAV_ID);
    detailDisposer?.();
    detailDisposer = null;
  };

  const has05b = await probeSchema05b(sb);
  if (!has05b) {
    ws.setTopBar({ title: 'Danh sách trường học' });
    bodyHost.appendChild(renderStateBox('empty', 'Tính năng quản lý trường học hiện chưa mở trên máy chủ.'));
    return;
  }

  const countEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
  const listWrap = h('div', { className: 'kv-app-stack' });
  const { addDrawer, toggleCreateBtn } = buildCreateSchoolDrawer(sb, () => loadSchools());

  async function renderSchoolDetailView(school) {
    cleanupDetail();
    pickers.splice(0).forEach((p) => p.destroy());
    clearEl(bodyHost);

    activeSchoolId = school.id;
    syncDetailNavLayer(true);

    const cleanups = [];
    const innerCleanups = [];
    cleanups.push(() => innerCleanups.splice(0).forEach((fn) => fn()));
    detailDisposer = () => cleanups.splice(0).forEach((fn) => fn());

    ws.scrollToTop?.();
    ws.setTopBar({ title: `Trường ${school.name}` });

    const backBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-back-pill',
        onClick: () => {
          renderSchoolsListShell();
          animateSubviewSwap(bodyHost, -1);
        },
      },
      iconArrowLeft(),
      'Quay về danh sách trường'
    );

    let subMode = 'members';
    const detailStage = h('div', { className: 'kv-app-stack' });

    async function drawDetailSubmode() {
      innerCleanups.splice(0).forEach((fn) => fn());
      clearEl(detailStage);
      detailStage.appendChild(renderStateBox('loading', 'Đang tải dữ liệu trường...'));
      const ctx = { sb, me, school, innerCleanups, onReload: drawDetailSubmode };
      if (subMode === 'members') return renderSchoolDetailMembers(detailStage, ctx);
      if (subMode === 'subjects') return renderSchoolDetailSubjects(detailStage, ctx);
      if (subMode === 'classes') return renderSchoolDetailClasses(detailStage, ctx);
    }

    const modeTabs = createSlidingTabs({
      className: 'is-full',
      ariaLabel: 'Chọn khu vực quản lý trường',
      activeKey: subMode,
      items: [
        { key: 'members', label: 'Thành viên & Giáo viên' },
        { key: 'subjects', label: 'Phân quyền Môn trường' },
        { key: 'classes', label: 'Lớp & Phân quyền Lớp' },
      ],
      onChange: (key) => {
        subMode = key;
        drawDetailSubmode();
      },
    });
    cleanups.push(() => modeTabs.destroy());

    bodyHost.append(
      h(
        'div',
        { className: 'kv-subview-bar' },
        backBtn,
        h(
          'div',
          { className: 'kv-pill-row' },
          h('strong', { style: { fontSize: '16px' } }, school.name),
          h('span', { className: 'kv-chip' }, `Mã: ${school.slug}`)
        )
      ),
      modeTabs.element,
      detailStage
    );

    drawDetailSubmode();
  }

  function drawSchools(intoHost = listWrap) {
    pickers.splice(0).forEach((p) => p.destroy());
    clearEl(intoHost);
    const filtered = schoolFilter
      ? cachedSchools.filter((s) => `${s.name || ''} ${s.slug || ''}`.toLowerCase().includes(schoolFilter))
      : cachedSchools;

    countEl.textContent = `Tổng số: ${cachedSchools.length} trường học`;

    if (!filtered.length) {
      intoHost.appendChild(
        renderStateBox('empty', schoolFilter ? 'Không tìm thấy trường học phù hợp.' : 'Chưa có trường học nào.')
      );
      return;
    }

    filtered.forEach((s) => {
      intoHost.appendChild(
        buildAdminSchoolCard(s, {
          sb,
          me,
          mgrs: cachedMgrsBySchool.get(s.id) || [],
          pickers,
          onOpenDetail: (targetSchool) => {
            renderSchoolDetailView(targetSchool);
            animateSubviewSwap(bodyHost, 1);
          },
          onReload: loadSchools,
        })
      );
    });
  }

  async function loadSchools() {
    clearEl(listWrap);
    listWrap.appendChild(renderStateBox('loading', 'Đang tải danh sách trường học...'));
    try {
      const [schoolsRes, mgrsRes] = await Promise.all([
        sb.from('schools').select('id, name, slug').order('name').range(0, 99),
        fetchSchoolManagersWithProfiles(sb, { limit: 300 }),
      ]);
      if (schoolsRes.error) throw schoolsRes.error;
      if (mgrsRes.error) throw mgrsRes.error;
      cachedSchools = schoolsRes.data || [];
      cachedMgrsBySchool = new Map();
      for (const m of mgrsRes.data || []) {
        if (!cachedMgrsBySchool.has(m.school_id)) cachedMgrsBySchool.set(m.school_id, []);
        cachedMgrsBySchool.get(m.school_id).push(m);
      }
      await swapLoadingToContent(listWrap, () => drawSchools(listWrap));
    } catch (err) {
      clearEl(listWrap);
      listWrap.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  function renderSchoolsListShell() {
    cleanupDetail();
    ws.setTopBar({
      title: 'Danh sách trường học',
      searchPlaceholder: 'Tìm trường theo tên hoặc mã...',
      searchValue: schoolFilter,
      debounceMs: 120,
      onSearch: (q) => {
        schoolFilter = String(q || '').trim().toLowerCase();
        drawSchools();
      },
    });
    clearEl(bodyHost);
    bodyHost.append(
      h('div', { className: 'kv-q-head is-single-action' }, countEl, toggleCreateBtn),
      addDrawer,
      listWrap
    );
    loadSchools();
  }

  setSubCleanup(() => {
    cleanupDetail();
    pickers.splice(0).forEach((p) => p.destroy());
  });
  renderSchoolsListShell();
}
