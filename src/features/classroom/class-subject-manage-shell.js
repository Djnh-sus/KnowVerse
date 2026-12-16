// src/features/classroom/class-subject-manage-shell.js — Màn quản lý 2 cột (.kv-mws) cho 1 môn của lớp (Bài tập môn + Phân công giáo viên).
import { refreshSession } from '../../app/session.js';
import { isMissingSchemaError } from '../../app/capabilities.js';
import { translateError } from '../../app/errors.js';
import { renderSubjectHead } from '../admin/subject-style-picker.js';
import { openClassPostModal } from './class-post-modal.js';
import { openClassPostManageView } from './class-post-manage-shell.js';
import { createManageWorkspace } from '../../ui/manage-shell.js';
import { createCustomSelect, buildTeacherSelectConfig } from '../../ui/select.js';
import {
  getActiveShellPageId,
  openShellPage,
  pushShellSubView,
  popShellSubView,
  closeShellPage,
} from '../../ui/shell/full-page.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

const SECTION_VI = {
  'ly-thuyet': 'Lý thuyết',
  'tu-luyen': 'Luyện tập',
  'tai-len': 'Tóm tắt',
};

async function fetchSubjectPosts(sb, classId, subjectId) {
  let res = await sb
    .from('class_posts')
    .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, max_attempts, last_reminded_at, contribution_id, state, created_at')
    .eq('class_id', classId)
    .eq('subject_id', subjectId)
    .eq('state', 'active')
    .order('created_at', { ascending: false })
    .range(0, 79);
  if (res.error && isMissingSchemaError(res.error)) {
    res = await sb
      .from('class_posts')
      .select('id, class_id, subject_id, author_id, kind, section, title, body, due_at, contribution_id, state, created_at')
      .eq('class_id', classId)
      .eq('subject_id', subjectId)
      .eq('state', 'active')
      .order('created_at', { ascending: false })
      .range(0, 79);
  }
  return res;
}

function buildSubjectPostCard(post, { me, activeClass, grouped, subjectName, onReload }) {
  const secLabel = SECTION_VI[post.section] || (post.kind === 'notice' ? 'Lý thuyết' : 'Luyện tập');
  const canModify =
    activeClass.isHomeroom ||
    post.author_id === me?.id ||
    me?.isAdmin ||
    Boolean(me?.managedSchoolIds?.includes(activeClass.school_id));

  return h(
    'div',
    { className: 'kv-app-card' },
    h(
      'div',
      { className: 'kv-q-head is-single-action' },
      h(
        'div',
        { style: { minWidth: 0, flex: '1 1 0' } },
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, post.title || 'Bài giao lớp'),
        h(
          'div',
          { className: 'kv-pill-row' },
          h('span', { className: 'kv-chip' }, secLabel),
          post.due_at ? h('span', { className: 'kv-chip' }, `Hạn ${formatDateTime(post.due_at)}`) : null,
          post.max_attempts ? h('span', { className: 'kv-chip' }, `Tối đa ${post.max_attempts} lượt`) : null
        )
      ),
      h(
        'button',
        {
          type: 'button',
          className: 'kv-app-btn is-primary is-sm',
          onClick: () =>
            openClassPostManageView({
              post,
              activeClass,
              grouped,
              subjectName,
              canModify,
              onChanged: onReload,
              onDeleted: onReload,
            }),
        },
        'Quản lý'
      )
    )
  );
}

function renderSubjectPostsTab(bodyHost, { sb, me, subject, activeClass, grouped, onAssignedPost }) {
  let reqSeq = 0;

  async function load() {
    const mySeq = ++reqSeq;
    clearEl(bodyHost);
    bodyHost.appendChild(renderStateBox('loading', `Đang tải bài tập môn ${subject.name}...`));
    const res = await fetchSubjectPosts(sb, activeClass.class_id, subject.id);
    if (mySeq !== reqSeq) return;
    if (res.error) {
      clearEl(bodyHost);
      bodyHost.appendChild(renderStateBox('error', translateError(res.error)));
      return;
    }

    const posts = Array.isArray(res.data) ? res.data : [];
    await swapLoadingToContent(bodyHost, () => {
      if (!activeClass.is_archived) {
        bodyHost.appendChild(
          h(
            'div',
            { style: { display: 'flex', justifyContent: 'flex-end' } },
            h(
              'button',
              {
                type: 'button',
                className: 'kv-app-btn is-primary is-sm',
                onClick: () =>
                  openClassPostModal({
                    classId: activeClass.class_id,
                    subjectId: subject.id,
                    subjectName: subject.name,
                    lockSubject: true,
                    availableSubjects: [subject],
                    managedClasses: grouped,
                    onSaved: () => {
                      load();
                      onAssignedPost?.();
                    },
                  }),
              },
              `+ Giao bài môn ${subject.name}`
            )
          )
        );
      }

      if (!posts.length) {
        bodyHost.appendChild(
          renderStateBox('empty', `Chưa có bài giao nào cho môn ${subject.name} ở lớp ${activeClass.name}.`, {
            inline: true,
          })
        );
        return;
      }

      const list = h('div', { className: 'kv-app-stack' });
      posts.forEach((p) =>
        list.appendChild(
          buildSubjectPostCard(p, {
            me,
            activeClass,
            grouped,
            subjectName: subject.name,
            onReload: load,
          })
        )
      );
      bodyHost.appendChild(list);
    });
  }

  load();
  return () => {
    reqSeq += 1;
  };
}

function renderSubjectTeacherTab(bodyHost, { sb, subject, activeClass, schoolTeachers, currentTeacherId, onTeacherUpdated }) {
  clearEl(bodyHost);
  let curTeacher = currentTeacherId || '';
  const makeCfg = (tid) => buildTeacherSelectConfig(schoolTeachers, tid);

  const sel = createCustomSelect({
    ...makeCfg(curTeacher),
    ariaLabel: `Giáo viên phụ trách môn ${subject.name}`,
    style: { width: '100%', maxWidth: '340px' },
    onChange: async (nextVal) => {
      const val = nextVal || null;
      const { error } = await sb.rpc('set_class_subject_teacher', {
        p_class: activeClass.class_id,
        p_subject: subject.id,
        p_teacher: val,
      });
      if (error) {
        showToast(translateError(error));
        const revCfg = makeCfg(curTeacher);
        sel.setOptions(revCfg.options, revCfg.value);
        return;
      }
      curTeacher = val || '';
      const nextCfg = makeCfg(curTeacher);
      sel.setOptions(nextCfg.options, nextCfg.value);
      onTeacherUpdated?.(curTeacher);
      showToast(
        val
          ? `Đã phân công giáo viên môn ${subject.name} cho lớp ${activeClass.name}.`
          : `Đã gỡ phân công giáo viên môn ${subject.name}.`
      );
      await refreshSession().catch(() => {});
    },
  });

  bodyHost.appendChild(
    h(
      'div',
      { className: 'kv-app-card kv-app-stack' },
      h('h4', { className: 'kv-app-card-title', style: { margin: 0 } }, 'Giáo viên bộ môn phụ trách'),
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: 0 } },
        `Chỉ định giáo viên phụ trách giao bài và theo dõi báo cáo môn ${subject.name} của lớp ${activeClass.name}.`
      ),
      sel.element
    )
  );

  return () => sel.destroy();
}

function mountClassSubjectWorkspace(
  host,
  { sb, me, subject, activeClass, grouped, schoolTeachers, initialTeacherId, goBack, onTeacherUpdated, onAssignedPost }
) {
  clearEl(host);
  const wrap = h('div', { className: 'kv-shell-manage-wrap is-subview' });
  wrap.dataset.canGoBack = '1';
  host.appendChild(wrap);

  let curTeacherId = initialTeacherId || '';
  const tabs = [
    { key: 'posts', label: 'Bài tập môn' },
    ...(activeClass.isHomeroom && !activeClass.is_archived ? [{ key: 'teacher', label: 'Giáo viên' }] : []),
  ];

  let activeTab = 'posts';
  let subCleanup = null;

  const cleanupSub = () => {
    if (!subCleanup) return;
    try {
      subCleanup();
    } catch {
      // Bỏ qua
    }
    subCleanup = null;
  };

  const subjectHeaderTitle = `Môn ${subject.name} · Lớp ${activeClass.name}`;
  const ws = createManageWorkspace(wrap, {
    title: 'Quản lý môn',
    mobileTitle: subjectHeaderTitle,
    tabs,
    activeTab,
    onTabChange: (key) => {
      activeTab = key;
      renderActiveTab();
    },
    onClose: goBack,
  });

  ws.sidebarExtra.appendChild(
    renderSubjectHead({
      subject,
      name: subject.name,
      isCustom: !!subject.school_id,
      meta: `Lớp ${activeClass.name} · Khối ${subject.grade_id}`,
    })
  );
  ws.setSidebarExtraVisible(true);
  ws.setTopBar({ title: subjectHeaderTitle });

  const renderActiveTab = () => {
    cleanupSub();
    if (activeTab === 'teacher') {
      subCleanup = renderSubjectTeacherTab(ws.bodyHost, {
        sb,
        subject,
        activeClass,
        schoolTeachers,
        currentTeacherId: curTeacherId,
        onTeacherUpdated: (nextId) => {
          curTeacherId = nextId;
          onTeacherUpdated?.(nextId);
        },
      });
      return;
    }

    subCleanup = renderSubjectPostsTab(ws.bodyHost, {
      sb,
      me,
      subject,
      activeClass,
      grouped,
      onAssignedPost,
    });
  };

  renderActiveTab();

  return () => {
    cleanupSub();
    ws.destroy();
  };
}

/**
 * Mở màn quản lý 2 cột cho 1 môn của lớp (gộp giao bài, bài tập môn + báo cáo và phân công giáo viên).
 */
export function openClassSubjectManageView({
  me,
  subject,
  activeClass,
  grouped = [],
  schoolTeachers = [],
  initialTeacherId = '',
  onTeacherUpdated = null,
  onAssignedPost = null,
} = {}) {
  const sb = window.KV_SB;
  if (!sb || !subject?.id || !activeClass?.class_id) return;

  if (getActiveShellPageId()) {
    pushShellSubView({
      title: `Quản lý môn ${subject.name}`,
      hideHeader: true,
      backLabel: 'Quay về',
      loadLabel: `Đang mở quản lý môn ${subject.name}...`,
      render(subCtx) {
        const cleanup = mountClassSubjectWorkspace(subCtx.host, {
          sb,
          me,
          subject,
          activeClass,
          grouped,
          schoolTeachers,
          initialTeacherId,
          goBack: () => popShellSubView(),
          onTeacherUpdated,
          onAssignedPost,
        });
        subCtx.onCleanup(cleanup);
      },
    });
    return;
  }

  openShellPage({
    id: 'class-subject-manage',
    dockKey: 'manage',
    title: `Quản lý môn ${subject.name}`,
    showTitle: false,
    loadLabel: `Đang mở quản lý môn ${subject.name}...`,
    render(pageCtx) {
      const cleanup = mountClassSubjectWorkspace(pageCtx.host, {
        sb,
        me,
        subject,
        activeClass,
        grouped,
        schoolTeachers,
        initialTeacherId,
        goBack: () => closeShellPage(),
        onTeacherUpdated,
        onAssignedPost,
      });
      pageCtx.onCleanup(cleanup);
    },
  });
}
