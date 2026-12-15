// src/features/editor/my-posts.js — Danh sách "Bài của tôi" gọn sạch với 1 nút "Quản lý" thống nhất mở màn quản lý toàn màn hình.
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { openCreateContributionModal, openRevisionEditor, renderQuotaStrip } from './editor-modal.js';
import { openMyPostManageView } from './my-post-manage-shell.js';
import { createFlexHeadRow, createGroupedMetaLines } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';

const VIS_LABELS = {
  scope: 'Công khai',
  unlisted: 'Không công khai',
  private: 'Riêng tư',
};

const STATUS_META = {
  draft: { label: 'Nháp', cls: '' },
  pending: { label: 'Chờ duyệt', cls: 'is-warn' },
  approved: { label: 'Đã duyệt', cls: 'is-ok' },
  rejected: { label: 'Bị từ chối', cls: 'is-bad' },
  superseded: { label: 'Đã thay mới', cls: '' },
};

const KIND_LABELS = {
  knowledge: 'Kiến thức',
  quiz: 'Bộ đề',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

const FILTER_TABS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'draft', label: 'Nháp' },
  { key: 'pending', label: 'Chờ duyệt' },
  { key: 'approved', label: 'Đã duyệt' },
  { key: 'rejected', label: 'Bị từ chối' },
];

async function queryMyContributions() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id) return [];

  let res = await sb
    .from('contributions')
    .select(
      'id, subject_id, lesson_id, kind, scope, state, visibility, access_code, is_class_assignment, published_revision_id, created_at, subjects!contributions_subject_id_fkey(name, grade_id), lessons(title, subjects(name, grade_id)), revisions!revisions_contribution_id_fkey(id, rev_no, status, title, review_note, submitted_at, reviewed_at, has_errors)'
    )
    .eq('author_id', me.id)
    .neq('state', 'deleted')
    .eq('is_class_assignment', false)
    .order('created_at', { ascending: false })
    .range(0, 99);

  if (res.error) {
    res = await sb
      .from('contributions')
      .select(
        'id, lesson_id, kind, state, published_revision_id, created_at, lessons(title, subjects(name, grade_id)), revisions!revisions_contribution_id_fkey(id, rev_no, status, title, review_note, submitted_at, reviewed_at, has_errors)'
      )
      .eq('author_id', me.id)
      .neq('state', 'deleted')
      .order('created_at', { ascending: false })
      .range(0, 99);
  }

  const { data, error } = res;
  if (error) throw error;
  return (data || []).filter((r) => !r?.is_class_assignment).map((row) => {
    const revs = Array.isArray(row.revisions)
      ? [...row.revisions].sort((a, b) => Number(b.rev_no || 0) - Number(a.rev_no || 0))
      : [];
    const latest = revs[0] || null;
    const status = latest?.status || (row.published_revision_id ? 'approved' : 'draft');
    const stMeta = STATUS_META[status] || { label: status, cls: '' };
    return {
      ...row,
      scope: row.scope || 'public',
      visibility: row.visibility || 'scope',
      access_code: row.access_code || null,
      revs,
      latest,
      title: latest?.title || 'Chưa đặt tiêu đề',
      status,
      statusLabel: row.state === 'hidden' ? 'Đang bị ẩn' : stMeta.label,
      statusClass: row.state === 'hidden' ? 'is-bad' : stMeta.cls,
      kindLabel: KIND_LABELS[row.kind] || row.kind,
      lessonTitle: row.lessons?.title || 'Chung của môn',
      subjectName: row.subjects?.name || row.lessons?.subjects?.name || '',
    };
  });
}

function buildMyPostCard(item, { focusContributionId, modal, onReload }) {
  const rev = item.latest;
  const showCode = (item.visibility === 'scope' || item.visibility === 'unlisted') && item.access_code;

  const metaNode = createGroupedMetaLines([
    [item.kindLabel, item.subjectName, item.lessonTitle],
    [
      VIS_LABELS[item.visibility] || '',
      showCode ? `Mã: ${item.access_code}` : '',
      rev ? `Bản v${rev.rev_no}` : '',
      formatDateTime(item.created_at),
    ],
  ]);

  const manageBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () =>
        openMyPostManageView({
          item,
          parentModal: modal,
          onChanged: onReload,
          onDeleted: onReload,
        }),
    },
    'Quản lý'
  );

  const cardHead = createFlexHeadRow({
    alignTop: true,
    multiAction: false,
    main: [
      h('h3', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, item.title),
      metaNode,
    ],
    right: [
      h('span', { className: `kv-review-pill ${item.statusClass}` }, item.statusLabel),
      manageBtn,
    ],
  });

  return h(
    'div',
    {
      className: 'kv-app-card kv-app-stack',
      style: focusContributionId === item.id ? { borderColor: 'rgba(255,255,255,0.55)' } : null,
    },
    cardHead,
    rev?.status === 'rejected' && rev.review_note
      ? h('div', { className: 'kv-banner-err' }, `Lý do từ chối: ${rev.review_note}`)
      : null
  );
}

export async function fetchBriefList() {
  try {
    return await queryMyContributions();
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
  let lenisCtrl = null;
  clearEl(body);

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
      onClick: () => openCreateContributionModal({ onSubmitted: () => loadList() }),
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

  modal?.onCleanup?.(() => lenisCtrl?.destroy?.());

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
    clearEl(listHost);

    const filtered = activeFilter === 'all' ? allItems : allItems.filter((it) => it.status === activeFilter);
    if (!filtered.length) {
      listHost.appendChild(
        renderStateBox(
          'empty',
          activeFilter === 'all' ? 'Bạn chưa có bài viết nào.' : 'Không có bài nào ở trạng thái này.',
          activeFilter === 'all' ? { label: '+ Tạo bài mới', onClick: () => createBtn.click() } : null
        )
      );
      return;
    }

    filtered.forEach((item) => {
      listHost.appendChild(
        buildMyPostCard(item, {
          focusContributionId,
          modal,
          onReload: loadList,
        })
      );
    });

    if (!embedded && scrollWrap) {
      lenisCtrl = attachScopedLenis(scrollWrap, listHost);
    }
  };

  async function loadList() {
    renderQuotaStrip(quotaBar);
    clearEl(listHost);
    listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài của tôi...'));
    try {
      allItems = await queryMyContributions();
      await swapLoadingToContent(listHost, () => {
        renderRows();
      });
    } catch (err) {
      clearEl(listHost);
      listHost.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  renderFilterButtons();
  return loadList();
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
