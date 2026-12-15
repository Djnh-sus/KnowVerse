// src/features/editor/question-bank-picker.js — Hộp thoại chọn câu hỏi từ Ngân hàng đề hệ thống để giáo viên ghép vào bài giao lớp.
import { translateError } from '../../app/errors.js';
import { extractPlainText } from './doc.js';
import {
  EXAM_PERIOD_OPTIONS,
  TAG_MODE_LABEL,
  getExamPeriodLabel,
} from '../admin/system-bank-viewer-modal.js';
import {
  createCheckPill,
  createCustomSelect,
  createMultiSelectDropdown,
  createSlidingTabs,
} from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent, createSearchInputBox } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const FILTER_MODE_TABS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'lessons', label: 'Theo bài' },
  { key: 'lesson_range', label: 'Khoảng bài' },
  { key: 'exam_period', label: 'Kỳ kiểm tra' },
];

const TYPE_FILTERS = [
  { key: 'all', label: 'Tất cả' },
  { key: 'mcq', label: 'Nhiều lựa chọn' },
  { key: 'tf', label: 'Đúng / Sai' },
  { key: 'short', label: 'Trả lời ngắn' },
];

const QTYPE_SHORT = {
  mcq: 'NLC',
  tf: 'Đ/S',
  short: 'TLN',
};

function makeFreshQuestionKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function cloneBankItemToComposerQuestion(item) {
  return {
    question_key: makeFreshQuestionKey(),
    qtype: item.qtype || 'mcq',
    content: item.content || { type: 'doc', content: [{ type: 'paragraph' }] },
    options: item.qtype === 'short' ? null : item.options || null,
    answer: item.answer || {},
    explain: item.explain || null,
    no_shuffle: Boolean(item.no_shuffle),
    canonical_hash: item.canonical_hash || null,
    math_skeleton_hash: item.math_skeleton_hash || null,
  };
}

function getQuestionPreviewText(item) {
  const fromDoc = extractPlainText(item?.content, 240);
  if (fromDoc) return fromDoc;
  if (typeof item?.preview === 'string' && item.preview.trim()) return item.preview.trim();
  return '(Câu hỏi hình ảnh / bảng / công thức)';
}

function normalizeFilterMeta(raw) {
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

      let lenisCtrl = null;
      let subBarCleanups = [];
      const rootCleanups = [];

      const clearSubBarCleanups = () => {
        subBarCleanups.splice(0).forEach((fn) => {
          try {
            fn();
          } catch {
            // Bỏ qua
          }
        });
      };

      modal.onCleanup(() => {
        clearSubBarCleanups();
        rootCleanups.splice(0).forEach((fn) => {
          try {
            fn();
          } catch {
            // Bỏ qua
          }
        });
        lenisCtrl?.destroy?.();
      });

      let meta = { systemSubjectId: null, lessons: [], periodCounts: new Map(), totalBankQuestions: 0 };
      let lessonOrder = new Map();
      let filterMode = 'all';
      let selectedLessonIds = [];
      let includeCoveringRanges = false;
      let lessonFromId = '';
      let lessonToId = '';
      let selectedExamPeriod = '';

      let fetchedItems = [];
      let query = '';
      let activeType = 'all';
      let drawSeq = 0;

      // Lưu map id -> item để giữ lựa chọn khi giáo viên đổi bộ lọc giữa các bài / kỳ
      const selectedById = new Map();

      const searchBox = createSearchInputBox({
        placeholder: 'Tìm theo nội dung câu hỏi hoặc tên bộ đề...',
        ariaLabel: 'Tìm theo nội dung câu hỏi hoặc tên bộ đề',
        style: { flex: '1 1 220px', width: 'auto', minWidth: '0' },
        onInput: (val) => {
          query = val.trim().toLowerCase();
          renderList();
        },
      });

      const typeBar = h('div', { className: 'kv-sysbank-filter-pills' });
      const drawTypeFilters = () => {
        clearEl(typeBar);
        TYPE_FILTERS.forEach((f) => {
          typeBar.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: `kv-sysbank-filter-pill${activeType === f.key ? ' is-active' : ''}`,
                onClick: () => {
                  activeType = f.key;
                  drawTypeFilters();
                  renderList();
                },
              },
              f.label
            )
          );
        });
      };

      toolbar.append(searchBox.element, typeBar);
      drawTypeFilters();

      const modeTabs = createSlidingTabs({
        className: 'is-full',
        ariaLabel: 'Lọc câu hỏi Ngân hàng đề hệ thống',
        activeKey: filterMode,
        items: FILTER_MODE_TABS,
        onChange: (nextMode) => {
          filterMode = nextMode;
          renderSubFilterBar();
          fetchQuestionsForCurrentFilter();
        },
      });
      rootCleanups.push(() => modeTabs.destroy());
      modeTabsHost.appendChild(modeTabs.element);

      const summaryEl = h('span', { className: 'kv-app-meta kv-sysbank-stat-line', style: { margin: 0 } }, 'Đã chọn 0 câu');
      const clearBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => {
            selectedById.clear();
            syncFooter();
            renderList();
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
            const chosen = Array.from(selectedById.values()).map(cloneBankItemToComposerQuestion);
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

      footer.append(summaryEl, h('div', { className: 'kv-pill-row' }, clearBtn, confirmBtn));

      function syncFooter() {
        let mcq = 0;
        let tf = 0;
        let short = 0;
        for (const it of selectedById.values()) {
          if (it.qtype === 'tf') tf += 1;
          else if (it.qtype === 'short') short += 1;
          else mcq += 1;
        }
        const total = mcq + tf + short;
        const parts = [mcq ? `${mcq} NLC` : '', tf ? `${tf} Đ/S` : '', short ? `${short} TLN` : ''].filter(Boolean);
        summaryEl.textContent = total ? `Đã chọn ${total} câu (${parts.join(' · ')})` : 'Đã chọn 0 câu';
        clearBtn.disabled = total === 0;
        confirmBtn.disabled = total === 0;
      }

      function renderSubFilterBar() {
        clearSubBarCleanups();
        clearEl(subBarHost);

        if (filterMode === 'all') {
          subBarHost.hidden = true;
          return;
        }
        subBarHost.hidden = false;

        if (filterMode === 'lessons') {
          if (!meta.lessons.length) {
            subBarHost.appendChild(
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Môn học này chưa có danh sách bài học hệ thống.')
            );
            return;
          }
          const multi = createMultiSelectDropdown({
            options: meta.lessons.map((l) => ({ value: l.id, label: l.title })),
            values: selectedLessonIds,
            placeholder: 'Chọn một hoặc nhiều bài học...',
            emptyText: 'Chưa có bài học',
            summaryUnit: 'bài',
            searchPlaceholder: 'Tìm bài học...',
            ariaLabel: 'Chọn bài học cần lọc',
            style: { flex: '1 1 240px', minWidth: '0' },
            onChange: (vals) => {
              selectedLessonIds = vals;
              fetchQuestionsForCurrentFilter();
            },
          });
          const coverPill = createCheckPill({
            label: 'Gồm đề khoảng bài',
            checked: includeCoveringRanges,
            onChange: (checked) => {
              includeCoveringRanges = checked;
              fetchQuestionsForCurrentFilter();
            },
          });
          subBarCleanups.push(() => multi.destroy());
          subBarHost.append(multi.element, coverPill.element);
          return;
        }

        if (filterMode === 'lesson_range') {
          if (!meta.lessons.length) {
            subBarHost.appendChild(
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Môn học này chưa có bài học để lọc khoảng bài.')
            );
            return;
          }
          if (!lessonOrder.has(lessonFromId)) lessonFromId = meta.lessons[0].id;
          if (!lessonOrder.has(lessonToId)) lessonToId = meta.lessons[meta.lessons.length - 1].id;

          const lessonOpts = meta.lessons.map((l) => ({ value: l.id, label: l.title }));
          let toSel = null;
          const fromSel = createCustomSelect({
            options: lessonOpts,
            value: lessonFromId,
            searchPlaceholder: 'Tìm bài bắt đầu...',
            ariaLabel: 'Từ bài',
            style: { flex: '1 1 180px', minWidth: '0' },
            onChange: (val) => {
              lessonFromId = val;
              const fSort = lessonOrder.get(lessonFromId) ?? 0;
              const tSort = lessonOrder.get(lessonToId) ?? 0;
              if (tSort < fSort) {
                lessonToId = lessonFromId;
                if (toSel) toSel.value = lessonToId;
              }
              fetchQuestionsForCurrentFilter();
            },
          });
          toSel = createCustomSelect({
            options: lessonOpts,
            value: lessonToId,
            searchPlaceholder: 'Tìm bài kết thúc...',
            ariaLabel: 'Đến bài',
            style: { flex: '1 1 180px', minWidth: '0' },
            onChange: (val) => {
              lessonToId = val;
              const fSort = lessonOrder.get(lessonFromId) ?? 0;
              const tSort = lessonOrder.get(lessonToId) ?? 0;
              if (tSort < fSort) {
                lessonFromId = lessonToId;
                fromSel.value = lessonFromId;
              }
              fetchQuestionsForCurrentFilter();
            },
          });
          subBarCleanups.push(() => fromSel.destroy(), () => toSel.destroy());
          subBarHost.append(
            h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, 'Từ'),
            fromSel.element,
            h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, '→ Đến'),
            toSel.element
          );
          return;
        }

        // exam_period
        if (!selectedExamPeriod) {
          const firstAvailable = EXAM_PERIOD_OPTIONS.find((o) => (meta.periodCounts.get(o.value) || 0) > 0);
          selectedExamPeriod = firstAvailable?.value || EXAM_PERIOD_OPTIONS[0].value;
        }
        const pillsWrap = h('div', { className: 'kv-sysbank-filter-pills' });
        const drawPeriodPills = () => {
          clearEl(pillsWrap);
          EXAM_PERIOD_OPTIONS.forEach((opt) => {
            const cnt = meta.periodCounts.get(opt.value) || 0;
            const active = selectedExamPeriod === opt.value;
            pillsWrap.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: `kv-sysbank-filter-pill${active ? ' is-active' : ''}`,
                  onClick: () => {
                    selectedExamPeriod = opt.value;
                    drawPeriodPills();
                    fetchQuestionsForCurrentFilter();
                  },
                },
                cnt > 0 ? `${opt.label} (${cnt})` : opt.label
              )
            );
          });
        };
        drawPeriodPills();
        subBarHost.appendChild(pillsWrap);
      }

      async function fetchQuestionsForCurrentFilter({ initialSwap = false } = {}) {
        const mySeq = ++drawSeq;

        if (filterMode === 'lessons' && selectedLessonIds.length === 0) {
          fetchedItems = [];
          if (initialSwap) {
            await swapLoadingToContent(listHost, () => renderList());
          } else {
            renderList();
          }
          return;
        }

        if (!initialSwap) {
          clearEl(listHost);
          listHost.appendChild(renderStateBox('loading', 'Đang lọc câu hỏi hệ thống...'));
        }

        try {
          const { data, error } = await sb.rpc('system_bank_draw_questions', {
            p_subject: subjectId,
            p_filter_mode: filterMode,
            p_lesson_ids: filterMode === 'lessons' ? selectedLessonIds : null,
            p_lesson_from: filterMode === 'lesson_range' ? lessonFromId || null : null,
            p_lesson_to: filterMode === 'lesson_range' ? lessonToId || null : null,
            p_exam_period: filterMode === 'exam_period' ? selectedExamPeriod || null : null,
            p_include_covering_ranges: filterMode === 'lessons' ? includeCoveringRanges : false,
          });
          if (mySeq !== drawSeq) return;
          if (error) throw error;
          fetchedItems = Array.isArray(data) ? data : [];
          await swapLoadingToContent(listHost, () => {
            renderList();
          });
        } catch (err) {
          if (mySeq !== drawSeq) return;
          clearEl(listHost);
          listHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được câu hỏi hệ thống.')));
        }
      }

      function renderList() {
        clearEl(listHost);

        if (filterMode === 'lessons' && selectedLessonIds.length === 0) {
          listHost.appendChild(
            renderStateBox('empty', 'Chọn ít nhất 1 bài học ở bộ lọc phía trên để xem câu hỏi tương ứng.')
          );
          return;
        }

        const filtered = fetchedItems.filter((it) => {
          if (activeType !== 'all' && it.qtype !== activeType) return false;
          if (!query) return true;
          const preview = getQuestionPreviewText(it);
          const periodLbl = it.exam_period ? getExamPeriodLabel(it.exam_period) : '';
          const hay = `${preview} ${it.set_title || ''} ${periodLbl}`.toLowerCase();
          return hay.includes(query);
        });

        if (!filtered.length) {
          listHost.appendChild(
            renderStateBox(
              'empty',
              query || activeType !== 'all' || filterMode !== 'all'
                ? 'Không có câu hỏi nào khớp bộ lọc hiện tại.'
                : 'Môn học này chưa có câu hỏi nào trong Ngân hàng đề hệ thống.'
            )
          );
          return;
        }

        const groups = new Map();
        for (const it of filtered) {
          const gKey = it.set_id || '__system_bank__';
          if (!groups.has(gKey)) {
            groups.set(gKey, {
              title: it.set_title || 'Bộ đề hệ thống',
              tagMode: it.tag_mode || '',
              examPeriod: it.exam_period || '',
              items: [],
            });
          }
          groups.get(gKey).items.push(it);
        }

        for (const grp of groups.values()) {
          const allSelected = grp.items.every((it) => selectedById.has(it.id));
          const toggleSetBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => {
                if (allSelected) {
                  grp.items.forEach((it) => selectedById.delete(it.id));
                } else {
                  grp.items.forEach((it) => selectedById.set(it.id, it));
                }
                syncFooter();
                renderList();
              },
            },
            allSelected ? 'Bỏ chọn bộ này' : `Chọn cả bộ (${grp.items.length})`
          );

          const tagBadgeText = grp.examPeriod
            ? getExamPeriodLabel(grp.examPeriod)
            : TAG_MODE_LABEL[grp.tagMode] || '';

          const groupCard = h(
            'div',
            { className: 'kv-app-card kv-app-stack' },
            h(
              'div',
              { className: 'kv-q-head is-single-action kv-sysbank-picker-set-head' },
              h(
                'div',
                { className: 'kv-pill-row', style: { minWidth: 0 } },
                h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, grp.title),
                tagBadgeText ? h('span', { className: 'kv-chip' }, tagBadgeText) : null
              ),
              toggleSetBtn
            )
          );

          const qList = h('div', { className: 'kv-app-stack', style: { gap: '6px' } });
          grp.items.forEach((it) => {
            const checked = selectedById.has(it.id);
            const pill = createCheckPill({
              label: QTYPE_SHORT[it.qtype] || 'NLC',
              checked,
              onChange: (on) => {
                if (on) selectedById.set(it.id, it);
                else selectedById.delete(it.id);
                syncFooter();
              },
            });

            const previewText = getQuestionPreviewText(it);
            qList.appendChild(
              h(
                'div',
                {
                  className: 'kv-compact-row',
                  style: { alignItems: 'flex-start', cursor: 'pointer' },
                  onClick: (e) => {
                    if (e.target.closest('button')) return;
                    const nextOn = !selectedById.has(it.id);
                    if (nextOn) selectedById.set(it.id, it);
                    else selectedById.delete(it.id);
                    pill.checked = nextOn;
                    syncFooter();
                  },
                },
                h(
                  'div',
                  { style: { minWidth: 0, flex: '1' } },
                  h(
                    'div',
                    { className: 'kv-compact-title', style: { whiteSpace: 'normal', lineHeight: 1.42 } },
                    previewText
                  )
                ),
                pill.element
              )
            );
          });

          groupCard.appendChild(qList);
          listHost.appendChild(groupCard);
        }

        lenisCtrl?.destroy?.();
        lenisCtrl = attachScopedLenis(scrollWrap, listHost);
      }

      listHost.appendChild(renderStateBox('loading', 'Đang tải Ngân hàng đề hệ thống...'));
      syncFooter();

      (async () => {
        try {
          const { data: metaData, error: metaErr } = await sb.rpc('system_bank_filter_meta', {
            p_subject: subjectId,
          });
          if (metaErr) throw metaErr;
          meta = normalizeFilterMeta(metaData);
          lessonOrder = new Map(meta.lessons.map((l, idx) => [l.id, Number.isFinite(Number(l.sort)) ? Number(l.sort) : idx]));
          if (meta.lessons.length) {
            lessonFromId = meta.lessons[0].id;
            lessonToId = meta.lessons[meta.lessons.length - 1].id;
          }
          renderSubFilterBar();
          await fetchQuestionsForCurrentFilter({ initialSwap: true });
        } catch (err) {
          clearEl(listHost);
          listHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được Ngân hàng đề hệ thống.')));
        }
      })();
    },
  });
}
