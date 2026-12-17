// src/features/admin/system-bank-tab/bank-grade-view.js — Tầng 2 Ngân hàng đề hệ thống: danh sách bộ đề theo khối + quét & rà soát cụm trùng AI.
import { isMissingSchemaError } from '../../../app/capabilities.js';
import { translateError } from '../../../app/errors.js';
import {
  buildSystemSetTagBadges,
  formatQtypeBreakdown,
  getExamPeriodLabel,
} from '../system-bank-viewer-modal.js';
import { openSystemBankEditorModal } from '../system-bank-editor-modal.js';
import { openSystemBankManageView } from '../system-bank-manage/system-bank-manage-shell.js';
import {
  runSubjectDedupeScan,
  fetchSubjectClusteredQuestions,
  groupQuestionsIntoClusters,
} from '../../shared/sysbank-dedupe-runner.js';
import { openDedupeClusterDrawer } from './dedupe-cluster-drawer.js';
import { createAsyncTabController } from '../../../ui/async-tab-controller.js';
import { createFlexHeadRow, animateSubviewSwap } from '../../../ui/list-rows.js';
import { createCustomSelect, createSlidingTabs } from '../../../ui/select.js';
import { h, clearEl, formatDate, renderStateBox } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

const TAG_FILTERS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'lessons', label: 'Theo bài' },
  { key: 'lesson_range', label: 'Khoảng bài' },
  { key: 'exam_period', label: 'Kỳ kiểm tra' },
];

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

async function fetchSystemLessonsForSubject(sb, subjectId) {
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

/**
 * Tạo bộ điều khiển tải và dựng danh sách bộ đề theo khối cho 1 môn hệ thống.
 */
export function createBankGradeViewController({
  sb,
  ws,
  group,
  subStage,
  headerActionSlot = null,
  getActiveGradeNum,
  getActiveTagFilter,
  setActiveTagFilter,
  getSetFilterQuery,
  setSetFilterQuery,
  onMutated,
}) {
  let activeListRenderer = null;
  let activeFilterSelect = null;
  let activeFilterTabs = null;

  const disposeFilterSelect = () => {
    activeFilterSelect?.destroy?.();
    activeFilterSelect = null;
    activeFilterTabs?.destroy?.();
    activeFilterTabs = null;
  };

  const gradeCtrl = createAsyncTabController({
    container: subStage,
    loadingText: 'Đang tải danh sách bộ đề hệ thống...',
    errorTitle: 'Không tải được danh sách bộ đề hệ thống',
    onLoad: async ({ args }) => {
      const gradeNum = args?.gradeNum ?? getActiveGradeNum();
      const subRow = group.byGrade.get(gradeNum);
      if (!subRow) {
        return { missingGrade: true, gradeNum };
      }

      const [setsRes, gradeLessons, clusterCount] = await Promise.all([
        sb.rpc('admin_list_system_bank_sets', { p_subject: subRow.id }),
        fetchSystemLessonsForSubject(sb, subRow.id),
        fetchSubjectClusteredQuestions(sb, subRow.id)
          .then((rows) => groupQuestionsIntoClusters(rows).totalClusterCount)
          .catch(() => 0),
      ]);
      if (setsRes.error) throw setsRes.error;

      return {
        missingGrade: false,
        gradeNum,
        subRow,
        sets: Array.isArray(setsRes.data) ? setsRes.data : [],
        gradeLessons,
        clusterCount,
      };
    },
    onRender: (data, { isCurrent }) => {
      activeListRenderer = null;
      disposeFilterSelect();
      clearEl(subStage);
      if (headerActionSlot) clearEl(headerActionSlot);

      if (data.missingGrade) {
        subStage.appendChild(
          renderStateBox(
            'empty',
            `Môn ${group.fullName} chưa bật ở Khối ${data.gradeNum}. Bật khối này ở tab Môn hệ thống để nạp bộ đề.`
          )
        );
        return;
      }

      const { gradeNum, subRow, sets, gradeLessons } = data;
      let clusterCount = Number(data.clusterCount || 0);
      const lessonsById = new Map(gradeLessons.map((l) => [l.id, l]));

      const reloadAfterMutation = async () => {
        await onMutated?.();
        await gradeCtrl.run({ gradeNum, animate: false });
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

      const addBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: openCreate,
        },
        '+ Thêm bộ đề'
      );

      const reviewClustersBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          disabled: sets.length === 0,
          title: 'Rà soát, giữ lại hoặc ẩn các câu trùng trong khối này',
          onClick: () => {
            openDedupeClusterDrawer({
              sb,
              subject: subRow,
              subjectDisplayName: `${group.fullName} · Khối ${gradeNum}`,
              onMutated: async (counts) => {
                if (counts && typeof counts.totalClusterCount === 'number') {
                  clusterCount = counts.totalClusterCount;
                  syncReviewClusterLabel();
                }
                await onMutated?.();
              },
            });
          },
        },
        'Cụm trùng'
      );

      function syncReviewClusterLabel() {
        reviewClustersBtn.textContent =
          clusterCount > 0 ? `Cụm trùng (${clusterCount})` : 'Cụm trùng';
      }
      syncReviewClusterLabel();

      async function refreshClusterCountBadge() {
        try {
          const rows = await fetchSubjectClusteredQuestions(sb, subRow.id);
          if (!isCurrent()) return;
          clusterCount = groupQuestionsIntoClusters(rows).totalClusterCount;
          syncReviewClusterLabel();
        } catch {
          // Giữ nguyên số hiện tại
        }
      }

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
            dedupeBtn.textContent = 'Đang quét...';
            try {
              const res = await runSubjectDedupeScan({
                sb,
                subjectId: subRow.id,
                subjectName: `${group.fullName} Khối ${gradeNum}`,
              });
              showToast(res.summaryText, 4200);
              await refreshClusterCountBadge();
            } catch (err) {
              showToast(translateError(err, 'Không quét được câu trùng lúc này.'), 4200);
            } finally {
              dedupeBusy = false;
              if (dedupeBtn.isConnected) {
                dedupeBtn.disabled = sets.length === 0;
                dedupeBtn.textContent = prevText;
              }
            }
          },
        },
        'Quét trùng AI'
      );

      const filterPillsHost = h('div', { className: 'kv-sysbank-filter-pills' });
      const setsListHost = h('div', { className: 'kv-app-stack' });

      const countByTagMode = {
        all: sets.length,
        lessons: sets.filter((s) => s.tag_mode === 'lessons').length,
        lesson_range: sets.filter((s) => s.tag_mode === 'lesson_range').length,
        exam_period: sets.filter((s) => s.tag_mode === 'exam_period').length,
      };

      const filterSelectCtrl = createCustomSelect({
        options: TAG_FILTERS.map((f) => ({
          value: f.key,
          label: `${f.label} (${countByTagMode[f.key] || 0})`,
        })),
        value: getActiveTagFilter(),
        searchable: false,
        ariaLabel: 'Lọc loại bộ đề',
        className: 'kv-sysbank-filter-cselect',
        onChange: (nextVal) => {
          const val = nextVal || 'all';
          setActiveTagFilter(val);
          filterTabsCtrl.setActive(val, false);
          renderSetsList();
        },
      });
      activeFilterSelect = filterSelectCtrl;
      const filterSelectHost = h('div', { className: 'kv-sysbank-filter-select' }, filterSelectCtrl.element);

      const filterTabsCtrl = createSlidingTabs({
        items: TAG_FILTERS.map((f) => ({
          key: f.key,
          label: f.label,
          badge: countByTagMode[f.key] || 0,
        })),
        activeKey: getActiveTagFilter(),
        ariaLabel: 'Lọc loại bộ đề',
        className: 'is-compact kv-sysbank-filter-tabs',
        onChange: (nextVal) => {
          setActiveTagFilter(nextVal);
          if (filterSelectCtrl.value !== nextVal) {
            filterSelectCtrl.value = nextVal;
          }
          renderSetsList();
        },
      });
      activeFilterTabs = filterTabsCtrl;
      filterPillsHost.appendChild(filterTabsCtrl.element);

      function syncFilterControls() {
        const activeTagFilter = getActiveTagFilter();
        if (filterSelectCtrl.value !== activeTagFilter) {
          filterSelectCtrl.value = activeTagFilter;
        }
        filterTabsCtrl.setActive(activeTagFilter, false);
      }

      function renderSetsList() {
        clearEl(setsListHost);
        const activeTagFilter = getActiveTagFilter();
        const q = getSetFilterQuery().toLowerCase();
        const filtered = sets.filter((s) => {
          if (activeTagFilter !== 'all' && s.tag_mode !== activeTagFilter) return false;
          if (!q) return true;
          return buildSetSearchHaystack(s, lessonsById).includes(q);
        });

        if (!sets.length) {
          setsListHost.appendChild(
            renderStateBox('empty', `Chưa có bộ đề hệ thống nào cho ${group.fullName} Khối ${gradeNum}.`, {
              label: '+ Thêm bộ đề',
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
                setActiveTagFilter('all');
                setSetFilterQuery('');
                if (typeof ws.setSearchValue === 'function') {
                  ws.setSearchValue('');
                } else {
                  ws.setTopBar({
                    title: `Ngân hàng đề · ${group.fullName}`,
                    searchPlaceholder: 'Tìm bộ đề theo tiêu đề, mô tả hoặc bài học...',
                    searchValue: '',
                    debounceMs: 120,
                    onSearch: (val) => {
                      setSetFilterQuery(String(val || '').trim());
                      activeListRenderer?.();
                    },
                  });
                }
                syncFilterControls();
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

          const manageBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () =>
                openSystemBankManageView({
                  sb,
                  setSummary: s,
                  subject: subRow,
                  lessons: gradeLessons,
                  initialTab: 'content',
                  onMutated: () => reloadAfterMutation(),
                  onDeleted: () => reloadAfterMutation(),
                }),
            },
            'Quản lý'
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

          const actionsCol = h('div', { className: 'kv-pill-row kv-sysbank-set-actions' }, manageBtn);

          setsListHost.appendChild(
            h(
              'div',
              { className: 'kv-app-card kv-sysbank-set-card' },
              createFlexHeadRow({
                main: mainCol,
                right: actionsCol,
                alignTop: true,
              })
            )
          );
        });
      }

      activeListRenderer = renderSetsList;

      if (headerActionSlot) {
        headerActionSlot.appendChild(addBtn);
      }

      const toolbar = h(
        'div',
        { className: 'kv-sysbank-toolbar-shell' },
        h(
          'div',
          { className: 'kv-sysbank-toolbar' },
          filterPillsHost,
          filterSelectHost,
          h(
            'div',
            { className: 'kv-pill-row kv-sysbank-toolbar-actions' },
            dedupeBtn,
            reviewClustersBtn,
            headerActionSlot ? null : addBtn
          )
        )
      );

      subStage.append(toolbar, setsListHost);
      syncFilterControls();
      renderSetsList();
    },
  });

  return {
    load(animate = false) {
      if (animate) animateSubviewSwap(subStage, 1);
      return gradeCtrl.run({ gradeNum: getActiveGradeNum(), animate });
    },
    redrawList() {
      activeListRenderer?.();
    },
    destroy() {
      disposeFilterSelect();
      gradeCtrl.destroy();
    },
  };
}
