// src/features/school/school-posts-stats-tab.js — Tab "Bài đã đăng" & "Thống kê môn" của trường.
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { openContributionReader, openPublicProfileCard } from '../content/reader-view.js';
import { openQuizRunner } from '../content/quiz-runner.js';
import { callWithPasswordConfirm } from '../editor/confirm-action.js';
import { resolveSubjectSwatch } from '../admin/subject-style-picker.js';
import { createSubjectGradePicker } from '../../ui/select.js';
import { createMiniAvatar } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { openConfirmDialog } from '../../ui/modal.js';
import { showToast } from '../../ui/toast.js';

const KIND_VI = {
  knowledge: 'Lý thuyết',
  quiz: 'Luyện tập',
  summary: 'Tóm tắt',
  artifact: 'HTML tương tác',
};

function buildSchoolPostRow(c, { sb, subNameMap, onReload }) {
  const revs = Array.isArray(c.revisions) ? c.revisions : [];
  const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
  const isHidden = c.state === 'hidden';
  const subId = c.subject_id || c.lessons?.subject_id || null;
  const subLabel = subNameMap.get(subId) || 'Môn học';
  const lesTitle = c.lessons?.title || 'Chung của môn';
  const authorName = c.profiles?.display_name || 'Thành viên';

  return h(
    'div',
    { className: 'kv-compact-row is-multi-action', style: { gap: '10px' } },
    h(
      'div',
      { style: { display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 0' } },
      createMiniAvatar({
        userId: c.author_id,
        displayName: authorName,
        avatarPath: c.profiles?.avatar_path,
        fallbackChar: 'T',
        onOpenProfile: openPublicProfileCard,
      }),
      h(
        'div',
        { style: { minWidth: 0, flex: 1 } },
        h('div', { className: 'kv-compact-title' }, pub?.title || 'Chưa đặt tiêu đề'),
        h(
          'div',
          { className: 'kv-app-meta', style: { margin: 0 } },
          [
            KIND_VI[c.kind] || c.kind,
            subLabel,
            c.scope === 'class' ? 'Phạm vi Lớp' : 'Phạm vi Trường',
            authorName,
            isHidden ? 'Đang ẩn' : 'Đang hiện',
          ]
            .filter(Boolean)
            .join(' · ')
        )
      )
    ),
    h(
      'div',
      { className: 'kv-pill-row' },
      pub?.id
        ? h(
            'button',
            {
              type: 'button',
              className: 'kv-app-btn is-primary is-sm',
              onClick: () => {
                if (c.kind === 'quiz') {
                  openQuizRunner({
                    title: pub.title || 'Bộ đề',
                    subjectId: subId || null,
                    subjectName: subLabel.replace(/\s*\(K\d+\)$/, ''),
                    lessonTitle: lesTitle,
                    lessonId: c.lesson_id,
                    mode: 'set',
                    contributionId: c.id,
                    revisionId: pub.id,
                  });
                } else {
                  openContributionReader(
                    {
                      contribution_id: c.id,
                      revision_id: pub.id,
                      title: pub.title,
                      kind: c.kind,
                      author_id: c.author_id,
                    },
                    {
                      subjectId: subId,
                      subjectName: subLabel.replace(/\s*\(K\d+\)$/, ''),
                      lessonTitle: lesTitle,
                      kind: c.kind,
                      onModerated: onReload,
                    }
                  );
                }
              },
            },
            'Mở xem'
          )
        : null,
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-ghost is-sm',
          onClick: async () => {
            const { error: sErr } = await sb.rpc('set_contribution_state', {
              p_contribution: c.id,
              p_state: isHidden ? 'active' : 'hidden',
            });
            if (sErr) showToast(translateError(sErr));
            else {
              showToast(isHidden ? 'Đã hiện lại bài.' : 'Đã ẩn bài.');
              onReload();
            }
          },
        },
        isHidden ? 'Hiện' : 'Ẩn'
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-danger is-sm',
          onClick: () => {
            openConfirmDialog({
              title: 'Xóa bài đăng?',
              message: `Xóa "${pub?.title || 'bài viết này'}" khỏi trường?`,
              confirmText: 'Xóa',
              danger: true,
              onConfirm: async () => {
                const res = await callWithPasswordConfirm(() =>
                  sb.rpc('delete_contribution', { p_contribution: c.id })
                );
                if (res?.cancelled) return false;
                if (res?.error) {
                  showToast(translateError(res.error));
                  return false;
                }
                showToast('Đã xóa bài.');
                onReload();
                return true;
              },
            });
          },
        },
        'Xóa'
      )
    )
  );
}

export async function renderSchoolPostsTab(ctx) {
  const { sb, activeSchoolId, bodyHost, ws, fullMgr, schoolTeacherEntries } = ctx;
  clearEl(bodyHost);
  let postFilter = '';
  const postListHost = h('div', { className: 'kv-app-stack' });
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách bài đăng thuộc trường...'));

  const allowedSubIds = new Set(
    schoolTeacherEntries.filter((e) => e.school_id === activeSchoolId).map((e) => e.subject_id)
  );

  const [subRes, contribRes] = await Promise.all([
    sb.from('subjects').select('id, name, grade_id').eq('school_id', activeSchoolId),
    sb
      .from('contributions')
      .select(
        'id, author_id, subject_id, lesson_id, kind, state, scope, published_revision_id, created_at, lessons(subject_id, title), profiles!contributions_author_id_fkey(display_name, avatar_path), revisions!revisions_contribution_id_fkey(id, title, rev_no)'
      )
      .eq('school_id', activeSchoolId)
      .neq('state', 'deleted')
      .order('created_at', { ascending: false })
      .range(0, 79),
  ]);

  if (contribRes.error) {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('error', translateError(contribRes.error)));
    return;
  }

  const subNameMap = new Map((subRes.data || []).map((s) => [s.id, `${s.name} (K${s.grade_id})`]));
  const rawRows = contribRes.data || [];
  const rows = fullMgr
    ? rawRows
    : rawRows.filter((c) => allowedSubIds.has(c.subject_id || c.lessons?.subject_id));
  const reload = () => renderSchoolPostsTab(ctx);

  function drawSchoolPosts() {
    clearEl(postListHost);
    const list = postFilter
      ? rows.filter((c) => {
          const revs = Array.isArray(c.revisions) ? c.revisions : [];
          const pub = revs.find((r) => r.id === c.published_revision_id) || revs[0];
          const sName = subNameMap.get(c.subject_id || c.lessons?.subject_id) || '';
          return `${pub?.title || ''} ${c.kind || ''} ${sName} ${c.profiles?.display_name || ''}`
            .toLowerCase()
            .includes(postFilter);
        })
      : rows;

    if (!list.length) {
      postListHost.appendChild(
        renderStateBox(
          'empty',
          postFilter
            ? 'Không có bài phù hợp từ khóa.'
            : fullMgr
              ? 'Chưa có bài đóng góp nào thuộc trường này.'
              : 'Chưa có bài đóng góp nào thuộc môn bạn quản lý trong trường.'
        )
      );
      return;
    }

    list.forEach((c) => postListHost.appendChild(buildSchoolPostRow(c, { sb, subNameMap, onReload: reload })));
  }

  ws.setTopBar({
    title: fullMgr ? 'Bài đã đăng thuộc trường' : 'Bài đã đăng · Môn phụ trách',
    searchPlaceholder: 'Tìm bài đã đăng theo tiêu đề, môn hoặc tác giả...',
    debounceMs: 120,
    onSearch: (q) => {
      postFilter = String(q || '').trim().toLowerCase();
      drawSchoolPosts();
    },
  });
  drawSchoolPosts();
  await swapLoadingToContent(bodyHost, () => {
    bodyHost.appendChild(postListHost);
  });
}

function renderSchoolStatsContent(statsHost, data) {
  const summary = data?.summary || {};
  const classes = Array.isArray(data?.classes) ? data.classes : [];
  const members = Array.isArray(data?.members) ? data.members : [];
  const hardest = Array.isArray(data?.hardest_questions) ? data.hardest_questions : [];

  const classTable = h(
    'table',
    { className: 'kv-table' },
    h('thead', null, h('tr', null, h('th', null, 'Lớp'), h('th', null, 'Khối'), h('th', null, 'Sĩ số'))),
    h(
      'tbody',
      null,
      classes.map((c) =>
        h('tr', null, h('td', null, c.name || 'Lớp'), h('td', null, `Khối ${c.grade_id}`), h('td', null, String(c.members ?? 0)))
      )
    )
  );

  const memberTable = h(
    'table',
    { className: 'kv-table' },
    h(
      'thead',
      null,
      h('tr', null, h('th', null, 'Thành viên'), h('th', null, 'Lớp'), h('th', null, 'Hoạt động gần nhất'))
    ),
    h(
      'tbody',
      null,
      members.map((m) =>
        h(
          'tr',
          null,
          h('td', null, m.name || 'Thành viên'),
          h('td', null, m.class || '—'),
          h('td', null, m.last_active ? formatDateTime(m.last_active) : 'Chưa có hoạt động')
        )
      )
    )
  );

  const hardWrap = h(
    'div',
    { className: 'kv-app-stack' },
    h('h4', { className: 'kv-app-card-title' }, 'Câu hỏi hay nhầm lẫn')
  );
  if (!hardest.length) {
    hardWrap.appendChild(
      h('p', { className: 'kv-app-meta', style: { margin: 0 } }, 'Chưa đủ dữ liệu ôn tập để thống kê câu hay nhầm.')
    );
  } else {
    hardest.forEach((hq, idx) => {
      const pct = hq.wrong_rate != null ? `${Math.round(Number(hq.wrong_rate) * 100)}%` : '—';
      hardWrap.appendChild(
        h(
          'div',
          { className: 'kv-compact-row' },
          h('span', { className: 'kv-compact-title' }, `${idx + 1}. ${hq.preview || hq.question_key}`),
          h('span', { className: 'kv-review-pill is-bad' }, `Nhầm ${pct}`)
        )
      );
    });
  }

  statsHost.append(
    h(
      'div',
      { className: 'kv-stat-grid' },
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, String(summary.classes ?? 0)),
        h('span', { className: 'kv-stat-lbl' }, 'Số lớp hoạt động')
      ),
      h(
        'div',
        { className: 'kv-stat-box' },
        h('span', { className: 'kv-stat-val' }, String(summary.members ?? 0)),
        h('span', { className: 'kv-stat-lbl' }, 'Thành viên trong lớp')
      )
    ),
    h(
      'div',
      { className: 'kv-app-stack' },
      h('h4', { className: 'kv-app-card-title' }, 'Tổng hợp theo lớp'),
      classes.length
        ? h('div', { className: 'kv-table-wrap' }, classTable)
        : renderStateBox('empty', 'Chưa có lớp hoạt động nào ở khối này.', { inline: true })
    ),
    h(
      'div',
      { className: 'kv-app-stack' },
      h('h4', { className: 'kv-app-card-title' }, 'Hoạt động thành viên theo lớp'),
      members.length
        ? h('div', { className: 'kv-table-wrap' }, memberTable)
        : renderStateBox('empty', 'Chưa có thành viên nào trong các lớp của trường.', { inline: true })
    ),
    hardWrap
  );
}

export async function renderSchoolStatsTab({
  sb,
  activeSchoolId,
  bodyHost,
  ws,
  fullMgr,
  schoolTeacherEntries,
  setSubCleanup,
}) {
  clearEl(bodyHost);
  ws.setTopBar({ title: 'Thống kê môn học' });
  bodyHost.appendChild(renderStateBox('loading', 'Đang tải danh sách môn học...'));

  let subRes = await sb
    .from('subjects')
    .select('id, grade_id, name, full_name, slug, school_id, is_hidden, color_light, color_dark')
    .eq('school_id', activeSchoolId)
    .order('grade_id')
    .order('sort');
  if (subRes.error && isMissingSchemaError(subRes.error)) {
    subRes = await sb
      .from('subjects')
      .select('id, grade_id, name, slug, school_id, is_hidden')
      .eq('school_id', activeSchoolId)
      .order('grade_id')
      .order('sort');
  }

  if (subRes.error) {
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('error', translateError(subRes.error)));
    return;
  }

  const allowedSubIds = new Set(
    schoolTeacherEntries.filter((e) => e.school_id === activeSchoolId).map((e) => e.subject_id)
  );
  const subjects = (subRes.data || []).filter((s) => !s.is_hidden && (fullMgr || allowedSubIds.has(s.id)));

  if (!subjects.length) {
    await swapLoadingToContent(bodyHost, () => {
      bodyHost.appendChild(renderStateBox('empty', 'Bạn chưa có môn nào để xem thống kê trong trường này.'));
    });
    return;
  }

  let selectedSubjectId = subjects[0].id;
  let anonymize = false;
  let reqSeq = 0;
  const statsHost = h('div', { className: 'kv-app-stack' });

  async function loadSchoolStats() {
    const mySeq = ++reqSeq;
    clearEl(statsHost);
    statsHost.appendChild(renderStateBox('loading', 'Đang tải thống kê môn...'));
    try {
      const { data, error } = await sb.rpc('school_subject_stats', {
        p_school: activeSchoolId,
        p_subject: selectedSubjectId,
        p_anonymize: anonymize,
      });
      if (mySeq !== reqSeq) return;
      if (error) {
        if (isMissingSchemaError(error)) {
          await swapLoadingToContent(statsHost, () => {
            statsHost.appendChild(renderStateBox('empty', 'Tính năng thống kê môn hiện chưa mở trên máy chủ.'));
          });
          return;
        }
        throw error;
      }

      await swapLoadingToContent(statsHost, () => renderSchoolStatsContent(statsHost, data));
    } catch (err) {
      if (mySeq !== reqSeq) return;
      clearEl(statsHost);
      statsHost.appendChild(renderStateBox('error', translateError(err)));
    }
  }

  const subPicker = createSubjectGradePicker({
    subjects,
    value: selectedSubjectId,
    resolveSwatch: resolveSubjectSwatch,
    ariaLabelSubject: 'Chọn môn xem thống kê',
    ariaLabelGrade: 'Chọn khối xem thống kê',
    onChange: (val) => {
      selectedSubjectId = val;
      loadSchoolStats();
    },
  });
  selectedSubjectId = subPicker.value || selectedSubjectId;

  const anonBtn = h('button', {
    type: 'button',
    role: 'switch',
    className: 'kv-switch',
    'aria-checked': 'false',
    'aria-label': 'Ẩn tên thành viên',
    onClick: () => {
      anonymize = !anonymize;
      anonBtn.setAttribute('aria-checked', anonymize ? 'true' : 'false');
      loadSchoolStats();
    },
  });

  setSubCleanup(() => {
    reqSeq += 1;
    subPicker.destroy();
  });

  clearEl(bodyHost);
  bodyHost.append(
    h(
      'div',
      { className: 'kv-inline-form', style: { justifyContent: 'space-between', alignItems: 'center' } },
      h(
        'div',
        { className: 'kv-inline-form', style: { alignItems: 'center' } },
        h('span', { className: 'kv-app-label' }, 'Môn & Khối:'),
        subPicker.element
      ),
      h(
        'div',
        { className: 'kv-pill-row', style: { alignItems: 'center' } },
        h('span', { className: 'kv-app-meta', style: { margin: 0 } }, 'Ẩn tên thành viên'),
        anonBtn
      )
    ),
    statsHost
  );

  await loadSchoolStats();
}
