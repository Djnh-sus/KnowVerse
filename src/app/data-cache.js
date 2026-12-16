// src/app/data-cache.js — Bộ nhớ đệm dùng chung (SWR + LRU + TTL + chống gọi trùng inFlight), tự xóa sạch khi đăng xuất / đổi tài khoản.
import { onMeChange } from './session.js';

const DEFAULT_NAMESPACE = 'default';
const DEFAULT_MAX_ENTRIES = 32;
const DEFAULT_TTL_MS = 60 * 1000;

const namespaces = new Map();
let globalEpoch = 0;
let lifecycleBound = false;
let lastAuthUserId = null;

/**
 * Lấy hoặc khởi tạo kho lưu trữ cho một namespace cụ thể.
 * @param {string} namespace
 * @param {{ maxEntries?: number, ttlMs?: number }} [defaults]
 * @returns {{ name: string, maxEntries: number, ttlMs: number, entries: Map<string, { value: any, updatedAt: number, expiresAt: number }>, inFlight: Map<string, { promise: Promise<any>, epoch: number }>, epoch: number }}
 */
function ensureNamespace(namespace = DEFAULT_NAMESPACE, defaults = {}) {
  const name = String(namespace || DEFAULT_NAMESPACE);
  let ns = namespaces.get(name);
  if (!ns) {
    ns = {
      name,
      maxEntries: Math.max(1, Number(defaults.maxEntries) || DEFAULT_MAX_ENTRIES),
      ttlMs: Math.max(0, Number(defaults.ttlMs ?? DEFAULT_TTL_MS)),
      entries: new Map(),
      inFlight: new Map(),
      epoch: 0,
    };
    namespaces.set(name, ns);
  } else {
    if (Number.isFinite(Number(defaults.maxEntries)) && Number(defaults.maxEntries) > 0) {
      ns.maxEntries = Math.max(1, Math.trunc(Number(defaults.maxEntries)));
    }
    if (Number.isFinite(Number(defaults.ttlMs)) && Number(defaults.ttlMs) >= 0) {
      ns.ttlMs = Number(defaults.ttlMs);
    }
  }
  return ns;
}

/**
 * Cắt bớt các mục cũ nhất theo chính sách LRU nếu vượt ngưỡng maxEntries.
 * @param {object} ns
 * @param {number} [limitOverride]
 */
function trimNamespaceLru(ns, limitOverride) {
  const limit = Math.max(1, Number(limitOverride) || ns.maxEntries || DEFAULT_MAX_ENTRIES);
  while (ns.entries.size > limit) {
    const oldestKey = ns.entries.keys().next().value;
    if (oldestKey === undefined) break;
    ns.entries.delete(oldestKey);
  }
}

/**
 * Đọc bản ghi cache (trả về cả khi đã stale để phục vụ SWR) và cập nhật thứ tự LRU.
 * @param {string} key
 * @param {{ namespace?: string, touch?: boolean }} [opts]
 * @returns {{ value: any, updatedAt: number, expiresAt: number, isStale: boolean } | null}
 */
export function getCacheEntry(key, { namespace = DEFAULT_NAMESPACE, touch = true } = {}) {
  const ns = namespaces.get(String(namespace || DEFAULT_NAMESPACE));
  if (!ns) return null;
  const k = String(key);
  const entry = ns.entries.get(k);
  if (!entry) return null;

  if (touch) {
    ns.entries.delete(k);
    ns.entries.set(k, entry);
  }

  return {
    value: entry.value,
    updatedAt: entry.updatedAt,
    expiresAt: entry.expiresAt,
    isStale: Date.now() >= entry.expiresAt,
  };
}

/**
 * Ghi bản ghi vào cache theo LRU & TTL.
 * @param {string} key
 * @param {any} value
 * @param {{ ttlMs?: number, maxEntries?: number, namespace?: string }} [opts]
 * @returns {{ value: any, updatedAt: number, expiresAt: number, isStale: boolean }}
 */
export function setCacheEntry(key, value, { ttlMs, maxEntries, namespace = DEFAULT_NAMESPACE } = {}) {
  const ns = ensureNamespace(namespace, { maxEntries, ttlMs });
  const k = String(key);
  const now = Date.now();
  const effectiveTtl = Number.isFinite(Number(ttlMs)) && Number(ttlMs) >= 0 ? Number(ttlMs) : ns.ttlMs;
  const entry = {
    value,
    updatedAt: now,
    expiresAt: now + effectiveTtl,
  };
  ns.entries.delete(k);
  ns.entries.set(k, entry);
  trimNamespaceLru(ns, maxEntries);
  return { ...entry, isStale: effectiveTtl <= 0 };
}

/**
 * Hủy một key chính xác hoặc toàn bộ key có tiền tố trong một namespace (hoặc tất cả namespace).
 * @param {string} [keyOrPrefix]
 * @param {{ namespace?: string, prefix?: boolean }} [opts]
 */
export function invalidateCache(keyOrPrefix = '', { namespace = '', prefix = false } = {}) {
  const targetKey = keyOrPrefix == null ? '' : String(keyOrPrefix);
  const targetNamespaces = namespace
    ? [namespaces.get(String(namespace))].filter(Boolean)
    : Array.from(namespaces.values());

  for (const ns of targetNamespaces) {
    if (!targetKey) {
      ns.epoch += 1;
      ns.entries.clear();
      ns.inFlight.clear();
      continue;
    }
    if (prefix) {
      for (const k of Array.from(ns.entries.keys())) {
        if (k.startsWith(targetKey)) ns.entries.delete(k);
      }
      for (const k of Array.from(ns.inFlight.keys())) {
        if (k.startsWith(targetKey)) ns.inFlight.delete(k);
      }
    } else {
      ns.entries.delete(targetKey);
      ns.inFlight.delete(targetKey);
    }
  }
}

/**
 * Xóa sạch toàn bộ cache của mọi namespace và vô hiệu hóa mọi request đang bay (inFlight).
 */
export function clearAllCaches() {
  globalEpoch += 1;
  for (const ns of namespaces.values()) {
    ns.epoch += 1;
    ns.entries.clear();
    ns.inFlight.clear();
  }
}

/**
 * Thực thi fetcher có chống gọi trùng (inFlight deduplication) và ghi kết quả vào cache nếu epoch còn hợp lệ.
 * @param {object} ns
 * @param {string} key
 * @param {() => Promise<any>} fetcher
 * @param {{ ttlMs?: number, maxEntries?: number, shouldCache?: (val: any) => boolean }} [opts]
 * @returns {Promise<any>}
 */
function runDedupedFetch(ns, key, fetcher, { ttlMs, maxEntries, shouldCache } = {}) {
  const k = String(key);
  const startGlobalEpoch = globalEpoch;
  const startNsEpoch = ns.epoch;

  const existing = ns.inFlight.get(k);
  if (existing && existing.globalEpoch === startGlobalEpoch && existing.nsEpoch === startNsEpoch) {
    return existing.promise;
  }

  const token = { promise: null, globalEpoch: startGlobalEpoch, nsEpoch: startNsEpoch };
  const promise = Promise.resolve()
    .then(() => fetcher())
    .then((value) => {
      if (
        globalEpoch === startGlobalEpoch &&
        ns.epoch === startNsEpoch &&
        ns.inFlight.get(k) === token
      ) {
        const allow = typeof shouldCache === 'function' ? shouldCache(value) : true;
        if (allow) {
          setCacheEntry(k, value, { namespace: ns.name, ttlMs, maxEntries });
        }
      }
      return value;
    })
    .finally(() => {
      if (ns.inFlight.get(k) === token) {
        ns.inFlight.delete(k);
      }
    });

  token.promise = promise;
  ns.inFlight.set(k, token);
  return promise;
}

/**
 * Tải dữ liệu theo mô hình Stale-While-Revalidate (SWR):
 * - Còn hạn: trả ngay từ cache (0ms).
 * - Hết hạn (stale): trả ngay dữ liệu cũ, âm thầm gọi lại nền (dedupe inFlight) và gọi `onRevalidate(fresh)`.
 * - Chưa có cache hoặc `force: true`: chờ fetcher (dedupe inFlight) rồi lưu cache.
 * @param {string} key
 * @param {() => Promise<any>} fetcher
 * @param {{ namespace?: string, ttlMs?: number, maxEntries?: number, force?: boolean, onRevalidate?: (fresh: any) => void, onError?: (err: any) => void, shouldCache?: (val: any) => boolean }} [opts]
 * @returns {Promise<{ data: any, fromCache: boolean, isStale: boolean, revalidating: Promise<any>|null }>}
 */
export async function fetchSWR(
  key,
  fetcher,
  {
    namespace = DEFAULT_NAMESPACE,
    ttlMs,
    maxEntries,
    force = false,
    onRevalidate = null,
    onError = null,
    shouldCache = null,
  } = {}
) {
  const ns = ensureNamespace(namespace, { maxEntries, ttlMs });
  const k = String(key);

  if (!force) {
    const cached = getCacheEntry(k, { namespace: ns.name });
    if (cached) {
      if (!cached.isStale) {
        return { data: cached.value, fromCache: true, isStale: false, revalidating: null };
      }
      const startGlobalEpoch = globalEpoch;
      const startNsEpoch = ns.epoch;
      const revalidating = runDedupedFetch(ns, k, fetcher, { ttlMs, maxEntries, shouldCache })
        .then((fresh) => {
          if (globalEpoch === startGlobalEpoch && ns.epoch === startNsEpoch) {
            onRevalidate?.(fresh);
          }
          return fresh;
        })
        .catch((err) => {
          onError?.(err);
          return cached.value;
        });
      return { data: cached.value, fromCache: true, isStale: true, revalidating };
    }
  }

  const fresh = await runDedupedFetch(ns, k, fetcher, { ttlMs, maxEntries, shouldCache });
  return { data: fresh, fromCache: false, isStale: false, revalidating: null };
}

/**
 * Tạo đối tượng cache theo namespace độc lập với cấu hình LRU + TTL riêng.
 * @param {string} namespace
 * @param {{ maxEntries?: number, ttlMs?: number }} [opts]
 */
export function createScopedCache(namespace, { maxEntries = DEFAULT_MAX_ENTRIES, ttlMs = DEFAULT_TTL_MS } = {}) {
  const ns = ensureNamespace(namespace, { maxEntries, ttlMs });
  return {
    namespace: ns.name,
    get(key, opts = {}) {
      return getCacheEntry(key, { namespace: ns.name, ...opts });
    },
    peek(key) {
      return getCacheEntry(key, { namespace: ns.name, touch: false });
    },
    set(key, value, customTtlMs) {
      return setCacheEntry(key, value, {
        namespace: ns.name,
        ttlMs: customTtlMs ?? ns.ttlMs,
        maxEntries: ns.maxEntries,
      });
    },
    has(key) {
      return ns.entries.has(String(key));
    },
    delete(key) {
      invalidateCache(key, { namespace: ns.name, prefix: false });
    },
    invalidate(keyOrPrefix = '', { prefix = false } = {}) {
      invalidateCache(keyOrPrefix, { namespace: ns.name, prefix });
    },
    clear() {
      invalidateCache('', { namespace: ns.name });
    },
    fetchDeduped(key, fetcher, opts = {}) {
      return runDedupedFetch(ns, key, fetcher, {
        ttlMs: opts.ttlMs ?? ns.ttlMs,
        maxEntries: opts.maxEntries ?? ns.maxEntries,
        shouldCache: opts.shouldCache,
      });
    },
    fetchSWR(key, fetcher, opts = {}) {
      return fetchSWR(key, fetcher, {
        namespace: ns.name,
        ttlMs: opts.ttlMs ?? ns.ttlMs,
        maxEntries: opts.maxEntries ?? ns.maxEntries,
        force: Boolean(opts.force),
        onRevalidate: opts.onRevalidate,
        onError: opts.onError,
        shouldCache: opts.shouldCache,
      });
    },
  };
}

/**
 * Gắn vòng đời tự động dọn sạch bộ nhớ đệm khi người dùng đăng xuất hoặc chuyển tài khoản.
 */
export function initDataCacheLifecycle() {
  if (lifecycleBound) return;
  lifecycleBound = true;
  onMeChange((me) => {
    const nextUid = me?.id || null;
    if (!nextUid || (lastAuthUserId && nextUid !== lastAuthUserId)) {
      clearAllCaches();
    }
    lastAuthUserId = nextUid;
  });
}

// Tự kích hoạt vòng đời ngay khi module được nạp
initDataCacheLifecycle();
