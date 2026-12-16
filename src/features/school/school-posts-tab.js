// src/features/school/school-posts-tab.js — Tab "Bài đã đăng" của trường (phân trang server-side "Tải thêm").
import { translateError } from '../../app/errors.js';
import { getKindLabel } from '../shared/labels.js';
import { buildModerationContributionRow, createLoadMoreRow } from '../shared/contribution-row.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

const PAGE_SIZE = 40;
const MAX_FILTER_SCAN_PAGES = 5;

const POSTS_SELECT =
  'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)';

export async function renderSchoolPostsTab(ctx) {
  const { sb, activeSchoolId, bodyHost, ws, fullMgr, schoolTeacherEntries, setSubCleanup } = ctx;

  const allowedSubIds = new Set(
    (schoolTeacherEntries || [])
      .filter((e) => e.school_id === activeSchoolId)
      .map((e) => e.subject_id)
  );

  let postFilter = '';

  ws.setTopBar({
    title: fullMgr ? 'Bài đã đăng thuộc trường' : 'Bài đã đăng · Môn phụ trách',
  });

  async function fetchVisibleChunk(startOffset, isAlive) {
    if (!fullMgr && allowedSubIds.size === 0) {
      return { items: [], nextOffset: startOffset, hasMore: false };
    }

    let offset = startOffset;
    let hasMore = true;
    const collected = [];
    let pagesScanned = 0;

    while (hasMore && pagesScanned < MAX_FILTER_SCAN_PAGES) {
      if (typeof isAlive === 'function' && !isAlive()) {
        return { items: collected, nextOffset: offset, hasMore };
      }
      const { data, error } = await sb
        .from('contributions')
        .select(POSTS_SELECT)
        .eq('school_id', activeSchoolId)
        .neq('state', 'deleted')
        .order('created_at', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);
      if (error) throw error;

      const rawBatch = Array.isArray(data) ? data : [];
      offset += rawBatch.length;
      hasMore = rawBatch.length === PAGE_SIZE;
      pagesScanned += 1;

      const visibleBatch = fullMgr
        ? rawBatch
        : rawBatch.filter((c) => allowedSubIds.has(c.subject_id || c.lessons?.subject_id));
      collected.push(...visibleBatch);

      if (fullMgr || collected.length > 0) break;
    }

    return { items: collected, nextOffset: offset, hasMore };
  }

  const tabCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải danh sách bài đăng thuộc trường...',
    errorTitle: 'Không tải được danh sách bài đăng',
    onLoad: async ({ isCurrent }) => {
      const [subRes, firstChunk] = await Promise.all([
        sb.from('subjects').select('id, name, grade_id').eq('school_id', activeSchoolId),
        fetchVisibleChunk(0, isCurrent),
      ]);
      if (subRes.error) throw subRes.error;
      return {
        subNameMap: new Map((subRes.data || []).map((s) => [s.id, `${s.name} (K${s.grade_id})`])),
        rows: firstChunk.items,
        serverOffset: firstChunk.nextOffset,
        hasMore: firstChunk.hasMore,
      };
    },
    onRender: ({ subNameMap, rows, serverOffset: initOffset, hasMore: initHasMore }, { isCurrent }) => {
      let serverOffset = initOffset;
      let hasMore = initHasMore;
      let loadingMore = false;

      const postListHost = h('div', { className: 'kv-app-stack' });
      const reload = () => tabCtrl.reload();

      const loadMoreRow = createLoadMoreRow({
        buttonLabel: 'Tải thêm',
        loadingLabel: 'Đang tải thêm...',
        onLoadMore: async () => {
          if (loadingMore || !hasMore) return;
          loadingMore = true;
          loadMoreRow.update({ hasMore, loading: true, shownCount: rows.length, itemLabel: 'bài viết' });
          try {
            const chunk = await fetchVisibleChunk(serverOffset, isCurrent);
            if (!isCurrent()) return;
            serverOffset = chunk.nextOffset;
            hasMore = chunk.hasMore;
            if (chunk.items.length) rows.push(...chunk.items);
          } catch (err) {
            if (!isCurrent()) return;
            showToast(translateError(err));
          } finally {
            loadingMore = false;
            if (isCurrent()) drawSchoolPosts();
          }
        },
      });

      function drawSchoolPosts() {
        clearEl(postListHost);
        const list = postFilter
          ? rows.filter((c) => {
              const revs = Array.isArray(c.revisions) ? c.revisions : [];
              const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
              const sName = subNameMap.get(c.subject_id || c.lessons?.subject_id) || '';
              return `${pub?.title || ''} ${c.kind || ''} ${getKindLabel(c.kind)} ${sName} ${c.profiles?.display_name || ''}`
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
        } else {
          list.forEach((c) =>
            postListHost.appendChild(
              buildModerationContributionRow(c, {
                sb,
                subNameMap,
                fallbackAvatarChar: 'T',
                deleteDialogTitle: 'Xóa bài đăng?',
                deleteDialogMessage: (info) => `Xóa "${info.pub?.title || 'bài viết này'}" khỏi trường?`,
                hideToast: 'Đã ẩn bài.',
                showToastText: 'Đã hiện lại bài.',
                deleteToast: 'Đã xóa bài.',
                metaParts: (info, row) => [
                  getKindLabel(row.kind),
                  info.subLabel,
                  row.scope === 'class' ? 'Phạm vi Lớp' : 'Phạm vi Trường',
                  info.authorName,
                  info.isHidden ? 'Đang ẩn' : 'Đang hiện',
                ],
                onReload: reload,
              })
            )
          );
        }

        loadMoreRow.update({
          hasMore,
          loading: loadingMore,
          shownCount: list.length,
          itemLabel: 'bài viết',
        });
      }

      ws.setTopBar({
        title: fullMgr ? 'Bài đã đăng thuộc trường' : 'Bài đã đăng · Môn phụ trách',
        searchPlaceholder: 'Tìm bài đã đăng theo tiêu đề, môn hoặc tác giả...',
        searchValue: postFilter,
        debounceMs: 120,
        onSearch: (q) => {
          postFilter = String(q || '').trim().toLowerCase();
          drawSchoolPosts();
        },
      });

      drawSchoolPosts();
      bodyHost.append(postListHost, loadMoreRow.element);
    },
  });

  setSubCleanup?.(() => tabCtrl.destroy());
  await tabCtrl.run();
}
