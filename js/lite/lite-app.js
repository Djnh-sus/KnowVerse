/**
 * js/lite/lite-app.js
 * Điều phối trung tâm Giao diện Nhẹ (2D):
 * - Kết nối LiteState, LiteTheme, LiteMotionFX, LiteStageMorph, LiteDetailMorph, LiteHeader, LiteHome, LiteSubject, LiteDetail.
 * - Bảo toàn trọn vẹn morph mở/đóng GPU gốc, Fix I1 (không phá neo đóng modal khi dữ liệu cập nhật),
 *   đồng bộ 2 chiều KV_SCOPE / StudyData / KV_ROUTER và xuất nguyên API window.LiteApp.
 */
(function (global) {
  'use strict';

  const st = () => global.LiteState;
  const sd = () => global.StudyData;

  let scopeLoading = false;
  let scopeLoadSafetyTimer = 0;
  let scopeLoaderHideTimer = 0;

  function ensureScopeLoaderEl() {
    const { qs } = st();
    let loader = qs('#liteScopeLoader');
    if (loader) return loader;
    const shell = qs('#liteShell');
    if (!shell) return null;

    loader = document.createElement('div');
    loader.id = 'liteScopeLoader';
    loader.className = 'lite-scope-loader';
    loader.setAttribute('aria-hidden', 'true');
    loader.hidden = true;

    const bootSpinner = qs('#kvBoot .kv-boot-spinner');
    if (bootSpinner) {
      loader.appendChild(bootSpinner.cloneNode(true));
    } else {
      const wrap = document.createElement('div');
      wrap.className = 'kv-boot-spinner';
      wrap.innerHTML =
        '<svg class="kv-boot-dots" viewBox="0 0 44 44" aria-hidden="true">' +
        '<circle cx="22" cy="5.5" r="2.1" style="--i:0"/>' +
        '<circle cx="30.25" cy="7.71" r="2.1" style="--i:1"/>' +
        '<circle cx="36.29" cy="13.75" r="2.1" style="--i:2"/>' +
        '<circle cx="38.5" cy="22" r="2.1" style="--i:3"/>' +
        '<circle cx="36.29" cy="30.25" r="2.1" style="--i:4"/>' +
        '<circle cx="30.25" cy="36.29" r="2.1" style="--i:5"/>' +
        '<circle cx="22" cy="38.5" r="2.1" style="--i:6"/>' +
        '<circle cx="13.75" cy="36.29" r="2.1" style="--i:7"/>' +
        '<circle cx="7.71" cy="30.25" r="2.1" style="--i:8"/>' +
        '<circle cx="5.5" cy="22" r="2.1" style="--i:9"/>' +
        '<circle cx="7.71" cy="13.75" r="2.1" style="--i:10"/>' +
        '<circle cx="13.75" cy="7.71" r="2.1" style="--i:11"/></svg>';
      loader.appendChild(wrap);
    }

    shell.appendChild(loader);
    return loader;
  }

  function resetScopeLoader(immediate) {
    clearTimeout(scopeLoadSafetyTimer);
    clearTimeout(scopeLoaderHideTimer);
    scopeLoading = false;
    document.body.classList.remove('is-scope-loading');
    const loader = st().qs('#liteScopeLoader');
    if (!loader) return;
    loader.classList.remove('is-active');
    if (immediate || st().isReduced()) {
      loader.hidden = true;
    } else {
      scopeLoaderHideTimer = setTimeout(() => {
        if (!scopeLoading) loader.hidden = true;
      }, 200);
    }
  }

  function showScopeLoader() {
    if (!document.body.classList.contains('lite') || document.body.classList.contains('is-locked')) return;
    if (document.documentElement.classList.contains('kv-boot')) return;

    clearTimeout(scopeLoadSafetyTimer);
    clearTimeout(scopeLoaderHideTimer);
    scopeLoading = true;
    document.body.classList.add('is-scope-loading');

    const loader = ensureScopeLoaderEl();
    if (loader) {
      loader.hidden = false;
      void loader.offsetWidth;
      loader.classList.add('is-active');
    }
    scopeLoadSafetyTimer = setTimeout(() => finishScopeLoader(), 6000);
  }

  function finishScopeLoader() {
    if (!scopeLoading) return;
    const { state, qs } = st();
    resetScopeLoader(false);
    const homeStage = qs('#liteHomeStage');
    const subjectWrap = qs('#liteSubjectStage');
    if (!global.LiteStageMorph?.isMorphing?.()) {
      global.LiteMotionFX.animateScopeReveal?.(homeStage, subjectWrap, Boolean(state.subject));
    }
  }

  function isTransitionBusy() {
    return Boolean(
      global.LiteStageMorph?.isMorphing?.() ||
      global.LiteDetail?.isOpen?.() ||
      global.LiteDetail?.isClosing?.()
    );
  }

  function navigate(subjectName, sectionKey) {
    const targetHash = st().buildHash(subjectName, sectionKey);
    if (global.location.hash === targetHash) {
      syncRoute(true);
    } else {
      const switchingSubject = st().state.subject !== subjectName && (!subjectName || targetHash !== '#/');
      if (switchingSubject && !global.KV_NAV_STACK?.isHashSuppressed?.()) {
        global.LiteMotionFX?.stopPageLenis?.();
      }
      global.location.hash = targetHash;
    }
  }

  function stepBack() {
    const { state } = st();
    if (state.subject && state.section && !global.LiteDetail.isClosing()) {
      navigate(state.subject, null);
      return;
    }
    if (state.subject) {
      navigate(null, null);
    }
  }

  function renderHome() {
    global.LiteHome.render(
      (name) => navigate(name, null),
      () => Boolean(global.LiteStageMorph?.isMorphing?.())
    );
  }

  function renderSubject(subjectName) {
    global.LiteSubject.render(
      subjectName,
      (sub, secKey) => navigate(sub, secKey),
      isTransitionBusy
    );
  }

  function syncRoute(animate) {
    const { state, qs, showBackButton } = st();
    const shouldAnimate = animate !== false;
    const prevSubject = state.subject;
    const prevSection = state.section;
    const { subject: nextSubject, section: nextSection } = st().parseHash();

    global.LiteHeader.closePopover(true);

    // 1. Mở, đóng hoặc đổi mục trong cùng một môn (chống nháy khi bấm Back từ /bai/<id>)
    if (prevSubject && nextSubject === prevSubject) {
      if (prevSection === nextSection) {
        if (nextSection && !global.LiteDetail.isOpen()) {
          global.LiteDetail.open(nextSubject, nextSection, shouldAnimate, {
            onClose: () => navigate(nextSubject, null),
          });
        }
        return;
      }
      if (!prevSection && nextSection) {
        state.section = nextSection;
        global.LiteDetail.open(nextSubject, nextSection, shouldAnimate, {
          onClose: () => navigate(nextSubject, null),
        });
        return;
      }
      if (prevSection && !nextSection) {
        global.LiteDetail.close(!shouldAnimate);
        state.section = null;
        return;
      }
      if (prevSection && nextSection && prevSection !== nextSection) {
        state.section = nextSection;
        global.LiteDetail.switchSection(nextSubject, nextSection, {
          onClose: () => navigate(nextSubject, null),
        });
        return;
      }
    }

    if (global.LiteDetail.isOpen()) {
      global.LiteDetail.close(true);
    }

    state.subject = nextSubject;
    state.section = nextSection;
    document.body.classList.toggle('in-subject', Boolean(nextSubject));
    global.KV_SHELL?.refreshDockVisibility?.();

    // 2. Trang chủ -> Môn học (biến hình đặc liên tục GPU)
    if (!prevSubject && nextSubject) {
      global.LiteStageMorph.transitionHomeToSubject(nextSubject, {
        animate: shouldAnimate,
        renderSubject,
      });
      if (nextSection) {
        global.LiteDetail.open(nextSubject, nextSection, false, {
          onClose: () => navigate(nextSubject, null),
        });
      }
      return;
    }

    // 3. Môn học -> Trang chủ (thu khớp 0.00px về đúng thẻ môn)
    if (prevSubject && !nextSubject) {
      global.LiteStageMorph.transitionSubjectToHome(prevSubject, {
        animate: shouldAnimate,
      });
      return;
    }

    // 4. Trạng thái khởi tạo lần đầu
    if (!nextSubject) {
      global.LiteTheme.applyTheme('home');
      showBackButton(false);
      const subjectWrap = qs('#liteSubjectStage');
      const homeStage = qs('#liteHomeStage');
      if (subjectWrap) subjectWrap.hidden = true;
      if (homeStage) homeStage.hidden = false;
    } else {
      global.LiteStageMorph.transitionHomeToSubject(nextSubject, {
        animate: false,
        renderSubject,
      });
      if (nextSection) {
        global.LiteDetail.open(nextSubject, nextSection, false, {
          onClose: () => navigate(nextSubject, null),
        });
      }
    }
  }

  function handleActiveSubjectRemoved() {
    const { state, qs, showBackButton } = st();
    global.LiteStageMorph.completeStageMorph();
    if (global.LiteDetail.isOpen()) global.LiteDetail.close(true);
    state.subject = null;
    state.section = null;
    document.body.classList.remove('in-subject');

    renderHome();
    global.LiteTheme.applyTheme('home', { force: true });
    showBackButton(false);

    const subjectWrap = qs('#liteSubjectStage');
    const homeStage = qs('#liteHomeStage');
    if (subjectWrap) {
      global.LiteStageMorph.unlockOutgoingWrap(subjectWrap);
      subjectWrap.hidden = true;
      subjectWrap.classList.remove('lite-stage-outgoing');
    }
    if (homeStage) {
      global.LiteStageMorph.unlockOutgoingWrap(homeStage);
      homeStage.hidden = false;
      homeStage.classList.remove('lite-stage-outgoing');
    }
    if (global.location.hash && global.location.hash !== '#/') {
      try {
        global.history.replaceState(null, '', '#/');
      } catch (_) {
        global.location.hash = '#/';
      }
    }
  }

  function handleSubjectsChanged(detail) {
    const { state, qs } = st();
    const subjects = sd()?.SUBJECTS || {};

    if (state.subject && !subjects[state.subject]) {
      handleActiveSubjectRemoved();
      global.LiteHeader.refresh();
      return;
    }

    const pendingHash = state.user && !state.subject ? st().parseHash() : null;
    if (state.user && !state.subject && pendingHash && pendingHash.subject && subjects[pendingHash.subject]) {
      renderHome();
      global.LiteMotionFX.prepareHomeIntro(qs('#liteHomeStage'), true);
      syncRoute(false);
      global.LiteHeader.refresh();
      return;
    }

    const isLightweightUpdate = Boolean(detail && detail.type === 'update' && !detail.satellitesChanged && !detail.structureChanged);
    if (isLightweightUpdate) {
      global.LiteHome.refreshCardsInPlace();
    } else {
      if (global.LiteStageMorph?.isMorphing?.()) {
        global.LiteStageMorph.completeStageMorph();
      }
      renderHome();
      const homeStage = qs('#liteHomeStage');
      if (!state.subject && !scopeLoading) {
        if (global.LiteMotionFX.isIntroPrepared?.()) {
          prepareHomeIntro();
        } else if (homeStage && !homeStage.hidden && !global.LiteStageMorph.isMorphing()) {
          global.LiteMotionFX.animateCardsEnter?.(homeStage);
        }
      }
    }

    global.LiteHeader.refresh();

    if (!state.subject) {
      global.LiteTheme.applyTheme('home');
      return;
    }

    const affectsActiveSubject =
      !detail ||
      detail.type === 'reset' ||
      (detail.type === 'update' && detail.name === state.subject);
    if (!affectsActiveSubject) return;

    global.LiteTheme.applyTheme(state.subject, { force: true });

    const subjectWrap = qs('#liteSubjectStage');
    const heroEl = subjectWrap ? qs('.lite-subject-hero', subjectWrap) : null;

    // Fix I1: Khi Modal đang mở hoặc đang thu morph (hoặc chỉ đổi màu/thông tin), cập nhật tại chỗ (in-place)
    // để bảo toàn tuyệt đối tham chiếu thẻ neo activeSectionCardEl và trạng thái ẩn bgPeers!
    if (global.LiteDetail.isOpen() || (detail?.type === 'update' && !detail?.structureChanged && heroEl)) {
      if (heroEl) {
        global.LiteSubject.refreshInPlace(state.subject);
      } else if (global.LiteDetail.isOpen() && !global.LiteDetail.isClosing()) {
        renderSubject(state.subject);
        global.LiteDetail.rebindAnchorAfterRebuild();
      }
      global.LiteDetail.refreshTheme(state.subject);
      if (global.LiteDetail.isOpen() && !global.LiteDetail.isClosing()) {
        global.LiteDetail.refreshContent();
      }
      return;
    }

    if (!global.LiteStageMorph.isMorphing()) {
      renderSubject(state.subject);
    }
  }

  function prepareHomeIntro() {
    const { state, qs } = st();
    global.LiteMotionFX.prepareHomeIntro(qs('#liteHomeStage'), Boolean(state.subject));
  }

  function playHomeIntroBounce() {
    const { state, qs } = st();
    global.LiteMotionFX.playHomeIntroBounce(qs('#liteHomeStage'), Boolean(state.subject));
  }

  function prepareReturnReveal() {
    const { state, qs } = st();
    global.LiteMotionFX.prepareShellReturn(qs('#liteHomeStage'), qs('#liteSubjectStage'), Boolean(state.subject));
  }

  function playReturnReveal() {
    const { state, qs } = st();
    global.LiteMotionFX.playShellReturn(qs('#liteHomeStage'), qs('#liteSubjectStage'), Boolean(state.subject));
  }

  function clearReturnReveal() {
    const { qs } = st();
    global.LiteMotionFX.clearShellReturn(qs('#liteHomeStage'), qs('#liteSubjectStage'));
  }

  function render() {
    const { state } = st();
    renderHome();
    global.LiteHeader.refresh();
    if (state.subject && sd()?.SUBJECTS?.[state.subject]) {
      global.LiteTheme.applyTheme(state.subject, { force: true });
      renderSubject(state.subject);
      if (state.section) {
        global.LiteDetail.open(state.subject, state.section, false, {
          onClose: () => navigate(state.subject, null),
        });
      }
    } else {
      global.LiteTheme.applyTheme('home', { force: true });
    }
    global.LiteMotionFX.syncPageLenis();
  }

  function login(name, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const { state } = st();
    state.user = String(name || 'Bạn').trim() || 'Bạn';
    st().applyMotionAttr();
    document.body.classList.remove('is-locked');
    renderHome();
    syncRoute(false);
    global.LiteMotionFX.syncPageLenis();
    if (opts.deferIntro) {
      prepareHomeIntro();
    } else {
      playHomeIntroBounce();
    }
  }

  function logout() {
    const { state, qs, showBackButton } = st();
    state.user = null;
    resetScopeLoader(true);
    global.LiteHeader.closePopover(true);
    global.LiteStageMorph.completeStageMorph();
    global.LiteDetail.close(true);
    global.LiteMotionFX.destroyAll();
    st().unlockScroll();
    state.subject = null;
    state.section = null;
    document.body.classList.remove('in-subject');
    showBackButton(false);

    const subjectWrap = qs('#liteSubjectStage');
    const homeStage = qs('#liteHomeStage');
    if (subjectWrap) subjectWrap.hidden = true;
    if (homeStage) homeStage.hidden = false;

    try {
      global.history.replaceState(null, '', '#/');
    } catch (_) {
      global.location.hash = '#/';
    }
    document.body.classList.add('is-locked');
  }

  function bindGlobalEvents() {
    const { qs } = st();

    qs('#liteDetailOverlay')?.addEventListener('click', (e) => {
      if (e.target === qs('#liteDetailOverlay') && st().state.subject) {
        navigate(st().state.subject, null);
      }
    });

    document.addEventListener('pointerdown', (e) => {
      if (global.LiteHeader.isPopoverOpen() && !e.target.closest('#liteGradePicker')) {
        global.LiteHeader.closePopover();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (
        global.KV_NAV_STACK?.hasActive?.() ||
        document.body.classList.contains('kv-shell-open') ||
        document.body.classList.contains('kv-modal-open')
      ) {
        return;
      }
      if (global.LiteDetail.isOpen() && !global.LiteDetail.isClosing() && st().state.subject) {
        navigate(st().state.subject, null);
        return;
      }
      if (global.LiteHeader.handleEscape()) return;
      if (st().state.user && st().state.subject) stepBack();
    });

    global.addEventListener('hashchange', () => {
      if (global.KV_ROUTER?.isContentRoutePopping?.() || global.KV_NAV_STACK?.isHashSuppressed?.()) return;
      syncRoute(true);
    });

    global.addEventListener('knowverse:class-assignments-changed', () => {
      global.LiteDetail.refreshContent();
    });

    global.addEventListener('knowverse:scopechange', () => {
      global.LiteDetail.refreshContent();
    });

    global.addEventListener('kv:subjects-loading', (e) => {
      const reason = e?.detail?.reason;
      if (reason === 'scope' || reason === 'grade') {
        showScopeLoader();
      }
    });

    global.addEventListener('kv:subjects-load-end', () => {
      if (scopeLoading) finishScopeLoader();
    });

    global.addEventListener('kv:data', () => {
      global.LiteHeader.refresh();
      if (st().state.subject) {
        global.LiteSubject.refreshInPlace(st().state.subject);
      }
      global.LiteDetail.refreshContent();
    });

    let resizeRaf = 0;
    const onViewportResize = () => {
      if (resizeRaf) return;
      resizeRaf = global.requestAnimationFrame(() => {
        resizeRaf = 0;
        global.LiteStageMorph.completeStageMorph();
        global.LiteDetail.onViewportResize();
        if (document.body.classList.contains('scroll-locked')) {
          st().updateScrollLockVar();
        }
      });
    };
    global.addEventListener('resize', onViewportResize, { passive: true });
    global.addEventListener('orientationchange', onViewportResize, { passive: true });
  }

  function init() {
    if (global.history && 'scrollRestoration' in global.history) {
      try {
        global.history.scrollRestoration = 'manual';
      } catch (_) {
        /* Bỏ qua nếu trình duyệt chặn scrollRestoration */
      }
    }
    global.LiteTheme.init();
    global.LiteHeader.init({
      onNavigate: navigate,
      onBack: stepBack,
      onGradeChanged: () => {
        if (st().state.subject) {
          global.LiteSubject.refreshInPlace(st().state.subject);
        }
      },
    });
    renderHome();
    global.LiteMotionFX.bindFluidInteractions(document.body, isTransitionBusy);
    bindGlobalEvents();
    sd()?.onSubjectsChange?.(handleSubjectsChanged);
    syncRoute(false);
    global.LiteMotionFX.syncPageLenis();
  }

  init();

  global.LiteApp = {
    state: st().state,
    render,
    navigate,
    login,
    logout,
    toast: st().toast,
    prepareHomeIntro,
    playHomeIntroBounce,
    prepareReturnReveal,
    playReturnReveal,
    clearReturnReveal,
    getMotionPref: st().getMotionPref,
    setMotionPref: (val) =>
      st().setMotionPref(val, (next) => {
        global.LiteMotionFX.syncPageLenis();
        global.LiteDetail.syncLenisForMotion(next);
        if (next !== 'full') {
          global.LiteStageMorph.clearAllHomeVisibility(true);
        }
      }),
    getColorPalette: () => sd().getColorPalette(),
    getSubjectTheme: (name) => sd().getSubjectTheme(name),
    resolveSubjectTheme: (c, opts) => sd().resolveSubjectTheme(c, opts),
    addSubject: (name, cfg, opts) => sd().addSubject(name, cfg, opts),
    updateSubject: (name, patch) => sd().updateSubject(name, patch),
    removeSubject: (name) => sd().removeSubject(name),
    setSubjects: (list, opts) => sd().setSubjects(list, opts),
    onSubjectsChange: (fn) => sd().onSubjectsChange(fn),
    SEARCH_SCOPES: (global.UIScopeFinder?.SCOPES || []).map((s) => ({ ...s })),
    getAvailableScopes: () => global.LiteHeader.getAvailableScopes(),
    getScopeContext: () => global.LiteHeader.getScopeContext(),
    setScopeContext: (ctx, opts) => global.LiteHeader.setScopeContext(ctx, opts),
    getSearchScope: () => global.LiteHeader.getSearchScope(),
    getSearchScopeInfo: () => global.LiteHeader.getSearchScopeInfo(),
    setSearchScope: (key, opts) => global.LiteHeader.setSearchScope(key, opts),
    onSearchScopeChange: (fn) => global.LiteHeader.onSearchScopeChange(fn),
  };
})(window);
