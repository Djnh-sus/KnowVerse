// src/features/profile/personal-class-posts.js — Tab "Bài của lớp" dành cho học sinh tham gia lớp.
import { openClassPostReader } from '../content/reader-view.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';

export function dedupeMyStudentClasses(me) {
  const rows = Array.isArray(me?.studentClasses)
    ? me.studentClasses
    : Array.isArray(me?.classes)
      ? me.classes.filter((r) => r && r.my_role === 'student')
      : [];
  const map = new Map();
  for (const r of rows) {
    if (!r?.class_id || r.my_role !== 'student' || map.has(r.class_id)) continue;
    map.set(r.class_id, {
      class_id: r.class_id,
      school_id: r.school_id,
      name: r.name,
      grade_id: r.grade_id,
      is_archived: Boolean(r.is_archived),
    });
  }
  return Array.from(map.values());
}

function buildClassPostCard(post, subMap) {
  const subName = subMap.get(post.subject_id) || 'Môn học';
  const isUrgent = post.due_at && new Date(post.due_at).getTime() - Date.now() <= 24 * 60 * 60 * 1000;
  const secLabel =
    post.section === 'ly-thuyet'
      ? 'Lý thuyết'
      : post.section === 'tai-len'
        ? 'Tóm tắt'
        : post.section === 'tu-luyen'
          ? 'Tự luyện'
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
        { style: { minWidth: 0, flex: '1 1 0' } },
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
          onClick: () => openClassPostReader(post, subName),
        },
        'Mở xem'
      )
    )
  );
}

function renderClassPostList(listHost, { posts, subMap, query, selectedCls }) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? posts.filter((p) => {
        const subName = subMap.get(p.subject_id) || '';
        const kindLbl = p.kind === 'assignment' ? 'bài tập' : 'thông báo';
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

export async function renderClassPostsTab({ sb, host, ws, myClasses, setTabCleanup }) {
  if (!myClasses.length || !sb) {
    ws.setTopBar({ title: 'Bài của lớp' });
    clearEl(host);
    host.appendChild(renderStateBox('empty', 'Bạn hiện chưa tham gia lớp học nào.'));
    return;
  }

  let selectedCls = myClasses[0];
  let postQuery = '';
  let posts = [];
  let subMap = new Map();
  const listHost = h('div', { className: 'kv-app-stack' });
  let clsPicker = null;

  const draw = () => renderClassPostList(listHost, { posts, subMap, query: postQuery, selectedCls });

  async function loadClassFeed() {
    clearEl(host);
    if (clsPicker) {
      host.appendChild(h('div', { style: { maxWidth: '280px' } }, clsPicker.element));
    }
    host.appendChild(renderStateBox('loading', `Đang tải bài của lớp ${selectedCls.name}...`));

    const [subRes, postRes] = await Promise.all([
      sb
        .from('subjects')
        .select('id, name')
        .eq('grade_id', selectedCls.grade_id)
        .or(`school_id.is.null,school_id.eq.${selectedCls.school_id}`),
      sb
        .from('class_posts')
        .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
        .eq('class_id', selectedCls.class_id)
        .eq('state', 'active')
        .order('created_at', { ascending: false })
        .range(0, 79),
    ]);

    subMap = new Map((subRes.data || []).map((s) => [s.id, s.name]));
    posts = postRes.data || [];

    await swapLoadingToContent(host, () => {
      if (clsPicker) {
        host.appendChild(h('div', { style: { maxWidth: '280px' } }, clsPicker.element));
      }
      if (postRes.error) {
        host.appendChild(renderStateBox('error', 'Không tải được bài đăng lớp.'));
        return;
      }
      host.appendChild(listHost);
      draw();
    });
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
        loadClassFeed();
      },
    });
    setTabCleanup(() => clsPicker?.destroy());
  }

  ws.setTopBar({
    title: `Bài của lớp ${selectedCls.name}`,
    searchPlaceholder: 'Tìm bài tập, thông báo hoặc môn học trong lớp...',
    debounceMs: 120,
    onSearch: (q) => {
      postQuery = q || '';
      draw();
    },
  });

  await loadClassFeed();
}
