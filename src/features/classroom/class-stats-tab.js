// src/features/classroom/class-stats-tab.js — Điều phối tab "Thống kê lớp" theo đúng vai trò (Quản lý lớp, Bài đã giao, Điểm mạnh & yếu).
import { h, clearEl } from '../../ui/dom.js';
import { renderHomeroomTaskProgressView } from './class-stats-homeroom.js';
import { renderTeacherAssignmentsStatsView } from './class-stats-teacher-list.js';
import { renderClassMasteryView } from './class-mastery-tab.js';

function buildRoleModeTabs(isHomeroom, activeMode, onChange) {
  const tabs = isHomeroom
    ? [
        { key: 'homeroom', label: 'Tiến độ lớp' },
        { key: 'teacher', label: 'Bài tôi đã giao' },
        { key: 'mastery', label: 'Điểm mạnh & yếu' },
      ]
    : [
        { key: 'teacher', label: 'Bài tôi đã giao' },
        { key: 'mastery', label: 'Điểm mạnh & yếu' },
      ];
  return h(
    'div',
    { className: 'kv-subtabs' },
    tabs.map((t) =>
      h(
        'button',
        {
          type: 'button',
          className: `kv-subtab${activeMode === t.key ? ' is-active' : ''}`,
          onClick: () => onChange(t.key),
        },
        t.label
      )
    )
  );
}

/**
 * Dựng tab "Thống kê lớp" trong màn Lớp của tôi:
 * - Quản lý lớp (GVCN): Tiến độ lớp, Bài tôi đã giao, Điểm mạnh & yếu theo bài học.
 * - Giáo viên bộ môn: Bài tôi đã giao (xem chi tiết từng bài), Điểm mạnh & yếu theo bài học.
 */
export async function renderClassStatsTab({ sb, activeClass, bodyHost, ws, setSubCleanup }) {
  ws.setTopBar({ title: `Thống kê · Lớp ${activeClass.name}` });
  clearEl(bodyHost);

  const isHomeroom = Boolean(activeClass.isHomeroom);
  let activeMode = isHomeroom ? 'homeroom' : 'teacher';
  let viewCleanup = null;

  const modeBarHost = h('div', { className: 'kv-app-stack', style: { gap: '8px' } });
  const viewHost = h('div', { className: 'kv-app-stack' });

  const cleanupView = () => {
    if (!viewCleanup) return;
    try {
      viewCleanup();
    } catch {
      // Bỏ qua
    }
    viewCleanup = null;
  };

  const renderMode = () => {
    cleanupView();
    clearEl(modeBarHost);
    modeBarHost.appendChild(
      buildRoleModeTabs(isHomeroom, activeMode, (nextMode) => {
        if (nextMode === activeMode) return;
        activeMode = nextMode;
        renderMode();
      })
    );

    if (activeMode === 'homeroom' && isHomeroom) {
      viewCleanup = renderHomeroomTaskProgressView({ sb, activeClass, host: viewHost });
    } else if (activeMode === 'mastery') {
      viewCleanup = renderClassMasteryView({ sb, activeClass, host: viewHost });
    } else {
      viewCleanup = renderTeacherAssignmentsStatsView({ sb, activeClass, host: viewHost });
    }
  };

  setSubCleanup(() => cleanupView());
  bodyHost.append(modeBarHost, viewHost);
  renderMode();
}
