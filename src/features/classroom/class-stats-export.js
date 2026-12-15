// src/features/classroom/class-stats-export.js — Tạo và tải tệp CSV (UTF-8 BOM) cho thống kê chi tiết 1 bài giao.
import { formatDateTime } from '../../ui/dom.js';
import { showToast } from '../../ui/toast.js';

const STATUS_TEXT = {
  submitted: 'Đã nộp',
  late: 'Nộp trễ',
  missing: 'Chưa làm',
};

function escapeCsvCell(val) {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildSafeFilename(className, postTitle) {
  const raw = `thong-ke-${className || 'lop'}-${postTitle || 'bai-giao'}`
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  return `${raw || 'thong-ke-bai-giao'}.csv`;
}

/**
 * Xuất bảng kết quả học sinh của 1 bài giao ra tệp CSV đọc tốt trên Excel tiếng Việt.
 * @param {{ className: string, postTitle: string, students: Array<object> }} opts
 */
export function exportAssignmentStatsCsv({ className, postTitle, students = [] }) {
  if (!Array.isArray(students) || !students.length) {
    showToast('Chưa có dữ liệu học sinh để xuất tệp.');
    return;
  }

  const header = ['STT', 'Học sinh', 'Trạng thái', 'Điểm', 'Số câu đúng', 'Tổng câu', 'Thời gian (giây)', 'Lần rời tab', 'Thời điểm nộp'];
  const lines = [header.map(escapeCsvCell).join(',')];

  students.forEach((st, idx) => {
    const row = [
      idx + 1,
      st.name || 'Học sinh',
      STATUS_TEXT[st.status] || st.status || '',
      st.score != null ? st.score : '',
      st.correct_count != null ? st.correct_count : '',
      st.question_count != null ? st.question_count : '',
      st.duration_sec != null ? st.duration_sec : '',
      Number(st.tab_switch_count || 0),
      st.submitted_at ? formatDateTime(st.submitted_at) : '',
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  });

  const csvBody = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvBody], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = buildSafeFilename(className, postTitle);
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Đã xuất tệp CSV kết quả bài giao.');
}
