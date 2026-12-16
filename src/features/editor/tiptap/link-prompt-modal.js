// src/features/editor/tiptap/link-prompt-modal.js — Hộp thoại kính tối chèn / sửa / gỡ liên kết HTTP(S) an toàn.
import { isSafeHttpUrl } from '../doc.js';
import { h } from '../../../ui/dom.js';
import { openOverlay } from '../../../ui/modal.js';

/**
 * Mở hộp thoại nhập liên kết.
 * @returns {Promise<string | null>} URL an toàn để gắn, '' để gỡ liên kết, hoặc null nếu hủy.
 */
export function openLinkPrompt({ initialHref = '' } = {}) {
  const startHref = String(initialHref || '').trim();
  const isEditing = Boolean(startHref);

  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    openOverlay({
      title: isEditing ? 'Chỉnh sửa liên kết' : 'Chèn liên kết',
      subtitle: 'Chỉ hỗ trợ đường dẫn an toàn bắt đầu bằng http:// hoặc https://',
      size: 'narrow',
      onClose: () => done(null),
      renderBody(body, modal) {
        const input = h('input', {
          type: 'url',
          className: 'kv-app-input',
          placeholder: 'https://example.com',
          value: startHref,
          'aria-label': 'Đường dẫn liên kết',
        });
        const errEl = h('p', { className: 'kv-app-err', hidden: true, style: { margin: 0 } }, '');

        const showError = (msg) => {
          errEl.textContent = msg;
          errEl.hidden = false;
          input.focus();
        };

        const submit = () => {
          const raw = input.value.trim();
          if (!raw) {
            if (isEditing) {
              done('');
              modal.close();
              return;
            }
            showError('Chưa nhập đường dẫn liên kết (http:// hoặc https://).');
            return;
          }
          const safeHref = isSafeHttpUrl(raw);
          if (!safeHref) {
            showError('Chỉ chấp nhận liên kết hợp lệ bắt đầu bằng http:// hoặc https://.');
            return;
          }
          done(safeHref);
          modal.close();
        };

        input.addEventListener('input', () => {
          errEl.hidden = true;
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        });

        const removeBtn = isEditing
          ? h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-danger is-ghost',
                style: { marginRight: 'auto' },
                onClick: () => {
                  done('');
                  modal.close();
                },
              },
              'Gỡ liên kết'
            )
          : null;
        const cancelBtn = h(
          'button',
          { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
          'Hủy'
        );
        const okBtn = h(
          'button',
          { type: 'button', className: 'kv-app-btn is-primary', onClick: submit },
          isEditing ? 'Cập nhật' : 'Chèn liên kết'
        );

        body.appendChild(
          h(
            'div',
            { className: 'kv-app-stack' },
            input,
            errEl,
            h('div', { className: 'kv-app-actions-end' }, removeBtn, cancelBtn, okBtn)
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
