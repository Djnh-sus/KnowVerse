// src/features/admin/system-bank-tab/bank-subject-list.js — Tầng 1 Ngân hàng đề hệ thống: danh sách môn học & thống kê bộ đề.
import { groupSubjectsBySlug } from '../admin-subjects-tab.js';
import { buildSubjectGroupCard } from '../../shared/subject-crud-parts.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';

export function normalizeSummaryMap(rows) {
  const map = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    const sid = r?.subject_id || r?.id;
    if (!sid) continue;
    map.set(sid, {
      setCount: Number(r.set_count ?? r.sets_count ?? r.total_sets ?? 0) || 0,
      questionCount: Number(r.question_count ?? r.questions_count ?? r.total_questions ?? 0) || 0,
    });
  }
  return map;
}

export function getGroupStats(group, summaryBySubId) {
  let setCount = 0;
  let questionCount = 0;
  const byGrade = new Map();
  for (const r of group.rows || []) {
    const st = summaryBySubId.get(r.id) || { setCount: 0, questionCount: 0 };
    setCount += st.setCount;
    questionCount += st.questionCount;
    byGrade.set(Number(r.grade_id), st);
  }
  return { setCount, questionCount, byGrade };
}

export function resolveDefaultGrade(group, summaryBySubId) {
  for (const g of [12, 11, 10]) {
    const row = group.byGrade.get(g);
    if (row && (summaryBySubId.get(row.id)?.setCount || 0) > 0) return g;
  }
  for (const g of [10, 11, 12]) {
    if (group.byGrade.has(g)) return g;
  }
  return 10;
}

/**
 * Dựng màn danh sách các môn học hệ thống (Tầng 1) trong tab Ngân hàng đề.
 */
export function renderBankSubjectListView({
  bodyHost,
  ws,
  cachedSubs,
  summaryBySubId,
  subFilter,
  onFilterChange,
  onOpenSubject,
}) {
  const summaryMeta = h('span', { className: 'kv-app-meta kv-sysbank-stat-line', style: { margin: 0 } }, '');
  const listWrap = h('div', { className: 'kv-app-stack' });
  let currentFilter = subFilter || '';

  function drawGroupedList() {
    clearEl(listWrap);
    const groups = groupSubjectsBySlug(cachedSubs);

    let totalSets = 0;
    let totalQuestions = 0;
    for (const g of groups) {
      const st = getGroupStats(g, summaryBySubId);
      totalSets += st.setCount;
      totalQuestions += st.questionCount;
    }
    summaryMeta.textContent = `${groups.length} môn hệ thống · ${totalSets} bộ đề · ${totalQuestions.toLocaleString('vi-VN')} câu hỏi`;

    const q = currentFilter.toLowerCase();
    const filtered = q
      ? groups.filter((g) => `${g.fullName} ${g.name} ${g.slug}`.toLowerCase().includes(q))
      : groups;

    if (!filtered.length) {
      listWrap.appendChild(
        renderStateBox('empty', q ? 'Không tìm thấy môn học phù hợp.' : 'Chưa có môn hệ thống nào.')
      );
      return;
    }

    filtered.forEach((g) => {
      const sample = g.rows[0];
      const activeGrades = [10, 11, 12].filter((gr) => g.byGrade.has(gr));
      const stats = getGroupStats(g, summaryBySubId);
      const perGradeBits = activeGrades
        .map((gr) => {
          const c = stats.byGrade.get(gr)?.setCount || 0;
          return c > 0 ? `Khối ${gr}: ${c} bộ` : '';
        })
        .filter(Boolean);
      const metaText = perGradeBits.length ? perGradeBits.join(' · ') : 'Chưa có bộ đề nào';

      listWrap.appendChild(
        buildSubjectGroupCard({
          group: g,
          sample,
          extraBadges: [
            h('span', { className: 'kv-chip' }, `Khối ${activeGrades.join(' · ')}`),
            h(
              'span',
              { className: 'kv-chip kv-sysbank-stat-chip' },
              `${stats.setCount} bộ đề · ${stats.questionCount.toLocaleString('vi-VN')} câu`
            ),
          ],
          meta: metaText,
          actionLabel: 'Mở kho đề →',
          onOpen: () => onOpenSubject(g, resolveDefaultGrade(g, summaryBySubId)),
        })
      );
    });
  }

  ws.setTopBar({
    title: 'Ngân hàng đề hệ thống',
    searchPlaceholder: 'Tìm môn hệ thống theo tên hoặc mã...',
    searchValue: currentFilter,
    debounceMs: 120,
    onSearch: (q) => {
      currentFilter = String(q || '').trim();
      onFilterChange?.(currentFilter);
      drawGroupedList();
    },
  });

  clearEl(bodyHost);
  bodyHost.append(
    h('div', { className: 'kv-q-head is-single-action' }, summaryMeta),
    listWrap
  );
  drawGroupedList();
}
