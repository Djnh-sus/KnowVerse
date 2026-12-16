// api/_convert/sanitizers.js — Làm sạch và kiểm tra kết quả JSON từ Gemini cho chế độ scan và format.
import {
  MAX_STR_LEN,
  MAX_MARKDOWN_LEN,
  MAX_BLOCKS,
  MAX_QUESTIONS,
  MAX_SECTIONS,
  ALLOWED_SECTION_ROLES,
  clipStr,
  clampLine,
} from './constants.js';

export function sanitizeRuns(runs) {
  if (!Array.isArray(runs)) return [];
  const out = [];
  for (const r of runs.slice(0, 200)) {
    if (!r || typeof r !== 'object') continue;
    if (r.t === 'math') {
      const v = clipStr(r.v, 2000).trim();
      if (v) out.push({ t: 'math', v });
    } else if (r.t === 'text') {
      const v = clipStr(r.v, MAX_STR_LEN);
      if (!v) continue;
      const item = { t: 'text', v };
      if (r.b === true) item.b = true;
      if (r.i === true) item.i = true;
      if (r.u === true) item.u = true;
      if (r.c === true) item.c = true;
      out.push(item);
    }
  }
  return out;
}

export function sanitizeFlatText(val, maxLen = MAX_STR_LEN) {
  return String(val ?? '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
    .slice(0, maxLen)
    .trim();
}

function isPlausibleExpRange(token, qtype, lineCount) {
  const s = String(token || '').trim();
  const m = s.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) return false;
  const a = Number(m[1]);
  const b = Number(m[2] || m[1]);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 1 || b < 1) return false;
  // Phòng thủ cho câu trả lời ngắn có chứa '|' và bị thiếu cột 5 (expSpec):
  // nếu token cuối vượt ngoài lineCount thì đó là một phần đáp án chứ không phải số dòng giải thích.
  if (qtype === 'short' && Number.isInteger(lineCount) && lineCount > 0 && (a > lineCount || b > lineCount)) {
    return false;
  }
  return true;
}

export function splitCompactQuestionRow(rawRow, lineCount = null) {
  const parts = String(rawRow || '').split('|');
  if (parts.length < 2) return null;
  const qtype = String(parts[0] || '').trim().toLowerCase();
  const stemSpec = parts[1] || '';
  const optSpec = parts.length >= 3 ? parts[2] || '' : '';
  let ansSpec = '';
  let expSpec = '';
  if (parts.length === 4) {
    ansSpec = parts[3] || '';
  } else if (parts.length >= 5) {
    const lastPart = parts[parts.length - 1] || '';
    const lastTrim = lastPart.trim();
    if (!lastTrim || isPlausibleExpRange(lastTrim, qtype, lineCount)) {
      expSpec = lastPart;
      ansSpec = parts.slice(3, -1).join('|');
    } else {
      // Thiếu cột 5 (expSpec) khi đáp án chứa ký tự '|' -> gộp toàn bộ phần đuôi vào ansSpec.
      expSpec = '';
      ansSpec = parts.slice(3).join('|');
    }
  }
  return { qtype, stemSpec, optSpec, ansSpec, expSpec };
}

export function sanitizeKnowledgeResult(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = clipStr(raw.title || '', 200).trim();

  // Định dạng mới phẳng: { title, markdown } (nhỏ gọn hơn 70%, web parse qua markdownToDoc + sanitizeDoc)
  if (typeof raw.markdown === 'string') {
    const markdown = sanitizeFlatText(raw.markdown, MAX_MARKDOWN_LEN);
    if (!markdown) return null;
    return { title, markdown };
  }

  // Fallback định dạng cũ: { title, blocks }
  if (!Array.isArray(raw.blocks)) return null;
  const blocks = [];

  for (const b of raw.blocks.slice(0, MAX_BLOCKS)) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'heading') {
      const level = b.level === 3 ? 3 : 2;
      const inline = sanitizeRuns(b.inline);
      if (inline.length) blocks.push({ type: 'heading', level, inline });
    } else if (b.type === 'paragraph' || b.type === 'quote') {
      const inline = sanitizeRuns(b.inline);
      if (inline.length) blocks.push({ type: b.type, inline });
    } else if (b.type === 'bullet_list' || b.type === 'ordered_list') {
      if (!Array.isArray(b.items)) continue;
      const items = b.items
        .slice(0, 100)
        .map((it) => sanitizeRuns(it))
        .filter((it) => it.length > 0);
      if (items.length) blocks.push({ type: b.type, items });
    } else if (b.type === 'code') {
      const text = clipStr(b.text || '', MAX_STR_LEN);
      if (text.trim()) blocks.push({ type: 'code', text });
    } else if (b.type === 'math_block') {
      const latex = clipStr(b.latex || '', 2000).trim();
      if (latex) blocks.push({ type: 'math_block', latex });
    } else if (b.type === 'rule') {
      blocks.push({ type: 'rule' });
    }
  }

  if (!blocks.length) return null;
  return { title, blocks };
}

export function sanitizeQuizResult(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.questions)) return null;
  const title = clipStr(raw.title || '', 200).trim();
  const questions = [];

  const cleanOption = (opt) => {
    if (typeof opt === 'string') return sanitizeFlatText(opt, 1500);
    if (Array.isArray(opt)) return sanitizeRuns(opt);
    return '';
  };
  const isValidOption = (opt) => (typeof opt === 'string' ? opt.length > 0 : Array.isArray(opt) && opt.length > 0);

  for (const q of raw.questions.slice(0, MAX_QUESTIONS)) {
    if (!q || typeof q !== 'object') continue;
    const qtype = ['mcq', 'tf', 'short'].includes(q.qtype) ? q.qtype : null;
    if (!qtype) continue;

    // Hỗ trợ định dạng mới phẳng (stem/options/explain là chuỗi Markdown+$LaTeX$) và fallback runs[] cũ
    const isFlatStem = typeof q.stem === 'string';
    const stem = isFlatStem ? sanitizeFlatText(q.stem, MAX_STR_LEN) : sanitizeRuns(q.stem);
    if (isFlatStem ? !stem : !stem.length) continue;

    let explain = null;
    if (typeof q.explain === 'string') {
      const cleanExp = sanitizeFlatText(q.explain, MAX_STR_LEN);
      explain = cleanExp || null;
    } else if (Array.isArray(q.explain)) {
      const explainRuns = sanitizeRuns(q.explain);
      explain = explainRuns.length ? explainRuns : null;
    }
    const questionKey = typeof q.question_key === 'string' && q.question_key.trim() ? clipStr(q.question_key, 80).trim() : undefined;
    let answerKnown = q.answer_known === true;

    if (qtype === 'mcq') {
      if (!Array.isArray(q.options)) continue;
      const options = q.options.slice(0, 6).map(cleanOption).filter(isValidOption);
      if (options.length < 2) continue;

      let answer = null;
      if (answerKnown && Number.isInteger(q.answer?.index) && q.answer.index >= 0 && q.answer.index < options.length) {
        answer = { index: q.answer.index };
      } else {
        answerKnown = false;
      }
      questions.push({
        ...(questionKey ? { question_key: questionKey } : {}),
        qtype: 'mcq',
        stem,
        options,
        answer,
        answer_known: answerKnown,
        explain,
      });
    } else if (qtype === 'tf') {
      if (!Array.isArray(q.options) || q.options.length !== 4) continue;
      const options = q.options.map(cleanOption);
      if (options.some((opt) => !isValidOption(opt))) continue;

      let answer = null;
      const vals = q.answer?.values;
      if (answerKnown && Array.isArray(vals) && vals.length === 4 && vals.every((v) => typeof v === 'boolean')) {
        answer = { values: vals };
      } else {
        answerKnown = false;
      }
      questions.push({
        ...(questionKey ? { question_key: questionKey } : {}),
        qtype: 'tf',
        stem,
        options,
        answer,
        answer_known: answerKnown,
        explain,
      });
    } else if (qtype === 'short') {
      let answer = null;
      const accepted = Array.isArray(q.answer?.accepted)
        ? q.answer.accepted.slice(0, 10).map((s) => clipStr(s, 300).trim()).filter(Boolean)
        : [];
      if (answerKnown && accepted.length > 0) {
        answer = { accepted };
      } else {
        answerKnown = false;
      }
      questions.push({
        ...(questionKey ? { question_key: questionKey } : {}),
        qtype: 'short',
        stem,
        options: null,
        answer,
        answer_known: answerKnown,
        explain,
      });
    }
  }

  if (!questions.length) return null;
  return { title, questions };
}

export function sanitizeScanDocResult(raw, lineCount) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sections)) return null;
  const title = clipStr(raw.title || '', 200).trim();
  const sections = [];

  for (const s of raw.sections.slice(0, MAX_SECTIONS)) {
    if (!s || typeof s !== 'object') continue;
    const role = ALLOWED_SECTION_ROLES.has(s.role) ? s.role : 'paragraph';
    const start = clampLine(s.start_line, lineCount);
    const end = clampLine(s.end_line ?? s.start_line, lineCount);
    if (!start || !end) continue;
    sections.push({
      start_line: Math.min(start, end),
      end_line: Math.max(start, end),
      role,
    });
  }

  if (!sections.length) return null;
  return { mode: 'scan', title, line_count: lineCount, sections };
}

function parseLineRangeToken(token, lineCount) {
  const s = String(token || '').trim();
  if (!s) return null;
  const m = s.match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) return null;
  const a = clampLine(Number(m[1]), lineCount);
  const b = clampLine(Number(m[2] || m[1]), lineCount);
  if (!a || !b) return null;
  return [Math.min(a, b), Math.max(a, b)];
}

function sanitizeCompactLineSpec(specStr, lineCount) {
  const s = String(specStr || '').trim();
  if (!s) return '';
  const nums = [];
  for (const part of s.split(',')) {
    const r = parseLineRangeToken(part, lineCount);
    if (!r) continue;
    nums.push(r[0] === r[1] ? String(r[0]) : `${r[0]}-${r[1]}`);
    if (nums.length >= 8) break;
  }
  return nums.join(',');
}

export function sanitizeScanQuizResult(raw, lineCount) {
  if (!raw || typeof raw !== 'object') return null;
  const title = clipStr(raw.title || '', 200).trim();

  // Định dạng mới siêu gọn: compact_questions = ["qtype|stemStart-stemEnd|optSpec|answer|expStart-expEnd"]
  if (Array.isArray(raw.compact_questions)) {
    const compactQuestions = [];
    for (const entry of raw.compact_questions.slice(0, MAX_QUESTIONS)) {
      if (typeof entry !== 'string') continue;
      const parsedRow = splitCompactQuestionRow(entry, lineCount);
      if (!parsedRow) continue;
      const { qtype, stemSpec, optSpec: rawOptSpec, ansSpec, expSpec } = parsedRow;
      if (!['mcq', 'tf', 'short'].includes(qtype)) continue;
      const stemRange = parseLineRangeToken(stemSpec, lineCount);
      if (!stemRange) continue;
      const optSpec = sanitizeCompactLineSpec(rawOptSpec, lineCount);
      const ansToken = clipStr(ansSpec, 120).trim();
      const expRange = parseLineRangeToken(expSpec, lineCount);
      const expStr = expRange ? `${expRange[0]}-${expRange[1]}` : '';
      compactQuestions.push(`${qtype}|${stemRange[0]}-${stemRange[1]}|${optSpec}|${ansToken}|${expStr}`);
    }

    const answerKey = Array.isArray(raw.answer_key)
      ? raw.answer_key
          .slice(0, MAX_QUESTIONS)
          .map((item) => {
            if (typeof item === 'string') return clipStr(item, 140).trim();
            if (item && typeof item === 'object' && item.q_num && item.answer) {
              return `${Number(item.q_num)}:${clipStr(item.answer, 120).trim()}`;
            }
            return '';
          })
          .filter(Boolean)
      : [];

    if (!compactQuestions.length) return null;
    return {
      mode: 'scan',
      format: 'compact',
      title,
      line_count: lineCount,
      compact_questions: compactQuestions,
      answer_key: answerKey,
    };
  }

  // Fallback định dạng object cũ nếu model trả về
  if (!Array.isArray(raw.questions)) return null;
  const questions = [];

  for (const q of raw.questions.slice(0, MAX_QUESTIONS)) {
    if (!q || typeof q !== 'object') continue;
    const qtype = ['mcq', 'tf', 'short'].includes(q.qtype) ? q.qtype : null;
    if (!qtype) continue;
    const stemStart = clampLine(q.stem_start, lineCount);
    const stemEnd = clampLine(q.stem_end ?? q.stem_start, lineCount);
    if (!stemStart || !stemEnd) continue;

    const expStart = q.explain_start != null ? clampLine(q.explain_start, lineCount) : null;
    const expEnd = expStart ? clampLine(q.explain_end ?? expStart, lineCount) : null;

    const options = Array.isArray(q.options)
      ? q.options
          .slice(0, 6)
          .map((opt) => {
            if (!opt || typeof opt !== 'object') return null;
            const ln = clampLine(opt.line, lineCount);
            const txt = clipStr(opt.text || '', 1500).trim();
            if (!ln && !txt) return null;
            return {
              label: clipStr(opt.label || '', 8).trim(),
              line: ln,
              text: txt || undefined,
              is_correct: opt.is_correct === true,
            };
          })
          .filter(Boolean)
      : [];

    const correctIndex =
      Number.isInteger(q.correct_index) && q.correct_index >= 0 && q.correct_index < 6 ? q.correct_index : null;

    const tfValues =
      Array.isArray(q.tf_values) && q.tf_values.length === 4
        ? q.tf_values.map((v) => {
            const up = String(v || '').trim().toUpperCase();
            if (up === 'T' || up === 'TRUE' || up === 'D' || up === 'Đ') return true;
            if (up === 'F' || up === 'FALSE' || up === 'S') return false;
            return null;
          })
        : null;

    const shortAnswers = Array.isArray(q.short_answers)
      ? q.short_answers.slice(0, 10).map((s) => clipStr(s, 300).trim()).filter(Boolean)
      : [];

    questions.push({
      qtype,
      stem_start: Math.min(stemStart, stemEnd),
      stem_end: Math.max(stemStart, stemEnd),
      options,
      correct_index: correctIndex,
      tf_values: tfValues,
      short_answers: shortAnswers,
      explain_start: expStart ? Math.min(expStart, expEnd || expStart) : null,
      explain_end: expStart ? Math.max(expStart, expEnd || expStart) : null,
    });
  }

  const answerKey = Array.isArray(raw.answer_key)
    ? raw.answer_key
        .slice(0, MAX_QUESTIONS)
        .map((k) => {
          const num = Number(k?.q_num);
          const ans = clipStr(k?.answer || '', 120).trim();
          if (!Number.isInteger(num) || num < 1 || !ans) return null;
          return { q_num: num, answer: ans };
        })
        .filter(Boolean)
    : [];

  if (!questions.length) return null;
  return { mode: 'scan', title, line_count: lineCount, questions, answer_key: answerKey };
}

export function sanitizeConvertOutput(parsed, effectiveMode, kind, lineCount) {
  return effectiveMode === 'scan'
    ? kind === 'quiz'
      ? sanitizeScanQuizResult(parsed, lineCount)
      : sanitizeScanDocResult(parsed, lineCount)
    : kind === 'quiz'
      ? sanitizeQuizResult(parsed)
      : sanitizeKnowledgeResult(parsed);
}
