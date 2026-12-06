// src/features/admin/admin-panel.js — Màn Quản trị hệ thống (Người dùng, Trường học, Môn hệ thống, Bài đã đăng, Duyệt bài, Hạn mức, Góp ý & Báo cáo).
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { getMe, refreshSession, fetchSchoolManagersWithProfiles } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import {
  openContributionReader,
  openPublicProfileCard,
} from '../content/reader-view.js';
import { openQuizRunner } from '../content/quiz-runner.js';
import { renderReviewQueuePanel } from '../review/review-queue.js';
import { renderLessonsManager } from './lessons-manager.js';
import { renderReportsPanel } from './reports-panel.js';
import { createSubjectStyleFields, resolveSubjectSwatch, renderSubjectHead } from './subject-style-picker.js';
import { renderSubjectDetailBadge } from './subject-ui-parts.js';
import { registerManageTab, createManageWorkspace } from '../../ui/manage-shell.js';
import {
  createCustomSelect,
  buildTeacherSelectConfig,
  createSubjectGradePicker,
  createGradeCheckPills,
  createSlidingTabs,
  iconArrowLeft,
} from '../../ui/select.js';
import { createUserPicker, searchUsersByQuery } from '../../ui/user-picker.js';
import { h, clearEl, slugifyVi, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis, prefersReducedMotion } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const ADMIN_TABS = [
  { key: 'users', label: 'Người dùng' },
  { key: 'schools', label: 'Trường học' },
  { key: 'subjects', label: 'Môn hệ thống' },
  { key: 'posts', label: 'Bài đã đăng' },
  { key: 'queue', label: 'Duyệt bài' },
  { key: 'limits', label: 'Hạn mức' },
  { key: 'feedback', label: 'Góp ý & Báo cáo' },
];

function buildAdminAvatarBtn(userId, displayName, avatarPath) {
  const initial = (Array.from(String(displayName || 'T').trim())[0] || 'T').toUpperCase();
  const miniAvt = h('span', { className: 'kv-user-mini-avatar', 'aria-hidden': 'true' }, initial);
  if (avatarPath && window.KV_PROFILE?.resolveAvatarUrl) {
    const sync = window.KV_PROFILE.getCachedAvatarUrlSync?.(avatarPath);
    if (sync) {
      clearEl(miniAvt);
      miniAvt.appendChild(h('img', { src: sync, alt: displayName || '' }));
    } else {
      window.KV_PROFILE.resolveAvatarUrl(avatarPath).then((url) => {
        if (url && miniAvt.isConnected) {
          clearEl(miniAvt);
          miniAvt.appendChild(h('img', { src: url, alt: displayName || '' }));
        }
      });
    }
  }
  if (!userId) return miniAvt;
  return h(
    'button',
    {
      type: 'button',
      className: 'kv-avatar-btn',
      title: `Xem hồ sơ ${displayName || 'thành viên'}`,
      'aria-label': `Xem hồ sơ ${displayName || 'thành viên'}`,
      onClick: (e) => {
        e.stopPropagation();
        openPublicProfileCard(userId, displayName || 'Thành viên');
      },
    },
    miniAvt
  );
}

const LIMIT_FIELDS = [
  { key: 'student_total', label: 'Tổng bài tối đa (Học sinh)', desc: 'Số bài đóng góp tổng cộng tối đa 1 HS được giữ', def: 30 },
  { key: 'student_pending', label: 'Bài chờ duyệt tối đa (Học sinh)', desc: 'Số bài đang chờ duyệt cùng lúc của 1 HS', def: 5 },
  { key: 'teacher_total', label: 'Tổng bài tối đa (Giáo viên)', desc: 'Số bài đóng góp tổng cộng tối đa 1 GV được giữ', def: 100 },
  { key: 'teacher_pending', label: 'Bài chờ duyệt tối đa (Giáo viên)', desc: 'Số bài đang chờ duyệt cùng lúc của 1 GV', def: 20 },
  { key: 'daily_submits', label: 'Lượt gửi duyệt / ngày', desc: 'Giới hạn số lần gửi duyệt trong 1 ngày (giờ VN)', def: 10 },
  { key: 'feedback_per_day', label: 'Lượt gửi góp ý / ngày', desc: 'Giới hạn số phản hồi mỗi tài khoản / ngày', def: 5 },
  { key: 'ai_student_per_day', label: 'Lượt chuyển đổi AI / ngày (HS)', desc: 'Số lượt học sinh dùng AI chuyển nội dung mỗi ngày', def: 20 },
  { key: 'ai_teacher_per_day', label: 'Lượt chuyển đổi AI / ngày (GV)', desc: 'Số lượt giáo viên dùng AI chuyển nội dung mỗi ngày', def: 100 },
];

function animateSubview(el, dir = 1) {
  if (!el || !window.gsap || prefersReducedMotion()) return;
  window.gsap.killTweensOf(el);
  window.gsap.fromTo(
    el,
    { autoAlpha: 0, x: dir * 14 },
    { autoAlpha: 1, x: 0, duration: 0.22, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }
  );
}

function groupSubjectsBySlug(rows) {
  const map = new Map();
  for (const s of rows || []) {
    const key = s.slug || s.name;
    if (!map.has(key)) {
      map.set(key, {
        slug: s.slug || slugifyVi(s.name),
        name: s.name,
        byGrade: new Map(),
        rows: [],
      });
    }
    const g = map.get(key);
    g.rows.push(s);
    g.byGrade.set(Number(s.grade_id), s);
  }
  return Array.from(map.values());
}

function renderAdminPanel(container, { me, goBack }) {
  const sb = window.KV_SB;
  clearEl(container);
  if (!sb || !me?.canAdmin) {
    container.appendChild(renderStateBox('error', 'Bạn không có quyền truy cập Quản trị hệ thống.'));
    return () => {};
  }

  let activeTab = 'users';
  let subCleanup = null;

  const ws = createManageWorkspace(container, {
    title: 'Quản trị hệ thống',
    tabs: ADMIN_TABS,
    activeTab,
    onClose: goBack,
    onTabChange(key) {
      activeTab = key;
      renderTabBody();
    },
  });
  const bodyHost = ws.bodyHost;

  function cleanupSub() {
    if (subCleanup) {
      try {
        subCleanup();
      } catch {
        // Bỏ qua
      }
      subCleanup = null;
    }
  }

  // ---------- MODAL PHÂN QUYỀN LINH HOẠT Ở ADMIN (QUẢN LÝ MÔN CHUNG & QUẢN LÝ TRƯỜNG) ----------
  function openAdminUserRoleModal(initialUser = null, onChanged = null) {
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

        let localCleanups = [];
        const lenisCtrl = attachScopedLenis(scrollWrap, host);
        modal.onCleanup(() => {
          localCleanups.splice(0).forEach((fn) => fn());
          lenisCtrl?.destroy?.();
        });

        async function drawModalContent() {
          localCleanups.splice(0).forEach((fn) => fn());
          clearEl(host);

          // Ô tìm kiếm tài khoản linh hoạt theo tên hoặc email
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
            host.appendChild(
              renderStateBox('empty', 'Hãy tìm và chọn một tài khoản ở trên để bắt đầu phân quyền.')
            );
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
          const badges =
            Array.isArray(badgeRes.data) && badgeRes.data[0]?.badges ? badgeRes.data[0].badges : [];

          await swapLoadingToContent(roleHost, () => {
            // Thẻ người dùng đang chọn
            roleHost.appendChild(
              h(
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
                      targetUser.email
                        ? h('p', { className: 'kv-app-meta', style: { margin: '2px 0 0' } }, targetUser.email)
                        : null,
                      badges.length
                        ? h(
                            'div',
                            { className: 'kv-pill-row', style: { marginTop: '5px', gap: '5px' } },
                            ...badges.map((b) =>
                              h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)
                            )
                          )
                        : h('p', { className: 'kv-app-meta', style: { margin: '4px 0 0' } }, 'Chưa có quyền quản lý nào.')
                    )
                  )
                )
              )
            );

            // 1. Phân quyền Quản lý môn (bên Chung) — Chọn Môn + Chọn Khối kế bên nhau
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
                    await drawModalContent();
                  } catch (err) {
                    showToast(translateError(err));
                    addSubMgrBtn.disabled = false;
                  }
                },
              },
              '+ Cấp QL môn chung'
            );

            roleHost.appendChild(
              h(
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
                                  await drawModalContent();
                                }
                              },
                            },
                            '×'
                          )
                        );
                      })
                    : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đang không quản lý môn chung nào.')
                )
              )
            );

            // 2. Phân quyền Quản lý trường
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
                    await drawModalContent();
                  } catch (err) {
                    showToast(translateError(err));
                    addSchoolMgrBtn.disabled = false;
                  }
                },
              },
              '+ Cấp QL trường'
            );

            roleHost.appendChild(
              h(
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
                                  await drawModalContent();
                                }
                              },
                            },
                            '×'
                          )
                        )
                      )
                    : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đang không quản lý trường nào.')
                )
              )
            );
          });
        }

        drawModalContent();
      },
    });
  }

  // ---------- 1. NGƯỜI DÙNG (tìm theo tên/email, bấm avatar xem hồ sơ, phân quyền QL môn chung / QL trường) ----------
  function renderUsersTab() {
    clearEl(bodyHost);
    const topActions = h(
      'div',
      { className: 'kv-q-head' },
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
          onClick: () => openAdminUserRoleModal(null, () => loadUsers({ reset: true })),
        },
        '+ Tìm & Phân quyền'
      )
    );
    const listWrap = h('div', { className: 'kv-app-stack' });
    bodyHost.append(topActions, listWrap);

    const PAGE_SIZE = 50;
    let seq = 0;
    let currentQuery = '';
    let allLoadedUsers = [];
    let hasMoreAll = false;
    let loadingMore = false;
    const roleBadgesMap = new Map();

    ws.setTopBar({
      title: 'Danh sách người dùng',
      searchPlaceholder: 'Tìm người dùng theo tên hiển thị hoặc email (từ 2 ký tự)...',
      debounceMs: 280,
      onSearch: (q) => {
        currentQuery = String(q || '').trim();
        loadUsers({ reset: true });
      },
    });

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

    function buildUserCard(u) {
      const isAdminUser = u.role === 'admin';
      const isBanned = Boolean(u.banned_at);
      const avBtn = buildAdminAvatarBtn(u.id, u.display_name, u.avatar_path);

      const roleBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => openAdminUserRoleModal(u, () => loadUsers({ reset: true })),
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
                      loadUsers({ reset: true });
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
                      loadUsers({ reset: true });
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
          { className: 'kv-q-head' },
          h(
            'div',
            { style: { minWidth: 0, flex: '1 1 240px', display: 'flex', alignItems: 'center', gap: '12px' } },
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
      users.forEach((u) => host.appendChild(buildUserCard(u)));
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

    loadUsers({ reset: true });
    subCleanup = () => {
      seq += 1;
    };
  }

  // ---------- 2. TRƯỜNG HỌC (Tạo/xóa trường, Gán QL trường không phụ thuộc GV, Quản lý chi tiết trường) ----------
  async function renderSchoolsTab() {
    clearEl(bodyHost);
    let schoolFilter = '';
    let cachedSchools = [];
    let cachedMgrsBySchool = new Map();
    let activeDetailSchool = null;
    let detailDisposer = null;
    const pickers = [];

    function cleanupDetail() {
      detailDisposer?.();
      detailDisposer = null;
    }

    const has05b = await probeSchema05b(sb);
    if (!has05b) {
      ws.setTopBar({ title: 'Danh sách trường học' });
      bodyHost.appendChild(renderStateBox('empty', 'Tính năng quản lý trường học hiện chưa mở trên máy chủ.'));
      return;
    }

    async function renderSchoolDetailView(school) {
      cleanupDetail();
      pickers.splice(0).forEach((p) => p.destroy());
      clearEl(bodyHost);

      const cleanups = [];
      detailDisposer = () => cleanups.splice(0).forEach((fn) => fn());

      ws.setTopBar({ title: `Trường ${school.name}` });

      const backBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-back-pill',
          onClick: () => {
            activeDetailSchool = null;
            renderSchoolsListShell();
            animateSubview(bodyHost, -1);
          },
        },
        iconArrowLeft(),
        'Quay lại danh sách trường'
      );

      let subMode = 'members';
      const detailStage = h('div', { className: 'kv-app-stack' });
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
          h('div', { className: 'kv-pill-row' }, h('strong', { style: { fontSize: '16px' } }, school.name), h('span', { className: 'kv-chip' }, `Mã: ${school.slug}`))
        ),
        modeTabs.element,
        detailStage
      );

      let innerCleanups = [];
      cleanups.push(() => innerCleanups.splice(0).forEach((fn) => fn()));

      async function drawDetailSubmode() {
        innerCleanups.splice(0).forEach((fn) => fn());
        clearEl(detailStage);
        detailStage.appendChild(renderStateBox('loading', 'Đang tải dữ liệu trường...'));

        if (subMode === 'members') {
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
            // Quản lý trường
            const mgrPicker = createUserPicker({
              preferSchoolId: school.id,
              placeholder: 'Tìm tài khoản theo tên hoặc email để cấp quyền Quản lý trường...',
              actionLabel: 'Gán QL trường',
              onSelect: async (u) => {
                const { error } = await sb.rpc('admin_assign_school_manager', {
                  p_school: school.id,
                  p_user: u.id,
                });
                if (error) showToast(translateError(error));
                else {
                  showToast(`Đã cấp quyền Quản lý trường cho ${u.display_name}.`);
                  if (u.id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                  drawDetailSubmode();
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
                                  drawDetailSubmode();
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

            // Thêm / xóa tài khoản vào trường + Cấp Giáo viên trường
            const addMemPicker = createUserPicker({
              preferSchoolId: school.id,
              placeholder: 'Tìm theo tên hoặc email để thêm tài khoản vào trường...',
              actionLabel: 'Thêm vào trường',
              onSelect: async (u) => {
                const { error } = await sb.rpc('school_add_member', {
                  p_school: school.id,
                  p_user: u.id,
                });
                if (error) showToast(translateError(error));
                else {
                  showToast(`Đã thêm ${u.display_name} vào trường ${school.name}.`);
                  drawDetailSubmode();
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
                    { className: 'kv-compact-row', style: { gap: '10px', flexWrap: 'wrap' } },
                    h(
                      'div',
                      { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 220px' } },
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
                              drawDetailSubmode();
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
                          onClick: async () => {
                            const { error } = await sb.rpc('school_remove_member', {
                              p_school: school.id,
                              p_user: m.id,
                            });
                            if (error) showToast(translateError(error));
                            else {
                              showToast('Đã xóa tài khoản khỏi trường.');
                              await refreshSession().catch(() => {});
                              drawDetailSubmode();
                            }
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
          return;
        }

        if (subMode === 'subjects') {
          const [subRes, teachersRes, sstRes] = await Promise.all([
            sb
              .from('subjects')
              .select('id, grade_id, name, slug, is_hidden, school_id, color_light, color_dark, icon_key')
              .or(`school_id.is.null,school_id.eq.${school.id}`)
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
                    drawDetailSubmode();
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
                          `QL môn trường · ${a.subjects?.name || 'Môn'} (K${a.subjects?.grade_id || '?'}) — ${a.profiles?.display_name || a.teacher_id} `,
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
                                  drawDetailSubmode();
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
          return;
        }

        if (subMode === 'classes') {
          const [clsRes, teachersRes, subRes, cstRes] = await Promise.all([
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
              .select('id, name, grade_id, is_hidden, color_light, color_dark, icon_key')
              .or(`school_id.is.null,school_id.eq.${school.id}`)
              .order('sort'),
            sb
              .from('class_subject_teachers')
              .select('class_id, subject_id, teacher_id'),
          ]);

          const classes = clsRes.data || [];
          const teachers = teachersRes.data || [];
          const subs = (subRes.data || []).filter((s) => !s.is_hidden);
          const cstList = cstRes.data || [];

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
                    drawDetailSubmode();
                  }
                },
              });
              innerCleanups.push(() => hrSel.destroy());

              const subBox = h('div', { hidden: true, className: 'kv-app-stack', style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--line)' } });
              const clsSubs = subs.filter((s) => Number(s.grade_id) === Number(cls.grade_id));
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
                    { className: 'kv-q-head' },
                    h('strong', null, `Lớp ${cls.name} (Khối ${cls.grade_id})`),
                    h('div', { className: 'kv-pill-row' }, hrSel.element, toggleSubBtn)
                  ),
                  subBox
                )
              );
            });
          });
        }
      }

      drawDetailSubmode();
    }

    const nameInput = h('input', { type: 'text', className: 'kv-app-input', placeholder: 'Tên trường mới (VD: THPT Chuyên Lê Hồng Phong)' });
    const slugInput = h('input', { type: 'text', className: 'kv-app-input', placeholder: 'Mã slug (tự sinh)', style: { maxWidth: '190px' } });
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
            loadSchools();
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

    const countEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
    const listWrap = h('div', { className: 'kv-app-stack' });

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
        h('div', { className: 'kv-q-head' }, countEl, toggleCreateBtn),
        addDrawer,
        listWrap
      );
      loadSchools();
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
        const mgrs = cachedMgrsBySchool.get(s.id) || [];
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
                    const { error } = await sb.rpc('admin_assign_school_manager', {
                      p_school: s.id,
                      p_user: u.id,
                    });
                    if (error) {
                      showToast(translateError(error));
                      return;
                    }
                    showToast(`Đã gán ${u.display_name} làm Quản lý trường ${s.name}.`);
                    if (u.id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                    loadSchools();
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
            onClick: () => {
              activeDetailSchool = s;
              renderSchoolDetailView(s);
              animateSubview(bodyHost, 1);
            },
          },
          'Quản lý chi tiết →'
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
                        const { error } = await sb.rpc('admin_set_school_manager', {
                          p_school: s.id,
                          p_user: m.user_id,
                          p_on: false,
                        });
                        if (error) showToast(translateError(error));
                        else {
                          showToast('Đã gỡ Quản lý trường.');
                          if (m.user_id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                          loadSchools();
                        }
                      },
                    },
                    '×'
                  )
                )
              )
            : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán người quản lý trường')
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
                  loadSchools();
                  return true;
                },
              });
            },
          },
          'Xóa'
        );

        intoHost.appendChild(
          h(
            'div',
            { className: 'kv-app-card' },
            h(
              'div',
              { className: 'kv-q-head' },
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
          )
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
        await swapLoadingToContent(listWrap, () => {
          drawSchools(listWrap);
        });
      } catch (err) {
        clearEl(listWrap);
        listWrap.appendChild(renderStateBox('error', translateError(err)));
      }
    }

    subCleanup = () => {
      cleanupDetail();
      pickers.splice(0).forEach((p) => p.destroy());
    };
    if (activeDetailSchool) {
      renderSchoolDetailView(activeDetailSchool);
    } else {
      renderSchoolsListShell();
    }
  }

  // ---------- 3. MÔN HỆ THỐNG (Gộp nhóm môn + Trang con trong khung lớn + Chọn khối trượt + Bài học) ----------
  async function renderSubjectsTab() {
    clearEl(bodyHost);
    let subFilter = '';
    let cachedSubs = [];
    let cachedMgrsBySub = new Map();
    let activeSubjectSlug = null; // null = danh sách môn, string = trang con của môn
    let activeGradeScope = 'all'; // 'all' | '10' | '11' | '12'
    let detailCleanup = null;

    const has05b = await probeSchema05b(sb);

    function runDetailCleanup() {
      if (detailCleanup) {
        try {
          detailCleanup();
        } catch {
          // Bỏ qua
        }
        detailCleanup = null;
      }
    }

    const onEscBack = (e) => {
      if (e.key === 'Escape' && activeSubjectSlug) {
        e.preventDefault();
        e.stopImmediatePropagation();
        activeSubjectSlug = null;
        renderView(-1);
      }
    };
    document.addEventListener('keydown', onEscBack, true);

    subCleanup = () => {
      document.removeEventListener('keydown', onEscBack, true);
      runDetailCleanup();
    };

    async function fetchSubjectsData() {
      let subRes;
      if (has05b) {
        subRes = await sb
          .from('subjects')
          .select('id, grade_id, name, slug, sort, is_hidden, school_id, color_light, color_dark, icon_key')
          .is('school_id', null)
          .order('sort')
          .order('grade_id');
        if (subRes.error && isMissingSchemaError(subRes.error)) {
          subRes = await sb
            .from('subjects')
            .select('id, grade_id, name, slug, sort, is_hidden, school_id')
            .is('school_id', null)
            .order('sort')
            .order('grade_id');
        }
      } else {
        subRes = await sb.from('subjects').select('id, grade_id, name, slug, sort').order('sort').order('grade_id');
      }
      if (subRes.error) throw subRes.error;

      const mgrRes = has05b
        ? await sb
            .from('subject_managers')
            .select('subject_id, user_id, profiles!subject_managers_user_id_fkey(display_name)')
            .range(0, 299)
        : { data: [] };

      cachedSubs = subRes.data || [];
      cachedMgrsBySub = new Map();
      for (const m of mgrRes.data || []) {
        if (!cachedMgrsBySub.has(m.subject_id)) cachedMgrsBySub.set(m.subject_id, []);
        cachedMgrsBySub.get(m.subject_id).push(m);
      }
    }

    function renderListView() {
      runDetailCleanup();
      ws.setTopBar({
        title: 'Môn học hệ thống',
        searchPlaceholder: 'Tìm môn hệ thống theo tên hoặc mã...',
        searchValue: subFilter,
        debounceMs: 120,
        onSearch: (q) => {
          subFilter = String(q || '').trim();
          drawGroupedList();
        },
      });

      clearEl(bodyHost);

      const nameInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        placeholder: 'Tên môn mới (VD: Tiếng Anh)',
      });
      const slugInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        placeholder: 'Mã slug (tự sinh)',
        style: { maxWidth: '180px' },
      });
      let slugTouched = false;
      nameInput.addEventListener('input', () => {
        if (!slugTouched) slugInput.value = slugifyVi(nameInput.value);
      });
      slugInput.addEventListener('input', () => {
        slugTouched = Boolean(slugInput.value.trim());
      });

      const gradePills = createGradeCheckPills({ grades: [10, 11, 12], initial: [10, 11, 12] });
      const styleFields = createSubjectStyleFields();
      detailCleanup = () => styleFields.destroy();

      const createDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
      const toggleAddBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => {
            createDrawer.hidden = !createDrawer.hidden;
            toggleAddBtn.textContent = createDrawer.hidden ? '+ Thêm môn mới' : 'Đóng khung thêm';
            if (!createDrawer.hidden) requestAnimationFrame(() => nameInput.focus());
          },
        },
        '+ Thêm môn mới'
      );

      const createSubBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: async () => {
            const name = nameInput.value.trim();
            const slug = (slugInput.value.trim() || slugifyVi(name)).toLowerCase();
            const grades = gradePills.getSelected();
            if (!name || !slug || !grades.length) {
              showToast('Cần nhập tên môn, mã và chọn ít nhất 1 khối.');
              return;
            }
            const { colorLight, colorDark, iconKey } = styleFields.getValues();
            createSubBtn.disabled = true;
            try {
              let res = await sb.rpc('admin_create_subject', {
                p_name: name,
                p_slug: slug,
                p_grades: grades,
                p_color_light: colorLight,
                p_color_dark: colorDark,
                p_icon_key: iconKey,
              });
              if (res.error && isMissingSchemaError(res.error)) {
                res = await sb.rpc('admin_create_subject', { p_name: name, p_slug: slug, p_grades: grades });
              }
              if (res.error) throw res.error;
              nameInput.value = '';
              slugInput.value = '';
              slugTouched = false;
              gradePills.reset();
              styleFields.reset();
              createDrawer.hidden = true;
              toggleAddBtn.textContent = '+ Thêm môn mới';
              showToast(`Đã tạo môn ${name}.`);
              invalidateDataCache();
              loadForCurrentState({ force: true });
              await reloadAndRender(0);
            } catch (err) {
              showToast(translateError(err));
            } finally {
              createSubBtn.disabled = false;
            }
          },
        },
        'Tạo môn'
      );

      createDrawer.append(
        h('span', { className: 'kv-app-card-title' }, 'Thêm môn học hệ thống'),
        h('div', { className: 'kv-inline-form' }, nameInput, slugInput, createSubBtn),
        h('div', { className: 'kv-inline-form', style: { justifyContent: 'space-between' } }, gradePills.element),
        styleFields.element
      );

      const summaryMeta = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
      const listWrap = h('div', { className: 'kv-app-stack' });
      bodyHost.append(
        h('div', { className: 'kv-q-head' }, summaryMeta, toggleAddBtn),
        createDrawer,
        listWrap
      );

      function drawGroupedList() {
        clearEl(listWrap);
        const groups = groupSubjectsBySlug(cachedSubs);
        summaryMeta.textContent = `${groups.length} môn hệ thống · Bấm vào môn để chỉnh khối, quản lý môn và bài học`;

        const q = subFilter.toLowerCase();
        const filtered = q
          ? groups.filter((g) => `${g.name} ${g.slug}`.toLowerCase().includes(q))
          : groups;

        if (!filtered.length) {
          listWrap.appendChild(
            renderStateBox('empty', q ? 'Không tìm thấy môn học phù hợp.' : 'Chưa có môn hệ thống nào.')
          );
          return;
        }

        filtered.forEach((g) => {
          const sample = g.rows[0];
          const activeGrades = [10, 11, 12].filter((gr) => g.byGrade.has(gr));
          const hiddenCount = g.rows.filter((r) => r.is_hidden).length;

          // Gom danh sách người quản lý duy nhất trên cả các khối của môn
          const uniqMgrNames = new Set();
          for (const r of g.rows) {
            for (const m of cachedMgrsBySub.get(r.id) || []) {
              uniqMgrNames.add(m.profiles?.display_name || m.user_id);
            }
          }
          const mgrSummary = uniqMgrNames.size
            ? `Quản lý môn: ${Array.from(uniqMgrNames).join(', ')}`
            : 'Chưa gán quản lý môn';

          const openSub = () => {
            activeSubjectSlug = g.slug;
            activeGradeScope = 'all';
            renderView(1);
          };

          listWrap.appendChild(
            h(
              'div',
              {
                className: 'kv-subject-group-card',
                role: 'button',
                tabindex: '0',
                onClick: openSub,
                onKeydown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openSub();
                  }
                },
              },
              renderSubjectHead({
                subject: sample,
                name: g.name,
                extraBadges: [
                  h('span', { className: 'kv-chip' }, `Khối ${activeGrades.join(' · ')}`),
                  hiddenCount === g.rows.length
                    ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn')
                    : hiddenCount > 0
                      ? h('span', { className: 'kv-review-pill is-warn' }, `Ẩn ${hiddenCount} khối`)
                      : null,
                ],
                meta: mgrSummary,
              }),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: (e) => {
                    e.stopPropagation();
                    openSub();
                  },
                },
                'Quản lý môn →'
              )
            )
          );
        });
      }

      drawGroupedList();
    }

    function renderDetailView(group) {
      runDetailCleanup();
      const sample = group.rows[0];
      const cleanups = [];
      detailCleanup = () => cleanups.forEach((fn) => fn());

      const backBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-back-pill',
          onClick: () => {
            activeSubjectSlug = null;
            renderView(-1);
          },
        },
        iconArrowLeft(),
        'Quay lại'
      );

      ws.setTopBar({
        title: `Môn ${group.name}`,
      });

      clearEl(bodyHost);

      const gradeTabs = createSlidingTabs({
        className: 'is-full',
        ariaLabel: 'Chọn phạm vi khối lớp',
        activeKey: activeGradeScope,
        items: [
          { key: 'all', label: 'Chung (3 khối)' },
          { key: '10', label: 'Khối 10' },
          { key: '11', label: 'Khối 11' },
          { key: '12', label: 'Khối 12' },
        ],
        onChange: (key) => {
          activeGradeScope = key;
          drawScopeStage(true);
        },
      });
      cleanups.push(() => gradeTabs.destroy());

      const subStage = h('div', { className: 'kv-app-stack' });
      let innerCleanup = null;
      cleanups.push(() => innerCleanup?.());

      bodyHost.append(
        h(
          'div',
          { className: 'kv-subview-bar' },
          backBtn,
          renderSubjectDetailBadge({
            subject: sample,
            name: group.name,
            badgeEl: h('span', { className: 'kv-chip' }, `Mã: ${group.slug}`),
          })
        ),
        gradeTabs.element,
        subStage
      );

      function drawScopeStage(animate = false) {
        innerCleanup?.();
        innerCleanup = null;
        clearEl(subStage);
        if (animate) animateSubview(subStage, 1);

        // 1. TAB CHUNG (TOÀN BỘ 3 KHỐI)
        if (activeGradeScope === 'all') {
          const localCleanups = [];
          innerCleanup = () => localCleanups.forEach((fn) => fn());

          // a) Màu sắc & Biểu tượng chung
          const styleFields = createSubjectStyleFields({
            colorLight: sample.color_light || null,
            colorDark: sample.color_dark || null,
            iconKey: sample.icon_key || null,
          });
          localCleanups.push(() => styleFields.destroy());

          const saveStyleAllBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: async () => {
                const { colorLight, colorDark, iconKey } = styleFields.getValues();
                saveStyleAllBtn.disabled = true;
                try {
                  const resList = await Promise.all(
                    group.rows.map((r) =>
                      sb.rpc('update_subject_style', {
                        p_subject: r.id,
                        p_color_light: colorLight,
                        p_color_dark: colorDark,
                        p_icon_key: iconKey,
                      })
                    )
                  );
                  const err = resList.find((x) => x.error)?.error;
                  if (err) throw err;
                  showToast(`Đã lưu màu & biểu tượng cho toàn bộ các khối môn ${group.name}.`);
                  invalidateDataCache();
                  loadForCurrentState({ force: true });
                  await reloadAndRender(0);
                } catch (err) {
                  showToast(translateError(err));
                } finally {
                  saveStyleAllBtn.disabled = false;
                }
              },
            },
            'Lưu màu & biểu tượng'
          );

          // b) Quản lý môn cả 3 khối
          const mgrMap = new Map();
          for (const r of group.rows) {
            for (const m of cachedMgrsBySub.get(r.id) || []) {
              if (!mgrMap.has(m.user_id)) {
                mgrMap.set(m.user_id, {
                  user_id: m.user_id,
                  name: m.profiles?.display_name || m.user_id,
                  grades: [],
                });
              }
              mgrMap.get(m.user_id).grades.push(r.grade_id);
            }
          }

          const pickerDrawer = h('div', { hidden: true, style: { marginTop: '8px' } });
          const picker = createUserPicker({
            placeholder: 'Tìm theo tên hoặc email để gán Quản lý môn cho cả 3 khối...',
            actionLabel: 'Gán cả 3 khối',
            onSelect: async (u) => {
              const { error } = await sb.rpc('admin_set_subject_manager_by_slug', {
                p_slug: group.slug,
                p_user: u.id,
                p_on: true,
              });
              if (error) showToast(translateError(error));
              else {
                showToast(`Đã gán ${u.display_name} quản lý môn ${group.name} trên mọi khối.`);
                await reloadAndRender(0);
              }
            },
          });
          localCleanups.push(() => picker.destroy());
          pickerDrawer.appendChild(picker.element);

          const toggleMgrBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: () => {
                pickerDrawer.hidden = !pickerDrawer.hidden;
                toggleMgrBtn.textContent = pickerDrawer.hidden ? '+ Thêm Quản lý môn' : 'Đóng';
              },
            },
            '+ Thêm Quản lý môn'
          );

          // c) Ẩn/Hiện hoặc xóa toàn bộ khối
          const allHidden = group.rows.every((r) => r.is_hidden);
          const toggleHideAllBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: async () => {
                toggleHideAllBtn.disabled = true;
                try {
                  const resList = await Promise.all(
                    group.rows.map((r) => sb.rpc('set_subject_hidden', { p_subject: r.id, p_hidden: !allHidden }))
                  );
                  const err = resList.find((x) => x.error)?.error;
                  if (err) throw err;
                  showToast(allHidden ? `Đã hiện lại môn ${group.name} ở cả 3 khối.` : `Đã ẩn môn ${group.name} ở cả 3 khối.`);
                  invalidateDataCache();
                  loadForCurrentState({ force: true });
                  await reloadAndRender(0);
                } catch (err) {
                  showToast(translateError(err));
                  toggleHideAllBtn.disabled = false;
                }
              },
            },
            allHidden ? 'Hiện lại cả 3 khối' : 'Ẩn cả 3 khối'
          );

          const deleteAllBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-danger is-sm',
              onClick: () => {
                openConfirmDialog({
                  title: `Xóa môn ${group.name} ở mọi khối?`,
                  message: `Xóa toàn bộ các khối của môn "${group.name}"? (Nếu đã có bài đóng góp, hãy dùng nút Ẩn cả 3 khối.)`,
                  confirmText: 'Xóa toàn bộ',
                  danger: true,
                  onConfirm: async () => {
                    const resList = await Promise.all(
                      group.rows.map((r) => sb.rpc('delete_subject', { p_subject: r.id }))
                    );
                    const err = resList.find((x) => x.error)?.error;
                    if (err) {
                      showToast(translateError(err));
                      return false;
                    }
                    showToast(`Đã xóa môn ${group.name}.`);
                    activeSubjectSlug = null;
                    invalidateDataCache();
                    loadForCurrentState({ force: true });
                    await reloadAndRender(-1);
                    return true;
                  },
                });
              },
            },
            'Xóa môn'
          );

          subStage.append(
            h(
              'div',
              { className: 'kv-app-card kv-app-stack' },
              h(
                'div',
                { className: 'kv-q-head' },
                h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Màu sắc & Biểu tượng chung (cả 3 khối)'),
                saveStyleAllBtn
              ),
              styleFields.element
            ),
            h(
              'div',
              { className: 'kv-app-card kv-app-stack' },
              h(
                'div',
                { className: 'kv-q-head' },
                h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Người quản lý môn (áp dụng mọi khối)'),
                toggleMgrBtn
              ),
              h(
                'div',
                { className: 'kv-pill-row' },
                mgrMap.size
                  ? Array.from(mgrMap.values()).map((m) =>
                      h(
                        'span',
                        { className: 'kv-chip' },
                        `${m.name} (Khối ${m.grades.sort().join(',')}) `,
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'kv-author-inline',
                            style: { marginLeft: '4px', textDecoration: 'none' },
                            title: 'Gỡ khỏi cả 3 khối',
                            onClick: async () => {
                              const { error } = await sb.rpc('admin_set_subject_manager_by_slug', {
                                p_slug: group.slug,
                                p_user: m.user_id,
                                p_on: false,
                              });
                              if (error) showToast(translateError(error));
                              else {
                                showToast('Đã gỡ quyền quản lý môn.');
                                await reloadAndRender(0);
                              }
                            },
                          },
                          '×'
                        )
                      )
                    )
                  : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán người quản lý nào.')
              ),
              pickerDrawer
            ),
            h(
              'div',
              { className: 'kv-app-card' },
              h(
                'div',
                { className: 'kv-q-head' },
                h(
                  'div',
                  null,
                  h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Trạng thái hiển thị toàn hệ thống'),
                  h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chọn từng khối 10, 11, 12 ở thanh trên để quản lý danh sách bài học riêng từng khối.')
                ),
                h('div', { className: 'kv-pill-row' }, toggleHideAllBtn, deleteAllBtn)
              )
            )
          );
          return;
        }

        // 2. TAB TỪNG KHỐI CỤ THỂ (10 | 11 | 12)
        const gradeNum = Number(activeGradeScope);
        const subRow = group.byGrade.get(gradeNum);

        if (!subRow) {
          const openGradeBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: async () => {
                openGradeBtn.disabled = true;
                try {
                  const { error } = await sb.rpc('admin_create_subject', {
                    p_name: group.name,
                    p_slug: group.slug,
                    p_grades: [gradeNum],
                    p_color_light: sample.color_light || null,
                    p_color_dark: sample.color_dark || null,
                    p_icon_key: sample.icon_key || null,
                  });
                  if (error) throw error;
                  showToast(`Đã mở môn ${group.name} cho Khối ${gradeNum}.`);
                  invalidateDataCache();
                  loadForCurrentState({ force: true });
                  await reloadAndRender(0);
                } catch (err) {
                  showToast(translateError(err));
                  openGradeBtn.disabled = false;
                }
              },
            },
            `+ Bật môn ${group.name} cho Khối ${gradeNum}`
          );

          subStage.appendChild(
            renderStateBox('empty', `Môn ${group.name} hiện chưa bật ở Khối ${gradeNum}.`, {
              label: `+ Bật cho Khối ${gradeNum}`,
              onClick: () => openGradeBtn.click(),
            })
          );
          return;
        }

        const gradeMgrs = cachedMgrsBySub.get(subRow.id) || [];
        const gradePickerHost = h('div', { hidden: true, style: { marginTop: '8px' } });
        const gradePicker = createUserPicker({
          placeholder: `Tìm tài khoản để gán Quản lý môn ${group.name} Khối ${gradeNum}...`,
          actionLabel: `Gán Khối ${gradeNum}`,
          onSelect: async (u) => {
            const { error } = await sb.rpc('admin_set_subject_manager', {
              p_subject: subRow.id,
              p_user: u.id,
              p_on: true,
            });
            if (error) showToast(translateError(error));
            else {
              showToast(`Đã gán ${u.display_name} cho ${group.name} Khối ${gradeNum}.`);
              await reloadAndRender(0);
            }
          },
        });
        gradePickerHost.appendChild(gradePicker.element);

        const toggleGradeMgrBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: () => {
              gradePickerHost.hidden = !gradePickerHost.hidden;
              toggleGradeMgrBtn.textContent = gradePickerHost.hidden ? '+ Thêm Quản lý khối này' : 'Đóng';
            },
          },
          '+ Thêm Quản lý khối này'
        );

        const hideGradeBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: async () => {
              const { error } = await sb.rpc('set_subject_hidden', {
                p_subject: subRow.id,
                p_hidden: !subRow.is_hidden,
              });
              if (error) showToast(translateError(error));
              else {
                showToast(subRow.is_hidden ? `Đã hiện ${group.name} Khối ${gradeNum}.` : `Đã ẩn ${group.name} Khối ${gradeNum}.`);
                invalidateDataCache();
                loadForCurrentState({ force: true });
                await reloadAndRender(0);
              }
            },
          },
          subRow.is_hidden ? 'Hiện lại khối này' : 'Ẩn khối này'
        );

        const delGradeBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-danger is-sm',
            onClick: () => {
              openConfirmDialog({
                title: `Xóa ${group.name} (Khối ${gradeNum})?`,
                message: `Chỉ xóa được nếu khối này chưa có bài đóng góp.`,
                confirmText: 'Xóa khối này',
                danger: true,
                onConfirm: async () => {
                  const { error } = await sb.rpc('delete_subject', { p_subject: subRow.id });
                  if (error) {
                    showToast(translateError(error));
                    return false;
                  }
                  showToast(`Đã xóa ${group.name} Khối ${gradeNum}.`);
                  invalidateDataCache();
                  loadForCurrentState({ force: true });
                  await reloadAndRender(0);
                  return true;
                },
              });
            },
          },
          'Xóa khối này'
        );

        const lessonsCard = h('div', { className: 'kv-app-card kv-app-stack' });
        const lessonsDestroy = renderLessonsManager(lessonsCard, { fixedSubjectId: subRow.id });

        innerCleanup = () => {
          gradePicker.destroy();
          lessonsDestroy?.();
        };

        subStage.append(
          h(
            'div',
            { className: 'kv-app-card kv-app-stack kv-assign-card' },
            h(
              'div',
              { className: 'kv-assign-card-head' },
              h(
                'div',
                { className: 'kv-assign-card-info' },
                h(
                  'div',
                  { className: 'kv-pill-row' },
                  h('h4', { className: 'kv-assign-card-title' }, `Khối ${gradeNum} · ${group.name}`),
                  subRow.is_hidden ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn') : null
                ),
                h('p', { className: 'kv-assign-card-desc' }, 'Phân quyền Quản lý môn hoặc bật/tắt hiển thị cho khối này.')
              ),
              h('div', { className: 'kv-pill-row' }, toggleGradeMgrBtn, hideGradeBtn, delGradeBtn)
            ),
            h(
              'div',
              { className: 'kv-pill-row' },
              gradeMgrs.length
                ? gradeMgrs.map((m) =>
                    h(
                      'span',
                      { className: 'kv-chip' },
                      `${m.profiles?.display_name || m.user_id} `,
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'kv-author-inline',
                          style: { marginLeft: '4px', textDecoration: 'none' },
                          onClick: async () => {
                            const { error } = await sb.rpc('admin_set_subject_manager', {
                              p_subject: subRow.id,
                              p_user: m.user_id,
                              p_on: false,
                            });
                            if (error) showToast(translateError(error));
                            else {
                              showToast('Đã gỡ quản lý môn.');
                              await reloadAndRender(0);
                            }
                          },
                        },
                        '×'
                      )
                    )
                  )
                : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán quản lý môn ở khối này.')
            ),
            gradePickerHost
          ),
          lessonsCard
        );
      }

      drawScopeStage(false);
    }

    function renderView(dir = 0) {
      ws.scrollToTop();
      if (activeSubjectSlug) {
        const groups = groupSubjectsBySlug(cachedSubs);
        const target = groups.find((g) => g.slug === activeSubjectSlug);
        if (target) {
          renderDetailView(target);
          if (dir !== 0) animateSubview(bodyHost, dir);
          return;
        }
        activeSubjectSlug = null;
      }
      renderListView();
      if (dir !== 0) animateSubview(bodyHost, dir);
    }

    async function reloadAndRender(dir = 0, initialSwap = false) {
      try {
        await fetchSubjectsData();
        if (initialSwap) {
          await swapLoadingToContent(bodyHost, () => {
            renderView(0);
          });
        } else {
          renderView(dir);
        }
      } catch (err) {
        clearEl(bodyHost);
        bodyHost.appendChild(renderStateBox('error', translateError(err)));
      }
    }

    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn hệ thống...'));
    await reloadAndRender(0, true);
  }

  // ---------- 3B. BÀI ĐÃ ĐĂNG TOÀN HỆ THỐNG (Mở xem, Ẩn/Hiện, Xóa) ----------
  async function renderAdminPostsTab() {
    clearEl(bodyHost);
    let scopeFilter = 'all'; // 'all' | 'public' | 'school' | 'class'
    let queryText = '';
    let cachedRows = [];
    let subNameMap = new Map();

    const scopeTabs = createSlidingTabs({
      ariaLabel: 'Lọc phạm vi bài đã đăng',
      activeKey: scopeFilter,
      items: [
        { key: 'all', label: 'Tất cả phạm vi' },
        { key: 'public', label: 'Chung' },
        { key: 'school', label: 'Trường' },
        { key: 'class', label: 'Lớp' },
      ],
      onChange: (key) => {
        scopeFilter = key;
        drawAdminPosts();
      },
    });
    subCleanup = () => scopeTabs.destroy();

    const listHost = h('div', { className: 'kv-app-stack' });
    bodyHost.append(h('div', null, scopeTabs.element), listHost);
    listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài đã đăng...'));

    ws.setTopBar({
      title: 'Bài đã đăng toàn hệ thống',
      searchPlaceholder: 'Tìm bài theo tiêu đề, môn học hoặc tác giả...',
      debounceMs: 120,
      onSearch: (q) => {
        queryText = String(q || '').trim().toLowerCase();
        drawAdminPosts();
      },
    });

    const KIND_VI = {
      knowledge: 'Lý thuyết',
      quiz: 'Tự luyện',
      summary: 'Tóm tắt',
      artifact: 'HTML tương tác',
    };
    const SCOPE_VI = {
      public: 'Chung',
      school: 'Trường',
      class: 'Lớp',
    };

    function populateAdminPosts() {
      const filtered = cachedRows.filter((c) => {
        if (scopeFilter !== 'all' && c.scope !== scopeFilter) return false;
        if (queryText) {
          const revs = Array.isArray(c.revisions) ? c.revisions : [];
          const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
          const sName = subNameMap.get(c.subject_id || c.lessons?.subject_id) || '';
          const hay = `${pub?.title || ''} ${sName} ${c.profiles?.display_name || ''} ${c.kind || ''}`.toLowerCase();
          if (!hay.includes(queryText)) return false;
        }
        return true;
      });

      if (!filtered.length) {
        listHost.appendChild(
          renderStateBox('empty', queryText ? 'Không tìm thấy bài đăng nào khớp từ khóa.' : 'Chưa có bài đăng nào ở phạm vi này.')
        );
        return;
      }

      filtered.forEach((c) => {
        const revs = Array.isArray(c.revisions) ? c.revisions : [];
        const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
        const isHidden = c.state === 'hidden';
        const subId = c.subject_id || c.lessons?.subject_id || null;
        const subLabel = subNameMap.get(subId) || 'Môn học';
        const lesTitle = c.lessons?.title || 'Chung của môn';
        const authorName = c.profiles?.display_name || 'Thành viên';

        listHost.appendChild(
          h(
            'div',
            { className: 'kv-compact-row', style: { gap: '10px', flexWrap: 'wrap' } },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 240px' } },
              buildAdminAvatarBtn(c.author_id, authorName, c.profiles?.avatar_path),
              h(
                'div',
                { style: { minWidth: 0, flex: 1 } },
                h('div', { className: 'kv-compact-title' }, pub?.title || 'Chưa đặt tiêu đề'),
                h(
                  'div',
                  { className: 'kv-app-meta', style: { margin: 0 } },
                  [
                    SCOPE_VI[c.scope] || c.scope,
                    KIND_VI[c.kind] || c.kind,
                    subLabel,
                    authorName,
                    isHidden ? 'Đang ẩn' : 'Đang hiện',
                  ]
                    .filter(Boolean)
                    .join(' · ')
                )
              )
            ),
            h(
              'div',
              { className: 'kv-pill-row' },
              pub?.id
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-primary is-sm',
                      onClick: () => {
                        if (c.kind === 'quiz') {
                          openQuizRunner({
                            title: pub.title || 'Bộ đề',
                            subjectId: subId || null,
                            subjectName: subLabel.replace(/\s*\(K\d+\)$/, ''),
                            lessonTitle: lesTitle,
                            lessonId: c.lesson_id,
                            mode: 'set',
                            contributionId: c.id,
                            revisionId: pub.id,
                          });
                        } else {
                          openContributionReader(
                            {
                              contribution_id: c.id,
                              revision_id: pub.id,
                              title: pub.title,
                              kind: c.kind,
                              author_id: c.author_id,
                            },
                            {
                              subjectId: subId,
                              subjectName: subLabel.replace(/\s*\(K\d+\)$/, ''),
                              lessonTitle: lesTitle,
                              kind: c.kind,
                              onModerated: () => loadAdminPosts(),
                            }
                          );
                        }
                      },
                    },
                    'Mở xem'
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: async () => {
                    const { error: sErr } = await sb.rpc('set_contribution_state', {
                      p_contribution: c.id,
                      p_state: isHidden ? 'active' : 'hidden',
                    });
                    if (sErr) showToast(translateError(sErr));
                    else {
                      showToast(isHidden ? 'Đã hiện lại bài viết.' : 'Đã ẩn bài viết.');
                      loadAdminPosts();
                    }
                  },
                },
                isHidden ? 'Hiện' : 'Ẩn'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-danger is-sm',
                  onClick: () => {
                    openConfirmDialog({
                      title: 'Xóa bài viết?',
                      message: `Xóa "${pub?.title || 'bài viết này'}" khỏi hệ thống?`,
                      confirmText: 'Xóa bài',
                      danger: true,
                      onConfirm: async () => {
                        const { error: dErr } = await sb.rpc('delete_contribution', { p_contribution: c.id });
                        if (dErr) {
                          showToast(translateError(dErr));
                          return false;
                        }
                        showToast('Đã xóa bài viết.');
                        loadAdminPosts();
                        return true;
                      },
                    });
                  },
                },
                'Xóa'
              )
            )
          )
        );
      });
    }

    function drawAdminPosts() {
      clearEl(listHost);
      populateAdminPosts();
    }

    async function loadAdminPosts() {
      clearEl(listHost);
      listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài đã đăng...'));
      const [subRes, contribRes] = await Promise.all([
        sb.from('subjects').select('id, name, grade_id'),
        sb
          .from('contributions')
          .select(
            'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
          )
          .neq('state', 'deleted')
          .order('created_at', { ascending: false })
          .range(0, 99),
      ]);
      if (contribRes.error) {
        clearEl(listHost);
        listHost.appendChild(renderStateBox('error', translateError(contribRes.error)));
        return;
      }
      subNameMap = new Map((subRes.data || []).map((s) => [s.id, `${s.name} (K${s.grade_id})`]));
      cachedRows = contribRes.data || [];
      await swapLoadingToContent(listHost, () => {
        populateAdminPosts();
      });
    }

    loadAdminPosts();
  }

  // ---------- 4. HẠN MỨC ----------
  async function renderLimitsTab() {
    clearEl(bodyHost);
    ws.setTopBar({ title: 'Cấu hình hạn mức hệ thống' });
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải cấu hình hạn mức...'));
    const { data, error } = await sb.from('app_settings').select('key, value').eq('key', 'limits').maybeSingle();
    if (error) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(error)));
      return;
    }

    const current = (data && typeof data.value === 'object' && data.value) || {};
    const inputs = new Map();
    const form = h('form', { className: 'kv-app-card kv-app-stack' });

    LIMIT_FIELDS.forEach((f) => {
      const inp = h('input', {
        type: 'number',
        className: 'kv-app-input',
        min: 0,
        max: 9999,
        value: String(current[f.key] ?? f.def),
        style: { maxWidth: '140px' },
      });
      inputs.set(f.key, inp);
      form.appendChild(
        h(
          'div',
          { className: 'kv-setting-row' },
          h(
            'div',
            { className: 'kv-setting-meta' },
            h('h4', { className: 'kv-setting-name' }, f.label),
            h('p', { className: 'kv-setting-desc' }, f.desc)
          ),
          inp
        )
      );
    });

    const saveBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Lưu hạn mức');
    form.appendChild(h('div', { className: 'kv-app-actions-end' }, saveBtn));

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {};
      for (const f of LIMIT_FIELDS) {
        const val = Number(inputs.get(f.key).value);
        if (!Number.isInteger(val) || val < 0 || val > 9999) {
          showToast(`Giá trị "${f.label}" phải là số nguyên từ 0 đến 9999.`);
          inputs.get(f.key).focus();
          return;
        }
        payload[f.key] = val;
      }
      saveBtn.disabled = true;
      try {
        const { error: sErr } = await sb.rpc('admin_set_limits', { p_limits: payload });
        if (sErr) throw sErr;
        showToast('Đã cập nhật hạn mức hệ thống.');
      } catch (err) {
        showToast(translateError(err));
      } finally {
        saveBtn.disabled = false;
      }
    });

    await swapLoadingToContent(bodyHost, () => {
      bodyHost.appendChild(form);
    });
  }

  // ---------- 5. GÓP Ý & BÁO CÁO ----------
  async function renderFeedbackAndReportsTab() {
    clearEl(bodyHost);
    let fbStatus = 'open';
    let fbFilter = '';
    let cachedFeedback = [];

    ws.setTopBar({
      title: 'Góp ý và báo lỗi người dùng',
      searchPlaceholder: 'Tìm góp ý, báo lỗi theo nội dung hoặc người gửi...',
      debounceMs: 120,
      onSearch: (q) => {
        fbFilter = String(q || '').trim().toLowerCase();
        clearEl(fbHost);
        populateFeedback();
      },
    });

    const fbStatusTabs = createSlidingTabs({
      ariaLabel: 'Trạng thái góp ý',
      activeKey: fbStatus,
      items: [
        { key: 'open', label: 'Đang chờ' },
        { key: 'resolved', label: 'Đã xử lý' },
        { key: 'dismissed', label: 'Không xử lý' },
      ],
      onChange: (key) => {
        fbStatus = key;
        loadFeedback();
      },
    });

    const fbHost = h('div', { className: 'kv-app-stack' });
    const repHost = h('div', { className: 'kv-app-stack' });

    bodyHost.append(
      h('h3', { className: 'kv-app-card-title' }, 'Góp ý từ người dùng'),
      h('div', null, fbStatusTabs.element),
      fbHost,
      h('h3', { className: 'kv-app-card-title', style: { marginTop: '16px' } }, 'Báo lỗi câu hỏi và bài viết'),
      repHost
    );

    function populateFeedback() {
      const list = fbFilter
        ? cachedFeedback.filter((f) =>
            `${f.profiles?.display_name || ''} ${f.message || ''} ${f.kind || ''}`.toLowerCase().includes(fbFilter)
          )
        : cachedFeedback;

      if (!list.length) {
        fbHost.appendChild(
          renderStateBox('empty', fbFilter ? 'Không có góp ý phù hợp từ khóa.' : 'Không có góp ý nào ở trạng thái này.', {
            inline: true,
          })
        );
        return;
      }

      list.forEach((f) => {
        const handleAction = (nextStatus, title) => {
          openConfirmDialog({
            title,
            message: `Góp ý của ${f.profiles?.display_name || 'Thành viên'}: "${f.message.slice(0, 120)}"`,
            confirmText: 'Xác nhận',
            inputLabel: 'Ghi chú phản hồi (tùy chọn)',
            inputPlaceholder: 'Nhập ghi chú gửi người dùng...',
            onConfirm: async (note) => {
              const { error: hErr } = await sb.rpc('admin_handle_feedback', {
                p_id: f.id,
                p_status: nextStatus,
                p_note: typeof note === 'string' && note.trim() ? note.trim() : null,
              });
              if (hErr) {
                showToast(translateError(hErr));
                return false;
              }
              showToast('Đã cập nhật trạng thái góp ý.');
              loadFeedback();
              return true;
            },
          });
        };

        fbHost.appendChild(
          h(
            'div',
            { className: 'kv-app-card kv-app-stack' },
            h(
              'div',
              { className: 'kv-q-head' },
              h(
                'div',
                { className: 'kv-pill-row' },
                buildAdminAvatarBtn(f.user_id, f.profiles?.display_name, f.profiles?.avatar_path),
                h('strong', null, `${f.profiles?.display_name || 'Người dùng'} · ${f.kind}`)
              ),
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `${f.page || ''} · ${formatDateTime(f.created_at)}`)
            ),
            h('p', { className: 'kv-app-desc' }, f.message),
            f.admin_note ? h('p', { className: 'kv-app-meta' }, `Ghi chú admin: ${f.admin_note}`) : null,
            fbStatus === 'open'
              ? h(
                  'div',
                  { className: 'kv-pill-row' },
                  h('button', { type: 'button', className: 'kv-app-btn is-primary is-sm', onClick: () => handleAction('resolved', 'Đánh dấu Đã xử lý') }, 'Đã xử lý'),
                  h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => handleAction('dismissed', 'Đánh dấu Không xử lý') }, 'Không xử lý')
                )
              : null
          )
        );
      });
    }

    async function loadFeedback() {
      clearEl(fbHost);
      fbHost.appendChild(renderStateBox('loading', 'Đang tải danh sách góp ý...'));
      try {
        const { data, error } = await sb
          .from('feedback')
          .select('id, user_id, kind, message, page, status, admin_note, created_at, profiles!feedback_user_id_fkey(display_name, avatar_path)')
          .eq('status', fbStatus)
          .order('created_at', { ascending: false })
          .range(0, 49);
        if (error) throw error;
        cachedFeedback = data || [];
        await swapLoadingToContent(fbHost, () => {
          populateFeedback();
        });
      } catch (err) {
        clearEl(fbHost);
        fbHost.appendChild(renderStateBox('error', translateError(err)));
      }
    }

    loadFeedback();
    const repDestroy = renderReportsPanel(repHost, { schoolId: null, classId: null });
    subCleanup = () => {
      fbStatusTabs.destroy();
      repDestroy?.();
    };
  }

  function renderTabBody() {
    cleanupSub();
    if (activeTab === 'users') return renderUsersTab();
    if (activeTab === 'schools') return renderSchoolsTab();
    if (activeTab === 'subjects') return renderSubjectsTab();
    if (activeTab === 'posts') return renderAdminPostsTab();
    if (activeTab === 'limits') return renderLimitsTab();
    if (activeTab === 'queue') {
      let queueCtrl = null;
      ws.setTopBar({
        title: 'Duyệt bài toàn hệ thống',
        searchPlaceholder: 'Tìm bài chờ duyệt theo tiêu đề, tác giả hoặc môn...',
        debounceMs: 120,
        onSearch: (q) => queueCtrl?.setSearchQuery?.(q),
      });
      subCleanup = renderReviewQueuePanel(bodyHost, {
        me,
        lockedMode: 'all',
        onController: (ctrl) => {
          queueCtrl = ctrl;
        },
      });
      return;
    }
    if (activeTab === 'feedback') return renderFeedbackAndReportsTab();
  }

  renderTabBody();

  return () => {
    cleanupSub();
    ws.destroy();
  };
}

export function initAdminFeature() {
  registerManageTab('admin', (host, ctx) => renderAdminPanel(host, { me: ctx.me, goBack: ctx.goBack }));
}
