// src/features/classroom/class-post-manage-stats.js — Tab "Báo cáo" của 1 bài giao lớp: KPI, phân bố điểm, xuất Excel, nhắc SMTP, 3 tầng xem bài làm & phân tích phương án nhiễu.
import { translateError } from '../../app/errors.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { triggerPushOutbox } from '../../app/push-client.js';
import { createFlexHeadRow, createGroupedMetaLines } from '../../ui/list-rows.js';
import { createCheckPill, createSlidingTabs } from '../../ui/select.js';
import {
  h,
  clearEl,
  formatDateTime,
  renderStateBox,
  swapLoadingToContent,
  createSearchInputBox,
} from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';
import { exportClassPostToExcel } from './class-post-excel-export.js';
import { renderQuestionAnalysisList } from './class-post-question-analysis.js';
import { openStudentAttemptsView } from './class-post-student-attempts.js';

const STATUS_META = {
  submitted: { label: 'Đã làm', cls: 'is-ok' },
  late: { label: 'Nộp trễ', cls: 'is-warn' },
  missing: { label: 'Chưa làm', cls: 'is-bad' },
};

function formatAvgDuration(sec) {
  const n = Math.round(Number(sec) || 0);
  if (!n) return '--';
  const m = Math.floor(n / 60);
  const s = n % 60;
  return m > 0 ? `${m}p ${s}s` : `${s}s`;
}

function buildScoreDistributionCard(dist, totalGraded) {
  const safeTotal = Math.max(1, Number(totalGraded) || 0);
  const buckets = [
    { key: 'from_8_to_10', label: '8.0 - 10', cls: 'is-good', count: Number(dist?.from_8_to_10 || 0) },
    { key: 'from_65_to_8', label: '6.5 - < 8.0', cls: 'is-mid-high', count: Number(dist?.from_65_to_8 || 0) },
    { key: 'from_5_to_65', label: '5.0 - < 6.5', cls: 'is-mid', count: Number(dist?.from_5_to_65 || 0) },
    { key: 'under_5', label: 'Dưới 5.0', cls: 'is-low', count: Number(dist?.under_5 || 0) },
  ];

  const rows = buckets.map((b) => {
    const pct = totalGraded > 0 ? Math.round((b.count * 100) / safeTotal) : 0;
    return h(
      'div',
      { className: 'kv-dist-row' },
      h('span', { className: 'kv-dist-label' }, b.label),
      h(
        'div',
        { className: 'kv-dist-track' },
        h('div', { className: `kv-dist-fill ${b.cls}`, style: { width: `${pct}%` } })
      ),
      h('span', { className: 'kv-dist-val' }, `${b.count} (${pct}%)`)
    );
  });

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Phân bố điểm'),
    h('div', { className: 'kv-dist-list' }, ...rows)
  );
}

function buildStudentRowCard(st, { isQuiz, postTitle }) {
  const stMeta = STATUS_META[st.status] || STATUS_META.missing;
  const tabCnt = Number(st.max_tab_switch_count || 0);
  const fastCnt = Number(st.max_fast_answer_count || 0);

  const warningPills = [
    tabCnt > 0 ? h('span', { className: 'kv-review-pill is-warn' }, `Rời màn hình: ${tabCnt}`) : null,
    fastCnt > 0 ? h('span', { className: 'kv-review-pill is-warn' }, `Làm nhanh: ${fastCnt}`) : null,
  ].filter(Boolean);

  const emptyMetaText = isQuiz ? 'Chưa có lượt làm' : 'Chưa mở xem';
  const metaNode = createGroupedMetaLines([
    [
      st.latest_submitted_at ? `Gần nhất: ${formatDateTime(st.latest_submitted_at)}` : emptyMetaText,
      isQuiz && st.latest_duration_sec ? `Thời gian: ${formatAvgDuration(st.latest_duration_sec)}` : '',
    ],
  ]);

  const canInspect = isQuiz && Array.isArray(st.attempts) && st.attempts.length > 0;
  const actionBtn = canInspect
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => openStudentAttemptsView({ student: st, postTitle }),
        },
        'Xem các lần làm'
      )
    : null;

  const rightItems = [
    h('span', { className: `kv-review-pill ${stMeta.cls}` }, stMeta.label),
    isQuiz && st.attempts_count > 0 ? h('span', { className: 'kv-chip' }, `${st.attempts_count} lượt`) : null,
    isQuiz && st.latest_score != null ? h('span', { className: 'kv-chip' }, `${st.latest_score}/10`) : null,
    actionBtn,
  ].filter(Boolean);

  const mainItems = [
    h('div', { className: 'kv-compact-title', style: { marginBottom: '2px' } }, st.name || 'Học sinh'),
    metaNode,
    warningPills.length ? h('div', { className: 'kv-pill-row', style: { marginTop: '6px' } }, ...warningPills) : null,
  ].filter(Boolean);

  return h(
    'div',
    { className: 'kv-app-card' },
    createFlexHeadRow({
      alignTop: warningPills.length > 0,
      multiAction: rightItems.length > 1,
      main: mainItems,
      right: rightItems,
    })
  );
}

/**
 * Render báo cáo phân tích đầy đủ cho 1 bài giao lớp (dùng chung cho Quản lý bài giao và Thống kê lớp).
 * @param {{ sb: object, postId: string, postTitle?: string, host: HTMLElement, onBack?: Function|null }} cfg
 */
export function renderClassPostReportView({ sb, postId, postTitle = '', host, onBack = null }) {
  let reqSeq = 0;
  let anonymize = false;
  let activeSubTab = 'students';
  let searchQuery = '';
  let reportData = null;
  let tabsCtrl = null;

  const cleanupTabs = () => {
    tabsCtrl?.destroy?.();
    tabsCtrl = null;
  };

  async function loadReport() {
    const mySeq = ++reqSeq;
    cleanupTabs();
    clearEl(host);
    host.appendChild(renderStateBox('loading', 'Đang tổng hợp báo cáo bài giao...'));

    try {
      const { data, error } = await sb.rpc('class_post_report_analytics', {
        p_post: postId,
        p_anonymize: anonymize,
      });
      if (mySeq !== reqSeq) return;
      if (error) throw error;
      reportData = data || {};
      await swapLoadingToContent(host, () => renderBody());
    } catch (err) {
      if (mySeq !== reqSeq) return;
      clearEl(host);
      host.appendChild(renderStateBox('error', translateError(err, 'Không tải được báo cáo bài giao.')));
    }
  }

  function renderBody() {
    cleanupTabs();
    clearEl(host);

    const post = reportData?.post || {};
    const summary = reportData?.summary || {};
    const students = Array.isArray(reportData?.students) ? reportData.students : [];
    const analysis = Array.isArray(reportData?.question_analysis) ? reportData.question_analysis : [];
    const isQuiz = post.contrib_kind === 'quiz';
    const doneTotal = Number(summary.submitted_count || 0) + Number(summary.late_count || 0);
    const totalStudents = Number(summary.total_students || 0);
    const missingStudents = students.filter((s) => s.status === 'missing');
    const resolvedTitle = post.title || postTitle || 'Bài giao lớp';

    const anonPill = createCheckPill({
      label: 'Ẩn tên học sinh',
      checked: anonymize,
      onChange: (checked) => {
        anonymize = checked;
        loadReport();
      },
    });

    const excelBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: async () => {
          excelBtn.disabled = true;
          const prevTxt = excelBtn.textContent;
          excelBtn.textContent = 'Đang xuất Excel...';
          try {
            const fileName = await exportClassPostToExcel(sb, postId, resolvedTitle);
            showToast(`Đã tải xuống ${fileName}`);
          } catch (err) {
            showToast(translateError(err, 'Không xuất được tệp Excel.'));
          } finally {
            excelBtn.disabled = false;
            excelBtn.textContent = prevTxt;
          }
        },
      },
      'Xuất Excel'
    );

    const remindBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        disabled: missingStudents.length === 0,
        onClick: async () => {
          remindBtn.disabled = true;
          const prevTxt = remindBtn.textContent;
          remindBtn.textContent = 'Đang gửi nhắc...';
          try {
            const { data, error } = await sb.rpc('remind_missing_class_post_students', { p_post: postId });
            if (error) throw error;
            const cnt = Number(data?.reminded_count || 0);
            const pushCnt = Number(data?.queued_push || 0);
            const mailCnt = Number(data?.queued_emails || 0);
            if (pushCnt > 0) triggerPushOutbox();
            if (mailCnt > 0) triggerMailOutbox();
            const channelParts = [
              pushCnt > 0 ? `${pushCnt} qua thiết bị` : '',
              mailCnt > 0 ? `${mailCnt} qua email` : '',
            ].filter(Boolean);
            showToast(
              cnt > 0
                ? `Đã gửi nhắc nhở tới ${cnt} học sinh chưa làm${channelParts.length ? ` (${channelParts.join(', ')})` : ''}.`
                : 'Tất cả học sinh trong lớp đã hoàn thành bài này.'
            );
          } catch (err) {
            showToast(translateError(err, 'Chưa thể gửi nhắc học sinh lúc này.'));
          } finally {
            remindBtn.disabled = missingStudents.length === 0;
            remindBtn.textContent = prevTxt;
          }
        },
      },
      `Nhắc chưa làm (${missingStudents.length})`
    );

    const topActions = h(
      'div',
      { className: 'kv-q-head is-multi-action' },
      h(
        'div',
        { className: 'kv-pill-row' },
        onBack
          ? h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: onBack }, 'Quay về danh sách')
          : null,
        anonPill.element
      ),
      h('div', { className: 'kv-pill-row' }, excelBtn, remindBtn)
    );

    const kpiGrid = h(
      'div',
      { className: 'kv-stat-grid' },
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, `${doneTotal}/${totalStudents}`),
        h('span', { className: 'kv-stat-lbl' }, 'Đã hoàn thành')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, isQuiz && summary.avg_score != null ? `${summary.avg_score}/10` : '--'),
        h('span', { className: 'kv-stat-lbl' }, 'Điểm trung bình')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, isQuiz ? formatAvgDuration(summary.avg_duration_sec) : '--'),
        h('span', { className: 'kv-stat-lbl' }, 'Thời gian trung bình')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, String(Number(summary.warning_students || 0))),
        h('span', { className: 'kv-stat-lbl' }, 'Cần lưu ý')
      )
    );

    const noteLine = isQuiz
      ? h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          'Mục Cần lưu ý thống kê học sinh có lượt rời màn hình hoặc trả lời dưới ngưỡng thời gian để giáo viên tham khảo.'
        )
      : null;

    const distCard = isQuiz ? buildScoreDistributionCard(summary.score_distribution, doneTotal) : null;

    const tabItems = [
      { key: 'students', label: `Học sinh (${students.length})` },
      ...(isQuiz ? [{ key: 'questions', label: `Phân tích câu hỏi (${analysis.length})` }] : []),
      { key: 'missing', label: `Chưa làm (${missingStudents.length})` },
    ];
    if (!tabItems.some((t) => t.key === activeSubTab)) activeSubTab = 'students';

    const contentHost = h('div', { className: 'kv-app-stack' });
    const searchBox = createSearchInputBox({
      placeholder: 'Tìm tên học sinh...',
      value: searchQuery,
      ariaLabel: 'Tìm tên học sinh',
      onInput: (val) => {
        searchQuery = val.trim().toLowerCase();
        drawSubTab();
      },
    });

    const drawSubTab = () => {
      clearEl(contentHost);
      searchBox.element.hidden = activeSubTab === 'questions';

      if (activeSubTab === 'questions') {
        renderQuestionAnalysisList(contentHost, analysis);
        return;
      }

      const pool = activeSubTab === 'missing' ? missingStudents : students;
      const filtered = searchQuery
        ? pool.filter((s) => String(s.name || '').toLowerCase().includes(searchQuery))
        : pool;

      if (!filtered.length) {
        contentHost.appendChild(
          renderStateBox(
            'empty',
            activeSubTab === 'missing'
              ? 'Tất cả học sinh trong lớp đã hoàn thành bài này.'
              : 'Không có học sinh nào khớp từ khóa.',
            { inline: true }
          )
        );
        return;
      }

      filtered.forEach((st) => contentHost.appendChild(buildStudentRowCard(st, { isQuiz, postTitle: resolvedTitle })));
    };

    tabsCtrl = createSlidingTabs({
      items: tabItems,
      activeKey: activeSubTab,
      ariaLabel: 'Phần báo cáo bài giao',
      onChange: (key) => {
        activeSubTab = key;
        drawSubTab();
      },
    });

    const subBar = h(
      'div',
      { className: 'kv-report-subbar' },
      tabsCtrl.element,
      searchBox.element
    );

    host.append(...[topActions, kpiGrid, noteLine, distCard, subBar, contentHost].filter(Boolean));
    drawSubTab();
  }

  loadReport();

  return () => {
    reqSeq += 1;
    cleanupTabs();
  };
}
