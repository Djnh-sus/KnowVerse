// src/features/content/quiz/quiz-submit.js — Chấm bài, gọi save_attempt, xử lý xóa nháp / đưa vào hàng đợi gửi lại khi mất mạng và làm mới cache.
import { translateError } from '../../../app/errors.js';
import { invalidateCache } from '../../../app/data-cache.js';
import { gradeAllQuestions, summarizeGradedItems } from './quiz-engine.js';
import { clearQuizDraft, enqueuePendingSubmit, isNetworkLikeError } from './quiz-autosave.js';
import { showToast } from '../../../ui/toast.js';

export function buildSaveAttemptPayload({
  gradedItems,
  score,
  source,
  contributionId,
  revisionId,
  resolvedLessonId,
  resolvedSubjectId,
  classPostId,
  timeLimitSec,
  durationSec,
  antiCheatSummary,
}) {
  const attemptSource = source === 'system_bank' ? 'system_bank' : source === 'set' ? 'set' : 'pool';
  const targetLid = resolvedLessonId || gradedItems[0]?.q?.__lessonId || null;
  const targetSid = resolvedSubjectId || null;
  const canPersist = Boolean(targetLid || targetSid || attemptSource === 'system_bank');

  if (!canPersist) return null;

  const pAttempt = {
    lesson_id: targetLid,
    subject_id: targetSid,
    source: attemptSource,
    contribution_id: attemptSource === 'set' ? contributionId : null,
    revision_id: attemptSource === 'set' ? revisionId : null,
    class_post_id: classPostId || null,
    score,
    time_limit_sec: timeLimitSec > 0 ? timeLimitSec : null,
    duration_sec: durationSec,
    tab_switch_count: antiCheatSummary?.count || 0,
    tab_switch_events: antiCheatSummary?.events || [],
    fast_answer_count: antiCheatSummary?.fastCount || 0,
    fast_answer_events: antiCheatSummary?.fastEvents || [],
  };

  const pAnswers = gradedItems.map((item) => {
    const qSource =
      item.q.question_source || (attemptSource === 'system_bank' ? 'system_bank' : 'contribution');
    const isSystemQ = qSource === 'system_bank';
    return {
      question_id: isSystemQ ? null : item.q.id,
      system_question_id: isSystemQ ? item.q.id : null,
      question_source: qSource,
      response: item.dbResponse,
      is_correct: item.is_correct,
      points: item.points,
    };
  });

  return { pAttempt, pAnswers };
}

export function invalidateAfterAttemptSaved(onAttemptSaved) {
  invalidateCache('', { namespace: 'study-bank-meta' });
  window.KnowVersePortal?.refreshAccountOverlay?.();
  onAttemptSaved?.();
}

/**
 * Chấm toàn bộ câu hỏi và gửi kết quả lên máy chủ.
 * - Thành công: xóa nháp, làm mới cache ngân hàng/tài khoản.
 * - Lỗi mạng: đưa payload vào hàng đợi cục bộ để gửi lại khi có mạng hoặc bấm thử lại.
 */
export async function submitQuizAttempt({
  sb,
  userId,
  scopeKey,
  title = '',
  questions,
  responses,
  source,
  contributionId = null,
  revisionId = null,
  resolvedLessonId = null,
  resolvedSubjectId = null,
  classPostId = null,
  timeLimitSec = 0,
  durationSec = 1,
  antiCheatSummary = null,
  onAttemptSaved = null,
}) {
  const gradedItems = gradeAllQuestions(questions, responses);
  const summary = summarizeGradedItems(gradedItems);
  const payload = buildSaveAttemptPayload({
    gradedItems,
    score: summary.score,
    source,
    contributionId,
    revisionId,
    resolvedLessonId,
    resolvedSubjectId,
    classPostId,
    timeLimitSec,
    durationSec,
    antiCheatSummary,
  });

  let saveErr = null;
  let pendingSubmitId = '';

  if (payload && sb) {
    try {
      const rpcRes = await sb.rpc('save_attempt', {
        p_attempt: payload.pAttempt,
        p_answers: payload.pAnswers,
      });
      saveErr = rpcRes.error || null;
    } catch (err) {
      saveErr = err;
    }

    if (saveErr) {
      console.error('[KV_QUIZ] Không lưu được lượt làm:', saveErr);
      if (isNetworkLikeError(saveErr)) {
        pendingSubmitId = enqueuePendingSubmit({
          userId,
          title,
          attempt: payload.pAttempt,
          answers: payload.pAnswers,
        });
        showToast('Mất kết nối mạng. Bài làm đã được lưu tạm để gửi lại.', 4200);
      } else {
        showToast(translateError(saveErr, 'Không lưu được kết quả bài làm.'));
      }
    } else {
      invalidateAfterAttemptSaved(onAttemptSaved);
    }
  }

  // Bài đã nộp xong (đã lên máy chủ hoặc đã vào hàng đợi retry) nên xóa nháp đang làm dở
  if (scopeKey) clearQuizDraft(userId, scopeKey);

  return {
    gradedItems,
    summary,
    durationSec,
    saveErr,
    pendingSubmitId,
  };
}
