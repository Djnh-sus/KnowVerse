// src/features/editor/composer/composer-preview.js — Quản lý vùng xem trước, kiểm tra hợp lệ và đồng bộ phạm vi đăng bài.
import { renderDoc, renderArtifact } from '../doc.js';
import { markdownToDoc } from '../markdown-bridge.js';
import { mountQuizBuilder } from '../quiz-builder.js';
import { validateContributionDraft } from '../validator.js';
import { createCustomSelect } from '../../../ui/select.js';
import { h, clearEl } from '../../../ui/dom.js';
import { mountQuizAuthorSettings } from '../editor-helpers.js';
import { resolveComposerScopeOptions } from '../composer-tools.js';
import { computeEffectiveDraft } from './composer-state.js';

export function createComposerPreviewController({
  sb,
  me,
  ctx,
  curScope,
  has05b,
  state,
  classSubjectMap,
  scopeSeg,
  classPickRow,
  quizSettingsSlot,
  answerMergeHost,
  scanDiagHost,
  valBannerHost,
  previewHost,
  previewStatusBadge,
  submitBtn,
  saveDraftBtn,
  copyLinkBtn,
  openAdvancedBtn,
  autosaveCtrl,
  resetDraftIdentityIfMetaChanged,
  syncLessonSelectForScope,
  syncAnswerMergeBanner,
  syncImportNoticeBanner,
  syncScanDiagStrip,
  syncManualGuardBanner,
}) {
  let clsSel = null;
  let quizPreviewCtrl = null;
  let quizSettingsCtrl = null;
  let artifactPreviewCleanup = null;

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

  function getEffectiveDraft() {
    return computeEffectiveDraft(state, quizPreviewCtrl);
  }

  function refreshValidationAndButtons() {
    const draft = getEffectiveDraft();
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
      errs.slice(0, 8).forEach((e) => {
        const row = h('div', { className: 'kv-sysbank-val-row' }, h('span', null, `• ${e.message}`));
        if (e.question_key && quizPreviewCtrl?.scrollToQuestion) {
          row.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: 'kv-tb-btn',
                onClick: () => quizPreviewCtrl.scrollToQuestion(e.question_key),
              },
              'Đi tới'
            )
          );
        }
        box.appendChild(row);
      });
      if (errs.length > 8) {
        box.appendChild(
          h('span', { className: 'kv-app-meta', style: { margin: 0, color: 'inherit' } }, `...và ${errs.length - 8} mục khác.`)
        );
      }
      valBannerHost.appendChild(box);
    } else if (warns.length > 0) {
      previewStatusBadge.className = 'kv-review-pill is-warn';
      previewStatusBadge.textContent = warns[0].message;
    } else {
      previewStatusBadge.className = 'kv-review-pill is-ok';
      previewStatusBadge.textContent = 'Sẵn sàng gửi';
    }

    const busy = Boolean(state.aiRunning || state.saving || state.submitting);
    submitBtn.disabled = busy;
    if (saveDraftBtn) saveDraftBtn.disabled = busy;
    copyLinkBtn.disabled = busy;
    openAdvancedBtn.disabled = Boolean(state.aiRunning || state.submitting);
    return res;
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
          autosaveCtrl?.scheduleSave();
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
            state.quizManuallyEdited = true;
            state.dirty = true;
            quizSettingsCtrl?.setQuestionPool?.(qs);
            syncScanDiagStrip();
            refreshValidationAndButtons();
            autosaveCtrl?.scheduleSave();
          },
        });
        state.flushQuiz = () => quizPreviewCtrl?.flush?.();
      }
      syncAnswerMergeBanner();
      syncImportNoticeBanner();
      syncScanDiagStrip();
      syncManualGuardBanner?.();
      refreshValidationAndButtons();
      return;
    }

    answerMergeHost.hidden = true;
    syncImportNoticeBanner();
    scanDiagHost.hidden = true;
    quizSettingsSlot.hidden = true;
    syncManualGuardBanner?.();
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

  function destroy() {
    clsSel?.destroy?.();
    clsSel = null;
    artifactPreviewCleanup?.();
    artifactPreviewCleanup = null;
    quizPreviewCtrl?.destroy?.();
    quizPreviewCtrl = null;
    quizSettingsCtrl?.destroy?.();
    quizSettingsCtrl = null;
  }

  return {
    syncScopeRow,
    getEffectiveDraft,
    refreshValidationAndButtons,
    rebuildPreviewContent,
    setQuestionPool: (qs) => quizSettingsCtrl?.setQuestionPool?.(qs),
    destroy,
  };
}
