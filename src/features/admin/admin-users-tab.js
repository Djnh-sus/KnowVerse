// src/features/admin/admin-users-tab.js — Tab "Người dùng" & Modal phân quyền linh hoạt của Admin.
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { resolveSubjectSwatch } from './subject-style-picker.js';
import { createCustomSelect, createSubjectGradePicker } from '../../ui/select.js';
import { createUserPicker, searchUsersByQuery } from '../../ui/user-picker.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../ui/modal.js';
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

function buildSelectedUserCard(targetUser, badges) {
  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head' },
      h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 } },
        buildAdminAvatarBtn(targetUser.id, targetUser.display_name, targetUser.avatar_path),
        h(
          'div',
          { style: { minWidth: 0 } },
          h('strong', { style: { fontSize: '15px' } }, targetUser.display_name || 'Thành viên'),
          targetUser.email ? h('p', { className: 'kv-app-meta', style: { margin: '2px 0 0' } }, targetUser.email) : null,
          badges.length
            ? h(
                'div',
                { className: 'kv-pill-row', style: { marginTop: '5px', gap: '5px' } },
                ...badges.map((b) => h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label))
              )
            : h('p', { className: 'kv-app-meta', style: { margin: '4px 0 0' } }, 'Chưa có quyền quản lý nào.')
        )
      )
    )
  );
}

function buildSubjectManagerRoleCard({ sb, me, targetUser, sysSubjects, curSubMgrs, localCleanups, onReloadModal, onChanged }) {
  const subPicker = createSubjectGradePicker({
    subjects: sysSubjects,
    includeAllGradesOption: true,
    allGradesLabel: 'Cả 3 khối (10 · 11 · 12)',
    resolveSwatch: resolveSubjectSwatch,
    ariaLabelSubject: 'Chọn môn hệ thống',
    ariaLabelGrade: 'Chọn khối',
  });
  localCleanups.push(() => subPicker.destroy());

  const addSubMgrBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      disabled: !sysSubjects.length,
      onClick: async () => {
        const gradeChoice = subPicker.getGrade();
        const grp = subPicker.getSubjectGroup();
        const row = subPicker.getSubjectRow();
        if (!grp || !row) return;
        addSubMgrBtn.disabled = true;
        try {
          if (gradeChoice === 'all') {
            const { error } = await sb.rpc('admin_set_subject_manager_by_slug', {
              p_slug: grp.slug,
              p_user: targetUser.id,
              p_on: true,
            });
            if (error) throw error;
            showToast(`Đã cấp QL môn chung · ${grp.name} (cả 3 khối).`);
          } else {
            const { error } = await sb.rpc('admin_set_subject_manager', {
              p_subject: row.id,
              p_user: targetUser.id,
              p_on: true,
            });
            if (error) throw error;
            showToast(`Đã cấp QL môn chung · ${row.name} Khối ${row.grade_id}.`);
          }
          if (targetUser.id === me.id) await refreshSession().catch(() => {});
          onChanged?.();
          await onReloadModal();
        } catch (err) {
          showToast(translateError(err));
          addSubMgrBtn.disabled = false;
        }
      },
    },
    '+ Cấp QL môn chung'
  );

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head' },
      h(
        'div',
        null,
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Quản lý môn (bên Chung)'),
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          'Quản lý bài học, duyệt bài và xử lý báo lỗi của môn học trên phạm vi Chung.'
        )
      )
    ),
    h('div', { className: 'kv-inline-form' }, subPicker.element, addSubMgrBtn),
    h(
      'div',
      { className: 'kv-pill-row' },
      curSubMgrs.length
        ? curSubMgrs.map((sm) => {
            const sInfo = sm.subjects || {};
            return h(
              'span',
              { className: 'kv-role-chip', dataset: { roleKind: 'subject_manager' } },
              `QL môn chung · ${sInfo.name || 'Môn'} (K${sInfo.grade_id || '?'}) `,
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-author-inline',
                  style: { marginLeft: '4px', textDecoration: 'none' },
                  title: 'Gỡ quyền quản lý môn này',
                  onClick: async () => {
                    const { error } = await sb.rpc('admin_set_subject_manager', {
                      p_subject: sm.subject_id,
                      p_user: targetUser.id,
                      p_on: false,
                    });
                    if (error) showToast(translateError(error));
                    else {
                      showToast('Đã gỡ quyền quản lý môn.');
                      if (targetUser.id === me.id) await refreshSession().catch(() => {});
                      onChanged?.();
                      await onReloadModal();
                    }
                  },
                },
                '×'
              )
            );
          })
        : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đang không quản lý môn chung nào.')
    )
  );
}

function buildSchoolManagerRoleCard({ sb, me, targetUser, allSchools, curSchoolMgrs, localCleanups, onReloadModal, onChanged }) {
  const assignedSchoolSet = new Set(curSchoolMgrs.map((m) => m.school_id));
  const availSchools = allSchools.filter((s) => !assignedSchoolSet.has(s.id));
  const schoolSel = createCustomSelect({
    options: availSchools.map((s) => ({ value: s.id, label: s.name })),
    value: availSchools[0]?.id || '',
    placeholder: availSchools.length ? 'Chọn trường học...' : 'Không còn trường trống',
    searchable: true,
    searchPlaceholder: 'Tìm tên trường...',
    disabled: !availSchools.length,
    ariaLabel: 'Chọn trường để cấp quyền quản lý',
    style: { minWidth: '230px', maxWidth: '320px' },
  });
  localCleanups.push(() => schoolSel.destroy());

  const addSchoolMgrBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      disabled: !availSchools.length,
      onClick: async () => {
        if (!schoolSel.value) {
          showToast('Hãy chọn trường học.');
          return;
        }
        addSchoolMgrBtn.disabled = true;
        try {
          const { error } = await sb.rpc('admin_assign_school_manager', {
            p_school: schoolSel.value,
            p_user: targetUser.id,
          });
          if (error) throw error;
          showToast('Đã cấp quyền Quản lý trường.');
          if (targetUser.id === me.id) await refreshSession().catch(() => {});
          onChanged?.();
          await onReloadModal();
        } catch (err) {
          showToast(translateError(err));
          addSchoolMgrBtn.disabled = false;
        }
      },
    },
    '+ Cấp QL trường'
  );

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head' },
      h(
        'div',
        null,
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Quản lý trường'),
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          'Quản lý thành viên, cấp quyền Giáo viên riêng trong trường đó, tạo lớp và môn riêng.'
        )
      )
    ),
    h('div', { className: 'kv-inline-form' }, schoolSel.element, addSchoolMgrBtn),
    h(
      'div',
      { className: 'kv-pill-row' },
      curSchoolMgrs.length
        ? curSchoolMgrs.map((m) =>
            h(
              'span',
              { className: 'kv-role-chip', dataset: { roleKind: 'school_manager' } },
              `QL trường · ${m.schools?.name || 'Trường'} `,
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-author-inline',
                  style: { marginLeft: '4px', textDecoration: 'none' },
                  title: 'Gỡ quyền quản lý trường',
                  onClick: async () => {
                    const { error } = await sb.rpc('admin_remove_school_manager', {
                      p_school: m.school_id,
                      p_user: targetUser.id,
                    });
                    if (error) showToast(translateError(error));
                    else {
                      showToast('Đã gỡ quyền Quản lý trường.');
                      if (targetUser.id === me.id) await refreshSession().catch(() => {});
                      onChanged?.();
                      await onReloadModal();
                    }
                  },
                },
                '×'
              )
            )
          )
        : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đang không quản lý trường nào.')
    )
  );
}

export function openAdminUserRoleModal(sb, me, initialUser = null, onChanged = null) {
  let targetUser = initialUser;

  openOverlay({
    title: 'Phân quyền quản lý (Admin)',
    subtitle: 'Cấp quyền Quản lý môn (bên Chung) hoặc Quản lý trường linh hoạt, không phụ thuộc quyền Giáo viên.',
    size: 'wide',
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      const localCleanups = [];
      const lenisCtrl = attachScopedLenis(scrollWrap, host);
      modal.onCleanup(() => {
        localCleanups.splice(0).forEach((fn) => fn());
        lenisCtrl?.destroy?.();
      });

      async function drawModalContent() {
        localCleanups.splice(0).forEach((fn) => fn());
        clearEl(host);

        const userSearchPicker = createUserPicker({
          placeholder: targetUser
            ? 'Tìm tên hoặc email khác để chuyển sang phân quyền người khác...'
            : 'Nhập tên hiển thị hoặc email tài khoản cần phân quyền...',
          actionLabel: 'Chọn phân quyền',
          onSelect: async (u) => {
            targetUser = u;
            await drawModalContent();
          },
        });
        localCleanups.push(() => userSearchPicker.destroy());
        host.appendChild(
          h(
            'div',
            { className: 'kv-app-card kv-app-stack' },
            h('span', { className: 'kv-app-card-title' }, 'Tìm tài khoản theo tên hoặc email'),
            userSearchPicker.element
          )
        );

        if (!targetUser?.id) {
          host.appendChild(renderStateBox('empty', 'Hãy tìm và chọn một tài khoản ở trên để bắt đầu phân quyền.'));
          return;
        }

        const roleHost = h('div', { className: 'kv-app-stack' });
        host.appendChild(roleHost);
        roleHost.appendChild(renderStateBox('loading', 'Đang tải thông tin phân quyền...'));

        const [sysSubRes, schoolsRes, userSubMgrRes, userSchoolMgrRes, badgeRes] = await Promise.all([
          sb
            .from('subjects')
            .select('id, grade_id, name, slug, is_hidden, school_id, color_light, color_dark, icon_key')
            .is('school_id', null)
            .order('sort')
            .order('grade_id'),
          sb.from('schools').select('id, name, slug').order('name').range(0, 199),
          sb
            .from('subject_managers')
            .select('subject_id, subjects(id, name, slug, grade_id)')
            .eq('user_id', targetUser.id),
          sb
            .from('school_managers')
            .select('school_id, schools(id, name)')
            .eq('user_id', targetUser.id),
          sb.rpc('list_user_role_badges', { p_users: [targetUser.id], p_school: null }),
        ]);

        const sysSubjects = (sysSubRes.data || []).filter((s) => !s.is_hidden);
        const allSchools = schoolsRes.data || [];
        const curSubMgrs = userSubMgrRes.data || [];
        const curSchoolMgrs = userSchoolMgrRes.data || [];
        const badges = Array.isArray(badgeRes.data) && badgeRes.data[0]?.badges ? badgeRes.data[0].badges : [];

        await swapLoadingToContent(roleHost, () => {
          roleHost.append(
            buildSelectedUserCard(targetUser, badges),
            buildSubjectManagerRoleCard({
              sb,
              me,
              targetUser,
              sysSubjects,
              curSubMgrs,
              localCleanups,
              onReloadModal: drawModalContent,
              onChanged,
            }),
            buildSchoolManagerRoleCard({
              sb,
              me,
              targetUser,
              allSchools,
              curSchoolMgrs,
              localCleanups,
              onReloadModal: drawModalContent,
              onChanged,
            })
          );
        });
      }

      drawModalContent();
    },
  });
}

function buildAdminUserCard(u, { sb, me, roleBadgesMap, onReload }) {
  const isAdminUser = u.role === 'admin';
  const isBanned = Boolean(u.banned_at);
  const avBtn = buildAdminAvatarBtn(u.id, u.display_name, u.avatar_path);

  const roleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => openAdminUserRoleModal(sb, me, u, onReload),
    },
    'Phân quyền'
  );

  const banBtn = !isAdminUser
    ? h(
        'button',
        {
          type: 'button',
          className: `kv-app-btn ${isBanned ? 'is-ghost' : 'is-danger'} is-sm`,
          onClick: () => {
            if (isBanned) {
              openConfirmDialog({
                title: 'Mở khóa tài khoản?',
                message: `Mở khóa tài khoản "${u.display_name}"? Mọi bài viết bị ẩn trước đó của người này sẽ được khôi phục.`,
                confirmText: 'Mở khóa',
                onConfirm: async () => {
                  const { error } = await sb.rpc('admin_set_ban', {
                    p_user: u.id,
                    p_banned: false,
                    p_reason: null,
                  });
                  if (error) {
                    showToast(translateError(error));
                    return false;
                  }
                  showToast('Đã mở khóa tài khoản.');
                  onReload();
                  return true;
                },
              });
            } else {
              openConfirmDialog({
                title: 'Khóa tài khoản?',
                message: `Khóa "${u.display_name}" sẽ chặn đăng nhập và ẩn mọi bài đóng góp của tài khoản này (mở khóa sẽ khôi phục).`,
                confirmText: 'Khóa tài khoản',
                danger: true,
                inputLabel: 'Lý do khóa (tùy chọn)',
                inputPlaceholder: 'Nhập lý do vi phạm...',
                inputRequired: false,
                onConfirm: async (reason) => {
                  const { error } = await sb.rpc('admin_set_ban', {
                    p_user: u.id,
                    p_banned: true,
                    p_reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
                  });
                  if (error) {
                    showToast(translateError(error));
                    return false;
                  }
                  showToast('Đã khóa tài khoản.');
                  onReload();
                  return true;
                },
              });
            }
          },
        },
        isBanned ? 'Mở khóa' : 'Khóa TK'
      )
    : null;

  const metaParts = [];
  if (u.email) metaParts.push(u.email);
  if (u.school_name) metaParts.push(`Trường: ${u.school_name}`);
  if (u.created_at) metaParts.push(`Tham gia: ${formatDateTime(u.created_at)}`);
  const metaText = metaParts.length ? metaParts.join(' · ') : 'Thành viên Cộng đồng';

  const badges = roleBadgesMap.get(u.id) || [];
  const badgeNodes = badges.map((b) =>
    h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)
  );
  if (!badgeNodes.length && isAdminUser) {
    badgeNodes.push(h('span', { className: 'kv-role-chip', dataset: { roleKind: 'admin' } }, 'Admin Web'));
  }

  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-multi-action' },
      h(
        'div',
        { style: { minWidth: 0, flex: '1 1 0', display: 'flex', alignItems: 'center', gap: '12px' } },
        avBtn,
        h(
          'div',
          { style: { minWidth: 0, flex: 1 } },
          h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, u.display_name || 'Thành viên'),
          h('p', { className: 'kv-app-meta', style: { margin: 0 } }, metaText),
          badgeNodes.length
            ? h('div', { className: 'kv-pill-row', style: { marginTop: '5px', gap: '5px' } }, ...badgeNodes)
            : null
        )
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        isBanned ? h('span', { className: 'kv-review-pill is-bad' }, 'Đã khóa') : null,
        roleBtn,
        banBtn
      )
    )
  );
}

export function renderAdminUsersTab({ sb, me, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);

  const PAGE_SIZE = 50;
  let seq = 0;
  let currentQuery = '';
  let allLoadedUsers = [];
  let hasMoreAll = false;
  let loadingMore = false;
  const roleBadgesMap = new Map();

  const listWrap = h('div', { className: 'kv-app-stack' });
  const topActions = h(
    'div',
    { className: 'kv-q-head is-single-action' },
    h(
      'span',
      { className: 'kv-app-meta', style: { margin: 0 } },
      'Bấm vào ảnh đại diện để xem hồ sơ. Quyền Giáo viên được cấp độc lập tại từng trường.'
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        onClick: () => openAdminUserRoleModal(sb, me, null, () => loadUsers({ reset: true })),
      },
      '+ Tìm & Phân quyền'
    )
  );
  bodyHost.append(topActions, listWrap);

  async function hydrateRoleBadges(users) {
    const ids = (users || []).map((u) => u?.id).filter(Boolean);
    if (!ids.length) return;
    const res = await sb.rpc('list_user_role_badges', { p_users: ids, p_school: null });
    if (!res.error && Array.isArray(res.data)) {
      res.data.forEach((row) => {
        if (row?.user_id && Array.isArray(row.badges)) {
          roleBadgesMap.set(row.user_id, row.badges);
        }
      });
    }
  }

  function populateUsersInto(host, users, { showLoadMore = false } = {}) {
    if (!users.length) {
      host.appendChild(
        renderStateBox(
          'empty',
          currentQuery ? 'Không tìm thấy tài khoản nào phù hợp.' : 'Chưa có người dùng nào trong hệ thống.'
        )
      );
      return;
    }
    const reload = () => loadUsers({ reset: true });
    users.forEach((u) => host.appendChild(buildAdminUserCard(u, { sb, me, roleBadgesMap, onReload: reload })));
    if (showLoadMore && hasMoreAll) {
      host.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            style: { alignSelf: 'center' },
            onClick: () => {
              if (!loadingMore) loadUsers({ reset: false });
            },
          },
          'Tải thêm người dùng'
        )
      );
    }
  }

  async function loadUsers({ reset = true } = {}) {
    const q = currentQuery;
    const mySeq = ++seq;

    if (q.length === 1 && allLoadedUsers.length > 0) {
      const low = q.toLowerCase();
      const filtered = allLoadedUsers.filter((u) =>
        `${u.display_name || ''} ${u.school_name || ''}`.toLowerCase().includes(low)
      );
      clearEl(listWrap);
      populateUsersInto(listWrap, filtered, { showLoadMore: false });
      return;
    }

    if (q.length >= 2) {
      clearEl(listWrap);
      listWrap.appendChild(renderStateBox('loading', 'Đang tìm tài khoản...'));
      try {
        const users = await searchUsersByQuery(q);
        await hydrateRoleBadges(users);
        if (mySeq !== seq) return;
        await swapLoadingToContent(listWrap, () => {
          populateUsersInto(listWrap, users, { showLoadMore: false });
        });
      } catch (err) {
        if (mySeq !== seq) return;
        clearEl(listWrap);
        listWrap.appendChild(renderStateBox('error', translateError(err)));
      }
      return;
    }

    if (reset) {
      allLoadedUsers = [];
      clearEl(listWrap);
      listWrap.appendChild(renderStateBox('loading', 'Đang tải danh sách người dùng...'));
    }
    loadingMore = true;
    try {
      const from = allLoadedUsers.length;
      const to = from + PAGE_SIZE - 1;
      const { data, error } = await sb
        .from('profiles')
        .select(
          'id, display_name, avatar_path, role, is_teacher, school_id, banned_at, created_at, schools!profiles_school_id_fkey(name)'
        )
        .order('role', { ascending: false })
        .order('created_at', { ascending: false })
        .range(from, to);

      if (mySeq !== seq) return;
      if (error) throw error;

      const batch = (data || []).map((row) => ({
        id: row.id,
        display_name: row.display_name || 'Thành viên',
        avatar_path: row.avatar_path || null,
        email: '',
        role: row.role || 'user',
        is_teacher: Boolean(row.is_teacher),
        school_id: row.school_id || null,
        school_name: row.schools?.name || '',
        banned_at: row.banned_at || null,
        created_at: row.created_at || null,
      }));
      await hydrateRoleBadges(batch);
      if (mySeq !== seq) return;

      allLoadedUsers = reset ? batch : [...allLoadedUsers, ...batch];
      hasMoreAll = batch.length === PAGE_SIZE;

      if (reset) {
        await swapLoadingToContent(listWrap, () => {
          populateUsersInto(listWrap, allLoadedUsers, { showLoadMore: true });
        });
      } else {
        clearEl(listWrap);
        populateUsersInto(listWrap, allLoadedUsers, { showLoadMore: true });
      }
    } catch (err) {
      if (mySeq !== seq) return;
      clearEl(listWrap);
      listWrap.appendChild(renderStateBox('error', translateError(err)));
    } finally {
      loadingMore = false;
    }
  }

  ws.setTopBar({
    title: 'Danh sách người dùng',
    searchPlaceholder: 'Tìm người dùng theo tên hiển thị hoặc email (từ 2 ký tự)...',
    debounceMs: 280,
    onSearch: (q) => {
      currentQuery = String(q || '').trim();
      loadUsers({ reset: true });
    },
  });

  loadUsers({ reset: true });
  setSubCleanup(() => {
    seq += 1;
  });
}
