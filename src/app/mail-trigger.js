// src/app/mail-trigger.js — Kích hoạt gửi mail chờ từ mail_outbox chạy ngầm sau khi nộp hoặc duyệt bài.
let inFlight = false;

export async function triggerMailOutbox() {
  if (inFlight) return;
  const sb = window.KV_SB;
  if (!sb?.auth?.getSession) return;
  inFlight = true;
  try {
    const { data } = await sb.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return;
    await fetch('/api/send-mail', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }).catch(() => {});
  } catch {
    // Chạy nền, bỏ qua nếu chạy local không có /api
  } finally {
    inFlight = false;
  }
}
