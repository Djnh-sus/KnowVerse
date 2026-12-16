// src/ui/select.js — Facade mỏng re-export 100% API điều khiển chọn (CustomSelect, MultiSelect, CheckPill, SlidingTabs, SubjectGradePicker).
export { iconArrowLeft } from './icons.js';
export { createCustomSelect, buildTeacherSelectConfig } from './controls/custom-select.js';
export { createMultiSelectDropdown } from './controls/multi-select.js';
export { createGradeCheckPills, createCheckPill } from './controls/check-pill.js';
export { createSlidingTabs } from './controls/sliding-tabs.js';
export { createSubjectGradePicker } from '../features/shared/subject-grade-picker.js';
