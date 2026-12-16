/**
 * js/lite/lite-morph-detail.js
 * Hiệu ứng biến hình đặc liên tục trên GPU (opacity = 1, 0 reflow trong onUpdate)
 * giữa 1 trong 3 thẻ Phân hệ (.lite-section-card) và Bảng chi tiết (#liteDetailOverlay),
 * kèm đồng bộ lớp viền rỗng .lite-morph-border khi mở/thu full màn hình trên <= 900px.
 */
(function (global) {
  'use strict';

  let detailTl = null;

  const st = () => global.LiteState;
  const fx = () => global.LiteMotionFX;

  function getEase() {
    return fx()?.getStageEase?.() || 'power2.out';
  }

  function readSectionCardSpec(cardEl) {
    if (!cardEl) return null;
    const { qs } = st();
    const rect = cardEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return null;

    const titleEl = qs('.lite-section-title', cardEl);
    const descEl = qs('.lite-section-desc', cardEl);
    const iconEl = qs('.lite-section-icon', cardEl);
    const sideEl = qs('.lite-section-side', cardEl);

    const titleRect = titleEl ? titleEl.getBoundingClientRect() : rect;
    const descRect = descEl ? descEl.getBoundingClientRect() : rect;
    const iconRect = iconEl ? iconEl.getBoundingClientRect() : null;
    const sideRect = sideEl ? sideEl.getBoundingClientRect() : null;

    const titleFontSize = titleEl ? getComputedStyle(titleEl).fontSize : '22px';
    const descFontSize = descEl ? getComputedStyle(descEl).fontSize : '15px';
    const titlePx = parseFloat(titleFontSize) || 22;
    const descPx = parseFloat(descFontSize) || 15;
    const rawCardRadius = parseFloat(getComputedStyle(cardEl).borderTopLeftRadius);
    const radius = Number.isFinite(rawCardRadius) ? rawCardRadius : 22;

    return {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
      radius,
      titleFontSize,
      descFontSize,
      titlePx,
      descPx,
      titleMultiLine: titleRect.height > titlePx * 1.75,
      descMultiLine: descRect.height > descPx * 1.85,
      titleLeft: titleRect.left - rect.left,
      titleTop: titleRect.top - rect.top,
      descLeft: descRect.left - rect.left,
      descTop: descRect.top - rect.top,
      iconLeft: iconRect ? iconRect.left - rect.left : 28,
      iconTop: iconRect ? iconRect.top - rect.top : 40,
      iconW: iconRect ? iconRect.width : 58,
      iconH: iconRect ? iconRect.height : 58,
      sideRight: sideRect ? rect.right - sideRect.right : 28,
      sideTop: sideRect ? sideRect.top - rect.top : 48,
    };
  }

  function measurePanelMorphRest(panel, rectOverride) {
    if (!panel) return null;
    const { qs } = st();
    const h2 = qs('#liteDetailTitle', panel);
    const desc = qs('.lite-panel-desc', panel);
    if (!h2 || !desc) return null;

    const targetRect = rectOverride || panel.getBoundingClientRect();
    const h2Rect = h2.getBoundingClientRect();
    const pDescRect = desc.getBoundingClientRect();
    const panelCs = getComputedStyle(panel);
    const rawRadius = parseFloat(panelCs.borderTopLeftRadius);
    const baseRadius = Number.isFinite(rawRadius) ? rawRadius : 22;
    const isBorderless = (parseFloat(panelCs.borderTopWidth) || 0) < 0.5;

    panel._morphRest = {
      targetRect,
      baseRadius,
      isBorderless,
      morphBorder: qs('#liteDetailOverlay .lite-morph-border'),
      h2,
      desc,
      pills: qs('.lite-pills', panel),
      closeBtn: qs('.lite-detail-close', panel),
      quickActions: qs('.lite-quick-actions', panel),
      extra: qs('.lite-detail-extra', panel),
      morphIcon: qs('.lite-morph-sec-icon', panel),
      morphSide: qs('.lite-morph-sec-side', panel),
      targetTitlePx: parseFloat(getComputedStyle(h2).fontSize) || 27,
      targetDescPx: parseFloat(getComputedStyle(desc).fontSize) || 15,
      panelTitleLeft: h2Rect.left - targetRect.left,
      panelTitleTop: h2Rect.top - targetRect.top,
      panelDescLeft: pDescRect.left - targetRect.left,
      panelDescTop: pDescRect.top - targetRect.top,
      borderL: Number.isFinite(panel.clientLeft) ? panel.clientLeft : 0,
      borderT: Number.isFinite(panel.clientTop) ? panel.clientTop : 0,
      borderR: Number.isFinite(panel.clientLeft) ? panel.clientLeft : 0,
    };
    return panel._morphRest;
  }

  function setupDetailMorphChrome(panel, compact, modalRect) {
    const rest = panel?._morphRest;
    if (!rest || !compact) return;

    const baseW = Math.max(1, modalRect.width);
    const baseH = Math.max(1, modalRect.height);
    panel.style.transformOrigin = '0 0';
    panel.style.width = `${baseW.toFixed(2)}px`;
    panel.style.height = `${baseH.toFixed(2)}px`;
    panel.style.opacity = '1';

    rest._lastPanelRx = null;
    rest._lastPanelRy = null;

    if (rest.morphBorder && !rest.morphBorder.hidden) {
      const startRadius = Number.isFinite(compact.radius) ? compact.radius : 22;
      rest.morphBorder.style.transformOrigin = '0 0';
      rest.morphBorder.style.width = `${Math.max(1, compact.width).toFixed(2)}px`;
      rest.morphBorder.style.height = `${Math.max(1, compact.height).toFixed(2)}px`;
      rest.morphBorder.style.borderRadius = `${startRadius.toFixed(1)}px`;
    }

    if (rest.h2 && !compact.titleMultiLine) rest.h2.style.opacity = '1';
    if (rest.desc && !compact.descMultiLine) rest.desc.style.opacity = '1';

    const { morphIcon, morphSide } = rest;
    const borderL = Number.isFinite(rest.borderL) ? rest.borderL : 0;
    const borderT = Number.isFinite(rest.borderT) ? rest.borderT : 0;
    const borderR = Number.isFinite(rest.borderR) ? rest.borderR : 0;

    if (morphIcon) {
      morphIcon.style.left = `${(compact.iconLeft - borderL).toFixed(1)}px`;
      morphIcon.style.top = `${(compact.iconTop - borderT).toFixed(1)}px`;
      morphIcon.style.width = `${compact.iconW.toFixed(1)}px`;
      morphIcon.style.height = `${compact.iconH.toFixed(1)}px`;
    }
    if (morphSide) {
      morphSide.style.right = `${(compact.sideRight - borderR).toFixed(1)}px`;
      morphSide.style.top = `${(compact.sideTop - borderT).toFixed(1)}px`;
    }
  }

  function applyDetailMorphFrame(panel, compact, modalRect, t) {
    const rest = panel?._morphRest;
    if (!rest || !compact) return;

    const u = 1 - t;
    const { h2, desc, pills, closeBtn, quickActions, extra, morphIcon, morphSide, morphBorder } = rest;
    const baseW = Math.max(1, modalRect.width);
    const baseH = Math.max(1, modalRect.height);
    const targetRadius = Number.isFinite(rest.baseRadius) ? rest.baseRadius : 22;
    const startRadius = Number.isFinite(compact.radius) ? compact.radius : targetRadius;
    const curRadius = startRadius + (targetRadius - startRadius) * t;
    const curLeft = compact.left + (modalRect.left - compact.left) * t;
    const curTop = compact.top + (modalRect.top - compact.top) * t;
    const curW = compact.width + (baseW - compact.width) * t;
    const curH = compact.height + (baseH - compact.height) * t;
    const sx = Math.max(0.05, curW / baseW);
    const sy = Math.max(0.05, curH / baseH);

    const panelRx = curRadius / sx;
    const panelRy = curRadius / sy;
    const isEndpoint = t === 0 || t === 1;

    panel.style.transform = `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0) scale(${sx.toFixed(5)}, ${sy.toFixed(5)})`;
    if (
      isEndpoint ||
      rest._lastPanelRx === null ||
      Math.abs(panelRx - rest._lastPanelRx) > 2.5 ||
      Math.abs(panelRy - rest._lastPanelRy) > 2.5
    ) {
      panel.style.borderRadius = `${panelRx.toFixed(1)}px / ${panelRy.toFixed(1)}px`;
      rest._lastPanelRx = panelRx;
      rest._lastPanelRy = panelRy;
    }

    if (morphBorder && !morphBorder.hidden) {
      const bx = curW / Math.max(1, compact.width);
      const by = curH / Math.max(1, compact.height);
      morphBorder.style.transform = `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0) scale(${bx.toFixed(5)}, ${by.toFixed(5)})`;
    }

    if (h2) {
      const desiredTitleLeft = rest.panelTitleLeft + (compact.titleLeft - rest.panelTitleLeft) * u;
      const desiredTitleTop = rest.panelTitleTop + (compact.titleTop - rest.panelTitleTop) * u;
      const titleTx = desiredTitleLeft / sx - rest.panelTitleLeft;
      const titleTy = desiredTitleTop / sy - rest.panelTitleTop;
      const titleScale0 = compact.titlePx / Math.max(1, rest.targetTitlePx);
      const ts = titleScale0 + (1 - titleScale0) * t;
      h2.style.transform = `translate3d(${titleTx.toFixed(2)}px, ${titleTy.toFixed(2)}px, 0) scale(${(ts / sx).toFixed(4)}, ${(ts / sy).toFixed(4)})`;
      if (compact.titleMultiLine) h2.style.opacity = Math.max(0.22, t).toFixed(3);
    }

    if (desc) {
      const desiredDescLeft = rest.panelDescLeft + (compact.descLeft - rest.panelDescLeft) * u;
      const desiredDescTop = rest.panelDescTop + (compact.descTop - rest.panelDescTop) * u;
      const descTx = desiredDescLeft / sx - rest.panelDescLeft;
      const descTy = desiredDescTop / sy - rest.panelDescTop;
      const descScale0 = compact.descPx / Math.max(1, rest.targetDescPx);
      const ds = descScale0 + (1 - descScale0) * t;
      desc.style.transform = `translate3d(${descTx.toFixed(2)}px, ${descTy.toFixed(2)}px, 0) scale(${(ds / sx).toFixed(4)}, ${(ds / sy).toFixed(4)})`;
      if (compact.descMultiLine) desc.style.opacity = Math.max(0.18, t).toFixed(3);
    }

    const cardChromeOp = Math.max(0, Math.min(1, (u - 0.35) / 0.65));
    const cardChromeScale = 0.78 + 0.22 * cardChromeOp;
    if (morphIcon) {
      const iconRelCx = compact.iconLeft + compact.iconW * 0.5;
      const iconRelCy = compact.iconTop + compact.iconH * 0.5;
      const iconTx = iconRelCx * (1 / sx - 1);
      const iconTy = iconRelCy * (1 / sy - 1);
      morphIcon.style.opacity = cardChromeOp.toFixed(3);
      morphIcon.style.transform = `translate3d(${iconTx.toFixed(2)}px, ${iconTy.toFixed(2)}px, 0) scale(${(cardChromeScale / sx).toFixed(4)}, ${(cardChromeScale / sy).toFixed(4)})`;
    }
    if (morphSide) {
      const sideTx = compact.sideRight * (1 - 1 / sx);
      const sideTy = compact.sideTop * (1 / sy - 1);
      morphSide.style.opacity = cardChromeOp.toFixed(3);
      morphSide.style.transform = `translate3d(${sideTx.toFixed(2)}px, ${sideTy.toFixed(2)}px, 0) scale(${(cardChromeScale / sx).toFixed(4)}, ${(cardChromeScale / sy).toFixed(4)})`;
    }

    const modalChromeOp = Math.max(0, Math.min(1, (t - 0.28) / 0.72));
    if (pills) {
      pills.style.opacity = modalChromeOp.toFixed(3);
      pills.style.transform = `scale(${(1 / sx).toFixed(4)}, ${(1 / sy).toFixed(4)})`;
    }
    if (closeBtn) {
      closeBtn.style.opacity = modalChromeOp.toFixed(3);
      closeBtn.style.transform = `scale(${(1 / sx).toFixed(4)}, ${(1 / sy).toFixed(4)})`;
    }
    if (quickActions) {
      const quickOp = Math.max(0, Math.min(1, (t - 0.72) / 0.28));
      quickActions.style.opacity = quickOp.toFixed(3);
    }
    if (extra) {
      extra.style.opacity = modalChromeOp.toFixed(3);
      extra.style.transform = `scale(1, ${(sx / sy).toFixed(4)})`;
    }
  }

  function clearMorphStyles(overlayEl) {
    const { qs } = st();
    const gsap = global.gsap;
    const panel = overlayEl ? qs('.lite-detail-panel', overlayEl) : null;
    if (panel) {
      const h2 = qs('#liteDetailTitle', panel);
      const desc = qs('.lite-panel-desc', panel);
      const pills = qs('.lite-pills', panel);
      const closeBtn = qs('.lite-detail-close', panel);
      const quickActions = qs('.lite-quick-actions', panel);
      const extra = qs('.lite-detail-extra', panel);
      const morphIcon = qs('.lite-morph-sec-icon', panel);
      const morphSide = qs('.lite-morph-sec-side', panel);

      panel.classList.remove('is-morphing');
      if (panel._morphRest) {
        panel._morphRest._lastPanelRx = null;
        panel._morphRest._lastPanelRy = null;
      }
      if (gsap) {
        gsap.set(panel, { clearProps: 'left,top,width,height,padding,borderRadius,transform,transformOrigin,opacity' });
        gsap.set([h2, desc, pills, closeBtn, quickActions, extra].filter(Boolean), {
          clearProps: 'fontSize,transform,transformOrigin,opacity,visibility',
        });
        gsap.set([morphIcon, morphSide].filter(Boolean), {
          clearProps: 'transform,opacity,left,right,top,width,height',
        });
      } else if (quickActions) {
        quickActions.style.opacity = '';
      }
    }

    const morphBorder = overlayEl ? qs('.lite-morph-border', overlayEl) : null;
    if (morphBorder) {
      morphBorder.hidden = true;
      if (gsap) {
        gsap.set(morphBorder, { clearProps: 'transform,transformOrigin,opacity,width,height,borderRadius' });
      } else {
        morphBorder.style.opacity = '';
        morphBorder.style.transform = '';
        morphBorder.style.transformOrigin = '';
        morphBorder.style.width = '';
        morphBorder.style.height = '';
        morphBorder.style.borderRadius = '';
      }
    }
    qs('#liteSubjectStage')?.classList.remove('is-detail-morphing');
    const backdrop = overlayEl ? qs('.lite-detail-backdrop', overlayEl) : null;
    if (backdrop) {
      backdrop.style.opacity = '1';
    }
    if (overlayEl) {
      overlayEl.style.pointerEvents = '';
      overlayEl.style.backgroundColor = '';
    }
  }

  function getSubjectBackgroundPeers(excludeKey) {
    const { qs, qsa } = st();
    const subjectWrap = qs('#liteSubjectStage');
    if (!subjectWrap) return [];
    const hero = qs('.lite-subject-hero', subjectWrap);
    const otherCards = qsa('.lite-section-card', subjectWrap).filter((c) => c.dataset.key !== excludeKey);
    return [hero, ...otherCards].filter(Boolean);
  }

  function resetSubjectStageItems() {
    const { qs, qsa } = st();
    const gsap = global.gsap;
    const subjectWrap = qs('#liteSubjectStage');
    if (!subjectWrap) return;
    subjectWrap.classList.remove('is-detail-morphing');
    const hero = qs('.lite-subject-hero', subjectWrap);
    const cards = qsa('.lite-section-card', subjectWrap);
    const all = [subjectWrap, hero, ...cards].filter(Boolean);
    if (gsap) {
      gsap.killTweensOf(all);
      gsap.set(all, { clearProps: 'transform,opacity,visibility' });
    } else {
      all.forEach((el) => {
        el.style.visibility = '';
        el.style.opacity = '';
        el.style.transform = '';
      });
    }
  }

  function killTimeline() {
    if (!detailTl) return;
    detailTl.kill();
    detailTl = null;
  }

  function completeDetailMorph() {
    if (!detailTl) return;
    const tl = detailTl;
    tl.progress(tl.reversed() ? 0 : 1);
    if (detailTl === tl) {
      if (tl._cleanupFn) tl._cleanupFn(tl.reversed());
      tl.kill();
      detailTl = null;
    }
  }

  function reverseToOpen() {
    if (!detailTl) return false;
    if (detailTl._origin === 'open') detailTl.play();
    else detailTl.reverse();
    return true;
  }

  function reverseToClose() {
    if (!detailTl) return false;
    if (detailTl._origin === 'open') detailTl.reverse();
    else detailTl.play();
    return true;
  }

  function animateOpenMorph(opts) {
    const gsap = global.gsap;
    const { qs } = st();
    const { overlayEl, panel, morphBorder, compact, targetRect, anchorCard, bgPeers, onComplete, onReverseComplete } = opts;
    if (!gsap || !overlayEl || !panel || !compact) return null;

    killTimeline();
    const rest = panel._morphRest;
    const backdropEl = opts.backdrop || qs('.lite-detail-backdrop', overlayEl);
    const useMorphBorder = Boolean(morphBorder && rest?.isBorderless);
    const killList = [
      overlayEl,
      backdropEl,
      panel,
      morphBorder,
      rest?.h2,
      rest?.desc,
      rest?.pills,
      rest?.closeBtn,
      rest?.quickActions,
      rest?.extra,
      rest?.morphIcon,
      rest?.morphSide,
      ...bgPeers,
    ].filter(Boolean);

    gsap.killTweensOf(killList);
    if (bgPeers.length) gsap.set(bgPeers, { clearProps: 'transform,opacity,visibility' });
    const peerRects = bgPeers.map((el) => el.getBoundingClientRect());
    if (anchorCard) anchorCard.style.visibility = 'hidden';

    panel.classList.add('is-morphing');
    qs('#liteSubjectStage')?.classList.add('is-detail-morphing');
    if (useMorphBorder) {
      morphBorder.hidden = false;
      morphBorder.style.opacity = '1';
    } else if (morphBorder) {
      morphBorder.hidden = true;
    }

    setupDetailMorphChrome(panel, compact, targetRect);
    applyDetailMorphFrame(panel, compact, targetRect, 0);
    if (backdropEl) backdropEl.style.opacity = '0';

    const morphState = { t: 0 };
    const ease = getEase();
    const tl = gsap.timeline({
      onComplete: () => {
        detailTl = null;
        onComplete?.();
      },
      onReverseComplete: () => {
        detailTl = null;
        onReverseComplete?.();
      },
    });
    tl._origin = 'open';
    tl._cleanupFn = (isRev) => {
      detailTl = null;
      if (isRev) onReverseComplete?.();
      else onComplete?.();
    };
    detailTl = tl;

    if (backdropEl) {
      tl.fromTo(
        backdropEl,
        { opacity: 0 },
        { opacity: 1, duration: 0.34, ease: 'power2.out' },
        0
      );
    }

    if (useMorphBorder) {
      tl.fromTo(
        morphBorder,
        { opacity: 1 },
        { opacity: 0, duration: 0.14, ease: 'power2.out' },
        0
      );
    }

    tl.to(
      morphState,
      {
        t: 1,
        duration: 0.42,
        ease,
        onUpdate: () => applyDetailMorphFrame(panel, compact, targetRect, morphState.t),
      },
      0
    );

    if (bgPeers.length) {
      const cx = targetRect.left + targetRect.width * 0.5;
      const cy = targetRect.top + targetRect.height * 0.5;
      bgPeers.forEach((el, i) => {
        const r = peerRects[i];
        const dx = (cx - (r.left + r.width * 0.5)) * 0.34;
        const dy = (cy - (r.top + r.height * 0.5)) * 0.34;
        tl.fromTo(
          el,
          { x: 0, y: 0, scale: 1, autoAlpha: 1 },
          { x: dx, y: dy, scale: 0.82, autoAlpha: 0, duration: 0.3, ease: 'power2.out' },
          i * 0.018
        );
      });
    }

    return tl;
  }

  function animateCloseMorph(opts) {
    const gsap = global.gsap;
    const { qs } = st();
    const { overlayEl, panel, morphBorder, compact, startRect, anchorCard, bgPeers, peerRects, onComplete, onReverseComplete } = opts;
    if (!gsap || !overlayEl || !panel || !compact) return null;

    const rest = panel._morphRest;
    const backdropEl = opts.backdrop || qs('.lite-detail-backdrop', overlayEl);
    const useMorphBorder = Boolean(morphBorder && rest?.isBorderless);
    const killList = [
      overlayEl,
      backdropEl,
      panel,
      morphBorder,
      rest?.h2,
      rest?.desc,
      rest?.pills,
      rest?.closeBtn,
      rest?.quickActions,
      rest?.extra,
      rest?.morphIcon,
      rest?.morphSide,
    ].filter(Boolean);

    gsap.killTweensOf(killList);

    panel.classList.add('is-morphing');
    qs('#liteSubjectStage')?.classList.add('is-detail-morphing');
    if (useMorphBorder) {
      morphBorder.hidden = false;
      morphBorder.style.opacity = '0';
    } else if (morphBorder) {
      morphBorder.hidden = true;
    }

    setupDetailMorphChrome(panel, compact, startRect);
    applyDetailMorphFrame(panel, compact, startRect, 1);

    if (anchorCard) anchorCard.style.visibility = 'hidden';

    const morphState = { t: 1 };
    const ease = getEase();
    const tl = gsap.timeline({
      onComplete: () => {
        detailTl = null;
        onComplete?.();
      },
      onReverseComplete: () => {
        detailTl = null;
        onReverseComplete?.();
      },
    });
    tl._origin = 'close';
    tl._cleanupFn = (isRev) => {
      detailTl = null;
      if (isRev) onReverseComplete?.();
      else onComplete?.();
    };
    detailTl = tl;

    if (backdropEl) {
      tl.to(
        backdropEl,
        { opacity: 0, duration: 0.3, ease: 'power2.out' },
        0
      );
    }

    if (useMorphBorder) {
      // Hiện viền lên 100% ở chặng cuối khi thẻ thu sát kích thước gốc để viền 1.5px sắc nét và chạy thuần GPU
      tl.fromTo(
        morphBorder,
        { opacity: 0 },
        { opacity: 1, duration: 0.14, ease: 'power2.out' },
        0.22
      );
    }

    tl.to(
      morphState,
      {
        t: 0,
        duration: 0.36,
        ease,
        onUpdate: () => applyDetailMorphFrame(panel, compact, startRect, morphState.t),
      },
      0
    );

    if (bgPeers.length) {
      const cx = startRect.left + startRect.width * 0.5;
      const cy = startRect.top + startRect.height * 0.5;
      bgPeers.forEach((el, i) => {
        const r = peerRects[i];
        const dx = (cx - (r.left + r.width * 0.5)) * 0.34;
        const dy = (cy - (r.top + r.height * 0.5)) * 0.34;
        tl.fromTo(
          el,
          { x: dx, y: dy, scale: 0.82, autoAlpha: 0 },
          { x: 0, y: 0, scale: 1, autoAlpha: 1, duration: 0.34, ease },
          0.02 + i * 0.018
        );
      });
    }

    return tl;
  }

  global.LiteDetailMorph = {
    readSectionCardSpec,
    measurePanelMorphRest,
    clearMorphStyles,
    getSubjectBackgroundPeers,
    resetSubjectStageItems,
    animateOpenMorph,
    animateCloseMorph,
    killTimeline,
    completeDetailMorph,
    reverseToOpen,
    reverseToClose,
    hasActiveTimeline: () => Boolean(detailTl),
    isTimelineReversed: () => Boolean(detailTl && detailTl.reversed()),
  };
})(window);
