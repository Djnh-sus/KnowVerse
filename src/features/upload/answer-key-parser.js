// src/features/upload/answer-key-parser.js — Facade mỏng xuất toàn bộ API bộ đọc đáp án (tách ruột vào ./answer-key/*).
import { parseAnswerKeyCore } from './answer-key/prose-core.js';
import {
  extractAnswerKeyFromFullExam,
  mergeFullExamIntoAnswerKeyResult,
} from './answer-key/full-exam-extractor.js';
import {
  extractStructuredAnswerDocx,
  extractTablesFromXlsx,
  extractStructuredAnswerHtml,
  parseJsonAnswerKey,
} from './answer-key/extractors.js';

export {
  ANSWER_KEY_HEADING_RE,
  isAnswerKeyHeadingLine,
  isPlaceholderKeyValue,
  stripCognitiveTags,
  normalizeShortAnswerValue,
} from './answer-key/key-set.js';
export {
  extractStructuredAnswerDocx,
  extractTablesFromXlsx,
  extractStructuredAnswerHtml,
} from './answer-key/extractors.js';
export { mergeAnswerKeyIntoQuestions } from './answer-key/merger.js';

/**
 * Phiên bản đồng bộ dùng nội bộ cho `extractTrailingAnswerKey` trong `structure-scanner.js`.
 */
export function parseAnswerKeySync({ lines = [], tables = [], standalone = false, preferredCode = null } = {}) {
  return parseAnswerKeyCore({ lines, tables, standalone, preferredCode });
}

/**
 * Phân tích bảng đáp án / phần đáp án cuối tệp hoặc từ tệp đáp án riêng (.docx, .xlsx, .html, .txt, .md, .json).
 */
export async function parseAnswerKeyInput({
  file = null,
  lines = null,
  tables = null,
  standalone = false,
  preferredCode = null,
} = {}) {
  let effLines = Array.isArray(lines) ? lines : [];
  let effTables = Array.isArray(tables) ? tables : [];
  let effStandalone = Boolean(standalone);

  if (file) {
    effStandalone = true;
    const name = String(file.name || '').toLowerCase();
    const ext = name.includes('.') ? name.split('.').pop() : '';

    if (ext === 'docx') {
      const extracted = await extractStructuredAnswerDocx(await file.arrayBuffer());
      effLines = extracted.lines;
      effTables = extracted.tables;
    } else if (ext === 'xlsx') {
      const extracted = await extractTablesFromXlsx(await file.arrayBuffer());
      effLines = extracted.lines;
      effTables = extracted.tables;
    } else if (ext === 'html' || ext === 'htm') {
      const extracted = extractStructuredAnswerHtml(await file.text());
      effLines = extracted.lines;
      effTables = extracted.tables;
    } else if (ext === 'json') {
      const raw = await file.text();
      const jsonRes = parseJsonAnswerKey(raw, preferredCode);
      if (jsonRes) return jsonRes;
      effLines = raw.replace(/\r\n?/g, '\n').split('\n');
    } else {
      const raw = await file.text();
      const jsonTry = raw.trim().startsWith('{') || raw.trim().startsWith('[') ? parseJsonAnswerKey(raw, preferredCode) : null;
      if (jsonTry?.matched) return jsonTry;
      effLines = raw.replace(/\r\n?/g, '\n').split('\n');
    }
  }

  const baseResult = parseAnswerKeyCore({
    lines: effLines,
    tables: effTables,
    standalone: effStandalone,
    preferredCode,
  });

  if (effStandalone && (!baseResult.codes || baseResult.codes.length < 2)) {
    const fullExamRes = await extractAnswerKeyFromFullExam({
      file,
      lines: file ? null : effLines,
      tables: file ? null : effTables,
    });
    if (fullExamRes) {
      return mergeFullExamIntoAnswerKeyResult(baseResult, fullExamRes);
    }
  }

  return baseResult;
}
