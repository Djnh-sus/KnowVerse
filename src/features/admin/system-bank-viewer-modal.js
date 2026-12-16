// src/features/admin/system-bank-viewer-modal.js — Xem trước chi tiết bộ đề Ngân hàng hệ thống (chỉ đọc) & tiện ích chuẩn hóa nhãn dùng chung.
import { translateError } from '../../app/errors.js';
import { extractPlainText } from '../editor/doc.js';
import { renderQuestionPreviewCard } from '../shared/quiz-preview-list.js';
import { renderTabErrorBox } from '../../ui/async-tab-controller.js';
import { h, clearEl, formatDate, renderStateBox, swapLoadingToContent, createSearchInputBox } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

export const EXAM_PERIOD_OPTIONS = Object.freeze([
  { value: 'mid_hk1', label: 'Giữa HK1' },
  { value: 'final_hk1', label: 'Cuối HK1' },
  { value: 'mid_hk2', label: 'Giữa HK2' },
  { value: 'final_hk2', label: 'Cuối HK2' },
  { value: 'chapter_review', label: 'Ôn tập chương' },
  { value: 'comprehensive', label: 'Ôn tổng hợp' },
]);

export const EXAM_PERIOD_LABEL = Object.freeze(
  Object.fromEntries(EXAM_PERIOD_OPTIONS.map((o) => [o.value, o.label]))
);

export const TAG_MODE_LABEL = Object.freeze({
  lessons: 'Theo bài',
  lesson_range: 'Khoảng bài',
  exam_period: 'Kỳ kiểm tra',
});

export function getExamPeriodLabel(key) {
  if (!key) return '';
  return EXAM_PERIOD_LABEL[String(key)] || String(key);
}

export function countSystemQuestionsByType(questions = []) {
  let mcq = 0;
  let tf = 0;
  let short = 0;
  for (const q of Array.isArray(questions) ? questions : []) {
    if (q?.qtype === 'tf') tf += 1;
    else if (q?.qtype === 'short') short += 1;
    else mcq += 1;
  }
  return { total: mcq + tf + short, mcq, tf, short };
}

export function formatQtypeBreakdown({ mcq = 0, tf = 0, short = 0 } = {}) {
  const parts = [
    mcq > 0 ? `${mcq} NLC` : '',
    tf > 0 ? `${tf} Đ/S` : '',
    short > 0 ? `${short} TLN` : '',
  ].filter(Boolean);
  return parts.join(' · ');
}

function extractStringArray(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') return String(item.id || item.lesson_id || '').trim();
      return '';
    })
    .filter(Boolean);
}

function extractLessonTitleList(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') return String(item.title || item.name || '').trim();
      return '';
    })
    .filter(Boolean);
}

/**
 * Chuẩn hóa dữ liệu trả về từ RPC `admin_get_system_bank_set(p_set)` bất kể shape lồng `set` hay phẳng.
 */
export function normalizeSystemBankSetDetail(raw) {
  const unwrapped = Array.isArray(raw) ? raw[0] : raw;
  if (!unwrapped || typeof unwrapped !== 'object') return null;

  const meta = unwrapped.set && typeof unwrapped.set === 'object' ? unwrapped.set : unwrapped;
  const rawLessons = unwrapped.lessons || meta.lessons || [];
  const rawLessonIds =
    unwrapped.lesson_ids ||
    meta.lesson_ids ||
    (Array.isArray(rawLessons) ? rawLessons.map((l) => (typeof l === 'object' ? l?.id : l)) : []);

  const lessonIds = extractStringArray(rawLessonIds);
  const lessonTitles = extractLessonTitleList(unwrapped.lesson_titles || meta.lesson_titles || rawLessons);
  const questions = Array.isArray(unwrapped.questions)
    ? unwrapped.questions
    : Array.isArray(meta.questions)
      ? meta.questions
      : [];

  return {
    id: meta.id || unwrapped.id || null,
    subject_id: meta.subject_id || unwrapped.subject_id || null,
    title: String(meta.title || unwrapped.title || ''),
    description: String(meta.description || unwrapped.description || ''),
    tag_mode: meta.tag_mode || unwrapped.tag_mode || 'lessons',
    exam_period: meta.exam_period || unwrapped.exam_period || null,
    lesson_from_id: meta.lesson_from_id || unwrapped.lesson_from_id || null,
    lesson_to_id: meta.lesson_to_id || unwrapped.lesson_to_id || null,
    lesson_from_title: String(meta.lesson_from_title || unwrapped.lesson_from_title || ''),
    lesson_to_title: String(meta.lesson_to_title || unwrapped.lesson_to_title || ''),
    lesson_ids: lessonIds,
    lesson_titles: lessonTitles,
    created_at: meta.created_at || unwrapped.created_at || null,
    updated_at: meta.updated_at || unwrapped.updated_at || null,
    questions,
  };
}

/**
 * Dựng danh sách chip nhãn phân loại bắt buộc của 1 bộ đề hệ thống.
 */
export function buildSystemSetTagBadges(set, lessonsById = new Map(), { maxLessons = 3 } = {}) {
  const chips = [];
  if (!set || typeof set !== 'object') return chips;

  const mode = set.tag_mode || 'lessons';
  if (mode === 'lessons') {
    const ids = extractStringArray(set.lesson_ids || set.lessons);
    let titles = ids
      .map((id) => lessonsById.get(id)?.title || '')
      .filter(Boolean);
    if (!titles.length) {
      titles = extractLessonTitleList(set.lesson_titles || set.lessons);
    }
    if (!titles.length) {
      chips.push(h('span', { className: 'kv-chip kv-sysbank-tag-chip is-mode-lessons' }, 'Theo bài học'));
    } else {
      const visible = titles.slice(0, maxLessons);
      visible.forEach((t) => {
        chips.push(h('span', { className: 'kv-chip kv-sysbank-tag-chip is-mode-lessons', title: t }, t));
      });
      if (titles.length > maxLessons) {
        const rest = titles.slice(maxLessons);
        chips.push(
          h(
            'span',
            {
              className: 'kv-chip kv-sysbank-tag-chip is-more',
              title: rest.join(', '),
            },
            `+${rest.length} bài`
          )
        );
      }
    }
  } else if (mode === 'lesson_range') {
    const fromTitle =
      lessonsById.get(set.lesson_from_id)?.title ||
      set.lesson_from_title ||
      'Bài đầu';
    const toTitle =
      lessonsById.get(set.lesson_to_id)?.title ||
      set.lesson_to_title ||
      'Bài cuối';
    const label = fromTitle === toTitle ? fromTitle : `Từ ${fromTitle} → ${toTitle}`;
    chips.push(
      h('span', { className: 'kv-chip kv-sysbank-tag-chip is-mode-range', title: label }, label)
    );
    if (set.exam_period) {
      chips.push(
        h(
          'span',
          { className: 'kv-chip kv-sysbank-tag-chip is-mode-period' },
          getExamPeriodLabel(set.exam_period)
        )
      );
    }
  } else if (mode === 'exam_period') {
    const periodLbl = getExamPeriodLabel(set.exam_period) || 'Kỳ kiểm tra';
    chips.push(h('span', { className: 'kv-chip kv-sysbank-tag-chip is-mode-period' }, periodLbl));
  }

  return chips;
}

function renderViewerQuestionRow(q, displayIndex, { sb, dupCountByCluster, varCountByCluster }) {
  const dupPeers = q.dedupe_cluster_id ? dupCountByCluster.get(q.dedupe_cluster_id) || 0 : 0;
  const varPeers = q.variant_cluster_id ? varCountByCluster.get(q.variant_cluster_id) || 0 : 0;

  const extraBadges = [
    q.hidden ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn') : null,
    dupPeers > 1
      ? h('span', { className: 'kv-review-pill is-warn', title: 'Câu hỏi thuộc nhóm trùng lặp đã gom cụm' }, 'Trùng trong bộ')
      : null,
    varPeers > 1
      ? h('span', { className: 'kv-chip', title: 'Cùng dạng bài đổi số liệu' }, 'Cùng dạng')
      : null,
  ].filter(Boolean);

  return renderQuestionPreviewCard(q, displayIndex, {
    sb,
    variant: 'bank',
    extraBadges,
  });
}

/**
 * Mở modal xem trước chỉ đọc cho 1 bộ đề Ngân hàng hệ thống.
 * @param {{ sb: object, setId: string, setSummary?: object|null, subject?: object|null, lessons?: Array<object>, onEdit?: (detail: object) => void }} cfg
 */
export function openSystemBankViewerModal({
  sb,
  setId,
  setSummary = null,
  subject = null,
  lessons = [],
  onEdit = null,
} = {}) {
  if (!sb || !setId) {
    showToast('Không tìm thấy mã bộ đề cần xem.');
    return;
  }

  const subjectDisplayName = String(subject?.full_name || subject?.name || '').trim();
  const gradeLabel = subject?.grade_id ? `Khối ${subject.grade_id}` : '';
  const lessonsById = new Map((Array.isArray(lessons) ? lessons : []).map((l) => [l.id, l]));

  openOverlay({
    id: 'kvSystemBankViewerOverlay',
    title: setSummary?.title || 'Xem bộ đề hệ thống',
    subtitle: [subjectDisplayName, gradeLabel].filter(Boolean).join(' · '),
    size: 'full',
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      let lenisCtrl = null;
      let closed = false;
      modal.onCleanup(() => {
        closed = true;
        lenisCtrl?.destroy?.();
      });

      async function loadDetail() {
        clearEl(host);
        host.appendChild(renderStateBox('loading', 'Đang tải nội dung bộ đề...'));

        try {
          const { data, error } = await sb.rpc('admin_get_system_bank_set', { p_set: setId });
          if (closed) return;
          if (error) throw error;
          const detail = normalizeSystemBankSetDetail(data);
          if (!detail) {
            clearEl(host);
            host.appendChild(renderStateBox('error', 'Không tìm thấy bộ đề này.'));
            return;
          }

          modal.setTitle(
            detail.title || setSummary?.title || 'Bộ đề hệ thống',
            [subjectDisplayName, gradeLabel, detail.updated_at ? `Cập nhật ${formatDate(detail.updated_at)}` : '']
              .filter(Boolean)
              .join(' · ')
          );

          const questions = [...detail.questions].sort(
            (a, b) => Number(a.position || 0) - Number(b.position || 0)
          );
          const counts = countSystemQuestionsByType(questions);
          const breakdown = formatQtypeBreakdown(counts);

          const dupCountByCluster = new Map();
          const varCountByCluster = new Map();
          for (const q of questions) {
            if (q.dedupe_cluster_id) {
              dupCountByCluster.set(q.dedupe_cluster_id, (dupCountByCluster.get(q.dedupe_cluster_id) || 0) + 1);
            }
            if (q.variant_cluster_id) {
              varCountByCluster.set(q.variant_cluster_id, (varCountByCluster.get(q.variant_cluster_id) || 0) + 1);
            }
          }

          const tryQuizBtn =
            questions.length > 0
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-primary is-sm',
                    onClick: () => {
                      if (typeof window.KV_CONTENT?.openQuiz !== 'function') {
                        showToast('Trình làm bài chưa sẵn sàng.');
                        return;
                      }
                      const preloadedQuestions = questions
                        .filter((q) => q.valid !== false && !q.hidden)
                        .map((q, idx) => ({
                          ...q,
                          position: q.position || idx + 1,
                          set_id: detail.id,
                          set_title: detail.title,
                          question_source: 'system_bank',
                        }));
                      if (!preloadedQuestions.length) {
                        showToast('Bộ đề chưa có câu hợp lệ để làm thử.');
                        return;
                      }
                      window.KV_CONTENT.openQuiz({
                        mode: 'system_bank',
                        source: 'system_bank',
                        preloadedQuestions,
                        title: detail.title,
                        subjectId: subject?.id || detail.subject_id || null,
                        subjectName: subjectDisplayName || 'Môn học',
                      });
                    },
                  },
                  'Làm thử'
                )
              : null;

          const editBtn =
            typeof onEdit === 'function'
              ? h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-ghost is-sm',
                    onClick: () => {
                      modal.close(true);
                      onEdit(detail);
                    },
                  },
                  'Sửa'
                )
              : null;

          modal.setHeaderExtra(editBtn, tryQuizBtn);

          let activeQtype = 'all';
          let searchQuery = '';

          const summaryHead = h(
            'div',
            { className: 'kv-sysbank-viewer-head' },
            detail.description
              ? h('p', { className: 'kv-app-desc kv-sysbank-viewer-desc' }, detail.description)
              : null,
            h(
              'div',
              { className: 'kv-pill-row kv-sysbank-tag-row' },
              ...buildSystemSetTagBadges(detail, lessonsById, { maxLessons: 8 }),
              h(
                'span',
                { className: 'kv-chip kv-sysbank-stat-chip' },
                breakdown ? `${counts.total} câu · ${breakdown}` : `${counts.total} câu`
              )
            )
          );

          const filterRow = h('div', { className: 'kv-sysbank-viewer-filters' });
          const typePillsHost = h('div', { className: 'kv-sysbank-filter-pills' });
          const qListHost = h('div', { className: 'kv-sysbank-viewer-list' });

          const typeFilterDefs = [
            { key: 'all', label: `Tất cả (${counts.total})` },
            counts.mcq > 0 ? { key: 'mcq', label: `NLC (${counts.mcq})` } : null,
            counts.tf > 0 ? { key: 'tf', label: `Đ/S (${counts.tf})` } : null,
            counts.short > 0 ? { key: 'short', label: `TLN (${counts.short})` } : null,
          ].filter(Boolean);

          const drawTypePills = () => {
            clearEl(typePillsHost);
            if (typeFilterDefs.length <= 2) return;
            typeFilterDefs.forEach((f) => {
              typePillsHost.appendChild(
                h(
                  'button',
                  {
                    type: 'button',
                    className: `kv-sysbank-filter-pill${activeQtype === f.key ? ' is-active' : ''}`,
                    onClick: () => {
                      activeQtype = f.key;
                      drawTypePills();
                      drawQuestions();
                    },
                  },
                  f.label
                )
              );
            });
          };

          const searchBox =
            questions.length >= 6
              ? createSearchInputBox({
                  placeholder: 'Tìm nhanh trong các câu hỏi...',
                  ariaLabel: 'Tìm nhanh trong các câu hỏi',
                  style: { flex: '1 1 210px', minWidth: '0' },
                  onInput: (val) => {
                    searchQuery = val.trim().toLowerCase();
                    drawQuestions();
                  },
                })
              : null;

          if (typeFilterDefs.length > 2 || searchBox) {
            if (typeFilterDefs.length > 2) filterRow.appendChild(typePillsHost);
            if (searchBox) filterRow.appendChild(searchBox.element);
          }

          function drawQuestions() {
            clearEl(qListHost);
            const indexed = questions.map((q, idx) => ({ q, num: idx + 1 }));
            const filtered = indexed.filter(({ q }) => {
              if (activeQtype !== 'all' && q.qtype !== activeQtype) return false;
              if (!searchQuery) return true;
              const stem = extractPlainText(q.content, 500);
              const optStr = Array.isArray(q.options)
                ? q.options.map((o) => (typeof o === 'string' ? o : extractPlainText(o, 200))).join(' ')
                : '';
              const exp = q.explain ? extractPlainText(q.explain, 300) : '';
              return `${stem} ${optStr} ${exp}`.toLowerCase().includes(searchQuery);
            });

            if (!filtered.length) {
              qListHost.appendChild(
                renderStateBox(
                  'empty',
                  questions.length === 0
                    ? 'Bộ đề này chưa có câu hỏi nào.'
                    : 'Không có câu hỏi nào khớp bộ lọc.'
                )
              );
            } else {
              filtered.forEach(({ q, num }) => {
                qListHost.appendChild(
                  renderViewerQuestionRow(q, num, { sb, dupCountByCluster, varCountByCluster })
                );
              });
            }

            requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
          }

          await swapLoadingToContent(host, () => {
            if (closed) return;
            host.append(summaryHead, filterRow.childElementCount ? filterRow : null, qListHost);
            drawTypePills();
            drawQuestions();
            lenisCtrl?.destroy?.();
            lenisCtrl = attachScopedLenis(scrollWrap, host);
          });
        } catch (err) {
          if (closed) return;
          clearEl(host);
          host.appendChild(
            renderTabErrorBox({
              title: 'Không tải được bộ đề',
              message: translateError(err, 'Không tải được nội dung bộ đề. Thử lại sau.'),
              onRetry: () => loadDetail(),
            })
          );
        }
      }

      loadDetail();
    },
  });
}
