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
} from '../admin/subject-style-picker.js';
import {
  renderSubjectDetailBadge,
  renderTeacherAssignCard,
} from '../admin/subject-ui-parts.js';
import {
  countSubjectsByGrade,
  formatGradeCapacityHint,
  createSubjectNameSlugFields,
  validateSubjectCreateInput,
  buildSubjectGroupCard,
  buildSubjectMetaEditorCard,
  buildSubjectStyleEditorCard,
  buildSubjectVisibilityDangerCard,
  createSubjectDetailNavController,
  buildGradeScopeSlidingTabs,
} from '../shared/subject-crud-parts.js';
import {
  readDismissedSuggestionIds,
  addDismissedSuggestionIds,
  formatSuggestionPreviewNames,
  createSystemSuggestionCard,
} from '../shared/system-suggestion-banner.js';
import {
  fetchActiveSystemSubjects,
  buildSystemSubjectImportCatalog,
  filterUndismissedSystemSubjects,
  importSystemSubjectGroupsToSchool,
} from './school-subject-import-service.js';
import { buildSchoolSubjectImportDrawer } from './school-subject-import-drawer.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import {
  createCustomSelect,
  createMultiSelectDropdown,
  buildTeacherSelectConfig,
  createCheckPill,
  createSlidingTabs,
  iconArrowLeft,
} from '../../ui/select.js';
import { animateSubviewSwap } from '../../ui/list-rows.js';
import { h, clearEl, slugifyVi, renderStateBox } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function isSchoolVisibleSubject(row, activeSchoolId) {
  const isCustom = Boolean(row.school_id && row.school_id === activeSchoolId);
  return isCustom || !row.is_hidden;
}

export function groupSchoolSubjects(rows, activeSchoolId) {
  const map = new Map();
  for (const s of rows || []) {
    if (!isSchoolVisibleSubject(s, activeSchoolId)) continue;
    const isCustom = Boolean(s.school_id && s.school_id === activeSchoolId);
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

function buildCreateCustomSubjectDrawer({
  sb,
  activeSchoolId,
  getCachedSubs,
  getCachedClassesByGrade,
  getHasClassSubjects,
  localCleanups,
  onWillOpen = null,
  onCreated,
}) {
  const maxPerGrade = getMaxSubjectsPerGrade();
  const visiblePredicate = (r) => isSchoolVisibleSubject(r, activeSchoolId);

  const nameSlugFields = createSubjectNameSlugFields({
    fullNamePlaceholder: 'Tên đầy đủ môn học (VD: Chuyên đề STEM)',
    shortNamePlaceholder: 'Tên viết tắt (VD: STEM, tối đa 6 ký tự)',
    slugPlaceholder: 'Mã slug (tự sinh)',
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
    const counts = countSubjectsByGrade(getCachedSubs(), { predicate: visiblePredicate });
    capMeta.textContent = formatGradeCapacityHint(counts, maxPerGrade);
  };
  syncCapacityHint();

  const createDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const closeCreateDrawer = () => {
    createDrawer.hidden = true;
    toggleCreateBtn.textContent = '+ Thêm môn học';
  };
  const toggleCreateBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        const nextOpen = createDrawer.hidden;
        if (nextOpen) onWillOpen?.();
        createDrawer.hidden = !nextOpen;
        toggleCreateBtn.textContent = createDrawer.hidden ? '+ Thêm môn học' : 'Đóng khung thêm';
        if (!createDrawer.hidden) {
          syncCapacityHint();
          syncGradeClassOptions(false);
          requestAnimationFrame(() => nameSlugFields.fullNameInput.focus());
        }
      },
    },
    '+ Thêm môn học'
  );

  const createSubBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const { fullName, shortName, slug } = nameSlugFields.getValues();
        const selectedRows = gradeRowControllers.filter((r) => r.pill.checked);
        const grades = selectedRows.map((r) => r.grade);
        const validation = validateSubjectCreateInput({
          fullName,
          shortName,
          slug,
          grades,
          existingRows: getCachedSubs(),
          maxPerGrade,
          filterExisting: visiblePredicate,
        });
        if (!validation.ok) {
          showToast(validation.message);
          return;
        }

        const { colorLight, colorDark } = styleFields.getValues();
        const classIdsByGrade = new Map(selectedRows.map((r) => [r.grade, r.clsDropdown.getValues()]));

        createSubBtn.disabled = true;
        createSubBtn.textContent = 'Đang chọn biểu tượng AI...';
        try {
          const visuals = await generateSubjectVisuals(sb, { name: shortName, fullName });
          createSubBtn.textContent = 'Đang thêm môn học...';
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

          nameSlugFields.reset();
          gradeRowControllers.forEach((r) => {
            r.pill.checked = true;
            r.pickerWrap.hidden = false;
            r.clsDropdown.setValues([]);
          });
          styleFields.reset();
          createDrawer.hidden = true;
          toggleCreateBtn.textContent = '+ Thêm môn học';
          showToast(`Đã thêm môn "${fullName}" (${shortName}).`);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await onCreated();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          createSubBtn.disabled = false;
          createSubBtn.textContent = 'Lưu môn học';
        }
      },
    },
    'Lưu môn học'
  );

  createDrawer.append(
    h('span', { className: 'kv-app-card-title' }, 'Thêm môn học cho trường'),
    nameSlugFields.element,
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

  return { createDrawer, toggleCreateBtn, closeCreateDrawer, syncCapacityHint };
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

  const metaCard = buildSubjectMetaEditorCard({
    sb,
    group,
    title: 'Tên hiển thị',
    fullNamePlaceholder: 'Tên đầy đủ môn học',
    shortNamePlaceholder: 'Tên viết tắt (VD: STEM)',
    savedToast: (nextFull, nextShort) => `Đã cập nhật tên môn: ${nextFull} (${nextShort}).`,
    onSaved: () => reloadAndRender(0),
  });

  const styleCard = buildSubjectStyleEditorCard({
    sb,
    group,
    title: 'Màu sắc môn học',
    savedToast: `Đã lưu màu cho môn ${group.fullName}.`,
    onSaved: () => reloadAndRender(0),
  });
  localCleanups.push(() => styleCard.destroy());

  const dangerCard = buildSubjectVisibilityDangerCard({
    sb,
    group,
    title: 'Hiển thị & Quản lý bài học',
    desc: 'Chọn từng khối ở trên để quản lý bài học và lớp áp dụng.',
    toastHidden: 'Đã ẩn môn học.',
    toastShown: 'Đã hiện lại môn học.',
    deleteButtonLabel: 'Xóa môn học',
    deleteTitle: `Xóa môn "${group.name}"?`,
    deleteMessage: `Xóa toàn bộ các khối của môn "${group.name}"? (Nếu đã có bài đóng góp, hãy dùng nút Ẩn.)`,
    deleteConfirmText: 'Xóa môn học',
    toastDeleted: `Đã xóa môn ${group.name}.`,
    onAfterHide: () => reloadAndRender(0),
    onAfterDelete: async () => {
      onClearActiveGroup();
      await reloadAndRender(-1);
    },
  });

  subStage.append(metaCard, styleCard.element, dangerCard);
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
        renderStateBox('empty', `Môn "${group.name}" hiện chưa mở ở Khối ${gradeNum}.`, {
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
              showToast(`Đã mở môn "${group.name}" cho Khối ${gradeNum}.`);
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
    subjectMeta: subRow,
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
                    message: `Xóa môn "${group.name}" ở Khối ${gradeNum}?`,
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
  let subFilter = '';
  let kindFilter = 'all';
  let teachers = [];
  let cachedSubs = [];
  let cachedSystemSubs = [];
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

  const detailNav = createSubjectDetailNavController({
    navId: 'kv-school-subject-detail',
    bodyHost,
    isOpen: () => Boolean(activeGroupKey),
    onBack: () => {
      activeGroupKey = null;
      renderView(-1);
    },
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

    const [tList, sstRes, classesRes, sysSubs] = await Promise.all([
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
      fetchActiveSystemSubjects(sb).catch(() => []),
    ]);
    if (sstRes.error && !isMissingSchemaError(sstRes.error)) throw sstRes.error;
    if (classesRes.error && !isMissingSchemaError(classesRes.error)) throw classesRes.error;

    const sstMap = new Map();
    for (const r of sstRes.data || []) {
      if (!sstMap.has(r.subject_id)) sstMap.set(r.subject_id, []);
      sstMap.get(r.subject_id).push(r);
    }

    const activeClasses = Array.isArray(classesRes.data) ? classesRes.data : [];
    const classesByGrade = new Map();
    for (const cls of activeClasses) {
      const g = Number(cls.grade_id);
      if (!classesByGrade.has(g)) classesByGrade.set(g, []);
      classesByGrade.get(g).push(cls);
    }

    const classIdsBySubject = new Map();
    let nextHasClassSubjects = true;
    const activeClassIds = activeClasses.map((c) => c.id);
    if (activeClassIds.length > 0) {
      const csRes = await sb
        .from('class_subjects')
        .select('class_id, subject_id')
        .in('class_id', activeClassIds);
      if (csRes.error && isMissingSchemaError(csRes.error)) {
        nextHasClassSubjects = false;
      } else if (csRes.error) {
        throw csRes.error;
      } else if (Array.isArray(csRes.data)) {
        for (const r of csRes.data) {
          if (!classIdsBySubject.has(r.subject_id)) {
            classIdsBySubject.set(r.subject_id, new Set());
          }
          classIdsBySubject.get(r.subject_id).add(r.class_id);
        }
      }
    }

    return {
      teachers: tList || [],
      subs: subRes.data || [],
      systemSubs: sysSubs || [],
      sstBySub: sstMap,
      classesByGrade,
      classIdsBySubject,
      hasClassSubjects: nextHasClassSubjects,
    };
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

        listWrap.appendChild(
          buildSubjectGroupCard({
            group: g,
            sample,
            extraBadges: [
              h('span', { className: 'kv-chip' }, `Khối ${activeGrades.join(' · ')}`),
              hiddenCount === g.rows.length
                ? h('span', { className: 'kv-review-pill is-bad' }, 'Đang ẩn')
                : hiddenCount > 0
                  ? h('span', { className: 'kv-review-pill is-warn' }, `Ẩn ${hiddenCount} khối`)
                  : null,
            ],
            meta: teacherSummary,
            actionLabel: 'Cấu hình →',
            onOpen: () => {
              activeGroupKey = g.key;
              activeGradeScope = 'all';
              renderView(1);
            },
          })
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
    let importDrawerCtrl = null;
    const { createDrawer, toggleCreateBtn, closeCreateDrawer } = buildCreateCustomSubjectDrawer({
      sb,
      activeSchoolId,
      getCachedSubs: () => cachedSubs,
      getCachedClassesByGrade: () => cachedClassesByGrade,
      getHasClassSubjects: () => hasClassSubjects,
      localCleanups,
      onWillOpen: () => importDrawerCtrl?.close?.(),
      onCreated: () => reloadAndRender(0),
    });

    importDrawerCtrl = buildSchoolSubjectImportDrawer({
      sb,
      schoolId: activeSchoolId,
      getCachedSchoolSubs: () => cachedSubs,
      getCachedSystemRows: () => cachedSystemSubs,
      onWillOpen: () => closeCreateDrawer(),
      onImported: () => reloadAndRender(0),
    });
    localCleanups.push(() => importDrawerCtrl.destroy());

    const suggestHost = h('div', { className: 'kv-sys-suggest-slot', hidden: true });

    const renderSubjectSuggestionBanner = () => {
      clearEl(suggestHost);
      suggestHost.hidden = true;
      if (!cachedSystemSubs.length) return;

      const storageKey = `knowverse_dismissed_sys_subjects:${activeSchoolId}`;
      const catalog = buildSystemSubjectImportCatalog(cachedSystemSubs, cachedSubs);
      const dismissed = readDismissedSuggestionIds(storageKey);
      const { visibleGroups, visibleRowIds } = filterUndismissedSystemSubjects(catalog, dismissed);
      if (!visibleGroups.length) return;

      const previewNames = visibleGroups.map((g) =>
        g.isPartialMissing ? `${g.fullName} (Khối ${g.missingGrades.join(' · ')})` : g.fullName
      );
      const card = createSystemSuggestionCard({
        title: `Hệ thống có ${visibleGroups.length} môn học mới`,
        summary: formatSuggestionPreviewNames(previewNames, { maxShow: 3, unit: 'môn' }),
        onAddAll: async () => {
          try {
            const res = await importSystemSubjectGroupsToSchool({
              sb,
              schoolId: activeSchoolId,
              selectedGroups: visibleGroups,
            });
            const msg =
              res.insertedSubjects > 0
                ? res.limitSkipped > 0
                  ? `Đã thêm ${res.insertedSubjects} môn học mới (${res.limitSkipped} môn vượt trần 23 môn/khối).`
                  : `Đã thêm ${res.insertedSubjects} môn học mới từ hệ thống.`
                : res.limitSkipped > 0
                  ? 'Không thể thêm do khối đã đạt tối đa 23 môn.'
                  : 'Trường đã có đủ các môn đề xuất.';
            showToast(msg, 3800);
            if (res.insertedSubjects > 0) {
              invalidateDataCache();
              loadForCurrentState({ force: true });
            }
            await reloadAndRender(0);
          } catch (err) {
            showToast(translateError(err, 'Không thêm được môn học từ hệ thống.'), 4200);
          }
        },
        onPick: () => {
          closeCreateDrawer();
          importDrawerCtrl.open();
        },
        onDismiss: () => {
          addDismissedSuggestionIds(storageKey, visibleRowIds);
          clearEl(suggestHost);
          suggestHost.hidden = true;
        },
      });
      suggestHost.appendChild(card);
      suggestHost.hidden = false;
    };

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
        { className: 'kv-inline-form kv-school-sub-toolbar', style: { justifyContent: 'space-between', alignItems: 'center' } },
        kindTabs.element,
        h('div', { className: 'kv-pill-row kv-school-sub-toolbar-actions' }, importDrawerCtrl.toggleBtn, toggleCreateBtn)
      ),
      importDrawerCtrl.drawer,
      createDrawer,
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        'Mọi thay đổi tại đây chỉ áp dụng trong phạm vi trường.'
      ),
      suggestHost,
      listWrap
    );

    renderSubjectSuggestionBanner();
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

    const gradeTabs = buildGradeScopeSlidingTabs({
      activeKey: activeGradeScope,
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
        detailNav.sync(true);
        if (animDir !== 0) animateSubviewSwap(bodyHost, animDir);
        return;
      }
      activeGroupKey = null;
    }
    detailNav.sync(false);
    renderListView();
    if (animDir !== 0) animateSubviewSwap(bodyHost, animDir);
  }

  const tabCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải danh sách môn học của trường...',
    errorTitle: 'Không tải được danh sách môn học',
    onLoad: () => fetchSchoolSubjectsData(),
    onRender: (data, { args }) => {
      teachers = data.teachers;
      cachedSubs = data.subs;
      cachedSystemSubs = data.systemSubs || [];
      cachedSstBySub = data.sstBySub;
      cachedClassesByGrade = data.classesByGrade;
      cachedClassIdsBySubject = data.classIdsBySubject;
      hasClassSubjects = data.hasClassSubjects;
      renderView(args?.animDir ?? 0);
    },
  });

  const reloadAndRender = (animDir = 0) => tabCtrl.run({ animDir });

  setSubCleanup(() => {
    tabCtrl.destroy();
    detailNav.clear();
    runDetailCleanup();
  });

  ws.setTopBar({ title: 'Môn học của trường' });
  await tabCtrl.run({ animDir: 0 });
}
