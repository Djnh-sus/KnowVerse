// src/features/school/school-subjects-tab.js — Tab "Môn học" của trường (GV bộ môn, môn riêng, bài học).
import { isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { renderLessonsManager } from '../admin/lessons-manager.js';
import {
  createSubjectStyleFields,
  generateSubjectVisuals,
  getMaxSubjectsPerGrade,
  getSubjectFullName,
  openSubjectStyleModal,
  renderSubjectHead,
  suggestShortName,
} from '../admin/subject-style-picker.js';
import {
  renderSubjectDetailBadge,
  renderTeacherAssignCard,
} from '../admin/subject-ui-parts.js';
import {
  createCustomSelect,
  createMultiSelectDropdown,
  buildTeacherSelectConfig,
  createCheckPill,
  createSlidingTabs,
  iconArrowLeft,
} from '../../ui/select.js';
import { animateSubviewSwap } from '../../ui/list-rows.js';
import { h, clearEl, slugifyVi, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

export function groupSchoolSubjects(rows, activeSchoolId) {
  const map = new Map();
  for (const s of rows || []) {
    const isCustom = Boolean(s.school_id && s.school_id === activeSchoolId);
    if (!isCustom && s.is_hidden) continue;
    const baseSlug = (s.slug || slugifyVi(s.name)).toLowerCase();
    const key = `${isCustom ? 'custom' : 'sys'}:${baseSlug}`;
    if (!map.has(key)) {
      map.set(key, {
        key,
        slug: baseSlug,
        name: s.name,
        fullName: getSubjectFullName(s),
        isCustom,
        byGrade: new Map(),
        rows: [],
      });
    }
    const g = map.get(key);
    g.rows.push(s);
    g.byGrade.set(Number(s.grade_id), s);
  }
  return Array.from(map.values()).sort((a, b) => {
    if (a.isCustom !== b.isCustom) return a.isCustom ? -1 : 1;
    return (a.rows[0]?.sort ?? 0) - (b.rows[0]?.sort ?? 0) || a.name.localeCompare(b.name, 'vi');
  });
}

function countSchoolVisibleByGrade(rows, activeSchoolId) {
  const counts = { 10: 0, 11: 0, 12: 0 };
  for (const r of rows || []) {
    const isCustom = Boolean(r.school_id && r.school_id === activeSchoolId);
    if (!isCustom && r.is_hidden) continue;
    const gr = Number(r.grade_id);
    if (gr in counts) counts[gr] += 1;
  }
  return counts;
}

function buildCreateCustomSubjectDrawer({
  sb,
  activeSchoolId,
  getCachedSubs,
  getCachedClassesByGrade,
  getHasClassSubjects,
  localCleanups,
  onCreated,
}) {
  const maxPerGrade = getMaxSubjectsPerGrade();
  const fullNameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 80,
    placeholder: 'Tên đầy đủ môn riêng (VD: Chuyên đề STEM)',
  });
  const shortNameInput = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 16,
    placeholder: 'Tên viết tắt (VD: STEM, tối đa 6 ký tự)',
    style: { maxWidth: '220px' },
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

  // Chọn khối hàng dọc (ô tích lớn hơn), tích khối nào thì hiện khung thả xuống chọn nhiều lớp của khối đó kế bên
  const gradeRowControllers = [10, 11, 12].map((g) => {
    const pickerWrap = h('div', { className: 'kv-grade-class-picker' });
    const clsDropdown = createMultiSelectDropdown({
      options: [],
      values: [],
      placeholder: `Chọn lớp Khối ${g} (tùy chọn)...`,
      emptyText: 'Không có lớp học',
      summaryUnit: 'lớp',
      ariaLabel: `Chọn lớp Khối ${g} hiển thị môn`,
    });
    localCleanups.push(() => clsDropdown.destroy());
    pickerWrap.appendChild(clsDropdown.element);

    const pill = createCheckPill({
      label: `Khối ${g}`,
      checked: true,
      onChange: (checked) => {
        pickerWrap.hidden = !checked;
        if (!checked) clsDropdown.close();
      },
    });
    pill.element.classList.add('is-grade-lg');

    const row = h('div', { className: 'kv-grade-class-row' }, pill.element, pickerWrap);
    return { grade: g, pill, pickerWrap, clsDropdown, row };
  });

  const syncGradeClassOptions = (resetSelection = false) => {
    const byGrade = getCachedClassesByGrade?.() || new Map();
    gradeRowControllers.forEach(({ grade, clsDropdown }) => {
      const clsList = byGrade.get(grade) || [];
      const opts = clsList.map((c) => ({ value: c.id, label: `Lớp ${c.name}` }));
      clsDropdown.setOptions(opts, resetSelection ? [] : undefined);
    });
  };
  syncGradeClassOptions(true);

  const gradeClassStack = h(
    'div',
    { className: 'kv-grade-class-stack' },
    gradeRowControllers.map((r) => r.row)
  );

  const styleFields = createSubjectStyleFields();
  localCleanups.push(() => styleFields.destroy());
  const capMeta = h('p', { className: 'kv-app-meta', style: { margin: 0 } }, '');

  const syncCapacityHint = () => {
    const c = countSchoolVisibleByGrade(getCachedSubs(), activeSchoolId);
    capMeta.textContent = `Số môn hiện có (tối đa ${maxPerGrade} môn/khối): Khối 10 (${c[10]}/${maxPerGrade}) · Khối 11 (${c[11]}/${maxPerGrade}) · Khối 12 (${c[12]}/${maxPerGrade})`;
  };
  syncCapacityHint();

  const createDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const toggleCreateBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        createDrawer.hidden = !createDrawer.hidden;
        toggleCreateBtn.textContent = createDrawer.hidden ? '+ Tạo môn riêng' : 'Đóng khung tạo';
        if (!createDrawer.hidden) {
          syncCapacityHint();
          syncGradeClassOptions(false);
          requestAnimationFrame(() => fullNameInput.focus());
        }
      },
    },
    '+ Tạo môn riêng'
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
        const selectedRows = gradeRowControllers.filter((r) => r.pill.checked);
        const grades = selectedRows.map((r) => r.grade);
        if (!fullName || !shortName || !slug || !grades.length) {
          showToast('Cần nhập tên môn, tên viết tắt, đường dẫn và chọn ít nhất 1 khối.');
          return;
        }
        const existing = getCachedSubs();
        const counts = countSchoolVisibleByGrade(existing, activeSchoolId);
        const fullGrades = grades.filter((gr) => (counts[gr] || 0) >= maxPerGrade);
        if (fullGrades.length) {
          showToast(`Khối ${fullGrades.join(', ')} đã đạt tối đa ${maxPerGrade} môn. Không thể thêm mới.`);
          return;
        }
        const normShort = shortName.toLowerCase();
        const normFull = fullName.toLowerCase();
        const conflict = existing.find((s) => {
          if (!grades.includes(Number(s.grade_id))) return false;
          const isCustom = Boolean(s.school_id && s.school_id === activeSchoolId);
          if (!isCustom && s.is_hidden) return false;
          const sShort = String(s.name || '').trim().toLowerCase();
          const sFull = getSubjectFullName(s).toLowerCase();
          return sShort === normShort || sFull === normFull || sShort === normFull || sFull === normShort;
        });
        if (conflict) {
          showToast(`Tên môn "${fullName}" hoặc tên tắt "${shortName}" đã tồn tại ở Khối ${conflict.grade_id}. Hãy đặt tên khác để tránh trùng.`);
          return;
        }
        const { colorLight, colorDark } = styleFields.getValues();
        const classIdsByGrade = new Map(selectedRows.map((r) => [r.grade, r.clsDropdown.getValues()]));

        createSubBtn.disabled = true;
        createSubBtn.textContent = 'Đang chọn biểu tượng AI...';
        try {
          const visuals = await generateSubjectVisuals(sb, { name: shortName, fullName });
          createSubBtn.textContent = 'Đang tạo môn riêng...';
          const res = await sb.rpc('school_create_subject', {
            p_school: activeSchoolId,
            p_name: shortName,
            p_slug: slug,
            p_grades: grades,
            p_color_light: colorLight,
            p_color_dark: colorDark,
            p_full_name: fullName,
            p_visuals: visuals,
          });
          if (res.error) throw res.error;

          // Gán các lớp đã chọn cho từng khối vừa tạo (nếu không chọn lớp nào thì môn để rỗng lớp, có thể bật sau)
          const hasAnyPickedClasses = Array.from(classIdsByGrade.values()).some((arr) => arr.length > 0);
          if (getHasClassSubjects?.() !== false && hasAnyPickedClasses) {
            const { data: createdRows } = await sb
              .from('subjects')
              .select('id, grade_id')
              .eq('school_id', activeSchoolId)
              .eq('slug', slug)
              .in('grade_id', grades);

            if (Array.isArray(createdRows) && createdRows.length > 0) {
              for (const row of createdRows) {
                const pickedIds = classIdsByGrade.get(Number(row.grade_id)) || [];
                if (!pickedIds.length) continue;
                const { error: csErr } = await sb.rpc('set_subject_classes', {
                  p_school: activeSchoolId,
                  p_subject: row.id,
                  p_class_ids: pickedIds,
                });
                if (csErr && !isMissingSchemaError(csErr)) {
                  showToast(translateError(csErr));
                }
              }
            }
          }

          fullNameInput.value = '';
          shortNameInput.value = '';
          slugInput.value = '';
          shortTouched = false;
          slugTouched = false;
          gradeRowControllers.forEach((r) => {
            r.pill.checked = true;
            r.pickerWrap.hidden = false;
            r.clsDropdown.setValues([]);
          });
          styleFields.reset();
          createDrawer.hidden = true;
          toggleCreateBtn.textContent = '+ Tạo môn riêng';
          showToast(`Đã tạo môn riêng "${fullName}" (${shortName}).`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await onCreated();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          createSubBtn.disabled = false;
          createSubBtn.textContent = 'Tạo môn riêng';
        }
      },
    },
    'Tạo môn riêng'
  );

  createDrawer.append(
    h('span', { className: 'kv-app-card-title' }, 'Tạo môn riêng của trường (chỉ thành viên trường thấy)'),
    h('div', { className: 'kv-inline-form' }, fullNameInput, shortNameInput, slugInput),
    h(
      'div',
      { className: 'kv-app-field' },
      h('span', { className: 'kv-app-label' }, 'Chọn khối & lớp hiển thị môn'),
      gradeClassStack
    ),
    capMeta,
    styleFields.element,
    h(
      'p',
      { className: 'kv-app-meta', style: { margin: 0 } },
      'Biểu tượng môn học được tự động gợi ý theo tên môn.'
    ),
    h('div', { className: 'kv-app-actions-end' }, createSubBtn)
  );

  return { createDrawer, toggleCreateBtn, syncCapacityHint };
}

function renderAllGradesScope(subStage, {
  sb,
  activeSchoolId,
  group,
  teachers,
  cachedSstBySub,
  localCleanups,
  onClearActiveGroup,
  reloadAndRender,
}) {
  const sample = group.rows[0];
  const tMap = new Map();
  for (const r of group.rows) {
    for (const a of cachedSstBySub.get(r.id) || []) {
      if (!tMap.has(a.teacher_id)) {
        tMap.set(a.teacher_id, {
          teacher_id: a.teacher_id,
          name: a.profiles?.display_name || a.teacher_id,
          grades: [],
        });
      }
      tMap.get(a.teacher_id).grades.push(r.grade_id);
    }
  }

  const allTeacherSel = createCustomSelect({
    ...buildTeacherSelectConfig(teachers, ''),
    ariaLabel: 'Chọn GV bộ môn trường cho cả 3 khối',
    style: { minWidth: '215px', maxWidth: '260px' },
  });
  localCleanups.push(() => allTeacherSel.destroy());

  const assignAllBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      style: { whiteSpace: 'nowrap', flexShrink: 0 },
      disabled: !teachers.length,
      onClick: async () => {
        if (!allTeacherSel.value) {
          showToast('Hãy chọn một giáo viên trong danh sách.');
          return;
        }
        assignAllBtn.disabled = true;
        try {
          const resList = await Promise.all(
            group.rows.map((r) =>
              sb.rpc('set_school_subject_teacher', {
                p_school: activeSchoolId,
                p_subject: r.id,
                p_teacher: allTeacherSel.value,
                p_on: true,
              })
            )
          );
          const err = resList.find((x) => x.error)?.error;
          if (err) throw err;
          showToast(`Đã gán GV bộ môn cho tất cả khối của môn ${group.name}.`);
          await refreshSession().catch(() => {});
          await reloadAndRender(0);
        } catch (err) {
          showToast(translateError(err));
          assignAllBtn.disabled = false;
        }
      },
    },
    `+ Gán cả ${group.rows.length} khối`
  );

  subStage.appendChild(
    renderTeacherAssignCard({
      title: 'Giáo viên bộ môn trường (áp dụng mọi khối)',
      description: 'Duyệt bài phạm vi Trường của thành viên chưa có GV bộ môn theo lớp.',
      selectEl: allTeacherSel.element,
      actionBtn: assignAllBtn,
      chipsEl: h(
        'div',
        { className: 'kv-pill-row' },
        tMap.size
          ? Array.from(tMap.values()).map((t) =>
              h(
                'span',
                { className: 'kv-chip' },
                `${t.name} (Khối ${t.grades.sort().join(',')}) `,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-author-inline',
                    style: { marginLeft: '4px', textDecoration: 'none' },
                    title: 'Gỡ khỏi tất cả khối của môn này',
                    onClick: async () => {
                      const resList = await Promise.all(
                        group.rows.map((r) =>
                          sb.rpc('set_school_subject_teacher', {
                            p_school: activeSchoolId,
                            p_subject: r.id,
                            p_teacher: t.teacher_id,
                            p_on: false,
                          })
                        )
                      );
                      const err = resList.find((x) => x.error)?.error;
                      if (err) showToast(translateError(err));
                      else {
                        showToast('Đã gỡ GV bộ môn trường.');
                        await refreshSession().catch(() => {});
                        await reloadAndRender(0);
                      }
                    },
                  },
                  '×'
                )
              )
            )
          : h('span', { className: 'kv-assign-card-desc' }, 'Chưa gán giáo viên bộ môn nào.')
      ),
    })
  );

  if (!group.isCustom) {
    subStage.appendChild(
      h(
        'p',
        { className: 'kv-assign-card-desc', style: { margin: '2px 0 0' } },
        'Chọn từng Khối 10, 11, 12 ở thanh trên để phân công giáo viên và quản lý bài học riêng theo khối.'
      )
    );
    return;
  }

  const fullNameInp = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 80,
    placeholder: 'Tên đầy đủ môn riêng',
    value: group.fullName,
  });
  const shortNameInp = h('input', {
    type: 'text',
    className: 'kv-app-input',
    maxLength: 16,
    placeholder: 'Tên tắt 3D',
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
          showToast(`Đã cập nhật tên môn riêng: ${nextFull} (${nextShort}).`);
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

  const regenVisualsBtn = h(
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
  );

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
          showToast(`Đã lưu màu cho môn riêng ${group.fullName}.`);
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
          showToast(allHidden ? 'Đã hiện lại môn riêng.' : 'Đã ẩn môn riêng.');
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
          title: `Xóa môn riêng "${group.name}"?`,
          message: `Xóa toàn bộ các khối của môn riêng "${group.name}"? (Nếu đã có bài đóng góp, hãy dùng nút Ẩn.)`,
          confirmText: 'Xóa môn riêng',
          danger: true,
          onConfirm: async () => {
            const resList = await Promise.all(group.rows.map((r) => sb.rpc('delete_subject', { p_subject: r.id })));
            const err = resList.find((x) => x.error)?.error;
            if (err) {
              showToast(translateError(err));
              return false;
            }
            showToast(`Đã xóa môn riêng ${group.name}.`);
            onClearActiveGroup();
            invalidateDataCache();
            loadForCurrentState({ force: true });
            await reloadAndRender(-1);
            return true;
          },
        });
      },
    },
    'Xóa môn riêng'
  );

  subStage.append(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h(
        'div',
        { className: 'kv-q-head is-multi-action' },
        h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Tên hiển thị môn riêng'),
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
        h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Màu sắc môn riêng'),
        saveStyleAllBtn
      ),
      styleFields.element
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
          h('h4', { className: 'kv-app-card-title', style: { marginBottom: '2px' } }, 'Hiển thị & Quản lý bài học'),
          h(
            'p',
            { className: 'kv-app-meta', style: { margin: 0 } },
            'Chọn từng khối ở trên để quản lý bài học và lớp áp dụng.'
          )
        ),
        h('div', { className: 'kv-pill-row' }, toggleHideAllBtn, deleteAllBtn)
      )
    )
  );
}

function renderSingleGradeScope(subStage, {
  sb,
  activeSchoolId,
  group,
  gradeNum,
  teachers,
  cachedSstBySub,
  cachedClassesByGrade,
  cachedClassIdsBySubject,
  hasClassSubjects,
  localCleanups,
  reloadAndRender,
}) {
  const sample = group.rows[0];
  const subRow = group.byGrade.get(gradeNum);

  if (!subRow) {
    if (group.isCustom) {
      subStage.appendChild(
        renderStateBox('empty', `Môn riêng "${group.name}" hiện chưa mở ở Khối ${gradeNum}.`, {
          label: `+ Bật cho Khối ${gradeNum}`,
          onClick: async () => {
            const res = await sb.rpc('school_create_subject', {
              p_school: activeSchoolId,
              p_name: group.name,
              p_slug: group.slug,
              p_grades: [gradeNum],
              p_color_light: sample.color_light || null,
              p_color_dark: sample.color_dark || null,
              p_full_name: group.fullName || null,
              p_visuals: sample.visuals || null,
            });
            if (res.error) showToast(translateError(res.error));
            else {
              showToast(`Đã mở môn riêng "${group.name}" cho Khối ${gradeNum}.`);
              invalidateDataCache();
              loadForCurrentState({ force: true });
              await reloadAndRender(0);
            }
          },
        })
      );
    } else {
      subStage.appendChild(renderStateBox('empty', `Môn hệ thống "${group.name}" hiện không mở ở Khối ${gradeNum}.`));
    }
    return;
  }

  const assigned = cachedSstBySub.get(subRow.id) || [];
  const gradeTeacherSel = createCustomSelect({
    ...buildTeacherSelectConfig(teachers, ''),
    ariaLabel: `Chọn GV bộ môn Khối ${gradeNum}`,
    style: { minWidth: '205px', maxWidth: '250px' },
  });
  localCleanups.push(() => gradeTeacherSel.destroy());

  const addGradeTeacherBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      style: { whiteSpace: 'nowrap', flexShrink: 0 },
      disabled: !teachers.length,
      onClick: async () => {
        if (!gradeTeacherSel.value) {
          showToast('Hãy chọn giáo viên.');
          return;
        }
        const { error } = await sb.rpc('set_school_subject_teacher', {
          p_school: activeSchoolId,
          p_subject: subRow.id,
          p_teacher: gradeTeacherSel.value,
          p_on: true,
        });
        if (error) showToast(translateError(error));
        else {
          showToast(`Đã gán GV bộ môn cho ${group.name} Khối ${gradeNum}.`);
          await refreshSession().catch(() => {});
          await reloadAndRender(0);
        }
      },
    },
    `+ Gán Khối ${gradeNum}`
  );

  subStage.appendChild(
    renderTeacherAssignCard({
      title: `GV bộ môn trường (Khối ${gradeNum})`,
      description: 'Duyệt bài và quản lý nội dung môn này trong trường.',
      selectEl: gradeTeacherSel.element,
      actionBtn: addGradeTeacherBtn,
      chipsEl: h(
        'div',
        { className: 'kv-pill-row' },
        assigned.length
          ? assigned.map((a) =>
              h(
                'span',
                { className: 'kv-chip' },
                `${a.profiles?.display_name || a.teacher_id} `,
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-author-inline',
                    style: { marginLeft: '4px', textDecoration: 'none' },
                    onClick: async () => {
                      const { error } = await sb.rpc('set_school_subject_teacher', {
                        p_school: activeSchoolId,
                        p_subject: subRow.id,
                        p_teacher: a.teacher_id,
                        p_on: false,
                      });
                      if (error) showToast(translateError(error));
                      else {
                        showToast('Đã gỡ GV bộ môn trường.');
                        await refreshSession().catch(() => {});
                        await reloadAndRender(0);
                      }
                    },
                  },
                  '×'
                )
              )
            )
          : h('span', { className: 'kv-assign-card-desc' }, 'Chưa có GV phụ trách ở khối này.')
      ),
    })
  );

  // Chọn các lớp trong khối có môn khả dụng
  const gradeClasses = cachedClassesByGrade.get(gradeNum) || [];
  const enabledClassSet = cachedClassIdsBySubject.get(subRow.id) || new Set();
  const initialClassIds = gradeClasses.filter((c) => enabledClassSet.has(c.id)).map((c) => c.id);
  const classChipsHost = h('div', { className: 'kv-pill-row' });

  const renderEnabledClassChips = (pickedIds) => {
    clearEl(classChipsHost);
    if (!gradeClasses.length) {
      classChipsHost.appendChild(h('span', { className: 'kv-assign-card-desc' }, 'Khối này hiện chưa có lớp học nào.'));
      return;
    }
    if (!pickedIds.length) {
      classChipsHost.appendChild(
        h('span', { className: 'kv-assign-card-desc' }, 'Chưa bật cho lớp nào thuộc khối này.')
      );
      return;
    }
    const idSet = new Set(pickedIds);
    gradeClasses
      .filter((c) => idSet.has(c.id))
      .forEach((c) => {
        classChipsHost.appendChild(h('span', { className: 'kv-chip' }, `Lớp ${c.name}`));
      });
  };
  renderEnabledClassChips(initialClassIds);

  const classMultiDropdown = createMultiSelectDropdown({
    options: gradeClasses.map((c) => ({ value: c.id, label: `Lớp ${c.name}` })),
    values: initialClassIds,
    placeholder: 'Chọn lớp hiển thị môn...',
    emptyText: 'Không có lớp học',
    summaryUnit: 'lớp',
    ariaLabel: `Chọn lớp Khối ${gradeNum} hiển thị môn ${group.name}`,
    style: { minWidth: '215px', maxWidth: '280px' },
    disabled: !hasClassSubjects,
    onChange: (nextIds) => {
      renderEnabledClassChips(nextIds);
    },
  });
  localCleanups.push(() => classMultiDropdown.destroy());

  const saveClassesBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      style: { whiteSpace: 'nowrap', flexShrink: 0 },
      disabled: !hasClassSubjects || !gradeClasses.length,
      onClick: async () => {
        saveClassesBtn.disabled = true;
        try {
          const pickedIds = classMultiDropdown.getValues();
          const { error } = await sb.rpc('set_subject_classes', {
            p_school: activeSchoolId,
            p_subject: subRow.id,
            p_class_ids: pickedIds,
          });
          if (error) throw error;
          showToast(
            pickedIds.length
              ? `Đã cập nhật ${pickedIds.length} lớp Khối ${gradeNum} hiển thị môn ${group.name}.`
              : `Đã tắt môn ${group.name} khỏi các lớp Khối ${gradeNum} (dữ liệu cũ vẫn được giữ).`
          );
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await reloadAndRender(0);
        } catch (err) {
          showToast(translateError(err));
          saveClassesBtn.disabled = false;
        }
      },
    },
    'Lưu lớp'
  );

  subStage.appendChild(
    renderTeacherAssignCard({
      title: `Lớp học áp dụng (Khối ${gradeNum})`,
      description: hasClassSubjects
        ? 'Chọn các lớp học môn này. Bỏ chọn sẽ ẩn môn khỏi lớp và giữ dữ liệu cũ.'
        : 'Tính năng chọn lớp theo môn hiện chưa được kích hoạt.',
      selectEl: classMultiDropdown.element,
      actionBtn: saveClassesBtn,
      chipsEl: classChipsHost,
    })
  );

  const lessonsCard = h('div', { className: 'kv-app-card kv-app-stack kv-assign-card' });
  const lessonDispose = renderLessonsManager(lessonsCard, {
    fixedSubjectId: subRow.id,
    schoolId: activeSchoolId,
  });
  if (typeof lessonDispose === 'function') localCleanups.push(lessonDispose);

  if (group.isCustom) {
    subStage.append(
      h(
        'div',
        { className: 'kv-app-card kv-assign-card' },
        h(
          'div',
          { className: 'kv-assign-card-head is-multi-action' },
          h(
            'div',
            { className: 'kv-assign-card-info' },
            h(
              'h4',
              { className: 'kv-assign-card-title' },
              `Trạng thái Khối ${gradeNum}: ${subRow.is_hidden ? 'Đang ẩn' : 'Đang hiển thị'}`
            ),
            h('p', { className: 'kv-assign-card-desc' }, 'Thiết lập màu sắc và trạng thái hiển thị cho khối này.')
          ),
          h(
            'div',
            { className: 'kv-pill-row' },
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () =>
                  openSubjectStyleModal({
                    subject: subRow,
                    onSaved: async () => {
                      invalidateDataCache();
                      loadForCurrentState({ force: true });
                      await reloadAndRender(0);
                    },
                  }),
              },
              `Màu riêng Khối ${gradeNum}`
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: async () => {
                  const { error: hErr } = await sb.rpc('set_subject_hidden', {
                    p_subject: subRow.id,
                    p_hidden: !subRow.is_hidden,
                  });
                  if (hErr) showToast(translateError(hErr));
                  else {
                    showToast(subRow.is_hidden ? 'Đã hiện môn.' : 'Đã ẩn môn.');
                    invalidateDataCache();
                    loadForCurrentState({ force: true });
                    await reloadAndRender(0);
                  }
                },
              },
              subRow.is_hidden ? 'Hiện lại' : 'Ẩn khối này'
            ),
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-danger is-sm',
                onClick: () => {
                  openConfirmDialog({
                    title: `Xóa ${group.name} Khối ${gradeNum}?`,
                    message: `Xóa môn riêng "${group.name}" ở Khối ${gradeNum}?`,
                    confirmText: 'Xóa',
                    danger: true,
                    onConfirm: async () => {
                      const { error: dErr } = await sb.rpc('delete_subject', { p_subject: subRow.id });
                      if (dErr) {
                        showToast(translateError(dErr));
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
            )
          )
        )
      )
    );
  }

  subStage.appendChild(lessonsCard);
}

export async function renderSchoolSubjectsTab({
  sb,
  activeSchoolId,
  bodyHost,
  ws,
  fetchSchoolTeachers,
  setSubCleanup,
}) {
  clearEl(bodyHost);
  let subFilter = '';
  let kindFilter = 'all';
  let teachers = [];
  let cachedSubs = [];
  let cachedSstBySub = new Map();
  let cachedClassesByGrade = new Map();
  let cachedClassIdsBySubject = new Map();
  let hasClassSubjects = true;
  let activeGroupKey = null;
  let activeGradeScope = 'all';
  let detailCleanup = null;

  const runDetailCleanup = () => {
    if (!detailCleanup) return;
    try {
      detailCleanup();
    } catch {
      // Bỏ qua
    }
    detailCleanup = null;
  };

  const onEscBack = (e) => {
    if (e.key === 'Escape' && activeGroupKey) {
      e.preventDefault();
      e.stopImmediatePropagation();
      activeGroupKey = null;
      renderView(-1);
    }
  };
  document.addEventListener('keydown', onEscBack, true);

  setSubCleanup(() => {
    document.removeEventListener('keydown', onEscBack, true);
    runDetailCleanup();
  });

  async function fetchSchoolSubjectsData() {
    let subRes = await sb
      .from('subjects')
      .select('id, grade_id, name, full_name, slug, sort, is_hidden, school_id, color_light, color_dark, visuals')
      .eq('school_id', activeSchoolId)
      .order('sort')
      .order('grade_id');
    if (subRes.error && isMissingSchemaError(subRes.error)) {
      subRes = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, sort, is_hidden, school_id')
        .eq('school_id', activeSchoolId)
        .order('sort')
        .order('grade_id');
    }
    if (subRes.error) throw subRes.error;

    const [tList, sstRes, classesRes] = await Promise.all([
      fetchSchoolTeachers(activeSchoolId),
      sb
        .from('school_subject_teachers')
        .select('subject_id, teacher_id, profiles(display_name)')
        .eq('school_id', activeSchoolId),
      sb
        .from('classes')
        .select('id, name, grade_id, is_archived')
        .eq('school_id', activeSchoolId)
        .eq('is_archived', false)
        .order('grade_id')
        .order('name'),
    ]);

    teachers = tList;
    cachedSubs = subRes.data || [];
    cachedSstBySub = new Map();
    for (const r of sstRes.data || []) {
      if (!cachedSstBySub.has(r.subject_id)) cachedSstBySub.set(r.subject_id, []);
      cachedSstBySub.get(r.subject_id).push(r);
    }

    const activeClasses = Array.isArray(classesRes.data) ? classesRes.data : [];
    cachedClassesByGrade = new Map();
    for (const cls of activeClasses) {
      const g = Number(cls.grade_id);
      if (!cachedClassesByGrade.has(g)) cachedClassesByGrade.set(g, []);
      cachedClassesByGrade.get(g).push(cls);
    }

    cachedClassIdsBySubject = new Map();
    const activeClassIds = activeClasses.map((c) => c.id);
    if (activeClassIds.length > 0) {
      const csRes = await sb
        .from('class_subjects')
        .select('class_id, subject_id')
        .in('class_id', activeClassIds);
      if (csRes.error && isMissingSchemaError(csRes.error)) {
        hasClassSubjects = false;
      } else if (!csRes.error && Array.isArray(csRes.data)) {
        hasClassSubjects = true;
        for (const r of csRes.data) {
          if (!cachedClassIdsBySubject.has(r.subject_id)) {
            cachedClassIdsBySubject.set(r.subject_id, new Set());
          }
          cachedClassIdsBySubject.get(r.subject_id).add(r.class_id);
        }
      }
    }
  }

  function renderListView() {
    runDetailCleanup();
    const localCleanups = [];
    detailCleanup = () => localCleanups.forEach((fn) => fn());

    const listWrap = h('div', { className: 'kv-app-stack' });
    const drawGroupedList = () => {
      clearEl(listWrap);
      const groups = groupSchoolSubjects(cachedSubs, activeSchoolId);
      const q = subFilter.toLowerCase();

      const filtered = groups.filter((g) => {
        const allHidden = g.rows.length > 0 && g.rows.every((r) => r.is_hidden);
        if (kindFilter === 'visible' && allHidden) return false;
        if (kindFilter === 'hidden' && !allHidden) return false;
        if (q) {
          const teacherNames = [];
          for (const r of g.rows) {
            for (const t of cachedSstBySub.get(r.id) || []) {
              teacherNames.push(t.profiles?.display_name || '');
            }
          }
          const hay = `${g.fullName} ${g.name} ${g.slug} ${teacherNames.join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      if (!filtered.length) {
        listWrap.appendChild(
          renderStateBox(
            'empty',
            !q && kindFilter === 'hidden'
              ? 'Hiện chưa có môn học nào bị ẩn.'
              : !q && kindFilter === 'visible'
                ? 'Hiện chưa có môn học nào đang hiển thị.'
                : 'Không tìm thấy môn học phù hợp.'
          )
        );
        return;
      }

      filtered.forEach((g) => {
        const sample = g.rows[0];
        const activeGrades = [10, 11, 12].filter((gr) => g.byGrade.has(gr));
        const hiddenCount = g.rows.filter((r) => r.is_hidden).length;

        const uniqTeacherNames = new Set();
        for (const r of g.rows) {
          for (const t of cachedSstBySub.get(r.id) || []) {
            uniqTeacherNames.add(t.profiles?.display_name || t.teacher_id);
          }
        }
        const teacherSummary = uniqTeacherNames.size
          ? `GV bộ môn trường: ${Array.from(uniqTeacherNames).join(', ')}`
          : 'Chưa gán GV bộ môn trường';

        const openSub = () => {
          activeGroupKey = g.key;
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
              isCustom: g.isCustom,
              extraBadges: [
                h('span', { className: 'kv-chip' }, `Khối ${activeGrades.join(' · ')}`),
                hiddenCount === g.rows.length
                  ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn')
                  : hiddenCount > 0
                    ? h('span', { className: 'kv-review-pill is-warn' }, `Ẩn ${hiddenCount} khối`)
                    : null,
              ],
              meta: teacherSummary,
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
              'Cấu hình →'
            )
          )
        );
      });
    };

    ws.setTopBar({
      title: 'Môn học của trường',
      searchPlaceholder: 'Tìm môn học hoặc giáo viên bộ môn phụ trách...',
      searchValue: subFilter,
      debounceMs: 120,
      onSearch: (q) => {
        subFilter = String(q || '').trim();
        drawGroupedList();
      },
    });

    clearEl(bodyHost);
    const { createDrawer, toggleCreateBtn } = buildCreateCustomSubjectDrawer({
      sb,
      activeSchoolId,
      getCachedSubs: () => cachedSubs,
      getCachedClassesByGrade: () => cachedClassesByGrade,
      getHasClassSubjects: () => hasClassSubjects,
      localCleanups,
      onCreated: () => reloadAndRender(0),
    });

    const syncCommonBtn = h(
      'button',
      {
        type: 'button',
        className: 'kv-app-btn is-ghost is-sm',
        onClick: async () => {
          syncCommonBtn.disabled = true;
          try {
            const { data, error } = await sb.rpc('school_sync_common_subjects', {
              p_school: activeSchoolId,
            });
            if (error) throw error;
            const added = Number(data) || 0;
            showToast(
              added > 0
                ? `Đã bổ sung ${added} môn chung mới vào danh sách của trường.`
                : 'Trường đã có đủ các môn chung hiện hành.'
            );
            if (added > 0) {
              invalidateDataCache();
              loadForCurrentState({ force: true });
              await reloadAndRender(0);
            }
          } catch (err) {
            showToast(translateError(err));
          } finally {
            syncCommonBtn.disabled = false;
          }
        },
      },
      'Đồng bộ môn chung'
    );

    const kindTabs = createSlidingTabs({
      ariaLabel: 'Lọc trạng thái môn học',
      activeKey: kindFilter,
      items: [
        { key: 'all', label: 'Tất cả môn' },
        { key: 'visible', label: 'Đang hiển thị' },
        { key: 'hidden', label: 'Đang ẩn' },
      ],
      onChange: (key) => {
        kindFilter = key;
        drawGroupedList();
      },
    });
    localCleanups.push(() => kindTabs.destroy());

    bodyHost.append(
      h(
        'div',
        { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
        kindTabs.element,
        h('div', { className: 'kv-pill-row' }, syncCommonBtn, toggleCreateBtn)
      ),
      createDrawer,
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        'Mọi thay đổi tại đây chỉ áp dụng trong phạm vi trường.'
      ),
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
          activeGroupKey = null;
          renderView(-1);
        },
      },
      iconArrowLeft(),
      'Quay lại'
    );

    ws.setTopBar({ title: `Môn ${group.fullName}${group.isCustom ? ' (Môn riêng)' : ''}` });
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
        renderAllGradesScope(subStage, {
          sb,
          activeSchoolId,
          group,
          teachers,
          cachedSstBySub,
          localCleanups,
          onClearActiveGroup: () => {
            activeGroupKey = null;
          },
          reloadAndRender,
        });
        return;
      }

      renderSingleGradeScope(subStage, {
        sb,
        activeSchoolId,
        group,
        gradeNum: Number(activeGradeScope),
        teachers,
        cachedSstBySub,
        cachedClassesByGrade,
        cachedClassIdsBySubject,
        hasClassSubjects,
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
            group.fullName !== group.name ? h('span', { className: 'kv-chip' }, `3D: ${group.name}`) : null,
            group.isCustom
              ? h('span', { className: 'kv-review-pill is-ok' }, 'Môn riêng của trường')
              : h('span', { className: 'kv-chip' }, 'Môn hệ thống')
          ),
        })
      ),
      gradeTabs.element,
      subStage
    );

    drawScopeStage(false);
  }

  function renderView(animDir = 0) {
    if (activeGroupKey) {
      const groups = groupSchoolSubjects(cachedSubs, activeSchoolId);
      const found = groups.find((g) => g.key === activeGroupKey);
      if (found) {
        renderDetailView(found);
        if (animDir !== 0) animateSubviewSwap(bodyHost, animDir);
        return;
      }
      activeGroupKey = null;
    }
    renderListView();
    if (animDir !== 0) animateSubviewSwap(bodyHost, animDir);
  }

  async function reloadAndRender(animDir = 0, initialSwap = false) {
    try {
      await fetchSchoolSubjectsData();
      if (initialSwap) {
        await swapLoadingToContent(bodyHost, () => renderView(0));
      } else {
        renderView(animDir);
      }
    } catch (err) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  ws.setTopBar({ title: 'Môn học của trường' });
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học của trường...'));
  await reloadAndRender(0, true);
}
