// src/features/profile/personal-history.js — Tab "Lịch sử" (Bài đã xem & Tự luyện đã làm).
import { fetchMyViewHistory, fetchMyQuizAttempts } from '../content/history-store.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openSavedContribution } from './personal-favorites.js';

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
  const subName = attempt.lessons?.subjects?.name || '';
  const title =
    attempt.lessons?.title || (attempt.source === 'pool' ? 'Trộn đề ngân hàng câu hỏi' : 'Bộ đề tự luyện');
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

function renderHistoryList(listHost, { mode, query, viewsList, attemptsList, modal }) {
  clearEl(listHost);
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
          q ? 'Không tìm thấy bài đã xem phù hợp.' : 'Các bài học bạn mở xem gần đây sẽ hiện tại đây.'
        )
      );
      return;
    }
    filtered.forEach((v) => listHost.appendChild(buildViewHistoryCard(v, modal)));
    return;
  }

  const filtered = q
    ? attemptsList.filter((a) => {
        const sub = a.lessons?.subjects?.name || '';
        const les = a.lessons?.title || '';
        return `${sub} ${les}`.toLowerCase().includes(q);
      })
    : attemptsList;

  if (!filtered.length) {
    listHost.appendChild(
      renderStateBox(
        'empty',
        q
          ? 'Không tìm thấy lượt tự luyện phù hợp.'
          : 'Hoàn thành một bộ đề tự luyện để lưu lại lịch sử của riêng bạn tại đây.'
      )
    );
    return;
  }

  filtered.forEach((a) => listHost.appendChild(buildAttemptHistoryCard(a, modal)));
}

export async function renderHistoryTab({ host, ws, modal, setTabCleanup }) {
  let historyMode = 'views';
  let historyFilter = '';
  let viewsList = [];
  let attemptsList = [];
  let loaded = false;

  const listHost = h('div', { className: 'kv-app-stack' });
  const draw = () =>
    renderHistoryList(listHost, {
      mode: historyMode,
      query: historyFilter,
      viewsList,
      attemptsList,
      modal,
    });

  const slideBar = createSlidingTabs({
    items: [
      { key: 'views', label: 'Bài đã xem' },
      { key: 'attempts', label: 'Bài tự luyện đã làm' },
    ],
    activeKey: historyMode,
    ariaLabel: 'Chọn loại lịch sử',
    onChange: (key) => {
      historyMode = key;
      if (loaded) draw();
    },
  });
  setTabCleanup(() => slideBar.destroy());

  ws.setTopBar({
    title: 'Lịch sử học tập',
    searchPlaceholder: 'Tìm trong lịch sử theo tên bài hoặc môn học...',
    debounceMs: 120,
    onSearch: (q) => {
      historyFilter = q || '';
      if (loaded) draw();
    },
  });

  const histLoaderWrap = h(
    'div',
    { className: 'kv-app-stack' },
    renderStateBox('loading', 'Đang tải lịch sử học tập...')
  );
  clearEl(host);
  host.append(h('div', null, slideBar.element), histLoaderWrap);

  const [viewsRes, attRes] = await Promise.all([
    Promise.resolve(fetchMyViewHistory()).catch(() => []),
    Promise.resolve(fetchMyQuizAttempts(30)).catch(() => []),
  ]);
  viewsList = Array.isArray(viewsRes) ? viewsRes : [];
  attemptsList = Array.isArray(attRes) ? attRes : [];
  loaded = true;

  await swapLoadingToContent(histLoaderWrap, () => {
    histLoaderWrap.appendChild(listHost);
    draw();
  });
}
