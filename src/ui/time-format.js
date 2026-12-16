// src/ui/time-format.js — Định dạng thời lượng dùng chung (đồng hồ mm:ss và chữ "x phút y giây").

function toWholeSec(sec, round = Math.floor) {
  return Math.max(0, round(Number(sec) || 0));
}

/**
 * Định dạng số giây thành đồng hồ mm:ss (phút có thể vượt 99).
 * @param {number} sec
 * @returns {string}
 */
export function formatSec(sec) {
  const s = toWholeSec(sec);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Thời gian còn lại dạng mm:ss, cùng định dạng với formatSec. */
export const formatRemainSec = formatSec;

/**
 * Định dạng thời lượng thành chữ dễ đọc: "3 phút 5 giây" hoặc "42 giây".
 * @param {number} sec
 * @param {string} [emptyLabel] chữ hiện khi chưa có dữ liệu (0 giây)
 * @returns {string}
 */
export function formatDuration(sec, emptyLabel = 'Chưa ghi nhận') {
  const n = toWholeSec(sec, Math.round);
  if (!n) return emptyLabel;
  const m = Math.floor(n / 60);
  const s = n % 60;
  return m > 0 ? `${m} phút ${s} giây` : `${s} giây`;
}
