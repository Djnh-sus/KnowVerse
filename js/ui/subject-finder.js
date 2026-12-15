/**
 * js/ui/subject-finder.js
 * Nút mở bảng Tìm & Mở nhanh môn học góc trái trên cho chế độ 3D.
 * Toàn bộ phần thân Popover (Phạm vi, thẻ Trường/Lớp, ô tìm & khung DS môn) dùng chung qua window.UIScopeFinder.
 */
(function (global) {
  'use strict';

  function buildTriggerButton() {
    const triggerBtn = document.createElement('button');
    triggerBtn.type = 'button';
    triggerBtn.className = 'kv-finder-trigger';
    triggerBtn.setAttribute('aria-haspopup', 'dialog');
    triggerBtn.setAttribute('aria-expanded', 'false');
    triggerBtn.setAttribute('aria-label', 'Tìm và chọn nhanh môn học');

    triggerBtn.innerHTML = `
      <span class="kv-finder-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="7"/>
          <path d="M20 20l-3.6-3.6"/>
        </svg>
      </span>
      <span class="kv-finder-label">Môn học</span>
      <span class="kv-finder-count" id="kvFinderCount">0</span>
      <span class="kv-finder-sep" aria-hidden="true"></span>
      <span class="kv-finder-scope-tag" id="kvFinderScopeTag"></span>
      <span class="kv-finder-chev" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 9l6 6 6-6"/>
        </svg>
      </span>
    `;

    return {
      triggerBtn,
      countBadge: triggerBtn.querySelector('#kvFinderCount'),
      triggerScopeTag: triggerBtn.querySelector('#kvFinderScopeTag'),
    };
  }

  function buildResetFooter() {
    const footEl = document.createElement('div');
    footEl.className = 'kv-finder-foot';
    footEl.hidden = true;

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'kv-finder-reset';
    resetBtn.innerHTML = `
      <span class="kv-finder-reset-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="3"/>
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>
        </svg>
      </span>
      <span>Về giữa</span>
    `;

    footEl.appendChild(resetBtn);
    return { footEl, resetBtn };
  }

  function createSubjectFinder(hostEl, options = {}) {
    const ScopeFinder = global.UIScopeFinder;
    const {
      subjects = global.StudyData.SUBJECTS,
      normalizeSearchText = global.StudyData.normalizeSearchText || ((s) => String(s || '').toLowerCase().trim()),
      initialScope = ScopeFinder.SCOPES[0].key,
      initialScopeContext = ScopeFinder.DEFAULT_SCOPE_CONTEXT,
      onSelectSubject,
      onResetView,
      onScopeChange,
    } = options;

    let container = hostEl;
    if (!container) {
      container = document.createElement('div');
      container.id = 'subjectFinder';
      container.hidden = true;
      document.body.appendChild(container);
    }

    container.replaceChildren();

    const { triggerBtn, countBadge, triggerScopeTag } = buildTriggerButton();
    const { footEl, resetBtn } = buildResetFooter();

    const popoverEl = document.createElement('div');
    popoverEl.hidden = true;

    let viewTransformed = false;

    const core = ScopeFinder.createScopeFinderPopover(popoverEl, {
      subjects,
      normalizeSearchText,
      initialScope,
      initialScopeContext,
      footerSlotEl: footEl,
      isReducedMotion: () => Boolean(global.UIMotion?.isReduced),
      onCountChange: (n) => {
        if (countBadge) countBadge.textContent = String(n);
      },
      onSyncUI: (info) => {
        if (triggerScopeTag) triggerScopeTag.textContent = info.label;
      },
      onSelectSubject: (name, scopeInfo) => {
        close(true);
        onSelectSubject?.(name, scopeInfo);
      },
      onScopeChange,
    });

    container.append(triggerBtn, popoverEl);

    function open() {
      footEl.hidden = !viewTransformed;
      core.open(triggerBtn, { autoFocus: true });
      global.KV_NAV_STACK?.push?.({
        id: 'kv-3d-subject-finder',
        priority: 30,
        trackHistory: false,
        isOpen: () => Boolean(core.isOpen),
        onBack: () => {
          if (core.isScopeOpen) core.setScopeOpen(false);
          else close();
        },
      });
    }

    function close(immediate = false) {
      global.KV_NAV_STACK?.remove?.('kv-3d-subject-finder');
      core.close(triggerBtn, immediate);
    }

    function toggle() {
      if (core.isOpen) close();
      else open();
    }

    triggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });

    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
      onResetView?.();
    });

    document.addEventListener('pointerdown', (e) => {
      if (core.isOpen && !container.contains(e.target)) {
        close();
      }
    });

    // Capture Escape: đóng ô phạm vi trước nếu đang bung, lần sau đóng popover tìm môn
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && core.isOpen && !global.KV_NAV_STACK?.hasActive?.()) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (core.isScopeOpen) core.setScopeOpen(false);
          else close();
        }
      },
      true
    );

    function updateFrame(frame) {
      const { focusProgress = 0, region, isOverviewTransformed = false } = frame;
      viewTransformed = Boolean(isOverviewTransformed);
      if (core.isOpen) {
        footEl.hidden = !viewTransformed;
      }
      const hideInTransition = Boolean(region) || focusProgress > 0.08;
      if (hideInTransition && core.isOpen) {
        close(true);
      }
      const nextOp = hideInTransition ? '0' : '1';
      if (container.dataset.lastOp !== nextOp) {
        container.dataset.lastOp = nextOp;
        container.style.opacity = nextOp;
        container.style.pointerEvents = hideInTransition ? 'none' : 'auto';
      }
    }

    function setVisible(show) {
      container.hidden = !show;
      if (!show && core.isOpen) close(true);
    }

    return {
      SCOPES: ScopeFinder.SCOPES.map((s) => ({ ...s })),
      open,
      close,
      refresh: () => core.refresh(),
      setVisible,
      updateFrame,
      getAvailableScopes: () => core.getAvailableScopes(),
      getScopeContext: () => core.getScopeContext(),
      setScopeContext: (ctx, opts) => core.setScopeContext(ctx, opts),
      getScope: () => core.getScope(),
      getScopeInfo: () => core.getScopeInfo(),
      setScope: (key, opts) => core.setScope(key, opts),
      onScopeChange: (fn) => core.onScopeChange(fn),
      get isOpen() { return core.isOpen; },
      get isScopeOpen() { return core.isScopeOpen; },
    };
  }

  global.UISubjectFinder = {
    get SCOPES() {
      return (global.UIScopeFinder?.SCOPES || []).map((s) => ({ ...s }));
    },
    createSubjectFinder,
  };
})(window);
