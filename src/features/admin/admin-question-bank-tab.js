// src/features/admin/admin-question-bank-tab.js — Tab "Ngân hàng đề" trong Quản trị hệ thống (2 tầng .kv-mws: Danh sách môn hệ thống -> Chi tiết khối & bộ đề).
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { groupSubjectsBySlug } from './admin-subjects-tab.js';
import { renderSubjectDetailBadge } from './subject-ui-parts.js';
import { createSubjectDetailNavController } from '../shared/subject-crud-parts.js';
import {
  normalizeSummaryMap,
  getGroupStats,
  resolveDefaultGrade,
  renderBankSubjectListView,
} from './system-bank-tab/bank-subject-list.js';
import { createBankGradeViewController } from './system-bank-tab/bank-grade-view.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { createSlidingTabs, iconArrowLeft } from '../../ui/select.js';
import { animateSubviewSwap } from '../../ui/list-rows.js';
import { h, clearEl } from '../../ui/dom.js';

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

  const runDetailCleanup = () => {
    if (!detailCleanup) return;
    try {
      detailCleanup();
    } catch {
      // Bỏ qua
    }
    detailCleanup = null;
  };

  const navCtrl = createSubjectDetailNavController({
    navId: 'kv-admin-bank-detail',
    bodyHost,
    isOpen: () => Boolean(activeSubjectSlug),
    onBack: () => {
      activeSubjectSlug = null;
      setFilterQuery = '';
      activeTagFilter = 'all';
      renderView(-1);
    },
  });

  async function fetchBaseData() {
    const has05b = await probeSchema05b(sb);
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

    return {
      subs: subRes.data || [],
      summaryBySubId: normalizeSummaryMap(sumRes.data),
    };
  }

  async function refreshSummaryOnly() {
    const { data, error } = await sb.rpc('admin_list_system_bank_summary');
    if (!error) {
      summaryBySubId = normalizeSummaryMap(data);
    }
  }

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

    let gradeTabs = null;
    const gradeTabsHost = h('div');
    const headerActionSlot = h('div', { className: 'kv-sysbank-subview-actions' });

    const gradeView = createBankGradeViewController({
      sb,
      ws,
      group,
      subStage,
      headerActionSlot,
      getActiveGradeNum: () => activeGradeNum,
      getActiveTagFilter: () => activeTagFilter,
      setActiveTagFilter: (next) => {
        activeTagFilter = next;
      },
      getSetFilterQuery: () => setFilterQuery,
      setSetFilterQuery: (next) => {
        setFilterQuery = next;
      },
      onMutated: async () => {
        await refreshSummaryOnly();
        syncHeaderSummaryChip();
        syncGradeTabsBadges();
      },
    });
    cleanups.push(() => gradeView.destroy());

    const mountGradeTabs = () => {
      gradeTabs?.destroy?.();
      clearEl(gradeTabsHost);
      gradeTabs = createSlidingTabs({
        className: 'is-full',
        ariaLabel: 'Chọn khối lớp',
        activeKey: String(activeGradeNum),
        items: buildGradeTabItems(),
        onChange: (key) => {
          activeGradeNum = Number(key);
          activeTagFilter = 'all';
          gradeView.load(true);
        },
      });
      gradeTabsHost.appendChild(gradeTabs.element);
    };

    const syncGradeTabsBadges = () => {
      if (typeof gradeTabs?.updateBadges === 'function') {
        const map = {};
        for (const g of [10, 11, 12]) {
          const subRow = group.byGrade.get(g);
          const count = subRow ? summaryBySubId.get(subRow.id)?.setCount || 0 : 0;
          map[String(g)] = count > 0 ? String(count) : null;
        }
        gradeTabs.updateBadges(map);
      } else {
        mountGradeTabs();
      }
    };

    mountGradeTabs();
    cleanups.push(() => gradeTabs?.destroy?.());

    ws.setTopBar({
      title: `Ngân hàng đề · ${group.fullName}`,
      searchPlaceholder: 'Tìm bộ đề theo tiêu đề, mô tả hoặc bài học...',
      searchValue: setFilterQuery,
      debounceMs: 120,
      onSearch: (q) => {
        setFilterQuery = String(q || '').trim();
        gradeView.redrawList();
      },
    });

    clearEl(bodyHost);
    bodyHost.append(
      h(
        'div',
        { className: 'kv-subview-bar kv-sysbank-subview-bar' },
        h(
          'div',
          { className: 'kv-sysbank-subview-left' },
          backBtn,
          renderSubjectDetailBadge({
            subject: sample,
            name: group.fullName,
            badgeEl: subjectStatChip,
          })
        ),
        headerActionSlot
      ),
      gradeTabsHost,
      subStage
    );

    gradeView.load(false);
  }

  function renderView(dir = 0) {
    ws.scrollToTop();
    if (activeSubjectSlug) {
      const groups = groupSubjectsBySlug(cachedSubs);
      const target = groups.find((g) => g.slug === activeSubjectSlug);
      if (target) {
        renderDetailView(target);
        navCtrl.sync(true);
        if (dir !== 0) animateSubviewSwap(bodyHost, dir);
        return;
      }
      activeSubjectSlug = null;
    }
    navCtrl.sync(false);
    runDetailCleanup();
    renderBankSubjectListView({
      bodyHost,
      ws,
      cachedSubs,
      summaryBySubId,
      subFilter,
      onFilterChange: (next) => {
        subFilter = next;
      },
      onOpenSubject: (group, defaultGrade) => {
        activeSubjectSlug = group.slug;
        activeGradeNum = defaultGrade;
        activeTagFilter = 'all';
        setFilterQuery = '';
        renderView(1);
      },
    });
    if (dir !== 0) animateSubviewSwap(bodyHost, dir);
  }

  const baseCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải Ngân hàng đề hệ thống...',
    errorTitle: 'Không tải được Ngân hàng đề hệ thống',
    onLoad: () => fetchBaseData(),
    onRender: (data) => {
      cachedSubs = data.subs;
      summaryBySubId = data.summaryBySubId;
      renderView(0);
    },
  });

  setSubCleanup(() => {
    baseCtrl.destroy();
    navCtrl.clear();
    runDetailCleanup();
  });

  ws.setTopBar({ title: 'Ngân hàng đề hệ thống' });
  await baseCtrl.run();
}
