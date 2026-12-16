// src/features/profile/notifications/notifications-view.js — Giao diện tab & trang toàn màn hình "Thông báo".
import { isMissingSchemaError } from '../../../app/capabilities.js';
import { getMe, dedupeMyStudentClasses } from '../../../app/session.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../../ui/dom.js';
import { openShellPage } from '../../../ui/shell/full-page.js';
import { showToast } from '../../../ui/toast.js';
import {
  NOTIF_MAX_ITEMS,
  buildNotifSignature,
  clearActiveNotifListener,
  fetchNotificationsDeduped,
  getCachedNotificationsEntry,
  getUnreadCount,
  hasCachedNotifications,
  markAllNotificationsReadOnServer,
  markCachedNotificationsRead,
  markNotificationsReadOnServer,
  resolveAccurateUnreadCount,
  setActiveNotifListener,
  setCachedNotifications,
  setCachedNotificationsReadState,
  updateNotifBadge,
} from './notifications-store.js';

function handleNotificationNavigation(ref, { modal, hasClasses, switchToClassPosts, redraw }) {
  if (!ref?.type) {
    redraw();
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
      switchToClassPosts();
    } else {
      modal.close(true);
      window.KV_MANAGE?.open?.('classes');
    }
  } else if (ref.type === 'class') {
    if (hasClasses && ref.approved) {
      switchToClassPosts();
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
    redraw();
  }
}

function markSingleNotificationRead(item, ctx) {
  item.is_read = true;
  markCachedNotificationsRead(ctx.me?.id, new Set([item.id]));
  updateNotifBadge(getUnreadCount() - 1);
  ctx.syncTabs?.();
  ctx.syncMarkBar?.();

  markNotificationsReadOnServer(ctx.sb, [item.id]).catch(() => {
    if (getMe()?.id !== ctx.me?.id) return;
    item.is_read = false;
    setCachedNotificationsReadState(ctx.me?.id, new Set([item.id]), false);
    updateNotifBadge(getUnreadCount() + 1);
    ctx.syncTabs?.();
    ctx.onReadStateChanged?.();
    showToast('Không thể cập nhật trạng thái đã đọc, thử lại sau.');
  });
}

function buildNotificationCard(item, ctx) {
  const ref = item.link_ref && typeof item.link_ref === 'object' ? item.link_ref : null;
  const openNotif = () => {
    if (!item.is_read) {
      markSingleNotificationRead(item, ctx);
    }
    handleNotificationNavigation(ref, ctx);
  };

  return h(
    'div',
    {
      className: 'kv-app-card',
      role: 'button',
      tabindex: '0',
      style: {
        cursor: 'pointer',
        ...(!item.is_read ? { borderColor: 'rgba(255,255,255,0.42)' } : {}),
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
      { className: 'kv-q-head is-single-action is-align-top' },
      h('strong', null, item.title || 'Thông báo'),
      h(
        'div',
        { className: 'kv-pill-row' },
        !item.is_read ? h('span', { className: 'kv-review-pill is-warn' }, 'Mới') : null,
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(item.created_at))
      )
    ),
    item.body ? h('p', { className: 'kv-app-desc', style: { marginTop: '4px' } }, item.body) : null
  );
}

function renderNotificationList(listHost, allRows, query, ctx) {
  clearEl(listHost);
  const q = query.trim().toLowerCase();
  const rows = q
    ? allRows.filter((n) => `${n.title || ''} ${n.body || ''}`.toLowerCase().includes(q))
    : allRows;

  if (!rows.length) {
    listHost.appendChild(
      renderStateBox('empty', q ? 'Không có thông báo nào khớp từ khóa.' : 'Bạn chưa có thông báo nào.')
    );
    return;
  }

  rows.forEach((n) => listHost.appendChild(buildNotificationCard(n, ctx)));
}

/**
 * Dựng giao diện tab Thông báo:
 * - Nếu đã có cache (kể cả stale): vẽ đồng bộ tức thì 0ms (không trả Promise, không hiện loader); nếu stale thì âm thầm revalidate nền.
 * - Nếu chưa có cache (cold): trả Promise tải dữ liệu và để full-page.js giữ 1 lớp loader 12 chấm duy nhất.
 */
export function renderNotificationsTab(ctx) {
  const { sb, me, host, ws, syncTabs, setTabCleanup } = ctx;
  let notifFilter = '';
  let allRows = [];
  let lastSig = '';
  let disposed = false;
  let markingAll = false;

  const markBarSlot = h('div', { style: { display: 'flex', justifyContent: 'flex-end' }, hidden: true });
  const listHost = h('div', { className: 'kv-app-stack' });

  const markAllRead = async () => {
    if (markingAll) return;
    const idsToMark = allRows.filter((r) => !r.is_read).map((r) => r.id);
    const prevUnread = getUnreadCount();
    if (!idsToMark.length && prevUnread <= 0) return;
    markingAll = true;
    const prevSnapshot = allRows.map((r) => ({ ...r }));

    allRows = allRows.map((r) => (r.is_read ? r : { ...r, is_read: true }));
    lastSig = buildNotifSignature(allRows);
    markCachedNotificationsRead(me.id, null);
    updateNotifBadge(0);
    syncTabs?.();
    syncMarkBar();
    redraw();

    try {
      await markAllNotificationsReadOnServer(sb, idsToMark);
    } catch {
      if (getMe()?.id !== me.id) return;
      allRows = prevSnapshot;
      lastSig = buildNotifSignature(allRows);
      setCachedNotifications(me.id, prevSnapshot);
      updateNotifBadge(Math.max(prevUnread, allRows.filter((r) => !r.is_read).length));
      syncTabs?.();
      if (!disposed && host.isConnected) {
        syncMarkBar();
        redraw();
      }
      showToast('Không thể đánh dấu đã đọc. Kiểm tra kết nối mạng rồi thử lại.');
      return;
    } finally {
      markingAll = false;
    }
    showToast('Đã đánh dấu tất cả là đã đọc.');
  };

  const syncMarkBar = () => {
    clearEl(markBarSlot);
    const hasUnread = getUnreadCount() > 0 || allRows.some((r) => !r.is_read);
    if (!hasUnread) {
      markBarSlot.hidden = true;
      return;
    }
    markBarSlot.hidden = false;
    markBarSlot.appendChild(
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: markAllRead,
        },
        'Đánh dấu đã đọc tất cả'
      )
    );
  };

  const onReadStateChanged = () => {
    lastSig = buildNotifSignature(allRows);
    if (!disposed && host.isConnected) {
      syncMarkBar();
      redraw();
    }
  };

  const redraw = () =>
    renderNotificationList(listHost, allRows, notifFilter, {
      ...ctx,
      redraw,
      syncMarkBar,
      onReadStateChanged,
    });

  const mountRows = (rows) => {
    allRows = (Array.isArray(rows) ? rows : []).map((r) => ({ ...r }));
    lastSig = buildNotifSignature(allRows);
    clearEl(host);
    host.append(markBarSlot, listHost);
    syncMarkBar();
    redraw();
  };

  const listener = (nextRows) => {
    if (disposed || !host.isConnected) return;
    const nextSig = buildNotifSignature(nextRows);
    if (nextSig === lastSig) return;
    mountRows(nextRows);
  };
  setActiveNotifListener(listener);
  setTabCleanup?.(() => {
    disposed = true;
    clearActiveNotifListener(listener);
  });

  ws.setTopBar({
    title: 'Thông báo',
    searchPlaceholder: 'Tìm thông báo theo tiêu đề hoặc nội dung...',
    debounceMs: 120,
    onSearch: (q) => {
      notifFilter = q || '';
      redraw();
    },
  });

  if (!sb || !me?.id) {
    clearEl(host);
    host.appendChild(renderStateBox('empty', 'Chưa có thông báo nào.'));
    return;
  }

  const cachedEntry = getCachedNotificationsEntry(me.id);
  if (cachedEntry && Array.isArray(cachedEntry.value)) {
    mountRows(cachedEntry.value);
    if (cachedEntry.isStale) {
      fetchNotificationsDeduped(sb, me.id)
        .then(async (freshRows) => {
          if (!Array.isArray(freshRows)) return;
          const totalUnread = await resolveAccurateUnreadCount(sb, me.id, freshRows, NOTIF_MAX_ITEMS);
          updateNotifBadge(totalUnread);
          syncTabs?.();
          if (disposed || !host.isConnected) return;
          const nextSig = buildNotifSignature(freshRows);
          if (nextSig !== lastSig) {
            mountRows(freshRows);
          } else {
            syncMarkBar();
          }
        })
        .catch(() => {});
    }
    return;
  }

  // Cold load: đi chung fetchDeduped với refreshUnreadNotifications để không bắn 2 request song song;
  // không vẽ thêm renderStateBox('loading') vì full-page.js đang giữ loader 12 chấm duy nhất.
  return (async () => {
    let rows = null;
    try {
      rows = await fetchNotificationsDeduped(sb, me.id);
    } catch (err) {
      if (disposed) return;
      clearEl(host);
      host.appendChild(
        renderStateBox(
          isMissingSchemaError(err) ? 'empty' : 'error',
          isMissingSchemaError(err)
            ? 'Hộp thư thông báo hiện chưa mở trên máy chủ.'
            : 'Không tải được thông báo.'
        )
      );
      return;
    }

    if (disposed) return;
    const safeRows = Array.isArray(rows) ? rows : [];
    const totalUnread = await resolveAccurateUnreadCount(sb, me.id, safeRows, NOTIF_MAX_ITEMS);
    if (disposed) return;
    updateNotifBadge(totalUnread);
    syncTabs?.();
    mountRows(safeRows);
  })();
}

/**
 * Mở trang Thông báo toàn màn hình trực tiếp (nhẹ, không kéo personal-hub/profile-page/editor-modal).
 * @param {{ isNavCurrent?: () => boolean }} [opts]
 */
export function openNotificationsPage({ isNavCurrent = null } = {}) {
  if (isNavCurrent && !isNavCurrent()) return;
  const sb = window.KV_SB;
  const me = getMe();
  if (!me) return;

  const hasClasses = dedupeMyStudentClasses(me).length > 0;
  const skipLoader = hasCachedNotifications(me);

  return openShellPage({
    id: 'notifications',
    dockKey: 'notifications',
    title: 'Thông báo',
    loadLabel: 'Đang tải thông báo...',
    skipLoader,
    isNavCurrent,
    render(pageCtx) {
      const cardHost = h('div', { className: 'kv-shell-card kv-app-stack' });
      pageCtx.host.append(cardHost);

      let tabCleanup = null;
      pageCtx.onCleanup(() => {
        try {
          tabCleanup?.();
        } catch {
          // Bỏ qua lỗi khi dọn tài nguyên tab
        }
      });

      return renderNotificationsTab({
        sb,
        me,
        host: cardHost,
        ws: pageCtx.ws,
        modal: pageCtx.modal,
        hasClasses,
        syncTabs: () => updateNotifBadge(getUnreadCount()),
        switchToClassPosts: () => window.KV_PERSONAL?.openClasses?.(),
        setTabCleanup: (fn) => {
          tabCleanup = fn;
        },
      });
    },
  });
}
