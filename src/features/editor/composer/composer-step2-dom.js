// src/features/editor/composer/composer-step2-dom.js — Xây dựng DOM khung soạn thảo bước 2, hàng cài đặt và banner bảo vệ chỉnh tay.
import { sanitizeDoc } from '../doc.js';
import { buildLessonSelectOptions } from '../contribution-helpers.js';
import { markdownToDoc } from '../markdown-bridge.js';
import { chunkText, MAX_TOTAL_CHARS } from '../../upload/file-extract.js';
import { createCustomSelect } from '../../../ui/select.js';
import { h, clearEl } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';
import {
  VISIBILITY_DROPDOWN_OPTS,
  getKindViLabel,
  buildSegmentedControl,
} from '../editor-helpers.js';
import { chunkQuizByQuestions } from '../composer-tools.js';
import { openRevisionEditor } from '../revision-editor-modal.js';
import { createAiProgressBar } from './ai-progress-bar.js';

export function buildComposerStep2Dom({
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
  callbacks,
}) {
  let inlineLesSel = null;
  let inlineKindToggle = null;
  let kindChipEl = null;

  const syncContextKindControl = () => {
    const showArtifactToggle =
      (state.selectedKind === 'summary' || state.selectedKind === 'artifact') &&
      !(state.isClassAssignment && state.attachMode === 'notice');
    if (inlineKindToggle) {
      inlineKindToggle.element.hidden = !showArtifactToggle;
      if (showArtifactToggle) inlineKindToggle.setValue(state.selectedKind === 'artifact' ? 'artifact' : 'summary');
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
    if (state.selectedLessonId && !lesList.some((l) => l.id === state.selectedLessonId)) state.selectedLessonId = '';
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
        callbacks.onScheduleAutosave?.();
      },
    });
    cleanups.push(() => inlineLesSel.destroy());
    contextLeft.append(h('span', { className: 'kv-up-lesson-label' }, 'Bài học:'), inlineLesSel.element);
  }

  const autosaveBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
  const titleInput = h('input', {
    type: 'text',
    className: 'kv-up-title-input',
    maxLength: 200,
    placeholder: 'Tiêu đề bài...',
    value: state.currentTitle,
    onInput: (e) => {
      state.currentTitle = e.target.value;
      state.dirty = true;
      callbacks.onTitleInput?.();
    },
  });
  const topTitleRow = h('div', { className: 'kv-up-top-title-row' }, titleInput);
  const rawTextarea = h('textarea', {
    className: 'kv-up-raw-textarea',
    placeholder: 'Nhập nội dung vào...',
    value: state.rawText,
  });
  const rawCharMeta = h('span', { className: 'kv-app-meta', style: { margin: '6px 0 0', textAlign: 'right' } }, '0 ký tự');
  const toolsBox = h('div', { className: 'kv-up-tools-box' });
  const gridRow = h('div', { className: 'kv-up-grid' }, h('div', { className: 'kv-up-input-box' }, rawTextarea, rawCharMeta), toolsBox);

  inlineKindToggle = buildSegmentedControl({
    items: [
      { value: 'summary', label: 'Tóm tắt' },
      { value: 'artifact', label: 'HTML' },
    ],
    value: state.selectedKind === 'artifact' ? 'artifact' : 'summary',
    ariaLabel: 'Chọn Tóm tắt hoặc HTML',
    onChange: (val) => {
      if (val === state.selectedKind) return;
      callbacks.onCancelAi?.({ showNotice: true });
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
      callbacks.onSyncKindUI?.();
    },
  });
  kindChipEl = h('span', { className: 'kv-chip' }, getKindViLabel(state.selectedKind));
  contextBar.append(contextLeft, h('div', { className: 'kv-pill-row' }, inlineKindToggle.element, kindChipEl));
  syncModalHeaderTitle();

  // Tải tệp & ảnh & đáp án riêng
  const fileInput = h('input', { type: 'file', accept: '.md,.txt,.html,.htm,.docx,.json', hidden: true });
  const answerFileInput = h('input', { type: 'file', accept: '.docx,.xlsx,.html,.htm,.txt,.md,.json', hidden: true });
  const imgInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const uploadBar = h(
    'button',
    {
      type: 'button',
      className: 'kv-up-upload-bar',
      title: 'Tải tệp lên (.md, .txt, .docx, .html, .json)',
      onClick: () => fileInput.click(),
    },
    'Tải tệp lên (.docx, .md, .txt, .html)'
  );
  const initAnsLabel = state.externalAnswerKeyFileName
    ? `Đáp án: ${state.externalAnswerKeyFileName}`
    : 'Nhập tệp đáp án riêng';
  const answerUploadBtn = h(
    'button',
    {
      type: 'button',
      className: `kv-up-answer-bar${state.externalAnswerKeyFileName ? ' has-file' : ''}`,
      hidden: state.selectedKind !== 'quiz',
      title: state.externalAnswerKeyFileName
        ? `Tệp đáp án: ${state.externalAnswerKeyFileName} (bấm để đổi)`
        : 'Tải tệp đáp án riêng (.docx, .xlsx, .html, .txt, .md)',
      onClick: () => answerFileInput.click(),
    },
    initAnsLabel
  );
  const uploadRow = h('div', { className: 'kv-up-upload-row' }, uploadBar, answerUploadBtn);

  // Hàng cài đặt AI / Phạm vi / Hiển thị
  const aiLabelSpan = h('span', null, '');
  const aiProgress = createAiProgressBar();
  const aiQuickBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-ai-mode-btn',
      title: 'Quét nhanh: tách câu trực tiếp và nhờ AI đánh dấu cấu trúc, giữ nguyên chữ gốc',
      onClick: () => callbacks.onChooseAiMode?.('scan'),
    },
    'Quét nhanh'
  );
  const aiDeepBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-ai-mode-btn',
      title: 'Quét sâu: nhờ AI chuẩn hóa cấu trúc và công thức toán học theo từng phần',
      onClick: () => callbacks.onChooseAiMode?.('format'),
    },
    'Quét sâu'
  );
  const aiModePicker = h('div', { className: 'kv-ai-mode-picker', role: 'group', 'aria-label': 'Chọn chế độ quét AI', hidden: true }, aiQuickBtn, aiDeepBtn);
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
      if (state.aiEnabled) state.aiPickerOpen = true;
      else {
        state.aiPickerOpen = false;
        callbacks.onCancelAi?.();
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
      callbacks.onScopeChange?.();
    },
  });
  const classPickRow = h('div', { className: 'kv-inline-form', hidden: true, style: { marginTop: '6px' } });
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
      callbacks.onScheduleAutosave?.();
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

  const aiSettingWrap = h(
    'div',
    { className: 'kv-app-stack', style: { gap: '4px' } },
    h('div', { className: 'kv-up-setting-row' }, h('span', { className: 'kv-up-setting-label' }, aiLabelSpan), h('div', { className: 'kv-up-setting-ctrl is-multi' }, aiModePicker, aiStatusChip, aiSeg.element)),
    aiProgress.element
  );
  const scopeSettingWrap = h(
    'div',
    { className: 'kv-app-stack', style: { gap: '4px' } },
    h('div', { className: 'kv-up-setting-row' }, h('span', { className: 'kv-up-setting-label' }, 'Phạm vi hiển thị'), h('div', { className: 'kv-up-setting-ctrl is-w-md' }, scopeSeg.element)),
    classPickRow
  );
  const visSettingWrap = h('div', { className: 'kv-up-setting-row' }, h('span', { className: 'kv-up-setting-label' }, 'Chế độ hiển thị'), h('div', { className: 'kv-up-setting-ctrl' }, visSelect.element));
  const settingsBox = h('div', { className: 'kv-up-settings' }, aiSettingWrap, scopeSettingWrap, visSettingWrap);

  // Vùng xem trước & chân trang
  const answerMergeHost = h('div', { className: 'kv-app-stack', hidden: true });
  const importNoticeHost = h('div', { className: 'kv-app-stack', hidden: true });
  const quizManualGuardHost = h('div', { className: 'kv-app-stack', hidden: true });
  const valBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
  const scanDiagHost = h('div', { className: 'kv-up-setting-row', hidden: true });
  const previewHost = h('div', { className: 'kv-app-stack' });
  const quizSettingsSlot = h('div', { className: 'kv-app-stack', hidden: true });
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
            ? callbacks.getEffectiveDraft?.().body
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
  const copyLinkBtn = h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', hidden: !state.isShareable, onClick: () => callbacks.onCopyShareLink?.() }, 'Sao chép liên kết bài');
  const saveDraftBtn = h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => callbacks.onSaveDraft?.() }, 'Lưu nháp');
  const submitBtn = h('button', { type: 'button', className: 'kv-app-btn is-primary', onClick: () => callbacks.onSubmit?.() }, state.selectedVisibility === 'private' ? 'Lưu riêng tư' : 'Gửi duyệt');

  const previewHeadRow = h('div', { className: 'kv-q-head' }, h('div', { className: 'kv-pill-row' }, h('strong', { style: { fontSize: '14.5px' } }, 'Xem trước nội dung'), previewStatusBadge), h('div', { className: 'kv-pill-row' }, openAdvancedBtn));
  const previewFooterRow = h('div', { className: 'kv-q-head', style: { paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.08)' } }, h('div', { className: 'kv-pill-row' }, copyLinkBtn, shareInfoChip), h('div', { className: 'kv-pill-row' }, saveDraftBtn, submitBtn));
  const previewCard = h('div', { className: 'kv-up-preview-card' }, previewHeadRow, quizManualGuardHost, quizSettingsSlot, answerMergeHost, importNoticeHost, scanDiagHost, valBannerHost, previewHost, previewFooterRow);

  function syncVisButtons() {
    if (state.isClassAssignment) {
      submitBtn.textContent = state.editClassPost?.id ? 'Lưu bài giao lớp' : 'Giao bài cho lớp';
      return;
    }
    submitBtn.textContent = state.selectedVisibility === 'private' ? 'Lưu riêng tư' : 'Gửi duyệt';
  }

  function syncAiRowState() {
    const canUseAi = state.selectedKind !== 'artifact';
    const isOn = canUseAi && state.aiEnabled;
    aiSeg.updateItems([{ value: 'on', label: 'Bật', disabled: !canUseAi }, { value: 'off', label: 'Tắt', disabled: false }], isOn ? 'on' : 'off');
    const showPicker = isOn && state.aiPickerOpen && !state.aiRunning;
    aiModePicker.hidden = !showPicker;
    aiQuickBtn.disabled = Boolean(state.aiRunning);
    aiDeepBtn.disabled = Boolean(state.aiRunning);
    const highlighted = state.aiMode === 'format' ? 'format' : 'scan';
    aiQuickBtn.classList.toggle('is-active', highlighted === 'scan');
    aiDeepBtn.classList.toggle('is-active', highlighted === 'format');
    const showChip = isOn && !showPicker && !state.aiRunning && Boolean(state.aiLastMode);
    aiStatusChip.hidden = !showChip;
    if (showChip) aiStatusChip.textContent = state.aiLastMode === 'format' ? 'Đã quét sâu · Đổi' : 'Đã quét nhanh · Đổi';
    const busy = Boolean(state.aiRunning);
    const locked = busy || Boolean(state.saving || state.submitting);
    openAdvancedBtn.disabled = busy || Boolean(state.submitting);
    saveDraftBtn.disabled = locked;
    submitBtn.disabled = locked;
    copyLinkBtn.disabled = locked;
  }

  function updateRawCharInfo() {
    const len = rawTextarea.value.length;
    if (state.selectedKind === 'artifact') {
      rawCharMeta.textContent = `${len.toLocaleString('vi-VN')} / 200.000 ký tự`;
    } else {
      const trimmed = rawTextarea.value.trim().slice(0, MAX_TOTAL_CHARS);
      let parts = 0;
      if (trimmed.length > 0) {
        parts =
          state.selectedKind === 'quiz'
            ? chunkQuizByQuestions(trimmed, { mode: state.aiMode }).chunks.length
            : chunkText(trimmed, state.aiMode === 'format' ? 4500 : 12000, state.aiMode === 'format' ? 12 : 5).length;
      }
      const maxLabel = MAX_TOTAL_CHARS.toLocaleString('vi-VN');
      rawCharMeta.textContent =
        state.aiEnabled && parts > 0
          ? `${len.toLocaleString('vi-VN')} / ${maxLabel} ký tự · ~${parts} lượt AI`
          : `${len.toLocaleString('vi-VN')} / ${maxLabel} ký tự`;
    }
    syncAiRowState();
  }

  function syncManualGuardBanner() {
    clearEl(quizManualGuardHost);
    const show = state.selectedKind === 'quiz' && state.pendingRawQuizRescan && !(state.isClassAssignment && state.attachMode === 'attach');
    if (!show) {
      quizManualGuardHost.hidden = true;
      return;
    }
    quizManualGuardHost.hidden = false;
    quizManualGuardHost.appendChild(
      h(
        'div',
        { className: 'kv-banner-warn', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' } },
        h('span', null, 'Khung chữ vừa thay đổi. Các câu hỏi bên dưới đã chỉnh tay nên tạm giữ nguyên để tránh mất dữ liệu.'),
        h(
          'div',
          { className: 'kv-pill-row' },
          h('button', { type: 'button', className: 'kv-app-btn is-primary is-sm', onClick: () => callbacks.onConfirmRescan?.() }, 'Quét lại từ khung chữ'),
          h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => { state.pendingRawQuizRescan = false; syncManualGuardBanner(); } }, 'Giữ câu đã chỉnh')
        )
      )
    );
  }

  return {
    contextBar, autosaveBannerHost, topTitleRow, titleInput, gridRow, rawTextarea, toolsBox,
    fileInput, answerFileInput, imgInput, uploadBar, answerUploadBtn, uploadRow,
    aiProgress, aiSettingWrap, scopeSeg, scopeSettingWrap, classPickRow, visSelect, visSettingWrap, settingsBox,
    answerMergeHost, importNoticeHost, quizManualGuardHost, valBannerHost, scanDiagHost,
    previewHost, quizSettingsSlot, previewStatusBadge, previewHeadRow, previewFooterRow, previewCard,
    openAdvancedBtn, shareInfoChip, copyLinkBtn, saveDraftBtn, submitBtn, inlineLesSel,
    syncModalHeaderTitle, refreshAiLabel, syncVisButtons, syncAiRowState, updateRawCharInfo, syncManualGuardBanner,
  };
}
