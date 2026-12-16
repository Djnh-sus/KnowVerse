// src/features/review/review-queue.js — Hàng đợi duyệt bài dùng chung (Giao cho tôi / Cả trường / Tất cả) + Duyệt/Từ chối/Đổi người duyệt hàng loạt.
import { getMe } from '../../app/session.js';
import { createScopedCache } from '../../app/data-cache.js';
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { openPublicProfileCard } from '../content/reader-view.js';
import { getKindLabel, getScopeLabel } from '../shared/labels.js';
import { renderTabErrorBox } from '../../ui/async-tab-controller.js';
import { registerManageTab, setReviewBadgeCount, createManageWorkspace } from '../../ui/manage-shell.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openReviewDetailModal } from './review-queue/review-detail-modal.js';
import { createReviewBulkActions } from './review-queue/review-bulk-actions.js';

const REVIEW_QUEUE_TTL_MS = 45 * 1000;
const reviewQueueCache = createScopedCache('review-queue', {
  maxEntries: 8,
  ttlMs: REVIEW_QUEUE_TTL_MS,
});

function buildReviewQueueSignature(rows) {
  if (!Array.isArray(rows) || !rows.length) return '0';
  return `${rows.length}:${rows.map((r) => `${r.revision_id || r.id || ''}:${r.reviewer_id || ''}:${r.submitted_at || ''}`).join(',')}`;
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
  let visibleRows = [];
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
        bulkCtrl.clearSelection();
        syncTopBarTitle();
        loadQueue();
      },
    });
    hostEl = ws.bodyHost;
  }

  const invalidateAndReload = () => {
    reviewQueueCache.clear();
    loadQueue({ force: true });
  };

  const canReassign = Boolean(me?.isAdmin || me?.canManageSchool);
  const bulkCtrl = createReviewBulkActions({
    sb,
    canReassign,
    getVisibleRows: () => visibleRows,
    onReload: invalidateAndReload,
  });

  const schoolSelWrap = h('div', { className: 'kv-inline-form', hidden: true });
  const listHost = h('div', { className: 'kv-app-stack', style: { flex: '1' } });
  hostEl.append(schoolSelWrap, bulkCtrl.selectAllBar, bulkCtrl.bulkBar, listHost);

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
            getKindLabel(item.kind),
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase()
            .includes(searchQuery)
        )
      : cachedRows;

    visibleRows = rows;
    bulkCtrl.resetRowBindings(cachedRows);

    if (!rows.length) {
      bulkCtrl.syncUI();
      listHost.appendChild(
        renderStateBox(
          'empty',
          searchQuery ? 'Không tìm thấy bài chờ duyệt khớp từ khóa.' : 'Không có nội dung chờ duyệt.'
        )
      );
      return;
    }

    rows.forEach((item) => {
      const rowCheck = bulkCtrl.createRowCheckbox(item);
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
          {
            className: 'kv-contrib-card',
            onClick: () => openReviewDetailModal(item, { me, onReviewed: invalidateAndReload }),
          },
          h(
            'div',
            { className: 'kv-contrib-left' },
            rowCheck,
            h(
              'div',
              { className: 'kv-contrib-info' },
              h('h3', { className: 'kv-contrib-title' }, item.title || 'Chưa đặt tiêu đề'),
              h(
                'div',
                { className: 'kv-contrib-sub' },
                h('span', { className: 'kv-chip' }, getKindLabel(item.kind)),
                h('span', { className: 'kv-chip' }, getScopeLabel(item.scope || 'public', { long: true })),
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
            )
          ),
          h('div', { className: 'kv-contrib-right' }, openBtn)
        )
      );
    });

    bulkCtrl.syncUI();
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
            bulkCtrl.clearSelection();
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
          bulkCtrl.clearSelection();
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
      visibleRows = [];
      bulkCtrl.syncUI();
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
      visibleRows = [];
      bulkCtrl.syncUI();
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
      visibleRows = [];
      bulkCtrl.syncUI();
      await swapLoadingToContent(listHost, () => {
        listHost.appendChild(
          renderTabErrorBox({
            title: 'Không tải được hàng chờ duyệt',
            message: translateError(err),
            onRetry: () => loadQueue({ force: true }),
          })
        );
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
