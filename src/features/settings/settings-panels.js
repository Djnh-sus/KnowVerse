// src/features/settings/settings-panels.js — Mặt tiền Cài đặt: kết nối hộp thoại Bảo mật/Góp ý và đồng bộ các công tắc Thông báo trên modal Cài đặt cũ qua window.KV_SETTINGS.
import { getMe } from '../../app/session.js';
import { openEditProfileDialog } from '../profile/profile-edit.js';
import { showToast } from '../../ui/toast.js';
import {
  NOTIF_ITEMS,
  getNotifPrefs,
  getCurrentNotifPrefs,
  isNotifItemOn,
  summarizeNotifPrefs,
  syncRemoteNotifPrefs,
  saveNotifPref,
  readDevicePushView,
  setDevicePush,
} from './notification-prefs-service.js';
import { openFeedbackDialog } from './feedback-dialog.js';
import { openChangePasswordDialog } from './change-password-dialog.js';
import { openDeleteAccountDialog } from './delete-account-dialog.js';

export {
  NOTIF_ITEMS,
  getNotifPrefs,
  getCurrentNotifPrefs,
  isNotifItemOn,
  summarizeNotifPrefs,
  syncRemoteNotifPrefs,
  saveNotifPref,
  readDevicePushView,
  setDevicePush,
  openFeedbackDialog,
  openChangePasswordDialog,
  openDeleteAccountDialog,
};

/**
 * Áp trạng thái các công tắc thông báo và dòng tóm tắt lên modal Cài đặt cũ (js/portal.js).
 * @param {HTMLElement|null} overlay
 * @param {object} prefs
 */
function applyPrefsToOverlay(overlay, prefs) {
  if (!overlay) return;
  for (const item of NOTIF_ITEMS) {
    const sw = overlay.querySelector(
      `.kv-switch[data-notif-channel="${item.channel}"][data-notif-key="${item.key}"]`
    );
    if (sw) sw.setAttribute('aria-checked', String(isNotifItemOn(prefs, item)));
  }
  const summaryEl = overlay.querySelector('#kvNotifGroupSummary');
  if (summaryEl) summaryEl.textContent = summarizeNotifPrefs(prefs);
}

/**
 * Cập nhật trạng thái công tắc thông báo thiết bị trên modal Cài đặt cũ.
 * @param {HTMLElement|null} overlay
 */
async function syncDevicePushUI(overlay) {
  if (!overlay) return;
  const sw = overlay.querySelector('[data-push-device-switch]');
  const descEl = overlay.querySelector('[data-push-device-desc]');
  if (!sw) return;

  const view = await readDevicePushView();
  if (!overlay.isConnected) return;

  sw.disabled = view.disabled;
  sw.setAttribute('aria-checked', String(view.checked));
  if (descEl) descEl.textContent = view.desc;
}

/**
 * Đồng bộ toàn bộ công tắc thông báo (cục bộ + từ máy chủ + thiết bị) vào overlay Cài đặt cũ.
 * @param {HTMLElement|null} overlay
 */
export function syncInlineSettings(overlay) {
  applyPrefsToOverlay(overlay, getCurrentNotifPrefs());
  syncDevicePushUI(overlay);
  syncRemoteNotifPrefs((prefs) => applyPrefsToOverlay(overlay, prefs));
}

/**
 * Lưu thay đổi một công tắc thông báo từ modal Cài đặt cũ.
 * @param {string} channel
 * @param {string} key
 * @param {boolean} nextVal
 * @param {HTMLElement|null} overlay
 */
export async function toggleNotifPref(channel, key, nextVal, overlay) {
  const savedWhere = await saveNotifPref(channel, key, nextVal, (prefs) => applyPrefsToOverlay(overlay, prefs));
  showToast(savedWhere === 'remote' ? 'Đã lưu cài đặt thông báo.' : 'Đã lưu trên thiết bị này.');
}

/**
 * Bật/tắt thông báo trên thiết bị từ modal Cài đặt cũ.
 * @param {boolean} nextVal
 * @param {HTMLElement|null} overlay
 */
export async function toggleDevicePush(nextVal, overlay) {
  const sw = overlay?.querySelector?.('[data-push-device-switch]') || null;
  if (!window.KV_SB || !getMe()?.id) {
    showToast('Bạn cần đăng nhập để bật thông báo.');
    if (sw) sw.setAttribute('aria-checked', 'false');
    return;
  }

  if (sw) sw.disabled = true;
  try {
    const res = await setDevicePush(nextVal);
    showToast(res.message, res.duration);
  } finally {
    await syncDevicePushUI(overlay);
  }
}

/**
 * Khởi tạo API Cài đặt toàn cục window.KV_SETTINGS (được nạp lười bởi bootstrap.js).
 */
export function initSettingsFeature() {
  window.KV_SETTINGS = {
    syncInlineSettings,
    toggleNotifPref,
    toggleDevicePush,
    runAction(action) {
      if (action === 'edit-profile') return openEditProfileDialog({ returnToSettings: true });
      if (action === 'change-password') return openChangePasswordDialog();
      if (action === 'delete-account') return openDeleteAccountDialog();
      if (action === 'open-inbox') return window.KV_PERSONAL?.openModal?.('notifications');
      if (action === 'feedback-compose') return openFeedbackDialog('compose');
      if (action === 'feedback-history') return openFeedbackDialog('history');
      if (action === 'feedback') return openFeedbackDialog('compose');
      if (action === 'security') return openChangePasswordDialog();
    },
    openSection(key) {
      if (key === 'feedback') return openFeedbackDialog('compose');
      if (key === 'security') return openChangePasswordDialog();
      if (key === 'notifications') return window.KnowVersePortal?.openSettingsModal?.({ expandGroup: 'notifications' });
    },
  };
}
