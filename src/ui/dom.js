// src/ui/dom.js — Tiện ích tạo DOM an toàn (không dùng innerHTML với dữ liệu người dùng).
import { prefersReducedMotion, getGsap, EASE_OUT } from './motion.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const BOOT_DOT_COORDS = [
  [22, 5.5],
  [30.25, 7.71],
  [36.29, 13.75],
  [38.5, 22],
  [36.29, 30.25],
  [30.25, 36.29],
  [22, 38.5],
  [13.75, 36.29],
  [7.71, 30.25],
  [5.5, 22],
  [7.71, 13.75],
  [13.75, 7.71],
];

export function h(tag, attrs = null, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val == null || val === false) continue;
      if (key === 'className' || key === 'class') {
        el.className = String(val);
      } else if (key === 'style' && typeof val === 'object') {
        for (const [sk, sv] of Object.entries(val)) {
          if (sv == null) continue;
          if (sk.startsWith('--')) {
            el.style.setProperty(sk, String(sv));
          } else {
            el.style[sk] = sv;
          }
        }
      } else if (key === 'dataset' && typeof val === 'object') {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv != null) el.dataset[dk] = String(dv);
        }
      } else if (key.startsWith('on') && typeof val === 'function') {
        el.addEventListener(key.slice(2).toLowerCase(), val);
      } else if (key === 'disabled' || key === 'checked' || key === 'hidden' || key === 'selected' || key === 'required' || key === 'readOnly') {
        el[key] = Boolean(val);
      } else if (key === 'value') {
        el.value = String(val);
      } else {
        el.setAttribute(key, val === true ? '' : String(val));
      }
    }
  }
  appendChildren(el, children);
  return el;
}

export function appendChildren(parent, children) {
  for (const child of children) {
    if (child == null || child === false || child === true) continue;
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function clearEl(el) {
  if (el) el.replaceChildren();
}

export function svgEl(viewBox, paths, attrs = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', attrs.fill || 'none');
  svg.setAttribute('stroke', attrs.stroke || 'currentColor');
  svg.setAttribute('stroke-width', String(attrs.strokeWidth || 1.8));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const resolvedW = attrs.width ?? attrs.size ?? null;
  const resolvedH = attrs.height ?? attrs.size ?? null;
  if (resolvedW != null) svg.setAttribute('width', String(resolvedW));
  if (resolvedH != null) svg.setAttribute('height', String(resolvedH));
  const cls = attrs.className || attrs.class || '';
  if (cls) svg.setAttribute('class', String(cls));
  if (attrs.ariaLabel) {
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', String(attrs.ariaLabel));
  } else {
    svg.setAttribute('aria-hidden', 'true');
  }
  for (const spec of paths) {
    const node = document.createElementNS(SVG_NS, spec.tag || 'path');
    for (const [k, v] of Object.entries(spec)) {
      if (k === 'tag') continue;
      node.setAttribute(k, String(v));
    }
    svg.appendChild(node);
  }
  return svg;
}

export function iconClose() {
  return svgEl('0 0 24 24', [
    { tag: 'line', x1: 18, y1: 6, x2: 6, y2: 18 },
    { tag: 'line', x1: 6, y1: 6, x2: 18, y2: 18 },
  ], { strokeWidth: 2 });
}

export function iconMenu() {
  return svgEl('0 0 24 24', [
    { tag: 'line', x1: 4, y1: 7, x2: 20, y2: 7 },
    { tag: 'line', x1: 4, y1: 12, x2: 20, y2: 12 },
    { tag: 'line', x1: 4, y1: 17, x2: 20, y2: 17 },
  ], { strokeWidth: 2 });
}

export function iconSearch() {
  return svgEl('0 0 24 24', [
    { tag: 'circle', cx: 11, cy: 11, r: 7 },
    { tag: 'line', x1: 20, y1: 20, x2: 16.4, y2: 16.4 },
  ], { strokeWidth: 2 });
}

export function iconShield() {
  return svgEl('0 0 24 24', [
    { d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' },
  ]);
}

export function iconClass() {
  return svgEl('0 0 24 24', [
    { d: 'M22 10L12 5 2 10l10 5 10-5z' },
    { d: 'M6 12v5c0 1.6 2.7 3 6 3s6-1.4 6-3v-5' },
  ]);
}

export function iconInbox() {
  return svgEl('0 0 24 24', [
    { tag: 'polyline', points: '22 12 16 12 14 15 10 15 8 12 2 12' },
    { d: 'M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z' },
  ]);
}

export function iconSchool() {
  return svgEl('0 0 24 24', [
    { d: 'M3 21h18' },
    { d: 'M5 21V9l7-5 7 5v12' },
    { d: 'M9 21v-6h6v6' },
    { d: 'M10 10h4' },
  ]);
}

export function iconSliders() {
  return svgEl('0 0 24 24', [
    { tag: 'line', x1: 4, y1: 21, x2: 4, y2: 14 },
    { tag: 'line', x1: 4, y1: 10, x2: 4, y2: 3 },
    { tag: 'line', x1: 12, y1: 21, x2: 12, y2: 12 },
    { tag: 'line', x1: 12, y1: 8, x2: 12, y2: 3 },
    { tag: 'line', x1: 20, y1: 21, x2: 20, y2: 16 },
    { tag: 'line', x1: 20, y1: 12, x2: 20, y2: 3 },
    { tag: 'line', x1: 1, y1: 14, x2: 7, y2: 14 },
    { tag: 'line', x1: 9, y1: 8, x2: 15, y2: 8 },
    { tag: 'line', x1: 17, y1: 16, x2: 23, y2: 16 },
  ]);
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export function slugifyVi(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function renderStateBox(kind, message, action = null, opts = null) {
  const inline = Boolean(opts?.inline || action?.inline);
  const cls = `kv-app-state is-${kind}${inline ? ' is-inline' : ''}`;

  if (kind === 'loading') {
    const label = String(message || 'Đang tải dữ liệu...');
    const spinner = svgEl(
      '0 0 44 44',
      BOOT_DOT_COORDS.map(([cx, cy], idx) => ({
        tag: 'circle',
        cx,
        cy,
        r: '2.1',
        style: `--i:${idx}`,
      })),
      { fill: '#eef1f6', stroke: 'none' }
    );
    spinner.classList.add('kv-boot-dots', 'kv-app-dots');
    return h(
      'div',
      {
        className: cls,
        role: 'status',
        'aria-live': 'polite',
        'aria-label': label,
        dataset: { mountedAt: String(Date.now()) },
      },
      spinner,
      h('span', { className: 'kv-sr-only' }, label)
    );
  }

  const box = h('div', { className: cls });
  box.appendChild(h('p', { className: 'kv-app-state-msg' }, message));
  if (action && action.label && typeof action.onClick === 'function') {
    box.appendChild(
      h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: action.onClick }, action.label)
    );
  }
  return box;
}

const hostSwapSeq = new WeakMap();

export function revealChildrenCascade(container, { targets: customTargets = null } = {}) {
  if (!container) return;
  try {
    container.dispatchEvent(new CustomEvent('kv:content-revealed', { bubbles: true }));
  } catch {
    // Bỏ qua nếu môi trường không hỗ trợ CustomEvent
  }

  const rawTargets = customTargets
    ? Array.from(customTargets)
    : Array.from(container.children).filter(
        (el) =>
          el instanceof HTMLElement &&
          !el.hidden &&
          !el.classList.contains('kv-sr-only') &&
          !el.classList.contains('is-loading')
      );

  // Nếu container chỉ bọc 1 wrapper .kv-app-stack duy nhất -> animate các phần tử bên trong wrapper đó để hiệu ứng chạy từ trên xuống rõ ràng
  let targets = rawTargets;
  if (
    !customTargets &&
    targets.length === 1 &&
    targets[0].classList.contains('kv-app-stack') &&
    targets[0].children.length > 1
  ) {
    targets = Array.from(targets[0].children).filter(
      (el) => el instanceof HTMLElement && !el.hidden && !el.classList.contains('kv-sr-only')
    );
  }

  const gsap = getGsap();
  if (!targets.length || !gsap) return;
  gsap.killTweensOf(targets);

  if (prefersReducedMotion()) {
    gsap.fromTo(
      targets,
      { opacity: 0 },
      { opacity: 1, duration: 0.11, ease: 'power1.out', overwrite: 'auto', clearProps: 'opacity' }
    );
    return;
  }

  gsap.fromTo(
    targets,
    { autoAlpha: 0, y: -10 },
    {
      autoAlpha: 1,
      y: 0,
      duration: 0.26,
      ease: EASE_OUT,
      stagger: (idx) => Math.min(idx, 10) * 0.036,
      overwrite: 'auto',
      clearProps: 'transform,opacity,visibility',
    }
  );
}

export function swapLoadingToContent(host, mountFn, opts = {}) {
  if (!host || typeof mountFn !== 'function') return Promise.resolve();
  const nextSeq = (hostSwapSeq.get(host) || 0) + 1;
  hostSwapSeq.set(host, nextSeq);

  const loader = host.querySelector(':scope > .kv-app-state.is-loading') || host.querySelector('.kv-app-state.is-loading');
  const mountedAt = loader ? Number(loader.dataset?.mountedAt || 0) : 0;
  const elapsed = mountedAt > 0 ? Date.now() - mountedAt : 999;

  const commitMount = () => {
    if (hostSwapSeq.get(host) !== nextSeq) return;
    if (opts.clear !== false) {
      clearEl(host);
    } else if (loader && loader.parentNode) {
      loader.remove();
    }
    mountFn();
    revealChildrenCascade(host, opts);
  };

  const gsap = getGsap();
  if (loader && gsap && !prefersReducedMotion() && elapsed >= 65) {
    gsap.killTweensOf(loader);
    return new Promise((resolve) => {
      gsap.to(loader, {
        autoAlpha: 0,
        scale: 0.92,
        duration: 0.13,
        ease: 'power2.out',
        overwrite: 'auto',
        onComplete: () => {
          commitMount();
          resolve();
        },
      });
    });
  }

  commitMount();
  return Promise.resolve();
}

export function cancelHostSwap(host) {
  if (!host) return;
  hostSwapSeq.set(host, (hostSwapSeq.get(host) || 0) + 1);
}

/**
 * Tạo ô tìm kiếm thống nhất kèm icon kính lúp (dùng lại khung .kv-shell-search-box).
 * @param {{ placeholder?: string, value?: string, ariaLabel?: string, className?: string, style?: object, onInput?: (val: string, ev: Event) => void }} [opts]
 * @returns {{ element: HTMLElement, input: HTMLInputElement }}
 */
export function createSearchInputBox({
  placeholder = 'Tìm kiếm...',
  value = '',
  ariaLabel = '',
  className = '',
  style = null,
  onInput = null,
} = {}) {
  const input = h('input', {
    type: 'search',
    className: 'kv-app-input kv-shell-search-input',
    placeholder,
    value,
    autocomplete: 'off',
    'aria-label': ariaLabel || placeholder,
    onInput: onInput ? (ev) => onInput(input.value, ev) : null,
  });

  const element = h(
    'div',
    {
      className: ['kv-shell-search-box', 'is-inline', className].filter(Boolean).join(' '),
      style,
    },
    h('span', { className: 'kv-shell-search-icon', 'aria-hidden': 'true' }, iconSearch()),
    input
  );

  return { element, input };
}
