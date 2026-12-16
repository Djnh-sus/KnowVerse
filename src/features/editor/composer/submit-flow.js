// src/features/editor/composer/submit-flow.js — Payload bài luyện tập, lưu nháp, gửi duyệt, chia sẻ & giao bài giáo viên dùng chung.
import { translateError } from '../../../app/errors.js';
import { buildShareUrl, copyTextToClipboard } from '../../../app/content-router.js';
import { triggerMailOutbox } from '../../../app/mail-trigger.js';
import { triggerPushOutbox } from '../../../app/push-client.js';
import { invalidateDataCache, loadForCurrentState } from '../../../app/study-data-adapter.js';
import { sanitizeDoc } from '../doc.js';
import { buildDraftMetaKey, createContributionOnServer } from '../contribution-helpers.js';
import { markdownToDoc } from '../markdown-bridge.js';
import { cleanHtmlToMarkdown } from '../../upload/html-cleaner.js';
import { validateContributionDraft } from '../validator.js';
import { callWithPasswordConfirm } from '../confirm-action.js';
import { saveTeacherClassPostRecords } from '../teacher-assign-panel.js';
import { showToast } from '../../../ui/toast.js';

export function buildQuizBodyPayload({
  title = '',
  questions = [],
  timeLimitSec = 0,
  sessionQuestionCount = null,
  typeQuotas = null,
  shuffleQuestions = true,
  shuffleOptions = true,
  fallbackTitle = 'Bộ đề',
} = {}) {
  const qsCount = Array.isArray(questions) ? questions.length : 0;
  const fixedCount =
    Number.isInteger(Number(sessionQuestionCount)) && Number(sessionQuestionCount) > 0
      ? Math.min(qsCount > 0 ? qsCount : 200, Math.floor(Number(sessionQuestionCount)))
      : null;
  const textTitle = String(title || '').trim() || fallbackTitle;
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: textTitle }] }],
    ...(Number(timeLimitSec) > 0 ? { time_limit_sec: Number(timeLimitSec) } : {}),
    ...(fixedCount ? { session_question_count: fixedCount } : {}),
    ...(fixedCount && typeQuotas ? { type_quotas: typeQuotas } : {}),
    shuffle_questions: Boolean(shuffleQuestions),
    shuffle_options: Boolean(shuffleOptions),
  };
}

export async function ensureContributionCreated({
  sb,
  state,
  has05b,
  resetDraftIdentityIfMetaChanged,
}) {
  resetDraftIdentityIfMetaChanged?.();
  if (state.createdContributionId && state.createdRevisionId) return true;
  if (!state.selectedSubject?.id) {
    showToast('Cần chọn môn học trước khi lưu.');
    return false;
  }
  const row = await createContributionOnServer(sb, {
    subjectId: state.selectedSubject.id,
    lessonId: state.selectedLessonId || null,
    kind: state.selectedKind,
    title: state.currentTitle.trim() || 'Bản nháp mới',
    scope: state.selectedScope,
    classId: state.selectedScope === 'class' ? state.selectedClassId : null,
    visibility: state.selectedVisibility,
    isClassAssignment: Boolean(state.isClassAssignment && state.attachMode === 'create'),
    has05b,
  });
  state.createdContributionId = row?.contribution_id || null;
  state.createdRevisionId = row?.revision_id || null;
  state.createdAccessCode = row?.access_code || null;
  state.createdMetaKey = buildDraftMetaKey({
    subjectId: state.selectedSubject.id,
    lessonId: state.selectedLessonId,
    kind: state.selectedKind,
    scope: state.selectedScope,
    classId: state.selectedClassId,
    visibility: state.selectedVisibility,
  });
  return Boolean(state.createdContributionId && state.createdRevisionId);
}

export async function saveDraftToServer({
  sb,
  state,
  has05b,
  resetDraftIdentityIfMetaChanged,
  computeEffectiveDraft,
  shareInfoChip = null,
  saveDraftBtn = null,
  syncUi = null,
  onDraftSaved = null,
  silent = false,
  showError = true,
  keepLocked = false,
}) {
  if (state.aiRunning) {
    if (showError) showToast('AI đang xử lý nội dung. Đợi xong hoặc tắt AI trước khi lưu.');
    return false;
  }
  if (state.saving || (state.submitting && !keepLocked)) {
    if (showError) showToast('Đang lưu bản nháp, đợi xong rồi bấm lại.');
    return false;
  }
  state.saving = true;
  if (saveDraftBtn) saveDraftBtn.disabled = true;
  try {
    const ok = await ensureContributionCreated({ sb, state, has05b, resetDraftIdentityIfMetaChanged });
    if (!ok) return false;

    const draft = computeEffectiveDraft();
    const val = validateContributionDraft(draft);
    const { error } = await sb.rpc('save_revision', {
      p_revision: state.createdRevisionId,
      p_title: state.currentTitle.trim() || 'Bản nháp chưa đặt tên',
      p_body: draft.body,
      p_validation: val.items,
      p_questions: state.selectedKind === 'quiz' ? draft.questions : [],
    });
    if (error) throw error;
    state.dirty = false;
    onDraftSaved?.();
    if (state.createdAccessCode && shareInfoChip) {
      shareInfoChip.hidden = false;
      shareInfoChip.textContent = `Mã bài: ${state.createdAccessCode}`;
    }
    if (!silent) showToast('Đã lưu bản nháp lên tài khoản.');
    return true;
  } catch (err) {
    if (showError || !silent) showToast(translateError(err), 4200);
    return false;
  } finally {
    state.saving = false;
    if (!keepLocked && !state.submitting) {
      syncUi?.();
    }
  }
}

export async function submitRevisionFlow({
  sb,
  revisionId,
  contributionId,
  visibility = 'scope',
  accessCode = null,
}) {
  const res = await callWithPasswordConfirm(() =>
    sb.rpc('submit_revision', { p_revision: revisionId })
  );
  if (res?.cancelled) {
    return { cancelled: true, autoApproved: false, accessCode };
  }
  if (res?.error) throw res.error;

  const { data: checkRow } = await sb
    .from('contributions')
    .select('id, published_revision_id, access_code')
    .eq('id', contributionId)
    .maybeSingle();

  const autoApproved = checkRow?.published_revision_id === revisionId;
  const resolvedCode = checkRow?.access_code || accessCode || null;
  if (!autoApproved) {
    triggerMailOutbox();
    triggerPushOutbox();
  }

  invalidateDataCache();
  loadForCurrentState({ force: true });
  window.KnowVersePortal?.refreshAccountOverlay?.();

  return {
    cancelled: false,
    autoApproved,
    accessCode: resolvedCode,
    visibility,
  };
}

export async function handleCopyShareLink({
  sb,
  state,
  saveDraft,
  copyLinkBtn,
  shareInfoChip,
  syncUi,
}) {
  if (state.aiRunning) {
    showToast('AI đang xử lý nội dung. Đợi xong hoặc tắt AI trước khi sao chép liên kết.');
    return;
  }
  if (state.saving || state.submitting) return;
  try {
    if (copyLinkBtn) copyLinkBtn.disabled = true;
    const ok = await saveDraft({ silent: true });
    if (!ok) return;
    if (state.selectedVisibility === 'unlisted' && !state.createdAccessCode) {
      const { data: codeRes } = await sb.rpc('set_contribution_visibility', {
        p_contribution: state.createdContributionId,
        p_visibility: 'unlisted',
      });
      if (codeRes) state.createdAccessCode = codeRes;
    }
    const url = state.createdAccessCode
      ? buildShareUrl(state.selectedKind, state.createdContributionId, { accessCode: state.createdAccessCode })
      : buildShareUrl(state.selectedKind, state.createdContributionId);
    const copied = await copyTextToClipboard(url);
    if (!copied) {
      showToast('Không sao chép được liên kết. Thử lại.');
      return;
    }
    if (state.createdAccessCode && shareInfoChip) {
      shareInfoChip.hidden = false;
      shareInfoChip.textContent = `Mã: ${state.createdAccessCode}`;
    }
    showToast(
      state.selectedVisibility === 'private'
        ? 'Đã sao chép liên kết (bài đang ở chế độ Riêng tư).'
        : state.createdAccessCode
          ? `Đã sao chép liên kết chia sẻ (Mã: ${state.createdAccessCode}).`
          : 'Đã sao chép liên kết bài viết.'
    );
  } catch (err) {
    showToast(translateError(err));
  } finally {
    syncUi?.();
  }
}

export async function submitTeacherAssignmentFlow({
  sb,
  state,
  ctx,
  titleInput,
  computeEffectiveDraft,
  refreshValidationAndButtons,
  saveDraft,
  teacherCtrl,
  syncUi,
  onSuccessClose,
}) {
  if (!state.currentTitle.trim()) {
    showToast('Cần nhập tiêu đề bài giao lớp.');
    titleInput?.focus();
    return;
  }
  if (state.attachMode === 'attach' && !state.attachedContributionId && !state.editClassPost?.id) {
    showToast('Hãy chọn một bộ đề đã duyệt để đính kèm.');
    return;
  }

  if (state.attachMode === 'create' && !state.editClassPost?.id && !state.submittedContributionId) {
    const draft = computeEffectiveDraft();
    const val = validateContributionDraft(draft);
    refreshValidationAndButtons();
    if (val.hasErrors) {
      showToast('Cần bổ sung các mục đang báo đỏ trước khi giao bài.');
      return;
    }
  }

  state.submitting = true;
  syncUi?.();
  try {
    let linkedContributionId = state.attachMode === 'attach' ? state.attachedContributionId || null : null;
    let bodyDoc =
      state.attachMode === 'notice'
        ? state.rawText.trim()
          ? markdownToDoc(cleanHtmlToMarkdown(state.rawText, { inline: false }))
          : state.currentDoc || sanitizeDoc(null)
        : state.currentDoc || (state.rawText.trim() ? markdownToDoc(state.rawText) : sanitizeDoc(null));

    if (state.attachMode === 'create' && !state.editClassPost?.id) {
      if (state.submittedContributionId) {
        linkedContributionId = state.submittedContributionId;
        bodyDoc = computeEffectiveDraft().body;
      } else {
        state.selectedScope = 'class';
        const primaryCid = Array.from(state.assignClassIds)[0] || state.selectedClassId;
        if (primaryCid) state.selectedClassId = primaryCid;

        const saved = await saveDraft({ silent: true, showError: true, keepLocked: true });
        if (!saved) return;

        const res = await callWithPasswordConfirm(() =>
          sb.rpc('submit_revision', { p_revision: state.createdRevisionId })
        );
        if (res?.cancelled) {
          state.dirty = true;
          return;
        }
        if (res?.error) throw res.error;
        linkedContributionId = state.createdContributionId;
        state.submittedContributionId = linkedContributionId;
        bodyDoc = computeEffectiveDraft().body;
      }
    }

    const postRes = await saveTeacherClassPostRecords({
      sb,
      state,
      bodyDoc,
      contributionId: linkedContributionId,
      excludeClassIds: state.assignedClassIdsDone,
    });

    for (const cid of postRes.succeededIds || []) {
      state.assignedClassIdsDone.add(cid);
    }

    if (postRes.updated || (postRes.succeededIds && postRes.succeededIds.length > 0)) {
      invalidateDataCache();
      loadForCurrentState({ force: true });
      window.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed'));
      ctx.onSaved?.();
      ctx.onSubmitted?.({ contributionId: linkedContributionId, autoApproved: true });
    }

    if (Array.isArray(postRes.failed) && postRes.failed.length > 0) {
      state.dirty = true;
      teacherCtrl?.sync?.();
      const firstReason = translateError(postRes.failed[0].error);
      if (postRes.succeededIds?.length > 0) {
        showToast(
          `Đã giao tới ${postRes.succeededIds.length} lớp, còn ${postRes.failed.length} lớp chưa giao được (${firstReason}). Bấm gửi lại để giao nốt các lớp lỗi.`,
          5200
        );
      } else {
        showToast(firstReason, 4200);
      }
      return;
    }

    showToast(
      postRes.updated
        ? 'Đã cập nhật bài giao lớp.'
        : `Đã giao bài tới ${state.assignedClassIdsDone.size || postRes.count} lớp.`,
      3600
    );
    state.dirty = false;
    onSuccessClose?.();
  } catch (err) {
    state.dirty = true;
    showToast(translateError(err), 4000);
  } finally {
    state.submitting = false;
    syncUi?.();
  }
}
