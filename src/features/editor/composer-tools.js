// src/features/editor/composer-tools.js — Facade công cụ chèn nhanh, phạm vi hiển thị, chia phần & gọi AI convert.
export {
  resolveComposerScopeOptions,
  TABLE_SNIPPET_TEMPLATE,
  insertTableSnippet,
  renderComposerTools,
} from './composer-tools/quick-insert-bar.js';

export {
  batchJsonItemsForAi,
  buildSkeletonTextForScan,
  chunkQuizByQuestions,
} from './composer-tools/ai-chunker.js';

export { runAiConvertChunks } from './composer-tools/ai-client.js';
