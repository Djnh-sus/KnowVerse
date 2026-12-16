// src/features/settings/feedback-dialog.js — Hộp thoại Góp ý & Báo lỗi: gửi phản hồi tới quản trị viên và xem lại các góp ý đã gửi.
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const FEEDBACK_MAX_LENGTH = 2000;

/**
 * Quay lại hộp Cài đặt (nhóm Góp ý) sau khi đóng nếu đang mở từ modal cũ thay vì trang Cá nhân.
 */
function returnToSettings(expandGroup) {
  if (window.KV_SHELL?.getActivePageId?.() === 'profile') return;
  window.KnowVersePortal?.openSettingsModal?.({ expandGroup });
}

const FB_STATUS_LABELS = {
  open: { label: 'Đang chờ', cls: 'is-warn' },
  resolved: { label: 'Đã xử lý', cls: 'is-ok' },
  dismissed: { label: 'Không xử lý', cls: '' },
};

const FB_KIND_LABELS = {
  bug: 'Báo lỗi',
  idea: 'Góp ý',
  other: 'Khác',
};

/**
 * Mô tả trang người dùng đang xem để đính kèm vào góp ý.
 * @returns {string}
 */
function currentPageDescriptor() {
  const mode = window.KnowVersePortal?.currentMode || 'portal';
  const hash = window.location.hash || '';
  return `${mode}${hash ? ` ${hash}` : ''}`.slice(0, 200);
}

/**
 * Dựng một thẻ góp ý đã gửi (loại, thời gian, trạng thái, nội dung và phản hồi của quản trị viên).
 * @param {object} f
 * @returns {HTMLElement}
 */
function buildFeedbackItem(f) {
  const st = FB_STATUS_LABELS[f.status] || { label: f.status, cls: '' };
  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head' },
      h('span', { className: 'kv-chip' }, `${FB_KIND_LABELS[f.kind] || f.kind} · ${formatDateTime(f.created_at)}`),
      h('span', { className: `kv-review-pill ${st.cls}` }, st.label)
    ),
    h('p', { className: 'kv-app-desc' }, f.message),
    f.admin_note ? h('div', { className: 'kv-banner-ok' }, `Phản hồi từ quản trị viên: ${f.admin_note}`) : null
  );
}

/**
 * Nạp và vẽ danh sách góp ý đã gửi của người dùng vào khung chứa.
 * @param {object} sb
 * @param {string} userId
 * @param {HTMLElement} listHost
 */
async function loadMyFeedback(sb, userId, listHost) {
  clearEl(listHost);
  listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách góp ý...'));
  const { data, error } = await sb
    .from('feedback')
    .select('id, kind, message, page, status, admin_note, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .range(0, 29);

  if (error) {
    clearEl(listHost);
    listHost.appendChild(renderStateBox('error', translateError(error)));
    return;
  }
  const rows = data || [];
  await swapLoadingToContent(listHost, () => {
    if (!rows.length) {
      listHost.appendChild(renderStateBox('empty', 'Bạn chưa gửi góp ý nào.', { inline: true }));
      return;
    }
    rows.forEach((f) => listHost.appendChild(buildFeedbackItem(f)));
  });
}

/**
 * Dựng biểu mẫu soạn góp ý; mỗi lần gửi xong gọi onSent để làm mới danh sách.
 * @param {{ sb: object, getKind: () => string, kindTabs: { element: HTMLElement }, onSent: () => void }} deps
 * @returns {{ form: HTMLFormElement, msgArea: HTMLTextAreaElement }}
 */
function buildFeedbackForm({ sb, getKind, kindTabs, onSent }) {
  const msgArea = h('textarea', {
    className: 'kv-app-textarea',
    rows: 4,
    maxLength: FEEDBACK_MAX_LENGTH,
    placeholder: 'Ghi rõ chỗ bị lỗi hoặc điều bạn muốn đề xuất...',
  });
  const counter = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `0/${FEEDBACK_MAX_LENGTH}`);
  msgArea.addEventListener('input', () => {
    counter.textContent = `${msgArea.value.length}/${FEEDBACK_MAX_LENGTH}`;
  });

  const sendBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Gửi phản hồi');

  const form = h(
    'form',
    {
      className: 'kv-app-card kv-app-stack',
      onSubmit: async (e) => {
        e.preventDefault();
        const message = msgArea.value.trim();
        if (!message) {
          showToast('Hãy nhập nội dung góp ý.');
          msgArea.focus();
          return;
        }
        sendBtn.disabled = true;
        try {
          const { error } = await sb.rpc('submit_feedback', {
            p_kind: getKind(),
            p_message: message,
            p_page: currentPageDescriptor(),
          });
          if (error) throw error;
          msgArea.value = '';
          counter.textContent = `0/${FEEDBACK_MAX_LENGTH}`;
          showToast('Đã gửi phản hồi.');
          onSent();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          sendBtn.disabled = false;
        }
      },
    },
    h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Loại phản hồi'), kindTabs.element),
    h(
      'label',
      { className: 'kv-app-field' },
      h('div', { className: 'kv-q-head' }, h('span', { className: 'kv-app-label' }, 'Nội dung'), counter),
      msgArea
    ),
    h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa hỗ trợ đính kèm ảnh. Nếu báo lỗi, hãy mô tả rõ thao tác thực hiện.'),
    h('div', { className: 'kv-app-actions-end' }, sendBtn)
  );
  return { form, msgArea };
}

/**
 * Mở hộp thoại Góp ý & Báo lỗi.
 * @param {'compose'|'history'} [initialFocus] Đặt con trỏ vào ô soạn hoặc cuộn tới lịch sử góp ý.
 */
export function openFeedbackDialog(initialFocus = 'compose') {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id) {
    showToast('Bạn cần đăng nhập để gửi góp ý.');
    return;
  }

  let selectedKind = 'bug';

  openOverlay({
    id: 'kvFeedbackOverlay',
    title: 'Góp ý & Báo lỗi',
    subtitle: 'Nội dung sẽ được gửi thẳng tới quản trị viên KnowVerse',
    size: 'detail',
    onClose: () => returnToSettings('feedback'),
    renderBody(body, modal) {
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      body.appendChild(scrollWrap);

      const kindTabs = createSlidingTabs({
        items: [
          { key: 'bug', label: 'Báo lỗi' },
          { key: 'idea', label: 'Góp ý tính năng' },
          { key: 'other', label: 'Khác' },
        ],
        activeKey: selectedKind,
        ariaLabel: 'Loại phản hồi',
        onChange: (key) => {
          selectedKind = key;
        },
      });
      modal.onCleanup(() => kindTabs.destroy());

      const historyHeading = h('h3', { className: 'kv-app-card-title', style: { marginTop: '8px' } }, 'Góp ý đã gửi');
      const myListHost = h('div', { className: 'kv-app-stack' });
      const refreshList = () => loadMyFeedback(sb, me.id, myListHost);

      const { form, msgArea } = buildFeedbackForm({
        sb,
        getKind: () => selectedKind,
        kindTabs,
        onSent: refreshList,
      });
      host.append(form, historyHeading, myListHost);

      refreshList().then(() => {
        if (initialFocus === 'history' && historyHeading.isConnected) {
          historyHeading.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      if (initialFocus === 'compose') requestAnimationFrame(() => msgArea.focus());

      const lenisCtrl = attachScopedLenis(scrollWrap, host);
      modal.onCleanup(() => lenisCtrl?.destroy?.());
    },
  });
}
