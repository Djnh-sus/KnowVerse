// src/features/upload/html-cleaner.js — Bộ làm sạch HTML an toàn (KHÔNG dùng innerHTML), chuyển thẻ HTML phổ biến sang Markdown/Unicode sạch và bảo toàn bất đẳng thức toán học (<, >).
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
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '–',
  mdash: '—',
  hellip: '…',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  times: '×',
  divide: '÷',
  plusmn: '±',
  le: '≤',
  ge: '≥',
  ne: '≠',
  approx: '≈',
  infin: '∞',
  deg: '°',
  pi: 'π',
  alpha: 'α',
  beta: 'β',
  gamma: 'γ',
  delta: 'δ',
  Delta: 'Δ',
  omega: 'ω',
  Omega: 'Ω',
  mu: 'μ',
  lambda: 'λ',
  rarr: '→',
  larr: '←',
  harr: '↔',
  rArr: '⇒',
  hArr: '⇔',
  bull: '•',
  middot: '·',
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

/**
 * Làm sạch chuỗi chứa thẻ HTML / HTML entity sang Markdown (hoặc plain inline cho phương án đáp án).
 * Bảo toàn nguyên vẹn bất đẳng thức toán học (vd: `x < 5`, `a < b > c`) và công thức `$LaTeX$`.
 */
export function cleanHtmlToMarkdown(input, { inline = false } = {}) {
  let s = String(input ?? '');
  if (!s) return '';

  // Giải mã trước 1 nhịp nếu nguồn bị double-encode kiểu `&lt;p&gt;...&lt;/p&gt;`
  if (ENCODED_HTML_HINT_RE.test(s)) {
    s = decodeHtmlEntities(s);
  }

  const hasHtml = KNOWN_TAG_RE.test(s) || /<!--[\s\S]*?-->/.test(s);
  KNOWN_TAG_RE.lastIndex = 0;

  if (hasHtml) {
    // Bỏ hoàn toàn script, style, comment
    s = s
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');

    // Chỉ số trên/dưới (giữ ngữ nghĩa hóa học/toán học: H₂O, x², 10⁻³)
    s = s.replace(/<sup\b[^>]*>([\s\S]*?)<\/sup>/gi, (_, inner) => {
      const plain = String(inner || '').replace(KNOWN_TAG_RE, '').trim();
      const mapped = mapUnicodeScript(plain, SUP_MAP);
      if (mapped) return mapped;
      return plain ? `^(${plain})` : '';
    });
    s = s.replace(/<sub\b[^>]*>([\s\S]*?)<\/sub>/gi, (_, inner) => {
      const plain = String(inner || '').replace(KNOWN_TAG_RE, '').trim();
      const mapped = mapUnicodeScript(plain, SUB_MAP);
      if (mapped) return mapped;
      return plain ? `_${plain}` : '';
    });

    // Giữ in đậm / in nghiêng / gạch chân / code ở chế độ markdown (câu hỏi & lời giải), phẳng hóa ở chế độ inline (đáp án)
    if (!inline) {
      s = s
        .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner) => {
          const t = String(inner || '').trim();
          return t ? `**${t}**` : '';
        })
        .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, (_, inner) => {
          const t = String(inner || '').trim();
          return t ? `++${t}++` : '';
        })
        .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, inner) => {
          const t = String(inner || '').trim();
          return t ? `*${t}*` : '';
        })
        .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
          const t = String(inner || '').trim();
          return t ? `\`${t}\`` : '';
        });
    }

    // Xuống dòng / cấu trúc khối
    s = s
      .replace(/<br\s*\/?>/gi, inline ? ' ' : '\n')
      .replace(/<li\b[^>]*>/gi, inline ? ' ' : '\n- ')
      .replace(/<\/(?:td|th)\s*>/gi, ' | ')
      .replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article|pre)\s*>/gi, inline ? ' ' : '\n');

    // Gỡ toàn bộ thẻ HTML hợp lệ còn lại (KHÔNG đụng x < 5 hay a < b > c)
    s = s.replace(KNOWN_TAG_RE, '');
  }

  s = decodeHtmlEntities(s);
  s = s.replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n');

  if (inline) {
    return s.replace(/\s+/g, ' ').trim();
  }

  return s
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').replace(/\s*\|\s*$/, '').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Làm sạch đệ quy các node text trong TipTap Doc JSON nếu nguồn JSON nhúng sẵn thẻ HTML trong text.
 */
export function cleanTipTapDocHtml(doc) {
  if (!doc || typeof doc !== 'object') return sanitizeDoc(doc);

  const walk = (node) => {
    if (!node || typeof node !== 'object') return node;
    if (node.type === 'text' && typeof node.text === 'string') {
      const cleaned = cleanHtmlToMarkdown(node.text, { inline: true });
      return { ...node, text: cleaned };
    }
    if (Array.isArray(node.content)) {
      return { ...node, content: node.content.map(walk) };
    }
    return node;
  };

  return sanitizeDoc(walk(doc));
}
