// src/features/content/quiz/quiz-loader.js — Nạp câu hỏi theo 4 chế độ (set / system_bank / pool / wrong), metadata bài đóng góp và số lượt bài giao lớp.
import { isMissingSchemaError } from '../../../app/capabilities.js';

function mergeDeduplicatedLessonQuestions(results, lessons) {
  const merged = [];
  const seen = new Set();
  results.forEach((res, idx) => {
    const lid = lessons[idx]?.id || null;
    for (const q of res.data || []) {
      const k = q.question_key || q.id;
      if (seen.has(k)) continue;
      seen.add(k);
      merged.push({ ...q, __lessonId: lid });
    }
  });
  return merged;
}

export async function fetchQuizContribMeta(sb, contributionId) {
  if (!contributionId) return null;
  let cRes = await sb
    .from('contributions')
    .select('id, published_revision_id, lesson_id, subject_id, author_id, visibility, scope, state, access_code')
    .eq('id', contributionId)
    .maybeSingle();
  if (cRes.error && isMissingSchemaError(cRes.error)) {
    cRes = await sb
      .from('contributions')
      .select('id, published_revision_id, lesson_id')
      .eq('id', contributionId)
      .maybeSingle();
  }
  return cRes.data || null;
}

export async function fetchSubjectPoolQuestions(sb, subjectId, lessons = []) {
  if (subjectId) {
    const res = await sb.rpc('pool_subject_questions', { p_subject: subjectId });
    if (!res.error) {
      return { questions: (Array.isArray(res.data) ? res.data : []).slice(0, 200), lessonId: null };
    }
    if (!isMissingSchemaError(res.error)) throw res.error;
  }
  if (lessons.length > 0) {
    const results = await Promise.all(
      lessons.slice(0, 12).map((l) => sb.rpc('pool_questions', { p_lesson: l.id }))
    );
    const picked = mergeDeduplicatedLessonQuestions(results, lessons).slice(0, 200);
    return { questions: picked, lessonId: picked[0]?.__lessonId || lessons[0]?.id || null };
  }
  return { questions: [], lessonId: null };
}

export async function fetchSubjectWrongQuestions(sb, subjectId, lessons = []) {
  if (subjectId) {
    const resV2 = await sb.rpc('my_wrong_subject_questions_v2', {
      p_subject: subjectId,
      p_filter_mode: 'all',
      p_lesson_ids: null,
      p_lesson_from: null,
      p_lesson_to: null,
      p_exam_period: null,
    });
    if (!resV2.error) {
      return { questions: Array.isArray(resV2.data) ? resV2.data : [], lessonId: null };
    }
    if (!isMissingSchemaError(resV2.error)) throw resV2.error;

    const res = await sb.rpc('my_wrong_subject_questions', { p_subject: subjectId });
    if (!res.error) {
      return { questions: Array.isArray(res.data) ? res.data : [], lessonId: null };
    }
    if (!isMissingSchemaError(res.error)) throw res.error;
  }
  if (lessons.length > 0) {
    const results = await Promise.all(
      lessons.slice(0, 15).map((l) => sb.rpc('my_wrong_questions', { p_lesson: l.id }))
    );
    const merged = mergeDeduplicatedLessonQuestions(results, lessons);
    return { questions: merged, lessonId: merged[0]?.__lessonId || lessons[0]?.id || null };
  }
  const { data, error } = await sb.rpc('my_wrong_questions', { p_lesson: null });
  if (error) throw error;
  return { questions: Array.isArray(data) ? data : [], lessonId: null };
}

function parseRevisionPresets(body) {
  const presets = {
    presetTimeSec: 0,
    presetQuestionCount: null,
    presetTypeQuotas: null,
    presetShuffle: null,
    presetShuffleOptions: null,
  };
  if (!body || typeof body !== 'object') return presets;
  const rawLim = Number(body.time_limit_sec);
  if (Number.isFinite(rawLim) && rawLim > 0) presets.presetTimeSec = rawLim;
  const rawSessionCnt = Number(body.session_question_count);
  if (Number.isInteger(rawSessionCnt) && rawSessionCnt > 0) presets.presetQuestionCount = rawSessionCnt;
  if (body.type_quotas && typeof body.type_quotas === 'object') presets.presetTypeQuotas = body.type_quotas;
  if (typeof body.shuffle_questions === 'boolean') presets.presetShuffle = body.shuffle_questions;
  if (typeof body.shuffle_options === 'boolean') presets.presetShuffleOptions = body.shuffle_options;
  return presets;
}

export async function fetchPriorClassPostAttempts(sb, { userId, classPostMeta, contributionId }) {
  if (!classPostMeta?.postId || !userId) return 0;
  const [{ count: directCount }, legacyRes] = await Promise.all([
    sb
      .from('quiz_attempts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('class_post_id', classPostMeta.postId),
    contributionId && classPostMeta.createdAt
      ? sb
          .from('quiz_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', userId)
          .is('class_post_id', null)
          .eq('contribution_id', contributionId)
          .gte('submitted_at', classPostMeta.createdAt)
      : Promise.resolve({ count: 0 }),
  ]);
  return Number(directCount || 0) + Number(legacyRes?.count || 0);
}

/**
 * Nạp dữ liệu cho 1 phiên mở Quiz theo 4 chế độ (`set` / `system_bank` / `pool` / `wrong`).
 */
export async function loadQuizData(sb, options = {}) {
  const {
    mode = 'set',
    contributionId = null,
    revisionId = null,
    subjectId = null,
    lessonId = null,
    targetLessonId = null,
    lessons = [],
    classPostMeta = null,
    preloadedQuestions = null,
    userId = null,
  } = options;

  let rawQuestions = [];
  let resolvedLessonId = targetLessonId || lessonId || null;
  let resolvedSubjectId = subjectId || null;
  let resolvedRevisionId = revisionId || null;
  let contribMeta = null;
  let authorPresets = parseRevisionPresets(null);

  if (mode === 'set' && contributionId && !resolvedRevisionId) {
    contribMeta = await fetchQuizContribMeta(sb, contributionId);
    if (contribMeta) {
      if (contribMeta.published_revision_id) resolvedRevisionId = contribMeta.published_revision_id;
      if (!resolvedLessonId && contribMeta.lesson_id) resolvedLessonId = contribMeta.lesson_id;
      if (!resolvedSubjectId && contribMeta.subject_id) resolvedSubjectId = contribMeta.subject_id;
    }
  }

  if (Array.isArray(preloadedQuestions) && preloadedQuestions.length > 0) {
    rawQuestions = preloadedQuestions;
  } else if (mode === 'set' && resolvedRevisionId) {
    const [revRes, qRes, lazyMeta] = await Promise.all([
      sb.from('revisions').select('id, title, body').eq('id', resolvedRevisionId).maybeSingle(),
      sb
        .from('questions')
        .select('id, revision_id, question_key, position, qtype, content, options, answer, explain, no_shuffle, valid, hidden')
        .eq('revision_id', resolvedRevisionId)
        .eq('valid', true)
        .eq('hidden', false)
        .order('position', { ascending: true }),
      !contribMeta && contributionId ? fetchQuizContribMeta(sb, contributionId) : Promise.resolve(contribMeta),
    ]);
    if (lazyMeta && !contribMeta) {
      contribMeta = lazyMeta;
      if (!resolvedLessonId && contribMeta.lesson_id) resolvedLessonId = contribMeta.lesson_id;
      if (!resolvedSubjectId && contribMeta.subject_id) resolvedSubjectId = contribMeta.subject_id;
    }
    if (qRes.error) throw qRes.error;
    rawQuestions = Array.isArray(qRes.data) ? qRes.data : [];
    authorPresets = parseRevisionPresets(revRes.data?.body);
  } else if (mode === 'system_bank') {
    if (resolvedSubjectId) {
      const { data, error } = await sb.rpc('system_bank_draw_questions', {
        p_subject: resolvedSubjectId,
        p_filter_mode: 'all',
        p_lesson_ids: null,
        p_lesson_from: null,
        p_lesson_to: null,
        p_exam_period: null,
        p_include_covering_ranges: false,
      });
      if (error) throw error;
      rawQuestions = Array.isArray(data) ? data : [];
    }
  } else if (mode === 'pool') {
    if (resolvedLessonId) {
      const { data, error } = await sb.rpc('pool_questions', { p_lesson: resolvedLessonId });
      if (error) throw error;
      rawQuestions = Array.isArray(data) ? data : [];
    } else {
      const fetched = await fetchSubjectPoolQuestions(sb, resolvedSubjectId, lessons);
      rawQuestions = fetched.questions;
      if (!resolvedLessonId && fetched.lessonId) resolvedLessonId = fetched.lessonId;
    }
  } else if (mode === 'wrong') {
    if (resolvedLessonId) {
      const { data, error } = await sb.rpc('my_wrong_questions', { p_lesson: resolvedLessonId });
      if (error) throw error;
      rawQuestions = Array.isArray(data) ? data : [];
    } else {
      const fetched = await fetchSubjectWrongQuestions(sb, resolvedSubjectId, lessons);
      rawQuestions = fetched.questions;
      if (!resolvedLessonId && fetched.lessonId) resolvedLessonId = fetched.lessonId;
    }
  }

  const priorClassPostAttempts = await fetchPriorClassPostAttempts(sb, {
    userId,
    classPostMeta,
    contributionId,
  });

  return {
    rawQuestions,
    contribMeta,
    resolvedLessonId,
    resolvedSubjectId,
    resolvedRevisionId,
    authorPresets: {
      ...authorPresets,
      priorClassPostAttempts,
    },
  };
}
