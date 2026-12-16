// src/ui/popover-engine.js — Bộ máy định vị popover nổi dùng chung cho CustomSelect, MultiSelect & DateTimePicker.
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../app/nav-stack.js';
import { prefersReducedMotion, getGsap, EASE_OUT } from './motion.js';

const activeByGroup = new Map();
let popoverSeq = 0;

/**
 * Tạo bộ điều khiển popover nổi gắn lên document.body với định vị kẹp viewport,
 * tự lật lên/xuống, đóng khi bấm ngoài, cập nhật theo resize/scroll và tích hợp nav-stack.
 *
 * @param {{
 *   triggerEl: HTMLElement,
 *   popoverEl: HTMLElement,
 *   onClose?: (info?: { immediate: boolean }) => void,
 *   onOpen?: () => void,
 *   onKeyDown?: (ev: KeyboardEvent) => void,
 *   navId?: string,
 *   navPriority?: number,
 *   exclusiveGroup?: string|null,
 *   align?: 'start'|'end'|'left'|'right',
 *   matchTriggerWidth?: boolean,
 *   minWidth?: number,
 *   fixedWidth?: number|null,
 *   offsetY?: number,
 *   margin?: number,
 *   minSpaceBelow?: number,
 *   minHeight?: number,
 *   maxHeight?: number|null,
 *   estimatedHeight?: number|null,
 *   removeOnClose?: boolean,
 *   restoreFocusOnBack?: boolean,
 *   enterY?: number,
 *   enterDuration?: number,
 *   exitDuration?: number,
 * }} opts
 */
export function createFloatingPopover({
  triggerEl,
  popoverEl,
  onClose = null,
  onOpen = null,
  onKeyDown = null,
  navId = '',
  navPriority = NAV_PRIORITIES.POPOVER,
  exclusiveGroup = 'kv-floating-popover',
  align = 'start',
  matchTriggerWidth = true,
  minWidth = 0,
  fixedWidth = null,
  offsetY = 6,
  margin = 8,
  minSpaceBelow = 210,
  minHeight = 140,
  maxHeight = null,
  estimatedHeight = null,
  removeOnClose = true,
  restoreFocusOnBack = true,
  enterY = 5,
  enterDuration = 0.18,
  exitDuration = 0.12,
} = {}) {
  const layerId = navId || `kv-popover-${++popoverSeq}`;
  let openState = false;
  let posRafId = 0;

  function cancelScheduledPosition() {
    if (posRafId) {
      cancelAnimationFrame(posRafId);
      posRafId = 0;
    }
  }

  function schedulePosition() {
    if (posRafId) return;
    posRafId = requestAnimationFrame(() => {
      posRafId = 0;
      if (openState) position();
    });
  }

  function position() {
    if (!openState || !triggerEl?.isConnected) {
      close(true);
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const availW = Math.max(120, vw - margin * 2);

    let width = null;
    if (typeof fixedWidth === 'number' && fixedWidth > 0) {
      width = Math.min(fixedWidth, availW);
    } else if (matchTriggerWidth) {
      const targetW = Math.max(rect.width, minWidth || 0);
      width = Math.min(targetW, availW);
    } else if (minWidth > 0) {
      width = Math.min(Math.max(popoverEl.offsetWidth || 0, minWidth), availW);
    }

    if (width !== null) {
      popoverEl.style.width = `${Math.round(width)}px`;
    }
    const resolvedW = width !== null ? width : popoverEl.offsetWidth || rect.width;

    const alignEnd = align === 'end' || align === 'right';
    let left = alignEnd ? rect.right - resolvedW : rect.left;
    if (left + resolvedW > vw - margin) {
      left = vw - resolvedW - margin;
    }
    if (left < margin) {
      left = margin;
    }
    popoverEl.style.left = `${Math.round(left)}px`;

    const spaceBelow = vh - rect.bottom - (margin + 2);
    const spaceAbove = rect.top - (margin + 2);

    if (typeof maxHeight === 'number' && maxHeight > 0) {
      const preferAbove = spaceBelow < minSpaceBelow && spaceAbove > spaceBelow;
      const computedMaxH = Math.max(
        minHeight,
        Math.min(maxHeight, preferAbove ? spaceAbove - offsetY : spaceBelow - offsetY)
      );
      popoverEl.style.maxHeight = `${Math.round(computedMaxH)}px`;
      popoverEl.classList.toggle('is-above', preferAbove);
      if (preferAbove) {
        popoverEl.style.top = 'auto';
        popoverEl.style.bottom = `${Math.round(vh - rect.top + offsetY)}px`;
      } else {
        popoverEl.style.bottom = 'auto';
        popoverEl.style.top = `${Math.round(rect.bottom + offsetY)}px`;
      }
      return;
    }

    const estH = Math.min(
      popoverEl.offsetHeight || estimatedHeight || minSpaceBelow,
      Math.max(120, vh - margin * 2)
    );
    const preferAbove = spaceBelow < estH && spaceAbove > spaceBelow;
    const maxTop = Math.max(margin, vh - estH - margin);
    const top = preferAbove
      ? Math.max(margin, Math.min(maxTop, rect.top - estH - offsetY))
      : Math.max(margin, Math.min(maxTop, rect.bottom + offsetY));

    popoverEl.style.bottom = 'auto';
    popoverEl.style.top = `${Math.round(top)}px`;
    popoverEl.classList.toggle('is-above', preferAbove);
  }

  const onDocPointerDown = (e) => {
    if (!openState) return;
    if (triggerEl?.contains(e.target) || popoverEl?.contains(e.target)) return;
    close(false);
  };

  const onDocKeyDown = (e) => {
    if (!openState) return;
    onKeyDown?.(e);
  };

  const onViewportChange = (e) => {
    if (!openState) return;
    if (e && e.target && popoverEl?.contains(e.target)) return;
    schedulePosition();
  };

  function bindGlobalListeners() {
    document.addEventListener('pointerdown', onDocPointerDown, true);
    if (typeof onKeyDown === 'function') {
      document.addEventListener('keydown', onDocKeyDown, true);
    }
    window.addEventListener('resize', onViewportChange, { passive: true });
    window.addEventListener('scroll', onViewportChange, { passive: true, capture: true });
  }

  function unbindGlobalListeners() {
    document.removeEventListener('pointerdown', onDocPointerDown, true);
    if (typeof onKeyDown === 'function') {
      document.removeEventListener('keydown', onDocKeyDown, true);
    }
    window.removeEventListener('resize', onViewportChange);
    window.removeEventListener('scroll', onViewportChange, true);
  }

  function open() {
    if (openState || !triggerEl || !popoverEl) return false;

    if (exclusiveGroup) {
      const prevCloser = activeByGroup.get(exclusiveGroup);
      if (prevCloser && prevCloser !== close) {
        prevCloser(true);
      }
      activeByGroup.set(exclusiveGroup, close);
    }

    openState = true;
    if (!popoverEl.isConnected) document.body.appendChild(popoverEl);
    popoverEl.hidden = false;
    triggerEl.classList.add('is-open');
    triggerEl.setAttribute('aria-expanded', 'true');

    position();
    bindGlobalListeners();

    pushNavLayer({
      id: layerId,
      priority: navPriority,
      trackHistory: false,
      isOpen: () => openState && Boolean(triggerEl.isConnected),
      onBack: () => {
        close(false);
        if (restoreFocusOnBack) {
          triggerEl.focus?.({ preventScroll: true });
        }
      },
    });

    const gsap = getGsap();
    if (!prefersReducedMotion()) {
      const isAbove = popoverEl.classList.contains('is-above');
      const offsetStart = isAbove ? enterY : -enterY;
      if (gsap) {
        gsap.killTweensOf(popoverEl);
        gsap.fromTo(
          popoverEl,
          { autoAlpha: 0, y: offsetStart, scale: 0.97 },
          {
            autoAlpha: 1,
            y: 0,
            scale: 1,
            duration: enterDuration,
            ease: EASE_OUT,
            clearProps: 'transform,opacity,visibility',
          }
        );
      } else if (typeof popoverEl.animate === 'function') {
        popoverEl.animate(
          [
            { opacity: 0, transform: `translateY(${offsetStart}px) scale(0.97)` },
            { opacity: 1, transform: 'translateY(0) scale(1)' },
          ],
          { duration: Math.round(enterDuration * 1000), easing: 'cubic-bezier(0.23, 1, 0.32, 1)' }
        );
      }
    }

    onOpen?.();
    return true;
  }

  function finishHide() {
    if (openState) return;
    popoverEl.hidden = true;
    if (removeOnClose && popoverEl.isConnected) {
      popoverEl.remove();
    }
  }

  function close(immediate = false) {
    if (!openState) return;
    openState = false;

    if (exclusiveGroup && activeByGroup.get(exclusiveGroup) === close) {
      activeByGroup.delete(exclusiveGroup);
    }
    removeNavLayer(layerId);

    triggerEl?.classList.remove('is-open');
    triggerEl?.setAttribute('aria-expanded', 'false');
    cancelScheduledPosition();
    unbindGlobalListeners();

    const gsap = getGsap();
    if (immediate || prefersReducedMotion()) {
      if (gsap) gsap.killTweensOf(popoverEl);
      finishHide();
      onClose?.({ immediate: Boolean(immediate) });
      return;
    }

    if (gsap) {
      gsap.killTweensOf(popoverEl);
      const isAbove = popoverEl.classList.contains('is-above');
      gsap.to(popoverEl, {
        autoAlpha: 0,
        y: isAbove ? 4 : -4,
        scale: 0.98,
        duration: exitDuration,
        ease: 'power2.in',
        onComplete: () => {
          gsap.set(popoverEl, { clearProps: 'transform,opacity,visibility' });
          finishHide();
        },
      });
    } else if (typeof popoverEl.animate === 'function') {
      const anim = popoverEl.animate(
        [
          { opacity: 1, transform: 'scale(1)' },
          { opacity: 0, transform: 'scale(0.97)' },
        ],
        { duration: Math.round(exitDuration * 1000), easing: 'ease-out' }
      );
      anim.onfinish = () => finishHide();
    } else {
      finishHide();
    }

    onClose?.({ immediate: false });
  }

  function toggle() {
    if (openState) close(false);
    else open();
  }

  function destroy() {
    close(true);
    if (popoverEl?.isConnected) popoverEl.remove();
  }

  return {
    open,
    close,
    toggle,
    position,
    schedulePosition,
    isOpen: () => openState,
    destroy,
  };
}
