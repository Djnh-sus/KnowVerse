// src/features/upload/fingerprint/normalize-hash.js — Chuẩn hóa văn bản/LaTeX, băm vân tay Tầng 1 và tiện ích độ tương đồng tập hợp.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const LEADING_QNUM_RE = /^\s*(?:câu|bài)\s*\d+\s*[:.)\-–—]?\s*/i;
const COMPETENCY_PREFIX_RE = /^(?:\s*[\[(]\s*(?:NT|TH|VD|VDC|NB|GQ|TT|TD|MH|Mức)\s*[0-9.]*\s*[\])]\s*)+/i;
const INLINE_COMPETENCY_RE = /\b[\[(]\s*(?:NT\d|TH\d|VD\d|VDC|NB|GQ\d|TT\d)\s*[\])]\s*/gi;
const OPTION_LABEL_RE = /^\s*(?:\*{1,2}|\+{2})?\s*[A-Fa-f]\s*[.)]\s*(?:\*{1,2}|\+{2})?\s*/;

const SUP_MAP = {
  '⁰': '0',
  '¹': '1',
  '²': '2',
  '³': '3',
  '⁴': '4',
  '⁵': '5',
  '⁶': '6',
  '⁷': '7',
  '⁸': '8',
  '⁹': '9',
  '⁺': '+',
  '⁻': '-',
};

const SUB_MAP = {
  '₀': '0',
  '₁': '1',
  '₂': '2',
  '₃': '3',
  '₄': '4',
  '₅': '5',
  '₆': '6',
  '₇': '7',
  '₈': '8',
  '₉': '9',
  '₊': '+',
  '₋': '-',
};

export function isUuid(val) {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

/**
 * Trích chuỗi phẳng thuần túy từ TipTap ProseMirror JSON hoặc chuỗi Markdown (chạy được cả Browser & Node.js).
 */
export function extractRawText(node) {
  if (node == null) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) {
    return node.map(extractRawText).filter(Boolean).join(' ');
  }
  if (typeof node !== 'object') return '';

  const type = node.type;
  if (type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (type === 'mathInline') return `$${String(node.attrs?.latex || '')}$`;
  if (type === 'mathBlock') return `$$${String(node.attrs?.latex || '')}$$`;
  if (type === 'hardBreak') return ' ';
  if (type === 'image') {
    const p = String(node.attrs?.path || node.attrs?.src || node.attrs?.alt || '').trim();
    return p ? `[img:${p}]` : '[img]';
  }
  if (Array.isArray(node.content)) {
    const sep = type === 'paragraph' || type === 'heading' ? '' : ' ';
    return node.content.map(extractRawText).filter(Boolean).join(sep);
  }
  return '';
}

export function getRawStem(q) {
  if (!q) return '';
  if (typeof q === 'string') return q;
  if (q.content != null) return extractRawText(q.content);
  if (q.stem != null) return extractRawText(q.stem);
  return '';
}

export function getRawOptions(q) {
  if (!q || typeof q !== 'object') return [];
  const qtype = String(q.qtype || 'mcq').toLowerCase();
  if (qtype === 'short') return [];
  if (!Array.isArray(q.options)) return [];
  return q.options.map((opt) => extractRawText(opt));
}

function normalizeUnicodeScript(str) {
  let out = str.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]+/g, (m) => {
    const mapped = [...m].map((c) => SUP_MAP[c] ?? c).join('');
    return `^${mapped}`;
  });
  out = out.replace(/[₀₁₂₃₄₅₆₇₈₉₊₋]+/g, (m) => {
    const mapped = [...m].map((c) => SUB_MAP[c] ?? c).join('');
    return `_${mapped}`;
  });
  return out;
}

/**
 * Chuẩn hóa biểu thức LaTeX về dạng chính tắc:
 * - \dfrac / \tfrac / \cfrac -> \frac
 * - \cdot / \times / × / · -> *
 * - bỏ \left / \right / \displaystyle / \textstyle / spacing commands
 * - gom ngoặc đơn ký tự {x} -> x sau ^/_ và ở vị trí độc lập
 * - chuẩn hóa toán tử & loại bỏ khoảng trắng thừa quanh toán tử
 */
function normalizeLatexExpr(raw) {
  let s = String(raw || '').normalize('NFC');
  s = normalizeUnicodeScript(s);

  // Ký hiệu Unicode toán học phổ biến
  s = s
    .replace(/[−–—]/g, '-')
    .replace(/[×·•∙]/g, '*')
    .replace(/÷/g, '/')
    .replace(/≤/g, '\\le ')
    .replace(/≥/g, '\\ge ')
    .replace(/≠/g, '\\ne ')
    .replace(/∞/g, '\\infty ')
    .replace(/π/g, '\\pi ')
    .replace(/∈/g, '\\in ')
    .replace(/∉/g, '\\notin ')
    .replace(/⊂/g, '\\subset ')
    .replace(/∪/g, '\\cup ')
    .replace(/∩/g, '\\cap ')
    .replace(/→/g, '\\to ')
    .replace(/⇒/g, '\\Rightarrow ')
    .replace(/⇔/g, '\\Leftrightarrow ')
    .replace(/√/g, '\\sqrt');

  // Lệnh LaTeX tương đương
  s = s
    .replace(/\\(?:d|t|c)frac\b/g, '\\frac')
    .replace(/\\(?:cdot|times|ast)\b/g, '*')
    .replace(/\\leqslant\b/g, '\\le')
    .replace(/\\geqslant\b/g, '\\ge')
    .replace(/\\neq\b/g, '\\ne')
    .replace(/\\(?:longrightarrow|rightarrow)\b/g, '\\to')
    .replace(/\\(?:left|right|big|Big|bigg|Bigg|middle)\b/g, '')
    .replace(/\\(?:displaystyle|textstyle|scriptstyle|scriptscriptstyle|limits|nolimits)\b/g, '')
    .replace(/\\(?:qquad|quad|enspace|thinspace|medspace|thickspace)\b/g, ' ')
    .replace(/\\[,;:!]/g, '');

  // Mở bọc \text{...}, \mathrm{...}, \operatorname{...}
  s = s.replace(/\\(?:text|mathrm|textrm|operatorname)\s*\{([^{}]*)\}/g, '$1');

  // Chuẩn hóa \frac12 -> \frac{1}{2} và \sqrt2 -> \sqrt{2}
  s = s.replace(/\\frac\s*([a-zA-Z0-9])\s*([a-zA-Z0-9])/g, '\\frac{$1}{$2}');
  s = s.replace(/\\sqrt\s*([a-zA-Z0-9])(?![a-zA-Z0-9])/g, '\\sqrt{$1}');

  // Gom ngoặc đơn ký tự {x} -> x sau ^ / _ và ở vị trí độc lập không phải đối số lệnh
  s = s.replace(/([_^])\s*\{([a-zA-Z0-9])\}/g, '$1$2');
  s = s.replace(/(^|[=+\-*/^_(\[,;:\s])\{([a-zA-Z0-9])\}(?=$|[=+\-*/^_)\],;:\s])/g, '$1$2');

  // Số thập phân kiểu Việt Nam trong biểu thức toán (vd 1,5 -> 1.5 khi không có khoảng trắng sau dấu phẩy)
  s = s.replace(/(\d),(\d)/g, '$1.$2');

  // Thu gọn khoảng trắng quanh toán tử
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/\s*([=+\-*/^_()[\]{},;:<>|])\s*/g, '$1');

  return s.toLowerCase();
}

/**
 * Chuẩn hóa văn bản thường ngoài vùng $...$ (bỏ dấu định dạng Markdown, gom khoảng trắng, viết thường).
 */
function normalizePlainSegment(raw) {
  let s = String(raw || '').normalize('NFC');
  s = normalizeUnicodeScript(s);

  // Gỡ đánh dấu định dạng hiển thị Markdown (**đậm**, ++gạch chân++, *nghiêng*, ~sub~, ^sup^, `code`)
  s = s
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/__([^_\n]+?)__/g, '$1')
    .replace(/\+\+([^+\n]+?)\+\+/g, '$1')
    .replace(/\*([^*\n]+?)\*/g, '$1')
    .replace(/~([^~\n]+?)~/g, '$1')
    .replace(/\^([^^\n]+?)\^/g, '^$1')
    .replace(/`([^`\n]+?)`/g, '$1');

  // Chuẩn hóa ký tự dấu & toán tử trong chữ thường
  s = s
    .replace(/[“”„‟]/g, '"')
    .replace(/[‘’‚‛]/g, "'")
    .replace(/[−–—]/g, '-')
    .replace(/[×·•∙]/g, '*')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\|/g, ' ');

  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Chuẩn hóa một đoạn nội dung hỗn hợp Văn bản + $LaTeX$ + $$LaTeX$$.
 */
function normalizeMixedText(raw, { stripQuestionHeader = false, stripOptionLabel = false } = {}) {
  let s = String(raw || '').normalize('NFC').replace(/\r\n?/g, '\n').trim();
  if (!s) return '';

  if (stripQuestionHeader) {
    s = s.replace(LEADING_QNUM_RE, '');
    s = s.replace(COMPETENCY_PREFIX_RE, '');
    s = s.replace(INLINE_COMPETENCY_RE, '');
  }
  if (stripOptionLabel) {
    s = s.replace(OPTION_LABEL_RE, '');
  }

  // Tách vùng toán học $$...$$, $...$, \[...\], \(...\)
  const mathRe = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)/g;
  const parts = [];
  let lastIdx = 0;
  let match;
  while ((match = mathRe.exec(s)) !== null) {
    if (match.index > lastIdx) {
      const seg = normalizePlainSegment(s.slice(lastIdx, match.index));
      if (seg) parts.push(seg);
    }
    const latexRaw = match[1] ?? match[2] ?? match[3] ?? match[4] ?? '';
    const normMath = normalizeLatexExpr(latexRaw);
    if (normMath) parts.push(normMath);
    lastIdx = match.index + match[0].length;
  }
  if (lastIdx < s.length) {
    const tail = normalizePlainSegment(s.slice(lastIdx));
    if (tail) parts.push(tail);
  }

  return parts
    .join(' ')
    .replace(/\s+/g, ' ')
    .replace(/[.,:;!?…]+$/g, '')
    .trim();
}

function replaceNumbersWithPlaceholder(text) {
  return String(text || '')
    .replace(/\d+(?:[.,]\d+)?/g, '#')
    .replace(/#{2,}/g, '#')
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasNumericLiteral(text) {
  return /\d/.test(String(text || ''));
}

/**
 * Băm 64-bit tương thích ngược với quiz-builder.js (16 ký tự hex).
 */
function fnv64Hex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < str.length; i += 1) {
    const code = str.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

function mixHash32(x) {
  let v = x >>> 0;
  v ^= v >>> 16;
  v = Math.imul(v, 0x85ebca6b) >>> 0;
  v ^= v >>> 13;
  v = Math.imul(v, 0xc2b2ae35) >>> 0;
  v ^= v >>> 16;
  return v >>> 0;
}

/**
 * Băm 128-bit tất định (32 ký tự hex) không phụ thuộc Web Crypto bất đồng bộ.
 */
function hash128Hex(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  let h3 = 0x85ebca6b;
  let h4 = 0xc2b2ae35;
  for (let i = 0; i < str.length; i += 1) {
    const c = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ (c + i * 31), 0x85ebca6b);
    h3 = Math.imul(h3 ^ (c ^ (i << 3)), 0xc2b2ae35);
    h4 = Math.imul(h4 ^ ((c << 5) ^ i), 0x27d4eb2f);
  }
  return (
    mixHash32(h1 ^ h2).toString(16).padStart(8, '0') +
    mixHash32(h2 ^ h3).toString(16).padStart(8, '0') +
    mixHash32(h3 ^ h4).toString(16).padStart(8, '0') +
    mixHash32(h4 ^ h1).toString(16).padStart(8, '0')
  );
}

/**
 * Tạo UUID RFC 4122 (version 5, variant 1) tất định từ một khóa bất kỳ — luôn hợp lệ với kiểu uuid của PostgreSQL.
 */
export function deterministicUuid(seed) {
  const hex = hash128Hex(String(seed || ''));
  const variantByte = ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0');
  const vHex = hex.slice(0, 12) + '5' + hex.slice(13, 16) + variantByte + hex.slice(18, 32);
  return `${vHex.slice(0, 8)}-${vHex.slice(8, 12)}-${vHex.slice(12, 16)}-${vHex.slice(16, 20)}-${vHex.slice(20, 32)}`;
}

/**
 * Chuẩn hóa toàn bộ câu hỏi (thân câu + phương án đã sắp xếp nếu là mcq/tf) thành chuỗi phẳng để đối sánh.
 */
export function normalizeQuestionTextForMatch(q) {
  const qtype = String(q?.qtype || 'mcq').toLowerCase();
  const normStem = normalizeMixedText(getRawStem(q), { stripQuestionHeader: true });
  if (qtype === 'short') {
    return normStem;
  }
  const normOpts = getRawOptions(q)
    .map((o) => normalizeMixedText(o, { stripOptionLabel: true }))
    .filter(Boolean)
    .sort();
  return normOpts.length ? `${normStem} | ${normOpts.join(' | ')}` : normStem;
}

/**
 * Tầng 1: Tính đầy đủ 3 mã vân tay cho một câu hỏi.
 * @returns {{ content_hash: string, canonical_hash: string, math_skeleton_hash: string }}
 */
export function computeQuestionFingerprints(q) {
  const qtype = ['mcq', 'tf', 'short'].includes(q?.qtype) ? q.qtype : 'mcq';
  const rawStem = getRawStem(q);
  const legacyNorm = `${qtype}:${rawStem.toLowerCase().replace(/\s+/g, ' ').trim()}`;
  const content_hash = fnv64Hex(legacyNorm);

  const normStem = normalizeMixedText(rawStem, { stripQuestionHeader: true });
  const normOpts =
    qtype === 'short'
      ? []
      : getRawOptions(q)
          .map((o) => normalizeMixedText(o, { stripOptionLabel: true }))
          .filter(Boolean)
          .sort();

  const canonicalBasis = normOpts.length
    ? `${qtype}|${normStem}|${normOpts.join('||')}`
    : `${qtype}|${normStem}`;
  const canonical_hash = hash128Hex(canonicalBasis);

  const skelStem = replaceNumbersWithPlaceholder(normStem);
  const skelOpts = normOpts.map(replaceNumbersWithPlaceholder).sort();
  const skeletonBasis = skelOpts.length
    ? `${qtype}|${skelStem}|${skelOpts.join('||')}`
    : `${qtype}|${skelStem}`;
  const math_skeleton_hash = hash128Hex(skeletonBasis);

  return {
    content_hash,
    canonical_hash,
    math_skeleton_hash,
  };
}

export function computeCanonicalHash(q) {
  return computeQuestionFingerprints(q).canonical_hash;
}

export function computeMathSkeletonHash(q) {
  return computeQuestionFingerprints(q).math_skeleton_hash;
}

// ---------- Độ tương đồng cục bộ (Token Jaccard + 3-gram Jaccard) ----------

export function tokenizeForSimilarity(normText) {
  const s = String(normText || '');
  const tokens = s.match(/[\p{L}\p{N}_]+|\\[a-z]+|[=+\-*/^<>]/gu) || [];
  const set = new Set();
  for (const t of tokens) {
    if (t.length >= 2 || /\d/.test(t) || t.startsWith('\\')) {
      set.add(t);
    }
  }
  return set;
}

export function buildCharTrigrams(normText) {
  const compact = String(normText || '').replace(/\s+/g, ' ').trim();
  const set = new Set();
  if (compact.length < 3) {
    if (compact) set.add(compact);
    return set;
  }
  for (let i = 0; i <= compact.length - 3; i += 1) {
    set.add(compact.slice(i, i + 3));
  }
  return set;
}

export function jaccardSets(a, b, minThreshold = 0) {
  const sizeA = a.size;
  const sizeB = b.size;
  if (sizeA === 0 && sizeB === 0) return 1;
  if (sizeA === 0 || sizeB === 0) return 0;

  // Chặn trên nhanh theo tỷ lệ kích thước để loại sớm trong O(1)
  const minSize = sizeA < sizeB ? sizeA : sizeB;
  const maxSize = sizeA < sizeB ? sizeB : sizeA;
  if (minThreshold > 0 && minSize / maxSize < minThreshold) {
    return 0;
  }

  const small = sizeA <= sizeB ? a : b;
  const large = sizeA <= sizeB ? b : a;
  let inter = 0;
  for (const tok of small) {
    if (large.has(tok)) inter += 1;
  }
  return inter / (sizeA + sizeB - inter);
}
