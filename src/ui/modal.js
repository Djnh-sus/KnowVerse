// src/ui/modal.js — Quản lý overlay dùng chung: đồng bộ portal.js, GSAP GPU-only, Lenis mượt & chặn đóng khi quay về tầng trước.
import { h, iconClose } from './dom.js';
import { pushContentRoute } from '../app/content-router.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../app/nav-stack.js';

const openStack = [];
const activeLenis = new Set();
const lenisByWrapper = new WeakMap();
const lenisCtrlByWrapper = new WeakMap();
let navLayerSeq = 0;
let lenisTickerBound = false;
let savedLiteScrollY = null;

export function prefersReducedMotion() {
  if (document.documentElement.dataset.motion === 'fast') return true;
  if (document.documentElement.dataset.motion === 'full') return false;
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function ensureLenisTicker() {
  if (lenisTickerBound || !window.gsap) return;
  lenisTickerBound = true;
  window.gsap.ticker.add((time) => {
    if (!activeLenis.size) return;
    const ms = time * 1000;
    for (const inst of activeLenis) {
      inst.raf(ms);
    }
  });
}

export function attachScopedLenis(wrapperEl, contentEl) {
  if (!window.Lenis || !wrapperEl || prefersReducedMotion()) return null;
  try {
    ensureLenisTicker();
    const instance = new window.Lenis({
      wrapper: wrapperEl,
      content: contentEl || wrapperEl.firstElementChild || wrapperEl,
      lerp: 0.14,
      wheelMultiplier: 0.92,
      touchMultiplier: 1.08,
      naiveDimensions: true,
      allowNestedScroll: true,
      autoRaf: !window.gsap,
    });
    activeLenis.add(instance);
    lenisByWrapper.set(wrapperEl, instance);
    let destroyed = false;
    let paused = false;
    const ctrl = {
      instance,
      pause() {
        if (destroyed || paused) return;
        paused = true;
        activeLenis.delete(instance);
        try {
          instance.stop?.();
        } catch {
          // Bỏ qua nếu DOM đã tách
        }
      },
      resume() {
        if (destroyed || !paused) return;
        paused = false;
        activeLenis.add(instance);
        try {
          instance.start?.();
        } catch {
          // Bỏ qua nếu DOM đã tách
        }
      },
      isPaused() {
        return paused;
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        paused = false;
        activeLenis.delete(instance);
        if (lenisByWrapper.get(wrapperEl) === instance) {
          lenisByWrapper.delete(wrapperEl);
        }
        if (lenisCtrlByWrapper.get(wrapperEl) === ctrl) {
          lenisCtrlByWrapper.delete(wrapperEl);
        }
        try {
          instance.destroy();
        } catch {
          // Bỏ qua nếu DOM đã tách
        }
      },
    };
    lenisCtrlByWrapper.set(wrapperEl, ctrl);
    return ctrl;
  } catch {
    return null;
  }
}

function syncBodyOverlayState() {
  const hasAppOpen = openStack.length > 0;
  const hasPortalOpen = ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].some((sel) => {
    const el = document.querySelector(sel);
    return el && !el.hidden;
  });
  const anyOpen = hasAppOpen || hasPortalOpen;
  const wasOpen = document.body.classList.contains('kv-modal-open');
  const isLiteHost = document.body.classList.contains('lite') && !document.body.classList.contains('kv-shell-open');

  if (anyOpen && !wasOpen && isLiteHost) {
    savedLiteScrollY = Math.max(0, window.scrollY || 0);
    window.LiteMotionFX?.stopPageLenis?.();
  }

  document.body.classList.toggle('kv-modal-open', anyOpen);
  window.KnowVerse3D?.setOverlayOpen?.(anyOpen || document.body.classList.contains('kv-shell-open'));
  window.KV_SHELL?.refreshDockVisibility?.();

  if (!anyOpen && wasOpen && isLiteHost && !document.body.classList.contains('scroll-locked')) {
    const restoreY = typeof savedLiteScrollY === 'number' ? savedLiteScrollY : null;
    savedLiteScrollY = null;
    if (restoreY !== null && Math.abs((window.scrollY || 0) - restoreY) > 1) {
      if (window.LiteMotionFX?.scrollPageInstant) {
        window.LiteMotionFX.scrollPageInstant(restoreY);
      } else {
        window.scrollTo({ top: restoreY, left: 0, behavior: 'instant' });
      }
    }
    window.LiteMotionFX?.startPageLenis?.();
  }
}

export function closeAccountDropdown() {
  const menu = document.querySelector('#menu');
  const avatar = document.querySelector('#avatar');
  removeNavLayer('kv-portal-menu');
  if (menu) {
    menu._closing = false;
    if (!menu.hidden) {
      menu.hidden = true;
      menu.style.pointerEvents = '';
      if (window.gsap) {
        window.gsap.killTweensOf(menu);
        window.gsap.set(menu, { clearProps: 'transform,opacity' });
      }
    }
  }
  if (avatar) avatar.setAttribute('aria-expanded', 'false');
}

function closeOpenPortalModals() {
  ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].forEach((sel) => {
    const el = document.querySelector(sel);
    if (el && !el.hidden) {
      const p = el.querySelector('.kv-modal-panel');
      if (window.gsap) {
        window.gsap.killTweensOf([el, p].filter(Boolean));
        window.gsap.set([el, p].filter(Boolean), { clearProps: 'transform,opacity' });
      }
      el._closing = false;
      el.hidden = true;
      el.style.pointerEvents = '';
      el.classList.remove('is-handoff-out', 'is-handoff-in');
      if (el.id) removeNavLayer(`kv-portal-${el.id}`);
    }
  });
}

function iconBackArrow() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M15 18l-6-6 6-6');
  svg.appendChild(p);
  return svg;
}

function resolveBackdropScrollEl(prevOverlayHandle) {
  if (prevOverlayHandle?.body) {
    return prevOverlayHandle.body.querySelector?.('.kv-manage-scroll, .kv-app-body') || prevOverlayHandle.body;
  }
  return document.querySelector(
    '#kvShellPage:not([hidden]) .kv-shell-layer:not([hidden]):not(.is-obscured) > .kv-shell-scroll'
  );
}

export function openOverlay(options = {}) {
  closeAccountDropdown();
  if (openStack.length === 0) {
    closeOpenPortalModals();
  }

  const {
    id = '',
    title = '',
    subtitle = '',
    size = 'narrow', // 'narrow' | 'medium' | 'detail' | 'wide' | 'full' | 'page'
    isDialog = false,
    accentVars = null,
    subjectPill = '',
    backLabel = 'Quay về',
    routePath = null,
    closeOnBackdrop = size !== 'page',
    onClose = null,
    beforeClose = null,
    renderBody = null,
    headerExtra = null,
  } = options;

  const isPage = size === 'page';
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const zIndex = 74 + openStack.length * 2;
  const titleId = id ? `${id}-title` : `kv-ov-title-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  const dialogCls = isDialog ? ' is-dialog' : '';
  const overlay = h('div', {
    id: id || null,
    className: `kv-portal-overlay kv-app-overlay is-${size}${dialogCls}`,
    role: 'dialog',
    'aria-modal': 'true',
    'aria-labelledby': title ? titleId : null,
    style: { zIndex: String(zIndex) },
  });

  if (accentVars && typeof accentVars === 'object') {
    for (const [k, v] of Object.entries(accentVars)) {
      if (v) overlay.style.setProperty(k, String(v));
    }
  }

  const panelClass =
    size === 'narrow'
      ? `kv-modal-panel is-narrow kv-app-panel is-narrow${dialogCls}`
      : `kv-modal-panel kv-app-panel is-${size}${dialogCls}`;
  const panel = h('div', { className: panelClass });

  const closeBtn = isPage
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-page-back-btn',
          'aria-label': backLabel,
          onClick: () => handle.requestClose(),
        },
        iconBackArrow(),
        h('span', null, backLabel)
      )
    : h(
        'button',
        {
          type: 'button',
          className: 'kv-close-btn',
          'aria-label': 'Đóng',
          onClick: () => handle.requestClose(),
        },
        iconClose()
      );

  const subjectPillEl = isPage && subjectPill
    ? h('span', { className: 'kv-page-subject-pill' }, subjectPill)
    : null;

  const headLeft = h(
    'div',
    { className: 'kv-app-head-left' },
    title ? h('h2', { id: titleId, className: 'kv-modal-title' }, title) : null,
    subtitle ? h('p', { className: 'kv-modal-sub' }, subtitle) : null
  );

  const headExtraSlot = h('div', { className: 'kv-app-head-extra' }, headerExtra);
  const headRight = isPage
    ? h('div', { className: 'kv-app-head-right' }, headExtraSlot)
    : h('div', { className: 'kv-app-head-right' }, headExtraSlot, closeBtn);
  const head = isPage
    ? h('div', { className: 'kv-sheet-top kv-app-head kv-page-bar' }, closeBtn, subjectPillEl, headLeft, headRight)
    : h('div', { className: 'kv-sheet-top kv-app-head' }, headLeft, headRight);
  const body = h('div', { className: 'kv-app-body', 'data-lenis-prevent': '' });

  panel.append(head, body);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  let closed = false;
  let beforeCloseFn = typeof beforeClose === 'function' ? beforeClose : null;
  const navId = `kv-overlay-${++navLayerSeq}`;
  const cleanups = [];
  const releaseRoute = routePath ? pushContentRoute(routePath, () => handle.close()) : null;
  if (releaseRoute) cleanups.push(releaseRoute);

  // Ghi nhận vị trí cuộn của overlay hoặc trang toàn màn bên dưới và tạm dừng (gỡ khỏi activeLenis) Lenis cha để không tốn 60fps hay giật khi đóng
  const prevOverlayHandle = openStack.length > 0 ? openStack[openStack.length - 1] : null;
  const prevScrollEl = resolveBackdropScrollEl(prevOverlayHandle);
  const prevScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;
  const prevScrollCtrl = prevScrollEl ? lenisCtrlByWrapper.get(prevScrollEl) || null : null;
  const prevScrollLenis = prevScrollCtrl?.instance || (prevScrollEl ? lenisByWrapper.get(prevScrollEl) || null : null);
  const pausedByOverlay = Boolean(prevScrollCtrl && !prevScrollCtrl.isPaused());
  if (pausedByOverlay) {
    prevScrollCtrl.pause();
  } else if (!prevScrollCtrl && prevScrollLenis && typeof prevScrollLenis.stop === 'function') {
    prevScrollLenis.stop();
  }

  const handle = {
    overlay,
    panel,
    body,
    head,
    closeBtn,
    locked: false,
    onCleanup(fn) {
      if (typeof fn === 'function') cleanups.push(fn);
    },
    setBeforeClose(fn) {
      beforeCloseFn = typeof fn === 'function' ? fn : null;
    },
    setCloseLabel(label) {
      if (label) closeBtn.setAttribute('aria-label', String(label));
    },
    setHeaderExtra(...nodes) {
      headExtraSlot.replaceChildren();
      for (const n of nodes) {
        if (n) headExtraSlot.appendChild(n);
      }
    },
    setArtifactFullscreen(enabled) {
      const on = Boolean(enabled);
      overlay.classList.toggle('is-artifact-page', on);
      panel.classList.toggle('is-artifact-page', on);
    },
    setAccentVars(vars) {
      if (!vars || typeof vars !== 'object') return;
      for (const [k, v] of Object.entries(vars)) {
        if (v) overlay.style.setProperty(k, String(v));
      }
    },
    setSize(nextSize) {
      for (const s of ['narrow', 'medium', 'detail', 'wide', 'full', 'page']) {
        overlay.classList.remove(`is-${s}`);
        panel.classList.remove(`is-${s}`);
      }
      overlay.classList.add(`is-${nextSize}`);
      panel.classList.add(`is-${nextSize}`);
    },
    setTitle(nextTitle, nextSub) {
      const tEl = headLeft.querySelector('.kv-modal-title');
      if (tEl && nextTitle != null) tEl.textContent = String(nextTitle);
      if (nextSub !== undefined) {
        let sEl = headLeft.querySelector('.kv-modal-sub');
        if (!sEl && nextSub) {
          sEl = h('p', { className: 'kv-modal-sub' });
          headLeft.appendChild(sEl);
        }
        if (sEl) {
          sEl.textContent = nextSub || '';
          sEl.hidden = !nextSub;
        }
      }
    },
    requestClose() {
      if (closed || handle.locked) return false;
      if (beforeCloseFn) {
        const allowClose = beforeCloseFn();
        if (allowClose === false) return false;
      }
      handle.close();
      return true;
    },
    close(immediate = false) {
      if (closed) return;
      closed = true;

      const idx = openStack.indexOf(handle);
      if (idx >= 0) openStack.splice(idx, 1);
      removeNavLayer(navId);

      for (const fn of cleanups) {
        try {
          fn();
        } catch (err) {
          console.error('[KV_MODAL] cleanup error:', err);
        }
      }
      cleanups.length = 0;

      const finish = () => {
        if (window.gsap) window.gsap.killTweensOf([overlay, panel]);
        overlay.remove();
        syncBodyOverlayState();
        if (prevFocus && prevFocus.isConnected && openStack.length === 0) {
          prevFocus.focus({ preventScroll: true });
        }
        if (prevScrollEl && prevScrollEl.isConnected) {
          const targetTop = Math.max(0, Number(prevScrollTop) || 0);
          const ctrlStillAlive = prevScrollCtrl && lenisCtrlByWrapper.get(prevScrollEl) === prevScrollCtrl;
          if (ctrlStillAlive && pausedByOverlay) {
            prevScrollCtrl.resume();
          }
          if (prevScrollLenis && activeLenis.has(prevScrollLenis)) {
            prevScrollLenis.dimensions?.resize?.();
            const prevTop = prevScrollEl.scrollTop || 0;
            prevScrollLenis.scrollTo?.(targetTop, { immediate: true, force: true });
            if (Math.abs((prevScrollEl.scrollTop || 0) - targetTop) > 1) {
              prevScrollEl.scrollTop = targetTop;
            }
            if (Math.abs((prevScrollEl.scrollTop || 0) - prevTop) > 1) {
              prevScrollLenis.preventNextNativeScrollEvent?.();
            }
            prevScrollLenis.reset?.();
            prevScrollLenis.start?.();
            if (Math.abs((prevScrollLenis.targetScroll ?? 0) - (prevScrollEl.scrollTop || 0)) > 1) {
              prevScrollLenis.reset?.();
            }
          } else if (Math.abs((prevScrollEl.scrollTop || 0) - targetTop) > 1) {
            prevScrollEl.scrollTop = targetTop;
          }
        }
        try {
          onClose?.();
        } catch (err) {
          console.error('[KV_MODAL] onClose error:', err);
        }
      };

      if (immediate || !window.gsap || prefersReducedMotion()) {
        finish();
        return;
      }

      overlay.style.pointerEvents = 'none';
      window.gsap.killTweensOf([overlay, panel]);
      if (isPage) {
        window.gsap.to(panel, { opacity: 0, duration: 0.16, ease: 'power2.out' });
        window.gsap.to(overlay, { opacity: 0, duration: 0.18, ease: 'power2.out', onComplete: finish });
      } else {
        window.gsap.to(panel, { opacity: 0, y: 14, scale: 0.92, duration: 0.2, ease: 'power3.out' });
        window.gsap.to(overlay, { opacity: 0, duration: 0.2, ease: 'power2.out', onComplete: finish });
      }
    },
  };

  overlay.addEventListener('click', (e) => {
    if (closeOnBackdrop && e.target === overlay && !handle.locked) {
      handle.requestClose();
    }
  });

  openStack.push(handle);
  pushNavLayer({
    id: navId,
    priority: NAV_PRIORITIES.MODAL,
    trackHistory: !routePath,
    externalHistory: Boolean(routePath),
    isOpen: () => !closed && overlay.isConnected,
    onBack: () => handle.requestClose(),
  });
  syncBodyOverlayState();

  if (typeof renderBody === 'function') {
    renderBody(body, handle);
  }

  if (window.gsap && !prefersReducedMotion()) {
    window.gsap.killTweensOf([overlay, panel]);
    if (isPage) {
      window.gsap.fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.2, ease: 'power2.out', clearProps: 'opacity' });
      window.gsap.fromTo(
        panel,
        { opacity: 0 },
        { opacity: 1, duration: 0.22, ease: 'power2.out', clearProps: 'opacity' }
      );
    } else {
      window.gsap.fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.22, ease: 'power2.out', clearProps: 'opacity' });
      window.gsap.fromTo(
        panel,
        { opacity: 0, y: 18, scale: 0.91 },
        { opacity: 1, y: 0, scale: 1, duration: 0.34, ease: 'back.out(1.25)', clearProps: 'transform,opacity' }
      );
    }
  }

  closeBtn.focus({ preventScroll: true });
  return handle;
}

export function closeAllOverlays() {
  while (openStack.length > 0) {
    openStack[openStack.length - 1].close(true);
  }
}

export function openConfirmDialog({
  title = 'Xác nhận',
  message = '',
  confirmText = 'Xác nhận',
  cancelText = 'Hủy',
  danger = false,
  inputLabel = '',
  inputPlaceholder = '',
  inputRequired = false,
  onConfirm,
}) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    openOverlay({
      title,
      size: 'narrow',
      isDialog: true,
      onClose: () => finish(null),
      renderBody(body, modal) {
        const wrap = h('div', { className: 'kv-app-stack' });
        if (message) {
          wrap.appendChild(h('p', { className: 'kv-app-desc' }, message));
        }
        let inputEl = null;
        let errEl = null;
        if (inputLabel) {
          errEl = h('p', { className: 'kv-app-err', hidden: true });
          inputEl = h('textarea', {
            className: 'kv-app-textarea',
            rows: 3,
            placeholder: inputPlaceholder,
          });
          inputEl.addEventListener('input', () => {
            if (errEl) errEl.hidden = true;
          });
          wrap.appendChild(
            h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, inputLabel), inputEl, errEl)
          );
        }

        const cancelBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost',
            onClick: () => modal.close(),
          },
          cancelText
        );

        const okBtn = h(
          'button',
          {
            type: 'button',
            className: `kv-app-btn ${danger ? 'is-danger' : 'is-primary'}`,
            onClick: async () => {
              const val = inputEl ? inputEl.value.trim() : true;
              if (inputRequired && !val) {
                if (errEl) {
                  errEl.textContent = 'Cần nhập nội dung bắt buộc.';
                  errEl.hidden = false;
                }
                inputEl?.focus();
                return;
              }
              okBtn.disabled = true;
              cancelBtn.disabled = true;
              modal.locked = true;
              try {
                if (typeof onConfirm === 'function') {
                  const keepOpen = await onConfirm(val);
                  if (keepOpen === false) {
                    okBtn.disabled = false;
                    cancelBtn.disabled = false;
                    modal.locked = false;
                    return;
                  }
                }
                finish(val);
                modal.close();
              } catch (err) {
                okBtn.disabled = false;
                cancelBtn.disabled = false;
                modal.locked = false;
                if (errEl) {
                  errEl.textContent = err?.message || 'Có lỗi xảy ra, thử lại sau.';
                  errEl.hidden = false;
                }
              }
            },
          },
          confirmText
        );

        wrap.appendChild(h('div', { className: 'kv-app-actions-end' }, cancelBtn, okBtn));
        body.appendChild(wrap);
        if (inputEl) requestAnimationFrame(() => inputEl.focus());
      },
    });
  });
}
