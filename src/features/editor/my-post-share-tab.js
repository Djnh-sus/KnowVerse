// src/features/editor/my-post-share-tab.js — Tab "Hiển thị và chia sẻ" trong màn quản lý bài đăng cá nhân.
import { translateError } from '../../app/errors.js';
import { buildShareUrl, copyTextToClipboard } from '../../app/content-router.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { h, clearEl, formatDateTime } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const VISIBILITY_OPTIONS = [
  {
    key: 'scope',
    label: 'Công khai',
    desc: 'Hiển thị trong phạm vi đã chọn',
  },
  {
    key: 'unlisted',
    label: 'Không công khai',
    desc: 'Mở qua mã hoặc liên kết',
  },
  {
    key: 'private',
    label: 'Riêng tư',
    desc: 'Chỉ tác giả xem được',
  },
];

const VIS_SHORT = {
  scope: 'Công khai',
  unlisted: 'Không công khai',
  private: 'Riêng tư',
};

function getScopeHintText(item) {
  if (item.visibility === 'unlisted') return 'Chỉ người có mã chia sẻ hoặc được mời mới có thể xem.';
  if (item.scope === 'class') return 'Thành viên trong lớp có thể mở bằng mã hoặc liên kết.';
  if (item.scope === 'school') return 'Thành viên trong trường có thể mở bằng mã hoặc liên kết.';
  return 'Tài khoản đã đăng nhập có thể mở bằng mã hoặc liên kết.';
}

async function handleVisibilitySwitch({ sb, item, nextKey, onChanged }) {
  const prevKey = item.visibility || 'scope';
  if (nextKey === prevKey) return false;

  if (prevKey === 'private' && nextKey !== 'private') {
    const ok = await openConfirmDialog({
      title: 'Đổi sang chế độ chia sẻ?',
      message: 'Bài chưa duyệt có thể chuyển về bản nháp để duyệt lại.',
      confirmText: 'Chuyển chế độ',
    });
    if (!ok) return false;
  } else if (prevKey === 'unlisted' && nextKey !== 'unlisted') {
    const ok = await openConfirmDialog({
      title: 'Đổi khỏi Không công khai?',
      message: 'Danh sách người được mời riêng sẽ bị xóa.',
      confirmText: 'Đổi chế độ',
      danger: true,
    });
    if (!ok) return false;
  }

  try {
    const { data: nextCode, error } = await sb.rpc('set_contribution_visibility', {
      p_contribution: item.id,
      p_visibility: nextKey,
    });
    if (error) throw error;

    item.visibility = nextKey;
    item.access_code = nextCode || null;

    if (prevKey === 'private' && nextKey !== 'private') {
      const { data: freshRow } = await sb
        .from('contributions')
        .select('published_revision_id, state, revisions!revisions_contribution_id_fkey(id, rev_no, status, title, review_note)')
        .eq('id', item.id)
        .maybeSingle();
      if (freshRow) {
        item.published_revision_id = freshRow.published_revision_id;
        item.state = freshRow.state || item.state;
        const revs = Array.isArray(freshRow.revisions)
          ? [...freshRow.revisions].sort((a, b) => Number(b.rev_no || 0) - Number(a.rev_no || 0))
          : [];
        if (revs[0]) {
          item.latest = { ...(item.latest || {}), ...revs[0] };
          item.status = revs[0].status || (freshRow.published_revision_id ? 'approved' : 'draft');
          item.statusLabel =
            item.status === 'draft'
              ? 'Nháp'
              : item.status === 'pending'
                ? 'Chờ duyệt'
                : item.status === 'approved'
                  ? 'Đã duyệt'
                  : item.statusLabel;
          item.statusClass =
            item.status === 'approved' ? 'is-ok' : item.status === 'pending' ? 'is-warn' : '';
        }
      }
    }

    showToast(`Đã đổi chế độ sang ${VIS_SHORT[nextKey] || nextKey}.`);
    window.KV_ADAPTER?.invalidateDataCache?.();
    window.KV_ADAPTER?.reload?.();
    onChanged?.();
    return true;
  } catch (err) {
    showToast(translateError(err));
    return false;
  }
}

function buildVisibilitySelectorCard({ sb, item, onRedraw, onChanged }) {
  const grid = h('div', { className: 'kv-radio-grid' });
  const currentVis = item.visibility || 'scope';

  for (const opt of VISIBILITY_OPTIONS) {
    const active = currentVis === opt.key;
    const onPick = async () => {
      const changed = await handleVisibilitySwitch({ sb, item, nextKey: opt.key, onChanged });
      if (changed) onRedraw();
    };
    grid.appendChild(
      h(
        'div',
        {
          className: `kv-radio-card${active ? ' is-selected' : ''}`,
          role: 'radio',
          'aria-checked': String(active),
          tabindex: '0',
          onClick: onPick,
          onKeydown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onPick();
            }
          },
        },
        h('strong', { style: { fontSize: '13.5px' } }, opt.label),
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, opt.desc)
      )
    );
  }

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Chế độ hiển thị'),
    grid
  );
}

function buildShareCodeAndLinkCard({ sb, item, onRedraw, onChanged }) {
  const isPublished = Boolean(item.published_revision_id) && item.state === 'active';
  const curCode = item.access_code || '';
  const shareUrl = curCode
    ? buildShareUrl(item.kind, item.id, { accessCode: curCode })
    : buildShareUrl(item.kind, item.id);

  const urlInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    readOnly: true,
    value: shareUrl,
    'aria-label': 'Đường dẫn chia sẻ bài viết',
    onClick: () => urlInput.select(),
  });

  const regenBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: async () => {
        regenBtn.disabled = true;
        try {
          const { data: freshCode, error } = await sb.rpc('contribution_regenerate_code', {
            p_contribution: item.id,
          });
          if (error) throw error;
          item.access_code = freshCode || null;
          showToast('Đã tạo mã chia sẻ mới.');
          onChanged?.();
          onRedraw();
        } catch (err) {
          showToast(translateError(err));
          regenBtn.disabled = false;
        }
      },
    },
    'Đổi mã mới'
  );

  const codeRow = h(
    'div',
    { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
    h(
      'div',
      { className: 'kv-pill-row', style: { alignItems: 'center' } },
      h('span', { className: 'kv-app-label', style: { margin: 0 } }, 'Mã bài:'),
      h('span', { className: 'kv-chip', style: { fontSize: '14px', letterSpacing: '0.1em' } }, curCode || 'Chưa tạo')
    ),
    h(
      'div',
      { className: 'kv-pill-row' },
      curCode
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: async () => {
                const ok = await copyTextToClipboard(curCode);
                showToast(ok ? 'Đã sao chép mã bài.' : 'Không sao chép được mã bài.');
              },
            },
            'Sao chép mã'
          )
        : null,
      regenBtn
    )
  );

  const linkRow = h(
    'div',
    { className: 'kv-inline-form is-nowrap-desktop' },
    urlInput,
    h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        onClick: async () => {
          const ok = await copyTextToClipboard(shareUrl);
          showToast(ok ? 'Đã sao chép liên kết chia sẻ.' : 'Không sao chép được liên kết.');
        },
      },
      'Sao chép liên kết'
    )
  );

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Mã và liên kết'),
    !isPublished
      ? h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Cần duyệt công bố trước khi người khác mở được.')
      : null,
    codeRow,
    linkRow,
    h('p', { className: 'kv-app-meta', style: { margin: 0 } }, getScopeHintText(item))
  );
}

async function populateViewersList(vList, sb, item, onRedraw) {
  const { data: viewers, error } = await sb.rpc('contribution_list_viewers', { p_contribution: item.id });
  clearEl(vList);
  if (error) {
    vList.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, translateError(error)));
    return;
  }
  if (!viewers?.length) {
    vList.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa mời ai.'));
    return;
  }
  viewers.forEach((v) => {
    vList.appendChild(
      h(
        'div',
        { className: 'kv-compact-row' },
        h(
          'div',
          { style: { minWidth: 0, flex: 1 } },
          h('div', { className: 'kv-compact-title' }, v.display_name || v.user_id),
          h(
            'div',
            { className: 'kv-app-meta', style: { margin: 0 } },
            `${v.via_code ? 'Vào bằng mã' : 'Tác giả mời'} · ${formatDateTime(v.added_at)}`
          )
        ),
        h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-danger is-sm',
            onClick: async () => {
              const { error: rmErr } = await sb.rpc('contribution_remove_viewer', {
                p_contribution: item.id,
                p_user: v.user_id,
              });
              if (rmErr) showToast(translateError(rmErr));
              else {
                showToast('Đã gỡ quyền xem.');
                onRedraw();
              }
            },
          },
          'Gỡ'
        )
      )
    );
  });
}

function buildUnlistedViewersCard({ sb, item, onRedraw }) {
  const emailInp = h('input', {
    type: 'email',
    className: 'kv-app-input',
    placeholder: 'Nhập email để mời xem...',
  });
  const addEmailBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const email = emailInp.value.trim();
        if (!email) return;
        addEmailBtn.disabled = true;
        try {
          const { error } = await sb.rpc('contribution_add_viewer', {
            p_contribution: item.id,
            p_email: email,
          });
          if (error) throw error;
          emailInp.value = '';
          showToast('Đã thêm người xem.');
          onRedraw();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          addEmailBtn.disabled = false;
        }
      },
    },
    'Thêm email'
  );

  const picker = createUserPicker({
    placeholder: 'Hoặc tìm theo tên tài khoản...',
    actionLabel: 'Thêm',
    onSelect: async (u) => {
      const { error } = await sb.rpc('contribution_add_viewer', {
        p_contribution: item.id,
        p_user: u.id,
      });
      if (error) showToast(translateError(error));
      else {
        showToast(`Đã thêm ${u.display_name}.`);
        onRedraw();
      }
    },
  });

  const vList = h('div', { className: 'kv-app-stack' }, h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đang tải danh sách...'));
  populateViewersList(vList, sb, item, onRedraw);

  const card = h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h('h3', { className: 'kv-app-card-title' }, 'Người được mời'),
    h('div', { className: 'kv-inline-form is-nowrap-desktop' }, emailInp, addEmailBtn),
    picker.element,
    vList
  );

  return { card, cleanup: () => picker.destroy() };
}

/**
 * Dựng tab "Hiển thị và chia sẻ" cho 1 bài đăng cá nhân.
 * @param {{ sb: object, item: object, bodyHost: HTMLElement, ws: object, setSubCleanup: Function, onChanged?: Function }} ctx
 */
export function renderMyPostShareTab({ sb, item, bodyHost, setSubCleanup, onChanged }) {
  let pickerCleanup = null;

  const draw = () => {
    pickerCleanup?.();
    pickerCleanup = null;
    clearEl(bodyHost);

    bodyHost.appendChild(buildVisibilitySelectorCard({ sb, item, onRedraw: draw, onChanged }));

    if (item.visibility === 'scope' || item.visibility === 'unlisted') {
      bodyHost.appendChild(buildShareCodeAndLinkCard({ sb, item, onRedraw: draw, onChanged }));
    }

    if (item.visibility === 'unlisted') {
      const viewersBlock = buildUnlistedViewersCard({ sb, item, onRedraw: draw });
      pickerCleanup = viewersBlock.cleanup;
      bodyHost.appendChild(viewersBlock.card);
    }

    if (item.visibility === 'private') {
      bodyHost.appendChild(
        h(
          'div',
          { className: 'kv-app-card' },
          h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Bài đang ở chế độ riêng tư và không tạo mã chia sẻ.')
        )
      );
    }
  };

  setSubCleanup(() => {
    pickerCleanup?.();
    pickerCleanup = null;
  });

  draw();
}
