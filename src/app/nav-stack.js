// src/app/nav-stack.js — Bộ điều phối ngăn xếp điều hướng dùng chung cho phím Escape và nút Quay về (popstate) trên 2D/3D.

export const NAV_PRIORITIES = Object.freeze({
  POPOVER: 30,
  MENU: 25,
  MODAL: 20,
  SUBVIEW: 15,
  PAGE: 10,
  VIEW: 5,
});

function readCurrentUrl(win) {
  try {
    return `${win.location?.pathname || '/'}${win.location?.search || ''}${win.location?.hash || ''}`;
  } catch {
    return '/';
  }
}

function canUseHistory(win, hist) {
  if (!win || !hist || typeof hist.pushState !== 'function' || typeof hist.back !== 'function') return false;
  try {
    return win.location?.protocol !== 'file:';
  } catch {
    return false;
  }
}

export function createNavStack({ win = typeof window !== 'undefined' ? window : null, doc = typeof document !== 'undefined' ? document : null } = {}) {
  const hist = win?.history || null;
  const entries = [];
  const historyTokens = [];
  const pendingHistoryOps = [];
  const afterPopQueue = [];
  const consumedPopEvents = typeof WeakSet !== 'undefined' ? new WeakSet() : null;

  let seq = 0;
  let tokenSeq = 0;
  let idSeq = 0;
  let suppressPopCount = 0;
  let suppressHashUntil = 0;
  let suppressTimer = 0;
  let dispatchingPop = false;
  let lastConsumedEventRef = null;
  let bound = false;

  const scheduleHistoryOp = (fn) => {
    if (dispatchingPop) {
      afterPopQueue.push(() => scheduleHistoryOp(fn));
      return;
    }
    if (suppressPopCount > 0) {
      pendingHistoryOps.push(fn);
      return;
    }
    fn();
  };

  const flushPendingHistoryOps = () => {
    while (suppressPopCount === 0 && pendingHistoryOps.length > 0) {
      const fn = pendingHistoryOps.shift();
      try {
        fn();
      } catch {
        // Bỏ qua lỗi thao tác history
      }
    }
  };

  const armSuppressSafetyTimer = () => {
    clearTimeout(suppressTimer);
    if (!win?.setTimeout || suppressPopCount <= 0) return;
    suppressTimer = win.setTimeout(() => {
      if (suppressPopCount > 0) {
        suppressPopCount = 0;
        flushPendingHistoryOps();
      }
    }, 360);
  };

  const pushStateToken = (entry, urlOverride = null) => {
    if (!canUseHistory(win, hist)) return;
    const tok = ++tokenSeq;
    const targetUrl = urlOverride || readCurrentUrl(win);
    entry.url = targetUrl;
    entry.historyToken = tok;
    historyTokens.push(tok);
    try {
      const prev = hist.state && typeof hist.state === 'object' ? hist.state : {};
      hist.pushState({ ...prev, kvNavToken: tok }, '', targetUrl);
    } catch {
      const idx = historyTokens.indexOf(tok);
      if (idx >= 0) historyTokens.splice(idx, 1);
      entry.historyToken = null;
    }
  };

  const pruneClosed = () => {
    for (let i = entries.length - 1; i >= 0; i -= 1) {
      const it = entries[i];
      if (typeof it.isOpen === 'function') {
        let open = true;
        try {
          open = Boolean(it.isOpen());
        } catch {
          open = false;
        }
        if (!open) {
          it.removed = true;
          entries.splice(i, 1);
          if (it.historyToken != null) {
            const hi = historyTokens.indexOf(it.historyToken);
            if (hi >= 0) historyTokens.splice(hi, 1);
            it.historyToken = null;
          }
        }
      }
    }
  };

  const getTopEntry = () => {
    pruneClosed();
    if (!entries.length) return null;
    let best = entries[0];
    for (let i = 1; i < entries.length; i += 1) {
      const cur = entries[i];
      if (cur.priority > best.priority || (cur.priority === best.priority && cur.seq > best.seq)) {
        best = cur;
      }
    }
    return best;
  };

  const markEventConsumed = (event) => {
    lastConsumedEventRef = event || null;
    if (consumedPopEvents && event && typeof event === 'object') {
      consumedPopEvents.add(event);
    }
    try {
      event?.stopImmediatePropagation?.();
    } catch {
      // Bỏ qua
    }
  };

  const isPopstateConsumed = (event) => {
    if (!event) return false;
    if (lastConsumedEventRef === event) return true;
    return Boolean(consumedPopEvents && typeof event === 'object' && consumedPopEvents.has(event));
  };

  const remove = (id, { skipHistory = false } = {}) => {
    const idx = entries.findIndex((it) => it.id === id);
    if (idx < 0) return;
    const entry = entries[idx];
    entry.removed = true;
    entries.splice(idx, 1);

    const tok = entry.historyToken;
    entry.historyToken = null;
    if (tok == null) return;

    const hi = historyTokens.indexOf(tok);
    if (hi >= 0) historyTokens.splice(hi, 1);
    if (skipHistory || !canUseHistory(win, hist)) return;

    scheduleHistoryOp(() => {
      if (hist.state?.kvNavToken !== tok) return;
      suppressPopCount += 1;
      armSuppressSafetyTimer();
      try {
        hist.back();
      } catch {
        suppressPopCount = Math.max(0, suppressPopCount - 1);
      }
    });
  };

  const push = (options = {}) => {
    const id = String(options.id || `kv-nav-${++idSeq}`);
    const priority = Number.isFinite(Number(options.priority)) ? Number(options.priority) : NAV_PRIORITIES.MODAL;
    const trackHistory = options.trackHistory !== false;
    const externalHistory = Boolean(options.externalHistory);
    const isOpen = typeof options.isOpen === 'function' ? options.isOpen : null;
    const onBack = typeof options.onBack === 'function' ? options.onBack : null;

    const existing = entries.find((it) => it.id === id);
    if (existing) {
      existing.seq = ++seq;
      existing.priority = priority;
      existing.isOpen = isOpen;
      existing.onBack = onBack;
      existing.url = readCurrentUrl(win);
      if (!existing.trackHistory) {
        existing.restoreState = hist?.state && typeof hist.state === 'object' ? { ...hist.state } : null;
      }
      return { id, remove: (opts) => remove(id, opts) };
    }

    const entry = {
      id,
      seq: ++seq,
      priority,
      trackHistory: trackHistory && !externalHistory,
      externalHistory,
      isOpen,
      onBack,
      historyToken: null,
      url: readCurrentUrl(win),
      restoreState: !(trackHistory && !externalHistory) && hist?.state && typeof hist.state === 'object' ? { ...hist.state } : null,
      removed: false,
    };
    entries.push(entry);

    if (entry.trackHistory && canUseHistory(win, hist)) {
      scheduleHistoryOp(() => {
        if (entry.removed) return;
        pushStateToken(entry);
      });
    }

    return {
      id,
      remove: (opts) => remove(id, opts),
    };
  };

  const handleKeyDown = (event) => {
    if (!event || event.key !== 'Escape' || event.defaultPrevented) return;
    const top = getTopEntry();
    if (!top) return;
    event.preventDefault?.();
    event.stopImmediatePropagation?.();
    try {
      top.onBack?.({ source: 'esc' });
    } catch (err) {
      console.error('[KV_NAV] onBack (esc) error:', err);
    }
  };

  const handlePopState = (event) => {
    if (suppressPopCount > 0) {
      suppressPopCount = Math.max(0, suppressPopCount - 1);
      if (suppressPopCount === 0) clearTimeout(suppressTimer);
      markEventConsumed(event);
      flushPendingHistoryOps();
      return;
    }

    const top = getTopEntry();
    if (!top) return;

    if (top.externalHistory) {
      // Nhường cho content-router.js đóng overlay gắn routePath (/bai, /de)
      return;
    }

    markEventConsumed(event);

    // Popover/menu nhẹ không tự tạo entry history: khôi phục URL/state cũ rồi đóng popover
    if (!top.trackHistory) {
      const restoreUrl = top.url || readCurrentUrl(win);
      suppressHashUntil = Date.now() + 140;
      if (canUseHistory(win, hist)) {
        try {
          const curState = hist.state && typeof hist.state === 'object' ? hist.state : {};
          const baseState = top.restoreState && typeof top.restoreState === 'object' ? top.restoreState : curState;
          hist.pushState({ ...baseState, kvNavRestore: ++tokenSeq }, '', restoreUrl);
        } catch {
          // Bỏ qua
        }
      }
      dispatchingPop = true;
      try {
        top.onBack?.({ source: 'popstate' });
      } catch (err) {
        console.error('[KV_NAV] onBack (popstate popover) error:', err);
      } finally {
        dispatchingPop = false;
        while (afterPopQueue.length > 0) afterPopQueue.shift()();
      }
      return;
    }

    // Lớp có historyToken: nếu token đã bị trình duyệt pop, xóa trước khi gọi onBack để tránh history.back() kép
    const prevUrl = top.url || readCurrentUrl(win);
    const oldTok = top.historyToken;
    const wasPopped = oldTok != null && hist?.state?.kvNavToken !== oldTok;
    if (wasPopped) {
      top.historyToken = null;
      const hi = historyTokens.indexOf(oldTok);
      if (hi >= 0) historyTokens.splice(hi, 1);
    }

    let allowClose = true;
    dispatchingPop = true;
    try {
      allowClose = top.onBack?.({ source: 'popstate' }) !== false;
    } catch (err) {
      console.error('[KV_NAV] onBack (popstate) error:', err);
    } finally {
      dispatchingPop = false;
    }

    if (!allowClose && !top.removed && wasPopped) {
      suppressHashUntil = Date.now() + 140;
      pushStateToken(top, prevUrl);
    }

    while (afterPopQueue.length > 0) {
      afterPopQueue.shift()();
    }
  };

  const init = () => {
    if (bound) return api;
    bound = true;
    doc?.addEventListener?.('keydown', handleKeyDown, true);
    win?.addEventListener?.('popstate', handlePopState);
    if (win) win.KV_NAV_STACK = api;
    return api;
  };

  const destroy = () => {
    if (!bound) return;
    bound = false;
    clearTimeout(suppressTimer);
    doc?.removeEventListener?.('keydown', handleKeyDown, true);
    win?.removeEventListener?.('popstate', handlePopState);
  };

  const api = {
    init,
    destroy,
    push,
    remove,
    hasActive: () => Boolean(getTopEntry()),
    isHistoryBusy: () => suppressPopCount > 0 || Date.now() < suppressHashUntil,
    isHashSuppressed: () => Date.now() < suppressHashUntil,
    isPopstateConsumed,
    dismissTop: (source = 'api') => {
      const top = getTopEntry();
      if (!top) return false;
      top.onBack?.({ source });
      return true;
    },
    getDepth: () => {
      pruneClosed();
      return entries.length;
    },
    PRIORITIES: NAV_PRIORITIES,
  };

  return api;
}

const defaultNavStack = createNavStack();

export function initNavStack() {
  return defaultNavStack.init();
}

export function pushNavLayer(options) {
  defaultNavStack.init();
  return defaultNavStack.push(options);
}

export function removeNavLayer(id, opts) {
  return defaultNavStack.remove(id, opts);
}

export function hasActiveNavLayer() {
  return defaultNavStack.hasActive();
}

export function isNavPopstateConsumed(event) {
  return defaultNavStack.isPopstateConsumed(event);
}

export function isNavHashSuppressed() {
  return defaultNavStack.isHashSuppressed();
}

if (typeof window !== 'undefined' && !window.KV_NAV_STACK) {
  defaultNavStack.init();
}
