// src/features/content/quiz-runner.js — Bộ chạy Quiz 3 dạng (mcq / tf / short), chọn & đếm ngược thời gian, chấm điểm & lưu save_attempt.
import { getMe } from '../../app/session.js';
import { extractErrorCode, translateError } from '../../app/errors.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { buildContentRoutePath } from '../../app/content-router.js';
import { renderDoc, renderOptionContent } from '../editor/doc.js';
import { selectDiverseQuestions } from '../upload/question-fingerprint.js';
import { buildSegmentedControl } from '../editor/editor-helpers.js';
import {
  QUIZ_TYPE_ORDER,
  countQuestionsByType,
  normalizeTypeQuotas,
  sumTypeQuotas,
  formatTypeQuotaSummary,
  openQuizTypeQuotaModal,
} from '../editor/quiz-type-quota-modal.js';
import {
  buildSubjectAccentVars,
  createContributionRatingWidget,
  createShareActionButton,
  openReportContributionDialog,
} from './reader-view.js';
import { createQuizAntiCheatMonitor } from './quiz-anti-cheat.js';
import { computeQuizSubmitSummary, openQuizSubmitConfirmDialog } from './quiz-submit-confirm.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const TIME_CHOICES = [
  { sec: 0, label: 'Không giới hạn' },
  { sec: 600, label: '10 phút' },
  { sec: 900, label: '15 phút' },
  { sec: 1800, label: '30 phút' },
  { sec: 2700, label: '45 phút' },
];

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

function normalizeShortText(str) {
  return String(str ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function formatSec(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function prepareRunQuestions(
  rawQuestions,
  {
    count = null,
    typeQuotas = null,
    shuffleQuestions = true,
    shuffleOptions = undefined,
    dedupe = false,
    preferNewest = false,
  } = {}
) {
  const list = Array.isArray(rawQuestions) ? rawQuestions : [];
  if (!list.length) return [];

  const shouldShuffleQ = Boolean(shuffleQuestions);
  const shouldShuffleOpt = typeof shuffleOptions === 'boolean' ? shuffleOptions : shouldShuffleQ;
  const availCounts = countQuestionsByType(list);
  const normQuotas = normalizeTypeQuotas(typeQuotas, availCounts);

  const pickFromPool = (poolItems, takeCount) => {
    const safeTake = Math.max(1, Math.min(poolItems.length, Math.floor(Number(takeCount) || poolItems.length)));
    if (dedupe) {
      const ordered = shouldShuffleQ && !preferNewest ? shuffleArray(poolItems) : [...poolItems];
      const diverse = selectDiverseQuestions(ordered, { limit: safeTake, preferNewest: Boolean(preferNewest) });
      return shouldShuffleQ && preferNewest ? shuffleArray(diverse) : diverse;
    }
    const ordered = shouldShuffleQ ? shuffleArray(poolItems) : [...poolItems];
    return ordered.slice(0, safeTake);
  };

  let selected = [];
  if (normQuotas) {
    const buckets = { mcq: [], tf: [], short: [] };
    for (const q of list) {
      const t = q?.qtype === 'tf' || q?.qtype === 'short' ? q.qtype : 'mcq';
      buckets[t].push(q);
    }
    for (const qtype of QUIZ_TYPE_ORDER) {
      const take = normQuotas[qtype] || 0;
      if (take <= 0 || !buckets[qtype].length) continue;
      selected.push(...pickFromPool(buckets[qtype], take));
    }
  } else {
    const parsedCount = Number(count);
    const safeCount =
      Number.isFinite(parsedCount) && parsedCount > 0
        ? Math.max(1, Math.min(list.length, Math.floor(parsedCount)))
        : list.length;
    selected = pickFromPool(list, safeCount);
  }

  return selected.map((q) => {
    if (q.qtype === 'mcq' && Array.isArray(q.options)) {
      const indexed = q.options.map((opt, origIdx) => ({ opt, origIdx }));
      const displayOpts = !shouldShuffleOpt || q.no_shuffle ? indexed : shuffleArray(indexed);
      return { ...q, displayOpts, displayTfOpts: null };
    }
    if (q.qtype === 'tf' && Array.isArray(q.options)) {
      const indexed = q.options.slice(0, 4).map((opt, origIdx) => ({ opt, origIdx }));
      const displayTfOpts = !shouldShuffleOpt || q.no_shuffle ? indexed : shuffleArray(indexed);
      return { ...q, displayOpts: null, displayTfOpts };
    }
    return { ...q, displayOpts: null, displayTfOpts: null };
  });
}

export function gradeSingleQuestion(q, userResp) {
  if (q.qtype === 'mcq') {
    const correctIdx = Number(q.answer?.index);
    const chosenOrig = userResp && typeof userResp.origIndex === 'number' ? userResp.origIndex : null;
    const ok = chosenOrig !== null && chosenOrig === correctIdx;
    return {
      points: ok ? 1 : 0,
      is_correct: ok,
      dbResponse: chosenOrig !== null ? { index: chosenOrig } : null,
    };
  }

  if (q.qtype === 'tf') {
    const expected = Array.isArray(q.answer?.values) ? q.answer.values : [];
    const chosen = Array.isArray(userResp?.values) ? userResp.values : [null, null, null, null];
    let rightCount = 0;
    for (let i = 0; i < 4; i += 1) {
      if (typeof chosen[i] === 'boolean' && chosen[i] === Boolean(expected[i])) {
        rightCount += 1;
      }
    }
    const pts = Math.round((rightCount / 4) * 1000) / 1000;
    return {
      points: pts,
      is_correct: rightCount === 4,
      dbResponse: { values: chosen.map((v) => (typeof v === 'boolean' ? v : null)) },
    };
  }

  // short
  const accepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted : [];
  const rawText = typeof userResp?.text === 'string' ? userResp.text : '';
  const normUser = normalizeShortText(rawText);
  const ok = Boolean(normUser) && accepted.some((acc) => normalizeShortText(acc) === normUser);
  return {
    points: ok ? 1 : 0,
    is_correct: ok,
    dbResponse: { text: rawText.trim() },
  };
}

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

async function fetchSubjectPoolQuestions(sb, subjectId, lessons) {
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

async function fetchSubjectWrongQuestions(sb, subjectId, lessons) {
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

export function openQuizRunner(options = {}) {
  const {
    title = 'Luyện tập',
    subjectId = null,
    subjectName = '',
    lessonTitle = '',
    lessonId = null,
    lessons = [], // dùng khi mở ngân hàng / câu sai cấp môn
    source = 'set', // 'set' | 'pool' | 'system_bank'
    mode = 'set', // 'set' | 'pool' | 'wrong' | 'system_bank'
    contributionId = null,
    revisionId = null,
    classPostMeta = null, // { postId, dueAt, maxAttempts, body, authorName }
    preloadedQuestions = null,
    skipSetup = false,
    initialSessionCfg = null,
    onRetryHub = null,
    onAttemptSaved = null,
    myStars = 0,
    onRated = null,
  } = options;

  const sb = window.KV_SB;
  if (!sb) return;

  let timerId = 0;
  let lenisCtrl = null;
  let antiCheatCtrl = null;
  let latestContribMeta = null;
  let latestMyStars = Number(myStars) || 0;
  let lastAttemptCtx = null;

  const stopTimer = () => {
    if (timerId) {
      clearInterval(timerId);
      timerId = 0;
    }
  };

  const stopAntiCheat = () => {
    if (antiCheatCtrl) {
      antiCheatCtrl.destroy();
      antiCheatCtrl = null;
    }
  };

  const resolvedRoutePath = onRetryHub
    ? null
    : classPostMeta?.postId
      ? buildContentRoutePath('class_post', classPostMeta.postId)
      : buildContentRoutePath('quiz', contributionId || mode, subjectName);

  openOverlay({
    title,
    subtitle: [subjectName, lessonTitle].filter(Boolean).join(' · '),
    size: 'page',
    subjectPill: subjectName,
    routePath: resolvedRoutePath,
    accentVars: buildSubjectAccentVars(subjectName),
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage kv-quiz-stage' });
      const topStrip = h('div', { className: 'kv-quiz-topstrip', hidden: true });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-quiz-host' });

      scrollWrap.appendChild(host);
      stage.append(topStrip, scrollWrap);
      body.appendChild(stage);

      modal.onCleanup(() => {
        stopTimer();
        stopAntiCheat();
        lenisCtrl?.destroy?.();
      });

      function rebuildLenis() {
        lenisCtrl?.destroy?.();
        scrollWrap.scrollTop = 0;
        lenisCtrl = attachScopedLenis(scrollWrap, host);
      }

      async function loadQuestions(targetLessonId) {
        clearEl(host);
        topStrip.hidden = true;
        host.appendChild(renderStateBox('loading', 'Đang tải câu hỏi...'));

        try {
          let rawQuestions = [];
          let presetTimeSec = 0;
          let presetQuestionCount = null;
          let presetTypeQuotas = null;
          let presetShuffle = null;
          let presetShuffleOptions = null;
          let priorClassPostAttempts = 0;
          let resolvedLessonId = targetLessonId || lessonId;
          let resolvedSubjectId = subjectId || null;

          let resolvedRevisionId = revisionId;
          let contribMeta = null;
          const fetchQuizContribMeta = async () => {
            if (mode !== 'set' || !contributionId) return null;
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
          };

          const mountQuizShareBtn = (meta) => {
            if (mode !== 'set' || !contributionId || !meta) return;
            latestContribMeta = meta;
            const shareBtn = classPostMeta?.postId
              ? createShareActionButton({
                  classPostId: classPostMeta.postId,
                  scope: 'class',
                  me: getMe(),
                })
              : createShareActionButton({
                  contributionId,
                  kind: 'quiz',
                  visibility: meta.visibility || 'scope',
                  scope: meta.scope || 'public',
                  state: meta.state || 'active',
                  hasPublished: Boolean(meta.published_revision_id),
                  accessCode: meta.access_code || null,
                  authorId: meta.author_id || null,
                  me: getMe(),
                });
            if (shareBtn) modal.setHeaderExtra(shareBtn);
          };

          if (mode === 'set' && contributionId && !resolvedRevisionId) {
            contribMeta = await fetchQuizContribMeta();
            if (contribMeta) {
              if (!resolvedRevisionId && contribMeta.published_revision_id) {
                resolvedRevisionId = contribMeta.published_revision_id;
              }
              if (!resolvedLessonId && contribMeta.lesson_id) resolvedLessonId = contribMeta.lesson_id;
              if (!resolvedSubjectId && contribMeta.subject_id) resolvedSubjectId = contribMeta.subject_id;
              mountQuizShareBtn(contribMeta);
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
              !contribMeta && contributionId ? fetchQuizContribMeta() : Promise.resolve(contribMeta),
            ]);
            if (lazyMeta && !contribMeta) {
              contribMeta = lazyMeta;
              if (!resolvedLessonId && contribMeta.lesson_id) resolvedLessonId = contribMeta.lesson_id;
              if (!resolvedSubjectId && contribMeta.subject_id) resolvedSubjectId = contribMeta.subject_id;
              mountQuizShareBtn(contribMeta);
            }
            if (qRes.error) throw qRes.error;
            rawQuestions = Array.isArray(qRes.data) ? qRes.data : [];
            const rawLim = Number(revRes.data?.body?.time_limit_sec);
            if (Number.isFinite(rawLim) && rawLim > 0) presetTimeSec = rawLim;
            const rawSessionCnt = Number(revRes.data?.body?.session_question_count);
            if (Number.isInteger(rawSessionCnt) && rawSessionCnt > 0) {
              presetQuestionCount = rawSessionCnt;
            }
            if (revRes.data?.body?.type_quotas && typeof revRes.data.body.type_quotas === 'object') {
              presetTypeQuotas = revRes.data.body.type_quotas;
            }
            if (typeof revRes.data?.body?.shuffle_questions === 'boolean') {
              presetShuffle = revRes.data.body.shuffle_questions;
            }
            if (typeof revRes.data?.body?.shuffle_options === 'boolean') {
              presetShuffleOptions = revRes.data.body.shuffle_options;
            }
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

          if (!rawQuestions.length) {
            await swapLoadingToContent(host, () => {
              host.appendChild(
                renderStateBox(
                  'empty',
                  mode === 'wrong'
                    ? 'Hiện không có câu hỏi làm sai nào ở mục này.'
                    : 'Chưa có câu hỏi hợp lệ nào trong mục này.'
                )
              );
            });
            return;
          }

          if (classPostMeta?.postId) {
            const meUid = getMe()?.id || null;
            if (meUid) {
              const [{ count: directCount }, legacyRes] = await Promise.all([
                sb
                  .from('quiz_attempts')
                  .select('id', { count: 'exact', head: true })
                  .eq('user_id', meUid)
                  .eq('class_post_id', classPostMeta.postId),
                contributionId && classPostMeta.createdAt
                  ? sb
                      .from('quiz_attempts')
                      .select('id', { count: 'exact', head: true })
                      .eq('user_id', meUid)
                      .is('class_post_id', null)
                      .eq('contribution_id', contributionId)
                      .gte('submitted_at', classPostMeta.createdAt)
                  : Promise.resolve({ count: 0 }),
              ]);
              priorClassPostAttempts = Number(directCount || 0) + Number(legacyRes?.count || 0);
            }
          }

          if (skipSetup && Array.isArray(preloadedQuestions) && preloadedQuestions.length > 0) {
            const directCfg = {
              timeLimitSec: Number(initialSessionCfg?.timeLimitSec) || 0,
              count: initialSessionCfg?.count ?? rawQuestions.length,
              typeQuotas: initialSessionCfg?.typeQuotas || null,
              shuffleQuestions: initialSessionCfg?.shuffleQuestions !== false,
              shuffleOptions: initialSessionCfg?.shuffleOptions !== false,
              priorClassPostAttempts,
            };
            await swapLoadingToContent(host, () => {
              startAttempt(rawQuestions, directCfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId);
            });
            return;
          }

          await swapLoadingToContent(host, () => {
            showStartSetup(
              rawQuestions,
              {
                presetTimeSec,
                presetQuestionCount,
                presetTypeQuotas,
                presetShuffle,
                presetShuffleOptions,
                priorClassPostAttempts,
              },
              resolvedLessonId,
              resolvedRevisionId,
              resolvedSubjectId
            );
          });
        } catch (err) {
          clearEl(host);
          host.appendChild(renderStateBox('error', translateError(err)));
        }
      }

      function showStartSetup(rawQuestions, authorPresets, resolvedLessonId, resolvedRevisionId, resolvedSubjectId) {
        stopTimer();
        stopAntiCheat();
        topStrip.hidden = true;
        clearEl(host);

        const presetTimeSec = Number(authorPresets?.presetTimeSec) > 0 ? Number(authorPresets.presetTimeSec) : 0;
        const totalQuestions = rawQuestions.length;
        const availCounts = countQuestionsByType(rawQuestions);
        const lockedQuotas =
          availCounts.typesCount >= 2 ? normalizeTypeQuotas(authorPresets?.presetTypeQuotas, availCounts) : null;
        const lockedCount = lockedQuotas
          ? sumTypeQuotas(lockedQuotas)
          : Number.isInteger(authorPresets?.presetQuestionCount) && authorPresets.presetQuestionCount > 0
            ? Math.max(1, Math.min(totalQuestions, authorPresets.presetQuestionCount))
            : null;
        const hasAuthorShuffleLock = typeof authorPresets?.presetShuffle === 'boolean';
        const hasAuthorShuffleOptLock = typeof authorPresets?.presetShuffleOptions === 'boolean';

        const dueAt = classPostMeta?.dueAt || null;
        const maxAttempts =
          Number.isInteger(Number(classPostMeta?.maxAttempts)) && Number(classPostMeta.maxAttempts) > 0
            ? Number(classPostMeta.maxAttempts)
            : null;
        const usedAttempts = Number(authorPresets?.priorClassPostAttempts || 0);
        const isExpired = Boolean(dueAt && Date.now() > new Date(dueAt).getTime());
        const isAttemptCapReached = Boolean(maxAttempts && usedAttempts >= maxAttempts);
        const blockedReason = isExpired
          ? 'Bài tập đã quá hạn nộp.'
          : isAttemptCapReached
            ? `Bạn đã hoàn thành đủ ${usedAttempts}/${maxAttempts} lượt làm bài.`
            : '';

        let chosenTimeSec = presetTimeSec > 0 ? presetTimeSec : 0;
        let countMode = 'all';
        let customCount = totalQuestions;
        let customTypeQuotas = null;
        let shuffleQuestions = hasAuthorShuffleLock ? authorPresets.presetShuffle : true;
        let shuffleOptions = hasAuthorShuffleOptLock
          ? authorPresets.presetShuffleOptions
          : hasAuthorShuffleLock
            ? authorPresets.presetShuffle
            : true;

        const summaryDescEl = h('p', { className: 'kv-app-desc', style: { margin: '4px 0 0' } }, '');
        const countWarnEl = h(
          'span',
          {
            className: 'kv-app-err',
            hidden: true,
            style: { margin: 0, fontSize: '12px', flex: '1 0 100%', textAlign: 'right' },
          },
          ''
        );

        const getEffectiveTypeQuotas = () => {
          if (lockedQuotas) return lockedQuotas;
          if (countMode === 'custom' && availCounts.typesCount >= 2) {
            return normalizeTypeQuotas(customTypeQuotas, availCounts);
          }
          return null;
        };

        const getEffectiveCount = () => {
          const effQ = getEffectiveTypeQuotas();
          if (effQ) return sumTypeQuotas(effQ);
          return lockedCount !== null
            ? lockedCount
            : countMode === 'all'
              ? totalQuestions
              : Math.max(1, Math.min(totalQuestions, Math.floor(Number(customCount) || 1)));
        };

        const syncSummaryCopy = () => {
          const k = getEffectiveCount();
          const effQ = getEffectiveTypeQuotas();
          const quotaTxt = effQ ? ` (${formatTypeQuotaSummary(effQ)})` : '';
          const orderNote = shuffleQuestions ? 'Xáo câu: Bật' : 'Giữ thứ tự câu';
          const optNote = shuffleOptions ? 'Xáo phương án: Bật' : 'Giữ thứ tự phương án';
          summaryDescEl.textContent = `${k}/${totalQuestions} câu${quotaTxt} · ${orderNote} · ${optNote}.`;
        };

        // 1. Số câu mỗi lượt làm
        let countRowEl = null;
        if (lockedCount !== null) {
          const lockedQuotaTxt = lockedQuotas ? ` (${formatTypeQuotaSummary(lockedQuotas)})` : '';
          countRowEl = h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Số câu mỗi lượt làm'),
            h('span', { className: 'kv-chip' }, `Quy định: ${lockedCount}/${totalQuestions} câu${lockedQuotaTxt}`)
          );
        } else {
          const quotaBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm kv-quiz-quota-btn',
              hidden: availCounts.typesCount < 2,
              onClick: () => {
                openQuizTypeQuotaModal({
                  availCounts,
                  initialQuotas: customTypeQuotas,
                  onApply: (nextQ) => {
                    customTypeQuotas = normalizeTypeQuotas(nextQ, availCounts);
                    if (customTypeQuotas) {
                      customCount = sumTypeQuotas(customTypeQuotas);
                      countInput.value = String(customCount);
                      countWarnEl.hidden = true;
                    }
                    syncQuotaBtnLabel();
                    syncSummaryCopy();
                  },
                });
              },
            },
            'Phân bổ dạng câu'
          );

          const syncQuotaBtnLabel = () => {
            if (availCounts.typesCount < 2) {
              quotaBtn.hidden = true;
              return;
            }
            quotaBtn.hidden = false;
            const label = customTypeQuotas ? formatTypeQuotaSummary(customTypeQuotas) : '';
            quotaBtn.textContent = label ? `Dạng câu: ${label}` : 'Phân bổ dạng câu';
            quotaBtn.classList.toggle('is-primary', Boolean(label));
            quotaBtn.classList.toggle('is-ghost', !Boolean(label));
          };

          const countInput = h('input', {
            type: 'text',
            className: 'kv-app-input kv-quiz-count-input',
            inputMode: 'numeric',
            pattern: '[0-9]*',
            maxLength: 3,
            value: String(customCount),
            'aria-label': 'Số câu muốn làm mỗi lượt',
            onInput: () => {
              customTypeQuotas = null;
              syncQuotaBtnLabel();
              const digitsOnly = countInput.value.replace(/\D+/g, '');
              if (digitsOnly !== countInput.value) {
                countInput.value = digitsOnly;
              }
              if (!digitsOnly) {
                countWarnEl.hidden = true;
                return;
              }
              const num = Math.floor(Number(digitsOnly));
              if (!Number.isFinite(num) || num < 1) {
                customCount = 1;
                countWarnEl.textContent = 'Số câu tối thiểu là 1.';
                countWarnEl.hidden = false;
              } else if (num > totalQuestions) {
                customCount = totalQuestions;
                countInput.value = String(totalQuestions);
                countWarnEl.textContent = `Không thể lớn hơn tổng số câu (${totalQuestions} câu).`;
                countWarnEl.hidden = false;
              } else {
                customCount = num;
                countWarnEl.hidden = true;
              }
              syncSummaryCopy();
            },
            onBlur: () => {
              const parsed = Math.floor(Number(countInput.value.replace(/\D+/g, '')));
              const clamped =
                Number.isFinite(parsed) && parsed > 0
                  ? Math.min(totalQuestions, parsed)
                  : Math.min(totalQuestions, Math.max(1, customCount || totalQuestions));
              customCount = clamped;
              countInput.value = String(clamped);
              countWarnEl.hidden = true;
              syncSummaryCopy();
            },
          });

          const customCountBox = h(
            'div',
            { className: 'kv-quiz-count-inline', hidden: true },
            countInput,
            h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, `/ ${totalQuestions} câu`),
            quotaBtn
          );

          const countModeSeg = buildSegmentedControl({
            items: [
              { value: 'all', label: `Toàn bộ (${totalQuestions})` },
              { value: 'custom', label: 'Tùy chỉnh', disabled: totalQuestions <= 1 },
            ],
            value: countMode,
            fullWidth: true,
            ariaLabel: 'Số câu mỗi lượt làm',
            onChange: (val) => {
              countMode = val === 'custom' ? 'custom' : 'all';
              customCountBox.hidden = countMode !== 'custom';
              if (countMode === 'custom') {
                if (customCount >= totalQuestions && totalQuestions > 1 && !customTypeQuotas) {
                  customCount = Math.min(20, Math.max(1, Math.floor(totalQuestions / 2)));
                }
                countInput.value = String(customCount);
                countWarnEl.hidden = true;
                syncQuotaBtnLabel();
                requestAnimationFrame(() => countInput.focus());
              } else {
                countWarnEl.hidden = true;
              }
              syncSummaryCopy();
            },
          });

          countRowEl = h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Số câu mỗi lượt làm'),
            h(
              'div',
              { className: 'kv-up-setting-ctrl kv-quiz-count-ctrl' },
              customCountBox,
              h('div', { className: 'kv-quiz-seg-wrap is-wide' }, countModeSeg.element)
            ),
            countWarnEl
          );
        }

        // 2. Bật / tắt xáo trộn câu hỏi
        let shuffleRowEl = null;
        if (hasAuthorShuffleLock) {
          shuffleRowEl = h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn câu hỏi'),
            h('span', { className: 'kv-chip' }, `Quy định: ${shuffleQuestions ? 'Bật xáo câu' : 'Giữ thứ tự gốc'}`)
          );
        } else {
          const shuffleSeg = buildSegmentedControl({
            items: [
              { value: 'on', label: 'Bật' },
              { value: 'off', label: 'Tắt' },
            ],
            value: shuffleQuestions ? 'on' : 'off',
            fullWidth: true,
            ariaLabel: 'Xáo trộn thứ tự câu hỏi',
            onChange: (val) => {
              shuffleQuestions = val === 'on';
              syncSummaryCopy();
            },
          });
          shuffleRowEl = h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn câu hỏi'),
            h('div', { className: 'kv-up-setting-ctrl is-w-sm' }, shuffleSeg.element)
          );
        }

        // 2b. Bật / tắt xáo trộn phương án (A/B/C/D và a/b/c/d)
        let shuffleOptRowEl = null;
        if (hasAuthorShuffleOptLock) {
          shuffleOptRowEl = h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn phương án'),
            h('span', { className: 'kv-chip' }, `Quy định: ${shuffleOptions ? 'Bật xáo phương án' : 'Giữ nguyên phương án'}`)
          );
        } else {
          const shuffleOptSeg = buildSegmentedControl({
            items: [
              { value: 'on', label: 'Bật' },
              { value: 'off', label: 'Tắt' },
            ],
            value: shuffleOptions ? 'on' : 'off',
            fullWidth: true,
            ariaLabel: 'Xáo trộn phương án A/B/C/D và a/b/c/d',
            onChange: (val) => {
              shuffleOptions = val === 'on';
              syncSummaryCopy();
            },
          });
          shuffleOptRowEl = h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn phương án'),
            h('div', { className: 'kv-up-setting-ctrl is-w-sm' }, shuffleOptSeg.element)
          );
        }

        // 3. Thời gian làm bài
        const timePickerWrap = h('div', { className: 'kv-pill-row', style: { justifyContent: 'flex-end' } });
        if (presetTimeSec > 0) {
          timePickerWrap.appendChild(
            h('span', { className: 'kv-chip' }, `Quy định: ${Math.round(presetTimeSec / 60)} phút`)
          );
        } else {
          const btns = TIME_CHOICES.map((tc) => {
            const b = h(
              'button',
              {
                type: 'button',
                className: `kv-app-btn is-sm ${tc.sec === chosenTimeSec ? 'is-primary' : 'is-ghost'}`,
                onClick: () => {
                  chosenTimeSec = tc.sec;
                  btns.forEach((btn, i) => {
                    const on = TIME_CHOICES[i].sec === chosenTimeSec;
                    btn.classList.toggle('is-primary', on);
                    btn.classList.toggle('is-ghost', !on);
                  });
                },
              },
              tc.label
            );
            return b;
          });
          timePickerWrap.append(...btns);
        }

        const startBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary',
            disabled: Boolean(blockedReason),
            style: { marginTop: '16px', minWidth: '200px' },
            onClick: () => {
              if (blockedReason) return;
              if (dueAt && Date.now() > new Date(dueAt).getTime()) {
                startBtn.disabled = true;
                startBtn.textContent = 'Không thể làm tiếp';
                showToast('Bài tập đã quá hạn nộp.');
                return;
              }
              const finalCount = getEffectiveCount();
              const finalTypeQuotas = getEffectiveTypeQuotas();
              startAttempt(
                rawQuestions,
                {
                  timeLimitSec: chosenTimeSec,
                  count: finalCount,
                  typeQuotas: finalTypeQuotas,
                  shuffleQuestions,
                  shuffleOptions,
                  priorClassPostAttempts: usedAttempts,
                },
                resolvedLessonId,
                resolvedRevisionId,
                resolvedSubjectId
              );
            },
          },
          blockedReason ? 'Không thể làm tiếp' : 'Bắt đầu làm bài'
        );

        let classInfoBanner = null;
        if (classPostMeta) {
          const chips = [];
          if (dueAt) {
            chips.push(h('span', { className: `kv-chip${isExpired ? ' is-warn' : ''}` }, `Hạn nộp: ${formatDateTime(dueAt)}`));
          }
          if (maxAttempts) {
            chips.push(h('span', { className: 'kv-chip' }, `Số lượt: ${usedAttempts}/${maxAttempts}`));
          }
          const noteBox =
            classPostMeta.body && typeof classPostMeta.body === 'object'
              ? (() => {
                  const nb = h('div', { className: 'kv-doc-body', style: { marginTop: '6px', textAlign: 'left' } });
                  renderDoc(classPostMeta.body, nb);
                  return nb.textContent.trim() ? nb : null;
                })()
              : null;
          if (chips.length || noteBox || blockedReason) {
            classInfoBanner = h(
              'div',
              { className: blockedReason ? 'kv-banner-err' : 'kv-app-card', style: { width: '100%', maxWidth: '640px', marginTop: '10px', textAlign: 'left' } },
              chips.length ? h('div', { className: 'kv-pill-row' }, ...chips) : null,
              noteBox,
              blockedReason ? h('p', { className: 'kv-app-desc', style: { margin: '6px 0 0', fontWeight: 620 } }, blockedReason) : null
            );
          }
        }

        const setupRows = h(
          'div',
          { className: 'kv-quiz-setup-card' },
          countRowEl,
          shuffleRowEl,
          shuffleOptRowEl,
          h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Thời gian làm bài'),
            timePickerWrap
          )
        );

        const observeNoticeEl = h(
          'p',
          { className: 'kv-app-meta', style: { margin: '10px 0 0', maxWidth: '580px', textAlign: 'center' } },
          'Phiên làm bài ghi nhận thời gian trả lời và lượt rời màn hình để giáo viên tham khảo. Rời màn hình do thông báo vẫn tiếp tục làm bình thường.'
        );

        syncSummaryCopy();

        host.appendChild(
          h(
            'div',
            { className: 'kv-empty-stage kv-manage-empty-fill' },
            h('p', { className: 'kv-app-card-title', style: { fontSize: '18px' } }, title),
            summaryDescEl,
            classInfoBanner,
            setupRows,
            observeNoticeEl,
            startBtn
          )
        );
        rebuildLenis();
      }

      function startAttempt(rawQuestions, sessionCfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId) {
        stopTimer();
        stopAntiCheat();
        lastAttemptCtx = { rawQuestions, sessionCfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId };
        const timeLimitSec = typeof sessionCfg === 'number' ? sessionCfg : Number(sessionCfg?.timeLimitSec) || 0;
        const requestedCount = typeof sessionCfg === 'object' ? sessionCfg?.count : rawQuestions.length;
        const requestedQuotas = typeof sessionCfg === 'object' ? sessionCfg?.typeQuotas || null : null;
        const shuffleQuestions = typeof sessionCfg === 'object' ? sessionCfg?.shuffleQuestions !== false : true;
        const shuffleOptions = typeof sessionCfg === 'object' ? sessionCfg?.shuffleOptions !== false : shuffleQuestions;
        const shouldDedupe = mode === 'system_bank' || mode === 'pool' || mode === 'wrong';
        const questions = prepareRunQuestions(rawQuestions, {
          count: requestedCount,
          typeQuotas: requestedQuotas,
          shuffleQuestions,
          shuffleOptions,
          dedupe: shouldDedupe,
          preferNewest: mode === 'wrong',
        });
        const responses = new Map();
        const startedAt = Date.now();
        let remainingSec = timeLimitSec > 0 ? timeLimitSec : 0;
        let submitting = false;
        let activeQuestionIdx = 0;
        let submitConfirmHandle = null;

        const closeSubmitConfirmIfOpen = () => {
          if (!submitConfirmHandle) return;
          const hdl = submitConfirmHandle;
          submitConfirmHandle = null;
          hdl.close(true);
        };
        modal.onCleanup(closeSubmitConfirmIfOpen);

        const jumpToQuestionCard = (targetIdx) => {
          const cardEl = host.querySelector(`.kv-q-card[data-q-index="${targetIdx}"]`);
          if (!cardEl) return;
          activeQuestionIdx = targetIdx;
          cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          cardEl.classList.remove('is-jump-highlight');
          void cardEl.offsetWidth;
          cardEl.classList.add('is-jump-highlight');
          window.setTimeout(() => cardEl.classList.remove('is-jump-highlight'), 1600);
        };

        const requestManualSubmit = () => {
          if (submitting) return;
          closeSubmitConfirmIfOpen();
          const summary = computeQuizSubmitSummary(questions, responses);
          submitConfirmHandle = openQuizSubmitConfirmDialog({
            summary,
            remainingSec,
            timeLimitSec,
            onJumpToQuestion: (qIdx) => {
              submitConfirmHandle = null;
              jumpToQuestionCard(qIdx);
            },
            onDismiss: () => {
              submitConfirmHandle = null;
            },
            onConfirm: () => {
              submitConfirmHandle = null;
              finishAttempt(false);
            },
          });
        };

        // Thanh trạng thái cố định phía trên danh sách câu hỏi
        clearEl(topStrip);
        topStrip.hidden = false;

        const progressEl = h('span', { className: 'kv-quiz-progress' }, `Đã trả lời: 0/${questions.length}`);
        const tabWarnBadge = h('span', { className: 'kv-review-pill is-warn', hidden: true }, '');
        const timerBadge = h(
          'span',
          { className: 'kv-quiz-timer' },
          timeLimitSec > 0 ? `Còn lại ${formatSec(remainingSec)}` : 'Không giới hạn'
        );
        const submitBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: () => requestManualSubmit(),
          },
          'Nộp bài'
        );

        topStrip.append(progressEl, h('div', { className: 'kv-quiz-top-right' }, tabWarnBadge, timerBadge, submitBtn));

        const tabWarnBanner = h('div', { className: 'kv-banner-warn', hidden: true, style: { marginBottom: '12px' } }, '');
        antiCheatCtrl = createQuizAntiCheatMonitor({
          getQuestionIndex: () => activeQuestionIdx,
          onLeave: ({ count }) => {
            tabWarnBadge.textContent = `Rời màn hình: ${count}`;
            tabWarnBadge.hidden = false;
            tabWarnBanner.textContent = `Đã ghi nhận ${count} lần rời màn hình làm bài. Bạn vẫn có thể tiếp tục.`;
            tabWarnBanner.hidden = false;
            showToast(`Bạn vừa rời màn hình làm bài (${count} lần).`, 3600);
          },
        });

        const updateAnsweredCount = () => {
          let answered = 0;
          for (const q of questions) {
            const r = responses.get(q.id);
            if (!r) continue;
            if (q.qtype === 'mcq' && typeof r.origIndex === 'number') answered += 1;
            else if (q.qtype === 'tf' && Array.isArray(r.values) && r.values.every((v) => typeof v === 'boolean')) answered += 1;
            else if (q.qtype === 'short' && String(r.text || '').trim()) answered += 1;
          }
          progressEl.textContent = `Đã trả lời: ${answered}/${questions.length}`;
        };

        if (timeLimitSec > 0) {
          timerId = window.setInterval(() => {
            remainingSec -= 1;
            timerBadge.textContent = `Còn lại ${formatSec(remainingSec)}`;
            timerBadge.classList.toggle('is-urgent', remainingSec <= 60);
            if (remainingSec <= 0) {
              stopTimer();
              closeSubmitConfirmIfOpen();
              showToast('Đã hết giờ, đang tự động nộp bài.');
              finishAttempt(true);
            }
          }, 1000);
        }

        clearEl(host);
        const list = h('div', { className: 'kv-app-stack' });

        questions.forEach((q, idx) => {
          const card = h('section', { className: 'kv-app-card kv-q-card', dataset: { qIndex: String(idx) } });
          const qTypeLabel =
            q.qtype === 'mcq' ? 'Trắc nghiệm' : q.qtype === 'tf' ? 'Đúng / Sai (4 ý)' : 'Trả lời ngắn';

          const head = h(
            'div',
            { className: 'kv-q-head' },
            h(
              'div',
              { className: 'kv-pill-row' },
              h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
              h('span', { className: 'kv-app-meta kv-q-type-tag', style: { margin: '0' } }, qTypeLabel)
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'kv-link-btn kv-q-report-btn',
                onClick: () => {
                  const isSystemQ = q.question_source === 'system_bank' || source === 'system_bank';
                  openReportContributionDialog(
                    isSystemQ
                      ? { systemQuestionId: q.id, title: `Câu ${idx + 1} (${title})` }
                      : { questionId: q.id, title: `Câu ${idx + 1} (${title})` }
                  );
                },
              },
              'Báo lỗi câu'
            )
          );

          const stemBox = h('div', { className: 'kv-q-stem' });
          renderDoc(q.content, stemBox);
          card.append(head, stemBox);

          if (q.qtype === 'mcq' && Array.isArray(q.displayOpts)) {
            const optGroup = h('div', { className: 'kv-q-options' });
            const optBtns = q.displayOpts.map((item, optIdx) => {
              const letter = String.fromCharCode(65 + optIdx);
              const optTextEl = h('span', { className: 'kv-q-opt-body' });
              renderOptionContent(item.opt, optTextEl);

              const btn = h(
                'button',
                {
                  type: 'button',
                  className: 'kv-q-opt-btn',
                  onClick: () => {
                    activeQuestionIdx = idx;
                    if (!responses.has(q.id)) {
                      antiCheatCtrl?.recordAnswer?.(idx, 'mcq');
                    }
                    responses.set(q.id, { origIndex: item.origIdx, dispIndex: optIdx });
                    optBtns.forEach((b, j) => b.classList.toggle('is-selected', j === optIdx));
                    updateAnsweredCount();
                  },
                },
                h('span', { className: 'kv-q-opt-letter' }, letter),
                optTextEl
              );
              return btn;
            });
            optGroup.append(...optBtns);
            card.appendChild(optGroup);
          } else if (q.qtype === 'tf' && Array.isArray(q.options)) {
            const tfState = [null, null, null, null];
            let tfCompletedOnce = false;
            const tfItems = Array.isArray(q.displayTfOpts)
              ? q.displayTfOpts
              : q.options.slice(0, 4).map((opt, origIdx) => ({ opt, origIdx }));
            const tfWrap = h('div', { className: 'kv-q-tf-list' });

            tfItems.forEach((tfItem, dispIdx) => {
              const subLetter = String.fromCharCode(97 + dispIdx);
              const stmtEl = h('div', { className: 'kv-q-tf-stmt' });
              renderOptionContent(tfItem.opt, stmtEl);

              const btnTrue = h('button', { type: 'button', className: 'kv-tf-btn' }, 'Đúng');
              const btnFalse = h('button', { type: 'button', className: 'kv-tf-btn' }, 'Sai');

              const pickVal = (val) => {
                activeQuestionIdx = idx;
                tfState[tfItem.origIdx] = val;
                responses.set(q.id, { values: [...tfState] });
                btnTrue.classList.toggle('is-selected', val === true);
                btnFalse.classList.toggle('is-selected', val === false);
                if (!tfCompletedOnce && tfState.every((v) => typeof v === 'boolean')) {
                  tfCompletedOnce = true;
                  antiCheatCtrl?.recordAnswer?.(idx, 'tf');
                }
                updateAnsweredCount();
              };

              btnTrue.addEventListener('click', () => pickVal(true));
              btnFalse.addEventListener('click', () => pickVal(false));

              tfWrap.appendChild(
                h(
                  'div',
                  { className: 'kv-q-tf-row' },
                  h('span', { className: 'kv-q-opt-letter' }, `${subLetter})`),
                  stmtEl,
                  h('div', { className: 'kv-q-tf-btns' }, btnTrue, btnFalse)
                )
              );
            });

            card.appendChild(tfWrap);
          } else {
            let shortRecordedOnce = false;
            const inp = h('input', {
              type: 'text',
              className: 'kv-app-input',
              placeholder: 'Nhập đáp án của bạn...',
              onInput: () => {
                activeQuestionIdx = idx;
                responses.set(q.id, { text: inp.value });
                updateAnsweredCount();
              },
              onBlur: () => {
                if (!shortRecordedOnce && inp.value.trim()) {
                  shortRecordedOnce = true;
                  antiCheatCtrl?.recordAnswer?.(idx, 'short');
                }
              },
            });
            card.appendChild(h('div', { style: { marginTop: '10px' } }, inp));
          }

          list.appendChild(card);
        });

        host.append(tabWarnBanner, list);
        rebuildLenis();

        async function finishAttempt(autoSubmitted) {
          if (submitting) return;
          closeSubmitConfirmIfOpen();
          submitting = true;
          stopTimer();
          const antiCheatSummary = antiCheatCtrl
            ? antiCheatCtrl.getSummary()
            : { count: 0, events: [], fastCount: 0, fastEvents: [] };
          stopAntiCheat();
          submitBtn.disabled = true;

          const durationSec = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
          let totalPoints = 0;
          let fullCorrect = 0;

          const gradedItems = questions.map((q) => {
            const g = gradeSingleQuestion(q, responses.get(q.id));
            totalPoints += g.points;
            if (g.is_correct) fullCorrect += 1;
            return { q, ...g };
          });

          const score = Math.round(((10 * totalPoints) / Math.max(1, questions.length)) * 100) / 100;

          const targetLid = resolvedLessonId || questions[0]?.__lessonId || null;
          const targetSid = resolvedSubjectId || null;
          const attemptSource =
            source === 'system_bank' ? 'system_bank' : source === 'set' ? 'set' : 'pool';
          let saveErr = null;
          if (targetLid || targetSid || attemptSource === 'system_bank') {
            const pAttempt = {
              lesson_id: targetLid,
              subject_id: targetSid,
              source: attemptSource,
              contribution_id: attemptSource === 'set' ? contributionId : null,
              revision_id: attemptSource === 'set' ? (resolvedRevisionId || revisionId) : null,
              class_post_id: classPostMeta?.postId || null,
              score,
              time_limit_sec: timeLimitSec > 0 ? timeLimitSec : null,
              duration_sec: durationSec,
              tab_switch_count: antiCheatSummary.count,
              tab_switch_events: antiCheatSummary.events,
              fast_answer_count: antiCheatSummary.fastCount || 0,
              fast_answer_events: antiCheatSummary.fastEvents || [],
            };
            const pAnswers = gradedItems.map((item) => {
              const qSource =
                item.q.question_source ||
                (attemptSource === 'system_bank' ? 'system_bank' : 'contribution');
              const isSystemQ = qSource === 'system_bank';
              return {
                question_id: isSystemQ ? null : item.q.id,
                system_question_id: isSystemQ ? item.q.id : null,
                question_source: qSource,
                response: item.dbResponse,
                is_correct: item.is_correct,
                points: item.points,
              };
            });

            const rpcRes = await sb.rpc('save_attempt', {
              p_attempt: pAttempt,
              p_answers: pAnswers,
            });
            saveErr = rpcRes.error || null;
            if (saveErr) {
              console.error('[KV_QUIZ] Không lưu được lượt làm:', saveErr);
              showToast(translateError(saveErr, 'Không lưu được kết quả bài làm.'));
            } else {
              window.KnowVersePortal?.refreshAccountOverlay?.();
              onAttemptSaved?.();
            }
          }

          renderResultScreen(gradedItems, score, fullCorrect, durationSec, autoSubmitted, resolvedLessonId, {
            saveErr,
            priorClassPostAttempts: Number(sessionCfg?.priorClassPostAttempts || 0),
          });
        }
      }

      function renderResultScreen(
        gradedItems,
        score,
        fullCorrect,
        durationSec,
        autoSubmitted,
        resolvedLessonId,
        resultMeta = {}
      ) {
        topStrip.hidden = true;
        clearEl(host);

        const saveErr = resultMeta?.saveErr || null;
        const priorAttempts = Number(resultMeta?.priorClassPostAttempts || 0);
        const dueAt = classPostMeta?.dueAt || null;
        const maxAttempts =
          Number.isInteger(Number(classPostMeta?.maxAttempts)) && Number(classPostMeta.maxAttempts) > 0
            ? Number(classPostMeta.maxAttempts)
            : null;
        const saveErrCode = extractErrorCode(saveErr);
        const isExpiredNow = Boolean(dueAt && Date.now() > new Date(dueAt).getTime());
        const nextUsedAttempts = !saveErr
          ? priorAttempts + 1
          : saveErrCode === 'max_attempts_reached' && maxAttempts
            ? maxAttempts
            : priorAttempts;
        const isCapReachedNow = Boolean(maxAttempts && nextUsedAttempts >= maxAttempts);
        const canRetry = !(isExpiredNow || isCapReachedNow);
        const retryBlockedNote = isExpiredNow
          ? 'Bài tập đã quá hạn nộp nên không thể làm thêm lượt mới.'
          : isCapReachedNow
            ? `Bạn đã dùng đủ ${nextUsedAttempts}/${maxAttempts} lượt làm bài cho phép.`
            : '';

        const ratingBar =
          mode === 'set' &&
          contributionId &&
          (!latestContribMeta || (latestContribMeta.state !== 'hidden' && latestContribMeta.visibility !== 'private'))
            ? createContributionRatingWidget({
                contributionId,
                authorId: latestContribMeta?.author_id || null,
                initialMyStars: latestMyStars,
                compact: false,
                promptText: 'Chấm sao đánh giá bộ đề này:',
                ownText: 'Đây là bộ đề đóng góp của bạn.',
                onRated: (starVal) => {
                  latestMyStars = starVal;
                  onRated?.(starVal);
                },
              })
            : null;

        const saveWarnEl = saveErr
          ? h(
              'div',
              { className: 'kv-banner-err', style: { marginTop: '12px' } },
              `Chưa lưu được kết quả lên máy chủ: ${translateError(saveErr, 'Hãy thử kiểm tra lại sau.')}`
            )
          : null;

        const attemptStatusEl =
          classPostMeta && (maxAttempts || isExpiredNow)
            ? h(
                'div',
                { className: 'kv-pill-row', style: { marginTop: '10px' } },
                maxAttempts
                  ? h(
                      'span',
                      { className: `kv-chip${isCapReachedNow ? ' is-warn' : ''}` },
                      `Số lượt đã dùng: ${Math.min(nextUsedAttempts, maxAttempts)}/${maxAttempts}`
                    )
                  : null,
                isExpiredNow ? h('span', { className: 'kv-chip is-warn' }, 'Đã quá hạn nộp') : null
              )
            : null;

        const footerEl = canRetry
          ? typeof onRetryHub === 'function'
            ? h(
                'div',
                { className: 'kv-app-actions-end', style: { marginTop: '14px' } },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-ghost',
                    onClick: () => {
                      modal.close();
                      onRetryHub();
                    },
                  },
                  'Chọn lọc & làm lượt mới'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-primary',
                    onClick: () => {
                      if (skipSetup && lastAttemptCtx) {
                        startAttempt(
                          lastAttemptCtx.rawQuestions,
                          lastAttemptCtx.sessionCfg,
                          lastAttemptCtx.resolvedLessonId,
                          lastAttemptCtx.resolvedRevisionId,
                          lastAttemptCtx.resolvedSubjectId
                        );
                      } else {
                        loadQuestions(resolvedLessonId);
                      }
                    },
                  },
                  'Làm lại ngay'
                )
              )
            : h(
                'div',
                { className: 'kv-app-actions-end', style: { marginTop: '14px' } },
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-primary',
                    onClick: () => loadQuestions(resolvedLessonId),
                  },
                  'Làm lại đề này'
                )
              )
          : h(
              'div',
              { className: 'kv-app-actions-end', style: { marginTop: '14px', alignItems: 'center', gap: '10px' } },
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, retryBlockedNote),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost',
                  onClick: () => modal.close(),
                },
                'Đóng'
              )
            );

        const summaryCard = h(
          'div',
          { className: 'kv-app-card kv-quiz-summary' },
          h(
            'div',
            { className: 'kv-stat-grid' },
            h(
              'div',
              { className: 'kv-stat-box' },
              h('span', { className: 'kv-stat-val' }, `${score.toFixed(2)} / 10`),
              h('span', { className: 'kv-stat-lbl' }, 'Điểm số')
            ),
            h(
              'div',
              { className: 'kv-stat-box' },
              h('span', { className: 'kv-stat-val' }, `${fullCorrect} / ${gradedItems.length}`),
              h('span', { className: 'kv-stat-lbl' }, 'Câu trọn điểm')
            ),
            h(
              'div',
              { className: 'kv-stat-box' },
              h('span', { className: 'kv-stat-val' }, formatSec(durationSec)),
              h('span', { className: 'kv-stat-lbl' }, autoSubmitted ? 'Hết giờ' : 'Thời gian làm')
            )
          ),
          saveWarnEl,
          attemptStatusEl,
          ratingBar,
          footerEl
        );

        const reviewList = h('div', { className: 'kv-app-stack', style: { marginTop: '12px' } });

        gradedItems.forEach((item, idx) => {
          const { q, is_correct: isOk, points, dbResponse } = item;
          const badgeCls = isOk ? 'is-ok' : points > 0 ? 'is-part' : 'is-wrong';
          const badgeTxt = isOk ? 'Đúng' : points > 0 ? `+${points} điểm` : 'Sai';

          const qCard = h('div', { className: `kv-app-card kv-q-card kv-q-review ${badgeCls}` });
          qCard.appendChild(
            h(
              'div',
              { className: 'kv-q-head' },
              h('span', { className: 'kv-chip kv-q-num-badge' }, `Câu ${idx + 1}`),
              h('span', { className: `kv-review-pill ${badgeCls}` }, badgeTxt)
            )
          );

          const stemEl = h('div', { className: 'kv-q-stem' });
          renderDoc(q.content, stemEl);
          qCard.appendChild(stemEl);

          // Hiển thị đáp án người dùng vs đáp án đúng
          if (q.qtype === 'mcq' && Array.isArray(q.displayOpts)) {
            const correctOrig = Number(q.answer?.index);
            const chosenOrig = typeof dbResponse?.index === 'number' ? dbResponse.index : null;
            const optsEl = h('div', { className: 'kv-q-options' });
            q.displayOpts.forEach((optItem, optIdx) => {
              const letter = String.fromCharCode(65 + optIdx);
              const isRight = optItem.origIdx === correctOrig;
              const isPicked = optItem.origIdx === chosenOrig;
              const optBody = h('span', { className: 'kv-q-opt-body' });
              renderOptionContent(optItem.opt, optBody);
              optsEl.appendChild(
                h(
                  'div',
                  {
                    className: `kv-q-opt-static${isRight ? ' is-correct' : ''}${isPicked && !isRight ? ' is-wrong-pick' : ''}`,
                  },
                  h('span', { className: 'kv-q-opt-letter' }, letter),
                  optBody
                )
              );
            });
            qCard.appendChild(optsEl);
          } else if (q.qtype === 'tf' && Array.isArray(q.options)) {
            const expVals = Array.isArray(q.answer?.values) ? q.answer.values : [];
            const usrVals = Array.isArray(dbResponse?.values) ? dbResponse.values : [];
            const tfItems = Array.isArray(q.displayTfOpts)
              ? q.displayTfOpts
              : q.options.slice(0, 4).map((opt, origIdx) => ({ opt, origIdx }));
            const tfReview = h('div', { className: 'kv-q-tf-list' });
            tfItems.forEach((tfItem, dispIdx) => {
              const stmtEl = h('div', { className: 'kv-q-tf-stmt' });
              renderOptionContent(tfItem.opt, stmtEl);
              const exp = Boolean(expVals[tfItem.origIdx]);
              const usr = usrVals[tfItem.origIdx];
              const subOk = usr === exp;
              tfReview.appendChild(
                h(
                  'div',
                  { className: 'kv-q-tf-row' },
                  h('span', { className: 'kv-q-opt-letter' }, `${String.fromCharCode(97 + dispIdx)})`),
                  stmtEl,
                  h(
                    'span',
                    { className: `kv-review-pill ${subOk ? 'is-ok' : 'is-wrong'}` },
                    `Đáp án: ${exp ? 'Đúng' : 'Sai'} (Bạn chọn: ${typeof usr === 'boolean' ? (usr ? 'Đúng' : 'Sai') : 'Trống'})`
                  )
                )
              );
            });
            qCard.appendChild(tfReview);
          } else {
            const accepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted.join(' / ') : '';
            qCard.appendChild(
              h(
                'div',
                { className: 'kv-short-review' },
                h('p', { className: 'kv-app-meta' }, `Câu trả lời của bạn: ${dbResponse?.text || '(Bỏ trống)'}`),
                h('p', { className: 'kv-app-desc', style: { color: '#a7f3d0', marginTop: '4px' } }, `Đáp án chấp nhận: ${accepted}`)
              )
            );
          }

          if (q.explain && typeof q.explain === 'object') {
            const expWrap = h('div', { className: 'kv-q-explain' }, h('strong', { className: 'kv-q-explain-lbl' }, 'Lời giải:'));
            const expBody = h('div');
            renderDoc(q.explain, expBody);
            expWrap.appendChild(expBody);
            qCard.appendChild(expWrap);
          }

          reviewList.appendChild(qCard);
        });

        host.append(summaryCard, reviewList);
        rebuildLenis();
      }

      loadQuestions(lessonId);
    },
  });
}
