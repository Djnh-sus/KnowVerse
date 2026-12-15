// src/features/editor/my-post-actions-tab.js — Các tab chỉnh sửa, rút bài và xóa bài trong màn quản lý bài đăng cá nhân.
import { translateError } from '../../app/errors.js';
import { openRevisionEditor } from './editor-modal.js';
import { callWithPasswordConfirm } from './confirm-action.js';
import { h, clearEl } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function openEditorForRevision(item, revisionId, onChanged) {
  openRevisionEditor({
    contributionId: item.id,
    revisionId,
    kind: item.kind,
    title: item.latest?.title || item.title,
    subjectId: item.subject_id || null,
    lessonId: item.lesson_id,
    lessonTitle: item.lessonTitle,
    subjectName: item.subjectName,
    scope: item.scope || 'public',
    visibility: item.visibility || 'scope',
    accessCode: item.access_code || null,
    onSaved: () => onChanged?.(),
    onSubmitted: () => onChanged?.(),
  });
}

/**
 * Dựng tab chỉnh sửa / rút bài / tạo bản mới tương ứng trạng thái bài đăng.
 * @param {{ sb: object, item: object, bodyHost: HTMLElement, ws: object, onChanged?: Function, goBack: Function }} ctx
 */
export function renderMyPostEditTab({ sb, item, bodyHost, onChanged, goBack }) {
  const rev = item.latest;
  const status = item.status;
  clearEl(bodyHost);

  if (status === 'rejected') {
    const editBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary',
        onClick: () => {
          if (rev?.id) openEditorForRevision(item, rev.id, onChanged);
        },
      },
      'Mở trình soạn'
    );
    bodyHost.appendChild(
      h(
        'div',
        { className: 'kv-app-card kv-app-stack' },
        h('h3', { className: 'kv-app-card-title' }, 'Cần chỉnh sửa lại'),
        rev?.review_note
          ? h('div', { className: 'kv-banner-err' }, `Lý do từ chối: ${rev.review_note}`)
          : h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Cập nhật nội dung và gửi duyệt lại.'),
        h('div', { className: 'kv-pill-row' }, editBtn)
      )
    );
    return;
  }

  if (status === 'draft') {
    bodyHost.appendChild(
      h(
        'div',
        { className: 'kv-app-card kv-app-stack' },
        h('h3', { className: 'kv-app-card-title' }, 'Bản nháp'),
        h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Mở trình soạn để hoàn thiện nội dung và gửi duyệt.'),
        h(
          'div',
          { className: 'kv-pill-row' },
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary',
              onClick: () => {
                if (rev?.id) openEditorForRevision(item, rev.id, onChanged);
              },
            },
            'Mở trình soạn'
          )
        )
      )
    );
    return;
  }

  if (status === 'pending') {
    const wdBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary',
        onClick: async () => {
          if (!rev?.id) return;
          wdBtn.disabled = true;
          try {
            const { error } = await sb.rpc('withdraw_revision', { p_revision: rev.id });
            if (error) throw error;
            showToast('Đã rút bài về bản nháp.');
            onChanged?.();
            goBack?.();
          } catch (err) {
            showToast(translateError(err));
            wdBtn.disabled = false;
          }
        },
      },
      'Rút về bản nháp'
    );
    bodyHost.appendChild(
      h(
        'div',
        { className: 'kv-app-card kv-app-stack' },
        h('h3', { className: 'kv-app-card-title' }, 'Đang chờ duyệt'),
        h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Rút bài về bản nháp để chỉnh sửa trước khi gửi duyệt lại.'),
        h('div', { className: 'kv-pill-row' }, wdBtn)
      )
    );
    return;
  }

  // Đã duyệt: tạo bản chỉnh sửa mới trong khi bản đang công bố vẫn giữ nguyên
  const newRevBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary',
      onClick: async () => {
        newRevBtn.disabled = true;
        try {
          const { data: newRevId, error } = await sb.rpc('new_revision_from', {
            p_contribution: item.id,
          });
          if (error) throw error;
          showToast('Đã tạo bản sửa mới.');
          onChanged?.();
          if (newRevId) openEditorForRevision(item, newRevId, onChanged);
        } catch (err) {
          showToast(translateError(err));
        } finally {
          newRevBtn.disabled = false;
        }
      },
    },
    'Tạo bản sửa'
  );

  bodyHost.appendChild(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h3', { className: 'kv-app-card-title' }, 'Tạo bản sửa mới'),
      h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Bản đang hiển thị vẫn giữ nguyên đến khi bản mới được duyệt.'),
      h('div', { className: 'kv-pill-row' }, newRevBtn)
    )
  );
}

/**
 * Dựng tab "Xóa bài" có yêu cầu xác nhận mật khẩu (trừ bài riêng tư).
 * @param {{ sb: object, item: object, bodyHost: HTMLElement, ws: object, onDeleted?: Function, goBack: Function }} ctx
 */
export function renderMyPostDeleteTab({ sb, item, bodyHost, onDeleted, goBack }) {
  clearEl(bodyHost);

  const isPrivate = item.visibility === 'private';
  const descText = isPrivate
    ? 'Xóa vĩnh viễn khỏi tài khoản. Thao tác này không thể hoàn tác.'
    : 'Gỡ bài khỏi danh sách hiển thị. Thao tác này yêu cầu xác nhận mật khẩu.';

  const delBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger',
      onClick: () => {
        openConfirmDialog({
          title: 'Xóa bài viết?',
          message: isPrivate
            ? `Xóa bài riêng tư "${item.title}"?`
            : `Xóa "${item.title}"? Bạn sẽ cần xác nhận mật khẩu.`,
          confirmText: 'Xóa bài',
          danger: true,
          onConfirm: async () => {
            const res = await callWithPasswordConfirm(() =>
              sb.rpc('delete_contribution', { p_contribution: item.id })
            );
            if (res?.cancelled) return false;
            if (res?.error) {
              showToast(translateError(res.error));
              return false;
            }
            showToast('Đã xóa bài viết.');
            window.KV_ADAPTER?.invalidateDataCache?.();
            window.KV_ADAPTER?.reload?.();
            window.KnowVersePortal?.refreshAccountOverlay?.();
            onDeleted?.();
            goBack?.();
            return true;
          },
        });
      },
    },
    'Xóa bài viết'
  );

  bodyHost.appendChild(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h3', { className: 'kv-app-card-title' }, 'Xóa bài viết'),
      h('p', { className: 'kv-app-meta', style: { margin: 0 } }, descText),
      h('div', { className: 'kv-pill-row' }, delBtn)
    )
  );
}
