// src/features/editor/composer/file-import-flow.js — Nạp tệp, hướng dẫn định dạng .pdf/.doc, nhận diện JSON dán & quét văn bản thô.
import { markdownToDoc } from '../markdown-bridge.js';
import { extractFromFile } from '../../upload/file-extract.js';
import {
  detectAndParseJsonInput,
  shouldRecommendAiScan,
  computeQuizDiagnostics,
} from '../../upload/structure-scanner.js';
import { cleanHtmlToMarkdown } from '../../upload/html-cleaner.js';
import { parseRawQuizDetailed } from '../editor-helpers.js';
import { showToast } from '../../../ui/toast.js';
import { extractImportDiagnostics } from './import-diagnostics.js';

/**
 * Kiểm tra tệp .pdf hoặc .doc cũ chưa hỗ trợ trực tiếp và trả về hướng dẫn rõ ràng cho người dùng.
 */
export function getUnsupportedOfficeHint(file) {
  if (!file) return null;
  const name = String(file.name || '').trim().toLowerCase();
  const type = String(file.type || '').trim().toLowerCase();
  if (name.endsWith('.pdf') || type === 'application/pdf') {
    return 'Chưa hỗ trợ đọc trực tiếp tệp .pdf. Hãy đổi tệp sang .docx hoặc sao chép chữ từ PDF rồi dán vào khung nhập.';
  }
  if ((name.endsWith('.doc') && !name.endsWith('.docx')) || type === 'application/msword') {
    return 'Chưa hỗ trợ định dạng .doc cũ. Hãy mở bằng Word rồi lưu lại sang .docx, hoặc sao chép nội dung dán vào khung nhập.';
  }
  return null;
}

export async function handleImportedFile(deps, file) {
  if (!file) return;
  const {
    ctx,
    lockedFromContext,
    state,
    uploadBar,
    titleInput,
    rawTextarea,
    teacherCtrl,
    answerKeyCtrl,
    autosaveCtrl,
    cancelActiveAiRun,
    resetDraftIdentityIfMetaChanged,
    syncKindUI,
    syncAiRowState,
    syncImportNoticeBanner,
    syncManualGuardBanner,
    updateRawCharInfo,
    rebuildPreviewContent,
  } = deps;

  const unsupportedHint = getUnsupportedOfficeHint(file);
  if (unsupportedHint) {
    state.unsupportedFileNotice = unsupportedHint;
    syncImportNoticeBanner();
    showToast(unsupportedHint, 5200);
    return;
  }

  state.unsupportedFileNotice = '';
  cancelActiveAiRun({ showNotice: true });

  const prevUploadText = uploadBar.textContent;
  uploadBar.textContent = `Đang đọc tệp: ${file.name}...`;
  try {
    const out = await extractFromFile(file, state.selectedKind, {
      onImageProgress: ({ done, total }) => {
        if (total > 0) {
          uploadBar.textContent = `Đang tải hình ảnh (${done}/${total}) · ${file.name}`;
        }
      },
    });
    const imgSuffix = out.uploadedImageCount > 0 ? ` · ${out.uploadedImageCount} ảnh` : '';
    uploadBar.textContent = `Đã chọn: ${file.name}${imgSuffix} (Bấm để đổi tệp khác)`;
    if (!state.currentTitle.trim() && out.title) {
      state.currentTitle = out.title;
      titleInput.value = state.currentTitle;
    }

    if (out.mode === 'artifact') {
      if (state.selectedKind !== 'artifact') state.summaryRawCache = rawTextarea.value;
      state.selectedKind = 'artifact';
      state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] };
      state.rawText = out.html;
      state.artifactRawCache = out.html;
      rawTextarea.value = out.html;
      state.currentHtml = out.html;
      state.aiRanForCurrentText = true;
      state.dirty = true;
      resetDraftIdentityIfMetaChanged();
      syncKindUI();
      autosaveCtrl?.scheduleSave();
      showToast('Đã nạp tệp HTML tương tác vào khung xem trước.');
      return;
    }

    if (out.mode === 'direct_doc') {
      state.currentDoc = out.doc;
      state.importDiagnostics = extractImportDiagnostics(out);
      state.aiRanForCurrentText = true;
      state.dirty = true;
      rebuildPreviewContent(false);
      autosaveCtrl?.scheduleSave();
      showToast('Đã nạp nội dung bài viết vào khung xem trước.');
      return;
    }

    if (out.mode === 'direct_quiz') {
      if (
        ctx.teacherResourceMode ||
        (lockedFromContext && state.selectedKind !== 'quiz') ||
        (state.isClassAssignment && state.attachMode === 'notice')
      ) {
        showToast('Tệp này chứa câu hỏi Luyện tập, hãy mở ở mục Luyện tập để nạp.');
        return;
      }
      state.selectedKind = 'quiz';
      state.rawText = '';
      rawTextarea.value = '';
      state.quizManuallyEdited = false;
      state.pendingRawQuizRescan = false;
      syncManualGuardBanner?.();
      state.importDiagnostics = extractImportDiagnostics(out);
      const importedQs = out.questions || [];
      state.currentQuestions = answerKeyCtrl.hasActiveKey()
        ? answerKeyCtrl.applyToQuestions(importedQs, { takeSnapshot: true })
        : importedQs;
      state.uploadedRawSource = out.rawText || '';
      state.uploadedRawItemsByKey.clear();
      (out.rawItems || []).forEach((rawItem, idx) => {
        const q = state.currentQuestions[idx];
        if (q?.question_key) state.uploadedRawItemsByKey.set(q.question_key, rawItem);
      });
      const diag = computeQuizDiagnostics(state.currentQuestions);
      state.aiLastMode = null;
      state.aiRanForCurrentText = diag.missingAnswerCount === 0;
      state.dirty = true;
      if (state.aiEnabled) state.aiPickerOpen = diag.missingAnswerCount > 0;
      resetDraftIdentityIfMetaChanged();
      if (state.isClassAssignment && !state.editClassPost?.id && state.attachMode === 'create') {
        teacherCtrl?.setSection?.('tu-luyen');
      }
      syncKindUI();
      autosaveCtrl?.scheduleSave();
      if (diag.missingAnswerCount > 0) {
        showToast(
          state.aiEnabled
            ? `Đã nạp ${state.currentQuestions.length} câu (${diag.missingAnswerCount} câu thiếu đáp án). Chọn Quét nhanh hoặc nhập tệp đáp án riêng.`
            : `Đã nạp ${state.currentQuestions.length} câu (${diag.missingAnswerCount} câu thiếu đáp án — có thể nhập tệp đáp án riêng hoặc bật AI).`,
          4200
        );
      } else {
        showToast(`Đã nạp thẳng ${state.currentQuestions.length} câu hỏi (đủ đáp án).`);
      }
      return;
    }

    state.rawText = out.text || '';
    state.uploadedRawSource = state.rawText;
    state.uploadedRawItemsByKey.clear();
    if (state.selectedKind === 'summary') state.summaryRawCache = state.rawText;
    rawTextarea.value = state.rawText;
    state.aiLastMode = null;
    state.aiRanForCurrentText = false;
    state.quizManuallyEdited = false;
    state.pendingRawQuizRescan = false;
    syncManualGuardBanner?.();
    state.dirty = true;
    updateRawCharInfo();

    if (state.selectedKind === 'quiz') {
      const detailed = parseRawQuizDetailed(state.rawText, {
        tables: out.tables,
        mathtypeWarnings: out.mathtypeWarnings,
      });
      state.importDiagnostics = extractImportDiagnostics(out, detailed);
      state.currentQuestions = answerKeyCtrl.hasActiveKey()
        ? answerKeyCtrl.applyToQuestions(detailed.questions, { takeSnapshot: true })
        : detailed.questions;
      const postDiag = computeQuizDiagnostics(state.currentQuestions);
      if (state.aiEnabled) state.aiPickerOpen = true;
      syncAiRowState();
      rebuildPreviewContent(false);
      autosaveCtrl?.scheduleSave();
      const rec = shouldRecommendAiScan(
        { questions: state.currentQuestions, diagnostics: postDiag },
        state.rawText,
        'quiz'
      );
      if (state.aiEnabled) {
        showToast(
          `Đã quét sẵn ${state.currentQuestions.length} câu từ "${file.name}"${postDiag.missingAnswerCount ? ` (${postDiag.missingAnswerCount} câu thiếu đáp án)` : ''}. Chọn Quét nhanh hoặc Quét sâu để AI xử lý.`,
          4000
        );
      } else if (rec.recommended) {
        showToast(rec.reason, 4200);
      } else {
        showToast(
          `Đã quét ${state.currentQuestions.length} câu hỏi từ "${file.name}"${postDiag.missingAnswerCount ? ` (${postDiag.missingAnswerCount} câu chưa có đáp án)` : ''}.`,
          3600
        );
      }
      return;
    }

    state.importDiagnostics = extractImportDiagnostics(out);
    state.currentDoc = markdownToDoc(cleanHtmlToMarkdown(state.rawText, { inline: false }));
    if (state.aiEnabled && !out.hasInteractiveTags) state.aiPickerOpen = true;
    syncAiRowState();
    rebuildPreviewContent(false);
    autosaveCtrl?.scheduleSave();

    if (out.hasInteractiveTags && !state.rawText.trim()) {
      showToast(
        'Tệp .html này là trang tương tác có mã chạy riêng. Mở mục Tóm tắt (chế độ HTML) để giữ nguyên giao diện.',
        5000
      );
    } else {
      showToast(
        out.hasInteractiveTags
          ? `Đã trích phần chữ từ "${file.name}". Muốn giữ nguyên giao diện tương tác, mở mục Tóm tắt (chế độ HTML).`
          : state.aiEnabled
            ? `Đã trích chữ từ "${file.name}". Chọn Quét nhanh hoặc Quét sâu để AI xử lý.`
            : `Đã trích chữ từ "${file.name}" và dựng xem trước.`,
        out.hasInteractiveTags ? 4800 : 3200
      );
    }
  } catch (err) {
    uploadBar.textContent = prevUploadText;
    showToast(err?.message || 'Không đọc được tệp.');
  }
}

export function applyRawQuizRescanNow(deps) {
  const { state, answerKeyCtrl, autosaveCtrl, syncManualGuardBanner, rebuildPreviewContent } = deps;
  state.quizManuallyEdited = false;
  state.pendingRawQuizRescan = false;
  syncManualGuardBanner?.();

  if (state.rawText.trim()) {
    const detailed = parseRawQuizDetailed(state.rawText);
    state.importDiagnostics = extractImportDiagnostics(
      { mathtypeWarnings: state.importDiagnostics?.mathtypeWarnings },
      detailed
    );
    state.currentQuestions = answerKeyCtrl.hasActiveKey()
      ? answerKeyCtrl.applyToQuestions(detailed.questions, { takeSnapshot: true })
      : detailed.questions;
  } else {
    state.currentQuestions = [];
    state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] };
    state.answerMergeStats = null;
    state.answerMergeSnapshot = null;
  }
  state.dirty = true;
  rebuildPreviewContent(false);
  autosaveCtrl?.scheduleSave();
  showToast(`Đã quét lại ${state.currentQuestions.length} câu từ khung chữ.`);
}

export function handleRawTextDebounced(deps) {
  const {
    lockedFromContext,
    state,
    titleInput,
    teacherCtrl,
    answerKeyCtrl,
    autosaveCtrl,
    cancelActiveAiRun,
    resetDraftIdentityIfMetaChanged,
    syncKindUI,
    syncManualGuardBanner,
    rebuildPreviewContent,
    runTargetedAiRepair,
  } = deps;

  if (state.selectedKind === 'artifact') {
    state.currentHtml = state.rawText;
    rebuildPreviewContent(false);
    autosaveCtrl?.scheduleSave();
    return;
  }

  const jsonHit = detectAndParseJsonInput(state.rawText, state.selectedKind);
  if (jsonHit.matched) {
    if (
      jsonHit.mode === 'direct_quiz' &&
      (state.selectedKind === 'quiz' || !lockedFromContext) &&
      !(state.isClassAssignment && state.attachMode === 'notice')
    ) {
      cancelActiveAiRun();
      state.selectedKind = 'quiz';
      state.quizManuallyEdited = false;
      state.pendingRawQuizRescan = false;
      syncManualGuardBanner?.();
      state.importDiagnostics = extractImportDiagnostics(jsonHit);
      const pastedQs = jsonHit.questions || [];
      state.currentQuestions = answerKeyCtrl.hasActiveKey()
        ? answerKeyCtrl.applyToQuestions(pastedQs, { takeSnapshot: true })
        : pastedQs;
      state.uploadedRawSource = state.rawText;
      state.uploadedRawItemsByKey.clear();
      (jsonHit.rawItems || []).forEach((rawItem, idx) => {
        const q = state.currentQuestions[idx];
        if (q?.question_key) state.uploadedRawItemsByKey.set(q.question_key, rawItem);
      });
      if (!state.currentTitle.trim() && jsonHit.title) {
        state.currentTitle = jsonHit.title;
        titleInput.value = state.currentTitle;
      }
      const diag = computeQuizDiagnostics(state.currentQuestions);
      state.aiLastMode = null;
      state.aiRanForCurrentText = diag.missingAnswerCount === 0;
      resetDraftIdentityIfMetaChanged();
      if (state.isClassAssignment && !state.editClassPost?.id && state.attachMode === 'create') {
        teacherCtrl?.setSection?.('tu-luyen');
      }
      syncKindUI();
      autosaveCtrl?.scheduleSave();
      if (state.aiEnabled && diag.missingAnswerCount > 0) {
        showToast(`Phát hiện ${diag.missingAnswerCount} câu thiếu đáp án, đang chạy AI kiểm tra...`, 3000);
        runTargetedAiRepair();
      } else {
        showToast(`Đã nhận diện ${state.currentQuestions.length} câu hỏi từ dữ liệu vừa dán.`);
      }
      return;
    }
    if (jsonHit.mode === 'direct_doc' && state.selectedKind !== 'quiz') {
      state.currentDoc = jsonHit.doc;
      if (!state.currentTitle.trim() && jsonHit.title) {
        state.currentTitle = jsonHit.title;
        titleInput.value = state.currentTitle;
      }
      state.aiRanForCurrentText = true;
      rebuildPreviewContent(false);
      autosaveCtrl?.scheduleSave();
      showToast('Đã nhận diện nội dung bài viết vừa dán.');
      return;
    }
  }

  if (state.selectedKind === 'quiz') {
    // Bảo vệ câu đã chỉnh tay trong quiz-builder: không âm thầm ghi đè khi sửa khung chữ
    if (state.quizManuallyEdited && state.currentQuestions.length > 0) {
      state.pendingRawQuizRescan = true;
      syncManualGuardBanner?.();
      autosaveCtrl?.scheduleSave();
      return;
    }

    if (state.rawText.trim()) {
      const detailed = parseRawQuizDetailed(state.rawText);
      state.importDiagnostics = extractImportDiagnostics(
        { mathtypeWarnings: state.importDiagnostics?.mathtypeWarnings },
        detailed
      );
      state.currentQuestions = answerKeyCtrl.hasActiveKey()
        ? answerKeyCtrl.applyToQuestions(detailed.questions, { takeSnapshot: true })
        : detailed.questions;
    } else {
      state.currentQuestions = [];
      state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] };
      state.answerMergeStats = null;
      state.answerMergeSnapshot = null;
    }
    rebuildPreviewContent(false);
    autosaveCtrl?.scheduleSave();
    return;
  }

  const cleanedMd = state.rawText.trim() ? cleanHtmlToMarkdown(state.rawText, { inline: false }) : '';
  state.currentDoc = cleanedMd ? markdownToDoc(cleanedMd) : null;
  if (!state.rawText.trim()) {
    state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] };
  }
  rebuildPreviewContent(false);
  autosaveCtrl?.scheduleSave();
}
