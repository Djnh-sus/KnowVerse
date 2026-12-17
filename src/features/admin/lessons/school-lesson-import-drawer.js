// src/features/admin/lessons/school-lesson-import-drawer.js — Khung chọn & nhập bài học hệ thống vào môn học của trường.
import { translateError } from '../../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../../app/study-data-adapter.js';
import { createCustomSelect } from '../../../ui/select.js';
import { h, clearEl, renderStateBox, createSearchInputBox } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';
import {
  resolveTargetSubjectMeta,
  fetchSystemSubjectsForGrade,
  pickMatchingSystemSubject,
  fetchSystemLessonsForSubject,
  annotateSystemLessonsWithExisting,
  importSystemLessonsToSchool,
} from './lesson-service.js';

/**
 * Tạo bộ điều khiển khung "Nhập từ hệ thống" cho môn học của trường.
 */
export function buildSchoolLessonImportDrawer({
  sb,
  schoolId,
  getSubjectId,
  getSubjectMeta,
  getCurrentLessons,
  onImported,
  onWillOpen,
}) {
  const drawer = h('div', { className: 'kv-drawer-card kv-lesson-import-drawer', hidden: true });
  const bodyHost = h('div', { className: 'kv-app-stack' });
  drawer.appendChild(bodyHost);

  let isOpen = false;
  let loadSeq = 0;
  let subjectSelect = null;
  let systemSubjects = [];
  let activeSystemSubjectId = null;
  let annotatedLessons = [];
  let selectedIds = new Set();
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

  function destroySelect() {
    subjectSelect?.destroy?.();
    subjectSelect = null;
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

  async function loadDrawerData() {
    const seq = ++loadSeq;
    destroySelect();
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học hệ thống...'));

    try {
      const targetSubjectId = getSubjectId();
      const targetMeta = await resolveTargetSubjectMeta(sb, targetSubjectId, getSubjectMeta?.());
      if (seq !== loadSeq || !isOpen) return;

      systemSubjects = await fetchSystemSubjectsForGrade(sb, targetMeta?.grade_id ?? null);
      if (seq !== loadSeq || !isOpen) return;

      if (!systemSubjects.length) {
        clearEl(bodyHost);
        bodyHost.appendChild(
          renderStateBox('empty', 'Không tìm thấy môn hệ thống tương ứng ở khối này.', { inline: true })
        );
        return;
      }

      const matched = pickMatchingSystemSubject(systemSubjects, targetMeta);
      activeSystemSubjectId = matched?.id || systemSubjects[0].id;
      renderDrawerShell(targetMeta);
      await loadLessonsForActiveSystemSubject(seq);
    } catch (err) {
      if (seq !== loadSeq) return;
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được dữ liệu hệ thống.')));
    }
  }

  let listHost = null;
  let selectAllBtn = null;
  let selectedChip = null;
  let importBtn = null;

  function getSelectableLessons() {
    return annotatedLessons.filter((l) => !l.alreadyExists);
  }

  function getVisibleLessons() {
    if (!filterQuery) return annotatedLessons;
    return annotatedLessons.filter((l) => String(l.title || '').toLowerCase().includes(filterQuery));
  }

  function syncSelectionFooter() {
    const selectable = getSelectableLessons();
    const validSelected = selectable.filter((l) => selectedIds.has(l.id));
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
      importBtn.textContent = importing ? 'Đang nhập...' : count > 0 ? `Nhập ${count} bài` : 'Nhập bài đã chọn';
    }
  }

  function drawLessonsChecklist() {
    if (!listHost) return;
    clearEl(listHost);

    if (!annotatedLessons.length) {
      listHost.appendChild(
        renderStateBox('empty', 'Môn hệ thống này chưa có bài học nào.', { inline: true })
      );
      syncSelectionFooter();
      return;
    }

    const visible = getVisibleLessons();
    if (!visible.length) {
      listHost.appendChild(renderStateBox('empty', 'Không có bài học nào khớp từ khóa.', { inline: true }));
      syncSelectionFooter();
      return;
    }

    visible.forEach((les, idx) => {
      const checked = !les.alreadyExists && selectedIds.has(les.id);
      const cb = h('input', {
        type: 'checkbox',
        className: 'kv-lesson-import-check',
        checked,
        disabled: les.alreadyExists || importing,
        onChange: () => {
          if (cb.checked) selectedIds.add(les.id);
          else selectedIds.delete(les.id);
          row.classList.toggle('is-selected', cb.checked);
          syncSelectionFooter();
        },
      });

      const row = h(
        'label',
        {
          className: `kv-lesson-import-item${les.alreadyExists ? ' is-exists' : ''}${checked ? ' is-selected' : ''}`,
        },
        cb,
        h('span', { className: 'kv-chip kv-lesson-import-order' }, `#${les.sort ?? idx + 1}`),
        h('span', { className: 'kv-lesson-import-title' }, les.title),
        les.alreadyExists ? h('span', { className: 'kv-chip kv-lesson-import-exists-badge' }, 'Đã có') : null
      );
      listHost.appendChild(row);
    });

    syncSelectionFooter();
  }

  async function loadLessonsForActiveSystemSubject(parentSeq = loadSeq) {
    if (!listHost) return;
    selectedIds = new Set();
    annotatedLessons = [];
    clearEl(listHost);
    listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài học hệ thống...'));
    syncSelectionFooter();

    try {
      const rawLessons = await fetchSystemLessonsForSubject(sb, activeSystemSubjectId);
      if (parentSeq !== loadSeq || !isOpen) return;
      annotatedLessons = annotateSystemLessonsWithExisting(rawLessons, getCurrentLessons?.() || []);
      // Mặc định không tự tích sẵn để người quản lý chủ động chọn từng bài hoặc bấm Chọn tất cả
      drawLessonsChecklist();
    } catch (err) {
      if (parentSeq !== loadSeq) return;
      clearEl(listHost);
      listHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được bài học hệ thống.')));
    }
  }

  function renderDrawerShell(targetMeta) {
    destroySelect();
    clearEl(bodyHost);
    filterQuery = '';

    const gradeSuffix = targetMeta?.grade_id ? ` · Khối ${targetMeta.grade_id}` : '';
    const options = systemSubjects.map((s) => ({
      value: s.id,
      label: `${s.full_name || s.name}${s.grade_id ? ` (Khối ${s.grade_id})` : ''}`,
    }));

    subjectSelect = createCustomSelect({
      options,
      value: activeSystemSubjectId,
      ariaLabel: 'Chọn môn học hệ thống nguồn',
      onChange: (nextVal) => {
        if (!nextVal || nextVal === activeSystemSubjectId) return;
        activeSystemSubjectId = nextVal;
        loadLessonsForActiveSystemSubject(++loadSeq);
      },
    });

    const searchBox = createSearchInputBox({
      placeholder: 'Lọc bài học hệ thống...',
      ariaLabel: 'Lọc bài học hệ thống',
      style: { flex: '1 1 180px', minWidth: '0' },
      onInput: (val) => {
        filterQuery = String(val || '').trim().toLowerCase();
        drawLessonsChecklist();
      },
    });

    selectAllBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: () => {
          const selectable = getSelectableLessons();
          const allChosen = selectable.length > 0 && selectable.every((l) => selectedIds.has(l.id));
          if (allChosen) {
            selectedIds.clear();
          } else {
            selectable.forEach((l) => selectedIds.add(l.id));
          }
          drawLessonsChecklist();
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
          const picked = getSelectableLessons().filter((l) => selectedIds.has(l.id));
          if (!picked.length) {
            showToast('Hãy chọn ít nhất 1 bài học để nhập.');
            return;
          }
          importing = true;
          syncSelectionFooter();
          try {
            const res = await importSystemLessonsToSchool({
              sb,
              schoolId,
              targetSubjectId: getSubjectId(),
              selectedLessons: picked,
            });
            const msg =
              res.inserted > 0
                ? res.skipped > 0
                  ? `Đã nhập ${res.inserted} bài học (bỏ qua ${res.skipped} bài đã có).`
                  : `Đã nhập ${res.inserted} bài học từ hệ thống.`
                : 'Tất cả bài đã chọn đều đã có trong môn học này.';
            showToast(msg, 3600);
            invalidateDataCache();
            loadForCurrentState({ force: true });
            close();
            await onImported?.();
          } catch (err) {
            showToast(translateError(err, 'Không nhập được bài học từ hệ thống.'), 4200);
          } finally {
            importing = false;
            syncSelectionFooter();
          }
        },
      },
      'Nhập bài đã chọn'
    );

    bodyHost.append(
      h(
        'div',
        { className: 'kv-lesson-import-head' },
        h('span', { className: 'kv-app-card-title' }, `Nhập bài học từ hệ thống${gradeSuffix}`),
        h(
          'p',
          { className: 'kv-app-meta', style: { margin: '2px 0 0' } },
          'Các bài được nhập sẽ thêm vào danh sách bài học của trường, không ảnh hưởng dữ liệu hệ thống.'
        )
      ),
      h(
        'div',
        { className: 'kv-app-field' },
        h('span', { className: 'kv-app-label' }, 'Môn hệ thống nguồn'),
        subjectSelect.element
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

  return {
    drawer,
    toggleBtn,
    open,
    close,
    refreshExisting: () => {
      if (!isOpen || !annotatedLessons.length) return;
      annotatedLessons = annotateSystemLessonsWithExisting(annotatedLessons, getCurrentLessons?.() || []);
      drawLessonsChecklist();
    },
    destroy: () => {
      loadSeq += 1;
      destroySelect();
    },
  };
}
