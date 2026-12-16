// src/features/editor/composer/ai-progress-bar.js — Widget thanh tiến độ AI phân đoạn (.kv-ai-seg-track) dùng chung.
import { h } from '../../../ui/dom.js';

export function createAiProgressBar() {
  const lblEl = h('span', { className: 'kv-app-meta kv-ai-progress-lbl' }, '');
  const countEl = h('span', { className: 'kv-app-meta kv-ai-progress-count' }, '');
  const trackEl = h('div', {
    className: 'kv-ai-seg-track',
    role: 'progressbar',
    'aria-valuemin': '0',
    'aria-valuemax': '1',
    'aria-valuenow': '0',
  });
  const wrapEl = h(
    'div',
    { className: 'kv-app-stack kv-ai-progress-wrap', hidden: true },
    h('div', { className: 'kv-ai-progress-head' }, lblEl, countEl),
    trackEl
  );

  let segs = [];
  let doneCount = 0;

  function show() {
    wrapEl.hidden = false;
  }

  function reset() {
    wrapEl.hidden = true;
    lblEl.textContent = '';
    countEl.textContent = '';
    trackEl.replaceChildren();
    trackEl.setAttribute('aria-valuemax', '1');
    trackEl.setAttribute('aria-valuenow', '0');
    segs = [];
    doneCount = 0;
  }

  function update(label, cur, total, meta = null) {
    wrapEl.hidden = false;
    const safeTotal = Math.max(1, Number(meta?.total || total || 1));
    if (segs.length !== safeTotal) {
      trackEl.replaceChildren();
      segs = [];
      doneCount = 0;
      for (let idx = 0; idx < safeTotal; idx += 1) {
        const seg = h('span', { className: 'kv-ai-seg is-pending', 'aria-hidden': 'true' });
        segs.push(seg);
        trackEl.appendChild(seg);
      }
      trackEl.setAttribute('aria-valuemax', String(safeTotal));
    }

    const segIdx = Number.isInteger(meta?.index)
      ? Math.max(0, Math.min(safeTotal - 1, meta.index))
      : Math.max(0, Math.min(safeTotal - 1, Number(cur || 1) - 1));
    const status = meta?.status === 'done' || meta?.status === 'error' ? meta.status : 'active';
    const seg = segs[segIdx];
    if (seg) {
      const wasDone = seg.classList.contains('is-done');
      seg.classList.remove('is-pending', 'is-active', 'is-done', 'is-error');
      seg.classList.add(`is-${status}`);
      if (status === 'done' && !wasDone) doneCount += 1;
    }

    if (status === 'active' || !lblEl.textContent) {
      lblEl.textContent = label;
    }
    countEl.textContent = safeTotal > 1 ? `${doneCount}/${safeTotal}` : '';
    trackEl.setAttribute('aria-valuenow', String(doneCount));
    trackEl.setAttribute('aria-label', lblEl.textContent || 'Tiến độ xử lý AI');
  }

  return {
    element: wrapEl,
    show,
    reset,
    update,
    getSegmentCount: () => segs.length,
  };
}
