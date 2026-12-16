// src/features/admin/admin-schools/school-detail-members.js — Mục "Thành viên & Giáo viên" trong chi tiết trường (Admin) với phân trang Tải thêm.
import { getMe, refreshSession, fetchSchoolManagersWithProfiles } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { openPublicProfileCard } from '../../content/reader-view.js';
import { createLoadMoreRow } from '../../shared/contribution-row.js';
import { createUserPicker } from '../../../ui/user-picker.js';
import { createMiniAvatar } from '../../../ui/list-rows.js';
import { h, clearEl } from '../../../ui/dom.js';
import { openConfirmDialog } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';

const MEMBERS_PAGE_SIZE = 50;

function buildAdminAvatarBtn(userId, displayName, avatarPath) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'T',
    onOpenProfile: openPublicProfileCard,
  });
}

async function fetchRoleBadgesForPage(sb, schoolId, members) {
  const map = new Map();
  if (!Array.isArray(members) || !members.length) return map;
  const bRes = await sb.rpc('list_user_role_badges', {
    p_users: members.map((m) => m.id),
    p_school: schoolId,
  });
  if (!bRes.error && Array.isArray(bRes.data)) {
    bRes.data.forEach((r) => {
      if (r?.user_id && Array.isArray(r.badges)) map.set(r.user_id, r.badges);
    });
  }
  return map;
}

async function fetchSchoolMembersPage(sb, schoolId, offset) {
  const { data, error } = await sb
    .from('profiles')
    .select('id, display_name, avatar_path, is_teacher, created_at')
    .eq('school_id', schoolId)
    .order('is_teacher', { ascending: false })
    .order('display_name')
    .range(offset, offset + MEMBERS_PAGE_SIZE);
  if (error) throw error;
  const raw = Array.isArray(data) ? data : [];
  const hasMore = raw.length > MEMBERS_PAGE_SIZE;
  const rows = hasMore ? raw.slice(0, MEMBERS_PAGE_SIZE) : raw;
  const badges = await fetchRoleBadgesForPage(sb, schoolId, rows);
  return { rows, hasMore, badges };
}

/**
 * Tải trang đầu dữ liệu Thành viên & Quản lý trường để giao cho createAsyncTabController.
 */
export async function loadSchoolDetailMembersData({ sb, school }) {
  const [firstPage, mgrsRes] = await Promise.all([
    fetchSchoolMembersPage(sb, school.id, 0),
    fetchSchoolManagersWithProfiles(sb, { schoolId: school.id, limit: 200 }),
  ]);
  if (mgrsRes.error) throw mgrsRes.error;
  return {
    firstPage,
    mgrs: mgrsRes.data || [],
  };
}

/**
 * Dựng giao diện mục "Thành viên & Giáo viên" với phân trang Tải thêm 50 thành viên/trang.
 */
export function renderSchoolDetailMembersView(
  detailStage,
  data,
  { sb, me, school, innerCleanups, onReload, isCurrent }
) {
  const { firstPage, mgrs } = data;
  const loadedMembers = [...firstPage.rows];
  const badgeMap = new Map(firstPage.badges);
  let hasMore = firstPage.hasMore;
  let loadingMore = false;
  let disposed = false;
  innerCleanups.push(() => {
    disposed = true;
  });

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

  const titleEl = h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, '');
  const listWrap = h('div', { className: 'kv-app-stack' });

  function syncHeaderCount() {
    titleEl.textContent = `Thành viên trong trường (${loadedMembers.length}${hasMore ? '+' : ''})`;
  }

  function buildMemberRow(m) {
    const badges = badgeMap.get(m.id) || [];
    return h(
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
    );
  }

  const loadMoreCtrl = createLoadMoreRow({
    buttonLabel: 'Tải thêm thành viên',
    loadingLabel: 'Đang tải thêm...',
    onLoadMore: async () => {
      if (loadingMore || !hasMore || disposed) return;
      loadingMore = true;
      loadMoreCtrl.update({ hasMore, loading: true, shownCount: loadedMembers.length, itemLabel: 'thành viên' });
      try {
        const nextPage = await fetchSchoolMembersPage(sb, school.id, loadedMembers.length);
        if (disposed || (typeof isCurrent === 'function' && !isCurrent())) return;
        for (const [uid, bList] of nextPage.badges.entries()) {
          badgeMap.set(uid, bList);
        }
        nextPage.rows.forEach((m) => {
          loadedMembers.push(m);
          listWrap.appendChild(buildMemberRow(m));
        });
        hasMore = nextPage.hasMore;
        syncHeaderCount();
      } catch (err) {
        if (!disposed) showToast(translateError(err, 'Không tải thêm được danh sách thành viên.'));
      } finally {
        loadingMore = false;
        if (!disposed) {
          loadMoreCtrl.update({ hasMore, loading: false, shownCount: loadedMembers.length, itemLabel: 'thành viên' });
        }
      }
    },
  });

  clearEl(listWrap);
  if (!loadedMembers.length) {
    listWrap.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Trường chưa có thành viên nào.'));
  } else {
    loadedMembers.forEach((m) => listWrap.appendChild(buildMemberRow(m)));
  }

  syncHeaderCount();
  loadMoreCtrl.update({ hasMore, loading: false, shownCount: loadedMembers.length, itemLabel: 'thành viên' });

  const memCard = h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    titleEl,
    addMemPicker.element,
    listWrap,
    loadMoreCtrl.element
  );

  detailStage.appendChild(memCard);
}
