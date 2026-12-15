// src/app/content-router.js — Đồng bộ URL sâu (/bai/<id>, /bai/lop-<id>, /de/<id>, /de/ngan-hang-<slug>, /de/on-cau-sai-<slug>) trên cùng phiên, hỗ trợ Back & F5 giữ nguyên ngữ cảnh xuất phát.
import { isNavPopstateConsumed } from './nav-stack.js';

const ORIGIN_STORAGE_KEY = 'kv_nav_origin_v1';
const PENDING_DEEP_ROUTE_KEY = 'kv_pending_deep_route_v1';
const PENDING_ROUTE_TTL_MS = 30 * 60 * 1000;
const routeStack = [];
let popListenerBound = false;
let routeSeq = 0;
let poppingFlag = false;

export function slugifySegment(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isContentRoutePopping() {
  return poppingFlag;
}

export function saveOriginSnapshot(extra = {}) {
  try {
    const snap = {
      hash: window.location.hash || '',
      pathname: window.location.pathname || '/',
      mode: document.body.classList.contains('lite') ? 'lite' : '3d',
      savedAt: Date.now(),
      ...extra,
    };
    sessionStorage.setItem(ORIGIN_STORAGE_KEY, JSON.stringify(snap));
  } catch {
    // Bỏ qua nếu sessionStorage bị chặn
  }
}

export function consumeOriginSnapshot() {
  try {
    const raw = sessionStorage.getItem(ORIGIN_STORAGE_KEY);
    if (!raw) return null;
    sessionStorage.removeItem(ORIGIN_STORAGE_KEY);
    const parsed = JSON.parse(raw);
    if (!parsed || Date.now() - Number(parsed.savedAt || 0) > 6 * 60 * 60 * 1000) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function buildContentRoutePath(type, idOrMode, subjectName = '') {
  if (type === 'quiz') {
    if (
      idOrMode &&
      idOrMode !== 'pool' &&
      idOrMode !== 'wrong' &&
      idOrMode !== 'system_bank' &&
      idOrMode !== 'bank'
    ) {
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

export function buildShareUrl(kindOrType, id, { accessCode = null } = {}) {
  const origin =
    typeof window !== 'undefined' && window.location?.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '';
  const cleanCode = String(accessCode || '').trim().toUpperCase();
  if (cleanCode) {
    return `${origin}/?code=${encodeURIComponent(cleanCode)}`;
  }
  const cleanId = String(id || '').trim();
  if (!cleanId) return '';
  if (kindOrType === 'class_post') {
    return `${origin}/bai/lop-${encodeURIComponent(cleanId)}`;
  }
  if (kindOrType === 'quiz') {
    return `${origin}/de/${encodeURIComponent(cleanId)}`;
  }
  return `${origin}/bai/${encodeURIComponent(cleanId)}`;
}

export async function copyTextToClipboard(text) {
  const str = String(text || '');
  if (!str) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(str);
      return true;
    }
  } catch {
    // Dự phòng bằng textarea khi trình duyệt chặn navigator.clipboard
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = str;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, str.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export function savePendingDeepRoute(rawRoute) {
  const clean = String(rawRoute || '').trim();
  if (!clean) return;
  try {
    sessionStorage.setItem(PENDING_DEEP_ROUTE_KEY, JSON.stringify({ route: clean, savedAt: Date.now() }));
  } catch {
    // Bỏ qua nếu sessionStorage bị chặn
  }
}

export function clearPendingDeepRoute() {
  try {
    sessionStorage.removeItem(PENDING_DEEP_ROUTE_KEY);
  } catch {
    // Bỏ qua
  }
}

function readPendingDeepRouteFromStorage() {
  try {
    const raw = sessionStorage.getItem(PENDING_DEEP_ROUTE_KEY);
    if (!raw) return '';
    sessionStorage.removeItem(PENDING_DEEP_ROUTE_KEY);
    if (raw.startsWith('{')) {
      const parsed = JSON.parse(raw);
      if (!parsed?.route) return '';
      if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > PENDING_ROUTE_TTL_MS) return '';
      return String(parsed.route);
    }
    return raw;
  } catch {
    return '';
  }
}

export function parseInitialRouteInput(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;

  try {
    const url = new URL(raw, 'https://knowverse.local');
    const codeParam = (url.searchParams.get('code') || '').trim();
    if (/^[A-Za-z0-9]{6,12}$/.test(codeParam)) {
      return {
        type: 'code',
        code: codeParam.toUpperCase(),
        canonicalPath: null,
      };
    }
    const contribParam = (url.searchParams.get('contribution') || '').trim();
    if (contribParam) {
      return {
        type: 'contribution',
        id: contribParam,
        preferQuiz: false,
        canonicalPath: `/bai/${encodeURIComponent(contribParam)}`,
      };
    }
    const classPostParam = (url.searchParams.get('class_post') || '').trim();
    if (classPostParam) {
      return {
        type: 'class_post',
        id: classPostParam,
        canonicalPath: `/bai/lop-${encodeURIComponent(classPostParam)}`,
      };
    }
    return parseContentRoutePath(url.pathname);
  } catch {
    return parseContentRoutePath(raw);
  }
}

function ensurePopstateListener() {
  if (popListenerBound) return;
  popListenerBound = true;
  window.addEventListener('popstate', (event) => {
    if (isNavPopstateConsumed(event)) return;
    const top = routeStack[routeStack.length - 1];
    if (!top) return;
    const currentPath = window.location.pathname;
    if (currentPath === top.path) return;
    routeStack.pop();
    top.poppedByBrowser = true;
    poppingFlag = true;
    try {
      top.onPopClose?.();
    } finally {
      setTimeout(() => {
        poppingFlag = false;
      }, 60);
    }
  });
}

export function pushContentRoute(path, onPopClose) {
  if (!path || window.location.protocol === 'file:') {
    return () => {};
  }
  ensurePopstateListener();

  const id = ++routeSeq;
  const pendingDeep = window.__kvPendingDeepRoute || '';
  const tailSeg = path.split('/').pop() || '';
  const fromDeepLink = Boolean(
    pendingDeep && (pendingDeep === path || (tailSeg && pendingDeep.endsWith(`/${tailSeg}`)))
  );
  if (fromDeepLink) {
    window.__kvPendingDeepRoute = null;
  }

  const prevUrl = window.location.pathname + window.location.search + window.location.hash;
  if (!fromDeepLink && routeStack.length === 0) {
    saveOriginSnapshot({ hash: window.location.hash || '' });
  }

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
        const snap = consumeOriginSnapshot();
        const fallbackUrl = snap?.hash ? `/${snap.hash}` : '/';
        window.history.replaceState(null, '', fallbackUrl);
      }
    } catch {
      /* bỏ qua nếu trình duyệt chặn history */
    }
  };
}

export function replaceActiveContentRoute(nextPath) {
  if (!nextPath || window.location.protocol === 'file:') return;
  const top = routeStack[routeStack.length - 1];
  if (!top || top.released) return;
  if (top.path === nextPath) return;
  top.path = nextPath;
  try {
    window.history.replaceState({ kvRouteId: top.id, kvRoutePath: nextPath }, '', nextPath);
  } catch {
    /* bỏ qua nếu trình duyệt chặn history */
  }
}

export function consumeInitialContentRoute() {
  const memRaw = window.__kvInitialRoute || '';
  if (memRaw) {
    window.__kvInitialRoute = null;
    clearPendingDeepRoute();
    const parsed = parseInitialRouteInput(memRaw);
    if (parsed) {
      if (parsed.canonicalPath) window.__kvPendingDeepRoute = parsed.canonicalPath;
      return parsed;
    }
  }

  const storedRaw = readPendingDeepRouteFromStorage();
  if (storedRaw) {
    const parsed = parseInitialRouteInput(storedRaw);
    if (parsed) {
      if (parsed.canonicalPath) window.__kvPendingDeepRoute = parsed.canonicalPath;
      return parsed;
    }
  }

  try {
    const url = new URL(window.location.href);
    const codeParam = (url.searchParams.get('code') || '').trim();
    if (/^[A-Za-z0-9]{6,12}$/.test(codeParam)) {
      url.searchParams.delete('code');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      return {
        type: 'code',
        code: codeParam.toUpperCase(),
        canonicalPath: null,
      };
    }
    const fromPath = parseContentRoutePath(url.pathname);
    if (fromPath) {
      window.__kvPendingDeepRoute = fromPath.canonicalPath;
      return fromPath;
    }
    const contribParam = (url.searchParams.get('contribution') || '').trim();
    if (contribParam) {
      url.searchParams.delete('contribution');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      window.__kvPendingDeepRoute = `/bai/${encodeURIComponent(contribParam)}`;
      return {
        type: 'contribution',
        id: contribParam,
        preferQuiz: false,
        canonicalPath: `/bai/${encodeURIComponent(contribParam)}`,
      };
    }
    const classPostParam = (url.searchParams.get('class_post') || '').trim();
    if (classPostParam) {
      url.searchParams.delete('class_post');
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
      window.__kvPendingDeepRoute = `/bai/lop-${encodeURIComponent(classPostParam)}`;
      return {
        type: 'class_post',
        id: classPostParam,
        canonicalPath: `/bai/lop-${encodeURIComponent(classPostParam)}`,
      };
    }
  } catch {
    /* bỏ qua */
  }
  return null;
}

export function parseContentRoutePath(rawPath) {
  const cleanPath = String(rawPath || '').split('?')[0].split('#')[0].replace(/\/+$/, '');

  const classPostMatch = /^\/bai\/lop-([0-9a-fA-F-]{8,})$/.exec(cleanPath);
  if (classPostMatch) {
    const id = decodeURIComponent(classPostMatch[1]);
    return {
      type: 'class_post',
      id,
      canonicalPath: `/bai/lop-${encodeURIComponent(id)}`,
    };
  }

  const poolMatch = /^\/de\/ngan-hang(?:-([a-z0-9-]+))?$/.exec(cleanPath);
  if (poolMatch) {
    const slug = poolMatch[1] || '';
    return {
      type: 'quiz_pool',
      slug,
      canonicalPath: slug ? `/de/ngan-hang-${slug}` : '/de/ngan-hang',
    };
  }

  const wrongMatch = /^\/de\/on-cau-sai(?:-([a-z0-9-]+))?$/.exec(cleanPath);
  if (wrongMatch) {
    const slug = wrongMatch[1] || '';
    return {
      type: 'quiz_wrong',
      slug,
      canonicalPath: slug ? `/de/on-cau-sai-${slug}` : '/de/on-cau-sai',
    };
  }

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

if (typeof window !== 'undefined') {
  window.KV_ROUTER = {
    isContentRoutePopping,
    saveOriginSnapshot,
    consumeOriginSnapshot,
  };
}
