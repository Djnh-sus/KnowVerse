// src/ui/shell/page-loader.js — Module loader 12 chấm tròn tái sử dụng & hiệu ứng hiện nội dung từ trên xuống.
import { h, clearEl, svgEl } from '../dom.js';

const LOADER_DOT_COORDS = [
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

const transitionSeqMap = new WeakMap();

/**
 * Kiểm tra người dùng có đang bật chế độ giảm chuyển động hoặc hiệu ứng "Tốc độ" (fast) không.
 * @returns {boolean}
 */
export function isShellMotionReduced() {
  if (typeof window === 'undefined') return true;
  if (document.documentElement?.dataset?.motion === 'fast') return true;
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

/**
 * Tạo SVG vòng 12 chấm tròn xoay đồng bộ với màn chờ khởi động (#kvBoot).
 * @param {{ size?: number, className?: string }} [opts]
 * @returns {SVGSVGElement}
 */
export function createDotsLoaderSvg({ size = 40, className = '' } = {}) {
  const svg = svgEl(
    '0 0 44 44',
    LOADER_DOT_COORDS.map(([cx, cy], idx) => ({
      tag: 'circle',
      cx,
      cy,
      r: '2.1',
      style: `--i:${idx}`,
    })),
    { fill: '#eef1f6', stroke: 'none' }
  );
  svg.classList.add('kv-boot-dots', 'kv-shell-dots');
  if (className) {
    className
      .split(/\s+/)
      .filter(Boolean)
      .forEach((cls) => svg.classList.add(cls));
  }
  svg.style.width = `${size}px`;
  svg.style.height = `${size}px`;
  return svg;
}

/**
 * Tạo khung loader 12 chấm căn giữa dùng cho trang toàn màn hoặc vùng tải dữ liệu.
 * @param {{ label?: string, fullscreen?: boolean, size?: number }} [opts]
 * @returns {HTMLElement}
 */
export function createPageLoaderElement({ label = 'Đang tải dữ liệu...', fullscreen = false, size = 40 } = {}) {
  return h(
    'div',
    {
      className: `kv-shell-loader${fullscreen ? ' is-fullscreen' : ''}`,
      role: 'status',
      'aria-live': 'polite',
      'aria-label': label,
      dataset: { mountedAt: String(Date.now()) },
    },
    createDotsLoaderSvg({ size }),
    h('span', { className: 'kv-sr-only' }, label)
  );
}

/**
 * Thu thập danh sách khối con trực tiếp cần chạy hiệu ứng hiện từ trên xuống dưới.
 * @param {HTMLElement} container
 * @param {Iterable<HTMLElement>|null} customTargets
 * @returns {HTMLElement[]}
 */
function resolveRevealTargets(container, customTargets = null) {
  if (!container) return [];
  if (customTargets) {
    return Array.from(customTargets).filter((el) => el instanceof HTMLElement && !el.hidden);
  }
  let targets = Array.from(container.children).filter(
    (el) =>
      el instanceof HTMLElement &&
      !el.hidden &&
      !el.classList.contains('kv-sr-only') &&
      !el.classList.contains('kv-shell-loader') &&
      !el.classList.contains('is-loading')
  );
  if (
    targets.length === 1 &&
    (targets[0].classList.contains('kv-app-stack') || targets[0].classList.contains('kv-shell-stack')) &&
    targets[0].children.length > 1
  ) {
    targets = Array.from(targets[0].children).filter(
      (el) => el instanceof HTMLElement && !el.hidden && !el.classList.contains('kv-sr-only')
    );
  }
  return targets;
}

/**
 * Chạy hiệu ứng hiện từng phần từ trên xuống dưới sau khi trang tải xong.
 * @param {HTMLElement} container
 * @param {{ targets?: Iterable<HTMLElement>|null }} [opts]
 */
export function revealTopToBottom(container, { targets: customTargets = null } = {}) {
  const targets = resolveRevealTargets(container, customTargets);
  if (!targets.length || !window.gsap) return;

  window.gsap.killTweensOf(targets);

  if (isShellMotionReduced()) {
    window.gsap.fromTo(
      targets,
      { opacity: 0 },
      { opacity: 1, duration: 0.11, ease: 'power1.out', overwrite: 'auto', clearProps: 'opacity' }
    );
    return;
  }

  window.gsap.fromTo(
    targets,
    { autoAlpha: 0, y: -10 },
    {
      autoAlpha: 1,
      y: 0,
      duration: 0.28,
      ease: 'power3.out',
      stagger: (idx) => Math.min(idx, 10) * 0.036,
      overwrite: 'auto',
      clearProps: 'transform,opacity,visibility',
    }
  );
}

/**
 * Chờ một khoảng thời gian ngắn (ms) dùng cho nhịp giữ loader mượt mà.
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delayMs(ms) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Làm mờ loader hiện tại trước khi gắn nội dung thật.
 * @param {HTMLElement|null} loaderEl
 * @returns {Promise<void>}
 */
function fadeOutLoader(loaderEl) {
  if (!loaderEl || !window.gsap || isShellMotionReduced()) {
    loaderEl?.remove();
    return Promise.resolve();
  }
  window.gsap.killTweensOf(loaderEl);
  return new Promise((resolve) => {
    window.gsap.to(loaderEl, {
      autoAlpha: 0,
      scale: 0.9,
      duration: 0.14,
      ease: 'power2.out',
      overwrite: 'auto',
      onComplete: () => {
        loaderEl.remove();
        resolve();
      },
    });
  });
}

/**
 * Hủy chuỗi chuyển cảnh đang chạy trên một khung đích.
 * @param {HTMLElement} host
 */
export function cancelPageTransition(host) {
  if (!host) return;
  transitionSeqMap.set(host, (transitionSeqMap.get(host) || 0) + 1);
}

/**
 * Chuẩn hóa quy trình chuyển trang: hiện loader 12 chấm -> chạy tác vụ tải -> ẩn loader -> gắn DOM -> hiện từ trên xuống.
 * @param {HTMLElement} host
 * @param {() => Promise<(() => void)|void>|(() => void)|void} loadAndMountFn
 * @param {{ label?: string, minDelayMs?: number, fullscreen?: boolean }} [opts]
 * @returns {Promise<boolean>}
 */
export async function runPageLoadTransition(
  host,
  loadAndMountFn,
  { label = 'Đang tải...', minDelayMs = 150, fullscreen = false } = {}
) {
  if (!host || typeof loadAndMountFn !== 'function') return false;
  const seq = (transitionSeqMap.get(host) || 0) + 1;
  transitionSeqMap.set(host, seq);

  clearEl(host);
  const loaderEl = createPageLoaderElement({ label, fullscreen });
  host.appendChild(loaderEl);

  const startedAt = Date.now();
  const minHold = isShellMotionReduced() ? 0 : minDelayMs;

  let mountCallback = null;
  try {
    const result = await loadAndMountFn();
    if (typeof result === 'function') {
      mountCallback = result;
    }
  } catch (err) {
    if (transitionSeqMap.get(host) !== seq) return false;
    loaderEl.remove();
    throw err;
  }

  if (transitionSeqMap.get(host) !== seq) return false;
  const elapsed = Date.now() - startedAt;
  if (minHold > elapsed) {
    await delayMs(minHold - elapsed);
  }
  if (transitionSeqMap.get(host) !== seq) return false;

  await fadeOutLoader(loaderEl);
  if (transitionSeqMap.get(host) !== seq) return false;

  if (mountCallback) {
    clearEl(host);
    mountCallback();
  }
  revealTopToBottom(host);
  return true;
}
