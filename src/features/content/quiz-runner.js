// src/features/content/quiz-runner.js — Bộ chạy Quiz 3 dạng (mcq / tf / short), chọn & đếm ngược thời gian, chấm điểm & lưu save_attempt.
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { buildContentRoutePath } from '../../app/content-router.js';
import { renderDoc, renderOptionContent } from '../editor/doc.js';
import { buildSegmentedControl } from '../editor/editor-helpers.js';
import {
  buildSubjectAccentVars,
  createContributionRatingWidget,
  createShareActionButton,
  openReportContributionDialog,
} from './reader-view.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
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

export function prepareRunQuestions(rawQuestions, { count = null, shuffleQuestions = true } = {}) {
  const list = Array.isArray(rawQuestions) ? rawQuestions : [];
  if (!list.length) return [];

  const parsedCount = Number(count);
  const safeCount = Number.isFinite(parsedCount) && parsedCount > 0
    ? Math.max(1, Math.min(list.length, Math.floor(parsedCount)))
    : list.length;

  const shouldShuffle = Boolean(shuffleQuestions);
  const ordered = shouldShuffle ? shuffleArray(list) : [...list];
  const selected = ordered.slice(0, safeCount);

  return selected.map((q) => {
    if (q.qtype === 'mcq' && Array.isArray(q.options)) {
      const indexed = q.options.map((opt, origIdx) => ({ opt, origIdx }));
      const displayOpts = !shouldShuffle || q.no_shuffle ? indexed : shuffleArray(indexed);
      return { ...q, displayOpts };
    }
    return { ...q, displayOpts: null };
  });
}

function gradeSingleQuestion(q, userResp) {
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
    title = 'Tự luyện',
    subjectId = null,
    subjectName = '',
    lessonTitle = '',
    lessonId = null,
    lessons = [], // dùng khi mở ngân hàng / câu sai cấp môn
    source = 'set', // 'set' | 'pool'
    mode = 'set', // 'set' | 'pool' | 'wrong'
    contributionId = null,
    revisionId = null,
    myStars = 0,
    onRated = null,
  } = options;

  const sb = window.KV_SB;
  if (!sb) return;

  let timerId = 0;
  let lenisCtrl = null;
  let latestContribMeta = null;
  let latestMyStars = Number(myStars) || 0;

  const stopTimer = () => {
    if (timerId) {
      clearInterval(timerId);
      timerId = 0;
    }
  };

  openOverlay({
    title,
    subtitle: [subjectName, lessonTitle].filter(Boolean).join(' · '),
    size: 'page',
    subjectPill: subjectName,
    routePath: buildContentRoutePath('quiz', contributionId || mode, subjectName),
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
          let presetShuffle = null;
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
            const shareBtn = createShareActionButton({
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

          if (mode === 'set' && resolvedRevisionId) {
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
            if (typeof revRes.data?.body?.shuffle_questions === 'boolean') {
              presetShuffle = revRes.data.body.shuffle_questions;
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

          await swapLoadingToContent(host, () => {
            showStartSetup(
              rawQuestions,
              { presetTimeSec, presetQuestionCount, presetShuffle },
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
        topStrip.hidden = true;
        clearEl(host);

        const presetTimeSec = Number(authorPresets?.presetTimeSec) > 0 ? Number(authorPresets.presetTimeSec) : 0;
        const totalQuestions = rawQuestions.length;
        const lockedCount =
          Number.isInteger(authorPresets?.presetQuestionCount) && authorPresets.presetQuestionCount > 0
            ? Math.max(1, Math.min(totalQuestions, authorPresets.presetQuestionCount))
            : null;
        const hasAuthorShuffleLock = typeof authorPresets?.presetShuffle === 'boolean';

        let chosenTimeSec = presetTimeSec > 0 ? presetTimeSec : 0;
        let countMode = 'all';
        let customCount = totalQuestions;
        let shuffleQuestions = hasAuthorShuffleLock ? authorPresets.presetShuffle : true;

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

        const getEffectiveCount = () =>
          lockedCount !== null
            ? lockedCount
            : countMode === 'all'
              ? totalQuestions
              : Math.max(1, Math.min(totalQuestions, Math.floor(Number(customCount) || 1)));

        const syncSummaryCopy = () => {
          const k = getEffectiveCount();
          const orderNote = shuffleQuestions ? 'Xáo trộn câu & đáp án: Bật' : 'Giữ nguyên thứ tự câu gốc';
          summaryDescEl.textContent = `Lượt làm này gồm ${k}/${totalQuestions} câu hỏi · ${orderNote}.`;
        };

        // 1. Số câu mỗi lượt làm: nếu người đăng cố định -> khóa read-only; nếu để Tùy chỉnh -> người làm tự chọn Toàn bộ vs Tùy chỉnh
        let countRowEl = null;
        if (lockedCount !== null) {
          countRowEl = h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Số câu mỗi lượt làm'),
            h('span', { className: 'kv-chip' }, `Quy định: ${lockedCount}/${totalQuestions} câu`)
          );
        } else {
          const countInput = h('input', {
            type: 'text',
            className: 'kv-app-input kv-quiz-count-input',
            inputMode: 'numeric',
            pattern: '[0-9]*',
            maxLength: 3,
            value: String(customCount),
            'aria-label': 'Số câu muốn làm mỗi lượt',
            onInput: () => {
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
            h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, `/ ${totalQuestions} câu`)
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
                if (customCount >= totalQuestions && totalQuestions > 1) {
                  customCount = Math.min(20, Math.max(1, Math.floor(totalQuestions / 2)));
                }
                countInput.value = String(customCount);
                countWarnEl.hidden = true;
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
            h('span', { className: 'kv-chip' }, `Quy định: ${shuffleQuestions ? 'Bật xáo câu' : 'Giữ nguyên thứ tự'}`)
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
            h('div', { className: 'kv-up-setting-ctrl', style: { minWidth: '170px', flex: '0 1 200px' } }, shuffleSeg.element)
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
            style: { marginTop: '16px', minWidth: '200px' },
            onClick: () => {
              const finalCount = getEffectiveCount();
              startAttempt(
                rawQuestions,
                { timeLimitSec: chosenTimeSec, count: finalCount, shuffleQuestions },
                resolvedLessonId,
                resolvedRevisionId,
                resolvedSubjectId
              );
            },
          },
          'Bắt đầu làm bài'
        );

        const setupRows = h(
          'div',
          { className: 'kv-quiz-setup-card' },
          countRowEl,
          shuffleRowEl,
          h(
            'div',
            { className: 'kv-up-setting-row' },
            h('span', { className: 'kv-up-setting-label' }, 'Thời gian làm bài'),
            timePickerWrap
          )
        );

        syncSummaryCopy();

        host.appendChild(
          h(
            'div',
            { className: 'kv-empty-stage kv-manage-empty-fill' },
            h('p', { className: 'kv-app-card-title', style: { fontSize: '18px' } }, title),
            summaryDescEl,
            setupRows,
            startBtn
          )
        );
        rebuildLenis();
      }

      function startAttempt(rawQuestions, sessionCfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId) {
        stopTimer();
        const timeLimitSec = typeof sessionCfg === 'number' ? sessionCfg : Number(sessionCfg?.timeLimitSec) || 0;
        const requestedCount = typeof sessionCfg === 'object' ? sessionCfg?.count : rawQuestions.length;
        const shuffleQuestions = typeof sessionCfg === 'object' ? sessionCfg?.shuffleQuestions !== false : true;
        const questions = prepareRunQuestions(rawQuestions, { count: requestedCount, shuffleQuestions });
        const responses = new Map();
        const startedAt = Date.now();
        let remainingSec = timeLimitSec > 0 ? timeLimitSec : 0;
        let submitting = false;

        // Thanh trạng thái cố định phía trên danh sách câu hỏi
        clearEl(topStrip);
        topStrip.hidden = false;

        const progressEl = h('span', { className: 'kv-quiz-progress' }, `Đã trả lời: 0/${questions.length}`);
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
            onClick: () => finishAttempt(false),
          },
          'Nộp bài'
        );

        topStrip.append(progressEl, h('div', { className: 'kv-quiz-top-right' }, timerBadge, submitBtn));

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
              showToast('Hết giờ làm bài. Hệ thống đang nộp bài của bạn.');
              finishAttempt(true);
            }
          }, 1000);
        }

        clearEl(host);
        const list = h('div', { className: 'kv-app-stack' });

        questions.forEach((q, idx) => {
          const card = h('section', { className: 'kv-app-card kv-q-card' });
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
                onClick: () => openReportContributionDialog({ questionId: q.id, title: `Câu ${idx + 1} (${title})` }),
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
            const tfWrap = h('div', { className: 'kv-q-tf-list' });

            q.options.slice(0, 4).forEach((optVal, subIdx) => {
              const subLetter = String.fromCharCode(97 + subIdx);
              const stmtEl = h('div', { className: 'kv-q-tf-stmt' });
              renderOptionContent(optVal, stmtEl);

              const btnTrue = h('button', { type: 'button', className: 'kv-tf-btn' }, 'Đúng');
              const btnFalse = h('button', { type: 'button', className: 'kv-tf-btn' }, 'Sai');

              const pickVal = (val) => {
                tfState[subIdx] = val;
                responses.set(q.id, { values: [...tfState] });
                btnTrue.classList.toggle('is-selected', val === true);
                btnFalse.classList.toggle('is-selected', val === false);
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
            const inp = h('input', {
              type: 'text',
              className: 'kv-app-input',
              placeholder: 'Nhập đáp án của bạn...',
              onInput: () => {
                responses.set(q.id, { text: inp.value });
                updateAnsweredCount();
              },
            });
            card.appendChild(h('div', { style: { marginTop: '10px' } }, inp));
          }

          list.appendChild(card);
        });

        host.appendChild(list);
        rebuildLenis();

        async function finishAttempt(autoSubmitted) {
          if (submitting) return;
          submitting = true;
          stopTimer();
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
          if (targetLid || targetSid) {
            const pAttempt = {
              lesson_id: targetLid,
              subject_id: targetSid,
              source: source === 'set' ? 'set' : 'pool',
              contribution_id: source === 'set' ? contributionId : null,
              revision_id: source === 'set' ? (resolvedRevisionId || revisionId) : null,
              score,
              time_limit_sec: timeLimitSec > 0 ? timeLimitSec : null,
              duration_sec: durationSec,
            };
            const pAnswers = gradedItems.map((item) => ({
              question_id: item.q.id,
              response: item.dbResponse,
              is_correct: item.is_correct,
              points: item.points,
            }));

            const { error: saveErr } = await sb.rpc('save_attempt', {
              p_attempt: pAttempt,
              p_answers: pAnswers,
            });
            if (saveErr) {
              console.error('[KV_QUIZ] Không lưu được lượt làm:', saveErr);
            } else {
              window.KnowVersePortal?.refreshAccountOverlay?.();
            }
          }

          renderResultScreen(gradedItems, score, fullCorrect, durationSec, autoSubmitted, resolvedLessonId);
        }
      }

      function renderResultScreen(gradedItems, score, fullCorrect, durationSec, autoSubmitted, resolvedLessonId) {
        topStrip.hidden = true;
        clearEl(host);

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
          ratingBar,
          h(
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
            const tfReview = h('div', { className: 'kv-q-tf-list' });
            q.options.slice(0, 4).forEach((optVal, subIdx) => {
              const stmtEl = h('div', { className: 'kv-q-tf-stmt' });
              renderOptionContent(optVal, stmtEl);
              const exp = Boolean(expVals[subIdx]);
              const usr = usrVals[subIdx];
              const subOk = usr === exp;
              tfReview.appendChild(
                h(
                  'div',
                  { className: 'kv-q-tf-row' },
                  h('span', { className: 'kv-q-opt-letter' }, `${String.fromCharCode(97 + subIdx)})`),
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
