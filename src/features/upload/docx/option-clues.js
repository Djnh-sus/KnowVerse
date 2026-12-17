// src/features/upload/docx/option-clues.js — Dò manh mối đáp án MCQ/TF từ XML style & lọc nhãn năng lực đầu câu.
import { isAnswerKeyHeadingLine } from '../answer-key/key-set.js';
import {
  LETTERS,
  ANSWER_LINE_LOOSE_RE,
  isStandalonePageNumberLine,
  isSectionDividerHeadingLine,
} from '../shared/quiz-tokens.js';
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

function isReddishColorHex(hexRaw) {
  const hex = String(hexRaw || '').trim().replace(/^#/, '').toUpperCase();
  if (!/^[0-9A-F]{6}$/.test(hex)) return false;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return r >= 140 && r - Math.max(g, b) >= 48;
}

function measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, labelRegex, underlineThreshold = 0.72) {
  let labelBold = false;
  let labelUnderline = false;
  let labelColor = false;
  let labelColorHex = '';
  let labelHighlight = false;

  for (let i = labelStart; i < labelEnd; i += 1) {
    const st = segStyles[i];
    if (!st) continue;
    const ch = segText[i];
    if (labelRegex.test(ch)) {
      if (st.bold) labelBold = true;
      if (st.underline) labelUnderline = true;
      if (st.color) labelColor = true;
      if (!labelColorHex && st.colorHex) labelColorHex = st.colorHex;
      if (st.highlight) labelHighlight = true;
    }
  }

  let bodyNonSpace = 0;
  let bodyBold = 0;
  let bodyUnderline = 0;
  let bodyColor = 0;
  let bodyHighlight = 0;
  const bodyColorCounts = new Map();

  for (let i = bodyStart; i < bodyEnd; i += 1) {
    const ch = segText[i];
    if (!ch || /\s/.test(ch)) continue;
    bodyNonSpace += 1;
    const st = segStyles[i];
    if (!st) continue;
    if (st.bold) bodyBold += 1;
    if (st.underline) bodyUnderline += 1;
    if (st.color) bodyColor += 1;
    if (st.colorHex) {
      bodyColorCounts.set(st.colorHex, (bodyColorCounts.get(st.colorHex) || 0) + 1);
    }
    if (st.highlight) bodyHighlight += 1;
  }

  let bodyDominantHex = '';
  let bestBodyCount = 0;
  for (const [hex, cnt] of bodyColorCounts.entries()) {
    if (cnt > bestBodyCount && bodyNonSpace > 0 && cnt / bodyNonSpace >= 0.45) {
      bestBodyCount = cnt;
      bodyDominantHex = hex;
    }
  }

  const ratio = (n) => (bodyNonSpace > 0 ? n / bodyNonSpace : 0);
  const underlineBodyRatio = ratio(bodyUnderline);
  const dominantColorHex = labelColorHex || bodyDominantHex || '';
  return {
    highlight: labelHighlight || ratio(bodyHighlight) >= 0.45,
    color: labelColor || ratio(bodyColor) >= 0.45,
    colorHex: dominantColorHex,
    redColor: isReddishColorHex(dominantColorHex),
    underline: labelUnderline || underlineBodyRatio >= underlineThreshold,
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
  const flags = measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, /[A-F]/i, 0.68);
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
  const flags = measureRangeEmphasis(segText, segStyles, labelStart, labelEnd, bodyStart, bodyEnd, /[a-d]/, 0.52);
  return { kind: 'tf', label: letter, labelLen: m[0].length, text: trimmed, ...flags };
}

function buildOrderedMcqHits(hits) {
  // Ưu tiên chuỗi tăng dần tuần tự (A->B->C->D hoặc A->B hoặc C->D)
  const seq = [];
  for (const hit of hits) {
    const pos = LETTERS.indexOf(hit.label);
    if (seq.length === 0) {
      if (pos <= 2) seq.push(hit);
    } else if (pos === LETTERS.indexOf(seq[seq.length - 1].label) + 1) {
      seq.push(hit);
    }
  }

  // Hỗ trợ trường hợp tác giả đảo thứ tự trên 1 dòng (vd: "A. ... D. ... B. ... C. ...")
  if (hits.length >= 2 && hits.length <= 6 && seq.length < hits.length) {
    const uniqLabels = new Set(hits.map((h) => h.label));
    if (uniqLabels.size === hits.length) {
      const positions = hits.map((h) => LETTERS.indexOf(h.label)).sort((a, b) => a - b);
      const isContiguous =
        positions[0] <= 2 && positions.every((p, idx) => idx === 0 || p === positions[idx - 1] + 1);
      if (isContiguous) {
        return { orderedHits: hits, needsReorder: true };
      }
    }
  }

  if (seq.length >= 2) return { orderedHits: seq, needsReorder: false };
  return null;
}

function splitSequentialMcqHits(fullText, charStyles, hits) {
  const picked = buildOrderedMcqHits(hits);
  if (!picked) return null;
  const { orderedHits, needsReorder } = picked;

  const out = [];
  const prefix = fullText.slice(0, orderedHits[0].idx).trim();
  if (prefix) {
    out.push({ text: prefix, runs: sliceCharsToRuns(fullText, charStyles, 0, orderedHits[0].idx), clue: null });
  }
  const optSegs = [];
  for (let i = 0; i < orderedHits.length; i += 1) {
    const start = orderedHits[i].idx;
    const end = i + 1 < orderedHits.length ? orderedHits[i + 1].idx : fullText.length;
    const sliceTxt = fullText.slice(start, end);
    const sliceStyles = charStyles.slice(start, end);
    const segTrim = sliceTxt.trim();
    if (segTrim) {
      optSegs.push({
        text: segTrim,
        runs: sliceCharsToRuns(fullText, charStyles, start, end),
        clue: evaluateMcqSegmentClues(sliceTxt, sliceStyles),
      });
    }
  }
  if (needsReorder) {
    optSegs.sort((a, b) => LETTERS.indexOf(a.clue?.label || '') - LETTERS.indexOf(b.clue?.label || ''));
  }
  out.push(...optSegs);
  return out;
}

export function splitInlineSegmentsWithStyles(fullText, charStyles) {
  const trimmed = fullText.trim();
  if (!trimmed) return [];
  const allRuns = sliceCharsToRuns(fullText, charStyles, 0, fullText.length);

  if (
    ANSWER_LINE_LOOSE_RE.test(trimmed) ||
    /^(?:giải thích|lời giải|hướng dẫn)\b/i.test(trimmed)
  ) {
    return [{ text: trimmed, runs: allRuns, clue: null }];
  }

  // Kiểm tra dòng phương án Trắc nghiệm (A..F), kể cả phương án chỉ có hình ảnh ngay sau nhãn "A."
  const mcqRegex = /(?:^|[\s\t])(\*?\s*[A-F][.)])(?:\s+|(?=\[\[KV_PENDING_IMG_))/g;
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

  // Kiểm tra trường hợp một ô chỉ chứa đúng nhãn "A." (hình ảnh ở dòng/ô liền kề)
  if (/^\*?\s*[A-F][.)]\s*$/.test(trimmed)) {
    return [{ text: trimmed, runs: allRuns, clue: evaluateMcqSegmentClues(fullText, charStyles) }];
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
    isSectionDividerHeadingLine(t, { usesExplicitCau: false }) ||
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

function findUniqueOutlierColorEntry(group) {
  if (!Array.isArray(group) || group.length < 2) return null;
  const buckets = new Map();
  for (const item of group) {
    const key = item.clue?.colorHex || 'DEFAULT';
    const arr = buckets.get(key) || [];
    arr.push(item);
    buckets.set(key, arr);
  }
  if (buckets.size !== 2) return null;
  let uniqueColored = null;
  let majorityCount = 0;
  for (const [key, arr] of buckets.entries()) {
    if (arr.length === 1 && key !== 'DEFAULT') {
      uniqueColored = arr[0];
    } else if (arr.length >= 2) {
      majorityCount = arr.length;
    }
  }
  if (uniqueColored && majorityCount >= group.length - 1) {
    return uniqueColored;
  }
  // Trường hợp chỉ có 2 phương án nhưng đúng 1 cái tô đỏ
  if (group.length === 2) {
    const redHits = group.filter((o) => o.clue?.redColor === true);
    if (redHits.length === 1) return redHits[0];
  }
  return null;
}

function flushMcqOptionGroup(group, resultLines) {
  if (!group.length) return;
  let matchedTier = null;
  if (group.length >= 2) {
    const hasStarAlready = group.some((o) => /^\*\s*[A-F][.)]/.test(o.text));
    if (!hasStarAlready) {
      // 1) Highlight nền (duy nhất 1 phương án)
      const hlHits = group.filter((o) => o.clue?.highlight === true);
      if (hlHits.length === 1) {
        hlHits[0].marked = true;
        matchedTier = 'highlight';
      }
      // 2) Màu chữ khác biệt duy nhất (vd 3 xanh dương + 1 đỏ, hoặc 3 đen + 1 đỏ)
      if (!matchedTier) {
        const outlier = findUniqueOutlierColorEntry(group);
        if (outlier) {
          outlier.marked = true;
          matchedTier = 'color';
        }
      }
      // 3) Gạch chân duy nhất 1 phương án (nhãn hoặc toàn dòng)
      if (!matchedTier) {
        const ulHits = group.filter((o) => o.clue?.underline === true);
        if (ulHits.length === 1) {
          ulHits[0].marked = true;
          matchedTier = 'underline';
        }
      }
    }
  }
  for (const o of group) {
    const stripUnderlineMode =
      o.marked && (matchedTier === 'underline' || o.clue?.underline)
        ? o.clue?.underlineBodyRatio >= 0.68
          ? 'all'
          : 'label'
        : 'none';
    const rendered = serializeOptionEntry(o, { stripUnderlineMode });
    resultLines.push(o.marked && !rendered.startsWith('*') ? `*${rendered}` : rendered);
  }
}

function resolveTfColorOutliers(group) {
  const redHits = group.filter((o) => o.clue?.redColor === true);
  if (redHits.length >= 1 && redHits.length <= 3) {
    return (o) => o.clue?.redColor === true;
  }
  const coloredHits = group.filter((o) => o.clue?.color === true);
  if (coloredHits.length >= 1 && coloredHits.length <= 3) {
    return (o) => o.clue?.color === true;
  }
  return null;
}

function flushTfOptionGroup(group, resultLines) {
  if (!group.length) return;
  const hasExplicit = group.some((o) => /(\[đúng\]|\(đúng\)|\[sai\]|\(sai\)|\(đ\)|\(s\))/i.test(o.text));
  let matchedTier = null;
  let isHitFn = null;

  if (!hasExplicit && group.length === 4) {
    const hlHits = group.filter((o) => o.clue?.highlight === true);
    if (hlHits.length >= 1 && hlHits.length <= 3) {
      matchedTier = 'highlight';
      isHitFn = (o) => o.clue?.highlight === true;
    }
    if (!matchedTier) {
      const colorFn = resolveTfColorOutliers(group);
      if (colorFn) {
        matchedTier = 'color';
        isHitFn = colorFn;
      }
    }
    if (!matchedTier) {
      const ulHits = group.filter((o) => o.clue?.underline === true);
      if (ulHits.length >= 1 && ulHits.length <= 3) {
        matchedTier = 'underline';
        isHitFn = (o) => o.clue?.underline === true;
      }
    }
  }

  for (const o of group) {
    const isHit = Boolean(matchedTier && isHitFn?.(o));
    const stripUnderlineMode =
      isHit && matchedTier === 'underline'
        ? o.clue?.underlineBodyRatio >= 0.52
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
    if (!entry.clue && isStandalonePageNumberLine(entry.text)) {
      continue;
    }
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
