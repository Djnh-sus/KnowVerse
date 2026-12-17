// src/features/school/school-subject-import-drawer.js — Khung chọn & nhập môn học từ hệ thống cho trường.
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import { h, clearEl, renderStateBox, createSearchInputBox } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';
import {
  fetchActiveSystemSubjects,
  buildSystemSubjectImportCatalog,
  importSystemSubjectGroupsToSchool,
} from './school-subject-import-service.js';

/**
 * Tạo khung "Nhập từ hệ thống" cho tab Môn học của trường (đồng bộ kiểu với khung nhập bài học).
 */
export function buildSchoolSubjectImportDrawer({
  sb,
  schoolId,
  getCachedSchoolSubs,
  getCachedSystemRows,
  onImported,
  onWillOpen,
}) {
  const drawer = h('div', { className: 'kv-drawer-card kv-lesson-import-drawer', hidden: true });
  const bodyHost = h('div', { className: 'kv-app-stack' });
  drawer.appendChild(bodyHost);

  let isOpen = false;
  let loadSeq = 0;
  let catalogGroups = [];
  let selectedSlugs = new Set();
  let filterQuery = '';
  let importing = false;

  const toggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        if (isOpen) close();
        else open();
      },
    },
    'Nhập từ hệ thống'
  );

  function syncToggleLabel() {
    toggleBtn.textContent = isOpen ? 'Đóng khung nhập' : 'Nhập từ hệ thống';
  }

  function close() {
    isOpen = false;
    drawer.hidden = true;
    syncToggleLabel();
  }

  async function open() {
    if (isOpen) {
      drawer.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    onWillOpen?.();
    isOpen = true;
    drawer.hidden = false;
    syncToggleLabel();
    await loadDrawerData();
  }

  let listHost = null;
  let selectAllBtn = null;
  let selectedChip = null;
  let importBtn = null;

  function getSelectableGroups() {
    return catalogGroups.filter((g) => !g.alreadyExists);
  }

  function getVisibleGroups() {
    if (!filterQuery) return catalogGroups;
    return catalogGroups.filter((g) => {
      const hay = `${g.fullName} ${g.name} ${g.slug}`.toLowerCase();
      return hay.includes(filterQuery);
    });
  }

  function syncSelectionFooter() {
    const selectable = getSelectableGroups();
    const validSelected = selectable.filter((g) => selectedSlugs.has(g.slug));
    const count = validSelected.length;
    const allChosen = selectable.length > 0 && count === selectable.length;

    if (selectAllBtn) {
      selectAllBtn.disabled = importing || selectable.length === 0;
      selectAllBtn.textContent = allChosen ? 'Bỏ chọn tất cả' : `Chọn tất cả (${selectable.length})`;
    }
    if (selectedChip) {
      selectedChip.textContent = `Đã chọn ${count}`;
    }
    if (importBtn) {
      importBtn.disabled = importing || count === 0;
      importBtn.textContent = importing ? 'Đang nhập...' : count > 0 ? `Nhập ${count} môn` : 'Nhập môn đã chọn';
    }
  }

  function drawChecklist() {
    if (!listHost) return;
    clearEl(listHost);

    if (!catalogGroups.length) {
      listHost.appendChild(renderStateBox('empty', 'Hệ thống hiện chưa có môn học nào khả dụng.', { inline: true }));
      syncSelectionFooter();
      return;
    }

    const visible = getVisibleGroups();
    if (!visible.length) {
      listHost.appendChild(renderStateBox('empty', 'Không có môn học nào khớp từ khóa.', { inline: true }));
      syncSelectionFooter();
      return;
    }

    visible.forEach((g) => {
      const checked = !g.alreadyExists && selectedSlugs.has(g.slug);
      const cb = h('input', {
        type: 'checkbox',
        className: 'kv-lesson-import-check',
        checked,
        disabled: g.alreadyExists || importing,
        onChange: () => {
          if (cb.checked) selectedSlugs.add(g.slug);
          else selectedSlugs.delete(g.slug);
          row.classList.toggle('is-selected', cb.checked);
          syncSelectionFooter();
        },
      });

      const swatchEl = h('span', {
        className: 'kv-subject-swatch-sm',
        'aria-hidden': 'true',
        style: { background: resolveSubjectSwatch(g.sample) },
      });

      const gradeBadgeText = g.alreadyExists
        ? `Khối ${g.allGrades.join(' · ')}`
        : g.isPartialMissing
          ? `Thêm Khối ${g.missingGrades.join(' · ')}`
          : `Khối ${g.missingGrades.join(' · ')}`;

      const row = h(
        'label',
        {
          className: `kv-lesson-import-item${g.alreadyExists ? ' is-exists' : ''}${checked ? ' is-selected' : ''}`,
        },
        cb,
        swatchEl,
        h('span', { className: 'kv-lesson-import-title' }, g.fullName),
        h('span', { className: 'kv-chip kv-lesson-import-order' }, gradeBadgeText),
        g.alreadyExists ? h('span', { className: 'kv-chip kv-lesson-import-exists-badge' }, 'Đã có') : null
      );
      listHost.appendChild(row);
    });

    syncSelectionFooter();
  }

  function renderShell() {
    clearEl(bodyHost);
    filterQuery = '';

    const searchBox = createSearchInputBox({
      placeholder: 'Lọc môn học hệ thống...',
      ariaLabel: 'Lọc môn học hệ thống',
      style: { flex: '1 1 180px', minWidth: '0' },
      onInput: (val) => {
        filterQuery = String(val || '').trim().toLowerCase();
        drawChecklist();
      },
    });

    selectAllBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => {
          const selectable = getSelectableGroups();
          const allChosen = selectable.length > 0 && selectable.every((g) => selectedSlugs.has(g.slug));
          if (allChosen) {
            selectedSlugs.clear();
          } else {
            selectable.forEach((g) => selectedSlugs.add(g.slug));
          }
          drawChecklist();
        },
      },
      'Chọn tất cả'
    );

    selectedChip = h('span', { className: 'kv-chip kv-lesson-import-count' }, 'Đã chọn 0');
    listHost = h('div', { className: 'kv-lesson-import-list', 'data-lenis-prevent': '' });

    const closeBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => close(),
      },
      'Đóng'
    );

    importBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-primary is-sm',
        disabled: true,
        onClick: async () => {
          if (importing) return;
          const picked = getSelectableGroups().filter((g) => selectedSlugs.has(g.slug));
          if (!picked.length) {
            showToast('Hãy chọn ít nhất 1 môn học để nhập.');
            return;
          }
          importing = true;
          syncSelectionFooter();
          try {
            const res = await importSystemSubjectGroupsToSchool({
              sb,
              schoolId,
              selectedGroups: picked,
            });
            const msg =
              res.insertedSubjects > 0
                ? res.limitSkipped > 0
                  ? `Đã nhập ${res.insertedSubjects} môn học (${res.limitSkipped} môn vượt trần 23 môn/khối).`
                  : `Đã nhập ${res.insertedSubjects} môn học từ hệ thống.`
                : res.limitSkipped > 0
                  ? 'Không thể nhập thêm do khối đã đạt tối đa 23 môn.'
                  : 'Các môn đã chọn đều đã có trong trường.';
            showToast(msg, 3800);
            if (res.insertedSubjects > 0) {
              invalidateDataCache();
              loadForCurrentState({ force: true });
            }
            close();
            await onImported?.();
          } catch (err) {
            showToast(translateError(err, 'Không nhập được môn học từ hệ thống.'), 4200);
          } finally {
            importing = false;
            syncSelectionFooter();
          }
        },
      },
      'Nhập môn đã chọn'
    );

    bodyHost.append(
      h(
        'div',
        { className: 'kv-lesson-import-head' },
        h('span', { className: 'kv-app-card-title' }, 'Nhập môn học từ hệ thống'),
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: '2px 0 0' } },
          'Chọn các môn học hệ thống chưa có để bổ sung vào danh sách môn của trường.'
        )
      ),
      h(
        'div',
        { className: 'kv-lesson-import-tools' },
        searchBox.element,
        h('div', { className: 'kv-pill-row' }, selectAllBtn, selectedChip)
      ),
      listHost,
      h('div', { className: 'kv-app-actions-end', style: { marginTop: 0 } }, closeBtn, importBtn)
    );
  }

  async function loadDrawerData() {
    const seq = ++loadSeq;
    selectedSlugs = new Set();
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học hệ thống...'));

    try {
      const preloaded = getCachedSystemRows?.();
      const systemRows =
        Array.isArray(preloaded) && preloaded.length > 0 ? preloaded : await fetchActiveSystemSubjects(sb);
      if (seq !== loadSeq || !isOpen) return;

      const catalog = buildSystemSubjectImportCatalog(systemRows, getCachedSchoolSubs?.() || []);
      catalogGroups = catalog.groups;
      renderShell();
      drawChecklist();
    } catch (err) {
      if (seq !== loadSeq) return;
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được môn học hệ thống.')));
    }
  }

  return {
    drawer,
    toggleBtn,
    open,
    close,
    destroy: () => {
      loadSeq += 1;
    },
  };
}
