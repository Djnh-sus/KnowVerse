// src/features/profile/personal-notifications.js — Quản lý thông báo realtime, tự đồng bộ phạm vi Trường/Lớp tức thì & tab "Thông báo".
import { isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { reloadScopes, setScope } from '../../app/scope.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { showToast, showActionToast } from '../../ui/toast.js';

let unreadCount = 0;
let realtimeChannel = null;
let realtimeUserId = null;
let membershipRefreshTimer = 0;
let pendingMembershipHint = null;
let lastAnnouncementKey = '';
let lastAnnouncementAt = 0;

export function getUnreadCount() {
  return unreadCount;
}

export function updateNotifBadge(count) {
  unreadCount = Math.max(0, Number(count) || 0);
  window.KV_SHELL?.setNotifBadge?.(unreadCount);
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

function announceReviewToasts(uid, rows) {
  const shown = readShownNotifIds(uid);
  const freshReviews = rows.filter((n) => n && n.kind === 'review_result' && n.id && !shown.has(n.id));
  if (!freshReviews.length) return;

  freshReviews.forEach((n) => shown.add(n.id));
  saveShownNotifIds(uid, shown);

  const approvedList = freshReviews.filter(
    (n) => n.link_ref?.approved === true || String(n.title || '').includes('đã được duyệt')
  );
  if (approvedList.length === 1) {
    const postTitle = String(approvedList[0].body || '').trim();
    showToast(
      postTitle
        ? `Bài "${postTitle}" đã được duyệt. Xem chi tiết tại mục Thông báo.`
        : 'Bài viết đã được duyệt. Xem chi tiết tại mục Thông báo.',
      5200
    );
  } else if (approvedList.length > 1) {
    showToast(`Bạn có ${approvedList.length} bài viết đã được duyệt. Xem tại mục Thông báo.`, 5200);
  } else {
    const latest = freshReviews[0];
    showToast(
      latest.body ? `${latest.title}: ${latest.body}` : latest.title || 'Có kết quả duyệt bài mới.',
      4800
    );
  }
}

export async function refreshUnreadNotifications(me, { announceReview = false } = {}) {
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
      announceReviewToasts(me.id, data);
    }
  } else {
    updateNotifBadge(0);
  }
}

export function teardownRealtimeNotifications() {
  clearTimeout(membershipRefreshTimer);
  membershipRefreshTimer = 0;
  pendingMembershipHint = null;
  if (realtimeChannel && window.KV_SB) {
    try {
      window.KV_SB.removeChannel(realtimeChannel);
    } catch {
      // Bỏ qua
    }
  }
  realtimeChannel = null;
  realtimeUserId = null;
}

function shouldDedupeAnnouncement(key) {
  const now = Date.now();
  if (key && key === lastAnnouncementKey && now - lastAnnouncementAt < 4000) {
    return true;
  }
  lastAnnouncementKey = key || '';
  lastAnnouncementAt = now;
  return false;
}

async function applyLiveMembershipRefresh(hint) {
  try {
    await refreshSession();
    await reloadScopes();
    invalidateDataCache();
    loadForCurrentState({ force: true });
    window.KnowVersePortal?.refreshAccountOverlay?.();
  } catch (err) {
    console.warn('[KV_NOTIF] Không tự làm mới được phạm vi Trường/Lớp:', err?.message || err);
  }

  if (!hint?.targetScope?.type) return;
  const dedupeKey = `${hint.targetScope.type}:${hint.targetScope.id || ''}`;
  if (shouldDedupeAnnouncement(dedupeKey)) return;

  const text =
    hint.message ||
    (hint.targetScope.type === 'class'
      ? 'Bạn vừa được duyệt vào lớp mới. Phạm vi lớp đã sẵn sàng.'
      : 'Bạn vừa được duyệt vào trường mới. Phạm vi trường đã sẵn sàng.');

  showActionToast(text, {
    actionLabel: 'Chuyển ngay',
    duration: 8000,
    onAction: () => {
      setScope(hint.targetScope);
      if (window.KV_SHELL?.getActivePageId?.()) {
        window.KV_SHELL.closePage?.();
      }
    },
  });
}

function scheduleLiveMembershipRefresh(hint = null) {
  if (hint?.targetScope) {
    pendingMembershipHint = {
      ...(pendingMembershipHint || {}),
      ...hint,
      message: hint.message || pendingMembershipHint?.message || '',
    };
  }
  clearTimeout(membershipRefreshTimer);
  membershipRefreshTimer = window.setTimeout(() => {
    const snap = pendingMembershipHint;
    pendingMembershipHint = null;
    applyLiveMembershipRefresh(snap);
  }, 240);
}

export function setupRealtimeNotifications(me) {
  const sb = window.KV_SB;
  if (!sb || !me?.id) {
    teardownRealtimeNotifications();
    return;
  }
  if (realtimeChannel && realtimeUserId === me.id) return;
  teardownRealtimeNotifications();
  realtimeUserId = me.id;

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
        if (!row) return;
        if (!row.is_read) {
          updateNotifBadge(unreadCount + 1);
        }

        const ref = row.link_ref && typeof row.link_ref === 'object' ? row.link_ref : null;
        if (row.kind === 'join_result' && ref?.approved === true && (ref.type === 'school' || ref.type === 'class')) {
          const targetId = ref.type === 'class' ? ref.class_id || null : ref.school_id || null;
          scheduleLiveMembershipRefresh({
            targetScope: { type: ref.type, id: targetId },
            message: row.title || (ref.type === 'class' ? 'Bạn đã được duyệt vào lớp mới.' : 'Bạn đã được duyệt vào trường mới.'),
          });
          return;
        }

        if (row.kind === 'class_post') {
          invalidateDataCache();
        }

        if (!row.is_read) {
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
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'class_members',
        filter: `student_id=eq.${me.id}`,
      },
      (payload) => {
        const classId = payload?.new?.class_id || null;
        scheduleLiveMembershipRefresh(
          classId
            ? {
                targetScope: { type: 'class', id: classId },
                message: 'Bạn vừa được thêm vào một lớp học mới.',
              }
            : null
        );
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'DELETE',
        schema: 'public',
        table: 'class_members',
        filter: `student_id=eq.${me.id}`,
      },
      () => {
        scheduleLiveMembershipRefresh(null);
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'school_join_requests',
        filter: `user_id=eq.${me.id}`,
      },
      (payload) => {
        const row = payload?.new;
        if (row?.status === 'approved' && row.school_id) {
          scheduleLiveMembershipRefresh({
            targetScope: { type: 'school', id: row.school_id },
            message: 'Yêu cầu vào trường của bạn đã được duyệt.',
          });
        }
      }
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'class_join_requests',
        filter: `user_id=eq.${me.id}`,
      },
      (payload) => {
        const row = payload?.new;
        if (row?.status === 'approved' && row.class_id) {
          scheduleLiveMembershipRefresh({
            targetScope: { type: 'class', id: row.class_id },
            message: 'Yêu cầu vào lớp của bạn đã được duyệt.',
          });
        }
      }
    )
    .subscribe();
}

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

function buildNotificationCard(item, ctx) {
  const ref = item.link_ref && typeof item.link_ref === 'object' ? item.link_ref : null;
  const openNotif = () => {
    if (!item.is_read) {
      item.is_read = true;
      updateNotifBadge(unreadCount - 1);
      ctx.syncTabs();
      Promise.resolve(ctx.sb.rpc('mark_notifications_read', { p_ids: [item.id] })).catch(() => {});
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

export async function renderNotificationsTab(ctx) {
  const { sb, me, host, ws, syncTabs } = ctx;
  let notifFilter = '';
  let allRows = [];
  const listHost = h('div', { className: 'kv-app-stack' });
  const redraw = () =>
    renderNotificationList(listHost, allRows, notifFilter, { ...ctx, redraw });

  ws.setTopBar({
    title: 'Thông báo',
    searchPlaceholder: 'Tìm thông báo theo tiêu đề hoặc nội dung...',
    debounceMs: 120,
    onSearch: (q) => {
      notifFilter = q || '';
      redraw();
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
  syncTabs();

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
              renderNotificationsTab(ctx);
            },
          },
          'Đánh dấu đã đọc tất cả'
        )
      )
    : null;

  await swapLoadingToContent(host, () => {
    if (markBar) host.appendChild(markBar);
    host.appendChild(listHost);
    redraw();
  });
}
