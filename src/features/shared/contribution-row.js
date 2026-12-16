// src/features/shared/contribution-row.js — Thành phần dòng bài đóng góp & nút "Tải thêm" dùng chung cho Admin, Trường, Lớp và Bài của tôi.
import { translateError } from '../../app/errors.js';
import { openContributionReader, openPublicProfileCard } from '../content/reader-view.js';
import { openQuizRunner } from '../content/quiz-runner.js';
import { callWithPasswordConfirm } from '../editor/confirm-action.js';
import { createFlexHeadRow, createGroupedMetaLines, createMiniAvatar } from '../../ui/list-rows.js';
import { h, formatDateTime } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';
import { getKindLabel, getVisibilityLabel } from './labels.js';

/**
 * Chuẩn hóa thông tin hiển thị cốt lõi từ 1 bản ghi contribution kèm revisions/lessons/profiles.
 * @param {object} c
 * @param {{ subNameMap?: Map<string, string> }} [opts]
 */
export function resolveContributionDisplay(c, { subNameMap } = {}) {
  const revs = Array.isArray(c?.revisions) ? c.revisions : [];
  const pub = revs.find((r) => r.id === c?.published_revision_id) || revs[0] || null;
  const isHidden = c?.state === 'hidden';
  const subId = c?.subject_id || c?.lessons?.subject_id || null;
  const subLabel = (subNameMap && subNameMap.get(subId)) || 'Môn học';
  const subjectCleanName = subLabel.replace(/\s*\(K\d+\)$/, '');
  const lesTitle = c?.lessons?.title || 'Chung của môn';
  const authorName = c?.profiles?.display_name || 'Thành viên';
  const title = pub?.title || 'Chưa đặt tiêu đề';
  return {
    revs,
    pub,
    isHidden,
    subId,
    subLabel,
    subjectCleanName,
    lesTitle,
    authorName,
    title,
  };
}

/**
 * Mở xem 1 bài đóng góp bằng trình làm bài (quiz) hoặc trình đọc (lý thuyết/tóm tắt/artifact).
 */
export function openContributionItem(
  c,
  {
    pub = null,
    subId = null,
    subjectName = 'Môn học',
    lessonTitle = 'Chung của môn',
    quizFallbackTitle = 'Bộ đề',
    onModerated = null,
  } = {}
) {
  const revs = Array.isArray(c?.revisions) ? c.revisions : [];
  const targetRev = pub || revs.find((r) => r.id === c?.published_revision_id) || revs[0];
  if (!targetRev?.id) return;

  if (c.kind === 'quiz') {
    openQuizRunner({
      title: targetRev.title || quizFallbackTitle,
      subjectId: subId || null,
      subjectName,
      lessonTitle,
      lessonId: c.lesson_id,
      mode: 'set',
      contributionId: c.id,
      revisionId: targetRev.id,
    });
    return;
  }

  openContributionReader(
    {
      contribution_id: c.id,
      revision_id: targetRev.id,
      title: targetRev.title,
      kind: c.kind,
      author_id: c.author_id,
    },
    {
      subjectId: subId,
      subjectName,
      lessonTitle,
      kind: c.kind,
      onModerated,
    }
  );
}

/**
 * Dựng 1 dòng bài đóng góp có avatar tác giả, metadata và 3 nút thao tác: Mở xem · Ẩn/Hiện · Xóa.
 * Dùng chung cho Admin Posts, School Posts và Class Contribs.
 */
export function buildModerationContributionRow(
  c,
  {
    sb,
    subNameMap,
    metaParts = null,
    fallbackAvatarChar = 'T',
    quizFallbackTitle = 'Bộ đề',
    deleteDialogTitle = 'Xóa bài viết?',
    deleteDialogMessage = null,
    deleteConfirmText = 'Xóa',
    hideToast = 'Đã ẩn bài viết.',
    showToastText = 'Đã hiện lại bài viết.',
    deleteToast = 'Đã xóa bài viết.',
    onReload = null,
  } = {}
) {
  const info = resolveContributionDisplay(c, { subNameMap });
  const computedMeta =
    typeof metaParts === 'function'
      ? metaParts(info, c)
      : Array.isArray(metaParts)
        ? metaParts
        : [
            getKindLabel(c.kind),
            info.subLabel,
            info.authorName,
            info.isHidden ? 'Đang ẩn' : 'Đang hiện',
          ];

  const openBtn = info.pub?.id
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () =>
            openContributionItem(c, {
              pub: info.pub,
              subId: info.subId,
              subjectName: info.subjectCleanName,
              lessonTitle: info.lesTitle,
              quizFallbackTitle,
              onModerated: onReload,
            }),
        },
        'Mở xem'
      )
    : null;

  const toggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: async () => {
        toggleBtn.disabled = true;
        try {
          const { error } = await sb.rpc('set_contribution_state', {
            p_contribution: c.id,
            p_state: info.isHidden ? 'active' : 'hidden',
          });
          if (error) {
            showToast(translateError(error));
            return;
          }
          showToast(info.isHidden ? showToastText : hideToast);
          onReload?.();
        } finally {
          toggleBtn.disabled = false;
        }
      },
    },
    info.isHidden ? 'Hiện' : 'Ẩn'
  );

  const deleteBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        const msg =
          typeof deleteDialogMessage === 'function'
            ? deleteDialogMessage(info, c)
            : deleteDialogMessage || `Xóa "${info.pub?.title || 'bài viết này'}"?`;
        openConfirmDialog({
          title: deleteDialogTitle,
          message: msg,
          confirmText: deleteConfirmText,
          danger: true,
          onConfirm: async () => {
            const res = await callWithPasswordConfirm(() =>
              sb.rpc('delete_contribution', { p_contribution: c.id })
            );
            if (res?.cancelled) return false;
            if (res?.error) {
              showToast(translateError(res.error));
              return false;
            }
            showToast(deleteToast);
            onReload?.();
            return true;
          },
        });
      },
    },
    'Xóa'
  );

  return h(
    'div',
    { className: 'kv-compact-row is-multi-action', style: { gap: '10px' } },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 0' } },
      createMiniAvatar({
        userId: c.author_id,
        displayName: info.authorName,
        avatarPath: c.profiles?.avatar_path,
        fallbackChar: fallbackAvatarChar,
        onOpenProfile: openPublicProfileCard,
      }),
      h(
        'div',
        { style: { minWidth: 0, flex: 1 } },
        h('div', { className: 'kv-compact-title' }, info.title),
        h(
          'div',
          { className: 'kv-app-meta', style: { margin: 0 } },
          computedMeta.filter(Boolean).join(' · ')
        )
      )
    ),
    h('div', { className: 'kv-pill-row' }, openBtn, toggleBtn, deleteBtn)
  );
}

/**
 * Dựng thẻ 1 bài viết cá nhân dùng trong danh sách "Bài của tôi".
 */
export function buildMyContributionCard(item, { focusContributionId = null, onManage } = {}) {
  const rev = item.latest;
  const showCode = (item.visibility === 'scope' || item.visibility === 'unlisted') && item.access_code;

  const metaNode = createGroupedMetaLines([
    [item.kindLabel || getKindLabel(item.kind), item.subjectName, item.lessonTitle],
    [
      getVisibilityLabel(item.visibility),
      showCode ? `Mã: ${item.access_code}` : '',
      rev ? `Bản v${rev.rev_no}` : '',
      formatDateTime(item.created_at),
    ],
  ]);

  const manageBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => onManage?.(item),
    },
    'Quản lý'
  );

  const cardHead = createFlexHeadRow({
    alignTop: true,
    multiAction: false,
    main: [
      h('h3', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, item.title),
      metaNode,
    ],
    right: [
      h('span', { className: `kv-review-pill ${item.statusClass || ''}` }, item.statusLabel || ''),
      manageBtn,
    ],
  });

  return h(
    'div',
    {
      className: 'kv-app-card kv-app-stack',
      style: focusContributionId === item.id ? { borderColor: 'rgba(255,255,255,0.55)' } : null,
    },
    cardHead,
    rev?.status === 'rejected' && rev.review_note
      ? h('div', { className: 'kv-banner-err' }, `Lý do từ chối: ${rev.review_note}`)
      : null
  );
}

/**
 * Tạo chân danh sách phân trang "Tải thêm" dùng chung (.kv-load-more-row).
 */
export function createLoadMoreRow({
  onLoadMore,
  buttonLabel = 'Tải thêm',
  loadingLabel = 'Đang tải thêm...',
} = {}) {
  const metaEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
  const btn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => onLoadMore?.(),
    },
    buttonLabel
  );
  const row = h('div', { className: 'kv-load-more-row', hidden: true }, metaEl, btn);

  return {
    element: row,
    update({ hasMore = false, loading = false, shownCount = 0, itemLabel = 'mục' } = {}) {
      row.hidden = !hasMore && !loading;
      btn.disabled = Boolean(loading);
      btn.textContent = loading ? loadingLabel : buttonLabel;
      metaEl.textContent = shownCount > 0 ? `Đang hiện ${shownCount} ${itemLabel}` : '';
    },
  };
}
