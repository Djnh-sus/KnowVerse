// src/app/mail-trigger.js — Kích hoạt gửi mail chờ từ mail_outbox sau khi nộp/duyệt bài hoặc từ trang Quản trị.
let inFlight = false;

export async function triggerMailOutbox({ force = false } = {}) {
  if (inFlight && !force) return { ok: false, skipped: true };
  const sb = window.KV_SB;
  if (!sb?.auth?.getSession) return { ok: false, error: 'no_session' };
  inFlight = true;
  try {
    const { data } = await sb.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return { ok: false, error: 'unauthorized' };

    const res = await fetch('/api/send-mail', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    let payload = null;
    try {
      payload = await res.json();
    } catch {
      payload = null;
    }

    if (!res.ok) {
      console.warn('[KV_MAIL] /api/send-mail thất bại:', res.status, payload?.error || res.statusText);
      return { ok: false, status: res.status, error: payload?.error || `http_${res.status}` };
    }
    return { ok: true, ...(payload || {}) };
  } catch (err) {
    console.warn('[KV_MAIL] Không gọi được /api/send-mail:', err?.message || err);
    return { ok: false, error: err?.message || 'network_error' };
  } finally {
    inFlight = false;
  }
}
