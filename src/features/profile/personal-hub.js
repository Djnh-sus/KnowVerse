// src/features/profile/personal-hub.js — Mục "Cá nhân" (Bố cục 2 cột PC / Mobile 900px: Mục yêu thích, Lịch sử, Thông báo, Bài của lớp).
import { getMe, onMeChange } from '../../app/session.js';
import { isMissingSchemaError, setCapability } from '../../app/capabilities.js';
import {
  toggleFavoriteContribution,
  fetchMyViewHistory,
  fetchMyQuizAttempts,
} from '../content/history-store.js';
import { openClassPostReader } from '../content/reader-view.js';
import { createManageWorkspace } from '../../ui/manage-shell.js';
import { createCustomSelect, createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, svgEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

let unreadCount = 0;
let realtimeChannel = null;

const KIND_LABELS = {
  knowledge: 'Lý thuyết',
  quiz: 'Bộ đề',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

function iconBookmark() {
  return svgEl('0 0 24 24', [
    { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' },
  ]);
}

function updateNotifBadge(count) {
  unreadCount = Math.max(0, Number(count) || 0);
  const badge = document.querySelector('#kvMenuPersonalBadge');
  if (badge) {
    badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
    badge.hidden = unreadCount === 0;
  }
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

async function fetchFavorites() {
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

function readShownNotifIds(uid) {
  if (!uid) return new Set();
  try {
    const raw = localStorage.getItem(`kv_shown_review_notifs_${uid}`);
    const arr = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}

function saveShownNotifIds(uid, setObj) {
  if (!uid) return;
  try {
    const arr = Array.from(setObj).slice(-120);
    localStorage.setItem(`kv_shown_review_notifs_${uid}`, JSON.stringify(arr));
  } catch {
    // Bỏ qua nếu bộ nhớ bị khóa
  }
}

async function refreshUnreadNotifications(me, { announceReview = false } = {}) {
  const sb = window.KV_SB;
  if (!sb || !me?.id) {
    updateNotifBadge(0);
    return;
  }
  const { data, error } = await sb
    .from('notifications')
    .select('id, kind, title, body, link_ref, created_at')
    .eq('user_id', me.id)
    .eq('is_read', false)
    .order('created_at', { ascending: false })
    .range(0, 99);
  if (!error && Array.isArray(data)) {
    updateNotifBadge(data.length);
    if (announceReview && data.length > 0) {
      const shown = readShownNotifIds(me.id);
      const freshReviews = data.filter((n) => n && n.kind === 'review_result' && n.id && !shown.has(n.id));
      if (freshReviews.length > 0) {
        freshReviews.forEach((n) => shown.add(n.id));
        saveShownNotifIds(me.id, shown);
        const approvedList = freshReviews.filter(
          (n) => n.link_ref?.approved === true || String(n.title || '').includes('đã được duyệt')
        );
        if (approvedList.length === 1) {
          const postTitle = String(approvedList[0].body || '').trim();
          showToast(
            postTitle
              ? `Bài "${postTitle}" của bạn đã được duyệt! Xem trong Cá nhân → Thông báo.`
              : 'Bài của bạn đã được duyệt! Xem trong Cá nhân → Thông báo.',
            5200
          );
        } else if (approvedList.length > 1) {
          showToast(`Bạn có ${approvedList.length} bài đã được duyệt! Mở Cá nhân → Thông báo để xem.`, 5200);
        } else {
          const latest = freshReviews[0];
          showToast(
            latest.body ? `${latest.title}: ${latest.body}` : latest.title || 'Có kết quả duyệt bài mới.',
            4800
          );
        }
      }
    }
  } else {
    updateNotifBadge(0);
  }
}

function teardownRealtime() {
  if (realtimeChannel && window.KV_SB) {
    try {
      window.KV_SB.removeChannel(realtimeChannel);
    } catch {
      // Bỏ qua
    }
  }
  realtimeChannel = null;
}

function setupRealtimeNotifications(me) {
  teardownRealtime();
  const sb = window.KV_SB;
  if (!sb || !me?.id) return;

  realtimeChannel = sb
    .channel(`kv-notifs-${me.id}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `user_id=eq.${me.id}`,
      },
      (payload) => {
        const row = payload?.new;
        if (row && !row.is_read) {
          updateNotifBadge(unreadCount + 1);
          if (row.kind === 'review_result' && row.id) {
            const shown = readShownNotifIds(me.id);
            shown.add(row.id);
            saveShownNotifIds(me.id, shown);
            const msg = row.body ? `${row.title || 'Thông báo'}: "${row.body}"` : row.title;
            if (msg) showToast(msg, 4800);
          } else if (row.title) {
            showToast(row.title, 3600);
          }
        }
      }
    )
    .subscribe();
}

function dedupeMyStudentClasses(me) {
  const rows = Array.isArray(me?.studentClasses)
    ? me.studentClasses
    : Array.isArray(me?.classes)
      ? me.classes.filter((r) => r && r.my_role === 'student')
      : [];
  const map = new Map();
  for (const r of rows) {
    if (!r?.class_id || r.my_role !== 'student' || map.has(r.class_id)) continue;
    map.set(r.class_id, {
      class_id: r.class_id,
      school_id: r.school_id,
      name: r.name,
      grade_id: r.grade_id,
      is_archived: Boolean(r.is_archived),
    });
  }
  return Array.from(map.values());
}

export function openPersonalHub(initialTab = 'favorites') {
  const sb = window.KV_SB;
  const me = getMe();
  if (!me) return;

  const myClasses = dedupeMyStudentClasses(me);
  const hasClasses = myClasses.length > 0;

  function buildTabs() {
    const tabs = [
      { key: 'favorites', label: 'Mục yêu thích' },
      { key: 'history', label: 'Lịch sử' },
      {
        key: 'notifications',
        label: 'Thông báo',
        badge: unreadCount > 0 ? (unreadCount > 99 ? '99+' : String(unreadCount)) : null,
      },
    ];
    if (hasClasses) {
      tabs.push({ key: 'class_posts', label: 'Bài của lớp' });
    }
    return tabs;
  }

  const validKeys = new Set(buildTabs().map((t) => t.key));
  let activeTab = validKeys.has(initialTab) ? initialTab : 'favorites';

  openOverlay({
    id: 'kvPersonalHubOverlay',
    title: 'Cá nhân',
    subtitle: '',
    size: 'detail',
    renderBody(body, modal) {
      modal.panel.classList.add('is-mws-mode');

      let tabCleanup = null;
      const runTabCleanup = () => {
        if (tabCleanup) {
          try {
            tabCleanup();
          } catch {
            // Bỏ qua
          }
          tabCleanup = null;
        }
      };

      const ws = createManageWorkspace(body, {
        title: 'Cá nhân',
        tabs: buildTabs(),
        activeTab,
        onClose: () => modal.close(),
        onTabChange: (key) => {
          activeTab = key;
          renderCurrentTab();
        },
      });
      const host = ws.bodyHost;

      modal.onCleanup(() => {
        runTabCleanup();
        ws.destroy();
      });

      // ---------- 1. MỤC YÊU THÍCH ----------
      async function renderFavoritesTab() {
        let favFilter = '';
        let allItems = [];
        const listHost = h('div', { className: 'kv-app-stack' });

        function drawFavs() {
          clearEl(listHost);
          const q = favFilter.trim().toLowerCase();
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
                  : 'Bạn chưa lưu bài học nào. Bấm "Yêu thích" khi đọc bài để giữ lại ở đây.'
              )
            );
            return;
          }

          list.forEach((it) => {
            listHost.appendChild(
              h(
                'div',
                { className: 'kv-app-card' },
                h(
                  'div',
                  { className: 'kv-q-head' },
                  h(
                    'div',
                    { style: { minWidth: 0, flex: 1 } },
                    h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, it.title),
                    h(
                      'div',
                      { className: 'kv-pill-row' },
                      h('span', { className: 'kv-chip' }, KIND_LABELS[it.kind] || 'Bài học'),
                      it.subjectName ? h('span', { className: 'kv-chip' }, it.subjectName) : null,
                      it.lessonTitle
                        ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, it.lessonTitle)
                        : null,
                      it.savedAt
                        ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(it.savedAt))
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
                        onClick: () => {
                          modal.close(true);
                          if (it.kind === 'quiz') {
                            window.KV_CONTENT?.openQuizSet?.({
                              title: it.title,
                              subjectName: it.subjectName,
                              lessonTitle: it.lessonTitle,
                              contributionId: it.contributionId,
                              revisionId: it.revisionId,
                            });
                          } else {
                            window.KV_CONTENT?.openReader?.(
                              { contribution_id: it.contributionId, revision_id: it.revisionId, title: it.title },
                              { subjectName: it.subjectName, lessonTitle: it.lessonTitle, kind: it.kind }
                            );
                          }
                        },
                      },
                      'Mở xem'
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'kv-app-btn is-ghost is-sm',
                        onClick: async () => {
                          await toggleFavoriteContribution(it);
                          showToast('Đã bỏ khỏi Mục yêu thích.');
                          renderFavoritesTab();
                        },
                      },
                      'Bỏ lưu'
                    )
                  )
                )
              )
            );
          });
        }

        ws.setTopBar({
          title: 'Mục yêu thích',
          searchPlaceholder: 'Tìm bài yêu thích theo tiêu đề, môn hoặc bài học...',
          debounceMs: 120,
          onSearch: (q) => {
            favFilter = q || '';
            drawFavs();
          },
        });

        clearEl(host);
        host.appendChild(renderStateBox('loading', 'Đang tải danh sách yêu thích...'));
        allItems = await fetchFavorites();
        await swapLoadingToContent(host, () => {
          host.appendChild(listHost);
          drawFavs();
        });
      }

      // ---------- 2. LỊCH SỬ (ĐÃ XEM & ĐÃ LÀM BÀI) ----------
      async function renderHistoryTab() {
        let historyMode = 'views'; // 'views' | 'attempts'
        let historyFilter = '';
        let viewsList = [];
        let attemptsList = [];
        let loaded = false;

        const slideBar = createSlidingTabs({
          items: [
            { key: 'views', label: 'Bài đã xem' },
            { key: 'attempts', label: 'Bài tự luyện đã làm' },
          ],
          activeKey: historyMode,
          ariaLabel: 'Chọn loại lịch sử',
          onChange: (key) => {
            historyMode = key;
            if (loaded) drawHistory();
          },
        });
        tabCleanup = () => slideBar.destroy();

        const listHost = h('div', { className: 'kv-app-stack' });

        function drawHistory() {
          clearEl(listHost);
          const q = historyFilter.trim().toLowerCase();

          if (historyMode === 'views') {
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
            filtered.forEach((v) => {
              listHost.appendChild(
                h(
                  'div',
                  { className: 'kv-app-card' },
                  h(
                    'div',
                    { className: 'kv-q-head' },
                    h(
                      'div',
                      { style: { minWidth: 0, flex: 1 } },
                      h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, v.title || 'Bài học'),
                      h(
                        'div',
                        { className: 'kv-pill-row' },
                        v.subjectName ? h('span', { className: 'kv-chip' }, v.subjectName) : null,
                        v.lessonTitle
                          ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, v.lessonTitle)
                          : null,
                        v.viewedAt
                          ? h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(v.viewedAt))
                          : null
                      )
                    ),
                    h(
                      'button',
                      {
                        type: 'button',
                        className: 'kv-app-btn is-primary is-sm',
                        onClick: () => {
                          if (!v.contributionId || !window.KV_CONTENT) return;
                          modal.close(true);
                          if (v.kind === 'quiz') {
                            window.KV_CONTENT.openQuizSet?.({
                              title: v.title,
                              subjectName: v.subjectName,
                              lessonTitle: v.lessonTitle,
                              contributionId: v.contributionId,
                              revisionId: v.revisionId,
                            });
                          } else {
                            window.KV_CONTENT.openReader?.(
                              { contribution_id: v.contributionId, revision_id: v.revisionId, title: v.title },
                              { subjectName: v.subjectName, lessonTitle: v.lessonTitle, kind: v.kind }
                            );
                          }
                        },
                      },
                      'Mở lại'
                    )
                  )
                )
              );
            });
            return;
          }

          // attempts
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

          filtered.forEach((a) => {
            const subName = a.lessons?.subjects?.name || '';
            const title =
              a.lessons?.title || (a.source === 'pool' ? 'Trộn đề ngân hàng câu hỏi' : 'Bộ đề tự luyện');
            const dur =
              a.duration_sec != null
                ? `${Math.floor(a.duration_sec / 60)}p${String(a.duration_sec % 60).padStart(2, '0')}s`
                : '';

            listHost.appendChild(
              h(
                'div',
                { className: 'kv-app-card' },
                h(
                  'div',
                  { className: 'kv-q-head' },
                  h(
                    'div',
                    { style: { minWidth: 0, flex: 1 } },
                    h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, title),
                    h(
                      'div',
                      { className: 'kv-pill-row' },
                      subName ? h('span', { className: 'kv-chip' }, subName) : null,
                      h(
                        'span',
                        { className: 'kv-app-meta', style: { margin: 0 } },
                        [
                          `Đúng ${a.correct_count ?? 0}/${a.question_count ?? 0}`,
                          dur,
                          a.submitted_at ? formatDateTime(a.submitted_at) : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      )
                    )
                  ),
                  a.contribution_id
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'kv-app-btn is-ghost is-sm',
                          onClick: () => {
                            modal.close(true);
                            window.KV_CONTENT?.openQuizSet?.({
                              title,
                              subjectName: subName,
                              lessonTitle: a.lessons?.title || '',
                              contributionId: a.contribution_id,
                              revisionId: a.revision_id,
                            });
                          },
                        },
                        'Làm lại'
                      )
                    : null
                )
              )
            );
          });
        }

        ws.setTopBar({
          title: 'Lịch sử học tập',
          searchPlaceholder: 'Tìm trong lịch sử theo tên bài hoặc môn học...',
          debounceMs: 120,
          onSearch: (q) => {
            historyFilter = q || '';
            if (loaded) drawHistory();
          },
        });

        const histLoaderWrap = h('div', { className: 'kv-app-stack' }, renderStateBox('loading', 'Đang tải lịch sử học tập...'));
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
          drawHistory();
        });
      }

      // ---------- 3. THÔNG BÁO ----------
      async function renderNotificationsTab() {
        let notifFilter = '';
        let allRows = [];
        const listHost = h('div', { className: 'kv-app-stack' });

        ws.setTopBar({
          title: 'Thông báo',
          searchPlaceholder: 'Tìm thông báo theo tiêu đề hoặc nội dung...',
          debounceMs: 120,
          onSearch: (q) => {
            notifFilter = q || '';
            drawNotifs();
          },
        });

        clearEl(host);
        if (!sb) {
          host.appendChild(renderStateBox('empty', 'Chưa có thông báo nào.'));
          return;
        }
        host.appendChild(renderStateBox('loading', 'Đang tải thông báo...'));

        const { data, error } = await sb
          .from('notifications')
          .select('id, kind, title, body, link_ref, is_read, created_at')
          .eq('user_id', me.id)
          .order('created_at', { ascending: false })
          .range(0, 49);

        if (error) {
          await swapLoadingToContent(host, () => {
            host.appendChild(
              renderStateBox(
                isMissingSchemaError(error) ? 'empty' : 'error',
                isMissingSchemaError(error)
                  ? 'Hộp thư thông báo hiện chưa mở trên máy chủ.'
                  : 'Không tải được thông báo.'
              )
            );
          });
          return;
        }

        allRows = data || [];
        const unreadIds = allRows.filter((r) => !r.is_read).map((r) => r.id);
        updateNotifBadge(unreadIds.length);
        ws.setTabs(buildTabs(), activeTab);

        const markBar = unreadIds.length
          ? h(
              'div',
              { style: { display: 'flex', justifyContent: 'flex-end' } },
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: async () => {
                    const { error: mErr } = await sb.rpc('mark_notifications_read', { p_ids: unreadIds });
                    if (mErr) {
                      showToast('Tính năng đánh dấu đã đọc hiện chưa sẵn sàng trên máy chủ.');
                      return;
                    }
                    updateNotifBadge(0);
                    showToast('Đã đánh dấu tất cả là đã đọc.');
                    renderNotificationsTab();
                  },
                },
                'Đánh dấu đã đọc tất cả'
              )
            )
          : null;

        function drawNotifs() {
          clearEl(listHost);
          const q = notifFilter.trim().toLowerCase();
          const rows = q
            ? allRows.filter((n) => `${n.title || ''} ${n.body || ''}`.toLowerCase().includes(q))
            : allRows;

          if (!rows.length) {
            listHost.appendChild(
              renderStateBox('empty', q ? 'Không có thông báo nào khớp từ khóa.' : 'Bạn chưa có thông báo nào.')
            );
            return;
          }

          rows.forEach((n) => {
            const ref = n.link_ref && typeof n.link_ref === 'object' ? n.link_ref : null;
            const openNotif = () => {
              if (!n.is_read) {
                n.is_read = true;
                unreadCount = Math.max(0, unreadCount - 1);
                updateNotifBadge(unreadCount);
                ws.setTabs(buildTabs(), activeTab);
                Promise.resolve(sb.rpc('mark_notifications_read', { p_ids: [n.id] })).catch(() => {});
              }
              if (!ref?.type) {
                drawNotifs();
                return;
              }
              if (ref.type === 'review') {
                modal.close(true);
                window.KV_MANAGE?.open?.('review');
              } else if (ref.type === 'class_requests') {
                modal.close(true);
                window.KV_MANAGE?.open?.('classes');
              } else if (ref.type === 'class_post') {
                if (hasClasses) {
                  activeTab = 'class_posts';
                  ws.setActiveTab('class_posts');
                  renderCurrentTab();
                } else {
                  modal.close(true);
                  window.KV_MANAGE?.open?.('classes');
                }
              } else if (ref.type === 'class') {
                if (hasClasses && ref.approved) {
                  activeTab = 'class_posts';
                  ws.setActiveTab('class_posts');
                  renderCurrentTab();
                } else {
                  modal.close(true);
                  window.KV_ONBOARDING?.openJoinDialog?.('class');
                }
              } else if (ref.type === 'school_requests') {
                modal.close(true);
                window.KV_MANAGE?.open?.('school');
              } else if (ref.type === 'revision' && ref.contribution_id) {
                modal.close(true);
                window.KV_MY_POSTS?.openModal?.(ref.contribution_id);
              } else if (ref.type === 'school') {
                modal.close(true);
                window.KV_ONBOARDING?.openJoinDialog?.('school');
              } else {
                drawNotifs();
              }
            };

            listHost.appendChild(
              h(
                'div',
                {
                  className: 'kv-app-card',
                  role: 'button',
                  tabindex: '0',
                  style: {
                    cursor: 'pointer',
                    ...(!n.is_read ? { borderColor: 'rgba(255,255,255,0.42)' } : {}),
                  },
                  onClick: openNotif,
                  onKeydown: (e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      openNotif();
                    }
                  },
                },
                h(
                  'div',
                  { className: 'kv-q-head' },
                  h('strong', null, n.title || 'Thông báo'),
                  h(
                    'div',
                    { className: 'kv-pill-row' },
                    !n.is_read ? h('span', { className: 'kv-review-pill is-warn' }, 'Mới') : null,
                    h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(n.created_at))
                  )
                ),
                n.body ? h('p', { className: 'kv-app-desc', style: { marginTop: '4px' } }, n.body) : null
              )
            );
          });
        }

        await swapLoadingToContent(host, () => {
          if (markBar) host.appendChild(markBar);
          host.appendChild(listHost);
          drawNotifs();
        });
      }

      // ---------- 4. BÀI CỦA LỚP (chỉ hiện khi tham gia lớp) ----------
      async function renderClassPostsTab() {
        if (!hasClasses || !sb) {
          ws.setTopBar({ title: 'Bài của lớp' });
          clearEl(host);
          host.appendChild(renderStateBox('empty', 'Bạn hiện chưa tham gia lớp học nào.'));
          return;
        }

        let selectedCls = myClasses[0];
        let postQuery = '';
        let posts = [];
        let subMap = new Map();
        const listHost = h('div', { className: 'kv-app-stack' });
        let clsPicker = null;

        if (myClasses.length > 1) {
          clsPicker = createCustomSelect({
            ariaLabel: 'Chọn lớp học',
            value: selectedCls.class_id,
            options: myClasses.map((c) => ({
              value: c.class_id,
              label: `Lớp ${c.name} (Khối ${c.grade_id})`,
            })),
            onChange: (val) => {
              selectedCls = myClasses.find((c) => c.class_id === val) || myClasses[0];
              loadClassFeed();
            },
          });
          tabCleanup = () => clsPicker?.destroy();
        }

        function drawClassPosts() {
          clearEl(listHost);
          const q = postQuery.trim().toLowerCase();
          const filtered = q
            ? posts.filter((p) => {
                const subName = subMap.get(p.subject_id) || '';
                const kindLbl = p.kind === 'assignment' ? 'bài tập' : 'thông báo';
                return `${p.title || ''} ${subName} ${kindLbl}`.toLowerCase().includes(q);
              })
            : posts;

          if (!filtered.length) {
            listHost.appendChild(
              renderStateBox(
                'empty',
                q ? 'Không tìm thấy bài lớp nào khớp từ khóa.' : `Lớp ${selectedCls.name} hiện chưa có bài tập hoặc thông báo nào.`
              )
            );
            return;
          }

          filtered.forEach((p) => {
            const subName = subMap.get(p.subject_id) || 'Môn học';
            const isUrgent = p.due_at && new Date(p.due_at).getTime() - Date.now() <= 24 * 60 * 60 * 1000;
            listHost.appendChild(
              h(
                'div',
                { className: 'kv-app-card' },
                h(
                  'div',
                  { className: 'kv-q-head' },
                  h(
                    'div',
                    { style: { minWidth: 0, flex: 1 } },
                    h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, p.title),
                    h(
                      'div',
                      { className: 'kv-pill-row' },
                      h('span', { className: 'kv-chip' }, p.kind === 'assignment' ? 'Bài tập' : 'Thông báo'),
                      h('span', { className: 'kv-chip' }, subName),
                      p.due_at
                        ? h(
                            'span',
                            { className: isUrgent ? 'kv-review-pill is-bad' : 'kv-chip' },
                            `Hạn nộp: ${formatDateTime(p.due_at)}`
                          )
                        : null
                    )
                  ),
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-primary is-sm',
                      onClick: () => openClassPostReader(p, subName),
                    },
                    'Mở xem'
                  )
                )
              )
            );
          });
        }

        ws.setTopBar({
          title: `Bài của lớp ${selectedCls.name}`,
          searchPlaceholder: 'Tìm bài tập, thông báo hoặc môn học trong lớp...',
          debounceMs: 120,
          onSearch: (q) => {
            postQuery = q || '';
            drawClassPosts();
          },
        });

        async function loadClassFeed() {
          clearEl(host);
          if (clsPicker) {
            host.appendChild(h('div', { style: { maxWidth: '280px' } }, clsPicker.element));
          }
          host.appendChild(renderStateBox('loading', `Đang tải bài của lớp ${selectedCls.name}...`));

          const [subRes, postRes] = await Promise.all([
            sb
              .from('subjects')
              .select('id, name')
              .eq('grade_id', selectedCls.grade_id)
              .or(`school_id.is.null,school_id.eq.${selectedCls.school_id}`),
            sb
              .from('class_posts')
              .select('id, class_id, subject_id, author_id, kind, title, body, due_at, contribution_id, state, created_at')
              .eq('class_id', selectedCls.class_id)
              .eq('state', 'active')
              .order('created_at', { ascending: false })
              .range(0, 79),
          ]);

          subMap = new Map((subRes.data || []).map((s) => [s.id, s.name]));
          posts = postRes.data || [];

          await swapLoadingToContent(host, () => {
            if (clsPicker) {
              host.appendChild(h('div', { style: { maxWidth: '280px' } }, clsPicker.element));
            }
            if (postRes.error) {
              host.appendChild(renderStateBox('error', 'Không tải được bài đăng lớp.'));
              return;
            }
            host.appendChild(listHost);
            drawClassPosts();
          });
        }

        loadClassFeed();
      }

      function renderCurrentTab() {
        runTabCleanup();
        if (activeTab === 'favorites') return renderFavoritesTab();
        if (activeTab === 'history') return renderHistoryTab();
        if (activeTab === 'notifications') return renderNotificationsTab();
        if (activeTab === 'class_posts') return renderClassPostsTab();
      }

      renderCurrentTab();
    },
  });
}

function ensurePersonalMenuItem(me) {
  const list = document.querySelector('#menu .kv-menu-list');
  const openAccountBtn = document.querySelector('#openAccount');
  if (!list || !openAccountBtn) return;

  let btn = document.querySelector('#kvOpenPersonal');
  if (!btn) {
    const badge = h('span', {
      id: 'kvMenuPersonalBadge',
      className: 'kv-app-badge',
      hidden: true,
    });
    btn = h(
      'button',
      {
        id: 'kvOpenPersonal',
        className: 'kv-menu-item',
        type: 'button',
        role: 'menuitem',
        hidden: !me,
        onClick: () => openPersonalHub('favorites'),
      },
      h('span', { className: 'kv-menu-icon', 'aria-hidden': 'true' }, iconBookmark()),
      h(
        'span',
        { className: 'kv-menu-text' },
        h('span', { className: 'kv-menu-title' }, 'Cá nhân'),
        h('span', { className: 'kv-menu-sub', id: 'kvMenuPersonalSub' }, 'Yêu thích, lịch sử & thông báo')
      ),
      badge
    );
    openAccountBtn.after(btn);
  }

  btn.hidden = !me;
  const subEl = document.querySelector('#kvMenuPersonalSub');
  if (subEl && me) {
    const hasStudentClass = dedupeMyStudentClasses(me).length > 0;
    subEl.textContent = hasStudentClass
      ? 'Yêu thích, lịch sử, thông báo & lớp'
      : 'Yêu thích, lịch sử & thông báo';
  }
  updateNotifBadge(unreadCount);
}

export function initPersonalHubFeature() {
  ensurePersonalMenuItem(getMe());

  onMeChange((me) => {
    ensurePersonalMenuItem(me);
    if (me?.id) {
      refreshUnreadNotifications(me, { announceReview: true });
      setupRealtimeNotifications(me);
    } else {
      teardownRealtime();
      updateNotifBadge(0);
    }
  });

  window.KV_PERSONAL = {
    openModal: openPersonalHub,
    refreshUnread: () => refreshUnreadNotifications(getMe()),
  };
}
