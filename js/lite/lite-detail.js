/**
 * js/lite/lite-detail.js
 * Khung overlay bảng chi tiết (#liteDetailOverlay) cho 3 phân hệ ở Giao diện Nhẹ:
 * - Điều phối đóng/mở, đảo chiều morph giữa chừng, chuyển phân hệ, Lenis và đồng bộ giao diện.
 * - Dựng nội dung, tìm kiếm không dấu, chuyển nguồn Chung|Lớp học & thẻ Ngân hàng đề qua window.UIDetailContent.
 * - Biến hình đặc liên tục GPU (opacity = 1) qua module window.LiteDetailMorph.
 */
(function (global) {
  'use strict';

  const st = () => global.LiteState;
  const sd = () => global.StudyData || {};
  const ui = () => global.LiteIcons?.ui || {};
  const fx = () => global.LiteMotionFX;
  const morph = () => global.LiteDetailMorph;
  const content = () => global.UIDetailContent;

  let detailOpen = false;
  let detailClosing = false;
  let detailSubject = null;
  let detailSection = null;
  let detailSource = 'community';
  let activeSectionCardEl = null;
  let onRequestClose = null;

  function findSection(secKey) {
    const sections = sd().SUBJECT_SECTIONS || [];
    return sections.find((s) => s.key === secKey) || null;
  }

  function computeSourceEligibility() {
    const scopeInfo = global.LiteHeader?.getSearchScopeInfo?.();
    const eligible = Boolean(scopeInfo && scopeInfo.key === 'lop' && scopeInfo.classInfo);
    return {
      eligible,
      classInfo: eligible ? scopeInfo.classInfo : null,
    };
  }

  function getCurrentUser() {
    const stateUser = st()?.state?.user;
    return global.KV_ME || global.KnowVersePortal?.currentUser || (stateUser ? { name: stateUser, role: 'user' } : null);
  }

  function restoreActiveSectionCard() {
    if (!activeSectionCardEl) return;
    fx()?.resetCardTransforms?.(activeSectionCardEl);
    activeSectionCardEl.style.visibility = '';
    activeSectionCardEl = null;
  }

  function finishDetailOpenState(overlayEl) {
    morph()?.clearMorphStyles?.(overlayEl);
    detailClosing = false;
  }

  function finishDetailCloseState(overlayEl) {
    fx()?.destroyDetailLenis?.();
    morph()?.killTimeline?.();
    detailOpen = false;
    detailClosing = false;
    detailSubject = null;
    detailSection = null;
    detailSource = 'community';
    document.body.classList.remove('detail-open');
    restoreActiveSectionCard();
    morph()?.resetSubjectStageItems?.();

    if (overlayEl) {
      const backdropEl = st().qs('.lite-detail-backdrop', overlayEl);
      if (global.gsap) {
        global.gsap.killTweensOf(backdropEl ? [overlayEl, backdropEl] : overlayEl);
        global.gsap.set(overlayEl, { clearProps: 'opacity' });
      }
      overlayEl.hidden = true;
      overlayEl.style.backgroundColor = '';
      overlayEl.style.pointerEvents = '';
      overlayEl.replaceChildren();
    }
    st().unlockScroll();
  }

  function applyModalSourceState(panel, subjectName, sec, animateSwitch) {
    if (!panel || !sec) return;
    const { eligible, classInfo } = computeSourceEligibility();
    if (!eligible && detailSource !== 'community') {
      detailSource = 'community';
    }

    content()?.applySourceState?.(panel, {
      subjectName,
      sec,
      source: detailSource,
      eligible,
      classInfo,
      currentUser: getCurrentUser(),
      animateSwitch,
      onUnavailable: (msg) => st()?.toast?.(msg),
      onAfterApply: (panelEl) => {
        if (!panelEl.classList.contains('is-morphing')) {
          morph()?.measurePanelMorphRest?.(panelEl);
        }
      },
    });
  }

  function buildPanelDom(overlayEl, subjectName, sec) {
    const info = sd().SUBJECTS?.[subjectName];
    const panel = document.createElement('section');
    panel.className = 'lite-detail-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'liteDetailTitle');
    global.LiteTheme?.applyCardVars?.(panel, subjectName);

    const selectSource = (nextSource) => {
      if (nextSource !== 'community' && nextSource !== 'teacher') return;
      if (nextSource === detailSource || !detailOpen || detailClosing) return;
      detailSource = nextSource;
      const input = st().qs('.lite-search-input', panel);
      if (input) input.value = '';
      const activeSec = findSection(detailSection) || sec;
      applyModalSourceState(panel, detailSubject || subjectName, activeSec, true);
    };

    const parts = content().buildContentElements({
      subjectName,
      sec,
      info,
      onSelectSource: selectSource,
      getActiveSource: () => detailSource,
      onClose: () => onRequestClose?.(),
    });

    const morphIcon = document.createElement('span');
    morphIcon.className = 'lite-section-icon lite-morph-sec-icon';
    morphIcon.setAttribute('aria-hidden', 'true');
    morphIcon.innerHTML = sec.iconSvg || '';

    const morphSide = document.createElement('div');
    morphSide.className = 'lite-section-side lite-morph-sec-side';
    morphSide.setAttribute('aria-hidden', 'true');
    const morphCount = document.createElement('span');
    morphCount.className = 'lite-section-count';
    const morphArrow = document.createElement('span');
    morphArrow.className = 'lite-section-arrow';
    morphArrow.innerHTML = ui().arrow || '';
    morphSide.append(morphCount, morphArrow);

    const backdrop = document.createElement('div');
    backdrop.className = 'lite-detail-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');

    const morphBorder = document.createElement('div');
    morphBorder.className = 'lite-morph-border';
    morphBorder.setAttribute('aria-hidden', 'true');
    morphBorder.hidden = true;
    global.LiteTheme?.applyCardVars?.(morphBorder, subjectName);

    panel.append(parts.top, parts.extra, morphIcon, morphSide);
    overlayEl.replaceChildren(backdrop, panel, morphBorder);

    return {
      backdrop,
      panel,
      morphBorder,
      closeBtn: parts.closeBtn,
      listWrap: parts.listWrap,
      listEl: parts.listEl,
    };
  }

  function open(subjectName, sectionKey, animate, callbacks) {
    const { qs, isReduced, lockScroll } = st();
    const overlayEl = qs('#liteDetailOverlay');
    const sec = findSection(sectionKey);
    const subjects = sd().SUBJECTS || {};
    if (!overlayEl || !sec || !subjects[subjectName]) return;

    onRequestClose = callbacks?.onClose || null;
    const shouldAnimate = animate !== false;

    // Ngắt và đảo chiều mượt nếu bấm lại đúng mục đang thu về
    if (
      shouldAnimate &&
      global.gsap &&
      !isReduced() &&
      detailOpen &&
      morph()?.hasActiveTimeline?.() &&
      detailSubject === subjectName &&
      detailSection === sectionKey &&
      (detailClosing || morph()?.isTimelineReversed?.())
    ) {
      detailClosing = false;
      document.body.classList.add('detail-open');
      overlayEl.style.pointerEvents = '';
      const listWrapExisting = qs('.lite-list-wrap', overlayEl);
      const listElExisting = qs('.lite-list', overlayEl);
      if (listWrapExisting && listElExisting) {
        fx()?.initDetailLenis?.(listWrapExisting, listElExisting);
      }
      morph()?.reverseToOpen?.();
      qs('.lite-detail-close', overlayEl)?.focus({ preventScroll: true });
      return;
    }

    fx()?.destroyDetailLenis?.();
    global.LiteStageMorph?.completeStageMorph?.();
    morph()?.killTimeline?.();

    if (global.gsap) {
      global.gsap.killTweensOf(overlayEl);
      global.gsap.set(overlayEl, { clearProps: 'opacity' });
    }
    restoreActiveSectionCard();
    morph()?.resetSubjectStageItems?.();

    const anchorCard = qs(`.lite-section-card[data-key="${sectionKey}"]`, qs('#liteSubjectStage'));
    activeSectionCardEl = anchorCard;
    if (activeSectionCardEl) fx()?.resetCardTransforms?.(activeSectionCardEl);
    lockScroll();
    const compact = morph()?.readSectionCardSpec?.(activeSectionCardEl);

    detailOpen = true;
    detailClosing = false;
    detailSubject = subjectName;
    detailSection = sectionKey;
    detailSource = 'community';
    document.body.classList.add('detail-open');
    overlayEl.style.pointerEvents = '';
    overlayEl.hidden = false;

    const { backdrop, panel, morphBorder, closeBtn, listWrap, listEl } = buildPanelDom(overlayEl, subjectName, sec);
    applyModalSourceState(panel, subjectName, sec, false);
    fx()?.initDetailLenis?.(listWrap, listEl);

    const targetRect = panel.getBoundingClientRect();
    morph()?.measurePanelMorphRest?.(panel, targetRect);

    const subjectWrap = qs('#liteSubjectStage');
    const bgPeers = morph()?.getSubjectBackgroundPeers?.(sectionKey) || [];

    if (shouldAnimate && global.gsap && !isReduced() && compact) {
      morph()?.animateOpenMorph?.({
        overlayEl,
        backdrop,
        panel,
        morphBorder,
        compact,
        targetRect,
        anchorCard: activeSectionCardEl,
        bgPeers,
        onComplete: () => finishDetailOpenState(overlayEl),
        onReverseComplete: () => finishDetailCloseState(overlayEl),
      });
    } else {
      backdrop.style.opacity = '1';
      if (!isReduced()) {
        if (activeSectionCardEl) activeSectionCardEl.style.visibility = 'hidden';
        bgPeers.forEach((el) => {
          el.style.visibility = 'hidden';
        });
      } else if (subjectWrap) {
        subjectWrap.style.visibility = 'hidden';
      }
    }

    closeBtn.focus({ preventScroll: true });
  }

  function switchSection(subjectName, sectionKey, callbacks) {
    const { qs, isReduced } = st();
    const overlayEl = qs('#liteDetailOverlay');
    const panel = overlayEl ? qs('.lite-detail-panel', overlayEl) : null;
    const sec = findSection(sectionKey);
    if (!panel || !sec || !detailOpen || detailClosing) {
      close(true);
      open(subjectName, sectionKey, false, callbacks);
      return;
    }

    if (callbacks?.onClose) onRequestClose = callbacks.onClose;
    fx()?.destroyDetailLenis?.();
    if (morph()?.hasActiveTimeline?.()) {
      morph()?.killTimeline?.();
      finishDetailOpenState(overlayEl);
    }
    restoreActiveSectionCard();

    const anchorCard = qs(`.lite-section-card[data-key="${sectionKey}"]`, qs('#liteSubjectStage'));
    activeSectionCardEl = anchorCard;
    detailSubject = subjectName;
    detailSection = sectionKey;

    if (!isReduced()) {
      if (activeSectionCardEl) {
        fx()?.resetCardTransforms?.(activeSectionCardEl);
        activeSectionCardEl.style.visibility = 'hidden';
      }
      (morph()?.getSubjectBackgroundPeers?.(sectionKey) || []).forEach((el) => {
        el.style.visibility = 'hidden';
      });
    }

    const searchInput = qs('.lite-search-input', panel);
    const listWrap = qs('.lite-list-wrap', panel);
    const listEl = qs('.lite-list', panel);
    const extra = qs('.lite-detail-extra', panel);
    if (searchInput) searchInput.value = '';

    applyModalSourceState(panel, subjectName, sec, false);
    if (listWrap && listEl) fx()?.initDetailLenis?.(listWrap, listEl);

    if (global.gsap && !isReduced() && extra) {
      global.gsap.fromTo(
        extra,
        { autoAlpha: 0, y: 8 },
        { autoAlpha: 1, y: 0, duration: 0.28, ease: 'appleSpring', clearProps: 'transform,opacity,visibility' }
      );
    }
  }

  function close(immediate) {
    const { qs, isReduced } = st();
    const overlayEl = qs('#liteDetailOverlay');
    if (!overlayEl || !detailOpen) return;

    fx()?.destroyDetailLenis?.();

    if (immediate || !global.gsap || isReduced() || !activeSectionCardEl) {
      morph()?.killTimeline?.();
      finishDetailCloseState(overlayEl);
      return;
    }

    if (activeSectionCardEl && !activeSectionCardEl.isConnected) {
      const secLookup = detailSection || st().state.section;
      activeSectionCardEl = secLookup
        ? qs(`.lite-section-card[data-key="${secLookup}"]`, qs('#liteSubjectStage'))
        : null;
      if (!activeSectionCardEl) {
        finishDetailCloseState(overlayEl);
        return;
      }
    }

    if (morph()?.hasActiveTimeline?.()) {
      if (detailClosing) return;
      detailClosing = true;
      const earlySec = findSection(detailSection || st().state.section);
      const earlyDesc = qs('.lite-panel-desc', overlayEl);
      if (earlySec && earlyDesc) earlyDesc.textContent = earlySec.desc;
      document.body.classList.remove('detail-open');
      overlayEl.style.pointerEvents = 'none';
      morph()?.reverseToClose?.();
      return;
    }

    if (detailClosing) return;
    detailClosing = true;
    overlayEl.style.pointerEvents = 'none';

    const secKey = detailSection || st().state.section;
    const sec = findSection(secKey);
    const panel = qs('.lite-detail-panel', overlayEl);
    const h2 = qs('#liteDetailTitle', panel);
    const desc = qs('.lite-panel-desc', panel);

    document.body.classList.remove('detail-open');
    fx()?.resetCardTransforms?.(activeSectionCardEl);

    const bgPeers = morph()?.getSubjectBackgroundPeers?.(secKey) || [];
    if (bgPeers.length) {
      global.gsap.killTweensOf(bgPeers);
      global.gsap.set(bgPeers, { clearProps: 'transform,opacity,visibility' });
    }
    const peerRects = bgPeers.map((el) => el.getBoundingClientRect());

    const startRect = panel.getBoundingClientRect();
    const compact = morph()?.readSectionCardSpec?.(activeSectionCardEl);
    if (!compact) {
      finishDetailCloseState(overlayEl);
      return;
    }

    if (sec && h2 && desc) {
      h2.textContent = sec.title;
      desc.textContent = sec.desc;
    }

    morph()?.measurePanelMorphRest?.(panel, startRect);
    const backdrop = qs('.lite-detail-backdrop', overlayEl);
    const morphBorder = qs('.lite-morph-border', overlayEl);

    morph()?.animateCloseMorph?.({
      overlayEl,
      backdrop,
      panel,
      morphBorder,
      compact,
      startRect,
      anchorCard: activeSectionCardEl,
      bgPeers,
      peerRects,
      onComplete: () => finishDetailCloseState(overlayEl),
      onReverseComplete: () => finishDetailOpenState(overlayEl),
    });
  }

  function refreshTheme(subjectName) {
    if (!detailOpen || detailSubject !== subjectName) return;
    const { qs } = st();
    const overlayEl = qs('#liteDetailOverlay');
    const panel = overlayEl ? qs('.lite-detail-panel', overlayEl) : null;
    const morphBorder = overlayEl ? qs('.lite-morph-border', overlayEl) : null;
    if (panel) global.LiteTheme?.applyCardVars?.(panel, subjectName);
    if (morphBorder) global.LiteTheme?.applyCardVars?.(morphBorder, subjectName);
  }

  function refreshContent() {
    if (!detailOpen || detailClosing || !detailSubject || !detailSection) return;
    const { qs } = st();
    const panel = qs('#liteDetailOverlay .lite-detail-panel');
    const sec = findSection(detailSection);
    if (panel && sec) applyModalSourceState(panel, detailSubject, sec, false);
  }

  function rebindAnchorAfterRebuild() {
    if (!detailOpen || !detailSection) return;
    const { qs, isReduced } = st();
    const subjectWrap = qs('#liteSubjectStage');
    activeSectionCardEl = qs(`.lite-section-card[data-key="${detailSection}"]`, subjectWrap);
    if (activeSectionCardEl) activeSectionCardEl.style.visibility = 'hidden';
    if (!isReduced()) {
      (morph()?.getSubjectBackgroundPeers?.(detailSection) || []).forEach((el) => {
        el.style.visibility = 'hidden';
      });
    }
  }

  function onViewportResize() {
    morph()?.completeDetailMorph?.();
    if (detailOpen && !detailClosing) {
      const panel = st().qs('#liteDetailOverlay .lite-detail-panel');
      if (panel) morph()?.measurePanelMorphRest?.(panel);
    }
  }

  function syncLenisForMotion(nextMotion) {
    if (!detailOpen) return;
    if (nextMotion === 'full') {
      const listWrap = st().qs('#liteDetailOverlay .lite-list-wrap');
      const listEl = st().qs('#liteDetailOverlay .lite-list');
      if (listWrap && listEl) fx()?.initDetailLenis?.(listWrap, listEl);
    } else {
      fx()?.destroyDetailLenis?.();
    }
  }

  global.LiteDetail = {
    open,
    close,
    switchSection,
    refreshTheme,
    refreshContent,
    rebindAnchorAfterRebuild,
    onViewportResize,
    syncLenisForMotion,
    isOpen: () => detailOpen,
    isClosing: () => detailClosing,
    getSection: () => detailSection,
  };
})(window);
