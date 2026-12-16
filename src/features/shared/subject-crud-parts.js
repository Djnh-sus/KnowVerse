// src/features/shared/subject-crud-parts.js — Thành phần CRUD môn học dùng chung giữa Quản trị hệ thống và Quản lý trường.
import { translateError } from '../../app/errors.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import {
  createSubjectStyleFields,
  generateSubjectVisuals,
  getMaxSubjectsPerGrade,
  getSubjectFullName,
  renderSubjectHead,
  suggestShortName,
} from '../admin/subject-style-picker.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, slugifyVi } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

/**
 * Đếm số môn theo từng khối 10, 11, 12 (có thể truyền predicate lọc môn hiện hành).
 */
export function countSubjectsByGrade(rows, { predicate = null } = {}) {
  const counts = { 10: 0, 11: 0, 12: 0 };
  for (const r of rows || []) {
    if (predicate && !predicate(r)) continue;
    const gr = Number(r.grade_id);
    if (gr in counts) counts[gr] += 1;
  }
  return counts;
}

/**
 * Định dạng dòng gợi ý số lượng môn hiện có trên mỗi khối.
 */
export function formatGradeCapacityHint(counts, maxPerGrade = getMaxSubjectsPerGrade()) {
  return `Số môn hiện có (tối đa ${maxPerGrade} môn/khối): Khối 10 (${counts[10] || 0}/${maxPerGrade}) · Khối 11 (${counts[11] || 0}/${maxPerGrade}) · Khối 12 (${counts[12] || 0}/${maxPerGrade})`;
}

/**
 * Tạo bộ 3 ô nhập Tên đầy đủ / Tên viết tắt / Mã slug có tự động gợi ý khi gõ.
 */
export function createSubjectNameSlugFields({
  fullNamePlaceholder = 'Tên đầy đủ (VD: Tiếng Anh, Ngữ văn)',
  shortNamePlaceholder = 'Tên viết tắt (VD: Anh, tối đa 6 ký tự)',
  slugPlaceholder = 'Mã slug (tự sinh)',
  fullNameValue = '',
  shortNameValue = '',
  slugValue = '',
  showSlug = true,
} = {}) {
  const fullNameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 80,
    placeholder: fullNamePlaceholder,
    value: fullNameValue,
  });
  const shortNameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 16,
    placeholder: shortNamePlaceholder,
    value: shortNameValue,
    style: { maxWidth: '215px' },
  });
  const slugInput = showSlug
    ? h('input', {
        type: 'text',
        className: 'kv-app-input',
        maxLength: 40,
        placeholder: slugPlaceholder,
        value: slugValue,
        style: { maxWidth: '175px' },
      })
    : null;

  let shortTouched = Boolean(shortNameValue);
  let slugTouched = Boolean(slugValue);

  fullNameInput.addEventListener('input', () => {
    if (!shortTouched) shortNameInput.value = suggestShortName(fullNameInput.value);
    if (slugInput && !slugTouched) slugInput.value = slugifyVi(fullNameInput.value);
  });
  shortNameInput.addEventListener('input', () => {
    shortTouched = Boolean(shortNameInput.value.trim());
  });
  slugInput?.addEventListener('input', () => {
    slugTouched = Boolean(slugInput.value.trim());
  });

  const row = h('div', { className: 'kv-inline-form' }, fullNameInput, shortNameInput, slugInput);

  return {
    element: row,
    fullNameInput,
    shortNameInput,
    slugInput,
    getValues() {
      const fullName = fullNameInput.value.trim();
      const shortName = (shortNameInput.value.trim() || suggestShortName(fullName) || fullName).trim();
      const slug = slugInput
        ? (slugInput.value.trim() || slugifyVi(fullName || shortName)).toLowerCase()
        : slugifyVi(fullName || shortName).toLowerCase();
      return { fullName, shortName, slug };
    },
    reset() {
      fullNameInput.value = '';
      shortNameInput.value = '';
      if (slugInput) slugInput.value = '';
      shortTouched = false;
      slugTouched = false;
    },
  };
}

/**
 * Kiểm tra hợp lệ đầu vào khi tạo môn học mới (thiếu trường, đầy khối, trùng tên).
 */
export function validateSubjectCreateInput({
  fullName,
  shortName,
  slug,
  grades,
  existingRows = [],
  maxPerGrade = getMaxSubjectsPerGrade(),
  filterExisting = null,
} = {}) {
  if (!fullName || !shortName || !slug || !Array.isArray(grades) || !grades.length) {
    return { ok: false, message: 'Cần nhập tên đầy đủ, tên viết tắt, mã slug và chọn ít nhất 1 khối.' };
  }
  const counts = countSubjectsByGrade(existingRows, { predicate: filterExisting });
  const fullGrades = grades.filter((gr) => (counts[gr] || 0) >= maxPerGrade);
  if (fullGrades.length) {
    return {
      ok: false,
      message: `Khối ${fullGrades.join(', ')} đã đạt tối đa ${maxPerGrade} môn. Không thể thêm mới.`,
    };
  }
  const normShort = shortName.toLowerCase();
  const normFull = fullName.toLowerCase();
  const conflict = existingRows.find((s) => {
    if (!grades.includes(Number(s.grade_id))) return false;
    if (filterExisting && !filterExisting(s)) return false;
    const sShort = String(s.name || '').trim().toLowerCase();
    const sFull = getSubjectFullName(s).toLowerCase();
    return sShort === normShort || sFull === normFull || sShort === normFull || sFull === normShort;
  });
  if (conflict) {
    return {
      ok: false,
      message: `Tên môn "${fullName}" hoặc tên viết tắt "${shortName}" đã tồn tại ở Khối ${conflict.grade_id}.`,
    };
  }
  return { ok: true, message: '' };
}

/**
 * Thẻ chọn 1 nhóm môn học trong danh sách (giữ giao diện tối giản, không gắn nhãn thừa).
 */
export function buildSubjectGroupCard({
  group,
  sample,
  extraBadges = [],
  meta = '',
  actionLabel = 'Quản lý môn →',
  onOpen,
} = {}) {
  return h(
    'div',
    {
      className: 'kv-subject-group-card',
      role: 'button',
      tabindex: '0',
      onClick: onOpen,
      onKeydown: (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen?.();
        }
      },
    },
    renderSubjectHead({
      subject: sample,
      name: group.name,
      fullName: group.fullName,
      extraBadges,
      meta,
    }),
    h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: (e) => {
          e.stopPropagation();
          onOpen?.();
        },
      },
      actionLabel
    )
  );
}

/**
 * Thẻ chỉnh sửa Tên hiển thị + tạo lại biểu tượng AI dùng chung cho Admin và Trường.
 */
export function buildSubjectMetaEditorCard({
  sb,
  group,
  title = 'Tên hiển thị (cả 3 khối)',
  desc = 'Tên đầy đủ dùng cho danh sách và thẻ môn; tên viết tắt dùng khi hiển thị gọn.',
  fullNamePlaceholder = 'Tên đầy đủ (VD: Tin học)',
  shortNamePlaceholder = 'Tên viết tắt (VD: Tin)',
  showRegenVisuals = true,
  savedToast = (nextFull, nextShort) => `Đã cập nhật tên môn: ${nextFull} (${nextShort}).`,
  onSaved,
} = {}) {
  const fullNameInp = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 80,
    placeholder: fullNamePlaceholder,
    value: group.fullName,
  });
  const shortNameInp = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 16,
    placeholder: shortNamePlaceholder,
    value: group.name,
    style: { maxWidth: '190px' },
  });

  const saveNamesBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const nextFull = fullNameInp.value.trim();
        const nextShort = shortNameInp.value.trim();
        if (!nextFull || !nextShort) {
          showToast('Cần nhập đủ tên đầy đủ và tên viết tắt.');
          return;
        }
        saveNamesBtn.disabled = true;
        try {
          const resList = await Promise.all(
            group.rows.map((r) =>
              sb.rpc('update_subject_meta', {
                p_subject: r.id,
                p_name: nextShort,
                p_full_name: nextFull,
                p_visuals: null,
                p_update_visuals: false,
              })
            )
          );
          const err = resList.find((x) => x.error)?.error;
          if (err) throw err;
          showToast(typeof savedToast === 'function' ? savedToast(nextFull, nextShort) : savedToast);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await onSaved?.();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          saveNamesBtn.disabled = false;
        }
      },
    },
    'Lưu tên môn'
  );

  const regenVisualsBtn = showRegenVisuals
    ? h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: async () => {
            const nextFull = fullNameInp.value.trim() || group.fullName;
            const nextShort = shortNameInp.value.trim() || group.name;
            regenVisualsBtn.disabled = true;
            regenVisualsBtn.textContent = 'AI đang tạo...';
            try {
              const visuals = await generateSubjectVisuals(sb, { name: nextShort, fullName: nextFull });
              if (!visuals) {
                showToast('Chưa lấy được gợi ý từ AI, thử lại sau.');
                return;
              }
              const resList = await Promise.all(
                group.rows.map((r) =>
                  sb.rpc('update_subject_meta', {
                    p_subject: r.id,
                    p_name: nextShort,
                    p_full_name: nextFull,
                    p_visuals: visuals,
                    p_update_visuals: true,
                  })
                )
              );
              const err = resList.find((x) => x.error)?.error;
              if (err) throw err;
              showToast(`AI đã cập nhật biểu tượng 2D & vệ tinh 3D cho ${nextFull}.`);
              invalidateDataCache();
              loadForCurrentState({ force: true });
              await onSaved?.();
            } catch (err) {
              showToast(translateError(err));
            } finally {
              regenVisualsBtn.disabled = false;
              regenVisualsBtn.textContent = 'Tạo lại biểu tượng AI';
            }
          },
        },
        'Tạo lại biểu tượng AI'
      )
    : null;

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head is-multi-action' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, title),
      h('div', { className: 'kv-pill-row' }, regenVisualsBtn, saveNamesBtn)
    ),
    h('div', { className: 'kv-inline-form' }, fullNameInp, shortNameInp),
    desc ? h('p', { className: 'kv-app-meta', style: { margin: 0 } }, desc) : null
  );
}

/**
 * Thẻ chỉnh sửa màu sắc cho toàn bộ các khối của 1 nhóm môn.
 */
export function buildSubjectStyleEditorCard({
  sb,
  group,
  title = 'Màu sắc chung (cả 3 khối)',
  savedToast = null,
  onSaved,
} = {}) {
  const sample = group.rows[0] || {};
  const styleFields = createSubjectStyleFields({
    colorLight: sample.color_light || null,
    colorDark: sample.color_dark || null,
  });

  const saveStyleAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const { colorLight, colorDark } = styleFields.getValues();
        saveStyleAllBtn.disabled = true;
        try {
          const resList = await Promise.all(
            group.rows.map((r) =>
              sb.rpc('update_subject_style', {
                p_subject: r.id,
                p_color_light: colorLight,
                p_color_dark: colorDark,
              })
            )
          );
          const err = resList.find((x) => x.error)?.error;
          if (err) throw err;
          showToast(savedToast || `Đã lưu màu cho môn ${group.fullName}.`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await onSaved?.();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          saveStyleAllBtn.disabled = false;
        }
      },
    },
    'Lưu màu'
  );

  const element = h(
    'div',
    { className: 'kv-app-card kv-app-stack' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, title),
      saveStyleAllBtn
    ),
    styleFields.element
  );

  return {
    element,
    destroy: () => styleFields.destroy(),
  };
}

/**
 * Thẻ Ẩn / Hiện lại cả 3 khối và Xóa môn dùng chung cho Admin và Trường.
 */
export function buildSubjectVisibilityDangerCard({
  sb,
  group,
  title = 'Trạng thái hiển thị',
  desc = 'Chọn từng khối ở trên để quản lý bài học.',
  hideLabel = 'Ẩn cả 3 khối',
  showLabel = 'Hiện lại cả 3 khối',
  toastHidden = `Đã ẩn môn ${group?.name || ''}.`,
  toastShown = `Đã hiện lại môn ${group?.name || ''}.`,
  deleteButtonLabel = 'Xóa môn',
  deleteTitle = `Xóa môn ${group?.name || ''}?`,
  deleteMessage = `Xóa toàn bộ các khối của môn "${group?.name || ''}"? (Nếu đã có bài đóng góp, hãy dùng nút Ẩn.)`,
  deleteConfirmText = 'Xóa toàn bộ',
  toastDeleted = `Đã xóa môn ${group?.name || ''}.`,
  onAfterHide,
  onAfterDelete,
} = {}) {
  const allHidden = group.rows.every((r) => r.is_hidden);

  const toggleHideAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: async () => {
        toggleHideAllBtn.disabled = true;
        try {
          const resList = await Promise.all(
            group.rows.map((r) => sb.rpc('set_subject_hidden', { p_subject: r.id, p_hidden: !allHidden }))
          );
          const err = resList.find((x) => x.error)?.error;
          if (err) throw err;
          showToast(allHidden ? toastShown : toastHidden);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await onAfterHide?.();
        } catch (err) {
          showToast(translateError(err));
          toggleHideAllBtn.disabled = false;
        }
      },
    },
    allHidden ? showLabel : hideLabel
  );

  const deleteAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: deleteTitle,
          message: deleteMessage,
          confirmText: deleteConfirmText,
          danger: true,
          onConfirm: async () => {
            const resList = await Promise.all(group.rows.map((r) => sb.rpc('delete_subject', { p_subject: r.id })));
            const err = resList.find((x) => x.error)?.error;
            if (err) {
              showToast(translateError(err));
              return false;
            }
            showToast(toastDeleted);
            invalidateDataCache();
            loadForCurrentState({ force: true });
            await onAfterDelete?.();
            return true;
          },
        });
      },
    },
    deleteButtonLabel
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
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, title),
        desc ? h('p', { className: 'kv-app-meta', style: { margin: 0 } }, desc) : null
      ),
      h('div', { className: 'kv-pill-row' }, toggleHideAllBtn, deleteAllBtn)
    )
  );
}

/**
 * Bộ quản lý nav-stack cho màn chi tiết môn (Esc / Back quay về danh sách).
 */
export function createSubjectDetailNavController({ navId, bodyHost, isOpen, onBack }) {
  return {
    sync(open) {
      if (open) {
        pushNavLayer({
          id: navId,
          priority: NAV_PRIORITIES.SUBVIEW,
          trackHistory: false,
          isOpen: () => Boolean(isOpen() && bodyHost?.isConnected),
          onBack: () => {
            if (!isOpen()) return;
            onBack?.();
          },
        });
      } else {
        removeNavLayer(navId);
      }
    },
    clear() {
      removeNavLayer(navId);
    },
  };
}

/**
 * Thanh chuyển phạm vi khối lớp dùng chung (Chung 3 khối / Khối 10 / Khối 11 / Khối 12).
 */
export function buildGradeScopeSlidingTabs({
  activeKey = 'all',
  ariaLabel = 'Chọn phạm vi khối lớp',
  items = null,
  onChange,
} = {}) {
  return createSlidingTabs({
    className: 'is-full',
    ariaLabel,
    activeKey,
    items: items || [
      { key: 'all', label: 'Chung (3 khối)' },
      { key: '10', label: 'Khối 10' },
      { key: '11', label: 'Khối 11' },
      { key: '12', label: 'Khối 12' },
    ],
    onChange,
  });
}
