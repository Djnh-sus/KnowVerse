/* js/portal/offline-login.js
 * Dự phòng đăng nhập cục bộ khi mở trực tiếp qua file:/// (trình duyệt chặn ES module /src/main.js).
 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);

  function bindOfflineLogin(deps) {
    const { isFileProtocol, state, endBoot, toast, onAuthenticated } = deps;

    if (!isFileProtocol) {
      // Khi chạy trên HTTP/Vite: chặn submit thuần đề phòng người dùng bấm trước khi /src/main.js nạp xong
      $('#loginForm')?.addEventListener('submit', (e) => e.preventDefault());
      return;
    }

    endBoot(); // chạy cục bộ không có bước khôi phục phiên
    toast('Đang chạy chế độ ngoại tuyến (dữ liệu mẫu).', { duration: 3200 });

    const emailEl = $('#email');
    const passEl = $('#pass');
    const emailErr = $('[data-err="email"]');
    const passErr = $('[data-err="pass"]');
    const backAuthBtn = $('#kvBackAuth');
    const googleBtn = $('#google');
    const orRow = $('#loginForm .or');
    const emailEntryBtn = $('#kvEmailEntry');
    const submitBtn = $('#loginForm button[type="submit"]');

    const setLocalView = (showEmailForm) => {
      if (backAuthBtn) backAuthBtn.hidden = !showEmailForm;
      if (googleBtn) googleBtn.hidden = showEmailForm;
      if (orRow) orRow.hidden = showEmailForm;
      if (emailEntryBtn) emailEntryBtn.hidden = showEmailForm;
      if (emailEl?.closest('label')) emailEl.closest('label').hidden = !showEmailForm;
      if (passEl?.closest('label')) passEl.closest('label').hidden = !showEmailForm;
      if (submitBtn) submitBtn.hidden = !showEmailForm;
      if (emailErr) emailErr.textContent = '';
      if (passErr) passErr.textContent = '';
      emailEl?.classList.remove('is-invalid');
      passEl?.classList.remove('is-invalid');
    };

    emailEntryBtn?.addEventListener('click', () => {
      setLocalView(true);
      emailEl?.focus();
    });
    backAuthBtn?.addEventListener('click', () => setLocalView(false));
    emailEl?.addEventListener('input', () => {
      if (emailErr) emailErr.textContent = '';
      emailEl.classList.remove('is-invalid');
    });
    passEl?.addEventListener('input', () => {
      if (passErr) passErr.textContent = '';
      passEl.classList.remove('is-invalid');
    });

    $('#loginForm')?.addEventListener('submit', (e) => {
      e.preventDefault();
      if (state.isBooting) return;
      const email = (emailEl?.value || '').trim();
      const pw = passEl?.value || '';
      let bad = false;
      if (!email) {
        if (emailErr) emailErr.textContent = 'Chưa nhập email';
        emailEl?.classList.add('is-invalid');
        bad = true;
      }
      if (!pw) {
        if (passErr) passErr.textContent = 'Chưa nhập mật khẩu';
        passEl?.classList.add('is-invalid');
        bad = true;
      }
      if (bad) return;
      const name = (email.split('@')[0] || 'Bạn').trim() || 'Bạn';
      onAuthenticated({ name, email, provider: 'email' });
    });

    googleBtn?.addEventListener('click', () => {
      if (state.isBooting) return;
      onAuthenticated({ name: 'Bạn', email: '', provider: 'google' });
    });
  }

  window.KVPortalParts = window.KVPortalParts || {};
  window.KVPortalParts.offlineLogin = {
    bind: bindOfflineLogin,
  };
})();
