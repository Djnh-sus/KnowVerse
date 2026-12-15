// src/ui/manage-shell.js — Mục "Quản lý" + Khung 2 cột PC (>900px) / Menu 3 gạch & Kính lúp Mobile (<=900px) dùng chung cho 4 phân khu.
import { getMe, onMeChange } from '../app/session.js';
import {
  h,
  clearEl,
  iconClass,
  iconInbox,
  iconSchool,
  iconSliders,
  iconClose,
  iconMenu,
  iconSearch,
} from './dom.js';
import { closeAllOverlays, attachScopedLenis, prefersReducedMotion } from './modal.js';
import { openShellPage, iconShellBackChevron } from './shell/full-page.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../app/nav-stack.js';

const sectionRenderers = new Map();
const MANAGE_MENU_NAV_ID = 'kv-manage-mobile-menu';
let pendingReviewCount = 0;

export function registerManageTab(key, renderer) {
  if (typeof renderer === 'function') {
    sectionRenderers.set(key, renderer);
  }
}

export function setReviewBadgeCount(count) {
  pendingReviewCount = Math.max(0, Number(count) || 0);
  window.KV_SHELL?.setManageBadge?.(pendingReviewCount);
  const rowBadge = document.querySelector('#kvManageReviewBadge');
  if (rowBadge) {
    rowBadge.textContent = pendingReviewCount > 99 ? '99+' : String(pendingReviewCount);
    rowBadge.hidden = pendingReviewCount === 0;
  }
}

/**
 * Trả về số lượng phân khu quản lý người dùng hiện có quyền truy cập.
 * @param {object|null} me
 * @returns {number}
 */
export function getManageSectionCount(me) {
  return getAvailableSections(me).length;
}

function getAvailableSections(me) {
  if (!me) return [];
  const items = [];
  if (me.canReview) {
    items.push({
      key: 'review',
      label: 'Duyệt bài',
      desc: 'Kiểm duyệt bài đóng góp thuộc phạm vi phụ trách',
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
        ? `Lớp phụ trách: ${classNames.slice(0, 4).join(', ')}${classNames.length > 4 ? ` (+${classNames.length - 4})` : ''}`
        : 'Bài tập, môn học, học sinh và thống kê lớp',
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
          ? `${me.schoolName} · Thành viên, lớp, môn và thống kê`
          : 'Thành viên, giáo viên, lớp, môn và thống kê'
        : me.schoolName
          ? `${me.schoolName} · Duyệt bài, bài đăng và thống kê môn`
          : 'Duyệt bài, bài đăng, thống kê môn và báo lỗi',
      icon: iconSchool,
    });
  }

  if (me.canAdmin) {
    items.push({
      key: 'admin',
      label: 'Quản trị hệ thống',
      desc: 'Người dùng, trường học, môn học, bài đăng và báo lỗi',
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
  { title = '', mobileTitle = '', tabs = [], activeTab = null, onTabChange = null, onClose = null } = {}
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
  const resolvedMobileTitle = mobileTitle || title;
  const mobileTitleEl = h('span', { className: 'kv-mws-mobile-title', title: resolvedMobileTitle }, resolvedMobileTitle);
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

  const inShellManage = Boolean(container?.classList?.contains('kv-shell-manage-wrap'));
  const showBackPill = inShellManage && container?.dataset?.canGoBack === '1';
  const hideCloseBtn = inShellManage && !showBackPill;

  const mobileCloseBtn = showBackPill
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-mws-back-pill is-mobile',
          'aria-label': 'Quay về',
          title: 'Quay về',
          onClick: () => onClose?.(),
        },
        h('span', { className: 'kv-shell-back-icon kv-back-icon-chevron', 'aria-hidden': 'true' }, iconShellBackChevron()),
        h('span', { className: 'kv-shell-back-label' }, 'Quay về'),
        h('span', { className: 'kv-shell-back-close', 'aria-hidden': 'true' }, iconClose())
      )
    : h(
        'button',
        {
          type: 'button',
          className: 'kv-close-btn kv-mws-close',
          'aria-label': 'Quay về Quản lý',
          hidden: hideCloseBtn,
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

  const desktopCloseBtn = showBackPill
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-mws-back-pill kv-mws-desktop-close',
          'aria-label': 'Quay về',
          title: 'Quay về',
          onClick: () => onClose?.(),
        },
        h('span', { className: 'kv-shell-back-icon kv-back-icon-chevron', 'aria-hidden': 'true' }, iconShellBackChevron()),
        h('span', { className: 'kv-shell-back-label' }, 'Quay về'),
        h('span', { className: 'kv-shell-back-close', 'aria-hidden': 'true' }, iconClose())
      )
    : h(
        'button',
        {
          type: 'button',
          className: 'kv-close-btn kv-mws-close kv-mws-desktop-close',
          'aria-label': 'Quay về Quản lý',
          hidden: hideCloseBtn,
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
    pushNavLayer({
      id: MANAGE_MENU_NAV_ID,
      priority: NAV_PRIORITIES.POPOVER,
      trackHistory: false,
      isOpen: () => popoverOpen && root.isConnected,
      onBack: () => closePopover(),
    });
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
    removeNavLayer(MANAGE_MENU_NAV_ID);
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

  document.addEventListener('pointerdown', onDocPointerDown, true);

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
      topTitleEl.title = barTitle || '';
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
      removeNavLayer(MANAGE_MENU_NAV_ID);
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

/**
 * Dựng một phân khu Quản lý cụ thể vào khung toàn màn hình, giữ nguyên 100% bố cục .kv-mws cũ bên trong.
 * @param {HTMLElement} hostEl
 * @param {object} sec
 * @param {object} ctx
 * @param {{ canGoBack: boolean, openSection: (key: string) => void }} opts
 */
function mountManageSection(hostEl, sec, ctx, { canGoBack, openSection }) {
  clearEl(hostEl);
  const currentMe = getMe();
  if (!currentMe || !sec) return;

  const wrap = h('div', {
    className: `kv-shell-manage-wrap${canGoBack ? ' is-subview' : ''}`,
    dataset: { canGoBack: canGoBack ? '1' : '0' },
  });
  hostEl.appendChild(wrap);

  const renderer = sectionRenderers.get(sec.key);
  if (renderer) {
    const maybeCleanup = renderer(wrap, {
      me: currentMe,
      modal: ctx.modal,
      goBack: canGoBack ? () => ctx.popSubView() : () => ctx.closePage(),
      openSection,
    });
    if (typeof maybeCleanup === 'function') {
      ctx.onCleanup(maybeCleanup);
    }
    return;
  }

  const card = h('div', { className: 'kv-shell-card' });
  wrap.appendChild(card);
  renderPlaceholderSection(card, sec, currentMe);
}

/**
 * Dựng màn chọn cấp quản lý khi người dùng có từ 2 phân khu quản lý trở lên.
 * @param {HTMLElement} hostEl
 * @param {object} me
 * @param {Array<object>} sections
 * @param {(key: string) => void} openSection
 */
function renderManageSelectorView(hostEl, me, sections, openSection) {
  clearEl(hostEl);

  const badges = buildManageRoleBadges(me);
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

  hostEl.append(h('section', { className: 'kv-shell-card kv-app-stack' }, roleBar, list));
}

/**
 * Mở khu vực Quản lý dạng toàn màn hình:
 * - Nếu chỉ có 1 cấp quản lý duy nhất (hoặc truyền sẵn initialSection): vào thẳng khu quản lý đó.
 * - Nếu có từ 2 cấp trở lên: hiện danh sách cấp quản lý, bấm chọn mở trang con kèm nút Quay về.
 * @param {string|null} [initialSection]
 */
export function openManageHub(initialSection = null) {
  const me = getMe();
  if (!me) return;
  const sections = getAvailableSections(me);
  if (!sections.length) return;

  const directSection =
    (initialSection && sections.find((s) => s.key === initialSection)) ||
    (sections.length === 1 ? sections[0] : null);

  openShellPage({
    id: 'manage',
    dockKey: 'manage',
    title: directSection ? directSection.label : 'Quản lý',
    showTitle: !directSection,
    loadLabel: 'Đang tải khu vực quản lý...',
    render(pageCtx) {
      const openSection = (key) => {
        const latestSections = getAvailableSections(getMe() || me);
        const target = latestSections.find((s) => s.key === key);
        if (!target) return;

        if (latestSections.length === 1) {
          mountManageSection(pageCtx.host, target, pageCtx, { canGoBack: false, openSection });
          return;
        }

        pageCtx.pushSubView({
          title: target.label,
          hideHeader: true,
          backLabel: 'Quay về',
          loadLabel: `Đang tải ${target.label.toLowerCase()}...`,
          render(subCtx) {
            mountManageSection(subCtx.host, target, subCtx, { canGoBack: true, openSection });
          },
        });
      };

      if (directSection) {
        mountManageSection(pageCtx.host, directSection, pageCtx, { canGoBack: false, openSection });
        const offMeDirect = onMeChange((nextMe) => {
          if (!nextMe || !pageCtx.host.isConnected) return;
          const nextSections = getAvailableSections(nextMe);
          if (!nextSections.some((s) => s.key === directSection.key)) {
            if (!nextSections.length) pageCtx.closePage();
            else openManageHub(null);
          }
        });
        pageCtx.onCleanup(offMeDirect);
        return;
      }

      renderManageSelectorView(pageCtx.host, me, sections, openSection);
      const offMe = onMeChange((nextMe) => {
        if (!nextMe || !pageCtx.host.isConnected) return;
        const nextSections = getAvailableSections(nextMe);
        if (!nextSections.length) {
          pageCtx.closePage();
          return;
        }
        renderManageSelectorView(pageCtx.host, nextMe, nextSections, openSection);
      });
      pageCtx.onCleanup(offMe);
    },
  });
}

/**
 * Khởi tạo tính năng Quản lý, nạp badge chờ duyệt và đăng ký API toàn cục window.KV_MANAGE.
 */
export function initManageShell() {
  onMeChange((me) => {
    if (!me) {
      closeAllOverlays();
      setReviewBadgeCount(0);
      return;
    }
    window.KV_SHELL?.syncDock?.(me);
    if (typeof me?.pendingReviewCount === 'number') {
      setReviewBadgeCount(me.pendingReviewCount);
    } else if (me?.canReview && window.KV_SB && !me._fromCache) {
      window.KV_SB.rpc('my_review_queue')
        .then(({ data, error }) => {
          if (!error && Array.isArray(data)) {
            setReviewBadgeCount(data.length);
          }
        })
        .catch(() => {});
    } else if (!me?.canReview) {
      setReviewBadgeCount(0);
    }
  });
  window.KV_MANAGE = {
    open: openManageHub,
    registerTab: registerManageTab,
    setReviewBadgeCount,
    getSectionCount: getManageSectionCount,
  };
}
