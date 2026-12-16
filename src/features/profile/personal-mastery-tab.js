// src/features/profile/personal-mastery-tab.js — Lộ trình ôn tập cá nhân hóa & thống kê điểm mạnh/yếu theo bài học.
import { translateError } from '../../app/errors.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const LEVEL_META = {
  weak: { label: 'Cần củng cố', pillCls: 'is-bad', barCls: 'is-low' },
  medium: { label: 'Trung bình', pillCls: 'is-warn', barCls: 'is-mid' },
  strong: { label: 'Nắm vững', pillCls: 'is-ok', barCls: 'is-good' },
};

function createSvgNode(tag, attrs = null, text = null) {
  const el = document.createElementNS(SVG_NS, tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val != null) el.setAttribute(key, String(val));
    }
  }
  if (text != null) el.textContent = String(text);
  return el;
}

function localDayKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatShortDay(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function formatScore10(val) {
  if (val == null || Number.isNaN(val)) return '—';
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1).replace('.', ',');
}

/**
 * Quy đổi điểm một lượt làm bài về thang 0–10.
 * @param {object} attempt
 * @returns {number|null}
 */
export function computeAttemptScore10(attempt) {
  if (!attempt || typeof attempt !== 'object') return null;
  if (attempt.score != null && attempt.score !== '' && Number.isFinite(Number(attempt.score))) {
    const raw = Number(attempt.score);
    const normalized = raw > 10 && raw <= 100 ? raw / 10 : raw;
    return Math.min(10, Math.max(0, Math.round(normalized * 10) / 10));
  }
  const total = Number(attempt.question_count) || 0;
  if (total > 0) {
    const correct = Math.max(0, Number(attempt.correct_count) || 0);
    return Math.min(10, Math.max(0, Math.round((correct / total) * 100) / 10));
  }
  return null;
}

/**
 * Tính chuỗi ngày luyện tập (streak), điểm trung bình 10 lượt gần nhất và số lượt tuần này.
 * @param {Array<object>} attemptsList
 */
export function computeStudyRoadmapStats(attemptsList = []) {
  const valid = (Array.isArray(attemptsList) ? attemptsList : [])
    .filter((a) => a && a.submitted_at && !Number.isNaN(new Date(a.submitted_at).getTime()))
    .sort((a, b) => new Date(b.submitted_at).getTime() - new Date(a.submitted_at).getTime());

  const daySet = new Set();
  for (const a of valid) {
    daySet.add(localDayKey(new Date(a.submitted_at)));
  }

  const cursor = new Date();
  cursor.setHours(12, 0, 0, 0);
  const todayKey = localDayKey(cursor);
  const activeToday = daySet.has(todayKey);

  let streak = 0;
  if (!activeToday) {
    cursor.setDate(cursor.getDate() - 1);
  }
  while (daySet.has(localDayKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }

  const startOfWeek = new Date();
  const dayOffset = (startOfWeek.getDay() + 6) % 7; // Thứ 2 = 0 ... CN = 6
  startOfWeek.setHours(0, 0, 0, 0);
  startOfWeek.setDate(startOfWeek.getDate() - dayOffset);
  const weekStartMs = startOfWeek.getTime();
  const weekCount = valid.filter((a) => new Date(a.submitted_at).getTime() >= weekStartMs).length;

  const scoredRecent = [];
  for (const a of valid) {
    const s10 = computeAttemptScore10(a);
    if (s10 != null) {
      scoredRecent.push({
        score: s10,
        submittedAt: a.submitted_at,
        label: a.lessons?.title || (a.source === 'system_bank' ? 'Ngân hàng đề' : 'Luyện tập'),
      });
    }
    if (scoredRecent.length >= 12) break;
  }

  const top10 = scoredRecent.slice(0, 10);
  const avgRecent10 = top10.length
    ? Math.round((top10.reduce((sum, x) => sum + x.score, 0) / top10.length) * 10) / 10
    : null;

  return {
    streak,
    activeToday,
    avgRecent10,
    avgSampleCount: top10.length,
    weekCount,
    chartPoints: scoredRecent.reverse(),
  };
}

function openWrongPractice(item) {
  const payload = {
    subjectId: item.subject_id || null,
    subjectName: item.subject_name || '',
    initialTab: 'wrong',
    presetLessonId: item.lesson_id || null,
    presetLessonTitle: item.lesson_title || '',
  };
  const openHub = window.KV_CONTENT?.openStudyBankHub || window.KV_CONTENT?.openStudyBank;
  if (typeof openHub === 'function' && item.subject_id) {
    openHub(payload);
    return;
  }
  if (item.subject_id) {
    import('../content/study-bank-hub.js')
      .then((mod) => mod?.openStudyBankHub?.(payload))
      .catch(() => {});
    return;
  }
  window.KV_CONTENT?.openQuiz?.({
    mode: 'wrong',
    source: 'pool',
    title: `Ôn câu sai · ${item.lesson_title || item.subject_name || 'Bài học'}`,
    subjectId: item.subject_id || null,
    subjectName: item.subject_name || '',
    lessonId: item.lesson_id || null,
    lessonTitle: item.lesson_title || '',
  });
}

function buildStreakSummaryRow(stats) {
  const streakHint =
    stats.streak > 0
      ? stats.activeToday
        ? 'Đã giữ nhịp hôm nay'
        : 'Làm 1 bài hôm nay để nối chuỗi'
      : 'Bắt đầu chuỗi luyện tập mới';

  return h(
    'div',
    { className: 'kv-roadmap-kpi-grid' },
    h(
      'div',
      { className: `kv-roadmap-kpi${stats.streak > 0 ? ' is-streak' : ''}` },
      h('span', { className: 'kv-roadmap-kpi-val' }, `${stats.streak} ngày`),
      h('span', { className: 'kv-roadmap-kpi-lbl' }, 'Chuỗi luyện tập'),
      h('span', { className: 'kv-roadmap-kpi-sub' }, streakHint)
    ),
    h(
      'div',
      { className: 'kv-roadmap-kpi' },
      h(
        'span',
        { className: 'kv-roadmap-kpi-val' },
        stats.avgRecent10 != null ? `${formatScore10(stats.avgRecent10)}/10` : '—'
      ),
      h('span', { className: 'kv-roadmap-kpi-lbl' }, 'Điểm TB gần đây'),
      h(
        'span',
        { className: 'kv-roadmap-kpi-sub' },
        stats.avgSampleCount > 0 ? `Trên ${stats.avgSampleCount} lượt gần nhất` : 'Chưa có lượt chấm điểm'
      )
    ),
    h(
      'div',
      { className: 'kv-roadmap-kpi' },
      h('span', { className: 'kv-roadmap-kpi-val' }, `${stats.weekCount} lượt`),
      h('span', { className: 'kv-roadmap-kpi-lbl' }, 'Luyện tập tuần này'),
      h('span', { className: 'kv-roadmap-kpi-sub' }, stats.weekCount > 0 ? 'Tính từ đầu tuần (Thứ 2)' : 'Chưa làm bài tuần này')
    )
  );
}

function buildSmoothPath(coords) {
  if (!coords.length) return '';
  if (coords.length === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const p0 = coords[i];
    const p1 = coords[i + 1];
    const midX = ((p0.x + p1.x) / 2).toFixed(1);
    d += ` C ${midX} ${p0.y.toFixed(1)}, ${midX} ${p1.y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`;
  }
  return d;
}

function buildTrendPill(points) {
  if (points.length < 4) return null;
  const half = Math.floor(points.length / 2);
  const firstAvg = points.slice(0, half).reduce((s, p) => s + p.score, 0) / half;
  const secondSlice = points.slice(half);
  const secondAvg = secondSlice.reduce((s, p) => s + p.score, 0) / secondSlice.length;
  const delta = Math.round((secondAvg - firstAvg) * 10) / 10;

  if (delta >= 0.4) {
    return h('span', { className: 'kv-review-pill is-ok' }, `Tăng +${formatScore10(delta)} điểm`);
  }
  if (delta <= -0.4) {
    return h('span', { className: 'kv-review-pill is-warn' }, `Giảm ${formatScore10(Math.abs(delta))} điểm`);
  }
  return h('span', { className: 'kv-chip' }, 'Phong độ ổn định');
}

function buildProgressChartCard(points) {
  if (!points.length) return null;

  const width = 360;
  const height = 136;
  const padLeft = 28;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 24;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const coords = points.map((pt, idx) => {
    const ratioX = points.length === 1 ? 0.5 : idx / (points.length - 1);
    const x = padLeft + ratioX * plotW;
    const y = padTop + (1 - Math.max(0, Math.min(10, pt.score)) / 10) * plotH;
    return { ...pt, x, y };
  });

  const gradId = `kvRoadGrad_${Math.random().toString(36).slice(2, 8)}`;
  const svg = createSvgNode('svg', {
    class: 'kv-roadmap-svg',
    viewBox: `0 0 ${width} ${height}`,
    role: 'img',
    'aria-label': `Biểu đồ tiến bộ điểm số ${points.length} lượt gần nhất`,
  });

  const defs = createSvgNode('defs');
  const grad = createSvgNode('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' });
  grad.append(
    createSvgNode('stop', { offset: '0%', 'stop-color': '#60a5fa', 'stop-opacity': '0.32' }),
    createSvgNode('stop', { offset: '100%', 'stop-color': '#60a5fa', 'stop-opacity': '0.02' })
  );
  defs.appendChild(grad);
  svg.appendChild(defs);

  // Lưới ngang ở mốc 0, 5, 10 điểm
  for (const mark of [0, 5, 10]) {
    const y = padTop + (1 - mark / 10) * plotH;
    svg.appendChild(
      createSvgNode('line', {
        x1: padLeft,
        y1: y.toFixed(1),
        x2: width - padRight,
        y2: y.toFixed(1),
        class: 'kv-roadmap-gridline',
      })
    );
    svg.appendChild(
      createSvgNode(
        'text',
        {
          x: padLeft - 6,
          y: (y + 3.5).toFixed(1),
          'text-anchor': 'end',
          class: 'kv-roadmap-axis-text',
        },
        String(mark)
      )
    );
  }

  if (coords.length >= 2) {
    const lineD = buildSmoothPath(coords);
    const baseY = (padTop + plotH).toFixed(1);
    const areaD = `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY} L ${coords[0].x.toFixed(1)} ${baseY} Z`;
    svg.appendChild(createSvgNode('path', { d: areaD, fill: `url(#${gradId})` }));
    svg.appendChild(createSvgNode('path', { d: lineD, class: 'kv-roadmap-line' }));
  }

  // Nhãn ngày gọn dưới trục hoành (tránh chồng chữ khi có nhiều điểm)
  const step = coords.length > 7 ? Math.ceil(coords.length / 5) : 1;
  coords.forEach((pt, idx) => {
    const showLabel = idx === 0 || idx === coords.length - 1 || idx % step === 0;
    if (showLabel) {
      svg.appendChild(
        createSvgNode(
          'text',
          {
            x: pt.x.toFixed(1),
            y: height - 6,
            'text-anchor': idx === 0 ? 'start' : idx === coords.length - 1 ? 'end' : 'middle',
            class: 'kv-roadmap-axis-text',
          },
          formatShortDay(pt.submittedAt)
        )
      );
    }

    const dot = createSvgNode('circle', {
      cx: pt.x.toFixed(1),
      cy: pt.y.toFixed(1),
      r: idx === coords.length - 1 ? '4.2' : '3.2',
      class: idx === coords.length - 1 ? 'kv-roadmap-dot is-latest' : 'kv-roadmap-dot',
    });
    dot.appendChild(
      createSvgNode(
        'title',
        null,
        `${formatShortDay(pt.submittedAt)} · ${formatScore10(pt.score)}/10 · ${pt.label}`
      )
    );
    svg.appendChild(dot);
  });

  const latest = points[points.length - 1];
  return h(
    'div',
    { className: 'kv-app-card kv-roadmap-chart-card' },
    h(
      'div',
      { className: 'kv-roadmap-chart-head' },
      h(
        'div',
        null,
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Tiến bộ điểm số gần đây'),
        h(
          'p',
          { className: 'kv-meta-line' },
          `${points.length} lượt làm gần nhất (thang 10) · Lượt mới nhất: ${formatScore10(latest.score)}/10`
        )
      ),
      buildTrendPill(points)
    ),
    h('div', { className: 'kv-roadmap-chart-wrap' }, svg)
  );
}

/**
 * Chọn tối đa 3 bài cần ưu tiên ôn lại nhất (ưu tiên tỉ lệ đúng thấp nhất, cùng mức ưu tiên nhiều câu sai nhất).
 * @param {Array<object>} items
 * @param {number} [limit]
 */
export function pickTopWeakLessons(items = [], limit = 3) {
  const candidates = (Array.isArray(items) ? items : []).filter((it) => {
    const pct = Number(it.accuracy_pct);
    const wrong = Number(it.wrong_count) || 0;
    return wrong > 0 || (Number.isFinite(pct) && pct < 100);
  });

  candidates.sort((a, b) => {
    const pctDiff = (Number(a.accuracy_pct) || 0) - (Number(b.accuracy_pct) || 0);
    if (pctDiff !== 0) return pctDiff;
    const wrongDiff = (Number(b.wrong_count) || 0) - (Number(a.wrong_count) || 0);
    if (wrongDiff !== 0) return wrongDiff;
    return (Number(b.answers_count) || 0) - (Number(a.answers_count) || 0);
  });

  return candidates.slice(0, limit);
}

function buildTopWeakSection(allItems) {
  const topWeak = pickTopWeakLessons(allItems, 3);
  if (!topWeak.length) return null;

  return h(
    'div',
    { className: 'kv-app-card kv-roadmap-weak-box' },
    h(
      'div',
      { className: 'kv-roadmap-weak-head' },
      h(
        'div',
        null,
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Gợi ý Top 3 bài cần ôn nhất'),
        h('p', { className: 'kv-meta-line' }, 'Ưu tiên những bài có tỉ lệ đúng thấp hoặc còn nhiều câu làm sai.')
      )
    ),
    h(
      'div',
      { className: 'kv-roadmap-weak-list' },
      ...topWeak.map((item, idx) => {
        const pct = Math.max(0, Math.min(100, Number(item.accuracy_pct) || 0));
        const wrongCnt = Math.max(0, Number(item.wrong_count) || 0);
        const meta = LEVEL_META[item.level] || LEVEL_META.weak;
        return h(
          'div',
          { className: 'kv-roadmap-weak-item' },
          h('span', { className: 'kv-roadmap-rank', 'aria-hidden': 'true' }, `#${idx + 1}`),
          h(
            'div',
            { className: 'kv-roadmap-weak-info' },
            h('div', { className: 'kv-roadmap-weak-title' }, item.lesson_title || 'Tổng hợp môn'),
            h(
              'div',
              { className: 'kv-roadmap-weak-meta' },
              h('span', { className: 'kv-chip' }, item.subject_name || 'Môn học'),
              h('span', { className: `kv-review-pill ${meta.pillCls}` }, `Đúng ${pct}%`),
              wrongCnt > 0 ? h('span', { className: 'kv-roadmap-wrong-cnt' }, `${wrongCnt} câu sai`) : null
            )
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm kv-roadmap-action-btn',
              onClick: () => openWrongPractice(item),
            },
            'Ôn ngay'
          )
        );
      })
    )
  );
}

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
            onClick: () => openWrongPractice(item),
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
 * Hiển thị lộ trình ôn tập cá nhân hóa (streak, biểu đồ tiến bộ, Top 3 bài cần ôn) và danh sách điểm mạnh/yếu.
 * @param {HTMLElement} listHost
 * @param {object|null} masteryData
 * @param {string} [query]
 * @param {Array<object>} [attemptsList]
 */
export function renderPersonalMasteryList(listHost, masteryData, query = '', attemptsList = []) {
  clearEl(listHost);
  const allItems = Array.isArray(masteryData?.items) ? masteryData.items : [];
  const attempts = Array.isArray(attemptsList) ? attemptsList : [];

  if (!allItems.length && !attempts.length) {
    listHost.appendChild(
      renderStateBox('empty', 'Hoàn thành ít nhất một bài luyện tập để xem lộ trình ôn tập và điểm mạnh yếu theo bài học.')
    );
    return;
  }

  const q = String(query || '').trim().toLowerCase();

  // Chỉ hiển thị khu vực Lộ trình ôn tập tổng quan khi không lọc tìm kiếm hẹp
  if (!q) {
    if (attempts.length > 0) {
      const stats = computeStudyRoadmapStats(attempts);
      listHost.appendChild(buildStreakSummaryRow(stats));
      const chartCard = buildProgressChartCard(stats.chartPoints);
      if (chartCard) listHost.appendChild(chartCard);
    }

    const topWeakSection = buildTopWeakSection(allItems);
    if (topWeakSection) listHost.appendChild(topWeakSection);
  }

  if (!allItems.length) {
    listHost.appendChild(
      renderStateBox('empty', 'Chưa có thống kê theo từng bài học. Tiếp tục làm thêm bài để mở phân tích chi tiết.', {
        inline: true,
      })
    );
    return;
  }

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
