// src/features/content/reader/class-post-reader.js — Màn đọc bài đăng / bài giao lớp và mở thẳng tài liệu hoặc bộ đề đính kèm.
import { buildContentRoutePath } from '../../../app/content-router.js';
import { renderDoc } from '../../editor/doc.js';
import { h, formatDateTime } from '../../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';
import { buildSubjectAccentVars } from './accent-vars.js';
import { createShareActionButton } from './share-action.js';
import { openContributionReader } from './contribution-reader.js';
import { openQuizSetLazy } from './quiz-launcher.js';

function buildClassPostMeta(post) {
  return {
    postId: post.id,
    dueAt: post.due_at || null,
    maxAttempts: post.max_attempts ?? null,
    createdAt: post.created_at || null,
    body: post.body || null,
  };
}

async function fetchAttachedContribution(sb, contributionId) {
  return sb
    .from('contributions')
    .select('id, subject_id, lesson_id, kind, published_revision_id, author_id')
    .eq('id', contributionId)
    .maybeSingle();
}

// Mở nội dung đính kèm của bài giao lớp: bộ đề -> chạy quiz, còn lại -> mở màn đọc bài
async function openAttachedItem(data, post, subjectName, { defaultQuizTitle = '', defaultDocTitle = '', includeContextKind = false } = {}) {
  if (data.kind === 'quiz') {
    await openQuizSetLazy({
      contributionId: data.id,
      revisionId: data.published_revision_id,
      subjectId: data.subject_id || post.subject_id || null,
      lessonId: data.lesson_id || null,
      title: post.title || defaultQuizTitle,
      subjectName,
      classPostMeta: buildClassPostMeta(post),
    });
    return;
  }

  openContributionReader(
    {
      contribution_id: data.id,
      revision_id: data.published_revision_id,
      author_id: data.author_id || null,
      title: post.title || defaultDocTitle,
      kind: data.kind,
    },
    includeContextKind
      ? { subjectId: data.subject_id || post.subject_id || null, subjectName, kind: data.kind }
      : { subjectId: data.subject_id || null, subjectName }
  );
}

/** Mở màn đọc thông báo / mô tả bài giao lớp (kèm nút mở bài đính kèm nếu có). */
export function openClassPostReader(post, subjectName = '') {
  openOverlay({
    title: post.title || 'Thông báo lớp',
    subtitle: post.due_at ? `${subjectName} · Hạn nộp: ${formatDateTime(post.due_at)}` : subjectName,
    size: 'page',
    subjectPill: subjectName,
    routePath: buildContentRoutePath('class_post', post?.id),
    accentVars: buildSubjectAccentVars(subjectName),
    renderBody(body, modal) {
      const shareBtn = createShareActionButton({
        classPostId: post?.id || null,
        scope: 'class',
      });
      if (shareBtn) modal.setHeaderExtra(shareBtn);

      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-reader-host' });
      const articleEl = h('article', { className: 'kv-reader-article' });

      if (post.body) {
        renderDoc(post.body, articleEl);
      } else {
        articleEl.appendChild(h('p', { className: 'kv-app-desc' }, 'Không có mô tả chi tiết.'));
      }

      host.appendChild(articleEl);

      if (post.contribution_id) {
        host.appendChild(
          h(
            'div',
            { className: 'kv-app-actions-end', style: { marginTop: '16px' } },
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-primary',
                onClick: async () => {
                  const sb = window.KV_SB;
                  if (!sb) return;
                  const { data } = await fetchAttachedContribution(sb, post.contribution_id);
                  if (!data?.published_revision_id) {
                    showToast('Tài liệu đính kèm chưa sẵn sàng.');
                    return;
                  }
                  await openAttachedItem(data, post, subjectName);
                },
              },
              'Mở bài đính kèm'
            )
          )
        );
      }

      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      const lenisCtrl = attachScopedLenis(scrollWrap, host);
      modal.onCleanup(() => lenisCtrl?.destroy?.());
    },
  });
}

/**
 * Mở bài đăng lớp theo đường nhanh: nếu có tài liệu/đề đính kèm đã xuất bản thì vào thẳng,
 * ngược lại mở màn đọc thông báo lớp.
 */
export async function openClassPostDirect(post, subjectName = '') {
  if (!post) return false;
  const sb = window.KV_SB;
  if (!post.contribution_id || !sb) {
    openClassPostReader(post, subjectName);
    return true;
  }

  try {
    const { data, error } = await fetchAttachedContribution(sb, post.contribution_id);
    if (error || !data?.published_revision_id) {
      openClassPostReader(post, subjectName);
      return true;
    }

    await openAttachedItem(data, post, subjectName, {
      defaultQuizTitle: 'Bài tập lớp',
      defaultDocTitle: 'Bài giảng lớp',
      includeContextKind: true,
    });
    return true;
  } catch {
    openClassPostReader(post, subjectName);
    return true;
  }
}
