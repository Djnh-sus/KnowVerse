// src/features/editor/markdown-bridge.js — Chuyển đổi hai chiều an toàn giữa TipTap Doc JSON và Markdown (giữ nguyên LaTeX & ảnh content-images).
import { sanitizeDoc, sanitizeLatex, isSafeHttpUrl, isSafeStoragePath } from './doc.js';

function serializeMarks(text, marks) {
  if (!Array.isArray(marks) || marks.length === 0) return text;
  let out = text;
  const hasCode = marks.some((m) => m?.type === 'code');
  if (hasCode) {
    const fence = out.includes('`') ? '``' : '`';
    out = `${fence}${out}${fence}`;
  } else {
    const hasBold = marks.some((m) => m?.type === 'bold');
    const hasItalic = marks.some((m) => m?.type === 'italic');
    const hasUnderline = marks.some((m) => m?.type === 'underline');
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

function serializeInline(nodes) {
  if (!Array.isArray(nodes)) return '';
  let out = '';
  for (const n of nodes) {
    if (!n || typeof n !== 'object') continue;
    if (n.type === 'text') {
      out += serializeMarks(String(n.text || ''), n.marks);
    } else if (n.type === 'hardBreak') {
      out += '  \n';
    } else if (n.type === 'mathInline') {
      const latex = sanitizeLatex(n.attrs?.latex || '');
      if (latex) out += `$${latex}$`;
    }
  }
  return out;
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
    default:
      return '';
  }
}

export function docToMarkdown(rawDoc) {
  const clean = sanitizeDoc(rawDoc);
  const blocks = (clean.content || []).map(serializeBlock);
  return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

// ---------- Parser: Markdown -> TipTap Doc JSON ----------

function sameMarks(a, b) {
  if (!a?.length && !b?.length) return true;
  if ((a?.length || 0) !== (b?.length || 0)) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function pushText(out, text, marks) {
  if (!text) return;
  const cleanMarks = marks && marks.length ? [...marks] : undefined;
  const prev = out[out.length - 1];
  if (prev && prev.type === 'text' && sameMarks(prev.marks, cleanMarks)) {
    prev.text += text;
    return;
  }
  out.push(cleanMarks ? { type: 'text', text, marks: cleanMarks } : { type: 'text', text });
}

function findClosingParen(str, openIdx) {
  let depth = 0;
  for (let idx = openIdx; idx < str.length; idx += 1) {
    if (str[idx] === '(') depth += 1;
    else if (str[idx] === ')') {
      depth -= 1;
      if (depth === 0) return idx;
    }
  }
  return -1;
}

function parseInlineMarkdown(src, activeMarks = [], depth = 0) {
  const str = String(src || '');
  if (!str) return [];
  if (depth > 6) {
    return [{ type: 'text', text: str, ...(activeMarks.length ? { marks: [...activeMarks] } : {}) }];
  }

  const out = [];
  let i = 0;
  let buf = '';

  const flush = () => {
    if (buf) {
      pushText(out, buf, activeMarks);
      buf = '';
    }
  };

  while (i < str.length) {
    // Escaped character
    if (str[i] === '\\' && i + 1 < str.length && /[*_`\[\]()$\\+]/.test(str[i + 1])) {
      buf += str[i + 1];
      i += 2;
      continue;
    }

    // Inline math: $...$ (không bắt $$)
    if (str[i] === '$' && str[i + 1] !== '$') {
      const end = str.indexOf('$', i + 1);
      if (end > i + 1 && !str.slice(i + 1, end).includes('\n')) {
        const latex = sanitizeLatex(str.slice(i + 1, end).trim());
        if (latex) {
          flush();
          out.push({ type: 'mathInline', attrs: { latex } });
          i = end + 1;
          continue;
        }
      }
    }

    // Inline code: ``...`` or `...`
    if (str[i] === '`') {
      const dbl = str[i + 1] === '`';
      const delim = dbl ? '``' : '`';
      const end = str.indexOf(delim, i + delim.length);
      if (end > i + delim.length) {
        const codeTxt = str.slice(i + delim.length, end);
        flush();
        pushText(out, codeTxt, [...activeMarks, { type: 'code' }]);
        i = end + delim.length;
        continue;
      }
    }

    // Link: [label](https://...) — bỏ URL không an toàn (javascript:, data:, ...) chỉ giữ chữ hiển thị
    if (str[i] === '[') {
      const closeBracket = str.indexOf(']', i + 1);
      if (closeBracket > i + 1 && str[closeBracket + 1] === '(') {
        const closeParen = findClosingParen(str, closeBracket + 1);
        if (closeParen > closeBracket + 2) {
          const label = str.slice(i + 1, closeBracket);
          const rawUrl = str.slice(closeBracket + 2, closeParen).trim();
          const href = isSafeHttpUrl(rawUrl);
          flush();
          const children = href
            ? parseInlineMarkdown(label, [...activeMarks, { type: 'link', attrs: { href } }], depth + 1)
            : parseInlineMarkdown(label, activeMarks, depth + 1);
          for (const ch of children) {
            if (ch.type === 'text') pushText(out, ch.text, ch.marks);
            else out.push(ch);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold + Italic: ***...***
    if (str.startsWith('***', i)) {
      const end = str.indexOf('***', i + 3);
      if (end > i + 3) {
        flush();
        const inner = str.slice(i + 3, end);
        out.push(...parseInlineMarkdown(inner, [...activeMarks, { type: 'bold' }, { type: 'italic' }], depth + 1));
        i = end + 3;
        continue;
      }
    }

    // Bold: **...**
    if (str.startsWith('**', i)) {
      const end = str.indexOf('**', i + 2);
      if (end > i + 2) {
        flush();
        const inner = str.slice(i + 2, end);
        out.push(...parseInlineMarkdown(inner, [...activeMarks, { type: 'bold' }], depth + 1));
        i = end + 2;
        continue;
      }
    }

    // Underline: ++...++
    if (str.startsWith('++', i)) {
      const end = str.indexOf('++', i + 2);
      if (end > i + 2) {
        flush();
        const inner = str.slice(i + 2, end);
        out.push(...parseInlineMarkdown(inner, [...activeMarks, { type: 'underline' }], depth + 1));
        i = end + 2;
        continue;
      }
    }

    // Underline tag: <u>...</u>
    if (str.slice(i, i + 3).toLowerCase() === '<u>') {
      const end = str.toLowerCase().indexOf('</u>', i + 3);
      if (end > i + 3) {
        flush();
        const inner = str.slice(i + 3, end);
        out.push(...parseInlineMarkdown(inner, [...activeMarks, { type: 'underline' }], depth + 1));
        i = end + 4;
        continue;
      }
    }

    // Italic: *...*
    if (str[i] === '*' && str[i + 1] !== '*' && str[i + 1] !== ' ') {
      const end = str.indexOf('*', i + 1);
      if (end > i + 1 && str[end - 1] !== ' ') {
        flush();
        const inner = str.slice(i + 1, end);
        out.push(...parseInlineMarkdown(inner, [...activeMarks, { type: 'italic' }], depth + 1));
        i = end + 1;
        continue;
      }
    }

    buf += str[i];
    i += 1;
  }

  flush();
  return out;
}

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

export function markdownToDoc(markdownText) {
  const lines = String(markdownText || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block ```
    if (/^```/.test(trimmed)) {
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const text = codeLines.join('\n');
      blocks.push({
        type: 'codeBlock',
        content: text ? [{ type: 'text', text }] : [],
      });
      continue;
    }

    // Math block $$...$$ (1 dòng hoặc nhiều dòng)
    if (trimmed.startsWith('$$')) {
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        const latex = sanitizeLatex(trimmed.slice(2, -2).trim());
        blocks.push({ type: 'mathBlock', attrs: { latex } });
        i += 1;
        continue;
      }
      const mathLines = [];
      const firstRest = trimmed.slice(2).trim();
      if (firstRest) mathLines.push(firstRest);
      i += 1;
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (cur.endsWith('$$')) {
          const lastPart = cur.slice(0, -2).trim();
          if (lastPart) mathLines.push(lastPart);
          i += 1;
          break;
        }
        mathLines.push(lines[i]);
        i += 1;
      }
      blocks.push({ type: 'mathBlock', attrs: { latex: sanitizeLatex(mathLines.join('\n').trim()) } });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ type: 'horizontalRule' });
      i += 1;
      continue;
    }

    // Heading (#..######) -> H2 / H3
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      const level = hMatch[1].length >= 3 ? 3 : 2;
      const content = parseInlineMarkdown(hMatch[2].trim());
      blocks.push({ type: 'heading', attrs: { level }, ...(content.length ? { content } : {}) });
      i += 1;
      continue;
    }

    // Image ![alt](kv-img:path)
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

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      const innerDoc = markdownToDoc(quoteLines.join('\n'));
      blocks.push({ type: 'blockquote', content: innerDoc.content });
      continue;
    }

    // Bullet list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        const text = lines[i].trim().replace(/^[-*+]\s+/, '');
        items.push({
          type: 'listItem',
          content: [makeParagraphFromLines([text])],
        });
        i += 1;
      }
      blocks.push({ type: 'bulletList', content: items });
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        const text = lines[i].trim().replace(/^\d+[.)]\s+/, '');
        items.push({
          type: 'listItem',
          content: [makeParagraphFromLines([text])],
        });
        i += 1;
      }
      blocks.push({ type: 'orderedList', content: items });
      continue;
    }

    // Paragraph (gom các dòng thường liền nhau)
    const paraLines = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (
        !curTrim ||
        /^```/.test(curTrim) ||
        curTrim.startsWith('$$') ||
        /^(-{3,}|\*{3,}|_{3,})$/.test(curTrim) ||
        /^#{1,6}\s+/.test(curTrim) ||
        /^!\[([^\]]*)\]\(([^)]+)\)$/.test(curTrim) ||
        /^>\s?/.test(curTrim) ||
        /^[-*+]\s+/.test(curTrim) ||
        /^\d+[.)]\s+/.test(curTrim)
      ) {
        break;
      }
      paraLines.push(cur);
      i += 1;
    }
    if (paraLines.length) {
      blocks.push(makeParagraphFromLines(paraLines));
    }
  }

  return sanitizeDoc({
    type: 'doc',
    content: blocks.length ? blocks : [{ type: 'paragraph' }],
  });
}
