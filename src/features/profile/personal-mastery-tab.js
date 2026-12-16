// src/features/profile/personal-mastery-tab.js — Tab "Điểm mạnh & yếu" cá nhân của học sinh (gom theo bài học + nút ôn câu sai nhanh).
import { translateError } from '../../app/errors.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';

const LEVEL_META = {
  weak: { label: 'Cần củng cố', pillCls: 'is-bad', barCls: 'is-low' },
  medium: { label: 'Trung bình', pillCls: 'is-warn', barCls: 'is-mid' },
  strong: { label: 'Nắm vững', pillCls: 'is-ok', barCls: 'is-good' },
};

function buildPersonalMasteryCard(item) {
  const pct = Math.max(0, Math.min(100, Number(item.accuracy_pct) || 0));
  const meta = LEVEL_META[item.level] || LEVEL_META.medium;
  const wrongCnt = Math.max(0, Number(item.wrong_count) || 0);

  const practiceBtn =
    wrongCnt > 0
      ? h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: () => {
              window.KV_CONTENT?.openQuiz?.({
                mode: 'wrong',
                source: 'pool',
                title: `Ôn câu sai · ${item.lesson_title || item.subject_name || 'Bài học'}`,
                subjectId: item.subject_id || null,
                subjectName: item.subject_name || '',
                lessonId: item.lesson_id || null,
                lessonTitle: item.lesson_title || '',
              });
            },
          },
          'Ôn câu sai'
        )
      : null;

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
          `${item.subject_name || 'Môn học'} · Đúng ${item.correct_count || 0}/${item.answers_count || 0} câu (${item.attempts_count || 0} lần làm)`
        )
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: `kv-review-pill ${meta.pillCls}` }, `${meta.label} · ${pct}%`),
        practiceBtn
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
 * Tải dữ liệu điểm mạnh và điểm yếu cá nhân của người dùng hiện tại.
 */
export async function fetchMyLessonMastery(sb) {
  if (!sb) return null;
  const { data, error } = await sb.rpc('my_lesson_mastery');
  if (error) throw error;
  return data || null;
}

/**
 * Hiển thị danh sách điểm mạnh và yếu cá nhân (hỗ trợ lọc theo từ khóa tìm kiếm).
 */
export function renderPersonalMasteryList(listHost, masteryData, query = '') {
  clearEl(listHost);
  if (!masteryData) {
    listHost.appendChild(renderStateBox('empty', 'Chưa có dữ liệu bài luyện tập để phân tích.'));
    return;
  }

  const allItems = Array.isArray(masteryData.items) ? masteryData.items : [];
  if (!allItems.length) {
    listHost.appendChild(
      renderStateBox('empty', 'Hoàn thành ít nhất một bài luyện tập để xem thống kê điểm mạnh và điểm yếu theo bài học.')
    );
    return;
  }

  const q = String(query || '').trim().toLowerCase();
  const filtered = q
    ? allItems.filter((it) => `${it.subject_name || ''} ${it.lesson_title || ''}`.toLowerCase().includes(q))
    : allItems;

  const summaryGrid = h(
    'div',
    { className: 'kv-stat-grid' },
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, `${Number(masteryData.overall_accuracy_pct || 0)}%`),
      h('span', { className: 'kv-stat-lbl' }, 'Tỉ lệ đúng chung')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(Number(masteryData.weak_count || 0))),
      h('span', { className: 'kv-stat-lbl' }, 'Bài cần củng cố')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(Number(masteryData.medium_count || 0))),
      h('span', { className: 'kv-stat-lbl' }, 'Bài trung bình')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(Number(masteryData.strong_count || 0))),
      h('span', { className: 'kv-stat-lbl' }, 'Bài nắm vững')
    )
  );

  listHost.appendChild(summaryGrid);

  if (!filtered.length) {
    listHost.appendChild(renderStateBox('empty', 'Không có bài học nào khớp từ khóa.', { inline: true }));
    return;
  }

  filtered.forEach((it) => listHost.appendChild(buildPersonalMasteryCard(it)));
}

export function renderPersonalMasteryError(listHost, err) {
  clearEl(listHost);
  listHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được thống kê điểm mạnh yếu.')));
}
