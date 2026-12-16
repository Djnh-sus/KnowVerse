// src/features/editor/my-post-reviews-tab.js — Tab "Đánh giá" và báo lỗi của bài đăng cá nhân.
import { translateError } from '../../app/errors.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';

function formatStarText(n) {
  const val = Math.max(1, Math.min(5, Math.round(Number(n) || 0)));
  return `${val}/5 sao`;
}

function buildRatingsSummary(summary, reportsCount) {
  const avgTxt = summary?.rating_avg != null ? `${summary.rating_avg}/5` : '-';
  return h(
    'div',
    { className: 'kv-stat-grid' },
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, avgTxt),
      h('span', { className: 'kv-stat-lbl' }, 'Sao trung bình')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(summary?.rating_count ?? 0)),
      h('span', { className: 'kv-stat-lbl' }, 'Lượt đánh giá')
    ),
    h(
      'div',
      { className: 'kv-stat-box' },
      h('span', { className: 'kv-stat-val' }, String(reportsCount)),
      h('span', { className: 'kv-stat-lbl' }, 'Báo lỗi')
    )
  );
}

function buildRatingsListCard(ratings) {
  const list = h('div', { className: 'kv-app-stack' });
  if (!ratings.length) {
    list.appendChild(renderStateBox('empty', 'Chưa có đánh giá nào.', { inline: true }));
  } else {
    ratings.forEach((rt) => {
      list.appendChild(
        h(
          'div',
          { className: 'kv-compact-row' },
          h(
            'div',
            { style: { minWidth: 0, flex: 1 } },
            h('div', { className: 'kv-compact-title' }, rt.user_name || 'Người dùng'),
            h('div', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(rt.updated_at))
          ),
          h('span', { className: 'kv-chip' }, formatStarText(rt.stars))
        )
      );
    });
  }

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Đánh giá sao'),
    list
  );
}

function buildReportsListCard(reports) {
  const list = h('div', { className: 'kv-app-stack' });
  if (!reports.length) {
    list.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa có báo lỗi.'));
  } else {
    reports.forEach((rp) => {
      const statusCls = rp.status === 'resolved' ? 'is-ok' : rp.status === 'open' ? 'is-warn' : '';
      const statusLabel =
        rp.status === 'resolved'
          ? 'Đã xử lý'
          : rp.status === 'open'
            ? 'Đang mở'
            : rp.status === 'dismissed'
              ? 'Bỏ qua'
              : rp.status;
      list.appendChild(
        h(
          'div',
          { className: 'kv-compact-row' },
          h(
            'div',
            { style: { minWidth: 0, flex: 1 } },
            h('div', { className: 'kv-compact-title' }, rp.reason || 'Báo lỗi nội dung'),
            h('div', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(rp.created_at))
          ),
          h('span', { className: `kv-review-pill ${statusCls}` }, statusLabel)
        )
      );
    });
  }

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Báo lỗi'),
    list
  );
}

/**
 * Dựng tab "Đánh giá" trong màn quản lý bài đăng cá nhân.
 * @param {{ loadInsights: () => Promise<object>, bodyHost: HTMLElement, ws: object }} ctx
 */
export async function renderMyPostReviewsTab({ loadInsights, bodyHost, setSubCleanup }) {
  let cancelled = false;
  setSubCleanup?.(() => {
    cancelled = true;
  });

  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải đánh giá...'));

  try {
    const data = await loadInsights();
    if (cancelled) return;
    const summary = data?.summary || {};
    const ratings = Array.isArray(data?.ratings) ? data.ratings : [];
    const reports = Array.isArray(data?.reports) ? data.reports : [];

    await swapLoadingToContent(bodyHost, () => {
      if (cancelled) return;
      bodyHost.append(
        buildRatingsSummary(summary, reports.length),
        buildRatingsListCard(ratings),
        buildReportsListCard(reports)
      );
    });
  } catch (err) {
    if (cancelled) return;
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được đánh giá bài viết.')));
  }
}
