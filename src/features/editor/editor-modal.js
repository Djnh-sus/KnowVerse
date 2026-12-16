// src/features/editor/editor-modal.js — Facade điều phối trình Tạo & Tải bài mới (Step 1 chọn môn -> Step 2 soạn/tải/AI/xem trước).
import { getMe } from '../../app/session.js';
import { getScope } from '../../app/scope.js';
import { probeSchema05b } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import {
  getActiveShellPageId,
  openShellPage,
  pushShellSubView,
  closeShellPage,
  createShellBackButton,
} from '../../ui/shell/full-page.js';
import { showToast } from '../../ui/toast.js';
import {
  renderQuotaStrip,
  buildLimitPillText,
  fetchLessonChoices,
} from './editor-helpers.js';
import { openRevisionEditor } from './revision-editor-modal.js';
import {
  createComposerState,
  resetDraftIdentityIfMetaChanged,
} from './composer/composer-state.js';
import { bindBeforeUnloadGuard } from './composer/draft-autosave.js';
import { renderStep1Picker } from './composer/step1-picker.js';
import { renderStep2Composer } from './composer/composer-step2-view.js';

export { renderQuotaStrip, openRevisionEditor };

export function openCreateContributionModal(ctx = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) {
    showToast('Bạn cần đăng nhập để đăng bài.');
    return;
  }

  const lockedFromContext = Boolean(
    (ctx.lockSubject && ctx.lockKind && ctx.subjectId) ||
      ctx.editClassPost?.id ||
      (ctx.lockSubject && ctx.subjectId && ctx.teacherAssignMode)
  );
  const initialTitle = ctx.editClassPost?.id
    ? 'Chỉnh sửa bài giao lớp'
    : ctx.teacherAssignMode
      ? `Giao bài · ${ctx.subjectName || 'Lớp học'}`
      : lockedFromContext
        ? `Đăng bài · ${ctx.subjectName || 'Môn học'}`
        : 'Tạo bài mới';

  const isInsideShell = Boolean(getActiveShellPageId());

  const renderComposerInShell = async (shellCtx) => {
    const headerPillHost = h('div', { className: 'kv-pill-row' });
    const titleEl = h('h2', { className: 'kv-shell-subtitle' }, initialTitle);
    const subtitleEl = h('p', { className: 'kv-app-meta kv-composer-shell-sub', hidden: true }, '');

    let composerState = null;
    let dirtyConfirmOpen = false;
    let forceClosing = false;

    const closeView = () => {
      if (isInsideShell) shellCtx.popSubView();
      else closeShellPage();
    };

    const requestCloseView = () => {
      composerState?.flushQuiz?.();
      if (forceClosing || !composerState?.dirty) return true;
      if (dirtyConfirmOpen) return false;
      dirtyConfirmOpen = true;
      openConfirmDialog({
        title: 'Thoát trình đăng bài?',
        message: 'Nội dung chưa lưu sẽ bị mất nếu bạn rời khỏi trang này.',
        confirmText: 'Thoát không lưu',
        cancelText: 'Ở lại',
        danger: true,
      }).then((confirmed) => {
        dirtyConfirmOpen = false;
        if (confirmed) {
          forceClosing = true;
          closeView();
        }
      });
      return false;
    };

    shellCtx.setBeforeClose?.(requestCloseView);

    const topHead = h(
      'div',
      { className: 'kv-composer-shell-head' },
      h('div', { className: 'kv-composer-shell-titles' }, titleEl, subtitleEl),
      h(
        'div',
        { className: 'kv-composer-shell-right' },
        headerPillHost,
        createShellBackButton({
          label: 'Quay về',
          onClick: () => {
            if (requestCloseView()) closeView();
          },
        })
      )
    );

    const host = h('div', { className: 'kv-app-stack' });
    clearEl(shellCtx.host);
    shellCtx.host.append(topHead, host);

    const cleanups = [];
    let abortCtrl = null;
    const runCleanups = () => cleanups.splice(0).forEach((fn) => fn());
    const reattachLenis = () => {
      requestAnimationFrame(() => {
        window.dispatchEvent(new Event('resize'));
      });
    };
    const unbindBeforeUnload = bindBeforeUnloadGuard(() => Boolean(composerState?.dirty && !forceClosing));

    const modal = {
      setTitle(nextTitle, nextSub = '') {
        titleEl.textContent = nextTitle || initialTitle;
        const cleanSub = String(nextSub || '').trim();
        subtitleEl.textContent = cleanSub;
        subtitleEl.hidden = !cleanSub;
      },
      close: () => {
        forceClosing = true;
        closeView();
      },
      requestClose: () => {
        if (requestCloseView()) closeView();
      },
      onCleanup: (fn) => shellCtx.onCleanup(fn),
    };

    shellCtx.onCleanup(() => {
      unbindBeforeUnload();
      abortCtrl?.abort();
      runCleanups();
    });

    try {
      const [has05b, choicesRes, quotaRes] = await Promise.all([
        probeSchema05b(sb),
        fetchLessonChoices(sb, ctx.subjectId, ctx.gradeId, { classId: ctx.classId || ctx.defaultClassId || null }),
        Promise.resolve(sb.rpc('my_quota')).catch(() => ({ data: null })),
      ]);

      const { subjects, lessonsBySubject, allLessonsBySubject, defaultSub, classSubjectMap } = choicesRes;
      const quotaData = quotaRes?.data || null;

      clearEl(headerPillHost);
      headerPillHost.appendChild(
        h('span', { className: 'kv-up-limit-pill', title: 'Hạn mức bài đăng của bạn' }, buildLimitPillText(quotaData))
      );

      if (!subjects.length) {
        host.appendChild(renderStateBox('empty', 'Chưa có môn học nào trên hệ thống.'));
        return;
      }

      const selectedSubject = defaultSub || subjects[0];
      const curScope = getScope();
      const state = createComposerState({ ctx, curScope, quotaData, selectedSubject, lessonsBySubject });
      composerState = state;
      const resetMeta = () => resetDraftIdentityIfMetaChanged(state);

      const openStep1 = () =>
        renderStep1Picker({
          me,
          curScope,
          host,
          scrollWrap: shellCtx.scrollEl,
          modal,
          state,
          subjects,
          allLessonsBySubject,
          cleanups,
          runCleanups,
          resetDraftIdentityIfMetaChanged: resetMeta,
          reattachLenis,
          onContinue: () => openStep2(1),
        });

      const openStep2 = (animDir = 0) =>
        renderStep2Composer({
          sb,
          me,
          ctx,
          curScope,
          has05b,
          lockedFromContext,
          host,
          scrollWrap: shellCtx.scrollEl,
          modal,
          state,
          allLessonsBySubject,
          classSubjectMap,
          cleanups,
          runCleanups,
          resetDraftIdentityIfMetaChanged: resetMeta,
          reattachLenis,
          setAbortCtrl: (ctrl) => {
            abortCtrl = ctrl;
          },
          onBackToStep1: openStep1,
          animDir,
        });

      if (lockedFromContext) openStep2(0);
      else openStep1();
    } catch (err) {
      console.error('[KV_EDITOR] Lỗi mở trình đăng bài:', err);
      clearEl(host);
      host.appendChild(renderStateBox('error', translateError(err)));
    }
  };

  if (isInsideShell) {
    pushShellSubView({
      title: initialTitle,
      hideHeader: true,
      loadLabel: 'Đang chuẩn bị trình đăng bài...',
      render: renderComposerInShell,
    });
    return;
  }

  openShellPage({
    id: 'composer',
    dockKey: 'composer',
    title: initialTitle,
    showTitle: false,
    loadLabel: 'Đang chuẩn bị trình đăng bài...',
    render: renderComposerInShell,
  });
}
