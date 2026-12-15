// src/features/upload/marker-applier.js — Tầng 2: Tái dựng nguyên văn từ chỉ số dòng AI nhẹ đánh dấu (lossless).
import { sanitizeDoc } from '../editor/doc.js';
import { markdownToDoc } from '../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';
import {
  computeQuizDiagnostics,
  expandInlineOptionLines,
  parseTfAnswerString,
  isPlaceholderAnswer,
  extractQuestionAnswerEvidence,
  hasExplicitAnswerKeyHeading,
  ANSWER_KEY_HEADING_RE,
  isAnswerKeyHeadingLine,
} from './structure-scanner.js';
import { normalizeShortAnswerValue } from './answer-key-parser.js';
import { cleanHtmlToMarkdown } from './html-cleaner.js';

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function sliceLines(lines, start1, end1) {
  if (!Array.isArray(lines) || !lines.length) return [];
  const s = Math.max(1, Number(start1) || 1);
  const e = Math.min(lines.length, Math.max(s, Number(end1) || s));
  return lines.slice(s - 1, e);
}

function cleanStemPrefix(text) {
  let s = String(text || '').trim();
  const hadLeadingBold = /^\*\*(?:câu|bài|question|\d)/i.test(s) && !/^\*\*[^*]+\*\*/.test(s.split('\n')[0]);
  s = s
    .replace(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*\d+(?:\])?\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))*\s*(?:\([^)]*\))?\s*[:.)\-]?(?:\*\*|__)?\s*/i, '')
    .replace(/^(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*/i, '')
    .replace(/^\d{1,3}\s*[.)]\s*/, '')
    .trim();
  if (hadLeadingBold) {
    const firstLine = s.split('\n')[0] || '';
    if (((firstLine.match(/\*\*/g) || []).length) % 2 === 1) s = `**${s}`;
  }
  return s;
}

function stripFullUnderlineBody(text) {
  const s = String(text || '').trim();
  const m = s.match(/^\+\+((?:(?!\+\+)[\s\S])+)\+\+$/);
  return m ? m[1].trim() : s;
}

function cleanOptionPrefix(text) {
  let s = String(text || '')
    .trim()
    .replace(/^\*?\s*(?:\*\*|__|\+\+){0,2}(?:[A-F](?:\*\*|__|\+\+)?[.)]|[a-d](?:\*\*|__|\+\+)?[.):])(?:\*\*|__|\+\+){0,2}\s*/, '')
    .replace(/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[sai\]|\(sai\)|\(s\)|\[s\])$/i, '')
    .trim();
  const hasTable = s.includes('\n') && /\|/.test(s);
  return cleanHtmlToMarkdown(s, { inline: !hasTable });
}

function inspectCompactOptionClue(rawLine) {
  const s = String(rawLine || '').trim();
  const m = s.match(
    /^(\*?)\s*((?:\*\*|__|\+\+){0,2})(?:([A-F])((?:\*\*|__|\+\+){0,2})([.)])|([a-d])((?:\*\*|__|\+\+){0,2})([.):]))((?:\*\*|__|\+\+){0,2})\s*(.+)$/
  );
  if (!m) return { starred: /^\*\s*(?:[A-F][.)]|[a-d][.):])/.test(s), underline: false, underlineFull: false, boldLabel: false, boldFull: false };
  const pre = m[2] || '';
  const mid = m[4] || m[7] || '';
  const post = m[9] || '';
  const body = (m[10] || '').trim();
  const underlineLabel = pre.includes('++') || mid.includes('++') || post.includes('++');
  const underlineFull =
    /^\+\+(?:(?!\+\+)[\s\S])+\+\+$/.test(body) ||
    (pre.includes('++') && !mid.includes('++') && !post.includes('++') && body.endsWith('++'));
  const boldLabel =
    pre.includes('**') ||
    pre.includes('__') ||
    mid.includes('**') ||
    mid.includes('__') ||
    post.includes('**') ||
    post.includes('__');
  const boldFull =
    /^(?:\*\*|__)(?:(?!\*\*|__)[\s\S])+(?:\*\*|__)$/.test(body) ||
    ((pre.includes('**') || pre.includes('__')) && !mid && !post && (body.endsWith('**') || body.endsWith('__')));
  return { starred: m[1] === '*', underline: underlineLabel || underlineFull, underlineFull, boldLabel: boldLabel || boldFull, boldFull };
}

function inferCompactTfFromClues(clues) {
  if (!Array.isArray(clues) || clues.length !== 4) return null;
  const starredCount = clues.filter((c) => c?.starred === true).length;
  if (starredCount >= 1 && starredCount < 4) {
    return clues.map((c) => c?.starred === true);
  }
  for (const tier of ['underline']) {
    const flags = clues.map((c) => c?.[tier] === true);
    const hits = flags.filter(Boolean).length;
    if (hits >= 1 && hits < 4) return flags;
  }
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

function extractStemQuestionNumber(stemLines) {
  const first = String(stemLines?.[0] || '').trim();
  const m =
    first.match(/^(?:\*\*|__|#{1,4}\s*)?(?:\[)?(?:câu|bài|question)\s*(\d+)/i) ||
    first.match(/^(?:\*\*|__)?(\d{1,3})\s*[.)]\s+\S/);
  return m ? Number(m[1]) : null;
}

function recordCompactAnswerKey(entry, byPart, globalMap) {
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

function parseAnswerKeyEntry(rawAns, qtype, optCount) {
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
  const accepted = normalizeShortAnswerValue(cleanHtmlToMarkdown(s, { inline: true }))
    .split('|')
    .map((x) => x.trim())
    .filter((x) => x && !isPlaceholderAnswer(x));
  return accepted.length ? { accepted } : null;
}

/**
 * Tái dựng danh sách câu hỏi từ các mảnh kết quả mode='scan' (hỗ trợ cả định dạng siêu gọn compact_questions lẫn object cũ)
 * và mảng dòng gốc từng mảnh (nguyên chữ gốc 100%, không mất ký tự dù AI nhận bản đồ skeleton rút gọn).
 */
export function applyScanMarkersToQuiz(
  chunkEntries,
  { externalAnswerKey = null, externalExplainKey = null, hasExplicitKeyHeading = false } = {}
) {
  let title = '';
  const questions = [];
  const byPartAnswerKey = new Map([
    ['mcq', new Map()],
    ['tf', new Map()],
    ['short', new Map()],
  ]);
  const globalAnswerKey = new Map();
  const warnings = [];
  const partCounters = { mcq: 0, tf: 0, short: 0 };

  for (const entry of chunkEntries || []) {
    const res = entry?.result;
    if (!res) continue;
    if (!title && res.title) title = String(res.title).trim();
    const allowAiAnswerKey = hasExplicitKeyHeading || hasExplicitAnswerKeyHeading(entry?.lines);
    if (allowAiAnswerKey) {
      for (const k of res.answer_key || []) {
        recordCompactAnswerKey(k, byPartAnswerKey, globalAnswerKey);
      }
    }
  }

  const hasPartKeys =
    byPartAnswerKey.get('mcq').size > 0 ||
    byPartAnswerKey.get('tf').size > 0 ||
    byPartAnswerKey.get('short').size > 0;

  const isGlobalCompatible = (qtype, val) => {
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
  };

  const lookupAnswerKey = (qtype, stemQNum, globalSeqNum) => {
    const localNum = stemQNum || partCounters[qtype] || globalSeqNum;
    if (byPartAnswerKey.get(qtype)?.has(localNum)) return byPartAnswerKey.get(qtype).get(localNum);
    if (externalAnswerKey?.lookup) {
      const fromExt = externalAnswerKey.lookup(qtype, localNum);
      if (fromExt) return fromExt;
    }
    if (hasPartKeys) return '';
    if (stemQNum && globalAnswerKey.has(stemQNum)) {
      const cand = globalAnswerKey.get(stemQNum);
      if (isGlobalCompatible(qtype, cand)) return cand;
    }
    const seqCand = globalAnswerKey.get(globalSeqNum) || '';
    return isGlobalCompatible(qtype, seqCand) ? seqCand : '';
  };

  const lookupExternalExplain = (qtype, stemQNum, globalSeqNum) => {
    if (!externalExplainKey?.lookup) return '';
    const localNum = stemQNum || partCounters[qtype] || globalSeqNum;
    return externalExplainKey.lookup(qtype, localNum) || '';
  };

  for (const entry of chunkEntries || []) {
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    const res = entry?.result;
    if (!res) continue;

    // 1) Định dạng siêu gọn mới: compact_questions = ["qtype|stemStart-stemEnd|optSpec|answer|expStart-expEnd"]
    if (Array.isArray(res.compact_questions) && res.compact_questions.length > 0) {
      const compactStarts = res.compact_questions.map((r) => {
        const sr = typeof r === 'string' ? parseLineRange(r.split('|')[1]) : null;
        return sr ? sr[0] : null;
      });
      for (let rowIdx = 0; rowIdx < res.compact_questions.length; rowIdx += 1) {
        const rawRow = res.compact_questions[rowIdx];
        if (questions.length >= 200 || typeof rawRow !== 'string') continue;
        const parts = rawRow.split('|');
        const qtype = String(parts[0] || '').trim().toLowerCase();
        if (!['mcq', 'tf', 'short'].includes(qtype)) continue;
        const stemRange = parseLineRange(parts[1]);
        if (!stemRange) continue;

        const stemLines = sliceLines(lines, stemRange[0], stemRange[1])
          .map((l) => l.trim())
          .filter(Boolean);
        const rawStemText = cleanHtmlToMarkdown(cleanStemPrefix(stemLines.join('\n')), { inline: false });
        if (!rawStemText) continue;

        partCounters[qtype] += 1;
        const stemQNum = extractStemQuestionNumber(stemLines);
        const globalSeqNum = questions.length + 1;
        const keyFallback = lookupAnswerKey(qtype, stemQNum, globalSeqNum);
        const rawAiAns = String(parts[3] || '').trim();

        const expRange = parseLineRange(parts[4]);
        let nextStart = lines.length + 1;
        for (let nj = rowIdx + 1; nj < compactStarts.length; nj += 1) {
          if (compactStarts[nj] && compactStarts[nj] > stemRange[0]) {
            nextStart = compactStarts[nj];
            break;
          }
        }
        const optEndLines = String(parts[2] || '')
          .split(',')
          .map((tok) => parseLineRange(tok)?.[1] || 0);
        const maxCovered = Math.max(stemRange[1], expRange ? expRange[1] : 0, ...optEndLines);
        let evidenceEnd = Math.min(lines.length, Math.max(maxCovered, nextStart - 1));
        for (let ln = stemRange[0] + 1; ln <= evidenceEnd; ln += 1) {
          const trimmedLn = String(lines[ln - 1] || '').trim();
          if (
            isAnswerKeyHeadingLine(trimmedLn) ||
            ANSWER_KEY_HEADING_RE.test(trimmedLn) ||
            /^(?:#{1,3}\s*)?(?:\*\*|__)?(?:hướng\s+dẫn\s+giải(?:\s+chi\s+tiết)?|lời\s+giải(?:\s+chi\s+tiết)?|giải\s+chi\s+tiết)(?:\*\*|__)?\s*[:\-]*$/i.test(
              trimmedLn
            )
          ) {
            evidenceEnd = Math.max(stemRange[1], ln - 1);
            break;
          }
        }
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
        const extExp = explainLines.length ? '' : lookupExternalExplain(qtype, stemQNum, globalSeqNum);
        const finalExplain = explainLines.length ? explainLines.join('\n') : extExp;
        const explainDoc = finalExplain ? markdownToDoc(cleanHtmlToMarkdown(finalExplain, { inline: false })) : null;
        const contentDoc = markdownToDoc(rawStemText);

        if (qtype === 'mcq' || qtype === 'tf') {
          const rawOptSegments = expandOptLineSpec(parts[2] || '', lines);
          const optionTexts = [];
          const optionClues = [];
          let markedCorrectIdx = null;
          const inlineTfVals = [];

          for (const seg of rawOptSegments) {
            const cleanTxt = cleanOptionPrefix(seg);
            if (!cleanTxt) continue;
            const clue = inspectCompactOptionClue(seg);
            if (clue.starred && markedCorrectIdx == null) markedCorrectIdx = optionTexts.length;
            if (qtype === 'tf') {
              if (/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\])$/i.test(seg)) inlineTfVals.push(true);
              else if (/(\[sai\]|\(sai\)|\(s\)|\[s\])$/i.test(seg)) inlineTfVals.push(false);
              else inlineTfVals.push(null);
            }
            optionTexts.push(cleanTxt);
            optionClues.push(clue);
          }

          if (qtype === 'tf' && optionTexts.length >= 2) {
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
              usedUnderlineClue && vals[idx] === true && optionClues[idx]?.underlineFull ? stripFullUnderlineBody(txt) : txt
            );
            questions.push(
              normalizeIncomingQuestion(
                { qtype: 'tf', content: contentDoc, options: cleanFourOpts, answer: { values: vals }, explain: explainDoc, sourceQNum: stemQNum, partHint: 'tf' },
                questions.length
              )
            );
            continue;
          }

          if (optionTexts.length >= 2) {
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
              for (const tier of ['underline']) {
                const hits = [];
                for (let k = 0; k < cleanOpts.length; k += 1) {
                  if (optionClues[k]?.[tier] === true) hits.push(k);
                }
                if (hits.length === 1) {
                  ansIdx = hits[0];
                  usedUnderlineClue = true;
                  break;
                }
              }
            }
            const finalOpts = cleanOpts.map((txt, idx) =>
              usedUnderlineClue && idx === ansIdx && optionClues[idx]?.underlineFull ? stripFullUnderlineBody(txt) : txt
            );
            questions.push(
              normalizeIncomingQuestion(
                { qtype: 'mcq', content: contentDoc, options: finalOpts, answer: { index: ansIdx }, explain: explainDoc, sourceQNum: stemQNum, partHint: 'mcq' },
                questions.length
              )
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
            { qtype: 'short', content: contentDoc, options: null, answer: { accepted }, explain: explainDoc, sourceQNum: stemQNum, partHint: 'short' },
            questions.length
          )
        );
      }
      continue;
    }

    // 2) Fallback định dạng object cũ (res.questions)
    if (!Array.isArray(res.questions)) continue;

    for (let qIdx = 0; qIdx < res.questions.length; qIdx += 1) {
      const qm = res.questions[qIdx];
      if (questions.length >= 200) break;
      const stemLines = sliceLines(lines, qm.stem_start, qm.stem_end)
        .map((l) => l.trim())
        .filter(Boolean);
      const rawStemText = cleanHtmlToMarkdown(cleanStemPrefix(stemLines.join('\n')), { inline: false });
      if (!rawStemText) continue;

      const nextQm = res.questions[qIdx + 1];
      const nextQmStart = nextQm?.stem_start && nextQm.stem_start > qm.stem_start ? nextQm.stem_start : lines.length + 1;
      const evEnd = Math.min(lines.length, Math.max(qm.stem_end || qm.stem_start, qm.explain_end || 0, nextQmStart - 1));
      const fallbackEvidence = extractQuestionAnswerEvidence(sliceLines(lines, qm.stem_start, evEnd).join('\n'), {
        partHint: qm.qtype,
      });
      const fallbackHasCue = Boolean(
        fallbackEvidence.hasExplicitAnswerLine ||
          fallbackEvidence.hasExplainAnswerMention ||
          fallbackEvidence.hasStarOrUnderline
      );

      partCounters[qm.qtype] = (partCounters[qm.qtype] || 0) + 1;
      const stemQNum = extractStemQuestionNumber(stemLines);
      const qNum = questions.length + 1;
      const keyFallback = lookupAnswerKey(qm.qtype, stemQNum, qNum);

      const contentDoc = markdownToDoc(rawStemText);
      const explainLines =
        qm.explain_start != null
          ? sliceLines(lines, qm.explain_start, qm.explain_end)
              .map((l) => l.trim().replace(/^(?:giải thích|lời giải|hướng dẫn)\s*[:\-]?\s*/i, ''))
              .filter(Boolean)
          : [];
      const extExp = explainLines.length ? '' : lookupExternalExplain(qm.qtype, stemQNum, qNum);
      const finalExp = explainLines.length ? explainLines.join('\n') : extExp;
      const explainDoc = finalExp ? markdownToDoc(cleanHtmlToMarkdown(finalExp, { inline: false })) : null;

      if (qm.qtype === 'mcq' || qm.qtype === 'tf') {
        const optionTexts = [];
        let markedCorrectIdx = null;
        const inlineTfVals = [];

        for (const opt of qm.options || []) {
          let txt = '';
          const srcLine = opt.line ? String(lines[opt.line - 1] || '').trim() : '';
          if (opt.text && opt.text.trim()) {
            txt = cleanOptionPrefix(opt.text);
          } else if (srcLine) {
            const expanded = expandInlineOptionLines(srcLine);
            if (expanded.length > 1 && opt.label) {
              const lbl = opt.label.replace(/[^A-Za-z]/g, '').toUpperCase();
              const matchedSeg = expanded.find((seg) =>
                new RegExp(`^\\*?\\s*(?:\\*\\*|__|\\+\\+)?${lbl}(?:\\*\\*|__|\\+\\+)?[.)]`, 'i').test(seg.trim())
              );
              txt = cleanOptionPrefix(matchedSeg || srcLine);
            } else {
              txt = cleanOptionPrefix(srcLine);
            }
          }
          if (!txt) continue;

          if ((opt.is_correct === true && (fallbackEvidence.hasMcq || fallbackHasCue)) || /^\*\s*[A-F][.)]/.test(srcLine)) {
            markedCorrectIdx = optionTexts.length;
          }
          if (qm.qtype === 'tf') {
            if (/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\])$/i.test(srcLine)) inlineTfVals.push(true);
            else if (/(\[sai\]|\(sai\)|\(s\)|\[s\])$/i.test(srcLine)) inlineTfVals.push(false);
            else inlineTfVals.push(null);
          }
          optionTexts.push(txt);
        }

        if (qm.qtype === 'tf' && optionTexts.length === 4) {
          const allowAiTf = fallbackEvidence.hasTf || fallbackHasCue;
          let vals = allowAiTf && Array.isArray(qm.tf_values) && qm.tf_values.length === 4 ? [...qm.tf_values] : inlineTfVals;
          if (vals.length !== 4) vals = [null, null, null, null];
          if (vals.every((v) => v === null) && keyFallback) {
            const parsedKey = parseAnswerKeyEntry(keyFallback, 'tf', 4);
            if (parsedKey?.values) vals = parsedKey.values;
          }
          questions.push(
            normalizeIncomingQuestion(
              { qtype: 'tf', content: contentDoc, options: optionTexts, answer: { values: vals }, explain: explainDoc },
              questions.length
            )
          );
          continue;
        }

        if (optionTexts.length >= 2) {
          const cleanOpts = optionTexts.slice(0, 6);
          const allowAiMcq = fallbackEvidence.hasMcq || fallbackHasCue;
          let ansIdx =
            fallbackEvidence.hasMcq && fallbackEvidence.mcqIndex < cleanOpts.length
              ? fallbackEvidence.mcqIndex
              : allowAiMcq && Number.isInteger(qm.correct_index) && qm.correct_index >= 0 && qm.correct_index < cleanOpts.length
                ? qm.correct_index
                : markedCorrectIdx;
          if (ansIdx == null && keyFallback) {
            const parsedKey = parseAnswerKeyEntry(keyFallback, 'mcq', cleanOpts.length);
            if (parsedKey && Number.isInteger(parsedKey.index)) ansIdx = parsedKey.index;
          }
          questions.push(
            normalizeIncomingQuestion(
              { qtype: 'mcq', content: contentDoc, options: cleanOpts, answer: { index: ansIdx }, explain: explainDoc },
              questions.length
            )
          );
          continue;
        }
      }

      const allowAiShort =
        fallbackEvidence.hasShort || fallbackEvidence.hasExplicitAnswerLine || fallbackEvidence.hasExplainAnswerMention;
      let accepted =
        allowAiShort && Array.isArray(qm.short_answers)
          ? qm.short_answers.map((x) => String(x || '').trim()).filter((x) => x && !isPlaceholderAnswer(x))
          : [];
      if (!accepted.length && keyFallback) {
        const parsedKey = parseAnswerKeyEntry(keyFallback, 'short', 0);
        if (parsedKey?.accepted?.length) accepted = parsedKey.accepted;
      }
      questions.push(
        normalizeIncomingQuestion(
          { qtype: 'short', content: contentDoc, options: null, answer: { accepted }, explain: explainDoc },
          questions.length
        )
      );
    }
  }

  const diagnostics = computeQuizDiagnostics(questions, {
    source: 'ai_scan',
    answerKeyAppliedCount: globalAnswerKey.size + byPartAnswerKey.get('mcq').size + byPartAnswerKey.get('tf').size + byPartAnswerKey.get('short').size,
  });

  return {
    title,
    questions,
    unknownAnswerCount: diagnostics.missingAnswerCount,
    diagnostics,
    warnings: [...warnings, ...diagnostics.warnings],
  };
}

function formatLinesAsGfmTable(rawLines) {
  if (!Array.isArray(rawLines) || !rawLines.length) return '';
  // Nếu đã là bảng GFM hợp lệ (có hàng phân cách | --- | ở dòng 2) -> giữ nguyên 100%
  if (
    rawLines.length >= 2 &&
    rawLines[0].includes('|') &&
    /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(rawLines[1].trim())
  ) {
    return rawLines.join('\n');
  }

  const parsedRows = [];
  for (const raw of rawLines) {
    const s = String(raw || '').trim();
    if (!s) continue;
    let cells = null;
    if (s.includes('|')) {
      cells = s.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
    } else if (s.includes('\t')) {
      cells = s.split('\t').map((c) => c.trim());
    } else if (/\s{2,}/.test(s)) {
      cells = s.split(/\s{2,}/).map((c) => c.trim());
    } else {
      cells = [s];
    }
    if (cells.length >= 2 && cells.every((c) => !c || /^:?-+:?$/.test(c))) continue;
    parsedRows.push(cells);
  }

  const maxCols = Math.min(20, parsedRows.reduce((mx, r) => Math.max(mx, r.length), 0));
  if (parsedRows.length < 2 || maxCols < 2) {
    return rawLines.join('\n');
  }
  const pad = (r) => {
    const out = r.slice(0, maxCols);
    while (out.length < maxCols) out.push('');
    return out;
  };
  const header = pad(parsedRows[0]);
  const outLines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`];
  for (let i = 1; i < parsedRows.length; i += 1) {
    outLines.push(`| ${pad(parsedRows[i]).join(' | ')} |`);
  }
  return outLines.join('\n');
}

/**
 * Tái dựng tài liệu Lý thuyết / Tóm tắt nguyên văn (không mất chữ) từ sections line-index của AI nhẹ.
 */
export function applyScanMarkersToDoc(chunkEntries) {
  let title = '';
  const mdBlocks = [];

  for (const entry of chunkEntries || []) {
    const lines = Array.isArray(entry?.lines) ? entry.lines : [];
    const res = entry?.result;
    if (!res || !Array.isArray(res.sections)) continue;
    if (!title && res.title) title = String(res.title).trim();

    const covered = new Set();
    const sortedSections = [...res.sections].sort((a, b) => a.start_line - b.start_line);

    for (const sec of sortedSections) {
      const rawSlice = sliceLines(lines, sec.start_line, sec.end_line);
      for (let ln = sec.start_line; ln <= sec.end_line; ln += 1) covered.add(ln);

      const nonEmpty = rawSlice.map((l) => l.trim()).filter(Boolean);
      if (!nonEmpty.length) continue;

      if (sec.role === 'h2') {
        const headingText = nonEmpty.join(' ').replace(/^#{1,4}\s+/, '').trim();
        mdBlocks.push(`## ${headingText}`);
      } else if (sec.role === 'h3') {
        const headingText = nonEmpty.join(' ').replace(/^#{1,4}\s+/, '').trim();
        mdBlocks.push(`### ${headingText}`);
      } else if (sec.role === 'bullet_list') {
        mdBlocks.push(
          nonEmpty
            .map((l) => `- ${l.replace(/^[-*•+–—]\s*/, '').trim()}`)
            .join('\n')
        );
      } else if (sec.role === 'numbered_list') {
        mdBlocks.push(
          nonEmpty
            .map((l, idx) => `${idx + 1}. ${l.replace(/^\d+[.)]\s*/, '').trim()}`)
            .join('\n')
        );
      } else if (sec.role === 'quote') {
        mdBlocks.push(nonEmpty.map((l) => `> ${l.replace(/^>\s*/, '')}`).join('\n'));
      } else if (sec.role === 'code') {
        const cleaned = nonEmpty.join('\n').replace(/^```[a-z]*\n?|\n?```$/g, '');
        mdBlocks.push(`\`\`\`\n${cleaned}\n\`\`\``);
      } else if (sec.role === 'formula_block') {
        const cleaned = nonEmpty.join('\n').replace(/^\$\$|\$\$$/g, '').trim();
        mdBlocks.push(`$$\n${cleaned}\n$$`);
      } else if (sec.role === 'table') {
        mdBlocks.push(formatLinesAsGfmTable(nonEmpty));
      } else {
        mdBlocks.push(nonEmpty.join('\n'));
      }
    }

    // Bảo toàn tuyệt đối mọi dòng có nội dung mà AI lỡ bỏ sót không đánh dấu
    const leftover = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (!covered.has(i + 1) && lines[i].trim()) {
        leftover.push(lines[i].trim());
      }
    }
    if (leftover.length) {
      mdBlocks.push(leftover.join('\n'));
    }
  }

  const markdown = mdBlocks.join('\n\n').trim();
  const doc = sanitizeDoc(markdownToDoc(markdown));
  return { title, markdown, doc, warnings: [] };
}
