// src/app/content-router.js — Đồng bộ URL /bai/<id> và /de/<id> cho màn đọc bài & làm đề toàn trang, hỗ trợ nút Back & F5.

const routeStack = [];
let popListenerBound = false;
let routeSeq = 0;

function slugifySegment(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildContentRoutePath(type, idOrMode, subjectName = '') {
  if (type === 'quiz') {
    if (idOrMode && idOrMode !== 'pool' && idOrMode !== 'wrong') {
      return `/de/${encodeURIComponent(String(idOrMode))}`;
    }
    const slug = slugifySegment(subjectName);
    const prefix = idOrMode === 'wrong' ? 'on-cau-sai' : 'ngan-hang';
    return slug ? `/de/${prefix}-${slug}` : `/de/${prefix}`;
  }
  if (type === 'class_post' && idOrMode) {
    return `/bai/lop-${encodeURIComponent(String(idOrMode))}`;
  }
  if (idOrMode) {
    return `/bai/${encodeURIComponent(String(idOrMode))}`;
  }
  return null;
}

function ensurePopstateListener() {
  if (popListenerBound) return;
  popListenerBound = true;
  window.addEventListener('popstate', () => {
    const top = routeStack[routeStack.length - 1];
    if (!top) return;
    const currentPath = window.location.pathname;
    if (currentPath === top.path) return;
    routeStack.pop();
    top.poppedByBrowser = true;
    top.onPopClose?.();
  });
}

export function pushContentRoute(path, onPopClose) {
  if (!path || window.location.protocol === 'file:') {
    return () => {};
  }
  ensurePopstateListener();

  const id = ++routeSeq;
  const fromDeepLink = Boolean(window.__kvPendingDeepRoute === path);
  if (fromDeepLink) {
    window.__kvPendingDeepRoute = null;
  }

  const prevUrl = window.location.pathname + window.location.search + window.location.hash;
  const entry = {
    id,
    path,
    prevUrl: fromDeepLink ? '/' : prevUrl,
    pushed: false,
    poppedByBrowser: false,
    released: false,
    onPopClose,
  };

  try {
    if (fromDeepLink || window.location.pathname === path) {
      window.history.replaceState({ kvRouteId: id, kvRoutePath: path }, '', path);
    } else {
      window.history.pushState({ kvRouteId: id, kvRoutePath: path }, '', path);
      entry.pushed = true;
    }
  } catch {
    return () => {};
  }

  routeStack.push(entry);

  return function releaseContentRoute() {
    if (entry.released) return;
    entry.released = true;
    const idx = routeStack.indexOf(entry);
    if (idx >= 0) routeStack.splice(idx, 1);
    if (entry.poppedByBrowser) return;

    try {
      if (entry.pushed && window.location.pathname === entry.path) {
        window.history.replaceState(null, '', entry.prevUrl || '/');
      } else if (window.location.pathname === entry.path) {
        window.history.replaceState(null, '', '/');
      }
    } catch {
      /* bỏ qua nếu trình duyệt chặn history */
    }
  };
}

export function consumeInitialContentRoute() {
  const raw = window.__kvInitialRoute || '';
  if (raw) {
    window.__kvInitialRoute = null;
    const parsed = parseContentRoutePath(raw);
    if (parsed) {
      window.__kvPendingDeepRoute = parsed.canonicalPath;
      return parsed;
    }
  }

  try {
    const url = new URL(window.location.href);
    const fromPath = parseContentRoutePath(url.pathname);
    if (fromPath) {
      window.__kvPendingDeepRoute = fromPath.canonicalPath;
      return fromPath;
    }
    const contribParam = (url.searchParams.get('contribution') || '').trim();
    if (contribParam) {
      url.searchParams.delete('contribution');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      return {
        type: 'contribution',
        id: contribParam,
        preferQuiz: false,
        canonicalPath: `/bai/${encodeURIComponent(contribParam)}`,
      };
    }
  } catch {
    /* bỏ qua */
  }
  return null;
}

export function parseContentRoutePath(rawPath) {
  const cleanPath = String(rawPath || '').split('?')[0].split('#')[0].replace(/\/+$/, '');
  const match = /^\/(bai|de)\/([0-9a-fA-F-]{8,})$/.exec(cleanPath);
  if (!match) return null;
  const kindPrefix = match[1];
  const id = decodeURIComponent(match[2]);
  return {
    type: 'contribution',
    id,
    preferQuiz: kindPrefix === 'de',
    canonicalPath: `/${kindPrefix}/${encodeURIComponent(id)}`,
  };
}
