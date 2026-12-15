// src/ui/toast.js — Thông báo toast thường và action toast có nút thao tác nhanh dùng chung cho cả 3D và Giao diện Nhẹ.

let activeActionToastEl = null;
let activeActionToastTimer = 0;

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

export function dismissActionToast() {
  clearTimeout(activeActionToastTimer);
  activeActionToastTimer = 0;
  if (!activeActionToastEl) return;
  const el = activeActionToastEl;
  activeActionToastEl = null;
  if (window.gsap) {
    window.gsap.killTweensOf(el);
    window.gsap.to(el, {
      opacity: 0,
      y: -10,
      duration: 0.16,
      ease: 'power2.out',
      onComplete: () => el.remove(),
    });
    return;
  }
  el.remove();
}

export function showActionToast(text, { actionLabel = 'Mở ngay', onAction = null, duration = 7000 } = {}) {
  if (!text) return;
  if (typeof onAction !== 'function') {
    showToast(text, duration);
    return;
  }

  dismissActionToast();

  const wrap = document.createElement('div');
  wrap.id = 'kvActionToast';
  wrap.className = 'kv-action-toast';
  wrap.setAttribute('role', 'status');
  wrap.setAttribute('aria-live', 'polite');

  const msgEl = document.createElement('span');
  msgEl.className = 'kv-action-toast-text';
  msgEl.textContent = String(text);

  const actionsEl = document.createElement('div');
  actionsEl.className = 'kv-action-toast-actions';

  const actBtn = document.createElement('button');
  actBtn.type = 'button';
  actBtn.className = 'kv-action-toast-btn';
  actBtn.textContent = String(actionLabel || 'Chuyển ngay');
  actBtn.addEventListener('click', () => {
    dismissActionToast();
    try {
      onAction();
    } catch (err) {
      console.error('[KV_TOAST] action error:', err);
    }
  });

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'kv-action-toast-close';
  closeBtn.setAttribute('aria-label', 'Đóng thông báo');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => dismissActionToast());

  actionsEl.append(actBtn, closeBtn);
  wrap.append(msgEl, actionsEl);
  document.body.appendChild(wrap);
  activeActionToastEl = wrap;

  const reduced =
    document.documentElement.dataset.motion === 'fast' ||
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (window.gsap && !reduced) {
    window.gsap.fromTo(
      wrap,
      { opacity: 0, y: -14, scale: 0.96 },
      { opacity: 1, y: 0, scale: 1, duration: 0.24, ease: 'power3.out', clearProps: 'transform,opacity' }
    );
  }

  activeActionToastTimer = window.setTimeout(() => dismissActionToast(), Math.max(2400, Number(duration) || 7000));
}
