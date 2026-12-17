// src/features/upload/shared/quiz-tokens.js — Hạt nhân chuẩn hóa token quiz, nhận diện phần thi, đáp án Đ/S, manh mối phương án & bảng GFM.

export const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
export const TF_LETTERS = ['a', 'b', 'c', 'd'];

export const COGNITIVE_TAG_RE = /\s*(?:\(|\[)\s*(?:NB|TH|VD|VDC|NT\d+|TH\d+|VD\d+|M\d+)\s*(?:\)|\])/gi;

const PLACEHOLDER_ANSWER_RE =
  /^(?:không\s*(?:có|rõ|biết|xác\s*định)?|chưa\s*(?:có|rõ|biết|xác\s*định|điền)(?:\s*đáp\s*án)?|không\s*có\s*đáp\s*án|n\/?a|none|null|nil|undefined|unknown|empty|blank|trống|để\s*trống|tự\s*điền|u+|\?+|\.{2,}|[-–—…]+)$/i;

export function stripMarkdownWrappers(s) {
  return String(s || '')
    .trim()
    .replace(/^#{1,6}\s*/, '')
    .replace(/\*\*|__|\+\+/g, '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isPlaceholderAnswer(val) {
  const s = String(val ?? '')
    .trim()
    .replace(/^[(\["']+|[\])"'.]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return true;
  return PLACEHOLDER_ANSWER_RE.test(s);
}

export function parseBooleanFlag(val, { allowCheckmark = false } = {}) {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === '1') return true;
  if (val === 0 || val === '0') return false;
  const s = stripMarkdownWrappers(val).toLowerCase();
  if (!s) return null;
  if (/^(?:đ|đúng|d|dung|true|t|yes|y|right|correct)$/.test(s)) return true;
  if (allowCheckmark && /^(?:x|✓|✔)$/.test(s)) return true;
  if (/^(?:s|sai|false|f|no|n|wrong|incorrect)$/.test(s)) return false;
  return null;
}

/**
 * Nhận diện đáp án Đúng/Sai 4 ý từ chuỗi đa định dạng:
 * - "a) Đúng, b) Sai, c) Đúng, d) Sai" / "a-Đ, b-S, c-Đ, d-S" / "a: Đúng\nb: Sai..."
 * - "a, c đúng; b, d sai" / "Đúng: a, c" / "Sai: b, d"
 * - "Đ - S - Đ - S" / "ĐSĐS" / "T F T F" / "TFUU" / "ĐS??"
 * Giữ chặt kiểm tra `!leftover` ở bước phân tách token tự do để chống false positive trong câu văn xuôi.
 */
export function parseTfAnswerString(raw) {
  const s = String(raw ?? '')
    .replace(COGNITIVE_TAG_RE, '')
    .replace(/\*\*|__|\+\+/g, '')
    .replace(/\*\s*(\(?\[?(?:đúng|sai|đ|s|true|false)\]?\)?)\s*\*/gi, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;

  // 1) Dạng gom nhóm: "a, c đúng; b, d sai" hoặc "Đúng: a, c | Sai: b, d"
  if (/(?:[a-dA-D]\s*(?:,|&|và)\s*[a-dA-D]|(?:ý\s*)?(?:đúng|sai)\s*[:\-]\s*[a-dA-D])/i.test(s)) {
    const grouped = [null, null, null, null];
    let groupHits = 0;
    const applyGroupLetters = (lettersStr, boolVal) => {
      const found = lettersStr.toLowerCase().match(/(?<![a-zđ])[a-d](?![a-zđ])/g) || [];
      for (const ch of found) {
        const idx = TF_LETTERS.indexOf(ch);
        if (idx >= 0) {
          grouped[idx] = boolVal;
          groupHits += 1;
        }
      }
    };
    const groupBeforeRe = /([a-dA-D](?:\s*(?:,|&|và)\s*[a-dA-D])*)\s*[:\-]?\s*(đúng|sai)(?![a-zđ])/gi;
    let gm;
    while ((gm = groupBeforeRe.exec(s)) !== null) {
      applyGroupLetters(gm[1], gm[2].toLowerCase() === 'đúng');
    }
    const groupAfterRe = /(?:ý\s*)?(đúng|sai)\s*[:\-]\s*([a-dA-D,\s&và]+)/gi;
    while ((gm = groupAfterRe.exec(s)) !== null) {
      applyGroupLetters(gm[2], gm[1].toLowerCase() === 'đúng');
    }
    if (groupHits >= 2) return grouped;
  }

  // 2) Dạng gán từng nhãn a/b/c/d -> Đúng/Sai
  const byLabel = [null, null, null, null];
  const labelRe = /(?:^|[\s,;|/(\n])(?:ý\s*)?([a-dA-D])\s*(?:[.):\-=>]+|\s+)\s*(đúng|sai|true|false|(?<![a-zA-ZđĐ])(?:đ|s|t|f)(?![a-zA-ZđĐ]))/gi;
  let m;
  let labelHits = 0;
  while ((m = labelRe.exec(s)) !== null) {
    const idx = TF_LETTERS.indexOf(m[1].toLowerCase());
    const flag = parseBooleanFlag(m[2]);
    if (idx >= 0 && flag !== null) {
      byLabel[idx] = flag;
      labelHits += 1;
    }
  }
  if (labelHits >= 2) return byLabel;

  // 3) Dạng chuỗi gọn 4 ký tự: "ĐSĐS", "DSDS", "TFTF", "TFUU", "ĐS??"
  const upper = s.toUpperCase();
  const upperNoPrefix = upper.replace(/^(?:ĐÁP\s*ÁN|ĐA|KEY)\s*[:\-]\s*/i, '');
  const compact = upperNoPrefix.replace(/[\s,;\-|/]+/g, '');
  if (/^[ĐDSTFU?]{4}$/.test(compact)) {
    const mapped = Array.from(compact).map((ch) =>
      ch === 'Đ' || ch === 'D' || ch === 'T' ? true : ch === 'S' || ch === 'F' ? false : null
    );
    return mapped.some((v) => v !== null) ? mapped : null;
  }

  // 4) Dạng 2..4 token cách nhau: "Đ - S - Đ - S", "Đúng, Sai, Đúng, Sai" (chặn false positive bằng !leftover)
  const tokens = upperNoPrefix.match(/(?:ĐÚNG|SAI|TRUE|FALSE|(?<![A-ZĐ])(?:Đ|S|T|F)(?![A-ZĐ]))/g) || [];
  if (tokens.length >= 2 && tokens.length <= 4) {
    const leftover = upperNoPrefix
      .replace(/(?:ĐÚNG|SAI|TRUE|FALSE|(?<![A-ZĐ])(?:Đ|S|T|F)(?![A-ZĐ]))/g, '')
      .replace(/[\s,;\-|/.()a-dA-D]+/g, '');
    if (!leftover) {
      return [0, 1, 2, 3].map((i) => {
        const tok = tokens[i];
        if (!tok) return null;
        return tok === 'Đ' || tok === 'ĐÚNG' || tok === 'T' || tok === 'TRUE';
      });
    }
  }

  return null;
}

export const EXPLICIT_CAU_ONLY_RE =
  /^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|question)\s*\d+(?:\])?\s*(?:(?:\(|\[)[^)\]]*(?:\)|\]))*\s*[:.)\-]?/i;

export const EXPLICIT_BAI_START_RE =
  /^(?:\*\*|__|#{1,4}\s*)?(?:\[)?bài\s*\d+(?:\])?\s*(?:(?:\(|\[)[^)\]]*(?:\)|\]))*\s*[:.)\-]?\s*(.*)$/i;

export const ANSWER_PREFIX_RE =
  /^(?:\*\*|__)?(?:đáp\s*án|đáp\s*số|đs|đa|key|chọn\s*đáp\s*án|kết\s*quả)(?:\*\*|__)?\s*[:\-]\s*(.*)$/i;

export const ANSWER_LINE_LOOSE_RE =
  /^(?:\*\*|__)?(?:đáp\s*án|đáp\s*số|đs|đa|key|chọn\s*đáp\s*án|kết\s*quả)(?:\*\*|__)?\s*[:\-]?\s*(.*)$/i;

export function isStandalonePageNumberLine(line) {
  const t = stripMarkdownWrappers(line);
  if (!t) return false;
  return /^(?:[-–—]?\s*\d{1,3}\s*[-–—]?|trang\s*\d{1,3}(?:\s*\/\s*\d{1,3})?)$/i.test(t);
}

export function hasExplicitCauQuestions(lines) {
  if (!Array.isArray(lines)) return false;
  return lines.some((ln) => EXPLICIT_CAU_ONLY_RE.test(String(ln || '').trim()));
}

function looksLikeLessonTitleBody(rest) {
  const clean = stripMarkdownWrappers(rest);
  if (!clean) return true;
  if (clean.includes('?') || clean.length > 120) return false;
  // Tiêu đề bài học thường in hoa gần hết chữ cái (vd: "AMINE", "AMINO ACID", "PEPTIDE, PROTEIN VÀ ENZYME")
  const letters = clean.match(/\p{L}/gu) || [];
  if (letters.length >= 3) {
    const upperCount = letters.filter((ch) => ch === ch.toUpperCase() && ch !== ch.toLowerCase()).length;
    if (upperCount / letters.length >= 0.7) return true;
  }
  return false;
}

/**
 * Nhận diện dòng tiêu đề phân mục (Chủ đề / Chương / Chuyên đề / Bài học) để KHÔNG biến thành câu hỏi.
 */
export function isSectionDividerHeadingLine(line, { usesExplicitCau = false } = {}) {
  const raw = String(line || '').trim();
  const t = stripMarkdownWrappers(raw);
  if (!t) return false;
  if (/^(?:chủ\s+đề|chương|chuyên\s+đề|tiết|tuần|học\s+kỳ|học\s+kì)\s*[IVX0-9]+(?:\b|[.:])/i.test(t)) {
    return true;
  }
  const mBai = raw.match(EXPLICIT_BAI_START_RE);
  if (mBai) {
    if (usesExplicitCau) return true;
    if (looksLikeLessonTitleBody(mBai[1])) return true;
  }
  return false;
}

export function isExplicitQuestionStart(line, { usesExplicitCau = false } = {}) {
  const t = String(line || '').trim();
  if (!t || isGfmTableLine(t)) return false;
  if (EXPLICIT_CAU_ONLY_RE.test(t)) return true;
  if (usesExplicitCau) return false;
  if (EXPLICIT_BAI_START_RE.test(t)) {
    return !isSectionDividerHeadingLine(t, { usesExplicitCau: false });
  }
  return false;
}

export function detectSectionPartHint(line) {
  const t = stripMarkdownWrappers(line);
  if (!t) return null;
  if (
    /^(?:phần|part)\s*(?:iv|4)\b/i.test(t) ||
    /^(?:phần|part)\s+[IVX0-9]+\b.*tự\s+luận/i.test(t) ||
    /^(?:[IVX0-9]+[.)]\s*)?tự\s+luận\b/i.test(t)
  ) {
    return 'essay';
  }
  // PHẦN I. TRẮC NGHIỆM KHÁCH QUAN (đề Sinh gộp 3 mục 1/2/3 bên trong -> 'auto')
  if (/^(?:phần|part)\s*(?:i|1)\b.*trắc\s+nghiệm\s+khách\s+quan/i.test(t)) {
    return 'auto';
  }
  if (
    /^(?:phần|part)\s*(?:ii|2)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?đúng\s*[-–/]\s*sai/i.test(t)
  ) {
    return 'tf';
  }
  if (
    /^(?:phần|part)\s*(?:iii|3)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?trả\s+lời\s+ngắn/i.test(t)
  ) {
    return 'short';
  }
  if (
    /^(?:phần|part)\s*(?:i|1)\b/i.test(t) ||
    /^(?:\d+[.)]\s*)?(?:câu\s+)?(?:trắc\s+nghiệm\s+)?(?:dạng\s+)?nhiều\s+(?:phương\s+án|lựa\s+chọn)/i.test(t)
  ) {
    return 'mcq';
  }
  return null;
}

export function cleanStemHeadingPrefix(rawText) {
  let s = String(rawText || '').trim();
  const hadLeadingBold = /^\*\*(?:câu|bài|question|\d)/i.test(s) && !/^\*\*[^*]+\*\*/.test(s.split('\n')[0]);
  s = s
    .replace(
      /^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*\d+(?:\])?\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))*\s*(?:\([^)]*\))?\s*[:.)\-]?(?:\*\*|__)?\s*/i,
      ''
    )
    .replace(/^(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*/i, '')
    .replace(/^\d{1,3}\s*[.)]\s*/, '')
    .trim();
  // Khôi phục dấu mở ** nếu ban đầu cả dòng đầu câu nằm trong một cặp **...** bị cắt đầu
  if (hadLeadingBold) {
    const firstLine = s.split('\n')[0] || '';
    const countBold = (firstLine.match(/\*\*/g) || []).length;
    if (countBold % 2 === 1) s = `**${s}`;
  }
  return s;
}

export function stripFullBodyUnderline(text) {
  const s = String(text || '').trim();
  const m = s.match(/^\+\+((?:(?!\+\+)[\s\S])+)\+\+$/);
  return m ? m[1].trim() : s;
}

export function isGfmTableLine(line) {
  const t = String(line || '').trim();
  if (!t || !t.includes('|')) return false;
  if (t.startsWith('|') && t.endsWith('|') && t.split('|').length >= 3) return true;
  return /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(t);
}

/**
 * Phân tích dấu hiệu đánh dấu đáp án trên một dòng phương án Markdown (dấu *, ++gạch chân++, **in đậm**).
 * Hỗ trợ chung cho cả scanner (MCQ & TF) và marker-applier (compact_questions).
 */
export function inspectOptionClue(rawLine, { normalizeBodyMarks = false } = {}) {
  const s = String(rawLine || '').trim();
  const m = s.match(
    /^(\*?)\s*((?:\*\*|__|\+\+){0,2})(?:([A-F])((?:\*\*|__|\+\+){0,2})([.)])|([a-d])((?:\*\*|__|\+\+){0,2})([.):]))((?:\*\*|__|\+\+){0,2})\s*(.+)$/
  );
  if (!m) {
    return {
      matched: false,
      starred: /^\*\s*(?:[A-F][.)]|[a-d][.):])/.test(s),
      kind: null,
      label: null,
      body: s,
      underline: false,
      underlineFull: false,
      boldLabel: false,
      boldFull: false,
    };
  }
  const pre = m[2] || '';
  const isMcq = Boolean(m[3]);
  const label = m[3] || m[6];
  const mid = m[4] || m[7] || '';
  const post = m[9] || '';
  let body = (m[10] || '').trim();

  const underlineLabel = pre.includes('++') || mid.includes('++') || post.includes('++');
  let underlineFull = false;
  let boldFull = false;

  if (pre.includes('++') && !mid.includes('++') && !post.includes('++') && body.endsWith('++')) {
    underlineFull = true;
    if (normalizeBodyMarks) body = `++${body.slice(0, -2).trim()}++`;
  }
  if ((pre.includes('**') || pre.includes('__')) && !mid && !post) {
    if (body.endsWith('**') || body.endsWith('__')) {
      boldFull = true;
      if (normalizeBodyMarks) {
        const mark = body.endsWith('__') ? '__' : '**';
        body = `${mark}${body.slice(0, -2).trim()}${mark}`;
      }
    }
  }
  if (/^\+\+(?:(?!\+\+)[\s\S])+\+\+$/.test(body)) underlineFull = true;
  if (/^(?:\*\*|__)(?:(?!\*\*|__)[\s\S])+(?:\*\*|__)$/.test(body)) boldFull = true;

  const boldLabel =
    pre.includes('**') ||
    pre.includes('__') ||
    mid.includes('**') ||
    mid.includes('__') ||
    post.includes('**') ||
    post.includes('__');

  return {
    matched: true,
    starred: m[1] === '*',
    kind: isMcq ? 'mcq' : 'tf',
    label,
    body,
    underline: underlineLabel || underlineFull,
    underlineFull,
    boldLabel: boldLabel || boldFull,
    boldFull,
  };
}

/**
 * Xây dựng các dòng bảng GFM chuẩn (hoặc các dòng `| a | b |` không kèm đường kẻ phân cách khi plainPipeRows=true).
 */
export function buildGfmTableLines(expandedRows, { maxCols = 20, plainPipeRows = false } = {}) {
  if (!Array.isArray(expandedRows) || !expandedRows.length) return [];
  let detectedMaxCols = 0;
  for (const row of expandedRows) {
    if (Array.isArray(row) && row.length > detectedMaxCols) {
      detectedMaxCols = row.length;
    }
  }
  if (detectedMaxCols < 2) return [];
  const colCount = Math.min(maxCols, detectedMaxCols);
  const pad = (cells) => {
    const out = cells.slice(0, colCount);
    while (out.length < colCount) out.push('');
    return out;
  };

  if (plainPipeRows) {
    return expandedRows.map((row) => `| ${pad(row).join(' | ')} |`);
  }

  const header = pad(expandedRows[0]);
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  for (let i = 1; i < expandedRows.length; i += 1) {
    lines.push(`| ${pad(expandedRows[i]).join(' | ')} |`);
  }
  return lines;
}
