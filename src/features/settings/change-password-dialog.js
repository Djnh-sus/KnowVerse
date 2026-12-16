// src/features/settings/change-password-dialog.js — Hộp thoại Đổi mật khẩu (xác thực mật khẩu hiện tại, gửi liên kết đặt lại khi quên); tài khoản Google chưa có mật khẩu thì mở hộp Đặt mật khẩu.
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { checkHasPassword, promptSetPasswordDialog } from '../editor/confirm-action.js';
import { h } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const MIN_PASSWORD_LENGTH = 8;
const RESET_COOLDOWN_MS = 60000;
const FORGOT_LABEL = 'Quên mật khẩu? Gửi liên kết qua email';

/**
 * Quay lại hộp Cài đặt (nhóm Bảo mật) sau khi đóng nếu đang mở từ modal cũ thay vì trang Cá nhân.
 */
function returnToSettings(expandGroup) {
  if (window.KV_SHELL?.getActivePageId?.() === 'profile') return;
  window.KnowVersePortal?.openSettingsModal?.({ expandGroup });
}

/**
 * Kiểm tra bốn ô mật khẩu theo thứ tự ưu tiên; trả về lỗi đầu tiên kèm ô cần focus.
 * @param {{ oldVal: string, newVal: string, confirmVal: string }} values
 * @returns {{ message: string, field: 'old'|'new'|'confirm' }|null}
 */
function validatePasswordForm({ oldVal, newVal, confirmVal }) {
  if (!oldVal) return { message: 'Nhập mật khẩu hiện tại trước.', field: 'old' };
  if (newVal.length < MIN_PASSWORD_LENGTH) return { message: 'Mật khẩu mới cần có ít nhất 8 ký tự.', field: 'new' };
  if (newVal !== confirmVal) return { message: 'Hai lần nhập mật khẩu mới chưa khớp.', field: 'confirm' };
  if (newVal === oldVal) return { message: 'Mật khẩu mới cần khác mật khẩu hiện tại.', field: 'new' };
  return null;
}

/**
 * Lấy email của tài khoản (ưu tiên dữ liệu phiên, rồi hỏi Supabase Auth).
 * @param {object} sb
 * @param {object} me
 * @returns {Promise<string>}
 */
async function resolveAccountEmail(sb, me) {
  if (me.email) return me.email;
  const { data } = await sb.auth.getUser();
  return data?.user?.email || '';
}

/**
 * Xác thực mật khẩu hiện tại bằng cách đăng nhập lại; trả về thông báo lỗi nếu sai.
 * @param {object} sb
 * @param {string} email
 * @param {string} password
 * @returns {Promise<string|null>}
 */
async function verifyCurrentPassword(sb, email, password) {
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (!error) return null;
  const rawMsg = String(error.message || '').toLowerCase();
  if (/invalid login|invalid credentials/i.test(rawMsg)) {
    return 'Mật khẩu hiện tại không đúng. Nếu quên, hãy bấm "Quên mật khẩu?" ở trên.';
  }
  return translateError(error, 'Không xác thực được mật khẩu hiện tại.');
}

/**
 * Dựng nút "Quên mật khẩu" gửi email đặt lại, có thời gian chờ 60s giữa hai lần bấm.
 * @param {object} sb
 * @param {object} me
 * @param {{ cooldownTimer: number }} timerRef Giữ id interval để hộp thoại dọn khi đóng.
 * @returns {HTMLButtonElement}
 */
function buildForgotPasswordButton(sb, me, timerRef) {
  let resetCooldownUntil = 0;

  const tick = () => {
    const left = Math.ceil((resetCooldownUntil - Date.now()) / 1000);
    if (left <= 0) {
      clearInterval(timerRef.cooldownTimer);
      forgotBtn.disabled = false;
      forgotBtn.textContent = FORGOT_LABEL;
    } else {
      forgotBtn.disabled = true;
      forgotBtn.textContent = `Gửi lại sau ${left}s`;
    }
  };

  const forgotBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-link',
      style: { margin: '4px 0 0 auto', fontSize: '12.5px' },
      onClick: async () => {
        if (Date.now() < resetCooldownUntil) return;
        const email = await resolveAccountEmail(sb, me);
        if (!email) {
          showToast('Tài khoản này chưa có email để gửi liên kết đặt lại mật khẩu.');
          return;
        }
        forgotBtn.disabled = true;
        try {
          const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
          if (error) throw error;
          showToast(`Đã gửi liên kết đặt lại mật khẩu tới ${email}. Kiểm tra cả mục Spam.`);
          resetCooldownUntil = Date.now() + RESET_COOLDOWN_MS;
          tick();
          timerRef.cooldownTimer = setInterval(tick, 500);
        } catch (err) {
          forgotBtn.disabled = false;
          showToast(translateError(err));
        }
      },
    },
    FORGOT_LABEL
  );
  return forgotBtn;
}

/**
 * Dựng toàn bộ biểu mẫu đổi mật khẩu bên trong hộp thoại.
 * @param {object} sb
 * @param {object} me
 * @param {{ close: () => void }} modal
 * @param {{ cooldownTimer: number }} timerRef
 * @returns {{ form: HTMLFormElement, oldPw: HTMLInputElement }}
 */
function buildChangePasswordForm(sb, me, modal, timerRef) {
  const makeInput = (autocomplete, placeholder, minLength) =>
    h('input', {
      type: 'password',
      className: 'kv-app-input',
      autocomplete,
      placeholder,
      ...(minLength ? { minLength } : {}),
    });
  const oldPw = makeInput('current-password', 'Nhập mật khẩu hiện tại');
  const p1 = makeInput('new-password', 'Mật khẩu mới (ít nhất 8 ký tự)', MIN_PASSWORD_LENGTH);
  const p2 = makeInput('new-password', 'Nhập lại mật khẩu mới', MIN_PASSWORD_LENGTH);
  const fields = { old: oldPw, new: p1, confirm: p2 };

  const forgotBtn = buildForgotPasswordButton(sb, me, timerRef);
  const errEl = h('p', { className: 'kv-app-err', hidden: true });
  const showError = (message, field) => {
    errEl.textContent = message;
    errEl.hidden = false;
    fields[field]?.focus();
  };
  const cancelBtn = h(
    'button',
    { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
    'Hủy'
  );
  const changeBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Cập nhật mật khẩu');

  const submit = async () => {
    errEl.hidden = true;
    const invalid = validatePasswordForm({ oldVal: oldPw.value, newVal: p1.value, confirmVal: p2.value });
    if (invalid) {
      showError(invalid.message, invalid.field);
      return;
    }

    changeBtn.disabled = true;
    try {
      // 1. Xác thực mật khẩu hiện tại trước khi cho phép đổi
      const email = await resolveAccountEmail(sb, me);
      if (email) {
        const verifyMsg = await verifyCurrentPassword(sb, email, oldPw.value);
        if (verifyMsg) {
          showError(verifyMsg, 'old');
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
  };

  const form = h(
    'form',
    {
      className: 'kv-app-stack',
      onSubmit: (e) => {
        e.preventDefault();
        submit();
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
  return { form, oldPw };
}

/**
 * Mở hộp thoại Đổi mật khẩu (hoặc Đặt mật khẩu nếu tài khoản chưa có mật khẩu).
 */
export async function openChangePasswordDialog() {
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

  const timerRef = { cooldownTimer: 0 };

  openOverlay({
    id: 'kvChangePasswordOverlay',
    title: 'Đổi mật khẩu',
    subtitle: '',
    size: 'narrow',
    onClose: () => {
      clearInterval(timerRef.cooldownTimer);
      returnToSettings('security');
    },
    renderBody(body, modal) {
      const { form, oldPw } = buildChangePasswordForm(sb, me, modal, timerRef);
      body.appendChild(form);
      requestAnimationFrame(() => oldPw.focus());
    },
  });
}
