// src/features/admin/admin-panel.js — Điều phối màn Quản trị hệ thống.
import { renderReviewQueuePanel } from '../review/review-queue.js';
import { registerManageTab, createManageWorkspace } from '../../ui/manage-shell.js';
import { clearEl, renderStateBox } from '../../ui/dom.js';
import { renderAdminUsersTab } from './admin-users-tab.js';
import { renderAdminSchoolsTab } from './admin-schools-tab.js';
import { renderAdminSubjectsTab } from './admin-subjects-tab.js';
import {
  renderAdminPostsTab,
  renderAdminLimitsTab,
  renderAdminFeedbackAndReportsTab,
} from './admin-posts-limits-tab.js';

const ADMIN_TABS = [
  { key: 'users', label: 'Người dùng' },
  { key: 'schools', label: 'Trường học' },
  { key: 'subjects', label: 'Môn hệ thống' },
  { key: 'posts', label: 'Bài đã đăng' },
  { key: 'queue', label: 'Duyệt bài' },
  { key: 'limits', label: 'Hạn mức' },
  { key: 'feedback', label: 'Góp ý & Báo cáo' },
];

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

  function renderTabBody() {
    cleanupSub();
    const shared = { sb, me, bodyHost, ws, setSubCleanup };
    if (activeTab === 'users') return renderAdminUsersTab(shared);
    if (activeTab === 'schools') return renderAdminSchoolsTab(shared);
    if (activeTab === 'subjects') return renderAdminSubjectsTab(shared);
    if (activeTab === 'posts') return renderAdminPostsTab(shared);
    if (activeTab === 'limits') return renderAdminLimitsTab(shared);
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
    if (activeTab === 'feedback') return renderAdminFeedbackAndReportsTab(shared);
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
