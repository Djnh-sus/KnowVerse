// src/features/profile/personal-hub.js — Điều phối hộp thoại "Cá nhân" (Yêu thích, Lịch sử, Thông báo, Bài của lớp).
import { getMe, onMeChange } from '../../app/session.js';
import { createManageWorkspace } from '../../ui/manage-shell.js';
import { h, svgEl } from '../../ui/dom.js';
import { openOverlay } from '../../ui/modal.js';
import { renderFavoritesTab } from './personal-favorites.js';
import { renderHistoryTab } from './personal-history.js';
import {
  getUnreadCount,
  updateNotifBadge,
  refreshUnreadNotifications,
  setupRealtimeNotifications,
  teardownRealtimeNotifications,
  renderNotificationsTab,
} from './personal-notifications.js';
import { dedupeMyStudentClasses, renderClassPostsTab } from './personal-class-posts.js';

function iconBookmark() {
  return svgEl('0 0 24 24', [
    { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' },
  ]);
}

function buildPersonalTabs(hasClasses) {
  const unread = getUnreadCount();
  const tabs = [
    { key: 'favorites', label: 'Mục yêu thích' },
    { key: 'history', label: 'Lịch sử' },
    {
      key: 'notifications',
      label: 'Thông báo',
      badge: unread > 0 ? (unread > 99 ? '99+' : String(unread)) : null,
    },
  ];
  if (hasClasses) {
    tabs.push({ key: 'class_posts', label: 'Bài của lớp' });
  }
  return tabs;
}

export function openPersonalHub(initialTab = 'favorites') {
  const sb = window.KV_SB;
  const me = getMe();
  if (!me) return;

  const myClasses = dedupeMyStudentClasses(me);
  const hasClasses = myClasses.length > 0;
  const validKeys = new Set(buildPersonalTabs(hasClasses).map((t) => t.key));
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
        if (!tabCleanup) return;
        try {
          tabCleanup();
        } catch {
          // Bỏ qua
        }
        tabCleanup = null;
      };
      const setTabCleanup = (fn) => {
        tabCleanup = fn;
      };

      const ws = createManageWorkspace(body, {
        title: 'Cá nhân',
        tabs: buildPersonalTabs(hasClasses),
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

      const syncTabs = () => ws.setTabs(buildPersonalTabs(hasClasses), activeTab);
      const switchToClassPosts = () => {
        activeTab = 'class_posts';
        ws.setActiveTab('class_posts');
        renderCurrentTab();
      };

      function renderCurrentTab() {
        runTabCleanup();
        const shared = { sb, me, host, ws, modal, setTabCleanup };
        if (activeTab === 'favorites') return renderFavoritesTab(shared);
        if (activeTab === 'history') return renderHistoryTab(shared);
        if (activeTab === 'notifications') {
          return renderNotificationsTab({ ...shared, hasClasses, syncTabs, switchToClassPosts });
        }
        if (activeTab === 'class_posts') {
          return renderClassPostsTab({ ...shared, myClasses });
        }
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
  updateNotifBadge(getUnreadCount());
}

export function initPersonalHubFeature() {
  ensurePersonalMenuItem(getMe());

  onMeChange((me) => {
    ensurePersonalMenuItem(me);
    if (me?.id) {
      refreshUnreadNotifications(me, { announceReview: true });
      setupRealtimeNotifications(me);
    } else {
      teardownRealtimeNotifications();
      updateNotifBadge(0);
    }
  });

  window.KV_PERSONAL = {
    openModal: openPersonalHub,
    refreshUnread: () => refreshUnreadNotifications(getMe()),
  };
}
