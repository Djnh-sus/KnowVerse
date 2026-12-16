// src/features/review/review-queue/review-reassign-modal.js — Hộp thoại đổi người duyệt cho 1 bài hoặc nhiều bài đã chọn.
import { fetchSchoolManagersWithProfiles } from '../../../app/session.js';
import { translateError } from '../../../app/errors.js';
import { runConcurrencyPool } from '../../shared/invite-and-requests-cards.js';
import { createCustomSelect } from '../../../ui/select.js';
import { h, clearEl, renderStateBox } from '../../../ui/dom.js';
import { openOverlay } from '../../../ui/modal.js';
import { showToast } from '../../../ui/toast.js';

async function loadReviewerCandidates(sb, items) {
  const list = Array.isArray(items) ? items : [];
  const subjectIds = Array.from(new Set(list.map((it) => it?.subject_id).filter(Boolean)));
  const singleAuthorId = list.length === 1 ? list[0]?.author_id || null : null;

  const [subMgrRes, schoolSubRes, schoolMgrRes] = await Promise.all([
    subjectIds.length
      ? sb
          .from('subject_managers')
          .select('user_id, profiles!subject_managers_user_id_fkey(display_name)')
          .in('subject_id', subjectIds)
      : Promise.resolve({ data: [] }),
    subjectIds.length
      ? sb
          .from('school_subject_teachers')
          .select('teacher_id, profiles(display_name)')
          .in('subject_id', subjectIds)
      : Promise.resolve({ data: [] }),
    fetchSchoolManagersWithProfiles(sb, { limit: 50 }),
  ]);

  const candidates = new Map();

  for (const r of subMgrRes.data || []) {
    if (r.user_id && r.user_id !== singleAuthorId) {
      candidates.set(r.user_id, `${r.profiles?.display_name || r.user_id} (Quản lý môn)`);
    }
  }
  for (const r of schoolSubRes.data || []) {
    if (r.teacher_id && r.teacher_id !== singleAuthorId && !candidates.has(r.teacher_id)) {
      candidates.set(r.teacher_id, `${r.profiles?.display_name || r.teacher_id} (GV bộ môn trường)`);
    }
  }
  for (const r of schoolMgrRes.data || []) {
    if (r.user_id && r.user_id !== singleAuthorId && !candidates.has(r.user_id)) {
      candidates.set(r.user_id, `${r.profiles?.display_name || r.user_id} (GV quản lý trường)`);
    }
  }

  return candidates;
}

function openReassignOverlay(items, { onDone } = {}) {
  const sb = window.KV_SB;
  const targets = Array.isArray(items) ? items.filter((it) => it?.revision_id) : [];
  if (!sb || !targets.length) return;

  const isBulk = targets.length > 1;
  const firstItem = targets[0];

  openOverlay({
    title: isBulk ? `Đổi người duyệt (${targets.length} bài)` : 'Đổi người duyệt bài',
    subtitle: isBulk
      ? `Áp dụng cho ${targets.length} bài đóng góp đang chọn`
      : firstItem.title || '',
    size: 'narrow',
    renderBody(body, modal) {
      let closed = false;
      modal.onCleanup(() => {
        closed = true;
      });

      body.appendChild(renderStateBox('loading', 'Đang tải danh sách người có thể duyệt...'));

      (async () => {
        try {
          const candidates = await loadReviewerCandidates(sb, targets);
          if (closed) return;

          clearEl(body);
          const initialReviewer = isBulk ? '' : firstItem.reviewer_id || '';
          const sel = createCustomSelect({
            ariaLabel: 'Chọn người duyệt bài',
            value: initialReviewer,
            searchable: candidates.size >= 8,
            searchPlaceholder: 'Tìm người duyệt...',
            options: [
              { value: '', label: 'Không giao ai (chỉ Admin duyệt)' },
              ...Array.from(candidates.entries()).map(([uid, label]) => ({ value: uid, label })),
            ],
          });
          modal.onCleanup(() => sel.destroy());

          const cancelBtn = h(
            'button',
            { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() },
            'Hủy'
          );

          const saveBtn = h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary',
              onClick: async () => {
                saveBtn.disabled = true;
                cancelBtn.disabled = true;
                modal.locked = true;
                const reviewerId = sel.value || null;
                try {
                  if (!isBulk) {
                    const { error } = await sb.rpc('reassign_review', {
                      p_revision: firstItem.revision_id,
                      p_reviewer: reviewerId,
                    });
                    if (error) throw error;
                    showToast('Đã chuyển người duyệt.');
                    modal.locked = false;
                    modal.close();
                    onDone?.({ ok: 1, failed: 0 });
                    return;
                  }

                  saveBtn.textContent = `Đang chuyển (${targets.length})...`;
                  const { ok, failed } = await runConcurrencyPool(
                    targets,
                    async (it) => {
                      const { error } = await sb.rpc('reassign_review', {
                        p_revision: it.revision_id,
                        p_reviewer: reviewerId,
                      });
                      if (error) throw error;
                    },
                    { concurrency: 4 }
                  );

                  if (failed === 0) {
                    showToast(`Đã chuyển người duyệt cho ${ok}/${targets.length} bài.`);
                  } else if (ok > 0) {
                    showToast(`Đã chuyển người duyệt cho ${ok}/${targets.length} bài (${failed} lỗi).`, 4200);
                  } else {
                    showToast(`Không chuyển được người duyệt (${failed} lỗi).`, 4200);
                  }

                  modal.locked = false;
                  modal.close();
                  if (ok > 0) onDone?.({ ok, failed });
                } catch (err) {
                  showToast(translateError(err));
                  saveBtn.disabled = false;
                  cancelBtn.disabled = false;
                  saveBtn.textContent = isBulk ? `Áp dụng cho ${targets.length} bài` : 'Lưu người duyệt';
                  modal.locked = false;
                }
              },
            },
            isBulk ? `Áp dụng cho ${targets.length} bài` : 'Lưu người duyệt'
          );

          body.appendChild(
            h(
              'div',
              { className: 'kv-app-stack' },
              h(
                'div',
                { className: 'kv-app-field' },
                h('span', { className: 'kv-app-label' }, 'Chọn người duyệt'),
                sel.element
              ),
              h('div', { className: 'kv-app-actions-end' }, cancelBtn, saveBtn)
            )
          );
        } catch (err) {
          if (closed) return;
          clearEl(body);
          body.appendChild(renderStateBox('error', translateError(err)));
        }
      })();
    },
  });
}

export function openReassignDialog(item, onDone) {
  return openReassignOverlay([item], { onDone });
}

export function openBulkReassignDialog(items, { onDone } = {}) {
  return openReassignOverlay(items, { onDone });
}
