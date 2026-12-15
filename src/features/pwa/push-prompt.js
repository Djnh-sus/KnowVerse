// src/features/pwa/push-prompt.js — Hộp gọn mời bật thông báo trên thiết bị sau cập nhật (snooze 7 ngày, giữ user-gesture cho iOS Safari PWA).
import { h, svgEl } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';
import { isPushSupported, getDevicePushState, enableDevicePush } from '../../app/push-client.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';

const PROMPT_VERSION = 1;
const SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
const SHOW_DELAY_MS = 900;
const NAV_ID = 'kv-push-prompt';

let activeCardEl = null;
let scheduleTimer = 0;
let checkedUidInSession = null;
let bodyClassObserver = null;

function snoozeKey(uid) {
  return `kv_push_prompt_v${PROMPT_VERSION}_${uid}`;
}

function isSnoozed(uid) {
  try {
    const raw = localStorage.getItem(snoozeKey(uid));
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    const ts = Number(parsed?.dismissedAt || 0);
    if (!ts) return false;
    return Date.now() - ts < SNOOZE_MS;
  } catch {
    return false;
  }
}

function saveSnooze(uid) {
  try {
    localStorage.setItem(snoozeKey(uid), JSON.stringify({ dismissedAt: Date.now(), version: PROMPT_VERSION }));
  } catch {
    // Bỏ qua khi storage bị chặn
  }
}

function isBlockingUiVisible() {
  if (document.body.classList.contains('locked')) return true;
  if (document.body.classList.contains('choosing-mode')) return true;
  if (document.body.classList.contains('kv-modal-open')) return true;
  if (document.body.classList.contains('kv-shell-open')) return true;
  const modeOverlay = document.getElementById('modeOverlay');
  if (modeOverlay && !modeOverlay.hidden) return true;
  const loginEl = document.getElementById('login');
  if (loginEl && !loginEl.hidden) return true;
  return false;
}

function iconBell() {
  return svgEl(
    '0 0 24 24',
    [
      { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9' },
      { d: 'M13.73 21a2 2 0 0 1-3.46 0' },
    ],
    { strokeWidth: 1.9 }
  );
}

export function dismissPushPrompt({ snoozeUid = null, immediate = false } = {}) {
  clearTimeout(scheduleTimer);
  if (bodyClassObserver) {
    bodyClassObserver.disconnect();
    bodyClassObserver = null;
  }
  if (snoozeUid) saveSnooze(snoozeUid);
  removeNavLayer(NAV_ID);
  const el = activeCardEl;
  activeCardEl = null;
  if (!el) return;

  const reduced =
    document.documentElement.dataset.motion === 'fast' ||
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (immediate || reduced || !window.gsap) {
    el.remove();
    return;
  }
  el.style.pointerEvents = 'none';
  window.gsap.killTweensOf(el);
  window.gsap.to(el, {
    opacity: 0,
    y: 12,
    scale: 0.96,
    duration: 0.18,
    ease: 'power2.out',
    onComplete: () => el.remove(),
  });
}

function showPushPromptCard(uid, sb) {
  if (activeCardEl && activeCardEl.isConnected) return;
  if (isBlockingUiVisible()) return;

  const laterBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => dismissPushPrompt({ snoozeUid: uid }),
    },
    'Để sau'
  );

  const enableBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        enableBtn.disabled = true;
        laterBtn.disabled = true;
        enableBtn.textContent = 'Đang bật...';
        // enableDevicePush gọi Notification.requestPermission() đồng bộ trước mọi await fetch
        let res = { ok: false, error: 'subscribe_failed' };
        try {
          res = await enableDevicePush(sb, { silent: false });
        } catch {
          res = { ok: false, error: 'subscribe_failed' };
        }
        if (res.ok) {
          showToast('Đã bật thông báo trên thiết bị này.');
          dismissPushPrompt();
          return;
        }
        if (res.error === 'permission_denied') {
          showToast('Trình duyệt đang chặn thông báo. Bật lại quyền ở thanh địa chỉ.', 4200);
          dismissPushPrompt({ snoozeUid: uid });
          return;
        }
        if (res.error === 'permission_dismissed') {
          dismissPushPrompt({ snoozeUid: uid });
          return;
        }
        showToast('Chưa thể bật thông báo lúc này.');
        dismissPushPrompt({ snoozeUid: uid });
      },
    },
    'Bật thông báo'
  );

  const card = h(
    'aside',
    {
      id: 'kvPushPrompt',
      className: 'kv-push-prompt',
      role: 'dialog',
      'aria-modal': 'false',
      'aria-labelledby': 'kvPushPromptTitle',
    },
    h('span', { className: 'kv-push-prompt-icon', 'aria-hidden': 'true' }, iconBell()),
    h(
      'div',
      { className: 'kv-push-prompt-copy' },
      h('h3', { id: 'kvPushPromptTitle', className: 'kv-push-prompt-title' }, 'Bật thông báo trên thiết bị'),
      h('p', { className: 'kv-push-prompt-desc' }, 'Nhận tin bài tập mới và kết quả duyệt bài ngay khi không mở trang.')
    ),
    h('div', { className: 'kv-push-prompt-actions' }, laterBtn, enableBtn)
  );

  activeCardEl = card;
  document.body.appendChild(card);

  pushNavLayer({
    id: NAV_ID,
    priority: NAV_PRIORITIES.POPOVER,
    trackHistory: false,
    isOpen: () => Boolean(activeCardEl && activeCardEl.isConnected && !isBlockingUiVisible()),
    onBack: () => dismissPushPrompt({ snoozeUid: uid }),
  });

  if (typeof MutationObserver === 'function') {
    bodyClassObserver = new MutationObserver(() => {
      if (isBlockingUiVisible()) {
        dismissPushPrompt({ immediate: true });
      }
    });
    bodyClassObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  const reduced =
    document.documentElement.dataset.motion === 'fast' ||
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (!reduced && window.gsap) {
    window.gsap.fromTo(
      card,
      { opacity: 0, y: 14, scale: 0.96 },
      { opacity: 1, y: 0, scale: 1, duration: 0.28, ease: 'power3.out', clearProps: 'transform,opacity' }
    );
  }
}

export function resetPushPromptSession() {
  checkedUidInSession = null;
  dismissPushPrompt({ immediate: true });
}

export function schedulePostUpdatePushPrompt(me, { delayMs = SHOW_DELAY_MS } = {}) {
  const uid = me?.id || null;
  if (!uid) {
    resetPushPromptSession();
    return;
  }
  if (!isPushSupported()) return;
  if (!window.KnowVersePortal?.state?.bootReady) return;
  if (checkedUidInSession === uid) return;

  clearTimeout(scheduleTimer);
  scheduleTimer = window.setTimeout(async () => {
    if (checkedUidInSession === uid) return;
    if (isBlockingUiVisible()) {
      // Thử lại một nhịp ngắn nếu người dùng đang đóng màn chọn giao diện
      scheduleTimer = window.setTimeout(() => schedulePostUpdatePushPrompt(me, { delayMs: 2200 }), 2500);
      return;
    }
    const sb = window.KV_SB;
    if (!sb) return;
    checkedUidInSession = uid;

    const st = await getDevicePushState();
    if (!st.supported || !st.configured) return;
    if (st.subscribed || st.permission === 'denied') return;

    if (st.permission === 'granted') {
      await enableDevicePush(sb, { silent: true }).catch(() => {});
      return;
    }

    if (isSnoozed(uid)) return;
    if (isBlockingUiVisible()) return;
    showPushPromptCard(uid, sb);
  }, delayMs);
}
