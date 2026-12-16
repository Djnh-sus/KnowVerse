// src/features/editor/editor-modal.js — Điều phối trình Tạo & Tải bài mới (Step 1 chọn môn -> Step 2 soạn/tải/AI/xem trước).
import { getMe } from '../../app/session.js';
import { getScope } from '../../app/scope.js';
import { probeSchema05b } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { buildShareUrl, copyTextToClipboard } from '../../app/content-router.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { triggerPushOutbox } from '../../app/push-client.js';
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
  wrapQuestionsForAi,
} from '../upload/structure-scanner.js';
import { cleanHtmlToMarkdown } from '../upload/html-cleaner.js';
import { parseAnswerKeyInput, mergeAnswerKeyIntoQuestions } from '../upload/answer-key-parser.js';
import {
  canUseTeacherAssignment,
  mountTeacherAssignPanel,
  saveTeacherClassPostRecords,
  mapKindToTeacherSection,
  toDatetimeLocalValue,
  TEACHER_SECTION_CHOICES,
} from './teacher-assign-panel.js';
import { openQuestionBankPicker } from './question-bank-picker.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import {
  createCustomSelect,
  createSubjectGradePicker,
  createSlidingTabs,
} from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { attachScopedLenis, openConfirmDialog } from '../../ui/modal.js';
import {
  getActiveShellPageId,
  openShellPage,
  pushShellSubView,
  closeShellPage,
  createShellBackButton,
} from '../../ui/shell/full-page.js';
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

function cloneQuestionsSnapshot(questions) {
  try {
    return JSON.parse(JSON.stringify(Array.isArray(questions) ? questions : []));
  } catch {
    return Array.isArray(questions) ? questions.map((q) => ({ ...q })) : [];
  }
}

function normalizeMathTypeWarnings(raw) {
  if (!raw) return { count: 0, items: [] };
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return { count: Math.trunc(raw), items: [] };
  }
  if (!Array.isArray(raw)) return { count: 0, items: [] };
  const items = [];
  const seen = new Set();
  for (const entry of raw) {
    if (!entry) continue;
    const text =
      typeof entry === 'string'
        ? entry.trim()
        : String(entry.message || entry.reason || entry.label || '').trim();
    if (text && !seen.has(text)) {
      seen.add(text);
      items.push(text);
    }
  }
  return { count: raw.length, items };
}

function extractImportDiagnostics(primary, secondary = null) {
  const skippedPrimary = Number(primary?.skippedEssayCount ?? primary?.diagnostics?.skippedEssayCount ?? 0) || 0;
  const skippedSecondary = Number(secondary?.skippedEssayCount ?? secondary?.diagnostics?.skippedEssayCount ?? 0) || 0;
  const skippedEssayCount = Math.max(0, Math.trunc(skippedSecondary > 0 ? skippedSecondary : skippedPrimary));

  const mtA = normalizeMathTypeWarnings(primary?.mathtypeWarnings ?? primary?.diagnostics?.mathtypeWarnings);
  const mtB = normalizeMathTypeWarnings(secondary?.mathtypeWarnings ?? secondary?.diagnostics?.mathtypeWarnings);
  const combinedItems = [];
  const seen = new Set();
  for (const item of [...mtA.items, ...mtB.items]) {
    if (!seen.has(item)) {
      seen.add(item);
      combinedItems.push(item);
    }
  }
  const mtCount = Math.max(mtA.count, mtB.count, combinedItems.length);
  return {
    skippedEssayCount,
    mathtypeWarnings: mtCount > 0 ? (combinedItems.length ? combinedItems : mtCount) : [],
  };
}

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
      { value: 'artifact', label: 'Tệp HTML tương tác' },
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
  let inlineKindToggle = null;
  let inlineLesSel = null;
  const syncContextKindControl = () => {
    const showArtifactToggle =
      (state.selectedKind === 'summary' || state.selectedKind === 'artifact') &&
      !(state.isClassAssignment && state.attachMode === 'notice');
    if (inlineKindToggle) {
      inlineKindToggle.element.hidden = !showArtifactToggle;
      if (showArtifactToggle) {
        inlineKindToggle.setValue(state.selectedKind === 'artifact' ? 'artifact' : 'summary');
      }
    }
    if (kindChipEl) {
      kindChipEl.hidden = showArtifactToggle;
      kindChipEl.textContent = getKindViLabel(state.selectedKind);
    }
  };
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
    syncContextKindControl();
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

  inlineKindToggle = buildSegmentedControl({
    items: [
      { value: 'summary', label: 'Tóm tắt' },
      { value: 'artifact', label: 'HTML' },
    ],
    value: state.selectedKind === 'artifact' ? 'artifact' : 'summary',
    ariaLabel: 'Chọn Tóm tắt hoặc HTML',
    onChange: (val) => {
      if (val === state.selectedKind) return;
      cancelActiveAiRun({ showNotice: true });
      if (state.selectedKind === 'artifact') {
        state.artifactRawCache = rawTextarea.value;
        state.currentHtml = state.artifactRawCache;
        state.rawText = state.summaryRawCache;
      } else if (state.selectedKind === 'summary') {
        state.summaryRawCache = rawTextarea.value;
        state.rawText = state.artifactRawCache;
      } else {
        state.rawText = val === 'artifact' ? state.artifactRawCache : state.summaryRawCache;
      }
      state.selectedKind = val;
      rawTextarea.value = state.rawText;
      resetDraftIdentityIfMetaChanged();
      syncModalHeaderTitle();
      syncKindUI();
    },
  });
  kindChipEl = h('span', { className: 'kv-chip' }, getKindViLabel(state.selectedKind));
  contextBar.append(contextLeft, h('div', { className: 'kv-pill-row' }, inlineKindToggle.element, kindChipEl));
  syncContextKindControl();

  // 3. Tải tệp & ảnh (và tệp đáp án riêng khi soạn Tự luyện)
  const fileInput = h('input', { type: 'file', accept: '.md,.txt,.html,.htm,.docx,.json', hidden: true });
  const answerFileInput = h('input', {
    type: 'file',
    accept: '.docx,.xlsx,.html,.htm,.txt,.md,.json',
    hidden: true,
  });
  const imgInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const uploadBar = h(
    'button',
    { type: 'button', className: 'kv-up-upload-bar', onClick: () => fileInput.click() },
    'Tải tệp lên (.md, .txt, .docx, .html, .json)'
  );
  const answerUploadBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-up-answer-bar',
      hidden: state.selectedKind !== 'quiz',
      onClick: () => answerFileInput.click(),
    },
    state.externalAnswerKeyFileName
      ? `Đáp án: ${state.externalAnswerKeyFileName} (Đổi tệp)`
      : 'Nhập tệp đáp án riêng'
  );
  const uploadRow = h('div', { className: 'kv-up-upload-row' }, uploadBar, answerUploadBtn);

  // 4. 3 hàng cài đặt: AI format / Phạm vi / Chế độ hiển thị
  const aiLabelSpan = h('span', null, '');
  let activeAiAbortCtrl = null;
  let aiRunSeq = 0;
  const setActiveAbort = (ctrl) => {
    activeAiAbortCtrl = ctrl;
    setAbortCtrl(ctrl);
  };
  let cancelActiveAiRun = () => {};

  const aiQuickBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-ai-mode-btn',
      title: 'Quét nhanh: tách câu trực tiếp và nhờ AI đánh dấu cấu trúc, giữ nguyên chữ gốc',
      onClick: () => handleChooseAiMode('scan'),
    },
    'Quét nhanh'
  );
  const aiDeepBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-ai-mode-btn',
      title: 'Quét sâu: nhờ AI chuẩn hóa cấu trúc và công thức toán học theo từng phần',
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
      { value: 'on', label: 'Bật' },
      { value: 'off', label: 'Tắt' },
    ],
    value: state.aiEnabled ? 'on' : 'off',
    ariaLabel: 'Bật tắt AI hỗ trợ',
    onChange: (val) => {
      state.aiEnabled = val === 'on';
      if (state.aiEnabled) {
        state.aiPickerOpen = true;
      } else {
        state.aiPickerOpen = false;
        cancelActiveAiRun();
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

  const aiProgressWrap = h('div', { className: 'kv-app-stack kv-ai-progress-wrap', hidden: true });
  const aiProgressLbl = h('span', { className: 'kv-app-meta kv-ai-progress-lbl' }, '');
  const aiProgressCount = h('span', { className: 'kv-app-meta kv-ai-progress-count' }, '');
  const aiProgressTrack = h('div', {
    className: 'kv-ai-seg-track',
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': '1',
    'aria-valuenow': '0',
  });
  aiProgressWrap.append(h('div', { className: 'kv-ai-progress-head' }, aiProgressLbl, aiProgressCount), aiProgressTrack);

  let aiProgressSegs = [];
  let aiProgressDoneCount = 0;
  const resetAiProgress = () => {
    aiProgressWrap.hidden = true;
    aiProgressLbl.textContent = '';
    aiProgressCount.textContent = '';
    aiProgressTrack.replaceChildren();
    aiProgressSegs = [];
    aiProgressDoneCount = 0;
  };
  const updateAiProgress = (label, cur, total, meta = null) => {
    const safeTotal = Math.max(1, Number(meta?.total || total || 1));
    if (aiProgressSegs.length !== safeTotal) {
      aiProgressTrack.replaceChildren();
      aiProgressSegs = [];
      aiProgressDoneCount = 0;
      for (let idx = 0; idx < safeTotal; idx += 1) {
        const seg = h('span', { className: 'kv-ai-seg is-pending', 'aria-hidden': 'true' });
        aiProgressSegs.push(seg);
        aiProgressTrack.appendChild(seg);
      }
      aiProgressTrack.setAttribute('aria-valuemax', String(safeTotal));
    }
    const segIdx = Number.isInteger(meta?.index)
      ? Math.max(0, Math.min(safeTotal - 1, meta.index))
      : Math.max(0, Math.min(safeTotal - 1, Number(cur || 1) - 1));
    const status = meta?.status === 'done' || meta?.status === 'error' ? meta.status : 'active';
    const seg = aiProgressSegs[segIdx];
    if (seg) {
      const wasDone = seg.classList.contains('is-done');
      seg.classList.remove('is-pending', 'is-active', 'is-done', 'is-error');
      seg.classList.add(`is-${status}`);
      if (status === 'done' && !wasDone) aiProgressDoneCount += 1;
    }
    if (status === 'active' || !aiProgressLbl.textContent) {
      aiProgressLbl.textContent = label;
    }
    aiProgressCount.textContent = safeTotal > 1 ? `${aiProgressDoneCount}/${safeTotal}` : '';
    aiProgressTrack.setAttribute('aria-valuenow', String(aiProgressDoneCount));
    aiProgressTrack.setAttribute('aria-label', aiProgressLbl.textContent || 'Tiến độ xử lý AI');
  };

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
    const isNotice = isAssign && state.attachMode === 'notice';
    uploadRow.hidden = isAttach;
    uploadBar.hidden = isAttach;
    answerUploadBtn.hidden = isAttach || state.selectedKind !== 'quiz';
    gridRow.hidden = isAttach;
    if (previewHeadRow) previewHeadRow.hidden = isAttach;
    if (quizSettingsSlot) quizSettingsSlot.hidden = isAttach || isNotice || state.selectedKind !== 'quiz';
    previewHost.hidden = isAttach;
    if (isAttach) {
      valBannerHost.hidden = true;
      scanDiagHost.hidden = true;
      answerMergeHost.hidden = true;
      importNoticeHost.hidden = true;
    } else {
      syncAnswerMergeBanner();
      syncImportNoticeBanner();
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
          cancelActiveAiRun({ showNotice: true });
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
          cancelActiveAiRun({ showNotice: true });
          const secCfg = TEACHER_SECTION_CHOICES.find((s) => s.value === secVal);
          if (secCfg && !state.editClassPost?.id) {
            if (state.attachMode === 'create') {
              state.selectedKind = secCfg.defaultKind;
              resetDraftIdentityIfMetaChanged();
              syncKindUI();
            } else if (state.attachMode === 'notice' && state.selectedKind !== 'knowledge') {
              state.selectedKind = 'knowledge';
              syncKindUI();
            }
          }
          syncTeacherComposerUI();
        },
        onAttachModeChanged: (nextMode) => {
          cancelActiveAiRun({ showNotice: true });
          if (state.isClassAssignment && !state.editClassPost?.id) {
            if (nextMode === 'notice') {
              state.attachedContributionId = null;
              if (state.selectedKind !== 'knowledge') {
                state.selectedKind = 'knowledge';
                syncKindUI();
              }
            } else if (nextMode === 'create') {
              const secCfg = TEACHER_SECTION_CHOICES.find((s) => s.value === state.assignSection);
              if (secCfg && state.selectedKind !== secCfg.defaultKind) {
                state.selectedKind = secCfg.defaultKind;
                resetDraftIdentityIfMetaChanged();
                syncKindUI();
              }
            }
          }
          syncTeacherComposerUI();
          syncVisButtons();
        },
        onOpenQuestionBank: () => {
          cancelActiveAiRun({ showNotice: true });
          openQuestionBankPicker({
            sb,
            subjectId: state.selectedSubject?.id || null,
            subjectName: state.selectedSubject?.name || '',
            onConfirm: (picked) => {
              if (!Array.isArray(picked) || !picked.length) return;
              cancelActiveAiRun();
              state.selectedKind = 'quiz';
              state.currentQuestions = [...state.currentQuestions, ...picked];
              state.dirty = true;
              resetDraftIdentityIfMetaChanged();
              syncKindUI();
              rebuildPreviewContent(true);
              quizSettingsCtrl?.setQuestionPool?.(state.currentQuestions);
              showToast(`Đã thêm ${picked.length} câu từ ngân hàng đề.`);
            },
          });
        },
      })
    : null;
  const answerMergeHost = h('div', { className: 'kv-app-stack', hidden: true });
  const importNoticeHost = h('div', { className: 'kv-app-stack', hidden: true });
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
        if (state.aiRunning) {
          showToast('AI đang xử lý nội dung. Đợi xong hoặc tắt AI trước khi mở soạn nâng cao.');
          return;
        }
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
    answerMergeHost,
    importNoticeHost,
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
        { value: 'on', label: 'Bật', disabled: !canUseAi },
        { value: 'off', label: 'Tắt', disabled: false },
      ],
      isOn ? 'on' : 'off'
    );

    const showPicker = isOn && state.aiPickerOpen && !state.aiRunning;
    aiModePicker.hidden = !showPicker;
    aiQuickBtn.disabled = Boolean(state.aiRunning);
    aiDeepBtn.disabled = Boolean(state.aiRunning);
    const highlightedMode = state.aiMode === 'format' ? 'format' : 'scan';
    aiQuickBtn.classList.toggle('is-active', highlightedMode === 'scan');
    aiDeepBtn.classList.toggle('is-active', highlightedMode === 'format');

    const showChip = isOn && !showPicker && !state.aiRunning && Boolean(state.aiLastMode);
    aiStatusChip.hidden = !showChip;
    if (showChip) {
      aiStatusChip.textContent = state.aiLastMode === 'format' ? 'Đã quét sâu · Đổi' : 'Đã quét nhanh · Đổi';
    }
    const busy = Boolean(state.aiRunning);
    openAdvancedBtn.disabled = busy;
    if (saveDraftBtn) saveDraftBtn.disabled = busy || Boolean(state.saving);
    submitBtn.disabled = busy || Boolean(state.saving);
    copyLinkBtn.disabled = busy || Boolean(state.saving);
  }

  cancelActiveAiRun = ({ showNotice = false } = {}) => {
    const wasRunning = Boolean(state.aiRunning);
    aiRunSeq += 1;
    if (activeAiAbortCtrl) {
      const prev = activeAiAbortCtrl;
      activeAiAbortCtrl = null;
      setAbortCtrl(null);
      try {
        prev.abort();
      } catch {
        // Bỏ qua
      }
    }
    if (wasRunning) {
      state.aiRunning = false;
      resetAiProgress();
      syncAiRowState();
      refreshValidationAndButtons();
      if (showNotice) showToast('Đã dừng quá trình AI đang chạy vì nội dung vừa thay đổi.');
    }
  };
  cleanups.push(() => cancelActiveAiRun());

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
            ...(fixedSessionCount && state.currentTypeQuotas ? { type_quotas: state.currentTypeQuotas } : {}),
            shuffle_questions: Boolean(state.currentShuffleQuestions),
            shuffle_options: Boolean(state.currentShuffleOptions),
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

    const busy = Boolean(state.aiRunning || state.saving);
    submitBtn.disabled = busy;
    if (saveDraftBtn) saveDraftBtn.disabled = busy;
    copyLinkBtn.disabled = busy;
    openAdvancedBtn.disabled = Boolean(state.aiRunning);
    return res;
  }

  function applyLoadedAnswerKeyToQuestions(baseQuestions, { takeSnapshot = false } = {}) {
    if (!state.externalAnswerKey || !Array.isArray(baseQuestions) || !baseQuestions.length) {
      state.answerMergeStats = null;
      return baseQuestions;
    }
    if (takeSnapshot) {
      state.answerMergeSnapshot = cloneQuestionsSnapshot(baseQuestions);
    }
    const merged = mergeAnswerKeyIntoQuestions(baseQuestions, state.externalAnswerKey);
    const nextQuestions = Array.isArray(merged?.questions) ? merged.questions : baseQuestions;
    const missingAfter =
      typeof merged?.missingAfterCount === 'number'
        ? merged.missingAfterCount
        : computeQuizDiagnostics(nextQuestions).missingAnswerCount;
    state.answerMergeStats = {
      matchedCount: Number(merged?.matchedCount || 0),
      overwrittenCount: Number(merged?.overwrittenCount || 0),
      missingAfterCount: missingAfter,
      explainsAddedCount: Number(merged?.explainsAddedCount || 0),
      fileName: state.externalAnswerKeyFileName,
      warnings: Array.isArray(state.externalAnswerKeyResult?.warnings) ? state.externalAnswerKeyResult.warnings : [],
    };
    return nextQuestions;
  }

  function clearExternalAnswerKey({ restoreSnapshot = false } = {}) {
    const hadSnapshot = Boolean(restoreSnapshot && Array.isArray(state.answerMergeSnapshot));
    if (hadSnapshot) {
      state.currentQuestions = cloneQuestionsSnapshot(state.answerMergeSnapshot);
    }
    state.externalAnswerKeyResult = null;
    state.externalAnswerKeyFileName = '';
    state.externalAnswerKey = null;
    state.externalExplainKey = null;
    state.answerMergeSnapshot = null;
    state.answerMergeStats = null;
    answerUploadBtn.textContent = 'Nhập tệp đáp án riêng';
    syncAnswerMergeBanner();
    if (hadSnapshot) {
      state.dirty = true;
      rebuildPreviewContent(true);
      showToast('Đã hoàn tác ghép đáp án riêng.');
    } else {
      showToast('Đã gỡ tệp đáp án riêng.');
    }
  }

  function switchExternalAnswerCode(nextCode) {
    const parsed = state.externalAnswerKeyResult;
    if (!parsed || !parsed.byCode || !parsed.byCode[nextCode]) return;
    parsed.selectedCode = nextCode;
    parsed.activeKey = parsed.byCode[nextCode];
    state.externalAnswerKey = parsed.activeKey;
    state.externalExplainKey = parsed.activeKey;

    if (state.currentQuestions.length > 0) {
      const base = Array.isArray(state.answerMergeSnapshot)
        ? cloneQuestionsSnapshot(state.answerMergeSnapshot)
        : cloneQuestionsSnapshot(state.currentQuestions);
      if (!Array.isArray(state.answerMergeSnapshot)) {
        state.answerMergeSnapshot = cloneQuestionsSnapshot(base);
      }
      state.currentQuestions = applyLoadedAnswerKeyToQuestions(base, { takeSnapshot: false });
      state.dirty = true;
      rebuildPreviewContent(true);
    }
    syncAnswerMergeBanner();
    showToast(`Đã chuyển sang đáp án Mã đề ${nextCode}.`);
  }

  function syncAnswerMergeBanner() {
    clearEl(answerMergeHost);
    if (
      state.selectedKind !== 'quiz' ||
      (state.isClassAssignment && state.attachMode === 'attach') ||
      !state.externalAnswerKeyResult
    ) {
      answerMergeHost.hidden = true;
      return;
    }

    const parsed = state.externalAnswerKeyResult;
    const stats = state.answerMergeStats;
    const codes = Array.isArray(parsed.codes) ? parsed.codes : [];
    const selectedCode = parsed.selectedCode || null;
    const fileName = state.externalAnswerKeyFileName || 'tệp đáp án';
    const keyCount = Number(parsed.activeKey?.count ?? parsed.activeKey?.answers?.size ?? 0);

    let summaryText = '';
    if (stats) {
      const chunks = [`Đã ghép ${stats.matchedCount} câu`];
      if (stats.explainsAddedCount > 0) chunks.push(`+${stats.explainsAddedCount} lời giải`);
      chunks.push(
        stats.missingAfterCount > 0 ? `còn ${stats.missingAfterCount} câu thiếu đáp án` : 'đủ đáp án'
      );
      summaryText = `Tệp đáp án "${fileName}"${selectedCode ? ` (Mã đề ${selectedCode})` : ''}: ${chunks.join(' · ')}.`;
    } else {
      summaryText = `Đã nạp tệp đáp án "${fileName}" (${keyCount} mục${selectedCode ? ` · Mã đề ${selectedCode}` : ''}) — sẽ tự ghép khi nạp đề hoặc quét AI.`;
    }

    const undoBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => clearExternalAnswerKey({ restoreSnapshot: Boolean(state.answerMergeSnapshot) }),
      },
      state.answerMergeSnapshot ? 'Hoàn tác' : 'Gỡ tệp đáp án'
    );

    const banner = h(
      'div',
      {
        className: `kv-answer-merge-banner ${stats && stats.missingAfterCount === 0 ? 'is-complete' : 'is-partial'}`,
      },
      h(
        'div',
        { className: 'kv-answer-merge-head' },
        h('span', { className: 'kv-answer-merge-text' }, summaryText),
        h('div', { className: 'kv-pill-row' }, undoBtn)
      )
    );

    if (codes.length > 1) {
      const codeRow = h(
        'div',
        { className: 'kv-answer-code-row' },
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chọn mã đề:')
      );
      for (const code of codes) {
        const active = code === selectedCode;
        codeRow.appendChild(
          h(
            'button',
            {
              type: 'button',
              className: `kv-code-chip${active ? ' is-active' : ''}`,
              'aria-pressed': String(active),
              onClick: () => {
                if (!active) switchExternalAnswerCode(code);
              },
            },
            `Mã đề ${code}`
          )
        );
      }
      banner.appendChild(codeRow);
    }

    const warns = Array.isArray(parsed.warnings) ? parsed.warnings.filter(Boolean) : [];
    if (warns.length > 0) {
      const warnWrap = h('div', { className: 'kv-answer-merge-warns' });
      warns.slice(0, 2).forEach((w) => {
        warnWrap.appendChild(h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `• ${w}`));
      });
      banner.appendChild(warnWrap);
    }

    answerMergeHost.hidden = false;
    answerMergeHost.appendChild(banner);
  }

  function syncImportNoticeBanner() {
    clearEl(importNoticeHost);
    if (state.isClassAssignment && state.attachMode === 'attach') {
      importNoticeHost.hidden = true;
      return;
    }
    const diag = state.importDiagnostics || { skippedEssayCount: 0, mathtypeWarnings: [] };
    const skippedEssayCount = Number(diag.skippedEssayCount) || 0;
    const mt = normalizeMathTypeWarnings(diag.mathtypeWarnings);
    if (skippedEssayCount <= 0 && mt.count <= 0) {
      importNoticeHost.hidden = true;
      return;
    }

    const box = h('div', { className: 'kv-banner-warn kv-app-stack' });
    if (skippedEssayCount > 0 && state.selectedKind === 'quiz') {
      box.appendChild(
        h(
          'span',
          null,
          `• Đã bỏ qua ${skippedEssayCount} câu tự luận trong tệp (chỉ nhận trắc nghiệm, Đúng/Sai và trả lời ngắn).`
        )
      );
    }
    if (mt.count > 0) {
      box.appendChild(
        h(
          'span',
          null,
          `• Có ${mt.count} công thức MathType chưa giải mã trọn vẹn — kiểm tra lại các chỗ có mốc [Công thức cần kiểm tra] hoặc chạy Quét sâu AI.`
        )
      );
      mt.items.slice(0, 3).forEach((msg) => {
        box.appendChild(h('span', { className: 'kv-app-meta', style: { margin: '0 0 0 12px' } }, `– ${msg}`));
      });
      if (mt.items.length > 3) {
        box.appendChild(
          h(
            'span',
            { className: 'kv-app-meta', style: { margin: '0 0 0 12px' } },
            `… và ${mt.items.length - 3} công thức khác cần rà lại.`
          )
        );
      }
    }

    if (!box.childNodes.length) {
      importNoticeHost.hidden = true;
      return;
    }
    importNoticeHost.hidden = false;
    importNoticeHost.appendChild(box);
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

    const actionsRow = h('div', { className: 'kv-pill-row' });
    if (diag.missingAnswerCount > 0) {
      actionsRow.appendChild(
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: () => answerFileInput.click(),
          },
          state.externalAnswerKeyFileName ? 'Đổi tệp đáp án riêng' : 'Nhập tệp đáp án riêng'
        )
      );
    }

    if (needsRepair && hasAiInputSource()) {
      const btnLabel =
        diag.missingAnswerCount > 0 && state.uploadedRawItemsByKey.size > 0
          ? `AI kiểm và sửa ${diag.missingAnswerCount} câu thiếu đáp án`
          : 'Quét nhanh bằng AI';
      actionsRow.appendChild(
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
    if (actionsRow.childNodes.length > 0) {
      scanDiagHost.appendChild(actionsRow);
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
        typeQuotas: state.currentTypeQuotas,
        shuffleQuestions: state.currentShuffleQuestions,
        shuffleOptions: state.currentShuffleOptions,
        questions: state.currentQuestions,
        onChange: (cfg) => {
          state.currentTimeLimitSec = cfg.timeLimitSec;
          state.currentSessionQuestionCount = cfg.sessionQuestionCount;
          state.currentTypeQuotas = cfg.typeQuotas;
          state.currentShuffleQuestions = cfg.shuffleQuestions;
          state.currentShuffleOptions = cfg.shuffleOptions;
          state.dirty = true;
          refreshValidationAndButtons();
        },
      });
    } else {
      quizSettingsCtrl.setQuestionPool(state.currentQuestions);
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
            quizSettingsCtrl?.setQuestionPool?.(qs);
            syncScanDiagStrip();
            refreshValidationAndButtons();
          },
        });
      }
      syncAnswerMergeBanner();
      syncImportNoticeBanner();
      syncScanDiagStrip();
      refreshValidationAndButtons();
      return;
    }

    answerMergeHost.hidden = true;
    syncImportNoticeBanner();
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
          ? 'Dán mã HTML tương tác hoặc bấm Tải tệp lên bên dưới...'
          : 'Nhập nội dung bài viết...';
    fileInput.accept = state.selectedKind === 'artifact' ? '.html,.htm,text/html' : '.md,.txt,.html,.htm,.docx,.json';
    answerUploadBtn.hidden =
      state.selectedKind !== 'quiz' || (state.isClassAssignment && state.attachMode === 'attach');
    openAdvancedBtn.hidden = state.selectedKind === 'quiz' || state.selectedKind === 'artifact';
    syncModalHeaderTitle();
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
    if (state.aiRunning) cancelActiveAiRun({ showNotice: true });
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

      // Tự động nhận diện nếu người dùng dán thẳng dữ liệu bộ đề / bài viết có cấu trúc
      const jsonHit = detectAndParseJsonInput(state.rawText, state.selectedKind);
      if (jsonHit.matched) {
        if (
          jsonHit.mode === 'direct_quiz' &&
          (state.selectedKind === 'quiz' || !lockedFromContext) &&
          !(state.isClassAssignment && state.attachMode === 'notice')
        ) {
          cancelActiveAiRun();
          state.selectedKind = 'quiz';
          state.importDiagnostics = extractImportDiagnostics(jsonHit);
          const pastedQs = jsonHit.questions || [];
          state.currentQuestions = state.externalAnswerKey
            ? applyLoadedAnswerKeyToQuestions(pastedQs, { takeSnapshot: true })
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
          showToast('Đã nhận diện nội dung bài viết vừa dán.');
          return;
        }
      }

      if (state.selectedKind === 'quiz') {
        if (state.rawText.trim()) {
          const detailed = parseRawQuizDetailed(state.rawText);
          state.importDiagnostics = extractImportDiagnostics(
            { mathtypeWarnings: state.importDiagnostics?.mathtypeWarnings },
            detailed
          );
          state.currentQuestions = state.externalAnswerKey
            ? applyLoadedAnswerKeyToQuestions(detailed.questions, { takeSnapshot: true })
            : detailed.questions;
        } else {
          state.currentQuestions = [];
          state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [] };
          state.answerMergeStats = null;
          state.answerMergeSnapshot = null;
        }
        rebuildPreviewContent(false);
      } else {
        const cleanedMd = state.rawText.trim() ? cleanHtmlToMarkdown(state.rawText, { inline: false }) : '';
        state.currentDoc = cleanedMd ? markdownToDoc(cleanedMd) : null;
        if (!state.rawText.trim()) {
          state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [] };
        }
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
    cancelActiveAiRun({ showNotice: true });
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
        state.importDiagnostics = { skippedEssayCount: 0, mathtypeWarnings: [] };
        state.rawText = out.html;
        state.artifactRawCache = out.html;
        rawTextarea.value = out.html;
        state.currentHtml = out.html;
        state.aiRanForCurrentText = true;
        state.dirty = true;
        resetDraftIdentityIfMetaChanged();
        syncKindUI();
        showToast('Đã nạp tệp HTML tương tác vào khung xem trước.');
        return;
      }

      if (out.mode === 'direct_doc') {
        state.currentDoc = out.doc;
        state.importDiagnostics = extractImportDiagnostics(out);
        state.aiRanForCurrentText = true;
        state.dirty = true;
        rebuildPreviewContent(false);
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
        state.importDiagnostics = extractImportDiagnostics(out);
        const importedQs = out.questions || [];
        state.currentQuestions = state.externalAnswerKey
          ? applyLoadedAnswerKeyToQuestions(importedQs, { takeSnapshot: true })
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
      state.dirty = true;
      updateRawCharInfo();
      if (state.selectedKind === 'quiz') {
        const detailed = parseRawQuizDetailed(state.rawText, {
          tables: out.tables,
          mathtypeWarnings: out.mathtypeWarnings,
        });
        state.importDiagnostics = extractImportDiagnostics(out, detailed);
        state.currentQuestions = state.externalAnswerKey
          ? applyLoadedAnswerKeyToQuestions(detailed.questions, { takeSnapshot: true })
          : detailed.questions;
        const postDiag = computeQuizDiagnostics(state.currentQuestions);
        if (state.aiEnabled) state.aiPickerOpen = true;
        syncAiRowState();
        rebuildPreviewContent(false);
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
      } else {
        state.importDiagnostics = extractImportDiagnostics(out);
        state.currentDoc = markdownToDoc(cleanHtmlToMarkdown(state.rawText, { inline: false }));
      }
      if (state.aiEnabled && !out.hasInteractiveTags) state.aiPickerOpen = true;
      syncAiRowState();
      rebuildPreviewContent(false);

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
      showToast(err?.message || 'Không đọc được tệp.');
    }
  }

  async function handleImportedAnswerFile(file) {
    if (!file) return;
    if (state.selectedKind !== 'quiz') {
      showToast('Chức năng nhập tệp đáp án riêng chỉ áp dụng cho mục Luyện tập.');
      return;
    }
    try {
      const parsed = await parseAnswerKeyInput({ file, standalone: true });
      const activeCount = Number(parsed?.activeKey?.count ?? parsed?.activeKey?.answers?.size ?? 0);
      if (!parsed || !parsed.matched || !parsed.activeKey || activeCount <= 0) {
        const warnNote = parsed?.warnings?.[0] ? ` (${parsed.warnings[0]})` : '';
        showToast(
          `Không tìm thấy bảng hoặc danh sách đáp án trong tệp "${file.name}"${warnNote}. Kiểm tra lại định dạng tệp đáp án.`,
          4400
        );
        return;
      }

      state.externalAnswerKeyResult = parsed;
      state.externalAnswerKeyFileName = file.name;
      state.externalAnswerKey = parsed.activeKey;
      state.externalExplainKey = parsed.activeKey;
      answerUploadBtn.textContent = `Đáp án: ${file.name} (Đổi tệp)`;

      if (state.currentQuestions.length > 0) {
        const baseQs = Array.isArray(state.answerMergeSnapshot)
          ? cloneQuestionsSnapshot(state.answerMergeSnapshot)
          : cloneQuestionsSnapshot(state.currentQuestions);
        state.currentQuestions = applyLoadedAnswerKeyToQuestions(baseQs, {
          takeSnapshot: !Array.isArray(state.answerMergeSnapshot),
        });
        state.dirty = true;
        rebuildPreviewContent(true);
        const st = state.answerMergeStats;
        showToast(
          `Đã ghép đáp án cho ${st?.matchedCount || 0} câu từ "${file.name}"${st?.missingAfterCount ? ` (còn ${st.missingAfterCount} câu thiếu đáp án)` : ' (đủ 100% đáp án)'}.`,
          4200
        );
      } else {
        state.answerMergeStats = null;
        syncAnswerMergeBanner();
        showToast(
          `Đã nạp tệp đáp án "${file.name}" (${activeCount} mục). Nạp tiếp tệp đề để tự động ghép đáp án.`,
          4000
        );
      }
    } catch (err) {
      showToast(err?.message || 'Không đọc được tệp đáp án.');
    }
  }

  fileInput.addEventListener('change', () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    handleImportedFile(f);
  });
  answerFileInput.addEventListener('change', () => {
    const f = answerFileInput.files?.[0];
    answerFileInput.value = '';
    handleImportedAnswerFile(f);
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
  answerUploadBtn.addEventListener('dragover', (e) => {
    e.preventDefault();
    answerUploadBtn.style.borderColor = 'rgba(147,197,253,0.75)';
  });
  answerUploadBtn.addEventListener('dragleave', () => {
    answerUploadBtn.style.borderColor = '';
  });
  answerUploadBtn.addEventListener('drop', (e) => {
    e.preventDefault();
    answerUploadBtn.style.borderColor = '';
    handleImportedAnswerFile(e.dataTransfer?.files?.[0]);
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

    cancelActiveAiRun();
    const runSeq = ++aiRunSeq;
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
    let batchLen = 0;

    for (let k = 0; k < failingRawPayload.length; k += 1) {
      const item = failingRawPayload[k];
      const targetIdx = failingIndices[k];
      const targetKey = state.currentQuestions[targetIdx]?.question_key || `q_${targetIdx}`;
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
        jsonChunks.push(serialized.slice(0, maxRepairChunkChars + 500));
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

    let okEntries = [];
    let okResults = [];
    let failed = [];
    let missingAuth = false;
    let aborted = false;
    try {
      const chunkRes = await runAiConvertChunks({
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
          updateAiProgress(label, cur, total, meta);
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
      okEntries = chunkRes.okEntries;
      okResults = chunkRes.okResults;
      failed = chunkRes.failed;
      missingAuth = chunkRes.missingAuth;
      aborted = chunkRes.aborted;

      if (!aborted && runSeq === aiRunSeq && okResults.length > 0 && aiProgressSegs.length > 1) {
        await new Promise((r) => setTimeout(r, 180));
      }
    } finally {
      if (runSeq === aiRunSeq) {
        resetAiProgress();
        state.aiRunning = false;
        setActiveAbort(null);
        syncAiRowState();
      }
    }

    if (aborted || runSeq !== aiRunSeq || state.selectedKind !== 'quiz') {
      return false;
    }
    if (missingAuth) {
      showToast('Phiên đăng nhập hết hạn, hãy đăng nhập lại.');
      return false;
    }
    if (!okResults.length) {
      state.aiPickerOpen = true;
      syncAiRowState();
      showToast(failed[0] ? `AI kiểm tra lỗi: ${failed[0]}` : 'AI chưa bổ sung được các câu còn thiếu.');
      return false;
    }

    let fixedCount = 0;
    const normalizeStemForMatch = (docObj) =>
      docToMarkdown(docObj || { type: 'doc', content: [] })
        .toLowerCase()
        .replace(/[^a-z0-9\u00c0-\u1ef9]+/gi, ' ')
        .trim()
        .slice(0, 90);

    for (const entry of okEntries || []) {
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
          if (repStem && stemToTargetIdx.has(repStem)) {
            matchedIdx = stemToTargetIdx.get(repStem);
          } else if (repairedChunk.length === targetGroup.length) {
            matchedIdx = targetGroup[i];
          }
        }
        if (matchedIdx == null || usedTargets.has(matchedIdx)) continue;
        usedTargets.add(matchedIdx);
        const keepKey = state.currentQuestions[matchedIdx]?.question_key;
        state.currentQuestions[matchedIdx] = {
          ...rep,
          question_key: keepKey || rep.question_key,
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
      const localQs = state.externalAnswerKey
        ? applyLoadedAnswerKeyToQuestions(localRes.questions, { takeSnapshot: true })
        : localRes.questions;
      const diag = computeQuizDiagnostics(localQs);
      const isCleanLocal =
        localQs.length >= 2 &&
        (localRes.diagnostics?.confidence === 'high' || Boolean(state.externalAnswerKey)) &&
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
        state.dirty = true;
        rebuildPreviewContent(true);
        syncAiRowState();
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

    cancelActiveAiRun();
    const runSeq = ++aiRunSeq;
    const targetKind = state.selectedKind;
    const abortCtrl = new AbortController();
    setActiveAbort(abortCtrl);
    state.aiRunning = true;
    state.aiPickerOpen = false;
    syncAiRowState();
    aiProgressWrap.hidden = false;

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
          updateAiProgress(label, cur, total, meta);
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

      if (!chunkRes.aborted && runSeq === aiRunSeq && chunkRes.okResults.length > 0 && aiProgressSegs.length > 1) {
        await new Promise((r) => setTimeout(r, 180));
      }
    } finally {
      if (runSeq === aiRunSeq) {
        resetAiProgress();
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

    if (aborted || runSeq !== aiRunSeq || state.selectedKind !== targetKind) {
      return false;
    }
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
      if (state.externalAnswerKey) {
        state.currentQuestions = applyLoadedAnswerKeyToQuestions(mapped.questions, { takeSnapshot: true });
        missingCount = state.answerMergeStats?.missingAfterCount ?? computeQuizDiagnostics(state.currentQuestions).missingAnswerCount;
      } else {
        state.currentQuestions = mapped.questions;
        missingCount = mapped.unknownAnswerCount || 0;
      }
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

  async function saveDraftToServer({ silent = false, showError = true } = {}) {
    if (state.aiRunning) {
      if (showError) showToast('AI đang xử lý nội dung. Đợi xong hoặc tắt AI trước khi lưu.');
      return false;
    }
    if (state.saving) {
      if (showError) showToast('Đang lưu bản nháp, đợi xong rồi bấm lại.');
      return false;
    }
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
      if (showError || !silent) showToast(translateError(err), 4200);
      return false;
    } finally {
      state.saving = false;
      syncAiRowState();
    }
  }

  async function handleCopyShareLink() {
    if (state.aiRunning) {
      showToast('AI đang xử lý nội dung. Đợi xong hoặc tắt AI trước khi sao chép liên kết.');
      return;
    }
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
        showToast('Không sao chép được liên kết. Thử lại.');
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
            ? `Đã sao chép liên kết chia sẻ (Mã: ${state.createdAccessCode}).`
            : 'Đã sao chép liên kết bài viết.'
      );
    } catch (err) {
      showToast(translateError(err));
    } finally {
      syncAiRowState();
    }
  }

  async function handleSubmitContribution() {
    if (state.aiRunning) {
      showToast('AI đang xử lý nội dung. Đợi xong hoặc tắt AI trước khi gửi.');
      return;
    }
    // Luồng Giáo viên giao bài cho lớp (thống nhất ngay trong cùng modal)
    if (state.isClassAssignment) {
      if (!state.currentTitle.trim()) {
        showToast('Cần nhập tiêu đề bài giao lớp.');
        titleInput.focus();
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

      submitBtn.disabled = true;
      try {
        let linkedContributionId =
          state.attachMode === 'attach' ? (state.attachedContributionId || null) : null;
        let bodyDoc =
          state.attachMode === 'notice'
            ? (state.rawText.trim() ? markdownToDoc(cleanHtmlToMarkdown(state.rawText, { inline: false })) : state.currentDoc || sanitizeDoc(null))
            : state.currentDoc || (state.rawText.trim() ? markdownToDoc(state.rawText) : sanitizeDoc(null));

        if (state.attachMode === 'create' && !state.editClassPost?.id) {
          if (state.submittedContributionId) {
            linkedContributionId = state.submittedContributionId;
            bodyDoc = computeEffectiveDraft().body;
          } else {
            state.selectedScope = 'class';
            const primaryCid = Array.from(state.assignClassIds)[0] || state.selectedClassId;
            if (primaryCid) state.selectedClassId = primaryCid;

            const saved = await saveDraftToServer({ silent: true, showError: true });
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
        modal.close();
      } catch (err) {
        state.dirty = true;
        showToast(translateError(err), 4000);
      } finally {
        syncAiRowState();
      }
      return;
    }

    const draft = computeEffectiveDraft();
    const val = validateContributionDraft(draft);
    refreshValidationAndButtons();
    if (val.hasErrors) {
      showToast('Cần bổ sung các mục đang báo đỏ trước khi gửi.');
      return;
    }

    submitBtn.disabled = true;
    saveDraftBtn.disabled = true;
    try {
      const saved = await saveDraftToServer({ silent: true, showError: true });
      if (!saved) return;

      const res = await callWithPasswordConfirm(() =>
        sb.rpc('submit_revision', { p_revision: state.createdRevisionId })
      );
      if (res?.cancelled) {
        state.dirty = true;
        return;
      }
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
      if (!autoApproved) {
        triggerMailOutbox();
        triggerPushOutbox();
      }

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
      state.dirty = false;
      modal.close();
    } catch (err) {
      showToast(translateError(err), 4000);
    } finally {
      syncAiRowState();
    }
  }

  host.append(
    ...[
      contextBar,
      topTitleRow,
      gridRow,
      fileInput,
      answerFileInput,
      imgInput,
      uploadRow,
      teacherCtrl?.element,
      settingsBox,
      previewCard,
    ].filter(Boolean)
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
  const initialTitle = ctx.editClassPost?.id
    ? 'Chỉnh sửa bài giao lớp'
    : ctx.teacherAssignMode
      ? `Giao bài · ${ctx.subjectName || 'Lớp học'}`
      : lockedFromContext
        ? `Đăng bài · ${ctx.subjectName || 'Môn học'}`
        : 'Tạo bài mới';

  const isInsideShell = Boolean(getActiveShellPageId());

  const renderComposerInShell = async (shellCtx) => {
    const headerPillHost = h('div', { className: 'kv-pill-row' });
    const titleEl = h('h2', { className: 'kv-shell-subtitle' }, initialTitle);
    const subtitleEl = h('p', { className: 'kv-app-meta kv-composer-shell-sub', hidden: true }, '');

    let composerState = null;
    let dirtyConfirmOpen = false;
    let forceClosing = false;

    const closeView = () => {
      if (isInsideShell) shellCtx.popSubView();
      else closeShellPage();
    };

    const requestCloseView = () => {
      if (forceClosing || !composerState?.dirty) return true;
      if (dirtyConfirmOpen) return false;
      dirtyConfirmOpen = true;
      openConfirmDialog({
        title: 'Thoát trình đăng bài?',
        message: 'Nội dung chưa lưu sẽ bị mất nếu bạn rời khỏi trang này.',
        confirmText: 'Thoát không lưu',
        cancelText: 'Ở lại',
        danger: true,
      }).then((confirmed) => {
        dirtyConfirmOpen = false;
        if (confirmed) {
          forceClosing = true;
          closeView();
        }
      });
      return false;
    };

    shellCtx.setBeforeClose?.(requestCloseView);

    const topHead = h(
      'div',
      { className: 'kv-composer-shell-head' },
      h(
        'div',
        { className: 'kv-composer-shell-titles' },
        titleEl,
        subtitleEl
      ),
      h(
        'div',
        { className: 'kv-composer-shell-right' },
        headerPillHost,
        createShellBackButton({
          label: 'Quay về',
          onClick: () => {
            if (requestCloseView()) closeView();
          },
        })
      )
    );

    const host = h('div', { className: 'kv-app-stack' });
    clearEl(shellCtx.host);
    shellCtx.host.append(topHead, host);

    const cleanups = [];
    let abortCtrl = null;
    const runCleanups = () => cleanups.splice(0).forEach((fn) => fn());
    const reattachLenis = () => {
      requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
    };

    const modal = {
      setTitle(nextTitle, nextSub = '') {
        titleEl.textContent = nextTitle || initialTitle;
        const cleanSub = String(nextSub || '').trim();
        subtitleEl.textContent = cleanSub;
        subtitleEl.hidden = !cleanSub;
      },
      close: () => {
        forceClosing = true;
        closeView();
      },
      requestClose: () => {
        if (requestCloseView()) closeView();
      },
      onCleanup: (fn) => shellCtx.onCleanup(fn),
    };

    shellCtx.onCleanup(() => {
      abortCtrl?.abort();
      runCleanups();
    });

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
        host.appendChild(renderStateBox('empty', 'Chưa có môn học nào trên hệ thống.'));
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
        externalAnswerKeyResult: null,
        externalAnswerKeyFileName: '',
        externalAnswerKey: null,
        externalExplainKey: null,
        answerMergeSnapshot: null,
        answerMergeStats: null,
        importDiagnostics: { skippedEssayCount: 0, mathtypeWarnings: [] },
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
        assignMaxAttempts:
          Number.isInteger(Number(ctx.editClassPost?.max_attempts)) && Number(ctx.editClassPost.max_attempts) > 0
            ? Number(ctx.editClassPost.max_attempts)
            : null,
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
        currentTypeQuotas:
          ctx.initialBody?.type_quotas && typeof ctx.initialBody.type_quotas === 'object'
            ? ctx.initialBody.type_quotas
            : null,
        currentShuffleQuestions: ctx.initialBody?.shuffle_questions !== false,
        currentShuffleOptions: ctx.initialBody?.shuffle_options !== false,
        createdContributionId: null,
        createdRevisionId: null,
        createdAccessCode: null,
        createdMetaKey: '',
        submittedContributionId: null,
        assignedClassIdsDone: new Set(),
        dirty: false,
        saving: false,
      };
      composerState = state;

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
          state.submittedContributionId = null;
          state.assignedClassIdsDone.clear();
          state.isShareable = false;
          state.dirty = true;
        }
      };

      const openStep1 = () =>
        renderStep1Picker({
          me,
          curScope,
          host,
          scrollWrap: shellCtx.scrollEl,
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
          scrollWrap: shellCtx.scrollEl,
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

      if (lockedFromContext) openStep2(0);
      else openStep1();
    } catch (err) {
      console.error('[KV_EDITOR] Lỗi mở trình đăng bài:', err);
      clearEl(host);
      host.appendChild(renderStateBox('error', translateError(err)));
    }
  };

  if (isInsideShell) {
    pushShellSubView({
      title: initialTitle,
      hideHeader: true,
      loadLabel: 'Đang chuẩn bị trình đăng bài...',
      render: renderComposerInShell,
    });
    return;
  }

  openShellPage({
    id: 'composer',
    dockKey: 'composer',
    title: initialTitle,
    showTitle: false,
    loadLabel: 'Đang chuẩn bị trình đăng bài...',
    render: renderComposerInShell,
  });
}
