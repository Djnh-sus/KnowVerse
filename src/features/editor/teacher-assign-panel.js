// src/features/editor/teacher-assign-panel.js — Khối tùy chỉnh Giáo viên (Giao bài cho lớp) gắn gọn trong trình đăng bài thống nhất.
import { isMissingSchemaError } from '../../app/capabilities.js';
import { sanitizeDoc } from './doc.js';
import { createCustomSelect, createCheckPill } from '../../ui/select.js';
import { buildSegmentedControl } from './editor-helpers.js';
import { h, clearEl } from '../../ui/dom.js';

export const TEACHER_SECTION_CHOICES = [
  { value: 'ly-thuyet', label: 'Lý thuyết', defaultKind: 'knowledge', postKind: 'notice' },
  { value: 'tu-luyen', label: 'Tự luyện', defaultKind: 'quiz', postKind: 'assignment' },
  { value: 'tai-len', label: 'Tóm tắt', defaultKind: 'summary', postKind: 'assignment' },
];

export function mapKindToTeacherSection(kind) {
  if (kind === 'quiz') return 'tu-luyen';
  if (kind === 'summary' || kind === 'artifact') return 'tai-len';
  return 'ly-thuyet';
}

export function toDatetimeLocalValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function canUseTeacherAssignment(me, ctx = {}) {
  if (ctx.editClassPost || ctx.teacherAssignMode) return true;
  if (!me) return false;
  if (me.isAdmin) return true;
  if (Array.isArray(me.managedSchoolIds) && me.managedSchoolIds.length > 0) return true;
  if (Array.isArray(me.managedClasses) && me.managedClasses.length > 0) return true;
  return (me.classes || []).some(
    (c) => c && !c.is_archived && (c.my_role === 'homeroom' || c.my_role === 'subject_teacher')
  );
}

/**
 * Gom danh sách lớp đủ quyền giao bài (GVCN, GVBM, Quản lý trường, Admin).
 */
export async function fetchEligibleTeacherClasses(sb, me, customList, subjectId, subjectGradeId, primaryClassId) {
  const map = new Map();

  const ingest = (list, forceFullAccess = false) => {
    for (const r of list || []) {
      const cid = r?.class_id || r?.id;
      if (!cid || r.is_archived) continue;
      const isStaff =
        forceFullAccess ||
        r.isHomeroom ||
        r.isSubjectTeacher ||
        r.my_role === 'homeroom' ||
        r.my_role === 'subject_teacher';
      if (!isStaff) continue;
      if (!map.has(cid)) {
        map.set(cid, {
          class_id: cid,
          name: r.name || 'Lớp',
          grade_id: Number(r.grade_id) || 0,
          school_id: r.school_id || null,
          isHomeroom: Boolean(forceFullAccess || r.isHomeroom || r.my_role === 'homeroom'),
          subjectIds: new Set(Array.isArray(r.subjectIdList) ? r.subjectIdList : []),
        });
      }
      const item = map.get(cid);
      if (forceFullAccess || r.isHomeroom || r.my_role === 'homeroom') item.isHomeroom = true;
      if (r.subject_id) item.subjectIds.add(r.subject_id);
    }
  };

  ingest(Array.isArray(customList) ? customList : me?.managedClasses || me?.classes || []);

  // Quản lý trường / Admin: tải thêm các lớp cùng khối thuộc trường quản lý
  const isSchoolMgr = Array.isArray(me?.managedSchoolIds) && me.managedSchoolIds.length > 0;
  if (sb && (me?.isAdmin || isSchoolMgr)) {
    try {
      let q = sb
        .from('classes')
        .select('id, name, grade_id, school_id, is_archived')
        .eq('is_archived', false)
        .order('name')
        .limit(80);
      if (subjectGradeId) q = q.eq('grade_id', Number(subjectGradeId));
      if (!me?.isAdmin && isSchoolMgr) q = q.in('school_id', me.managedSchoolIds);
      const { data } = await q;
      ingest(data || [], true);
    } catch {
      // Giữ nguyên danh sách cục bộ nếu truy vấn phụ lỗi
    }
  }

  let enabledClassIds = null;
  if (sb && subjectId) {
    try {
      const csRes = await sb.from('class_subjects').select('class_id').eq('subject_id', subjectId);
      if (!csRes.error && Array.isArray(csRes.data)) {
        enabledClassIds = new Set(csRes.data.map((r) => r.class_id));
      }
    } catch {
      // Giữ nguyên danh sách nếu DB chưa có bảng class_subjects
    }
  }

  return Array.from(map.values()).filter((cls) => {
    if (enabledClassIds && !enabledClassIds.has(cls.class_id)) return false;
    if (primaryClassId && cls.class_id === primaryClassId) return true;
    if (subjectGradeId && cls.grade_id && Number(cls.grade_id) !== Number(subjectGradeId)) return false;
    if (!cls.isHomeroom && subjectId && cls.subjectIds.size > 0 && !cls.subjectIds.has(subjectId)) return false;
    return true;
  });
}

/**
 * Tải danh sách bộ đề đã duyệt của môn (bao gồm cả bộ đề chung của môn có lesson_id IS NULL).
 */
export async function loadAttachableQuizzesForSubject(sb, subjectId, classId) {
  if (!sb || !subjectId) return [];
  try {
    let qRes = await sb
      .from('contributions')
      .select('id, scope, class_id, visibility, published_revision_id, revisions!revisions_contribution_id_fkey(id, title)')
      .eq('subject_id', subjectId)
      .eq('kind', 'quiz')
      .eq('state', 'active')
      .eq('visibility', 'scope')
      .not('published_revision_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(80);

    // Dự phòng nếu DB cũ chưa có cột subject_id
    if (qRes.error && isMissingSchemaError(qRes.error)) {
      const { data: lessons } = await sb.from('lessons').select('id').eq('subject_id', subjectId);
      const lesIds = (lessons || []).map((l) => l.id);
      if (!lesIds.length) return [];
      qRes = await sb
        .from('contributions')
        .select('id, scope, class_id, published_revision_id, revisions!revisions_contribution_id_fkey(id, title)')
        .in('lesson_id', lesIds)
        .eq('kind', 'quiz')
        .eq('state', 'active')
        .not('published_revision_id', 'is', null)
        .order('created_at', { ascending: false })
        .limit(80);
    }

    const rows = (qRes.data || []).filter((c) => c.scope !== 'class' || !classId || c.class_id === classId);
    return rows.map((c) => {
      const rev = (c.revisions || []).find((r) => r.id === c.published_revision_id);
      const scopeTag = c.scope === 'class' ? 'Lớp' : c.scope === 'school' ? 'Trường' : 'Chung';
      return {
        value: c.id,
        label: `[${scopeTag}] ${rev?.title || 'Bộ đề tự luyện'}`,
      };
    });
  } catch {
    return [];
  }
}

/**
 * Dựng khối "Tùy chỉnh giáo viên · Giao bài cho lớp" nhúng trực tiếp vào composer chuẩn.
 */
export function mountTeacherAssignPanel({
  sb,
  me,
  ctx,
  state,
  cleanups,
  onModeChanged,
  onSectionChanged,
  onAttachModeChanged,
}) {
  const isEditPost = Boolean(state.editClassPost?.id);
  const root = h('div', { className: 'kv-up-teacher-box' });

  const modeSeg = buildSegmentedControl({
    items: [
      { value: 'normal', label: 'Đăng bài thường', disabled: isEditPost },
      { value: 'assign', label: 'Giao cho lớp' },
    ],
    value: state.isClassAssignment ? 'assign' : 'normal',
    fullWidth: true,
    ariaLabel: 'Chế độ đăng giáo viên',
    onChange: (val) => {
      state.isClassAssignment = val === 'assign';
      syncPanelVisibility();
      onModeChanged?.(state.isClassAssignment);
    },
  });

  const secSeg = buildSegmentedControl({
    items: TEACHER_SECTION_CHOICES.map((s) => ({ value: s.value, label: s.label })),
    value: state.assignSection,
    threeWay: true,
    ariaLabel: 'Phân mục giao bài trong lớp',
    onChange: (val) => {
      state.assignSection = val;
      onSectionChanged?.(val);
    },
  });

  const sourceSeg = buildSegmentedControl({
    items: [
      { value: 'create', label: 'Tạo mới' },
      { value: 'attach', label: 'Gắn đề sẵn' },
      { value: 'notice', label: 'Dặn dò' },
    ],
    value: state.attachMode,
    threeWay: true,
    ariaLabel: 'Nguồn nội dung giao lớp',
    onChange: (val) => {
      state.attachMode = val;
      syncPanelVisibility();
      onAttachModeChanged?.(val);
    },
  });

  const dueInp = h('input', {
    type: 'datetime-local',
    className: 'kv-app-input',
    value: state.assignDueAt || '',
    onInput: (e) => {
      state.assignDueAt = e.target.value;
      state.dirty = true;
    },
  });

  const attachSel = createCustomSelect({
    options: [{ value: '', label: 'Đang tải bộ đề đã duyệt...' }],
    value: state.attachedContributionId || '',
    disabled: isEditPost,
    searchPlaceholder: 'Tìm bộ đề...',
    ariaLabel: 'Chọn bộ đề tự luyện có sẵn',
    onChange: (val) => {
      state.attachedContributionId = val || null;
      state.dirty = true;
    },
  });
  cleanups.push(() => attachSel.destroy());

  const attachWrap = h(
    'div',
    { className: 'kv-up-setting-row', hidden: true },
    h('span', { className: 'kv-up-setting-label' }, 'Bộ đề đính kèm'),
    h('div', { className: 'kv-up-setting-ctrl is-w-xl' }, attachSel.element)
  );

  const classesWrap = h('div', { className: 'kv-up-setting-row is-block', hidden: isEditPost });
  const assignBody = h('div', { className: 'kv-up-teacher-body' });

  const headerRow = h(
    'div',
    { className: 'kv-up-setting-row' },
    h(
      'div',
      { className: 'kv-up-teacher-head' },
      h('span', { className: 'kv-up-setting-label' }, isEditPost ? 'Đang sửa bài giao lớp' : 'Tùy chọn giáo viên'),
      h('span', { className: 'kv-chip' }, 'GV')
    ),
    h('div', { className: 'kv-up-setting-ctrl is-w-lg' }, modeSeg.element)
  );

  const sectionRow = h(
    'div',
    { className: 'kv-up-setting-row' },
    h('span', { className: 'kv-up-setting-label' }, 'Đưa vào mục lớp'),
    h('div', { className: 'kv-up-setting-ctrl is-w-lg' }, secSeg.element)
  );

  const sourceRow = h(
    'div',
    { className: 'kv-up-setting-row', hidden: isEditPost },
    h('span', { className: 'kv-up-setting-label' }, 'Hình thức giao'),
    h('div', { className: 'kv-up-setting-ctrl is-w-lg' }, sourceSeg.element)
  );

  const dueRow = h(
    'div',
    { className: 'kv-up-setting-row' },
    h('span', { className: 'kv-up-setting-label' }, 'Hạn nộp (tùy chọn)'),
    h('div', { className: 'kv-up-setting-ctrl is-w-lg' }, dueInp)
  );

  assignBody.append(sectionRow, sourceRow, attachWrap, dueRow, classesWrap);
  root.append(headerRow, assignBody);

  let eligibleClasses = [];
  let loadedQuizzesForSubject = null;

  function renderClassCheckPills() {
    clearEl(classesWrap);
    if (isEditPost || !state.isClassAssignment) {
      classesWrap.hidden = true;
      return;
    }
    if (!eligibleClasses.length) {
      classesWrap.hidden = false;
      classesWrap.appendChild(
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa có lớp phù hợp cùng khối để giao bài.')
      );
      return;
    }

    // Dọn các lớp không còn hợp lệ theo môn/khối mới
    for (const id of Array.from(state.assignClassIds)) {
      if (!eligibleClasses.some((c) => c.class_id === id)) state.assignClassIds.delete(id);
    }
    if (state.assignClassIds.size === 0) {
      const preferred = ctx.classId || ctx.defaultClassId || state.selectedClassId;
      const hit = eligibleClasses.find((c) => c.class_id === preferred) || eligibleClasses[0];
      if (hit) state.assignClassIds.add(hit.class_id);
    }

    classesWrap.hidden = false;
    const countMeta = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
    const pillCtrls = [];

    const syncPillsUI = () => {
      countMeta.textContent = `Gửi tới ${state.assignClassIds.size}/${eligibleClasses.length} lớp`;
      pillCtrls.forEach(({ id, ctrl }) => ctrl.setChecked(state.assignClassIds.has(id)));
    };

    const toggleAllBtn =
      eligibleClasses.length > 1
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => {
                const allOn = eligibleClasses.every((c) => state.assignClassIds.has(c.class_id));
                state.assignClassIds.clear();
                if (allOn) {
                  state.assignClassIds.add(eligibleClasses[0].class_id);
                } else {
                  eligibleClasses.forEach((c) => state.assignClassIds.add(c.class_id));
                }
                syncPillsUI();
              },
            },
            'Chọn tất cả / 1 lớp'
          )
        : null;

    const grid = h('div', { className: 'kv-check-pill-grid' });
    for (const cls of eligibleClasses) {
      const ctrl = createCheckPill({
        label: `Lớp ${cls.name}`,
        sub: `Khối ${cls.grade_id}`,
        checked: state.assignClassIds.has(cls.class_id),
        onChange: (checked) => {
          if (checked) {
            state.assignClassIds.add(cls.class_id);
          } else {
            if (state.assignClassIds.size <= 1) {
              ctrl.setChecked(true);
              return;
            }
            state.assignClassIds.delete(cls.class_id);
          }
          syncPillsUI();
        },
      });
      pillCtrls.push({ id: cls.class_id, ctrl });
      grid.appendChild(ctrl.element);
    }

    classesWrap.append(
      h(
        'div',
        { className: 'kv-q-head', style: { marginBottom: '2px' } },
        h('span', { className: 'kv-up-setting-label' }, 'Chọn lớp nhận bài'),
        h('div', { className: 'kv-pill-row' }, countMeta, toggleAllBtn)
      ),
      grid
    );
    syncPillsUI();
  }

  async function refreshQuizzes() {
    if (isEditPost || !state.isClassAssignment || state.attachMode !== 'attach') return;
    const subId = state.selectedSubject?.id;
    if (!subId || loadedQuizzesForSubject === subId) return;
    loadedQuizzesForSubject = subId;
    const primaryCls = Array.from(state.assignClassIds)[0] || ctx.classId || state.selectedClassId;
    const opts = await loadAttachableQuizzesForSubject(sb, subId, primaryCls);
    attachSel.setOptions([
      { value: '', label: opts.length ? 'Chọn một bộ đề đã duyệt...' : 'Chưa có bộ đề đã duyệt của môn này' },
      ...opts,
    ]);
    if (state.attachedContributionId && opts.some((o) => o.value === state.attachedContributionId)) {
      attachSel.setValue(state.attachedContributionId);
    } else {
      attachSel.setValue('');
      state.attachedContributionId = null;
    }
  }

  async function refreshEligibleClasses() {
    if (isEditPost) return;
    const sub = state.selectedSubject;
    eligibleClasses = await fetchEligibleTeacherClasses(
      sb,
      me,
      ctx.managedClasses,
      sub?.id || null,
      sub?.grade_id || null,
      ctx.classId || ctx.defaultClassId || state.selectedClassId
    );
    renderClassCheckPills();
  }

  function syncPanelVisibility() {
    assignBody.hidden = !state.isClassAssignment;
    attachWrap.hidden = !(state.isClassAssignment && !isEditPost && state.attachMode === 'attach');
    sourceRow.hidden = isEditPost;
    modeSeg.setValue(state.isClassAssignment ? 'assign' : 'normal');
    secSeg.setValue(state.assignSection);
    sourceSeg.setValue(state.attachMode);
    if (state.isClassAssignment) {
      refreshQuizzes();
    }
  }

  syncPanelVisibility();
  refreshEligibleClasses();

  return {
    element: root,
    sync: () => {
      syncPanelVisibility();
      refreshEligibleClasses();
    },
    setSection: (sec) => {
      state.assignSection = sec;
      secSeg.setValue(sec);
    },
    getEligibleCount: () => eligibleClasses.length,
  };
}

/**
 * Lưu / tạo các bản ghi class_posts cho giáo viên (hỗ trợ cả tạo mới nhiều lớp lẫn sửa bài cũ).
 */
export async function saveTeacherClassPostRecords({ sb, state, bodyDoc, contributionId = null }) {
  const title = state.currentTitle.trim();
  const dueIso = state.assignDueAt ? new Date(state.assignDueAt).toISOString() : null;
  const secCfg = TEACHER_SECTION_CHOICES.find((s) => s.value === state.assignSection) || TEACHER_SECTION_CHOICES[0];
  const safeBody = sanitizeDoc(bodyDoc);

  if (state.editClassPost?.id) {
    const { error } = await sb.rpc('update_class_post', {
      p_post: state.editClassPost.id,
      p_title: title,
      p_body: safeBody,
      p_due: dueIso,
      p_section: secCfg.value,
    });
    if (error) throw error;
    return { updated: true, count: 1 };
  }

  const targetClassIds = Array.from(state.assignClassIds || []);
  if (!targetClassIds.length) {
    throw new Error('Hãy chọn ít nhất 1 lớp nhận bài.');
  }
  const subjectId = state.selectedSubject?.id;
  if (!subjectId) {
    throw new Error('Hãy chọn môn học trước khi giao bài.');
  }

  for (const cid of targetClassIds) {
    const { error } = await sb.rpc('create_class_post', {
      p_class: cid,
      p_subject: subjectId,
      p_kind: secCfg.postKind,
      p_title: title,
      p_body: safeBody,
      p_due: dueIso,
      p_contribution: contributionId || null,
      p_section: secCfg.value,
    });
    if (error) throw error;
  }

  return { updated: false, count: targetClassIds.length };
}
