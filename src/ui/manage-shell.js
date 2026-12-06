// src/ui/manage-shell.js — Mục "Quản lý" + Khung 2 cột PC (>900px) / Menu 3 gạch & Kính lúp Mobile (<=900px) dùng chung cho 4 phân khu.
import { getMe, onMeChange } from '../app/session.js';
import {
  h,
  clearEl,
  iconShield,
  iconClass,
  iconInbox,
  iconSchool,
  iconSliders,
  iconClose,
  iconMenu,
  iconSearch,
} from './dom.js';
import { openOverlay, closeAllOverlays, attachScopedLenis, prefersReducedMotion } from './modal.js';

const sectionRenderers = new Map();
let activeModal = null;
let pendingReviewCount = 0;

export function registerManageTab(key, renderer) {
  if (typeof renderer === 'function') {
    sectionRenderers.set(key, renderer);
  }
}

export function setReviewBadgeCount(count) {
  pendingReviewCount = Math.max(0, Number(count) || 0);
  syncMenuEntries(getMe());
  const rowBadge = document.querySelector('#kvManageReviewBadge');
  if (rowBadge) {
    rowBadge.textContent = pendingReviewCount > 99 ? '99+' : String(pendingReviewCount);
    rowBadge.hidden = pendingReviewCount === 0;
  }
}

function getAvailableSections(me) {
  if (!me) return [];
  const items = [];
  if (me.canReview) {
    items.push({
      key: 'review',
      label: 'Duyệt bài',
      desc: 'Xem và duyệt các bài được giao hoặc thuộc phạm vi bạn quản lý',
      icon: iconInbox,
      primary: true,
      hasBadge: true,
    });
  }

  const managedClasses = Array.isArray(me.managedClasses)
    ? me.managedClasses
    : (me.classes || []).filter((c) => c.my_role === 'homeroom' || c.my_role === 'subject_teacher');
  if (managedClasses.length > 0) {
    const classNames = [...new Set(managedClasses.map((c) => c.name).filter(Boolean))];
    items.push({
      key: 'classes',
      label: 'Lớp của tôi',
      desc: classNames.length
        ? `Lớp quản lý: ${classNames.slice(0, 4).join(', ')}${classNames.length > 4 ? ` (+${classNames.length - 4})` : ''}`
        : 'Bài tập, môn của lớp, học sinh và thống kê',
      icon: iconClass,
    });
  }

  const isSchoolMgr = Array.isArray(me.managedSchoolIds) && me.managedSchoolIds.length > 0;
  const hasSchoolSubjectRole = Array.isArray(me.schoolSubjectEntries) && me.schoolSubjectEntries.length > 0;
  if (isSchoolMgr || hasSchoolSubjectRole) {
    items.push({
      key: 'school',
      label: isSchoolMgr ? 'Quản lý trường' : 'Quản lý môn trường',
      desc: isSchoolMgr
        ? me.schoolName
          ? `${me.schoolName} · thành viên, giáo viên, lớp, môn riêng và thống kê`
          : 'Thành viên, giáo viên, lớp học, môn riêng và thống kê'
        : me.schoolName
          ? `${me.schoolName} · duyệt bài, bài đăng, thống kê môn và báo lỗi`
          : 'Duyệt bài, quản lý bài đăng, thống kê môn và xử lý báo lỗi',
      icon: iconSchool,
    });
  }

  if (me.canAdmin) {
    items.push({
      key: 'admin',
      label: 'Quản trị hệ thống',
      desc: 'Người dùng, trường học, môn chung, bài đã đăng, hạn mức và báo lỗi',
      icon: iconSliders,
    });
  }
  return items;
}

function buildManageRoleBadges(me) {
  if (!me) return [];
  if (Array.isArray(me.roleBadges) && me.roleBadges.length > 0) {
    return me.roleBadges.filter((b) => b && b.kind !== 'student');
  }
  const out = [];
  if (me.isAdmin) out.push({ kind: 'admin', label: 'Admin Web' });
  if (me.managedSchoolIds?.length) {
    out.push({
      kind: 'school_manager',
      label: me.schoolName ? `QL trường · ${me.schoolName}` : 'Quản lý trường',
    });
  }
  if (me.managedSubjectNames?.length) {
    me.managedSubjectNames.forEach((n) => out.push({ kind: 'subject_manager', label: `QL môn chung · ${n}` }));
  } else if (me.managedSubjectIds?.length) {
    out.push({ kind: 'subject_manager', label: 'QL môn chung' });
  }
  if (me.schoolSubjectNames?.length) {
    me.schoolSubjectNames.forEach((n) => out.push({ kind: 'school_subject', label: `QL môn trường · ${n}` }));
  }
  const managedCls = Array.isArray(me.managedClasses)
    ? me.managedClasses
    : (me.classes || []).filter((c) => c.my_role === 'homeroom' || c.my_role === 'subject_teacher');
  const hrNames = [...new Set(managedCls.filter((c) => c.my_role === 'homeroom').map((c) => c.name).filter(Boolean))];
  hrNames.forEach((n) => out.push({ kind: 'homeroom', label: `QL lớp ${n}` }));
  const stNames = [...new Set(managedCls.filter((c) => c.my_role === 'subject_teacher').map((c) => c.name).filter(Boolean))];
  stNames.forEach((n) => out.push({ kind: 'class_subject', label: `GV bộ môn · Lớp ${n}` }));
  return out;
}

function animateBodySwap(targetEl, direction = 'in') {
  if (!targetEl || !window.gsap || prefersReducedMotion()) return;
  const startY = direction === 'back' || direction === 'up' ? -8 : 8;
  window.gsap.killTweensOf(targetEl);
  window.gsap.fromTo(
    targetEl,
    { autoAlpha: 0, y: startY },
    { autoAlpha: 1, y: 0, duration: 0.22, ease: 'power3.out', overwrite: 'auto', clearProps: 'transform,opacity,visibility' }
  );
}

function moveNavThumb(listEl, thumbEl, activeBtn, animate = true) {
  if (!listEl || !thumbEl) return;
  if (!activeBtn) {
    thumbEl.style.opacity = '0';
    return;
  }
  const top = activeBtn.offsetTop;
  const height = activeBtn.offsetHeight;
  if (height <= 0) return;

  // Chỉ set height khi khác (không animate height để giữ 100% GPU compositor transform)
  if (thumbEl.style.height !== `${height}px`) {
    thumbEl.style.height = `${height}px`;
  }

  const shouldAnimate = animate && !prefersReducedMotion() && Boolean(window.gsap);
  if (shouldAnimate) {
    window.gsap.to(thumbEl, {
      y: top,
      opacity: 1,
      duration: 0.3,
      ease: 'power3.out',
      overwrite: 'auto',
      force3D: true,
    });
  } else {
    if (window.gsap) window.gsap.killTweensOf(thumbEl);
    thumbEl.style.transform = `translate3d(0, ${top}px, 0)`;
    thumbEl.style.opacity = '1';
  }
}

/**
 * Khung không gian làm việc thống nhất cho cả 4 phân khu trong Quản lý:
 * - Desktop (> 900px): 2 cột (Sidebar trái: tiêu đề + bộ chọn + danh sách tab cuộn; Cột phải: thanh tìm kiếm/tiêu đề + X + khung nội dung chính).
 * - Mobile (<= 900px): Thanh trên cùng (Nút 3 gạch + Tiêu đề + Nút kính lúp + X), bấm 3 gạch mở popover tab, bấm kính lúp bung ô tìm kiếm.
 */
export function createManageWorkspace(
  container,
  { title = '', tabs = [], activeTab = null, onTabChange = null, onClose = null } = {}
) {
  clearEl(container);

  let currentTabs = Array.isArray(tabs) ? [...tabs] : [];
  let currentTabKey = activeTab || currentTabs[0]?.key || null;
  let popoverOpen = false;
  let mobileSearchOpen = false;
  let hasSearchHandler = false;
  let searchCallback = null;
  let searchDebounceMs = 200;
  let searchTimer = 0;

  const sidebarTitleEl = h('h2', { className: 'kv-mws-title' }, title);
  const sidebarExtra = h('div', { className: 'kv-mws-side-extra', hidden: true });
  const sidebarExtraDesktopHost = h('div', { className: 'kv-mws-extra-slot' });
  const sidebarThumb = h('span', { className: 'kv-mws-nav-thumb', 'aria-hidden': 'true' });
  const sidebarNavList = h('div', { className: 'kv-mws-nav-list', role: 'tablist', 'aria-orientation': 'vertical' });
  const sidebarNavBox = h('div', { className: 'kv-mws-nav-box', 'data-lenis-prevent': '' }, sidebarNavList);
  const sidebar = h('aside', { className: 'kv-mws-sidebar' }, sidebarTitleEl, sidebarExtraDesktopHost, sidebarNavBox);

  // Mobile header (<= 900px)
  const mobileTitleEl = h('span', { className: 'kv-mws-mobile-title' }, title);
  const mobileSubEl = h('span', { className: 'kv-mws-mobile-sub' }, '');
  const menuBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-mws-icon-btn kv-mws-menu-btn',
      'aria-label': 'Mở danh mục',
      'aria-expanded': 'false',
      onClick: (e) => {
        e.stopPropagation();
        togglePopover();
      },
    },
    iconMenu()
  );

  const searchToggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-mws-icon-btn kv-mws-search-toggle',
      'aria-label': 'Tìm kiếm',
      'aria-expanded': 'false',
      hidden: true,
      onClick: () => {
        setMobileSearchOpen(!mobileSearchOpen);
      },
    },
    iconSearch()
  );

  const mobileCloseBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-close-btn kv-mws-close',
      'aria-label': 'Quay lại Quản lý',
      onClick: () => onClose?.(),
    },
    iconClose()
  );

  const mobileBar = h(
    'div',
    { className: 'kv-mws-mobile-bar' },
    menuBtn,
    h('div', { className: 'kv-mws-mobile-title-box' }, mobileTitleEl, mobileSubEl),
    h('div', { className: 'kv-mws-mobile-actions' }, searchToggleBtn, mobileCloseBtn)
  );

  // Mobile dropdown popover (bấm nút 3 gạch)
  const popoverExtraHost = h('div', { className: 'kv-mws-extra-slot' });
  const popoverThumb = h('span', { className: 'kv-mws-nav-thumb', 'aria-hidden': 'true' });
  const popoverNavList = h('div', { className: 'kv-mws-popover-list', role: 'menu' });
  const popover = h(
    'div',
    { className: 'kv-mws-popover', hidden: true, 'data-lenis-prevent': '' },
    popoverExtraHost,
    popoverNavList
  );

  // Right column topbar (tiêu đề tìm kiếm + thanh tìm kiếm / bộ lọc + nút X trên PC)
  const topTitleEl = h('span', { className: 'kv-mws-topbar-title' }, '');
  const topExtraHost = h('div', { className: 'kv-mws-top-extra', hidden: true });
  const topHeadRow = h('div', { className: 'kv-mws-topbar-head' }, topTitleEl, topExtraHost);

  const searchInput = h('input', {
    type: 'search',
    className: 'kv-mws-search-input',
    placeholder: 'Tìm kiếm...',
    autocomplete: 'off',
  });
  const searchWrap = h('div', { className: 'kv-mws-search-wrap', hidden: true }, iconSearch(), searchInput);
  const topbar = h('div', { className: 'kv-mws-topbar' }, topHeadRow, searchWrap);

  const desktopCloseBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-close-btn kv-mws-close kv-mws-desktop-close',
      'aria-label': 'Quay lại Quản lý',
      onClick: () => onClose?.(),
    },
    iconClose()
  );

  const topRow = h('div', { className: 'kv-mws-top-row' }, topbar, desktopCloseBtn);

  // Main stage
  const bodyHost = h('div', { className: 'kv-mws-body kv-app-stack' });
  const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' }, bodyHost);
  const stage = h('div', { className: 'kv-mws-stage' }, scrollWrap);
  const mainCol = h('div', { className: 'kv-mws-main' }, topRow, stage);

  const root = h('div', { className: 'kv-mws' }, mobileBar, popover, sidebar, mainCol);
  container.appendChild(root);

  const lenisCtrl = attachScopedLenis(scrollWrap, bodyHost);
  const navLenisCtrl = attachScopedLenis(sidebarNavBox, sidebarNavList);
  const onBodyRevealed = () => {
    requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
  };
  bodyHost.addEventListener('kv:content-revealed', onBodyRevealed);

  const mq = window.matchMedia('(max-width: 900px)');
  function syncExtraPlacement() {
    const isMobile = mq.matches;
    const target = isMobile ? popoverExtraHost : sidebarExtraDesktopHost;
    if (sidebarExtra.parentNode !== target) {
      target.appendChild(sidebarExtra);
    }
    if (!isMobile && popoverOpen) {
      closePopover(true);
    }
    requestAnimationFrame(() => syncNavThumbs(false));
  }
  syncExtraPlacement();
  const onMqChange = () => syncExtraPlacement();
  if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onMqChange);
  else if (typeof mq.addListener === 'function') mq.addListener(onMqChange);

  function syncMobileTabLabel() {
    const activeObj = currentTabs.find((t) => t.key === currentTabKey);
    mobileSubEl.textContent = activeObj?.label || '';
    mobileSubEl.hidden = !activeObj?.label;
  }

  const desktopBtns = new Map();
  const popoverBtns = new Map();

  function syncNavThumbs(animate = true) {
    moveNavThumb(sidebarNavList, sidebarThumb, desktopBtns.get(currentTabKey) || null, animate);
    moveNavThumb(popoverNavList, popoverThumb, popoverBtns.get(currentTabKey) || null, animate);
  }

  function updateActiveNavClasses(animate = true) {
    for (const [k, btn] of desktopBtns.entries()) {
      const isAct = k === currentTabKey;
      btn.classList.toggle('is-active', isAct);
      btn.setAttribute('aria-selected', String(isAct));
    }
    for (const [k, btn] of popoverBtns.entries()) {
      btn.classList.toggle('is-active', k === currentTabKey);
    }
    syncMobileTabLabel();
    requestAnimationFrame(() => syncNavThumbs(animate));
  }

  function renderNavItems() {
    clearEl(sidebarNavList);
    clearEl(popoverNavList);
    desktopBtns.clear();
    popoverBtns.clear();
    sidebarNavList.appendChild(sidebarThumb);
    popoverNavList.appendChild(popoverThumb);

    for (const t of currentTabs) {
      const isAct = t.key === currentTabKey;
      const makeBtn = (isPop) =>
        h(
          'button',
          {
            type: 'button',
            role: isPop ? 'menuitem' : 'tab',
            'aria-selected': !isPop ? String(isAct) : null,
            className: `kv-mws-nav-item${isAct ? ' is-active' : ''}`,
            onClick: () => {
              if (isPop) closePopover();
              if (t.key === currentTabKey) return;
              currentTabKey = t.key;
              updateActiveNavClasses(true);
              if (lenisCtrl?.instance?.scrollTo) lenisCtrl.instance.scrollTo(0, { immediate: true });
              else scrollWrap.scrollTop = 0;
              onTabChange?.(t.key);
              requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
            },
          },
          h('span', { className: 'kv-mws-nav-label' }, t.label),
          t.badge ? h('span', { className: 'kv-app-badge' }, String(t.badge)) : null
        );
      const dBtn = makeBtn(false);
      const pBtn = makeBtn(true);
      desktopBtns.set(t.key, dBtn);
      popoverBtns.set(t.key, pBtn);
      sidebarNavList.appendChild(dBtn);
      popoverNavList.appendChild(pBtn);
    }
    syncMobileTabLabel();
    menuBtn.hidden = currentTabs.length === 0 && sidebarExtra.hidden;
    requestAnimationFrame(() => syncNavThumbs(false));
  }

  function openPopover() {
    if (popoverOpen) return;
    popoverOpen = true;
    popover.hidden = false;
    menuBtn.setAttribute('aria-expanded', 'true');
    menuBtn.classList.add('is-active');
    requestAnimationFrame(() => {
      moveNavThumb(popoverNavList, popoverThumb, popoverBtns.get(currentTabKey) || null, false);
    });
    if (window.gsap && !prefersReducedMotion()) {
      window.gsap.killTweensOf(popover);
      window.gsap.fromTo(
        popover,
        { autoAlpha: 0, y: -6, scale: 0.96 },
        { autoAlpha: 1, y: 0, scale: 1, duration: 0.22, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }
      );
    }
  }

  function closePopover(immediate = false) {
    if (!popoverOpen) return;
    popoverOpen = false;
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.classList.remove('is-active');
    if (immediate || !window.gsap || prefersReducedMotion()) {
      popover.hidden = true;
      return;
    }
    window.gsap.killTweensOf(popover);
    window.gsap.to(popover, {
      autoAlpha: 0,
      y: -4,
      scale: 0.97,
      duration: 0.14,
      ease: 'power2.in',
      onComplete: () => {
        if (!popoverOpen) {
          popover.hidden = true;
          window.gsap.set(popover, { clearProps: 'transform,opacity,visibility' });
        }
      },
    });
  }

  function togglePopover() {
    if (popoverOpen) closePopover();
    else openPopover();
  }

  function setMobileSearchOpen(open) {
    mobileSearchOpen = Boolean(open && hasSearchHandler);
    root.classList.toggle('is-mobile-search-open', mobileSearchOpen);
    searchToggleBtn.classList.toggle('is-active', mobileSearchOpen);
    searchToggleBtn.setAttribute('aria-expanded', String(mobileSearchOpen));
    if (mobileSearchOpen) {
      if (window.gsap && !prefersReducedMotion() && mq.matches) {
        window.gsap.killTweensOf(topRow);
        window.gsap.fromTo(
          topRow,
          { autoAlpha: 0, y: -6 },
          { autoAlpha: 1, y: 0, duration: 0.18, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }
        );
      }
      requestAnimationFrame(() => searchInput.focus());
    }
  }

  const onDocPointerDown = (e) => {
    if (!popoverOpen) return;
    if (popover.contains(e.target) || menuBtn.contains(e.target)) return;
    closePopover();
  };

  const onDocKeyDown = (e) => {
    if (e.key === 'Escape' && popoverOpen) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closePopover();
    }
  };

  document.addEventListener('pointerdown', onDocPointerDown, true);
  document.addEventListener('keydown', onDocKeyDown, true);

  searchInput.addEventListener('input', () => {
    if (!searchCallback) return;
    clearTimeout(searchTimer);
    const val = searchInput.value;
    if (searchDebounceMs <= 0) {
      searchCallback(val);
      return;
    }
    searchTimer = setTimeout(() => {
      searchCallback?.(searchInput.value);
    }, searchDebounceMs);
  });

  const ro =
    typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => syncNavThumbs(false))
      : null;
  ro?.observe(sidebarNavList);

  renderNavItems();

  return {
    root,
    bodyHost,
    scrollWrap,
    sidebarExtra,
    setSidebarExtraVisible(vis) {
      sidebarExtra.hidden = !vis;
      menuBtn.hidden = currentTabs.length === 0 && sidebarExtra.hidden;
      requestAnimationFrame(() => syncNavThumbs(false));
    },
    setTitle(nextTitle) {
      const txt = String(nextTitle || '');
      sidebarTitleEl.textContent = txt;
      mobileTitleEl.textContent = txt;
    },
    setTabs(nextTabs, nextActiveKey = currentTabKey) {
      currentTabs = Array.isArray(nextTabs) ? [...nextTabs] : [];
      if (nextActiveKey && currentTabs.some((t) => t.key === nextActiveKey)) {
        currentTabKey = nextActiveKey;
      } else {
        currentTabKey = currentTabs[0]?.key || null;
      }
      renderNavItems();
      return currentTabKey;
    },
    setActiveTab(nextKey) {
      currentTabKey = nextKey;
      updateActiveNavClasses(true);
    },
    setTopBar({
      title: barTitle = '',
      searchPlaceholder = '',
      searchValue = '',
      onSearch = null,
      debounceMs = 200,
      extraEl = null,
    } = {}) {
      clearTimeout(searchTimer);
      hasSearchHandler = typeof onSearch === 'function';
      searchCallback = hasSearchHandler ? onSearch : null;
      searchDebounceMs = debounceMs;

      // Khi tab có thanh tìm kiếm: bỏ dòng tiêu đề thừa để thanh tìm kiếm nằm ngang 1 hàng với nút X
      topTitleEl.textContent = barTitle || '';
      topTitleEl.hidden = hasSearchHandler || !barTitle;

      clearEl(topExtraHost);
      if (extraEl) {
        topExtraHost.hidden = false;
        if (Array.isArray(extraEl)) extraEl.forEach((n) => n && topExtraHost.appendChild(n));
        else topExtraHost.appendChild(extraEl);
      } else {
        topExtraHost.hidden = true;
      }
      topHeadRow.hidden = topTitleEl.hidden && topExtraHost.hidden;

      searchInput.placeholder = searchPlaceholder || (barTitle ? `Tìm trong ${barTitle.toLowerCase()}...` : 'Tìm kiếm...');
      searchInput.value = searchValue || '';
      searchWrap.hidden = !hasSearchHandler;
      searchToggleBtn.hidden = !hasSearchHandler;
      topbar.classList.toggle('is-search-mode', hasSearchHandler);
      root.classList.toggle('has-top-extra', Boolean(extraEl));
      root.classList.toggle('has-search', hasSearchHandler);
      if (!hasSearchHandler && mobileSearchOpen) {
        setMobileSearchOpen(false);
      }
    },
    getSearchQuery() {
      return searchInput.value.trim();
    },
    scrollToTop() {
      if (lenisCtrl?.instance?.scrollTo) lenisCtrl.instance.scrollTo(0, { immediate: true });
      else scrollWrap.scrollTop = 0;
    },
    destroy() {
      clearTimeout(searchTimer);
      ro?.disconnect();
      bodyHost.removeEventListener('kv:content-revealed', onBodyRevealed);
      document.removeEventListener('pointerdown', onDocPointerDown, true);
      document.removeEventListener('keydown', onDocKeyDown, true);
      if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', onMqChange);
      else if (typeof mq.removeListener === 'function') mq.removeListener(onMqChange);
      lenisCtrl?.destroy?.();
      navLenisCtrl?.destroy?.();
    },
  };
}

function renderPlaceholderSection(container, section, me) {
  container.appendChild(
    h(
      'div',
      { className: 'kv-empty-stage kv-manage-empty-fill' },
      h('span', { className: 'kv-empty-icon', 'aria-hidden': 'true' }, section.icon()),
      h('p', { className: 'kv-empty-title' }, `${section.label} hiện chưa có dữ liệu`),
      h('p', { className: 'kv-empty-desc' }, 'Mục này hiện chưa mở nội dung cho tài khoản của bạn.')
    )
  );
}

export function openManageHub(initialSection = null) {
  let currentMe = getMe();
  if (!currentMe) return;
  let sections = getAvailableSections(currentMe);
  if (!sections.length) return;

  if (activeModal) {
    activeModal.close(true);
    activeModal = null;
  }

  let currentView = 'home';
  let activeCleanup = null;
  let activeLenis = null;
  let offMe = null;

  activeModal = openOverlay({
    id: 'kvManageOverlay',
    title: 'Quản lý',
    subtitle: '',
    size: 'narrow',
    onClose: () => {
      try {
        offMe?.();
      } catch {
        // Bỏ qua
      }
      offMe = null;
      try {
        activeLenis?.destroy?.();
      } catch {
        // Bỏ qua
      }
      activeLenis = null;
      try {
        activeCleanup?.();
      } catch (err) {
        console.error('[KV_MANAGE] cleanup error:', err);
      }
      activeCleanup = null;
      activeModal = null;
    },
    renderBody(body, modal) {
      function teardownView() {
        if (activeLenis) {
          activeLenis.destroy();
          activeLenis = null;
        }
        if (activeCleanup) {
          try {
            activeCleanup();
          } catch (err) {
            console.error('[KV_MANAGE] section cleanup error:', err);
          }
          activeCleanup = null;
        }
      }

      // Khi đang ở phân khu con: bấm X, Esc hoặc nền ngoài quay về màn chính Quản lý
      modal.setBeforeClose(() => {
        if (currentView !== 'home') {
          showMenuHome(true);
          return false;
        }
        return true;
      });

      function showMenuHome(animate = false) {
        teardownView();
        currentMe = getMe() || currentMe;
        sections = getAvailableSections(currentMe);
        if (!sections.length) {
          modal.close(true);
          return;
        }
        currentView = 'home';
        modal.panel.classList.remove('is-mws-mode');
        modal.setSize('narrow');
        modal.setTitle('Quản lý', '');
        modal.setCloseLabel('Đóng bảng quản lý');
        clearEl(body);

        const badges = buildManageRoleBadges(currentMe);
        const roleBar = badges.length
          ? h(
              'div',
              { className: 'kv-pill-row kv-manage-roles' },
              badges.map((b) =>
                h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)
              )
            )
          : null;

        const list = h('div', { className: 'kv-setting-list' });

        for (const sec of sections) {
          const badgeEl = sec.hasBadge
            ? h(
                'span',
                {
                  id: 'kvManageReviewBadge',
                  className: 'kv-app-badge',
                  hidden: pendingReviewCount === 0,
                },
                pendingReviewCount > 99 ? '99+' : String(pendingReviewCount)
              )
            : null;

          const openBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-row-btn',
              onClick: (e) => {
                e.stopPropagation();
                openSection(sec.key);
              },
            },
            'Mở'
          );

          const row = h(
            'div',
            {
              className: `kv-setting-row kv-manage-row${sec.primary ? ' is-primary-row' : ''}`,
              role: 'button',
              tabindex: '0',
              onClick: () => openSection(sec.key),
              onKeydown: (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openSection(sec.key);
                }
              },
            },
            h(
              'div',
              { className: 'kv-setting-left' },
              h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, sec.icon()),
              h(
                'div',
                { className: 'kv-setting-meta' },
                h('h3', { className: 'kv-setting-name' }, sec.label),
                h('p', { className: 'kv-setting-desc' }, sec.desc)
              )
            ),
            h('div', { className: 'kv-setting-right' }, badgeEl, openBtn)
          );

          list.appendChild(row);
        }

        const homeSurface = h('div', { className: 'kv-manage-home-surface' }, roleBar, list);
        const homeScroll = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' }, homeSurface);
        body.appendChild(homeScroll);
        activeLenis = attachScopedLenis(homeScroll, homeSurface);
        if (animate) animateBodySwap(homeSurface, 'back');
      }

      function openSection(key) {
        const sec = sections.find((s) => s.key === key);
        if (!sec) return showMenuHome(false);
        teardownView();
        currentView = sec.key;
        modal.setSize('detail');
        modal.panel.classList.add('is-mws-mode');
        modal.setTitle(sec.label, sec.desc);
        modal.setCloseLabel('Quay lại Quản lý');
        clearEl(body);

        const renderer = sectionRenderers.get(sec.key);
        if (renderer) {
          const maybeCleanup = renderer(body, { me: currentMe, modal, goBack: () => showMenuHome(true), openSection });
          if (typeof maybeCleanup === 'function') {
            activeCleanup = maybeCleanup;
          }
          // Phòng hờ trường hợp renderer trả sớm state lỗi mà chưa dựng khung .kv-mws
          if (!body.querySelector('.kv-mws')) {
            modal.panel.classList.remove('is-mws-mode');
          }
          animateBodySwap(body.firstElementChild || body, 'in');
        } else {
          modal.panel.classList.remove('is-mws-mode');
          const stage = h('div', { className: 'kv-manage-stage' });
          const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
          const contentHost = h('div', { className: 'kv-manage-detail-host' });
          scrollWrap.appendChild(contentHost);
          stage.appendChild(scrollWrap);
          body.appendChild(stage);
          renderPlaceholderSection(contentHost, sec, currentMe);
          activeLenis = attachScopedLenis(scrollWrap, contentHost);
          animateBodySwap(stage, 'in');
        }
      }

      offMe = onMeChange((nextMe) => {
        if (!nextMe) return;
        currentMe = nextMe;
        sections = getAvailableSections(currentMe);
        if (currentView === 'home') {
          showMenuHome(false);
        }
      });

      if (initialSection && sections.some((s) => s.key === initialSection)) {
        openSection(initialSection);
      } else {
        showMenuHome(false);
      }
    },
  });
}

function ensureMenuButtons() {
  const list = document.querySelector('#menu .kv-menu-list');
  const settingsBtn = document.querySelector('#openSettings');
  if (!list || !settingsBtn) return null;

  document.querySelector('#kvOpenMyClasses')?.remove();

  let manageBtn = document.querySelector('#kvOpenManage');
  if (!manageBtn) {
    const badge = h('span', {
      id: 'kvMenuManageBadge',
      className: 'kv-app-badge',
      hidden: true,
    });
    manageBtn = h(
      'button',
      {
        id: 'kvOpenManage',
        className: 'kv-menu-item',
        type: 'button',
        role: 'menuitem',
        hidden: true,
        onClick: () => openManageHub(),
      },
      h('span', { className: 'kv-menu-icon', 'aria-hidden': 'true' }, iconShield()),
      h(
        'span',
        { className: 'kv-menu-text' },
        h('span', { className: 'kv-menu-title' }, 'Quản lý'),
        h('span', { className: 'kv-menu-sub', id: 'kvMenuManageSub' }, 'Duyệt bài & lớp học')
      ),
      badge
    );
    list.insertBefore(manageBtn, settingsBtn);
  }

  return { manageBtn };
}

function syncMenuEntries(me) {
  const refs = ensureMenuButtons();
  if (!refs) return;
  const { manageBtn } = refs;

  if (!me) {
    manageBtn.hidden = true;
    closeAllOverlays();
    return;
  }

  const sections = getAvailableSections(me);
  const showManage = sections.length > 0;
  manageBtn.hidden = !showManage;

  const badge = document.querySelector('#kvMenuManageBadge');
  if (badge) {
    badge.textContent = pendingReviewCount > 99 ? '99+' : String(pendingReviewCount);
    badge.hidden = !showManage || pendingReviewCount === 0;
  }

  const manageSub = document.querySelector('#kvMenuManageSub');
  if (manageSub && showManage) {
    manageSub.textContent = sections
      .slice(0, 2)
      .map((s) => s.label)
      .join(' · ');
  }
}

export function initManageShell() {
  ensureMenuButtons();
  onMeChange((me) => {
    syncMenuEntries(me);
    if (me?.canReview && window.KV_SB) {
      window.KV_SB.rpc('my_review_queue')
        .then(({ data, error }) => {
          if (!error && Array.isArray(data)) {
            setReviewBadgeCount(data.length);
          }
        })
        .catch(() => {});
    } else {
      setReviewBadgeCount(0);
    }
  });
  window.KV_MANAGE = {
    open: openManageHub,
    registerTab: registerManageTab,
    setReviewBadgeCount,
  };
}
