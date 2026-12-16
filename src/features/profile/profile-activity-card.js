// src/features/profile/profile-activity-card.js — Thẻ lối tắt Hoạt động học tập (Yêu thích, Lịch sử, Bài đăng của tôi, Trường & Lớp học) và các trang con tương ứng.
import { h, svgEl, iconSchool } from '../../ui/dom.js';
import { renderFavoritesTab, hasCachedFavorites } from './personal-favorites.js';
import { renderHistoryTab, hasCachedHistory } from './personal-history.js';
import { formatSchoolClassSummary, renderSchoolClassManager } from '../school/school-class-sections.js';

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
export function buildActivityEntryCard(pageCtx, me) {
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
