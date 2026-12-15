// src/features/upload/ai-mapper.js — Chuyển kết quả JSON từ /api/convert (cả mode='scan' lẫn mode='format' phẳng/cũ) sang tài liệu TipTap hoặc mảng câu hỏi KnowVerse.
import { sanitizeDoc } from '../editor/doc.js';
import { docToMarkdown, markdownToDoc } from '../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';
import { applyScanMarkersToDoc, applyScanMarkersToQuiz } from './marker-applier.js';
import { cleanHtmlToMarkdown } from './html-cleaner.js';
import { parseTfAnswerString, isPlaceholderAnswer, extractQuestionAnswerEvidence } from './structure-scanner.js';
import { normalizeShortAnswerValue } from './answer-key-parser.js';

export { applyScanMarkersToDoc, applyScanMarkersToQuiz };

function runsToTipTapNodes(runs) {
  if (!Array.isArray(runs)) return [];
  const out = [];
  for (const r of runs) {
    if (!r || typeof r !== 'object') continue;
    if (r.t === 'math' && r.v) {
      out.push({ type: 'mathInline', attrs: { latex: String(r.v) } });
    } else if (r.t === 'text' && r.v) {
      const marks = [];
      if (r.b) marks.push({ type: 'bold' });
      if (r.i) marks.push({ type: 'italic' });
      if (r.u) marks.push({ type: 'underline' });
      if (r.c) marks.push({ type: 'code' });
      if (r.sub) marks.push({ type: 'subscript' });
      if (r.sup) marks.push({ type: 'superscript' });
      const node = { type: 'text', text: String(r.v) };
      if (marks.length) node.marks = marks;
      out.push(node);
    }
  }
  return out;
}

function runsToInlineString(runs) {
  if (!Array.isArray(runs)) return '';
  return runs
    .map((r) => (r?.t === 'math' ? `$${r.v}$` : String(r?.v || '')))
    .join('')
    .trim();
}

export function aiBlocksToTipTapDoc(partResults) {
  const content = [];
  const mdParts = [];
  let title = '';

  for (const res of partResults || []) {
    if (!res) continue;
    if (!title && res.title) title = String(res.title).trim();

    // Định dạng phẳng mới: { title, markdown }
    if (typeof res.markdown === 'string' && res.markdown.trim()) {
      mdParts.push(cleanHtmlToMarkdown(res.markdown, { inline: false }));
      continue;
    }

    // Fallback định dạng cũ: { title, blocks }
    for (const b of res.blocks || []) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'heading') {
        const inline = runsToTipTapNodes(b.inline);
        if (inline.length) {
          content.push({ type: 'heading', attrs: { level: b.level === 3 ? 3 : 2 }, content: inline });
        }
      } else if (b.type === 'paragraph') {
        const inline = runsToTipTapNodes(b.inline);
        if (inline.length) content.push({ type: 'paragraph', content: inline });
      } else if (b.type === 'quote') {
        const inline = runsToTipTapNodes(b.inline);
        if (inline.length) {
          content.push({ type: 'blockquote', content: [{ type: 'paragraph', content: inline }] });
        }
      } else if (b.type === 'bullet_list' || b.type === 'ordered_list') {
        const listType = b.type === 'ordered_list' ? 'orderedList' : 'bulletList';
        const items = (b.items || [])
          .map((it) => {
            const nodes = runsToTipTapNodes(it);
            return nodes.length ? { type: 'listItem', content: [{ type: 'paragraph', content: nodes }] } : null;
          })
          .filter(Boolean);
        if (items.length) content.push({ type: listType, content: items });
      } else if (b.type === 'code' && b.text) {
        content.push({ type: 'codeBlock', content: [{ type: 'text', text: String(b.text) }] });
      } else if (b.type === 'math_block' && b.latex) {
        content.push({ type: 'mathBlock', attrs: { latex: String(b.latex) } });
      } else if (b.type === 'rule') {
        content.push({ type: 'horizontalRule' });
      }
    }
  }

  if (mdParts.length && !content.length) {
    const markdown = mdParts.join('\n\n').trim();
    const doc = sanitizeDoc(markdownToDoc(markdown));
    return { title, doc, markdown: docToMarkdown(doc) };
  }

  if (mdParts.length && content.length) {
    const extraDoc = markdownToDoc(mdParts.join('\n\n').trim());
    if (Array.isArray(extraDoc?.content)) content.push(...extraDoc.content);
  }

  const doc = sanitizeDoc({ type: 'doc', content });
  return {
    title,
    doc,
    markdown: docToMarkdown(doc),
  };
}

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

function applyExternalKeyToFormatQuestion(qtype, answer, externalAnswer, optCount) {
  if (!externalAnswer) return answer;
  if (qtype === 'mcq') {
    const m = String(externalAnswer)
      .trim()
      .toUpperCase()
      .match(/^(?:(?:ĐÁP\s*ÁN|ĐA|KEY|CHỌN)\s*[:\-]?\s*)?\*?\s*([A-F])(?:\s*[.)])?\s*$/);
    if (m) {
      const idx = LETTERS.indexOf(m[1]);
      if (idx >= 0 && idx < optCount) return { index: idx };
    }
    return answer;
  }
  if (qtype === 'tf') {
    const vals = parseTfAnswerString(externalAnswer);
    if (vals) return { values: vals };
    return answer;
  }
  const accepted = normalizeShortAnswerValue(cleanHtmlToMarkdown(externalAnswer, { inline: true }))
    .split('|')
    .map((s) => s.trim())
    .filter((s) => s && !isPlaceholderAnswer(s));
  return accepted.length ? { accepted } : answer;
}

function normStemForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/^(?:câu|bài|question)\s*\d+\s*[:.)\-]?\s*/i, '')
    .replace(/[^a-z0-9\u00c0-\u1ef9]+/gi, ' ')
    .trim()
    .slice(0, 90);
}

export function hasRawJsonAnswerEvidence(rawItem) {
  if (!rawItem || typeof rawItem !== 'object') return false;
  const directKeys = [
    'answer', 'correct', 'correct_answer', 'correctAnswer',
    'correct_index', 'correctIndex', 'dap_an', 'dapAn', 'key', 'right_answer', 'accepted',
  ];
  for (const k of directKeys) {
    const v = rawItem[k];
    if (v == null) continue;
    if (typeof v === 'number' || typeof v === 'boolean') return true;
    if (typeof v === 'string' && !isPlaceholderAnswer(v)) return true;
    if (Array.isArray(v) && v.some((x) => x !== null && x !== undefined && (typeof x === 'boolean' || typeof x === 'number' || !isPlaceholderAnswer(x)))) {
      return true;
    }
    if (typeof v === 'object') {
      if (Number.isInteger(v.index)) return true;
      if (Array.isArray(v.values) && v.values.some((x) => typeof x === 'boolean')) return true;
      if (Array.isArray(v.accepted) && v.accepted.some((x) => !isPlaceholderAnswer(x))) return true;
      if (Object.values(v).some((x) => typeof x === 'boolean' || typeof x === 'number' || (typeof x === 'string' && !isPlaceholderAnswer(x)))) {
        return true;
      }
    }
  }
  const optList = rawItem.options || rawItem.choices || rawItem.statements || rawItem.items || rawItem.cac_y;
  if (Array.isArray(optList)) {
    for (const o of optList) {
      if (o && typeof o === 'object') {
        const flag = o.isCorrect ?? o.is_correct ?? o.correct ?? o.answer ?? o.isTrue ?? o.is_true ?? o.dap_an ?? o.truth ?? o.right;
        if (typeof flag === 'boolean' || flag === 1 || flag === 0 || (typeof flag === 'string' && !isPlaceholderAnswer(flag))) {
          return true;
        }
      }
    }
  }
  const explainStr = String(rawItem.explain ?? rawItem.explanation ?? rawItem.solution ?? rawItem.giai_thich ?? rawItem.loi_giai ?? '');
  if (explainStr.trim()) {
    const ev = extractQuestionAnswerEvidence(explainStr);
    if (ev.hasExplicitAnswerLine || ev.hasExplainAnswerMention || Boolean(parseTfAnswerString(explainStr))) return true;
  }
  return false;
}

export function aiQuizResultsToQuestions(
  partResults,
  {
    externalAnswerKey = null,
    externalExplainKey = null,
    sourceUnitsByKey = null,
    rawJsonItemsByKey = null,
  } = {}
) {
  let title = '';
  const questions = [];
  const seenStems = new Set();
  const partCounters = { mcq: 0, tf: 0, short: 0 };
  let unknownAnswerCount = 0;

  const hasUnitMap = sourceUnitsByKey instanceof Map && sourceUnitsByKey.size > 0;
  const hasRawJsonMap = rawJsonItemsByKey instanceof Map && rawJsonItemsByKey.size > 0;
  const enforceGrounding = hasUnitMap || hasRawJsonMap;

  const unitByNormStem = new Map();
  if (hasUnitMap) {
    for (const unit of sourceUnitsByKey.values()) {
      const firstLine = String(unit?.rawText || '').split('\n')[0] || '';
      const ns = normStemForMatch(firstLine);
      if (ns && !unitByNormStem.has(ns)) unitByNormStem.set(ns, unit);
    }
  }
  const usedUnitKeys = new Set();

  for (const res of partResults || []) {
    if (!res) continue;
    if (!title && res.title) title = String(res.title).trim();
    for (const q of res.questions || []) {
      const isFlatStem = typeof q.stem === 'string';
      const stemText = isFlatStem ? cleanHtmlToMarkdown(q.stem, { inline: false }) : runsToInlineString(q.stem);
      const stemKey = stemText.toLowerCase().replace(/\s+/g, ' ').trim();
      if (!stemKey || seenStems.has(stemKey)) continue;
      seenStems.add(stemKey);

      partCounters[q.qtype] = (partCounters[q.qtype] || 0) + 1;
      const incomingKey = typeof q.question_key === 'string' && q.question_key.trim() ? q.question_key.trim() : undefined;

      let matchedUnit = null;
      if (hasUnitMap) {
        if (incomingKey && sourceUnitsByKey.has(incomingKey) && !usedUnitKeys.has(incomingKey)) {
          matchedUnit = sourceUnitsByKey.get(incomingKey);
        } else {
          const ns = normStemForMatch(stemText);
          const byStem = ns ? unitByNormStem.get(ns) : null;
          if (byStem && !usedUnitKeys.has(byStem.key)) matchedUnit = byStem;
        }
        if (matchedUnit?.key) usedUnitKeys.add(matchedUnit.key);
      }

      const matchedRawJson = hasRawJsonMap && incomingKey ? rawJsonItemsByKey.get(incomingKey) || null : null;
      const lookupNum = matchedUnit?.qNum || partCounters[q.qtype];

      const contentDoc = isFlatStem
        ? sanitizeDoc(markdownToDoc(stemText))
        : sanitizeDoc({
            type: 'doc',
            content: [{ type: 'paragraph', content: runsToTipTapNodes(q.stem) }],
          });

      let explainDoc = null;
      if (typeof q.explain === 'string' && q.explain.trim()) {
        explainDoc = sanitizeDoc(markdownToDoc(cleanHtmlToMarkdown(q.explain, { inline: false })));
      } else if (Array.isArray(q.explain) && q.explain.length) {
        explainDoc = sanitizeDoc({
          type: 'doc',
          content: [{ type: 'paragraph', content: runsToTipTapNodes(q.explain) }],
        });
      } else if (externalExplainKey?.lookup) {
        const extExp = externalExplainKey.lookup(q.qtype, lookupNum);
        if (extExp) explainDoc = sanitizeDoc(markdownToDoc(cleanHtmlToMarkdown(extExp, { inline: false })));
      }

      const options =
        q.qtype === 'short'
          ? null
          : Array.isArray(q.options)
            ? q.options.map((opt) => {
                if (typeof opt !== 'string') return runsToInlineString(opt);
                const hasTable = opt.includes('\n') && /\|/.test(opt);
                return cleanHtmlToMarkdown(opt, { inline: !hasTable });
              })
            : [];

      let candidateAnswer = q.answer_known && q.answer ? q.answer : null;
      if (candidateAnswer && q.qtype === 'short') {
        const filtered = Array.isArray(candidateAnswer.accepted)
          ? candidateAnswer.accepted.map((s) => String(s || '').trim()).filter((s) => s && !isPlaceholderAnswer(s))
          : [];
        candidateAnswer = filtered.length ? { accepted: filtered } : null;
      }

      let answer = null;
      if (!enforceGrounding) {
        answer = candidateAnswer;
      } else if (hasRawJsonMap && matchedRawJson) {
        answer = hasRawJsonAnswerEvidence(matchedRawJson) ? candidateAnswer : null;
      } else if (matchedUnit?.evidence) {
        const ev = matchedUnit.evidence;
        const hasCue = Boolean(ev.hasExplicitAnswerLine || ev.hasExplainAnswerMention || ev.hasStarOrUnderline);
        if (q.qtype === 'mcq') {
          if (ev.hasMcq && ev.mcqIndex < (options?.length || 0)) answer = { index: ev.mcqIndex };
          else if (hasCue) answer = candidateAnswer;
        } else if (q.qtype === 'tf') {
          if (ev.hasTf) {
            const aiVals = Array.isArray(candidateAnswer?.values) && candidateAnswer.values.length === 4 ? candidateAnswer.values : [null, null, null, null];
            answer = {
              values: [0, 1, 2, 3].map((i) =>
                typeof ev.tfValues[i] === 'boolean' ? ev.tfValues[i] : hasCue && typeof aiVals[i] === 'boolean' ? aiVals[i] : null
              ),
            };
          } else if (hasCue) {
            answer = candidateAnswer;
          }
        } else if (q.qtype === 'short') {
          if (ev.hasShort) answer = candidateAnswer || { accepted: ev.shortAccepted };
          else if (ev.hasExplicitAnswerLine || ev.hasExplainAnswerMention) answer = candidateAnswer;
        }
      }

      if (externalAnswerKey?.lookup) {
        const needsTfFill =
          q.qtype === 'tf' && Array.isArray(answer?.values) && answer.values.some((v) => typeof v !== 'boolean');
        if (!answer || needsTfFill) {
          const extAns = externalAnswerKey.lookup(q.qtype, lookupNum);
          const applied = applyExternalKeyToFormatQuestion(q.qtype, null, extAns, options?.length || 0);
          if (needsTfFill && Array.isArray(applied?.values)) {
            answer = {
              values: [0, 1, 2, 3].map((i) =>
                typeof answer.values[i] === 'boolean' ? answer.values[i] : applied.values[i]
              ),
            };
          } else if (!answer && applied) {
            answer = applied;
          }
        }
      }

      if (!answer) {
        unknownAnswerCount += 1;
        answer =
          q.qtype === 'mcq'
            ? { index: null }
            : q.qtype === 'tf'
              ? { values: [null, null, null, null] }
              : { accepted: [] };
      }

      const finalQuestionKey = incomingKey && !/^src_\d+$/.test(incomingKey) ? incomingKey : undefined;
      questions.push(
        normalizeIncomingQuestion(
          {
            question_key: finalQuestionKey,
            qtype: q.qtype,
            content: contentDoc,
            options,
            answer,
            explain: explainDoc,
            sourceQNum: matchedUnit?.qNum || null,
            partHint: matchedUnit?.partHint || q.qtype,
          },
          questions.length
        )
      );
    }
  }

  return { title, questions: questions.slice(0, 200), unknownAnswerCount };
}
