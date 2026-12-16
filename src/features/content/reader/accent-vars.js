// src/features/content/reader/accent-vars.js — Biến màu nhấn theo môn học cho các màn đọc bài.
import { buildSubjectPageVars } from '../../../app/subject-backdrop.js';

/**
 * Tạo bộ biến CSS màu nhấn theo tên môn để tô màu khung đọc bài.
 * @param {string} subjectName
 */
export function buildSubjectAccentVars(subjectName) {
  return buildSubjectPageVars(subjectName);
}
