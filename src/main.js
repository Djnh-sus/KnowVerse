// src/main.js — Điểm vào ứng dụng: khởi chạy PWA, lõi ứng dụng, kết nối Supabase và luồng xác thực.
import { initPwaInstall } from './features/pwa/install-app.js';
import { bootstrapApp } from './app/bootstrap.js';
import { hasSupabaseConfig, initSupabase } from './app/supabase-client.js';
import { initAuthFlow } from './features/auth/auth-flow.js';

initPwaInstall();
bootstrapApp();

const form = document.querySelector('#loginForm');

if (form) {
  const portal = window.KnowVersePortal;
  const note = form.querySelector('.note');
  if (note) note.textContent = '';

  if (!hasSupabaseConfig()) {
    portal?.endBoot?.();
    const msg = 'Thiếu cấu hình kết nối máy chủ.';
    if (portal && typeof portal.toast === 'function') {
      portal.toast(msg, { duration: 5000 });
    } else if (note) {
      note.textContent = msg;
    }
    throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY');
  }

  const sb = initSupabase();
  initAuthFlow({ sb, form, portal });
}
