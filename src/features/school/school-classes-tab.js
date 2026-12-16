// src/features/school/school-classes-tab.js — Tab "Lớp học" trong Quản lý trường.
import { isMissingSchemaError } from '../../app/capabilities.js';
import { refreshSession } from '../../app/session.js';
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import { createAsyncTabController } from '../../ui/async-tab-controller.js';
import {
  createCustomSelect,
  createMultiSelectDropdown,
  buildTeacherSelectConfig,
  createCheckPill,
  createSlidingTabs,
} from '../../ui/select.js';
import { h, clearEl, renderStateBox } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';
import { buildSchoolClassCard } from './school-class-card.js';

function buildCreateClassDrawer(sb, activeSchoolId, teachers, allSubjects, cleanups, onReload) {
  const nameInp = h('input', { type: 'text', className: 'kv-app-input', placeholder: 'Tên lớp (VD: 12A1)' });

  const buildSubjectOptsForGrade = (gradeNum) =>
    (allSubjects || [])
      .filter((s) => Number(s.grade_id) === Number(gradeNum) && !s.is_hidden)
      .map((s) => ({
        value: s.id,
        label: s.full_name || s.name,
        swatch: resolveSubjectSwatch(s),
      }));

  const subjectMultiSel = createMultiSelectDropdown({
    options: buildSubjectOptsForGrade(12),
    values: [],
    placeholder: 'Chọn môn học cho lớp (tùy chọn)...',
    emptyText: 'Khối này chưa có môn học',
    summaryUnit: 'môn',
    ariaLabel: 'Chọn môn học cho lớp mới',
    style: { minWidth: '240px', flex: '1 1 240px' },
  });

  const gradeSel = createCustomSelect({
    options: [10, 11, 12].map((g) => ({ value: String(g), label: `Khối ${g}` })),
    value: '12',
    searchable: false,
    ariaLabel: 'Chọn khối lớp',
    style: { maxWidth: '132px' },
    onChange: (nextGrade) => {
      subjectMultiSel.setOptions(buildSubjectOptsForGrade(Number(nextGrade)), []);
    },
  });
  const homeroomSel = createCustomSelect({
    ...buildTeacherSelectConfig(teachers, ''),
    ariaLabel: 'Chọn GV quản lý lớp',
    style: { minWidth: '215px', maxWidth: '250px' },
  });
  cleanups.push(() => gradeSel.destroy(), () => homeroomSel.destroy(), () => subjectMultiSel.destroy());

  const createDrawer = h('div', { className: 'kv-drawer-card', hidden: true });
  const toggleCreateBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => {
        createDrawer.hidden = !createDrawer.hidden;
        toggleCreateBtn.textContent = createDrawer.hidden ? '+ Tạo lớp học' : 'Đóng khung tạo';
        if (!createDrawer.hidden) requestAnimationFrame(() => nameInp.focus());
      },
    },
    '+ Tạo lớp học'
  );

  const createClsBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: async () => {
        const name = nameInp.value.trim();
        if (!name) {
          showToast('Hãy nhập tên lớp.');
          return;
        }
        const gradeNum = Number(gradeSel.value);
        const selectedSubjectIds = subjectMultiSel.getValues();
        createClsBtn.disabled = true;
        try {
          const { data: createdId, error } = await sb.rpc('create_class', {
            p_school: activeSchoolId,
            p_name: name,
            p_grade: gradeNum,
            p_homeroom: homeroomSel.value || null,
          });
          if (error) throw error;

          if (selectedSubjectIds.length > 0) {
            let targetClassId = typeof createdId === 'string' ? createdId : createdId?.id || null;
            if (!targetClassId) {
              const { data: foundCls } = await sb
                .from('classes')
                .select('id')
                .eq('school_id', activeSchoolId)
                .eq('grade_id', gradeNum)
                .eq('name', name)
                .order('created_at', { ascending: false })
                .limit(1)
                .maybeSingle();
              targetClassId = foundCls?.id || null;
            }
            if (targetClassId) {
              const { error: csErr } = await sb.rpc('set_class_subjects', {
                p_class: targetClassId,
                p_subject_ids: selectedSubjectIds,
              });
              if (csErr && !isMissingSchemaError(csErr)) {
                showToast(translateError(csErr));
              }
            }
          }

          nameInp.value = '';
          subjectMultiSel.setValues([]);
          createDrawer.hidden = true;
          toggleCreateBtn.textContent = '+ Tạo lớp học';
          showToast(
            selectedSubjectIds.length
              ? `Đã tạo lớp ${name} với ${selectedSubjectIds.length} môn học.`
              : `Đã tạo lớp ${name} (chưa gán môn học).`
          );
          invalidateDataCache();
          loadForCurrentState({ force: true });
          await refreshSession().catch(() => {});
          onReload();
        } catch (err) {
          showToast(translateError(err));
        } finally {
          createClsBtn.disabled = false;
        }
      },
    },
    'Lưu lớp mới'
  );

  createDrawer.append(
    h('span', { className: 'kv-app-card-title' }, 'Tạo lớp học mới'),
    h('div', { className: 'kv-inline-form' }, nameInp, gradeSel.element, homeroomSel.element),
    h('div', { className: 'kv-inline-form' }, subjectMultiSel.element, createClsBtn)
  );

  return { createDrawer, toggleCreateBtn };
}

export async function renderSchoolClassesTab(ctx) {
  const { sb, activeSchoolId, bodyHost, ws, fetchSchoolTeachers, setSubCleanup } = ctx;

  let showArchived = false;
  let gradeFilter = 'all';
  let classSearch = '';

  const cleanups = [];
  const rowCleanups = [];
  const flushRenderCleanups = () => {
    rowCleanups.splice(0).forEach((fn) => fn());
    cleanups.splice(0).forEach((fn) => fn());
  };

  ws.setTopBar({ title: 'Danh sách lớp học' });

  const tabCtrl = createAsyncTabController({
    container: bodyHost,
    loadingText: 'Đang tải danh sách lớp học...',
    errorTitle: 'Không tải được danh sách lớp học',
    onLoad: async () => {
      let subjectsRes = await sb
        .from('subjects')
        .select('id, grade_id, name, full_name, slug, school_id, is_hidden, color_light, color_dark')
        .eq('school_id', activeSchoolId)
        .order('sort');
      if (subjectsRes.error && isMissingSchemaError(subjectsRes.error)) {
        subjectsRes = await sb
          .from('subjects')
          .select('id, grade_id, name, slug, school_id, is_hidden')
          .eq('school_id', activeSchoolId)
          .order('sort');
      }
      if (subjectsRes.error) throw subjectsRes.error;

      const [teachers, classesRes] = await Promise.all([
        fetchSchoolTeachers(activeSchoolId),
        sb
          .from('classes')
          .select('id, school_id, name, grade_id, homeroom_teacher_id, is_archived')
          .eq('school_id', activeSchoolId)
          .order('grade_id')
          .order('name'),
      ]);
      if (classesRes.error) throw classesRes.error;

      return {
        rawSubjects: subjectsRes.data || [],
        teachers: teachers || [],
        allClasses: classesRes.data || [],
      };
    },
    onRender: ({ rawSubjects, teachers, allClasses }) => {
      flushRenderCleanups();

      const reload = () => tabCtrl.reload();
      const allSubjects = rawSubjects.filter((s) => !s.is_hidden);
      const { createDrawer, toggleCreateBtn } = buildCreateClassDrawer(
        sb,
        activeSchoolId,
        teachers,
        allSubjects,
        cleanups,
        reload
      );

      const listWrap = h('div', { className: 'kv-app-stack' });
      const teacherNameMap = new Map(teachers.map((t) => [t.id, t.display_name]));

      function drawClasses() {
        rowCleanups.splice(0).forEach((fn) => fn());
        clearEl(listWrap);
        const filtered = allClasses.filter((c) => {
          if (!showArchived && c.is_archived) return false;
          if (gradeFilter !== 'all' && String(c.grade_id) !== gradeFilter) return false;
          if (classSearch) {
            const txt = `${c.name || ''} khối ${c.grade_id} ${teacherNameMap.get(c.homeroom_teacher_id) || ''}`.toLowerCase();
            if (!txt.includes(classSearch)) return false;
          }
          return true;
        });
        if (!filtered.length) {
          listWrap.appendChild(renderStateBox('empty', 'Không có lớp học nào phù hợp.'));
          return;
        }

        filtered.forEach((cls) => {
          listWrap.appendChild(
            buildSchoolClassCard(cls, {
              sb,
              activeSchoolId,
              teachers,
              allSubjects,
              rawSubjects,
              teacherNameMap,
              rowCleanups,
              onReloadTab: reload,
            })
          );
        });
      }

      ws.setTopBar({
        title: 'Danh sách lớp học',
        searchPlaceholder: 'Tìm lớp theo tên, khối hoặc GV quản lý lớp...',
        searchValue: classSearch,
        debounceMs: 120,
        onSearch: (q) => {
          classSearch = String(q || '').trim().toLowerCase();
          drawClasses();
        },
      });

      const gradeFilterTabs = createSlidingTabs({
        ariaLabel: 'Lọc lớp theo khối',
        activeKey: gradeFilter,
        items: [
          { key: 'all', label: 'Tất cả khối' },
          { key: '10', label: 'Khối 10' },
          { key: '11', label: 'Khối 11' },
          { key: '12', label: 'Khối 12' },
        ],
        onChange: (key) => {
          gradeFilter = key;
          drawClasses();
        },
      });
      cleanups.push(() => gradeFilterTabs.destroy());

      const archivedPill = createCheckPill({
        label: 'Hiện lớp lưu trữ',
        checked: showArchived,
        onChange: (checked) => {
          showArchived = checked;
          drawClasses();
        },
      });

      const filterRow = h(
        'div',
        { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
        gradeFilterTabs.element,
        h('div', { className: 'kv-pill-row' }, archivedPill.element, toggleCreateBtn)
      );

      drawClasses();
      bodyHost.append(filterRow, createDrawer, listWrap);
    },
  });

  setSubCleanup(() => {
    tabCtrl.destroy();
    flushRenderCleanups();
  });

  await tabCtrl.run();
}
