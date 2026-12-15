// src/features/editor/editor-helpers.js — Tiện ích dùng chung cho trình đăng bài & trình sửa bản nháp.
import { getMe } from '../../app/session.js';
import { getScope } from '../../app/scope.js';
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { filterLessonsForScope } from '../../app/lesson-filters.js';
import { scanRawQuizDeterministically } from '../upload/structure-scanner.js';
import { createCustomSelect } from '../../ui/select.js';
import { h, clearEl } from '../../ui/dom.js';
import { prefersReducedMotion } from '../../ui/modal.js';
import {
  countQuestionsByType,
  normalizeTypeQuotas,
  sumTypeQuotas,
  formatTypeQuotaSummary,
  openQuizTypeQuotaModal,
} from './quiz-type-quota-modal.js';

export const SECTION_KIND_TABS = [
  { key: 'knowledge', label: 'Lý thuyết' },
  { key: 'quiz', label: 'Tự luyện' },
  { key: 'summary', label: 'Tóm tắt' },
];

export const VISIBILITY_DROPDOWN_OPTS = [
  { value: 'scope', label: 'Công khai', sub: 'Hiện theo phạm vi sau khi duyệt' },
  { value: 'unlisted', label: 'Không công khai', sub: 'Chia sẻ bằng liên kết & mã' },
  { value: 'private', label: 'Riêng tư', sub: 'Chỉ mình tôi xem được' },
];

export function getKindViLabel(kind) {
  if (kind === 'quiz') return 'Tự luyện';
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

export async function fetchLessonChoices(sb, preSubjectId, preGradeId, { classId = null } = {}) {
  const has05b = await probeSchema05b(sb);
  const me = getMe();
  const curScope = getScope();
  const targetClassId = classId || (curScope?.type === 'class' ? curScope.id : null);
  const myClassIds = Array.from(
    new Set(
      [
        targetClassId,
        ...(Array.isArray(me?.classes) ? me.classes.map((c) => c?.class_id) : []),
        ...(Array.isArray(me?.managedClasses) ? me.managedClasses.map((c) => c?.class_id) : []),
      ].filter(Boolean)
    )
  );

  const gradesPromise = sb.from('grades').select('id, is_open');
  const classSubsPromise =
    has05b && myClassIds.length > 0
      ? sb.from('class_subjects').select('class_id, subject_id').in('class_id', myClassIds)
      : Promise.resolve({ data: null, error: null });

  let subRes;
  if (has05b) {
    subRes = await sb
      .from('subjects')
      .select('id, grade_id, name, full_name, slug, sort, is_hidden, school_id, color_light, color_dark')
      .order('grade_id')
      .order('sort');
    if (subRes.error && isMissingSchemaError(subRes.error)) {
      subRes = await sb
        .from('subjects')
        .select('id, grade_id, name, slug, sort, is_hidden, school_id')
        .order('grade_id')
        .order('sort');
    }
  } else {
    subRes = await sb.from('subjects').select('id, grade_id, name, slug, sort').order('grade_id').order('sort');
  }
  const [gradesRes, classSubsRes] = await Promise.all([gradesPromise, classSubsPromise]);
  const openGrades =
    !gradesRes?.error && Array.isArray(gradesRes?.data) && gradesRes.data.length > 0
      ? new Set(gradesRes.data.filter((g) => g.is_open).map((g) => Number(g.id)))
      : null;

  let classSubjectMap = null;
  if (has05b && myClassIds.length > 0 && !classSubsRes?.error && Array.isArray(classSubsRes?.data)) {
    classSubjectMap = new Map();
    for (const r of classSubsRes.data) {
      if (!classSubjectMap.has(r.subject_id)) classSubjectMap.set(r.subject_id, new Set());
      classSubjectMap.get(r.subject_id).add(r.class_id);
    }
  }

  const subjects = subRes.data || [];
  const scopeSchoolId =
    curScope?.type === 'school'
      ? curScope.id
      : curScope?.type === 'class'
        ? curScope.schoolId
        : null;
  const baseVisible = subjects.filter(
    (s) => !s.is_hidden && (!openGrades || openGrades.has(Number(s.grade_id)))
  );
  const targetClassObj = targetClassId
    ? [...(me?.classes || []), ...(me?.managedClasses || [])].find((c) => c?.class_id === targetClassId)
    : null;
  const targetClassSchoolId = targetClassObj?.school_id || null;
  const preSubRow = preSubjectId ? baseVisible.find((s) => s.id === preSubjectId) : null;
  const effectiveSchoolId = preSubRow
    ? (preSubRow.school_id || null)
    : (targetClassSchoolId || scopeSchoolId);
  let scopedSubs;
  if (targetClassId && classSubjectMap && !preSubjectId) {
    scopedSubs = baseVisible.filter((s) => classSubjectMap.get(s.id)?.has(targetClassId));
  } else {
    scopedSubs = baseVisible.filter((s) =>
      effectiveSchoolId ? s.school_id === effectiveSchoolId : !s.school_id
    );
  }
  const visibleSubs =
    targetClassId && classSubjectMap && !preSubjectId
      ? scopedSubs
      : scopedSubs.length
        ? scopedSubs
        : baseVisible;
  if (!visibleSubs.length) {
    return { subjects: [], lessonsBySubject: new Map(), allLessonsBySubject: new Map(), defaultSub: null, classSubjectMap };
  }

  const subIds = visibleSubs.map((s) => s.id);
  let lesRes = await sb
    .from('lessons')
    .select('id, subject_id, school_id, title, sort')
    .in('subject_id', subIds)
    .order('sort');
  if (lesRes.error && isMissingSchemaError(lesRes.error)) {
    lesRes = await sb
      .from('lessons')
      .select('id, subject_id, title, sort')
      .in('subject_id', subIds)
      .order('sort');
  }
  const rawLessons = lesRes.data || [];
  const allLessonsBySubject = new Map();
  for (const les of rawLessons) {
    if (!allLessonsBySubject.has(les.subject_id)) allLessonsBySubject.set(les.subject_id, []);
    allLessonsBySubject.get(les.subject_id).push(les);
  }

  const lessons = filterLessonsForScope(rawLessons, getScope());

  const lessonsBySubject = new Map();
  for (const les of lessons) {
    if (!lessonsBySubject.has(les.subject_id)) lessonsBySubject.set(les.subject_id, []);
    lessonsBySubject.get(les.subject_id).push(les);
  }

  let defaultSub = preSubjectId ? visibleSubs.find((s) => s.id === preSubjectId) : null;
  if (!defaultSub && preGradeId) {
    defaultSub = visibleSubs.find((s) => Number(s.grade_id) === Number(preGradeId));
  }
  return {
    subjects: visibleSubs,
    lessonsBySubject,
    allLessonsBySubject,
    defaultSub: defaultSub || visibleSubs[0],
    classSubjectMap,
  };
}

export function getLessonsForPostingScope(
  allLessonsBySubject,
  subjectId,
  { scopeType = 'public', classId = null, assignClassIds = null, isClassAssignment = false, selectedSubject = null, me = null, curScope = null } = {}
) {
  const rawList = allLessonsBySubject?.get?.(subjectId) || [];
  const effType = isClassAssignment ? 'class' : scopeType;

  if (effType === 'public') {
    return filterLessonsForScope(rawList, { type: 'public', id: null, schoolId: null });
  }

  if (effType === 'class') {
    const firstAssignCid =
      isClassAssignment && assignClassIds
        ? Array.from(assignClassIds)[0] || null
        : null;
    const activeCid = firstAssignCid || classId || (curScope?.type === 'class' ? curScope.id : null);
    const cls = (me?.classes || []).find((c) => c && c.class_id === activeCid);
    const schoolId =
      cls?.school_id ||
      selectedSubject?.school_id ||
      (curScope?.type === 'class' ? curScope.schoolId : null) ||
      (curScope?.type === 'school' ? curScope.id : null) ||
      me?.schoolId ||
      me?.managedSchoolIds?.[0] ||
      null;
    return filterLessonsForScope(rawList, { type: 'class', id: activeCid, schoolId });
  }

  const schoolId =
    selectedSubject?.school_id ||
    (curScope?.type === 'school' ? curScope.id : null) ||
    me?.schoolId ||
    me?.managedSchoolIds?.[0] ||
    null;
  return filterLessonsForScope(rawList, { type: 'school', id: schoolId, schoolId });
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

export function buildSegmentedControl({
  items = [],
  value = '',
  threeWay = false,
  fullWidth = false,
  ariaLabel = '',
  onChange = null,
  onReselect = null,
}) {
  let curItems = items;
  let curValue = value;
  const btns = [];
  const useFullWidth = threeWay || fullWidth;
  const root = h('div', {
    className: 'kv-seg',
    role: 'radiogroup',
    'aria-label': ariaLabel,
  });
  const thumb = h('span', { className: 'kv-seg-thumb', 'aria-hidden': 'true' });

  function syncLayoutClass() {
    root.classList.remove('kv-seg-1', 'kv-seg-2', 'kv-seg-3');
    if (useFullWidth) {
      const n = Math.max(1, Math.min(3, curItems.length));
      root.classList.add(`kv-seg-${n}`);
    } else if (curItems.length === 3) {
      root.classList.add('kv-seg-3');
    } else if (curItems.length === 1) {
      root.classList.add('kv-seg-1');
    }
  }

  function sync() {
    syncLayoutClass();
    let idx = curItems.findIndex((it) => it.value === curValue);
    if (idx < 0) idx = 0;
    if (curItems[idx]) curValue = curItems[idx].value;
    root.style.setProperty('--seg-idx', String(idx));
    btns.forEach((b, i) => {
      const it = curItems[i];
      if (!it) return;
      const on = it.value === curValue;
      b.setAttribute('aria-checked', String(on));
      b.disabled = Boolean(it.disabled);
      b.style.opacity = it.disabled ? '0.4' : '';
      b.style.cursor = it.disabled ? 'not-allowed' : '';
    });
  }

  function rebuildButtons() {
    btns.length = 0;
    clearEl(root);
    root.appendChild(thumb);
    curItems.forEach((it, i) => {
      const btn = h(
        'button',
        {
          type: 'button',
          role: 'radio',
          className: 'kv-seg-btn',
          disabled: Boolean(it.disabled),
          title: it.title || it.label,
          onClick: () => {
            const curIt = curItems[i];
            if (!curIt || curIt.disabled) return;
            if (curValue === curIt.value) {
              onReselect?.(curValue, curIt);
              return;
            }
            curValue = curIt.value;
            sync();
            onChange?.(curValue, curIt);
          },
        },
        it.label
      );
      btns.push(btn);
      root.appendChild(btn);
    });
  }

  rebuildButtons();
  sync();

  return {
    element: root,
    get value() {
      return curValue;
    },
    setValue(nextVal) {
      curValue = nextVal;
      sync();
    },
    updateItems(nextItems, nextValue = curValue) {
      const sameShape =
        nextItems.length === curItems.length &&
        nextItems.every((it, idx) => curItems[idx] && curItems[idx].value === it.value);
      curItems = nextItems;
      curValue = nextValue;
      if (!sameShape) {
        rebuildButtons();
      } else {
        btns.forEach((b, i) => {
          if (!curItems[i]) return;
          b.textContent = curItems[i].label;
          b.title = curItems[i].title || curItems[i].label;
        });
      }
      sync();
    },
  };
}

export const QUIZ_TIME_LIMIT_OPTIONS = [
  { value: '0', label: 'Tự do' },
  { value: '600', label: '10 phút' },
  { value: '900', label: '15 phút' },
  { value: '1800', label: '30 phút' },
  { value: '2700', label: '45 phút' },
  { value: '3600', label: '60 phút' },
];

export function mountQuizAuthorSettings(
  hostEl,
  {
    timeLimitSec = 0,
    sessionQuestionCount = null,
    typeQuotas = null,
    shuffleQuestions = true,
    shuffleOptions = true,
    totalQuestions = 0,
    questions = null,
    onChange = null,
  } = {}
) {
  let curTimeLimitSec = Number(timeLimitSec) > 0 ? Number(timeLimitSec) : 0;
  let curTypeCounts = Array.isArray(questions)
    ? countQuestionsByType(questions)
    : { mcq: 0, tf: 0, short: 0, typesCount: 0, total: Math.max(0, Math.floor(Number(totalQuestions) || 0)) };
  let curTotal = curTypeCounts.total;
  let curTypeQuotas = curTypeCounts.typesCount >= 2 ? normalizeTypeQuotas(typeQuotas, curTypeCounts) : null;
  const initFixed =
    curTypeQuotas
      ? sumTypeQuotas(curTypeQuotas)
      : Number.isInteger(Number(sessionQuestionCount)) && Number(sessionQuestionCount) > 0
        ? Math.floor(Number(sessionQuestionCount))
        : null;
  let countMode = initFixed ? 'fixed' : 'learner';
  let fixedCount = initFixed || Math.min(20, Math.max(1, curTotal || 10));
  let curShuffle = shuffleQuestions !== false;
  let curShuffleOptions = shuffleOptions !== false;

  const getValues = () => {
    const activeQuotas =
      countMode === 'fixed' && curTypeCounts.typesCount >= 2
        ? normalizeTypeQuotas(curTypeQuotas, curTypeCounts)
        : null;
    const safeFixed = activeQuotas
      ? sumTypeQuotas(activeQuotas)
      : curTotal > 0
        ? Math.max(1, Math.min(curTotal, Math.floor(Number(fixedCount) || 1)))
        : Math.max(1, Math.floor(Number(fixedCount) || 1));
    return {
      timeLimitSec: curTimeLimitSec,
      sessionQuestionCount: countMode === 'fixed' ? safeFixed : null,
      typeQuotas: activeQuotas,
      shuffleQuestions: curShuffle,
      shuffleOptions: curShuffleOptions,
    };
  };

  const emit = () => onChange?.(getValues());

  const timeSel = createCustomSelect({
    options: QUIZ_TIME_LIMIT_OPTIONS,
    value: String(curTimeLimitSec),
    searchable: false,
    ariaLabel: 'Thời gian làm bài',
    style: { minWidth: '0', width: '100%' },
    onChange: (val) => {
      curTimeLimitSec = Number(val) || 0;
      emit();
    },
  });

  const countCapEl = h('span', { className: 'kv-app-meta', style: { margin: 0, whiteSpace: 'nowrap' } }, '');
  const countWarnEl = h(
    'span',
    {
      className: 'kv-app-err',
      hidden: true,
      style: { margin: 0, fontSize: '12px', flex: '1 0 100%', textAlign: 'right' },
    },
    ''
  );

  const countInput = h('input', {
    type: 'text',
    className: 'kv-app-input kv-quiz-count-input',
    inputMode: 'numeric',
    pattern: '[0-9]*',
    maxLength: 3,
    value: String(fixedCount),
    'aria-label': 'Số câu cố định mỗi lượt làm',
    onInput: () => {
      curTypeQuotas = null;
      const digitsOnly = countInput.value.replace(/\D+/g, '');
      if (digitsOnly !== countInput.value) {
        countInput.value = digitsOnly;
      }
      if (!digitsOnly) {
        countWarnEl.hidden = true;
        syncQuotaButton();
        return;
      }
      const num = Math.floor(Number(digitsOnly));
      const upper = curTotal > 0 ? curTotal : 200;
      if (!Number.isFinite(num) || num < 1) {
        fixedCount = 1;
        countWarnEl.textContent = 'Số câu tối thiểu là 1.';
        countWarnEl.hidden = false;
      } else if (num > upper) {
        fixedCount = upper;
        countInput.value = String(upper);
        countWarnEl.textContent = curTotal > 0
          ? `Không được lớn hơn tổng số câu hiện có (${curTotal} câu).`
          : 'Tối đa 200 câu mỗi lượt làm.';
        countWarnEl.hidden = false;
      } else {
        fixedCount = num;
        countWarnEl.hidden = true;
      }
      syncQuotaButton();
      emit();
    },
    onBlur: () => {
      const upper = curTotal > 0 ? curTotal : 200;
      const parsed = Math.floor(Number(countInput.value.replace(/\D+/g, '')));
      const clamped = Number.isFinite(parsed) && parsed > 0 ? Math.min(upper, parsed) : Math.min(upper, Math.max(1, fixedCount || 1));
      fixedCount = clamped;
      countInput.value = String(clamped);
      countWarnEl.hidden = true;
      syncQuotaButton();
      emit();
    },
  });

  const quotaBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-ghost is-sm kv-quiz-quota-btn',
      hidden: true,
      onClick: () => {
        if (curTypeCounts.typesCount < 2) return;
        openQuizTypeQuotaModal({
          availCounts: curTypeCounts,
          initialQuotas: curTypeQuotas,
          onApply: (nextQuotas) => {
            curTypeQuotas = normalizeTypeQuotas(nextQuotas, curTypeCounts);
            if (curTypeQuotas) {
              fixedCount = sumTypeQuotas(curTypeQuotas);
              countInput.value = String(fixedCount);
              countWarnEl.hidden = true;
            }
            syncQuotaButton();
            emit();
          },
        });
      },
    },
    'Phân bổ dạng câu'
  );

  const syncQuotaButton = () => {
    const showBtn = countMode === 'fixed' && curTypeCounts.typesCount >= 2;
    quotaBtn.hidden = !showBtn;
    if (!showBtn) return;
    const summary = curTypeQuotas ? formatTypeQuotaSummary(curTypeQuotas) : '';
    quotaBtn.textContent = summary ? `Dạng câu: ${summary}` : 'Phân bổ dạng câu';
    quotaBtn.classList.toggle('is-primary', Boolean(summary));
    quotaBtn.classList.toggle('is-ghost', !Boolean(summary));
  };

  const fixedSubBox = h(
    'div',
    { className: 'kv-quiz-count-inline', hidden: countMode !== 'fixed' },
    countInput,
    countCapEl,
    quotaBtn
  );

  const syncCountUI = () => {
    const isFixed = countMode === 'fixed';
    fixedSubBox.hidden = !isFixed;
    if (curTypeQuotas) {
      curTypeQuotas = curTypeCounts.typesCount >= 2 ? normalizeTypeQuotas(curTypeQuotas, curTypeCounts) : null;
      if (curTypeQuotas) {
        fixedCount = sumTypeQuotas(curTypeQuotas);
        countInput.value = String(fixedCount);
      }
    }
    if (curTotal > 0 && fixedCount > curTotal) {
      fixedCount = curTotal;
      countInput.value = String(curTotal);
    }
    countCapEl.textContent = curTotal > 0 ? `/ ${curTotal} câu` : 'câu';
    syncQuotaButton();
  };

  const countModeSeg = buildSegmentedControl({
    items: [
      { value: 'learner', label: 'Tùy chỉnh', title: 'Người làm tự chọn toàn bộ hoặc số câu tùy ý' },
      { value: 'fixed', label: 'Cố định', title: 'Khóa số câu mỗi lượt làm' },
    ],
    value: countMode,
    fullWidth: true,
    ariaLabel: 'Chế độ số câu mỗi lượt làm',
    onChange: (val) => {
      countMode = val === 'fixed' ? 'fixed' : 'learner';
      if (countMode === 'fixed') {
        if (curTotal > 0 && (fixedCount < 1 || fixedCount > curTotal)) {
          fixedCount = Math.min(curTotal, Math.max(1, fixedCount || curTotal));
        }
        countInput.value = String(fixedCount);
        countWarnEl.hidden = true;
      }
      syncCountUI();
      emit();
      if (countMode === 'fixed') requestAnimationFrame(() => countInput.focus());
    },
  });

  const shuffleSeg = buildSegmentedControl({
    items: [
      { value: 'on', label: 'Bật', title: 'Xáo trộn thứ tự câu hỏi mỗi lượt làm' },
      { value: 'off', label: 'Tắt', title: 'Giữ đúng thứ tự câu hỏi gốc' },
    ],
    value: curShuffle ? 'on' : 'off',
    fullWidth: true,
    ariaLabel: 'Xáo trộn câu hỏi',
    onChange: (val) => {
      curShuffle = val === 'on';
      emit();
    },
  });

  const shuffleOptSeg = buildSegmentedControl({
    items: [
      { value: 'on', label: 'Bật', title: 'Xáo trộn phương án A/B/C/D và ý a/b/c/d mỗi lượt làm' },
      { value: 'off', label: 'Tắt', title: 'Giữ nguyên thứ tự phương án gốc' },
    ],
    value: curShuffleOptions ? 'on' : 'off',
    fullWidth: true,
    ariaLabel: 'Xáo trộn phương án',
    onChange: (val) => {
      curShuffleOptions = val === 'on';
      emit();
    },
  });

  const root = h(
    'div',
    { className: 'kv-quiz-author-settings' },
    h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, 'Thời gian làm bài'),
      h('div', { className: 'kv-up-setting-ctrl' }, timeSel.element)
    ),
    h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, 'Số câu mỗi lượt làm'),
      h(
        'div',
        { className: 'kv-up-setting-ctrl kv-quiz-count-ctrl' },
        fixedSubBox,
        h('div', { className: 'kv-quiz-seg-wrap' }, countModeSeg.element)
      ),
      countWarnEl
    ),
    h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn câu hỏi'),
      h('div', { className: 'kv-up-setting-ctrl is-w-sm' }, shuffleSeg.element)
    ),
    h(
      'div',
      { className: 'kv-up-setting-row' },
      h('span', { className: 'kv-up-setting-label' }, 'Xáo trộn phương án'),
      h('div', { className: 'kv-up-setting-ctrl is-w-sm' }, shuffleOptSeg.element)
    )
  );

  syncCountUI();
  clearEl(hostEl);
  hostEl.appendChild(root);

  return {
    element: root,
    getValues,
    setTotalQuestions(nextTotal) {
      const prevFixed = fixedCount;
      curTotal = Math.max(0, Math.floor(Number(nextTotal) || 0));
      curTypeCounts = { ...curTypeCounts, total: curTotal };
      syncCountUI();
      if (countMode === 'fixed' && curTotal > 0 && prevFixed !== fixedCount) {
        emit();
      }
    },
    setQuestionPool(nextQuestions) {
      const prevFixed = fixedCount;
      const prevQuotasJson = JSON.stringify(curTypeQuotas);
      curTypeCounts = countQuestionsByType(nextQuestions);
      curTotal = curTypeCounts.total;
      syncCountUI();
      if (countMode === 'fixed' && (prevFixed !== fixedCount || prevQuotasJson !== JSON.stringify(curTypeQuotas))) {
        emit();
      }
    },
    destroy() {
      timeSel.destroy();
    },
  };
}
