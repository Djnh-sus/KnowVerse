// src/features/upload/marker/compact-quiz.js — Tái dựng câu hỏi từ định dạng siêu gọn compact_questions & hạt nhân tra cứu đáp án.
import { markdownToDoc } from '../../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../../editor/quiz-builder.js';
import {
  LETTERS,
  cleanStemHeadingPrefix,
  stripFullBodyUnderline,
  inspectOptionClue,
  isPlaceholderAnswer,
  parseTfAnswerString,
} from '../shared/quiz-tokens.js';
import {
  expandInlineOptionLines,
  extractQuestionAnswerEvidence,
} from '../structure-scanner.js';
import {
  ANSWER_KEY_HEADING_RE,
  isAnswerKeyHeadingLine,
  normalizeShortAnswerValue,
} from '../answer-key-parser.js';
import { cleanHtmlToMarkdown } from '../html-cleaner.js';

const EXPLAIN_SECTION_HEADING_RE =
  /^(?:#{1,3}\s*)?(?:\*\*|__)?(?:hướng\s+dẫn\s+giải(?:\s+chi\s+tiết)?|lời\s+giải(?:\s+chi\s+tiết)?|giải\s+chi\s+tiết)(?:\*\*|__)?\s*[:\-]*$/i;

export function sliceLines(lines, start1, end1) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const s = Math.max(1, Number(start1) || 1);
  const e = Math.min(lines.length, Math.max(s, Number(end1) || s));
  return lines.slice(s - 1, e);
}

export function cleanOptionPrefix(text) {
  const s = String(text || '')
    .trim()
    .replace(/^\*?\s*(?:\*\*|__|\+\+){0,2}(?:[A-F](?:\*\*|__|\+\+)?[.)]|[a-d](?:\*\*|__|\+\+)?[.):])(?:\*\*|__|\+\+){0,2}\s*/, '')
    .replace(/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[sai\]|\(sai\)|\(s\)|\[s\])$/i, '')
    .trim();
  const hasTable = s.includes('\n') && /\|/.test(s);
  return cleanHtmlToMarkdown(s, { inline: !hasTable });
}

function inferCompactTfFromClues(clues) {
  if (!Array.isArray(clues) || clues.length !== 4) return null;
  const starredCount = clues.filter((c) => c?.starred === true).length;
  if (starredCount >= 1 && starredCount < 4) {
    return clues.map((c) => c?.starred === true);
  }
  const underlineFlags = clues.map((c) => c?.underline === true);
  const hits = underlineFlags.filter(Boolean).length;
  if (hits >= 1 && hits < 4) return underlineFlags;
  return null;
}

function parseLineRange(token) {
  const m = String(token || '').trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) return null;
  const a = Number(m[1]);
  const b = Number(m[2] || m[1]);
  return [Math.min(a, b), Math.max(a, b)];
}

function expandOptLineSpec(specStr, lines) {
  const out = [];
  if (!specStr) return out;
  const visitedLines = new Set();
  for (const tok of String(specStr).split(',')) {
    const r = parseLineRange(tok);
    if (!r) continue;
    for (let ln = r[0]; ln <= r[1]; ln += 1) {
      if (visitedLines.has(ln)) continue;
      visitedLines.add(ln);
      const raw = String(lines[ln - 1] || '').trim();
      if (!raw) continue;
      const expanded = expandInlineOptionLines(raw);
      for (const seg of expanded) {
        if (seg) out.push(seg);
      }
    }
  }
  return out;
}

export function extractStemQuestionNumber(stemLines) {
  const first = String(stemLines?.[0] || '').trim();
  const m =
    first.match(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*(\d+)/i) ||
    first.match(/^(?:\*\*|__)?(\d{1,3})\s*[.)]\s+\S/);
  return m ? Number(m[1]) : null;
}

export function recordCompactAnswerKey(entry, byPart, globalMap) {
  if (typeof entry === 'string') {
    const m = entry.trim().match(/^(?:(I{1,3}|1|2|3|mcq|tf|short)\s*[-:]\s*)?(?:câu\s*)?(\d{1,3})\s*[:=\-]\s*(.+)$/i);
    if (!m) return;
    const rawPart = String(m[1] || '').toUpperCase();
    const num = Number(m[2]);
    const ans = m[3].trim();
    if (!Number.isInteger(num) || num < 1 || !ans) return;
    const part =
      rawPart === 'I' || rawPart === '1' || rawPart === 'MCQ'
        ? 'mcq'
        : rawPart === 'II' || rawPart === '2' || rawPart === 'TF'
          ? 'tf'
          : rawPart === 'III' || rawPart === '3' || rawPart === 'SHORT'
            ? 'short'
            : null;
    if (part && byPart.has(part)) byPart.get(part).set(num, ans);
    if (!globalMap.has(num) || !part) globalMap.set(num, ans);
    return;
  }
  if (entry && typeof entry === 'object' && Number.isInteger(entry.q_num) && entry.answer) {
    globalMap.set(entry.q_num, String(entry.answer).trim());
  }
}

export function splitCompactQuestionRow(rawRow) {
  const parts = String(rawRow || '').split('|');
  if (parts.length < 2) return null;
  const qtype = String(parts[0] || '').trim().toLowerCase();
  const stemSpec = parts[1] || '';
  const optSpec = parts.length >= 3 ? parts[2] || '' : '';
  let ansSpec = '';
  let expSpec = '';
  if (parts.length === 4) {
    ansSpec = parts[3] || '';
  } else if (parts.length >= 5) {
    expSpec = parts[parts.length - 1] || '';
    ansSpec = parts.slice(3, -1).join('|');
  }
  return { qtype, stemSpec, optSpec, ansSpec, expSpec };
}

export function splitShortAccepted(rawStr) {
  const s = String(rawStr || '').trim();
  if (!s) return [];
  if (!s.includes('|')) {
    return isPlaceholderAnswer(s) ? [] : [s];
  }
  const parts = [];
  let cur = '';
  let inMath = false;
  let inAbs = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === '$' && s[i - 1] !== '\\') {
      inMath = !inMath;
      cur += ch;
      continue;
    }
    if (ch === '|' && !inMath) {
      const prev = s[i - 1] || '';
      const next = s[i + 1] || '';
      const isOpenAbs = !inAbs && (!prev || /[\s=+\-*/(,;:]/.test(prev)) && next && !/\s/.test(next);
      const isCloseAbs = inAbs && prev && !/\s/.test(prev);
      if (isOpenAbs) {
        inAbs = true;
        cur += ch;
        continue;
      }
      if (isCloseAbs) {
        inAbs = false;
        cur += ch;
        continue;
      }
      if (!inAbs) {
        parts.push(cur);
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  parts.push(cur);
  return parts.map((x) => x.trim()).filter((x) => x && !isPlaceholderAnswer(x));
}

export function parseAnswerKeyEntry(rawAns, qtype, optCount) {
  const s = String(rawAns || '').trim();
  if (!s) return null;
  if (qtype === 'mcq') {
    const m = s.toUpperCase().match(/^(?:(?:ĐÁP\s*ÁN|ĐA|KEY|CHỌN)\s*[:\-]?\s*)?\*?\s*([A-F])(?:\s*[.)])?\s*$/);
    if (m) {
      const idx = LETTERS.indexOf(m[1]);
      if (idx >= 0 && idx < optCount) return { index: idx };
    }
    return null;
  }
  if (qtype === 'tf') {
    const parsed = parseTfAnswerString(s);
    if (parsed) return { values: parsed };
    return null;
  }
  const accepted = splitShortAccepted(normalizeShortAnswerValue(cleanHtmlToMarkdown(s, { inline: true })));
  return accepted.length ? { accepted } : null;
}

export function isGlobalAnswerCompatible(qtype, val) {
  const trimmed = String(val || '').trim();
  if (!trimmed) return false;
  if (qtype === 'mcq') return parseAnswerKeyEntry(trimmed, 'mcq', 6) !== null;
  if (qtype === 'tf') return parseTfAnswerString(trimmed) !== null;
  if (qtype === 'short') {
    if (/^[A-F]$/i.test(trimmed)) return false;
    if (/^[ĐDSTF]{4}$/i.test(trimmed.replace(/[\s,;\-|/]+/g, ''))) return false;
    return true;
  }
  return true;
}

export function lookupAnswerKeyValue(keyCtx, qtype, stemQNum, globalSeqNum) {
  const localNum = stemQNum || keyCtx.partCounters[qtype] || globalSeqNum;
  if (keyCtx.byPartAnswerKey.get(qtype)?.has(localNum)) {
    return keyCtx.byPartAnswerKey.get(qtype).get(localNum);
  }
  if (keyCtx.externalAnswerKey?.lookup) {
    const fromExt = keyCtx.externalAnswerKey.lookup(qtype, localNum);
    if (fromExt) return fromExt;
  }
  if (keyCtx.hasPartKeys) return '';
  if (stemQNum && keyCtx.globalAnswerKey.has(stemQNum)) {
    const cand = keyCtx.globalAnswerKey.get(stemQNum);
    if (isGlobalAnswerCompatible(qtype, cand)) return cand;
  }
  const seqCand = keyCtx.globalAnswerKey.get(globalSeqNum) || '';
  return isGlobalAnswerCompatible(qtype, seqCand) ? seqCand : '';
}

export function lookupExternalExplainValue(keyCtx, qtype, stemQNum, globalSeqNum) {
  if (!keyCtx.externalExplainKey?.lookup) return '';
  const localNum = stemQNum || keyCtx.partCounters[qtype] || globalSeqNum;
  return keyCtx.externalExplainKey.lookup(qtype, localNum) || '';
}

function computeCompactEvidenceEnd(lines, stemRange, optSpec, expRange, compactStarts, rowIdx) {
  let nextStart = lines.length + 1;
  for (let nj = rowIdx + 1; nj < compactStarts.length; nj += 1) {
    if (compactStarts[nj] && compactStarts[nj] > stemRange[0]) {
      nextStart = compactStarts[nj];
      break;
    }
  }
  const optEndLines = String(optSpec || '')
    .split(',')
    .map((tok) => parseLineRange(tok)?.[1] || 0);
  const maxCovered = Math.max(stemRange[1], expRange ? expRange[1] : 0, ...optEndLines);
  let evidenceEnd = Math.min(lines.length, Math.max(maxCovered, nextStart - 1));
  for (let ln = stemRange[0] + 1; ln <= evidenceEnd; ln += 1) {
    const trimmedLn = String(lines[ln - 1] || '').trim();
    if (
      isAnswerKeyHeadingLine(trimmedLn) ||
      ANSWER_KEY_HEADING_RE.test(trimmedLn) ||
      EXPLAIN_SECTION_HEADING_RE.test(trimmedLn)
    ) {
      evidenceEnd = Math.max(stemRange[1], ln - 1);
      break;
    }
  }
  return evidenceEnd;
}

function collectCompactOptionData(rawOptSegments, qtype) {
  const optionTexts = [];
  const optionClues = [];
  const inlineTfVals = [];
  let markedCorrectIdx = null;

  for (const seg of rawOptSegments) {
    const cleanTxt = cleanOptionPrefix(seg);
    if (!cleanTxt) continue;
    const clue = inspectOptionClue(seg);
    if (clue.starred && markedCorrectIdx == null) markedCorrectIdx = optionTexts.length;
    if (qtype === 'tf') {
      if (/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\])$/i.test(seg)) inlineTfVals.push(true);
      else if (/(\[sai\]|\(sai\)|\(s\)|\[s\])$/i.test(seg)) inlineTfVals.push(false);
      else inlineTfVals.push(null);
    }
    optionTexts.push(cleanTxt);
    optionClues.push(clue);
  }
  return { optionTexts, optionClues, inlineTfVals, markedCorrectIdx };
}

function buildCompactTfQuestion({
  contentDoc,
  optionTexts,
  optionClues,
  inlineTfVals,
  keyFallback,
  aiAnsRaw,
  explainDoc,
  stemQNum,
  index,
}) {
  const fourOpts = [0, 1, 2, 3].map((i) => optionTexts[i] || '');
  let vals = [0, 1, 2, 3].map((i) => (typeof inlineTfVals[i] === 'boolean' ? inlineTfVals[i] : null));
  const fromKeyOrAi = keyFallback || aiAnsRaw;
  if (fromKeyOrAi && vals.some((v) => v === null)) {
    const parsed = parseAnswerKeyEntry(fromKeyOrAi, 'tf', 4)?.values;
    if (parsed) vals = [0, 1, 2, 3].map((i) => (vals[i] !== null ? vals[i] : parsed[i]));
  }
  if (aiAnsRaw && vals.some((v) => v === null)) {
    const parsedAi = parseAnswerKeyEntry(aiAnsRaw, 'tf', 4)?.values;
    if (parsedAi) vals = [0, 1, 2, 3].map((i) => (vals[i] !== null ? vals[i] : parsedAi[i]));
  }
  let usedUnderlineClue = false;
  if (vals.every((v) => v === null) && optionClues.length === 4) {
    const inferred = inferCompactTfFromClues(optionClues);
    if (inferred) {
      vals = inferred;
      usedUnderlineClue = !optionClues.some((c) => c?.starred);
    }
  }
  const cleanFourOpts = fourOpts.map((txt, idx) =>
    usedUnderlineClue && vals[idx] === true && optionClues[idx]?.underlineFull ? stripFullBodyUnderline(txt) : txt
  );
  return normalizeIncomingQuestion(
    {
      qtype: 'tf',
      content: contentDoc,
      options: cleanFourOpts,
      answer: { values: vals },
      explain: explainDoc,
      sourceQNum: stemQNum,
      partHint: 'tf',
    },
    index
  );
}

function buildCompactMcqQuestion({
  contentDoc,
  optionTexts,
  optionClues,
  markedCorrectIdx,
  keyFallback,
  evidence,
  aiAnsRaw,
  explainDoc,
  stemQNum,
  index,
}) {
  const cleanOpts = optionTexts.slice(0, 6);
  // Ưu tiên: bảng đáp án -> dấu hiệu trích từ nguồn -> đáp án AI có bằng chứng nguồn -> dấu `*` -> gạch chân duy nhất
  let ansIdx = null;
  if (keyFallback) {
    const parsedKey = parseAnswerKeyEntry(keyFallback, 'mcq', cleanOpts.length);
    if (parsedKey && Number.isInteger(parsedKey.index)) ansIdx = parsedKey.index;
  }
  if (ansIdx == null && evidence.hasMcq && evidence.mcqIndex < cleanOpts.length) {
    ansIdx = evidence.mcqIndex;
  }
  if (ansIdx == null && aiAnsRaw) {
    const parsedAi = parseAnswerKeyEntry(aiAnsRaw, 'mcq', cleanOpts.length);
    if (parsedAi && Number.isInteger(parsedAi.index)) ansIdx = parsedAi.index;
  }
  if (ansIdx == null) ansIdx = markedCorrectIdx;
  let usedUnderlineClue = false;
  if (ansIdx == null) {
    const hits = [];
    for (let k = 0; k < cleanOpts.length; k += 1) {
      if (optionClues[k]?.underline === true) hits.push(k);
    }
    if (hits.length === 1) {
      ansIdx = hits[0];
      usedUnderlineClue = true;
    }
  }
  const finalOpts = cleanOpts.map((txt, idx) =>
    usedUnderlineClue && idx === ansIdx && optionClues[idx]?.underlineFull ? stripFullBodyUnderline(txt) : txt
  );
  return normalizeIncomingQuestion(
    {
      qtype: 'mcq',
      content: contentDoc,
      options: finalOpts,
      answer: { index: ansIdx },
      explain: explainDoc,
      sourceQNum: stemQNum,
      partHint: 'mcq',
    },
    index
  );
}

export function applyCompactQuestionsChunk(lines, compactQuestions, keyCtx, questions) {
  const compactStarts = compactQuestions.map((r) => {
    const sr = typeof r === 'string' ? parseLineRange(r.split('|')[1]) : null;
    return sr ? sr[0] : null;
  });

  for (let rowIdx = 0; rowIdx < compactQuestions.length; rowIdx += 1) {
    const rawRow = compactQuestions[rowIdx];
    if (questions.length >= 200 || typeof rawRow !== 'string') continue;
    const parsedRow = splitCompactQuestionRow(rawRow);
    if (!parsedRow) continue;
    const { qtype, stemSpec, optSpec, ansSpec, expSpec } = parsedRow;
    if (!['mcq', 'tf', 'short'].includes(qtype)) continue;
    const stemRange = parseLineRange(stemSpec);
    if (!stemRange) continue;

    const stemLines = sliceLines(lines, stemRange[0], stemRange[1])
      .map((l) => l.trim())
      .filter(Boolean);
    const rawStemText = cleanHtmlToMarkdown(cleanStemHeadingPrefix(stemLines.join('\n')), { inline: false });
    if (!rawStemText) continue;

    keyCtx.partCounters[qtype] += 1;
    const stemQNum = extractStemQuestionNumber(stemLines);
    const globalSeqNum = questions.length + 1;
    const keyFallback = lookupAnswerKeyValue(keyCtx, qtype, stemQNum, globalSeqNum);
    const rawAiAns = String(ansSpec || '').trim();

    const expRange = parseLineRange(expSpec);
    const evidenceEnd = computeCompactEvidenceEnd(lines, stemRange, optSpec, expRange, compactStarts, rowIdx);
    const evidenceSlice = sliceLines(lines, stemRange[0], evidenceEnd);
    const evidence = extractQuestionAnswerEvidence(evidenceSlice.join('\n'), { partHint: qtype });
    const hasSourceAnswerCue = Boolean(
      evidence.hasExplicitAnswerLine || evidence.hasExplainAnswerMention || evidence.hasStarOrUnderline
    );
    const aiAnsRaw =
      (qtype === 'mcq' && (evidence.hasMcq || hasSourceAnswerCue)) ||
      (qtype === 'tf' && (evidence.hasTf || hasSourceAnswerCue)) ||
      (qtype === 'short' && (evidence.hasShort || evidence.hasExplicitAnswerLine || evidence.hasExplainAnswerMention))
        ? rawAiAns
        : '';

    const explainLines = expRange
      ? sliceLines(lines, expRange[0], expRange[1])
          .map((l) => l.trim().replace(/^(?:giải thích|lời giải|hướng dẫn(?:\s+giải)?)\s*[:\-]?\s*/i, ''))
          .filter(Boolean)
      : [];
    const extExp = explainLines.length ? '' : lookupExternalExplainValue(keyCtx, qtype, stemQNum, globalSeqNum);
    const finalExplain = explainLines.length ? explainLines.join('\n') : extExp;
    const explainDoc = finalExplain ? markdownToDoc(cleanHtmlToMarkdown(finalExplain, { inline: false })) : null;
    const contentDoc = markdownToDoc(rawStemText);

    if (qtype === 'mcq' || qtype === 'tf') {
      const rawOptSegments = expandOptLineSpec(optSpec || '', lines);
      const { optionTexts, optionClues, inlineTfVals, markedCorrectIdx } = collectCompactOptionData(rawOptSegments, qtype);

      if (qtype === 'tf' && optionTexts.length >= 2) {
        questions.push(
          buildCompactTfQuestion({
            contentDoc,
            optionTexts,
            optionClues,
            inlineTfVals,
            keyFallback,
            aiAnsRaw,
            explainDoc,
            stemQNum,
            index: questions.length,
          })
        );
        continue;
      }

      if (optionTexts.length >= 2) {
        questions.push(
          buildCompactMcqQuestion({
            contentDoc,
            optionTexts,
            optionClues,
            markedCorrectIdx,
            keyFallback,
            evidence,
            aiAnsRaw,
            explainDoc,
            stemQNum,
            index: questions.length,
          })
        );
        continue;
      }
    }

    // Trả lời ngắn (short) hoặc fallback nếu không có đủ phương án
    const ansSource = keyFallback || aiAnsRaw;
    const parsedShort = ansSource ? parseAnswerKeyEntry(ansSource, 'short', 0) : null;
    const accepted = parsedShort?.accepted || [];
    questions.push(
      normalizeIncomingQuestion(
        {
          qtype: 'short',
          content: contentDoc,
          options: null,
          answer: { accepted },
          explain: explainDoc,
          sourceQNum: stemQNum,
          partHint: 'short',
        },
        questions.length
      )
    );
  }
}
