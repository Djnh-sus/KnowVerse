/**
 * js/lite/lite-subject.js
 * Render màn Môn học đã mở (#liteSubjectStage) giữ nguyên 100% bố cục & kích thước gốc:
 * - Cột trái (.lite-hero-slot > .lite-subject-hero): vòng biểu trưng 7.75rem (core 92px + 2 vòng mảnh) + tên môn đầy đủ + .lite-hero-arrow phục vụ morph, không watermark.
 * - Cột phải (.lite-sections-stack): 3 thẻ Phân hệ lớn tạo từ module dùng chung window.StudySectionCard (variant: 'lite').
 */
(function (global) {
  'use strict';

  const st = () => global.LiteState;
  const sd = () => global.StudyData || {};
  const ui = () => global.LiteIcons?.ui || {};

  function createHeroSlot(subjectName, info) {
    const heroSlot = document.createElement('div');
    heroSlot.className = 'lite-hero-slot';

    const hero = document.createElement('section');
    hero.className = 'lite-subject-hero';
    hero.dataset.subject = subjectName;
    global.LiteTheme?.applyCardVars?.(hero, subjectName);

    const emblem = document.createElement('div');
    emblem.className = 'lite-hero-emblem';

    const ringOuter = document.createElement('span');
    ringOuter.className = 'lite-hero-ring lite-hero-ring--outer';
    ringOuter.setAttribute('aria-hidden', 'true');

    const ringInner = document.createElement('span');
    ringInner.className = 'lite-hero-ring';
    ringInner.setAttribute('aria-hidden', 'true');

    const core = document.createElement('span');
    core.className = 'lite-hero-core';
    core.setAttribute('aria-hidden', 'true');
    core.innerHTML = global.LiteIcons?.subjectFor?.(subjectName, info) || '';

    emblem.append(ringOuter, ringInner, core);

    const h1 = document.createElement('h1');
    h1.className = 'lite-hero-title';
    h1.textContent = info?.fullName || subjectName;

    const heroArrow = document.createElement('span');
    heroArrow.className = 'lite-subject-arrow lite-hero-arrow';
    heroArrow.setAttribute('aria-hidden', 'true');
    heroArrow.innerHTML = ui().arrow || '';

    hero.append(emblem, h1, heroArrow);
    heroSlot.appendChild(hero);

    global.LiteMotionFX?.bindHeroHover?.(hero, core, ringInner, ringOuter);
    return heroSlot;
  }

  function readSectionCount(subjectName, secKey) {
    const getter = sd().getSectionItems;
    if (typeof getter !== 'function') return 0;
    const items = getter(subjectName, secKey);
    return Array.isArray(items) ? items.length : 0;
  }

  function buildSectionsStack(subjectName, info, onOpenSection, isBusyFn) {
    const stack = document.createElement('div');
    stack.className = 'lite-sections-stack';
    const sections = sd().SUBJECT_SECTIONS || [];

    sections.forEach((sec) => {
      const count = readSectionCount(subjectName, sec.key);
      const { card } = global.StudySectionCard.createSectionCard(sec, {
        variant: 'lite',
        info,
        count,
        extraClass: 'lite-section-card',
        includeBeak: false,
        onClick: () => onOpenSection?.(subjectName, sec.key, card),
      });

      const iconWrap = st().qs('.lite-section-icon', card);
      const arrow = st().qs('.lite-section-arrow', card);
      global.LiteMotionFX?.bindSectionCardHover?.(card, iconWrap, arrow, isBusyFn);
      stack.appendChild(card);
    });

    return stack;
  }

  function render(subjectName, onOpenSection, isBusyFn) {
    const wrap = st().qs('#liteSubjectStage');
    const info = sd().SUBJECTS?.[subjectName];
    if (!wrap || !info) return;

    const stage = document.createElement('div');
    stage.className = 'lite-subject-stage';
    global.LiteTheme?.applyCardVars?.(stage, subjectName);

    stage.append(
      createHeroSlot(subjectName, info),
      buildSectionsStack(subjectName, info, onOpenSection, isBusyFn)
    );
    wrap.replaceChildren(stage);
  }

  function refreshInPlace(subjectName) {
    const wrap = st().qs('#liteSubjectStage');
    const info = sd().SUBJECTS?.[subjectName];
    if (!wrap || !info) return;

    const stage = st().qs('.lite-subject-stage', wrap);
    if (stage) global.LiteTheme?.applyCardVars?.(stage, subjectName);

    const hero = st().qs('.lite-subject-hero', wrap);
    if (hero) {
      global.LiteTheme?.applyCardVars?.(hero, subjectName);
      const titleEl = st().qs('.lite-hero-title', hero);
      if (titleEl) titleEl.textContent = info.fullName || subjectName;
      const coreEl = st().qs('.lite-hero-core', hero);
      if (coreEl) coreEl.innerHTML = global.LiteIcons?.subjectFor?.(subjectName, info) || '';
    }

    st().qsa('.lite-section-card', wrap).forEach((card) => {
      global.StudySectionCard?.applySectionCardTheme?.(card, info);
      const secKey = card.dataset.key || card.dataset.section;
      if (secKey) {
        global.StudySectionCard?.updateSectionCardCount?.(card, readSectionCount(subjectName, secKey));
      }
    });
  }

  global.LiteSubject = {
    render,
    refreshInPlace,
  };
})(window);
