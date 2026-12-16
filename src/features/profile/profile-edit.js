// src/features/profile/profile-edit.js — Hộp thoại chỉnh sửa hồ sơ cá nhân (ảnh đại diện, tên hiển thị, giới thiệu) & đăng ký API hồ sơ.
import { getMe, onMeChange, refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { h } from '../../ui/dom.js';
import { createAvatarBox, paintAvatar } from '../../ui/avatar-view.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';
import {
  pruneExpiredAvatarStorageOnce,
  getCachedAvatarUrlSync,
  resolveAvatarUrl,
  syncOuterTopAvatar,
  uploadProfileAvatarFile,
} from './avatar-service.js';

export {
  getCachedAvatarUrlSync,
  resolveAvatarUrl,
  syncOuterTopAvatar,
  uploadProfileAvatarFile,
};

function buildAvatarUploadCard(me) {
  const initialAvatarPath = me.avatarPath || window.KnowVersePortal?.currentUser?.avatarPath || null;
  const avatarPreview = createAvatarBox({
    className: 'kv-profile-avatar',
    style: { width: '64px', height: '64px', fontSize: '22px' },
    displayName: me.name || 'B',
    avatarPath: initialAvatarPath,
    getSync: getCachedAvatarUrlSync,
    resolve: resolveAvatarUrl,
  });

  const fileInput = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true });
  const uploadBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => fileInput.click(),
    },
    'Đổi ảnh đại diện'
  );

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0];
    fileInput.value = '';
    if (!f) return;
    uploadBtn.disabled = true;
    try {
      const freshUrl = await uploadProfileAvatarFile(f);
      if (freshUrl) paintAvatar(avatarPreview, freshUrl, me.name || 'Ảnh đại diện');
    } catch (err) {
      showToast(translateError(err));
    } finally {
      uploadBtn.disabled = false;
    }
  });

  return h(
    'div',
    {
      className: 'kv-app-card',
      style: { display: 'flex', alignItems: 'center', gap: '16px' },
    },
    avatarPreview,
    h(
      'div',
      { className: 'kv-app-stack', style: { gap: '4px' } },
      uploadBtn,
      h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'PNG, JPG hoặc WEBP · Tối đa 1 MB'),
      fileInput
    )
  );
}

function buildEditProfileForm(sb, me, modal) {
  const nameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    minLength: 2,
    maxLength: 30,
    placeholder: 'Tên hiển thị (2 - 30 ký tự)',
    value: me.name || '',
  });

  const bioInput = h('textarea', {
    className: 'kv-app-textarea',
    rows: 3,
    maxLength: 200,
    placeholder: 'Giới thiệu ngắn về bản thân (tối đa 200 ký tự)...',
    value: me.bio || '',
  });
  const bioCounter = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `${(me.bio || '').length}/200`);
  bioInput.addEventListener('input', () => {
    bioCounter.textContent = `${bioInput.value.length}/200`;
  });

  const errEl = h('p', { className: 'kv-app-err', hidden: true });
  const saveBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Lưu thay đổi');

  async function handleSubmit(e) {
    e.preventDefault();
    errEl.hidden = true;
    const nextName = nameInput.value.trim();
    const nextBio = bioInput.value.trim();
    if (nextName.length < 2 || nextName.length > 30) {
      errEl.textContent = 'Tên hiển thị cần dài từ 2 đến 30 ký tự.';
      errEl.hidden = false;
      nameInput.focus();
      return;
    }
    if (nextBio.length > 200) {
      errEl.textContent = 'Giới thiệu tối đa 200 ký tự.';
      errEl.hidden = false;
      return;
    }
    saveBtn.disabled = true;
    try {
      const { error } = await sb
        .from('profiles')
        .update({ display_name: nextName, bio: nextBio || null })
        .eq('id', me.id);
      if (error) {
        if (String(error.code) === '23505') {
          errEl.textContent = 'Tên hiển thị này đã có người dùng.';
          errEl.hidden = false;
          nameInput.focus();
          return;
        }
        throw error;
      }
      await refreshSession();
      const whoEl = document.querySelector('#who');
      if (whoEl) whoEl.textContent = nextName;
      syncOuterTopAvatar();
      window.KnowVersePortal?.refreshAccountOverlay?.();
      showToast('Đã lưu thông tin hồ sơ!');
      modal.close();
    } catch (err) {
      errEl.textContent = translateError(err);
      errEl.hidden = false;
    } finally {
      saveBtn.disabled = false;
    }
  }

  return h(
    'form',
    { className: 'kv-app-stack', onSubmit: handleSubmit },
    buildAvatarUploadCard(me),
    h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Tên hiển thị'), nameInput),
    h(
      'label',
      { className: 'kv-app-field' },
      h('div', { className: 'kv-q-head' }, h('span', { className: 'kv-app-label' }, 'Giới thiệu'), bioCounter),
      bioInput
    ),
    errEl,
    h(
      'div',
      { className: 'kv-app-actions-end' },
      h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() }, 'Hủy'),
      saveBtn
    )
  );
}

export function openEditProfileDialog({ returnToSettings = true } = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id) {
    showToast('Bạn cần đăng nhập để chỉnh sửa hồ sơ.');
    return;
  }

  openOverlay({
    id: 'kvEditProfileOverlay',
    title: 'Chỉnh sửa hồ sơ',
    subtitle: '',
    size: 'narrow',
    onClose: () => {
      if (returnToSettings && window.KV_SHELL?.getActivePageId?.() !== 'profile') {
        window.KnowVersePortal?.openSettingsModal?.({ expandGroup: 'security' });
      }
    },
    renderBody(body, modal) {
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      body.appendChild(scrollWrap);

      let lenisCtrl = null;
      modal.onCleanup(() => lenisCtrl?.destroy?.());

      host.appendChild(buildEditProfileForm(sb, me, modal));
      lenisCtrl = attachScopedLenis(scrollWrap, host);
    },
  });
}

export function initProfileFeature() {
  pruneExpiredAvatarStorageOnce();
  onMeChange((me) => {
    syncOuterTopAvatar(me);
  });
  window.KV_PROFILE = {
    openEditDialog: openEditProfileDialog,
    uploadAvatarFile: uploadProfileAvatarFile,
    resolveAvatarUrl,
    getCachedAvatarUrlSync,
    syncOuterTopAvatar,
  };
}
