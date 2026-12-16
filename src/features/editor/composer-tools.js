// src/features/editor/composer-tools.js — Bộ nút chèn nhanh, phạm vi hiển thị, chia phần thông minh & gọi AI convert (tuần tự từng phần).
import { translateError } from '../../app/errors.js';
import { resolveSchoolPostingAccess } from './contribution-helpers.js';
import { createEmptyQuestion } from './quiz-builder.js';
import { chunkText, MAX_TOTAL_CHARS } from '../upload/file-extract.js';
import {
  extractTrailingAnswerKey,
  wrapQuestionEnvelope,
  detectSectionPartHint,
  extractQuestionAnswerEvidence,
} from '../upload/structure-scanner.js';
import { insertAtCursor } from './editor-helpers.js';
import { h, clearEl } from '../../ui/dom.js';

export function resolveComposerScopeOptions(me, selectedSubject, curScope, has05b, classSubjectMap = null) {
  const isSchoolSub = Boolean(selectedSubject?.school_id);
  const { hasSchool, schoolLabel } = resolveSchoolPostingAccess(me, selectedSubject, curScope);
  const participatingRoles = new Set(['student', 'homeroom', 'subject_teacher']);
  const enabledClassesForSub =
    classSubjectMap && selectedSubject?.id ? classSubjectMap.get(selectedSubject.id) || new Set() : null;
  const matchClasses = (me.classes || []).filter(
    (c) =>
      c &&
      !c.is_archived &&
      participatingRoles.has(c.my_role) &&
      Number(c.grade_id) === Number(selectedSubject?.grade_id) &&
      (!selectedSubject?.school_id || c.school_id === selectedSubject.school_id) &&
      (!enabledClassesForSub || enabledClassesForSub.has(c.class_id))
  );
  const uniqCls = [];
  const seenC = new Set();
  for (const c of matchClasses) {
    if (!seenC.has(c.class_id)) {
      seenC.add(c.class_id);
      uniqCls.push(c);
    }
  }

  const scopeItems = [];
  if (!isSchoolSub) {
    scopeItems.push({ value: 'public', label: 'Chung', title: 'Cộng đồng chung' });
  }
  if (has05b && hasSchool) {
    scopeItems.push({
      value: 'school',
      label: 'Trường',
      title: me.schoolName || 'Trường đang tham gia',
    });
  }
  if (has05b && uniqCls.length > 0) {
    scopeItems.push({
      value: 'class',
      label: 'Lớp',
      title: uniqCls.length === 1 ? `Lớp ${uniqCls[0].name}` : 'Lớp đang tham gia',
    });
  }
  if (scopeItems.length === 0) {
    scopeItems.push({ value: 'public', label: 'Chung', title: 'Cộng đồng chung' });
  }

  return { scopeItems, uniqCls, hasSchool, schoolLabel };
}

export const TABLE_SNIPPET_TEMPLATE =
  '\n\n| Cột 1 | Cột 2 | Cột 3 |\n| --- | --- | --- |\n| Ô 1 | Ô 2 | Ô 3 |\n| Ô 4 | Ô 5 | Ô 6 |\n\n';

export function insertTableSnippet(textarea) {
  insertAtCursor(textarea, TABLE_SNIPPET_TEMPLATE);
}

const KEY_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function formatAnswerKeyValueForLookup(val) {
  if (val == null) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    if (Number.isInteger(val.index)) return KEY_LETTERS[val.index] || '';
    if (Array.isArray(val.values)) {
      const joined = val.values.map((v) => (v === true ? 'Đ' : v === false ? 'S' : '?')).join('');
      return /[ĐS]/.test(joined) ? joined : '';
    }
    if (Array.isArray(val.accepted)) {
      return val.accepted.map((s) => String(s || '').trim()).filter(Boolean).join(' | ');
    }
    if (typeof val.raw === 'string') return val.raw.trim();
    if (typeof val.value === 'string') return val.value.trim();
  }
  return '';
}

function lookupFromKeyObject(keyObj, partHint, qNum, { isExplain = false } = {}) {
  if (!keyObj) return '';
  if (typeof keyObj.lookup === 'function') {
    const hit = keyObj.lookup(partHint, qNum);
    return typeof hit === 'string' ? hit : formatAnswerKeyValueForLookup(hit);
  }
  const map = isExplain
    ? keyObj.explains instanceof Map
      ? keyObj.explains
      : keyObj instanceof Map
        ? keyObj
        : null
    : keyObj.answers instanceof Map
      ? keyObj.answers
      : keyObj instanceof Map
        ? keyObj
        : null;
  if (!map || map.size === 0) return '';

  const num = Number(qNum);
  const candidates = [];
  if (partHint && Number.isFinite(num)) {
    candidates.push(`${partHint}:${num}`, `${partHint}_${num}`, `${partHint}-${num}`);
  }
  if (Number.isFinite(num)) {
    candidates.push(`all:${num}`, `global:${num}`, `any:${num}`, String(num), num);
  }
  for (const k of candidates) {
    if (map.has(k)) {
      const found = map.get(k);
      const formatted = isExplain ? String(found || '').trim() : formatAnswerKeyValueForLookup(found);
      if (formatted) return formatted;
    }
  }
  return '';
}

function mergeExternalKeyLookups(primary, secondary, opts = {}) {
  if (!primary && !secondary) return null;
  if (!primary && typeof secondary?.lookup === 'function') return secondary;
  if (!secondary && typeof primary?.lookup === 'function') return primary;
  return {
    lookup(partHint, qNum) {
      const first = lookupFromKeyObject(primary, partHint, qNum, opts);
      if (first) return first;
      return lookupFromKeyObject(secondary, partHint, qNum, opts);
    },
  };
}

export function renderComposerTools(toolsBox, {
  selectedKind,
  rawTextarea,
  imgInput,
  getTitle,
  getRawText,
  getQuestions,
  onAppendQuestion,
}) {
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
              `<div style="padding:16px;font-family:sans-serif">\n  <h2>${getTitle() || 'Mô phỏng tương tác'}</h2>\n  <p>Nhập nội dung HTML của bạn tại đây...</p>\n</div>`
            ),
        },
        '+ Chèn khung mẫu HTML'
      )
    );
    return;
  }

  if (selectedKind === 'quiz') {
    const appendQuestion = (qtype) => {
      const qs = getQuestions();
      const nextNum = (qs.length || 0) + 1;
      const template =
        qtype === 'tf'
          ? `\n\nCâu ${nextNum} (Đúng/Sai): Nội dung dẫn\na) Ý 1 [Đúng]\nb) Ý 2 [Sai]\nc) Ý 3 [Đúng]\nd) Ý 4 [Sai]\nGiải thích: `
          : qtype === 'short'
            ? `\n\nCâu ${nextNum} (Trả lời ngắn): Nội dung câu hỏi?\nĐáp án: \nGiải thích: `
            : `\n\nCâu ${nextNum}: Nội dung câu hỏi?\nA. Phương án A\nB. Phương án B\nC. Phương án C\nD. Phương án D\nĐáp án: A\nGiải thích: `;

      if (!getRawText().trim() && qs.length > 0) {
        onAppendQuestion(createEmptyQuestion(qtype));
      } else {
        insertAtCursor(rawTextarea, template.trimStart());
      }
    };

    toolsBox.append(
      h('p', { className: 'kv-up-tools-title' }, 'Công cụ Luyện tập'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestion('mcq') }, '+ Thêm câu trắc nghiệm'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestion('tf') }, '+ Thêm câu Đúng / Sai'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestion('short') }, '+ Thêm câu trả lời ngắn'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n\n## Phần mới: ') }, '+ Thêm phần'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\nE. Phương án thêm\nĐáp án: ') }, '+ Thêm đáp án'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\nGiải thích: ') }, '+ Thêm giải thích'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertTableSnippet(rawTextarea) }, '+ Bảng')
    );
    return;
  }

  toolsBox.append(
    h('p', { className: 'kv-up-tools-title' }, selectedKind === 'summary' ? 'Công cụ Tóm tắt' : 'Công cụ Lý thuyết'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n## ', '\n', 'Đề mục lớn') }, '+ Đề mục lớn'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n### ', '\n', 'Ý nhỏ') }, '+ Ý nhỏ'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n- ', '\n', 'Nội dung ý chính') }, '+ Gạch đầu dòng'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '**', '**', 'chữ nhấn mạnh') }, '+ In đậm'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '$', '$', '\\frac{a}{b}') }, '+ Công thức $...$'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n$$\n', '\n$$\n', 'E = mc^2') }, '+ Khối công thức $$'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertTableSnippet(rawTextarea) }, '+ Bảng'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n> ', '\n', 'Ghi chú cần nhớ') }, '+ Khung ghi nhớ'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => imgInput.click() }, '+ Chèn ảnh minh họa')
  );
}

export function batchJsonItemsForAi(items, maxChunkChars = 3600) {
  if (!Array.isArray(items) || !items.length) return [];
  const chunks = [];
  let batch = [];
  let batchLen = 2; // []

  for (const item of items) {
    const serialized = JSON.stringify(item);
    if (!serialized) continue;
    if (batch.length > 0 && batchLen + serialized.length + 1 > maxChunkChars) {
      chunks.push(JSON.stringify(batch));
      batch = [];
      batchLen = 2;
    }
    if (serialized.length > maxChunkChars) {
      chunks.push(JSON.stringify([item]).slice(0, maxChunkChars + 500));
    } else {
      batch.push(item);
      batchLen += serialized.length + 1;
    }
  }
  if (batch.length > 0) chunks.push(JSON.stringify(batch));
  return chunks;
}

/**
 * Nén văn bản thành bản đồ dòng khung xương (Skeleton Line Map) cho Quét nhanh (mode='scan'):
 * - Giữ nguyên 100% số lượng và chỉ số dòng (L1..Ln) để marker-applier cắt lại từ dòng gốc đầy đủ không mất 1 ký tự nào.
 * - Chỉ rút gọn phần giữa của các dòng quá dài (> 160 ký tự) không phải dòng đáp án hay dòng chứa nhiều phương án ngang.
 */
export function buildSkeletonTextForScan(rawChunk) {
  const lines = String(rawChunk || '').replace(/\r\n?/g, '\n').split('\n');
  const out = lines.map((ln) => {
    if (ln.length <= 160) return ln;
    const t = ln.trim();
    if (/^(?:đáp án|đa|key|chọn|kết quả|bảng\s+đáp\s+án)/i.test(t)) return ln;
    if (/[A-F][.)]\s+.+[B-F][.)]\s+/.test(t)) return ln;
    return `${ln.slice(0, 115)} ... ${ln.slice(-30)}`;
  });
  return out.join('\n');
}

function isQuizQuestionStartLine(line) {
  const t = String(line || '').trim();
  return (
    /^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*\d+(?:\])?\s*(?:\([^)]*\))?\s*[:.)\-]?/i.test(t) ||
    /^(?:\*\*|__)?\d{1,3}\s*[.)]\s+\S/.test(t)
  );
}

function isQuizSectionHeadingLine(line) {
  const t = String(line || '').trim();
  return /^(?:#{1,4}\s*)?(?:phần|part)\s+[IVX0-9]+\b/i.test(t);
}

function extractUnitQuestionNum(firstLine) {
  const t = String(firstLine || '').trim();
  const m =
    t.match(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*(\d+)/i) ||
    t.match(/^(?:\*\*|__)?(\d{1,3})\s*[.)]\s+\S/);
  return m ? Number(m[1]) : null;
}

/**
 * Chia đề thi thành các phần theo đúng ranh giới câu hỏi (tuyệt đối không cắt ngang giữa 1 câu)
 * và tách riêng khối bảng đáp án + lời giải chi tiết ở cuối đề để ghép lại chính xác.
 */
export function chunkQuizByQuestions(rawText, { mode = 'scan', maxChars = null, maxQuestions = null } = {}) {
  const clean = String(rawText || '').replace(/\r\n?/g, '\n').trim();
  if (!clean) {
    return {
      chunks: [],
      externalAnswerKey: null,
      externalExplainKey: null,
      hasExplicitKeyHeading: false,
      sourceUnitsByKey: new Map(),
    };
  }

  const allLines = clean.split('\n');
  const { contentLines, answerKey, explainKey, hasExplicitKeyHeading = false } = extractTrailingAnswerKey(allLines);
  const effectiveLines = contentLines.length ? contentLines : allLines;

  // Nhóm từng đơn vị câu hỏi (giữ kèm dòng tiêu đề PHẦN hiện hành khi sang phần mới; bỏ qua tiêu đề đầu đề trước Câu 1)
  const units = [];
  let activePartHeader = '';
  let activePartHint = null;
  let curUnitLines = [];
  let sawQuestionStart = false;

  const flushUnit = () => {
    if (curUnitLines.length) {
      const text = curUnitLines.join('\n').trim();
      const qNum = extractUnitQuestionNum(curUnitLines[0]);
      units.push({ partHeader: activePartHeader, partHint: activePartHint, qNum, text });
      curUnitLines = [];
    }
  };

  for (const ln of effectiveLines) {
    if (isQuizSectionHeadingLine(ln) && !isQuizQuestionStartLine(ln)) {
      flushUnit();
      activePartHeader = ln.trim();
      activePartHint = detectSectionPartHint(activePartHeader);
      continue;
    }
    if (isQuizQuestionStartLine(ln)) {
      sawQuestionStart = true;
      flushUnit();
      curUnitLines = [ln];
      continue;
    }
    if (sawQuestionStart && (ln.trim() || curUnitLines.length > 0)) {
      curUnitLines.push(ln);
    }
  }
  flushUnit();

  const limChars = maxChars || (mode === 'scan' ? 14000 : 3200);
  const limQuestions = maxQuestions || (mode === 'scan' ? 50 : 8);
  const limParts = mode === 'scan' ? 6 : 24;
  const sourceUnitsByKey = new Map();

  // Nếu không nhận diện được câu đánh số (vd văn bản chưa đánh số) -> fallback chunkText thông minh
  if (units.length === 0) {
    const joined = effectiveLines.join('\n').trim();
    const paraBlocks = joined
      .split(/\n{2,}/)
      .map((b) => b.trim())
      .filter(Boolean);
    paraBlocks.forEach((b, idx) => {
      const key = `src_${idx + 1}`;
      sourceUnitsByKey.set(key, {
        key,
        idx: idx + 1,
        qNum: extractUnitQuestionNum(b.split('\n')[0]) || idx + 1,
        partHint: null,
        rawText: b,
        evidence: extractQuestionAnswerEvidence(b),
      });
    });
    return {
      chunks: chunkText(joined, limChars, limParts),
      externalAnswerKey: answerKey,
      externalExplainKey: explainKey,
      hasExplicitKeyHeading,
      sourceUnitsByKey,
    };
  }

  const chunks = [];
  let curParts = [];
  let curChars = 0;
  let curQCount = 0;
  let curPartHeaderInChunk = '';

  const flushChunk = () => {
    if (!curParts.length) return;
    chunks.push(curParts.join('\n\n'));
    curParts = [];
    curChars = 0;
    curQCount = 0;
    curPartHeaderInChunk = '';
  };

  let globalUnitIdx = 0;
  for (const u of units) {
    globalUnitIdx += 1;
    const unitKey = `src_${globalUnitIdx}`;
    sourceUnitsByKey.set(unitKey, {
      key: unitKey,
      idx: globalUnitIdx,
      qNum: u.qNum,
      partHint: u.partHint,
      rawText: u.text,
      evidence: extractQuestionAnswerEvidence(u.text, { partHint: u.partHint }),
    });
    const unitPayload = mode === 'format' ? wrapQuestionEnvelope(u.text, { idx: globalUnitIdx, key: unitKey }) : u.text;
    const measuredLen = mode === 'scan' ? buildSkeletonTextForScan(u.text).length : unitPayload.length;
    const needsPartHeader = Boolean(u.partHeader && u.partHeader !== curPartHeaderInChunk);
    const addLen = measuredLen + (needsPartHeader ? u.partHeader.length + 2 : 0) + 2;

    if (curParts.length > 0 && (curQCount >= limQuestions || curChars + addLen > limChars)) {
      flushChunk();
    }
    if (u.partHeader && u.partHeader !== curPartHeaderInChunk) {
      curParts.push(u.partHeader);
      curChars += u.partHeader.length + 2;
      curPartHeaderInChunk = u.partHeader;
    }
    curParts.push(unitPayload);
    curChars += measuredLen + 2;
    curQCount += 1;
  }
  flushChunk();

  return {
    chunks: chunks.slice(0, limParts),
    externalAnswerKey: answerKey,
    externalExplainKey: explainKey,
    hasExplicitKeyHeading,
    sourceUnitsByKey,
  };
}

export async function runAiConvertChunks({
  sb,
  rawText,
  customChunks = null,
  selectedKind,
  selectedSubject,
  lessonTitle,
  aiMode = 'scan',
  externalAnswerKey: presetAnswerKey = null,
  externalExplainKey: presetExplainKey = null,
  abortCtrl,
  onProgress,
  onQuota,
}) {
  const hasCustom = Array.isArray(customChunks) && customChunks.length > 0;
  const raw = String(rawText || '').trim();
  const initialAnswerKey = mergeExternalKeyLookups(presetAnswerKey, null, { isExplain: false });
  const initialExplainKey = mergeExternalKeyLookups(presetExplainKey, null, { isExplain: true });
  if ((!hasCustom && !raw) || selectedKind === 'artifact') {
    return {
      okEntries: [],
      okResults: [],
      mode: aiMode,
      failed: [],
      missingAuth: false,
      truncatedChars: 0,
      aborted: false,
      externalAnswerKey: initialAnswerKey,
      externalExplainKey: initialExplainKey,
      hasExplicitKeyHeading: Boolean(presetAnswerKey),
      sourceUnitsByKey: new Map(),
    };
  }

  const mode = aiMode === 'format' ? 'format' : 'scan';
  const truncatedChars = hasCustom ? 0 : Math.max(0, raw.length - MAX_TOTAL_CHARS);
  const trimmed = truncatedChars > 0 ? raw.slice(0, MAX_TOTAL_CHARS) : raw;

  let chunks = [];
  let externalAnswerKey = initialAnswerKey;
  let externalExplainKey = initialExplainKey;
  let hasExplicitKeyHeading = Boolean(presetAnswerKey);
  let sourceUnitsByKey = new Map();

  if (hasCustom) {
    chunks = customChunks;
  } else if (selectedKind === 'quiz') {
    const split = chunkQuizByQuestions(trimmed, { mode });
    chunks = split.chunks;
    externalAnswerKey = mergeExternalKeyLookups(presetAnswerKey, split.externalAnswerKey, { isExplain: false });
    externalExplainKey = mergeExternalKeyLookups(presetExplainKey, split.externalExplainKey, { isExplain: true });
    hasExplicitKeyHeading = Boolean(split.hasExplicitKeyHeading || presetAnswerKey);
    sourceUnitsByKey = split.sourceUnitsByKey || new Map();
  } else {
    const maxChunk = mode === 'scan' ? 12000 : 4500;
    const maxParts = mode === 'scan' ? 5 : 12;
    chunks = chunkText(trimmed, maxChunk, maxParts);
  }

  if (!chunks.length) {
    return {
      okEntries: [],
      okResults: [],
      mode,
      failed: [],
      missingAuth: false,
      truncatedChars,
      aborted: false,
      externalAnswerKey,
      externalExplainKey,
      hasExplicitKeyHeading,
      sourceUnitsByKey,
    };
  }

  let token = '';
  try {
    const { data: sessData } = await sb.auth.getSession();
    token = sessData?.session?.access_token || '';
  } catch (err) {
    console.warn('[KV_AI] Không đọc được phiên đăng nhập:', err?.message || err);
  }
  if (!token) {
    return {
      okEntries: [],
      okResults: [],
      mode,
      failed: [],
      missingAuth: true,
      truncatedChars,
      aborted: false,
      externalAnswerKey,
      externalExplainKey,
      hasExplicitKeyHeading,
      sourceUnitsByKey,
    };
  }

  const entries = new Array(chunks.length).fill(null);
  const failed = [];
  let aborted = false;
  let consecutiveFailures = 0;

  const sleepWithAbort = (ms) =>
    new Promise((resolve) => {
      if (abortCtrl.signal.aborted) {
        resolve();
        return;
      }
      const onAbort = () => {
        clearTimeout(tid);
        resolve();
      };
      const tid = setTimeout(() => {
        abortCtrl.signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      abortCtrl.signal.addEventListener('abort', onAbort, { once: true });
    });

  for (let i = 0; i < chunks.length; i += 1) {
    if (abortCtrl.signal.aborted) {
      aborted = true;
      break;
    }
    if (i > 0) {
      await sleepWithAbort(250);
      if (abortCtrl.signal.aborted) {
        aborted = true;
        break;
      }
    }
    onProgress?.(i + 1, chunks.length, Math.round(((i + 0.35) / chunks.length) * 100), {
      index: i,
      total: chunks.length,
      status: 'active',
    });

    const chunkStr = chunks[i];
    const payloadText = mode === 'scan' ? buildSkeletonTextForScan(chunkStr) : chunkStr;
    let chunkOk = false;
    let hardStop = false;
    let lastCode = 'ai_failed';
    let lastErr = null;

    // Tự thử lại tối đa 1 lần cho lỗi quá tải/timeout tạm thời (503/504) để không đánh rơi 1 phần giữa chừng
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) {
        await sleepWithAbort(1200);
        if (abortCtrl.signal.aborted) {
          aborted = true;
          hardStop = true;
          break;
        }
      }
      try {
        const reqBody = {
          kind: selectedKind,
          mode,
          text: payloadText,
          part: { index: i + 1, total: chunks.length },
          context: {
            subject: selectedSubject?.name || '',
            grade: selectedSubject?.grade_id || undefined,
            lesson: lessonTitle || undefined,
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
        if (!res.ok) {
          lastCode =
            resp?.error ||
            (res.status === 429
              ? 'quota_ai_reached'
              : res.status === 401
                ? 'unauthorized'
                : res.status === 403
                  ? 'banned'
                  : res.status === 503
                    ? 'ai_overloaded'
                    : res.status === 504
                      ? 'timeout'
                      : 'ai_failed');
          lastErr = new Error(lastCode);
          if (
            res.status === 401 ||
            res.status === 403 ||
            res.status === 429 ||
            lastCode === 'quota_ai_reached' ||
            lastCode === 'unauthorized' ||
            lastCode === 'banned'
          ) {
            hardStop = true;
            break;
          }
          if (attempt === 0 && (res.status === 503 || res.status === 504 || lastCode === 'ai_overloaded' || lastCode === 'timeout')) {
            continue;
          }
          break;
        }
        chunkOk = true;
        consecutiveFailures = 0;
        entries[i] = {
          chunkIndex: i,
          result: resp.result,
          mode: resp.mode || mode,
          // Luôn giữ dòng gốc đầy đủ (không bị rút gọn) để marker-applier tái dựng nguyên văn 100%
          lines: chunkStr.replace(/\r\n?/g, '\n').split('\n'),
          model: resp.model || '',
        };
        if (resp.quota) onQuota?.(resp.quota);
        break;
      } catch (err) {
        if (abortCtrl.signal.aborted) {
          aborted = true;
          hardStop = true;
          break;
        }
        if (/failed to fetch|networkerror|load failed/i.test(String(err?.message || ''))) {
          console.warn(`[KV_AI] Lỗi kết nối /api/convert (phần ${i + 1}/${chunks.length}, lần ${attempt + 1}):`, err?.message || err);
          lastCode = 'ai_network_error';
          lastErr = new Error('ai_network_error');
        } else {
          lastErr = err;
        }
        if (attempt === 0) continue;
      }
    }

    if (!chunkOk && !aborted) {
      onProgress?.(i + 1, chunks.length, Math.round(((i + 1) / chunks.length) * 100), {
        index: i,
        total: chunks.length,
        status: 'error',
      });
      failed.push(translateError(lastErr || new Error(lastCode)));
      consecutiveFailures += 1;
      if (hardStop || consecutiveFailures >= 2) break;
    }
    if (hardStop || aborted) break;
    if (chunkOk) {
      onProgress?.(i + 1, chunks.length, Math.round(((i + 1) / chunks.length) * 100), {
        index: i,
        total: chunks.length,
        status: 'done',
      });
    }
  }

  const okEntries = entries.filter(Boolean);
  const resolvedMode = okEntries.length > 0 && okEntries.every((e) => e.mode === 'format') ? 'format' : mode;
  return {
    okEntries,
    okResults: okEntries.map((e) => e.result),
    mode: resolvedMode,
    failed,
    missingAuth: false,
    truncatedChars,
    aborted,
    externalAnswerKey,
    externalExplainKey,
    hasExplicitKeyHeading,
    sourceUnitsByKey,
  };
}
