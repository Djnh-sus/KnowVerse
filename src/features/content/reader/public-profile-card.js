// src/features/content/reader/public-profile-card.js — Thẻ hồ sơ công khai của thành viên (tên, avatar, vai trò, số bài đã duyệt, sao trung bình).
import { isMissingSchemaError } from '../../../app/capabilities.js';
import { resolveStorageSignedUrl } from '../../editor/doc.js';
import { createAvatarBox } from '../../../ui/avatar-view.js';
import { h, clearEl, formatDate, renderStateBox, swapLoadingToContent } from '../../../ui/dom.js';
import { openOverlay } from '../../../ui/modal.js';

const AVATAR_IMG_STYLE = { width: '100%', height: '100%', borderRadius: '50%', objectFit: 'cover' };

// Tải thẻ hồ sơ qua RPC; nếu DB chưa có RPC thì lấy tạm từ bảng profiles
async function fetchProfileCard(sb, userId) {
  const rpcRes = await sb.rpc('profile_card', { p_user: userId });
  if (!rpcRes.error && rpcRes.data) return rpcRes.data;
  if (!isMissingSchemaError(rpcRes.error)) return null;

  const pRes = await sb
    .from('profiles')
    .select('id, display_name, avatar_path, role, created_at')
    .eq('id', userId)
    .maybeSingle();
  if (!pRes.data) return null;
  return {
    user_id: pRes.data.id,
    display_name: pRes.data.display_name,
    avatar_path: pRes.data.avatar_path,
    bio: null,
    is_teacher: false,
    joined_at: pRes.data.created_at,
    approved_posts: 0,
    avg_rating: null,
    school_name: null,
  };
}

// Khung avatar: ưu tiên cache đồng bộ của KV_PROFILE, nếu không thì tải URL ký sẵn từ storage
function buildProfileAvatar(card, name) {
  return createAvatarBox({
    className: 'kv-profile-avatar',
    displayName: name,
    avatarPath: card.avatar_path,
    imgStyle: AVATAR_IMG_STYLE,
    getSync: (path) => window.KV_PROFILE?.getCachedAvatarUrlSync?.(path),
    resolve: (path) =>
      window.KV_PROFILE?.resolveAvatarUrl
        ? window.KV_PROFILE.resolveAvatarUrl(path)
        : resolveStorageSignedUrl('avatars', path),
  });
}

// Các nhãn vai trò / trường / ngày tham gia
function buildProfilePills(card) {
  const pills = [];
  const roleBadges = Array.isArray(card.role_badges) ? card.role_badges : [];
  if (roleBadges.length > 0) {
    roleBadges.forEach((b) => {
      if (b?.label) {
        pills.push(h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label));
      }
    });
  } else {
    if (card.is_teacher) {
      pills.push(
        h(
          'span',
          { className: 'kv-role-chip', dataset: { roleKind: 'teacher' } },
          card.school_name ? `Giáo viên · ${card.school_name}` : 'Giáo viên'
        )
      );
    }
    if (card.school_name) pills.push(h('span', { className: 'kv-chip' }, card.school_name));
  }
  pills.push(h('span', { className: 'kv-chip' }, `Tham gia: ${formatDate(card.joined_at)}`));
  return pills;
}

function buildProfileStats(card) {
  return h(
    'div',
    { className: 'kv-stat-grid', style: { marginTop: '14px' } },
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(card.approved_posts ?? 0)),
      h('span', { className: 'kv-stat-lbl' }, 'Bài đã duyệt')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, card.avg_rating != null ? `★ ${Number(card.avg_rating).toFixed(1)}` : 'Chưa có'),
      h('span', { className: 'kv-stat-lbl' }, 'Sao trung bình')
    )
  );
}

function buildProfileHeader(card, name, avatarBox) {
  return h(
    'div',
    { className: 'kv-profile-card', style: { marginBottom: '0' } },
    avatarBox,
    h(
      'div',
      { className: 'kv-profile-info' },
      h('h3', { className: 'kv-profile-name' }, name),
      card.bio
        ? h('p', { className: 'kv-app-desc', style: { marginBottom: '8px' } }, card.bio)
        : h('p', { className: 'kv-app-meta', style: { marginBottom: '8px' } }, 'Chưa có giới thiệu.'),
      h('div', { className: 'kv-pill-row' }, buildProfilePills(card))
    )
  );
}

async function fillProfileBody(body, sb, userId, fallbackName) {
  const card = await fetchProfileCard(sb, userId);

  clearEl(body);
  if (!card) {
    body.appendChild(renderStateBox('error', 'Không tìm thấy hồ sơ người dùng này.'));
    return;
  }

  const name = card.display_name || fallbackName;
  const avatarBox = buildProfileAvatar(card, name);
  const header = buildProfileHeader(card, name, avatarBox);
  const statsRow = buildProfileStats(card);

  await swapLoadingToContent(body, () => {
    body.append(header, statsRow);
  });
}

/** Mở hộp thoại hồ sơ công khai của một thành viên. */
export async function openPublicProfileCard(userId, fallbackName = 'Thành viên') {
  if (!userId || !window.KV_SB) return;
  const sb = window.KV_SB;

  openOverlay({
    title: 'Hồ sơ thành viên',
    size: 'narrow',
    renderBody(body) {
      body.appendChild(renderStateBox('loading', 'Đang tải hồ sơ...'));
      fillProfileBody(body, sb, userId, fallbackName);
    },
  });
}
