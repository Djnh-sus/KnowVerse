// src/features/classroom/class-post-student-attempts.js — Tầng 2: Danh sách các lần làm bài của 1 học sinh cho bài giao lớp (bấm xem từng lần mở tầng 3 xem đáp án).
import { createFlexHeadRow, createGroupedMetaLines } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../ui/dom.js';
import { getActiveShellPageId, openShellPage, pushShellSubView } from '../../ui/shell/full-page.js';
import { openAttemptFullReviewView } from './teacher-attempt-review-view.js';

function formatDurationShort(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return 'Chưa ghi nhận';
  const m = Math.floor(n / 60);
  const s = n % 60;
  return m > 0 ? `${m}p ${s}s` : `${s}s`;
}

function buildAttemptRowCard(attempt, { studentName, postTitle }) {
  const scoreTxt = attempt.score != null ? `${Number(attempt.score)}/10` : 'Chưa chấm';
  const correctTxt = `${Number(attempt.correct_count || 0)}/${Number(attempt.question_count || 0)} câu đúng`;
  const tabCnt = Number(attempt.tab_switch_count || 0);
  const fastCnt = Number(attempt.fast_answer_count || 0);

  const badges = [
    h('span', { className: 'kv-chip' }, `Lần ${attempt.attempt_no || 1}`),
    h('span', { className: 'kv-review-pill is-ok' }, scoreTxt),
    tabCnt > 0 ? h('span', { className: 'kv-review-pill is-warn' }, `Rời màn hình: ${tabCnt}`) : null,
    fastCnt > 0 ? h('span', { className: 'kv-review-pill is-warn' }, `Làm nhanh: ${fastCnt}`) : null,
  ].filter(Boolean);

  const metaNode = createGroupedMetaLines([
    [correctTxt, `Thời gian: ${formatDurationShort(attempt.duration_sec)}`],
    [attempt.submitted_at ? `Nộp lúc ${formatDateTime(attempt.submitted_at)}` : ''],
  ]);

  const viewBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () =>
        openAttemptFullReviewView({
          attemptId: attempt.attempt_id,
          studentName,
          title: `${postTitle} (Lần ${attempt.attempt_no || 1})`,
        }),
    },
    'Xem đáp án'
  );

  return h(
    'div',
    { className: 'kv-app-card' },
    createFlexHeadRow({
      alignTop: true,
      multiAction: false,
      main: [h('div', { className: 'kv-pill-row', style: { marginBottom: '6px' } }, ...badges), metaNode],
      right: viewBtn,
    })
  );
}

function renderStudentAttemptsBody(host, { student, postTitle }) {
  clearEl(host);
  const studentName = student?.name || 'Học sinh';
  const attempts = Array.isArray(student?.attempts) ? student.attempts : [];

  const summaryCard = h(
    'div',
    { className: 'kv-shell-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, `${studentName} · ${postTitle || 'Bài giao lớp'}`),
    h(
      'div',
      { className: 'kv-stat-grid' },
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, String(attempts.length)),
        h('span', { className: 'kv-stat-lbl' }, 'Tổng số lần làm')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, student?.latest_score != null ? `${student.latest_score}/10` : '--'),
        h('span', { className: 'kv-stat-lbl' }, 'Điểm gần nhất')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, student?.best_score != null ? `${student.best_score}/10` : '--'),
        h('span', { className: 'kv-stat-lbl' }, 'Điểm cao nhất')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h(
          'span',
          { className: 'kv-stat-val' },
          `${Number(student?.total_tab_switches || 0)} / ${Number(student?.total_fast_answers || 0)}`
        ),
        h('span', { className: 'kv-stat-lbl' }, 'Rời màn hình / Làm nhanh')
      )
    )
  );

  host.appendChild(summaryCard);

  if (!attempts.length) {
    host.appendChild(renderStateBox('empty', 'Học sinh này chưa có lượt làm bài nào.', { inline: true }));
    return;
  }

  const listWrap = h('div', { className: 'kv-app-stack' });
  attempts.forEach((att) => listWrap.appendChild(buildAttemptRowCard(att, { studentName, postTitle })));
  host.appendChild(listWrap);
}

/**
 * Mở màn hình toàn màn liệt kê từng lần làm bài của 1 học sinh cho bài giao lớp.
 * @param {{ student: object, postTitle: string }} cfg
 */
export function openStudentAttemptsView({ student, postTitle = 'Bài giao lớp' } = {}) {
  const pageTitle = `Lịch sử làm bài · ${student?.name || 'Học sinh'}`;
  const renderFn = (ctx) => renderStudentAttemptsBody(ctx.host, { student, postTitle });

  if (getActiveShellPageId()) {
    pushShellSubView({
      title: pageTitle,
      backLabel: 'Quay về',
      loadLabel: 'Đang tải các lần làm bài...',
      render: renderFn,
    });
    return;
  }

  openShellPage({
    id: 'student-attempts',
    dockKey: 'manage',
    title: pageTitle,
    showTitle: true,
    loadLabel: 'Đang tải các lần làm bài...',
    render: renderFn,
  });
}
