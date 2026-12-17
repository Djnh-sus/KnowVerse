// src/features/admin/system-bank-manage/system-bank-edit-tab.js — Tab "Chỉnh sửa" nhúng trực tiếp biểu mẫu bộ đề hệ thống.
import { translateError } from '../../../app/errors.js';
import { buildLessonOrderIndex } from '../system-bank-editor/validator.js';
import { createSystemBankEditorState, hydrateSystemBankEditorState } from '../system-bank-editor/state.js';
import { mountSystemBankEditorView } from '../system-bank-editor/editor-view.js';
import { saveSystemBankSet } from '../system-bank-editor/save-set.js';
import { renderTabErrorBox } from '../../../ui/async-tab-controller.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../../ui/dom.js';

/**
 * Dựng tab "Chỉnh sửa" nhúng thẳng trong khung 2 cột .kv-mws (không mở modal chồng modal).
 */
export function renderSystemBankEditTab({
  sb,
  ws,
  bodyHost,
  setId,
  subject,
  subjectDisplayName,
  gradeLabel,
  orderedLessons,
  onSaved,
}) {
  let cancelled = false;
  let viewCtrl = null;
  const cleanups = [];
  const lessonOrder = buildLessonOrderIndex(orderedLessons);
  const state = createSystemBankEditorState(orderedLessons);

  ws.setTopBar({ title: 'Chỉnh sửa bộ đề' });

  const statusBadge = h('span', { className: 'kv-chip kv-sysbank-stat-chip' }, '0 câu');
  const saveBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      disabled: true,
      onClick: () => {
        if (!viewCtrl) return;
        saveSystemBankSet({
          sb,
          state,
          subject,
          subjectDisplayName,
          gradeLabel,
          setId,
          isEdit: true,
          saveBtn,
          getQuizQuestions: viewCtrl.getQuizQuestions,
          getValBannerHost: viewCtrl.getValBannerHost,
          refreshStatusAndValidation: viewCtrl.refreshStatusAndValidation,
          syncHeaderBusyState: viewCtrl.syncHeaderBusyState,
          onSaved: (info) => {
            state.savedDone = false;
            onSaved?.({
              ...info,
              title: state.title.trim(),
              description: state.description.trim(),
            });
          },
          onSuccessClose: null,
        });
      },
    },
    'Lưu thay đổi'
  );

  const actionBar = h(
    'div',
    { className: 'kv-sysbank-inline-bar' },
    h('div', { className: 'kv-sysbank-inline-bar-left' }, statusBadge),
    h('div', { className: 'kv-sysbank-inline-bar-right' }, saveBtn)
  );
  const formHost = h('div', { className: 'kv-app-stack kv-sysbank-editor-host' });

  async function runHydrate() {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải bộ đề để chỉnh sửa...'));

    try {
      const found = await hydrateSystemBankEditorState(sb, setId, state, orderedLessons);
      if (cancelled) return;
      if (!found) {
        clearEl(bodyHost);
        bodyHost.appendChild(renderStateBox('error', 'Không tìm thấy bộ đề cần chỉnh sửa.'));
        return;
      }

      await swapLoadingToContent(bodyHost, () => {
        if (cancelled) return;
        bodyHost.append(actionBar, formHost);
        viewCtrl = mountSystemBankEditorView({
          sb,
          subject,
          orderedLessons,
          lessonOrder,
          state,
          formHost,
          scrollWrap: ws.scrollWrap,
          attachLenis: false,
          statusBadge,
          saveBtn,
          cancelBtn: null,
          modal: null,
          cleanups,
        });
      });
    } catch (err) {
      if (cancelled) return;
      clearEl(bodyHost);
      bodyHost.appendChild(
        renderTabErrorBox({
          title: 'Không tải được trình chỉnh sửa',
          message: translateError(err, 'Không tải được dữ liệu bộ đề. Thử lại sau.'),
          onRetry: () => runHydrate(),
        })
      );
    }
  }

  runHydrate();

  return {
    isDirty: () => Boolean(state.dirty && !state.savedDone),
    isSaving: () => Boolean(state.saving),
    clearDirty: () => {
      state.dirty = false;
    },
    abortAi: () => {
      viewCtrl?.abortAiIfRunning?.(true);
    },
    destroy: () => {
      cancelled = true;
      cleanups.splice(0).forEach((fn) => {
        try {
          fn();
        } catch {
          // Bỏ qua
        }
      });
      viewCtrl = null;
    },
  };
}
