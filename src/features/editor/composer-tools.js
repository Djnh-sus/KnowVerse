// src/features/editor/composer-tools.js — Bộ nút chèn nhanh, phạm vi hiển thị & gọi AI convert theo chunk.
import { translateError } from '../../app/errors.js';
import { resolveSchoolPostingAccess } from './contribution-helpers.js';
import { createEmptyQuestion } from './quiz-builder.js';
import { chunkText, MAX_TOTAL_CHARS } from '../upload/file-extract.js';
import { insertAtCursor } from './editor-helpers.js';
import { h, clearEl } from '../../ui/dom.js';

export function resolveComposerScopeOptions(me, selectedSubject, curScope, has05b) {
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
      h('p', { className: 'kv-up-tools-title' }, 'Công cụ Tự luyện'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestion('mcq') }, '+ Thêm câu trắc nghiệm'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestion('tf') }, '+ Thêm câu Đúng / Sai'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => appendQuestion('short') }, '+ Thêm câu trả lời ngắn'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n\n## Phần mới: ') }, '+ Thêm phần'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\nE. Phương án thêm\nĐáp án: ') }, '+ Thêm đáp án'),
      h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\nGiải thích: ') }, '+ Thêm giải thích')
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
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => insertAtCursor(rawTextarea, '\n> ', '\n', 'Ghi chú cần nhớ') }, '+ Khung ghi nhớ'),
    h('button', { type: 'button', className: 'kv-up-tool-btn', onClick: () => imgInput.click() }, '+ Chèn ảnh minh họa')
  );
}

export function batchJsonItemsForAi(items, maxChunkChars = 7500) {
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

export async function runAiConvertChunks({
  sb,
  rawText,
  customChunks = null,
  selectedKind,
  selectedSubject,
  lessonTitle,
  aiMode = 'scan',
  abortCtrl,
  onProgress,
  onQuota,
}) {
  const hasCustom = Array.isArray(customChunks) && customChunks.length > 0;
  const raw = String(rawText || '').trim();
  if ((!hasCustom && !raw) || selectedKind === 'artifact') {
    return { okEntries: [], okResults: [], mode: aiMode, failed: [], missingAuth: false, truncatedChars: 0, aborted: false };
  }

  const mode = aiMode === 'format' ? 'format' : 'scan';
  const truncatedChars = hasCustom ? 0 : Math.max(0, raw.length - MAX_TOTAL_CHARS);
  const trimmed = truncatedChars > 0 ? raw.slice(0, MAX_TOTAL_CHARS) : raw;
  const maxChunk = mode === 'scan' ? 12000 : 8000;
  const chunks = hasCustom ? customChunks : chunkText(trimmed, maxChunk);
  if (!chunks.length) {
    return { okEntries: [], okResults: [], mode, failed: [], missingAuth: false, truncatedChars, aborted: false };
  }

  const { data: sessData } = await sb.auth.getSession();
  const token = sessData?.session?.access_token;
  if (!token) {
    return { okEntries: [], okResults: [], mode, failed: [], missingAuth: true, truncatedChars, aborted: false };
  }

  const entries = new Array(chunks.length).fill(null);
  const failed = [];
  let aborted = false;

  for (let i = 0; i < chunks.length; i += 1) {
    if (abortCtrl.signal.aborted) {
      aborted = true;
      break;
    }
    onProgress?.(i + 1, chunks.length, Math.round(((i + 0.35) / chunks.length) * 100));
    try {
      const chunkStr = chunks[i];
      const reqBody = {
        kind: selectedKind,
        mode,
        text: chunkStr,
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
        const code =
          resp?.error ||
          (res.status === 429
            ? 'quota_ai_reached'
            : res.status === 401
              ? 'unauthorized'
              : res.status === 403
                ? 'banned'
                : res.status === 504
                  ? 'timeout'
                  : 'ai_failed');
        failed.push(translateError(new Error(code)));
        // Dừng ngay vòng lặp chunk khi hết lượt / phiên lỗi / tài khoản bị khóa
        if (res.status === 401 || res.status === 403 || res.status === 429 || code === 'quota_ai_reached' || code === 'unauthorized' || code === 'banned') {
          break;
        }
        continue;
      }
      entries[i] = {
        result: resp.result,
        mode: resp.mode || mode,
        lines: chunkStr.replace(/\r\n?/g, '\n').split('\n'),
        model: resp.model || '',
      };
      if (resp.quota) onQuota?.(resp.quota);
    } catch (err) {
      if (abortCtrl.signal.aborted) {
        aborted = true;
        break;
      }
      failed.push(translateError(err));
    }
    onProgress?.(i + 1, chunks.length, Math.round(((i + 1) / chunks.length) * 100));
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
  };
}
