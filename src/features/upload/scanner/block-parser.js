// src/features/upload/scanner/block-parser.js — Tách phương án nội tuyến, phân tích từng khối câu hỏi & trích bằng chứng đáp án.
import { markdownToDoc } from '../../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../../editor/quiz-builder.js';
import { cleanHtmlToMarkdown } from '../html-cleaner.js';
import { normalizeShortAnswerValue } from '../answer-key/key-set.js';
import {
  LETTERS,
  TF_LETTERS,
  ANSWER_PREFIX_RE,
  ANSWER_LINE_LOOSE_RE,
  isPlaceholderAnswer,
  parseTfAnswerString,
  cleanStemHeadingPrefix,
  stripFullBodyUnderline,
  stripMarkdownWrappers,
  isGfmTableLine,
  inspectOptionClue,
} from '../shared/quiz-tokens.js';
import { parseLetterToIndex } from './json-importer.js';

function sliceSequentialHits(trimmed, hits, alphabet, maxStartPos) {
  const seq = [];
  for (const hit of hits) {
    const pos = alphabet.indexOf(hit.label);
    if (seq.length === 0) {
      if (pos <= maxStartPos) seq.push(hit);
    } else {
      const prevPos = alphabet.indexOf(seq[seq.length - 1].label);
      if (pos === prevPos + 1) seq.push(hit);
    }
  }

  // Hỗ trợ dòng phương án bị tác giả gõ đảo thứ tự (vd "A. ... D. ... B. ... C. ...")
  let orderedHits = seq;
  let needsReorder = false;
  if (hits.length >= 2 && hits.length <= alphabet.length && seq.length < hits.length) {
    const uniq = new Set(hits.map((h) => h.label));
    if (uniq.size === hits.length) {
      const positions = hits.map((h) => alphabet.indexOf(h.label)).sort((a, b) => a - b);
      const contiguous =
        positions[0] <= maxStartPos && positions.every((p, idx) => idx === 0 || p === positions[idx - 1] + 1);
      if (contiguous) {
        orderedHits = hits;
        needsReorder = true;
      }
    }
  }

  if (orderedHits.length < 2) return null;

  const out = [];
  const prefix = trimmed.slice(0, orderedHits[0].idx).trim();
  if (prefix) out.push(prefix);
  const segItems = [];
  for (let i = 0; i < orderedHits.length; i += 1) {
    const start = orderedHits[i].idx;
    const end = i + 1 < orderedHits.length ? orderedHits[i + 1].idx : trimmed.length;
    const seg = trimmed.slice(start, end).trim();
    if (seg) segItems.push({ label: orderedHits[i].label, seg });
  }
  if (needsReorder) {
    segItems.sort((a, b) => alphabet.indexOf(a.label) - alphabet.indexOf(b.label));
  }
  for (const item of segItems) out.push(item.seg);
  return out;
}

/**
 * Tách các phương án nằm chung 1 dòng:
 * - "A. 10   B. 20   C. 30   D. 40" hoặc "A. màu vàng.  D. màu tím.  B. màu đen.  C. màu hồng."
 * - "a) Ý 1   b) Ý 2   c) Ý 3   d) Ý 4" hoặc "a. Ý 1   b. Ý 2   c. Ý 3   d. Ý 4"
 */
export function expandInlineOptionLines(rawLine) {
  const trimmed = String(rawLine || '').trim();
  if (!trimmed) return [];
  if (isGfmTableLine(trimmed)) return [trimmed];
  if (
    ANSWER_LINE_LOOSE_RE.test(trimmed) ||
    /^(?:giải thích|lời giải|hướng dẫn)\b/i.test(trimmed)
  ) {
    return [trimmed];
  }

  const mcqRegex =
    /(?:^|[\s\t])((?:\*|\*\*|__|\+\+){0,2}\s*[A-F](?:\*\*|__|\+\+)?[.)](?:\*\*|__|\+\+)?)(?:\s+|(?=!\[))/g;
  const mcqHits = [];
  let m;
  while ((m = mcqRegex.exec(trimmed)) !== null) {
    const fullStart = m.index + (m[0].startsWith(m[1]) ? 0 : m[0].indexOf(m[1]));
    mcqHits.push({ idx: fullStart, label: m[1].replace(/[^A-F]/g, '') });
  }
  if (mcqHits.length >= 2) {
    const sliced = sliceSequentialHits(trimmed, mcqHits, LETTERS, 2);
    if (sliced) return sliced;
  }

  const tfRegex = /(?:^|[\s\t])([a-d][.)])\s+/g;
  const tfHits = [];
  while ((m = tfRegex.exec(trimmed)) !== null) {
    const fullStart = m.index + (m[0].startsWith(m[1]) ? 0 : m[0].indexOf(m[1]));
    tfHits.push({ idx: fullStart, label: m[1][0] });
  }
  if (tfHits.length >= 2) {
    const sliced = sliceSequentialHits(trimmed, tfHits, TF_LETTERS, 1);
    if (sliced) return sliced;
  }

  return [trimmed];
}

function extractInlineTfMarker(rawText) {
  let optText = String(rawText || '').trim();
  let val = null;

  const leadTrue = /^(?:(?:\*\*|__|\*)\s*)?(?:(?:\[|\()?(?:đúng|đ|true)(?:\]|\))?)(?:\s*(?:\*\*|__|\*))?\s*[:\-–]?\s+/i;
  const leadFalse = /^(?:(?:\*\*|__|\*)\s*)?(?:(?:\[|\()?(?:sai|s|false)(?:\]|\))?)(?:\s*(?:\*\*|__|\*))?\s*[:\-–]?\s+/i;
  if (leadTrue.test(optText)) {
    val = true;
    optText = optText.replace(leadTrue, '').trim();
  } else if (leadFalse.test(optText)) {
    val = false;
    optText = optText.replace(leadFalse, '').trim();
  }

  const tailTrue =
    /(?:\s*(?:\*\*|__|\*)?\s*(?:\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[true\]|\(true\)|(?:->|=>|[-–—:])\s*(?:\*\*|__|\*)?\s*(?:đúng|đ|true))\s*(?:\*\*|__|\*)?)\s*\.?$/i;
  const tailFalse =
    /(?:\s*(?:\*\*|__|\*)?\s*(?:\[sai\]|\(sai\)|\(s\)|\[s\]|\[false\]|\(false\)|(?:->|=>|[-–—:])\s*(?:\*\*|__|\*)?\s*(?:sai|s|false))\s*(?:\*\*|__|\*)?)\s*\.?$/i;
  if (val === null && tailTrue.test(optText)) {
    val = true;
    optText = optText.replace(tailTrue, '').trim();
  } else if (val === null && tailFalse.test(optText)) {
    val = false;
    optText = optText.replace(tailFalse, '').trim();
  }

  return { optText, val };
}

function extractTfValuesFromExplain(explainLines) {
  if (!Array.isArray(explainLines) || !explainLines.length) return null;
  const joined = explainLines.join('\n');
  const direct = parseTfAnswerString(joined);
  if (direct && direct.filter((v) => typeof v === 'boolean').length >= 2) return direct;

  const vals = [null, null, null, null];
  let hits = 0;
  for (const rawLine of explainLines) {
    const ln = stripMarkdownWrappers(rawLine).replace(
      /\*\s*(\(?\[?(?:đúng|sai|đ|s|true|false)\]?\)?)\s*\*/gi,
      '$1'
    );
    const m = ln.match(/^(?:[-*+•]\s*)?(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([a-d])[.):])\s+(.+)$/i);
    if (!m) continue;
    const idx = TF_LETTERS.indexOf((m[1] || m[2] || '').toLowerCase());
    if (idx < 0) continue;
    const body = m[3].trim();
    const isTrue =
      /^(?:(?:\[|\()?(?:đúng|true)(?:\]|\))?|(?:\[|\()(?:đ)(?:\]|\)))(?:\s*[:.\-–,;]|$|\s+)/i.test(body) ||
      /(?:\s*(?:\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[true\]|\(true\)|(?:->|=>|[-–—:])\s*(?:đúng|đ|true)|\b(?:nên|suy\s+ra|vậy|là)\s+(?:mệnh\s+đề\s+|ý\s+[a-d]\s+)?đúng))\s*\.?$/i.test(body);
    const isFalse =
      /^(?:(?:\[|\()?(?:sai|false)(?:\]|\))?|(?:\[|\()(?:s)(?:\]|\)))(?:\s*[:.\-–,;]|$|\s+)/i.test(body) ||
      /(?:\s*(?:\[sai\]|\(sai\)|\(s\)|\[s\]|\[false\]|\(false\)|(?:->|=>|[-–—:])\s*(?:sai|s|false)|\b(?:nên|suy\s+ra|vậy|là)\s+(?:mệnh\s+đề\s+|ý\s+[a-d]\s+)?sai))\s*\.?$/i.test(body);
    if (isTrue && !isFalse) {
      vals[idx] = true;
      hits += 1;
    } else if (isFalse && !isTrue) {
      vals[idx] = false;
      hits += 1;
    }
  }
  return hits >= 2 ? vals : null;
}

function extractMcqIndexFromExplain(explainLines, optLen) {
  if (!Array.isArray(explainLines) || !explainLines.length) return null;
  for (let i = explainLines.length - 1; i >= 0; i -= 1) {
    const ln = stripMarkdownWrappers(explainLines[i]);
    if (!ln || /\bkhông\s+(?:có\s+)?đáp\s*(?:án|số)\b/i.test(ln)) continue;
    if (/[Cc][Hh][Ọọ][Nn]\s+[A-F]\s+(?:hay|hoặc|và)\b/iu.test(ln)) continue;
    const m = ln.match(/(?:[Cc][Hh][Ọọ][Nn]|[Đđ][Áá][Pp]\s+[Áá][Nn])\s*(?:[:\-]\s*|\s+)\*?\s*([A-F])(?![\p{L}\p{N}])/u);
    if (m) {
      const idx = parseLetterToIndex(m[1], optLen);
      if (idx != null) return idx;
    }
  }
  return null;
}

function extractShortAnswerFromExplain(explainLines) {
  if (!Array.isArray(explainLines) || !explainLines.length) return '';
  for (let i = explainLines.length - 1; i >= 0; i -= 1) {
    const ln = stripMarkdownWrappers(explainLines[i]);
    if (!ln) continue;
    const m = ln.match(/(?:[Đđ][Áá][Pp]\s+[Ss][Ốố]|[Đđ][Ss]|[Đđ][Áá][Pp]\s+[Áá][Nn]|[Kk][Ếế][Tt]\s+[Qq][Uu][Ảả])\s*[:\-=]\s*(.+)$/u);
    if (m) {
      const val = normalizeShortAnswerValue(m[1].replace(/\.$/, '').trim());
      if (val && val.length <= 60 && !isPlaceholderAnswer(val)) return val;
    }
  }
  return '';
}

function matchTfStatementLine(line) {
  const s = String(line || '').trim();
  const m = s.match(
    /^(?:[-+•]\s*)?(\*?)\s*((?:\*\*|__|\+\+){0,2})(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([a-d])((?:\*\*|__|\+\+){0,2})([.):]))((?:\*\*|__|\+\+){0,2})\s+(.+)$/
  );
  if (!m) return null;

  const starred = m[1] === '*';
  const preMark = m[2] || '';
  const letter = m[3] || m[4];
  const midMark = m[5] || '';
  const postMark = m[7] || '';
  let body = m[8].trim();

  const hasUnderlineLabel = preMark.includes('++') || midMark.includes('++') || postMark.includes('++');
  const hasBoldLabel =
    preMark.includes('**') ||
    preMark.includes('__') ||
    midMark.includes('**') ||
    midMark.includes('__') ||
    postMark.includes('**') ||
    postMark.includes('__');

  let boldFull = false;
  let underlineFull = false;

  if (preMark.includes('++') && !midMark.includes('++') && !postMark.includes('++') && body.endsWith('++')) {
    underlineFull = true;
    body = `++${body.slice(0, -2).trim()}++`;
  }
  if ((preMark.includes('**') || preMark.includes('__')) && !midMark && !postMark) {
    if (body.endsWith('**') || body.endsWith('__')) {
      boldFull = true;
      const mark = body.endsWith('__') ? '__' : '**';
      body = `${mark}${body.slice(0, -2).trim()}${mark}`;
    }
  }
  if (/^(?:\*\*|__)(?:(?!\*\*|__)[\s\S])+(?:\*\*|__)$/.test(body)) boldFull = true;
  if (/^\+\+(?:(?!\+\+)[\s\S])+\+\+$/.test(body)) underlineFull = true;

  return {
    letter,
    body,
    starred,
    clue: {
      underline: hasUnderlineLabel || underlineFull,
      underlineFull,
      boldLabel: hasBoldLabel || boldFull,
      boldFull,
    },
  };
}

function inferTfValuesFromClues(clues, starredFlags) {
  if (!Array.isArray(clues) || clues.length !== 4) return null;
  if (Array.isArray(starredFlags) && starredFlags.length === 4) {
    const starCount = starredFlags.filter(Boolean).length;
    if (starCount >= 1 && starCount < 4) {
      return { values: starredFlags.map((flag) => Boolean(flag)), tier: 'star' };
    }
  }
  const flags = clues.map((c) => c?.underline === true);
  const hits = flags.filter(Boolean).length;
  if (hits >= 1 && hits < 4) {
    return { values: flags, tier: 'underline' };
  }
  return null;
}

function parseMcqOptionLine(rawLine) {
  const trimmed = String(rawLine || '').trim();
  const bareLabel = trimmed.match(/^(\*?)\s*((?:\*\*|__|\+\+){0,2})([A-F])((?:\*\*|__|\+\+){0,2})([.)])((?:\*\*|__|\+\+){0,2})\s*$/);
  if (bareLabel) {
    const marks = `${bareLabel[2] || ''}${bareLabel[4] || ''}${bareLabel[6] || ''}`;
    return {
      starred: bareLabel[1] === '*',
      label: bareLabel[3],
      text: '',
      clue: {
        underline: marks.includes('++'),
        underlineFull: false,
        boldLabel: marks.includes('**') || marks.includes('__'),
        boldFull: false,
      },
    };
  }
  const info = inspectOptionClue(rawLine, { normalizeBodyMarks: true });
  if (!info.matched || info.kind !== 'mcq') return null;
  return {
    starred: info.starred,
    label: info.label,
    text: cleanHtmlToMarkdown(info.body, { inline: true }),
    clue: {
      underline: info.underline,
      underlineFull: info.underlineFull,
      boldLabel: info.boldLabel,
      boldFull: info.boldFull,
    },
  };
}

function appendOptionContinuation(prevText, nextLine) {
  const prev = String(prevText || '');
  const next = String(nextLine || '').trim();
  if (!next) return prev;
  if (isGfmTableLine(next) || isGfmTableLine(prev.split('\n').pop() || '')) {
    return `${prev}\n${next}`.trim();
  }
  return `${prev} ${cleanHtmlToMarkdown(next, { inline: true })}`.trim();
}

export function parseQuizBlockLines(blockLines, outIndex, externalAnswer = '', partHint = null, externalExplain = '', sourceQNum = null) {
  const expanded = [];
  for (const raw of blockLines) {
    for (const p of expandInlineOptionLines(raw)) expanded.push(p);
  }

  const stemLines = [];
  const mcqOpts = [];
  const mcqClues = [];
  const mcqStarredFlags = [];
  const tfOpts = [];
  const tfVals = [];
  const tfClues = [];
  const tfStarredFlags = [];
  const ansLines = [];
  const explainLines = [];
  let inExplain = false;
  let inAnswer = false;
  let starredIdx = null;

  for (const t of expanded) {
    if (!t) continue;

    if (/^(?:\*\*|__)?(?:giải thích|lời giải|hướng dẫn(?:\s+giải)?)(?:\*\*|__)?\s*[:\-]?\s*/i.test(t)) {
      inExplain = true;
      inAnswer = false;
      const rest = t.replace(/^(?:\*\*|__)?(?:giải thích|lời giải|hướng dẫn(?:\s+giải)?)(?:\*\*|__)?\s*[:\-]?\s*/i, '').trim();
      if (rest) explainLines.push(rest);
      continue;
    }
    if (inExplain) {
      explainLines.push(t);
      continue;
    }

    if (ANSWER_LINE_LOOSE_RE.test(t)) {
      const m = t.match(ANSWER_LINE_LOOSE_RE);
      const rest = (m?.[1] || '').trim();
      if (/[:\-]/.test(t) || /^(?:\*\*|__)?(?:đáp\s*án|đáp\s*số|đs|đa|key|chọn\s*đáp\s*án)\b/i.test(t)) {
        inAnswer = true;
        if (rest && !isPlaceholderAnswer(rest)) ansLines.push(rest);
        continue;
      }
    }
    if (inAnswer) {
      ansLines.push(t);
      continue;
    }

    if (/^(?:=>|->|[Cc][Hh][Ọọ][Nn])\s*\*?\s*([A-F])(?![\p{L}\p{N}])/u.test(t)) {
      const m = t.match(/^(?:=>|->|[Cc][Hh][Ọọ][Nn])\s*\*?\s*([A-F])(?![\p{L}\p{N}])/u);
      if (m) ansLines.push(m[1].toUpperCase());
      continue;
    }

    if (!isGfmTableLine(t)) {
      const tfMatch = matchTfStatementLine(t);
      if (tfMatch && mcqOpts.length === 0 && tfOpts.length < 4) {
        const { optText, val } = extractInlineTfMarker(tfMatch.body);
        tfOpts.push(cleanHtmlToMarkdown(optText, { inline: true }));
        tfVals.push(val);
        tfClues.push(tfMatch.clue);
        tfStarredFlags.push(Boolean(tfMatch.starred));
        continue;
      }

      const parsedMcq = parseMcqOptionLine(t);
      if (parsedMcq) {
        if (parsedMcq.starred) starredIdx = mcqOpts.length;
        mcqOpts.push(parsedMcq.text);
        mcqClues.push(parsedMcq.clue);
        mcqStarredFlags.push(Boolean(parsedMcq.starred));
        continue;
      }
    }

    if (mcqOpts.length > 0 && !/^(?:\[)?(?:câu|bài)\s*\d+/i.test(t)) {
      mcqOpts[mcqOpts.length - 1] = appendOptionContinuation(mcqOpts[mcqOpts.length - 1], t);
      continue;
    }
    if (tfOpts.length > 0 && !/^(?:\[)?(?:câu|bài)\s*\d+/i.test(t)) {
      tfOpts[tfOpts.length - 1] = appendOptionContinuation(tfOpts[tfOpts.length - 1], t);
      continue;
    }

    stemLines.push(t);
  }

  const effectiveAns = ansLines.join('\n').trim() || externalAnswer || '';
  const rawStem = cleanHtmlToMarkdown(cleanStemHeadingPrefix(stemLines.join('\n')), { inline: false });
  const contentDoc = markdownToDoc(rawStem || cleanHtmlToMarkdown(expanded.join('\n')));
  const finalExplainText = explainLines.length ? explainLines.join('\n') : String(externalExplain || '').trim();
  const explainDoc = finalExplainText ? markdownToDoc(cleanHtmlToMarkdown(finalExplainText)) : null;

  const promotedTfOpts =
    tfOpts.length >= 2 ? tfOpts : partHint === 'tf' && mcqOpts.length === 4 ? mcqOpts.map((o) => extractInlineTfMarker(o).optText) : [];
  const promotedTfVals =
    tfOpts.length >= 2 ? tfVals : partHint === 'tf' && mcqOpts.length === 4 ? mcqOpts.map((o) => extractInlineTfMarker(o).val) : [];
  const promotedTfClues = tfOpts.length >= 2 ? tfClues : partHint === 'tf' && mcqOpts.length === 4 ? mcqClues : [];
  const promotedTfStarred = tfOpts.length >= 2 ? tfStarredFlags : partHint === 'tf' && mcqOpts.length === 4 ? mcqStarredFlags : [];

  if (promotedTfOpts.length >= 2) {
    let vals = [0, 1, 2, 3].map((i) => (typeof promotedTfVals[i] === 'boolean' ? promotedTfVals[i] : null));
    let usedUnderlineClue = false;
    if (effectiveAns && vals.some((v) => v === null)) {
      const parsed = parseTfAnswerString(effectiveAns);
      if (parsed) vals = [0, 1, 2, 3].map((i) => (vals[i] !== null ? vals[i] : parsed[i]));
    }
    if (vals.some((v) => v === null) && explainLines.length > 0) {
      const fromExp = extractTfValuesFromExplain(explainLines);
      if (fromExp) vals = [0, 1, 2, 3].map((i) => (vals[i] !== null ? vals[i] : fromExp[i]));
    }
    if (vals.every((v) => v === null) && promotedTfClues.length === 4) {
      const inferred = inferTfValuesFromClues(promotedTfClues, promotedTfStarred);
      if (inferred) {
        vals = inferred.values;
        usedUnderlineClue = inferred.tier === 'underline';
      }
    }
    const fourOpts = [0, 1, 2, 3].map((i) => {
      const txt = promotedTfOpts[i] || '';
      return usedUnderlineClue && vals[i] === true && promotedTfClues[i]?.underlineFull ? stripFullBodyUnderline(txt) : txt;
    });
    return normalizeIncomingQuestion(
      { qtype: 'tf', content: contentDoc, options: fourOpts, answer: { values: vals }, explain: explainDoc, sourceQNum, partHint: 'tf' },
      outIndex
    );
  }

  if (mcqOpts.length >= 2) {
    let ansIdx = effectiveAns ? parseLetterToIndex(effectiveAns, mcqOpts.length) : null;
    if (ansIdx == null) ansIdx = starredIdx;
    if (ansIdx == null && explainLines.length > 0) {
      ansIdx = extractMcqIndexFromExplain(explainLines, mcqOpts.length);
    }
    let usedUnderlineClue = false;
    if (ansIdx == null) {
      const hits = [];
      for (let k = 0; k < mcqClues.length; k += 1) {
        if (mcqClues[k]?.underline === true) hits.push(k);
      }
      if (hits.length === 1) {
        ansIdx = hits[0];
        usedUnderlineClue = true;
      }
    }
    const finalOpts = mcqOpts.slice(0, 6).map((txt, idx) =>
      usedUnderlineClue && idx === ansIdx && mcqClues[idx]?.underlineFull ? stripFullBodyUnderline(txt) : txt
    );
    return normalizeIncomingQuestion(
      { qtype: 'mcq', content: contentDoc, options: finalOpts, answer: { index: ansIdx }, explain: explainDoc, sourceQNum, partHint: 'mcq' },
      outIndex
    );
  }

  const shortAnsSource =
    ansLines.join('\n').trim() ||
    (externalAnswer && !/^[A-F]$/i.test(externalAnswer.trim()) && !parseTfAnswerString(externalAnswer)
      ? externalAnswer
      : partHint === 'short'
        ? externalAnswer
        : '') ||
    extractShortAnswerFromExplain(explainLines);
  const accepted = shortAnsSource
    ? normalizeShortAnswerValue(cleanHtmlToMarkdown(shortAnsSource, { inline: true }))
        .split('|')
        .map((s) => s.trim())
        .filter((s) => s && !isPlaceholderAnswer(s))
    : [];
  return normalizeIncomingQuestion(
    { qtype: 'short', content: contentDoc, options: null, answer: { accepted }, explain: explainDoc, sourceQNum, partHint: 'short' },
    outIndex
  );
}

export function extractQuestionAnswerEvidence(rawBlockText, { partHint = null, externalAnswer = '' } = {}) {
  const clean = cleanHtmlToMarkdown(String(rawBlockText || '').replace(/\r\n?/g, '\n'), { inline: false });
  const lines = clean
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const parsed = lines.length ? parseQuizBlockLines(lines, 0, externalAnswer, partHint, '') : null;

  const hasExplicitAnswerLine = lines.some((l) => {
    const m = ANSWER_PREFIX_RE.exec(l);
    if (m) return !isPlaceholderAnswer(m[1].trim());
    return /^(?:=>|->|[Cc][Hh][Ọọ][Nn])\s*\*?\s*[A-F](?![\p{L}\p{N}])/u.test(l);
  });

  const candidateMentionLines = lines.length > 1 ? lines.slice(1) : [];
  const hasExplainAnswerMention = candidateMentionLines.some((l) => {
    if (/\bkhông\s+(?:có\s+)?đáp\s*(?:án|số)\b/i.test(l)) return false;
    if (/[Cc][Hh][Ọọ][Nn]\s+[A-F]\s+(?:hay|hoặc|và)\b/iu.test(l)) return false;
    return (
      /(?:[Cc][Hh][Ọọ][Nn]|[Đđ][Áá][Pp]\s+[Áá][Nn])\s*(?:[:\-]\s*|\s+)\*?[A-F](?![\p{L}\p{N}])/u.test(l) ||
      /(?:[Đđ][Áá][Pp]\s+[Ss][Ốố]|[Đđ][Ss]|[Đđ][Áá][Pp]\s+[Áá][Nn]|[Kk][Ếế][Tt]\s+[Qq][Uu][Ảả])\s*[:\-=]\s*\*?[-+]?\d/u.test(l) ||
      /(?:ý\s*)?(?:đúng|sai)\s*[:\-]\s*[a-dA-D]|(?:^|[\s,;|(])(?:ý\s*)?[a-dA-D]\s*[.):\-=>]\s*(?:đúng|sai)(?![\p{L}\p{N}])/iu.test(l)
    );
  });

  const hasStarOrUnderline = lines.some((l) => {
    if (isGfmTableLine(l)) return false;
    if (/(?:^|[\s\t])\*\s*(?:[A-F][.)]|(?:\([a-d]\)|[a-d][.):]))/.test(l)) return true;
    for (const seg of expandInlineOptionLines(l)) {
      const mOpt = seg.match(
        /^(?:[-+•]\s*)?\*?\s*((?:\*\*|__|\+\+){0,2})(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([A-F]|[a-d])((?:\*\*|__|\+\+){0,2})([.):]))((?:\*\*|__|\+\+){0,2})\s+(.+)$/
      );
      if (!mOpt) continue;
      const pre = mOpt[1] || '';
      const mid = mOpt[4] || '';
      const post = mOpt[6] || '';
      const body = (mOpt[7] || '').trim();
      if (pre.includes('++') || mid.includes('++') || post.includes('++')) return true;
      if (/^\+\+(?:(?!\+\+)[\s\S])+\+\+$/.test(body)) return true;
      if (/(\[đúng\]|\(đúng\)|\(đ\)|\[đ\]|\[sai\]|\(sai\)|\(s\)|\[s\]|\[true\]|\(true\)|\[false\]|\(false\))/i.test(body)) {
        return true;
      }
    }
    return false;
  });

  const hasMcq = Boolean(parsed?.qtype === 'mcq' && Number.isInteger(parsed.answer?.index));
  const mcqIndex = hasMcq ? parsed.answer.index : null;
  const tfValues = parsed?.qtype === 'tf' && Array.isArray(parsed.answer?.values) ? parsed.answer.values : null;
  const hasTf = Boolean(tfValues && tfValues.some((v) => typeof v === 'boolean'));
  const shortAccepted =
    parsed?.qtype === 'short' && Array.isArray(parsed.answer?.accepted)
      ? parsed.answer.accepted.map((s) => String(s || '').trim()).filter((s) => s && !isPlaceholderAnswer(s))
      : [];
  const hasShort = shortAccepted.length > 0;

  return {
    hasMcq,
    mcqIndex,
    hasTf,
    tfValues,
    hasShort,
    shortAccepted,
    hasExplicitAnswerLine,
    hasExplainAnswerMention,
    hasStarOrUnderline,
  };
}
