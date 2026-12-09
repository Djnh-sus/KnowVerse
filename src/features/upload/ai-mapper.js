// src/features/upload/ai-mapper.js — Chuyển kết quả JSON từ /api/convert (cả mode='scan' lẫn mode='format' phẳng/cũ) sang tài liệu TipTap hoặc mảng câu hỏi KnowVerse.
import { sanitizeDoc } from '../editor/doc.js';
import { docToMarkdown, markdownToDoc } from '../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';
import { applyScanMarkersToDoc, applyScanMarkersToQuiz } from './marker-applier.js';
import { cleanHtmlToMarkdown } from './html-cleaner.js';
import { parseTfAnswerString } from './structure-scanner.js';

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
    const m = String(externalAnswer).trim().toUpperCase().match(/([A-F])/);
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
  const accepted = cleanHtmlToMarkdown(externalAnswer, { inline: true })
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  return accepted.length ? { accepted } : answer;
}

export function aiQuizResultsToQuestions(partResults, { externalAnswerKey = null, externalExplainKey = null } = {}) {
  let title = '';
  const questions = [];
  const seenStems = new Set();
  const partCounters = { mcq: 0, tf: 0, short: 0 };
  let unknownAnswerCount = 0;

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
      const localNum = partCounters[q.qtype];
      const globalNum = questions.length + 1;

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
        const extExp = externalExplainKey.lookup(q.qtype, localNum) || externalExplainKey.lookup(null, globalNum);
        if (extExp) explainDoc = sanitizeDoc(markdownToDoc(cleanHtmlToMarkdown(extExp, { inline: false })));
      }

      const options =
        q.qtype === 'short'
          ? null
          : Array.isArray(q.options)
            ? q.options.map((opt) =>
                typeof opt === 'string'
                  ? cleanHtmlToMarkdown(opt, { inline: true })
                  : runsToInlineString(opt)
              )
            : [];

      let answer = q.answer_known && q.answer ? q.answer : null;
      if (!answer && externalAnswerKey?.lookup) {
        const extAns = externalAnswerKey.lookup(q.qtype, localNum) || externalAnswerKey.lookup(null, globalNum);
        answer = applyExternalKeyToFormatQuestion(q.qtype, null, extAns, options?.length || 0);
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

      questions.push(
        normalizeIncomingQuestion(
          {
            qtype: q.qtype,
            content: contentDoc,
            options,
            answer,
            explain: explainDoc,
          },
          questions.length
        )
      );
    }
  }

  return { title, questions: questions.slice(0, 200), unknownAnswerCount };
}
