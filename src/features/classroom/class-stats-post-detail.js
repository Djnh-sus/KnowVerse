// src/features/classroom/class-stats-post-detail.js — Thống kê chi tiết riêng cho 1 bài giao cụ thể của Giáo viên.
import { translateError } from '../../app/errors.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openAttemptFullReviewView } from './teacher-attempt-review-view.js';
import { exportAssignmentStatsCsv } from './class-stats-export.js';

const STATUS_BADGE = {
  submitted: { label: 'Đã nộp', cls: 'is-ok' },
  late: { label: 'Nộp trễ', cls: 'is-warn' },
  missing: { label: 'Chưa làm', cls: 'is-bad' },
};

function formatShortDuration(sec) {
  const n = Math.max(0, Math.round(Number(sec) || 0));
  if (!n) return '-';
  const m = Math.floor(n / 60);
  const s = n % 60;
  return m > 0 ? `${m}p ${s}s` : `${s}s`;
}

function buildDetailKpiGrid(summary, isQuiz) {
  const items = [
    { val: `${Number(summary?.submitted_count || 0) + Number(summary?.late_count || 0)}/${Number(summary?.total_students || 0)}`, lbl: 'Đã làm' },
    { val: String(summary?.missing_count ?? 0), lbl: 'Chưa làm' },
  ];
  if (isQuiz) {
    items.push(
      { val: summary?.avg_score != null ? `${summary.avg_score}/10` : '-', lbl: 'Điểm trung bình' },
      { val: String(summary?.tab_flag_students ?? 0), lbl: 'Học sinh rời tab' }
    );
  } else {
    items.push({ val: String(summary?.late_count ?? 0), lbl: 'Nộp trễ' });
  }

  return h(
    'div',
    { className: 'kv-stat-grid' },
    items.map((it) =>
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, it.val),
        h('span', { className: 'kv-stat-lbl' }, it.lbl)
      )
    )
  );
}

function buildStudentResultsTable({ students, statusFilter, postTitle, isQuiz }) {
  const filtered = statusFilter === 'all' ? students : students.filter((s) => s.status === statusFilter);
  if (!filtered.length) {
    return renderStateBox(
      'empty',
      students.length ? 'Không có học sinh nào khớp bộ lọc trạng thái.' : 'Lớp chưa có học sinh nào.',
      { inline: true }
    );
  }

  const tbody = h(
    'tbody',
    null,
    filtered.map((st) => {
      const badge = STATUS_BADGE[st.status] || { label: st.status, cls: '' };
      const scoreCell = isQuiz
        ? st.score != null
          ? `${st.score}/10 (${Number(st.correct_count || 0)}/${Number(st.question_count || 0)})`
          : '-'
        : st.status === 'missing'
          ? 'Chưa xem'
          : 'Đã xem';
      const tabCnt = Number(st.tab_switch_count || 0);
      const viewBtn = st.attempt_id
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () =>
                openAttemptFullReviewView({
                  attemptId: st.attempt_id,
                  studentName: st.name || 'Học sinh',
                  title: postTitle,
                }),
            },
            'Xem bài'
          )
        : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '-');

      return h(
        'tr',
        null,
        h('td', null, st.name || 'Học sinh'),
        h('td', null, h('span', { className: `kv-review-pill ${badge.cls}` }, badge.label)),
        h('td', null, scoreCell),
        isQuiz ? h('td', null, formatShortDuration(st.duration_sec)) : null,
        isQuiz
          ? h(
              'td',
              null,
              tabCnt > 0
                ? h('span', { className: 'kv-review-pill is-warn' }, `${tabCnt} lần`)
                : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '0')
            )
          : null,
        h('td', null, st.submitted_at ? formatDateTime(st.submitted_at) : '-'),
        isQuiz ? h('td', null, viewBtn) : null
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
          h('th', null, 'Học sinh'),
          h('th', null, 'Trạng thái'),
          h('th', null, isQuiz ? 'Kết quả' : 'Tình trạng'),
          isQuiz ? h('th', null, 'Thời gian') : null,
          isQuiz ? h('th', null, 'Rời tab') : null,
          h('th', null, 'Thời điểm'),
          isQuiz ? h('th', null, '') : null
        )
      ),
      tbody
    )
  );
}

function buildHardestQuestionsCard(hardest) {
  if (!hardest.length) {
    return renderStateBox('empty', 'Chưa có câu làm sai.', { inline: true });
  }

  const list = h('div', { className: 'kv-app-stack' });
  hardest.forEach((hq, idx) => {
    const pct = hq.wrong_rate != null ? `${Math.round(Number(hq.wrong_rate) * 100)}%` : '-';
    const posLabel = hq.position ? `Câu ${hq.position}` : `Mục ${idx + 1}`;
    list.appendChild(
      h(
        'div',
        { className: 'kv-compact-row' },
        h(
          'div',
          { style: { minWidth: 0, flex: 1 } },
          h('div', { className: 'kv-compact-title' }, `${posLabel}: ${hq.preview || hq.question_key}`),
          h(
            'div',
            { className: 'kv-app-meta', style: { margin: 0 } },
            `Sai ${Number(hq.wrong_count || 0)}/${Number(hq.answers || 0)} lượt trả lời`
          )
        ),
        h('span', { className: 'kv-review-pill is-bad' }, `Sai ${pct}`)
      )
    );
  });

  return list;
}

/**
 * Dựng màn thống kê chi tiết cho RIÊNG 1 bài giao của giáo viên.
 * @param {{ sb: object, activeClass: object, post: object, host: HTMLElement, onBack: () => void }} ctx
 * @returns {() => void}
 */
export function renderTeacherAssignmentDetailView({ sb, activeClass, post, host, onBack }) {
  clearEl(host);
  let activeSubTab = 'students';
  let statusFilter = 'all';
  let anonymize = false;
  let reqSeq = 0;
  let detailData = null;

  const backBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: onBack,
    },
    'Danh sách bài'
  );

  const exportBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        if (!detailData) return;
        exportAssignmentStatsCsv({
          className: activeClass.name,
          postTitle: detailData.post?.title || post.title,
          students: detailData.students || [],
        });
      },
    },
    'Xuất CSV'
  );

  const headCard = h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head' },
      backBtn,
      exportBtn
    ),
    h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, post.title || 'Bài giao lớp'),
    h(
      'p',
      { className: 'kv-app-meta', style: { margin: 0 } },
      [
        post.subject_name || '',
        post.due_at ? `Hạn nộp: ${formatDateTime(post.due_at)}` : 'Không giới hạn thời gian',
      ]
        .filter(Boolean)
        .join(' · ')
    )
  );

  const filterSelect = createCustomSelect({
    ariaLabel: 'Lọc học sinh theo trạng thái',
    style: { minWidth: '185px', maxWidth: '230px' },
    value: statusFilter,
    searchable: false,
    options: [
      { value: 'all', label: 'Tất cả học sinh' },
      { value: 'submitted', label: 'Đã nộp' },
      { value: 'late', label: 'Nộp trễ' },
      { value: 'missing', label: 'Chưa làm' },
    ],
    onChange: (val) => {
      statusFilter = val;
      drawBody();
    },
  });

  const anonSwitch = h('button', {
    type: 'button',
    role: 'switch',
    className: 'kv-switch',
    'aria-checked': 'false',
    'aria-label': 'Ẩn tên học sinh',
    onClick: () => {
      anonymize = !anonymize;
      anonSwitch.setAttribute('aria-checked', anonymize ? 'true' : 'false');
      loadDetail();
    },
  });

  const subtabsHost = h('div', { className: 'kv-subtabs' });
  const filterBar = h(
    'div',
    { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
    filterSelect.element,
    h(
      'div',
      { className: 'kv-pill-row', style: { alignItems: 'center' } },
      h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Ẩn tên học sinh'),
      anonSwitch
    )
  );
  const bodySlot = h('div', { className: 'kv-app-stack' });

  host.append(headCard, bodySlot);

  const drawBody = () => {
    if (!detailData) return;
    clearEl(bodySlot);

    const postMeta = detailData.post || post;
    const isQuiz = postMeta.contrib_kind === 'quiz' || post.contrib_kind === 'quiz';
    const summary = detailData.summary || {};
    const students = Array.isArray(detailData.students) ? detailData.students : [];
    const hardest = Array.isArray(detailData.hardest_questions) ? detailData.hardest_questions : [];

    bodySlot.appendChild(buildDetailKpiGrid(summary, isQuiz));

    if (isQuiz) {
      clearEl(subtabsHost);
      [
        { key: 'students', label: `Học sinh (${students.length})` },
        { key: 'hardest', label: `Câu hay sai (${hardest.length})` },
      ].forEach((tab) => {
        subtabsHost.appendChild(
          h(
            'button',
            {
              type: 'button',
              className: `kv-subtab${activeSubTab === tab.key ? ' is-active' : ''}`,
              onClick: () => {
                activeSubTab = tab.key;
                drawBody();
              },
            },
            tab.label
          )
        );
      });
      bodySlot.appendChild(subtabsHost);
    }

    if (!isQuiz || activeSubTab === 'students') {
      bodySlot.append(
        filterBar,
        h(
          'div',
          { className: 'kv-app-card kv-app-stack' },
          h('h4', { className: 'kv-app-card-title' }, 'Kết quả học sinh'),
          buildStudentResultsTable({
            students,
            statusFilter,
            postTitle: postMeta.title || post.title,
            isQuiz,
          })
        )
      );
    } else {
      bodySlot.appendChild(
        h(
          'div',
          { className: 'kv-app-card kv-app-stack' },
          h('h4', { className: 'kv-app-card-title' }, 'Câu hay sai'),
          buildHardestQuestionsCard(hardest)
        )
      );
    }
  };

  async function loadDetail() {
    const mySeq = ++reqSeq;
    clearEl(bodySlot);
    bodySlot.appendChild(renderStateBox('loading', 'Đang tải thống kê bài giao...'));
    try {
      const { data, error } = await sb.rpc('teacher_assignment_detail_stats', {
        p_post: post.post_id,
        p_anonymize: anonymize,
      });
      if (mySeq !== reqSeq) return;
      if (error) throw error;
      detailData = data || {};
      await swapLoadingToContent(bodySlot, () => drawBody());
    } catch (err) {
      if (mySeq !== reqSeq) return;
      clearEl(bodySlot);
      bodySlot.appendChild(renderStateBox('error', translateError(err, 'Không tải được thống kê của bài này.')));
    }
  }

  loadDetail();

  return () => {
    reqSeq += 1;
    filterSelect.destroy();
  };
}
