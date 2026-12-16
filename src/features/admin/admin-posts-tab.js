// src/features/admin/admin-posts-tab.js — Tab "Bài đã đăng" toàn hệ thống của Admin với lọc phạm vi & phân trang Tải thêm phía máy chủ.
import { translateError } from '../../app/errors.js';
import {
  buildModerationContributionRow,
  createLoadMoreRow,
  resolveContributionDisplay,
} from '../shared/contribution-row.js';
import { getScopeLabel, getKindLabel } from '../shared/labels.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

const POSTS_PAGE_SIZE = 40;
const CONTRIBUTION_SELECT =
  'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)';

export async function renderAdminPostsTab({ sb, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);
  let scopeFilter = 'all';
  let queryText = '';
  let cachedRows = [];
  let hasMore = false;
  let loadingMore = false;
  let subNameMap = null;
  let disposed = false;

  const listHost = h('div', { className: 'kv-app-stack' });

  async function ensureSubjectsMap() {
    if (subNameMap) return subNameMap;
    const subRes = await sb.from('subjects').select('id, name, grade_id');
    if (subRes.error) throw subRes.error;
    subNameMap = new Map((subRes.data || []).map((s) => [s.id, `${s.name} (K${s.grade_id})`]));
    return subNameMap;
  }

  async function fetchPostsPage(scope, offset) {
    let q = sb
      .from('contributions')
      .select(CONTRIBUTION_SELECT)
      .neq('state', 'deleted');
    if (scope && scope !== 'all') {
      q = q.eq('scope', scope);
    }
    const { data, error } = await q
      .order('created_at', { ascending: false })
      .range(offset, offset + POSTS_PAGE_SIZE);
    if (error) throw error;

    const raw = Array.isArray(data) ? data : [];
    const pageHasMore = raw.length > POSTS_PAGE_SIZE;
    return {
      rows: pageHasMore ? raw.slice(0, POSTS_PAGE_SIZE) : raw,
      hasMore: pageHasMore,
    };
  }

  const loadMoreCtrl = createLoadMoreRow({
    buttonLabel: 'Tải thêm bài viết',
    loadingLabel: 'Đang tải thêm...',
    onLoadMore: async () => {
      if (loadingMore || !hasMore || disposed) return;
      const reqScope = scopeFilter;
      loadingMore = true;
      loadMoreCtrl.update({ hasMore, loading: true, shownCount: cachedRows.length, itemLabel: 'bài viết' });
      try {
        const nextPage = await fetchPostsPage(reqScope, cachedRows.length);
        if (disposed || reqScope !== scopeFilter) return;
        cachedRows = [...cachedRows, ...nextPage.rows];
        hasMore = nextPage.hasMore;
        drawAdminPosts();
      } catch (err) {
        if (!disposed) showToast(translateError(err, 'Không tải thêm được danh sách bài viết.'));
      } finally {
        loadingMore = false;
        if (!disposed) {
          loadMoreCtrl.update({ hasMore, loading: false, shownCount: cachedRows.length, itemLabel: 'bài viết' });
        }
      }
    },
  });

  function populateAdminPosts() {
    const filtered = cachedRows.filter((c) => {
      if (scopeFilter !== 'all' && c.scope !== scopeFilter) return false;
      if (queryText) {
        const info = resolveContributionDisplay(c, { subNameMap });
        const hay = `${info.title} ${info.subLabel} ${info.authorName} ${c.kind || ''}`.toLowerCase();
        if (!hay.includes(queryText)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listHost.appendChild(
        renderStateBox(
          'empty',
          queryText ? 'Không tìm thấy bài đăng nào khớp từ khóa.' : 'Chưa có bài đăng nào ở phạm vi này.'
        )
      );
    } else {
      filtered.forEach((c) =>
        listHost.appendChild(
          buildModerationContributionRow(c, {
            sb,
            subNameMap,
            metaParts: (info) => [
              getScopeLabel(c.scope),
              getKindLabel(c.kind),
              info.subLabel,
              info.authorName,
              info.isHidden ? 'Đang ẩn' : 'Đang hiện',
            ],
            deleteDialogMessage: (info) => `Xóa "${info.pub?.title || 'bài viết này'}" khỏi hệ thống?`,
            deleteConfirmText: 'Xóa bài',
            onReload: () => postsLoadCtrl.run({ scope: scopeFilter }),
          })
        )
      );
    }

    loadMoreCtrl.update({
      hasMore,
      loading: loadingMore,
      shownCount: cachedRows.length,
      itemLabel: 'bài viết',
    });
  }

  function drawAdminPosts() {
    clearEl(listHost);
    populateAdminPosts();
  }

  const postsLoadCtrl = createAsyncTabController({
    container: listHost,
    loadingText: 'Đang tải danh sách bài đã đăng...',
    errorTitle: 'Không tải được danh sách bài đã đăng',
    onLoad: async ({ args }) => {
      const targetScope = args?.scope ?? scopeFilter;
      loadMoreCtrl.update({ hasMore: false, loading: false });
      const [, firstPage] = await Promise.all([
        ensureSubjectsMap(),
        fetchPostsPage(targetScope, 0),
      ]);
      return { scope: targetScope, firstPage };
    },
    onRender: ({ firstPage }) => {
      cachedRows = firstPage.rows;
      hasMore = firstPage.hasMore;
      loadingMore = false;
      drawAdminPosts();
    },
    onError: () => {
      loadMoreCtrl.update({ hasMore: false, loading: false });
      return false;
    },
  });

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
      cachedRows = [];
      hasMore = false;
      loadingMore = false;
      postsLoadCtrl.run({ scope: scopeFilter });
    },
  });

  setSubCleanup?.(() => {
    disposed = true;
    postsLoadCtrl.destroy();
    scopeTabs.destroy();
  });

  bodyHost.append(h('div', null, scopeTabs.element), listHost, loadMoreCtrl.element);
  ws.setTopBar({
    title: 'Bài đã đăng toàn hệ thống',
    searchPlaceholder: 'Tìm bài theo tiêu đề, môn học hoặc tác giả...',
    debounceMs: 120,
    onSearch: (q) => {
      queryText = String(q || '').trim().toLowerCase();
      drawAdminPosts();
    },
  });

  await postsLoadCtrl.run({ scope: scopeFilter });
}
