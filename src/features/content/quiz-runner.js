// src/features/content/quiz-runner.js — Facade điều phối bộ chạy Quiz 3 dạng (mcq / tf / short).
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { buildContentRoutePath } from '../../app/content-router.js';
import { buildSubjectAccentVars, createShareActionButton } from './reader-view.js';
import { prepareRunQuestions, gradeSingleQuestion } from './quiz/quiz-engine.js';
import { loadQuizData } from './quiz/quiz-loader.js';
import {
  buildDraftScopeKey,
  clearQuizDraft,
  flushPendingSubmits,
  installOnlineFlush,
  loadQuizDraft,
  purgeExpiredQuizDrafts,
  restoreQuestionsFromDraft,
} from './quiz/quiz-autosave.js';
import { renderQuizSetupView } from './quiz/quiz-setup-view.js';
import { mountQuizAttemptView } from './quiz/quiz-attempt-view.js';
import { invalidateAfterAttemptSaved, submitQuizAttempt } from './quiz/quiz-submit.js';
import { renderQuizResultView } from './quiz/quiz-result-view.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

export { prepareRunQuestions, gradeSingleQuestion };

function buildQuizShareButton({ mode, contributionId, classPostMeta, meta }) {
  if (mode !== 'set' || !contributionId || !meta) return null;
  return classPostMeta?.postId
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
}

export function openQuizRunner(options = {}) {
  const {
    title = 'Luyện tập',
    subjectId = null,
    subjectName = '',
    lessonTitle = '',
    lessonId = null,
    lessons = [],
    source = 'set',
    mode = 'set',
    contributionId = null,
    revisionId = null,
    classPostMeta = null,
    preloadedQuestions = null,
    skipDedupe = false,
    deduped = false,
    skipSetup = false,
    initialSessionCfg = null,
    onRetryHub = null,
    onAttemptSaved = null,
    myStars = 0,
    onRated = null,
  } = options;

  const sb = window.KV_SB;
  if (!sb) return;

  const userId = getMe()?.id || 'anon';
  purgeExpiredQuizDrafts();
  installOnlineFlush({
    getSb: () => window.KV_SB,
    getUserId: () => getMe()?.id || null,
    onFlushed: (count) => {
      invalidateAfterAttemptSaved(null);
      showToast(`Đã đồng bộ ${count} kết quả bài làm lên máy chủ.`);
    },
  });
  flushPendingSubmits(sb, userId === 'anon' ? null : userId).then((count) => {
    if (count > 0) {
      invalidateAfterAttemptSaved(null);
      showToast(`Đã đồng bộ ${count} kết quả bài làm trước đó lên máy chủ.`);
    }
  });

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

      let lenisCtrl = null;
      let attemptCtrl = null;
      let setupCtrl = null;
      let resultCtrl = null;
      let latestContribMeta = null;
      let latestMyStars = Number(myStars) || 0;
      let lastAttemptCtx = null;

      const syncHeaderShareAction = () => {
        const shareBtn = latestContribMeta
          ? buildQuizShareButton({ mode, contributionId, classPostMeta, meta: latestContribMeta })
          : null;
        modal.setHeaderExtra(shareBtn || null);
      };

      const stopActiveViews = () => {
        setupCtrl?.destroy?.();
        setupCtrl = null;
        resultCtrl?.destroy?.();
        resultCtrl = null;
      };

      const stopActiveAttempt = () => {
        stopActiveViews();
        if (!attemptCtrl) return;
        attemptCtrl.destroy();
        attemptCtrl = null;
      };

      const rebuildLenis = () => {
        lenisCtrl?.destroy?.();
        scrollWrap.scrollTop = 0;
        lenisCtrl = attachScopedLenis(scrollWrap, host);
      };

      const resizeLenis = () => {
        requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
      };

      modal.onCleanup(() => {
        stopActiveAttempt();
        lenisCtrl?.destroy?.();
        lenisCtrl = null;
      });

      const makeScopeKey = (resolvedLid, resolvedSid) =>
        buildDraftScopeKey({
          mode,
          contributionId,
          classPostId: classPostMeta?.postId || null,
          subjectId: resolvedSid || subjectId,
          lessonId: resolvedLid || lessonId,
          variant: skipSetup ? 'direct' : '',
        });

      function startAttempt(
        rawQuestions,
        sessionCfg,
        resolvedLessonId,
        resolvedRevisionId,
        resolvedSubjectId,
        { resumedDraft = null, restoredQuestions = null } = {}
      ) {
        stopActiveAttempt();
        lastAttemptCtx = { rawQuestions, sessionCfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId };

        const timeLimitSec = typeof sessionCfg === 'number' ? sessionCfg : Number(sessionCfg?.timeLimitSec) || 0;
        const requestedCount = typeof sessionCfg === 'object' ? sessionCfg?.count : rawQuestions.length;
        const requestedQuotas = typeof sessionCfg === 'object' ? sessionCfg?.typeQuotas || null : null;
        const shuffleQuestions = typeof sessionCfg === 'object' ? sessionCfg?.shuffleQuestions !== false : true;
        const shuffleOptions = typeof sessionCfg === 'object' ? sessionCfg?.shuffleOptions !== false : shuffleQuestions;
        const alreadyDeduped = Boolean(
          (skipDedupe || deduped) && Array.isArray(preloadedQuestions) && preloadedQuestions.length > 0
        );
        const shouldDedupe = !alreadyDeduped && (mode === 'system_bank' || mode === 'pool' || mode === 'wrong');

        const questions =
          Array.isArray(restoredQuestions) && restoredQuestions.length
            ? restoredQuestions
            : prepareRunQuestions(rawQuestions, {
                count: requestedCount,
                typeQuotas: requestedQuotas,
                shuffleQuestions,
                shuffleOptions,
                dedupe: shouldDedupe,
                preferNewest: mode === 'wrong',
              });

        const scopeKey = makeScopeKey(resolvedLessonId, resolvedSubjectId);

        attemptCtrl = mountQuizAttemptView({
          host,
          topStrip,
          modal,
          onRestoreHeader: syncHeaderShareAction,
          title,
          source,
          questions,
          timeLimitSec,
          userId,
          scopeKey,
          sessionCfg,
          resolvedIds: { resolvedLessonId, resolvedRevisionId, resolvedSubjectId },
          resumedDraft,
          onSubmit: async ({ questions: runQs, responses, durationSec, timeLimitSec: effLimit, antiCheatSummary, autoSubmitted }) => {
            attemptCtrl = null;
            const submitRes = await submitQuizAttempt({
              sb,
              userId,
              scopeKey,
              title,
              questions: runQs,
              responses,
              source,
              contributionId,
              revisionId: resolvedRevisionId || revisionId,
              resolvedLessonId,
              resolvedSubjectId,
              classPostId: classPostMeta?.postId || null,
              timeLimitSec: effLimit,
              durationSec,
              antiCheatSummary,
              onAttemptSaved,
            });

            stopActiveViews();
            resultCtrl = renderQuizResultView({
              sb,
              host,
              topStrip,
              modal,
              mode,
              contributionId,
              classPostMeta,
              latestContribMeta,
              latestMyStars,
              onRated: (starVal) => {
                latestMyStars = starVal;
                onRated?.(starVal);
              },
              gradedItems: submitRes.gradedItems,
              summary: submitRes.summary,
              durationSec: submitRes.durationSec,
              autoSubmitted,
              saveErr: submitRes.saveErr,
              pendingSubmitId: submitRes.pendingSubmitId,
              priorClassPostAttempts: Number(sessionCfg?.priorClassPostAttempts || 0),
              onAttemptSaved,
              onRetryHub,
              onRetrySame: () => {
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
              onRetryWrong: (wrongQs) => {
                openQuizRunner({
                  title: `Ôn câu vừa sai · ${title}`,
                  subjectId: resolvedSubjectId,
                  subjectName,
                  lessonTitle,
                  lessonId: resolvedLessonId,
                  source: source === 'system_bank' ? 'system_bank' : 'pool',
                  mode: 'wrong',
                  preloadedQuestions: wrongQs,
                  skipDedupe: true,
                  skipSetup: true,
                  initialSessionCfg: {
                    timeLimitSec: 0,
                    count: wrongQs.length,
                    shuffleQuestions: true,
                    shuffleOptions: true,
                  },
                  onAttemptSaved,
                });
              },
              onAfterFilterRender: resizeLenis,
            });
            rebuildLenis();
          },
        });
        rebuildLenis();
      }

      async function loadQuestions(targetLessonId) {
        stopActiveAttempt();
        clearEl(host);
        topStrip.hidden = true;
        host.appendChild(renderStateBox('loading', 'Đang tải câu hỏi...'));

        try {
          const loaded = await loadQuizData(sb, {
            mode,
            contributionId,
            revisionId,
            subjectId,
            lessonId,
            targetLessonId,
            lessons,
            classPostMeta,
            preloadedQuestions,
            userId: userId === 'anon' ? null : userId,
          });

          if (loaded.contribMeta) {
            latestContribMeta = loaded.contribMeta;
            syncHeaderShareAction();
          }

          const { rawQuestions, resolvedLessonId, resolvedRevisionId, resolvedSubjectId, authorPresets } = loaded;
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

          if (skipSetup && Array.isArray(preloadedQuestions) && preloadedQuestions.length > 0) {
            const directCfg = {
              timeLimitSec: Number(initialSessionCfg?.timeLimitSec) || 0,
              count: initialSessionCfg?.count ?? rawQuestions.length,
              typeQuotas: initialSessionCfg?.typeQuotas || null,
              shuffleQuestions: initialSessionCfg?.shuffleQuestions !== false,
              shuffleOptions: initialSessionCfg?.shuffleOptions !== false,
              priorClassPostAttempts: authorPresets.priorClassPostAttempts,
            };
            await swapLoadingToContent(host, () => {
              startAttempt(rawQuestions, directCfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId);
            });
            return;
          }

          const scopeKey = makeScopeKey(resolvedLessonId, resolvedSubjectId);
          let existingDraft = loadQuizDraft(userId, scopeKey);
          let restoredQuestions = existingDraft ? restoreQuestionsFromDraft(existingDraft, rawQuestions) : null;
          if (existingDraft && (!restoredQuestions || !restoredQuestions.length)) {
            clearQuizDraft(userId, scopeKey);
            existingDraft = null;
          }

          await swapLoadingToContent(host, () => {
            stopActiveViews();
            setupCtrl = renderQuizSetupView({
              host,
              topStrip,
              title,
              rawQuestions,
              authorPresets,
              classPostMeta,
              existingDraft,
              onResumeDraft: (draft) => {
                const draftCfg = {
                  ...(draft.sessionCfg || {}),
                  timeLimitSec: Number(draft.timeLimitSec) || 0,
                  priorClassPostAttempts: authorPresets.priorClassPostAttempts,
                };
                startAttempt(rawQuestions, draftCfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId, {
                  resumedDraft: draft,
                  restoredQuestions,
                });
              },
              onDiscardDraft: () => {
                clearQuizDraft(userId, scopeKey);
              },
              onStart: (cfg) => {
                clearQuizDraft(userId, scopeKey);
                startAttempt(rawQuestions, cfg, resolvedLessonId, resolvedRevisionId, resolvedSubjectId);
              },
            });
            rebuildLenis();
          });
        } catch (err) {
          clearEl(host);
          host.appendChild(renderStateBox('error', translateError(err)));
        }
      }

      loadQuestions(lessonId);
    },
  });
}
