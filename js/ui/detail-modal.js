/**
 * js/ui/detail-modal.js
 * Bảng phóng to ở giữa màn hình cho 3 mục của môn học trong chế độ 3D:
 * - Giữ nguyên độ đặc khung bảng (opacity = 1) suốt hành trình mở ra và thu lại.
 * - Nội suy hoàn toàn trên GPU (transform: translate3d + scale + bù tỉ lệ chữ & chrome) trên 1 GSAP timeline duy nhất,
 *   có thể ngắt / đảo chiều mượt ở mọi thời điểm, không gây layout reflow hay nhảy bố cục.
 * - Khi đóng, bám theo tọa độ thực từng frame của thẻ nhỏ (.sec-card) và hỗ trợ close(true) ngay cả khi đang thu.
 */
(function (global) {
  'use strict';

  function createDetailModal(overlayEl, options = {}) {
    const {
      subjects = global.StudyData.SUBJECTS,
      sections = global.StudyData.SUBJECT_SECTIONS,
      getSectionItems: customGetSectionItems,
      hasAssignedTeacher: customHasAssignedTeacher,
      canManageTeacherContent: customCanManageTeacherContent,
      getAnchorElement,
      getScopeInfo,
      getCurrentUser,
      onOpenChange,
      onItemSelect,
      onUploadClick,
    } = options;
    const getSectionItems = (...args) => (customGetSectionItems || global.StudyData.getSectionItems)(...args);
    const hasAssignedTeacher = (...args) => (customHasAssignedTeacher || global.StudyData.hasAssignedTeacher)?.(...args);
    const canManageTeacherContent = (...args) => (customCanManageTeacherContent || global.StudyData.canManageTeacherContent)?.(...args);
    const { attachSmoothScroll } = global.UIMotion;

    let isOpen = false;
    let isClosing = false;
    let notifiedOpen = false;
    let currentSubject = null;
    let currentSection = null;
    let currentSource = 'community';
    let activeAnchorEl = null;
    let lenisCtrl = null;
    let currentItems = [];
    let syncModalStateFn = null;
    let savedSyncModalStateFn = null;
    let activeTl = null;
    let activePanelEl = null;
    let activeBackdropEl = null;
    let activeMorphBorderEl = null;

    function destroyLenis() {
      if (lenisCtrl) {
        lenisCtrl.destroy();
        lenisCtrl = null;
      }
    }

    function restoreAnchorCard() {
      if (!activeAnchorEl) return;
      activeAnchorEl.style.visibility = '';
      activeAnchorEl = null;
    }

    function notifyOpenChange(nextOpen, payload) {
      const flag = Boolean(nextOpen);
      if (notifiedOpen === flag) return;
      notifiedOpen = flag;
      onOpenChange?.(flag, payload);
    }

    function applyPanelTheme(panelEl, info) {
      if (!panelEl || !info) return;
      const accent = info.accent || '#7dd3fc';
      const accentDark = info.accentDark || info.colors?.dark || accent;
      const glow = info.glow || 'rgba(125, 211, 252, 0.34)';
      const glowDark = info.glowDark || glow;
      const btnGrad = info.theme?.btnGrad || `linear-gradient(135deg, ${accent}, ${accentDark})`;
      const onAccent = info.theme?.onAccent || '#060913';
      panelEl.style.setProperty('--accent', accent);
      panelEl.style.setProperty('--accent-dark', accentDark);
      panelEl.style.setProperty('--glow', glow);
      panelEl.style.setProperty('--glow-dark', glowDark);
      panelEl.style.setProperty('--btn-grad', btnGrad);
      panelEl.style.setProperty('--on-accent', onAccent);
    }

    /**
     * Đọc thông số hình học & kiểu chữ hiển thị thực tế của chiếc bảng nhỏ (.sec-card),
     * quy đổi đúng theo hệ số scale hiện tại (hover/nhấn) để frame 0 khớp từng pixel không giật.
     */
    function readCompactSpec(anchorEl) {
      if (!anchorEl || !anchorEl.isConnected) return null;
      const rect = anchorEl.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return null;
      const offsetW = anchorEl.offsetWidth || rect.width;
      const cardScale = Math.max(0.5, Math.min(1.5, rect.width / Math.max(1, offsetW)));
      const cs = getComputedStyle(anchorEl);
      const titleEl = anchorEl.querySelector('.sec-card-title');
      const descEl = anchorEl.querySelector('.sec-card-desc');
      const titleRect = titleEl ? titleEl.getBoundingClientRect() : rect;
      const descRect = descEl ? descEl.getBoundingClientRect() : rect;
      const titlePx = (titleEl ? parseFloat(getComputedStyle(titleEl).fontSize) || 16 : 16) * cardScale;
      const descPx = (descEl ? parseFloat(getComputedStyle(descEl).fontSize) || 12.5 : 12.5) * cardScale;
      const radius = (parseFloat(cs.borderTopLeftRadius) || 16) * cardScale;

      return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        radius,
        titlePx,
        descPx,
        titleMultiLine: titleRect.height > titlePx * 1.65,
        descMultiLine: descRect.height > descPx * 1.75,
        titleLeft: titleRect.left - rect.left,
        titleTop: titleRect.top - rect.top,
        descLeft: descRect.left - rect.left,
        descTop: descRect.top - rect.top,
      };
    }

    function measurePanelMorphRest(panel, rectOverride) {
      if (!panel) return null;
      const h2 = panel.querySelector('#detailTitle');
      const desc = panel.querySelector('.detail-desc');
      if (!h2 || !desc) return null;
      const targetRect = rectOverride || panel.getBoundingClientRect();
      const h2Rect = h2.getBoundingClientRect();
      const descRect = desc.getBoundingClientRect();
      const panelCs = getComputedStyle(panel);
      const rawRadius = parseFloat(panelCs.borderTopLeftRadius);
      const baseRadius = Number.isFinite(rawRadius) ? rawRadius : 22;
      const isBorderless = (parseFloat(panelCs.borderTopWidth) || 0) < 0.5;

      panel._morphRest = {
        targetRect,
        baseRadius,
        isBorderless,
        h2,
        desc,
        pills: panel.querySelector('.detail-pills'),
        closeBtn: panel.querySelector('.detail-close'),
        quickActions: panel.querySelector('.detail-quick-actions'),
        extra: panel.querySelector('.detail-extra'),
        targetTitlePx: parseFloat(getComputedStyle(h2).fontSize) || 27,
        targetDescPx: parseFloat(getComputedStyle(desc).fontSize) || 14.5,
        panelTitleLeft: h2Rect.left - targetRect.left,
        panelTitleTop: h2Rect.top - targetRect.top,
        panelDescLeft: descRect.left - targetRect.left,
        panelDescTop: descRect.top - targetRect.top,
      };
      return panel._morphRest;
    }

    function setupMorphChrome(panel, compact, modalRect) {
      const rest = panel?._morphRest;
      const baseW = Math.max(1, modalRect.width);
      const baseH = Math.max(1, modalRect.height);
      panel.style.transformOrigin = '0 0';
      panel.style.width = `${baseW.toFixed(2)}px`;
      panel.style.height = `${baseH.toFixed(2)}px`;
      panel.style.opacity = '1';
      if (rest) {
        rest._lastPanelRx = null;
        rest._lastPanelRy = null;
        rest._lastBorderRadius = null;
        if (rest.h2 && compact && !compact.titleMultiLine) rest.h2.style.opacity = '1';
        if (rest.desc && compact && !compact.descMultiLine) rest.desc.style.opacity = '1';
      }
    }

    /**
     * Nội suy liên tục giữa thẻ nhỏ (t = 0) và bảng chi tiết (t = 1) trên GPU:
     * giữ khóa layout gốc baseW × baseH, tách bạch read phase trước write phase để tránh forced reflow.
     */
    function applyMorphFrame(panel, compact, modalRect, t, trackLiveAnchor = false) {
      const rest = panel?._morphRest;
      if (!rest || !compact) return;

      // Read phase: đọc tọa độ thực (nếu đang bám neo) trước mọi thao tác ghi style
      const liveRect =
        trackLiveAnchor && activeAnchorEl && activeAnchorEl.isConnected
          ? activeAnchorEl.getBoundingClientRect()
          : null;

      const clampedT = Math.max(0, Math.min(1, t));
      const u = 1 - clampedT;
      const isEndpoint = clampedT === 0 || clampedT === 1;
      const { h2, desc, pills, closeBtn, quickActions, extra } = rest;

      const useLive = Boolean(liveRect && liveRect.width >= 10 && liveRect.height >= 10);
      const cLeft = useLive ? liveRect.left : compact.left;
      const cTop = useLive ? liveRect.top : compact.top;
      const cW = useLive ? liveRect.width : compact.width;
      const cH = useLive ? liveRect.height : compact.height;

      const baseW = Math.max(1, modalRect.width);
      const baseH = Math.max(1, modalRect.height);
      const curLeft = cLeft + (modalRect.left - cLeft) * clampedT;
      const curTop = cTop + (modalRect.top - cTop) * clampedT;
      const curW = cW + (baseW - cW) * clampedT;
      const curH = cH + (baseH - cH) * clampedT;
      const sx = Math.max(0.05, curW / baseW);
      const sy = Math.max(0.05, curH / baseH);

      const targetRadius = compact.radius + (rest.baseRadius - compact.radius) * clampedT;
      const panelRx = targetRadius / sx;
      const panelRy = targetRadius / sy;

      // Write phase
      panel.style.transform = `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0) scale(${sx.toFixed(5)}, ${sy.toFixed(5)})`;
      if (
        isEndpoint ||
        rest._lastPanelRx === null ||
        Math.abs(panelRx - rest._lastPanelRx) > 0.5 ||
        Math.abs(panelRy - rest._lastPanelRy) > 0.5
      ) {
        panel.style.borderRadius = `${panelRx.toFixed(2)}px / ${panelRy.toFixed(2)}px`;
        rest._lastPanelRx = panelRx;
        rest._lastPanelRy = panelRy;
      }

      if (activeMorphBorderEl && !activeMorphBorderEl.hidden) {
        activeMorphBorderEl.style.transform = `translate3d(${curLeft.toFixed(2)}px, ${curTop.toFixed(2)}px, 0)`;
        activeMorphBorderEl.style.width = `${curW.toFixed(2)}px`;
        activeMorphBorderEl.style.height = `${curH.toFixed(2)}px`;
        if (
          isEndpoint ||
          rest._lastBorderRadius === null ||
          Math.abs(targetRadius - rest._lastBorderRadius) > 0.5
        ) {
          activeMorphBorderEl.style.borderRadius = `${targetRadius.toFixed(2)}px`;
          rest._lastBorderRadius = targetRadius;
        }
      }

      if (h2) {
        const desiredTitleLeft = rest.panelTitleLeft + (compact.titleLeft - rest.panelTitleLeft) * u;
        const desiredTitleTop = rest.panelTitleTop + (compact.titleTop - rest.panelTitleTop) * u;
        const titleTx = desiredTitleLeft / sx - rest.panelTitleLeft;
        const titleTy = desiredTitleTop / sy - rest.panelTitleTop;
        const titleScale0 = compact.titlePx / Math.max(1, rest.targetTitlePx);
        const ts = titleScale0 + (1 - titleScale0) * clampedT;
        h2.style.transform = `translate3d(${titleTx.toFixed(2)}px, ${titleTy.toFixed(2)}px, 0) scale(${(ts / sx).toFixed(4)}, ${(ts / sy).toFixed(4)})`;
        if (compact.titleMultiLine) h2.style.opacity = Math.max(0.24, clampedT).toFixed(3);
      }

      if (desc) {
        const desiredDescLeft = rest.panelDescLeft + (compact.descLeft - rest.panelDescLeft) * u;
        const desiredDescTop = rest.panelDescTop + (compact.descTop - rest.panelDescTop) * u;
        const descTx = desiredDescLeft / sx - rest.panelDescLeft;
        const descTy = desiredDescTop / sy - rest.panelDescTop;
        const descScale0 = compact.descPx / Math.max(1, rest.targetDescPx);
        const ds = descScale0 + (1 - descScale0) * clampedT;
        desc.style.transform = `translate3d(${descTx.toFixed(2)}px, ${descTy.toFixed(2)}px, 0) scale(${(ds / sx).toFixed(4)}, ${(ds / sy).toFixed(4)})`;
        if (compact.descMultiLine) desc.style.opacity = Math.max(0.22, clampedT).toFixed(3);
      }

      const modalChromeOp = Math.max(0, Math.min(1, (clampedT - 0.28) / 0.72));
      if (pills) {
        pills.style.opacity = modalChromeOp.toFixed(3);
        pills.style.transform = `scale(${(1 / sx).toFixed(4)}, ${(1 / sy).toFixed(4)})`;
      }
      if (closeBtn) {
        closeBtn.style.opacity = modalChromeOp.toFixed(3);
        closeBtn.style.transform = `scale(${(1 / sx).toFixed(4)}, ${(1 / sy).toFixed(4)})`;
      }
      if (quickActions) {
        const quickOp = Math.max(0, Math.min(1, (clampedT - 0.72) / 0.28));
        quickActions.style.opacity = quickOp.toFixed(3);
      }
      if (extra) {
        extra.style.opacity = modalChromeOp.toFixed(3);
        extra.style.transform = `scale(1, ${(sx / sy).toFixed(4)})`;
      }
    }

    function finishOpenState() {
      if (activePanelEl) {
        const rest = activePanelEl._morphRest;
        activePanelEl.classList.remove('is-morphing');
        if (rest) {
          rest._lastPanelRx = null;
          rest._lastPanelRy = null;
          rest._lastBorderRadius = null;
        }
        if (global.gsap) {
          global.gsap.set(activePanelEl, {
            clearProps: 'left,top,width,height,padding,borderRadius,transform,transformOrigin,opacity',
          });
          const kids = [rest?.h2, rest?.desc, rest?.pills, rest?.closeBtn, rest?.quickActions, rest?.extra].filter(Boolean);
          if (kids.length) {
            global.gsap.set(kids, {
              clearProps: 'fontSize,marginTop,transform,transformOrigin,opacity,visibility,display',
            });
          }
        } else {
          activePanelEl.style.width = '';
          activePanelEl.style.height = '';
          activePanelEl.style.borderRadius = '';
          activePanelEl.style.transform = '';
          activePanelEl.style.transformOrigin = '';
          activePanelEl.style.opacity = '';
          if (rest?.quickActions) rest.quickActions.style.opacity = '';
        }
      }
      if (activeBackdropEl) {
        activeBackdropEl.style.opacity = '1';
      }
      if (activeMorphBorderEl) {
        activeMorphBorderEl.hidden = true;
        if (global.gsap) {
          global.gsap.set(activeMorphBorderEl, { clearProps: 'transform,opacity,width,height,borderRadius' });
        } else {
          activeMorphBorderEl.style.opacity = '';
          activeMorphBorderEl.style.transform = '';
          activeMorphBorderEl.style.width = '';
          activeMorphBorderEl.style.height = '';
          activeMorphBorderEl.style.borderRadius = '';
        }
      }
      overlayEl.classList.remove('is-closing');
      overlayEl.style.pointerEvents = '';
      isClosing = false;
      activeTl = null;
      if (savedSyncModalStateFn) {
        syncModalStateFn = savedSyncModalStateFn;
      }
    }

    function finishCloseState() {
      if (activeTl) {
        activeTl.kill();
        activeTl = null;
      }
      destroyLenis();
      isOpen = false;
      isClosing = false;
      currentSubject = null;
      currentSection = null;
      currentSource = 'community';
      currentItems = [];
      syncModalStateFn = null;
      savedSyncModalStateFn = null;
      activePanelEl = null;
      activeBackdropEl = null;
      activeMorphBorderEl = null;
      restoreAnchorCard();
      if (global.gsap) {
        global.gsap.killTweensOf(overlayEl);
      }
      overlayEl.hidden = true;
      overlayEl.classList.remove('is-closing');
      overlayEl.style.pointerEvents = '';
      overlayEl.style.backgroundColor = '';
      overlayEl.style.backdropFilter = '';
      overlayEl.style.webkitBackdropFilter = '';
      overlayEl.replaceChildren();
      notifyOpenChange(false);
    }

    function renderQuickActions(hostEl, actions, onTrigger) {
      if (!hostEl) return;
      hostEl.replaceChildren();
      hostEl.style.opacity = '';
      const list = Array.isArray(actions) ? actions : [];
      hostEl.hidden = list.length === 0;
      const SVG_NS = 'http://www.w3.org/2000/svg';
      const makeSvg = (paths, strokeWidth) => {
        const svg = document.createElementNS(SVG_NS, 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('stroke-width', String(strokeWidth || 1.9));
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');
        for (const d of paths) {
          const p = document.createElementNS(SVG_NS, 'path');
          p.setAttribute('d', d);
          svg.appendChild(p);
        }
        return svg;
      };
      const iconPathsFor = (key) => {
        if (key === 'bank') {
          return ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z', 'M8 7h8', 'M8 11h6'];
        }
        if (key === 'wrong') {
          return ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'];
        }
        return ['M12 3L3 7.5 12 12l9-4.5L12 3z', 'M3 12l9 4.5 9-4.5', 'M3 16.5L12 21l9-4.5'];
      };
      for (const act of list) {
        if (act && act.layout === 'expandable-card' && Array.isArray(act.parts) && act.parts.length > 0) {
          const card = document.createElement('div');
          card.className = 'detail-bank-card';
          const bodyId = `detailBankBody-${act.key || 'main'}`;

          const toggleBtn = document.createElement('button');
          toggleBtn.type = 'button';
          toggleBtn.className = 'detail-bank-toggle';
          toggleBtn.setAttribute('aria-expanded', 'false');
          toggleBtn.setAttribute('aria-controls', bodyId);

          const left = document.createElement('span');
          left.className = 'detail-bank-toggle-left';
          const headIc = document.createElement('span');
          headIc.className = 'detail-bank-icon';
          headIc.setAttribute('aria-hidden', 'true');
          headIc.appendChild(makeSvg(iconPathsFor('stack'), 1.85));
          const headTxt = document.createElement('span');
          headTxt.className = 'detail-bank-title';
          headTxt.textContent = act.label || 'Ngân hàng đề & Ôn câu sai';
          left.append(headIc, headTxt);

          const chev = document.createElement('span');
          chev.className = 'detail-bank-chev';
          chev.setAttribute('aria-hidden', 'true');
          chev.appendChild(makeSvg(['M6 9l6 6 6-6'], 2.1));

          toggleBtn.append(left, chev);

          const bodyWrap = document.createElement('div');
          bodyWrap.className = 'detail-bank-body';
          bodyWrap.id = bodyId;
          bodyWrap.setAttribute('aria-hidden', 'true');

          const bodyInner = document.createElement('div');
          bodyInner.className = 'detail-bank-body-inner';

          const partsGrid = document.createElement('div');
          partsGrid.className = 'detail-bank-parts';

          const partBtns = [];
          for (const part of act.parts) {
            const pBtn = document.createElement('button');
            pBtn.type = 'button';
            pBtn.className = `detail-bank-part${part.key === 'wrong' ? ' is-wrong' : ' is-bank'}`;
            pBtn.tabIndex = -1;

            const pIc = document.createElement('span');
            pIc.className = 'detail-bank-part-icon';
            pIc.setAttribute('aria-hidden', 'true');
            pIc.appendChild(makeSvg(iconPathsFor(part.icon || part.key), 1.9));

            const pText = document.createElement('span');
            pText.className = 'detail-bank-part-text';
            const pTitle = document.createElement('span');
            pTitle.className = 'detail-bank-part-title';
            pTitle.textContent = part.label || '';
            pText.appendChild(pTitle);
            if (part.subLabel) {
              const pSub = document.createElement('span');
              pSub.className = 'detail-bank-part-sub';
              pSub.textContent = part.subLabel;
              pText.appendChild(pSub);
            }

            const pGo = document.createElement('span');
            pGo.className = 'detail-bank-part-go';
            pGo.setAttribute('aria-hidden', 'true');
            pGo.appendChild(makeSvg(['M9 6l6 6-6 6'], 2.1));

            pBtn.append(pIc, pText, pGo);
            pBtn.addEventListener('click', () => onTrigger?.(part));
            partBtns.push(pBtn);
            partsGrid.appendChild(pBtn);
          }

          let expanded = false;
          const setExpanded = (next) => {
            expanded = Boolean(next);
            card.classList.toggle('is-open', expanded);
            toggleBtn.setAttribute('aria-expanded', String(expanded));
            bodyWrap.setAttribute('aria-hidden', String(!expanded));
            for (const pb of partBtns) pb.tabIndex = expanded ? 0 : -1;
          };
          toggleBtn.addEventListener('click', () => setExpanded(!expanded));

          bodyInner.appendChild(partsGrid);
          bodyWrap.appendChild(bodyInner);
          card.append(toggleBtn, bodyWrap);
          hostEl.appendChild(card);
          continue;
        }

        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'detail-quick-btn';
        btn.title = act.title || act.label || '';
        const ic = document.createElement('span');
        ic.className = 'detail-quick-icon';
        ic.setAttribute('aria-hidden', 'true');
        ic.textContent = act.icon || '★';
        const lbl = document.createElement('span');
        lbl.className = 'detail-quick-label';
        lbl.textContent = act.label || act.title || '';
        btn.append(ic, lbl);
        btn.addEventListener('click', () => onTrigger?.(act));
        hostEl.appendChild(btn);
      }
    }

    function renderRows(listEl, sec, items, query, source = 'community', animateRows = true) {
      const q = (query || '').trim().toLowerCase();
      const filtered = q
        ? items.filter((it) => it.title.toLowerCase().includes(q) || (it.meta && it.meta.toLowerCase().includes(q)))
        : items;

      listEl.replaceChildren();
      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.className = 'detail-empty';

        if (sec && sec.iconSvg) {
          const emptyIcon = document.createElement('span');
          emptyIcon.className = 'detail-empty-icon';
          emptyIcon.setAttribute('aria-hidden', 'true');
          emptyIcon.innerHTML = sec.iconSvg;
          empty.appendChild(emptyIcon);
        }

        const emptyText = document.createElement('p');
        emptyText.className = 'detail-empty-text';
        emptyText.textContent = items.length === 0
          ? (source === 'teacher' ? 'Chưa có nội dung lớp học nào ở mục này.' : 'Chưa có nội dung nào.')
          : 'Không tìm thấy nội dung phù hợp.';
        empty.appendChild(emptyText);

        listEl.appendChild(empty);
        return;
      }

      const allowRowAnim = animateRows && Boolean(global.gsap) && !global.UIMotion?.isReduced;

      const STAR_SVG =
        '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">' +
        '<path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"/>' +
        '</svg>';
      const CHEV_SVG =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
        '<path d="M9 6l6 6-6 6"/>' +
        '</svg>';

      filtered.forEach((item, n) => {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'detail-row';

        const left = document.createElement('span');
        left.className = 'detail-row-left';

        const idxBadge = document.createElement('span');
        idxBadge.className = 'detail-row-idx';
        idxBadge.setAttribute('aria-hidden', 'true');
        const seed = item.iconSeed ?? item.ref?.contributionId ?? item.ref?.postId ?? item.index ?? n;
        const iconSvg = global.StudyData?.getSubjectItemIconSvg?.(currentSubject, seed);
        if (iconSvg) {
          idxBadge.innerHTML = iconSvg;
        } else {
          idxBadge.textContent = String(item.index ?? n + 1);
        }

        const textWrap = document.createElement('span');
        textWrap.className = 'detail-row-text';

        const headLine = document.createElement('span');
        headLine.className = 'detail-row-head';

        const titleEl = document.createElement('span');
        titleEl.className = 'detail-row-title';
        titleEl.textContent = item.title;
        headLine.appendChild(titleEl);

        if (item.tag) {
          const tag = document.createElement('span');
          tag.className = 'detail-row-tag';
          tag.textContent = item.tag;
          headLine.appendChild(tag);
        }

        if (item.visibilityTag) {
          const vis = document.createElement('span');
          vis.className = `detail-row-vis is-${item.visibility || 'unlisted'}`;
          vis.textContent = item.visibilityTag;
          headLine.appendChild(vis);
        }

        const metaEl = document.createElement('span');
        metaEl.className = 'detail-row-meta';
        metaEl.textContent = item.meta;

        textWrap.append(headLine, metaEl);
        left.append(idxBadge, textWrap);

        const right = document.createElement('span');
        right.className = 'detail-row-right';

        const isClassPost = item.ref?.type === 'class_post';
        if (!isClassPost) {
          const rCount = Number(item.ratingCount || 0);
          const hasRating = rCount > 0 && item.ratingAvg != null && Number.isFinite(Number(item.ratingAvg));
          const ratingBox = document.createElement('span');
          ratingBox.className = `detail-row-rating${hasRating ? ' has-rating' : ' is-empty'}`;
          ratingBox.title = hasRating
            ? `${Number(item.ratingAvg).toFixed(1)}/5 sao (${rCount} đánh giá)`
            : 'Chưa có đánh giá';

          const starIcon = document.createElement('span');
          starIcon.className = 'detail-row-star';
          starIcon.innerHTML = STAR_SVG;
          ratingBox.appendChild(starIcon);

          if (hasRating) {
            const valEl = document.createElement('span');
            valEl.className = 'detail-row-rating-val';
            valEl.textContent = Number(item.ratingAvg).toFixed(1);
            const cntEl = document.createElement('span');
            cntEl.className = 'detail-row-rating-cnt';
            cntEl.textContent = `(${rCount})`;
            ratingBox.append(valEl, cntEl);
          } else {
            const emptyEl = document.createElement('span');
            emptyEl.className = 'detail-row-rating-empty';
            emptyEl.textContent = 'Chưa có';
            ratingBox.appendChild(emptyEl);
          }

          right.appendChild(ratingBox);

          const go = document.createElement('span');
          go.className = 'detail-row-go is-chev';
          go.innerHTML = CHEV_SVG;
          right.appendChild(go);
        } else {
          const go = document.createElement('span');
          go.className = 'detail-row-go';
          go.textContent = item.action || 'Mở xem →';
          right.appendChild(go);
        }

        row.append(left, right);

        row.addEventListener('click', () => {
          onItemSelect?.({
            subject: currentSubject,
            section: currentSection,
            source: currentSource,
            item,
          });
        });

        listEl.appendChild(row);

        if (allowRowAnim && n < 10) {
          global.gsap.fromTo(
            row,
            { y: 8, opacity: 0 },
            { y: 0, opacity: 1, duration: 0.30, delay: Math.min(n, 8) * 0.025, ease: 'appleSpring', overwrite: 'auto' }
          );
        }
      });
    }

    function computeSourceEligibility() {
      const scope = typeof getScopeInfo === 'function' ? getScopeInfo() : null;
      const eligible = Boolean(scope && scope.key === 'lop' && scope.classInfo);
      return {
        eligible,
        classInfo: eligible ? scope.classInfo : null,
      };
    }

    function open(subjectName, sectionKey, triggerEl) {
      const info = subjects[subjectName];
      const sec = sections.find((s) => s.key === sectionKey);
      if (!info || !sec) return;

      const isReduced = Boolean(global.UIMotion?.isReduced);

      // Nếu đang thu lại chính mục này -> bắt nhịp đảo chiều mở lại mượt tại chỗ
      if (
        global.gsap &&
        !isReduced &&
        isOpen &&
        activeTl &&
        isClosing &&
        currentSubject === subjectName &&
        currentSection === sectionKey
      ) {
        isClosing = false;
        overlayEl.classList.remove('is-closing');
        overlayEl.style.pointerEvents = '';
        if (savedSyncModalStateFn) syncModalStateFn = savedSyncModalStateFn;
        const listWrapExisting = activePanelEl?.querySelector('.detail-list-wrap');
        const listElExisting = activePanelEl?.querySelector('.detail-list');
        if (!lenisCtrl && listWrapExisting && listElExisting) {
          lenisCtrl = attachSmoothScroll(listWrapExisting, listElExisting);
        }
        notifyOpenChange(true, { subject: subjectName, section: sectionKey });
        if (activeTl._origin === 'open') activeTl.play();
        else activeTl.reverse();
        activePanelEl?.querySelector('#detailCloseBtn')?.focus({ preventScroll: true });
        return;
      }

      // Dọn sạch hoàn toàn timeline/trạng thái cũ (tránh race condition khi mở mục mới giữa lúc đang đóng)
      if (isOpen || activeTl) {
        finishCloseState();
      } else {
        destroyLenis();
        restoreAnchorCard();
      }

      currentSubject = subjectName;
      currentSection = sectionKey;
      currentSource = 'community';
      isOpen = true;
      isClosing = false;

      const anchorCard = getAnchorElement?.(sectionKey) || triggerEl || null;
      activeAnchorEl = anchorCard;
      const compact = readCompactSpec(activeAnchorEl);

      overlayEl.replaceChildren();
      overlayEl.classList.remove('is-closing');
      overlayEl.style.pointerEvents = '';
      overlayEl.style.backgroundColor = '';
      overlayEl.style.backdropFilter = '';
      overlayEl.style.webkitBackdropFilter = '';
      overlayEl.hidden = false;

      const backdrop = document.createElement('div');
      backdrop.className = 'detail-backdrop';
      backdrop.setAttribute('aria-hidden', 'true');

      const panel = document.createElement('section');
      panel.className = 'detail-panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-modal', 'true');
      panel.setAttribute('aria-labelledby', 'detailTitle');
      applyPanelTheme(panel, info);

      const top = document.createElement('div');
      top.className = 'detail-top';

      const heading = document.createElement('div');
      heading.className = 'detail-heading';

      const pills = document.createElement('div');
      pills.className = 'detail-pills';

      const subPill = document.createElement('span');
      subPill.className = 'detail-subject-pill';
      subPill.textContent = info.fullName || subjectName;

      const countPill = document.createElement('span');
      countPill.className = 'detail-count-pill';

      const sourceSep = document.createElement('span');
      sourceSep.className = 'detail-source-sep';
      sourceSep.setAttribute('aria-hidden', 'true');
      sourceSep.hidden = true;

      const sourceSwitch = document.createElement('div');
      sourceSwitch.className = 'detail-source-switch';
      sourceSwitch.setAttribute('role', 'tablist');
      sourceSwitch.setAttribute('aria-label', 'Chọn nguồn nội dung');
      sourceSwitch.style.setProperty('--source-idx', '0');
      sourceSwitch.hidden = true;

      const sourceThumb = document.createElement('span');
      sourceThumb.className = 'detail-source-thumb';
      sourceThumb.setAttribute('aria-hidden', 'true');

      const communityBtn = document.createElement('button');
      communityBtn.type = 'button';
      communityBtn.className = 'detail-source-btn is-active';
      communityBtn.dataset.source = 'community';
      communityBtn.setAttribute('role', 'tab');
      communityBtn.setAttribute('aria-selected', 'true');
      const communityLabel = document.createElement('span');
      communityLabel.className = 'detail-source-label';
      communityLabel.textContent = 'Chung';
      const communityCount = document.createElement('span');
      communityCount.className = 'detail-source-count';
      communityCount.textContent = '0';
      communityBtn.append(communityLabel, communityCount);

      const teacherBtn = document.createElement('button');
      teacherBtn.type = 'button';
      teacherBtn.className = 'detail-source-btn';
      teacherBtn.dataset.source = 'teacher';
      teacherBtn.setAttribute('role', 'tab');
      teacherBtn.setAttribute('aria-selected', 'false');
      const teacherLabel = document.createElement('span');
      teacherLabel.className = 'detail-source-label';
      teacherLabel.textContent = 'Lớp học';
      const teacherCount = document.createElement('span');
      teacherCount.className = 'detail-source-count';
      teacherCount.textContent = '0';
      teacherBtn.append(teacherLabel, teacherCount);

      sourceSwitch.append(sourceThumb, communityBtn, teacherBtn);
      pills.append(subPill, countPill, sourceSep, sourceSwitch);

      const h2 = document.createElement('h2');
      h2.id = 'detailTitle';
      h2.textContent = sec.title;

      const desc = document.createElement('p');
      desc.className = 'detail-desc';
      desc.textContent = sec.modalDesc || sec.desc;

      heading.append(h2, desc);

      const topRow = document.createElement('div');
      topRow.className = 'detail-top-row';

      const quickActions = document.createElement('div');
      quickActions.className = 'detail-quick-actions';
      quickActions.hidden = true;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.id = 'detailCloseBtn';
      closeBtn.className = 'detail-close';
      closeBtn.setAttribute('aria-label', 'Đóng bảng chi tiết');
      closeBtn.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
        <path d="M18 6L6 18M6 6l12 12"/>
      </svg>`;
      closeBtn.addEventListener('click', () => close());

      topRow.append(pills, closeBtn);
      top.append(topRow, heading, quickActions);
      panel.appendChild(top);

      // Nhóm phần mở rộng (thanh công cụ + danh sách) vào .detail-extra để đóng/mở nội dung mượt
      const extra = document.createElement('div');
      extra.className = 'detail-extra';

      const toolbar = document.createElement('div');
      toolbar.className = 'detail-toolbar';

      const search = document.createElement('input');
      search.type = 'search';
      search.id = 'detailSearch';
      search.className = 'detail-search';
      search.placeholder = `Tìm trong ${sec.title.toLowerCase()}...`;
      search.autocomplete = 'off';

      const uploadBtn = document.createElement('button');
      uploadBtn.type = 'button';
      uploadBtn.className = 'detail-upload-btn';

      const uploadIcon = document.createElement('span');
      uploadIcon.className = 'detail-upload-icon';
      uploadIcon.setAttribute('aria-hidden', 'true');
      uploadIcon.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;

      const uploadText = document.createElement('span');
      uploadText.textContent = (sec.uploadLabel || '+ Đăng tải lên').replace(/^\+\s*/, '');

      uploadBtn.append(uploadIcon, uploadText);
      uploadBtn.addEventListener('click', () => {
        onUploadClick?.({
          subject: subjectName,
          section: sectionKey,
          sectionTitle: sec.title,
          source: currentSource,
        });
      });

      toolbar.append(search, uploadBtn);
      extra.appendChild(toolbar);

      const listSection = document.createElement('div');
      listSection.className = 'detail-list-section';

      const listWrap = document.createElement('div');
      listWrap.className = 'detail-list-wrap';
      listWrap.setAttribute('data-lenis-prevent', '');

      const listEl = document.createElement('div');
      listEl.className = 'detail-list';

      listWrap.appendChild(listEl);
      listSection.append(listWrap);
      extra.appendChild(listSection);

      const morphBorder = document.createElement('div');
      morphBorder.className = 'detail-morph-border';
      morphBorder.setAttribute('aria-hidden', 'true');
      morphBorder.hidden = true;
      applyPanelTheme(morphBorder, info);

      panel.appendChild(extra);
      overlayEl.append(backdrop, panel, morphBorder);

      activePanelEl = panel;
      activeBackdropEl = backdrop;
      activeMorphBorderEl = morphBorder;

      function getTargetDescText() {
        return currentSource === 'teacher'
          ? (sec.teacherDesc || sec.desc)
          : (sec.modalDesc || sec.desc);
      }

      function applySourceState(animateSwitch = false) {
        const { eligible, classInfo } = computeSourceEligibility(subjectName);
        if (!eligible && currentSource !== 'community') {
          currentSource = 'community';
        }

        const commItems = getSectionItems(subjectName, sectionKey, { source: 'community', classInfo });
        const teachItems = eligible ? getSectionItems(subjectName, sectionKey, { source: 'teacher', classInfo }) : [];
        currentItems = currentSource === 'teacher' ? teachItems : commItems;

        const headerActions = global.StudyData?.getSectionHeaderActions?.(subjectName, sectionKey, {
          source: currentSource,
          classInfo,
        }) || [];
        renderQuickActions(quickActions, headerActions, (act) => {
          onItemSelect?.({
            subject: subjectName,
            section: sectionKey,
            source: currentSource,
            item: act,
          });
        });

        countPill.hidden = eligible;
        countPill.textContent = `${commItems.length} mục`;

        sourceSep.hidden = !eligible;
        sourceSwitch.hidden = !eligible;
        if (eligible) {
          const idx = currentSource === 'teacher' ? 1 : 0;
          sourceSwitch.style.setProperty('--source-idx', String(idx));
          const isComm = idx === 0;
          communityBtn.classList.toggle('is-active', isComm);
          communityBtn.setAttribute('aria-selected', String(isComm));
          communityBtn.tabIndex = isComm ? 0 : -1;
          teacherBtn.classList.toggle('is-active', !isComm);
          teacherBtn.setAttribute('aria-selected', String(!isComm));
          teacherBtn.tabIndex = !isComm ? 0 : -1;
          communityCount.textContent = String(commItems.length);
          teacherCount.textContent = String(teachItems.length);
        }

        if (!panel.classList.contains('is-morphing')) {
          desc.textContent = getTargetDescText();
        }

        search.placeholder = currentSource === 'teacher'
          ? `Tìm ${sec.title.toLowerCase()} của lớp học...`
          : `Tìm trong ${sec.title.toLowerCase()}...`;

        if (currentSource === 'teacher') {
          const canManage = Boolean(canManageTeacherContent?.(classInfo, subjectName, getCurrentUser?.()));
          uploadBtn.hidden = !canManage;
          uploadText.textContent = (sec.teacherUploadLabel || '+ Giao bài').replace(/^\+\s*/, '');
        } else {
          uploadBtn.hidden = false;
          uploadText.textContent = (sec.uploadLabel || '+ Đăng tải lên').replace(/^\+\s*/, '');
        }

        lenisCtrl?.instance?.scrollTo?.(0, { immediate: true });
        listWrap.scrollTop = 0;
        renderRows(listEl, sec, currentItems, search.value, currentSource, !animateSwitch);

        if (animateSwitch && global.gsap && !global.UIMotion?.isReduced) {
          global.gsap.killTweensOf(listEl);
          global.gsap.fromTo(
            listEl,
            { opacity: 0, y: 6 },
            { opacity: 1, y: 0, duration: 0.22, ease: 'appleSpring', clearProps: 'transform,opacity' }
          );
        }

        if (!panel.classList.contains('is-morphing')) {
          measurePanelMorphRest(panel);
        }
      }

      function selectSource(nextSource) {
        if (nextSource !== 'community' && nextSource !== 'teacher') return;
        if (nextSource === currentSource || !isOpen || isClosing) return;
        currentSource = nextSource;
        search.value = '';
        applySourceState(true);
      }

      communityBtn.addEventListener('click', () => selectSource('community'));
      teacherBtn.addEventListener('click', () => selectSource('teacher'));
      sourceSwitch.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const next = currentSource === 'community' ? 'teacher' : 'community';
        selectSource(next);
        (next === 'teacher' ? teacherBtn : communityBtn).focus();
      });

      syncModalStateFn = () => {
        if (isOpen && !isClosing) applySourceState(false);
      };
      savedSyncModalStateFn = syncModalStateFn;

      applySourceState(false);
      lenisCtrl = attachSmoothScroll(listWrap, listEl);

      search.addEventListener('input', () => {
        renderRows(listEl, sec, currentItems, search.value, currentSource, false);
      });

      // Đo kích thước đích nghỉ ở giữa màn hình của bảng lớn
      const targetRect = panel.getBoundingClientRect();
      measurePanelMorphRest(panel, targetRect);

      if (activeAnchorEl) activeAnchorEl.style.visibility = 'hidden';

      if (global.gsap && !isReduced && compact) {
        const useMorphBorder = Boolean(activeMorphBorderEl && panel._morphRest?.isBorderless);
        panel.classList.add('is-morphing');
        if (useMorphBorder) {
          activeMorphBorderEl.hidden = false;
          activeMorphBorderEl.style.opacity = '1';
        }
        setupMorphChrome(panel, compact, targetRect);
        applyMorphFrame(panel, compact, targetRect, 0, false);
        backdrop.style.opacity = '0';

        const morphState = { t: 0 };
        const tl = global.gsap.timeline({
          onComplete: () => {
            desc.textContent = getTargetDescText();
            finishOpenState();
          },
          onReverseComplete: () => finishCloseState(),
        });
        tl._origin = 'open';
        activeTl = tl;

        tl.fromTo(
          backdrop,
          { opacity: 0 },
          { opacity: 1, duration: 0.30, ease: 'power2.out' },
          0
        );

        if (useMorphBorder) {
          // Giữ viền thẻ suốt lúc bung rồi mờ dần ở chặng cuối trước khi chạm full màn không viền
          tl.fromTo(
            activeMorphBorderEl,
            { opacity: 1 },
            { opacity: 0, duration: 0.16, ease: 'power2.out' },
            0.24
          );
        }

        tl.to(
          morphState,
          {
            t: 1,
            duration: 0.42,
            ease: 'appleSpring',
            onUpdate: () => applyMorphFrame(panel, compact, targetRect, morphState.t, isClosing),
          },
          0
        );
      } else {
        backdrop.style.opacity = '1';
      }

      notifyOpenChange(true, { subject: subjectName, section: sectionKey });
      closeBtn.focus({ preventScroll: true });
    }

    function close(immediate = false) {
      if (!isOpen) return;

      // Luôn cho phép đóng ngay lập tức kể cả khi isClosing === true (vd. bấm Quay về / đăng xuất / xóa môn giữa nhịp đóng)
      if (immediate) {
        finishCloseState();
        return;
      }

      if (isClosing) return;

      syncModalStateFn = null;
      destroyLenis();

      if (activeAnchorEl && !activeAnchorEl.isConnected && currentSection) {
        rebindAnchor();
      }

      const isReduced = Boolean(global.UIMotion?.isReduced);
      if (!global.gsap || isReduced || !activeAnchorEl || !activePanelEl) {
        finishCloseState();
        return;
      }

      // Đang mở dở mà bấm đóng -> đảo ngược trực tiếp timeline hiện tại (không giật, không xung đột)
      if (activeTl) {
        isClosing = true;
        overlayEl.classList.add('is-closing');
        overlayEl.style.pointerEvents = 'none';
        notifyOpenChange(false);
        if (activeTl._origin === 'open') activeTl.reverse();
        else activeTl.play();
        return;
      }

      const panel = activePanelEl;
      const backdrop = activeBackdropEl;
      const sec = sections.find((s) => s.key === currentSection);
      const startRect = panel.getBoundingClientRect();
      const compact = readCompactSpec(activeAnchorEl);
      if (!compact) {
        finishCloseState();
        return;
      }

      isClosing = true;
      overlayEl.classList.add('is-closing');
      overlayEl.style.pointerEvents = 'none';
      notifyOpenChange(false);

      const h2 = panel.querySelector('#detailTitle');
      const desc = panel.querySelector('.detail-desc');
      if (sec && h2 && desc) {
        h2.textContent = sec.title;
        desc.textContent = sec.desc;
      }

      measurePanelMorphRest(panel, startRect);
      const rest = panel._morphRest;
      if (!rest) {
        finishCloseState();
        return;
      }

      global.gsap.killTweensOf(
        [overlayEl, backdrop, panel, activeMorphBorderEl, rest.h2, rest.desc, rest.pills, rest.closeBtn, rest.quickActions, rest.extra].filter(Boolean)
      );

      const useMorphBorder = Boolean(activeMorphBorderEl && rest.isBorderless);
      panel.classList.add('is-morphing');
      if (useMorphBorder) {
        activeMorphBorderEl.hidden = false;
        activeMorphBorderEl.style.opacity = '0';
      } else if (activeMorphBorderEl) {
        activeMorphBorderEl.hidden = true;
      }
      setupMorphChrome(panel, compact, startRect);
      applyMorphFrame(panel, compact, startRect, 1, false);

      const morphState = { t: 1 };
      const tl = global.gsap.timeline({
        onComplete: () => finishCloseState(),
        onReverseComplete: () => {
          if (sec && desc) {
            desc.textContent = currentSource === 'teacher'
              ? (sec.teacherDesc || sec.desc)
              : (sec.modalDesc || sec.desc);
          }
          finishOpenState();
        },
      });
      tl._origin = 'close';
      activeTl = tl;

      if (backdrop) {
        tl.to(backdrop, { opacity: 0, duration: 0.28, ease: 'power2.out' }, 0);
      }

      if (useMorphBorder) {
        // Hiện viền lên full 100% trong 1/4 đầu nhịp thu (85ms / 340ms) để đáp khớp lên thẻ không giật viền
        tl.fromTo(
          activeMorphBorderEl,
          { opacity: 0 },
          { opacity: 1, duration: 0.085, ease: 'power2.out' },
          0
        );
      }

      tl.to(
        morphState,
        {
          t: 0,
          duration: 0.34,
          ease: 'appleSpring',
          onUpdate: () => applyMorphFrame(panel, compact, startRect, morphState.t, isClosing),
        },
        0
      );
    }

    overlayEl.addEventListener('click', (e) => {
      if (e.target === overlayEl) close();
    });

    global.addEventListener('knowverse:class-assignments-changed', () => {
      syncModalStateFn?.();
    });
    global.addEventListener('knowverse:scopechange', () => {
      syncModalStateFn?.();
    });

    let resizeRaf = 0;
    const onViewportResize = () => {
      if (!isOpen || resizeRaf) return;
      resizeRaf = requestAnimationFrame(() => {
        resizeRaf = 0;
        if (!isOpen) return;
        if (activeTl) {
          if (isClosing) {
            finishCloseState();
          } else {
            activeTl.kill();
            finishOpenState();
          }
        }
        if (isOpen && !isClosing && activePanelEl) {
          measurePanelMorphRest(activePanelEl);
        }
      });
    };
    global.addEventListener('resize', onViewportResize, { passive: true });
    global.addEventListener('orientationchange', onViewportResize, { passive: true });

    function refreshTheme(subjectName) {
      if (!isOpen || !currentSubject) return;
      if (subjectName && subjectName !== currentSubject) return;
      const info = subjects[currentSubject];
      if (activePanelEl && info) {
        applyPanelTheme(activePanelEl, info);
      }
      if (activeMorphBorderEl && info) {
        applyPanelTheme(activeMorphBorderEl, info);
      }
    }

    function rebindAnchor() {
      if (!isOpen || isClosing || !currentSection) return;
      const nextAnchor = getAnchorElement?.(currentSection) || null;
      activeAnchorEl = nextAnchor;
      if (activeAnchorEl) {
        activeAnchorEl.style.visibility = 'hidden';
      }
    }

    return {
      open,
      close,
      refreshTheme,
      rebindAnchor,
      refreshContent: () => syncModalStateFn?.(),
      get isOpen() { return isOpen; },
    };
  }

  global.UIDetailModal = { createDetailModal };
})(window);
