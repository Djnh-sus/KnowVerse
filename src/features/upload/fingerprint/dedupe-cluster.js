// src/features/upload/fingerprint/dedupe-cluster.js — Tầng 2 (Admin): lọc ứng viên trùng lặp cục bộ, kiểm chứng AI theo lô và gom cụm Union-Find.

import {
  buildCharTrigrams,
  computeQuestionFingerprints,
  deterministicUuid,
  getRawOptions,
  getRawStem,
  hasNumericLiteral,
  isUuid,
  jaccardSets,
  normalizeQuestionTextForMatch,
  tokenizeForSimilarity,
} from './normalize-hash.js';

const DEDUPE_BATCH_SIZE = 25;
const DEFAULT_MAX_PAIRS = 120;
const CANDIDATE_SIM_MIN = 0.45;
const CANDIDATE_SIM_MAX = 0.92;
const MAX_CANDIDATES_PER_QUESTION = 5;

function combinedQuestionSimilarity(metaA, metaB) {
  const tokSim = jaccardSets(metaA.tokens, metaB.tokens);
  if (tokSim < 0.22 && !metaA.hasNumbers) {
    return tokSim;
  }
  const triSim = jaccardSets(metaA.trigrams, metaB.trigrams);
  return 0.6 * tokSim + 0.4 * triSim;
}

function buildQuestionRefId(q, fallbackPrefix, idx) {
  if (q?.id) return `id:${q.id}`;
  if (q?.question_key) return `key:${q.question_key}`;
  return `${fallbackPrefix}:${idx}`;
}

function buildQuestionMeta(q, refId) {
  const qtype = ['mcq', 'tf', 'short'].includes(q?.qtype) ? q.qtype : 'mcq';
  const fp = computeQuestionFingerprints(q);
  const canonical_hash = q?.canonical_hash || fp.canonical_hash;
  const math_skeleton_hash = q?.math_skeleton_hash || fp.math_skeleton_hash;
  const normText = normalizeQuestionTextForMatch(q);
  const rawStem = getRawStem(q).trim().slice(0, 1100);
  const rawOpts = getRawOptions(q).map((o) => o.trim().slice(0, 320)).filter(Boolean);
  return {
    q,
    refId,
    qtype,
    canonical_hash,
    math_skeleton_hash,
    dedupe_cluster_id: isUuid(q?.dedupe_cluster_id) ? q.dedupe_cluster_id : null,
    variant_cluster_id: isUuid(q?.variant_cluster_id) ? q.variant_cluster_id : null,
    normText,
    hasNumbers: hasNumericLiteral(normText),
    tokens: tokenizeForSimilarity(normText),
    trigrams: buildCharTrigrams(normText),
    aiPayload: rawOpts.length ? { stem: rawStem, options: rawOpts } : { stem: rawStem },
  };
}

function collectExactClusterInherits(newMetas, existMetas) {
  const canonicalFirst = new Map();
  for (const m of existMetas) {
    if (!canonicalFirst.has(m.canonical_hash)) {
      canonicalFirst.set(m.canonical_hash, m);
    } else if (!canonicalFirst.get(m.canonical_hash).dedupe_cluster_id && m.dedupe_cluster_id) {
      canonicalFirst.set(m.canonical_hash, m);
    }
  }

  const exactClusterInherits = [];
  for (const m of newMetas) {
    const matched = canonicalFirst.get(m.canonical_hash);
    if (matched && matched.refId !== m.refId) {
      const clusterId =
        matched.dedupe_cluster_id ||
        m.dedupe_cluster_id ||
        deterministicUuid(`kv-dedupe:${m.canonical_hash}`);
      exactClusterInherits.push({
        targetRef: m.refId,
        targetId: m.q?.id || null,
        targetKey: m.q?.question_key || null,
        matchedRef: matched.refId,
        matchedId: matched.q?.id || null,
        matchedKey: matched.q?.question_key || null,
        canonical_hash: m.canonical_hash,
        dedupe_cluster_id: clusterId,
      });
    } else if (!matched) {
      canonicalFirst.set(m.canonical_hash, m);
    }
  }
  return exactClusterInherits;
}

function selectCanonicalRepresentatives(newMetas, existMetas) {
  const repByCanonNew = new Map();
  for (const m of newMetas) {
    if (!repByCanonNew.has(m.canonical_hash)) {
      repByCanonNew.set(m.canonical_hash, m);
    }
  }

  const repByCanonExist = new Map();
  for (const m of existMetas) {
    if (!repByCanonNew.has(m.canonical_hash) && !repByCanonExist.has(m.canonical_hash)) {
      repByCanonExist.set(m.canonical_hash, m);
    }
  }

  return {
    newReps: Array.from(repByCanonNew.values()),
    existReps: Array.from(repByCanonExist.values()),
  };
}

function evaluateCandidatePair(a, b, seenPairKey) {
  if (a.qtype !== b.qtype) return null;
  if (a.refId === b.refId || a.canonical_hash === b.canonical_hash) return null;
  if (a.dedupe_cluster_id && b.dedupe_cluster_id && a.dedupe_cluster_id === b.dedupe_cluster_id) return null;
  if (!a.aiPayload.stem || !b.aiPayload.stem) return null;

  const pk = a.refId < b.refId ? `${a.refId}||${b.refId}` : `${b.refId}||${a.refId}`;
  if (seenPairKey.has(pk)) return null;

  const sameSkeleton =
    a.hasNumbers &&
    b.hasNumbers &&
    a.math_skeleton_hash === b.math_skeleton_hash &&
    a.normText.length >= 12 &&
    b.normText.length >= 12;

  const sim = combinedQuestionSimilarity(a, b);

  // Gửi lên AI nếu nằm trong vùng mơ hồ [0.45, 0.92), hoặc trùng khung bài toán có số (kể cả sim >= 0.92 để tách duplicate vs variant)
  const isAmbiguous = sim >= CANDIDATE_SIM_MIN && sim < CANDIDATE_SIM_MAX;
  const isHighSimNumeric = sim >= CANDIDATE_SIM_MAX && (sameSkeleton || (a.hasNumbers && b.hasNumbers));
  if (!isAmbiguous && !sameSkeleton && !isHighSimNumeric) return null;

  seenPairKey.add(pk);
  return {
    score: sameSkeleton ? Math.max(sim, 0.88) : sim,
    sim: Number(sim.toFixed(3)),
    same_skeleton: sameSkeleton,
    qtype: a.qtype,
    a,
    b,
  };
}

function selectTopCandidatePairs(candidates, cap) {
  candidates.sort((x, y) => y.score - x.score);
  const perQuestionCount = new Map();
  const selected = [];

  for (const item of candidates) {
    if (selected.length >= cap) break;
    const cntA = perQuestionCount.get(item.a.refId) || 0;
    const cntB = perQuestionCount.get(item.b.refId) || 0;
    if (cntA >= MAX_CANDIDATES_PER_QUESTION || cntB >= MAX_CANDIDATES_PER_QUESTION) continue;
    perQuestionCount.set(item.a.refId, cntA + 1);
    perQuestionCount.set(item.b.refId, cntB + 1);
    selected.push(item);
  }
  return selected;
}

function formatCandidatePair(item, idx) {
  return {
    pair_id: `p${idx}`,
    qtype: item.qtype,
    sim: item.sim,
    same_skeleton: item.same_skeleton,
    aRef: {
      refId: item.a.refId,
      id: item.a.q?.id || null,
      question_key: item.a.q?.question_key || null,
      canonical_hash: item.a.canonical_hash,
    },
    bRef: {
      refId: item.b.refId,
      id: item.b.q?.id || null,
      question_key: item.b.q?.question_key || null,
      canonical_hash: item.b.canonical_hash,
    },
    a: item.a.aiPayload,
    b: item.b.aiPayload,
  };
}

/**
 * Tầng 2A: Tìm câu khớp chính xác (kế thừa cụm cục bộ) và các cặp nghi ngờ cần gửi AI kiểm chứng.
 * Hỗ trợ cả quét đề mới so với kho hiện có lẫn quét nội bộ toàn môn (existingQuestions = []).
 */
export function findDedupeCandidatePairs(newQuestions = [], existingQuestions = [], { maxPairs = DEFAULT_MAX_PAIRS } = {}) {
  const safeNew = Array.isArray(newQuestions) ? newQuestions : [];
  const safeExisting = Array.isArray(existingQuestions) ? existingQuestions : [];
  const cap = Math.max(0, Number(maxPairs) || DEFAULT_MAX_PAIRS);

  const newMetas = safeNew.map((q, i) => buildQuestionMeta(q, buildQuestionRefId(q, 'new', i)));
  const newRefSet = new Set(newMetas.map((m) => m.refId));
  const existMetas = [];
  for (let i = 0; i < safeExisting.length; i += 1) {
    const q = safeExisting[i];
    const refId = buildQuestionRefId(q, 'ext', i);
    if (newRefSet.has(refId)) continue;
    existMetas.push(buildQuestionMeta(q, refId));
  }

  const exactClusterInherits = collectExactClusterInherits(newMetas, existMetas);
  if (cap === 0) {
    return { exactClusterInherits, pairs: [] };
  }

  // Chỉ chọn 1 đại diện cho mỗi canonical_hash nhằm không gửi cặp thừa lên AI
  const { newReps, existReps } = selectCanonicalRepresentatives(newMetas, existMetas);
  const seenPairKey = new Set();
  const candidates = [];

  // Nội bộ giữa các câu trong newReps (hỗ trợ cả quét toàn môn lẫn đề tự trùng bên trong)
  for (let i = 0; i < newReps.length; i += 1) {
    for (let j = i + 1; j < newReps.length; j += 1) {
      const candidate = evaluateCandidatePair(newReps[i], newReps[j], seenPairKey);
      if (candidate) candidates.push(candidate);
    }
  }

  // Giữa newReps và existReps
  for (let i = 0; i < newReps.length; i += 1) {
    for (let j = 0; j < existReps.length; j += 1) {
      const candidate = evaluateCandidatePair(newReps[i], existReps[j], seenPairKey);
      if (candidate) candidates.push(candidate);
    }
  }

  const selected = selectTopCandidatePairs(candidates, cap);
  return {
    exactClusterInherits,
    pairs: selected.map(formatCandidatePair),
  };
}

// ---------- Union-Find cho gom cụm Tầng 2 ----------

class DisjointSet {
  constructor() {
    this.parent = new Map();
  }

  add(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
  }

  find(x) {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) {
      root = this.parent.get(root);
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent.get(cur);
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a, b) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra === rb) return;
    if (ra < rb) {
      this.parent.set(rb, ra);
    } else {
      this.parent.set(ra, rb);
    }
  }
}

function buildMergedMetas(safeTarget, safeExisting) {
  const metaByRef = new Map();
  const targetRefSet = new Set();

  safeTarget.forEach((q, i) => {
    const refId = buildQuestionRefId(q, 'tgt', i);
    targetRefSet.add(refId);
    metaByRef.set(refId, buildQuestionMeta(q, refId));
  });

  safeExisting.forEach((q, i) => {
    const refId = buildQuestionRefId(q, 'ext', i);
    if (!metaByRef.has(refId)) {
      metaByRef.set(refId, buildQuestionMeta(q, refId));
    }
  });

  return {
    allMetas: Array.from(metaByRef.values()),
    targetRefSet,
  };
}

function seedInitialClusters(allMetas) {
  const dedupeDsu = new DisjointSet();
  const variantDsu = new DisjointSet();
  const byCanonical = new Map();
  const byExistingDedupe = new Map();
  const byExistingVariant = new Map();

  for (const m of allMetas) {
    dedupeDsu.add(m.refId);
    variantDsu.add(m.refId);

    // Tầng 1: gom mọi câu cùng canonical_hash
    const firstCanon = byCanonical.get(m.canonical_hash);
    if (firstCanon) dedupeDsu.union(firstCanon.refId, m.refId);
    else byCanonical.set(m.canonical_hash, m);

    // Kế thừa cụm đã có trước đó
    if (m.dedupe_cluster_id) {
      const firstD = byExistingDedupe.get(m.dedupe_cluster_id);
      if (firstD) dedupeDsu.union(firstD.refId, m.refId);
      else byExistingDedupe.set(m.dedupe_cluster_id, m);
    }
    if (m.variant_cluster_id) {
      const firstV = byExistingVariant.get(m.variant_cluster_id);
      if (firstV) variantDsu.union(firstV.refId, m.refId);
      else byExistingVariant.set(m.variant_cluster_id, m);
    }
  }

  return { dedupeDsu, variantDsu };
}

async function readSessionAccessToken(sb) {
  try {
    const sessRes = await sb?.auth?.getSession?.();
    return sessRes?.data?.session?.access_token || '';
  } catch {
    return '';
  }
}

function applyBatchVerdicts(verdicts, pairLookup, dedupeDsu, variantDsu) {
  for (const v of verdicts) {
    const pair = pairLookup.get(v?.pair_id);
    if (!pair) continue;
    const refA = pair.aRef.refId;
    const refB = pair.bRef.refId;
    if (v.verdict === 'duplicate') {
      dedupeDsu.union(refA, refB);
    } else if (v.verdict === 'variant') {
      variantDsu.union(refA, refB);
    }
  }
}

async function verifyCandidatePairsWithAi({ sb, subjectName, pairs, dedupeDsu, variantDsu, signal }) {
  if (!pairs.length) {
    return { pairsChecked: 0, warning: null };
  }

  const accessToken = await readSessionAccessToken(sb);
  if (!accessToken || typeof fetch !== 'function') {
    return {
      pairsChecked: 0,
      warning: 'Không lấy được phiên quản trị cho AI; đã gom trùng chính xác cục bộ.',
    };
  }

  const pairLookup = new Map(pairs.map((p) => [p.pair_id, p]));
  let pairsChecked = 0;
  let failedBatches = 0;
  let warning = null;

  for (let start = 0; start < pairs.length; start += DEDUPE_BATCH_SIZE) {
    if (signal?.aborted) {
      warning = 'Đã dừng quét AI theo yêu cầu; giữ kết quả đã xử lý.';
      break;
    }

    const batch = pairs.slice(start, start + DEDUPE_BATCH_SIZE);
    const payload = {
      mode: 'dedupe_verify',
      subject: String(subjectName || '').trim(),
      pairs: batch.map(({ pair_id, qtype, a, b }) => ({ pair_id, qtype, a, b })),
    };

    try {
      const res = await fetch('/api/convert', {
        method: 'POST',
        signal: signal || undefined,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        failedBatches += 1;
        continue;
      }
      const json = await res.json().catch(() => null);
      const verdicts = Array.isArray(json?.verdicts) ? json.verdicts : null;
      if (!verdicts) {
        failedBatches += 1;
        continue;
      }
      pairsChecked += batch.length;
      applyBatchVerdicts(verdicts, pairLookup, dedupeDsu, variantDsu);
    } catch (err) {
      if (err?.name === 'AbortError') {
        warning = 'Đã dừng quét AI; giữ kết quả gom trùng cục bộ.';
        break;
      }
      failedBatches += 1;
    }
  }

  if (failedBatches > 0 && !warning) {
    warning =
      pairsChecked > 0
        ? 'Một phần lô AI kiểm tra trùng không phản hồi; phần còn lại đã gom theo chuẩn cục bộ.'
        : 'AI kiểm tra trùng tạm thời không phản hồi; đã gom trùng chính xác cục bộ.';
  }

  return { pairsChecked, warning };
}

function groupMetasByRoot(allMetas, dsu) {
  const groups = new Map();
  for (const m of allMetas) {
    const root = dsu.find(m.refId);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root).push(m);
  }
  return groups;
}

function assignClusterIds(groups, { existingField, seedPrefix, subjectId, targetRefSet, useSkeleton = false }) {
  const assignedMap = new Map();
  let touchedCount = 0;

  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const existingId = members.map((m) => m[existingField]).filter(Boolean).sort()[0];
    const seed = members
      .map((m) => (useSkeleton ? m.math_skeleton_hash || m.canonical_hash : m.canonical_hash))
      .sort()
      .join('|');
    const cid = existingId || deterministicUuid(`${seedPrefix}:${subjectId || ''}:${seed}`);

    let touchesTarget = false;
    for (const m of members) {
      assignedMap.set(m.refId, cid);
      if (targetRefSet.has(m.refId)) touchesTarget = true;
    }
    if (touchesTarget) touchedCount += 1;
  }

  return { assignedMap, touchedCount };
}

function buildClusterUpdates(allMetas, assignedDedupe, assignedVariant, targetRefSet) {
  const updates = [];
  for (const m of allMetas) {
    const nextDedupe = assignedDedupe.get(m.refId) || null;
    const nextVariant = assignedVariant.get(m.refId) || null;
    const isTarget = targetRefSet.has(m.refId);
    const changed =
      nextDedupe !== m.dedupe_cluster_id ||
      nextVariant !== m.variant_cluster_id ||
      m.q?.canonical_hash !== m.canonical_hash ||
      m.q?.math_skeleton_hash !== m.math_skeleton_hash;

    if (!isTarget && !changed) continue;
    if (!m.q?.id && !m.q?.question_key) continue;

    updates.push({
      id: m.q?.id || null,
      question_key: m.q?.question_key || null,
      canonical_hash: m.canonical_hash,
      math_skeleton_hash: m.math_skeleton_hash,
      dedupe_cluster_id: nextDedupe,
      variant_cluster_id: nextVariant,
    });
  }
  return updates;
}

/**
 * Tầng 2B: Gom trùng cục bộ + gọi AI (/api/convert mode='dedupe_verify') theo lô 25 cặp,
 * gán UUID cụm tất định (`dedupe_cluster_id`, `variant_cluster_id`) và trả mảng `updates`
 * sẵn sàng gọi `admin_update_system_bank_dedupe_clusters`.
 * Tự động hạ cấp an toàn về Tầng 1 cục bộ nếu AI lỗi/mất mạng.
 */
export async function runAdminAiDedupeCluster({
  sb = null,
  subjectId = null,
  subjectName = '',
  targetQuestions = [],
  existingQuestions = [],
  signal = null,
} = {}) {
  const safeTarget = Array.isArray(targetQuestions) ? targetQuestions : [];
  const safeExisting = Array.isArray(existingQuestions) ? existingQuestions : [];

  if (safeTarget.length === 0) {
    return {
      clustersAssigned: 0,
      variantsAssigned: 0,
      pairsChecked: 0,
      updates: [],
      warning: null,
    };
  }

  const { allMetas, targetRefSet } = buildMergedMetas(safeTarget, safeExisting);
  const { dedupeDsu, variantDsu } = seedInitialClusters(allMetas);

  const { pairs } = findDedupeCandidatePairs(safeTarget, safeExisting, { maxPairs: DEFAULT_MAX_PAIRS });
  const { pairsChecked, warning } = await verifyCandidatePairsWithAi({
    sb,
    subjectName,
    pairs,
    dedupeDsu,
    variantDsu,
    signal,
  });

  const dedupeGroups = groupMetasByRoot(allMetas, dedupeDsu);
  const variantGroups = groupMetasByRoot(allMetas, variantDsu);

  const { assignedMap: assignedDedupe, touchedCount: clustersAssigned } = assignClusterIds(dedupeGroups, {
    existingField: 'dedupe_cluster_id',
    seedPrefix: 'kv-dedupe',
    subjectId,
    targetRefSet,
    useSkeleton: false,
  });

  const { assignedMap: assignedVariant, touchedCount: variantsAssigned } = assignClusterIds(variantGroups, {
    existingField: 'variant_cluster_id',
    seedPrefix: 'kv-variant',
    subjectId,
    targetRefSet,
    useSkeleton: true,
  });

  const updates = buildClusterUpdates(allMetas, assignedDedupe, assignedVariant, targetRefSet);

  return {
    clustersAssigned,
    variantsAssigned,
    pairsChecked,
    updates,
    warning,
  };
}
