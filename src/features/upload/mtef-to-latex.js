// src/features/upload/mtef-to-latex.js — Facade giải mã công thức MathType OLE2 (Equation Native / MTEF v3 & v5) sang LaTeX.
// Không phụ thuộc gói ngoài; an toàn tuyệt đối (không bao giờ throw trên dữ liệu nhị phân hỏng).

import { extractMtefPayload, toUint8Array } from './mtef/ole2-cfbf.js';
import { parseMtefBytes } from './mtef/mtef-parser.js';

/**
 * Giải mã buffer nhị phân `word/embeddings/oleObject*.bin` (OLE2 Equation Native / MTEF v3-v5) sang LaTeX.
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {{ ok: boolean, latex: string, partial: boolean, reason?: string }}
 */
export function decodeMathTypeOleToLatex(bytes) {
  try {
    const buf = toUint8Array(bytes);
    const { mtefBytes, reason } = extractMtefPayload(buf);
    if (!mtefBytes) {
      return { ok: false, latex: '', partial: false, reason };
    }
    return parseMtefBytes(mtefBytes);
  } catch (err) {
    return {
      ok: false,
      latex: '',
      partial: false,
      reason: `decode_exception:${err?.message || 'unknown'}`,
    };
  }
}
