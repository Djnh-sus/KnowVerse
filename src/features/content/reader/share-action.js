// src/features/content/reader/share-action.js — Nút "Chia sẻ" sao chép liên kết bài viết / bài giao lớp.
import { buildShareUrl, copyTextToClipboard } from '../../../app/content-router.js';
import { h, svgEl } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

function iconShareLink() {
  return svgEl('0 0 24 24', [
    { d: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71' },
    { d: 'M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71' },
  ], { strokeWidth: 2 });
}

// Chọn câu thông báo phù hợp với phạm vi hiển thị của liên kết vừa sao chép
function buildCopiedMessage({ isClassPost, visibility, scope, kind, accessCode }) {
  if (!isClassPost && visibility === 'unlisted' && accessCode) {
    return `Đã sao chép liên kết chia sẻ (Mã: ${accessCode}).`;
  }
  if (isClassPost || scope === 'class') {
    return 'Đã sao chép liên kết bài viết (chỉ thành viên lớp mới xem được).';
  }
  if (scope === 'school') {
    return 'Đã sao chép liên kết bài viết (chỉ thành viên trường mới xem được).';
  }
  return kind === 'quiz' ? 'Đã sao chép liên kết bộ đề.' : 'Đã sao chép liên kết bài viết.';
}

// Tính URL chia sẻ; trả '' nếu không tạo được
function resolveShareUrl({ isClassPost, classPostId, kind, contributionId, visibility, accessCode }) {
  if (isClassPost) return buildShareUrl('class_post', classPostId);
  if (visibility === 'unlisted') return buildShareUrl(kind, contributionId, { accessCode });
  return buildShareUrl(kind, contributionId);
}

/**
 * Tạo nút chia sẻ. Trả null khi bài không đủ điều kiện chia sẻ
 * (riêng tư, chưa xuất bản, đã ẩn, hoặc "không công khai" mà người xem không phải chủ/admin).
 */
export function createShareActionButton({
  contributionId = null,
  classPostId = null,
  kind = 'knowledge',
  visibility = 'scope',
  scope = 'public',
  state = 'active',
  hasPublished = true,
  accessCode = null,
  authorId = null,
  me = null,
} = {}) {
  const isClassPost = Boolean(classPostId);
  if (!isClassPost) {
    if (!contributionId || state !== 'active' || !hasPublished) return null;
    if (visibility === 'private') return null;
  }

  const isOwnOrAdmin = Boolean(me?.isAdmin || (me?.id && authorId && me.id === authorId));
  if (!isClassPost && visibility === 'unlisted') {
    if (!isOwnOrAdmin || !accessCode) return null;
  }

  const shareUrl = resolveShareUrl({ isClassPost, classPostId, kind, contributionId, visibility, accessCode });
  if (!shareUrl) return null;

  return h(
    'button',
    {
      type: 'button',
      className: 'kv-page-share-btn',
      title: 'Chia sẻ liên kết',
      'aria-label': 'Chia sẻ liên kết',
      onClick: async () => {
        const ok = await copyTextToClipboard(shareUrl);
        if (!ok) {
          showToast('Không sao chép được liên kết. Hãy thử lại.');
          return;
        }
        showToast(buildCopiedMessage({ isClassPost, visibility, scope, kind, accessCode }));
      },
    },
    iconShareLink(),
    h('span', { className: 'kv-page-share-label' }, 'Chia sẻ')
  );
}
