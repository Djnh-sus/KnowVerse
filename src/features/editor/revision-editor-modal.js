// src/features/editor/revision-editor-modal.js — Trình soạn thảo nâng cao & sửa bản nháp bài đóng góp.
import { probeSchema05b } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { buildShareUrl, copyTextToClipboard } from '../../app/content-router.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { triggerPushOutbox } from '../../app/push-client.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { sanitizeDoc, renderArtifact } from './doc.js';
import { createContributionOnServer } from './contribution-helpers.js';
import { mountRichEditor } from './tiptap-editor.js';
import { mountQuizBuilder } from './quiz-builder.js';
import { validateContributionDraft } from './validator.js';
import { callWithPasswordConfirm } from './confirm-action.js';
import { renderQuotaStrip, mountQuizAuthorSettings } from './editor-helpers.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function getRevisionKindLabel(kind) {
  if (kind === 'quiz') return 'Bộ đề luyện tập';
  if (kind === 'artifact') return 'Tệp HTML tương tác';
  if (kind === 'summary') return 'Tóm tắt & Công thức';
  return 'Bài kiến thức';
}

function renderRevisionValidation(validationBox, res, { quizCtrl, submitBtn }) {
  quizCtrl?.setInvalidKeys?.(res.invalidQuestionKeys);
  clearEl(validationBox);
  if (!res.items.length) {
    validationBox.hidden = true;
    submitBtn.disabled = false;
    return res;
  }

  validationBox.hidden = false;
  const errors = res.items.filter((i) => i.severity === 'error');
  const warnings = res.items.filter((i) => i.severity === 'warning');
  submitBtn.disabled = errors.length > 0;

  if (errors.length) {
    const box = h('div', { className: 'kv-banner-err kv-app-stack' });
    box.appendChild(h('strong', null, `Cần sửa ${errors.length} lỗi trước khi gửi duyệt:`));
    errors.slice(0, 8).forEach((er) => {
      const line = h(
        'div',
        { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' } },
        h('span', null, `• ${er.message}`)
      );
      if (er.question_key && quizCtrl?.scrollToQuestion) {
        line.appendChild(
          h(
            'button',
            {
              type: 'button',
              className: 'kv-tb-btn',
              onClick: () => quizCtrl.scrollToQuestion(er.question_key),
            },
            'Đi tới'
          )
        );
      }
      box.appendChild(line);
    });
    validationBox.appendChild(box);
  }

  if (warnings.length) {
    const wBox = h('div', { className: 'kv-banner-warn' });
    wBox.textContent = warnings.map((w) => `• ${w.message}`).join('  ');
    validationBox.appendChild(wBox);
  }
  return res;
}

async function fetchRevisionInitialData(sb, revisionId, kind) {
  const { data: revRow } = await sb
    .from('revisions')
    .select('id, title, body, validation')
    .eq('id', revisionId)
    .maybeSingle();

  let qRows = null;
  if (kind === 'quiz') {
    const { data } = await sb
      .from('questions')
      .select('id, question_key, position, qtype, content, options, answer, explain, no_shuffle')
      .eq('revision_id', revisionId)
      .order('position', { ascending: true });
    if (Array.isArray(data) && data.length) qRows = data;
  }
  return { revRow, qRows };
}

function mountArtifactWorkspace(workspaceEl, { initialHtml, onBodyChange }) {
  let artifactCleanup = null;
  const fInput = h('input', { type: 'file', accept: '.html,.htm,text/html', hidden: true });
  const charCount = h('span', { className: 'kv-app-meta' }, `${initialHtml.length}/200.000 ký tự`);
  const htmlArea = h('textarea', {
    className: 'kv-app-textarea',
    rows: 10,
    placeholder: 'Dán mã HTML tương tác (tối đa 200.000 ký tự)...',
    value: initialHtml,
  });
  const previewBox = h('div', { className: 'kv-app-stack' });

  const refreshArtifactPreview = () => {
    const raw = htmlArea.value;
    charCount.textContent = `${raw.length.toLocaleString('vi-VN')}/200.000 ký tự`;
    artifactCleanup?.();
    artifactCleanup = null;
    clearEl(previewBox);
    if (raw.trim()) {
      artifactCleanup = renderArtifact({ html: raw }, previewBox);
    }
    onBodyChange({ html: raw });
  };

  htmlArea.addEventListener('input', refreshArtifactPreview);
  fInput.addEventListener('change', async () => {
    const f = fInput.files?.[0];
    fInput.value = '';
    if (!f) return;
    const txt = await f.text();
    if (txt.length > 200000) {
      showToast('Tệp HTML vượt quá 200.000 ký tự.');
      return;
    }
    htmlArea.value = txt;
    refreshArtifactPreview();
  });

  workspaceEl.append(
    h(
      'div',
      { className: 'kv-lesson-toolbar' },
      h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => fInput.click() }, 'Chọn tệp .html'),
      charCount,
      fInput
    ),
    htmlArea,
    previewBox
  );
  if (initialHtml) refreshArtifactPreview();

  return () => {
    artifactCleanup?.();
    artifactCleanup = null;
  };
}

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

  let activeContributionId = contributionId;
  let activeRevisionId = revisionId;
  let currentTitle = String(title || '');
  let currentBody = kind === 'artifact' ? { html: String(initialBody?.html || '') } : sanitizeDoc(initialBody);
  let currentTimeLimitSec = Number(initialBody?.time_limit_sec) > 0 ? Number(initialBody.time_limit_sec) : 0;
  let currentSessionQuestionCount =
    Number.isInteger(Number(initialBody?.session_question_count)) && Number(initialBody.session_question_count) > 0
      ? Number(initialBody.session_question_count)
      : null;
  let currentTypeQuotas = initialBody?.type_quotas && typeof initialBody.type_quotas === 'object' ? initialBody.type_quotas : null;
  let currentShuffleQuestions = initialBody?.shuffle_questions !== false;
  let currentShuffleOptions = initialBody?.shuffle_options !== false;
  let currentQuestions = Array.isArray(initialQuestions) ? initialQuestions : [];
  let dirty = Boolean(!activeRevisionId);
  let saving = false;
  let submittedDone = false;
  let editorCtrl = null;
  let quizCtrl = null;
  let quizSettingsCtrl = null;
  let artifactCleanup = null;
  let autoSaveTimer = 0;

  openOverlay({
    id: 'kvRevisionEditorOverlay',
    title: `Soạn: ${getRevisionKindLabel(kind)}`,
    subtitle: [subjectName, lessonTitle].filter(Boolean).join(' · '),
    size: 'full',
    closeOnBackdrop: false,
    onClose: () => {
      if (autoSaveTimer) clearInterval(autoSaveTimer);
      artifactCleanup?.();
      artifactCleanup = null;
      quizSettingsCtrl?.destroy?.();
      quizCtrl?.destroy?.();
      editorCtrl?.destroy?.();
    },
    renderBody(body, modal) {
      const quotaBar = h('div', { className: 'kv-quota-bar', hidden: true });
      renderQuotaStrip(quotaBar);

      const statusText = h(
        'span',
        { className: 'kv-app-meta', style: { margin: 0 } },
        activeRevisionId ? 'Sẵn sàng soạn thảo' : 'Chưa lưu nháp lên máy chủ'
      );
      const copyLinkBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          hidden: !activeContributionId,
          onClick: async () => {
            const url = accessCode
              ? buildShareUrl(kind, activeContributionId, { accessCode })
              : buildShareUrl(kind, activeContributionId);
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
        if (dirty && activeRevisionId && !submittedDone) {
          performSave({ silent: true });
        }
        lenisCtrl?.destroy?.();
      });

      if (aiNotice) {
        host.appendChild(
          h(
            'div',
            { className: 'kv-banner-warn' },
            'Nội dung do AI chuyển đổi, hãy kiểm tra lại công thức, chính tả và đáp án trước khi lưu hoặc gửi duyệt.'
          )
        );
      }

      if (Array.isArray(aiWarnings) && aiWarnings.length > 0) {
        const warnBox = h('div', { className: 'kv-banner-warn' });
        warnBox.appendChild(h('strong', null, `Lưu ý khi nhập (${aiWarnings.length}): `));
        warnBox.appendChild(document.createTextNode(aiWarnings.join(' · ')));
        host.appendChild(warnBox);
      }

      const titleInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        maxLength: 200,
        placeholder: 'Tiêu đề bài...',
        value: currentTitle,
        onInput: (e) => {
          currentTitle = e.target.value;
          dirty = true;
          runValidationUI();
        },
      });
      host.appendChild(
        h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Tiêu đề'), titleInput)
      );

      const validationBox = h('div', { className: 'kv-app-stack', hidden: true });
      const workspaceEl = h('div', { className: 'kv-app-stack' });
      host.append(validationBox, workspaceEl);

      function buildQuizRevisionBody() {
        const fixedCount =
          Number.isInteger(Number(currentSessionQuestionCount)) && Number(currentSessionQuestionCount) > 0
            ? Math.min(
                currentQuestions.length > 0 ? currentQuestions.length : 200,
                Math.floor(Number(currentSessionQuestionCount))
              )
            : null;
        return {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: currentTitle.trim() }] }],
          ...(currentTimeLimitSec > 0 ? { time_limit_sec: currentTimeLimitSec } : {}),
          ...(fixedCount ? { session_question_count: fixedCount } : {}),
          ...(fixedCount && currentTypeQuotas ? { type_quotas: currentTypeQuotas } : {}),
          shuffle_questions: Boolean(currentShuffleQuestions),
          shuffle_options: Boolean(currentShuffleOptions),
        };
      }

      function collectAndValidate() {
        if (kind === 'knowledge' || kind === 'summary') {
          currentBody = editorCtrl ? editorCtrl.getJSON() : sanitizeDoc(currentBody);
        } else if (kind === 'quiz') {
          currentQuestions = quizCtrl ? quizCtrl.getQuestions() : currentQuestions;
        }
        return validateContributionDraft({
          kind,
          title: currentTitle,
          body: kind === 'quiz' ? buildQuizRevisionBody() : currentBody,
          questions: currentQuestions,
        });
      }

      function runValidationUI() {
        return renderRevisionValidation(validationBox, collectAndValidate(), { quizCtrl, submitBtn });
      }

      async function ensureCreatedContribution() {
        if (activeContributionId && activeRevisionId) return true;
        if (!lessonId && !subjectId) {
          showToast('Cần chọn môn học trước khi lưu.');
          return false;
        }
        const has05b = await probeSchema05b(sb);
        const row = await createContributionOnServer(sb, {
          subjectId,
          lessonId: lessonId || null,
          kind,
          title: currentTitle.trim() || 'Bản nháp mới',
          scope: scope || 'public',
          classId: scope === 'class' ? classId || null : null,
          visibility: visibility || 'scope',
          has05b,
        });
        activeContributionId = row?.contribution_id;
        activeRevisionId = row?.revision_id;
        if (activeContributionId) copyLinkBtn.hidden = false;
        return Boolean(activeContributionId && activeRevisionId);
      }

      async function performSave({ silent = false } = {}) {
        if (saving) return false;
        const validation = runValidationUI();
        saving = true;
        saveBtn.disabled = true;
        statusText.textContent = 'Đang lưu nháp...';
        try {
          const ok = await ensureCreatedContribution();
          if (!ok) return false;

          const bodyToSave =
            kind === 'quiz'
              ? buildQuizRevisionBody()
              : kind === 'artifact'
                ? { html: String(currentBody?.html || '') }
                : sanitizeDoc(currentBody);

          const { error } = await sb.rpc('save_revision', {
            p_revision: activeRevisionId,
            p_title: currentTitle.trim() || 'Bản nháp chưa đặt tên',
            p_body: bodyToSave,
            p_validation: validation.items,
            p_questions: kind === 'quiz' ? currentQuestions : [],
          });
          if (error) throw error;
          dirty = false;
          const nowStr = new Date().toLocaleTimeString('vi-VN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          });
          statusText.textContent = `Đã lưu lúc ${nowStr}`;
          if (!silent) showToast('Đã lưu bản nháp.');
          onSaved?.({ contributionId: activeContributionId, revisionId: activeRevisionId });
          return true;
        } catch (err) {
          statusText.textContent = 'Lưu nháp thất bại';
          showToast(translateError(err), 4200);
          return false;
        } finally {
          saving = false;
          saveBtn.disabled = false;
        }
      }

      saveBtn.addEventListener('click', () => performSave({ silent: false }));

      submitBtn.addEventListener('click', async () => {
        const validation = runValidationUI();
        if (validation.hasErrors) {
          showToast('Cần sửa hết các lỗi đỏ trước khi gửi duyệt.');
          return;
        }
        submitBtn.disabled = true;
        saveBtn.disabled = true;
        try {
          const saved = await performSave({ silent: true });
          if (!saved) return;

          const res = await callWithPasswordConfirm(() =>
            sb.rpc('submit_revision', { p_revision: activeRevisionId })
          );
          if (res?.cancelled) return;
          if (res?.error) throw res.error;

          submittedDone = true;
          dirty = false;

          const { data: checkRow } = await sb
            .from('contributions')
            .select('id, published_revision_id')
            .eq('id', activeContributionId)
            .maybeSingle();

          const autoApproved = checkRow?.published_revision_id === activeRevisionId;
          if (!autoApproved) {
            triggerMailOutbox();
            triggerPushOutbox();
          }

          const okMsg =
            visibility === 'private'
              ? 'Đã lưu bài ở chế độ riêng tư.'
              : autoApproved && accessCode
                ? `Đã đăng bài (mã chia sẻ: ${accessCode}).`
                : autoApproved
                  ? 'Đã đăng bài thành công.'
                  : 'Đã gửi bài vào hàng đợi duyệt.';
          showToast(okMsg, 3600);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          window.KnowVersePortal?.refreshAccountOverlay?.();
          onSubmitted?.({ contributionId: activeContributionId, revisionId: activeRevisionId, autoApproved });
          modal.close();
        } catch (err) {
          const msg = translateError(err);
          showToast(msg, 4000);
          const rawErr = String(err?.message || err?.code || '');
          if (rawErr.includes('quota_') && window.KV_MY_POSTS?.openModal) {
            validationBox.hidden = false;
            validationBox.appendChild(
              h(
                'div',
                {
                  className: 'kv-banner-warn',
                  style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' },
                },
                h('span', null, msg),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-ghost is-sm',
                    onClick: () => {
                      modal.close(true);
                      window.KV_MY_POSTS.openModal();
                    },
                  },
                  'Mở Bài của tôi'
                )
              )
            );
          }
        } finally {
          saveBtn.disabled = false;
          runValidationUI();
        }
      });

      (async () => {
        try {
          if (activeRevisionId && !initialBody && (!initialQuestions || !initialQuestions.length)) {
            workspaceEl.appendChild(renderStateBox('loading', 'Đang tải nội dung bản nháp...'));
            const { revRow, qRows } = await fetchRevisionInitialData(sb, activeRevisionId, kind);
            if (revRow) {
              currentTitle = revRow.title || currentTitle;
              titleInput.value = currentTitle;
              currentBody = kind === 'artifact' ? { html: revRow.body?.html || '' } : sanitizeDoc(revRow.body);
              if (Number(revRow.body?.time_limit_sec) > 0) {
                currentTimeLimitSec = Number(revRow.body.time_limit_sec);
              }
              if (Number.isInteger(Number(revRow.body?.session_question_count)) && Number(revRow.body.session_question_count) > 0) {
                currentSessionQuestionCount = Number(revRow.body.session_question_count);
              }
              if (revRow.body?.type_quotas && typeof revRow.body.type_quotas === 'object') {
                currentTypeQuotas = revRow.body.type_quotas;
              }
              if (typeof revRow.body?.shuffle_questions === 'boolean') {
                currentShuffleQuestions = revRow.body.shuffle_questions;
              }
              if (typeof revRow.body?.shuffle_options === 'boolean') {
                currentShuffleOptions = revRow.body.shuffle_options;
              }
            }
            if (qRows) currentQuestions = qRows;
            clearEl(workspaceEl);
          }

          if (kind === 'knowledge' || kind === 'summary') {
            editorCtrl = await mountRichEditor(workspaceEl, {
              initialDoc: currentBody,
              onUpdate: (doc) => {
                currentBody = doc;
                dirty = true;
                runValidationUI();
              },
            });
          } else if (kind === 'quiz') {
            const settingsHost = h('div', { className: 'kv-app-stack' });
            const quizHost = h('div', { className: 'kv-app-stack' });
            workspaceEl.append(settingsHost, quizHost);
            quizSettingsCtrl = mountQuizAuthorSettings(settingsHost, {
              timeLimitSec: currentTimeLimitSec,
              sessionQuestionCount: currentSessionQuestionCount,
              typeQuotas: currentTypeQuotas,
              shuffleQuestions: currentShuffleQuestions,
              shuffleOptions: currentShuffleOptions,
              questions: currentQuestions,
              onChange: (cfg) => {
                currentTimeLimitSec = cfg.timeLimitSec;
                currentSessionQuestionCount = cfg.sessionQuestionCount;
                currentTypeQuotas = cfg.typeQuotas;
                currentShuffleQuestions = cfg.shuffleQuestions;
                currentShuffleOptions = cfg.shuffleOptions;
                dirty = true;
                runValidationUI();
              },
            });
            quizCtrl = mountQuizBuilder(quizHost, {
              initialQuestions: currentQuestions,
              onChange: (qs) => {
                currentQuestions = qs;
                dirty = true;
                quizSettingsCtrl?.setQuestionPool(qs);
                runValidationUI();
              },
            });
          } else {
            artifactCleanup = mountArtifactWorkspace(workspaceEl, {
              initialHtml: currentBody?.html || '',
              onBodyChange: (nextBody) => {
                currentBody = nextBody;
                dirty = true;
                runValidationUI();
              },
            });
          }

          runValidationUI();
          lenisCtrl = attachScopedLenis(scrollWrap, host);

          autoSaveTimer = setInterval(() => {
            if (dirty && activeRevisionId && !saving && !submittedDone) {
              performSave({ silent: true });
            }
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
