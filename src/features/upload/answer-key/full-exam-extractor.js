// src/features/upload/answer-key/full-exam-extractor.js — Trích đáp án & lời giải từ tệp đề đầy đủ có đáp án (.docx/.html/.txt/.md).
import { extractPlainText } from '../../editor/doc.js';
import { docToMarkdown } from '../../editor/markdown-bridge.js';
import { extractFromFile } from '../file-extract.js';
import { scanRawQuizDeterministically } from '../scanner/deterministic-scan.js';
import { LETTERS } from '../shared/quiz-tokens.js';
import { createEmptyKeySet, encodeTfVals } from './key-set.js';

const FULL_EXAM_SUPPORTED_EXTS = new Set(['docx', 'html', 'htm', 'txt', 'md']);

function extractRawAnswerFromQuestion(q) {
  if (!q) return '';
  if (q.qtype === 'mcq' && Number.isInteger(q.answer?.index)) {
    return LETTERS[q.answer.index] || '';
  }
  if (q.qtype === 'tf' && Array.isArray(q.answer?.values)) {
    return encodeTfVals(q.answer.values);
  }
  if (q.qtype === 'short' && Array.isArray(q.answer?.accepted)) {
    const valid = q.answer.accepted.map((s) => String(s || '').trim()).filter(Boolean);
    return valid.join(' | ');
  }
  return '';
}

function isCompleteTfEncoded(val) {
  return typeof val === 'string' && /^[ĐS]{4}$/.test(val.trim());
}

function populateKeySetFromQuestions(questions) {
  const keySet = createEmptyKeySet();
  const partOrdinals = { mcq: 0, tf: 0, short: 0 };
  let answeredCount = 0;

  for (let i = 0; i < questions.length; i += 1) {
    const q = questions[i];
    const part = q?.qtype === 'tf' || q?.qtype === 'short' ? q.qtype : 'mcq';
    partOrdinals[part] += 1;
    const rawAns = extractRawAnswerFromQuestion(q);
    const expMd = q?.explain ? docToMarkdown(q.explain).trim() : '';
    const stemText = extractPlainText(q?.content, 600);
    const qNum = Number.isInteger(q?.sourceQNum) && q.sourceQNum > 0 ? q.sourceQNum : partOrdinals[part];

    if (rawAns) {
      answeredCount += 1;
      keySet.recordAnswer(part, qNum, rawAns, { overwrite: true });
      if (partOrdinals[part] !== qNum) {
        keySet.recordAnswer(part, partOrdinals[part], rawAns, { overwrite: false });
      }
    }
    if (expMd) {
      keySet.recordExplain(part, qNum, expMd);
      if (partOrdinals[part] !== qNum) {
        if (!keySet.explainByPart.get(part)?.has(partOrdinals[part])) {
          keySet.recordExplain(part, partOrdinals[part], expMd);
        }
      }
    }
    if (rawAns || expMd) {
      keySet.recordStemEntry(part, { qNum, rawAnswer: rawAns, explain: expMd, stemText });
    }
  }

  return { keySet, scannedCount: questions.length, answeredCount };
}

/**
 * Đọc tệp đáp án như một đề đầy đủ có đáp án (giữ nguyên tô màu, bôi sáng, gạch chân, nhãn Đúng/Sai và công thức).
 */
export async function extractAnswerKeyFromFullExam({ file = null, lines = null, tables = null } = {}) {
  try {
    let questions = [];
    if (file) {
      const name = String(file.name || '').toLowerCase();
      const ext = name.includes('.') ? name.split('.').pop() : '';
      if (!FULL_EXAM_SUPPORTED_EXTS.has(ext)) return null;

      const extracted = await extractFromFile(file, 'quiz');
      if (extracted?.mode === 'direct_quiz' && Array.isArray(extracted.questions)) {
        questions = extracted.questions;
      } else if (extracted?.text) {
        const scanned = scanRawQuizDeterministically(extracted.text, { tables: extracted.tables || [] });
        questions = scanned.questions || [];
      }
    } else if (Array.isArray(lines) && lines.length >= 3) {
      const scanned = scanRawQuizDeterministically(lines.join('\n'), { tables: Array.isArray(tables) ? tables : [] });
      questions = scanned.questions || [];
    }

    if (!questions.length) return null;
    const res = populateKeySetFromQuestions(questions);
    if (res.answeredCount <= 0 && res.keySet.explains.size <= 0) return null;
    return res;
  } catch {
    return null;
  }
}

/**
 * Hợp nhất kết quả trích xuất từ tệp đề đầy đủ vào kết quả bộ đọc bảng đáp án (chỉ áp dụng cho tệp đơn mã đề).
 */
export function mergeFullExamIntoAnswerKeyResult(baseResult, fullExamResult) {
  if (!fullExamResult?.keySet) return baseResult;
  if (!baseResult) {
    const ks = fullExamResult.keySet;
    return {
      matched: ks.count > 0 || ks.explains.size > 0,
      codes: [],
      selectedCode: null,
      byCode: { default: ks },
      activeKey: ks,
      bodyCutoffLine: 0,
      hasExplicitHeading: false,
      warnings: [],
    };
  }

  // Tệp nhiều mã đề (101/102/103...) giữ nguyên bảng tách theo mã đề
  if (Array.isArray(baseResult.codes) && baseResult.codes.length >= 2) {
    return baseResult;
  }

  const target = baseResult.activeKey || createEmptyKeySet();
  const src = fullExamResult.keySet;

  // Bổ sung đáp án từ đề đầy đủ (ưu tiên ghi đè khi bản gốc thiếu hoặc Đúng/Sai bị khuyết '?')
  for (const [k, val] of src.answers.entries()) {
    const [part, qnStr] = k.split(':');
    const qNum = Number(qnStr);
    const effPart = part === 'any' ? null : part;
    const existing = effPart ? target.byPart.get(effPart)?.get(qNum) : target.answers.get(k);
    const shouldOverwrite =
      !existing || (effPart === 'tf' && isCompleteTfEncoded(val) && !isCompleteTfEncoded(existing));
    if (shouldOverwrite) {
      target.recordAnswer(effPart, qNum, val, { overwrite: true });
    }
  }

  // Chỉ bổ sung lời giải thực sự từ đề đầy đủ khi chưa có lời giải
  for (const [k, exp] of src.explains.entries()) {
    const [part, qnStr] = k.split(':');
    const qNum = Number(qnStr);
    const effPart = part === 'any' ? null : part;
    if (!target.explains.has(k)) {
      target.recordExplain(effPart, qNum, exp);
    }
  }

  // Sao chép chỉ mục đối chiếu theo nội dung câu hỏi
  for (const part of ['mcq', 'tf', 'short']) {
    const list = src.orderedByPart?.get(part) || [];
    for (const entry of list) {
      target.orderedByPart.get(part).push(entry);
      if (entry.stemKey && entry.stemKey.length >= 6) {
        const mapKey = `${part}:${entry.stemKey}`;
        if (!target.byStem.has(mapKey)) target.byStem.set(mapKey, []);
        target.byStem.get(mapKey).push(entry);
      }
    }
  }

  return {
    ...baseResult,
    activeKey: target,
    byCode: { ...baseResult.byCode, default: target },
    matched: target.count > 0 || target.explains.size > 0,
  };
}
