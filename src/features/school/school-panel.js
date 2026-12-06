// src/features/school/school-panel.js — Màn Quản lý trường (Thành viên, Lớp học, Môn học gộp GVBM + Môn riêng + Bài học, Bài đã đăng, Hàng đợi, Thống kê môn, Báo lỗi).
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import {
  openContributionReader,
  openPublicProfileCard,
} from '../content/reader-view.js';
import { openQuizRunner } from '../content/quiz-runner.js';
import { renderReviewQueuePanel } from '../review/review-queue.js';
import { renderLessonsManager } from '../admin/lessons-manager.js';
import { renderReportsPanel } from '../admin/reports-panel.js';
import {
  createSubjectStyleFields,
  openSubjectStyleModal,
  resolveSubjectSwatch,
  renderSubjectHead,
} from '../admin/subject-style-picker.js';
import {
  renderSubjectSquareSwatch,
  renderSubjectDetailBadge,
  renderTeacherAssignCard,
} from '../admin/subject-ui-parts.js';
import { registerManageTab, createManageWorkspace } from '../../ui/manage-shell.js';
import {
  createCustomSelect,
  buildTeacherSelectConfig,
  createSubjectGradePicker,
  createGradeCheckPills,
  createCheckPill,
  createSlidingTabs,
  iconArrowLeft,
} from '../../ui/select.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { h, clearEl, slugifyVi, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog, prefersReducedMotion } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const ALL_SCHOOL_TABS = [
  { key: 'members', label: 'Thành viên', managerOnly: true },
  { key: 'classes', label: 'Lớp học', managerOnly: true },
  { key: 'subjects', label: 'Môn học', managerOnly: true },
  { key: 'posts', label: 'Bài đã đăng', managerOnly: false },
  { key: 'queue', label: 'Duyệt bài', managerOnly: false },
  { key: 'stats', label: 'Thống kê môn', managerOnly: false },
  { key: 'reports', label: 'Báo lỗi', managerOnly: false },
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

function buildMiniAvatar(displayName, avatarPath, userId = null) {
  const initial = (Array.from(String(displayName || 'T').trim())[0] || 'T').toUpperCase();
  const node = h('span', { className: 'kv-user-mini-avatar', 'aria-hidden': 'true' }, initial);
  if (avatarPath && window.KV_PROFILE?.resolveAvatarUrl) {
    const sync = window.KV_PROFILE.getCachedAvatarUrlSync?.(avatarPath);
    if (sync) {
      clearEl(node);
      node.appendChild(h('img', { src: sync, alt: displayName || '' }));
    } else {
      window.KV_PROFILE.resolveAvatarUrl(avatarPath).then((url) => {
        if (url && node.isConnected) {
          clearEl(node);
          node.appendChild(h('img', { src: url, alt: displayName || '' }));
        }
      });
    }
  }
  if (!userId) return node;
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
    node
  );
}

function groupSchoolSubjects(rows, activeSchoolId) {
  const map = new Map();
  for (const s of rows || []) {
    const isCustom = Boolean(s.school_id && s.school_id === activeSchoolId);
    // Môn hệ thống đang ẩn toàn cục thì không hiện ở trường; môn riêng của trường vẫn giữ để quản lý bật/tắt
    if (!isCustom && s.is_hidden) continue;
    const baseSlug = (s.slug || slugifyVi(s.name)).toLowerCase();
    const key = `${isCustom ? 'custom' : 'sys'}:${baseSlug}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        slug: baseSlug,
        name: s.name,
        isCustom,
        byGrade: new Map(),
        rows: [],
      });
    }
    const g = map.get(key);
    g.rows.push(s);
    g.byGrade.set(Number(s.grade_id), s);
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
    return (a.rows[0]?.sort ?? 0) - (b.rows[0]?.sort ?? 0) || a.name.localeCompare(b.name, 'vi');
  });
}

function renderSchoolPanel(container, { me, goBack }) {
  const sb = window.KV_SB;
  clearEl(container);
  const schoolTeacherEntries = Array.isArray(me?.schoolSubjectEntries) ? me.schoolSubjectEntries : [];
  const canAccessSchool = Boolean(me?.canManageSchool || schoolTeacherEntries.length > 0);
  if (!sb || !canAccessSchool) {
    container.appendChild(renderStateBox('error', 'Bạn không có quyền truy cập khu vực quản lý trường.'));
    return () => {};
  }

  let schools = [];
  let activeSchoolId = null;
  let activeTab = me.canManageSchool ? 'members' : 'queue';
  let subCleanup = null;
  let schoolSelCtrl = null;

  function isFullManagerFor(schoolId) {
    if (!schoolId) return false;
    return Boolean(me.managedSchoolIds?.includes(schoolId));
  }

  function getVisibleTabs() {
    const full = isFullManagerFor(activeSchoolId);
    return ALL_SCHOOL_TABS.filter((t) => full || !t.managerOnly);
  }

  const ws = createManageWorkspace(container, {
    title: me.canManageSchool ? 'Quản lý trường' : 'Quản lý môn trường',
    tabs: ALL_SCHOOL_TABS.filter((t) => me.canManageSchool || !t.managerOnly),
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

  function renderSubtabs() {
    const tabs = getVisibleTabs();
    activeTab = ws.setTabs(tabs, activeTab) || 'queue';
    ws.setTitle(isFullManagerFor(activeSchoolId) ? 'Quản lý trường' : 'Quản lý môn trường');
  }

  async function fetchSchoolTeachers(schoolId) {
    const { data } = await sb
      .from('profiles')
      .select('id, display_name, is_teacher')
      .eq('school_id', schoolId)
      .eq('is_teacher', true)
      .order('display_name');
    return data || [];
  }

  // ---------- 1. THÀNH VIÊN & MÃ MỜI ----------
  async function renderMembersTab() {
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

    const inviteCode = inviteRes.data?.code || null;

    const inviteCard = h(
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
                  onClick: () => {
                    navigator.clipboard?.writeText(inviteCode).then(() => showToast('Đã sao chép mã mời!'));
                  },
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
                  renderMembersTab();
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
                      renderMembersTab();
                    }
                  },
                },
                'Tắt mã'
              )
            : null
        )
      )
    );

    const reqs = reqRes.data || [];
    const reqCard = reqs.length
      ? h(
          'div',
          { className: 'kv-app-card kv-app-stack' },
          h('h3', { className: 'kv-app-card-title' }, `Yêu cầu xin vào trường (${reqs.length})`),
          reqs.map((rq) => {
            const rqName = rq.profiles?.display_name || rq.user_id;
            return h(
              'div',
              { className: 'kv-compact-row' },
              h(
                'div',
                { className: 'kv-pill-row', style: { minWidth: 0, flex: 1, flexWrap: 'nowrap' } },
                buildMiniAvatar(rqName, rq.profiles?.avatar_path, rq.user_id),
                h('span', { className: 'kv-compact-title' }, `${rqName} · ${formatDateTime(rq.created_at)}`)
              ),
              h(
                'div',
                { className: 'kv-pill-row' },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-primary is-sm',
                    onClick: async () => {
                      const { error } = await sb.rpc('school_handle_join_request', { p_request: rq.id, p_approve: true });
                      if (error) showToast(translateError(error));
                      else {
                        showToast('Đã duyệt thành viên vào trường.');
                        renderMembersTab();
                      }
                    },
                  },
                  'Duyệt'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-danger is-sm',
                    onClick: async () => {
                      const { error } = await sb.rpc('school_handle_join_request', { p_request: rq.id, p_approve: false });
                      if (error) showToast(translateError(error));
                      else {
                        showToast('Đã từ chối yêu cầu.');
                        renderMembersTab();
                      }
                    },
                  },
                  'Từ chối'
                )
              )
            );
          })
        )
      : null;

    // Ngăn kéo "+ Thêm thành viên"
    const emailInput = h('input', { type: 'email', className: 'kv-app-input', placeholder: 'Nhập email tài khoản để thêm nhanh...' });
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
            renderMembersTab();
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
          renderMembersTab();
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

    const toggleAddMemBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        onClick: () => {
          addDrawer.hidden = !addDrawer.hidden;
          toggleAddMemBtn.textContent = addDrawer.hidden ? '+ Thêm thành viên' : 'Đóng khung thêm';
          if (!addDrawer.hidden) requestAnimationFrame(() => emailInput.focus());
        },
      },
      '+ Thêm thành viên'
    );

    let memberFilter = '';
    const memListHost = h('div', { className: 'kv-app-stack' });
    const memCard = h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h(
        'div',
        { className: 'kv-q-head' },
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
        toggleAddMemBtn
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
        const badges = roleBadgesByUser.get(m.id) || [];
        const badgeNodes = badges.length
          ? badges.map((b) =>
              h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)
            )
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
                renderMembersTab();
              } catch (err) {
                showToast(translateError(err));
                teacherBtn.disabled = false;
              }
            },
          },
          m.is_teacher ? '✓ Giáo viên (Gỡ)' : '+ Cấp Giáo viên'
        );

        memListHost.appendChild(
          h(
            'div',
            { className: 'kv-compact-row', style: { gap: '10px', flexWrap: 'wrap' } },
            h(
              'div',
              { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 240px' } },
              buildMiniAvatar(m.display_name, m.avatar_path, m.id),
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
                        renderMembersTab();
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

    subCleanup = () => userPicker.destroy();
    await swapLoadingToContent(bodyHost, () => {
      bodyHost.append(inviteCard);
      if (reqCard) bodyHost.appendChild(reqCard);
      bodyHost.appendChild(memCard);
    });
  }

  // ---------- 2. LỚP HỌC ----------
  async function renderClassesTab() {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách lớp học...'));

    let subjectsRes = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, school_id, is_hidden, color_light, color_dark, icon_key')
      .or(`school_id.is.null,school_id.eq.${activeSchoolId}`)
      .order('sort');
    if (subjectsRes.error && isMissingSchemaError(subjectsRes.error)) {
      subjectsRes = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, school_id, is_hidden')
        .or(`school_id.is.null,school_id.eq.${activeSchoolId}`)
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
    subCleanup = () => cleanups.splice(0).forEach((fn) => fn());

    const nameInp = h('input', { type: 'text', className: 'kv-app-input', placeholder: 'Tên lớp (VD: 12A1)' });
    const gradeSel = createCustomSelect({
      options: [10, 11, 12].map((g) => ({ value: String(g), label: `Khối ${g}` })),
      value: '12',
      searchable: false,
      ariaLabel: 'Chọn khối lớp',
      style: { maxWidth: '132px' },
    });
    const homeroomSel = createCustomSelect({
      ...buildTeacherSelectConfig(teachers, ''),
      ariaLabel: 'Chọn GV quản lý lớp',
      style: { minWidth: '215px', maxWidth: '250px' },
    });
    cleanups.push(() => gradeSel.destroy(), () => homeroomSel.destroy());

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
          createClsBtn.disabled = true;
          try {
            const { error } = await sb.rpc('create_class', {
              p_school: activeSchoolId,
              p_name: name,
              p_grade: Number(gradeSel.value),
              p_homeroom: homeroomSel.value || null,
            });
            if (error) throw error;
            nameInp.value = '';
            createDrawer.hidden = true;
            toggleCreateBtn.textContent = '+ Tạo lớp học';
            showToast(`Đã tạo lớp ${name}.`);
            await refreshSession().catch(() => {});
            renderClassesTab();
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
      h('div', { className: 'kv-inline-form' }, nameInp, gradeSel.element, homeroomSel.element, createClsBtn)
    );

    let showArchived = false;
    let gradeFilter = 'all';
    let classSearch = '';
    const listWrap = h('div', { className: 'kv-app-stack' });
    const rowCleanups = [];
    cleanups.push(() => rowCleanups.splice(0).forEach((fn) => fn()));

    const allClasses = classesRes.data || [];
    const allSubjects = (subjectsRes.data || []).filter((s) => !s.is_hidden);
    const teacherNameMap = new Map(teachers.map((t) => [t.id, t.display_name]));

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
        const detailHost = h('div', {
          hidden: true,
          className: 'kv-app-stack',
          style: { marginTop: '10px', paddingTop: '10px', borderTop: '1px solid var(--line)' },
        });
        let detailCleanups = [];
        rowCleanups.push(() => detailCleanups.splice(0).forEach((fn) => fn()));

        async function loadClassDetails() {
          detailCleanups.splice(0).forEach((fn) => fn());
          clearEl(detailHost);
          detailHost.appendChild(renderStateBox('loading', 'Đang tải chi tiết lớp...'));

          const [cstRes, invRes, reqRpcRes, rosterRes] = await Promise.all([
            sb.from('class_subject_teachers').select('subject_id, teacher_id').eq('class_id', cls.id),
            sb.from('class_invites').select('class_id, code').eq('class_id', cls.id).maybeSingle(),
            sb.rpc('class_pending_requests', { p_class: cls.id }),
            sb.rpc('class_roster', { p_class: cls.id }),
          ]);

          const assignedMap = new Map((cstRes.data || []).map((r) => [r.subject_id, r.teacher_id]));
          const clsCode = invRes.data?.code || null;
          const pendingReqs = Array.isArray(reqRpcRes.data) ? reqRpcRes.data : [];
          const students = Array.isArray(rosterRes.data) ? rosterRes.data : [];

          await swapLoadingToContent(detailHost, () => {
            // 1. Đổi tên, GV quản lý lớp, Lưu trữ / Xóa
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
                    renderClassesTab();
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
                    renderClassesTab();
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
                      renderClassesTab();
                      return true;
                    },
                  });
                },
              },
              'Xóa lớp'
            );

            detailHost.appendChild(
              h('div', { className: 'kv-inline-form' }, editName, editHr.element, saveClsBtn, archiveBtn, deleteClsBtn)
            );

            // 2. Mã mời lớp + Yêu cầu vào lớp + Học sinh của lớp
            if (!cls.is_archived) {
              detailHost.appendChild(
                h(
                  'div',
                  { className: 'kv-compact-row' },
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
                            loadClassDetails();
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
                                loadClassDetails();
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
                  reqWrap.appendChild(
                    h(
                      'div',
                      { className: 'kv-compact-row' },
                      h(
                        'div',
                        { className: 'kv-pill-row', style: { minWidth: 0, flex: 1 } },
                        buildMiniAvatar(rName, null, rq.user_id),
                        h('span', { className: 'kv-compact-title' }, rName)
                      ),
                      h(
                        'div',
                        { className: 'kv-pill-row' },
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'kv-app-btn is-primary is-sm',
                            onClick: async () => {
                              const { error } = await sb.rpc('class_handle_join_request', {
                                p_request: rid,
                                p_approve: true,
                              });
                              if (error) showToast(translateError(error));
                              else {
                                showToast('Đã duyệt vào lớp.');
                                loadClassDetails();
                              }
                            },
                          },
                          'Duyệt'
                        ),
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'kv-app-btn is-danger is-sm',
                            onClick: async () => {
                              const { error } = await sb.rpc('class_handle_join_request', {
                                p_request: rid,
                                p_approve: false,
                              });
                              if (error) showToast(translateError(error));
                              else {
                                showToast('Đã từ chối.');
                                loadClassDetails();
                              }
                            },
                          },
                          'Từ chối'
                        )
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
                  const { error } = await sb.rpc('teacher_add_member', {
                    p_class: cls.id,
                    p_user: u.id,
                  });
                  if (error) showToast(translateError(error));
                  else {
                    showToast(`Đã thêm ${u.display_name} vào lớp ${cls.name}.`);
                    loadClassDetails();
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
                    toggleStuBtn.textContent = stuDrawer.hidden
                      ? `Học sinh của lớp (${students.length})`
                      : 'Thu gọn học sinh';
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
                        { className: 'kv-pill-row', style: { minWidth: 0, flex: 1 } },
                        buildMiniAvatar(sName, st.avatar_path, sid),
                        h('span', { className: 'kv-compact-title' }, `${idx + 1}. ${sName}`)
                      ),
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'kv-app-btn is-danger is-sm',
                          onClick: async () => {
                            const { error } = await sb.rpc('teacher_remove_member', {
                              p_class: cls.id,
                              p_student: sid,
                            });
                            if (error) showToast(translateError(error));
                            else {
                              showToast('Đã xóa học sinh khỏi lớp.');
                              loadClassDetails();
                            }
                          },
                        },
                        'Xóa'
                      )
                    )
                  );
                });
              } else {
                stuDrawer.appendChild(
                  h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Lớp hiện chưa có học sinh nào.')
                );
              }

              detailHost.append(
                h('div', { style: { display: 'flex', justifyContent: 'flex-start' } }, toggleStuBtn),
                stuDrawer
              );
            }

            // 3. Phân quyền GV quản lý môn của lớp (GV bộ môn)
            detailHost.appendChild(
              h('strong', { style: { fontSize: '13px' } }, `Phân quyền Quản lý môn của lớp ${cls.name} (Khối ${cls.grade_id}):`)
            );
            const gradeSubs = allSubjects.filter((s) => Number(s.grade_id) === Number(cls.grade_id));
            gradeSubs.forEach((sub) => {
              let curTeacher = assignedMap.get(sub.id) || '';
              const makeCfg = (tid) => buildTeacherSelectConfig(teachers, tid);
              const selCtrl = createCustomSelect({
                ...makeCfg(curTeacher),
                ariaLabel: `GV môn ${sub.name}`,
                style: { minWidth: '215px', maxWidth: '250px', minHeight: '36px' },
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
                  } else {
                    curTeacher = nextVal || '';
                    const nxt = makeCfg(curTeacher);
                    selCtrl.setOptions(nxt.options, nxt.value);
                    showToast(
                      val
                        ? `Đã cập nhật GV quản lý môn ${sub.name} cho lớp ${cls.name}.`
                        : `Đã gỡ GV môn ${sub.name} khỏi lớp ${cls.name}.`
                    );
                    await refreshSession().catch(() => {});
                  }
                },
              });
              detailCleanups.push(() => selCtrl.destroy());

              detailHost.appendChild(
                h(
                  'div',
                  { className: 'kv-compact-row' },
                  h(
                    'span',
                    { className: 'kv-compact-title', style: { display: 'inline-flex', alignItems: 'center', gap: '8px' } },
                    renderSubjectSquareSwatch(sub, 'sm'),
                    sub.name
                  ),
                  selCtrl.element
                )
              );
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
        listWrap.appendChild(
          h(
            'div',
            { className: 'kv-app-card' },
            h(
              'div',
              { className: 'kv-q-head' },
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
                    : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa chọn giáo viên quản lý lớp')
                )
              ),
              expandBtn
            ),
            detailHost
          )
        );
      });
    }

    drawClasses();
    await swapLoadingToContent(bodyHost, () => {
      bodyHost.append(filterRow, createDrawer, listWrap);
    });
  }

  // ---------- 3. MÔN HỌC CỦA TRƯỜNG (GỘP GV BỘ MÔN TRƯỜNG + MÔN RIÊNG + BÀI HỌC) ----------
  async function renderSchoolSubjectsTab() {
    clearEl(bodyHost);
    let subFilter = '';
    let kindFilter = 'all'; // 'all' | 'sys' | 'custom'
    let teachers = [];
    let cachedSubs = [];
    let cachedSstBySub = new Map();
    let activeGroupKey = null; // null = danh sách nhóm môn, string = trang con của môn
    let activeGradeScope = 'all'; // 'all' | '10' | '11' | '12'
    let detailCleanup = null;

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
      if (e.key === 'Escape' && activeGroupKey) {
        e.preventDefault();
        e.stopImmediatePropagation();
        activeGroupKey = null;
        renderView(-1);
      }
    };
    document.addEventListener('keydown', onEscBack, true);

    subCleanup = () => {
      document.removeEventListener('keydown', onEscBack, true);
      runDetailCleanup();
    };

    async function fetchSchoolSubjectsData() {
      let subRes = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, sort, is_hidden, school_id, color_light, color_dark, icon_key')
        .or(`school_id.is.null,school_id.eq.${activeSchoolId}`)
        .order('sort')
        .order('grade_id');
      if (subRes.error && isMissingSchemaError(subRes.error)) {
        subRes = await sb
          .from('subjects')
          .select('id, grade_id, name, slug, sort, is_hidden, school_id')
          .or(`school_id.is.null,school_id.eq.${activeSchoolId}`)
          .order('sort')
          .order('grade_id');
      }
      if (subRes.error) throw subRes.error;

      const [tList, sstRes] = await Promise.all([
        fetchSchoolTeachers(activeSchoolId),
        sb
          .from('school_subject_teachers')
          .select('subject_id, teacher_id, profiles(display_name)')
          .eq('school_id', activeSchoolId),
      ]);

      teachers = tList;
      cachedSubs = subRes.data || [];
      cachedSstBySub = new Map();
      for (const r of sstRes.data || []) {
        if (!cachedSstBySub.has(r.subject_id)) cachedSstBySub.set(r.subject_id, []);
        cachedSstBySub.get(r.subject_id).push(r);
      }
    }

    function renderListView() {
      runDetailCleanup();
      const localCleanups = [];
      detailCleanup = () => localCleanups.forEach((fn) => fn());

      ws.setTopBar({
        title: 'Môn học của trường',
        searchPlaceholder: 'Tìm môn học hoặc giáo viên bộ môn phụ trách...',
        searchValue: subFilter,
        debounceMs: 120,
        onSearch: (q) => {
          subFilter = String(q || '').trim();
          drawGroupedList();
        },
      });

      clearEl(bodyHost);

      // Ngăn kéo "+ Tạo môn riêng"
      const nameInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        placeholder: 'Tên môn riêng (VD: Chuyên đề STEM)',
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
      localCleanups.push(() => styleFields.destroy());

      const createDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
      const toggleCreateBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => {
            createDrawer.hidden = !createDrawer.hidden;
            toggleCreateBtn.textContent = createDrawer.hidden ? '+ Tạo môn riêng' : 'Đóng khung tạo';
            if (!createDrawer.hidden) requestAnimationFrame(() => nameInput.focus());
          },
        },
        '+ Tạo môn riêng'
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
            const normName = name.toLowerCase();
            const conflict = cachedSubs.find(
              (s) => grades.includes(Number(s.grade_id)) && String(s.name || '').trim().toLowerCase() === normName
            );
            if (conflict) {
              showToast(`Tên môn "${name}" đã tồn tại ở Khối ${conflict.grade_id}. Hãy đặt tên khác để tránh trùng.`);
              return;
            }
            const { colorLight, colorDark, iconKey } = styleFields.getValues();
            createSubBtn.disabled = true;
            try {
              let res = await sb.rpc('school_create_subject', {
                p_school: activeSchoolId,
                p_name: name,
                p_slug: slug,
                p_grades: grades,
                p_color_light: colorLight,
                p_color_dark: colorDark,
                p_icon_key: iconKey,
              });
              if (res.error && isMissingSchemaError(res.error)) {
                res = await sb.rpc('school_create_subject', {
                  p_school: activeSchoolId,
                  p_name: name,
                  p_slug: slug,
                  p_grades: grades,
                });
              }
              if (res.error) throw res.error;
              nameInput.value = '';
              slugInput.value = '';
              slugTouched = false;
              gradePills.reset();
              styleFields.reset();
              createDrawer.hidden = true;
              toggleCreateBtn.textContent = '+ Tạo môn riêng';
              showToast(`Đã tạo môn riêng "${name}".`);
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
        'Tạo môn riêng'
      );

      createDrawer.append(
        h('span', { className: 'kv-app-card-title' }, 'Tạo môn riêng của trường (chỉ thành viên trường thấy)'),
        h('div', { className: 'kv-inline-form' }, nameInput, slugInput, createSubBtn),
        h('div', { className: 'kv-inline-form' }, gradePills.element),
        styleFields.element
      );

      const kindTabs = createSlidingTabs({
        ariaLabel: 'Lọc loại môn học',
        activeKey: kindFilter,
        items: [
          { key: 'all', label: 'Tất cả môn' },
          { key: 'sys', label: 'Môn chung' },
          { key: 'custom', label: 'Môn riêng' },
        ],
        onChange: (key) => {
          kindFilter = key;
          drawGroupedList();
        },
      });
      localCleanups.push(() => kindTabs.destroy());

      const listWrap = h('div', { className: 'kv-app-stack' });
      bodyHost.append(
        h(
          'div',
          { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
          kindTabs.element,
          toggleCreateBtn
        ),
        createDrawer,
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          'Bấm vào môn để gán GV bộ môn trường theo cả 3 khối hoặc từng khối, và chỉnh màu / bài học cho môn riêng.'
        ),
        listWrap
      );

      function drawGroupedList() {
        clearEl(listWrap);
        const groups = groupSchoolSubjects(cachedSubs, activeSchoolId);
        const q = subFilter.toLowerCase();

        const filtered = groups.filter((g) => {
          if (kindFilter === 'sys' && g.isCustom) return false;
          if (kindFilter === 'custom' && !g.isCustom) return false;
          if (q) {
            const teacherNames = [];
            for (const r of g.rows) {
              for (const t of cachedSstBySub.get(r.id) || []) {
                teacherNames.push(t.profiles?.display_name || '');
              }
            }
            const hay = `${g.name} ${g.slug} ${teacherNames.join(' ')}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        });

        if (!filtered.length) {
          listWrap.appendChild(
            renderStateBox(
              'empty',
              kindFilter === 'custom' && !q
                ? 'Trường chưa có môn riêng nào. Bấm "+ Tạo môn riêng" để thêm.'
                : 'Không tìm thấy môn học phù hợp.'
            )
          );
          return;
        }

        filtered.forEach((g) => {
          const sample = g.rows[0];
          const activeGrades = [10, 11, 12].filter((gr) => g.byGrade.has(gr));
          const hiddenCount = g.rows.filter((r) => r.is_hidden).length;

          const uniqTeacherNames = new Set();
          for (const r of g.rows) {
            for (const t of cachedSstBySub.get(r.id) || []) {
              uniqTeacherNames.add(t.profiles?.display_name || t.teacher_id);
            }
          }
          const teacherSummary = uniqTeacherNames.size
            ? `GV bộ môn trường: ${Array.from(uniqTeacherNames).join(', ')}`
            : 'Chưa gán GV bộ môn trường';

          const openSub = () => {
            activeGroupKey = g.key;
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
                isCustom: g.isCustom,
                extraBadges: [
                  h('span', { className: 'kv-chip' }, `Khối ${activeGrades.join(' · ')}`),
                  hiddenCount === g.rows.length
                    ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn')
                    : hiddenCount > 0
                      ? h('span', { className: 'kv-review-pill is-warn' }, `Ẩn ${hiddenCount} khối`)
                      : null,
                ],
                meta: teacherSummary,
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
                'Cấu hình →'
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
            activeGroupKey = null;
            renderView(-1);
          },
        },
        iconArrowLeft(),
        'Quay lại'
      );

      ws.setTopBar({
        title: `Môn ${group.name}${group.isCustom ? ' (Môn riêng)' : ''}`,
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
            badgeEl: group.isCustom
              ? h('span', { className: 'kv-review-pill is-ok' }, 'Môn riêng của trường')
              : h('span', { className: 'kv-chip' }, 'Môn hệ thống'),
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

        const localCleanups = [];
        innerCleanup = () => localCleanups.forEach((fn) => fn());

        // 1. CHUNG (ÁP CHO MỌI KHỐI ĐANG CÓ CỦA MÔN)
        if (activeGradeScope === 'all') {
          const tMap = new Map();
          for (const r of group.rows) {
            for (const a of cachedSstBySub.get(r.id) || []) {
              if (!tMap.has(a.teacher_id)) {
                tMap.set(a.teacher_id, {
                  teacher_id: a.teacher_id,
                  name: a.profiles?.display_name || a.teacher_id,
                  grades: [],
                });
              }
              tMap.get(a.teacher_id).grades.push(r.grade_id);
            }
          }

          const allTeacherSel = createCustomSelect({
            ...buildTeacherSelectConfig(teachers, ''),
            ariaLabel: 'Chọn GV bộ môn trường cho cả 3 khối',
            style: { minWidth: '215px', maxWidth: '260px' },
          });
          localCleanups.push(() => allTeacherSel.destroy());

          const assignAllBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              style: { whiteSpace: 'nowrap', flexShrink: 0 },
              disabled: !teachers.length,
              onClick: async () => {
                if (!allTeacherSel.value) {
                  showToast('Hãy chọn một giáo viên trong danh sách.');
                  return;
                }
                assignAllBtn.disabled = true;
                try {
                  const resList = await Promise.all(
                    group.rows.map((r) =>
                      sb.rpc('set_school_subject_teacher', {
                        p_school: activeSchoolId,
                        p_subject: r.id,
                        p_teacher: allTeacherSel.value,
                        p_on: true,
                      })
                    )
                  );
                  const err = resList.find((x) => x.error)?.error;
                  if (err) throw err;
                  showToast(`Đã gán GV bộ môn cho tất cả khối của môn ${group.name}.`);
                  await refreshSession().catch(() => {});
                  await reloadAndRender(0);
                } catch (err) {
                  showToast(translateError(err));
                  assignAllBtn.disabled = false;
                }
              },
            },
            `+ Gán cả ${group.rows.length} khối`
          );

          subStage.appendChild(
            renderTeacherAssignCard({
              title: 'Giáo viên bộ môn trường (áp dụng mọi khối)',
              description: 'Duyệt bài phạm vi Trường của thành viên chưa có GV bộ môn theo lớp.',
              selectEl: allTeacherSel.element,
              actionBtn: assignAllBtn,
              chipsEl: h(
                'div',
                { className: 'kv-pill-row' },
                tMap.size
                  ? Array.from(tMap.values()).map((t) =>
                      h(
                        'span',
                        { className: 'kv-chip' },
                        `${t.name} (Khối ${t.grades.sort().join(',')}) `,
                        h(
                          'button',
                          {
                            type: 'button',
                            className: 'kv-author-inline',
                            style: { marginLeft: '4px', textDecoration: 'none' },
                            title: 'Gỡ khỏi tất cả khối của môn này',
                            onClick: async () => {
                              const resList = await Promise.all(
                                group.rows.map((r) =>
                                  sb.rpc('set_school_subject_teacher', {
                                    p_school: activeSchoolId,
                                    p_subject: r.id,
                                    p_teacher: t.teacher_id,
                                    p_on: false,
                                  })
                                )
                              );
                              const err = resList.find((x) => x.error)?.error;
                              if (err) showToast(translateError(err));
                              else {
                                showToast('Đã gỡ GV bộ môn trường.');
                                await refreshSession().catch(() => {});
                                await reloadAndRender(0);
                              }
                            },
                          },
                          '×'
                        )
                      )
                    )
                  : h('span', { className: 'kv-assign-card-desc' }, 'Chưa gán giáo viên bộ môn nào.')
              ),
            })
          );

          if (group.isCustom) {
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
                    showToast(`Đã lưu màu & biểu tượng cho môn riêng ${group.name}.`);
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
                    showToast(allHidden ? 'Đã hiện lại môn riêng.' : 'Đã ẩn môn riêng.');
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
                    title: `Xóa môn riêng "${group.name}"?`,
                    message: `Xóa toàn bộ các khối của môn riêng "${group.name}"? (Nếu đã có bài đóng góp, hãy dùng nút Ẩn.)`,
                    confirmText: 'Xóa môn riêng',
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
                      showToast(`Đã xóa môn riêng ${group.name}.`);
                      activeGroupKey = null;
                      invalidateDataCache();
                      loadForCurrentState({ force: true });
                      await reloadAndRender(-1);
                      return true;
                    },
                  });
                },
              },
              'Xóa môn riêng'
            );

            subStage.append(
              h(
                'div',
                { className: 'kv-app-card kv-app-stack' },
                h(
                  'div',
                  { className: 'kv-q-head' },
                  h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Màu sắc & Biểu tượng môn riêng'),
                  saveStyleAllBtn
                ),
                styleFields.element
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
                    h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Hiển thị & Quản lý bài học'),
                    h(
                      'p',
                      { className: 'kv-app-meta', style: { margin: 0 } },
                      'Chuyển sang từng Khối 10, 11, 12 ở thanh trên để thêm hoặc sửa danh sách bài học của môn riêng.'
                    )
                  ),
                  h('div', { className: 'kv-pill-row' }, toggleHideAllBtn, deleteAllBtn)
                )
              )
            );
          } else {
            subStage.appendChild(
              h(
                'p',
                { className: 'kv-assign-card-desc', style: { margin: '2px 0 0' } },
                'Mẹo: Chọn Khối 10, 11 hoặc 12 ở thanh trên để phân công GV bộ môn và thêm bài học riêng của trường cho từng khối.'
              )
            );
          }
          return;
        }

        // 2. TỪNG KHỐI CỤ THỂ (10 | 11 | 12)
        const gradeNum = Number(activeGradeScope);
        const subRow = group.byGrade.get(gradeNum);

        if (!subRow) {
          if (group.isCustom) {
            subStage.appendChild(
              renderStateBox('empty', `Môn riêng "${group.name}" hiện chưa mở ở Khối ${gradeNum}.`, {
                label: `+ Bật cho Khối ${gradeNum}`,
                onClick: async () => {
                  let res = await sb.rpc('school_create_subject', {
                    p_school: activeSchoolId,
                    p_name: group.name,
                    p_slug: group.slug,
                    p_grades: [gradeNum],
                    p_color_light: sample.color_light || null,
                    p_color_dark: sample.color_dark || null,
                    p_icon_key: sample.icon_key || null,
                  });
                  if (res.error && isMissingSchemaError(res.error)) {
                    res = await sb.rpc('school_create_subject', {
                      p_school: activeSchoolId,
                      p_name: group.name,
                      p_slug: group.slug,
                      p_grades: [gradeNum],
                    });
                  }
                  if (res.error) showToast(translateError(res.error));
                  else {
                    showToast(`Đã mở môn riêng "${group.name}" cho Khối ${gradeNum}.`);
                    invalidateDataCache();
                    loadForCurrentState({ force: true });
                    await reloadAndRender(0);
                  }
                },
              })
            );
          } else {
            subStage.appendChild(renderStateBox('empty', `Môn hệ thống "${group.name}" hiện không mở ở Khối ${gradeNum}.`));
          }
          return;
        }

        const assigned = cachedSstBySub.get(subRow.id) || [];
        const gradeTeacherSel = createCustomSelect({
          ...buildTeacherSelectConfig(teachers, ''),
          ariaLabel: `Chọn GV bộ môn Khối ${gradeNum}`,
          style: { minWidth: '205px', maxWidth: '250px' },
        });
        localCleanups.push(() => gradeTeacherSel.destroy());

        const addGradeTeacherBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            style: { whiteSpace: 'nowrap', flexShrink: 0 },
            disabled: !teachers.length,
            onClick: async () => {
              if (!gradeTeacherSel.value) {
                showToast('Hãy chọn giáo viên.');
                return;
              }
              const { error } = await sb.rpc('set_school_subject_teacher', {
                p_school: activeSchoolId,
                p_subject: subRow.id,
                p_teacher: gradeTeacherSel.value,
                p_on: true,
              });
              if (error) showToast(translateError(error));
              else {
                showToast(`Đã gán GV bộ môn cho ${group.name} Khối ${gradeNum}.`);
                await refreshSession().catch(() => {});
                await reloadAndRender(0);
              }
            },
          },
          `+ Gán Khối ${gradeNum}`
        );

        subStage.appendChild(
          renderTeacherAssignCard({
            title: `GV bộ môn trường — Khối ${gradeNum}`,
            description: `Phụ trách duyệt bài và quản lý nội dung môn ${group.name} Khối ${gradeNum} trong phạm vi trường.`,
            selectEl: gradeTeacherSel.element,
            actionBtn: addGradeTeacherBtn,
            chipsEl: h(
              'div',
              { className: 'kv-pill-row' },
              assigned.length
                ? assigned.map((a) =>
                    h(
                      'span',
                      { className: 'kv-chip' },
                      `${a.profiles?.display_name || a.teacher_id} `,
                      h(
                        'button',
                        {
                          type: 'button',
                          className: 'kv-author-inline',
                          style: { marginLeft: '4px', textDecoration: 'none' },
                          onClick: async () => {
                            const { error } = await sb.rpc('set_school_subject_teacher', {
                              p_school: activeSchoolId,
                              p_subject: subRow.id,
                              p_teacher: a.teacher_id,
                              p_on: false,
                            });
                            if (error) showToast(translateError(error));
                            else {
                              showToast('Đã gỡ GV bộ môn trường.');
                              await refreshSession().catch(() => {});
                              await reloadAndRender(0);
                            }
                          },
                        },
                        '×'
                      )
                    )
                  )
                : h('span', { className: 'kv-assign-card-desc' }, 'Chưa có GV phụ trách ở khối này.')
            ),
          })
        );

        const lessonsCard = h('div', { className: 'kv-app-card kv-app-stack kv-assign-card' });
        const lessonDispose = renderLessonsManager(lessonsCard, {
          fixedSubjectId: subRow.id,
          schoolId: activeSchoolId,
        });
        if (typeof lessonDispose === 'function') localCleanups.push(lessonDispose);

        if (group.isCustom) {
          subStage.append(
            h(
              'div',
              { className: 'kv-app-card kv-assign-card' },
              h(
                'div',
                { className: 'kv-assign-card-head' },
                h(
                  'div',
                  { className: 'kv-assign-card-info' },
                  h(
                    'h4',
                    { className: 'kv-assign-card-title' },
                    `Trạng thái Khối ${gradeNum}: ${subRow.is_hidden ? 'Đang ẩn' : 'Đang hiển thị'}`
                  ),
                  h('p', { className: 'kv-assign-card-desc' }, 'Ẩn, xóa hoặc chỉnh màu riêng cho khối này.')
                ),
                h(
                  'div',
                  { className: 'kv-pill-row' },
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-ghost is-sm',
                      onClick: () =>
                        openSubjectStyleModal({
                          subject: subRow,
                          onSaved: async () => {
                            invalidateDataCache();
                            loadForCurrentState({ force: true });
                            await reloadAndRender(0);
                          },
                        }),
                    },
                    'Màu riêng Khối ' + gradeNum
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-ghost is-sm',
                      onClick: async () => {
                        const { error: hErr } = await sb.rpc('set_subject_hidden', {
                          p_subject: subRow.id,
                          p_hidden: !subRow.is_hidden,
                        });
                        if (hErr) showToast(translateError(hErr));
                        else {
                          showToast(subRow.is_hidden ? 'Đã hiện môn.' : 'Đã ẩn môn.');
                          invalidateDataCache();
                          loadForCurrentState({ force: true });
                          await reloadAndRender(0);
                        }
                      },
                    },
                    subRow.is_hidden ? 'Hiện lại' : 'Ẩn khối này'
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-danger is-sm',
                      onClick: () => {
                        openConfirmDialog({
                          title: `Xóa ${group.name} Khối ${gradeNum}?`,
                          message: `Xóa môn riêng "${group.name}" ở Khối ${gradeNum}?`,
                          confirmText: 'Xóa',
                          danger: true,
                          onConfirm: async () => {
                            const { error: dErr } = await sb.rpc('delete_subject', { p_subject: subRow.id });
                            if (dErr) {
                              showToast(translateError(dErr));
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
                  )
                )
              )
            )
          );
        }

        subStage.appendChild(lessonsCard);
      }

      drawScopeStage(false);
    }

    function renderView(animDir = 0) {
      if (activeGroupKey) {
        const groups = groupSchoolSubjects(cachedSubs, activeSchoolId);
        const found = groups.find((g) => g.key === activeGroupKey);
        if (found) {
          renderDetailView(found);
          if (animDir !== 0) animateSubview(bodyHost, animDir);
          return;
        }
        activeGroupKey = null;
      }
      renderListView();
      if (animDir !== 0) animateSubview(bodyHost, animDir);
    }

    async function reloadAndRender(animDir = 0, initialSwap = false) {
      try {
        await fetchSchoolSubjectsData();
        if (initialSwap) {
          await swapLoadingToContent(bodyHost, () => {
            renderView(0);
          });
        } else {
          renderView(animDir);
        }
      } catch (err) {
        clearEl(bodyHost);
        bodyHost.appendChild(renderStateBox('error', translateError(err)));
      }
    }

    ws.setTopBar({ title: 'Môn học của trường' });
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học của trường...'));
    await reloadAndRender(0, true);
  }

  // ---------- 4. BÀI ĐÃ ĐĂNG THUỘC TRƯỜNG ----------
  async function renderSchoolPostsTab() {
    clearEl(bodyHost);
    let postFilter = '';
    const postListHost = h('div', { className: 'kv-app-stack' });
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài đăng thuộc trường...'));

    const fullMgr = isFullManagerFor(activeSchoolId);
    const allowedSubIds = new Set(
      schoolTeacherEntries.filter((e) => e.school_id === activeSchoolId).map((e) => e.subject_id)
    );

    const [subRes, contribRes] = await Promise.all([
      sb
        .from('subjects')
        .select('id, name, grade_id')
        .or(`school_id.is.null,school_id.eq.${activeSchoolId}`),
      sb
        .from('contributions')
        .select(
          'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
        )
        .eq('school_id', activeSchoolId)
        .neq('state', 'deleted')
        .order('created_at', { ascending: false })
        .range(0, 79),
    ]);

    if (contribRes.error) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(contribRes.error)));
      return;
    }

    const subNameMap = new Map((subRes.data || []).map((s) => [s.id, `${s.name} (K${s.grade_id})`]));
    const rawRows = contribRes.data || [];
    const rows = fullMgr
      ? rawRows
      : rawRows.filter((c) => allowedSubIds.has(c.subject_id || c.lessons?.subject_id));

    const KIND_VI = {
      knowledge: 'Lý thuyết',
      quiz: 'Tự luyện',
      summary: 'Tóm tắt',
      artifact: 'HTML tương tác',
    };

    function drawSchoolPosts() {
      clearEl(postListHost);
      const list = postFilter
        ? rows.filter((c) => {
            const revs = Array.isArray(c.revisions) ? c.revisions : [];
            const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
            const sName = subNameMap.get(c.subject_id || c.lessons?.subject_id) || '';
            return `${pub?.title || ''} ${c.kind || ''} ${sName} ${c.profiles?.display_name || ''}`
              .toLowerCase()
              .includes(postFilter);
          })
        : rows;

      if (!list.length) {
        postListHost.appendChild(
          renderStateBox(
            'empty',
            postFilter
              ? 'Không có bài phù hợp từ khóa.'
              : fullMgr
                ? 'Chưa có bài đóng góp nào thuộc trường này.'
                : 'Chưa có bài đóng góp nào thuộc môn bạn quản lý trong trường.'
          )
        );
        return;
      }

      list.forEach((c) => {
        const revs = Array.isArray(c.revisions) ? c.revisions : [];
        const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
        const isHidden = c.state === 'hidden';
        const subId = c.subject_id || c.lessons?.subject_id || null;
        const subLabel = subNameMap.get(subId) || 'Môn học';
        const lesTitle = c.lessons?.title || 'Chung của môn';
        const authorName = c.profiles?.display_name || 'Thành viên';

        postListHost.appendChild(
          h(
            'div',
            { className: 'kv-compact-row', style: { gap: '10px', flexWrap: 'wrap' } },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 240px' } },
              buildMiniAvatar(authorName, c.profiles?.avatar_path, c.author_id),
              h(
                'div',
                { style: { minWidth: 0, flex: 1 } },
                h('div', { className: 'kv-compact-title' }, pub?.title || 'Chưa đặt tiêu đề'),
                h(
                  'div',
                  { className: 'kv-app-meta', style: { margin: 0 } },
                  [
                    KIND_VI[c.kind] || c.kind,
                    subLabel,
                    c.scope === 'class' ? 'Phạm vi Lớp' : 'Phạm vi Trường',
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
                              onModerated: () => renderSchoolPostsTab(),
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
                      showToast(isHidden ? 'Đã hiện lại bài.' : 'Đã ẩn bài.');
                      renderSchoolPostsTab();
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
                      title: 'Xóa bài đăng?',
                      message: `Xóa "${pub?.title || 'bài viết này'}" khỏi trường?`,
                      confirmText: 'Xóa',
                      danger: true,
                      onConfirm: async () => {
                        const { error: dErr } = await sb.rpc('delete_contribution', { p_contribution: c.id });
                        if (dErr) {
                          showToast(translateError(dErr));
                          return false;
                        }
                        showToast('Đã xóa bài.');
                        renderSchoolPostsTab();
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

    ws.setTopBar({
      title: fullMgr ? 'Bài đã đăng thuộc trường' : 'Bài đã đăng · Môn phụ trách',
      searchPlaceholder: 'Tìm bài đã đăng theo tiêu đề, môn hoặc tác giả...',
      debounceMs: 120,
      onSearch: (q) => {
        postFilter = String(q || '').trim().toLowerCase();
        drawSchoolPosts();
      },
    });
    drawSchoolPosts();
    await swapLoadingToContent(bodyHost, () => {
      bodyHost.appendChild(postListHost);
    });
  }

  // ---------- 5. THỐNG KÊ MÔN TOÀN TRƯỜNG (Chọn Môn + Chọn Khối kế bên nhau) ----------
  async function renderSchoolStatsTab() {
    clearEl(bodyHost);
    ws.setTopBar({ title: 'Thống kê môn học' });
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học...'));

    let subRes = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, school_id, is_hidden, color_light, color_dark, icon_key')
      .or(`school_id.is.null,school_id.eq.${activeSchoolId}`)
      .order('grade_id')
      .order('sort');
    if (subRes.error && isMissingSchemaError(subRes.error)) {
      subRes = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, school_id, is_hidden')
        .or(`school_id.is.null,school_id.eq.${activeSchoolId}`)
        .order('grade_id')
        .order('sort');
    }

    if (subRes.error) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(subRes.error)));
      return;
    }

    const fullMgr = isFullManagerFor(activeSchoolId);
    const allowedSubIds = new Set(
      schoolTeacherEntries.filter((e) => e.school_id === activeSchoolId).map((e) => e.subject_id)
    );
    const subjects = (subRes.data || []).filter((s) => !s.is_hidden && (fullMgr || allowedSubIds.has(s.id)));

    if (!subjects.length) {
      await swapLoadingToContent(bodyHost, () => {
        bodyHost.appendChild(renderStateBox('empty', 'Bạn chưa có môn nào để xem thống kê trong trường này.'));
      });
      return;
    }

    let selectedSubjectId = subjects[0].id;
    let anonymize = false;
    let reqSeq = 0;

    const subPicker = createSubjectGradePicker({
      subjects,
      value: selectedSubjectId,
      resolveSwatch: resolveSubjectSwatch,
      ariaLabelSubject: 'Chọn môn xem thống kê',
      ariaLabelGrade: 'Chọn khối xem thống kê',
      onChange: (val) => {
        selectedSubjectId = val;
        loadSchoolStats();
      },
    });
    selectedSubjectId = subPicker.value || selectedSubjectId;

    const anonBtn = h('button', {
      type: 'button',
      role: 'switch',
      className: 'kv-switch',
      'aria-checked': 'false',
      'aria-label': 'Ẩn tên thành viên',
      onClick: () => {
        anonymize = !anonymize;
        anonBtn.setAttribute('aria-checked', anonymize ? 'true' : 'false');
        loadSchoolStats();
      },
    });

    const statsHost = h('div', { className: 'kv-app-stack' });
    clearEl(bodyHost);
    bodyHost.append(
      h(
        'div',
        { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
        h(
          'div',
          { className: 'kv-inline-form', style: { alignItems: 'center' } },
          h('span', { className: 'kv-app-label' }, 'Môn & Khối:'),
          subPicker.element
        ),
        h(
          'div',
          { className: 'kv-pill-row', style: { alignItems: 'center' } },
          h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Ẩn tên thành viên'),
          anonBtn
        )
      ),
      statsHost
    );

    async function loadSchoolStats() {
      const mySeq = ++reqSeq;
      clearEl(statsHost);
      statsHost.appendChild(renderStateBox('loading', 'Đang tải thống kê môn...'));
      try {
        const { data, error } = await sb.rpc('school_subject_stats', {
          p_school: activeSchoolId,
          p_subject: selectedSubjectId,
          p_anonymize: anonymize,
        });
        if (mySeq !== reqSeq) return;
        if (error) {
          if (isMissingSchemaError(error)) {
            await swapLoadingToContent(statsHost, () => {
              statsHost.appendChild(
                renderStateBox('empty', 'Tính năng thống kê môn hiện chưa mở trên máy chủ.')
              );
            });
            return;
          }
          throw error;
        }

        const summary = data?.summary || {};
        const classes = Array.isArray(data?.classes) ? data.classes : [];
        const members = Array.isArray(data?.members) ? data.members : [];
        const hardest = Array.isArray(data?.hardest_questions) ? data.hardest_questions : [];

        await swapLoadingToContent(statsHost, () => {
          statsHost.appendChild(
            h(
              'div',
              { className: 'kv-stat-grid' },
              h(
                'div',
                { className: 'kv-stat-box' },
                h('span', { className: 'kv-stat-val' }, String(summary.classes ?? 0)),
                h('span', { className: 'kv-stat-lbl' }, 'Số lớp hoạt động')
              ),
              h(
                'div',
                { className: 'kv-stat-box' },
                h('span', { className: 'kv-stat-val' }, String(summary.members ?? 0)),
                h('span', { className: 'kv-stat-lbl' }, 'Thành viên trong lớp')
              )
            )
          );

          const classTable = h(
            'table',
            { className: 'kv-table' },
            h('thead', null, h('tr', null, h('th', null, 'Lớp'), h('th', null, 'Khối'), h('th', null, 'Sĩ số'))),
            h(
              'tbody',
              null,
              classes.map((c) =>
                h(
                  'tr',
                  null,
                  h('td', null, c.name || 'Lớp'),
                  h('td', null, `Khối ${c.grade_id}`),
                  h('td', null, String(c.members ?? 0))
                )
              )
            )
          );

          statsHost.appendChild(
            h(
              'div',
              { className: 'kv-app-stack' },
              h('h4', { className: 'kv-app-card-title' }, 'Tổng hợp theo lớp'),
              classes.length
                ? h('div', { className: 'kv-table-wrap' }, classTable)
                : renderStateBox('empty', 'Chưa có lớp hoạt động nào ở khối này.', { inline: true })
            )
          );

          const memberTable = h(
            'table',
            { className: 'kv-table' },
            h(
              'thead',
              null,
              h('tr', null, h('th', null, 'Thành viên'), h('th', null, 'Lớp'), h('th', null, 'Hoạt động gần nhất'))
            ),
            h(
              'tbody',
              null,
              members.map((m) =>
                h(
                  'tr',
                  null,
                  h('td', null, m.name || 'Thành viên'),
                  h('td', null, m.class || '—'),
                  h('td', null, m.last_active ? formatDateTime(m.last_active) : 'Chưa có hoạt động')
                )
              )
            )
          );

          statsHost.appendChild(
            h(
              'div',
              { className: 'kv-app-stack' },
              h('h4', { className: 'kv-app-card-title' }, 'Hoạt động thành viên theo lớp'),
              members.length
                ? h('div', { className: 'kv-table-wrap' }, memberTable)
                : renderStateBox('empty', 'Chưa có thành viên nào trong các lớp của trường.', { inline: true })
            )
          );

          const hardWrap = h(
            'div',
            { className: 'kv-app-stack' },
            h('h4', { className: 'kv-app-card-title' }, 'Câu hỏi hay nhầm lẫn')
          );
          if (!hardest.length) {
            hardWrap.appendChild(
              h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa đủ dữ liệu ôn tập để thống kê câu hay nhầm.')
            );
          } else {
            hardest.forEach((hq, idx) => {
              const pct = hq.wrong_rate != null ? `${Math.round(Number(hq.wrong_rate) * 100)}%` : '—';
              hardWrap.appendChild(
                h(
                  'div',
                  { className: 'kv-compact-row' },
                  h('span', { className: 'kv-compact-title' }, `${idx + 1}. ${hq.preview || hq.question_key}`),
                  h('span', { className: 'kv-review-pill is-bad' }, `Nhầm ${pct}`)
                )
              );
            });
          }
          statsHost.appendChild(hardWrap);
        });
      } catch (err) {
        if (mySeq !== reqSeq) return;
        clearEl(statsHost);
        statsHost.appendChild(renderStateBox('error', translateError(err)));
      }
    }

    subCleanup = () => {
      reqSeq += 1;
      subPicker.destroy();
    };
    loadSchoolStats();
  }

  function renderTabBody() {
    cleanupSub();
    if (!activeSchoolId) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('empty', 'Chưa có trường học nào để quản lý.'));
      return;
    }
    const full = isFullManagerFor(activeSchoolId);
    const activeSchoolObj = schools.find((s) => s.id === activeSchoolId) || null;
    if (activeTab === 'members' && full) return renderMembersTab();
    if (activeTab === 'classes' && full) return renderClassesTab();
    if (activeTab === 'subjects' && full) return renderSchoolSubjectsTab();
    if (activeTab === 'posts') return renderSchoolPostsTab();
    if (activeTab === 'queue') {
      let queueCtrl = null;
      ws.setTopBar({
        title: activeSchoolObj?.name ? `Duyệt bài · ${activeSchoolObj.name}` : 'Duyệt bài thuộc trường',
        searchPlaceholder: 'Tìm bài chờ duyệt theo tiêu đề, tác giả hoặc môn...',
        debounceMs: 120,
        onSearch: (q) => queueCtrl?.setSearchQuery?.(q),
      });
      subCleanup = renderReviewQueuePanel(bodyHost, {
        me,
        lockedMode: 'school',
        fixedSchoolId: activeSchoolId,
        onController: (ctrl) => {
          queueCtrl = ctrl;
        },
      });
      return;
    }
    if (activeTab === 'stats') return renderSchoolStatsTab();
    if (activeTab === 'reports') {
      ws.setTopBar({ title: 'Báo lỗi thuộc trường' });
      subCleanup = renderReportsPanel(bodyHost, { schoolId: activeSchoolId, classId: null });
    }
  }

  (async () => {
    const has05b = await probeSchema05b(sb);
    if (!has05b) {
      bodyHost.appendChild(renderStateBox('empty', 'Tính năng quản lý trường học hiện chưa mở trên máy chủ.'));
      return;
    }

    const ids = Array.from(
      new Set([
        ...(me.managedSchoolIds || []),
        ...schoolTeacherEntries.map((e) => e.school_id).filter(Boolean),
      ])
    );
    if (ids.length) {
      const { data } = await sb.from('schools').select('id, name').in('id', ids).order('name');
      schools = data || [];
    }

    activeSchoolId = schools[0]?.id || null;
    if (schools.length > 1) {
      clearEl(ws.sidebarExtra);
      schoolSelCtrl = createCustomSelect({
        options: schools.map((s) => ({ value: s.id, label: s.name })),
        value: activeSchoolId,
        searchPlaceholder: 'Tìm trường...',
        ariaLabel: 'Chọn trường học',
        style: { minHeight: '38px' },
        onChange: (val) => {
          activeSchoolId = val;
          renderSubtabs();
          renderTabBody();
        },
      });
      ws.sidebarExtra.appendChild(schoolSelCtrl.element);
      ws.setSidebarExtraVisible(true);
    }

    renderSubtabs();
    renderTabBody();
  })();

  return () => {
    cleanupSub();
    schoolSelCtrl?.destroy();
    ws.destroy();
  };
}

export function initSchoolManagementFeature() {
  registerManageTab('school', (host, ctx) => renderSchoolPanel(host, { me: ctx.me, goBack: ctx.goBack }));
}
