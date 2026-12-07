// src/features/classroom/class-stats-tab.js — Tab "Thống kê lớp".
import { translateError } from '../../app/errors.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';

function buildClassStatsSummary(summary, members) {
  const activeMembersCount = members.filter((m) => Boolean(m.last_active)).length;
  return h(
    'div',
    { className: 'kv-stat-grid' },
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(summary.members ?? members.length ?? 0)),
      h('span', { className: 'kv-stat-lbl' }, 'Thành viên lớp')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(activeMembersCount)),
      h('span', { className: 'kv-stat-lbl' }, 'Đã tham gia tự luyện')
    )
  );
}

function buildMembersActivitySection(members) {
  const table = h(
    'table',
    { className: 'kv-table' },
    h('thead', null, h('tr', null, h('th', null, 'Thành viên'), h('th', null, 'Hoạt động gần nhất'))),
    h(
      'tbody',
      null,
      members.map((m) =>
        h(
          'tr',
          null,
          h('td', null, m.name || 'Học sinh'),
          h('td', null, m.last_active ? formatDateTime(m.last_active) : 'Chưa có hoạt động')
        )
      )
    )
  );

  return h(
    'div',
    { className: 'kv-app-stack' },
    h('h4', { className: 'kv-app-card-title' }, 'Hoạt động thành viên'),
    members.length
      ? h('div', { className: 'kv-table-wrap' }, table)
      : renderStateBox('empty', 'Chưa có học sinh nào trong lớp.', { inline: true })
  );
}

function buildHardestQuestionsSection(hardest) {
  const hardWrap = h(
    'div',
    { className: 'kv-app-stack' },
    h('h4', { className: 'kv-app-card-title' }, 'Câu hỏi hay nhầm lẫn')
  );

  if (!hardest.length) {
    hardWrap.appendChild(
      h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa có dữ liệu câu hỏi cần lưu ý.')
    );
    return hardWrap;
  }

  hardest.forEach((hq, idx) => {
    const pct = hq.wrong_rate != null ? `${Math.round(Number(hq.wrong_rate) * 100)}%` : '—';
    hardWrap.appendChild(
      h(
        'div',
        { className: 'kv-compact-row' },
        h('span', { className: 'kv-compact-title' }, `${idx + 1}. ${hq.preview || hq.question_key}`),
        h('span', { className: 'kv-review-pill is-bad' }, `Nhầm ${pct}`)
      )
    );
  });

  return hardWrap;
}

export async function renderClassStatsTab({
  sb,
  activeClass,
  bodyHost,
  ws,
  fetchClassSubjects,
  setSubCleanup,
}) {
  ws.setTopBar({ title: `Thống kê · Lớp ${activeClass.name}` });
  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học...'));

  const allSubjects = await fetchClassSubjects(activeClass);
  const allowedSubjects = activeClass.isHomeroom
    ? allSubjects
    : allSubjects.filter((s) => activeClass.subjectIdList.includes(s.id));

  if (!activeClass.isHomeroom && !allowedSubjects.length) {
    await swapLoadingToContent(bodyHost, () => {
      bodyHost.appendChild(
        renderStateBox('empty', 'Bạn chưa có môn phụ trách nào để xem thống kê trong lớp này.')
      );
    });
    return;
  }

  let filterSubjectId = activeClass.isHomeroom ? '' : allowedSubjects[0]?.id || '';
  let anonymize = false;
  let reqSeq = 0;

  const selectOptions = activeClass.isHomeroom
    ? [
        { value: '', label: 'Tất cả các môn' },
        ...allowedSubjects.map((s) => ({ value: s.id, label: s.name, swatch: resolveSubjectSwatch(s) })),
      ]
    : allowedSubjects.map((s) => ({ value: s.id, label: s.name, swatch: resolveSubjectSwatch(s) }));

  const statsHost = h('div', { className: 'kv-app-stack' });

  async function loadStats() {
    const mySeq = ++reqSeq;
    clearEl(statsHost);
    statsHost.appendChild(renderStateBox('loading', 'Đang tổng hợp dữ liệu lớp...'));
    try {
      const { data, error } = await sb.rpc('class_stats', {
        p_class: activeClass.class_id,
        p_subject: filterSubjectId || null,
        p_anonymize: anonymize,
      });
      if (mySeq !== reqSeq) return;
      if (error) throw error;

      const summary = data?.summary || {};
      const members = Array.isArray(data?.members) ? data.members : [];
      const hardest = Array.isArray(data?.hardest_questions) ? data.hardest_questions : [];

      await swapLoadingToContent(statsHost, () => {
        statsHost.append(
          buildClassStatsSummary(summary, members),
          buildMembersActivitySection(members),
          buildHardestQuestionsSection(hardest)
        );
      });
    } catch (err) {
      if (mySeq !== reqSeq) return;
      clearEl(statsHost);
      statsHost.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  const subSelect = createCustomSelect({
    ariaLabel: 'Lọc theo môn học',
    style: { minWidth: '210px', maxWidth: '280px' },
    value: filterSubjectId,
    searchable: selectOptions.length >= 6,
    searchPlaceholder: 'Tìm môn học...',
    disabled: !activeClass.isHomeroom && selectOptions.length <= 1,
    options: selectOptions,
    onChange: (val) => {
      filterSubjectId = val;
      loadStats();
    },
  });
  setSubCleanup(() => {
    reqSeq += 1;
    subSelect.destroy();
  });

  const anonBtn = h('button', {
    type: 'button',
    role: 'switch',
    className: 'kv-switch',
    'aria-checked': 'false',
    'aria-label': 'Ẩn tên học sinh',
    onClick: () => {
      anonymize = !anonymize;
      anonBtn.setAttribute('aria-checked', anonymize ? 'true' : 'false');
      loadStats();
    },
  });

  clearEl(bodyHost);
  bodyHost.append(
    h(
      'div',
      { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
      h(
        'div',
        { className: 'kv-inline-form', style: { alignItems: 'center' } },
        h('span', { className: 'kv-app-label' }, 'Môn học:'),
        subSelect.element
      ),
      h(
        'div',
        { className: 'kv-pill-row', style: { alignItems: 'center' } },
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Ẩn tên học sinh'),
        anonBtn
      )
    ),
    statsHost
  );

  await loadStats();
}
