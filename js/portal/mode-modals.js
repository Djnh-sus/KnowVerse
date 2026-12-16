/* js/portal/mode-modals.js
 * Quản lý tiện ích modal chung của portal, màn chọn chế độ lần đầu (#modeOverlay) kèm gợi ý theo thiết bị,
 * và bảng đổi giao diện (#modeSwitchOverlay — giữ nguyên bản vá dismissModeSwitchOverlay cho Esc/Back từ hồ sơ).
 */
(() => {
  'use strict';

  const $ = (s) => document.querySelector(s);
  const PORTAL_NAV_MODAL_IDS = new Set(['accountOverlay', 'settingsOverlay', 'modeSwitchOverlay']);

  function hasWebGL2Support() {
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl2');
      if (!gl) return false;
      const loseExt = gl.getExtension('WEBGL_lose_context');
      if (loseExt && typeof loseExt.loseContext === 'function') {
        loseExt.loseContext();
      }
      return true;
    } catch {
      return false;
    }
  }

  // Hàm thuần đánh giá cấu hình thiết bị để gợi ý chế độ giao diện phù hợp (không ép buộc lựa chọn)
  function detectRecommendedUiMode() {
    if (!hasWebGL2Support()) return 'lite';

    const prefersReducedMotion = Boolean(
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
    if (prefersReducedMotion) return 'lite';

    const isSmallTouch = Boolean(
      window.matchMedia &&
        window.matchMedia('(pointer: coarse)').matches &&
        (window.innerWidth || document.documentElement.clientWidth || 0) < 768
    );
    if (isSmallTouch) return 'lite';

    const mem = Number(navigator.deviceMemory);
    if (Number.isFinite(mem) && mem > 0 && mem <= 4) return 'lite';

    const cores = Number(navigator.hardwareConcurrency);
    if (Number.isFinite(cores) && cores > 0 && cores <= 4) return 'lite';

    return '3d';
  }

  function closeIconMarkup() {
    return `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <line x1="18" y1="6" x2="6" y2="18"/>
        <line x1="6" y1="6" x2="18" y2="18"/>
      </svg>
    `;
  }

  function createModeModals(deps) {
    const {
      state,
      storage,
      assetManifest,
      getEffectiveMotion,
      getLiteMotionPref,
      setLiteMotionPref,
      showVeil,
      endBoot,
      bootMode,
      switchMode,
      showLoginStep,
      closeAccountMenu,
      openSettingsModal,
      collapseAllSettingGroups,
    } = deps;

    const LITE_MOTION_CHOICES = assetManifest.LITE_MOTION_CHOICES;
    let portalSavedLiteScrollY = null;

    function syncModalBodyState() {
      const hasPortalOpen = ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].some((sel) => {
        const el = $(sel);
        return el && !el.hidden && !el._closing;
      });
      const hasAppOpen = Boolean(document.querySelector('.kv-app-overlay:not([hidden])'));
      const hasOpen = hasPortalOpen || hasAppOpen;
      const wasOpen = document.body.classList.contains('kv-modal-open');
      const isLiteHost = document.body.classList.contains('lite') && !document.body.classList.contains('kv-shell-open');

      if (hasOpen && !wasOpen && isLiteHost) {
        portalSavedLiteScrollY = Math.max(0, window.scrollY || 0);
        window.LiteMotionFX?.stopPageLenis?.();
      }

      document.body.classList.toggle('kv-modal-open', hasOpen);
      window.KnowVerse3D?.setOverlayOpen?.(hasOpen || document.body.classList.contains('kv-shell-open'));

      if (!hasOpen && wasOpen && isLiteHost && !document.body.classList.contains('scroll-locked')) {
        const restoreY = typeof portalSavedLiteScrollY === 'number' ? portalSavedLiteScrollY : null;
        portalSavedLiteScrollY = null;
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

    function closePortalModal(overlay, options = {}) {
      if (!overlay || overlay.hidden) return;
      if (PORTAL_NAV_MODAL_IDS.has(overlay.id)) {
        window.KV_NAV_STACK?.remove?.(`kv-portal-${overlay.id}`);
      }
      const immediate = !!(options && options.immediate);
      const handoffOut = !!(options && options.handoffOut);
      const panel = overlay.querySelector('.kv-modal-panel');
      const finish = () => {
        overlay._closing = false;
        overlay.hidden = true;
        overlay.style.pointerEvents = '';
        overlay.classList.remove('is-handoff-out', 'is-handoff-in');
        if (overlay.id === 'settingsOverlay') {
          collapseAllSettingGroups?.(overlay);
        }
        if (window.gsap) {
          window.gsap.set([overlay, panel].filter(Boolean), { clearProps: 'transform,opacity' });
        }
        syncModalBodyState();
      };

      const motion = getEffectiveMotion();
      if (immediate || !window.gsap || motion === 'fast') {
        if (window.gsap) window.gsap.killTweensOf([overlay, panel].filter(Boolean));
        finish();
        return;
      }

      if (overlay._closing) return;
      overlay._closing = true;
      overlay.style.pointerEvents = 'none';
      if (handoffOut) {
        overlay.classList.remove('is-handoff-in');
        overlay.classList.add('is-handoff-out');
      }
      syncModalBodyState();
      window.gsap.killTweensOf([overlay, panel].filter(Boolean));

      if (handoffOut) {
        window.gsap.set(overlay, { clearProps: 'opacity' });
        if (!panel) {
          finish();
          return;
        }
        // Ở chế độ Đầy đủ / 3D: bảng cũ thu gọn lùi lại phía sau trong khi bảng mới bung ra phía trên
        window.gsap.to(panel, {
          opacity: 0,
          y: 12,
          scale: 0.86,
          duration: 0.24,
          ease: 'power2.in',
          onComplete: finish,
        });
        return;
      }

      if (panel) {
        window.gsap.to(panel, {
          opacity: 0,
          y: 16,
          scale: 0.88,
          duration: 0.22,
          ease: 'power2.in',
        });
      }
      window.gsap.to(overlay, {
        opacity: 0,
        duration: 0.22,
        ease: 'power2.in',
        onComplete: finish,
      });
    }

    function dismissModeSwitchOverlay(overlay) {
      const sw = overlay || $('#modeSwitchOverlay');
      if (!sw || sw.hidden || sw._closing) return false;
      if (window.KV_SHELL?.openProfile) {
        closePortalModal(sw);
        if (window.KV_SHELL.getActivePageId?.() !== 'profile') {
          window.KV_SHELL.openProfile();
        }
        return true;
      }
      openSettingsModal?.({ expandDisplay: true });
      return true;
    }

    function animateModalOpen(overlay, options = {}) {
      if (!overlay) return;
      if (PORTAL_NAV_MODAL_IDS.has(overlay.id)) {
        window.KV_NAV_STACK?.push?.({
          id: `kv-portal-${overlay.id}`,
          priority: 20,
          trackHistory: true,
          isOpen: () => Boolean(overlay && !overlay.hidden && !overlay._closing),
          onBack: () => {
            if (overlay.id === 'modeSwitchOverlay') {
              dismissModeSwitchOverlay(overlay);
              return;
            }
            closePortalModal(overlay);
          },
        });
      }
      const keepBackdrop = !!(options && options.keepBackdrop);
      overlay._closing = false;
      overlay.style.pointerEvents = '';
      overlay.classList.remove('is-handoff-out');
      overlay.classList.toggle('is-handoff-in', keepBackdrop);
      const panel = overlay.querySelector('.kv-modal-panel');
      if (!window.gsap) return;

      window.gsap.killTweensOf([overlay, panel].filter(Boolean));
      const motion = getEffectiveMotion();
      if (motion === 'fast') {
        window.gsap.set([overlay, panel].filter(Boolean), { clearProps: 'transform,opacity' });
        return;
      }
      if (keepBackdrop) {
        window.gsap.set(overlay, { clearProps: 'opacity' });
      } else {
        window.gsap.fromTo(overlay, { opacity: 0 }, { opacity: 1, duration: 0.24, ease: 'power2.out', clearProps: 'opacity' });
      }
      if (panel) {
        window.gsap.fromTo(
          panel,
          { opacity: 0, y: 20, scale: 0.87 },
          {
            opacity: 1,
            y: 0,
            scale: 1,
            duration: 0.36,
            ease: 'back.out(1.3)',
            clearProps: 'transform,opacity',
          }
        );
      }
    }

    function closeOtherInfoModalsForHandoff(targetSelector) {
      let hadOpen = false;
      ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].forEach((sel) => {
        if (sel === targetSelector) return;
        const el = $(sel);
        if (el && !el.hidden && !el._closing) {
          hadOpen = true;
          closePortalModal(el, { handoffOut: true });
        }
      });
      return hadOpen;
    }

    function closeOpenPortalOverlaysForShell() {
      ['#modeSwitchOverlay', '#accountOverlay', '#settingsOverlay'].forEach((sel) => {
        const ov = $(sel);
        if (ov && !ov.hidden && !ov._closing) {
          closePortalModal(ov);
        }
      });
    }

    function fadeOutOpenModalsForSwitch() {
      const motion = getEffectiveMotion();
      ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].forEach((sel) => {
        const ov = $(sel);
        if (!ov || ov.hidden) return;
        ov.style.pointerEvents = 'none';
        const panel = ov.querySelector('.kv-modal-panel');
        if (panel && window.gsap && motion !== 'fast') {
          window.gsap.killTweensOf(panel);
          window.gsap.to(panel, { opacity: 0, scale: 0.9, y: 12, duration: 0.24, ease: 'power2.in' });
        }
      });
    }

    function closeAnyInfoModal() {
      if (dismissModeSwitchOverlay()) {
        return true;
      }
      const acc = $('#accountOverlay');
      if (acc && !acc.hidden && !acc._closing) {
        closePortalModal(acc);
        return true;
      }
      const set = $('#settingsOverlay');
      if (set && !set.hidden && !set._closing) {
        closePortalModal(set);
        return true;
      }
      return false;
    }

    // ---------- Điều khiển mức chuyển động (dùng chung trong #modeOverlay & #settingsOverlay) ----------
    function syncMotionSegGroups() {
      const motionPref = getLiteMotionPref();
      const activeIdx = Math.max(0, LITE_MOTION_CHOICES.findIndex((c) => c.key === motionPref));
      document.querySelectorAll('.kv-seg[data-motion-seg]').forEach((segEl) => {
        segEl.style.setProperty('--seg-idx', String(activeIdx));
        segEl.querySelectorAll('.kv-seg-btn[data-motion-choice]').forEach((btn) => {
          const active = btn.dataset.motionChoice === motionPref;
          btn.setAttribute('aria-checked', active ? 'true' : 'false');
          btn.tabIndex = active ? 0 : -1;
        });
      });
    }

    function bindMotionSegGroup(segGroup) {
      if (!segGroup) return;
      segGroup.querySelectorAll('.kv-seg-btn[data-motion-choice]').forEach((btn) => {
        btn.addEventListener('click', () => {
          setLiteMotionPref(btn.dataset.motionChoice);
        });
      });
      segGroup.addEventListener('keydown', (e) => {
        const dir =
          e.key === 'ArrowRight' || e.key === 'ArrowDown'
            ? 1
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? -1
              : 0;
        if (!dir) return;
        e.preventDefault();
        const cur = getLiteMotionPref();
        const idx = LITE_MOTION_CHOICES.findIndex((c) => c.key === cur);
        const next = LITE_MOTION_CHOICES[(idx + dir + LITE_MOTION_CHOICES.length) % LITE_MOTION_CHOICES.length];
        setLiteMotionPref(next.key);
        segGroup.querySelector(`.kv-seg-btn[data-motion-choice="${next.key}"]`)?.focus();
      });
    }

    function buildMotionRowMarkup() {
      const motionButtonsMarkup = LITE_MOTION_CHOICES.map(
        (c) => `<button type="button" class="kv-seg-btn" role="radio" data-motion-choice="${c.key}">${c.label}</button>`
      ).join('');
      return `
        <div class="kv-setting-row kv-mode-motion-row">
          <div class="kv-setting-left">
            <span class="kv-setting-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
              </svg>
            </span>
            <div class="kv-setting-meta">
              <h3 class="kv-setting-name">Chuyển động &amp; Hiệu ứng</h3>
              <p class="kv-setting-desc">Áp dụng cho Giao diện Nhẹ</p>
            </div>
          </div>
          <div class="kv-setting-right">
            <div class="kv-seg" data-motion-seg role="radiogroup" aria-label="Chọn mức chuyển động và hiệu ứng" style="--seg-idx: 0">
              <span class="kv-seg-thumb" aria-hidden="true"></span>
              ${motionButtonsMarkup}
            </div>
          </div>
        </div>
      `;
    }

    // ---------- Bảng đổi giao diện (#modeSwitchOverlay) ----------
    function ensureModeSwitchOverlay() {
      let overlay = $('#modeSwitchOverlay');
      if (overlay) return overlay;

      overlay = document.createElement('div');
      overlay.id = 'modeSwitchOverlay';
      overlay.className = 'kv-portal-overlay';
      overlay.hidden = true;
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'kvSwitchTitle');

      overlay.innerHTML = `
        <div class="kv-modal-panel kv-mode-panel">
          <div class="kv-sheet-top">
            <div>
              <h2 id="kvSwitchTitle" class="kv-modal-title">Chọn giao diện hiển thị</h2>
            </div>
            <button type="button" class="kv-close-btn" data-close-switch aria-label="Đóng bảng đổi giao diện">
              ${closeIconMarkup()}
            </button>
          </div>

          <div class="kv-mode-grid">
            <button type="button" class="kv-mode-card" data-switch-mode="3d">
              <div class="kv-mode-top">
                <div class="kv-mode-heading">
                  <span class="kv-mode-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <circle cx="12" cy="12" r="4.2"/>
                      <ellipse cx="12" cy="12" rx="10.2" ry="4" transform="rotate(-18 12 12)"/>
                    </svg>
                  </span>
                  <h3 class="kv-mode-name">Không gian 3D (Hố đen)</h3>
                </div>
                <span class="kv-mode-tags">
                  <span class="kv-mode-tag is-highlight" data-active-badge="3d" hidden>Đang dùng</span>
                </span>
              </div>
              <p class="kv-mode-desc">Không gian 3D tương tác quanh hố đen, phù hợp thiết bị cấu hình cao.</p>
              <span class="kv-mode-cta" data-switch-cta="3d">Chuyển sang 3D →</span>
            </button>

            <button type="button" class="kv-mode-card" data-switch-mode="lite">
              <div class="kv-mode-top">
                <div class="kv-mode-heading">
                  <span class="kv-mode-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="3.5" y="4.5" width="7.2" height="15" rx="2"/>
                      <rect x="13.3" y="4.5" width="7.2" height="6.4" rx="2"/>
                      <rect x="13.3" y="13.1" width="7.2" height="6.4" rx="2"/>
                    </svg>
                  </span>
                  <h3 class="kv-mode-name">Giao diện Nhẹ (2D)</h3>
                </div>
                <span class="kv-mode-tags">
                  <span class="kv-mode-tag is-highlight" data-active-badge="lite" hidden>Đang dùng</span>
                </span>
              </div>
              <p class="kv-mode-desc">Giao diện 2D gọn nhẹ, tối ưu cho điện thoại và thiết bị cấu hình thấp.</p>
              <span class="kv-mode-cta" data-switch-cta="lite">Chuyển sang Nhẹ →</span>
            </button>
          </div>
        </div>
      `;

      document.body.appendChild(overlay);

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay || e.target.closest('[data-close-switch]')) {
          closePortalModal(overlay);
        }
      });

      overlay.querySelectorAll('[data-switch-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetMode = btn.dataset.switchMode;
          if (!storage.isValidMode(targetMode) || targetMode === state.mode) return;
          switchMode(targetMode);
        });
      });

      return overlay;
    }

    function openModeSwitchModal() {
      closeAccountMenu?.(true);
      const keepBackdrop = closeOtherInfoModalsForHandoff('#modeSwitchOverlay');
      const overlay = ensureModeSwitchOverlay();
      const current = state.mode;

      overlay.querySelectorAll('[data-switch-mode]').forEach((btn) => {
        const m = btn.dataset.switchMode;
        const isCurrent = m === current;
        btn.classList.toggle('is-active', isCurrent);
        btn.disabled = isCurrent;
        const badge = btn.querySelector(`[data-active-badge="${m}"]`);
        const cta = btn.querySelector(`[data-switch-cta="${m}"]`);
        if (badge) badge.hidden = !isCurrent;
        if (cta) {
          cta.textContent = isCurrent
            ? 'Đang sử dụng'
            : m === '3d'
              ? 'Chuyển sang 3D →'
              : 'Chuyển sang Nhẹ →';
        }
      });

      overlay.hidden = false;
      syncModalBodyState();
      animateModalOpen(overlay, { keepBackdrop });
    }

    // ---------- Bảng chọn giao diện sau đăng nhập (#modeOverlay) kèm gợi ý theo thiết bị ----------
    function applyRecommendedBadge(overlay) {
      if (!overlay) return;
      const recommended = detectRecommendedUiMode();
      overlay.querySelectorAll('.kv-mode-card[data-mode]').forEach((card) => {
        const isRec = card.dataset.mode === recommended;
        card.classList.toggle('is-recommended', isRec);
        const badge = card.querySelector('.kv-mode-rec-badge');
        if (badge) badge.hidden = !isRec;
      });
    }

    function ensureModeOverlay() {
      let overlay = $('#modeOverlay');
      if (overlay) return overlay;

      overlay = document.createElement('div');
      overlay.id = 'modeOverlay';
      overlay.className = 'kv-portal-overlay';
      overlay.hidden = true;
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-labelledby', 'kvModeTitle');

      overlay.innerHTML = `
        <div class="kv-modal-panel kv-mode-panel">
          <div class="kv-modal-head">
            <h2 id="kvModeTitle" class="kv-modal-title">Chọn giao diện hiển thị</h2>
          </div>

          <div class="kv-mode-grid">
            <button type="button" class="kv-mode-card" data-mode="3d">
              <div class="kv-mode-top">
                <div class="kv-mode-heading">
                  <span class="kv-mode-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <circle cx="12" cy="12" r="4.2"/>
                      <ellipse cx="12" cy="12" rx="10.2" ry="4" transform="rotate(-18 12 12)"/>
                      <circle cx="18.5" cy="7.2" r="1" fill="currentColor" stroke="none"/>
                    </svg>
                  </span>
                  <h3 class="kv-mode-name">Không gian 3D (Hố đen)</h3>
                </div>
              </div>
              <span class="kv-mode-rec-badge" data-rec-badge="3d" hidden>Khuyên dùng cho máy bạn</span>
              <p class="kv-mode-desc">Không gian 3D tương tác quanh hố đen, phù hợp thiết bị cấu hình cao.</p>
              <span class="kv-mode-cta">Vào giao diện 3D →</span>
            </button>

            <button type="button" class="kv-mode-card" data-mode="lite">
              <div class="kv-mode-top">
                <div class="kv-mode-heading">
                  <span class="kv-mode-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
                      <rect x="3.5" y="4.5" width="7.2" height="15" rx="2"/>
                      <rect x="13.3" y="4.5" width="7.2" height="6.4" rx="2"/>
                      <rect x="13.3" y="13.1" width="7.2" height="6.4" rx="2"/>
                    </svg>
                  </span>
                  <h3 class="kv-mode-name">Giao diện Nhẹ (2D)</h3>
                </div>
              </div>
              <span class="kv-mode-rec-badge" data-rec-badge="lite" hidden>Khuyên dùng cho máy bạn</span>
              <p class="kv-mode-desc">Giao diện 2D gọn nhẹ, tối ưu cho điện thoại và thiết bị cấu hình thấp.</p>
              <span class="kv-mode-cta">Vào giao diện Nhẹ →</span>
            </button>
          </div>

          ${buildMotionRowMarkup()}

          <div class="kv-mode-foot">
            <span id="kvModeUserLabel">Tài khoản: Bạn</span>
            <button type="button" id="kvModeBackLogin" class="kv-link-btn">Đổi tài khoản khác</button>
          </div>
        </div>
      `;

      document.body.appendChild(overlay);
      bindMotionSegGroup(overlay.querySelector('.kv-seg[data-motion-seg]'));

      overlay.querySelectorAll('.kv-mode-card[data-mode]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (state.isBooting) return;
          const chosen = btn.dataset.mode;
          if (!storage.isValidMode(chosen)) return;
          deps.saveMode(chosen);
          storage.markModeChosen(state.user);
          overlay.querySelectorAll('.kv-mode-card[data-mode]').forEach((b) => {
            b.disabled = true;
          });
          await showVeil();
          document.body.classList.remove('choosing-mode');
          overlay.hidden = true;
          bootMode(chosen, state.user, { showToast: true, reason: 'saved', settleMs: 140 });
        });
      });

      $('#kvModeBackLogin')?.addEventListener('click', async () => {
        if (state.isBooting || state.isLoggingOut) return;
        state.isLoggingOut = true;
        try {
          await window.KV_AUTH?.signOut?.();
        } catch {
          // Bỏ qua lỗi mạng nếu chỉ đang đổi tài khoản cục bộ
        } finally {
          state.isLoggingOut = false;
        }
        state.user = null;
        overlay.hidden = true;
        showLoginStep();
      });

      return overlay;
    }

    function showModePicker(user) {
      const overlay = ensureModeOverlay();
      const label = $('#kvModeUserLabel');
      if (label) {
        label.textContent = user.email ? `Đang đăng nhập: ${user.name} (${user.email})` : `Đang đăng nhập: ${user.name}`;
      }

      overlay.querySelectorAll('.kv-mode-card[data-mode]').forEach((b) => {
        b.disabled = false;
      });
      applyRecommendedBadge(overlay);

      document.body.classList.remove('locked');
      document.body.classList.add('choosing-mode');
      syncMotionSegGroups();
      overlay.hidden = false;
      window.KV_SHELL?.refreshDockVisibility?.();
      animateModalOpen(overlay);
      endBoot();
    }

    return {
      detectRecommendedUiMode,
      closeIconMarkup,
      animateModalOpen,
      syncModalBodyState,
      closePortalModal,
      closeOtherInfoModalsForHandoff,
      closeOpenPortalOverlaysForShell,
      fadeOutOpenModalsForSwitch,
      dismissModeSwitchOverlay,
      closeAnyInfoModal,
      syncMotionSegGroups,
      bindMotionSegGroup,
      buildMotionRowMarkup,
      ensureModeSwitchOverlay,
      openModeSwitchModal,
      ensureModeOverlay,
      showModePicker,
    };
  }

  window.KVPortalParts = window.KVPortalParts || {};
  window.KVPortalParts.modeModals = {
    detectRecommendedUiMode,
    closeIconMarkup,
    create: createModeModals,
  };
})();
