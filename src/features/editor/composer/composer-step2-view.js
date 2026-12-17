// src/features/editor/composer/composer-step2-view.js — Điều phối lắp ghép DOM bước 2 & nối các bộ điều khiển trình soạn thảo.
import { translateError } from '../../../app/errors.js';
import { sanitizeDoc } from '../doc.js';
import { buildLessonSelectOptions } from '../contribution-helpers.js';
import { uploadContentImage } from '../tiptap-editor.js';
import { validateContributionDraft } from '../validator.js';
import { h, clearEl } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';
import {
  animateStepTransition,
  getLessonsForPostingScope,
  insertAtCursor,
} from '../editor-helpers.js';
import { renderComposerTools } from '../composer-tools.js';
import { renderImportNoticeBanner, renderScanDiagStrip } from './import-diagnostics.js';
import { createAnswerKeyController } from './answer-key-controller.js';
import { buildAutosaveKey, createDraftAutosaveController } from './draft-autosave.js';
import {
  handleImportedFile,
  handleRawTextDebounced,
  applyRawQuizRescanNow,
} from './file-import-flow.js';
import { createAiWorkflowController } from './ai-workflow.js';
import { createComposerPreviewController } from './composer-preview.js';
import { buildComposerStep2Dom } from './composer-step2-dom.js';
import { mountComposerTeacherBridge } from './composer-teacher-bridge.js';
import {
  saveDraftToServer,
  submitRevisionFlow,
  handleCopyShareLink,
  submitTeacherAssignmentFlow,
} from './submit-flow.js';

export function renderStep2Composer({
  sb,
  me,
  ctx,
  curScope,
  has05b,
  lockedFromContext,
  host,
  scrollWrap,
  modal,
  state,
  allLessonsBySubject,
  classSubjectMap,
  cleanups,
  runCleanups,
  resetDraftIdentityIfMetaChanged,
  reattachLenis,
  setAbortCtrl,
  onBackToStep1,
  animDir = 0,
}) {
  runCleanups();
  clearEl(host);

  const computeScopedLessons = () =>
    getLessonsForPostingScope(allLessonsBySubject, state.selectedSubject.id, {
      scopeType: state.selectedScope,
      classId: state.selectedClassId,
      assignClassIds: state.assignClassIds,
      isClassAssignment: state.isClassAssignment,
      selectedSubject: state.selectedSubject,
      me,
      curScope,
    });

  let lesList = computeScopedLessons();
  const getCurrentLessonObj = () =>
    state.selectedLessonId
      ? lesList.find((l) => l.id === state.selectedLessonId) ||
        (allLessonsBySubject.get(state.selectedSubject.id) || []).find((l) => l.id === state.selectedLessonId) ||
        null
      : null;

  let previewCtrl = null;
  let aiWorkflow = null;
  let answerKeyCtrl = null;
  let autosaveCtrl = null;
  let teacherCtrl = null;

  const dom = buildComposerStep2Dom({
    me,
    ctx,
    lockedFromContext,
    modal,
    state,
    lesList,
    getCurrentLessonObj,
    cleanups,
    resetDraftIdentityIfMetaChanged,
    onBackToStep1,
    callbacks: {
      onScheduleAutosave: () => autosaveCtrl?.scheduleSave(),
      onTitleInput: () => {
        previewCtrl?.refreshValidationAndButtons();
        autosaveCtrl?.scheduleSave();
      },
      onCancelAi: (opts) => aiWorkflow?.cancelActiveAiRun(opts),
      onSyncKindUI: () => syncKindUI(),
      onChooseAiMode: (mode) => aiWorkflow?.handleChooseAiMode(mode),
      onScopeChange: () => {
        previewCtrl?.syncScopeRow();
        autosaveCtrl?.scheduleSave();
      },
      getEffectiveDraft: () => previewCtrl?.getEffectiveDraft(),
      onCopyShareLink: () => doCopyShareLink(),
      onSaveDraft: () => doSaveDraft({ silent: false }),
      onSubmit: () => handleSubmitContribution(),
      onConfirmRescan: () => applyRawQuizRescanNow(buildFileDeps()),
    },
  });

  const syncLessonSelectForScope = () => {
    lesList = computeScopedLessons();
    if (!ctx.lessonId && state.selectedLessonId && !lesList.some((l) => l.id === state.selectedLessonId)) {
      state.selectedLessonId = '';
      resetDraftIdentityIfMetaChanged();
    }
    dom.inlineLesSel?.setOptions(buildLessonSelectOptions(lesList), state.selectedLessonId);
    dom.syncModalHeaderTitle();
  };

  const syncImportNoticeBanner = () =>
    renderImportNoticeBanner(dom.importNoticeHost, {
      diagnostics: state.importDiagnostics,
      selectedKind: state.selectedKind,
      hidden: Boolean(state.isClassAssignment && state.attachMode === 'attach'),
      extraNotices: state.unsupportedFileNotice ? [state.unsupportedFileNotice] : [],
      variant: 'composer',
    });

  const syncScanDiagStrip = () =>
    renderScanDiagStrip(dom.scanDiagHost, {
      questions: state.currentQuestions,
      rawText: state.rawText,
      hidden: state.selectedKind !== 'quiz' || Boolean(state.isClassAssignment && state.attachMode === 'attach'),
      variant: 'composer',
      uploadedRawItemsCount: state.uploadedRawItemsByKey.size,
      hasAiInputSource: Boolean(aiWorkflow?.hasAiInputSource()),
      onRunAiScan: () => {
        state.aiEnabled = true;
        aiWorkflow?.handleChooseAiMode('scan', { forceAi: true });
      },
    });

  autosaveCtrl = createDraftAutosaveController({
    getKey: () => buildAutosaveKey(me?.id, state.selectedSubject?.id, state.selectedKind),
    getSnapshot: () => ({
      title: state.currentTitle,
      rawText: state.rawText,
      kind: state.selectedKind,
      selectedLessonId: state.selectedLessonId,
      selectedScope: state.selectedScope,
      selectedClassId: state.selectedClassId,
      selectedVisibility: state.selectedVisibility,
      doc: state.selectedKind === 'knowledge' || state.selectedKind === 'summary' ? state.currentDoc : null,
      html: state.selectedKind === 'artifact' ? state.currentHtml || state.rawText : '',
      questions: state.selectedKind === 'quiz' ? state.currentQuestions : [],
    }),
    isDirty: () => Boolean(state.dirty && !state.editClassPost?.id && !state.submitting),
    onRestore: (draft) => {
      state.currentTitle = String(draft.title || '');
      dom.titleInput.value = state.currentTitle;
      state.rawText = String(draft.rawText || '');
      dom.rawTextarea.value = state.rawText;
      if (draft.selectedLessonId && lesList.some((l) => l.id === draft.selectedLessonId)) {
        state.selectedLessonId = draft.selectedLessonId;
        if (dom.inlineLesSel) dom.inlineLesSel.value = state.selectedLessonId;
      }
      if (['public', 'school', 'class'].includes(draft.selectedScope)) state.selectedScope = draft.selectedScope;
      if (draft.selectedClassId) state.selectedClassId = draft.selectedClassId;
      if (['scope', 'unlisted', 'private'].includes(draft.selectedVisibility)) {
        state.selectedVisibility = draft.selectedVisibility;
        dom.visSelect.value = state.selectedVisibility;
      }
      if (state.selectedKind === 'artifact') {
        state.currentHtml = String(draft.html || state.rawText || '');
        state.artifactRawCache = state.currentHtml;
      } else if (state.selectedKind === 'quiz') {
        state.currentQuestions = Array.isArray(draft.questions) ? draft.questions : [];
        state.quizManuallyEdited = state.currentQuestions.length > 0;
        state.pendingRawQuizRescan = false;
      } else {
        state.currentDoc = draft.doc ? sanitizeDoc(draft.doc) : null;
        if (state.selectedKind === 'summary') state.summaryRawCache = state.rawText;
      }
      state.dirty = true;
      previewCtrl.syncScopeRow();
      dom.syncVisButtons();
      syncKindUI();
      showToast('Đã khôi phục bản nháp.');
    },
    onDiscard: () => showToast('Đã bỏ bản nháp cục bộ.'),
  });
  cleanups.push(() => autosaveCtrl.destroy());

  answerKeyCtrl = createAnswerKeyController({
    variant: 'composer',
    state,
    getQuestions: () => state.currentQuestions,
    setQuestions: (qs) => {
      state.currentQuestions = qs;
    },
    isAllowed: () => state.selectedKind === 'quiz',
    isBannerHidden: () =>
      state.selectedKind !== 'quiz' || Boolean(state.isClassAssignment && state.attachMode === 'attach'),
    getHost: () => dom.answerMergeHost,
    onButtonLabelChange: (label, fileName = '') => {
      dom.answerUploadBtn.textContent = label;
      dom.answerUploadBtn.classList.toggle('has-file', Boolean(fileName));
      dom.answerUploadBtn.title = fileName
        ? `Tệp đáp án: ${fileName} (bấm để đổi)`
        : 'Tải tệp đáp án riêng (.docx, .xlsx, .html, .txt, .md)';
    },
    onQuestionsUpdated: () => {
      state.dirty = true;
      previewCtrl?.rebuildPreviewContent(true);
      autosaveCtrl.scheduleSave();
    },
  });

  previewCtrl = createComposerPreviewController({
    sb,
    me,
    ctx,
    curScope,
    has05b,
    state,
    classSubjectMap,
    scopeSeg: dom.scopeSeg,
    classPickRow: dom.classPickRow,
    quizSettingsSlot: dom.quizSettingsSlot,
    answerMergeHost: dom.answerMergeHost,
    scanDiagHost: dom.scanDiagHost,
    valBannerHost: dom.valBannerHost,
    previewHost: dom.previewHost,
    previewStatusBadge: dom.previewStatusBadge,
    submitBtn: dom.submitBtn,
    saveDraftBtn: dom.saveDraftBtn,
    copyLinkBtn: dom.copyLinkBtn,
    openAdvancedBtn: dom.openAdvancedBtn,
    autosaveCtrl,
    resetDraftIdentityIfMetaChanged,
    syncLessonSelectForScope,
    syncAnswerMergeBanner: () => answerKeyCtrl.renderBanner(),
    syncImportNoticeBanner,
    syncScanDiagStrip,
    syncManualGuardBanner: dom.syncManualGuardBanner,
  });
  cleanups.push(() => previewCtrl.destroy());

  aiWorkflow = createAiWorkflowController({
    sb,
    state,
    titleInput: dom.titleInput,
    rawTextarea: dom.rawTextarea,
    aiProgress: dom.aiProgress,
    answerKeyCtrl,
    autosaveCtrl,
    getCurrentLessonObj,
    setAbortCtrl,
    refreshAiLabel: dom.refreshAiLabel,
    syncAiRowState: dom.syncAiRowState,
    syncManualGuardBanner: dom.syncManualGuardBanner,
    updateRawCharInfo: dom.updateRawCharInfo,
    rebuildPreviewContent: (force) => previewCtrl.rebuildPreviewContent(force),
    refreshValidationAndButtons: () => previewCtrl.refreshValidationAndButtons(),
  });
  cleanups.push(() => aiWorkflow.cancelActiveAiRun());

  const teacherBridge = mountComposerTeacherBridge({
    sb,
    me,
    ctx,
    state,
    dom,
    cleanups,
    answerKeyCtrl,
    previewCtrl,
    aiWorkflow,
    autosaveCtrl,
    resetDraftIdentityIfMetaChanged,
    syncKindUI,
    syncImportNoticeBanner,
  });
  teacherCtrl = teacherBridge.teacherCtrl;

  function syncKindUI() {
    dom.rawTextarea.placeholder =
      state.selectedKind === 'quiz'
        ? 'Nhập hoặc dán nội dung bộ đề...'
        : state.selectedKind === 'artifact'
          ? 'Dán mã HTML tương tác hoặc bấm Tải tệp lên bên dưới...'
          : 'Nhập nội dung bài viết...';
    dom.fileInput.accept = state.selectedKind === 'artifact' ? '.html,.htm,text/html' : '.md,.txt,.html,.htm,.docx,.json';
    dom.answerUploadBtn.hidden =
      state.selectedKind !== 'quiz' || Boolean(state.isClassAssignment && state.attachMode === 'attach');
    dom.openAdvancedBtn.hidden = state.selectedKind === 'quiz' || state.selectedKind === 'artifact';
    dom.syncModalHeaderTitle();
    dom.syncAiRowState();
    renderComposerTools(dom.toolsBox, {
      selectedKind: state.selectedKind,
      rawTextarea: dom.rawTextarea,
      imgInput: dom.imgInput,
      getTitle: () => state.currentTitle,
      getRawText: () => state.rawText,
      getQuestions: () => state.currentQuestions,
      onAppendQuestion: (emptyQ) => {
        state.currentQuestions.push(emptyQ);
        state.quizManuallyEdited = true;
        state.dirty = true;
        previewCtrl.rebuildPreviewContent(true);
        autosaveCtrl.scheduleSave();
      },
    });
    dom.updateRawCharInfo();
    previewCtrl.rebuildPreviewContent(false);
  }

  const buildFileDeps = () => ({
    ctx,
    lockedFromContext,
    state,
    uploadBar: dom.uploadBar,
    titleInput: dom.titleInput,
    rawTextarea: dom.rawTextarea,
    teacherCtrl,
    answerKeyCtrl,
    autosaveCtrl,
    cancelActiveAiRun: (opts) => aiWorkflow.cancelActiveAiRun(opts),
    resetDraftIdentityIfMetaChanged,
    syncKindUI,
    syncAiRowState: dom.syncAiRowState,
    syncImportNoticeBanner,
    syncManualGuardBanner: dom.syncManualGuardBanner,
    updateRawCharInfo: dom.updateRawCharInfo,
    rebuildPreviewContent: (force) => previewCtrl.rebuildPreviewContent(force),
    runTargetedAiRepair: () => aiWorkflow.runTargetedAiRepair(),
  });

  // Sự kiện nhập liệu, ảnh và kéo-thả tệp
  let mounted = true;
  let inputDebounce = 0;
  cleanups.push(() => {
    mounted = false;
    state.flushQuiz = null;
    if (inputDebounce) {
      clearTimeout(inputDebounce);
      inputDebounce = 0;
    }
  });

  dom.rawTextarea.addEventListener('input', () => {
    if (!mounted) return;
    if (state.aiRunning) aiWorkflow.cancelActiveAiRun({ showNotice: true });
    state.rawText = dom.rawTextarea.value;
    if (state.selectedKind === 'artifact') state.artifactRawCache = state.rawText;
    else if (state.selectedKind === 'summary') state.summaryRawCache = state.rawText;
    state.aiRanForCurrentText = false;
    state.dirty = true;
    dom.updateRawCharInfo();
    if (inputDebounce) clearTimeout(inputDebounce);
    inputDebounce = window.setTimeout(() => {
      inputDebounce = 0;
      if (mounted) handleRawTextDebounced(buildFileDeps());
    }, state.selectedKind === 'artifact' ? 360 : 180);
  });

  dom.imgInput.addEventListener('change', async () => {
    const f = dom.imgInput.files?.[0];
    dom.imgInput.value = '';
    if (!f) return;
    try {
      showToast('Đang tải ảnh lên...');
      const safePath = await uploadContentImage(f);
      insertAtCursor(dom.rawTextarea, `\n![${f.name.replace(/\.[^.]+$/, '')}](kv-img:${safePath})\n`);
      showToast('Đã chèn ảnh vào bài.');
    } catch (err) {
      showToast(translateError(err));
    }
  });

  dom.fileInput.addEventListener('change', () => {
    const f = dom.fileInput.files?.[0];
    dom.fileInput.value = '';
    handleImportedFile(buildFileDeps(), f);
  });
  dom.answerFileInput.addEventListener('change', () => {
    const f = dom.answerFileInput.files?.[0];
    dom.answerFileInput.value = '';
    answerKeyCtrl.handleUploadFile(f);
  });
  const bindDropZone = (el, color, onFile) => {
    el.addEventListener('dragover', (e) => { e.preventDefault(); el.style.borderColor = color; });
    el.addEventListener('dragleave', () => { el.style.borderColor = ''; });
    el.addEventListener('drop', (e) => { e.preventDefault(); el.style.borderColor = ''; onFile(e.dataTransfer?.files?.[0]); });
  };
  bindDropZone(dom.uploadBar, 'rgba(255,255,255,0.6)', (f) => handleImportedFile(buildFileDeps(), f));
  bindDropZone(dom.answerUploadBtn, 'rgba(147,197,253,0.75)', (f) => answerKeyCtrl.handleUploadFile(f));

  const doSaveDraft = (opts = {}) =>
    saveDraftToServer({
      sb,
      state,
      has05b,
      resetDraftIdentityIfMetaChanged,
      computeEffectiveDraft: () => previewCtrl.getEffectiveDraft(),
      shareInfoChip: dom.shareInfoChip,
      saveDraftBtn: dom.saveDraftBtn,
      syncUi: dom.syncAiRowState,
      onDraftSaved: () => autosaveCtrl.clearCurrentDraft(),
      ...opts,
    });

  const doCopyShareLink = () =>
    handleCopyShareLink({
      sb,
      state,
      saveDraft: doSaveDraft,
      copyLinkBtn: dom.copyLinkBtn,
      shareInfoChip: dom.shareInfoChip,
      syncUi: dom.syncAiRowState,
    });

  async function handleSubmitContribution() {
    if (state.submitting) return;
    if (state.aiRunning) {
      showToast('AI đang xử lý nội dung. Đợi xong hoặc tắt AI trước khi gửi.');
      return;
    }
    if (state.isClassAssignment) {
      await submitTeacherAssignmentFlow({
        sb,
        state,
        ctx,
        titleInput: dom.titleInput,
        computeEffectiveDraft: () => previewCtrl.getEffectiveDraft(),
        refreshValidationAndButtons: () => previewCtrl.refreshValidationAndButtons(),
        saveDraft: doSaveDraft,
        teacherCtrl,
        syncUi: dom.syncAiRowState,
        onSuccessClose: () => {
          autosaveCtrl.clearCurrentDraft();
          modal.close();
        },
      });
      return;
    }

    const val = validateContributionDraft(previewCtrl.getEffectiveDraft());
    previewCtrl.refreshValidationAndButtons();
    if (val.hasErrors) {
      showToast('Cần bổ sung các mục đang báo đỏ trước khi gửi.');
      return;
    }
    state.submitting = true;
    dom.syncAiRowState();
    try {
      const saved = await doSaveDraft({ silent: true, showError: true, keepLocked: true });
      if (!saved) return;
      const res = await submitRevisionFlow({
        sb,
        revisionId: state.createdRevisionId,
        contributionId: state.createdContributionId,
        visibility: state.selectedVisibility,
        accessCode: state.createdAccessCode,
      });
      if (res.cancelled) {
        state.dirty = true;
        return;
      }
      if (res.autoApproved || state.selectedVisibility === 'private' || state.selectedVisibility === 'unlisted') {
        state.isShareable = true;
        dom.copyLinkBtn.hidden = false;
      }
      const msg =
        state.selectedVisibility === 'private'
          ? 'Đã lưu bài ở chế độ Riêng tư.'
          : res.autoApproved && res.accessCode
            ? `Đã lưu và tạo mã chia sẻ: ${res.accessCode}.`
            : res.autoApproved
              ? 'Đã đăng bài thành công.'
              : 'Đã gửi bài chờ duyệt.';
      showToast(msg, 3800);
      ctx.onSubmitted?.({
        contributionId: state.createdContributionId,
        revisionId: state.createdRevisionId,
        autoApproved: res.autoApproved,
      });
      state.dirty = false;
      autosaveCtrl.clearCurrentDraft();
      modal.close();
    } catch (err) {
      showToast(translateError(err), 4000);
    } finally {
      state.submitting = false;
      dom.syncAiRowState();
    }
  }

  const mainComposerCard = h(
    'section',
    { className: 'kv-shell-card kv-composer-surface-card' },
    ...[
      dom.contextBar,
      dom.autosaveBannerHost,
      dom.topTitleRow,
      dom.gridRow,
      dom.fileInput,
      dom.answerFileInput,
      dom.imgInput,
      dom.uploadRow,
      teacherCtrl?.element,
      dom.settingsBox,
    ].filter(Boolean)
  );

  host.append(mainComposerCard, dom.previewCard);

  previewCtrl.syncScopeRow();
  dom.syncVisButtons();
  syncKindUI();
  teacherBridge.syncTeacherComposerUI();

  const hasPrefilledContent = Boolean(
    state.editClassPost?.id || state.currentTitle.trim() || state.rawText.trim() || state.currentQuestions.length > 0
  );
  autosaveCtrl.renderRestoreBanner(dom.autosaveBannerHost, { skip: hasPrefilledContent });

  reattachLenis(scrollWrap, host);
  if (animDir !== 0) animateStepTransition(host, animDir);
}
