// src/features/editor/question-bank-picker.js — Facade hộp thoại chọn câu hỏi từ Ngân hàng đề hệ thống để ghép vào bài giao lớp.
import { translateError } from '../../app/errors.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';
import {
  FILTER_MODE_TABS,
  normalizeFilterMeta,
  mountFilterToolbar,
  renderSubFilterBar,
} from './picker/picker-filters.js';
import {
  cloneBankItemToComposerQuestion,
  summarizeSelectedQuestions,
  renderBankQuestionList,
} from './picker/picker-list.js';

function runCleanups(list) {
  for (const fn of list.splice(0)) {
    try {
      fn();
    } catch {
      // Bỏ qua
    }
  }
}

function createPickerState() {
  return {
    meta: { systemSubjectId: null, lessons: [], periodCounts: new Map(), totalBankQuestions: 0 },
    lessonOrder: new Map(),
    filterMode: 'all',
    selectedLessonIds: [],
    includeCoveringRanges: false,
    lessonFromId: '',
    lessonToId: '',
    selectedExamPeriod: '',
    fetchedItems: [],
    query: '',
    activeType: 'all',
    drawSeq: 0,
    // Lưu map id -> item để giữ lựa chọn khi giáo viên đổi bộ lọc giữa các bài / kỳ
    selectedById: new Map(),
    lenisCtrl: null,
    subBarCleanups: [],
    rootCleanups: [],
  };
}

function createPickerLayout(body) {
  const stage = h('div', { className: 'kv-manage-stage' });
  const filterPanel = h('div', { className: 'kv-sysbank-picker-filters' });
  const modeTabsHost = h('div', null);
  const subBarHost = h('div', { className: 'kv-sysbank-picker-subbar', hidden: true });
  const toolbar = h('div', { className: 'kv-bank-toolbar' });
  const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
  const listHost = h('div', { className: 'kv-app-stack' });
  const footer = h('div', { className: 'kv-bank-footer' });

  filterPanel.append(modeTabsHost, subBarHost, toolbar);
  scrollWrap.appendChild(listHost);
  stage.append(filterPanel, scrollWrap, footer);
  body.appendChild(stage);

  return { modeTabsHost, subBarHost, toolbar, scrollWrap, listHost, footer };
}

function syncPickerFooter(state, { summaryEl, clearBtn, confirmBtn }) {
  const { total, text } = summarizeSelectedQuestions(state.selectedById);
  summaryEl.textContent = text;
  clearBtn.disabled = total === 0;
  confirmBtn.disabled = total === 0;
}

function drawPickerList(ctx) {
  const hasRows = renderBankQuestionList(ctx.dom.listHost, ctx.state, {
    onSelectionChange: () => syncPickerFooter(ctx.state, ctx.footerRefs),
    onRerender: () => drawPickerList(ctx),
  });
  if (hasRows) {
    ctx.state.lenisCtrl?.destroy?.();
    ctx.state.lenisCtrl = attachScopedLenis(ctx.dom.scrollWrap, ctx.dom.listHost);
  }
}

async function fetchQuestionsForCurrentFilter(ctx, { initialSwap = false } = {}) {
  const { sb, subjectId, state, dom } = ctx;
  const mySeq = ++state.drawSeq;

  if (state.filterMode === 'lessons' && state.selectedLessonIds.length === 0) {
    state.fetchedItems = [];
    if (initialSwap) {
      await swapLoadingToContent(dom.listHost, () => drawPickerList(ctx));
    } else {
      drawPickerList(ctx);
    }
    return;
  }

  if (!initialSwap) {
    clearEl(dom.listHost);
    dom.listHost.appendChild(renderStateBox('loading', 'Đang lọc câu hỏi hệ thống...'));
  }

  try {
    const { data, error } = await sb.rpc('system_bank_draw_questions', {
      p_subject: subjectId,
      p_filter_mode: state.filterMode,
      p_lesson_ids: state.filterMode === 'lessons' ? state.selectedLessonIds : null,
      p_lesson_from: state.filterMode === 'lesson_range' ? state.lessonFromId || null : null,
      p_lesson_to: state.filterMode === 'lesson_range' ? state.lessonToId || null : null,
      p_exam_period: state.filterMode === 'exam_period' ? state.selectedExamPeriod || null : null,
      p_include_covering_ranges: state.filterMode === 'lessons' ? state.includeCoveringRanges : false,
    });
    if (mySeq !== state.drawSeq) return;
    if (error) throw error;
    state.fetchedItems = Array.isArray(data) ? data : [];
    await swapLoadingToContent(dom.listHost, () => drawPickerList(ctx));
  } catch (err) {
    if (mySeq !== state.drawSeq) return;
    clearEl(dom.listHost);
    dom.listHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được câu hỏi hệ thống.')));
  }
}

function refreshSubFilterBar(ctx) {
  runCleanups(ctx.state.subBarCleanups);
  renderSubFilterBar(ctx.dom.subBarHost, ctx.state, ctx.state.subBarCleanups, () =>
    fetchQuestionsForCurrentFilter(ctx)
  );
}

async function loadInitialMetaAndQuestions(ctx) {
  try {
    const { data: metaData, error: metaErr } = await ctx.sb.rpc('system_bank_filter_meta', {
      p_subject: ctx.subjectId,
    });
    if (metaErr) throw metaErr;
    const meta = normalizeFilterMeta(metaData);
    ctx.state.meta = meta;
    ctx.state.lessonOrder = new Map(
      meta.lessons.map((l, idx) => [l.id, Number.isFinite(Number(l.sort)) ? Number(l.sort) : idx])
    );
    if (meta.lessons.length) {
      ctx.state.lessonFromId = meta.lessons[0].id;
      ctx.state.lessonToId = meta.lessons[meta.lessons.length - 1].id;
    }
    refreshSubFilterBar(ctx);
    await fetchQuestionsForCurrentFilter(ctx, { initialSwap: true });
  } catch (err) {
    clearEl(ctx.dom.listHost);
    ctx.dom.listHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được Ngân hàng đề hệ thống.')));
  }
}

function mountPickerModalBody(body, modal, { sb, subjectId, onConfirm }) {
  const dom = createPickerLayout(body);
  const state = createPickerState();

  const summaryEl = h('span', { className: 'kv-app-meta kv-sysbank-stat-line', style: { margin: 0 } }, 'Đã chọn 0 câu');
  const clearBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        state.selectedById.clear();
        syncPickerFooter(state, footerRefs);
        drawPickerList(ctx);
      },
    },
    'Bỏ chọn'
  );
  const confirmBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      disabled: true,
      onClick: () => {
        const chosen = Array.from(state.selectedById.values()).map(cloneBankItemToComposerQuestion);
        if (!chosen.length) {
          showToast('Chọn ít nhất 1 câu hỏi trước khi đưa vào bài giao.');
          return;
        }
        onConfirm?.(chosen);
        modal.close(true);
      },
    },
    'Đưa vào bài giao'
  );
  dom.footer.append(summaryEl, h('div', { className: 'kv-pill-row' }, clearBtn, confirmBtn));

  const footerRefs = { summaryEl, clearBtn, confirmBtn };
  const ctx = { sb, subjectId, state, dom, footerRefs };

  modal.onCleanup(() => {
    runCleanups(state.subBarCleanups);
    runCleanups(state.rootCleanups);
    state.lenisCtrl?.destroy?.();
  });

  mountFilterToolbar(dom.toolbar, state, {
    onQueryChange: () => drawPickerList(ctx),
    onTypeChange: () => drawPickerList(ctx),
  });

  const modeTabs = createSlidingTabs({
    className: 'is-full',
    ariaLabel: 'Lọc câu hỏi Ngân hàng đề hệ thống',
    activeKey: state.filterMode,
    items: FILTER_MODE_TABS,
    onChange: (nextMode) => {
      state.filterMode = nextMode;
      refreshSubFilterBar(ctx);
      fetchQuestionsForCurrentFilter(ctx);
    },
  });
  state.rootCleanups.push(() => modeTabs.destroy());
  dom.modeTabsHost.appendChild(modeTabs.element);

  dom.listHost.appendChild(renderStateBox('loading', 'Đang tải Ngân hàng đề hệ thống...'));
  syncPickerFooter(state, footerRefs);
  loadInitialMetaAndQuestions(ctx);
}

/**
 * Mở hộp thoại chọn câu hỏi từ Ngân hàng đề hệ thống của môn học (lọc theo bài, khoảng bài, kỳ kiểm tra & dạng câu).
 * @param {{ sb: object, subjectId: string, subjectName?: string, onConfirm: (questions: Array<object>) => void }} cfg
 */
export function openQuestionBankPicker({ sb, subjectId, subjectName = '', onConfirm } = {}) {
  if (!sb || !subjectId) {
    showToast('Cần chọn môn học trước khi mở ngân hàng đề.');
    return;
  }

  openOverlay({
    id: 'kvQuestionBankPickerOverlay',
    title: 'Chọn câu từ Ngân hàng đề hệ thống',
    subtitle: subjectName ? `Môn ${subjectName}` : '',
    size: 'page',
    renderBody(body, modal) {
      mountPickerModalBody(body, modal, { sb, subjectId, onConfirm });
    },
  });
}
