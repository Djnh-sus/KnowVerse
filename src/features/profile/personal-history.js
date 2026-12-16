// src/features/profile/personal-history.js — Tab "Lịch sử" (Bài đã xem, Luyện tập đã làm & Điểm mạnh yếu cá nhân, cache SWR 2 phút).
import { getMe } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { fetchMyViewHistory, fetchMyQuizAttempts } from '../content/history-store.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../ui/dom.js';
import { openSavedContribution } from './personal-favorites.js';
import { fetchMyLessonMastery, renderPersonalMasteryList } from './personal-mastery-tab.js';

const HISTORY_TTL_MS = 2 * 60 * 1000;
const historyCache = createScopedCache('personal-history', {
  maxEntries: 2,
  ttlMs: HISTORY_TTL_MS,
});

function buildHistorySignature(bundle) {
  if (!bundle) return '0';
  const v = Array.isArray(bundle.viewsList) ? bundle.viewsList : [];
  const a = Array.isArray(bundle.attemptsList) ? bundle.attemptsList : [];
  const mItems = Array.isArray(bundle.masteryData?.items) ? bundle.masteryData.items : [];
  const mSig = `${mItems.length}:${bundle.masteryData?.overall_accuracy_pct ?? ''}:${mItems[0]?.lesson_id || ''}:${mItems[0]?.accuracy_pct ?? ''}`;
  return `${v.length}:${v[0]?.contributionId || ''}:${v[0]?.viewedAt || ''}|${a.length}:${a[0]?.id || ''}:${a[0]?.submitted_at || ''}|${mSig}`;
}

export function hasCachedHistory(me = getMe()) {
  if (!me?.id) return false;
  return Boolean(historyCache.get(me.id, { touch: false }));
}

async function fetchHistoryBundle() {
  const [viewsRes, attRes, masteryRes] = await Promise.all([
    Promise.resolve(fetchMyViewHistory()).catch(() => []),
    Promise.resolve(fetchMyQuizAttempts(30)).catch(() => []),
    Promise.resolve(fetchMyLessonMastery(window.KV_SB)).catch(() => null),
  ]);
  return {
    viewsList: Array.isArray(viewsRes) ? viewsRes : [],
    attemptsList: Array.isArray(attRes) ? attRes : [],
    masteryData: masteryRes,
  };
}

function buildViewHistoryCard(viewItem, modal) {
  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        { style: { minWidth: 0, flex: '1 1 0' } },
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, viewItem.title || 'Bài học'),
        h(
          'div',
          { className: 'kv-pill-row' },
          viewItem.subjectName ? h('span', { className: 'kv-chip' }, viewItem.subjectName) : null,
          viewItem.lessonTitle
            ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, viewItem.lessonTitle)
            : null,
          viewItem.viewedAt
            ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(viewItem.viewedAt))
            : null
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => openSavedContribution(viewItem, modal),
        },
        'Mở lại'
      )
    )
  );
}

function buildAttemptHistoryCard(attempt, modal) {
  const subName =
    attempt.subjects?.full_name ||
    attempt.subjects?.name ||
    attempt.lessons?.subjects?.full_name ||
    attempt.lessons?.subjects?.name ||
    '';
  const isSystemBank = attempt.source === 'system_bank';
  const title =
    attempt.lessons?.title ||
    (isSystemBank
      ? 'Ngân hàng đề'
      : attempt.source === 'pool'
        ? 'Trộn đề ngân hàng câu hỏi'
        : 'Bộ đề luyện tập');
  const dur =
    attempt.duration_sec != null
      ? `${Math.floor(attempt.duration_sec / 60)}p${String(attempt.duration_sec % 60).padStart(2, '0')}s`
      : '';

  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        { style: { minWidth: 0, flex: '1 1 0' } },
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, title),
        h(
          'div',
          { className: 'kv-pill-row' },
          isSystemBank && attempt.lessons?.title ? h('span', { className: 'kv-chip' }, 'Ngân hàng đề') : null,
          subName ? h('span', { className: 'kv-chip' }, subName) : null,
          h(
            'span',
            { className: 'kv-app-meta', style: { margin: 0 } },
            [
              `Đúng ${attempt.correct_count ?? 0}/${attempt.question_count ?? 0}`,
              dur,
              attempt.submitted_at ? formatDateTime(attempt.submitted_at) : '',
            ]
              .filter(Boolean)
              .join(' · ')
          )
        )
      ),
      attempt.contribution_id
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => {
                window.KV_CONTENT?.openQuizSet?.({
                  title,
                  subjectName: subName,
                  lessonTitle: attempt.lessons?.title || '',
                  contributionId: attempt.contribution_id,
                  revisionId: attempt.revision_id,
                });
              },
            },
            'Làm lại'
          )
        : null
    )
  );
}

function renderHistoryList(listHost, { mode, query, viewsList, attemptsList, masteryData, modal }) {
  clearEl(listHost);
  if (mode === 'mastery') {
    renderPersonalMasteryList(listHost, masteryData, query, attemptsList);
    return;
  }
  const q = query.trim().toLowerCase();

  if (mode === 'views') {
    const filtered = q
      ? viewsList.filter((v) =>
          `${v.title || ''} ${v.subjectName || ''} ${v.lessonTitle || ''}`.toLowerCase().includes(q)
        )
      : viewsList;
    if (!filtered.length) {
      listHost.appendChild(
        renderStateBox(
          'empty',
          q ? 'Không tìm thấy bài đã xem phù hợp.' : 'Chưa có bài học nào được xem gần đây.'
        )
      );
      return;
    }
    filtered.forEach((v) => listHost.appendChild(buildViewHistoryCard(v, modal)));
    return;
  }

  const filtered = q
    ? attemptsList.filter((a) => {
        const sub =
          a.subjects?.full_name ||
          a.subjects?.name ||
          a.lessons?.subjects?.full_name ||
          a.lessons?.subjects?.name ||
          '';
        const les = a.lessons?.title || (a.source === 'system_bank' ? 'Ngân hàng đề' : '');
        return `${sub} ${les}`.toLowerCase().includes(q);
      })
    : attemptsList;

  if (!filtered.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q
          ? 'Không tìm thấy lượt luyện tập phù hợp.'
          : 'Chưa có lịch sử làm bài luyện tập.'
      )
    );
    return;
  }

  filtered.forEach((a) => listHost.appendChild(buildAttemptHistoryCard(a, modal)));
}

export function renderHistoryTab({ host, ws, modal, setTabCleanup }) {
  const uid = getMe()?.id || null;
  let historyMode = 'views';
  let historyFilter = '';
  let viewsList = [];
  let attemptsList = [];
  let masteryData = null;
  let loaded = false;
  let lastSig = '';
  let disposed = false;

  const listHost = h('div', { className: 'kv-app-stack' });
  const draw = () =>
    renderHistoryList(listHost, {
      mode: historyMode,
      query: historyFilter,
      viewsList,
      attemptsList,
      masteryData,
      modal,
    });

  const slideBar = createSlidingTabs({
    items: [
      { key: 'views', label: 'Bài đã xem' },
      { key: 'attempts', label: 'Bài luyện tập đã làm' },
      { key: 'mastery', label: 'Lộ trình & Điểm yếu' },
    ],
    activeKey: historyMode,
    ariaLabel: 'Chọn loại lịch sử',
    onChange: (key) => {
      historyMode = key;
      if (loaded) draw();
    },
  });
  setTabCleanup?.(() => {
    disposed = true;
    slideBar.destroy();
  });

  ws.setTopBar({
    title: 'Lịch sử học tập',
    searchPlaceholder: 'Tìm trong lịch sử theo tên bài hoặc môn học...',
    debounceMs: 120,
    onSearch: (q) => {
      historyFilter = q || '';
      if (loaded) draw();
    },
  });

  const mountBundle = (bundle) => {
    viewsList = Array.isArray(bundle?.viewsList) ? bundle.viewsList : [];
    attemptsList = Array.isArray(bundle?.attemptsList) ? bundle.attemptsList : [];
    masteryData = bundle?.masteryData ?? null;
    loaded = true;
    lastSig = buildHistorySignature(bundle);
    clearEl(host);
    host.append(h('div', null, slideBar.element), listHost);
    draw();
  };

  if (!uid) {
    mountBundle({ viewsList: [], attemptsList: [], masteryData: null });
    return;
  }

  const cached = historyCache.get(uid);
  if (cached && cached.value) {
    mountBundle(cached.value);
    if (cached.isStale) {
      historyCache
        .fetchDeduped(uid, fetchHistoryBundle)
        .then((fresh) => {
          if (disposed || !host.isConnected || !fresh) return;
          if (buildHistorySignature(fresh) !== lastSig) {
            mountBundle(fresh);
          }
        })
        .catch(() => {});
    }
    return;
  }

  return (async () => {
    const bundle = await historyCache.fetchDeduped(uid, fetchHistoryBundle);
    if (disposed || !host.isConnected) return;
    mountBundle(bundle);
  })();
}
