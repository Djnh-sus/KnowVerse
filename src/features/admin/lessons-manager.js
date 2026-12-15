// src/features/admin/lessons-manager.js — Quản lý danh sách Bài học (hỗ trợ cả hệ thống Admin và cô lập theo trường).
import { translateError } from '../../app/errors.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { resolveSubjectSwatch } from './subject-style-picker.js';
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
            ? `Xóa bài học riêng "${les.title}" của trường? (Không ảnh hưởng các trường khác hay Cộng đồng; chỉ xóa được khi chưa có nội dung gắn vào bài này.)`
            : `Xóa "${les.title}"? (Chỉ xóa được khi bài chưa có nội dung đóng góp.)`,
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
    { className: 'kv-compact-row is-multi-action', style: { gap: '8px' } },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '8px', flex: '1 1 0', minWidth: 0 } },
      sortInput,
      h('div', { style: { flex: '1 1 0', minWidth: 0 } }, editInput)
    ),
    h(
      'div',
      { className: 'kv-pill-row' },
      schoolMode ? h('span', { className: 'kv-review-pill is-ok' }, 'Riêng trường') : null,
      saveBtn,
      delBtn
    )
  );
}

function buildLessonAddDrawer({ sb, getSubjectId, schoolId, onCreated }) {
  const titleInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    placeholder: schoolId
      ? 'Tên bài học riêng của trường (VD: Bài bổ trợ hàm số)'
      : 'Tên bài học mới (VD: Bài 1: Tính đơn điệu của hàm số)',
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
  const toggleBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      style: { whiteSpace: 'nowrap', flexShrink: 0 },
      onClick: () => {
        drawer.hidden = !drawer.hidden;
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
          showToast(schoolId ? 'Đã tạo bài học riêng cho trường.' : 'Đã tạo bài học mới.');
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
  return { drawer, toggleBtn };
}

export function renderLessonsManager(
  container,
  {
    subjects = [],
    fixedSubjectId = null,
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

  if (!fixedSubjectId && subjects.length > 1) {
    subjectSelect = createSubjectGradePicker({
      subjects,
      value: activeSubjectId,
      resolveSwatch: resolveSubjectSwatch,
      ariaLabelSubject: 'Chọn môn học',
      ariaLabelGrade: 'Chọn khối lớp',
      onChange: (val) => {
        activeSubjectId = val;
        loadLessons();
      },
    });
    activeSubjectId = subjectSelect.value || activeSubjectId;
  }

  const countLabel = h('h4', { className: 'kv-assign-card-title' }, 'Danh sách bài học');
  const subtitleEl = schoolId
    ? h(
        'p',
        { className: 'kv-assign-card-desc' },
        'Hiển thị bài học hiện có. Bài bạn thêm hoặc xóa ở đây chỉ áp dụng riêng trong trường này.'
      )
    : null;
  const listWrap = h('div', { className: 'kv-app-stack' });

  const { drawer: addDrawer, toggleBtn: toggleAddBtn } = buildLessonAddDrawer({
    sb,
    getSubjectId: () => activeSubjectId,
    schoolId,
    onCreated: () => loadLessons(),
  });

  container.append(
    ...[
      subjectSelect
        ? h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Chọn môn học'), subjectSelect.element)
        : null,
      h(
        'div',
        { className: 'kv-assign-card-head' },
        h('div', { className: 'kv-assign-card-info' }, countLabel, subtitleEl),
        toggleAddBtn
      ),
      addDrawer,
      listWrap,
    ].filter(Boolean)
  );

  async function loadLessons() {
    clearEl(listWrap);
    listWrap.appendChild(renderStateBox('loading', 'Đang tải danh sách bài học...'));
    try {
      const rows = await fetchLessonsForManager(sb, activeSubjectId, schoolId);
      countLabel.textContent = `Danh sách bài học (${rows.length})`;

      await swapLoadingToContent(listWrap, () => {
        if (!rows.length) {
          listWrap.appendChild(
            renderStateBox('empty', 'Khối này chưa có bài học nào. Bấm "+ Thêm bài học" để tạo mới.', { inline: true })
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
    } catch (err) {
      clearEl(listWrap);
      listWrap.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  loadLessons();

  return () => {
    subjectSelect?.destroy();
  };
}
