// src/features/admin/system-bank-editor/state.js — Khởi tạo state & nạp chi tiết bộ đề hệ thống khi chỉnh sửa.
import { normalizeSystemBankSetDetail } from '../system-bank-viewer-modal.js';

export function createSystemBankEditorState(orderedLessons) {
  return {
    title: '',
    description: '',
    tagMode: orderedLessons.length > 0 ? 'lessons' : 'exam_period',
    lessonIds: [],
    lessonFromId: orderedLessons[0]?.id || '',
    lessonToId: orderedLessons[0]?.id || '',
    examPeriod: '',
    rangeExamPeriod: '',
    questions: [],
    existingClusterByKey: new Map(),
    rawText: '',
    uploadedFileName: '',
    uploadedRawItemsByKey: new Map(),
    importDiagnostics: { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] },
    unsupportedFileNotice: '',
    answerKeyNotices: [],
    externalAnswerKeyFileName: '',
    externalAnswerKeyResult: null,
    externalAnswerKey: null,
    externalExplainKey: null,
    answerMergeStats: null,
    answerMergeSnapshot: null,
    dirty: false,
    saving: false,
    aiRunning: false,
    uploadingImages: false,
    quizManuallyEdited: false,
    pendingRawQuizRescan: false,
    savedDone: false,
  };
}

export async function hydrateSystemBankEditorState(sb, setId, state, orderedLessons) {
  const { data, error } = await sb.rpc('admin_get_system_bank_set', { p_set: setId });
  if (error) throw error;
  const detail = normalizeSystemBankSetDetail(data);
  if (!detail) return false;

  state.title = detail.title || '';
  state.description = detail.description || '';
  state.tagMode = ['lessons', 'lesson_range', 'exam_period'].includes(detail.tag_mode) ? detail.tag_mode : 'lessons';
  state.lessonIds = detail.lesson_ids || [];
  state.lessonFromId = detail.lesson_from_id || orderedLessons[0]?.id || '';
  state.lessonToId = detail.lesson_to_id || orderedLessons[0]?.id || '';
  if (state.tagMode === 'exam_period') {
    state.examPeriod = detail.exam_period || '';
    state.rangeExamPeriod = '';
  } else if (state.tagMode === 'lesson_range') {
    state.rangeExamPeriod = detail.exam_period || '';
    state.examPeriod = '';
  }
  state.questions = [...(detail.questions || [])].sort((a, b) => Number(a.position || 0) - Number(b.position || 0));
  state.existingClusterByKey.clear();
  state.questions.forEach((q) => {
    if (q?.question_key) {
      state.existingClusterByKey.set(q.question_key, {
        canonical_hash: q.canonical_hash || null,
        dedupe_cluster_id: q.dedupe_cluster_id || null,
        variant_cluster_id: q.variant_cluster_id || null,
      });
    }
  });
  state.dirty = false;
  state.quizManuallyEdited = state.questions.length > 0;
  state.pendingRawQuizRescan = false;
  state.uploadingImages = false;
  return true;
}
