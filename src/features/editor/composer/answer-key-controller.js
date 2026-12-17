// src/features/editor/composer/answer-key-controller.js — Quản lý nhập tệp đáp án riêng, đổi mã đề, hoàn tác & banner ghép đáp án dùng chung.
import { parseAnswerKeyInput, mergeAnswerKeyIntoQuestions } from '../../upload/answer-key-parser.js';
import { computeQuizDiagnostics } from '../../upload/structure-scanner.js';
import { createSlidingTabs } from '../../../ui/select.js';
import { h, clearEl } from '../../../ui/dom.js';
import { showToast } from '../../../ui/toast.js';
import { cloneQuestionsSnapshot } from './import-diagnostics.js';

const bannerTabsMap = new WeakMap();

function disposeBannerTabs(host) {
  const prev = host ? bannerTabsMap.get(host) : null;
  if (prev) {
    prev.destroy?.();
    bannerTabsMap.delete(host);
  }
}

export function renderAnswerMergeBanner(
  host,
  {
    variant = 'composer',
    hidden = false,
    parsed = null,
    stats = null,
    fileName = '',
    totalQuestions = 0,
    hasSnapshot = false,
    onSwitchCode = null,
    onUndo = null,
  } = {}
) {
  if (!host) return;
  disposeBannerTabs(host);
  clearEl(host);
  if (hidden || !parsed || (variant === 'sysbank' && !stats)) {
    host.hidden = true;
    return;
  }

  const codes = Array.isArray(parsed.codes) ? parsed.codes : [];
  const selectedCode = parsed.selectedCode || null;
  const displayFile = fileName || 'tệp đáp án';

  if (variant === 'sysbank') {
    const parts = [
      `Khớp ${stats.matchedCount}/${totalQuestions} câu`,
      stats.explainsAddedCount > 0 ? `thêm ${stats.explainsAddedCount} lời giải` : '',
      stats.missingAfterCount > 0 ? `còn ${stats.missingAfterCount} câu thiếu đáp án` : 'đủ đáp án',
    ].filter(Boolean);

    const undoBtn = h(
      'button',
      { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => onUndo?.() },
      'Hoàn tác'
    );

    const banner = h(
      'div',
      { className: `kv-sysbank-merge-banner ${stats.missingAfterCount > 0 ? 'kv-banner-warn' : 'kv-banner-ok'}` },
      h(
        'div',
        { className: 'kv-q-head is-single-action' },
        h('span', { className: 'kv-sysbank-merge-summary' }, `Tệp đáp án "${displayFile}": ${parts.join(' · ')}.`),
        undoBtn
      )
    );

    if (codes.length > 1) {
      const codeTabs = createSlidingTabs({
        items: codes.map((code) => ({ key: code, label: `Mã ${code}` })),
        activeKey: selectedCode || codes[0],
        ariaLabel: 'Chọn mã đề',
        className: 'is-compact',
        onChange: (code) => onSwitchCode?.(code),
      });
      bannerTabsMap.set(host, codeTabs);
      banner.appendChild(
        h(
          'div',
          { className: 'kv-sysbank-code-pills' },
          h('span', { className: 'kv-app-meta', style: { margin: 0, color: 'inherit' } }, 'Mã đề:'),
          codeTabs.element
        )
      );
    }

    host.hidden = false;
    host.appendChild(banner);
    return;
  }

  const keyCount = Number(parsed.activeKey?.count ?? parsed.activeKey?.answers?.size ?? 0);
  let summaryText = '';
  if (stats) {
    const chunks = [`Đã ghép ${stats.matchedCount} câu`];
    if (stats.explainsAddedCount > 0) chunks.push(`+${stats.explainsAddedCount} lời giải`);
    chunks.push(stats.missingAfterCount > 0 ? `còn ${stats.missingAfterCount} câu thiếu đáp án` : 'đủ đáp án');
    summaryText = `Tệp đáp án "${displayFile}"${selectedCode ? ` (Mã đề ${selectedCode})` : ''}: ${chunks.join(' · ')}.`;
  } else {
    summaryText = `Đã nạp tệp đáp án "${displayFile}" (${keyCount} mục${selectedCode ? ` · Mã đề ${selectedCode}` : ''}). Hệ thống sẽ tự ghép khi nạp đề hoặc quét AI.`;
  }

  const undoBtn = h(
    'button',
    { type: 'button', className: 'kv-app-btn is-ghost is-sm', onClick: () => onUndo?.() },
    hasSnapshot ? 'Hoàn tác' : 'Gỡ tệp đáp án'
  );

  const banner = h(
    'div',
    { className: `kv-answer-merge-banner ${stats && stats.missingAfterCount === 0 ? 'is-complete' : 'is-partial'}` },
    h(
      'div',
      { className: 'kv-answer-merge-head' },
      h('span', { className: 'kv-answer-merge-text' }, summaryText),
      h('div', { className: 'kv-pill-row' }, undoBtn)
    )
  );

  if (codes.length > 1) {
    const codeTabs = createSlidingTabs({
      items: codes.map((code) => ({ key: code, label: `Mã đề ${code}` })),
      activeKey: selectedCode || codes[0],
      ariaLabel: 'Chọn mã đề',
      className: 'is-compact',
      onChange: (code) => onSwitchCode?.(code),
    });
    bannerTabsMap.set(host, codeTabs);
    banner.appendChild(
      h(
        'div',
        { className: 'kv-answer-code-row' },
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chọn mã đề:'),
        codeTabs.element
      )
    );
  }

  const warns = Array.isArray(parsed.warnings) ? parsed.warnings.filter(Boolean) : [];
  if (warns.length > 0) {
    const warnWrap = h('div', { className: 'kv-answer-merge-warns' });
    warns.slice(0, 2).forEach((w) => {
      warnWrap.appendChild(h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `• ${w}`));
    });
    banner.appendChild(warnWrap);
  }

  host.hidden = false;
  host.appendChild(banner);
}

/**
 * Bộ điều khiển ghép tệp đáp án riêng dùng chung cho trình soạn bài & Ngân hàng đề hệ thống.
 */
export function createAnswerKeyController({
  variant = 'composer',
  requireQuestionsFirst = false,
  state,
  getQuestions,
  setQuestions,
  isAllowed = () => true,
  isBannerHidden = () => false,
  getHost,
  onButtonLabelChange = null,
  onQuestionsUpdated = null,
  onWarnings = null,
}) {
  const syncLegacyState = (next) => {
    state.externalAnswerKeyResult = next.result;
    state.externalAnswerKeyFileName = next.fileName;
    state.externalAnswerKey = next.activeKey;
    state.externalExplainKey = next.activeKey;
    state.answerMergeSnapshot = next.snapshot;
    state.answerMergeStats = next.stats;
  };

  const getStore = () => ({
    result: state.externalAnswerKeyResult || null,
    fileName: state.externalAnswerKeyFileName || '',
    activeKey: state.externalAnswerKey || null,
    snapshot: state.answerMergeSnapshot || null,
    stats: state.answerMergeStats || null,
  });

  function renderBanner() {
    const store = getStore();
    const qs = getQuestions() || [];
    renderAnswerMergeBanner(getHost?.(), {
      variant,
      hidden: isBannerHidden(),
      parsed: store.result,
      stats: store.stats,
      fileName: store.fileName,
      totalQuestions: qs.length,
      hasSnapshot: Array.isArray(store.snapshot),
      onSwitchCode: (code) => switchCode(code),
      onUndo: () => clear({ restoreSnapshot: Array.isArray(store.snapshot) }),
    });
  }

  function applyToQuestions(baseQuestions, { takeSnapshot = false } = {}) {
    const store = getStore();
    if (!store.activeKey || !Array.isArray(baseQuestions) || !baseQuestions.length) {
      state.answerMergeStats = null;
      return baseQuestions;
    }
    const snapshot = takeSnapshot ? cloneQuestionsSnapshot(baseQuestions) : store.snapshot;
    const merged = mergeAnswerKeyIntoQuestions(cloneQuestionsSnapshot(baseQuestions), store.activeKey);
    const nextQuestions = Array.isArray(merged?.questions) ? merged.questions : baseQuestions;
    const missingAfter =
      typeof merged?.missingAfterCount === 'number'
        ? merged.missingAfterCount
        : computeQuizDiagnostics(nextQuestions).missingAnswerCount;

    const stats = {
      matchedCount: Number(merged?.matchedCount || 0),
      overwrittenCount: Number(merged?.overwrittenCount || 0),
      missingAfterCount: missingAfter,
      explainsAddedCount: Number(merged?.explainsAddedCount || 0),
      fileName: store.fileName,
      warnings: Array.isArray(store.result?.warnings) ? store.result.warnings : [],
    };
    syncLegacyState({ ...store, snapshot, stats });
    return nextQuestions;
  }

  function clear({ restoreSnapshot = false, silent = false } = {}) {
    const store = getStore();
    const hadSnapshot = Boolean(restoreSnapshot && Array.isArray(store.snapshot));
    if (hadSnapshot) {
      setQuestions(cloneQuestionsSnapshot(store.snapshot));
    }
    syncLegacyState({ result: null, fileName: '', activeKey: null, snapshot: null, stats: null });
    onButtonLabelChange?.('Nhập tệp đáp án riêng', '');
    renderBanner();
    if (hadSnapshot) {
      onQuestionsUpdated?.({ restored: true });
      if (!silent) {
        showToast(variant === 'sysbank' ? 'Đã hoàn tác ghép tệp đáp án.' : 'Đã hoàn tác ghép đáp án riêng.');
      }
    } else if (!silent) {
      showToast('Đã gỡ tệp đáp án riêng.');
    }
  }

  function resetSilent() {
    syncLegacyState({ result: null, fileName: '', activeKey: null, snapshot: null, stats: null });
    onButtonLabelChange?.('Nhập tệp đáp án riêng', '');
    renderBanner();
  }

  function switchCode(nextCode) {
    const store = getStore();
    const parsed = store.result;
    if (!parsed) return;
    const targetKey = (nextCode && parsed.byCode?.[nextCode]) || parsed.activeKey;
    if (!targetKey) return;
    parsed.selectedCode = nextCode || parsed.selectedCode || null;
    parsed.activeKey = targetKey;
    syncLegacyState({ ...store, result: parsed, activeKey: targetKey });

    const currentQs = getQuestions() || [];
    if (currentQs.length > 0) {
      const base = Array.isArray(store.snapshot)
        ? cloneQuestionsSnapshot(store.snapshot)
        : cloneQuestionsSnapshot(currentQs);
      if (!Array.isArray(store.snapshot)) {
        state.answerMergeSnapshot = cloneQuestionsSnapshot(base);
      }
      const nextQs = applyToQuestions(base, { takeSnapshot: false });
      setQuestions(nextQs);
      onQuestionsUpdated?.({ switchedCode: nextCode });
    }
    renderBanner();
    if (variant !== 'sysbank' && nextCode) {
      showToast(`Đã chuyển sang đáp án Mã đề ${nextCode}.`);
    }
  }

  async function handleUploadFile(file) {
    if (!file) return;
    if (!isAllowed()) {
      showToast('Chức năng nhập tệp đáp án riêng chỉ áp dụng cho mục Luyện tập.');
      return;
    }
    const existingQs = getQuestions() || [];
    if (requireQuestionsFirst && !existingQs.length) {
      showToast('Cần nạp tệp đề hoặc thêm câu hỏi trước khi ghép tệp đáp án.');
      return;
    }
    try {
      const parsed = await parseAnswerKeyInput({ file, standalone: true });
      const activeCount = Number(parsed?.activeKey?.count ?? parsed?.activeKey?.answers?.size ?? 0);
      if (!parsed || !parsed.matched || !parsed.activeKey || activeCount <= 0) {
        const warnNote = parsed?.warnings?.[0] ? ` (${parsed.warnings[0]})` : '';
        showToast(
          variant === 'sysbank'
            ? `Không nhận diện được đáp án trong tệp "${file.name}".`
            : `Không tìm thấy bảng hoặc danh sách đáp án trong tệp "${file.name}"${warnNote}. Kiểm tra lại định dạng tệp đáp án.`,
          4200
        );
        return;
      }

      const store = getStore();
      const hasPrevSnap = Array.isArray(store.snapshot);
      syncLegacyState({
        result: parsed,
        fileName: file.name,
        activeKey: parsed.activeKey,
        snapshot: hasPrevSnap ? store.snapshot : null,
        stats: null,
      });
      onButtonLabelChange?.(`Đáp án: ${file.name}`, file.name);

      if (existingQs.length > 0) {
        const baseQs = hasPrevSnap ? cloneQuestionsSnapshot(store.snapshot) : cloneQuestionsSnapshot(existingQs);
        const nextQs = applyToQuestions(baseQs, { takeSnapshot: !hasPrevSnap });
        setQuestions(nextQs);
        onQuestionsUpdated?.({ merged: true });
        if (Array.isArray(parsed.warnings) && parsed.warnings.length > 0) {
          onWarnings?.(parsed.warnings);
        }
        renderBanner();
        const st = state.answerMergeStats;
        showToast(
          variant === 'sysbank'
            ? `Đã ghép đáp án cho ${st?.matchedCount || 0}/${nextQs.length} câu.`
            : `Đã ghép đáp án cho ${st?.matchedCount || 0} câu từ "${file.name}"${st?.missingAfterCount ? ` (còn ${st.missingAfterCount} câu thiếu đáp án)` : ' (đủ 100% đáp án)'}.`,
          3800
        );
      } else {
        renderBanner();
        showToast(
          `Đã nạp tệp đáp án "${file.name}" (${activeCount} mục). Nạp tiếp tệp đề để tự động ghép đáp án.`,
          4000
        );
      }
    } catch (err) {
      showToast(err?.message || 'Không đọc được tệp đáp án.');
    }
  }

  return {
    renderBanner,
    applyToQuestions,
    switchCode,
    clear,
    resetSilent,
    handleUploadFile,
    hasActiveKey: () => Boolean(state.externalAnswerKey),
  };
}
