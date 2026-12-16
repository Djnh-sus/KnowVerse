// src/features/upload/fingerprint/diverse-select.js — Tầng 3 (<5ms, 0 API): lọc trùng & rải đều biến thể lúc rút đề và Ôn câu sai.

import {
  computeQuestionFingerprints,
  jaccardSets,
  normalizeQuestionTextForMatch,
  tokenizeForSimilarity,
} from './normalize-hash.js';

const DRAW_JACCARD_THRESHOLD = 0.78;
const NEAR_DUP_SCAN_WINDOW = 160;

function getTimestampMs(q) {
  const raw = q?.last_wrong_at || q?.updated_at || q?.created_at;
  if (!raw) return 0;
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? ts : 0;
}

function orderQuestionsForSelection(questions, preferNewest) {
  const ordered = questions.map((q, idx) => ({ q, idx }));
  if (preferNewest) {
    ordered.sort((a, b) => {
      const diff = getTimestampMs(b.q) - getTimestampMs(a.q);
      return diff !== 0 ? diff : a.idx - b.idx;
    });
  }
  return ordered;
}

function resolveDedupeKey(q) {
  if (typeof q.dedupe_cluster_id === 'string' && q.dedupe_cluster_id) return q.dedupe_cluster_id;
  if (typeof q.canonical_hash === 'string' && q.canonical_hash) return q.canonical_hash;
  return computeQuestionFingerprints(q).canonical_hash;
}

function resolveVariantKey(q) {
  return typeof q.variant_cluster_id === 'string' && q.variant_cluster_id ? q.variant_cluster_id : null;
}

function isNearDuplicateOfPicked(tokens, variantKey, typePicked) {
  if (tokens.size < 4 || typePicked.length === 0) return false;
  // Quét tối đa 160 câu gần nhất cùng dạng để luôn dưới 5ms ngay cả với kho >1000 câu
  const startIdx = Math.max(0, typePicked.length - NEAR_DUP_SCAN_WINDOW);
  for (let j = typePicked.length - 1; j >= startIdx; j -= 1) {
    const prev = typePicked[j];
    // Nếu 2 câu đã được AI gắn cùng variant_cluster_id khác nhau thì tôn trọng phân loại biến thể
    if (variantKey && prev.variantKey && variantKey === prev.variantKey) continue;
    if (jaccardSets(tokens, prev.tokens, DRAW_JACCARD_THRESHOLD) >= DRAW_JACCARD_THRESHOLD) {
      return true;
    }
  }
  return false;
}

function fillFromVariantOverflow(picked, variantOverflow, targetLimit) {
  if (picked.length >= targetLimit || variantOverflow.length === 0) return;

  const buckets = new Map();
  for (const item of variantOverflow) {
    if (!buckets.has(item.variantKey)) buckets.set(item.variantKey, []);
    buckets.get(item.variantKey).push(item.q);
  }

  const queues = Array.from(buckets.values());
  let progressed = true;
  while (picked.length < targetLimit && progressed) {
    progressed = false;
    for (const queue of queues) {
      if (picked.length >= targetLimit) break;
      if (queue.length > 0) {
        picked.push(queue.shift());
        progressed = true;
      }
    }
  }
}

/**
 * Tầng 3 (<5ms, 0 API):
 * - Tối đa 1 câu mỗi `dedupe_cluster_id || canonical_hash` (loại hoàn toàn câu trùng lặp thật).
 * - Ưu tiên rải đều `variant_cluster_id` (lượt 1 tối đa 1 câu/cụm biến thể; chỉ bù thêm biến thể nếu `limit` yêu cầu vượt số cụm độc lập).
 * - Lưới lọc Jaccard token chuẩn hóa >= 0.78 cho các câu chưa gắn cụm.
 */
export function selectDiverseQuestions(questions, { limit = questions?.length ?? 0, preferNewest = false } = {}) {
  if (!Array.isArray(questions) || questions.length === 0) return [];
  const targetLimit = Math.max(0, Math.min(questions.length, Math.floor(Number(limit) || questions.length)));
  if (targetLimit === 0) return [];

  const ordered = orderQuestionsForSelection(questions, preferNewest);
  const usedDedupeKeys = new Set();
  const usedVariantKeys = new Set();
  const pickedByQtype = new Map();
  const picked = [];
  const variantOverflow = [];

  for (let i = 0; i < ordered.length; i += 1) {
    const q = ordered[i].q;
    if (!q || typeof q !== 'object') continue;

    const qtype = String(q.qtype || 'mcq').toLowerCase();
    const dedupeKey = resolveDedupeKey(q);

    // Quy tắc cứng: tối đa 1 câu mỗi dedupe_cluster_id || canonical_hash
    if (usedDedupeKeys.has(dedupeKey)) continue;

    const variantKey = resolveVariantKey(q);
    if (variantKey && usedVariantKeys.has(variantKey)) {
      // Ghi nhận câu biến thể vào hàng chờ bù (chỉ dùng nếu thiếu câu so với limit)
      usedDedupeKeys.add(dedupeKey);
      variantOverflow.push({ q, qtype, dedupeKey, variantKey });
      continue;
    }

    // Lưới lọc Jaccard token chuẩn hóa >= 0.78 cho câu chưa phân cụm (hoặc chống lọt câu gần trùng)
    const tokens = tokenizeForSimilarity(normalizeQuestionTextForMatch(q));
    const typePicked = pickedByQtype.get(qtype) || [];
    if (isNearDuplicateOfPicked(tokens, variantKey, typePicked)) {
      usedDedupeKeys.add(dedupeKey);
      continue;
    }

    usedDedupeKeys.add(dedupeKey);
    if (variantKey) usedVariantKeys.add(variantKey);
    if (!pickedByQtype.has(qtype)) pickedByQtype.set(qtype, []);
    pickedByQtype.get(qtype).push({ tokens, variantKey });
    picked.push(q);

    if (picked.length >= targetLimit) {
      return picked;
    }
  }

  // Bù câu biến thể theo vòng tròn (round-robin theo variantKey) chỉ khi tổng số cụm độc lập < targetLimit
  fillFromVariantOverflow(picked, variantOverflow, targetLimit);
  return picked;
}
