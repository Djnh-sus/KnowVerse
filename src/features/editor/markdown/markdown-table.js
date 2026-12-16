// src/features/editor/markdown/markdown-table.js — Nhận diện & phân tích bảng Markdown (GFM Pipe Table) an toàn với LaTeX & inline code.
import { parseInlineMarkdown } from './markdown-inline.js';

function trySkipProtectedToken(s, i, includeBrackets) {
  const pairs = includeBrackets
    ? [
        ['\\(', '\\)'],
        ['\\[', '\\]'],
        ['$$', '$$'],
        ['$', '$'],
      ]
    : [
        ['$$', '$$'],
        ['$', '$'],
      ];

  for (const [open, close] of pairs) {
    if (!s.startsWith(open, i)) continue;
    if (open === '$' && s[i + 1] === '$') continue;
    const end = s.indexOf(close, i + open.length);
    if (end > i + open.length) {
      return { text: s.slice(i, end + close.length), nextIdx: end + close.length };
    }
  }

  if (s[i] === '`') {
    const delim = s[i + 1] === '`' ? '``' : '`';
    const end = s.indexOf(delim, i + delim.length);
    if (end > i + delim.length) {
      return { text: s.slice(i, end + delim.length), nextIdx: end + delim.length };
    }
  }
  return null;
}

export function splitPipeRow(rawLine) {
  let s = String(rawLine || '').trim();
  if (!s) return [];
  if (s.startsWith('|')) s = s.slice(1);
  // Chỉ cắt dấu | cuối nếu không bị escape bằng số lẻ dấu \
  if (s.endsWith('|')) {
    let slashCount = 0;
    for (let k = s.length - 2; k >= 0 && s[k] === '\\'; k -= 1) slashCount += 1;
    if (slashCount % 2 === 0) s = s.slice(0, -1);
  }

  const cells = [];
  let cur = '';
  let i = 0;
  while (i < s.length) {
    // Giữ nguyên cụm công thức toán $...$, $$...$$, \(...\), \[...\] & inline code (tránh cắt nhầm |x| hay P(A|B))
    const protectedHit = trySkipProtectedToken(s, i, true);
    if (protectedHit) {
      cur += protectedHit.text;
      i = protectedHit.nextIdx;
      continue;
    }
    // Escaped pipe \| -> literal |
    if (s[i] === '\\' && s[i + 1] === '|') {
      cur += '|';
      i += 2;
      continue;
    }
    if (s[i] === '|') {
      cells.push(cur.trim());
      cur = '';
      i += 1;
      continue;
    }
    cur += s[i];
    i += 1;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparatorLine(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed || !trimmed.includes('|') || !trimmed.includes('-')) return false;
  const cells = splitPipeRow(trimmed);
  if (!cells.length) return false;
  if (cells.length === 1) {
    return trimmed.startsWith('|') && trimmed.endsWith('|') && /^:?-{2,}:?$/.test(cells[0]);
  }
  return cells.every((c) => /^:?-{1,}:?$/.test(c));
}

export function isPipeTableStart(lines, idx) {
  if (!Array.isArray(lines) || idx < 0 || idx + 1 >= lines.length) return false;
  const headTrim = String(lines[idx] || '').trim();
  if (!headTrim || !headTrim.includes('|')) return false;
  if (/^(?:```|>|#{1,6}\s+)/.test(headTrim)) return false;
  if (!isTableSeparatorLine(lines[idx + 1])) return false;
  const headCells = splitPipeRow(headTrim);
  const sepCells = splitPipeRow(lines[idx + 1]);
  if (!headCells.length || !sepCells.length) return false;
  if (sepCells.length === 1) {
    return headCells.length === 1 && headTrim.startsWith('|') && headTrim.endsWith('|');
  }
  return true;
}

export function hasMarkdownPipeTable(text) {
  const str = String(text || '');
  if (!str.includes('|') || !str.includes('-')) return false;
  const lines = str.replace(/\r\n?/g, '\n').split('\n');
  for (let idx = 0; idx < lines.length - 1; idx += 1) {
    if (isPipeTableStart(lines, idx)) return true;
  }
  return false;
}

function splitCellLinesOnBr(rawCell) {
  const s = String(rawCell || '');
  if (!/<br\s*\/?>/i.test(s)) return [s];
  const segments = [];
  let cur = '';
  let i = 0;
  while (i < s.length) {
    const protectedHit = trySkipProtectedToken(s, i, false);
    if (protectedHit) {
      cur += protectedHit.text;
      i = protectedHit.nextIdx;
      continue;
    }
    if (s[i] === '<') {
      const brMatch = s.slice(i).match(/^<br\s*\/?>/i);
      if (brMatch) {
        segments.push(cur);
        cur = '';
        i += brMatch[0].length;
        continue;
      }
    }
    cur += s[i];
    i += 1;
  }
  segments.push(cur);
  return segments;
}

function buildTableCellNode(cellType, rawCell) {
  const segments = splitCellLinesOnBr(rawCell);
  const content = [];
  segments.forEach((seg, idx) => {
    const parsed = parseInlineMarkdown(seg.trim());
    if (parsed.length) content.push(...parsed);
    if (idx < segments.length - 1) content.push({ type: 'hardBreak' });
  });
  return {
    type: cellType,
    attrs: { colspan: 1, rowspan: 1 },
    content: [{ type: 'paragraph', ...(content.length ? { content } : {}) }],
  };
}

export function parsePipeTableBlock(lines, startIdx) {
  const headerCells = splitPipeRow(lines[startIdx]);
  const sepCells = splitPipeRow(lines[startIdx + 1]);
  const colCount = Math.max(1, Math.min(20, Math.max(headerCells.length, sepCells.length)));
  const rows = [];

  const headerRowContent = [];
  for (let c = 0; c < colCount; c += 1) {
    headerRowContent.push(buildTableCellNode('tableHeader', headerCells[c] ?? ''));
  }
  rows.push({ type: 'tableRow', content: headerRowContent });

  let i = startIdx + 2;
  while (i < lines.length) {
    const rowTrim = lines[i].trim();
    if (
      !rowTrim ||
      !rowTrim.includes('|') ||
      /^```/.test(rowTrim) ||
      rowTrim.startsWith('$$') ||
      /^#{1,6}\s+/.test(rowTrim) ||
      /^>\s?/.test(rowTrim) ||
      /^(-{3,}|\*{3,}|_{3,})$/.test(rowTrim)
    ) {
      break;
    }
    if (rows.length < 80) {
      const bodyCells = splitPipeRow(lines[i]);
      const bodyRowContent = [];
      for (let c = 0; c < colCount; c += 1) {
        bodyRowContent.push(buildTableCellNode('tableCell', bodyCells[c] ?? ''));
      }
      rows.push({ type: 'tableRow', content: bodyRowContent });
    }
    i += 1;
  }

  return { node: { type: 'table', content: rows }, nextIdx: i };
}
