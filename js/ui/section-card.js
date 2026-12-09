/**
 * js/ui/section-card.js
 * Module dùng chung tạo và đổ bề mặt 2 tông cho 3 thẻ phân hệ (Lý thuyết, Tự luyện, Tóm tắt & Công thức):
 * - variant: '3d'   -> DOM gọn đúng bản 3D gốc (beak + title + desc), bảo toàn 100% morph frame-0 của detail-modal.js.
 * - variant: 'lite' -> DOM đủ bố cục gốc của Giao diện Nhẹ (vòng icon 58px + title/desc + badge số mục + vòng mũi tên 42px), không watermark.
 * - Nguồn màu duy nhất lấy từ window.StudyData.computeCardSurface (không bao giờ trộn nâu bùn ở cả 3D lẫn 2D).
 */
(function (global) {
  'use strict';

  const ARROW_SVG =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M5 12h14"/><path d="M13 6l6 6-6 6"/></svg>';

  const FALLBACK_SURFACE = {
    bg1: '#0b5173',
    bg2: '#0c1a41',
    bg1Hover: '#0c638c',
    bg2Hover: '#11255c',
    bd1: 'rgba(87, 199, 249, 0.96)',
    bd2: 'rgba(29, 78, 216, 0.82)',
    bd1Hover: 'rgba(87, 199, 249, 1)',
    bd2Hover: 'rgba(29, 78, 216, 0.96)',
    rimTop: 'rgba(87, 199, 249, 0.44)',
    iconBg: 'radial-gradient(circle at 34% 26%, rgba(87, 199, 249, 0.42) 0%, rgba(29, 78, 216, 0.24) 56%, #0c1a41 100%)',
    iconBorder: 'rgba(87, 199, 249, 0.92)',
    arrowBg: 'linear-gradient(145deg, rgba(87, 199, 249, 0.28) 0%, rgba(29, 78, 216, 0.18) 100%)',
    arrowBorder: 'rgba(87, 199, 249, 0.86)',
  };

  function resolveCardSurface(info) {
    if (info?.theme?.surface) return info.theme.surface;
    const accent = info?.accent || info?.colors?.light || '#7dd3fc';
    const accentDark = info?.accentDark || info?.colors?.dark || '#0284c7';
    if (typeof global.StudyData?.computeCardSurface === 'function') {
      return global.StudyData.computeCardSurface(accent, accentDark);
    }
    return FALLBACK_SURFACE;
  }

  function formatSectionCountText(count) {
    const safeCount = Math.max(0, Number.isFinite(Number(count)) ? Math.trunc(Number(count)) : 0);
    return `${safeCount} mục`;
  }

  function applySectionCardTheme(card, info) {
    if (!card || !info) return;
    const theme = info.theme || null;
    const accent = info.accent || theme?.light || info.colors?.light || '#7dd3fc';
    const accentDark = info.accentDark || theme?.dark || info.colors?.dark || '#0284c7';
    const glow = info.glow || theme?.glow || 'rgba(125, 211, 252, 0.30)';
    const glowDark = info.glowDark || theme?.glowDark || glow;
    const s = resolveCardSurface(info);
    const st = card.style;

    st.setProperty('--accent', accent);
    st.setProperty('--accent-dark', accentDark);
    if (theme?.lightRgb) st.setProperty('--accent-rgb', theme.lightRgb);
    if (theme?.darkRgb) st.setProperty('--accent-dark-rgb', theme.darkRgb);
    if (theme?.soft) st.setProperty('--soft', theme.soft);
    if (theme?.btnGrad) st.setProperty('--btn-grad', theme.btnGrad);
    if (theme?.onAccent) st.setProperty('--on-accent', theme.onAccent);
    if (theme?.cardBorder) st.setProperty('--card-border', theme.cardBorder);

    st.setProperty('--sc-accent', accent);
    st.setProperty('--sc-accent-dark', accentDark);
    st.setProperty('--sc-bg-top', s.bg1);
    st.setProperty('--sc-bg-bottom', s.bg2);
    st.setProperty('--sc-bg-top-hover', s.bg1Hover);
    st.setProperty('--sc-bg-bottom-hover', s.bg2Hover);
    st.setProperty('--sc-border-top', s.bd1);
    st.setProperty('--sc-border-bottom', s.bd2);
    st.setProperty('--sc-border-top-hover', s.bd1Hover);
    st.setProperty('--sc-border-bottom-hover', s.bd2Hover);
    st.setProperty('--sc-rim-top', s.rimTop || FALLBACK_SURFACE.rimTop);
    st.setProperty('--card-icon-bg', s.iconBg);
    st.setProperty('--card-icon-border', s.iconBorder);
    st.setProperty('--card-arrow-bg', s.arrowBg);
    st.setProperty('--card-arrow-border', s.arrowBorder);
    st.setProperty('--glow', glow);
    st.setProperty('--glow-dark', glowDark);
  }

  function updateSectionCardCount(card, count) {
    if (!card) return;
    const badge = card.querySelector('.lite-section-count');
    if (badge) badge.textContent = formatSectionCountText(count);
  }

  function build3dCardContent(card, section, includeBeak) {
    let beak = null;
    if (includeBeak) {
      beak = document.createElement('span');
      beak.className = 'card-beak';
      beak.setAttribute('aria-hidden', 'true');
      card.appendChild(beak);
    }

    const title = document.createElement('h2');
    title.className = 'sec-card-title';
    title.textContent = section.title || '';

    const desc = document.createElement('p');
    desc.className = 'sec-card-desc';
    desc.textContent = section.desc || '';

    card.append(title, desc);
    return beak;
  }

  function buildLiteCardContent(card, section, count) {
    const main = document.createElement('div');
    main.className = 'lite-section-main';

    const iconWrap = document.createElement('span');
    iconWrap.className = 'lite-section-icon';
    iconWrap.setAttribute('aria-hidden', 'true');
    iconWrap.innerHTML = section.iconSvg || '';

    const body = document.createElement('div');
    body.className = 'lite-section-body';

    const title = document.createElement('h2');
    title.className = 'lite-section-title';
    title.textContent = section.title || '';

    const desc = document.createElement('p');
    desc.className = 'lite-section-desc';
    desc.textContent = section.desc || '';

    body.append(title, desc);
    main.append(iconWrap, body);

    const side = document.createElement('div');
    side.className = 'lite-section-side';

    const countBadge = document.createElement('span');
    countBadge.className = 'lite-section-count';
    countBadge.textContent = formatSectionCountText(count);

    const arrow = document.createElement('span');
    arrow.className = 'lite-section-arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.innerHTML = global.LiteIcons?.ui?.arrow || ARROW_SVG;

    side.append(countBadge, arrow);
    card.append(main, side);
  }

  function createSectionCard(section, options) {
    const opts = options && typeof options === 'object' ? options : {};
    const variant = opts.variant === '3d' ? '3d' : 'lite';

    const card = document.createElement('button');
    card.type = 'button';
    card.className = opts.extraClass ? `kv-sec-card ${opts.extraClass}` : 'kv-sec-card';
    card.dataset.key = section.key;
    card.dataset.section = section.key;
    card.setAttribute('aria-label', `${section.title}: ${section.desc}. Bấm để mở danh sách chi tiết.`);

    applySectionCardTheme(card, opts.info);

    let beak = null;
    if (variant === '3d') {
      beak = build3dCardContent(card, section, Boolean(opts.includeBeak));
    } else {
      buildLiteCardContent(card, section, opts.count);
    }

    if (typeof opts.onClick === 'function') {
      card.addEventListener('click', opts.onClick);
    }

    return { card, beak };
  }

  global.StudySectionCard = {
    formatSectionCountText,
    applySectionCardTheme,
    updateSectionCardCount,
    createSectionCard,
  };
})(window);
