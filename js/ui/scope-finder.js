/**
 * js/ui/scope-finder.js
 * Module dùng chung cho bảng Popover Phạm vi + Tìm nhanh môn học ở cả 3D và Giao diện Nhẹ (2D).
 * - Quản lý trạng thái phạm vi (Chung / Trường / Lớp), lưu localStorage & phát sự kiện knowverse:scopechange.
 * - Dựng chung accordion Phạm vi, thẻ Trường/Lớp, ô tìm kiếm không dấu & khung danh sách môn có viền.
 * - Hỗ trợ chèn slot tùy chọn: middleSlotEl (chọn Khối của Lite) và footerSlotEl (nút Về giữa của 3D).
 */
(function (global) {
  'use strict';

  const SCOPE_STORAGE_KEY = 'knowverse_search_scope';
  const SEARCH_SCOPES = [
    { key: 'chung', label: 'Chung' },
    { key: 'truong', label: 'Trường' },
    { key: 'lop', label: 'Lớp' },
  ];

  // Trên HTTP/HTTPS dùng phạm vi thật từ Supabase; trên file:/// giữ dữ liệu mẫu để xem trước
  const IS_FILE_PROTOCOL = global.location && global.location.protocol === 'file:';
  const DEFAULT_SCOPE_CONTEXT = IS_FILE_PROTOCOL
    ? {
        school: { id: 'demo-school', name: 'Trường THPT' },
        classInfo: { id: 'demo-12a2', name: '12A2' },
      }
    : {
        school: null,
        classInfo: null,
      };

  const SVG_CHEVRON_DOWN =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
  const SVG_SEARCH =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/></svg>';
  const SVG_CLEAR =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>';
  const SVG_SCHOOL =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V9l7-5 7 5v12"/><path d="M9 21v-6h6v6"/><path d="M10 10h4"/></svg>';
  const SVG_CLASS =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10L12 5 2 10l10 5 10-5z"/><path d="M6 12v5c0 1.6 2.7 3 6 3s6-1.4 6-3v-5"/></svg>';

  function findScopeDef(key) {
    return SEARCH_SCOPES.find((s) => s.key === key) || null;
  }

  function normalizeScopeEntity(value) {
    if (!value) return null;
    if (typeof value === 'string') {
      const clean = value.trim();
      return clean ? { id: clean.toLowerCase(), name: clean } : null;
    }
    if (typeof value === 'object') {
      const name = String(value.name || value.label || '').trim();
      if (!name) return null;
      return { id: value.id != null ? String(value.id) : name.toLowerCase(), name };
    }
    return null;
  }

  function formatClassLabel(name) {
    const clean = String(name || '').trim();
    if (!clean) return 'Lớp';
    return /^lớp\b/i.test(clean) ? clean : `Lớp ${clean}`;
  }

  function getAvailableScopesFor(ctx) {
    return SEARCH_SCOPES.filter((item) => {
      if (item.key === 'truong') return Boolean(ctx && ctx.school);
      if (item.key === 'lop') return Boolean(ctx && ctx.classInfo);
      return true;
    });
  }

  function resolveValidScope(key, ctx) {
    const avail = getAvailableScopesFor(ctx);
    return avail.some((s) => s.key === key) ? key : SEARCH_SCOPES[0].key;
  }

  function readStoredScope(fallbackKey) {
    try {
      const saved = global.localStorage && global.localStorage.getItem(SCOPE_STORAGE_KEY);
      if (saved && findScopeDef(saved)) return saved;
    } catch (_) {
      /* Dự phòng khi trình duyệt chặn localStorage */
    }
    return findScopeDef(fallbackKey) ? fallbackKey : SEARCH_SCOPES[0].key;
  }

  function writeStoredScope(key) {
    try {
      if (global.localStorage) global.localStorage.setItem(SCOPE_STORAGE_KEY, key);
    } catch (_) {
      /* Bỏ qua khi không ghi được storage */
    }
  }

  function animateOptionButtons(buttons, willOpen, immediate, isReduced) {
    if (!global.gsap) return;
    if (!immediate && !isReduced) {
      global.gsap.killTweensOf(buttons);
      if (willOpen && buttons.length) {
        global.gsap.fromTo(
          buttons,
          { opacity: 0, y: -6, scale: 0.96 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.26,
            stagger: 0.032,
            ease: 'appleSpring',
            overwrite: 'auto',
            clearProps: 'transform,opacity',
          }
        );
        return;
      }
    } else {
      global.gsap.killTweensOf(buttons);
    }
    buttons.forEach((btn) => {
      btn.style.opacity = '';
      btn.style.transform = '';
    });
  }

  function buildScopeAccordionDom() {
    const scopeBox = document.createElement('div');
    scopeBox.className = 'kv-finder-scope';

    const scopeHead = document.createElement('button');
    scopeHead.type = 'button';
    scopeHead.className = 'kv-finder-scope-head';
    scopeHead.setAttribute('aria-expanded', 'false');
    scopeHead.setAttribute('aria-label', 'Chọn phạm vi xem và tìm kiếm');
    scopeHead.innerHTML = `
      <span class="kv-finder-scope-text">
        <span class="kv-finder-scope-prefix">Phạm vi:</span>
        <span class="kv-finder-scope-value"></span>
      </span>
      <span class="kv-finder-scope-chev" aria-hidden="true">${SVG_CHEVRON_DOWN}</span>
    `;

    const scopeValueEl = scopeHead.querySelector('.kv-finder-scope-value');

    const scopeWrap = document.createElement('div');
    scopeWrap.className = 'kv-finder-scope-wrap';
    scopeWrap.setAttribute('aria-hidden', 'true');

    const scopeInner = document.createElement('div');
    scopeInner.className = 'kv-finder-scope-inner';

    const scopeList = document.createElement('div');
    scopeList.className = 'kv-finder-scope-list';
    scopeList.setAttribute('role', 'radiogroup');
    scopeList.setAttribute('aria-label', 'Danh sách phạm vi');

    scopeInner.appendChild(scopeList);
    scopeWrap.appendChild(scopeInner);
    scopeBox.append(scopeHead, scopeWrap);

    return { scopeBox, scopeHead, scopeValueEl, scopeWrap, scopeList };
  }

  function buildContextCardsDom() {
    const schoolCard = document.createElement('div');
    schoolCard.className = 'kv-finder-school-card';
    schoolCard.hidden = true;
    schoolCard.innerHTML = `
      <span class="kv-finder-ctx-left">
        <span class="kv-finder-ctx-icon" aria-hidden="true">${SVG_SCHOOL}</span>
        <span class="kv-finder-school-meta">
          <span class="kv-finder-school-name"></span>
          <span class="kv-finder-school-sub">Phạm vi trường học</span>
        </span>
      </span>
      <span class="kv-finder-ctx-badge">Đang xem</span>
    `;

    const classCard = document.createElement('div');
    classCard.className = 'kv-finder-class-card';
    classCard.hidden = true;
    classCard.innerHTML = `
      <div class="kv-finder-class-top">
        <span class="kv-finder-ctx-left">
          <span class="kv-finder-ctx-icon" aria-hidden="true">${SVG_CLASS}</span>
          <span class="kv-finder-class-name"></span>
        </span>
        <span class="kv-finder-ctx-badge">Đang xem</span>
      </div>
      <div class="kv-finder-class-sub">
        <span class="kv-finder-ctx-dot" aria-hidden="true"></span>
        <span class="kv-finder-class-sub-text"></span>
      </div>
    `;

    return {
      schoolCard,
      schoolNameEl: schoolCard.querySelector('.kv-finder-school-name'),
      classCard,
      classNameEl: classCard.querySelector('.kv-finder-class-name'),
      classSubEl: classCard.querySelector('.kv-finder-class-sub-text'),
    };
  }

  function buildSubjectSearchDom() {
    const searchWrap = document.createElement('div');
    searchWrap.className = 'kv-finder-search-wrap';
    searchWrap.innerHTML = `<span class="kv-finder-search-icon" aria-hidden="true">${SVG_SEARCH}</span>`;

    const inputEl = document.createElement('input');
    inputEl.type = 'search';
    inputEl.className = 'kv-finder-input';
    inputEl.placeholder = 'Tìm môn học...';
    inputEl.autocomplete = 'off';
    inputEl.spellcheck = false;
    inputEl.setAttribute('aria-label', 'Nhập tên môn học');

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'kv-finder-clear';
    clearBtn.hidden = true;
    clearBtn.setAttribute('aria-label', 'Xóa từ khóa tìm kiếm');
    clearBtn.innerHTML = SVG_CLEAR;

    searchWrap.append(inputEl, clearBtn);

    const listEl = document.createElement('div');
    listEl.className = 'kv-finder-list';
    listEl.setAttribute('role', 'listbox');
    listEl.setAttribute('aria-label', 'Danh sách môn học');
    listEl.setAttribute('data-lenis-prevent', '');

    return { searchWrap, inputEl, clearBtn, listEl };
  }

  function createSubjectRowButton(name, info, { isActive, isCurrent, onHover, onClick }) {
    const accent = info?.accent || '#7dd3fc';
    const accentDark = info?.accentDark || info?.colors?.dark || accent;
    const glow = info?.glow || 'rgba(125, 211, 252, 0.34)';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `kv-finder-item${isActive ? ' is-active' : ''}${isCurrent ? ' is-current' : ''}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(isActive));
    btn.style.setProperty('--item-accent', accent);
    btn.style.setProperty('--item-accent-dark', accentDark);
    btn.style.setProperty('--item-glow', glow);

    const left = document.createElement('span');
    left.className = 'kv-finder-item-left';

    const dot = document.createElement('span');
    dot.className = 'kv-finder-dot';
    dot.setAttribute('aria-hidden', 'true');

    const text = document.createElement('span');
    text.className = 'kv-finder-name';
    text.textContent = info?.fullName || name;

    left.append(dot, text);

    const go = document.createElement('span');
    go.className = 'kv-finder-go';
    go.setAttribute('aria-hidden', 'true');
    go.textContent = isCurrent ? 'Đang mở' : 'Mở →';

    btn.append(left, go);
    btn.addEventListener('pointerenter', onHover);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function createScopeFinderPopover(popoverEl, options = {}) {
    const {
      subjects = global.StudyData?.SUBJECTS || {},
      normalizeSearchText = global.StudyData?.normalizeSearchText || ((s) => String(s || '').toLowerCase().trim()),
      initialScope = SEARCH_SCOPES[0].key,
      initialScopeContext = DEFAULT_SCOPE_CONTEXT,
      middleSlotEl = null,
      footerSlotEl = null,
      getCurrentSubject = null,
      isReducedMotion = () => Boolean(global.UIMotion?.isReduced),
      onBeforeScopeToggle = null,
      onSyncUI = null,
      onSelectSubject = null,
      onScopeChange = null,
      onCountChange = null,
    } = options;

    popoverEl.classList.add('kv-finder-popover');
    popoverEl.setAttribute('role', 'dialog');
    popoverEl.setAttribute('aria-label', 'Chọn phạm vi và tìm môn học');
    popoverEl.replaceChildren();

    const scopeContext = {
      school: normalizeScopeEntity(initialScopeContext?.school),
      classInfo: normalizeScopeEntity(initialScopeContext?.classInfo ?? initialScopeContext?.className),
    };

    let isOpen = false;
    let isScopeOpen = false;
    let currentScope = resolveValidScope(readStoredScope(initialScope), scopeContext);
    let activeIndex = -1;
    let filteredNames = [];
    let scopeButtons = [];

    const scopeListeners = new Set();
    if (typeof onScopeChange === 'function') scopeListeners.add(onScopeChange);

    const { scopeBox, scopeHead, scopeValueEl, scopeWrap, scopeList } = buildScopeAccordionDom();
    const { schoolCard, schoolNameEl, classCard, classNameEl, classSubEl } = buildContextCardsDom();
    const { searchWrap, inputEl, clearBtn, listEl } = buildSubjectSearchDom();

    popoverEl.append(scopeBox, schoolCard, classCard);
    if (middleSlotEl) popoverEl.appendChild(middleSlotEl);
    popoverEl.append(searchWrap, listEl);
    if (footerSlotEl) popoverEl.appendChild(footerSlotEl);

    function getScopeContext() {
      return {
        school: scopeContext.school ? { ...scopeContext.school } : null,
        classInfo: scopeContext.classInfo ? { ...scopeContext.classInfo } : null,
      };
    }

    function getAvailableScopes() {
      return getAvailableScopesFor(scopeContext).map((s) => ({ ...s }));
    }

    function getScopeInfo() {
      const validKey = resolveValidScope(currentScope, scopeContext);
      const def = findScopeDef(validKey) || SEARCH_SCOPES[0];
      return {
        key: def.key,
        label: def.label,
        school: def.key === 'truong' && scopeContext.school ? { ...scopeContext.school } : null,
        classInfo: def.key === 'lop' && scopeContext.classInfo ? { ...scopeContext.classInfo } : null,
      };
    }

    function setScopeOpen(nextOpen, immediate = false) {
      const canExpand = getAvailableScopesFor(scopeContext).length > 1;
      const willOpen = canExpand && Boolean(nextOpen);
      if (isScopeOpen === willOpen && !immediate) return;
      if (willOpen && typeof onBeforeScopeToggle === 'function') {
        onBeforeScopeToggle(true);
      }
      isScopeOpen = willOpen;
      scopeBox.classList.toggle('is-open', isScopeOpen);
      scopeHead.setAttribute('aria-expanded', String(isScopeOpen));
      scopeWrap.setAttribute('aria-hidden', String(!isScopeOpen));
      animateOptionButtons(scopeButtons, isScopeOpen, immediate, isReducedMotion());
    }

    function syncScopeUI(animateCard = false) {
      const info = getScopeInfo();
      const avail = getAvailableScopesFor(scopeContext);
      const isSchoolMode = info.key === 'truong' && Boolean(scopeContext.school);
      const isClassMode = info.key === 'lop' && Boolean(scopeContext.classInfo);
      const schoolLabel = scopeContext.school ? scopeContext.school.name : '';
      const classLabel = isClassMode ? formatClassLabel(scopeContext.classInfo.name) : '';

      if (scopeValueEl) scopeValueEl.textContent = info.label;

      const canExpand = avail.length > 1;
      scopeBox.classList.toggle('is-single', !canExpand);
      scopeHead.disabled = !canExpand;
      if (!canExpand && isScopeOpen) {
        setScopeOpen(false, true);
      }

      scopeList.replaceChildren();
      scopeButtons = avail.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        const selected = item.key === info.key;
        btn.className = `kv-finder-scope-opt${selected ? ' is-selected' : ''}`;
        btn.dataset.scope = item.key;
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(selected));
        btn.textContent = item.label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          setScope(item.key);
          setScopeOpen(false);
        });
        scopeList.appendChild(btn);
        return btn;
      });

      schoolCard.hidden = !isSchoolMode;
      if (isSchoolMode && schoolNameEl) {
        schoolNameEl.textContent = schoolLabel;
      }

      classCard.hidden = !isClassMode;
      if (isClassMode) {
        if (classNameEl) classNameEl.textContent = classLabel;
        if (classSubEl) classSubEl.textContent = schoolLabel || 'Phạm vi riêng của lớp';
      }

      popoverEl.classList.toggle('has-context-card', isSchoolMode || isClassMode);

      if (typeof onSyncUI === 'function') {
        onSyncUI(info, { isSchoolMode, isClassMode, schoolLabel, classLabel });
      }

      if (animateCard && isOpen && global.gsap && !isReducedMotion()) {
        const targets = isClassMode
          ? [classCard]
          : [isSchoolMode ? schoolCard : null, middleSlotEl && !middleSlotEl.hidden ? middleSlotEl : null].filter(Boolean);
        if (targets.length) {
          global.gsap.killTweensOf(targets);
          global.gsap.fromTo(
            targets,
            { opacity: 0, y: -5 },
            { opacity: 1, y: 0, duration: 0.26, stagger: 0.03, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform,opacity' }
          );
        }
      }
    }

    function notifyScopeChange() {
      const detail = getScopeInfo();
      scopeListeners.forEach((fn) => {
        try {
          fn(detail);
        } catch (err) {
          console.error(err);
        }
      });
      if (typeof global.CustomEvent === 'function' && typeof global.dispatchEvent === 'function') {
        global.dispatchEvent(new global.CustomEvent('knowverse:scopechange', { detail }));
      }
    }

    function setScope(nextKey, opts = {}) {
      const avail = getAvailableScopesFor(scopeContext);
      const target = avail.find((s) => s.key === nextKey);
      if (!target) return getScopeInfo();

      const changed = currentScope !== target.key;
      currentScope = target.key;
      writeStoredScope(currentScope);
      syncScopeUI(changed);

      if (changed && !opts.silent) {
        notifyScopeChange();
      }
      return getScopeInfo();
    }

    function setScopeContext(nextCtx = {}, opts = {}) {
      if (!nextCtx || typeof nextCtx !== 'object') return getScopeContext();
      const prevScope = currentScope;
      const prevClassName = scopeContext.classInfo ? scopeContext.classInfo.name : null;

      if ('school' in nextCtx) {
        scopeContext.school = normalizeScopeEntity(nextCtx.school);
      }
      if ('classInfo' in nextCtx) {
        scopeContext.classInfo = normalizeScopeEntity(nextCtx.classInfo);
      } else if ('className' in nextCtx) {
        scopeContext.classInfo = normalizeScopeEntity(nextCtx.className);
      }

      const nextValid = resolveValidScope(currentScope, scopeContext);
      const scopeChanged = nextValid !== prevScope;
      currentScope = nextValid;
      if (scopeChanged) {
        writeStoredScope(currentScope);
      }

      const nextClassName = scopeContext.classInfo ? scopeContext.classInfo.name : null;
      const classLabelChanged = currentScope === 'lop' && prevClassName !== nextClassName;
      syncScopeUI(scopeChanged);

      if ((scopeChanged || classLabelChanged) && !opts.silent) {
        notifyScopeChange();
      }
      return getScopeContext();
    }

    function subscribeScopeChange(fn) {
      if (typeof fn !== 'function') return () => {};
      scopeListeners.add(fn);
      return () => scopeListeners.delete(fn);
    }

    function syncActiveHighlight() {
      const items = Array.from(listEl.querySelectorAll('.kv-finder-item'));
      items.forEach((el, idx) => {
        const active = idx === activeIndex;
        el.classList.toggle('is-active', active);
        el.setAttribute('aria-selected', String(active));
        if (active) el.scrollIntoView({ block: 'nearest' });
      });
    }

    function clearSearch() {
      inputEl.value = '';
      clearBtn.hidden = true;
      activeIndex = -1;
    }

    function selectSubject(name) {
      if (!name || !subjects[name]) return;
      clearSearch();
      onSelectSubject?.(name, getScopeInfo());
    }

    function renderList() {
      const allNames = Object.keys(subjects);
      onCountChange?.(allNames.length);

      const rawQuery = inputEl.value || '';
      clearBtn.hidden = !rawQuery;
      const q = normalizeSearchText(rawQuery);

      filteredNames = q
        ? allNames.filter((name) => {
            const full = subjects[name]?.fullName || '';
            return normalizeSearchText(name).includes(q) || (full && normalizeSearchText(full).includes(q));
          })
        : allNames;

      listEl.replaceChildren();

      if (!filteredNames.length) {
        activeIndex = -1;
        const empty = document.createElement('div');
        empty.className = 'kv-finder-empty';
        empty.textContent = allNames.length === 0
          ? 'Chưa có môn học nào.'
          : 'Không tìm thấy môn phù hợp.';
        listEl.appendChild(empty);
        return;
      }

      if (activeIndex >= filteredNames.length) {
        activeIndex = filteredNames.length - 1;
      }
      if (q && activeIndex < 0) {
        activeIndex = 0;
      }

      const activeSubName = typeof getCurrentSubject === 'function' ? getCurrentSubject() : null;
      filteredNames.forEach((name, idx) => {
        const btn = createSubjectRowButton(name, subjects[name], {
          isActive: idx === activeIndex,
          isCurrent: Boolean(activeSubName && activeSubName === name),
          onHover: () => {
            activeIndex = idx;
            syncActiveHighlight();
          },
          onClick: (e) => {
            e.stopPropagation();
            selectSubject(name);
          },
        });
        listEl.appendChild(btn);
      });
    }

    function open(triggerEl, opts = {}) {
      if (isOpen) return;
      isOpen = true;
      if (triggerEl) triggerEl.setAttribute('aria-expanded', 'true');
      setScopeOpen(false, true);
      clearSearch();
      renderList();
      popoverEl.hidden = false;

      const items = Array.from(listEl.querySelectorAll('.kv-finder-item'));
      if (global.gsap && !isReducedMotion()) {
        global.gsap.killTweensOf([popoverEl, ...items]);
        global.gsap.fromTo(
          popoverEl,
          { opacity: 0, scale: 0.78, y: -8 },
          { opacity: 1, scale: 1, y: 0, duration: 0.34, ease: 'appleBounce', overwrite: 'auto' }
        );
        if (items.length) {
          global.gsap.fromTo(
            items,
            { opacity: 0, x: -8 },
            { opacity: 1, x: 0, duration: 0.28, stagger: 0.025, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform,opacity' }
          );
        }
      } else if (global.gsap) {
        global.gsap.killTweensOf([popoverEl, ...items]);
        global.gsap.set([popoverEl, ...items], { clearProps: 'transform,opacity,visibility' });
      }

      const shouldAutoFocus = opts.autoFocus !== false;
      if (shouldAutoFocus && global.matchMedia && global.matchMedia('(pointer: fine)').matches) {
        requestAnimationFrame(() => {
          if (isOpen) inputEl.focus({ preventScroll: true });
        });
      }
    }

    function close(triggerEl, immediate = false) {
      if (!isOpen) return;
      isOpen = false;
      if (triggerEl) triggerEl.setAttribute('aria-expanded', 'false');
      setScopeOpen(false, true);
      inputEl.blur();

      if (!immediate && global.gsap && !isReducedMotion()) {
        global.gsap.killTweensOf(popoverEl);
        global.gsap.to(popoverEl, {
          opacity: 0,
          scale: 0.84,
          y: -6,
          duration: 0.18,
          ease: 'appleSpring',
          overwrite: 'auto',
          onComplete: () => {
            if (!isOpen) {
              popoverEl.hidden = true;
              popoverEl.style.opacity = '';
              popoverEl.style.transform = '';
            }
          },
        });
      } else {
        if (global.gsap) global.gsap.killTweensOf(popoverEl);
        popoverEl.hidden = true;
        popoverEl.style.opacity = '';
        popoverEl.style.transform = '';
      }
    }

    function refresh() {
      onCountChange?.(Object.keys(subjects).length);
      syncScopeUI();
      if (isOpen) renderList();
    }

    scopeHead.addEventListener('click', (e) => {
      e.stopPropagation();
      if (scopeHead.disabled) return;
      setScopeOpen(!isScopeOpen);
    });

    inputEl.addEventListener('input', () => {
      activeIndex = inputEl.value.trim() ? 0 : -1;
      renderList();
    });

    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') {
        if (!filteredNames.length) return;
        e.preventDefault();
        activeIndex = (activeIndex + 1) % filteredNames.length;
        syncActiveHighlight();
      } else if (e.key === 'ArrowUp') {
        if (!filteredNames.length) return;
        e.preventDefault();
        activeIndex = (activeIndex - 1 + filteredNames.length) % filteredNames.length;
        syncActiveHighlight();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const pickIdx = activeIndex >= 0 ? activeIndex : 0;
        if (filteredNames[pickIdx]) {
          selectSubject(filteredNames[pickIdx]);
        }
      }
    });

    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      clearSearch();
      renderList();
      inputEl.focus({ preventScroll: true });
    });

    syncScopeUI();
    onCountChange?.(Object.keys(subjects).length);

    return {
      SCOPES: SEARCH_SCOPES.map((s) => ({ ...s })),
      element: popoverEl,
      open,
      close,
      setScopeOpen,
      renderList,
      refresh,
      syncScopeUI,
      clearSearch,
      getAvailableScopes,
      getScopeContext,
      setScopeContext,
      getScope: () => currentScope,
      getScopeInfo,
      setScope,
      onScopeChange: subscribeScopeChange,
      get isOpen() { return isOpen; },
      get isScopeOpen() { return isScopeOpen; },
    };
  }

  global.UIScopeFinder = {
    SCOPES: SEARCH_SCOPES.map((s) => ({ ...s })),
    DEFAULT_SCOPE_CONTEXT,
    formatClassLabel,
    animateOptionButtons,
    createScopeFinderPopover,
  };
})(window);
