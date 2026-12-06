// src/features/classroom/classes-panel.js — Màn "Lớp của tôi" dành riêng cho Cấp 4 (GV quản lý lớp) & Cấp 5 (GV quản lý môn của lớp).
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import {
  openClassPostReader,
  openContributionReader,
  openPublicProfileCard,
} from '../content/reader-view.js';
import { openQuizRunner } from '../content/quiz-runner.js';
import { renderReviewQueuePanel } from '../review/review-queue.js';
import { renderReportsPanel } from '../admin/reports-panel.js';
import { resolveSubjectSwatch, renderSubjectHead } from '../admin/subject-style-picker.js';
import { openClassPostModal } from './class-post-modal.js';
import { registerManageTab, createManageWorkspace } from '../../ui/manage-shell.js';
import { createCustomSelect, buildTeacherSelectConfig } from '../../ui/select.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const SECTION_VI = {
  'ly-thuyet': 'Lý thuyết',
  'tu-luyen': 'Tự luyện',
  'tai-len': 'Tóm tắt',
};

const KIND_VI = {
  knowledge: 'Lý thuyết',
  quiz: 'Tự luyện',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

function buildAvatarBtn(userId, displayName, avatarPath) {
  const initial = (Array.from(String(displayName || 'H').trim())[0] || 'H').toUpperCase();
  const avNode = h('span', { className: 'kv-user-mini-avatar', 'aria-hidden': 'true' }, initial);
  if (avatarPath && window.KV_PROFILE?.resolveAvatarUrl) {
    const sync = window.KV_PROFILE.getCachedAvatarUrlSync?.(avatarPath);
    if (sync) {
      clearEl(avNode);
      avNode.appendChild(h('img', { src: sync, alt: displayName || '' }));
    } else {
      window.KV_PROFILE.resolveAvatarUrl(avatarPath).then((url) => {
        if (url && avNode.isConnected) {
          clearEl(avNode);
          avNode.appendChild(h('img', { src: url, alt: displayName || '' }));
        }
      });
    }
  }
  if (!userId) return avNode;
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
    avNode
  );
}

/**
 * Chỉ gom các lớp mà người dùng thực sự đang quản lý trực tiếp (Cấp 4: homeroom, Cấp 5: subject_teacher).
 */
function groupManagedClasses(rows) {
  const map = new Map();
  for (const r of rows || []) {
    if (!r?.class_id) continue;
    if (r.my_role !== 'homeroom' && r.my_role !== 'subject_teacher') continue;
    if (!map.has(r.class_id)) {
      map.set(r.class_id, {
        class_id: r.class_id,
        school_id: r.school_id,
        name: r.name,
        grade_id: r.grade_id,
        homeroom_name: r.homeroom_name,
        is_archived: Boolean(r.is_archived),
        roles: new Set(),
        subjectIds: new Set(),
      });
    }
    const item = map.get(r.class_id);
    item.roles.add(r.my_role);
    if (r.subject_id) item.subjectIds.add(r.subject_id);
  }
  return Array.from(map.values()).map((c) => {
    const isHomeroom = c.roles.has('homeroom');
    const isSubjectTeacher = c.roles.has('subject_teacher');
    return {
      ...c,
      roleList: Array.from(c.roles),
      subjectIdList: Array.from(c.subjectIds),
      isHomeroom,
      isSubjectTeacher,
      isStaff: isHomeroom || isSubjectTeacher,
      canManageRoster: isHomeroom,
      canPostClass: isHomeroom || isSubjectTeacher,
    };
  });
}

function isDueSoonOrOverdue(iso) {
  if (!iso) return false;
  const diff = new Date(iso).getTime() - Date.now();
  return diff <= 24 * 60 * 60 * 1000;
}

function renderClassesPanel(container, { me, goBack }) {
  const sb = window.KV_SB;
  clearEl(container);
  if (!sb || !me) {
    container.appendChild(renderStateBox('error', 'Bạn cần đăng nhập.'));
    return () => {};
  }

  const sourceRows = Array.isArray(me.managedClasses) ? me.managedClasses : me.classes;
  const grouped = groupManagedClasses(sourceRows);
  if (!grouped.length) {
    const emptyWs = createManageWorkspace(container, {
      title: 'Lớp của tôi',
      tabs: [],
      onClose: goBack,
    });
    emptyWs.setTopBar({ title: 'Lớp của tôi' });
    emptyWs.bodyHost.appendChild(renderStateBox('empty', 'Bạn hiện chưa quản lý lớp học nào.'));
    return () => emptyWs.destroy();
  }

  let activeClass = grouped[0];
  let activeTab = 'posts';
  let subCleanup = null;
  const subjectNameCache = new Map(); // subject_id -> subject_name

  function buildTabsFor(cls) {
    return [
      { key: 'posts', label: 'Bài tập & Thông báo' },
      { key: 'subjects', label: cls.isHomeroom ? 'Môn của lớp' : 'Môn phụ trách' },
      { key: 'class_contribs', label: 'Bài đăng lớp' },
      { key: 'queue', label: 'Duyệt bài' },
      { key: 'roster', label: 'Danh sách học sinh' },
      { key: 'stats', label: 'Thống kê lớp' },
      { key: 'reports', label: 'Báo lỗi' },
    ];
  }

  const ws = createManageWorkspace(container, {
    title: 'Lớp của tôi',
    tabs: buildTabsFor(activeClass),
    activeTab,
    onTabChange: (key) => {
      activeTab = key;
      renderTabBody();
    },
    onClose: goBack,
  });
  const bodyHost = ws.bodyHost;

  const classSelector = createCustomSelect({
    ariaLabel: 'Chọn lớp quản lý',
    value: activeClass.class_id,
    searchable: grouped.length >= 6,
    searchPlaceholder: 'Tìm lớp...',
    options: grouped.map((c) => ({
      value: c.class_id,
      label: `Lớp ${c.name} (Khối ${c.grade_id})${c.is_archived ? ' · Lưu trữ' : ''}`,
    })),
    onChange: (val) => {
      activeClass = grouped.find((c) => c.class_id === val) || grouped[0];
      renderClassMeta();
      activeTab = ws.setTabs(buildTabsFor(activeClass), activeTab) || 'posts';
      renderTabBody();
    },
  });

  const metaLine = h('div', { className: 'kv-pill-row', style: { gap: '6px' } });
  ws.sidebarExtra.append(classSelector.element, metaLine);
  ws.setSidebarExtraVisible(true);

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

  function renderClassMeta() {
    clearEl(metaLine);
    if (activeClass.isHomeroom) {
      metaLine.appendChild(
        h('span', { className: 'kv-role-chip', dataset: { roleKind: 'homeroom' } }, `QL lớp ${activeClass.name}`)
      );
    }
    if (activeClass.isSubjectTeacher) {
      if (activeClass.subjectIdList.length > 0) {
        activeClass.subjectIdList.forEach((sid) => {
          const sName = subjectNameCache.get(sid);
          metaLine.appendChild(
            h(
              'span',
              { className: 'kv-role-chip', dataset: { roleKind: 'class_subject' } },
              sName ? `QL môn ${sName} · Lớp ${activeClass.name}` : `QL môn · Lớp ${activeClass.name}`
            )
          );
        });
      } else {
        metaLine.appendChild(
          h('span', { className: 'kv-role-chip', dataset: { roleKind: 'class_subject' } }, `QL môn · Lớp ${activeClass.name}`)
        );
      }
    }
    if (activeClass.homeroom_name && !activeClass.isHomeroom) {
      metaLine.appendChild(h('span', { className: 'kv-chip' }, `GVCN: ${activeClass.homeroom_name}`));
    }
  }

  async function fetchClassSubjects(cls) {
    let res = await sb
      .from('subjects')
      .select('id, name, slug, grade_id, school_id, is_hidden, color_light, color_dark, icon_key')
      .eq('grade_id', cls.grade_id)
      .or(`school_id.is.null,school_id.eq.${cls.school_id}`)
      .order('sort');
    if (res.error && isMissingSchemaError(res.error)) {
      res = await sb
        .from('subjects')
        .select('id, name, slug, grade_id, school_id, is_hidden')
        .eq('grade_id', cls.grade_id)
        .or(`school_id.is.null,school_id.eq.${cls.school_id}`)
        .order('sort');
    }
    const rows = (res.data || []).filter((s) => !s.is_hidden);
    rows.forEach((s) => subjectNameCache.set(s.id, s.name));
    renderClassMeta();
    return rows;
  }

  // ---------- 1. BÀI TẬP & THÔNG BÁO LỚP ----------
  async function renderPostsTab() {
    let postsQuery = '';
    let allPosts = [];
    let subMap = new Map();
    const listHost = h('div', { className: 'kv-app-stack' });

    function drawPosts() {
      clearEl(listHost);
      const q = postsQuery.trim().toLowerCase();
      const filtered = q
        ? allPosts.filter((p) => {
            const subName = subMap.get(p.subject_id) || '';
            const secLabel = SECTION_VI[p.section] || (p.kind === 'assignment' ? 'tự luyện' : 'lý thuyết');
            return `${p.title || ''} ${subName} ${secLabel}`.toLowerCase().includes(q);
          })
        : allPosts;

      if (!filtered.length) {
        listHost.appendChild(
          renderStateBox(
            'empty',
            q ? 'Không tìm thấy bài giao lớp nào khớp từ khóa.' : 'Lớp hiện chưa có bài giao hoặc thông báo nào.'
          )
        );
        return;
      }

      filtered.forEach((p) => {
        const subName = subMap.get(p.subject_id) || 'Môn học';
        const secKey = p.section || (p.kind === 'notice' ? 'ly-thuyet' : 'tu-luyen');
        const secLabel = SECTION_VI[secKey] || (p.kind === 'assignment' ? 'Tự luyện' : 'Lý thuyết');
        const urgent = isDueSoonOrOverdue(p.due_at);
        const canModify =
          activeClass.isHomeroom ||
          p.author_id === me.id ||
          (activeClass.isSubjectTeacher && activeClass.subjectIdList.includes(p.subject_id));

        listHost.appendChild(
          h(
            'div',
            { className: 'kv-app-card kv-app-stack' },
            h(
              'div',
              { className: 'kv-q-head' },
              h(
                'div',
                null,
                h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, p.title),
                h(
                  'div',
                  { className: 'kv-pill-row' },
                  h('span', { className: 'kv-chip' }, subName),
                  h('span', { className: 'kv-chip' }, `Mục: ${secLabel}`),
                  p.due_at
                    ? h(
                        'span',
                        { className: urgent ? 'kv-review-pill is-bad' : 'kv-chip' },
                        `Hạn nộp: ${formatDateTime(p.due_at)}`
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
                    className: 'kv-app-btn is-primary is-sm',
                    onClick: () => openClassPostReader(p, subName),
                  },
                  'Mở xem'
                ),
                canModify
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'kv-app-btn is-ghost is-sm',
                        onClick: () =>
                          openClassPostModal({
                            classId: activeClass.class_id,
                            subjectId: p.subject_id,
                            subjectName: subName,
                            lockSubject: true,
                            post: p,
                            managedClasses: grouped,
                            onSaved: () => renderPostsTab(),
                          }),
                      },
                      'Sửa'
                    )
                  : null,
                canModify
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'kv-app-btn is-danger is-sm',
                        onClick: () => {
                          openConfirmDialog({
                            title: 'Xóa bài giao lớp?',
                            message: `Xóa "${p.title}" khỏi lớp ${activeClass.name}?`,
                            confirmText: 'Xóa',
                            danger: true,
                            onConfirm: async () => {
                              const { error } = await sb.rpc('delete_class_post', { p_post: p.id });
                              if (error) {
                                showToast(translateError(error));
                                return false;
                              }
                              showToast('Đã xóa bài giao lớp.');
                              renderPostsTab();
                              return true;
                            },
                          });
                        },
                      },
                      'Xóa'
                    )
                  : null
              )
            )
          )
        );
      });
    }

    ws.setTopBar({
      title: `Bài tập & Thông báo · Lớp ${activeClass.name}`,
      searchPlaceholder: 'Tìm bài giao, mục học hoặc môn học...',
      debounceMs: 120,
      onSearch: (q) => {
        postsQuery = q || '';
        drawPosts();
      },
    });

    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải bài tập & thông báo lớp...'));

    const fetchPosts = async () => {
      let res = await sb
        .from('class_posts')
        .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
        .eq('class_id', activeClass.class_id)
        .eq('state', 'active')
        .order('created_at', { ascending: false })
        .range(0, 79);
      if (res.error && isMissingSchemaError(res.error)) {
        res = await sb
          .from('class_posts')
          .select('id, class_id, subject_id, author_id, kind, title, body, due_at, contribution_id, state, created_at')
          .eq('class_id', activeClass.class_id)
          .eq('state', 'active')
          .order('created_at', { ascending: false })
          .range(0, 79);
      }
      return res;
    };

    const [subjects, postsRes] = await Promise.all([fetchClassSubjects(activeClass), fetchPosts()]);

    if (postsRes.error) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(postsRes.error)));
      return;
    }

    subMap = new Map(subjects.map((s) => [s.id, s.name]));
    const teachableSubjects = activeClass.isHomeroom
      ? subjects
      : subjects.filter((s) => activeClass.subjectIdList.includes(s.id));

    allPosts = activeClass.isHomeroom
      ? postsRes.data || []
      : (postsRes.data || []).filter((p) => activeClass.subjectIdList.includes(p.subject_id) || p.author_id === me.id);

    await swapLoadingToContent(bodyHost, () => {
      if (activeClass.canPostClass && teachableSubjects.length > 0 && !activeClass.is_archived) {
        const singleSub = teachableSubjects.length === 1 ? teachableSubjects[0] : null;
        bodyHost.appendChild(
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'flex-end' } },
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-primary is-sm',
                onClick: () =>
                  openClassPostModal({
                    classId: activeClass.class_id,
                    subjectId: singleSub?.id || null,
                    subjectName: singleSub?.name || '',
                    lockSubject: Boolean(singleSub),
                    availableSubjects: teachableSubjects,
                    managedClasses: grouped,
                    onSaved: () => renderPostsTab(),
                  }),
              },
              singleSub ? `+ Giao bài môn ${singleSub.name}` : '+ Giao bài lớp'
            )
          )
        );
      }

      bodyHost.appendChild(listHost);
      drawPosts();
    });
  }

  // ---------- 2. MÔN CỦA LỚP (CẤP 4 PHÂN QUYỀN GVBM + GIAO BÀI THEO MÔN) ----------
  async function renderClassSubjectsTab() {
    ws.setTopBar({
      title: activeClass.isHomeroom
        ? `Môn của lớp · Lớp ${activeClass.name}`
        : `Môn phụ trách · Lớp ${activeClass.name}`,
    });

    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học của lớp...'));

    const [clsSubjects, schoolTeachersRes, cstRes] = await Promise.all([
      fetchClassSubjects(activeClass),
      activeClass.isHomeroom
        ? sb
            .from('profiles')
            .select('id, display_name, avatar_path')
            .eq('school_id', activeClass.school_id)
            .eq('is_teacher', true)
            .order('display_name')
        : Promise.resolve({ data: [] }),
      sb.from('class_subject_teachers').select('subject_id, teacher_id').eq('class_id', activeClass.class_id),
    ]);

    const visibleSubjects = activeClass.isHomeroom
      ? clsSubjects
      : clsSubjects.filter((s) => activeClass.subjectIdList.includes(s.id));

    const schoolTeachers = Array.isArray(schoolTeachersRes.data) ? schoolTeachersRes.data : [];
    const assignedMap = new Map((cstRes.data || []).map((r) => [r.subject_id, r.teacher_id]));
    const selectCleanups = [];
    subCleanup = () => selectCleanups.forEach((fn) => fn());

    await swapLoadingToContent(bodyHost, () => {
      if (!visibleSubjects.length) {
        bodyHost.appendChild(
          renderStateBox('empty', 'Chưa có môn học nào trong lớp này.')
        );
        return;
      }

      if (activeClass.isHomeroom) {
        bodyHost.appendChild(
          h(
            'p',
            { className: 'kv-app-meta', style: { margin: 0 } },
            `Phân quyền quản lý môn của lớp ${activeClass.name}, hoặc bấm "Giao bài" để đăng bài vào môn tương ứng.`
          )
        );
      }

      const listCard = h('div', { className: 'kv-app-stack' });

      visibleSubjects.forEach((sub) => {
        const swatch = resolveSubjectSwatch(sub);
        let curTeacher = assignedMap.get(sub.id) || '';

        let teacherSelectEl = null;
        if (activeClass.isHomeroom && !activeClass.is_archived) {
          const makeCfg = (tid) => buildTeacherSelectConfig(schoolTeachers, tid);
          const sel = createCustomSelect({
            ...makeCfg(curTeacher),
            ariaLabel: `Giáo viên quản lý môn ${sub.name}`,
            style: { width: '180px', flex: '0 0 auto' },
            onChange: async (nextVal) => {
              const val = nextVal || null;
              const { error: tErr } = await sb.rpc('set_class_subject_teacher', {
                p_class: activeClass.class_id,
                p_subject: sub.id,
                p_teacher: val,
              });
              if (tErr) {
                showToast(translateError(tErr));
                const revertCfg = makeCfg(curTeacher);
                sel.setOptions(revertCfg.options, revertCfg.value);
              } else {
                curTeacher = val || '';
                const nextCfg = makeCfg(curTeacher);
                sel.setOptions(nextCfg.options, nextCfg.value);
                showToast(
                  val
                    ? `Đã phân quyền quản lý môn ${sub.name} cho lớp ${activeClass.name}.`
                    : `Đã gỡ phân công giáo viên môn ${sub.name}.`
                );
                await refreshSession().catch(() => {});
              }
            },
          });
          selectCleanups.push(() => sel.destroy());
          teacherSelectEl = sel.element;
        } else if (!activeClass.isHomeroom) {
          teacherSelectEl = h(
            'span',
            { className: 'kv-role-chip', dataset: { roleKind: 'class_subject' } },
            `QL môn ${sub.name} · Lớp ${activeClass.name}`
          );
        }

        const assignPostBtn = !activeClass.is_archived
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-primary is-sm',
                style: { flexShrink: 0, whiteSpace: 'nowrap' },
                onClick: () =>
                  openClassPostModal({
                    classId: activeClass.class_id,
                    subjectId: sub.id,
                    subjectName: sub.name,
                    lockSubject: true,
                    availableSubjects: [sub],
                    managedClasses: grouped,
                    onSaved: () => {
                      activeTab = ws.setTabs(buildTabsFor(activeClass), 'posts') || 'posts';
                      renderTabBody();
                    },
                  }),
              },
              'Giao bài'
            )
          : null;

        listCard.appendChild(
          h(
            'div',
            { className: 'kv-compact-row', style: { gap: '10px', flexWrap: 'wrap' } },
            h(
              'div',
              { style: { minWidth: 0, flex: '1 1 220px' } },
              renderSubjectHead({
                subject: sub,
                name: sub.name,
                isCustom: !!sub.school_id,
                meta: `Lớp ${activeClass.name} · Khối ${sub.grade_id}`,
              })
            ),
            h('div', { className: 'kv-pill-row', style: { flexWrap: 'wrap' } }, teacherSelectEl, assignPostBtn)
          )
        );
      });

      bodyHost.appendChild(listCard);
    });
  }

  // ---------- 3. BÀI ĐĂNG ĐÓNG GÓP THUỘC LỚP ----------
  async function renderClassContribsTab() {
    let queryText = '';
    let rows = [];
    let subMap = new Map();
    const listHost = h('div', { className: 'kv-app-stack' });

    function drawList() {
      clearEl(listHost);
      const q = queryText.trim().toLowerCase();
      const filtered = q
        ? rows.filter((c) => {
            const revs = Array.isArray(c.revisions) ? c.revisions : [];
            const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
            const subName = subMap.get(c.lessons?.subject_id) || '';
            return `${pub?.title || ''} ${subName} ${c.profiles?.display_name || ''}`.toLowerCase().includes(q);
          })
        : rows;

      if (!filtered.length) {
        listHost.appendChild(
          renderStateBox(
            'empty',
            q ? 'Không có bài đăng lớp nào khớp từ khóa.' : 'Chưa có bài đóng góp nào đăng trong phạm vi lớp này.'
          )
        );
        return;
      }

      filtered.forEach((c) => {
        const revs = Array.isArray(c.revisions) ? c.revisions : [];
        const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
        const subId = c.lessons?.subject_id || null;
        const subName = subMap.get(subId) || 'Môn học';
        const lesTitle = c.lessons?.title || '';
        const authorName = c.profiles?.display_name || 'Thành viên';
        const isHidden = c.state === 'hidden';

        listHost.appendChild(
          h(
            'div',
            { className: 'kv-compact-row', style: { gap: '10px', flexWrap: 'wrap' } },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 240px' } },
              buildAvatarBtn(c.author_id, authorName, c.profiles?.avatar_path),
              h(
                'div',
                { style: { minWidth: 0, flex: 1 } },
                h('div', { className: 'kv-compact-title' }, pub?.title || 'Chưa đặt tiêu đề'),
                h(
                  'div',
                  { className: 'kv-app-meta', style: { margin: 0 } },
                  [
                    KIND_VI[c.kind] || c.kind,
                    subName,
                    lesTitle,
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
                            title: pub.title || 'Bộ đề lớp',
                            subjectName: subName,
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
                              subjectName: subName,
                              lessonTitle: lesTitle,
                              kind: c.kind,
                              onModerated: () => renderClassContribsTab(),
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
                      renderClassContribsTab();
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
                      title: 'Xóa bài đăng trong lớp?',
                      message: `Xóa "${pub?.title || 'bài viết này'}" khỏi lớp ${activeClass.name}?`,
                      confirmText: 'Xóa',
                      danger: true,
                      onConfirm: async () => {
                        const { error: dErr } = await sb.rpc('delete_contribution', { p_contribution: c.id });
                        if (dErr) {
                          showToast(translateError(dErr));
                          return false;
                        }
                        showToast('Đã xóa bài đăng.');
                        renderClassContribsTab();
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
      title: `Bài đăng lớp · Lớp ${activeClass.name}`,
      searchPlaceholder: 'Tìm bài đóng góp trong lớp theo tiêu đề, môn hoặc tác giả...',
      debounceMs: 120,
      onSearch: (q) => {
        queryText = q || '';
        drawList();
      },
    });

    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải bài đóng góp trong lớp...'));

    const [subjects, contribRes] = await Promise.all([
      fetchClassSubjects(activeClass),
      sb
        .from('contributions')
        .select(
          'id, author_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
        )
        .eq('class_id', activeClass.class_id)
        .neq('state', 'deleted')
        .order('created_at', { ascending: false })
        .range(0, 79),
    ]);

    if (contribRes.error) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(contribRes.error)));
      return;
    }

    subMap = new Map(subjects.map((s) => [s.id, s.name]));
    const raw = contribRes.data || [];
    rows = activeClass.isHomeroom
      ? raw
      : raw.filter((c) => activeClass.subjectIdList.includes(c.lessons?.subject_id));

    await swapLoadingToContent(bodyHost, () => {
      bodyHost.appendChild(listHost);
      drawList();
    });
  }

  // ---------- 4. DANH SÁCH HỌC SINH (ROSTER) ----------
  async function renderRosterTab() {
    let rosterQuery = '';
    let allStudents = [];
    const rosterHost = h('div', { className: 'kv-app-stack' });
    const hasTopCards = Boolean(activeClass.canManageRoster && !activeClass.is_archived);

    function drawStudents() {
      clearEl(rosterHost);
      const q = rosterQuery.trim().toLowerCase();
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
          q ? `Kết quả lọc: ${filtered.length}/${allStudents.length} học sinh` : `Sĩ số: ${allStudents.length} học sinh`
        )
      );
      filtered.forEach((st, i) => {
        const sid = st.student_id || st.user_id || st.id;
        const sName = st.display_name || sid;
        listCard.appendChild(
          h(
            'div',
            { className: 'kv-compact-row' },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 } },
              buildAvatarBtn(sid, sName, st.avatar_path),
              h('span', { className: 'kv-compact-title' }, `${i + 1}. ${sName}`)
            ),
            h(
              'div',
              { className: 'kv-pill-row' },
              st.added_at ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(st.added_at)) : null,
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
                            renderRosterTab();
                            return true;
                          },
                        });
                      },
                    },
                    'Xóa'
                  )
                : null
            )
          )
        );
      });
      rosterHost.appendChild(listCard);
    }

    ws.setTopBar({
      title: `Danh sách học sinh · Lớp ${activeClass.name}`,
      searchPlaceholder: 'Tìm học sinh trong lớp theo tên...',
      debounceMs: 120,
      onSearch: (q) => {
        rosterQuery = q || '';
        drawStudents();
      },
    });

    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách học sinh...'));

    const [rosterRes, clsInviteRes, clsReqRpcRes] = await Promise.all([
      sb.rpc('class_roster', { p_class: activeClass.class_id }),
      hasTopCards
        ? sb.from('class_invites').select('class_id, code').eq('class_id', activeClass.class_id).maybeSingle()
        : Promise.resolve({ data: null }),
      hasTopCards
        ? sb.rpc('class_pending_requests', { p_class: activeClass.class_id })
        : Promise.resolve({ data: [] }),
    ]);

    if (rosterRes.error) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(rosterRes.error)));
      return;
    }

    let pendingReqs = [];
    if (hasTopCards) {
      if (!clsReqRpcRes.error && Array.isArray(clsReqRpcRes.data)) {
        pendingReqs = clsReqRpcRes.data.map((rq) => ({
          id: rq.request_id || rq.id,
          user_id: rq.user_id,
          display_name: rq.display_name || rq.user_id,
          created_at: rq.created_at,
        }));
      } else if (clsReqRpcRes.error && isMissingSchemaError(clsReqRpcRes.error)) {
        const fbReq = await sb
          .from('class_join_requests')
          .select('id, user_id, status, created_at, profiles!class_join_requests_user_id_fkey(display_name)')
          .eq('class_id', activeClass.class_id)
          .eq('status', 'pending')
          .order('created_at', { ascending: true });
        if (!fbReq.error && Array.isArray(fbReq.data)) {
          pendingReqs = fbReq.data.map((rq) => ({
            id: rq.id,
            user_id: rq.user_id,
            display_name: rq.profiles?.display_name || rq.user_id,
            created_at: rq.created_at,
          }));
        }
      }
    }

    allStudents = Array.isArray(rosterRes.data) ? rosterRes.data : [];

    await swapLoadingToContent(bodyHost, () => {
      if (hasTopCards) {
        if (!clsInviteRes.error) {
          const clsCode = clsInviteRes.data?.code || null;
          bodyHost.appendChild(
            h(
              'div',
              { className: 'kv-app-card kv-app-stack' },
              h('h3', { className: 'kv-app-card-title' }, 'Mã mời tham gia lớp'),
              h(
                'div',
                { className: 'kv-inline-form', style: { justifyContent: 'space-between' } },
                h('span', { className: 'kv-chip', style: { fontSize: '14px', letterSpacing: '0.1em' } }, clsCode || 'Đang tắt'),
                h(
                  'div',
                  { className: 'kv-pill-row' },
                  clsCode
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'kv-app-btn is-ghost is-sm',
                          onClick: () => navigator.clipboard?.writeText(clsCode).then(() => showToast('Đã sao chép mã mời lớp!')),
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
                        const { error: iErr } = await sb.rpc('class_set_invite', {
                          p_class: activeClass.class_id,
                          p_enabled: true,
                        });
                        if (iErr) showToast(translateError(iErr, 'Tính năng mã mời lớp hiện chưa sẵn sàng trên máy chủ.'));
                        else {
                          showToast(clsCode ? 'Đã đổi mã mời lớp.' : 'Đã bật mã mời lớp.');
                          renderRosterTab();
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
                            const { error: iErr } = await sb.rpc('class_set_invite', {
                              p_class: activeClass.class_id,
                              p_enabled: false,
                            });
                            if (iErr) showToast(translateError(iErr));
                            else {
                              showToast('Đã tắt mã mời lớp.');
                              renderRosterTab();
                            }
                          },
                        },
                        'Tắt mã'
                      )
                    : null
                )
              )
            )
          );
        }

        if (pendingReqs.length > 0) {
          const reqBox = h(
            'div',
            { className: 'kv-app-card kv-app-stack' },
            h('h3', { className: 'kv-app-card-title' }, `Yêu cầu xin vào lớp (${pendingReqs.length})`)
          );
          pendingReqs.forEach((rq) => {
            reqBox.appendChild(
              h(
                'div',
                { className: 'kv-compact-row' },
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 } },
                  buildAvatarBtn(rq.user_id, rq.display_name, null),
                  h('span', { className: 'kv-compact-title' }, `${rq.display_name} · ${formatDateTime(rq.created_at)}`)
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
                        const { error: hErr } = await sb.rpc('class_handle_join_request', {
                          p_request: rq.id,
                          p_approve: true,
                        });
                        if (hErr) showToast(translateError(hErr));
                        else {
                          showToast('Đã duyệt học sinh vào lớp.');
                          renderRosterTab();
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
                        const { error: hErr } = await sb.rpc('class_handle_join_request', {
                          p_request: rq.id,
                          p_approve: false,
                        });
                        if (hErr) showToast(translateError(hErr));
                        else {
                          showToast('Đã từ chối yêu cầu.');
                          renderRosterTab();
                        }
                      },
                    },
                    'Từ chối'
                  )
                )
              )
            );
          });
          bodyHost.appendChild(reqBox);
        }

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
                renderRosterTab();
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
                showToast('Hãy nhập email học sinh trực tiếp ở ô phía trên.');
                return;
              }
            }
            if (res.error) showToast(translateError(res.error));
            else {
              showToast(`Đã thêm ${u.display_name} vào lớp ${activeClass.name}.`);
              renderRosterTab();
            }
          },
        });
        subCleanup = () => picker.destroy();

        const addDrawer = h(
          'div',
          { className: 'kv-drawer-card', hidden: true },
          h('div', { className: 'kv-inline-form' }, emailInp, addBtn),
          picker.element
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

        bodyHost.append(
          h('div', { className: 'kv-pill-row', style: { justifyContent: 'flex-end' } }, toggleAddBtn),
          addDrawer
        );
      }

      bodyHost.appendChild(rosterHost);
      drawStudents();
    });
  }

  // ---------- 5. THỐNG KÊ LỚP ----------
  async function renderStatsTab() {
    ws.setTopBar({ title: `Thống kê · Lớp ${activeClass.name}` });
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học...'));

    const allSubjects = await fetchClassSubjects(activeClass);
    const allowedSubjects = activeClass.isHomeroom
      ? allSubjects
      : allSubjects.filter((s) => activeClass.subjectIdList.includes(s.id));

    if (!activeClass.isHomeroom && !allowedSubjects.length) {
      await swapLoadingToContent(bodyHost, () => {
        bodyHost.appendChild(renderStateBox('empty', 'Bạn chưa có môn phụ trách nào để xem thống kê trong lớp này.'));
      });
      return;
    }

    let filterSubjectId = activeClass.isHomeroom ? '' : allowedSubjects[0]?.id || '';
    let anonymize = false;
    let reqSeq = 0;

    const selectOptions = activeClass.isHomeroom
      ? [{ value: '', label: 'Tất cả các môn' }, ...allowedSubjects.map((s) => ({ value: s.id, label: s.name, swatch: resolveSubjectSwatch(s) }))]
      : allowedSubjects.map((s) => ({ value: s.id, label: s.name, swatch: resolveSubjectSwatch(s) }));

    const subSelect = createCustomSelect({
      ariaLabel: 'Lọc theo môn học',
      style: { minWidth: '210px', maxWidth: '280px' },
      value: filterSubjectId,
      searchable: selectOptions.length >= 6,
      searchPlaceholder: 'Tìm môn học...',
      disabled: !activeClass.isHomeroom && selectOptions.length <= 1,
      options: selectOptions,
      onChange: (val) => {
        filterSubjectId = val;
        loadStats();
      },
    });
    subCleanup = () => {
      reqSeq += 1;
      subSelect.destroy();
    };

    const anonBtn = h('button', {
      type: 'button',
      role: 'switch',
      className: 'kv-switch',
      'aria-checked': 'false',
      'aria-label': 'Ẩn tên học sinh',
      onClick: () => {
        anonymize = !anonymize;
        anonBtn.setAttribute('aria-checked', anonymize ? 'true' : 'false');
        loadStats();
      },
    });

    const statsHost = h('div', { className: 'kv-app-stack' });
    clearEl(bodyHost);
    bodyHost.append(
      h(
        'div',
        { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
        h('div', { className: 'kv-inline-form', style: { alignItems: 'center' } }, h('span', { className: 'kv-app-label' }, 'Môn học:'), subSelect.element),
        h(
          'div',
          { className: 'kv-pill-row', style: { alignItems: 'center' } },
          h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Ẩn tên học sinh'),
          anonBtn
        )
      ),
      statsHost
    );

    async function loadStats() {
      const mySeq = ++reqSeq;
      clearEl(statsHost);
      statsHost.appendChild(renderStateBox('loading', 'Đang tổng hợp dữ liệu lớp...'));
      try {
        const { data, error } = await sb.rpc('class_stats', {
          p_class: activeClass.class_id,
          p_subject: filterSubjectId || null,
          p_anonymize: anonymize,
        });
        if (mySeq !== reqSeq) return;
        if (error) throw error;

        const summary = data?.summary || {};
        const members = Array.isArray(data?.members) ? data.members : [];
        const hardest = Array.isArray(data?.hardest_questions) ? data.hardest_questions : [];
        const activeMembersCount = members.filter((m) => Boolean(m.last_active)).length;

        await swapLoadingToContent(statsHost, () => {
          statsHost.appendChild(
            h(
              'div',
              { className: 'kv-stat-grid' },
              h(
                'div',
                { className: 'kv-stat-box' },
                h('span', { className: 'kv-stat-val' }, String(summary.members ?? members.length ?? 0)),
                h('span', { className: 'kv-stat-lbl' }, 'Thành viên lớp')
              ),
              h(
                'div',
                { className: 'kv-stat-box' },
                h('span', { className: 'kv-stat-val' }, String(activeMembersCount)),
                h('span', { className: 'kv-stat-lbl' }, 'Đã tham gia tự luyện')
              )
            )
          );

          const table = h(
            'table',
            { className: 'kv-table' },
            h(
              'thead',
              null,
              h('tr', null, h('th', null, 'Thành viên'), h('th', null, 'Hoạt động gần nhất'))
            ),
            h(
              'tbody',
              null,
              members.map((m) =>
                h(
                  'tr',
                  null,
                  h('td', null, m.name || 'Học sinh'),
                  h('td', null, m.last_active ? formatDateTime(m.last_active) : 'Chưa có hoạt động')
                )
              )
            )
          );

          statsHost.appendChild(
            h(
              'div',
              { className: 'kv-app-stack' },
              h('h4', { className: 'kv-app-card-title' }, 'Hoạt động thành viên'),
              members.length
                ? h('div', { className: 'kv-table-wrap' }, table)
                : renderStateBox('empty', 'Chưa có học sinh nào trong lớp.', { inline: true })
            )
          );

          const hardWrap = h(
            'div',
            { className: 'kv-app-stack' },
            h('h4', { className: 'kv-app-card-title' }, 'Câu hỏi hay nhầm lẫn')
          );
          if (!hardest.length) {
            hardWrap.appendChild(
              h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa có dữ liệu câu hỏi cần lưu ý.')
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

    loadStats();
  }

  function renderTabBody() {
    cleanupSub();
    if (activeTab === 'posts') return renderPostsTab();
    if (activeTab === 'subjects') return renderClassSubjectsTab();
    if (activeTab === 'class_contribs') return renderClassContribsTab();
    if (activeTab === 'queue') {
      let queueCtrl = null;
      ws.setTopBar({
        title: `Duyệt bài · Lớp ${activeClass.name}`,
        searchPlaceholder: 'Tìm bài chờ duyệt trong lớp theo tiêu đề, môn hoặc tác giả...',
        debounceMs: 120,
        onSearch: (q) => queueCtrl?.setSearchQuery?.(q),
      });
      subCleanup = renderReviewQueuePanel(bodyHost, {
        me,
        lockedMode: 'class',
        fixedClassId: activeClass.class_id,
        onController: (ctrl) => {
          queueCtrl = ctrl;
        },
      });
      return;
    }
    if (activeTab === 'roster') return renderRosterTab();
    if (activeTab === 'stats') return renderStatsTab();
    if (activeTab === 'reports') {
      ws.setTopBar({ title: `Báo lỗi · Lớp ${activeClass.name}` });
      subCleanup = renderReportsPanel(bodyHost, { schoolId: null, classId: activeClass.class_id });
    }
  }

  (async () => {
    const has05b = await probeSchema05b(sb);
    if (!has05b) {
      ws.setTopBar({ title: 'Lớp của tôi' });
      bodyHost.appendChild(renderStateBox('empty', 'Tính năng quản lý lớp học hiện chưa mở trên máy chủ.'));
      return;
    }
    renderClassMeta();
    fetchClassSubjects(activeClass).catch(() => {});
    renderTabBody();
  })();

  return () => {
    cleanupSub();
    classSelector.destroy();
    ws.destroy();
  };
}

export function initClassroomFeature() {
  registerManageTab('classes', (host, ctx) => renderClassesPanel(host, { me: ctx.me, goBack: ctx.goBack }));
  window.KV_CLASSROOM = {
    openCreateClassPost: (opts) => openClassPostModal(opts),
  };
}
