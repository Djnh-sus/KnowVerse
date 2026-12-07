// src/features/classroom/class-posts-tab.js — Tab "Bài tập & Thông báo" và "Bài đăng lớp".
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import {
  openClassPostReader,
  openContributionReader,
  openPublicProfileCard,
} from '../content/reader-view.js';
import { openQuizRunner } from '../content/quiz-runner.js';
import { openClassPostModal } from './class-post-modal.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const SECTION_VI = {
  'ly-thuyet': 'Lý thuyết',
  'tu-luyen': 'Tự luyện',
  'tai-len': 'Tóm tắt',
};

const KIND_VI = {
  knowledge: 'Lý thuyết',
  quiz: 'Tự luyện',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

function isDueSoonOrOverdue(iso) {
  if (!iso) return false;
  return new Date(iso).getTime() - Date.now() <= 24 * 60 * 60 * 1000;
}

async function fetchClassPosts(sb, classId) {
  let res = await sb
    .from('class_posts')
    .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
    .eq('class_id', classId)
    .eq('state', 'active')
    .order('created_at', { ascending: false })
    .range(0, 79);
  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('class_posts')
      .select('id, class_id, subject_id, author_id, kind, title, body, due_at, contribution_id, state, created_at')
      .eq('class_id', classId)
      .eq('state', 'active')
      .order('created_at', { ascending: false })
      .range(0, 79);
  }
  return res;
}

function buildClassPostCard(post, { sb, me, activeClass, grouped, subMap, onReload }) {
  const subName = subMap.get(post.subject_id) || 'Môn học';
  const secKey = post.section || (post.kind === 'notice' ? 'ly-thuyet' : 'tu-luyen');
  const secLabel = SECTION_VI[secKey] || (post.kind === 'assignment' ? 'Tự luyện' : 'Lý thuyết');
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
      { className: `kv-q-head ${canModify ? 'is-multi-action' : 'is-single-action'}` },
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
            : null
        )
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: () => openClassPostReader(post, subName),
          },
          'Mở xem'
        ),
        canModify
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () =>
                  openClassPostModal({
                    classId: activeClass.class_id,
                    subjectId: post.subject_id,
                    subjectName: subName,
                    lockSubject: true,
                    post,
                    managedClasses: grouped,
                    onSaved: onReload,
                  }),
              },
              'Sửa'
            )
          : null,
        canModify
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-danger is-sm',
                onClick: () => {
                  openConfirmDialog({
                    title: 'Xóa bài giao lớp?',
                    message: `Xóa "${post.title}" khỏi lớp ${activeClass.name}?`,
                    confirmText: 'Xóa',
                    danger: true,
                    onConfirm: async () => {
                      const { error } = await sb.rpc('delete_class_post', { p_post: post.id });
                      if (error) {
                        showToast(translateError(error));
                        return false;
                      }
                      showToast('Đã xóa bài giao lớp.');
                      onReload();
                      return true;
                    },
                  });
                },
              },
              'Xóa'
            )
          : null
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
        const secLabel = SECTION_VI[p.section] || (p.kind === 'assignment' ? 'tự luyện' : 'lý thuyết');
        return `${p.title || ''} ${subName} ${secLabel}`.toLowerCase().includes(q);
      })
    : allPosts;

  if (!filtered.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q ? 'Không tìm thấy bài giao lớp nào khớp từ khóa.' : 'Lớp hiện chưa có bài giao hoặc thông báo nào.'
      )
    );
    return;
  }

  filtered.forEach((p) => listHost.appendChild(buildClassPostCard(p, cardCtx)));
}

export async function renderClassPostsTab(ctx) {
  const { sb, me, activeClass, grouped, bodyHost, ws, fetchClassSubjects } = ctx;
  let postsQuery = '';
  let allPosts = [];
  let subMap = new Map();
  const listHost = h('div', { className: 'kv-app-stack' });
  const reload = () => renderClassPostsTab(ctx);

  const draw = () =>
    renderPostList(listHost, allPosts, postsQuery, {
      sb,
      me,
      activeClass,
      grouped,
      subMap,
      onReload: reload,
    });

  ws.setTopBar({
    title: `Bài tập & Thông báo · Lớp ${activeClass.name}`,
    searchPlaceholder: 'Tìm bài giao, mục học hoặc môn học...',
    debounceMs: 120,
    onSearch: (q) => {
      postsQuery = q || '';
      draw();
    },
  });

  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải bài tập & thông báo lớp...'));

  const [subjects, postsRes] = await Promise.all([
    fetchClassSubjects(activeClass),
    fetchClassPosts(sb, activeClass.class_id),
  ]);

  if (postsRes.error) {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('error', translateError(postsRes.error)));
    return;
  }

  subMap = new Map(subjects.map((s) => [s.id, s.name]));
  const teachableSubjects = activeClass.isHomeroom
    ? subjects
    : subjects.filter((s) => activeClass.subjectIdList.includes(s.id));

  allPosts = activeClass.isHomeroom
    ? postsRes.data || []
    : (postsRes.data || []).filter((p) => activeClass.subjectIdList.includes(p.subject_id) || p.author_id === me.id);

  await swapLoadingToContent(bodyHost, () => {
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

    bodyHost.appendChild(listHost);
    draw();
  });
}

function buildClassContribRow(contrib, { sb, activeClass, subMap, onReload }) {
  const revs = Array.isArray(contrib.revisions) ? contrib.revisions : [];
  const pub = revs.find((r) => r.id === contrib.published_revision_id) || revs[0];
  const subId = contrib.subject_id || contrib.lessons?.subject_id || null;
  const subName = subMap.get(subId) || 'Môn học';
  const lesTitle = contrib.lessons?.title || '';
  const authorName = contrib.profiles?.display_name || 'Thành viên';
  const isHidden = contrib.state === 'hidden';

  return h(
    'div',
    { className: 'kv-compact-row is-multi-action', style: { gap: '10px' } },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 0' } },
      createMiniAvatar({
        userId: contrib.author_id,
        displayName: authorName,
        avatarPath: contrib.profiles?.avatar_path,
        fallbackChar: 'H',
        onOpenProfile: openPublicProfileCard,
      }),
      h(
        'div',
        { style: { minWidth: 0, flex: 1 } },
        h('div', { className: 'kv-compact-title' }, pub?.title || 'Chưa đặt tiêu đề'),
        h(
          'div',
          { className: 'kv-app-meta', style: { margin: 0 } },
          [KIND_VI[contrib.kind] || contrib.kind, subName, lesTitle, authorName, isHidden ? 'Đang ẩn' : 'Đang hiện']
            .filter(Boolean)
            .join(' · ')
        )
      )
    ),
    h(
      'div',
      { className: 'kv-pill-row' },
      pub?.id
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: () => {
                if (contrib.kind === 'quiz') {
                  openQuizRunner({
                    title: pub.title || 'Bộ đề lớp',
                    subjectName: subName,
                    lessonTitle: lesTitle,
                    lessonId: contrib.lesson_id,
                    mode: 'set',
                    contributionId: contrib.id,
                    revisionId: pub.id,
                  });
                } else {
                  openContributionReader(
                    {
                      contribution_id: contrib.id,
                      revision_id: pub.id,
                      title: pub.title,
                      kind: contrib.kind,
                      author_id: contrib.author_id,
                    },
                    {
                      subjectId: subId,
                      subjectName: subName,
                      lessonTitle: lesTitle,
                      kind: contrib.kind,
                      onModerated: onReload,
                    }
                  );
                }
              },
            },
            'Mở xem'
          )
        : null,
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: async () => {
            const { error: sErr } = await sb.rpc('set_contribution_state', {
              p_contribution: contrib.id,
              p_state: isHidden ? 'active' : 'hidden',
            });
            if (sErr) showToast(translateError(sErr));
            else {
              showToast(isHidden ? 'Đã hiện lại bài.' : 'Đã ẩn bài.');
              onReload();
            }
          },
        },
        isHidden ? 'Hiện' : 'Ẩn'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-danger is-sm',
          onClick: () => {
            openConfirmDialog({
              title: 'Xóa bài đăng trong lớp?',
              message: `Xóa "${pub?.title || 'bài viết này'}" khỏi lớp ${activeClass.name}?`,
              confirmText: 'Xóa',
              danger: true,
              onConfirm: async () => {
                const { error: dErr } = await sb.rpc('delete_contribution', { p_contribution: contrib.id });
                if (dErr) {
                  showToast(translateError(dErr));
                  return false;
                }
                showToast('Đã xóa bài đăng.');
                onReload();
                return true;
              },
            });
          },
        },
        'Xóa'
      )
    )
  );
}

function renderContribList(listHost, rows, query, rowCtx) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const filtered = q
    ? rows.filter((c) => {
        const revs = Array.isArray(c.revisions) ? c.revisions : [];
        const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
        const subName = rowCtx.subMap.get(c.lessons?.subject_id) || '';
        return `${pub?.title || ''} ${subName} ${c.profiles?.display_name || ''}`.toLowerCase().includes(q);
      })
    : rows;

  if (!filtered.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q ? 'Không có bài đăng lớp nào khớp từ khóa.' : 'Chưa có bài đóng góp nào đăng trong phạm vi lớp này.'
      )
    );
    return;
  }

  filtered.forEach((c) => listHost.appendChild(buildClassContribRow(c, rowCtx)));
}

export async function renderClassContribsTab(ctx) {
  const { sb, activeClass, bodyHost, ws, fetchClassSubjects } = ctx;
  let queryText = '';
  let rows = [];
  let subMap = new Map();
  const listHost = h('div', { className: 'kv-app-stack' });
  const reload = () => renderClassContribsTab(ctx);
  const draw = () => renderContribList(listHost, rows, queryText, { sb, activeClass, subMap, onReload: reload });

  ws.setTopBar({
    title: `Bài đăng lớp · Lớp ${activeClass.name}`,
    searchPlaceholder: 'Tìm bài đóng góp trong lớp theo tiêu đề, môn hoặc tác giả...',
    debounceMs: 120,
    onSearch: (q) => {
      queryText = q || '';
      draw();
    },
  });

  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải bài đóng góp trong lớp...'));

  const [subjects, contribRes] = await Promise.all([
    fetchClassSubjects(activeClass),
    sb
      .from('contributions')
      .select(
        'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
      )
      .eq('class_id', activeClass.class_id)
      .neq('state', 'deleted')
      .order('created_at', { ascending: false })
      .range(0, 79),
  ]);

  if (contribRes.error) {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('error', translateError(contribRes.error)));
    return;
  }

  subMap = new Map(subjects.map((s) => [s.id, s.name]));
  const raw = contribRes.data || [];
  rows = activeClass.isHomeroom
    ? raw
    : raw.filter((c) => activeClass.subjectIdList.includes(c.subject_id || c.lessons?.subject_id));

  await swapLoadingToContent(bodyHost, () => {
    bodyHost.appendChild(listHost);
    draw();
  });
}
