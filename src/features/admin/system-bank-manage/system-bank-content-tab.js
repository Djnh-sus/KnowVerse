// src/features/admin/system-bank-manage/system-bank-content-tab.js — Tab "Nội dung" trong màn quản lý bộ đề hệ thống.
import { translateError } from '../../../app/errors.js';
import { extractPlainText } from '../../editor/doc.js';
import {
  buildSystemSetTagBadges,
  countSystemQuestionsByType,
  formatQtypeBreakdown,
  launchSystemBankTryQuiz,
  renderSystemBankQuestionCard,
} from '../system-bank-viewer-modal.js';
import { renderTabErrorBox } from '../../../ui/async-tab-controller.js';
import { h, clearEl, formatDate, renderStateBox, swapLoadingToContent } from '../../../ui/dom.js';

function countClusterPeers(questions) {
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
  return { dupCountByCluster, varCountByCluster };
}

function matchesSearchQuery(q, searchQuery) {
  if (!searchQuery) return true;
  const stem = extractPlainText(q.content, 500);
  const optStr = Array.isArray(q.options)
    ? q.options.map((o) => (typeof o === 'string' ? o : extractPlainText(o, 200))).join(' ')
    : '';
  const exp = q.explain ? extractPlainText(q.explain, 300) : '';
  return `${stem} ${optStr} ${exp}`.toLowerCase().includes(searchQuery);
}

/**
 * Dựng tab "Nội dung" hiển thị chi tiết câu hỏi, bộ lọc dạng câu, tìm kiếm và nút Làm thử.
 */
export function renderSystemBankContentTab({
  sb,
  ws,
  bodyHost,
  subject,
  subjectDisplayName,
  lessonsById,
  loadDetail,
  onDetailLoaded,
  onOpenEditTab,
}) {
  let cancelled = false;
  let activeQtype = 'all';
  let searchQuery = '';
  let redrawQuestions = null;

  ws.setTopBar({
    title: 'Nội dung bộ đề',
    searchPlaceholder: 'Tìm nhanh trong các câu hỏi...',
    searchValue: '',
    debounceMs: 120,
    onSearch: (val) => {
      searchQuery = String(val || '').trim().toLowerCase();
      redrawQuestions?.();
    },
  });

  async function runLoad() {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải nội dung bộ đề...'));

    try {
      const detail = await loadDetail();
      if (cancelled) return;
      if (!detail) {
        clearEl(bodyHost);
        bodyHost.appendChild(renderStateBox('error', 'Không tìm thấy bộ đề này.'));
        return;
      }

      onDetailLoaded?.(detail);

      const questions = [...(detail.questions || [])].sort(
        (a, b) => Number(a.position || 0) - Number(b.position || 0)
      );
      const counts = countSystemQuestionsByType(questions);
      const breakdown = formatQtypeBreakdown(counts);
      const { dupCountByCluster, varCountByCluster } = countClusterPeers(questions);

      const tryQuizBtn =
        questions.length > 0
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-primary is-sm',
                onClick: () => launchSystemBankTryQuiz({ detail, questions, subject, subjectDisplayName }),
              },
              'Làm thử'
            )
          : null;

      const editShortcutBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => onOpenEditTab?.(),
        },
        'Chỉnh sửa'
      );

      const updatedText = detail.updated_at || detail.created_at
        ? `Cập nhật ${formatDate(detail.updated_at || detail.created_at)}`
        : '';

      const summaryCard = h(
        'section',
        { className: 'kv-app-card kv-app-stack kv-sysbank-manage-summary' },
        h(
          'div',
          { className: 'kv-sysbank-manage-head' },
          h(
            'div',
            { className: 'kv-sysbank-manage-head-main' },
            h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, detail.title || 'Bộ đề hệ thống'),
            updatedText ? h('p', { className: 'kv-app-meta', style: { margin: '4px 0 0' } }, updatedText) : null
          ),
          h('div', { className: 'kv-pill-row kv-sysbank-manage-actions' }, editShortcutBtn, tryQuizBtn)
        ),
        detail.description
          ? h('p', { className: 'kv-app-desc kv-sysbank-viewer-desc', style: { margin: 0 } }, detail.description)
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

      const typeFilterDefs = [
        { key: 'all', label: `Tất cả (${counts.total})` },
        counts.mcq > 0 ? { key: 'mcq', label: `TN (${counts.mcq})` } : null,
        counts.tf > 0 ? { key: 'tf', label: `Đ/S (${counts.tf})` } : null,
        counts.short > 0 ? { key: 'short', label: `TLN (${counts.short})` } : null,
      ].filter(Boolean);

      const typePillsHost = h('div', { className: 'kv-sysbank-filter-pills' });
      const qListHost = h('div', { className: 'kv-sysbank-viewer-list' });

      function drawTypePills() {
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
      }

      function drawQuestions() {
        clearEl(qListHost);
        const indexed = questions.map((q, idx) => ({ q, num: idx + 1 }));
        const filtered = indexed.filter(({ q }) => {
          if (activeQtype !== 'all' && q.qtype !== activeQtype) return false;
          return matchesSearchQuery(q, searchQuery);
        });

        if (!filtered.length) {
          qListHost.appendChild(
            renderStateBox(
              'empty',
              questions.length === 0 ? 'Bộ đề này chưa có câu hỏi nào.' : 'Không có câu hỏi nào khớp bộ lọc.'
            )
          );
          return;
        }

        filtered.forEach(({ q, num }) => {
          qListHost.appendChild(
            renderSystemBankQuestionCard(q, num, { sb, dupCountByCluster, varCountByCluster })
          );
        });
      }

      redrawQuestions = drawQuestions;

      await swapLoadingToContent(bodyHost, () => {
        if (cancelled) return;
        bodyHost.append(
          summaryCard,
          typeFilterDefs.length > 2 ? typePillsHost : null,
          qListHost
        );
        drawTypePills();
        drawQuestions();
      });
    } catch (err) {
      if (cancelled) return;
      clearEl(bodyHost);
      bodyHost.appendChild(
        renderTabErrorBox({
          title: 'Không tải được nội dung bộ đề',
          message: translateError(err, 'Không tải được nội dung bộ đề. Thử lại sau.'),
          onRetry: () => runLoad(),
        })
      );
    }
  }

  runLoad();

  return () => {
    cancelled = true;
    redrawQuestions = null;
  };
}
