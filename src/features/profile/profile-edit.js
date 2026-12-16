// src/features/profile/profile-edit.js — Chỉnh sửa hồ sơ cá nhân gọn sạch (Ảnh đại diện, Tên hiển thị, Giới thiệu) & đồng bộ Avatar ngoài 0ms.
import { getMe, onMeChange, refreshSession } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { translateError } from '../../app/errors.js';
import { h, clearEl } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const MAX_AVATAR_BYTES = 1024 * 1024; // 1 MB đúng cấu hình bucket avatars
const ALLOWED_AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const AVATAR_SIGNED_TTL_SEC = 3600;
const AVATAR_CACHE_MS = 50 * 60 * 1000; // 50 phút
const AVATAR_CACHE_MAX_ENTRIES = 60;
const AVATAR_STORAGE_PREFIX = 'kv_avt_url_';
const avatarUrlCache = createScopedCache('avatar-urls', {
  maxEntries: AVATAR_CACHE_MAX_ENTRIES,
  ttlMs: AVATAR_CACHE_MS,
});
const avatarInFlight = new Map();
let outerAvatarSeq = 0;
let avatarStoragePruned = false;

function storageCacheKey(avatarPath) {
  return `${AVATAR_STORAGE_PREFIX}${avatarPath}`;
}

/**
 * Tự dọn 1 lần lúc khởi động các key kv_avt_url_* đã hết hạn hoặc hỏng trong localStorage.
 */
function pruneExpiredAvatarStorageOnce() {
  if (avatarStoragePruned) return;
  avatarStoragePruned = true;
  try {
    const now = Date.now();
    const validKeys = [];
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(AVATAR_STORAGE_PREFIX)) continue;
      try {
        const raw = localStorage.getItem(key);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed?.url || typeof parsed.exp !== 'number' || parsed.exp <= now) {
          keysToRemove.push(key);
        } else {
          validKeys.push({ key, exp: parsed.exp });
        }
      } catch {
        keysToRemove.push(key);
      }
    }
    if (validKeys.length > AVATAR_CACHE_MAX_ENTRIES) {
      validKeys.sort((a, b) => a.exp - b.exp);
      const excess = validKeys.length - AVATAR_CACHE_MAX_ENTRIES;
      for (let i = 0; i < excess; i += 1) {
        keysToRemove.push(validKeys[i].key);
      }
    }
    for (const k of keysToRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Bỏ qua nếu localStorage không khả dụng
  }
}

export function getCachedAvatarUrlSync(avatarPath) {
  if (!avatarPath) return null;
  const mem = avatarUrlCache.get(avatarPath);
  if (mem && !mem.isStale && mem.value?.url && mem.value.exp > Date.now()) {
    return mem.value.url;
  }
  try {
    const raw = localStorage.getItem(storageCacheKey(avatarPath));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.url && parsed.exp > Date.now()) {
      avatarUrlCache.set(avatarPath, parsed, Math.max(1000, parsed.exp - Date.now()));
      return parsed.url;
    }
    localStorage.removeItem(storageCacheKey(avatarPath));
  } catch {
    // Bỏ qua
  }
  return null;
}

export async function resolveAvatarUrl(avatarPath) {
  if (!avatarPath || !window.KV_SB) return null;
  const cached = getCachedAvatarUrlSync(avatarPath);
  if (cached) return cached;

  const existingReq = avatarInFlight.get(avatarPath);
  if (existingReq) return existingReq;

  const req = (async () => {
    const { data, error } = await window.KV_SB.storage
      .from('avatars')
      .createSignedUrl(avatarPath, AVATAR_SIGNED_TTL_SEC);
    if (error || !data?.signedUrl) return null;

    const entry = { url: data.signedUrl, exp: Date.now() + AVATAR_CACHE_MS };
    avatarUrlCache.set(avatarPath, entry, AVATAR_CACHE_MS);
    try {
      localStorage.setItem(storageCacheKey(avatarPath), JSON.stringify(entry));
    } catch {
      // Bỏ qua
    }
    return data.signedUrl;
  })();

  avatarInFlight.set(avatarPath, req);
  try {
    return await req;
  } finally {
    if (avatarInFlight.get(avatarPath) === req) {
      avatarInFlight.delete(avatarPath);
    }
  }
}

function clearCachedAvatar(avatarPath) {
  if (!avatarPath) return;
  avatarUrlCache.delete(avatarPath);
  try {
    localStorage.removeItem(storageCacheKey(avatarPath));
  } catch {
    // Bỏ qua
  }
}

function removeTopAvatarImages(avatarBtn) {
  if (!avatarBtn) return;
  avatarBtn.querySelectorAll('img.kv-top-avatar-img').forEach((node) => node.remove());
}

function mountTopAvatarImage(avatarBtn, letterEl, url, displayName) {
  if (!url || !avatarBtn || !avatarBtn.isConnected) return;
  const existing = Array.from(avatarBtn.querySelectorAll('img.kv-top-avatar-img'));
  let imgEl = existing[0] || null;
  for (let i = 1; i < existing.length; i += 1) {
    existing[i].remove();
  }
  if (!imgEl) {
    imgEl = document.createElement('img');
    imgEl.className = 'kv-top-avatar-img';
    imgEl.onerror = () => {
      removeTopAvatarImages(avatarBtn);
      if (letterEl) letterEl.hidden = false;
    };
    avatarBtn.appendChild(imgEl);
  }
  if (imgEl.src !== url) imgEl.src = url;
  imgEl.alt = displayName;
  if (letterEl) letterEl.hidden = true;
}

/**
 * Đồng bộ ảnh đại diện thật lên nút #avatar tròn ở góc trên bên phải màn hình (0ms nếu đã có cache).
 */
export function syncOuterTopAvatar(meOverride = null) {
  const avatarBtn = document.querySelector('#avatar');
  const letterEl = document.querySelector('#avatarLetter');
  if (!avatarBtn) return;

  const seq = ++outerAvatarSeq;
  const me = meOverride || getMe();
  const user = window.KnowVersePortal?.currentUser || null;
  const displayName = me?.name || user?.name || 'B';
  const avatarPath = me?.avatarPath || user?.avatarPath || null;
  const initial = (Array.from(String(displayName).trim())[0] || 'B').toUpperCase();

  if (letterEl) letterEl.textContent = initial;

  if (!avatarPath) {
    removeTopAvatarImages(avatarBtn);
    if (letterEl) letterEl.hidden = false;
    return;
  }

  const syncUrl = getCachedAvatarUrlSync(avatarPath);
  if (syncUrl) {
    mountTopAvatarImage(avatarBtn, letterEl, syncUrl, displayName);
    return;
  }

  resolveAvatarUrl(avatarPath)
    .then((url) => {
      if (seq !== outerAvatarSeq) return;
      if (url) mountTopAvatarImage(avatarBtn, letterEl, url, displayName);
    })
    .catch(() => {});
}

/**
 * Kiểm tra định dạng/dung lượng và tải ảnh đại diện mới lên Supabase bucket avatars, đồng thời đồng bộ phiên & avatar góc phải.
 * @param {File} file
 * @returns {Promise<string|null>}
 */
export async function uploadProfileAvatarFile(file) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id || !file) return null;

  if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
    showToast('Chỉ hỗ trợ ảnh PNG, JPG hoặc WEBP.');
    return null;
  }
  if (file.size > MAX_AVATAR_BYTES) {
    showToast('Ảnh đại diện vượt quá 1 MB.');
    return null;
  }

  const oldPath = getMe()?.avatarPath || null;
  const ext = (file.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
  const newPath = `${me.id}/avatar-${Date.now()}.${ext}`;
  const upRes = await sb.storage.from('avatars').upload(newPath, file, {
    contentType: file.type,
    upsert: true,
  });
  if (upRes.error) throw upRes.error;

  const dbRes = await sb.from('profiles').update({ avatar_path: newPath }).eq('id', me.id);
  if (dbRes.error) throw dbRes.error;

  if (oldPath && oldPath !== newPath) {
    Promise.resolve(sb.storage.from('avatars').remove([oldPath])).catch(() => {});
    clearCachedAvatar(oldPath);
  }

  const freshUrl = await resolveAvatarUrl(newPath);
  await refreshSession();
  syncOuterTopAvatar();
  window.KnowVersePortal?.refreshAccountOverlay?.();
  showToast('Đã cập nhật ảnh đại diện!');
  return freshUrl;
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

      // Avatar upload
      const initialChar = (Array.from(String(me.name || 'B').trim())[0] || 'B').toUpperCase();
      const avatarPreview = h('div', { className: 'kv-profile-avatar', style: { width: '64px', height: '64px', fontSize: '22px' } }, initialChar);

      const paintPreview = (url, { requireConnected = false } = {}) => {
        if (requireConnected && !avatarPreview.isConnected) return;
        clearEl(avatarPreview);
        if (url) {
          const img = h('img', { src: url, alt: me.name || 'Avatar' });
          img.onerror = () => {
            clearEl(avatarPreview);
            avatarPreview.textContent = initialChar;
          };
          avatarPreview.appendChild(img);
        } else {
          avatarPreview.textContent = initialChar;
        }
      };

      const initialAvatarPath = me.avatarPath || window.KnowVersePortal?.currentUser?.avatarPath || null;
      if (initialAvatarPath) {
        const syncUrl = getCachedAvatarUrlSync(initialAvatarPath);
        if (syncUrl) paintPreview(syncUrl);
        else resolveAvatarUrl(initialAvatarPath).then((url) => url && paintPreview(url, { requireConnected: true }));
      }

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
          if (freshUrl) paintPreview(freshUrl);
        } catch (err) {
          showToast(translateError(err));
        } finally {
          uploadBtn.disabled = false;
        }
      });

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

      const form = h(
        'form',
        {
          className: 'kv-app-stack',
          onSubmit: async (e) => {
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
          },
        },
        h(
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
        ),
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

      host.appendChild(form);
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
