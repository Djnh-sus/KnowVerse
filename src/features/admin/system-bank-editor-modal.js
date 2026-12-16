// src/features/admin/system-bank-editor-modal.js — Facade trình tạo & sửa bộ đề Ngân hàng hệ thống cho Admin.
import { translateError } from '../../app/errors.js';
import { bindBeforeUnloadGuard } from '../editor/composer/draft-autosave.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';
import { buildLessonOrderIndex } from './system-bank-editor/validator.js';
import { createSystemBankEditorState, hydrateSystemBankEditorState } from './system-bank-editor/state.js';
import { mountSystemBankEditorView } from './system-bank-editor/editor-view.js';
import { saveSystemBankSet } from './system-bank-editor/save-set.js';

/**
 * Mở trình tạo mới hoặc chỉnh sửa 1 bộ đề trong Ngân hàng đề hệ thống.
 * @param {{ sb: object, subject: object, lessons?: Array<object>, setId?: string|null, onSaved?: (info: object) => void }} cfg
 */
export function openSystemBankEditorModal({
  sb,
  subject,
  lessons = [],
  setId = null,
  onSaved = null,
} = {}) {
  if (!sb || !subject?.id) {
    showToast('Cần chọn môn học trước khi mở trình soạn bộ đề.');
    return;
  }

  const isEdit = Boolean(setId);
  const subjectDisplayName = String(subject.full_name || subject.name || 'Môn học').trim();
  const gradeLabel = subject.grade_id ? `Khối ${subject.grade_id}` : '';
  const orderedLessons = [...(Array.isArray(lessons) ? lessons : [])].sort(
    (a, b) => Number(a.sort || 0) - Number(b.sort || 0)
  );
  const lessonOrder = buildLessonOrderIndex(orderedLessons);
  const state = createSystemBankEditorState(orderedLessons);

  openOverlay({
    id: 'kvSystemBankEditorOverlay',
    title: isEdit ? 'Chỉnh sửa bộ đề hệ thống' : 'Thêm bài hệ thống',
    subtitle: [subjectDisplayName, gradeLabel].filter(Boolean).join(' · '),
    size: 'full',
    closeOnBackdrop: false,
    renderBody(body, modal) {
      const cleanups = [];
      let viewCtrl = null;
      const unbindBeforeUnload = bindBeforeUnloadGuard(() => Boolean(state.dirty && !state.savedDone));

      modal.onCleanup(() => {
        unbindBeforeUnload();
        cleanups.splice(0).forEach((fn) => {
          try {
            fn();
          } catch {
            // Bỏ qua
          }
        });
      });

      modal.setBeforeClose(() => {
        if (state.saving) return false;
        if (!state.dirty || state.savedDone) return true;
        openConfirmDialog({
          title: 'Rời khỏi trình soạn bộ đề?',
          message: 'Các thay đổi chưa lưu sẽ bị bỏ qua.',
          confirmText: 'Rời khỏi',
          cancelText: 'Ở lại',
          danger: true,
          onConfirm: () => {
            state.dirty = false;
            viewCtrl?.abortAiIfRunning(true);
            modal.close();
          },
        });
        return false;
      });

      const statusBadge = h('span', { className: 'kv-chip kv-sysbank-stat-chip' }, '0 câu');
      const cancelBtn = h(
        'button',
        { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => modal.requestClose() },
        'Hủy'
      );
      const saveBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () =>
            viewCtrl &&
            saveSystemBankSet({
              sb,
              state,
              subject,
              subjectDisplayName,
              gradeLabel,
              setId,
              isEdit,
              saveBtn,
              getQuizQuestions: viewCtrl.getQuizQuestions,
              getValBannerHost: viewCtrl.getValBannerHost,
              refreshStatusAndValidation: viewCtrl.refreshStatusAndValidation,
              syncHeaderBusyState: viewCtrl.syncHeaderBusyState,
              onSaved,
              onSuccessClose: () => modal.close(),
            }),
        },
        isEdit ? 'Lưu thay đổi' : 'Lưu bài hệ thống'
      );
      modal.setHeaderExtra(statusBadge, cancelBtn, saveBtn);

      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const formHost = h('div', { className: 'kv-app-stack kv-sysbank-editor-host' });
      scrollWrap.appendChild(formHost);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      const mountForm = () => {
        viewCtrl = mountSystemBankEditorView({
          sb, subject, orderedLessons, lessonOrder, state, formHost, scrollWrap, statusBadge, saveBtn, cancelBtn, modal, cleanups,
        });
      };

      if (!isEdit) {
        mountForm();
        requestAnimationFrame(() => viewCtrl?.focusTitle());
        return;
      }

      saveBtn.disabled = true;
      formHost.appendChild(renderStateBox('loading', 'Đang tải bộ đề cần chỉnh sửa...'));
      (async () => {
        try {
          const found = await hydrateSystemBankEditorState(sb, setId, state, orderedLessons);
          if (!found) {
            clearEl(formHost);
            formHost.appendChild(renderStateBox('error', 'Không tìm thấy bộ đề cần sửa.'));
            return;
          }
          await swapLoadingToContent(formHost, () => mountForm());
        } catch (err) {
          clearEl(formHost);
          formHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được bộ đề.')));
        }
      })();
    },
  });
}
