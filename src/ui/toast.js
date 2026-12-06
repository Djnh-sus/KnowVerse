// src/ui/toast.js — Thông báo toast dùng chung cho cả 3D và Giao diện Nhẹ.

export function showToast(text, duration = 2800) {
  if (!text) return;
  if (window.KnowVersePortal && typeof window.KnowVersePortal.toast === 'function') {
    window.KnowVersePortal.toast(String(text), { duration });
    return;
  }
  if (window.LiteApp && typeof window.LiteApp.toast === 'function') {
    window.LiteApp.toast(String(text));
    return;
  }
  const el = document.querySelector('#toast');
  if (el) {
    el.textContent = String(text);
    el.hidden = false;
  }
}
