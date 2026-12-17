// src/features/admin/lessons-manager.js — Quản lý danh sách Bài học (hỗ trợ cả hệ thống Admin và cô lập theo trường).
import { translateError } from '../../app/errors.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { resolveSubjectSwatch } from './subject-style-picker.js';
import {
  resolveTargetSubjectMeta,
  fetchSystemSubjectsForGrade,
  findExactMatchingSystemSubject,
  fetchSystemLessonsForSubject,
  annotateSystemLessonsWithExisting,
  importSystemLessonsToSchool,
} from './lessons/lesson-service.js';
import { buildSchoolLessonImportDrawer } from './lessons/school-lesson-import-drawer.js';
import {
  readDismissedSuggestionIds,
  addDismissedSuggestionIds,
  formatSuggestionPreviewNames,
  createSystemSuggestionCard,
} from '../shared/system-suggestion-banner.js';
import { createSubjectGradePicker } from '../../ui/select.js';
import { h, clearEl, slugifyVi, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

async function fetchLessonsForManager(sb, subjectId, schoolId) {
  let res = await sb
    .from('lessons')
    .select('id, subject_id, school_id, title, slug, sort')
    .eq('subject_id', subjectId)
    .order('sort', { ascending: true });

  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('lessons')
      .select('id, subject_id, title, slug, sort')
      .eq('subject_id', subjectId)
      .order('sort', { ascending: true });
  }
  if (res.error) throw res.error;

  const rows = Array.isArray(res.data) ? res.data : [];
  if (schoolId) {
    return rows.filter((l) => !l.school_id || l.school_id === schoolId);
  }
  // Chế độ Admin hệ thống: chỉ hiển thị bài hệ thống (school_id IS NULL) để không lẫn bài riêng các trường
  return rows.filter((l) => !l.school_id);
}

function canEditLessonInContext(les, schoolId) {
  if (!schoolId) return true;
  return Boolean(les.school_id && les.school_id === schoolId);
}

function createLessonRow({ sb, les, idx, editable, schoolMode, onReload }) {
  if (!editable) {
    return h(
      'div',
      { className: 'kv-compact-row', style: { gap: '10px' } },
      h(
        'div',
        { className: 'kv-pill-row', style: { minWidth: 0, flex: '1 1 0', flexWrap: 'nowrap', alignItems: 'center' } },
        h('span', { className: 'kv-chip', style: { flexShrink: 0 } }, `#${les.sort ?? idx + 1}`),
        h('span', { className: 'kv-compact-title' }, les.title)
      ),
      h('span', { className: 'kv-chip', title: 'Bài học dùng chung hệ thống, không thể sửa hoặc xóa tại trường' }, 'Hệ thống')
    );
  }

  const editInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    value: les.title,
  });
  const sortInput = h('input', {
    type: 'number',
    className: 'kv-app-input',
    value: String(les.sort ?? idx + 1),
    style: { maxWidth: '76px' },
    min: 0,
    max: 9999,
    title: 'Thứ tự bài học',
  });

  const saveBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: async () => {
        const nextTitle = editInput.value.trim();
        const nextSort = Number(sortInput.value);
        if (!nextTitle) {
          showToast('Tên bài học không được để trống.');
          return;
        }
        saveBtn.disabled = true;
        try {
          const { error: uErr } = await sb.rpc('update_lesson', {
            p_lesson: les.id,
            p_title: nextTitle,
            p_sort: Number.isFinite(nextSort) ? nextSort : les.sort,
          });
          if (uErr) throw uErr;
          showToast('Đã cập nhật bài học.');
          invalidateDataCache();
          loadForCurrentState({ force: true });
          onReload();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          saveBtn.disabled = false;
        }
      },
    },
    'Lưu'
  );

  const delBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: 'Xóa bài học?',
          message: schoolMode
            ? `Xóa bài học "${les.title}" khỏi trường? Chỉ xóa được khi chưa có nội dung gắn vào bài này.`
            : `Xóa "${les.title}"? Chỉ xóa được khi bài chưa có nội dung đóng góp.`,
          confirmText: 'Xóa',
          danger: true,
          onConfirm: async () => {
            const { error: dErr } = await sb.rpc('delete_lesson', { p_lesson: les.id });
            if (dErr) {
              showToast(translateError(dErr));
              return false;
            }
            showToast('Đã xóa bài học.');
            invalidateDataCache();
            loadForCurrentState({ force: true });
            onReload();
            return true;
          },
        });
      },
    },
    'Xóa'
  );

  return h(
    'div',
    { className: 'kv-compact-row is-multi-action kv-lesson-edit-row', style: { gap: '8px' } },
    h(
      'div',
      { className: 'kv-lesson-row-fields' },
      sortInput,
      h('div', { style: { flex: '1 1 0', minWidth: 0 } }, editInput)
    ),
    h(
      'div',
      { className: 'kv-pill-row kv-lesson-row-actions' },
      saveBtn,
      delBtn
    )
  );
}

function buildLessonAddDrawer({ sb, getSubjectId, schoolId, onCreated, onWillOpen = null }) {
  const titleInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Tên bài học mới (VD: Bài 1: Tính đơn điệu của hàm số)',
  });
  const slugInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: 'Mã không dấu (tự sinh)',
    style: { maxWidth: '190px' },
  });
  let slugEditedManually = false;

  titleInput.addEventListener('input', () => {
    if (!slugEditedManually) slugInput.value = slugifyVi(titleInput.value);
  });
  slugInput.addEventListener('input', () => {
    slugEditedManually = Boolean(slugInput.value.trim());
  });

  const drawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const close = () => {
    drawer.hidden = true;
    toggleBtn.textContent = '+ Thêm bài học';
  };
  const toggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      style: { whiteSpace: 'nowrap', flexShrink: 0 },
      onClick: () => {
        const nextOpen = drawer.hidden;
        if (nextOpen) onWillOpen?.();
        drawer.hidden = !nextOpen;
        toggleBtn.textContent = drawer.hidden ? '+ Thêm bài học' : 'Đóng khung thêm';
        if (!drawer.hidden) requestAnimationFrame(() => titleInput.focus());
      },
    },
    '+ Thêm bài học'
  );

  const addBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      style: { whiteSpace: 'nowrap', flexShrink: 0 },
      onClick: async () => {
        const title = titleInput.value.trim();
        const slug = (slugInput.value.trim() || slugifyVi(title)).toLowerCase();
        if (!title || !slug) {
          showToast('Cần nhập tên bài học hợp lệ.');
          titleInput.focus();
          return;
        }
        addBtn.disabled = true;
        try {
          const subjectId = getSubjectId();
          const rpcCall = schoolId
            ? sb.rpc('create_school_lesson', {
                p_school: schoolId,
                p_subject: subjectId,
                p_title: title,
                p_slug: slug,
                p_sort: null,
              })
            : sb.rpc('create_lesson', {
                p_subject: subjectId,
                p_title: title,
                p_slug: slug,
                p_sort: null,
              });
          const { error } = await rpcCall;
          if (error) throw error;
          titleInput.value = '';
          slugInput.value = '';
          slugEditedManually = false;
          drawer.hidden = true;
          toggleBtn.textContent = '+ Thêm bài học';
          showToast('Đã tạo bài học mới.');
          invalidateDataCache();
          loadForCurrentState({ force: true });
          onCreated();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          addBtn.disabled = false;
        }
      },
    },
    'Lưu bài mới'
  );

  drawer.append(h('div', { className: 'kv-inline-form' }, titleInput, slugInput, addBtn));
  return { drawer, toggleBtn, close };
}

export function renderLessonsManager(
  container,
  {
    subjects = [],
    fixedSubjectId = null,
    subjectMeta = null,
    schoolId = null,
    emptyMessage = 'Chưa có môn học nào để quản lý bài học.',
  } = {}
) {
  const sb = window.KV_SB;
  clearEl(container);
  if (!sb) return () => {};

  if (!fixedSubjectId && !subjects.length) {
    container.appendChild(renderStateBox('empty', emptyMessage));
    return () => {};
  }

  let activeSubjectId = fixedSubjectId || subjects[0]?.id || null;
  let subjectSelect = null;
  let currentLessons = [];
  let suggestSeq = 0;
  let destroyed = false;

  if (!fixedSubjectId && subjects.length > 1) {
    subjectSelect = createSubjectGradePicker({
      subjects,
      value: activeSubjectId,
      resolveSwatch: resolveSubjectSwatch,
      ariaLabelSubject: 'Chọn môn học',
      ariaLabelGrade: 'Chọn khối lớp',
      onChange: (val) => {
        activeSubjectId = val;
        importDrawerCtrl?.close?.();
        loadLessons();
      },
    });
    activeSubjectId = subjectSelect.value || activeSubjectId;
  }

  const getActiveSubjectMeta = () => {
    if (subjectMeta && subjectMeta.id === activeSubjectId) return subjectMeta;
    return subjects.find((s) => s.id === activeSubjectId) || subjectMeta || null;
  };

  const countLabel = h('h4', { className: 'kv-assign-card-title' }, 'Danh sách bài học');
  const subtitleEl = schoolId
    ? h(
        'p',
        { className: 'kv-assign-card-desc' },
        'Bài học thêm thủ công hoặc nhập từ hệ thống chỉ áp dụng trong trường này.'
      )
    : null;
  const suggestHost = h('div', { className: 'kv-sys-suggest-slot', hidden: true });
  const listWrap = h('div', { className: 'kv-app-stack' });

  let importDrawerCtrl = null;
  const { drawer: addDrawer, toggleBtn: toggleAddBtn, close: closeAddDrawer } = buildLessonAddDrawer({
    sb,
    getSubjectId: () => activeSubjectId,
    schoolId,
    onWillOpen: () => importDrawerCtrl?.close?.(),
    onCreated: () => loadLessons(),
  });

  if (schoolId) {
    importDrawerCtrl = buildSchoolLessonImportDrawer({
      sb,
      schoolId,
      getSubjectId: () => activeSubjectId,
      getSubjectMeta: getActiveSubjectMeta,
      getCurrentLessons: () => currentLessons,
      onWillOpen: () => closeAddDrawer(),
      onImported: () => loadLessons(),
    });
  }

  const headActions = schoolId
    ? h('div', { className: 'kv-pill-row' }, importDrawerCtrl.toggleBtn, toggleAddBtn)
    : toggleAddBtn;

  container.append(
    ...[
      subjectSelect
        ? h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Chọn môn học'), subjectSelect.element)
        : null,
      h(
        'div',
        { className: `kv-assign-card-head${schoolId ? ' is-multi-action' : ''}` },
        h('div', { className: 'kv-assign-card-info' }, countLabel, subtitleEl),
        headActions
      ),
      importDrawerCtrl ? importDrawerCtrl.drawer : null,
      addDrawer,
      schoolId ? suggestHost : null,
      listWrap,
    ].filter(Boolean)
  );

  async function refreshLessonSuggestionBanner(targetSubjectId, schoolLessons) {
    if (!schoolId || !targetSubjectId) return;
    const seq = ++suggestSeq;
    clearEl(suggestHost);
    suggestHost.hidden = true;

    try {
      const targetMeta = await resolveTargetSubjectMeta(sb, targetSubjectId, getActiveSubjectMeta());
      if (destroyed || seq !== suggestSeq || targetSubjectId !== activeSubjectId) return;

      const sysSubjects = await fetchSystemSubjectsForGrade(sb, targetMeta?.grade_id ?? null);
      if (destroyed || seq !== suggestSeq || targetSubjectId !== activeSubjectId) return;

      const matchedSysSub = findExactMatchingSystemSubject(sysSubjects, targetMeta);
      if (!matchedSysSub) return;

      const sysLessons = await fetchSystemLessonsForSubject(sb, matchedSysSub.id);
      if (destroyed || seq !== suggestSeq || targetSubjectId !== activeSubjectId) return;

      const annotated = annotateSystemLessonsWithExisting(sysLessons, schoolLessons);
      const storageKey = `knowverse_dismissed_sys_lessons:${schoolId}:${targetSubjectId}`;
      const dismissed = readDismissedSuggestionIds(storageKey);
      const undismissed = annotated.filter((l) => !l.alreadyExists && !dismissed.has(String(l.id)));
      if (!undismissed.length) return;

      const card = createSystemSuggestionCard({
        title: `Hệ thống có ${undismissed.length} bài học mới`,
        summary: formatSuggestionPreviewNames(
          undismissed.map((l) => l.title),
          { maxShow: 3, unit: 'bài' }
        ),
        onAddAll: async () => {
          try {
            const res = await importSystemLessonsToSchool({
              sb,
              schoolId,
              targetSubjectId,
              selectedLessons: undismissed,
            });
            showToast(
              res.inserted > 0
                ? `Đã thêm ${res.inserted} bài học mới từ hệ thống.`
                : 'Các bài học đề xuất đều đã có trong môn này.',
              3600
            );
            invalidateDataCache();
            loadForCurrentState({ force: true });
            await loadLessons();
          } catch (err) {
            showToast(translateError(err, 'Không thêm được bài học từ hệ thống.'), 4200);
          }
        },
        onPick: () => {
          closeAddDrawer();
          importDrawerCtrl?.open?.();
        },
        onDismiss: () => {
          addDismissedSuggestionIds(
            storageKey,
            undismissed.map((l) => l.id)
          );
          clearEl(suggestHost);
          suggestHost.hidden = true;
        },
      });

      clearEl(suggestHost);
      suggestHost.appendChild(card);
      suggestHost.hidden = false;
    } catch {
      // Không chặn màn quản lý bài học nếu kiểm tra gợi ý lỗi
    }
  }

  async function loadLessons() {
    clearEl(listWrap);
    listWrap.appendChild(renderStateBox('loading', 'Đang tải danh sách bài học...'));
    try {
      const targetSubjectId = activeSubjectId;
      const rows = await fetchLessonsForManager(sb, targetSubjectId, schoolId);
      if (destroyed || targetSubjectId !== activeSubjectId) return;
      currentLessons = rows;
      countLabel.textContent = `Danh sách bài học (${rows.length})`;
      importDrawerCtrl?.refreshExisting?.();

      await swapLoadingToContent(listWrap, () => {
        if (destroyed) return;
        if (!rows.length) {
          listWrap.appendChild(
            renderStateBox(
              'empty',
              schoolId
                ? 'Chưa có bài học nào. Bấm "Nhập từ hệ thống" hoặc "+ Thêm bài học".'
                : 'Khối này chưa có bài học nào. Bấm "+ Thêm bài học" để tạo mới.',
              { inline: true }
            )
          );
          return;
        }

        rows.forEach((les, idx) => {
          listWrap.appendChild(
            createLessonRow({
              sb,
              les,
              idx,
              editable: canEditLessonInContext(les, schoolId),
              schoolMode: Boolean(schoolId),
              onReload: loadLessons,
            })
          );
        });
      });

      if (schoolId) {
        refreshLessonSuggestionBanner(targetSubjectId, rows);
      }
    } catch (err) {
      if (destroyed) return;
      clearEl(listWrap);
      listWrap.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  loadLessons();

  return () => {
    destroyed = true;
    suggestSeq += 1;
    subjectSelect?.destroy();
    importDrawerCtrl?.destroy?.();
  };
}
