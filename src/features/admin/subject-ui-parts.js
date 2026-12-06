// src/features/admin/subject-ui-parts.js — Thành phần UI dùng chung cho thẻ/header môn học & card phân quyền ở Admin / Trường.
import { resolveSubjectSwatch } from './subject-style-picker.js';
import { h } from '../../ui/dom.js';

export function renderSubjectSquareSwatch(subject, size = 'md') {
  const cls =
    size === 'lg'
      ? 'kv-subject-swatch-lg'
      : size === 'sm'
        ? 'kv-subject-swatch-sm'
        : 'kv-subject-swatch-md';
  return h('span', {
    className: cls,
    'aria-hidden': 'true',
    style: { background: resolveSubjectSwatch(subject) },
  });
}

export function renderSubjectDetailBadge({ subject, name, badgeEl = null }) {
  return h(
    'div',
    { className: 'kv-subject-detail-badge' },
    renderSubjectSquareSwatch(subject, 'md'),
    h('strong', { className: 'kv-subject-detail-name' }, name),
    badgeEl
  );
}

export function renderTeacherAssignCard({ title, description = '', selectEl = null, actionBtn = null, chipsEl = null }) {
  return h(
    'div',
    { className: 'kv-app-card kv-app-stack kv-assign-card' },
    h(
      'div',
      { className: 'kv-assign-card-head' },
      h(
        'div',
        { className: 'kv-assign-card-info' },
        h('h4', { className: 'kv-assign-card-title' }, title),
        description ? h('p', { className: 'kv-assign-card-desc' }, description) : null
      ),
      selectEl || actionBtn
        ? h('div', { className: 'kv-assign-card-controls' }, selectEl, actionBtn)
        : null
    ),
    chipsEl
  );
}
