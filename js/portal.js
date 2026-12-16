/* js/portal.js
 * Bộ điều phối đăng nhập, chọn giao diện (3D Hố đen vs Giao diện Nhẹ) và thanh tài khoản dùng chung.
 * Nối 6 module classic IIFE trong js/portal/* và bảo toàn 100% API công khai window.KnowVersePortal.
 */
(() => {
  'use strict';

  const ALWAYS_ASK_MODE_ON_LOGIN = true;
  const $ = (s) => document.querySelector(s);

  const { assetManifest, storage, bootVeil: bootVeilMod, modeModals: modeModalsMod, accountMenu: accountMenuMod, offlineLogin: offlineLoginMod } =
    window.KVPortalParts || {};

  const { IS_FILE_PROTOCOL, MODE_LABELS } = assetManifest;

  const state = {
    user: null,
    mode: null,
    isBooting: false,
    bootedMode: null,
    bootReady: false,
    handoffActive: false,
    isLoggingOut: false,
  };

  let accountMenu = null;
  let modeModals = null;

  // Ở chế độ 3D luôn giữ nguyên 100% chuyển động mặc định; chỉ đọc mức hiệu ứng khi đang ở Giao diện Nhẹ
  function effectivePortalMotion() {
    return state.mode === 'lite' ? storage.getLiteMotionPref() : 'full';
  }

  function syncDocumentMotionAttr() {
    if (state.mode === 'lite') {
      document.documentElement.dataset.motion = storage.getLiteMotionPref();
    } else {
      delete document.documentElement.dataset.motion;
    }
  }

  function saveMode(mode) {
    storage.saveMode(mode, (saved) => {
      if (typeof portal.onModeSaved === 'function') {
        portal.onModeSaved(saved, state.user);
      }
    });
  }

  function setLiteMotionPref(val) {
    if (!storage.saveLiteMotionPref(val)) return;
    syncDocumentMotionAttr();
    if (state.mode === 'lite' && window.LiteApp && typeof window.LiteApp.setMotionPref === 'function') {
      window.LiteApp.setMotionPref(val);
    }
    accountMenu?.syncSettingsDisplayUI();
  }

  const bootVeil = bootVeilMod.create({
    isFileProtocol: IS_FILE_PROTOCOL,
    getEffectiveMotion: effectivePortalMotion,
    setBootReady: (ready) => {
      state.bootReady = Boolean(ready);
    },
  });

  // ---------- Khởi chạy chế độ đã chọn (3D hoặc Nhẹ) ----------
  async function bootMode(mode, user, options = {}) {
    if (!storage.isValidMode(mode) || !user || state.isBooting) return;
    state.isBooting = true;
    state.bootReady = false;
    state.mode = mode;
    state.user = user;
    syncDocumentMotionAttr();

    const sceneEl = $('#scene');
    const uiEl = $('#ui');
    const hintEl = $('#hint');
    const liteShell = $('#liteShell');
    let deferLiteIntro = false;

    try {
      if (mode === 'lite') {
        if (sceneEl) sceneEl.hidden = true;
        if (uiEl) uiEl.hidden = true;
        if (hintEl) hintEl.hidden = true;
        if (liteShell) {
          liteShell.style.visibility = 'hidden';
          liteShell.hidden = false;
        }
        document.documentElement.classList.add('lite-root');
        document.body.classList.remove('locked', 'choosing-mode', 'booting-3d');
        document.body.classList.add('lite', 'is-locked');

        await assetManifest.loadModeAssets('lite');
        if (liteShell) liteShell.style.visibility = '';
        deferLiteIntro = storage.getLiteMotionPref() !== 'fast' && bootVeil.isBootVeilOn();
        if (window.LiteApp && typeof window.LiteApp.login === 'function') {
          window.LiteApp.login(user.name, { deferIntro: deferLiteIntro });
        } else {
          document.body.classList.remove('is-locked');
        }
      } else {
        if (liteShell) liteShell.hidden = true;
        if (sceneEl) sceneEl.hidden = false;
        if (uiEl) uiEl.hidden = false;
        document.documentElement.classList.remove('lite-root');
        // Gỡ locked trước khi nạp blackhole.js để #scene có clientWidth/clientHeight thật (không bị 0x0)
        document.body.classList.remove('lite', 'is-locked', 'choosing-mode', 'locked');
        document.body.classList.add('booting-3d');

        await assetManifest.loadModeAssets('3d');
        document.body.classList.remove('booting-3d');
        if (window.KnowVerse3D && typeof window.KnowVerse3D.enter === 'function') {
          window.KnowVerse3D.enter(user.name);
        }
      }

      state.bootedMode = mode;
      accountMenu.syncTopAccount(user);
      accountMenu.syncSettingsDisplayUI();
      window.KV_SCOPE?.syncScopeToMountedMode?.();

      // Chờ tải xong danh sách môn từ DB trước khi ẩn màn chờ #kvBoot để tránh giật khung trống
      await bootVeil.waitForSubjectsReady(4500, options.reason || '');

      if (mode === 'lite' && deferLiteIntro && window.LiteApp?.prepareHomeIntro) {
        window.LiteApp.prepareHomeIntro();
      }
      if (options.settleMs > 0) {
        await bootVeil.waitMs(options.settleMs);
      }

      bootVeil.markBootReady(mode, () => {
        if (deferLiteIntro && window.LiteApp && typeof window.LiteApp.playHomeIntroBounce === 'function') {
          window.LiteApp.playHomeIntroBounce();
        }
        if (options.showToast) {
          const prefix = options.reason === 'switch' ? 'Đã chuyển sang' : 'Đã mở';
          bootVeil.toast(`${prefix}: ${MODE_LABELS[mode]}`);
        }
      });
    } catch (err) {
      if (liteShell) liteShell.style.visibility = '';
      bootVeil.endBoot(() => {
        bootVeil.toast((err && err.message) || 'Không khởi tạo được giao diện.');
      });
    } finally {
      state.isBooting = false;
    }
  }

  // ---------- Đăng nhập / Chuyển chế độ / Đăng xuất ----------
  function showLoginStep() {
    state.bootReady = false;
    delete document.documentElement.dataset.motion;
    document.body.classList.remove('choosing-mode', 'booting-3d', 'kv-modal-open');
    document.body.classList.add('locked');
    const modeOverlay = $('#modeOverlay');
    if (modeOverlay) modeOverlay.hidden = true;
    const loginEl = $('#login');
    if (loginEl) {
      loginEl.hidden = false;
      loginEl.style.opacity = '';
      loginEl.style.transform = '';
    }
    bootVeil.endBoot();
  }

  function handleAuthenticated(user) {
    state.user = user;
    const loginEl = $('#login');
    const proceed = async () => {
      if (loginEl) {
        loginEl.hidden = true;
        loginEl.style.opacity = '';
        loginEl.style.transform = '';
      }
      document.body.classList.remove('locked');
      document.body.classList.add('choosing-mode');
      const savedMode = storage.getSavedMode();
      const willAutoBoot = Boolean(savedMode && (!ALWAYS_ASK_MODE_ON_LOGIN || storage.isModeChosenFor(user)));

      if (!willAutoBoot) {
        bootVeil.endBoot();
        if (window.KV_ONBOARDING?.beforeModeSelect) {
          try {
            await window.KV_ONBOARDING.beforeModeSelect(user);
          } catch (err) {
            console.error('[KV_PORTAL] onboarding error:', err);
          }
        }
        modeModals.showModePicker(user);
        return;
      }

      const needsOnboardingCheck = Boolean(
        window.KV_ONBOARDING?.beforeModeSelect && user?.id && !user.schoolId && !storage.isSchoolPromptDone(user.id)
      );
      if (needsOnboardingCheck) {
        bootVeil.endBoot();
        try {
          await window.KV_ONBOARDING.beforeModeSelect(user);
        } catch (err) {
          console.error('[KV_PORTAL] onboarding error:', err);
        }
      }

      if (!bootVeil.isBootVeilOn()) {
        await bootVeil.showVeil();
      }
      bootMode(savedMode, user, { showToast: false, reason: 'auto' });
    };

    if (loginEl && !loginEl.hidden && window.gsap && !bootVeil.isBootVeilOn()) {
      window.gsap.to(loginEl, {
        opacity: 0,
        scale: 0.96,
        duration: 0.26,
        ease: 'power2.in',
        onComplete: proceed,
      });
    } else {
      proceed();
    }
  }

  function loginFromAuth(authUser) {
    if (!authUser) return;
    // Nếu vừa reload để đổi giao diện 3D <-> Nhẹ thì chỉ cập nhật hồ sơ mới, không mở lại bảng hỏi giao diện
    if (state.bootedMode || state.isBooting || state.handoffActive) {
      state.user = authUser;
      accountMenu.syncTopAccount(authUser);
      return;
    }
    handleAuthenticated(authUser);
  }

  function onRemoteSignOut() {
    if (state.isLoggingOut) return;
    if (state.bootedMode || state.isBooting || document.body.classList.contains('choosing-mode')) {
      storage.consumeSwitchHandoff();
      storage.clearUrlHash();
      window.location.reload();
    }
  }

  async function switchMode(newMode) {
    if (!storage.isValidMode(newMode) || !state.user || state.isBooting) return;
    saveMode(newMode);
    storage.markModeChosen(state.user);
    if (state.bootedMode === newMode) {
      bootVeil.toast(`Đang sử dụng ${MODE_LABELS[newMode]}`);
      return;
    }
    accountMenu.closeAccountMenu(true);
    modeModals.fadeOutOpenModalsForSwitch();
    await bootVeil.showVeil();
    storage.writeSwitchHandoff({ user: state.user, mode: newMode });
    storage.clearUrlHash();
    window.location.reload();
  }

  async function logout() {
    if (state.isLoggingOut) return;
    state.isLoggingOut = true;
    accountMenu.closeAccountMenu(true);
    ['#accountOverlay', '#settingsOverlay', '#modeSwitchOverlay'].forEach((s) =>
      modeModals.closePortalModal($(s), { immediate: true })
    );
    try {
      await window.KV_AUTH?.signOut?.();
    } catch {
      // Vẫn tiếp tục dọn phiên trình duyệt để người dùng thoát hẳn về màn đăng nhập
    }
    state.user = null;
    state.mode = null;
    state.bootReady = false;
    storage.clearPendingDeepRoute();
    storage.clearUrlHash();
    window.location.reload();
  }

  modeModals = modeModalsMod.create({
    state,
    storage,
    assetManifest,
    getEffectiveMotion: effectivePortalMotion,
    getLiteMotionPref: storage.getLiteMotionPref,
    setLiteMotionPref,
    saveMode,
    showVeil: bootVeil.showVeil,
    endBoot: bootVeil.endBoot,
    bootMode,
    switchMode,
    showLoginStep,
    closeAccountMenu: (immediate) => accountMenu?.closeAccountMenu(immediate),
    openSettingsModal: (options) => accountMenu?.openSettingsModal(options),
    collapseAllSettingGroups: (overlay) => accountMenu?.collapseAllSettingGroups(overlay),
  });

  accountMenu = accountMenuMod.create({
    state,
    assetManifest,
    getEffectiveMotion: effectivePortalMotion,
    getLiteMotionPref: storage.getLiteMotionPref,
    getModeModals: () => modeModals,
    toast: bootVeil.toast,
    logout,
  });

  function init() {
    accountMenu.bindAccountControls();
    bootVeil.armBootSafety(6000);

    const handoff = storage.consumeSwitchHandoff();
    if (handoff) {
      state.handoffActive = true;
      const loginEl = $('#login');
      if (loginEl) loginEl.hidden = true;
      bootMode(handoff.mode, handoff.user, { showToast: true, reason: 'switch', settleMs: 160 }).finally(() => {
        state.handoffActive = false;
      });
      return;
    }

    if (
      !storage.hasAuthHash() &&
      !storage.hasLiteRouteHash() &&
      !window.__kvInitialRoute &&
      !window.__kvPendingDeepRoute &&
      !storage.hasPendingDeepRoute()
    ) {
      storage.clearUrlHash();
    }
    document.body.className = 'locked';

    offlineLoginMod.bind({
      isFileProtocol: IS_FILE_PROTOCOL,
      state,
      endBoot: bootVeil.endBoot,
      toast: bootVeil.toast,
      onAuthenticated: handleAuthenticated,
    });
  }

  const portal = {
    state,
    get currentUser() {
      return state.user;
    },
    get currentMode() {
      return state.mode;
    },
    getSavedMode: storage.getSavedMode,
    saveMode,
    clearSavedMode: storage.clearSavedMode,
    getLiteMotionPref: storage.getLiteMotionPref,
    setLiteMotionPref,
    detectRecommendedUiMode: modeModals.detectRecommendedUiMode,
    showLoginStep,
    loginFromAuth,
    onRemoteSignOut,
    clearModeChosen: storage.clearModeChosen,
    showVeil: bootVeil.showVeil,
    endBoot: bootVeil.endBoot,
    openAccountModal: accountMenu.openAccountModal,
    refreshAccountOverlay: accountMenu.refreshAccountOverlay,
    syncTopAccount: accountMenu.syncTopAccount,
    openSettingsModal: accountMenu.openSettingsModal,
    openModeSwitchModal: modeModals.openModeSwitchModal,
    switchMode,
    logout,
    toast: bootVeil.toast,
    onModeSaved: null,
  };

  window.KnowVersePortal = portal;
  init();
})();
