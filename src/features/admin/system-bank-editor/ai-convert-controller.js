// src/features/admin/system-bank-editor/ai-convert-controller.js — Điều phối AI Quét nhanh / Quét sâu cho trình soạn bộ đề hệ thống.
import { MAX_TOTAL_CHARS } from '../../upload/file-extract.js';
import { computeQuizDiagnostics, detectAndParseJsonInput } from '../../upload/structure-scanner.js';
import { applyScanMarkersToQuiz, aiQuizResultsToQuestions } from '../../upload/ai-mapper.js';
import { runAiConvertChunks, batchJsonItemsForAi } from '../../editor/composer-tools.js';
import { createAiProgressBar } from '../../editor/composer/ai-progress-bar.js';
import { showToast } from '../../../ui/toast.js';

export function createSystemBankAiController({
  sb,
  subject,
  state,
  getElements,
  answerKeyCtrl,
  syncHeaderBusyState,
  syncManualGuardBanner,
  remountQuizBuilder,
  refreshStatusAndValidation,
}) {
  const aiProgress = createAiProgressBar();
  let aiAbortCtrl = null;
  let aiRunSeq = 0;

  function abortAiIfRunning(silent = true) {
    aiRunSeq += 1;
    if (aiAbortCtrl) {
      try {
        aiAbortCtrl.abort();
      } catch {
        // Bỏ qua
      }
      aiAbortCtrl = null;
    }
    if (state.aiRunning) {
      state.aiRunning = false;
      aiProgress.reset();
      if (!silent) showToast('Đã dừng quá trình xử lý AI.');
    }
  }

  async function handleRunAiConvert(chosenMode) {
    const { rawTextarea, titleInput } = getElements();
    const raw = (rawTextarea?.value || state.rawText || '').trim();
    const hasUploadedJsonItems = !raw && state.uploadedRawItemsByKey.size > 0;
    if (!raw && !hasUploadedJsonItems) {
      showToast('Tải tệp đề hoặc dán nội dung đề trước khi chạy AI.');
      return;
    }

    abortAiIfRunning(true);
    const runSeq = ++aiRunSeq;
    const abortCtrl = new AbortController();
    aiAbortCtrl = abortCtrl;
    state.aiRunning = true;
    syncHeaderBusyState();

    const customChunks = hasUploadedJsonItems
      ? batchJsonItemsForAi(Array.from(state.uploadedRawItemsByKey.values()), 3600)
      : null;
    const isJsonRaw =
      hasUploadedJsonItems ||
      (raw.length > 1 && (raw[0] === '{' || raw[0] === '[') && detectAndParseJsonInput(raw, 'quiz').matched);
    const effectiveMode = isJsonRaw ? 'format' : chosenMode === 'format' ? 'format' : 'scan';

    let chunkRes = null;
    try {
      chunkRes = await runAiConvertChunks({
        sb,
        rawText: customChunks ? '' : raw.slice(0, MAX_TOTAL_CHARS),
        customChunks,
        selectedKind: 'quiz',
        selectedSubject: subject,
        lessonTitle: '',
        aiMode: effectiveMode,
        abortCtrl,
        onProgress: (cur, total, _pct, meta) => {
          if (runSeq !== aiRunSeq) return;
          const lbl =
            effectiveMode === 'format'
              ? total > 1
                ? `Đang quét sâu phần ${cur}/${total}...`
                : 'Đang quét sâu & chuẩn hóa công thức...'
              : total > 1
                ? `Đang quét nhanh phần ${cur}/${total}...`
                : 'Đang quét cấu trúc câu hỏi...';
          aiProgress.update(lbl, cur, total, meta);
        },
      });
    } finally {
      if (runSeq === aiRunSeq) {
        state.aiRunning = false;
        aiAbortCtrl = null;
        aiProgress.reset();
        syncHeaderBusyState();
      }
    }

    if (!chunkRes || chunkRes.aborted || runSeq !== aiRunSeq) return;
    if (chunkRes.missingAuth) {
      showToast('Phiên đăng nhập hết hạn, hãy đăng nhập lại.');
      return;
    }
    if (!chunkRes.okResults?.length) {
      showToast(chunkRes.failed?.[0] ? `AI xử lý lỗi: ${chunkRes.failed[0]}` : 'AI không tách được câu hỏi.');
      return;
    }

    const mapped =
      chunkRes.mode === 'scan'
        ? applyScanMarkersToQuiz(chunkRes.okEntries, {
            externalAnswerKey: chunkRes.externalAnswerKey,
            externalExplainKey: chunkRes.externalExplainKey,
            hasExplicitKeyHeading: chunkRes.hasExplicitKeyHeading,
          })
        : aiQuizResultsToQuestions(chunkRes.okResults, {
            externalAnswerKey: chunkRes.externalAnswerKey,
            externalExplainKey: chunkRes.externalExplainKey,
            sourceUnitsByKey: chunkRes.sourceUnitsByKey,
            rawJsonItemsByKey: state.uploadedRawItemsByKey.size > 0 ? state.uploadedRawItemsByKey : undefined,
          });

    if (!state.title.trim() && mapped.title) {
      state.title = mapped.title;
      if (titleInput) titleInput.value = state.title;
    }

    let nextQs = Array.isArray(mapped.questions) ? mapped.questions : [];
    // Giữ lại tệp đáp án riêng nếu Admin đã nạp trước khi bấm AI
    if (answerKeyCtrl.hasActiveKey() && nextQs.length > 0) {
      nextQs = answerKeyCtrl.applyToQuestions(nextQs, { takeSnapshot: true });
      answerKeyCtrl.renderBanner();
    }

    state.questions = nextQs;
    state.quizManuallyEdited = false;
    state.pendingRawQuizRescan = false;
    state.dirty = true;
    syncManualGuardBanner?.();
    remountQuizBuilder();
    refreshStatusAndValidation();

    const diag = computeQuizDiagnostics(state.questions);
    showToast(
      diag.missingAnswerCount > 0
        ? `AI xử lý xong ${state.questions.length} câu (${diag.missingAnswerCount} câu thiếu đáp án).`
        : `AI xử lý xong ${state.questions.length} câu (đủ đáp án).`,
      3800
    );
  }

  return {
    progressElement: aiProgress.element,
    resetProgress: () => aiProgress.reset(),
    abortAiIfRunning,
    handleRunAiConvert,
  };
}
