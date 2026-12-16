// src/ui/motion.js — Tiện ích chuyển động dùng chung (prefersReducedMotion, getGsap, hằng số thời gian & ease).

export const DUR_FAST = 0.14;
export const DUR_STD = 0.24;
export const EASE_OUT = 'power3.out';
export const EASE_SPRING = 'back.out(1.25)';

/**
 * Kiểm tra người dùng đang bật chế độ giảm chuyển động hoặc hiệu ứng "Tốc độ" (fast).
 * @returns {boolean}
 */
export function prefersReducedMotion() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return true;
  const mode = document.documentElement?.dataset?.motion;
  if (mode === 'fast') return true;
  if (mode === 'full') return false;
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

/**
 * Lấy thể hiện GSAP toàn cục (trả về null nếu chưa tải hoặc không ở môi trường trình duyệt).
 * @returns {object|null}
 */
export function getGsap() {
  return typeof window !== 'undefined' && window.gsap ? window.gsap : null;
}
