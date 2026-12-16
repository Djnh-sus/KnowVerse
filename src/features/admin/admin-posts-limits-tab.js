// src/features/admin/admin-posts-limits-tab.js — Các tab "Bài đã đăng", "Hạn mức" và "Góp ý & Báo cáo" của Admin.
import { translateError } from '../../app/errors.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { openContributionReader, openPublicProfileCard } from '../content/reader-view.js';
import { openQuizRunner } from '../content/quiz-runner.js';
import { callWithPasswordConfirm } from '../editor/confirm-action.js';
import { renderReportsPanel } from './reports-panel.js';
import { createSlidingTabs } from '../../ui/select.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const KIND_VI = {
  knowledge: 'Lý thuyết',
  quiz: 'Luyện tập',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

const SCOPE_VI = {
  public: 'Chung',
  school: 'Trường',
  class: 'Lớp',
};

const LIMIT_FIELDS = [
  { key: 'student_total', label: 'Tổng bài tối đa (Học sinh)', desc: 'Số bài đóng góp tổng cộng tối đa 1 HS được giữ', def: 30 },
  { key: 'student_pending', label: 'Bài chờ duyệt tối đa (Học sinh)', desc: 'Số bài đang chờ duyệt cùng lúc của 1 HS', def: 5 },
  { key: 'teacher_total', label: 'Tổng bài tối đa (Giáo viên)', desc: 'Số bài đóng góp tổng cộng tối đa 1 GV được giữ', def: 100 },
  { key: 'teacher_pending', label: 'Bài chờ duyệt tối đa (Giáo viên)', desc: 'Số bài đang chờ duyệt cùng lúc của 1 GV', def: 20 },
  { key: 'daily_submits', label: 'Lượt gửi duyệt / ngày', desc: 'Giới hạn số lần gửi duyệt trong 1 ngày (giờ VN)', def: 10 },
  { key: 'feedback_per_day', label: 'Lượt gửi góp ý / ngày', desc: 'Giới hạn số phản hồi mỗi tài khoản / ngày', def: 5 },
  { key: 'ai_student_per_day', label: 'Lượt chuyển đổi AI / ngày (HS)', desc: 'Số lượt học sinh dùng AI chuyển nội dung mỗi ngày', def: 20 },
  { key: 'ai_teacher_per_day', label: 'Lượt chuyển đổi AI / ngày (GV)', desc: 'Số lượt giáo viên dùng AI chuyển nội dung mỗi ngày', def: 100 },
];

function buildAdminAvatarBtn(userId, displayName, avatarPath) {
  return createMiniAvatar({
    userId,
    displayName,
    avatarPath,
    fallbackChar: 'T',
    onOpenProfile: openPublicProfileCard,
  });
}

function buildAdminPostRow(c, { sb, subNameMap, onReload }) {
  const revs = Array.isArray(c.revisions) ? c.revisions : [];
  const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
  const isHidden = c.state === 'hidden';
  const subId = c.subject_id || c.lessons?.subject_id || null;
  const subLabel = subNameMap.get(subId) || 'Môn học';
  const lesTitle = c.lessons?.title || 'Chung của môn';
  const authorName = c.profiles?.display_name || 'Thành viên';

  return h(
    'div',
    { className: 'kv-compact-row is-multi-action', style: { gap: '10px' } },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 0' } },
      buildAdminAvatarBtn(c.author_id, authorName, c.profiles?.avatar_path),
      h(
        'div',
        { style: { minWidth: 0, flex: 1 } },
        h('div', { className: 'kv-compact-title' }, pub?.title || 'Chưa đặt tiêu đề'),
        h(
          'div',
          { className: 'kv-app-meta', style: { margin: 0 } },
          [
            SCOPE_VI[c.scope] || c.scope,
            KIND_VI[c.kind] || c.kind,
            subLabel,
            authorName,
            isHidden ? 'Đang ẩn' : 'Đang hiện',
          ]
            .filter(Boolean)
            .join(' · ')
        )
      )
    ),
    h(
      'div',
      { className: 'kv-pill-row' },
      pub?.id
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: () => {
                if (c.kind === 'quiz') {
                  openQuizRunner({
                    title: pub.title || 'Bộ đề',
                    subjectId: subId || null,
                    subjectName: subLabel.replace(/\s*\(K\d+\)$/, ''),
                    lessonTitle: lesTitle,
                    lessonId: c.lesson_id,
                    mode: 'set',
                    contributionId: c.id,
                    revisionId: pub.id,
                  });
                } else {
                  openContributionReader(
                    {
                      contribution_id: c.id,
                      revision_id: pub.id,
                      title: pub.title,
                      kind: c.kind,
                      author_id: c.author_id,
                    },
                    {
                      subjectId: subId,
                      subjectName: subLabel.replace(/\s*\(K\d+\)$/, ''),
                      lessonTitle: lesTitle,
                      kind: c.kind,
                      onModerated: onReload,
                    }
                  );
                }
              },
            },
            'Mở xem'
          )
        : null,
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: async () => {
            const { error: sErr } = await sb.rpc('set_contribution_state', {
              p_contribution: c.id,
              p_state: isHidden ? 'active' : 'hidden',
            });
            if (sErr) showToast(translateError(sErr));
            else {
              showToast(isHidden ? 'Đã hiện lại bài viết.' : 'Đã ẩn bài viết.');
              onReload();
            }
          },
        },
        isHidden ? 'Hiện' : 'Ẩn'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-danger is-sm',
          onClick: () => {
            openConfirmDialog({
              title: 'Xóa bài viết?',
              message: `Xóa "${pub?.title || 'bài viết này'}" khỏi hệ thống?`,
              confirmText: 'Xóa bài',
              danger: true,
              onConfirm: async () => {
                const res = await callWithPasswordConfirm(() =>
                  sb.rpc('delete_contribution', { p_contribution: c.id })
                );
                if (res?.cancelled) return false;
                if (res?.error) {
                  showToast(translateError(res.error));
                  return false;
                }
                showToast('Đã xóa bài viết.');
                onReload();
                return true;
              },
            });
          },
        },
        'Xóa'
      )
    )
  );
}

export async function renderAdminPostsTab({ sb, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);
  let scopeFilter = 'all';
  let queryText = '';
  let cachedRows = [];
  let subNameMap = new Map();

  const listHost = h('div', { className: 'kv-app-stack' });

  function populateAdminPosts() {
    const filtered = cachedRows.filter((c) => {
      if (scopeFilter !== 'all' && c.scope !== scopeFilter) return false;
      if (queryText) {
        const revs = Array.isArray(c.revisions) ? c.revisions : [];
        const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
        const sName = subNameMap.get(c.subject_id || c.lessons?.subject_id) || '';
        const hay = `${pub?.title || ''} ${sName} ${c.profiles?.display_name || ''} ${c.kind || ''}`.toLowerCase();
        if (!hay.includes(queryText)) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listHost.appendChild(
        renderStateBox('empty', queryText ? 'Không tìm thấy bài đăng nào khớp từ khóa.' : 'Chưa có bài đăng nào ở phạm vi này.')
      );
      return;
    }

    filtered.forEach((c) => listHost.appendChild(buildAdminPostRow(c, { sb, subNameMap, onReload: loadAdminPosts })));
  }

  function drawAdminPosts() {
    clearEl(listHost);
    populateAdminPosts();
  }

  async function loadAdminPosts() {
    clearEl(listHost);
    listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài đã đăng...'));
    const [subRes, contribRes] = await Promise.all([
      sb.from('subjects').select('id, name, grade_id'),
      sb
        .from('contributions')
        .select(
          'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
        )
        .neq('state', 'deleted')
        .order('created_at', { ascending: false })
        .range(0, 99),
    ]);
    if (contribRes.error) {
      clearEl(listHost);
      listHost.appendChild(renderStateBox('error', translateError(contribRes.error)));
      return;
    }
    subNameMap = new Map((subRes.data || []).map((s) => [s.id, `${s.name} (K${s.grade_id})`]));
    cachedRows = contribRes.data || [];
    await swapLoadingToContent(listHost, () => populateAdminPosts());
  }

  const scopeTabs = createSlidingTabs({
    ariaLabel: 'Lọc phạm vi bài đã đăng',
    activeKey: scopeFilter,
    items: [
      { key: 'all', label: 'Tất cả phạm vi' },
      { key: 'public', label: 'Chung' },
      { key: 'school', label: 'Trường' },
      { key: 'class', label: 'Lớp' },
    ],
    onChange: (key) => {
      scopeFilter = key;
      drawAdminPosts();
    },
  });
  setSubCleanup(() => scopeTabs.destroy());

  bodyHost.append(h('div', null, scopeTabs.element), listHost);
  ws.setTopBar({
    title: 'Bài đã đăng toàn hệ thống',
    searchPlaceholder: 'Tìm bài theo tiêu đề, môn học hoặc tác giả...',
    debounceMs: 120,
    onSearch: (q) => {
      queryText = String(q || '').trim().toLowerCase();
      drawAdminPosts();
    },
  });

  await loadAdminPosts();
}

export async function renderAdminLimitsTab({ sb, bodyHost, ws }) {
  clearEl(bodyHost);
  ws.setTopBar({ title: 'Cấu hình hạn mức hệ thống' });
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải cấu hình hạn mức...'));

  const { data, error } = await sb.from('app_settings').select('key, value').eq('key', 'limits').maybeSingle();
  if (error) {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('error', translateError(error)));
    return;
  }

  const current = (data && typeof data.value === 'object' && data.value) || {};
  const inputs = new Map();
  const form = h('form', { className: 'kv-app-card kv-app-stack' });

  LIMIT_FIELDS.forEach((f) => {
    const inp = h('input', {
      type: 'number',
      className: 'kv-app-input',
      min: 0,
      max: 9999,
      value: String(current[f.key] ?? f.def),
      style: { width: '96px', maxWidth: '108px', flexShrink: 0 },
    });
    inputs.set(f.key, inp);
    form.appendChild(
      h(
        'div',
        { className: 'kv-setting-row' },
        h(
          'div',
          { className: 'kv-setting-meta' },
          h('h4', { className: 'kv-setting-name' }, f.label),
          h('p', { className: 'kv-setting-desc' }, f.desc)
        ),
        inp
      )
    );
  });

  const saveBtn = h('button', { type: 'submit', className: 'kv-app-btn is-primary' }, 'Lưu hạn mức');
  form.appendChild(h('div', { className: 'kv-app-actions-end' }, saveBtn));

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {};
    for (const f of LIMIT_FIELDS) {
      const val = Number(inputs.get(f.key).value);
      if (!Number.isInteger(val) || val < 0 || val > 9999) {
        showToast(`Giá trị "${f.label}" phải là số nguyên từ 0 đến 9999.`);
        inputs.get(f.key).focus();
        return;
      }
      payload[f.key] = val;
    }
    saveBtn.disabled = true;
    try {
      const { error: sErr } = await sb.rpc('admin_set_limits', { p_limits: payload });
      if (sErr) throw sErr;
      showToast('Đã cập nhật hạn mức hệ thống.');
    } catch (err) {
      showToast(translateError(err));
    } finally {
      saveBtn.disabled = false;
    }
  });

  const mailStatusEl = h(
    'p',
    { className: 'kv-app-meta', style: { margin: 0 } },
    'Gửi tự động khi có bài gửi duyệt hoặc có kết quả duyệt.'
  );
  const flushMailBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: async () => {
        flushMailBtn.disabled = true;
        mailStatusEl.textContent = 'Đang xử lý hàng đợi email...';
        try {
          const res = await triggerMailOutbox({ force: true });
          if (!res?.ok) {
            const msg =
              res?.error === 'server_misconfigured'
                ? 'Thiếu cấu hình SUPABASE_SERVICE_ROLE_KEY hoặc SMTP/RESEND trên máy chủ.'
                : `Không gửi được email (${res?.error || 'lỗi kết nối'}).`;
            mailStatusEl.textContent = msg;
            showToast(msg, 4200);
            return;
          }
          const sent = Number(res.sent || 0);
          const failed = Number(res.failed || 0);
          const skipped = Number(res.skipped || 0);
          const summary =
            sent > 0 || failed > 0
              ? `Đã gửi ${sent} email, lỗi ${failed}, bỏ qua ${skipped}.`
              : 'Hàng đợi hiện không có email chờ gửi.';
          mailStatusEl.textContent = summary;
          showToast(summary, 3600);
        } finally {
          flushMailBtn.disabled = false;
        }
      },
    },
    'Gửi hàng đợi email'
  );

  const mailCard = h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-setting-row' },
      h(
        'div',
        { className: 'kv-setting-meta' },
        h('h4', { className: 'kv-setting-name' }, 'Hàng đợi email duyệt bài'),
        mailStatusEl
      ),
      flushMailBtn
    )
  );

  await swapLoadingToContent(bodyHost, () => {
    bodyHost.append(form, mailCard);
  });
}

function buildFeedbackCard(f, { sb, fbStatus, onReload }) {
  const handleAction = (nextStatus, title) => {
    openConfirmDialog({
      title,
      message: `Góp ý của ${f.profiles?.display_name || 'Thành viên'}: "${f.message.slice(0, 120)}"`,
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
        h('strong', null, `${f.profiles?.display_name || 'Người dùng'} · ${f.kind}`)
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

  const fbHost = h('div', { className: 'kv-app-stack' });
  const repHost = h('div', { className: 'kv-app-stack' });

  function populateFeedback() {
    const list = fbFilter
      ? cachedFeedback.filter((f) =>
          `${f.profiles?.display_name || ''} ${f.message || ''} ${f.kind || ''}`.toLowerCase().includes(fbFilter)
        )
      : cachedFeedback;

    if (!list.length) {
      fbHost.appendChild(
        renderStateBox('empty', fbFilter ? 'Không có góp ý phù hợp từ khóa.' : 'Không có góp ý nào ở trạng thái này.', {
          inline: true,
        })
      );
      return;
    }

    list.forEach((f) => fbHost.appendChild(buildFeedbackCard(f, { sb, fbStatus, onReload: loadFeedback })));
  }

  async function loadFeedback() {
    clearEl(fbHost);
    fbHost.appendChild(renderStateBox('loading', 'Đang tải danh sách góp ý...'));
    try {
      const { data, error } = await sb
        .from('feedback')
        .select('id, user_id, kind, message, page, status, admin_note, created_at, profiles!feedback_user_id_fkey(display_name, avatar_path)')
        .eq('status', fbStatus)
        .order('created_at', { ascending: false })
        .range(0, 49);
      if (error) throw error;
      cachedFeedback = data || [];
      await swapLoadingToContent(fbHost, () => populateFeedback());
    } catch (err) {
      clearEl(fbHost);
      fbHost.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  ws.setTopBar({
    title: 'Góp ý và báo lỗi người dùng',
    searchPlaceholder: 'Tìm góp ý, báo lỗi theo nội dung hoặc người gửi...',
    debounceMs: 120,
    onSearch: (q) => {
      fbFilter = String(q || '').trim().toLowerCase();
      clearEl(fbHost);
      populateFeedback();
    },
  });

  let cancelled = false;
  let repDestroy = null;
  let fbStatusTabs = null;

  setSubCleanup(() => {
    cancelled = true;
    fbStatusTabs?.destroy?.();
    repDestroy?.();
  });

  clearEl(bodyHost);
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải góp ý và báo lỗi...'));

  (async () => {
    try {
      const [fbRes, repRpcRes] = await Promise.all([
        sb
          .from('feedback')
          .select('id, user_id, kind, message, page, status, admin_note, created_at, profiles!feedback_user_id_fkey(display_name, avatar_path)')
          .eq('status', fbStatus)
          .order('created_at', { ascending: false })
          .range(0, 49),
        sb.rpc('list_reports', { p_status: 'open', p_school: null, p_class: null }),
      ]);
      if (cancelled) return;

      cachedFeedback = fbRes.error ? [] : fbRes.data || [];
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
          loadFeedback();
        },
      });

      await swapLoadingToContent(bodyHost, () => {
        if (cancelled) return;
        bodyHost.append(
          h('h3', { className: 'kv-app-card-title' }, 'Góp ý từ người dùng'),
          h('div', null, fbStatusTabs.element),
          fbHost,
          h('h3', { className: 'kv-app-card-title', style: { marginTop: '16px' } }, 'Báo lỗi câu hỏi và bài viết'),
          repHost
        );

        clearEl(fbHost);
        if (fbRes.error) {
          fbHost.appendChild(renderStateBox('error', translateError(fbRes.error)));
        } else {
          populateFeedback();
        }
        repDestroy = renderReportsPanel(repHost, {
          schoolId: null,
          classId: null,
          initialData: initialReportsData,
        });
      });
    } catch (err) {
      if (cancelled) return;
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được mục góp ý và báo lỗi.')));
    }
  })();
}
