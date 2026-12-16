// src/features/content/code-entry-view.js — Thẻ kính tối cân đối ở giữa màn hình cho "Mở bài bằng mã" và mở liên kết chia sẻ trực tiếp.
import { translateError } from '../../app/errors.js';
import { h, clearEl, svgEl } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';

function iconKeyCode() {
  return svgEl(
    '0 0 24 24',
    [
      { tag: 'path', d: 'M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0l3 3L22 7l-3-3m-3.5 3.5L19 4' },
    ],
    { strokeWidth: 1.9 }
  );
}

/**
 * Hộp thoại "Mở bài bằng mã" thiết kế cân đối giữa màn hình.
 * @param {{ onSubmitCode: (code: string) => Promise<boolean> }} cfg
 */
export function openCenteredCodeEntryDialog({ onSubmitCode } = {}) {
  openOverlay({
    id: 'kvOpenByCodeOverlay',
    title: 'Mở bài bằng mã',
    subtitle: '',
    size: 'sm',
    renderBody(body, modal) {
      const inp = h('input', {
        type: 'text',
        className: 'kv-app-input kv-code-entry-input',
        maxLength: 16,
        placeholder: 'AB12CD34',
        autocomplete: 'off',
        spellcheck: false,
        'aria-label': 'Mã chia sẻ 8 ký tự',
        onInput: () => {
          const clean = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (clean !== inp.value) inp.value = clean;
          errEl.hidden = true;
        },
      });

      const errEl = h('p', { className: 'kv-app-err kv-code-entry-err', hidden: true }, '');
      const openBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary kv-code-entry-cta' }, 'Mở bài ngay');
      const cancelBtn = h(
        'button',
        { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
        'Đóng'
      );

      const form = h(
        'form',
        {
          className: 'kv-code-entry-card',
          onSubmit: async (e) => {
            e.preventDefault();
            errEl.hidden = true;
            const code = inp.value.trim().toUpperCase();
            if (code.length < 4) {
              errEl.textContent = 'Nhập mã chia sẻ hợp lệ (ví dụ: AB12CD34).';
              errEl.hidden = false;
              inp.focus();
              return;
            }
            openBtn.disabled = true;
            openBtn.textContent = 'Đang tìm bài...';
            try {
              const ok = await onSubmitCode?.(code);
              if (ok) {
                modal.close(true);
              } else {
                errEl.textContent = 'Mã bài không đúng hoặc không còn hiệu lực.';
                errEl.hidden = false;
                inp.focus();
              }
            } catch (err) {
              errEl.textContent = translateError(err, 'Không mở được bài từ mã này.');
              errEl.hidden = false;
            } finally {
              openBtn.disabled = false;
              openBtn.textContent = 'Mở bài ngay';
            }
          },
        },
        h('div', { className: 'kv-code-entry-badge', 'aria-hidden': 'true' }, iconKeyCode()),
        h('h3', { className: 'kv-code-entry-title' }, 'Nhập mã chia sẻ'),
        h('p', { className: 'kv-code-entry-sub' }, 'Dán mã 8 ký tự để mở trực tiếp bài học hoặc bộ đề luyện tập.'),
        inp,
        errEl,
        h('div', { className: 'kv-code-entry-actions' }, cancelBtn, openBtn)
      );

      body.appendChild(form);
      requestAnimationFrame(() => inp.focus());
    },
  });
}

/**
 * Thẻ kính tối căn giữa màn hình khi mở liên kết chia sẻ trực tiếp (?code=..., /bai/..., /de/..., ?class_post=...).
 * Hiện trạng thái tải gọn gàng ở giữa màn hình rồi tự mở nội dung khi dữ liệu sẵn sàng.
 * @param {{ badgeText?: string, heading?: string, subText?: string, loadFn: () => Promise<boolean> }} cfg
 */
export function openShareLinkLanding({
  badgeText = 'Liên kết chia sẻ',
  heading = 'Đang mở nội dung',
  subText = 'Đang tải nội dung...',
  loadFn,
} = {}) {
  openOverlay({
    id: 'kvShareLinkLandingOverlay',
    title: badgeText,
    subtitle: '',
    size: 'sm',
    closeOnBackdrop: false,
    renderBody(body, modal) {
      const card = h(
        'div',
        { className: 'kv-code-entry-card is-loading' },
        h('div', { className: 'kv-code-entry-badge', 'aria-hidden': 'true' }, iconKeyCode()),
        h('h3', { className: 'kv-code-entry-title' }, heading),
        h('p', { className: 'kv-code-entry-sub' }, subText),
        h('div', { className: 'kv-share-landing-spinner', 'aria-hidden': 'true' })
      );
      body.appendChild(card);

      let active = true;
      modal.onCleanup(() => {
        active = false;
      });

      const run = async () => {
        try {
          const ok = await loadFn?.();
          if (!active) return;
          if (ok) {
            modal.close(true);
            return;
          }
          renderErrorState('Không tìm thấy bài hoặc bạn chưa có quyền truy cập.');
        } catch (err) {
          if (!active) return;
          renderErrorState(translateError(err, 'Không mở được nội dung từ liên kết này.'));
        }
      };

      function renderErrorState(message) {
        clearEl(card);
        card.classList.remove('is-loading');
        card.append(
          h('div', { className: 'kv-code-entry-badge is-err', 'aria-hidden': 'true' }, iconKeyCode()),
          h('h3', { className: 'kv-code-entry-title' }, 'Không mở được liên kết'),
          h('p', { className: 'kv-code-entry-sub' }, message),
          h(
            'div',
            { className: 'kv-code-entry-actions' },
            h(
              'button',
              { type: 'button', className: 'kv-app-btn is-primary', onClick: () => modal.close() },
              'Đóng'
            )
          )
        );
      }

      run();
    },
  });
}
