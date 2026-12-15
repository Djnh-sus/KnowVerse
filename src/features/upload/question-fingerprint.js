// src/features/upload/question-fingerprint.js — Chống trùng & giảm tương đồng câu hỏi 3 tầng (Client + Admin AI + Draw-time <5ms).
// Tầng 1 (0ms): chuẩn hóa LaTeX/văn bản + sắp xếp phương án -> content_hash, canonical_hash, math_skeleton_hash.
// Tầng 2 (Admin): lọc ứng viên cục bộ + gửi cặp mơ hồ theo lô 25 tới POST /api/convert (mode='dedupe_verify') -> dedupe_cluster_id / variant_cluster_id.
// Tầng 3 (<5ms lúc rút đề & Ôn câu sai): tối đa 1 câu/cụm trùng, rải đều biến thể, lưới lọc Jaccard >= 0.78.

const DEDUPE_BATCH_SIZE = 25;
const DEFAULT_MAX_PAIRS = 120;
const CANDIDATE_SIM_MIN = 0.45;
const CANDIDATE_SIM_MAX = 0.92;
const DRAW_JACCARD_THRESHOLD = 0.78;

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

function isUuid(val) {
  return typeof val === 'string' && UUID_RE.test(val.trim());
}

/**
 * Trích chuỗi phẳng thuần túy từ TipTap ProseMirror JSON hoặc chuỗi Markdown (chạy được cả Browser & Node.js).
 */
function extractRawText(node) {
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

function getRawStem(q) {
  if (!q) return '';
  if (typeof q === 'string') return q;
  if (q.content != null) return extractRawText(q.content);
  if (q.stem != null) return extractRawText(q.stem);
  return '';
}

function getRawOptions(q) {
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

function hasNumericLiteral(text) {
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
  // Avalanche
  const mix = (x) => {
    let v = x >>> 0;
    v ^= v >>> 16;
    v = Math.imul(v, 0x85ebca6b) >>> 0;
    v ^= v >>> 13;
    v = Math.imul(v, 0xc2b2ae35) >>> 0;
    v ^= v >>> 16;
    return v >>> 0;
  };
  return (
    mix(h1 ^ h2).toString(16).padStart(8, '0') +
    mix(h2 ^ h3).toString(16).padStart(8, '0') +
    mix(h3 ^ h4).toString(16).padStart(8, '0') +
    mix(h4 ^ h1).toString(16).padStart(8, '0')
  );
}

/**
 * Tạo UUID RFC 4122 (version 5, variant 1) tất định từ một khóa bất kỳ — luôn hợp lệ với kiểu uuid của PostgreSQL.
 */
function deterministicUuid(seed) {
  const hex = hash128Hex(String(seed || ''));
  const vHex = hex.slice(0, 12) + '5' + hex.slice(13, 16) + ((parseInt(hex.slice(16, 18), 16) & 0x3f) | 0x80).toString(16).padStart(2, '0') + hex.slice(18, 32);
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

function tokenizeForSimilarity(normText) {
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

function buildCharTrigrams(normText) {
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

function jaccardSets(a, b, minThreshold = 0) {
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

function combinedQuestionSimilarity(metaA, metaB) {
  const tokSim = jaccardSets(metaA.tokens, metaB.tokens);
  if (tokSim < 0.22 && !metaA.hasNumbers) {
    return tokSim;
  }
  const triSim = jaccardSets(metaA.trigrams, metaB.trigrams);
  return 0.6 * tokSim + 0.4 * triSim;
}

function buildQuestionRefId(q, fallbackPrefix, idx) {
  if (q?.id) return `id:${q.id}`;
  if (q?.question_key) return `key:${q.question_key}`;
  return `${fallbackPrefix}:${idx}`;
}

function buildQuestionMeta(q, refId) {
  const qtype = ['mcq', 'tf', 'short'].includes(q?.qtype) ? q.qtype : 'mcq';
  const fp = computeQuestionFingerprints(q);
  const canonical_hash = q?.canonical_hash || fp.canonical_hash;
  const math_skeleton_hash = q?.math_skeleton_hash || fp.math_skeleton_hash;
  const normText = normalizeQuestionTextForMatch(q);
  const rawStem = getRawStem(q).trim().slice(0, 1100);
  const rawOpts = getRawOptions(q).map((o) => o.trim().slice(0, 320)).filter(Boolean);
  return {
    q,
    refId,
    qtype,
    canonical_hash,
    math_skeleton_hash,
    dedupe_cluster_id: isUuid(q?.dedupe_cluster_id) ? q.dedupe_cluster_id : null,
    variant_cluster_id: isUuid(q?.variant_cluster_id) ? q.variant_cluster_id : null,
    normText,
    hasNumbers: hasNumericLiteral(normText),
    tokens: tokenizeForSimilarity(normText),
    trigrams: buildCharTrigrams(normText),
    aiPayload: rawOpts.length ? { stem: rawStem, options: rawOpts } : { stem: rawStem },
  };
}

/**
 * Tầng 2A: Tìm câu khớp chính xác (kế thừa cụm cục bộ) và các cặp nghi ngờ cần gửi AI kiểm chứng.
 * Hỗ trợ cả quét đề mới so với kho hiện có lẫn quét nội bộ toàn môn (existingQuestions = []).
 */
export function findDedupeCandidatePairs(newQuestions = [], existingQuestions = [], { maxPairs = DEFAULT_MAX_PAIRS } = {}) {
  const safeNew = Array.isArray(newQuestions) ? newQuestions : [];
  const safeExisting = Array.isArray(existingQuestions) ? existingQuestions : [];
  const cap = Math.max(0, Number(maxPairs) || DEFAULT_MAX_PAIRS);

  const newMetas = safeNew.map((q, i) => buildQuestionMeta(q, buildQuestionRefId(q, 'new', i)));
  const newRefSet = new Set(newMetas.map((m) => m.refId));
  const existMetas = [];
  for (let i = 0; i < safeExisting.length; i += 1) {
    const q = safeExisting[i];
    const refId = buildQuestionRefId(q, 'ext', i);
    if (newRefSet.has(refId)) continue;
    existMetas.push(buildQuestionMeta(q, refId));
  }

  // 1. Chỉ mục khớp chính xác theo canonical_hash
  const canonicalFirst = new Map();
  for (const m of existMetas) {
    if (!canonicalFirst.has(m.canonical_hash)) {
      canonicalFirst.set(m.canonical_hash, m);
    } else if (!canonicalFirst.get(m.canonical_hash).dedupe_cluster_id && m.dedupe_cluster_id) {
      canonicalFirst.set(m.canonical_hash, m);
    }
  }

  const exactClusterInherits = [];
  for (const m of newMetas) {
    const matched = canonicalFirst.get(m.canonical_hash);
    if (matched && matched.refId !== m.refId) {
      const clusterId =
        matched.dedupe_cluster_id ||
        m.dedupe_cluster_id ||
        deterministicUuid(`kv-dedupe:${m.canonical_hash}`);
      exactClusterInherits.push({
        targetRef: m.refId,
        targetId: m.q?.id || null,
        targetKey: m.q?.question_key || null,
        matchedRef: matched.refId,
        matchedId: matched.q?.id || null,
        matchedKey: matched.q?.question_key || null,
        canonical_hash: m.canonical_hash,
        dedupe_cluster_id: clusterId,
      });
    } else if (!matched) {
      canonicalFirst.set(m.canonical_hash, m);
    }
  }

  if (cap === 0) {
    return { exactClusterInherits, pairs: [] };
  }

  // 2. Chỉ chọn 1 đại diện cho mỗi canonical_hash nhằm không gửi cặp thừa lên AI
  const repByCanonNew = new Map();
  for (const m of newMetas) {
    if (!repByCanonNew.has(m.canonical_hash)) {
      repByCanonNew.set(m.canonical_hash, m);
    }
  }
  const repByCanonExist = new Map();
  for (const m of existMetas) {
    if (!repByCanonNew.has(m.canonical_hash) && !repByCanonExist.has(m.canonical_hash)) {
      repByCanonExist.set(m.canonical_hash, m);
    }
  }

  const newReps = Array.from(repByCanonNew.values());
  const existReps = Array.from(repByCanonExist.values());

  const seenPairKey = new Set();
  const candidates = [];

  const considerPair = (a, b) => {
    if (a.qtype !== b.qtype) return;
    if (a.refId === b.refId || a.canonical_hash === b.canonical_hash) return;
    if (a.dedupe_cluster_id && b.dedupe_cluster_id && a.dedupe_cluster_id === b.dedupe_cluster_id) return;
    if (!a.aiPayload.stem || !b.aiPayload.stem) return;

    const pk = a.refId < b.refId ? `${a.refId}||${b.refId}` : `${b.refId}||${a.refId}`;
    if (seenPairKey.has(pk)) return;

    const sameSkeleton =
      a.hasNumbers &&
      b.hasNumbers &&
      a.math_skeleton_hash === b.math_skeleton_hash &&
      a.normText.length >= 12 &&
      b.normText.length >= 12;

    const sim = combinedQuestionSimilarity(a, b);

    // Gửi lên AI nếu nằm trong vùng mơ hồ [0.45, 0.92), hoặc trùng khung bài toán có số (kể cả sim >= 0.92 để tách duplicate vs variant)
    const isAmbiguous = sim >= CANDIDATE_SIM_MIN && sim < CANDIDATE_SIM_MAX;
    const isHighSimNumeric = sim >= CANDIDATE_SIM_MAX && (sameSkeleton || (a.hasNumbers && b.hasNumbers));
    if (!isAmbiguous && !sameSkeleton && !isHighSimNumeric) return;

    seenPairKey.add(pk);
    candidates.push({
      score: sameSkeleton ? Math.max(sim, 0.88) : sim,
      sim: Number(sim.toFixed(3)),
      same_skeleton: sameSkeleton,
      qtype: a.qtype,
      a,
      b,
    });
  };

  // Nội bộ giữa các câu trong newReps (hỗ trợ cả quét toàn môn lẫn đề tự trùng bên trong)
  for (let i = 0; i < newReps.length; i += 1) {
    for (let j = i + 1; j < newReps.length; j += 1) {
      considerPair(newReps[i], newReps[j]);
    }
  }

  // Giữa newReps và existReps
  for (let i = 0; i < newReps.length; i += 1) {
    for (let j = 0; j < existReps.length; j += 1) {
      considerPair(newReps[i], existReps[j]);
    }
  }

  // Giới hạn tối đa 5 ứng viên sát nhất mỗi câu rồi sắp xếp giảm dần theo điểm nghi ngờ
  candidates.sort((x, y) => y.score - x.score);
  const perQuestionCount = new Map();
  const selected = [];
  for (const item of candidates) {
    if (selected.length >= cap) break;
    const cntA = perQuestionCount.get(item.a.refId) || 0;
    const cntB = perQuestionCount.get(item.b.refId) || 0;
    if (cntA >= 5 || cntB >= 5) continue;
    perQuestionCount.set(item.a.refId, cntA + 1);
    perQuestionCount.set(item.b.refId, cntB + 1);
    selected.push(item);
  }

  const pairs = selected.map((item, idx) => ({
    pair_id: `p${idx}`,
    qtype: item.qtype,
    sim: item.sim,
    same_skeleton: item.same_skeleton,
    aRef: {
      refId: item.a.refId,
      id: item.a.q?.id || null,
      question_key: item.a.q?.question_key || null,
      canonical_hash: item.a.canonical_hash,
    },
    bRef: {
      refId: item.b.refId,
      id: item.b.q?.id || null,
      question_key: item.b.q?.question_key || null,
      canonical_hash: item.b.canonical_hash,
    },
    a: item.a.aiPayload,
    b: item.b.aiPayload,
  }));

  return { exactClusterInherits, pairs };
}

// ---------- Union-Find cho gom cụm Tầng 2 ----------

class DisjointSet {
  constructor() {
    this.parent = new Map();
  }
  add(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }
  find(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root);
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent.get(cur);
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }
  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) {
      this.parent.set(rb, ra);
    } else {
      this.parent.set(ra, rb);
    }
  }
}

/**
 * Tầng 2B: Gom trùng cục bộ + gọi AI (/api/convert mode='dedupe_verify') theo lô 25 cặp,
 * gán UUID cụm tất định (`dedupe_cluster_id`, `variant_cluster_id`) và trả mảng `updates`
 * sẵn sàng gọi `admin_update_system_bank_dedupe_clusters`.
 * Tự động hạ cấp an toàn về Tầng 1 cục bộ nếu AI lỗi/mất mạng.
 */
export async function runAdminAiDedupeCluster({
  sb = null,
  subjectId = null,
  subjectName = '',
  targetQuestions = [],
  existingQuestions = [],
  signal = null,
} = {}) {
  const safeTarget = Array.isArray(targetQuestions) ? targetQuestions : [];
  const safeExisting = Array.isArray(existingQuestions) ? existingQuestions : [];

  if (safeTarget.length === 0) {
    return {
      clustersAssigned: 0,
      variantsAssigned: 0,
      pairsChecked: 0,
      updates: [],
      warning: null,
    };
  }

  // Hợp nhất danh sách câu theo refId ổn định
  const metaByRef = new Map();
  const targetRefSet = new Set();

  safeTarget.forEach((q, i) => {
    const refId = buildQuestionRefId(q, 'tgt', i);
    targetRefSet.add(refId);
    metaByRef.set(refId, buildQuestionMeta(q, refId));
  });

  safeExisting.forEach((q, i) => {
    const refId = buildQuestionRefId(q, 'ext', i);
    if (!metaByRef.has(refId)) {
      metaByRef.set(refId, buildQuestionMeta(q, refId));
    }
  });

  const allMetas = Array.from(metaByRef.values());
  const dedupeDsu = new DisjointSet();
  const variantDsu = new DisjointSet();

  const byCanonical = new Map();
  const byExistingDedupe = new Map();
  const byExistingVariant = new Map();

  for (const m of allMetas) {
    dedupeDsu.add(m.refId);
    variantDsu.add(m.refId);

    // Tầng 1: gom mọi câu cùng canonical_hash
    const firstCanon = byCanonical.get(m.canonical_hash);
    if (firstCanon) {
      dedupeDsu.union(firstCanon.refId, m.refId);
    } else {
      byCanonical.set(m.canonical_hash, m);
    }

    // Kế thừa cụm đã có trước đó
    if (m.dedupe_cluster_id) {
      const firstD = byExistingDedupe.get(m.dedupe_cluster_id);
      if (firstD) dedupeDsu.union(firstD.refId, m.refId);
      else byExistingDedupe.set(m.dedupe_cluster_id, m);
    }
    if (m.variant_cluster_id) {
      const firstV = byExistingVariant.get(m.variant_cluster_id);
      if (firstV) variantDsu.union(firstV.refId, m.refId);
      else byExistingVariant.set(m.variant_cluster_id, m);
    }
  }

  // Tìm các cặp mơ hồ cần AI kiểm chứng
  const { pairs } = findDedupeCandidatePairs(safeTarget, safeExisting, { maxPairs: DEFAULT_MAX_PAIRS });

  let pairsChecked = 0;
  let warning = null;

  if (pairs.length > 0) {
    let accessToken = '';
    try {
      const sessRes = await sb?.auth?.getSession?.();
      accessToken = sessRes?.data?.session?.access_token || '';
    } catch {
      accessToken = '';
    }

    if (!accessToken || typeof fetch !== 'function') {
      warning = 'Không lấy được phiên quản trị cho AI; đã gom trùng chính xác cục bộ.';
    } else {
      const pairLookup = new Map(pairs.map((p) => [p.pair_id, p]));
      let failedBatches = 0;

      for (let start = 0; start < pairs.length; start += DEDUPE_BATCH_SIZE) {
        if (signal?.aborted) {
          warning = 'Đã dừng quét AI theo yêu cầu; giữ kết quả đã xử lý.';
          break;
        }
        const batch = pairs.slice(start, start + DEDUPE_BATCH_SIZE);
        const payload = {
          mode: 'dedupe_verify',
          subject: String(subjectName || '').trim(),
          pairs: batch.map(({ pair_id, qtype, a, b }) => ({ pair_id, qtype, a, b })),
        };

        try {
          const res = await fetch('/api/convert', {
            method: 'POST',
            signal: signal || undefined,
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify(payload),
          });
          if (!res.ok) {
            failedBatches += 1;
            continue;
          }
          const json = await res.json().catch(() => null);
          const verdicts = Array.isArray(json?.verdicts) ? json.verdicts : null;
          if (!verdicts) {
            failedBatches += 1;
            continue;
          }
          pairsChecked += batch.length;

          for (const v of verdicts) {
            const pair = pairLookup.get(v?.pair_id);
            if (!pair) continue;
            const refA = pair.aRef.refId;
            const refB = pair.bRef.refId;
            if (v.verdict === 'duplicate') {
              dedupeDsu.union(refA, refB);
            } else if (v.verdict === 'variant') {
              variantDsu.union(refA, refB);
            }
          }
        } catch (err) {
          if (err?.name === 'AbortError') {
            warning = 'Đã dừng quét AI; giữ kết quả gom trùng cục bộ.';
            break;
          }
          failedBatches += 1;
        }
      }

      if (failedBatches > 0 && !warning) {
        warning =
          pairsChecked > 0
            ? 'Một phần lô AI kiểm tra trùng không phản hồi; phần còn lại đã gom theo chuẩn cục bộ.'
            : 'AI kiểm tra trùng tạm thời không phản hồi; đã gom trùng chính xác cục bộ.';
      }
    }
  }

  // Tính cụm liên thông >= 2 câu và gán UUID ổn định
  const dedupeGroups = new Map();
  const variantGroups = new Map();

  for (const m of allMetas) {
    const dRoot = dedupeDsu.find(m.refId);
    if (!dedupeGroups.has(dRoot)) dedupeGroups.set(dRoot, []);
    dedupeGroups.get(dRoot).push(m);

    const vRoot = variantDsu.find(m.refId);
    if (!variantGroups.has(vRoot)) variantGroups.set(vRoot, []);
    variantGroups.get(vRoot).push(m);
  }

  const assignedDedupe = new Map();
  let clustersAssigned = 0;
  for (const members of dedupeGroups.values()) {
    if (members.length < 2) continue;
    const existingId = members.map((m) => m.dedupe_cluster_id).filter(Boolean).sort()[0];
    const seed = members.map((m) => m.canonical_hash).sort().join('|');
    const cid = existingId || deterministicUuid(`kv-dedupe:${subjectId || ''}:${seed}`);
    let touchesTarget = false;
    for (const m of members) {
      assignedDedupe.set(m.refId, cid);
      if (targetRefSet.has(m.refId)) touchesTarget = true;
    }
    if (touchesTarget) clustersAssigned += 1;
  }

  const assignedVariant = new Map();
  let variantsAssigned = 0;
  for (const members of variantGroups.values()) {
    if (members.length < 2) continue;
    const existingId = members.map((m) => m.variant_cluster_id).filter(Boolean).sort()[0];
    const seed = members.map((m) => m.math_skeleton_hash || m.canonical_hash).sort().join('|');
    const vid = existingId || deterministicUuid(`kv-variant:${subjectId || ''}:${seed}`);
    let touchesTarget = false;
    for (const m of members) {
      assignedVariant.set(m.refId, vid);
      if (targetRefSet.has(m.refId)) touchesTarget = true;
    }
    if (touchesTarget) variantsAssigned += 1;
  }

  // Xuất danh sách cập nhật cho mọi câu mục tiêu và các câu cũ bị thay đổi cụm
  const updates = [];
  for (const m of allMetas) {
    const nextDedupe = assignedDedupe.get(m.refId) || null;
    const nextVariant = assignedVariant.get(m.refId) || null;
    const isTarget = targetRefSet.has(m.refId);
    const changed =
      nextDedupe !== m.dedupe_cluster_id ||
      nextVariant !== m.variant_cluster_id ||
      m.q?.canonical_hash !== m.canonical_hash ||
      m.q?.math_skeleton_hash !== m.math_skeleton_hash;

    if (!isTarget && !changed) continue;
    if (!m.q?.id && !m.q?.question_key) continue;

    updates.push({
      id: m.q?.id || null,
      question_key: m.q?.question_key || null,
      canonical_hash: m.canonical_hash,
      math_skeleton_hash: m.math_skeleton_hash,
      dedupe_cluster_id: nextDedupe,
      variant_cluster_id: nextVariant,
    });
  }

  return {
    clustersAssigned,
    variantsAssigned,
    pairsChecked,
    updates,
    warning,
  };
}

// ---------- Tầng 3: Lọc tức thì lúc rút đề & Ôn câu sai (<5ms) ----------

function getTimestampMs(q) {
  const raw = q?.last_wrong_at || q?.updated_at || q?.created_at;
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Tầng 3 (<5ms, 0 API):
 * - Tối đa 1 câu mỗi `dedupe_cluster_id || canonical_hash` (loại hoàn toàn câu trùng lặp thật).
 * - Ưu tiên rải đều `variant_cluster_id` (lượt 1 tối đa 1 câu/cụm biến thể; chỉ bù thêm biến thể nếu `limit` yêu cầu vượt số cụm độc lập).
 * - Lưới lọc Jaccard token chuẩn hóa >= 0.78 cho các câu chưa gắn cụm.
 */
export function selectDiverseQuestions(questions, { limit = questions?.length ?? 0, preferNewest = false } = {}) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  const targetLimit = Math.max(0, Math.min(questions.length, Math.floor(Number(limit) || questions.length)));
  if (targetLimit === 0) return [];

  const ordered = questions.map((q, idx) => ({ q, idx }));
  if (preferNewest) {
    ordered.sort((a, b) => {
      const diff = getTimestampMs(b.q) - getTimestampMs(a.q);
      return diff !== 0 ? diff : a.idx - b.idx;
    });
  }

  const usedDedupeKeys = new Set();
  const usedVariantKeys = new Set();
  const pickedByQtype = new Map();
  const picked = [];
  const variantOverflow = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const q = ordered[i].q;
    if (!q || typeof q !== 'object') continue;

    const qtype = String(q.qtype || 'mcq').toLowerCase();
    const dedupeKey =
      (typeof q.dedupe_cluster_id === 'string' && q.dedupe_cluster_id) ||
      (typeof q.canonical_hash === 'string' && q.canonical_hash) ||
      computeQuestionFingerprints(q).canonical_hash;

    // Quy tắc cứng: tối đa 1 câu mỗi dedupe_cluster_id || canonical_hash
    if (usedDedupeKeys.has(dedupeKey)) {
      continue;
    }

    const variantKey =
      typeof q.variant_cluster_id === 'string' && q.variant_cluster_id ? q.variant_cluster_id : null;

    if (variantKey && usedVariantKeys.has(variantKey)) {
      // Ghi nhận câu biến thể vào hàng chờ bù (chỉ dùng nếu thiếu câu so với limit)
      usedDedupeKeys.add(dedupeKey);
      variantOverflow.push({ q, qtype, dedupeKey, variantKey });
      continue;
    }

    // Lưới lọc Jaccard token chuẩn hóa >= 0.78 cho câu chưa phân cụm (hoặc chống lọt câu gần trùng)
    const normText = normalizeQuestionTextForMatch(q);
    const tokens = tokenizeForSimilarity(normText);
    const typePicked = pickedByQtype.get(qtype) || [];

    let isNearDup = false;
    if (tokens.size >= 4 && typePicked.length > 0) {
      // Quét tối đa 160 câu gần nhất cùng dạng để luôn dưới 5ms ngay cả với kho >1000 câu
      const startIdx = Math.max(0, typePicked.length - 160);
      for (let j = typePicked.length - 1; j >= startIdx; j -= 1) {
        const prev = typePicked[j];
        // Nếu 2 câu đã được AI gắn cùng variant_cluster_id khác nhau thì tôn trọng phân loại biến thể
        if (variantKey && prev.variantKey && variantKey === prev.variantKey) continue;
        if (jaccardSets(tokens, prev.tokens, DRAW_JACCARD_THRESHOLD) >= DRAW_JACCARD_THRESHOLD) {
          isNearDup = true;
          break;
        }
      }
    }

    if (isNearDup) {
      usedDedupeKeys.add(dedupeKey);
      continue;
    }

    usedDedupeKeys.add(dedupeKey);
    if (variantKey) usedVariantKeys.add(variantKey);
    if (!pickedByQtype.has(qtype)) pickedByQtype.set(qtype, []);
    pickedByQtype.get(qtype).push({ tokens, variantKey });
    picked.push(q);

    if (picked.length >= targetLimit) {
      return picked;
    }
  }

  // Bù câu biến thể theo vòng tròn (round-robin theo variantKey) chỉ khi tổng số cụm độc lập < targetLimit
  if (picked.length < targetLimit && variantOverflow.length > 0) {
    const buckets = new Map();
    for (const item of variantOverflow) {
      if (!buckets.has(item.variantKey)) buckets.set(item.variantKey, []);
      buckets.get(item.variantKey).push(item.q);
    }
    const queues = Array.from(buckets.values());
    let progressed = true;
    while (picked.length < targetLimit && progressed) {
      progressed = false;
      for (const queue of queues) {
        if (picked.length >= targetLimit) break;
        if (queue.length > 0) {
          picked.push(queue.shift());
          progressed = true;
        }
      }
    }
  }

  return picked;
}
