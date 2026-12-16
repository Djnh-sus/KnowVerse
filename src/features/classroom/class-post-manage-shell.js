// src/features/classroom/class-post-manage-shell.js — Màn quản lý 2 cột (.kv-mws) cho 1 bài giao lớp (Báo cáo, Mở xem, Chỉnh sửa, Xóa bài).
import { translateError } from '../../app/errors.js';
import { openClassPostDirect } from '../content/reader-view.js';
import { callWithPasswordConfirm } from '../editor/confirm-action.js';
import { openClassPostModal } from './class-post-modal.js';
import { renderClassPostReportView } from './class-post-manage-stats.js';
import { createManageWorkspace } from '../../ui/manage-shell.js';
import {
  getActiveShellPageId,
  openShellPage,
  pushShellSubView,
  popShellSubView,
  closeShellPage,
} from '../../ui/shell/full-page.js';
import { h, clearEl, formatDateTime } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const SECTION_VI = {
  'ly-thuyet': 'Lý thuyết',
  'tu-luyen': 'Luyện tập',
  'tai-len': 'Tóm tắt',
};

function isQuizClassPost(post) {
  return Boolean(post && post.section === 'tu-luyen' && post.contribution_id && post.kind !== 'notice');
}

function buildSidebarMeta(post, subjectName) {
  const isNoticeOnly = post.kind === 'notice' && !post.contribution_id;
  const secLabel = isNoticeOnly
    ? post.section === 'tu-luyen'
      ? 'Luyện tập · Dặn dò'
      : 'Dặn dò'
    : SECTION_VI[post.section] || (post.kind === 'notice' ? 'Lý thuyết' : 'Luyện tập');
  const chips = [
    subjectName ? h('span', { className: 'kv-chip' }, subjectName) : null,
    h('span', { className: 'kv-chip' }, secLabel),
    post.due_at ? h('span', { className: 'kv-chip' }, `Hạn ${formatDateTime(post.due_at)}`) : null,
    isQuizClassPost(post) && post.max_attempts
      ? h('span', { className: 'kv-chip' }, `Tối đa ${post.max_attempts} lượt`)
      : null,
  ].filter(Boolean);

  return h('div', { className: 'kv-pill-row', style: { gap: '6px' } }, ...chips);
}

function renderOpenPreviewTab(bodyHost, { post, subjectName }) {
  clearEl(bodyHost);
  const quizPost = isQuizClassPost(post);
  bodyHost.appendChild(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Xem nội dung bài giao'),
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        [
          subjectName,
          post.due_at ? `Hạn nộp: ${formatDateTime(post.due_at)}` : 'Không giới hạn thời hạn',
          quizPost ? (post.max_attempts ? `Tối đa ${post.max_attempts} lượt làm` : 'Không giới hạn lượt làm') : null,
        ]
          .filter(Boolean)
          .join(' · ')
      ),
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        'Mở trực tiếp theo giao diện học sinh để kiểm tra nội dung hiển thị.'
      ),
      h(
        'div',
        { className: 'kv-pill-row', style: { marginTop: '6px' } },
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary',
            onClick: () => openClassPostDirect(post, subjectName),
          },
          quizPost ? 'Mở đề làm thử' : 'Mở nội dung'
        )
      )
    )
  );
}

function renderEditPostTab(bodyHost, { post, activeClass, grouped, subjectName, onChanged }) {
  clearEl(bodyHost);
  bodyHost.appendChild(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Thiết lập bài giao'),
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        'Thay đổi tiêu đề, nội dung, hạn nộp, số lượt làm tối đa hoặc phân mục hiển thị của lớp.'
      ),
      h(
        'div',
        { className: 'kv-pill-row', style: { marginTop: '6px' } },
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary',
            onClick: () =>
              openClassPostModal({
                classId: activeClass.class_id,
                subjectId: post.subject_id,
                subjectName,
                lockSubject: true,
                post,
                managedClasses: grouped,
                onSaved: () => onChanged?.(),
              }),
          },
          'Mở trình chỉnh sửa'
        )
      )
    )
  );
}

function renderDeletePostTab(bodyHost, { sb, post, activeClass, onDeleted, goBack }) {
  clearEl(bodyHost);
  bodyHost.appendChild(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Xóa bài khỏi lớp'),
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        `Gỡ bài khỏi lớp ${activeClass.name}. Thao tác này không thể hoàn tác và yêu cầu xác nhận mật khẩu.`
      ),
      h(
        'div',
        { className: 'kv-pill-row', style: { marginTop: '6px' } },
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-danger',
            onClick: () => {
              openConfirmDialog({
                title: 'Xóa bài khỏi lớp?',
                message: `Gỡ "${post.title}" khỏi lớp ${activeClass.name}? Thao tác này không thể hoàn tác.`,
                confirmText: 'Xóa bài',
                danger: true,
                onConfirm: async () => {
                  const res = await callWithPasswordConfirm(() =>
                    sb.rpc('delete_class_post', { p_post: post.id })
                  );
                  if (res?.cancelled) return false;
                  if (res?.error) {
                    showToast(translateError(res.error));
                    return false;
                  }
                  showToast('Đã xóa bài khỏi lớp.');
                  onDeleted?.();
                  goBack?.();
                  return true;
                },
              });
            },
          },
          'Xóa bài'
        )
      )
    )
  );
}

function mountClassPostWorkspace(host, { sb, post, activeClass, grouped, subjectName, canModify, goBack, onChanged, onDeleted }) {
  clearEl(host);
  const wrap = h('div', { className: 'kv-shell-manage-wrap is-subview' });
  wrap.dataset.canGoBack = '1';
  host.appendChild(wrap);

  const tabs = [
    { key: 'report', label: 'Báo cáo' },
    { key: 'open', label: 'Mở xem' },
    ...(canModify
      ? [
          { key: 'edit', label: 'Chỉnh sửa' },
          { key: 'delete', label: 'Xóa bài' },
        ]
      : []),
  ];

  let activeTab = 'report';
  let subCleanup = null;

  const cleanupSub = () => {
    if (!subCleanup) return;
    try {
      subCleanup();
    } catch {
      // Bỏ qua
    }
    subCleanup = null;
  };

  const postHeaderTitle = post.title || 'Bài tập lớp';
  const ws = createManageWorkspace(wrap, {
    title: 'Quản lý bài tập',
    mobileTitle: postHeaderTitle,
    tabs,
    activeTab,
    onTabChange: (key) => {
      activeTab = key;
      renderActiveTab();
    },
    onClose: goBack,
  });

  ws.sidebarExtra.appendChild(buildSidebarMeta(post, subjectName));
  ws.setSidebarExtraVisible(true);
  ws.setTopBar({ title: postHeaderTitle });

  const renderActiveTab = () => {
    cleanupSub();
    if (activeTab === 'report') {
      subCleanup = renderClassPostReportView({
        sb,
        postId: post.id,
        postTitle: post.title,
        host: ws.bodyHost,
      });
      return;
    }
    if (activeTab === 'open') {
      renderOpenPreviewTab(ws.bodyHost, { post, subjectName });
      return;
    }
    if (activeTab === 'edit') {
      renderEditPostTab(ws.bodyHost, { post, activeClass, grouped, subjectName, onChanged });
      return;
    }
    renderDeletePostTab(ws.bodyHost, { sb, post, activeClass, onDeleted, goBack });
  };

  renderActiveTab();

  return () => {
    cleanupSub();
    ws.destroy();
  };
}

/**
 * Mở màn hình toàn màn quản lý 1 bài giao lớp (thống nhất 1 nút Quản lý thay vì Mở xem / Sửa / Xóa).
 */
export function openClassPostManageView({
  post,
  activeClass,
  grouped = [],
  subjectName = '',
  canModify = false,
  onChanged = null,
  onDeleted = null,
} = {}) {
  const sb = window.KV_SB;
  if (!sb || !post?.id) return;

  if (getActiveShellPageId()) {
    pushShellSubView({
      title: 'Quản lý bài tập',
      hideHeader: true,
      backLabel: 'Quay về',
      loadLabel: 'Đang mở quản lý bài tập...',
      render(subCtx) {
        const cleanup = mountClassPostWorkspace(subCtx.host, {
          sb,
          post,
          activeClass,
          grouped,
          subjectName,
          canModify,
          goBack: () => popShellSubView(),
          onChanged,
          onDeleted,
        });
        subCtx.onCleanup(cleanup);
      },
    });
    return;
  }

  openShellPage({
    id: 'class-post-manage',
    dockKey: 'manage',
    title: 'Quản lý bài tập',
    showTitle: false,
    loadLabel: 'Đang mở quản lý bài tập...',
    render(pageCtx) {
      const cleanup = mountClassPostWorkspace(pageCtx.host, {
        sb,
        post,
        activeClass,
        grouped,
        subjectName,
        canModify,
        goBack: () => closeShellPage(),
        onChanged,
        onDeleted,
      });
      pageCtx.onCleanup(cleanup);
    },
  });
}
