// src/ui/shell/shell-scroll-sync.js — Đồng bộ vị trí cuộn DOM & Lenis dùng chung cho tầng shell view và modal overlay.

/**
 * Gán đồng bộ vị trí cuộn cho cả phần tử cuộn gốc lẫn thể hiện Lenis cục bộ để tránh nháy về đầu trang.
 * @param {HTMLElement|null} scrollEl
 * @param {object|null} lenis
 * @param {number} targetTop
 * @param {{ resumeStart?: boolean }} [opts]
 * @returns {number}
 */
export function syncScrollWithLenis(scrollEl, lenis, targetTop, { resumeStart = false } = {}) {
  if (!scrollEl) return 0;
  const y = Math.max(0, Number(targetTop) || 0);
  if (lenis) {
    lenis.dimensions?.resize?.();
    const prevY = scrollEl.scrollTop || 0;
    lenis.scrollTo?.(y, { immediate: true, force: true });
    if (Math.abs((scrollEl.scrollTop || 0) - y) > 1) {
      scrollEl.scrollTop = y;
    }
    if (Math.abs((scrollEl.scrollTop || 0) - prevY) > 1) {
      lenis.preventNextNativeScrollEvent?.();
    }
    lenis.reset?.();
    if (resumeStart) {
      lenis.start?.();
      if (Math.abs((lenis.targetScroll ?? 0) - (scrollEl.scrollTop || 0)) > 1) {
        lenis.reset?.();
      }
    }
    return y;
  }
  if (Math.abs((scrollEl.scrollTop || 0) - y) > 1) {
    scrollEl.scrollTop = y;
  }
  return y;
}

/**
 * Gán đồng bộ vị trí cuộn cho một tầng view của shell.
 * @param {object} entry
 * @param {number} targetTop
 */
export function applyEntryScrollSync(entry, targetTop) {
  if (!entry?.scrollEl) return;
  syncScrollWithLenis(entry.scrollEl, entry.lenisCtrl?.instance || null, targetTop);
}

/**
 * Kiểm tra tầng view có chứa khung Quản lý (.kv-mws / .kv-shell-manage-wrap) đã tự quản lý cuộn riêng hay không.
 * @param {object} entry
 * @returns {boolean}
 */
export function hasOwnScrollWorkspace(entry) {
  return Boolean(entry?.contentEl?.querySelector('.kv-mws, :scope > .kv-shell-manage-wrap'));
}

/**
 * Gắn hoặc đồng bộ Lenis cho tầng view, tránh tạo Lenis bọc ngoài thừa khi trang con là .kv-mws.
 * @param {object} entry
 * @param {(wrapperEl: HTMLElement, contentEl: HTMLElement) => object|null} [attachLenis]
 */
export function syncEntryLenis(entry, attachLenis = null) {
  if (!entry || !entry.layerEl?.isConnected) return;
  if (hasOwnScrollWorkspace(entry)) {
    if (entry.lenisCtrl) {
      entry.lenisCtrl.destroy();
      entry.lenisCtrl = null;
    }
    return;
  }
  if (!entry.lenisCtrl && typeof attachLenis === 'function') {
    entry.lenisCtrl = attachLenis(entry.scrollEl, entry.containerEl);
  }
  if (entry.layerEl.hidden || entry.layerEl.classList.contains('is-obscured')) return;
  const lenis = entry.lenisCtrl?.instance;
  if (!lenis) return;
  if (lenis.isScrolling === 'smooth') {
    lenis.dimensions?.resize?.();
  } else {
    lenis.resize?.();
  }
}

/**
 * Khôi phục vị trí cuộn của một tầng view đồng bộ ngay khi quay lại.
 * @param {object} entry
 * @returns {number}
 */
export function restoreEntryScroll(entry) {
  if (!entry?.scrollEl) return 0;
  entry.lenisCtrl?.resume?.();
  const targetTop = Math.max(0, Number(entry.savedScrollTop) || 0);
  syncScrollWithLenis(entry.scrollEl, entry.lenisCtrl?.instance || null, targetTop, { resumeStart: true });
  return targetTop;
}

/**
 * Khôi phục vị trí cuộn của cửa sổ nền ở chế độ Nhẹ (lite) và tùy chọn khởi động lại Page Lenis.
 * @param {number|null} savedY
 * @param {{ startLenis?: boolean }} [opts]
 */
export function restoreLiteHostScroll(savedY, { startLenis = false } = {}) {
  if (typeof savedY === 'number' && Math.abs((window.scrollY || 0) - savedY) > 1) {
    if (window.LiteMotionFX?.scrollPageInstant) {
      window.LiteMotionFX.scrollPageInstant(savedY);
    } else {
      window.scrollTo({ top: savedY, left: 0, behavior: 'instant' });
    }
  }
  if (startLenis) {
    window.LiteMotionFX?.startPageLenis?.();
  }
}
