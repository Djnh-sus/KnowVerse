// src/ui/list-rows.js — Các thành phần hàng/thẻ linh hoạt và avatar mini dùng chung toàn bộ Quản lý / Cá nhân / Bài của tôi.
import { h, clearEl } from './dom.js';
import { prefersReducedMotion } from './modal.js';

function mountMiniAvatarImage(container, url, altText, fallbackChar) {
  if (!container || !container.isConnected) return;
  const img = h('img', { src: url, alt: altText || '' });
  img.onerror = () => {
    if (!container.isConnected) return;
    clearEl(container);
    container.textContent = fallbackChar;
  };
  clearEl(container);
  container.appendChild(img);
}

/**
 * Tạo avatar tròn mini kèm nút bấm mở hồ sơ công khai (dùng chung Admin, Trường, Lớp, User Picker).
 */
export function createMiniAvatar({
  userId = null,
  displayName = 'Thành viên',
  avatarPath = null,
  fallbackChar = 'T',
  onOpenProfile = null,
} = {}) {
  const initial = (Array.from(String(displayName || fallbackChar).trim())[0] || fallbackChar).toUpperCase();
  const avatarEl = h('span', { className: 'kv-user-mini-avatar', 'aria-hidden': 'true' }, initial);

  if (avatarPath && window.KV_PROFILE?.resolveAvatarUrl) {
    const syncUrl = window.KV_PROFILE.getCachedAvatarUrlSync?.(avatarPath);
    if (syncUrl) {
      mountMiniAvatarImage(avatarEl, syncUrl, displayName, initial);
    } else {
      window.KV_PROFILE.resolveAvatarUrl(avatarPath)
        .then((url) => {
          if (url && avatarEl.isConnected) {
            mountMiniAvatarImage(avatarEl, url, displayName, initial);
          }
        })
        .catch(() => {});
    }
  }

  if (!userId) return avatarEl;
  const label = `Xem hồ sơ ${displayName || 'thành viên'}`;
  return h(
    'button',
    {
      type: 'button',
      className: 'kv-avatar-btn',
      title: label,
      'aria-label': label,
      onClick: (e) => {
        e.stopPropagation();
        if (typeof onOpenProfile === 'function') {
          onOpenProfile(userId, displayName || 'Thành viên');
        } else {
          window.KV_CONTENT?.openPublicProfile?.(userId, displayName || 'Thành viên');
        }
      },
    },
    avatarEl
  );
}

/**
 * Tạo hàng tiêu đề + nút/nhãn bên phải linh hoạt:
 * - multiAction = false (1 nút/badge/công tắc): luôn nằm ngang bên phải, khối chữ bên trái tự thu co (min-width: 0; flex: 1).
 * - multiAction = true (từ 2 nút trở lên hoặc select + nút): giữ ngang khi rộng, tự gom đều xuống dưới ở màn hẹp (<= 900px).
 */
export function createFlexHeadRow({
  main = null,
  right = null,
  multiAction = false,
  alignTop = false,
  className = '',
} = {}) {
  const classes = [
    'kv-q-head',
    multiAction ? 'is-multi-action' : 'is-single-action',
    alignTop ? 'is-align-top' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  const mainWrap = main ? h('div', { className: 'kv-row-main-flex' }, main) : null;
  const rightWrap = right ? h('div', { className: 'kv-row-actions-flex' }, right) : null;
  return h('div', { className: classes }, mainWrap, rightWrap);
}

/**
 * Tạo nhóm dòng thông tin mô tả tách dòng rõ ràng theo từng ngữ nghĩa (tránh dồn 1 chuỗi dài).
 */
export function createGroupedMetaLines(lines = []) {
  const cleanLines = (Array.isArray(lines) ? lines : [])
    .map((parts) => (Array.isArray(parts) ? parts.filter(Boolean).join(' · ') : String(parts || '').trim()))
    .filter(Boolean);

  if (!cleanLines.length) return null;
  return h(
    'div',
    { className: 'kv-meta-lines' },
    cleanLines.map((line) => h('p', { className: 'kv-meta-line' }, line))
  );
}

/**
 * Hiệu ứng trượt ngang nhẹ khi chuyển qua lại trang con trong Quản lý.
 */
export function animateSubviewSwap(el, dir = 1) {
  if (!el || !window.gsap || prefersReducedMotion()) return;
  window.gsap.killTweensOf(el);
  window.gsap.fromTo(
    el,
    { autoAlpha: 0, x: dir * 14 },
    { autoAlpha: 1, x: 0, duration: 0.22, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }
  );
}
