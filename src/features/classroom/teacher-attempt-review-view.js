// src/features/classroom/teacher-attempt-review-view.js — Màn toàn màn hình xem toàn bộ câu hỏi, đáp án học sinh chọn và đáp án chuẩn của 1 lần làm bài.
import { translateError } from '../../app/errors.js';
import { buildQuestionReviewCard } from '../content/quiz/quiz-review-card.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { getActiveShellPageId, openShellPage, pushShellSubView } from '../../ui/shell/full-page.js';

function formatDuration(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return 'Chưa ghi nhận';
  const m = Math.floor(n / 60);
  const s = n % 60;
  return m > 0 ? `${m} phút ${s} giây` : `${s} giây`;
}

function buildAttemptSummaryCard(attempt) {
  const scoreTxt = attempt?.score != null ? `${Number(attempt.score)}/10` : 'Chưa chấm';
  const correctTxt = `${Number(attempt?.correct_count || 0)}/${Number(attempt?.question_count || 0)}`;
  const tabCount = Number(attempt?.tab_switch_count || 0);
  const fastCount = Number(attempt?.fast_answer_count || 0);

  return h(
    'div',
    { className: 'kv-stat-grid' },
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, scoreTxt),
      h('span', { className: 'kv-stat-lbl' }, 'Điểm số')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, correctTxt),
      h('span', { className: 'kv-stat-lbl' }, 'Số câu đúng')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, formatDuration(attempt?.duration_sec)),
      h('span', { className: 'kv-stat-lbl' }, 'Thời gian làm')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, `${tabCount} / ${fastCount}`),
      h('span', { className: 'kv-stat-lbl' }, 'Rời màn hình / Làm nhanh')
    )
  );
}

function buildObservationLogCard(attempt) {
  const tabCount = Number(attempt?.tab_switch_count || 0);
  const tabEvents = Array.isArray(attempt?.tab_switch_events) ? attempt.tab_switch_events : [];
  const fastCount = Number(attempt?.fast_answer_count || 0);
  const fastEvents = Array.isArray(attempt?.fast_answer_events) ? attempt.fast_answer_events : [];
  if (tabCount <= 0 && !tabEvents.length && fastCount <= 0 && !fastEvents.length) return null;

  const list = h('div', { className: 'kv-app-stack', style: { gap: '6px' } });
  tabEvents.slice(0, 15).forEach((ev, idx) => {
    const timeTxt = ev?.at ? formatDateTime(ev.at) : `Lần ${idx + 1}`;
    const qLabel = Number.isInteger(Number(ev?.question_index)) ? `Câu ${Number(ev.question_index) + 1}` : 'Trong lúc làm bài';
    const awaySec = Number(ev?.away_sec || 0);
    const awayTxt = awaySec > 0 ? ` · Rời khoảng ${awaySec} giây` : '';
    const reasonTxt = ev?.reason === 'blur' ? 'Mất tiêu điểm cửa sổ' : 'Chuyển tab hoặc thu nhỏ';
    list.appendChild(
      h(
        'div',
        { className: 'kv-compact-row' },
        h('span', { className: 'kv-compact-title' }, `${reasonTxt} (${qLabel})`),
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `${timeTxt}${awayTxt}`)
      )
    );
  });

  fastEvents.slice(0, 15).forEach((ev) => {
    const qLabel = Number.isInteger(Number(ev?.question_index)) ? `Câu ${Number(ev.question_index) + 1}` : 'Câu hỏi';
    const secVal = (Math.max(0, Number(ev?.elapsed_ms) || 0) / 1000).toFixed(1);
    const timeTxt = ev?.at ? formatDateTime(ev.at) : '';
    list.appendChild(
      h(
        'div',
        { className: 'kv-compact-row' },
        h('span', { className: 'kv-compact-title' }, `Trả lời nhanh dưới ngưỡng (${qLabel})`),
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `${secVal} giây${timeTxt ? ` · ${timeTxt}` : ''}`)
      )
    );
  });

  const badges = [];
  if (tabCount > 0) badges.push(h('span', { className: 'kv-review-pill is-warn' }, `${tabCount} lần rời màn hình`));
  if (fastCount > 0) badges.push(h('span', { className: 'kv-review-pill is-warn' }, `${fastCount} câu trả lời nhanh`));

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Ghi nhận và cảnh báo'),
      h('div', { className: 'kv-pill-row' }, ...badges)
    ),
    h(
      'p',
      { className: 'kv-app-meta', style: { margin: 0 } },
      'Dữ liệu mang tính tham khảo. Lượt rời màn hình có thể phát sinh từ thông báo của thiết bị.'
    ),
    list.childNodes.length ? list : null
  );
}

async function renderAttemptReviewContent(host, sb, attemptId) {
  clearEl(host);
  host.appendChild(renderStateBox('loading', 'Đang tải chi tiết bài làm...'));

  try {
    const { data, error } = await sb.rpc('get_attempt_full_review', { p_attempt: attemptId });
    if (error) throw error;

    const attempt = data?.attempt || {};
    const questions = Array.isArray(data?.questions) ? data.questions : [];
    const wrongOnlyList = questions.filter((q) => !q.is_correct);
    let filterMode = 'all';

    const filterRow = h('div', { className: 'kv-subtabs' });
    const listHost = h('div', { className: 'kv-app-stack' });

    const drawQuestions = () => {
      clearEl(filterRow);
      [
        { key: 'all', label: `Tất cả câu (${questions.length})` },
        { key: 'wrong', label: `Câu chưa trọn điểm (${wrongOnlyList.length})` },
      ].forEach((tab) => {
        filterRow.appendChild(
          h(
            'button',
            {
              type: 'button',
              className: `kv-subtab${filterMode === tab.key ? ' is-active' : ''}`,
              onClick: () => {
                filterMode = tab.key;
                drawQuestions();
              },
            },
            tab.label
          )
        );
      });

      clearEl(listHost);
      const shown = filterMode === 'wrong' ? wrongOnlyList : questions;
      if (!shown.length) {
        listHost.appendChild(
          renderStateBox(
            'empty',
            filterMode === 'wrong' ? 'Học sinh đạt trọn điểm tất cả câu hỏi.' : 'Bài làm này chưa có dữ liệu câu hỏi.',
            null,
            { inline: true }
          )
        );
        return;
      }
      shown.forEach((q, idx) =>
        listHost.appendChild(
          buildQuestionReviewCard({
            q,
            numberLabel: q.position ?? idx + 1,
            isCorrect: Boolean(q.is_correct),
            points: typeof q.points === 'number' ? q.points : undefined,
            response: q.response || null,
            variant: 'teacher',
            sb,
          })
        )
      );
    };

    const metaLine = h(
      'p',
      { className: 'kv-app-meta', style: { margin: 0 } },
      `${attempt.student_name || 'Học sinh'} · Nộp lúc ${formatDateTime(attempt.submitted_at)}`
    );

    await swapLoadingToContent(host, () => {
      const obsCard = buildObservationLogCard(attempt);
      host.append(
        ...[
          h(
            'div',
            { className: 'kv-shell-card kv-app-stack' },
            h('h3', { className: 'kv-app-card-title' }, attempt.title || 'Chi tiết bài làm'),
            metaLine,
            buildAttemptSummaryCard(attempt)
          ),
          obsCard,
          filterRow,
          listHost,
        ].filter(Boolean)
      );
      drawQuestions();
    });
  } catch (err) {
    clearEl(host);
    host.appendChild(renderStateBox('error', translateError(err, 'Không tải được chi tiết bài làm.')));
  }
}

/**
 * Mở màn hình toàn màn xem toàn bộ câu hỏi, đáp án học sinh chọn và đáp án đúng.
 * @param {{ attemptId: string, studentName?: string, title?: string }} opts
 */
export function openAttemptFullReviewView({ attemptId, studentName = '', title = '' } = {}) {
  const sb = window.KV_SB;
  if (!sb || !attemptId) return;

  const pageTitle = studentName ? `Bài làm của ${studentName}` : title || 'Chi tiết bài làm';
  const renderFn = (ctx) => renderAttemptReviewContent(ctx.host, sb, attemptId);

  if (getActiveShellPageId()) {
    pushShellSubView({
      title: pageTitle,
      backLabel: 'Quay về',
      loadLabel: 'Đang tải bài làm...',
      render: renderFn,
    });
    return;
  }

  openShellPage({
    id: 'attempt-review',
    dockKey: 'manage',
    title: pageTitle,
    showTitle: true,
    loadLabel: 'Đang tải bài làm...',
    render: renderFn,
  });
}
