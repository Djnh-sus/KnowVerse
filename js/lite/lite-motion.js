/**
 * js/lite/lite-motion.js
 * Động cơ chuyển động GSAP + CustomEase + Lenis cho Giao diện Nhẹ:
 * - Đăng ký appleSpring, appleBounce, liteFluid đồng bộ với scope-finder.js và stage/detail morph.
 * - Quản lý pageLenis (tự dừng/đồng bộ khi morph hoặc khóa cuộn) và detailLenis (trong khung list modal).
 * - Hiệu ứng phản hồi nhấn/hover đàn hồi GSAP (không dùng DOM ripple) và Home intro bounce sau khi ẩn #kvBoot.
 */
(function (global) {
  'use strict';

  const gsap = global.gsap || null;
  const CustomEase = global.CustomEase || null;
  const activeLenis = new Set();

  let pageLenis = null;
  let detailLenis = null;
  let introPrepared = false;
  let fluidBound = false;
  let lenisTickerBound = false;

  if (gsap && CustomEase) {
    gsap.registerPlugin(CustomEase);
    if (!CustomEase.get('appleSpring')) {
      CustomEase.create('appleSpring', 'M0,0 C0.16,1 0.3,1 1,1');
    }
    if (!CustomEase.get('appleBounce')) {
      CustomEase.create('appleBounce', 'M0,0 C0.175,0.885 0.32,1.15 1,1');
    }
    if (!CustomEase.get('liteFluid')) {
      CustomEase.create('liteFluid', 'M0,0 C0.22,1 0.36,1 1,1');
    }
  }

  function tickActiveLenis(time) {
    const ms = time * 1000;
    for (const inst of activeLenis) {
      inst.raf(ms);
    }
  }

  function addActiveLenis(inst) {
    if (!gsap || !inst) return;
    activeLenis.add(inst);
    if (!lenisTickerBound) {
      gsap.ticker.add(tickActiveLenis);
      lenisTickerBound = true;
    }
  }

  function removeActiveLenis(inst) {
    if (!inst) return;
    activeLenis.delete(inst);
    if (gsap && lenisTickerBound && activeLenis.size === 0) {
      gsap.ticker.remove(tickActiveLenis);
      lenisTickerBound = false;
    }
  }

  if (gsap) {
    gsap.ticker.lagSmoothing(500, 33);
  }

  function isReduced() {
    return Boolean(global.LiteState?.isReduced?.());
  }

  function canHover() {
    return Boolean(gsap && global.matchMedia?.('(hover: hover)')?.matches);
  }

  function getStageEase() {
    return CustomEase && CustomEase.get('liteFluid') ? 'liteFluid' : 'power2.out';
  }

  // ---------- Lenis trang chính & khung danh sách Modal ----------
  function destroyPageLenis() {
    if (!pageLenis) return;
    removeActiveLenis(pageLenis);
    pageLenis.destroy();
    pageLenis = null;
  }

  function initPageLenis() {
    destroyPageLenis();
    if (!global.Lenis || isReduced()) return;
    if (!document.body.classList.contains('lite')) return;

    try {
      pageLenis = new global.Lenis({
        lerp: 0.14,
        wheelMultiplier: 0.92,
        touchMultiplier: 1.05,
        autoRaf: !gsap,
      });
      if (gsap && !isPageScrollLocked()) addActiveLenis(pageLenis);
    } catch (_) {
      pageLenis = null;
    }
  }

  function isPageScrollLocked() {
    const cl = document.body.classList;
    return cl.contains('scroll-locked') || cl.contains('kv-modal-open') || cl.contains('kv-shell-open');
  }

  function syncPageLenis() {
    if (isReduced()) {
      destroyPageLenis();
      return;
    }
    if (!pageLenis) initPageLenis();
    if (!pageLenis) return;
    if (isPageScrollLocked()) {
      stopPageLenis();
    } else if (!global.LiteStageMorph?.isMorphing?.()) {
      startPageLenis();
    }
  }

  function stopPageLenis() {
    if (!pageLenis) return;
    removeActiveLenis(pageLenis);
    if (typeof pageLenis.stop === 'function') {
      pageLenis.stop();
    }
  }

  function startPageLenis() {
    if (!pageLenis || isPageScrollLocked()) return;
    if (gsap) addActiveLenis(pageLenis);
    if (typeof pageLenis.dimensions?.resize === 'function') pageLenis.dimensions.resize();
    else if (pageLenis.isScrolling !== 'smooth' && typeof pageLenis.resize === 'function') pageLenis.resize();
    if (pageLenis.isStopped) {
      if (typeof pageLenis.reset === 'function') pageLenis.reset();
      if (typeof pageLenis.start === 'function') pageLenis.start();
      if (Math.abs((pageLenis.targetScroll ?? 0) - (global.scrollY || 0)) > 1 && typeof pageLenis.reset === 'function') {
        pageLenis.reset();
      }
    }
  }

  function scrollPageInstant(topY) {
    const y = Math.max(0, Number(topY) || 0);
    if (pageLenis) {
      if (typeof pageLenis.dimensions?.resize === 'function') pageLenis.dimensions.resize();
      const prevY = global.scrollY || 0;
      if (typeof pageLenis.scrollTo === 'function') {
        pageLenis.scrollTo(y, { immediate: true, force: true });
      }
      if (Math.abs((global.scrollY || 0) - y) > 1) {
        global.scrollTo({ top: y, left: 0, behavior: 'instant' });
      }
      if (Math.abs((global.scrollY || 0) - prevY) > 1 && typeof pageLenis.preventNextNativeScrollEvent === 'function') {
        pageLenis.preventNextNativeScrollEvent();
      }
      if (typeof pageLenis.reset === 'function') pageLenis.reset();
      return;
    }
    global.scrollTo({ top: y, left: 0, behavior: 'instant' });
  }

  function destroyDetailLenis() {
    if (!detailLenis) return;
    removeActiveLenis(detailLenis);
    detailLenis.destroy();
    detailLenis = null;
  }

  function initDetailLenis(wrapperEl, contentEl) {
    destroyDetailLenis();
    if (!wrapperEl || !global.Lenis || isReduced()) return null;

    try {
      detailLenis = new global.Lenis({
        wrapper: wrapperEl,
        content: contentEl || wrapperEl.firstElementChild || wrapperEl,
        lerp: 0.14,
        wheelMultiplier: 0.92,
        touchMultiplier: 1.08,
        autoRaf: !gsap,
      });
      if (gsap) addActiveLenis(detailLenis);
      return detailLenis;
    } catch (_) {
      detailLenis = null;
      return null;
    }
  }

  function scrollDetailTop() {
    if (detailLenis && typeof detailLenis.scrollTo === 'function') {
      detailLenis.scrollTo(0, { immediate: true, force: true });
    }
  }

  // ---------- Dọn transform & Phản hồi nhấn / di chuột GSAP ----------
  function resetCardTransforms(card) {
    if (!card || !gsap) return;
    const targets = [
      card,
      ...Array.from(
        card.querySelectorAll('.lite-subject-icon, .lite-subject-arrow, .lite-section-icon, .lite-section-arrow')
      ),
    ];
    gsap.killTweensOf(targets, 'x,y,scale,scaleX,scaleY,rotation');
    gsap.set(targets, { clearProps: 'transform' });
  }

  function resolveHoverScale(el) {
    if (el.classList.contains('lite-subject-card')) return 1.022;
    if (el.classList.contains('lite-section-card')) return 1.012;
    if (el.id === 'liteBack') return 1.05;
    if (el.id === 'liteGradeBtn') return 1.04;
    if (el.classList.contains('lite-upload-btn')) return 1.03;
    if (el.classList.contains('lite-detail-close')) return 1.16;
    return 1;
  }

  function bindFluidInteractions(root, isBusyFn) {
    if (fluidBound || !root) return;
    fluidBound = true;
    let pressedEl = null;

    function releasePress() {
      if (!pressedEl) return;
      const el = pressedEl;
      pressedEl = null;
      el.classList.remove('is-pressed');

      const isCard =
        el.classList.contains('lite-subject-card') ||
        el.classList.contains('lite-section-card');

      if (isCard && (isBusyFn?.() || el.style.visibility === 'hidden')) {
        resetCardTransforms(el);
        return;
      }

      if (gsap && !isReduced()) {
        const isHovered = el.matches(':hover') && canHover();
        const targetScale = isHovered ? resolveHoverScale(el) : 1;
        gsap.to(el, {
          scale: targetScale,
          duration: 0.34,
          ease: 'appleSpring',
          overwrite: 'auto',
          clearProps: targetScale === 1 && !el.classList.contains('lite-row') ? 'transform' : '',
        });
      }
    }

    root.addEventListener(
      'pointerdown',
      (e) => {
        if (e.button !== undefined && e.button !== 0) return;
        if (isBusyFn?.()) return;

        const pressTarget = e.target.closest(
          '.lite-press, .lite-subject-card, .lite-section-card, .lite-row, .lite-grade-option, .lite-detail-close'
        );
        if (!pressTarget || pressTarget.disabled) return;

        releasePress();
        pressedEl = pressTarget;
        pressedEl.classList.add('is-pressed');

        if (gsap && !isReduced()) {
          const isCard =
            pressTarget.classList.contains('lite-subject-card') ||
            pressTarget.classList.contains('lite-section-card') ||
            pressTarget.classList.contains('lite-row');
          gsap.to(pressTarget, {
            scale: isCard ? 0.965 : 0.91,
            duration: 0.085,
            ease: 'power2.out',
            overwrite: 'auto',
          });
        }
      },
      { passive: true }
    );

    global.addEventListener('pointerup', releasePress, { passive: true });
    global.addEventListener('pointercancel', releasePress, { passive: true });
  }

  function bindSubjectCardHover(card, iconBox, arrow, isBusyFn) {
    if (!canHover() || !card) return;
    card.addEventListener('pointerenter', () => {
      if (isReduced() || isBusyFn?.() || card.style.visibility === 'hidden') return;
      gsap.to(card, { y: -5, scale: 1.022, duration: 0.34, ease: 'appleSpring', overwrite: 'auto' });
      if (iconBox) gsap.to(iconBox, { y: -3, scale: 1.12, duration: 0.38, ease: 'back.out(2.0)', overwrite: 'auto' });
      if (arrow) gsap.to(arrow, { x: 3, scale: 1.08, duration: 0.34, ease: 'back.out(2.0)', overwrite: 'auto' });
    });
    card.addEventListener('pointerleave', () => {
      if (isBusyFn?.() || card.style.visibility === 'hidden') return;
      if (isReduced()) {
        resetCardTransforms(card);
        return;
      }
      gsap.to(card, { y: 0, scale: 1, duration: 0.3, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (iconBox) gsap.to(iconBox, { y: 0, scale: 1, duration: 0.3, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (arrow) gsap.to(arrow, { x: 0, scale: 1, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
    });
  }

  function bindHeroHover(hero, core, ringInner, ringOuter) {
    if (!canHover() || !hero) return;
    hero.addEventListener('pointerenter', () => {
      if (isReduced() || hero.classList.contains('is-morphing')) return;
      if (core) gsap.to(core, { y: -3, scale: 1.1, duration: 0.42, ease: 'back.out(2.1)', overwrite: 'auto' });
      if (ringInner) gsap.to(ringInner, { rotation: 30, scale: 1.04, duration: 0.5, ease: 'appleBounce', overwrite: 'auto' });
      if (ringOuter) gsap.to(ringOuter, { rotation: -20, scale: 1.03, duration: 0.5, ease: 'appleBounce', overwrite: 'auto' });
    });
    hero.addEventListener('pointerleave', () => {
      const targets = [core, ringInner, ringOuter].filter(Boolean);
      if (isReduced()) {
        if (targets.length) gsap.set(targets, { clearProps: 'transform' });
        return;
      }
      if (core) gsap.to(core, { y: 0, scale: 1, duration: 0.34, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (ringInner) gsap.to(ringInner, { rotation: 0, scale: 1, duration: 0.38, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (ringOuter) gsap.to(ringOuter, { rotation: 0, scale: 1, duration: 0.38, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
    });
  }

  function bindSectionCardHover(card, iconWrap, arrow, isBusyFn) {
    if (!canHover() || !card) return;
    card.addEventListener('pointerenter', () => {
      if (isReduced() || isBusyFn?.() || card.style.visibility === 'hidden') return;
      gsap.to(card, { y: -3, x: 4, scale: 1.012, duration: 0.34, ease: 'appleSpring', overwrite: 'auto' });
      if (iconWrap) gsap.to(iconWrap, { scale: 1.14, rotation: -7, duration: 0.38, ease: 'back.out(2.1)', overwrite: 'auto' });
      if (arrow) gsap.to(arrow, { x: 4, scale: 1.1, duration: 0.34, ease: 'back.out(2.0)', overwrite: 'auto' });
    });
    card.addEventListener('pointerleave', () => {
      if (isBusyFn?.() || card.style.visibility === 'hidden') return;
      if (isReduced()) {
        resetCardTransforms(card);
        return;
      }
      gsap.to(card, { y: 0, x: 0, scale: 1, duration: 0.3, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (iconWrap) gsap.to(iconWrap, { scale: 1, rotation: 0, duration: 0.3, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (arrow) gsap.to(arrow, { x: 0, scale: 1, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
    });
  }

  function bindHeaderButtonSprings(backBtn, backIcon, gradeBtn) {
    if (!canHover()) return;
    if (backBtn) {
      backBtn.addEventListener('pointerenter', () => {
        if (isReduced()) return;
        gsap.to(backBtn, { scale: 1.05, duration: 0.3, ease: 'appleBounce', overwrite: 'auto' });
        if (backIcon) gsap.to(backIcon, { x: -3.5, duration: 0.3, ease: 'appleBounce', overwrite: 'auto' });
      });
      backBtn.addEventListener('pointerleave', () => {
        if (isReduced()) {
          gsap.set([backBtn, backIcon].filter(Boolean), { clearProps: 'transform' });
          return;
        }
        gsap.to(backBtn, { scale: 1, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
        if (backIcon) gsap.to(backIcon, { x: 0, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      });
    }
    if (gradeBtn) {
      gradeBtn.addEventListener('pointerenter', () => {
        if (isReduced()) return;
        gsap.to(gradeBtn, { scale: 1.04, duration: 0.3, ease: 'appleBounce', overwrite: 'auto' });
      });
      gradeBtn.addEventListener('pointerleave', () => {
        if (isReduced()) {
          gsap.set(gradeBtn, { clearProps: 'transform' });
          return;
        }
        gsap.to(gradeBtn, { scale: 1, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      });
    }
  }

  function bindCloseButtonHover(closeBtn) {
    if (!canHover() || !closeBtn) return;
    closeBtn.addEventListener('pointerenter', () => {
      if (isReduced()) return;
      gsap.to(closeBtn, { scale: 1.16, rotation: 90, duration: 0.34, ease: 'back.out(2.2)', overwrite: 'auto' });
    });
    closeBtn.addEventListener('pointerleave', () => {
      if (isReduced()) {
        gsap.set(closeBtn, { clearProps: 'transform' });
        return;
      }
      gsap.to(closeBtn, { scale: 1, rotation: 0, duration: 0.3, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
    });
  }

  function bindUploadButtonHover(uploadBtn, uploadIcon) {
    if (!canHover() || !uploadBtn) return;
    uploadBtn.addEventListener('pointerenter', () => {
      if (isReduced()) return;
      gsap.to(uploadBtn, { y: -2, scale: 1.03, duration: 0.32, ease: 'appleBounce', overwrite: 'auto' });
      if (uploadIcon) gsap.to(uploadIcon, { rotation: 90, scale: 1.15, duration: 0.4, ease: 'back.out(2.2)', overwrite: 'auto' });
    });
    uploadBtn.addEventListener('pointerleave', () => {
      if (isReduced()) {
        gsap.set([uploadBtn, uploadIcon].filter(Boolean), { clearProps: 'transform' });
        return;
      }
      gsap.to(uploadBtn, { y: 0, scale: 1, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (uploadIcon) gsap.to(uploadIcon, { rotation: 0, scale: 1, duration: 0.32, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
    });
  }

  function bindRowHover(row, idxBadge, go) {
    if (!canHover() || !row) return;
    row.addEventListener('pointerenter', () => {
      if (isReduced()) return;
      gsap.to(row, { x: 5, duration: 0.3, ease: 'appleBounce', overwrite: 'auto' });
      if (idxBadge) gsap.to(idxBadge, { scale: 1.1, rotation: -5, duration: 0.36, ease: 'back.out(2.2)', overwrite: 'auto' });
      if (go) gsap.to(go, { x: 3, duration: 0.3, ease: 'appleBounce', overwrite: 'auto' });
    });
    row.addEventListener('pointerleave', () => {
      if (isReduced()) {
        gsap.set([row, idxBadge, go].filter(Boolean), { clearProps: 'transform' });
        return;
      }
      gsap.to(row, { x: 0, scale: 1, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (idxBadge) gsap.to(idxBadge, { scale: 1, rotation: 0, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
      if (go) gsap.to(go, { x: 0, duration: 0.28, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform' });
    });
  }

  // ---------- Home Intro Bounce (chạy ngay sau khi tải xong DB & ẩn #kvBoot) ----------
  function collectHomeIntroTargets(homeStage) {
    if (!homeStage) return { banner: null, cards: [], empty: null };
    return {
      banner: homeStage.querySelector('.lite-home-banner'),
      cards: Array.from(homeStage.querySelectorAll('.lite-subject-card')),
      empty: homeStage.querySelector('.lite-subjects-empty'),
    };
  }

  function clearHomeIntroTargets(homeStage) {
    if (!gsap || !homeStage) return;
    const { banner, cards, empty } = collectHomeIntroTargets(homeStage);
    const list = [homeStage, banner, empty, ...cards].filter(Boolean);
    if (list.length) gsap.set(list, { clearProps: 'transform,opacity,visibility' });
  }

  function prepareHomeIntro(homeStage, subjectOpen) {
    if (!homeStage || !gsap || subjectOpen || isReduced()) {
      introPrepared = false;
      clearHomeIntroTargets(homeStage);
      return;
    }
    const { banner, cards, empty } = collectHomeIntroTargets(homeStage);
    gsap.killTweensOf([homeStage, banner, empty, ...cards].filter(Boolean));
    gsap.set(homeStage, { clearProps: 'opacity' });
    if (banner) gsap.set(banner, { y: -18, scale: 0.9, autoAlpha: 0 });
    if (cards.length) gsap.set(cards, { y: 24, scale: 0.86, autoAlpha: 0 });
    if (empty) gsap.set(empty, { y: 12, autoAlpha: 0 });
    introPrepared = true;
  }

  function playHomeIntroBounce(homeStage, subjectOpen) {
    if (!homeStage || !gsap || subjectOpen || isReduced()) {
      if (introPrepared) clearHomeIntroTargets(homeStage);
      introPrepared = false;
      return;
    }
    const { banner, cards, empty } = collectHomeIntroTargets(homeStage);
    introPrepared = false;
    gsap.set(homeStage, { clearProps: 'opacity' });

    if (banner) {
      gsap.fromTo(
        banner,
        { y: -18, scale: 0.9, autoAlpha: 0 },
        {
          y: 0,
          scale: 1,
          autoAlpha: 1,
          duration: 0.48,
          ease: 'appleBounce',
          overwrite: 'auto',
          clearProps: 'transform,opacity,visibility',
        }
      );
    }
    if (cards.length) {
      gsap.fromTo(
        cards,
        { y: 24, scale: 0.86, autoAlpha: 0 },
        {
          y: 0,
          scale: 1,
          autoAlpha: 1,
          duration: 0.54,
          stagger: 0.05,
          ease: 'back.out(1.75)',
          overwrite: 'auto',
          clearProps: 'transform,opacity,visibility',
        }
      );
    }
    if (empty) {
      gsap.fromTo(
        empty,
        { y: 12, autoAlpha: 0 },
        {
          y: 0,
          autoAlpha: 1,
          duration: 0.34,
          delay: 0.06,
          ease: 'appleSpring',
          overwrite: 'auto',
          clearProps: 'transform,opacity,visibility',
        }
      );
    }
  }

  function animateCardsEnter(homeStage) {
    if (!homeStage || !gsap || isReduced()) return;
    const cards = Array.from(homeStage.querySelectorAll('.lite-subject-card'));
    if (!cards.length) return;
    gsap.killTweensOf(cards);
    gsap.fromTo(
      cards,
      { y: 20, scale: 0.9, autoAlpha: 0 },
      {
        y: 0,
        scale: 1,
        autoAlpha: 1,
        duration: 0.46,
        stagger: Math.min(0.05, 0.24 / Math.max(1, cards.length)),
        ease: 'back.out(1.6)',
        overwrite: 'auto',
        clearProps: 'transform,opacity,visibility',
      }
    );
  }

  function animateScopeReveal(homeStage, subjectWrap, subjectOpen) {
    if (!gsap || isReduced()) return;
    if (subjectOpen && subjectWrap && !subjectWrap.hidden) {
      const hero = subjectWrap.querySelector('.lite-subject-hero');
      const secCards = Array.from(subjectWrap.querySelectorAll('.lite-section-card'));
      const targets = [hero, ...secCards].filter(Boolean);
      if (!targets.length) return;
      gsap.killTweensOf(targets);
      gsap.fromTo(
        targets,
        { y: 14, scale: 0.96, autoAlpha: 0 },
        {
          y: 0,
          scale: 1,
          autoAlpha: 1,
          duration: 0.36,
          stagger: 0.045,
          ease: 'appleSpring',
          overwrite: 'auto',
          clearProps: 'transform,opacity,visibility',
        }
      );
      return;
    }
    if (!homeStage || homeStage.hidden) return;
    const cards = Array.from(homeStage.querySelectorAll('.lite-subject-card'));
    if (cards.length) {
      animateCardsEnter(homeStage);
      return;
    }
    const empty = homeStage.querySelector('.lite-subjects-empty');
    if (empty) {
      gsap.killTweensOf(empty);
      gsap.fromTo(
        empty,
        { y: 10, autoAlpha: 0 },
        {
          y: 0,
          autoAlpha: 1,
          duration: 0.3,
          ease: 'appleSpring',
          overwrite: 'auto',
          clearProps: 'transform,opacity,visibility',
        }
      );
    }
  }

  function prepareShellReturn(homeStage, subjectWrap, subjectOpen) {
    if (!gsap || isReduced()) {
      clearShellReturn(homeStage, subjectWrap);
      return;
    }
    if (subjectOpen && subjectWrap && !subjectWrap.hidden) {
      const hero = subjectWrap.querySelector('.lite-subject-hero');
      const secCards = Array.from(subjectWrap.querySelectorAll('.lite-section-card'));
      const targets = [hero, ...secCards].filter(Boolean);
      if (!targets.length) return;
      gsap.killTweensOf(targets);
      gsap.set(targets, { y: 14, scale: 0.96, autoAlpha: 0 });
      return;
    }
    prepareHomeIntro(homeStage, false);
  }

  function playShellReturn(homeStage, subjectWrap, subjectOpen) {
    if (!gsap || isReduced()) {
      clearShellReturn(homeStage, subjectWrap);
      return;
    }
    if (subjectOpen && subjectWrap && !subjectWrap.hidden) {
      animateScopeReveal(homeStage, subjectWrap, true);
      return;
    }
    playHomeIntroBounce(homeStage, false);
  }

  function clearShellReturn(homeStage, subjectWrap) {
    introPrepared = false;
    clearHomeIntroTargets(homeStage);
    if (gsap && subjectWrap) {
      const hero = subjectWrap.querySelector('.lite-subject-hero');
      const secCards = Array.from(subjectWrap.querySelectorAll('.lite-section-card'));
      const targets = [hero, ...secCards].filter(Boolean);
      if (targets.length) {
        gsap.killTweensOf(targets);
        gsap.set(targets, { clearProps: 'transform,opacity,visibility' });
      }
    }
  }

  function destroyAll() {
    destroyDetailLenis();
    destroyPageLenis();
  }

  global.LiteMotionFX = {
    getStageEase,
    syncPageLenis,
    stopPageLenis,
    startPageLenis,
    scrollPageInstant,
    destroyPageLenis,
    initDetailLenis,
    scrollDetailTop,
    destroyDetailLenis,
    resetCardTransforms,
    bindFluidInteractions,
    bindSubjectCardHover,
    bindHeroHover,
    bindSectionCardHover,
    bindHeaderButtonSprings,
    bindCloseButtonHover,
    bindUploadButtonHover,
    bindRowHover,
    prepareHomeIntro,
    playHomeIntroBounce,
    prepareShellReturn,
    playShellReturn,
    clearShellReturn,
    animateCardsEnter,
    animateScopeReveal,
    isIntroPrepared: () => introPrepared,
    destroyAll,
  };
})(window);
