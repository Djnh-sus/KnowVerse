// src/features/admin/system-bank-editor-modal.js — Trình tạo & sửa bộ đề Ngân hàng hệ thống cho Admin (bắt buộc gắn nhãn, hỗ trợ tệp đáp án riêng, AI & gom trùng).
import { translateError } from '../../app/errors.js';
import { extractFromFile, MAX_TOTAL_CHARS } from '../upload/file-extract.js';
import {
  scanRawQuizDeterministically,
  computeQuizDiagnostics,
  detectAndParseJsonInput,
} from '../upload/structure-scanner.js';
import { parseAnswerKeyInput, mergeAnswerKeyIntoQuestions } from '../upload/answer-key-parser.js';
import { computeQuestionFingerprints, runAdminAiDedupeCluster } from '../upload/question-fingerprint.js';
import { applyScanMarkersToQuiz, aiQuizResultsToQuestions } from '../upload/ai-mapper.js';
import { runAiConvertChunks, batchJsonItemsForAi } from '../editor/composer-tools.js';
import { mountQuizBuilder } from '../editor/quiz-builder.js';
import { validateContributionDraft } from '../editor/validator.js';
import {
  EXAM_PERIOD_OPTIONS,
  normalizeSystemBankSetDetail,
  countSystemQuestionsByType,
  formatQtypeBreakdown,
} from './system-bank-viewer-modal.js';
import {
  createCustomSelect,
  createMultiSelectDropdown,
  createSlidingTabs,
} from '../../ui/select.js';
import { h, clearEl, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

function cloneQuestionsSnapshot(list) {
  try {
    return structuredClone(list);
  } catch {
    return JSON.parse(JSON.stringify(list || []));
  }
}

function extractSavedSetId(data, fallbackId = null) {
  if (!data) return fallbackId;
  if (typeof data === 'string') return data;
  if (Array.isArray(data)) return extractSavedSetId(data[0], fallbackId);
  if (typeof data === 'object') {
    return data.id || data.set_id || data.set?.id || fallbackId;
  }
  return fallbackId;
}

function buildLessonOrderIndex(lessons) {
  const map = new Map();
  (Array.isArray(lessons) ? lessons : []).forEach((l, idx) => {
    map.set(l.id, { sort: Number.isFinite(Number(l.sort)) ? Number(l.sort) : idx, idx, lesson: l });
  });
  return map;
}

/**
 * Mở trình tạo mới hoặc chỉnh sửa 1 bộ đề trong Ngân hàng đề hệ thống.
 * @param {{ sb: object, subject: object, lessons?: Array<object>, setId?: string|null, onSaved?: (info: object) => void }} cfg
 */
export function openSystemBankEditorModal({
  sb,
  subject,
  lessons = [],
  setId = null,
  onSaved = null,
} = {}) {
  if (!sb || !subject?.id) {
    showToast('Cần chọn môn học trước khi mở trình soạn bộ đề.');
    return;
  }

  const isEdit = Boolean(setId);
  const subjectDisplayName = String(subject.full_name || subject.name || 'Môn học').trim();
  const gradeLabel = subject.grade_id ? `Khối ${subject.grade_id}` : '';
  const orderedLessons = [...(Array.isArray(lessons) ? lessons : [])].sort(
    (a, b) => Number(a.sort || 0) - Number(b.sort || 0)
  );
  const lessonOrder = buildLessonOrderIndex(orderedLessons);

  const state = {
    title: '',
    description: '',
    tagMode: orderedLessons.length > 0 ? 'lessons' : 'exam_period',
    lessonIds: [],
    lessonFromId: orderedLessons[0]?.id || '',
    lessonToId: orderedLessons[0]?.id || '',
    examPeriod: '',
    rangeExamPeriod: '',
    questions: [],
    existingClusterByKey: new Map(),
    rawText: '',
    uploadedFileName: '',
    uploadedRawItemsByKey: new Map(),
    importNotices: [],
    answerKeyFileName: '',
    answerKeyResult: null,
    answerKeyMergeStats: null,
    preMergeSnapshot: null,
    dirty: false,
    saving: false,
    aiRunning: false,
    savedDone: false,
  };

  openOverlay({
    id: 'kvSystemBankEditorOverlay',
    title: isEdit ? 'Chỉnh sửa bộ đề hệ thống' : 'Thêm bài hệ thống',
    subtitle: [subjectDisplayName, gradeLabel].filter(Boolean).join(' · '),
    size: 'full',
    closeOnBackdrop: false,
    renderBody(body, modal) {
      let quizCtrl = null;
      let lenisCtrl = null;
      let aiAbortCtrl = null;
      let aiRunSeq = 0;
      const cleanups = [];

      const abortAiIfRunning = (silent = true) => {
        aiRunSeq += 1;
        if (aiAbortCtrl) {
          try {
            aiAbortCtrl.abort();
          } catch {
            // Bỏ qua
          }
          aiAbortCtrl = null;
        }
        if (state.aiRunning) {
          state.aiRunning = false;
          if (!silent) showToast('Đã dừng quá trình xử lý AI.');
        }
      };

      modal.onCleanup(() => {
        abortAiIfRunning(true);
        quizCtrl?.destroy?.();
        quizCtrl = null;
        lenisCtrl?.destroy?.();
        lenisCtrl = null;
        cleanups.splice(0).forEach((fn) => {
          try {
            fn();
          } catch {
            // Bỏ qua
          }
        });
      });

      modal.setBeforeClose(() => {
        if (state.saving) return false;
        if (!state.dirty || state.savedDone) return true;
        openConfirmDialog({
          title: 'Rời khỏi trình soạn bộ đề?',
          message: 'Các thay đổi chưa lưu sẽ bị bỏ qua.',
          confirmText: 'Rời khỏi',
          cancelText: 'Ở lại',
          danger: true,
          onConfirm: () => {
            state.dirty = false;
            abortAiIfRunning(true);
            modal.close();
          },
        });
        return false;
      });

      const statusBadge = h('span', { className: 'kv-chip kv-sysbank-stat-chip' }, '0 câu');
      const cancelBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: () => modal.requestClose(),
        },
        'Hủy'
      );
      const saveBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () => handleSave(),
        },
        isEdit ? 'Lưu thay đổi' : 'Lưu bài hệ thống'
      );

      modal.setHeaderExtra(statusBadge, cancelBtn, saveBtn);

      const stage = h('div', { className: 'kv-manage-stage' });
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const formHost = h('div', { className: 'kv-app-stack kv-sysbank-editor-host' });
      scrollWrap.appendChild(formHost);
      stage.appendChild(scrollWrap);
      body.appendChild(stage);

      // --- Các vùng DOM chính (khởi tạo sau khi tải dữ liệu xong) ---
      let titleInput = null;
      let descInput = null;
      let descCountEl = null;
      let tagPanelHost = null;
      let uploadBtnLabel = null;
      let answerKeyBtn = null;
      let rawDrawer = null;
      let rawTextarea = null;
      let aiScanBtn = null;
      let aiFormatBtn = null;
      let aiStopBtn = null;
      let aiProgressWrap = null;
      let aiProgressLbl = null;
      let aiProgressCount = null;
      let aiProgressTrack = null;
      let aiProgressSegs = [];
      let aiProgressDoneCount = 0;
      let noticeHost = null;
      let mergeBannerHost = null;
      let diagHost = null;
      let valBannerHost = null;
      let quizMountHost = null;

      function syncHeaderBusyState() {
        const busy = state.saving || state.aiRunning;
        saveBtn.disabled = busy;
        cancelBtn.disabled = state.saving;
        modal.locked = state.saving;
        if (aiScanBtn) aiScanBtn.disabled = busy;
        if (aiFormatBtn) aiFormatBtn.disabled = busy;
        if (aiStopBtn) aiStopBtn.hidden = !state.aiRunning;
      }

      function validateForm() {
        const errors = [];
        const cleanTitle = state.title.trim();
        const cleanDesc = state.description.trim();

        if (!cleanTitle) {
          errors.push({ code: 'title_required', message: 'Cần nhập tiêu đề cho bộ đề.' });
        } else if (cleanTitle.length > 200) {
          errors.push({ code: 'title_too_long', message: 'Tiêu đề tối đa 200 ký tự.' });
        }

        if (!cleanDesc) {
          errors.push({ code: 'desc_required', message: 'Cần nhập mô tả ngắn cho bộ đề.' });
        } else if (cleanDesc.length > 1000) {
          errors.push({ code: 'desc_too_long', message: 'Mô tả tối đa 1.000 ký tự.' });
        }

        if (state.tagMode === 'lessons') {
          if (!state.lessonIds.length) {
            errors.push({ code: 'tag_lessons_required', message: 'Chọn ít nhất 1 bài học cho bộ đề.' });
          }
        } else if (state.tagMode === 'lesson_range') {
          if (!state.lessonFromId || !state.lessonToId) {
            errors.push({ code: 'tag_range_required', message: 'Chọn đủ Từ bài và Đến bài.' });
          } else {
            const fromOrd = lessonOrder.get(state.lessonFromId);
            const toOrd = lessonOrder.get(state.lessonToId);
            if (fromOrd && toOrd && toOrd.sort < fromOrd.sort) {
              errors.push({ code: 'tag_range_order', message: 'Đến bài phải đứng sau hoặc trùng với Từ bài.' });
            }
          }
        } else if (state.tagMode === 'exam_period') {
          if (!state.examPeriod) {
            errors.push({ code: 'tag_period_required', message: 'Chọn kỳ kiểm tra cho bộ đề.' });
          }
        }

        const qVal = validateContributionDraft({
          kind: 'quiz',
          title: cleanTitle || 'Bộ đề hệ thống',
          body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: cleanTitle || 'Bộ đề' }] }] },
          questions: state.questions,
        });

        for (const item of qVal.items) {
          if (item.severity === 'error' && item.code !== 'title_required' && item.code !== 'title_too_long') {
            errors.push(item);
          }
        }

        return {
          errors,
          hasErrors: errors.length > 0,
          invalidQuestionKeys: qVal.invalidQuestionKeys,
        };
      }

      function refreshStatusAndValidation({ showBanner = false } = {}) {
        const counts = countSystemQuestionsByType(state.questions);
        const breakdown = formatQtypeBreakdown(counts);
        statusBadge.textContent = breakdown ? `${counts.total} câu · ${breakdown}` : `${counts.total} câu`;

        const res = validateForm();
        quizCtrl?.setInvalidKeys?.(res.invalidQuestionKeys);

        if (valBannerHost) {
          clearEl(valBannerHost);
          if (showBanner && res.hasErrors) {
            valBannerHost.hidden = false;
            const box = h('div', { className: 'kv-banner-err kv-app-stack' });
            box.appendChild(h('strong', null, `Cần bổ sung ${res.errors.length} mục trước khi lưu:`));
            res.errors.slice(0, 8).forEach((er) => {
              const row = h(
                'div',
                { className: 'kv-sysbank-val-row' },
                h('span', null, `• ${er.message}`)
              );
              if (er.question_key && quizCtrl?.scrollToQuestion) {
                row.appendChild(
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
              box.appendChild(row);
            });
            if (res.errors.length > 8) {
              box.appendChild(
                h('span', { className: 'kv-app-meta', style: { margin: 0, color: 'inherit' } }, `...và ${res.errors.length - 8} mục khác.`)
              );
            }
            valBannerHost.appendChild(box);
          } else if (!res.hasErrors) {
            valBannerHost.hidden = true;
          }
        }

        renderDiagnosticsStrip();
        return res;
      }

      function renderNotices() {
        if (!noticeHost) return;
        clearEl(noticeHost);
        if (!state.importNotices.length) {
          noticeHost.hidden = true;
          return;
        }
        noticeHost.hidden = false;
        const box = h('div', { className: 'kv-banner-warn kv-app-stack', style: { gap: '4px' } });
        state.importNotices.forEach((msg) => {
          box.appendChild(h('span', null, `• ${msg}`));
        });
        noticeHost.appendChild(box);
      }

      function applyAnswerKeyByCode(code) {
        if (!state.answerKeyResult || !state.preMergeSnapshot) return;
        const targetKey =
          (code && state.answerKeyResult.byCode?.[code]) || state.answerKeyResult.activeKey;
        if (!targetKey) return;
        state.answerKeyResult.selectedCode = code || state.answerKeyResult.selectedCode || null;
        state.answerKeyResult.activeKey = targetKey;

        const merged = mergeAnswerKeyIntoQuestions(cloneQuestionsSnapshot(state.preMergeSnapshot), targetKey);
        state.questions = Array.isArray(merged?.questions) ? merged.questions : state.questions;
        state.answerKeyMergeStats = {
          matchedCount: Number(merged?.matchedCount || 0),
          overwrittenCount: Number(merged?.overwrittenCount || 0),
          missingAfterCount: Number(merged?.missingAfterCount || 0),
          explainsAddedCount: Number(merged?.explainsAddedCount || 0),
        };
        state.dirty = true;
        remountQuizBuilder();
        renderMergeBanner();
        refreshStatusAndValidation();
      }

      function renderMergeBanner() {
        if (!mergeBannerHost) return;
        clearEl(mergeBannerHost);
        if (!state.answerKeyResult || !state.answerKeyMergeStats) {
          mergeBannerHost.hidden = true;
          return;
        }
        mergeBannerHost.hidden = false;
        const st = state.answerKeyMergeStats;
        const codes = Array.isArray(state.answerKeyResult.codes) ? state.answerKeyResult.codes : [];
        const selectedCode = state.answerKeyResult.selectedCode;

        const parts = [
          `Khớp ${st.matchedCount}/${state.questions.length} câu`,
          st.explainsAddedCount > 0 ? `thêm ${st.explainsAddedCount} lời giải` : '',
          st.missingAfterCount > 0 ? `còn ${st.missingAfterCount} câu thiếu đáp án` : 'đủ đáp án',
        ].filter(Boolean);

        const undoBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: () => {
              if (state.preMergeSnapshot) {
                state.questions = cloneQuestionsSnapshot(state.preMergeSnapshot);
              }
              state.answerKeyFileName = '';
              state.answerKeyResult = null;
              state.answerKeyMergeStats = null;
              state.preMergeSnapshot = null;
              remountQuizBuilder();
              renderMergeBanner();
              refreshStatusAndValidation();
              showToast('Đã hoàn tác ghép tệp đáp án.');
            },
          },
          'Hoàn tác'
        );

        const banner = h(
          'div',
          { className: `kv-sysbank-merge-banner ${st.missingAfterCount > 0 ? 'kv-banner-warn' : 'kv-banner-ok'}` },
          h(
            'div',
            { className: 'kv-q-head is-single-action' },
            h(
              'span',
              { className: 'kv-sysbank-merge-summary' },
              `Tệp đáp án "${state.answerKeyFileName}": ${parts.join(' · ')}.`
            ),
            undoBtn
          )
        );

        if (codes.length > 1) {
          const codeRow = h(
            'div',
            { className: 'kv-sysbank-code-pills' },
            h('span', { className: 'kv-app-meta', style: { margin: 0, color: 'inherit' } }, 'Mã đề:'),
            ...codes.map((code) =>
              h(
                'button',
                {
                  type: 'button',
                  className: `kv-sysbank-filter-pill${selectedCode === code ? ' is-active' : ''}`,
                  onClick: () => applyAnswerKeyByCode(code),
                },
                `Mã ${code}`
              )
            )
          );
          banner.appendChild(codeRow);
        }

        mergeBannerHost.appendChild(banner);
      }

      function renderDiagnosticsStrip() {
        if (!diagHost) return;
        clearEl(diagHost);
        if (!state.questions.length) {
          diagHost.hidden = true;
          return;
        }
        const diag = computeQuizDiagnostics(state.questions);
        const parts = [
          `${diag.total} câu`,
          diag.mcq ? `${diag.mcq} NLC` : '',
          diag.tf ? `${diag.tf} Đ/S` : '',
          diag.short ? `${diag.short} TLN` : '',
          diag.missingAnswerCount > 0 ? `${diag.missingAnswerCount} câu thiếu đáp án` : 'Đủ đáp án',
        ].filter(Boolean);

        diagHost.hidden = false;
        diagHost.appendChild(
          h('span', { className: 'kv-app-meta kv-sysbank-stat-line', style: { margin: 0 } }, `Nhận diện: ${parts.join(' · ')}`)
        );

        if (diag.missingAnswerCount > 0 && answerKeyBtn) {
          diagHost.appendChild(
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-ghost is-sm',
                onClick: () => answerKeyBtn.click(),
              },
              'Nhập tệp đáp án riêng'
            )
          );
        }
      }

      function remountQuizBuilder() {
        if (!quizMountHost) return;
        quizCtrl?.destroy?.();
        quizCtrl = null;
        clearEl(quizMountHost);

        quizCtrl = mountQuizBuilder(quizMountHost, {
          initialQuestions: state.questions,
          onChange: (qs) => {
            state.questions = qs;
            state.dirty = true;
            refreshStatusAndValidation();
          },
        });
        state.questions = quizCtrl.getQuestions();
        requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
      }

      function collectImportNotices(fileOut, scanOut) {
        const notices = [];
        const skippedEssay =
          Number(scanOut?.diagnostics?.skippedEssayCount || 0) ||
          Number(fileOut?.diagnostics?.skippedEssayCount || 0);
        if (skippedEssay > 0) {
          notices.push(`Đã tự động bỏ qua ${skippedEssay} câu tự luận.`);
        }

        const mtSources = [
          fileOut?.diagnostics?.mathtypeWarnings,
          fileOut?.mathtypeWarnings,
          scanOut?.diagnostics?.mathtypeWarnings,
        ].filter((arr) => Array.isArray(arr) && arr.length > 0);
        const mtWarnings = [];
        const mtKeyCount = new Map();
        const mtKeyOf = (w) =>
          typeof w === 'string'
            ? `s:${w}`
            : `o:${w.key ?? w.id ?? w.rId ?? w.index ?? ''}|${w.message ?? w.reason ?? ''}|${JSON.stringify(w)}`;
        for (const src of mtSources) {
          const localCount = new Map();
          for (const w of src) {
            if (!w) continue;
            const key = mtKeyOf(w);
            const seenLocal = (localCount.get(key) || 0) + 1;
            localCount.set(key, seenLocal);
            if (seenLocal > (mtKeyCount.get(key) || 0)) {
              mtKeyCount.set(key, seenLocal);
              mtWarnings.push(w);
            }
          }
        }
        if (mtWarnings.length > 0) {
          const sampleText = mtWarnings
            .slice(0, 2)
            .map((w) => (typeof w === 'string' ? w : w?.message || w?.reason || ''))
            .filter(Boolean)
            .join('; ');
          notices.push(
            sampleText
              ? `Có ${mtWarnings.length} công thức MathType cần kiểm tra lại (${sampleText}).`
              : `Có ${mtWarnings.length} công thức MathType chưa giải mã hết, kiểm tra lại trước khi lưu.`
          );
        }

        const extraWarnings = Array.isArray(fileOut?.warnings) ? fileOut.warnings : [];
        extraWarnings.slice(0, 2).forEach((w) => {
          if (typeof w === 'string' && w.trim()) notices.push(w.trim());
        });

        return notices;
      }

      async function handleUploadExamFile(file) {
        if (!file) return;
        abortAiIfRunning(true);
        try {
          const out = await extractFromFile(file, 'quiz');
          state.uploadedFileName = file.name;
          if (uploadBtnLabel) {
            uploadBtnLabel.textContent = `Đã chọn: ${file.name} · Bấm để đổi tệp đề`;
          }
          if (!state.title.trim() && out.title) {
            state.title = out.title;
            if (titleInput) titleInput.value = state.title;
          }

          // Reset trạng thái tệp đáp án cũ khi nạp đề mới
          state.answerKeyFileName = '';
          state.answerKeyResult = null;
          state.answerKeyMergeStats = null;
          state.preMergeSnapshot = null;
          renderMergeBanner();

          if (out.mode === 'direct_quiz') {
            state.rawText = out.rawText || '';
            if (rawTextarea) rawTextarea.value = '';
            state.questions = Array.isArray(out.questions) ? out.questions : [];
            state.uploadedRawItemsByKey.clear();
            (out.rawItems || []).forEach((rawItem, idx) => {
              const q = state.questions[idx];
              if (q?.question_key) state.uploadedRawItemsByKey.set(q.question_key, rawItem);
            });
            state.importNotices = collectImportNotices(out, null);
          } else {
            state.rawText = out.text || '';
            if (rawTextarea) rawTextarea.value = state.rawText;
            state.uploadedRawItemsByKey.clear();
            const scanned = scanRawQuizDeterministically(state.rawText, {
              tables: out.tables,
              mathtypeWarnings: out.mathtypeWarnings,
            });
            state.questions = scanned.questions || [];
            if (!state.title.trim() && scanned.title) {
              state.title = scanned.title;
              if (titleInput) titleInput.value = state.title;
            }
            state.importNotices = collectImportNotices(out, scanned);
          }

          state.dirty = true;
          renderNotices();
          remountQuizBuilder();
          refreshStatusAndValidation();

          const diag = computeQuizDiagnostics(state.questions);
          showToast(
            diag.missingAnswerCount > 0
              ? `Đã nạp ${state.questions.length} câu từ "${file.name}" (${diag.missingAnswerCount} câu thiếu đáp án).`
              : `Đã nạp ${state.questions.length} câu từ "${file.name}" (đủ đáp án).`,
            3800
          );
        } catch (err) {
          showToast(err?.message || 'Không đọc được tệp đề.');
        }
      }

      async function handleUploadAnswerKeyFile(file) {
        if (!file) return;
        if (!state.questions.length) {
          showToast('Cần nạp tệp đề hoặc thêm câu hỏi trước khi ghép tệp đáp án.');
          return;
        }
        try {
          const parsed = await parseAnswerKeyInput({ file, standalone: true });
          if (!parsed?.matched || !parsed?.activeKey) {
            showToast(`Không nhận diện được đáp án trong tệp "${file.name}".`, 3800);
            return;
          }
          state.answerKeyFileName = file.name;
          state.answerKeyResult = parsed;
          // Lưu lại trạng thái trước ghép để hỗ trợ đổi mã đề và hoàn tác sạch
          state.preMergeSnapshot = cloneQuestionsSnapshot(
            quizCtrl ? quizCtrl.getQuestions() : state.questions
          );
          applyAnswerKeyByCode(parsed.selectedCode || parsed.codes?.[0] || null);
          if (Array.isArray(parsed.warnings) && parsed.warnings.length > 0) {
            state.importNotices = [
              ...state.importNotices.filter((m) => !m.startsWith('Tệp đáp án:')),
              ...parsed.warnings.slice(0, 2).map((w) => `Tệp đáp án: ${w}`),
            ];
            renderNotices();
          }
          showToast(
            `Đã ghép đáp án cho ${state.answerKeyMergeStats?.matchedCount || 0}/${state.questions.length} câu.`,
            3500
          );
        } catch (err) {
          showToast(err?.message || 'Không đọc được tệp đáp án.');
        }
      }

      function resetAiProgress() {
        if (!aiProgressWrap) return;
        aiProgressWrap.hidden = true;
        if (aiProgressLbl) aiProgressLbl.textContent = '';
        if (aiProgressCount) aiProgressCount.textContent = '';
        if (aiProgressTrack) aiProgressTrack.replaceChildren();
        aiProgressSegs = [];
        aiProgressDoneCount = 0;
      }

      function updateAiProgress(label, cur, total, meta = null) {
        if (!aiProgressWrap || !aiProgressTrack) return;
        aiProgressWrap.hidden = false;
        const safeTotal = Math.max(1, Number(meta?.total || total || 1));
        if (aiProgressSegs.length !== safeTotal) {
          aiProgressTrack.replaceChildren();
          aiProgressSegs = [];
          aiProgressDoneCount = 0;
          for (let i = 0; i < safeTotal; i += 1) {
            const seg = h('span', { className: 'kv-ai-seg is-pending', 'aria-hidden': 'true' });
            aiProgressSegs.push(seg);
            aiProgressTrack.appendChild(seg);
          }
        }
        const segIdx = Number.isInteger(meta?.index)
          ? Math.max(0, Math.min(safeTotal - 1, meta.index))
          : Math.max(0, Math.min(safeTotal - 1, Number(cur || 1) - 1));
        const status = meta?.status === 'done' || meta?.status === 'error' ? meta.status : 'active';
        const seg = aiProgressSegs[segIdx];
        if (seg) {
          const wasDone = seg.classList.contains('is-done');
          seg.classList.remove('is-pending', 'is-active', 'is-done', 'is-error');
          seg.classList.add(`is-${status}`);
          if (status === 'done' && !wasDone) aiProgressDoneCount += 1;
        }
        if (aiProgressLbl && (status === 'active' || !aiProgressLbl.textContent)) {
          aiProgressLbl.textContent = label;
        }
        if (aiProgressCount) {
          aiProgressCount.textContent = safeTotal > 1 ? `${aiProgressDoneCount}/${safeTotal}` : '';
        }
      }

      async function handleRunAiConvert(chosenMode) {
        const raw = (rawTextarea?.value || state.rawText || '').trim();
        const hasUploadedJsonItems = !raw && state.uploadedRawItemsByKey.size > 0;
        if (!raw && !hasUploadedJsonItems) {
          showToast('Tải tệp đề hoặc dán nội dung đề trước khi chạy AI.');
          return;
        }

        abortAiIfRunning(true);
        const runSeq = ++aiRunSeq;
        const abortCtrl = new AbortController();
        aiAbortCtrl = abortCtrl;
        state.aiRunning = true;
        syncHeaderBusyState();

        const customChunks = hasUploadedJsonItems
          ? batchJsonItemsForAi(Array.from(state.uploadedRawItemsByKey.values()), 3600)
          : null;
        const isJsonRaw =
          hasUploadedJsonItems ||
          (raw.length > 1 && (raw[0] === '{' || raw[0] === '[') && detectAndParseJsonInput(raw, 'quiz').matched);
        const effectiveMode = isJsonRaw ? 'format' : chosenMode === 'format' ? 'format' : 'scan';

        let chunkRes = null;
        try {
          chunkRes = await runAiConvertChunks({
            sb,
            rawText: customChunks ? '' : raw.slice(0, MAX_TOTAL_CHARS),
            customChunks,
            selectedKind: 'quiz',
            selectedSubject: subject,
            lessonTitle: '',
            aiMode: effectiveMode,
            abortCtrl,
            onProgress: (cur, total, _pct, meta) => {
              if (runSeq !== aiRunSeq) return;
              const lbl =
                effectiveMode === 'format'
                  ? total > 1
                    ? `Đang quét sâu phần ${cur}/${total}...`
                    : 'Đang quét sâu & chuẩn hóa công thức...'
                  : total > 1
                    ? `Đang quét nhanh phần ${cur}/${total}...`
                    : 'Đang quét cấu trúc câu hỏi...';
              updateAiProgress(lbl, cur, total, meta);
            },
          });
        } finally {
          if (runSeq === aiRunSeq) {
            state.aiRunning = false;
            aiAbortCtrl = null;
            resetAiProgress();
            syncHeaderBusyState();
          }
        }

        if (!chunkRes || chunkRes.aborted || runSeq !== aiRunSeq) return;
        if (chunkRes.missingAuth) {
          showToast('Phiên đăng nhập hết hạn, hãy đăng nhập lại.');
          return;
        }
        if (!chunkRes.okResults?.length) {
          showToast(chunkRes.failed?.[0] ? `AI xử lý lỗi: ${chunkRes.failed[0]}` : 'AI không tách được câu hỏi.');
          return;
        }

        const mapped =
          chunkRes.mode === 'scan'
            ? applyScanMarkersToQuiz(chunkRes.okEntries, {
                externalAnswerKey: chunkRes.externalAnswerKey,
                externalExplainKey: chunkRes.externalExplainKey,
                hasExplicitKeyHeading: chunkRes.hasExplicitKeyHeading,
              })
            : aiQuizResultsToQuestions(chunkRes.okResults, {
                externalAnswerKey: chunkRes.externalAnswerKey,
                externalExplainKey: chunkRes.externalExplainKey,
                sourceUnitsByKey: chunkRes.sourceUnitsByKey,
                rawJsonItemsByKey: state.uploadedRawItemsByKey.size > 0 ? state.uploadedRawItemsByKey : undefined,
              });

        if (!state.title.trim() && mapped.title) {
          state.title = mapped.title;
          if (titleInput) titleInput.value = state.title;
        }

        let nextQs = Array.isArray(mapped.questions) ? mapped.questions : [];
        // Giữ lại tệp đáp án riêng nếu Admin đã nạp trước khi bấm AI
        if (state.answerKeyResult?.activeKey && nextQs.length > 0) {
          state.preMergeSnapshot = cloneQuestionsSnapshot(nextQs);
          const merged = mergeAnswerKeyIntoQuestions(cloneQuestionsSnapshot(nextQs), state.answerKeyResult.activeKey);
          nextQs = Array.isArray(merged?.questions) ? merged.questions : nextQs;
          state.answerKeyMergeStats = {
            matchedCount: Number(merged?.matchedCount || 0),
            overwrittenCount: Number(merged?.overwrittenCount || 0),
            missingAfterCount: Number(merged?.missingAfterCount || 0),
            explainsAddedCount: Number(merged?.explainsAddedCount || 0),
          };
          renderMergeBanner();
        }

        state.questions = nextQs;
        state.dirty = true;
        remountQuizBuilder();
        refreshStatusAndValidation();

        const diag = computeQuizDiagnostics(state.questions);
        showToast(
          diag.missingAnswerCount > 0
            ? `AI xử lý xong ${state.questions.length} câu (${diag.missingAnswerCount} câu thiếu đáp án).`
            : `AI xử lý xong ${state.questions.length} câu (đủ đáp án).`,
          3800
        );
      }

      async function handleSave() {
        if (state.saving || state.aiRunning) return;
        if (quizCtrl) state.questions = quizCtrl.getQuestions();

        const val = refreshStatusAndValidation({ showBanner: true });
        if (val.hasErrors) {
          showToast('Bổ sung đủ tiêu đề, mô tả, nhãn phân loại và sửa hết lỗi đỏ trước khi lưu.', 3800);
          valBannerHost?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
          return;
        }

        state.saving = true;
        syncHeaderBusyState();
        const prevBtnText = saveBtn.textContent;
        saveBtn.textContent = 'Đang lưu bộ đề...';

        try {
          const questionsPayload = state.questions.map((q, idx) => {
            const fp = computeQuestionFingerprints(q) || {};
            const prevCluster = state.existingClusterByKey.get(q.question_key);
            const sameCanonical =
              prevCluster &&
              prevCluster.canonical_hash &&
              fp.canonical_hash &&
              prevCluster.canonical_hash === fp.canonical_hash;
            return {
              question_key: q.question_key,
              position: idx + 1,
              qtype: q.qtype,
              content: q.content,
              options: q.qtype === 'short' ? null : q.options,
              answer: q.answer,
              explain: q.explain || null,
              no_shuffle: Boolean(q.no_shuffle),
              content_hash: fp.content_hash || q.content_hash || null,
              canonical_hash: fp.canonical_hash || q.canonical_hash || null,
              math_skeleton_hash: fp.math_skeleton_hash || q.math_skeleton_hash || null,
              dedupe_cluster_id: q.dedupe_cluster_id || (sameCanonical ? prevCluster.dedupe_cluster_id : null),
              variant_cluster_id: q.variant_cluster_id || (sameCanonical ? prevCluster.variant_cluster_id : null),
            };
          });

          const rpcArgs = {
            p_set: setId || null,
            p_subject: subject.id,
            p_title: state.title.trim(),
            p_description: state.description.trim(),
            p_tag_mode: state.tagMode,
            p_lesson_ids: state.tagMode === 'lessons' ? state.lessonIds : null,
            p_lesson_from: state.tagMode === 'lesson_range' ? state.lessonFromId : null,
            p_lesson_to: state.tagMode === 'lesson_range' ? state.lessonToId : null,
            p_exam_period:
              state.tagMode === 'exam_period'
                ? state.examPeriod
                : state.tagMode === 'lesson_range'
                  ? state.rangeExamPeriod || null
                  : null,
            p_questions: questionsPayload,
          };

          const { data: saveData, error: saveErr } = await sb.rpc('admin_save_system_bank_set', rpcArgs);
          if (saveErr) throw saveErr;

          const savedSetId = extractSavedSetId(saveData, setId);

          // Đồng bộ gom cụm câu trùng & cùng dạng (không làm hỏng thao tác lưu nếu AI bận)
          let dedupeSummary = '';
          try {
            saveBtn.textContent = 'Đang quét câu trùng...';
            const { data: allSubjectQs, error: drawErr } = await sb.rpc('system_bank_draw_questions', {
              p_subject: subject.id,
              p_filter_mode: 'all',
            });
            if (!drawErr && Array.isArray(allSubjectQs) && allSubjectQs.length > 1) {
              const targetQs = savedSetId
                ? allSubjectQs.filter((q) => q.set_id === savedSetId)
                : allSubjectQs;
              const existingQs = savedSetId
                ? allSubjectQs.filter((q) => q.set_id !== savedSetId)
                : [];
              if (targetQs.length > 0 && (existingQs.length > 0 || targetQs.length > 1)) {
                const dedupeRes = await runAdminAiDedupeCluster({
                  sb,
                  subjectId: subject.id,
                  subjectName: `${subjectDisplayName} ${gradeLabel}`.trim(),
                  targetQuestions: targetQs,
                  existingQuestions: existingQs,
                });
                if (Array.isArray(dedupeRes?.updates) && dedupeRes.updates.length > 0) {
                  const { error: updErr } = await sb.rpc('admin_update_system_bank_dedupe_clusters', {
                    p_subject: subject.id,
                    p_updates: dedupeRes.updates,
                  });
                  if (!updErr) {
                    const dupC = Number(dedupeRes.clustersAssigned || 0);
                    const varC = Number(dedupeRes.variantsAssigned || 0);
                    if (dupC > 0 || varC > 0) {
                      const bits = [
                        dupC > 0 ? `${dupC} nhóm trùng` : '',
                        varC > 0 ? `${varC} nhóm cùng dạng` : '',
                      ].filter(Boolean);
                      dedupeSummary = ` · Đã gom ${bits.join(', ')}`;
                    }
                  }
                }
              }
            }
          } catch (dedupeErr) {
            console.warn('[KV_SYSBANK] Post-save dedupe skipped:', dedupeErr?.message || dedupeErr);
          }

          state.savedDone = true;
          state.dirty = false;
          showToast(
            `${isEdit ? 'Đã cập nhật' : 'Đã lưu'} bộ đề (${questionsPayload.length} câu)${dedupeSummary}.`,
            3800
          );
          onSaved?.({ setId: savedSetId, questionCount: questionsPayload.length });
          modal.close();
        } catch (err) {
          showToast(translateError(err, 'Không lưu được bộ đề hệ thống.'), 4200);
        } finally {
          state.saving = false;
          saveBtn.textContent = prevBtnText;
          syncHeaderBusyState();
        }
      }

      // --- Render Tag Picker động theo tagMode ---
      let tagPanelCleanups = [];
      function clearTagPanelCleanups() {
        tagPanelCleanups.splice(0).forEach((fn) => {
          try {
            fn();
          } catch {
            // Bỏ qua
          }
        });
      }
      cleanups.push(clearTagPanelCleanups);

      function renderTagModePanel() {
        clearTagPanelCleanups();
        clearEl(tagPanelHost);

        if (state.tagMode === 'lessons') {
          if (!orderedLessons.length) {
            tagPanelHost.appendChild(
              h(
                'p',
                { className: 'kv-app-meta', style: { margin: 0 } },
                'Môn học ở khối này chưa có bài học hệ thống. Thêm bài ở mục Môn hệ thống hoặc chuyển sang gắn theo Kỳ kiểm tra.'
              )
            );
            return;
          }

          const selectedChipsHost = h('div', { className: 'kv-pill-row kv-sysbank-selected-chips' });
          let multiSel = null;

          const drawSelectedChips = () => {
            clearEl(selectedChipsHost);
            if (!state.lessonIds.length) {
              selectedChipsHost.hidden = true;
              return;
            }
            selectedChipsHost.hidden = false;
            state.lessonIds.forEach((lid) => {
              const les = lessonOrder.get(lid)?.lesson;
              if (!les) return;
              selectedChipsHost.appendChild(
                h(
                  'span',
                  { className: 'kv-chip kv-sysbank-tag-chip is-mode-lessons' },
                  les.title,
                  h(
                    'button',
                    {
                      type: 'button',
                      className: 'kv-author-inline',
                      style: { marginLeft: '5px', textDecoration: 'none' },
                      'aria-label': `Bỏ bài ${les.title}`,
                      onClick: () => {
                        state.lessonIds = state.lessonIds.filter((id) => id !== lid);
                        multiSel?.setValues?.(state.lessonIds);
                        state.dirty = true;
                        drawSelectedChips();
                        refreshStatusAndValidation();
                      },
                    },
                    '×'
                  )
                )
              );
            });
          };

          multiSel = createMultiSelectDropdown({
            options: orderedLessons.map((l) => ({ value: l.id, label: l.title })),
            values: state.lessonIds,
            placeholder: 'Chọn một hoặc nhiều bài học...',
            emptyText: 'Chưa có bài học hệ thống',
            summaryUnit: 'bài',
            searchPlaceholder: 'Tìm bài học...',
            ariaLabel: 'Chọn các bài học gắn với bộ đề',
            onChange: (vals) => {
              state.lessonIds = vals;
              state.dirty = true;
              drawSelectedChips();
              refreshStatusAndValidation();
            },
          });
          tagPanelCleanups.push(() => multiSel.destroy());

          drawSelectedChips();
          tagPanelHost.append(multiSel.element, selectedChipsHost);
          return;
        }

        if (state.tagMode === 'lesson_range') {
          if (!orderedLessons.length) {
            tagPanelHost.appendChild(
              h(
                'p',
                { className: 'kv-app-meta', style: { margin: 0 } },
                'Môn học ở khối này chưa có bài học hệ thống để chọn khoảng bài.'
              )
            );
            return;
          }

          if (!lessonOrder.has(state.lessonFromId)) state.lessonFromId = orderedLessons[0].id;
          if (!lessonOrder.has(state.lessonToId)) state.lessonToId = orderedLessons[orderedLessons.length - 1].id;
          const initFrom = lessonOrder.get(state.lessonFromId);
          const initTo = lessonOrder.get(state.lessonToId);
          if (initFrom && initTo && initTo.sort < initFrom.sort) {
            state.lessonToId = state.lessonFromId;
          }

          const lessonOpts = orderedLessons.map((l) => ({ value: l.id, label: l.title }));

          let toSel = null;
          const fromSel = createCustomSelect({
            options: lessonOpts,
            value: state.lessonFromId,
            searchPlaceholder: 'Tìm bài bắt đầu...',
            ariaLabel: 'Từ bài',
            onChange: (val) => {
              state.lessonFromId = val;
              const fOrd = lessonOrder.get(state.lessonFromId);
              const tOrd = lessonOrder.get(state.lessonToId);
              if (fOrd && tOrd && tOrd.sort < fOrd.sort) {
                state.lessonToId = state.lessonFromId;
                if (toSel) toSel.value = state.lessonToId;
              }
              state.dirty = true;
              refreshStatusAndValidation();
            },
          });

          toSel = createCustomSelect({
            options: lessonOpts,
            value: state.lessonToId,
            searchPlaceholder: 'Tìm bài kết thúc...',
            ariaLabel: 'Đến bài',
            onChange: (val) => {
              state.lessonToId = val;
              const fOrd = lessonOrder.get(state.lessonFromId);
              const tOrd = lessonOrder.get(state.lessonToId);
              if (fOrd && tOrd && tOrd.sort < fOrd.sort) {
                state.lessonFromId = state.lessonToId;
                fromSel.value = state.lessonFromId;
              }
              state.dirty = true;
              refreshStatusAndValidation();
            },
          });

          const secondaryPeriodSel = createCustomSelect({
            options: [{ value: '', label: 'Không gắn kỳ kiểm tra phụ' }, ...EXAM_PERIOD_OPTIONS],
            value: state.rangeExamPeriod || '',
            searchable: false,
            ariaLabel: 'Kỳ kiểm tra phụ (tùy chọn)',
            onChange: (val) => {
              state.rangeExamPeriod = val || '';
              state.dirty = true;
            },
          });

          tagPanelCleanups.push(
            () => fromSel.destroy(),
            () => toSel.destroy(),
            () => secondaryPeriodSel.destroy()
          );

          tagPanelHost.append(
            h(
              'div',
              { className: 'kv-sysbank-range-grid' },
              h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Từ bài'), fromSel.element),
              h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Đến bài'), toSel.element)
            ),
            h(
              'div',
              { className: 'kv-app-field' },
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Kỳ kiểm tra kèm theo (tùy chọn)'),
              secondaryPeriodSel.element
            )
          );
          return;
        }

        // exam_period
        const periodGrid = h('div', {
          className: 'kv-sysbank-period-grid',
          role: 'radiogroup',
          'aria-label': 'Chọn kỳ kiểm tra',
        });

        const drawPeriodBtns = () => {
          clearEl(periodGrid);
          EXAM_PERIOD_OPTIONS.forEach((opt) => {
            const active = state.examPeriod === opt.value;
            periodGrid.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  role: 'radio',
                  'aria-checked': String(active),
                  className: `kv-sysbank-period-btn${active ? ' is-selected' : ''}`,
                  onClick: () => {
                    state.examPeriod = opt.value;
                    state.dirty = true;
                    drawPeriodBtns();
                    refreshStatusAndValidation();
                  },
                },
                opt.label
              )
            );
          });
        };

        drawPeriodBtns();
        tagPanelHost.appendChild(periodGrid);
      }

      function buildEditorForm() {
        clearEl(formHost);

        titleInput = h('input', {
          type: 'text',
          className: 'kv-up-title-input',
          maxLength: 200,
          placeholder: 'Tiêu đề bộ đề (VD: Đề ôn giữa HK1 — Đề số 01)',
          value: state.title,
          onInput: (e) => {
            state.title = e.target.value;
            state.dirty = true;
            refreshStatusAndValidation();
          },
        });

        descCountEl = h(
          'span',
          { className: 'kv-app-meta kv-sysbank-stat-line', style: { margin: 0 } },
          `${state.description.length}/1000`
        );
        descInput = h('textarea', {
          className: 'kv-app-textarea kv-sysbank-desc-input',
          rows: 2,
          maxLength: 1000,
          placeholder: 'Mô tả ngắn phạm vi kiến thức, mức độ hoặc cấu trúc câu hỏi...',
          value: state.description,
          onInput: (e) => {
            state.description = e.target.value;
            descCountEl.textContent = `${state.description.length}/1000`;
            state.dirty = true;
            refreshStatusAndValidation();
          },
        });

        const tagModeTabs = createSlidingTabs({
          className: 'is-full',
          ariaLabel: 'Chọn cách gắn nhãn bắt buộc',
          activeKey: state.tagMode,
          items: [
            { key: 'lessons', label: 'Theo bài học' },
            { key: 'lesson_range', label: 'Khoảng bài' },
            { key: 'exam_period', label: 'Kỳ kiểm tra' },
          ],
          onChange: (nextMode) => {
            state.tagMode = nextMode;
            state.dirty = true;
            renderTagModePanel();
            refreshStatusAndValidation();
          },
        });
        cleanups.push(() => tagModeTabs.destroy());

        tagPanelHost = h('div', { className: 'kv-sysbank-tag-panel kv-app-stack' });
        renderTagModePanel();

        const metaCard = h(
          'section',
          { className: 'kv-app-card kv-app-stack' },
          h(
            'label',
            { className: 'kv-app-field' },
            h('span', { className: 'kv-app-label' }, 'Tiêu đề bộ đề *'),
            titleInput
          ),
          h(
            'label',
            { className: 'kv-app-field' },
            h(
              'div',
              { className: 'kv-q-head is-single-action' },
              h('span', { className: 'kv-app-label' }, 'Mô tả *'),
              descCountEl
            ),
            descInput
          ),
          h(
            'div',
            { className: 'kv-app-field' },
            h('span', { className: 'kv-app-label' }, 'Gắn nhãn phân loại *'),
            tagModeTabs.element,
            tagPanelHost
          )
        );

        // Thanh tải tệp đề + tệp đáp án riêng + dán văn bản + AI
        const examFileInput = h('input', {
          type: 'file',
          accept: '.docx,.txt,.md,.html,.htm,.json',
          hidden: true,
        });
        examFileInput.addEventListener('change', () => {
          const f = examFileInput.files?.[0];
          examFileInput.value = '';
          handleUploadExamFile(f);
        });

        const answerKeyFileInput = h('input', {
          type: 'file',
          accept: '.docx,.xlsx,.html,.htm,.txt,.md,.json',
          hidden: true,
        });
        answerKeyFileInput.addEventListener('change', () => {
          const f = answerKeyFileInput.files?.[0];
          answerKeyFileInput.value = '';
          handleUploadAnswerKeyFile(f);
        });

        uploadBtnLabel = h('span', null, 'Tải tệp đề (.docx, .txt, .md, .html, .json)');
        const uploadExamBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-up-upload-bar kv-sysbank-upload-main',
            onClick: () => examFileInput.click(),
          },
          uploadBtnLabel
        );

        uploadExamBtn.addEventListener('dragover', (e) => {
          e.preventDefault();
          uploadExamBtn.classList.add('is-drag');
        });
        uploadExamBtn.addEventListener('dragleave', () => {
          uploadExamBtn.classList.remove('is-drag');
        });
        uploadExamBtn.addEventListener('drop', (e) => {
          e.preventDefault();
          uploadExamBtn.classList.remove('is-drag');
          handleUploadExamFile(e.dataTransfer?.files?.[0]);
        });

        answerKeyBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: () => answerKeyFileInput.click(),
          },
          'Nhập tệp đáp án riêng'
        );

        rawTextarea = h('textarea', {
          className: 'kv-app-textarea',
          rows: 6,
          placeholder: 'Dán nội dung bộ đề vào đây (Câu 1: ... A. ... B. ... Đáp án: A)...',
          value: state.rawText,
          onInput: (e) => {
            state.rawText = e.target.value;
          },
        });
        const parseRawBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-primary is-sm',
            onClick: () => {
              const txt = rawTextarea.value.trim();
              if (!txt) {
                showToast('Chưa có văn bản để tách câu hỏi.');
                return;
              }
              state.rawText = txt;
              const scanned = scanRawQuizDeterministically(txt);
              state.questions = scanned.questions || [];
              if (!state.title.trim() && scanned.title) {
                state.title = scanned.title;
                titleInput.value = state.title;
              }
              state.importNotices = collectImportNotices(null, scanned);
              state.dirty = true;
              renderNotices();
              remountQuizBuilder();
              refreshStatusAndValidation();
              showToast(`Đã tách ${state.questions.length} câu từ văn bản.`);
            },
          },
          'Tách câu từ văn bản'
        );

        rawDrawer = h(
          'div',
          { className: 'kv-sysbank-raw-drawer kv-app-stack', hidden: true },
          rawTextarea,
          h('div', { className: 'kv-app-actions-end', style: { marginTop: 0 } }, parseRawBtn)
        );

        const toggleRawBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: () => {
              rawDrawer.hidden = !rawDrawer.hidden;
              toggleRawBtn.textContent = rawDrawer.hidden ? 'Dán văn bản đề' : 'Ẩn khung dán';
              if (!rawDrawer.hidden) requestAnimationFrame(() => rawTextarea.focus());
              requestAnimationFrame(() => lenisCtrl?.instance?.resize?.());
            },
          },
          'Dán văn bản đề'
        );

        aiScanBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            title: 'Nhờ AI đánh dấu cấu trúc câu hỏi giữ nguyên chữ gốc',
            onClick: () => handleRunAiConvert('scan'),
          },
          'Quét nhanh (AI)'
        );
        aiFormatBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            title: 'Nhờ AI chuẩn hóa cấu trúc và công thức toán học',
            onClick: () => handleRunAiConvert('format'),
          },
          'Quét sâu (AI)'
        );
        aiStopBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-danger is-sm',
            hidden: true,
            onClick: () => {
              abortAiIfRunning(false);
              resetAiProgress();
              syncHeaderBusyState();
            },
          },
          'Dừng AI'
        );

        aiProgressLbl = h('span', { className: 'kv-app-meta kv-ai-progress-lbl' }, '');
        aiProgressCount = h('span', { className: 'kv-app-meta kv-ai-progress-count' }, '');
        aiProgressTrack = h('div', { className: 'kv-ai-seg-track', role: 'progressbar' });
        aiProgressWrap = h(
          'div',
          { className: 'kv-app-stack kv-ai-progress-wrap', hidden: true },
          h('div', { className: 'kv-ai-progress-head' }, aiProgressLbl, aiProgressCount),
          aiProgressTrack
        );

        noticeHost = h('div', { className: 'kv-app-stack', hidden: true });
        mergeBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
        diagHost = h('div', { className: 'kv-up-setting-row kv-sysbank-diag-bar', hidden: true });
        valBannerHost = h('div', { className: 'kv-app-stack', hidden: true });
        quizMountHost = h('div', { className: 'kv-app-stack' });

        const uploadSection = h(
          'section',
          { className: 'kv-app-card kv-app-stack' },
          examFileInput,
          answerKeyFileInput,
          uploadExamBtn,
          h(
            'div',
            { className: 'kv-sysbank-upload-tools' },
            h('div', { className: 'kv-pill-row' }, answerKeyBtn, toggleRawBtn),
            h('div', { className: 'kv-pill-row' }, aiScanBtn, aiFormatBtn, aiStopBtn)
          ),
          aiProgressWrap,
          rawDrawer,
          noticeHost,
          mergeBannerHost
        );

        const questionsSection = h(
          'section',
          { className: 'kv-app-card kv-app-stack' },
          diagHost,
          valBannerHost,
          quizMountHost
        );

        formHost.append(metaCard, uploadSection, questionsSection);

        remountQuizBuilder();
        renderNotices();
        renderMergeBanner();
        refreshStatusAndValidation();
        syncHeaderBusyState();
        lenisCtrl?.destroy?.();
        lenisCtrl = attachScopedLenis(scrollWrap, formHost);
      }

      // --- Khởi tạo dữ liệu (Tạo mới hay Tải bộ đề đang sửa) ---
      if (!isEdit) {
        buildEditorForm();
        requestAnimationFrame(() => titleInput?.focus());
        return;
      }

      saveBtn.disabled = true;
      formHost.appendChild(renderStateBox('loading', 'Đang tải bộ đề cần chỉnh sửa...'));

      (async () => {
        try {
          const { data, error } = await sb.rpc('admin_get_system_bank_set', { p_set: setId });
          if (error) throw error;
          const detail = normalizeSystemBankSetDetail(data);
          if (!detail) {
            clearEl(formHost);
            formHost.appendChild(renderStateBox('error', 'Không tìm thấy bộ đề cần sửa.'));
            return;
          }

          state.title = detail.title || '';
          state.description = detail.description || '';
          state.tagMode = ['lessons', 'lesson_range', 'exam_period'].includes(detail.tag_mode)
            ? detail.tag_mode
            : 'lessons';
          state.lessonIds = detail.lesson_ids || [];
          state.lessonFromId = detail.lesson_from_id || orderedLessons[0]?.id || '';
          state.lessonToId = detail.lesson_to_id || orderedLessons[0]?.id || '';
          if (state.tagMode === 'exam_period') {
            state.examPeriod = detail.exam_period || '';
            state.rangeExamPeriod = '';
          } else if (state.tagMode === 'lesson_range') {
            state.rangeExamPeriod = detail.exam_period || '';
            state.examPeriod = '';
          }
          state.questions = [...(detail.questions || [])].sort(
            (a, b) => Number(a.position || 0) - Number(b.position || 0)
          );
          state.existingClusterByKey.clear();
          state.questions.forEach((q) => {
            if (q?.question_key) {
              state.existingClusterByKey.set(q.question_key, {
                canonical_hash: q.canonical_hash || null,
                dedupe_cluster_id: q.dedupe_cluster_id || null,
                variant_cluster_id: q.variant_cluster_id || null,
              });
            }
          });
          state.dirty = false;

          await swapLoadingToContent(formHost, () => {
            buildEditorForm();
          });
        } catch (err) {
          clearEl(formHost);
          formHost.appendChild(renderStateBox('error', translateError(err, 'Không tải được bộ đề.')));
        }
      })();
    },
  });
}
