// src/features/upload/structure-scanner.js — Facade mỏng xuất toàn bộ API bộ quét cấu trúc cục bộ (tách ruột vào ./scanner/*).
export { ANSWER_KEY_HEADING_RE, isAnswerKeyHeadingLine } from './answer-key-parser.js';
export {
  isPlaceholderAnswer,
  parseBooleanFlag,
  parseTfAnswerString,
  detectSectionPartHint,
} from './shared/quiz-tokens.js';
export {
  hasExplicitAnswerKeyHeading,
  wrapQuestionEnvelope,
  wrapQuestionsForAi,
  unwrapQuestionEnvelopes,
  isQuestionMissingAnswer,
  computeQuizDiagnostics,
  shouldRecommendAiScan,
} from './scanner/diagnostics.js';
export { detectAndParseJsonInput } from './scanner/json-importer.js';
export {
  expandInlineOptionLines,
  extractQuestionAnswerEvidence,
} from './scanner/block-parser.js';
export {
  extractTrailingAnswerKey,
  scanRawQuizDeterministically,
} from './scanner/deterministic-scan.js';
