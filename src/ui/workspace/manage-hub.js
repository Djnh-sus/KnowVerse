// src/ui/workspace/manage-hub.js — Bộ điều phối trung tâm mục "Quản lý" (đăng ký phân khu, đếm badge duyệt bài, mở trang Quản lý).
import { getMe, onMeChange } from '../../app/session.js';
import {
  h,
  clearEl,
  iconClass,
  iconInbox,
  iconSchool,
  iconSliders,
} from '../dom.js';
import { closeAllOverlays } from '../modal.js';
import { openShellPage } from '../shell/full-page.js';

const sectionRenderers = new Map();
let pendingReviewCount = 0;

export function registerManageTab(key, renderer) {
  if (typeof renderer === 'function') {
    sectionRenderers.set(key, renderer);
  }
}

export function setReviewBadgeCount(count) {
  pendingReviewCount = Math.max(0, Number(count) || 0);
  window.KV_SHELL?.setManageBadge?.(pendingReviewCount);
  const rowBadge = document.querySelector('#kvManageReviewBadge');
  if (rowBadge) {
    rowBadge.textContent = pendingReviewCount > 99 ? '99+' : String(pendingReviewCount);
    rowBadge.hidden = pendingReviewCount === 0;
  }
}

/**
 * Trả về số lượng phân khu quản lý người dùng hiện có quyền truy cập.
 * @param {object|null} me
 * @returns {number}
 */
export function getManageSectionCount(me) {
  return getAvailableSections(me).length;
}

function getAvailableSections(me) {
  if (!me) return [];
  const items = [];
  if (me.canReview) {
    items.push({
      key: 'review',
      label: 'Duyệt bài',
      desc: 'Kiểm duyệt bài đóng góp thuộc phạm vi phụ trách',
      icon: iconInbox,
      primary: true,
      hasBadge: true,
    });
  }

  const managedClasses = Array.isArray(me.managedClasses)
    ? me.managedClasses
    : (me.classes || []).filter((c) => c.my_role === 'homeroom' || c.my_role === 'subject_teacher');
  if (managedClasses.length > 0) {
    const classNames = [...new Set(managedClasses.map((c) => c.name).filter(Boolean))];
    items.push({
      key: 'classes',
      label: 'Lớp của tôi',
      desc: classNames.length
        ? `Lớp phụ trách: ${classNames.slice(0, 4).join(', ')}${classNames.length > 4 ? ` (+${classNames.length - 4})` : ''}`
        : 'Bài tập, môn học, học sinh và thống kê lớp',
      icon: iconClass,
    });
  }

  const isSchoolMgr = Array.isArray(me.managedSchoolIds) && me.managedSchoolIds.length > 0;
  const hasSchoolSubjectRole = Array.isArray(me.schoolSubjectEntries) && me.schoolSubjectEntries.length > 0;
  if (isSchoolMgr || hasSchoolSubjectRole) {
    items.push({
      key: 'school',
      label: isSchoolMgr ? 'Quản lý trường' : 'Quản lý môn trường',
      desc: isSchoolMgr
        ? me.schoolName
          ? `${me.schoolName} · Thành viên, lớp, môn và thống kê`
          : 'Thành viên, giáo viên, lớp, môn và thống kê'
        : me.schoolName
          ? `${me.schoolName} · Duyệt bài, bài đăng và thống kê môn`
          : 'Duyệt bài, bài đăng, thống kê môn và báo lỗi',
      icon: iconSchool,
    });
  }

  if (me.canAdmin) {
    items.push({
      key: 'admin',
      label: 'Quản trị hệ thống',
      desc: 'Người dùng, trường học, môn học, bài đăng và báo lỗi',
      icon: iconSliders,
    });
  }
  return items;
}

function buildManageRoleBadges(me) {
  if (!me) return [];
  if (Array.isArray(me.roleBadges) && me.roleBadges.length > 0) {
    return me.roleBadges.filter((b) => b && b.kind !== 'student');
  }
  const out = [];
  if (me.isAdmin) out.push({ kind: 'admin', label: 'Admin Web' });
  if (me.managedSchoolIds?.length) {
    out.push({
      kind: 'school_manager',
      label: me.schoolName ? `QL trường · ${me.schoolName}` : 'Quản lý trường',
    });
  }
  if (me.managedSubjectNames?.length) {
    me.managedSubjectNames.forEach((n) => out.push({ kind: 'subject_manager', label: `QL môn chung · ${n}` }));
  } else if (me.managedSubjectIds?.length) {
    out.push({ kind: 'subject_manager', label: 'QL môn chung' });
  }
  if (me.schoolSubjectNames?.length) {
    me.schoolSubjectNames.forEach((n) => out.push({ kind: 'school_subject', label: `QL môn trường · ${n}` }));
  }
  const managedCls = Array.isArray(me.managedClasses)
    ? me.managedClasses
    : (me.classes || []).filter((c) => c.my_role === 'homeroom' || c.my_role === 'subject_teacher');
  const hrNames = [...new Set(managedCls.filter((c) => c.my_role === 'homeroom').map((c) => c.name).filter(Boolean))];
  hrNames.forEach((n) => out.push({ kind: 'homeroom', label: `QL lớp ${n}` }));
  const stNames = [...new Set(managedCls.filter((c) => c.my_role === 'subject_teacher').map((c) => c.name).filter(Boolean))];
  stNames.forEach((n) => out.push({ kind: 'class_subject', label: `GV bộ môn · Lớp ${n}` }));
  return out;
}

function renderPlaceholderSection(container, section) {
  container.appendChild(
    h(
      'div',
      { className: 'kv-empty-stage kv-manage-empty-fill' },
      h('span', { className: 'kv-empty-icon', 'aria-hidden': 'true' }, section.icon()),
      h('p', { className: 'kv-empty-title' }, `${section.label} hiện chưa có dữ liệu`),
      h('p', { className: 'kv-empty-desc' }, 'Tài khoản của bạn chưa có quyền truy cập mục này.')
    )
  );
}

/**
 * Dựng một phân khu Quản lý cụ thể vào khung toàn màn hình, giữ nguyên 100% bố cục .kv-mws cũ bên trong.
 * @param {HTMLElement} hostEl
 * @param {object} sec
 * @param {object} ctx
 * @param {{ canGoBack: boolean, openSection: (key: string) => void }} opts
 */
function mountManageSection(hostEl, sec, ctx, { canGoBack, openSection }) {
  clearEl(hostEl);
  const currentMe = getMe();
  if (!currentMe || !sec) return;

  const wrap = h('div', {
    className: `kv-shell-manage-wrap${canGoBack ? ' is-subview' : ''}`,
    dataset: { canGoBack: canGoBack ? '1' : '0' },
  });
  hostEl.appendChild(wrap);

  const renderer = sectionRenderers.get(sec.key);
  if (renderer) {
    const maybeCleanup = renderer(wrap, {
      me: currentMe,
      modal: ctx.modal,
      goBack: canGoBack ? () => ctx.popSubView() : () => ctx.closePage(),
      openSection,
    });
    if (typeof maybeCleanup === 'function') {
      ctx.onCleanup(maybeCleanup);
    }
    return;
  }

  const card = h('div', { className: 'kv-shell-card' });
  wrap.appendChild(card);
  renderPlaceholderSection(card, sec);
}

/**
 * Dựng màn chọn cấp quản lý khi người dùng có từ 2 phân khu quản lý trở lên.
 * @param {HTMLElement} hostEl
 * @param {object} me
 * @param {Array<object>} sections
 * @param {(key: string) => void} openSection
 */
function renderManageSelectorView(hostEl, me, sections, openSection) {
  clearEl(hostEl);

  const badges = buildManageRoleBadges(me);
  const roleBar = badges.length
    ? h(
        'div',
        { className: 'kv-pill-row kv-manage-roles' },
        badges.map((b) =>
          h('span', { className: 'kv-role-chip', dataset: { roleKind: b.kind || '' } }, b.label)
        )
      )
    : null;

  const list = h('div', { className: 'kv-setting-list' });
  for (const sec of sections) {
    const badgeEl = sec.hasBadge
      ? h(
          'span',
          {
            id: 'kvManageReviewBadge',
            className: 'kv-app-badge',
            hidden: pendingReviewCount === 0,
          },
          pendingReviewCount > 99 ? '99+' : String(pendingReviewCount)
        )
      : null;

    const openBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-row-btn',
        onClick: (e) => {
          e.stopPropagation();
          openSection(sec.key);
        },
      },
      'Mở'
    );

    const row = h(
      'div',
      {
        className: `kv-setting-row kv-manage-row${sec.primary ? ' is-primary-row' : ''}`,
        role: 'button',
        tabindex: '0',
        onClick: () => openSection(sec.key),
        onKeydown: (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openSection(sec.key);
          }
        },
      },
      h(
        'div',
        { className: 'kv-setting-left' },
        h('span', { className: 'kv-setting-icon', 'aria-hidden': 'true' }, sec.icon()),
        h(
          'div',
          { className: 'kv-setting-meta' },
          h('h3', { className: 'kv-setting-name' }, sec.label),
          h('p', { className: 'kv-setting-desc' }, sec.desc)
        )
      ),
      h('div', { className: 'kv-setting-right' }, badgeEl, openBtn)
    );
    list.appendChild(row);
  }

  hostEl.append(h('section', { className: 'kv-shell-card kv-app-stack' }, roleBar, list));
}

/**
 * Mở khu vực Quản lý dạng toàn màn hình:
 * - Nếu chỉ có 1 cấp quản lý duy nhất (hoặc truyền sẵn initialSection): vào thẳng khu quản lý đó.
 * - Nếu có từ 2 cấp trở lên: hiện danh sách cấp quản lý, bấm chọn mở trang con kèm nút Quay về.
 * @param {string|null} [initialSection]
 * @param {{ isNavCurrent?: (() => boolean)|null }} [opts]
 */
export function openManageHub(initialSection = null, { isNavCurrent = null } = {}) {
  if (isNavCurrent && !isNavCurrent()) return;
  const me = getMe();
  if (!me) return;
  const sections = getAvailableSections(me);
  if (!sections.length) return;

  const directSection =
    (initialSection && sections.find((s) => s.key === initialSection)) ||
    (sections.length === 1 ? sections[0] : null);

  return openShellPage({
    id: 'manage',
    dockKey: 'manage',
    title: directSection ? directSection.label : 'Quản lý',
    showTitle: !directSection,
    loadLabel: 'Đang tải khu vực quản lý...',
    isNavCurrent,
    render(pageCtx) {
      const openSection = (key) => {
        const latestSections = getAvailableSections(getMe() || me);
        const target = latestSections.find((s) => s.key === key);
        if (!target) return;

        if (latestSections.length === 1) {
          mountManageSection(pageCtx.host, target, pageCtx, { canGoBack: false, openSection });
          return;
        }

        pageCtx.pushSubView({
          title: target.label,
          hideHeader: true,
          backLabel: 'Quay về',
          loadLabel: `Đang tải ${target.label.toLowerCase()}...`,
          render(subCtx) {
            mountManageSection(subCtx.host, target, subCtx, { canGoBack: true, openSection });
          },
        });
      };

      if (directSection) {
        mountManageSection(pageCtx.host, directSection, pageCtx, { canGoBack: false, openSection });
        const offMeDirect = onMeChange((nextMe) => {
          if (!nextMe || !pageCtx.host.isConnected) return;
          const nextSections = getAvailableSections(nextMe);
          if (!nextSections.some((s) => s.key === directSection.key)) {
            if (!nextSections.length) pageCtx.closePage();
            else openManageHub(null);
          }
        });
        pageCtx.onCleanup(offMeDirect);
        return;
      }

      renderManageSelectorView(pageCtx.host, me, sections, openSection);
      const offMe = onMeChange((nextMe) => {
        if (!nextMe || !pageCtx.host.isConnected) return;
        const nextSections = getAvailableSections(nextMe);
        if (!nextSections.length) {
          pageCtx.closePage();
          return;
        }
        renderManageSelectorView(pageCtx.host, nextMe, nextSections, openSection);
      });
      pageCtx.onCleanup(offMe);
    },
  });
}

/**
 * Khởi tạo tính năng Quản lý, nạp badge chờ duyệt và đăng ký API toàn cục window.KV_MANAGE.
 */
export function initManageShell() {
  onMeChange((me) => {
    if (!me) {
      closeAllOverlays();
      setReviewBadgeCount(0);
      return;
    }
    window.KV_SHELL?.syncDock?.(me);
    if (typeof me?.pendingReviewCount === 'number') {
      setReviewBadgeCount(me.pendingReviewCount);
    } else if (me?.canReview && window.KV_SB && !me._fromCache) {
      window.KV_SB.rpc('my_review_queue')
        .then(({ data, error }) => {
          if (!error && Array.isArray(data)) {
            setReviewBadgeCount(data.length);
          }
        })
        .catch(() => {});
    } else if (!me?.canReview) {
      setReviewBadgeCount(0);
    }
  });
  window.KV_MANAGE = {
    open: openManageHub,
    registerTab: registerManageTab,
    setReviewBadgeCount,
    getSectionCount: getManageSectionCount,
  };
}
