// src/features/upload/shared/xml-dom.js — Hạt nhân đọc XML DOM (chạy cả browser DOMParser lẫn Node @xmldom/xmldom) & tải MathType OLE.
import { decodeMathTypeOleToLatex } from '../mtef-to-latex.js';

export function getLocalName(node) {
  if (!node) return '';
  if (node.localName) return String(node.localName);
  const raw = String(node.nodeName || '');
  const idx = raw.indexOf(':');
  return idx >= 0 ? raw.slice(idx + 1) : raw;
}

export function getElementChildren(node) {
  const out = [];
  if (!node?.childNodes) return out;
  for (let i = 0; i < node.childNodes.length; i += 1) {
    const ch = node.childNodes[i];
    if (ch && ch.nodeType === 1) out.push(ch);
  }
  return out;
}

export function getAttr(el, localName) {
  if (!el?.attributes) return null;
  for (let i = 0; i < el.attributes.length; i += 1) {
    const a = el.attributes[i];
    const name = a.localName || (String(a.name || '').includes(':') ? String(a.name).split(':').pop() : String(a.name || ''));
    if (name === localName) return a.value;
  }
  return null;
}

export function directChildrenByLocal(el, localName) {
  const out = [];
  if (!el?.childNodes) return out;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n && n.nodeType === 1 && getLocalName(n) === localName) out.push(n);
  }
  return out;
}

export function firstChildByLocal(el, localName) {
  if (!el?.childNodes) return null;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (n && n.nodeType === 1 && getLocalName(n) === localName) return n;
  }
  return null;
}

export function findDescendantByLocal(el, localName) {
  if (!el?.childNodes) return null;
  for (let i = 0; i < el.childNodes.length; i += 1) {
    const n = el.childNodes[i];
    if (!n || n.nodeType !== 1) continue;
    if (getLocalName(n) === localName) return n;
    const nested = findDescendantByLocal(n, localName);
    if (nested) return nested;
  }
  return null;
}

export async function parseXmlDoc(xmlStr) {
  if (typeof DOMParser !== 'undefined') {
    return new DOMParser().parseFromString(xmlStr, 'application/xml');
  }
  const xmldom = await import('@xmldom/xmldom');
  const Parser = xmldom.DOMParser || xmldom.default?.DOMParser;
  return new Parser().parseFromString(xmlStr, 'text/xml');
}

export function isTruthyXmlAttr(val) {
  if (val == null) return true;
  const s = String(val).trim().toLowerCase();
  return s !== '0' && s !== 'false' && s !== 'none';
}

export async function loadOleEquationsMap(zip, { targetPattern = /embeddings\//i } = {}) {
  const oleByRelId = new Map();
  const relsEntry = zip?.file?.('word/_rels/document.xml.rels');
  if (!relsEntry) return oleByRelId;

  try {
    const relsDoc = await parseXmlDoc(await relsEntry.async('string'));
    const rels = relsDoc?.documentElement ? directChildrenByLocal(relsDoc.documentElement, 'Relationship') : [];
    for (const rel of rels) {
      const id = getAttr(rel, 'Id');
      const target = getAttr(rel, 'Target') || '';
      if (!id || !targetPattern.test(target)) continue;
      const fullPath = target.startsWith('word/') ? target : `word/${target.replace(/^\/+/, '')}`;
      const oleFile = zip.file(fullPath);
      if (!oleFile) continue;
      const bytes = await oleFile.async('uint8array');
      const decoded = decodeMathTypeOleToLatex(bytes);
      oleByRelId.set(id, { ...decoded, target: fullPath });
    }
  } catch {
    // Bỏ qua nếu rels hỏng
  }
  return oleByRelId;
}
