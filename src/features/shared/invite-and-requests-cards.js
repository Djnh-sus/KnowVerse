// src/features/shared/invite-and-requests-cards.js — Thẻ mã mời & danh sách yêu cầu vào trường/lớp (hỗ trợ tích chọn duyệt/từ chối hàng loạt).
import { translateError } from '../../app/errors.js';
import { triggerPushOutbox } from '../../app/push-client.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, formatDateTime } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

/**
 * Chạy mảng công việc bất đồng bộ theo giới hạn đồng thời (pool).
 * @template T
 * @param {Array<T>} items
 * @param {(item: T, index: number) => Promise<any>} worker
 * @param {{ concurrency?: number }} [opts]
 */
export async function runConcurrencyPool(items, worker, { concurrency = 4 } = {}) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { ok: 0, failed: 0, results: [] };
  const limit = Math.max(1, Math.min(Number(concurrency) || 4, list.length));
  const results = new Array(list.length);
  let cursor = 0;
  let ok = 0;
  let failed = 0;

  async function next() {
    while (cursor < list.length) {
      const idx = cursor++;
      try {
        const value = await worker(list[idx], idx);
        results[idx] = { ok: true, value, item: list[idx] };
        ok += 1;
      } catch (error) {
        results[idx] = { ok: false, error, item: list[idx] };
        failed += 1;
      }
    }
  }

  await Promise.all(Array.from({ length: limit }, () => next()));
  return { ok, failed, results };
}

/**
 * Dựng thẻ quản lý mã mời tham gia trường hoặc lớp.
 */
export function buildInviteCodeCard({
  title = 'Mã mời tham gia',
  inviteCode = null,
  copyToast = 'Đã sao chép mã mời.',
  compact = false,
  onEnable,
  onDisable,
} = {}) {
  let busy = false;
  const enableBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        if (busy) return;
        busy = true;
        enableBtn.disabled = true;
        if (disableBtn) disableBtn.disabled = true;
        try {
          await onEnable?.();
        } finally {
          busy = false;
          enableBtn.disabled = false;
          if (disableBtn) disableBtn.disabled = false;
        }
      },
    },
    inviteCode ? 'Đổi mã' : 'Bật mã mời'
  );

  const disableBtn = inviteCode
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-danger is-sm',
          onClick: async () => {
            if (busy) return;
            busy = true;
            enableBtn.disabled = true;
            disableBtn.disabled = true;
            try {
              await onDisable?.();
            } finally {
              busy = false;
              enableBtn.disabled = false;
              disableBtn.disabled = false;
            }
          },
        },
        'Tắt mã'
      )
    : null;

  const copyBtn = inviteCode
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () =>
            navigator.clipboard?.writeText(inviteCode).then(() => showToast(copyToast)),
        },
        'Sao chép'
      )
    : null;

  const actions = h('div', { className: 'kv-pill-row' }, copyBtn, enableBtn, disableBtn);

  if (compact) {
    return h(
      'div',
      { className: 'kv-compact-row is-multi-action' },
      h(
        'div',
        { className: 'kv-pill-row' },
        h('strong', { style: { fontSize: '13px' } }, title),
        h('span', { className: 'kv-chip', style: { letterSpacing: '0.08em' } }, inviteCode || 'Đang tắt')
      ),
      actions
    );
  }

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, title),
    h(
      'div',
      { className: 'kv-inline-form', style: { justifyContent: 'space-between' } },
      h(
        'span',
        { className: 'kv-chip', style: { fontSize: '14px', letterSpacing: '0.1em' } },
        inviteCode || 'Đang tắt'
      ),
      actions
    )
  );
}

/**
 * Dựng danh sách yêu cầu xin vào trường/lớp kèm chọn nhiều và thanh thao tác hàng loạt `.kv-bulk-bar`.
 */
export function buildJoinRequestsCard({
  title,
  requests = [],
  avatarFallbackChar = 'T',
  approveToast = 'Đã duyệt yêu cầu.',
  rejectToast = 'Đã từ chối yêu cầu.',
  enableBulk = true,
  compact = false,
  concurrency = 4,
  onHandleOne,
  onReload,
  onOpenProfile = openPublicProfileCard,
} = {}) {
  const list = Array.isArray(requests) ? requests : [];
  if (!list.length) return null;

  const getReqId = (rq) => rq.id || rq.request_id;
  const getReqName = (rq) => rq.display_name || rq.profiles?.display_name || rq.user_id || 'Thành viên';
  const getReqAvatar = (rq) => rq.avatar_path || rq.profiles?.avatar_path || null;

  const selectedIds = new Set();
  const rowCheckboxes = new Map();
  let bulkBusy = false;

  const selectAllInput = enableBulk
    ? h('input', {
        type: 'checkbox',
        'aria-label': 'Chọn tất cả yêu cầu',
        onChange: () => {
          selectedIds.clear();
          if (selectAllInput.checked) {
            list.forEach((rq) => selectedIds.add(getReqId(rq)));
          }
          rowCheckboxes.forEach((cb, id) => {
            cb.checked = selectedIds.has(id);
          });
          syncBulkBar();
        },
      })
    : null;

  const selectAllLabel = selectAllInput
    ? h(
        'label',
        {
          className: 'kv-pill-row',
          style: { cursor: 'pointer', gap: '6px', fontSize: '12.5px', color: 'var(--muted)' },
        },
        selectAllInput,
        h('span', null, 'Chọn tất cả')
      )
    : null;

  const bulkCountEl = h('span', { className: 'kv-bulk-bar-count' }, '');
  const bulkApproveBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => runBulkDecision(true),
    },
    'Duyệt đã chọn'
  );
  const bulkRejectBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => runBulkDecision(false),
    },
    'Từ chối đã chọn'
  );
  const bulkClearBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        selectedIds.clear();
        rowCheckboxes.forEach((cb) => {
          cb.checked = false;
        });
        if (selectAllInput) {
          selectAllInput.checked = false;
          selectAllInput.indeterminate = false;
        }
        syncBulkBar();
      },
    },
    'Bỏ chọn'
  );

  const bulkBar = h(
    'div',
    { className: 'kv-bulk-bar', hidden: true },
    bulkCountEl,
    h('div', { className: 'kv-pill-row' }, bulkApproveBtn, bulkRejectBtn, bulkClearBtn)
  );

  function syncBulkBar() {
    if (!enableBulk) return;
    const count = selectedIds.size;
    bulkBar.hidden = count === 0;
    bulkCountEl.textContent = `Đã chọn ${count}/${list.length} yêu cầu`;
    if (selectAllInput) {
      selectAllInput.checked = count > 0 && count === list.length;
      selectAllInput.indeterminate = count > 0 && count < list.length;
    }
    bulkApproveBtn.disabled = bulkBusy || count === 0;
    bulkRejectBtn.disabled = bulkBusy || count === 0;
    bulkClearBtn.disabled = bulkBusy;
  }

  async function runBulkDecision(approve) {
    if (bulkBusy || selectedIds.size === 0) return;
    const targets = list.filter((rq) => selectedIds.has(getReqId(rq)));
    if (!targets.length) return;

    bulkBusy = true;
    const prevApproveText = bulkApproveBtn.textContent;
    const prevRejectText = bulkRejectBtn.textContent;
    if (approve) bulkApproveBtn.textContent = `Đang duyệt (${targets.length})...`;
    else bulkRejectBtn.textContent = `Đang từ chối (${targets.length})...`;
    syncBulkBar();

    try {
      const { ok, failed } = await runConcurrencyPool(
        targets,
        async (rq) => {
          const res = await onHandleOne(rq, approve);
          if (res?.error) throw res.error;
        },
        { concurrency }
      );

      if (ok > 0) triggerPushOutbox();
      const verb = approve ? 'duyệt' : 'từ chối';
      if (failed === 0) {
        showToast(`Đã ${verb} ${ok}/${targets.length} yêu cầu.`);
      } else if (ok > 0) {
        showToast(`Đã ${verb} ${ok}/${targets.length} yêu cầu (${failed} lỗi).`, 4200);
      } else {
        showToast(`Không ${verb} được yêu cầu nào (${failed} lỗi).`, 4200);
      }
      if (ok > 0) onReload?.();
    } finally {
      bulkBusy = false;
      bulkApproveBtn.textContent = prevApproveText;
      bulkRejectBtn.textContent = prevRejectText;
      syncBulkBar();
    }
  }

  const headEl = compact
    ? h(
        'div',
        { className: 'kv-q-head is-single-action' },
        h('strong', { style: { fontSize: '13px' } }, title || `Yêu cầu đang chờ (${list.length}):`),
        selectAllLabel
      )
    : h(
        'div',
        { className: 'kv-q-head is-single-action' },
        h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, title || `Yêu cầu đang chờ (${list.length})`),
        selectAllLabel
      );

  const rowNodes = list.map((rq) => {
    const rid = getReqId(rq);
    const rqName = getReqName(rq);
    const timeLabel = rq.created_at ? ` · ${formatDateTime(rq.created_at)}` : '';

    let rowCb = null;
    if (enableBulk) {
      rowCb = h('input', {
        type: 'checkbox',
        'aria-label': `Chọn yêu cầu của ${rqName}`,
        onChange: () => {
          if (rowCb.checked) selectedIds.add(rid);
          else selectedIds.delete(rid);
          syncBulkBar();
        },
      });
      rowCheckboxes.set(rid, rowCb);
    }

    const handleSingle = async (approve, btnEl) => {
      btnEl.disabled = true;
      try {
        const res = await onHandleOne(rq, approve);
        if (res?.error) {
          showToast(translateError(res.error));
          return;
        }
        triggerPushOutbox();
        showToast(approve ? approveToast : rejectToast);
        onReload?.();
      } catch (err) {
        showToast(translateError(err));
      } finally {
        btnEl.disabled = false;
      }
    };

    const approveBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        onClick: () => handleSingle(true, approveBtn),
      },
      'Duyệt'
    );
    const rejectBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-danger is-sm',
        onClick: () => handleSingle(false, rejectBtn),
      },
      'Từ chối'
    );

    return h(
      'div',
      { className: 'kv-compact-row is-multi-action' },
      h(
        'div',
        { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
        rowCb,
        createMiniAvatar({
          userId: rq.user_id,
          displayName: rqName,
          avatarPath: getReqAvatar(rq),
          fallbackChar: avatarFallbackChar,
          onOpenProfile,
        }),
        h('span', { className: 'kv-compact-title' }, compact ? rqName : `${rqName}${timeLabel}`)
      ),
      h('div', { className: 'kv-pill-row' }, approveBtn, rejectBtn)
    );
  });

  const wrapperCls = compact ? 'kv-app-stack' : 'kv-app-card kv-app-stack';
  return h('div', { className: wrapperCls }, headEl, enableBulk ? bulkBar : null, ...rowNodes);
}
