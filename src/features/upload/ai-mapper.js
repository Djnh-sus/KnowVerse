// src/features/upload/ai-mapper.js — Chuyển kết quả JSON từ /api/convert (cả mode='scan' lẫn mode='format') sang tài liệu TipTap hoặc mảng câu hỏi KnowVerse.
import { sanitizeDoc } from '../editor/doc.js';
import { docToMarkdown } from '../editor/markdown-bridge.js';
import { normalizeIncomingQuestion } from '../editor/quiz-builder.js';
import { applyScanMarkersToDoc, applyScanMarkersToQuiz } from './marker-applier.js';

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
  let title = '';

  for (const res of partResults || []) {
    if (!res) continue;
    if (!title && res.title) title = String(res.title).trim();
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

  const doc = sanitizeDoc({ type: 'doc', content });
  return {
    title,
    doc,
    markdown: docToMarkdown(doc),
  };
}

export function aiQuizResultsToQuestions(partResults) {
  let title = '';
  const questions = [];
  const seenStems = new Set();
  let unknownAnswerCount = 0;

  for (const res of partResults || []) {
    if (!res) continue;
    if (!title && res.title) title = String(res.title).trim();
    for (const q of res.questions || []) {
      const stemKey = runsToInlineString(q.stem).toLowerCase().replace(/\s+/g, ' ');
      if (!stemKey || seenStems.has(stemKey)) continue;
      seenStems.add(stemKey);

      const contentDoc = sanitizeDoc({
        type: 'doc',
        content: [{ type: 'paragraph', content: runsToTipTapNodes(q.stem) }],
      });
      const explainDoc =
        Array.isArray(q.explain) && q.explain.length
          ? sanitizeDoc({
              type: 'doc',
              content: [{ type: 'paragraph', content: runsToTipTapNodes(q.explain) }],
            })
          : null;

      const options =
        q.qtype === 'short'
          ? null
          : Array.isArray(q.options)
            ? q.options.map((opt) => runsToInlineString(opt))
            : [];

      let answer = q.answer || null;
      if (!q.answer_known || !answer) {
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
