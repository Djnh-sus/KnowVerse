// src/features/admin/admin-subjects-tab.js — Tab "Môn hệ thống" trong Quản trị hệ thống.
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { renderLessonsManager } from './lessons-manager.js';
import {
  createSubjectStyleFields,
  generateSubjectVisuals,
  getMaxSubjectsPerGrade,
  getSubjectFullName,
  renderSubjectHead,
  suggestShortName,
} from './subject-style-picker.js';
import { renderSubjectDetailBadge } from './subject-ui-parts.js';
import { createGradeCheckPills, createSlidingTabs, iconArrowLeft } from '../../ui/select.js';
import { createUserPicker } from '../../ui/user-picker.js';
import { animateSubviewSwap } from '../../ui/list-rows.js';
import { h, clearEl, slugifyVi, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { pushNavLayer, removeNavLayer, NAV_PRIORITIES } from '../../app/nav-stack.js';
import { showToast } from '../../ui/toast.js';

export function groupSubjectsBySlug(rows) {
  const map = new Map();
  for (const s of rows || []) {
    const key = s.slug || s.name;
    if (!map.has(key)) {
      map.set(key, {
        slug: s.slug || slugifyVi(s.name),
        name: s.name,
        fullName: getSubjectFullName(s),
        byGrade: new Map(),
        rows: [],
      });
    }
    const g = map.get(key);
    g.rows.push(s);
    g.byGrade.set(Number(s.grade_id), s);
  }
  return Array.from(map.values());
}

function countByGrade(rows) {
  const counts = { 10: 0, 11: 0, 12: 0 };
  for (const r of rows || []) {
    const gr = Number(r.grade_id);
    if (gr in counts) counts[gr] += 1;
  }
  return counts;
}

function buildCreateSystemSubjectDrawer(sb, getCachedSubs, onCreated) {
  const maxPerGrade = getMaxSubjectsPerGrade();
  const fullNameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 80,
    placeholder: 'Tên đầy đủ (VD: Tiếng Anh, Ngữ văn)',
  });
  const shortNameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 16,
    placeholder: 'Tên tắt 3D (VD: Anh, ≤ 6 ký tự)',
    style: { maxWidth: '210px' },
  });
  const slugInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 40,
    placeholder: 'Mã slug (tự sinh)',
    style: { maxWidth: '175px' },
  });
  let shortTouched = false;
  let slugTouched = false;
  fullNameInput.addEventListener('input', () => {
    if (!shortTouched) shortNameInput.value = suggestShortName(fullNameInput.value);
    if (!slugTouched) slugInput.value = slugifyVi(fullNameInput.value);
  });
  shortNameInput.addEventListener('input', () => {
    shortTouched = Boolean(shortNameInput.value.trim());
  });
  slugInput.addEventListener('input', () => {
    slugTouched = Boolean(slugInput.value.trim());
  });

  const gradePills = createGradeCheckPills({ grades: [10, 11, 12], initial: [10, 11, 12] });
  const styleFields = createSubjectStyleFields();
  const capMeta = h('p', { className: 'kv-app-meta', style: { margin: 0 } }, '');

  const syncCapacityHint = () => {
    const c = countByGrade(getCachedSubs());
    capMeta.textContent = `Số môn hiện có (tối đa ${maxPerGrade} môn/khối): Khối 10 (${c[10]}/${maxPerGrade}) · Khối 11 (${c[11]}/${maxPerGrade}) · Khối 12 (${c[12]}/${maxPerGrade})`;
  };
  syncCapacityHint();

  const createDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const toggleAddBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        createDrawer.hidden = !createDrawer.hidden;
        toggleAddBtn.textContent = createDrawer.hidden ? '+ Thêm môn mới' : 'Đóng khung thêm';
        if (!createDrawer.hidden) {
          syncCapacityHint();
          requestAnimationFrame(() => fullNameInput.focus());
        }
      },
    },
    '+ Thêm môn mới'
  );

  const createSubBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const fullName = fullNameInput.value.trim();
        const shortName = (shortNameInput.value.trim() || suggestShortName(fullName) || fullName).trim();
        const slug = (slugInput.value.trim() || slugifyVi(fullName || shortName)).toLowerCase();
        const grades = gradePills.getSelected();
        if (!fullName || !shortName || !slug || !grades.length) {
          showToast('Cần nhập tên đầy đủ, tên tắt 3D, mã slug và chọn ít nhất 1 khối.');
          return;
        }
        const existing = getCachedSubs();
        const counts = countByGrade(existing);
        const fullGrades = grades.filter((gr) => (counts[gr] || 0) >= maxPerGrade);
        if (fullGrades.length) {
          showToast(`Khối ${fullGrades.join(', ')} đã đạt tối đa ${maxPerGrade} môn (4 vòng quỹ đạo 3D). Không thể thêm mới.`);
          return;
        }
        const normShort = shortName.toLowerCase();
        const normFull = fullName.toLowerCase();
        const conflict = existing.find((s) => {
          if (!grades.includes(Number(s.grade_id))) return false;
          const sShort = String(s.name || '').trim().toLowerCase();
          const sFull = getSubjectFullName(s).toLowerCase();
          return sShort === normShort || sFull === normFull || sShort === normFull || sFull === normShort;
        });
        if (conflict) {
          showToast(`Tên môn "${fullName}" hoặc tên tắt "${shortName}" đã tồn tại ở Khối ${conflict.grade_id}.`);
          return;
        }

        const { colorLight, colorDark } = styleFields.getValues();
        createSubBtn.disabled = true;
        createSubBtn.textContent = 'Đang chọn biểu tượng AI...';
        try {
          const visuals = await generateSubjectVisuals(sb, { name: shortName, fullName });
          createSubBtn.textContent = 'Đang tạo môn...';
          const res = await sb.rpc('admin_create_subject', {
            p_name: shortName,
            p_slug: slug,
            p_grades: grades,
            p_color_light: colorLight,
            p_color_dark: colorDark,
            p_full_name: fullName,
            p_visuals: visuals,
          });
          if (res.error) throw res.error;
          fullNameInput.value = '';
          shortNameInput.value = '';
          slugInput.value = '';
          shortTouched = false;
          slugTouched = false;
          gradePills.reset();
          styleFields.reset();
          createDrawer.hidden = true;
          toggleAddBtn.textContent = '+ Thêm môn mới';
          showToast(`Đã tạo môn ${fullName} (${shortName}).`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await onCreated();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          createSubBtn.disabled = false;
          createSubBtn.textContent = 'Tạo môn';
        }
      },
    },
    'Tạo môn'
  );

  createDrawer.append(
    h('span', { className: 'kv-app-card-title' }, 'Thêm môn học hệ thống'),
    h('div', { className: 'kv-inline-form' }, fullNameInput, shortNameInput, slugInput),
    h('div', { className: 'kv-inline-form', style: { justifyContent: 'space-between' } }, gradePills.element),
    capMeta,
    styleFields.element,
    h(
      'p',
      { className: 'kv-app-meta', style: { margin: 0 } },
      'Tự động gợi ý biểu tượng 2D và vệ tinh 3D theo tên môn học.'
    ),
    h('div', { className: 'kv-app-actions-end' }, createSubBtn)
  );

  return { createDrawer, toggleAddBtn, syncCapacityHint, destroy: () => styleFields.destroy() };
}

function renderSystemSubjectAllGradesScope(subStage, {
  sb,
  group,
  cachedMgrsBySub,
  localCleanups,
  onClearActiveSubject,
  reloadAndRender,
}) {
  const sample = group.rows[0];
  const isCoreSubject = ['toan', 'ly', 'hoa', 'sinh', 'tin'].includes(group.slug);
  const fullNameInp = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 80,
    placeholder: 'Tên đầy đủ (VD: Tin học)',
    value: group.fullName,
  });
  const shortNameInp = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 16,
    placeholder: 'Tên tắt 3D (VD: Tin)',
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
          showToast('Cần nhập đủ tên đầy đủ và tên tắt 3D.');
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
          showToast(`Đã cập nhật tên môn: ${nextFull} (${nextShort}).`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await reloadAndRender(0);
        } catch (err) {
          showToast(translateError(err));
        } finally {
          saveNamesBtn.disabled = false;
        }
      },
    },
    'Lưu tên môn'
  );

  const regenVisualsBtn = !isCoreSubject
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
              await reloadAndRender(0);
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

  const styleFields = createSubjectStyleFields({
    colorLight: sample.color_light || null,
    colorDark: sample.color_dark || null,
  });
  localCleanups.push(() => styleFields.destroy());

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
          showToast(`Đã lưu màu cho toàn bộ các khối môn ${group.fullName}.`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await reloadAndRender(0);
        } catch (err) {
          showToast(translateError(err));
        } finally {
          saveStyleAllBtn.disabled = false;
        }
      },
    },
    'Lưu màu'
  );

  const mgrMap = new Map();
  for (const r of group.rows) {
    for (const m of cachedMgrsBySub.get(r.id) || []) {
      if (!mgrMap.has(m.user_id)) {
        mgrMap.set(m.user_id, {
          user_id: m.user_id,
          name: m.profiles?.display_name || m.user_id,
          grades: [],
        });
      }
      mgrMap.get(m.user_id).grades.push(r.grade_id);
    }
  }

  const pickerDrawer = h('div', { hidden: true, style: { marginTop: '8px' } });
  const picker = createUserPicker({
    placeholder: 'Tìm theo tên hoặc email để gán Quản lý môn cho cả 3 khối...',
    actionLabel: 'Gán cả 3 khối',
    onSelect: async (u) => {
      const { error } = await sb.rpc('admin_set_subject_manager_by_slug', {
        p_slug: group.slug,
        p_user: u.id,
        p_on: true,
      });
      if (error) showToast(translateError(error));
      else {
        showToast(`Đã gán ${u.display_name} quản lý môn ${group.name} trên mọi khối.`);
        await reloadAndRender(0);
      }
    },
  });
  localCleanups.push(() => picker.destroy());
  pickerDrawer.appendChild(picker.element);

  const toggleMgrBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        pickerDrawer.hidden = !pickerDrawer.hidden;
        toggleMgrBtn.textContent = pickerDrawer.hidden ? '+ Thêm Quản lý môn' : 'Đóng';
      },
    },
    '+ Thêm Quản lý môn'
  );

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
          showToast(allHidden ? `Đã hiện lại môn ${group.name} ở cả 3 khối.` : `Đã ẩn môn ${group.name} ở cả 3 khối.`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await reloadAndRender(0);
        } catch (err) {
          showToast(translateError(err));
          toggleHideAllBtn.disabled = false;
        }
      },
    },
    allHidden ? 'Hiện lại cả 3 khối' : 'Ẩn cả 3 khối'
  );

  const deleteAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: `Xóa môn ${group.name} ở mọi khối?`,
          message: `Xóa toàn bộ các khối của môn "${group.name}"? (Nếu đã có bài đóng góp, hãy dùng nút Ẩn cả 3 khối.)`,
          confirmText: 'Xóa toàn bộ',
          danger: true,
          onConfirm: async () => {
            const resList = await Promise.all(group.rows.map((r) => sb.rpc('delete_subject', { p_subject: r.id })));
            const err = resList.find((x) => x.error)?.error;
            if (err) {
              showToast(translateError(err));
              return false;
            }
            showToast(`Đã xóa môn ${group.name}.`);
            onClearActiveSubject();
            invalidateDataCache();
            loadForCurrentState({ force: true });
            await reloadAndRender(-1);
            return true;
          },
        });
      },
    },
    'Xóa môn'
  );

  subStage.append(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h(
        'div',
        { className: 'kv-q-head is-multi-action' },
        h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Tên hiển thị (cả 3 khối)'),
        h('div', { className: 'kv-pill-row' }, regenVisualsBtn, saveNamesBtn)
      ),
      h('div', { className: 'kv-inline-form' }, fullNameInp, shortNameInp),
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        'Tên đầy đủ dùng cho danh sách và thẻ môn; tên viết tắt dùng khi hiển thị gọn.'
      )
    ),
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h(
        'div',
        { className: 'kv-q-head is-single-action' },
        h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Màu sắc chung (cả 3 khối)'),
        saveStyleAllBtn
      ),
      styleFields.element
    ),
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h(
        'div',
        { className: 'kv-q-head is-single-action' },
        h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Người quản lý môn (áp dụng mọi khối)'),
        toggleMgrBtn
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        mgrMap.size
          ? Array.from(mgrMap.values()).map((m) =>
              h(
                'span',
                { className: 'kv-chip' },
                `${m.name} (Khối ${m.grades.sort().join(',')}) `,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-author-inline',
                    style: { marginLeft: '4px', textDecoration: 'none' },
                    title: 'Gỡ khỏi cả 3 khối',
                    onClick: async () => {
                      const { error } = await sb.rpc('admin_set_subject_manager_by_slug', {
                        p_slug: group.slug,
                        p_user: m.user_id,
                        p_on: false,
                      });
                      if (error) showToast(translateError(error));
                      else {
                        showToast('Đã gỡ quyền quản lý môn.');
                        await reloadAndRender(0);
                      }
                    },
                  },
                  '×'
                )
              )
            )
          : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán người quản lý nào.')
      ),
      pickerDrawer
    ),
    h(
      'div',
      { className: 'kv-app-card' },
      h(
        'div',
        { className: 'kv-q-head is-multi-action' },
        h(
          'div',
          null,
          h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Trạng thái hiển thị toàn hệ thống'),
          h(
            'p',
            { className: 'kv-app-meta', style: { margin: 0 } },
            'Chọn từng khối ở trên để quản lý bài học.'
          )
        ),
        h('div', { className: 'kv-pill-row' }, toggleHideAllBtn, deleteAllBtn)
      )
    )
  );
}

function renderSystemSubjectSingleGradeScope(subStage, {
  sb,
  group,
  gradeNum,
  cachedMgrsBySub,
  localCleanups,
  reloadAndRender,
}) {
  const sample = group.rows[0];
  const subRow = group.byGrade.get(gradeNum);

  if (!subRow) {
    subStage.appendChild(
      renderStateBox('empty', `Môn ${group.name} hiện chưa bật ở Khối ${gradeNum}.`, {
        label: `+ Bật cho Khối ${gradeNum}`,
        onClick: async () => {
          try {
            const { error } = await sb.rpc('admin_create_subject', {
              p_name: group.name,
              p_slug: group.slug,
              p_grades: [gradeNum],
              p_color_light: sample.color_light || null,
              p_color_dark: sample.color_dark || null,
              p_full_name: group.fullName || null,
              p_visuals: sample.visuals || null,
            });
            if (error) throw error;
            showToast(`Đã mở môn ${group.name} cho Khối ${gradeNum}.`);
            invalidateDataCache();
            loadForCurrentState({ force: true });
            await reloadAndRender(0);
          } catch (err) {
            showToast(translateError(err));
          }
        },
      })
    );
    return;
  }

  const gradeMgrs = cachedMgrsBySub.get(subRow.id) || [];
  const gradePickerHost = h('div', { hidden: true, style: { marginTop: '8px' } });
  const gradePicker = createUserPicker({
    placeholder: `Tìm tài khoản để gán Quản lý môn ${group.name} Khối ${gradeNum}...`,
    actionLabel: `Gán Khối ${gradeNum}`,
    onSelect: async (u) => {
      const { error } = await sb.rpc('admin_set_subject_manager', {
        p_subject: subRow.id,
        p_user: u.id,
        p_on: true,
      });
      if (error) showToast(translateError(error));
      else {
        showToast(`Đã gán ${u.display_name} cho ${group.name} Khối ${gradeNum}.`);
        await reloadAndRender(0);
      }
    },
  });
  gradePickerHost.appendChild(gradePicker.element);

  const toggleGradeMgrBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: () => {
        gradePickerHost.hidden = !gradePickerHost.hidden;
        toggleGradeMgrBtn.textContent = gradePickerHost.hidden ? '+ Thêm Quản lý khối này' : 'Đóng';
      },
    },
    '+ Thêm Quản lý khối này'
  );

  const hideGradeBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm',
      onClick: async () => {
        const { error } = await sb.rpc('set_subject_hidden', {
          p_subject: subRow.id,
          p_hidden: !subRow.is_hidden,
        });
        if (error) showToast(translateError(error));
        else {
          showToast(subRow.is_hidden ? `Đã hiện ${group.name} Khối ${gradeNum}.` : `Đã ẩn ${group.name} Khối ${gradeNum}.`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await reloadAndRender(0);
        }
      },
    },
    subRow.is_hidden ? 'Hiện lại khối này' : 'Ẩn khối này'
  );

  const delGradeBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-danger is-sm',
      onClick: () => {
        openConfirmDialog({
          title: `Xóa ${group.name} (Khối ${gradeNum})?`,
          message: 'Chỉ xóa được nếu khối này chưa có bài đóng góp.',
          confirmText: 'Xóa khối này',
          danger: true,
          onConfirm: async () => {
            const { error } = await sb.rpc('delete_subject', { p_subject: subRow.id });
            if (error) {
              showToast(translateError(error));
              return false;
            }
            showToast(`Đã xóa ${group.name} Khối ${gradeNum}.`);
            invalidateDataCache();
            loadForCurrentState({ force: true });
            await reloadAndRender(0);
            return true;
          },
        });
      },
    },
    'Xóa khối này'
  );

  const lessonsCard = h('div', { className: 'kv-app-card kv-app-stack' });
  const lessonsDestroy = renderLessonsManager(lessonsCard, { fixedSubjectId: subRow.id });
  localCleanups.push(() => gradePicker.destroy(), () => lessonsDestroy?.());

  subStage.append(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack kv-assign-card' },
      h(
        'div',
        { className: 'kv-assign-card-head is-multi-action' },
        h(
          'div',
          { className: 'kv-assign-card-info' },
          h(
            'div',
            { className: 'kv-pill-row' },
            h('h4', { className: 'kv-assign-card-title' }, `Khối ${gradeNum} · ${group.name}`),
            subRow.is_hidden ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn') : null
          ),
          h('p', { className: 'kv-assign-card-desc' }, 'Gán người quản lý hoặc bật, tắt môn cho khối này.')
        ),
        h('div', { className: 'kv-pill-row' }, toggleGradeMgrBtn, hideGradeBtn, delGradeBtn)
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        gradeMgrs.length
          ? gradeMgrs.map((m) =>
              h(
                'span',
                { className: 'kv-chip' },
                `${m.profiles?.display_name || m.user_id} `,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-author-inline',
                    style: { marginLeft: '4px', textDecoration: 'none' },
                    onClick: async () => {
                      const { error } = await sb.rpc('admin_set_subject_manager', {
                        p_subject: subRow.id,
                        p_user: m.user_id,
                        p_on: false,
                      });
                      if (error) showToast(translateError(error));
                      else {
                        showToast('Đã gỡ quản lý môn.');
                        await reloadAndRender(0);
                      }
                    },
                  },
                  '×'
                )
              )
            )
          : h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa gán quản lý môn ở khối này.')
      ),
      gradePickerHost
    ),
    lessonsCard
  );
}

export async function renderAdminSubjectsTab({ sb, bodyHost, ws, setSubCleanup }) {
  clearEl(bodyHost);
  let subFilter = '';
  let cachedSubs = [];
  let cachedMgrsBySub = new Map();
  let activeSubjectSlug = null;
  let activeGradeScope = 'all';
  let detailCleanup = null;

  const has05b = await probeSchema05b(sb);

  const runDetailCleanup = () => {
    if (!detailCleanup) return;
    try {
      detailCleanup();
    } catch {
      // Bỏ qua
    }
    detailCleanup = null;
  };

  const DETAIL_NAV_ID = 'kv-admin-subject-detail';

  const syncDetailNavLayer = (isDetailOpen) => {
    if (isDetailOpen) {
      pushNavLayer({
        id: DETAIL_NAV_ID,
        priority: NAV_PRIORITIES.SUBVIEW,
        trackHistory: false,
        isOpen: () => Boolean(activeSubjectSlug && bodyHost.isConnected),
        onBack: () => {
          if (!activeSubjectSlug) return;
          activeSubjectSlug = null;
          renderView(-1);
        },
      });
    } else {
      removeNavLayer(DETAIL_NAV_ID);
    }
  };

  setSubCleanup(() => {
    removeNavLayer(DETAIL_NAV_ID);
    runDetailCleanup();
  });

  async function fetchSubjectsData() {
    let subRes;
    if (has05b) {
      subRes = await sb
        .from('subjects')
        .select('id, grade_id, name, full_name, slug, sort, is_hidden, school_id, color_light, color_dark, visuals')
        .is('school_id', null)
        .order('sort')
        .order('grade_id');
      if (subRes.error && isMissingSchemaError(subRes.error)) {
        subRes = await sb
          .from('subjects')
          .select('id, grade_id, name, slug, sort, is_hidden, school_id')
          .is('school_id', null)
          .order('sort')
          .order('grade_id');
      }
    } else {
      subRes = await sb.from('subjects').select('id, grade_id, name, slug, sort').order('sort').order('grade_id');
    }
    if (subRes.error) throw subRes.error;

    const mgrRes = has05b
      ? await sb
          .from('subject_managers')
          .select('subject_id, user_id, profiles!subject_managers_user_id_fkey(display_name)')
          .range(0, 299)
      : { data: [] };

    cachedSubs = subRes.data || [];
    cachedMgrsBySub = new Map();
    for (const m of mgrRes.data || []) {
      if (!cachedMgrsBySub.has(m.subject_id)) cachedMgrsBySub.set(m.subject_id, []);
      cachedMgrsBySub.get(m.subject_id).push(m);
    }
  }

  function renderListView() {
    runDetailCleanup();
    const { createDrawer, toggleAddBtn, syncCapacityHint, destroy } = buildCreateSystemSubjectDrawer(
      sb,
      () => cachedSubs,
      () => reloadAndRender(0)
    );
    detailCleanup = destroy;

    const summaryMeta = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
    const listWrap = h('div', { className: 'kv-app-stack' });

    function drawGroupedList() {
      clearEl(listWrap);
      syncCapacityHint();
      const groups = groupSubjectsBySlug(cachedSubs);
      summaryMeta.textContent = `${groups.length} môn hệ thống · Bấm vào môn để chỉnh tên, màu, khối, quản lý môn và bài học`;

      const q = subFilter.toLowerCase();
      const filtered = q ? groups.filter((g) => `${g.fullName} ${g.name} ${g.slug}`.toLowerCase().includes(q)) : groups;

      if (!filtered.length) {
        listWrap.appendChild(
          renderStateBox('empty', q ? 'Không tìm thấy môn học phù hợp.' : 'Chưa có môn hệ thống nào.')
        );
        return;
      }

      filtered.forEach((g) => {
        const sample = g.rows[0];
        const activeGrades = [10, 11, 12].filter((gr) => g.byGrade.has(gr));
        const hiddenCount = g.rows.filter((r) => r.is_hidden).length;

        const uniqMgrNames = new Set();
        for (const r of g.rows) {
          for (const m of cachedMgrsBySub.get(r.id) || []) {
            uniqMgrNames.add(m.profiles?.display_name || m.user_id);
          }
        }
        const mgrSummary = uniqMgrNames.size
          ? `Quản lý môn: ${Array.from(uniqMgrNames).join(', ')}`
          : 'Chưa gán quản lý môn';

        const openSub = () => {
          activeSubjectSlug = g.slug;
          activeGradeScope = 'all';
          renderView(1);
        };

        listWrap.appendChild(
          h(
            'div',
            {
              className: 'kv-subject-group-card',
              role: 'button',
              tabindex: '0',
              onClick: openSub,
              onKeydown: (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openSub();
                }
              },
            },
            renderSubjectHead({
              subject: sample,
              name: g.name,
              fullName: g.fullName,
              extraBadges: [
                h('span', { className: 'kv-chip' }, `Khối ${activeGrades.join(' · ')}`),
                hiddenCount === g.rows.length
                  ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn')
                  : hiddenCount > 0
                    ? h('span', { className: 'kv-review-pill is-warn' }, `Ẩn ${hiddenCount} khối`)
                    : null,
              ],
              meta: mgrSummary,
            }),
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: (e) => {
                  e.stopPropagation();
                  openSub();
                },
              },
              'Quản lý môn →'
            )
          )
        );
      });
    }

    ws.setTopBar({
      title: 'Môn học hệ thống',
      searchPlaceholder: 'Tìm môn hệ thống theo tên hoặc mã...',
      searchValue: subFilter,
      debounceMs: 120,
      onSearch: (q) => {
        subFilter = String(q || '').trim();
        drawGroupedList();
      },
    });

    clearEl(bodyHost);
    bodyHost.append(
      h('div', { className: 'kv-q-head is-single-action' }, summaryMeta, toggleAddBtn),
      createDrawer,
      listWrap
    );
    drawGroupedList();
  }

  function renderDetailView(group) {
    runDetailCleanup();
    const sample = group.rows[0];
    const cleanups = [];
    detailCleanup = () => cleanups.forEach((fn) => fn());

    const backBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-back-pill',
        onClick: () => {
          activeSubjectSlug = null;
          renderView(-1);
        },
      },
      iconArrowLeft(),
      'Quay về'
    );

    ws.setTopBar({ title: `Môn ${group.fullName}` });
    clearEl(bodyHost);

    const subStage = h('div', { className: 'kv-app-stack' });
    let innerCleanup = null;
    cleanups.push(() => innerCleanup?.());

    function drawScopeStage(animate = false) {
      innerCleanup?.();
      innerCleanup = null;
      clearEl(subStage);
      if (animate) animateSubviewSwap(subStage, 1);

      const localCleanups = [];
      innerCleanup = () => localCleanups.forEach((fn) => fn());

      if (activeGradeScope === 'all') {
        renderSystemSubjectAllGradesScope(subStage, {
          sb,
          group,
          cachedMgrsBySub,
          localCleanups,
          onClearActiveSubject: () => {
            activeSubjectSlug = null;
          },
          reloadAndRender,
        });
        return;
      }

      renderSystemSubjectSingleGradeScope(subStage, {
        sb,
        group,
        gradeNum: Number(activeGradeScope),
        cachedMgrsBySub,
        localCleanups,
        reloadAndRender,
      });
    }

    const gradeTabs = createSlidingTabs({
      className: 'is-full',
      ariaLabel: 'Chọn phạm vi khối lớp',
      activeKey: activeGradeScope,
      items: [
        { key: 'all', label: 'Chung (3 khối)' },
        { key: '10', label: 'Khối 10' },
        { key: '11', label: 'Khối 11' },
        { key: '12', label: 'Khối 12' },
      ],
      onChange: (key) => {
        activeGradeScope = key;
        drawScopeStage(true);
      },
    });
    cleanups.push(() => gradeTabs.destroy());

    bodyHost.append(
      h(
        'div',
        { className: 'kv-subview-bar' },
        backBtn,
        renderSubjectDetailBadge({
          subject: sample,
          name: group.fullName,
          badgeEl: h(
            'div',
            { className: 'kv-pill-row' },
            h('span', { className: 'kv-chip' }, `Mã: ${group.slug}`)
          ),
        })
      ),
      gradeTabs.element,
      subStage
    );

    drawScopeStage(false);
  }

  function renderView(dir = 0) {
    ws.scrollToTop();
    if (activeSubjectSlug) {
      const groups = groupSubjectsBySlug(cachedSubs);
      const target = groups.find((g) => g.slug === activeSubjectSlug);
      if (target) {
        renderDetailView(target);
        syncDetailNavLayer(true);
        if (dir !== 0) animateSubviewSwap(bodyHost, dir);
        return;
      }
      activeSubjectSlug = null;
    }
    syncDetailNavLayer(false);
    renderListView();
    if (dir !== 0) animateSubviewSwap(bodyHost, dir);
  }

  async function reloadAndRender(dir = 0, initialSwap = false) {
    try {
      await fetchSubjectsData();
      if (initialSwap) {
        await swapLoadingToContent(bodyHost, () => renderView(0));
      } else {
        renderView(dir);
      }
    } catch (err) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn hệ thống...'));
  await reloadAndRender(0, true);
}
