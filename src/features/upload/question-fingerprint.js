// src/features/upload/question-fingerprint.js — Facade chống trùng & giảm tương đồng câu hỏi 3 tầng (Client + Admin AI + Draw-time <5ms).
// Tầng 1 (0ms): chuẩn hóa LaTeX/văn bản + sắp xếp phương án -> content_hash, canonical_hash, math_skeleton_hash.
// Tầng 2 (Admin): lọc ứng viên cục bộ + gửi cặp mơ hồ theo lô 25 tới POST /api/convert (mode='dedupe_verify') -> dedupe_cluster_id / variant_cluster_id.
// Tầng 3 (<5ms lúc rút đề & Ôn câu sai): tối đa 1 câu/cụm trùng, rải đều biến thể, lưới lọc Jaccard >= 0.78.

export {
  normalizeQuestionTextForMatch,
  computeQuestionFingerprints,
  computeCanonicalHash,
  computeMathSkeletonHash,
} from './fingerprint/normalize-hash.js';

export {
  findDedupeCandidatePairs,
  runAdminAiDedupeCluster,
} from './fingerprint/dedupe-cluster.js';

export { selectDiverseQuestions } from './fingerprint/diverse-select.js';
