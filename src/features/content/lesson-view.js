// src/features/content/lesson-view.js — Trang bài học (danh sách các bản đóng góp đã duyệt theo điểm sao Bayes) & điều phối mở bài/quiz.
import { getScope } from '../../app/scope.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { probeSchema05b, isMissingSchemaError, setCapability } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import {
  buildSubjectAccentVars,
  openContributionReader,
  openClassPostReader,
  openClassPostById,
  openPublicProfileCard,
  openContributionById,
  openContributionByCode,
  openContributionByCodeDialog,
} from './reader-view.js';
import { openQuizRunner } from './quiz-runner.js';
import { h, clearEl, formatDate, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

async function fetchUnassignedSubjectCards(sb, subjectId, kind, scope, has05b) {
  const pScope = has05b ? scope.type || 'public' : null;
  const pScopeId = has05b && scope.type !== 'public' ? scope.id || null : null;
  const res = await sb.rpc('list_subject_contribution_cards', {
    p_subject: subjectId,
    p_kind: kind,
    p_scope: pScope,
    p_scope_id: pScopeId,
    p_unassigned_only: true,
  });
  if (!res.error) return Array.isArray(res.data) ? res.data : [];
  if (isMissingSchemaError(res.error)) return [];
  throw res.error;
}

async function fetchCardsForKind(sb, target, kind, scope, has05b) {
  const lessonId = typeof target === 'object' ? target?.lessonId || null : target;
  const subjectId = typeof target === 'object' ? target?.subjectId || null : null;

  if (!lessonId && subjectId) {
    return fetchUnassignedSubjectCards(sb, subjectId, kind, scope, has05b);
  }

  if (has05b) {
    const pScope = scope.type || 'public';
    const pScopeId = scope.type === 'public' ? null : scope.id || null;
    const res = await sb.rpc('list_contribution_cards', {
      p_lesson: lessonId,
      p_kind: kind,
      p_scope: pScope,
      p_scope_id: pScopeId,
    });
    if (!res.error && Array.isArray(res.data)) {
      return res.data;
    }
    if (res.error && isMissingSchemaError(res.error)) {
      if (kind === 'summary' || kind === 'artifact') {
        setCapability('enum05a', false);
        return [];
      }
    } else if (res.error) {
      throw res.error;
    }
  }

  if (kind === 'summary' || kind === 'artifact') {
    const res = await sb.rpc('list_contribution_cards', { p_lesson: lessonId, p_kind: kind });
    if (res.error) {
      if (isMissingSchemaError(res.error)) {
        setCapability('enum05a', false);
        return [];
      }
      throw res.error;
    }
    return Array.isArray(res.data) ? res.data : [];
  }

  const res = await sb.rpc('list_contribution_cards', { p_lesson: lessonId, p_kind: kind });
  if (res.error) throw res.error;
  return Array.isArray(res.data) ? res.data : [];
}

function scopeLabel(rawScope) {
  if (rawScope === 'school') return 'Trường';
  if (rawScope === 'class') return 'Lớp';
  return 'Cộng đồng';
}

export function openLessonContributionsModal(ref) {
  const sb = window.KV_SB;
  if (!sb || (!ref?.lessonId && !ref?.subjectId)) return;

  const {
    lessonId = null,
    lessonTitle = 'Chung của môn',
    subjectId = null,
    subjectName = '',
    gradeId = 12,
    sectionKey = 'ly-thuyet',
  } = ref;
  const queryTarget = { lessonId: lessonId || null, subjectId: subjectId || null };

  const sectionLabel =
    sectionKey === 'tu-luyen'
      ? 'Tự luyện & Bộ đề'
      : sectionKey === 'tai-len'
        ? 'Tóm tắt & HTML tương tác'
        : 'Lý thuyết';

  openOverlay({
    title: lessonTitle,
    subtitle: `${subjectName} · ${sectionLabel}`,
    size: 'detail',
    accentVars: buildSubjectAccentVars(subjectName),
    renderBody(body, modal) {
      const toolbar = h('div', { className: 'kv-lesson-toolbar' });
      const leftTools = h('div', { className: 'kv-pill-row' });

      if (sectionKey === 'tu-luyen') {
        leftTools.append(
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () =>
                openQuizRunner({
                  title: `Ngân hàng câu hỏi · ${lessonTitle}`,
                  subjectId,
                  subjectName,
                  lessonTitle,
                  lessonId: lessonId || null,
                  source: 'pool',
                  mode: 'pool',
                }),
            },
            lessonId ? 'Ngân hàng bài này' : 'Ngân hàng môn này'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () =>
                openQuizRunner({
                  title: `Ôn câu sai · ${lessonTitle}`,
                  subjectId,
                  subjectName,
                  lessonTitle,
                  lessonId: lessonId || null,
                  source: 'pool',
                  mode: 'wrong',
                }),
            },
            'Ôn câu sai'
          )
        );
      }

      const createBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => {
            if (window.KV_EDITOR?.openCreate) {
              window.KV_EDITOR.openCreate({
                subjectId,
                subjectName,
                gradeId,
                lessonId: lessonId || null,
                lessonTitle: lessonId ? lessonTitle : '',
                defaultKind: sectionKey === 'tu-luyen' ? 'quiz' : sectionKey === 'tai-len' ? 'summary' : 'knowledge',
                lockSubject: true,
                lockKind: true,
                allowArtifactToggle: sectionKey === 'tai-len',
                onSubmitted: () => loadList(),
              });
            } else {
              showToast('Trình soạn bài hiện chưa sẵn sàng.');
            }
          },
        },
        '+ Đăng bài'
      );

      toolbar.append(leftTools, createBtn);

      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const listHost = h('div', { className: 'kv-manage-detail-host' });

      scrollWrap.appendChild(listHost);
      stage.appendChild(scrollWrap);
      body.append(toolbar, stage);

      let lenisCtrl = null;
      modal.onCleanup(() => lenisCtrl?.destroy?.());

      async function loadList() {
        lenisCtrl?.destroy?.();
        clearEl(listHost);
        listHost.appendChild(renderStateBox('loading', 'Đang tải các bản đóng góp...'));

        try {
          const scope = getScope();
          const has05b = await probeSchema05b(sb);

          let cards = [];
          if (sectionKey === 'ly-thuyet') {
            const rows = await fetchCardsForKind(sb, queryTarget, 'knowledge', scope, has05b);
            cards = rows.map((r) => ({ ...r, kind: 'knowledge' }));
          } else if (sectionKey === 'tu-luyen') {
            const rows = await fetchCardsForKind(sb, queryTarget, 'quiz', scope, has05b);
            cards = rows.map((r) => ({ ...r, kind: 'quiz' }));
          } else {
            const [sumRows, artRows] = await Promise.all([
              fetchCardsForKind(sb, queryTarget, 'summary', scope, has05b),
              fetchCardsForKind(sb, queryTarget, 'artifact', scope, has05b),
            ]);
            cards = [
              ...sumRows.map((r) => ({ ...r, kind: 'summary' })),
              ...artRows.map((r) => ({ ...r, kind: 'artifact' })),
            ].sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
          }

          const cardNodes = cards.map((card, idx) => {
            const avg = card.rating_avg != null ? Number(card.rating_avg).toFixed(1) : '—';
            const rCount = Number(card.rating_count || 0);
            const vCount = Number(card.view_count || 0);
            const kindBadge =
              card.kind === 'quiz'
                ? 'Bộ đề'
                : card.kind === 'artifact'
                  ? 'HTML tương tác'
                  : card.kind === 'summary'
                    ? 'Tóm tắt'
                    : 'Kiến thức';

            const authorNode = card.author_id
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-author-inline',
                    onClick: (e) => {
                      e.stopPropagation();
                      openPublicProfileCard(card.author_id, card.author_name || 'Ẩn danh');
                    },
                  },
                  card.author_name || 'Ẩn danh'
                )
              : h('span', null, 'Ẩn danh');

            const openCard = () => {
              if (card.kind === 'quiz') {
                openQuizRunner({
                  title: card.title,
                  subjectId,
                  subjectName,
                  lessonTitle,
                  lessonId: lessonId || null,
                  source: 'set',
                  mode: 'set',
                  contributionId: card.contribution_id,
                  revisionId: card.revision_id,
                  myStars: Number(card.my_stars || 0),
                  onRated: () => loadList(),
                });
              } else {
                openContributionReader(card, {
                  subjectId,
                  subjectName,
                  lessonTitle,
                  kind: card.kind,
                  onRated: () => loadList(),
                  onModerated: () => loadList(),
                });
              }
            };

            return h(
              'div',
              {
                className: 'kv-contrib-card is-multi-action',
                role: 'button',
                tabindex: '0',
                onClick: openCard,
                onKeydown: (e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openCard();
                  }
                },
              },
              h(
                'div',
                { className: 'kv-contrib-left' },
                h('span', { className: 'kv-contrib-rank' }, String(idx + 1)),
                h(
                  'div',
                  { className: 'kv-contrib-info' },
                  h('h3', { className: 'kv-contrib-title' }, card.title),
                  h(
                    'div',
                    { className: 'kv-contrib-sub' },
                    authorNode,
                    card.published_at ? h('span', null, `· ${formatDate(card.published_at)}`) : null,
                    card.scope ? h('span', { className: 'kv-chip' }, scopeLabel(card.scope)) : null
                  )
                )
              ),
              h(
                'div',
                { className: 'kv-contrib-right' },
                h('span', { className: 'kv-chip' }, kindBadge),
                h('span', { className: 'kv-contrib-stat' }, `★ ${avg} (${rCount}) · ${vCount} xem`),
                h('span', { className: 'kv-row-btn' }, card.kind === 'quiz' ? 'Làm đề' : 'Đọc')
              )
            );
          });

          await swapLoadingToContent(listHost, () => {
            if (!cards.length) {
              listHost.appendChild(
                renderStateBox('empty', 'Chưa có bài đóng góp nào trong phạm vi này.', {
                  label: '+ Đăng bài ngay',
                  onClick: () => createBtn.click(),
                })
              );
              return;
            }
            cardNodes.forEach((row) => listHost.appendChild(row));
            lenisCtrl = attachScopedLenis(scrollWrap, listHost);
          });
        } catch (err) {
          clearEl(listHost);
          listHost.appendChild(renderStateBox('error', translateError(err)));
        }
      }

      loadList();
    },
  });
}

export function handleSectionItemSelect({ subject, section, source, item }) {
  const ref = item?.ref;
  if (!ref) {
    showToast(`${subject} · ${item?.title || ''}`);
    return;
  }

  if (ref.type === 'class_post' && ref.post) {
    openClassPostReader(ref.post, subject);
    return;
  }

  if (ref.type === 'contribution' && ref.card) {
    const kind = ref.kind || ref.card.kind || 'knowledge';
    if (kind === 'quiz') {
      openQuizRunner({
        title: ref.card.title || item?.title || 'Bộ đề',
        subjectId: ref.subjectId || ref.card.subject_id || null,
        subjectName: subject,
        lessonId: ref.lessonId || ref.card.lesson_id || null,
        lessonTitle: ref.lessonTitle || '',
        source: 'set',
        mode: 'set',
        contributionId: ref.contributionId || ref.card.contribution_id,
        revisionId: ref.revisionId || ref.card.revision_id,
        myStars: Number(ref.card.my_stars || item?.myStars || 0),
      });
      return;
    }
    openContributionReader(ref.card, {
      subjectId: ref.subjectId || ref.card.subject_id || null,
      subjectName: subject,
      lessonTitle: ref.lessonTitle || '',
      kind,
      onModerated: () => {
        invalidateDataCache();
        loadForCurrentState({ force: true });
      },
    });
    return;
  }

  if (ref.type === 'subject_pool') {
    openQuizRunner({
      title: `Ngân hàng câu hỏi · Môn ${subject}`,
      subjectId: ref.subjectId || null,
      subjectName: subject,
      lessons: ref.lessons || [],
      source: 'pool',
      mode: 'pool',
    });
    return;
  }

  if (ref.type === 'wrong_review') {
    openQuizRunner({
      title: `Ôn câu sai · Môn ${subject}`,
      subjectId: ref.subjectId || null,
      subjectName: subject,
      lessons: ref.lessons || [],
      source: 'pool',
      mode: 'wrong',
    });
    return;
  }

  if (ref.type === 'lesson' || ref.type === 'subject_unassigned') {
    openLessonContributionsModal(ref);
  }
}

export function handleSectionUploadClick({ subject, section, source }) {
  const subRec = window.KV_ADAPTER?.getSubjectRecord?.(subject);
  if (source === 'teacher') {
    if (window.KV_CLASSROOM?.openCreateClassPost) {
      window.KV_CLASSROOM.openCreateClassPost({
        subjectName: subject,
        subjectId: subRec?.id || null,
        subjectGradeId: subRec?.gradeId || null,
        lockSubject: true,
        sectionKey: section,
      });
    } else {
      showToast('Chức năng giao bài lớp hiện chưa sẵn sàng.');
    }
    return;
  }

  if (window.KV_EDITOR?.openCreate) {
    window.KV_EDITOR.openCreate({
      subjectId: subRec?.id || null,
      subjectName: subject,
      gradeId: subRec?.gradeId || 12,
      defaultKind: section === 'tu-luyen' ? 'quiz' : section === 'tai-len' ? 'summary' : 'knowledge',
      lockSubject: true,
      lockKind: true,
      allowArtifactToggle: section === 'tai-len',
      onSubmitted: () => {
        invalidateDataCache();
        loadForCurrentState({ force: true });
      },
    });
    return;
  }

  showToast('Trình soạn bài hiện chưa sẵn sàng.');
}

export function initContentFeature() {
  window.KV_CONTENT = {
    handleItemSelect: handleSectionItemSelect,
    handleUploadClick: handleSectionUploadClick,
    openLesson: openLessonContributionsModal,
    openReader: openContributionReader,
    openClassPostById,
    openQuiz: (opts) => openQuizRunner(opts),
    openQuizSet: (opts) => openQuizRunner({ source: 'set', mode: 'set', ...opts }),
    openPublicProfile: openPublicProfileCard,
    openById: openContributionById,
    openByCode: openContributionByCode,
    openByCodeDialog: openContributionByCodeDialog,
  };
}
