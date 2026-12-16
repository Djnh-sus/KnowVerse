// src/features/editor/composer/composer-teacher-bridge.js — Cầu nối chế độ giáo viên giao bài lớp trong trình soạn thảo.
import {
  canUseTeacherAssignment,
  mountTeacherAssignPanel,
  TEACHER_SECTION_CHOICES,
} from '../teacher-assign-panel.js';
import { openQuestionBankPicker } from '../question-bank-picker.js';
import { showToast } from '../../../ui/toast.js';

export function mountComposerTeacherBridge({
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
}) {
  function syncTeacherComposerUI() {
    const isAssign = Boolean(state.isClassAssignment);
    const isAttach = isAssign && state.attachMode === 'attach';
    const isNotice = isAssign && state.attachMode === 'notice';
    dom.uploadRow.hidden = isAttach;
    dom.uploadBar.hidden = isAttach;
    dom.answerUploadBtn.hidden = isAttach || state.selectedKind !== 'quiz';
    dom.gridRow.hidden = isAttach;
    dom.previewHeadRow.hidden = isAttach;
    dom.quizSettingsSlot.hidden = isAttach || isNotice || state.selectedKind !== 'quiz';
    dom.previewHost.hidden = isAttach;
    if (isAttach) {
      dom.valBannerHost.hidden = true;
      dom.scanDiagHost.hidden = true;
      dom.answerMergeHost.hidden = true;
      dom.importNoticeHost.hidden = true;
      dom.quizManualGuardHost.hidden = true;
    } else {
      answerKeyCtrl.renderBanner();
      syncImportNoticeBanner();
      dom.syncManualGuardBanner();
    }
    dom.previewFooterRow.style.paddingTop = isAttach ? '0' : '8px';
    dom.previewFooterRow.style.borderTop = isAttach ? '0' : '1px solid rgba(255,255,255,0.08)';
    dom.aiSettingWrap.hidden = isAttach;
    dom.scopeSettingWrap.hidden = isAssign;
    dom.visSettingWrap.hidden = isAssign;
    dom.settingsBox.hidden = isAttach;
    dom.saveDraftBtn.hidden = isAssign;
    dom.syncModalHeaderTitle();
  }

  const teacherCtrl = canUseTeacherAssignment(me, ctx)
    ? mountTeacherAssignPanel({
        sb,
        me,
        ctx,
        state,
        cleanups,
        onModeChanged: (isAssign) => {
          aiWorkflow.cancelActiveAiRun({ showNotice: true });
          syncTeacherComposerUI();
          if (isAssign) {
            state.selectedScope = 'class';
            const firstCid = Array.from(state.assignClassIds)[0];
            if (firstCid) state.selectedClassId = firstCid;
          }
          previewCtrl.syncScopeRow();
          dom.syncVisButtons();
        },
        onSectionChanged: (secVal) => {
          aiWorkflow.cancelActiveAiRun({ showNotice: true });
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
          aiWorkflow.cancelActiveAiRun({ showNotice: true });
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
          dom.syncVisButtons();
        },
        onOpenQuestionBank: () => {
          aiWorkflow.cancelActiveAiRun({ showNotice: true });
          openQuestionBankPicker({
            sb,
            subjectId: state.selectedSubject?.id || null,
            subjectName: state.selectedSubject?.name || '',
            onConfirm: (picked) => {
              if (!Array.isArray(picked) || !picked.length) return;
              aiWorkflow.cancelActiveAiRun();
              state.selectedKind = 'quiz';
              state.currentQuestions = [...state.currentQuestions, ...picked];
              state.quizManuallyEdited = true;
              state.dirty = true;
              resetDraftIdentityIfMetaChanged();
              syncKindUI();
              previewCtrl.rebuildPreviewContent(true);
              previewCtrl.setQuestionPool(state.currentQuestions);
              autosaveCtrl.scheduleSave();
              showToast(`Đã thêm ${picked.length} câu từ ngân hàng đề.`);
            },
          });
        },
      })
    : null;

  return { teacherCtrl, syncTeacherComposerUI };
}
