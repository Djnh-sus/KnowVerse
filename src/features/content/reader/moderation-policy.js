// src/features/content/reader/moderation-policy.js — Quyền kiểm duyệt bài viết (ẩn/hiện, xóa) theo vai trò + các nút thao tác tương ứng.
import { translateError } from '../../../app/errors.js';
import { callWithPasswordConfirm } from '../../editor/confirm-action.js';
import { h } from '../../../ui/dom.js';
import { openConfirmDialog } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';

/**
 * Người xem có quyền kiểm duyệt bài này không?
 * Admin: luôn có; bài riêng tư: không ai khác; bài phạm vi trường/lớp: quản lý trường,
 * giáo viên bộ môn của trường, giáo viên chủ nhiệm hoặc giáo viên bộ môn của lớp.
 */
export function canModerateContribution(me, meta) {
  if (!me || !meta) return false;
  if (me.isAdmin) return true;
  if (meta.visibility === 'private') return false;

  const scope = meta.scope || 'public';
  const schoolId = meta.school_id || null;
  const classId = meta.class_id || null;
  const subjectId = meta.subject_id || meta.lessons?.subject_id || null;

  if (scope === 'school' || scope === 'class') {
    if (schoolId && me.managedSchoolIds?.includes(schoolId)) return true;
    if (
      schoolId &&
      subjectId &&
      me.schoolSubjectEntries?.some((e) => e.school_id === schoolId && e.subject_id === subjectId)
    ) {
      return true;
    }
  }
  if (scope === 'class' && classId && Array.isArray(me.classes)) {
    if (me.classes.some((c) => c.class_id === classId && c.my_role === 'homeroom')) return true;
    if (
      subjectId &&
      me.classes.some((c) => c.class_id === classId && c.my_role === 'subject_teacher' && c.subject_id === subjectId)
    ) {
      return true;
    }
  }
  return false;
}

function buildHideToggleButton({ sb, modal, contribMeta, rev, contributionId, onModerated }) {
  return h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        const nextHidden = contribMeta.state !== 'hidden';
        openConfirmDialog({
          title: nextHidden ? 'Ẩn bài viết này?' : 'Hiện lại bài viết này?',
          message: nextHidden
            ? `Ẩn "${rev.title || 'bài viết này'}" khỏi danh sách hiển thị?`
            : `Hiện lại "${rev.title || 'bài viết này'}" cho người học?`,
          confirmText: nextHidden ? 'Ẩn bài' : 'Hiện lại',
          danger: nextHidden,
          onConfirm: async () => {
            const { error: sErr } = await sb.rpc('set_contribution_state', {
              p_contribution: contributionId,
              p_state: nextHidden ? 'hidden' : 'active',
            });
            if (sErr) {
              showToast(translateError(sErr));
              return false;
            }
            showToast(nextHidden ? 'Đã ẩn bài viết.' : 'Đã hiện lại bài viết.');
            onModerated?.();
            modal.close();
            return true;
          },
        });
      },
    },
    contribMeta.state === 'hidden' ? 'Hiện lại' : 'Ẩn bài'
  );
}

function buildDeleteButton({ sb, modal, rev, contributionId, onModerated }) {
  return h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: 'Xóa bài viết này?',
          message: `Xóa "${rev.title || 'bài viết này'}" khỏi phạm vi quản lý? Thao tác không thể hoàn tác.`,
          confirmText: 'Xóa bài',
          danger: true,
          onConfirm: async () => {
            const res = await callWithPasswordConfirm(() =>
              sb.rpc('delete_contribution', { p_contribution: contributionId })
            );
            if (res?.cancelled) return false;
            if (res?.error) {
              showToast(translateError(res.error));
              return false;
            }
            showToast('Đã xóa bài viết.');
            onModerated?.();
            modal.close();
            return true;
          },
        });
      },
    },
    'Xóa bài'
  );
}

/**
 * Dựng nút Ẩn/Hiện và Xóa cho người có quyền kiểm duyệt (không phải tác giả bài).
 * @returns {{ modHideBtn: HTMLElement|null, modDelBtn: HTMLElement|null }}
 */
export function buildModerationButtons({ sb, modal, me, contribMeta, rev, contributionId, subjectId, authorId, onModerated }) {
  const isOwnPost = Boolean(me?.id && authorId && me.id === authorId);
  const canMod =
    Boolean(contributionId && contribMeta && !isOwnPost) &&
    canModerateContribution(me, {
      ...contribMeta,
      subject_id: subjectId || contribMeta.subject_id || contribMeta.lessons?.subject_id || null,
    });

  if (!canMod) return { modHideBtn: null, modDelBtn: null };
  return {
    modHideBtn: buildHideToggleButton({ sb, modal, contribMeta, rev, contributionId, onModerated }),
    modDelBtn: buildDeleteButton({ sb, modal, rev, contributionId, onModerated }),
  };
}
