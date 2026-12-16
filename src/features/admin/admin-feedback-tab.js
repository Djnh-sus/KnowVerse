// src/features/admin/admin-feedback-tab.js — Tab "Góp ý & Báo cáo" của Admin với phân trang Tải thêm phía máy chủ.
import { translateError } from '../../app/errors.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { createLoadMoreRow } from '../shared/contribution-row.js';
import { renderReportsPanel } from './reports-panel.js';
import { createAsyncTabController, renderTabErrorBox } from '../../ui/async-tab-controller.js';
import { createSlidingTabs } from '../../ui/select.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const FEEDBACK_PAGE_SIZE = 30;
const FB_KIND_LABELS = {
  bug: 'Báo lỗi',
  idea: 'Góp ý tính năng',
  other: 'Khác',
};
const FEEDBACK_SELECT =
  'id, user_id, kind, message, page, status, admin_note, created_at, profiles!feedback_user_id_fkey(display_name, avatar_path)';

function buildAdminAvatarBtn(userId, displayName, avatarPath) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'T',
    onOpenProfile: openPublicProfileCard,
  });
}

function buildFeedbackCard(f, { sb, fbStatus, onReload }) {
  const handleAction = (nextStatus, title) => {
    openConfirmDialog({
      title,
      message: `Góp ý của ${f.profiles?.display_name || 'Thành viên'}: "${String(f.message || '').slice(0, 120)}"`,
      confirmText: 'Xác nhận',
      inputLabel: 'Ghi chú phản hồi (tùy chọn)',
      inputPlaceholder: 'Nhập ghi chú gửi người dùng...',
      onConfirm: async (note) => {
        const { error: hErr } = await sb.rpc('admin_handle_feedback', {
          p_id: f.id,
          p_status: nextStatus,
          p_note: typeof note === 'string' && note.trim() ? note.trim() : null,
        });
        if (hErr) {
          showToast(translateError(hErr));
          return false;
        }
        showToast('Đã cập nhật trạng thái góp ý.');
        onReload();
        return true;
      },
    });
  };

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head is-single-action is-align-top' },
      h(
        'div',
        { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
        buildAdminAvatarBtn(f.user_id, f.profiles?.display_name, f.profiles?.avatar_path),
        h('strong', null, `${f.profiles?.display_name || 'Người dùng'} · ${FB_KIND_LABELS[f.kind] || f.kind}`)
      ),
      h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `${f.page || ''} · ${formatDateTime(f.created_at)}`)
    ),
    h('p', { className: 'kv-app-desc' }, f.message),
    f.admin_note ? h('p', { className: 'kv-app-meta' }, `Ghi chú admin: ${f.admin_note}`) : null,
    fbStatus === 'open'
      ? h(
          'div',
          { className: 'kv-pill-row' },
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: () => handleAction('resolved', 'Đánh dấu Đã xử lý'),
            },
            'Đã xử lý'
          ),
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => handleAction('dismissed', 'Đánh dấu Không xử lý'),
            },
            'Không xử lý'
          )
        )
      : null
  );
}

export async function renderAdminFeedbackAndReportsTab({ sb, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);
  let fbStatus = 'open';
  let fbFilter = '';
  let cachedFeedback = [];
  let hasMoreFeedback = false;
  let loadingMoreFeedback = false;
  let disposed = false;
  let repDestroy = null;
  let fbStatusTabs = null;

  const fbHost = h('div', { className: 'kv-app-stack' });
  const repHost = h('div', { className: 'kv-app-stack' });

  async function fetchFeedbackPage(status, offset) {
    const { data, error } = await sb
      .from('feedback')
      .select(FEEDBACK_SELECT)
      .eq('status', status)
      .order('created_at', { ascending: false })
      .range(offset, offset + FEEDBACK_PAGE_SIZE);
    if (error) throw error;
    const raw = Array.isArray(data) ? data : [];
    const pageHasMore = raw.length > FEEDBACK_PAGE_SIZE;
    return {
      rows: pageHasMore ? raw.slice(0, FEEDBACK_PAGE_SIZE) : raw,
      hasMore: pageHasMore,
    };
  }

  const loadMoreFbCtrl = createLoadMoreRow({
    buttonLabel: 'Tải thêm góp ý',
    loadingLabel: 'Đang tải thêm...',
    onLoadMore: async () => {
      if (loadingMoreFeedback || !hasMoreFeedback || disposed) return;
      const reqStatus = fbStatus;
      loadingMoreFeedback = true;
      loadMoreFbCtrl.update({
        hasMore: hasMoreFeedback,
        loading: true,
        shownCount: cachedFeedback.length,
        itemLabel: 'góp ý',
      });
      try {
        const nextPage = await fetchFeedbackPage(reqStatus, cachedFeedback.length);
        if (disposed || reqStatus !== fbStatus) return;
        cachedFeedback = [...cachedFeedback, ...nextPage.rows];
        hasMoreFeedback = nextPage.hasMore;
        drawFeedback();
      } catch (err) {
        if (!disposed) showToast(translateError(err, 'Không tải thêm được danh sách góp ý.'));
      } finally {
        loadingMoreFeedback = false;
        if (!disposed) {
          loadMoreFbCtrl.update({
            hasMore: hasMoreFeedback,
            loading: false,
            shownCount: cachedFeedback.length,
            itemLabel: 'góp ý',
          });
        }
      }
    },
  });

  function populateFeedback() {
    const list = fbFilter
      ? cachedFeedback.filter((f) =>
          `${f.profiles?.display_name || ''} ${f.message || ''} ${f.kind || ''}`.toLowerCase().includes(fbFilter)
        )
      : cachedFeedback;

    if (!list.length) {
      fbHost.appendChild(
        renderStateBox(
          'empty',
          fbFilter ? 'Không có góp ý phù hợp từ khóa.' : 'Không có góp ý nào ở trạng thái này.',
          { inline: true }
        )
      );
    } else {
      list.forEach((f) =>
        fbHost.appendChild(
          buildFeedbackCard(f, {
            sb,
            fbStatus,
            onReload: () => fbLoadCtrl.run({ status: fbStatus }),
          })
        )
      );
    }

    loadMoreFbCtrl.update({
      hasMore: hasMoreFeedback,
      loading: loadingMoreFeedback,
      shownCount: cachedFeedback.length,
      itemLabel: 'góp ý',
    });
  }

  function drawFeedback() {
    clearEl(fbHost);
    populateFeedback();
  }

  const fbLoadCtrl = createAsyncTabController({
    container: fbHost,
    loadingText: 'Đang tải danh sách góp ý...',
    errorTitle: 'Không tải được danh sách góp ý',
    onLoad: async ({ args }) => {
      const targetStatus = args?.status ?? fbStatus;
      loadMoreFbCtrl.update({ hasMore: false, loading: false });
      const firstPage = await fetchFeedbackPage(targetStatus, 0);
      return { status: targetStatus, firstPage };
    },
    onRender: ({ firstPage }) => {
      cachedFeedback = firstPage.rows;
      hasMoreFeedback = firstPage.hasMore;
      loadingMoreFeedback = false;
      drawFeedback();
    },
    onError: () => {
      loadMoreFbCtrl.update({ hasMore: false, loading: false });
      return false;
    },
  });

  ws.setTopBar({
    title: 'Góp ý và báo lỗi người dùng',
    searchPlaceholder: 'Tìm góp ý, báo lỗi theo nội dung hoặc người gửi...',
    debounceMs: 120,
    onSearch: (q) => {
      fbFilter = String(q || '').trim().toLowerCase();
      drawFeedback();
    },
  });

  const initLoadCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải góp ý và báo lỗi...',
    errorTitle: 'Không tải được mục góp ý và báo lỗi',
    onLoad: async () => {
      const [fbResult, repRpcRes] = await Promise.all([
        fetchFeedbackPage(fbStatus, 0)
          .then((page) => ({ page, error: null }))
          .catch((error) => ({ page: null, error })),
        sb.rpc('list_reports', { p_status: 'open', p_school: null, p_class: null }),
      ]);
      return { fbResult, repRpcRes };
    },
    onRender: ({ fbResult, repRpcRes }) => {
      clearEl(bodyHost);
      fbStatusTabs?.destroy?.();
      repDestroy?.();

      const initialReportsData =
        !repRpcRes.error && Array.isArray(repRpcRes.data)
          ? { rows: repRpcRes.data, usedRpc: true, needsMigration: false }
          : null;

      fbStatusTabs = createSlidingTabs({
        ariaLabel: 'Trạng thái góp ý',
        activeKey: fbStatus,
        items: [
          { key: 'open', label: 'Đang chờ' },
          { key: 'resolved', label: 'Đã xử lý' },
          { key: 'dismissed', label: 'Không xử lý' },
        ],
        onChange: (key) => {
          fbStatus = key;
          cachedFeedback = [];
          hasMoreFeedback = false;
          loadingMoreFeedback = false;
          fbLoadCtrl.run({ status: fbStatus });
        },
      });

      bodyHost.append(
        h('h3', { className: 'kv-app-card-title' }, 'Góp ý từ người dùng'),
        h('div', null, fbStatusTabs.element),
        fbHost,
        loadMoreFbCtrl.element,
        h('h3', { className: 'kv-app-card-title', style: { marginTop: '16px' } }, 'Báo lỗi câu hỏi và bài viết'),
        repHost
      );

      clearEl(fbHost);
      if (fbResult.error) {
        cachedFeedback = [];
        hasMoreFeedback = false;
        loadMoreFbCtrl.update({ hasMore: false, loading: false });
        fbHost.appendChild(
          renderTabErrorBox({
            title: 'Không tải được danh sách góp ý',
            message: translateError(fbResult.error),
            onRetry: () => fbLoadCtrl.run({ status: fbStatus }),
          })
        );
      } else {
        cachedFeedback = fbResult.page.rows;
        hasMoreFeedback = fbResult.page.hasMore;
        populateFeedback();
      }

      repDestroy = renderReportsPanel(repHost, {
        schoolId: null,
        classId: null,
        initialData: initialReportsData,
      });
    },
  });

  setSubCleanup?.(() => {
    disposed = true;
    initLoadCtrl.destroy();
    fbLoadCtrl.destroy();
    fbStatusTabs?.destroy?.();
    repDestroy?.();
  });

  await initLoadCtrl.run();
}
