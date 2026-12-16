/**
 * js/lite/lite-icons.js
 * Bộ icon SVG inline cho Giao diện Nhẹ (KnowVerse), dùng chung 1 nguồn đường nét SVG
 * từ window.KVStudyIconPaths (`js/study-data/icon-paths.js`) để không trùng lặp markup:
 *  - ui:      icon nút bấm (quay về, mũi tên, tìm kiếm, thêm, khóa, đăng xuất, logo, Google)
 *  - subject: icon đại diện môn học
 *  - deco:    bảng icon trang trí / tùy chọn icon thẻ (khung 24×24)
 */
(function (global) {
  'use strict';

  const paths = global.KVStudyIconPaths || {};
  const FALLBACK_STAR = 'M12 2.5l2.1 7.4 7.4 2.1-7.4 2.1L12 21.5l-2.1-7.4L2.5 12l7.4-2.1z';
  const STAR_PATH = paths.STAR_PATH || FALLBACK_STAR;

  const svg = (inner) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;

  const ui = {
    back: svg('<path d="M15 18l-6-6 6-6"/>'),
    chevronDown: svg('<path d="M6 9l6 6 6-6"/>'),
    arrow: svg('<path d="M5 12h14"/><path d="M13 6l6 6-6 6"/>'),
    search: svg('<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.6-3.6"/>'),
    plus: svg('<path d="M12 5v14M5 12h14"/>'),
    close: svg('<path d="M18 6L6 18M6 6l12 12"/>'),
    lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
    logout: svg('<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 17l-5-5 5-5"/><path d="M5 12h11"/>'),
    brand: svg(`<path d="${STAR_PATH}"/>`),
    google: '<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false">'
      + '<path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>'
      + '<path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>'
      + '<path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/>'
      + '<path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>'
      + '</svg>',
  };

  const deco = typeof paths.buildDecoCatalog === 'function'
    ? paths.buildDecoCatalog()
    : { star: { d: `<path d="${STAR_PATH}"/>` } };

  function escapeSvgText(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function decoToSvgInner(entry) {
    if (!entry) return '';
    let out = '';
    if (entry.d) {
      out += String(entry.d).replace(/%C%/g, 'currentColor');
    }
    if (entry.t) {
      const fs = entry.size || 16;
      const y = entry.y || 16.5;
      const italic = entry.italic ? ' font-style="italic"' : '';
      out += `<text x="12" y="${y}" text-anchor="middle" fill="currentColor" stroke="none" font-size="${fs}" font-weight="700"${italic}>${escapeSvgText(entry.t)}</text>`;
    }
    if (Array.isArray(entry.texts)) {
      for (const item of entry.texts) {
        const fs = item.size || 8;
        const italic = item.italic ? ' font-style="italic"' : '';
        out += `<text x="${item.x ?? 12}" y="${item.y ?? 15.5}" text-anchor="middle" fill="currentColor" stroke="none" font-size="${fs}" font-weight="700"${italic}>${escapeSvgText(item.t)}</text>`;
      }
    }
    return out;
  }

  function subjectInner(name) {
    if (typeof paths.getSubjectInnerMarkup === 'function') {
      return paths.getSubjectInnerMarkup(name);
    }
    return `<path d="${STAR_PATH}"/>`;
  }

  function subject(name) {
    return svg(subjectInner(name));
  }

  function subjectFor(name, info) {
    const iconKey = String(info?.visuals?.card_icon || info?.icon || '').trim();
    if (iconKey && deco[iconKey]) {
      return svg(decoToSvgInner(deco[iconKey]));
    }
    return subject(name);
  }

  global.LiteIcons = { ui, subject, subjectFor, subjectInner, deco };
})(window);
