// src/features/content/reader/content-resolvers.js — Mở bài viết / bài giao lớp qua ID liên kết sâu hoặc mã chia sẻ.
import { translateError } from '../../../app/errors.js';
import { isMissingSchemaError } from '../../../app/capabilities.js';
import { buildContentRoutePath } from '../../../app/content-router.js';
import { openCenteredCodeEntryDialog } from '../code-entry-view.js';
import { showToast } from '../../../ui/toast.js';
import { openContributionReader } from './contribution-reader.js';
import { openClassPostDirect } from './class-post-reader.js';
import { openQuizSetLazy } from './quiz-launcher.js';

/** Tải bài giao lớp theo ID và mở trực tiếp (hoặc mở bài đọc lớp). */
export async function openClassPostById(postId) {
  const sb = window.KV_SB;
  const cleanId = String(postId || '').trim();
  if (!sb || !cleanId) return false;
  try {
    let res = await sb
      .from('class_posts')
      .select(
        'id, class_id, subject_id, author_id, kind, section, title, body, due_at, max_attempts, contribution_id, state, created_at, subjects(name)'
      )
      .eq('id', cleanId)
      .maybeSingle();
    if (res.error && isMissingSchemaError(res.error)) {
      res = await sb
        .from('class_posts')
        .select(
          'id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at, subjects(name)'
        )
        .eq('id', cleanId)
        .maybeSingle();
    }
    const { data, error } = res;
    if (error || !data) {
      window.__kvPendingDeepRoute = null;
      showToast(translateError(error, 'Không tìm thấy bài giao lớp hoặc bạn không có quyền xem.'));
      return false;
    }
    const subName = data.subjects?.name || '';
    return openClassPostDirect(data, subName);
  } catch (err) {
    showToast(translateError(err, 'Không mở được bài giao lớp này.'));
    return false;
  }
}

/** Tải bài đóng góp theo ID rồi tự rẽ sang màn làm đề (quiz) hoặc màn đọc bài. */
export async function openContributionById(contributionId, { preferQuiz = false } = {}) {
  const sb = window.KV_SB;
  const cleanId = String(contributionId || '').trim();
  if (!sb || !cleanId) return false;
  try {
    const { data, error } = await sb
      .from('contributions')
      .select(
        'id, subject_id, lesson_id, kind, author_id, published_revision_id, subjects!contributions_subject_id_fkey(name), lessons(title, subjects(name)), profiles!contributions_author_id_fkey(display_name), revisions!revisions_contribution_id_fkey(id, title)'
      )
      .eq('id', cleanId)
      .maybeSingle();
    if (error || !data) {
      window.__kvPendingDeepRoute = null;
      showToast(translateError(error, 'Không tìm thấy bài viết hoặc bạn không có quyền xem.'));
      return false;
    }
    const revs = Array.isArray(data.revisions) ? data.revisions : [];
    const pub = revs.find((r) => r.id === data.published_revision_id) || revs[0];
    const subjectName = data.subjects?.name || data.lessons?.subjects?.name || '';
    const lessonTitle = data.lessons?.title || '';
    const title = pub?.title || 'Bài viết';

    if (data.kind === 'quiz' || (!data.kind && preferQuiz)) {
      await openQuizSetLazy({
        title,
        subjectId: data.subject_id || null,
        subjectName,
        lessonId: data.lesson_id || null,
        lessonTitle,
        contributionId: data.id,
        revisionId: data.published_revision_id || pub?.id || null,
      });
    } else {
      openContributionReader(
        {
          contribution_id: data.id,
          revision_id: data.published_revision_id || pub?.id || null,
          subject_id: data.subject_id || null,
          author_id: data.author_id || null,
          author_name: data.profiles?.display_name || 'Ẩn danh',
          title,
          kind: data.kind,
        },
        {
          subjectId: data.subject_id || null,
          subjectName,
          lessonTitle,
          kind: data.kind,
        }
      );
    }
    return true;
  } catch (err) {
    showToast(translateError(err, 'Không mở được bài viết này.'));
    return false;
  }
}

/** Tra bài đóng góp bằng mã chia sẻ (access_code) rồi mở bộ đề hoặc bài đọc tương ứng. */
export async function openContributionByCode(rawCode) {
  const sb = window.KV_SB;
  const code = String(rawCode || '').trim().toUpperCase();
  if (!sb || !code) return false;
  try {
    const { data, error } = await sb.rpc('get_contribution_by_code', { p_code: code });
    if (error || !data) {
      window.__kvPendingDeepRoute = null;
      showToast(translateError(error, 'Mã bài không đúng hoặc không còn hiệu lực.'));
      return false;
    }
    if (data.kind === 'quiz') {
      window.__kvPendingDeepRoute = buildContentRoutePath('quiz', data.contribution_id);
      await openQuizSetLazy({
        title: data.title,
        subjectId: data.subject_id || null,
        subjectName: data.subject_name || '',
        lessonTitle: data.lesson_title || 'Chung của môn',
        lessonId: data.lesson_id || null,
        contributionId: data.contribution_id,
        revisionId: data.revision_id,
      });
    } else {
      window.__kvPendingDeepRoute = buildContentRoutePath('contribution', data.contribution_id);
      openContributionReader(
        {
          contribution_id: data.contribution_id,
          revision_id: data.revision_id,
          title: data.title,
          author_name: data.author_name,
          kind: data.kind,
        },
        {
          subjectId: data.subject_id || null,
          subjectName: data.subject_name || '',
          lessonTitle: data.lesson_title || 'Chung của môn',
          kind: data.kind,
        }
      );
    }
    return true;
  } catch (err) {
    showToast(translateError(err, 'Không mở được bài từ mã này.'));
    return false;
  }
}

/** Mở hộp thoại nhập mã chia sẻ bài viết. */
export function openContributionByCodeDialog() {
  openCenteredCodeEntryDialog({
    onSubmitCode: (code) => openContributionByCode(code),
  });
}
