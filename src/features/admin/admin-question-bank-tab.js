// src/features/admin/admin-question-bank-tab.js — Tab "Ngân hàng đề" trong Quản trị hệ thống (2 tầng .kv-mws: Danh sách môn hệ thống -> Chi tiết khối & bộ đề).
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { groupSubjectsBySlug } from './admin-subjects-tab.js';
import { renderSubjectHead } from './subject-style-picker.js';
import { renderSubjectDetailBadge } from './subject-ui-parts.js';
import {
  openSystemBankViewerModal,
  buildSystemSetTagBadges,
  formatQtypeBreakdown,
  getExamPeriodLabel,
} from './system-bank-viewer-modal.js';
import { openSystemBankEditorModal } from './system-bank-editor-modal.js';
import { runAdminAiDedupeCluster } from '../upload/question-fingerprint.js';
import { createSlidingTabs, iconArrowLeft } from '../../ui/select.js';
import { createFlexHeadRow, animateSubviewSwap } from '../../ui/list-rows.js';
import { h, clearEl, formatDate, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import { showToast } from '../../ui/toast.js';

const TAG_FILTERS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'lessons', label: 'Theo bài' },
  { key: 'lesson_range', label: 'Khoảng bài' },
  { key: 'exam_period', label: 'Kỳ kiểm tra' },
];

const DETAIL_NAV_ID = 'kv-admin-bank-detail';

function normalizeSummaryMap(rows) {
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

function getGroupStats(group, summaryBySubId) {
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

function resolveDefaultGrade(group, summaryBySubId) {
  for (const g of [12, 11, 10]) {
    const row = group.byGrade.get(g);
    if (row && (summaryBySubId.get(row.id)?.setCount || 0) > 0) return g;
  }
  for (const g of [10, 11, 12]) {
    if (group.byGrade.has(g)) return g;
  }
  return 10;
}

function buildSetSearchHaystack(set, lessonsById) {
  const parts = [set.title || '', set.description || ''];
  if (set.exam_period) parts.push(getExamPeriodLabel(set.exam_period));
  if (Array.isArray(set.lesson_ids)) {
    for (const lid of set.lesson_ids) {
      const t = lessonsById.get(lid)?.title;
      if (t) parts.push(t);
    }
  }
  if (Array.isArray(set.lesson_titles)) parts.push(...set.lesson_titles);
  if (set.lesson_from_id && lessonsById.has(set.lesson_from_id)) {
    parts.push(lessonsById.get(set.lesson_from_id).title);
  }
  if (set.lesson_to_id && lessonsById.has(set.lesson_to_id)) {
    parts.push(lessonsById.get(set.lesson_to_id).title);
  }
  if (set.lesson_from_title) parts.push(set.lesson_from_title);
  if (set.lesson_to_title) parts.push(set.lesson_to_title);
  return parts.join(' ').toLowerCase();
}

export async function renderAdminQuestionBankTab({ sb, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);

  let subFilter = '';
  let cachedSubs = [];
  let summaryBySubId = new Map();
  let activeSubjectSlug = null;
  let activeGradeNum = 10;
  let activeTagFilter = 'all';
  let setFilterQuery = '';
  let detailCleanup = null;

  const has05b = await probeSchema05b(sb);

  const runDetailCleanup = () => {
    if (!detailCleanup) return;
    try {
      detailCleanup();
    } catch {
      // Bỏ qua
    }
    detailCleanup = null;
  };

  const syncDetailNavLayer = (isDetailOpen) => {
    if (isDetailOpen) {
      pushNavLayer({
        id: DETAIL_NAV_ID,
        priority: NAV_PRIORITIES.SUBVIEW,
        trackHistory: false,
        isOpen: () => Boolean(activeSubjectSlug && bodyHost.isConnected),
        onBack: () => {
          if (!activeSubjectSlug) return;
          activeSubjectSlug = null;
          setFilterQuery = '';
          activeTagFilter = 'all';
          renderView(-1);
        },
      });
    } else {
      removeNavLayer(DETAIL_NAV_ID);
    }
  };

  setSubCleanup(() => {
    removeNavLayer(DETAIL_NAV_ID);
    runDetailCleanup();
  });

  async function fetchBaseData() {
    let subPromise;
    if (has05b) {
      subPromise = sb
        .from('subjects')
        .select('id, grade_id, name, full_name, slug, sort, is_hidden, school_id, color_light, color_dark')
        .is('school_id', null)
        .order('sort')
        .order('grade_id');
    } else {
      subPromise = sb
        .from('subjects')
        .select('id, grade_id, name, slug, sort')
        .order('sort')
        .order('grade_id');
    }

    const [subResInitial, sumRes] = await Promise.all([
      subPromise,
      sb.rpc('admin_list_system_bank_summary'),
    ]);

    let subRes = subResInitial;
    if (subRes.error && has05b && isMissingSchemaError(subRes.error)) {
      subRes = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, sort, is_hidden, school_id')
        .is('school_id', null)
        .order('sort')
        .order('grade_id');
    }
    if (subRes.error) throw subRes.error;
    if (sumRes.error) throw sumRes.error;

    cachedSubs = subRes.data || [];
    summaryBySubId = normalizeSummaryMap(sumRes.data);
  }

  async function refreshSummaryOnly() {
    const { data, error } = await sb.rpc('admin_list_system_bank_summary');
    if (!error) {
      summaryBySubId = normalizeSummaryMap(data);
    }
  }

  async function fetchSystemLessonsForSubject(subjectId) {
    let res = await sb
      .from('lessons')
      .select('id, subject_id, school_id, title, sort')
      .eq('subject_id', subjectId)
      .is('school_id', null)
      .order('sort');
    if (res.error && isMissingSchemaError(res.error)) {
      res = await sb
        .from('lessons')
        .select('id, subject_id, title, sort')
        .eq('subject_id', subjectId)
        .order('sort');
    }
    if (res.error) throw res.error;
    return res.data || [];
  }

  // ==================== TẦNG 1: DANH SÁCH MÔN HỆ THỐNG ====================
  function renderListView() {
    runDetailCleanup();

    const summaryMeta = h('span', { className: 'kv-app-meta kv-sysbank-stat-line', style: { margin: 0 } }, '');
    const listWrap = h('div', { className: 'kv-app-stack' });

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

      const q = subFilter.toLowerCase();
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

        const openSub = () => {
          activeSubjectSlug = g.slug;
          activeGradeNum = resolveDefaultGrade(g, summaryBySubId);
          activeTagFilter = 'all';
          setFilterQuery = '';
          renderView(1);
        };

        listWrap.appendChild(
          h(
            'div',
            {
              className: 'kv-subject-group-card',
              role: 'button',
              tabindex: '0',
              onClick: openSub,
              onKeydown: (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openSub();
                }
              },
            },
            renderSubjectHead({
              subject: sample,
              name: g.name,
              fullName: g.fullName,
              extraBadges: [
                h('span', { className: 'kv-chip' }, `Khối ${activeGrades.join(' · ')}`),
                h(
                  'span',
                  { className: 'kv-chip kv-sysbank-stat-chip' },
                  `${stats.setCount} bộ đề · ${stats.questionCount.toLocaleString('vi-VN')} câu`
                ),
              ],
              meta: metaText,
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: (e) => {
                  e.stopPropagation();
                  openSub();
                },
              },
              'Mở kho đề →'
            )
          )
        );
      });
    }

    ws.setTopBar({
      title: 'Ngân hàng đề hệ thống',
      searchPlaceholder: 'Tìm môn hệ thống theo tên hoặc mã...',
      searchValue: subFilter,
      debounceMs: 120,
      onSearch: (q) => {
        subFilter = String(q || '').trim();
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

  // ==================== TẦNG 2: CHI TIẾT MÔN THEO KHỐI 10 | 11 | 12 ====================
  function renderDetailView(group) {
    runDetailCleanup();
    const sample = group.rows[0];
    const cleanups = [];
    detailCleanup = () => cleanups.forEach((fn) => fn());

    if (![10, 11, 12].includes(activeGradeNum)) {
      activeGradeNum = resolveDefaultGrade(group, summaryBySubId);
    }

    const backBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-back-pill',
        onClick: () => {
          activeSubjectSlug = null;
          setFilterQuery = '';
          activeTagFilter = 'all';
          renderView(-1);
        },
      },
      iconArrowLeft(),
      'Quay về'
    );

    const subjectStatChip = h('span', { className: 'kv-chip kv-sysbank-stat-chip' }, '');
    const syncHeaderSummaryChip = () => {
      const st = getGroupStats(group, summaryBySubId);
      subjectStatChip.textContent = `${st.setCount} bộ đề · ${st.questionCount.toLocaleString('vi-VN')} câu`;
    };
    syncHeaderSummaryChip();

    const subStage = h('div', { className: 'kv-app-stack' });
    let activeListRenderer = null;
    let loadToken = 0;

    ws.setTopBar({
      title: `Ngân hàng đề · ${group.fullName}`,
      searchPlaceholder: 'Tìm bộ đề theo tiêu đề, mô tả hoặc bài học...',
      searchValue: setFilterQuery,
      debounceMs: 120,
      onSearch: (q) => {
        setFilterQuery = String(q || '').trim();
        activeListRenderer?.();
      },
    });

    const buildGradeTabItems = () =>
      [10, 11, 12].map((g) => {
        const subRow = group.byGrade.get(g);
        const count = subRow ? summaryBySubId.get(subRow.id)?.setCount || 0 : 0;
        return {
          key: String(g),
          label: `Khối ${g}`,
          badge: count > 0 ? String(count) : undefined,
        };
      });

    let gradeTabs = createSlidingTabs({
      className: 'is-full',
      ariaLabel: 'Chọn khối lớp',
      activeKey: String(activeGradeNum),
      items: buildGradeTabItems(),
      onChange: (key) => {
        activeGradeNum = Number(key);
        activeTagFilter = 'all';
        loadGradeScope(true);
      },
    });
    const gradeTabsHost = h('div', null, gradeTabs.element);
    cleanups.push(() => gradeTabs.destroy());

    function rebuildGradeTabsBadges() {
      gradeTabs.destroy();
      clearEl(gradeTabsHost);
      gradeTabs = createSlidingTabs({
        className: 'is-full',
        ariaLabel: 'Chọn khối lớp',
        activeKey: String(activeGradeNum),
        items: buildGradeTabItems(),
        onChange: (key) => {
          activeGradeNum = Number(key);
          activeTagFilter = 'all';
          loadGradeScope(true);
        },
      });
      gradeTabsHost.appendChild(gradeTabs.element);
    }

    async function loadGradeScope(animate = false) {
      const myToken = ++loadToken;
      activeListRenderer = null;
      clearEl(subStage);
      if (animate) animateSubviewSwap(subStage, 1);

      const subRow = group.byGrade.get(activeGradeNum);
      if (!subRow) {
        subStage.appendChild(
          renderStateBox(
            'empty',
            `Môn ${group.fullName} chưa bật ở Khối ${activeGradeNum}. Bật khối này ở tab Môn hệ thống để nạp bộ đề.`
          )
        );
        return;
      }

      subStage.appendChild(renderStateBox('loading', `Đang tải bộ đề ${group.fullName} Khối ${activeGradeNum}...`));

      try {
        const [setsRes, gradeLessons] = await Promise.all([
          sb.rpc('admin_list_system_bank_sets', { p_subject: subRow.id }),
          fetchSystemLessonsForSubject(subRow.id),
        ]);
        if (myToken !== loadToken) return;
        if (setsRes.error) throw setsRes.error;

        const sets = Array.isArray(setsRes.data) ? setsRes.data : [];
        const lessonsById = new Map(gradeLessons.map((l) => [l.id, l]));

        const reloadAfterMutation = async () => {
          await refreshSummaryOnly();
          syncHeaderSummaryChip();
          rebuildGradeTabsBadges();
          await loadGradeScope(false);
        };

        const openCreate = () => {
          openSystemBankEditorModal({
            sb,
            subject: subRow,
            lessons: gradeLessons,
            setId: null,
            onSaved: () => reloadAfterMutation(),
          });
        };

        const openEdit = (targetSetId) => {
          openSystemBankEditorModal({
            sb,
            subject: subRow,
            lessons: gradeLessons,
            setId: targetSetId,
            onSaved: () => reloadAfterMutation(),
          });
        };

        const addBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: openCreate,
          },
          '+ Thêm bài hệ thống'
        );

        let dedupeBusy = false;
        const dedupeBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            disabled: sets.length === 0,
            title: 'Quét và gom cụm câu hỏi trùng lặp hoặc cùng dạng trên toàn bộ khối này bằng AI',
            onClick: async () => {
              if (dedupeBusy) return;
              dedupeBusy = true;
              dedupeBtn.disabled = true;
              const prevText = dedupeBtn.textContent;
              dedupeBtn.textContent = 'Đang quét câu trùng...';
              try {
                const { data: allQs, error: drawErr } = await sb.rpc('system_bank_draw_questions', {
                  p_subject: subRow.id,
                  p_filter_mode: 'all',
                });
                if (drawErr) throw drawErr;
                const list = Array.isArray(allQs) ? allQs : [];
                if (list.length < 2) {
                  showToast('Cần ít nhất 2 câu hỏi trong khối này để quét trùng.');
                  return;
                }
                const res = await runAdminAiDedupeCluster({
                  sb,
                  subjectId: subRow.id,
                  subjectName: `${group.fullName} Khối ${activeGradeNum}`,
                  targetQuestions: list,
                  existingQuestions: [],
                });
                const updates = Array.isArray(res?.updates) ? res.updates : [];
                if (updates.length > 0) {
                  const { error: updErr } = await sb.rpc('admin_update_system_bank_dedupe_clusters', {
                    p_subject: subRow.id,
                    p_updates: updates,
                  });
                  if (updErr) throw updErr;
                }
                const dupC = Number(res?.clustersAssigned || 0);
                const varC = Number(res?.variantsAssigned || 0);
                const pairsC = Number(res?.pairsChecked || 0);
                if (dupC > 0 || varC > 0) {
                  const bits = [
                    dupC > 0 ? `${dupC} nhóm câu trùng` : '',
                    varC > 0 ? `${varC} nhóm cùng dạng` : '',
                    pairsC > 0 ? `kiểm tra ${pairsC} cặp` : '',
                  ].filter(Boolean);
                  showToast(`Đã quét ${list.length} câu: ${bits.join(' · ')}.`, 4200);
                } else if (res?.warning) {
                  showToast(`Đã quét ${list.length} câu (cục bộ): ${res.warning}`, 4200);
                } else {
                  showToast(`Đã quét ${list.length} câu, không phát hiện câu trùng lặp.`, 3500);
                }
              } catch (err) {
                showToast(translateError(err, 'Không quét được câu trùng lúc này.'), 4200);
              } finally {
                dedupeBusy = false;
                dedupeBtn.disabled = sets.length === 0;
                dedupeBtn.textContent = prevText;
              }
            },
          },
          'Quét câu trùng (AI)'
        );

        const filterPillsHost = h('div', { className: 'kv-sysbank-filter-pills' });
        const setsListHost = h('div', { className: 'kv-app-stack' });

        const countByTagMode = {
          all: sets.length,
          lessons: sets.filter((s) => s.tag_mode === 'lessons').length,
          lesson_range: sets.filter((s) => s.tag_mode === 'lesson_range').length,
          exam_period: sets.filter((s) => s.tag_mode === 'exam_period').length,
        };

        function drawFilterPills() {
          clearEl(filterPillsHost);
          TAG_FILTERS.forEach((f) => {
            const count = countByTagMode[f.key] || 0;
            filterPillsHost.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: `kv-sysbank-filter-pill${activeTagFilter === f.key ? ' is-active' : ''}`,
                  onClick: () => {
                    activeTagFilter = f.key;
                    drawFilterPills();
                    renderSetsList();
                  },
                },
                `${f.label} (${count})`
              )
            );
          });
        }

        function renderSetsList() {
          clearEl(setsListHost);
          const q = setFilterQuery.toLowerCase();
          const filtered = sets.filter((s) => {
            if (activeTagFilter !== 'all' && s.tag_mode !== activeTagFilter) return false;
            if (!q) return true;
            return buildSetSearchHaystack(s, lessonsById).includes(q);
          });

          if (!sets.length) {
            setsListHost.appendChild(
              renderStateBox('empty', `Chưa có bộ đề hệ thống nào cho ${group.fullName} Khối ${activeGradeNum}.`, {
                label: '+ Thêm bài hệ thống',
                onClick: openCreate,
              })
            );
            return;
          }

          if (!filtered.length) {
            setsListHost.appendChild(
              renderStateBox('empty', 'Không có bộ đề nào khớp bộ lọc hiện tại.', {
                label: 'Xóa bộ lọc',
                onClick: () => {
                  activeTagFilter = 'all';
                  setFilterQuery = '';
                  ws.setTopBar({
                    title: `Ngân hàng đề · ${group.fullName}`,
                    searchPlaceholder: 'Tìm bộ đề theo tiêu đề, mô tả hoặc bài học...',
                    searchValue: '',
                    debounceMs: 120,
                    onSearch: (val) => {
                      setFilterQuery = String(val || '').trim();
                      activeListRenderer?.();
                    },
                  });
                  drawFilterPills();
                  renderSetsList();
                },
              })
            );
            return;
          }

          filtered.forEach((s) => {
            const qTotal = Number(s.question_count ?? s.total_questions ?? 0) || 0;
            const breakdown = formatQtypeBreakdown({
              mcq: Number(s.mcq_count || 0),
              tf: Number(s.tf_count || 0),
              short: Number(s.short_count || 0),
            });
            const metaLine = [
              breakdown ? `${qTotal} câu (${breakdown})` : `${qTotal} câu`,
              s.updated_at || s.created_at ? `Cập nhật ${formatDate(s.updated_at || s.created_at)}` : '',
            ]
              .filter(Boolean)
              .join(' · ');

            const viewBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () =>
                  openSystemBankViewerModal({
                    sb,
                    setId: s.id,
                    setSummary: s,
                    subject: subRow,
                    lessons: gradeLessons,
                    onEdit: () => openEdit(s.id),
                  }),
              },
              'Xem'
            );

            const editBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () => openEdit(s.id),
              },
              'Sửa'
            );

            const deleteBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-danger is-sm',
                onClick: () => {
                  openConfirmDialog({
                    title: `Xóa bộ đề "${s.title}"?`,
                    message:
                      'Bộ đề sẽ được ẩn khỏi Ngân hàng đề hệ thống. Lịch sử làm bài trước đó của học sinh vẫn được giữ nguyên.',
                    confirmText: 'Xóa bộ đề',
                    danger: true,
                    onConfirm: async () => {
                      const { error } = await sb.rpc('admin_delete_system_bank_set', { p_set: s.id });
                      if (error) {
                        showToast(translateError(error, 'Không xóa được bộ đề.'));
                        return false;
                      }
                      showToast(`Đã xóa bộ đề "${s.title}".`);
                      await reloadAfterMutation();
                      return true;
                    },
                  });
                },
              },
              'Xóa'
            );

            const mainCol = h(
              'div',
              { className: 'kv-sysbank-set-main' },
              h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, s.title || 'Bộ đề không tên'),
              s.description
                ? h('p', { className: 'kv-app-desc kv-sysbank-set-desc' }, s.description)
                : null,
              h(
                'div',
                { className: 'kv-pill-row kv-sysbank-tag-row' },
                ...buildSystemSetTagBadges(s, lessonsById)
              ),
              h('p', { className: 'kv-app-meta kv-sysbank-stat-line' }, metaLine)
            );

            const actionsCol = h('div', { className: 'kv-pill-row kv-sysbank-set-actions' }, viewBtn, editBtn, deleteBtn);

            setsListHost.appendChild(
              h(
                'div',
                { className: 'kv-app-card kv-sysbank-set-card' },
                createFlexHeadRow({
                  main: mainCol,
                  right: actionsCol,
                  multiAction: true,
                  alignTop: true,
                })
              )
            );
          });
        }

        activeListRenderer = renderSetsList;

        const toolbar = h(
          'div',
          { className: 'kv-sysbank-toolbar' },
          filterPillsHost,
          h('div', { className: 'kv-pill-row kv-sysbank-toolbar-actions' }, dedupeBtn, addBtn)
        );

        await swapLoadingToContent(subStage, () => {
          subStage.append(toolbar, setsListHost);
          drawFilterPills();
          renderSetsList();
        });
      } catch (err) {
        if (myToken !== loadToken) return;
        clearEl(subStage);
        subStage.appendChild(renderStateBox('error', translateError(err, 'Không tải được danh sách bộ đề hệ thống.')));
      }
    }

    clearEl(bodyHost);
    bodyHost.append(
      h(
        'div',
        { className: 'kv-subview-bar' },
        backBtn,
        renderSubjectDetailBadge({
          subject: sample,
          name: group.fullName,
          badgeEl: subjectStatChip,
        })
      ),
      gradeTabsHost,
      subStage
    );

    loadGradeScope(false);
  }

  function renderView(dir = 0) {
    ws.scrollToTop();
    if (activeSubjectSlug) {
      const groups = groupSubjectsBySlug(cachedSubs);
      const target = groups.find((g) => g.slug === activeSubjectSlug);
      if (target) {
        renderDetailView(target);
        syncDetailNavLayer(true);
        if (dir !== 0) animateSubviewSwap(bodyHost, dir);
        return;
      }
      activeSubjectSlug = null;
    }
    syncDetailNavLayer(false);
    renderListView();
    if (dir !== 0) animateSubviewSwap(bodyHost, dir);
  }

  bodyHost.appendChild(renderStateBox('loading', 'Đang tải Ngân hàng đề hệ thống...'));
  try {
    await fetchBaseData();
    await swapLoadingToContent(bodyHost, () => renderView(0));
  } catch (err) {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được Ngân hàng đề hệ thống.')));
  }
}
