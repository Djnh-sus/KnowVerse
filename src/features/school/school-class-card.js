// src/features/school/school-class-card.js — Thẻ chi tiết lớp học (sửa lớp, mã mời, yêu cầu vào lớp, học sinh, phân công GV bộ môn).
import { isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { renderSubjectSquareSwatch } from '../admin/subject-ui-parts.js';
import { buildClassSubjectTeacherRow } from '../shared/class-subject-teacher-control.js';
import { buildInviteCodeCard, buildJoinRequestsCard } from '../shared/invite-and-requests-cards.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { createCustomSelect, buildTeacherSelectConfig } from '../../ui/select.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h } from '../../ui/dom.js';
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
    buildInviteCodeCard({
      title: 'Mã mời lớp:',
      inviteCode: clsCode,
      copyToast: 'Đã sao chép mã mời lớp!',
      compact: true,
      onEnable: async () => {
        const { error } = await sb.rpc('class_set_invite', { p_class: cls.id, p_enabled: true });
        if (error) showToast(translateError(error));
        else {
          showToast(clsCode ? 'Đã đổi mã mời lớp.' : 'Đã bật mã mời lớp.');
          onReloadDetail();
        }
      },
      onDisable: async () => {
        const { error } = await sb.rpc('class_set_invite', { p_class: cls.id, p_enabled: false });
        if (error) showToast(translateError(error));
        else {
          showToast('Đã tắt mã mời lớp.');
          onReloadDetail();
        }
      },
    })
  );

  const reqCard = buildJoinRequestsCard({
    title: `Yêu cầu xin vào lớp (${pendingReqs.length}):`,
    requests: pendingReqs,
    avatarFallbackChar: 'T',
    approveToast: 'Đã duyệt vào lớp.',
    rejectToast: 'Đã từ chối.',
    enableBulk: true,
    compact: true,
    concurrency: 4,
    onHandleOne: (rq, approve) =>
      sb.rpc('class_handle_join_request', {
        p_request: rq.request_id || rq.id,
        p_approve: approve,
      }),
    onReload: onReloadDetail,
  });
  if (reqCard) detailHost.appendChild(reqCard);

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
      hasClassSubjects ? h('span', { className: 'kv-chip' }, `${enabledCount} môn`) : null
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

      const rowCtrl = buildClassSubjectTeacherRow({
        sb,
        cls,
        sub,
        teachers,
        teacherId: curTeacher,
        disabled: Boolean(cls.is_archived),
        showSwatch: true,
        extraActions: disableBtn ? [disableBtn] : [],
        onChanged: (nextTeacherId) => {
          curTeacher = nextTeacherId || '';
        },
      });
      detailCleanups.push(() => rowCtrl.destroy());
      detailHost.appendChild(rowCtrl.element);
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

export function buildSchoolClassCard(
  cls,
  { sb, activeSchoolId, teachers, allSubjects, rawSubjects, teacherNameMap, rowCleanups, onReloadTab }
) {
  const detailHost = h('div', {
    hidden: true,
    className: 'kv-app-stack',
    style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--line)' },
  });
  const detailCleanups = [];
  const flushDetailCleanups = () => detailCleanups.splice(0).forEach((fn) => fn());

  const detailCtrl = createAsyncTabController({
    container: detailHost,
    loadingText: 'Đang tải chi tiết lớp...',
    errorTitle: 'Không tải được chi tiết lớp',
    onLoad: async () => {
      flushDetailCleanups();
      const [cstRes, invRes, reqRpcRes, rosterRes, summaryRes] = await Promise.all([
        sb.from('class_subject_teachers').select('subject_id, teacher_id').eq('class_id', cls.id),
        sb.from('class_invites').select('class_id, code').eq('class_id', cls.id).maybeSingle(),
        sb.rpc('class_pending_requests', { p_class: cls.id }),
        sb.rpc('class_roster', { p_class: cls.id }),
        sb.rpc('get_class_subject_data_summary', { p_class: cls.id }),
      ]);
      if (cstRes.error) throw cstRes.error;
      if (invRes.error && !isMissingSchemaError(invRes.error)) throw invRes.error;
      if (reqRpcRes.error && !isMissingSchemaError(reqRpcRes.error)) throw reqRpcRes.error;
      if (rosterRes.error && !isMissingSchemaError(rosterRes.error)) throw rosterRes.error;
      if (summaryRes.error && !isMissingSchemaError(summaryRes.error)) throw summaryRes.error;

      const hasClassSubjects = !summaryRes.error;
      return {
        assignedMap: new Map((cstRes.data || []).map((r) => [r.subject_id, r.teacher_id])),
        clsCode: invRes.data?.code || null,
        pendingReqs: Array.isArray(reqRpcRes.data) ? reqRpcRes.data : [],
        students: Array.isArray(rosterRes.data) ? rosterRes.data : [],
        hasClassSubjects,
        summaryBySubject: hasClassSubjects
          ? new Map((summaryRes.data || []).map((r) => [r.subject_id, r]))
          : null,
      };
    },
    onRender: ({ assignedMap, clsCode, pendingReqs, students, hasClassSubjects, summaryBySubject }) => {
      const reloadDetail = () => detailCtrl.run();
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
          onReloadDetail: reloadDetail,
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
        onReloadDetail: reloadDetail,
      });
    },
  });

  rowCleanups.push(() => {
    detailCtrl.destroy();
    flushDetailCleanups();
  });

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
          detailCtrl.run();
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
