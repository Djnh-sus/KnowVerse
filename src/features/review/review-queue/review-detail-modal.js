// src/features/review/review-queue/review-detail-modal.js — Xem trước chi tiết bài chờ duyệt (giữ trọn rich-doc Đ/S KaTeX) + Duyệt / Từ chối / Đổi người duyệt.
import { translateError } from '../../../app/errors.js';
import { triggerMailOutbox } from '../../../app/mail-trigger.js';
import { triggerPushOutbox } from '../../../app/push-client.js';
import { renderDoc } from '../../editor/doc.js';
import { getKindLabel, getScopeLabel } from '../../shared/labels.js';
import { renderQuizPreviewList } from '../../shared/quiz-preview-list.js';
import { renderTabErrorBox } from '../../../ui/async-tab-controller.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';
import { openReassignDialog } from './review-reassign-modal.js';

export function openReviewDetailModal(item, { me, onReviewed } = {}) {
  const sb = window.KV_SB;
  if (!sb || !item) return;

  const canReassign = Boolean(me?.isAdmin || me?.canManageSchool);

  openOverlay({
    title: item.title || 'Xem trước bài chờ duyệt',
    subtitle: [
      getKindLabel(item.kind),
      item.subject_name,
      item.lesson_title || 'Chung của môn',
      `Tác giả: ${item.author_name || 'Ẩn danh'}`,
      getScopeLabel(item.scope || 'public', { long: true }),
    ]
      .filter(Boolean)
      .join(' · '),
    size: 'full',
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const previewHost = h('div', { className: 'kv-manage-detail-host' });
      scrollWrap.appendChild(previewHost);
      stage.appendChild(scrollWrap);

      const actionBar = h('div', { className: 'kv-reader-rating-bar' });
      body.append(stage, actionBar);

      let closed = false;
      let lenisCtrl = null;
      modal.onCleanup(() => {
        closed = true;
        lenisCtrl?.destroy?.();
      });

      async function loadPreview() {
        lenisCtrl?.destroy?.();
        lenisCtrl = null;
        clearEl(previewHost);
        previewHost.appendChild(renderStateBox('loading', 'Đang tải nội dung bài gửi duyệt...'));

        try {
          const { data: rev, error } = await sb
            .from('revisions')
            .select('id, title, body, validation, has_errors, rev_no')
            .eq('id', item.revision_id)
            .maybeSingle();
          if (closed) return;
          if (error) throw error;
          if (!rev) throw new Error('not_found');

          clearEl(previewHost);

          if (item.is_edit) {
            previewHost.appendChild(
              h('div', { className: 'kv-banner-warn' }, `Đây là bản chỉnh sửa (v${rev.rev_no}) của bài đã duyệt trước đó.`)
            );
          }

          if (rev.has_errors) {
            const errs = Array.isArray(rev.validation)
              ? rev.validation.filter((v) => v.severity === 'error').map((v) => v.message)
              : [];
            previewHost.appendChild(
              h(
                'div',
                { className: 'kv-banner-err' },
                errs.length
                  ? `Bài có lỗi kiểm tra: ${errs.join(' · ')}`
                  : 'Bài đang có lỗi cần kiểm tra kỹ trước khi duyệt.'
              )
            );
          }

          if (item.kind === 'quiz') {
            const { data: qRows, error: qErr } = await sb
              .from('questions')
              .select('id, question_key, position, qtype, content, options, answer, explain, valid, hidden')
              .eq('revision_id', item.revision_id)
              .order('position', { ascending: true });
            if (closed) return;
            if (qErr) throw qErr;
            renderQuizPreviewList(previewHost, qRows || [], {
              sb,
              variant: 'review',
              showValidityPill: true,
              emptyText: 'Bộ đề chưa có câu hỏi nào.',
            });
          } else {
            const artBox = h('div', { className: 'kv-reader-article' });
            renderDoc(rev.body, artBox, { kind: item.kind, sb });
            previewHost.appendChild(artBox);
          }

          lenisCtrl = attachScopedLenis(scrollWrap, previewHost);
        } catch (err) {
          if (closed) return;
          clearEl(previewHost);
          previewHost.appendChild(
            renderTabErrorBox({
              title: 'Không tải được nội dung bài gửi duyệt',
              message: translateError(err),
              onRetry: () => loadPreview(),
            })
          );
        }
      }

      loadPreview();

      const approveBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          onClick: async () => {
            approveBtn.disabled = true;
            rejectBtn.disabled = true;
            try {
              const { error } = await sb.rpc('review_revision', {
                p_revision: item.revision_id,
                p_approve: true,
                p_note: null,
              });
              if (error) throw error;
              triggerMailOutbox();
              triggerPushOutbox();
              showToast('Đã duyệt bài thành công!');
              modal.close();
              onReviewed?.();
            } catch (err) {
              showToast(translateError(err));
              approveBtn.disabled = false;
              rejectBtn.disabled = false;
            }
          },
        },
        'Duyệt bài'
      );

      const rejectBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-danger',
          onClick: () => {
            openConfirmDialog({
              title: 'Từ chối bài đóng góp',
              message: `Ghi rõ lý do để tác giả "${item.author_name || 'Thành viên'}" sửa và gửi lại:`,
              confirmText: 'Xác nhận từ chối',
              danger: true,
              inputLabel: 'Lý do từ chối (bắt buộc)',
              inputPlaceholder: 'Ví dụ: Sai công thức câu 3, thiếu dẫn chứng lý thuyết...',
              inputRequired: true,
              onConfirm: async (note) => {
                const { error } = await sb.rpc('review_revision', {
                  p_revision: item.revision_id,
                  p_approve: false,
                  p_note: note,
                });
                if (error) {
                  showToast(translateError(error));
                  return false;
                }
                triggerMailOutbox();
                triggerPushOutbox();
                showToast('Đã từ chối bài và gửi lý do tới tác giả.');
                modal.close();
                onReviewed?.();
                return true;
              },
            });
          },
        },
        'Từ chối'
      );

      const leftSide = h('div', { className: 'kv-pill-row' });
      if (canReassign) {
        leftSide.appendChild(
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => openReassignDialog(item, () => onReviewed?.()),
            },
            'Đổi người duyệt'
          )
        );
      }

      actionBar.append(leftSide, h('div', { className: 'kv-pill-row' }, rejectBtn, approveBtn));
    },
  });
}
