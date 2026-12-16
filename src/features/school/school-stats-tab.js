// src/features/school/school-stats-tab.js — Tab "Thống kê môn" của trường.
import { isMissingSchemaError } from '../../app/capabilities.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { createSubjectGradePicker } from '../../ui/select.js';
import { h, formatDateTime, renderStateBox } from '../../ui/dom.js';

function renderSchoolStatsContent(statsHost, data) {
  const summary = data?.summary || {};
  const classes = Array.isArray(data?.classes) ? data.classes : [];
  const members = Array.isArray(data?.members) ? data.members : [];
  const hardest = Array.isArray(data?.hardest_questions) ? data.hardest_questions : [];

  const classTable = h(
    'table',
    { className: 'kv-table' },
    h('thead', null, h('tr', null, h('th', null, 'Lớp'), h('th', null, 'Khối'), h('th', null, 'Sĩ số'))),
    h(
      'tbody',
      null,
      classes.map((c) =>
        h('tr', null, h('td', null, c.name || 'Lớp'), h('td', null, `Khối ${c.grade_id}`), h('td', null, String(c.members ?? 0)))
      )
    )
  );

  const memberTable = h(
    'table',
    { className: 'kv-table' },
    h(
      'thead',
      null,
      h('tr', null, h('th', null, 'Thành viên'), h('th', null, 'Lớp'), h('th', null, 'Hoạt động gần nhất'))
    ),
    h(
      'tbody',
      null,
      members.map((m) =>
        h(
          'tr',
          null,
          h('td', null, m.name || 'Thành viên'),
          h('td', null, m.class || '—'),
          h('td', null, m.last_active ? formatDateTime(m.last_active) : 'Chưa có hoạt động')
        )
      )
    )
  );

  const hardWrap = h(
    'div',
    { className: 'kv-app-stack' },
    h('h4', { className: 'kv-app-card-title' }, 'Câu hỏi hay nhầm lẫn')
  );
  if (!hardest.length) {
    hardWrap.appendChild(
      h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa đủ dữ liệu luyện tập để thống kê câu hay nhầm.')
    );
  } else {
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
  }

  statsHost.append(
    h(
      'div',
      { className: 'kv-stat-grid' },
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, String(summary.classes ?? 0)),
        h('span', { className: 'kv-stat-lbl' }, 'Số lớp hoạt động')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, String(summary.members ?? 0)),
        h('span', { className: 'kv-stat-lbl' }, 'Thành viên trong lớp')
      )
    ),
    h(
      'div',
      { className: 'kv-app-stack' },
      h('h4', { className: 'kv-app-card-title' }, 'Tổng hợp theo lớp'),
      classes.length
        ? h('div', { className: 'kv-table-wrap' }, classTable)
        : renderStateBox('empty', 'Chưa có lớp hoạt động nào ở khối này.', { inline: true })
    ),
    h(
      'div',
      { className: 'kv-app-stack' },
      h('h4', { className: 'kv-app-card-title' }, 'Hoạt động thành viên theo lớp'),
      members.length
        ? h('div', { className: 'kv-table-wrap' }, memberTable)
        : renderStateBox('empty', 'Chưa có thành viên nào trong các lớp của trường.', { inline: true })
    ),
    hardWrap
  );
}

export async function renderSchoolStatsTab({
  sb,
  activeSchoolId,
  bodyHost,
  ws,
  fullMgr,
  schoolTeacherEntries,
  setSubCleanup,
}) {
  ws.setTopBar({ title: 'Thống kê môn học' });

  let innerCleanups = [];
  const flushInnerCleanups = () => {
    innerCleanups.splice(0).forEach((fn) => {
      try {
        fn();
      } catch {
        // Bỏ qua
      }
    });
  };

  const subjectsCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải danh sách môn học...',
    errorTitle: 'Không tải được danh sách môn học',
    onLoad: async () => {
      let subRes = await sb
        .from('subjects')
        .select('id, grade_id, name, full_name, slug, school_id, is_hidden, color_light, color_dark')
        .eq('school_id', activeSchoolId)
        .order('grade_id')
        .order('sort');
      if (subRes.error && isMissingSchemaError(subRes.error)) {
        subRes = await sb
          .from('subjects')
          .select('id, grade_id, name, slug, school_id, is_hidden')
          .eq('school_id', activeSchoolId)
          .order('grade_id')
          .order('sort');
      }
      if (subRes.error) throw subRes.error;

      const allowedSubIds = new Set(
        (schoolTeacherEntries || [])
          .filter((e) => e.school_id === activeSchoolId)
          .map((e) => e.subject_id)
      );
      return (subRes.data || []).filter((s) => !s.is_hidden && (fullMgr || allowedSubIds.has(s.id)));
    },
    onRender: async (subjects) => {
      flushInnerCleanups();

      if (!subjects.length) {
        bodyHost.appendChild(renderStateBox('empty', 'Bạn chưa có môn nào để xem thống kê trong trường này.'));
        return;
      }

      let selectedSubjectId = subjects[0].id;
      let anonymize = false;
      const statsHost = h('div', { className: 'kv-app-stack' });

      const statsCtrl = createAsyncTabController({
        container: statsHost,
        loadingText: 'Đang tải thống kê môn...',
        errorTitle: 'Không tải được thống kê môn',
        onLoad: async () => {
          const { data, error } = await sb.rpc('school_subject_stats', {
            p_school: activeSchoolId,
            p_subject: selectedSubjectId,
            p_anonymize: anonymize,
          });
          if (error) {
            if (isMissingSchemaError(error)) return { unsupported: true };
            throw error;
          }
          return { unsupported: false, data };
        },
        onRender: (res) => {
          if (res?.unsupported) {
            statsHost.appendChild(renderStateBox('empty', 'Tính năng thống kê môn hiện chưa mở trên máy chủ.'));
            return;
          }
          renderSchoolStatsContent(statsHost, res?.data);
        },
      });
      innerCleanups.push(() => statsCtrl.destroy());

      const subPicker = createSubjectGradePicker({
        subjects,
        value: selectedSubjectId,
        resolveSwatch: resolveSubjectSwatch,
        ariaLabelSubject: 'Chọn môn xem thống kê',
        ariaLabelGrade: 'Chọn khối xem thống kê',
        onChange: (val) => {
          selectedSubjectId = val;
          statsCtrl.run();
        },
      });
      selectedSubjectId = subPicker.value || selectedSubjectId;
      innerCleanups.push(() => subPicker.destroy());

      const anonBtn = h('button', {
        type: 'button',
        role: 'switch',
        className: 'kv-switch',
        'aria-checked': 'false',
        'aria-label': 'Ẩn tên thành viên',
        onClick: () => {
          anonymize = !anonymize;
          anonBtn.setAttribute('aria-checked', anonymize ? 'true' : 'false');
          statsCtrl.run();
        },
      });

      bodyHost.append(
        h(
          'div',
          { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
          h(
            'div',
            { className: 'kv-inline-form', style: { alignItems: 'center' } },
            h('span', { className: 'kv-app-label' }, 'Môn & Khối:'),
            subPicker.element
          ),
          h(
            'div',
            { className: 'kv-pill-row', style: { alignItems: 'center' } },
            h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Ẩn tên thành viên'),
            anonBtn
          )
        ),
        statsHost
      );

      await statsCtrl.run();
    },
  });

  setSubCleanup?.(() => {
    subjectsCtrl.destroy();
    flushInnerCleanups();
  });

  await subjectsCtrl.run();
}
