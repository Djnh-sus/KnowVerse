// src/features/editor/composer/revision-helpers.js — Tiện ích hiển thị kiểm tra hợp lệ, tải bản nháp & khung HTML cho trình soạn nâng cao.
import { renderArtifact } from '../doc.js';
import { h, clearEl } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';

export function getRevisionKindLabel(kind) {
  if (kind === 'quiz') return 'Bộ đề luyện tập';
  if (kind === 'artifact') return 'Tệp HTML tương tác';
  if (kind === 'summary') return 'Tóm tắt & Công thức';
  return 'Bài kiến thức';
}

export function renderRevisionValidation(validationBox, res, { quizCtrl, submitBtn, locked = false }) {
  quizCtrl?.setInvalidKeys?.(res.invalidQuestionKeys);
  clearEl(validationBox);
  if (!res.items.length) {
    validationBox.hidden = true;
    submitBtn.disabled = Boolean(locked);
    return res;
  }

  validationBox.hidden = false;
  const errors = res.items.filter((i) => i.severity === 'error');
  const warnings = res.items.filter((i) => i.severity === 'warning');
  submitBtn.disabled = Boolean(locked) || errors.length > 0;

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
          h('button', { type: 'button', className: 'kv-tb-btn', onClick: () => quizCtrl.scrollToQuestion(er.question_key) }, 'Đi tới')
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

export async function fetchRevisionInitialData(sb, revisionId, kind) {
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

export function mountArtifactWorkspace(workspaceEl, { initialHtml, onBodyChange }) {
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
    if (raw.trim()) artifactCleanup = renderArtifact({ html: raw }, previewBox);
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
