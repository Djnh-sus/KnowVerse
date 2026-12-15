/**
 * js/app.js
 * Điều phối chính của chế độ Không gian 3D (Hố đen):
 * - Khung môn học hình tròn + hào quang mặt trời + vệ tinh công thức trên quỹ đạo elip bất biến.
 * - Số Khối (12) lấp đầy 100% bóng đen hố đen, bấm bung vòng 10 · 11 · 12.
 * - Bảng Tìm & Mở nhanh môn học ở góc trái trên (đồng bộ PC & Mobile).
 * - Hỗ trợ Kéo (Pan) & Thu phóng (Zoom chuột giữa PC / 2 ngón Mobile), mức gần nhất = 0.86, tốc độ đĩa = 2x.
 * - Tự động đồng bộ khi Thêm / Sửa / Xóa môn học qua bộ Hook của window.StudyData / window.KnowVerse3D.
 */
(function () {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const {
    SUBJECTS,
    buildGraphFromSubjects,
    addSubject,
    updateSubject,
    removeSubject,
    setSubjects,
    onSubjectsChange,
    getColorPalette,
    getSubjectTheme,
    resolveSubjectTheme,
  } = window.StudyData;
  const { clamp, bindPressFeedback, setUiScale } = window.UIMotion;

  const state = {
    grade: 12,
    user: null,
    subject: null,
    scope: 'chung',
  };

  let bh = null;
  let toastTimer = 0;

  function updateResponsiveScale() {
    const w = window.innerWidth || 1024;
    const h = window.innerHeight || 768;
    const minDim = Math.min(w, h);
    const ui = clamp(minDim / 840, 0.56, 1.04);
    setUiScale(ui);
  }
  updateResponsiveScale();
  window.addEventListener('resize', updateResponsiveScale, { passive: true });

  bindPressFeedback(document.body);

  function toast(text) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = text;
    el.hidden = false;
    if (window.gsap) {
      window.gsap.killTweensOf(el);
      window.gsap.fromTo(
        el,
        { y: -14, opacity: 0, scale: 0.92 },
        { y: 0, opacity: 1, scale: 1, duration: 0.34, ease: 'appleBounce' }
      );
    }
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (window.gsap) {
        window.gsap.to(el, {
          y: -10,
          opacity: 0,
          scale: 0.95,
          duration: 0.24,
          ease: 'appleSpring',
          onComplete: () => { el.hidden = true; },
        });
      } else {
        el.hidden = true;
      }
    }, 2600);
  }

  function showBackButton(show) {
    const backBtn = $('#back');
    if (!backBtn) return;
    if (show) {
      backBtn.hidden = false;
      if (window.gsap) {
        window.gsap.killTweensOf(backBtn);
        window.gsap.fromTo(
          backBtn,
          { y: 16, opacity: 0, scale: 0.9 },
          { y: 0, opacity: 1, scale: 1, duration: 0.38, ease: 'appleBounce', clearProps: 'transform' }
        );
      }
    } else if (!backBtn.hidden) {
      if (window.gsap) {
        window.gsap.killTweensOf(backBtn);
        window.gsap.to(backBtn, {
          y: 12,
          opacity: 0,
          scale: 0.92,
          duration: 0.2,
          ease: 'appleSpring',
          onComplete: () => {
            backBtn.hidden = true;
            backBtn.style.opacity = '';
            backBtn.style.transform = '';
          },
        });
      } else {
        backBtn.hidden = true;
      }
    }
  }

  let panelsController = null;
  let subjectSystem = null;
  let hubsController = null;
  let subjectFinder = null;

  const detailModal = window.UIDetailModal.createDetailModal($('#detailOverlay'), {
    getAnchorElement: (sectionKey) => panelsController?.getCardElement(sectionKey),
    getScopeInfo: () => (subjectFinder ? subjectFinder.getScopeInfo() : { key: state.scope, label: 'Chung', school: null, classInfo: null }),
    getCurrentUser: () => window.KnowVersePortal?.currentUser || (state.user ? { name: state.user, role: 'user' } : null),
    onOpenChange(isOpen) {
      document.body.classList.toggle('detail-open', isOpen);
      if (isOpen) {
        window.KV_NAV_STACK?.push?.({
          id: 'kv-3d-detail',
          priority: 8,
          trackHistory: true,
          isOpen: () => Boolean(detailModal.isOpen),
          onBack: () => detailModal.close(),
        });
      } else {
        window.KV_NAV_STACK?.remove?.('kv-3d-detail');
      }
      if (state.subject) {
        showBackButton(!isOpen);
      }
    },
    onItemSelect(payload) {
      if (window.KV_CONTENT?.handleItemSelect) {
        window.KV_CONTENT.handleItemSelect(payload);
        return;
      }
      toast(`${payload.subject} · ${payload.item.title}`);
    },
    onUploadClick(payload) {
      if (window.KV_CONTENT?.handleUploadClick) {
        window.KV_CONTENT.handleUploadClick(payload);
        return;
      }
      if (payload.source === 'teacher') {
        toast(`Giao nội dung vào "${payload.sectionTitle}" môn ${payload.subject}`);
      } else {
        toast(`Đăng tải vào "${payload.sectionTitle}" môn ${payload.subject}`);
      }
    },
  });

  function openSectionModal(subjectName, sectionKey, triggerEl) {
    setLinkedHover(null);
    detailModal.open(subjectName, sectionKey, triggerEl);
  }

  function setLinkedHover(key) {
    panelsController?.setHoveredKey(key);
    subjectSystem?.setHoveredKey(key);
  }

  function selectSubject(name) {
    if (!name || !SUBJECTS[name]) return;
    gradeCore.close();
    subjectFinder?.close(true);
    if (bh) bh.focusRegion(name);
    else onSubjectChanged(name);
  }

  panelsController = window.UIPanels.createPanelsController($('#panelLayer'), {
    onOpenSection: openSectionModal,
    onHoverSection: setLinkedHover,
  });

  hubsController = window.UIHubs.createHubsController($('#hubLayer'), {
    onSelectSubject: selectSubject,
  });

  subjectSystem = window.UISubjectSystem.createSubjectSystem(
    $('#systemLayer'),
    panelsController,
    {
      getHubPosition: (name) => hubsController?.getHubPosition(name),
      onOpenSection: openSectionModal,
      onHoverSection: setLinkedHover,
    }
  );

  const gradeCore = window.UIGradeCore.createGradeCore($('#gradeLayer'), {
    initialGrade: state.grade,
    onChangeGrade(g) {
      state.grade = g;
      window.dispatchEvent(new CustomEvent('kv:gradechange', { detail: { grade: g } }));
      toast(`Đã chọn Khối ${g}`);
    },
    onLockedGrade(item) {
      toast(`${item.label} sắp ra mắt. Hiện tại hệ thống đang mở Khối ${state.grade}.`);
    },
  });

  function syncGradeCoreScope(scopeInfo) {
    const classTarget = scopeInfo && scopeInfo.key === 'lop' ? scopeInfo.classInfo : null;
    gradeCore.setClassMode?.(classTarget);
  }

  if (window.UISubjectFinder) {
    subjectFinder = window.UISubjectFinder.createSubjectFinder($('#subjectFinder'), {
      initialScope: state.scope,
      onSelectSubject: selectSubject,
      onResetView: () => bh?.resetOverview?.(true),
      onScopeChange: (scopeInfo) => {
        state.scope = scopeInfo.key;
        syncGradeCoreScope(scopeInfo);
      },
    });
    const initScopeInfo = subjectFinder.getScopeInfo();
    state.scope = initScopeInfo.key;
    syncGradeCoreScope(initScopeInfo);
  }

  function rebuildFallbackButtons() {
    const list = $('#fallback');
    if (!list || bh) return;
    list.replaceChildren();
    for (const name of Object.keys(SUBJECTS)) {
      const b = Object.assign(document.createElement('button'), { type: 'button', textContent: name });
      b.addEventListener('click', () => selectSubject(name));
      list.append(b);
    }
  }

  // Đồng bộ toàn bộ 3D UI & quỹ đạo ngay khi Thêm / Sửa / Xóa / Nạp lại môn qua StudyData hook
  function syncSubjects(changeDetail = null) {
    if (state.subject && !SUBJECTS[state.subject]) {
      detailModal.close(true);
    }

    const isInPlaceUpdate = Boolean(
      changeDetail &&
      changeDetail.type === 'update' &&
      !changeDetail.satellitesChanged
    );

    // Fix 3D I1: Khi chỉ đổi màu và/hoặc nội dung bài học (không đổi vệ tinh/thứ tự quỹ đạo),
    // cập nhật tại chỗ không gọi thừa bh.update(), không re-bounce hệ sao và giữ nguyên `activeAnchorEl`!
    if (isInPlaceUpdate) {
      hubsController?.refreshTheme?.(changeDetail.name);
      subjectFinder?.refresh();
      if (state.subject && changeDetail.name === state.subject) {
        subjectSystem?.refreshCurrentTheme?.();
        panelsController?.refreshTheme?.(state.subject);
        panelsController?.refreshCounts?.(state.subject);
        detailModal.refreshTheme?.(state.subject);
        if (changeDetail.contentChanged && detailModal.isOpen) {
          detailModal.refreshContent?.();
        }
      }
      return;
    }

    hubsController?.rebuild();
    subjectFinder?.refresh();
    if (bh) {
      bh.update(buildGraphFromSubjects());
    } else {
      if (state.subject && !SUBJECTS[state.subject]) {
        onSubjectChanged(null);
      }
      rebuildFallbackButtons();
    }

    if (
      state.subject &&
      SUBJECTS[state.subject] &&
      (changeDetail?.type === 'reset' || (changeDetail?.type === 'update' && changeDetail.name === state.subject))
    ) {
      subjectSystem?.refreshCurrentSubject?.();
      detailModal.refreshTheme?.(state.subject);
      if (detailModal.isOpen) {
        detailModal.rebindAnchor?.();
        detailModal.refreshContent?.();
      }
    }
  }
  onSubjectsChange(syncSubjects);
  window.addEventListener('kv:data', () => {
    if (state.subject) {
      panelsController?.refreshCounts?.(state.subject);
    }
    if (detailModal.isOpen) {
      detailModal.refreshContent?.();
    }
  });

  function onSubjectChanged(name) {
    state.subject = name || null;

    if (!name) {
      window.KV_NAV_STACK?.remove?.('kv-3d-subject');
      detailModal.close(true);
      document.body.classList.remove('in-subject');
      showBackButton(false);
      if (!bh) subjectSystem.hide();
      return;
    }

    subjectFinder?.close(true);
    document.body.classList.add('in-subject');
    window.KV_NAV_STACK?.push?.({
      id: 'kv-3d-subject',
      priority: 5,
      trackHistory: true,
      isOpen: () => Boolean(state.subject),
      onBack: () => backToAll(),
    });
    showBackButton(!detailModal.isOpen);
  }

  function backToAll() {
    if (detailModal.isOpen) detailModal.close(true);
    if (bh && bh.region) bh.focusRegion(null);
    else onSubjectChanged(null);
  }

  $('#back').addEventListener('click', backToAll);

  function login(name) {
    const cleanName = (name || 'Bạn').trim() || 'Bạn';
    state.user = cleanName;
    document.body.classList.remove('locked');

    const loginEl = $('#login');
    if (loginEl && !loginEl.hidden) {
      if (window.gsap) {
        window.gsap.to(loginEl, {
          opacity: 0,
          scale: 0.96,
          duration: 0.32,
          ease: 'appleSpring',
          onComplete: () => {
            loginEl.hidden = true;
            loginEl.style.opacity = '';
            loginEl.style.transform = '';
          },
        });
      } else {
        loginEl.hidden = true;
      }
    }

    $('#me').hidden = false;
    $('#avatarLetter').textContent = cleanName[0].toUpperCase();
    $('#who').textContent = cleanName;
    subjectFinder?.setVisible(true);
    subjectFinder?.refresh();
  }

  function logout() {
    state.user = null;
    detailModal.close(true);
    gradeCore.close();
    subjectFinder?.setVisible(false);
    backToAll();
    $('#menu').hidden = true;
    $('#me').hidden = true;
    document.body.classList.add('locked');

    const loginEl = $('#login');
    loginEl.hidden = false;
    if (window.gsap) {
      window.gsap.fromTo(
        loginEl.querySelector('.sheet'),
        { scale: 0.92, opacity: 0 },
        { scale: 1, opacity: 1, duration: 0.38, ease: 'appleBounce' }
      );
    }
    $('#email').focus();
  }

  // API & Hook mở cho Portal và tính năng Quản lý Thêm/Xóa môn sau này
  const api3D = {
    enter: (name) => login(name),
    setOverlayOpen: (open) => {
      if (open) subjectFinder?.close(true);
      bh?.setOverlayOpen?.(open);
    },
    logout,
    syncSubjects,
    focusSubject: selectSubject,
    backToOverview: backToAll,
    resetView: () => bh?.resetOverview?.(true),
    addSubject,
    updateSubject,
    removeSubject,
    setSubjects,
    onSubjectsChange,
    getColorPalette,
    getSubjectTheme,
    resolveSubjectTheme,
    SEARCH_SCOPES: window.UISubjectFinder ? window.UISubjectFinder.SCOPES : [],
    getAvailableScopes: () => (subjectFinder ? subjectFinder.getAvailableScopes() : []),
    getScopeContext: () => (subjectFinder ? subjectFinder.getScopeContext() : { school: null, classInfo: null }),
    setScopeContext: (ctx, opts) => {
      if (!subjectFinder) return { school: null, classInfo: null };
      const res = subjectFinder.setScopeContext(ctx, opts);
      const info = subjectFinder.getScopeInfo();
      state.scope = info.key;
      syncGradeCoreScope(info);
      return res;
    },
    getSearchScope: () => (subjectFinder ? subjectFinder.getScope() : state.scope),
    getSearchScopeInfo: () => (subjectFinder ? subjectFinder.getScopeInfo() : { key: state.scope, label: 'Chung', school: null, classInfo: null }),
    setSearchScope: (key, opts) => {
      if (!subjectFinder) return { key: state.scope, label: 'Chung', school: null, classInfo: null };
      const res = subjectFinder.setScope(key, opts);
      state.scope = res.key;
      syncGradeCoreScope(res);
      return res;
    },
    onSearchScopeChange: (fn) => (subjectFinder ? subjectFinder.onScopeChange(fn) : () => {}),
  };
  window.KnowVerse3D = api3D;

  if (!window.KnowVersePortal) {
    $('#loginForm').addEventListener('submit', (e) => {
      e.preventDefault();
      login($('#email').value.split('@')[0] || 'Bạn');
    });
    $('#google').addEventListener('click', () => login('Bạn'));

    $('#avatar').addEventListener('click', () => {
      const menu = $('#menu');
      const willOpen = menu.hidden;
      menu.hidden = !willOpen;
      $('#avatar').setAttribute('aria-expanded', String(willOpen));
      if (willOpen && window.gsap) {
        window.gsap.fromTo(
          menu,
          { scale: 0.88, opacity: 0, y: -6 },
          { scale: 1, opacity: 1, y: 0, duration: 0.28, ease: 'appleBounce' }
        );
      }
    });

    $('#logout').addEventListener('click', logout);

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#me')) $('#menu').hidden = true;
    });
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    if (
      window.KV_NAV_STACK?.hasActive?.() ||
      document.body.classList.contains('kv-shell-open') ||
      document.body.classList.contains('kv-modal-open')
    ) {
      return;
    }
    if (subjectFinder?.isOpen) subjectFinder.close();
    else if (detailModal.isOpen) detailModal.close();
    else if (gradeCore.isOpen) gradeCore.close();
    else if (!$('#menu').hidden) $('#menu').hidden = true;
    else if (state.user && state.subject) backToAll();
  });

  // Bản đồ Hố đen 3D (spinRate = 2.0x, gần nhất = 0.86, mở khóa kéo Pan & Zoom)
  if (typeof supportsWebGL2 === 'function' && supportsWebGL2(document)) {
    bh = createBlackHole($('#scene'), buildGraphFromSubjects(), {
      nativeHubs: false,
      readingPanel: false,
      showLinks: false,
      spinRate: 2.0,
      minOverviewZoom: 0.25,
      maxOverviewZoom: 0.86,
      tiltRange: [0.085, 0.038],
      onRegionChange: (name) => onSubjectChanged(name),
      onFrame: (frame) => {
        hubsController.updateFrame(frame);
        gradeCore.updateFrame(frame);
        subjectSystem.updateFrame(frame);
        subjectFinder?.updateFrame(frame);
      },
      label: 'Không gian môn học 3D. Kéo để di chuyển, cuộn hoặc chụm 2 ngón để thu phóng, chọn môn để vào học.',
    });

    window.addEventListener('pointermove', (e) => {
      if (!bh || document.body.classList.contains('locked')) return;
      if (e.pointerType && e.pointerType !== 'mouse') {
        bh.setTilt(0, 0);
        return;
      }
      if (e.buttons) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      bh.setTilt(nx, ny);
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      bh?.setTilt(0, 0);
    });
  } else {
    const list = $('#fallback');
    list.hidden = false;
    rebuildFallbackButtons();
  }

  $('#email').focus();
})();
