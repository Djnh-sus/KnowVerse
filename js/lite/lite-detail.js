/**
 * js/lite/lite-detail.js
 * Bảng phóng to danh sách chi tiết (#liteDetailOverlay) cho 3 phân hệ ở Giao diện Nhẹ:
 * - Bố cục 2 hàng .lite-detail-top đúng chuẩn HEAD (nhãn môn + đếm / chuyển nguồn Chung|Lớp học + nút X tròn 38px;
 *   tiêu đề 22–27px; cụm nút tác vụ nhanh 34px; thanh tìm kiếm 44px + nút đăng tải 44px; khung cuộn viền nét đứt 1px).
 * - Biến hình đặc liên tục GPU (opacity = 1) qua module window.LiteDetailMorph + cuộn mượt Lenis.
 */
(function (global) {
  'use strict';

  const st = () => global.LiteState;
  const sd = () => global.StudyData || {};
  const ui = () => global.LiteIcons?.ui || {};
  const fx = () => global.LiteMotionFX;
  const morph = () => global.LiteDetailMorph;

  let detailOpen = false;
  let detailClosing = false;
  let detailSubject = null;
  let detailSection = null;
  let detailSource = 'community';
  let activeSectionCardEl = null;
  let onRequestClose = null;

  function findSection(secKey) {
    const sections = sd().SUBJECT_SECTIONS || [];
    return sections.find((s) => s.key === secKey) || null;
  }

  function computeSourceEligibility() {
    const scopeInfo = global.LiteHeader?.getSearchScopeInfo?.();
    const eligible = Boolean(scopeInfo && scopeInfo.key === 'lop' && scopeInfo.classInfo);
    return {
      eligible,
      classInfo: eligible ? scopeInfo.classInfo : null,
    };
  }

  function restoreActiveSectionCard() {
    if (!activeSectionCardEl) return;
    fx()?.resetCardTransforms?.(activeSectionCardEl);
    activeSectionCardEl.style.visibility = '';
    activeSectionCardEl = null;
  }

  function finishDetailOpenState(overlayEl) {
    morph()?.clearMorphStyles?.(overlayEl);
    detailClosing = false;
  }

  function finishDetailCloseState(overlayEl) {
    fx()?.destroyDetailLenis?.();
    morph()?.killTimeline?.();
    detailOpen = false;
    detailClosing = false;
    detailSubject = null;
    detailSection = null;
    detailSource = 'community';
    document.body.classList.remove('detail-open');
    restoreActiveSectionCard();
    morph()?.resetSubjectStageItems?.();

    if (overlayEl) {
      const backdropEl = st().qs('.lite-detail-backdrop', overlayEl);
      if (global.gsap) {
        global.gsap.killTweensOf(backdropEl ? [overlayEl, backdropEl] : overlayEl);
        global.gsap.set(overlayEl, { clearProps: 'opacity' });
      }
      overlayEl.hidden = true;
      overlayEl.style.backgroundColor = '';
      overlayEl.style.pointerEvents = '';
      overlayEl.replaceChildren();
    }
    st().unlockScroll();
  }

  function createSourceButton(key, label, isActive, onSelect) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `lite-source-btn${isActive ? ' is-active' : ''}`;
    btn.dataset.source = key;
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(isActive));
    btn.tabIndex = isActive ? 0 : -1;

    const lbl = document.createElement('span');
    lbl.className = 'lite-source-label';
    lbl.textContent = label;

    const cnt = document.createElement('span');
    cnt.className = 'lite-source-count';
    cnt.textContent = '0';

    btn.append(lbl, cnt);
    btn.addEventListener('click', () => onSelect(key));
    return btn;
  }

  function createEmptyElement(itemsCount, sec, source) {
    const empty = document.createElement('div');
    empty.className = 'lite-empty';

    const emptyIcon = document.createElement('span');
    emptyIcon.className = 'lite-empty-icon';
    emptyIcon.setAttribute('aria-hidden', 'true');
    emptyIcon.innerHTML = sec.iconSvg || '';

    const emptyText = document.createElement('p');
    emptyText.className = 'lite-empty-text';
    emptyText.textContent =
      itemsCount === 0
        ? (source === 'teacher' ? 'Chưa có nội dung lớp học nào ở mục này.' : 'Chưa có nội dung nào.')
        : 'Không tìm thấy nội dung phù hợp.';

    empty.append(emptyIcon, emptyText);
    return empty;
  }

  const ROW_STAR_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">' +
    '<path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"/>' +
    '</svg>';
  const ROW_CHEV_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M9 6l6 6-6 6"/>' +
    '</svg>';

  function createRowElement(item, index, subjectName, sec, source, animateRows) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'lite-row';

    const left = document.createElement('span');
    left.className = 'lite-row-left';

    const idxBadge = document.createElement('span');
    idxBadge.className = 'lite-row-idx';
    idxBadge.setAttribute('aria-hidden', 'true');
    const seed = item.iconSeed ?? item.ref?.contributionId ?? item.ref?.postId ?? item.index ?? index;
    const iconSvg = sd().getSubjectItemIconSvg?.(subjectName, seed);
    if (iconSvg) {
      idxBadge.innerHTML = iconSvg;
    } else {
      idxBadge.textContent = String(item.index != null ? item.index : index + 1);
    }

    const textWrap = document.createElement('span');
    textWrap.className = 'lite-row-text';

    const headLine = document.createElement('span');
    headLine.className = 'lite-row-head';

    const titleEl = document.createElement('span');
    titleEl.className = 'lite-row-title';
    titleEl.textContent = item.title || '';
    headLine.appendChild(titleEl);

    if (item.tag) {
      const tag = document.createElement('span');
      tag.className = 'lite-row-tag';
      tag.textContent = item.tag;
      headLine.appendChild(tag);
    }

    if (item.visibilityTag) {
      const vis = document.createElement('span');
      vis.className = `lite-row-vis is-${item.visibility || 'unlisted'}`;
      vis.textContent = item.visibilityTag;
      headLine.appendChild(vis);
    }

    const metaEl = document.createElement('span');
    metaEl.className = 'lite-row-meta';
    metaEl.textContent = item.meta || '';

    textWrap.append(headLine, metaEl);
    left.append(idxBadge, textWrap);

    const right = document.createElement('span');
    right.className = 'lite-row-right';

    let go = null;
    const isClassPost = item.ref?.type === 'class_post';
    if (!isClassPost) {
      const rCount = Number(item.ratingCount || 0);
      const hasRating = rCount > 0 && item.ratingAvg != null && Number.isFinite(Number(item.ratingAvg));
      const ratingBox = document.createElement('span');
      ratingBox.className = `lite-row-rating${hasRating ? ' has-rating' : ' is-empty'}`;
      ratingBox.title = hasRating
        ? `${Number(item.ratingAvg).toFixed(1)}/5 sao (${rCount} đánh giá)`
        : 'Chưa có đánh giá';

      const starIcon = document.createElement('span');
      starIcon.className = 'lite-row-star';
      starIcon.innerHTML = ROW_STAR_SVG;
      ratingBox.appendChild(starIcon);

      if (hasRating) {
        const valEl = document.createElement('span');
        valEl.className = 'lite-row-rating-val';
        valEl.textContent = Number(item.ratingAvg).toFixed(1);
        const cntEl = document.createElement('span');
        cntEl.className = 'lite-row-rating-cnt';
        cntEl.textContent = `(${rCount})`;
        ratingBox.append(valEl, cntEl);
      } else {
        const emptyEl = document.createElement('span');
        emptyEl.className = 'lite-row-rating-empty';
        emptyEl.textContent = 'Chưa có';
        ratingBox.appendChild(emptyEl);
      }

      right.appendChild(ratingBox);

      go = document.createElement('span');
      go.className = 'lite-row-go is-chev';
      go.innerHTML = ROW_CHEV_SVG;
      right.appendChild(go);
    } else {
      go = document.createElement('span');
      go.className = 'lite-row-go';
      go.textContent = item.action || 'Mở xem →';
      right.appendChild(go);
    }

    row.append(left, right);
    row.addEventListener('click', () => {
      if (global.KV_CONTENT?.handleItemSelect) {
        global.KV_CONTENT.handleItemSelect({
          subject: subjectName,
          section: sec.key,
          source,
          item,
        });
        return;
      }
      st().toast('Nội dung này tạm thời chưa khả dụng, thử lại sau.');
    });

    fx()?.bindRowHover?.(row, idxBadge, go);

    if (animateRows && global.gsap && !st().isReduced() && index < 10) {
      global.gsap.fromTo(
        row,
        { y: 10, autoAlpha: 0 },
        {
          y: 0,
          autoAlpha: 1,
          duration: 0.34,
          delay: Math.min(index, 8) * 0.03,
          ease: 'appleSpring',
          overwrite: 'auto',
          clearProps: 'transform,opacity,visibility',
        }
      );
    }
    return row;
  }

  function renderDetailRows(listEl, subjectName, sec, items, query, animateRows, source) {
    const q = String(query || '').trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (it) =>
            String(it.title || '').toLowerCase().includes(q) ||
            (it.meta && String(it.meta).toLowerCase().includes(q))
        )
      : items;

    if (!filtered.length) {
      listEl.replaceChildren(createEmptyElement(items.length, sec, source));
      return;
    }

    const rows = filtered.map((item, idx) =>
      createRowElement(item, idx, subjectName, sec, source, animateRows)
    );
    listEl.replaceChildren(...rows);
  }

  function renderQuickActions(hostEl, subjectName, sec, actions, source) {
    if (!hostEl) return;
    hostEl.style.opacity = '';
    const list = Array.isArray(actions) ? actions : [];
    hostEl.hidden = list.length === 0;
    if (!list.length) {
      hostEl.replaceChildren();
      return;
    }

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

    const nodes = list.map((act) => {
      if (act && act.layout === 'expandable-card' && Array.isArray(act.parts) && act.parts.length > 0) {
        const card = document.createElement('div');
        card.className = 'lite-bank-card';
        const bodyId = `liteBankBody-${act.key || 'main'}`;

        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'lite-bank-toggle';
        toggleBtn.setAttribute('aria-expanded', 'false');
        toggleBtn.setAttribute('aria-controls', bodyId);

        const left = document.createElement('span');
        left.className = 'lite-bank-toggle-left';
        const headIc = document.createElement('span');
        headIc.className = 'lite-bank-icon';
        headIc.setAttribute('aria-hidden', 'true');
        headIc.appendChild(makeSvg(iconPathsFor('stack'), 1.85));
        const headTxt = document.createElement('span');
        headTxt.className = 'lite-bank-title';
        headTxt.textContent = act.label || 'Ngân hàng đề & Ôn câu sai';
        left.append(headIc, headTxt);

        const chev = document.createElement('span');
        chev.className = 'lite-bank-chev';
        chev.setAttribute('aria-hidden', 'true');
        chev.appendChild(makeSvg(['M6 9l6 6 6-6'], 2.1));

        toggleBtn.append(left, chev);

        const bodyWrap = document.createElement('div');
        bodyWrap.className = 'lite-bank-body';
        bodyWrap.id = bodyId;
        bodyWrap.setAttribute('aria-hidden', 'true');

        const bodyInner = document.createElement('div');
        bodyInner.className = 'lite-bank-body-inner';

        const partsGrid = document.createElement('div');
        partsGrid.className = 'lite-bank-parts';

        const partBtns = [];
        for (const part of act.parts) {
          const pBtn = document.createElement('button');
          pBtn.type = 'button';
          pBtn.className = `lite-bank-part${part.key === 'wrong' ? ' is-wrong' : ' is-bank'}`;
          pBtn.tabIndex = -1;

          const pIc = document.createElement('span');
          pIc.className = 'lite-bank-part-icon';
          pIc.setAttribute('aria-hidden', 'true');
          pIc.appendChild(makeSvg(iconPathsFor(part.icon || part.key), 1.9));

          const pText = document.createElement('span');
          pText.className = 'lite-bank-part-text';
          const pTitle = document.createElement('span');
          pTitle.className = 'lite-bank-part-title';
          pTitle.textContent = part.label || '';
          pText.appendChild(pTitle);
          if (part.subLabel) {
            const pSub = document.createElement('span');
            pSub.className = 'lite-bank-part-sub';
            pSub.textContent = part.subLabel;
            pText.appendChild(pSub);
          }

          const pGo = document.createElement('span');
          pGo.className = 'lite-bank-part-go';
          pGo.setAttribute('aria-hidden', 'true');
          pGo.appendChild(makeSvg(['M9 6l6 6-6 6'], 2.1));

          pBtn.append(pIc, pText, pGo);
          pBtn.addEventListener('click', () => {
            global.KV_CONTENT?.handleItemSelect?.({
              subject: subjectName,
              section: sec.key,
              source,
              item: part,
            });
          });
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
        return card;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lite-quick-btn lite-press';
      btn.title = act.title || act.label || '';

      const ic = document.createElement('span');
      ic.className = 'lite-quick-icon';
      ic.setAttribute('aria-hidden', 'true');
      ic.textContent = act.icon || '★';

      const lbl = document.createElement('span');
      lbl.className = 'lite-quick-label';
      lbl.textContent = act.label || act.title || '';

      btn.append(ic, lbl);
      btn.addEventListener('click', () => {
        global.KV_CONTENT?.handleItemSelect?.({
          subject: subjectName,
          section: sec.key,
          source,
          item: act,
        });
      });
      return btn;
    });
    hostEl.replaceChildren(...nodes);
  }

  function configureUploadButton(uploadBtn, subjectName, sec, classInfo) {
    if (!uploadBtn) return;
    const txtEl = uploadBtn.querySelector('span:last-child');
    const stateUser = st().state.user;
    const curUser = global.KV_ME || global.KnowVersePortal?.currentUser || (stateUser ? { name: stateUser, role: 'user' } : null);

    if (detailSource === 'teacher') {
      const canManage = Boolean(sd().canManageTeacherContent?.(classInfo, subjectName, curUser));
      uploadBtn.hidden = !canManage;
      if (txtEl) txtEl.textContent = (sec.teacherUploadLabel || '+ Giao bài').replace(/^\+\s*/, '');
      uploadBtn.onclick = () => {
        if (global.KV_CONTENT?.handleUploadClick) {
          global.KV_CONTENT.handleUploadClick({
            subject: subjectName,
            section: sec.key,
            sectionTitle: sec.title,
            source: 'teacher',
          });
          return;
        }
        st().toast('Tính năng giao bài tạm thời chưa khả dụng, thử lại sau.');
      };
    } else {
      uploadBtn.hidden = false;
      if (txtEl) txtEl.textContent = (sec.uploadLabel || '+ Đăng tải').replace(/^\+\s*/, '');
      uploadBtn.onclick = () => {
        if (global.KV_CONTENT?.handleUploadClick) {
          global.KV_CONTENT.handleUploadClick({
            subject: subjectName,
            section: sec.key,
            sectionTitle: sec.title,
            source: 'community',
          });
          return;
        }
        st().toast('Tính năng đăng bài tạm thời chưa khả dụng, thử lại sau.');
      };
    }
  }

  function applyModalSourceState(panel, subjectName, sec, animateSwitch) {
    if (!panel || !sec) return;
    const { qs } = st();
    const { eligible, classInfo } = computeSourceEligibility();
    if (!eligible && detailSource !== 'community') {
      detailSource = 'community';
    }

    const getter = sd().getSectionItems;
    const commItems = typeof getter === 'function' ? getter(subjectName, sec.key, { source: 'community', classInfo }) : [];
    const teachItems = eligible && typeof getter === 'function' ? getter(subjectName, sec.key, { source: 'teacher', classInfo }) : [];
    const activeItems = detailSource === 'teacher' ? teachItems : commItems;

    const headerActions = sd().getSectionHeaderActions?.(subjectName, sec.key, {
      source: detailSource,
      classInfo,
    }) || [];

    const info = sd().SUBJECTS?.[subjectName];
    const subPill = qs('.lite-pill-subject', panel);
    if (subPill) subPill.textContent = info?.fullName || subjectName;

    renderQuickActions(qs('.lite-quick-actions', panel), subjectName, sec, headerActions, detailSource);

    const countPill = qs('.lite-pill-count', panel);
    const sourceSep = qs('.lite-source-sep', panel);
    const sourceSwitch = qs('.lite-source-switch', panel);
    const commBtn = qs('.lite-source-btn[data-source="community"]', panel);
    const teachBtn = qs('.lite-source-btn[data-source="teacher"]', panel);
    const commCountEl = commBtn ? qs('.lite-source-count', commBtn) : null;
    const teachCountEl = teachBtn ? qs('.lite-source-count', teachBtn) : null;
    const h2 = qs('#liteDetailTitle', panel);
    const desc = qs('.lite-panel-desc', panel);
    const searchInput = qs('.lite-search-input', panel);
    const uploadBtn = qs('.lite-upload-btn', panel);
    const listWrap = qs('.lite-list-wrap', panel);
    const listEl = qs('.lite-list', panel);
    const morphIcon = qs('.lite-morph-sec-icon', panel);
    const morphCount = qs('.lite-morph-sec-side .lite-section-count', panel);

    if (countPill) {
      countPill.hidden = eligible;
      countPill.textContent = `${commItems.length} mục`;
    }
    if (sourceSep) sourceSep.hidden = !eligible;
    if (sourceSwitch) {
      sourceSwitch.hidden = !eligible;
      if (eligible) {
        const idx = detailSource === 'teacher' ? 1 : 0;
        sourceSwitch.style.setProperty('--source-idx', String(idx));
        const isComm = idx === 0;
        if (commBtn) {
          commBtn.classList.toggle('is-active', isComm);
          commBtn.setAttribute('aria-selected', String(isComm));
          commBtn.tabIndex = isComm ? 0 : -1;
        }
        if (teachBtn) {
          teachBtn.classList.toggle('is-active', !isComm);
          teachBtn.setAttribute('aria-selected', String(!isComm));
          teachBtn.tabIndex = !isComm ? 0 : -1;
        }
        if (commCountEl) commCountEl.textContent = String(commItems.length);
        if (teachCountEl) teachCountEl.textContent = String(teachItems.length);
      }
    }

    if (h2) h2.textContent = sec.title;
    if (desc && !panel.classList.contains('is-morphing')) {
      desc.textContent = detailSource === 'teacher' ? (sec.teacherDesc || sec.desc) : sec.desc;
    }
    if (morphIcon) morphIcon.innerHTML = sec.iconSvg || '';
    if (morphCount) morphCount.textContent = `${commItems.length} mục`;

    if (searchInput) {
      searchInput.placeholder =
        detailSource === 'teacher'
          ? `Tìm ${sec.title.toLowerCase()} của lớp học...`
          : `Tìm trong ${sec.title.toLowerCase()}...`;
      searchInput.oninput = () => {
        if (listEl) renderDetailRows(listEl, subjectName, sec, activeItems, searchInput.value, false, detailSource);
      };
    }

    configureUploadButton(uploadBtn, subjectName, sec, classInfo);

    if (listWrap && listEl) {
      fx()?.scrollDetailTop?.();
      listWrap.scrollTop = 0;
      renderDetailRows(listEl, subjectName, sec, activeItems, searchInput ? searchInput.value : '', !animateSwitch, detailSource);
      if (animateSwitch && global.gsap && !st().isReduced()) {
        global.gsap.killTweensOf(listEl);
        global.gsap.fromTo(
          listEl,
          { autoAlpha: 0, y: 6 },
          { autoAlpha: 1, y: 0, duration: 0.22, ease: 'appleSpring', clearProps: 'transform,opacity,visibility' }
        );
      }
    }

    if (!panel.classList.contains('is-morphing')) {
      morph()?.measurePanelMorphRest?.(panel);
    }
  }

  function buildPanelDom(overlayEl, subjectName, sec) {
    const info = sd().SUBJECTS?.[subjectName];
    const panel = document.createElement('section');
    panel.className = 'lite-detail-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', 'liteDetailTitle');
    global.LiteTheme?.applyCardVars?.(panel, subjectName);

    const top = document.createElement('div');
    top.className = 'lite-detail-top';

    const topRow = document.createElement('div');
    topRow.className = 'lite-detail-top-row';

    const pills = document.createElement('div');
    pills.className = 'lite-pills';

    const subPill = document.createElement('span');
    subPill.className = 'lite-pill-subject';
    subPill.textContent = info?.fullName || subjectName;

    const countPill = document.createElement('span');
    countPill.className = 'lite-pill-count';

    const sourceSep = document.createElement('span');
    sourceSep.className = 'lite-source-sep';
    sourceSep.setAttribute('aria-hidden', 'true');
    sourceSep.hidden = true;

    const sourceSwitch = document.createElement('div');
    sourceSwitch.className = 'lite-source-switch';
    sourceSwitch.setAttribute('role', 'tablist');
    sourceSwitch.setAttribute('aria-label', 'Chọn nguồn nội dung');
    sourceSwitch.style.setProperty('--source-idx', '0');
    sourceSwitch.hidden = true;

    const sourceThumb = document.createElement('span');
    sourceThumb.className = 'lite-source-thumb';
    sourceThumb.setAttribute('aria-hidden', 'true');

    const selectSource = (nextSource) => {
      if (nextSource !== 'community' && nextSource !== 'teacher') return;
      if (nextSource === detailSource || !detailOpen || detailClosing) return;
      detailSource = nextSource;
      searchInput.value = '';
      const activeSec = findSection(detailSection) || sec;
      applyModalSourceState(panel, detailSubject || subjectName, activeSec, true);
    };

    const commBtn = createSourceButton('community', 'Chung', true, selectSource);
    const teachBtn = createSourceButton('teacher', 'Lớp học', false, selectSource);
    sourceSwitch.append(sourceThumb, commBtn, teachBtn);
    sourceSwitch.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const next = detailSource === 'community' ? 'teacher' : 'community';
      selectSource(next);
      (next === 'teacher' ? teachBtn : commBtn).focus();
    });

    pills.append(subPill, countPill, sourceSep, sourceSwitch);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lite-detail-close';
    closeBtn.setAttribute('aria-label', 'Đóng bảng chi tiết');
    closeBtn.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>';
    closeBtn.addEventListener('click', () => onRequestClose?.());
    fx()?.bindCloseButtonHover?.(closeBtn);

    topRow.append(pills, closeBtn);

    const heading = document.createElement('div');
    heading.className = 'lite-detail-heading';

    const h2 = document.createElement('h2');
    h2.id = 'liteDetailTitle';
    h2.className = 'lite-panel-title';
    h2.textContent = sec.title;

    const desc = document.createElement('p');
    desc.className = 'lite-panel-desc';
    desc.textContent = sec.desc;

    heading.append(h2, desc);

    const quickActions = document.createElement('div');
    quickActions.className = 'lite-quick-actions';
    quickActions.hidden = true;

    top.append(topRow, heading, quickActions);

    const extra = document.createElement('div');
    extra.className = 'lite-detail-extra';

    const tools = document.createElement('div');
    tools.className = 'lite-panel-tools';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'lite-search';

    const searchIcon = document.createElement('span');
    searchIcon.className = 'lite-search-icon';
    searchIcon.setAttribute('aria-hidden', 'true');
    searchIcon.innerHTML = ui().search || '';

    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'lite-search-input';
    searchInput.placeholder = `Tìm trong ${sec.title.toLowerCase()}...`;
    searchInput.autocomplete = 'off';

    searchWrap.append(searchIcon, searchInput);

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'lite-upload-btn lite-press';

    const uploadIcon = document.createElement('span');
    uploadIcon.className = 'lite-upload-icon';
    uploadIcon.setAttribute('aria-hidden', 'true');
    uploadIcon.innerHTML = ui().plus || '';

    const uploadText = document.createElement('span');
    uploadText.textContent = (sec.uploadLabel || '+ Đăng tải').replace(/^\+\s*/, '');

    uploadBtn.append(uploadIcon, uploadText);
    fx()?.bindUploadButtonHover?.(uploadBtn, uploadIcon);

    tools.append(searchWrap, uploadBtn);
    extra.appendChild(tools);

    const listSection = document.createElement('div');
    listSection.className = 'lite-list-section';

    const listWrap = document.createElement('div');
    listWrap.className = 'lite-list-wrap';
    listWrap.setAttribute('data-lenis-prevent', '');

    const listEl = document.createElement('div');
    listEl.className = 'lite-list';

    listWrap.appendChild(listEl);
    listSection.appendChild(listWrap);
    extra.appendChild(listSection);

    const morphIcon = document.createElement('span');
    morphIcon.className = 'lite-section-icon lite-morph-sec-icon';
    morphIcon.setAttribute('aria-hidden', 'true');
    morphIcon.innerHTML = sec.iconSvg || '';

    const morphSide = document.createElement('div');
    morphSide.className = 'lite-section-side lite-morph-sec-side';
    morphSide.setAttribute('aria-hidden', 'true');
    const morphCount = document.createElement('span');
    morphCount.className = 'lite-section-count';
    const morphArrow = document.createElement('span');
    morphArrow.className = 'lite-section-arrow';
    morphArrow.innerHTML = ui().arrow || '';
    morphSide.append(morphCount, morphArrow);

    const backdrop = document.createElement('div');
    backdrop.className = 'lite-detail-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');

    const morphBorder = document.createElement('div');
    morphBorder.className = 'lite-morph-border';
    morphBorder.setAttribute('aria-hidden', 'true');
    morphBorder.hidden = true;
    global.LiteTheme?.applyCardVars?.(morphBorder, subjectName);

    panel.append(top, extra, morphIcon, morphSide);
    overlayEl.replaceChildren(backdrop, panel, morphBorder);

    return { backdrop, panel, morphBorder, closeBtn, listWrap, listEl };
  }

  function open(subjectName, sectionKey, animate, callbacks) {
    const { qs, isReduced, lockScroll } = st();
    const overlayEl = qs('#liteDetailOverlay');
    const sec = findSection(sectionKey);
    const subjects = sd().SUBJECTS || {};
    if (!overlayEl || !sec || !subjects[subjectName]) return;

    onRequestClose = callbacks?.onClose || null;
    const shouldAnimate = animate !== false;

    // Ngắt và đảo chiều mượt nếu bấm lại đúng mục đang thu về
    if (
      shouldAnimate &&
      global.gsap &&
      !isReduced() &&
      detailOpen &&
      morph()?.hasActiveTimeline?.() &&
      detailSubject === subjectName &&
      detailSection === sectionKey &&
      (detailClosing || morph()?.isTimelineReversed?.())
    ) {
      detailClosing = false;
      document.body.classList.add('detail-open');
      overlayEl.style.pointerEvents = '';
      const listWrapExisting = qs('.lite-list-wrap', overlayEl);
      const listElExisting = qs('.lite-list', overlayEl);
      if (listWrapExisting && listElExisting) {
        fx()?.initDetailLenis?.(listWrapExisting, listElExisting);
      }
      morph()?.reverseToOpen?.();
      qs('.lite-detail-close', overlayEl)?.focus({ preventScroll: true });
      return;
    }

    fx()?.destroyDetailLenis?.();
    global.LiteStageMorph?.completeStageMorph?.();
    morph()?.killTimeline?.();

    if (global.gsap) {
      global.gsap.killTweensOf(overlayEl);
      global.gsap.set(overlayEl, { clearProps: 'opacity' });
    }
    restoreActiveSectionCard();
    morph()?.resetSubjectStageItems?.();

    const anchorCard = qs(`.lite-section-card[data-key="${sectionKey}"]`, qs('#liteSubjectStage'));
    activeSectionCardEl = anchorCard;
    if (activeSectionCardEl) fx()?.resetCardTransforms?.(activeSectionCardEl);
    lockScroll();
    const compact = morph()?.readSectionCardSpec?.(activeSectionCardEl);

    detailOpen = true;
    detailClosing = false;
    detailSubject = subjectName;
    detailSection = sectionKey;
    detailSource = 'community';
    document.body.classList.add('detail-open');
    overlayEl.style.pointerEvents = '';
    overlayEl.hidden = false;

    const { backdrop, panel, morphBorder, closeBtn, listWrap, listEl } = buildPanelDom(overlayEl, subjectName, sec);
    applyModalSourceState(panel, subjectName, sec, false);
    fx()?.initDetailLenis?.(listWrap, listEl);

    const targetRect = panel.getBoundingClientRect();
    morph()?.measurePanelMorphRest?.(panel, targetRect);

    const subjectWrap = qs('#liteSubjectStage');
    const bgPeers = morph()?.getSubjectBackgroundPeers?.(sectionKey) || [];

    if (shouldAnimate && global.gsap && !isReduced() && compact) {
      morph()?.animateOpenMorph?.({
        overlayEl,
        backdrop,
        panel,
        morphBorder,
        compact,
        targetRect,
        anchorCard: activeSectionCardEl,
        bgPeers,
        onComplete: () => finishDetailOpenState(overlayEl),
        onReverseComplete: () => finishDetailCloseState(overlayEl),
      });
    } else {
      backdrop.style.opacity = '1';
      if (!isReduced()) {
        if (activeSectionCardEl) activeSectionCardEl.style.visibility = 'hidden';
        bgPeers.forEach((el) => {
          el.style.visibility = 'hidden';
        });
      } else if (subjectWrap) {
        subjectWrap.style.visibility = 'hidden';
      }
    }

    closeBtn.focus({ preventScroll: true });
  }

  function switchSection(subjectName, sectionKey, callbacks) {
    const { qs, isReduced } = st();
    const overlayEl = qs('#liteDetailOverlay');
    const panel = overlayEl ? qs('.lite-detail-panel', overlayEl) : null;
    const sec = findSection(sectionKey);
    if (!panel || !sec || !detailOpen || detailClosing) {
      close(true);
      open(subjectName, sectionKey, false, callbacks);
      return;
    }

    if (callbacks?.onClose) onRequestClose = callbacks.onClose;
    fx()?.destroyDetailLenis?.();
    if (morph()?.hasActiveTimeline?.()) {
      morph()?.killTimeline?.();
      finishDetailOpenState(overlayEl);
    }
    restoreActiveSectionCard();

    const anchorCard = qs(`.lite-section-card[data-key="${sectionKey}"]`, qs('#liteSubjectStage'));
    activeSectionCardEl = anchorCard;
    detailSubject = subjectName;
    detailSection = sectionKey;

    if (!isReduced()) {
      if (activeSectionCardEl) {
        fx()?.resetCardTransforms?.(activeSectionCardEl);
        activeSectionCardEl.style.visibility = 'hidden';
      }
      (morph()?.getSubjectBackgroundPeers?.(sectionKey) || []).forEach((el) => {
        el.style.visibility = 'hidden';
      });
    }

    const searchInput = qs('.lite-search-input', panel);
    const listWrap = qs('.lite-list-wrap', panel);
    const listEl = qs('.lite-list', panel);
    const extra = qs('.lite-detail-extra', panel);
    if (searchInput) searchInput.value = '';

    applyModalSourceState(panel, subjectName, sec, false);
    if (listWrap && listEl) fx()?.initDetailLenis?.(listWrap, listEl);

    if (global.gsap && !isReduced() && extra) {
      global.gsap.fromTo(
        extra,
        { autoAlpha: 0, y: 8 },
        { autoAlpha: 1, y: 0, duration: 0.28, ease: 'appleSpring', clearProps: 'transform,opacity,visibility' }
      );
    }
  }

  function close(immediate) {
    const { qs, isReduced } = st();
    const overlayEl = qs('#liteDetailOverlay');
    if (!overlayEl || !detailOpen) return;

    fx()?.destroyDetailLenis?.();

    if (immediate || !global.gsap || isReduced() || !activeSectionCardEl) {
      morph()?.killTimeline?.();
      finishDetailCloseState(overlayEl);
      return;
    }

    if (activeSectionCardEl && !activeSectionCardEl.isConnected) {
      const secLookup = detailSection || st().state.section;
      activeSectionCardEl = secLookup
        ? qs(`.lite-section-card[data-key="${secLookup}"]`, qs('#liteSubjectStage'))
        : null;
      if (!activeSectionCardEl) {
        finishDetailCloseState(overlayEl);
        return;
      }
    }

    if (morph()?.hasActiveTimeline?.()) {
      if (detailClosing) return;
      detailClosing = true;
      const earlySec = findSection(detailSection || st().state.section);
      const earlyDesc = qs('.lite-panel-desc', overlayEl);
      if (earlySec && earlyDesc) earlyDesc.textContent = earlySec.desc;
      document.body.classList.remove('detail-open');
      overlayEl.style.pointerEvents = 'none';
      morph()?.reverseToClose?.();
      return;
    }

    if (detailClosing) return;
    detailClosing = true;
    overlayEl.style.pointerEvents = 'none';

    const secKey = detailSection || st().state.section;
    const sec = findSection(secKey);
    const panel = qs('.lite-detail-panel', overlayEl);
    const h2 = qs('#liteDetailTitle', panel);
    const desc = qs('.lite-panel-desc', panel);

    document.body.classList.remove('detail-open');
    fx()?.resetCardTransforms?.(activeSectionCardEl);

    const bgPeers = morph()?.getSubjectBackgroundPeers?.(secKey) || [];
    if (bgPeers.length) {
      global.gsap.killTweensOf(bgPeers);
      global.gsap.set(bgPeers, { clearProps: 'transform,opacity,visibility' });
    }
    const peerRects = bgPeers.map((el) => el.getBoundingClientRect());

    const startRect = panel.getBoundingClientRect();
    const compact = morph()?.readSectionCardSpec?.(activeSectionCardEl);
    if (!compact) {
      finishDetailCloseState(overlayEl);
      return;
    }

    if (sec && h2 && desc) {
      h2.textContent = sec.title;
      desc.textContent = sec.desc;
    }

    morph()?.measurePanelMorphRest?.(panel, startRect);
    const backdrop = qs('.lite-detail-backdrop', overlayEl);
    const morphBorder = qs('.lite-morph-border', overlayEl);

    morph()?.animateCloseMorph?.({
      overlayEl,
      backdrop,
      panel,
      morphBorder,
      compact,
      startRect,
      anchorCard: activeSectionCardEl,
      bgPeers,
      peerRects,
      onComplete: () => finishDetailCloseState(overlayEl),
      onReverseComplete: () => finishDetailOpenState(overlayEl),
    });
  }

  function refreshTheme(subjectName) {
    if (!detailOpen || detailSubject !== subjectName) return;
    const { qs } = st();
    const overlayEl = qs('#liteDetailOverlay');
    const panel = overlayEl ? qs('.lite-detail-panel', overlayEl) : null;
    const morphBorder = overlayEl ? qs('.lite-morph-border', overlayEl) : null;
    if (panel) global.LiteTheme?.applyCardVars?.(panel, subjectName);
    if (morphBorder) global.LiteTheme?.applyCardVars?.(morphBorder, subjectName);
  }

  function refreshContent() {
    if (!detailOpen || detailClosing || !detailSubject || !detailSection) return;
    const { qs } = st();
    const panel = qs('#liteDetailOverlay .lite-detail-panel');
    const sec = findSection(detailSection);
    if (panel && sec) applyModalSourceState(panel, detailSubject, sec, false);
  }

  function rebindAnchorAfterRebuild() {
    if (!detailOpen || !detailSection) return;
    const { qs, isReduced } = st();
    const subjectWrap = qs('#liteSubjectStage');
    activeSectionCardEl = qs(`.lite-section-card[data-key="${detailSection}"]`, subjectWrap);
    if (activeSectionCardEl) activeSectionCardEl.style.visibility = 'hidden';
    if (!isReduced()) {
      (morph()?.getSubjectBackgroundPeers?.(detailSection) || []).forEach((el) => {
        el.style.visibility = 'hidden';
      });
    }
  }

  function onViewportResize() {
    morph()?.completeDetailMorph?.();
    if (detailOpen && !detailClosing) {
      const panel = st().qs('#liteDetailOverlay .lite-detail-panel');
      if (panel) morph()?.measurePanelMorphRest?.(panel);
    }
  }

  function syncLenisForMotion(nextMotion) {
    if (!detailOpen) return;
    if (nextMotion === 'full') {
      const listWrap = st().qs('#liteDetailOverlay .lite-list-wrap');
      const listEl = st().qs('#liteDetailOverlay .lite-list');
      if (listWrap && listEl) fx()?.initDetailLenis?.(listWrap, listEl);
    } else {
      fx()?.destroyDetailLenis?.();
    }
  }

  global.LiteDetail = {
    open,
    close,
    switchSection,
    refreshTheme,
    refreshContent,
    rebindAnchorAfterRebuild,
    onViewportResize,
    syncLenisForMotion,
    isOpen: () => detailOpen,
    isClosing: () => detailClosing,
    getSection: () => detailSection,
  };
})(window);
