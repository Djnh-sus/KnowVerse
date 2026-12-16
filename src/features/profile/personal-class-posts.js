// src/features/profile/personal-class-posts.js — Tab "Bài của lớp" dành cho học sinh tham gia lớp (lazy reader-view + cache SWR 0ms + preload nền).
import { getMe, dedupeMyStudentClasses } from '../../app/session.js';
export { dedupeMyStudentClasses };
import { createScopedCache } from '../../app/data-cache.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openShellPage } from '../../ui/shell/full-page.js';

const CLASS_POSTS_TTL_MS = 90 * 1000;
const CLASS_POSTS_PRELOAD_LIMIT = 30;
const CLASS_POSTS_FULL_LIMIT = 80;

const classPostsCache = createScopedCache('class-posts', {
  maxEntries: 6,
  ttlMs: CLASS_POSTS_TTL_MS,
});

function classCacheKey(uid, classId) {
  return `${uid || 'anon'}:${classId}`;
}

function buildPostsSignature(data) {
  const posts = Array.isArray(data?.posts) ? data.posts : [];
  if (!posts.length) return '0';
  return `${posts.length}:${posts.map((p) => `${p.id}:${p.title || ''}:${p.due_at || ''}:${p.created_at || ''}`).join('|')}`;
}

async function fetchClassFeedData(sb, cls, limit = CLASS_POSTS_FULL_LIMIT) {
  let subQuery = sb.from('subjects').select('id, name').eq('grade_id', cls.grade_id);
  if (cls.school_id) {
    subQuery = subQuery.or(`school_id.eq.${cls.school_id},school_id.is.null`);
  } else {
    subQuery = subQuery.is('school_id', null);
  }

  const [subRes, postRes] = await Promise.all([
    subQuery,
    sb
      .from('class_posts')
      .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, max_attempts, contribution_id, state, created_at, subjects(name)')
      .eq('class_id', cls.class_id)
      .eq('state', 'active')
      .order('created_at', { ascending: false })
      .range(0, Math.max(0, limit - 1)),
  ]);

  if (postRes.error) throw postRes.error;
  return {
    subjects: Array.isArray(subRes.data) ? subRes.data : [],
    posts: Array.isArray(postRes.data) ? postRes.data : [],
  };
}

/**
 * Preload nền danh sách bài tập của lớp đầu tiên (30 bài, TTL 90s) lúc rảnh sau khi đăng nhập.
 * @param {object|null} [me]
 */
export function preloadClassPosts(me = getMe()) {
  const sb = window.KV_SB;
  if (!sb || !me?.id) return Promise.resolve();
  const myClasses = dedupeMyStudentClasses(me);
  if (!myClasses.length) return Promise.resolve();

  const firstCls = myClasses[0];
  const key = classCacheKey(me.id, firstCls.class_id);
  const existing = classPostsCache.get(key, { touch: false });
  if (existing && !existing.isStale) return Promise.resolve(existing.value);

  return classPostsCache
    .fetchDeduped(key, () => fetchClassFeedData(sb, firstCls, CLASS_POSTS_PRELOAD_LIMIT))
    .catch(() => null);
}

export function hasCachedClassPosts(me = getMe()) {
  if (!me?.id) return false;
  const myClasses = dedupeMyStudentClasses(me);
  if (!myClasses.length) return true;
  return Boolean(classPostsCache.get(classCacheKey(me.id, myClasses[0].class_id), { touch: false }));
}

export function invalidateClassPostsCache() {
  classPostsCache.clear();
}

function buildClassPostCard(post, subMap) {
  const subName = post.subjects?.name || subMap.get(post.subject_id) || 'Môn học';
  const isUrgent = post.due_at && new Date(post.due_at).getTime() - Date.now() <= 24 * 60 * 60 * 1000;
  const isNoticeOnly = post.kind === 'notice' && !post.contribution_id;
  const isQuizPost = post.section === 'tu-luyen' && Boolean(post.contribution_id) && post.kind !== 'notice';
  const secLabel = isNoticeOnly
    ? 'Dặn dò'
    : post.section === 'ly-thuyet'
      ? 'Lý thuyết'
      : post.section === 'tai-len'
        ? 'Tóm tắt'
        : post.section === 'tu-luyen'
          ? 'Luyện tập'
          : post.kind === 'assignment'
            ? 'Bài tập'
            : 'Thông báo';

  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        { style: { minWidth: 0 } },
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, post.title),
        h(
          'div',
          { className: 'kv-pill-row' },
          h('span', { className: 'kv-chip' }, secLabel),
          h('span', { className: 'kv-chip' }, subName),
          post.due_at
            ? h(
                'span',
                { className: isUrgent ? 'kv-review-pill is-bad' : 'kv-chip' },
                `Hạn nộp: ${formatDateTime(post.due_at)}`
              )
            : null
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => {
            import('../content/reader-view.js')
              .then((m) => m.openClassPostDirect(post, subName))
              .catch((err) => console.error('[KV_CLASS_POSTS] Không mở được bài lớp:', err));
          },
        },
        isQuizPost ? 'Làm bài' : 'Mở xem'
      )
    )
  );
}

function renderClassPostList(listHost, { posts, subMap, query, selectedCls }) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? posts.filter((p) => {
        const subName = p.subjects?.name || subMap.get(p.subject_id) || '';
        const kindLbl = p.kind === 'assignment' ? 'bài tập' : 'thông báo dặn dò';
        return `${p.title || ''} ${subName} ${kindLbl}`.toLowerCase().includes(q);
      })
    : posts;

  if (!filtered.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q
          ? 'Không tìm thấy bài lớp nào khớp từ khóa.'
          : `Lớp ${selectedCls.name} hiện chưa có bài tập hoặc thông báo nào.`
      )
    );
    return;
  }

  filtered.forEach((p) => listHost.appendChild(buildClassPostCard(p, subMap)));
}

export function renderClassPostsTab({ sb, me = getMe(), host, ws, myClasses, setTabCleanup }) {
  if (!myClasses.length || !sb) {
    ws.setTopBar({ title: 'Bài của lớp' });
    clearEl(host);
    host.appendChild(renderStateBox('empty', 'Bạn hiện chưa tham gia lớp học nào.'));
    return;
  }

  const uid = me?.id || 'anon';
  let selectedCls = myClasses[0];
  let postQuery = '';
  let posts = [];
  let subMap = new Map();
  let lastSig = '';
  let loadSeq = 0;
  let disposed = false;
  const listHost = h('div', { className: 'kv-app-stack' });
  let clsPicker = null;

  const draw = () => renderClassPostList(listHost, { posts, subMap, query: postQuery, selectedCls });

  const mountFeedData = (data) => {
    subMap = new Map((data?.subjects || []).map((s) => [s.id, s.name]));
    posts = Array.isArray(data?.posts) ? data.posts : [];
    lastSig = buildPostsSignature(data);
    clearEl(host);
    if (clsPicker) {
      host.appendChild(h('div', { style: { maxWidth: '280px' } }, clsPicker.element));
    }
    host.appendChild(listHost);
    draw();
  };

  function loadClassFeed({ isInitial = false } = {}) {
    const seq = ++loadSeq;
    const cls = selectedCls;
    const key = classCacheKey(uid, cls.class_id);
    const cached = classPostsCache.get(key);

    if (cached && cached.value) {
      mountFeedData(cached.value);
      if (cached.isStale) {
        classPostsCache
          .fetchDeduped(key, () => fetchClassFeedData(sb, cls, CLASS_POSTS_FULL_LIMIT))
          .then((fresh) => {
            if (disposed || seq !== loadSeq || !host.isConnected || selectedCls.class_id !== cls.class_id) return;
            if (buildPostsSignature(fresh) !== lastSig) {
              mountFeedData(fresh);
            }
          })
          .catch(() => {});
      }
      return;
    }

    if (!isInitial) {
      clearEl(host);
      if (clsPicker) {
        host.appendChild(h('div', { style: { maxWidth: '280px' } }, clsPicker.element));
      }
      host.appendChild(renderStateBox('loading', `Đang tải bài của lớp ${cls.name}...`));
    }

    return (async () => {
      try {
        const fresh = await classPostsCache.fetchDeduped(key, () =>
          fetchClassFeedData(sb, cls, CLASS_POSTS_FULL_LIMIT)
        );
        if (disposed || seq !== loadSeq) return;
        if (isInitial) {
          mountFeedData(fresh);
        } else {
          await swapLoadingToContent(host, () => {
            mountFeedData(fresh);
          });
        }
      } catch {
        if (disposed || seq !== loadSeq) return;
        const renderErr = () => {
          clearEl(host);
          if (clsPicker) {
            host.appendChild(h('div', { style: { maxWidth: '280px' } }, clsPicker.element));
          }
          host.appendChild(renderStateBox('error', 'Không tải được bài đăng lớp.'));
        };
        if (isInitial) renderErr();
        else await swapLoadingToContent(host, renderErr);
      }
    })();
  }

  if (myClasses.length > 1) {
    clsPicker = createCustomSelect({
      ariaLabel: 'Chọn lớp học',
      value: selectedCls.class_id,
      options: myClasses.map((c) => ({
        value: c.class_id,
        label: `Lớp ${c.name} (Khối ${c.grade_id})`,
      })),
      onChange: (val) => {
        selectedCls = myClasses.find((c) => c.class_id === val) || myClasses[0];
        ws.setTopBar({
          title: `Bài của lớp ${selectedCls.name}`,
          searchPlaceholder: 'Tìm bài tập, thông báo hoặc môn học trong lớp...',
          debounceMs: 120,
          onSearch: (q) => {
            postQuery = q || '';
            draw();
          },
        });
        loadClassFeed({ isInitial: false });
      },
    });
  }

  setTabCleanup?.(() => {
    disposed = true;
    clsPicker?.destroy();
  });

  ws.setTopBar({
    title: `Bài của lớp ${selectedCls.name}`,
    searchPlaceholder: 'Tìm bài tập, thông báo hoặc môn học trong lớp...',
    debounceMs: 120,
    onSearch: (q) => {
      postQuery = q || '';
      draw();
    },
  });

  return loadClassFeed({ isInitial: true });
}

/**
 * Mở trang Bài tập của tôi (bài của các lớp học sinh đang tham gia) ở chế độ toàn màn hình.
 * @param {{ isNavCurrent?: () => boolean }} [opts]
 */
export function openClassPostsPage({ isNavCurrent = null } = {}) {
  if (isNavCurrent && !isNavCurrent()) return;
  const sb = window.KV_SB;
  const me = getMe();
  if (!me) return;

  const myClasses = dedupeMyStudentClasses(me);
  const skipLoader = hasCachedClassPosts(me);

  return openShellPage({
    id: 'classes',
    dockKey: 'classes',
    title: 'Bài tập của tôi',
    loadLabel: 'Đang tải bài tập...',
    skipLoader,
    isNavCurrent,
    render(pageCtx) {
      const cardHost = h('div', { className: 'kv-shell-card kv-app-stack' });
      pageCtx.host.append(cardHost);

      let tabCleanup = null;
      pageCtx.onCleanup(() => {
        try {
          tabCleanup?.();
        } catch {
          // Bỏ qua
        }
      });

      return renderClassPostsTab({
        sb,
        me,
        host: cardHost,
        ws: pageCtx.ws,
        modal: pageCtx.modal,
        myClasses,
        setTabCleanup: (fn) => {
          tabCleanup = fn;
        },
      });
    },
  });
}
