// src/ui/avatar-view.js — Vẽ ảnh đại diện dùng chung: có ảnh thì hiện ảnh, ảnh lỗi hoặc chưa có thì quay về chữ cái đầu.
import { h, clearEl } from './dom.js';

/**
 * Lấy chữ cái đầu (viết hoa) của tên hiển thị, hỗ trợ ký tự Unicode nhiều byte.
 * @param {string} displayName
 * @param {string} [fallback]
 * @returns {string}
 */
export function avatarInitial(displayName, fallback = 'B') {
  const first = Array.from(String(displayName || '').trim())[0] || fallback;
  return first.toUpperCase();
}

/**
 * Vẽ ảnh hoặc chữ cái đầu vào khung avatar có sẵn. Ảnh tải lỗi sẽ tự quay về chữ cái đầu.
 * @param {HTMLElement} box
 * @param {string|null} url
 * @param {string} displayName
 * @param {{ requireConnected?: boolean, imgStyle?: object|null, imgClass?: string }} [opts]
 */
export function paintAvatar(box, url, displayName, { requireConnected = false, imgStyle = null, imgClass = '' } = {}) {
  if (!box) return;
  if (requireConnected && !box.isConnected) return;
  const initialChar = avatarInitial(displayName);
  clearEl(box);
  if (!url) {
    box.textContent = initialChar;
    return;
  }
  const img = h('img', {
    src: url,
    alt: displayName || 'Ảnh đại diện',
    className: imgClass || null,
    style: imgStyle,
  });
  img.onerror = () => {
    clearEl(box);
    box.textContent = initialChar;
  };
  box.appendChild(img);
}

/**
 * Gắn ảnh đại diện từ đường dẫn storage: dùng URL cache đồng bộ nếu có, không thì tải bất đồng bộ.
 * @param {HTMLElement} box
 * @param {string|null} avatarPath
 * @param {string} displayName
 * @param {{ getSync?: (path: string) => string|null, resolve?: (path: string) => Promise<string|null>, imgStyle?: object|null, deferSync?: boolean }} [opts]
 */
export function mountAvatarFromPath(box, avatarPath, displayName, { getSync = null, resolve = null, imgStyle = null, deferSync = false } = {}) {
  if (!box || !avatarPath) return;
  const syncUrl = typeof getSync === 'function' ? getSync(avatarPath) : null;
  if (syncUrl) {
    const paintNow = () => paintAvatar(box, syncUrl, displayName, { imgStyle });
    if (deferSync && typeof requestAnimationFrame === 'function') requestAnimationFrame(paintNow);
    else paintNow();
    return;
  }
  if (typeof resolve !== 'function') return;
  Promise.resolve(resolve(avatarPath))
    .then((url) => {
      if (url && box.isConnected) paintAvatar(box, url, displayName, { imgStyle });
    })
    .catch(() => {});
}

/**
 * Tạo khung avatar mới (mặc định hiện chữ cái đầu) và tự nạp ảnh nếu có đường dẫn.
 * @param {{ className?: string, displayName?: string, avatarPath?: string|null, getSync?: Function, resolve?: Function, imgStyle?: object|null, style?: object|null }} [opts]
 * @returns {HTMLDivElement}
 */
export function createAvatarBox({
  className = 'kv-profile-avatar',
  displayName = '',
  avatarPath = null,
  getSync = null,
  resolve = null,
  imgStyle = null,
  style = null,
} = {}) {
  const box = h('div', { className, style }, avatarInitial(displayName));
  if (avatarPath) mountAvatarFromPath(box, avatarPath, displayName, { getSync, resolve, imgStyle });
  return box;
}
