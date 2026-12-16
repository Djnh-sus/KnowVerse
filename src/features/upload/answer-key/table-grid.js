// src/features/upload/answer-key/table-grid.js — Chuẩn hóa bảng đáp án sang lưới 2D (colspan/rowspan/vMerge), tách đáp án/giải thích trong ô & lọc bảng metadata.
import { stripMarkdownWrappers } from '../shared/quiz-tokens.js';

function normalizeRawTableRows(tbl) {
  if (Array.isArray(tbl.rawRows)) return tbl.rawRows;
  if (!Array.isArray(tbl.rows)) return [];
  return tbl.rows.map((r) =>
    (Array.isArray(r) ? r : []).map((c) =>
      typeof c === 'object' && c !== null
        ? {
            text: String(c.text ?? '').trim(),
            paragraphs: c.paragraphs || [],
            colspan: Math.max(1, Number(c.colspan) || 1),
            rowspan: Math.max(1, Number(c.rowspan) || 1),
            vMerge: c.vMerge || null,
          }
        : {
            text: String(c ?? '').trim(),
            paragraphs: [String(c ?? '').trim()].filter(Boolean),
            colspan: 1,
            rowspan: 1,
            vMerge: null,
          }
    )
  );
}

export function normalizeTableToGrid(tbl) {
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

  const rawRows = normalizeRawTableRows(tbl);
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
          grid[r + dr][col + dc] = dr === 0 && dc === 0 && cell.vMerge !== 'continue' ? text : '';
        }
      }
      if (cs > 1) rowSpanStarts.push({ r, col, cs, text });
      col += cs;
    }
  }

  const colCount = grid.reduce((mx, r) => Math.max(mx, r.length), 0);
  for (const row of grid) {
    while (row.length < colCount) row.push('');
  }
  return { rawRows, grid, colCount, rowSpanStarts };
}

export function parseQuestionNumCell(cellText, { allowThreeDigit = false } = {}) {
  const s = stripMarkdownWrappers(cellText);
  if (!s) return null;
  const m = s.match(/^(?:câu|bài)?\s*(\d{1,3})\s*[.:)]?$/i);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isInteger(n) || n < 1) return null;
  if (!allowThreeDigit && n >= 100 && !/^(?:câu|bài)\s*\d/i.test(s)) return null;
  return n <= 300 ? n : null;
}

export function looksLikeExamCodeToken(cellText) {
  const s = stripMarkdownWrappers(cellText);
  if (!s) return null;
  const m = s.match(/^(?:mã\s+đề|đề)\s*[:\-]?\s*([A-Za-z0-9]{2,6})$/i) || s.match(/^(\d{3,4})$/);
  if (!m) return null;
  const tok = m[1].toUpperCase();
  // Loại năm học (2024, 2025, 2026...)
  if (/^20[1-3]\d$/.test(tok)) return null;
  return tok;
}

export function isNonAnswerHeaderCell(text) {
  const s = stripMarkdownWrappers(text).toLowerCase();
  return /^(?:câu|bài|stt|câu\s*hỏi|câu\s*\\?\s*mã\s*đề|mã\s*đề\s*\\?\s*câu|mã\s*đề|đáp\s*án|đáp\s*số|chọn|trả\s*lời|kết\s*quả|phương\s*án|ý|mệnh\s*đề)$/.test(s);
}

export function isSkipMetadataRow(rowCells) {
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

export function isEssayRubricTable(grid) {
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

export function splitCellAnswerAndExplain(cellObj, fallbackText) {
  const paras =
    Array.isArray(cellObj?.paragraphs) && cellObj.paragraphs.length > 1
      ? cellObj.paragraphs.map((p) => p.trim()).filter(Boolean)
      : String(fallbackText || '')
          .split('\n')
          .map((p) => p.trim())
          .filter(Boolean);
  if (paras.length <= 1) {
    return { ans: (paras[0] || fallbackText || '').trim(), exp: '' };
  }
  const first = paras[0];
  const rest = paras.slice(1).join('\n').trim();
  if (
    first.length <= 40 &&
    (/^(?:\(|hướng\s+dẫn|lời\s+giải|giải\s+thích|vì|do\b|ta\s+có)/i.test(rest) || rest.length > first.length + 12)
  ) {
    return { ans: first, exp: rest.replace(/^\(([\s\S]+)\)$/, '$1').trim() };
  }
  return { ans: paras.join(' '), exp: '' };
}
