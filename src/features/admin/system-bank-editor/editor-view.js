// src/features/admin/system-bank-editor/editor-view.js — Lắp biểu mẫu DOM trình soạn bộ đề Ngân hàng hệ thống.
import { translateError } from '../../../app/errors.js';
import { mountQuizBuilder } from '../../editor/quiz-builder.js';
import { uploadContentImage } from '../../editor/tiptap-editor.js';
import { insertAtCursor } from '../../editor/editor-helpers.js';
import { renderComposerTools } from '../../editor/composer-tools.js';
import { MAX_TOTAL_CHARS } from '../../upload/file-extract.js';
import { countSystemQuestionsByType, formatQtypeBreakdown } from '../system-bank-viewer-modal.js';
import { createSlidingTabs } from '../../../ui/select.js';
import { h, clearEl } from '../../../ui/dom.js';
import { attachScopedLenis } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';
import { validateSystemBankForm, renderSystemBankValidationBanner } from './validator.js';
import { renderTagModePanel } from './tag-mode-panel.js';
import { createSystemBankImportFlow } from './import-flow.js';
import { createSystemBankAiController } from './ai-convert-controller.js';

export function mountSystemBankEditorView({
  sb,
  subject,
  orderedLessons,
  lessonOrder,
  state,
  formHost,
  scrollWrap = null,
  attachLenis = true,
  statusBadge = null,
  saveBtn = null,
  cancelBtn = null,
  modal = null,
  cleanups = [],
}) {
  clearEl(formHost);

  let quizCtrl = null;
  let lenisCtrl = null;
  let tagPanelCleanups = [];

  const clearTagPanelCleanups = () => {
    tagPanelCleanups.splice(0).forEach((fn) => {
      try {
        fn();
      } catch {
        // Bỏ qua
      }
    });
  };

  const els = {
    titleInput: null,
    uploadExamBtn: null,
    uploadBtnLabel: null,
    answerKeyBtn: null,
    answerKeyBtnLabel: null,
    rawTextarea: null,
    rawCharMeta: null,
    manualGuardHost: null,
    aiScanBtn: null,
    aiFormatBtn: null,
    aiStopBtn: null,
    noticeHost: null,
    mergeBannerHost: null,
    diagHost: null,
    valBannerHost: null,
    quizMountHost: null,
  };

  let importFlow = null;
  let aiCtrl = null;
  let rawInputDebounce = 0;

  function syncHeaderBusyState() {
    const busy = state.saving || state.aiRunning || state.uploadingImages;
    if (saveBtn) saveBtn.disabled = busy;
    if (cancelBtn) cancelBtn.disabled = state.saving;
    if (modal) modal.locked = state.saving;
    if (els.aiScanBtn) els.aiScanBtn.disabled = busy;
    if (els.aiFormatBtn) els.aiFormatBtn.disabled = busy;
    if (els.aiStopBtn) els.aiStopBtn.hidden = !state.aiRunning;
  }

  function updateRawCharInfo() {
    if (!els.rawCharMeta || !els.rawTextarea) return;
    const len = els.rawTextarea.value.length;
    els.rawCharMeta.textContent = `${len.toLocaleString('vi-VN')} / ${MAX_TOTAL_CHARS.toLocaleString('vi-VN')} ký tự`;
  }

  function syncManualGuardBanner() {
    if (!els.manualGuardHost) return;
    clearEl(els.manualGuardHost);
    if (!state.pendingRawQuizRescan) {
      els.manualGuardHost.hidden = true;
      return;
    }
    els.manualGuardHost.hidden = false;
    els.manualGuardHost.appendChild(
      h(
        'div',
        { className: 'kv-banner-warn', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
        h('span', null, 'Khung chữ vừa thay đổi. Các câu hỏi bên dưới đã chỉnh tay nên tạm giữ nguyên để tránh mất dữ liệu.'),
        h(
          'div',
          { className: 'kv-pill-row' },
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: () => importFlow?.applyRawQuizRescanNow({ showFeedback: true }),
            },
            'Quét lại từ khung chữ'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => {
                state.pendingRawQuizRescan = false;
                syncManualGuardBanner();
              },
            },
            'Giữ câu đã chỉnh'
          )
        )
      )
    );
    requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
  }

  function refreshStatusAndValidation({ showBanner = false } = {}) {
    const counts = countSystemQuestionsByType(state.questions);
    const breakdown = formatQtypeBreakdown(counts);
    if (statusBadge) {
      statusBadge.textContent = breakdown ? `${counts.total} câu · ${breakdown}` : `${counts.total} câu`;
    }

    const res = validateSystemBankForm({ state, lessonOrder });
    quizCtrl?.setInvalidKeys?.(res.invalidQuestionKeys);
    renderSystemBankValidationBanner(els.valBannerHost, res, { showBanner, quizCtrl });
    importFlow?.renderDiagnosticsStrip();
    return res;
  }

  function remountQuizBuilder() {
    if (!els.quizMountHost) return;
    quizCtrl?.destroy?.();
    quizCtrl = null;
    clearEl(els.quizMountHost);

    quizCtrl = mountQuizBuilder(els.quizMountHost, {
      initialQuestions: state.questions,
      onChange: (qs) => {
        state.questions = qs;
        state.quizManuallyEdited = true;
        state.dirty = true;
        refreshStatusAndValidation();
      },
    });
    state.questions = quizCtrl.getQuestions();
    requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
  }

  importFlow = createSystemBankImportFlow({
    state,
    getElements: () => els,
    getQuizQuestions: () => (quizCtrl ? quizCtrl.getQuestions() : state.questions),
    abortAiIfRunning: (silent) => aiCtrl?.abortAiIfRunning(silent),
    syncHeaderBusyState,
    updateRawCharInfo,
    syncManualGuardBanner,
    remountQuizBuilder,
    refreshStatusAndValidation,
  });

  aiCtrl = createSystemBankAiController({
    sb,
    subject,
    state,
    getElements: () => els,
    answerKeyCtrl: importFlow.answerKeyCtrl,
    syncHeaderBusyState,
    syncManualGuardBanner,
    remountQuizBuilder,
    refreshStatusAndValidation,
  });

  cleanups.push(() => {
    if (rawInputDebounce) {
      clearTimeout(rawInputDebounce);
      rawInputDebounce = 0;
    }
    aiCtrl.abortAiIfRunning(true);
    clearTagPanelCleanups();
    quizCtrl?.destroy?.();
    quizCtrl = null;
    lenisCtrl?.destroy?.();
    lenisCtrl = null;
  });

  // --- Meta Card ---
  els.titleInput = h('input', {
    type: 'text',
    className: 'kv-up-title-input',
    maxLength: 200,
    placeholder: 'Tiêu đề bộ đề (VD: Đề ôn giữa HK1, Đề số 01)',
    value: state.title,
    onInput: (e) => {
      state.title = e.target.value;
      state.dirty = true;
      refreshStatusAndValidation();
    },
  });

  const descCountEl = h(
    'span',
    { className: 'kv-app-meta kv-sysbank-stat-line', style: { margin: 0 } },
    `${state.description.length}/1000`
  );
  const descInput = h('textarea', {
    className: 'kv-app-textarea kv-sysbank-desc-input',
    rows: 2,
    maxLength: 1000,
    placeholder: 'Mô tả ngắn phạm vi kiến thức, mức độ hoặc cấu trúc câu hỏi...',
    value: state.description,
    onInput: (e) => {
      state.description = e.target.value;
      descCountEl.textContent = `${state.description.length}/1000`;
      state.dirty = true;
      refreshStatusAndValidation();
    },
  });

  const tagPanelHost = h('div', { className: 'kv-sysbank-tag-panel kv-app-stack' });
  const drawTagPanel = () =>
    renderTagModePanel({
      tagPanelHost,
      state,
      orderedLessons,
      lessonOrder,
      tagPanelCleanups,
      clearTagPanelCleanups,
      onChanged: () => refreshStatusAndValidation(),
    });

  const tagModeTabs = createSlidingTabs({
    className: 'is-full',
    ariaLabel: 'Chọn cách gắn nhãn bắt buộc',
    activeKey: state.tagMode,
    items: [
      { key: 'lessons', label: 'Theo bài học' },
      { key: 'lesson_range', label: 'Khoảng bài' },
      { key: 'exam_period', label: 'Kỳ kiểm tra' },
    ],
    onChange: (nextMode) => {
      state.tagMode = nextMode;
      state.dirty = true;
      drawTagPanel();
      refreshStatusAndValidation();
    },
  });
  cleanups.push(() => tagModeTabs.destroy());
  drawTagPanel();

  const metaCard = h(
    'section',
    { className: 'kv-app-card kv-app-stack' },
    h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Tiêu đề bộ đề *'), els.titleInput),
    h(
      'label',
      { className: 'kv-app-field' },
      h('div', { className: 'kv-sysbank-field-head' }, h('span', { className: 'kv-app-label' }, 'Mô tả *'), descCountEl),
      descInput
    ),
    h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Gắn nhãn phân loại *'), tagModeTabs.element, tagPanelHost)
  );

  // --- Upload & AI Card ---
  const examFileInput = h('input', { type: 'file', accept: '.docx,.txt,.md,.html,.htm,.json', hidden: true });
  examFileInput.addEventListener('change', () => {
    const f = examFileInput.files?.[0];
    examFileInput.value = '';
    importFlow.handleUploadExamFile(f);
  });

  const answerKeyFileInput = h('input', { type: 'file', accept: '.docx,.xlsx,.html,.htm,.txt,.md,.json', hidden: true });
  answerKeyFileInput.addEventListener('change', () => {
    const f = answerKeyFileInput.files?.[0];
    answerKeyFileInput.value = '';
    importFlow.handleUploadAnswerKeyFile(f);
  });

  els.uploadBtnLabel = h('span', null, 'Tải tệp đề (.docx, .txt, .md, .html, .json)');
  const uploadExamBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-up-upload-bar kv-sysbank-upload-main',
      title: 'Tải tệp đề (.docx, .txt, .md, .html, .json)',
      onClick: () => examFileInput.click(),
    },
    els.uploadBtnLabel
  );
  els.uploadExamBtn = uploadExamBtn;
  uploadExamBtn.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadExamBtn.classList.add('is-drag');
  });
  uploadExamBtn.addEventListener('dragleave', () => uploadExamBtn.classList.remove('is-drag'));
  uploadExamBtn.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadExamBtn.classList.remove('is-drag');
    importFlow.handleUploadExamFile(e.dataTransfer?.files?.[0]);
  });

  els.answerKeyBtnLabel = h('span', null, 'Nhập tệp đáp án riêng');
  els.answerKeyBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-up-answer-bar',
      title: 'Chọn tệp đáp án riêng (.docx, .xlsx, .html, .txt, .md, .json)',
      onClick: () => answerKeyFileInput.click(),
    },
    els.answerKeyBtnLabel
  );
  els.answerKeyBtn.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.answerKeyBtn.classList.add('is-drag');
  });
  els.answerKeyBtn.addEventListener('dragleave', () => els.answerKeyBtn.classList.remove('is-drag'));
  els.answerKeyBtn.addEventListener('drop', (e) => {
    e.preventDefault();
    els.answerKeyBtn.classList.remove('is-drag');
    importFlow.handleUploadAnswerKeyFile(e.dataTransfer?.files?.[0]);
  });

  const imgInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  imgInput.addEventListener('change', async () => {
    const f = imgInput.files?.[0];
    imgInput.value = '';
    if (!f) return;
    try {
      showToast('Đang tải ảnh lên...');
      const safePath = await uploadContentImage(f);
      insertAtCursor(els.rawTextarea, `\n![${f.name.replace(/\.[^.]+$/, '')}](kv-img:${safePath})\n`);
      showToast('Đã chèn ảnh vào bộ đề.');
    } catch (err) {
      showToast(translateError(err));
    }
  });

  els.rawTextarea = h('textarea', {
    className: 'kv-up-raw-textarea',
    placeholder: 'Nhập hoặc dán nội dung bộ đề vào đây (Câu 1: ... A. ... B. ... Đáp án: A)...',
    value: state.rawText,
    onInput: (e) => {
      if (state.aiRunning) aiCtrl.abortAiIfRunning(true);
      state.rawText = e.target.value;
      state.dirty = true;
      updateRawCharInfo();
      if (rawInputDebounce) clearTimeout(rawInputDebounce);
      rawInputDebounce = window.setTimeout(() => {
        rawInputDebounce = 0;
        importFlow.handleRawTextDebounced();
      }, 220);
    },
  });
  els.rawCharMeta = h('span', { className: 'kv-app-meta', style: { margin: '6px 0 0', textAlign: 'right' } }, `0 / ${MAX_TOTAL_CHARS.toLocaleString('vi-VN')} ký tự`);

  const toolsBox = h('div', { className: 'kv-up-tools-box' });
  renderComposerTools(toolsBox, {
    selectedKind: 'quiz',
    rawTextarea: els.rawTextarea,
    imgInput,
    getTitle: () => state.title,
    getRawText: () => state.rawText,
    getQuestions: () => (quizCtrl ? quizCtrl.getQuestions() : state.questions),
    onAppendQuestion: (emptyQ) => {
      const cur = quizCtrl ? quizCtrl.getQuestions() : state.questions;
      state.questions = [...cur, emptyQ];
      state.quizManuallyEdited = true;
      state.dirty = true;
      remountQuizBuilder();
      refreshStatusAndValidation();
    },
  });

  const rawGridRow = h(
    'div',
    { className: 'kv-up-grid' },
    h('div', { className: 'kv-up-input-box' }, els.rawTextarea, els.rawCharMeta),
    toolsBox
  );

  const parseRawBtn = h(
    'button',
    { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => importFlow.handleParseRawText() },
    'Tách câu từ khung chữ'
  );

  els.aiScanBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      title: 'Nhờ AI đánh dấu cấu trúc câu hỏi giữ nguyên chữ gốc',
      onClick: () => aiCtrl.handleRunAiConvert('scan'),
    },
    'Quét nhanh (AI)'
  );
  els.aiFormatBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      title: 'Nhờ AI chuẩn hóa cấu trúc và công thức toán học',
      onClick: () => aiCtrl.handleRunAiConvert('format'),
    },
    'Quét sâu (AI)'
  );
  els.aiStopBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      hidden: true,
      onClick: () => {
        aiCtrl.abortAiIfRunning(false);
        aiCtrl.resetProgress();
        syncHeaderBusyState();
      },
    },
    'Dừng AI'
  );

  els.manualGuardHost = h('div', { className: 'kv-app-stack', hidden: true });
  els.noticeHost = h('div', { className: 'kv-app-stack', hidden: true });
  els.mergeBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
  els.diagHost = h('div', { className: 'kv-up-setting-row kv-sysbank-diag-bar', hidden: true });
  els.valBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
  els.quizMountHost = h('div', { className: 'kv-app-stack' });

  const uploadRow = h('div', { className: 'kv-up-upload-row' }, uploadExamBtn, els.answerKeyBtn);

  const uploadSection = h(
    'section',
    { className: 'kv-app-card kv-app-stack' },
    examFileInput,
    answerKeyFileInput,
    imgInput,
    uploadRow,
    rawGridRow,
    h(
      'div',
      { className: 'kv-sysbank-upload-tools' },
      h('div', { className: 'kv-pill-row' }, parseRawBtn),
      h('div', { className: 'kv-pill-row' }, els.aiScanBtn, els.aiFormatBtn, els.aiStopBtn)
    ),
    aiCtrl.progressElement,
    els.noticeHost,
    els.mergeBannerHost
  );

  const questionsSection = h(
    'section',
    { className: 'kv-app-card kv-app-stack' },
    els.manualGuardHost,
    els.diagHost,
    els.valBannerHost,
    els.quizMountHost
  );

  formHost.append(metaCard, uploadSection, questionsSection);

  updateRawCharInfo();
  remountQuizBuilder();
  syncManualGuardBanner();
  importFlow.renderNotices();
  importFlow.renderMergeBanner();
  refreshStatusAndValidation();
  syncHeaderBusyState();
  if (attachLenis && scrollWrap) {
    lenisCtrl = attachScopedLenis(scrollWrap, formHost);
  }

  return {
    focusTitle: () => els.titleInput?.focus(),
    abortAiIfRunning: (silent) => aiCtrl.abortAiIfRunning(silent),
    getQuizQuestions: () => (quizCtrl ? quizCtrl.getQuestions() : state.questions),
    getValBannerHost: () => els.valBannerHost,
    refreshStatusAndValidation,
    syncHeaderBusyState,
  };
}
