// src/features/profile/profile-page.js — Trang Cá nhân toàn màn (Header Avatar lớn + nút cây bút + Đăng xuất, lối tắt Yêu thích/Lịch sử/Bài đăng lên đầu và toàn bộ Cài đặt mở sẵn dạng thẻ kính mờ).
import { getMe, onMeChange } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { translateError } from '../../app/errors.js';
import { h, clearEl, svgEl, iconSchool } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';
import {
  getCachedAvatarUrlSync,
  resolveAvatarUrl,
  uploadProfileAvatarFile,
} from './profile-edit.js';
import { renderFavoritesTab, hasCachedFavorites } from './personal-favorites.js';
import { renderHistoryTab, hasCachedHistory } from './personal-history.js';
import { formatSchoolClassSummary, renderSchoolClassManager } from '../school/school-class-sections.js';

const REWARDS_CACHE_TTL_MS = 5 * 60 * 1000;
const rewardsCache = createScopedCache('contributor-rewards', {
  maxEntries: 1,
  ttlMs: REWARDS_CACHE_TTL_MS,
});

function openRewardsDetailLazy(data) {
  import('./contributor-reward-detail.js')
    .then((m) => m.openContributorRewardsDetailView(data))
    .catch((err) => console.error('[KV_PROFILE] Không mở được chi tiết thưởng đóng góp:', err));
}

function paintCachedRewardCardBody(card, data) {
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
      onClick: () => openRewardsDetailLazy(data),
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
 * Dựng thẻ Thưởng đóng góp với cache SWR 5 phút (1 entry/user) cho RPC my_contributor_rewards.
 * @param {object} me
 * @returns {{ card: HTMLElement, refresh: (force?: boolean) => void }}
 */
function buildCachedContributorRewardCard(me) {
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
          onClick: () => openRewardsDetailLazy(null),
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

  const fetchRewards = async () => {
    const sb = window.KV_SB;
    if (!sb) return null;
    const { data, error } = await sb.rpc('my_contributor_rewards');
    if (error || !data) return null;
    return data;
  };

  const refresh = (force = false) => {
    const uid = getMe()?.id || me?.id;
    if (!uid || !window.KV_SB) return;

    if (!force) {
      const cached = rewardsCache.get(uid);
      if (cached && cached.value) {
        paintCachedRewardCardBody(card, cached.value);
        if (!cached.isStale) return;
      }
    }

    rewardsCache
      .fetchDeduped(uid, fetchRewards, { shouldCache: (val) => Boolean(val) })
      .then((fresh) => {
        if (!fresh || !card.isConnected) return;
        paintCachedRewardCardBody(card, fresh);
      })
      .catch(() => {});
  };

  refresh(false);
  return { card, refresh };
}

const MOTION_CHOICES = [
  { key: 'full', label: 'Đầy đủ' },
  { key: 'fast', label: 'Nhanh' },
];

/**
 * Icon cây bút nhỏ đặt góc dưới avatar lớn để đổi ảnh đại diện trực tiếp.
 * @returns {SVGSVGElement}
 */
function iconPencil() {
  return svgEl('0 0 24 24', [
    { d: 'M12 20h9' },
    { d: 'M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4L16.5 3.5z' },
  ]);
}

/**
 * Icon đăng xuất gọn đặt góc trên bên phải thẻ hồ sơ.
 * @returns {SVGSVGElement}
 */
function iconLogout() {
  return svgEl('0 0 24 24', [
    { d: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4' },
    { d: 'M16 17l5-5-5-5' },
    { d: 'M21 12H9' },
  ]);
}

/**
 * Icon mũi tên phải nhỏ cho các mục mở trang con.
 * @returns {SVGSVGElement}
 */
function iconChevronRight() {
  return svgEl('0 0 24 24', [{ d: 'M9 18l6-6-6-6' }]);
}

/**
 * Icon mục Yêu thích.
 * @returns {SVGSVGElement}
 */
function iconBookmark() {
  return svgEl('0 0 24 24', [{ d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' }]);
}

/**
 * Icon mục Lịch sử học tập.
 * @returns {SVGSVGElement}
 */
function iconHistory() {
  return svgEl('0 0 24 24', [
    { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' },
    { d: 'M3 3v5h5' },
    { d: 'M12 7v5l3.5 2' },
  ]);
}

/**
 * Icon mục Bài đăng của bản thân.
 * @returns {SVGSVGElement}
 */
function iconMyPosts() {
  return svgEl('0 0 24 24', [
    { d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z' },
    { d: 'M14 2v6h6' },
    { d: 'M8 13h8' },
    { d: 'M8 17h5' },
  ]);
}

/**
 * Icon nhóm Bảo mật.
 * @returns {SVGSVGElement}
 */
function iconShield() {
  return svgEl('0 0 24 24', [{ d: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z' }]);
}

/**
 * Icon nhóm Giao diện & Hiển thị.
 * @returns {SVGSVGElement}
 */
function iconDisplay() {
  return svgEl('0 0 24 24', [
    { tag: 'rect', x: 2.5, y: 3.5, width: 19, height: 13, rx: 2.2 },
    { tag: 'line', x1: 8, y1: 20.5, x2: 16, y2: 20.5 },
    { tag: 'line', x1: 12, y1: 16.5, x2: 12, y2: 20.5 },
  ]);
}

/**
 * Icon nhóm Thông báo học tập.
 * @returns {SVGSVGElement}
 */
function iconBell() {
  return svgEl('0 0 24 24', [
    { d: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9' },
    { d: 'M13.73 21a2 2 0 0 1-3.46 0' },
  ]);
}

/**
 * Icon nhóm Góp ý & Báo lỗi.
 * @returns {SVGSVGElement}
 */
function iconFeedback() {
  return svgEl('0 0 24 24', [{ d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }]);
}

/**
 * Vẽ ảnh đại diện hoặc chữ cái đầu vào khung avatar lớn trên trang Cá nhân.
 * @param {HTMLElement} avatarBox
 * @param {string|null} url
 * @param {string} displayName
 */
function paintHeroAvatar(avatarBox, url, displayName) {
  if (!avatarBox || !avatarBox.isConnected) return;
  const initialChar = (Array.from(String(displayName || 'B').trim())[0] || 'B').toUpperCase();
  clearEl(avatarBox);
  if (!url) {
    avatarBox.textContent = initialChar;
    return;
  }
  const img = h('img', { src: url, alt: displayName || 'Ảnh đại diện' });
  img.onerror = () => {
    clearEl(avatarBox);
    avatarBox.textContent = initialChar;
  };
  avatarBox.appendChild(img);
}

/**
 * Tạo nút mở trang con dạng dòng chuẩn với icon, tiêu đề, mô tả và mũi tên phải.
 * @param {{ icon: () => SVGSVGElement, title: string, desc: string, onClick: () => void }} item
 * @returns {HTMLButtonElement}
 */
function buildNavEntryRow({ icon, title, desc, onClick }) {
  return h(
    'button',
    {
      type: 'button',
      className: 'kv-shell-nav-row',
      onClick,
    },
    h(
      'div',
      { className: 'kv-setting-left' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, icon()),
      h(
        'div',
        { className: 'kv-setting-meta' },
        h('h4', { className: 'kv-setting-name' }, title),
        h('p', { className: 'kv-setting-desc' }, desc)
      )
    ),
    h('span', { className: 'kv-shell-nav-chev', 'aria-hidden': 'true' }, iconChevronRight())
  );
}

/**
 * Tạo một dòng cài đặt gồm nhãn, mô tả và cụm điều khiển bên phải.
 * @param {{ title: string, desc?: string, control: HTMLElement }} opts
 * @returns {HTMLElement}
 */
function buildSettingSubRow({ title, desc = '', control }) {
  return h(
    'div',
    { className: 'kv-setting-subrow' },
    h(
      'div',
      { className: 'kv-setting-submeta' },
      h('h4', { className: 'kv-setting-subname' }, title),
      desc ? h('p', { className: 'kv-setting-desc' }, desc) : null
    ),
    h('div', { className: 'kv-setting-right' }, control)
  );
}

/**
 * Tạo thẻ kính mờ nhóm cài đặt mở sẵn hoàn toàn với tiêu đề và biểu tượng nhóm.
 * @param {{ icon: () => SVGSVGElement, title: string, subtitle?: string, summaryId?: string, rows: HTMLElement[] }} opts
 * @returns {HTMLElement}
 */
function buildSettingsGroupCard({ icon, title, subtitle = '', summaryId = '', rows = [] }) {
  return h(
    'section',
    { className: 'kv-shell-card' },
    h(
      'div',
      { className: 'kv-shell-card-head' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, icon()),
      h(
        'div',
        null,
        h('h3', { className: 'kv-shell-card-title' }, title),
        subtitle
          ? h('p', { id: summaryId || null, className: 'kv-shell-card-sub' }, subtitle)
          : null
      )
    ),
    h('div', { className: 'kv-shell-setting-rows' }, rows)
  );
}

/**
 * Tạo Header hồ sơ trên cùng: Avatar lớn căn giữa kèm nút cây bút đổi ảnh, nút Đăng xuất góc phải trên và thông tin tài khoản.
 * @param {object} me
 * @returns {HTMLElement}
 */
export function buildProfileHeaderCard(me) {
  const displayName = me?.name || 'Bạn';
  const email = (me?.email || '').trim();
  const isGoogle = String(me?.provider || '').toLowerCase() === 'google';
  const initialChar = (Array.from(String(displayName).trim())[0] || 'B').toUpperCase();

  const avatarBox = h('div', { className: 'kv-profile-avatar-big' }, initialChar);
  const fileInput = h('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/webp',
    hidden: true,
    'aria-label': 'Chọn ảnh đại diện mới',
  });

  const penBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-profile-avatar-pen',
      title: 'Đổi ảnh đại diện',
      'aria-label': 'Đổi ảnh đại diện',
      onClick: () => fileInput.click(),
    },
    iconPencil()
  );

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    penBtn.disabled = true;
    try {
      const freshUrl = await uploadProfileAvatarFile(file);
      if (freshUrl) paintHeroAvatar(avatarBox, freshUrl, getMe()?.name || displayName);
    } catch (err) {
      showToast(translateError(err));
    } finally {
      penBtn.disabled = false;
    }
  });

  const avatarPath = me?.avatarPath || window.KnowVersePortal?.currentUser?.avatarPath || null;
  if (avatarPath) {
    const syncUrl = getCachedAvatarUrlSync(avatarPath);
    if (syncUrl) {
      requestAnimationFrame(() => paintHeroAvatar(avatarBox, syncUrl, displayName));
    } else {
      resolveAvatarUrl(avatarPath).then((url) => {
        if (url && avatarBox.isConnected) paintHeroAvatar(avatarBox, url, displayName);
      });
    }
  }

  const logoutBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-profile-logout-btn',
      onClick: () => window.KnowVersePortal?.logout?.(),
    },
    iconLogout(),
    h('span', null, 'Đăng xuất')
  );

  const badges = Array.isArray(me?.roleBadges) ? me.roleBadges : [];
  const schoolChip = me?.schoolName ? h('span', { className: 'kv-chip' }, `Trường: ${me.schoolName}`) : null;
  const studentClasses = Array.isArray(me?.studentClasses) ? me.studentClasses : [];
  const uniqueClassNames = [...new Set(studentClasses.map((c) => c?.name).filter(Boolean))];
  const classChip = uniqueClassNames.length
    ? h('span', { className: 'kv-chip' }, `Lớp: ${uniqueClassNames.slice(0, 3).join(', ')}`)
    : null;

  const chipsWrap =
    badges.length || schoolChip || classChip
      ? h(
          'div',
          { className: 'kv-profile-hero-chips' },
          badges.map((b) => h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)),
          schoolChip,
          classChip
        )
      : null;

  return h(
    'section',
    { className: 'kv-shell-card kv-profile-hero-card' },
    logoutBtn,
    h('div', { className: 'kv-profile-avatar-stage' }, avatarBox, penBtn, fileInput),
    h('h2', { className: 'kv-profile-hero-name' }, displayName),
    h(
      'p',
      { className: 'kv-profile-hero-meta' },
      email ? h('span', null, email) : null,
      h('span', { className: 'kv-profile-provider-pill' }, isGoogle ? 'Google' : 'Email')
    ),
    me?.bio ? h('p', { className: 'kv-profile-bio' }, me.bio) : null,
    chipsWrap
  );
}

/**
 * Mở trang con Yêu thích (giữ nguyên toàn bộ bố cục cũ của personal-favorites.js).
 * @param {object} pageCtx
 */
export function openFavoritesSubView(pageCtx) {
  pageCtx.pushSubView({
    title: 'Mục yêu thích',
    backLabel: 'Quay về',
    loadLabel: 'Đang tải danh sách yêu thích...',
    skipLoader: hasCachedFavorites(),
    render(subCtx) {
      const cardHost = h('div', { className: 'kv-shell-card kv-app-stack' });
      subCtx.host.append(cardHost);
      return renderFavoritesTab({
        host: cardHost,
        ws: subCtx.ws,
        modal: subCtx.modal,
      });
    },
  });
}

/**
 * Mở trang con Lịch sử học tập (giữ nguyên toàn bộ bố cục cũ của personal-history.js).
 * @param {object} pageCtx
 */
export function openHistorySubView(pageCtx) {
  pageCtx.pushSubView({
    title: 'Lịch sử học tập',
    backLabel: 'Quay về',
    loadLabel: 'Đang tải lịch sử học tập...',
    skipLoader: hasCachedHistory(),
    render(subCtx) {
      const cardHost = h('div', { className: 'kv-shell-card kv-app-stack' });
      subCtx.host.append(cardHost);
      let tabCleanup = null;
      subCtx.onCleanup(() => {
        try {
          tabCleanup?.();
        } catch {
          // Bỏ qua
        }
      });
      return renderHistoryTab({
        host: cardHost,
        ws: subCtx.ws,
        modal: subCtx.modal,
        setTabCleanup: (fn) => {
          tabCleanup = fn;
        },
      });
    },
  });
}

/**
 * Mở trang con Bài đăng của tôi (nạp động my-posts.js để không kéo editor-modal.js vào trang Cá nhân).
 * @param {object} pageCtx
 * @param {string|null} [focusContributionId]
 */
export function openMyPostsSubView(pageCtx, focusContributionId = null) {
  pageCtx.pushSubView({
    title: 'Bài đăng của tôi',
    backLabel: 'Quay về',
    loadLabel: 'Đang tải...',
    async render(subCtx) {
      const cardHost = h('div', { className: 'kv-shell-card kv-app-stack' });
      subCtx.host.append(cardHost);
      const { renderMyPostsIntoHost } = await import('../editor/my-posts.js');
      return renderMyPostsIntoHost(cardHost, subCtx.modal, focusContributionId, { embedded: true });
    },
  });
}

/**
 * Mở trang con Trường & Lớp học (tham gia, tìm lớp theo khối, hủy yêu cầu và thoát trường/lớp).
 * @param {object} pageCtx
 */
export function openSchoolClassSubView(pageCtx) {
  pageCtx.pushSubView({
    title: 'Trường & Lớp học',
    backLabel: 'Quay về',
    loadLabel: 'Đang tải thông tin trường và lớp...',
    async render(subCtx) {
      const stackHost = h('div', { className: 'kv-app-stack' });
      subCtx.host.append(stackHost);
      await renderSchoolClassManager(stackHost, {
        framed: true,
        registerCleanup: subCtx.onCleanup,
      });
    },
  });
}

/**
 * Tạo thẻ lối tắt Hoạt động học tập đặt lên đầu (Yêu thích, Lịch sử, Bài đăng, Trường & Lớp học).
 * @param {object} pageCtx
 * @param {object} me
 * @returns {{ card: HTMLElement, updateSchoolSummary: (nextMe: object) => void }}
 */
function buildActivityEntryCard(pageCtx, me) {
  const schoolRow = buildNavEntryRow({
    icon: iconSchool,
    title: 'Trường & Lớp học',
    desc: formatSchoolClassSummary(me),
    onClick: () => openSchoolClassSubView(pageCtx),
  });
  const schoolDescEl = schoolRow.querySelector('.kv-setting-desc');

  const card = h(
    'section',
    { className: 'kv-shell-card' },
    h(
      'div',
      { className: 'kv-shell-card-head' },
      h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, iconBookmark()),
      h('div', null, h('h3', { className: 'kv-shell-card-title' }, 'Hoạt động học tập'))
    ),
    h(
      'div',
      { className: 'kv-shell-nav-list' },
      buildNavEntryRow({
        icon: iconBookmark,
        title: 'Mục yêu thích',
        desc: 'Bài học và bộ đề đã lưu',
        onClick: () => openFavoritesSubView(pageCtx),
      }),
      buildNavEntryRow({
        icon: iconHistory,
        title: 'Lịch sử học tập',
        desc: 'Bài đã xem và kết quả luyện tập',
        onClick: () => openHistorySubView(pageCtx),
      }),
      buildNavEntryRow({
        icon: iconMyPosts,
        title: 'Bài đăng của tôi',
        desc: 'Bản nháp, trạng thái duyệt và bài đã đăng',
        onClick: () => openMyPostsSubView(pageCtx),
      }),
      schoolRow
    )
  );

  return {
    card,
    updateSchoolSummary(nextMe) {
      if (schoolDescEl) schoolDescEl.textContent = formatSchoolClassSummary(nextMe);
    },
  };
}

/**
 * Tạo thẻ Cài đặt Tài khoản & Bảo mật mở sẵn.
 * @returns {HTMLElement}
 */
function buildSecuritySettingsCard() {
  const runAction = (action) => window.KV_SETTINGS?.runAction?.(action);
  return buildSettingsGroupCard({
    icon: iconShield,
    title: 'Tài khoản & Bảo mật',
    rows: [
      buildSettingSubRow({
        title: 'Chỉnh sửa hồ sơ',
        desc: 'Ảnh đại diện, tên hiển thị và giới thiệu',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn', onClick: () => runAction('edit-profile') },
          'Chỉnh sửa'
        ),
      }),
      buildSettingSubRow({
        title: 'Đổi mật khẩu',
        desc: 'Cập nhật mật khẩu đăng nhập',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn is-secondary', onClick: () => runAction('change-password') },
          'Đổi mật khẩu'
        ),
      }),
      buildSettingSubRow({
        title: 'Xóa tài khoản',
        desc: 'Xóa vĩnh viễn tài khoản và dữ liệu',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn is-danger', onClick: () => runAction('delete-account') },
          'Xóa'
        ),
      }),
    ],
  });
}

/**
 * Tạo thẻ Cài đặt Giao diện & Hiển thị mở sẵn (Chế độ 3D/Nhẹ và Chuyển động & Hiệu ứng).
 * @returns {HTMLElement}
 */
function buildDisplaySettingsCard() {
  const currentMode = window.KnowVersePortal?.currentMode || (document.body.classList.contains('lite') ? 'lite' : '3d');
  const modeDesc =
    currentMode === 'lite' ? 'Đang dùng: Giao diện Nhẹ' : 'Đang dùng: Không gian 3D';

  const currentMotion = window.KnowVersePortal?.getLiteMotionPref?.() || document.documentElement.dataset.motion || 'full';
  const activeIdx = Math.max(0, MOTION_CHOICES.findIndex((c) => c.key === currentMotion));

  const applyMotionChoice = (choiceKey) => {
    window.KnowVersePortal?.setLiteMotionPref?.(choiceKey);
    const nextIdx = Math.max(0, MOTION_CHOICES.findIndex((x) => x.key === choiceKey));
    segEl.style.setProperty('--seg-idx', String(nextIdx));
    segEl.querySelectorAll('.kv-seg-btn').forEach((b) => {
      const on = b.dataset.motionChoice === choiceKey;
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.tabIndex = on ? 0 : -1;
    });
  };

  const segEl = h(
    'div',
    {
      className: 'kv-seg',
      dataset: { motionSeg: '' },
      role: 'radiogroup',
      'aria-label': 'Chuyển động và hiệu ứng',
      style: { '--seg-idx': String(activeIdx) },
      onKeydown: (e) => {
        const dir =
          e.key === 'ArrowRight' || e.key === 'ArrowDown'
            ? 1
            : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
              ? -1
              : 0;
        if (!dir) return;
        e.preventDefault();
        const cur = window.KnowVersePortal?.getLiteMotionPref?.() || 'full';
        const curIdx = Math.max(0, MOTION_CHOICES.findIndex((x) => x.key === cur));
        const next = MOTION_CHOICES[(curIdx + dir + MOTION_CHOICES.length) % MOTION_CHOICES.length];
        applyMotionChoice(next.key);
        segEl.querySelector(`.kv-seg-btn[data-motion-choice="${next.key}"]`)?.focus();
      },
    },
    h('span', { className: 'kv-seg-thumb', 'aria-hidden': 'true' }),
    MOTION_CHOICES.map((c) =>
      h(
        'button',
        {
          type: 'button',
          className: 'kv-seg-btn',
          role: 'radio',
          dataset: { motionChoice: c.key },
          'aria-checked': c.key === currentMotion ? 'true' : 'false',
          tabindex: c.key === currentMotion ? '0' : '-1',
          onClick: () => applyMotionChoice(c.key),
        },
        c.label
      )
    )
  );
  segEl.style.setProperty('--seg-idx', String(activeIdx));

  return buildSettingsGroupCard({
    icon: iconDisplay,
    title: 'Giao diện & Hiển thị',
    rows: [
      buildSettingSubRow({
        title: 'Chế độ giao diện',
        desc: modeDesc,
        control: h(
          'button',
          {
            type: 'button',
            className: 'kv-row-btn',
            onClick: () => window.KnowVersePortal?.openModeSwitchModal?.(),
          },
          'Đổi giao diện'
        ),
      }),
      buildSettingSubRow({
        title: 'Chuyển động & Hiệu ứng',
        desc: 'Chế độ đầy đủ hoặc nhanh',
        control: segEl,
      }),
    ],
  });
}

/**
 * Tạo nút gạt cấu hình thông báo tương thích trực tiếp với settings-panels.js.
 * @param {string} channel
 * @param {string} key
 * @param {string} ariaLabel
 * @param {HTMLElement} cardRef
 * @returns {HTMLButtonElement}
 */
function buildNotifSwitch(channel, key, ariaLabel, getCardEl) {
  const sw = h(
    'button',
    {
      type: 'button',
      className: 'kv-switch',
      role: 'switch',
      'aria-checked': 'true',
      'aria-label': ariaLabel,
      dataset: { notifChannel: channel, notifKey: key },
      onClick: () => {
        const nextVal = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', String(nextVal));
        window.KV_SETTINGS?.toggleNotifPref?.(channel, key, nextVal, getCardEl());
      },
    },
    h('span', { className: 'kv-switch-knob', 'aria-hidden': 'true' })
  );
  return sw;
}

/**
 * Tạo thẻ Cài đặt Thông báo học tập mở sẵn và đồng bộ dữ liệu từ Supabase/localStorage.
 * @returns {HTMLElement}
 */
function buildNotificationSettingsCard() {
  let cardEl = null;
  const getCard = () => cardEl;

  const pushSwitch = h(
    'button',
    {
      type: 'button',
      className: 'kv-switch',
      role: 'switch',
      'aria-checked': 'false',
      'aria-label': 'Bật thông báo trên thiết bị này',
      dataset: { pushDeviceSwitch: '1' },
      onClick: () => {
        const nextVal = pushSwitch.getAttribute('aria-checked') !== 'true';
        pushSwitch.setAttribute('aria-checked', String(nextVal));
        window.KV_SETTINGS?.toggleDevicePush?.(nextVal, getCard());
      },
    },
    h('span', { className: 'kv-switch-knob', 'aria-hidden': 'true' })
  );

  const pushTestBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-row-btn is-secondary',
      hidden: true,
      dataset: { pushTestBtn: '1' },
      onClick: () => window.KV_SETTINGS?.sendTestPush?.(pushTestBtn),
    },
    'Gửi thử'
  );

  const pushDesc = h(
    'p',
    { className: 'kv-setting-desc', dataset: { pushDeviceDesc: '1' } },
    'Nhận tin bài tập và kết quả duyệt ngay khi không mở trang'
  );

  const pushRow = h(
    'div',
    { className: 'kv-setting-subrow' },
    h('div', { className: 'kv-setting-submeta' }, h('h4', { className: 'kv-setting-subname' }, 'Thông báo trên thiết bị'), pushDesc),
    h('div', { className: 'kv-setting-right kv-pill-row' }, pushTestBtn, pushSwitch)
  );

  cardEl = buildSettingsGroupCard({
    icon: iconBell,
    title: 'Thông báo học tập',
    subtitle: 'Chọn cách nhận thông báo trên thiết bị, web và email',
    summaryId: 'kvNotifGroupSummary',
    rows: [
      pushRow,
      buildSettingSubRow({
        title: 'Kết quả duyệt bài',
        desc: 'Khi bài đóng góp có kết quả duyệt',
        control: buildNotifSwitch('web', 'review_result', 'Bật thông báo kết quả duyệt bài', getCard),
      }),
      buildSettingSubRow({
        title: 'Bài tập và thông báo lớp',
        desc: 'Bài tập và tin mới từ lớp học',
        control: buildNotifSwitch('web', 'class_posts', 'Bật thông báo bài tập lớp', getCard),
      }),
      buildSettingSubRow({
        title: 'Yêu cầu vào trường, lớp',
        desc: 'Yêu cầu tham gia trường và lớp',
        control: buildNotifSwitch('web', 'join_requests', 'Bật thông báo yêu cầu trường và lớp', getCard),
      }),
      buildSettingSubRow({
        title: 'Thông báo qua email',
        desc: 'Gửi email khi duyệt bài hoặc khi thiết bị chưa bật thông báo',
        control: buildNotifSwitch('email', 'review_result', 'Bật thông báo qua email', getCard),
      }),
    ],
  });

  window.KV_SETTINGS?.syncInlineSettings?.(cardEl);
  return cardEl;
}

/**
 * Tạo thẻ Góp ý & Báo lỗi mở sẵn.
 * @returns {HTMLElement}
 */
function buildFeedbackSettingsCard() {
  const runAction = (action) => window.KV_SETTINGS?.runAction?.(action);
  return buildSettingsGroupCard({
    icon: iconFeedback,
    title: 'Góp ý & Báo lỗi',
    rows: [
      buildSettingSubRow({
        title: 'Gửi góp ý hoặc báo lỗi',
        desc: 'Gửi phản hồi tới quản trị viên',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn', onClick: () => runAction('feedback-compose') },
          'Viết góp ý'
        ),
      }),
      buildSettingSubRow({
        title: 'Góp ý đã gửi',
        desc: 'Xem trạng thái xử lý phản hồi',
        control: h(
          'button',
          { type: 'button', className: 'kv-row-btn is-secondary', onClick: () => runAction('feedback-history') },
          'Xem lịch sử'
        ),
      }),
    ],
  });
}

/**
 * Dựng toàn bộ nội dung trang Cá nhân theo thứ tự: Hồ sơ -> Hoạt động (Yêu thích, Lịch sử, Bài đăng) -> Toàn bộ Cài đặt.
 * @param {object} pageCtx
 */
export function renderProfilePage(pageCtx) {
  const me = getMe();
  if (!me || !pageCtx?.host) return;

  const headerSlot = h('div', null, buildProfileHeaderCard(me));
  const activity = buildActivityEntryCard(pageCtx, me);
  const rewardWidget = buildCachedContributorRewardCard(me);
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
