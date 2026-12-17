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

    try {
      const out = await extractFromFile(file, 'quiz');
      state.uploadedFileName = file.name;
      if (uploadBtnLabel) {
        uploadBtnLabel.textContent = `Tệp đề: ${file.name}`;
      }
      if (uploadExamBtn) {
        uploadExamBtn.classList.add('has-file');
        uploadExamBtn.title = `Tệp đề: ${file.name} (bấm để đổi tệp)`;
      }
      if (!state.title.trim() && out.title) {
        state.title = out.title;
        if (titleInput) titleInput.value = state.title;
      }

      // Reset trạng thái tệp đáp án cũ khi nạp đề mới
      answerKeyCtrl.resetSilent();

      if (out.mode === 'direct_quiz') {
        state.rawText = out.rawText || '';
        if (rawTextarea) rawTextarea.value = '';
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
      renderNotices();
      remountQuizBuilder();
      refreshStatusAndValidation();

      const diag = computeQuizDiagnostics(state.questions);
      showToast(
        diag.missingAnswerCount > 0
          ? `Đã nạp ${state.questions.length} câu từ "${file.name}" (${diag.missingAnswerCount} câu thiếu đáp án).`
          : `Đã nạp ${state.questions.length} câu từ "${file.name}" (đủ đáp án).`,
        3800
      );
    } catch (err) {
      showToast(err?.message || 'Không đọc được tệp đề.');
    }
  }

  function handleParseRawText() {
    const { rawTextarea, titleInput } = getElements();
    const txt = (rawTextarea?.value || '').trim();
    if (!txt) {
      showToast('Chưa có văn bản để tách câu hỏi.');
      return;
    }
    state.unsupportedFileNotice = '';
    state.rawText = txt;
    const scanned = scanRawQuizDeterministically(txt);
    state.questions = scanned.questions || [];
    if (!state.title.trim() && scanned.title) {
      state.title = scanned.title;
      if (titleInput) titleInput.value = state.title;
    }
    state.importDiagnostics = extractImportDiagnostics(null, scanned);
    state.dirty = true;
    renderNotices();
    remountQuizBuilder();
    refreshStatusAndValidation();
    showToast(`Đã tách ${state.questions.length} câu từ văn bản.`);
  }

  return {
    answerKeyCtrl,
    renderNotices,
    renderDiagnosticsStrip,
    renderMergeBanner: () => answerKeyCtrl.renderBanner(),
    handleUploadExamFile,
    handleUploadAnswerKeyFile: (file) => answerKeyCtrl.handleUploadFile(file),
    handleParseRawText,
  };
}
