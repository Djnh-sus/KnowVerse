/**
 * js/ui/detail-content.js
 * Module dựng nội dung bảng chi tiết phân hệ cho Giao diện Nhẹ (`window.UIDetailContent`):
 * - Thanh chuyển nguồn `Chung | Lớp học`, thẻ gộp Ngân hàng đề & Ôn câu sai, nút đóng góp / giao bài,
 *   ô tìm kiếm hỗ trợ tìm không dấu qua `window.StudyData.normalizeSearchText`, và danh sách mục học.
 * - 0 innerHTML với dữ liệu người dùng (chỉ dùng textContent và SVG tĩnh nội bộ / DOM SVG).
 */
(function (global) {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';

  const ROW_STAR_SVG =
    '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">' +
    '<path d="M12 2.4l2.92 5.92 6.53.95-4.72 4.6 1.11 6.5L12 17.3l-5.84 3.07 1.11-6.5-4.72-4.6 6.53-.95L12 2.4z"/>' +
    '</svg>';

  const ROW_CHEV_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
    '<path d="M9 6l6 6-6 6"/>' +
    '</svg>';

  const CLOSE_ICON_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M18 6L6 18M6 6l12 12"/>' +
    '</svg>';

  const sd = () => global.StudyData || {};
  const ui = () => global.LiteIcons?.ui || {};
  const fx = () => global.LiteMotionFX;
  const st = () => global.LiteState;

  function queryOne(selector, root) {
    return (root || document).querySelector(selector);
  }

  function normalizeQuery(str) {
    if (typeof sd().normalizeSearchText === 'function') {
      return sd().normalizeSearchText(str);
    }
    return String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/gi, 'd')
      .toLowerCase()
      .trim();
  }

  function filterItems(items, query) {
    const list = Array.isArray(items) ? items : [];
    const q = normalizeQuery(query);
    if (!q) return list;
    return list.filter((it) => {
      const titleNorm = normalizeQuery(it?.title);
      if (titleNorm.includes(q)) return true;
      const metaNorm = it?.meta ? normalizeQuery(it.meta) : '';
      return Boolean(metaNorm && metaNorm.includes(q));
    });
  }

  function makeSvg(paths, strokeWidth) {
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
  }

  function quickActionIconPaths(key) {
    if (key === 'bank') {
      return [
        'M4 19.5A2.5 2.5 0 0 1 6.5 17H20',
        'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z',
        'M8 7h8',
        'M8 11h6',
      ];
    }
    if (key === 'wrong') {
      return ['M3 12a9 9 0 1 0 3-6.7L3 8', 'M3 3v5h5'];
    }
    return [
      'M12 3L3 7.5 12 12l9-4.5L12 3z',
      'M3 12l9 4.5 9-4.5',
      'M3 16.5L12 21l9-4.5',
    ];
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
    btn.addEventListener('click', () => onSelect?.(key));
    return btn;
  }

  function createSourceSwitch({ onSelect, getActiveSource }) {
    const sourceSwitch = document.createElement('div');
    sourceSwitch.className = 'lite-source-switch';
    sourceSwitch.setAttribute('role', 'tablist');
    sourceSwitch.setAttribute('aria-label', 'Chọn nguồn nội dung');
    sourceSwitch.style.setProperty('--source-idx', '0');
    sourceSwitch.hidden = true;

    const sourceThumb = document.createElement('span');
    sourceThumb.className = 'lite-source-thumb';
    sourceThumb.setAttribute('aria-hidden', 'true');

    const commBtn = createSourceButton('community', 'Chung', true, onSelect);
    const teachBtn = createSourceButton('teacher', 'Lớp học', false, onSelect);
    sourceSwitch.append(sourceThumb, commBtn, teachBtn);

    sourceSwitch.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      e.preventDefault();
      const cur = typeof getActiveSource === 'function' ? getActiveSource() : 'community';
      const next = cur === 'community' ? 'teacher' : 'community';
      onSelect?.(next);
      (next === 'teacher' ? teachBtn : commBtn).focus();
    });

    return { sourceSwitch, commBtn, teachBtn };
  }

  function createEmptyElement(itemsCount, sec, source) {
    const empty = document.createElement('div');
    empty.className = 'lite-empty';

    const emptyIcon = document.createElement('span');
    emptyIcon.className = 'lite-empty-icon';
    emptyIcon.setAttribute('aria-hidden', 'true');
    emptyIcon.innerHTML = sec?.iconSvg || '';

    const emptyText = document.createElement('p');
    emptyText.className = 'lite-empty-text';
    emptyText.textContent =
      itemsCount === 0
        ? (source === 'teacher' ? 'Chưa có nội dung lớp học nào ở mục này.' : 'Chưa có nội dung nào.')
        : 'Không tìm thấy nội dung phù hợp.';

    empty.append(emptyIcon, emptyText);
    return empty;
  }

  function createRatingBox(item) {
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
    return ratingBox;
  }

  function createRowElement(item, index, { subjectName, sec, source, animateRows, onUnavailable }) {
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
      const safeVis = String(item.visibility || 'unlisted').replace(/[^a-z0-9_-]/gi, '') || 'unlisted';
      const vis = document.createElement('span');
      vis.className = `lite-row-vis is-${safeVis}`;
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
      right.appendChild(createRatingBox(item));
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
      if (typeof onUnavailable === 'function') {
        onUnavailable('Nội dung này tạm thời chưa khả dụng, thử lại sau.');
      } else {
        st()?.toast?.('Nội dung này tạm thời chưa khả dụng, thử lại sau.');
      }
    });

    fx()?.bindRowHover?.(row, idxBadge, go);

    const reduced = Boolean(st()?.isReduced?.());
    if (animateRows && global.gsap && !reduced && index < 10) {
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

  function renderRows(listEl, { subjectName, sec, items, query, animateRows, source, onUnavailable }) {
    if (!listEl) return [];
    const safeItems = Array.isArray(items) ? items : [];
    const filtered = filterItems(safeItems, query);

    if (!filtered.length) {
      listEl.replaceChildren(createEmptyElement(safeItems.length, sec, source));
      return [];
    }

    const rows = filtered.map((item, idx) =>
      createRowElement(item, idx, { subjectName, sec, source, animateRows, onUnavailable })
    );
    listEl.replaceChildren(...rows);
    return filtered;
  }

  function buildExpandableQuickCard(act, subjectName, sec, source) {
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
    headIc.appendChild(makeSvg(quickActionIconPaths('stack'), 1.85));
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
      pIc.appendChild(makeSvg(quickActionIconPaths(part.icon || part.key), 1.9));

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
    toggleBtn.addEventListener('click', () => {
      expanded = !expanded;
      card.classList.toggle('is-open', expanded);
      toggleBtn.setAttribute('aria-expanded', String(expanded));
      bodyWrap.setAttribute('aria-hidden', String(!expanded));
      for (const pb of partBtns) pb.tabIndex = expanded ? 0 : -1;
    });

    bodyInner.appendChild(partsGrid);
    bodyWrap.appendChild(bodyInner);
    card.append(toggleBtn, bodyWrap);
    return card;
  }

  function renderQuickActions(hostEl, { subjectName, sec, actions, source }) {
    if (!hostEl) return;
    hostEl.style.opacity = '';
    const list = Array.isArray(actions) ? actions : [];
    hostEl.hidden = list.length === 0;
    if (!list.length) {
      hostEl.replaceChildren();
      return;
    }

    const nodes = list.map((act) => {
      if (act && act.layout === 'expandable-card' && Array.isArray(act.parts) && act.parts.length > 0) {
        return buildExpandableQuickCard(act, subjectName, sec, source);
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

  function configureUploadButton(uploadBtn, { subjectName, sec, source, classInfo, currentUser, onUnavailable }) {
    if (!uploadBtn) return;
    const txtEl = uploadBtn.querySelector('span:last-child');
    const notifyUnavailable = (msg) => {
      if (typeof onUnavailable === 'function') onUnavailable(msg);
      else st()?.toast?.(msg);
    };

    if (source === 'teacher') {
      const canManage = Boolean(sd().canManageTeacherContent?.(classInfo, subjectName, currentUser));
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
        notifyUnavailable('Tính năng giao bài tạm thời chưa khả dụng, thử lại sau.');
      };
      return;
    }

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
      notifyUnavailable('Tính năng đăng bài tạm thời chưa khả dụng, thử lại sau.');
    };
  }

  function buildContentElements({ subjectName, sec, info, onSelectSource, getActiveSource, onClose }) {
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

    const { sourceSwitch } = createSourceSwitch({ onSelect: onSelectSource, getActiveSource });
    pills.append(subPill, countPill, sourceSep, sourceSwitch);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'lite-detail-close';
    closeBtn.setAttribute('aria-label', 'Đóng bảng chi tiết');
    closeBtn.innerHTML = CLOSE_ICON_SVG;
    closeBtn.addEventListener('click', () => onClose?.());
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

    return { top, extra, closeBtn, searchInput, uploadBtn, listWrap, listEl };
  }

  function applySourceState(panel, opts = {}) {
    const {
      subjectName,
      sec,
      source = 'community',
      eligible = false,
      classInfo = null,
      currentUser = null,
      animateSwitch = false,
      onUnavailable,
      onAfterApply,
    } = opts;
    if (!panel || !sec) return;

    const getter = sd().getSectionItems;
    const commItems = typeof getter === 'function' ? getter(subjectName, sec.key, { source: 'community', classInfo }) : [];
    const teachItems = eligible && typeof getter === 'function' ? getter(subjectName, sec.key, { source: 'teacher', classInfo }) : [];
    const activeItems = source === 'teacher' ? teachItems : commItems;

    const headerActions = sd().getSectionHeaderActions?.(subjectName, sec.key, {
      source,
      classInfo,
    }) || [];

    const info = sd().SUBJECTS?.[subjectName];
    const subPill = queryOne('.lite-pill-subject', panel);
    if (subPill) subPill.textContent = info?.fullName || subjectName;

    renderQuickActions(queryOne('.lite-quick-actions', panel), {
      subjectName,
      sec,
      actions: headerActions,
      source,
    });

    const countPill = queryOne('.lite-pill-count', panel);
    const sourceSep = queryOne('.lite-source-sep', panel);
    const sourceSwitch = queryOne('.lite-source-switch', panel);
    const commBtn = queryOne('.lite-source-btn[data-source="community"]', panel);
    const teachBtn = queryOne('.lite-source-btn[data-source="teacher"]', panel);
    const commCountEl = commBtn ? queryOne('.lite-source-count', commBtn) : null;
    const teachCountEl = teachBtn ? queryOne('.lite-source-count', teachBtn) : null;
    const h2 = queryOne('#liteDetailTitle', panel);
    const desc = queryOne('.lite-panel-desc', panel);
    const searchInput = queryOne('.lite-search-input', panel);
    const uploadBtn = queryOne('.lite-upload-btn', panel);
    const listWrap = queryOne('.lite-list-wrap', panel);
    const listEl = queryOne('.lite-list', panel);
    const morphIcon = queryOne('.lite-morph-sec-icon', panel);
    const morphCount = queryOne('.lite-morph-sec-side .lite-section-count', panel);

    if (countPill) {
      countPill.hidden = eligible;
      countPill.textContent = `${commItems.length} mục`;
    }
    if (sourceSep) sourceSep.hidden = !eligible;
    if (sourceSwitch) {
      sourceSwitch.hidden = !eligible;
      if (eligible) {
        const idx = source === 'teacher' ? 1 : 0;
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
      desc.textContent = source === 'teacher' ? (sec.teacherDesc || sec.desc) : sec.desc;
    }
    if (morphIcon) morphIcon.innerHTML = sec.iconSvg || '';
    if (morphCount) morphCount.textContent = `${commItems.length} mục`;

    if (searchInput) {
      searchInput.placeholder =
        source === 'teacher'
          ? `Tìm ${sec.title.toLowerCase()} của lớp học...`
          : `Tìm trong ${sec.title.toLowerCase()}...`;
      searchInput.oninput = () => {
        if (listEl) {
          renderRows(listEl, {
            subjectName,
            sec,
            items: activeItems,
            query: searchInput.value,
            animateRows: false,
            source,
            onUnavailable,
          });
        }
      };
    }

    configureUploadButton(uploadBtn, {
      subjectName,
      sec,
      source,
      classInfo,
      currentUser,
      onUnavailable,
    });

    if (listWrap && listEl) {
      fx()?.scrollDetailTop?.();
      listWrap.scrollTop = 0;
      renderRows(listEl, {
        subjectName,
        sec,
        items: activeItems,
        query: searchInput ? searchInput.value : '',
        animateRows: !animateSwitch,
        source,
        onUnavailable,
      });
      if (animateSwitch && global.gsap && !st()?.isReduced?.()) {
        global.gsap.killTweensOf(listEl);
        global.gsap.fromTo(
          listEl,
          { autoAlpha: 0, y: 6 },
          { autoAlpha: 1, y: 0, duration: 0.22, ease: 'appleSpring', clearProps: 'transform,opacity,visibility' }
        );
      }
    }

    onAfterApply?.(panel);
  }

  global.UIDetailContent = {
    normalizeQuery,
    filterItems,
    createSourceButton,
    createSourceSwitch,
    createEmptyElement,
    createRowElement,
    renderRows,
    renderQuickActions,
    configureUploadButton,
    buildContentElements,
    applySourceState,
  };
})(window);
