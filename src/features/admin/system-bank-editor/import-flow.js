// src/features/admin/system-bank-editor/import-flow.js — Nạp tệp đề, tệp đáp án riêng & quét văn bản cho Ngân hàng đề hệ thống.
import { extractFromFile } from '../../upload/file-extract.js';
import { scanRawQuizDeterministically, computeQuizDiagnostics } from '../../upload/structure-scanner.js';
import { showToast } from '../../../ui/toast.js';
import {
  extractImportDiagnostics,
  renderImportNoticeBanner,
  renderScanDiagStrip,
} from '../../editor/composer/import-diagnostics.js';
import { createAnswerKeyController } from '../../editor/composer/answer-key-controller.js';
import { getUnsupportedOfficeHint } from '../../editor/composer/file-import-flow.js';

export function createSystemBankImportFlow({
  state,
  getElements,
  getQuizQuestions,
  abortAiIfRunning,
  syncHeaderBusyState,
  updateRawCharInfo,
  syncManualGuardBanner,
  remountQuizBuilder,
  refreshStatusAndValidation,
}) {
  const answerKeyCtrl = createAnswerKeyController({
    variant: 'sysbank',
    requireQuestionsFirst: true,
    state,
    getQuestions: () => getQuizQuestions(),
    setQuestions: (qs) => {
      state.questions = qs;
    },
    getHost: () => getElements().mergeBannerHost,
    onQuestionsUpdated: () => {
      state.dirty = true;
      remountQuizBuilder();
      refreshStatusAndValidation();
    },
    onWarnings: (warns) => {
      state.answerKeyNotices = warns.slice(0, 2).map((w) => `Tệp đáp án: ${w}`);
      renderNotices();
    },
    onButtonLabelChange: (label, fileName = '') => {
      const { answerKeyBtn, answerKeyBtnLabel } = getElements();
      if (answerKeyBtnLabel) answerKeyBtnLabel.textContent = label;
      else if (answerKeyBtn) answerKeyBtn.textContent = label;
      if (answerKeyBtn) {
        answerKeyBtn.classList.toggle('has-file', Boolean(fileName));
        answerKeyBtn.title = fileName
          ? `Đáp án: ${fileName} (bấm để đổi tệp đáp án)`
          : 'Chọn tệp đáp án riêng (.docx, .xlsx, .html, .txt, .md, .json)';
      }
    },
  });

  function renderNotices() {
    const { noticeHost } = getElements();
    const extraNotices = [
      ...(state.unsupportedFileNotice ? [state.unsupportedFileNotice] : []),
      ...(Array.isArray(state.answerKeyNotices) ? state.answerKeyNotices : []),
    ];
    renderImportNoticeBanner(noticeHost, {
      diagnostics: state.importDiagnostics,
      selectedKind: 'quiz',
      extraNotices,
      variant: 'sysbank',
    });
  }

  function renderDiagnosticsStrip() {
    const { diagHost } = getElements();
    renderScanDiagStrip(diagHost, {
      questions: state.questions,
      variant: 'sysbank',
    });
  }

  async function handleUploadExamFile(file) {
    if (!file) return;
    const unsupportedHint = getUnsupportedOfficeHint(file);
    if (unsupportedHint) {
      state.unsupportedFileNotice = unsupportedHint;
      renderNotices();
      showToast(unsupportedHint, 5200);
      return;
    }

    state.unsupportedFileNotice = '';
    state.answerKeyNotices = [];
    abortAiIfRunning(true);
    const { uploadExamBtn, uploadBtnLabel, titleInput, rawTextarea } = getElements();
    const prevBtnText = uploadBtnLabel ? uploadBtnLabel.textContent : '';

    state.uploadingImages = true;
    syncHeaderBusyState?.();
    if (uploadBtnLabel) {
      uploadBtnLabel.textContent = `Đang đọc tệp: ${file.name}...`;
    }

    try {
      const out = await extractFromFile(file, 'quiz', {
        onImageProgress: ({ done, total }) => {
          if (total > 0 && uploadBtnLabel) {
            uploadBtnLabel.textContent = `Đang tải hình ảnh (${done}/${total}) · ${file.name}`;
          }
        },
      });
      state.uploadedFileName = file.name;
      const imgSuffix = out.uploadedImageCount > 0 ? ` · ${out.uploadedImageCount} ảnh` : '';
      if (uploadBtnLabel) {
        uploadBtnLabel.textContent = `Tệp đề: ${file.name}${imgSuffix}`;
      }
      if (uploadExamBtn) {
        uploadExamBtn.classList.add('has-file');
        uploadExamBtn.title = `Tệp đề: ${file.name}${imgSuffix} (bấm để đổi tệp)`;
      }
      if (!state.title.trim() && out.title) {
        state.title = out.title;
        if (titleInput) titleInput.value = state.title;
      }

      // Reset trạng thái tệp đáp án cũ khi nạp đề mới
      answerKeyCtrl.resetSilent();
      state.quizManuallyEdited = false;
      state.pendingRawQuizRescan = false;
      syncManualGuardBanner?.();

      if (out.mode === 'direct_quiz') {
        state.rawText = out.rawText || '';
        if (rawTextarea) rawTextarea.value = state.rawText;
        state.questions = Array.isArray(out.questions) ? out.questions : [];
        state.uploadedRawItemsByKey.clear();
        (out.rawItems || []).forEach((rawItem, idx) => {
          const q = state.questions[idx];
          if (q?.question_key) state.uploadedRawItemsByKey.set(q.question_key, rawItem);
        });
        state.importDiagnostics = extractImportDiagnostics(out, null);
      } else {
        state.rawText = out.text || '';
        if (rawTextarea) rawTextarea.value = state.rawText;
        state.uploadedRawItemsByKey.clear();
        const scanned = scanRawQuizDeterministically(state.rawText, {
          tables: out.tables,
          mathtypeWarnings: out.mathtypeWarnings,
        });
        state.questions = scanned.questions || [];
        if (!state.title.trim() && scanned.title) {
          state.title = scanned.title;
          if (titleInput) titleInput.value = state.title;
        }
        state.importDiagnostics = extractImportDiagnostics(out, scanned);
      }

      state.dirty = true;
      updateRawCharInfo?.();
      renderNotices();
      remountQuizBuilder();
      refreshStatusAndValidation();

      const diag = computeQuizDiagnostics(state.questions);
      showToast(
        diag.missingAnswerCount > 0
          ? `Đã nạp ${state.questions.length} câu${imgSuffix} từ "${file.name}" (${diag.missingAnswerCount} câu thiếu đáp án).`
          : `Đã nạp ${state.questions.length} câu${imgSuffix} từ "${file.name}" (đủ đáp án).`,
        3800
      );
    } catch (err) {
      if (uploadBtnLabel) {
        uploadBtnLabel.textContent = prevBtnText || 'Tải tệp đề (.docx, .txt, .md, .html, .json)';
      }
      showToast(err?.message || 'Không đọc được tệp đề.');
    } finally {
      state.uploadingImages = false;
      syncHeaderBusyState?.();
    }
  }

  function applyRawQuizRescanNow({ showFeedback = true } = {}) {
    const { rawTextarea, titleInput } = getElements();
    const txt = (rawTextarea?.value ?? state.rawText ?? '').trim();
    state.unsupportedFileNotice = '';
    state.rawText = rawTextarea ? rawTextarea.value : state.rawText;
    state.quizManuallyEdited = false;
    state.pendingRawQuizRescan = false;
    syncManualGuardBanner?.();

    if (txt) {
      const scanned = scanRawQuizDeterministically(txt);
      const scannedQs = scanned.questions || [];
      state.questions = answerKeyCtrl.hasActiveKey()
        ? answerKeyCtrl.applyToQuestions(scannedQs, { takeSnapshot: true })
        : scannedQs;
      if (!state.title.trim() && scanned.title) {
        state.title = scanned.title;
        if (titleInput) titleInput.value = state.title;
      }
      state.importDiagnostics = extractImportDiagnostics(null, scanned);
    } else {
      state.questions = [];
      state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] };
    }
    state.dirty = true;
    renderNotices();
    remountQuizBuilder();
    refreshStatusAndValidation();
    if (showFeedback) {
      showToast(`Đã tách ${state.questions.length} câu từ khung chữ.`);
    }
  }

  function handleParseRawText() {
    const { rawTextarea } = getElements();
    const txt = (rawTextarea?.value || '').trim();
    if (!txt) {
      showToast('Chưa có văn bản để tách câu hỏi.');
      return;
    }
    applyRawQuizRescanNow({ showFeedback: true });
  }

  function handleRawTextDebounced() {
    if (state.quizManuallyEdited) {
      state.pendingRawQuizRescan = true;
      syncManualGuardBanner?.();
      return;
    }
    const { rawTextarea, titleInput } = getElements();
    const txt = (rawTextarea?.value || '').trim();
    if (!txt) {
      state.questions = [];
      state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] };
      renderNotices();
      remountQuizBuilder();
      refreshStatusAndValidation();
      return;
    }
    const scanned = scanRawQuizDeterministically(txt);
    const scannedQs = scanned.questions || [];
    state.questions = answerKeyCtrl.hasActiveKey()
      ? answerKeyCtrl.applyToQuestions(scannedQs, { takeSnapshot: true })
      : scannedQs;
    if (!state.title.trim() && scanned.title) {
      state.title = scanned.title;
      if (titleInput) titleInput.value = state.title;
    }
    state.importDiagnostics = extractImportDiagnostics(null, scanned);
    renderNotices();
    remountQuizBuilder();
    refreshStatusAndValidation();
  }

  return {
    answerKeyCtrl,
    renderNotices,
    renderDiagnosticsStrip,
    renderMergeBanner: () => answerKeyCtrl.renderBanner(),
    handleUploadExamFile,
    handleUploadAnswerKeyFile: (file) => answerKeyCtrl.handleUploadFile(file),
    handleParseRawText,
    handleRawTextDebounced,
    applyRawQuizRescanNow,
  };
}
