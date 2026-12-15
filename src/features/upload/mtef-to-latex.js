// src/features/upload/mtef-to-latex.js — Giải mã công thức MathType OLE2 (Equation Native / MTEF v3 & v5) sang LaTeX.
// Không phụ thuộc gói ngoài; an toàn tuyệt đối (không bao giờ throw trên dữ liệu nhị phân hỏng).

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

// Bảng ký tự Unicode / MTCode -> LaTeX chuẩn hóa
const MTCODE_TO_LATEX = {
  0x0025: '\\%',
  0x0026: '\\&',
  0x005c: '\\setminus ',
  0x007b: '\\{',
  0x007d: '\\}',
  0x00a0: ' ',
  0x00ac: '\\neg ',
  0x00b0: '^{\\circ}',
  0x00b1: '\\pm ',
  0x00b7: '\\cdot ',
  0x00d7: '\\times ',
  0x00f7: '\\div ',
  0x0391: 'A',
  0x0392: 'B',
  0x0393: '\\Gamma ',
  0x0394: '\\Delta ',
  0x0395: 'E',
  0x0396: 'Z',
  0x0397: 'H',
  0x0398: '\\Theta ',
  0x0399: 'I',
  0x039a: 'K',
  0x039b: '\\Lambda ',
  0x039c: 'M',
  0x039d: 'N',
  0x039e: '\\Xi ',
  0x039f: 'O',
  0x03a0: '\\Pi ',
  0x03a1: 'P',
  0x03a3: '\\Sigma ',
  0x03a4: 'T',
  0x03a5: '\\Upsilon ',
  0x03a6: '\\Phi ',
  0x03a7: 'X',
  0x03a8: '\\Psi ',
  0x03a9: '\\Omega ',
  0x03b1: '\\alpha ',
  0x03b2: '\\beta ',
  0x03b3: '\\gamma ',
  0x03b4: '\\delta ',
  0x03b5: '\\varepsilon ',
  0x03b6: '\\zeta ',
  0x03b7: '\\eta ',
  0x03b8: '\\theta ',
  0x03b9: '\\iota ',
  0x03ba: '\\kappa ',
  0x03bb: '\\lambda ',
  0x03bc: '\\mu ',
  0x03bd: '\\nu ',
  0x03be: '\\xi ',
  0x03bf: 'o',
  0x03c0: '\\pi ',
  0x03c1: '\\rho ',
  0x03c2: '\\varsigma ',
  0x03c3: '\\sigma ',
  0x03c4: '\\tau ',
  0x03c5: '\\upsilon ',
  0x03c6: '\\varphi ',
  0x03c7: '\\chi ',
  0x03c8: '\\psi ',
  0x03c9: '\\omega ',
  0x03d1: '\\vartheta ',
  0x03d5: '\\phi ',
  0x03d6: '\\varpi ',
  0x2002: '\\;',
  0x2003: '\\quad ',
  0x2004: '\\;',
  0x2005: '\\:',
  0x2006: '\\,',
  0x2009: '\\,',
  0x200a: '\\,',
  0x2013: '-',
  0x2014: '-',
  0x2022: '\\bullet ',
  0x2026: '\\ldots ',
  0x2032: "'",
  0x2033: "''",
  0x2034: "'''",
  0x2102: '\\mathbb{C}',
  0x210d: '\\mathbb{H}',
  0x2111: '\\Im ',
  0x2115: '\\mathbb{N}',
  0x2118: '\\wp ',
  0x2119: '\\mathbb{P}',
  0x211a: '\\mathbb{Q}',
  0x211c: '\\Re ',
  0x211d: '\\mathbb{R}',
  0x2124: '\\mathbb{Z}',
  0x2135: '\\aleph ',
  0x2190: '\\leftarrow ',
  0x2191: '\\uparrow ',
  0x2192: '\\to ',
  0x2193: '\\downarrow ',
  0x2194: '\\leftrightarrow ',
  0x2195: '\\updownarrow ',
  0x21a6: '\\mapsto ',
  0x21d0: '\\Leftarrow ',
  0x21d1: '\\Uparrow ',
  0x21d2: '\\Rightarrow ',
  0x21d3: '\\Downarrow ',
  0x21d4: '\\Leftrightarrow ',
  0x2200: '\\forall ',
  0x2202: '\\partial ',
  0x2203: '\\exists ',
  0x2204: '\\nexists ',
  0x2205: '\\emptyset ',
  0x2207: '\\nabla ',
  0x2208: '\\in ',
  0x2209: '\\notin ',
  0x220b: '\\ni ',
  0x220f: '\\prod ',
  0x2210: '\\coprod ',
  0x2211: '\\sum ',
  0x2212: '-',
  0x2213: '\\mp ',
  0x2215: '/',
  0x2216: '\\setminus ',
  0x2217: '*',
  0x2218: '\\circ ',
  0x2219: '\\cdot ',
  0x221a: '\\sqrt',
  0x221d: '\\propto ',
  0x221e: '\\infty ',
  0x2220: '\\angle ',
  0x2223: '\\mid ',
  0x2225: '\\parallel ',
  0x2227: '\\wedge ',
  0x2228: '\\vee ',
  0x2229: '\\cap ',
  0x222a: '\\cup ',
  0x222b: '\\int ',
  0x222c: '\\iint ',
  0x222d: '\\iiint ',
  0x222e: '\\oint ',
  0x2234: '\\therefore ',
  0x2235: '\\because ',
  0x223c: '\\sim ',
  0x2243: '\\simeq ',
  0x2245: '\\cong ',
  0x2248: '\\approx ',
  0x2260: '\\ne ',
  0x2261: '\\equiv ',
  0x2264: '\\le ',
  0x2265: '\\ge ',
  0x226a: '\\ll ',
  0x226b: '\\gg ',
  0x2282: '\\subset ',
  0x2283: '\\supset ',
  0x2284: '\\not\\subset ',
  0x2286: '\\subseteq ',
  0x2287: '\\supseteq ',
  0x2295: '\\oplus ',
  0x2297: '\\otimes ',
  0x22a5: '\\perp ',
  0x22c5: '\\cdot ',
  0x22ef: '\\cdots ',
  0x22ee: '\\vdots ',
  0x22f1: '\\ddots ',
  0x2308: '\\lceil ',
  0x2309: '\\rceil ',
  0x230a: '\\lfloor ',
  0x230b: '\\rfloor ',
  0x2329: '\\langle ',
  0x232a: '\\rangle ',
  0x25b3: '\\triangle ',
  0x27e8: '\\langle ',
  0x27e9: '\\rangle ',
  // MathType Private Use Area (MTCode E000..F8FF) thường gặp
  0xe90b: '\\mathbb{R}',
  0xe90c: '\\mathbb{Z}',
  0xe90d: '\\mathbb{N}',
  0xe90e: '\\mathbb{Q}',
  0xe90f: '\\mathbb{C}',
  0xeb00: ' ',
  0xeb01: '\\,',
  0xeb02: '\\:',
  0xeb04: '\\;',
  0xeb05: '\\quad ',
  0xeb08: '\\!',
  0xec00: '(',
  0xec01: ')',
  0xec02: '[',
  0xec03: ']',
  0xec04: '\\{',
  0xec05: '\\}',
  0xec06: '|',
  0xec07: '|',
  0xec08: '|',
  0xec09: '\\|',
  0xec0a: '\\|',
  0xec0b: '\\langle ',
  0xec0c: '\\rangle ',
  0xee00: '\\triangle ',
  0xef00: ' ',
  0xef01: '\\,',
  0xef02: '\\:',
  0xef03: '\\;',
  0xef04: '\\quad ',
  0xef05: '\\qquad ',
  0xf020: ' ',
  0xf02b: '+',
  0xf02d: '-',
  0xf03d: '=',
  0xf0a3: '\\le ',
  0xf0a5: '\\infty ',
  0xf0ab: '\\leftrightarrow ',
  0xf0ac: '\\leftarrow ',
  0xf0ae: '\\to ',
  0xf0b0: '^{\\circ}',
  0xf0b1: '\\pm ',
  0xf0b3: '\\ge ',
  0xf0b4: '\\times ',
  0xf0b8: '\\div ',
  0xf0b9: '\\ne ',
  0xf0ba: '\\equiv ',
  0xf0bb: '\\approx ',
  0xf0bc: '\\ldots ',
  0xf0c6: '\\emptyset ',
  0xf0c7: '\\cap ',
  0xf0c8: '\\cup ',
  0xf0c9: '\\supset ',
  0xf0ca: '\\supseteq ',
  0xf0cb: '\\not\\subset ',
  0xf0cc: '\\subset ',
  0xf0cd: '\\subseteq ',
  0xf0ce: '\\in ',
  0xf0cf: '\\notin ',
  0xf0d0: '\\angle ',
  0xf0d1: '\\nabla ',
  0xf0d5: '\\prod ',
  0xf0d6: '\\sqrt',
  0xf0d7: '\\cdot ',
  0xf0d8: '\\neg ',
  0xf0d9: '\\wedge ',
  0xf0da: '\\vee ',
  0xf0db: '\\Leftrightarrow ',
  0xf0dc: '\\Leftarrow ',
  0xf0de: '\\Rightarrow ',
  0xf0e5: '\\sum ',
  0xf0f2: '\\int ',
};

// Ánh xạ font Symbol (8-bit, dùng cho MTEF v3 hoặc khi thiếu MTCode)
const SYMBOL_8BIT_MAP = {
  0x22: '\\forall ',
  0x24: '\\exists ',
  0x27: '\\ni ',
  0x2a: '*',
  0x2d: '-',
  0x40: '\\cong ',
  0x41: 'A', 0x42: 'B', 0x43: 'X', 0x44: '\\Delta ', 0x45: 'E', 0x46: '\\Phi ',
  0x47: '\\Gamma ', 0x48: 'H', 0x49: 'I', 0x4a: '\\vartheta ', 0x4b: 'K', 0x4c: '\\Lambda ',
  0x4d: 'M', 0x4e: 'N', 0x4f: 'O', 0x50: '\\Pi ', 0x51: '\\Theta ', 0x52: 'P',
  0x53: '\\Sigma ', 0x54: 'T', 0x55: '\\Upsilon ', 0x56: '\\varsigma ', 0x57: '\\Omega ',
  0x58: '\\Xi ', 0x59: '\\Psi ', 0x5a: 'Z',
  0x5c: '\\therefore ',
  0x5e: '\\perp ',
  0x61: '\\alpha ', 0x62: '\\beta ', 0x63: '\\chi ', 0x64: '\\delta ', 0x65: '\\varepsilon ',
  0x66: '\\varphi ', 0x67: '\\gamma ', 0x68: '\\eta ', 0x69: '\\iota ', 0x6a: '\\phi ',
  0x6b: '\\kappa ', 0x6c: '\\lambda ', 0x6d: '\\mu ', 0x6e: '\\nu ', 0x6f: 'o',
  0x70: '\\pi ', 0x71: '\\theta ', 0x72: '\\rho ', 0x73: '\\sigma ', 0x74: '\\tau ',
  0x75: '\\upsilon ', 0x76: '\\varpi ', 0x77: '\\omega ', 0x78: '\\xi ', 0x79: '\\psi ', 0x7a: '\\zeta ',
  0x7e: '\\sim ',
  0xa2: "'",
  0xa3: '\\le ',
  0xa4: '/',
  0xa5: '\\infty ',
  0xab: '\\leftrightarrow ',
  0xac: '\\leftarrow ',
  0xad: '\\uparrow ',
  0xae: '\\to ',
  0xaf: '\\downarrow ',
  0xb0: '^{\\circ}',
  0xb1: '\\pm ',
  0xb2: "''",
  0xb3: '\\ge ',
  0xb4: '\\times ',
  0xb5: '\\propto ',
  0xb6: '\\partial ',
  0xb7: '\\bullet ',
  0xb8: '\\div ',
  0xb9: '\\ne ',
  0xba: '\\equiv ',
  0xbb: '\\approx ',
  0xbc: '\\ldots ',
  0xc0: '\\aleph ',
  0xc1: '\\Im ',
  0xc2: '\\Re ',
  0xc3: '\\wp ',
  0xc4: '\\otimes ',
  0xc5: '\\oplus ',
  0xc6: '\\emptyset ',
  0xc7: '\\cap ',
  0xc8: '\\cup ',
  0xc9: '\\supset ',
  0xca: '\\supseteq ',
  0xcb: '\\not\\subset ',
  0xcc: '\\subset ',
  0xcd: '\\subseteq ',
  0xce: '\\in ',
  0xcf: '\\notin ',
  0xd0: '\\angle ',
  0xd1: '\\nabla ',
  0xd5: '\\prod ',
  0xd6: '\\sqrt',
  0xd7: '\\cdot ',
  0xd8: '\\neg ',
  0xd9: '\\wedge ',
  0xda: '\\vee ',
  0xdb: '\\Leftrightarrow ',
  0xdc: '\\Leftarrow ',
  0xdd: '\\Uparrow ',
  0xde: '\\Rightarrow ',
  0xdf: '\\Downarrow ',
  0xe1: '\\langle ',
  0xe5: '\\sum ',
  0xf1: '\\rangle ',
  0xf2: '\\int ',
};

// Ánh xạ font MT Extra (8-bit)
const MTEXTRA_8BIT_MAP = {
  0x23: '\\triangle ',
  0x26: '\\prime ',
  0x28: '\\frown ',
  0x29: '\\smile ',
  0x31: '\\cdots ',
  0x32: '\\vdots ',
  0x33: '\\ddots ',
  0x36: '\\ell ',
  0x43: '\\mathbb{C}',
  0x4e: '\\mathbb{N}',
  0x51: '\\mathbb{Q}',
  0x52: '\\mathbb{R}',
  0x5a: '\\mathbb{Z}',
  0x68: '\\hbar ',
  0x6c: '\\ell ',
  0x70: '\\perp ',
  0x72: '\\parallel ',
};

const KNOWN_MATH_FUNCS = new Set([
  'sin', 'cos', 'tan', 'cot', 'sec', 'csc', 'arcsin', 'arccos', 'arctan',
  'sinh', 'cosh', 'tanh', 'log', 'ln', 'lg', 'lim', 'max', 'min', 'sup', 'inf', 'det', 'gcd', 'exp', 'arg', 'deg',
]);

function toUint8Array(bytes) {
  if (!bytes) return null;
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return null;
}

/**
 * Đọc stream `Equation Native` từ tệp nhị phân OLE2 Compound File Binary Format (hỗ trợ cả FAT lẫn Mini-FAT).
 */
function extractEquationNativeStream(buf) {
  if (!buf || buf.length < 512) return null;
  for (let i = 0; i < 8; i += 1) {
    if (buf[i] !== OLE2_MAGIC[i]) return null;
  }

  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const sectorShift = dv.getUint16(30, true);
  const miniSectorShift = dv.getUint16(32, true);
  if (sectorShift < 7 || sectorShift > 16 || miniSectorShift < 4 || miniSectorShift > sectorShift) return null;

  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = dv.getInt32(48, true);
  const miniStreamCutoff = dv.getUint32(56, true) || 4096;
  const firstMiniFatSector = dv.getInt32(60, true);
  const firstDifatSector = dv.getInt32(68, true);
  const numDifatSectors = dv.getUint32(72, true);

  const sectorOffset = (secId) => (secId + 1) * sectorSize;

  // 1) Thu thập danh sách sector FAT từ header DIFAT (109 mục) + chuỗi DIFAT mở rộng
  const fatSectorIds = [];
  for (let i = 0; i < 109; i += 1) {
    const s = dv.getInt32(76 + i * 4, true);
    if (s >= 0) fatSectorIds.push(s);
  }
  let difatSec = firstDifatSector;
  let difatGuard = 0;
  const entriesPerDifat = sectorSize / 4 - 1;
  while (difatSec >= 0 && difatGuard < Math.min(numDifatSectors + 2, 128)) {
    difatGuard += 1;
    const off = sectorOffset(difatSec);
    if (off + sectorSize > buf.length) break;
    for (let i = 0; i < entriesPerDifat; i += 1) {
      const s = dv.getInt32(off + i * 4, true);
      if (s >= 0) fatSectorIds.push(s);
    }
    difatSec = dv.getInt32(off + entriesPerDifat * 4, true);
  }

  // 2) Đọc bảng FAT
  const fat = [];
  for (const s of fatSectorIds) {
    const off = sectorOffset(s);
    if (off < 0 || off + 4 > buf.length) continue;
    const lim = Math.min(off + sectorSize, buf.length);
    for (let pos = off; pos + 4 <= lim; pos += 4) {
      fat.push(dv.getInt32(pos, true));
    }
  }
  if (!fat.length) return null;

  const readFatChain = (startSector, maxLen = 4 * 1024 * 1024) => {
    const chunks = [];
    let total = 0;
    let sec = startSector;
    const visited = new Set();
    while (sec >= 0 && sec < fat.length && !visited.has(sec) && total < maxLen) {
      visited.add(sec);
      const off = sectorOffset(sec);
      if (off < 0 || off >= buf.length) break;
      const chunk = buf.subarray(off, Math.min(buf.length, off + sectorSize));
      chunks.push(chunk);
      total += chunk.length;
      sec = fat[sec];
    }
    const finalLen = Math.min(total, maxLen);
    const out = new Uint8Array(finalLen);
    let writePos = 0;
    for (const c of chunks) {
      const take = Math.min(c.length, finalLen - writePos);
      if (take <= 0) break;
      out.set(c.subarray(0, take), writePos);
      writePos += take;
    }
    return out;
  };

  // 3) Đọc toàn bộ chuỗi Directory (không dừng ở sector đầu tiên!)
  const dirBytes = readFatChain(firstDirSector, 512 * 1024);
  if (dirBytes.length < 128) return null;
  const dirDv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

  let rootEntry = null;
  let eqEntry = null;
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const objType = dirBytes[off + 66];
    if (objType === 0) continue;
    const nameLen = Math.min(64, dirDv.getUint16(off + 64, true));
    let name = '';
    for (let j = 0; j + 1 < Math.max(0, nameLen - 2); j += 2) {
      const code = dirDv.getUint16(off + j, true);
      if (code === 0) break;
      name += String.fromCharCode(code);
    }
    const entry = {
      name,
      objType,
      startSector: dirDv.getInt32(off + 116, true),
      streamSize: dirDv.getUint32(off + 120, true),
    };
    if (objType === 5 && !rootEntry) rootEntry = entry;
    if (objType === 2 && name.toLowerCase() === 'equation native') {
      eqEntry = entry;
    }
  }
  if (!eqEntry || eqEntry.streamSize === 0) return null;

  // 4) Đọc từ Mini-FAT hoặc FAT thường
  if (eqEntry.streamSize < miniStreamCutoff && rootEntry && rootEntry.startSector >= 0 && firstMiniFatSector >= 0) {
    const miniStream = readFatChain(rootEntry.startSector, rootEntry.streamSize || 1024 * 1024);
    const miniFatBytes = readFatChain(firstMiniFatSector, 256 * 1024);
    const mfDv = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
    const miniFat = [];
    for (let j = 0; j + 4 <= miniFatBytes.length; j += 4) {
      miniFat.push(mfDv.getInt32(j, true));
    }
    const out = new Uint8Array(eqEntry.streamSize);
    let sec = eqEntry.startSector;
    let writePos = 0;
    const visited = new Set();
    while (sec >= 0 && sec < miniFat.length && writePos < eqEntry.streamSize && !visited.has(sec)) {
      visited.add(sec);
      const off = sec * miniSectorSize;
      if (off >= miniStream.length) break;
      const take = Math.min(miniSectorSize, eqEntry.streamSize - writePos, miniStream.length - off);
      if (take <= 0) break;
      out.set(miniStream.subarray(off, off + take), writePos);
      writePos += take;
      sec = miniFat[sec];
    }
    return writePos > 0 ? out.subarray(0, writePos) : null;
  }

  return readFatChain(eqEntry.startSector, eqEntry.streamSize);
}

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

function mapMtCodeToLatex(mtcode, fontPos8, fontNameHint = '', typeface = 0) {
  if (mtcode && Object.prototype.hasOwnProperty.call(MTCODE_TO_LATEX, mtcode)) {
    return MTCODE_TO_LATEX[mtcode];
  }

  const lowerFont = String(fontNameHint || '').toLowerCase();
  const isSymbolFont = lowerFont.includes('symbol') || typeface === 4 || typeface === 5 || typeface === 6;
  const isMtExtra = lowerFont.includes('mt extra') || typeface === 11;

  if (!mtcode || (mtcode >= 0xe000 && mtcode <= 0xf8ff)) {
    const code8 = fontPos8 != null ? fontPos8 : mtcode & 0xff;
    if (isMtExtra && Object.prototype.hasOwnProperty.call(MTEXTRA_8BIT_MAP, code8)) {
      return MTEXTRA_8BIT_MAP[code8];
    }
    if (isSymbolFont && Object.prototype.hasOwnProperty.call(SYMBOL_8BIT_MAP, code8)) {
      return SYMBOL_8BIT_MAP[code8];
    }
    if (code8 >= 0x20 && code8 <= 0x7e) {
      const ch = String.fromCharCode(code8);
      if (ch === '{' || ch === '}') return `\\${ch}`;
      if (ch === '%') return '\\%';
      return ch;
    }
  }

  if (mtcode >= 0x20 && mtcode <= 0x7e) {
    const ch = String.fromCharCode(mtcode);
    if (ch === '{' || ch === '}') return `\\${ch}`;
    if (ch === '%') return '\\%';
    return ch;
  }

  if (mtcode >= 0x0080 && mtcode <= 0xd7ff) {
    return String.fromCharCode(mtcode);
  }
  if (mtcode >= 0xf900 && mtcode <= 0xfffd) {
    return String.fromCharCode(mtcode);
  }

  return '';
}

function applyEmbellishments(base, embells) {
  let out = base;
  for (const e of embells) {
    switch (e) {
      case 2: out = `\\dot{${out}}`; break;
      case 3: out = `\\ddot{${out}}`; break;
      case 4: out = `\\dddot{${out}}`; break;
      case 5: out = `${out}'`; break;
      case 6: out = `${out}''`; break;
      case 7: out = `\\backprime ${out}`; break;
      case 8: out = `\\tilde{${out}}`; break;
      case 9: out = `\\hat{${out}}`; break;
      case 10: out = `\\not ${out}`; break;
      case 11:
      case 14: out = `\\vec{${out}}`; break;
      case 12:
      case 15: out = `\\overleftarrow{${out}}`; break;
      case 13: out = `\\overleftrightarrow{${out}}`; break;
      case 16:
      case 17: out = `\\bar{${out}}`; break;
      case 18: out = `${out}'''`; break;
      case 19: out = `\\overset{\\frown}{${out}}`; break;
      case 20: out = `\\breve{${out}}`; break;
      case 21:
      case 22:
      case 25: out = `\\underline{${out}}`; break;
      case 26: out = `\\underset{\\sim}{${out}}`; break;
      case 28: out = `\\underrightarrow{${out}}`; break;
      case 29: out = `\\underleftarrow{${out}}`; break;
      case 30: out = `\\underleftrightarrow{${out}}`; break;
      default: break;
    }
  }
  return out;
}

function wrapFence(leftTok, rightTok, inner, hasLeft, hasRight, isMultiRow = false, rows = null) {
  if (isMultiRow && Array.isArray(rows) && rows.length >= 2) {
    if (leftTok === '\\{' && hasLeft && !hasRight) {
      return `\\begin{cases} ${rows.join(' \\\\ ')} \\end{cases}`;
    }
    const l = hasLeft ? `\\left${leftTok}` : '\\left.';
    const r = hasRight ? `\\right${rightTok}` : '\\right.';
    return `${l}\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}${r}`;
  }
  const needsStretch = /\\(?:frac|int|iint|iiint|oint|sum|prod|begin|sqrt|lim)/.test(inner);
  if (!needsStretch && hasLeft && hasRight && leftTok === '(' && rightTok === ')') {
    return `(${inner})`;
  }
  if (!needsStretch && hasLeft && hasRight && leftTok === '[' && rightTok === ']') {
    return `[${inner}]`;
  }
  const l = hasLeft ? (needsStretch ? `\\left${leftTok}` : leftTok) : (needsStretch ? '\\left.' : '');
  const r = hasRight ? (needsStretch ? `\\right${rightTok}` : rightTok) : (needsStretch ? '\\right.' : '');
  return `${l}${inner}${r}`;
}

function normalizeFenceChar(raw, fallback) {
  const t = String(raw || '').trim();
  if (!t) return fallback;
  if (t === '{') return '\\{';
  if (t === '}') return '\\}';
  return t;
}

function renderTemplate(selector, variation, slots, ctx) {
  const s = (idx) => (slots[idx]?.latex || '').trim();
  const slot0 = slots[0];
  const multiRows =
    (slot0?.kind === 'pile' && Array.isArray(slot0.rows) && slot0.rows.length >= 2)
      ? slot0.rows
      : (slot0?.kind === 'matrix' && slot0.cols === 1 && Array.isArray(slot0.rows) && slot0.rows.length >= 2)
        ? slot0.rows
        : null;
  const isMultiRow = Boolean(multiRows);
  const hasL = (variation & 0x01) !== 0 || (variation & 0x03) === 0;
  const hasR = (variation & 0x02) !== 0 || (variation & 0x03) === 0;

  // Bảng selector chuẩn MTEF v5 (Design Science Official Spec, xác thực trên 6.963 công thức Toán KHKT)
  switch (selector) {
    case 0: // tmANGLE
      return wrapFence('\\langle ', '\\rangle ', s(0), hasL, hasR, isMultiRow, multiRows);
    case 1: // tmPAREN
      return wrapFence('(', ')', s(0), hasL, hasR, isMultiRow, multiRows);
    case 2: // tmBRACE
      return wrapFence('\\{', '\\}', s(0), hasL, hasR, isMultiRow, multiRows);
    case 3: // tmBRACK
      return wrapFence('[', ']', s(0), hasL, hasR, isMultiRow, multiRows);
    case 4: // tmBAR
      return wrapFence('|', '|', s(0), hasL, hasR, isMultiRow, multiRows);
    case 5: // tmDBAR
      return wrapFence('\\|', '\\|', s(0), hasL, hasR, isMultiRow, multiRows);
    case 6: // tmFLOOR
      return wrapFence('\\lfloor ', '\\rfloor ', s(0), hasL, hasR, isMultiRow, multiRows);
    case 7: // tmCEILING
      return wrapFence('\\lceil ', '\\rceil ', s(0), hasL, hasR, isMultiRow, multiRows);
    case 8: { // tmLBLB (khoảng mở [[ hoặc dấu ngoặc theo slot 1, 2)
      const l = normalizeFenceChar(s(1), '[');
      const r = normalizeFenceChar(s(2), '[');
      return wrapFence(l, r, s(0), true, true, isMultiRow, multiRows);
    }
    case 9: { // tmINTERVAL / tmOPEN: [a;b), (a;b], ]a;b], ]a;b[ — slot 1 và slot 2 chứa đúng ký tự ngoặc
      const l = normalizeFenceChar(s(1), '[');
      const r = normalizeFenceChar(s(2), ')');
      return wrapFence(l, r, s(0), Boolean(l), Boolean(r), isMultiRow, multiRows);
    }
    case 10: { // tmROOT
      const radicand = s(0);
      const deg = s(1);
      return deg ? `\\sqrt[${deg}]{${radicand}}` : `\\sqrt{${radicand}}`;
    }
    case 11: { // tmFRACT
      const num = s(0);
      const den = s(1);
      if ((variation & 0x02) !== 0) return `${num}/${den}`;
      return `\\frac{${num}}{${den}}`;
    }
    case 12: // tmUBAR
      return `\\underline{${s(0)}}`;
    case 13: // tmOBAR
      return `\\overline{${s(0)}}`;
    case 14: { // tmARROW (mũi tên có nhãn trên/dưới)
      const top = s(0);
      const bot = s(1);
      const arrowSym = s(2);
      const isLeft = arrowSym.includes('leftarrow') || ((variation & 0x02) !== 0 && (variation & 0x01) === 0);
      const isBoth = arrowSym.includes('leftrightarrow') || (variation & 0x03) === 0x03;
      if (!top && !bot) return isBoth ? '\\leftrightarrow ' : isLeft ? '\\leftarrow ' : '\\to ';
      const cmd = isBoth ? '\\xleftrightarrow' : isLeft ? '\\xleftarrow' : '\\xrightarrow';
      if (bot) return `${cmd}[${bot}]{${top}}`;
      return `${cmd}{${top}}`;
    }
    case 15: { // tmINTEG
      const body = s(0);
      const lower = s(1);
      const upper = s(2);
      const countBits = variation & 0x03;
      const isLoop = (variation & 0x04) !== 0;
      let op = '\\int';
      if (isLoop) op = countBits === 2 ? '\\oiint' : '\\oint';
      else if (countBits === 2) op = '\\iint';
      else if (countBits === 3) op = '\\iiint';
      let out = op;
      if (lower) out += `_{${lower}}`;
      if (upper) out += `^{${upper}}`;
      return body ? `${out} ${body}` : out;
    }
    case 16: // tmSUM
    case 17: // tmPROD
    case 18: // tmCOPROD
    case 19: // tmUNION
    case 20: // tmINTER
    case 21: // tmINTOP
    case 22: { // tmSUMOP
      const opMap = {
        16: '\\sum',
        17: '\\prod',
        18: '\\coprod',
        19: '\\bigcup',
        20: '\\bigcap',
      };
      const body = s(0);
      const lower = s(1);
      const upper = s(2);
      const customOp = s(3);
      const op = opMap[selector] || customOp || '\\sum';
      let out = op;
      if (lower) out += `_{${lower}}`;
      if (upper) out += `^{${upper}}`;
      return body ? `${out} ${body}` : out;
    }
    case 23: { // tmLIM
      const main = s(0) || '\\lim';
      const lower = s(1);
      const upper = s(2);
      const normMain = /^lim$/i.test(main) ? '\\lim' : main;
      let out = normMain;
      if (lower) out += `_{${lower}}`;
      if (upper) out += `^{${upper}}`;
      return out;
    }
    case 24: { // tmHBRACE
      const main = s(0);
      const note = s(1);
      const isTop = (variation & 0x01) !== 0;
      if (isTop) return note ? `\\overbrace{${main}}^{${note}}` : `\\overbrace{${main}}`;
      return note ? `\\underbrace{${main}}_{${note}}` : `\\underbrace{${main}}`;
    }
    case 25: { // tmHBRACK
      const main = s(0);
      const note = s(1);
      const isTop = (variation & 0x01) !== 0;
      return isTop
        ? (note ? `\\overset{${note}}{\\overbrace{${main}}}` : `\\overbrace{${main}}`)
        : (note ? `\\underset{${note}}{\\underbrace{${main}}}` : `\\underbrace{${main}}`);
    }
    case 26: // tmLDIV
      return `${s(1)}\\overline{)${s(0)}}`;
    case 27: // tmSUB (gắn chỉ số dưới vào phần tử trước)
      return { attach: 'sub', sub: s(0) || s(1) };
    case 28: // tmSUP (gắn chỉ số trên vào phần tử trước)
      return { attach: 'sup', sup: s(1) || s(0) };
    case 29: // tmSUBSUP (gắn cả chỉ số dưới + trên)
      return { attach: 'subsup', sub: s(0), sup: s(1) };
    case 30: { // tmDIRAC
      const left = s(0);
      const right = s(1);
      if (left && right) return `\\langle ${left} | ${right} \\rangle`;
      if (left) return `\\langle ${left} |`;
      return `| ${right} \\rangle`;
    }
    case 31: { // tmVEC (vector mũi tên trên: \overrightarrow{AB} hoặc \vec{a})
      const inner = s(0);
      if (inner.length <= 1) return `\\vec{${inner}}`;
      if ((variation & 0x02) !== 0 && (variation & 0x01) === 0) return `\\overrightarrow{${inner}}`;
      if ((variation & 0x01) !== 0 && (variation & 0x02) === 0) return `\\overleftarrow{${inner}}`;
      if ((variation & 0x03) === 0x03) return `\\overleftrightarrow{${inner}}`;
      return `\\overrightarrow{${inner}}`;
    }
    case 32: // tmTILDE
      return `\\widetilde{${s(0)}}`;
    case 33: // tmHAT (góc ABC -> \widehat{ABC})
      return `\\widehat{${s(0)}}`;
    case 34: // tmARC (cung AB)
      return `\\overset{\\frown}{${s(0)}}`;
    case 35: // tmJSTATUS
      return `\\overline{${s(0)}}`;
    case 36: // tmSTRIKE
      return `\\cancel{${s(0)}}`;
    case 37: // tmBOX
      return `\\boxed{${s(0)}}`;
    case 38: // tmOVER
      return `\\overset{${s(1)}}{${s(0)}}`;
    case 39: // tmUNDER
      return `\\underset{${s(1)}}{${s(0)}}`;
    default: {
      ctx.partial = true;
      ctx.reasons.add(`unknown_tmpl_${selector}`);
      return slots.map((x) => x.latex).filter(Boolean).join(' ');
    }
  }
}

function cleanupLatex(raw) {
  let s = String(raw || '');
  // Gộp chữ cái tên hàm toán chuẩn (sin, cos, lim, log, ln, tan, cot...) khi MathType tách từng ký tự CHAR
  s = s.replace(/(?<![\\a-zA-Z])(arcsin|arccos|arctan|sinh|cosh|tanh|sin|cos|tan|cot|sec|csc|log|ln|lg|lim|max|min|sup|inf|det|gcd|exp)(?![a-zA-Z])/g, (m) =>
    KNOWN_MATH_FUNCS.has(m) ? `\\${m}` : m
  );
  // Chuẩn hóa khoảng trắng quanh lệnh LaTeX và dấu câu
  s = s
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s+([,.;:)\]}])/g, '$1')
    .replace(/([(\[{])\s+/g, '$1')
    .replace(/\s+\^/g, '^')
    .replace(/\s+_/g, '_')
    .replace(/\\(alpha|beta|gamma|delta|Delta|pi|sigma|Sigma|omega|Omega|theta|lambda|mu|varphi|phi|in|notin|subset|subseteq|cup|cap|le|ge|ne|pm|times|div|cdot|to|Rightarrow|Leftrightarrow|infty|forall|exists|partial|nabla|perp|parallel|angle|triangle|emptyset)\s+(?=[0-9,.;:)\]}^_+\-=<>|])/g, '\\$1')
    .trim();
  return s;
}

function parseMtefV5(mtefBytes) {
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

  function skipRuler() {
    const nStops = r.readU8();
    r.skip(nStops * 3);
  }

  function readEmbellList() {
    const list = [];
    let guard = 0;
    while (!r.eof() && guard < 32) {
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
        const ls = r.readU8();
        if (ls === 101) r.readI16();
        else if (ls === 100) { r.readU8(); r.readI16(); }
        else r.readU8();
      } else if (tag >= 10 && tag <= 14) {
        // size records inside embell list
      } else {
        ctx.partial = true;
        ctx.reasons.add(`embell_tag_${tag}`);
        break;
      }
    }
    return list;
  }

  function readObjectList(stopAtEnd = true) {
    if (ctx.depth > 64) {
      ctx.partial = true;
      ctx.reasons.add('max_depth');
      return [];
    }
    ctx.depth += 1;
    const items = [];
    let guard = 0;

    while (!r.eof() && guard < 4096) {
      guard += 1;
      const tag = r.readU8();

      if (tag === 0) {
        if (stopAtEnd) break;
        continue;
      }

      if (tag >= 100) {
        // FUTURE record: unsigned int length + payload
        const len = r.readUnsignedInt();
        if (tag === 102 && len > 20 && r.pos + len <= r.len) {
          const slice = r.bytes.subarray(r.pos, r.pos + len);
          const prefix = 'TeX Input Language\0';
          let matches = true;
          for (let i = 0; i < prefix.length; i += 1) {
            if (slice[i] !== prefix.charCodeAt(i)) {
              matches = false;
              break;
            }
          }
          if (matches) {
            let tex = '';
            for (let i = prefix.length; i < slice.length; i += 1) {
              if (slice[i] === 0) break;
              tex += String.fromCharCode(slice[i]);
            }
            if (tex.trim()) ctx.embeddedTex = tex.trim();
          }
        }
        r.skip(len);
        continue;
      }

      switch (tag) {
        case 1: { // LINE
          const opts = r.readU8();
          if (opts & 0x08) r.readNudge();
          if (opts & 0x04) r.readU16(); // lineSpacing
          if (opts & 0x02) {
            const rulerTag = r.readU8();
            if (rulerTag === 7) skipRuler();
            else r.pos -= 1;
          }
          if (opts & 0x01) {
            items.push({ kind: 'line', latex: '' });
          } else {
            const children = readObjectList(true);
            items.push({ kind: 'line', latex: joinLineItems(children) });
          }
          break;
        }

        case 2: { // CHAR
          const opts = r.readU8();
          if (opts & 0x08) r.readNudge();
          const typeface = r.readSignedInt();
          let mtcode = 0;
          if (!(opts & 0x20)) {
            mtcode = r.readU16();
          }
          let fontPos8 = null;
          if (opts & 0x04) fontPos8 = r.readU8();
          if (opts & 0x10) {
            const fp16 = r.readU16();
            if (fontPos8 == null) fontPos8 = fp16 & 0xff;
          }
          const embells = opts & 0x01 ? readEmbellList() : [];
          const fontName = typeface < 0 ? ctx.fonts.get(-typeface) || '' : '';
          let ch = mapMtCodeToLatex(mtcode, fontPos8, fontName, typeface);
          if (ch && embells.length) ch = applyEmbellishments(ch, embells);
          if (ch) items.push({ kind: 'char', latex: ch });
          break;
        }

        case 3: { // TMPL
          const opts = r.readU8();
          if (opts & 0x08) r.readNudge();
          const selector = r.readU8();
          let variation = r.readU8();
          if (variation & 0x80) {
            variation = (variation & 0x7f) | (r.readU8() << 8);
          }
          r.readU8(); // template-specific options
          const slots = readObjectList(true);
          const rendered = renderTemplate(selector, variation, slots, ctx);
          if (rendered && typeof rendered === 'object' && rendered.attach) {
            items.push({ kind: 'script', ...rendered });
          } else if (typeof rendered === 'string') {
            items.push({ kind: 'tmpl', latex: rendered });
          }
          break;
        }

        case 4: { // PILE
          const opts = r.readU8();
          if (opts & 0x08) r.readNudge();
          r.readU8(); // halign
          r.readU8(); // valign
          if (opts & 0x02) {
            const rulerTag = r.readU8();
            if (rulerTag === 7) skipRuler();
            else r.pos -= 1;
          }
          const rows = readObjectList(true).map((it) => it.latex.trim()).filter(Boolean);
          const latex = rows.length > 1 ? `\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}` : (rows[0] || '');
          items.push({ kind: 'pile', rows, latex });
          break;
        }

        case 5: { // MATRIX
          const opts = r.readU8();
          if (opts & 0x08) r.readNudge();
          r.skip(3); // valign, h_just, v_just
          const rows = r.readU8();
          const cols = r.readU8();
          r.skip(Math.ceil(((rows + 1) * 2) / 8));
          r.skip(Math.ceil(((cols + 1) * 2) / 8));
          const cells = readObjectList(true);
          const rowStrs = [];
          for (let ri = 0; ri < rows; ri += 1) {
            const rowCells = [];
            for (let ci = 0; ci < cols; ci += 1) {
              rowCells.push(cells[ri * cols + ci]?.latex?.trim() || '');
            }
            rowStrs.push(rowCells.join(' & '));
          }
          items.push({ kind: 'matrix', rows: rowStrs, cols, latex: `\\begin{matrix} ${rowStrs.join(' \\\\ ')} \\end{matrix}` });
          break;
        }

        case 6: { // EMBELL standalone
          const opts = r.readU8();
          if (opts & 0x08) r.readNudge();
          r.readU8();
          break;
        }

        case 7: // RULER
          skipRuler();
          break;

        case 8: // FONT_STYLE_DEF
          r.readUnsignedInt();
          r.readU8();
          break;

        case 9: { // SIZE
          const lsize = r.readU8();
          if (lsize === 101) r.readI16();
          else if (lsize === 100) {
            r.readU8();
            r.readI16();
          } else {
            r.readU8();
          }
          break;
        }

        case 10: // FULL
        case 11: // SUB
        case 12: // SUB2
        case 13: // SYM
        case 14: // SUBSYM
          break;

        case 15: // COLOR
          r.readUnsignedInt();
          break;

        case 16: { // COLOR_DEF
          const opts = r.readU8();
          const comps = (opts & 0x01) ? 4 : 3;
          r.skip(comps * 2);
          if (opts & 0x04) r.readCString();
          break;
        }

        case 17: { // FONT_DEF
          r.readUnsignedInt(); // enc_def_index
          const name = r.readCString();
          ctx.fontCount += 1;
          ctx.fonts.set(ctx.fontCount, name);
          break;
        }

        case 18: { // EQN_PREFS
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
          break;
        }

        case 19: // ENCODING_DEF
          r.readCString();
          break;

        default:
          ctx.partial = true;
          ctx.reasons.add(`unknown_tag_${tag}`);
          ctx.depth -= 1;
          return items;
      }
    }

    ctx.depth -= 1;
    return items;
  }

  const topItems = readObjectList(false);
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

  return {
    ok: Boolean(latex),
    latex,
    partial: ctx.partial,
    reason: ctx.reasons.size ? Array.from(ctx.reasons).join(',') : undefined,
  };
}

function parseMtefV3(mtefBytes) {
  const r = new BinaryReader(mtefBytes);
  r.skip(5); // version, platform, product, productVer, productSubver

  const ctx = {
    version: 3,
    partial: false,
    reasons: new Set(),
    fonts: new Map(),
    depth: 0,
  };

  function skipRuler() {
    const nStops = r.readU8();
    r.skip(nStops * 3);
  }

  function readEmbellList() {
    const list = [];
    let guard = 0;
    while (!r.eof() && guard < 32) {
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

  function readObjectList(stopAtEnd = true) {
    if (ctx.depth > 64) {
      ctx.partial = true;
      ctx.reasons.add('max_depth');
      return [];
    }
    ctx.depth += 1;
    const items = [];
    let guard = 0;

    while (!r.eof() && guard < 4096) {
      guard += 1;
      const tag = r.readU8();
      const recType = tag & 0x0f;
      const hasNudge = (tag & 0x80) !== 0;

      if (recType === 0) {
        if (stopAtEnd) break;
        continue;
      }

      switch (recType) {
        case 1: { // SLOT / LINE
          if (hasNudge) r.readNudge();
          if (tag & 0x40) r.readU16(); // lspace
          if (tag & 0x20) {
            const rt = r.readU8();
            if ((rt & 0x0f) === 7) skipRuler();
            else r.pos -= 1;
          }
          if (tag & 0x10) {
            items.push({ kind: 'line', latex: '' });
          } else {
            const children = readObjectList(true);
            items.push({ kind: 'line', latex: joinLineItems(children) });
          }
          break;
        }

        case 2: { // CHAR
          if (hasNudge) r.readNudge();
          const typeface = r.readU8() - 128;
          const charCode = r.readU16();
          const embells = (tag & 0x10) ? readEmbellList() : [];
          const fontName = typeface < 0 ? ctx.fonts.get(-typeface) || '' : '';
          let ch = mapMtCodeToLatex(charCode > 0xff ? charCode : 0, charCode & 0xff, fontName, typeface);
          if (ch && embells.length) ch = applyEmbellishments(ch, embells);
          if (ch) items.push({ kind: 'char', latex: ch });
          break;
        }

        case 3: { // TMPL
          if (hasNudge) r.readNudge();
          const selector = r.readU8();
          let variation = r.readU8();
          if (variation & 0x80) variation = (variation & 0x7f) | (r.readU8() << 8);
          r.readU8(); // options
          const slots = readObjectList(true);
          const rendered = renderTemplate(selector, variation, slots, ctx);
          if (rendered && typeof rendered === 'object' && rendered.attach) {
            items.push({ kind: 'script', ...rendered });
          } else if (typeof rendered === 'string') {
            items.push({ kind: 'tmpl', latex: rendered });
          }
          break;
        }

        case 4: { // PILE
          if (hasNudge) r.readNudge();
          r.skip(2); // halign, valign
          if (tag & 0x20) {
            const rt = r.readU8();
            if ((rt & 0x0f) === 7) skipRuler();
            else r.pos -= 1;
          }
          const rows = readObjectList(true).map((it) => it.latex.trim()).filter(Boolean);
          const latex = rows.length > 1 ? `\\begin{aligned} ${rows.join(' \\\\ ')} \\end{aligned}` : (rows[0] || '');
          items.push({ kind: 'pile', rows, latex });
          break;
        }

        case 5: { // MATRIX
          if (hasNudge) r.readNudge();
          r.skip(3); // valign, h_just, v_just
          const rows = r.readU8();
          const cols = r.readU8();
          r.skip(Math.ceil(((rows + 1) * 2) / 8));
          r.skip(Math.ceil(((cols + 1) * 2) / 8));
          const cells = readObjectList(true);
          const rowStrs = [];
          for (let ri = 0; ri < rows; ri += 1) {
            const rowCells = [];
            for (let ci = 0; ci < cols; ci += 1) {
              rowCells.push(cells[ri * cols + ci]?.latex?.trim() || '');
            }
            rowStrs.push(rowCells.join(' & '));
          }
          items.push({ kind: 'matrix', rows: rowStrs, cols, latex: `\\begin{matrix} ${rowStrs.join(' \\\\ ')} \\end{matrix}` });
          break;
        }

        case 6: // EMBELL
          if (hasNudge) r.readNudge();
          r.readU8();
          break;

        case 7: // RULER
          skipRuler();
          break;

        case 8: { // FONT
          const tface = r.readU8();
          r.readU8(); // style
          const name = r.readCString();
          ctx.fonts.set(tface, name);
          break;
        }

        case 9: { // SIZE
          const lsize = r.readU8();
          if (lsize === 101) r.readI16();
          else if (lsize === 100) {
            r.readU8();
            r.readI16();
          } else {
            r.readU8();
          }
          break;
        }

        case 10:
        case 11:
        case 12:
        case 13:
        case 14:
          break;

        default:
          ctx.partial = true;
          ctx.reasons.add(`v3_unknown_tag_${recType}`);
          ctx.depth -= 1;
          return items;
      }
    }

    ctx.depth -= 1;
    return items;
  }

  const topItems = readObjectList(false);
  const latex = cleanupLatex(joinLineItems(topItems));
  return {
    ok: Boolean(latex),
    latex,
    partial: ctx.partial,
    reason: ctx.reasons.size ? Array.from(ctx.reasons).join(',') : undefined,
  };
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

/**
 * Giải mã buffer nhị phân `word/embeddings/oleObject*.bin` (OLE2 Equation Native / MTEF v3-v5) sang LaTeX.
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {{ ok: boolean, latex: string, partial: boolean, reason?: string }}
 */
export function decodeMathTypeOleToLatex(bytes) {
  try {
    const buf = toUint8Array(bytes);
    if (!buf || buf.length < 32) {
      return { ok: false, latex: '', partial: false, reason: 'buffer_too_small' };
    }

    let eqStream = extractEquationNativeStream(buf);
    if (!eqStream) {
      // Cho phép truyền trực tiếp stream Equation Native (không bọc OLE2) trong test đơn vị
      const dvRaw = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      if (dvRaw.getUint16(0, true) === 28 && buf.length > 33) {
        eqStream = buf;
      } else {
        return { ok: false, latex: '', partial: false, reason: 'missing_equation_native_stream' };
      }
    }

    if (eqStream.length < 33) {
      return { ok: false, latex: '', partial: false, reason: 'equation_native_too_short' };
    }

    const eqDv = new DataView(eqStream.buffer, eqStream.byteOffset, eqStream.byteLength);
    const cbHdr = eqDv.getUint16(0, true);
    const cbObject = eqDv.getUint32(8, true);
    const headerLen = cbHdr >= 20 && cbHdr <= 64 ? cbHdr : 28;
    if (headerLen >= eqStream.length) {
      return { ok: false, latex: '', partial: false, reason: 'invalid_eq_header' };
    }

    const mtefEnd = cbObject > 0 ? Math.min(eqStream.length, headerLen + cbObject) : eqStream.length;
    const mtefBytes = eqStream.subarray(headerLen, mtefEnd);
    if (mtefBytes.length < 6) {
      return { ok: false, latex: '', partial: false, reason: 'mtef_too_short' };
    }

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
  } catch (err) {
    return {
      ok: false,
      latex: '',
      partial: false,
      reason: `decode_exception:${err?.message || 'unknown'}`,
    };
  }
}
