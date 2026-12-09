// src/features/editor/my-posts.js — Màn "Bài của tôi" (theo dõi trạng thái, sửa, rút lại, sửa bài đã duyệt, xóa).
import { getMe } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { buildShareUrl, copyTextToClipboard } from '../../app/content-router.js';
import { openCreateContributionModal, openRevisionEditor, renderQuotaStrip } from './editor-modal.js';
import { callWithPasswordConfirm } from './confirm-action.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { createFlexHeadRow, createGroupedMetaLines } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const VIS_LABELS = {
  scope: 'Theo phạm vi',
  unlisted: 'Chia sẻ bằng mã',
  private: 'Chỉ mình tôi',
};

const STATUS_META = {
  draft: { label: 'Nháp', cls: '' },
  pending: { label: 'Chờ duyệt', cls: 'is-warn' },
  approved: { label: 'Đã duyệt', cls: 'is-ok' },
  rejected: { label: 'Bị từ chối', cls: 'is-bad' },
  superseded: { label: 'Đã thay mới', cls: '' },
};

const KIND_LABELS = {
  knowledge: 'Kiến thức',
  quiz: 'Bộ đề',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

async function queryMyContributions() {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me?.id) return [];

  let res = await sb
    .from('contributions')
    .select(
      'id, subject_id, lesson_id, kind, scope, state, visibility, access_code, published_revision_id, created_at, subjects!contributions_subject_id_fkey(name, grade_id), lessons(title, subjects(name, grade_id)), revisions!revisions_contribution_id_fkey(id, rev_no, status, title, review_note, submitted_at, reviewed_at, has_errors)'
    )
    .eq('author_id', me.id)
    .neq('state', 'deleted')
    .order('created_at', { ascending: false })
    .range(0, 99);

  if (res.error) {
    res = await sb
      .from('contributions')
      .select(
        'id, lesson_id, kind, state, published_revision_id, created_at, lessons(title, subjects(name, grade_id)), revisions!revisions_contribution_id_fkey(id, rev_no, status, title, review_note, submitted_at, reviewed_at, has_errors)'
      )
      .eq('author_id', me.id)
      .neq('state', 'deleted')
      .order('created_at', { ascending: false })
      .range(0, 99);
  }

  const { data, error } = res;
  if (error) throw error;
  return (data || []).map((row) => {
    const revs = Array.isArray(row.revisions)
      ? [...row.revisions].sort((a, b) => Number(b.rev_no || 0) - Number(a.rev_no || 0))
      : [];
    const latest = revs[0] || null;
    const status = latest?.status || (row.published_revision_id ? 'approved' : 'draft');
    const stMeta = STATUS_META[status] || { label: status, cls: '' };
    return {
      ...row,
      scope: row.scope || 'public',
      visibility: row.visibility || 'scope',
      access_code: row.access_code || null,
      revs,
      latest,
      title: latest?.title || 'Chưa đặt tiêu đề',
      status,
      statusLabel: row.state === 'hidden' ? 'Đang bị ẩn' : stMeta.label,
      statusClass: row.state === 'hidden' ? 'is-bad' : stMeta.cls,
      kindLabel: KIND_LABELS[row.kind] || row.kind,
      lessonTitle: row.lessons?.title || 'Chung của môn',
      subjectName: row.subjects?.name || row.lessons?.subjects?.name || '',
    };
  });
}

function openVisibilityModal(item, onUpdated) {
  const sb = window.KV_SB;
  if (!sb || !item?.id) return;

  let curVis = item.visibility || 'scope';
  let curCode = item.access_code || null;

  openOverlay({
    id: 'kvContribVisOverlay',
    title: 'Chia sẻ và quyền xem bài',
    subtitle: item.title,
    size: 'detail',
    renderBody(body, modal) {
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      body.appendChild(scrollWrap);

      let lenisCtrl = null;
      let pickerCleanup = null;
      modal.onCleanup(() => {
        lenisCtrl?.destroy?.();
        pickerCleanup?.();
      });

      const VIS_OPTS = [
        { key: 'scope', label: 'Theo phạm vi đã chọn', desc: 'Hiện trong danh sách bài của Cộng đồng, Trường hoặc Lớp sau khi duyệt' },
        { key: 'unlisted', label: 'Chia sẻ bằng mã', desc: 'Tạo mã 8 ký tự và danh sách người được phép xem riêng' },
        { key: 'private', label: 'Chỉ mình tôi', desc: 'Ẩn với người khác, chỉ mình bạn nhìn thấy bài này' },
      ];

      async function draw() {
        pickerCleanup?.();
        pickerCleanup = null;
        clearEl(host);

        const grid = h('div', { className: 'kv-radio-grid' });
        for (const opt of VIS_OPTS) {
          const active = curVis === opt.key;
          grid.appendChild(
            h(
              'div',
              {
                className: `kv-radio-card${active ? ' is-selected' : ''}`,
                role: 'radio',
                'aria-checked': String(active),
                tabindex: '0',
                onClick: async () => {
                  if (opt.key === curVis) return;
                  if (curVis === 'private' && opt.key !== 'private') {
                    const ok = await openConfirmDialog({
                      title: 'Chuyển bài riêng tư sang chế độ chia sẻ?',
                      message:
                        'Bài riêng tư chưa qua kiểm duyệt. Khi chuyển sang chế độ này, bài sẽ được gỡ công bố và chuyển về bản nháp để bạn gửi duyệt lại (trừ giáo viên/người được tin cậy ở phạm vi đó). Tiếp tục?',
                      confirmText: 'Tiếp tục chuyển',
                    });
                    if (!ok) return;
                  } else if (curVis === 'unlisted' && opt.key !== 'unlisted') {
                    const ok = await openConfirmDialog({
                      title: 'Tắt chia sẻ bằng mã?',
                      message:
                        'Khi rời chế độ "Chia sẻ bằng mã", mã chia sẻ hiện tại và danh sách người đã được cấp quyền xem sẽ bị xóa. Bạn chắc chắn muốn đổi?',
                      confirmText: 'Đổi chế độ',
                      danger: true,
                    });
                    if (!ok) return;
                  }
                  const wasPrivate = curVis === 'private';
                  try {
                    const { data: nextCode, error } = await sb.rpc('set_contribution_visibility', {
                      p_contribution: item.id,
                      p_visibility: opt.key,
                    });
                    if (error) throw error;
                    curVis = opt.key;
                    curCode = nextCode || null;
                    item.visibility = curVis;
                    item.access_code = curCode;
                    if (wasPrivate && curVis !== 'private') {
                      const { data: freshRow } = await sb
                        .from('contributions')
                        .select('published_revision_id, state')
                        .eq('id', item.id)
                        .maybeSingle();
                      if (freshRow) {
                        item.published_revision_id = freshRow.published_revision_id;
                        item.state = freshRow.state || item.state;
                      }
                    }
                    showToast(
                      wasPrivate && curVis !== 'private'
                        ? `Đã chuyển sang "${VIS_LABELS[curVis]}". Nếu bài chuyển về bản nháp, hãy gửi duyệt để công bố.`
                        : `Đã chuyển sang chế độ: ${VIS_LABELS[curVis]}.`
                    );
                    window.KV_ADAPTER?.invalidateDataCache?.();
                    window.KV_ADAPTER?.reload?.();
                    onUpdated?.();
                    draw();
                  } catch (err) {
                    showToast(translateError(err));
                  }
                },
              },
              h('strong', { style: { fontSize: '13.5px' } }, opt.label),
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, opt.desc)
            )
          );
        }

        host.appendChild(
          h('div', { className: 'kv-app-card kv-app-stack' }, h('h3', { className: 'kv-app-card-title' }, 'Chế độ hiển thị'), grid)
        );

        if (curVis === 'scope') {
          const isPublished = Boolean(item.published_revision_id) && item.state === 'active';
          const scopeHint =
            item.scope === 'class'
              ? 'Chỉ thành viên thuộc lớp này mới mở được liên kết.'
              : item.scope === 'school'
                ? 'Chỉ thành viên thuộc trường này mới mở được liên kết.'
                : 'Mọi tài khoản trên KnowVerse đều mở được liên kết này sau khi đăng nhập.';

          if (isPublished) {
            const publicUrl = buildShareUrl(item.kind, item.id);
            const urlInput = h('input', {
              type: 'text',
              className: 'kv-app-input',
              readOnly: true,
              value: publicUrl,
              'aria-label': 'Đường dẫn chia sẻ bài viết',
              onClick: () => urlInput.select(),
            });
            host.appendChild(
              h(
                'div',
                { className: 'kv-app-card kv-app-stack' },
                h('h3', { className: 'kv-app-card-title' }, 'Đường dẫn chia sẻ'),
                h(
                  'div',
                  { className: 'kv-inline-form' },
                  urlInput,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-primary is-sm',
                      onClick: async () => {
                        const ok = await copyTextToClipboard(publicUrl);
                        showToast(ok ? 'Đã sao chép đường dẫn chia sẻ.' : 'Không sao chép được liên kết. Vui lòng thử lại.');
                      },
                    },
                    'Sao chép link'
                  )
                ),
                h('p', { className: 'kv-app-meta', style: { margin: 0 } }, scopeHint)
              )
            );
          } else {
            host.appendChild(
              h(
                'div',
                { className: 'kv-app-card kv-app-stack' },
                h('h3', { className: 'kv-app-card-title' }, 'Đường dẫn chia sẻ'),
                h(
                  'p',
                  { className: 'kv-app-meta', style: { margin: 0 } },
                  'Bài cần được duyệt công bố trước khi người khác mở được liên kết.'
                )
              )
            );
          }
        }

        if (curVis === 'unlisted') {
          const shareUrl = curCode ? buildShareUrl(item.kind, item.id, { accessCode: curCode }) : '';
          host.appendChild(
            h(
              'div',
              { className: 'kv-app-card kv-app-stack' },
              h('h3', { className: 'kv-app-card-title' }, 'Mã và đường dẫn chia sẻ'),
              h(
                'div',
                { className: 'kv-inline-form', style: { justifyContent: 'space-between' } },
                h('span', { className: 'kv-chip', style: { fontSize: '14px', letterSpacing: '0.1em' } }, curCode || 'Chưa có mã'),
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
                  shareUrl
                    ? h(
                        'button',
                        {
                          type: 'button',
                          className: 'kv-app-btn is-primary is-sm',
                          onClick: async () => {
                            const ok = await copyTextToClipboard(shareUrl);
                            showToast(ok ? 'Đã sao chép đường dẫn chia sẻ.' : 'Không sao chép được liên kết. Vui lòng thử lại.');
                          },
                        },
                        'Sao chép link'
                      )
                    : null,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-app-btn is-ghost is-sm',
                      onClick: async () => {
                        try {
                          const { data: freshCode, error } = await sb.rpc('contribution_regenerate_code', {
                            p_contribution: item.id,
                          });
                          if (error) throw error;
                          curCode = freshCode || null;
                          item.access_code = curCode;
                          showToast('Đã tạo mã chia sẻ mới.');
                          onUpdated?.();
                          draw();
                        } catch (err) {
                          showToast(translateError(err));
                        }
                      },
                    },
                    'Đổi mã mới'
                  )
                )
              )
            )
          );

          // Danh sách người xem bài unlisted
          const viewersCard = h('div', { className: 'kv-app-card kv-app-stack' });
          viewersCard.appendChild(h('h3', { className: 'kv-app-card-title' }, 'Người được phép xem'));

          const emailInp = h('input', {
            type: 'email',
            className: 'kv-app-input',
            placeholder: 'Nhập email để thêm người xem...',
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
                  draw();
                } catch (err) {
                  showToast(translateError(err));
                } finally {
                  addEmailBtn.disabled = false;
                }
              },
            },
            '+ Thêm bằng email'
          );

          const picker = createUserPicker({
            placeholder: 'Hoặc tìm theo tên tài khoản để thêm...',
            actionLabel: 'Thêm',
            onSelect: async (u) => {
              const { error } = await sb.rpc('contribution_add_viewer', {
                p_contribution: item.id,
                p_user: u.id,
              });
              if (error) showToast(translateError(error));
              else {
                showToast(`Đã thêm ${u.display_name}.`);
                draw();
              }
            },
          });
          pickerCleanup = () => picker.destroy();

          const vList = h('div', { className: 'kv-app-stack' });
          vList.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đang tải danh sách người xem...'));
          viewersCard.append(h('div', { className: 'kv-inline-form' }, emailInp, addEmailBtn), picker.element, vList);
          host.appendChild(viewersCard);

          const { data: viewers, error: vErr } = await sb.rpc('contribution_list_viewers', { p_contribution: item.id });
          clearEl(vList);
          if (vErr) {
            vList.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, translateError(vErr)));
          } else if (!viewers?.length) {
            vList.appendChild(h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa có người xem nào.'));
          } else {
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
                      `${v.via_code ? 'Vào bằng mã' : 'Được tác giả thêm'} · ${formatDateTime(v.added_at)}`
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
                          draw();
                        }
                      },
                    },
                    'Gỡ'
                  )
                )
              );
            });
          }
        }

        lenisCtrl?.destroy?.();
        lenisCtrl = attachScopedLenis(scrollWrap, host);
      }

      draw();
    },
  });
}

export async function fetchBriefList() {
  try {
    return await queryMyContributions();
  } catch {
    return [];
  }
}

/**
 * Dựng toàn bộ giao diện quản lý Bài đăng của bản thân vào một khung đích (giữ nguyên bố cục thẻ & bộ lọc cũ).
 * @param {HTMLElement} body
 * @param {object} modal
 * @param {string|null} [focusContributionId]
 * @param {{ embedded?: boolean }} [opts]
 */
export function renderMyPostsIntoHost(body, modal, focusContributionId = null, { embedded = false } = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me || !body) return;

  let activeFilter = 'all';
  clearEl(body);
  const quotaBar = h('div', { className: 'kv-quota-bar', hidden: true });

  const filterTabs = [
    { key: 'all', label: 'Tất cả' },
    { key: 'draft', label: 'Nháp' },
    { key: 'pending', label: 'Chờ duyệt' },
    { key: 'approved', label: 'Đã duyệt' },
    { key: 'rejected', label: 'Bị từ chối' },
  ];
  const subtabs = h('div', { className: 'kv-subtabs' });
  const openByCodeBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => window.KV_CONTENT?.openByCodeDialog?.(),
    },
    'Mở bằng mã'
  );
  const createBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => openCreateContributionModal({ onSubmitted: () => loadList() }),
    },
    '+ Tạo bài mới'
  );

  const toolbar = h(
    'div',
    { className: 'kv-lesson-toolbar' },
    subtabs,
    h('div', { className: 'kv-pill-row' }, openByCodeBtn, createBtn)
  );
  const stage = h('div', { className: embedded ? 'kv-app-stack' : 'kv-manage-stage' });
  const scrollWrap = embedded ? null : h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
  const listHost = h('div', { className: embedded ? 'kv-app-stack' : 'kv-manage-detail-host' });

  if (embedded) {
    stage.appendChild(listHost);
  } else {
    scrollWrap.appendChild(listHost);
    stage.appendChild(scrollWrap);
  }
  body.append(quotaBar, toolbar, stage);

  let allItems = [];
  let lenisCtrl = null;
  modal?.onCleanup?.(() => lenisCtrl?.destroy?.());

  function renderFilterButtons() {
        clearEl(subtabs);
        filterTabs.forEach((t) => {
          subtabs.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: `kv-subtab${activeFilter === t.key ? ' is-active' : ''}`,
                onClick: () => {
                  activeFilter = t.key;
                  renderFilterButtons();
                  renderRows();
                },
              },
              t.label
            )
          );
        });
      }

      function renderRows() {
        lenisCtrl?.destroy?.();
        clearEl(listHost);

        const filtered =
          activeFilter === 'all' ? allItems : allItems.filter((it) => it.status === activeFilter);

        if (!filtered.length) {
          listHost.appendChild(
            renderStateBox(
              'empty',
              activeFilter === 'all' ? 'Bạn chưa có bài đăng nào.' : 'Không có bài nào ở trạng thái này.',
              activeFilter === 'all' ? { label: '+ Tạo bài mới', onClick: () => createBtn.click() } : null
            )
          );
          return;
        }

        filtered.forEach((item) => {
          const rev = item.latest;
          const actions = h('div', { className: 'kv-pill-row' });

          // Sửa bản nháp hoặc bản bị từ chối
          if (rev && (rev.status === 'draft' || rev.status === 'rejected')) {
            actions.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-primary is-sm',
                  onClick: () =>
                    openRevisionEditor({
                      contributionId: item.id,
                      revisionId: rev.id,
                      kind: item.kind,
                      title: rev.title,
                      subjectId: item.subject_id || null,
                      lessonId: item.lesson_id,
                      lessonTitle: item.lessonTitle,
                      subjectName: item.subjectName,
                      scope: item.scope || 'public',
                      visibility: item.visibility || 'scope',
                      accessCode: item.access_code || null,
                      onSaved: () => loadList(),
                      onSubmitted: () => loadList(),
                    }),
                },
                rev.status === 'rejected' ? 'Sửa & gửi lại' : 'Tiếp tục soạn'
              )
            );
          }

          // Rút lại bài đang chờ duyệt
          if (rev && rev.status === 'pending') {
            const wdBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: async () => {
                  wdBtn.disabled = true;
                  try {
                    const { error } = await sb.rpc('withdraw_revision', { p_revision: rev.id });
                    if (error) throw error;
                    showToast('Đã rút bài về bản nháp.');
                    loadList();
                  } catch (err) {
                    showToast(translateError(err));
                    wdBtn.disabled = false;
                  }
                },
              },
              'Rút lại'
            );
            actions.appendChild(wdBtn);
          }

          // Sửa bài đã duyệt (tạo revision mới trong khi bản cũ vẫn hiện)
          if (item.published_revision_id && rev?.status === 'approved') {
            const newRevBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: async () => {
                  newRevBtn.disabled = true;
                  try {
                    const { data: newRevId, error } = await sb.rpc('new_revision_from', {
                      p_contribution: item.id,
                    });
                    if (error) throw error;
                    showToast('Đã tạo bản nháp chỉnh sửa mới.');
                    loadList();
                    if (newRevId) {
                      openRevisionEditor({
                        contributionId: item.id,
                        revisionId: newRevId,
                        kind: item.kind,
                        title: item.title,
                        subjectId: item.subject_id || null,
                        lessonId: item.lesson_id,
                        lessonTitle: item.lessonTitle,
                        subjectName: item.subjectName,
                        scope: item.scope || 'public',
                        visibility: item.visibility || 'scope',
                        accessCode: item.access_code || null,
                        onSaved: () => loadList(),
                        onSubmitted: () => loadList(),
                      });
                    }
                  } catch (err) {
                    showToast(translateError(err));
                    newRevBtn.disabled = false;
                  }
                },
              },
              'Sửa bài đã duyệt'
            );
            actions.appendChild(newRevBtn);
          }

          // Nút chia sẻ & đổi quyền xem (06c)
          if (item.state === 'active') {
            actions.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: () => openVisibilityModal(item, () => loadList()),
                },
                item.visibility === 'unlisted' ? 'Chia sẻ (có mã)' : item.visibility === 'private' ? 'Riêng tư' : 'Chia sẻ'
              )
            );
          }

          // Xóa bài (cần xác nhận mật khẩu với tác giả, trừ bài private)
          const delBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-danger is-sm',
              onClick: () => {
                openConfirmDialog({
                  title: 'Xóa bài đóng góp?',
                  message:
                    item.visibility === 'private'
                      ? `Bạn chắc chắn muốn xóa bài riêng tư "${item.title}"?`
                      : `Bạn chắc chắn muốn xóa "${item.title}"? Thao tác này cần xác nhận mật khẩu.`,
                  confirmText: 'Xóa bài',
                  danger: true,
                  onConfirm: async () => {
                    const res = await callWithPasswordConfirm(() =>
                      sb.rpc('delete_contribution', { p_contribution: item.id })
                    );
                    if (res?.cancelled) return false;
                    if (res?.error) {
                      showToast(translateError(res.error));
                      return false;
                    }
                    showToast('Đã xóa bài.');
                    window.KnowVersePortal?.refreshAccountOverlay?.();
                    loadList();
                    return true;
                  },
                });
              },
            },
            'Xóa'
          );
          actions.appendChild(delBtn);

          const metaNode = createGroupedMetaLines([
            [item.kindLabel, item.subjectName, item.lessonTitle],
            [
              item.visibility && item.visibility !== 'scope' ? VIS_LABELS[item.visibility] : '',
              item.visibility === 'unlisted' && item.access_code ? `Mã: ${item.access_code}` : '',
              rev ? `Bản v${rev.rev_no}` : '',
              formatDateTime(item.created_at),
            ],
          ]);

          const cardHead = createFlexHeadRow({
            alignTop: true,
            multiAction: false,
            main: [
              h('h3', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, item.title),
              metaNode,
            ],
            right: h('span', { className: `kv-review-pill ${item.statusClass}` }, item.statusLabel),
          });

          const card = h(
            'div',
            {
              className: 'kv-app-card kv-app-stack',
              style: focusContributionId === item.id ? { borderColor: 'rgba(255,255,255,0.55)' } : null,
            },
            cardHead,
            rev?.status === 'rejected' && rev.review_note
              ? h('div', { className: 'kv-banner-err' }, `Lý do từ chối: ${rev.review_note}`)
              : null,
            actions
          );
          listHost.appendChild(card);
        });

        if (!embedded && scrollWrap) {
          lenisCtrl = attachScopedLenis(scrollWrap, listHost);
        }
      }

      async function loadList() {
        renderQuotaStrip(quotaBar);
        clearEl(listHost);
        listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài của tôi...'));
        try {
          allItems = await queryMyContributions();
          await swapLoadingToContent(listHost, () => {
            renderRows();
          });
        } catch (err) {
          clearEl(listHost);
          listHost.appendChild(renderStateBox('error', translateError(err)));
        }
      }

      renderFilterButtons();
      return loadList();
}

export function openMyPostsModal(focusContributionId = null) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) return;

  openOverlay({
    id: 'kvMyPostsOverlay',
    title: 'Bài của tôi',
    subtitle: 'Quản lý bản nháp, theo dõi trạng thái duyệt và sửa bài đã đăng',
    size: 'detail',
    renderBody(body, modal) {
      renderMyPostsIntoHost(body, modal, focusContributionId, { embedded: false });
    },
  });
}

export function initEditorFeature() {
  window.KV_EDITOR = {
    openCreate: openCreateContributionModal,
    openRevisionEditor,
  };
  window.KV_MY_POSTS = {
    openModal: openMyPostsModal,
    fetchBriefList,
  };
}
