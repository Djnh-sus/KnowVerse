// src/features/editor/editor-modal.js — Giao diện Tạo & Tải bài mới theo wireframe (Step 1 ngoài môn -> Step 2 soạn/tải/AI/phạm vi/chế độ/xem trước) & Trình sửa bản nháp.
import { getMe } from '../../app/session.js';
import { getScope } from '../../app/scope.js';
import { probeSchema05b, isMissingSchemaError } from '../../app/capabilities.js';
import { filterLessonsForScope } from '../../app/lesson-filters.js';
import { translateError } from '../../app/errors.js';
import { triggerMailOutbox } from '../../app/mail-trigger.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { sanitizeDoc, renderDoc, renderArtifact } from './doc.js';
import {
  buildLessonSelectOptions,
  resolveSchoolPostingAccess,
  buildDraftMetaKey,
  createContributionOnServer,
} from './contribution-helpers.js';
import { markdownToDoc } from './markdown-bridge.js';
import { mountRichEditor, uploadContentImage } from './tiptap-editor.js';
import { mountQuizBuilder, normalizeIncomingQuestion, createEmptyQuestion } from './quiz-builder.js';
import { validateContributionDraft } from './validator.js';
import { callWithPasswordConfirm } from './confirm-action.js';
import { extractFromFile, chunkText, MAX_TOTAL_CHARS } from '../upload/file-extract.js';
import { aiBlocksToTipTapDoc, aiQuizResultsToQuestions } from '../upload/ai-mapper.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import {
  createCustomSelect,
  createSubjectGradePicker,
  createSlidingTabs,
} from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis, prefersReducedMotion } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const SECTION_KIND_TABS = [
  { key: 'knowledge', label: 'Lý thuyết' },
  { key: 'quiz', label: 'Tự luyện' },
  { key: 'summary', label: 'Tóm tắt' },
];

const VISIBILITY_DROPDOWN_OPTS = [
  { value: 'scope', label: 'Công khai', sub: 'Hiện theo phạm vi sau khi duyệt' },
  { value: 'unlisted', label: 'Không công khai', sub: 'Chia sẻ bằng liên kết & mã' },
  { value: 'private', label: 'Riêng tư', sub: 'Chỉ mình tôi xem được' },
];

function animateStepTransition(el, dir = 1) {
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

function buildLimitPillText(q) {
  if (!q) return 'Limit';
  if (q.is_admin) return 'Admin · Không giới hạn';
  return `${q.total_used ?? 0}/${q.total_limit ?? 30} bài · Hôm nay ${q.daily_used ?? 0}/${q.daily_limit ?? 10}`;
}

async function fetchLessonChoices(sb, preSubjectId, preGradeId) {
  const has05b = await probeSchema05b(sb);
  const gradesPromise = sb.from('grades').select('id, is_open');
  let subRes;
  if (has05b) {
    subRes = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, sort, is_hidden, school_id, color_light, color_dark, icon_key')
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
  const gradesRes = await gradesPromise;
  const openGrades =
    !gradesRes?.error && Array.isArray(gradesRes?.data) && gradesRes.data.length > 0
      ? new Set(gradesRes.data.filter((g) => g.is_open).map((g) => Number(g.id)))
      : null;

  const subjects = subRes.data || [];
  const visibleSubs = subjects.filter(
    (s) => !s.is_hidden && (!openGrades || openGrades.has(Number(s.grade_id)))
  );
  if (!visibleSubs.length) return { subjects: [], lessonsBySubject: new Map(), defaultSub: null };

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
  const lessons = filterLessonsForScope(lesRes.data || [], getScope());

  const lessonsBySubject = new Map();
  for (const les of lessons) {
    if (!lessonsBySubject.has(les.subject_id)) lessonsBySubject.set(les.subject_id, []);
    lessonsBySubject.get(les.subject_id).push(les);
  }

  let defaultSub = preSubjectId ? visibleSubs.find((s) => s.id === preSubjectId) : null;
  if (!defaultSub && preGradeId) {
    defaultSub = visibleSubs.find((s) => Number(s.grade_id) === Number(preGradeId));
  }
  return { subjects: visibleSubs, lessonsBySubject, defaultSub: defaultSub || visibleSubs[0] };
}

/**
 * Bộ phân tích câu hỏi cục bộ khi AI format = OFF.
 * Hỗ trợ dạng chuẩn:
 *  - "Câu 1: ... A. ... B. ... C. ... D. ... Đáp án: A / *A. ... Giải thích: ..."
 *  - Đúng/Sai 4 ý: "a) ... [Đúng]" hoặc "Đáp án: Đ - S - Đ - S"
 *  - Trả lời ngắn: "Đáp án: 42" (không có A/B/C/D)
 */
function parseRawQuizLocally(rawText) {
  const clean = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!clean) return [];

  const lines = clean.split('\n');
  const qChunks = [];
  let curLines = [];

  const isQuestionStart = (line) => /^(?:câu|bài)\s*\d+\s*[:.)\-]?|^\d+\s*[.)]\s+\S/i.test(line.trim());

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (/^#{1,3}\s+/.test(trimmed)) {
      // Bỏ qua tiêu đề phần khi tách câu hỏi
      if (curLines.length) {
        qChunks.push(curLines.join('\n'));
        curLines = [];
      }
      continue;
    }
    if (isQuestionStart(rawLine) && curLines.length > 0) {
      qChunks.push(curLines.join('\n'));
      curLines = [rawLine];
    } else if (trimmed || curLines.length > 0) {
      curLines.push(rawLine);
    }
  }
  if (curLines.length > 0) qChunks.push(curLines.join('\n'));

  const out = [];
  for (let idx = 0; idx < qChunks.length && out.length < 200; idx += 1) {
    const block = qChunks[idx].trim();
    if (!block) continue;
    const bLines = block.split('\n');
    const stemLines = [];
    const mcqOpts = [];
    const tfOpts = [];
    const tfVals = [];
    let ansLine = '';
    let explainLines = [];
    let inExplain = false;
    let starredIdx = null;

    for (const ln of bLines) {
      const t = ln.trim();
      if (!t) continue;

      if (/^(?:giải thích|lời giải|hướng dẫn)\s*[:\-]?\s*/i.test(t)) {
        inExplain = true;
        const rest = t.replace(/^(?:giải thích|lời giải|hướng dẫn)\s*[:\-]?\s*/i, '').trim();
        if (rest) explainLines.push(rest);
        continue;
      }
      if (inExplain) {
        explainLines.push(t);
        continue;
      }
      if (/^(?:đáp án|đa|key)\s*[:\-]\s*/i.test(t)) {
        ansLine = t.replace(/^(?:đáp án|đa|key)\s*[:\-]\s*/i, '').trim();
        continue;
      }

      // Đúng/Sai a) b) c) d)
      const tfMatch = t.match(/^([a-d])\)\s*(.+)$/i);
      if (tfMatch && mcqOpts.length === 0) {
        let optText = tfMatch[2].trim();
        let val = null;
        if (/(\[đúng\]|\(đúng\)|\(đ\))$/i.test(optText)) {
          val = true;
          optText = optText.replace(/(\[đúng\]|\(đúng\)|\(đ\))$/i, '').trim();
        } else if (/(\[sai\]|\(sai\)|\(s\))$/i.test(optText)) {
          val = false;
          optText = optText.replace(/(\[sai\]|\(sai\)|\(s\))$/i, '').trim();
        }
        tfOpts.push(optText);
        tfVals.push(val);
        continue;
      }

      // Trắc nghiệm *A. / A. / B. / C. / D. / E. / F.
      const mcqMatch = t.match(/^(\*?)\s*([A-F])[.)]\s*(.+)$/);
      if (mcqMatch) {
        if (mcqMatch[1] === '*') starredIdx = mcqOpts.length;
        mcqOpts.push(mcqMatch[3].trim());
        continue;
      }

      stemLines.push(t);
    }

    const rawStem = stemLines.join('\n').replace(/^(?:câu|bài)\s*\d+\s*[:.)\-]?\s*/i, '').trim();
    const contentDoc = markdownToDoc(rawStem || block);
    const explainDoc = explainLines.length ? markdownToDoc(explainLines.join('\n')) : null;

    if (tfOpts.length === 4) {
      let vals = tfVals;
      if (ansLine && vals.every((v) => v === null)) {
        const tokens = ansLine.toUpperCase().match(/\b(ĐÚNG|SAI|Đ|S|TRUE|FALSE|T|F)\b/g) || [];
        vals = [0, 1, 2, 3].map((i) => {
          const tok = tokens[i];
          if (!tok) return null;
          if (tok === 'Đ' || tok === 'ĐÚNG' || tok === 'T' || tok === 'TRUE') return true;
          return false;
        });
      }
      out.push(
        normalizeIncomingQuestion(
          {
            qtype: 'tf',
            content: contentDoc,
            options: tfOpts,
            answer: { values: vals },
            explain: explainDoc,
          },
          out.length
        )
      );
      continue;
    }

    if (mcqOpts.length >= 2) {
      let ansIdx = starredIdx;
      if (ansIdx == null && ansLine) {
        const letter = ansLine.trim().charAt(0).toUpperCase();
        const pos = ['A', 'B', 'C', 'D', 'E', 'F'].indexOf(letter);
        if (pos >= 0 && pos < mcqOpts.length) ansIdx = pos;
      }
      out.push(
        normalizeIncomingQuestion(
          {
            qtype: 'mcq',
            content: contentDoc,
            options: mcqOpts.slice(0, 6),
            answer: { index: ansIdx },
            explain: explainDoc,
          },
          out.length
        )
      );
      continue;
    }

    // Trả lời ngắn nếu có dòng Đáp án: hoặc văn bản tự do
    const accepted = ansLine
      ? ansLine.split('|').map((s) => s.trim()).filter(Boolean)
      : [];
    out.push(
      normalizeIncomingQuestion(
        {
          qtype: 'short',
          content: contentDoc,
          options: null,
          answer: { accepted },
          explain: explainDoc,
        },
        out.length
      )
    );
  }
  return out;
}

function insertAtCursor(textarea, beforeText, afterText = '', fallbackSample = '') {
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

function buildSegmentedControl({
  items = [],
  value = '',
  threeWay = false,
  fullWidth = false,
  ariaLabel = '',
  onChange = null,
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
            if (!curIt || curIt.disabled || curValue === curIt.value) return;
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

export function openCreateContributionModal(ctx = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb || !me) {
    showToast('Bạn cần đăng nhập để đăng bài.');
    return;
  }

  const lockedFromContext = Boolean(
    ctx.lockSubject && ctx.lockKind && ctx.subjectId
  );

  const headerPillHost = h('div', { className: 'kv-pill-row' });

  openOverlay({
    id: 'kvCreateContribOverlay',
    title: lockedFromContext ? `Đăng bài · ${ctx.subjectName || 'Môn học'}` : 'Tạo bài mới',
    subtitle: lockedFromContext
      ? [
          ctx.lessonTitle || '',
          ctx.defaultKind === 'quiz'
            ? 'Tự luyện & Bộ đề'
            : ctx.defaultKind === 'summary' || ctx.defaultKind === 'artifact'
              ? 'Tóm tắt & Tài liệu'
              : 'Lý thuyết',
        ]
          .filter(Boolean)
          .join(' · ')
      : 'Chọn môn học, khối và mục đăng bài',
    size: 'detail',
    headerExtra: headerPillHost,
    renderBody(body, modal) {
      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      let lenisCtrl = null;
      let cleanups = [];
      let abortCtrl = null;
      const runCleanups = () => cleanups.splice(0).forEach((fn) => fn());

      modal.onCleanup(() => {
        abortCtrl?.abort();
        runCleanups();
        lenisCtrl?.destroy?.();
      });

      host.appendChild(renderStateBox('loading', 'Đang chuẩn bị trình đăng bài...'));

      (async () => {
        try {
        const [has05b, choicesRes, quotaRes] = await Promise.all([
          probeSchema05b(sb),
          fetchLessonChoices(sb, ctx.subjectId, ctx.gradeId),
          Promise.resolve(sb.rpc('my_quota')).catch(() => ({ data: null })),
        ]);

        const { subjects, lessonsBySubject, defaultSub } = choicesRes;
        let quotaData = quotaRes?.data || null;

        const renderHeaderLimit = () => {
          clearEl(headerPillHost);
          headerPillHost.appendChild(
            h('span', { className: 'kv-up-limit-pill', title: 'Hạn mức bài đăng của bạn' }, buildLimitPillText(quotaData))
          );
        };
        renderHeaderLimit();

        if (!subjects.length) {
          await swapLoadingToContent(host, () => {
            host.appendChild(renderStateBox('empty', 'Chưa có môn học nào trên hệ thống.'));
          });
          return;
        }

        let selectedSubject = defaultSub || subjects[0];
        let selectedLessonId =
          ctx.lessonId !== undefined
            ? ctx.lessonId || ''
            : lessonsBySubject.get(selectedSubject.id)?.[0]?.id || '';

        let baseKind = ['knowledge', 'quiz', 'summary', 'artifact'].includes(ctx.defaultKind)
          ? ctx.defaultKind
          : 'knowledge';
        let selectedKind = ctx.teacherResourceMode && baseKind === 'knowledge' ? 'summary' : baseKind;

        const curScope = getScope();
        let selectedScope = ['public', 'school', 'class'].includes(ctx.defaultScope)
          ? ctx.defaultScope
          : curScope?.type || 'public';
        let selectedClassId = ctx.defaultClassId || (curScope?.type === 'class' ? curScope.id : null);
        let selectedVisibility = ['scope', 'unlisted', 'private'].includes(ctx.defaultVisibility)
          ? ctx.defaultVisibility
          : 'scope';

        let currentTitle = String(ctx.initialTitle || '');
        let rawText = '';
        let summaryRawCache = '';
        let artifactRawCache = ctx.initialBody?.html ? String(ctx.initialBody.html) : '';
        let aiEnabled = false;
        let aiRanForCurrentText = false;
        let uploadedFileName = '';
        let currentDoc = ctx.initialBody && ctx.initialBody.type === 'doc' ? sanitizeDoc(ctx.initialBody) : null;
        let currentHtml = ctx.initialBody?.html ? String(ctx.initialBody.html) : '';
        let currentQuestions = Array.isArray(ctx.initialQuestions) ? [...ctx.initialQuestions] : [];
        let currentTimeLimitSec = Number(ctx.initialBody?.time_limit_sec) > 0 ? Number(ctx.initialBody.time_limit_sec) : 0;

        let createdContributionId = null;
        let createdRevisionId = null;
        let createdAccessCode = null;
        let createdMetaKey = '';
        let dirty = true;
        let saving = false;

        function resetDraftIdentityIfMetaChanged() {
          if (!createdContributionId) return;
          const nextKey = buildDraftMetaKey({
            subjectId: selectedSubject?.id,
            lessonId: selectedLessonId,
            kind: selectedKind,
            scope: selectedScope,
            classId: selectedClassId,
            visibility: selectedVisibility,
          });
          if (nextKey !== createdMetaKey) {
            createdContributionId = null;
            createdRevisionId = null;
            createdAccessCode = null;
            createdMetaKey = '';
            dirty = true;
          }
        }

        // ---------- BƯỚC 1: CHỌN MÔN + KHỐI + BÀI HỌC + MỤC (chỉ hiện khi mở ngoài môn) ----------
        function renderStep1Picker() {
          runCleanups();
          clearEl(host);
          modal.setTitle('Tạo bài mới', 'Chọn môn học, khối và mục đăng bài');

          const sgp = createSubjectGradePicker({
            subjects,
            value: selectedSubject.id,
            resolveSwatch: resolveSubjectSwatch,
            ariaLabelSubject: 'Chọn môn học',
            ariaLabelGrade: 'Chọn khối lớp',
            onChange: (nextSubId) => {
              selectedSubject = subjects.find((s) => s.id === nextSubId) || selectedSubject;
              syncStep1Lessons();
            },
          });
          cleanups.push(() => sgp.destroy());

          const lesSel = createCustomSelect({
            options: [],
            value: selectedLessonId,
            searchPlaceholder: 'Tìm bài học...',
            ariaLabel: 'Chọn bài học',
          });
          cleanups.push(() => lesSel.destroy());

          function syncStep1Lessons() {
            const list = lessonsBySubject.get(selectedSubject.id) || [];
            lesSel.setDisabled(false);
            if (selectedLessonId && !list.some((l) => l.id === selectedLessonId)) {
              selectedLessonId = '';
            }
            lesSel.setOptions(buildLessonSelectOptions(list), selectedLessonId);
          }
          syncStep1Lessons();

          const sectionTabValue = selectedKind === 'artifact' ? 'summary' : selectedKind;
          let artifactSubChoice = selectedKind === 'artifact';
          const artifactRow = h('div', { className: 'kv-app-field', hidden: sectionTabValue !== 'summary' });
          const formatSeg = buildSegmentedControl({
            items: [
              { value: 'summary', label: 'Tóm tắt & Công thức' },
              { value: 'artifact', label: 'File HTML tương tác' },
            ],
            value: artifactSubChoice ? 'artifact' : 'summary',
            ariaLabel: 'Định dạng mục Tóm tắt',
            onChange: (val) => {
              artifactSubChoice = val === 'artifact';
              selectedKind = val;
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
                selectedKind = artifactSubChoice ? 'artifact' : 'summary';
              } else {
                artifactRow.hidden = true;
                selectedKind = key;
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
                selectedLessonId = lesSel.value || '';
                resetDraftIdentityIfMetaChanged();
                renderStep2Composer(1);
              },
            },
            'Tiếp tục →'
          );

          host.append(
            h(
              'div',
              { className: 'kv-app-card kv-app-stack' },
              h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Chọn môn học & khối'), sgp.element),
              h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Chọn bài học'), lesSel.element),
              h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Đăng vào mục nào'), kindTabs.element),
              artifactRow
            ),
            h(
              'div',
              { className: 'kv-app-actions-end' },
              h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() }, 'Hủy'),
              nextBtn
            )
          );

          lenisCtrl?.destroy?.();
          lenisCtrl = attachScopedLenis(scrollWrap, host);
          animateStepTransition(host, -1);
        }

        // ---------- BƯỚC 2: WIREFRAME GIAO DIỆN ĐĂNG BÀI MỚI ----------
        function renderStep2Composer(animDir = 0) {
          runCleanups();
          clearEl(host);

          function getKindViLabel(kind) {
            if (kind === 'quiz') return 'Tự luyện';
            if (kind === 'artifact') return 'HTML tương tác';
            if (kind === 'summary') return 'Tóm tắt';
            return 'Lý thuyết';
          }

          const lesList = lessonsBySubject.get(selectedSubject.id) || [];
          function getCurrentLessonObj() {
            return selectedLessonId ? lesList.find((l) => l.id === selectedLessonId) || null : null;
          }

          function syncModalHeaderTitle() {
            const curLes = getCurrentLessonObj();
            modal.setTitle(
              `Đăng bài · ${selectedSubject.name}`,
              [`Khối ${selectedSubject.grade_id}`, curLes?.title || 'Chung của môn', getKindViLabel(selectedKind)]
                .filter(Boolean)
                .join(' · ')
            );
          }
          syncModalHeaderTitle();

          // Thanh chọn Bài học (cho phép gắn bài học hoặc để trống "Không gắn bài học") + chuyển đổi Tóm tắt <-> HTML
          let inlineLesSel = null;
          let inlineKindToggle = null;
          const contextBar = h('div', { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } });
          const contextLeft = h('div', { className: 'kv-up-lesson-row' });

          if (!lockedFromContext) {
            contextLeft.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: () => renderStep1Picker(),
                },
                '← Đổi môn / mục'
              )
            );
          }

          if (ctx.lessonId && getCurrentLessonObj()) {
            contextLeft.appendChild(h('span', { className: 'kv-chip' }, `Bài học: ${getCurrentLessonObj().title}`));
          } else {
            if (selectedLessonId && !lesList.some((l) => l.id === selectedLessonId)) {
              selectedLessonId = '';
            }
            inlineLesSel = createCustomSelect({
              options: buildLessonSelectOptions(lesList),
              value: selectedLessonId,
              searchPlaceholder: 'Tìm bài học...',
              ariaLabel: 'Chọn bài học (tùy chọn)',
              style: { minWidth: '220px', maxWidth: '340px' },
              onChange: (val) => {
                selectedLessonId = val || '';
                resetDraftIdentityIfMetaChanged();
                syncModalHeaderTitle();
              },
            });
            cleanups.push(() => inlineLesSel.destroy());
            contextLeft.append(h('span', { className: 'kv-up-lesson-label' }, 'Bài học:'), inlineLesSel.element);
          }

          if (ctx.allowArtifactToggle || selectedKind === 'summary' || selectedKind === 'artifact') {
            inlineKindToggle = buildSegmentedControl({
              items: [
                { value: 'summary', label: 'Tóm tắt' },
                { value: 'artifact', label: 'HTML' },
              ],
              value: selectedKind === 'artifact' ? 'artifact' : 'summary',
              ariaLabel: 'Chọn Tóm tắt hoặc HTML',
              onChange: (val) => {
                if (val === selectedKind) return;
                if (selectedKind === 'artifact') {
                  artifactRawCache = rawTextarea.value;
                  currentHtml = artifactRawCache;
                  rawText = summaryRawCache;
                } else {
                  summaryRawCache = rawTextarea.value;
                  rawText = artifactRawCache;
                }
                selectedKind = val;
                rawTextarea.value = rawText;
                resetDraftIdentityIfMetaChanged();
                syncModalHeaderTitle();
                syncKindUI();
              },
            });
            contextBar.append(contextLeft, inlineKindToggle.element);
          } else {
            contextBar.append(contextLeft, h('span', { className: 'kv-chip' }, getKindViLabel(selectedKind)));
          }

          // 1. TIÊU ĐỀ LỚN
          const titleInput = h('input', {
            type: 'text',
            className: 'kv-up-title-input',
            maxLength: 200,
            placeholder: 'Tiêu đề bài...',
            value: currentTitle,
            onInput: (e) => {
              currentTitle = e.target.value;
              dirty = true;
              refreshValidationAndButtons();
            },
          });
          const topTitleRow = h('div', { className: 'kv-up-top-title-row' }, titleInput);

          // 2. KHUNG 2 CỘT: NHẬP NỘI DUNG VÀO (TRÁI) + CÁC TÙY CHỌN CHÈN THEO NGỮ CẢNH (PHẢI)
          const rawTextarea = h('textarea', {
            className: 'kv-up-raw-textarea',
            placeholder: 'Nhập nội dung vào...',
            value: rawText,
          });
          const rawCharMeta = h('span', { className: 'kv-app-meta', style: { margin: '6px 0 0', textAlign: 'right' } }, '0 ký tự');
          const leftBox = h('div', { className: 'kv-up-input-box' }, rawTextarea, rawCharMeta);
          const toolsBox = h('div', { className: 'kv-up-tools-box' });
          const gridRow = h('div', { className: 'kv-up-grid' }, leftBox, toolsBox);

          // 3. NÚT / VÙNG TẢI FILE LÊN FULL WIDTH
          const fileInput = h('input', {
            type: 'file',
            accept: '.md,.txt,.html,.htm,.docx,.json',
            hidden: true,
          });
          const imgInput = h('input', {
            type: 'file',
            accept: 'image/png,image/jpeg,image/webp',
            hidden: true,
          });
          const uploadBar = h(
            'button',
            {
              type: 'button',
              className: 'kv-up-upload-bar',
              onClick: () => fileInput.click(),
            },
            'Tải file lên (.md, .txt, .docx, .html, .json)'
          );

          // 4. 3 HÀNG CÀI ĐẶT: AI FORMAT | PHẠM VI HIỂN THỊ | CHẾ ĐỘ HIỂN THỊ
          const aiLabelSpan = h('span', null, '');
          const aiSeg = buildSegmentedControl({
            items: [
              { value: 'on', label: 'ON' },
              { value: 'off', label: 'OFF' },
            ],
            value: aiEnabled ? 'on' : 'off',
            ariaLabel: 'Bật tắt AI định dạng',
            onChange: (val) => {
              aiEnabled = val === 'on';
              syncAiRowState();
            },
          });
          const runAiBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              hidden: true,
              onClick: () => runAiConvertNow(),
            },
            'Định dạng bằng AI ngay'
          );

          const scopeSeg = buildSegmentedControl({
            items: [
              { value: 'public', label: 'Chung' },
              { value: 'school', label: 'Trường' },
              { value: 'class', label: 'Lớp' },
            ],
            value: selectedScope,
            threeWay: true,
            ariaLabel: 'Phạm vi hiển thị',
            onChange: (val) => {
              selectedScope = val;
              resetDraftIdentityIfMetaChanged();
              syncScopeRow();
            },
          });
          const classPickRow = h('div', { className: 'kv-inline-form', hidden: true, style: { marginTop: '6px' } });
          let clsSel = null;
          cleanups.push(() => clsSel?.destroy?.());

          const visSelect = createCustomSelect({
            options: VISIBILITY_DROPDOWN_OPTS,
            value: selectedVisibility,
            searchable: false,
            ariaLabel: 'Chế độ hiển thị',
            style: { minWidth: '210px' },
            onChange: (val) => {
              selectedVisibility = val;
              resetDraftIdentityIfMetaChanged();
              syncVisButtons();
            },
          });
          cleanups.push(() => visSelect.destroy());

          function refreshAiLabel() {
            const limit = Number(quotaData?.ai_limit ?? (me.isTeacher || me.isAdmin ? 100 : 20));
            const used = Number(quotaData?.ai_used ?? 0);
            const left = Math.max(0, limit - used);
            aiLabelSpan.textContent = quotaData?.is_admin
              ? 'AI format (Không giới hạn)'
              : `AI format ${left}/${limit}`;
          }
          refreshAiLabel();

          const aiProgressWrap = h('div', { className: 'kv-app-stack', hidden: true, style: { marginTop: '6px' } });
          const aiProgressLbl = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, '');
          const aiProgressFill = h('div', { className: 'kv-progress-fill', style: { width: '0%' } });
          aiProgressWrap.append(aiProgressLbl, h('div', { className: 'kv-progress-track' }, aiProgressFill));

          const settingsBox = h(
            'div',
            { className: 'kv-up-settings' },
            h(
              'div',
              { className: 'kv-app-stack', style: { gap: '4px' } },
              h(
                'div',
                { className: 'kv-up-setting-row' },
                h('span', { className: 'kv-up-setting-label' }, aiLabelSpan),
                h('div', { className: 'kv-up-setting-ctrl' }, runAiBtn, aiSeg.element)
              ),
              aiProgressWrap
            ),
            h(
              'div',
              { className: 'kv-app-stack', style: { gap: '4px' } },
              h(
                'div',
                { className: 'kv-up-setting-row' },
                h('span', { className: 'kv-up-setting-label' }, 'Phạm vi hiển thị'),
                h('div', { className: 'kv-up-setting-ctrl', style: { minWidth: '240px', flex: '0 1 280px' } }, scopeSeg.element)
              ),
              classPickRow
            ),
            h(
              'div',
              { className: 'kv-up-setting-row' },
              h('span', { className: 'kv-up-setting-label' }, 'Chế độ hiển thị'),
              h('div', { className: 'kv-up-setting-ctrl' }, visSelect.element)
            )
          );

          // 5. KHUNG XEM TRƯỚC + SAO CHÉP LIÊN KẾT + LƯU/GỬI DUYỆT BÊN DƯỚI
          const valBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
          const previewHost = h('div', { className: 'kv-app-stack' });
          let quizPreviewCtrl = null;
          let timeLimitSel = null;
          let artifactPreviewCleanup = null;
          const timeSelectSlot = h('div', { className: 'kv-pill-row', hidden: true });
          cleanups.push(() => {
            artifactPreviewCleanup?.();
            artifactPreviewCleanup = null;
            quizPreviewCtrl?.destroy?.();
            timeLimitSel?.destroy?.();
          });

          const previewStatusBadge = h('span', { className: 'kv-chip' }, 'Xem trước trực tiếp');
          const openAdvancedBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              hidden: selectedKind === 'quiz' || selectedKind === 'artifact',
              onClick: () => {
                const payloadDoc = currentDoc || (rawText.trim() ? markdownToDoc(rawText) : sanitizeDoc(null));
                modal.close(true);
                openRevisionEditor({
                  contributionId: createdContributionId,
                  revisionId: createdRevisionId,
                  kind: selectedKind,
                  title: currentTitle.trim(),
                  subjectId: selectedSubject.id,
                  lessonId: selectedLessonId || null,
                  lessonTitle: getCurrentLessonObj()?.title || 'Chung của môn',
                  subjectName: selectedSubject.name,
                  scope: selectedScope,
                  classId: selectedScope === 'class' ? selectedClassId : null,
                  visibility: selectedVisibility,
                  accessCode: createdAccessCode,
                  initialBody: payloadDoc,
                  initialQuestions: currentQuestions,
                  onSubmitted: ctx.onSubmitted,
                });
              },
            },
            'Mở soạn nâng cao'
          );

          const shareInfoChip = h('span', { className: 'kv-chip', hidden: true, style: { letterSpacing: '0.06em' } }, '');
          const copyLinkBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost is-sm',
              onClick: () => handleCopyShareLink(),
            },
            'Sao chép liên kết bài'
          );
          const saveDraftBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-ghost',
              onClick: () => saveDraftToServer({ silent: false }),
            },
            'Lưu nháp'
          );
          const submitBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary',
              onClick: () => handleSubmitContribution(),
            },
            selectedVisibility === 'private' ? 'Lưu riêng tư' : 'Gửi duyệt'
          );

          const previewCard = h(
            'div',
            { className: 'kv-up-preview-card' },
            h(
              'div',
              { className: 'kv-q-head' },
              h('div', { className: 'kv-pill-row' }, h('strong', { style: { fontSize: '14.5px' } }, 'Xem trước nội dung'), previewStatusBadge),
              h('div', { className: 'kv-pill-row' }, timeSelectSlot, openAdvancedBtn)
            ),
            valBannerHost,
            previewHost,
            h(
              'div',
              { className: 'kv-q-head', style: { paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.08)' } },
              h('div', { className: 'kv-pill-row' }, copyLinkBtn, shareInfoChip),
              h('div', { className: 'kv-pill-row' }, saveDraftBtn, submitBtn)
            )
          );

          function syncScopeRow() {
            const isSchoolSub = Boolean(selectedSubject?.school_id);
            const { hasSchool, schoolLabel } = resolveSchoolPostingAccess(me, selectedSubject, curScope);
            const participatingRoles = new Set(['student', 'homeroom', 'subject_teacher']);
            const matchClasses = (me.classes || []).filter(
              (c) =>
                c &&
                !c.is_archived &&
                participatingRoles.has(c.my_role) &&
                Number(c.grade_id) === Number(selectedSubject?.grade_id) &&
                (!selectedSubject?.school_id || c.school_id === selectedSubject.school_id)
            );
            const uniqCls = [];
            const seenC = new Set();
            for (const c of matchClasses) {
              if (!seenC.has(c.class_id)) {
                seenC.add(c.class_id);
                uniqCls.push(c);
              }
            }
            const hasClass = uniqCls.length > 0;

            const scopeItems = [];
            if (!isSchoolSub) {
              scopeItems.push({
                value: 'public',
                label: 'Chung',
                title: 'Cộng đồng chung',
              });
            }
            if (has05b && hasSchool) {
              scopeItems.push({
                value: 'school',
                label: 'Trường',
                title: me.schoolName || 'Trường đang tham gia',
              });
            }
            if (has05b && hasClass) {
              scopeItems.push({
                value: 'class',
                label: 'Lớp',
                title: uniqCls.length === 1 ? `Lớp ${uniqCls[0].name}` : 'Lớp đang tham gia',
              });
            }
            if (scopeItems.length === 0) {
              scopeItems.push({ value: 'public', label: 'Chung', title: 'Cộng đồng chung' });
            }

            if (!has05b) {
              selectedScope = 'public';
            } else if (!scopeItems.some((it) => it.value === selectedScope)) {
              if (selectedScope === 'class' && scopeItems.some((it) => it.value === 'school')) {
                selectedScope = 'school';
              } else {
                selectedScope = scopeItems[0].value;
              }
            }

            scopeSeg.updateItems(scopeItems, selectedScope);

            clsSel?.destroy?.();
            clsSel = null;
            clearEl(classPickRow);
            if (selectedScope === 'class' && uniqCls.length > 0) {
              const preferredClassId =
                ctx.defaultClassId || (curScope?.type === 'class' ? curScope.id : null);
              const lockedClass =
                (preferredClassId && uniqCls.find((c) => c.class_id === preferredClassId)) ||
                (uniqCls.length === 1 ? uniqCls[0] : null);

              if (lockedClass) {
                selectedClassId = lockedClass.class_id;
                classPickRow.hidden = false;
                classPickRow.append(
                  h('span', { className: 'kv-app-label' }, 'Lớp nhận bài:'),
                  h('span', { className: 'kv-chip' }, `Lớp ${lockedClass.name} (Khối ${lockedClass.grade_id})`)
                );
              } else {
                if (!uniqCls.some((c) => c.class_id === selectedClassId)) selectedClassId = uniqCls[0].class_id;
                clsSel = createCustomSelect({
                  options: uniqCls.map((c) => ({ value: c.class_id, label: `Lớp ${c.name} (Khối ${c.grade_id})` })),
                  value: selectedClassId,
                  searchPlaceholder: 'Tìm lớp...',
                  ariaLabel: 'Chọn lớp nhận bài',
                  style: { minWidth: '210px', maxWidth: '280px' },
                  onChange: (val) => {
                    selectedClassId = val;
                    resetDraftIdentityIfMetaChanged();
                  },
                });
                classPickRow.hidden = false;
                classPickRow.append(h('span', { className: 'kv-app-label' }, 'Chọn lớp của bạn:'), clsSel.element);
              }
            } else if (selectedScope === 'school' && hasSchool) {
              classPickRow.hidden = false;
              classPickRow.append(
                h('span', { className: 'kv-app-label' }, 'Trường nhận bài:'),
                h('span', { className: 'kv-chip' }, schoolLabel)
              );
            } else {
              classPickRow.hidden = true;
            }
          }

          function syncVisButtons() {
            submitBtn.textContent = selectedVisibility === 'private' ? 'Lưu riêng tư' : 'Gửi duyệt';
          }

          function syncAiRowState() {
            const canUseAi = selectedKind !== 'artifact';
            aiSeg.updateItems(
              [
                { value: 'on', label: 'ON', disabled: !canUseAi },
                { value: 'off', label: 'OFF', disabled: false },
              ],
              canUseAi && aiEnabled ? 'on' : 'off'
            );
            runAiBtn.hidden = !(canUseAi && aiEnabled && rawText.trim().length > 0);
          }

          function renderRightTools() {
            clearEl(toolsBox);
            if (selectedKind === 'artifact') {
              toolsBox.append(
                h('p', { className: 'kv-up-tools-title' }, 'Công cụ HTML'),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-up-tool-btn',
                    onClick: () =>
                      insertAtCursor(
                        rawTextarea,
                        `<div style="padding:16px;font-family:sans-serif">\n  <h2>${currentTitle || 'Mô phỏng tương tác'}</h2>\n  <p>Nhập nội dung HTML của bạn tại đây...</p>\n</div>`
                      ),
                  },
                  '+ Chèn khung mẫu HTML'
                )
              );
              return;
            }

            if (selectedKind === 'quiz') {
              const appendQuestionToBoth = (qtype) => {
                const nextNum = (currentQuestions.length || 0) + 1;
                const template =
                  qtype === 'tf'
                    ? `\n\nCâu ${nextNum} (Đúng/Sai): Nội dung dẫn\na) Ý 1 [Đúng]\nb) Ý 2 [Sai]\nc) Ý 3 [Đúng]\nd) Ý 4 [Sai]\nGiải thích: `
                    : qtype === 'short'
                      ? `\n\nCâu ${nextNum} (Trả lời ngắn): Nội dung câu hỏi?\nĐáp án: \nGiải thích: `
                      : `\n\nCâu ${nextNum}: Nội dung câu hỏi?\nA. Phương án A\nB. Phương án B\nC. Phương án C\nD. Phương án D\nĐáp án: A\nGiải thích: `;

                if (!rawText.trim() && currentQuestions.length > 0) {
                  currentQuestions.push(createEmptyQuestion(qtype));
                  dirty = true;
                  rebuildPreviewContent(true);
                } else {
                  insertAtCursor(rawTextarea, template.trimStart());
                }
              };

              toolsBox.append(
                h('p', { className: 'kv-up-tools-title' }, 'Công cụ Tự luyện'),
                h(
                  'button',
                  { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestionToBoth('mcq') },
                  '+ Thêm câu trắc nghiệm'
                ),
                h(
                  'button',
                  { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestionToBoth('tf') },
                  '+ Thêm câu Đúng / Sai'
                ),
                h(
                  'button',
                  { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestionToBoth('short') },
                  '+ Thêm câu trả lời ngắn'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-up-tool-btn',
                    onClick: () => insertAtCursor(rawTextarea, '\n\n## Phần mới: '),
                  },
                  '+ Thêm phần'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-up-tool-btn',
                    onClick: () => insertAtCursor(rawTextarea, '\nE. Phương án thêm\nĐáp án: '),
                  },
                  '+ Thêm đáp án'
                ),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-up-tool-btn',
                    onClick: () => insertAtCursor(rawTextarea, '\nGiải thích: '),
                  },
                  '+ Thêm giải thích'
                )
              );
              return;
            }

            // knowledge / summary
            toolsBox.append(
              h('p', { className: 'kv-up-tools-title' }, selectedKind === 'summary' ? 'Công cụ Tóm tắt' : 'Công cụ Lý thuyết'),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => insertAtCursor(rawTextarea, '\n## ', '\n', 'Đề mục lớn'),
                },
                '+ Đề mục lớn'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => insertAtCursor(rawTextarea, '\n### ', '\n', 'Ý nhỏ'),
                },
                '+ Ý nhỏ'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => insertAtCursor(rawTextarea, '\n- ', '\n', 'Nội dung ý chính'),
                },
                '+ Gạch đầu dòng'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => insertAtCursor(rawTextarea, '**', '**', 'chữ nhấn mạnh'),
                },
                '+ In đậm'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => insertAtCursor(rawTextarea, '$', '$', '\\frac{a}{b}'),
                },
                '+ Công thức $...$'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => insertAtCursor(rawTextarea, '\n$$\n', '\n$$\n', 'E = mc^2'),
                },
                '+ Khối công thức $$'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => insertAtCursor(rawTextarea, '\n> ', '\n', 'Ghi chú cần nhớ'),
                },
                '+ Khung ghi nhớ'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-up-tool-btn',
                  onClick: () => imgInput.click(),
                },
                '+ Chèn ảnh minh họa'
              )
            );
          }

          function updateRawCharInfo() {
            const len = rawTextarea.value.length;
            if (selectedKind === 'artifact') {
              rawCharMeta.textContent = `${len.toLocaleString('vi-VN')} / 200.000 ký tự`;
            } else {
              const trimLen = rawTextarea.value.trim().length;
              const parts = trimLen > 0 ? chunkText(rawTextarea.value.trim().slice(0, MAX_TOTAL_CHARS)).length : 0;
              rawCharMeta.textContent =
                aiEnabled && parts > 0
                  ? `${len.toLocaleString('vi-VN')} / 60.000 ký tự · ${parts} lượt AI`
                  : `${len.toLocaleString('vi-VN')} / 60.000 ký tự`;
            }
            syncAiRowState();
          }

          function computeEffectiveDraft() {
            const body =
              selectedKind === 'quiz'
                ? {
                    type: 'doc',
                    content: [{ type: 'paragraph', content: [{ type: 'text', text: currentTitle.trim() || 'Bộ đề' }] }],
                    ...(currentTimeLimitSec > 0 ? { time_limit_sec: currentTimeLimitSec } : {}),
                  }
                : selectedKind === 'artifact'
                  ? { html: currentHtml || rawText }
                  : currentDoc || (rawText.trim() ? markdownToDoc(rawText) : sanitizeDoc(null));

            return {
              kind: selectedKind,
              title: currentTitle,
              body,
              questions: selectedKind === 'quiz' ? currentQuestions : [],
            };
          }

          function refreshValidationAndButtons() {
            const draft = computeEffectiveDraft();
            const res = validateContributionDraft(draft);
            quizPreviewCtrl?.setInvalidKeys?.(res.invalidQuestionKeys);
            clearEl(valBannerHost);

            const errs = res.items.filter((i) => i.severity === 'error');
            const warns = res.items.filter((i) => i.severity === 'warning');

            if (errs.length > 0) {
              previewStatusBadge.className = 'kv-review-pill is-bad';
              previewStatusBadge.textContent = `${errs.length} mục cần bổ sung`;
              valBannerHost.hidden = false;
              const box = h('div', { className: 'kv-banner-err kv-app-stack' });
              errs.slice(0, 5).forEach((e) => {
                box.appendChild(h('span', null, `• ${e.message}`));
              });
              valBannerHost.appendChild(box);
            } else if (warns.length > 0) {
              previewStatusBadge.className = 'kv-review-pill is-warn';
              previewStatusBadge.textContent = warns[0].message;
            } else {
              previewStatusBadge.className = 'kv-review-pill is-ok';
              previewStatusBadge.textContent = 'Sẵn sàng gửi';
            }

            if (errs.length > 0 && !(aiEnabled && rawText.trim().length > 0 && selectedKind !== 'artifact')) {
              // Cho phép nút Gửi duyệt kích hoạt nếu bật AI và còn rawText chờ AI chuyển đổi
            }
            submitBtn.disabled = false;
            return res;
          }

          function rebuildPreviewContent(forceMountQuiz = false) {
            artifactPreviewCleanup?.();
            artifactPreviewCleanup = null;
            quizPreviewCtrl?.destroy?.();
            quizPreviewCtrl = null;
            timeLimitSel?.destroy?.();
            timeLimitSel = null;
            clearEl(timeSelectSlot);
            clearEl(previewHost);

            if (selectedKind === 'artifact') {
              timeSelectSlot.hidden = true;
              const htmlStr = (currentHtml || rawText || '').trim();
              if (!htmlStr) {
                previewHost.appendChild(
                  h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Nội dung xem trước HTML sẽ hiện ở đây khi bạn nhập mã hoặc tải tệp .html.')
                );
              } else {
                artifactPreviewCleanup = renderArtifact({ html: htmlStr }, previewHost);
              }
              refreshValidationAndButtons();
              return;
            }

            if (selectedKind === 'quiz') {
              timeLimitSel = createCustomSelect({
                options: [
                  { value: '0', label: 'Tự do' },
                  { value: '600', label: '10 phút' },
                  { value: '900', label: '15 phút' },
                  { value: '1800', label: '30 phút' },
                  { value: '2700', label: '45 phút' },
                ],
                value: String(currentTimeLimitSec || 0),
                searchable: false,
                ariaLabel: 'Thời gian quy định',
                style: { minWidth: '126px' },
                onChange: (val) => {
                  currentTimeLimitSec = Number(val) || 0;
                  dirty = true;
                },
              });
              timeSelectSlot.hidden = false;
              timeSelectSlot.append(h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Thời gian:'), timeLimitSel.element);

              if (!currentQuestions.length && !forceMountQuiz) {
                previewHost.appendChild(
                  h(
                    'p',
                    { className: 'kv-app-meta', style: { margin: 0 } },
                    'Nhập câu hỏi ở khung trên (hỗ trợ Câu 1: ... A. ... B. ... Đáp án: A) hoặc bấm "+ Thêm câu" bên phải để xem thử và chọn đáp án.'
                  )
                );
              } else {
                const quizBox = h('div', { className: 'kv-app-stack' });
                previewHost.appendChild(quizBox);
                quizPreviewCtrl = mountQuizBuilder(quizBox, {
                  initialQuestions: currentQuestions,
                  onChange: (qs) => {
                    currentQuestions = qs;
                    dirty = true;
                    refreshValidationAndButtons();
                  },
                });
              }
              refreshValidationAndButtons();
              return;
            }

            // knowledge / summary
            timeSelectSlot.hidden = true;
            const docToRender = currentDoc || (rawText.trim() ? markdownToDoc(rawText) : null);
            if (!docToRender) {
              previewHost.appendChild(
                h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Nội dung định dạng xem trước (tiêu đề, gạch đầu dòng, công thức toán $...$, ảnh) sẽ hiện tại đây.')
              );
            } else {
              const art = h('div', { className: 'kv-reader-article' });
              renderDoc(docToRender, art, { sb });
              previewHost.appendChild(art);
            }
            refreshValidationAndButtons();
          }

          function syncKindUI() {
            rawTextarea.placeholder =
              selectedKind === 'quiz'
                ? 'Nhập nội dung vào (dán bộ đề trắc nghiệm / đúng-sai / trả lời ngắn, hoặc dùng nút + bên phải)...'
                : selectedKind === 'artifact'
                  ? 'Dán mã HTML tương tác hoặc bấm Tải file lên bên dưới...'
                  : 'Nhập nội dung vào...';
            fileInput.accept = selectedKind === 'artifact' ? '.html,.htm,text/html' : '.md,.txt,.html,.htm,.docx,.json';
            openAdvancedBtn.hidden = selectedKind === 'quiz' || selectedKind === 'artifact';
            syncAiRowState();
            renderRightTools();
            updateRawCharInfo();
            rebuildPreviewContent(false);
          }

          // Typing handler
          let inputDebounce = 0;
          rawTextarea.addEventListener('input', () => {
            rawText = rawTextarea.value;
            if (selectedKind === 'artifact') artifactRawCache = rawText;
            else if (selectedKind === 'summary') summaryRawCache = rawText;
            aiRanForCurrentText = false;
            dirty = true;
            updateRawCharInfo();

            clearTimeout(inputDebounce);
            inputDebounce = window.setTimeout(() => {
              if (selectedKind === 'artifact') {
                currentHtml = rawText;
                rebuildPreviewContent(false);
              } else if (selectedKind === 'quiz') {
                if (!aiEnabled) {
                  currentQuestions = rawText.trim() ? parseRawQuizLocally(rawText) : [];
                  rebuildPreviewContent(false);
                } else {
                  refreshValidationAndButtons();
                }
              } else {
                currentDoc = rawText.trim() ? markdownToDoc(rawText) : null;
                rebuildPreviewContent(false);
              }
            }, selectedKind === 'artifact' ? 360 : 180);
          });

          // Image upload inside text tool
          imgInput.addEventListener('change', async () => {
            const f = imgInput.files?.[0];
            imgInput.value = '';
            if (!f) return;
            try {
              showToast('Đang tải ảnh lên...');
              const safePath = await uploadContentImage(f);
              insertAtCursor(rawTextarea, `\n![${f.name.replace(/\.[^.]+$/, '')}](kv-img:${safePath})\n`);
              showToast('Đã chèn ảnh vào bài.');
            } catch (err) {
              showToast(translateError(err));
            }
          });

          // Upload file bar (click & drop)
          async function handleImportedFile(file) {
            if (!file) return;
            try {
              const out = await extractFromFile(file, selectedKind);
              uploadedFileName = file.name;
              uploadBar.textContent = `Đã chọn: ${file.name} (Bấm để đổi tệp khác)`;
              if (!currentTitle.trim() && out.title) {
                currentTitle = out.title;
                titleInput.value = currentTitle;
              }

              if (out.mode === 'artifact') {
                if (selectedKind !== 'artifact') summaryRawCache = rawTextarea.value;
                selectedKind = 'artifact';
                inlineKindToggle?.setValue?.('artifact');
                rawText = out.html;
                artifactRawCache = out.html;
                rawTextarea.value = out.html;
                currentHtml = out.html;
                aiRanForCurrentText = true;
                dirty = true;
                resetDraftIdentityIfMetaChanged();
                syncModalHeaderTitle();
                syncKindUI();
                showToast('Đã nạp tệp HTML tương tác vào khung xem trước.');
                return;
              }

              if (out.mode === 'direct_doc') {
                currentDoc = out.doc;
                aiRanForCurrentText = true;
                rebuildPreviewContent(false);
                showToast('Đã nạp nội dung KnowVerse JSON vào khung xem trước.');
                return;
              }

              if (out.mode === 'direct_quiz') {
                if (ctx.teacherResourceMode || (lockedFromContext && selectedKind !== 'quiz')) {
                  showToast('Tệp JSON này chứa câu hỏi Tự luyện, hãy mở ở mục Tự luyện để nạp.');
                  return;
                }
                selectedKind = 'quiz';
                currentQuestions = out.questions || [];
                aiRanForCurrentText = true;
                syncKindUI();
                showToast(`Đã nạp thẳng ${currentQuestions.length} câu hỏi từ JSON.`);
                return;
              }

              // Text (.md, .txt, .docx, .html)
              rawText = out.text || '';
              if (selectedKind === 'summary') summaryRawCache = rawText;
              rawTextarea.value = rawText;
              aiRanForCurrentText = false;
              dirty = true;
              updateRawCharInfo();
              if (selectedKind === 'quiz') {
                currentQuestions = parseRawQuizLocally(rawText);
              } else {
                currentDoc = markdownToDoc(rawText);
              }
              rebuildPreviewContent(false);
              if (out.hasInteractiveTags && !rawText.trim()) {
                showToast(
                  'Tệp .html này là trang tương tác (chứa script/đồ họa). Hãy mở mục "Tóm tắt & Tài liệu" (chế độ HTML) để đăng giữ nguyên giao diện.',
                  5000
                );
              } else {
                showToast(
                  out.hasInteractiveTags
                    ? `Đã trích phần chữ từ "${file.name}". Muốn giữ nguyên giao diện HTML tương tác, hãy đăng ở mục "Tóm tắt & Tài liệu" (HTML).`
                    : aiEnabled
                      ? `Đã trích chữ từ "${file.name}". Bấm "Định dạng bằng AI ngay" hoặc Gửi duyệt để AI tự định dạng.`
                      : `Đã trích chữ từ "${file.name}" và dựng xem trước.`,
                  out.hasInteractiveTags ? 4800 : 3200
                );
              }
            } catch (err) {
              showToast(err?.message || 'Không đọc được tệp.');
            }
          }

          fileInput.addEventListener('change', () => {
            const f = fileInput.files?.[0];
            fileInput.value = '';
            handleImportedFile(f);
          });
          uploadBar.addEventListener('dragover', (e) => {
            e.preventDefault();
            uploadBar.style.borderColor = 'rgba(255,255,255,0.6)';
          });
          uploadBar.addEventListener('dragleave', () => {
            uploadBar.style.borderColor = '';
          });
          uploadBar.addEventListener('drop', (e) => {
            e.preventDefault();
            uploadBar.style.borderColor = '';
            const f = e.dataTransfer?.files?.[0];
            handleImportedFile(f);
          });

          async function runAiConvertNow() {
            const raw = rawText.trim();
            if (!raw || selectedKind === 'artifact') return false;
            const trimmed = raw.length > MAX_TOTAL_CHARS ? raw.slice(0, MAX_TOTAL_CHARS) : raw;
            const chunks = chunkText(trimmed);
            if (!chunks.length) return false;

            const { data: sessData } = await sb.auth.getSession();
            const token = sessData?.session?.access_token;
            if (!token) {
              showToast('Phiên đăng nhập hết hạn, vui lòng đăng nhập lại.');
              return false;
            }

            abortCtrl = new AbortController();
            aiProgressWrap.hidden = false;
            runAiBtn.disabled = true;

            const results = new Array(chunks.length).fill(null);
            const failed = [];

            for (let i = 0; i < chunks.length; i += 1) {
              if (abortCtrl.signal.aborted) break;
              aiProgressLbl.textContent = `Đang AI định dạng phần ${i + 1}/${chunks.length}...`;
              aiProgressFill.style.width = `${Math.round(((i + 0.35) / chunks.length) * 100)}%`;
              try {
                const reqBody = {
                  kind: selectedKind,
                  text: chunks[i],
                  part: { index: i + 1, total: chunks.length },
                  context: {
                    subject: selectedSubject.name,
                    grade: selectedSubject.grade_id,
                    lesson: getCurrentLessonObj()?.title || undefined,
                  },
                };
                const res = await fetch('/api/convert', {
                  method: 'POST',
                  signal: abortCtrl.signal,
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify(reqBody),
                });
                const resp = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(resp?.error || (res.status === 429 ? 'quota_ai_reached' : 'ai_failed'));
                results[i] = resp.result;
                if (resp.quota) {
                  quotaData = {
                    ...(quotaData || {}),
                    ai_used: resp.quota.used,
                    ai_limit: resp.quota.limit,
                  };
                  refreshAiLabel();
                }
              } catch (err) {
                if (abortCtrl.signal.aborted) break;
                failed.push(translateError(err));
              }
              aiProgressFill.style.width = `${Math.round(((i + 1) / chunks.length) * 100)}%`;
            }

            aiProgressWrap.hidden = true;
            runAiBtn.disabled = false;

            const okResults = results.filter(Boolean);
            if (!okResults.length) {
              showToast(failed[0] ? `AI định dạng lỗi: ${failed[0]}` : 'Chuyển đổi AI không thành công.');
              return false;
            }

            if (selectedKind === 'quiz') {
              const mapped = aiQuizResultsToQuestions(okResults);
              if (!currentTitle.trim() && mapped.title) {
                currentTitle = mapped.title;
                titleInput.value = currentTitle;
              }
              currentQuestions = mapped.questions;
            } else {
              const mapped = aiBlocksToTipTapDoc(okResults);
              if (!currentTitle.trim() && mapped.title) {
                currentTitle = mapped.title;
                titleInput.value = currentTitle;
              }
              currentDoc = mapped.doc;
            }
            aiRanForCurrentText = true;
            dirty = true;
            rebuildPreviewContent(selectedKind === 'quiz');
            showToast(
              failed.length
                ? `AI đã định dạng xong (${failed.length} phần gặp lỗi, bạn hãy kiểm tra lại).`
                : 'AI đã định dạng xong! Hãy kiểm tra ở khung xem trước bên dưới.'
            );
            return true;
          }

          async function ensureContributionCreated() {
            resetDraftIdentityIfMetaChanged();
            if (createdContributionId && createdRevisionId) return true;
            if (!selectedSubject?.id) {
              showToast('Cần chọn môn học trước khi lưu.');
              return false;
            }
            const row = await createContributionOnServer(sb, {
              subjectId: selectedSubject.id,
              lessonId: selectedLessonId || null,
              kind: selectedKind,
              title: currentTitle.trim() || 'Bản nháp mới',
              scope: selectedScope,
              classId: selectedScope === 'class' ? selectedClassId : null,
              visibility: selectedVisibility,
              has05b,
            });
            createdContributionId = row?.contribution_id || null;
            createdRevisionId = row?.revision_id || null;
            createdAccessCode = row?.access_code || null;
            createdMetaKey = buildDraftMetaKey({
              subjectId: selectedSubject.id,
              lessonId: selectedLessonId,
              kind: selectedKind,
              scope: selectedScope,
              classId: selectedClassId,
              visibility: selectedVisibility,
            });
            return Boolean(createdContributionId && createdRevisionId);
          }

          async function saveDraftToServer({ silent = false } = {}) {
            if (saving) return false;
            saving = true;
            saveDraftBtn.disabled = true;
            try {
              if (aiEnabled && !aiRanForCurrentText && rawText.trim() && selectedKind !== 'artifact') {
                await runAiConvertNow();
              }
              const ok = await ensureContributionCreated();
              if (!ok) return false;

              const draft = computeEffectiveDraft();
              const val = validateContributionDraft(draft);
              const { error } = await sb.rpc('save_revision', {
                p_revision: createdRevisionId,
                p_title: currentTitle.trim() || 'Bản nháp chưa đặt tên',
                p_body: draft.body,
                p_validation: val.items,
                p_questions: selectedKind === 'quiz' ? draft.questions : [],
              });
              if (error) throw error;
              dirty = false;
              if (createdAccessCode) {
                shareInfoChip.hidden = false;
                shareInfoChip.textContent = `Mã bài: ${createdAccessCode}`;
              }
              if (!silent) showToast('Đã lưu bản nháp lên tài khoản.');
              return true;
            } catch (err) {
              if (!silent) showToast(translateError(err));
              return false;
            } finally {
              saving = false;
              saveDraftBtn.disabled = false;
            }
          }

          async function handleCopyShareLink() {
            try {
              copyLinkBtn.disabled = true;
              const ok = await saveDraftToServer({ silent: true });
              if (!ok) return;
              if (selectedVisibility === 'unlisted' && !createdAccessCode) {
                const { data: codeRes } = await sb.rpc('set_contribution_visibility', {
                  p_contribution: createdContributionId,
                  p_visibility: 'unlisted',
                });
                if (codeRes) createdAccessCode = codeRes;
              }
              const url = createdAccessCode
                ? `${window.location.origin}${window.location.pathname}?code=${createdAccessCode}`
                : `${window.location.origin}${window.location.pathname}?contribution=${createdContributionId}`;
              await navigator.clipboard?.writeText(url);
              if (createdAccessCode) {
                shareInfoChip.hidden = false;
                shareInfoChip.textContent = `Mã: ${createdAccessCode}`;
              }
              showToast(
                selectedVisibility === 'private'
                  ? 'Đã sao chép liên kết (bài đang ở chế độ Riêng tư).'
                  : createdAccessCode
                    ? `Đã sao chép liên kết chia sẻ (Mã: ${createdAccessCode})!`
                    : 'Đã sao chép liên kết bài viết!'
              );
            } catch (err) {
              showToast(translateError(err));
            } finally {
              copyLinkBtn.disabled = false;
            }
          }

          async function handleSubmitContribution() {
            if (aiEnabled && !aiRanForCurrentText && rawText.trim() && selectedKind !== 'artifact') {
              const aiOk = await runAiConvertNow();
              if (!aiOk && selectedKind === 'quiz' && !currentQuestions.length) {
                return;
              }
            }

            const draft = computeEffectiveDraft();
            const val = validateContributionDraft(draft);
            refreshValidationAndButtons();
            if (val.hasErrors) {
              showToast('Vui lòng bổ sung các mục đang báo đỏ trước khi gửi.');
              return;
            }

            submitBtn.disabled = true;
            saveDraftBtn.disabled = true;
            try {
              const saved = await saveDraftToServer({ silent: true });
              if (!saved) return;

              const res = await callWithPasswordConfirm(() =>
                sb.rpc('submit_revision', { p_revision: createdRevisionId })
              );
              if (res?.cancelled) return;
              if (res?.error) throw res.error;

              const { data: checkRow } = await sb
                .from('contributions')
                .select('id, published_revision_id, access_code')
                .eq('id', createdContributionId)
                .maybeSingle();

              const autoApproved = checkRow?.published_revision_id === createdRevisionId;
              const code = checkRow?.access_code || createdAccessCode;
              if (!autoApproved) triggerMailOutbox();

              const msg =
                selectedVisibility === 'private'
                  ? 'Đã lưu bài ở chế độ Riêng tư.'
                  : autoApproved && code
                    ? `Đã đăng bài thành công (Mã chia sẻ: ${code}).`
                    : autoApproved
                      ? 'Đã đăng bài thành công!'
                      : 'Đã gửi bài vào hàng đợi duyệt!';
              showToast(msg, 3800);
              invalidateDataCache();
              loadForCurrentState({ force: true });
              window.KnowVersePortal?.refreshAccountOverlay?.();
              ctx.onSubmitted?.({
                contributionId: createdContributionId,
                revisionId: createdRevisionId,
                autoApproved,
              });
              modal.close();
            } catch (err) {
              showToast(translateError(err), 4000);
            } finally {
              submitBtn.disabled = false;
              saveDraftBtn.disabled = false;
            }
          }

          host.append(
            contextBar,
            topTitleRow,
            gridRow,
            fileInput,
            imgInput,
            uploadBar,
            settingsBox,
            previewCard
          );

          syncScopeRow();
          syncVisButtons();
          syncKindUI();

          lenisCtrl?.destroy?.();
          lenisCtrl = attachScopedLenis(scrollWrap, host);
          if (animDir !== 0) animateStepTransition(host, animDir);
        }

        await swapLoadingToContent(host, () => {
          if (lockedFromContext) {
            renderStep2Composer(0);
          } else {
            renderStep1Picker();
          }
        });
        } catch (err) {
          console.error('[KV_EDITOR] Lỗi mở trình đăng bài:', err);
          clearEl(host);
          host.appendChild(renderStateBox('error', translateError(err)));
        }
      })();
    },
  });
}

export function openRevisionEditor({
  contributionId = null,
  revisionId = null,
  kind = 'knowledge',
  title = '',
  subjectId = null,
  lessonId = null,
  lessonTitle = '',
  subjectName = '',
  scope = 'public',
  classId = null,
  visibility = 'scope',
  accessCode = null,
  initialBody = null,
  initialQuestions = [],
  aiNotice = false,
  aiWarnings = [],
  onSaved = null,
  onSubmitted = null,
}) {
  const sb = window.KV_SB;
  if (!sb) return;

  let activeContributionId = contributionId;
  let activeRevisionId = revisionId;
  let currentTitle = String(title || '');
  let currentBody = kind === 'artifact' ? { html: String(initialBody?.html || '') } : sanitizeDoc(initialBody);
  let currentTimeLimitSec = Number(initialBody?.time_limit_sec) > 0 ? Number(initialBody.time_limit_sec) : 0;
  let currentQuestions = Array.isArray(initialQuestions) ? initialQuestions : [];
  let dirty = Boolean(!activeRevisionId);
  let saving = false;
  let submittedDone = false;
  let editorCtrl = null;
  let quizCtrl = null;
  let timeSelectCtrl = null;
  let artifactCleanup = null;
  let autoSaveTimer = 0;

  const kindLabel =
    kind === 'quiz'
      ? 'Bộ đề tự luyện'
      : kind === 'artifact'
        ? 'File HTML tương tác'
        : kind === 'summary'
          ? 'Tóm tắt & Công thức'
          : 'Bài kiến thức';

  openOverlay({
    id: 'kvRevisionEditorOverlay',
    title: `Soạn: ${kindLabel}`,
    subtitle: [subjectName, lessonTitle].filter(Boolean).join(' · '),
    size: 'full',
    closeOnBackdrop: false,
    onClose: () => {
      if (autoSaveTimer) clearInterval(autoSaveTimer);
      artifactCleanup?.();
      artifactCleanup = null;
      timeSelectCtrl?.destroy?.();
      quizCtrl?.destroy?.();
      editorCtrl?.destroy?.();
    },
    renderBody(body, modal) {
      const quotaBar = h('div', { className: 'kv-quota-bar', hidden: true });
      renderQuotaStrip(quotaBar);

      const statusText = h('span', { className: 'kv-app-meta', style: { margin: 0 } }, activeRevisionId ? 'Sẵn sàng soạn thảo' : 'Chưa lưu nháp lên máy chủ');
      const copyLinkBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          hidden: !activeContributionId,
          onClick: () => {
            const url = accessCode
              ? `${window.location.origin}${window.location.pathname}?code=${accessCode}`
              : `${window.location.origin}${window.location.pathname}?contribution=${activeContributionId}`;
            navigator.clipboard?.writeText(url).then(() => showToast('Đã sao chép liên kết bài!'));
          },
        },
        'Sao chép liên kết'
      );
      const saveBtn = h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm' }, 'Lưu nháp');
      const submitBtn = h(
        'button',
        { type: 'button', className: 'kv-app-btn is-primary is-sm' },
        visibility === 'private' ? 'Lưu và dùng ngay' : 'Gửi duyệt'
      );

      const topBar = h(
        'div',
        { className: 'kv-lesson-toolbar' },
        h('div', { className: 'kv-pill-row' }, statusText),
        h('div', { className: 'kv-pill-row' }, copyLinkBtn, saveBtn, submitBtn)
      );

      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      body.append(quotaBar, topBar, scrollWrap);

      let lenisCtrl = null;
      modal.onCleanup(() => {
        if (autoSaveTimer) clearInterval(autoSaveTimer);
        if (dirty && activeRevisionId && !submittedDone) {
          performSave({ silent: true });
        }
        lenisCtrl?.destroy?.();
      });

      if (aiNotice) {
        host.appendChild(
          h(
            'div',
            { className: 'kv-banner-warn' },
            'Nội dung do AI chuyển đổi, hãy kiểm tra lại công thức, chính tả và đáp án trước khi lưu hoặc gửi duyệt.'
          )
        );
      }

      if (Array.isArray(aiWarnings) && aiWarnings.length > 0) {
        const warnBox = h('div', { className: 'kv-banner-warn' });
        warnBox.appendChild(h('strong', null, `Lưu ý khi nhập (${aiWarnings.length}): `));
        warnBox.appendChild(document.createTextNode(aiWarnings.join(' · ')));
        host.appendChild(warnBox);
      }

      const titleInput = h('input', {
        type: 'text',
        className: 'kv-app-input',
        maxLength: 200,
        placeholder: 'Tiêu đề bài...',
        value: currentTitle,
        onInput: (e) => {
          currentTitle = e.target.value;
          dirty = true;
          runValidationUI();
        },
      });
      host.appendChild(h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Tiêu đề'), titleInput));

      const validationBox = h('div', { className: 'kv-app-stack', hidden: true });
      host.appendChild(validationBox);

      const workspaceEl = h('div', { className: 'kv-app-stack' });
      host.appendChild(workspaceEl);

      function collectState() {
        if (kind === 'knowledge' || kind === 'summary') {
          currentBody = editorCtrl ? editorCtrl.getJSON() : sanitizeDoc(currentBody);
        } else if (kind === 'quiz') {
          currentQuestions = quizCtrl ? quizCtrl.getQuestions() : currentQuestions;
        }
        return validateContributionDraft({
          kind,
          title: currentTitle,
          body: currentBody,
          questions: currentQuestions,
        });
      }

      function runValidationUI() {
        const res = collectState();
        quizCtrl?.setInvalidKeys?.(res.invalidQuestionKeys);
        clearEl(validationBox);
        if (!res.items.length) {
          validationBox.hidden = true;
          submitBtn.disabled = false;
          return res;
        }
        validationBox.hidden = false;
        const errors = res.items.filter((i) => i.severity === 'error');
        const warnings = res.items.filter((i) => i.severity === 'warning');
        submitBtn.disabled = errors.length > 0;

        if (errors.length) {
          const box = h('div', { className: 'kv-banner-err kv-app-stack' });
          box.appendChild(h('strong', null, `Cần sửa ${errors.length} lỗi trước khi gửi duyệt:`));
          errors.slice(0, 8).forEach((er) => {
            const line = h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px', alignItems: 'center' } }, h('span', null, `• ${er.message}`));
            if (er.question_key && quizCtrl?.scrollToQuestion) {
              line.appendChild(
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-tb-btn',
                    onClick: () => quizCtrl.scrollToQuestion(er.question_key),
                  },
                  'Đi tới'
                )
              );
            }
            box.appendChild(line);
          });
          validationBox.appendChild(box);
        }
        if (warnings.length) {
          const wBox = h('div', { className: 'kv-banner-warn' });
          wBox.textContent = warnings.map((w) => `• ${w.message}`).join('  ');
          validationBox.appendChild(wBox);
        }
        return res;
      }

      async function ensureCreatedContribution() {
        if (activeContributionId && activeRevisionId) return true;
        if (!lessonId && !subjectId) {
          showToast('Cần chọn môn học trước khi lưu.');
          return false;
        }
        const has05b = await probeSchema05b(sb);
        const row = await createContributionOnServer(sb, {
          subjectId,
          lessonId: lessonId || null,
          kind,
          title: currentTitle.trim() || 'Bản nháp mới',
          scope: scope || 'public',
          classId: scope === 'class' ? classId || null : null,
          visibility: visibility || 'scope',
          has05b,
        });
        activeContributionId = row?.contribution_id;
        activeRevisionId = row?.revision_id;
        if (activeContributionId) copyLinkBtn.hidden = false;
        return Boolean(activeContributionId && activeRevisionId);
      }

      async function performSave({ silent = false } = {}) {
        if (saving) return false;
        const validation = runValidationUI();
        saving = true;
        saveBtn.disabled = true;
        statusText.textContent = 'Đang lưu nháp...';
        try {
          const ok = await ensureCreatedContribution();
          if (!ok) return false;

          const bodyToSave =
            kind === 'quiz'
              ? {
                  type: 'doc',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: currentTitle.trim() }] }],
                  ...(currentTimeLimitSec > 0 ? { time_limit_sec: currentTimeLimitSec } : {}),
                }
              : kind === 'artifact'
                ? { html: String(currentBody?.html || '') }
                : sanitizeDoc(currentBody);

          const { error } = await sb.rpc('save_revision', {
            p_revision: activeRevisionId,
            p_title: currentTitle.trim() || 'Bản nháp chưa đặt tên',
            p_body: bodyToSave,
            p_validation: validation.items,
            p_questions: kind === 'quiz' ? currentQuestions : [],
          });
          if (error) throw error;
          dirty = false;
          const nowStr = new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          statusText.textContent = `Đã lưu lúc ${nowStr}`;
          if (!silent) showToast('Đã lưu bản nháp.');
          onSaved?.({ contributionId: activeContributionId, revisionId: activeRevisionId });
          return true;
        } catch (err) {
          statusText.textContent = 'Lưu nháp thất bại';
          if (!silent) showToast(translateError(err));
          return false;
        } finally {
          saving = false;
          saveBtn.disabled = false;
        }
      }

      saveBtn.addEventListener('click', () => performSave({ silent: false }));

      submitBtn.addEventListener('click', async () => {
        const validation = runValidationUI();
        if (validation.hasErrors) {
          showToast('Vui lòng sửa hết các lỗi đỏ trước khi gửi duyệt.');
          return;
        }
        submitBtn.disabled = true;
        saveBtn.disabled = true;
        try {
          const saved = await performSave({ silent: true });
          if (!saved) return;

          const res = await callWithPasswordConfirm(() =>
            sb.rpc('submit_revision', { p_revision: activeRevisionId })
          );
          if (res?.cancelled) return;
          if (res?.error) throw res.error;

          submittedDone = true;
          dirty = false;

          const { data: checkRow } = await sb
            .from('contributions')
            .select('id, published_revision_id')
            .eq('id', activeContributionId)
            .maybeSingle();

          const autoApproved = checkRow?.published_revision_id === activeRevisionId;
          if (!autoApproved) {
            triggerMailOutbox();
          }
          const okMsg =
            visibility === 'private'
              ? 'Đã lưu bài ở chế độ riêng tư.'
              : autoApproved && accessCode
                ? `Đã đăng bài (mã chia sẻ: ${accessCode}).`
                : autoApproved
                  ? 'Đã đăng bài thành công.'
                  : 'Đã gửi bài vào hàng đợi duyệt.';
          showToast(okMsg, 3600);
          invalidateDataCache();
          loadForCurrentState({ force: true });
          window.KnowVersePortal?.refreshAccountOverlay?.();
          onSubmitted?.({ contributionId: activeContributionId, revisionId: activeRevisionId, autoApproved });
          modal.close();
        } catch (err) {
          const msg = translateError(err);
          showToast(msg, 4000);
          const rawErr = String(err?.message || err?.code || '');
          if (rawErr.includes('quota_') && window.KV_MY_POSTS?.openModal) {
            validationBox.hidden = false;
            validationBox.appendChild(
              h(
                'div',
                { className: 'kv-banner-warn', style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
                h('span', null, msg),
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-ghost is-sm',
                    onClick: () => {
                      modal.close(true);
                      window.KV_MY_POSTS.openModal();
                    },
                  },
                  'Mở Bài của tôi'
                )
              )
            );
          }
        } finally {
          saveBtn.disabled = false;
          runValidationUI();
        }
      });

      (async () => {
        try {
        if (activeRevisionId && !initialBody && (!initialQuestions || !initialQuestions.length)) {
          workspaceEl.appendChild(renderStateBox('loading', 'Đang tải nội dung bản nháp...'));
          const { data: revRow } = await sb
            .from('revisions')
            .select('id, title, body, validation')
            .eq('id', activeRevisionId)
            .maybeSingle();
          if (revRow) {
            currentTitle = revRow.title || currentTitle;
            titleInput.value = currentTitle;
            currentBody = kind === 'artifact' ? { html: revRow.body?.html || '' } : sanitizeDoc(revRow.body);
            if (Number(revRow.body?.time_limit_sec) > 0) {
              currentTimeLimitSec = Number(revRow.body.time_limit_sec);
            }
          }
          if (kind === 'quiz') {
            const { data: qRows } = await sb
              .from('questions')
              .select('id, question_key, position, qtype, content, options, answer, explain, no_shuffle')
              .eq('revision_id', activeRevisionId)
              .order('position', { ascending: true });
            if (Array.isArray(qRows) && qRows.length) {
              currentQuestions = qRows;
            }
          }
          clearEl(workspaceEl);
        }

        if (kind === 'knowledge' || kind === 'summary') {
          editorCtrl = await mountRichEditor(workspaceEl, {
            initialDoc: currentBody,
            onUpdate: (doc) => {
              currentBody = doc;
              dirty = true;
              runValidationUI();
            },
          });
        } else if (kind === 'quiz') {
          timeSelectCtrl = createCustomSelect({
            options: [
              { value: '0', label: 'Tự do (người làm tự chọn)' },
              { value: '600', label: '10 phút' },
              { value: '900', label: '15 phút' },
              { value: '1800', label: '30 phút' },
              { value: '2700', label: '45 phút' },
              { value: '3600', label: '60 phút' },
            ],
            value: String(currentTimeLimitSec || 0),
            searchable: false,
            ariaLabel: 'Thời gian quy định',
            style: { maxWidth: '240px' },
            onChange: (val) => {
              currentTimeLimitSec = Number(val) || 0;
              dirty = true;
            },
          });
          const quizHost = h('div', { className: 'kv-app-stack' });
          workspaceEl.append(
            h(
              'div',
              { className: 'kv-inline-form', style: { alignItems: 'center' } },
              h('span', { className: 'kv-app-label' }, 'Thời gian quy định (tùy chọn):'),
              timeSelectCtrl.element
            ),
            quizHost
          );
          quizCtrl = mountQuizBuilder(quizHost, {
            initialQuestions: currentQuestions,
            onChange: (qs) => {
              currentQuestions = qs;
              dirty = true;
              runValidationUI();
            },
          });
        } else {
          const fInput = h('input', { type: 'file', accept: '.html,.htm,text/html', hidden: true });
          const charCount = h('span', { className: 'kv-app-meta' }, `${(currentBody?.html || '').length}/200.000 ký tự`);
          const htmlArea = h('textarea', {
            className: 'kv-app-textarea',
            rows: 10,
            placeholder: 'Dán mã HTML tương tác (tối đa 200.000 ký tự)...',
            value: currentBody?.html || '',
          });
          const previewBox = h('div', { className: 'kv-app-stack' });

          const refreshArtifactPreview = () => {
            const raw = htmlArea.value;
            currentBody = { html: raw };
            charCount.textContent = `${raw.length.toLocaleString('vi-VN')}/200.000 ký tự`;
            dirty = true;
            artifactCleanup?.();
            artifactCleanup = null;
            clearEl(previewBox);
            if (raw.trim()) {
              artifactCleanup = renderArtifact({ html: raw }, previewBox);
            }
            runValidationUI();
          };

          htmlArea.addEventListener('input', refreshArtifactPreview);
          fInput.addEventListener('change', async () => {
            const f = fInput.files?.[0];
            fInput.value = '';
            if (!f) return;
            const txt = await f.text();
            if (txt.length > 200000) {
              showToast('File HTML vượt quá 200.000 ký tự.');
              return;
            }
            htmlArea.value = txt;
            refreshArtifactPreview();
          });

          workspaceEl.append(
            h(
              'div',
              { className: 'kv-lesson-toolbar' },
              h('button', { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => fInput.click() }, 'Chọn tệp .html'),
              charCount,
              fInput
            ),
            htmlArea,
            previewBox
          );
          if (currentBody?.html) refreshArtifactPreview();
        }

        runValidationUI();
        lenisCtrl = attachScopedLenis(scrollWrap, host);

        autoSaveTimer = setInterval(() => {
          if (dirty && activeRevisionId && !saving && !submittedDone) {
            performSave({ silent: true });
          }
        }, 30000);
        } catch (err) {
          console.error('[KV_EDITOR] Lỗi tải bản nháp:', err);
          clearEl(workspaceEl);
          workspaceEl.appendChild(renderStateBox('error', translateError(err)));
        }
      })();
    },
  });
}
