// src/features/classroom/class-stats-teacher-list.js — Danh sách từng bài đã giao của giáo viên (chọn 1 bài để xem thống kê chi tiết).
import { translateError } from '../../app/errors.js';
import { createFlexHeadRow, createGroupedMetaLines } from '../../ui/list-rows.js';
import { h, clearEl, formatDateTime, renderStateBox, swapLoadingToContent } from '../../ui/dom.js';
import { renderClassPostReportView } from './class-post-manage-stats.js';

const SECTION_VI = {
  'ly-thuyet': 'Lý thuyết',
  'tu-luyen': 'Luyện tập',
  'tai-len': 'Tóm tắt',
};

function buildTeacherAssignmentCard(post, onOpenDetail) {
  const secLabel = SECTION_VI[post.section] || (post.contrib_kind === 'quiz' ? 'Luyện tập' : 'Bài giao');
  const doneTxt = `Đã làm ${Number(post.done_count || 0)}/${Number(post.total_students || 0)}`;
  const avgTxt = post.avg_score != null ? `Điểm TB ${post.avg_score}/10` : '';
  const dueTxt = post.due_at ? `Hạn ${formatDateTime(post.due_at)}` : 'Không đặt hạn';

  const metaNode = createGroupedMetaLines([
    [post.subject_name, secLabel, post.question_count > 0 ? `${post.question_count} câu` : ''],
    [doneTxt, avgTxt, dueTxt],
  ]);

  const openBtn = h(
    'button',
    {
      type: 'button',
      className: 'kv-app-btn is-primary is-sm',
      onClick: () => onOpenDetail(post),
    },
    'Xem báo cáo'
  );

  return h(
    'div',
    { className: 'kv-app-card' },
    createFlexHeadRow({
      alignTop: true,
      multiAction: false,
      main: [
        h('h4', { className: 'kv-app-card-title', style: { marginBottom: '4px' } }, post.title || 'Bài giao lớp'),
        metaNode,
      ],
      right: openBtn,
    })
  );
}

/**
 * Dựng danh sách từng bài giáo viên đã giao cho lớp. Bấm 1 bài để xem thống kê riêng bài đó.
 * @param {{ sb: object, activeClass: object, host: HTMLElement }} ctx
 * @returns {() => void}
 */
export function renderTeacherAssignmentsStatsView({ sb, activeClass, host }) {
  clearEl(host);
  let reqSeq = 0;
  let childCleanup = null;
  let cachedPosts = [];

  const cleanupChild = () => {
    if (!childCleanup) return;
    try {
      childCleanup();
    } catch {
      // Bỏ qua
    }
    childCleanup = null;
  };

  const showDetail = (post) => {
    cleanupChild();
    childCleanup = renderClassPostReportView({
      sb,
      postId: post.post_id || post.id,
      postTitle: post.title || 'Bài giao lớp',
      host,
      onBack: () => showList(),
    });
  };

  const showList = () => {
    cleanupChild();
    clearEl(host);
    if (!cachedPosts.length) {
      host.appendChild(renderStateBox('empty', 'Bạn chưa giao bài nào cho lớp này.'));
      return;
    }

    host.appendChild(
      h(
        'p',
        { className: 'kv-app-meta', style: { margin: '0 0 2px' } },
        'Chọn một bài giao để xem báo cáo chi tiết.'
      )
    );
    cachedPosts.forEach((post) => {
      host.appendChild(buildTeacherAssignmentCard(post, showDetail));
    });
  };

  async function loadList() {
    const mySeq = ++reqSeq;
    clearEl(host);
    host.appendChild(renderStateBox('loading', 'Đang tải danh sách bài bạn đã giao...'));
    try {
      const { data, error } = await sb.rpc('teacher_class_assignments_stats', {
        p_class: activeClass.class_id,
      });
      if (mySeq !== reqSeq) return;
      if (error) throw error;
      cachedPosts = Array.isArray(data) ? data : [];
      await swapLoadingToContent(host, () => showList());
    } catch (err) {
      if (mySeq !== reqSeq) return;
      clearEl(host);
      host.appendChild(renderStateBox('error', translateError(err, 'Không tải được danh sách bài đã giao.')));
    }
  }

  loadList();

  return () => {
    reqSeq += 1;
    cleanupChild();
  };
}
