// src/features/school/school-members-tab.js — Tab "Thành viên" và mã mời trường (phân trang "Tải thêm" & duyệt hàng loạt).
import { isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { createLoadMoreRow } from '../shared/contribution-row.js';
import { buildInviteCodeCard, buildJoinRequestsCard } from '../shared/invite-and-requests-cards.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const PAGE_SIZE = 50;

function buildMemberAvatar(displayName, avatarPath, userId = null) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'T',
    onOpenProfile: openPublicProfileCard,
  });
}

async function fetchRoleBadgesIntoMap(sb, schoolId, memberBatch, roleBadgesByUser) {
  if (!Array.isArray(memberBatch) || !memberBatch.length) return;
  const badgeRes = await sb.rpc('list_user_role_badges', {
    p_users: memberBatch.map((m) => m.id),
    p_school: schoolId,
  });
  if (!badgeRes.error && Array.isArray(badgeRes.data)) {
    badgeRes.data.forEach((row) => {
      if (row?.user_id && Array.isArray(row.badges)) {
        roleBadgesByUser.set(row.user_id, row.badges);
      }
    });
  }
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

  let memberFilter = '';
  let drawerDestroy = null;

  const disposeDrawer = () => {
    if (!drawerDestroy) return;
    try {
      drawerDestroy();
    } catch {
      // Bỏ qua
    }
    drawerDestroy = null;
  };

  ws.setTopBar({ title: 'Thành viên và mã mời trường' });

  const tabCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải thông tin thành viên trường...',
    errorTitle: 'Không tải được danh sách thành viên',
    onLoad: async ({ isCurrent }) => {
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
          .range(0, PAGE_SIZE - 1),
      ]);
      if (membersRes.error) throw membersRes.error;
      if (inviteRes.error && !isMissingSchemaError(inviteRes.error)) throw inviteRes.error;
      if (reqRes.error && !isMissingSchemaError(reqRes.error)) throw reqRes.error;

      const members = Array.isArray(membersRes.data) ? membersRes.data : [];
      const roleBadgesByUser = new Map();
      await fetchRoleBadgesIntoMap(sb, activeSchoolId, members, roleBadgesByUser);
      if (!isCurrent()) return null;

      return {
        inviteCode: inviteRes.data?.code || null,
        reqs: Array.isArray(reqRes.data) ? reqRes.data : [],
        members,
        hasMore: members.length === PAGE_SIZE,
        roleBadgesByUser,
      };
    },
    onRender: (data, { isCurrent }) => {
      if (!data) return;
      disposeDrawer();

      const { inviteCode, reqs, members, roleBadgesByUser } = data;
      let hasMore = data.hasMore;
      let loadingMore = false;

      const reload = () => tabCtrl.reload();

      const inviteCard = buildInviteCodeCard({
        title: 'Mã mời tham gia trường',
        inviteCode,
        copyToast: 'Đã sao chép mã mời!',
        onEnable: async () => {
          const { error } = await sb.rpc('school_set_invite', { p_school: activeSchoolId, p_enabled: true });
          if (error) showToast(translateError(error));
          else {
            showToast(inviteCode ? 'Đã đổi sang mã mời mới.' : 'Đã bật mã mời trường.');
            reload();
          }
        },
        onDisable: async () => {
          const { error } = await sb.rpc('school_set_invite', { p_school: activeSchoolId, p_enabled: false });
          if (error) showToast(translateError(error));
          else {
            showToast('Đã tắt mã mời trường.');
            reload();
          }
        },
      });

      const reqCard = buildJoinRequestsCard({
        title: `Yêu cầu xin vào trường (${reqs.length})`,
        requests: reqs,
        avatarFallbackChar: 'T',
        approveToast: 'Đã duyệt thành viên vào trường.',
        rejectToast: 'Đã từ chối yêu cầu.',
        enableBulk: true,
        compact: false,
        concurrency: 4,
        onHandleOne: (rq, approve) =>
          sb.rpc('school_handle_join_request', { p_request: rq.id, p_approve: approve }),
        onReload: reload,
      });

      const drawer = buildAddMemberDrawer(sb, activeSchoolId, reload);
      drawerDestroy = drawer.destroy;

      const memTitleEl = h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, '');
      const syncMemTitle = () => {
        memTitleEl.textContent = `Thành viên trường (${members.length}${hasMore ? '+' : ''})`;
      };
      syncMemTitle();

      const memListHost = h('div', { className: 'kv-app-stack' });
      const loadMoreRow = createLoadMoreRow({
        buttonLabel: 'Tải thêm',
        loadingLabel: 'Đang tải thêm...',
        onLoadMore: async () => {
          if (loadingMore || !hasMore) return;
          loadingMore = true;
          loadMoreRow.update({ hasMore, loading: true, shownCount: members.length, itemLabel: 'thành viên' });
          try {
            const offset = members.length;
            const { data: batch, error } = await sb
              .from('profiles')
              .select('id, display_name, avatar_path, is_teacher, role, created_at')
              .eq('school_id', activeSchoolId)
              .order('is_teacher', { ascending: false })
              .order('display_name')
              .range(offset, offset + PAGE_SIZE - 1);
            if (error) throw error;
            if (!isCurrent()) return;

            const nextRows = Array.isArray(batch) ? batch : [];
            if (nextRows.length) {
              await fetchRoleBadgesIntoMap(sb, activeSchoolId, nextRows, roleBadgesByUser);
              if (!isCurrent()) return;
              members.push(...nextRows);
            }
            hasMore = nextRows.length === PAGE_SIZE;
            syncMemTitle();
          } catch (err) {
            if (!isCurrent()) return;
            showToast(translateError(err));
          } finally {
            loadingMore = false;
            if (isCurrent()) drawMembers();
          }
        },
      });

      const memCard = h(
        'div',
        { className: 'kv-app-card kv-app-stack' },
        h(
          'div',
          { className: 'kv-q-head is-single-action' },
          h(
            'div',
            null,
            memTitleEl,
            h(
              'p',
              { className: 'kv-app-meta', style: { margin: '2px 0 0' } },
              'Cấp quyền Giáo viên độc lập trong trường này để có thể phân công Quản lý lớp hoặc Quản lý môn.'
            )
          ),
          drawer.toggleBtn
        ),
        drawer.addDrawer,
        memListHost,
        loadMoreRow.element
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
        } else {
          filtered.forEach((m) => {
            memListHost.appendChild(
              buildSchoolMemberRow(m, { sb, me, activeSchoolId, roleBadgesByUser, onReload: reload })
            );
          });
        }

        loadMoreRow.update({
          hasMore,
          loading: loadingMore,
          shownCount: filtered.length,
          itemLabel: 'thành viên',
        });
      }

      ws.setTopBar({
        title: 'Thành viên và mã mời trường',
        searchPlaceholder: 'Tìm thành viên trường theo tên hoặc nhãn phân quyền...',
        searchValue: memberFilter,
        debounceMs: 120,
        onSearch: (q) => {
          memberFilter = String(q || '').trim().toLowerCase();
          drawMembers();
        },
      });
      drawMembers();

      bodyHost.appendChild(inviteCard);
      if (reqCard) bodyHost.appendChild(reqCard);
      bodyHost.appendChild(memCard);
    },
  });

  setSubCleanup?.(() => {
    tabCtrl.destroy();
    disposeDrawer();
  });

  await tabCtrl.run();
}
