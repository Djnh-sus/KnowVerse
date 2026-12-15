// src/features/classroom/class-post-question-analysis.js — Phân tích độ khó câu hỏi & phương án nhiễu chọn nhiều nhất (xếp câu sai nhiều lên đầu).
import { h, clearEl, renderStateBox } from '../../ui/dom.js';

const QTYPE_LABEL = {
  mcq: 'Nhiều lựa chọn',
  tf: 'Đúng / Sai',
  short: 'Trả lời ngắn',
};

function buildDistractorLine(dist) {
  if (!dist || typeof dist !== 'object') return null;

  let head = '';
  let detail = '';
  if (dist.kind === 'mcq') {
    head = `Phương án nhiễu chọn nhiều nhất: Đáp án ${dist.option_letter || '?'}`;
    const body = dist.label ? `"${dist.label}"` : '';
    const pct = `${dist.picked_count || 0} lượt (${dist.picked_rate ?? 0}% toàn lớp${dist.wrong_share != null ? `, ${dist.wrong_share}% lượt sai` : ''})`;
    detail = [body, pct].filter(Boolean).join(' · ');
  } else if (dist.kind === 'tf') {
    head = `Ý sai nhiều nhất: Ý ${dist.statement_letter || '?'})`;
    const body = dist.label ? `"${dist.label}"` : '';
    const pct = `sai ${dist.picked_count || 0} lượt (${dist.picked_rate ?? 0}%)`;
    detail = [body, pct].filter(Boolean).join(' · ');
  } else if (dist.kind === 'short') {
    head = 'Đáp án sai nhập nhiều nhất';
    detail = `"${dist.text || ''}" · ${dist.picked_count || 0} lượt (${dist.picked_rate ?? 0}%)`;
  } else {
    return null;
  }

  return h(
    'div',
    { className: 'kv-distractor-box' },
    h('span', { className: 'kv-distractor-lbl' }, head),
    h('span', { className: 'kv-distractor-val' }, detail)
  );
}

function buildQuestionAnalysisCard(item, rankIdx) {
  const wrongPct = Math.max(0, Math.min(100, Number(item.wrong_rate) || 0));
  const correctPct = Math.max(0, Math.min(100, Number(item.correct_rate) || 0));
  const severity = wrongPct >= 60 ? 'is-bad' : wrongPct >= 35 ? 'is-warn' : 'is-ok';

  return h(
    'div',
    { className: 'kv-app-card kv-app-stack kv-qa-card' },
    h(
      'div',
      { className: 'kv-q-head is-multi-action is-align-top' },
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: 'kv-chip' }, `Câu ${item.position || rankIdx + 1}`),
        h('span', { className: 'kv-chip' }, QTYPE_LABEL[item.qtype] || 'Trắc nghiệm'),
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, `${item.answers_count || 0} lượt trả lời`)
      ),
      h(
        'div',
        { className: 'kv-pill-row' },
        h('span', { className: `kv-review-pill ${severity}` }, `Sai ${wrongPct}%`),
        h('span', { className: 'kv-chip' }, `Đúng ${correctPct}%`)
      )
    ),
    h('p', { className: 'kv-app-desc', style: { margin: 0, color: 'var(--text)' } }, item.preview || '(Câu hỏi hình ảnh hoặc công thức)'),
    h(
      'div',
      { className: `kv-qa-bar-track${correctPct === 0 ? ' is-zero' : ''}`, 'aria-label': `Tỉ lệ đúng ${correctPct}%` },
      h('div', { className: 'kv-qa-bar-ok', style: { width: `${correctPct}%` } })
    ),
    buildDistractorLine(item.top_distractor)
  );
}

/**
 * Hiển thị danh sách phân tích câu hỏi xếp từ câu sai nhiều nhất lên đầu.
 * @param {HTMLElement} host
 * @param {Array<object>} items
 */
export function renderQuestionAnalysisList(host, items) {
  clearEl(host);
  const list = Array.isArray(items) ? items : [];
  if (!list.length) {
    host.appendChild(
      renderStateBox('empty', 'Chưa có lượt làm bài để phân tích độ khó câu hỏi.', { inline: true })
    );
    return;
  }

  host.appendChild(
    h(
      'p',
      { className: 'kv-app-meta', style: { margin: '0 0 2px' } },
      'Xếp từ câu có tỉ lệ sai cao nhất để nhận diện phần kiến thức lớp hay nhầm.'
    )
  );

  list.forEach((item, idx) => {
    host.appendChild(buildQuestionAnalysisCard(item, idx));
  });
}
