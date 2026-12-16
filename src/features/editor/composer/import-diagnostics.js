// src/features/editor/composer/import-diagnostics.js — Chuẩn hóa cảnh báo nhập tệp, snapshot câu hỏi và dải chẩn đoán chung.
import { computeQuizDiagnostics, shouldRecommendAiScan } from '../../upload/structure-scanner.js';
import { h, clearEl } from '../../../ui/dom.js';

export function cloneQuestionsSnapshot(questions) {
  const list = Array.isArray(questions) ? questions : [];
  try {
    if (typeof structuredClone === 'function') return structuredClone(list);
  } catch {
    // Fallback sang JSON clone bên dưới
  }
  try {
    return JSON.parse(JSON.stringify(list));
  } catch {
    return list.map((q) => ({ ...q }));
  }
}

function getMathTypeWarningKey(entry) {
  if (typeof entry === 'string') return `s:${entry.trim()}`;
  const idPart = entry.key ?? entry.id ?? entry.rId ?? entry.index ?? '';
  const msgPart = entry.message ?? entry.reason ?? entry.label ?? '';
  let jsonPart = '';
  try {
    jsonPart = JSON.stringify(entry);
  } catch {
    jsonPart = String(msgPart);
  }
  return `o:${idPart}|${msgPart}|${jsonPart}`;
}

function formatMathTypeWarningText(entry) {
  if (!entry) return '';
  if (typeof entry === 'string') return entry.trim();
  return String(entry.message || entry.reason || entry.label || '').trim();
}

/**
 * Chuẩn hóa cảnh báo MathType và giữ thuật toán đếm chống lặp đa nguồn (multiset max):
 * - Giữ nguyên số lần xuất hiện thực sự của cảnh báo trùng nhau trong cùng 1 nguồn.
 * - Không đếm gấp đôi khi nguồn thứ cấp lặp lại cảnh báo đã có từ nguồn sơ cấp.
 */
export function normalizeMathTypeWarnings(raw, extraSources = []) {
  const sources = [];
  let maxNumericCount = 0;

  const pushSource = (src) => {
    if (!src) return;
    if (typeof src === 'number' && Number.isFinite(src) && src > 0) {
      maxNumericCount = Math.max(maxNumericCount, Math.trunc(src));
      return;
    }
    if (Array.isArray(src) && src.length > 0) {
      sources.push(src);
    }
  };

  pushSource(raw);
  for (const src of Array.isArray(extraSources) ? extraSources : []) {
    pushSource(src);
  }

  const dedupedEntries = [];
  const globalKeyCount = new Map();
  for (const src of sources) {
    const localCount = new Map();
    for (const entry of src) {
      if (!entry) continue;
      const key = getMathTypeWarningKey(entry);
      const seenLocal = (localCount.get(key) || 0) + 1;
      localCount.set(key, seenLocal);
      if (seenLocal > (globalKeyCount.get(key) || 0)) {
        globalKeyCount.set(key, seenLocal);
        dedupedEntries.push(entry);
      }
    }
  }

  const items = [];
  const seenText = new Set();
  for (const entry of dedupedEntries) {
    const text = formatMathTypeWarningText(entry);
    if (text && !seenText.has(text)) {
      seenText.add(text);
      items.push(text);
    }
  }

  const count = Math.max(maxNumericCount, dedupedEntries.length);
  return { count, items, entries: dedupedEntries };
}

export function extractImportDiagnostics(primary, secondary = null) {
  const skippedPrimary = Number(primary?.skippedEssayCount ?? primary?.diagnostics?.skippedEssayCount ?? 0) || 0;
  const skippedSecondary = Number(secondary?.skippedEssayCount ?? secondary?.diagnostics?.skippedEssayCount ?? 0) || 0;
  const skippedEssayCount = Math.max(0, Math.trunc(skippedSecondary > 0 ? skippedSecondary : skippedPrimary));

  const mt = normalizeMathTypeWarnings(primary?.diagnostics?.mathtypeWarnings, [
    primary?.mathtypeWarnings,
    secondary?.diagnostics?.mathtypeWarnings,
    secondary?.mathtypeWarnings,
  ]);

  const extraWarnings = [];
  const rawExtra = Array.isArray(primary?.warnings) ? primary.warnings : [];
  for (const w of rawExtra.slice(0, 2)) {
    if (typeof w === 'string' && w.trim()) extraWarnings.push(w.trim());
  }

  return {
    skippedEssayCount,
    mathtypeWarnings: mt.count > 0 ? (mt.entries.length ? mt.entries : mt.count) : [],
    extraWarnings,
  };
}

export function renderImportNoticeBanner(
  host,
  { diagnostics = null, selectedKind = 'quiz', hidden = false, extraNotices = [], variant = 'composer' } = {}
) {
  if (!host) return;
  clearEl(host);
  if (hidden) {
    host.hidden = true;
    return;
  }

  const diag = diagnostics || { skippedEssayCount: 0, mathtypeWarnings: [], extraWarnings: [] };
  const skippedEssayCount = Number(diag.skippedEssayCount) || 0;
  const mt = normalizeMathTypeWarnings(diag.mathtypeWarnings);
  const warningsList = [
    ...(Array.isArray(diag.extraWarnings) ? diag.extraWarnings : []),
    ...(Array.isArray(extraNotices) ? extraNotices : []),
  ].filter((m) => typeof m === 'string' && m.trim());

  if (skippedEssayCount <= 0 && mt.count <= 0 && warningsList.length === 0) {
    host.hidden = true;
    return;
  }

  const box = h('div', {
    className: 'kv-banner-warn kv-app-stack',
    style: variant === 'sysbank' ? { gap: '4px' } : undefined,
  });

  if (skippedEssayCount > 0 && selectedKind === 'quiz') {
    const essayText =
      variant === 'sysbank'
        ? `• Đã tự động bỏ qua ${skippedEssayCount} câu tự luận.`
        : `• Đã bỏ qua ${skippedEssayCount} câu tự luận trong tệp (chỉ nhận trắc nghiệm, Đúng/Sai và trả lời ngắn).`;
    box.appendChild(h('span', null, essayText));
  }

  if (mt.count > 0) {
    if (variant === 'sysbank') {
      const sampleText = mt.items.slice(0, 2).join('; ');
      box.appendChild(
        h(
          'span',
          null,
          sampleText
            ? `• Có ${mt.count} công thức MathType cần kiểm tra lại (${sampleText}).`
            : `• Có ${mt.count} công thức MathType chưa giải mã hết, kiểm tra lại trước khi lưu.`
        )
      );
    } else {
      box.appendChild(
        h(
          'span',
          null,
          `• Có ${mt.count} công thức MathType chưa giải mã trọn vẹn — kiểm tra lại các chỗ có mốc [Công thức cần kiểm tra] hoặc chạy Quét sâu AI.`
        )
      );
      mt.items.slice(0, 3).forEach((msg) => {
        box.appendChild(h('span', { className: 'kv-app-meta', style: { margin: '0 0 0 12px' } }, `– ${msg}`));
      });
      if (mt.items.length > 3) {
        box.appendChild(
          h(
            'span',
            { className: 'kv-app-meta', style: { margin: '0 0 0 12px' } },
            `… và ${mt.items.length - 3} công thức khác cần rà lại.`
          )
        );
      }
    }
  }

  warningsList.forEach((msg) => {
    box.appendChild(h('span', null, `• ${msg.trim()}`));
  });

  if (!box.childNodes.length) {
    host.hidden = true;
    return;
  }
  host.hidden = false;
  host.appendChild(box);
}

export function renderScanDiagStrip(
  host,
  {
    questions = [],
    rawText = '',
    hidden = false,
    variant = 'composer',
    externalAnswerKeyFileName = '',
    uploadedRawItemsCount = 0,
    hasAiInputSource = false,
    onPickAnswerKey = null,
    onRunAiScan = null,
  } = {}
) {
  if (!host) return;
  clearEl(host);
  const qs = Array.isArray(questions) ? questions : [];
  if (hidden || !qs.length) {
    host.hidden = true;
    return;
  }

  const diag = computeQuizDiagnostics(qs);
  const parts =
    variant === 'sysbank'
      ? [
          `${diag.total} câu`,
          diag.mcq ? `${diag.mcq} NLC` : '',
          diag.tf ? `${diag.tf} Đ/S` : '',
          diag.short ? `${diag.short} TLN` : '',
          diag.missingAnswerCount > 0 ? `${diag.missingAnswerCount} câu thiếu đáp án` : 'Đủ đáp án',
        ].filter(Boolean)
      : [
          `${diag.total} câu`,
          diag.mcq ? `${diag.mcq} TN` : '',
          diag.tf ? `${diag.tf} Đ/S` : '',
          diag.short ? `${diag.short} ngắn` : '',
          diag.missingAnswerCount ? `${diag.missingAnswerCount} câu cần sửa/thiếu đáp án` : 'Đủ đáp án',
        ].filter(Boolean);

  host.hidden = false;
  host.appendChild(
    h(
      'span',
      {
        className: variant === 'sysbank' ? 'kv-app-meta kv-sysbank-stat-line' : 'kv-app-meta',
        style: { margin: 0 },
      },
      `Nhận diện: ${parts.join(' · ')}`
    )
  );

  if (variant === 'sysbank') {
    if (diag.missingAnswerCount > 0 && typeof onPickAnswerKey === 'function') {
      host.appendChild(
        h(
          'button',
          { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => onPickAnswerKey() },
          'Nhập tệp đáp án riêng'
        )
      );
    }
    return;
  }

  const rec = shouldRecommendAiScan({ questions: qs, diagnostics: diag }, rawText, 'quiz');
  const needsRepair = diag.missingAnswerCount > 0 || diag.oversizedOptionCount > 0 || rec.recommended;
  const actionsRow = h('div', { className: 'kv-pill-row' });

  if (diag.missingAnswerCount > 0 && typeof onPickAnswerKey === 'function') {
    actionsRow.appendChild(
      h(
        'button',
        { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => onPickAnswerKey() },
        externalAnswerKeyFileName ? 'Đổi tệp đáp án riêng' : 'Nhập tệp đáp án riêng'
      )
    );
  }

  if (needsRepair && hasAiInputSource && typeof onRunAiScan === 'function') {
    const btnLabel =
      diag.missingAnswerCount > 0 && uploadedRawItemsCount > 0
        ? `AI kiểm và sửa ${diag.missingAnswerCount} câu thiếu đáp án`
        : 'Quét nhanh bằng AI';
    actionsRow.appendChild(
      h(
        'button',
        { type: 'button', className: 'kv-app-btn is-primary is-sm', onClick: () => onRunAiScan() },
        btnLabel
      )
    );
  }

  if (actionsRow.childNodes.length > 0) {
    host.appendChild(actionsRow);
  }
}
