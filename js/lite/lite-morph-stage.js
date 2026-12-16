/**
 * js/lite/lite-morph-stage.js
 * Hiệu ứng biến hình đặc liên tục trên GPU (opacity = 1, 0 reflow trong onUpdate)
 * giữa Thẻ Môn Trang chủ (.lite-subject-card) và Khung Môn lớn (.lite-subject-hero) + 3 thẻ Phân hệ.
 * Bao gồm đủ 5 lớp chống giật trên màn hình hẹp (<= 900px):
 *  1. Không ghi đè padding: 0 lên .is-morphing để tâm icon & tiêu đề khớp 0.00px.
 *  2. Chỉ áp white-space: nowrap cho tiêu đề 1 dòng; khóa width cho tiêu đề nhiều dòng.
 *  3. Đo toàn bộ rect TRƯỚC khi ẩn #liteBack hoặc đổi theme khi đóng.
 *  4. Dừng & đồng bộ pageLenis trong suốt morph để chống trượt bù vị trí cuộn.
 *  5. Kết hợp thanh cuộn ẩn (scrollbar-width: none) tránh dịch ngang 15px trên Windows.
 */
(function (global) {
  'use strict';

  const STAGE_OPEN_DURATION = 0.46;
  const STAGE_CLOSE_DURATION = 0.44;
  const STACK_MQ = '(max-width: 900px) and (min-height: 501px)';

  let stageMorphTl = null;
  let stageDir = null;
  let stageSubject = null;
  let homeScrollY = 0;

  const st = () => global.LiteState;
  const fx = () => global.LiteMotionFX;
  const theme = () => global.LiteTheme;

  function getEase() {
    return fx()?.getStageEase?.() || 'power2.out';
  }

  function setStageMorphing(active) {
    const view = st().qs('#liteView');
    if (view) view.classList.toggle('is-morphing', Boolean(active));
    if (active) fx()?.stopPageLenis?.();
    else fx()?.startPageLenis?.();
  }

  function clampDelta(v, maxAbs) {
    return Math.min(maxAbs, Math.max(-maxAbs, v));
  }

  function clearAllHomeVisibility(resetTransforms) {
    const homeStage = st().qs('#liteHomeStage');
    if (!homeStage) return;
    st().qsa('.lite-subject-card', homeStage).forEach((card) => {
      card.style.visibility = '';
      if (resetTransforms) fx()?.resetCardTransforms?.(card);
    });
  }

  function lockOutgoingWrap(wrapEl, rect) {
    if (!wrapEl || !rect) return;
    wrapEl.style.setProperty('position', 'fixed', 'important');
    wrapEl.style.setProperty('left', `${rect.left}px`, 'important');
    wrapEl.style.setProperty('top', `${rect.top}px`, 'important');
    wrapEl.style.setProperty('right', 'auto', 'important');
    wrapEl.style.setProperty('bottom', 'auto', 'important');
    wrapEl.style.width = `${rect.width}px`;
    wrapEl.style.height = `${rect.height}px`;
  }

  function unlockOutgoingWrap(wrapEl) {
    if (!wrapEl) return;
    wrapEl.style.removeProperty('position');
    wrapEl.style.removeProperty('left');
    wrapEl.style.removeProperty('top');
    wrapEl.style.removeProperty('right');
    wrapEl.style.removeProperty('bottom');
    wrapEl.style.width = '';
    wrapEl.style.height = '';
  }

  function readMorphElements(hero) {
    const { qs, qsa } = st();
    return {
      heroEmblem: qs('.lite-hero-emblem', hero),
      heroCore: qs('.lite-hero-core', hero),
      heroTitle: qs('.lite-hero-title', hero),
      heroRings: qsa('.lite-hero-ring', hero),
      heroArrow: qs('.lite-hero-arrow', hero),
    };
  }

  function buildHeroCardMorpher(hero, heroSlot, cardEl, fixedHeroRect, fixedCardRect) {
    const { qs } = st();
    const gsap = global.gsap;
    const { heroEmblem, heroCore, heroTitle, heroRings, heroArrow } = readMorphElements(hero);
    const animChildren = [heroEmblem, heroCore, heroTitle, ...heroRings, heroArrow].filter(Boolean);

    // Đọc toàn bộ rect & computed style trong 1 pass duy nhất trước khi ghi style
    const heroRect = fixedHeroRect || heroSlot.getBoundingClientRect();
    const baseW = Math.max(1, heroRect.width);
    const baseH = Math.max(1, heroRect.height);
    const baseRadius = parseFloat(getComputedStyle(hero).borderTopLeftRadius) || 22;
    const heroCoreRect1 = heroCore ? heroCore.getBoundingClientRect() : heroRect;
    const heroTitleRect1 = heroTitle ? heroTitle.getBoundingClientRect() : heroRect;
    const heroCoreW = heroCoreRect1.width || 92;
    const heroTitlePx = heroTitle ? parseFloat(getComputedStyle(heroTitle).fontSize) || 38 : 38;
    const heroBorderL = hero.clientLeft || 1.5;
    const heroBorderT = hero.clientTop || 1.5;

    const rawCardRect = cardEl.getBoundingClientRect();
    const shiftX = fixedCardRect ? fixedCardRect.left - rawCardRect.left : 0;
    const shiftY = fixedCardRect ? fixedCardRect.top - rawCardRect.top : 0;
    const cardRect = fixedCardRect || rawCardRect;
    const cardIconEl = qs('.lite-subject-icon', cardEl);
    const cardTitleEl = qs('.lite-subject-name', cardEl);
    const cardArrowEl = qs('.lite-subject-arrow', cardEl);

    const shiftRect = (r) =>
      r ? { left: r.left + shiftX, top: r.top + shiftY, width: r.width, height: r.height } : null;
    const cardIconRect = cardIconEl ? shiftRect(cardIconEl.getBoundingClientRect()) : cardRect;
    const cardTitleRect = cardTitleEl ? shiftRect(cardTitleEl.getBoundingClientRect()) : cardRect;
    const cardArrowRect = cardArrowEl ? shiftRect(cardArrowEl.getBoundingClientRect()) : null;

    const cardIconW = cardIconRect.width || 78;
    const cardTitlePx = cardTitleEl ? parseFloat(getComputedStyle(cardTitleEl).fontSize) || 23 : 23;
    const arrowW = cardArrowRect ? cardArrowRect.width : 48;
    const arrowH = cardArrowRect ? cardArrowRect.height : 48;

    const heroTitleMultiLine = heroTitleRect1.height > heroTitlePx * 1.55;
    const cardTitleMultiLine = cardTitleRect.height > cardTitlePx * 1.55;
    const isSingleLineTitle = !heroTitleMultiLine && !cardTitleMultiLine;

    // Ghi style sau khi đã hoàn tất bước đọc
    if (heroArrow) {
      heroArrow.style.left = '0px';
      heroArrow.style.top = '0px';
      heroArrow.style.width = `${arrowW.toFixed(1)}px`;
      heroArrow.style.height = `${arrowH.toFixed(1)}px`;
    }

    if (heroSlot) heroSlot.style.height = `${heroRect.height}px`;
    hero.classList.add('is-morphing');
    hero.style.transformOrigin = '0 0';
    hero.style.width = `${baseW.toFixed(2)}px`;
    hero.style.height = `${baseH.toFixed(2)}px`;
    hero.style.opacity = '1';

    if (heroTitle) {
      if (isSingleLineTitle) {
        heroTitle.style.whiteSpace = 'nowrap';
      } else {
        heroTitle.style.width = `${heroTitleRect1.width.toFixed(1)}px`;
      }
    }

    const coreRelCx = heroCoreRect1.left + heroCoreRect1.width * 0.5 - heroRect.left;
    const coreRelCy = heroCoreRect1.top + heroCoreRect1.height * 0.5 - heroRect.top;
    const titleRelCx = heroTitleRect1.left + heroTitleRect1.width * 0.5 - heroRect.left;
    const titleRelCy = heroTitleRect1.top + heroTitleRect1.height * 0.5 - heroRect.top;

    const coreScale0 = cardIconW / Math.max(1, heroCoreW);
    const cardIconCx = cardIconRect.left + cardIconRect.width * 0.5;
    const cardIconCy = cardIconRect.top + cardIconRect.height * 0.5;
    const heroCoreCx1 = heroRect.left + coreRelCx;
    const heroCoreCy1 = heroRect.top + coreRelCy;

    const titleScale0 = cardTitlePx / Math.max(1, heroTitlePx);
    const cardTitleCx = cardTitleRect.left + cardTitleRect.width * 0.5;
    const cardTitleCy = cardTitleRect.top + cardTitleRect.height * 0.5;
    const heroTitleCx1 = heroRect.left + titleRelCx;
    const heroTitleCy1 = heroRect.top + titleRelCy;

    const cardArrowCx = cardArrowRect
      ? cardArrowRect.left + arrowW * 0.5
      : cardRect.left + cardRect.width * 0.5;
    const cardArrowCy = cardArrowRect
      ? cardArrowRect.top + arrowH * 0.5
      : cardRect.top + cardRect.height * 0.78;
    const arrowRx = (cardArrowCx - cardRect.left) / Math.max(1, cardRect.width);
    const arrowRy = (cardArrowCy - cardRect.top) / Math.max(1, cardRect.height);
    const arrowAx = arrowRx * baseW - (heroBorderL + arrowW * 0.5);
    const arrowAy = arrowRy * baseH - (heroBorderT + arrowH * 0.5);
    const isStackMode = Boolean(global.matchMedia?.(STACK_MQ)?.matches);
    let lastBorderRadiusX = null;
    let lastBorderRadiusY = null;

    function applyFrame(t) {
      const u = 1 - t;
      const curLeft = cardRect.left + (heroRect.left - cardRect.left) * t;
      const curTop = cardRect.top + (heroRect.top - cardRect.top) * t;
      const curW = cardRect.width + (baseW - cardRect.width) * t;
      const curH = cardRect.height + (baseH - cardRect.height) * t;
      const sx = Math.max(0.05, curW / baseW);
      const sy = Math.max(0.05, curH / baseH);
      const rx = baseRadius / sx;
      const ry = baseRadius / sy;

      hero.style.transform = `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0) scale(${sx.toFixed(5)}, ${sy.toFixed(5)})`;
      if (
        t === 0 ||
        t === 1 ||
        lastBorderRadiusX === null ||
        Math.abs(rx - lastBorderRadiusX) > 0.5 ||
        Math.abs(ry - lastBorderRadiusY) > 0.5
      ) {
        hero.style.borderRadius = `${rx.toFixed(2)}px / ${ry.toFixed(2)}px`;
        lastBorderRadiusX = rx;
        lastBorderRadiusY = ry;
      }

      if (heroEmblem) {
        const es = coreScale0 + (1 - coreScale0) * t;
        const desiredCx = cardIconCx + (heroCoreCx1 - cardIconCx) * t;
        const desiredCy = cardIconCy + (heroCoreCy1 - cardIconCy) * t;
        const tx = (desiredCx - curLeft) / sx - coreRelCx;
        const ty = (desiredCy - curTop) / sy - coreRelCy;
        heroEmblem.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${(es / sx).toFixed(4)}, ${(es / sy).toFixed(4)})`;
      }

      if (heroTitle) {
        const ts = titleScale0 + (1 - titleScale0) * t;
        const desiredCx = cardTitleCx + (heroTitleCx1 - cardTitleCx) * t;
        const desiredCy = cardTitleCy + (heroTitleCy1 - cardTitleCy) * t;
        const tx = (desiredCx - curLeft) / sx - titleRelCx;
        const ty = (desiredCy - curTop) / sy - titleRelCy;
        heroTitle.style.transform = `translate3d(${tx.toFixed(2)}px, ${ty.toFixed(2)}px, 0) scale(${(ts / sx).toFixed(4)}, ${(ts / sy).toFixed(4)})`;
      }

      if (heroRings.length) {
        const ringOp = Math.max(0, Math.min(1, t * 1.12 - 0.06));
        const ringScale = 0.76 + 0.24 * t;
        heroRings.forEach((ring) => {
          ring.style.opacity = ringOp.toFixed(3);
          ring.style.transform = `scale(${ringScale.toFixed(3)})`;
        });
      }

      if (heroArrow) {
        const arrowOp = Math.max(0, Math.min(1, (u - 0.14) / 0.86));
        const arrowScale = (isStackMode ? 0.68 : 0.6) + (isStackMode ? 0.32 : 0.4) * arrowOp;
        heroArrow.style.opacity = arrowOp.toFixed(3);
        heroArrow.style.transform = `translate3d(${arrowAx.toFixed(2)}px, ${arrowAy.toFixed(2)}px, 0) scale(${(arrowScale / sx).toFixed(4)}, ${(arrowScale / sy).toFixed(4)})`;
      }
    }

    function cleanup() {
      hero.classList.remove('is-morphing');
      if (heroSlot) heroSlot.style.height = '';
      if (heroTitle) {
        heroTitle.style.whiteSpace = '';
        heroTitle.style.width = '';
      }
      if (gsap) {
        gsap.set(hero, { clearProps: 'left,top,width,height,borderRadius,transform,transformOrigin,opacity' });
        gsap.set(animChildren, {
          clearProps: 'width,height,padding,fontSize,transform,transformOrigin,opacity,visibility,left,top,right,bottom',
        });
      }
    }

    return { cardRect, heroRect, applyFrame, cleanup };
  }

  function finishStage(finalState, morpher, ctx) {
    const { qs, qsa } = st();
    const gsap = global.gsap;
    const homeStage = qs('#liteHomeStage');
    const subjectWrap = qs('#liteSubjectStage');

    if (morpher) morpher.cleanup();
    if (homeStage) unlockOutgoingWrap(homeStage);
    if (subjectWrap) unlockOutgoingWrap(subjectWrap);
    clearAllHomeVisibility(true);

    if (homeStage) {
      const allHomeEls = [qs('.lite-home-banner', homeStage), ...qsa('.lite-subject-card', homeStage)].filter(Boolean);
      if (gsap && allHomeEls.length) gsap.set(allHomeEls, { clearProps: 'transform,opacity,visibility' });
      if (gsap) gsap.set(homeStage, { clearProps: 'opacity' });
      homeStage.classList.remove('lite-stage-outgoing');
    }

    if (subjectWrap) {
      const secCardsNow = qsa('.lite-section-card', subjectWrap);
      if (gsap && secCardsNow.length) gsap.set(secCardsNow, { clearProps: 'transform,opacity,visibility' });
      if (gsap) gsap.set(subjectWrap, { clearProps: 'opacity' });
      subjectWrap.classList.remove('lite-stage-outgoing');
    }

    if (finalState === 'subject') {
      if (homeStage) homeStage.hidden = true;
      if (subjectWrap) subjectWrap.hidden = false;
      const targetScroll = ctx && typeof ctx.subjectScrollY === 'number' ? ctx.subjectScrollY : 0;
      void subjectWrap?.offsetHeight;
      if (Math.abs((global.scrollY || 0) - targetScroll) > 1) {
        fx()?.scrollPageInstant?.(targetScroll);
      }
    } else {
      if (subjectWrap) subjectWrap.hidden = true;
      if (homeStage) homeStage.hidden = false;
      void homeStage?.offsetHeight;
      if (Math.abs((global.scrollY || 0) - homeScrollY) > 1) {
        fx()?.scrollPageInstant?.(homeScrollY);
      }
    }

    stageMorphTl = null;
    stageDir = null;
    stageSubject = null;
    setStageMorphing(false);
  }

  function completeStageMorph() {
    if (!stageMorphTl) return;
    const tl = stageMorphTl;
    tl.progress(tl.reversed() ? 0 : 1);
    if (stageMorphTl === tl) {
      if (tl._cleanupFn) tl._cleanupFn(tl.reversed());
      tl.kill();
      stageMorphTl = null;
    }
  }

  function transitionHomeToSubject(subjectName, opts) {
    const { qs, qsa, isReduced, showBackButton } = st();
    const gsap = global.gsap;
    const animate = opts?.animate !== false;
    const renderSubject = opts?.renderSubject;
    const homeStage = qs('#liteHomeStage');
    const subjectWrap = qs('#liteSubjectStage');
    if (!homeStage || !subjectWrap) return;

    if (stageMorphTl && animate && gsap && !isReduced()) {
      if (stageSubject === subjectName) {
        stageDir = 'open';
        theme().applyTheme(subjectName);
        showBackButton(true);
        if (stageMorphTl._origin === 'open') stageMorphTl.play();
        else stageMorphTl.reverse();
        return;
      }
      completeStageMorph();
    } else if (stageMorphTl) {
      completeStageMorph();
    }

    if (!homeStage.hidden) {
      homeScrollY = animate ? global.scrollY : 0;
    }

    const allHomeElsInit = [qs('.lite-home-banner', homeStage), ...qsa('.lite-subject-card', homeStage)].filter(Boolean);
    if (gsap && allHomeElsInit.length) {
      gsap.killTweensOf(allHomeElsInit);
      gsap.set(allHomeElsInit, { clearProps: 'transform,opacity,visibility' });
    }

    const clickedCard = global.LiteHome?.getHomeCard?.(subjectName) || null;
    clearAllHomeVisibility(true);
    const startCardRect = clickedCard ? clickedCard.getBoundingClientRect() : null;
    const startHomeRect = !homeStage.hidden ? homeStage.getBoundingClientRect() : null;

    fx()?.stopPageLenis?.();

    theme().applyTheme(subjectName);
    showBackButton(true);
    renderSubject?.(subjectName);

    if (!animate || !gsap || isReduced() || !clickedCard || !startCardRect || startCardRect.width < 10) {
      unlockOutgoingWrap(homeStage);
      unlockOutgoingWrap(subjectWrap);
      clearAllHomeVisibility(true);
      homeStage.classList.remove('lite-stage-outgoing');
      homeStage.hidden = true;
      subjectWrap.classList.remove('lite-stage-outgoing');
      subjectWrap.hidden = false;
      if (global.scrollY > 0) fx()?.scrollPageInstant?.(0);
      stageDir = null;
      stageSubject = null;
      fx()?.startPageLenis?.();
      return;
    }

    // Khóa homeStage cố định tại đúng tọa độ đã cuộn và hiện subjectWrap TRƯỚC khi đặt scroll về 0 để không sập chiều cao hay nháy lên đầu trang
    homeStage.classList.add('lite-stage-outgoing');
    if (startHomeRect) lockOutgoingWrap(homeStage, startHomeRect);
    unlockOutgoingWrap(subjectWrap);
    subjectWrap.classList.remove('lite-stage-outgoing');
    subjectWrap.hidden = false;
    if (global.scrollY > 0) fx()?.scrollPageInstant?.(0);

    const heroSlot = qs('.lite-hero-slot', subjectWrap);
    const hero = qs('.lite-subject-hero', subjectWrap);
    const secCards = qsa('.lite-section-card', subjectWrap);
    const secRects = secCards.map((card) => card.getBoundingClientRect());

    const morpher = buildHeroCardMorpher(hero, heroSlot, clickedCard, null, startCardRect);
    morpher.applyFrame(0);
    clickedCard.style.visibility = 'hidden';

    setStageMorphing(true);
    stageDir = 'open';
    stageSubject = subjectName;
    const morphState = { t: 0 };
    const ctx = { subjectScrollY: 0 };
    const ease = getEase();

    const tl = gsap.timeline({
      onComplete: () => finishStage('subject', morpher, ctx),
      onReverseComplete: () => finishStage('home', morpher, ctx),
    });
    tl._origin = 'open';
    tl._cleanupFn = (isRev) => finishStage(isRev ? 'home' : 'subject', morpher, ctx);
    stageMorphTl = tl;

    tl.to(
      morphState,
      {
        t: 1,
        duration: STAGE_OPEN_DURATION,
        ease,
        onUpdate: () => morpher.applyFrame(morphState.t),
      },
      0
    );

    const banner = qs('.lite-home-banner', homeStage);
    const otherHomeCards = qsa('.lite-subject-card', homeStage).filter((c) => c !== clickedCard);
    const outgoingEls = [banner, ...otherHomeCards].filter(Boolean);
    if (outgoingEls.length) {
      tl.to(
        outgoingEls,
        {
          scale: 0.84,
          y: 12,
          autoAlpha: 0,
          duration: 0.24,
          stagger: 0.015,
          ease: 'power2.out',
        },
        0
      );
    }

    if (secCards.length) {
      const heroCx = morpher.heroRect.left + morpher.heroRect.width * 0.5;
      const heroCy = morpher.heroRect.top + morpher.heroRect.height * 0.5;
      const isStackMode = Boolean(global.matchMedia?.(STACK_MQ)?.matches);

      secCards.forEach((card, i) => {
        const r = secRects[i];
        const cx = r.left + r.width * 0.5;
        const cy = r.top + r.height * 0.5;
        const dx = isStackMode ? 0 : clampDelta((heroCx - cx) * 0.14, 52);
        const dy = clampDelta((heroCy - cy) * (isStackMode ? 0.14 : 0.08), isStackMode ? 28 : 18);
        const staggerDelay = 0.05 + i * 0.032;

        tl.fromTo(
          card,
          { x: dx, y: dy, scale: 0.94, autoAlpha: 0 },
          {
            x: 0,
            y: 0,
            scale: 1,
            autoAlpha: 1,
            duration: Math.max(0.24, STAGE_OPEN_DURATION - staggerDelay),
            ease,
          },
          staggerDelay
        );
      });
    }
  }

  function transitionSubjectToHome(prevSubject, opts) {
    const { qs, qsa, isReduced, showBackButton } = st();
    const gsap = global.gsap;
    const animate = opts?.animate !== false;
    const homeStage = qs('#liteHomeStage');
    const subjectWrap = qs('#liteSubjectStage');
    if (!homeStage || !subjectWrap) return;

    if (stageMorphTl && animate && gsap && !isReduced()) {
      if (stageSubject === prevSubject) {
        stageDir = 'close';
        theme().applyTheme('home');
        showBackButton(false);
        if (stageMorphTl._origin === 'open') stageMorphTl.reverse();
        else stageMorphTl.play();
        return;
      }
      completeStageMorph();
    } else if (stageMorphTl) {
      completeStageMorph();
    }

    // Đo toàn bộ rect TRƯỚC khi ẩn #liteBack hoặc đổi theme (chống giật bố cục trên <= 900px)
    const subjectScrollY = global.scrollY;
    const hero = qs('.lite-subject-hero', subjectWrap);
    const heroSlot = qs('.lite-hero-slot', subjectWrap);
    const startHeroRect = hero ? hero.getBoundingClientRect() : null;
    const startWrapRect = subjectWrap.getBoundingClientRect();
    const secCards = qsa('.lite-section-card', subjectWrap);
    const secRects = secCards.map((card) => card.getBoundingClientRect());

    fx()?.stopPageLenis?.();
    theme().applyTheme('home');
    showBackButton(false);

    if (!animate || !gsap || isReduced() || !hero || !startHeroRect || startHeroRect.width < 10) {
      if (hero) {
        hero.classList.remove('is-morphing');
        if (gsap) gsap.set(hero, { clearProps: 'left,top,width,height,borderRadius,transform,opacity' });
      }
      if (heroSlot) heroSlot.style.height = '';
      unlockOutgoingWrap(subjectWrap);
      unlockOutgoingWrap(homeStage);
      subjectWrap.hidden = true;
      subjectWrap.classList.remove('lite-stage-outgoing');
      homeStage.hidden = false;
      homeStage.classList.remove('lite-stage-outgoing');
      clearAllHomeVisibility(true);
      const allHomeEls = [qs('.lite-home-banner', homeStage), ...qsa('.lite-subject-card', homeStage)].filter(Boolean);
      if (gsap && allHomeEls.length) gsap.set(allHomeEls, { clearProps: 'transform,opacity,visibility' });
      void homeStage.offsetHeight;
      fx()?.scrollPageInstant?.(homeScrollY);
      stageDir = null;
      stageSubject = null;
      fx()?.startPageLenis?.();
      return;
    }

    subjectWrap.classList.add('lite-stage-outgoing');
    lockOutgoingWrap(subjectWrap, startWrapRect);
    unlockOutgoingWrap(homeStage);
    homeStage.classList.remove('lite-stage-outgoing');
    homeStage.style.visibility = 'hidden';
    homeStage.hidden = false;

    const allHomeEls = [qs('.lite-home-banner', homeStage), ...qsa('.lite-subject-card', homeStage)].filter(Boolean);
    if (allHomeEls.length) gsap.set(allHomeEls, { clearProps: 'transform,opacity,visibility' });
    clearAllHomeVisibility(true);

    void homeStage.offsetHeight;
    fx()?.scrollPageInstant?.(homeScrollY);
    homeScrollY = Math.max(0, global.scrollY || 0);

    const targetCard = global.LiteHome?.getHomeCard?.(prevSubject) || null;
    if (!targetCard) {
      homeStage.style.visibility = '';
      unlockOutgoingWrap(subjectWrap);
      subjectWrap.hidden = true;
      subjectWrap.classList.remove('lite-stage-outgoing');
      fx()?.startPageLenis?.();
      return;
    }

    const morpher = buildHeroCardMorpher(hero, heroSlot, targetCard, startHeroRect, null);
    morpher.applyFrame(1);
    targetCard.style.visibility = 'hidden';
    homeStage.style.visibility = '';

    setStageMorphing(true);
    stageDir = 'close';
    stageSubject = prevSubject;
    const morphState = { t: 1 };
    const ctx = { subjectScrollY };
    const ease = getEase();

    const tl = gsap.timeline({
      onComplete: () => finishStage('home', morpher, ctx),
      onReverseComplete: () => finishStage('subject', morpher, ctx),
    });
    tl._origin = 'close';
    tl._cleanupFn = (isRev) => finishStage(isRev ? 'subject' : 'home', morpher, ctx);
    stageMorphTl = tl;

    if (secCards.length) {
      const heroCx = startHeroRect.left + startHeroRect.width * 0.5;
      const heroCy = startHeroRect.top + startHeroRect.height * 0.5;
      const isStackMode = Boolean(global.matchMedia?.(STACK_MQ)?.matches);

      secCards.forEach((card, i) => {
        const r = secRects[i];
        const cx = r.left + r.width * 0.5;
        const cy = r.top + r.height * 0.5;
        const dx = isStackMode ? 0 : clampDelta((heroCx - cx) * 0.14, 52);
        const dy = clampDelta((heroCy - cy) * (isStackMode ? 0.14 : 0.08), isStackMode ? 28 : 18);
        const staggerDelay = i * 0.012;

        tl.to(
          card,
          {
            x: dx,
            y: dy,
            scale: 0.94,
            autoAlpha: 0,
            duration: 0.15,
            ease: 'power2.out',
          },
          staggerDelay
        );
      });
    }

    tl.to(
      morphState,
      {
        t: 0,
        duration: STAGE_CLOSE_DURATION,
        ease,
        onUpdate: () => morpher.applyFrame(morphState.t),
      },
      0
    );

    const banner = qs('.lite-home-banner', homeStage);
    const otherHomeCards = qsa('.lite-subject-card', homeStage).filter((c) => c !== targetCard);
    const incomingEls = [banner, ...otherHomeCards].filter(Boolean);
    if (incomingEls.length) {
      incomingEls.forEach((el, idx) => {
        const delay = 0.02 + idx * 0.02;
        tl.fromTo(
          el,
          { scale: 0.86, y: 12, autoAlpha: 0 },
          {
            scale: 1,
            y: 0,
            autoAlpha: 1,
            duration: STAGE_CLOSE_DURATION - delay,
            ease,
          },
          delay
        );
      });
    }
  }

  global.LiteStageMorph = {
    STAGE_OPEN_DURATION,
    STAGE_CLOSE_DURATION,
    transitionHomeToSubject,
    transitionSubjectToHome,
    completeStageMorph,
    clearAllHomeVisibility,
    unlockOutgoingWrap,
    isMorphing: () => Boolean(stageMorphTl),
    getDirection: () => stageDir,
  };
})(window);
