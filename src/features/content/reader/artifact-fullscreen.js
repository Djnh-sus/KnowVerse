// src/features/content/reader/artifact-fullscreen.js — Màn phủ chờ tải và thanh nổi cho bài dạng trang HTML tương tác (artifact) toàn màn hình.
import { h, renderStateBox } from '../../../ui/dom.js';

const MIN_HOLD_MS = 290;
const FADE_OUT_MS = 360;

/**
 * Tạo lớp phủ "đang tải" gắn vào `parentEl`; tự mờ dần khi nội dung sẵn sàng hoặc hết thời gian chờ.
 * @returns {{ armSafetyTimeout: (ms?: number) => void, reveal: () => void, destroy: () => void }}
 */
export function createArtifactLoadingVeil(parentEl) {
  const mountedAt = Date.now();
  const veilEl = h(
    'div',
    { className: 'kv-artifact-veil' },
    renderStateBox('loading', 'Đang tải trang tương tác...')
  );
  parentEl?.appendChild(veilEl);

  let settled = false;
  let safetyTimer = 0;
  let holdTimer = 0;
  let removeTimer = 0;
  let raf1 = 0;
  let raf2 = 0;

  const clearTimers = () => {
    clearTimeout(safetyTimer);
    clearTimeout(holdTimer);
    clearTimeout(removeTimer);
    if (raf1) cancelAnimationFrame(raf1);
    if (raf2) cancelAnimationFrame(raf2);
    safetyTimer = 0;
    holdTimer = 0;
    removeTimer = 0;
    raf1 = 0;
    raf2 = 0;
  };

  const fadeOutNow = () => {
    if (settled) return;
    settled = true;
    clearTimers();
    if (!veilEl.isConnected) return;
    veilEl.classList.add('is-out');
    removeTimer = setTimeout(() => {
      veilEl.remove();
    }, FADE_OUT_MS);
  };

  return {
    // Phòng khi trang con không báo onLoad: tự gỡ lớp phủ sau `ms`
    armSafetyTimeout(ms = 4500) {
      clearTimeout(safetyTimer);
      safetyTimer = setTimeout(fadeOutNow, ms);
    },
    // Giữ lớp phủ tối thiểu một lúc cho đỡ nháy, rồi mờ dần sau 2 khung hình
    reveal() {
      if (settled) return;
      clearTimeout(safetyTimer);
      const waitHold = Math.max(0, MIN_HOLD_MS - (Date.now() - mountedAt));
      holdTimer = setTimeout(() => {
        raf1 = requestAnimationFrame(() => {
          raf2 = requestAnimationFrame(fadeOutNow);
        });
      }, waitHold);
    },
    destroy() {
      settled = true;
      clearTimers();
      veilEl.remove();
    },
  };
}

/** Thanh nổi (ẩn sẵn) hiện khi người dùng bấm "Toàn trang": có nút quay về và nút hiện lại thanh tiêu đề. */
export function buildArtifactFloatBar(modal) {
  const barEl = h(
    'div',
    { className: 'kv-artifact-float-bar', hidden: true },
    h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => modal.requestClose(),
      },
      '← Quay về'
    ),
    h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => {
          modal.panel.classList.remove('is-bar-hidden');
          barEl.hidden = true;
        },
      },
      'Hiện thanh'
    )
  );
  return barEl;
}
