// src/features/editor/validator.js — Bộ kiểm tra dữ liệu bài viết & câu hỏi đồng bộ 100% luật server (API_THAM_CHIEU §7).
import { sanitizeDoc } from './doc.js';

export function extractDocText(doc) {
  if (!doc || typeof doc !== 'object') return '';
  let out = '';
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'text' && typeof node.text === 'string') {
      out += node.text;
    } else if ((node.type === 'mathInline' || node.type === 'mathBlock') && node.attrs?.latex) {
      out += ` ${node.attrs.latex} `;
    } else if (node.type === 'image' && node.attrs?.path) {
      out += ' [ảnh] ';
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) walk(child);
    }
  };
  walk(doc);
  return out.trim();
}

export function validateContributionDraft({ kind, title, body, questions = [] }) {
  const items = [];
  const invalidQuestionKeys = new Set();

  const cleanTitle = String(title || '').trim();
  if (!cleanTitle) {
    items.push({ severity: 'error', code: 'title_required', message: 'Tiêu đề bài không được để trống.' });
  } else if (cleanTitle.length > 200) {
    items.push({ severity: 'error', code: 'title_too_long', message: 'Tiêu đề tối đa 200 ký tự.' });
  }

  if (kind === 'knowledge' || kind === 'summary') {
    const clean = sanitizeDoc(body);
    const plain = extractDocText(clean);
    if (!plain) {
      items.push({
        severity: 'error',
        code: 'empty_body',
        message: 'Nội dung bài chưa có văn bản, công thức hoặc hình ảnh nào.',
      });
    } else if (plain.length < 15) {
      items.push({
        severity: 'warning',
        code: 'short_body',
        message: 'Nội dung còn khá ngắn, bạn nên bổ sung thêm ý chính.',
      });
    }
  } else if (kind === 'artifact') {
    const html = typeof body?.html === 'string' ? body.html.trim() : '';
    if (!html) {
      items.push({ severity: 'error', code: 'empty_artifact', message: 'Cần dán hoặc chọn tệp HTML trước khi gửi.' });
    } else if (html.length > 200000) {
      items.push({
        severity: 'error',
        code: 'artifact_too_large',
        message: 'File HTML vượt quá giới hạn 200.000 ký tự.',
      });
    }
  } else if (kind === 'quiz') {
    if (!Array.isArray(questions) || questions.length === 0) {
      items.push({ severity: 'error', code: 'no_questions', message: 'Bộ đề cần ít nhất 1 câu hỏi.' });
    } else if (questions.length > 200) {
      items.push({ severity: 'error', code: 'too_many_questions', message: 'Tối đa 200 câu hỏi cho một bộ đề.' });
    } else {
      questions.forEach((q, idx) => {
        const label = `Câu ${idx + 1}`;
        const qKey = q.question_key || `q-${idx + 1}`;
        const markErr = (code, message) => {
          invalidQuestionKeys.add(qKey);
          items.push({ severity: 'error', code, message: `${label}: ${message}`, question_key: qKey });
        };

        const stemText = extractDocText(sanitizeDoc(q.content));
        if (!stemText) {
          markErr('empty_stem', 'Chưa nhập đề bài.');
        }

        if (q.qtype === 'mcq') {
          const opts = Array.isArray(q.options) ? q.options : [];
          if (opts.length < 2 || opts.length > 6) {
            markErr('bad_options_count', 'Trắc nghiệm cần từ 2 đến 6 phương án.');
          }
          const hasBlankOpt = opts.some((o) => {
            if (typeof o === 'string') return !o.trim();
            return !extractDocText(sanitizeDoc(o));
          });
          if (hasBlankOpt) {
            markErr('empty_option', 'Có phương án đang để trống.');
          }
          const ansIdx = q.answer?.index;
          if (!Number.isInteger(ansIdx) || ansIdx < 0 || ansIdx >= opts.length) {
            markErr('missing_answer', 'Chưa chọn đáp án đúng.');
          }
        } else if (q.qtype === 'tf') {
          const opts = Array.isArray(q.options) ? q.options : [];
          if (opts.length !== 4) {
            markErr('bad_tf_options', 'Câu Đúng/Sai phải có đúng 4 ý.');
          } else if (opts.some((o) => (typeof o === 'string' ? !o.trim() : !extractDocText(sanitizeDoc(o))))) {
            markErr('empty_tf_option', 'Cần điền đủ nội dung cả 4 ý.');
          }
          const vals = q.answer?.values;
          if (!Array.isArray(vals) || vals.length !== 4 || vals.some((v) => typeof v !== 'boolean')) {
            markErr('missing_tf_answer', 'Cần chọn Đúng hoặc Sai cho đủ cả 4 ý.');
          }
        } else if (q.qtype === 'short') {
          const accepted = Array.isArray(q.answer?.accepted)
            ? q.answer.accepted.map((s) => String(s || '').trim()).filter(Boolean)
            : [];
          if (!accepted.length) {
            markErr('missing_short_answer', 'Cần nhập ít nhất 1 đáp án chấp nhận.');
          }
        } else {
          markErr('bad_qtype', 'Loại câu hỏi không hợp lệ.');
        }

        if (q.explain && !extractDocText(sanitizeDoc(q.explain))) {
          // Không có giải thích thì chỉ nhắc nhẹ nếu cần, không báo lỗi
        }
      });

      const sessionCount = Number(body?.session_question_count);
      if (Number.isFinite(sessionCount) && sessionCount > questions.length) {
        items.push({
          severity: 'error',
          code: 'session_count_exceeds_total',
          message: `Số câu mỗi lượt làm (${sessionCount}) không được lớn hơn tổng số câu (${questions.length}).`,
        });
      }
    }
  }

  const hasErrors = items.some((it) => it.severity === 'error');
  return { items, hasErrors, invalidQuestionKeys };
}
