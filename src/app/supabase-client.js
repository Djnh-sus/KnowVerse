// src/app/supabase-client.js — Khởi tạo duy nhất Supabase client (PKCE) và mirror ra window.KV_SB cho classic scripts.
import { createClient } from '@supabase/supabase-js';

export let sb = null;

const REST_TIMEOUT_MS = 30000;

// Mọi truy vấn DB/RPC (/rest/v1/) tự hủy sau 30s thay vì treo vô hạn khiến màn load kẹt; storage/functions/auth giữ nguyên.
function fetchWithRestTimeout(input, init = {}) {
  const url = typeof input === 'string' ? input : input?.url || '';
  if (!url.includes('/rest/v1/') || typeof AbortController !== 'function') {
    return fetch(input, init);
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('Request timeout')), REST_TIMEOUT_MS);
  const outer = init?.signal;
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener('abort', () => ctrl.abort(outer.reason), { once: true });
  }
  return fetch(input, { ...init, signal: ctrl.signal }).finally(() => clearTimeout(timer));
}

export function hasSupabaseConfig() {
  return Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY);
}

// Tạo client một lần; ném lỗi nếu thiếu cấu hình môi trường.
export function initSupabase() {
  if (sb) return sb;
  const url = import.meta.env.VITE_SUPABASE_URL;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) {
    throw new Error('Missing VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY');
  }
  sb = createClient(url, key, { auth: { flowType: 'pkce' }, global: { fetch: fetchWithRestTimeout } });
  window.KV_SB = sb;
  return sb;
}

export function getSupabase() {
  return sb || initSupabase();
}
