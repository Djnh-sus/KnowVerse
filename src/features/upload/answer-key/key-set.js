// src/features/upload/answer-key/key-set.js — Hằng số tiêu đề đáp án, chuẩn hóa token đáp án & kho lưu AnswerKeySet.
import {
  COGNITIVE_TAG_RE,
  stripMarkdownWrappers,
  isPlaceholderAnswer,
  parseBooleanFlag,
  parseTfAnswerString,
} from '../shared/quiz-tokens.js';

export const ANSWER_KEY_HEADING_RE =
  /^(?:#{1,4}\s*)?(?:\*\*|__|\+\+){0,2}(?:[A-Z]\.\s+|[IVX]+\.\s+)?(?:bảng\s+đáp\s+án(?:\s+nhanh|\s+chi\s+tiết|\s+tham\s+khảo|\s+trắc\s+nghiệm)?|đáp\s+án(?:\s*(?:&|và)\s*(?:hướng\s+dẫn\s+(?:chấm|giải)|thang\s+điểm|biểu\s+điểm|lời\s+giải(?:\s+chi\s+tiết)?)|\s+(?:tham\s+khảo|chi\s+tiết|trắc\s+nghiệm|đề\b.*|phần\s+[IVX0-9]+.*))?|hướng\s+dẫn\s+chấm(?:\s+chi\s+tiết|\s*(?:&|và)\s*(?:thang\s+điểm|biểu\s+điểm))?|hướng\s+dẫn\s+giải(?:\s+chi\s+tiết)?|lời\s+giải\s+chi\s+tiết|answer\s+key|key)(?:\*\*|__|\+\+){0,2}\s*[:\-–—.]*$/i;

export const SOLUTION_ONLY_HEADING_RE =
  /^(?:#{1,4}\s*)?(?:\*\*|__|\+\+){0,2}(?:[A-Z]\.\s+|[IVX]+\.\s+)?(?:hướng\s+dẫn\s+giải(?:\s+chi\s+tiết)?|lời\s+giải(?:\s+chi\s+tiết)?|giải\s+chi\s+tiết)(?:\*\*|__|\+\+){0,2}\s*[:\-–—.]*$/i;

export function isAnswerKeyHeadingLine(rawLine) {
  const cleaned = stripMarkdownWrappers(rawLine);
  if (!cleaned || cleaned.length > 140) return false;
  // Loại trừ dòng đáp án nội tuyến của từng câu như "Đáp án: A", "ĐÁP ÁN: 5,00", "Đáp án: a) Đúng..."
  if (/^đáp\s+án\s*[:\-]\s*\S+/i.test(cleaned)) {
    const after = cleaned.replace(/^đáp\s+án\s*[:\-]\s*/i, '').trim();
    if (!/^(?:phần|part|đề|mã\s+đề|trắc\s+nghiệm|bảng)/i.test(after)) {
      return false;
    }
  }
  return ANSWER_KEY_HEADING_RE.test(cleaned);
}

export function isPlaceholderKeyValue(val) {
  return isPlaceholderAnswer(val);
}

export function stripCognitiveTags(val) {
  return String(val ?? '')
    .replace(COGNITIVE_TAG_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeShortAnswerValue(raw) {
  let s = stripCognitiveTags(stripMarkdownWrappers(raw))
    .replace(/\u2212|\u2013|\u2014/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return '';
  // Bỏ dấu $ thừa quanh số thuần như "$23,1$" nhưng giữ nguyên biểu thức LaTeX thật như "$\frac{3}{2}$"
  const pureNumLatex = s.match(/^\$\s*([-+]?\d+(?:[.,]\d+)?)\s*\$$/);
  if (pureNumLatex) s = pureNumLatex[1];
  s = s.replace(/^-\s+(\d)/, '-$1');
  return s;
}

export function parseBoolToken(raw) {
  const cleaned = stripCognitiveTags(stripMarkdownWrappers(raw));
  if (!cleaned) return null;
  return parseBooleanFlag(cleaned, { allowCheckmark: true });
}

export function encodeTfVals(vals) {
  if (!Array.isArray(vals) || vals.length < 2) return '';
  const chars = [0, 1, 2, 3].map((i) => (vals[i] === true ? 'Đ' : vals[i] === false ? 'S' : '?'));
  return chars.some((c) => c !== '?') ? chars.join('') : '';
}

export function parseMcqLetter(raw) {
  const s = stripCognitiveTags(stripMarkdownWrappers(raw));
  if (!s) return '';
  const m =
    s.match(/^(?:đáp\s*án|đa|key|chọn)\s*[:\-]?\s*\*?\s*([A-F])(?:\s*[.)])?\s*$/i) ||
    s.match(/^\*?\s*([A-F])(?:\s*[.)])?\s*$/i);
  return m ? m[1].toUpperCase() : '';
}

export function detectExamCodeHeading(line) {
  const t = stripMarkdownWrappers(line);
  const m = t.match(/^(?:đáp\s+án\s+)?mã\s+đề(?:\s+thi)?\s*[:\-]?\s*([A-Za-z0-9]{2,6})\s*$/i);
  return m ? m[1].toUpperCase() : null;
}

function isCompatibleKeyValue(partHint, candidateVal) {
  if (!candidateVal || isPlaceholderKeyValue(candidateVal)) return false;
  const trimmed = String(candidateVal).trim();
  if (!partHint) return true;
  if (partHint === 'mcq') return Boolean(parseMcqLetter(trimmed));
  if (partHint === 'tf') return Boolean(parseTfAnswerString(trimmed));
  if (partHint === 'short') {
    if (/^[A-F]$/i.test(trimmed)) return false;
    if (/^[ĐDSTFU?]{4}$/i.test(trimmed.replace(/[\s,;\-|/]+/g, ''))) return false;
    return true;
  }
  return true;
}

export function normalizeStemLookup(rawText) {
  const clean = String(rawText ?? '')
    .replace(/^(?:câu|bài|question)\s*\d+\s*[:.)\-]?\s*/i, '')
    .replace(/\$+/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
    .replace(/[{}()[\].,;:!?'"`~^_*+|\\/–—-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  if (!clean) return { key: '', tokens: new Set() };
  const tokenList = clean.split(' ').filter((w) => w.length >= 2 || /^\d+$/.test(w));
  return { key: clean, tokens: new Set(tokenList) };
}

export function computeTokenJaccard(setA, setB) {
  if (!setA?.size || !setB?.size) return 0;
  let inter = 0;
  const [small, big] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  for (const tok of small) {
    if (big.has(tok)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

export function createEmptyKeySet() {
  const answers = new Map();
  const explains = new Map();
  const byPart = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const global = new Map();
  const explainByPart = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const globalExplain = new Map();
  const byStem = new Map();
  const orderedByPart = new Map([
    ['mcq', []],
    ['tf', []],
    ['short', []],
  ]);

  const set = {
    answers,
    explains,
    byPart,
    global,
    explainByPart,
    globalExplain,
    byStem,
    orderedByPart,
    count: 0,
    recordAnswer(part, qNum, rawVal, { overwrite = true } = {}) {
      if (!Number.isInteger(qNum) || qNum < 1 || qNum > 300) return false;
      const val = String(rawVal ?? '').trim();
      if (!val || isPlaceholderKeyValue(val)) return false;
      const effPart = part === 'mcq' || part === 'tf' || part === 'short' ? part : null;
      const key = `${effPart || 'any'}:${qNum}`;
      if (!overwrite && answers.has(key)) return false;
      const existed = answers.has(key);
      answers.set(key, val);
      if (effPart) byPart.get(effPart).set(qNum, val);
      if (!global.has(qNum) || !effPart) global.set(qNum, val);
      if (!existed) set.count += 1;
      return true;
    },
    recordExplain(part, qNum, expText) {
      if (!Number.isInteger(qNum) || qNum < 1 || qNum > 300) return false;
      const clean = String(expText ?? '').trim();
      if (!clean) return false;
      const effPart = part === 'mcq' || part === 'tf' || part === 'short' ? part : null;
      const key = `${effPart || 'any'}:${qNum}`;
      explains.set(key, clean);
      if (effPart) explainByPart.get(effPart).set(qNum, clean);
      if (!globalExplain.has(qNum) || !effPart) globalExplain.set(qNum, clean);
      return true;
    },
    recordStemEntry(part, { qNum = null, rawAnswer = '', explain = '', stemText = '' } = {}) {
      const effPart = part === 'mcq' || part === 'tf' || part === 'short' ? part : null;
      if (!effPart) return false;
      const cleanAns = String(rawAnswer ?? '').trim();
      const cleanExp = String(explain ?? '').trim();
      if (!cleanAns && !cleanExp) return false;
      const { key: stemKey, tokens: stemTokens } = normalizeStemLookup(stemText);
      const entry = {
        part: effPart,
        qNum: Number.isInteger(qNum) && qNum > 0 ? qNum : null,
        rawAnswer: cleanAns,
        explain: cleanExp,
        stemKey,
        stemTokens,
      };
      orderedByPart.get(effPart).push(entry);
      if (stemKey && stemKey.length >= 6) {
        const mapKey = `${effPart}:${stemKey}`;
        if (!byStem.has(mapKey)) byStem.set(mapKey, []);
        byStem.get(mapKey).push(entry);
      }
      return true;
    },
    lookupByStem(partHint, stemText, usedEntries = null) {
      const effPart = partHint === 'mcq' || partHint === 'tf' || partHint === 'short' ? partHint : null;
      if (!effPart) return null;
      const { key: stemKey, tokens: stemTokens } = normalizeStemLookup(stemText);
      if (stemKey && stemKey.length >= 6) {
        const exactList = byStem.get(`${effPart}:${stemKey}`) || [];
        const exactHit = exactList.find((e) => !usedEntries?.has(e));
        if (exactHit) return exactHit;
      }
      if (stemTokens.size < 3) return null;
      const pool = orderedByPart.get(effPart) || [];
      let best = null;
      let bestScore = 0;
      for (const entry of pool) {
        if (usedEntries?.has(entry) || entry.stemTokens.size < 3) continue;
        const score = computeTokenJaccard(stemTokens, entry.stemTokens);
        if (score >= 0.72 && score > bestScore) {
          bestScore = score;
          best = entry;
        }
      }
      return best;
    },
    lookup(partHint, qNum) {
      const hasPartKeys = byPart.get('mcq').size > 0 || byPart.get('tf').size > 0 || byPart.get('short').size > 0;
      if (partHint && byPart.get(partHint)?.has(qNum)) {
        return byPart.get(partHint).get(qNum);
      }
      if (partHint && hasPartKeys) {
        const anyVal = answers.get(`any:${qNum}`);
        if (anyVal && isCompatibleKeyValue(partHint, anyVal)) return anyVal;
        return '';
      }
      const glob = global.get(qNum) || '';
      return isCompatibleKeyValue(partHint, glob) ? glob : '';
    },
    lookupExplain(partHint, qNum) {
      const hasPartExp =
        explainByPart.get('mcq').size > 0 || explainByPart.get('tf').size > 0 || explainByPart.get('short').size > 0;
      if (partHint && explainByPart.get(partHint)?.has(qNum)) {
        return explainByPart.get(partHint).get(qNum);
      }
      if (partHint && hasPartExp) {
        return explains.get(`any:${qNum}`) || '';
      }
      return globalExplain.get(qNum) || '';
    },
  };

  return set;
}

export function classifyAndRecordCellAnswer(keySet, activePart, qNum, rawAns, rawExp = '') {
  const clean = stripCognitiveTags(stripMarkdownWrappers(rawAns));
  if (!clean || isPlaceholderKeyValue(clean)) return false;

  const effPart = activePart === 'auto' ? null : activePart;
  const mcq = parseMcqLetter(clean);
  const tfVals = parseTfAnswerString(clean);

  if (effPart === 'mcq') {
    if (!mcq) return false;
    keySet.recordAnswer('mcq', qNum, mcq);
    if (rawExp) keySet.recordExplain('mcq', qNum, rawExp);
    return true;
  }
  if (effPart === 'tf') {
    const encoded = encodeTfVals(tfVals);
    if (!encoded) return false;
    keySet.recordAnswer('tf', qNum, encoded);
    if (rawExp) keySet.recordExplain('tf', qNum, rawExp);
    return true;
  }
  if (effPart === 'short') {
    const norm = normalizeShortAnswerValue(clean);
    if (!norm) return false;
    keySet.recordAnswer('short', qNum, norm);
    if (rawExp) keySet.recordExplain('short', qNum, rawExp);
    return true;
  }

  if (tfVals) {
    const encoded = encodeTfVals(tfVals);
    if (encoded) {
      keySet.recordAnswer('tf', qNum, encoded);
      if (rawExp) keySet.recordExplain('tf', qNum, rawExp);
      return true;
    }
  }
  if (mcq) {
    keySet.recordAnswer('mcq', qNum, mcq);
    if (rawExp) keySet.recordExplain('mcq', qNum, rawExp);
    return true;
  }
  const normShort = normalizeShortAnswerValue(clean);
  if (normShort && normShort.length <= 80 && !/[?¿]/.test(normShort)) {
    keySet.recordAnswer('short', qNum, normShort);
    if (rawExp) keySet.recordExplain('short', qNum, rawExp);
    return true;
  }
  return false;
}
