// src/features/admin/system-bank-manage/system-bank-delete-tab.js — Tab "Xóa bộ đề" trong màn quản lý bộ đề hệ thống.
import { translateError } from '../../../app/errors.js';
import { h, clearEl } from '../../../ui/dom.js';
import { openConfirmDialog } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';

/**
 * Dựng tab xóa bộ đề nguồn hệ thống kèm hộp thoại xác nhận rõ ràng.
 */
export function renderSystemBankDeleteTab({ sb, ws, bodyHost, setId, setTitle, onDeleted, goBack }) {
  ws.setTopBar({ title: 'Xóa bộ đề' });
  clearEl(bodyHost);

  const safeTitle = String(setTitle || 'Bộ đề hệ thống').trim();

  bodyHost.appendChild(
    h(
      'section',
      { className: 'kv-app-card kv-app-stack' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Xóa bộ đề khỏi ngân hàng hệ thống'),
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        `Ẩn bộ đề "${safeTitle}" khỏi Ngân hàng đề hệ thống. Lịch sử làm bài trước đó của học sinh vẫn được giữ nguyên.`
      ),
      h(
        'div',
        { className: 'kv-pill-row', style: { marginTop: '6px' } },
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-danger',
            onClick: () => {
              openConfirmDialog({
                title: `Xóa bộ đề "${safeTitle}"?`,
                message:
                  'Bộ đề sẽ bị ẩn khỏi Ngân hàng đề hệ thống. Lịch sử làm bài trước đó của học sinh vẫn được giữ nguyên.',
                confirmText: 'Xóa bộ đề',
                cancelText: 'Hủy',
                danger: true,
                onConfirm: async () => {
                  const { error } = await sb.rpc('admin_delete_system_bank_set', { p_set: setId });
                  if (error) {
                    showToast(translateError(error, 'Không xóa được bộ đề.'));
                    return false;
                  }
                  showToast(`Đã xóa bộ đề "${safeTitle}".`);
                  await onDeleted?.();
                  goBack?.();
                  return true;
                },
              });
            },
          },
          'Xóa bộ đề'
        )
      )
    )
  );
}
