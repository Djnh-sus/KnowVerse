// src/features/upload/mtef/ole2-cfbf.js — Đọc container OLE2/CFBF (FAT & Mini-FAT) và trích luồng Equation Native.

const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const MAX_FAT_CHAIN_BYTES = 4 * 1024 * 1024;
const MAX_DIR_CHAIN_BYTES = 512 * 1024;
const MAX_MINIFAT_CHAIN_BYTES = 256 * 1024;
const DEFAULT_MINI_STREAM_BYTES = 1024 * 1024;

export function toUint8Array(bytes) {
  if (!bytes) return null;
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return null;
}

function hasOle2Magic(buf) {
  if (!buf || buf.length < 512) return false;
  for (let i = 0; i < OLE2_MAGIC.length; i += 1) {
    if (buf[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

function parseCfbfHeader(dv) {
  const sectorShift = dv.getUint16(30, true);
  const miniSectorShift = dv.getUint16(32, true);
  if (sectorShift < 7 || sectorShift > 16 || miniSectorShift < 4 || miniSectorShift > sectorShift) {
    return null;
  }
  return {
    sectorSize: 1 << sectorShift,
    miniSectorSize: 1 << miniSectorShift,
    firstDirSector: dv.getInt32(48, true),
    miniStreamCutoff: dv.getUint32(56, true) || 4096,
    firstMiniFatSector: dv.getInt32(60, true),
    firstDifatSector: dv.getInt32(68, true),
    numDifatSectors: dv.getUint32(72, true),
  };
}

function getSectorOffset(secId, sectorSize) {
  return (secId + 1) * sectorSize;
}

function collectFatSectorIds(buf, dv, header) {
  const fatSectorIds = [];
  for (let i = 0; i < 109; i += 1) {
    const s = dv.getInt32(76 + i * 4, true);
    if (s >= 0) fatSectorIds.push(s);
  }

  let difatSec = header.firstDifatSector;
  let difatGuard = 0;
  const maxDifat = Math.min(header.numDifatSectors + 2, 128);
  const entriesPerDifat = header.sectorSize / 4 - 1;

  while (difatSec >= 0 && difatGuard < maxDifat) {
    difatGuard += 1;
    const off = getSectorOffset(difatSec, header.sectorSize);
    if (off + header.sectorSize > buf.length) break;
    for (let i = 0; i < entriesPerDifat; i += 1) {
      const s = dv.getInt32(off + i * 4, true);
      if (s >= 0) fatSectorIds.push(s);
    }
    difatSec = dv.getInt32(off + entriesPerDifat * 4, true);
  }
  return fatSectorIds;
}

function buildFatTable(buf, dv, fatSectorIds, sectorSize) {
  const fat = [];
  for (const s of fatSectorIds) {
    const off = getSectorOffset(s, sectorSize);
    if (off < 0 || off + 4 > buf.length) continue;
    const lim = Math.min(off + sectorSize, buf.length);
    for (let pos = off; pos + 4 <= lim; pos += 4) {
      fat.push(dv.getInt32(pos, true));
    }
  }
  return fat;
}

function readFatChain(buf, fat, sectorSize, startSector, maxLen = MAX_FAT_CHAIN_BYTES) {
  const chunks = [];
  let total = 0;
  let sec = startSector;
  const visited = new Set();

  while (sec >= 0 && sec < fat.length && !visited.has(sec) && total < maxLen) {
    visited.add(sec);
    const off = getSectorOffset(sec, sectorSize);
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
}

function readDirectoryName(dirDv, off) {
  const nameLen = Math.min(64, dirDv.getUint16(off + 64, true));
  const charByteLimit = Math.max(0, nameLen - 2);
  let name = '';
  for (let j = 0; j + 1 < charByteLimit; j += 2) {
    const code = dirDv.getUint16(off + j, true);
    if (code === 0) break;
    name += String.fromCharCode(code);
  }
  return name;
}

function findEquationNativeEntries(dirBytes) {
  if (dirBytes.length < 128) return { rootEntry: null, eqEntry: null };
  const dirDv = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);

  let rootEntry = null;
  let eqEntry = null;
  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const objType = dirBytes[off + 66];
    if (objType === 0) continue;
    const name = readDirectoryName(dirDv, off);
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
  return { rootEntry, eqEntry };
}

function readMiniFatStream(buf, fat, header, rootEntry, eqEntry) {
  const miniStream = readFatChain(
    buf,
    fat,
    header.sectorSize,
    rootEntry.startSector,
    rootEntry.streamSize || DEFAULT_MINI_STREAM_BYTES
  );
  const miniFatBytes = readFatChain(
    buf,
    fat,
    header.sectorSize,
    header.firstMiniFatSector,
    MAX_MINIFAT_CHAIN_BYTES
  );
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
    const off = sec * header.miniSectorSize;
    if (off >= miniStream.length) break;
    const take = Math.min(header.miniSectorSize, eqEntry.streamSize - writePos, miniStream.length - off);
    if (take <= 0) break;
    out.set(miniStream.subarray(off, off + take), writePos);
    writePos += take;
    sec = miniFat[sec];
  }
  return writePos > 0 ? out.subarray(0, writePos) : null;
}

/**
 * Đọc stream `Equation Native` từ tệp nhị phân OLE2 Compound File Binary Format (hỗ trợ cả FAT lẫn Mini-FAT).
 */
export function extractEquationNativeStream(buf) {
  if (!hasOle2Magic(buf)) return null;

  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const header = parseCfbfHeader(dv);
  if (!header) return null;

  const fatSectorIds = collectFatSectorIds(buf, dv, header);
  const fat = buildFatTable(buf, dv, fatSectorIds, header.sectorSize);
  if (!fat.length) return null;

  const dirBytes = readFatChain(buf, fat, header.sectorSize, header.firstDirSector, MAX_DIR_CHAIN_BYTES);
  const { rootEntry, eqEntry } = findEquationNativeEntries(dirBytes);
  if (!eqEntry || eqEntry.streamSize === 0) return null;

  const useMiniFat =
    eqEntry.streamSize < header.miniStreamCutoff &&
    rootEntry &&
    rootEntry.startSector >= 0 &&
    header.firstMiniFatSector >= 0;

  if (useMiniFat) {
    return readMiniFatStream(buf, fat, header, rootEntry, eqEntry);
  }
  return readFatChain(buf, fat, header.sectorSize, eqEntry.startSector, eqEntry.streamSize);
}

/**
 * Chấp nhận OLE2 CFBF hoặc luồng Equation Native thô (28-byte header) và cắt ra phần payload MTEF.
 */
export function extractMtefPayload(buf) {
  if (!buf || buf.length < 32) {
    return { mtefBytes: null, reason: 'buffer_too_small' };
  }

  let eqStream = extractEquationNativeStream(buf);
  if (!eqStream) {
    const dvRaw = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    if (dvRaw.getUint16(0, true) === 28 && buf.length > 33) {
      eqStream = buf;
    } else {
      return { mtefBytes: null, reason: 'missing_equation_native_stream' };
    }
  }

  if (eqStream.length < 33) {
    return { mtefBytes: null, reason: 'equation_native_too_short' };
  }

  const eqDv = new DataView(eqStream.buffer, eqStream.byteOffset, eqStream.byteLength);
  const cbHdr = eqDv.getUint16(0, true);
  const cbObject = eqDv.getUint32(8, true);
  const headerLen = cbHdr >= 20 && cbHdr <= 64 ? cbHdr : 28;
  if (headerLen >= eqStream.length) {
    return { mtefBytes: null, reason: 'invalid_eq_header' };
  }

  const mtefEnd = cbObject > 0 ? Math.min(eqStream.length, headerLen + cbObject) : eqStream.length;
  const mtefBytes = eqStream.subarray(headerLen, mtefEnd);
  if (mtefBytes.length < 6) {
    return { mtefBytes: null, reason: 'mtef_too_short' };
  }

  return { mtefBytes, reason: null };
}
