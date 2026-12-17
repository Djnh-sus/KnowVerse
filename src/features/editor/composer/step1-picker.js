// src/features/editor/composer/step1-picker.js — Bước 1 chọn môn học, khối lớp, bài học và mục đăng bài.
import { buildLessonSelectOptions } from '../contribution-helpers.js';
import { resolveSubjectSwatch } from '../../admin/subject-style-picker.js';
import {
  createCustomSelect,
  createSubjectGradePicker,
  createSlidingTabs,
} from '../../../ui/select.js';
import { h, clearEl } from '../../../ui/dom.js';
import {
  SECTION_KIND_TABS,
  animateStepTransition,
  getLessonsForPostingScope,
  buildSegmentedControl,
} from '../editor-helpers.js';

export function renderStep1Picker({
  me,
  curScope,
  host,
  scrollWrap,
  modal,
  state,
  subjects,
  allLessonsBySubject,
  cleanups,
  runCleanups,
  resetDraftIdentityIfMetaChanged,
  reattachLenis,
  onContinue,
}) {
  runCleanups();
  clearEl(host);
  modal.setTitle('Tạo bài mới', '');

  const lesSel = createCustomSelect({
    options: [],
    value: state.selectedLessonId,
    searchPlaceholder: 'Tìm bài học...',
    ariaLabel: 'Chọn bài học',
  });
  cleanups.push(() => lesSel.destroy());

  const syncStep1Lessons = () => {
    const list = getLessonsForPostingScope(allLessonsBySubject, state.selectedSubject.id, {
      scopeType: state.selectedScope,
      classId: state.selectedClassId,
      assignClassIds: state.assignClassIds,
      isClassAssignment: state.isClassAssignment,
      selectedSubject: state.selectedSubject,
      me,
      curScope,
    });
    lesSel.setDisabled(false);
    if (state.selectedLessonId && !list.some((l) => l.id === state.selectedLessonId)) {
      state.selectedLessonId = '';
    }
    lesSel.setOptions(buildLessonSelectOptions(list), state.selectedLessonId);
  };

  const sgp = createSubjectGradePicker({
    subjects,
    value: state.selectedSubject.id,
    resolveSwatch: resolveSubjectSwatch,
    ariaLabelSubject: 'Chọn môn học',
    ariaLabelGrade: 'Chọn khối lớp',
    onChange: (nextSubId) => {
      state.selectedSubject = subjects.find((s) => s.id === nextSubId) || state.selectedSubject;
      syncStep1Lessons();
    },
  });
  cleanups.push(() => sgp.destroy());
  syncStep1Lessons();

  const sectionTabValue = state.selectedKind === 'artifact' ? 'summary' : state.selectedKind;
  let artifactSubChoice = state.selectedKind === 'artifact';
  const artifactRow = h('div', { className: 'kv-app-field', hidden: sectionTabValue !== 'summary' });
  const formatSeg = buildSegmentedControl({
    items: [
      { value: 'summary', label: 'Tóm tắt & Công thức' },
      { value: 'artifact', label: 'Tệp HTML tương tác' },
    ],
    value: artifactSubChoice ? 'artifact' : 'summary',
    ariaLabel: 'Định dạng mục Tóm tắt',
    onChange: (val) => {
      artifactSubChoice = val === 'artifact';
      state.selectedKind = val;
    },
  });
  artifactRow.append(h('span', { className: 'kv-app-label' }, 'Định dạng tài liệu'), formatSeg.element);

  const kindTabs = createSlidingTabs({
    className: 'is-full',
    ariaLabel: 'Chọn 1 trong 3 mục của môn học',
    activeKey: sectionTabValue,
    items: SECTION_KIND_TABS,
    onChange: (key) => {
      if (key === 'summary') {
        artifactRow.hidden = false;
        state.selectedKind = artifactSubChoice ? 'artifact' : 'summary';
      } else {
        artifactRow.hidden = true;
        state.selectedKind = key;
      }
    },
  });
  cleanups.push(() => kindTabs.destroy());

  const nextBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary',
      onClick: () => {
        state.selectedLessonId = lesSel.value || '';
        resetDraftIdentityIfMetaChanged();
        onContinue();
      },
    },
    'Tiếp tục →'
  );

  host.append(
    h(
      'div',
      { className: 'kv-shell-card kv-app-stack' },
      h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Môn học và khối'), sgp.element),
      h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Bài học (tùy chọn)'), lesSel.element),
      h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Phân mục'), kindTabs.element),
      artifactRow,
      h(
        'div',
        { className: 'kv-app-actions-end' },
        h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() }, 'Hủy'),
        nextBtn
      )
    )
  );

  reattachLenis(scrollWrap, host);
  animateStepTransition(host, -1);
}
