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

  global.UIMotion = {
    springTo,
    bindPressFeedback,
    attachSmoothScroll,
    setUiScale,
    getUiScale,
    clamp,
    lerp,
    get isReduced() { return reducedMotion.matches; },
  };
})(window);
