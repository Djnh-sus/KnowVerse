// src/features/auth/auth-form-ui.js — Giao diện form đăng nhập: chế độ (welcome/signin/signup/forgot/verify/reset/profile), kiểm tra hợp lệ, lỗi từng ô, đếm ngược.
import { translateAuthError } from '../../app/errors.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// [tiêu đề, nút chính, nút phụ bên dưới]
const TEXT = {
  welcome: ['Đăng nhập', '', 'Chưa có tài khoản? Tạo tài khoản'],
  signin: ['Đăng nhập', 'Đăng nhập', ''],
  signup: ['Tạo tài khoản', 'Tạo tài khoản', 'Đã có tài khoản? Đăng nhập'],
  profile: ['Chọn tên hiển thị', 'Vào học', 'Đăng xuất'],
  forgot: ['Quên mật khẩu', 'Gửi liên kết', 'Quay lại đăng nhập'],
  verify: ['Kiểm tra hộp thư', 'Gửi lại thư xác nhận', 'Quay lại đăng nhập'],
  reset: ['Đặt mật khẩu mới', 'Lưu mật khẩu', 'Hủy'],
};

function el(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstChild;
}

// Dựng các ô nhập bổ sung (tên, nhập lại MK, quên MK, nút chuyển chế độ) và gom toàn bộ DOM refs vào một object.
function buildRefs(form) {
  const $ = (s) => document.querySelector(s);
  const refs = {
    form,
    backAuthBtn: $('#kvBackAuth'),
    titleEl: $('#lTitle'),
    mutedEl: form.querySelector('.muted'),
    googleBtn: $('#google'),
    orRow: form.querySelector('.or'),
    emailEntryBtn: $('#kvEmailEntry'),
    emailEl: $('#email'),
    passEl: $('#pass'),
    submitBtn: form.querySelector('button[type="submit"]'),
    note: form.querySelector('.note'),
  };

  refs.nameLabel = el(`
    <label hidden>
      <span class="kv-field-head"><span>Tên hiển thị</span><span class="kv-field-err" data-err="name"></span></span>
      <input id="kvName" type="text" maxlength="30" autocomplete="nickname" placeholder="2-30 ký tự">
    </label>
  `);
  refs.pass2Label = el(`
    <label hidden>
      <span class="kv-field-head"><span>Nhập lại mật khẩu</span><span class="kv-field-err" data-err="pass2"></span></span>
      <input id="kvPass2" type="password" autocomplete="new-password" placeholder="Nhập lại mật khẩu">
    </label>
  `);
  refs.forgotBtn = el('<button type="button" class="kv-link" id="kvForgot" hidden>Quên mật khẩu?</button>');
  refs.toggleBtn = el('<button type="button" class="btn ghost" id="kvToggle" style="margin-top:10px" hidden></button>');

  refs.emailEl.closest('label').before(refs.nameLabel);
  refs.passEl.closest('label').after(refs.pass2Label);
  refs.pass2Label.after(refs.forgotBtn);
  refs.submitBtn.after(refs.toggleBtn);

  refs.nameEl = $('#kvName');
  refs.pass2El = $('#kvPass2');
  return refs;
}

export function createAuthFormUI(form, portal) {
  form.noValidate = true;
  const refs = buildRefs(form);
  if (refs.note) refs.note.textContent = '';

  const FIELDS = {
    name: { input: refs.nameEl, err: form.querySelector('[data-err="name"]') },
    email: { input: refs.emailEl, err: form.querySelector('[data-err="email"]') },
    pass: { input: refs.passEl, err: form.querySelector('[data-err="pass"]') },
    pass2: { input: refs.pass2El, err: form.querySelector('[data-err="pass2"]') },
  };

  // Trạng thái hiển thị của form (không chứa trạng thái phiên đăng nhập)
  const state = {
    mode: 'welcome',
    needPassword: false,
    verifyEmail: '',
    verifyJustSent: true,
  };

  let cooldownTimer = null;
  let cooldownUntil = 0;

  // Thông báo chung không gắn với từng ô input -> popup #toast như khi đổi giao diện
  function popup(text, duration = 3400) {
    if (!text) return;
    if (portal && typeof portal.toast === 'function') {
      portal.toast(text, { duration });
    } else if (refs.note) {
      refs.note.textContent = text;
    }
  }

  function setFieldError(key, msg) {
    const f = FIELDS[key];
    if (!f) return;
    if (f.err) f.err.textContent = msg || '';
    if (f.input) f.input.classList.toggle('is-invalid', Boolean(msg));
  }

  function clearFieldErrors() {
    Object.keys(FIELDS).forEach((k) => setFieldError(k, ''));
  }

  function focusFirstInvalid(keys) {
    for (const k of keys) {
      const f = FIELDS[k];
      if (f?.input && f.input.classList.contains('is-invalid')) {
        f.input.focus();
        return;
      }
    }
  }

  Object.entries(FIELDS).forEach(([key, f]) => {
    f.input?.addEventListener('input', () => {
      setFieldError(key, '');
      if (key === 'pass' && refs.pass2El.value && refs.passEl.value === refs.pass2El.value) {
        setFieldError('pass2', '');
      }
    });
  });

  const isCooling = () => Date.now() < cooldownUntil;

  function stopCooldown() {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
    cooldownUntil = 0;
  }

  // Đếm ngược 60s khi gửi thư xác nhận / đặt lại mật khẩu
  function startCooldown(seconds = 60) {
    stopCooldown();
    cooldownUntil = Date.now() + seconds * 1000;
    const tick = () => {
      const left = Math.ceil((cooldownUntil - Date.now()) / 1000);
      if (left <= 0) {
        stopCooldown();
        refs.submitBtn.disabled = false;
        refs.submitBtn.textContent = TEXT[state.mode][1];
        return;
      }
      refs.submitBtn.disabled = true;
      refs.submitBtn.textContent = `${TEXT[state.mode][1]} (${left}s)`;
    };
    tick();
    cooldownTimer = setInterval(tick, 500);
  }

  function syncVerifySubtitle() {
    const { mutedEl } = refs;
    if (!mutedEl) return;
    if (state.mode !== 'verify') {
      mutedEl.textContent = '';
      mutedEl.hidden = true;
      return;
    }
    mutedEl.hidden = false;
    mutedEl.textContent = state.verifyJustSent
      ? `Đã gửi thư xác nhận tới ${state.verifyEmail}. Bấm liên kết trong thư (kiểm tra cả mục Spam) để kích hoạt.`
      : `Tài khoản ${state.verifyEmail} chưa xác nhận email. Mở thư đã nhận hoặc bấm gửi lại bên dưới.`;
  }

  function setMode(nextMode, options = {}) {
    stopCooldown();
    clearFieldErrors();
    state.mode = nextMode;

    const [title, submitText, toggleText] = TEXT[nextMode];
    const isWelcome = nextMode === 'welcome';
    const askPw = nextMode === 'profile' && state.needPassword;
    const showEmail = nextMode === 'signin' || nextMode === 'signup' || nextMode === 'forgot';
    const showPass = nextMode === 'signin' || nextMode === 'signup' || nextMode === 'reset' || askPw;
    const newPw = nextMode === 'signup' || nextMode === 'reset' || askPw;
    const showName = nextMode === 'signup' || nextMode === 'profile';
    const showSocial = isWelcome || nextMode === 'signup';
    const showBack = nextMode === 'signin';

    if (isWelcome) {
      refs.passEl.value = '';
      refs.pass2El.value = '';
    } else if (!newPw) {
      refs.pass2El.value = '';
    }

    if (refs.titleEl) refs.titleEl.textContent = askPw ? 'Hoàn tất tài khoản' : title;
    syncVerifySubtitle();

    if (refs.backAuthBtn) refs.backAuthBtn.hidden = !showBack;
    if (refs.googleBtn) refs.googleBtn.hidden = !showSocial;
    if (refs.orRow) refs.orRow.hidden = !showSocial;
    if (refs.emailEntryBtn) refs.emailEntryBtn.hidden = !isWelcome;

    refs.emailEl.closest('label').hidden = !showEmail;
    refs.passEl.closest('label').hidden = !showPass;
    refs.nameLabel.hidden = !showName;
    refs.pass2Label.hidden = !newPw;
    refs.forgotBtn.hidden = nextMode !== 'signin';

    refs.submitBtn.hidden = isWelcome;
    refs.submitBtn.textContent = submitText;
    refs.submitBtn.disabled = false;

    refs.toggleBtn.hidden = !toggleText;
    refs.toggleBtn.textContent = toggleText;
    refs.toggleBtn.disabled = false;

    refs.passEl.autocomplete = newPw ? 'new-password' : 'current-password';
    refs.passEl.placeholder = newPw ? 'Tối thiểu 8 ký tự' : 'Nhập mật khẩu';

    if (options.animate && window.gsap && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      window.gsap.killTweensOf(form);
      window.gsap.fromTo(
        form,
        { opacity: 0.72, y: 6 },
        { opacity: 1, y: 0, duration: 0.18, ease: 'power2.out', clearProps: 'transform,opacity' }
      );
    }
  }

  function validateCurrentForm() {
    clearFieldErrors();
    const { mode, needPassword } = state;
    const email = refs.emailEl.value.trim();
    const pw = refs.passEl.value;
    const pw2 = refs.pass2El.value;
    const nm = refs.nameEl.value.trim();
    const order = [];

    if (mode === 'signup' || mode === 'profile') {
      order.push('name');
      if (!nm) setFieldError('name', 'Chưa nhập tên');
      else if (nm.length < 2 || nm.length > 30) setFieldError('name', '2-30 ký tự');
    }

    if (mode === 'signin' || mode === 'signup' || mode === 'forgot') {
      order.push('email');
      if (!email) setFieldError('email', 'Chưa nhập email');
      else if (!EMAIL_RE.test(email)) setFieldError('email', 'Email không hợp lệ');
    }

    if (mode === 'signin') {
      order.push('pass');
      if (!pw) setFieldError('pass', 'Chưa nhập mật khẩu');
    }

    if (mode === 'signup' || mode === 'reset' || (mode === 'profile' && needPassword)) {
      order.push('pass', 'pass2');
      if (!pw) setFieldError('pass', 'Chưa nhập mật khẩu');
      else if (pw.length < 8) setFieldError('pass', 'Tối thiểu 8 ký tự');

      if (!pw2) setFieldError('pass2', 'Chưa nhập lại');
      else if (pw && pw !== pw2) setFieldError('pass2', 'Mật khẩu chưa khớp');
    }

    const hasInvalid = order.some((k) => FIELDS[k]?.input?.classList.contains('is-invalid'));
    if (hasInvalid) {
      focusFirstInvalid(order);
      return false;
    }
    return true;
  }

  // Phân loại lỗi Supabase: gắn với 1 trường đang hiển thị -> hiện đỏ cạnh nhãn, ngược lại popup #toast
  function reportAuthError(err) {
    const { mode } = state;
    const msg = (typeof err === 'string' ? err : err?.message) || '';
    const code = (err && typeof err === 'object' && err.code) || '';

    if (mode === 'signin' && (code === 'invalid_credentials' || /invalid login/i.test(msg))) {
      setFieldError('pass', 'Sai email hoặc mật khẩu');
      focusFirstInvalid(['pass']);
      return;
    }
    if (
      (mode === 'signup' || mode === 'signin' || mode === 'forgot') &&
      (code === 'user_already_exists' || code === 'email_exists' || /already (been )?registered/i.test(msg))
    ) {
      setFieldError('email', 'Email đã có tài khoản');
      focusFirstInvalid(['email']);
      return;
    }
    if ((mode === 'signup' || mode === 'forgot') && code === 'email_address_not_authorized') {
      setFieldError('email', 'Không gửi được tới email này');
      focusFirstInvalid(['email']);
      return;
    }
    if ((mode === 'reset' || mode === 'profile') && (code === 'same_password' || /different from the old/i.test(msg))) {
      setFieldError('pass', 'Phải khác mật khẩu cũ');
      focusFirstInvalid(['pass']);
      return;
    }
    if (
      (mode === 'signup' || mode === 'reset' || mode === 'profile') &&
      (code === 'weak_password' || /at least|weak/i.test(msg))
    ) {
      setFieldError('pass', 'Mật khẩu quá yếu');
      focusFirstInvalid(['pass']);
      return;
    }
    popup(translateAuthError(err), 3600);
  }

  function clearPasswords() {
    refs.passEl.value = '';
    refs.pass2El.value = '';
  }

  setMode('welcome');

  return {
    refs,
    state,
    popup,
    setMode,
    setFieldError,
    clearFieldErrors,
    focusFirstInvalid,
    validateCurrentForm,
    reportAuthError,
    syncVerifySubtitle,
    startCooldown,
    isCooling,
    clearPasswords,
  };
}
