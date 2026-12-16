// src/features/profile/avatar-service.js — Lưu đệm URL ảnh đại diện (LRU 60 + tự dọn localStorage hết hạn), tải lên và đồng bộ avatar góc trên.
import { getMe, refreshSession } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { avatarInitial } from '../../ui/avatar-view.js';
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
 * Dọn một lần lúc khởi động các khóa kv_avt_url_* đã hết hạn, lỗi định dạng hoặc vượt quá giới hạn 60 mục.
 */
export function pruneExpiredAvatarStorageOnce() {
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
    // Bỏ qua khi trình duyệt chặn localStorage
  }
}

/**
 * Đọc nhanh URL ảnh đại diện đã lưu đệm trong RAM hoặc localStorage (trả null nếu hết hạn).
 * @param {string|null} avatarPath
 * @returns {string|null}
 */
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
    // Bỏ qua lỗi đọc cache
  }
  return null;
}

/**
 * Lấy signed URL ảnh đại diện từ bucket avatars (gộp trùng yêu cầu đang chạy song song).
 * @param {string|null} avatarPath
 * @returns {Promise<string|null>}
 */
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
      // Bỏ qua nếu bộ nhớ cục bộ đã đầy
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

export function clearCachedAvatar(avatarPath) {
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
 * Đồng bộ ảnh đại diện thật lên nút #avatar tròn ở góc trên bên phải màn hình.
 * @param {object|null} [meOverride]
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

  if (letterEl) letterEl.textContent = avatarInitial(displayName);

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
 * Kiểm tra định dạng, tải ảnh đại diện mới lên bucket avatars và đồng bộ lại phiên hiện tại.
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
