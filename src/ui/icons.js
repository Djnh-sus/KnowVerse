// src/ui/icons.js — Helper tạo icon SVG thuần DOM (không dùng innerHTML) & kho icon UI dùng chung.

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Tạo phần tử SVG thuần DOM từ 1 chuỗi path, mảng chuỗi path hoặc mảng đặc tả hình học.
 * @param {string|object|Array<string|object>} pathOrPaths
 * @param {{
 *   viewBox?: string,
 *   size?: number|string|null,
 *   width?: number|string|null,
 *   height?: number|string|null,
 *   strokeWidth?: number|string,
 *   stroke?: string,
 *   fill?: string,
 *   className?: string,
 *   ariaLabel?: string,
 * }} [opts]
 * @returns {SVGSVGElement}
 */
export function createSvgIcon(pathOrPaths, opts = {}) {
  const {
    viewBox = '0 0 24 24',
    size = null,
    width = null,
    height = null,
    strokeWidth = 2,
    stroke = 'currentColor',
    fill = 'none',
    className = '',
    ariaLabel = '',
  } = opts || {};

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', fill);
  svg.setAttribute('stroke', stroke);
  svg.setAttribute('stroke-width', String(strokeWidth));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');

  const resolvedW = width ?? size;
  const resolvedH = height ?? size;
  if (resolvedW != null) svg.setAttribute('width', String(resolvedW));
  if (resolvedH != null) svg.setAttribute('height', String(resolvedH));
  if (className) svg.setAttribute('class', String(className));

  if (ariaLabel) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', String(ariaLabel));
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }

  const list = Array.isArray(pathOrPaths) ? pathOrPaths : pathOrPaths ? [pathOrPaths] : [];
  for (const item of list) {
    if (!item) continue;
    if (typeof item === 'string') {
      const pathEl = document.createElementNS(SVG_NS, 'path');
      pathEl.setAttribute('d', item);
      svg.appendChild(pathEl);
      continue;
    }
    if (typeof item === 'object') {
      const node = document.createElementNS(SVG_NS, item.tag || 'path');
      for (const [k, v] of Object.entries(item)) {
        if (k === 'tag' || v == null) continue;
        node.setAttribute(k, String(v));
      }
      svg.appendChild(node);
    }
  }

  return svg;
}

export const ICON_PATHS = Object.freeze({
  chevronDown: [{ tag: 'polyline', points: '6 9 12 15 18 9' }],
  chevronLeft: [{ tag: 'polyline', points: '15 18 9 12 15 6' }],
  chevronRight: [{ tag: 'polyline', points: '9 18 15 12 9 6' }],
  arrowLeft: [
    { tag: 'line', x1: 19, y1: 12, x2: 5, y2: 12 },
    { tag: 'polyline', points: '12 19 5 12 12 5' },
  ],
  search: [
    { tag: 'circle', cx: 11, cy: 11, r: 7 },
    { tag: 'line', x1: 20, y1: 20, x2: 16.4, y2: 16.4 },
  ],
  check: [{ tag: 'polyline', points: '20 6 9 17 4 12' }],
  x: [
    { tag: 'line', x1: 18, y1: 6, x2: 6, y2: 18 },
    { tag: 'line', x1: 6, y1: 6, x2: 18, y2: 18 },
  ],
  calendar: [
    { tag: 'rect', x: 3, y: 4, width: 18, height: 18, rx: 2, ry: 2 },
    { tag: 'line', x1: 16, y1: 2, x2: 16, y2: 6 },
    { tag: 'line', x1: 8, y1: 2, x2: 8, y2: 6 },
    { tag: 'line', x1: 3, y1: 10, x2: 21, y2: 10 },
  ],
  clock: [
    { tag: 'circle', cx: 12, cy: 12, r: 9 },
    { tag: 'polyline', points: '12 7 12 12 15.5 14' },
  ],
  retry: [
    { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' },
    { tag: 'polyline', points: '3 3 3 8 8 8' },
  ],
  plus: [
    { tag: 'line', x1: 12, y1: 5, x2: 12, y2: 19 },
    { tag: 'line', x1: 5, y1: 12, x2: 19, y2: 12 },
  ],
  filter: [{ tag: 'polygon', points: '22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3' }],
  trash: [
    { tag: 'polyline', points: '3 6 5 6 21 6' },
    { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' },
    { d: 'M10 11v6' },
    { d: 'M14 11v6' },
    { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' },
  ],
  layers: [
    { tag: 'polygon', points: '12 2 2 7 12 12 22 7 12 2' },
    { tag: 'polyline', points: '2 17 12 22 22 17' },
    { tag: 'polyline', points: '2 12 12 17 22 12' },
  ],
  menu: [
    { tag: 'line', x1: 4, y1: 7, x2: 20, y2: 7 },
    { tag: 'line', x1: 4, y1: 12, x2: 20, y2: 12 },
    { tag: 'line', x1: 4, y1: 17, x2: 20, y2: 17 },
  ],
});

const ICON_DEFAULTS = Object.freeze({
  check: { strokeWidth: 2.4 },
  calendar: { strokeWidth: 1.9 },
  clock: { strokeWidth: 1.9 },
  filter: { strokeWidth: 1.9 },
  trash: { strokeWidth: 1.9 },
  layers: { strokeWidth: 1.9 },
});

/**
 * Tạo icon theo tên đã đăng ký trong ICON_PATHS.
 * @param {keyof typeof ICON_PATHS} name
 * @param {object} [opts]
 * @returns {SVGSVGElement}
 */
export function createIcon(name, opts = {}) {
  const paths = ICON_PATHS[name] || [];
  const defaults = ICON_DEFAULTS[name] || {};
  return createSvgIcon(paths, { ...defaults, ...opts });
}

export const iconChevronDown = (opts) => createIcon('chevronDown', opts);
export const iconChevronLeft = (opts) => createIcon('chevronLeft', opts);
export const iconChevronRight = (opts) => createIcon('chevronRight', opts);
export const iconArrowLeft = (opts) => createIcon('arrowLeft', opts);
export const iconSearch = (opts) => createIcon('search', opts);
export const iconCheck = (opts) => createIcon('check', opts);
export const iconX = (opts) => createIcon('x', opts);
export const iconCalendar = (opts) => createIcon('calendar', opts);
export const iconClock = (opts) => createIcon('clock', opts);
export const iconRetry = (opts) => createIcon('retry', opts);
export const iconPlus = (opts) => createIcon('plus', opts);
export const iconFilter = (opts) => createIcon('filter', opts);
export const iconTrash = (opts) => createIcon('trash', opts);
export const iconLayers = (opts) => createIcon('layers', opts);
export const iconMenu = (opts) => createIcon('menu', opts);
