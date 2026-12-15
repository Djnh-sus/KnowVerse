// src/features/editor/my-post-manage-shell.js — Màn hình quản lý toàn màn (bố cục 2 cột .kv-mws) cho 1 bài đăng cá nhân.
import { createManageWorkspace } from '../../ui/manage-shell.js';
import { getActiveShellPageId, openShellPage, pushShellSubView, popShellSubView, closeShellPage } from '../../ui/shell/full-page.js';
import { h, clearEl } from '../../ui/dom.js';
import { renderMyPostShareTab } from './my-post-share-tab.js';
import { renderMyPostAttemptsTab } from './my-post-attempts-tab.js';
import { renderMyPostReviewsTab } from './my-post-reviews-tab.js';
import { renderMyPostEditTab, renderMyPostDeleteTab } from './my-post-actions-tab.js';

function buildTabsForPostStatus(item) {
  const status = item.status || 'draft';

  // Bài bị từ chối: chỉ hiện đúng 2 mục Chỉnh sửa và Xóa
  if (status === 'rejected') {
    return [
      { key: 'edit', label: 'Chỉnh sửa' },
      { key: 'delete', label: 'Xóa bài' },
    ];
  }

  if (status === 'draft') {
    return [
      { key: 'edit', label: 'Tiếp tục soạn' },
      { key: 'share', label: 'Hiển thị' },
      { key: 'delete', label: 'Xóa bài' },
    ];
  }

  if (status === 'pending') {
    return [
      { key: 'edit', label: 'Rút bài' },
      { key: 'share', label: 'Hiển thị' },
      { key: 'delete', label: 'Xóa bài' },
    ];
  }

  return [
    { key: 'share', label: 'Hiển thị' },
    { key: 'attempts', label: item.kind === 'quiz' ? 'Lượt làm bài' : 'Lượt xem' },
    { key: 'reviews', label: 'Đánh giá' },
    { key: 'edit', label: 'Chỉnh sửa' },
    { key: 'delete', label: 'Xóa bài' },
  ];
}

function buildPostSidebarMeta(item) {
  const metaChips = [
    h('span', { className: `kv-review-pill ${item.statusClass || ''}` }, item.statusLabel || 'Bài viết'),
    item.kindLabel ? h('span', { className: 'kv-chip' }, item.kindLabel) : null,
    item.subjectName ? h('span', { className: 'kv-chip' }, item.subjectName) : null,
  ].filter(Boolean);

  return h('div', { className: 'kv-pill-row', style: { gap: '6px' } }, metaChips);
}

function mountMyPostWorkspace(host, { sb, item, goBack, onChanged, onDeleted }) {
  clearEl(host);
  const wrap = h('div', { className: 'kv-shell-manage-wrap is-subview' });
  wrap.dataset.canGoBack = '1';
  host.appendChild(wrap);

  const tabs = buildTabsForPostStatus(item);
  let activeTab = tabs[0]?.key || 'edit';
  let subCleanup = null;
  let cachedInsightsPromise = null;

  const loadInsights = () => {
    if (!cachedInsightsPromise) {
      cachedInsightsPromise = sb
        .rpc('my_contribution_insights', { p_contribution: item.id })
        .then(({ data, error }) => {
          if (error) {
            cachedInsightsPromise = null;
            throw error;
          }
          return data || {};
        });
    }
    return cachedInsightsPromise;
  };

  const cleanupSub = () => {
    if (!subCleanup) return;
    try {
      subCleanup();
    } catch {
      // Bỏ qua
    }
    subCleanup = null;
  };

  const postHeaderTitle = item.title || 'Bài viết';
  const ws = createManageWorkspace(wrap, {
    title: 'Quản lý bài viết',
    mobileTitle: postHeaderTitle,
    tabs,
    activeTab,
    onTabChange: (key) => {
      activeTab = key;
      renderActiveTab();
    },
    onClose: goBack,
  });

  const syncPostMetaAndTabs = () => {
    clearEl(ws.sidebarExtra);
    ws.sidebarExtra.appendChild(buildPostSidebarMeta(item));
    ws.setTopBar({ title: item.title || 'Bài viết' });
    const nextTabs = buildTabsForPostStatus(item);
    activeTab = ws.setTabs(nextTabs, activeTab) || nextTabs[0]?.key || 'edit';
  };

  const handleChanged = () => {
    cachedInsightsPromise = null;
    syncPostMetaAndTabs();
    onChanged?.();
  };

  ws.sidebarExtra.appendChild(buildPostSidebarMeta(item));
  ws.setSidebarExtraVisible(true);
  ws.setTopBar({ title: postHeaderTitle });

  const renderActiveTab = () => {
    cleanupSub();
    const shared = {
      sb,
      item,
      bodyHost: ws.bodyHost,
      ws,
      loadInsights,
      setSubCleanup: (fn) => {
        subCleanup = fn;
      },
      onChanged: handleChanged,
      onDeleted,
      goBack,
    };

    if (activeTab === 'share') return renderMyPostShareTab(shared);
    if (activeTab === 'attempts') return renderMyPostAttemptsTab(shared);
    if (activeTab === 'reviews') return renderMyPostReviewsTab(shared);
    if (activeTab === 'delete') return renderMyPostDeleteTab(shared);
    return renderMyPostEditTab(shared);
  };

  renderActiveTab();

  return () => {
    cleanupSub();
    ws.destroy();
  };
}

/**
 * Mở màn hình quản lý toàn màn cho 1 bài đăng cá nhân (ẩn danh sách cha -> mở giao diện quản lý 2 cột).
 * @param {{ item: object, onChanged?: Function, onDeleted?: Function, parentModal?: object }} opts
 */
export function openMyPostManageView({ item, onChanged = null, onDeleted = null, parentModal = null } = {}) {
  const sb = window.KV_SB;
  if (!sb || !item?.id) return;

  if (getActiveShellPageId()) {
    pushShellSubView({
      title: 'Quản lý bài viết',
      hideHeader: true,
      backLabel: 'Quay về',
      loadLabel: 'Đang mở quản lý bài viết...',
      render(subCtx) {
        const cleanup = mountMyPostWorkspace(subCtx.host, {
          sb,
          item,
          goBack: () => popShellSubView(),
          onChanged,
          onDeleted,
        });
        subCtx.onCleanup(cleanup);
      },
    });
    return;
  }

  parentModal?.close?.(true);
  openShellPage({
    id: 'my-post-manage',
    dockKey: 'profile',
    title: 'Quản lý bài viết',
    showTitle: false,
    loadLabel: 'Đang mở quản lý bài viết...',
    render(pageCtx) {
      const cleanup = mountMyPostWorkspace(pageCtx.host, {
        sb,
        item,
        goBack: () => closeShellPage(),
        onChanged,
        onDeleted,
      });
      pageCtx.onCleanup(cleanup);
    },
  });
}
