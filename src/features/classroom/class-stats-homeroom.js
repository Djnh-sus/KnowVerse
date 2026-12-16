// src/features/classroom/class-stats-homeroom.js — Thống kê tiến độ hoàn thành nhiệm vụ của lớp dành cho Quản lý lớp (GVCN).
import { translateError } from '../../app/errors.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { getActiveShellPageId, openShellPage, pushShellSubView } from '../../ui/shell/full-page.js';

const SECTION_LABELS = {
  'ly-thuyet': 'Lý thuyết',
  'tu-luyen': 'Luyện tập',
  'tai-len': 'Tóm tắt',
};

function buildHomeroomKpiGrid(summary) {
  return h(
    'div',
    { className: 'kv-stat-grid' },
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(summary?.students ?? 0)),
      h('span', { className: 'kv-stat-lbl' }, 'Học sinh lớp')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(summary?.total_tasks ?? 0)),
      h('span', { className: 'kv-stat-lbl' }, 'Nhiệm vụ đã giao')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(summary?.full_completed ?? 0)),
      h('span', { className: 'kv-stat-lbl' }, 'Hoàn thành đủ')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(summary?.incomplete ?? 0)),
      h('span', { className: 'kv-stat-lbl' }, 'Còn thiếu bài')
    )
  );
}

function renderStudentTaskChecklist(host, { student, tasks, className }) {
  clearEl(host);
  const doneSet = new Set(Array.isArray(student?.done_post_ids) ? student.done_post_ids : []);
  const doneCount = doneSet.size;
  const totalCount = tasks.length;

  const summaryCard = h(
    'div',
    { className: 'kv-shell-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, `${student.name || 'Học sinh'} · Lớp ${className}`),
    h(
      'p',
      { className: 'kv-app-meta', style: { margin: 0 } },
      totalCount > 0
        ? `Hoàn thành ${doneCount}/${totalCount} nhiệm vụ được giao.`
        : 'Lớp hiện chưa có nhiệm vụ nào được giao.'
    )
  );

  const listCard = h('div', { className: 'kv-shell-card kv-app-stack' });
  listCard.appendChild(h('h3', { className: 'kv-app-card-title' }, 'Danh sách nhiệm vụ của lớp'));

  if (!tasks.length) {
    listCard.appendChild(renderStateBox('empty', 'Lớp chưa có bài tập hoặc tài liệu được giao.', { inline: true }));
  } else {
    tasks.forEach((t) => {
      const isDone = doneSet.has(t.post_id);
      const secTxt = SECTION_LABELS[t.section] || 'Bài tập';
      const dueTxt = t.due_at ? ` · Hạn ${formatDateTime(t.due_at)}` : '';
      listCard.appendChild(
        h(
          'div',
          { className: 'kv-compact-row' },
          h(
            'div',
            { style: { minWidth: 0, flex: 1 } },
            h('div', { className: 'kv-compact-title' }, t.title || 'Bài giao lớp'),
            h(
              'div',
              { className: 'kv-app-meta', style: { margin: 0 } },
              `${t.subject_name ? `${t.subject_name} · ` : ''}${secTxt}${dueTxt}`
            )
          ),
          h('span', { className: `kv-review-pill ${isDone ? 'is-ok' : 'is-bad'}` }, isDone ? 'Đã làm' : 'Chưa làm')
        )
      );
    });
  }

  host.append(summaryCard, listCard);
}

function openStudentChecklistSubView({ student, tasks, className }) {
  const title = `Tiến độ của ${student?.name || 'Học sinh'}`;
  const renderFn = (ctx) => renderStudentTaskChecklist(ctx.host, { student, tasks, className });

  if (getActiveShellPageId()) {
    pushShellSubView({
      title,
      backLabel: 'Quay về',
      loadLabel: 'Đang mở tiến độ học sinh...',
      render: renderFn,
    });
    return;
  }

  openShellPage({
    id: 'homeroom-student-tasks',
    dockKey: 'manage',
    title,
    showTitle: true,
    loadLabel: 'Đang mở tiến độ học sinh...',
    render: renderFn,
  });
}

function buildHomeroomStudentsTable({ students, tasks, statusFilter, className }) {
  const totalTasks = tasks.length;
  const filtered = students.filter((st) => {
    const done = Number(st.done_count || 0);
    const isFull = totalTasks > 0 && done >= totalTasks;
    if (statusFilter === 'complete') return isFull;
    if (statusFilter === 'incomplete') return totalTasks > 0 && done < totalTasks;
    return true;
  });

  if (!filtered.length) {
    return renderStateBox(
      'empty',
      students.length ? 'Không có học sinh khớp bộ lọc.' : 'Lớp chưa có học sinh nào.',
      { inline: true }
    );
  }

  const tbody = h(
    'tbody',
    null,
    filtered.map((st) => {
      const done = Number(st.done_count || 0);
      const missing = Math.max(0, totalTasks - done);
      const pill =
        totalTasks === 0
          ? h('span', { className: 'kv-chip' }, 'Chưa có bài')
          : missing === 0
            ? h('span', { className: 'kv-review-pill is-ok' }, 'Hoàn thành đủ')
            : h('span', { className: 'kv-review-pill is-warn' }, `Thiếu ${missing} bài`);

      return h(
        'tr',
        null,
        h('td', null, st.name || 'Học sinh'),
        h('td', null, `${done}/${totalTasks}`),
        h('td', null, pill),
        h('td', null, st.last_active ? formatDateTime(st.last_active) : 'Chưa có'),
        h(
          'td',
          null,
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => openStudentChecklistSubView({ student: st, tasks, className }),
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
          h('th', null, 'Học sinh'),
          h('th', null, 'Tiến độ'),
          h('th', null, 'Trạng thái'),
          h('th', null, 'Hoạt động gần nhất'),
          h('th', null, '')
        )
      ),
      tbody
    )
  );
}

/**
 * Dựng màn thống kê tiến độ hoàn thành nhiệm vụ của lớp dành cho Quản lý lớp (GVCN).
 * @param {{ sb: object, activeClass: object, host: HTMLElement }} ctx
 * @returns {() => void}
 */
export function renderHomeroomTaskProgressView({ sb, activeClass, host }) {
  clearEl(host);
  let statusFilter = 'all';
  let anonymize = false;
  let reqSeq = 0;
  let latestData = null;

  const contentSlot = h('div', { className: 'kv-app-stack' });

  const filterSelect = createCustomSelect({
    ariaLabel: 'Lọc trạng thái hoàn thành',
    style: { minWidth: '190px', maxWidth: '240px' },
    value: statusFilter,
    searchable: false,
    options: [
      { value: 'all', label: 'Tất cả học sinh' },
      { value: 'complete', label: 'Hoàn thành đủ' },
      { value: 'incomplete', label: 'Còn thiếu bài' },
    ],
    onChange: (val) => {
      statusFilter = val;
      drawContent();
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
      loadData();
    },
  });

  const toolbar = h(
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

  host.append(toolbar, contentSlot);

  const drawContent = () => {
    if (!latestData) return;
    clearEl(contentSlot);
    const summary = latestData.summary || {};
    const tasks = Array.isArray(latestData.tasks) ? latestData.tasks : [];
    const students = Array.isArray(latestData.students) ? latestData.students : [];

    contentSlot.append(
      buildHomeroomKpiGrid(summary),
      h(
        'div',
        { className: 'kv-app-card kv-app-stack' },
        h('h4', { className: 'kv-app-card-title' }, 'Tiến độ học sinh'),
        buildHomeroomStudentsTable({
          students,
          tasks,
          statusFilter,
          className: activeClass.name,
        })
      )
    );
  };

  async function loadData() {
    const mySeq = ++reqSeq;
    clearEl(contentSlot);
    contentSlot.appendChild(renderStateBox('loading', 'Đang tổng hợp tiến độ lớp...'));
    try {
      const { data, error } = await sb.rpc('homeroom_class_task_progress', {
        p_class: activeClass.class_id,
        p_anonymize: anonymize,
      });
      if (mySeq !== reqSeq) return;
      if (error) throw error;
      latestData = data || {};
      await swapLoadingToContent(contentSlot, () => drawContent());
    } catch (err) {
      if (mySeq !== reqSeq) return;
      clearEl(contentSlot);
      contentSlot.appendChild(renderStateBox('error', translateError(err, 'Không tải được tiến độ lớp.')));
    }
  }

  loadData();

  return () => {
    reqSeq += 1;
    filterSelect.destroy();
  };
}
