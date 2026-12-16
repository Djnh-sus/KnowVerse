// src/features/classroom/class-stats-tab.js — Điều phối tab "Thống kê lớp" theo đúng vai trò (Quản lý lớp, Bài đã giao, Điểm mạnh & yếu).
import { createSlidingTabs } from '../../ui/select.js';
import { h, clearEl } from '../../ui/dom.js';
import { renderHomeroomTaskProgressView } from './class-stats-homeroom.js';
import { renderTeacherAssignmentsStatsView } from './class-stats-teacher-list.js';
import { renderClassMasteryView } from './class-mastery-tab.js';

/**
 * Dựng tab "Thống kê lớp" trong màn Lớp của tôi:
 * - Quản lý lớp (GVCN): Tiến độ lớp, Bài tôi đã giao, Điểm mạnh & yếu theo bài học.
 * - Giáo viên bộ môn: Bài tôi đã giao (xem chi tiết từng bài), Điểm mạnh & yếu theo bài học.
 */
export async function renderClassStatsTab({ sb, activeClass, bodyHost, ws, setSubCleanup }) {
  ws.setTopBar({ title: `Thống kê · Lớp ${activeClass.name}` });
  clearEl(bodyHost);

  const isHomeroom = Boolean(activeClass.isHomeroom);
  const modeItems = isHomeroom
    ? [
        { key: 'homeroom', label: 'Tiến độ lớp' },
        { key: 'teacher', label: 'Bài tôi đã giao' },
        { key: 'mastery', label: 'Điểm mạnh & yếu' },
      ]
    : [
        { key: 'teacher', label: 'Bài tôi đã giao' },
        { key: 'mastery', label: 'Điểm mạnh & yếu' },
      ];

  let activeMode = modeItems[0].key;
  let viewCleanup = null;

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

  const renderActiveView = () => {
    cleanupView();
    if (activeMode === 'homeroom' && isHomeroom) {
      viewCleanup = renderHomeroomTaskProgressView({ sb, activeClass, host: viewHost });
    } else if (activeMode === 'mastery') {
      viewCleanup = renderClassMasteryView({ sb, activeClass, host: viewHost });
    } else {
      viewCleanup = renderTeacherAssignmentsStatsView({ sb, activeClass, host: viewHost });
    }
  };

  const tabs = createSlidingTabs({
    items: modeItems,
    activeKey: activeMode,
    ariaLabel: 'Chọn chế độ thống kê lớp',
    onChange(nextMode) {
      if (nextMode === activeMode) return;
      activeMode = nextMode;
      renderActiveView();
    },
  });

  setSubCleanup(() => {
    cleanupView();
    tabs.destroy();
  });

  bodyHost.append(tabs.element, viewHost);
  renderActiveView();
}
