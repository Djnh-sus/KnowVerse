// src/features/profile/profile-page.js — Điều phối trang Cá nhân toàn màn (Hồ sơ, Hoạt động học tập, Thưởng đóng góp và các thẻ Cài đặt mở sẵn).
import { getMe, onMeChange } from '../../app/session.js';
import { h, clearEl } from '../../ui/dom.js';
import { buildProfileHeaderCard } from './profile-header-card.js';
import {
  buildActivityEntryCard,
  openFavoritesSubView,
  openHistorySubView,
  openMyPostsSubView,
  openSchoolClassSubView,
} from './profile-activity-card.js';
import { buildContributorRewardCard } from './contributor-reward-card.js';
import {
  buildSecuritySettingsCard,
  buildDisplaySettingsCard,
  buildNotificationSettingsCard,
  buildFeedbackSettingsCard,
} from './profile-settings-cards.js';

export {
  buildProfileHeaderCard,
  openFavoritesSubView,
  openHistorySubView,
  openMyPostsSubView,
  openSchoolClassSubView,
};

/**
 * Dựng toàn bộ nội dung trang Cá nhân theo thứ tự: Hồ sơ -> Hoạt động (Yêu thích, Lịch sử, Bài đăng) -> Toàn bộ Cài đặt.
 * @param {object} pageCtx
 */
export function renderProfilePage(pageCtx) {
  const me = getMe();
  if (!me || !pageCtx?.host) return;

  const headerSlot = h('div', null, buildProfileHeaderCard(me));
  const activity = buildActivityEntryCard(pageCtx, me);
  const rewardWidget = buildContributorRewardCard(me);
  const securityCard = buildSecuritySettingsCard();
  const displayCard = buildDisplaySettingsCard();
  const notifCard = buildNotificationSettingsCard();
  const feedbackCard = buildFeedbackSettingsCard();

  clearEl(pageCtx.host);
  pageCtx.host.append(headerSlot, activity.card, rewardWidget.card, securityCard, displayCard, notifCard, feedbackCard);

  const offMe = onMeChange((nextMe) => {
    if (!nextMe || !headerSlot.isConnected) return;
    headerSlot.replaceChildren(buildProfileHeaderCard(nextMe));
    activity.updateSchoolSummary(nextMe);
    rewardWidget.refresh();
  });
  pageCtx.onCleanup(offMe);
}
