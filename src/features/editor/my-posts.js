// src/features/editor/my-posts.js — Danh sách "Bài của tôi" với phân trang "Tải thêm" server-side, AsyncTabController và thẻ bài dùng chung.
import { getMe } from '../../app/session.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { openCreateContributionModal, openRevisionEditor, renderQuotaStrip } from './editor-modal.js';
import { openMyPostManageView } from './my-post-manage-shell.js';
import { buildMyContributionCard, createLoadMoreRow } from '../shared/contribution-row.js';
import { getKindLabel, getRevisionStatusMeta } from '../shared/labels.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const PAGE_SIZE = 30;

const FILTER_TABS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'draft', label: 'Nháp' },
  { key: 'pending', label: 'Chờ duyệt' },
  { key: 'approved', label: 'Đã duyệt' },
  { key: 'rejected', label: 'Bị từ chối' },
];

function mapContributionRow(row) {
  const revs = Array.isArray(row.revisions)
    ? [...row.revisions].sort((a, b) => Number(b.rev_no || 0) - Number(a.rev_no || 0))
    : [];
  const latest = revs[0] || null;
  const status = latest?.status || (row.published_revision_id ? 'approved' : 'draft');
  const stMeta = getRevisionStatusMeta(status, row.state);
  return {
    ...row,
    scope: row.scope || 'public',
    visibility: row.visibility || 'scope',
    access_code: row.access_code || null,
    revs,
    latest,
    title: latest?.title || 'Chưa đặt tiêu đề',
    status,
    statusLabel: stMeta.label,
    statusClass: stMeta.cls,
    kindLabel: getKindLabel(row.kind),
    lessonTitle: row.lessons?.title || 'Chung của môn',
    subjectName: row.subjects?.name || row.lessons?.subjects?.name || '',
  };
}

async function queryMyContributionsPage({ offset = 0, limit = PAGE_SIZE } = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id) {
    return { items: [], hasMore: false, nextOffset: 0 };
  }

  const from = Math.max(0, Number(offset) || 0);
  const to = from + limit; // Lấy thêm 1 dòng để xác định còn trang tiếp theo

  let res = await sb
    .from('contributions')
    .select(
      'id, subject_id, lesson_id, kind, scope, state, visibility, access_code, is_class_assignment, published_revision_id, created_at, subjects!contributions_subject_id_fkey(name, grade_id), lessons(title, subjects(name, grade_id)), revisions!revisions_contribution_id_fkey(id, rev_no, status, title, review_note, submitted_at, reviewed_at, has_errors)'
    )
    .eq('author_id', me.id)
    .neq('state', 'deleted')
    .eq('is_class_assignment', false)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('contributions')
      .select(
        'id, lesson_id, kind, state, published_revision_id, created_at, lessons(title, subjects(name, grade_id)), revisions!revisions_contribution_id_fkey(id, rev_no, status, title, review_note, submitted_at, reviewed_at, has_errors)'
      )
      .eq('author_id', me.id)
      .neq('state', 'deleted')
      .order('created_at', { ascending: false })
      .range(from, to);
  }

  const { data, error } = res;
  if (error) throw error;

  const raw = Array.isArray(data) ? data : [];
  const hasMore = raw.length > limit;
  const pageRaw = hasMore ? raw.slice(0, limit) : raw;
  const items = pageRaw.filter((r) => !r?.is_class_assignment).map(mapContributionRow);

  return {
    items,
    hasMore,
    nextOffset: from + pageRaw.length,
  };
}

export async function fetchBriefList() {
  try {
    const page = await queryMyContributionsPage({ offset: 0, limit: PAGE_SIZE });
    return page.items;
  } catch {
    return [];
  }
}

/**
 * Dựng danh sách bài đăng cá nhân vào khung đích (trong Trang Cá nhân hoặc hộp thoại độc lập).
 * @param {HTMLElement} body
 * @param {object} modal
 * @param {string|null} [focusContributionId]
 * @param {{ embedded?: boolean }} [opts]
 */
export function renderMyPostsIntoHost(body, modal, focusContributionId = null, { embedded = false } = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me || !body) return;

  let activeFilter = 'all';
  let allItems = [];
  let serverOffset = 0;
  let hasMore = false;
  let loadingMore = false;
  let activeToken = 0;
  let lenisCtrl = null;
  let controller = null;
  clearEl(body);

  const reload = () => controller?.reload();

  const quotaBar = h('div', { className: 'kv-quota-bar', hidden: true });
  const subtabs = h('div', { className: 'kv-subtabs' });
  const openByCodeBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => window.KV_CONTENT?.openByCodeDialog?.(),
    },
    'Mở bằng mã'
  );
  const createBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => openCreateContributionModal({ onSubmitted: reload }),
    },
    '+ Tạo bài mới'
  );

  const toolbar = h(
    'div',
    { className: 'kv-lesson-toolbar' },
    subtabs,
    h('div', { className: 'kv-pill-row' }, openByCodeBtn, createBtn)
  );

  const stage = h('div', { className: embedded ? 'kv-app-stack' : 'kv-manage-stage' });
  const scrollWrap = embedded ? null : h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
  const listHost = h('div', { className: embedded ? 'kv-app-stack' : 'kv-manage-detail-host' });

  if (embedded) {
    stage.appendChild(listHost);
  } else {
    scrollWrap.appendChild(listHost);
    stage.appendChild(scrollWrap);
  }
  body.append(quotaBar, toolbar, stage);

  const loadMoreRow = createLoadMoreRow({
    buttonLabel: 'Tải thêm bài viết',
    loadingLabel: 'Đang tải thêm...',
    onLoadMore: () => loadMoreItems(),
  });

  const renderFilterButtons = () => {
    clearEl(subtabs);
    FILTER_TABS.forEach((t) => {
      subtabs.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: `kv-subtab${activeFilter === t.key ? ' is-active' : ''}`,
            onClick: () => {
              activeFilter = t.key;
              renderFilterButtons();
              renderRows();
            },
          },
          t.label
        )
      );
    });
  };

  const renderRows = () => {
    lenisCtrl?.destroy?.();
    lenisCtrl = null;
    clearEl(listHost);

    const filtered = activeFilter === 'all' ? allItems : allItems.filter((it) => it.status === activeFilter);
    if (!filtered.length) {
      listHost.appendChild(
        renderStateBox(
          'empty',
          activeFilter === 'all'
            ? 'Bạn chưa có bài viết nào.'
            : hasMore
              ? 'Chưa có bài ở trạng thái này trong các trang đã tải.'
              : 'Không có bài nào ở trạng thái này.',
          activeFilter === 'all' ? { label: '+ Tạo bài mới', onClick: () => createBtn.click() } : null
        )
      );
    } else {
      filtered.forEach((item) => {
        listHost.appendChild(
          buildMyContributionCard(item, {
            focusContributionId,
            onManage: (target) =>
              openMyPostManageView({
                item: target,
                parentModal: modal,
                onChanged: reload,
                onDeleted: reload,
              }),
          })
        );
      });
    }

    loadMoreRow.update({
      hasMore,
      loading: loadingMore,
      shownCount: filtered.length,
      itemLabel: 'bài viết',
    });
    listHost.appendChild(loadMoreRow.element);

    if (!embedded && scrollWrap) {
      lenisCtrl = attachScopedLenis(scrollWrap, listHost);
    }
  };

  async function loadMoreItems() {
    if (loadingMore || !hasMore || !controller) return;
    const tokenAtStart = activeToken;
    loadingMore = true;
    loadMoreRow.update({
      hasMore,
      loading: true,
      shownCount: activeFilter === 'all' ? allItems.length : allItems.filter((it) => it.status === activeFilter).length,
      itemLabel: 'bài viết',
    });
    try {
      const page = await queryMyContributionsPage({ offset: serverOffset, limit: PAGE_SIZE });
      if (!controller.isCurrent(tokenAtStart)) return;
      serverOffset = page.nextOffset;
      hasMore = page.hasMore;
      const seen = new Set(allItems.map((it) => it.id));
      const nextItems = page.items.filter((it) => !seen.has(it.id));
      allItems = allItems.concat(nextItems);
    } catch (err) {
      if (!controller.isCurrent(tokenAtStart)) return;
      showToast(translateError(err, 'Không tải thêm được bài viết.'));
    } finally {
      loadingMore = false;
      if (controller.isCurrent(tokenAtStart)) {
        renderRows();
      }
    }
  }

  controller = createAsyncTabController({
    container: listHost,
    loadingText: 'Đang tải danh sách bài của tôi...',
    errorTitle: 'Không tải được danh sách bài viết',
    async onLoad() {
      renderQuotaStrip(quotaBar);
      return queryMyContributionsPage({ offset: 0, limit: PAGE_SIZE });
    },
    onRender(page, { token }) {
      activeToken = token;
      loadingMore = false;
      allItems = page.items;
      serverOffset = page.nextOffset;
      hasMore = page.hasMore;
      renderRows();
    },
  });

  modal?.onCleanup?.(() => {
    controller.destroy();
    lenisCtrl?.destroy?.();
  });

  renderFilterButtons();
  return controller.run();
}

export function openMyPostsModal(focusContributionId = null) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) return;

  openOverlay({
    id: 'kvMyPostsOverlay',
    title: 'Bài của tôi',
    subtitle: 'Quản lý và theo dõi bài đã tạo',
    size: 'detail',
    renderBody(body, modal) {
      renderMyPostsIntoHost(body, modal, focusContributionId, { embedded: false });
    },
  });
}

export function initEditorFeature() {
  window.KV_EDITOR = {
    openCreate: openCreateContributionModal,
    openRevisionEditor,
  };
  window.KV_MY_POSTS = {
    openModal: openMyPostsModal,
    fetchBriefList,
  };
}
