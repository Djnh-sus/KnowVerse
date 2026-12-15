// src/features/editor/my-post-attempts-tab.js — Tab "Lượt làm bài" (bộ đề) hoặc "Lượt xem" (bài đọc/HTML) trong màn quản lý bài cá nhân.
import { translateError } from '../../app/errors.js';
import { openAttemptFullReviewView } from '../classroom/teacher-attempt-review-view.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';

function formatDurationShort(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return '-';
  const m = Math.floor(n / 60);
  const s = n % 60;
  return m > 0 ? `${m}p ${s}s` : `${s}s`;
}

function formatDayVi(dayStr) {
  if (!dayStr) return '-';
  const m = String(dayStr).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return formatDateTime(dayStr);
}

function buildStatGrid(cards) {
  return h(
    'div',
    { className: 'kv-stat-grid' },
    cards.map((c) =>
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, c.val),
        h('span', { className: 'kv-stat-lbl' }, c.lbl)
      )
    )
  );
}

function buildQuizSummaryGrid(summary) {
  const cards = [
    { val: String(summary?.attempt_count ?? 0), lbl: 'Lượt làm bài' },
    { val: summary?.avg_score != null ? `${summary.avg_score}/10` : '-', lbl: 'Điểm trung bình' },
    { val: String(summary?.view_count ?? 0), lbl: 'Lượt xem' },
  ];
  if (Number(summary?.tab_switches_total || 0) > 0) {
    cards.push({ val: String(summary.tab_switches_total), lbl: 'Rời tab' });
  }
  return buildStatGrid(cards);
}

function buildViewsSummaryGrid(summary, uniqueCount) {
  return buildStatGrid([
    { val: String(summary?.view_count ?? 0), lbl: 'Lượt xem' },
    { val: String(summary?.unique_viewers ?? uniqueCount), lbl: 'Người đã xem' },
  ]);
}

function buildViewersTable(views) {
  if (!views.length) {
    return renderStateBox('empty', 'Chưa có lượt xem nào.', { inline: true });
  }

  const tbody = h(
    'tbody',
    null,
    views.map((v) =>
      h(
        'tr',
        null,
        h('td', null, v.user_name || 'Người dùng'),
        h('td', null, `${Number(v.view_days || 1)} ngày`),
        h('td', null, formatDayVi(v.last_viewed_day))
      )
    )
  );

  return h(
    'div',
    { className: 'kv-table-wrap' },
    h(
      'table',
      { className: 'kv-table' },
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          h('th', null, 'Người xem'),
          h('th', null, 'Số ngày xem'),
          h('th', null, 'Xem gần nhất')
        )
      ),
      tbody
    )
  );
}

function buildAttemptsTable(attempts, itemTitle) {
  if (!attempts.length) {
    return renderStateBox('empty', 'Chưa có ai nộp bài.', { inline: true });
  }

  const tbody = h(
    'tbody',
    null,
    attempts.map((a) => {
      const scoreTxt = a.score != null ? `${a.score}/10` : '-';
      const ratioTxt = `${Number(a.correct_count || 0)}/${Number(a.question_count || 0)}`;
      const tabCnt = Number(a.tab_switch_count || 0);
      return h(
        'tr',
        null,
        h('td', null, a.user_name || 'Người dùng'),
        h('td', null, `${scoreTxt} (${ratioTxt})`),
        h('td', null, formatDurationShort(a.duration_sec)),
        h(
          'td',
          null,
          tabCnt > 0
            ? h('span', { className: 'kv-review-pill is-warn' }, `${tabCnt} lần`)
            : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '0')
        ),
        h('td', null, formatDateTime(a.submitted_at)),
        h(
          'td',
          null,
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () =>
                openAttemptFullReviewView({
                  attemptId: a.attempt_id,
                  studentName: a.user_name || 'Người dùng',
                  title: itemTitle,
                }),
            },
            'Xem bài'
          )
        )
      );
    })
  );

  return h(
    'div',
    { className: 'kv-table-wrap' },
    h(
      'table',
      { className: 'kv-table' },
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          h('th', null, 'Người làm'),
          h('th', null, 'Kết quả'),
          h('th', null, 'Thời gian'),
          h('th', null, 'Rời tab'),
          h('th', null, 'Nộp lúc'),
          h('th', null, '')
        )
      ),
      tbody
    )
  );
}

/**
 * Dựng tab "Lượt làm bài" (với bộ đề) hoặc "Lượt xem" (với bài đọc / tóm tắt / HTML) cho tác giả.
 * @param {{ item: object, loadInsights: () => Promise<object>, bodyHost: HTMLElement, ws: object }} ctx
 */
export async function renderMyPostAttemptsTab({ item, loadInsights, bodyHost, setSubCleanup }) {
  let cancelled = false;
  setSubCleanup?.(() => {
    cancelled = true;
  });

  const isQuiz = item.kind === 'quiz';
  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', isQuiz ? 'Đang tải lượt làm bài...' : 'Đang tải lượt xem...'));

  try {
    const data = await loadInsights();
    if (cancelled) return;
    const summary = data?.summary || {};
    const attempts = Array.isArray(data?.attempts) ? data.attempts : [];
    const views = Array.isArray(data?.views) ? data.views : [];

    await swapLoadingToContent(bodyHost, () => {
      if (cancelled) return;
      if (!isQuiz) {
        bodyHost.append(
          buildViewsSummaryGrid(summary, views.length),
          h(
            'div',
            { className: 'kv-app-card kv-app-stack' },
            h('h3', { className: 'kv-app-card-title' }, 'Người đã xem'),
            buildViewersTable(views)
          )
        );
        return;
      }

      bodyHost.append(
        buildQuizSummaryGrid(summary),
        h(
          'div',
          { className: 'kv-app-card kv-app-stack' },
          h('h3', { className: 'kv-app-card-title' }, 'Danh sách làm bài'),
          buildAttemptsTable(attempts, item.title)
        )
      );
    });
  } catch (err) {
    if (cancelled) return;
    clearEl(bodyHost);
    bodyHost.appendChild(
      renderStateBox('error', translateError(err, isQuiz ? 'Không tải được lượt làm bài.' : 'Không tải được lượt xem.'))
    );
  }
}
