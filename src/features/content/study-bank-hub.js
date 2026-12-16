// src/features/content/study-bank-hub.js — Không gian luyện tập thống nhất 2 tab (Ngân hàng đề | Ôn câu sai) với bộ lọc 4 chế độ và thiết lập 1 bước.
import { getMe } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { translateError } from '../../app/errors.js';
import { buildContentRoutePath, replaceActiveContentRoute } from '../../app/content-router.js';
import { buildSubjectPageVars } from '../../app/subject-backdrop.js';
import { openQuizRunner } from './quiz-runner.js';
import { selectDiverseQuestions } from '../upload/question-fingerprint.js';
import { buildSegmentedControl } from '../../ui/segmented-control.js';
import {
  countQuestionsByType,
  normalizeTypeQuotas,
  sumTypeQuotas,
  formatTypeQuotaSummary,
  openQuizTypeQuotaModal,
} from '../editor/quiz-type-quota-modal.js';
import { createCustomSelect, createCheckPill, createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, svgEl, renderStateBox, swapLoadingToContent, createSearchInputBox } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis, prefersReducedMotion } from '../../ui/modal.js';

export const EXAM_PERIODS = Object.freeze([
  { key: 'mid_hk1', label: 'Giữa HK1' },
  { key: 'final_hk1', label: 'Cuối HK1' },
  { key: 'mid_hk2', label: 'Giữa HK2' },
  { key: 'final_hk2', label: 'Cuối HK2' },
  { key: 'chapter_review', label: 'Ôn tập chương' },
  { key: 'comprehensive', label: 'Ôn tổng hợp' },
]);

const FILTER_MODES = Object.freeze([
  { key: 'all', label: 'Tất cả' },
  { key: 'lessons', label: 'Theo bài học' },
  { key: 'lesson_range', label: 'Khoảng bài' },
  { key: 'exam_period', label: 'Kỳ kiểm tra' },
]);

const HUB_TIME_CHOICES = Object.freeze([
  { sec: 0, label: 'Không giới hạn' },
  { sec: 600, label: '10 phút' },
  { sec: 900, label: '15 phút' },
  { sec: 1800, label: '30 phút' },
  { sec: 2700, label: '45 phút' },
  { sec: 3600, label: '60 phút' },
]);

const STANDARD_EXAM_TARGET = Object.freeze({ mcq: 12, tf: 4, short: 6 });
const BANK_META_TTL_MS = 5 * 60 * 1000;
const bankMetaCache = createScopedCache('study-bank-meta', {
  maxEntries: 6,
  ttlMs: BANK_META_TTL_MS,
});

function iconCheckTiny() {
  return svgEl('0 0 24 24', [{ tag: 'polyline', points: '20 6 9 17 4 12' }], { strokeWidth: 2.5 });
}

function normalizeTextKey(str) {
  return String(str || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function parsePeriodCountMap(rawPeriods) {
  const map = new Map();
  if (Array.isArray(rawPeriods)) {
    for (const item of rawPeriods) {
      if (!item || typeof item !== 'object') continue;
      const key = item.key || item.exam_period || '';
      if (!key) continue;
      map.set(String(key), Math.max(0, Number(item.count ?? item.question_count ?? 0) || 0));
    }
  } else if (rawPeriods && typeof rawPeriods === 'object') {
    for (const [k, v] of Object.entries(rawPeriods)) {
      map.set(String(k), Math.max(0, Number(v) || 0));
    }
  }
  return map;
}

function resolveStandardExamQuotas(availCounts) {
  if (!availCounts || availCounts.mcq <= 0 || availCounts.tf <= 0 || availCounts.short <= 0) {
    return null;
  }
  return {
    mcq: Math.min(STANDARD_EXAM_TARGET.mcq, availCounts.mcq),
    tf: Math.min(STANDARD_EXAM_TARGET.tf, availCounts.tf),
    short: Math.min(STANDARD_EXAM_TARGET.short, availCounts.short),
  };
}

export function openStudyBankHub({
  subject = '',
  subjectName = '',
  subjectId = null,
  gradeId = null,
  initialTab = 'bank',
  presetLessonId = null,
  presetLessonTitle = '',
} = {}) {
  const sb = window.KV_SB;
  if (!sb) return;

  const resolvedSubject = String(subject || subjectName || '').trim();
  const adapterRec = resolvedSubject ? window.KV_ADAPTER?.getSubjectRecord?.(resolvedSubject) : null;
  const resolvedSubjectId = subjectId || adapterRec?.id || null;
  const resolvedGradeId = gradeId ?? adapterRec?.gradeId ?? null;

  let activeTab = initialTab === 'wrong' ? 'wrong' : 'bank';

  const getHeaderMeta = (tab) => {
    const gradePrefix = resolvedGradeId ? `Khối ${resolvedGradeId} · ` : '';
    if (tab === 'wrong') {
      return {
        title: 'Ôn câu sai',
        subtitle: `${gradePrefix}Tự động gom câu từng làm sai để luyện lại`,
      };
    }
    return {
      title: 'Ngân hàng đề',
      subtitle: `${gradePrefix}Kho đề chuẩn hệ thống · lọc theo bài và kỳ kiểm tra`,
    };
  };

  const initHeader = getHeaderMeta(activeTab);

  openOverlay({
    title: initHeader.title,
    subtitle: initHeader.subtitle,
    size: 'page',
    subjectPill: resolvedSubject || 'Ngân hàng đề',
    accentVars: buildSubjectPageVars(resolvedSubject),
    routePath: buildContentRoutePath('quiz', activeTab === 'wrong' ? 'wrong' : 'system_bank', resolvedSubject),
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage kv-bank-hub-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-bank-hub' });

      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      let lenisCtrl = null;
      let mainTabsCtrl = null;
      let fromSelectCtrl = null;
      let toSelectCtrl = null;
      let destroyed = false;
      let metaSeq = 0;
      let drawSeq = 0;

      // Dữ liệu từ system_bank_filter_meta
      let lessons = [];
      let periodCounts = new Map();
      let totalBankQuestions = 0;
      let totalWrongQuestions = 0;
      let metaLoaded = false;

      // Trạng thái bộ lọc 4 chế độ (dùng chung cho cả 2 tab)
      let filterMode = 'all';
      const selectedLessonIds = new Set();
      let includeCoveringRanges = false;
      let lessonSearchQuery = '';
      let fromLessonId = '';
      let toLessonId = '';
      let selectedPeriod = 'mid_hk1';

      // Dữ liệu pool sau lọc + chống trùng tầng 3
      let rawMatchedCount = 0;
      let dedupedPool = [];
      let availCounts = { mcq: 0, tf: 0, short: 0, typesCount: 0, total: 0 };
      let poolLoading = false;
      let poolError = '';
      let filterNotice = '';

      // Cấu hình phiên làm bài 1 bước ngay trong Hub
      let presetMode = 'custom'; // 'custom' | 'standard'
      let countMode = 'all'; // 'all' | 'custom'
      let customCount = 20;
      let customTypeQuotas = null;
      let shuffleQuestions = true;
      let shuffleOptions = true;
      let chosenTimeSec = 0;

      const destroySubControls = () => {
        fromSelectCtrl?.destroy?.();
        fromSelectCtrl = null;
        toSelectCtrl?.destroy?.();
        toSelectCtrl = null;
      };

      modal.onCleanup(() => {
        destroyed = true;
        drawSeq += 1;
        metaSeq += 1;
        destroySubControls();
        mainTabsCtrl?.destroy?.();
        mainTabsCtrl = null;
        lenisCtrl?.destroy?.();
        lenisCtrl = null;
      });

      const rebuildLenis = () => {
        lenisCtrl?.destroy?.();
        lenisCtrl = attachScopedLenis(scrollWrap, host);
      };

      const resizeLenis = () => {
        requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
      };

      if (!resolvedSubjectId) {
        host.appendChild(
          renderStateBox(
            'empty',
            'Không tìm thấy môn học cho đường dẫn này. Quay về chọn một môn để mở Ngân hàng đề.',
            { label: 'Quay về', onClick: () => modal.close() }
          )
        );
        return;
      }

      // Khung giao diện chính (sau khi nạp metadata)
      let filterPanelBodyEl = null;
      let modeBtnMap = new Map();
      let poolSummaryCardEl = null;
      let sessionCardEl = null;
      let ctaBarEl = null;

      function getLessonIndex(lid) {
        return lessons.findIndex((l) => l.id === lid);
      }

      function buildActiveFilterSubtitle() {
        if (filterMode === 'lessons') {
          const picked = lessons.filter((l) => selectedLessonIds.has(l.id));
          if (picked.length === 1) return picked[0].title;
          if (picked.length > 1) return `${picked.length} bài học đã chọn`;
          return 'Theo bài học';
        }
        if (filterMode === 'lesson_range') {
          const fromL = lessons.find((l) => l.id === fromLessonId);
          const toL = lessons.find((l) => l.id === toLessonId);
          if (fromL && toL) {
            return fromL.id === toL.id ? fromL.title : `${fromL.title} → ${toL.title}`;
          }
          return 'Khoảng bài';
        }
        if (filterMode === 'exam_period') {
          const found = EXAM_PERIODS.find((p) => p.key === selectedPeriod);
          return found ? found.label : 'Kỳ kiểm tra';
        }
        return activeTab === 'wrong' ? 'Toàn bộ câu sai' : 'Toàn bộ môn học';
      }

      function getEffectiveTypeQuotas() {
        if (activeTab === 'bank' && presetMode === 'standard') {
          return resolveStandardExamQuotas(availCounts);
        }
        if (countMode === 'custom' && availCounts.typesCount >= 2) {
          return normalizeTypeQuotas(customTypeQuotas, availCounts);
        }
        return null;
      }

      function getEffectiveCount() {
        const total = availCounts.total;
        if (total <= 0) return 0;
        const effQ = getEffectiveTypeQuotas();
        if (effQ) return sumTypeQuotas(effQ);
        if (countMode === 'all') return total;
        return Math.max(1, Math.min(total, Math.floor(Number(customCount) || 1)));
      }

      function syncTabBadges() {
        if (!mainTabsCtrl) return;
        mainTabsCtrl.setItems(
          [
            { key: 'bank', label: 'Ngân hàng đề', badge: totalBankQuestions },
            { key: 'wrong', label: 'Ôn câu sai', badge: totalWrongQuestions },
          ],
          activeTab
        );
      }

      function switchTab(nextTab) {
        const target = nextTab === 'wrong' ? 'wrong' : 'bank';
        if (target === activeTab) return;
        activeTab = target;
        if (activeTab === 'wrong' && presetMode === 'standard') {
          presetMode = 'custom';
          customTypeQuotas = null;
        }
        const metaHdr = getHeaderMeta(activeTab);
        modal.setTitle(metaHdr.title, metaHdr.subtitle);
        replaceActiveContentRoute(
          buildContentRoutePath('quiz', activeTab === 'wrong' ? 'wrong' : 'system_bank', resolvedSubject)
        );
        mainTabsCtrl?.setActive(activeTab, true);
        renderFilterBody(false);
        fetchMatchedPool();
      }

      function setFilterMode(nextMode, { animate = true, skipFetch = false } = {}) {
        if (!FILTER_MODES.some((m) => m.key === nextMode)) return;
        filterMode = nextMode;
        for (const [k, btn] of modeBtnMap.entries()) {
          const on = k === filterMode;
          btn.classList.toggle('is-active', on);
          btn.setAttribute('aria-checked', String(on));
        }
        renderFilterBody(animate);
        if (!skipFetch) fetchMatchedPool();
      }

      function renderFilterBody(animate = false) {
        if (!filterPanelBodyEl) return;
        destroySubControls();
        clearEl(filterPanelBodyEl);

        if (filterMode === 'all') {
          filterPanelBodyEl.appendChild(
            h(
              'p',
              { className: 'kv-bank-hub-hint' },
              activeTab === 'wrong'
                ? 'Gom toàn bộ câu từng làm sai trong môn này để ôn lại.'
                : 'Lấy câu hỏi chuẩn từ toàn bộ ngân hàng đề của môn học.'
            )
          );
        } else if (filterMode === 'lessons') {
          if (!lessons.length) {
            filterPanelBodyEl.appendChild(
              h('p', { className: 'kv-bank-hub-hint' }, 'Môn này chưa có danh mục bài học chuẩn.')
            );
          } else {
            const topRow = h('div', { className: 'kv-bank-hub-lesson-head' });
            const countMeta = h(
              'span',
              { className: 'kv-bank-hub-lesson-count' },
              selectedLessonIds.size > 0
                ? `Đã chọn ${selectedLessonIds.size}/${lessons.length} bài`
                : `Chưa chọn bài (${lessons.length} bài có sẵn)`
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
                    lessons.forEach((l) => selectedLessonIds.add(l.id));
                    renderFilterBody(false);
                    fetchMatchedPool();
                  },
                },
                'Chọn tất cả'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-link-btn',
                  disabled: selectedLessonIds.size === 0,
                  onClick: () => {
                    selectedLessonIds.clear();
                    renderFilterBody(false);
                    fetchMatchedPool();
                  },
                },
                'Bỏ chọn'
              )
            );
            topRow.append(countMeta, bulkActions);
            filterPanelBodyEl.appendChild(topRow);

            const pillsWrap = h('div', { className: 'kv-bank-hub-lesson-grid', 'data-lenis-prevent': '' });

            const drawLessonPills = () => {
              clearEl(pillsWrap);
              const q = normalizeTextKey(lessonSearchQuery);
              const visible = q
                ? lessons.filter((l) => normalizeTextKey(l.title).includes(q))
                : lessons;
              if (!visible.length) {
                pillsWrap.appendChild(
                  h('span', { className: 'kv-bank-hub-hint', style: { margin: '4px 0' } }, 'Không tìm thấy bài học khớp từ khóa.')
                );
                return;
              }
              visible.forEach((les) => {
                const isOn = selectedLessonIds.has(les.id);
                const pill = h(
                  'button',
                  {
                    type: 'button',
                    className: `kv-bank-hub-lesson-pill${isOn ? ' is-selected' : ''}`,
                    'aria-pressed': String(isOn),
                    onClick: () => {
                      if (selectedLessonIds.has(les.id)) selectedLessonIds.delete(les.id);
                      else selectedLessonIds.add(les.id);
                      const nowOn = selectedLessonIds.has(les.id);
                      pill.classList.toggle('is-selected', nowOn);
                      pill.setAttribute('aria-pressed', String(nowOn));
                      countMeta.textContent =
                        selectedLessonIds.size > 0
                          ? `Đã chọn ${selectedLessonIds.size}/${lessons.length} bài`
                          : `Chưa chọn bài (${lessons.length} bài có sẵn)`;
                      const clearBtn = bulkActions.lastElementChild;
                      if (clearBtn) clearBtn.disabled = selectedLessonIds.size === 0;
                      fetchMatchedPool();
                    },
                  },
                  h('span', { className: 'kv-bank-hub-check', 'aria-hidden': 'true' }, iconCheckTiny()),
                  h('span', { className: 'kv-bank-hub-lesson-txt' }, les.title)
                );
                pillsWrap.appendChild(pill);
              });
            };

            if (lessons.length >= 8) {
              const searchBox = createSearchInputBox({
                placeholder: 'Lọc nhanh tên bài học...',
                value: lessonSearchQuery,
                ariaLabel: 'Tìm nhanh bài học',
                className: 'kv-bank-hub-lesson-search',
                onInput: (val) => {
                  lessonSearchQuery = val;
                  drawLessonPills();
                },
              });
              filterPanelBodyEl.appendChild(searchBox.element);
            }

            drawLessonPills();
            filterPanelBodyEl.appendChild(pillsWrap);

            if (activeTab === 'bank') {
              const coverToggle = createCheckPill({
                label: 'Gồm đề khoảng bài có chứa bài này',
                checked: includeCoveringRanges,
                onChange: (checked) => {
                  includeCoveringRanges = Boolean(checked);
                  fetchMatchedPool();
                },
              });
              filterPanelBodyEl.appendChild(
                h('div', { className: 'kv-bank-hub-cover-row' }, coverToggle.element)
              );
            }
          }
        } else if (filterMode === 'lesson_range') {
          if (!lessons.length) {
            filterPanelBodyEl.appendChild(
              h('p', { className: 'kv-bank-hub-hint' }, 'Môn này chưa có danh mục bài học chuẩn để chọn khoảng bài.')
            );
          } else {
            if (!fromLessonId || getLessonIndex(fromLessonId) < 0) fromLessonId = lessons[0].id;
            if (!toLessonId || getLessonIndex(toLessonId) < 0) toLessonId = lessons[lessons.length - 1].id;
            if (getLessonIndex(toLessonId) < getLessonIndex(fromLessonId)) {
              toLessonId = fromLessonId;
            }

            const lessonOpts = lessons.map((l, i) => ({
              value: l.id,
              label: l.title,
              sub: `Thứ tự ${i + 1}`,
            }));

            fromSelectCtrl = createCustomSelect({
              options: lessonOpts,
              value: fromLessonId,
              placeholder: 'Chọn bài bắt đầu...',
              searchable: lessons.length >= 6,
              searchPlaceholder: 'Tìm bài bắt đầu...',
              ariaLabel: 'Từ bài',
              className: 'kv-bank-hub-range-select',
              onChange: (val) => {
                fromLessonId = val;
                const fIdx = getLessonIndex(fromLessonId);
                const tIdx = getLessonIndex(toLessonId);
                if (fIdx >= 0 && tIdx >= 0 && tIdx < fIdx) {
                  toLessonId = fromLessonId;
                  if (toSelectCtrl) toSelectCtrl.value = toLessonId;
                }
                fetchMatchedPool();
              },
            });

            toSelectCtrl = createCustomSelect({
              options: lessonOpts,
              value: toLessonId,
              placeholder: 'Chọn bài kết thúc...',
              searchable: lessons.length >= 6,
              searchPlaceholder: 'Tìm bài kết thúc...',
              ariaLabel: 'Đến bài',
              className: 'kv-bank-hub-range-select',
              onChange: (val) => {
                toLessonId = val;
                const fIdx = getLessonIndex(fromLessonId);
                const tIdx = getLessonIndex(toLessonId);
                if (fIdx >= 0 && tIdx >= 0 && tIdx < fIdx) {
                  fromLessonId = toLessonId;
                  if (fromSelectCtrl) fromSelectCtrl.value = fromLessonId;
                }
                fetchMatchedPool();
              },
            });

            filterPanelBodyEl.appendChild(
              h(
                'div',
                { className: 'kv-bank-hub-range-row' },
                h(
                  'div',
                  { className: 'kv-bank-hub-range-col' },
                  h('span', { className: 'kv-bank-hub-field-lbl' }, 'Từ bài'),
                  fromSelectCtrl.element
                ),
                h('span', { className: 'kv-bank-hub-range-arrow', 'aria-hidden': 'true' }, '→'),
                h(
                  'div',
                  { className: 'kv-bank-hub-range-col' },
                  h('span', { className: 'kv-bank-hub-field-lbl' }, 'Đến bài'),
                  toSelectCtrl.element
                )
              )
            );
          }
        } else if (filterMode === 'exam_period') {
          const periodGrid = h('div', { className: 'kv-bank-hub-period-grid', role: 'radiogroup', 'aria-label': 'Chọn kỳ kiểm tra' });
          EXAM_PERIODS.forEach((p) => {
            const cnt = periodCounts.get(p.key) || 0;
            const isSel = selectedPeriod === p.key;
            const btn = h(
              'button',
              {
                type: 'button',
                role: 'radio',
                'aria-checked': String(isSel),
                className: `kv-bank-hub-period-chip${isSel ? ' is-active' : ''}${activeTab === 'bank' && cnt === 0 ? ' is-zero' : ''}`,
                onClick: () => {
                  if (selectedPeriod === p.key) return;
                  selectedPeriod = p.key;
                  renderFilterBody(false);
                  fetchMatchedPool();
                },
              },
              h('span', { className: 'kv-bank-hub-period-lbl' }, p.label),
              activeTab === 'bank'
                ? h('span', { className: 'kv-bank-hub-period-cnt' }, String(cnt))
                : null
            );
            periodGrid.appendChild(btn);
          });
          filterPanelBodyEl.appendChild(periodGrid);
        }

        if (animate && !prefersReducedMotion()) {
          filterPanelBodyEl.classList.remove('is-swap-in');
          void filterPanelBodyEl.offsetWidth;
          filterPanelBodyEl.classList.add('is-swap-in');
        }
        resizeLenis();
      }

      function renderPoolAndSession() {
        if (!poolSummaryCardEl || !sessionCardEl || !ctaBarEl) return;
        clearEl(poolSummaryCardEl);
        clearEl(sessionCardEl);
        clearEl(ctaBarEl);

        if (poolLoading) {
          poolSummaryCardEl.appendChild(renderStateBox('loading', 'Đang lọc câu hỏi...', null, { inline: true }));
          sessionCardEl.hidden = true;
          ctaBarEl.hidden = true;
          resizeLenis();
          return;
        }

        if (poolError) {
          poolSummaryCardEl.appendChild(
            renderStateBox('error', poolError, { label: 'Thử lại', onClick: () => fetchMatchedPool() }, { inline: true })
          );
          sessionCardEl.hidden = true;
          ctaBarEl.hidden = true;
          resizeLenis();
          return;
        }

        if (filterNotice) {
          poolSummaryCardEl.appendChild(
            h('p', { className: 'kv-bank-hub-empty-msg' }, filterNotice)
          );
          sessionCardEl.hidden = true;
          ctaBarEl.hidden = true;
          resizeLenis();
          return;
        }

        const total = availCounts.total;
        if (total === 0) {
          sessionCardEl.hidden = true;
          ctaBarEl.hidden = true;

          let emptyMsg = '';
          let emptyAction = null;
          if (activeTab === 'wrong') {
            if (totalWrongQuestions === 0) {
              emptyMsg = 'Bạn chưa có câu nào làm sai ở môn này.';
              emptyAction = { label: 'Chuyển sang Ngân hàng đề', onClick: () => switchTab('bank') };
            } else {
              emptyMsg = 'Không có câu sai nào khớp bộ lọc đang chọn.';
              emptyAction = { label: 'Xem toàn bộ câu sai', onClick: () => setFilterMode('all') };
            }
          } else if (totalBankQuestions === 0) {
            emptyMsg = 'Môn này chưa có bộ đề nào trong Ngân hàng đề hệ thống.';
          } else {
            emptyMsg = 'Không có câu nào khớp bộ lọc đang chọn. Thử đổi bài hoặc chọn Tất cả.';
            emptyAction = { label: 'Xem tất cả câu của môn', onClick: () => setFilterMode('all') };
          }

          poolSummaryCardEl.appendChild(renderStateBox('empty', emptyMsg, emptyAction, { inline: true }));
          resizeLenis();
          return;
        }

        // Trạng thái khớp câu — hiển thị tổng số câu độc lập theo dạng (tabular-nums)
        const dupTrimmed = Math.max(0, rawMatchedCount - total);
        const countPills = h(
          'div',
          { className: 'kv-bank-hub-counts-row' },
          h('span', { className: 'kv-bank-hub-count-total' }, `Tổng ${total} câu độc lập`),
          h('span', { className: 'kv-bank-hub-count-sep', 'aria-hidden': 'true' }, '·'),
          h('span', { className: 'kv-bank-hub-type-chip' }, `${availCounts.mcq} NLC`),
          h('span', { className: 'kv-bank-hub-type-chip' }, `${availCounts.tf} Đ/S`),
          h('span', { className: 'kv-bank-hub-type-chip' }, `${availCounts.short} TLN`)
        );

        poolSummaryCardEl.append(
          h(
            'div',
            { className: 'kv-bank-hub-summary-head' },
            countPills,
            dupTrimmed > 0
              ? h('span', { className: 'kv-bank-hub-dedupe-note' }, `Đã lọc gọn ${dupTrimmed} câu trùng`)
              : null
          )
        );

        // Hiệu chỉnh giới hạn khi pool thay đổi
        const stdQuotas = resolveStandardExamQuotas(availCounts);
        if (activeTab !== 'bank' || !stdQuotas) {
          if (presetMode === 'standard') {
            presetMode = 'custom';
            customTypeQuotas = null;
          }
        }
        if (customTypeQuotas) {
          customTypeQuotas = availCounts.typesCount >= 2 ? normalizeTypeQuotas(customTypeQuotas, availCounts) : null;
          if (customTypeQuotas) customCount = sumTypeQuotas(customTypeQuotas);
        }
        if (customCount > total) customCount = total;
        if (customCount < 1) customCount = Math.min(20, total);

        sessionCardEl.hidden = false;
        ctaBarEl.hidden = false;

        // 0. Thanh mẫu đề nhanh (chỉ hiện ở tab Ngân hàng đề)
        const summaryMetaEl = h('p', { className: 'kv-bank-hub-session-summary' }, '');
        const countWarnEl = h(
          'span',
          {
            className: 'kv-app-err',
            hidden: true,
            style: { margin: 0, fontSize: '12px', flex: '1 0 100%', textAlign: 'right' },
          },
          ''
        );

        const syncSummaryLine = () => {
          const k = getEffectiveCount();
          const effQ = getEffectiveTypeQuotas();
          const quotaTxt = effQ ? ` (${formatTypeQuotaSummary(effQ)})` : '';
          const orderNote = shuffleQuestions ? 'Xáo câu: Bật' : 'Giữ thứ tự câu';
          const optNote = shuffleOptions ? 'Xáo phương án: Bật' : 'Giữ phương án';
          const timeNote = chosenTimeSec > 0 ? `${Math.round(chosenTimeSec / 60)} phút` : 'Không giới hạn';
          summaryMetaEl.textContent = `${k}/${total} câu${quotaTxt} · ${orderNote} · ${optNote} · ${timeNote}`;
        };

        let customPresetBtn = null;
        let stdPresetBtn = null;
        const syncPresetButtons = () => {
          if (customPresetBtn) {
            customPresetBtn.classList.toggle('is-active', presetMode === 'custom');
            customPresetBtn.setAttribute('aria-pressed', String(presetMode === 'custom'));
          }
          if (stdPresetBtn) {
            stdPresetBtn.classList.toggle('is-active', presetMode === 'standard');
            stdPresetBtn.setAttribute('aria-pressed', String(presetMode === 'standard'));
          }
        };

        if (activeTab === 'bank') {
          const stdLabel = stdQuotas
            ? `Đề chuẩn (${formatTypeQuotaSummary(stdQuotas)})`
            : 'Đề chuẩn (12 NLC · 4 Đ/S · 6 TLN)';

          customPresetBtn = h(
            'button',
            {
              type: 'button',
              className: `kv-bank-hub-preset-btn${presetMode === 'custom' ? ' is-active' : ''}`,
              'aria-pressed': String(presetMode === 'custom'),
              onClick: () => {
                if (presetMode === 'custom') return;
                presetMode = 'custom';
                customTypeQuotas = null;
                renderPoolAndSession();
              },
            },
            'Tùy chỉnh'
          );

          stdPresetBtn = h(
            'button',
            {
              type: 'button',
              className: `kv-bank-hub-preset-btn${presetMode === 'standard' ? ' is-active' : ''}`,
              disabled: !stdQuotas,
              title: stdQuotas
                ? `Tự động chọn ${formatTypeQuotaSummary(stdQuotas)}`
                : 'Cần có đủ 3 dạng NLC, Đ/S và TLN để dùng mẫu đề chuẩn',
              'aria-pressed': String(presetMode === 'standard'),
              onClick: () => {
                if (!stdQuotas || presetMode === 'standard') return;
                presetMode = 'standard';
                countMode = 'custom';
                customTypeQuotas = { ...stdQuotas };
                customCount = sumTypeQuotas(stdQuotas);
                if (chosenTimeSec === 0) chosenTimeSec = 2700;
                renderPoolAndSession();
              },
            },
            stdLabel
          );

          sessionCardEl.appendChild(
            h(
              'div',
              { className: 'kv-bank-hub-preset-row' },
              h('span', { className: 'kv-up-setting-label' }, 'Mẫu đề nhanh'),
              h('div', { className: 'kv-bank-hub-preset-pills' }, customPresetBtn, stdPresetBtn)
            )
          );
        }

        // 1. Số câu mỗi lượt làm + Phân bổ dạng câu
        const quotaBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm kv-quiz-quota-btn',
            hidden: availCounts.typesCount < 2,
            onClick: () => {
              openQuizTypeQuotaModal({
                availCounts,
                initialQuotas: getEffectiveTypeQuotas() || customTypeQuotas,
                onApply: (nextQ) => {
                  presetMode = 'custom';
                  countMode = 'custom';
                  customTypeQuotas = normalizeTypeQuotas(nextQ, availCounts);
                  if (customTypeQuotas) {
                    customCount = sumTypeQuotas(customTypeQuotas);
                  }
                  renderPoolAndSession();
                },
              });
            },
          },
          'Phân bổ dạng câu'
        );

        const syncQuotaBtnLabel = () => {
          if (availCounts.typesCount < 2) {
            quotaBtn.hidden = true;
            return;
          }
          quotaBtn.hidden = false;
          const activeQ = getEffectiveTypeQuotas();
          const lbl = activeQ ? formatTypeQuotaSummary(activeQ) : '';
          quotaBtn.textContent = lbl ? `Dạng câu: ${lbl}` : 'Phân bổ dạng câu';
          quotaBtn.classList.toggle('is-primary', Boolean(lbl));
          quotaBtn.classList.toggle('is-ghost', !Boolean(lbl));
        };

        const countInput = h('input', {
          type: 'text',
          className: 'kv-app-input kv-quiz-count-input',
          inputMode: 'numeric',
          pattern: '[0-9]*',
          maxLength: 3,
          value: String(customCount),
          'aria-label': 'Số câu muốn làm mỗi lượt',
          onInput: () => {
            presetMode = 'custom';
            customTypeQuotas = null;
            syncPresetButtons();
            syncQuotaBtnLabel();
            const digitsOnly = countInput.value.replace(/\D+/g, '');
            if (digitsOnly !== countInput.value) countInput.value = digitsOnly;
            if (!digitsOnly) {
              countWarnEl.hidden = true;
              return;
            }
            const num = Math.floor(Number(digitsOnly));
            if (!Number.isFinite(num) || num < 1) {
              customCount = 1;
              countWarnEl.textContent = 'Số câu tối thiểu là 1.';
              countWarnEl.hidden = false;
            } else if (num > total) {
              customCount = total;
              countInput.value = String(total);
              countWarnEl.textContent = `Tối đa ${total} câu khớp bộ lọc.`;
              countWarnEl.hidden = false;
            } else {
              customCount = num;
              countWarnEl.hidden = true;
            }
            syncSummaryLine();
          },
          onBlur: () => {
            const parsed = Math.floor(Number(countInput.value.replace(/\D+/g, '')));
            const clamped =
              Number.isFinite(parsed) && parsed > 0
                ? Math.min(total, parsed)
                : Math.min(total, Math.max(1, customCount || total));
            customCount = clamped;
            countInput.value = String(clamped);
            countWarnEl.hidden = true;
            syncSummaryLine();
          },
        });

        const customCountBox = h(
          'div',
          { className: 'kv-quiz-count-inline', hidden: countMode !== 'custom' && presetMode !== 'standard' },
          countInput,
          h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, `/ ${total} câu`),
          quotaBtn
        );

        const countModeSeg = buildSegmentedControl({
          items: [
            { value: 'all', label: `Toàn bộ (${total})` },
            { value: 'custom', label: 'Tùy chỉnh', disabled: total <= 1 },
          ],
          value: presetMode === 'standard' ? 'custom' : countMode,
          fullWidth: true,
          ariaLabel: 'Số câu mỗi lượt làm',
          onChange: (val) => {
            presetMode = 'custom';
            countMode = val === 'custom' ? 'custom' : 'all';
            if (countMode === 'all') {
              customTypeQuotas = null;
              countWarnEl.hidden = true;
            } else if (customCount >= total && total > 1 && !customTypeQuotas) {
              customCount = Math.min(20, Math.max(1, Math.floor(total / 2)));
              countInput.value = String(customCount);
            }
            renderPoolAndSession();
            if (countMode === 'custom') {
              requestAnimationFrame(() => sessionCardEl.querySelector('.kv-quiz-count-input')?.focus?.());
            }
          },
        });

        syncQuotaBtnLabel();

        const countRow = h(
          'div',
          { className: 'kv-up-setting-row' },
          h('span', { className: 'kv-up-setting-label' }, 'Số câu mỗi lượt làm'),
          h(
            'div',
            { className: 'kv-up-setting-ctrl kv-quiz-count-ctrl' },
            customCountBox,
            h('div', { className: 'kv-quiz-seg-wrap is-wide' }, countModeSeg.element)
          ),
          countWarnEl
        );

        // 2. Xáo trộn câu hỏi
        const shuffleSeg = buildSegmentedControl({
          items: [
            { value: 'on', label: 'Bật' },
            { value: 'off', label: 'Tắt' },
          ],
          value: shuffleQuestions ? 'on' : 'off',
          fullWidth: true,
          ariaLabel: 'Xáo trộn thứ tự câu hỏi',
          onChange: (val) => {
            shuffleQuestions = val === 'on';
            syncSummaryLine();
          },
        });

        const shuffleRow = h(
          'div',
          { className: 'kv-up-setting-row' },
          h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn câu hỏi'),
          h('div', { className: 'kv-up-setting-ctrl is-w-sm' }, shuffleSeg.element)
        );

        // 3. Xáo trộn phương án
        const shuffleOptSeg = buildSegmentedControl({
          items: [
            { value: 'on', label: 'Bật' },
            { value: 'off', label: 'Tắt' },
          ],
          value: shuffleOptions ? 'on' : 'off',
          fullWidth: true,
          ariaLabel: 'Xáo trộn phương án A/B/C/D và a/b/c/d',
          onChange: (val) => {
            shuffleOptions = val === 'on';
            syncSummaryLine();
          },
        });

        const shuffleOptRow = h(
          'div',
          { className: 'kv-up-setting-row' },
          h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn phương án'),
          h('div', { className: 'kv-up-setting-ctrl is-w-sm' }, shuffleOptSeg.element)
        );

        // 4. Thời gian làm bài
        const timePickerWrap = h('div', { className: 'kv-pill-row kv-bank-hub-time-row' });
        const timeBtns = HUB_TIME_CHOICES.map((tc) => {
          const btn = h(
            'button',
            {
              type: 'button',
              className: `kv-app-btn is-sm ${tc.sec === chosenTimeSec ? 'is-primary' : 'is-ghost'}`,
              onClick: () => {
                chosenTimeSec = tc.sec;
                timeBtns.forEach((b, i) => {
                  const on = HUB_TIME_CHOICES[i].sec === chosenTimeSec;
                  b.classList.toggle('is-primary', on);
                  b.classList.toggle('is-ghost', !on);
                });
                syncSummaryLine();
              },
            },
            tc.label
          );
          return btn;
        });
        timePickerWrap.append(...timeBtns);

        const timeRow = h(
          'div',
          { className: 'kv-up-setting-row' },
          h('span', { className: 'kv-up-setting-label' }, 'Thời gian làm bài'),
          timePickerWrap
        );

        sessionCardEl.append(countRow, shuffleRow, shuffleOptRow, timeRow);

        syncSummaryLine();

        const startBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary kv-bank-hub-start-btn',
            onClick: () => {
              const effCount = getEffectiveCount();
              const effQuotas = getEffectiveTypeQuotas();
              if (effCount <= 0 || !dedupedPool.length) return;
              const sessionCfg = {
                timeLimitSec: chosenTimeSec,
                count: effCount,
                typeQuotas: effQuotas,
                shuffleQuestions,
                shuffleOptions,
              };
              openQuizRunner({
                title:
                  activeTab === 'wrong'
                    ? `Ôn câu sai · ${resolvedSubject || 'Luyện tập'}`
                    : `Ngân hàng đề · ${resolvedSubject || 'Luyện tập'}`,
                subjectId: resolvedSubjectId,
                subjectName: resolvedSubject,
                lessonTitle: buildActiveFilterSubtitle(),
                source: activeTab === 'wrong' ? 'pool' : 'system_bank',
                mode: activeTab === 'wrong' ? 'wrong' : 'system_bank',
                preloadedQuestions: dedupedPool,
                skipDedupe: true,
                skipSetup: true,
                initialSessionCfg: sessionCfg,
                onAttemptSaved: () => {
                  if (!destroyed) refreshMetaAndPool();
                },
                onRetryHub: () => {
                  if (!destroyed) refreshMetaAndPool();
                },
              });
            },
          },
          'Bắt đầu làm bài'
        );

        ctaBarEl.append(summaryMetaEl, startBtn);
        resizeLenis();
      }

      async function fetchMatchedPool() {
        const seq = ++drawSeq;
        poolError = '';
        filterNotice = '';

        if (filterMode === 'lessons' && selectedLessonIds.size === 0) {
          poolLoading = false;
          rawMatchedCount = 0;
          dedupedPool = [];
          availCounts = countQuestionsByType([]);
          filterNotice = lessons.length
            ? 'Chọn ít nhất 1 bài học phía trên để lọc câu hỏi.'
            : 'Môn này chưa có danh mục bài học chuẩn.';
          renderPoolAndSession();
          return;
        }

        if (filterMode === 'lesson_range' && (!fromLessonId || !toLessonId)) {
          poolLoading = false;
          rawMatchedCount = 0;
          dedupedPool = [];
          availCounts = countQuestionsByType([]);
          filterNotice = 'Môn này chưa có danh mục bài học chuẩn để lọc theo khoảng bài.';
          renderPoolAndSession();
          return;
        }

        if (filterMode === 'exam_period' && !selectedPeriod) {
          poolLoading = false;
          rawMatchedCount = 0;
          dedupedPool = [];
          availCounts = countQuestionsByType([]);
          filterNotice = 'Chọn một kỳ kiểm tra phía trên để lọc câu hỏi.';
          renderPoolAndSession();
          return;
        }

        poolLoading = true;
        renderPoolAndSession();

        try {
          let rpcRes;
          if (activeTab === 'wrong') {
            rpcRes = await sb.rpc('my_wrong_subject_questions_v2', {
              p_subject: resolvedSubjectId,
              p_filter_mode: filterMode,
              p_lesson_ids: filterMode === 'lessons' ? Array.from(selectedLessonIds) : null,
              p_lesson_from: filterMode === 'lesson_range' ? fromLessonId : null,
              p_lesson_to: filterMode === 'lesson_range' ? toLessonId : null,
              p_exam_period: filterMode === 'exam_period' ? selectedPeriod : null,
            });
          } else {
            rpcRes = await sb.rpc('system_bank_draw_questions', {
              p_subject: resolvedSubjectId,
              p_filter_mode: filterMode,
              p_lesson_ids: filterMode === 'lessons' ? Array.from(selectedLessonIds) : null,
              p_lesson_from: filterMode === 'lesson_range' ? fromLessonId : null,
              p_lesson_to: filterMode === 'lesson_range' ? toLessonId : null,
              p_exam_period: filterMode === 'exam_period' ? selectedPeriod : null,
              p_include_covering_ranges: filterMode === 'lessons' ? Boolean(includeCoveringRanges) : false,
            });
          }

          if (destroyed || seq !== drawSeq) return;
          if (rpcRes.error) throw rpcRes.error;

          const rows = Array.isArray(rpcRes.data) ? rpcRes.data : [];
          rawMatchedCount = rows.length;
          dedupedPool = selectDiverseQuestions(rows, {
            limit: rows.length,
            preferNewest: activeTab === 'wrong',
          });
          availCounts = countQuestionsByType(dedupedPool);
          poolLoading = false;
          renderPoolAndSession();
        } catch (err) {
          if (destroyed || seq !== drawSeq) return;
          poolLoading = false;
          rawMatchedCount = 0;
          dedupedPool = [];
          availCounts = countQuestionsByType([]);
          poolError = translateError(err, 'Không tải được danh sách câu hỏi.');
          renderPoolAndSession();
        }
      }

      function mountHubShell() {
        clearEl(host);
        mainTabsCtrl?.destroy?.();

        mainTabsCtrl = createSlidingTabs({
          items: [
            { key: 'bank', label: 'Ngân hàng đề', badge: totalBankQuestions },
            { key: 'wrong', label: 'Ôn câu sai', badge: totalWrongQuestions },
          ],
          activeKey: activeTab,
          ariaLabel: 'Chọn chế độ luyện tập',
          className: 'is-full kv-bank-hub-main-tabs',
          onChange: (nextKey) => switchTab(nextKey),
        });

        modeBtnMap = new Map();
        const modeBar = h('div', {
          className: 'kv-bank-hub-mode-bar',
          role: 'radiogroup',
          'aria-label': 'Chế độ lọc câu hỏi',
        });

        FILTER_MODES.forEach((m) => {
          const isOn = m.key === filterMode;
          const btn = h(
            'button',
            {
              type: 'button',
              role: 'radio',
              'aria-checked': String(isOn),
              className: `kv-bank-hub-mode-btn${isOn ? ' is-active' : ''}`,
              onClick: () => {
                if (filterMode === m.key) return;
                setFilterMode(m.key, { animate: true });
              },
            },
            m.label
          );
          modeBtnMap.set(m.key, btn);
          modeBar.appendChild(btn);
        });

        filterPanelBodyEl = h('div', { className: 'kv-bank-hub-filter-body' });

        const filterCard = h(
          'section',
          { className: 'kv-app-card kv-bank-hub-card kv-bank-hub-filter-card' },
          h(
            'div',
            { className: 'kv-bank-hub-card-head' },
            h('span', { className: 'kv-bank-hub-section-lbl' }, 'Phạm vi câu hỏi'),
            modeBar
          ),
          filterPanelBodyEl
        );

        poolSummaryCardEl = h('section', { className: 'kv-app-card kv-bank-hub-card kv-bank-hub-summary-card' });
        sessionCardEl = h('section', { className: 'kv-app-card kv-bank-hub-card kv-quiz-setup-card kv-bank-hub-session-card', hidden: true });
        ctaBarEl = h('div', { className: 'kv-bank-hub-cta-bar', hidden: true });

        host.append(mainTabsCtrl.element, filterCard, poolSummaryCardEl, sessionCardEl, ctaBarEl);
        renderFilterBody(false);
        rebuildLenis();
      }

      const metaCacheKey = `${getMe()?.id || 'anon'}:${resolvedSubjectId}`;

      function applyMetaPayload(meta) {
        lessons = Array.isArray(meta?.lessons)
          ? [...meta.lessons]
              .filter((l) => l && l.id)
              .sort((a, b) => Number(a.sort ?? 0) - Number(b.sort ?? 0))
          : [];
        periodCounts = parsePeriodCountMap(meta?.exam_periods);
        totalBankQuestions = Math.max(0, Number(meta?.total_bank_questions || 0));
        totalWrongQuestions = Math.max(0, Number(meta?.total_wrong_questions || 0));
      }

      function applyInitialMetaDefaults() {
        if (lessons.length > 0) {
          fromLessonId = lessons[0].id;
          toLessonId = lessons[lessons.length - 1].id;
        }
        const firstNonZeroPeriod = EXAM_PERIODS.find((p) => (periodCounts.get(p.key) || 0) > 0);
        if (firstNonZeroPeriod) selectedPeriod = firstNonZeroPeriod.key;

        // Áp dụng presetLessonId (khi mở từ màn bài học)
        if (presetLessonId) {
          const directMatch = lessons.find((l) => l.id === presetLessonId);
          const titleMatch =
            !directMatch && presetLessonTitle
              ? lessons.find((l) => normalizeTextKey(l.title) === normalizeTextKey(presetLessonTitle))
              : null;
          const matched = directMatch || titleMatch || null;
          if (matched) {
            selectedLessonIds.add(matched.id);
            filterMode = 'lessons';
          }
        }
      }

      async function fetchMetaFromServer() {
        const { data, error } = await sb.rpc('system_bank_filter_meta', { p_subject: resolvedSubjectId });
        if (error) throw error;
        return Array.isArray(data) ? data[0] || {} : data || {};
      }

      async function loadMeta({ initial = false, force = false } = {}) {
        const seq = ++metaSeq;

        if (initial && !force) {
          const cached = bankMetaCache.get(metaCacheKey);
          if (cached && cached.value) {
            applyMetaPayload(cached.value);
            metaLoaded = true;
            applyInitialMetaDefaults();
            mountHubShell();
            if (cached.isStale) {
              bankMetaCache
                .fetchDeduped(metaCacheKey, fetchMetaFromServer)
                .then((freshMeta) => {
                  if (destroyed || seq !== metaSeq || !freshMeta) return;
                  applyMetaPayload(freshMeta);
                  syncTabBadges();
                  if (filterMode === 'exam_period') renderFilterBody(false);
                })
                .catch(() => {});
            }
            await fetchMatchedPool();
            return;
          }
        }

        if (initial) {
          clearEl(host);
          host.appendChild(renderStateBox('loading', 'Đang tải kho đề...'));
        }

        try {
          const meta = force
            ? await fetchMetaFromServer().then((m) => {
                bankMetaCache.set(metaCacheKey, m);
                return m;
              })
            : await bankMetaCache.fetchDeduped(metaCacheKey, fetchMetaFromServer);
          if (destroyed || seq !== metaSeq) return;

          applyMetaPayload(meta);

          if (!metaLoaded) {
            metaLoaded = true;
            applyInitialMetaDefaults();

            await swapLoadingToContent(host, () => {
              mountHubShell();
            });
          } else {
            syncTabBadges();
            if (filterMode === 'exam_period') renderFilterBody(false);
          }

          await fetchMatchedPool();
        } catch (err) {
          if (destroyed || seq !== metaSeq) return;
          if (initial) {
            clearEl(host);
            host.appendChild(
              renderStateBox('error', translateError(err, 'Không tải được dữ liệu Ngân hàng đề.'), {
                label: 'Thử lại',
                onClick: () => loadMeta({ initial: true, force: true }),
              })
            );
          }
        }
      }

      function refreshMetaAndPool() {
        loadMeta({ initial: false, force: true });
      }

      loadMeta({ initial: true });
    },
  });
}
