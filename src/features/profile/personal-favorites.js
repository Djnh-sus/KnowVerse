// src/features/profile/personal-favorites.js — Tab "Mục yêu thích" trong hộp thoại Cá nhân (cache SWR 2 phút).
import { getMe } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { isMissingSchemaError, setCapability } from '../../app/capabilities.js';
import { toggleFavoriteContribution } from '../content/history-store.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

const FAVORITES_TTL_MS = 2 * 60 * 1000;
const favoritesCache = createScopedCache('personal-favorites', {
  maxEntries: 2,
  ttlMs: FAVORITES_TTL_MS,
});

const KIND_LABELS = {
  knowledge: 'Lý thuyết',
  quiz: 'Bộ đề',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

function buildFavoritesSignature(items) {
  if (!Array.isArray(items) || !items.length) return '0';
  return `${items.length}:${items.map((it) => `${it.contributionId}:${it.savedAt || ''}`).join(',')}`;
}

export function hasCachedFavorites(me = getMe()) {
  if (!me?.id) return false;
  return Boolean(favoritesCache.get(me.id, { touch: false }));
}

export function invalidateFavoritesCache(uid = getMe()?.id) {
  if (uid) favoritesCache.delete(uid);
  else favoritesCache.clear();
}

function readLocalFavorites(uid) {
  try {
    const raw = localStorage.getItem(`kv_favs_${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export async function fetchFavorites() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!me?.id) return [];

  if (sb) {
    const rpcRes = await sb.rpc('my_favorites', { p_limit: 50, p_offset: 0 });
    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      setCapability('ext06Favorites', true);
      return rpcRes.data.map((r) => ({
        contributionId: r.contribution_id,
        revisionId: r.revision_id || null,
        title: r.title || 'Bài học',
        kind: r.kind || 'knowledge',
        subjectName: r.subject_name || '',
        lessonTitle: r.lesson_title || '',
        savedAt: r.created_at || null,
      }));
    }

    const tblRes = await sb
      .from('favorites')
      .select(
        'contribution_id, created_at, contributions(id, kind, published_revision_id, lessons(title, subjects(name)), revisions!revisions_contribution_id_fkey(id, title))'
      )
      .eq('user_id', me.id)
      .order('created_at', { ascending: false })
      .range(0, 49);

    if (!tblRes.error && Array.isArray(tblRes.data)) {
      return tblRes.data
        .filter((r) => r.contributions)
        .map((r) => {
          const c = r.contributions;
          const revs = Array.isArray(c.revisions) ? c.revisions : [];
          const pub = revs.find((x) => x.id === c.published_revision_id) || revs[0];
          return {
            contributionId: r.contribution_id,
            revisionId: c.published_revision_id || pub?.id || null,
            title: pub?.title || 'Bài học',
            kind: c.kind || 'knowledge',
            subjectName: c.lessons?.subjects?.name || '',
            lessonTitle: c.lessons?.title || '',
            savedAt: r.created_at || null,
          };
        });
    }
    if (rpcRes.error && isMissingSchemaError(rpcRes.error)) setCapability('ext06Favorites', false);
  }
  return readLocalFavorites(me.id);
}

export function openSavedContribution(item) {
  if (!item?.contributionId || !window.KV_CONTENT) return;
  if (item.kind === 'quiz') {
    window.KV_CONTENT.openQuizSet?.({
      title: item.title,
      subjectName: item.subjectName,
      lessonTitle: item.lessonTitle,
      contributionId: item.contributionId,
      revisionId: item.revisionId,
    });
    return;
  }
  window.KV_CONTENT.openReader?.(
    { contribution_id: item.contributionId, revision_id: item.revisionId, title: item.title },
    { subjectName: item.subjectName, lessonTitle: item.lessonTitle, kind: item.kind }
  );
}

function buildFavoriteCard(item, modal, onRemove) {
  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-multi-action' },
      h(
        'div',
        { style: { minWidth: 0, flex: '1 1 0' } },
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, item.title),
        h(
          'div',
          { className: 'kv-pill-row' },
          h('span', { className: 'kv-chip' }, KIND_LABELS[item.kind] || 'Bài học'),
          item.subjectName ? h('span', { className: 'kv-chip' }, item.subjectName) : null,
          item.lessonTitle
            ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, item.lessonTitle)
            : null,
          item.savedAt
            ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(item.savedAt))
            : null
        )
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: () => openSavedContribution(item, modal),
          },
          'Mở xem'
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: async () => {
              await toggleFavoriteContribution(item);
              invalidateFavoritesCache();
              showToast('Đã bỏ khỏi Mục yêu thích.');
              onRemove(item.contributionId);
            },
          },
          'Bỏ lưu'
        )
      )
    )
  );
}

function renderFavoriteList(listHost, allItems, query, modal, onRemove) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const list = q
    ? allItems.filter((it) =>
        `${it.title || ''} ${it.subjectName || ''} ${it.lessonTitle || ''}`.toLowerCase().includes(q)
      )
    : allItems;

  if (!list.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q
          ? 'Không có mục yêu thích nào khớp từ khóa.'
          : 'Chưa có bài học yêu thích nào.'
      )
    );
    return;
  }

  list.forEach((item) => {
    listHost.appendChild(buildFavoriteCard(item, modal, onRemove));
  });
}

export function renderFavoritesTab({ host, ws, modal }) {
  const me = getMe();
  const uid = me?.id || null;
  let favFilter = '';
  let allItems = [];
  let lastSig = '';
  const listHost = h('div', { className: 'kv-app-stack' });

  const onRemove = (contributionId) => {
    allItems = allItems.filter((it) => it.contributionId !== contributionId);
    lastSig = buildFavoritesSignature(allItems);
    renderFavoriteList(listHost, allItems, favFilter, modal, onRemove);
  };

  const mountItems = (items) => {
    allItems = Array.isArray(items) ? [...items] : [];
    lastSig = buildFavoritesSignature(allItems);
    clearEl(host);
    host.appendChild(listHost);
    renderFavoriteList(listHost, allItems, favFilter, modal, onRemove);
  };

  ws.setTopBar({
    title: 'Mục yêu thích',
    searchPlaceholder: 'Tìm bài yêu thích theo tiêu đề, môn hoặc bài học...',
    debounceMs: 120,
    onSearch: (q) => {
      favFilter = q || '';
      renderFavoriteList(listHost, allItems, favFilter, modal, onRemove);
    },
  });

  if (!uid) {
    mountItems([]);
    return;
  }

  const cached = favoritesCache.get(uid);
  if (cached && Array.isArray(cached.value)) {
    mountItems(cached.value);
    if (cached.isStale) {
      favoritesCache
        .fetchDeduped(uid, fetchFavorites, { shouldCache: (val) => Array.isArray(val) })
        .then((fresh) => {
          if (!listHost.isConnected || !Array.isArray(fresh)) return;
          if (buildFavoritesSignature(fresh) !== lastSig) {
            mountItems(fresh);
          }
        })
        .catch(() => {});
    }
    return;
  }

  return (async () => {
    const items = await favoritesCache.fetchDeduped(uid, fetchFavorites, {
      shouldCache: (val) => Array.isArray(val),
    });
    if (!host.isConnected) return;
    mountItems(items);
  })();
}
