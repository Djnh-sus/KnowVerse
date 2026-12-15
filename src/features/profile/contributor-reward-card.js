// src/features/profile/contributor-reward-card.js — Thẻ 2 dòng gọn trên Trang Cá nhân hiển thị tiến độ thưởng +2 lượt AI mỗi 3 bài duyệt.
import { h } from '../../ui/dom.js';
import { openContributorRewardsDetailView } from './contributor-reward-detail.js';

function paintRewardCardBody(card, data) {
  const progress = Number(data?.cycle_progress || 0);
  const target = Number(data?.cycle_target || 3);
  const bonusPerCycle = Number(data?.bonus_per_cycle || 2);
  const dailyCap = Number(data?.daily_bonus_cap || 6);
  const bonusToday = Number(data?.bonus_today || 0);
  const remaining = Math.max(1, target - progress);
  const pct = Math.min(100, Math.round((progress / Math.max(1, target)) * 100));

  const statusPill =
    bonusToday > 0
      ? h('span', { className: 'kv-review-pill is-ok' }, `+${bonusToday} lượt AI hôm nay`)
      : h('span', { className: 'kv-chip' }, `${progress}/${target} bài`);

  const detailBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn is-secondary',
      onClick: () => openContributorRewardsDetailView(data),
    },
    'Chi tiết'
  );

  const row1 = h(
    'div',
    { className: 'kv-q-head is-single-action', style: { alignItems: 'center' } },
    h(
      'div',
      { className: 'kv-pill-row', style: { alignItems: 'center', gap: '8px' } },
      h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Thưởng đóng góp'),
      statusPill
    ),
    detailBtn
  );

  const progressText =
    bonusToday >= dailyCap
      ? `Đã đạt mức tối đa +${dailyCap} lượt AI hôm nay.`
      : `Còn ${remaining} bài được duyệt để nhận +${bonusPerCycle} lượt AI.`;

  const row2 = h(
    'div',
    { className: 'kv-app-stack', style: { gap: '8px' } },
    h('p', { className: 'kv-app-meta', style: { margin: 0 } }, progressText),
    h(
      'div',
      { className: 'kv-progress-track' },
      h('div', { className: 'kv-progress-fill', style: { width: `${pct}%` } })
    )
  );

  card.replaceChildren(row1, row2);
}

/**
 * Dựng thẻ Thưởng đóng góp gọn 2 dòng trên Trang Cá nhân (tự nạp nền qua RPC my_contributor_rewards).
 * @returns {{ card: HTMLElement, refresh: () => void }}
 */
export function buildContributorRewardCard() {
  const card = h(
    'section',
    { className: 'kv-shell-card kv-app-stack', style: { gap: '10px' } },
    h(
      'div',
      { className: 'kv-q-head is-single-action', style: { alignItems: 'center' } },
      h('h3', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Thưởng đóng góp'),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-row-btn is-secondary',
          onClick: () => openContributorRewardsDetailView(null),
        },
        'Chi tiết'
      )
    ),
    h(
      'div',
      { className: 'kv-app-stack', style: { gap: '8px' } },
      h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Mỗi 3 bài được duyệt cộng +2 lượt AI (tối đa +6 lượt/ngày).'),
      h(
        'div',
        { className: 'kv-progress-track', 'aria-hidden': 'true' },
        h('div', { className: 'kv-progress-fill', style: { width: '0%' } })
      )
    )
  );

  const refresh = () => {
    const sb = window.KV_SB;
    if (!sb) return;
    sb.rpc('my_contributor_rewards')
      .then(({ data, error }) => {
        if (error || !data || !card.isConnected) return;
        paintRewardCardBody(card, data);
      })
      .catch(() => {});
  };

  refresh();
  return { card, refresh };
}
