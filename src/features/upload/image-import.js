// src/features/upload/image-import.js — Tách, chuẩn hóa raster, upload hàng loạt ảnh (<= 100 ảnh/tệp) lên content-images & bảo vệ token ảnh qua AI.
import { isSafeStoragePath } from '../editor/doc/doc-sanitize.js';

export const MAX_IMPORTED_IMAGES = 100;
export const MAX_SINGLE_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_DATA_URI_BYTES = 8 * 1024 * 1024;

const DIRECT_UPLOAD_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const CONVERTIBLE_RASTER_MIMES = new Set(['image/gif', 'image/bmp', 'image/x-ms-bmp', 'image/svg+xml']);

const EXT_TO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  jpe: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
  tif: 'image/tiff',
  tiff: 'image/tiff',
};

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/x-ms-bmp': 'bmp',
  'image/svg+xml': 'svg',
};

const KV_IMAGE_MD_RE = /!\[([^\]]*)\]\((?:kv-img:)?([a-zA-Z0-9_-]{8,64}\/[a-zA-Z0-9._-]{1,140})\)/g;
const PENDING_PLACEHOLDER_RE = /\[\[KV_PENDING_IMG_(\d+)\]\]/g;

export function makePendingImagePlaceholder(index) {
  return `[[KV_PENDING_IMG_${index}]]`;
}

export function sanitizeImageAlt(rawAlt, fallback = 'Hình minh họa') {
  const clean = String(rawAlt || '')
    .replace(/[\[\]()\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return clean || fallback;
}

export function guessImageMimeFromPath(pathOrName) {
  const clean = String(pathOrName || '').split('?')[0].split('#')[0];
  const ext = (clean.split('.').pop() || '').toLowerCase();
  return EXT_TO_MIME[ext] || '';
}

function hashShortKey(str) {
  let h1 = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h1 ^= str.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193);
  }
  return `${(h1 >>> 0).toString(36)}_${str.length}`;
}

export function decodeDataImageUri(dataUri) {
  const raw = String(dataUri || '').trim();
  const match = raw.match(/^data:(image\/[a-z0-9.+-]+)(?:;[a-z0-9=._-]+)*;base64,([\s\S]+)$/i);
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const b64 = match[2].replace(/\s+/g, '');
  if (!b64) return null;
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes > MAX_DATA_URI_BYTES) {
    return { mimeType, oversize: true, bytes: null, ext: MIME_TO_EXT[mimeType] || 'png', dedupeKey: `data:${hashShortKey(b64)}` };
  }
  try {
    let bytes;
    if (typeof atob === 'function') {
      const bin = atob(b64);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    } else if (typeof Buffer !== 'undefined') {
      const buf = Buffer.from(b64, 'base64');
      bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } else {
      return null;
    }
    return {
      mimeType,
      oversize: bytes.byteLength > MAX_SINGLE_IMAGE_BYTES,
      bytes,
      ext: MIME_TO_EXT[mimeType] || 'png',
      dedupeKey: `data:${hashShortKey(b64)}`,
    };
  } catch {
    return null;
  }
}

async function convertRasterBytesToPngBlob(bytes, mimeType) {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  const srcBlob = new Blob([bytes], { type: mimeType || 'application/octet-stream' });

  if (typeof createImageBitmap === 'function' && mimeType !== 'image/svg+xml') {
    let bmp = null;
    try {
      bmp = await createImageBitmap(srcBlob);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, bmp.width);
      canvas.height = Math.max(1, bmp.height);
      const ctx2d = canvas.getContext('2d');
      if (!ctx2d) return null;
      ctx2d.drawImage(bmp, 0, 0);
      return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob || null), 'image/png'));
    } catch {
      // Fallback sang HTMLImageElement bên dưới
    } finally {
      bmp?.close?.();
    }
  }

  const objUrl = URL.createObjectURL(srcBlob);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('image_decode_failed'));
      el.src = objUrl;
    });
    const w = Math.max(1, img.naturalWidth || img.width || 0);
    const h = Math.max(1, img.naturalHeight || img.height || 0);
    if (!w || !h) return null;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx2d = canvas.getContext('2d');
    if (!ctx2d) return null;
    ctx2d.drawImage(img, 0, 0, w, h);
    return await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob || null), 'image/png'));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objUrl);
  }
}

async function prepareUploadableFile(asset) {
  if (!asset || asset.oversize) return { status: 'oversize', file: null };
  const bytes = asset.bytes;
  if (!bytes || !bytes.byteLength) return { status: 'unsupported', file: null };

  const mime = String(asset.mimeType || guessImageMimeFromPath(asset.fileName)).toLowerCase();
  const safeBase = String(asset.fileName || 'image')
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 60) || 'image';

  if (DIRECT_UPLOAD_MIMES.has(mime)) {
    if (bytes.byteLength > MAX_SINGLE_IMAGE_BYTES) return { status: 'oversize', file: null };
    const ext = MIME_TO_EXT[mime] || 'png';
    const file = typeof File === 'function'
      ? new File([bytes], `${safeBase}.${ext}`, { type: mime })
      : Object.assign(new Blob([bytes], { type: mime }), { name: `${safeBase}.${ext}`, type: mime });
    return { status: 'ok', file };
  }

  if (CONVERTIBLE_RASTER_MIMES.has(mime)) {
    const pngBlob = await convertRasterBytesToPngBlob(bytes, mime);
    if (!pngBlob) return { status: 'unsupported', file: null };
    if (pngBlob.size > MAX_SINGLE_IMAGE_BYTES) return { status: 'oversize', file: null };
    const file = typeof File === 'function'
      ? new File([pngBlob], `${safeBase}.png`, { type: 'image/png' })
      : Object.assign(pngBlob, { name: `${safeBase}.png`, type: 'image/png' });
    return { status: 'ok', file };
  }

  return { status: 'unsupported', file: null };
}

async function resolveDefaultUploader() {
  const mod = await import('../editor/tiptap/image-upload.js');
  return mod.uploadContentImage;
}

/**
 * Tải hàng loạt ảnh nhúng tách từ .docx/.html lên bucket content-images (khử trùng, concurrency = 3, tối đa 100 ảnh)
 * và thay thế placeholder trong văn bản thành cú pháp ![alt](kv-img:<safePath>).
 */
export async function uploadExtractedImagesAndReplace({
  text = '',
  assets = [],
  onProgress = null,
  signal = null,
  concurrency = 3,
  maxImages = MAX_IMPORTED_IMAGES,
  uploader = null,
} = {}) {
  const rawText = String(text || '');
  const list = Array.isArray(assets) ? assets.filter((a) => a && a.placeholder) : [];
  const report = {
    totalFound: list.length,
    uniqueCount: 0,
    uploadedCount: 0,
    skippedLimitCount: 0,
    skippedOversizeCount: 0,
    skippedUnsupportedCount: 0,
    failedCount: 0,
    warnings: [],
  };

  if (!list.length) {
    return { text: rawText, report };
  }

  // Nhóm theo dedupeKey để chỉ upload mỗi ảnh duy nhất 1 lần
  const uniqueOrder = [];
  const byDedupeKey = new Map();
  for (const asset of list) {
    const key = asset.dedupeKey || asset.placeholder;
    let bucket = byDedupeKey.get(key);
    if (!bucket) {
      bucket = { key, primary: asset, items: [] };
      byDedupeKey.set(key, bucket);
      uniqueOrder.push(bucket);
    }
    bucket.items.push(asset);
  }
  report.uniqueCount = uniqueOrder.length;

  const limit = Math.max(1, Number(maxImages) || MAX_IMPORTED_IMAGES);
  const toProcess = uniqueOrder.slice(0, limit);
  if (uniqueOrder.length > limit) {
    report.skippedLimitCount = uniqueOrder.length - limit;
  }

  const uploadFn = typeof uploader === 'function' ? uploader : await resolveDefaultUploader();
  const pathByDedupeKey = new Map();
  let cursor = 0;
  let done = 0;
  const total = toProcess.length;

  const emitProgress = () => {
    if (typeof onProgress === 'function') {
      onProgress({
        done,
        total,
        uploaded: report.uploadedCount,
        failed: report.failedCount,
      });
    }
  };
  emitProgress();

  const worker = async () => {
    while (cursor < toProcess.length) {
      if (signal?.aborted) return;
      const idx = cursor;
      cursor += 1;
      const bucket = toProcess[idx];
      try {
        const prepared = await prepareUploadableFile(bucket.primary);
        if (prepared.status === 'oversize') {
          report.skippedOversizeCount += 1;
        } else if (prepared.status === 'unsupported' || !prepared.file) {
          report.skippedUnsupportedCount += 1;
        } else {
          const uploadedPath = await uploadFn(prepared.file);
          const safePath = isSafeStoragePath(uploadedPath);
          if (safePath) {
            pathByDedupeKey.set(bucket.key, safePath);
            report.uploadedCount += 1;
          } else {
            report.failedCount += 1;
          }
        }
      } catch {
        report.failedCount += 1;
      } finally {
        done += 1;
        emitProgress();
      }
    }
  };

  const poolSize = Math.max(1, Math.min(concurrency, toProcess.length));
  await Promise.all(Array.from({ length: poolSize }, () => worker()));

  const assetByPlaceholder = new Map();
  for (const asset of list) {
    assetByPlaceholder.set(asset.placeholder, asset);
  }

  const replacedText = rawText
    .replace(PENDING_PLACEHOLDER_RE, (full) => {
      const asset = assetByPlaceholder.get(full);
      if (!asset) return '';
      const key = asset.dedupeKey || asset.placeholder;
      const safePath = pathByDedupeKey.get(key);
      if (!safePath) return '';
      const alt = sanitizeImageAlt(asset.alt, 'Hình minh họa');
      return `![${alt}](kv-img:${safePath})`;
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (report.skippedLimitCount > 0) {
    report.warnings.push(`Tệp có quá ${limit} hình ảnh: đã bỏ qua ${report.skippedLimitCount} ảnh vượt giới hạn.`);
  }
  if (report.skippedOversizeCount > 0) {
    report.warnings.push(`Đã bỏ qua ${report.skippedOversizeCount} hình ảnh lớn hơn 5 MB.`);
  }
  if (report.skippedUnsupportedCount > 0) {
    report.warnings.push(`Có ${report.skippedUnsupportedCount} hình ảnh định dạng cũ (như EMF/WMF) trình duyệt không hỗ trợ, hãy chèn lại thủ công nếu cần.`);
  }
  if (report.failedCount > 0) {
    report.warnings.push(`Không thể tải lên ${report.failedCount} hình ảnh do lỗi mạng hoặc phiên đăng nhập.`);
  }

  return { text: replacedText, report };
}

/**
 * Thay thế tạm ![alt](kv-img:<safePath>) bằng [[KV_IMG_k]] trước khi gửi văn bản sang AI
 * để tránh AI cắt xén, dịch hoặc làm sai đường dẫn ảnh.
 */
export function maskKvImagesForAi(text) {
  const tokenToMarkdown = new Map();
  const markdownToToken = new Map();
  let seq = 0;

  const maskedText = String(text || '').replace(KV_IMAGE_MD_RE, (full, alt, rawPath) => {
    const safePath = isSafeStoragePath(rawPath);
    if (!safePath) return full;
    const normalizedMd = `![${sanitizeImageAlt(alt, 'Hình minh họa')}](kv-img:${safePath})`;
    let token = markdownToToken.get(normalizedMd);
    if (!token) {
      seq += 1;
      token = `[[KV_IMG_${seq}]]`;
      markdownToToken.set(normalizedMd, token);
      tokenToMarkdown.set(token, normalizedMd);
    }
    return token;
  });

  return { maskedText, tokenToMarkdown };
}

export function restoreKvImagesInText(text, tokenToMarkdown) {
  if (!tokenToMarkdown || tokenToMarkdown.size === 0) return String(text || '');
  const str = String(text || '');
  if (!/kv_img_\d+/i.test(str)) return str;
  return str.replace(/\[\[\s*KV_IMG_(\d+)\s*\]\]/gi, (full, num) => {
    const canonical = `[[KV_IMG_${num}]]`;
    return tokenToMarkdown.get(canonical) || full;
  });
}

function restoreKvImagesInAiPayloadDeep(value, tokenToMarkdown) {
  if (!tokenToMarkdown || tokenToMarkdown.size === 0 || value == null) return value;
  if (typeof value === 'string') return restoreKvImagesInText(value, tokenToMarkdown);
  if (Array.isArray(value)) return value.map((item) => restoreKvImagesInAiPayloadDeep(item, tokenToMarkdown));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = restoreKvImagesInAiPayloadDeep(v, tokenToMarkdown);
    }
    return out;
  }
  return value;
}

export function restoreKvImagesInAiResult(result, tokenToMarkdown) {
  return restoreKvImagesInAiPayloadDeep(result, tokenToMarkdown);
}
