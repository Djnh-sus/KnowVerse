// src/features/shared/sysbank-dedupe-runner.js — Pipeline quét trùng AI, gom cụm và thao tác xử lý câu trùng cho Ngân hàng đề hệ thống.
import { runAdminAiDedupeCluster } from '../upload/question-fingerprint.js';

function unwrapSetDetail(raw) {
  const unwrapped = Array.isArray(raw) ? raw[0] : raw;
  if (!unwrapped || typeof unwrapped !== 'object') return null;
  const meta = unwrapped.set && typeof unwrapped.set === 'object' ? unwrapped.set : unwrapped;
  const rawLessons = unwrapped.lessons || meta.lessons || [];
  const rawLessonIds =
    unwrapped.lesson_ids ||
    meta.lesson_ids ||
    (Array.isArray(rawLessons) ? rawLessons.map((l) => (typeof l === 'object' ? l?.id : l)) : []);
  const lessonIds = Array.isArray(rawLessonIds)
    ? rawLessonIds
        .map((it) => (typeof it === 'string' ? it.trim() : String(it?.id || it?.lesson_id || '').trim()))
        .filter(Boolean)
    : [];
  const questions = Array.isArray(unwrapped.questions)
    ? unwrapped.questions
    : Array.isArray(meta.questions)
      ? meta.questions
      : [];

  return {
    id: meta.id || unwrapped.id || null,
    subject_id: meta.subject_id || unwrapped.subject_id || null,
    title: String(meta.title || unwrapped.title || ''),
    description: String(meta.description || unwrapped.description || ''),
    tag_mode: meta.tag_mode || unwrapped.tag_mode || 'lessons',
    exam_period: meta.exam_period || unwrapped.exam_period || null,
    lesson_from_id: meta.lesson_from_id || unwrapped.lesson_from_id || null,
    lesson_to_id: meta.lesson_to_id || unwrapped.lesson_to_id || null,
    lesson_ids: lessonIds,
    questions,
  };
}

function serializeQuestionForSave(q) {
  return {
    question_key: q.question_key || undefined,
    qtype: q.qtype,
    content: q.content,
    options: q.options ?? null,
    answer: q.answer,
    explain: q.explain ?? null,
    no_shuffle: Boolean(q.no_shuffle),
    lesson_id: q.lesson_id || null,
    content_hash: q.content_hash || null,
    canonical_hash: q.canonical_hash || null,
    math_skeleton_hash: q.math_skeleton_hash || null,
    dedupe_cluster_id: q.dedupe_cluster_id || null,
    variant_cluster_id: q.variant_cluster_id || null,
    hidden: Boolean(q.hidden),
  };
}

/**
 * Chạy toàn bộ pipeline quét trùng AI trên 1 môn học của Ngân hàng đề hệ thống và ghi cụm về DB.
 */
export async function runSubjectDedupeScan({ sb, subjectId, subjectName = '' }) {
  const { data: allQs, error: drawErr } = await sb.rpc('system_bank_draw_questions', {
    p_subject: subjectId,
    p_filter_mode: 'all',
  });
  if (drawErr) throw drawErr;

  const list = Array.isArray(allQs) ? allQs : [];
  if (list.length < 2) {
    return {
      total: list.length,
      clustersAssigned: 0,
      variantsAssigned: 0,
      pairsChecked: 0,
      updatesCount: 0,
      tooFew: true,
      warning: '',
      summaryText: 'Cần ít nhất 2 câu hỏi trong khối này để quét trùng.',
    };
  }

  const res = await runAdminAiDedupeCluster({
    sb,
    subjectId,
    subjectName,
    targetQuestions: list,
    existingQuestions: [],
  });
  const updates = Array.isArray(res?.updates) ? res.updates : [];
  if (updates.length > 0) {
    const { error: updErr } = await sb.rpc('admin_update_system_bank_dedupe_clusters', {
      p_subject: subjectId,
      p_updates: updates,
    });
    if (updErr) throw updErr;
  }

  const clustersAssigned = Number(res?.clustersAssigned || 0);
  const variantsAssigned = Number(res?.variantsAssigned || 0);
  const pairsChecked = Number(res?.pairsChecked || 0);
  let summaryText = `Đã quét ${list.length} câu, không phát hiện câu trùng lặp.`;
  if (clustersAssigned > 0 || variantsAssigned > 0) {
    const bits = [
      clustersAssigned > 0 ? `${clustersAssigned} nhóm câu trùng` : '',
      variantsAssigned > 0 ? `${variantsAssigned} nhóm cùng dạng` : '',
      pairsChecked > 0 ? `kiểm tra ${pairsChecked} cặp` : '',
    ].filter(Boolean);
    summaryText = `Đã quét ${list.length} câu: ${bits.join(' · ')}.`;
  } else if (res?.warning) {
    summaryText = `Đã quét ${list.length} câu (cục bộ): ${res.warning}`;
  }

  return {
    total: list.length,
    clustersAssigned,
    variantsAssigned,
    pairsChecked,
    updatesCount: updates.length,
    tooFew: false,
    warning: res?.warning || '',
    summaryText,
  };
}

/**
 * Tải toàn bộ câu hỏi đang có `dedupe_cluster_id` hoặc `variant_cluster_id` trong 1 môn hệ thống
 * (bao gồm cả câu đang ẩn để Admin có thể bật lại hoặc rà soát đầy đủ).
 */
export async function fetchSubjectClusteredQuestions(sb, subjectId) {
  const directRes = await sb
    .from('system_bank_questions')
    .select(
      'id, set_id, question_key, position, qtype, content, options, answer, explain, no_shuffle, lesson_id, dedupe_cluster_id, variant_cluster_id, valid, hidden, created_at, system_bank_sets!inner(id, title, subject_id, state)'
    )
    .eq('system_bank_sets.subject_id', subjectId)
    .eq('system_bank_sets.state', 'active')
    .or('dedupe_cluster_id.not.is.null,variant_cluster_id.not.is.null')
    .order('created_at', { ascending: true });

  if (!directRes.error && Array.isArray(directRes.data)) {
    return directRes.data.map((row) => ({
      ...row,
      set_title: row.system_bank_sets?.title || 'Bộ đề hệ thống',
    }));
  }

  const drawRes = await sb.rpc('system_bank_draw_questions', {
    p_subject: subjectId,
    p_filter_mode: 'all',
  });
  if (drawRes.error) throw drawRes.error;
  return (Array.isArray(drawRes.data) ? drawRes.data : []).filter(
    (q) => Boolean(q?.dedupe_cluster_id || q?.variant_cluster_id)
  );
}

/**
 * Gom danh sách câu hỏi thành 2 nhóm cụm: trùng lặp (`dedupe_cluster_id`) và cùng dạng (`variant_cluster_id`).
 * Chỉ giữ cụm có từ 2 câu trở lên.
 */
export function groupQuestionsIntoClusters(questions = []) {
  const dedupeMap = new Map();
  const variantMap = new Map();

  for (const q of Array.isArray(questions) ? questions : []) {
    if (q?.dedupe_cluster_id) {
      if (!dedupeMap.has(q.dedupe_cluster_id)) dedupeMap.set(q.dedupe_cluster_id, []);
      dedupeMap.get(q.dedupe_cluster_id).push(q);
    }
    if (q?.variant_cluster_id) {
      if (!variantMap.has(q.variant_cluster_id)) variantMap.set(q.variant_cluster_id, []);
      variantMap.get(q.variant_cluster_id).push(q);
    }
  }

  const toClusterList = (map, kind) =>
    Array.from(map.entries())
      .filter(([, list]) => list.length >= 2)
      .map(([clusterId, list]) => {
        const sorted = [...list].sort((a, b) => {
          if (Boolean(a.hidden) !== Boolean(b.hidden)) return a.hidden ? 1 : -1;
          return String(a.set_title || '').localeCompare(String(b.set_title || ''), 'vi') ||
            Number(a.position || 0) - Number(b.position || 0);
        });
        const activeCount = sorted.filter((x) => !x.hidden).length;
        return {
          id: clusterId,
          kind,
          questions: sorted,
          activeCount,
          hiddenCount: sorted.length - activeCount,
        };
      })
      .sort((a, b) => b.activeCount - a.activeCount || b.questions.length - a.questions.length);

  const dedupeClusters = toClusterList(dedupeMap, 'dedupe');
  const variantClusters = toClusterList(variantMap, 'variant');

  return {
    dedupeClusters,
    variantClusters,
    totalClusterCount: dedupeClusters.length + variantClusters.length,
    activeDuplicateClusterCount: dedupeClusters.filter((c) => c.activeCount >= 2).length,
  };
}

/**
 * Gỡ 1 câu hỏi khỏi cụm trùng hoặc cụm cùng dạng (`dedupe_cluster_id: null` / `variant_cluster_id: null`).
 */
export async function detachQuestionFromCluster({ sb, subjectId, question, clusterKind = 'dedupe' }) {
  const patch = {
    id: question.id || undefined,
    question_key: question.question_key || undefined,
  };
  if (clusterKind === 'variant') patch.variant_cluster_id = null;
  else patch.dedupe_cluster_id = null;

  const { error } = await sb.rpc('admin_update_system_bank_dedupe_clusters', {
    p_subject: subjectId,
    p_updates: [patch],
  });
  if (error) throw error;
}

/**
 * Cập nhật trạng thái `hidden` cho một hoặc nhiều câu trong cùng các bộ đề bằng `admin_save_system_bank_set`
 * (gom theo `set_id` để mỗi bộ đề chỉ lưu đúng 1 lần, bảo toàn toàn bộ `question_key` và hash).
 */
export async function applyHiddenOverridesBySet({ sb, subjectId, overrides = [] }) {
  const bySet = new Map();
  for (const ov of overrides) {
    if (!ov?.setId) continue;
    if (!bySet.has(ov.setId)) bySet.set(ov.setId, []);
    bySet.get(ov.setId).push(ov);
  }

  for (const [setId, items] of bySet.entries()) {
    const { data, error: getErr } = await sb.rpc('admin_get_system_bank_set', { p_set: setId });
    if (getErr) throw getErr;
    const detail = unwrapSetDetail(data);
    if (!detail || !detail.questions.length) continue;

    const updatedQuestions = [...detail.questions]
      .sort((a, b) => Number(a.position || 0) - Number(b.position || 0))
      .map((q) => {
        const match = items.find(
          (ov) =>
            (ov.questionId && q.id === ov.questionId) ||
            (ov.questionKey && q.question_key === ov.questionKey)
        );
        if (!match) return serializeQuestionForSave(q);
        return serializeQuestionForSave({ ...q, hidden: Boolean(match.hidden) });
      });

    const { error: saveErr } = await sb.rpc('admin_save_system_bank_set', {
      p_set: detail.id,
      p_subject: detail.subject_id || subjectId,
      p_title: detail.title,
      p_description: detail.description || null,
      p_tag_mode: detail.tag_mode || 'lessons',
      p_lesson_ids: detail.lesson_ids || [],
      p_lesson_from: detail.lesson_from_id || null,
      p_lesson_to: detail.lesson_to_id || null,
      p_exam_period: detail.exam_period || null,
      p_questions: updatedQuestions,
    });
    if (saveErr) throw saveErr;
  }
}

/**
 * Ẩn hoặc hiện lại 1 câu hỏi cụ thể trong Ngân hàng đề hệ thống.
 */
export async function setSystemBankQuestionHidden({ sb, subjectId, question, hidden }) {
  await applyHiddenOverridesBySet({
    sb,
    subjectId,
    overrides: [
      {
        setId: question.set_id,
        questionId: question.id,
        questionKey: question.question_key,
        hidden: Boolean(hidden),
      },
    ],
  });
}

/**
 * Giữ lại 1 câu gốc trong cụm (`hidden: false`) và ẩn toàn bộ câu trùng còn lại trong cụm (`hidden: true`).
 */
export async function keepOneHideOthersInCluster({ sb, subjectId, clusterQuestions, keepQuestion }) {
  const overrides = [];
  for (const q of clusterQuestions || []) {
    const isKeep =
      (keepQuestion.id && q.id === keepQuestion.id) ||
      (keepQuestion.question_key && q.question_key === keepQuestion.question_key);
    const desiredHidden = !isKeep;
    if (Boolean(q.hidden) !== desiredHidden) {
      overrides.push({
        setId: q.set_id,
        questionId: q.id,
        questionKey: q.question_key,
        hidden: desiredHidden,
      });
    }
  }
  if (!overrides.length) return 0;
  await applyHiddenOverridesBySet({ sb, subjectId, overrides });
  return overrides.length;
}
