// src/features/editor/picker/picker-filters.js — Chuẩn hóa metadata lọc & thanh bộ lọc Ngân hàng đề hệ thống.
import { EXAM_PERIOD_OPTIONS } from '../../admin/system-bank-viewer-modal.js';
import {
  createCheckPill,
  createCustomSelect,
  createMultiSelectDropdown,
  createSlidingTabs,
} from '../../../ui/select.js';
import { h, clearEl, createSearchInputBox } from '../../../ui/dom.js';

export const FILTER_MODE_TABS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'lessons', label: 'Theo bài' },
  { key: 'lesson_range', label: 'Khoảng bài' },
  { key: 'exam_period', label: 'Kỳ kiểm tra' },
];

export const TYPE_FILTERS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'mcq', label: 'Nhiều lựa chọn' },
  { key: 'tf', label: 'Đúng / Sai' },
  { key: 'short', label: 'Trả lời ngắn' },
];

export function normalizeFilterMeta(raw) {
  const obj = Array.isArray(raw) ? raw[0] : raw;
  const lessons = Array.isArray(obj?.lessons)
    ? [...obj.lessons].sort((a, b) => Number(a.sort || 0) - Number(b.sort || 0))
    : [];
  const periodCounts = new Map();
  if (Array.isArray(obj?.exam_periods)) {
    for (const ep of obj.exam_periods) {
      const k = ep?.key || ep?.exam_period || ep?.value;
      if (k) periodCounts.set(String(k), Number(ep.count || 0) || 0);
    }
  }
  return {
    systemSubjectId: obj?.system_subject_id || null,
    lessons,
    periodCounts,
    totalBankQuestions: Number(obj?.total_bank_questions || 0) || 0,
  };
}

export function mountFilterToolbar(toolbar, state, { onQueryChange, onTypeChange }) {
  const searchBox = createSearchInputBox({
    placeholder: 'Tìm theo nội dung câu hỏi hoặc tên bộ đề...',
    ariaLabel: 'Tìm theo nội dung câu hỏi hoặc tên bộ đề',
    style: { flex: '1 1 220px', width: 'auto', minWidth: '0' },
    onInput: (val) => {
      state.query = val.trim().toLowerCase();
      onQueryChange();
    },
  });

  const typeTabs = createSlidingTabs({
    items: TYPE_FILTERS,
    activeKey: state.activeType,
    ariaLabel: 'Lọc dạng câu hỏi',
    className: 'is-compact',
    onChange: (nextType) => {
      state.activeType = nextType;
      onTypeChange();
    },
  });
  state.rootCleanups?.push(() => typeTabs.destroy());
  toolbar.append(searchBox.element, typeTabs.element);
}

function renderLessonsSubFilter(subBarHost, state, subBarCleanups, onFilterChange) {
  if (!state.meta.lessons.length) {
    subBarHost.appendChild(
      h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Môn học này chưa có danh sách bài học hệ thống.')
    );
    return;
  }

  const multi = createMultiSelectDropdown({
    options: state.meta.lessons.map((l) => ({ value: l.id, label: l.title })),
    values: state.selectedLessonIds,
    placeholder: 'Chọn một hoặc nhiều bài học...',
    emptyText: 'Chưa có bài học',
    summaryUnit: 'bài',
    searchPlaceholder: 'Tìm bài học...',
    ariaLabel: 'Chọn bài học cần lọc',
    style: { flex: '1 1 240px', minWidth: '0' },
    onChange: (vals) => {
      state.selectedLessonIds = vals;
      onFilterChange();
    },
  });

  const coverPill = createCheckPill({
    label: 'Gồm đề khoảng bài',
    checked: state.includeCoveringRanges,
    onChange: (checked) => {
      state.includeCoveringRanges = checked;
      onFilterChange();
    },
  });

  subBarCleanups.push(() => multi.destroy());
  subBarHost.append(multi.element, coverPill.element);
}

function renderLessonRangeSubFilter(subBarHost, state, subBarCleanups, onFilterChange) {
  if (!state.meta.lessons.length) {
    subBarHost.appendChild(
      h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Môn học này chưa có bài học để lọc khoảng bài.')
    );
    return;
  }

  if (!state.lessonOrder.has(state.lessonFromId)) state.lessonFromId = state.meta.lessons[0].id;
  if (!state.lessonOrder.has(state.lessonToId)) state.lessonToId = state.meta.lessons[state.meta.lessons.length - 1].id;

  const lessonOpts = state.meta.lessons.map((l) => ({ value: l.id, label: l.title }));
  let toSel = null;

  const fromSel = createCustomSelect({
    options: lessonOpts,
    value: state.lessonFromId,
    searchPlaceholder: 'Tìm bài bắt đầu...',
    ariaLabel: 'Từ bài',
    style: { flex: '1 1 180px', minWidth: '0' },
    onChange: (val) => {
      state.lessonFromId = val;
      const fSort = state.lessonOrder.get(state.lessonFromId) ?? 0;
      const tSort = state.lessonOrder.get(state.lessonToId) ?? 0;
      if (tSort < fSort) {
        state.lessonToId = state.lessonFromId;
        if (toSel) toSel.value = state.lessonToId;
      }
      onFilterChange();
    },
  });

  toSel = createCustomSelect({
    options: lessonOpts,
    value: state.lessonToId,
    searchPlaceholder: 'Tìm bài kết thúc...',
    ariaLabel: 'Đến bài',
    style: { flex: '1 1 180px', minWidth: '0' },
    onChange: (val) => {
      state.lessonToId = val;
      const fSort = state.lessonOrder.get(state.lessonFromId) ?? 0;
      const tSort = state.lessonOrder.get(state.lessonToId) ?? 0;
      if (tSort < fSort) {
        state.lessonFromId = state.lessonToId;
        fromSel.value = state.lessonFromId;
      }
      onFilterChange();
    },
  });

  subBarCleanups.push(() => fromSel.destroy(), () => toSel.destroy());
  subBarHost.append(
    h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, 'Từ'),
    fromSel.element,
    h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, '→ Đến'),
    toSel.element
  );
}

function renderExamPeriodSubFilter(subBarHost, state, subBarCleanups, onFilterChange) {
  if (!state.selectedExamPeriod) {
    const firstAvailable = EXAM_PERIOD_OPTIONS.find((o) => (state.meta.periodCounts.get(o.value) || 0) > 0);
    state.selectedExamPeriod = firstAvailable?.value || EXAM_PERIOD_OPTIONS[0].value;
  }
  const periodTabs = createSlidingTabs({
    items: EXAM_PERIOD_OPTIONS.map((opt) => {
      const cnt = state.meta.periodCounts.get(opt.value) || 0;
      return {
        key: opt.value,
        label: opt.label,
        badge: cnt > 0 ? cnt : null,
        className: cnt === 0 ? 'is-zero' : '',
      };
    }),
    activeKey: state.selectedExamPeriod,
    ariaLabel: 'Chọn kỳ kiểm tra',
    className: 'is-compact',
    onChange: (nextPeriod) => {
      state.selectedExamPeriod = nextPeriod;
      onFilterChange();
    },
  });
  subBarCleanups.push(() => periodTabs.destroy());
  subBarHost.appendChild(periodTabs.element);
}

export function renderSubFilterBar(subBarHost, state, subBarCleanups, onFilterChange) {
  clearEl(subBarHost);

  if (state.filterMode === 'all') {
    subBarHost.hidden = true;
    return;
  }
  subBarHost.hidden = false;

  if (state.filterMode === 'lessons') {
    renderLessonsSubFilter(subBarHost, state, subBarCleanups, onFilterChange);
    return;
  }
  if (state.filterMode === 'lesson_range') {
    renderLessonRangeSubFilter(subBarHost, state, subBarCleanups, onFilterChange);
    return;
  }
  renderExamPeriodSubFilter(subBarHost, state, subBarCleanups, onFilterChange);
}
