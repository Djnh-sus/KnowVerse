// src/features/classroom/classes-panel.js — Điều phối màn "Lớp của tôi" (Cấp 4 & Cấp 5).
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { renderReviewQueuePanel } from '../review/review-queue.js';
import { renderReportsPanel } from '../admin/reports-panel.js';
import { openClassPostModal } from './class-post-modal.js';
import { registerManageTab, createManageWorkspace } from '../../ui/manage-shell.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { renderClassPostsTab, renderClassContribsTab } from './class-posts-tab.js';
import { renderClassSubjectsTab } from './class-subjects-tab.js';
import { renderClassRosterTab } from './class-roster-tab.js';
import { renderClassStatsTab } from './class-stats-tab.js';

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

function buildTabsForClass(cls) {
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

function renderClassMetaChips(metaLine, activeClass, subjectNameCache) {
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
        h(
          'span',
          { className: 'kv-role-chip', dataset: { roleKind: 'class_subject' } },
          `QL môn · Lớp ${activeClass.name}`
        )
      );
    }
  }
  if (activeClass.homeroom_name && !activeClass.isHomeroom) {
    metaLine.appendChild(h('span', { className: 'kv-chip' }, `GVCN: ${activeClass.homeroom_name}`));
  }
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
  const subjectNameCache = new Map();

  const ws = createManageWorkspace(container, {
    title: 'Lớp của tôi',
    tabs: buildTabsForClass(activeClass),
    activeTab,
    onTabChange: (key) => {
      activeTab = key;
      renderTabBody();
    },
    onClose: goBack,
  });
  const bodyHost = ws.bodyHost;

  const metaLine = h('div', { className: 'kv-pill-row', style: { gap: '6px' } });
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
      renderClassMetaChips(metaLine, activeClass, subjectNameCache);
      activeTab = ws.setTabs(buildTabsForClass(activeClass), activeTab) || 'posts';
      renderTabBody();
    },
  });

  ws.sidebarExtra.append(classSelector.element, metaLine);
  ws.setSidebarExtraVisible(true);

  const cleanupSub = () => {
    if (!subCleanup) return;
    try {
      subCleanup();
    } catch {
      // Bỏ qua
    }
    subCleanup = null;
  };
  const setSubCleanup = (fn) => {
    subCleanup = fn;
  };

  async function fetchClassSubjects(cls) {
    const subQuery = async () => {
      let res = await sb
        .from('subjects')
        .select('id, name, full_name, slug, grade_id, school_id, is_hidden, color_light, color_dark')
        .eq('grade_id', cls.grade_id)
        .eq('school_id', cls.school_id)
        .order('sort');
      if (res.error && isMissingSchemaError(res.error)) {
        res = await sb
          .from('subjects')
          .select('id, name, slug, grade_id, school_id, is_hidden')
          .eq('grade_id', cls.grade_id)
          .eq('school_id', cls.school_id)
          .order('sort');
      }
      return res;
    };

    const [res, csRes] = await Promise.all([
      subQuery(),
      sb.from('class_subjects').select('subject_id').eq('class_id', cls.class_id),
    ]);

    let rows = (res.data || []).filter((s) => !s.is_hidden);
    if (!csRes.error && Array.isArray(csRes.data)) {
      const enabledIds = new Set(csRes.data.map((r) => r.subject_id));
      rows = rows.filter((s) => enabledIds.has(s.id));
    }
    rows.forEach((s) => subjectNameCache.set(s.id, s.full_name || s.name));
    renderClassMetaChips(metaLine, activeClass, subjectNameCache);
    return rows;
  }

  function renderTabBody() {
    cleanupSub();
    const shared = {
      sb,
      me,
      activeClass,
      grouped,
      bodyHost,
      ws,
      fetchClassSubjects,
      setSubCleanup,
    };

    if (activeTab === 'posts') return renderClassPostsTab(shared);
    if (activeTab === 'subjects') {
      return renderClassSubjectsTab({
        ...shared,
        onAssignedPost: () => {
          activeTab = ws.setTabs(buildTabsForClass(activeClass), 'posts') || 'posts';
          renderTabBody();
        },
      });
    }
    if (activeTab === 'class_contribs') return renderClassContribsTab(shared);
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
    if (activeTab === 'roster') return renderClassRosterTab(shared);
    if (activeTab === 'stats') return renderClassStatsTab(shared);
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
    renderClassMetaChips(metaLine, activeClass, subjectNameCache);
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
