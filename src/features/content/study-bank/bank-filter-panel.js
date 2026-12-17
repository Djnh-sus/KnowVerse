// src/features/content/study-bank/bank-filter-panel.js — Bảng lọc 4 chế độ (Tất cả / Theo bài học / Khoảng bài / Kỳ kiểm tra) của Ngân hàng đề.
import { createCustomSelect, createCheckPill, createSlidingTabs } from '../../../ui/select.js';
import { h, clearEl, svgEl, createSearchInputBox } from '../../../ui/dom.js';
import { prefersReducedMotion } from '../../../ui/modal.js';
import { EXAM_PERIODS, FILTER_MODES, normalizeTextKey } from './bank-constants.js';

function iconCheckTiny() {
  return svgEl('0 0 24 24', [{ tag: 'polyline', points: '20 6 9 17 4 12' }], { strokeWidth: 2.5 });
}

export function createBankFilterPanel({ store, onFilterChange, onLayoutResize }) {
  const { state } = store;
  let fromSelectCtrl = null;
  let toSelectCtrl = null;
  let periodTabsCtrl = null;

  const destroySubControls = () => {
    fromSelectCtrl?.destroy?.();
    fromSelectCtrl = null;
    toSelectCtrl?.destroy?.();
    toSelectCtrl = null;
    periodTabsCtrl?.destroy?.();
    periodTabsCtrl = null;
  };

  const modeTabsCtrl = createSlidingTabs({
    items: FILTER_MODES.map((m) => ({ key: m.key, label: m.label })),
    activeKey: state.filterMode,
    ariaLabel: 'Chế độ lọc câu hỏi',
    className: 'is-compact kv-bank-hub-mode-tabs',
    onChange: (nextMode) => setFilterMode(nextMode, { animate: true }),
  });

  const bodyEl = h('div', { className: 'kv-bank-hub-filter-body' });
  const cardEl = h(
    'section',
    { className: 'kv-app-card kv-bank-hub-card kv-bank-hub-filter-card' },
    h(
      'div',
      { className: 'kv-bank-hub-card-head' },
      h('span', { className: 'kv-bank-hub-section-lbl' }, 'Phạm vi câu hỏi'),
      modeTabsCtrl.element
    ),
    bodyEl
  );

  function renderLessonsMode() {
    if (!state.lessons.length) {
      bodyEl.appendChild(h('p', { className: 'kv-bank-hub-hint' }, 'Môn này chưa có danh mục bài học chuẩn.'));
      return;
    }

    const countMeta = h(
      'span',
      { className: 'kv-bank-hub-lesson-count' },
      state.selectedLessonIds.size > 0
        ? `Đã chọn ${state.selectedLessonIds.size}/${state.lessons.length} bài`
        : `Chưa chọn bài (${state.lessons.length} bài có sẵn)`
    );

    const bulkActions = h(
      'div',
      { className: 'kv-bank-hub-lesson-bulk' },
      h(
        'button',
        {
          type: 'button',
          className: 'kv-link-btn',
          onClick: () => {
            state.lessons.forEach((l) => state.selectedLessonIds.add(l.id));
            render(false);
            onFilterChange?.();
          },
        },
        'Chọn tất cả'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-link-btn',
          disabled: state.selectedLessonIds.size === 0,
          onClick: () => {
            state.selectedLessonIds.clear();
            render(false);
            onFilterChange?.();
          },
        },
        'Bỏ chọn'
      )
    );

    bodyEl.appendChild(h('div', { className: 'kv-bank-hub-lesson-head' }, countMeta, bulkActions));

    const pillsWrap = h('div', { className: 'kv-bank-hub-lesson-grid', 'data-lenis-prevent': '' });

    const drawLessonPills = () => {
      clearEl(pillsWrap);
      const q = normalizeTextKey(state.lessonSearchQuery);
      const visible = q ? state.lessons.filter((l) => normalizeTextKey(l.title).includes(q)) : state.lessons;
      if (!visible.length) {
        pillsWrap.appendChild(
          h('span', { className: 'kv-bank-hub-hint', style: { margin: '4px 0' } }, 'Không tìm thấy bài học khớp từ khóa.')
        );
        return;
      }
      visible.forEach((les) => {
        const isOn = state.selectedLessonIds.has(les.id);
        const pill = h(
          'button',
          {
            type: 'button',
            className: `kv-bank-hub-lesson-pill${isOn ? ' is-selected' : ''}`,
            'aria-pressed': String(isOn),
            onClick: () => {
              if (state.selectedLessonIds.has(les.id)) state.selectedLessonIds.delete(les.id);
              else state.selectedLessonIds.add(les.id);
              const nowOn = state.selectedLessonIds.has(les.id);
              pill.classList.toggle('is-selected', nowOn);
              pill.setAttribute('aria-pressed', String(nowOn));
              countMeta.textContent =
                state.selectedLessonIds.size > 0
                  ? `Đã chọn ${state.selectedLessonIds.size}/${state.lessons.length} bài`
                  : `Chưa chọn bài (${state.lessons.length} bài có sẵn)`;
              const clearBtn = bulkActions.lastElementChild;
              if (clearBtn) clearBtn.disabled = state.selectedLessonIds.size === 0;
              onFilterChange?.();
            },
          },
          h('span', { className: 'kv-bank-hub-check', 'aria-hidden': 'true' }, iconCheckTiny()),
          h('span', { className: 'kv-bank-hub-lesson-txt' }, les.title)
        );
        pillsWrap.appendChild(pill);
      });
    };

    if (state.lessons.length >= 8) {
      const searchBox = createSearchInputBox({
        placeholder: 'Lọc nhanh tên bài học...',
        value: state.lessonSearchQuery,
        ariaLabel: 'Tìm nhanh bài học',
        className: 'kv-bank-hub-lesson-search',
        onInput: (val) => {
          state.lessonSearchQuery = val;
          drawLessonPills();
        },
      });
      bodyEl.appendChild(searchBox.element);
    }

    drawLessonPills();
    bodyEl.appendChild(pillsWrap);

    if (state.activeTab === 'bank') {
      const coverToggle = createCheckPill({
        label: 'Gồm đề khoảng bài có chứa bài này',
        checked: state.includeCoveringRanges,
        onChange: (checked) => {
          state.includeCoveringRanges = Boolean(checked);
          onFilterChange?.();
        },
      });
      bodyEl.appendChild(h('div', { className: 'kv-bank-hub-cover-row' }, coverToggle.element));
    }
  }

  function renderRangeMode() {
    if (!state.lessons.length) {
      bodyEl.appendChild(
        h('p', { className: 'kv-bank-hub-hint' }, 'Môn này chưa có danh mục bài học chuẩn để chọn khoảng bài.')
      );
      return;
    }

    if (!state.fromLessonId || store.getLessonIndex(state.fromLessonId) < 0) state.fromLessonId = state.lessons[0].id;
    if (!state.toLessonId || store.getLessonIndex(state.toLessonId) < 0) {
      state.toLessonId = state.lessons[state.lessons.length - 1].id;
    }
    if (store.getLessonIndex(state.toLessonId) < store.getLessonIndex(state.fromLessonId)) {
      state.toLessonId = state.fromLessonId;
    }

    const lessonOpts = state.lessons.map((l, i) => ({
      value: l.id,
      label: l.title,
      sub: `Thứ tự ${i + 1}`,
    }));

    fromSelectCtrl = createCustomSelect({
      options: lessonOpts,
      value: state.fromLessonId,
      placeholder: 'Chọn bài bắt đầu...',
      searchable: state.lessons.length >= 6,
      searchPlaceholder: 'Tìm bài bắt đầu...',
      ariaLabel: 'Từ bài',
      className: 'kv-bank-hub-range-select',
      onChange: (val) => {
        state.fromLessonId = val;
        const fIdx = store.getLessonIndex(state.fromLessonId);
        const tIdx = store.getLessonIndex(state.toLessonId);
        if (fIdx >= 0 && tIdx >= 0 && tIdx < fIdx) {
          state.toLessonId = state.fromLessonId;
          if (toSelectCtrl) toSelectCtrl.value = state.toLessonId;
        }
        onFilterChange?.();
      },
    });

    toSelectCtrl = createCustomSelect({
      options: lessonOpts,
      value: state.toLessonId,
      placeholder: 'Chọn bài kết thúc...',
      searchable: state.lessons.length >= 6,
      searchPlaceholder: 'Tìm bài kết thúc...',
      ariaLabel: 'Đến bài',
      className: 'kv-bank-hub-range-select',
      onChange: (val) => {
        state.toLessonId = val;
        const fIdx = store.getLessonIndex(state.fromLessonId);
        const tIdx = store.getLessonIndex(state.toLessonId);
        if (fIdx >= 0 && tIdx >= 0 && tIdx < fIdx) {
          state.fromLessonId = state.toLessonId;
          if (fromSelectCtrl) fromSelectCtrl.value = state.fromLessonId;
        }
        onFilterChange?.();
      },
    });

    bodyEl.appendChild(
      h(
        'div',
        { className: 'kv-bank-hub-range-row' },
        h('div', { className: 'kv-bank-hub-range-col' }, h('span', { className: 'kv-bank-hub-field-lbl' }, 'Từ bài'), fromSelectCtrl.element),
        h('span', { className: 'kv-bank-hub-range-arrow', 'aria-hidden': 'true' }, '→'),
        h('div', { className: 'kv-bank-hub-range-col' }, h('span', { className: 'kv-bank-hub-field-lbl' }, 'Đến bài'), toSelectCtrl.element)
      )
    );
  }

  function renderPeriodMode() {
    periodTabsCtrl = createSlidingTabs({
      items: EXAM_PERIODS.map((p) => {
        const cnt = state.periodCounts.get(p.key) || 0;
        return {
          key: p.key,
          label: p.label,
          badge: state.activeTab === 'bank' ? cnt : null,
          className: state.activeTab === 'bank' && cnt === 0 ? 'is-zero' : '',
        };
      }),
      activeKey: state.selectedPeriod,
      ariaLabel: 'Chọn kỳ kiểm tra',
      className: 'is-compact kv-bank-hub-period-tabs',
      onChange: (nextPeriod) => {
        if (state.selectedPeriod === nextPeriod) return;
        state.selectedPeriod = nextPeriod;
        onFilterChange?.();
      },
    });
    bodyEl.appendChild(periodTabsCtrl.element);
  }

  function render(animate = false) {
    destroySubControls();
    clearEl(bodyEl);

    if (state.filterMode === 'all') {
      bodyEl.appendChild(
        h(
          'p',
          { className: 'kv-bank-hub-hint' },
          state.activeTab === 'wrong'
            ? 'Gom toàn bộ câu từng làm sai trong môn này để ôn lại.'
            : 'Lấy câu hỏi chuẩn từ toàn bộ ngân hàng đề của môn học.'
        )
      );
    } else if (state.filterMode === 'lessons') {
      renderLessonsMode();
    } else if (state.filterMode === 'lesson_range') {
      renderRangeMode();
    } else if (state.filterMode === 'exam_period') {
      renderPeriodMode();
    }

    if (animate && !prefersReducedMotion()) {
      bodyEl.classList.remove('is-swap-in');
      void bodyEl.offsetWidth;
      bodyEl.classList.add('is-swap-in');
    }
    onLayoutResize?.();
  }

  function setFilterMode(nextMode, { animate = true, skipFetch = false } = {}) {
    if (!FILTER_MODES.some((m) => m.key === nextMode)) return;
    state.filterMode = nextMode;
    modeTabsCtrl.setActive(state.filterMode, animate);
    render(animate);
    if (!skipFetch) onFilterChange?.();
  }

  return {
    element: cardEl,
    render,
    setFilterMode,
    destroy() {
      modeTabsCtrl.destroy();
      destroySubControls();
    },
  };
}
