// src/features/editor/markdown/markdown-serialize.js — Chuyển TipTap Doc JSON thành Markdown an toàn (giữ LaTeX & ảnh content-images).
import { sanitizeDoc, sanitizeLatex, isSafeHttpUrl, isSafeStoragePath } from '../doc/doc-sanitize.js';

function escapeTablePipes(str) {
  return String(str || '').replace(/\|/g, '\\|');
}

function serializeMarks(text, marks, { inTableCell = false } = {}) {
  const safeBase = inTableCell ? String(text || '').replace(/\r\n?|\n/g, '<br>') : String(text || '');
  if (!Array.isArray(marks) || marks.length === 0) {
    return inTableCell ? escapeTablePipes(safeBase) : safeBase;
  }
  let out = safeBase;
  const hasCode = marks.some((m) => m?.type === 'code');
  if (hasCode) {
    const fence = out.includes('`') ? '``' : '`';
    out = `${fence}${out}${fence}`;
  } else {
    if (inTableCell) out = escapeTablePipes(out);
    const hasSub = marks.some((m) => m?.type === 'subscript');
    const hasSup = marks.some((m) => m?.type === 'superscript');
    const hasBold = marks.some((m) => m?.type === 'bold');
    const hasItalic = marks.some((m) => m?.type === 'italic');
    const hasUnderline = marks.some((m) => m?.type === 'underline');
    if (hasSub) out = `~${out}~`;
    else if (hasSup) out = `^${out}^`;
    if (hasUnderline) out = `++${out}++`;
    if (hasBold && hasItalic) out = `***${out}***`;
    else if (hasBold) out = `**${out}**`;
    else if (hasItalic) out = `*${out}*`;
  }
  const linkMark = marks.find((m) => m?.type === 'link' && m.attrs?.href);
  if (linkMark) {
    const safeHref = isSafeHttpUrl(linkMark.attrs.href);
    if (safeHref) out = `[${out}](${safeHref})`;
  }
  return out;
}

function serializeInline(nodes, { inTableCell = false } = {}) {
  if (!Array.isArray(nodes)) return '';
  let out = '';
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    if (n.type === 'text') {
      out += serializeMarks(String(n.text || ''), n.marks, { inTableCell });
    } else if (n.type === 'hardBreak') {
      out += inTableCell ? '<br>' : '  \n';
    } else if (n.type === 'mathInline') {
      const latex = sanitizeLatex(n.attrs?.latex || '');
      if (latex) out += `$${latex}$`;
    }
  }
  return out;
}

function serializeTableCell(cellNode) {
  const children = Array.isArray(cellNode?.content) ? cellNode.content : [];
  if (!children.length) return '';
  const parts = [];
  for (const child of children) {
    if (!child || typeof child !== 'object') continue;
    if (child.type === 'paragraph') {
      parts.push(serializeInline(child.content, { inTableCell: true }).trim());
    } else if (child.type === 'mathBlock') {
      const latex = sanitizeLatex(child.attrs?.latex || '').trim();
      if (latex) parts.push(`$${latex}$`);
    } else {
      const raw = serializeBlock(child).trim();
      if (raw) parts.push(escapeTablePipes(raw.replace(/\r\n?|\n/g, '<br>')));
    }
  }
  return parts.join('<br>').trim();
}

function serializeTable(node) {
  const rawRows = (node.content || []).filter((r) => r?.type === 'tableRow');
  if (!rawRows.length) return '';
  const grid = rawRows.map((row) => {
    const cells = [];
    for (const cell of row.content || []) {
      if (cell?.type !== 'tableHeader' && cell?.type !== 'tableCell') continue;
      cells.push(serializeTableCell(cell));
      const span = Math.max(1, Math.min(20, Math.trunc(Number(cell.attrs?.colspan) || 1)));
      for (let s = 1; s < span; s += 1) cells.push('');
    }
    return cells;
  });
  const colCount = Math.max(1, ...grid.map((r) => r.length));
  const padRow = (r) => {
    const padded = [];
    for (let c = 0; c < colCount; c += 1) padded.push(r[c] ?? '');
    return `| ${padded.join(' | ')} |`;
  };
  const outLines = [
    padRow(grid[0]),
    `| ${Array(colCount).fill('---').join(' | ')} |`,
  ];
  for (let r = 1; r < grid.length; r += 1) {
    outLines.push(padRow(grid[r]));
  }
  return outLines.join('\n');
}

function serializeListItem(item, prefix) {
  const children = Array.isArray(item?.content) ? item.content : [];
  if (!children.length) return prefix;
  const lines = [];
  children.forEach((child, idx) => {
    const chunk = serializeBlock(child).trimEnd();
    if (!chunk) return;
    const split = chunk.split('\n');
    if (idx === 0) {
      lines.push(`${prefix}${split[0]}`);
      for (let i = 1; i < split.length; i += 1) {
        lines.push(`  ${split[i]}`);
      }
    } else {
      split.forEach((ln) => lines.push(`  ${ln}`));
    }
  });
  return lines.length ? lines.join('\n') : prefix;
}

function serializeBlock(node) {
  if (!node || typeof node !== 'object') return '';
  switch (node.type) {
    case 'heading': {
      const lvl = Number(node.attrs?.level) === 3 ? 3 : 2;
      return `${'#'.repeat(lvl)} ${serializeInline(node.content)}`;
    }
    case 'paragraph':
      return serializeInline(node.content);
    case 'blockquote': {
      const inner = (node.content || []).map(serializeBlock).filter(Boolean).join('\n\n');
      return inner
        .split('\n')
        .map((ln) => `> ${ln}`)
        .join('\n');
    }
    case 'bulletList':
      return (node.content || []).map((li) => serializeListItem(li, '- ')).join('\n');
    case 'orderedList':
      return (node.content || []).map((li, i) => serializeListItem(li, `${i + 1}. `)).join('\n');
    case 'codeBlock': {
      const plain = (node.content || [])
        .map((c) => (c?.type === 'text' ? String(c.text || '') : ''))
        .join('');
      return `\`\`\`\n${plain}\n\`\`\``;
    }
    case 'horizontalRule':
      return '---';
    case 'mathBlock': {
      const latex = sanitizeLatex(node.attrs?.latex || '').trim();
      return `$$\n${latex}\n$$`;
    }
    case 'image': {
      const safePath = isSafeStoragePath(node.attrs?.path);
      if (!safePath) return '';
      const alt = String(node.attrs?.alt || '').replace(/[\[\]]/g, '');
      return `![${alt}](kv-img:${safePath})`;
    }
    case 'table':
      return serializeTable(node);
    default:
      return '';
  }
}

export function docToMarkdown(rawDoc) {
  const clean = sanitizeDoc(rawDoc);
  const blocks = (clean.content || []).map(serializeBlock);
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}
