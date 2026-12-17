// src/features/editor/markdown/markdown-blocks.js — Phân tích cấu trúc khối Markdown thành TipTap Doc JSON đã làm sạch.
import { sanitizeDoc, sanitizeLatex, isSafeStoragePath } from '../doc/doc-sanitize.js';
import { parseInlineMarkdown } from './markdown-inline.js';
import { isPipeTableStart, parsePipeTableBlock } from './markdown-table.js';

function makeParagraphFromLines(lines) {
  const content = [];
  lines.forEach((rawLine, idx) => {
    const cleanLine = rawLine.replace(/ {2,}$/, '');
    const parsed = parseInlineMarkdown(cleanLine);
    content.push(...parsed);
    if (idx < lines.length - 1) {
      content.push({ type: 'hardBreak' });
    }
  });
  return { type: 'paragraph', ...(content.length ? { content } : {}) };
}

function parseFencedCodeBlock(lines, startIdx) {
  const codeLines = [];
  let i = startIdx + 1;
  while (i < lines.length && !/^```/.test(lines[i].trim())) {
    codeLines.push(lines[i]);
    i += 1;
  }
  if (i < lines.length) i += 1;
  const text = codeLines.join('\n');
  return {
    node: { type: 'codeBlock', content: text ? [{ type: 'text', text }] : [] },
    nextIdx: i,
  };
}

function parseMathBlock(lines, startIdx) {
  const trimmed = lines[startIdx].trim();
  const openTok = trimmed.startsWith('$$') ? '$$' : '\\[';
  const closeTok = openTok === '$$' ? '$$' : '\\]';
  if (trimmed.length > openTok.length + closeTok.length && trimmed.endsWith(closeTok)) {
    const latex = sanitizeLatex(trimmed.slice(openTok.length, -closeTok.length).trim());
    return { node: { type: 'mathBlock', attrs: { latex } }, nextIdx: startIdx + 1 };
  }
  const mathLines = [];
  const firstRest = trimmed.slice(openTok.length).trim();
  if (firstRest) mathLines.push(firstRest);
  let i = startIdx + 1;
  while (i < lines.length) {
    const cur = lines[i].trim();
    if (cur.endsWith(closeTok)) {
      const lastPart = cur.slice(0, -closeTok.length).trim();
      if (lastPart) mathLines.push(lastPart);
      i += 1;
      break;
    }
    mathLines.push(lines[i]);
    i += 1;
  }
  return {
    node: { type: 'mathBlock', attrs: { latex: sanitizeLatex(mathLines.join('\n').trim()) } },
    nextIdx: i,
  };
}

function parseBlockquoteBlock(lines, startIdx) {
  const quoteLines = [];
  let i = startIdx;
  while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
    quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
    i += 1;
  }
  const innerDoc = markdownToDoc(quoteLines.join('\n'));
  return { node: { type: 'blockquote', content: innerDoc.content }, nextIdx: i };
}

function parseListBlock(lines, startIdx, itemRe, listType) {
  const items = [];
  let i = startIdx;
  while (i < lines.length && itemRe.test(lines[i].trim())) {
    const text = lines[i].trim().replace(itemRe, '');
    items.push({ type: 'listItem', content: [makeParagraphFromLines([text])] });
    i += 1;
  }
  return { node: { type: listType, content: items }, nextIdx: i };
}

function isParagraphBreakLine(lines, idx) {
  const curTrim = lines[idx].trim();
  return (
    !curTrim ||
    /^```/.test(curTrim) ||
    curTrim.startsWith('$$') ||
    /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
    /^#{1,6}\s+/.test(curTrim) ||
    /^!\[([^\]]*)\]\(([^)]+)\)$/.test(curTrim) ||
    /^>\s?/.test(curTrim) ||
    /^[-*+]\s+/.test(curTrim) ||
    /^\d+[.)]\s+/.test(curTrim) ||
    isPipeTableStart(lines, idx)
  );
}

const INLINE_KV_IMG_RE = /!\[([^\]]*)\]\(([^)]+)\)/g;

function pushParagraphOrImageBlocks(paraLines, blocks) {
  let pendingLines = [];
  const flushPending = () => {
    if (pendingLines.length) {
      blocks.push(makeParagraphFromLines(pendingLines));
      pendingLines = [];
    }
  };

  for (const rawLine of paraLines) {
    if (!rawLine.includes('![') || !rawLine.includes('](')) {
      pendingLines.push(rawLine);
      continue;
    }
    INLINE_KV_IMG_RE.lastIndex = 0;
    let lastIdx = 0;
    let matchedSafe = false;
    let m;
    while ((m = INLINE_KV_IMG_RE.exec(rawLine)) !== null) {
      const rawRef = m[2].trim().replace(/^kv-img:/i, '');
      const safePath = isSafeStoragePath(rawRef);
      if (!safePath) continue;
      matchedSafe = true;
      const before = rawLine.slice(lastIdx, m.index).trim();
      if (before) pendingLines.push(before);
      flushPending();
      blocks.push({ type: 'image', attrs: { path: safePath, alt: m[1].trim() } });
      lastIdx = m.index + m[0].length;
    }
    if (!matchedSafe) {
      pendingLines.push(rawLine);
    } else {
      const after = rawLine.slice(lastIdx).trim();
      if (after) pendingLines.push(after);
    }
  }
  flushPending();
}

function parseParagraphBlock(lines, startIdx) {
  const paraLines = [];
  let i = startIdx;
  while (i < lines.length && !isParagraphBreakLine(lines, i)) {
    paraLines.push(lines[i]);
    i += 1;
  }
  const nodes = [];
  if (paraLines.length) pushParagraphOrImageBlocks(paraLines, nodes);
  return {
    nodes,
    nextIdx: i,
  };
}

export function markdownToDoc(markdownText) {
  const lines = String(markdownText || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (/^```/.test(trimmed)) {
      const res = parseFencedCodeBlock(lines, i);
      blocks.push(res.node);
      i = res.nextIdx;
      continue;
    }

    if (trimmed.startsWith('$$') || trimmed.startsWith('\\[')) {
      const res = parseMathBlock(lines, i);
      blocks.push(res.node);
      i = res.nextIdx;
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'horizontalRule' });
      i += 1;
      continue;
    }

    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length >= 3 ? 3 : 2;
      const content = parseInlineMarkdown(hMatch[2].trim());
      blocks.push({ type: 'heading', attrs: { level }, ...(content.length ? { content } : {}) });
      i += 1;
      continue;
    }

    const imgMatch = trimmed.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
    if (imgMatch) {
      const alt = imgMatch[1].trim();
      const rawRef = imgMatch[2].trim().replace(/^kv-img:/i, '');
      const safePath = isSafeStoragePath(rawRef);
      if (safePath) {
        blocks.push({ type: 'image', attrs: { path: safePath, alt } });
      }
      i += 1;
      continue;
    }

    if (/^>\s?/.test(trimmed)) {
      const res = parseBlockquoteBlock(lines, i);
      blocks.push(res.node);
      i = res.nextIdx;
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const res = parseListBlock(lines, i, /^[-*+]\s+/, 'bulletList');
      blocks.push(res.node);
      i = res.nextIdx;
      continue;
    }

    if (/^\d+[.)]\s+/.test(trimmed)) {
      const res = parseListBlock(lines, i, /^\d+[.)]\s+/, 'orderedList');
      blocks.push(res.node);
      i = res.nextIdx;
      continue;
    }

    if (isPipeTableStart(lines, i)) {
      const res = parsePipeTableBlock(lines, i);
      blocks.push(res.node);
      i = res.nextIdx;
      continue;
    }

    const res = parseParagraphBlock(lines, i);
    if (res.nodes.length) blocks.push(...res.nodes);
    i = res.nextIdx;
  }

  return sanitizeDoc({
    type: 'doc',
    content: blocks.length ? blocks : [{ type: 'paragraph' }],
  });
}
