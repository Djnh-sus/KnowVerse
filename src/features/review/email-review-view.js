// src/features/review/email-review-view.js — Màn xem trước và duyệt bài từ liên kết email một lần (?review_token=...).
import { translateError } from '../../app/errors.js';
import { renderDoc } from '../editor/doc.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openOverlay, openConfirmDialog, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const KIND_VI = {
  knowledge: 'Kiến thức',
  quiz: 'Bộ đề',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

const SCOPE_VI = {
  public: 'Cộng đồng',
  school: 'Trường',
  class: 'Lớp',
};

function renderQuestionsPreview(container, questions) {
  const letters = ['A', 'B', 'C', 'D', 'E', 'F'];
  const tfLetters = ['a', 'b', 'c', 'd'];

  if (!questions.length) {
    container.appendChild(renderStateBox('empty', 'Bộ đề chưa có câu hỏi nào.'));
    return;
  }

  questions.forEach((q, idx) => {
    const isInvalid = q.valid === false;
    const card = h('div', { className: `kv-q-card${isInvalid ? ' is-invalid' : ''}` });
    card.appendChild(
      h(
        'div',
        { className: 'kv-q-head' },
        h('span', { className: 'kv-chip' }, `Câu ${idx + 1} · ${String(q.qtype || '').toUpperCase()}`),
        isInvalid
          ? h('span', { className: 'kv-review-pill is-bad' }, 'Câu chưa hợp lệ')
          : h('span', { className: 'kv-review-pill is-ok' }, 'Hợp lệ')
      )
    );

    const stemBox = h('div', null);
    renderDoc(q.content, stemBox, { sb: window.KV_SB });
    card.appendChild(stemBox);

    if (q.qtype === 'mcq') {
      const opts = Array.isArray(q.options) ? q.options : [];
      const ansIdx = q.answer?.index;
      const optList = h('div', { className: 'kv-q-options' });
      opts.forEach((o, oIdx) => {
        const isCorrect = ansIdx === oIdx;
        const row = h('div', { className: `kv-q-opt-static${isCorrect ? ' is-correct' : ''}` });
        row.appendChild(h('strong', null, `${letters[oIdx] || oIdx + 1}.`));
        const body = h('div', null);
        if (typeof o === 'string') body.textContent = o;
        else renderDoc(o, body, { sb: window.KV_SB });
        row.appendChild(body);
        optList.appendChild(row);
      });
      card.appendChild(optList);
    } else if (q.qtype === 'tf') {
      const opts = Array.isArray(q.options) ? q.options : [];
      const vals = Array.isArray(q.answer?.values) ? q.answer.values : [];
      const optList = h('div', { className: 'kv-q-options' });
      opts.forEach((o, oIdx) => {
        const row = h('div', { className: 'kv-q-opt-static' });
        row.appendChild(h('strong', null, `${tfLetters[oIdx] || oIdx + 1})`));
        const body = h('div', { style: { flex: 1 } });
        if (typeof o === 'string') body.textContent = o;
        else renderDoc(o, body, { sb: window.KV_SB });
        row.append(body, h('span', { className: 'kv-chip' }, vals[oIdx] ? 'Đúng' : 'Sai'));
        optList.appendChild(row);
      });
      card.appendChild(optList);
    } else {
      const accepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted : [];
      card.appendChild(
        h('p', { className: 'kv-app-meta', style: { margin: '4px 0 0' } }, `Đáp án chấp nhận: ${accepted.join(' | ') || 'Chưa có'}`)
      );
    }

    if (q.explain) {
      const exBox = h('div', { className: 'kv-app-card', style: { marginTop: '6px' } });
      exBox.appendChild(h('p', { className: 'kv-app-label', style: { marginBottom: '4px' } }, 'Lời giải'));
      const exBody = h('div', null);
      renderDoc(q.explain, exBody, { sb: window.KV_SB });
      exBox.appendChild(exBody);
      card.appendChild(exBox);
    }

    container.appendChild(card);
  });
}

async function callEmailReviewApi(payload) {
  const res = await fetch('/api/email-review', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.code = data?.error || String(res.status);
    throw err;
  }
  return data;
}

export function openEmailReviewByToken(rawToken) {
  const token = String(rawToken || '').trim();
  if (!token) return;

  openOverlay({
    id: 'kvEmailReviewOverlay',
    title: 'Duyệt bài từ email',
    subtitle: 'Liên kết duyệt nhanh dùng một lần',
    size: 'detail',
    renderBody(body, modal) {
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const contentHost = h('div', { className: 'kv-app-stack' });
      const footerHost = h('div', { className: 'kv-review-footer', hidden: true });
      scrollWrap.appendChild(contentHost);
      body.append(scrollWrap, footerHost);

      let lenisCtrl = null;
      modal.onCleanup(() => lenisCtrl?.destroy?.());

      contentHost.appendChild(renderStateBox('loading', 'Đang tải nội dung bài cần duyệt...'));

      (async () => {
        try {
          const data = await callEmailReviewApi({ action: 'preview', token });
          const rev = data.revision;
          const questions = Array.isArray(data.questions) ? data.questions : [];

          modal.setTitle(
            rev.title || 'Bài đóng góp',
            [
              KIND_VI[rev.kind] || rev.kind,
              SCOPE_VI[rev.scope] || 'Cộng đồng',
              rev.subject_name ? `Khối ${rev.grade_id || ''} · ${rev.subject_name}` : '',
              rev.lesson_title || '',
              `Tác giả: ${rev.author_name || 'Ẩn danh'}`,
              rev.submitted_at ? formatDateTime(rev.submitted_at) : '',
            ]
              .filter(Boolean)
              .join(' · ')
          );

          const bannerNodes = [];
          if (rev.status !== 'pending') {
            bannerNodes.push(
              h(
                'div',
                { className: 'kv-banner-ok' },
                rev.status === 'approved'
                  ? 'Bài này đã được duyệt trước đó.'
                  : rev.status === 'rejected'
                    ? 'Bài này đã bị từ chối trước đó.'
                    : 'Bài này không còn ở trạng thái chờ duyệt.'
              )
            );
          }

          if (rev.has_errors) {
            const errs = (rev.validation || [])
              .filter((v) => v?.severity === 'error')
              .map((v) => v.message)
              .filter(Boolean);
            bannerNodes.push(
              h(
                'div',
                { className: 'kv-banner-err' },
                errs.length
                  ? `Bài có lỗi kiểm tra: ${errs.join(' · ')}`
                  : 'Bài có cảnh báo lỗi, bạn nên kiểm tra kỹ trước khi duyệt.'
              )
            );
          }

          await swapLoadingToContent(contentHost, () => {
            bannerNodes.forEach((b) => contentHost.appendChild(b));
            if (rev.kind === 'quiz') {
              renderQuestionsPreview(contentHost, questions);
            } else {
              const artBox = h('div', { className: 'kv-reader-article' });
              renderDoc(rev.body, artBox, { kind: rev.kind, sb: window.KV_SB });
              contentHost.appendChild(artBox);
            }
          });

          if (rev.status === 'pending') {
            const approveBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-primary',
                onClick: async () => {
                  approveBtn.disabled = true;
                  rejectBtn.disabled = true;
                  try {
                    await callEmailReviewApi({ action: 'review', token, approve: true, note: '' });
                    showToast('Đã duyệt bài thành công.');
                    modal.close();
                  } catch (err) {
                    showToast(translateError(err));
                    approveBtn.disabled = false;
                    rejectBtn.disabled = false;
                  }
                },
              },
              'Duyệt bài'
            );

            const rejectBtn = h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-danger',
                onClick: () => {
                  openConfirmDialog({
                    title: 'Từ chối bài đóng góp',
                    message: `Nhập lý do để tác giả "${rev.author_name || 'Thành viên'}" chỉnh sửa lại:`,
                    confirmText: 'Xác nhận từ chối',
                    danger: true,
                    inputLabel: 'Lý do từ chối (bắt buộc)',
                    inputPlaceholder: 'Ví dụ: Sai công thức câu 2, thiếu giải thích...',
                    inputRequired: true,
                    onConfirm: async (note) => {
                      try {
                        await callEmailReviewApi({ action: 'review', token, approve: false, note });
                        showToast('Đã từ chối bài và gửi lý do cho tác giả.');
                        modal.close();
                        return true;
                      } catch (err) {
                        showToast(translateError(err));
                        return false;
                      }
                    },
                  });
                },
              },
              'Từ chối'
            );

            footerHost.hidden = false;
            footerHost.append(
              h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Quyết định duyệt sẽ gửi thông báo ngay cho tác giả.'),
              h('div', { className: 'kv-pill-row' }, rejectBtn, approveBtn)
            );
          }

          lenisCtrl = attachScopedLenis(scrollWrap, contentHost);
        } catch (err) {
          clearEl(contentHost);
          contentHost.appendChild(
            renderStateBox('error', translateError(err, 'Không mở được liên kết duyệt bài này.'))
          );
        }
      })();
    },
  });
}
