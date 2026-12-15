// src/features/settings/settings-panels.js — Đồng bộ các mục con trong Cài đặt: Bảo mật, Thông báo, Góp ý.
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import {
  getDevicePushState,
  enableDevicePush,
  disableDevicePush,
  sendDeviceTestPush,
} from '../../app/push-client.js';
import {
  promptPasswordConfirmation,
  checkHasPassword,
  promptSetPasswordDialog,
} from '../editor/confirm-action.js';
import { openEditProfileDialog } from '../profile/profile-edit.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const FB_STATUS_LABELS = {
  open: { label: 'Đang chờ', cls: 'is-warn' },
  resolved: { label: 'Đã xử lý', cls: 'is-ok' },
  dismissed: { label: 'Không xử lý', cls: '' },
};

const FB_KIND_LABELS = {
  bug: 'Báo lỗi',
  idea: 'Góp ý',
  other: 'Khác',
};

const DEFAULT_NOTIF_PREFS = {
  web: { review_result: true, class_posts: true, join_requests: true },
  email: { review_result: true, class_posts: true, join_requests: true },
  push: { review_result: true, class_posts: true, join_requests: true },
};

const NOTIF_ITEMS = [
  { channel: 'web', key: 'review_result' },
  { channel: 'web', key: 'class_posts' },
  { channel: 'web', key: 'join_requests' },
  { channel: 'email', key: 'review_result' },
];

let cachedPrefsUserId = null;
let cachedPrefs = structuredClone(DEFAULT_NOTIF_PREFS);
let remoteSyncedUserId = null;
let remoteSyncInFlightUid = null;

function notifStorageKey(uid) {
  return `kv_notif_prefs_${uid || 'guest'}`;
}

function loadLocalNotifPrefs(uid) {
  const next = structuredClone(DEFAULT_NOTIF_PREFS);
  try {
    const saved = localStorage.getItem(notifStorageKey(uid));
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed?.web) next.web = { ...next.web, ...parsed.web };
      if (parsed?.email) next.email = { ...next.email, ...parsed.email };
      if (parsed?.push) next.push = { ...next.push, ...parsed.push };
    }
  } catch {
    // Bỏ qua lỗi đọc bộ nhớ cục bộ
  }
  cachedPrefsUserId = uid || 'guest';
  cachedPrefs = next;
  return next;
}

function getNotifPrefs(uid) {
  const key = uid || 'guest';
  if (cachedPrefsUserId !== key) {
    return loadLocalNotifPrefs(uid);
  }
  return cachedPrefs;
}

function applyPrefsToOverlay(overlay, prefs) {
  if (!overlay) return;
  let onCount = 0;
  for (const item of NOTIF_ITEMS) {
    const val =
      item.channel === 'email' && item.key === 'review_result'
        ? prefs.email?.review_result !== false || prefs.email?.class_posts !== false
        : prefs[item.channel]?.[item.key] !== false;
    if (val) onCount += 1;
    const sw = overlay.querySelector(
      `.kv-switch[data-notif-channel="${item.channel}"][data-notif-key="${item.key}"]`
    );
    if (sw) sw.setAttribute('aria-checked', String(val));
  }
  const summaryEl = overlay.querySelector('#kvNotifGroupSummary');
  if (summaryEl) {
    summaryEl.textContent =
      onCount === 0
        ? 'Đã tắt tất cả thông báo'
        : onCount === NOTIF_ITEMS.length
          ? 'Đang bật tất cả thông báo'
          : `Đang bật ${onCount}/${NOTIF_ITEMS.length} mục thông báo`;
  }
}

async function syncDevicePushUI(overlay) {
  if (!overlay) return;
  const sw = overlay.querySelector('[data-push-device-switch]');
  const descEl = overlay.querySelector('[data-push-device-desc]');
  const testBtn = overlay.querySelector('[data-push-test-btn]');
  if (!sw) return;

  const st = await getDevicePushState();
  if (!overlay.isConnected) return;

  if (!st.supported) {
    sw.disabled = true;
    sw.setAttribute('aria-checked', 'false');
    if (descEl) descEl.textContent = 'Trình duyệt này chưa hỗ trợ nhận thông báo trên thiết bị.';
    if (testBtn) testBtn.hidden = true;
    return;
  }

  if (!st.configured) {
    sw.disabled = true;
    sw.setAttribute('aria-checked', 'false');
    if (descEl) descEl.textContent = 'Tính năng thông báo trên thiết bị hiện chưa mở.';
    if (testBtn) testBtn.hidden = true;
    return;
  }

  sw.disabled = false;
  sw.setAttribute('aria-checked', String(st.subscribed));
  if (testBtn) testBtn.hidden = !st.subscribed;

  if (descEl) {
    if (st.subscribed) {
      descEl.textContent = 'Đang bật. Thông báo bài tập và kết quả duyệt sẽ hiện ngay trên máy này.';
    } else if (st.permission === 'denied') {
      descEl.textContent = 'Trình duyệt đang chặn thông báo. Bật lại quyền ở thanh địa chỉ.';
    } else {
      descEl.textContent = 'Nhận tin bài tập và kết quả duyệt ngay khi không mở trang.';
    }
  }
}

async function toggleDevicePush(nextVal, overlay) {
  const sb = window.KV_SB;
  const me = getMe();
  const sw = overlay?.querySelector?.('[data-push-device-switch]') || null;
  if (!sb || !me?.id) {
    showToast('Bạn cần đăng nhập để bật thông báo.');
    if (sw) sw.setAttribute('aria-checked', 'false');
    return;
  }

  if (sw) sw.disabled = true;
  try {
    if (nextVal) {
      const res = await enableDevicePush(sb);
      if (!res.ok) {
        if (res.error === 'permission_denied') {
          showToast('Trình duyệt đang chặn thông báo. Hãy bật lại quyền ở thanh địa chỉ.', 4200);
        } else if (res.error === 'permission_dismissed') {
          showToast('Bạn chưa cấp quyền hiển thị thông báo trên thiết bị này.');
        } else if (res.error === 'vapid_not_configured') {
          showToast('Tính năng thông báo trên thiết bị hiện chưa sẵn sàng.');
        } else if (res.error === 'unsupported') {
          showToast('Trình duyệt hoặc thiết bị này chưa hỗ trợ nhận thông báo.');
        } else {
          showToast('Chưa thể bật thông báo lúc này.');
        }
      } else {
        showToast('Đã bật thông báo trên thiết bị này.');
      }
    } else {
      await disableDevicePush(sb);
      showToast('Đã tắt thông báo trên thiết bị này.');
    }
  } catch {
    showToast('Chưa thể cập nhật thông báo lúc này.');
  } finally {
    await syncDevicePushUI(overlay);
  }
}

async function sendTestPushNotice(btnEl) {
  if (btnEl) btnEl.disabled = true;
  try {
    const res = await sendDeviceTestPush();
    if (res.ok) {
      showToast('Đã gửi thông báo thử tới thiết bị này.');
    } else if (res.error === 'no_subscription') {
      showToast('Hãy bật thông báo trên thiết bị trước khi gửi thử.');
    } else {
      showToast('Không gửi được thông báo thử lúc này.');
    }
  } finally {
    if (btnEl) btnEl.disabled = false;
  }
}

function syncInlineSettings(overlay) {
  const me = getMe();
  const uid = me?.id || null;
  const prefs = getNotifPrefs(uid);
  applyPrefsToOverlay(overlay, prefs);
  syncDevicePushUI(overlay);

  const sb = window.KV_SB;
  if (!sb || !uid || remoteSyncedUserId === uid || remoteSyncInFlightUid === uid) return;
  remoteSyncInFlightUid = uid;
  sb.rpc('my_notification_prefs')
    .then(({ data, error }) => {
      if (error || !data || typeof data !== 'object') return;
      remoteSyncedUserId = uid;
      if (data.web) cachedPrefs.web = { ...cachedPrefs.web, ...data.web };
      if (data.email) cachedPrefs.email = { ...cachedPrefs.email, ...data.email };
      if (data.push) cachedPrefs.push = { ...cachedPrefs.push, ...data.push };
      try {
        localStorage.setItem(notifStorageKey(uid), JSON.stringify(cachedPrefs));
      } catch {
        // Bỏ qua
      }
      applyPrefsToOverlay(overlay, cachedPrefs);
    })
    .catch(() => {})
    .finally(() => {
      if (remoteSyncInFlightUid === uid) remoteSyncInFlightUid = null;
    });
}

async function toggleNotifPref(channel, key, nextVal, overlay) {
  const me = getMe();
  const uid = me?.id || null;
  const prefs = getNotifPrefs(uid);
  const boolVal = Boolean(nextVal);
  if (!prefs[channel]) prefs[channel] = {};
  const patchPayload =
    channel === 'email'
      ? { review_result: boolVal, class_posts: boolVal, join_requests: boolVal }
      : { [key]: boolVal };
  Object.assign(prefs[channel], patchPayload);
  applyPrefsToOverlay(overlay, prefs);

  try {
    localStorage.setItem(notifStorageKey(uid), JSON.stringify(prefs));
  } catch {
    // Bỏ qua
  }

  const sb = window.KV_SB;
  if (sb && uid) {
    const { data, error } = await sb.rpc('update_notification_prefs', {
      p_prefs: { [channel]: patchPayload },
    });
    if (!error) {
      if (data && typeof data === 'object') {
        if (data.web) cachedPrefs.web = { ...cachedPrefs.web, ...data.web };
        if (data.email) cachedPrefs.email = { ...cachedPrefs.email, ...data.email };
        if (data.push) cachedPrefs.push = { ...cachedPrefs.push, ...data.push };
        applyPrefsToOverlay(overlay, cachedPrefs);
      }
      showToast('Đã lưu cài đặt thông báo.');
      return;
    }
  }
  showToast('Đã lưu trên thiết bị này.');
}

function currentPageDescriptor() {
  const mode = window.KnowVersePortal?.currentMode || 'portal';
  const hash = window.location.hash || '';
  return `${mode}${hash ? ` ${hash}` : ''}`.slice(0, 200);
}

function returnToSettings(expandGroup) {
  if (window.KV_SHELL?.getActivePageId?.() === 'profile') return;
  window.KnowVersePortal?.openSettingsModal?.({ expandGroup });
}

function openFeedbackDialog(initialFocus = 'compose') {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id) {
    showToast('Bạn cần đăng nhập để gửi góp ý.');
    return;
  }

  let selectedKind = 'bug';

  openOverlay({
    id: 'kvFeedbackOverlay',
    title: 'Góp ý & Báo lỗi',
    subtitle: 'Nội dung sẽ được gửi thẳng tới quản trị viên KnowVerse',
    size: 'detail',
    onClose: () => returnToSettings('feedback'),
    renderBody(body, modal) {
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      body.appendChild(scrollWrap);

      let lenisCtrl = null;
      modal.onCleanup(() => lenisCtrl?.destroy?.());

      const kindTabs = createSlidingTabs({
        items: [
          { key: 'bug', label: 'Báo lỗi' },
          { key: 'idea', label: 'Góp ý tính năng' },
          { key: 'other', label: 'Khác' },
        ],
        activeKey: selectedKind,
        ariaLabel: 'Loại phản hồi',
        onChange: (key) => {
          selectedKind = key;
        },
      });
      modal.onCleanup(() => kindTabs.destroy());

      const msgArea = h('textarea', {
        className: 'kv-app-textarea',
        rows: 4,
        maxLength: 2000,
        placeholder: 'Ghi rõ chỗ bị lỗi hoặc điều bạn muốn đề xuất...',
      });
      const counter = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '0/2000');
      msgArea.addEventListener('input', () => {
        counter.textContent = `${msgArea.value.length}/2000`;
      });

      const sendBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Gửi phản hồi');
      const historyHeading = h('h3', { className: 'kv-app-card-title', style: { marginTop: '8px' } }, 'Góp ý đã gửi');
      const myListHost = h('div', { className: 'kv-app-stack' });

      const form = h(
        'form',
        {
          className: 'kv-app-card kv-app-stack',
          onSubmit: async (e) => {
            e.preventDefault();
            const message = msgArea.value.trim();
            if (!message) {
              showToast('Hãy nhập nội dung góp ý.');
              msgArea.focus();
              return;
            }
            sendBtn.disabled = true;
            try {
              const { error } = await sb.rpc('submit_feedback', {
                p_kind: selectedKind,
                p_message: message,
                p_page: currentPageDescriptor(),
              });
              if (error) throw error;
              msgArea.value = '';
              counter.textContent = '0/2000';
              showToast('Đã gửi phản hồi.');
              loadMyFeedback();
            } catch (err) {
              showToast(translateError(err));
            } finally {
              sendBtn.disabled = false;
            }
          },
        },
        h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Loại phản hồi'), kindTabs.element),
        h(
          'label',
          { className: 'kv-app-field' },
          h('div', { className: 'kv-q-head' }, h('span', { className: 'kv-app-label' }, 'Nội dung'), counter),
          msgArea
        ),
        h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa hỗ trợ đính kèm ảnh. Nếu báo lỗi, hãy mô tả rõ thao tác thực hiện.'),
        h('div', { className: 'kv-app-actions-end' }, sendBtn)
      );

      host.append(form, historyHeading, myListHost);

      async function loadMyFeedback() {
        clearEl(myListHost);
        myListHost.appendChild(renderStateBox('loading', 'Đang tải danh sách góp ý...'));
        const { data, error } = await sb
          .from('feedback')
          .select('id, kind, message, page, status, admin_note, created_at')
          .eq('user_id', me.id)
          .order('created_at', { ascending: false })
          .range(0, 29);

        if (error) {
          clearEl(myListHost);
          myListHost.appendChild(renderStateBox('error', translateError(error)));
          return;
        }
        const rows = data || [];
        await swapLoadingToContent(myListHost, () => {
          if (!rows.length) {
            myListHost.appendChild(renderStateBox('empty', 'Bạn chưa gửi góp ý nào.', { inline: true }));
            return;
          }

          rows.forEach((f) => {
            const st = FB_STATUS_LABELS[f.status] || { label: f.status, cls: '' };
            myListHost.appendChild(
              h(
                'div',
                { className: 'kv-app-card kv-app-stack' },
                h(
                  'div',
                  { className: 'kv-q-head' },
                  h('span', { className: 'kv-chip' }, `${FB_KIND_LABELS[f.kind] || f.kind} · ${formatDateTime(f.created_at)}`),
                  h('span', { className: `kv-review-pill ${st.cls}` }, st.label)
                ),
                h('p', { className: 'kv-app-desc' }, f.message),
                f.admin_note ? h('div', { className: 'kv-banner-ok' }, `Phản hồi từ quản trị viên: ${f.admin_note}`) : null
              )
            );
          });
        });
      }

      loadMyFeedback().then(() => {
        if (initialFocus === 'history' && historyHeading.isConnected) {
          historyHeading.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      if (initialFocus === 'compose') {
        requestAnimationFrame(() => msgArea.focus());
      }
      lenisCtrl = attachScopedLenis(scrollWrap, host);
    },
  });
}

async function openChangePasswordDialog() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) {
    showToast('Bạn cần đăng nhập để đổi mật khẩu.');
    return;
  }

  // Tài khoản Google chưa từng đặt mật khẩu -> mở thẳng hộp thoại Đặt mật khẩu mới (06g)
  const hasPassword = await checkHasPassword(sb);
  if (!hasPassword) {
    await promptSetPasswordDialog({
      subtitle: 'Tài khoản đăng nhập bằng Google của bạn chưa có mật khẩu. Hãy đặt mật khẩu mới (tối thiểu 8 ký tự).',
      autoConfirmAfterSet: false,
      onCloseAfter: () => returnToSettings('security'),
    });
    return;
  }

  let resetCooldownUntil = 0;
  let cooldownTimer = 0;

  openOverlay({
    id: 'kvChangePasswordOverlay',
    title: 'Đổi mật khẩu',
    subtitle: '',
    size: 'narrow',
    onClose: () => {
      clearInterval(cooldownTimer);
      returnToSettings('security');
    },
    renderBody(body, modal) {
      const oldPw = h('input', {
        type: 'password',
        className: 'kv-app-input',
        autocomplete: 'current-password',
        placeholder: 'Nhập mật khẩu hiện tại',
      });
      const p1 = h('input', {
        type: 'password',
        className: 'kv-app-input',
        minLength: 8,
        autocomplete: 'new-password',
        placeholder: 'Mật khẩu mới (ít nhất 8 ký tự)',
      });
      const p2 = h('input', {
        type: 'password',
        className: 'kv-app-input',
        minLength: 8,
        autocomplete: 'new-password',
        placeholder: 'Nhập lại mật khẩu mới',
      });

      const forgotBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-link',
          style: { margin: '4px 0 0 auto', fontSize: '12.5px' },
          onClick: async () => {
            if (Date.now() < resetCooldownUntil) return;
            const { data: uData } = await sb.auth.getUser();
            const email = me.email || uData?.user?.email || '';
            if (!email) {
              showToast('Tài khoản này chưa có email để gửi liên kết đặt lại mật khẩu.');
              return;
            }
            forgotBtn.disabled = true;
            try {
              const { error } = await sb.auth.resetPasswordForEmail(email, {
                redirectTo: window.location.origin,
              });
              if (error) throw error;
              showToast(`Đã gửi liên kết đặt lại mật khẩu tới ${email}. Kiểm tra cả mục Spam.`);
              resetCooldownUntil = Date.now() + 60000;
              const tick = () => {
                const left = Math.ceil((resetCooldownUntil - Date.now()) / 1000);
                if (left <= 0) {
                  clearInterval(cooldownTimer);
                  forgotBtn.disabled = false;
                  forgotBtn.textContent = 'Quên mật khẩu? Gửi liên kết qua email';
                } else {
                  forgotBtn.disabled = true;
                  forgotBtn.textContent = `Gửi lại sau ${left}s`;
                }
              };
              tick();
              cooldownTimer = setInterval(tick, 500);
            } catch (err) {
              forgotBtn.disabled = false;
              showToast(translateError(err));
            }
          },
        },
        'Quên mật khẩu? Gửi liên kết qua email'
      );

      const errEl = h('p', { className: 'kv-app-err', hidden: true });
      const cancelBtn = h(
        'button',
        { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
        'Hủy'
      );
      const changeBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Cập nhật mật khẩu');

      const form = h(
        'form',
        {
          className: 'kv-app-stack',
          onSubmit: async (e) => {
            e.preventDefault();
            errEl.hidden = true;
            if (!oldPw.value) {
              errEl.textContent = 'Nhập mật khẩu hiện tại trước.';
              errEl.hidden = false;
              oldPw.focus();
              return;
            }
            if (p1.value.length < 8) {
              errEl.textContent = 'Mật khẩu mới cần có ít nhất 8 ký tự.';
              errEl.hidden = false;
              p1.focus();
              return;
            }
            if (p1.value !== p2.value) {
              errEl.textContent = 'Hai lần nhập mật khẩu mới chưa khớp.';
              errEl.hidden = false;
              p2.focus();
              return;
            }
            if (p1.value === oldPw.value) {
              errEl.textContent = 'Mật khẩu mới cần khác mật khẩu hiện tại.';
              errEl.hidden = false;
              p1.focus();
              return;
            }

            changeBtn.disabled = true;
            try {
              // 1. Xác thực mật khẩu hiện tại trước khi cho phép đổi
              const { data: uData } = await sb.auth.getUser();
              const email = me.email || uData?.user?.email || '';
              if (email) {
                const { error: verifyErr } = await sb.auth.signInWithPassword({
                  email,
                  password: oldPw.value,
                });
                if (verifyErr) {
                  const rawMsg = String(verifyErr.message || '').toLowerCase();
                  if (/invalid login|invalid credentials/i.test(rawMsg)) {
                    errEl.textContent = 'Mật khẩu hiện tại không đúng. Nếu quên, hãy bấm "Quên mật khẩu?" ở trên.';
                  } else {
                    errEl.textContent = translateError(verifyErr, 'Không xác thực được mật khẩu hiện tại.');
                  }
                  errEl.hidden = false;
                  oldPw.focus();
                  return;
                }
              }

              // 2. Cập nhật mật khẩu mới
              const { error } = await sb.auth.updateUser({ password: p1.value });
              if (error) throw error;
              oldPw.value = '';
              p1.value = '';
              p2.value = '';
              showToast('Đã đổi mật khẩu thành công.');
              modal.close();
            } catch (err) {
              errEl.textContent = translateError(err);
              errEl.hidden = false;
            } finally {
              changeBtn.disabled = false;
            }
          },
        },
        h(
          'div',
          { className: 'kv-app-field' },
          h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Mật khẩu hiện tại'), oldPw),
          forgotBtn
        ),
        h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Mật khẩu mới'), p1),
        h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Nhập lại mật khẩu mới'), p2),
        errEl,
        h('div', { className: 'kv-app-actions-end' }, cancelBtn, changeBtn)
      );

      body.appendChild(form);
      requestAnimationFrame(() => oldPw.focus());
    },
  });
}

function openDeleteAccountDialog() {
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
      const invokeDelete = async () => {
        const { data: sessData } = await sb.auth.getSession();
        const accessToken = sessData?.session?.access_token || '';
        if (accessToken) {
          try {
            const resp = await fetch('/api/delete-account', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${accessToken}`,
              },
              body: JSON.stringify({ confirm: true }),
            });
            if (resp.status !== 404) {
              const payload = await resp.json().catch(() => ({}));
              if (resp.ok && (payload?.ok || payload?.deleted)) return { ok: true, data: payload };
              return { ok: false, code: payload?.error || null, error: payload?.error || `HTTP ${resp.status}` };
            }
          } catch {
            // Fallback sang Supabase Edge Function nếu chạy local không có /api
          }
        }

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
      };

      let result = await invokeDelete();
      if (!result.ok && result.code === 'confirmation_required') {
        const confirmed = await promptPasswordConfirmation();
        if (!confirmed) return false;
        result = await invokeDelete();
      }

      if (!result.ok) {
        const msg = translateError(
          result.code || result.error,
          'Không thể xóa tài khoản lúc này. Thử lại sau.'
        );
        showToast(msg);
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

export function initSettingsFeature() {
  window.KV_SETTINGS = {
    syncInlineSettings,
    toggleNotifPref,
    toggleDevicePush,
    sendTestPush: sendTestPushNotice,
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
