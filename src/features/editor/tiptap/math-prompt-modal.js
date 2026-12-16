// src/features/editor/tiptap/math-prompt-modal.js — Hộp thoại kính tối nhập/sửa công thức LaTeX kèm xem trước KaTeX trực tiếp.
import { sanitizeLatex } from '../doc.js';
import { h, clearEl } from '../../../ui/dom.js';
import { openOverlay } from '../../../ui/modal.js';

export function openMathPrompt(displayMode = false, katex = null, { initialLatex = '' } = {}) {
  const startVal = sanitizeLatex(String(initialLatex || '').trim());
  const isEditing = Boolean(startVal);

  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const title = isEditing
      ? displayMode
        ? 'Sửa khối công thức (LaTeX)'
        : 'Sửa công thức inline (LaTeX)'
      : displayMode
        ? 'Chèn khối công thức (LaTeX)'
        : 'Chèn công thức inline (LaTeX)';

    openOverlay({
      title,
      subtitle: 'Ví dụ: \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a} hoặc E = mc^2',
      size: 'narrow',
      onClose: () => done(null),
      renderBody(body, modal) {
        const input = h('textarea', {
          className: 'kv-app-textarea',
          rows: 3,
          placeholder: 'Nhập công thức LaTeX...',
          value: startVal,
        });
        const preview = h('div', { className: 'kv-doc-math-block' });

        const updatePrev = () => {
          clearEl(preview);
          const clean = sanitizeLatex(input.value.trim());
          if (!clean) {
            preview.textContent = 'Xem trước công thức tại đây';
            return;
          }
          try {
            if (katex) {
              katex.render(clean, preview, { throwOnError: false, trust: false, displayMode });
            } else {
              preview.textContent = clean;
            }
          } catch {
            preview.textContent = clean;
          }
        };

        const submit = () => {
          const val = sanitizeLatex(input.value.trim());
          if (!val) {
            input.focus();
            return;
          }
          done(val);
          modal.close();
        };

        input.addEventListener('input', updatePrev);
        input.addEventListener('keydown', (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        });
        updatePrev();

        const cancelBtn = h(
          'button',
          { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
          'Hủy'
        );
        const okBtn = h(
          'button',
          { type: 'button', className: 'kv-app-btn is-primary', onClick: submit },
          isEditing ? 'Cập nhật công thức' : 'Chèn công thức'
        );

        body.appendChild(
          h(
            'div',
            { className: 'kv-app-stack' },
            input,
            preview,
            h('div', { className: 'kv-app-actions-end' }, cancelBtn, okBtn)
          )
        );
        requestAnimationFrame(() => {
          input.focus();
          if (isEditing) input.select();
        });
      },
    });
  });
}
