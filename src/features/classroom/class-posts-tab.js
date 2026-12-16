// src/features/classroom/class-posts-tab.js — Tab "Bài tập" và "Bài đăng lớp" (phân trang "Tải thêm" server-side + AsyncTabController).
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { openClassPostModal } from './class-post-modal.js';
import { openClassPostManageView } from './class-post-manage-shell.js';
import { buildModerationContributionRow, createLoadMoreRow } from '../shared/contribution-row.js';
import { getClassSectionLabel, getKindLabel } from '../shared/labels.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

const PAGE_SIZE = 40;

function isDueSoonOrOverdue(iso) {
  if (!iso) return false;
  return new Date(iso).getTime() - Date.now() <= 24 * 60 * 60 * 1000;
}

async function fetchClassPostsPage(sb, classId, { offset = 0, limit = PAGE_SIZE } = {}) {
  const from = Math.max(0, Number(offset) || 0);
  const to = from + limit; // Lấy thêm 1 dòng để biết còn trang tiếp theo hay không

  let res = await sb
    .from('class_posts')
    .select(
      'id, class_id, subject_id, author_id, kind, section, title, body, due_at, max_attempts, last_reminded_at, contribution_id, state, created_at'
    )
    .eq('class_id', classId)
    .eq('state', 'active')
    .order('created_at', { ascending: false })
    .range(from, to);

  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('class_posts')
      .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
      .eq('class_id', classId)
      .eq('state', 'active')
      .order('created_at', { ascending: false })
      .range(from, to);
  }
  if (res.error) throw res.error;

  const raw = Array.isArray(res.data) ? res.data : [];
  const hasMore = raw.length > limit;
  const pageRows = hasMore ? raw.slice(0, limit) : raw;
  return {
    rows: pageRows,
    hasMore,
    nextOffset: from + pageRows.length,
  };
}

function filterVisiblePosts(rows, activeClass, me) {
  if (activeClass.isHomeroom) return rows;
  return rows.filter((p) => activeClass.subjectIdList.includes(p.subject_id) || p.author_id === me.id);
}

function buildClassPostCard(post, { me, activeClass, grouped, subMap, onReload }) {
  const subName = subMap.get(post.subject_id) || 'Môn học';
  const secKey = post.section || (post.kind === 'notice' ? 'ly-thuyet' : 'tu-luyen');
  const secLabel = getClassSectionLabel(secKey, post.kind);
  const urgent = isDueSoonOrOverdue(post.due_at);
  const canModify =
    activeClass.isHomeroom ||
    post.author_id === me.id ||
    me.isAdmin ||
    Boolean(me.managedSchoolIds?.includes(activeClass.school_id));

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        { style: { minWidth: 0, flex: '1 1 0' } },
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, post.title),
        h(
          'div',
          { className: 'kv-pill-row' },
          h('span', { className: 'kv-chip' }, subName),
          h('span', { className: 'kv-chip' }, `Mục: ${secLabel}`),
          post.due_at
            ? h(
                'span',
                { className: urgent ? 'kv-review-pill is-bad' : 'kv-chip' },
                `Hạn nộp: ${formatDateTime(post.due_at)}`
              )
            : null,
          post.max_attempts ? h('span', { className: 'kv-chip' }, `Tối đa ${post.max_attempts} lượt`) : null
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () =>
            openClassPostManageView({
              post,
              activeClass,
              grouped,
              subjectName: subName,
              canModify,
              onChanged: onReload,
              onDeleted: onReload,
            }),
        },
        'Quản lý'
      )
    )
  );
}

function renderPostList(listHost, allPosts, query, cardCtx) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? allPosts.filter((p) => {
        const subName = cardCtx.subMap.get(p.subject_id) || '';
        const secLabel = getClassSectionLabel(p.section, p.kind);
        return `${p.title || ''} ${subName} ${secLabel}`.toLowerCase().includes(q);
      })
    : allPosts;

  if (!filtered.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q ? 'Không tìm thấy bài giao nào phù hợp.' : 'Lớp hiện chưa có bài giao hoặc thông báo nào.'
      )
    );
    return 0;
  }

  filtered.forEach((p) => listHost.appendChild(buildClassPostCard(p, cardCtx)));
  return filtered.length;
}

export async function renderClassPostsTab(ctx) {
  const { sb, me, activeClass, grouped, bodyHost, ws, fetchClassSubjects, setSubCleanup } = ctx;
  let postsQuery = '';
  let allPosts = [];
  let subMap = new Map();
  let serverOffset = 0;
  let hasMore = false;
  let loadingMore = false;
  let activeToken = 0;

  const listHost = h('div', { className: 'kv-app-stack' });
  let controller = null;
  const reload = () => controller?.reload();

  const loadMoreRow = createLoadMoreRow({
    buttonLabel: 'Tải thêm bài tập',
    loadingLabel: 'Đang tải thêm...',
    onLoadMore: () => loadMorePosts(),
  });

  const draw = () => {
    const shownCount = renderPostList(listHost, allPosts, postsQuery, {
      sb,
      me,
      activeClass,
      grouped,
      subMap,
      onReload: reload,
    });
    loadMoreRow.update({
      hasMore,
      loading: loadingMore,
      shownCount,
      itemLabel: 'bài tập',
    });
  };

  async function loadMorePosts() {
    if (loadingMore || !hasMore || !controller) return;
    const tokenAtStart = activeToken;
    loadingMore = true;
    loadMoreRow.update({ hasMore, loading: true, shownCount: allPosts.length, itemLabel: 'bài tập' });
    try {
      const page = await fetchClassPostsPage(sb, activeClass.class_id, {
        offset: serverOffset,
        limit: PAGE_SIZE,
      });
      if (!controller.isCurrent(tokenAtStart)) return;
      serverOffset = page.nextOffset;
      hasMore = page.hasMore;
      const seen = new Set(allPosts.map((p) => p.id));
      const nextVisible = filterVisiblePosts(page.rows, activeClass, me).filter((p) => !seen.has(p.id));
      allPosts = allPosts.concat(nextVisible);
    } catch (err) {
      if (!controller.isCurrent(tokenAtStart)) return;
      showToast(translateError(err, 'Không tải thêm được bài tập.'));
    } finally {
      loadingMore = false;
      if (controller.isCurrent(tokenAtStart)) {
        draw();
      }
    }
  }

  ws.setTopBar({
    title: `Bài tập · Lớp ${activeClass.name}`,
    searchPlaceholder: 'Tìm bài tập, mục học hoặc môn học...',
    debounceMs: 120,
    onSearch: (q) => {
      postsQuery = q || '';
      draw();
    },
  });

  controller = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải danh sách bài tập lớp...',
    errorTitle: 'Không tải được danh sách bài tập lớp',
    async onLoad() {
      const [subjects, firstPage] = await Promise.all([
        fetchClassSubjects(activeClass),
        fetchClassPostsPage(sb, activeClass.class_id, { offset: 0, limit: PAGE_SIZE }),
      ]);
      return { subjects, firstPage };
    },
    onRender({ subjects, firstPage }, { token }) {
      activeToken = token;
      loadingMore = false;
      subMap = new Map((subjects || []).map((s) => [s.id, s.name]));
      const teachableSubjects = activeClass.isHomeroom
        ? subjects || []
        : (subjects || []).filter((s) => activeClass.subjectIdList.includes(s.id));

      allPosts = filterVisiblePosts(firstPage.rows, activeClass, me);
      serverOffset = firstPage.nextOffset;
      hasMore = firstPage.hasMore;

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
                    onSaved: reload,
                  }),
              },
              singleSub ? `+ Giao bài môn ${singleSub.name}` : '+ Giao bài lớp'
            )
          )
        );
      }

      bodyHost.append(listHost, loadMoreRow.element);
      draw();
    },
  });

  setSubCleanup(() => controller.destroy());
  await controller.run();
}

async function fetchClassContribsPage(sb, classId, { offset = 0, limit = PAGE_SIZE } = {}) {
  const from = Math.max(0, Number(offset) || 0);
  const to = from + limit;

  let res = await sb
    .from('contributions')
    .select(
      'id, author_id, subject_id, lesson_id, kind, state, scope, is_class_assignment, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
    )
    .eq('class_id', classId)
    .neq('state', 'deleted')
    .eq('is_class_assignment', false)
    .order('created_at', { ascending: false })
    .range(from, to);

  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('contributions')
      .select(
        'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
      )
      .eq('class_id', classId)
      .neq('state', 'deleted')
      .order('created_at', { ascending: false })
      .range(from, to);
  }
  if (res.error) throw res.error;

  const raw = Array.isArray(res.data) ? res.data : [];
  const hasMore = raw.length > limit;
  const pageRows = hasMore ? raw.slice(0, limit) : raw;
  return {
    rows: pageRows,
    hasMore,
    nextOffset: from + pageRows.length,
  };
}

function filterVisibleContribs(rows, activeClass) {
  if (activeClass.isHomeroom) return rows;
  return rows.filter((c) => activeClass.subjectIdList.includes(c.subject_id || c.lessons?.subject_id));
}

function renderContribList(listHost, rows, query, rowCtx) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? rows.filter((c) => {
        const revs = Array.isArray(c.revisions) ? c.revisions : [];
        const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
        const subName = rowCtx.subMap.get(c.subject_id || c.lessons?.subject_id) || '';
        return `${pub?.title || ''} ${subName} ${c.profiles?.display_name || ''} ${getKindLabel(c.kind)}`
          .toLowerCase()
          .includes(q);
      })
    : rows;

  if (!filtered.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q ? 'Không có bài đăng lớp nào khớp từ khóa.' : 'Chưa có bài đóng góp nào đăng trong phạm vi lớp này.'
      )
    );
    return 0;
  }

  filtered.forEach((c) => {
    listHost.appendChild(
      buildModerationContributionRow(c, {
        sb: rowCtx.sb,
        subNameMap: rowCtx.subMap,
        fallbackAvatarChar: 'H',
        quizFallbackTitle: 'Bộ đề lớp',
        deleteDialogTitle: 'Xóa bài đăng trong lớp?',
        deleteDialogMessage: (info) =>
          `Xóa "${info.pub?.title || 'bài viết này'}" khỏi lớp ${rowCtx.activeClass.name}?`,
        hideToast: 'Đã ẩn bài.',
        showToastText: 'Đã hiện lại bài.',
        deleteToast: 'Đã xóa bài đăng.',
        metaParts: (info, item) => [
          getKindLabel(item.kind),
          info.subLabel,
          item.lessons?.title || '',
          info.authorName,
          info.isHidden ? 'Đang ẩn' : 'Đang hiện',
        ],
        onReload: rowCtx.onReload,
      })
    );
  });
  return filtered.length;
}

export async function renderClassContribsTab(ctx) {
  const { sb, activeClass, bodyHost, ws, fetchClassSubjects, setSubCleanup } = ctx;
  let queryText = '';
  let rows = [];
  let subMap = new Map();
  let serverOffset = 0;
  let hasMore = false;
  let loadingMore = false;
  let activeToken = 0;

  const listHost = h('div', { className: 'kv-app-stack' });
  let controller = null;
  const reload = () => controller?.reload();

  const loadMoreRow = createLoadMoreRow({
    buttonLabel: 'Tải thêm bài đăng',
    loadingLabel: 'Đang tải thêm...',
    onLoadMore: () => loadMoreContribs(),
  });

  const draw = () => {
    const shownCount = renderContribList(listHost, rows, queryText, {
      sb,
      activeClass,
      subMap,
      onReload: reload,
    });
    loadMoreRow.update({
      hasMore,
      loading: loadingMore,
      shownCount,
      itemLabel: 'bài đăng',
    });
  };

  async function loadMoreContribs() {
    if (loadingMore || !hasMore || !controller) return;
    const tokenAtStart = activeToken;
    loadingMore = true;
    loadMoreRow.update({ hasMore, loading: true, shownCount: rows.length, itemLabel: 'bài đăng' });
    try {
      const page = await fetchClassContribsPage(sb, activeClass.class_id, {
        offset: serverOffset,
        limit: PAGE_SIZE,
      });
      if (!controller.isCurrent(tokenAtStart)) return;
      serverOffset = page.nextOffset;
      hasMore = page.hasMore;
      const seen = new Set(rows.map((r) => r.id));
      const nextVisible = filterVisibleContribs(page.rows, activeClass).filter((r) => !seen.has(r.id));
      rows = rows.concat(nextVisible);
    } catch (err) {
      if (!controller.isCurrent(tokenAtStart)) return;
      showToast(translateError(err, 'Không tải thêm được bài đăng lớp.'));
    } finally {
      loadingMore = false;
      if (controller.isCurrent(tokenAtStart)) {
        draw();
      }
    }
  }

  ws.setTopBar({
    title: `Bài đăng lớp · Lớp ${activeClass.name}`,
    searchPlaceholder: 'Tìm bài đóng góp trong lớp theo tiêu đề, môn hoặc tác giả...',
    debounceMs: 120,
    onSearch: (q) => {
      queryText = q || '';
      draw();
    },
  });

  controller = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải bài đóng góp trong lớp...',
    errorTitle: 'Không tải được bài đóng góp trong lớp',
    async onLoad() {
      const [subjects, firstPage] = await Promise.all([
        fetchClassSubjects(activeClass),
        fetchClassContribsPage(sb, activeClass.class_id, { offset: 0, limit: PAGE_SIZE }),
      ]);
      return { subjects, firstPage };
    },
    onRender({ subjects, firstPage }, { token }) {
      activeToken = token;
      loadingMore = false;
      subMap = new Map((subjects || []).map((s) => [s.id, s.name]));
      rows = filterVisibleContribs(firstPage.rows, activeClass);
      serverOffset = firstPage.nextOffset;
      hasMore = firstPage.hasMore;

      bodyHost.append(listHost, loadMoreRow.element);
      draw();
    },
  });

  setSubCleanup(() => controller.destroy());
  await controller.run();
}
