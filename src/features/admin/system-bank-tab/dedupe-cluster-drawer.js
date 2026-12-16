// src/features/admin/system-bank-tab/dedupe-cluster-drawer.js — Màn rà soát cụm câu trùng & cùng dạng AI cho Ngân hàng đề hệ thống.
import { translateError } from '../../../app/errors.js';
import { renderQuestionPreviewCard } from '../../shared/quiz-preview-list.js';
import {
  runSubjectDedupeScan,
  fetchSubjectClusteredQuestions,
  groupQuestionsIntoClusters,
  detachQuestionFromCluster,
  setSystemBankQuestionHidden,
  keepOneHideOthersInCluster,
} from '../../shared/sysbank-dedupe-runner.js';
import { createAsyncTabController } from '../../../ui/async-tab-controller.js';
import { createSlidingTabs } from '../../../ui/select.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';

function shortClusterCode(clusterId) {
  const s = String(clusterId || '').trim();
  if (!s) return '—';
  return s.length > 8 ? s.slice(0, 8) : s;
}

/**
 * Mở modal rà soát trực quan các cụm câu hỏi trùng lặp (`dedupe_cluster_id`)
 * và cụm câu cùng dạng (`variant_cluster_id`) của 1 môn/khối hệ thống.
 *
 * @param {{
 *   sb: object,
 *   subject: object,
 *   subjectDisplayName?: string,
 *   onMutated?: (counts: { totalClusterCount: number, dedupeCount: number, variantCount: number, activeDuplicateClusterCount: number }) => void,
 * }} cfg
 */
export function openDedupeClusterDrawer({
  sb,
  subject,
  subjectDisplayName = '',
  onMutated = null,
} = {}) {
  if (!sb || !subject?.id) {
    showToast('Không xác định được môn học cần rà soát.');
    return;
  }

  const label =
    subjectDisplayName ||
    [subject.full_name || subject.name || 'Môn học', subject.grade_id ? `Khối ${subject.grade_id}` : '']
      .filter(Boolean)
      .join(' · ');

  openOverlay({
    id: 'kvSystemBankDedupeOverlay',
    title: 'Rà soát cụm câu trùng AI',
    subtitle: label,
    size: 'full',
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack kv-dedupe-cluster-shell' });
      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      let activeTab = 'dedupe';
      let grouped = {
        dedupeClusters: [],
        variantClusters: [],
        totalClusterCount: 0,
        activeDuplicateClusterCount: 0,
      };
      let lenisCtrl = null;
      let tabsCtrl = null;
      let busyAction = false;
      let hasPickedInitialTab = false;

      const summaryLine = h('p', { className: 'kv-app-meta kv-dedupe-cluster-summary', style: { margin: 0 } }, '');
      const listHost = h('div', { className: 'kv-app-stack kv-dedupe-cluster-list' });

      function getCountsSnapshot() {
        return {
          totalClusterCount: grouped.totalClusterCount,
          dedupeCount: grouped.dedupeClusters.length,
          variantCount: grouped.variantClusters.length,
          activeDuplicateClusterCount: grouped.activeDuplicateClusterCount,
        };
      }

      function syncSummaryAndTabBadges() {
        const dupCount = grouped.dedupeClusters.length;
        const varCount = grouped.variantClusters.length;
        const activeDup = grouped.activeDuplicateClusterCount;

        const parts = [
          `${dupCount} cụm trùng lặp`,
          `${varCount} cụm cùng dạng`,
          activeDup > 0 ? `${activeDup} cụm còn từ 2 câu đang hiện` : 'Không còn cụm trùng đang hiện song song',
        ];
        summaryLine.textContent = parts.join(' · ');

        if (tabsCtrl?.updateBadges) {
          tabsCtrl.updateBadges({
            dedupe: dupCount > 0 ? String(dupCount) : null,
            variant: varCount > 0 ? String(varCount) : null,
          });
        }
      }

      async function runMutation(btn, fn, successMessage) {
        if (busyAction) return;
        busyAction = true;
        if (btn) btn.disabled = true;
        try {
          const result = await fn();
          if (typeof successMessage === 'function') {
            const msg = successMessage(result);
            if (msg) showToast(msg);
          } else if (successMessage) {
            showToast(successMessage);
          }
          await loadCtrl.reload();
          onMutated?.(getCountsSnapshot());
        } catch (err) {
          showToast(translateError(err, 'Không cập nhật được câu hỏi lúc này.'));
        } finally {
          busyAction = false;
          if (btn && btn.isConnected) btn.disabled = false;
        }
      }

      function buildClusterCard(cluster, clusterIdx) {
        const isDedupe = cluster.kind === 'dedupe';
        const kindLabel = isDedupe ? 'Trùng lặp' : 'Cùng dạng';
        const badgeCls = isDedupe
          ? cluster.activeCount >= 2
            ? 'kv-review-pill is-warn'
            : 'kv-review-pill is-ok'
          : 'kv-chip';

        const statusText =
          cluster.activeCount >= 2
            ? `${cluster.activeCount} câu đang hiện${cluster.hiddenCount > 0 ? ` · ${cluster.hiddenCount} đã ẩn` : ''}`
            : `${cluster.activeCount} đang hiện · ${cluster.hiddenCount} đã ẩn`;

        const grid = h('div', { className: 'kv-dedupe-cluster-grid' });

        cluster.questions.forEach((q, qIdx) => {
          const isHidden = Boolean(q.hidden);
          const posNum = Number(q.position) > 0 ? Number(q.position) : qIdx + 1;

          const keepBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              title: 'Giữ lại câu này và tự động ẩn các câu trùng khác trong cùng cụm',
              onClick: () =>
                runMutation(
                  keepBtn,
                  () =>
                    keepOneHideOthersInCluster({
                      sb,
                      subjectId: subject.id,
                      clusterQuestions: cluster.questions,
                      keepQuestion: q,
                    }),
                  (changed) =>
                    changed > 0
                      ? `Đã giữ lại Câu ${posNum} và cập nhật ${changed} câu trong cụm.`
                      : 'Câu này đã là câu duy nhất đang hiện trong cụm.'
                ),
            },
            'Giữ lại'
          );

          const toggleHiddenBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () =>
                runMutation(
                  toggleHiddenBtn,
                  () =>
                    setSystemBankQuestionHidden({
                      sb,
                      subjectId: subject.id,
                      question: q,
                      hidden: !isHidden,
                    }),
                  isHidden ? 'Đã hiện lại câu hỏi trong ngân hàng đề.' : 'Đã ẩn câu trùng khỏi ngân hàng đề.'
                ),
            },
            isHidden ? 'Hiện lại' : 'Ẩn câu trùng'
          );

          const detachBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-danger is-sm',
              title: 'Gỡ câu hỏi này ra khỏi cụm hiện tại',
              onClick: () =>
                runMutation(
                  detachBtn,
                  () =>
                    detachQuestionFromCluster({
                      sb,
                      subjectId: subject.id,
                      question: q,
                      clusterKind: cluster.kind,
                    }),
                  'Đã gỡ câu hỏi khỏi cụm.'
                ),
            },
            'Gỡ khỏi cụm'
          );

          const footerEl = h(
            'div',
            { className: 'kv-dedupe-cluster-actions kv-pill-row' },
            keepBtn,
            toggleHiddenBtn,
            detachBtn
          );

          const cardEl = renderQuestionPreviewCard(q, posNum, {
            sb,
            variant: 'bank',
            extraBadges: [
              h(
                'span',
                { className: 'kv-chip', title: q.set_title || 'Bộ đề hệ thống' },
                q.set_title || 'Bộ đề hệ thống'
              ),
              isHidden
                ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn')
                : h('span', { className: 'kv-review-pill is-ok' }, 'Đang hiện'),
            ],
            footerEl,
          });

          const itemWrap = h(
            'div',
            { className: `kv-dedupe-cluster-item${isHidden ? ' is-hidden' : ''}` },
            cardEl
          );
          grid.appendChild(itemWrap);
        });

        return h(
          'section',
          { className: 'kv-app-card kv-app-stack kv-dedupe-cluster-card' },
          h(
            'div',
            { className: 'kv-q-head is-multi-action kv-dedupe-cluster-card-head' },
            h(
              'div',
              { className: 'kv-pill-row' },
              h('strong', null, `Cụm #${clusterIdx + 1}`),
              h('span', { className: badgeCls }, kindLabel),
              h('span', { className: 'kv-chip' }, `${cluster.questions.length} câu`),
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, statusText)
            ),
            h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `Mã cụm: ${shortClusterCode(cluster.id)}`)
          ),
          grid
        );
      }

      function renderActiveClusterList() {
        clearEl(listHost);
        const list = activeTab === 'variant' ? grouped.variantClusters : grouped.dedupeClusters;

        if (!list.length) {
          const emptyMsg =
            activeTab === 'variant'
              ? 'Chưa có cụm câu cùng dạng nào ở môn và khối này.'
              : 'Không còn cụm câu trùng lặp nào cần rà soát ở môn và khối này.';
          listHost.appendChild(renderStateBox('empty', emptyMsg));
        } else {
          list.forEach((cluster, idx) => {
            listHost.appendChild(buildClusterCard(cluster, idx));
          });
        }

        requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
      }

      const rescanBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: async () => {
            if (busyAction) return;
            busyAction = true;
            rescanBtn.disabled = true;
            const prev = rescanBtn.textContent;
            rescanBtn.textContent = 'Đang quét lại...';
            try {
              const res = await runSubjectDedupeScan({
                sb,
                subjectId: subject.id,
                subjectName: label,
              });
              showToast(res.summaryText, 4000);
              await loadCtrl.reload();
              onMutated?.(getCountsSnapshot());
            } catch (err) {
              showToast(translateError(err, 'Không quét được câu trùng lúc này.'), 4200);
            } finally {
              busyAction = false;
              if (rescanBtn.isConnected) {
                rescanBtn.disabled = false;
                rescanBtn.textContent = prev;
              }
            }
          },
        },
        'Quét lại bằng AI'
      );
      modal.setHeaderExtra(rescanBtn);

      const loadCtrl = createAsyncTabController({
        container: host,
        loadingText: 'Đang tải danh sách cụm câu trùng...',
        errorTitle: 'Không tải được cụm câu trùng',
        onLoad: async () => {
          const rows = await fetchSubjectClusteredQuestions(sb, subject.id);
          return groupQuestionsIntoClusters(rows);
        },
        onRender: (nextGrouped) => {
          grouped = nextGrouped;
          if (!hasPickedInitialTab) {
            hasPickedInitialTab = true;
            if (!grouped.dedupeClusters.length && grouped.variantClusters.length) {
              activeTab = 'variant';
            }
          }

          clearEl(host);
          tabsCtrl?.destroy?.();
          tabsCtrl = createSlidingTabs({
            className: 'is-full',
            ariaLabel: 'Chọn nhóm cụm rà soát',
            activeKey: activeTab,
            items: [
              {
                key: 'dedupe',
                label: 'Trùng lặp',
                badge: grouped.dedupeClusters.length > 0 ? String(grouped.dedupeClusters.length) : undefined,
              },
              {
                key: 'variant',
                label: 'Cùng dạng',
                badge: grouped.variantClusters.length > 0 ? String(grouped.variantClusters.length) : undefined,
              },
            ],
            onChange: (key) => {
              activeTab = key;
              renderActiveClusterList();
            },
          });

          const headBar = h(
            'div',
            { className: 'kv-dedupe-cluster-head kv-app-stack' },
            summaryLine,
            tabsCtrl.element
          );

          host.append(headBar, listHost);
          syncSummaryAndTabBadges();
          renderActiveClusterList();

          lenisCtrl?.destroy?.();
          lenisCtrl = attachScopedLenis(scrollWrap, host);
        },
      });

      modal.onCleanup(() => {
        loadCtrl.destroy();
        tabsCtrl?.destroy?.();
        lenisCtrl?.destroy?.();
      });

      loadCtrl.run();
    },
  });
}
