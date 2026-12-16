// src/features/editor/editor-helpers.js — Facade tiện ích dùng chung cho trình đăng bài & trình sửa bản nháp.
import { scanRawQuizDeterministically } from '../upload/structure-scanner.js';
import { buildSegmentedControl } from '../../ui/segmented-control.js';
import { h, clearEl } from '../../ui/dom.js';
import { prefersReducedMotion } from '../../ui/modal.js';
import { fetchLessonChoices, getLessonsForPostingScope } from './lesson-choices.js';
import { QUIZ_TIME_LIMIT_OPTIONS, mountQuizAuthorSettings } from './quiz-author-settings.js';

export const SECTION_KIND_TABS = [
  { key: 'knowledge', label: 'Lý thuyết' },
  { key: 'quiz', label: 'Luyện tập' },
  { key: 'summary', label: 'Tóm tắt' },
];

export const VISIBILITY_DROPDOWN_OPTS = [
  { value: 'scope', label: 'Công khai', sub: 'Hiện theo phạm vi sau khi duyệt' },
  { value: 'unlisted', label: 'Không công khai', sub: 'Chia sẻ bằng liên kết & mã' },
  { value: 'private', label: 'Riêng tư', sub: 'Chỉ mình tôi xem được' },
];

export function getKindViLabel(kind) {
  if (kind === 'quiz') return 'Luyện tập';
  if (kind === 'artifact') return 'HTML tương tác';
  if (kind === 'summary') return 'Tóm tắt';
  return 'Lý thuyết';
}

export function animateStepTransition(el, dir = 1) {
  if (!el || !window.gsap || prefersReducedMotion()) return;
  window.gsap.killTweensOf(el);
  window.gsap.fromTo(
    el,
    { autoAlpha: 0, x: dir * 16 },
    { autoAlpha: 1, x: 0, duration: 0.24, ease: 'power3.out', clearProps: 'transform,opacity,visibility' }
  );
}

export async function renderQuotaStrip(container) {
  const sb = window.KV_SB;
  if (!sb || !container) return null;
  clearEl(container);
  try {
    const { data, error } = await sb.rpc('my_quota');
    if (error || !data) {
      container.hidden = true;
      return null;
    }
    container.hidden = false;
    if (data.is_admin) {
      container.appendChild(h('span', null, 'Hạn mức: Quản trị viên (không giới hạn bài đăng)'));
      return data;
    }
    container.append(
      h('span', null, `Đã đăng: ${data.total_used ?? 0}/${data.total_limit ?? 30}`),
      h('span', null, `· Đang chờ duyệt: ${data.pending_used ?? 0}/${data.pending_limit ?? 5}`),
      h('span', null, `· Gửi hôm nay: ${data.daily_used ?? 0}/${data.daily_limit ?? 10}`)
    );
    return data;
  } catch {
    container.hidden = true;
    return null;
  }
}

export function buildLimitPillText(q) {
  if (!q) return 'Hạn mức';
  if (q.is_admin) return 'Quản trị viên · Không giới hạn';
  return `${q.total_used ?? 0}/${q.total_limit ?? 30} bài · Hôm nay ${q.daily_used ?? 0}/${q.daily_limit ?? 10}`;
}

/**
 * Bộ phân tích câu hỏi cục bộ thông minh (Tầng 1) — trả về đầy đủ questions + diagnostics.
 */
export function parseRawQuizDetailed(rawText, opts) {
  return scanRawQuizDeterministically(rawText, opts);
}

/**
 * Bộ phân tích câu hỏi cục bộ khi AI format = OFF (tương thích ngược trả về mảng câu hỏi).
 */
export function parseRawQuizLocally(rawText) {
  return scanRawQuizDeterministically(rawText).questions;
}

export function insertAtCursor(textarea, beforeText, afterText = '', fallbackSample = '') {
  if (!textarea) return;
  const start = textarea.selectionStart ?? textarea.value.length;
  const end = textarea.selectionEnd ?? textarea.value.length;
  const selected = textarea.value.slice(start, end);
  const middle = selected || fallbackSample;
  const inserted = `${beforeText}${middle}${afterText}`;
  textarea.value = `${textarea.value.slice(0, start)}${inserted}${textarea.value.slice(end)}`;
  const nextCaret = start + inserted.length;
  textarea.focus();
  textarea.setSelectionRange(nextCaret, nextCaret);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

export {
  buildSegmentedControl,
  fetchLessonChoices,
  getLessonsForPostingScope,
  QUIZ_TIME_LIMIT_OPTIONS,
  mountQuizAuthorSettings,
};
