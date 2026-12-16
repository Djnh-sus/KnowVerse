// src/features/editor/composer/composer-state.js — Khởi tạo state trình soạn thảo, reset định danh nháp và dựng payload hiệu lực.
import { sanitizeDoc } from '../doc.js';
import { buildDraftMetaKey } from '../contribution-helpers.js';
import { markdownToDoc, docToMarkdown } from '../markdown-bridge.js';
import { mapKindToTeacherSection, toDatetimeLocalValue } from '../teacher-assign-panel.js';
import { buildQuizBodyPayload } from './submit-flow.js';

export function createComposerState({ ctx = {}, curScope = null, quotaData = null, selectedSubject, lessonsBySubject }) {
  const baseKind = ['knowledge', 'quiz', 'summary', 'artifact'].includes(ctx.defaultKind)
    ? ctx.defaultKind
    : 'knowledge';
  const initialKind = ctx.teacherResourceMode && baseKind === 'knowledge' ? 'summary' : baseKind;
  const initialArtifactHtml = ctx.initialBody?.html ? String(ctx.initialBody.html) : '';

  const initialDoc =
    ctx.editClassPost?.body?.type === 'doc'
      ? sanitizeDoc(ctx.editClassPost.body)
      : ctx.initialBody && ctx.initialBody.type === 'doc'
        ? sanitizeDoc(ctx.initialBody)
        : null;

  return {
    quotaData,
    selectedSubject,
    selectedLessonId:
      ctx.lessonId !== undefined
        ? ctx.lessonId || ''
        : lessonsBySubject.get(selectedSubject.id)?.[0]?.id || '',
    selectedKind: initialKind,
    selectedScope: ['public', 'school', 'class'].includes(ctx.defaultScope)
      ? ctx.defaultScope
      : curScope?.type || 'public',
    selectedClassId: ctx.defaultClassId || (curScope?.type === 'class' ? curScope.id : null),
    selectedVisibility: ['scope', 'unlisted', 'private'].includes(ctx.defaultVisibility)
      ? ctx.defaultVisibility
      : 'scope',
    currentTitle: String(ctx.initialTitle || ''),
    rawText:
      initialKind === 'artifact' && initialArtifactHtml
        ? initialArtifactHtml
        : initialDoc
          ? docToMarkdown(initialDoc)
          : '',
    uploadedRawSource: '',
    uploadedRawItemsByKey: new Map(),
    externalAnswerKeyResult: null,
    externalAnswerKeyFileName: '',
    externalAnswerKey: null,
    externalExplainKey: null,
    answerMergeSnapshot: null,
    answerMergeStats: null,
    importDiagnostics: { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] },
    unsupportedFileNotice: '',
    summaryRawCache: '',
    artifactRawCache: initialArtifactHtml,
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
    currentHtml: initialArtifactHtml,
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
    quizManuallyEdited: false,
    pendingRawQuizRescan: false,
    dirty: false,
    saving: false,
    submitting: false,
    flushQuiz: null,
  };
}

export function resetDraftIdentityIfMetaChanged(state) {
  if (!state?.createdContributionId) return;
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
}

export function computeEffectiveDraft(state, quizPreviewCtrl = null) {
  if (state.selectedKind === 'quiz' && quizPreviewCtrl) {
    state.currentQuestions = quizPreviewCtrl.getQuestions();
  }
  const body =
    state.selectedKind === 'quiz'
      ? buildQuizBodyPayload({
          title: state.currentTitle,
          questions: state.currentQuestions,
          timeLimitSec: state.currentTimeLimitSec,
          sessionQuestionCount: state.currentSessionQuestionCount,
          typeQuotas: state.currentTypeQuotas,
          shuffleQuestions: state.currentShuffleQuestions,
          shuffleOptions: state.currentShuffleOptions,
          fallbackTitle: 'Bộ đề',
        })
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
