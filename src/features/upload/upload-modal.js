// src/features/upload/upload-modal.js — Hợp nhất entry Tải lên vào giao diện Tạo & Tải bài thống nhất (editor-modal.js).
import { openCreateContributionModal } from '../editor/editor-modal.js';

export function openUploadModal(ctx = {}) {
  openCreateContributionModal(ctx);
}

export function initUploadFeature() {
  window.KV_UPLOAD = {
    openUploadModal,
  };
}
