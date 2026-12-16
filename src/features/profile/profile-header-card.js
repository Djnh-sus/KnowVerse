// src/features/profile/profile-header-card.js — Thẻ hồ sơ đầu trang Cá nhân: avatar lớn, nút cây bút đổi ảnh trực tiếp, nút Đăng xuất và thẻ vai trò/trường/lớp.
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { h, svgEl } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';
import { avatarInitial, paintAvatar, mountAvatarFromPath } from '../../ui/avatar-view.js';
import {
  getCachedAvatarUrlSync,
  resolveAvatarUrl,
  uploadProfileAvatarFile,
} from './profile-edit.js';

/**
 * Icon cây bút nhỏ đặt góc dưới avatar lớn để đổi ảnh đại diện trực tiếp.
 * @returns {SVGSVGElement}
 */
function iconPencil() {
  return svgEl('0 0 24 24', [
    { d: 'M12 20h9' },
    { d: 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z' },
  ]);
}

/**
 * Icon đăng xuất gọn đặt góc trên bên phải thẻ hồ sơ.
 * @returns {SVGSVGElement}
 */
function iconLogout() {
  return svgEl('0 0 24 24', [
    { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' },
    { d: 'M16 17l5-5-5-5' },
    { d: 'M21 12H9' },
  ]);
}

/**
 * Dựng cụm ảnh đại diện lớn kèm nút cây bút tải ảnh mới lên ngay tại trang Cá nhân.
 * @param {object} me
 * @param {string} displayName
 * @returns {HTMLElement}
 */
function buildAvatarStage(me, displayName) {
  const avatarBox = h('div', { className: 'kv-profile-avatar-big' }, avatarInitial(displayName));
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp',
    hidden: true,
    'aria-label': 'Chọn ảnh đại diện mới',
  });

  const penBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-profile-avatar-pen',
      title: 'Đổi ảnh đại diện',
      'aria-label': 'Đổi ảnh đại diện',
      onClick: () => fileInput.click(),
    },
    iconPencil()
  );

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    penBtn.disabled = true;
    try {
      const freshUrl = await uploadProfileAvatarFile(file);
      if (freshUrl) {
        paintAvatar(avatarBox, freshUrl, getMe()?.name || displayName, { requireConnected: true });
      }
    } catch (err) {
      showToast(translateError(err));
    } finally {
      penBtn.disabled = false;
    }
  });

  const avatarPath = me?.avatarPath || window.KnowVersePortal?.currentUser?.avatarPath || null;
  if (avatarPath) {
    mountAvatarFromPath(avatarBox, avatarPath, displayName, {
      getSync: getCachedAvatarUrlSync,
      resolve: resolveAvatarUrl,
      deferSync: true,
    });
  }

  return h('div', { className: 'kv-profile-avatar-stage' }, avatarBox, penBtn, fileInput);
}

/**
 * Dựng dải thẻ vai trò, trường và danh sách lớp (tối đa 3 lớp) dưới tên người dùng.
 * @param {object} me
 * @returns {HTMLElement|null}
 */
function buildHeroChips(me) {
  const badges = Array.isArray(me?.roleBadges) ? me.roleBadges : [];
  const schoolChip = me?.schoolName ? h('span', { className: 'kv-chip' }, `Trường: ${me.schoolName}`) : null;
  const studentClasses = Array.isArray(me?.studentClasses) ? me.studentClasses : [];
  const uniqueClassNames = [...new Set(studentClasses.map((c) => c?.name).filter(Boolean))];
  const classChip = uniqueClassNames.length
    ? h('span', { className: 'kv-chip' }, `Lớp: ${uniqueClassNames.slice(0, 3).join(', ')}`)
    : null;

  if (!badges.length && !schoolChip && !classChip) return null;
  return h(
    'div',
    { className: 'kv-profile-hero-chips' },
    badges.map((b) => h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)),
    schoolChip,
    classChip
  );
}

/**
 * Tạo Header hồ sơ trên cùng: Avatar lớn căn giữa kèm nút cây bút đổi ảnh, nút Đăng xuất góc phải trên và thông tin tài khoản.
 * @param {object} me
 * @returns {HTMLElement}
 */
export function buildProfileHeaderCard(me) {
  const displayName = me?.name || 'Bạn';
  const email = (me?.email || '').trim();
  const isGoogle = String(me?.provider || '').toLowerCase() === 'google';

  const logoutBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-profile-logout-btn',
      onClick: () => window.KnowVersePortal?.logout?.(),
    },
    iconLogout(),
    h('span', null, 'Đăng xuất')
  );

  return h(
    'section',
    { className: 'kv-shell-card kv-profile-hero-card' },
    logoutBtn,
    buildAvatarStage(me, displayName),
    h('h2', { className: 'kv-profile-hero-name' }, displayName),
    h(
      'p',
      { className: 'kv-profile-hero-meta' },
      email ? h('span', null, email) : null,
      h('span', { className: 'kv-profile-provider-pill' }, isGoogle ? 'Google' : 'Email')
    ),
    me?.bio ? h('p', { className: 'kv-profile-bio' }, me.bio) : null,
    buildHeroChips(me)
  );
}
