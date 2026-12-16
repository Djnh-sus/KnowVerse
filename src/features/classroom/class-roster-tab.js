// src/features/classroom/class-roster-tab.js — Tab "Danh sách học sinh" (mã mời, duyệt nhiều yêu cầu, nhập hàng loạt, sĩ số).
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { buildInviteCodeCard, buildJoinRequestsCard } from '../shared/invite-and-requests-cards.js';
import { openClassBulkImportModal } from './class-bulk-import-modal.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function buildStudentAvatar(userId, displayName, avatarPath) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'H',
    onOpenProfile: openPublicProfileCard,
  });
}

async function resolvePendingRequests(sb, classId, clsReqRpcRes) {
  if (!clsReqRpcRes.error && Array.isArray(clsReqRpcRes.data)) {
    return clsReqRpcRes.data.map((rq) => ({
      id: rq.request_id || rq.id,
      user_id: rq.user_id,
      display_name: rq.display_name || rq.user_id,
      avatar_path: rq.avatar_path || null,
      created_at: rq.created_at,
    }));
  }
  if (clsReqRpcRes.error && isMissingSchemaError(clsReqRpcRes.error)) {
    const fbReq = await sb
      .from('class_join_requests')
      .select('id, user_id, status, created_at, profiles!class_join_requests_user_id_fkey(display_name, avatar_path)')
      .eq('class_id', classId)
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    if (!fbReq.error && Array.isArray(fbReq.data)) {
      return fbReq.data.map((rq) => ({
        id: rq.id,
        user_id: rq.user_id,
        display_name: rq.profiles?.display_name || rq.user_id,
        avatar_path: rq.profiles?.avatar_path || null,
        created_at: rq.created_at,
      }));
    }
  }
  return [];
}

function buildAddStudentDrawer(sb, activeClass, { getStudents, onReload }) {
  const emailInp = h('input', {
    type: 'email',
    className: 'kv-app-input',
    placeholder: 'Nhập email học sinh để thêm vào lớp...',
  });
  const addBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const email = emailInp.value.trim();
        if (!email) return;
        addBtn.disabled = true;
        try {
          const { error: aErr } = await sb.rpc('teacher_add_member', {
            p_class: activeClass.class_id,
            p_email: email,
          });
          if (aErr) throw aErr;
          emailInp.value = '';
          showToast('Đã thêm học sinh vào lớp!');
          onReload();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          addBtn.disabled = false;
        }
      },
    },
    '+ Thêm bằng email'
  );

  const picker = createUserPicker({
    preferSchoolId: activeClass.school_id,
    placeholder: 'Hoặc tìm theo tên tài khoản / email để thêm vào lớp...',
    actionLabel: 'Thêm vào lớp',
    onSelect: async (u) => {
      let res = await sb.rpc('teacher_add_member', {
        p_class: activeClass.class_id,
        p_user: u.id,
      });
      if (res.error && isMissingSchemaError(res.error)) {
        if (u.email && !u.email.includes('***')) {
          res = await sb.rpc('teacher_add_member', {
            p_class: activeClass.class_id,
            p_email: u.email,
          });
        } else {
          showToast('Nhập email học sinh trực tiếp ở ô phía trên.');
          return;
        }
      }
      if (res.error) showToast(translateError(res.error));
      else {
        showToast(`Đã thêm ${u.display_name} vào lớp ${activeClass.name}.`);
        onReload();
      }
    },
  });

  const addDrawer = h(
    'div',
    { className: 'kv-drawer-card', hidden: true },
    h('div', { className: 'kv-inline-form' }, emailInp, addBtn),
    picker.element
  );

  const bulkImportBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () =>
        openClassBulkImportModal({
          sb,
          activeClass,
          existingStudents: getStudents(),
          onImported: onReload,
        }),
    },
    'Nhập danh sách'
  );

  const toggleAddBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        addDrawer.hidden = !addDrawer.hidden;
        toggleAddBtn.textContent = addDrawer.hidden ? '+ Thêm học sinh' : 'Đóng khung thêm';
        if (!addDrawer.hidden) requestAnimationFrame(() => emailInp.focus());
      },
    },
    '+ Thêm học sinh'
  );

  return {
    toggleBar: h(
      'div',
      { className: 'kv-pill-row', style: { justifyContent: 'flex-end' } },
      bulkImportBtn,
      toggleAddBtn
    ),
    addDrawer,
    destroy: () => picker.destroy(),
  };
}

function buildStudentRow(student, { sb, activeClass, onReload }) {
  const sid = student.student_id || student.user_id || student.id;
  const sName = student.display_name || sid;

  return h(
    'div',
    { className: 'kv-compact-row' },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 } },
      buildStudentAvatar(sid, sName, student.avatar_path),
      h('span', { className: 'kv-compact-title' }, sName)
    ),
    h(
      'div',
      { className: 'kv-pill-row' },
      student.added_at
        ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(student.added_at))
        : null,
      activeClass.canManageRoster
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-danger is-sm',
              onClick: () => {
                openConfirmDialog({
                  title: 'Xóa học sinh khỏi lớp?',
                  message: `Xóa "${sName}" khỏi lớp ${activeClass.name}?`,
                  confirmText: 'Xóa khỏi lớp',
                  danger: true,
                  onConfirm: async () => {
                    const { error: rErr } = await sb.rpc('teacher_remove_member', {
                      p_class: activeClass.class_id,
                      p_student: sid,
                    });
                    if (rErr) {
                      showToast(translateError(rErr));
                      return false;
                    }
                    showToast('Đã xóa học sinh khỏi lớp.');
                    onReload();
                    return true;
                  },
                });
              },
            },
            'Xóa'
          )
        : null
    )
  );
}

function renderStudentList(rosterHost, { allStudents, query, hasTopCards, sb, activeClass, onReload }) {
  clearEl(rosterHost);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? allStudents.filter((st) => (st.display_name || st.student_id || '').toLowerCase().includes(q))
    : allStudents;

  if (!filtered.length) {
    rosterHost.appendChild(
      renderStateBox(
        'empty',
        q ? 'Không tìm thấy học sinh nào khớp từ khóa.' : 'Lớp chưa có học sinh nào.',
        { inline: hasTopCards }
      )
    );
    return;
  }

  const listCard = h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'h3',
      { className: 'kv-app-card-title' },
      q
        ? `Kết quả lọc: ${filtered.length}/${allStudents.length} học sinh`
        : `Sĩ số: ${allStudents.length} học sinh`
    )
  );
  filtered.forEach((st) => {
    listCard.appendChild(buildStudentRow(st, { sb, activeClass, onReload }));
  });
  rosterHost.appendChild(listCard);
}

export async function renderClassRosterTab(ctx) {
  const { sb, activeClass, bodyHost, ws, setSubCleanup } = ctx;
  let rosterQuery = '';
  let allStudents = [];
  let pickerCleanup = null;
  const rosterHost = h('div', { className: 'kv-app-stack' });
  const hasTopCards = Boolean(activeClass.canManageRoster && !activeClass.is_archived);

  const cleanupPicker = () => {
    if (!pickerCleanup) return;
    try {
      pickerCleanup();
    } catch {
      // Bỏ qua
    }
    pickerCleanup = null;
  };

  let controller = null;
  const reload = () => controller?.reload();

  const draw = () =>
    renderStudentList(rosterHost, {
      allStudents,
      query: rosterQuery,
      hasTopCards,
      sb,
      activeClass,
      onReload: reload,
    });

  ws.setTopBar({
    title: `Danh sách học sinh · Lớp ${activeClass.name}`,
    searchPlaceholder: 'Tìm học sinh trong lớp theo tên...',
    debounceMs: 120,
    onSearch: (q) => {
      rosterQuery = q || '';
      draw();
    },
  });

  controller = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải danh sách học sinh...',
    errorTitle: 'Không tải được danh sách học sinh',
    async onLoad() {
      const [rosterRes, clsInviteRes, clsReqRpcRes] = await Promise.all([
        sb.rpc('class_roster', { p_class: activeClass.class_id }),
        hasTopCards
          ? sb.from('class_invites').select('class_id, code').eq('class_id', activeClass.class_id).maybeSingle()
          : Promise.resolve({ data: null, error: null }),
        hasTopCards
          ? sb.rpc('class_pending_requests', { p_class: activeClass.class_id })
          : Promise.resolve({ data: [], error: null }),
      ]);

      if (rosterRes.error) throw rosterRes.error;

      const pendingReqs = hasTopCards
        ? await resolvePendingRequests(sb, activeClass.class_id, clsReqRpcRes)
        : [];
      const students = Array.isArray(rosterRes.data) ? rosterRes.data : [];

      return {
        students,
        clsInviteRes,
        pendingReqs,
      };
    },
    onRender({ students, clsInviteRes, pendingReqs }) {
      cleanupPicker();
      allStudents = students;

      if (hasTopCards) {
        if (!clsInviteRes.error) {
          const clsCode = clsInviteRes.data?.code || null;
          bodyHost.appendChild(
            buildInviteCodeCard({
              title: 'Mã mời tham gia lớp',
              inviteCode: clsCode,
              copyToast: 'Đã sao chép mã mời lớp!',
              onEnable: async () => {
                const { error: iErr } = await sb.rpc('class_set_invite', {
                  p_class: activeClass.class_id,
                  p_enabled: true,
                });
                if (iErr) {
                  showToast(translateError(iErr, 'Tính năng mã mời lớp hiện chưa sẵn sàng trên máy chủ.'));
                } else {
                  showToast(clsCode ? 'Đã đổi mã mời lớp.' : 'Đã bật mã mời lớp.');
                  reload();
                }
              },
              onDisable: async () => {
                const { error: iErr } = await sb.rpc('class_set_invite', {
                  p_class: activeClass.class_id,
                  p_enabled: false,
                });
                if (iErr) showToast(translateError(iErr));
                else {
                  showToast('Đã tắt mã mời lớp.');
                  reload();
                }
              },
            })
          );
        }

        if (pendingReqs.length > 0) {
          const reqCard = buildJoinRequestsCard({
            title: `Yêu cầu xin vào lớp (${pendingReqs.length})`,
            requests: pendingReqs,
            avatarFallbackChar: 'H',
            approveToast: 'Đã duyệt học sinh vào lớp.',
            rejectToast: 'Đã từ chối yêu cầu.',
            enableBulk: true,
            concurrency: 4,
            onHandleOne: (rq, approve) =>
              sb.rpc('class_handle_join_request', {
                p_request: rq.id,
                p_approve: approve,
              }),
            onReload: reload,
          });
          if (reqCard) bodyHost.appendChild(reqCard);
        }

        const drawer = buildAddStudentDrawer(sb, activeClass, {
          getStudents: () => allStudents,
          onReload: reload,
        });
        pickerCleanup = drawer.destroy;
        bodyHost.append(drawer.toggleBar, drawer.addDrawer);
      }

      bodyHost.appendChild(rosterHost);
      draw();
    },
  });

  setSubCleanup(() => {
    controller.destroy();
    cleanupPicker();
  });

  await controller.run();
}
