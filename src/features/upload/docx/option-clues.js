// src/features/upload/docx/option-clues.js — Dò manh mối đáp án MCQ/TF từ XML style & lọc nhãn năng lực đầu câu.
import { isAnswerKeyHeadingLine } from '../answer-key/key-set.js';
import { LETTERS } from '../shared/quiz-tokens.js';
import { sliceCharsToRuns, formatRunsToMarkdown } from './runs-and-markdown.js';

const COMPETENCY_PREFIX_RE =
  /^((?:\*\*|__)?(?:câu|bài|question)\s*\d+(?:\*\*|__)?)\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*([:.)\-]?)\s*/i;

const COMPETENCY_AFTER_PUNCT_RE =
  /^((?:\*\*|__)?(?:câu|bài|question)\s*\d+\s*[:.)\-](?:\*\*|__)?)\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*/i;

const COMPETENCY_OPTION_RE =
  /^(\*?\s*(?:[A-F][.)]|[a-d][.):]))\s*(?:(?:\(|\[)\s*(?:NT\d+|TH\d*|VD\d*|VDC|NB\d*|M\d+)\s*(?:\)|\]))+\s*/i;

export function stripCompetencyTagsFromLine(line) {
  let s = String(line || '');
  s = s.replace(COMPETENCY_PREFIX_RE, (_, qPrefix, punct) => `${qPrefix}${punct || '.'} `);
  s = s.replace(COMPETENCY_AFTER_PUNCT_RE, '$1 ');
  s = s.replace(COMPETENCY_OPTION_RE, '$1 ');
  return s.replace(/[ \t]{2,}/g, ' ').trim();
}

function measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, labelRegex) {
  let labelBold = false;
  let labelUnderline = false;
  let labelColor = false;
  let labelHighlight = false;

  for (let i = labelStart; i < labelEnd; i += 1) {
    const st = segStyles[i];
    if (!st) continue;
    const ch = segText[i];
    if (labelRegex.test(ch)) {
      if (st.bold) labelBold = true;
      if (st.underline) labelUnderline = true;
      if (st.color) labelColor = true;
      if (st.highlight) labelHighlight = true;
    }
  }

  let bodyNonSpace = 0;
  let bodyBold = 0;
  let bodyUnderline = 0;
  let bodyColor = 0;
  let bodyHighlight = 0;

  for (let i = bodyStart; i < bodyEnd; i += 1) {
    const ch = segText[i];
    if (!ch || /\s/.test(ch)) continue;
    bodyNonSpace += 1;
    const st = segStyles[i];
    if (!st) continue;
    if (st.bold) bodyBold += 1;
    if (st.underline) bodyUnderline += 1;
    if (st.color) bodyColor += 1;
    if (st.highlight) bodyHighlight += 1;
  }

  const ratio = (n) => (bodyNonSpace > 0 ? n / bodyNonSpace : 0);
  const underlineBodyRatio = ratio(bodyUnderline);
  return {
    highlight: labelHighlight || ratio(bodyHighlight) >= 0.45,
    color: labelColor || ratio(bodyColor) >= 0.45,
    underline: labelUnderline || underlineBodyRatio >= 0.85,
    underlineOnLabel: labelUnderline,
    underlineBodyRatio,
    boldLabel: labelBold || ratio(bodyBold) >= 0.6,
    boldFull: bodyNonSpace > 0 && ratio(bodyBold) >= 0.75,
  };
}

function evaluateMcqSegmentClues(segText, segStyles) {
  const leadSpaces = segText.length - segText.trimStart().length;
  const trimmed = segText.trim();
  const labelMatch = trimmed.match(/^\*?\s*([A-F])([.)])(\s*)/);
  if (!labelMatch) return null;

  const labelStart = leadSpaces + (trimmed.startsWith('*') ? trimmed.indexOf(labelMatch[1]) : 0);
  const labelEnd = Math.min(segStyles.length, labelStart + 2);
  const bodyStart = Math.min(segStyles.length, labelStart + labelMatch[0].length);
  const bodyEnd = leadSpaces + trimmed.length;
  const flags = measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, /[A-F]/i);
  return { kind: 'mcq', label: labelMatch[1], labelLen: labelMatch[0].length, text: trimmed, ...flags };
}

function evaluateTfSegmentClues(segText, segStyles) {
  const leadSpaces = segText.length - segText.trimStart().length;
  const trimmed = segText.trim();
  const m = trimmed.match(/^(?:[-*+•]\s*)?(?:(?:ý|mệnh\s+đề)\s+)?(?:\(([a-d])\)|([a-d])([.):]))(\s*)/);
  if (!m) return null;
  const letter = m[1] || m[2];
  const letterIdx = trimmed.indexOf(letter);
  const labelStart = leadSpaces + Math.max(0, letterIdx);
  const labelEnd = Math.min(segStyles.length, labelStart + 2);
  const bodyStart = Math.min(segStyles.length, leadSpaces + m[0].length);
  const bodyEnd = leadSpaces + trimmed.length;
  const flags = measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, /[a-d]/);
  return { kind: 'tf', label: letter, labelLen: m[0].length, text: trimmed, ...flags };
}

function splitSequentialMcqHits(fullText, charStyles, hits) {
  const seq = [];
  for (const hit of hits) {
    const pos = LETTERS.indexOf(hit.label);
    if (seq.length === 0) {
      if (pos <= 2) seq.push(hit);
    } else if (pos === LETTERS.indexOf(seq[seq.length - 1].label) + 1) {
      seq.push(hit);
    }
  }
  if (seq.length < 2) return null;

  const out = [];
  const prefix = fullText.slice(0, seq[0].idx).trim();
  if (prefix) {
    out.push({ text: prefix, runs: sliceCharsToRuns(fullText, charStyles, 0, seq[0].idx), clue: null });
  }
  for (let i = 0; i < seq.length; i += 1) {
    const start = seq[i].idx;
    const end = i + 1 < seq.length ? seq[i + 1].idx : fullText.length;
    const sliceTxt = fullText.slice(start, end);
    const sliceStyles = charStyles.slice(start, end);
    const segTrim = sliceTxt.trim();
    if (segTrim) {
      out.push({
        text: segTrim,
        runs: sliceCharsToRuns(fullText, charStyles, start, end),
        clue: evaluateMcqSegmentClues(sliceTxt, sliceStyles),
      });
    }
  }
  return out;
}

export function splitInlineSegmentsWithStyles(fullText, charStyles) {
  const trimmed = fullText.trim();
  if (!trimmed) return [];
  const allRuns = sliceCharsToRuns(fullText, charStyles, 0, fullText.length);

  if (/^(?:đáp án|đa|key|chọn đáp án|kết quả|giải thích|lời giải|hướng dẫn)\b/i.test(trimmed)) {
    return [{ text: trimmed, runs: allRuns, clue: null }];
  }

  // Kiểm tra dòng phương án Trắc nghiệm (A..F)
  const mcqRegex = /(?:^|[\s\t])(\*?\s*[A-F][.)])\s+/g;
  const hits = [];
  let m;
  while ((m = mcqRegex.exec(fullText)) !== null) {
    const fullStart = m.index + (m[0].startsWith(m[1]) ? 0 : m[0].indexOf(m[1]));
    const labelChar = m[1].replace(/[^A-F]/g, '');
    hits.push({ idx: fullStart, label: labelChar });
  }

  if (hits.length === 1 && hits[0].idx <= fullText.length - fullText.trimStart().length + 2) {
    return [{ text: trimmed, runs: allRuns, clue: evaluateMcqSegmentClues(fullText, charStyles) }];
  }

  if (hits.length >= 2) {
    const split = splitSequentialMcqHits(fullText, charStyles, hits);
    if (split) return split;
  }

  // Kiểm tra dòng ý Đúng/Sai (a..d)
  const tfClue = evaluateTfSegmentClues(fullText, charStyles);
  if (tfClue) return [{ text: trimmed, runs: allRuns, clue: tfClue }];

  return [{ text: trimmed, runs: allRuns, clue: null }];
}

function isQuestionBoundaryText(text) {
  const t = String(text || '').trim();
  return (
    /^(?:câu|bài|question)\s*\d+\s*(?:\([^)]*\))?\s*[:.)\-]?/i.test(t) ||
    /^\[?(?:câu|bài)\s*\d+\]?/i.test(t) ||
    /^(?:phần|part)\s+[IVX0-9]+\b/i.test(t) ||
    isAnswerKeyHeadingLine(t)
  );
}

function serializeOptionEntry(entry, { stripUnderlineMode = 'none' } = {}) {
  if (entry.preformatted) return entry.text;
  const formatted = entry.runs
    ? formatRunsToMarkdown(entry.runs, {
        stripLeadingPrefixMarks: true,
        stripUnderlineMode,
        labelPrefixEnd: entry.clue?.labelLen || 0,
      })
    : entry.text;
  return stripCompetencyTagsFromLine(formatted || entry.text);
}

function flushMcqOptionGroup(group, resultLines) {
  if (!group.length) return;
  let matchedTier = null;
  if (group.length >= 2) {
    const hasStarAlready = group.some((o) => /^\*\s*[A-F][.)]/.test(o.text));
    if (!hasStarAlready) {
      const tiers = ['highlight', 'color', 'underline'];
      for (const tier of tiers) {
        const hits = group.filter((o) => o.clue?.[tier] === true);
        if (hits.length === 1) {
          hits[0].marked = true;
          matchedTier = tier;
          break;
        }
      }
    }
  }
  for (const o of group) {
    const stripUnderlineMode =
      o.marked && matchedTier === 'underline'
        ? o.clue?.underlineBodyRatio >= 0.85
          ? 'all'
          : 'label'
        : 'none';
    const rendered = serializeOptionEntry(o, { stripUnderlineMode });
    resultLines.push(o.marked && !rendered.startsWith('*') ? `*${rendered}` : rendered);
  }
}

function flushTfOptionGroup(group, resultLines) {
  if (!group.length) return;
  const hasExplicit = group.some((o) => /(\[đúng\]|\(đúng\)|\[sai\]|\(sai\)|\(đ\)|\(s\))/i.test(o.text));
  let matchedTier = null;

  if (!hasExplicit && group.length === 4) {
    const tiers = ['highlight', 'color', 'underline'];
    for (const tier of tiers) {
      const hits = group.filter((o) => o.clue?.[tier] === true);
      if (hits.length >= 1 && hits.length <= 3) {
        matchedTier = tier;
        break;
      }
    }
  }

  for (const o of group) {
    const isHit = Boolean(matchedTier && o.clue?.[matchedTier] === true);
    const stripUnderlineMode =
      isHit && matchedTier === 'underline'
        ? o.clue?.underlineBodyRatio >= 0.85
          ? 'all'
          : 'label'
        : 'none';
    const rendered = serializeOptionEntry(o, { stripUnderlineMode });
    if (matchedTier) {
      const tag = isHit ? ' [Đúng]' : ' [Sai]';
      resultLines.push(`${rendered}${tag}`);
    } else {
      resultLines.push(rendered);
    }
  }
}

function flushOptionGroup(optionGroup, groupKind, resultLines) {
  if (!optionGroup.length) return;
  if (groupKind === 'tf') flushTfOptionGroup(optionGroup, resultLines);
  else flushMcqOptionGroup(optionGroup, resultLines);
}

function pushNonOptionEntry(entry, resultLines) {
  if (entry.preformatted) {
    if (entry.text) resultLines.push(entry.text);
    return;
  }
  if (entry.runs) {
    const rendered = stripCompetencyTagsFromLine(
      formatRunsToMarkdown(entry.runs, { stripLeadingPrefixMarks: true, stripUnderlineMode: 'none' })
    );
    if (rendered) resultLines.push(rendered);
    return;
  }
  if (entry.text) {
    resultLines.push(stripCompetencyTagsFromLine(entry.text));
  }
}

export function resolveQuestionOptionClues(lineEntries) {
  const resultLines = [];
  let optionGroup = [];
  let groupKind = null;

  for (const entry of lineEntries) {
    if (entry.clue && !isQuestionBoundaryText(entry.text)) {
      const nextKind = entry.clue.kind;
      if (groupKind && groupKind !== nextKind) {
        flushOptionGroup(optionGroup, groupKind, resultLines);
        optionGroup = [];
        groupKind = null;
      }
      if (nextKind === 'mcq' && entry.clue.label === 'A' && optionGroup.length >= 2) {
        flushOptionGroup(optionGroup, groupKind, resultLines);
        optionGroup = [];
        groupKind = null;
      }
      if (nextKind === 'tf' && entry.clue.label === 'a' && optionGroup.length >= 2) {
        flushOptionGroup(optionGroup, groupKind, resultLines);
        optionGroup = [];
        groupKind = null;
      }
      groupKind = nextKind;
      optionGroup.push({ ...entry, marked: false });
    } else {
      flushOptionGroup(optionGroup, groupKind, resultLines);
      optionGroup = [];
      groupKind = null;
      pushNonOptionEntry(entry, resultLines);
    }
  }
  flushOptionGroup(optionGroup, groupKind, resultLines);
  return resultLines;
}
