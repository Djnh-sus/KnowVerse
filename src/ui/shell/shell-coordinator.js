// src/ui/shell/shell-coordinator.js — Điều phối thanh công cụ bóng nổi (#kvBottomDock) với khung trang toàn màn (#kvShellPage).
import { getMe, onMeChange } from '../../app/session.js';
import { dedupeMyStudentClasses } from '../../features/profile/personal-class-posts.js';
import {
  initBottomDock,
  updateBottomDockState,
  setBottomDockActive,
  setBottomDockSuppressed,
  setBottomDockNotificationBadge,
  setBottomDockManageBadge,
  refreshDockVisibility,
} from './bottom-dock.js';
import {
  openShellPage,
  closeShellPage,
  pushShellSubView,
  popShellSubView,
  getActiveShellPageId,
  getShellViewDepth,
  setShellLifecycleHooks,
} from './full-page.js';

/**
 * Đếm số phân khu Quản lý mà người dùng hiện có quyền truy cập.
 * @param {object|null} me
 * @returns {number}
 */
function countManageSectionsForUser(me) {
  if (!me) return 0;
  if (typeof window.KV_MANAGE?.getSectionCount === 'function') {
    return window.KV_MANAGE.getSectionCount(me);
  }
  return me.hasManageMenu ? 1 : 0;
}

/**
 * Đồng bộ trạng thái nút trên thanh công cụ theo thông tin người dùng hiện tại.
 * @param {object|null} me
 */
export function syncShellDockForUser(me = getMe()) {
  if (!me) {
    closeShellPage({ immediate: true, silent: true });
    updateBottomDockState({ showClasses: false, showManage: false, loggedIn: false });
    return;
  }

  const showClasses = dedupeMyStudentClasses(me).length > 0;
  const showManage = countManageSectionsForUser(me) > 0;
  updateBottomDockState({ showClasses, showManage, loggedIn: true });
}

/**
 * Xử lý điều hướng khi người dùng bấm vào một mục trên thanh công cụ bóng nổi.
 * Tránh tải lại thừa khi bấm đúng mục đang mở sẵn ở tầng gốc.
 * @param {string} key
 */
function handleDockNavigate(key) {
  const currentId = getActiveShellPageId();

  if (key === 'home') {
    setBottomDockActive('home');
    if (currentId) closeShellPage();
    return;
  }

  if (currentId === key) {
    if (getShellViewDepth() > 1) {
      popShellSubView();
    }
    return;
  }

  setBottomDockActive(key);

  if (key === 'classes') {
    window.KV_PERSONAL?.openClasses?.();
    return;
  }
  if (key === 'manage') {
    window.KV_MANAGE?.open?.();
    return;
  }
  if (key === 'notifications') {
    window.KV_PERSONAL?.openNotifications?.();
    return;
  }
  if (key === 'profile') {
    window.KV_PERSONAL?.openProfile?.();
  }
}

/**
 * Khởi tạo thanh công cụ nổi, gắn vòng đời trang toàn màn và công khai API window.KV_SHELL.
 */
export function initShellCoordinator() {
  initBottomDock({ onNavigate: handleDockNavigate });

  setShellLifecycleHooks({
    onDepthChange({ depth, dockKey }) {
      setBottomDockSuppressed('subview', depth > 1);
      if (depth >= 1 && dockKey) {
        setBottomDockActive(dockKey);
      }
    },
    onClose() {
      setBottomDockSuppressed('subview', false);
      setBottomDockActive('home');
    },
  });

  syncShellDockForUser(getMe());
  onMeChange((me) => syncShellDockForUser(me));

  window.KV_SHELL = {
    openPage: openShellPage,
    closePage: closeShellPage,
    pushSubView: pushShellSubView,
    popSubView: popShellSubView,
    getActivePageId: getActiveShellPageId,
    setDockActive: setBottomDockActive,
    setDockSuppressed: setBottomDockSuppressed,
    setNotifBadge: setBottomDockNotificationBadge,
    setManageBadge: setBottomDockManageBadge,
    syncDock: syncShellDockForUser,
    refreshDockVisibility,
    openProfile: () => handleDockNavigate('profile'),
    openNotifications: () => handleDockNavigate('notifications'),
    openClasses: () => handleDockNavigate('classes'),
    openManage: (sec) => {
      setBottomDockActive('manage');
      window.KV_MANAGE?.open?.(sec || null);
    },
  };
}
