// src/ui/shell/bottom-dock.js — Thanh công cụ bóng nổi bo tròn 2 góc bên dưới, trượt mượt không giật và tự ẩn khi mở môn học / trang con.
import { h, clearEl, svgEl } from '../dom.js';
import { isShellMotionReduced } from './page-loader.js';

let dockNavEl = null;
let dockPillEl = null;
let thumbEl = null;
let itemButtons = new Map();
let activeKey = 'home';
let navigateHandler = null;
let unreadNotifCount = 0;
let pendingManageCount = 0;
let currentFlags = { showClasses: false, showManage: false };
const suppressReasons = new Set();
let bodyObserver = null;
let pillResizeObserver = null;
let resizeBound = false;
let isDockVisible = false;
let thumbInitialized = false;
let isMutatingBodyClass = false;
let measuredMetrics = null;
let lastMeasuredPillW = 0;
let thumbBaseWidth = 0;
let thumbState = { x: 0, w: 0 };

/**
 * Tạo icon Trang chủ nét mảnh rõ nghĩa.
 * @returns {SVGSVGElement}
 */
function iconDockHome() {
  return svgEl('0 0 24 24', [
    { d: 'M3 10.5L12 3l9 7.5' },
    { d: 'M5.5 9.5V20a1 1 0 0 0 1 1h4v-6h3v6h4a1 1 0 0 0 1-1V9.5' },
  ]);
}

/**
 * Tạo icon Bài tập lớp.
 * @returns {SVGSVGElement}
 */
function iconDockClasses() {
  return svgEl('0 0 24 24', [
    { tag: 'rect', x: 4, y: 4, width: 16, height: 17, rx: 2.5 },
    { d: 'M8 2.5v3M16 2.5v3M8 10h8M8 14h5' },
  ]);
}

/**
 * Tạo icon Quản lý.
 * @returns {SVGSVGElement}
 */
function iconDockManage() {
  return svgEl('0 0 24 24', [
    { d: 'M12 3l7.5 3.2V12c0 4.6-3.2 7.8-7.5 9-4.3-1.2-7.5-4.4-7.5-9V6.2L12 3z' },
    { d: 'M9.5 12.2l1.8 1.8 3.6-3.8' },
  ]);
}

/**
 * Tạo icon Thông báo.
 * @returns {SVGSVGElement}
 */
function iconDockNotifications() {
  return svgEl('0 0 24 24', [
    { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9' },
    { d: 'M13.73 21a2 2 0 0 1-3.46 0' },
  ]);
}

/**
 * Tạo icon Cá nhân.
 * @returns {SVGSVGElement}
 */
function iconDockProfile() {
  return svgEl('0 0 24 24', [
    { tag: 'circle', cx: 12, cy: 8, r: 4 },
    { d: 'M4.5 20.2c.6-3.6 3.5-5.7 7.5-5.7s6.9 2.1 7.5 5.7' },
  ]);
}

/**
 * Xây dựng danh sách nút trên thanh công cụ theo quyền và lớp đang tham gia.
 * @param {{ showClasses: boolean, showManage: boolean }} flags
 * @returns {Array<{ key: string, label: string, icon: Function }>}
 */
function buildDockItems(flags) {
  const items = [{ key: 'home', label: 'Trang chủ', icon: iconDockHome }];
  if (flags.showClasses) {
    items.push({ key: 'classes', label: 'Bài tập', icon: iconDockClasses });
  }
  if (flags.showManage) {
    items.push({ key: 'manage', label: 'Quản lý', icon: iconDockManage });
  }
  items.push({ key: 'notifications', label: 'Thông báo', icon: iconDockNotifications });
  items.push({ key: 'profile', label: 'Cá nhân', icon: iconDockProfile });
  return items;
}

/**
 * Kiểm tra người dùng có đang ở màn khóa đăng nhập hoặc chọn giao diện hay không.
 * @returns {boolean}
 */
function isHardLockedScreen() {
  if (suppressReasons.has('logged-out')) return true;
  if (document.body.classList.contains('locked')) return true;
  const modeOverlay = document.getElementById('modeOverlay');
  if (modeOverlay && !modeOverlay.hidden) return true;
  const loginEl = document.getElementById('login');
  if (loginEl && !loginEl.hidden) return true;
  return false;
}

/**
 * Kiểm tra trạng thái hiện tại có cho phép hiển thị thanh công cụ nổi hay không.
 * Tự ẩn khi mở môn học (body.in-subject), bảng chi tiết (body.detail-open), trang con hoặc /bai, /de.
 * @returns {boolean}
 */
function shouldShowDockNow() {
  if (isHardLockedScreen()) return false;
  if (suppressReasons.size > 0) return false;
  if (document.body.classList.contains('in-subject')) return false;
  if (document.body.classList.contains('detail-open')) return false;
  if (document.querySelector('#kvShellPage:not([hidden])[data-hide-dock="1"]')) return false;
  if (document.querySelector('.kv-app-overlay.is-page:not([hidden])')) return false;
  return true;
}

/**
 * Đồng bộ class kv-has-dock trên body một cách an toàn:
 * chỉ ghi DOM khi trạng thái thực sự thay đổi và khóa MutationObserver trong microtask hiện tại để tuyệt đối không tạo vòng lặp vô tận trên Chromium.
 * @param {boolean} enabled
 */
function setBodyDockClass(enabled) {
  const want = Boolean(enabled);
  if (document.body.classList.contains('kv-has-dock') === want) return;
  isMutatingBodyClass = true;
  try {
    if (want) {
      document.body.classList.add('kv-has-dock');
    } else {
      document.body.classList.remove('kv-has-dock');
    }
    bodyObserver?.takeRecords?.();
  } finally {
    isMutatingBodyClass = false;
  }
}

/**
 * Cập nhật trạng thái hiện/ẩn mượt của thanh công cụ mà không phá ngang animation trượt đang chạy.
 */
export function refreshDockVisibility() {
  if (!dockNavEl) return;

  if (isHardLockedScreen()) {
    isDockVisible = false;
    if (!dockNavEl.hidden) dockNavEl.hidden = true;
    dockNavEl.classList.add('is-dock-hidden');
    setBodyDockClass(false);
    return;
  }

  const wasVisible = isDockVisible;
  const visible = shouldShowDockNow();
  isDockVisible = visible;

  if (dockNavEl.hidden) dockNavEl.hidden = false;
  dockNavEl.classList.toggle('is-dock-hidden', !visible);
  dockNavEl.setAttribute('aria-hidden', visible ? 'false' : 'true');
  setBodyDockClass(visible);

  // Chỉ định vị lại tức thời khi chuyển từ ẩn sang hiện hoặc lần dựng đầu tiên (không hủy tween đang trượt)
  if (visible && (!wasVisible || !thumbInitialized)) {
    requestAnimationFrame(() => moveActiveThumb(false, true));
  }
}

/**
 * Khóa trạng thái sáng chữ & icon (.is-lit) lên đúng 1 nút duy nhất.
 * @param {string} targetKey
 */
function setLitDockItem(targetKey) {
  for (const [k, btn] of itemButtons.entries()) {
    const shouldLit = k === targetKey;
    if (btn.classList.contains('is-lit') !== shouldLit) {
      btn.classList.toggle('is-lit', shouldLit);
    }
  }
}

/**
 * Bật sáng chữ & icon cho nút có phạm vi chứa tâm ô trượt hiện tại trong lúc đang di chuyển.
 * @param {number} thumbX
 * @param {number} thumbW
 * @param {Array<{ key: string, el: HTMLElement, left: number, right: number }>} ranges
 */
function syncLitItemByThumbPosition(thumbX, thumbW, ranges) {
  const centerX = thumbX + thumbW * 0.5;
  for (const r of ranges) {
    const inRange = centerX >= r.left && centerX <= r.right;
    if (r.el.classList.contains('is-lit') !== inRange) {
      r.el.classList.toggle('is-lit', inRange);
    }
  }
}

/**
 * Đo trước tọa độ { x, w } của toàn bộ nút trên thanh dock trong 1 lượt đọc layout duy nhất.
 * @param {boolean} force
 * @returns {Map<string, { key: string, el: HTMLElement, x: number, w: number, left: number, right: number }> | null}
 */
function measureDockMetrics(force = false) {
  if (!dockPillEl || !itemButtons.size) return null;
  const pillRect = dockPillEl.getBoundingClientRect();
  if (pillRect.width <= 0) return null;

  if (!force && measuredMetrics && Math.abs(pillRect.width - lastMeasuredPillW) < 0.5) {
    return measuredMetrics;
  }

  const originLeft = pillRect.left + dockPillEl.clientLeft;
  const nextMap = new Map();
  for (const [key, el] of itemButtons.entries()) {
    const rect = el.getBoundingClientRect();
    const x = rect.left - originLeft;
    const w = rect.width;
    nextMap.set(key, { key, el, x, w, left: x, right: x + w });
  }
  measuredMetrics = nextMap;
  lastMeasuredPillW = pillRect.width;
  return measuredMetrics;
}

/**
 * Di chuyển ô chọn mềm trên thanh công cụ bằng GPU (translate3d + scaleX) và phát sáng nút đi qua bằng proxy số.
 * @param {boolean} animate
 * @param {boolean} forceMeasure
 */
function moveActiveThumb(animate = true, forceMeasure = false) {
  if (!thumbEl || !dockPillEl) return;
  const metrics = measureDockMetrics(forceMeasure || !thumbInitialized);
  const target = metrics?.get(activeKey);
  if (!target || target.w <= 0) {
    thumbEl.style.opacity = '0';
    return;
  }

  const wasInitialized = thumbInitialized;
  const needWidthLock = forceMeasure || !wasInitialized || thumbBaseWidth <= 0;
  if (needWidthLock) {
    thumbBaseWidth = target.w;
    thumbEl.style.width = `${thumbBaseWidth}px`;
  }

  thumbInitialized = true;
  const targetX = target.x;
  const targetW = target.w;
  const targetScaleX = thumbBaseWidth > 0 ? targetW / thumbBaseWidth : 1;

  if (!animate || !wasInitialized || isShellMotionReduced() || !window.gsap) {
    thumbState.x = targetX;
    thumbState.w = targetW;
    if (window.gsap) {
      window.gsap.killTweensOf(thumbEl);
      window.gsap.set(thumbEl, {
        x: targetX,
        scaleX: targetScaleX,
        scaleY: 1,
        opacity: 1,
        force3D: true,
      });
    } else {
      thumbEl.style.transform = `translate3d(${targetX}px, 0, 0) scaleX(${targetScaleX})`;
      thumbEl.style.opacity = '1';
    }
    setLitDockItem(activeKey);
    return;
  }

  const startX = thumbState.x;
  const startW = thumbState.w > 0 ? thumbState.w : thumbBaseWidth;
  const ranges = Array.from(metrics.values());
  const targetKey = activeKey;

  window.gsap.killTweensOf(thumbEl);
  const tween = window.gsap.to(thumbEl, {
    x: targetX,
    scaleX: targetScaleX,
    opacity: 1,
    duration: 0.34,
    ease: 'power3.out',
    force3D: true,
    onUpdate: () => {
      if (!thumbEl) return;
      const p = typeof tween.ratio === 'number' ? tween.ratio : tween.progress();
      const curX = startX + (targetX - startX) * p;
      const curW = startW + (targetW - startW) * p;
      thumbState.x = curX;
      thumbState.w = curW;
      syncLitItemByThumbPosition(curX, curW, ranges);
    },
    onComplete: () => {
      thumbState.x = targetX;
      thumbState.w = targetW;
      if (activeKey === targetKey) {
        setLitDockItem(targetKey);
      }
    },
  });
}

/**
 * Đồng bộ chữ số badge trên nút Thông báo và Quản lý.
 */
function syncDockBadges() {
  const notifBtn = itemButtons.get('notifications');
  const notifBadge = notifBtn?.querySelector('.kv-dock-badge');
  if (notifBadge) {
    notifBadge.textContent = unreadNotifCount > 99 ? '99+' : String(unreadNotifCount);
    notifBadge.hidden = unreadNotifCount <= 0;
  }

  const manageBtn = itemButtons.get('manage');
  const manageBadge = manageBtn?.querySelector('.kv-dock-badge');
  if (manageBadge) {
    manageBadge.textContent = pendingManageCount > 99 ? '99+' : String(pendingManageCount);
    manageBadge.hidden = pendingManageCount <= 0;
  }
}

/**
 * Vẽ lại danh sách nút bên trong thanh công cụ khi quyền hoặc lớp tham gia thay đổi.
 */
function renderDockButtons() {
  if (!dockPillEl) return;
  clearEl(dockPillEl);
  itemButtons.clear();
  measuredMetrics = null;
  lastMeasuredPillW = 0;
  thumbBaseWidth = 0;
  thumbInitialized = false;

  thumbEl = h('span', { className: 'kv-dock-thumb', 'aria-hidden': 'true' });
  dockPillEl.appendChild(thumbEl);

  const items = buildDockItems(currentFlags);
  dockPillEl.style.setProperty('--kv-dock-count', String(items.length));
  if (!items.some((it) => it.key === activeKey)) {
    activeKey = 'home';
  }

  for (const item of items) {
    const badgeEl =
      item.key === 'notifications' || item.key === 'manage'
        ? h('span', {
            className: `kv-dock-badge${item.key === 'notifications' ? ' is-alert' : ''}`,
            hidden: true,
          })
        : null;

    const btn = h(
      'button',
      {
        type: 'button',
        className: `kv-dock-item${item.key === activeKey ? ' is-active is-lit' : ''}`,
        dataset: { dockKey: item.key },
        'aria-current': item.key === activeKey ? 'page' : 'false',
        onClick: () => {
          navigateHandler?.(item.key);
        },
      },
      h('span', { className: 'kv-dock-icon-wrap', 'aria-hidden': 'true' }, item.icon(), badgeEl),
      h('span', { className: 'kv-dock-label' }, item.label)
    );

    itemButtons.set(item.key, btn);
    dockPillEl.appendChild(btn);
  }

  syncDockBadges();
  requestAnimationFrame(() => moveActiveThumb(false, true));
}

function detachPillResizeObserver() {
  if (pillResizeObserver) {
    pillResizeObserver.disconnect();
    pillResizeObserver = null;
  }
}

function attachPillResizeObserver() {
  detachPillResizeObserver();
  if (!dockPillEl || typeof ResizeObserver !== 'function') return;
  pillResizeObserver = new ResizeObserver(() => {
    if (!dockPillEl || !dockPillEl.isConnected) return;
    if (isDockVisible || (dockNavEl && !dockNavEl.hidden)) {
      moveActiveThumb(false, true);
    }
  });
  pillResizeObserver.observe(dockPillEl);
}

/**
 * Khởi tạo thanh công cụ bóng nổi #kvBottomDock và gắn bộ theo dõi trạng thái body.
 * @param {{ onNavigate: (key: string) => void }} opts
 */
export function initBottomDock({ onNavigate }) {
  navigateHandler = onNavigate;
  if (!dockNavEl || !dockNavEl.isConnected) {
    detachPillResizeObserver();
    dockPillEl = h('div', { className: 'kv-dock-pill' });
    dockNavEl = h(
      'nav',
      {
        id: 'kvBottomDock',
        className: 'kv-bottom-dock is-dock-hidden',
        'aria-label': 'Thanh công cụ chính',
        hidden: true,
      },
      dockPillEl
    );
    document.body.appendChild(dockNavEl);
  }

  attachPillResizeObserver();
  renderDockButtons();
  refreshDockVisibility();

  if (!bodyObserver && typeof MutationObserver !== 'undefined') {
    bodyObserver = new MutationObserver(() => {
      if (isMutatingBodyClass) return;
      refreshDockVisibility();
    });
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }

  if (!resizeBound) {
    resizeBound = true;
    window.addEventListener('resize', () => {
      if (isDockVisible) moveActiveThumb(false, true);
    }, { passive: true });
    window.addEventListener('kv:portal-ready', () => refreshDockVisibility());
  }
}

/**
 * Cập nhật danh sách mục hiển thị (Bài tập, Quản lý) theo hồ sơ người dùng hiện tại.
 * @param {{ showClasses?: boolean, showManage?: boolean, loggedIn?: boolean }} state
 */
export function updateBottomDockState({ showClasses = false, showManage = false, loggedIn = false } = {}) {
  if (!loggedIn) {
    suppressReasons.add('logged-out');
  } else {
    suppressReasons.delete('logged-out');
  }

  const changed =
    currentFlags.showClasses !== Boolean(showClasses) ||
    currentFlags.showManage !== Boolean(showManage);

  currentFlags = {
    showClasses: Boolean(showClasses),
    showManage: Boolean(showManage),
  };

  if (changed) {
    renderDockButtons();
  }
  refreshDockVisibility();
}

/**
 * Đặt mục đang được chọn trên thanh công cụ bóng nổi và kích hoạt trượt ô sáng.
 * @param {string} key
 * @param {boolean} [forceMeasure=false]
 */
export function setBottomDockActive(key, forceMeasure = false) {
  if (!key || !itemButtons.has(key)) key = 'home';
  const currentPillW = dockPillEl ? dockPillEl.getBoundingClientRect().width : 0;
  const sizeChanged = currentPillW > 0 && Math.abs(currentPillW - lastMeasuredPillW) >= 0.5;
  if (key === activeKey && thumbInitialized && !forceMeasure && !sizeChanged) return;
  const sameKey = key === activeKey;
  activeKey = key;
  for (const [k, btn] of itemButtons.entries()) {
    const isAct = k === activeKey;
    btn.classList.toggle('is-active', isAct);
    btn.setAttribute('aria-current', isAct ? 'page' : 'false');
  }
  moveActiveThumb(!sameKey && !forceMeasure && !sizeChanged, forceMeasure || sizeChanged);
}

/**
 * Bật/tắt ẩn thanh công cụ theo lý do cụ thể (vd. 'subview' khi vào trang con).
 * @param {string} reason
 * @param {boolean} hidden
 */
export function setBottomDockSuppressed(reason, hidden) {
  if (!reason) return;
  if (hidden) {
    suppressReasons.add(reason);
  } else {
    suppressReasons.delete(reason);
  }
  refreshDockVisibility();
}

/**
 * Cập nhật số lượng thông báo chưa đọc hiển thị trên nút Thông báo.
 * @param {number} count
 */
export function setBottomDockNotificationBadge(count) {
  unreadNotifCount = Math.max(0, Number(count) || 0);
  syncDockBadges();
}

/**
 * Cập nhật số lượng bài chờ duyệt hiển thị trên nút Quản lý.
 * @param {number} count
 */
export function setBottomDockManageBadge(count) {
  pendingManageCount = Math.max(0, Number(count) || 0);
  syncDockBadges();
}
