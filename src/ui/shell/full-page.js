// src/ui/shell/full-page.js — Facade mỏng re-export 100% API trang toàn màn (#kvShellPage) + openOrPushShellView.
export {
  isNarrowShellViewport,
  iconShellBackChevron,
  createShellBackButton,
  createShellTopBarAdapter,
} from './shell-topbar.js';
export {
  openShellPage,
  cancelPendingShellOpen,
  pushShellSubView,
  openOrPushShellView,
  popShellSubView,
  closeShellPage,
  getActiveShellPageId,
  getShellViewDepth,
  setShellLifecycleHooks,
} from './shell-view-stack.js';
export { createPageLoaderElement, revealTopToBottom } from './page-loader.js';
