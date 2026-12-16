// src/features/settings/delete-account-dialog.js — Hộp thoại Xóa vĩnh viễn tài khoản (xác nhận gõ XOA, gọi API xóa, yêu cầu nhập lại mật khẩu khi cần).
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { promptPasswordConfirmation } from '../editor/confirm-action.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

/**
 * Quay lại hộp Cài đặt (nhóm Bảo mật) sau khi đóng nếu đang mở từ modal cũ thay vì trang Cá nhân.
 */
function returnToSettings(expandGroup) {
  if (window.KV_SHELL?.getActivePageId?.() === 'profile') return;
  window.KnowVersePortal?.openSettingsModal?.({ expandGroup });
}

/**
 * Gọi API xóa tài khoản trên máy chủ web; trả về null nếu không có /api (chạy local) để rơi về Edge Function.
 * @param {string} accessToken
 * @returns {Promise<{ ok: boolean, code?: string|null, error?: any, data?: any }|null>}
 */
async function callDeleteAccountApi(accessToken) {
  try {
    const resp = await fetch('/api/delete-account', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ confirm: true }),
    });
    if (resp.status === 404) return null;
    const payload = await resp.json().catch(() => ({}));
    if (resp.ok && (payload?.ok || payload?.deleted)) return { ok: true, data: payload };
    return { ok: false, code: payload?.error || null, error: payload?.error || `HTTP ${resp.status}` };
  } catch {
    // Fallback sang Supabase Edge Function nếu chạy local không có /api
    return null;
  }
}

/**
 * Gọi Supabase Edge Function delete-account và đọc mã lỗi từ phản hồi nếu có.
 * @param {object} sb
 * @returns {Promise<{ ok: boolean, code?: string|null, error?: any, data?: any }>}
 */
async function callDeleteAccountFunction(sb) {
  const res = await sb.functions.invoke('delete-account', { body: { confirm: true } });
  if (!res.error && !res.data?.error && (res.data?.deleted || res.data?.ok)) return { ok: true, data: res.data };

  let code = res.data?.error || null;
  if (!code && res.error?.context && typeof res.error.context.json === 'function') {
    try {
      const body = await res.error.context.clone().json();
      if (body?.error) code = body.error;
    } catch {
      // Bỏ qua nếu không phải JSON
    }
  }
  return { ok: false, code, error: res.error };
}

/**
 * Thử xóa tài khoản: ưu tiên /api/delete-account, không có thì dùng Edge Function.
 * @param {object} sb
 * @returns {Promise<{ ok: boolean, code?: string|null, error?: any, data?: any }>}
 */
async function invokeDeleteAccount(sb) {
  const { data: sessData } = await sb.auth.getSession();
  const accessToken = sessData?.session?.access_token || '';
  if (accessToken) {
    const viaApi = await callDeleteAccountApi(accessToken);
    if (viaApi) return viaApi;
  }
  return callDeleteAccountFunction(sb);
}

/**
 * Mở hộp thoại xác nhận xóa vĩnh viễn tài khoản.
 */
export function openDeleteAccountDialog() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) {
    showToast('Bạn cần đăng nhập trước.');
    return;
  }

  if (me.isAdmin) {
    showToast('Tài khoản quản trị viên không thể tự xóa theo cách này.');
    return;
  }

  let deleted = false;
  openConfirmDialog({
    title: 'Xóa vĩnh viễn tài khoản?',
    message:
      'Các bài đã duyệt và hiển thị công khai sẽ được giữ lại dưới tên "Ẩn danh". Toàn bộ bài riêng tư, bài chia sẻ bằng mã, bản nháp, bài chờ duyệt và thông tin tài khoản sẽ bị xóa vĩnh viễn. Nhập XOA vào ô bên dưới để xác nhận.',
    confirmText: 'Xóa tài khoản',
    danger: true,
    inputLabel: 'Nhập XOA để tiếp tục',
    inputPlaceholder: 'XOA',
    inputRequired: true,
    onConfirm: async (val) => {
      if (String(val).trim().toUpperCase() !== 'XOA') {
        showToast('Hãy nhập đúng chữ XOA để xác nhận.');
        return false;
      }

      let result = await invokeDeleteAccount(sb);
      if (!result.ok && result.code === 'confirmation_required') {
        const confirmed = await promptPasswordConfirmation();
        if (!confirmed) return false;
        result = await invokeDeleteAccount(sb);
      }

      if (!result.ok) {
        showToast(translateError(result.code || result.error, 'Không thể xóa tài khoản lúc này. Thử lại sau.'));
        return false;
      }
      deleted = true;
      showToast('Tài khoản đã được xóa.');
      window.KnowVersePortal?.logout?.();
      return true;
    },
  }).then(() => {
    if (!deleted) returnToSettings('security');
  });
}
