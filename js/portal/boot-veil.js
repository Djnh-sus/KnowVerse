/* js/portal/boot-veil.js
 * Quản lý màn chờ đen kèm vòng chấm xoay (#kvBoot), hiệu ứng fade-in/out mượt,
 * chốt an toàn thời gian (safety timer) và tín hiệu sẵn sàng markBootReady.
 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);

  function createBootVeil(deps = {}) {
    const getEffectiveMotion = typeof deps.getEffectiveMotion === 'function' ? deps.getEffectiveMotion : () => 'full';
    const setBootReady = typeof deps.setBootReady === 'function' ? deps.setBootReady : () => {};
    const isFileProtocol = Boolean(deps.isFileProtocol);

    let bootEnded = false;
    let bootSafetyTimer = 0;
    let veilOutTimer = 0;
    let toastTimer = 0;

    const afterPaint = (fn) => requestAnimationFrame(() => requestAnimationFrame(fn));
    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

    function isBootVeilOn() {
      const c = document.documentElement.classList;
      const veil = $('#kvBoot');
      return (
        (c.contains('kv-boot') && !c.contains('kv-reveal')) ||
        !!(veil && veil.classList.contains('is-active') && !veil.classList.contains('is-out'))
      );
    }

    function armBootSafety(ms = 6000) {
      clearTimeout(bootSafetyTimer);
      bootSafetyTimer = setTimeout(endBoot, ms);
    }

    function showVeil() {
      clearTimeout(veilOutTimer);
      clearTimeout(bootSafetyTimer);
      bootEnded = false;
      bootSafetyTimer = setTimeout(endBoot, 6000);
      const veil = $('#kvBoot');
      if (!veil || isBootVeilOn()) return Promise.resolve();

      veil.hidden = false;
      veil.classList.remove('is-out', 'is-dots-on', 'is-dots-Instant');
      if (getEffectiveMotion() === 'fast') {
        veil.classList.remove('is-enter');
        veil.classList.add('is-active', 'is-dots-Instant', 'is-dots-on');
        return Promise.resolve();
      }

      // Bước 1: Fade màn đen phủ kín xong -> Bước 2: Pop up vòng chấm xoay lên ở chính tâm
      return new Promise((resolve) => {
        let fadedIn = false;
        const onFadeDone = () => {
          if (fadedIn) return;
          fadedIn = true;
          veil.classList.add('is-dots-on');
          setTimeout(resolve, 210);
        };
        veil.classList.add('is-active', 'is-enter');
        void veil.offsetWidth;
        requestAnimationFrame(() => {
          veil.classList.remove('is-enter');
        });
        veil.addEventListener('transitionend', (e) => {
          if (e.target === veil) onFadeDone();
        });
        setTimeout(onFadeDone, 360);
      });
    }

    function endBoot(onRevealed) {
      if (bootEnded) {
        if (typeof onRevealed === 'function') onRevealed();
        return;
      }
      bootEnded = true;
      clearTimeout(bootSafetyTimer);
      clearTimeout(veilOutTimer);

      const root = document.documentElement;
      delete root.dataset.kvSwitching;
      const veil = $('#kvBoot');
      const wasActive = veil && (root.classList.contains('kv-boot') || veil.classList.contains('is-active'));
      if (!wasActive) {
        root.classList.remove('kv-boot', 'kv-reveal');
        if (typeof onRevealed === 'function') onRevealed();
        return;
      }

      if (getEffectiveMotion() === 'fast') {
        root.classList.remove('kv-boot', 'kv-reveal');
        veil.classList.remove('is-active', 'is-out', 'is-enter', 'is-dots-on', 'is-dots-Instant');
        veil.hidden = true;
        if (typeof onRevealed === 'function') onRevealed();
        return;
      }

      // Bước 1: Thu ẩn vòng chấm xoay trước trên nền đen -> Bước 2: Fade out màn đen mượt ra giao diện
      veil.hidden = false;
      const hadDots = veil.classList.contains('is-dots-on');
      veil.classList.remove('is-dots-Instant', 'is-dots-on');

      const startFadeOut = () => {
        root.classList.add('kv-reveal');
        let finished = false;
        const done = () => {
          if (finished) return;
          finished = true;
          clearTimeout(veilOutTimer);
          root.classList.remove('kv-boot', 'kv-reveal');
          veil.classList.remove('is-active', 'is-out', 'is-enter', 'is-dots-on', 'is-dots-Instant');
          veil.hidden = true;
          if (typeof onRevealed === 'function') onRevealed();
        };
        requestAnimationFrame(() => veil.classList.add('is-out'));
        veil.addEventListener('transitionend', (e) => {
          if (e.target === veil) done();
        });
        veilOutTimer = setTimeout(done, 460);
      };

      if (hadDots) {
        setTimeout(startFadeOut, 150);
      } else {
        startFadeOut();
      }
    }

    function toast(text, options = {}) {
      const el = $('#toast');
      if (!el || !text) return;
      const holdMs = Number(options && options.duration) > 0 ? Number(options.duration) : 2400;
      el.textContent = text;
      el.hidden = false;
      clearTimeout(toastTimer);
      const motion = getEffectiveMotion();
      if (window.gsap) {
        window.gsap.killTweensOf(el);
        if (motion === 'full') {
          window.gsap.fromTo(
            el,
            { opacity: 0, xPercent: -50, x: 0, y: 10, scale: 0.94 },
            { opacity: 1, xPercent: -50, x: 0, y: 0, scale: 1, duration: 0.28, ease: 'power3.out' }
          );
        } else {
          window.gsap.set(el, { clearProps: 'transform,opacity' });
        }
      }
      toastTimer = setTimeout(() => {
        const m = getEffectiveMotion();
        if (window.gsap && m !== 'fast') {
          window.gsap.to(el, {
            opacity: 0,
            y: -6,
            duration: 0.22,
            ease: 'power2.in',
            onComplete: () => {
              el.hidden = true;
              el.style.opacity = '';
              el.style.transform = '';
            },
          });
        } else {
          el.hidden = true;
          el.style.opacity = '';
          el.style.transform = '';
        }
      }, holdMs);
    }

    function waitForSubjectsReady(timeoutMs = 4500, reason = '') {
      if (isFileProtocol || window.StudyData?.__kvSubjectsLoaded) {
        return Promise.resolve();
      }
      if (!window.KV_SB && reason !== 'switch') {
        return Promise.resolve();
      }
      return new Promise((resolve) => {
        let settled = false;
        let pollId = 0;
        let timerId = 0;
        let fallbackReloadId = 0;

        function done() {
          if (settled) return;
          settled = true;
          clearTimeout(timerId);
          clearTimeout(fallbackReloadId);
          clearInterval(pollId);
          window.removeEventListener('kv:subjects-ready', done);
          resolve();
        }

        window.addEventListener('kv:subjects-ready', done, { once: true });
        timerId = setTimeout(done, timeoutMs);

        pollId = setInterval(() => {
          if (window.StudyData?.__kvSubjectsLoaded) {
            done();
          }
        }, 60);

        // Không gọi KV_ADAPTER.reload() ngay lập tức vì initStudyDataAdapter đang tải (gọi đè sẽ hủy loadSeq).
        // Chỉ kích dự phòng 1 lần nếu sau 1.5s vẫn chưa thấy cờ __kvSubjectsLoaded.
        fallbackReloadId = setTimeout(() => {
          if (settled || window.StudyData?.__kvSubjectsLoaded) return;
          if (window.KV_ADAPTER?.isLoading?.()) return;
          if (window.KV_ADAPTER?.reload) {
            Promise.resolve(window.KV_ADAPTER.reload())
              .then(() => {
                if (window.StudyData?.__kvSubjectsLoaded) done();
              })
              .catch(() => done());
          }
        }, 1500);
      });
    }

    function markBootReady(mode, onRevealed) {
      afterPaint(() => {
        endBoot(() => {
          setBootReady(true);
          window.dispatchEvent(new CustomEvent('kv:portal-ready', { detail: { mode } }));
          if (typeof onRevealed === 'function') onRevealed();
        });
      });
    }

    return {
      afterPaint,
      waitMs,
      isBootVeilOn,
      armBootSafety,
      showVeil,
      endBoot,
      toast,
      waitForSubjectsReady,
      markBootReady,
    };
  }

  window.KVPortalParts = window.KVPortalParts || {};
  window.KVPortalParts.bootVeil = {
    create: createBootVeil,
  };
})();
