// src/features/admin/system-bank-editor/save-set.js — Lưu bộ đề hệ thống kèm tính fingerprint và gom cụm câu trùng sau khi lưu.
import { translateError } from '../../../app/errors.js';
import { computeQuestionFingerprints, runAdminAiDedupeCluster } from '../../upload/question-fingerprint.js';
import { showToast } from '../../../ui/toast.js';

export function extractSavedSetId(data, fallbackId = null) {
  if (!data) return fallbackId;
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) return extractSavedSetId(data[0], fallbackId);
  if (typeof data === 'object') {
    return data.id || data.set_id || data.set?.id || fallbackId;
  }
  return fallbackId;
}

export async function saveSystemBankSet({
  sb,
  state,
  subject,
  subjectDisplayName,
  gradeLabel,
  setId,
  isEdit,
  saveBtn,
  getQuizQuestions,
  getValBannerHost,
  refreshStatusAndValidation,
  syncHeaderBusyState,
  onSaved,
  onSuccessClose,
}) {
  if (state.saving || state.aiRunning) return;
  const latestQs = getQuizQuestions?.();
  if (Array.isArray(latestQs)) state.questions = latestQs;

  const val = refreshStatusAndValidation({ showBanner: true });
  if (val.hasErrors) {
    showToast('Bổ sung đủ tiêu đề, mô tả, nhãn phân loại và sửa hết lỗi đỏ trước khi lưu.', 3800);
    getValBannerHost?.()?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
    return;
  }

  state.saving = true;
  syncHeaderBusyState();
  const prevBtnText = saveBtn.textContent;
  saveBtn.textContent = 'Đang lưu bộ đề...';

  try {
    const questionsPayload = state.questions.map((q, idx) => {
      const fp = computeQuestionFingerprints(q) || {};
      const prevCluster = state.existingClusterByKey.get(q.question_key);
      const sameCanonical =
        prevCluster &&
        prevCluster.canonical_hash &&
        fp.canonical_hash &&
        prevCluster.canonical_hash === fp.canonical_hash;
      return {
        question_key: q.question_key,
        position: idx + 1,
        qtype: q.qtype,
        content: q.content,
        options: q.qtype === 'short' ? null : q.options,
        answer: q.answer,
        explain: q.explain || null,
        no_shuffle: Boolean(q.no_shuffle),
        content_hash: fp.content_hash || q.content_hash || null,
        canonical_hash: fp.canonical_hash || q.canonical_hash || null,
        math_skeleton_hash: fp.math_skeleton_hash || q.math_skeleton_hash || null,
        dedupe_cluster_id: q.dedupe_cluster_id || (sameCanonical ? prevCluster.dedupe_cluster_id : null),
        variant_cluster_id: q.variant_cluster_id || (sameCanonical ? prevCluster.variant_cluster_id : null),
      };
    });

    const rpcArgs = {
      p_set: setId || null,
      p_subject: subject.id,
      p_title: state.title.trim(),
      p_description: state.description.trim(),
      p_tag_mode: state.tagMode,
      p_lesson_ids: state.tagMode === 'lessons' ? state.lessonIds : null,
      p_lesson_from: state.tagMode === 'lesson_range' ? state.lessonFromId : null,
      p_lesson_to: state.tagMode === 'lesson_range' ? state.lessonToId : null,
      p_exam_period:
        state.tagMode === 'exam_period'
          ? state.examPeriod
          : state.tagMode === 'lesson_range'
            ? state.rangeExamPeriod || null
            : null,
      p_questions: questionsPayload,
    };

    const { data: saveData, error: saveErr } = await sb.rpc('admin_save_system_bank_set', rpcArgs);
    if (saveErr) throw saveErr;

    const savedSetId = extractSavedSetId(saveData, setId);

    // Đồng bộ gom cụm câu trùng & cùng dạng (không làm hỏng thao tác lưu nếu AI bận)
    let dedupeSummary = '';
    try {
      saveBtn.textContent = 'Đang quét câu trùng...';
      const { data: allSubjectQs, error: drawErr } = await sb.rpc('system_bank_draw_questions', {
        p_subject: subject.id,
        p_filter_mode: 'all',
      });
      if (!drawErr && Array.isArray(allSubjectQs) && allSubjectQs.length > 1) {
        const targetQs = savedSetId ? allSubjectQs.filter((q) => q.set_id === savedSetId) : allSubjectQs;
        const existingQs = savedSetId ? allSubjectQs.filter((q) => q.set_id !== savedSetId) : [];
        if (targetQs.length > 0 && (existingQs.length > 0 || targetQs.length > 1)) {
          const dedupeRes = await runAdminAiDedupeCluster({
            sb,
            subjectId: subject.id,
            subjectName: `${subjectDisplayName} ${gradeLabel}`.trim(),
            targetQuestions: targetQs,
            existingQuestions: existingQs,
          });
          if (Array.isArray(dedupeRes?.updates) && dedupeRes.updates.length > 0) {
            const { error: updErr } = await sb.rpc('admin_update_system_bank_dedupe_clusters', {
              p_subject: subject.id,
              p_updates: dedupeRes.updates,
            });
            if (!updErr) {
              const dupC = Number(dedupeRes.clustersAssigned || 0);
              const varC = Number(dedupeRes.variantsAssigned || 0);
              if (dupC > 0 || varC > 0) {
                const bits = [
                  dupC > 0 ? `${dupC} nhóm trùng` : '',
                  varC > 0 ? `${varC} nhóm cùng dạng` : '',
                ].filter(Boolean);
                dedupeSummary = ` · Đã gom ${bits.join(', ')}`;
              }
            }
          }
        }
      }
    } catch (dedupeErr) {
      console.warn('[KV_SYSBANK] Post-save dedupe skipped:', dedupeErr?.message || dedupeErr);
    }

    state.savedDone = true;
    state.dirty = false;
    showToast(
      `${isEdit ? 'Đã cập nhật' : 'Đã lưu'} bộ đề (${questionsPayload.length} câu)${dedupeSummary}.`,
      3800
    );
    onSaved?.({ setId: savedSetId, questionCount: questionsPayload.length });
    onSuccessClose?.();
  } catch (err) {
    showToast(translateError(err, 'Không lưu được bộ đề hệ thống.'), 4200);
  } finally {
    state.saving = false;
    saveBtn.textContent = prevBtnText;
    syncHeaderBusyState();
  }
}
