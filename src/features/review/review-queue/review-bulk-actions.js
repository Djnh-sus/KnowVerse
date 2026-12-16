// src/features/review/review-queue/review-bulk-actions.js — Chọn nhiều & Duyệt / Từ chối / Đổi người duyệt hàng loạt cho hàng chờ duyệt.
import { triggerMailOutbox } from '../../../app/mail-trigger.js';
import { triggerPushOutbox } from '../../../app/push-client.js';
import { runConcurrencyPool } from '../../shared/invite-and-requests-cards.js';
import { h } from '../../../ui/dom.js';
import { openConfirmDialog } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';
import { openBulkReassignDialog } from './review-reassign-modal.js';

/**
 * Tạo bộ điều khiển chọn nhiều & thao tác hàng loạt trên hàng chờ duyệt bài.
 */
export function createReviewBulkActions({
  sb,
  canReassign = false,
  getVisibleRows,
  onReload,
} = {}) {
  const selectedIds = new Set();
  const checkboxById = new Map();
  let bulkBusy = false;

  const selectAllInput = h('input', {
    type: 'checkbox',
    className: 'kv-bulk-check',
    'aria-label': 'Chọn tất cả bài chờ duyệt đang hiển thị',
    onChange: () => {
      const visible = getVisibleRows?.() || [];
      if (selectAllInput.checked) {
        visible.forEach((it) => {
          if (it?.revision_id) selectedIds.add(it.revision_id);
        });
      } else {
        visible.forEach((it) => {
          if (it?.revision_id) selectedIds.delete(it.revision_id);
        });
      }
      checkboxById.forEach((cb, rid) => {
        cb.checked = selectedIds.has(rid);
      });
      syncUI();
    },
  });

  const selectAllCountEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
  const selectAllBar = h(
    'div',
    {
      className: 'kv-q-head is-single-action',
      hidden: true,
      style: { padding: '2px 4px' },
    },
    h(
      'label',
      {
        className: 'kv-pill-row',
        style: { cursor: 'pointer', gap: '8px', fontSize: '13px', color: 'var(--text)' },
      },
      selectAllInput,
      h('span', null, 'Chọn tất cả')
    ),
    selectAllCountEl
  );

  const countEl = h('span', { className: 'kv-bulk-bar-count' }, '');

  const approveBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => handleBulkApprove(),
    },
    'Duyệt đã chọn'
  );

  const rejectBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => handleBulkReject(),
    },
    'Từ chối đã chọn'
  );

  const reassignBtn = canReassign
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => handleBulkReassign(),
        },
        'Đổi người duyệt'
      )
    : null;

  const clearBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => clearSelection(),
    },
    'Bỏ chọn'
  );

  const bulkBar = h(
    'div',
    { className: 'kv-bulk-bar', hidden: true },
    countEl,
    h('div', { className: 'kv-pill-row' }, approveBtn, rejectBtn, reassignBtn, clearBtn)
  );

  function getSelectedItems() {
    const visible = getVisibleRows?.() || [];
    return visible.filter((it) => it?.revision_id && selectedIds.has(it.revision_id));
  }

  function clearSelection() {
    selectedIds.clear();
    checkboxById.forEach((cb) => {
      cb.checked = false;
    });
    selectAllInput.checked = false;
    selectAllInput.indeterminate = false;
    syncUI();
  }

  function syncUI() {
    const visible = getVisibleRows?.() || [];
    const total = visible.length;
    const selectedVisibleCount = visible.reduce(
      (acc, it) => acc + (it?.revision_id && selectedIds.has(it.revision_id) ? 1 : 0),
      0
    );

    selectAllBar.hidden = total === 0;
    selectAllCountEl.textContent = total > 0 ? `${total} bài chờ duyệt` : '';
    selectAllInput.checked = total > 0 && selectedVisibleCount === total;
    selectAllInput.indeterminate = selectedVisibleCount > 0 && selectedVisibleCount < total;
    selectAllInput.disabled = bulkBusy;

    bulkBar.hidden = selectedVisibleCount === 0;
    countEl.textContent = `Đã chọn ${selectedVisibleCount}/${total} bài`;

    approveBtn.disabled = bulkBusy || selectedVisibleCount === 0;
    rejectBtn.disabled = bulkBusy || selectedVisibleCount === 0;
    if (reassignBtn) reassignBtn.disabled = bulkBusy || selectedVisibleCount === 0;
    clearBtn.disabled = bulkBusy;
  }

  function handleBulkApprove() {
    const targets = getSelectedItems();
    if (bulkBusy || !targets.length) return;

    openConfirmDialog({
      title: 'Duyệt các bài đã chọn?',
      message: `Xác nhận duyệt ${targets.length} bài đóng góp đang chọn?`,
      confirmText: `Duyệt ${targets.length} bài`,
      onConfirm: async () => {
        bulkBusy = true;
        const prevLabel = approveBtn.textContent;
        approveBtn.textContent = `Đang duyệt (${targets.length})...`;
        syncUI();
        try {
          const { ok, failed } = await runConcurrencyPool(
            targets,
            async (it) => {
              const { error } = await sb.rpc('review_revision', {
                p_revision: it.revision_id,
                p_approve: true,
                p_note: null,
              });
              if (error) throw error;
            },
            { concurrency: 4 }
          );

          if (ok > 0) {
            triggerMailOutbox();
            triggerPushOutbox();
          }

          if (failed === 0) {
            showToast(`Đã duyệt ${ok}/${targets.length} bài.`);
          } else if (ok > 0) {
            showToast(`Đã duyệt ${ok}/${targets.length} bài (${failed} lỗi).`, 4200);
          } else {
            showToast(`Không duyệt được bài nào (${failed} lỗi).`, 4200);
          }

          clearSelection();
          if (ok > 0) onReload?.();
          return true;
        } finally {
          bulkBusy = false;
          approveBtn.textContent = prevLabel;
          syncUI();
        }
      },
    });
  }

  function handleBulkReject() {
    const targets = getSelectedItems();
    if (bulkBusy || !targets.length) return;

    openConfirmDialog({
      title: `Từ chối ${targets.length} bài đã chọn`,
      message: `Nhập lý do từ chối chung gửi tới tác giả của ${targets.length} bài đang chọn:`,
      confirmText: `Từ chối ${targets.length} bài`,
      danger: true,
      inputLabel: 'Lý do từ chối (bắt buộc)',
      inputPlaceholder: 'Ví dụ: Nội dung chưa đạt yêu cầu, sai công thức hoặc thiếu dẫn chứng...',
      inputRequired: true,
      onConfirm: async (note) => {
        bulkBusy = true;
        const prevLabel = rejectBtn.textContent;
        rejectBtn.textContent = `Đang từ chối (${targets.length})...`;
        syncUI();
        try {
          const { ok, failed } = await runConcurrencyPool(
            targets,
            async (it) => {
              const { error } = await sb.rpc('review_revision', {
                p_revision: it.revision_id,
                p_approve: false,
                p_note: note,
              });
              if (error) throw error;
            },
            { concurrency: 4 }
          );

          if (ok > 0) {
            triggerMailOutbox();
            triggerPushOutbox();
          }

          if (failed === 0) {
            showToast(`Đã từ chối ${ok}/${targets.length} bài.`);
          } else if (ok > 0) {
            showToast(`Đã từ chối ${ok}/${targets.length} bài (${failed} lỗi).`, 4200);
          } else {
            showToast(`Không từ chối được bài nào (${failed} lỗi).`, 4200);
          }

          clearSelection();
          if (ok > 0) onReload?.();
          return true;
        } finally {
          bulkBusy = false;
          rejectBtn.textContent = prevLabel;
          syncUI();
        }
      },
    });
  }

  function handleBulkReassign() {
    const targets = getSelectedItems();
    if (bulkBusy || !targets.length || !canReassign) return;

    openBulkReassignDialog(targets, {
      onDone: () => {
        clearSelection();
        onReload?.();
      },
    });
  }

  function resetRowBindings(allRows) {
    checkboxById.clear();
    const validIds = new Set((allRows || []).map((r) => r?.revision_id).filter(Boolean));
    for (const rid of Array.from(selectedIds)) {
      if (!validIds.has(rid)) selectedIds.delete(rid);
    }
  }

  function createRowCheckbox(item) {
    const rid = item?.revision_id;
    const cb = h('input', {
      type: 'checkbox',
      className: 'kv-bulk-check',
      checked: Boolean(rid && selectedIds.has(rid)),
      'aria-label': `Chọn bài ${item?.title || 'chờ duyệt'}`,
      onClick: (e) => e.stopPropagation(),
      onChange: (e) => {
        e.stopPropagation();
        if (!rid) return;
        if (cb.checked) selectedIds.add(rid);
        else selectedIds.delete(rid);
        syncUI();
      },
    });
    if (rid) checkboxById.set(rid, cb);
    return cb;
  }

  return {
    selectAllBar,
    bulkBar,
    resetRowBindings,
    createRowCheckbox,
    syncUI,
    clearSelection,
  };
}
