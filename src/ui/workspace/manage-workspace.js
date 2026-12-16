// src/ui/workspace/manage-workspace.js — Khung không gian làm việc 2 cột PC (>900px) / Menu 3 gạch & Kính lúp Mobile (<=900px).
import { h, clearEl, iconClose, iconMenu, iconSearch } from '../dom.js';
import { attachScopedLenis } from '../modal.js';
import { prefersReducedMotion, getGsap, EASE_OUT } from '../motion.js';
import { iconShellBackChevron } from '../shell/full-page.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';

const MANAGE_MENU_NAV_ID = 'kv-manage-mobile-menu';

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

  const gsap = getGsap();
  const shouldAnimate = animate && !prefersReducedMotion() && Boolean(gsap);
  if (shouldAnimate) {
    gsap.to(thumbEl, {
      y: top,
      opacity: 1,
      duration: 0.3,
      ease: EASE_OUT,
      overwrite: 'auto',
      force3D: true,
    });
  } else {
    if (gsap) gsap.killTweensOf(thumbEl);
    thumbEl.style.transform = `translate3d(0, ${top}px, 0)`;
    thumbEl.style.opacity = '1';
  }
}

function buildCloseOrBackButton({ showBackPill, hideCloseBtn, extraClass = '', onClose }) {
  if (showBackPill) {
    return h(
      'button',
      {
        type: 'button',
        className: `kv-mws-back-pill${extraClass ? ` ${extraClass}` : ''}`,
        'aria-label': 'Quay về',
        title: 'Quay về',
        onClick: () => onClose?.(),
      },
      h('span', { className: 'kv-shell-back-icon kv-back-icon-chevron', 'aria-hidden': 'true' }, iconShellBackChevron()),
      h('span', { className: 'kv-shell-back-label' }, 'Quay về'),
      h('span', { className: 'kv-shell-back-close', 'aria-hidden': 'true' }, iconClose())
    );
  }
  return h(
    'button',
    {
      type: 'button',
      className: `kv-close-btn kv-mws-close${extraClass ? ` ${extraClass}` : ''}`,
      'aria-label': 'Quay về Quản lý',
      hidden: hideCloseBtn,
      onClick: () => onClose?.(),
    },
    iconClose()
  );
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

  const mobileCloseBtn = buildCloseOrBackButton({
    showBackPill,
    hideCloseBtn,
    extraClass: showBackPill ? 'is-mobile' : '',
    onClose,
  });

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

  const desktopCloseBtn = buildCloseOrBackButton({
    showBackPill,
    hideCloseBtn,
    extraClass: 'kv-mws-desktop-close',
    onClose,
  });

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
    moveNavThumb(popoverNavList, popoverThumb, popoverBtns.get(currentTabKey) || null, false);
    const gsap = getGsap();
    if (gsap && !prefersReducedMotion()) {
      gsap.killTweensOf(popover);
      gsap.fromTo(
        popover,
        { autoAlpha: 0, y: -6, scale: 0.96 },
        { autoAlpha: 1, y: 0, scale: 1, duration: 0.22, ease: EASE_OUT, clearProps: 'transform,opacity,visibility' }
      );
    }
  }

  function closePopover(immediate = false) {
    if (!popoverOpen) return;
    popoverOpen = false;
    removeNavLayer(MANAGE_MENU_NAV_ID);
    menuBtn.setAttribute('aria-expanded', 'false');
    menuBtn.classList.remove('is-active');
    const gsap = getGsap();
    if (immediate || !gsap || prefersReducedMotion()) {
      popover.hidden = true;
      return;
    }
    gsap.killTweensOf(popover);
    gsap.to(popover, {
      autoAlpha: 0,
      y: -4,
      scale: 0.97,
      duration: 0.14,
      ease: 'power2.in',
      onComplete: () => {
        if (!popoverOpen) {
          popover.hidden = true;
          gsap.set(popover, { clearProps: 'transform,opacity,visibility' });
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
      const gsap = getGsap();
      if (gsap && !prefersReducedMotion() && mq.matches) {
        gsap.killTweensOf(topRow);
        gsap.fromTo(
          topRow,
          { autoAlpha: 0, y: -6 },
          { autoAlpha: 1, y: 0, duration: 0.18, ease: EASE_OUT, clearProps: 'transform,opacity,visibility' }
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
    setSearchValue(text, { trigger = false } = {}) {
      clearTimeout(searchTimer);
      searchInput.value = String(text ?? '');
      if (trigger && searchCallback) {
        searchCallback(searchInput.value);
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
