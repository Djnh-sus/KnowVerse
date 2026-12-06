/**
 * js/ui/subject-finder.js
 * Bảng Tìm & Mở nhanh môn học + Bộ chọn Phạm vi ở góc trái trên (đồng bộ PC & Mobile):
 * - Bấm vào nút viên thuốc "Môn học" -> bung popover gồm:
 *   1) Ô chọn Phạm vi (Chung / Trường / Lớp) mở rộng có animation mượt, lưu lựa chọn và chừa sẵn hook nối logic dữ liệu sau này.
 *   2) Ô tìm kiếm môn học (hỗ trợ gõ không dấu tiếng Việt) + danh sách môn.
 *   3) Nút "Về giữa" ở đáy (chỉ hiện khi đang pan/zoom lệch khỏi hố đen).
 * - Bấm chọn môn (hoặc nhấn Enter) -> đóng bảng ngay và bay thẳng camera vào đúng môn đó.
 * - Tự động cập nhật số lượng và danh sách khi Thêm / Sửa / Xóa môn qua StudyData hook.
 */
(function (global) {
  'use strict';

  const SCOPE_STORAGE_KEY = 'knowverse_search_scope';
  const SEARCH_SCOPES = [
    { key: 'chung', label: 'Chung' },
    { key: 'truong', label: 'Trường' },
    { key: 'lop', label: 'Lớp' },
  ];

  // Trên HTTP/HTTPS dùng phạm vi thật từ Supabase (mặc định Cộng đồng); trên file:/// giữ dữ liệu mẫu để xem trước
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
    } catch {
      // Dự phòng khi trình duyệt chặn localStorage trên file:///
    }
    return findScopeDef(fallbackKey) ? fallbackKey : SEARCH_SCOPES[0].key;
  }

  function writeStoredScope(key) {
    try {
      if (global.localStorage) global.localStorage.setItem(SCOPE_STORAGE_KEY, key);
    } catch {
      // Bỏ qua khi không ghi được storage
    }
  }

  function createSubjectFinder(hostEl, options = {}) {
    const {
      subjects = global.StudyData.SUBJECTS,
      normalizeSearchText = global.StudyData.normalizeSearchText || ((s) => String(s || '').toLowerCase().trim()),
      initialScope = SEARCH_SCOPES[0].key,
      initialScopeContext = DEFAULT_SCOPE_CONTEXT,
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

    const scopeContext = {
      school: normalizeScopeEntity(initialScopeContext?.school),
      classInfo: normalizeScopeEntity(initialScopeContext?.classInfo ?? initialScopeContext?.className),
    };

    let isOpen = false;
    let isScopeOpen = false;
    let currentScope = resolveValidScope(readStoredScope(initialScope), scopeContext);
    const scopeListeners = new Set();
    if (typeof onScopeChange === 'function') scopeListeners.add(onScopeChange);

    let activeIndex = -1;
    let filteredNames = [];
    let viewTransformed = false;

    container.replaceChildren();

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

    const countBadge = triggerBtn.querySelector('#kvFinderCount');
    const triggerScopeTag = triggerBtn.querySelector('#kvFinderScopeTag');

    const popover = document.createElement('div');
    popover.className = 'kv-finder-popover';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Tìm môn học');
    popover.hidden = true;

    // ---- Khối chọn Phạm vi (Chung / Trường / Lớp) nằm trên cùng ----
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
        <span class="kv-finder-scope-value" id="kvFinderScopeValue"></span>
      </span>
      <span class="kv-finder-scope-chev" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
          <path d="M6 9l6 6 6-6"/>
        </svg>
      </span>
    `;

    const scopeValueEl = scopeHead.querySelector('#kvFinderScopeValue');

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

    // ---- Khung thẻ tĩnh hiển thị tên Trường / Lớp ngay bên dưới ô Phạm vi trong popover ----
    const schoolCard = document.createElement('div');
    schoolCard.className = 'kv-finder-school-card';
    schoolCard.hidden = true;
    schoolCard.innerHTML = `
      <span class="kv-finder-ctx-left">
        <span class="kv-finder-ctx-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 21h18"/>
            <path d="M5 21V9l7-5 7 5v12"/>
            <path d="M9 21v-6h6v6"/>
            <path d="M10 10h4"/>
          </svg>
        </span>
        <span class="kv-finder-school-meta">
          <span class="kv-finder-school-name"></span>
          <span class="kv-finder-school-sub">Phạm vi trường học</span>
        </span>
      </span>
      <span class="kv-finder-ctx-badge">Đang xem</span>
    `;
    const schoolNameEl = schoolCard.querySelector('.kv-finder-school-name');

    const classCard = document.createElement('div');
    classCard.className = 'kv-finder-class-card';
    classCard.hidden = true;
    classCard.innerHTML = `
      <div class="kv-finder-class-top">
        <span class="kv-finder-ctx-left">
          <span class="kv-finder-ctx-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M22 10L12 5 2 10l10 5 10-5z"/>
              <path d="M6 12v5c0 1.6 2.7 3 6 3s6-1.4 6-3v-5"/>
            </svg>
          </span>
          <span class="kv-finder-class-name"></span>
        </span>
        <span class="kv-finder-ctx-badge">Đang xem</span>
      </div>
      <div class="kv-finder-class-sub">
        <span class="kv-finder-ctx-dot" aria-hidden="true"></span>
        <span class="kv-finder-class-sub-text"></span>
      </div>
    `;
    const classNameEl = classCard.querySelector('.kv-finder-class-name');
    const classSubEl = classCard.querySelector('.kv-finder-class-sub-text');

    // ---- Ô tìm môn học ----
    const searchWrap = document.createElement('div');
    searchWrap.className = 'kv-finder-search-wrap';
    searchWrap.innerHTML = `
      <span class="kv-finder-search-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="11" cy="11" r="7"/>
          <path d="M20 20l-3.6-3.6"/>
        </svg>
      </span>
    `;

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
    clearBtn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
        <path d="M18 6L6 18M6 6l12 12"/>
      </svg>
    `;

    searchWrap.append(inputEl, clearBtn);

    const listEl = document.createElement('div');
    listEl.className = 'kv-finder-list';
    listEl.setAttribute('role', 'listbox');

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

    popover.append(scopeBox, schoolCard, classCard, searchWrap, listEl, footEl);
    container.append(triggerBtn, popover);

    let scopeButtons = [];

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

    function syncScopeUI(animateCard = false) {
      const info = getScopeInfo();
      const avail = getAvailableScopesFor(scopeContext);
      const isSchoolMode = info.key === 'truong' && Boolean(scopeContext.school);
      const isClassMode = info.key === 'lop' && Boolean(scopeContext.classInfo);
      const schoolLabel = scopeContext.school ? scopeContext.school.name : '';
      const classLabel = isClassMode ? formatClassLabel(scopeContext.classInfo.name) : '';

      if (scopeValueEl) scopeValueEl.textContent = info.label;
      if (triggerScopeTag) triggerScopeTag.textContent = info.label;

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
        btn.className = 'kv-finder-scope-opt' + (selected ? ' is-selected' : '');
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

      popover.classList.toggle('has-context-card', isSchoolMode || isClassMode);

      if (animateCard && isOpen && global.gsap && !global.UIMotion?.isReduced) {
        const activeCard = isClassMode ? classCard : isSchoolMode ? schoolCard : null;
        if (activeCard) {
          global.gsap.killTweensOf(activeCard);
          global.gsap.fromTo(
            activeCard,
            { opacity: 0, y: -5 },
            { opacity: 1, y: 0, duration: 0.26, ease: 'appleSpring', overwrite: 'auto', clearProps: 'transform,opacity' }
          );
        }
      }
    }

    function setScopeOpen(nextOpen, immediate = false) {
      const canExpand = getAvailableScopesFor(scopeContext).length > 1;
      const willOpen = canExpand && Boolean(nextOpen);
      if (isScopeOpen === willOpen && !immediate) return;
      isScopeOpen = willOpen;
      scopeBox.classList.toggle('is-open', isScopeOpen);
      scopeHead.setAttribute('aria-expanded', String(isScopeOpen));
      scopeWrap.setAttribute('aria-hidden', String(!isScopeOpen));

      if (global.gsap && !immediate && !global.UIMotion?.isReduced) {
        global.gsap.killTweensOf(scopeButtons);
        if (isScopeOpen && scopeButtons.length) {
          global.gsap.fromTo(
            scopeButtons,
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
        } else {
          scopeButtons.forEach((btn) => {
            btn.style.opacity = '';
            btn.style.transform = '';
          });
        }
      } else if (global.gsap) {
        global.gsap.killTweensOf(scopeButtons);
        scopeButtons.forEach((btn) => {
          btn.style.opacity = '';
          btn.style.transform = '';
        });
      }
    }

    function notifyScopeChange() {
      const detail = getScopeInfo();
      scopeListeners.forEach((fn) => {
        try { fn(detail); } catch (err) { console.error(err); }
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

    function updateCountBadge() {
      const n = Object.keys(subjects).length;
      if (countBadge) countBadge.textContent = String(n);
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

    function selectSubjectAndClose(name) {
      if (!name || !subjects[name]) return;
      close(true);
      onSelectSubject?.(name, getScopeInfo());
    }

    function renderList() {
      updateCountBadge();
      const rawQuery = inputEl.value || '';
      clearBtn.hidden = !rawQuery;
      const q = normalizeSearchText(rawQuery);
      const allNames = Object.keys(subjects);

      filteredNames = q
        ? allNames.filter((name) => normalizeSearchText(name).includes(q))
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

      filteredNames.forEach((name, idx) => {
        const info = subjects[name] || {};
        const accent = info.accent || '#7dd3fc';
        const accentDark = info.accentDark || info.colors?.dark || accent;
        const glow = info.glow || 'rgba(125, 211, 252, 0.34)';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'kv-finder-item' + (idx === activeIndex ? ' is-active' : '');
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', String(idx === activeIndex));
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
        text.textContent = name;

        left.append(dot, text);

        const go = document.createElement('span');
        go.className = 'kv-finder-go';
        go.setAttribute('aria-hidden', 'true');
        go.textContent = 'Mở →';

        btn.append(left, go);

        btn.addEventListener('pointerenter', () => {
          activeIndex = idx;
          syncActiveHighlight();
        });
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          selectSubjectAndClose(name);
        });

        listEl.appendChild(btn);
      });
    }

    function open() {
      if (isOpen) return;
      isOpen = true;
      triggerBtn.setAttribute('aria-expanded', 'true');
      setScopeOpen(false, true);
      inputEl.value = '';
      activeIndex = -1;
      renderList();
      footEl.hidden = !viewTransformed;
      popover.hidden = false;

      if (global.gsap && !global.UIMotion?.isReduced) {
        const items = Array.from(listEl.querySelectorAll('.kv-finder-item'));
        global.gsap.killTweensOf([popover, ...items]);
        global.gsap.fromTo(
          popover,
          { opacity: 0, scale: 0.78, y: -8 },
          { opacity: 1, scale: 1, y: 0, duration: 0.34, ease: 'appleBounce', overwrite: 'auto' }
        );
        if (items.length) {
          global.gsap.fromTo(
            items,
            { opacity: 0, x: -8 },
            { opacity: 1, x: 0, duration: 0.28, stagger: 0.025, ease: 'appleSpring', overwrite: 'auto' }
          );
        }
      }

      // Trên máy tính (chuột chính xác) tự focus ô tìm kiếm để gõ luôn; trên điện thoại không bật bàn phím ảo che nửa màn hình
      if (global.matchMedia && global.matchMedia('(pointer: fine)').matches) {
        requestAnimationFrame(() => {
          if (isOpen) inputEl.focus({ preventScroll: true });
        });
      }
    }

    function close(immediate = false) {
      if (!isOpen) return;
      isOpen = false;
      triggerBtn.setAttribute('aria-expanded', 'false');
      setScopeOpen(false, true);
      inputEl.blur();

      if (!immediate && global.gsap && !global.UIMotion?.isReduced) {
        global.gsap.killTweensOf(popover);
        global.gsap.to(popover, {
          opacity: 0,
          scale: 0.84,
          y: -6,
          duration: 0.18,
          ease: 'appleSpring',
          overwrite: 'auto',
          onComplete: () => {
            if (!isOpen) {
              popover.hidden = true;
              popover.style.opacity = '';
              popover.style.transform = '';
            }
          },
        });
      } else {
        if (global.gsap) global.gsap.killTweensOf(popover);
        popover.hidden = true;
        popover.style.opacity = '';
        popover.style.transform = '';
      }
    }

    function toggle() {
      if (isOpen) close();
      else open();
    }

    triggerBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toggle();
    });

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
          selectSubjectAndClose(filteredNames[pickIdx]);
        }
      }
    });

    clearBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      inputEl.value = '';
      activeIndex = -1;
      renderList();
      inputEl.focus({ preventScroll: true });
    });

    resetBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      close();
      onResetView?.();
    });

    document.addEventListener('pointerdown', (e) => {
      if (isOpen && !container.contains(e.target)) {
        close();
      }
    });

    // Capture Escape: nếu ô phạm vi đang mở thì đóng ô phạm vi trước, lần sau đóng popover tìm môn
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape' && isOpen) {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (isScopeOpen) setScopeOpen(false);
          else close();
        }
      },
      true
    );

    function updateFrame(frame) {
      const { focusProgress = 0, region, isOverviewTransformed = false } = frame;
      viewTransformed = Boolean(isOverviewTransformed);
      if (isOpen) {
        footEl.hidden = !viewTransformed;
      }
      const hideInTransition = Boolean(region) || focusProgress > 0.08;
      if (hideInTransition && isOpen) {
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
      if (!show && isOpen) close(true);
    }

    function refresh() {
      updateCountBadge();
      syncScopeUI();
      if (isOpen) renderList();
    }

    updateCountBadge();
    syncScopeUI();

    return {
      SCOPES: SEARCH_SCOPES.map((s) => ({ ...s })),
      open,
      close,
      refresh,
      setVisible,
      updateFrame,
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

  global.UISubjectFinder = {
    SCOPES: SEARCH_SCOPES.map((s) => ({ ...s })),
    createSubjectFinder,
  };
})(window);
