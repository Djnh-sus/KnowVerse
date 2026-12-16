// src/features/editor/markdown-bridge.js — Facade tương thích ngược cho chuyển đổi hai chiều TipTap Doc JSON <-> Markdown.
export { docToMarkdown } from './markdown/markdown-serialize.js';
export { parseInlineMarkdown } from './markdown/markdown-inline.js';
export { hasMarkdownPipeTable } from './markdown/markdown-table.js';
export { markdownToDoc } from './markdown/markdown-blocks.js';
