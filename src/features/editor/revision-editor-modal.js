// src/features/editor/revision-editor-modal.js — Trình soạn thảo nâng cao & sửa bản nháp bài đóng góp.
import { probeSchema05b } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { buildShareUrl, copyTextToClipboard } from '../../app/content-router.js';
import { sanitizeDoc } from './doc.js';
import { createContributionOnServer } from './contribution-helpers.js';
import { mountRichEditor } from './tiptap-editor.js';
import { mountQuizBuilder } from './quiz-builder.js';
import { validateContributionDraft } from './validator.js';
import { renderQuotaStrip, mountQuizAuthorSettings } from './editor-helpers.js';
import { buildQuizBodyPayload, submitRevisionFlow } from './composer/submit-flow.js';
import { bindBeforeUnloadGuard } from './composer/draft-autosave.js';
import {
  getRevisionKindLabel,
  renderRevisionValidation,
  fetchRevisionInitialData,
  mountArtifactWorkspace,
} from './composer/revision-helpers.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

export function openRevisionEditor({
  contributionId = null,
  revisionId = null,
  kind = 'knowledge',
  title = '',
  subjectId = null,
  lessonId = null,
  lessonTitle = '',
  subjectName = '',
  scope = 'public',
  classId = null,
  visibility = 'scope',
  accessCode = null,
  initialBody = null,
  initialQuestions = [],
  aiNotice = false,
  aiWarnings = [],
  onSaved = null,
  onSubmitted = null,
}) {
  const sb = window.KV_SB;
  if (!sb) return;

  const st = {
    contributionId,
    revisionId,
    title: String(title || ''),
    body: kind === 'artifact' ? { html: String(initialBody?.html || '') } : sanitizeDoc(initialBody),
    timeLimitSec: Number(initialBody?.time_limit_sec) > 0 ? Number(initialBody.time_limit_sec) : 0,
    sessionQuestionCount:
      Number.isInteger(Number(initialBody?.session_question_count)) && Number(initialBody.session_question_count) > 0
        ? Number(initialBody.session_question_count)
        : null,
    typeQuotas: initialBody?.type_quotas && typeof initialBody.type_quotas === 'object' ? initialBody.type_quotas : null,
    shuffleQuestions: initialBody?.shuffle_questions !== false,
    shuffleOptions: initialBody?.shuffle_options !== false,
    questions: Array.isArray(initialQuestions) ? initialQuestions : [],
    dirty: Boolean(!revisionId),
    saving: false,
    submitting: false,
    submittedDone: false,
  };

  let editorCtrl = null;
  let quizCtrl = null;
  let quizSettingsCtrl = null;
  let artifactCleanup = null;
  let autoSaveTimer = 0;
  let unbindBeforeUnload = null;

  openOverlay({
    id: 'kvRevisionEditorOverlay',
    title: `Soạn: ${getRevisionKindLabel(kind)}`,
    subtitle: [subjectName, lessonTitle].filter(Boolean).join(' · '),
    size: 'full',
    closeOnBackdrop: false,
    onClose: () => {
      if (autoSaveTimer) clearInterval(autoSaveTimer);
      unbindBeforeUnload?.();
      unbindBeforeUnload = null;
      artifactCleanup?.();
      artifactCleanup = null;
      quizSettingsCtrl?.destroy?.();
      quizCtrl?.destroy?.();
      editorCtrl?.destroy?.();
    },
    renderBody(body, modal) {
      unbindBeforeUnload = bindBeforeUnloadGuard(() => Boolean(st.dirty && !st.submittedDone));
      const quotaBar = h('div', { className: 'kv-quota-bar', hidden: true });
      renderQuotaStrip(quotaBar);

      const statusText = h(
        'span',
        { className: 'kv-app-meta', style: { margin: 0 } },
        st.revisionId ? 'Sẵn sàng soạn thảo' : 'Chưa lưu nháp lên máy chủ'
      );
      const copyLinkBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          hidden: !st.contributionId,
          onClick: async () => {
            const url = accessCode
              ? buildShareUrl(kind, st.contributionId, { accessCode })
              : buildShareUrl(kind, st.contributionId);
            const ok = await copyTextToClipboard(url);
            showToast(ok ? 'Đã sao chép liên kết bài viết.' : 'Không sao chép được liên kết. Hãy thử lại.');
          },
        },
        'Sao chép liên kết'
      );
      const saveBtn = h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm' }, 'Lưu nháp');
      const submitBtn = h(
        'button',
        { type: 'button', className: 'kv-app-btn is-primary is-sm' },
        visibility === 'private' ? 'Lưu và dùng ngay' : 'Gửi duyệt'
      );

      const topBar = h(
        'div',
        { className: 'kv-lesson-toolbar is-editor-topbar' },
        h('div', { className: 'kv-pill-row' }, statusText),
        h('div', { className: 'kv-pill-row' }, copyLinkBtn, saveBtn, submitBtn)
      );
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      body.append(quotaBar, topBar, scrollWrap);

      let lenisCtrl = null;
      modal.onCleanup(() => {
        if (autoSaveTimer) clearInterval(autoSaveTimer);
        unbindBeforeUnload?.();
        unbindBeforeUnload = null;
        quizCtrl?.flush?.();
        if (st.dirty && st.revisionId && !st.submittedDone && !st.submitting) performSave({ silent: true });
        lenisCtrl?.destroy?.();
      });

      if (aiNotice) {
        host.appendChild(
          h('div', { className: 'kv-banner-warn' }, 'Nội dung do AI chuyển đổi, hãy kiểm tra lại công thức, chính tả và đáp án trước khi lưu hoặc gửi duyệt.')
        );
      }
      if (Array.isArray(aiWarnings) && aiWarnings.length > 0) {
        const warnBox = h('div', { className: 'kv-banner-warn' });
        warnBox.append(h('strong', null, `Lưu ý khi nhập (${aiWarnings.length}): `), document.createTextNode(aiWarnings.join(' · ')));
        host.appendChild(warnBox);
      }

      const titleInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        maxLength: 200,
        placeholder: 'Tiêu đề bài...',
        value: st.title,
        onInput: (e) => {
          st.title = e.target.value;
          st.dirty = true;
          runValidationUI();
        },
      });
      const validationBox = h('div', { className: 'kv-app-stack', hidden: true });
      const workspaceEl = h('div', { className: 'kv-app-stack' });
      host.append(
        h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Tiêu đề'), titleInput),
        validationBox,
        workspaceEl
      );

      const buildQuizBody = () =>
        buildQuizBodyPayload({
          title: st.title,
          questions: st.questions,
          timeLimitSec: st.timeLimitSec,
          sessionQuestionCount: st.sessionQuestionCount,
          typeQuotas: st.typeQuotas,
          shuffleQuestions: st.shuffleQuestions,
          shuffleOptions: st.shuffleOptions,
          fallbackTitle: '',
        });

      const runValidationUI = () => {
        if (kind === 'knowledge' || kind === 'summary') st.body = editorCtrl ? editorCtrl.getJSON() : sanitizeDoc(st.body);
        else if (kind === 'quiz') st.questions = quizCtrl ? quizCtrl.getQuestions() : st.questions;
        const val = validateContributionDraft({
          kind,
          title: st.title,
          body: kind === 'quiz' ? buildQuizBody() : st.body,
          questions: st.questions,
        });
        return renderRevisionValidation(validationBox, val, { quizCtrl, submitBtn, locked: st.submitting });
      };

      async function performSave({ silent = false, keepLocked = false } = {}) {
        if (st.saving || (st.submitting && !keepLocked)) return false;
        const validation = runValidationUI();
        st.saving = true;
        saveBtn.disabled = true;
        statusText.textContent = 'Đang lưu nháp...';
        try {
          if (!st.contributionId || !st.revisionId) {
            if (!lessonId && !subjectId) {
              showToast('Cần chọn môn học trước khi lưu.');
              return false;
            }
            const has05b = await probeSchema05b(sb);
            const row = await createContributionOnServer(sb, {
              subjectId,
              lessonId: lessonId || null,
              kind,
              title: st.title.trim() || 'Bản nháp mới',
              scope: scope || 'public',
              classId: scope === 'class' ? classId || null : null,
              visibility: visibility || 'scope',
              has05b,
            });
            st.contributionId = row?.contribution_id;
            st.revisionId = row?.revision_id;
            if (st.contributionId) copyLinkBtn.hidden = false;
            if (!st.contributionId || !st.revisionId) return false;
          }

          const bodyToSave =
            kind === 'quiz' ? buildQuizBody() : kind === 'artifact' ? { html: String(st.body?.html || '') } : sanitizeDoc(st.body);
          const { error } = await sb.rpc('save_revision', {
            p_revision: st.revisionId,
            p_title: st.title.trim() || 'Bản nháp chưa đặt tên',
            p_body: bodyToSave,
            p_validation: validation.items,
            p_questions: kind === 'quiz' ? st.questions : [],
          });
          if (error) throw error;
          st.dirty = false;
          statusText.textContent = `Đã lưu lúc ${new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
          if (!silent) showToast('Đã lưu bản nháp.');
          onSaved?.({ contributionId: st.contributionId, revisionId: st.revisionId });
          return true;
        } catch (err) {
          statusText.textContent = 'Lưu nháp thất bại';
          showToast(translateError(err), 4200);
          return false;
        } finally {
          st.saving = false;
          if (!keepLocked && !st.submitting) saveBtn.disabled = false;
        }
      }

      saveBtn.addEventListener('click', () => performSave({ silent: false }));
      submitBtn.addEventListener('click', async () => {
        if (st.submitting) return;
        if (runValidationUI().hasErrors) {
          showToast('Cần sửa hết các lỗi đỏ trước khi gửi duyệt.');
          return;
        }
        st.submitting = true;
        submitBtn.disabled = true;
        saveBtn.disabled = true;
        try {
          const saved = await performSave({ silent: true, keepLocked: true });
          if (!saved) return;
          const res = await submitRevisionFlow({ sb, revisionId: st.revisionId, contributionId: st.contributionId, visibility, accessCode });
          if (res.cancelled) return;
          st.submittedDone = true;
          st.dirty = false;
          const okMsg =
            visibility === 'private'
              ? 'Đã lưu bài ở chế độ riêng tư.'
              : res.autoApproved && res.accessCode
                ? `Đã đăng bài (mã chia sẻ: ${res.accessCode}).`
                : res.autoApproved
                  ? 'Đã đăng bài thành công.'
                  : 'Đã gửi bài vào hàng đợi duyệt.';
          showToast(okMsg, 3600);
          onSubmitted?.({ contributionId: st.contributionId, revisionId: st.revisionId, autoApproved: res.autoApproved });
          modal.close();
        } catch (err) {
          const msg = translateError(err);
          showToast(msg, 4000);
          if (String(err?.message || err?.code || '').includes('quota_') && window.KV_MY_POSTS?.openModal) {
            validationBox.hidden = false;
            validationBox.appendChild(
              h(
                'div',
                { className: 'kv-banner-warn', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
                h('span', null, msg),
                h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => { modal.close(true); window.KV_MY_POSTS.openModal(); } }, 'Mở Bài của tôi')
              )
            );
          }
        } finally {
          st.submitting = false;
          saveBtn.disabled = false;
          runValidationUI();
        }
      });

      (async () => {
        try {
          if (st.revisionId && !initialBody && (!initialQuestions || !initialQuestions.length)) {
            workspaceEl.appendChild(renderStateBox('loading', 'Đang tải nội dung bản nháp...'));
            const { revRow, qRows } = await fetchRevisionInitialData(sb, st.revisionId, kind);
            if (revRow) {
              st.title = revRow.title || st.title;
              titleInput.value = st.title;
              st.body = kind === 'artifact' ? { html: revRow.body?.html || '' } : sanitizeDoc(revRow.body);
              if (Number(revRow.body?.time_limit_sec) > 0) st.timeLimitSec = Number(revRow.body.time_limit_sec);
              if (Number.isInteger(Number(revRow.body?.session_question_count)) && Number(revRow.body.session_question_count) > 0) {
                st.sessionQuestionCount = Number(revRow.body.session_question_count);
              }
              if (revRow.body?.type_quotas && typeof revRow.body.type_quotas === 'object') st.typeQuotas = revRow.body.type_quotas;
              if (typeof revRow.body?.shuffle_questions === 'boolean') st.shuffleQuestions = revRow.body.shuffle_questions;
              if (typeof revRow.body?.shuffle_options === 'boolean') st.shuffleOptions = revRow.body.shuffle_options;
            }
            if (qRows) st.questions = qRows;
            clearEl(workspaceEl);
          }

          if (kind === 'knowledge' || kind === 'summary') {
            editorCtrl = await mountRichEditor(workspaceEl, {
              initialDoc: st.body,
              onUpdate: (doc) => { st.body = doc; st.dirty = true; runValidationUI(); },
            });
          } else if (kind === 'quiz') {
            const settingsHost = h('div', { className: 'kv-app-stack' });
            const quizHost = h('div', { className: 'kv-app-stack' });
            workspaceEl.append(settingsHost, quizHost);
            quizSettingsCtrl = mountQuizAuthorSettings(settingsHost, {
              timeLimitSec: st.timeLimitSec,
              sessionQuestionCount: st.sessionQuestionCount,
              typeQuotas: st.typeQuotas,
              shuffleQuestions: st.shuffleQuestions,
              shuffleOptions: st.shuffleOptions,
              questions: st.questions,
              onChange: (cfg) => { Object.assign(st, cfg); st.dirty = true; runValidationUI(); },
            });
            quizCtrl = mountQuizBuilder(quizHost, {
              initialQuestions: st.questions,
              onChange: (qs) => { st.questions = qs; st.dirty = true; quizSettingsCtrl?.setQuestionPool(qs); runValidationUI(); },
            });
          } else {
            artifactCleanup = mountArtifactWorkspace(workspaceEl, {
              initialHtml: st.body?.html || '',
              onBodyChange: (nextBody) => { st.body = nextBody; st.dirty = true; runValidationUI(); },
            });
          }

          runValidationUI();
          lenisCtrl = attachScopedLenis(scrollWrap, host);
          autoSaveTimer = setInterval(() => {
            if (st.dirty && st.revisionId && !st.saving && !st.submitting && !st.submittedDone) performSave({ silent: true });
          }, 30000);
        } catch (err) {
          console.error('[KV_EDITOR] Lỗi tải bản nháp:', err);
          clearEl(workspaceEl);
          workspaceEl.appendChild(renderStateBox('error', translateError(err)));
        }
      })();
    },
  });
}
