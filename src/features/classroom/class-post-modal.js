// src/features/classroom/class-post-modal.js — Tạo / Sửa bài giao lớp (ẩn chọn môn khi ở ngữ cảnh môn, chọn giao 1 trong 3 mục, chọn gửi nhiều lớp).
import { getMe } from '../../app/session.js';
import { getScope } from '../../app/scope.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { invalidateDataCache, loadForCurrentState } from '../../app/study-data-adapter.js';
import { mountRichEditor } from '../editor/tiptap-editor.js';
import { sanitizeDoc } from '../editor/doc.js';
import { createCustomSelect, createSlidingTabs, createCheckPill } from '../../ui/select.js';
import { h, clearEl } from '../../ui/dom.js';
import { openOverlay, attachScopedLenis } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const SECTION_CHOICES = [
  { key: 'ly-thuyet', label: 'Lý thuyết', kind: 'notice' },
  { key: 'tu-luyen', label: 'Tự luyện', kind: 'assignment' },
  { key: 'tai-len', label: 'Tóm tắt', kind: 'assignment' },
];

function toDatetimeLocalValue(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function collectEligibleClasses(me, customList, subjectId, subjectGradeId, primaryClassId) {
  const source = Array.isArray(customList)
    ? customList
    : Array.isArray(me?.managedClasses)
      ? me.managedClasses
      : me?.classes || [];

  const map = new Map();
  for (const r of source) {
    if (!r?.class_id || r.is_archived) continue;
    const isStaff =
      r.isHomeroom ||
      r.isSubjectTeacher ||
      r.my_role === 'homeroom' ||
      r.my_role === 'subject_teacher';
    if (!isStaff) continue;
    if (!map.has(r.class_id)) {
      map.set(r.class_id, {
        class_id: r.class_id,
        name: r.name,
        grade_id: Number(r.grade_id),
        isHomeroom: Boolean(r.isHomeroom || r.my_role === 'homeroom'),
        subjectIds: new Set(Array.isArray(r.subjectIdList) ? r.subjectIdList : []),
      });
    }
    const item = map.get(r.class_id);
    if (r.isHomeroom || r.my_role === 'homeroom') item.isHomeroom = true;
    if (r.subject_id) item.subjectIds.add(r.subject_id);
  }

  return Array.from(map.values()).filter((cls) => {
    if (cls.class_id === primaryClassId) return true;
    if (subjectGradeId && Number(cls.grade_id) !== Number(subjectGradeId)) return false;
    if (!cls.isHomeroom && subjectId && !cls.subjectIds.has(subjectId)) return false;
    return true;
  });
}

export function openClassPostModal({
  classId = null,
  subjectId = null,
  subjectName = '',
  subjectGradeId = null,
  sectionKey = null,
  lockSubject = false,
  availableSubjects = [],
  managedClasses = null,
  post = null,
  onSaved = null,
} = {}) {
  const sb = window.KV_SB;
  const me = getMe();
  if (!sb) return;

  const scope = getScope();
  const resolvedClassId = classId || (scope.type === 'class' ? scope.id : null);
  if (!resolvedClassId) {
    showToast('Vui lòng chọn phạm vi Lớp trước khi giao bài cho lớp.');
    return;
  }

  const isEdit = Boolean(post?.id);
  let activeSubjectId = post?.subject_id || subjectId || availableSubjects[0]?.id || null;
  let activeSubjectGrade =
    subjectGradeId ||
    availableSubjects.find((s) => s.id === activeSubjectId)?.grade_id ||
    me?.classes?.find((c) => c.class_id === resolvedClassId)?.grade_id ||
    null;
  const resolvedSubName =
    subjectName ||
    availableSubjects.find((s) => s.id === activeSubjectId)?.name ||
    '';

  const shouldLockSubject = Boolean(isEdit || lockSubject || (subjectId && availableSubjects.length <= 1));
  let selectedSection = isEdit
    ? ['ly-thuyet', 'tu-luyen', 'tai-len'].includes(post?.section)
      ? post.section
      : post?.kind === 'notice'
        ? 'ly-thuyet'
        : 'tu-luyen'
    : ['ly-thuyet', 'tu-luyen', 'tai-len'].includes(sectionKey)
      ? sectionKey
      : 'tu-luyen';

  let editorCtrl = null;

  openOverlay({
    id: 'kvClassPostEditorOverlay',
    title: isEdit ? 'Sửa bài giao lớp' : 'Giao bài cho lớp',
    subtitle: resolvedSubName
      ? `Môn ${resolvedSubName} · Hiển thị cho học sinh của lớp đã chọn`
      : 'Bài giao sẽ hiển thị trong mục tương ứng của học sinh và Quản lý lớp',
    size: 'detail',
    onClose: () => editorCtrl?.destroy?.(),
    renderBody(body, modal) {
      const scrollWrap = h('div', { className: 'kv-manage-scroll', 'data-lenis-prevent': '' });
      const host = h('div', { className: 'kv-app-stack' });
      scrollWrap.appendChild(host);
      body.appendChild(scrollWrap);

      let lenisCtrl = null;
      const selectCleanups = [];
      modal.onCleanup(() => {
        selectCleanups.forEach((fn) => fn());
        lenisCtrl?.destroy?.();
      });

      const sectionTabs = createSlidingTabs({
        ariaLabel: 'Chọn mục giao bài',
        activeKey: selectedSection,
        items: SECTION_CHOICES.map((c) => ({ key: c.key, label: c.label })),
        onChange: (key) => {
          selectedSection = key;
        },
      });
      selectCleanups.push(() => sectionTabs.destroy());

      const subjectSel =
        !shouldLockSubject && availableSubjects.length > 1
          ? createCustomSelect({
              options: availableSubjects.map((s) => ({ value: s.id, label: s.name })),
              value: activeSubjectId || availableSubjects[0]?.id || '',
              searchPlaceholder: 'Tìm môn học...',
              ariaLabel: 'Chọn môn học',
              onChange: (val) => {
                activeSubjectId = val;
                const found = availableSubjects.find((s) => s.id === val);
                if (found?.grade_id) activeSubjectGrade = found.grade_id;
                renderClassPills();
                loadAttachableQuizzes();
              },
            })
          : null;
      if (subjectSel) selectCleanups.push(() => subjectSel.destroy());

      const titleInp = h('input', {
        type: 'text',
        className: 'kv-app-input',
        maxLength: 200,
        placeholder: 'Tiêu đề bài tập, lý thuyết hoặc tóm tắt giao lớp...',
        value: post?.title || '',
      });

      const dueInp = h('input', {
        type: 'datetime-local',
        className: 'kv-app-input',
        value: toDatetimeLocalValue(post?.due_at),
      });

      const attachSel = createCustomSelect({
        options: [{ value: '', label: 'Không gắn bộ đề đóng góp' }],
        value: '',
        disabled: isEdit,
        searchPlaceholder: 'Tìm bộ đề...',
        ariaLabel: 'Gắn bộ đề tự luyện',
      });
      selectCleanups.push(() => attachSel.destroy());

      // Chọn nhiều lớp gửi bài mà giáo viên đang quản lý
      const selectedClassIds = new Set([resolvedClassId]);
      const classPillsHost = h('div', { className: 'kv-app-field', hidden: isEdit });
      let classPillCtrls = [];

      function renderClassPills() {
        classPillCtrls = [];
        clearEl(classPillsHost);
        if (isEdit) {
          classPillsHost.hidden = true;
          return;
        }
        const eligible = collectEligibleClasses(
          me,
          managedClasses,
          activeSubjectId,
          activeSubjectGrade,
          resolvedClassId
        );
        if (eligible.length <= 1) {
          classPillsHost.hidden = true;
          return;
        }
        classPillsHost.hidden = false;

        // Giữ tối thiểu lớp đang chọn nếu các lựa chọn cũ không còn hợp lệ
        for (const id of Array.from(selectedClassIds)) {
          if (!eligible.some((c) => c.class_id === id)) selectedClassIds.delete(id);
        }
        if (selectedClassIds.size === 0) selectedClassIds.add(resolvedClassId);

        const countMeta = h(
          'span',
          { className: 'kv-app-meta', style: { margin: 0 } },
          `Đã chọn ${selectedClassIds.size}/${eligible.length} lớp`
        );
        const toggleAllBtn = h(
          'button',
          {
            type: 'button',
            className: 'kv-app-btn is-ghost is-sm',
            onClick: () => {
              const allOn = eligible.every((c) => selectedClassIds.has(c.class_id));
              if (allOn) {
                selectedClassIds.clear();
                selectedClassIds.add(resolvedClassId);
              } else {
                eligible.forEach((c) => selectedClassIds.add(c.class_id));
              }
              syncPillsUI();
            },
          },
          eligible.every((c) => selectedClassIds.has(c.class_id)) ? 'Chỉ chọn lớp hiện tại' : 'Chọn tất cả lớp'
        );

        const row = h('div', { className: 'kv-pill-row' });
        eligible.forEach((cls) => {
          const pill = createCheckPill({
            label: `Lớp ${cls.name} (K${cls.grade_id})`,
            checked: selectedClassIds.has(cls.class_id),
            onChange: (on) => {
              if (on) {
                selectedClassIds.add(cls.class_id);
              } else if (selectedClassIds.size > 1) {
                selectedClassIds.delete(cls.class_id);
              } else {
                pill.checked = true;
                showToast('Cần chọn ít nhất 1 lớp để giao bài.');
              }
              countMeta.textContent = `Đã chọn ${selectedClassIds.size}/${eligible.length} lớp`;
              toggleAllBtn.textContent = eligible.every((c) => selectedClassIds.has(c.class_id))
                ? 'Chỉ chọn lớp hiện tại'
                : 'Chọn tất cả lớp';
            },
          });
          classPillCtrls.push({ id: cls.class_id, pill });
          row.appendChild(pill.element);
        });

        function syncPillsUI() {
          classPillCtrls.forEach((it) => {
            it.pill.checked = selectedClassIds.has(it.id);
          });
          countMeta.textContent = `Đã chọn ${selectedClassIds.size}/${eligible.length} lớp`;
          toggleAllBtn.textContent = eligible.every((c) => selectedClassIds.has(c.class_id))
            ? 'Chỉ chọn lớp hiện tại'
            : 'Chọn tất cả lớp';
        }

        classPillsHost.append(
          h(
            'div',
            { className: 'kv-q-head' },
            h('span', { className: 'kv-app-label' }, 'Gửi tới các lớp đang quản lý'),
            h('div', { className: 'kv-pill-row' }, countMeta, toggleAllBtn)
          ),
          row
        );
      }

      renderClassPills();

      const editorHost = h('div', { className: 'kv-app-stack' });
      const errEl = h('p', { className: 'kv-app-err', hidden: true });

      const saveBtn = h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary',
          onClick: async () => {
            const title = titleInp.value.trim();
            errEl.hidden = true;
            if (!title) {
              errEl.textContent = 'Vui lòng nhập tiêu đề.';
              errEl.hidden = false;
              titleInp.focus();
              return;
            }
            if (!isEdit && !activeSubjectId) {
              errEl.textContent = 'Thiếu thông tin môn học.';
              errEl.hidden = false;
              return;
            }
            const doc = editorCtrl ? editorCtrl.getJSON() : sanitizeDoc(post?.body);
            const dueIso = dueInp.value ? new Date(dueInp.value).toISOString() : null;
            const kindForDb = selectedSection === 'ly-thuyet' ? 'notice' : 'assignment';

            saveBtn.disabled = true;
            try {
              if (isEdit) {
                let res = await sb.rpc('update_class_post', {
                  p_post: post.id,
                  p_title: title,
                  p_body: doc,
                  p_due: dueIso,
                  p_section: selectedSection,
                });
                if (res.error && isMissingSchemaError(res.error)) {
                  res = await sb.rpc('update_class_post', {
                    p_post: post.id,
                    p_title: title,
                    p_body: doc,
                    p_due: dueIso,
                  });
                }
                if (res.error) throw res.error;
                showToast('Đã cập nhật bài giao lớp.');
              } else {
                const targetClasses = Array.from(selectedClassIds);
                const results = await Promise.all(
                  targetClasses.map(async (cid) => {
                    let res = await sb.rpc('create_class_post', {
                      p_class: cid,
                      p_subject: activeSubjectId,
                      p_kind: kindForDb,
                      p_title: title,
                      p_body: doc,
                      p_due: dueIso,
                      p_contribution: attachSel.value || null,
                      p_section: selectedSection,
                    });
                    if (res.error && isMissingSchemaError(res.error)) {
                      res = await sb.rpc('create_class_post', {
                        p_class: cid,
                        p_subject: activeSubjectId,
                        p_kind: kindForDb,
                        p_title: title,
                        p_body: doc,
                        p_due: dueIso,
                        p_contribution: attachSel.value || null,
                      });
                    }
                    return { cid, error: res.error };
                  })
                );
                const failed = results.filter((r) => r.error);
                if (failed.length === results.length) {
                  throw failed[0].error;
                }
                if (failed.length > 0) {
                  showToast(
                    `Đã gửi cho ${results.length - failed.length}/${results.length} lớp (${failed.length} lớp lỗi).`
                  );
                } else {
                  showToast(
                    targetClasses.length > 1
                      ? `Đã giao bài cho ${targetClasses.length} lớp!`
                      : 'Đã đăng bài cho lớp!'
                  );
                }
              }
              invalidateDataCache();
              loadForCurrentState({ force: true });
              onSaved?.();
              modal.close();
            } catch (err) {
              errEl.textContent = translateError(err);
              errEl.hidden = false;
            } finally {
              saveBtn.disabled = false;
            }
          },
        },
        isEdit ? 'Lưu thay đổi' : 'Giao bài lớp'
      );

      host.append(
        h(
          'div',
          { className: 'kv-inline-form', style: { alignItems: 'flex-end' } },
          h(
            'div',
            { className: 'kv-app-field', style: { flex: '1 1 260px' } },
            h('span', { className: 'kv-app-label' }, 'Giao vào mục nào'),
            sectionTabs.element
          ),
          subjectSel
            ? h('div', { className: 'kv-app-field', style: { flex: '1 1 200px' } }, h('span', { className: 'kv-app-label' }, 'Môn học'), subjectSel.element)
            : resolvedSubName
              ? h('div', { className: 'kv-app-field', style: { flex: '0 0 auto' } }, h('span', { className: 'kv-app-label' }, 'Môn học'), h('span', { className: 'kv-chip', style: { minHeight: '38px', display: 'inline-flex', alignItems: 'center' } }, resolvedSubName))
              : null,
          h('label', { className: 'kv-app-field', style: { flex: '1 1 200px' } }, h('span', { className: 'kv-app-label' }, 'Hạn nộp (tùy chọn)'), dueInp)
        ),
        classPillsHost,
        h('label', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Tiêu đề'), titleInp),
        !isEdit
          ? h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Gắn bộ đề tự luyện đã duyệt (tùy chọn)'), attachSel.element)
          : null,
        h('div', { className: 'kv-app-field' }, h('span', { className: 'kv-app-label' }, 'Nội dung hướng dẫn / giao bài'), editorHost),
        errEl,
        h(
          'div',
          { className: 'kv-app-actions-end' },
          h('button', { type: 'button', className: 'kv-app-btn is-ghost', onClick: () => modal.close() }, 'Hủy'),
          saveBtn
        )
      );

      async function loadAttachableQuizzes() {
        if (isEdit || !activeSubjectId) return;
        const baseOpts = [{ value: '', label: 'Không gắn bộ đề đóng góp' }];
        attachSel.setOptions(baseOpts, '');
        const { data: lesRows } = await sb.from('lessons').select('id').eq('subject_id', activeSubjectId);
        const lesIds = (lesRows || []).map((l) => l.id);
        if (!lesIds.length) return;
        const { data: cRows } = await sb
          .from('contributions')
          .select('id, published_revision_id, revisions!revisions_contribution_id_fkey(id, title)')
          .in('lesson_id', lesIds)
          .eq('kind', 'quiz')
          .eq('state', 'active')
          .not('published_revision_id', 'is', null)
          .range(0, 39);
        const nextOpts = [...baseOpts];
        for (const c of cRows || []) {
          const rev = (c.revisions || []).find((r) => r.id === c.published_revision_id);
          if (rev) {
            nextOpts.push({ value: c.id, label: rev.title || 'Bộ đề tự luyện' });
          }
        }
        attachSel.setOptions(nextOpts, '');
      }

      (async () => {
        editorCtrl = await mountRichEditor(editorHost, { initialDoc: post?.body || null });
        await loadAttachableQuizzes();
        lenisCtrl = attachScopedLenis(scrollWrap, host);
      })();
    },
  });
}
