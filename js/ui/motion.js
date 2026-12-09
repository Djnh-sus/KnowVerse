/**
 * js/ui/motion.js
 * Hệ thống chuyển động kết hợp GSAP + Lenis + Triết lý Apple Fluid Interfaces (WWDC 2018):
 * 1. Phản hồi tức thì ngay khi nhấn (pointerdown, không chờ click).
 * 2. Luôn có thể ngắt giữa chừng (interruptible, overwrite: 'auto', bắt đầu từ giá trị thực trên màn hình).
 * 3. Cache biến tỉ lệ --ui để các vòng lặp 60fps không bao giờ phải gọi getComputedStyle gây Forced Reflow.
 */
(function (global) {
  'use strict';

  const hasGSAP = typeof global.gsap !== 'undefined';
  const hasLenis = typeof global.Lenis !== 'undefined';
  const reducedMotion = global.matchMedia('(prefers-reduced-motion: reduce)');

  if (hasGSAP && typeof global.CustomEase !== 'undefined') {
    global.gsap.registerPlugin(global.CustomEase);
    global.CustomEase.create('appleSpring', 'M0,0 C0.16,1 0.3,1 1,1');
    global.CustomEase.create('appleBounce', 'M0,0 C0.175,0.885 0.32,1.12 1,1');
  }

  const activeLenisInstances = new Set();
  if (hasGSAP) {
    // Theo chuẩn Lenis + GSAP: tắt lagSmoothing để GSAP timeline & Lenis khóa pha 1:1 với vòng lặp rAF/camera
    global.gsap.ticker.lagSmoothing(0);
    global.gsap.ticker.add((time) => {
      const ms = time * 1000;
      for (const lenis of activeLenisInstances) {
        lenis.raf(ms);
      }
    });
  }

  const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
  const lerp = (a, b, t) => a + (b - a) * t;

  let cachedUiScale = 1;
  function setUiScale(val) {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) {
      cachedUiScale = n;
      document.documentElement.style.setProperty('--ui', n.toFixed(3));
    }
  }
  function getUiScale() {
    return cachedUiScale;
  }

  function springTo(target, vars, options = {}) {
    if (!target) return null;
    const bounce = options.bounce ?? false;
    const duration = reducedMotion.matches ? 0.14 : (options.duration ?? (bounce ? 0.52 : 0.38));
    const ease = reducedMotion.matches
      ? 'power1.out'
      : (options.ease || (bounce ? 'appleBounce' : 'appleSpring'));

    if (hasGSAP) {
      return global.gsap.to(target, {
        ...vars,
        duration,
        ease,
        overwrite: 'auto',
      });
    }
    Object.assign(target.style || {}, vars);
    return null;
  }

  function bindPressFeedback(root) {
    if (!root) return;
    root.addEventListener('pointerdown', (e) => {
      const btn = e.target.closest('button, .hub, .planet, .grade-opt, .sec-card-action, .lesson-item');
      if (!btn || btn.disabled) return;
      btn.classList.add('is-pressed');
      const clear = () => {
        btn.classList.remove('is-pressed');
        global.removeEventListener('pointerup', clear);
        global.removeEventListener('pointercancel', clear);
      };
      global.addEventListener('pointerup', clear, { once: true });
      global.addEventListener('pointercancel', clear, { once: true });
    }, { passive: true });
  }

  function attachSmoothScroll(wrapperEl, contentEl) {
    if (!hasLenis || !wrapperEl || reducedMotion.matches) return null;
    try {
      const lenis = new global.Lenis({
        wrapper: wrapperEl,
        content: contentEl || wrapperEl.firstElementChild || wrapperEl,
        lerp: 0.14,
        wheelMultiplier: 0.9,
        touchMultiplier: 1.1,
        autoRaf: !hasGSAP,
      });
      activeLenisInstances.add(lenis);
      return {
        instance: lenis,
        destroy() {
          activeLenisInstances.delete(lenis);
          lenis.destroy();
        },
      };
    } catch (_) {
      return null;
    }
  }

  /**
   * Tự co nhỏ tên môn vừa khít vòng tròn (dùng chung cho .hub 56px và .sys-label 64px ở chế độ 3D):
   * - Nếu chữ ở cỡ mặc định đã lọt trong vòng tròn -> giữ nguyên 100% cỡ gốc.
   * - Nếu vượt -> ưu tiên co nhỏ 1 dòng; chỉ bật xuống 2 dòng cân đối khi tên có khoảng trắng
   *   và co 1 dòng bị nhỏ hơn ngưỡng đọc (wrapThresholdPx).
   * - Bổ sung scale dự phòng nếu trình duyệt khóa cỡ chữ tối thiểu để chữ không bao giờ bị cắt.
   */
  function fitCircleLabel(textEl, circleEl, options = {}) {
    if (!textEl || !circleEl) return false;
    const diameter = circleEl.clientWidth;
    if (!Number.isFinite(diameter) || diameter < 16) return false;

    const singleWidthRatio = options.singleWidthRatio ?? 0.84;
    const wrapWidthRatio = options.wrapWidthRatio ?? 0.76;
    const wrapHeightRatio = options.wrapHeightRatio ?? 0.68;
    const minPx = options.minPx ?? 7;
    const wrapThresholdPx = options.wrapThresholdPx ?? 9.5;

    // Reset về cỡ chữ mặc định của CSS trước khi đo thực tế
    textEl.classList.remove('is-wrapped');
    textEl.style.fontSize = '';
    textEl.style.maxWidth = '';
    textEl.style.transform = '';

    const basePx = parseFloat(global.getComputedStyle(textEl).fontSize) || 14;
    const safeSingleW = diameter * singleWidthRatio;
    const singleW = textEl.scrollWidth;

    if (singleW <= safeSingleW + 0.5) {
      return true;
    }

    const text = (textEl.textContent || '').trim();
    const hasSpaces = /\s/.test(text);
    const estSinglePx = basePx * (safeSingleW / Math.max(1, singleW));

    // Nếu tên dài có khoảng trắng và co 1 dòng nhỏ quá ngưỡng đọc -> chuyển sang gói 2 dòng cân đối
    if (hasSpaces && estSinglePx < wrapThresholdPx) {
      const safeWrapW = diameter * wrapWidthRatio;
      const safeWrapH = diameter * wrapHeightRatio;
      textEl.classList.add('is-wrapped');
      textEl.style.maxWidth = `${safeWrapW.toFixed(1)}px`;

      let lo = minPx;
      let hi = basePx;
      let best = minPx;
      for (let i = 0; i < 7; i++) {
        const mid = (lo + hi) * 0.5;
        textEl.style.fontSize = `${mid.toFixed(2)}px`;
        if (textEl.scrollWidth <= safeWrapW + 0.5 && textEl.scrollHeight <= safeWrapH + 0.5) {
          best = mid;
          lo = mid;
        } else {
          hi = mid;
        }
      }
      textEl.style.fontSize = `${best.toFixed(2)}px`;
      const overX = textEl.scrollWidth / Math.max(1, safeWrapW);
      const overY = textEl.scrollHeight / Math.max(1, safeWrapH);
      const over = Math.max(overX, overY);
      if (over > 1.01) {
        textEl.style.transform = `scale(${(1 / over).toFixed(4)})`;
      }
      return true;
    }

    // Co 1 dòng đúng tỉ lệ thực đo + căn chỉnh 1 nhịp tinh (bù sai số kerning/hinting font)
    let fittedPx = clamp(estSinglePx, minPx, basePx);
    textEl.style.fontSize = `${fittedPx.toFixed(2)}px`;
    const measuredW = textEl.scrollWidth;
    if (measuredW > safeSingleW + 0.5) {
      const refinedPx = clamp(fittedPx * (safeSingleW / measuredW), minPx, basePx);
      textEl.style.fontSize = `${refinedPx.toFixed(2)}px`;
      const finalW = textEl.scrollWidth;
      if (finalW > safeSingleW + 0.5) {
        textEl.style.transform = `scale(${(safeSingleW / finalW).toFixed(4)})`;
      }
    }
    return true;
  }

  global.UIMotion = {
    springTo,
    bindPressFeedback,
    attachSmoothScroll,
    fitCircleLabel,
    setUiScale,
    getUiScale,
    clamp,
    lerp,
    get isReduced() { return reducedMotion.matches; },
  };
})(window);
