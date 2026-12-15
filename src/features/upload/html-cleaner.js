// src/features/upload/html-cleaner.js — Chuẩn hóa chuỗi HTML/entity an toàn, giữ nguyên thẻ HTML literal trong đề môn Tin học (<div>, <p>, <a>...),
// bảo toàn định dạng **đậm**, *nghiêng*, ++gạch chân++, ~sub~, ^sup^ (kể cả khi inline: true) và bất đẳng thức toán học.
import { sanitizeDoc } from '../editor/doc.js';

const SUP_MAP = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', 'n': 'ⁿ', 'i': 'ⁱ',
};

const SUB_MAP = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎',
};

const NAMED_ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
  ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”',
  times: '×', divide: '÷', plusmn: '±', le: '≤', ge: '≥', ne: '≠', approx: '≈',
  infin: '∞', deg: '°', pi: 'π', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ',
  omega: 'ω', Omega: 'Ω', mu: 'μ', lambda: 'λ', rarr: '→', larr: '←', harr: '↔',
  rArr: '⇒', hArr: '⇔', bull: '•', middot: '·',
};

const HTML_TAG_NAMES =
  'a|abbr|article|aside|b|blockquote|body|br|button|caption|center|cite|code|col|colgroup|dd|del|details|dfn|div|dl|dt|em|figcaption|figure|font|footer|form|h[1-6]|head|header|hr|html|i|iframe|img|input|ins|kbd|label|legend|li|link|main|mark|math|meta|nav|noscript|object|ol|option|p|pre|q|rp|rt|ruby|s|samp|script|section|select|small|span|strike|strong|style|sub|summary|sup|svg|table|tbody|td|textarea|tfoot|th|thead|time|title|tr|tt|u|ul|var|wbr';

const KNOWN_TAG_RE = new RegExp(
  `<\\/?(?:${HTML_TAG_NAMES})(?:\\s+(?:[^<>"']|"[^"]*"|'[^']*')*)?\\s*\\/?>`,
  'gi'
);

const ENCODED_HTML_HINT_RE = new RegExp(
  `&lt;\\/?(?:${HTML_TAG_NAMES})(?:\\s|&gt;|\\/)`,
  'i'
);

const INFORMATICS_CONTEXT_RE = /(?:thẻ|tag|phần tử|element|thuộc tính|attribute|đoạn mã|mã\s+html|cú pháp|trang web|html|css|dom)/i;

function mapUnicodeScript(text, map) {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 8) return null;
  let out = '';
  for (const ch of clean) {
    if (!(ch in map)) return null;
    out += map[ch];
  }
  return out;
}

function wrapInlineHoistingSpaces(rawInner, openMark, closeMark = openMark) {
  const s = String(rawInner || '');
  const m = s.match(/^(\s*)([\s\S]*?)(\s*)$/);
  const lead = m ? m[1] : '';
  const core = m ? m[2] : s;
  const trail = m ? m[3] : '';
  if (!core) return s;
  return `${lead}${openMark}${core}${closeMark}${trail}`;
}

export function decodeHtmlEntities(input) {
  const str = String(input ?? '');
  if (!str.includes('&')) return str;
  return str.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z][a-zA-Z0-9]+));/g, (full, dec, hex, name) => {
    if (dec) {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : full;
    }
    if (name && Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, name)) {
      return NAMED_ENTITIES[name];
    }
    return full;
  });
}

function protectCodeSpans(str) {
  const slots = [];
  const masked = str.replace(/```[\s\S]*?```|`[^`\n]+`/g, (match) => {
    const idx = slots.push(match) - 1;
    return `@@KVCODE_${idx}@@`;
  });
  return { masked, slots };
}

function restoreCodeSpans(str, slots) {
  if (!slots.length) return str;
  return str.replace(/@@KVCODE_(\d+)@@/g, (_, idx) => slots[Number(idx)] ?? '');
}

function convertSafeInlineFormatting(str, inline) {
  let s = str;
  s = s.replace(/<sup\b[^>]*>([\s\S]*?)<\/sup>/gi, (_, inner) => {
    const plain = String(inner || '').replace(KNOWN_TAG_RE, '').trim();
    if (!plain) return '';
    if (!/\s/.test(plain) && plain.length <= 24) return `^${plain}^`;
    const mapped = mapUnicodeScript(plain, SUP_MAP);
    return mapped || `^(${plain})`;
  });
  s = s.replace(/<sub\b[^>]*>([\s\S]*?)<\/sub>/gi, (_, inner) => {
    const plain = String(inner || '').replace(KNOWN_TAG_RE, '').trim();
    if (!plain) return '';
    if (!/\s/.test(plain) && plain.length <= 24) return `~${plain}~`;
    const mapped = mapUnicodeScript(plain, SUB_MAP);
    return mapped || `_${plain}`;
  });
  // Giữ trọn **đậm**, ++gạch chân++, *nghiêng* cả khi inline: true (an toàn XSS vì doc.js dùng createTextNode)
  s = s.replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner) =>
    wrapInlineHoistingSpaces(inner, '**')
  );
  s = s.replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, (_, inner) =>
    wrapInlineHoistingSpaces(inner, '++')
  );
  s = s.replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, inner) =>
    wrapInlineHoistingSpaces(inner, '*')
  );
  s = s.replace(/<br\s*\/?>/gi, inline ? ' ' : '\n');
  return s;
}

function convertOptionLabelHtmlHints(str, inline) {
  let s = str;
  if (!inline) {
    // Đổi thẻ <u> bọc riêng nhãn lựa chọn (vd: <u>C.</u> hoặc <u>a)</u>) thành dấu ++ để nhận manh mối gạch chân
    s = s.replace(/<u\b[^>]*>(\s*(?:[A-F][.)]|[a-d][.):])\s*)<\/u>/g, (_, lbl) => `++${lbl.trim()}++`);
  }
  if (!INFORMATICS_CONTEXT_RE.test(s)) {
    // Chuyển công thức hóa/toán dạng H<sub>2</sub>O hoặc x<sup>2</sup> đứng liền sau chữ/số sang ~sub~ / ^sup^
    s = s.replace(/([A-Za-z0-9)\]])<sup\b[^>]*>([^<>\s]{1,12})<\/sup>/gi, (_, prev, inner) => `${prev}^${inner}^`);
    s = s.replace(/([A-Za-z0-9)\]])<sub\b[^>]*>([^<>\s]{1,12})<\/sub>/gi, (_, prev, inner) => `${prev}~${inner}~`);
  }
  return s;
}

function convertHtmlTablesToGfm(htmlStr) {
  return htmlStr.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, inner) => {
    const rows = [];
    const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi;
    let trm;
    while ((trm = trRe.exec(inner)) !== null) {
      const cells = [];
      const cellRe = /<(t[dh])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
      let cm;
      while ((cm = cellRe.exec(trm[1])) !== null) {
        const attrs = cm[2] || '';
        const csM = attrs.match(/\bcolspan\s*=\s*["']?(\d+)/i);
        const colspan = Math.max(1, Math.min(20, Number(csM?.[1]) || 1));
        const body = convertSafeInlineFormatting(cm[3], true)
          .replace(KNOWN_TAG_RE, '')
          .replace(/\s+/g, ' ')
          .replace(/\|/g, '\\|')
          .trim();
        cells.push(body);
        for (let k = 1; k < colspan; k += 1) cells.push('');
      }
      if (cells.length) rows.push(cells);
    }
    if (!rows.length) return '';
    const maxCols = Math.min(20, rows.reduce((mx, r) => Math.max(mx, r.length), 0));
    if (maxCols < 2) {
      return `\n${rows.map((r) => r[0] || '').filter(Boolean).join('\n')}\n`;
    }
    const pad = (r) => {
      const out = r.slice(0, maxCols);
      while (out.length < maxCols) out.push('');
      return out;
    };
    const outLines = [`| ${pad(rows[0]).join(' | ')} |`, `| ${pad(rows[0]).map(() => '---').join(' | ')} |`];
    for (let i = 1; i < rows.length; i += 1) {
      outLines.push(`| ${pad(rows[i]).join(' | ')} |`);
    }
    return `\n\n${outLines.join('\n')}\n\n`;
  });
}

function stripAllHtmlMarkup(str, inline) {
  let s = str
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

  if (!inline && /<table\b/i.test(s)) {
    s = convertHtmlTablesToGfm(s);
  }

  s = convertSafeInlineFormatting(s, inline);

  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    const t = String(inner || '').trim();
    return t ? `\`${t}\`` : '';
  });

  s = s
    .replace(/<li\b[^>]*>/gi, inline ? ' ' : '\n- ')
    .replace(/<\/(?:td|th)\s*>/gi, ' | ')
    .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article|pre)\s*>/gi, inline ? ' ' : '\n')
    .replace(KNOWN_TAG_RE, '');

  return s;
}

/**
 * Làm sạch chuỗi sang Markdown/inline text an toàn.
 * Mặc định (`stripAllHtml = false`): GIỮ NGUYÊN thẻ HTML literal trong đề môn Tin học (<div>, <p>, <a>, <b>...),
 * chỉ giải mã HTML entity và bảo toàn manh mối nhãn gạch chân (<u>C.</u>) cùng dấu **, *, ++, ~, ^.
 * Khi `stripAllHtml = true`: dùng riêng cho nguồn tài liệu HTML thật (file .html hoặc xuất từ Mammoth),
 * bảo toàn bảng GFM và định dạng **đậm**, *nghiêng*, ++gạch chân++, ~sub~, ^sup^ trước khi giải mã &lt;div&gt; -> <div>.
 */
export function cleanHtmlToMarkdown(input, { inline = false, stripAllHtml = false } = {}) {
  let s = String(input ?? '');
  if (!s) return '';

  const { masked, slots } = protectCodeSpans(s);
  s = masked;

  if (stripAllHtml) {
    const hasHtml = KNOWN_TAG_RE.test(s) || /<!--[\s\S]*?-->/.test(s);
    KNOWN_TAG_RE.lastIndex = 0;
    if (hasHtml) {
      s = stripAllHtmlMarkup(s, inline);
    } else if (ENCODED_HTML_HINT_RE.test(s)) {
      s = decodeHtmlEntities(s);
    }
  } else {
    s = convertOptionLabelHtmlHints(s, inline);
  }

  s = decodeHtmlEntities(s);
  s = restoreCodeSpans(s, slots);
  s = s.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n');

  if (inline) {
    return s.replace(/\s+/g, ' ').trim();
  }

  return s
    .split('\n')
    .map((line) => {
      const t = line.replace(/[ \t]+/g, ' ').trim();
      // Không cắt dấu `|` cuối trên dòng bảng GFM (`| a | b |`)
      if (t.startsWith('|') && t.endsWith('|')) return t;
      return t.replace(/\s*\|\s*$/, '').trim();
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Chuẩn hóa nhẹ node text trong TipTap Doc JSON mà KHÔNG xóa thẻ HTML literal (<p>, <div>...).
 * Bảo vệ XSS được đảm bảo tuyệt đối ở tầng render (doc.js dùng createTextNode, không bao giờ dùng innerHTML).
 */
export function cleanTipTapDocHtml(doc) {
  if (!doc || typeof doc !== 'object') return sanitizeDoc(doc);

  const walk = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'text' && typeof node.text === 'string') {
      const cleaned = decodeHtmlEntities(node.text).replace(/\u00a0/g, ' ');
      return { ...node, text: cleaned };
    }
    if (Array.isArray(node.content)) {
      return { ...node, content: node.content.map(walk) };
    }
    return node;
  };

  return sanitizeDoc(walk(doc));
}
