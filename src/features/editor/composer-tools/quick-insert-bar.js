// src/features/editor/composer-tools/quick-insert-bar.js — Thanh chèn nhanh Markdown/Quiz/HTML & tùy chọn phạm vi đăng bài.
import { resolveSchoolPostingAccess } from '../contribution-helpers.js';
import { createEmptyQuestion } from '../quiz-builder.js';
import { insertAtCursor } from '../editor-helpers.js';
import { h, clearEl } from '../../../ui/dom.js';

export const TABLE_SNIPPET_TEMPLATE =
  '\n\n| Cột 1 | Cột 2 | Cột 3 |\n| --- | --- | --- |\n| Ô 1 | Ô 2 | Ô 3 |\n| Ô 4 | Ô 5 | Ô 6 |\n\n';

export function insertTableSnippet(textarea) {
  insertAtCursor(textarea, TABLE_SNIPPET_TEMPLATE);
}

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

function buildToolBtn(label, onClick) {
  return h('button', { type: 'button', className: 'kv-up-tool-btn', onClick }, label);
}

function renderArtifactTools(toolsBox, { rawTextarea, getTitle }) {
  toolsBox.append(
    h('p', { className: 'kv-up-tools-title' }, 'Công cụ HTML'),
    buildToolBtn('+ Chèn khung mẫu HTML', () =>
      insertAtCursor(
        rawTextarea,
        `<div style="padding:16px;font-family:sans-serif">\n  <h2>${getTitle() || 'Mô phỏng tương tác'}</h2>\n  <p>Nhập nội dung HTML của bạn tại đây...</p>\n</div>`
      )
    )
  );
}

function renderQuizTools(toolsBox, { rawTextarea, imgInput, getRawText, getQuestions, onAppendQuestion }) {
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
    buildToolBtn('+ Thêm câu trắc nghiệm', () => appendQuestion('mcq')),
    buildToolBtn('+ Thêm câu Đúng / Sai', () => appendQuestion('tf')),
    buildToolBtn('+ Thêm câu trả lời ngắn', () => appendQuestion('short')),
    buildToolBtn('+ Thêm phần', () => insertAtCursor(rawTextarea, '\n\n## Phần mới: ')),
    buildToolBtn('+ Thêm đáp án', () => insertAtCursor(rawTextarea, '\nE. Phương án thêm\nĐáp án: ')),
    buildToolBtn('+ Thêm giải thích', () => insertAtCursor(rawTextarea, '\nGiải thích: ')),
    buildToolBtn('+ Bảng', () => insertTableSnippet(rawTextarea)),
    ...(imgInput ? [buildToolBtn('+ Chèn ảnh minh họa', () => imgInput.click())] : [])
  );
}

export function renderComposerTools(
  toolsBox,
  { selectedKind, rawTextarea, imgInput, getTitle, getRawText, getQuestions, onAppendQuestion }
) {
  clearEl(toolsBox);

  if (selectedKind === 'artifact') {
    renderArtifactTools(toolsBox, { rawTextarea, getTitle });
    return;
  }

  if (selectedKind === 'quiz') {
    renderQuizTools(toolsBox, { rawTextarea, imgInput, getRawText, getQuestions, onAppendQuestion });
    return;
  }

  toolsBox.append(
    h('p', { className: 'kv-up-tools-title' }, selectedKind === 'summary' ? 'Công cụ Tóm tắt' : 'Công cụ Lý thuyết'),
    buildToolBtn('+ Đề mục lớn', () => insertAtCursor(rawTextarea, '\n## ', '\n', 'Đề mục lớn')),
    buildToolBtn('+ Ý nhỏ', () => insertAtCursor(rawTextarea, '\n### ', '\n', 'Ý nhỏ')),
    buildToolBtn('+ Gạch đầu dòng', () => insertAtCursor(rawTextarea, '\n- ', '\n', 'Nội dung ý chính')),
    buildToolBtn('+ In đậm', () => insertAtCursor(rawTextarea, '**', '**', 'chữ nhấn mạnh')),
    buildToolBtn('+ Công thức $...$', () => insertAtCursor(rawTextarea, '$', '$', '\\frac{a}{b}')),
    buildToolBtn('+ Khối công thức $$', () => insertAtCursor(rawTextarea, '\n$$\n', '\n$$\n', 'E = mc^2')),
    buildToolBtn('+ Bảng', () => insertTableSnippet(rawTextarea)),
    buildToolBtn('+ Khung ghi nhớ', () => insertAtCursor(rawTextarea, '\n> ', '\n', 'Ghi chú cần nhớ')),
    buildToolBtn('+ Chèn ảnh minh họa', () => imgInput.click())
  );
}
