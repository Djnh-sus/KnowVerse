// src/features/shared/labels.js — Nhãn chuẩn hóa dùng chung cho loại bài, phạm vi, trạng thái, vai trò và dạng câu hỏi.

export const CONTRIBUTION_KIND_LABELS = Object.freeze({
  knowledge: 'Lý thuyết',
  quiz: 'Luyện tập',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
});

export const CONTRIBUTION_SCOPE_LABELS = Object.freeze({
  public: 'Chung',
  school: 'Trường',
  class: 'Lớp',
});

export const CONTRIBUTION_SCOPE_LONG_LABELS = Object.freeze({
  public: 'Cộng đồng',
  school: 'Trường',
  class: 'Lớp',
});

export const CONTRIBUTION_VISIBILITY_LABELS = Object.freeze({
  scope: 'Công khai',
  unlisted: 'Không công khai',
  private: 'Riêng tư',
});

export const REVISION_STATUS_META = Object.freeze({
  draft: Object.freeze({ label: 'Nháp', cls: '' }),
  pending: Object.freeze({ label: 'Chờ duyệt', cls: 'is-warn' }),
  approved: Object.freeze({ label: 'Đã duyệt', cls: 'is-ok' }),
  rejected: Object.freeze({ label: 'Bị từ chối', cls: 'is-bad' }),
  superseded: Object.freeze({ label: 'Đã thay mới', cls: '' }),
});

export const CLASS_SECTION_LABELS = Object.freeze({
  'ly-thuyet': 'Lý thuyết',
  'tu-luyen': 'Luyện tập',
  'tai-len': 'Tóm tắt',
});

export const QTYPE_LABELS = Object.freeze({
  mcq: 'Trắc nghiệm',
  tf: 'Đúng / Sai (4 ý)',
  short: 'Trả lời ngắn',
});

export const ROLE_LABELS = Object.freeze({
  admin: 'Quản trị viên',
  school_manager: 'Quản lý trường',
  subject_manager: 'Quản lý môn',
  school_subject: 'GV bộ môn trường',
  homeroom: 'GV chủ nhiệm',
  class_subject: 'GV bộ môn lớp',
  teacher: 'Giáo viên',
  student: 'Học sinh',
  member: 'Thành viên trường',
});

export function getKindLabel(kind) {
  return CONTRIBUTION_KIND_LABELS[kind] || String(kind || '');
}

export function getScopeLabel(scope, { long = false } = {}) {
  const table = long ? CONTRIBUTION_SCOPE_LONG_LABELS : CONTRIBUTION_SCOPE_LABELS;
  return table[scope] || String(scope || '');
}

export function getVisibilityLabel(visibility) {
  return CONTRIBUTION_VISIBILITY_LABELS[visibility] || '';
}

export function getRevisionStatusMeta(status, state = 'active') {
  if (state === 'hidden') return { label: 'Đang bị ẩn', cls: 'is-bad' };
  const meta = REVISION_STATUS_META[status];
  return meta ? { label: meta.label, cls: meta.cls } : { label: String(status || ''), cls: '' };
}

export function getClassSectionLabel(section, kind = '') {
  if (section && CLASS_SECTION_LABELS[section]) return CLASS_SECTION_LABELS[section];
  return kind === 'assignment' ? 'Luyện tập' : 'Lý thuyết';
}

export function getQtypeLabel(qtype) {
  return QTYPE_LABELS[qtype] || 'Trắc nghiệm';
}

export function getRoleLabel(role) {
  return ROLE_LABELS[role] || String(role || '');
}
