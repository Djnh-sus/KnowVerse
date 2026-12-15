// src/features/editor/confirm-action.js — Xác nhận mật khẩu qua Edge Function confirm-action & đặt mật khẩu cho tài khoản Google chưa có mật khẩu (06g).
import { translateError } from '../../app/errors.js';
import { h } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function isConfirmationRequired(err) {
  if (!err) return false;
  const msg = String(err.message || err.error || err.details || '');
  return msg.includes('confirmation_required');
}

async function parseInvokeError(err, data) {
  if (data && typeof data === 'object' && data.error) {
    return data;
  }
  if (err?.context && typeof err.context.json === 'function') {
    try {
      const parsed = await err.context.clone().json();
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      try {
        const text = await err.context.clone().text();
        if (text) {
          try {
            const parsed2 = JSON.parse(text);
            if (parsed2 && typeof parsed2 === 'object') return parsed2;
          } catch {
            if (text.includes('password_not_set')) return { error: 'password_not_set' };
            if (text.includes('wrong_password')) return { error: 'wrong_password' };
            if (text.includes('locked')) return { error: 'locked', retry_after_sec: 900 };
          }
        }
      } catch {
        // Bỏ qua nếu response không đọc được
      }
    }
  }
  const msg = String(err?.message || '');
  if (msg.includes('password_not_set')) return { error: 'password_not_set' };
  if (msg.includes('wrong_password')) return { error: 'wrong_password' };
  if (msg.includes('locked')) return { error: 'locked', retry_after_sec: 900 };
  if (msg.includes('auth_unavailable')) return { error: 'auth_unavailable' };
  if (msg.includes('no_email')) return { error: 'no_email' };
  return { error: msg || 'server_unavailable' };
}

/**
 * Kiểm tra tài khoản hiện tại đã có mật khẩu chưa (06g: my_has_password).
 * Nếu RPC chưa bật hoặc lỗi mạng tạm thời, trả true để không chặn oan.
 */
export async function checkHasPassword(sb = window.KV_SB) {
  if (!sb) return true;
  try {
    const { data, error } = await sb.rpc('my_has_password');
    if (error) return true;
    return data !== false;
  } catch {
    return true;
  }
}

/**
 * Hộp thoại đặt mật khẩu cho tài khoản Google chưa đặt mật khẩu (06g / confirm-action 409).
 * Khi autoConfirmAfterSet = true, tự gọi confirm-action ngay sau khi updateUser thành công để người dùng không phải nhập lại 2 lần.
 */
export function promptSetPasswordDialog({
  subtitle = 'Tài khoản Google của bạn chưa có mật khẩu. Đặt mật khẩu mới để xác thực các thao tác bảo mật.',
  autoConfirmAfterSet = true,
  onCloseAfter = null,
} = {}) {
  const sb = window.KV_SB;
  if (!sb) return Promise.resolve({ ok: false, confirmed: false });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    openOverlay({
      id: 'kvSetPasswordOverlay',
      title: 'Đặt mật khẩu tài khoản',
      subtitle,
      size: 'narrow',
      isDialog: true,
      onClose: () => {
        finish({ ok: false, confirmed: false });
        onCloseAfter?.();
      },
      renderBody(body, modal) {
        const p1 = h('input', {
          type: 'password',
          className: 'kv-app-input',
          minLength: 8,
          autocomplete: 'new-password',
          placeholder: 'Mật khẩu mới (tối thiểu 8 ký tự)',
        });
        const p2 = h('input', {
          type: 'password',
          className: 'kv-app-input',
          minLength: 8,
          autocomplete: 'new-password',
          placeholder: 'Nhập lại mật khẩu mới',
        });
        const errEl = h('p', { className: 'kv-app-err', hidden: true });
        const cancelBtn = h(
          'button',
          { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
          'Hủy'
        );
        const saveBtn = h(
          'button',
          { type: 'submit', className: 'kv-app-btn is-primary' },
          autoConfirmAfterSet ? 'Đặt mật khẩu & Tiếp tục' : 'Đặt mật khẩu'
        );

        const form = h(
          'form',
          {
            className: 'kv-app-stack',
            onSubmit: async (e) => {
              e.preventDefault();
              errEl.hidden = true;
              const pw = p1.value;
              if (pw.length < 8) {
                errEl.textContent = 'Mật khẩu cần tối thiểu 8 ký tự.';
                errEl.hidden = false;
                p1.focus();
                return;
              }
              if (pw !== p2.value) {
                errEl.textContent = 'Hai lần nhập mật khẩu chưa khớp.';
                errEl.hidden = false;
                p2.focus();
                return;
              }

              saveBtn.disabled = true;
              cancelBtn.disabled = true;
              modal.locked = true;
              try {
                const { error } = await sb.auth.updateUser({ password: pw });
                if (error) {
                  const raw = String(error.message || '');
                  if (error.code === 'weak_password' || /weak|at least/i.test(raw)) {
                    errEl.textContent = 'Mật khẩu quá yếu hoặc quá ngắn, hãy chọn mật khẩu mạnh hơn.';
                  } else {
                    errEl.textContent = translateError(error, 'Không đặt được mật khẩu lúc này.');
                  }
                  errEl.hidden = false;
                  p1.focus();
                  return;
                }

                let confirmed = false;
                if (autoConfirmAfterSet) {
                  try {
                    await sb.auth.refreshSession().catch(() => {});
                    for (let attempt = 0; attempt < 2; attempt += 1) {
                      if (attempt > 0) await new Promise((r) => setTimeout(r, 450));
                      const confRes = await sb.functions.invoke('confirm-action', { body: { password: pw } });
                      if (!confRes.error && confRes.data?.confirmed_until) {
                        confirmed = true;
                        break;
                      }
                    }
                  } catch {
                    // Sẽ mở hộp thoại xác nhận nếu xác thực tự động thất bại
                  }
                }

                p1.value = '';
                p2.value = '';
                showToast(
                  confirmed
                    ? 'Đã đặt mật khẩu và xác nhận thành công.'
                    : autoConfirmAfterSet
                      ? 'Đã đặt mật khẩu. Nhập lại mật khẩu để hoàn tất xác thực.'
                      : 'Đã đặt mật khẩu tài khoản thành công.'
                );
                finish({ ok: true, confirmed });
                modal.close();
              } catch (err) {
                p1.value = '';
                p2.value = '';
                errEl.textContent = translateError(err, 'Không thể đặt mật khẩu lúc này.');
                errEl.hidden = false;
              } finally {
                modal.locked = false;
                saveBtn.disabled = false;
                cancelBtn.disabled = false;
              }
            },
          },
          h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Mật khẩu mới'), p1),
          h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Nhập lại mật khẩu mới'), p2),
          errEl,
          h('div', { className: 'kv-app-actions-end' }, cancelBtn, saveBtn)
        );

        body.appendChild(form);
        requestAnimationFrame(() => p1.focus());
      },
    });
  });
}

function openPasswordVerifyOverlay(sb) {
  return new Promise((resolve) => {
    let settled = false;
    let handoffToSetPassword = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      resolve(Boolean(ok));
    };

    let countdownTimer = 0;

    openOverlay({
      id: 'kvConfirmPasswordOverlay',
      title: 'Xác nhận mật khẩu',
      subtitle: 'Nhập mật khẩu để tiếp tục (phiên xác thực có hiệu lực 5 phút).',
      size: 'narrow',
      isDialog: true,
      onClose: () => {
        if (countdownTimer) clearInterval(countdownTimer);
        if (!handoffToSetPassword) finish(false);
      },
      renderBody(body, modal) {
        const passInput = h('input', {
          type: 'password',
          className: 'kv-app-input',
          placeholder: 'Nhập mật khẩu tài khoản hiện tại...',
          autocomplete: 'current-password',
        });
        const errEl = h('p', { className: 'kv-app-err', hidden: true });
        const noteEl = h(
          'p',
          { className: 'kv-app-meta' },
          'Mật khẩu chỉ dùng để xác thực một lần và không được lưu lại.'
        );

        const cancelBtn = h(
          'button',
          { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
          'Hủy'
        );

        const submitBtn = h(
          'button',
          { type: 'submit', className: 'kv-app-btn is-primary' },
          'Xác nhận'
        );

        const startLockCountdown = (seconds) => {
          if (countdownTimer) clearInterval(countdownTimer);
          let left = Math.max(1, Math.ceil(Number(seconds) || 900));
          submitBtn.disabled = true;
          const tick = () => {
            const m = Math.floor(left / 60);
            const s = left % 60;
            errEl.textContent = `Bạn đã nhập sai quá 5 lần. Thử lại sau ${m} phút ${String(s).padStart(2, '0')} giây.`;
            errEl.hidden = false;
            if (left <= 0) {
              clearInterval(countdownTimer);
              countdownTimer = 0;
              submitBtn.disabled = false;
              errEl.hidden = true;
            }
            left -= 1;
          };
          tick();
          countdownTimer = setInterval(tick, 1000);
        };

        const form = h(
          'form',
          {
            className: 'kv-app-stack',
            onSubmit: async (e) => {
              e.preventDefault();
              const password = passInput.value;
              if (!password) {
                errEl.textContent = 'Hãy nhập mật khẩu.';
                errEl.hidden = false;
                passInput.focus();
                return;
              }
              errEl.hidden = true;
              submitBtn.disabled = true;
              cancelBtn.disabled = true;
              modal.locked = true;

              try {
                const { data, error } = await sb.functions.invoke('confirm-action', {
                  body: { password },
                });
                // Xóa ngay khỏi ô nhập để không lưu mật khẩu trong DOM
                passInput.value = '';

                if (!error && data && data.confirmed_until) {
                  showToast('Xác nhận mật khẩu thành công.');
                  finish(true);
                  modal.close();
                  return;
                }

                const parsed = await parseInvokeError(error, data);
                if (parsed?.error === 'password_not_set') {
                  handoffToSetPassword = true;
                  modal.locked = false;
                  modal.close(true);
                  const setRes = await promptSetPasswordDialog({ autoConfirmAfterSet: true });
                  if (!setRes?.ok) {
                    finish(false);
                    return;
                  }
                  if (setRes.confirmed) {
                    finish(true);
                    return;
                  }
                  const retryOk = await openPasswordVerifyOverlay(sb);
                  finish(retryOk);
                  return;
                }
                if (parsed?.error === 'wrong_password') {
                  const left = parsed.attempts_left;
                  errEl.textContent =
                    left != null
                      ? `Mật khẩu không đúng. Còn ${left} lần thử trước khi tạm khóa 15 phút.`
                      : 'Mật khẩu không đúng.';
                  errEl.hidden = false;
                  passInput.focus();
                } else if (parsed?.error === 'locked') {
                  startLockCountdown(parsed.retry_after_sec || 900);
                } else if (parsed?.error === 'auth_unavailable') {
                  errEl.textContent =
                    'Dịch vụ xác thực đang tạm bận (chưa bị trừ lượt thử). Hãy thử lại sau vài giây.';
                  errEl.hidden = false;
                } else if (parsed?.error === 'no_email') {
                  errEl.textContent =
                    'Tài khoản này chưa có email liên kết để xác nhận mật khẩu.';
                  errEl.hidden = false;
                } else if (parsed?.error === 'unauthorized') {
                  errEl.textContent = 'Phiên đăng nhập đã hết hạn, hãy đăng nhập lại.';
                  errEl.hidden = false;
                } else {
                  errEl.textContent =
                    'Không xác nhận được mật khẩu lúc này. Hãy thử lại sau.';
                  errEl.hidden = false;
                }
              } catch (err) {
                passInput.value = '';
                errEl.textContent = translateError(err, 'Không thể kết nối xác nhận mật khẩu.');
                errEl.hidden = false;
              } finally {
                modal.locked = false;
                cancelBtn.disabled = false;
                if (!countdownTimer) submitBtn.disabled = false;
              }
            },
          },
          h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Mật khẩu'), passInput, errEl),
          noteEl,
          h('div', { className: 'kv-app-actions-end' }, cancelBtn, submitBtn)
        );

        body.appendChild(form);
        requestAnimationFrame(() => passInput.focus());
      },
    });
  });
}

export async function promptPasswordConfirmation() {
  const sb = window.KV_SB;
  if (!sb) return false;

  const hasPassword = await checkHasPassword(sb);
  if (!hasPassword) {
    const setRes = await promptSetPasswordDialog({ autoConfirmAfterSet: true });
    if (!setRes?.ok) return false;
    if (setRes.confirmed) return true;
  }

  return openPasswordVerifyOverlay(sb);
}

export async function callWithPasswordConfirm(rpcExecutor) {
  const first = await rpcExecutor();
  if (!first?.error) return first;
  if (!isConfirmationRequired(first.error)) return first;

  const confirmed = await promptPasswordConfirmation();
  if (!confirmed) {
    return { data: null, error: { message: 'confirmation_cancelled' }, cancelled: true };
  }
  return rpcExecutor();
}
