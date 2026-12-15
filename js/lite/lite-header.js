/**
 * js/lite/lite-header.js
 * Quản lý thanh Header trong suốt của Giao diện Nhẹ (#liteHeader):
 * - Nút viên thuốc Khối | Phạm vi, nút Quay về, #liteGradePopover (UIScopeFinder + Accordion chọn Khối).
 * - Giữ nguyên nhãn trạng thái item.status, hiệu ứng rung đàn hồi cho khối đang khóa và GSAP hover springs.
 */
(function (global) {
  'use strict';

  const st = () => global.LiteState;
  const sd = () => global.StudyData || {};
  const ui = () => global.LiteIcons?.ui || {};

  let scopeFinder = null;
  let gradeDropEl = null;
  let callbacks = {};
  let headerObserver = null;

  function syncTriggerAndGrade(info, meta) {
    const { state, qs } = st();
    const isClassMode = Boolean(meta?.isClassMode);
    const classLabel = meta?.classLabel || '';
    state.scope = info.key;

    const btn = qs('#liteGradeBtn');
    const lbl = qs('#liteGradeLabel');
    const sep = btn ? qs('.lite-grade-sep', btn) : null;
    const tagEl = qs('#liteScopeTag');

    if (isClassMode) {
      if (lbl) lbl.textContent = classLabel;
      if (sep) sep.hidden = true;
      if (tagEl) tagEl.hidden = true;
      if (btn) btn.setAttribute('aria-label', `${classLabel}. Bấm để đổi phạm vi.`);
    } else {
      if (lbl) lbl.textContent = `Khối ${state.grade}`;
      if (sep) sep.hidden = false;
      if (tagEl) {
        tagEl.hidden = false;
        tagEl.textContent = info.label;
      }
      if (btn) btn.setAttribute('aria-label', `Khối ${state.grade}, phạm vi ${info.label}. Bấm để chọn khối hoặc phạm vi.`);
    }

    if (gradeDropEl) {
      gradeDropEl.hidden = isClassMode;
      if (isClassMode && state.gradeAccordionOpen) setGradeAccordionOpen(false, true);
    }
    syncGradeDropdownUI();
  }

  function setGradeAccordionOpen(nextOpen, immediate) {
    const { state, qs, qsa, isReduced } = st();
    const info = scopeFinder ? scopeFinder.getScopeInfo() : { key: state.scope, classInfo: null };
    const isClassMode = info.key === 'lop' && Boolean(info.classInfo);
    const willOpen = !isClassMode && Boolean(nextOpen);

    if (state.gradeAccordionOpen === willOpen && !immediate) return;
    if (willOpen && scopeFinder?.isScopeOpen) scopeFinder.setScopeOpen(false, true);
    state.gradeAccordionOpen = willOpen;
    if (!gradeDropEl) return;

    const head = qs('.lite-grade-drop-head', gradeDropEl);
    const wrap = qs('.lite-grade-drop-wrap', gradeDropEl);
    const opts = qsa('.lite-grade-option', gradeDropEl);

    gradeDropEl.classList.toggle('is-open', willOpen);
    if (head) head.setAttribute('aria-expanded', String(willOpen));
    if (wrap) wrap.setAttribute('aria-hidden', String(!willOpen));
    global.UIScopeFinder?.animateOptionButtons?.(opts, willOpen, Boolean(immediate), isReduced());
  }

  function handleGradeSelect(item, btn) {
    const { state, toast, isReduced } = st();
    const gsap = global.gsap;

    if (!item.active) {
      if (gsap && !isReduced() && btn) {
        gsap.fromTo(
          btn,
          { x: -7 },
          { x: 0, duration: 0.46, ease: 'elastic.out(1.45, 0.28)', overwrite: 'auto' }
        );
      }
      toast(`${item.label} sắp ra mắt. Hiện tại hệ thống đang mở Khối ${state.grade}.`);
      return;
    }

    state.grade = item.grade;
    scopeFinder?.syncScopeUI?.(false);
    setGradeAccordionOpen(false);
    closePopover();
    global.dispatchEvent(new CustomEvent('kv:gradechange', { detail: { grade: item.grade } }));
    callbacks.onGradeChanged?.(item.grade);
    toast(`Đã chọn ${item.label}`);
  }

  function createGradeOptionButton(item) {
    const { state } = st();
    const isActive = item.active && item.grade === state.grade;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lite-grade-option${isActive ? ' is-active' : ''}${!item.active ? ' is-locked' : ''}`;
    btn.setAttribute('role', 'menuitemradio');
    btn.setAttribute('aria-checked', String(isActive));

    const left = document.createElement('span');
    left.className = 'lite-grade-option-left';
    if (item.active) {
      const dot = document.createElement('span');
      dot.className = 'grade-dot';
      left.appendChild(dot);
    } else {
      const lock = document.createElement('span');
      lock.className = 'grade-lock';
      lock.innerHTML = ui().lock || '';
      left.appendChild(lock);
    }

    const label = document.createElement('span');
    label.textContent = item.label;
    left.appendChild(label);

    const badge = document.createElement('span');
    badge.className = 'grade-state';
    badge.textContent = item.status || (isActive ? 'Đang mở' : 'Sắp mở');

    btn.append(left, badge);
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      handleGradeSelect(item, btn);
    });
    return btn;
  }

  function syncGradeDropdownUI() {
    const { state, qs } = st();
    if (!gradeDropEl) return;
    const valEl = qs('#liteGradeDropValue', gradeDropEl);
    if (valEl) valEl.textContent = `Khối ${state.grade}`;
    const list = qs('.lite-grade-list', gradeDropEl);
    if (!list) return;
    const grades = sd().GRADES || [];
    list.replaceChildren(...grades.map(createGradeOptionButton));
  }

  function buildGradeDropdownSection() {
    const { state } = st();
    const gradeDrop = document.createElement('div');
    gradeDrop.className = 'lite-grade-drop';

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'lite-grade-drop-head';
    head.setAttribute('aria-expanded', 'false');
    head.setAttribute('aria-label', 'Chọn khối lớp');
    head.innerHTML = `
      <span class="kv-finder-scope-text">
        <span class="kv-finder-scope-prefix">Khối:</span>
        <span class="kv-finder-scope-value" id="liteGradeDropValue">Khối ${state.grade}</span>
      </span>
      <span class="kv-finder-scope-chev" aria-hidden="true">${ui().chevronDown || ''}</span>
    `;
    head.addEventListener('click', (e) => {
      e.stopPropagation();
      setGradeAccordionOpen(!state.gradeAccordionOpen);
    });

    const wrap = document.createElement('div');
    wrap.className = 'lite-grade-drop-wrap';
    wrap.setAttribute('aria-hidden', 'true');

    const inner = document.createElement('div');
    inner.className = 'lite-grade-drop-inner';

    const list = document.createElement('div');
    list.className = 'lite-grade-list';
    list.setAttribute('role', 'radiogroup');
    list.setAttribute('aria-label', 'Danh sách khối lớp');

    inner.appendChild(list);
    wrap.appendChild(inner);
    gradeDrop.append(head, wrap);
    return gradeDrop;
  }

  function buildGradePopover() {
    const { state, qs, isReduced } = st();
    const pop = qs('#liteGradePopover');
    if (!pop || !global.UIScopeFinder) return;

    state.gradeAccordionOpen = false;
    gradeDropEl = buildGradeDropdownSection();
    syncGradeDropdownUI();

    scopeFinder = global.UIScopeFinder.createScopeFinderPopover(pop, {
      subjects: sd().SUBJECTS,
      middleSlotEl: gradeDropEl,
      getCurrentSubject: () => state.subject,
      isReducedMotion: isReduced,
      onBeforeScopeToggle: () => {
        if (state.gradeAccordionOpen) setGradeAccordionOpen(false, true);
      },
      onSyncUI: syncTriggerAndGrade,
      onSelectSubject: (name) => {
        closePopover(true);
        callbacks.onNavigate?.(name, null);
      },
    });

    global.KV_SCOPE?.syncScopeToMountedMode?.();
  }

  function openPopover() {
    const btn = st().qs('#liteGradeBtn');
    if (!btn || !scopeFinder || scopeFinder.isOpen) return;
    setGradeAccordionOpen(false, true);
    scopeFinder.open(btn, { autoFocus: true });
    global.KV_NAV_STACK?.push?.({
      id: 'kv-lite-scope-popover',
      priority: 30,
      trackHistory: false,
      isOpen: () => Boolean(scopeFinder?.isOpen),
      onBack: () => handleEscape(),
    });
  }

  function closePopover(immediate) {
    const btn = st().qs('#liteGradeBtn');
    global.KV_NAV_STACK?.remove?.('kv-lite-scope-popover');
    if (!btn || !scopeFinder || !scopeFinder.isOpen) return;
    setGradeAccordionOpen(false, true);
    scopeFinder.close(btn, Boolean(immediate));
  }

  function togglePopover() {
    if (scopeFinder?.isOpen) closePopover();
    else openPopover();
  }

  function setupScrollObserver() {
    const { qs } = st();
    const hdr = qs('#liteHeader');
    const sentinel = qs('#liteSentinel');
    if (!hdr || !sentinel || !global.IntersectionObserver) return;
    if (headerObserver) headerObserver.disconnect();
    headerObserver = new global.IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) hdr.classList.toggle('is-scrolled', !entry.isIntersecting);
      },
      { threshold: 0 }
    );
    headerObserver.observe(sentinel);
  }

  function initHeaderIconsAndButtons() {
    const { qs } = st();
    const chev = qs('#liteGradeChev');
    if (chev) chev.innerHTML = ui().chevronDown || '';
    const backIcon = qs('#liteBackIcon');
    if (backIcon) backIcon.innerHTML = ui().back || '';

    const gradeBtn = qs('#liteGradeBtn');
    if (gradeBtn) {
      gradeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        togglePopover();
      });
    }

    const backBtn = qs('#liteBack');
    if (backBtn) {
      backBtn.addEventListener('click', () => {
        callbacks.onBack?.();
      });
    }

    global.LiteMotionFX?.bindHeaderButtonSprings?.(backBtn, backIcon, gradeBtn);
  }

  function refresh() {
    scopeFinder?.renderList?.();
    syncGradeDropdownUI();
  }

  function handleEscape() {
    if (!scopeFinder?.isOpen) return false;
    if (scopeFinder.isScopeOpen) scopeFinder.setScopeOpen(false);
    else if (st().state.gradeAccordionOpen) setGradeAccordionOpen(false);
    else closePopover();
    return true;
  }

  function init(opts) {
    callbacks = opts && typeof opts === 'object' ? opts : {};
    initHeaderIconsAndButtons();
    buildGradePopover();
    setupScrollObserver();
  }

  global.LiteHeader = {
    init,
    refresh,
    closePopover,
    handleEscape,
    isPopoverOpen: () => Boolean(scopeFinder?.isOpen),
    getAvailableScopes: () => (scopeFinder ? scopeFinder.getAvailableScopes() : []),
    getScopeContext: () => (scopeFinder ? scopeFinder.getScopeContext() : { school: null, classInfo: null }),
    setScopeContext: (ctx, opts) => (scopeFinder ? scopeFinder.setScopeContext(ctx, opts) : { school: null, classInfo: null }),
    getSearchScope: () => (scopeFinder ? scopeFinder.getScope() : st().state.scope),
    getSearchScopeInfo: () => (scopeFinder ? scopeFinder.getScopeInfo() : { key: st().state.scope, label: 'Chung', school: null, classInfo: null }),
    setSearchScope: (key, opts) => (scopeFinder ? scopeFinder.setScope(key, opts) : global.LiteHeader.getSearchScopeInfo()),
    onSearchScopeChange: (fn) => (scopeFinder ? scopeFinder.onScopeChange(fn) : () => {}),
  };
})(window);
