// src/features/editor/editor-modal.js — Điều phối trình Tạo & Tải bài mới (Step 1 chọn môn -> Step 2 soạn/tải/AI/xem trước).
import { getMe } from '../../app/session.js';
import { getScope } from '../../app/scope.js';
import { probeSchema05b } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { buildShareUrl, copyTextToClipboard } from '../../app/content-router.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { sanitizeDoc, renderDoc, renderArtifact } from './doc.js';
import {
  buildLessonSelectOptions,
  buildDraftMetaKey,
  createContributionOnServer,
} from './contribution-helpers.js';
import { markdownToDoc, docToMarkdown } from './markdown-bridge.js';
import { uploadContentImage } from './tiptap-editor.js';
import { mountQuizBuilder } from './quiz-builder.js';
import { validateContributionDraft } from './validator.js';
import { callWithPasswordConfirm } from './confirm-action.js';
import { extractFromFile, chunkText, MAX_TOTAL_CHARS } from '../upload/file-extract.js';
import {
  aiBlocksToTipTapDoc,
  aiQuizResultsToQuestions,
  applyScanMarkersToDoc,
  applyScanMarkersToQuiz,
} from '../upload/ai-mapper.js';
import {
  detectAndParseJsonInput,
  shouldRecommendAiScan,
  computeQuizDiagnostics,
  isQuestionMissingAnswer,
} from '../upload/structure-scanner.js';
import { cleanHtmlToMarkdown } from '../upload/html-cleaner.js';
import {
  canUseTeacherAssignment,
  mountTeacherAssignPanel,
  saveTeacherClassPostRecords,
  mapKindToTeacherSection,
  toDatetimeLocalValue,
  TEACHER_SECTION_CHOICES,
} from './teacher-assign-panel.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import {
  createCustomSelect,
  createSubjectGradePicker,
  createSlidingTabs,
} from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';
import {
  SECTION_KIND_TABS,
  VISIBILITY_DROPDOWN_OPTS,
  getKindViLabel,
  animateStepTransition,
  renderQuotaStrip,
  buildLimitPillText,
  fetchLessonChoices,
  getLessonsForPostingScope,
  mountQuizAuthorSettings,
  parseRawQuizLocally,
  parseRawQuizDetailed,
  insertAtCursor,
  buildSegmentedControl,
} from './editor-helpers.js';
import {
  resolveComposerScopeOptions,
  renderComposerTools,
  batchJsonItemsForAi,
  chunkQuizByQuestions,
  runAiConvertChunks,
} from './composer-tools.js';
import { openRevisionEditor } from './revision-editor-modal.js';

export { renderQuotaStrip, openRevisionEditor };

function renderStep1Picker({
  me,
  curScope,
  host,
  scrollWrap,
  modal,
  state,
  subjects,
  allLessonsBySubject,
  cleanups,
  runCleanups,
  resetDraftIdentityIfMetaChanged,
  reattachLenis,
  onContinue,
}) {
  runCleanups();
  clearEl(host);
  modal.setTitle('Tạo bài mới', '');

  const lesSel = createCustomSelect({
    options: [],
    value: state.selectedLessonId,
    searchPlaceholder: 'Tìm bài học...',
    ariaLabel: 'Chọn bài học',
  });
  cleanups.push(() => lesSel.destroy());

  const syncStep1Lessons = () => {
    const list = getLessonsForPostingScope(allLessonsBySubject, state.selectedSubject.id, {
      scopeType: state.selectedScope,
      classId: state.selectedClassId,
      assignClassIds: state.assignClassIds,
      isClassAssignment: state.isClassAssignment,
      selectedSubject: state.selectedSubject,
      me,
      curScope,
    });
    lesSel.setDisabled(false);
    if (state.selectedLessonId && !list.some((l) => l.id === state.selectedLessonId)) {
      state.selectedLessonId = '';
    }
    lesSel.setOptions(buildLessonSelectOptions(list), state.selectedLessonId);
  };

  const sgp = createSubjectGradePicker({
    subjects,
    value: state.selectedSubject.id,
    resolveSwatch: resolveSubjectSwatch,
    ariaLabelSubject: 'Chọn môn học',
    ariaLabelGrade: 'Chọn khối lớp',
    onChange: (nextSubId) => {
      state.selectedSubject = subjects.find((s) => s.id === nextSubId) || state.selectedSubject;
      syncStep1Lessons();
    },
  });
  cleanups.push(() => sgp.destroy());
  syncStep1Lessons();

  const sectionTabValue = state.selectedKind === 'artifact' ? 'summary' : state.selectedKind;
  let artifactSubChoice = state.selectedKind === 'artifact';
  const artifactRow = h('div', { className: 'kv-app-field', hidden: sectionTabValue !== 'summary' });
  const formatSeg = buildSegmentedControl({
    items: [
      { value: 'summary', label: 'Tóm tắt & Công thức' },
      { value: 'artifact', label: 'File HTML tương tác' },
    ],
    value: artifactSubChoice ? 'artifact' : 'summary',
    ariaLabel: 'Định dạng mục Tóm tắt',
    onChange: (val) => {
      artifactSubChoice = val === 'artifact';
      state.selectedKind = val;
    },
  });
  artifactRow.append(h('span', { className: 'kv-app-label' }, 'Định dạng tài liệu'), formatSeg.element);

  const kindTabs = createSlidingTabs({
    className: 'is-full',
    ariaLabel: 'Chọn 1 trong 3 mục của môn học',
    activeKey: sectionTabValue,
    items: SECTION_KIND_TABS,
    onChange: (key) => {
      if (key === 'summary') {
        artifactRow.hidden = false;
        state.selectedKind = artifactSubChoice ? 'artifact' : 'summary';
      } else {
        artifactRow.hidden = true;
        state.selectedKind = key;
      }
    },
  });
  cleanups.push(() => kindTabs.destroy());

  const nextBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary',
      onClick: () => {
        state.selectedLessonId = lesSel.value || '';
        resetDraftIdentityIfMetaChanged();
        onContinue();
      },
    },
    'Tiếp tục →'
  );

  host.append(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Chọn môn học & khối'), sgp.element),
      h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Chọn bài học'), lesSel.element),
      h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Đăng vào mục nào'), kindTabs.element),
      artifactRow
    ),
    h(
      'div',
      { className: 'kv-app-actions-end' },
      h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() }, 'Hủy'),
      nextBtn
    )
  );

  reattachLenis(scrollWrap, host);
  animateStepTransition(host, -1);
}

function renderStep2Composer({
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

  let kindChipEl = null;
  let inlineLesSel = null;
  const syncModalHeaderTitle = () => {
    const curLes = getCurrentLessonObj();
    modal.setTitle(
      state.editClassPost?.id
        ? `Sửa bài giao lớp · ${state.selectedSubject.name}`
        : state.isClassAssignment
          ? `Giao bài lớp · ${state.selectedSubject.name}`
          : `Đăng bài · ${state.selectedSubject.name}`,
      [`Khối ${state.selectedSubject.grade_id}`, curLes?.title || 'Chung của môn', getKindViLabel(state.selectedKind)]
        .filter(Boolean)
        .join(' · ')
    );
    if (kindChipEl) kindChipEl.textContent = getKindViLabel(state.selectedKind);
  };
  const syncLessonSelectForScope = () => {
    lesList = computeScopedLessons();
    if (!ctx.lessonId && state.selectedLessonId && !lesList.some((l) => l.id === state.selectedLessonId)) {
      state.selectedLessonId = '';
      resetDraftIdentityIfMetaChanged();
    }
    if (inlineLesSel) {
      inlineLesSel.setOptions(buildLessonSelectOptions(lesList), state.selectedLessonId);
    }
    syncModalHeaderTitle();
  };
  syncModalHeaderTitle();

  // Thanh ngữ cảnh trên cùng
  let inlineKindToggle = null;
  const contextBar = h('div', {
    className: 'kv-inline-form',
    style: { justifyContent: 'space-between', alignItems: 'center' },
  });
  const contextLeft = h('div', { className: 'kv-up-lesson-row' });

  if (!lockedFromContext) {
    contextLeft.appendChild(
      h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: onBackToStep1 }, '← Đổi môn / mục')
    );
  }

  if (ctx.lessonId && getCurrentLessonObj()) {
    contextLeft.appendChild(h('span', { className: 'kv-chip' }, `Bài học: ${getCurrentLessonObj().title}`));
  } else {
    if (state.selectedLessonId && !lesList.some((l) => l.id === state.selectedLessonId)) {
      state.selectedLessonId = '';
    }
    inlineLesSel = createCustomSelect({
      options: buildLessonSelectOptions(lesList),
      value: state.selectedLessonId,
      searchPlaceholder: 'Tìm bài học...',
      ariaLabel: 'Chọn bài học (tùy chọn)',
      style: { flex: '1 1 200px', minWidth: '0', maxWidth: '340px' },
      onChange: (val) => {
        state.selectedLessonId = val || '';
        resetDraftIdentityIfMetaChanged();
        syncModalHeaderTitle();
      },
    });
    cleanups.push(() => inlineLesSel.destroy());
    contextLeft.append(h('span', { className: 'kv-up-lesson-label' }, 'Bài học:'), inlineLesSel.element);
  }

  // 1. Tiêu đề + 2. Khung nhập nội dung + Công cụ
  const titleInput = h('input', {
    type: 'text',
    className: 'kv-up-title-input',
    maxLength: 200,
    placeholder: 'Tiêu đề bài...',
    value: state.currentTitle,
    onInput: (e) => {
      state.currentTitle = e.target.value;
      state.dirty = true;
      refreshValidationAndButtons();
    },
  });
  const topTitleRow = h('div', { className: 'kv-up-top-title-row' }, titleInput);

  const rawTextarea = h('textarea', {
    className: 'kv-up-raw-textarea',
    placeholder: 'Nhập nội dung vào...',
    value: state.rawText,
  });
  const rawCharMeta = h('span', { className: 'kv-app-meta', style: { margin: '6px 0 0', textAlign: 'right' } }, '0 ký tự');
  const leftBox = h('div', { className: 'kv-up-input-box' }, rawTextarea, rawCharMeta);
  const toolsBox = h('div', { className: 'kv-up-tools-box' });
  const gridRow = h('div', { className: 'kv-up-grid' }, leftBox, toolsBox);

  if (ctx.allowArtifactToggle || state.selectedKind === 'summary' || state.selectedKind === 'artifact') {
    inlineKindToggle = buildSegmentedControl({
      items: [
        { value: 'summary', label: 'Tóm tắt' },
        { value: 'artifact', label: 'HTML' },
      ],
      value: state.selectedKind === 'artifact' ? 'artifact' : 'summary',
      ariaLabel: 'Chọn Tóm tắt hoặc HTML',
      onChange: (val) => {
        if (val === state.selectedKind) return;
        if (state.selectedKind === 'artifact') {
          state.artifactRawCache = rawTextarea.value;
          state.currentHtml = state.artifactRawCache;
          state.rawText = state.summaryRawCache;
        } else {
          state.summaryRawCache = rawTextarea.value;
          state.rawText = state.artifactRawCache;
        }
        state.selectedKind = val;
        rawTextarea.value = state.rawText;
        resetDraftIdentityIfMetaChanged();
        syncModalHeaderTitle();
        syncKindUI();
      },
    });
    contextBar.append(contextLeft, inlineKindToggle.element);
  } else {
    kindChipEl = h('span', { className: 'kv-chip' }, getKindViLabel(state.selectedKind));
    contextBar.append(contextLeft, kindChipEl);
  }

  // 3. Tải file & ảnh
  const fileInput = h('input', { type: 'file', accept: '.md,.txt,.html,.htm,.docx,.json', hidden: true });
  const imgInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const uploadBar = h(
    'button',
    { type: 'button', className: 'kv-up-upload-bar', onClick: () => fileInput.click() },
    'Tải file lên (.md, .txt, .docx, .html, .json)'
  );

  // 4. 3 hàng cài đặt: AI format / Phạm vi / Chế độ hiển thị
  const aiLabelSpan = h('span', null, '');
  let activeAiAbortCtrl = null;
  const setActiveAbort = (ctrl) => {
    activeAiAbortCtrl = ctrl;
    setAbortCtrl(ctrl);
  };

  const aiQuickBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-ai-mode-btn',
      title: 'Quét nhanh: Web quét 0ms + AI gắn mã cấu trúc siêu gọn (giữ nguyên chữ gốc)',
      onClick: () => handleChooseAiMode('scan'),
    },
    'Quét nhanh'
  );
  const aiDeepBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-ai-mode-btn',
      title: 'Quét sâu: AI biên tập chuẩn hóa cấu trúc & công thức LaTeX theo lô song song',
      onClick: () => handleChooseAiMode('format'),
    },
    'Quét sâu'
  );
  const aiModePicker = h(
    'div',
    { className: 'kv-ai-mode-picker', role: 'group', 'aria-label': 'Chọn chế độ quét AI', hidden: true },
    aiQuickBtn,
    aiDeepBtn
  );
  const aiStatusChip = h(
    'button',
    {
      type: 'button',
      className: 'kv-ai-status-chip',
      hidden: true,
      title: 'Bấm để mở lại chọn Quét nhanh hoặc Quét sâu',
      onClick: () => {
        if (state.aiRunning) return;
        state.aiPickerOpen = true;
        syncAiRowState();
      },
    },
    ''
  );
  const aiSeg = buildSegmentedControl({
    items: [
      { value: 'on', label: 'ON' },
      { value: 'off', label: 'OFF' },
    ],
    value: state.aiEnabled ? 'on' : 'off',
    ariaLabel: 'Bật tắt AI hỗ trợ',
    onChange: (val) => {
      state.aiEnabled = val === 'on';
      if (state.aiEnabled) {
        state.aiPickerOpen = true;
      } else {
        state.aiPickerOpen = false;
        activeAiAbortCtrl?.abort();
      }
      updateRawCharInfo();
    },
    onReselect: (val) => {
      if (val === 'on' && !state.aiRunning) {
        state.aiPickerOpen = !state.aiPickerOpen;
        syncAiRowState();
      }
    },
  });

  const scopeSeg = buildSegmentedControl({
    items: [
      { value: 'public', label: 'Chung' },
      { value: 'school', label: 'Trường' },
      { value: 'class', label: 'Lớp' },
    ],
    value: state.selectedScope,
    threeWay: true,
    ariaLabel: 'Phạm vi hiển thị',
    onChange: (val) => {
      state.selectedScope = val;
      resetDraftIdentityIfMetaChanged();
      syncScopeRow();
    },
  });
  const classPickRow = h('div', { className: 'kv-inline-form', hidden: true, style: { marginTop: '6px' } });
  let clsSel = null;
  cleanups.push(() => clsSel?.destroy?.());

  const visSelect = createCustomSelect({
    options: VISIBILITY_DROPDOWN_OPTS,
    value: state.selectedVisibility,
    searchable: false,
    ariaLabel: 'Chế độ hiển thị',
    style: { minWidth: '0', width: '100%' },
    onChange: (val) => {
      state.selectedVisibility = val;
      resetDraftIdentityIfMetaChanged();
      syncVisButtons();
    },
  });
  cleanups.push(() => visSelect.destroy());

  const refreshAiLabel = () => {
    const limit = Number(state.quotaData?.ai_limit ?? (me.isTeacher || me.isAdmin ? 100 : 20));
    const used = Number(state.quotaData?.ai_used ?? 0);
    const left = Math.max(0, limit - used);
    aiLabelSpan.textContent =
      state.quotaData?.is_admin || state.quotaData?.ai_unlimited
        ? 'AI hỗ trợ (Không giới hạn)'
        : `AI hỗ trợ ${left}/${limit}`;
  };
  refreshAiLabel();

  const aiProgressWrap = h('div', { className: 'kv-app-stack', hidden: true, style: { marginTop: '6px' } });
  const aiProgressLbl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
  const aiProgressFill = h('div', { className: 'kv-progress-fill', style: { width: '0%' } });
  aiProgressWrap.append(aiProgressLbl, h('div', { className: 'kv-progress-track' }, aiProgressFill));

  const aiSettingWrap = h(
    'div',
    { className: 'kv-app-stack', style: { gap: '4px' } },
    h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, aiLabelSpan),
      h('div', { className: 'kv-up-setting-ctrl is-multi' }, aiModePicker, aiStatusChip, aiSeg.element)
    ),
    aiProgressWrap
  );
  const scopeSettingWrap = h(
    'div',
    { className: 'kv-app-stack', style: { gap: '4px' } },
    h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, 'Phạm vi hiển thị'),
      h('div', { className: 'kv-up-setting-ctrl is-w-md' }, scopeSeg.element)
    ),
    classPickRow
  );
  const visSettingWrap = h(
    'div',
    { className: 'kv-up-setting-row' },
    h('span', { className: 'kv-up-setting-label' }, 'Chế độ hiển thị'),
    h('div', { className: 'kv-up-setting-ctrl' }, visSelect.element)
  );

  const settingsBox = h('div', { className: 'kv-up-settings' }, aiSettingWrap, scopeSettingWrap, visSettingWrap);

  let saveDraftBtn = null;
  let previewHeadRow = null;
  let previewFooterRow = null;
  let quizSettingsSlot = null;

  function syncTeacherComposerUI() {
    const isAssign = Boolean(state.isClassAssignment);
    const isAttach = isAssign && state.attachMode === 'attach';
    uploadBar.hidden = isAttach;
    gridRow.hidden = isAttach;
    if (previewHeadRow) previewHeadRow.hidden = isAttach;
    if (quizSettingsSlot) quizSettingsSlot.hidden = isAttach || state.selectedKind !== 'quiz';
    previewHost.hidden = isAttach;
    if (isAttach) {
      valBannerHost.hidden = true;
      scanDiagHost.hidden = true;
    }
    if (previewFooterRow) {
      previewFooterRow.style.paddingTop = isAttach ? '0' : '8px';
      previewFooterRow.style.borderTop = isAttach ? '0' : '1px solid rgba(255,255,255,0.08)';
    }
    aiSettingWrap.hidden = isAttach;
    scopeSettingWrap.hidden = isAssign;
    visSettingWrap.hidden = isAssign;
    settingsBox.hidden = isAttach;
    if (saveDraftBtn) saveDraftBtn.hidden = isAssign;
    syncModalHeaderTitle();
  }

  const teacherCtrl = canUseTeacherAssignment(me, ctx)
    ? mountTeacherAssignPanel({
        sb,
        me,
        ctx,
        state,
        cleanups,
        onModeChanged: (isAssign) => {
          syncTeacherComposerUI();
          if (isAssign) {
            state.selectedScope = 'class';
            const firstCid = Array.from(state.assignClassIds)[0];
            if (firstCid) state.selectedClassId = firstCid;
          }
          syncScopeRow();
          syncVisButtons();
        },
        onSectionChanged: (secVal) => {
          const secCfg = TEACHER_SECTION_CHOICES.find((s) => s.value === secVal);
          if (secCfg && state.attachMode === 'create' && !state.editClassPost?.id) {
            state.selectedKind = secCfg.defaultKind;
            syncModalHeaderTitle();
            syncKindUI();
            rebuildPreviewContent(false);
          }
        },
        onAttachModeChanged: () => {
          syncTeacherComposerUI();
          syncVisButtons();
        },
      })
    : null;
  const valBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
  const scanDiagHost = h('div', { className: 'kv-up-setting-row', hidden: true });
  const previewHost = h('div', { className: 'kv-app-stack' });
  let quizPreviewCtrl = null;
  let quizSettingsCtrl = null;
  let artifactPreviewCleanup = null;
  quizSettingsSlot = h('div', { className: 'kv-app-stack', hidden: true });
  cleanups.push(() => {
    artifactPreviewCleanup?.();
    artifactPreviewCleanup = null;
    quizPreviewCtrl?.destroy?.();
    quizSettingsCtrl?.destroy?.();
  });

  const previewStatusBadge = h('span', { className: 'kv-chip' }, 'Xem trước trực tiếp');
  const openAdvancedBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      hidden: state.selectedKind === 'quiz' || state.selectedKind === 'artifact',
      onClick: () => {
        const payloadDoc =
          state.selectedKind === 'quiz'
            ? computeEffectiveDraft().body
            : state.currentDoc || (state.rawText.trim() ? markdownToDoc(state.rawText) : sanitizeDoc(null));
        modal.close(true);
        openRevisionEditor({
          contributionId: state.createdContributionId,
          revisionId: state.createdRevisionId,
          kind: state.selectedKind,
          title: state.currentTitle.trim(),
          subjectId: state.selectedSubject.id,
          lessonId: state.selectedLessonId || null,
          lessonTitle: getCurrentLessonObj()?.title || 'Chung của môn',
          subjectName: state.selectedSubject.name,
          scope: state.selectedScope,
          classId: state.selectedScope === 'class' ? state.selectedClassId : null,
          visibility: state.selectedVisibility,
          accessCode: state.createdAccessCode,
          initialBody: payloadDoc,
          initialQuestions: state.currentQuestions,
          onSubmitted: ctx.onSubmitted,
        });
      },
    },
    'Mở soạn nâng cao'
  );

  const shareInfoChip = h('span', { className: 'kv-chip', hidden: true, style: { letterSpacing: '0.06em' } }, '');
  const copyLinkBtn = h(
    'button',
    { type: 'button', className: 'kv-app-btn is-ghost is-sm', hidden: !state.isShareable, onClick: () => handleCopyShareLink() },
    'Sao chép liên kết bài'
  );
  saveDraftBtn = h(
    'button',
    { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => saveDraftToServer({ silent: false }) },
    'Lưu nháp'
  );
  const submitBtn = h(
    'button',
    { type: 'button', className: 'kv-app-btn is-primary', onClick: () => handleSubmitContribution() },
    state.selectedVisibility === 'private' ? 'Lưu riêng tư' : 'Gửi duyệt'
  );

  previewHeadRow = h(
    'div',
    { className: 'kv-q-head' },
    h('div', { className: 'kv-pill-row' }, h('strong', { style: { fontSize: '14.5px' } }, 'Xem trước nội dung'), previewStatusBadge),
    h('div', { className: 'kv-pill-row' }, openAdvancedBtn)
  );
  previewFooterRow = h(
    'div',
    { className: 'kv-q-head', style: { paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.08)' } },
    h('div', { className: 'kv-pill-row' }, copyLinkBtn, shareInfoChip),
    h('div', { className: 'kv-pill-row' }, saveDraftBtn, submitBtn)
  );
  const previewCard = h(
    'div',
    { className: 'kv-up-preview-card' },
    previewHeadRow,
    quizSettingsSlot,
    scanDiagHost,
    valBannerHost,
    previewHost,
    previewFooterRow
  );

  function syncScopeRow() {
    const { scopeItems, uniqCls, hasSchool, schoolLabel } = resolveComposerScopeOptions(
      me,
      state.selectedSubject,
      curScope,
      has05b,
      classSubjectMap
    );

    if (!has05b) {
      state.selectedScope = 'public';
    } else if (!scopeItems.some((it) => it.value === state.selectedScope)) {
      if (state.selectedScope === 'class' && scopeItems.some((it) => it.value === 'school')) {
        state.selectedScope = 'school';
      } else {
        state.selectedScope = scopeItems[0].value;
      }
    }

    scopeSeg.updateItems(scopeItems, state.selectedScope);
    clsSel?.destroy?.();
    clsSel = null;
    clearEl(classPickRow);

    if (state.selectedScope === 'class' && uniqCls.length > 0) {
      const preferredClassId = ctx.defaultClassId || (curScope?.type === 'class' ? curScope.id : null);
      const lockedClass =
        (preferredClassId && uniqCls.find((c) => c.class_id === preferredClassId)) ||
        (uniqCls.length === 1 ? uniqCls[0] : null);

      if (lockedClass) {
        state.selectedClassId = lockedClass.class_id;
        classPickRow.hidden = false;
        classPickRow.append(
          h('span', { className: 'kv-app-label' }, 'Lớp nhận bài:'),
          h('span', { className: 'kv-chip' }, `Lớp ${lockedClass.name} (Khối ${lockedClass.grade_id})`)
        );
      } else {
        if (!uniqCls.some((c) => c.class_id === state.selectedClassId)) state.selectedClassId = uniqCls[0].class_id;
        clsSel = createCustomSelect({
          options: uniqCls.map((c) => ({ value: c.class_id, label: `Lớp ${c.name} (Khối ${c.grade_id})` })),
          value: state.selectedClassId,
          searchPlaceholder: 'Tìm lớp...',
          ariaLabel: 'Chọn lớp nhận bài',
          style: { minWidth: '210px', maxWidth: '280px' },
          onChange: (val) => {
            state.selectedClassId = val;
            resetDraftIdentityIfMetaChanged();
            syncLessonSelectForScope();
          },
        });
        classPickRow.hidden = false;
        classPickRow.append(h('span', { className: 'kv-app-label' }, 'Chọn lớp của bạn:'), clsSel.element);
      }
    } else if (state.selectedScope === 'school' && hasSchool) {
      classPickRow.hidden = false;
      classPickRow.append(
        h('span', { className: 'kv-app-label' }, 'Trường nhận bài:'),
        h('span', { className: 'kv-chip' }, schoolLabel)
      );
    } else {
      classPickRow.hidden = true;
    }

    syncLessonSelectForScope();
  }

  function syncVisButtons() {
    if (state.isClassAssignment) {
      submitBtn.textContent = state.editClassPost?.id ? 'Lưu bài giao lớp' : 'Giao bài cho lớp';
      return;
    }
    submitBtn.textContent = state.selectedVisibility === 'private' ? 'Lưu riêng tư' : 'Gửi duyệt';
  }

  function hasAiInputSource() {
    return Boolean(
      state.rawText.trim().length > 0 ||
        state.uploadedRawSource.trim().length > 0 ||
        state.uploadedRawItemsByKey.size > 0
    );
  }

  function syncAiRowState() {
    const canUseAi = state.selectedKind !== 'artifact';
    const isOn = canUseAi && state.aiEnabled;
    aiSeg.updateItems(
      [
        { value: 'on', label: 'ON', disabled: !canUseAi },
        { value: 'off', label: 'OFF', disabled: false },
      ],
      isOn ? 'on' : 'off'
    );

    const showPicker = isOn && state.aiPickerOpen && !state.aiRunning;
    aiModePicker.hidden = !showPicker;
    aiQuickBtn.disabled = Boolean(state.aiRunning);
    aiDeepBtn.disabled = Boolean(state.aiRunning);
    aiQuickBtn.classList.toggle('is-active', state.aiLastMode === 'scan');
    aiDeepBtn.classList.toggle('is-active', state.aiLastMode === 'format');

    const showChip = isOn && !showPicker && !state.aiRunning && Boolean(state.aiLastMode);
    aiStatusChip.hidden = !showChip;
    if (showChip) {
      aiStatusChip.textContent = state.aiLastMode === 'format' ? 'Đã quét sâu · Đổi' : 'Đã quét nhanh · Đổi';
    }
  }

  function updateRawCharInfo() {
    const len = rawTextarea.value.length;
    if (state.selectedKind === 'artifact') {
      rawCharMeta.textContent = `${len.toLocaleString('vi-VN')} / 200.000 ký tự`;
    } else {
      const trimmed = rawTextarea.value.trim().slice(0, MAX_TOTAL_CHARS);
      let parts = 0;
      if (trimmed.length > 0) {
        if (state.selectedKind === 'quiz') {
          parts = chunkQuizByQuestions(trimmed, { mode: state.aiMode }).chunks.length;
        } else {
          const maxChunk = state.aiMode === 'format' ? 4500 : 12000;
          const maxParts = state.aiMode === 'format' ? 12 : 5;
          parts = chunkText(trimmed, maxChunk, maxParts).length;
        }
      }
      rawCharMeta.textContent =
        state.aiEnabled && parts > 0
          ? `${len.toLocaleString('vi-VN')} / 60.000 ký tự · ~${parts} lượt AI`
          : `${len.toLocaleString('vi-VN')} / 60.000 ký tự`;
    }
    syncAiRowState();
  }

  function computeEffectiveDraft() {
    const fixedSessionCount =
      Number.isInteger(Number(state.currentSessionQuestionCount)) && Number(state.currentSessionQuestionCount) > 0
        ? Math.min(
            state.currentQuestions.length > 0 ? state.currentQuestions.length : 200,
            Math.floor(Number(state.currentSessionQuestionCount))
          )
        : null;
    const body =
      state.selectedKind === 'quiz'
        ? {
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'text', text: state.currentTitle.trim() || 'Bộ đề' }] }],
            ...(state.currentTimeLimitSec > 0 ? { time_limit_sec: state.currentTimeLimitSec } : {}),
            ...(fixedSessionCount ? { session_question_count: fixedSessionCount } : {}),
            shuffle_questions: Boolean(state.currentShuffleQuestions),
          }
        : state.selectedKind === 'artifact'
          ? { html: state.currentHtml || state.rawText }
          : state.currentDoc || (state.rawText.trim() ? markdownToDoc(state.rawText) : sanitizeDoc(null));

    return {
      kind: state.selectedKind,
      title: state.currentTitle,
      body,
      questions: state.selectedKind === 'quiz' ? state.currentQuestions : [],
    };
  }

  function refreshValidationAndButtons() {
    const draft = computeEffectiveDraft();
    const res = validateContributionDraft(draft);
    quizPreviewCtrl?.setInvalidKeys?.(res.invalidQuestionKeys);
    clearEl(valBannerHost);

    const errs = res.items.filter((i) => i.severity === 'error');
    const warns = res.items.filter((i) => i.severity === 'warning');

    if (errs.length > 0) {
      previewStatusBadge.className = 'kv-review-pill is-bad';
      previewStatusBadge.textContent = `${errs.length} mục cần bổ sung`;
      valBannerHost.hidden = false;
      const box = h('div', { className: 'kv-banner-err kv-app-stack' });
      errs.slice(0, 5).forEach((e) => box.appendChild(h('span', null, `• ${e.message}`)));
      valBannerHost.appendChild(box);
    } else if (warns.length > 0) {
      previewStatusBadge.className = 'kv-review-pill is-warn';
      previewStatusBadge.textContent = warns[0].message;
    } else {
      previewStatusBadge.className = 'kv-review-pill is-ok';
      previewStatusBadge.textContent = 'Sẵn sàng gửi';
    }

    submitBtn.disabled = false;
    return res;
  }

  function syncScanDiagStrip() {
    clearEl(scanDiagHost);
    if (state.selectedKind !== 'quiz' || (state.isClassAssignment && state.attachMode === 'attach')) {
      scanDiagHost.hidden = true;
      return;
    }
    const qs = state.currentQuestions || [];
    if (!qs.length) {
      scanDiagHost.hidden = true;
      return;
    }
    const diag = computeQuizDiagnostics(qs);
    const parts = [
      `${diag.total} câu`,
      diag.mcq ? `${diag.mcq} TN` : '',
      diag.tf ? `${diag.tf} Đ/S` : '',
      diag.short ? `${diag.short} ngắn` : '',
      diag.missingAnswerCount ? `${diag.missingAnswerCount} câu cần sửa/thiếu đáp án` : 'Đủ đáp án',
    ].filter(Boolean);

    const rec = shouldRecommendAiScan({ questions: qs, diagnostics: diag }, state.rawText, 'quiz');
    const needsRepair = diag.missingAnswerCount > 0 || diag.oversizedOptionCount > 0 || rec.recommended;

    scanDiagHost.hidden = false;
    scanDiagHost.appendChild(
      h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `Nhận diện: ${parts.join(' · ')}`)
    );

    if (needsRepair && hasAiInputSource()) {
      const btnLabel =
        diag.missingAnswerCount > 0 && state.uploadedRawItemsByKey.size > 0
          ? `AI kiểm & sửa ${diag.missingAnswerCount} câu lỗi`
          : 'Quét nhanh bằng AI';
      scanDiagHost.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: () => {
              state.aiEnabled = true;
              handleChooseAiMode('scan', { forceAi: true });
            },
          },
          btnLabel
        )
      );
    }
  }

  function ensureQuizSettingsMounted() {
    const show = state.selectedKind === 'quiz' && !(state.isClassAssignment && state.attachMode === 'attach');
    quizSettingsSlot.hidden = !show;
    if (!show) return;
    if (!quizSettingsCtrl) {
      quizSettingsCtrl = mountQuizAuthorSettings(quizSettingsSlot, {
        timeLimitSec: state.currentTimeLimitSec,
        sessionQuestionCount: state.currentSessionQuestionCount,
        shuffleQuestions: state.currentShuffleQuestions,
        totalQuestions: state.currentQuestions.length,
        onChange: (cfg) => {
          state.currentTimeLimitSec = cfg.timeLimitSec;
          state.currentSessionQuestionCount = cfg.sessionQuestionCount;
          state.currentShuffleQuestions = cfg.shuffleQuestions;
          state.dirty = true;
          refreshValidationAndButtons();
        },
      });
    } else {
      quizSettingsCtrl.setTotalQuestions(state.currentQuestions.length);
    }
  }

  function rebuildPreviewContent(forceMountQuiz = false) {
    artifactPreviewCleanup?.();
    artifactPreviewCleanup = null;
    quizPreviewCtrl?.destroy?.();
    quizPreviewCtrl = null;
    clearEl(previewHost);

    if (state.selectedKind === 'artifact') {
      quizSettingsSlot.hidden = true;
      const htmlStr = (state.currentHtml || state.rawText || '').trim();
      if (!htmlStr) {
        previewHost.appendChild(
          h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Bản xem trước hiển thị tại đây sau khi nhập mã hoặc tải tệp .html.')
        );
      } else {
        artifactPreviewCleanup = renderArtifact({ html: htmlStr }, previewHost);
      }
      refreshValidationAndButtons();
      return;
    }

    if (state.selectedKind === 'quiz') {
      ensureQuizSettingsMounted();

      if (!state.currentQuestions.length && !forceMountQuiz) {
        previewHost.appendChild(
          h(
            'p',
            { className: 'kv-app-meta', style: { margin: 0 } },
            'Nhập câu hỏi theo mẫu (Câu 1: ... A. ... Đáp án: A) hoặc dùng thanh công cụ bên phải.'
          )
        );
      } else {
        const quizBox = h('div', { className: 'kv-app-stack' });
        previewHost.appendChild(quizBox);
        quizPreviewCtrl = mountQuizBuilder(quizBox, {
          initialQuestions: state.currentQuestions,
          onChange: (qs) => {
            state.currentQuestions = qs;
            state.dirty = true;
            quizSettingsCtrl?.setTotalQuestions(qs.length);
            syncScanDiagStrip();
            refreshValidationAndButtons();
          },
        });
      }
      syncScanDiagStrip();
      refreshValidationAndButtons();
      return;
    }

    scanDiagHost.hidden = true;
    quizSettingsSlot.hidden = true;
    const docToRender = state.currentDoc || (state.rawText.trim() ? markdownToDoc(state.rawText) : null);
    if (!docToRender) {
      previewHost.appendChild(
        h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Bản xem trước bài viết hiển thị tại đây.')
      );
    } else {
      const art = h('div', { className: 'kv-reader-article' });
      renderDoc(docToRender, art, { sb });
      previewHost.appendChild(art);
    }
    refreshValidationAndButtons();
  }

  function syncKindUI() {
    rawTextarea.placeholder =
      state.selectedKind === 'quiz'
        ? 'Nhập hoặc dán nội dung bộ đề...'
        : state.selectedKind === 'artifact'
          ? 'Dán mã HTML tương tác hoặc bấm Tải file lên bên dưới...'
          : 'Nhập nội dung bài viết...';
    fileInput.accept = state.selectedKind === 'artifact' ? '.html,.htm,text/html' : '.md,.txt,.html,.htm,.docx,.json';
    openAdvancedBtn.hidden = state.selectedKind === 'quiz' || state.selectedKind === 'artifact';
    syncAiRowState();
    renderComposerTools(toolsBox, {
      selectedKind: state.selectedKind,
      rawTextarea,
      imgInput,
      getTitle: () => state.currentTitle,
      getRawText: () => state.rawText,
      getQuestions: () => state.currentQuestions,
      onAppendQuestion: (emptyQ) => {
        state.currentQuestions.push(emptyQ);
        state.dirty = true;
        rebuildPreviewContent(true);
      },
    });
    updateRawCharInfo();
    rebuildPreviewContent(false);
  }

  let inputDebounce = 0;
  rawTextarea.addEventListener('input', () => {
    state.rawText = rawTextarea.value;
    if (state.selectedKind === 'artifact') state.artifactRawCache = state.rawText;
    else if (state.selectedKind === 'summary') state.summaryRawCache = state.rawText;
    state.aiRanForCurrentText = false;
    state.dirty = true;
    updateRawCharInfo();

    clearTimeout(inputDebounce);
    inputDebounce = window.setTimeout(() => {
      if (state.selectedKind === 'artifact') {
        state.currentHtml = state.rawText;
        rebuildPreviewContent(false);
        return;
      }

      // Tự động nhận diện nếu người dùng dán thẳng JSON vào khung soạn thảo
      const jsonHit = detectAndParseJsonInput(state.rawText, state.selectedKind);
      if (jsonHit.matched) {
        if (jsonHit.mode === 'direct_quiz' && (state.selectedKind === 'quiz' || !lockedFromContext)) {
          state.selectedKind = 'quiz';
          state.currentQuestions = jsonHit.questions || [];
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
          state.aiRanForCurrentText = diag.missingAnswerCount === 0;
          syncKindUI();
          if (state.aiEnabled && diag.missingAnswerCount > 0) {
            showToast(`Phát hiện ${diag.missingAnswerCount} câu cần sửa trong JSON — đang chạy AI kiểm tra...`, 3000);
            runTargetedAiRepair();
          } else {
            showToast(`Đã nhận diện ${state.currentQuestions.length} câu hỏi từ JSON vừa dán.`);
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
          showToast('Đã nhận diện nội dung KnowVerse JSON vừa dán.');
          return;
        }
      }

      if (state.selectedKind === 'quiz') {
        state.currentQuestions = state.rawText.trim() ? parseRawQuizLocally(state.rawText) : [];
        rebuildPreviewContent(false);
      } else {
        const cleanedMd = state.rawText.trim() ? cleanHtmlToMarkdown(state.rawText, { inline: false }) : '';
        state.currentDoc = cleanedMd ? markdownToDoc(cleanedMd) : null;
        rebuildPreviewContent(false);
      }
    }, state.selectedKind === 'artifact' ? 360 : 180);
  });

  imgInput.addEventListener('change', async () => {
    const f = imgInput.files?.[0];
    imgInput.value = '';
    if (!f) return;
    try {
      showToast('Đang tải ảnh lên...');
      const safePath = await uploadContentImage(f);
      insertAtCursor(rawTextarea, `\n![${f.name.replace(/\.[^.]+$/, '')}](kv-img:${safePath})\n`);
      showToast('Đã chèn ảnh vào bài.');
    } catch (err) {
      showToast(translateError(err));
    }
  });

  async function handleImportedFile(file) {
    if (!file) return;
    try {
      const out = await extractFromFile(file, state.selectedKind);
      uploadBar.textContent = `Đã chọn: ${file.name} (Bấm để đổi tệp khác)`;
      if (!state.currentTitle.trim() && out.title) {
        state.currentTitle = out.title;
        titleInput.value = state.currentTitle;
      }

      if (out.mode === 'artifact') {
        if (state.selectedKind !== 'artifact') state.summaryRawCache = rawTextarea.value;
        state.selectedKind = 'artifact';
        inlineKindToggle?.setValue?.('artifact');
        state.rawText = out.html;
        state.artifactRawCache = out.html;
        rawTextarea.value = out.html;
        state.currentHtml = out.html;
        state.aiRanForCurrentText = true;
        state.dirty = true;
        resetDraftIdentityIfMetaChanged();
        syncModalHeaderTitle();
        syncKindUI();
        showToast('Đã nạp tệp HTML tương tác vào khung xem trước.');
        return;
      }

      if (out.mode === 'direct_doc') {
        state.currentDoc = out.doc;
        state.aiRanForCurrentText = true;
        rebuildPreviewContent(false);
        showToast('Đã nạp nội dung KnowVerse JSON vào khung xem trước.');
        return;
      }

      if (out.mode === 'direct_quiz') {
        if (ctx.teacherResourceMode || (lockedFromContext && state.selectedKind !== 'quiz')) {
          showToast('Tệp JSON này chứa câu hỏi Tự luyện, hãy mở ở mục Tự luyện để nạp.');
          return;
        }
        state.selectedKind = 'quiz';
        state.currentQuestions = out.questions || [];
        state.uploadedRawSource = out.rawText || '';
        state.uploadedRawItemsByKey.clear();
        (out.rawItems || []).forEach((rawItem, idx) => {
          const q = state.currentQuestions[idx];
          if (q?.question_key) state.uploadedRawItemsByKey.set(q.question_key, rawItem);
        });
        const diag = computeQuizDiagnostics(state.currentQuestions);
        state.aiLastMode = null;
        state.aiRanForCurrentText = diag.missingAnswerCount === 0;
        if (state.aiEnabled) state.aiPickerOpen = diag.missingAnswerCount > 0;
        syncKindUI();
        if (diag.missingAnswerCount > 0) {
          showToast(
            state.aiEnabled
              ? `Đã nạp ${state.currentQuestions.length} câu từ JSON (${diag.missingAnswerCount} câu thiếu đáp án). Chọn Quét nhanh để AI sửa câu lỗi.`
              : `Đã nạp ${state.currentQuestions.length} câu từ JSON (${diag.missingAnswerCount} câu cần bổ sung — bật AI để sửa).`,
            4200
          );
        } else {
          showToast(`Đã nạp thẳng ${state.currentQuestions.length} câu hỏi từ JSON (đủ đáp án).`);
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
      state.dirty = true;
      updateRawCharInfo();
      if (state.selectedKind === 'quiz') {
        const detailed = parseRawQuizDetailed(state.rawText);
        state.currentQuestions = detailed.questions;
        if (state.aiEnabled) state.aiPickerOpen = true;
        syncAiRowState();
        rebuildPreviewContent(false);
        const rec = shouldRecommendAiScan(detailed, state.rawText, 'quiz');
        if (state.aiEnabled) {
          showToast(
            `Đã quét sẵn ${detailed.questions.length} câu từ "${file.name}"${detailed.diagnostics.missingAnswerCount ? ` (${detailed.diagnostics.missingAnswerCount} câu thiếu đáp án)` : ''}. Chọn Quét nhanh hoặc Quét sâu để AI xử lý.`,
            4000
          );
        } else if (rec.recommended) {
          showToast(rec.reason, 4200);
        } else {
          showToast(
            `Đã quét ${detailed.questions.length} câu hỏi từ "${file.name}"${detailed.diagnostics.missingAnswerCount ? ` (${detailed.diagnostics.missingAnswerCount} câu chưa có đáp án)` : ''}.`,
            3600
          );
        }
        return;
      } else {
        state.currentDoc = markdownToDoc(cleanHtmlToMarkdown(state.rawText, { inline: false }));
      }
      if (state.aiEnabled && !out.hasInteractiveTags) state.aiPickerOpen = true;
      syncAiRowState();
      rebuildPreviewContent(false);

      if (out.hasInteractiveTags && !state.rawText.trim()) {
        showToast(
          'Tệp .html này là trang tương tác (chứa script/đồ họa). Hãy mở mục "Tóm tắt & Tài liệu" (chế độ HTML) để đăng giữ nguyên giao diện.',
          5000
        );
      } else {
        showToast(
          out.hasInteractiveTags
            ? `Đã trích phần chữ từ "${file.name}". Muốn giữ nguyên giao diện HTML tương tác, hãy đăng ở mục "Tóm tắt & Tài liệu" (HTML).`
            : state.aiEnabled
              ? `Đã trích chữ từ "${file.name}". Chọn Quét nhanh hoặc Quét sâu để AI xử lý.`
              : `Đã trích chữ từ "${file.name}" và dựng xem trước.`,
          out.hasInteractiveTags ? 4800 : 3200
        );
      }
    } catch (err) {
      showToast(err?.message || 'Không đọc được tệp.');
    }
  }

  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    handleImportedFile(f);
  });
  uploadBar.addEventListener('dragover', (e) => {
    e.preventDefault();
    uploadBar.style.borderColor = 'rgba(255,255,255,0.6)';
  });
  uploadBar.addEventListener('dragleave', () => {
    uploadBar.style.borderColor = '';
  });
  uploadBar.addEventListener('drop', (e) => {
    e.preventDefault();
    uploadBar.style.borderColor = '';
    handleImportedFile(e.dataTransfer?.files?.[0]);
  });

  async function runTargetedAiRepair() {
    if (state.selectedKind !== 'quiz') return runAiConvertNow();
    const failingIndices = [];
    const failingRawPayload = [];

    state.currentQuestions.forEach((q, idx) => {
      if (isQuestionMissingAnswer(q)) {
        const rawItem = state.uploadedRawItemsByKey.get(q.question_key);
        if (rawItem) {
          failingIndices.push(idx);
          failingRawPayload.push(rawItem);
        }
      }
    });

    if (!failingRawPayload.length) {
      return runAiConvertNow();
    }

    const abortCtrl = new AbortController();
    setActiveAbort(abortCtrl);
    state.aiRunning = true;
    state.aiPickerOpen = false;
    syncAiRowState();
    aiProgressWrap.hidden = false;

    const maxRepairChunkChars = 3600;
    const jsonChunks = [];
    const chunkTargetIndices = [];
    let batchItems = [];
    let batchIndices = [];
    let batchLen = 2; // []

    for (let k = 0; k < failingRawPayload.length; k += 1) {
      const item = failingRawPayload[k];
      const targetIdx = failingIndices[k];
      const serialized = JSON.stringify(item);
      if (!serialized) continue;
      if (batchItems.length > 0 && batchLen + serialized.length + 1 > maxRepairChunkChars) {
        jsonChunks.push(JSON.stringify(batchItems));
        chunkTargetIndices.push(batchIndices);
        batchItems = [];
        batchIndices = [];
        batchLen = 2;
      }
      if (serialized.length > maxRepairChunkChars) {
        jsonChunks.push(JSON.stringify([item]).slice(0, maxRepairChunkChars + 500));
        chunkTargetIndices.push([targetIdx]);
      } else {
        batchItems.push(item);
        batchIndices.push(targetIdx);
        batchLen += serialized.length + 1;
      }
    }
    if (batchItems.length > 0) {
      jsonChunks.push(JSON.stringify(batchItems));
      chunkTargetIndices.push(batchIndices);
    }

    const { okEntries, okResults, failed, missingAuth, aborted } = await runAiConvertChunks({
      sb,
      rawText: '',
      customChunks: jsonChunks,
      selectedKind: 'quiz',
      selectedSubject: state.selectedSubject,
      lessonTitle: getCurrentLessonObj()?.title,
      aiMode: 'format',
      abortCtrl,
      onProgress: (cur, total, pct) => {
        aiProgressLbl.textContent = `Đang kiểm tra và sửa ${failingRawPayload.length} câu lỗi bằng AI (lô ${cur}/${total})...`;
        aiProgressFill.style.width = `${pct}%`;
      },
      onQuota: (q) => {
        state.quotaData = {
          ...(state.quotaData || {}),
          ai_used: q.used,
          ai_limit: q.limit,
          ai_unlimited: Boolean(q.unlimited),
        };
        refreshAiLabel();
      },
    });

    aiProgressWrap.hidden = true;
    state.aiRunning = false;

    if (aborted) {
      syncAiRowState();
      return false;
    }
    if (missingAuth) {
      syncAiRowState();
      showToast('Phiên đăng nhập hết hạn, vui lòng đăng nhập lại.');
      return false;
    }
    if (!okResults.length) {
      state.aiPickerOpen = true;
      syncAiRowState();
      showToast(failed[0] ? `AI kiểm & sửa lỗi: ${failed[0]}` : 'AI chưa sửa được các câu lỗi này.');
      return false;
    }

    let fixedCount = 0;
    for (const entry of okEntries || []) {
      const targetGroup = chunkTargetIndices[entry.chunkIndex];
      if (!Array.isArray(targetGroup) || !targetGroup.length) continue;
      const repairedChunk = aiQuizResultsToQuestions([entry.result]).questions || [];
      const n = Math.min(repairedChunk.length, targetGroup.length);
      for (let i = 0; i < n; i += 1) {
        const targetIdx = targetGroup[i];
        const keepKey = state.currentQuestions[targetIdx]?.question_key;
        state.currentQuestions[targetIdx] = {
          ...repairedChunk[i],
          question_key: keepKey || repairedChunk[i].question_key,
        };
        fixedCount += 1;
      }
    }

    state.aiLastMode = 'scan';
    state.aiRanForCurrentText = true;
    state.dirty = true;
    rebuildPreviewContent(true);
    syncAiRowState();
    showToast(
      fixedCount > 0
        ? `AI đã kiểm tra & cập nhật lại ${fixedCount}/${failingIndices.length} câu lỗi!`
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

    // 1. Quét nhanh trên JSON đã nạp mà có câu lỗi -> sửa trực tiếp các câu lỗi
    if (
      mode === 'scan' &&
      state.selectedKind === 'quiz' &&
      state.uploadedRawItemsByKey.size > 0 &&
      state.currentQuestions.some((q) => isQuestionMissingAnswer(q))
    ) {
      return runTargetedAiRepair();
    }

    // 2. Chiến lược Lai thông minh cho Quét nhanh (Quiz text): kiểm tra bộ quét Web 0ms trước
    const raw = (state.rawText || state.uploadedRawSource || '').trim();
    const hasUploadedJsonItems =
      state.selectedKind === 'quiz' && !state.rawText.trim() && state.uploadedRawItemsByKey.size > 0;

    if (mode === 'scan' && !forceAi && state.selectedKind === 'quiz' && !hasUploadedJsonItems && raw) {
      const localRes = parseRawQuizDetailed(raw);
      const diag = localRes.diagnostics;
      const isCleanLocal =
        localRes.questions.length >= 2 &&
        diag?.confidence === 'high' &&
        diag?.missingAnswerCount === 0 &&
        diag?.oversizedOptionCount === 0;
      if (isCleanLocal && state.aiLastMode !== 'scan') {
        state.currentQuestions = localRes.questions;
        if (!state.currentTitle.trim() && localRes.title) {
          state.currentTitle = localRes.title;
          titleInput.value = state.currentTitle;
        }
        state.aiLastMode = 'scan';
        state.aiRanForCurrentText = true;
        state.dirty = true;
        rebuildPreviewContent(true);
        syncAiRowState();
        showToast(
          `Đã quét nhanh ${localRes.questions.length} câu trên web (đủ 100% đáp án · 0 lượt AI). Bấm lại ON nếu muốn AI kiểm tra thêm.`,
          4200
        );
        return true;
      }
    }

    return runAiConvertNow(mode);
  }

  async function runAiConvertNow(explicitMode = null) {
    const hasUploadedJsonItems =
      state.selectedKind === 'quiz' &&
      !state.rawText.trim() &&
      state.uploadedRawItemsByKey.size > 0;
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

    const abortCtrl = new AbortController();
    setActiveAbort(abortCtrl);
    state.aiRunning = true;
    state.aiPickerOpen = false;
    syncAiRowState();
    aiProgressWrap.hidden = false;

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
    } = await runAiConvertChunks({
      sb,
      rawText: customChunks ? '' : raw,
      customChunks,
      selectedKind: state.selectedKind,
      selectedSubject: state.selectedSubject,
      lessonTitle: getCurrentLessonObj()?.title,
      aiMode: effectiveAiMode,
      abortCtrl,
      onProgress: (cur, total, pct) => {
        aiProgressLbl.textContent =
          effectiveAiMode === 'format'
            ? `Đang quét sâu & chuẩn hóa LaTeX (lô ${cur}/${total})...`
            : `Đang quét nhanh cấu trúc (lô ${cur}/${total})...`;
        aiProgressFill.style.width = `${pct}%`;
      },
      onQuota: (q) => {
        state.quotaData = {
          ...(state.quotaData || {}),
          ai_used: q.used,
          ai_limit: q.limit,
          ai_unlimited: Boolean(q.unlimited),
        };
        refreshAiLabel();
      },
    });

    aiProgressWrap.hidden = true;
    state.aiRunning = false;

    if (aborted) {
      syncAiRowState();
      return false;
    }
    if (missingAuth) {
      syncAiRowState();
      showToast('Phiên đăng nhập hết hạn, vui lòng đăng nhập lại.');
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
          ? applyScanMarkersToQuiz(okEntries, { externalAnswerKey, externalExplainKey })
          : aiQuizResultsToQuestions(okResults, { externalAnswerKey, externalExplainKey });
      if (!state.currentTitle.trim() && mapped.title) {
        state.currentTitle = mapped.title;
        titleInput.value = state.currentTitle;
      }
      state.currentQuestions = mapped.questions;
      missingCount = mapped.unknownAnswerCount || 0;
    } else {
      const mapped =
        mode === 'scan' ? applyScanMarkersToDoc(okEntries) : aiBlocksToTipTapDoc(okResults);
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

    const extraNotes = [];
    if (missingCount > 0) extraNotes.push(`${missingCount} câu chưa có đáp án`);
    if (truncatedChars > 0) extraNotes.push(`đã cắt bớt ${truncatedChars.toLocaleString('vi-VN')} ký tự vượt giới hạn 60.000`);
    if (failed.length) extraNotes.push(`${failed.length} lô lỗi`);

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

  async function ensureContributionCreated() {
    resetDraftIdentityIfMetaChanged();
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

  async function saveDraftToServer({ silent = false } = {}) {
    if (state.saving) return false;
    state.saving = true;
    saveDraftBtn.disabled = true;
    try {
      const ok = await ensureContributionCreated();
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
      if (state.createdAccessCode) {
        shareInfoChip.hidden = false;
        shareInfoChip.textContent = `Mã bài: ${state.createdAccessCode}`;
      }
      if (!silent) showToast('Đã lưu bản nháp lên tài khoản.');
      return true;
    } catch (err) {
      if (!silent) showToast(translateError(err));
      return false;
    } finally {
      state.saving = false;
      saveDraftBtn.disabled = false;
    }
  }

  async function handleCopyShareLink() {
    try {
      copyLinkBtn.disabled = true;
      const ok = await saveDraftToServer({ silent: true });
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
        showToast('Không sao chép được liên kết. Vui lòng thử lại.');
        return;
      }
      if (state.createdAccessCode) {
        shareInfoChip.hidden = false;
        shareInfoChip.textContent = `Mã: ${state.createdAccessCode}`;
      }
      showToast(
        state.selectedVisibility === 'private'
          ? 'Đã sao chép liên kết (bài đang ở chế độ Riêng tư).'
          : state.createdAccessCode
            ? `Đã sao chép liên kết chia sẻ (Mã: ${state.createdAccessCode})!`
            : 'Đã sao chép liên kết bài viết!'
      );
    } catch (err) {
      showToast(translateError(err));
    } finally {
      copyLinkBtn.disabled = false;
    }
  }

  async function handleSubmitContribution() {
    // Luồng Giáo viên giao bài cho lớp (thống nhất ngay trong cùng modal)
    if (state.isClassAssignment) {
      if (!state.currentTitle.trim()) {
        showToast('Vui lòng nhập tiêu đề bài giao lớp.');
        titleInput.focus();
        return;
      }
      if (state.attachMode === 'attach' && !state.attachedContributionId && !state.editClassPost?.id) {
        showToast('Hãy chọn một bộ đề đã duyệt để đính kèm.');
        return;
      }

      if (state.attachMode === 'create' && !state.editClassPost?.id) {
        const draft = computeEffectiveDraft();
        const val = validateContributionDraft(draft);
        refreshValidationAndButtons();
        if (val.hasErrors) {
          showToast('Vui lòng bổ sung các mục đang báo đỏ trước khi giao bài.');
          return;
        }
      }

      submitBtn.disabled = true;
      try {
        let linkedContributionId = state.attachedContributionId || null;
        let bodyDoc = state.currentDoc || (state.rawText.trim() ? markdownToDoc(state.rawText) : sanitizeDoc(null));

        if (state.attachMode === 'create' && !state.editClassPost?.id) {
          state.selectedScope = 'class';
          const primaryCid = Array.from(state.assignClassIds)[0] || state.selectedClassId;
          if (primaryCid) state.selectedClassId = primaryCid;

          const saved = await saveDraftToServer({ silent: true });
          if (!saved) return;

          const res = await callWithPasswordConfirm(() =>
            sb.rpc('submit_revision', { p_revision: state.createdRevisionId })
          );
          if (res?.cancelled) return;
          if (res?.error) throw res.error;
          linkedContributionId = state.createdContributionId;
          bodyDoc = computeEffectiveDraft().body;
        }

        const postRes = await saveTeacherClassPostRecords({
          sb,
          state,
          bodyDoc,
          contributionId: linkedContributionId,
        });

        showToast(
          postRes.updated
            ? 'Đã cập nhật bài giao lớp.'
            : `Đã giao bài tới ${postRes.count} lớp.`,
          3600
        );
        invalidateDataCache();
        loadForCurrentState({ force: true });
        window.dispatchEvent(new CustomEvent('knowverse:class-assignments-changed'));
        ctx.onSaved?.();
        ctx.onSubmitted?.({ contributionId: linkedContributionId, autoApproved: true });
        modal.close();
      } catch (err) {
        showToast(translateError(err), 4000);
      } finally {
        submitBtn.disabled = false;
      }
      return;
    }

    const draft = computeEffectiveDraft();
    const val = validateContributionDraft(draft);
    refreshValidationAndButtons();
    if (val.hasErrors) {
      showToast('Vui lòng bổ sung các mục đang báo đỏ trước khi gửi.');
      return;
    }

    submitBtn.disabled = true;
    saveDraftBtn.disabled = true;
    try {
      const saved = await saveDraftToServer({ silent: true });
      if (!saved) return;

      const res = await callWithPasswordConfirm(() =>
        sb.rpc('submit_revision', { p_revision: state.createdRevisionId })
      );
      if (res?.cancelled) return;
      if (res?.error) throw res.error;

      const { data: checkRow } = await sb
        .from('contributions')
        .select('id, published_revision_id, access_code')
        .eq('id', state.createdContributionId)
        .maybeSingle();

      const autoApproved = checkRow?.published_revision_id === state.createdRevisionId;
      const code = checkRow?.access_code || state.createdAccessCode;
      if (autoApproved || state.selectedVisibility === 'private' || state.selectedVisibility === 'unlisted') {
        state.isShareable = true;
        copyLinkBtn.hidden = false;
      }
      if (!autoApproved) triggerMailOutbox();

      const msg =
        state.selectedVisibility === 'private'
          ? 'Đã lưu bài ở chế độ Riêng tư.'
          : autoApproved && code
            ? `Đã lưu và tạo mã chia sẻ: ${code}.`
            : autoApproved
              ? 'Đã đăng bài thành công.'
              : 'Đã gửi bài chờ duyệt.';
      showToast(msg, 3800);
      invalidateDataCache();
      loadForCurrentState({ force: true });
      window.KnowVersePortal?.refreshAccountOverlay?.();
      ctx.onSubmitted?.({
        contributionId: state.createdContributionId,
        revisionId: state.createdRevisionId,
        autoApproved,
      });
      modal.close();
    } catch (err) {
      showToast(translateError(err), 4000);
    } finally {
      submitBtn.disabled = false;
      saveDraftBtn.disabled = false;
    }
  }

  host.append(
    contextBar,
    topTitleRow,
    gridRow,
    fileInput,
    imgInput,
    uploadBar,
    teacherCtrl?.element || null,
    settingsBox,
    previewCard
  );
  syncScopeRow();
  syncVisButtons();
  syncKindUI();
  syncTeacherComposerUI();

  reattachLenis(scrollWrap, host);
  if (animDir !== 0) animateStepTransition(host, animDir);
}

export function openCreateContributionModal(ctx = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) {
    showToast('Bạn cần đăng nhập để đăng bài.');
    return;
  }

  const lockedFromContext = Boolean(
    (ctx.lockSubject && ctx.lockKind && ctx.subjectId) ||
      ctx.editClassPost?.id ||
      (ctx.lockSubject && ctx.subjectId && ctx.teacherAssignMode)
  );
  const headerPillHost = h('div', { className: 'kv-pill-row' });

  openOverlay({
    id: 'kvCreateContribOverlay',
    closeOnBackdrop: false,
    title: lockedFromContext ? `Đăng bài · ${ctx.subjectName || 'Môn học'}` : 'Tạo bài mới',
    subtitle: lockedFromContext
      ? [
          ctx.lessonTitle || '',
          ctx.defaultKind === 'quiz'
            ? 'Tự luyện & Bộ đề'
            : ctx.defaultKind === 'summary' || ctx.defaultKind === 'artifact'
              ? 'Tóm tắt & Tài liệu'
              : 'Lý thuyết',
        ]
          .filter(Boolean)
          .join(' · ')
      : '',
    size: 'detail',
    headerExtra: headerPillHost,
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      let lenisCtrl = null;
      const cleanups = [];
      let abortCtrl = null;
      const runCleanups = () => cleanups.splice(0).forEach((fn) => fn());
      const reattachLenis = (wrap, content) => {
        lenisCtrl?.destroy?.();
        lenisCtrl = attachScopedLenis(wrap, content);
      };

      modal.onCleanup(() => {
        abortCtrl?.abort();
        runCleanups();
        lenisCtrl?.destroy?.();
      });

      host.appendChild(renderStateBox('loading', 'Đang chuẩn bị trình đăng bài...'));

      (async () => {
        try {
          const [has05b, choicesRes, quotaRes] = await Promise.all([
            probeSchema05b(sb),
            fetchLessonChoices(sb, ctx.subjectId, ctx.gradeId, { classId: ctx.classId || ctx.defaultClassId || null }),
            Promise.resolve(sb.rpc('my_quota')).catch(() => ({ data: null })),
          ]);

          const { subjects, lessonsBySubject, allLessonsBySubject, defaultSub, classSubjectMap } = choicesRes;
          const quotaData = quotaRes?.data || null;

          clearEl(headerPillHost);
          headerPillHost.appendChild(
            h('span', { className: 'kv-up-limit-pill', title: 'Hạn mức bài đăng của bạn' }, buildLimitPillText(quotaData))
          );

          if (!subjects.length) {
            await swapLoadingToContent(host, () => {
              host.appendChild(renderStateBox('empty', 'Chưa có môn học nào trên hệ thống.'));
            });
            return;
          }

          const selectedSubject = defaultSub || subjects[0];
          const curScope = getScope();
          const baseKind = ['knowledge', 'quiz', 'summary', 'artifact'].includes(ctx.defaultKind)
            ? ctx.defaultKind
            : 'knowledge';

          const initialDoc =
            ctx.editClassPost?.body?.type === 'doc'
              ? sanitizeDoc(ctx.editClassPost.body)
              : ctx.initialBody && ctx.initialBody.type === 'doc'
                ? sanitizeDoc(ctx.initialBody)
                : null;

          const state = {
            quotaData,
            selectedSubject,
            selectedLessonId:
              ctx.lessonId !== undefined
                ? ctx.lessonId || ''
                : lessonsBySubject.get(selectedSubject.id)?.[0]?.id || '',
            selectedKind: ctx.teacherResourceMode && baseKind === 'knowledge' ? 'summary' : baseKind,
            selectedScope: ['public', 'school', 'class'].includes(ctx.defaultScope)
              ? ctx.defaultScope
              : curScope?.type || 'public',
            selectedClassId: ctx.defaultClassId || (curScope?.type === 'class' ? curScope.id : null),
            selectedVisibility: ['scope', 'unlisted', 'private'].includes(ctx.defaultVisibility)
              ? ctx.defaultVisibility
              : 'scope',
            currentTitle: String(ctx.initialTitle || ''),
            rawText: initialDoc ? docToMarkdown(initialDoc) : '',
            uploadedRawSource: '',
            uploadedRawItemsByKey: new Map(),
            summaryRawCache: '',
            artifactRawCache: ctx.initialBody?.html ? String(ctx.initialBody.html) : '',
            aiEnabled: false,
            aiMode: 'scan',
            aiPickerOpen: false,
            aiLastMode: null,
            aiRunning: false,
            aiRanForCurrentText: false,
            isShareable: false,
            isClassAssignment: Boolean(ctx.teacherAssignMode || ctx.editClassPost),
            assignSection:
              ctx.assignSection ||
              ctx.editClassPost?.section ||
              mapKindToTeacherSection(ctx.defaultKind || 'knowledge'),
            assignClassIds: new Set(
              [ctx.classId || ctx.defaultClassId || (curScope?.type === 'class' ? curScope.id : null)].filter(Boolean)
            ),
            assignDueAt: ctx.editClassPost?.due_at ? toDatetimeLocalValue(ctx.editClassPost.due_at) : '',
            attachMode: ctx.editClassPost ? 'notice' : 'create',
            attachedContributionId: ctx.editClassPost?.contribution_id || null,
            editClassPost: ctx.editClassPost || null,
            currentDoc: initialDoc,
            currentHtml: ctx.initialBody?.html ? String(ctx.initialBody.html) : '',
            currentQuestions: Array.isArray(ctx.initialQuestions) ? [...ctx.initialQuestions] : [],
            currentTimeLimitSec: Number(ctx.initialBody?.time_limit_sec) > 0 ? Number(ctx.initialBody.time_limit_sec) : 0,
            currentSessionQuestionCount:
              Number.isInteger(Number(ctx.initialBody?.session_question_count)) && Number(ctx.initialBody.session_question_count) > 0
                ? Number(ctx.initialBody.session_question_count)
                : null,
            currentShuffleQuestions: ctx.initialBody?.shuffle_questions !== false,
            createdContributionId: null,
            createdRevisionId: null,
            createdAccessCode: null,
            createdMetaKey: '',
            dirty: true,
            saving: false,
          };

          const resetDraftIdentityIfMetaChanged = () => {
            if (!state.createdContributionId) return;
            const nextKey = buildDraftMetaKey({
              subjectId: state.selectedSubject?.id,
              lessonId: state.selectedLessonId,
              kind: state.selectedKind,
              scope: state.selectedScope,
              classId: state.selectedClassId,
              visibility: state.selectedVisibility,
            });
            if (nextKey !== state.createdMetaKey) {
              state.createdContributionId = null;
              state.createdRevisionId = null;
              state.createdAccessCode = null;
              state.createdMetaKey = '';
              state.isShareable = false;
              state.dirty = true;
            }
          };

          const openStep1 = () =>
            renderStep1Picker({
              me,
              curScope,
              host,
              scrollWrap,
              modal,
              state,
              subjects,
              allLessonsBySubject,
              cleanups,
              runCleanups,
              resetDraftIdentityIfMetaChanged,
              reattachLenis,
              onContinue: () => openStep2(1),
            });

          const openStep2 = (animDir = 0) =>
            renderStep2Composer({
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
              setAbortCtrl: (ctrl) => {
                abortCtrl = ctrl;
              },
              onBackToStep1: openStep1,
              animDir,
            });

          await swapLoadingToContent(host, () => {
            if (lockedFromContext) openStep2(0);
            else openStep1();
          });
        } catch (err) {
          console.error('[KV_EDITOR] Lỗi mở trình đăng bài:', err);
          clearEl(host);
          host.appendChild(renderStateBox('error', translateError(err)));
        }
      })();
    },
  });
}
