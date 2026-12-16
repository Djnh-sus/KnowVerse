// src/ui/shell/shell-coordinator.js — Điều phối thanh công cụ bóng nổi (#kvBottomDock) với khung trang toàn màn (#kvShellPage).
import { getMe, onMeChange, dedupeMyStudentClasses } from '../../app/session.js';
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

let navSeq = 0;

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
    navSeq += 1;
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
  const mySeq = ++navSeq;
  const isNavCurrent = () => mySeq === navSeq;

  if (key === 'home') {
    setBottomDockActive('home');
    if (currentId) closeShellPage();
    else window.LiteMotionFX?.startPageLenis?.();
    return;
  }

  if (currentId === key) {
    if (getShellViewDepth() > 1) {
      popShellSubView();
    }
    return;
  }

  setBottomDockActive(key);

  const openDockTarget = (opener) => {
    const isLiteFromHome = !currentId && document.body.classList.contains('lite');
    if (isLiteFromHome) {
      window.LiteMotionFX?.stopPageLenis?.();
    }
    const result = typeof opener === 'function' ? opener(isNavCurrent) : null;
    if (!isLiteFromHome) return;
    const resumeIfNotOpened = () => {
      if (!isNavCurrent()) return;
      if (!getActiveShellPageId()) {
        window.LiteMotionFX?.startPageLenis?.();
      }
    };
    if (result && typeof result.then === 'function') {
      result.then(resumeIfNotOpened, (err) => {
        resumeIfNotOpened();
        console.error('[KV_SHELL] open dock page error:', err);
      });
    } else {
      resumeIfNotOpened();
    }
  };

  if (key === 'classes') {
    openDockTarget((guard) => window.KV_PERSONAL?.openClasses?.({ isNavCurrent: guard }));
    return;
  }
  if (key === 'manage') {
    openDockTarget(() => window.KV_MANAGE?.open?.());
    return;
  }
  if (key === 'notifications') {
    openDockTarget((guard) => window.KV_PERSONAL?.openNotifications?.({ isNavCurrent: guard }));
    return;
  }
  if (key === 'profile') {
    openDockTarget((guard) => window.KV_PERSONAL?.openProfile?.({ isNavCurrent: guard }));
  }
}

/**
 * Khởi tạo thanh công cụ nổi, gắn vòng đời trang toàn màn và công khai API window.KV_SHELL.
 */
export function initShellCoordinator() {
  initBottomDock({ onNavigate: handleDockNavigate });

  setShellLifecycleHooks({
    onDepthChange({ depth, dockKey, hideDock }) {
      setBottomDockSuppressed('subview', depth > 1);
      setBottomDockSuppressed('non-dock-page', Boolean(hideDock));
      if (depth >= 1 && dockKey && !hideDock) {
        setBottomDockActive(dockKey);
      }
    },
    onClose() {
      setBottomDockSuppressed('subview', false);
      setBottomDockSuppressed('non-dock-page', false);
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
      const mySeq = ++navSeq;
      setBottomDockActive('manage');
      const leavingHome = !getActiveShellPageId() && document.body.classList.contains('lite');
      if (leavingHome) window.LiteMotionFX?.stopPageLenis?.();
      window.KV_MANAGE?.open?.(sec || null);
      if (leavingHome && mySeq === navSeq && !getActiveShellPageId()) {
        window.LiteMotionFX?.startPageLenis?.();
      }
    },
  };
}
