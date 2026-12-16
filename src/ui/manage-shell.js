// src/ui/manage-shell.js — Facade mỏng re-export 100% API Quản lý (ManageWorkspace & ManageHub).
export { createManageWorkspace } from './workspace/manage-workspace.js';
export {
  registerManageTab,
  setReviewBadgeCount,
  getManageSectionCount,
  openManageHub,
  initManageShell,
} from './workspace/manage-hub.js';
