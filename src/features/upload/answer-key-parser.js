// src/features/upload/answer-key-parser.js — Bộ đọc đáp án hợp nhất cho cả tách cuối tệp (standalone=false)
// lẫn nhập tệp đáp án riêng (standalone=true: .docx, .xlsx, .html, .txt, .md, .json).
// Hỗ trợ đủ 5 bố cục KHKT thực tế (bảng ngang nhiều dải, bảng dọc nhiều cặp cột, 3 kiểu bảng Đ/S vMerge/gridSpan/5x5,
// ma trận nhiều mã đề, và đáp án văn bản + Lời giải chi tiết).
import { markdownToDoc } from '../editor/markdown-bridge.js';
import { cleanHtmlToMarkdown } from './html-cleaner.js';
import { convertOmmlNodeToLatex } from './omml-to-latex.js';
import { decodeMathTypeOleToLatex } from './mtef-to-latex.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
const TF_LETTERS = ['a', 'b', 'c', 'd'];

const PLACEHOLDER_RE =
  /^(?:không\s*(?:có|rõ|biết|xác\s*định)?|chưa\s*(?:có|rõ|biết|xác\s*định|điền)(?:\s*đáp\s*án)?|không\s*có\s*đáp\s*án|n\/?a|none|null|nil|undefined|unknown|empty|blank|trống|để\s*trống|tự\s*điền|u+|\?+|\.{2,}|[-–—…]+)$/i;

const COGNITIVE_TAG_RE = /\s*(?:\(|\[)\s*(?:NB|TH|VD|VDC|NT\d+|TH\d+|VD\d+|M\d+)\s*(?:\)|\])/gi;

// Nhận diện tiêu đề khối đáp án (nới lỏng tiền tố, bỏ **/__, khớp ĐÁP ÁN / BẢNG ĐÁP ÁN / HƯỚNG DẪN CHẤM / HƯỚNG DẪN GIẢI / ĐÁP ÁN ĐỀ... / ĐÁP ÁN PHẦN...)
export const ANSWER_KEY_HEADING_RE =
  /^(?:#{1,4}\s*)?(?:\*\*|__|\+\+){0,2}(?:[A-Z]\.\s+|[IVX]+\.\s+)?(?:bảng\s+đáp\s+án(?:\s+nhanh|\s+chi\s+tiết|\s+tham\s+khảo|\s+trắc\s+nghiệm)?|đáp\s+án(?:\s*(?:&|và)\s*(?:hướng\s+dẫn\s+(?:chấm|giải)|thang\s+điểm|biểu\s+điểm|lời\s+giải(?:\s+chi\s+tiết)?)|\s+(?:tham\s+khảo|chi\s+tiết|trắc\s+nghiệm|đề\b.*|phần\s+[IVX0-9]+.*))?|hướng\s+dẫn\s+chấm(?:\s+chi\s+tiết|\s*(?:&|và)\s*(?:thang\s+điểm|biểu\s+điểm))?|hướng\s+dẫn\s+giải(?:\s+chi\s+tiết)?|lời\s+giải\s+chi\s+tiết|answer\s+key|key)(?:\*\*|__|\+\+){0,2}\s*[:\-–—.]*$/i;

const SOLUTION_ONLY_HEADING_RE =
  /^(?:#{1,4}\s*)?(?:\*\*|__|\+\+){0,2}(?:[A-Z]\.\s+|[IVX]+\.\s+)?(?:hướng\s+dẫn\s+giải(?:\s+chi\s+tiết)?|lời\s+giải(?:\s+chi\s+tiết)?|giải\s+chi\s+tiết)(?:\*\*|__|\+\+){0,2}\s*[:\-–—.]*$/i;

function stripMarkdownWrappers(s) {
  return String(s || '')
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/\*\*|__|\+\+/g, '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isAnswerKeyHeadingLine(rawLine) {
  const cleaned = stripMarkdownWrappers(rawLine);
  if (!cleaned || cleaned.length > 140) return false;
  // Loại trừ dòng đáp án nội tuyến của từng câu như "Đáp án: A", "ĐÁP ÁN: 5,00", "Đáp án: a) Đúng..."
  if (/^đáp\s+án\s*[:\-]\s*\S+/i.test(cleaned)) {
    const after = cleaned.replace(/^đáp\s+án\s*[:\-]\s*/i, '').trim();
    if (!/^(?:phần|part|đề|mã\s+đề|trắc\s+nghiệm|bảng)/i.test(after)) {
      return false;
    }
  }
  return ANSWER_KEY_HEADING_RE.test(cleaned);
}

export function isPlaceholderKeyValue(val) {
  const s = String(val ?? '')
    .trim()
    .replace(/^[(\["']+|[\])"'.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return true;
  return PLACEHOLDER_RE.test(s);
}

export function stripCognitiveTags(val) {
  return String(val ?? '')
    .replace(COGNITIVE_TAG_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeShortAnswerValue(raw) {
  let s = stripCognitiveTags(stripMarkdownWrappers(raw))
    .replace(/\u2212|\u2013|\u2014/g, '-') // Unicode minus / en-dash -> ASCII '-'
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  // Bỏ dấu $ thừa quanh số thuần như "$23,1$" nhưng giữ nguyên biểu thức LaTeX thật như "$\frac{3}{2}$"
  const pureNumLatex = s.match(/^\$\s*([-+]?\d+(?:[.,]\d+)?)\s*\$$/);
  if (pureNumLatex) s = pureNumLatex[1];
  // Chuẩn hóa khoảng trắng sau dấu âm đứng đầu số: "- 2,5" -> "-2,5"
  s = s.replace(/^-\s+(\d)/, '-$1');
  return s;
}

function parseBoolToken(raw) {
  const cleaned = stripCognitiveTags(stripMarkdownWrappers(raw)).toLowerCase();
  if (!cleaned) return null;
  if (/^(?:đ|đúng|d|dung|true|t|yes|y|x|✓|✔)$/.test(cleaned)) return true;
  if (/^(?:s|sai|false|f|no|n)$/.test(cleaned)) return false;
  return null;
}

function parseTfStringLocal(raw) {
  const s = stripCognitiveTags(String(raw ?? '')).trim();
  if (!s) return null;

  // 1) Nhóm: "a, c đúng; b, d sai" / "Đúng: a, c"
  if (/(?:[a-dA-D]\s*(?:,|&|và)\s*[a-dA-D]|(?:ý\s*)?(?:đúng|sai)\s*[:\-]\s*[a-dA-D])/i.test(s)) {
    const grouped = [null, null, null, null];
    let hits = 0;
    const apply = (lettersStr, flag) => {
      const found = lettersStr.toLowerCase().match(/(?<![a-zđ])[a-d](?![a-zđ])/g) || [];
      for (const ch of found) {
        const idx = TF_LETTERS.indexOf(ch);
        if (idx >= 0) {
          grouped[idx] = flag;
          hits += 1;
        }
      }
    };
    let gm;
    const beforeRe = /([a-dA-D](?:\s*(?:,|&|và)\s*[a-dA-D])*)\s*[:\-]?\s*(đúng|sai)(?![a-zđ])/gi;
    while ((gm = beforeRe.exec(s)) !== null) apply(gm[1], gm[2].toLowerCase() === 'đúng');
    const afterRe = /(?:ý\s*)?(đúng|sai)\s*[:\-]\s*([a-dA-D,\s&và]+)/gi;
    while ((gm = afterRe.exec(s)) !== null) apply(gm[2], gm[1].toLowerCase() === 'đúng');
    if (hits >= 2) return grouped;
  }

  // 2) Nhãn rời: "a) Đúng, b) Sai, c) Đúng, d) Sai" / "a-Đ b-S..."
  const byLabel = [null, null, null, null];
  const labelRe = /(?:^|[\s,;|/(\n])(?:ý\s*)?([a-dA-D])\s*(?:[.):\-=>]+|\s+)\s*(đúng|sai|true|false|(?<![a-zA-ZđĐ])(?:đ|s|t|f)(?![a-zA-ZđĐ]))/gi;
  let m;
  let labelHits = 0;
  while ((m = labelRe.exec(s)) !== null) {
    const idx = TF_LETTERS.indexOf(m[1].toLowerCase());
    const flag = parseBoolToken(m[2]);
    if (idx >= 0 && flag !== null) {
      byLabel[idx] = flag;
      labelHits += 1;
    }
  }
  if (labelHits >= 2) return byLabel;

  // 3) Chuỗi 4 ký tự: ĐSĐS / DSDS / TFTF / TFUU / ĐS??
  const upper = s.toUpperCase();
  const compact = upper.replace(/[\s,;\-|/]+/g, '');
  if (/^[ĐDSTFU?]{4}$/.test(compact)) {
    const mapped = Array.from(compact).map((ch) =>
      ch === 'Đ' || ch === 'D' || ch === 'T' ? true : ch === 'S' || ch === 'F' ? false : null
    );
    return mapped.some((v) => v !== null) ? mapped : null;
  }

  // 4) 2..4 token cách nhau: "Đ - S - Đ - S", "Đúng, Sai, Đúng, Sai"
  const tokens = upper.match(/(?:ĐÚNG|SAI|TRUE|FALSE|(?<![A-ZĐ])(?:Đ|S|T|F)(?![A-ZĐ]))/g) || [];
  if (tokens.length >= 2 && tokens.length <= 4) {
    const leftover = upper
      .replace(/(?:ĐÚNG|SAI|TRUE|FALSE|(?<![A-ZĐ])(?:Đ|S|T|F)(?![A-ZĐ]))/g, '')
      .replace(/[\s,;\-|/.()a-dA-D]+/g, '');
    if (!leftover) {
      return [0, 1, 2, 3].map((i) => {
        const tok = tokens[i];
        if (!tok) return null;
        return tok === 'Đ' || tok === 'ĐÚNG' || tok === 'T' || tok === 'TRUE';
      });
    }
  }

  return null;
}

function encodeTfVals(vals) {
  if (!Array.isArray(vals) || vals.length < 2) return '';
  const chars = [0, 1, 2, 3].map((i) => (vals[i] === true ? 'Đ' : vals[i] === false ? 'S' : '?'));
  return chars.some((c) => c !== '?') ? chars.join('') : '';
}

function parseMcqLetter(raw) {
  const s = stripCognitiveTags(stripMarkdownWrappers(raw));
  if (!s) return '';
  const m =
    s.match(/^(?:đáp\s*án|đa|key|chọn)\s*[:\-]?\s*\*?\s*([A-F])(?:\s*[.)])?\s*$/i) ||
    s.match(/^\*?\s*([A-F])(?:\s*[.)])?\s*$/i);
  return m ? m[1].toUpperCase() : '';
}

function detectKeySectionPart(line) {
  const t = stripMarkdownWrappers(line);
  if (!t) return null;
  if (
    /^(?:phần|part)\s*(?:iv|4)\b/i.test(t) ||
    /^(?:phần|part)\s+[IVX0-9]+\b.*tự\s+luận/i.test(t) ||
    /^(?:[IVX0-9]+[.)]\s*)?tự\s+luận\b/i.test(t)
  ) {
    return 'essay';
  }
  // PHẦN I. TRẮC NGHIỆM KHÁCH QUAN (đề Sinh gộp cả 3 dạng bên trong -> 'auto')
  if (/^(?:phần|part)\s*(?:i|1)\b.*trắc\s+nghiệm\s+khách\s+quan/i.test(t)) {
    return 'auto';
  }
  if (
    /^(?:phần|part)\s*(?:ii|2)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?đúng\s*[-–/]\s*sai/i.test(t)
  ) {
    return 'tf';
  }
  if (
    /^(?:phần|part)\s*(?:iii|3)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?trả\s+lời\s+ngắn/i.test(t)
  ) {
    return 'short';
  }
  if (
    /^(?:phần|part)\s*(?:i|1)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?nhiều\s+(?:phương\s+án|lựa\s+chọn)/i.test(t)
  ) {
    return 'mcq';
  }
  return null;
}

function detectExamCodeHeading(line) {
  const t = stripMarkdownWrappers(line);
  const m = t.match(/^(?:đáp\s+án\s+)?mã\s+đề(?:\s+thi)?\s*[:\-]?\s*([A-Za-z0-9]{2,6})\s*$/i);
  return m ? m[1].toUpperCase() : null;
}

function createEmptyKeySet() {
  const answers = new Map();
  const explains = new Map();
  const byPart = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const global = new Map();
  const explainByPart = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const globalExplain = new Map();

  const isCompat = (partHint, candidateVal) => {
    if (!candidateVal || isPlaceholderKeyValue(candidateVal)) return false;
    const trimmed = String(candidateVal).trim();
    if (!partHint) return true;
    if (partHint === 'mcq') return Boolean(parseMcqLetter(trimmed));
    if (partHint === 'tf') return Boolean(parseTfStringLocal(trimmed));
    if (partHint === 'short') {
      if (/^[A-F]$/i.test(trimmed)) return false;
      if (/^[ĐDSTFU?]{4}$/i.test(trimmed.replace(/[\s,;\-|/]+/g, ''))) return false;
      return true;
    }
    return true;
  };

  const set = {
    answers,
    explains,
    byPart,
    global,
    explainByPart,
    globalExplain,
    count: 0,
    recordAnswer(part, qNum, rawVal, { overwrite = true } = {}) {
      if (!Number.isInteger(qNum) || qNum < 1 || qNum > 300) return false;
      const val = String(rawVal ?? '').trim();
      if (!val || isPlaceholderKeyValue(val)) return false;
      const effPart = part === 'mcq' || part === 'tf' || part === 'short' ? part : null;
      const key = `${effPart || 'any'}:${qNum}`;
      if (!overwrite && answers.has(key)) return false;
      const existed = answers.has(key);
      answers.set(key, val);
      if (effPart) {
        byPart.get(effPart).set(qNum, val);
      }
      if (!global.has(qNum) || !effPart) {
        global.set(qNum, val);
      }
      if (!existed) set.count += 1;
      return true;
    },
    recordExplain(part, qNum, expText) {
      if (!Number.isInteger(qNum) || qNum < 1 || qNum > 300) return false;
      const clean = String(expText ?? '').trim();
      if (!clean) return false;
      const effPart = part === 'mcq' || part === 'tf' || part === 'short' ? part : null;
      const key = `${effPart || 'any'}:${qNum}`;
      explains.set(key, clean);
      if (effPart) explainByPart.get(effPart).set(qNum, clean);
      if (!globalExplain.has(qNum) || !effPart) globalExplain.set(qNum, clean);
      return true;
    },
    lookup(partHint, qNum) {
      const hasPartKeys = byPart.get('mcq').size > 0 || byPart.get('tf').size > 0 || byPart.get('short').size > 0;
      if (partHint && byPart.get(partHint)?.has(qNum)) {
        return byPart.get(partHint).get(qNum);
      }
      if (partHint && hasPartKeys) {
        // Fallback nếu bản ghi lưu ở 'any' và tương thích dạng
        const anyVal = answers.get(`any:${qNum}`);
        if (anyVal && isCompat(partHint, anyVal)) return anyVal;
        return '';
      }
      const glob = global.get(qNum) || '';
      return isCompat(partHint, glob) ? glob : '';
    },
    lookupExplain(partHint, qNum) {
      const hasPartExp =
        explainByPart.get('mcq').size > 0 || explainByPart.get('tf').size > 0 || explainByPart.get('short').size > 0;
      if (partHint && explainByPart.get(partHint)?.has(qNum)) {
        return explainByPart.get(partHint).get(qNum);
      }
      if (partHint && hasPartExp) {
        return explains.get(`any:${qNum}`) || '';
      }
      return globalExplain.get(qNum) || '';
    },
  };

  return set;
}

// ---------- Chuẩn hóa ô & lưới bảng bảo toàn colspan / rowspan ----------

function normalizeTableToGrid(tbl) {
  // Chấp nhận cả ParsedTable { rawRows } lẫn mảng 2 chiều string[][]
  if (!tbl) return { rawRows: [], grid: [], colCount: 0 };
  if (Array.isArray(tbl)) {
    const rawRows = tbl.map((row) =>
      (Array.isArray(row) ? row : []).map((cell) => {
        const text = String(cell ?? '').trim();
        return { text, paragraphs: text ? text.split('\n') : [], colspan: 1, rowspan: 1 };
      })
    );
    const colCount = rawRows.reduce((mx, r) => Math.max(mx, r.length), 0);
    const grid = rawRows.map((r) => {
      const out = r.map((c) => c.text);
      while (out.length < colCount) out.push('');
      return out;
    });
    return { rawRows, grid, colCount };
  }

  const rawRows = Array.isArray(tbl.rawRows)
    ? tbl.rawRows
    : Array.isArray(tbl.rows)
      ? tbl.rows.map((r) =>
          (Array.isArray(r) ? r : []).map((c) =>
            typeof c === 'object' && c !== null
              ? { text: String(c.text ?? '').trim(), paragraphs: c.paragraphs || [], colspan: Math.max(1, Number(c.colspan) || 1), rowspan: Math.max(1, Number(c.rowspan) || 1), vMerge: c.vMerge || null }
              : { text: String(c ?? '').trim(), paragraphs: [String(c ?? '').trim()].filter(Boolean), colspan: 1, rowspan: 1, vMerge: null }
          )
        )
      : [];

  // Dựng lưới 2D có xét colspan & rowspan (HTML) và vMerge (Word)
  const occupied = [];
  const grid = [];
  const rowSpanStarts = [];

  for (let r = 0; r < rawRows.length; r += 1) {
    if (!occupied[r]) occupied[r] = [];
    if (!grid[r]) grid[r] = [];
    let col = 0;
    for (const cell of rawRows[r]) {
      while (occupied[r][col]) col += 1;
      const cs = Math.max(1, Math.min(20, Number(cell.colspan) || 1));
      const rs = Math.max(1, Math.min(50, Number(cell.rowspan) || 1));
      const text = String(cell.text ?? '').trim();
      for (let dc = 0; dc < cs; dc += 1) {
        for (let dr = 0; dr < rs; dr += 1) {
          if (!occupied[r + dr]) occupied[r + dr] = [];
          if (!grid[r + dr]) grid[r + dr] = [];
          occupied[r + dr][col + dc] = true;
          grid[r + dr][col + dc] = dr === 0 && dc === 0 ? text : (cell.vMerge === 'continue' ? '' : '');
        }
      }
      if (cs > 1) {
        rowSpanStarts.push({ r, col, cs, text });
      }
      col += cs;
    }
  }

  const colCount = grid.reduce((mx, r) => Math.max(mx, r.length), 0);
  for (const row of grid) {
    while (row.length < colCount) row.push('');
  }
  return { rawRows, grid, colCount, rowSpanStarts };
}

function parseQuestionNumCell(cellText, { allowThreeDigit = false } = {}) {
  const s = stripMarkdownWrappers(cellText);
  if (!s) return null;
  const m = s.match(/^(?:câu|bài)?\s*(\d{1,3})\s*[.:)]?$/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 1) return null;
  if (!allowThreeDigit && n >= 100 && !/^(?:câu|bài)\s*\d/i.test(s)) return null;
  return n <= 300 ? n : null;
}

function looksLikeExamCodeToken(cellText) {
  const s = stripMarkdownWrappers(cellText);
  if (!s) return null;
  const m =
    s.match(/^(?:mã\s+đề|đề)\s*[:\-]?\s*([A-Za-z0-9]{2,6})$/i) ||
    s.match(/^(\d{3,4})$/);
  if (!m) return null;
  const tok = m[1].toUpperCase();
  // Loại năm học (2024, 2025, 2026...)
  if (/^20[1-3]\d$/.test(tok)) return null;
  return tok;
}

function isNonAnswerHeaderCell(text) {
  const s = stripMarkdownWrappers(text).toLowerCase();
  return /^(?:câu|bài|stt|câu\s*hỏi|câu\s*\\?\s*mã\s*đề|mã\s*đề\s*\\?\s*câu|mã\s*đề|đáp\s*án|đáp\s*số|chọn|trả\s*lời|kết\s*quả|phương\s*án|ý|mệnh\s*đề)$/.test(s);
}

function isSkipMetadataRow(rowCells) {
  const first = stripMarkdownWrappers(rowCells[0] || '').toLowerCase();
  if (/^(?:mức\s*độ|nhận\s*thức|điểm|thang\s*điểm|ghi\s*chú|năng\s*lực|cấp\s*độ|chỉ\s*báo)$/.test(first)) {
    return true;
  }
  const nonEmpty = rowCells.map((c) => stripMarkdownWrappers(c)).filter(Boolean);
  if (nonEmpty.length >= 2 && nonEmpty.every((c) => /^(?:NB|TH|VD|VDC|NT\d+|TH\d+|VD\d+|0[.,]\d+|1[.,]0|\d[.,]\d+\s*đ?)$/i.test(c))) {
    return true;
  }
  return false;
}

function isEssayRubricTable(grid) {
  if (!grid.length) return false;
  const row0 = grid[0].map((c) => stripMarkdownWrappers(c).toLowerCase());
  const joined = row0.join(' | ');
  if (/(?:nội\s+dung|hướng\s+dẫn\s+chấm|yêu\s+cầu\s+cần\s+đạt|tiêu\s+chí).*(?:điểm|biểu\s+điểm)/.test(joined)) {
    return true;
  }
  if (/sở\s+giáo\s+dục|sở\s+gd|trường\s+thpt|đề\s+kiểm\s+tra|đề\s+ôn\s+tập|năm\s+học/.test(joined)) {
    return true;
  }
  return false;
}

function splitCellAnswerAndExplain(cellObj, fallbackText) {
  const paras = Array.isArray(cellObj?.paragraphs) && cellObj.paragraphs.length > 1
    ? cellObj.paragraphs.map((p) => p.trim()).filter(Boolean)
    : String(fallbackText || '').split('\n').map((p) => p.trim()).filter(Boolean);
  if (paras.length <= 1) {
    return { ans: (paras[0] || fallbackText || '').trim(), exp: '' };
  }
  const first = paras[0];
  const rest = paras.slice(1).join('\n').trim();
  // Nếu đoạn đầu là đáp án gọn (chữ cái hoặc số) và phần sau là giải thích/hướng dẫn
  if (
    first.length <= 40 &&
    (/^(?:\(|hướng\s+dẫn|lời\s+giải|giải\s+thích|vì|do\b|ta\s+có)/i.test(rest) || rest.length > first.length + 12)
  ) {
    return { ans: first, exp: rest.replace(/^\(([\s\S]+)\)$/, '$1').trim() };
  }
  return { ans: paras.join(' '), exp: '' };
}

function classifyAndRecordCellAnswer(keySet, activePart, qNum, rawAns, rawExp = '') {
  const clean = stripCognitiveTags(stripMarkdownWrappers(rawAns));
  if (!clean || isPlaceholderKeyValue(clean)) return false;

  const effPart = activePart === 'auto' ? null : activePart;
  const mcq = parseMcqLetter(clean);
  const tfVals = parseTfStringLocal(clean);

  if (effPart === 'mcq') {
    if (!mcq) return false;
    keySet.recordAnswer('mcq', qNum, mcq);
    if (rawExp) keySet.recordExplain('mcq', qNum, rawExp);
    return true;
  }
  if (effPart === 'tf') {
    const encoded = encodeTfVals(tfVals);
    if (!encoded) return false;
    keySet.recordAnswer('tf', qNum, encoded);
    if (rawExp) keySet.recordExplain('tf', qNum, rawExp);
    return true;
  }
  if (effPart === 'short') {
    const norm = normalizeShortAnswerValue(clean);
    if (!norm) return false;
    keySet.recordAnswer('short', qNum, norm);
    if (rawExp) keySet.recordExplain('short', qNum, rawExp);
    return true;
  }

  // Chế độ 'auto' / không rõ phần
  if (tfVals) {
    const encoded = encodeTfVals(tfVals);
    if (encoded) {
      keySet.recordAnswer('tf', qNum, encoded);
      if (rawExp) keySet.recordExplain('tf', qNum, rawExp);
      return true;
    }
  }
  if (mcq) {
    keySet.recordAnswer('mcq', qNum, mcq);
    if (rawExp) keySet.recordExplain('mcq', qNum, rawExp);
    return true;
  }
  const normShort = normalizeShortAnswerValue(clean);
  if (normShort && normShort.length <= 80 && !/[?¿]/.test(normShort)) {
    keySet.recordAnswer('short', qNum, normShort);
    if (rawExp) keySet.recordExplain('short', qNum, rawExp);
    return true;
  }
  return false;
}

// ---------- 4 Bộ nhận diện bảng đáp án (Layouts 1..4) ----------

function tryParseMultiCodeTable(normTbl, activePart, getCodeSet) {
  const { grid, rawRows } = normTbl;
  if (grid.length < 2 || grid[0].length < 3) return 0;

  // Trường hợp A: Hàng đầu là mã đề: "Câu \ Mã đề | 101 | 102 | 103 | 104" (hoặc "Mã đề | 101 | 102...")
  const row0 = grid[0];
  const headerFirst = stripMarkdownWrappers(row0[0]).toLowerCase();
  const hasCodeHintInHeader = /mã\s*đề|đề\s*số|mã/i.test(headerFirst);

  const codeCols = [];
  for (let c = 1; c < row0.length; c += 1) {
    const code = looksLikeExamCodeToken(row0[c]);
    if (code) codeCols.push({ col: c, code });
  }
  const looksLikeVerticalMultiCode =
    codeCols.length >= 2 &&
    (hasCodeHintInHeader || codeCols.every((x) => /^\d{3,4}$/.test(x.code)));

  if (looksLikeVerticalMultiCode) {
    let added = 0;
    let curPart = activePart;
    for (let r = 1; r < grid.length; r += 1) {
      const row = grid[r];
      const firstText = stripMarkdownWrappers(row[0]);
      const pHint = detectKeySectionPart(firstText);
      if (pHint) {
        curPart = pHint;
        continue;
      }
      if (curPart === 'essay' || isSkipMetadataRow(row)) continue;
      const qNum = parseQuestionNumCell(firstText);
      if (!qNum) continue;
      for (const { col, code } of codeCols) {
        const val = row[col] || '';
        const targetSet = getCodeSet(code);
        if (classifyAndRecordCellAnswer(targetSet, curPart, qNum, val)) added += 1;
      }
    }
    if (added >= 2) return added;
  }

  // Trường hợp B: Cột 0 là mã đề (101, 102, 103...), hàng 0 là số câu (1, 2, 3...)
  const qCols = [];
  for (let c = 1; c < row0.length; c += 1) {
    const qn = parseQuestionNumCell(row0[c]);
    if (qn != null) qCols.push({ col: c, qNum: qn });
  }
  if (qCols.length >= 2) {
    const codeRows = [];
    for (let r = 1; r < grid.length; r += 1) {
      const code = looksLikeExamCodeToken(grid[r][0]);
      if (code) codeRows.push({ row: r, code });
    }
    if (codeRows.length >= 2) {
      let added = 0;
      for (const { row, code } of codeRows) {
        const targetSet = getCodeSet(code);
        for (const { col, qNum } of qCols) {
          const val = grid[row][col] || '';
          const cellObj = rawRows[row]?.[col];
          const { ans, exp } = splitCellAnswerAndExplain(cellObj, val);
          if (classifyAndRecordCellAnswer(targetSet, activePart, qNum, ans, exp)) added += 1;
        }
      }
      if (added >= 2) return added;
    }
  }

  return 0;
}

function tryParseTfGridSpanTable(normTbl, keySet) {
  // Bố cục 3b (CUM 2..10): Row 0 = "Câu | 1[cs=4] | 2[cs=4] | 3[cs=4] | 4[cs=4]", Row 1 = "Đáp án | S | Đ | S | Đ | ..."
  const { rawRows, grid } = normTbl;
  if (rawRows.length < 2) return 0;

  let added = 0;
  for (let r = 0; r < rawRows.length - 1; r += 1) {
    const hdrCells = rawRows[r];
    const spanGroups = [];
    let colCursor = 0;
    for (const cell of hdrCells) {
      const cs = Math.max(1, Number(cell.colspan) || 1);
      const qn = parseQuestionNumCell(cell.text);
      if (qn != null && cs === 4) {
        spanGroups.push({ qNum: qn, startCol: colCursor });
      }
      colCursor += cs;
    }

    // Trường hợp 1: Có gridSpan=4 rõ ràng từ XML/HTML/XLSX
    if (spanGroups.length >= 1) {
      let valRowIdx = r + 1;
      // Bỏ qua hàng phụ "Ý | a | b | c | d | a | b | c | d" nếu có
      if (valRowIdx < grid.length) {
        const subRow = grid[valRowIdx];
        const abcdCount = subRow.filter((c) => /^(?:ý\s*)?[a-d][.):]?$/i.test(stripMarkdownWrappers(c))).length;
        if (abcdCount >= 4 && valRowIdx + 1 < grid.length) valRowIdx += 1;
      }
      const valRow = grid[valRowIdx] || [];
      for (const grp of spanGroups) {
        const vals = [0, 1, 2, 3].map((k) => parseBoolToken(valRow[grp.startCol + k] || ''));
        const encoded = encodeTfVals(vals);
        if (encoded) {
          keySet.recordAnswer('tf', grp.qNum, encoded);
          added += 1;
        }
      }
      if (added > 0) r = valRowIdx;
      continue;
    }

    // Trường hợp 2: Bảng phẳng (pipe text) mà hàng trên CHỈ chứa số câu (không chứa Đúng/Sai) và hàng dưới có đúng 4*N ô Đ/S
    const hdrTexts = grid[r];
    const hasBoolOnHdr = hdrTexts.some((c) => parseBoolToken(c) !== null);
    if (hasBoolOnHdr) continue;
    const qNums = [];
    let leadOffset = 0;
    let nonNumContent = 0;
    for (let c = 0; c < hdrTexts.length; c += 1) {
      const qn = parseQuestionNumCell(hdrTexts[c]);
      if (qn != null) qNums.push(qn);
      else if (qNums.length === 0 && isNonAnswerHeaderCell(hdrTexts[c])) leadOffset = c + 1;
      else if (hdrTexts[c].trim()) nonNumContent += 1;
    }
    if (qNums.length >= 1 && nonNumContent === 0) {
      let valRowIdx = r + 1;
      if (valRowIdx < grid.length && grid[valRowIdx].every((c) => !c || /^:?-+:?$/.test(c))) valRowIdx += 1;
      const valRow = (grid[valRowIdx] || []).slice(leadOffset);
      const bools = valRow.map((c) => parseBoolToken(c)).filter((v) => v !== null);
      if (bools.length === qNums.length * 4) {
        for (let qi = 0; qi < qNums.length; qi += 1) {
          const slice = bools.slice(qi * 4, qi * 4 + 4);
          const encoded = encodeTfVals(slice);
          if (encoded) {
            keySet.recordAnswer('tf', qNums[qi], encoded);
            added += 1;
          }
        }
        r = valRowIdx;
      }
    }
  }

  return added;
}

function tryParseTfVerticalVMergeTable(normTbl, keySet) {
  // Bố cục 3a (NHÓM 1..13):
  // Row 0: Câu | 1 | 2 | 3
  // Row 1: Đáp án [vMerge=restart] | a) Đúng | a) Đúng | a) Đúng
  // Row 2: [vMerge=continue]       | b) Sai  | b) Đúng | b) Sai
  // Row 3: [vMerge=continue]       | c) Đúng | c) Sai  | c) Sai
  // Row 4: [vMerge=continue]       | d) Đúng | d) Sai  | d) Sai
  const { grid } = normTbl;
  if (grid.length < 5) return 0;

  let added = 0;
  for (let r = 0; r <= grid.length - 5; r += 1) {
    const hdr = grid[r];
    const qCols = [];
    for (let c = 0; c < hdr.length; c += 1) {
      const qn = parseQuestionNumCell(hdr[c]);
      if (qn != null) qCols.push({ col: c, qNum: qn });
    }
    if (!qCols.length) continue;

    // Kiểm tra 4 hàng kế tiếp có dạng "a) Đúng" / "Đ (NB)" / "Đ" / "S" không
    let validBlock = 0;
    const colResults = [];
    for (const { col, qNum } of qCols) {
      const vals = [null, null, null, null];
      let hits = 0;
      for (let k = 0; k < 4; k += 1) {
        const rawCell = stripCognitiveTags(stripMarkdownWrappers(grid[r + 1 + k]?.[col] || ''));
        if (!rawCell) continue;
        const m = rawCell.match(/^(?:ý\s*)?([a-d])?\s*[.):\-]?\s*(đúng|sai|true|false|đ|s|t|f)$/i);
        if (m) {
          const idx = m[1] ? TF_LETTERS.indexOf(m[1].toLowerCase()) : k;
          const flag = parseBoolToken(m[2]);
          if (idx >= 0 && idx < 4 && flag !== null) {
            vals[idx] = flag;
            hits += 1;
          }
        }
      }
      if (hits >= 2) {
        validBlock += 1;
        colResults.push({ qNum, vals });
      }
    }

    if (validBlock >= 1) {
      for (const { qNum, vals } of colResults) {
        const encoded = encodeTfVals(vals);
        if (encoded) {
          keySet.recordAnswer('tf', qNum, encoded);
          added += 1;
        }
      }
      r += 4;
    }
  }
  return added;
}

function tryParseTf5x5MatrixTable(normTbl, keySet) {
  // Bố cục 3c (CUM 4):
  // Row 0: Câu | Ý a) | Ý b) | Ý c) | Ý d)
  // Row 1: Câu 1 | Đúng | Sai | Sai | Đúng
  const { grid } = normTbl;
  if (grid.length < 2 || grid[0].length < 5) return 0;

  let abcdCols = null;
  let startRow = 0;

  // Tìm hàng tiêu đề có 4 cột a, b, c, d
  for (let r = 0; r < Math.min(2, grid.length); r += 1) {
    const found = {};
    for (let c = 0; c < grid[r].length; c += 1) {
      const cell = stripMarkdownWrappers(grid[r][c]).toLowerCase();
      const m = cell.match(/^(?:ý|mệnh\s*đề|lệnh)?\s*\(?([a-d])\)?[.):]?$/i);
      if (m && !(m[1] in found)) found[m[1]] = c;
    }
    if ('a' in found && 'b' in found && 'c' in found && 'd' in found) {
      abcdCols = [found.a, found.b, found.c, found.d];
      startRow = r + 1;
      break;
    }
  }

  let added = 0;
  for (let r = startRow; r < grid.length; r += 1) {
    const row = grid[r];
    if (isSkipMetadataRow(row)) continue;
    const qNum = parseQuestionNumCell(row[0]);
    if (qNum == null) continue;
    const cols = abcdCols || [1, 2, 3, 4];
    const vals = cols.map((ci) => parseBoolToken(row[ci] || ''));
    const validCount = vals.filter((v) => v !== null).length;
    if (validCount >= 2) {
      const encoded = encodeTfVals(vals);
      if (encoded) {
        keySet.recordAnswer('tf', qNum, encoded);
        added += 1;
      }
    }
  }
  return added;
}

function tryParseHorizontalPairedTable(normTbl, activePart, keySet) {
  // Bố cục 1: Hàng số câu + hàng đáp án (có thể lặp nhiều dải như NHÓM 3 4x7, có thể không có cột nhãn "Câu", có thể có hàng "Mức độ")
  const { grid, rawRows } = normTbl;
  if (grid.length < 2) return 0;

  let added = 0;
  for (let r = 0; r < grid.length - 1; r += 1) {
    const rowA = grid[r];
    if (isSkipMetadataRow(rowA)) continue;

    const numsA = rowA.map((c) => parseQuestionNumCell(c));
    const numCount = numsA.filter((n) => n != null).length;
    if (numCount < 2) continue;

    // Tránh nhận nhầm hàng toàn là số đáp án (vd hàng đáp án TLN gồm toàn số 15 | 2000 | 5 | 66!)
    const firstA = stripMarkdownWrappers(rowA[0]).toLowerCase();
    if (/^(?:đáp\s*án|đáp\s*số|chọn|trả\s*lời|kết\s*quả|mức\s*độ|điểm)$/.test(firstA)) continue;

    let nextR = r + 1;
    while (nextR < grid.length && grid[nextR].every((c) => !c || /^:?-+:?$/.test(c))) nextR += 1;
    if (nextR >= grid.length) break;
    const rowB = grid[nextR];
    if (isSkipMetadataRow(rowB)) continue;

    // Xác định độ lệch cột nếu hàng trên có cột nhãn ("Câu") mà hàng dưới thiếu hoặc ngược lại
    const aHasLabel = numsA[0] == null && (isNonAnswerHeaderCell(rowA[0]) || !rowA[0]);
    const bFirstIsLabel = isNonAnswerHeaderCell(rowB[0]);
    const colOffset = aHasLabel && !bFirstIsLabel && rowB.length < rowA.length ? -1 : !aHasLabel && bFirstIsLabel ? 1 : 0;

    let pairAdded = 0;
    for (let c = 0; c < rowA.length; c += 1) {
      const qNum = numsA[c];
      if (qNum == null) continue;
      const bCol = c + colOffset;
      if (bCol < 0 || bCol >= rowB.length) continue;
      const rawCell = rowB[bCol];
      if (!rawCell || !rawCell.trim()) continue; // Giữ nguyên vị trí cột trống, không dịch cột!
      const cellObj = rawRows[nextR]?.[bCol];
      const { ans, exp } = splitCellAnswerAndExplain(cellObj, rawCell);
      if (classifyAndRecordCellAnswer(keySet, activePart, qNum, ans, exp)) {
        pairAdded += 1;
      }
    }

    if (pairAdded >= 1) {
      added += pairAdded;
      r = nextR;
      // Bỏ qua hàng Mức độ (NB / TH / VD) nếu ngay bên dưới
      if (r + 1 < grid.length && isSkipMetadataRow(grid[r + 1])) {
        r += 1;
      }
    }
  }

  return added;
}

function tryParseVerticalPairedTable(normTbl, activePart, keySet) {
  // Bố cục 2: "Câu | Đáp án", "Câu | ĐA | Câu | ĐA", "Câu | Đáp án | Lời giải"
  const { grid, rawRows } = normTbl;
  if (grid.length < 2 || grid[0].length < 2) return 0;

  // Tìm các cặp cột (qCol, ansCol, expCol?)
  const row0 = grid[0].map((c) => stripMarkdownWrappers(c).toLowerCase());
  const pairs = [];
  let startRow = 0;

  let headerMatched = false;
  for (let c = 0; c < row0.length - 1; c += 1) {
    if (/^(?:câu|bài|stt|câu\s*hỏi)$/.test(row0[c]) && /^(?:đáp\s*án|đa|đáp\s*số|chọn|trả\s*lời|kết\s*quả|key)$/.test(row0[c + 1])) {
      let expCol = -1;
      if (c + 2 < row0.length && /^(?:lời\s*giải|giải\s*thích|hướng\s*dẫn|ghi\s*chú)/.test(row0[c + 2])) {
        expCol = c + 2;
      }
      pairs.push({ qCol: c, ansCol: c + 1, expCol });
      headerMatched = true;
      c = expCol >= 0 ? expCol : c + 1;
    }
  }

  if (headerMatched) {
    startRow = 1;
  } else {
    // Không có dòng tiêu đề: tự kiểm xem các cặp cột (0,1), (2,3)... có phải (qNum, ans) không
    for (let c = 0; c + 1 < grid[0].length; c += 2) {
      let hits = 0;
      for (let r = 0; r < Math.min(grid.length, 6); r += 1) {
        const qn = parseQuestionNumCell(grid[r][c]);
        const v = stripCognitiveTags(grid[r][c + 1] || '');
        if (qn != null && v && (parseMcqLetter(v) || parseTfStringLocal(v) || /^[-+]?\d+(?:[.,/]\d+)?$/.test(v.replace(/\u2212/g, '-')))) {
          hits += 1;
        }
      }
      if (hits >= 2) pairs.push({ qCol: c, ansCol: c + 1, expCol: -1 });
    }
  }

  if (!pairs.length) return 0;

  let added = 0;
  for (let r = startRow; r < grid.length; r += 1) {
    const row = grid[r];
    if (row.every((c) => !c || /^:?-+:?$/.test(c)) || isSkipMetadataRow(row)) continue;
    for (const { qCol, ansCol, expCol } of pairs) {
      const qNum = parseQuestionNumCell(row[qCol]);
      if (qNum == null) continue;
      const rawVal = row[ansCol] || '';
      const cellObj = rawRows[r]?.[ansCol];
      const split = splitCellAnswerAndExplain(cellObj, rawVal);
      const exp = expCol >= 0 && row[expCol] ? row[expCol].trim() : split.exp;
      if (classifyAndRecordCellAnswer(keySet, activePart, qNum, split.ans, exp)) {
        added += 1;
      }
    }
  }
  return added;
}

function parseTableIntoKeys(rawTbl, activePart, activeCode, getCodeSet) {
  if (activePart === 'essay') return 0;
  const normTbl = normalizeTableToGrid(rawTbl);
  if (!normTbl.grid.length || isEssayRubricTable(normTbl.grid)) return 0;

  // 1) Thử ma trận nhiều mã đề trước (tránh nhận nhầm 101..104 thành số câu!)
  const multiAdded = tryParseMultiCodeTable(normTbl, activePart, getCodeSet);
  if (multiAdded > 0) return multiAdded;

  const keySet = getCodeSet(activeCode);

  // 2) Thử 3 bố cục bảng Đúng/Sai trước khi thử bảng ngang chung (5x5 matrix trước để không bị gridSpan case 2 ăn nhầm)
  const tf5x5Added = tryParseTf5x5MatrixTable(normTbl, keySet);
  if (tf5x5Added > 0) return tf5x5Added;

  const tfSpanAdded = tryParseTfGridSpanTable(normTbl, keySet);
  if (tfSpanAdded > 0) return tfSpanAdded;

  const tfVMergeAdded = tryParseTfVerticalVMergeTable(normTbl, keySet);
  if (tfVMergeAdded > 0) return tfVMergeAdded;

  // 3) Thử bảng ngang cặp hàng (NHÓM 1, NHÓM 3, CUM 2..4...)
  const horizAdded = tryParseHorizontalPairedTable(normTbl, activePart, keySet);
  if (horizAdded > 0) return horizAdded;

  // 4) Thử bảng dọc 2 cột / nhiều cặp cột / có cột Lời giải
  const vertAdded = tryParseVerticalPairedTable(normTbl, activePart, keySet);
  if (vertAdded > 0) return vertAdded;

  return 0;
}

// ---------- Phân tích dòng văn bản (bảng pipe/tab nội tuyến + bố cục 5 prose & lời giải) ----------

function splitPipeOrTabRow(line) {
  const s = String(line || '').trim();
  if (!s) return null;
  if (s.includes('|')) {
    const trimmed = s.replace(/^\|/, '').replace(/\|$/, '');
    const cells = trimmed.split('|').map((c) => c.trim());
    return cells.length >= 2 ? cells : null;
  }
  if (s.includes('\t')) {
    const cells = s.split('\t').map((c) => c.trim());
    return cells.length >= 2 ? cells : null;
  }
  if (/\s{2,}/.test(s)) {
    const cells = s.split(/\s{2,}/).map((c) => c.trim());
    return cells.length >= 2 ? cells : null;
  }
  return null;
}

function isPipeDividerCells(cells) {
  return Array.isArray(cells) && cells.length >= 2 && cells.every((c) => !c || /^:?-+:?$/.test(c));
}

function isAnswerKeyProseLine(line) {
  const t = stripMarkdownWrappers(line);
  if (!t) return false;
  if (detectKeySectionPart(t) || detectExamCodeHeading(t) || isAnswerKeyHeadingLine(t)) return true;
  if (/^(?:câu|bài)\s*\d{1,3}\s*(?:\(|[:.\-)])/i.test(t)) return true;
  if (/\d{1,3}\s*[:.\-)]?\s*[A-F](?![\p{L}\p{N}])/u.test(t)) return true;
  if (splitPipeOrTabRow(t)) return true;
  return false;
}

function parseAnswerKeyCore({ lines = [], tables = [], standalone = false, preferredCode = null } = {}) {
  const rawLines = Array.isArray(lines) ? lines.map((l) => String(l ?? '')) : [];
  const rawTables = Array.isArray(tables) ? tables : [];
  const warnings = [];

  // Map bảng theo vị trí dòng (nếu có) để giữ đúng thứ tự phần PHẦN I / II / III
  const tablesByLine = new Map();
  const unindexedTables = [];
  for (const tbl of rawTables) {
    if (tbl && Number.isInteger(tbl.lineIndex)) {
      if (!tablesByLine.has(tbl.lineIndex)) tablesByLine.set(tbl.lineIndex, []);
      tablesByLine.get(tbl.lineIndex).push(tbl);
    } else if (tbl) {
      unindexedTables.push(tbl);
    }
  }

  let bodyCutoffLine = rawLines.length;
  let scanStart = 0;
  let foundExplicitHeading = false;

  if (!standalone) {
    // Tìm tiêu đề khối Đáp án / Hướng dẫn chấm / Hướng dẫn giải ở nửa sau tệp
    const minIdx = Math.max(2, Math.floor(rawLines.length * 0.2));
    let headingIdx = -1;
    let solutionIdx = -1;
    for (let i = minIdx; i < rawLines.length; i += 1) {
      const ln = rawLines[i].trim();
      if (!ln) continue;
      if (headingIdx < 0 && isAnswerKeyHeadingLine(ln)) {
        headingIdx = i;
        if (!SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(ln))) break;
      }
      if (solutionIdx < 0 && SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(ln))) {
        solutionIdx = i;
      }
    }
    if (headingIdx >= 0) {
      scanStart = headingIdx;
      bodyCutoffLine = headingIdx;
      foundExplicitHeading = true;
    } else if (solutionIdx >= 0) {
      scanStart = solutionIdx;
      bodyCutoffLine = solutionIdx;
      foundExplicitHeading = true;
    } else if (unindexedTables.length === 0 && tablesByLine.size === 0) {
      // Không có tiêu đề rõ ràng ở chế độ trailing: không tự đoán bừa nếu không có bảng đáp án cấu trúc rõ
      const empty = createEmptyKeySet();
      return {
        matched: false,
        codes: [],
        selectedCode: null,
        byCode: { default: empty },
        activeKey: empty,
        bodyCutoffLine: rawLines.length,
        hasExplicitHeading: false,
        warnings,
      };
    }
  }

  const codeMap = new Map();
  const getCodeSet = (code) => {
    const key = code ? String(code).trim().toUpperCase() : 'default';
    if (!codeMap.has(key)) codeMap.set(key, createEmptyKeySet());
    return codeMap.get(key);
  };

  let activeCode = null;
  let activePart = null;
  let inDetailedSolution = false;
  let curSolQNum = null;
  let curSolPart = null;
  let curSolBuf = [];

  const flushSolution = () => {
    if (curSolQNum == null || !curSolBuf.length) return;
    const text = curSolBuf.join('\n').trim();
    if (!text) return;
    const targetSet = getCodeSet(activeCode);
    const effPart = curSolPart === 'auto' ? null : curSolPart;

    // Trích đáp án từ lời giải (vd: "Chọn B", "Đáp án: 23,1", "a) Đúng, b) Sai...", "*B. ...")
    const tfHint = effPart === 'tf' || !effPart ? parseTfStringLocal(text) : null;
    const mcqMatch =
      text.match(/(?:[Cc][Hh][Ọọ][Nn]|[Đđ][Áá][Pp]\s+[Áá][Nn])\s*(?:[:\-]\s*|\s+)\*?\s*([A-F])(?![\p{L}\p{N}])/u) ||
      text.match(/^\s*\*\s*([A-F])[.)]\s+/m) ||
      text.match(/\+\+\s*([A-F])[.)]?\s*\+\+/);
    const shortMatch = text.match(/(?:[Đđ][Áá][Pp]\s+[Ss][Ốố]|[Đđ][Áá][Pp]\s+[Áá][Nn]|[Kk][Ếế][Tt]\s+[Qq][Uu][Ảả])\s*[:\-=]\s*([^\n]+)/u);

    if (tfHint && (effPart === 'tf' || (!effPart && !mcqMatch))) {
      const enc = encodeTfVals(tfHint);
      if (enc) targetSet.recordAnswer('tf', curSolQNum, enc, { overwrite: false });
    } else if (mcqMatch && effPart !== 'short') {
      targetSet.recordAnswer(effPart || 'mcq', curSolQNum, mcqMatch[1].toUpperCase(), { overwrite: false });
    } else if (shortMatch && (effPart === 'short' || !mcqMatch)) {
      const val = normalizeShortAnswerValue(shortMatch[1]);
      if (val && val.length <= 60 && !isPlaceholderKeyValue(val)) {
        targetSet.recordAnswer('short', curSolQNum, val, { overwrite: false });
      }
    }

    // Chỉ lưu lời giải thực sự (bỏ phần lặp lại câu hỏi/phương án nếu chỉ có mỗi "Lời giải:" ở giữa)
    const solMarkerIdx = text.search(/(?:^|\n)\s*(?:\*\*|__)?(?:lời\s+giải|hướng\s+dẫn\s+giải|giải\s+thích)(?:\*\*|__)?\s*[:\-]?/i);
    const cleanExp =
      solMarkerIdx >= 0
        ? text
            .slice(solMarkerIdx)
            .replace(/^\s*(?:\*\*|__)?(?:lời\s+giải|hướng\s+dẫn\s+giải|giải\s+thích)(?:\*\*|__)?\s*[:\-]?\s*/i, '')
            .trim()
        : text;
    if (cleanExp) {
      targetSet.recordExplain(effPart, curSolQNum, cleanExp);
    }
    curSolQNum = null;
    curSolPart = null;
    curSolBuf = [];
  };

  // Xử lý các bảng không gắn lineIndex (vd từ .xlsx)
  for (const tbl of unindexedTables) {
    const tblPart = tbl.partHint || activePart;
    parseTableIntoKeys(tbl, tblPart, activeCode, getCodeSet);
  }

  const pairRegex =
    /(?:[Cc][âÂ][Uu]\s*)?(\d{1,3})\s*(?:[:.\-)]\s*|\s+)([ĐDSTF](?:[\s,\-/]+[ĐDSTF]){3}(?![\p{L}\p{N}])|[ĐDSTF]{4}(?![\p{L}\p{N}])|[A-F](?![\p{L}\p{N}]))/gu;
  const compactPairRegex = /(?<![\p{L}\p{N}])(\d{1,3})([A-F])(?![\p{L}\p{N}])/gu;

  for (let i = scanStart; i < rawLines.length; i += 1) {
    // 1) Bảng cấu trúc gắn tại dòng i (từ .docx / .html)
    if (tablesByLine.has(i)) {
      flushSolution();
      for (const tbl of tablesByLine.get(i)) {
        parseTableIntoKeys(tbl, tbl.partHint || activePart, activeCode, getCodeSet);
      }
    }

    const raw = rawLines[i].trim();
    if (!raw) continue;

    // Bỏ qua chính dòng tiêu đề đáp án đầu tiên
    if (i === scanStart && foundExplicitHeading) {
      if (SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(raw))) {
        inDetailedSolution = true;
      }
      continue;
    }

    // Tiêu đề Hướng dẫn giải chi tiết bên trong khối đáp án
    if (SOLUTION_ONLY_HEADING_RE.test(stripMarkdownWrappers(raw))) {
      flushSolution();
      inDetailedSolution = true;
      activePart = null;
      continue;
    }

    // Tiêu đề Mã đề riêng (vd: "Mã đề 101")
    const codeHeading = detectExamCodeHeading(raw);
    if (codeHeading) {
      flushSolution();
      activeCode = codeHeading;
      activePart = null;
      continue;
    }

    // Tiêu đề Phần (PHẦN I / II / III / IV / TỰ LUẬN)
    const partHint = detectKeySectionPart(raw);
    if (partHint) {
      flushSolution();
      activePart = partHint;
      continue;
    }

    if (activePart === 'essay') continue;

    // 2) Gom bảng Markdown pipe / tab liên tiếp trong văn bản thuần
    const firstCells = splitPipeOrTabRow(raw);
    if (firstCells && !inDetailedSolution) {
      const tableRows = [];
      let j = i;
      while (j < rawLines.length) {
        const lineJ = rawLines[j].trim();
        if (!lineJ) break;
        const cellsJ = splitPipeOrTabRow(lineJ);
        if (!cellsJ) break;
        if (!isPipeDividerCells(cellsJ)) tableRows.push(cellsJ);
        j += 1;
      }
      if (tableRows.length >= 2) {
        const consumed = parseTableIntoKeys(tableRows, activePart, activeCode, getCodeSet);
        if (consumed > 0) {
          i = j - 1;
          continue;
        }
      }
      // Bảng Đúng/Sai 1 dòng "Câu 1 | Đ | S | Đ | S"
      if (firstCells.length >= 5) {
        const qn = parseQuestionNumCell(firstCells[0]);
        if (qn != null) {
          const vals = firstCells.slice(1, 5).map((c) => parseBoolToken(c));
          const enc = encodeTfVals(vals);
          if (enc) {
            getCodeSet(activeCode).recordAnswer('tf', qn, enc);
            continue;
          }
        }
      }
    }

    // 3) Khối Lời giải chi tiết hoặc câu lặp lại trong tệp Đáp án + HDG (Bố cục 5)
    const proseQMatch = stripMarkdownWrappers(raw).match(
      /^(?:câu|bài)\s*(\d{1,3})\s*(?:\(\s*(?:chọn|đáp\s*án)\s*[:\-]?\s*([A-F])\s*\))?\s*[:.)\-]?\s*(.*)$/i
    );
    if (proseQMatch) {
      const qNum = Number(proseQMatch[1]);
      const parenAns = proseQMatch[2] ? proseQMatch[2].toUpperCase() : '';
      const rest = (proseQMatch[3] || '').trim();
      const targetSet = getCodeSet(activeCode);

      if (parenAns) {
        flushSolution();
        targetSet.recordAnswer(activePart === 'auto' ? 'mcq' : (activePart || 'mcq'), qNum, parenAns);
        curSolQNum = qNum;
        curSolPart = activePart;
        curSolBuf = rest ? [rest] : [];
        continue;
      }

      if (inDetailedSolution) {
        flushSolution();
        curSolQNum = qNum;
        curSolPart = activePart;
        curSolBuf = rest ? [rest] : [];
        continue;
      }

      // Dòng gọn kiểu "Câu 1: a) Đúng, b) Sai, c) Đúng, d) Sai" hoặc "Câu 1: ĐSĐS" hoặc "Câu 1: 23,1" hoặc "Câu 1: B"
      if (rest) {
        const mcqOnly = parseMcqLetter(rest);
        const tfOnly = parseTfStringLocal(rest);
        if (tfOnly && (activePart === 'tf' || !mcqOnly)) {
          const enc = encodeTfVals(tfOnly);
          if (enc) {
            targetSet.recordAnswer('tf', qNum, enc);
            continue;
          }
        }
        if (mcqOnly && activePart !== 'short') {
          targetSet.recordAnswer('mcq', qNum, mcqOnly);
          continue;
        }
        if (activePart === 'short' && rest.length <= 80 && !/[A-F][.)]\s+/i.test(rest) && !/[?¿]/.test(rest)) {
          const norm = normalizeShortAnswerValue(rest);
          if (norm) {
            targetSet.recordAnswer('short', qNum, norm);
            continue;
          }
        }
        // Trong chế độ standalone, tệp HDG lặp lại nguyên đề bài + Lời giải -> mở buffer lời giải để gom Chọn X / *X. / Lời giải
        if (standalone) {
          flushSolution();
          curSolQNum = qNum;
          curSolPart = activePart;
          curSolBuf = [rest];
          continue;
        }
      }
    }

    if (inDetailedSolution || (standalone && curSolQNum != null)) {
      if (curSolQNum != null) curSolBuf.push(raw);
      continue;
    }

    // 4) Cặp ngắn trên 1 dòng: "1A 2B 3C 4D" hoặc "1. A   2. B   3. C" hoặc "1: ĐSĐS  2: SĐĐS"
    const targetSet = getCodeSet(activeCode);
    const effPart = activePart === 'auto' ? null : activePart;
    let m;
    pairRegex.lastIndex = 0;
    while ((m = pairRegex.exec(raw)) !== null) {
      const qNum = Number(m[1]);
      if (qNum >= 1 && qNum <= 300) {
        classifyAndRecordCellAnswer(targetSet, effPart, qNum, m[2].trim());
      }
    }
    compactPairRegex.lastIndex = 0;
    while ((m = compactPairRegex.exec(raw)) !== null) {
      const qNum = Number(m[1]);
      if (qNum >= 1 && qNum <= 300 && !targetSet.lookup(effPart || 'mcq', qNum)) {
        classifyAndRecordCellAnswer(targetSet, effPart || 'mcq', qNum, m[2].trim());
      }
    }
  }

  // Xử lý các bảng gắn sau dòng cuối cùng (nếu có)
  if (tablesByLine.has(rawLines.length)) {
    flushSolution();
    for (const tbl of tablesByLine.get(rawLines.length)) {
      parseTableIntoKeys(tbl, tbl.partHint || activePart, activeCode, getCodeSet);
    }
  }
  flushSolution();

  // Tổng hợp các mã đề tìm được
  const namedCodes = Array.from(codeMap.keys()).filter((k) => k !== 'default' && (codeMap.get(k).count > 0 || codeMap.get(k).explains.size > 0));
  const byCode = {};
  let codes = [];
  let selectedCode = null;
  let activeKey = createEmptyKeySet();

  if (namedCodes.length >= 2) {
    codes = namedCodes.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const c of codes) byCode[c] = codeMap.get(c);
    const pref = preferredCode ? String(preferredCode).trim().toUpperCase() : null;
    selectedCode = pref && byCode[pref] ? pref : codes[0];
    activeKey = byCode[selectedCode];
  } else if (namedCodes.length === 1) {
    const only = codeMap.get(namedCodes[0]);
    const def = codeMap.get('default');
    // Gộp default + mã duy nhất
    if (def && def.count > 0) {
      for (const [k, v] of def.answers.entries()) {
        const [p, qn] = k.split(':');
        only.recordAnswer(p === 'any' ? null : p, Number(qn), v, { overwrite: false });
      }
      for (const [k, v] of def.explains.entries()) {
        const [p, qn] = k.split(':');
        if (!only.explains.has(k)) only.recordExplain(p === 'any' ? null : p, Number(qn), v);
      }
    }
    byCode.default = only;
    activeKey = only;
  } else {
    const def = codeMap.get('default') || createEmptyKeySet();
    byCode.default = def;
    activeKey = def;
  }

  const matched = activeKey.count > 0 || activeKey.explains.size > 0;
  if (!matched && !standalone) {
    bodyCutoffLine = rawLines.length;
  }

  return {
    matched,
    codes,
    selectedCode,
    byCode,
    activeKey,
    bodyCutoffLine,
    hasExplicitHeading: foundExplicitHeading && matched,
    warnings,
  };
}

// ---------- Bộ đọc tệp riêng (.docx, .xlsx, .html, .json, .txt, .md) ----------

function xmlLocalName(el) {
  if (!el) return '';
  if (el.localName) return String(el.localName);
  const raw = String(el.nodeName || '');
  const idx = raw.indexOf(':');
  return idx >= 0 ? raw.slice(idx + 1) : raw;
}

function xmlAttr(el, localName) {
  if (!el?.attributes) return null;
  for (let i = 0; i < el.attributes.length; i += 1) {
    const a = el.attributes[i];
    const name = a.localName || (a.name.includes(':') ? a.name.split(':').pop() : a.name);
    if (name === localName) return a.value;
  }
  return null;
}

function xmlChildren(el, localName) {
  const out = [];
  if (!el?.childNodes) return out;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n.nodeType === 1 && xmlLocalName(n) === localName) out.push(n);
  }
  return out;
}

function xmlFirstChild(el, localName) {
  if (!el?.childNodes) return null;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n.nodeType === 1 && xmlLocalName(n) === localName) return n;
  }
  return null;
}

async function parseXmlDoc(xmlStr) {
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser().parseFromString(xmlStr, 'application/xml');
  }
  const xmldom = await import('@xmldom/xmldom');
  const Parser = xmldom.DOMParser || xmldom.default?.DOMParser;
  return new Parser().parseFromString(xmlStr, 'text/xml');
}

function isTruthyXmlAttr(val) {
  if (val == null) return true;
  const s = String(val).trim().toLowerCase();
  return s !== '0' && s !== 'false' && s !== 'none';
}

function isReddishAnswerColor(hexRaw) {
  const hex = String(hexRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return r >= 150 && r - g >= 60 && r - b >= 60;
}

function extractParagraphPlainWithMath(pEl, oleLatexByRelId) {
  const parts = [];
  const walk = (el) => {
    if (!el?.childNodes) return;
    for (let i = 0; i < el.childNodes.length; i += 1) {
      const ch = el.childNodes[i];
      if (ch.nodeType !== 1) continue;
      const ln = xmlLocalName(ch);
      if (ln === 'pPr' || ln === 'drawing') continue;
      if (ln === 'oMath' || ln === 'oMathPara') {
        const latex = convertOmmlNodeToLatex(ch);
        if (latex) parts.push(`$${latex}$`);
        continue;
      }
      if (ln === 'r') {
        const rPr = xmlFirstChild(ch, 'rPr');
        const uEl = rPr ? xmlFirstChild(rPr, 'u') : null;
        const hasUnderline = Boolean(uEl && isTruthyXmlAttr(xmlAttr(uEl, 'val')));
        const hlEl = rPr ? xmlFirstChild(rPr, 'highlight') : null;
        const hlVal = hlEl ? String(xmlAttr(hlEl, 'val') || '').toLowerCase() : '';
        const hasHighlight = Boolean(hlVal) && hlVal !== 'none';
        const colEl = rPr ? xmlFirstChild(rPr, 'color') : null;
        const hasRed = Boolean(colEl && isReddishAnswerColor(xmlAttr(colEl, 'val')));

        let runTxt = '';
        for (let k = 0; k < ch.childNodes.length; k += 1) {
          const rc = ch.childNodes[k];
          if (rc.nodeType !== 1) continue;
          const rln = xmlLocalName(rc);
          if (rln === 't' || rln === 'delText') runTxt += rc.textContent || '';
          else if (rln === 'tab') runTxt += '   ';
          else if (rln === 'br' || rln === 'cr') runTxt += '\n';
          else if (rln === 'object') {
            const oleNode = findDescendantByLocal(rc, 'OLEObject');
            const rId = oleNode ? xmlAttr(oleNode, 'id') : null;
            if (rId && oleLatexByRelId.has(rId)) {
              runTxt += `$${oleLatexByRelId.get(rId)}$`;
            }
          }
        }
        if (runTxt) {
          // Bảo toàn manh mối gạch chân / tô đỏ / highlight trên nhãn lựa chọn (A./B./C./D.) cho tệp Đáp án lặp đề (HDG)
          const trimmedRun = runTxt.trim();
          if ((hasUnderline || hasHighlight || hasRed) && /^[A-F][.)]$/.test(trimmedRun)) {
            parts.push(runTxt.replace(trimmedRun, `++${trimmedRun}++`));
          } else {
            parts.push(runTxt);
          }
        }
        continue;
      }
      if (ln === 'AlternateContent') {
        const choice = xmlFirstChild(ch, 'Choice') || xmlFirstChild(ch, 'Fallback');
        if (choice) walk(choice);
        continue;
      }
      if (ln === 'hyperlink' || ln === 'smartTag' || ln === 'sdt' || ln === 'sdtContent' || ln === 'ins') {
        walk(ch);
      }
    }
  };
  walk(pEl);
  return parts.join('').replace(/[ \t]+/g, ' ').trim();
}

function findDescendantByLocal(el, targetName) {
  if (!el?.childNodes) return null;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const ch = el.childNodes[i];
    if (ch.nodeType !== 1) continue;
    if (xmlLocalName(ch) === targetName) return ch;
    const nested = findDescendantByLocal(ch, targetName);
    if (nested) return nested;
  }
  return null;
}

export async function extractStructuredAnswerDocx(arrayBuffer) {
  const jszipMod = await import('jszip');
  const JSZip = jszipMod.default || jszipMod;
  const zip = await JSZip.loadAsync(arrayBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) return { lines: [], tables: [] };

  // Giải mã trước các MathType OLE trong tệp đáp án (để giữ phân số LaTeX ở đáp án TLN & lời giải)
  const oleLatexByRelId = new Map();
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  if (relsEntry) {
    const relsDoc = await parseXmlDoc(await relsEntry.async('string'));
    const rels = relsDoc?.documentElement ? xmlChildren(relsDoc.documentElement, 'Relationship') : [];
    for (const rel of rels) {
      const id = xmlAttr(rel, 'Id');
      const target = xmlAttr(rel, 'Target') || '';
      if (!id || !/embeddings\/oleObject/i.test(target)) continue;
      const fullPath = target.startsWith('word/') ? target : `word/${target.replace(/^\/+/, '')}`;
      const oleFile = zip.file(fullPath);
      if (!oleFile) continue;
      const decoded = decodeMathTypeOleToLatex(await oleFile.async('uint8array'));
      if (decoded.ok && decoded.latex) {
        oleLatexByRelId.set(id, decoded.latex);
      }
    }
  }

  const xmlDoc = await parseXmlDoc(await docEntry.async('string'));
  const body = xmlDoc?.documentElement ? xmlFirstChild(xmlDoc.documentElement, 'body') : null;
  if (!body) return { lines: [], tables: [] };

  const lines = [];
  const tables = [];

  const handleNode = (ch) => {
    const ln = xmlLocalName(ch);
    if (ln === 'p') {
      const txt = extractParagraphPlainWithMath(ch, oleLatexByRelId);
      if (txt) {
        for (const sub of txt.split('\n')) {
          if (sub.trim()) lines.push(sub.trim());
        }
      }
      return;
    }
    if (ln === 'tbl') {
      const rawRows = [];
      for (const tr of xmlChildren(ch, 'tr')) {
        const row = [];
        for (const tc of xmlChildren(tr, 'tc')) {
          const tcPr = xmlFirstChild(tc, 'tcPr');
          const gsEl = tcPr ? xmlFirstChild(tcPr, 'gridSpan') : null;
          const vmEl = tcPr ? xmlFirstChild(tcPr, 'vMerge') : null;
          const colspan = Math.max(1, Number(gsEl ? xmlAttr(gsEl, 'val') : 1) || 1);
          const vMerge = vmEl ? (xmlAttr(vmEl, 'val') === 'restart' ? 'restart' : 'continue') : null;
          const paragraphs = xmlChildren(tc, 'p')
            .map((p) => extractParagraphPlainWithMath(p, oleLatexByRelId))
            .filter(Boolean);
          row.push({
            text: paragraphs.join('\n').trim(),
            paragraphs,
            colspan,
            rowspan: 1,
            vMerge,
          });
        }
        rawRows.push(row);
      }
      if (rawRows.length) {
        tables.push({ rawRows, lineIndex: lines.length });
      }
      return;
    }
    if (ln === 'sdt') {
      const content = xmlFirstChild(ch, 'sdtContent');
      if (content) {
        for (let j = 0; j < content.childNodes.length; j += 1) {
          const inner = content.childNodes[j];
          if (inner.nodeType === 1) handleNode(inner);
        }
      }
    }
  };

  for (let i = 0; i < body.childNodes.length; i += 1) {
    const ch = body.childNodes[i];
    if (ch.nodeType === 1) handleNode(ch);
  }

  return { lines, tables };
}

function excelColLettersToIndex(letters) {
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return col - 1;
}

function parseExcelCellRef(ref) {
  const m = String(ref || '').match(/^([A-Z]+)(\d+)$/i);
  if (!m) return null;
  return { row: Number(m[2]) - 1, col: excelColLettersToIndex(m[1].toUpperCase()) };
}

export async function extractTablesFromXlsx(arrayBuffer) {
  const jszipMod = await import('jszip');
  const JSZip = jszipMod.default || jszipMod;
  const zip = await JSZip.loadAsync(arrayBuffer);

  // 1) Đọc xl/sharedStrings.xml (nếu có)
  const sharedStrings = [];
  const ssFile = zip.file('xl/sharedStrings.xml');
  if (ssFile) {
    const ssDoc = await parseXmlDoc(await ssFile.async('string'));
    const sis = ssDoc?.documentElement ? xmlChildren(ssDoc.documentElement, 'si') : [];
    for (const si of sis) {
      let s = '';
      const collectT = (node) => {
        if (!node?.childNodes) return;
        for (let i = 0; i < node.childNodes.length; i += 1) {
          const c = node.childNodes[i];
          if (c.nodeType !== 1) continue;
          if (xmlLocalName(c) === 't') s += c.textContent || '';
          else collectT(c);
        }
      };
      collectT(si);
      sharedStrings.push(s);
    }
  }

  // 2) Đọc toàn bộ xl/worksheets/sheet*.xml theo thứ tự số
  const sheetPaths = Object.keys(zip.files)
    .filter((p) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(p))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  const tables = [];
  const lines = [];

  for (const sp of sheetPaths) {
    const xmlStr = await zip.file(sp).async('string');
    const doc = await parseXmlDoc(xmlStr);
    const root = doc?.documentElement;
    if (!root) continue;

    // Đọc <mergeCells>
    const mergeMap = new Map(); // "r,c" -> { colspan, rowspan }
    const coveredByMerge = new Set();
    const mcEl = xmlFirstChild(root, 'mergeCells');
    if (mcEl) {
      for (const mc of xmlChildren(mcEl, 'mergeCell')) {
        const ref = xmlAttr(mc, 'ref') || '';
        const parts = ref.split(':');
        if (parts.length !== 2) continue;
        const a = parseExcelCellRef(parts[0]);
        const b = parseExcelCellRef(parts[1]);
        if (!a || !b) continue;
        const r1 = Math.min(a.row, b.row);
        const r2 = Math.max(a.row, b.row);
        const c1 = Math.min(a.col, b.col);
        const c2 = Math.max(a.col, b.col);
        mergeMap.set(`${r1},${c1}`, { colspan: c2 - c1 + 1, rowspan: r2 - r1 + 1 });
        for (let rr = r1; rr <= r2; rr += 1) {
          for (let cc = c1; cc <= c2; cc += 1) {
            if (rr !== r1 || cc !== c1) coveredByMerge.add(`${rr},${cc}`);
          }
        }
      }
    }

    const sheetData = xmlFirstChild(root, 'sheetData');
    if (!sheetData) continue;

    const cellMatrix = new Map(); // rowIdx -> Map(colIdx -> text)
    let maxRow = -1;
    let maxCol = -1;

    for (const rowEl of xmlChildren(sheetData, 'row')) {
      const explicitRow = Number(xmlAttr(rowEl, 'r')) - 1;
      let autoCol = 0;
      for (const cEl of xmlChildren(rowEl, 'c')) {
        const ref = xmlAttr(cEl, 'r');
        const parsedRef = ref ? parseExcelCellRef(ref) : null;
        const rIdx = parsedRef ? parsedRef.row : explicitRow >= 0 ? explicitRow : maxRow + 1;
        const cIdx = parsedRef ? parsedRef.col : autoCol;
        autoCol = cIdx + 1;

        const cType = xmlAttr(cEl, 't') || '';
        let val = '';
        if (cType === 's') {
          const vEl = xmlFirstChild(cEl, 'v');
          const sIdx = Number(vEl?.textContent?.trim());
          val = Number.isInteger(sIdx) && sharedStrings[sIdx] != null ? sharedStrings[sIdx] : '';
        } else if (cType === 'inlineStr') {
          const isEl = xmlFirstChild(cEl, 'is');
          val = isEl ? (isEl.textContent || '') : '';
        } else {
          const vEl = xmlFirstChild(cEl, 'v');
          val = vEl ? (vEl.textContent || '') : '';
        }
        val = String(val).trim();
        if (!cellMatrix.has(rIdx)) cellMatrix.set(rIdx, new Map());
        cellMatrix.get(rIdx).set(cIdx, val);
        if (rIdx > maxRow) maxRow = rIdx;
        if (cIdx > maxCol) maxCol = cIdx;
      }
    }

    if (maxRow < 0 || maxCol < 0) continue;

    // Tách các khối bảng liên tục (ngăn bởi hàng hoàn toàn rỗng hoặc dòng tiêu đề phần 1 ô duy nhất)
    let curBlockRows = [];
    const flushBlock = () => {
      if (curBlockRows.length >= 2) {
        tables.push({ rawRows: curBlockRows, lineIndex: lines.length });
      } else if (curBlockRows.length === 1) {
        const txt = curBlockRows[0].map((c) => c.text).filter(Boolean).join(' | ');
        if (txt) lines.push(txt);
      }
      curBlockRows = [];
    };

    for (let r = 0; r <= maxRow; r += 1) {
      const rowMap = cellMatrix.get(r);
      const nonEmptyCols = rowMap ? Array.from(rowMap.entries()).filter(([, v]) => Boolean(v)) : [];
      if (!nonEmptyCols.length) {
        flushBlock();
        continue;
      }
      // Dòng 1 ô tiêu đề phần (vd "PHẦN I...", "PHẦN II...") -> đẩy ra lines để kích hoạt activePart!
      if (
        nonEmptyCols.length === 1 &&
        (detectKeySectionPart(nonEmptyCols[0][1]) || detectExamCodeHeading(nonEmptyCols[0][1]) || isAnswerKeyHeadingLine(nonEmptyCols[0][1]))
      ) {
        flushBlock();
        lines.push(nonEmptyCols[0][1]);
        continue;
      }
      const rawRow = [];
      for (let c = 0; c <= maxCol; c += 1) {
        if (coveredByMerge.has(`${r},${c}`)) continue;
        const merge = mergeMap.get(`${r},${c}`) || { colspan: 1, rowspan: 1 };
        const txt = rowMap?.get(c) || '';
        rawRow.push({
          text: txt,
          paragraphs: txt ? txt.split('\n') : [],
          colspan: merge.colspan,
          rowspan: merge.rowspan,
        });
      }
      curBlockRows.push(rawRow);
    }
    flushBlock();
  }

  return { lines, tables };
}

export function extractStructuredAnswerHtml(htmlString) {
  const html = String(htmlString || '');
  const lines = [];
  const tables = [];

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    doc.querySelectorAll('script, style, noscript, iframe, object').forEach((el) => el.remove());

    const walk = (node) => {
      if (!node || node.nodeType !== 1) return;
      const tag = node.tagName;
      if (tag === 'TABLE') {
        const rawRows = [];
        for (const tr of node.querySelectorAll(':scope > tr, :scope > thead > tr, :scope > tbody > tr, :scope > tfoot > tr')) {
          const row = [];
          for (const cell of tr.children) {
            if (cell.tagName !== 'TD' && cell.tagName !== 'TH') continue;
            const colspan = Math.max(1, Number(cell.getAttribute('colspan')) || 1);
            const rowspan = Math.max(1, Number(cell.getAttribute('rowspan')) || 1);
            const text = (cell.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
            row.push({ text, paragraphs: text ? text.split('\n') : [], colspan, rowspan });
          }
          if (row.length) rawRows.push(row);
        }
        if (rawRows.length) tables.push({ rawRows, lineIndex: lines.length });
        return;
      }
      if (/^(?:P|DIV|H[1-6]|LI|PRE|BLOCKQUOTE)$/.test(tag) && !node.querySelector('table')) {
        const txt = (node.textContent || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').trim();
        if (txt) lines.push(txt);
        return;
      }
      for (const ch of node.children) walk(ch);
    };
    if (doc.body) walk(doc.body);
    return { lines, tables };
  }

  // Fallback chạy trong Node không có DOMParser HTML: tách <table> và đoạn văn theo đúng thứ tự
  const cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  const tableRe = /<table\b[^>]*>([\s\S]*?)<\/table>/gi;
  let lastIdx = 0;
  let tm;
  const pushTextChunk = (chunk) => {
    const plain = cleanHtmlToMarkdown(chunk, { stripAllHtml: true, inline: false });
    for (const ln of plain.split('\n')) {
      if (ln.trim()) lines.push(ln.trim());
    }
  };

  while ((tm = tableRe.exec(cleaned)) !== null) {
    if (tm.index > lastIdx) pushTextChunk(cleaned.slice(lastIdx, tm.index));
    const tblInner = tm[1];
    const rawRows = [];
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trm;
    while ((trm = trRe.exec(tblInner)) !== null) {
      const row = [];
      const tdRe = /<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let tdm;
      while ((tdm = tdRe.exec(trm[1])) !== null) {
        const attrs = tdm[2] || '';
        const csM = attrs.match(/\bcolspan\s*=\s*["']?(\d+)/i);
        const rsM = attrs.match(/\browspan\s*=\s*["']?(\d+)/i);
        const text = cleanHtmlToMarkdown(tdm[3], { stripAllHtml: true, inline: true });
        row.push({
          text,
          paragraphs: text ? [text] : [],
          colspan: Math.max(1, Number(csM?.[1]) || 1),
          rowspan: Math.max(1, Number(rsM?.[1]) || 1),
        });
      }
      if (row.length) rawRows.push(row);
    }
    if (rawRows.length) tables.push({ rawRows, lineIndex: lines.length });
    lastIdx = tm.index + tm[0].length;
  }
  if (lastIdx < cleaned.length) pushTextChunk(cleaned.slice(lastIdx));

  return { lines, tables };
}

function parseJsonAnswerKey(rawText, preferredCode = null) {
  let parsed;
  try {
    parsed = JSON.parse(String(rawText || '').trim());
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const byCode = {};
  const fillKeySetFromObj = (ks, obj) => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      obj.forEach((item, idx) => {
        if (!item || typeof item !== 'object') return;
        const qNum = Number(item.q_num || item.qNum || item.number || idx + 1);
        const part = ['mcq', 'tf', 'short'].includes(item.qtype) ? item.qtype : null;
        const ans = item.answer ?? item.dap_an ?? item.key;
        if (ans != null) {
          if (typeof ans === 'object' && Number.isInteger(ans.index)) {
            ks.recordAnswer('mcq', qNum, LETTERS[ans.index] || '');
          } else if (typeof ans === 'object' && Array.isArray(ans.values)) {
            ks.recordAnswer('tf', qNum, encodeTfVals(ans.values));
          } else if (typeof ans === 'object' && Array.isArray(ans.accepted)) {
            ks.recordAnswer('short', qNum, ans.accepted.join(' | '));
          } else {
            classifyAndRecordCellAnswer(ks, part, qNum, String(ans));
          }
        }
        if (typeof item.explain === 'string' && item.explain.trim()) {
          ks.recordExplain(part, qNum, item.explain.trim());
        }
      });
      return;
    }

    for (const part of ['mcq', 'tf', 'short']) {
      if (obj[part] && typeof obj[part] === 'object') {
        for (const [k, v] of Object.entries(obj[part])) {
          const qn = parseQuestionNumCell(k, { allowThreeDigit: true });
          if (qn != null) classifyAndRecordCellAnswer(ks, part, qn, String(v ?? ''));
        }
      }
    }
    for (const [k, v] of Object.entries(obj)) {
      if (['mcq', 'tf', 'short', 'codes', 'byCode', 'title'].includes(k)) continue;
      const qn = parseQuestionNumCell(k, { allowThreeDigit: true });
      if (qn != null && (typeof v === 'string' || typeof v === 'number')) {
        classifyAndRecordCellAnswer(ks, null, qn, String(v));
      }
    }
  };

  if (parsed.codes && typeof parsed.codes === 'object' && !Array.isArray(parsed.codes)) {
    const codes = Object.keys(parsed.codes);
    for (const c of codes) {
      const ks = createEmptyKeySet();
      fillKeySetFromObj(ks, parsed.codes[c]);
      byCode[c.toUpperCase()] = ks;
    }
    const normCodes = Object.keys(byCode);
    const pref = preferredCode ? String(preferredCode).trim().toUpperCase() : null;
    const selectedCode = pref && byCode[pref] ? pref : normCodes[0] || null;
    const activeKey = selectedCode ? byCode[selectedCode] : createEmptyKeySet();
    return {
      matched: activeKey.count > 0,
      codes: normCodes.length >= 2 ? normCodes : [],
      selectedCode: normCodes.length >= 2 ? selectedCode : null,
      byCode: normCodes.length >= 2 ? byCode : { default: activeKey },
      activeKey,
      warnings: [],
    };
  }

  const ks = createEmptyKeySet();
  fillKeySetFromObj(ks, parsed.questions || parsed.answers || parsed);
  return {
    matched: ks.count > 0 || ks.explains.size > 0,
    codes: [],
    selectedCode: null,
    byCode: { default: ks },
    activeKey: ks,
    warnings: [],
  };
}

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
      const buf = await file.arrayBuffer();
      const extracted = await extractStructuredAnswerDocx(buf);
      effLines = extracted.lines;
      effTables = extracted.tables;
    } else if (ext === 'xlsx') {
      const buf = await file.arrayBuffer();
      const extracted = await extractTablesFromXlsx(buf);
      effLines = extracted.lines;
      effTables = extracted.tables;
    } else if (ext === 'html' || ext === 'htm') {
      const html = await file.text();
      const extracted = extractStructuredAnswerHtml(html);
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

  return parseAnswerKeyCore({
    lines: effLines,
    tables: effTables,
    standalone: effStandalone,
    preferredCode,
  });
}

function questionHasAnswer(q) {
  if (!q) return false;
  if (q.qtype === 'mcq') return Number.isInteger(q.answer?.index);
  if (q.qtype === 'tf') {
    return Array.isArray(q.answer?.values) && q.answer.values.length === 4 && q.answer.values.every((v) => typeof v === 'boolean');
  }
  if (q.qtype === 'short') {
    return Array.isArray(q.answer?.accepted) && q.answer.accepted.some((s) => String(s || '').trim().length > 0);
  }
  return false;
}

function lookupFromKeySet(answerKeySet, partHint, qNum) {
  if (!answerKeySet) return '';
  if (typeof answerKeySet.lookup === 'function') {
    return answerKeySet.lookup(partHint, qNum) || '';
  }
  if (answerKeySet.answers instanceof Map) {
    return answerKeySet.answers.get(`${partHint}:${qNum}`) || answerKeySet.answers.get(`any:${qNum}`) || '';
  }
  return '';
}

function lookupExplainFromKeySet(answerKeySet, partHint, qNum) {
  if (!answerKeySet) return '';
  if (typeof answerKeySet.lookupExplain === 'function') {
    return answerKeySet.lookupExplain(partHint, qNum) || '';
  }
  if (answerKeySet.explains instanceof Map) {
    return answerKeySet.explains.get(`${partHint}:${qNum}`) || answerKeySet.explains.get(`any:${qNum}`) || '';
  }
  return '';
}

/**
 * Ghép không phá hủy đáp án & lời giải từ AnswerKeySet vào danh sách questions[].
 * Khớp ưu tiên (partHint/qtype, sourceQNum) -> fallback thứ tự 1-based trong từng dạng (mcq / tf / short).
 */
export function mergeAnswerKeyIntoQuestions(questions, answerKeySet) {
  const list = Array.isArray(questions) ? questions : [];
  if (!list.length || !answerKeySet) {
    const missing = list.filter((q) => !questionHasAnswer(q)).length;
    return {
      questions: list.map((q) => ({ ...q })),
      matchedCount: 0,
      overwrittenCount: 0,
      missingAfterCount: missing,
      explainsAddedCount: 0,
    };
  }

  const partOrdinals = { mcq: 0, tf: 0, short: 0 };
  let matchedCount = 0;
  let overwrittenCount = 0;
  let explainsAddedCount = 0;

  const merged = list.map((origQ, idx) => {
    const q = {
      ...origQ,
      answer: origQ.answer ? { ...origQ.answer } : origQ.answer,
    };
    const part = ['mcq', 'tf', 'short'].includes(q.qtype) ? q.qtype : 'mcq';
    partOrdinals[part] += 1;

    const candidates = [];
    if (Number.isInteger(q.sourceQNum) && q.sourceQNum > 0) candidates.push(q.sourceQNum);
    if (!candidates.includes(partOrdinals[part])) candidates.push(partOrdinals[part]);
    if (!candidates.includes(idx + 1)) candidates.push(idx + 1);

    let rawAns = '';
    let matchedNum = null;
    for (const num of candidates) {
      const hit = lookupFromKeySet(answerKeySet, part, num);
      if (hit) {
        rawAns = hit;
        matchedNum = num;
        break;
      }
    }

    const hadAnswerBefore = questionHasAnswer(q);
    let applied = false;

    if (rawAns) {
      if (part === 'mcq') {
        const letter = parseMcqLetter(rawAns);
        const optLen = Array.isArray(q.options) ? q.options.length : 4;
        const ansIdx = letter ? LETTERS.indexOf(letter) : -1;
        if (ansIdx >= 0 && ansIdx < optLen) {
          if (hadAnswerBefore && q.answer.index !== ansIdx) overwrittenCount += 1;
          q.answer = { index: ansIdx };
          applied = true;
        }
      } else if (part === 'tf') {
        const vals = parseTfStringLocal(rawAns);
        if (vals && vals.some((v) => typeof v === 'boolean')) {
          const prev = Array.isArray(q.answer?.values) ? q.answer.values : [null, null, null, null];
          const nextVals = [0, 1, 2, 3].map((k) => (typeof vals[k] === 'boolean' ? vals[k] : prev[k] ?? null));
          if (hadAnswerBefore && JSON.stringify(prev) !== JSON.stringify(nextVals)) overwrittenCount += 1;
          q.answer = { values: nextVals };
          applied = true;
        }
      } else if (part === 'short') {
        const accepted = normalizeShortAnswerValue(rawAns)
          .split('|')
          .map((s) => s.trim())
          .filter((s) => s && !isPlaceholderKeyValue(s));
        if (accepted.length) {
          const prev = Array.isArray(q.answer?.accepted) ? q.answer.accepted.filter(Boolean) : [];
          if (hadAnswerBefore && JSON.stringify(prev) !== JSON.stringify(accepted)) overwrittenCount += 1;
          q.answer = { accepted };
          applied = true;
        }
      }
    }

    if (applied) matchedCount += 1;

    // Ghép thêm lời giải nếu câu chưa có explain
    if (!q.explain) {
      const expNum = matchedNum || candidates[0];
      let expStr = lookupExplainFromKeySet(answerKeySet, part, expNum);
      if (!expStr && candidates[1] && candidates[1] !== expNum) {
        expStr = lookupExplainFromKeySet(answerKeySet, part, candidates[1]);
      }
      if (expStr) {
        q.explain = markdownToDoc(cleanHtmlToMarkdown(expStr, { inline: false }));
        explainsAddedCount += 1;
      }
    }

    return q;
  });

  const missingAfterCount = merged.filter((q) => !questionHasAnswer(q)).length;
  return {
    questions: merged,
    matchedCount,
    overwrittenCount,
    missingAfterCount,
    explainsAddedCount,
  };
}
