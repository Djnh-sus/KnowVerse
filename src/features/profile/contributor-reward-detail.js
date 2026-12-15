// src/features/profile/contributor-reward-detail.js — Trang con toàn màn xem quy tắc và lịch sử thưởng lượt AI khi đóng góp bài.
import { translateError } from '../../app/errors.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { getActiveShellPageId, openShellPage, pushShellSubView } from '../../ui/shell/full-page.js';

function buildRewardOverviewCard(data) {
  const approved = Number(data?.approved_count || 0);
  const progress = Number(data?.cycle_progress || 0);
  const target = Number(data?.cycle_target || 3);
  const bonusPerCycle = Number(data?.bonus_per_cycle || 2);
  const dailyCap = Number(data?.daily_bonus_cap || 6);
  const bonusToday = Number(data?.bonus_today || 0);
  const effectiveLim = Number(data?.effective_ai_limit || 0);
  const usedToday = Number(data?.ai_used_today || 0);
  const pct = Math.min(100, Math.round((progress / Math.max(1, target)) * 100));

  const quotaTxt = data?.is_admin ? 'Không giới hạn' : `${usedToday}/${effectiveLim} lượt`;

  return h(
    'div',
    { className: 'kv-shell-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Quy tắc cộng lượt AI'),
    h(
      'p',
      { className: 'kv-app-meta', style: { margin: 0, lineHeight: '1.5' } },
      `Mỗi ${target} bài không riêng tư được duyệt cộng +${bonusPerCycle} lượt AI trong ngày, tối đa +${dailyCap} lượt mỗi ngày.`
    ),
    h(
      'div',
      { className: 'kv-stat-grid', style: { marginTop: '4px' } },
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, String(approved)),
        h('span', { className: 'kv-stat-lbl' }, 'Bài đã duyệt')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, `${progress}/${target}`),
        h('span', { className: 'kv-stat-lbl' }, 'Chu kỳ hiện tại')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, `+${bonusToday}/${dailyCap}`),
        h('span', { className: 'kv-stat-lbl' }, 'Lượt AI thưởng hôm nay')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, quotaTxt),
        h('span', { className: 'kv-stat-lbl' }, 'Đã dùng AI hôm nay')
      )
    ),
    h(
      'div',
      { className: 'kv-progress-track', style: { marginTop: '4px' } },
      h('div', { className: 'kv-progress-fill', style: { width: `${pct}%` } })
    )
  );
}

function buildRewardHistoryCard(history) {
  const list = h('div', { className: 'kv-app-stack' });
  if (!history.length) {
    list.appendChild(
      renderStateBox(
        'empty',
        'Chưa có lượt thưởng. Đủ 3 bài được duyệt sẽ cộng +2 lượt AI.',
        { inline: true }
      )
    );
  } else {
    history.forEach((ev) => {
      list.appendChild(
        h(
          'div',
          { className: 'kv-compact-row' },
          h(
            'div',
            { style: { minWidth: 0, flex: 1 } },
            h('div', { className: 'kv-compact-title' }, `Đạt mốc ${Number(ev.approved_total_at || 0)} bài được duyệt`),
            h('div', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(ev.created_at))
          ),
          h('span', { className: 'kv-review-pill is-ok' }, `+${Number(ev.bonus_ai || 2)} lượt AI`)
        )
      );
    });
  }

  return h(
    'div',
    { className: 'kv-shell-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Lịch sử nhận thưởng'),
    list
  );
}

async function renderRewardsDetailContent(host, sb, initialData) {
  clearEl(host);
  if (initialData) {
    host.append(
      buildRewardOverviewCard(initialData),
      buildRewardHistoryCard(Array.isArray(initialData.history) ? initialData.history : [])
    );
    return;
  }

  host.appendChild(renderStateBox('loading', 'Đang tải thông tin thưởng đóng góp...'));
  try {
    const { data, error } = await sb.rpc('my_contributor_rewards');
    if (error) throw error;
    await swapLoadingToContent(host, () => {
      host.append(
        buildRewardOverviewCard(data || {}),
        buildRewardHistoryCard(Array.isArray(data?.history) ? data.history : [])
      );
    });
  } catch (err) {
    clearEl(host);
    host.appendChild(renderStateBox('error', translateError(err, 'Không tải được dữ liệu thưởng đóng góp.')));
  }
}

/**
 * Mở trang con toàn màn xem chi tiết thưởng đóng góp bài viết.
 * @param {object|null} [initialData]
 */
export function openContributorRewardsDetailView(initialData = null) {
  const sb = window.KV_SB;
  if (!sb) return;

  const renderFn = (ctx) => renderRewardsDetailContent(ctx.host, sb, initialData);

  if (getActiveShellPageId()) {
    pushShellSubView({
      title: 'Thưởng đóng góp',
      backLabel: 'Quay về',
      loadLabel: 'Đang tải thưởng đóng góp...',
      render: renderFn,
    });
    return;
  }

  openShellPage({
    id: 'contributor-rewards',
    dockKey: 'profile',
    title: 'Thưởng đóng góp',
    showTitle: true,
    loadLabel: 'Đang tải thưởng đóng góp...',
    render: renderFn,
  });
}
