// src/features/upload/mtef/mtef-parser.js — Lõi giải mã nhị phân MTEF v3 & v5 (dùng chung cấu trúc danh sách, template, pile, matrix).

import { KNOWN_MATH_FUNCS, applyEmbellishments, mapMtCodeToLatex } from './tables.js';
import { renderTemplate } from './templates.js';

const MAX_PARSE_DEPTH = 64;
const MAX_OBJECT_LIST_ITEMS = 4096;
const MAX_EMBELL_ITEMS = 32;
const MAX_MATRIX_DIM = 64;
const TEX_INPUT_PREFIX = 'TeX Input Language\0';

class BinaryReader {
  constructor(bytes) {
    this.bytes = bytes;
    this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
    this.len = bytes.length;
  }

  eof() {
    return this.pos >= this.len;
  }

  remaining() {
    return Math.max(0, this.len - this.pos);
  }

  readU8() {
    if (this.pos >= this.len) return 0;
    return this.bytes[this.pos++];
  }

  readU16() {
    if (this.pos + 2 > this.len) {
      this.pos = this.len;
      return 0;
    }
    const v = this.dv.getUint16(this.pos, true);
    this.pos += 2;
    return v;
  }

  readI16() {
    if (this.pos + 2 > this.len) {
      this.pos = this.len;
      return 0;
    }
    const v = this.dv.getInt16(this.pos, true);
    this.pos += 2;
    return v;
  }

  readUnsignedInt() {
    const b = this.readU8();
    if (b === 0xff) return this.readU16();
    return b;
  }

  readSignedInt() {
    const b = this.readU8();
    if (b === 0xff) return this.readI16();
    return b - 128;
  }

  readCString() {
    let out = '';
    while (this.pos < this.len) {
      const b = this.bytes[this.pos++];
      if (b === 0) break;
      out += String.fromCharCode(b);
    }
    return out;
  }

  skip(n) {
    this.pos = Math.min(this.len, this.pos + Math.max(0, n));
  }

  readNudge() {
    const dx = this.readU8();
    const dy = this.readU8();
    if (dx === 128 && dy === 128) {
      this.skip(4);
    }
  }

  skipNibbleArray(count) {
    let seenF = 0;
    let nibbleCount = 0;
    while (seenF < count && this.pos < this.len) {
      const byte = this.readU8();
      const hi = (byte >> 4) & 0x0f;
      const lo = byte & 0x0f;
      nibbleCount += 1;
      if (hi === 0x0f) {
        seenF += 1;
        if (seenF >= count) break;
      }
      nibbleCount += 1;
      if (lo === 0x0f) {
        seenF += 1;
        if (seenF >= count) break;
      }
    }
    return nibbleCount;
  }
}

function joinLineItems(items) {
  let out = '';
  for (const it of items) {
    if (!it) continue;
    if (it.kind === 'script') {
      if (it.attach === 'sub' && it.sub) out += `_{${it.sub}}`;
      else if (it.attach === 'sup' && it.sup) out += `^{${it.sup}}`;
      else if (it.attach === 'subsup') {
        if (it.sub) out += `_{${it.sub}}`;
        if (it.sup) out += `^{${it.sup}}`;
      }
    } else if (it.latex) {
      // Tránh dính lệnh LaTeX kết thúc chữ cái với chữ cái kế tiếp (vd: `\alpha` + `x` -> `\alpha x`)
      if (/\\[a-zA-Z]+$/.test(out) && /^[a-zA-Z]/.test(it.latex)) {
        out += ' ';
      }
      out += it.latex;
    }
  }
  return out;
}

function cleanupLatex(raw) {
  let s = String(raw || '');
  // Gộp chữ cái tên hàm toán chuẩn (sin, cos, lim, log, ln, tan, cot...) khi MathType tách từng ký tự CHAR
  s = s.replace(
    /(?<![\\a-zA-Z])(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|ln|lg|lim|max|min|sup|inf|det|gcd|exp)(?![a-zA-Z])/g,
    (m) => (KNOWN_MATH_FUNCS.has(m) ? `\\${m}` : m)
  );
  // Chuẩn hóa khoảng trắng quanh lệnh LaTeX và dấu câu
  return s
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:)\]}])/g, '$1')
    .replace(/([(\[{])\s+/g, '$1')
    .replace(/\s+\^/g, '^')
    .replace(/\s+_/g, '_')
    .replace(
      /\\(alpha|beta|gamma|delta|Delta|pi|sigma|Sigma|omega|Omega|theta|lambda|mu|varphi|phi|in|notin|subset|subseteq|cup|cap|le|ge|ne|pm|times|div|cdot|to|Rightarrow|Leftrightarrow|infty|forall|exists|partial|nabla|perp|parallel|angle|triangle|emptyset)\s+(?=[0-9,.;:)\]}^_+\-=<>|])/g,
      '\\$1'
    )
    .trim();
}

function skipRuler(r) {
  const nStops = r.readU8();
  r.skip(nStops * 3);
}

function skipOptionalRuler(r, isV3) {
  const nextTag = r.readU8();
  const rulerType = isV3 ? nextTag & 0x0f : nextTag;
  if (rulerType === 7) skipRuler(r);
  else r.pos -= 1;
}

function skipSizeRecord(r) {
  const lsize = r.readU8();
  if (lsize === 101) {
    r.readI16();
  } else if (lsize === 100) {
    r.readU8();
    r.readI16();
  } else {
    r.readU8();
  }
}

function readVariation(r) {
  let variation = r.readU8();
  if (variation & 0x80) {
    variation = (variation & 0x7f) | (r.readU8() << 8);
  }
  return variation;
}

function readEmbellListV5(r, ctx) {
  const list = [];
  let guard = 0;
  while (!r.eof() && guard < MAX_EMBELL_ITEMS) {
    guard += 1;
    const tag = r.readU8();
    if (tag === 0) break;
    if (tag === 6) {
      const opts = r.readU8();
      if (opts & 0x08) r.readNudge();
      list.push(r.readU8());
    } else if (tag === 15) {
      r.readUnsignedInt();
    } else if (tag === 9) {
      skipSizeRecord(r);
    } else if (tag < 10 || tag > 14) {
      ctx.partial = true;
      ctx.reasons.add(`embell_tag_${tag}`);
      break;
    }
  }
  return list;
}

function readEmbellListV3(r, ctx) {
  const list = [];
  let guard = 0;
  while (!r.eof() && guard < MAX_EMBELL_ITEMS) {
    guard += 1;
    const tag = r.readU8();
    const recType = tag & 0x0f;
    if (recType === 0) break;
    if (recType === 6) {
      if (tag & 0x80) r.readNudge();
      list.push(r.readU8());
    } else {
      ctx.partial = true;
      break;
    }
  }
  return list;
}

function readFutureRecordV5(r, tag, ctx) {
  const len = r.readUnsignedInt();
  if (tag === 102 && len > 20 && r.pos + len <= r.len) {
    const slice = r.bytes.subarray(r.pos, r.pos + len);
    let matches = true;
    for (let i = 0; i < TEX_INPUT_PREFIX.length; i += 1) {
      if (slice[i] !== TEX_INPUT_PREFIX.charCodeAt(i)) {
        matches = false;
        break;
      }
    }
    if (matches) {
      let tex = '';
      for (let i = TEX_INPUT_PREFIX.length; i < slice.length; i += 1) {
        if (slice[i] === 0) break;
        tex += String.fromCharCode(slice[i]);
      }
      if (tex.trim()) ctx.embeddedTex = tex.trim();
    }
  }
  r.skip(len);
}

function readCharRecordV5(r, ctx) {
  const opts = r.readU8();
  if (opts & 0x08) r.readNudge();
  const typeface = r.readSignedInt();
  const mtcode = (opts & 0x20) ? 0 : r.readU16();

  let fontPos8 = null;
  if (opts & 0x04) fontPos8 = r.readU8();
  if (opts & 0x10) {
    const fp16 = r.readU16();
    if (fontPos8 == null) fontPos8 = fp16 & 0xff;
  }

  const embells = (opts & 0x01) ? readEmbellListV5(r, ctx) : [];
  const fontName = typeface < 0 ? ctx.fonts.get(-typeface) || '' : '';
  let ch = mapMtCodeToLatex(mtcode, fontPos8, fontName, typeface);
  if (ch && embells.length) ch = applyEmbellishments(ch, embells);
  return ch ? { kind: 'char', latex: ch } : null;
}

function readCharRecordV3(r, tag, hasNudge, ctx) {
  if (hasNudge) r.readNudge();
  const typeface = r.readU8() - 128;
  const charCode = r.readU16();
  const embells = (tag & 0x10) ? readEmbellListV3(r, ctx) : [];
  const fontName = typeface < 0 ? ctx.fonts.get(-typeface) || '' : '';
  let ch = mapMtCodeToLatex(charCode > 0xff ? charCode : 0, charCode & 0xff, fontName, typeface);
  if (ch && embells.length) ch = applyEmbellishments(ch, embells);
  return ch ? { kind: 'char', latex: ch } : null;
}

function readLineItem(r, ctx, isV3, flags) {
  if (flags.hasNudge) r.readNudge();
  if (flags.hasLineSpacing) r.readU16();
  if (flags.hasRuler) skipOptionalRuler(r, isV3);
  if (flags.isNull) return { kind: 'line', latex: '' };
  const children = readObjectList(r, ctx, isV3, true);
  return { kind: 'line', latex: joinLineItems(children) };
}

function readTemplateItem(r, ctx, isV3, hasNudge) {
  if (hasNudge) r.readNudge();
  const selector = r.readU8();
  const variation = readVariation(r);
  r.readU8(); // template-specific options
  const slots = readObjectList(r, ctx, isV3, true);
  const rendered = renderTemplate(selector, variation, slots, ctx);
  if (rendered && typeof rendered === 'object' && rendered.attach) {
    return { kind: 'script', ...rendered };
  }
  if (typeof rendered === 'string') {
    return { kind: 'tmpl', latex: rendered };
  }
  return null;
}

function readPileItem(r, ctx, isV3, hasNudge, hasRuler) {
  if (hasNudge) r.readNudge();
  r.skip(2); // halign, valign
  if (hasRuler) skipOptionalRuler(r, isV3);
  const rows = readObjectList(r, ctx, isV3, true).map((it) => it.latex.trim()).filter(Boolean);
  const latex = rows.length > 1 ? `\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}` : (rows[0] || '');
  return { kind: 'pile', rows, latex };
}

function readMatrixItem(r, ctx, isV3, hasNudge) {
  if (hasNudge) r.readNudge();
  r.skip(3); // valign, h_just, v_just
  const rows = r.readU8();
  const cols = r.readU8();
  r.skip(Math.ceil(((rows + 1) * 2) / 8));
  r.skip(Math.ceil(((cols + 1) * 2) / 8));
  const cells = readObjectList(r, ctx, isV3, true);

  // Trần an toàn kích thước ma trận 1..64 chống nổ bộ nhớ trên dữ liệu nhị phân hỏng (cả v5 lẫn v3)
  if (rows <= 0 || cols <= 0 || rows > MAX_MATRIX_DIM || cols > MAX_MATRIX_DIM) {
    ctx.partial = true;
    const prefix = isV3 ? 'v3_invalid_matrix_dim_' : 'invalid_matrix_dim_';
    ctx.reasons.add(`${prefix}${rows}x${cols}`);
    const fallbackCells = cells.map((it) => it?.latex?.trim()).filter(Boolean);
    if (!fallbackCells.length) return null;
    return { kind: 'matrix', rows: fallbackCells, cols: 1, latex: fallbackCells.join(' ') };
  }

  const rowStrs = [];
  for (let ri = 0; ri < rows; ri += 1) {
    const rowCells = [];
    for (let ci = 0; ci < cols; ci += 1) {
      rowCells.push(cells[ri * cols + ci]?.latex?.trim() || '');
    }
    rowStrs.push(rowCells.join(' & '));
  }
  return {
    kind: 'matrix',
    rows: rowStrs,
    cols,
    latex: `\\begin{matrix} ${rowStrs.join(' \\\\ ')} \\end{matrix}`,
  };
}

function skipColorDefV5(r) {
  const opts = r.readU8();
  const comps = (opts & 0x01) ? 4 : 3;
  r.skip(comps * 2);
  if (opts & 0x04) r.readCString();
}

function skipEqnPrefsV5(r) {
  r.readU8(); // options
  const nSizes = r.readU8();
  r.skipNibbleArray(nSizes);
  const nSpacings = r.readU8();
  r.skipNibbleArray(nSpacings);
  const nStyles = r.readU8();
  for (let sIdx = 0; sIdx < nStyles && !r.eof(); sIdx += 1) {
    const fIdx = r.readUnsignedInt();
    if (fIdx !== 0) r.readU8(); // char_style
  }
}

function dispatchV5Record(r, tag, ctx, items) {
  if (tag >= 100) {
    readFutureRecordV5(r, tag, ctx);
    return true;
  }

  switch (tag) {
    case 1: { // LINE
      const opts = r.readU8();
      items.push(
        readLineItem(r, ctx, false, {
          hasNudge: (opts & 0x08) !== 0,
          hasLineSpacing: (opts & 0x04) !== 0,
          hasRuler: (opts & 0x02) !== 0,
          isNull: (opts & 0x01) !== 0,
        })
      );
      return true;
    }
    case 2: { // CHAR
      const item = readCharRecordV5(r, ctx);
      if (item) items.push(item);
      return true;
    }
    case 3: { // TMPL
      const opts = r.readU8();
      const item = readTemplateItem(r, ctx, false, (opts & 0x08) !== 0);
      if (item) items.push(item);
      return true;
    }
    case 4: { // PILE
      const opts = r.readU8();
      items.push(readPileItem(r, ctx, false, (opts & 0x08) !== 0, (opts & 0x02) !== 0));
      return true;
    }
    case 5: { // MATRIX
      const opts = r.readU8();
      const item = readMatrixItem(r, ctx, false, (opts & 0x08) !== 0);
      if (item) items.push(item);
      return true;
    }
    case 6: { // EMBELL standalone
      const opts = r.readU8();
      if (opts & 0x08) r.readNudge();
      r.readU8();
      return true;
    }
    case 7: // RULER
      skipRuler(r);
      return true;
    case 8: // FONT_STYLE_DEF
      r.readUnsignedInt();
      r.readU8();
      return true;
    case 9: // SIZE
      skipSizeRecord(r);
      return true;
    case 10: // FULL
    case 11: // SUB
    case 12: // SUB2
    case 13: // SYM
    case 14: // SUBSYM
      return true;
    case 15: // COLOR
      r.readUnsignedInt();
      return true;
    case 16: // COLOR_DEF
      skipColorDefV5(r);
      return true;
    case 17: { // FONT_DEF
      r.readUnsignedInt(); // enc_def_index
      const name = r.readCString();
      ctx.fontCount += 1;
      ctx.fonts.set(ctx.fontCount, name);
      return true;
    }
    case 18: // EQN_PREFS
      skipEqnPrefsV5(r);
      return true;
    case 19: // ENCODING_DEF
      r.readCString();
      return true;
    default:
      ctx.partial = true;
      ctx.reasons.add(`unknown_tag_${tag}`);
      return false;
  }
}

function dispatchV3Record(r, tag, ctx, items) {
  const recType = tag & 0x0f;
  const hasNudge = (tag & 0x80) !== 0;

  switch (recType) {
    case 1: // SLOT / LINE
      items.push(
        readLineItem(r, ctx, true, {
          hasNudge,
          hasLineSpacing: (tag & 0x40) !== 0,
          hasRuler: (tag & 0x20) !== 0,
          isNull: (tag & 0x10) !== 0,
        })
      );
      return true;
    case 2: { // CHAR
      const item = readCharRecordV3(r, tag, hasNudge, ctx);
      if (item) items.push(item);
      return true;
    }
    case 3: { // TMPL
      const item = readTemplateItem(r, ctx, true, hasNudge);
      if (item) items.push(item);
      return true;
    }
    case 4: // PILE
      items.push(readPileItem(r, ctx, true, hasNudge, (tag & 0x20) !== 0));
      return true;
    case 5: { // MATRIX
      const item = readMatrixItem(r, ctx, true, hasNudge);
      if (item) items.push(item);
      return true;
    }
    case 6: // EMBELL
      if (hasNudge) r.readNudge();
      r.readU8();
      return true;
    case 7: // RULER
      skipRuler(r);
      return true;
    case 8: { // FONT
      const tface = r.readU8();
      r.readU8(); // style
      const name = r.readCString();
      ctx.fonts.set(tface, name);
      return true;
    }
    case 9: // SIZE
      skipSizeRecord(r);
      return true;
    case 10:
    case 11:
    case 12:
    case 13:
    case 14:
      return true;
    default:
      ctx.partial = true;
      ctx.reasons.add(`v3_unknown_tag_${recType}`);
      return false;
  }
}

function readObjectList(r, ctx, isV3, stopAtEnd = true) {
  if (ctx.depth > MAX_PARSE_DEPTH) {
    ctx.partial = true;
    ctx.reasons.add('max_depth');
    return [];
  }
  ctx.depth += 1;
  const items = [];
  let guard = 0;

  while (!r.eof() && guard < MAX_OBJECT_LIST_ITEMS) {
    guard += 1;
    const tag = r.readU8();
    const endMarker = isV3 ? (tag & 0x0f) === 0 : tag === 0;
    if (endMarker) {
      if (stopAtEnd) break;
      continue;
    }
    const ok = isV3
      ? dispatchV3Record(r, tag, ctx, items)
      : dispatchV5Record(r, tag, ctx, items);
    if (!ok) break;
  }

  ctx.depth -= 1;
  return items;
}

function formatParseResult(latex, ctx) {
  return {
    ok: Boolean(latex),
    latex,
    partial: ctx.partial,
    reason: ctx.reasons.size ? Array.from(ctx.reasons).join(',') : undefined,
  };
}

export function parseMtefV5(mtefBytes) {
  const r = new BinaryReader(mtefBytes);
  const version = r.readU8();
  r.skip(4); // platform, product, productVersion, productSubversion
  r.readCString(); // applicationKey e.g. DSMT4 / DSMT7
  r.readU8(); // equationOptions

  const ctx = {
    version,
    partial: false,
    reasons: new Set(),
    fonts: new Map(), // fontDefIndex (1-based) -> name
    fontCount: 0,
    embeddedTex: '',
    depth: 0,
  };

  const topItems = readObjectList(r, ctx, false, false);
  let latex = cleanupLatex(joinLineItems(topItems));

  // Nếu MTEF không dựng được hoặc partial mà lại có TeX Input Language nhúng sẵn trong bản ghi 0x66
  if ((!latex || ctx.partial) && ctx.embeddedTex) {
    const cleanedTex = cleanupLatex(
      ctx.embeddedTex
        .replace(/^\{\{([\s\S]+)\}\}$/, '$1')
        .replace(/^\{([^{}]+)\}$/, '$1')
    );
    if (cleanedTex) {
      latex = cleanedTex;
      ctx.partial = false;
    }
  }

  return formatParseResult(latex, ctx);
}

export function parseMtefV3(mtefBytes) {
  const r = new BinaryReader(mtefBytes);
  r.skip(5); // version, platform, product, productVer, productSubver

  const ctx = {
    version: 3,
    partial: false,
    reasons: new Set(),
    fonts: new Map(),
    depth: 0,
  };

  const topItems = readObjectList(r, ctx, true, false);
  const latex = cleanupLatex(joinLineItems(topItems));
  return formatParseResult(latex, ctx);
}

export function parseMtefBytes(mtefBytes) {
  const mtefVer = mtefBytes[0];
  if (mtefVer >= 5) {
    const res = parseMtefV5(mtefBytes);
    return res.ok ? res : { ok: false, latex: '', partial: res.partial, reason: res.reason || 'empty_mtef_v5' };
  }
  if (mtefVer === 3 || mtefVer === 2) {
    const res = parseMtefV3(mtefBytes);
    return res.ok ? res : { ok: false, latex: '', partial: res.partial, reason: res.reason || 'empty_mtef_v3' };
  }
  return { ok: false, latex: '', partial: false, reason: `unsupported_mtef_version_${mtefVer}` };
}
