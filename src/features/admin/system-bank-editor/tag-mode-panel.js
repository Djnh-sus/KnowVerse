// src/features/admin/system-bank-editor/tag-mode-panel.js — Render vùng chọn nhãn phân loại (theo bài học / khoảng bài / kỳ kiểm tra).
import { EXAM_PERIOD_OPTIONS } from '../system-bank-viewer-modal.js';
import { createCustomSelect, createMultiSelectDropdown } from '../../../ui/select.js';
import { h, clearEl } from '../../../ui/dom.js';

export function renderTagModePanel({
  tagPanelHost,
  state,
  orderedLessons,
  lessonOrder,
  tagPanelCleanups,
  clearTagPanelCleanups,
  onChanged,
}) {
  clearTagPanelCleanups();
  clearEl(tagPanelHost);

  if (state.tagMode === 'lessons') {
    if (!orderedLessons.length) {
      tagPanelHost.appendChild(
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          'Môn học ở khối này chưa có bài học hệ thống. Thêm bài ở mục Môn hệ thống hoặc chuyển sang gắn theo Kỳ kiểm tra.'
        )
      );
      return;
    }

    const selectedChipsHost = h('div', { className: 'kv-pill-row kv-sysbank-selected-chips' });
    let multiSel = null;

    const drawSelectedChips = () => {
      clearEl(selectedChipsHost);
      if (!state.lessonIds.length) {
        selectedChipsHost.hidden = true;
        return;
      }
      selectedChipsHost.hidden = false;
      state.lessonIds.forEach((lid) => {
        const les = lessonOrder.get(lid)?.lesson;
        if (!les) return;
        selectedChipsHost.appendChild(
          h(
            'span',
            { className: 'kv-chip kv-sysbank-tag-chip is-mode-lessons' },
            les.title,
            h(
              'button',
              {
                type: 'button',
                className: 'kv-author-inline',
                style: { marginLeft: '5px', textDecoration: 'none' },
                'aria-label': `Bỏ bài ${les.title}`,
                onClick: () => {
                  state.lessonIds = state.lessonIds.filter((id) => id !== lid);
                  multiSel?.setValues?.(state.lessonIds);
                  state.dirty = true;
                  drawSelectedChips();
                  onChanged?.();
                },
              },
              '×'
            )
          )
        );
      });
    };

    multiSel = createMultiSelectDropdown({
      options: orderedLessons.map((l) => ({ value: l.id, label: l.title })),
      values: state.lessonIds,
      placeholder: 'Chọn một hoặc nhiều bài học...',
      emptyText: 'Chưa có bài học hệ thống',
      summaryUnit: 'bài',
      searchPlaceholder: 'Tìm bài học...',
      ariaLabel: 'Chọn các bài học gắn với bộ đề',
      onChange: (vals) => {
        state.lessonIds = vals;
        state.dirty = true;
        drawSelectedChips();
        onChanged?.();
      },
    });
    tagPanelCleanups.push(() => multiSel.destroy());

    drawSelectedChips();
    tagPanelHost.append(multiSel.element, selectedChipsHost);
    return;
  }

  if (state.tagMode === 'lesson_range') {
    if (!orderedLessons.length) {
      tagPanelHost.appendChild(
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: 0 } },
          'Môn học ở khối này chưa có bài học hệ thống để chọn khoảng bài.'
        )
      );
      return;
    }

    if (!lessonOrder.has(state.lessonFromId)) state.lessonFromId = orderedLessons[0].id;
    if (!lessonOrder.has(state.lessonToId)) state.lessonToId = orderedLessons[orderedLessons.length - 1].id;
    const initFrom = lessonOrder.get(state.lessonFromId);
    const initTo = lessonOrder.get(state.lessonToId);
    if (initFrom && initTo && initTo.sort < initFrom.sort) {
      state.lessonToId = state.lessonFromId;
    }

    const lessonOpts = orderedLessons.map((l) => ({ value: l.id, label: l.title }));

    let toSel = null;
    const fromSel = createCustomSelect({
      options: lessonOpts,
      value: state.lessonFromId,
      searchPlaceholder: 'Tìm bài bắt đầu...',
      ariaLabel: 'Từ bài',
      onChange: (val) => {
        state.lessonFromId = val;
        const fOrd = lessonOrder.get(state.lessonFromId);
        const tOrd = lessonOrder.get(state.lessonToId);
        if (fOrd && tOrd && tOrd.sort < fOrd.sort) {
          state.lessonToId = state.lessonFromId;
          if (toSel) toSel.value = state.lessonToId;
        }
        state.dirty = true;
        onChanged?.();
      },
    });

    toSel = createCustomSelect({
      options: lessonOpts,
      value: state.lessonToId,
      searchPlaceholder: 'Tìm bài kết thúc...',
      ariaLabel: 'Đến bài',
      onChange: (val) => {
        state.lessonToId = val;
        const fOrd = lessonOrder.get(state.lessonFromId);
        const tOrd = lessonOrder.get(state.lessonToId);
        if (fOrd && tOrd && tOrd.sort < fOrd.sort) {
          state.lessonFromId = state.lessonToId;
          fromSel.value = state.lessonFromId;
        }
        state.dirty = true;
        onChanged?.();
      },
    });

    const secondaryPeriodSel = createCustomSelect({
      options: [{ value: '', label: 'Không gắn kỳ kiểm tra phụ' }, ...EXAM_PERIOD_OPTIONS],
      value: state.rangeExamPeriod || '',
      searchable: false,
      ariaLabel: 'Kỳ kiểm tra phụ (tùy chọn)',
      onChange: (val) => {
        state.rangeExamPeriod = val || '';
        state.dirty = true;
      },
    });

    tagPanelCleanups.push(
      () => fromSel.destroy(),
      () => toSel.destroy(),
      () => secondaryPeriodSel.destroy()
    );

    tagPanelHost.append(
      h(
        'div',
        { className: 'kv-sysbank-range-grid' },
        h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Từ bài'), fromSel.element),
        h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đến bài'), toSel.element)
      ),
      h(
        'div',
        { className: 'kv-app-field' },
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Kỳ kiểm tra kèm theo (tùy chọn)'),
        secondaryPeriodSel.element
      )
    );
    return;
  }

  // exam_period
  const periodGrid = h('div', {
    className: 'kv-sysbank-period-grid',
    role: 'radiogroup',
    'aria-label': 'Chọn kỳ kiểm tra',
  });

  const drawPeriodBtns = () => {
    clearEl(periodGrid);
    EXAM_PERIOD_OPTIONS.forEach((opt) => {
      const active = state.examPeriod === opt.value;
      periodGrid.appendChild(
        h(
          'button',
          {
            type: 'button',
            role: 'radio',
            'aria-checked': String(active),
            className: `kv-sysbank-period-btn${active ? ' is-selected' : ''}`,
            onClick: () => {
              state.examPeriod = opt.value;
              state.dirty = true;
              drawPeriodBtns();
              onChanged?.();
            },
          },
          opt.label
        )
      );
    });
  };

  drawPeriodBtns();
  tagPanelHost.appendChild(periodGrid);
}
