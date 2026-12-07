// src/features/school/school-panel.js — Điều phối màn Quản lý trường.
import { probeSchema05b } from '../../app/capabilities.js';
import { renderReviewQueuePanel } from '../review/review-queue.js';
import { renderReportsPanel } from '../admin/reports-panel.js';
import { registerManageTab, createManageWorkspace } from '../../ui/manage-shell.js';
import { createCustomSelect } from '../../ui/select.js';
import { clearEl, renderStateBox } from '../../ui/dom.js';
import { renderSchoolMembersTab } from './school-members-tab.js';
import { renderSchoolClassesTab } from './school-classes-tab.js';
import { renderSchoolSubjectsTab } from './school-subjects-tab.js';
import { renderSchoolPostsTab, renderSchoolStatsTab } from './school-posts-stats-tab.js';

const ALL_SCHOOL_TABS = [
  { key: 'members', label: 'Thành viên', managerOnly: true },
  { key: 'classes', label: 'Lớp học', managerOnly: true },
  { key: 'subjects', label: 'Môn học', managerOnly: true },
  { key: 'posts', label: 'Bài đã đăng', managerOnly: false },
  { key: 'queue', label: 'Duyệt bài', managerOnly: false },
  { key: 'stats', label: 'Thống kê môn', managerOnly: false },
  { key: 'reports', label: 'Báo lỗi', managerOnly: false },
];

async function fetchSchoolTeachers(sb, schoolId) {
  const { data } = await sb
    .from('profiles')
    .select('id, display_name, is_teacher')
    .eq('school_id', schoolId)
    .eq('is_teacher', true)
    .order('display_name');
  return data || [];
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

  const isFullManagerFor = (schoolId) => Boolean(schoolId && me.managedSchoolIds?.includes(schoolId));
  const getVisibleTabs = () => {
    const full = isFullManagerFor(activeSchoolId);
    return ALL_SCHOOL_TABS.filter((t) => full || !t.managerOnly);
  };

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

  const renderSubtabs = () => {
    activeTab = ws.setTabs(getVisibleTabs(), activeTab) || 'queue';
    ws.setTitle(isFullManagerFor(activeSchoolId) ? 'Quản lý trường' : 'Quản lý môn trường');
  };

  function renderTabBody() {
    cleanupSub();
    if (!activeSchoolId) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('empty', 'Chưa có trường học nào để quản lý.'));
      return;
    }

    const fullMgr = isFullManagerFor(activeSchoolId);
    const activeSchoolObj = schools.find((s) => s.id === activeSchoolId) || null;
    const shared = {
      sb,
      me,
      activeSchoolId,
      bodyHost,
      ws,
      fullMgr,
      schoolTeacherEntries,
      fetchSchoolTeachers: (sid) => fetchSchoolTeachers(sb, sid),
      setSubCleanup,
    };

    if (activeTab === 'members' && fullMgr) return renderSchoolMembersTab(shared);
    if (activeTab === 'classes' && fullMgr) return renderSchoolClassesTab(shared);
    if (activeTab === 'subjects' && fullMgr) return renderSchoolSubjectsTab(shared);
    if (activeTab === 'posts') return renderSchoolPostsTab(shared);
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
    if (activeTab === 'stats') return renderSchoolStatsTab(shared);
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
