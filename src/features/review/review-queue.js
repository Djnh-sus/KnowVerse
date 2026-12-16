// src/features/review/review-queue.js — Hàng đợi duyệt bài dùng chung (Giao cho tôi / Cả trường / Tất cả) + Xem trước + Duyệt/Từ chối/Đổi người duyệt.
import { getMe, fetchSchoolManagersWithProfiles } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { triggerPushOutbox } from '../../app/push-client.js';
import { renderDoc, renderOptionContent } from '../editor/doc.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { registerManageTab, setReviewBadgeCount, createManageWorkspace } from '../../ui/manage-shell.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const KIND_LABELS = {
  knowledge: 'Kiến thức',
  quiz: 'Bộ đề',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

const SCOPE_LABELS = {
  public: 'Cộng đồng',
  school: 'Trường',
  class: 'Lớp',
};

const REVIEW_QUEUE_TTL_MS = 45 * 1000;
const reviewQueueCache = createScopedCache('review-queue', {
  maxEntries: 8,
  ttlMs: REVIEW_QUEUE_TTL_MS,
});

function buildReviewQueueSignature(rows) {
  if (!Array.isArray(rows) || !rows.length) return '0';
  return `${rows.length}:${rows.map((r) => `${r.revision_id || r.id || ''}:${r.reviewer_id || ''}:${r.submitted_at || ''}`).join(',')}`;
}

function renderQuizReviewPreview(container, questions) {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const tfLetters = ['a', 'b', 'c', 'd'];

  if (!questions.length) {
    container.appendChild(renderStateBox('empty', 'Bộ đề chưa có câu hỏi nào.'));
    return;
  }

  questions.forEach((q, idx) => {
    const isInvalid = q.valid === false;
    const card = h('div', { className: `kv-q-card${isInvalid ? ' is-invalid' : ''}` });
    card.appendChild(
      h(
        'div',
        { className: 'kv-q-head' },
        h('span', { className: 'kv-chip' }, `Câu ${idx + 1} · ${String(q.qtype || '').toUpperCase()}`),
        isInvalid
          ? h('span', { className: 'kv-review-pill is-bad' }, 'Câu chưa hợp lệ')
          : h('span', { className: 'kv-review-pill is-ok' }, 'Hợp lệ')
      )
    );

    const stemBox = h('div', { className: 'kv-q-stem' });
    renderDoc(q.content, stemBox, { sb: window.KV_SB });
    card.appendChild(stemBox);

    if (q.qtype === 'mcq') {
      const opts = Array.isArray(q.options) ? q.options : [];
      const ansIdx = q.answer?.index;
      const optList = h('div', { className: 'kv-q-options' });
      opts.forEach((o, oIdx) => {
        const isCorrect = ansIdx === oIdx;
        const row = h('div', { className: `kv-q-opt-static${isCorrect ? ' is-correct' : ''}` });
        row.appendChild(h('strong', null, `${letters[oIdx] || oIdx + 1}.`));
        const body = h('div', { className: 'kv-q-opt-body' });
        renderOptionContent(o, body, { sb: window.KV_SB });
        row.appendChild(body);
        optList.appendChild(row);
      });
      card.appendChild(optList);
    } else if (q.qtype === 'tf') {
      const opts = Array.isArray(q.options) ? q.options : [];
      const vals = Array.isArray(q.answer?.values) ? q.answer.values : [];
      const optList = h('div', { className: 'kv-q-options' });
      opts.forEach((o, i) => {
        const ans = vals[i] === true ? 'Đúng' : vals[i] === false ? 'Sai' : 'Chưa đặt';
        const row = h('div', { className: 'kv-q-opt-static' });
        row.appendChild(h('strong', null, `${tfLetters[i] || i + 1})`));
        const body = h('div', { className: 'kv-q-opt-body' });
        renderOptionContent(o, body, { sb: window.KV_SB });
        row.append(body, h('span', { className: 'kv-chip', style: { flexShrink: 0 } }, `Đáp án: ${ans}`));
        optList.appendChild(row);
      });
      card.appendChild(optList);
    } else if (q.qtype === 'short') {
      const accepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted.join(' | ') : '(Trống)';
      card.appendChild(h('p', { className: 'kv-app-desc' }, `Đáp án chấp nhận: ${accepted}`));
    }

    if (q.explain) {
      const exp = h('div', { className: 'kv-q-explain' }, h('strong', null, 'Giải thích: '));
      const expBody = h('div', null);
      renderDoc(q.explain, expBody, { sb: window.KV_SB });
      exp.appendChild(expBody);
      card.appendChild(exp);
    }

    container.appendChild(card);
  });
}

async function openReassignDialog(item, onDone) {
  const sb = window.KV_SB;
  if (!sb) return;

  openOverlay({
    title: 'Đổi người duyệt bài',
    subtitle: item.title,
    size: 'narrow',
    renderBody(body, modal) {
      body.appendChild(renderStateBox('loading', 'Đang tải danh sách người có thể duyệt...'));

      (async () => {
        const candidates = new Map();
        const [subMgrRes, schoolSubRes, schoolMgrRes] = await Promise.all([
          item.subject_id
            ? sb
                .from('subject_managers')
                .select('user_id, profiles!subject_managers_user_id_fkey(display_name)')
                .eq('subject_id', item.subject_id)
            : Promise.resolve({ data: [] }),
          item.subject_id
            ? sb
                .from('school_subject_teachers')
                .select('teacher_id, profiles(display_name)')
                .eq('subject_id', item.subject_id)
            : Promise.resolve({ data: [] }),
          fetchSchoolManagersWithProfiles(sb, { limit: 50 }),
        ]);

        for (const r of subMgrRes.data || []) {
          if (r.user_id && r.user_id !== item.author_id) {
            candidates.set(r.user_id, `${r.profiles?.display_name || r.user_id} (Quản lý môn)`);
          }
        }
        for (const r of schoolSubRes.data || []) {
          if (r.teacher_id && r.teacher_id !== item.author_id && !candidates.has(r.teacher_id)) {
            candidates.set(r.teacher_id, `${r.profiles?.display_name || r.teacher_id} (GV bộ môn trường)`);
          }
        }
        for (const r of schoolMgrRes.data || []) {
          if (r.user_id && r.user_id !== item.author_id && !candidates.has(r.user_id)) {
            candidates.set(r.user_id, `${r.profiles?.display_name || r.user_id} (GV quản lý trường)`);
          }
        }

        clearEl(body);
        const sel = createCustomSelect({
          ariaLabel: 'Chọn người duyệt bài',
          value: item.reviewer_id || '',
          options: [
            { value: '', label: 'Không giao ai (chỉ Admin duyệt)' },
            ...Array.from(candidates.entries()).map(([uid, label]) => ({ value: uid, label })),
          ],
        });
        modal.onCleanup(() => sel.destroy());

        const saveBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary',
            onClick: async () => {
              saveBtn.disabled = true;
              try {
                const { error } = await sb.rpc('reassign_review', {
                  p_revision: item.revision_id,
                  p_reviewer: sel.value || null,
                });
                if (error) throw error;
                showToast('Đã chuyển người duyệt.');
                modal.close();
                onDone?.();
              } catch (err) {
                showToast(translateError(err));
                saveBtn.disabled = false;
              }
            },
          },
          'Lưu người duyệt'
        );

        body.appendChild(
          h(
            'div',
            { className: 'kv-app-stack' },
            h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Chọn người duyệt'), sel.element),
            h(
              'div',
              { className: 'kv-app-actions-end' },
              h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() }, 'Hủy'),
              saveBtn
            )
          )
        );
      })();
    },
  });
}

function openReviewDetailModal(item, { me, onReviewed }) {
  const sb = window.KV_SB;
  if (!sb) return;

  const canReassign = Boolean(me?.isAdmin || me?.canManageSchool);

  openOverlay({
    title: item.title || 'Xem trước bài chờ duyệt',
    subtitle: [
      KIND_LABELS[item.kind] || item.kind,
      item.subject_name,
      item.lesson_title || 'Chung của môn',
      `Tác giả: ${item.author_name || 'Ẩn danh'}`,
      SCOPE_LABELS[item.scope] || 'Cộng đồng',
    ]
      .filter(Boolean)
      .join(' · '),
    size: 'full',
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const previewHost = h('div', { className: 'kv-manage-detail-host' });
      scrollWrap.appendChild(previewHost);
      stage.appendChild(scrollWrap);

      const actionBar = h('div', { className: 'kv-reader-rating-bar' });
      body.append(stage, actionBar);

      let lenisCtrl = null;
      modal.onCleanup(() => lenisCtrl?.destroy?.());

      previewHost.appendChild(renderStateBox('loading', 'Đang tải nội dung bài gửi duyệt...'));

      (async () => {
        try {
          const { data: rev, error } = await sb
            .from('revisions')
            .select('id, title, body, validation, has_errors, rev_no')
            .eq('id', item.revision_id)
            .maybeSingle();
          if (error) throw error;
          if (!rev) throw new Error('not_found');

          clearEl(previewHost);

          if (item.is_edit) {
            previewHost.appendChild(
              h('div', { className: 'kv-banner-warn' }, `Đây là bản chỉnh sửa (v${rev.rev_no}) của bài đã duyệt trước đó.`)
            );
          }

          if (rev.has_errors) {
            const errs = Array.isArray(rev.validation)
              ? rev.validation.filter((v) => v.severity === 'error').map((v) => v.message)
              : [];
            previewHost.appendChild(
              h(
                'div',
                { className: 'kv-banner-err' },
                errs.length
                  ? `Bài có lỗi kiểm tra: ${errs.join(' · ')}`
                  : 'Bài đang có lỗi cần kiểm tra kỹ trước khi duyệt.'
              )
            );
          }

          if (item.kind === 'quiz') {
            const { data: qRows, error: qErr } = await sb
              .from('questions')
              .select('id, question_key, position, qtype, content, options, answer, explain, valid, hidden')
              .eq('revision_id', item.revision_id)
              .order('position', { ascending: true });
            if (qErr) throw qErr;
            renderQuizReviewPreview(previewHost, qRows || []);
          } else {
            const artBox = h('div', { className: 'kv-reader-article' });
            renderDoc(rev.body, artBox, { kind: item.kind, sb });
            previewHost.appendChild(artBox);
          }

          lenisCtrl = attachScopedLenis(scrollWrap, previewHost);
        } catch (err) {
          clearEl(previewHost);
          previewHost.appendChild(renderStateBox('error', translateError(err)));
        }
      })();

      const approveBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          onClick: async () => {
            approveBtn.disabled = true;
            rejectBtn.disabled = true;
            try {
              const { error } = await sb.rpc('review_revision', {
                p_revision: item.revision_id,
                p_approve: true,
                p_note: null,
              });
              if (error) throw error;
              triggerMailOutbox();
              triggerPushOutbox();
              showToast('Đã duyệt bài thành công!');
              modal.close();
              onReviewed?.();
            } catch (err) {
              showToast(translateError(err));
              approveBtn.disabled = false;
              rejectBtn.disabled = false;
            }
          },
        },
        'Duyệt bài'
      );

      const rejectBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-danger',
          onClick: () => {
            openConfirmDialog({
              title: 'Từ chối bài đóng góp',
              message: `Ghi rõ lý do để tác giả "${item.author_name || 'Thành viên'}" sửa và gửi lại:`,
              confirmText: 'Xác nhận từ chối',
              danger: true,
              inputLabel: 'Lý do từ chối (bắt buộc)',
              inputPlaceholder: 'Ví dụ: Sai công thức câu 3, thiếu dẫn chứng lý thuyết...',
              inputRequired: true,
              onConfirm: async (note) => {
                const { error } = await sb.rpc('review_revision', {
                  p_revision: item.revision_id,
                  p_approve: false,
                  p_note: note,
                });
                if (error) {
                  showToast(translateError(error));
                  return false;
                }
                triggerMailOutbox();
                triggerPushOutbox();
                showToast('Đã từ chối bài và gửi lý do tới tác giả.');
                modal.close();
                onReviewed?.();
                return true;
              },
            });
          },
        },
        'Từ chối'
      );

      const leftSide = h('div', { className: 'kv-pill-row' });
      if (canReassign) {
        leftSide.appendChild(
          h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => openReassignDialog(item, () => onReviewed?.()),
            },
            'Đổi người duyệt'
          )
        );
      }

      actionBar.append(leftSide, h('div', { className: 'kv-pill-row' }, rejectBtn, approveBtn));
    },
  });
}

export function renderReviewQueuePanel(
  container,
  {
    me = getMe(),
    lockedMode = null,
    fixedSchoolId = null,
    fixedClassId = null,
    goBack = null,
    onController = null,
  } = {}
) {
  const sb = window.KV_SB;
  clearEl(container);
  if (!sb || !me) {
    container.appendChild(renderStateBox('error', 'Bạn cần đăng nhập.'));
    return () => {};
  }

  const managedSchoolIds = Array.isArray(me.managedSchoolIds) ? me.managedSchoolIds : [];
  const schoolSubEntries = Array.isArray(me.schoolSubjectEntries) ? me.schoolSubjectEntries : [];
  const schoolRoleIds = Array.from(
    new Set([...managedSchoolIds, ...schoolSubEntries.map((e) => e.school_id).filter(Boolean)])
  );
  const hasSchoolLevel = schoolRoleIds.length > 0;

  const managedClsRaw = Array.isArray(me.managedClasses)
    ? me.managedClasses
    : (me.classes || []).filter((c) => c && (c.my_role === 'homeroom' || c.my_role === 'subject_teacher'));
  const uniqueManagedClasses = [];
  const seenCls = new Set();
  for (const c of managedClsRaw) {
    if (!c?.class_id || seenCls.has(c.class_id)) continue;
    seenCls.add(c.class_id);
    uniqueManagedClasses.push(c);
  }
  const hasClassLevel = uniqueManagedClasses.length > 0;

  const availTabs = [];
  if (me.isAdmin) availTabs.push({ key: 'all', label: 'Tất cả' });
  availTabs.push({ key: 'assigned', label: 'Được giao' });
  if (hasSchoolLevel) {
    const sLabel =
      schoolRoleIds.length === 1 && me.schoolName && me.schoolName.length <= 22
        ? me.schoolName
        : 'Trường';
    availTabs.push({ key: 'school', label: sLabel });
  }
  if (hasClassLevel) {
    const cLabel =
      uniqueManagedClasses.length === 1 && uniqueManagedClasses[0]?.name
        ? `Lớp ${uniqueManagedClasses[0].name}`
        : 'Lớp phụ trách';
    availTabs.push({ key: 'class', label: cLabel });
  }

  let mode =
    lockedMode ||
    (me.isAdmin ? 'all' : hasSchoolLevel ? 'school' : hasClassLevel ? 'class' : 'assigned');
  if (!lockedMode && !availTabs.some((t) => t.key === mode)) {
    mode = availTabs[0]?.key || 'assigned';
  }

  let selectedSchoolId = fixedSchoolId || schoolRoleIds[0] || me.schoolId || null;
  let selectedClassId = fixedClassId || uniqueManagedClasses[0]?.class_id || null;
  let schoolsList = [];
  let cachedRows = [];
  let searchQuery = '';
  let disposed = false;
  let filterSelectCtrl = null;
  let queueLoadSeq = 0;
  let lastQueueSig = '';

  function destroyFilterSelect() {
    filterSelectCtrl?.destroy?.();
    filterSelectCtrl = null;
  }

  let ws = null;
  let hostEl = container;
  if (!lockedMode) {
    ws = createManageWorkspace(container, {
      title: 'Duyệt bài',
      tabs: availTabs,
      activeTab: mode,
      onClose: goBack,
      onTabChange(key) {
        mode = key;
        syncTopBarTitle();
        loadQueue();
      },
    });
    hostEl = ws.bodyHost;
  }

  const schoolSelWrap = h('div', { className: 'kv-inline-form', hidden: true });
  const listHost = h('div', { className: 'kv-app-stack', style: { flex: '1' } });
  hostEl.append(schoolSelWrap, listHost);

  function syncTopBarTitle() {
    if (!ws) return;
    const clsObj = uniqueManagedClasses.find((c) => c.class_id === selectedClassId);
    const titleMap = {
      all: 'Tất cả bài chờ duyệt',
      assigned: 'Bài được giao cho bạn',
      school: me.schoolName ? `Bài chờ duyệt · ${me.schoolName}` : 'Bài chờ duyệt cấp Trường',
      class: clsObj?.name ? `Bài chờ duyệt · Lớp ${clsObj.name}` : 'Bài chờ duyệt cấp Lớp',
    };
    ws.setTopBar({
      title: titleMap[mode] || 'Hàng chờ duyệt',
      searchPlaceholder: 'Tìm bài chờ duyệt theo tiêu đề, tác giả, môn hoặc lớp...',
      searchValue: searchQuery,
      debounceMs: 120,
      onSearch: (q) => {
        searchQuery = String(q || '').trim().toLowerCase();
        drawRows();
      },
    });
  }

  if (ws) syncTopBarTitle();

  if (typeof onController === 'function') {
    onController({
      setSearchQuery(q) {
        searchQuery = String(q || '').trim().toLowerCase();
        drawRows();
      },
      reload: () => {
        reviewQueueCache.clear();
        return loadQueue({ force: true });
      },
    });
  }

  async function ensureSchoolsForPicker() {
    if (schoolsList.length || fixedSchoolId) return;
    if (schoolRoleIds.length > 0) {
      const { data } = await sb.from('schools').select('id, name').in('id', schoolRoleIds).order('name');
      schoolsList = data || [];
    } else if (me.isAdmin) {
      const { data } = await sb.from('schools').select('id, name').order('name').range(0, 99);
      schoolsList = data || [];
    }
    if (!selectedSchoolId && schoolsList[0]) {
      selectedSchoolId = schoolsList[0].id;
    }
  }

  const invalidateAndReload = () => {
    reviewQueueCache.clear();
    loadQueue({ force: true });
  };

  function drawRows() {
    clearEl(listHost);
    const rows = searchQuery
      ? cachedRows.filter((item) =>
          [
            item.title,
            item.author_name,
            item.subject_name,
            item.lesson_title,
            item.class_name,
            item.reviewer_name,
            KIND_LABELS[item.kind],
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(searchQuery)
        )
      : cachedRows;

    if (!rows.length) {
      listHost.appendChild(
        renderStateBox(
          'empty',
          searchQuery ? 'Không tìm thấy bài chờ duyệt khớp từ khóa.' : 'Không có nội dung chờ duyệt.'
        )
      );
      return;
    }

    rows.forEach((item) => {
      const openBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-row-btn',
          onClick: (e) => {
            e.stopPropagation();
            openReviewDetailModal(item, { me, onReviewed: invalidateAndReload });
          },
        },
        'Xem & duyệt'
      );

      listHost.appendChild(
        h(
          'div',
          { className: 'kv-contrib-card', onClick: () => openReviewDetailModal(item, { me, onReviewed: invalidateAndReload }) },
          h(
            'div',
            { className: 'kv-contrib-info' },
            h('h3', { className: 'kv-contrib-title' }, item.title || 'Chưa đặt tiêu đề'),
            h(
              'div',
              { className: 'kv-contrib-sub' },
              h('span', { className: 'kv-chip' }, KIND_LABELS[item.kind] || item.kind),
              h('span', { className: 'kv-chip' }, SCOPE_LABELS[item.scope] || 'Cộng đồng'),
              item.is_edit ? h('span', { className: 'kv-review-pill is-warn' }, 'Sửa bài đã duyệt') : null,
              item.has_errors ? h('span', { className: 'kv-review-pill is-bad' }, 'Có lỗi') : null,
              h(
                'span',
                null,
                [item.subject_name, item.lesson_title || 'Chung của môn'].filter(Boolean).join(' · ')
              ),
              item.author_id
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-author-inline',
                      onClick: (e) => {
                        e.stopPropagation();
                        openPublicProfileCard(item.author_id, item.author_name || 'Thành viên');
                      },
                    },
                    `Tác giả: ${item.author_name || 'Thành viên'}`
                  )
                : h('span', null, `Tác giả: ${item.author_name || 'Ẩn danh'}`),
              h(
                'span',
                null,
                [
                  item.class_name ? `Lớp ${item.class_name}` : '',
                  mode !== 'assigned' && item.reviewer_name ? `Giao: ${item.reviewer_name}` : '',
                  formatDateTime(item.submitted_at),
                ]
                  .filter(Boolean)
                  .join(' · ')
              )
            )
          ),
          h('div', { className: 'kv-contrib-right' }, openBtn)
        )
      );
    });
  }

  function buildQueueCacheKey() {
    const scopePart =
      mode === 'school'
        ? selectedSchoolId || ''
        : mode === 'class'
          ? selectedClassId || ''
          : '';
    return `${me.id}:${mode}:${scopePart}`;
  }

  async function mountFilterPickerIfNeeded() {
    destroyFilterSelect();
    clearEl(schoolSelWrap);
    schoolSelWrap.hidden = true;

    if (mode === 'school' && !fixedSchoolId) {
      await ensureSchoolsForPicker();
      if (disposed) return;
      if (schoolsList.length > 1) {
        schoolSelWrap.hidden = false;
        filterSelectCtrl = createCustomSelect({
          options: schoolsList.map((s) => ({ value: s.id, label: s.name })),
          value: selectedSchoolId || schoolsList[0]?.id || '',
          searchable: true,
          searchPlaceholder: 'Tìm trường...',
          ariaLabel: 'Chọn trường duyệt bài',
          style: { maxWidth: '300px' },
          onChange: (val) => {
            selectedSchoolId = val;
            syncTopBarTitle();
            loadQueue();
          },
        });
        schoolSelWrap.append(
          h('span', { className: 'kv-app-label', style: { margin: 0 } }, 'Trường:'),
          filterSelectCtrl.element
        );
      }
    } else if (mode === 'class' && !fixedClassId && uniqueManagedClasses.length > 1) {
      schoolSelWrap.hidden = false;
      filterSelectCtrl = createCustomSelect({
        options: uniqueManagedClasses.map((c) => ({
          value: c.class_id,
          label: `Lớp ${c.name} (Khối ${c.grade_id})`,
        })),
        value: selectedClassId || uniqueManagedClasses[0]?.class_id || '',
        searchable: true,
        searchPlaceholder: 'Tìm lớp...',
        ariaLabel: 'Chọn lớp duyệt bài',
        style: { maxWidth: '280px' },
        onChange: (val) => {
          selectedClassId = val;
          syncTopBarTitle();
          loadQueue();
        },
      });
      schoolSelWrap.append(
        h('span', { className: 'kv-app-label', style: { margin: 0 } }, 'Lớp:'),
        filterSelectCtrl.element
      );
    }
  }

  async function fetchQueueRows(activeMode, activeSchoolId, activeClassId) {
    const v2Params =
      activeMode === 'all'
        ? { p_all: true, p_school: null, p_class: null }
        : activeMode === 'school'
          ? { p_all: false, p_school: activeSchoolId, p_class: null }
          : activeMode === 'class'
            ? { p_all: false, p_school: null, p_class: activeClassId }
            : { p_all: false, p_school: null, p_class: null };

    let res = await sb.rpc('my_review_queue_v2', v2Params);
    if (res.error && isMissingSchemaError(res.error)) {
      const legacyParams =
        activeMode === 'all'
          ? { p_all: true, p_school: null }
          : activeMode === 'school'
            ? { p_all: false, p_school: activeSchoolId }
            : { p_all: false, p_school: null };
      res = await sb.rpc('my_review_queue', legacyParams);
    }
    if (res.error) throw res.error;

    let rows = Array.isArray(res.data) ? res.data : [];
    if (activeMode === 'class' && activeClassId && rows.length && rows[0]?.class_id === undefined) {
      const targetCls = uniqueManagedClasses.find((c) => c.class_id === activeClassId);
      if (targetCls?.name) {
        rows = rows.filter((r) => r.scope === 'class' && r.class_name === targetCls.name);
      }
    }

    return rows.sort(
      (a, b) => new Date(a.submitted_at || 0).getTime() - new Date(b.submitted_at || 0).getTime()
    );
  }

  async function loadQueue({ force = false, silent = false } = {}) {
    if (disposed) return;
    const seq = ++queueLoadSeq;
    const activeMode = mode;

    const has05b = await probeSchema05b(sb);
    if (disposed || seq !== queueLoadSeq) return;
    if (!has05b) {
      clearEl(listHost);
      listHost.appendChild(renderStateBox('empty', 'Hàng chờ duyệt hiện chưa mở trên máy chủ.'));
      return;
    }

    if (!silent) {
      await mountFilterPickerIfNeeded();
      if (disposed || seq !== queueLoadSeq) return;
    }

    const effectiveSchoolId = selectedSchoolId;
    const effectiveClassId = selectedClassId;
    const cacheKey = buildQueueCacheKey();
    if (!force) {
      const cached = reviewQueueCache.get(cacheKey);
      if (cached && Array.isArray(cached.value)) {
        cachedRows = cached.value;
        lastQueueSig = buildReviewQueueSignature(cachedRows);
        if (activeMode === 'assigned') {
          setReviewBadgeCount(cachedRows.length);
        }
        drawRows();
        if (cached.isStale) {
          reviewQueueCache
            .fetchDeduped(cacheKey, () => fetchQueueRows(activeMode, effectiveSchoolId, effectiveClassId))
            .then((fresh) => {
              if (disposed || seq !== queueLoadSeq || !Array.isArray(fresh)) return;
              if (activeMode === 'assigned') {
                setReviewBadgeCount(fresh.length);
              }
              const nextSig = buildReviewQueueSignature(fresh);
              if (nextSig !== lastQueueSig) {
                cachedRows = fresh;
                lastQueueSig = nextSig;
                drawRows();
              }
            })
            .catch(() => {});
        }
        return;
      }
    }

    if (!silent) {
      clearEl(listHost);
      listHost.appendChild(renderStateBox('loading', 'Đang tải hàng chờ duyệt...'));
    }

    try {
      const rows = force
        ? await fetchQueueRows(activeMode, effectiveSchoolId, effectiveClassId).then((r) => {
            reviewQueueCache.set(cacheKey, r);
            return r;
          })
        : await reviewQueueCache.fetchDeduped(cacheKey, () =>
            fetchQueueRows(activeMode, effectiveSchoolId, effectiveClassId)
          );
      if (disposed || seq !== queueLoadSeq) return;

      cachedRows = rows;
      lastQueueSig = buildReviewQueueSignature(rows);

      if (activeMode === 'assigned') {
        setReviewBadgeCount(cachedRows.length);
      }

      if (silent) {
        drawRows();
      } else {
        await swapLoadingToContent(listHost, () => {
          drawRows();
        });
      }
    } catch (err) {
      if (disposed || seq !== queueLoadSeq || silent) return;
      await swapLoadingToContent(listHost, () => {
        listHost.appendChild(renderStateBox('error', translateError(err)));
      });
    }
  }

  loadQueue();

  // Tự làm mới mỗi 60 giây & khi quay lại tab trình duyệt (dùng cache SWR 45s để tránh gọi thừa)
  const intervalId = setInterval(() => loadQueue({ silent: true }), 60000);
  const onVisChange = () => {
    if (document.visibilityState === 'visible') loadQueue({ silent: true });
  };
  document.addEventListener('visibilitychange', onVisChange);

  return () => {
    disposed = true;
    clearInterval(intervalId);
    document.removeEventListener('visibilitychange', onVisChange);
    destroyFilterSelect();
    ws?.destroy?.();
  };
}

export function initReviewFeature() {
  registerManageTab('review', (host, ctx) => renderReviewQueuePanel(host, { me: ctx.me, goBack: ctx.goBack }));
}
