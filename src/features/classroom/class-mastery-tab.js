// src/features/classroom/class-mastery-tab.js — Điểm mạnh & yếu theo bài học cho cả lớp hoặc từng học sinh (dùng RPC class_lesson_mastery).
import { translateError } from '../../app/errors.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';

const LEVEL_META = {
  weak: { label: 'Cần củng cố', pillCls: 'is-bad', barCls: 'is-low' },
  medium: { label: 'Trung bình', pillCls: 'is-warn', barCls: 'is-mid' },
  strong: { label: 'Nắm vững', pillCls: 'is-ok', barCls: 'is-good' },
};

function buildMasteryRowCard(item) {
  const pct = Math.max(0, Math.min(100, Number(item.accuracy_pct) || 0));
  const meta = LEVEL_META[item.level] || LEVEL_META.medium;

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack kv-mastery-card' },
    h(
      'div',
      { className: 'kv-q-head is-multi-action is-align-top' },
      h(
        'div',
        { className: 'kv-mastery-main' },
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '3px' } }, item.lesson_title || 'Tổng hợp môn'),
        h(
          'p',
          { className: 'kv-meta-line' },
          `${item.subject_name || 'Môn học'} · ${item.answers_count || 0} lượt trả lời (${item.attempts_count || 0} lần làm)`
        )
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: `kv-review-pill ${meta.pillCls}` }, meta.label),
        h('span', { className: 'kv-chip' }, `${pct}%`)
      )
    ),
    h(
      'div',
      { className: 'kv-dist-track' },
      h('div', { className: `kv-dist-fill ${meta.barCls}`, style: { width: `${pct}%` } })
    )
  );
}

/**
 * Hiển thị thống kê điểm mạnh và điểm yếu theo từng bài học cho cả lớp hoặc chọn riêng 1 học sinh.
 * @param {{ sb: object, activeClass: object, host: HTMLElement }} cfg
 */
export function renderClassMasteryView({ sb, activeClass, host }) {
  let reqSeq = 0;
  let selectedStudentId = '';
  let studentSelectCtrl = null;

  const cleanupSelect = () => {
    studentSelectCtrl?.destroy?.();
    studentSelectCtrl = null;
  };

  async function load() {
    const mySeq = ++reqSeq;
    cleanupSelect();
    clearEl(host);
    host.appendChild(renderStateBox('loading', 'Đang tổng hợp điểm mạnh và yếu theo bài học...'));

    try {
      const { data, error } = await sb.rpc('class_lesson_mastery', {
        p_class: activeClass.class_id,
        p_student: selectedStudentId || null,
      });
      if (mySeq !== reqSeq) return;
      if (error) throw error;

      const students = Array.isArray(data?.students) ? data.students : [];
      const items = Array.isArray(data?.items) ? data.items : [];
      const weakCnt = items.filter((i) => i.level === 'weak').length;
      const medCnt = items.filter((i) => i.level === 'medium').length;
      const strongCnt = items.filter((i) => i.level === 'strong').length;

      studentSelectCtrl = createCustomSelect({
        ariaLabel: 'Chọn phạm vi xem điểm mạnh yếu',
        value: selectedStudentId,
        searchable: students.length >= 8,
        searchPlaceholder: 'Tìm học sinh...',
        style: { maxWidth: '280px' },
        options: [
          { value: '', label: `Cả lớp ${activeClass.name}` },
          ...students.map((st) => ({ value: st.student_id, label: st.name || 'Học sinh' })),
        ],
        onChange: (val) => {
          selectedStudentId = val || '';
          load();
        },
      });

      await swapLoadingToContent(host, () => {
        host.appendChild(
          h(
            'div',
            { className: 'kv-q-head is-multi-action' },
            studentSelectCtrl.element,
            h(
              'div',
              { className: 'kv-pill-row' },
              h('span', { className: 'kv-review-pill is-bad' }, `Yếu: ${weakCnt}`),
              h('span', { className: 'kv-review-pill is-warn' }, `Trung bình: ${medCnt}`),
              h('span', { className: 'kv-review-pill is-ok' }, `Vững: ${strongCnt}`)
            )
          )
        );

        if (!items.length) {
          host.appendChild(
            renderStateBox(
              'empty',
              selectedStudentId
                ? 'Học sinh này chưa có dữ liệu bài luyện tập.'
                : 'Lớp chưa có lượt làm bài nào để tổng hợp theo bài học.',
              { inline: true }
            )
          );
          return;
        }

        host.appendChild(
          h(
            'p',
            { className: 'kv-app-meta', style: { margin: 0 } },
            'Xếp từ bài có tỉ lệ đúng thấp nhất để ưu tiên ôn tập.'
          )
        );

        const list = h('div', { className: 'kv-app-stack' });
        items.forEach((it) => list.appendChild(buildMasteryRowCard(it)));
        host.appendChild(list);
      });
    } catch (err) {
      if (mySeq !== reqSeq) return;
      clearEl(host);
      host.appendChild(renderStateBox('error', translateError(err, 'Không tải được thống kê điểm mạnh yếu.')));
    }
  }

  load();

  return () => {
    reqSeq += 1;
    cleanupSelect();
  };
}
