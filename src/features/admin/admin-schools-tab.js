// src/features/admin/admin-schools-tab.js — Tab "Trường học" (danh sách trường có phân trang Tải thêm & quản lý chi tiết trường).
import { probeSchema05b } from '../../app/capabilities.js';
import { getMe, refreshSession, fetchSchoolManagersWithProfiles } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { createLoadMoreRow } from '../shared/contribution-row.js';
import {
  loadSchoolDetailMembersData,
  renderSchoolDetailMembersView,
} from './admin-schools/school-detail-members.js';
import {
  loadSchoolDetailSubjectsData,
  renderSchoolDetailSubjectsView,
} from './admin-schools/school-detail-subjects.js';
import {
  loadSchoolDetailClassesData,
  renderSchoolDetailClassesView,
} from './admin-schools/school-detail-classes.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import { createSlidingTabs, iconArrowLeft } from '../../ui/select.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { animateSubviewSwap } from '../../ui/list-rows.js';
import { h, clearEl, slugifyVi, renderStateBox } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import { showToast } from '../../ui/toast.js';

const SCHOOLS_PAGE_SIZE = 50;

function buildCreateSchoolDrawer(sb, onCreated) {
  const nameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Tên trường mới (VD: THPT Chuyên Lê Hồng Phong)',
  });
  const slugInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Mã slug (tự sinh)',
    style: { maxWidth: '190px' },
  });
  let slugTouched = false;
  nameInput.addEventListener('input', () => {
    if (!slugTouched) slugInput.value = slugifyVi(nameInput.value);
  });
  slugInput.addEventListener('input', () => {
    slugTouched = Boolean(slugInput.value.trim());
  });

  const addDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const toggleCreateBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        addDrawer.hidden = !addDrawer.hidden;
        toggleCreateBtn.textContent = addDrawer.hidden ? '+ Tạo trường học' : 'Đóng khung tạo';
        if (!addDrawer.hidden) requestAnimationFrame(() => nameInput.focus());
      },
    },
    '+ Tạo trường học'
  );

  const addSchoolBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const name = nameInput.value.trim();
        const slug = (slugInput.value.trim() || slugifyVi(name)).toLowerCase();
        if (!name || !slug) {
          showToast('Cần nhập tên và mã trường hợp lệ.');
          return;
        }
        addSchoolBtn.disabled = true;
        try {
          const { error } = await sb.rpc('admin_create_school', { p_name: name, p_slug: slug });
          if (error) throw error;
          nameInput.value = '';
          slugInput.value = '';
          slugTouched = false;
          addDrawer.hidden = true;
          toggleCreateBtn.textContent = '+ Tạo trường học';
          showToast(`Đã tạo trường ${name}.`);
          onCreated();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          addSchoolBtn.disabled = false;
        }
      },
    },
    'Lưu trường mới'
  );

  addDrawer.append(
    h('span', { className: 'kv-app-card-title' }, 'Tạo trường học mới'),
    h('div', { className: 'kv-inline-form' }, nameInput, slugInput, addSchoolBtn)
  );

  return { addDrawer, toggleCreateBtn };
}

function buildAdminSchoolCard(s, { sb, me, mgrs, pickers, onOpenDetail, onReload }) {
  const pickerHost = h('div', { hidden: true, style: { marginTop: '8px' } });
  let pickerCtrl = null;

  const toggleAddMgrBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        pickerHost.hidden = !pickerHost.hidden;
        if (!pickerHost.hidden && !pickerCtrl) {
          pickerCtrl = createUserPicker({
            preferSchoolId: s.id,
            placeholder: 'Tìm theo tên hoặc email để gán Quản lý trường...',
            actionLabel: 'Gán QL trường',
            onSelect: async (u) => {
              const { error } = await sb.rpc('admin_assign_school_manager', { p_school: s.id, p_user: u.id });
              if (error) {
                showToast(translateError(error));
                return;
              }
              showToast(`Đã gán ${u.display_name} làm Quản lý trường ${s.name}.`);
              if (u.id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
              onReload();
            },
          });
          pickers.push(pickerCtrl);
          pickerHost.appendChild(pickerCtrl.element);
        }
      },
    },
    '+ Thêm QL trường'
  );

  const detailBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => onOpenDetail(s),
    },
    'Quản lý chi tiết →'
  );

  const delSchoolBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: 'Xóa trường học?',
          message: `Xóa trường "${s.name}"? Chỉ xóa được khi trường chưa có lớp học và chưa có bài đóng góp.`,
          confirmText: 'Xóa trường',
          danger: true,
          onConfirm: async () => {
            const { error: dErr } = await sb.rpc('admin_delete_school', { p_school: s.id });
            if (dErr) {
              showToast(translateError(dErr));
              return false;
            }
            showToast(`Đã xóa trường ${s.name}.`);
            onReload();
            return true;
          },
        });
      },
    },
    'Xóa'
  );

  const mgrRow = h(
    'div',
    { className: 'kv-pill-row', style: { marginTop: '8px' } },
    mgrs.length
      ? mgrs.map((m) =>
          h(
            'span',
            { className: 'kv-role-chip', dataset: { roleKind: 'school_manager' } },
            `QL trường · ${m.profiles?.display_name || m.user_id} `,
            h(
              'button',
              {
                type: 'button',
                className: 'kv-author-inline',
                style: { marginLeft: '4px', textDecoration: 'none' },
                title: 'Gỡ quyền Quản lý trường',
                onClick: async () => {
                  const { error } = await sb.rpc('admin_remove_school_manager', {
                    p_school: s.id,
                    p_user: m.user_id,
                  });
                  if (error) showToast(translateError(error));
                  else {
                    showToast('Đã gỡ Quản lý trường.');
                    if (m.user_id === (getMe()?.id || me?.id)) await refreshSession().catch(() => {});
                    onReload();
                  }
                },
              },
              '×'
            )
          )
        )
      : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán người quản lý trường')
  );

  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-multi-action' },
      h(
        'div',
        null,
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, s.name),
        h('p', { className: 'kv-app-meta', style: { margin: 0 } }, `Mã: ${s.slug}`)
      ),
      h('div', { className: 'kv-pill-row' }, toggleAddMgrBtn, detailBtn, delSchoolBtn)
    ),
    mgrRow,
    pickerHost
  );
}

export async function renderAdminSchoolsTab({ sb, me, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);
  let schoolFilter = '';
  let cachedSchools = [];
  let cachedMgrsBySchool = new Map();
  let hasMoreSchools = false;
  let loadingMoreSchools = false;
  let activeSchoolId = null;
  let detailDisposer = null;
  let tabDisposed = false;
  const pickers = [];
  const DETAIL_NAV_ID = 'kv-admin-school-detail';

  const syncDetailNavLayer = (isDetailOpen) => {
    if (isDetailOpen) {
      pushNavLayer({
        id: DETAIL_NAV_ID,
        priority: NAV_PRIORITIES.SUBVIEW,
        trackHistory: false,
        isOpen: () => Boolean(activeSchoolId && bodyHost.isConnected),
        onBack: () => {
          if (!activeSchoolId) return;
          renderSchoolsListShell();
          animateSubviewSwap(bodyHost, -1);
        },
      });
    } else {
      removeNavLayer(DETAIL_NAV_ID);
    }
  };

  const cleanupDetail = () => {
    activeSchoolId = null;
    removeNavLayer(DETAIL_NAV_ID);
    detailDisposer?.();
    detailDisposer = null;
  };

  const has05b = await probeSchema05b(sb);
  if (!has05b) {
    ws.setTopBar({ title: 'Danh sách trường học' });
    bodyHost.appendChild(renderStateBox('empty', 'Tính năng quản lý trường học hiện chưa mở trên máy chủ.'));
    return;
  }

  const countEl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
  const listWrap = h('div', { className: 'kv-app-stack' });
  const { addDrawer, toggleCreateBtn } = buildCreateSchoolDrawer(sb, () => schoolsLoadCtrl.run());

  async function fetchSchoolsPage(offset) {
    const { data, error } = await sb
      .from('schools')
      .select('id, name, slug')
      .order('name')
      .range(offset, offset + SCHOOLS_PAGE_SIZE);
    if (error) throw error;
    const raw = Array.isArray(data) ? data : [];
    const hasMore = raw.length > SCHOOLS_PAGE_SIZE;
    return {
      rows: hasMore ? raw.slice(0, SCHOOLS_PAGE_SIZE) : raw,
      hasMore,
    };
  }

  const loadMoreSchoolsCtrl = createLoadMoreRow({
    buttonLabel: 'Tải thêm trường học',
    loadingLabel: 'Đang tải thêm...',
    onLoadMore: async () => {
      if (loadingMoreSchools || !hasMoreSchools || tabDisposed || activeSchoolId) return;
      loadingMoreSchools = true;
      loadMoreSchoolsCtrl.update({
        hasMore: hasMoreSchools,
        loading: true,
        shownCount: cachedSchools.length,
        itemLabel: 'trường học',
      });
      try {
        const nextPage = await fetchSchoolsPage(cachedSchools.length);
        if (tabDisposed || activeSchoolId) return;
        cachedSchools = [...cachedSchools, ...nextPage.rows];
        hasMoreSchools = nextPage.hasMore;
        drawSchools();
      } catch (err) {
        if (!tabDisposed) showToast(translateError(err, 'Không tải thêm được danh sách trường học.'));
      } finally {
        loadingMoreSchools = false;
        if (!tabDisposed) {
          loadMoreSchoolsCtrl.update({
            hasMore: hasMoreSchools,
            loading: false,
            shownCount: cachedSchools.length,
            itemLabel: 'trường học',
          });
        }
      }
    },
  });

  async function renderSchoolDetailView(school) {
    schoolsLoadCtrl.abort();
    cleanupDetail();
    pickers.splice(0).forEach((p) => p.destroy());
    clearEl(bodyHost);

    activeSchoolId = school.id;
    syncDetailNavLayer(true);

    const cleanups = [];
    const innerCleanups = [];
    const flushInner = () => innerCleanups.splice(0).forEach((fn) => fn());
    cleanups.push(flushInner);
    detailDisposer = () => cleanups.splice(0).forEach((fn) => fn());

    ws.scrollToTop?.();
    ws.setTopBar({ title: `Trường ${school.name}` });

    const backBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-back-pill',
        onClick: () => {
          renderSchoolsListShell();
          animateSubviewSwap(bodyHost, -1);
        },
      },
      iconArrowLeft(),
      'Quay về danh sách trường'
    );

    let subMode = 'members';
    const detailStage = h('div', { className: 'kv-app-stack' });

    const detailLoadCtrl = createAsyncTabController({
      container: detailStage,
      loadingText: 'Đang tải dữ liệu trường...',
      errorTitle: 'Không tải được dữ liệu trường',
      onLoad: async ({ args }) => {
        const mode = args?.mode || subMode;
        if (mode === 'members') return { mode, payload: await loadSchoolDetailMembersData({ sb, school }) };
        if (mode === 'subjects') return { mode, payload: await loadSchoolDetailSubjectsData({ sb, school }) };
        return { mode, payload: await loadSchoolDetailClassesData({ sb, school }) };
      },
      onRender: (res, { isCurrent }) => {
        flushInner();
        clearEl(detailStage);
        const ctx = {
          sb,
          me,
          school,
          innerCleanups,
          isCurrent,
          onReload: () => detailLoadCtrl.run({ mode: subMode }),
        };
        if (res.mode === 'members') {
          renderSchoolDetailMembersView(detailStage, res.payload, ctx);
        } else if (res.mode === 'subjects') {
          renderSchoolDetailSubjectsView(detailStage, res.payload, ctx);
        } else {
          renderSchoolDetailClassesView(detailStage, res.payload, ctx);
        }
      },
    });
    cleanups.push(() => detailLoadCtrl.destroy());

    const modeTabs = createSlidingTabs({
      className: 'is-full',
      ariaLabel: 'Chọn khu vực quản lý trường',
      activeKey: subMode,
      items: [
        { key: 'members', label: 'Thành viên & Giáo viên' },
        { key: 'subjects', label: 'Phân quyền Môn trường' },
        { key: 'classes', label: 'Lớp & Phân quyền Lớp' },
      ],
      onChange: (key) => {
        subMode = key;
        flushInner();
        detailLoadCtrl.run({ mode: subMode });
      },
    });
    cleanups.push(() => modeTabs.destroy());

    bodyHost.append(
      h(
        'div',
        { className: 'kv-subview-bar' },
        backBtn,
        h(
          'div',
          { className: 'kv-pill-row' },
          h('strong', { style: { fontSize: '16px' } }, school.name),
          h('span', { className: 'kv-chip' }, `Mã: ${school.slug}`)
        )
      ),
      modeTabs.element,
      detailStage
    );

    detailLoadCtrl.run({ mode: subMode });
  }

  function drawSchools(intoHost = listWrap) {
    pickers.splice(0).forEach((p) => p.destroy());
    clearEl(intoHost);
    const filtered = schoolFilter
      ? cachedSchools.filter((s) => `${s.name || ''} ${s.slug || ''}`.toLowerCase().includes(schoolFilter))
      : cachedSchools;

    countEl.textContent = `Tổng số: ${cachedSchools.length}${hasMoreSchools ? '+' : ''} trường học`;

    if (!filtered.length) {
      intoHost.appendChild(
        renderStateBox('empty', schoolFilter ? 'Không tìm thấy trường học phù hợp.' : 'Chưa có trường học nào.')
      );
    } else {
      filtered.forEach((s) => {
        intoHost.appendChild(
          buildAdminSchoolCard(s, {
            sb,
            me,
            mgrs: cachedMgrsBySchool.get(s.id) || [],
            pickers,
            onOpenDetail: (targetSchool) => {
              renderSchoolDetailView(targetSchool);
              animateSubviewSwap(bodyHost, 1);
            },
            onReload: () => schoolsLoadCtrl.run(),
          })
        );
      });
    }

    loadMoreSchoolsCtrl.update({
      hasMore: hasMoreSchools,
      loading: loadingMoreSchools,
      shownCount: cachedSchools.length,
      itemLabel: 'trường học',
    });
  }

  const schoolsLoadCtrl = createAsyncTabController({
    container: listWrap,
    loadingText: 'Đang tải danh sách trường học...',
    errorTitle: 'Không tải được danh sách trường học',
    onLoad: async () => {
      const [firstPage, mgrsRes] = await Promise.all([
        fetchSchoolsPage(0),
        fetchSchoolManagersWithProfiles(sb, { limit: 500 }),
      ]);
      if (mgrsRes.error) throw mgrsRes.error;
      const mgrsBySchool = new Map();
      for (const m of mgrsRes.data || []) {
        if (!mgrsBySchool.has(m.school_id)) mgrsBySchool.set(m.school_id, []);
        mgrsBySchool.get(m.school_id).push(m);
      }
      return { firstPage, mgrsBySchool };
    },
    onRender: ({ firstPage, mgrsBySchool }) => {
      cachedSchools = firstPage.rows;
      hasMoreSchools = firstPage.hasMore;
      cachedMgrsBySchool = mgrsBySchool;
      drawSchools(listWrap);
    },
    onError: () => {
      loadMoreSchoolsCtrl.update({ hasMore: false, loading: false });
      return false;
    },
  });

  function renderSchoolsListShell() {
    cleanupDetail();
    ws.setTopBar({
      title: 'Danh sách trường học',
      searchPlaceholder: 'Tìm trường theo tên hoặc mã...',
      searchValue: schoolFilter,
      debounceMs: 120,
      onSearch: (q) => {
        schoolFilter = String(q || '').trim().toLowerCase();
        drawSchools();
      },
    });
    clearEl(bodyHost);
    bodyHost.append(
      h('div', { className: 'kv-q-head is-single-action' }, countEl, toggleCreateBtn),
      addDrawer,
      listWrap,
      loadMoreSchoolsCtrl.element
    );
    schoolsLoadCtrl.run();
  }

  setSubCleanup(() => {
    tabDisposed = true;
    schoolsLoadCtrl.destroy();
    cleanupDetail();
    pickers.splice(0).forEach((p) => p.destroy());
  });
  renderSchoolsListShell();
}
