// src/features/upload/marker/doc-markers.js — Tái dựng tài liệu Lý thuyết / Tóm tắt nguyên văn từ sections line-index của AI nhẹ.
import { sanitizeDoc } from '../../editor/doc.js';
import { markdownToDoc } from '../../editor/markdown-bridge.js';
import { buildGfmTableLines } from '../shared/quiz-tokens.js';

function sliceDocLines(lines, start1, end1) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const s = Math.max(1, Number(start1) || 1);
  const e = Math.min(lines.length, Math.max(s, Number(end1) || s));
  return lines.slice(s - 1, e);
}

function splitRowIntoCells(line) {
  if (line.includes('|')) {
    return line.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  }
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim());
  }
  if (/\s{2,}/.test(line)) {
    return line.split(/\s{2,}/).map((c) => c.trim());
  }
  return [line];
}

function formatLinesAsGfmTable(rawLines) {
  if (!Array.isArray(rawLines) || !rawLines.length) return '';
  // Nếu đã là bảng GFM hợp lệ (có hàng phân cách | --- | ở dòng 2) -> giữ nguyên 100%
  if (
    rawLines.length >= 2 &&
    rawLines[0].includes('|') &&
    /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(rawLines[1].trim())
  ) {
    return rawLines.join('\n');
  }

  const parsedRows = [];
  for (const raw of rawLines) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const cells = splitRowIntoCells(s);
    if (cells.length >= 2 && cells.every((c) => !c || /^:?-+:?$/.test(c))) continue;
    parsedRows.push(cells);
  }

  if (parsedRows.length < 2) {
    return rawLines.join('\n');
  }
  const outLines = buildGfmTableLines(parsedRows, { maxCols: 20 });
  return outLines.length ? outLines.join('\n') : rawLines.join('\n');
}

function renderSectionToMarkdown(role, nonEmpty) {
  if (role === 'h2') {
    const headingText = nonEmpty.join(' ').replace(/^#{1,4}\s+/, '').trim();
    return `## ${headingText}`;
  }
  if (role === 'h3') {
    const headingText = nonEmpty.join(' ').replace(/^#{1,4}\s+/, '').trim();
    return `### ${headingText}`;
  }
  if (role === 'bullet_list') {
    return nonEmpty.map((l) => `- ${l.replace(/^[-*•+–—]\s*/, '').trim()}`).join('\n');
  }
  if (role === 'numbered_list') {
    return nonEmpty.map((l, idx) => `${idx + 1}. ${l.replace(/^\d+[.)]\s*/, '').trim()}`).join('\n');
  }
  if (role === 'quote') {
    return nonEmpty.map((l) => `> ${l.replace(/^>\s*/, '')}`).join('\n');
  }
  if (role === 'code') {
    const cleaned = nonEmpty.join('\n').replace(/^```[a-z]*\n?|\n?```$/g, '');
    return `\`\`\`\n${cleaned}\n\`\`\``;
  }
  if (role === 'formula_block') {
    const cleaned = nonEmpty.join('\n').replace(/^\$\$|\$\$$/g, '').trim();
    return `$$\n${cleaned}\n$$`;
  }
  if (role === 'table') {
    return formatLinesAsGfmTable(nonEmpty);
  }
  return nonEmpty.join('\n');
}

/**
 * Tái dựng tài liệu Lý thuyết / Tóm tắt nguyên văn (không mất chữ) từ sections line-index của AI nhẹ.
 */
export function applyScanMarkersToDoc(chunkEntries) {
  let title = '';
  const mdBlocks = [];

  for (const entry of chunkEntries || []) {
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    const res = entry?.result;
    if (!res || !Array.isArray(res.sections)) continue;
    if (!title && res.title) title = String(res.title).trim();

    const covered = new Set();
    const sortedSections = [...res.sections].sort((a, b) => a.start_line - b.start_line);

    for (const sec of sortedSections) {
      const rawSlice = sliceDocLines(lines, sec.start_line, sec.end_line);
      for (let ln = sec.start_line; ln <= sec.end_line; ln += 1) covered.add(ln);

      const nonEmpty = rawSlice.map((l) => l.trim()).filter(Boolean);
      if (!nonEmpty.length) continue;
      mdBlocks.push(renderSectionToMarkdown(sec.role, nonEmpty));
    }

    // Bảo toàn tuyệt đối mọi dòng có nội dung mà AI lỡ bỏ sót không đánh dấu
    const leftover = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (!covered.has(i + 1) && lines[i].trim()) {
        leftover.push(lines[i].trim());
      }
    }
    if (leftover.length) {
      mdBlocks.push(leftover.join('\n'));
    }
  }

  const markdown = mdBlocks.join('\n\n').trim();
  const doc = sanitizeDoc(markdownToDoc(markdown));
  return { title, markdown, doc, warnings: [] };
}
