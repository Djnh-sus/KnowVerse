/* js/portal/storage.js
 * Đọc/ghi an toàn localStorage / sessionStorage (kèm dự phòng bộ nhớ & window.name cho file:///)
 * cho chế độ giao diện, lựa chọn theo người dùng, mức chuyển động Lite và handoff đổi chế độ.
 */
(() => {
  'use strict';

  const MODE_STORAGE_KEY = 'knowverse_device_ui_mode';
  const MODE_CHOSEN_KEY = 'knowverse_mode_chosen_uid';
  const LITE_MOTION_KEY = 'knowverse_lite_motion';
  const SWITCH_HANDOFF_KEY = 'knowverse_switch_handoff';
  const DEEP_ROUTE_KEY = 'kv_pending_deep_route_v1';
  const WINDOW_NAME_PREFIX = 'KV_SWITCH_HANDOFF:';

  const memoryStore = {};

  function isValidMode(mode) {
    return mode === '3d' || mode === 'lite';
  }

  function isValidLiteMotion(val) {
    return val === 'full' || val === 'fast';
  }

  function getSavedMode() {
    try {
      const val = window.localStorage.getItem(MODE_STORAGE_KEY);
      if (isValidMode(val)) return val;
    } catch {
      // Dự phòng trong bộ nhớ nếu trình duyệt khóa storage trên file:///
    }
    const mem = memoryStore[MODE_STORAGE_KEY];
    return isValidMode(mem) ? mem : null;
  }

  function saveMode(mode, onSaved) {
    if (!isValidMode(mode)) return;
    memoryStore[MODE_STORAGE_KEY] = mode;
    try {
      window.localStorage.setItem(MODE_STORAGE_KEY, mode);
    } catch {
      // Bỏ qua khi không ghi được localStorage
    }
    if (typeof onSaved === 'function') {
      onSaved(mode);
    }
  }

  function clearSavedMode() {
    delete memoryStore[MODE_STORAGE_KEY];
    try {
      window.localStorage.removeItem(MODE_STORAGE_KEY);
    } catch {
      // Bỏ qua
    }
  }

  function isModeChosenFor(user) {
    if (!user || !user.id) return false;
    try {
      return window.localStorage.getItem(MODE_CHOSEN_KEY) === user.id;
    } catch {
      return memoryStore[MODE_CHOSEN_KEY] === user.id;
    }
  }

  function markModeChosen(user) {
    if (!user || !user.id) return;
    memoryStore[MODE_CHOSEN_KEY] = user.id;
    try {
      window.localStorage.setItem(MODE_CHOSEN_KEY, user.id);
    } catch {
      // Bỏ qua
    }
  }

  function clearModeChosen() {
    delete memoryStore[MODE_CHOSEN_KEY];
    try {
      window.localStorage.removeItem(MODE_CHOSEN_KEY);
    } catch {
      // Bỏ qua
    }
  }

  function getLiteMotionPref() {
    try {
      const saved = window.localStorage.getItem(LITE_MOTION_KEY);
      if (isValidLiteMotion(saved)) return saved;
    } catch {
      // Bỏ qua
    }
    const mem = memoryStore[LITE_MOTION_KEY];
    if (isValidLiteMotion(mem)) return mem;
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'fast' : 'full';
  }

  function saveLiteMotionPref(val) {
    if (!isValidLiteMotion(val)) return false;
    memoryStore[LITE_MOTION_KEY] = val;
    try {
      window.localStorage.setItem(LITE_MOTION_KEY, val);
    } catch {
      // Bỏ qua
    }
    return true;
  }

  function writeSwitchHandoff(payload) {
    const raw = JSON.stringify(payload);
    try {
      window.sessionStorage.setItem(SWITCH_HANDOFF_KEY, raw);
    } catch {
      // Fallback sang window.name cho môi trường hạn chế sessionStorage
    }
    try {
      window.name = WINDOW_NAME_PREFIX + raw;
    } catch {
      // Bỏ qua
    }
  }

  function consumeSwitchHandoff() {
    let raw = null;
    try {
      raw = window.sessionStorage.getItem(SWITCH_HANDOFF_KEY);
      window.sessionStorage.removeItem(SWITCH_HANDOFF_KEY);
    } catch {
      raw = null;
    }
    try {
      if (typeof window.name === 'string' && window.name.startsWith(WINDOW_NAME_PREFIX)) {
        if (!raw) raw = window.name.slice(WINDOW_NAME_PREFIX.length);
        window.name = '';
      }
    } catch {
      // Bỏ qua
    }
    if (!raw) return null;
    try {
      const data = JSON.parse(raw);
      if (data && data.user && data.user.name && isValidMode(data.mode)) {
        return data;
      }
    } catch {
      return null;
    }
    return null;
  }

  function hasPendingDeepRoute() {
    try {
      return Boolean(window.sessionStorage.getItem(DEEP_ROUTE_KEY));
    } catch {
      return false;
    }
  }

  function clearPendingDeepRoute() {
    try {
      window.sessionStorage.removeItem(DEEP_ROUTE_KEY);
    } catch {
      // Bỏ qua
    }
  }

  function isSchoolPromptDone(userId) {
    if (!userId) return true;
    try {
      return window.localStorage.getItem(`knowverse_school_prompt_done_${userId}`) === '1';
    } catch {
      return false;
    }
  }

  function hasAuthHash() {
    const h = window.location.hash || '';
    return /(?:^#|&)(?:access_token|refresh_token|provider_token|error_code|error_description|type)=/i.test(h);
  }

  function hasLiteRouteHash() {
    const h = window.location.hash || '';
    return /^#\/?(?:mon=|[a-z0-9-]+\/(?:ly-thuyet|tu-luyen|cong-thuc)(?:[/?#]|$))/i.test(h);
  }

  function clearUrlHash() {
    if (!window.location.hash) return;
    try {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    } catch {
      window.location.hash = '';
    }
  }

  window.KVPortalParts = window.KVPortalParts || {};
  window.KVPortalParts.storage = {
    isValidMode,
    isValidLiteMotion,
    getSavedMode,
    saveMode,
    clearSavedMode,
    isModeChosenFor,
    markModeChosen,
    clearModeChosen,
    getLiteMotionPref,
    saveLiteMotionPref,
    writeSwitchHandoff,
    consumeSwitchHandoff,
    hasPendingDeepRoute,
    clearPendingDeepRoute,
    isSchoolPromptDone,
    hasAuthHash,
    hasLiteRouteHash,
    clearUrlHash,
  };
})();
