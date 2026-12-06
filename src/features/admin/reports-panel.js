// src/features/admin/reports-panel.js — Danh sách & xử lý báo lỗi câu hỏi / bài viết dùng chung cho Admin, Trường và Lớp (06d).
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { getMe } from '../../app/session.js';
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const STATUS_DEFS = [
  { key: 'open', label: 'Đang chờ' },
  { key: 'resolved', label: 'Đã xử lý' },
  { key: 'dismissed', label: 'Bỏ qua' },
];

const SCOPE_VI = {
  public: 'Chung',
  school: 'Trường',
  class: 'Lớp',
};

const KIND_VI = {
  knowledge: 'Lý thuyết',
  quiz: 'Bộ đề',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

export function renderReportsPanel(container, { schoolId = null, classId = null } = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  clearEl(container);
  if (!sb || !me) {
    container.appendChild(renderStateBox('error', 'Bạn cần đăng nhập để xem báo lỗi.'));
    return () => {};
  }

  let repStatus = 'open';
  let seq = 0;

  const statusTabs = createSlidingTabs({
    items: STATUS_DEFS,
    activeKey: repStatus,
    ariaLabel: 'Trạng thái báo lỗi',
    onChange: (key) => {
      repStatus = key;
      loadReports();
    },
  });
  const listHost = h('div', { className: 'kv-app-stack' });
  container.append(h('div', null, statusTabs.element), listHost);

  async function fetchReportsRows() {
    const rpcRes = await sb.rpc('list_reports', {
      p_status: repStatus,
      p_school: schoolId || null,
      p_class: classId || null,
    });

    if (!rpcRes.error && Array.isArray(rpcRes.data)) {
      return { rows: rpcRes.data, usedRpc: true };
    }

    if (rpcRes.error && isMissingSchemaError(rpcRes.error)) {
      // Fallback trực tiếp bảng reports chỉ dành cho Admin khi 06d chưa chạy
      if (!schoolId && !classId && me.isAdmin) {
        const fb = await sb
          .from('reports')
          .select('id, reporter_id, contribution_id, question_id, reason, status, admin_note, created_at, handled_at')
          .eq('status', repStatus)
          .order('created_at', { ascending: false })
          .range(0, 49);
        if (fb.error) throw fb.error;
        return {
          usedRpc: false,
          rows: (fb.data || []).map((r) => ({
            report_id: r.id,
            status: r.status,
            reason: r.reason,
            created_at: r.created_at,
            handled_at: r.handled_at,
            admin_note: r.admin_note,
            reporter_id: r.reporter_id,
            reporter_name: null,
            question_id: r.question_id,
            question_preview: null,
            contribution_id: r.contribution_id,
            contribution_title: null,
            kind: null,
            lesson_id: null,
            lesson_title: null,
            subject_id: null,
            subject_name: null,
            scope: null,
            school_id: null,
            class_id: null,
          })),
        };
      }
      return { rows: [], usedRpc: false, needsMigration: true };
    }

    throw rpcRes.error;
  }

  async function runHandleReport({ reportId, status, note = null, hideQuestion = false, usedRpc = true }) {
    if (usedRpc) {
      const { error } = await sb.rpc('handle_report', {
        p_report: reportId,
        p_status: status,
        p_note: note,
        p_hide_question: hideQuestion,
      });
      if (error) throw error;
      return;
    }

    // Fallback khi 06d chưa chạy (chỉ Admin)
    const { error } = await sb
      .from('reports')
      .update({
        status,
        admin_note: note,
        handled_by: me.id,
        handled_at: new Date().toISOString(),
      })
      .eq('id', reportId);
    if (error) throw error;
  }

  async function loadReports() {
    const mySeq = ++seq;
    clearEl(listHost);
    listHost.appendChild(renderStateBox('loading', 'Đang tải danh sách báo lỗi...'));

    try {
      const { rows, usedRpc, needsMigration } = await fetchReportsRows();
      if (mySeq !== seq) return;
      if (needsMigration) {
        await swapLoadingToContent(listHost, () => {
          listHost.appendChild(
            renderStateBox('empty', 'Tính năng xem báo lỗi theo trường và lớp chưa bật trên máy chủ.')
          );
        });
        return;
      }

      if (!rows.length) {
        await swapLoadingToContent(listHost, () => {
          listHost.appendChild(renderStateBox('empty', 'Không có báo lỗi nào ở trạng thái này.'));
        });
        return;
      }

      await swapLoadingToContent(listHost, () => {
        rows.forEach((r) => {
          const reportId = r.report_id || r.id;

          const openStatusDialog = ({ title, confirmText, status, hideQuestion = false, danger = false }) => {
            openConfirmDialog({
              title,
              message: r.reason ? `Lý do báo lỗi: "${String(r.reason).slice(0, 140)}"` : 'Xác nhận cập nhật trạng thái báo lỗi này?',
              confirmText,
              danger,
              inputLabel: 'Ghi chú xử lý (tùy chọn)',
              inputPlaceholder: 'Nhập ghi chú nội bộ...',
              onConfirm: async (note) => {
                try {
                  const cleanNote = typeof note === 'string' && note.trim() ? note.trim() : null;
                  if (hideQuestion && !usedRpc && r.question_id) {
                    const { error: qErr } = await sb.from('questions').update({ hidden: true }).eq('id', r.question_id);
                    if (qErr) throw qErr;
                  }
                  await runHandleReport({
                    reportId,
                    status,
                    note: cleanNote,
                    hideQuestion: usedRpc ? hideQuestion : false,
                    usedRpc,
                  });
                  showToast(hideQuestion ? 'Đã ẩn câu hỏi lỗi và đánh dấu đã xử lý.' : 'Đã cập nhật báo lỗi.');
                  loadReports();
                  return true;
                } catch (err) {
                  showToast(translateError(err));
                  return false;
                }
              },
            });
          };

          const actions = h('div', { className: 'kv-pill-row' });

          if (repStatus === 'open') {
            if (r.question_id) {
              actions.appendChild(
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-danger is-sm',
                    onClick: () =>
                      openStatusDialog({
                        title: 'Ẩn câu hỏi lỗi?',
                        confirmText: 'Ẩn câu hỏi & Đã xử lý',
                        status: 'resolved',
                        hideQuestion: true,
                        danger: true,
                      }),
                  },
                  'Ẩn câu hỏi lỗi'
                )
              );
            }

            if (r.contribution_id) {
              actions.appendChild(
                h(
                  'button',
                  {
                    type: 'button',
                    className: 'kv-app-btn is-danger is-sm',
                    onClick: () => {
                      openConfirmDialog({
                        title: 'Ẩn bài viết bị báo lỗi?',
                        message: r.contribution_title
                          ? `Ẩn bài "${r.contribution_title}" và đánh dấu báo lỗi đã xử lý?`
                          : 'Ẩn bài viết bị báo lỗi này và đánh dấu đã xử lý?',
                        confirmText: 'Ẩn bài viết',
                        danger: true,
                        inputLabel: 'Ghi chú xử lý (tùy chọn)',
                        inputPlaceholder: 'Nhập ghi chú...',
                        onConfirm: async (note) => {
                          try {
                            const { error: sErr } = await sb.rpc('set_contribution_state', {
                              p_contribution: r.contribution_id,
                              p_state: 'hidden',
                            });
                            if (sErr) throw sErr;
                            const cleanNote = typeof note === 'string' && note.trim() ? note.trim() : 'Đã ẩn bài viết';
                            await runHandleReport({
                              reportId,
                              status: 'resolved',
                              note: cleanNote,
                              hideQuestion: false,
                              usedRpc,
                            });
                            showToast('Đã ẩn bài viết và cập nhật báo lỗi.');
                            loadReports();
                            return true;
                          } catch (err) {
                            showToast(translateError(err));
                            return false;
                          }
                        },
                      });
                    },
                  },
                  'Ẩn bài viết'
                )
              );
            }

            actions.append(
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-primary is-sm',
                  onClick: () =>
                    openStatusDialog({
                      title: 'Đánh dấu đã xử lý?',
                      confirmText: 'Đã xử lý',
                      status: 'resolved',
                    }),
                },
                'Đã xử lý'
              ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: () =>
                    openStatusDialog({
                      title: 'Bỏ qua báo lỗi này?',
                      confirmText: 'Bỏ qua',
                      status: 'dismissed',
                    }),
                },
                'Bỏ qua'
              )
            );
          } else if (r.question_id && usedRpc) {
            actions.appendChild(
              h(
                'button',
                {
                  type: 'button',
                  className: 'kv-app-btn is-ghost is-sm',
                  onClick: async () => {
                    const { error: uErr } = await sb.rpc('set_question_hidden', {
                      p_question: r.question_id,
                      p_hidden: false,
                    });
                    if (uErr) showToast(translateError(uErr));
                    else showToast('Đã hiện lại câu hỏi trong ngân hàng đề.');
                  },
                },
                'Hiện lại câu hỏi'
              )
            );
          }

          const chips = [
            h('span', { className: 'kv-chip' }, r.question_id ? 'Câu hỏi' : 'Bài viết'),
            r.subject_name ? h('span', { className: 'kv-chip' }, r.subject_name) : null,
            r.kind ? h('span', { className: 'kv-chip' }, KIND_VI[r.kind] || r.kind) : null,
            r.scope ? h('span', { className: 'kv-chip' }, SCOPE_VI[r.scope] || r.scope) : null,
          ];

          const metaParts = [];
          if (r.contribution_title) metaParts.push(r.contribution_title);
          if (r.lesson_title) metaParts.push(r.lesson_title);
          if (r.reporter_name || r.reporter_id === null) metaParts.push(`Người báo: ${r.reporter_name || 'Ẩn danh'}`);

          listHost.appendChild(
            h(
              'div',
              { className: 'kv-app-card kv-app-stack' },
              h(
                'div',
                { className: 'kv-q-head' },
                h('div', { className: 'kv-pill-row' }, ...chips),
                h('span', { className: 'kv-app-meta', style: { margin: 0 } }, formatDateTime(r.created_at))
              ),
              metaParts.length
                ? h('p', { className: 'kv-app-meta', style: { margin: 0 } }, metaParts.join(' · '))
                : null,
              r.question_preview
                ? h(
                    'p',
                    {
                      className: 'kv-app-meta',
                      style: {
                        margin: 0,
                        padding: '8px 10px',
                        borderRadius: '10px',
                        background: 'rgba(255, 255, 255, 0.03)',
                        border: '1px solid var(--line)',
                        color: 'var(--text)',
                      },
                    },
                    `Câu hỏi: "${r.question_preview}"`
                  )
                : null,
              h('p', { className: 'kv-app-desc', style: { margin: 0 } }, r.reason || 'Không ghi lý do'),
              r.admin_note
                ? h('p', { className: 'kv-app-meta', style: { margin: 0 } }, `Ghi chú xử lý: ${r.admin_note}`)
                : null,
              actions.childNodes.length ? actions : null
            )
          );
        });
      });
    } catch (err) {
      if (mySeq !== seq) return;
      clearEl(listHost);
      listHost.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  loadReports();

  return () => {
    seq += 1;
    statusTabs.destroy();
  };
}
