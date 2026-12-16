// src/ui/thumb-animator.js — Tính tọa độ thumb trên CPU (1 lượt đọc layout) + render GPU (translate3d + scaleX) dùng chung cho sliding-tabs và bottom-dock.
import { prefersReducedMotion, getGsap, EASE_OUT } from './motion.js';

/**
 * Tạo bộ điều phối trượt ô chọn (thumb) cho thanh tab hoặc thanh dock ngang.
 *
 * @param {HTMLElement} trackEl
 * @param {HTMLElement|null} initialThumbEl
 * @param {{
 *   duration?: number,
 *   ease?: string,
 *   widthMode?: 'width'|'target'|'locked',
 *   onProgress?: (info: { x: number, w: number, ranges: Array<object>, targetKey: any }) => void,
 *   onSettled?: (info: { targetKey: any }) => void,
 * }} [opts]
 */
export function createThumbAnimator(trackEl, initialThumbEl, opts = {}) {
  const {
    duration = 0.28,
    ease = EASE_OUT,
    widthMode = 'width',
    onProgress = null,
    onSettled = null,
  } = opts || {};

  let thumbEl = initialThumbEl || null;
  let itemsMap = new Map();
  let metrics = null;
  let lastTrackW = 0;
  let appliedW = 0;
  let ready = false;
  let activeTargetKey = null;
  let activeTween = null;
  const state = { x: 0, w: 0 };

  function setItems(nextItems) {
    if (nextItems instanceof Map) {
      itemsMap = nextItems;
    } else if (Array.isArray(nextItems)) {
      itemsMap = new Map(nextItems);
    } else {
      itemsMap = new Map();
    }
    metrics = null;
  }

  function setThumb(nextThumbEl) {
    thumbEl = nextThumbEl || null;
    appliedW = 0;
    ready = false;
    activeTween = null;
  }

  function invalidate() {
    metrics = null;
    lastTrackW = 0;
    appliedW = 0;
    ready = false;
    activeTween = null;
  }

  function isAnimating() {
    if (!activeTween) return false;
    if (typeof activeTween.isActive === 'function' && activeTween.isActive()) return true;
    return typeof activeTween.progress === 'function' ? activeTween.progress() < 1 : true;
  }

  function getTrackWidth() {
    if (!trackEl) return 0;
    const offsetW = trackEl.offsetWidth;
    if (offsetW > 0) return offsetW;
    return trackEl.getBoundingClientRect().width;
  }

  function hasItemsGeometryChanged() {
    if (!metrics || !trackEl) return false;
    for (const [key, el] of itemsMap.entries()) {
      if (!el || el.offsetParent !== trackEl) continue;
      const cached = metrics.get(key);
      if (!cached) return true;
      const w = el.offsetWidth;
      if (w <= 0) continue;
      if (Math.abs(el.offsetLeft - cached.x) >= 0.5 || Math.abs(w - cached.w) >= 0.5) {
        return true;
      }
    }
    return false;
  }

  function hasSizeChanged() {
    if (!trackEl) return false;
    const currentW = getTrackWidth();
    if (currentW <= 0) return false;
    if (Math.abs(currentW - lastTrackW) >= 0.5) return true;
    return hasItemsGeometryChanged();
  }

  function measure(force = false) {
    if (!trackEl || !itemsMap.size) return null;
    const trackW = getTrackWidth();
    if (trackW <= 0) return null;
    if (!force && metrics && Math.abs(trackW - lastTrackW) < 0.5 && !hasItemsGeometryChanged()) {
      return metrics;
    }

    let trackRect = null;
    let originLeft = 0;
    const next = new Map();
    for (const [key, el] of itemsMap.entries()) {
      if (!el) continue;
      // Ưu tiên offsetLeft/offsetWidth khi nút là con trực tiếp trong track (miễn nhiễm với :active scale)
      if (el.offsetParent === trackEl && el.offsetWidth > 0) {
        const x = el.offsetLeft;
        const w = el.offsetWidth;
        next.set(key, { key, el, x, w, left: x, right: x + w });
        continue;
      }
      if (!trackRect) {
        trackRect = trackEl.getBoundingClientRect();
        originLeft = trackRect.left + trackEl.clientLeft - (trackEl.scrollLeft || 0);
      }
      const r = el.getBoundingClientRect();
      const x = r.left - originLeft;
      const w = r.width;
      next.set(key, { key, el, x, w, left: x, right: x + w });
    }
    metrics = next;
    lastTrackW = trackW;
    return metrics;
  }

  function moveTo(targetKey, { animate = true, forceMeasure = false } = {}) {
    activeTargetKey = targetKey;
    if (!thumbEl || !trackEl) return false;

    const measured = measure(forceMeasure || !ready);
    const target = measured?.get(targetKey);
    if (!target || target.w <= 0) {
      thumbEl.style.opacity = '0';
      return false;
    }

    const wasReady = ready;
    const x = target.x;
    const w = target.w;
    const gsap = getGsap();
    const shouldAnimate = Boolean(animate && wasReady && gsap && !prefersReducedMotion());

    if (widthMode === 'width') {
      ready = true;
      if (!shouldAnimate) {
        appliedW = w;
        state.x = x;
        state.w = w;
        activeTween = null;
        if (gsap) {
          gsap.killTweensOf(thumbEl);
          gsap.set(thumbEl, { x, width: w, scaleX: 1, scaleY: 1, opacity: 1, force3D: true });
        } else {
          thumbEl.style.width = `${w}px`;
          thumbEl.style.transform = `translate3d(${x}px, 0, 0)`;
          thumbEl.style.opacity = '1';
        }
        onSettled?.({ targetKey });
        return true;
      }

      const startX = state.x;
      const startW = state.w > 0 ? state.w : w;
      const ranges = onProgress ? Array.from(measured.values()) : null;

      gsap.killTweensOf(thumbEl);
      let tween = null;
      tween = gsap.to(thumbEl, {
        x,
        width: w,
        scaleX: 1,
        opacity: 1,
        duration,
        ease,
        force3D: true,
        overwrite: 'auto',
        onUpdate: () => {
          if (!thumbEl || !tween) return;
          const p = typeof tween.ratio === 'number' ? tween.ratio : tween.progress();
          const curX = startX + (x - startX) * p;
          const curW = startW + (w - startW) * p;
          state.x = curX;
          state.w = curW;
          if (onProgress && ranges) {
            onProgress({ x: curX, w: curW, ranges, targetKey });
          }
        },
        onComplete: () => {
          if (activeTween === tween) activeTween = null;
          appliedW = w;
          state.x = x;
          state.w = w;
          if (activeTargetKey === targetKey) {
            onSettled?.({ targetKey });
          }
        },
        onInterrupt: () => {
          if (activeTween === tween) activeTween = null;
        },
      });
      activeTween = tween;
      return true;
    }

    if (widthMode === 'locked') {
      const needWidthLock = forceMeasure || !wasReady || appliedW <= 0;
      if (needWidthLock) {
        appliedW = w;
        thumbEl.style.width = `${appliedW}px`;
      }
      ready = true;
      const rawScaleX = appliedW > 0 ? w / appliedW : 1;
      const targetScaleX = Math.abs(rawScaleX - 1) < 0.005 ? 1 : rawScaleX;

      if (!shouldAnimate) {
        state.x = x;
        state.w = w;
        activeTween = null;
        if (gsap) {
          gsap.killTweensOf(thumbEl);
          gsap.set(thumbEl, { x, scaleX: targetScaleX, scaleY: 1, opacity: 1, force3D: true });
        } else {
          thumbEl.style.transform = `translate3d(${x}px, 0, 0) scaleX(${targetScaleX})`;
          thumbEl.style.opacity = '1';
        }
        onSettled?.({ targetKey });
        return true;
      }

      const startX = state.x;
      const startW = state.w > 0 ? state.w : appliedW;
      const ranges = Array.from(measured.values());

      gsap.killTweensOf(thumbEl);
      let tween = null;
      tween = gsap.to(thumbEl, {
        x,
        scaleX: targetScaleX,
        opacity: 1,
        duration,
        ease,
        force3D: true,
        onUpdate: () => {
          if (!thumbEl || !tween) return;
          const p = typeof tween.ratio === 'number' ? tween.ratio : tween.progress();
          const curX = startX + (x - startX) * p;
          const curW = startW + (w - startW) * p;
          state.x = curX;
          state.w = curW;
          onProgress?.({ x: curX, w: curW, ranges, targetKey });
        },
        onComplete: () => {
          if (activeTween === tween) activeTween = null;
          state.x = x;
          state.w = w;
          if (thumbEl && Math.abs(w - appliedW) >= 0.5) {
            appliedW = w;
            thumbEl.style.width = `${appliedW}px`;
            gsap.set(thumbEl, { x, scaleX: 1, force3D: true });
          }
          if (activeTargetKey === targetKey) {
            onSettled?.({ targetKey });
          }
        },
        onInterrupt: () => {
          if (activeTween === tween) activeTween = null;
        },
      });
      activeTween = tween;
      return true;
    }

    // widthMode === 'target' (sliding-tabs): áp width đích 1 lần, animate scaleX từ startW/w -> 1 trên GPU
    ready = true;
    if (!shouldAnimate) {
      activeTween = null;
      if (gsap) gsap.killTweensOf(thumbEl);
      appliedW = w;
      state.x = x;
      state.w = w;
      thumbEl.style.width = `${w}px`;
      if (gsap) {
        gsap.set(thumbEl, { x, scaleX: 1, opacity: 1, force3D: true });
      } else {
        thumbEl.style.transform = `translate3d(${x}px, 0, 0) scaleX(1)`;
        thumbEl.style.opacity = '1';
      }
      onSettled?.({ targetKey });
      return true;
    }

    const startX = state.x;
    const startW = state.w > 0 ? state.w : w;
    if (Math.abs(appliedW - w) >= 0.25) {
      appliedW = w;
      thumbEl.style.width = `${w}px`;
    }
    const startScaleX = w > 0 ? startW / w : 1;
    const ranges = onProgress ? Array.from(measured.values()) : null;

    gsap.killTweensOf(thumbEl);
    let tween = null;
    tween = gsap.fromTo(
      thumbEl,
      { x: startX, scaleX: startScaleX, opacity: 1, force3D: true },
      {
        x,
        scaleX: 1,
        opacity: 1,
        duration,
        ease,
        force3D: true,
        overwrite: 'auto',
        onUpdate: () => {
          if (!thumbEl || !tween) return;
          const p = typeof tween.ratio === 'number' ? tween.ratio : tween.progress();
          const curX = startX + (x - startX) * p;
          const curW = startW + (w - startW) * p;
          state.x = curX;
          state.w = curW;
          if (onProgress && ranges) {
            onProgress({ x: curX, w: curW, ranges, targetKey });
          }
        },
        onComplete: () => {
          if (activeTween === tween) activeTween = null;
          state.x = x;
          state.w = w;
          if (thumbEl && Math.abs(w - appliedW) >= 0.5) {
            appliedW = w;
            thumbEl.style.width = `${appliedW}px`;
            gsap.set(thumbEl, { x, scaleX: 1, force3D: true });
          }
          if (activeTargetKey === targetKey) {
            onSettled?.({ targetKey });
          }
        },
        onInterrupt: () => {
          if (activeTween === tween) activeTween = null;
        },
      }
    );
    activeTween = tween;
    return true;
  }

  function destroy() {
    const gsap = getGsap();
    activeTween = null;
    if (gsap && thumbEl) gsap.killTweensOf(thumbEl);
    metrics = null;
    itemsMap = new Map();
    thumbEl = null;
  }

  return {
    setItems,
    setThumb,
    measure,
    moveTo,
    invalidate,
    hasSizeChanged,
    isAnimating,
    isReady: () => ready,
    destroy,
  };
}
