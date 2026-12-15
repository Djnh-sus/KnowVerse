// src/features/school/school-classes-tab.js — Tab "Lớp học" trong Quản lý trường.
import { isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { triggerPushOutbox } from '../../app/push-client.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import { renderSubjectSquareSwatch } from '../admin/subject-ui-parts.js';
import {
  createCustomSelect,
  createMultiSelectDropdown,
  buildTeacherSelectConfig,
  createCheckPill,
  createSlidingTabs,
} from '../../ui/select.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function buildClassAvatar(displayName, avatarPath, userId = null) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'T',
    onOpenProfile: openPublicProfileCard,
  });
}

function buildCreateClassDrawer(sb, activeSchoolId, teachers, allSubjects, cleanups, onReload) {
  const nameInp = h('input', { type: 'text', className: 'kv-app-input', placeholder: 'Tên lớp (VD: 12A1)' });

  const buildSubjectOptsForGrade = (gradeNum) =>
    (allSubjects || [])
      .filter((s) => Number(s.grade_id) === Number(gradeNum) && !s.is_hidden)
      .map((s) => ({
        value: s.id,
        label: s.full_name || s.name,
        swatch: resolveSubjectSwatch(s),
      }));

  const subjectMultiSel = createMultiSelectDropdown({
    options: buildSubjectOptsForGrade(12),
    values: [],
    placeholder: 'Chọn môn học cho lớp (tùy chọn)...',
    emptyText: 'Khối này chưa có môn học',
    summaryUnit: 'môn',
    ariaLabel: 'Chọn môn học cho lớp mới',
    style: { minWidth: '240px', flex: '1 1 240px' },
  });

  const gradeSel = createCustomSelect({
    options: [10, 11, 12].map((g) => ({ value: String(g), label: `Khối ${g}` })),
    value: '12',
    searchable: false,
    ariaLabel: 'Chọn khối lớp',
    style: { maxWidth: '132px' },
    onChange: (nextGrade) => {
      subjectMultiSel.setOptions(buildSubjectOptsForGrade(Number(nextGrade)), []);
    },
  });
  const homeroomSel = createCustomSelect({
    ...buildTeacherSelectConfig(teachers, ''),
    ariaLabel: 'Chọn GV quản lý lớp',
    style: { minWidth: '215px', maxWidth: '250px' },
  });
  cleanups.push(() => gradeSel.destroy(), () => homeroomSel.destroy(), () => subjectMultiSel.destroy());

  const createDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const toggleCreateBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        createDrawer.hidden = !createDrawer.hidden;
        toggleCreateBtn.textContent = createDrawer.hidden ? '+ Tạo lớp học' : 'Đóng khung tạo';
        if (!createDrawer.hidden) requestAnimationFrame(() => nameInp.focus());
      },
    },
    '+ Tạo lớp học'
  );

  const createClsBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const name = nameInp.value.trim();
        if (!name) {
          showToast('Hãy nhập tên lớp.');
          return;
        }
        const gradeNum = Number(gradeSel.value);
        const selectedSubjectIds = subjectMultiSel.getValues();
        createClsBtn.disabled = true;
        try {
          const { data: createdId, error } = await sb.rpc('create_class', {
            p_school: activeSchoolId,
            p_name: name,
            p_grade: gradeNum,
            p_homeroom: homeroomSel.value || null,
          });
          if (error) throw error;

          if (selectedSubjectIds.length > 0) {
            let targetClassId = typeof createdId === 'string' ? createdId : createdId?.id || null;
            if (!targetClassId) {
              const { data: foundCls } = await sb
                .from('classes')
                .select('id')
                .eq('school_id', activeSchoolId)
                .eq('grade_id', gradeNum)
                .eq('name', name)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
              targetClassId = foundCls?.id || null;
            }
            if (targetClassId) {
              const { error: csErr } = await sb.rpc('set_class_subjects', {
                p_class: targetClassId,
                p_subject_ids: selectedSubjectIds,
              });
              if (csErr && !isMissingSchemaError(csErr)) {
                showToast(translateError(csErr));
              }
            }
          }

          nameInp.value = '';
          subjectMultiSel.setValues([]);
          createDrawer.hidden = true;
          toggleCreateBtn.textContent = '+ Tạo lớp học';
          showToast(
            selectedSubjectIds.length
              ? `Đã tạo lớp ${name} với ${selectedSubjectIds.length} môn học.`
              : `Đã tạo lớp ${name} (chưa gán môn học).`
          );
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await refreshSession().catch(() => {});
          onReload();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          createClsBtn.disabled = false;
        }
      },
    },
    'Lưu lớp mới'
  );

  createDrawer.append(
    h('span', { className: 'kv-app-card-title' }, 'Tạo lớp học mới'),
    h('div', { className: 'kv-inline-form' }, nameInp, gradeSel.element, homeroomSel.element),
    h(
      'div',
      { className: 'kv-inline-form' },
      subjectMultiSel.element,
      createClsBtn
    )
  );

  return { createDrawer, toggleCreateBtn };
}

function buildClassEditRow(sb, cls, teachers, detailCleanups, onReloadTab) {
  const editName = h('input', {
    type: 'text',
    className: 'kv-app-input',
    value: cls.name,
    style: { maxWidth: '150px' },
  });
  const editHr = createCustomSelect({
    ...buildTeacherSelectConfig(teachers, cls.homeroom_teacher_id || ''),
    ariaLabel: 'GV quản lý lớp',
    style: { minWidth: '215px', maxWidth: '250px' },
  });
  detailCleanups.push(() => editHr.destroy());

  const saveClsBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const { error } = await sb.rpc('update_class', {
          p_class: cls.id,
          p_name: editName.value.trim() || cls.name,
          p_homeroom: editHr.value || null,
          p_archived: cls.is_archived,
        });
        if (error) showToast(translateError(error));
        else {
          showToast('Đã cập nhật lớp.');
          await refreshSession().catch(() => {});
          onReloadTab();
        }
      },
    },
    'Lưu lớp'
  );

  const archiveBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: async () => {
        const { error } = await sb.rpc('update_class', {
          p_class: cls.id,
          p_name: cls.name,
          p_homeroom: cls.homeroom_teacher_id,
          p_archived: !cls.is_archived,
        });
        if (error) showToast(translateError(error));
        else {
          showToast(cls.is_archived ? 'Đã khôi phục lớp.' : 'Đã lưu trữ lớp.');
          await refreshSession().catch(() => {});
          onReloadTab();
        }
      },
    },
    cls.is_archived ? 'Khôi phục' : 'Lưu trữ'
  );

  const deleteClsBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: 'Xóa lớp học?',
          message: `Xóa lớp "${cls.name}"? Chỉ xóa được khi lớp chưa có bài tập hoặc bài đóng góp. Nếu đã có dữ liệu, hãy dùng nút Lưu trữ.`,
          confirmText: 'Xóa lớp',
          danger: true,
          onConfirm: async () => {
            const { error: dErr } = await sb.rpc('delete_class', { p_class: cls.id });
            if (dErr) {
              showToast(translateError(dErr));
              return false;
            }
            showToast(`Đã xóa lớp ${cls.name}.`);
            await refreshSession().catch(() => {});
            onReloadTab();
            return true;
          },
        });
      },
    },
    'Xóa lớp'
  );

  return h('div', { className: 'kv-inline-form' }, editName, editHr.element, saveClsBtn, archiveBtn, deleteClsBtn);
}

function appendActiveClassRosterControls(detailHost, {
  sb,
  cls,
  activeSchoolId,
  clsCode,
  pendingReqs,
  students,
  detailCleanups,
  onReloadDetail,
}) {
  detailHost.appendChild(
    h(
      'div',
      { className: 'kv-compact-row is-multi-action' },
      h(
        'div',
        { className: 'kv-pill-row' },
        h('strong', { style: { fontSize: '13px' } }, 'Mã mời lớp:'),
        h('span', { className: 'kv-chip', style: { letterSpacing: '0.08em' } }, clsCode || 'Đang tắt')
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        clsCode
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () =>
                  navigator.clipboard?.writeText(clsCode).then(() => showToast('Đã sao chép mã mời lớp!')),
              },
              'Sao chép'
            )
          : null,
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: async () => {
              const { error } = await sb.rpc('class_set_invite', { p_class: cls.id, p_enabled: true });
              if (error) showToast(translateError(error));
              else {
                showToast(clsCode ? 'Đã đổi mã mời lớp.' : 'Đã bật mã mời lớp.');
                onReloadDetail();
              }
            },
          },
          clsCode ? 'Đổi mã' : 'Bật mã mời'
        ),
        clsCode
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-danger is-sm',
                onClick: async () => {
                  const { error } = await sb.rpc('class_set_invite', { p_class: cls.id, p_enabled: false });
                  if (error) showToast(translateError(error));
                  else {
                    showToast('Đã tắt mã mời lớp.');
                    onReloadDetail();
                  }
                },
              },
              'Tắt mã'
            )
          : null
      )
    )
  );

  if (pendingReqs.length > 0) {
    const reqWrap = h(
      'div',
      { className: 'kv-app-stack' },
      h('strong', { style: { fontSize: '13px' } }, `Yêu cầu xin vào lớp (${pendingReqs.length}):`)
    );
    pendingReqs.forEach((rq) => {
      const rid = rq.request_id || rq.id;
      const rName = rq.display_name || rq.user_id;
      const decide = async (approve) => {
        const { error } = await sb.rpc('class_handle_join_request', { p_request: rid, p_approve: approve });
        if (error) showToast(translateError(error));
        else {
          triggerPushOutbox();
          showToast(approve ? 'Đã duyệt vào lớp.' : 'Đã từ chối.');
          onReloadDetail();
        }
      };
      reqWrap.appendChild(
        h(
          'div',
          { className: 'kv-compact-row is-multi-action' },
          h(
            'div',
            { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
            buildClassAvatar(rName, null, rq.user_id),
            h('span', { className: 'kv-compact-title' }, rName)
          ),
          h(
            'div',
            { className: 'kv-pill-row' },
            h('button', { type: 'button', className: 'kv-app-btn is-primary is-sm', onClick: () => decide(true) }, 'Duyệt'),
            h('button', { type: 'button', className: 'kv-app-btn is-danger is-sm', onClick: () => decide(false) }, 'Từ chối')
          )
        )
      );
    });
    detailHost.appendChild(reqWrap);
  }

  const addStudentPicker = createUserPicker({
    preferSchoolId: activeSchoolId,
    placeholder: `Tìm thành viên trường / email để thêm học sinh vào lớp ${cls.name}...`,
    actionLabel: 'Thêm vào lớp',
    onSelect: async (u) => {
      const { error } = await sb.rpc('teacher_add_member', { p_class: cls.id, p_user: u.id });
      if (error) showToast(translateError(error));
      else {
        showToast(`Đã thêm ${u.display_name} vào lớp ${cls.name}.`);
        onReloadDetail();
      }
    },
  });
  detailCleanups.push(() => addStudentPicker.destroy());

  const stuDrawer = h('div', { hidden: true, className: 'kv-app-stack' }, addStudentPicker.element);
  const toggleStuBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        stuDrawer.hidden = !stuDrawer.hidden;
        toggleStuBtn.textContent = stuDrawer.hidden ? `Học sinh của lớp (${students.length})` : 'Thu gọn học sinh';
      },
    },
    `Học sinh của lớp (${students.length})`
  );

  if (students.length > 0) {
    students.forEach((st, idx) => {
      const sid = st.student_id || st.user_id || st.id;
      const sName = st.display_name || sid;
      stuDrawer.appendChild(
        h(
          'div',
          { className: 'kv-compact-row' },
          h(
            'div',
            { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
            buildClassAvatar(sName, st.avatar_path, sid),
            h('span', { className: 'kv-compact-title' }, `${idx + 1}. ${sName}`)
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-danger is-sm',
              onClick: async () => {
                const { error } = await sb.rpc('teacher_remove_member', { p_class: cls.id, p_student: sid });
                if (error) showToast(translateError(error));
                else {
                  showToast('Đã xóa học sinh khỏi lớp.');
                  onReloadDetail();
                }
              },
            },
            'Xóa'
          )
        )
      );
    });
  } else {
    stuDrawer.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa có học sinh nào.'));
  }

  detailHost.append(
    h('div', { style: { display: 'flex', justifyContent: 'flex-start' } }, toggleStuBtn),
    stuDrawer
  );
}

function formatRetainedDataLabel(info) {
  const parts = [];
  if (info.postCount > 0) parts.push(`${info.postCount} bài tập/thông báo`);
  if (info.contribCount > 0) parts.push(`${info.contribCount} bài đăng`);
  if (info.teacherId) parts.push('1 phân công GV');
  return parts.length ? `Còn ${parts.join(', ')}` : '';
}

function appendClassSubjectTeachers(
  detailHost,
  { sb, cls, allSubjects, rawSubjects, teachers, assignedMap, summaryBySubject, hasClassSubjects, detailCleanups, onReloadDetail }
) {
  const gradeSubs = allSubjects.filter((s) => Number(s.grade_id) === Number(cls.grade_id));
  const subById = new Map(gradeSubs.map((s) => [s.id, s]));
  const rawLookup = Array.isArray(rawSubjects) ? rawSubjects : allSubjects;

  const allEntries = gradeSubs.map((sub) => {
    const sum = summaryBySubject?.get(sub.id) || null;
    const isEnabled = hasClassSubjects ? Boolean(sum?.is_enabled) : true;
    const teacherId = sum ? (sum.teacher_id || '') : (assignedMap.get(sub.id) || '');
    const postCount = Number(sum?.post_count || 0);
    const contribCount = Number(sum?.contrib_count || 0);
    return { sub, isEnabled, teacherId, postCount, contribCount };
  });

  if (summaryBySubject) {
    for (const [sid, sum] of summaryBySubject.entries()) {
      if (subById.has(sid)) continue;
      const found = rawLookup.find((s) => s.id === sid);
      if (!found) continue;
      allEntries.push({
        sub: found,
        isEnabled: Boolean(sum.is_enabled),
        teacherId: sum.teacher_id || '',
        postCount: Number(sum.post_count || 0),
        contribCount: Number(sum.contrib_count || 0),
      });
    }
  }

  // Chỉ giữ các môn đang bật và các môn đã tắt nhưng còn dữ liệu cũ trong lớp; môn tắt không có dữ liệu thì ẩn luôn
  const entries = allEntries.filter(
    (e) => e.isEnabled || e.postCount > 0 || e.contribCount > 0 || Boolean(e.teacherId)
  );

  entries.sort((a, b) => {
    if (a.isEnabled !== b.isEnabled) return a.isEnabled ? -1 : 1;
    return Number(a.sub.sort ?? 0) - Number(b.sub.sort ?? 0) || String(a.sub.name || '').localeCompare(String(b.sub.name || ''), 'vi');
  });

  const enabledCount = entries.filter((e) => e.isEnabled).length;
  detailHost.appendChild(
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h('strong', { style: { fontSize: '13px' } }, `Môn học lớp ${cls.name} (Khối ${cls.grade_id})`),
      hasClassSubjects
        ? h('span', { className: 'kv-chip' }, `${enabledCount} môn`)
        : null
    )
  );

  if (!entries.length) {
    detailHost.appendChild(
      h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Lớp chưa có môn học. Vào mục Môn học để gán thêm.')
    );
    return;
  }

  entries.forEach((entry) => {
    const { sub, isEnabled, postCount, contribCount } = entry;
    const displayName = sub.full_name || sub.name;

    if (isEnabled) {
      let curTeacher = entry.teacherId || '';
      const makeCfg = (tid) => buildTeacherSelectConfig(teachers, tid);
      const selCtrl = createCustomSelect({
        ...makeCfg(curTeacher),
        ariaLabel: `GV môn ${displayName}`,
        style: { width: '164px', minWidth: '150px', maxWidth: '176px', minHeight: '36px' },
        disabled: Boolean(cls.is_archived),
        onChange: async (nextVal) => {
          const val = nextVal || null;
          const { error } = await sb.rpc('set_class_subject_teacher', {
            p_class: cls.id,
            p_subject: sub.id,
            p_teacher: val,
          });
          if (error) {
            showToast(translateError(error));
            const rev = makeCfg(curTeacher);
            selCtrl.setOptions(rev.options, rev.value);
            return;
          }
          curTeacher = nextVal || '';
          const nxt = makeCfg(curTeacher);
          selCtrl.setOptions(nxt.options, nxt.value);
          showToast(
            val
              ? `Đã gán giáo viên môn ${displayName} cho lớp ${cls.name}.`
              : `Đã gỡ giáo viên môn ${displayName} khỏi lớp ${cls.name}.`
          );
          await refreshSession().catch(() => {});
        },
      });
      detailCleanups.push(() => selCtrl.destroy());

      const disableBtn =
        hasClassSubjects && !cls.is_archived
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: async () => {
                  disableBtn.disabled = true;
                  const { error } = await sb.rpc('set_class_subject_enabled', {
                    p_class: cls.id,
                    p_subject: sub.id,
                    p_enabled: false,
                  });
                  if (error) {
                    showToast(translateError(error));
                    disableBtn.disabled = false;
                    return;
                  }
                  const hasData = postCount > 0 || contribCount > 0 || Boolean(curTeacher);
                  showToast(
                    hasData
                      ? `Đã tắt môn ${displayName} khỏi lớp ${cls.name}. Dữ liệu cũ vẫn được giữ.`
                      : `Đã bỏ môn ${displayName} khỏi lớp ${cls.name}.`
                  );
                  invalidateDataCache();
                  loadForCurrentState({ force: true });
                  onReloadDetail();
                },
              },
              'Tắt môn'
            )
          : null;

      detailHost.appendChild(
        h(
          'div',
          { className: 'kv-compact-row is-multi-action kv-class-sub-row' },
          h(
            'div',
            { className: 'kv-class-sub-info' },
            h(
              'div',
              { className: 'kv-class-sub-head' },
              renderSubjectSquareSwatch(sub, 'sm'),
              h('span', { className: 'kv-compact-title' }, displayName)
            )
          ),
          h('div', { className: 'kv-class-sub-actions' }, selCtrl.element, disableBtn)
        )
      );
      return;
    }

    // Môn ĐÃ TẮT nhưng còn dữ liệu cũ: hiện 2 nút cạnh nhau [Khôi phục] & [Xóa]
    const restoreBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        disabled: Boolean(cls.is_archived),
        onClick: async () => {
          restoreBtn.disabled = true;
          const { error } = await sb.rpc('set_class_subject_enabled', {
            p_class: cls.id,
            p_subject: sub.id,
            p_enabled: true,
          });
          if (error) {
            showToast(translateError(error));
            restoreBtn.disabled = false;
            return;
          }
          showToast(`Đã khôi phục môn ${displayName} cho lớp ${cls.name}.`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          onReloadDetail();
        },
      },
      'Khôi phục'
    );

    const purgeBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-danger is-sm',
        disabled: Boolean(cls.is_archived),
        onClick: () => {
          openConfirmDialog({
            title: `Xóa môn ${displayName} khỏi lớp ${cls.name}?`,
            message: `Xóa vĩnh viễn toàn bộ dữ liệu môn ${displayName} trong lớp ${cls.name} (${formatRetainedDataLabel(entry)}). Thao tác không thể hoàn tác.`,
            confirmText: 'Xóa',
            danger: true,
            onConfirm: async () => {
              const { error } = await sb.rpc('purge_class_subject_data', {
                p_class: cls.id,
                p_subject: sub.id,
              });
              if (error) {
                showToast(translateError(error));
                return false;
              }
              showToast(`Đã xóa môn ${displayName} và dữ liệu liên quan khỏi lớp ${cls.name}.`);
              invalidateDataCache();
              loadForCurrentState({ force: true });
              await refreshSession().catch(() => {});
              onReloadDetail();
              return true;
            },
          });
        },
      },
      'Xóa'
    );

    detailHost.appendChild(
      h(
        'div',
        { className: 'kv-compact-row is-multi-action kv-class-sub-row is-disabled-sub' },
        h(
          'div',
          { className: 'kv-class-sub-info' },
          h(
            'div',
            { className: 'kv-class-sub-head' },
            renderSubjectSquareSwatch(sub, 'sm'),
            h('span', { className: 'kv-compact-title' }, displayName),
            h('span', { className: 'kv-review-pill is-warn' }, 'Đang tắt')
          ),
          h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatRetainedDataLabel(entry))
        ),
        h('div', { className: 'kv-class-sub-actions' }, restoreBtn, purgeBtn)
      )
    );
  });
}

function buildSchoolClassCard(cls, { sb, activeSchoolId, teachers, allSubjects, rawSubjects, teacherNameMap, rowCleanups, onReloadTab }) {
  const detailHost = h('div', {
    hidden: true,
    className: 'kv-app-stack',
    style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--line)' },
  });
  const detailCleanups = [];
  rowCleanups.push(() => detailCleanups.splice(0).forEach((fn) => fn()));

  async function loadClassDetails() {
    detailCleanups.splice(0).forEach((fn) => fn());
    clearEl(detailHost);
    detailHost.appendChild(renderStateBox('loading', 'Đang tải chi tiết lớp...'));

    const [cstRes, invRes, reqRpcRes, rosterRes, summaryRes] = await Promise.all([
      sb.from('class_subject_teachers').select('subject_id, teacher_id').eq('class_id', cls.id),
      sb.from('class_invites').select('class_id, code').eq('class_id', cls.id).maybeSingle(),
      sb.rpc('class_pending_requests', { p_class: cls.id }),
      sb.rpc('class_roster', { p_class: cls.id }),
      sb.rpc('get_class_subject_data_summary', { p_class: cls.id }),
    ]);

    const assignedMap = new Map((cstRes.data || []).map((r) => [r.subject_id, r.teacher_id]));
    const clsCode = invRes.data?.code || null;
    const pendingReqs = Array.isArray(reqRpcRes.data) ? reqRpcRes.data : [];
    const students = Array.isArray(rosterRes.data) ? rosterRes.data : [];
    const hasClassSubjects = !(summaryRes.error && isMissingSchemaError(summaryRes.error)) && !summaryRes.error;
    const summaryBySubject = hasClassSubjects
      ? new Map((summaryRes.data || []).map((r) => [r.subject_id, r]))
      : null;

    await swapLoadingToContent(detailHost, () => {
      detailHost.appendChild(buildClassEditRow(sb, cls, teachers, detailCleanups, onReloadTab));
      if (!cls.is_archived) {
        appendActiveClassRosterControls(detailHost, {
          sb,
          cls,
          activeSchoolId,
          clsCode,
          pendingReqs,
          students,
          detailCleanups,
          onReloadDetail: loadClassDetails,
        });
      }
      appendClassSubjectTeachers(detailHost, {
        sb,
        cls,
        allSubjects,
        rawSubjects,
        teachers,
        assignedMap,
        summaryBySubject,
        hasClassSubjects,
        detailCleanups,
        onReloadDetail: loadClassDetails,
      });
    });
  }

  let loaded = false;
  const expandBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        detailHost.hidden = !detailHost.hidden;
        expandBtn.textContent = detailHost.hidden ? 'Quản lý chi tiết lớp' : 'Thu gọn';
        if (!detailHost.hidden && !loaded) {
          loaded = true;
          loadClassDetails();
        }
      },
    },
    'Quản lý chi tiết lớp'
  );

  const hrName = teacherNameMap.get(cls.homeroom_teacher_id);
  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        null,
        h(
          'h4',
          { className: 'kv-app-card-title', style: { marginBottom: '4px' } },
          `Lớp ${cls.name} (Khối ${cls.grade_id})`,
          cls.is_archived ? ' · Đã lưu trữ' : ''
        ),
        h(
          'div',
          { className: 'kv-pill-row' },
          hrName
            ? h('span', { className: 'kv-role-chip', dataset: { roleKind: 'homeroom' } }, `QL lớp: ${hrName}`)
            : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán giáo viên quản lý')
        )
      ),
      expandBtn
    ),
    detailHost
  );
}

export async function renderSchoolClassesTab(ctx) {
  const { sb, activeSchoolId, bodyHost, ws, fetchSchoolTeachers, setSubCleanup } = ctx;
  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách lớp học...'));

  let subjectsRes = await sb
    .from('subjects')
    .select('id, grade_id, name, full_name, slug, school_id, is_hidden, color_light, color_dark')
    .eq('school_id', activeSchoolId)
    .order('sort');
  if (subjectsRes.error && isMissingSchemaError(subjectsRes.error)) {
    subjectsRes = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, school_id, is_hidden')
      .eq('school_id', activeSchoolId)
      .order('sort');
  }

  const [teachers, classesRes] = await Promise.all([
    fetchSchoolTeachers(activeSchoolId),
    sb
      .from('classes')
      .select('id, school_id, name, grade_id, homeroom_teacher_id, is_archived')
      .eq('school_id', activeSchoolId)
      .order('grade_id')
      .order('name'),
  ]);

  const cleanups = [];
  const rowCleanups = [];
  cleanups.push(() => rowCleanups.splice(0).forEach((fn) => fn()));
  setSubCleanup(() => cleanups.splice(0).forEach((fn) => fn()));

  const reload = () => renderSchoolClassesTab(ctx);
  const rawSubjects = subjectsRes.data || [];
  const allSubjects = rawSubjects.filter((s) => !s.is_hidden);
  const { createDrawer, toggleCreateBtn } = buildCreateClassDrawer(sb, activeSchoolId, teachers, allSubjects, cleanups, reload);

  let showArchived = false;
  let gradeFilter = 'all';
  let classSearch = '';
  const listWrap = h('div', { className: 'kv-app-stack' });
  const allClasses = classesRes.data || [];
  const teacherNameMap = new Map(teachers.map((t) => [t.id, t.display_name]));

  function drawClasses() {
    rowCleanups.splice(0).forEach((fn) => fn());
    clearEl(listWrap);
    const filtered = allClasses.filter((c) => {
      if (!showArchived && c.is_archived) return false;
      if (gradeFilter !== 'all' && String(c.grade_id) !== gradeFilter) return false;
      if (classSearch) {
        const txt = `${c.name || ''} khối ${c.grade_id} ${teacherNameMap.get(c.homeroom_teacher_id) || ''}`.toLowerCase();
        if (!txt.includes(classSearch)) return false;
      }
      return true;
    });
    if (!filtered.length) {
      listWrap.appendChild(renderStateBox('empty', 'Không có lớp học nào phù hợp.'));
      return;
    }

    filtered.forEach((cls) => {
      listWrap.appendChild(
        buildSchoolClassCard(cls, {
          sb,
          activeSchoolId,
          teachers,
          allSubjects,
          rawSubjects,
          teacherNameMap,
          rowCleanups,
          onReloadTab: reload,
        })
      );
    });
  }

  ws.setTopBar({
    title: 'Danh sách lớp học',
    searchPlaceholder: 'Tìm lớp theo tên, khối hoặc GV quản lý lớp...',
    debounceMs: 120,
    onSearch: (q) => {
      classSearch = String(q || '').trim().toLowerCase();
      drawClasses();
    },
  });

  const gradeFilterTabs = createSlidingTabs({
    ariaLabel: 'Lọc lớp theo khối',
    activeKey: gradeFilter,
    items: [
      { key: 'all', label: 'Tất cả khối' },
      { key: '10', label: 'Khối 10' },
      { key: '11', label: 'Khối 11' },
      { key: '12', label: 'Khối 12' },
    ],
    onChange: (key) => {
      gradeFilter = key;
      drawClasses();
    },
  });
  cleanups.push(() => gradeFilterTabs.destroy());

  const archivedPill = createCheckPill({
    label: 'Hiện lớp lưu trữ',
    checked: false,
    onChange: (checked) => {
      showArchived = checked;
      drawClasses();
    },
  });

  const filterRow = h(
    'div',
    { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
    gradeFilterTabs.element,
    h('div', { className: 'kv-pill-row' }, archivedPill.element, toggleCreateBtn)
  );

  drawClasses();
  await swapLoadingToContent(bodyHost, () => {
    bodyHost.append(filterRow, createDrawer, listWrap);
  });
}
