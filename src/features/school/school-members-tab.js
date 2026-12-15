// src/features/school/school-members-tab.js — Tab "Thành viên" và mã mời trường.
import { isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { triggerPushOutbox } from '../../app/push-client.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function buildMemberAvatar(displayName, avatarPath, userId = null) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'T',
    onOpenProfile: openPublicProfileCard,
  });
}

function buildSchoolInviteCard(sb, activeSchoolId, inviteCode, onReload) {
  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Mã mời tham gia trường'),
    h(
      'div',
      { className: 'kv-inline-form', style: { justifyContent: 'space-between' } },
      h(
        'span',
        { className: 'kv-chip', style: { fontSize: '14px', letterSpacing: '0.1em' } },
        inviteCode ? inviteCode : 'Đang tắt'
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        inviteCode
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () =>
                  navigator.clipboard?.writeText(inviteCode).then(() => showToast('Đã sao chép mã mời!')),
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
              const { error } = await sb.rpc('school_set_invite', { p_school: activeSchoolId, p_enabled: true });
              if (error) showToast(translateError(error));
              else {
                showToast(inviteCode ? 'Đã đổi sang mã mời mới.' : 'Đã bật mã mời trường.');
                onReload();
              }
            },
          },
          inviteCode ? 'Đổi mã' : 'Bật mã mời'
        ),
        inviteCode
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-danger is-sm',
                onClick: async () => {
                  const { error } = await sb.rpc('school_set_invite', { p_school: activeSchoolId, p_enabled: false });
                  if (error) showToast(translateError(error));
                  else {
                    showToast('Đã tắt mã mời trường.');
                    onReload();
                  }
                },
              },
              'Tắt mã'
            )
          : null
      )
    )
  );
}

function buildSchoolJoinRequestsCard(sb, reqs, onReload) {
  if (!reqs.length) return null;
  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, `Yêu cầu xin vào trường (${reqs.length})`),
    reqs.map((rq) => {
      const rqName = rq.profiles?.display_name || rq.user_id;
      const handleDecision = async (approve) => {
        const { error } = await sb.rpc('school_handle_join_request', { p_request: rq.id, p_approve: approve });
        if (error) showToast(translateError(error));
        else {
          triggerPushOutbox();
          showToast(approve ? 'Đã duyệt thành viên vào trường.' : 'Đã từ chối yêu cầu.');
          onReload();
        }
      };
      return h(
        'div',
        { className: 'kv-compact-row is-multi-action' },
        h(
          'div',
          { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
          buildMemberAvatar(rqName, rq.profiles?.avatar_path, rq.user_id),
          h('span', { className: 'kv-compact-title' }, `${rqName} · ${formatDateTime(rq.created_at)}`)
        ),
        h(
          'div',
          { className: 'kv-pill-row' },
          h('button', { type: 'button', className: 'kv-app-btn is-primary is-sm', onClick: () => handleDecision(true) }, 'Duyệt'),
          h('button', { type: 'button', className: 'kv-app-btn is-danger is-sm', onClick: () => handleDecision(false) }, 'Từ chối')
        )
      );
    })
  );
}

function buildAddMemberDrawer(sb, activeSchoolId, onReload) {
  const emailInput = h('input', {
    type: 'email',
    className: 'kv-app-input',
    placeholder: 'Nhập email tài khoản để thêm nhanh...',
  });
  const addEmailBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const email = emailInput.value.trim();
        if (!email) return;
        addEmailBtn.disabled = true;
        try {
          const { data, error } = await sb.rpc('school_add_member', { p_school: activeSchoolId, p_email: email });
          if (error) throw error;
          emailInput.value = '';
          showToast(`Đã thêm ${data?.display_name || email} vào trường.`);
          onReload();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          addEmailBtn.disabled = false;
        }
      },
    },
    'Thêm bằng email'
  );

  const userPicker = createUserPicker({
    preferSchoolId: activeSchoolId,
    placeholder: 'Hoặc tìm theo tên hiển thị / email...',
    actionLabel: 'Thêm vào trường',
    onSelect: async (u) => {
      let res = await sb.rpc('school_add_member', { p_school: activeSchoolId, p_user: u.id });
      if (res.error && isMissingSchemaError(res.error)) {
        if (u.email && !u.email.includes('***')) {
          res = await sb.rpc('school_add_member', { p_school: activeSchoolId, p_email: u.email });
        } else {
          showToast('Hãy nhập email trực tiếp ở ô phía trên để thêm tài khoản này.');
          return;
        }
      }
      if (res.error) showToast(translateError(res.error));
      else {
        showToast(`Đã thêm ${u.display_name} vào trường.`);
        onReload();
      }
    },
  });

  const addDrawer = h(
    'div',
    { className: 'kv-drawer-card', hidden: true },
    h('span', { className: 'kv-app-card-title' }, 'Thêm thành viên vào trường'),
    h('div', { className: 'kv-inline-form' }, emailInput, addEmailBtn),
    userPicker.element
  );

  const toggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        addDrawer.hidden = !addDrawer.hidden;
        toggleBtn.textContent = addDrawer.hidden ? '+ Thêm thành viên' : 'Đóng khung thêm';
        if (!addDrawer.hidden) requestAnimationFrame(() => emailInput.focus());
      },
    },
    '+ Thêm thành viên'
  );

  return { addDrawer, toggleBtn, destroy: () => userPicker.destroy() };
}

function buildSchoolMemberRow(m, { sb, me, activeSchoolId, roleBadgesByUser, onReload }) {
  const badges = roleBadgesByUser.get(m.id) || [];
  const badgeNodes = badges.length
    ? badges.map((b) => h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label))
    : [
        m.is_teacher
          ? h('span', { className: 'kv-role-chip', dataset: { roleKind: 'teacher' } }, 'Giáo viên')
          : h('span', { className: 'kv-chip' }, 'Thành viên trường'),
      ];

  const teacherBtn = h(
    'button',
    {
      type: 'button',
      className: `kv-app-btn is-sm ${m.is_teacher ? 'is-ghost' : 'is-primary'}`,
      onClick: async () => {
        teacherBtn.disabled = true;
        try {
          const { error } = await sb.rpc('school_set_teacher', {
            p_school: activeSchoolId,
            p_user: m.id,
            p_on: !m.is_teacher,
          });
          if (error) throw error;
          showToast(
            !m.is_teacher
              ? `Đã cấp quyền Giáo viên trường cho ${m.display_name || 'thành viên'}.`
              : `Đã gỡ quyền Giáo viên của ${m.display_name || 'thành viên'}.`
          );
          if (m.id === me.id) await refreshSession().catch(() => {});
          onReload();
        } catch (err) {
          showToast(translateError(err));
          teacherBtn.disabled = false;
        }
      },
    },
    m.is_teacher ? '✓ Giáo viên (Gỡ)' : '+ Cấp Giáo viên'
  );

  return h(
    'div',
    { className: 'kv-compact-row is-multi-action', style: { gap: '10px' } },
    h(
      'div',
      { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
      buildMemberAvatar(m.display_name, m.avatar_path, m.id),
      h(
        'div',
        { style: { minWidth: 0, flex: 1 } },
        h('div', { className: 'kv-compact-title' }, m.display_name || m.id),
        h('div', { className: 'kv-pill-row', style: { marginTop: '3px', gap: '5px' } }, ...badgeNodes)
      )
    ),
    h(
      'div',
      { className: 'kv-pill-row' },
      teacherBtn,
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-danger is-sm',
          onClick: () => {
            openConfirmDialog({
              title: 'Xóa thành viên khỏi trường?',
              message: `Xóa "${m.display_name}" khỏi trường? Nếu người này còn giữ vai trò (GVCN/GVBM/Quản lý), cần gỡ vai trò trước.`,
              confirmText: 'Xóa khỏi trường',
              danger: true,
              onConfirm: async () => {
                const { error } = await sb.rpc('school_remove_member', {
                  p_school: activeSchoolId,
                  p_user: m.id,
                });
                if (error) {
                  showToast(translateError(error));
                  return false;
                }
                showToast('Đã xóa thành viên khỏi trường.');
                onReload();
                return true;
              },
            });
          },
        },
        'Xóa'
      )
    )
  );
}

export async function renderSchoolMembersTab(ctx) {
  const { sb, me, activeSchoolId, bodyHost, ws, setSubCleanup } = ctx;
  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải thông tin thành viên trường...'));

  const [inviteRes, reqRes, membersRes] = await Promise.all([
    sb.from('school_invites').select('school_id, code').eq('school_id', activeSchoolId).maybeSingle(),
    sb
      .from('school_join_requests')
      .select('id, user_id, status, created_at, profiles!school_join_requests_user_id_fkey(display_name, avatar_path)')
      .eq('school_id', activeSchoolId)
      .eq('status', 'pending')
      .order('created_at', { ascending: true }),
    sb
      .from('profiles')
      .select('id, display_name, avatar_path, is_teacher, role, created_at')
      .eq('school_id', activeSchoolId)
      .order('is_teacher', { ascending: false })
      .order('display_name')
      .range(0, 99),
  ]);

  const members = membersRes.data || [];
  const roleBadgesByUser = new Map();
  if (members.length > 0) {
    const badgeRes = await sb.rpc('list_user_role_badges', {
      p_users: members.map((m) => m.id),
      p_school: activeSchoolId,
    });
    if (!badgeRes.error && Array.isArray(badgeRes.data)) {
      badgeRes.data.forEach((row) => {
        if (row?.user_id && Array.isArray(row.badges)) {
          roleBadgesByUser.set(row.user_id, row.badges);
        }
      });
    }
  }

  const reload = () => renderSchoolMembersTab(ctx);
  const inviteCard = buildSchoolInviteCard(sb, activeSchoolId, inviteRes.data?.code || null, reload);
  const reqCard = buildSchoolJoinRequestsCard(sb, reqRes.data || [], reload);
  const { addDrawer, toggleBtn, destroy } = buildAddMemberDrawer(sb, activeSchoolId, reload);

  let memberFilter = '';
  const memListHost = h('div', { className: 'kv-app-stack' });
  const memCard = h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        null,
        h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, `Thành viên trường (${members.length})`),
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: '2px 0 0' } },
          'Cấp quyền Giáo viên độc lập trong trường này để có thể phân công Quản lý lớp hoặc Quản lý môn.'
        )
      ),
      toggleBtn
    ),
    addDrawer,
    memListHost
  );

  function drawMembers() {
    clearEl(memListHost);
    const filtered = memberFilter
      ? members.filter((m) => {
          const badges = roleBadgesByUser.get(m.id) || [];
          const badgeTxt = badges.map((b) => b.label || '').join(' ');
          return `${m.display_name || ''} ${m.is_teacher ? 'giáo viên' : 'học sinh'} ${badgeTxt}`
            .toLowerCase()
            .includes(memberFilter);
        })
      : members;

    if (!filtered.length) {
      memListHost.appendChild(
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          memberFilter ? 'Không tìm thấy thành viên khớp từ khóa.' : 'Trường chưa có thành viên nào.'
        )
      );
      return;
    }

    filtered.forEach((m) => {
      memListHost.appendChild(
        buildSchoolMemberRow(m, { sb, me, activeSchoolId, roleBadgesByUser, onReload: reload })
      );
    });
  }

  ws.setTopBar({
    title: 'Thành viên và mã mời trường',
    searchPlaceholder: 'Tìm thành viên trường theo tên hoặc nhãn phân quyền...',
    debounceMs: 120,
    onSearch: (q) => {
      memberFilter = String(q || '').trim().toLowerCase();
      drawMembers();
    },
  });
  drawMembers();

  setSubCleanup(destroy);
  await swapLoadingToContent(bodyHost, () => {
    bodyHost.append(inviteCard);
    if (reqCard) bodyHost.appendChild(reqCard);
    bodyHost.appendChild(memCard);
  });
}
