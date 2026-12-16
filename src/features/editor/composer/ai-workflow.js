// src/features/editor/composer/ai-workflow.js — Điều phối AI Quét nhanh / Quét sâu, sửa câu lỗi mục tiêu và quản lý AbortController/runSeq.
import { docToMarkdown } from '../markdown-bridge.js';
import {
  aiBlocksToTipTapDoc,
  aiQuizResultsToQuestions,
  applyScanMarkersToDoc,
  applyScanMarkersToQuiz,
} from '../../upload/ai-mapper.js';
import {
  detectAndParseJsonInput,
  computeQuizDiagnostics,
  isQuestionMissingAnswer,
  wrapQuestionsForAi,
} from '../../upload/structure-scanner.js';
import { parseRawQuizDetailed } from '../editor-helpers.js';
import { batchJsonItemsForAi, runAiConvertChunks } from '../composer-tools.js';
import { showToast } from '../../../ui/toast.js';
import { extractImportDiagnostics } from './import-diagnostics.js';

function normalizeStemForMatch(docObj) {
  return docToMarkdown(docObj || { type: 'doc', content: [] })
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\u1ef9]+/gi, ' ')
    .trim()
    .slice(0, 90);
}

function buildTargetedRepairChunks(questions, uploadedRawItemsByKey) {
  const failingIndices = [];
  const failingRawPayload = [];

  questions.forEach((q, idx) => {
    if (isQuestionMissingAnswer(q)) {
      const rawItem = uploadedRawItemsByKey.get(q.question_key);
      if (rawItem) {
        failingIndices.push(idx);
        failingRawPayload.push(rawItem);
      }
    }
  });

  const maxRepairChunkChars = 3600;
  const jsonChunks = [];
  const chunkTargetIndices = [];
  let batchItems = [];
  let batchIndices = [];
  let batchLen = 0;

  for (let k = 0; k < failingRawPayload.length; k += 1) {
    const item = failingRawPayload[k];
    const targetIdx = failingIndices[k];
    const targetKey = questions[targetIdx]?.question_key || `q_${targetIdx}`;
    const wrappedItem = { idx: targetIdx + 1, key: targetKey, payload: item };
    const serialized = wrapQuestionsForAi([wrappedItem]);
    if (!serialized) continue;
    if (batchItems.length > 0 && batchLen + serialized.length + 2 > maxRepairChunkChars) {
      jsonChunks.push(wrapQuestionsForAi(batchItems));
      chunkTargetIndices.push(batchIndices);
      batchItems = [];
      batchIndices = [];
      batchLen = 0;
    }
    if (serialized.length > maxRepairChunkChars) {
      // Không cắt ngang JSON hay làm mất thẻ đóng <<</KV_Q>>> — giữ nguyên câu đó thành 1 lô riêng
      if (typeof item === 'string' && serialized.length > 15000) {
        jsonChunks.push(wrapQuestionsForAi([{ idx: targetIdx + 1, key: targetKey, text: item.slice(0, 14500) }]));
      } else {
        jsonChunks.push(serialized);
      }
      chunkTargetIndices.push([targetIdx]);
    } else {
      batchItems.push(wrappedItem);
      batchIndices.push(targetIdx);
      batchLen += serialized.length + 2;
    }
  }
  if (batchItems.length > 0) {
    jsonChunks.push(wrapQuestionsForAi(batchItems));
    chunkTargetIndices.push(batchIndices);
  }

  return { failingIndices, failingRawPayload, jsonChunks, chunkTargetIndices };
}

export function createAiWorkflowController({
  sb,
  state,
  titleInput,
  rawTextarea,
  aiProgress,
  answerKeyCtrl,
  autosaveCtrl,
  getCurrentLessonObj,
  setAbortCtrl,
  refreshAiLabel,
  syncAiRowState,
  syncManualGuardBanner,
  updateRawCharInfo,
  rebuildPreviewContent,
  refreshValidationAndButtons,
}) {
  let activeAiAbortCtrl = null;
  let aiRunSeq = 0;

  const setActiveAbort = (ctrl) => {
    activeAiAbortCtrl = ctrl;
    setAbortCtrl?.(ctrl);
  };

  function hasAiInputSource() {
    return Boolean(
      state.rawText.trim().length > 0 ||
        state.uploadedRawSource.trim().length > 0 ||
        state.uploadedRawItemsByKey.size > 0
    );
  }

  function cancelActiveAiRun({ showNotice = false } = {}) {
    const wasRunning = Boolean(state.aiRunning);
    aiRunSeq += 1;
    if (activeAiAbortCtrl) {
      const prev = activeAiAbortCtrl;
      activeAiAbortCtrl = null;
      setAbortCtrl?.(null);
      try {
        prev.abort();
      } catch {
        // Bỏ qua
      }
    }
    if (wasRunning) {
      state.aiRunning = false;
      aiProgress.reset();
      syncAiRowState();
      refreshValidationAndButtons();
      if (showNotice) showToast('Đã dừng quá trình AI đang chạy vì nội dung vừa thay đổi.');
    }
  }

  const handleQuota = (q) => {
    state.quotaData = {
      ...(state.quotaData || {}),
      ai_used: q.used,
      ai_limit: q.limit,
      ai_unlimited: Boolean(q.unlimited),
    };
    refreshAiLabel();
  };

  async function runTargetedAiRepair() {
    if (state.selectedKind !== 'quiz') return runAiConvertNow();
    const { failingIndices, failingRawPayload, jsonChunks, chunkTargetIndices } = buildTargetedRepairChunks(
      state.currentQuestions,
      state.uploadedRawItemsByKey
    );
    if (!failingRawPayload.length) return runAiConvertNow();

    cancelActiveAiRun();
    const runSeq = ++aiRunSeq;
    const abortCtrl = new AbortController();
    setActiveAbort(abortCtrl);
    state.aiRunning = true;
    state.aiPickerOpen = false;
    syncAiRowState();
    aiProgress.show();

    let chunkRes = null;
    try {
      chunkRes = await runAiConvertChunks({
        sb,
        rawText: '',
        customChunks: jsonChunks,
        selectedKind: 'quiz',
        selectedSubject: state.selectedSubject,
        lessonTitle: getCurrentLessonObj()?.title,
        aiMode: 'format',
        externalAnswerKey: state.externalAnswerKey,
        externalExplainKey: state.externalExplainKey,
        abortCtrl,
        onProgress: (cur, total, _pct, meta) => {
          if (runSeq !== aiRunSeq) return;
          const label =
            total > 1
              ? `Đang kiểm tra ${failingRawPayload.length} câu còn thiếu (phần ${cur}/${total})...`
              : `Đang kiểm tra ${failingRawPayload.length} câu còn thiếu...`;
          aiProgress.update(label, cur, total, meta);
        },
        onQuota: handleQuota,
      });

      if (!chunkRes.aborted && runSeq === aiRunSeq && chunkRes.okResults.length > 0 && aiProgress.getSegmentCount() > 1) {
        await new Promise((r) => setTimeout(r, 180));
      }
    } finally {
      if (runSeq === aiRunSeq) {
        aiProgress.reset();
        state.aiRunning = false;
        setActiveAbort(null);
        syncAiRowState();
      }
    }

    if (!chunkRes || chunkRes.aborted || runSeq !== aiRunSeq || state.selectedKind !== 'quiz') return false;
    if (chunkRes.missingAuth) {
      showToast('Phiên đăng nhập hết hạn, hãy đăng nhập lại.');
      return false;
    }
    if (!chunkRes.okResults.length) {
      state.aiPickerOpen = true;
      syncAiRowState();
      showToast(chunkRes.failed[0] ? `AI kiểm tra lỗi: ${chunkRes.failed[0]}` : 'AI chưa bổ sung được các câu còn thiếu.');
      return false;
    }

    let fixedCount = 0;
    for (const entry of chunkRes.okEntries || []) {
      const targetGroup = chunkTargetIndices[entry.chunkIndex];
      if (!Array.isArray(targetGroup) || !targetGroup.length) continue;
      const repairedChunk =
        aiQuizResultsToQuestions([entry.result], { rawJsonItemsByKey: state.uploadedRawItemsByKey }).questions || [];
      const keyToTargetIdx = new Map();
      const stemToTargetIdx = new Map();
      for (const tIdx of targetGroup) {
        const curQ = state.currentQuestions[tIdx];
        if (curQ?.question_key) keyToTargetIdx.set(curQ.question_key, tIdx);
        const st = normalizeStemForMatch(curQ?.content);
        if (st && !stemToTargetIdx.has(st)) stemToTargetIdx.set(st, tIdx);
      }

      const usedTargets = new Set();
      for (let i = 0; i < repairedChunk.length; i += 1) {
        const rep = repairedChunk[i];
        let matchedIdx = null;
        if (rep.question_key && keyToTargetIdx.has(rep.question_key)) {
          matchedIdx = keyToTargetIdx.get(rep.question_key);
        } else {
          const repStem = normalizeStemForMatch(rep.content);
          if (repStem && stemToTargetIdx.has(repStem)) matchedIdx = stemToTargetIdx.get(repStem);
          else if (repairedChunk.length === targetGroup.length) matchedIdx = targetGroup[i];
        }
        if (matchedIdx == null || usedTargets.has(matchedIdx)) continue;
        usedTargets.add(matchedIdx);
        const keepKey = state.currentQuestions[matchedIdx]?.question_key;
        state.currentQuestions[matchedIdx] = { ...rep, question_key: keepKey || rep.question_key };
        fixedCount += 1;
      }
    }

    state.aiLastMode = 'scan';
    state.aiRanForCurrentText = true;
    state.quizManuallyEdited = false;
    state.pendingRawQuizRescan = false;
    state.dirty = true;
    syncManualGuardBanner?.();
    rebuildPreviewContent(true);
    syncAiRowState();
    autosaveCtrl?.scheduleSave();
    showToast(
      fixedCount > 0
        ? `AI đã kiểm tra và cập nhật ${fixedCount}/${failingIndices.length} câu còn thiếu.`
        : 'AI đã kiểm tra xong, hãy rà lại các câu còn báo đỏ bên dưới.',
      4000
    );
    return fixedCount > 0;
  }

  async function handleChooseAiMode(chosenMode, { forceAi = false } = {}) {
    if (state.aiRunning) return false;
    if (!hasAiInputSource()) {
      showToast('Hãy nhập nội dung hoặc tải tệp lên trước khi quét.');
      return false;
    }

    const mode = chosenMode === 'format' ? 'format' : 'scan';
    state.aiMode = mode;
    state.aiPickerOpen = false;
    updateRawCharInfo();

    if (
      mode === 'scan' &&
      state.selectedKind === 'quiz' &&
      state.uploadedRawItemsByKey.size > 0 &&
      state.currentQuestions.some((q) => isQuestionMissingAnswer(q))
    ) {
      return runTargetedAiRepair();
    }

    const raw = (state.rawText || state.uploadedRawSource || '').trim();
    const hasUploadedJsonItems =
      state.selectedKind === 'quiz' && !state.rawText.trim() && state.uploadedRawItemsByKey.size > 0;

    if (mode === 'scan' && !forceAi && state.selectedKind === 'quiz' && !hasUploadedJsonItems && raw) {
      const localRes = parseRawQuizDetailed(raw);
      const localQs = answerKeyCtrl.hasActiveKey()
        ? answerKeyCtrl.applyToQuestions(localRes.questions, { takeSnapshot: true })
        : localRes.questions;
      const diag = computeQuizDiagnostics(localQs);
      const isCleanLocal =
        localQs.length >= 2 &&
        (localRes.diagnostics?.confidence === 'high' || answerKeyCtrl.hasActiveKey()) &&
        diag?.missingAnswerCount === 0 &&
        diag?.oversizedOptionCount === 0;
      if (isCleanLocal && state.aiLastMode !== 'scan') {
        state.importDiagnostics = extractImportDiagnostics(
          { mathtypeWarnings: state.importDiagnostics?.mathtypeWarnings },
          localRes
        );
        state.currentQuestions = localQs;
        if (!state.currentTitle.trim() && localRes.title) {
          state.currentTitle = localRes.title;
          titleInput.value = state.currentTitle;
        }
        state.aiLastMode = 'scan';
        state.aiRanForCurrentText = true;
        state.quizManuallyEdited = false;
        state.pendingRawQuizRescan = false;
        state.dirty = true;
        syncManualGuardBanner?.();
        rebuildPreviewContent(true);
        syncAiRowState();
        autosaveCtrl?.scheduleSave();
        showToast(
          `Đã quét nhanh ${localQs.length} câu (đủ 100% đáp án · 0 lượt AI). Bấm lại Bật nếu muốn AI kiểm tra thêm.`,
          4200
        );
        return true;
      }
    }

    return runAiConvertNow(mode);
  }

  async function runAiConvertNow(explicitMode = null) {
    const hasUploadedJsonItems =
      state.selectedKind === 'quiz' && !state.rawText.trim() && state.uploadedRawItemsByKey.size > 0;
    const raw = (state.rawText || state.uploadedRawSource || '').trim();
    if (!hasUploadedJsonItems && (!raw || state.selectedKind === 'artifact')) return false;

    const chosenMode = explicitMode === 'format' || explicitMode === 'scan' ? explicitMode : state.aiMode;
    const customChunks = hasUploadedJsonItems
      ? batchJsonItemsForAi(Array.from(state.uploadedRawItemsByKey.values()), 3600)
      : null;
    const isRawJson =
      hasUploadedJsonItems ||
      (raw.length > 1 && (raw[0] === '{' || raw[0] === '[') && detectAndParseJsonInput(raw, state.selectedKind).matched);
    const effectiveAiMode = isRawJson ? 'format' : chosenMode;

    cancelActiveAiRun();
    const runSeq = ++aiRunSeq;
    const targetKind = state.selectedKind;
    const abortCtrl = new AbortController();
    setActiveAbort(abortCtrl);
    state.aiRunning = true;
    state.aiPickerOpen = false;
    syncAiRowState();
    aiProgress.show();

    let chunkRes;
    try {
      chunkRes = await runAiConvertChunks({
        sb,
        rawText: customChunks ? '' : raw,
        customChunks,
        selectedKind: targetKind,
        selectedSubject: state.selectedSubject,
        lessonTitle: getCurrentLessonObj()?.title,
        aiMode: effectiveAiMode,
        externalAnswerKey: targetKind === 'quiz' ? state.externalAnswerKey : null,
        externalExplainKey: targetKind === 'quiz' ? state.externalExplainKey : null,
        abortCtrl,
        onProgress: (cur, total, _pct, meta) => {
          if (runSeq !== aiRunSeq) return;
          const label =
            effectiveAiMode === 'format'
              ? total > 1
                ? `Đang chuẩn hóa phần ${cur}/${total}...`
                : 'Đang chuẩn hóa nội dung...'
              : total > 1
                ? `Đang quét cấu trúc phần ${cur}/${total}...`
                : 'Đang quét cấu trúc tài liệu...';
          aiProgress.update(label, cur, total, meta);
        },
        onQuota: handleQuota,
      });

      if (!chunkRes.aborted && runSeq === aiRunSeq && chunkRes.okResults.length > 0 && aiProgress.getSegmentCount() > 1) {
        await new Promise((r) => setTimeout(r, 180));
      }
    } finally {
      if (runSeq === aiRunSeq) {
        aiProgress.reset();
        state.aiRunning = false;
        setActiveAbort(null);
        syncAiRowState();
      }
    }

    const {
      okEntries,
      okResults,
      mode,
      failed,
      missingAuth,
      truncatedChars,
      aborted,
      externalAnswerKey,
      externalExplainKey,
      hasExplicitKeyHeading,
      sourceUnitsByKey,
    } = chunkRes;

    if (aborted || runSeq !== aiRunSeq || state.selectedKind !== targetKind) return false;
    if (missingAuth) {
      showToast('Phiên đăng nhập hết hạn, hãy đăng nhập lại.');
      return false;
    }
    if (!okResults.length) {
      state.aiPickerOpen = true;
      syncAiRowState();
      showToast(failed[0] ? `AI xử lý lỗi: ${failed[0]}` : 'Chuyển đổi AI không thành công.');
      return false;
    }

    let missingCount = 0;
    if (state.selectedKind === 'quiz') {
      const mapped =
        mode === 'scan'
          ? applyScanMarkersToQuiz(okEntries, { externalAnswerKey, externalExplainKey, hasExplicitKeyHeading })
          : aiQuizResultsToQuestions(okResults, {
              externalAnswerKey,
              externalExplainKey,
              sourceUnitsByKey,
              rawJsonItemsByKey: state.uploadedRawItemsByKey.size > 0 ? state.uploadedRawItemsByKey : undefined,
            });
      if (!state.currentTitle.trim() && mapped.title) {
        state.currentTitle = mapped.title;
        titleInput.value = state.currentTitle;
      }
      if (answerKeyCtrl.hasActiveKey()) {
        state.currentQuestions = answerKeyCtrl.applyToQuestions(mapped.questions, { takeSnapshot: true });
        missingCount =
          state.answerMergeStats?.missingAfterCount ?? computeQuizDiagnostics(state.currentQuestions).missingAnswerCount;
      } else {
        state.currentQuestions = mapped.questions;
        missingCount = mapped.unknownAnswerCount || 0;
      }
      state.quizManuallyEdited = false;
      state.pendingRawQuizRescan = false;
      syncManualGuardBanner?.();
    } else {
      const mapped = mode === 'scan' ? applyScanMarkersToDoc(okEntries) : aiBlocksToTipTapDoc(okResults);
      if (!state.currentTitle.trim() && mapped.title) {
        state.currentTitle = mapped.title;
        titleInput.value = state.currentTitle;
      }
      state.currentDoc = mapped.doc;
      if (mapped.markdown) {
        state.rawText = mapped.markdown;
        rawTextarea.value = mapped.markdown;
        if (state.selectedKind === 'summary') state.summaryRawCache = mapped.markdown;
        updateRawCharInfo();
      }
    }

    state.aiLastMode = chosenMode;
    state.aiRanForCurrentText = true;
    state.dirty = true;
    rebuildPreviewContent(state.selectedKind === 'quiz');
    syncAiRowState();
    autosaveCtrl?.scheduleSave();

    const extraNotes = [];
    if (missingCount > 0) extraNotes.push(`${missingCount} câu chưa có đáp án`);
    if (truncatedChars > 0) extraNotes.push(`đã cắt bớt ${truncatedChars.toLocaleString('vi-VN')} ký tự vượt giới hạn 60.000`);
    if (failed.length) extraNotes.push(`${failed.length} phần chưa xử lý được`);

    showToast(
      extraNotes.length
        ? `AI đã xử lý xong (${extraNotes.join(' · ')}). Hãy kiểm tra lại bên dưới.`
        : chosenMode === 'format'
          ? 'Đã quét sâu & chuẩn hóa xong! Hãy kiểm tra ở khung xem trước bên dưới.'
          : 'Đã quét nhanh xong! Hãy kiểm tra ở khung xem trước bên dưới.',
      4000
    );
    return true;
  }

  return {
    hasAiInputSource,
    cancelActiveAiRun,
    handleChooseAiMode,
    runTargetedAiRepair,
    runAiConvertNow,
  };
}
