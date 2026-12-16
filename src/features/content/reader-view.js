// src/features/content/reader-view.js — Cổng xuất (facade) cho màn đọc bài, chấm sao, chia sẻ, báo lỗi, hồ sơ công khai và mở bài theo ID/mã.
export { buildSubjectAccentVars } from './reader/accent-vars.js';
export { createContributionRatingWidget } from './reader/contribution-rating.js';
export { createShareActionButton } from './reader/share-action.js';
export { openPublicProfileCard } from './reader/public-profile-card.js';
export { openReportContributionDialog } from './reader/report-dialog.js';
export { openContributionReader } from './reader/contribution-reader.js';
export { openClassPostReader, openClassPostDirect } from './reader/class-post-reader.js';
export {
  openClassPostById,
  openContributionById,
  openContributionByCode,
  openContributionByCodeDialog,
} from './reader/content-resolvers.js';
