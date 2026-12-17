// scripts/test-system-bank-and-upload.mjs — Kiểm thử tổng hợp Feature 011 (Ngân hàng đề hệ thống, Upload/MathType/Đáp án riêng, Bảng/Định dạng/XSS, Chống trùng 3 tầng & Router/Header).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import JSZip from 'jszip';
import katex from 'katex';

import { extractQuizFromDocxWithMeta } from '../src/features/upload/docx-clues.js';
import { scanRawQuizDeterministically } from '../src/features/upload/structure-scanner.js';
import {
  parseAnswerKeyInput,
  mergeAnswerKeyIntoQuestions,
} from '../src/features/upload/answer-key-parser.js';
import {
  markdownToDoc,
  docToMarkdown,
  parseInlineMarkdown,
  hasMarkdownPipeTable,
} from '../src/features/editor/markdown-bridge.js';
import {
  sanitizeDoc,
  renderDoc,
  renderOptionContent,
} from '../src/features/editor/doc.js';
import {
  computeQuestionFingerprints,
  selectDiverseQuestions,
} from '../src/features/upload/question-fingerprint.js';
import convertHandler from '../api/convert.js';
import { buildQuizHeaderActions } from '../src/app/lesson-filters.js';
import {
  buildContentRoutePath,
  parseContentRoutePath,
  parseInitialRouteInput,
} from '../src/app/content-router.js';

const KHKT_ROOT = 'D:\\Định\\OneDrive\\Documents\\KHKT\\Ngân hàng đề';

let passed = 0;
let skipped = 0;

function pass(label) {
  passed += 1;
  process.stdout.write(`PASS: ${label}\n`);
}

function skip(label, reason) {
  skipped += 1;
  process.stdout.write(`SKIP: ${label} (${reason})\n`);
}

function canReadFile(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

function makeFileLike(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    name: path.basename(filePath),
    size: buf.byteLength,
    async arrayBuffer() {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    async text() {
      return buf.toString('utf8');
    },
  };
}

// ---------- Mock DOM chặt (chặn tuyệt đối innerHTML) ----------
class MockNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.className = '';
    this.id = '';
    this.alt = '';
    this.loading = '';
    this.src = '';
    this.colSpan = 1;
    this.rowSpan = 1;
    this.attributes = new Map();
    this.children = [];
    this._text = '';
    this.classList = {
      set: new Set(),
      add: (...cls) => cls.forEach((c) => this.classList.set.add(c)),
      contains: (c) => this.classList.set.has(c),
    };
  }
  get textContent() {
    if (this.tagName === '#TEXT') return this._text;
    return this.children.map((c) => c.textContent).join('');
  }
  set textContent(v) {
    this.children = [createTextNode(String(v))];
  }
  set innerHTML(_v) {
    throw new Error('FORBIDDEN: innerHTML assignment detected during DOM rendering!');
  }
  setAttribute(k, v) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k) {
    return this.attributes.get(k) ?? null;
  }
  appendChild(child) {
    this.children.push(child);
    return child;
  }
  replaceChildren(...nodes) {
    this.children = [...nodes];
  }
}

function createTextNode(str) {
  const n = new MockNode('#text');
  n._text = String(str);
  return n;
}

const mockDocument = {
  createElement: (tag) => new MockNode(tag),
  createTextNode,
};

function findTags(root, tagUpper) {
  const found = [];
  function walk(n) {
    if (!n) return;
    if (n.tagName === tagUpper) found.push(n);
    for (const c of n.children || []) walk(c);
  }
  walk(root);
  return found;
}

function createMockKatex() {
  return {
    render(tex, el) {
      const span = mockDocument.createElement('span');
      span.className = 'katex-mock';
      span.textContent = tex;
      el.appendChild(span);
    },
  };
}

// =========================================================================
// (A) REAL KHKT .DOCX CORPUS TESTS (graceful SKIP nếu thư mục không có / không đọc được)
// =========================================================================
async function runRealKhktCorpusTests() {
  const sinhPath = path.join(KHKT_ROOT, 'SINH', 'NHÓM 1 GKI SI 10', 'ĐỀ-ĐÁP ÁN-KTGKI-SINH 10.docx');
  const cum4ExamPath = path.join(
    KHKT_ROOT,
    'Toán',
    'DE ON TAP HK1-AN GIANG 26-27 FINAL',
    'CUM 4-DE ON TAP CK1-FINAL',
    'CỤM 4',
    'LỚP 12-ĐỀ 1',
    '3.LOP 12-De ON TAP.docx'
  );
  const cum4KeyPath = path.join(
    KHKT_ROOT,
    'Toán',
    'DE ON TAP HK1-AN GIANG 26-27 FINAL',
    'CUM 4-DE ON TAP CK1-FINAL',
    'CỤM 4',
    'LỚP 12-ĐỀ 1',
    '4. LOP 12-ĐÁP ÁN VÀ THANG ĐIỂM.docx'
  );
  const cum2ExamPath = path.join(
    KHKT_ROOT,
    'Toán',
    'DE ON TAP HK1-AN GIANG 26-27 FINAL',
    'CUM 2-DE ON TAP CK1-FINAL',
    'KHOI 12',
    '3.DE THI HK1 TOAN 12.docx'
  );
  const cum2KeyPath = path.join(
    KHKT_ROOT,
    'Toán',
    'DE ON TAP HK1-AN GIANG 26-27 FINAL',
    'CUM 2-DE ON TAP CK1-FINAL',
    'KHOI 12',
    '4. DAP AN.docx'
  );

  // A1. Sinh combined NHÓM 1
  if (!canReadFile(sinhPath)) {
    skip('A1. Sinh NHÓM 1 combined .docx', `không đọc được thư mục KHKT (${KHKT_ROOT})`);
  } else {
    const ex = await extractQuizFromDocxWithMeta(fs.readFileSync(sinhPath));
    const scanned = scanRawQuizDeterministically(ex.text, {
      tables: ex.tables,
      mathtypeWarnings: ex.diagnostics?.mathtypeWarnings,
    });
    assert.equal(scanned.questions.length, 19, 'Sinh NHÓM 1 phải tách đủ 19 câu trắc nghiệm');
    assert.equal(scanned.diagnostics.mcq, 12, 'Sinh NHÓM 1 phải có 12 NLC');
    assert.equal(scanned.diagnostics.tf, 3, 'Sinh NHÓM 1 phải có 3 Đ/S (bảng vMerge=4)');
    assert.equal(scanned.diagnostics.short, 4, 'Sinh NHÓM 1 phải có 4 TLN');
    assert.equal(scanned.diagnostics.missingAnswerCount, 0, 'Sinh NHÓM 1 phải ghép đủ 19/19 đáp án');
    assert.equal(scanned.diagnostics.skippedEssayCount, 3, 'Sinh NHÓM 1 phải bỏ qua 3 câu Tự luận');

    const stemsMd = scanned.questions.map((q) => docToMarkdown(q.content));
    const allOpts = scanned.questions.flatMap((q) => (Array.isArray(q.options) ? q.options : []));
    const leakRe = /[\[(]\s*(?:NT\d+|TH\d+|VD\d+|VDC)\s*[\])]/i;
    assert.equal(
      stemsMd.some((s) => leakRe.test(s)) || allOpts.some((o) => leakRe.test(String(o || ''))),
      false,
      'Không được rò nhãn năng lực (NT1..8)/(TH)/(VD) vào đề hoặc phương án'
    );
    assert.ok(stemsMd.some((s) => /\*\*[^*]+\*\*/.test(s)), 'Phải bảo toàn định dạng in đậm **...** trong đề');
    assert.ok(stemsMd.some((s) => /\+\+[^+]+\+\+/.test(s)), 'Phải bảo toàn định dạng gạch chân ++...++ trong đề');
    pass('A1. Sinh NHÓM 1 combined .docx (19/19, vMerge=4, skippedEssay=3, không rò NT, giữ đậm/gạch chân)');
  }

  // A2. Toán CUM 4 L12 ĐỀ 1 + 5x5 separate answer key
  if (!canReadFile(cum4ExamPath) || !canReadFile(cum4KeyPath)) {
    skip('A2. Toán CUM 4 L12 ĐỀ 1 + 5x5 key', `không đọc được thư mục KHKT (${KHKT_ROOT})`);
  } else {
    const ex = await extractQuizFromDocxWithMeta(fs.readFileSync(cum4ExamPath));
    const scanned = scanRawQuizDeterministically(ex.text, {
      tables: ex.tables,
      mathtypeWarnings: ex.diagnostics?.mathtypeWarnings,
    });
    assert.equal(scanned.questions.length, 22, 'Toán CUM 4 L12 phải có 22 câu');
    assert.equal(scanned.diagnostics.mcq, 12, 'CUM 4 L12 phải có 12 NLC');
    assert.equal(scanned.diagnostics.tf, 4, 'CUM 4 L12 phải có 4 Đ/S');
    assert.equal(scanned.diagnostics.short, 6, 'CUM 4 L12 phải có 6 TLN');
    assert.ok(
      Number(ex.diagnostics?.mathtypeDecodedCount || 0) >= 15,
      `CUM 4 L12 phải giải mã >= 15 MathType OLE (thực tế: ${ex.diagnostics?.mathtypeDecodedCount})`
    );
    assert.equal(ex.diagnostics?.mathtypeWarnings?.length || 0, 0, 'CUM 4 L12 không có cảnh báo lỗi MathType');

    const dataTableCount = scanned.questions.filter((q) => hasMarkdownPipeTable(docToMarkdown(q.content))).length;
    assert.ok(dataTableCount >= 4, `CUM 4 L12 phải bảo toàn >= 4 bảng dữ liệu GFM (thực tế: ${dataTableCount})`);

    const keyRes = await parseAnswerKeyInput({ file: makeFileLike(cum4KeyPath), standalone: true });
    assert.equal(keyRes.matched, true, 'Tệp đáp án 5x5 CUM 4 L12 phải nhận diện được');
    const merged = mergeAnswerKeyIntoQuestions(scanned.questions, keyRes.activeKey);
    assert.equal(merged.matchedCount, 22, 'CUM 4 L12 phải ghép đủ 22/22 đáp án từ bảng 5x5');
    assert.equal(merged.missingAfterCount, 0, 'CUM 4 L12 không còn câu thiếu đáp án sau ghép');
    pass('A2. Toán CUM 4 L12 ĐỀ 1 + 5x5 key (22/22 merge, 15 MTEF, >=4 bảng dữ liệu GFM)');
  }

  // A3. Toán CUM 2 K12 + gridSpan=4 separate answer key
  if (!canReadFile(cum2ExamPath) || !canReadFile(cum2KeyPath)) {
    skip('A3. Toán CUM 2 K12 + gridSpan=4 key', `không đọc được thư mục KHKT (${KHKT_ROOT})`);
  } else {
    const ex = await extractQuizFromDocxWithMeta(fs.readFileSync(cum2ExamPath));
    const scanned = scanRawQuizDeterministically(ex.text, {
      tables: ex.tables,
      mathtypeWarnings: ex.diagnostics?.mathtypeWarnings,
    });
    assert.ok(
      Number(ex.diagnostics?.autoNumberedCount || 0) >= 22,
      `CUM 2 K12 phải đọc numbering.xml >= 22 mục (thực tế: ${ex.diagnostics?.autoNumberedCount})`
    );
    assert.ok(
      Number(ex.diagnostics?.mathtypeDecodedCount || 0) >= 120,
      `CUM 2 K12 phải giải mã >= 120 MathType OLE (thực tế: ${ex.diagnostics?.mathtypeDecodedCount})`
    );
    assert.equal(ex.diagnostics?.mathtypeWarnings?.length || 0, 0, 'CUM 2 K12 không có cảnh báo lỗi MathType');
    assert.equal(scanned.questions.length, 22, 'Toán CUM 2 K12 phải tách đủ 22 câu');
    assert.equal(scanned.diagnostics.mcq, 12, 'CUM 2 K12 phải có 12 NLC');
    assert.equal(scanned.diagnostics.tf, 4, 'CUM 2 K12 phải có 4 Đ/S');
    assert.equal(scanned.diagnostics.short, 6, 'CUM 2 K12 phải có 6 TLN');

    const keyRes = await parseAnswerKeyInput({ file: makeFileLike(cum2KeyPath), standalone: true });
    assert.equal(keyRes.matched, true, 'Tệp đáp án gridSpan=4 CUM 2 K12 phải nhận diện được');
    const merged = mergeAnswerKeyIntoQuestions(scanned.questions, keyRes.activeKey);
    assert.equal(merged.matchedCount, 22, 'CUM 2 K12 phải ghép đủ 22/22 đáp án từ bảng gridSpan=4');
    assert.equal(merged.missingAfterCount, 0, 'CUM 2 K12 không còn câu thiếu đáp án sau ghép');
    pass('A3. Toán CUM 2 K12 + gridSpan=4 key (numbering.xml=22, 120 MTEF, 22/22 merge)');
  }
}

// =========================================================================
// (B) markdown-bridge.js + doc.js: Bảng GFM, sub/sup vs math, XSS & renderOptionContent
// =========================================================================
function runMarkdownAndDocTests() {
  // B1. GFM pipe table round-trip + escaped pipe + $|x|$ + <br> + inline marks
  {
    const md = [
      'Cho bảng số liệu thống kê sau:',
      '| Nhóm | Giá trị $|x|$ | Công thức \\| Ghi chú |',
      '| --- | --- | --- |',
      '| **Nhóm 1** | $H_2O$ & H~2~SO~4~ | x^2^<br>++quan trọng++ |',
      '| *Nhóm 2* | 10 | `code` |',
    ].join('\n');

    assert.equal(hasMarkdownPipeTable(md), true, 'hasMarkdownPipeTable phải nhận diện bảng GFM');
    const doc = markdownToDoc(md);
    const clean = sanitizeDoc(doc);
    const tableNode = clean.content.find((n) => n.type === 'table');
    assert.ok(tableNode, 'markdownToDoc phải tạo node table');
    assert.equal(tableNode.content.length, 3, 'Bảng phải có 1 hàng header + 2 hàng body');
    assert.equal(tableNode.content[0].content.length, 3, 'Hàng header phải có đúng 3 cột (không vỡ vì $|x|$ hay \\|)');
    assert.equal(tableNode.content[0].content[0].type, 'tableHeader');
    assert.equal(tableNode.content[1].content[0].type, 'tableCell');

    const backMd = docToMarkdown(clean);
    assert.equal(hasMarkdownPipeTable(backMd), true, 'docToMarkdown phải xuất lại bảng GFM hợp lệ');
    const roundTripped = markdownToDoc(backMd);
    const rtTable = roundTripped.content.find((n) => n.type === 'table');
    assert.ok(rtTable && rtTable.content.length === 3, 'Round-trip bảng GFM phải giữ nguyên 3 hàng');
    assert.equal(rtTable.content[0].content.length, 3, 'Round-trip bảng GFM phải giữ nguyên 3 cột');

    const box = new MockNode('div');
    renderDoc(clean, box, { docInstance: mockDocument, katex: createMockKatex() });
    const wraps = findTags(box, 'DIV').filter((el) => el.className === 'kv-doc-table-wrap');
    assert.equal(wraps.length, 1, 'renderDoc phải bọc bảng trong .kv-doc-table-wrap');
    assert.equal(wraps[0].getAttribute('data-lenis-prevent'), '', 'Wrapper bảng phải có data-lenis-prevent');
    assert.equal(findTags(box, 'TABLE').length, 1);
    assert.equal(findTags(box, 'THEAD').length, 1);
    assert.equal(findTags(box, 'TBODY').length, 1);
    assert.equal(findTags(box, 'TH').length, 3);
    assert.equal(findTags(box, 'TD').length, 6);
    assert.ok(findTags(box, 'SUB').length >= 2, 'Phải render <sub> cho H~2~SO~4~');
    assert.ok(findTags(box, 'SUP').length >= 1, 'Phải render <sup> cho x^2^');
    assert.ok(findTags(box, 'U').length >= 1, 'Phải render <u> cho ++quan trọng++');
    assert.ok(findTags(box, 'BR').length >= 1, 'Phải render <br> cho <br> trong ô bảng');
    pass('B1. markdown-bridge.js + doc.js: GFM pipe table round-trip, $|x|$, \\|, <br>, DOM render');
  }

  // B2. ~sub~ / ^sup^ vs $x^2$ / $H_2O$ / ~~strike~~ / bare x^2 + y^2 = 1
  {
    const nodes = parseInlineMarkdown('H~2~O, Fe^3+^, $x^2 + H_2O$, ~~giữ nguyên~~, x^2 + y^2 = 1');
    const subNodes = nodes.filter((n) => n.marks?.some((m) => m.type === 'subscript'));
    const supNodes = nodes.filter((n) => n.marks?.some((m) => m.type === 'superscript'));
    const mathNodes = nodes.filter((n) => n.type === 'mathInline');

    assert.equal(subNodes.length, 1, 'Chỉ có 1 mark subscript (2 trong H~2~O)');
    assert.equal(subNodes[0].text, '2');
    assert.equal(supNodes.length, 1, 'Chỉ có 1 mark superscript (3+ trong Fe^3+^), không ăn nhầm x^2 + y^2');
    assert.equal(supNodes[0].text, '3+');
    assert.equal(mathNodes.length, 1, 'Biểu thức $x^2 + H_2O$ giữ nguyên là mathInline');
    assert.equal(mathNodes[0].attrs.latex, 'x^2 + H_2O');

    const joinedText = nodes.filter((n) => n.type === 'text').map((n) => n.text).join('');
    assert.ok(joinedText.includes('~~giữ nguyên~~'), 'Không được tách nhầm ~~strikethrough~~ thành ~sub~');
    assert.ok(joinedText.includes('x^2 + y^2 = 1'), 'Không được nuốt công thức trần x^2 + y^2 = 1');
    pass('B2. markdown-bridge.js: phân tách chính xác ~sub~/^sup^ với $LaTeX$, ~~strike~~ và x^2 + y^2');
  }

  // B3. Nested table, row/col overflow, colspan/rowspan clamp, orphan nodes & XSS rejection
  {
    const hugeRows = [];
    for (let r = 0; r < 95; r += 1) {
      const cells = [];
      for (let c = 0; c < 25; c += 1) {
        cells.push({
          type: r === 0 ? 'tableHeader' : 'tableCell',
          attrs: { colspan: 99, rowspan: 99, onclick: 'alert(1)', style: 'color:red' },
          content: [
            { type: 'paragraph', content: [{ type: 'text', text: r === 0 && c === 0 ? '<img src=x onerror=alert(1)>' : `r${r}c${c}` }] },
            // Bảng lồng trực tiếp + lồng trong blockquote -> phải bị chặn hoàn toàn
            ...(r === 1 && c === 0
              ? [
                  {
                    type: 'table',
                    content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'nested1' }] }] }] }],
                  },
                  {
                    type: 'blockquote',
                    content: [
                      {
                        type: 'table',
                        content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'nested2' }] }] }] }],
                      },
                    ],
                  },
                ]
              : []),
          ],
        });
      }
      hugeRows.push({ type: 'tableRow', content: cells });
    }

    const evilDoc = {
      type: 'doc',
      content: [
        // Orphan tableRow / tableCell ở top-level -> phải bị loại
        { type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'orphan' }] }] }] },
        { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'orphan2' }] }] },
        { type: 'table', content: hugeRows },
      ],
    };

    const clean = sanitizeDoc(evilDoc);
    assert.equal(clean.content.length, 1, 'Chỉ giữ node table hợp lệ, loại sạch orphan tableRow/tableCell');
    const tbl = clean.content[0];
    assert.equal(tbl.type, 'table');
    assert.ok(tbl.content.length <= 80, `Số hàng phải <= 80 (thực tế: ${tbl.content.length})`);
    assert.ok(tbl.content[0].content.length <= 20, `Số cột phải <= 20 (thực tế: ${tbl.content[0].content.length})`);
    const firstCell = tbl.content[0].content[0];
    assert.equal(firstCell.attrs.colspan, 20, 'colspan vượt quá 20 phải bị kẹp về 20');
    assert.equal(firstCell.attrs.rowspan, 50, 'rowspan vượt quá 50 phải bị kẹp về 50');
    assert.equal(firstCell.attrs.onclick, undefined, 'Thuộc tính lạ onclick phải bị xóa');
    assert.equal(firstCell.attrs.style, undefined, 'Thuộc tính lạ style phải bị xóa');

    // Kiểm tra không còn bất kỳ node table nào nằm bên trong cell
    const box = new MockNode('div');
    renderDoc(clean, box, { docInstance: mockDocument });
    assert.equal(findTags(box, 'TABLE').length, 1, 'Không được xuất hiện bảng lồng nhau sau sanitize/render');
    assert.equal(findTags(box, 'IMG').length, 0, 'Payload <img onerror> trong ô bảng không được tạo thẻ IMG');
    assert.equal(findTags(box, 'SCRIPT').length, 0);
    pass('B3. doc.js: chặn bảng lồng nhau, kẹp <=80x20 & colspan/rowspan, bỏ orphan & chống XSS bảng');
  }

  // B4. renderOptionContent: inline marks + KaTeX + GFM table + TipTap doc + chống XSS
  {
    const boxInline = new MockNode('div');
    renderOptionContent(
      '**Đậm** *nghiêng* ++gạch++ H~2~O x^2^ `code` $\\frac{1}{2}$ <script>alert(1)</script>',
      boxInline,
      { docInstance: mockDocument, katex: createMockKatex() }
    );
    assert.equal(findTags(boxInline, 'STRONG').length, 1);
    assert.equal(findTags(boxInline, 'EM').length, 1);
    assert.equal(findTags(boxInline, 'U').length, 1);
    assert.equal(findTags(boxInline, 'SUB').length, 1);
    assert.equal(findTags(boxInline, 'SUP').length, 1);
    assert.equal(findTags(boxInline, 'CODE').length, 1);
    assert.equal(findTags(boxInline, 'SCRIPT').length, 0, 'renderOptionContent không được sinh thẻ script');
    assert.ok(
      findTags(boxInline, 'SPAN').some((s) => s.className === 'kv-doc-math-inline'),
      'renderOptionContent phải render công thức LaTeX'
    );

    const boxTable = new MockNode('div');
    renderOptionContent('| x | 1 | 2 |\n| --- | --- | --- |\n| y | 3 | 4 |', boxTable, {
      docInstance: mockDocument,
    });
    assert.equal(findTags(boxTable, 'TABLE').length, 1, 'renderOptionContent phải render bảng GFM trong phương án');

    const boxDoc = new MockNode('div');
    renderOptionContent(markdownToDoc('Phương án **doc** với $a^2$'), boxDoc, {
      docInstance: mockDocument,
      katex: createMockKatex(),
    });
    assert.equal(findTags(boxDoc, 'STRONG').length, 1);
    pass('B4. doc.js: renderOptionContent hỗ trợ inline marks, $LaTeX$, bảng GFM, TipTap doc & an toàn XSS');
  }
}

// =========================================================================
// (C) question-fingerprint.js + api/convert.js mode='dedupe_verify'
// =========================================================================
async function runFingerprintAndDedupeTests() {
  // C1. Layer 1 canonical & math_skeleton hashes
  {
    const q1 = {
      qtype: 'mcq',
      content: markdownToDoc('(NT1) Tính tích phân $I = \\dfrac{1}{2} \\cdot \\left(x^{2} + 1\\right)$?'),
      options: ['$A = 1$', '$B = 2$', '$C = 3$', '$D = 4$'],
    };
    const q2 = {
      qtype: 'mcq',
      content: markdownToDoc('Câu 5: **Tính tích phân** $I = \\frac{1}{2} \\times (x^2 + 1)$?'),
      // Đảo thứ tự các phương án A/B/C/D
      options: ['$D = 4$', '$B = 2$', '$A = 1$', '$C = 3$'],
    };
    const fp1 = computeQuestionFingerprints(q1);
    const fp2 = computeQuestionFingerprints(q2);
    assert.equal(fp1.canonical_hash, fp2.canonical_hash, 'canonical_hash phải bất biến với LaTeX tương đương, (NT1), bold & đảo phương án');

    // Câu cùng lời dẫn chung nhưng khác phương án -> PHẢI tách canonical_hash
    const g1 = {
      qtype: 'mcq',
      content: markdownToDoc('Chọn khẳng định đúng:'),
      options: ['Hàm số đồng biến trên $\\mathbb{R}$', 'Hàm số nghịch biến trên $\\mathbb{R}$', 'Có 1 cực trị', 'Vô nghiệm'],
    };
    const g2 = {
      qtype: 'mcq',
      content: markdownToDoc('Chọn khẳng định đúng:'),
      options: ['DNA có cấu trúc mạch kép', 'RNA gồm 4 loại nu A, T, G, C', 'Ribosome tổng hợp lipid', 'Ty thể chỉ có ở thực vật'],
    };
    assert.notEqual(
      computeQuestionFingerprints(g1).canonical_hash,
      computeQuestionFingerprints(g2).canonical_hash,
      'Hai câu lời dẫn chung khác phương án KHÔNG được trùng canonical_hash'
    );

    // Biến thể đổi số liệu: khác canonical_hash nhưng trùng math_skeleton_hash
    const v1 = {
      qtype: 'mcq',
      content: markdownToDoc('Tìm cực trị của hàm số $y = x^3 - 3x + 2$ trên đoạn $[0; 2]$.'),
      options: ['1', '2', '3', '4'],
    };
    const v2 = {
      qtype: 'mcq',
      content: markdownToDoc('Tìm cực trị của hàm số $y = x^3 - 6x + 5$ trên đoạn $[0; 4]$.'),
      options: ['5', '6', '7', '8'],
    };
    const fpV1 = computeQuestionFingerprints(v1);
    const fpV2 = computeQuestionFingerprints(v2);
    assert.notEqual(fpV1.canonical_hash, fpV2.canonical_hash, 'Câu đổi số liệu phải khác canonical_hash');
    assert.equal(fpV1.math_skeleton_hash, fpV2.math_skeleton_hash, 'Câu cùng khuôn mẫu đổi số phải trùng math_skeleton_hash');
    pass('C1. question-fingerprint.js Tầng 1 (bất biến LaTeX/tag/đảo đáp án, tách lời dẫn chung, nhận diện biến thể)');
  }

  // C2. Layer 3 selectDiverseQuestions (cluster, variant spread + backfill, Jaccard >= 0.78, tốc độ <50ms)
  {
    const pool = [
      { id: '1', qtype: 'mcq', content: markdownToDoc('Câu A gốc về nguyên hàm cơ bản'), options: ['1', '2', '3', '4'], dedupe_cluster_id: 'dup-1', canonical_hash: 'h1' },
      { id: '2', qtype: 'mcq', content: markdownToDoc('Câu A bản sao về nguyên hàm cơ bản'), options: ['4', '3', '2', '1'], dedupe_cluster_id: 'dup-1', canonical_hash: 'h2' },
      { id: '3', qtype: 'mcq', content: markdownToDoc('Giải phương trình mũ 2^x = 8 trong tập số thực'), options: ['1', '2', '3', '4'], variant_cluster_id: 'var-1', canonical_hash: 'h3' },
      { id: '4', qtype: 'mcq', content: markdownToDoc('Giải phương trình mũ 3^x = 27 trong tập số thực'), options: ['1', '2', '3', '4'], variant_cluster_id: 'var-1', canonical_hash: 'h4' },
      { id: '5', qtype: 'mcq', content: markdownToDoc('Tính thể tích khối chóp có diện tích đáy và chiều cao'), options: ['6', '12', '18', '24'], variant_cluster_id: 'var-2', canonical_hash: 'h5' },
      { id: '6', qtype: 'mcq', content: markdownToDoc('Tính thể tích khối chóp có diện tích đáy và chiều cao khác số'), options: ['10', '20', '30', '40'], variant_cluster_id: 'var-2', canonical_hash: 'h6' },
      // Cặp gần trùng không gắn cluster -> bị lưới Jaccard >= 0.78 chặn
      { id: '7', qtype: 'mcq', content: markdownToDoc('Quá trình phiên mã tổng hợp phân tử mRNA diễn ra trong nhân tế bào nhân thực theo nguyên tắc bổ sung'), options: ['Đúng', 'Sai', 'Không rõ', 'Tùy loài'], canonical_hash: 'h7' },
      { id: '8', qtype: 'mcq', content: markdownToDoc('Quá trình phiên mã tổng hợp phân tử mRNA diễn ra trong nhân tế bào nhân thực theo nguyên tắc bổ sung nhé'), options: ['Đúng', 'Sai', 'Không rõ', 'Tùy loài'], canonical_hash: 'h8' },
    ];

    const pick4 = selectDiverseQuestions(pool, { limit: 4 });
    const ids4 = pick4.map((q) => q.id);
    assert.equal(ids4.length, 4);
    assert.ok(!(ids4.includes('1') && ids4.includes('2')), 'Không bao giờ lấy 2 câu cùng dedupe_cluster_id');
    assert.ok(!(ids4.includes('3') && ids4.includes('4')), 'Lượt 1 không lấy 2 biến thể cùng variant_cluster_id khi còn cụm khác');
    assert.ok(!(ids4.includes('7') && ids4.includes('8')), 'Lưới Jaccard >= 0.78 phải loại câu gần trùng chưa gắn cụm');

    // Khi limit = 6 (lớn hơn số cụm độc lập = 4): được bù câu biến thể (4, 6) nhưng TUYỆT ĐỐI không lấy bản sao dup-1 ('2') hay near-dup ('8')
    const pickAll = selectDiverseQuestions(pool, { limit: 10 });
    const idsAll = pickAll.map((q) => q.id);
    assert.equal(idsAll.includes('2'), false, 'Bản sao dedupe_cluster_id tuyệt đối không được bù');
    assert.equal(idsAll.includes('8'), false, 'Near-duplicate Jaccard >= 0.78 tuyệt đối không được bù');
    assert.equal(idsAll.length, 6, 'Phải bù đủ 2 câu biến thể round-robin (tổng 6 câu)');

    // Benchmark 600 -> 40 câu (dùng từ vựng đa dạng để là các câu thực sự khác nhau)
    const topics = [
      'nguyên hàm lượng giác', 'tích phân từng phần', 'hình chóp tứ giác đều', 'mặt cầu ngoại tiếp',
      'xác suất có điều kiện', 'phương trình logarit', 'số phức liên hợp', 'tọa độ không gian Oxyz',
      'đột biến nhiễm sắc thể', 'di truyền liên kết giới tính', 'quang hợp chu trình Calvin', 'hô hấp tế bào hiếu khí',
      'phản ứng este hóa', 'điện phân dung dịch muối', 'pin điện hóa kẽm đồng', 'cân bằng hóa học khí',
      'dao động điều hòa con lắc', 'sóng cơ giao thoa', 'dòng điện xoay chiều RLC', 'quang phổ nguyên tử Hidro',
    ];
    const verbs = ['Tính giá trị', 'Xác định biểu thức', 'Chứng minh tính chất', 'So sánh kết quả', 'Phân tích đồ thị', 'Tìm điều kiện'];
    const extras = ['theo định nghĩa chuẩn', 'trong trường hợp đặc biệt', 'khi tham số thay đổi', 'trên đoạn khép kín', 'với sai số tối thiểu', 'trong điều kiện tiêu chuẩn', 'ở trạng thái cân bằng'];
    const bigPool = Array.from({ length: 600 }, (_, i) => ({
      id: `q-${i}`,
      qtype: i % 3 === 0 ? 'mcq' : i % 3 === 1 ? 'tf' : 'short',
      content: markdownToDoc(
        `${verbs[i % verbs.length]} về ${topics[i % topics.length]} kết hợp ${topics[(i * 7 + 3) % topics.length]} ${extras[i % extras.length]} mã_${i} khóa_${i * 13}.`
      ),
      options: i % 3 === 2 ? null : [`pa_${i}_a`, `pa_${i}_b`, `pa_${i}_c`, `pa_${i}_d`],
      canonical_hash: `canon-${i % 450}`,
      variant_cluster_id: `v-${i % 120}`,
    }));
    const t0 = performance.now();
    const drawn = selectDiverseQuestions(bigPool, { limit: 40 });
    const elapsed = performance.now() - t0;
    assert.equal(drawn.length, 40);
    assert.ok(elapsed < 100, `selectDiverseQuestions 600->40 phải nhanh (<100ms, thực tế: ${elapsed.toFixed(2)}ms)`);
    pass(`C2. question-fingerprint.js Tầng 3 (cluster/variant/Jaccard/backfill & 600->40 trong ${elapsed.toFixed(2)}ms)`);
  }

  // C3. api/convert.js mode='dedupe_verify' mock 403 / 400 / 200 checks
  {
    const prevEnv = {
      GEMINI_API_KEY: process.env.GEMINI_API_KEY,
      SUPABASE_URL: process.env.SUPABASE_URL,
      SUPABASE_PUBLISHABLE_KEY: process.env.SUPABASE_PUBLISHABLE_KEY,
    };
    const prevFetch = globalThis.fetch;

    process.env.GEMINI_API_KEY = 'test-gemini-key';
    process.env.SUPABASE_URL = 'https://mock.supabase.co';
    process.env.SUPABASE_PUBLISHABLE_KEY = 'test-anon-key';

    const invokeHandler = async (body, { token = 'valid-jwt' } = {}) => {
      const req = {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          host: 'knowverse.local',
          origin: 'https://knowverse.local',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body,
      };
      const out = { statusCode: 200, headers: {}, bodyText: '', writableEnded: false };
      const res = {
        setHeader(k, v) {
          out.headers[k.toLowerCase()] = v;
        },
        set statusCode(code) {
          out.statusCode = code;
        },
        get statusCode() {
          return out.statusCode;
        },
        get writableEnded() {
          return out.writableEnded;
        },
        on() {},
        off() {},
        end(payload) {
          out.bodyText = String(payload || '');
          out.writableEnded = true;
        },
      };
      await convertHandler(req, res);
      return { status: out.statusCode, json: JSON.parse(out.bodyText || '{}') };
    };

    try {
      // 1) 400 bad_request khi pairs rỗng hoặc > 30
      globalThis.fetch = async () => {
        throw new Error('Không được gọi fetch khi payload pairs không hợp lệ');
      };
      const r400Empty = await invokeHandler({ mode: 'dedupe_verify', pairs: [] });
      assert.equal(r400Empty.status, 400);
      assert.equal(r400Empty.json.error, 'bad_request');

      const over30 = Array.from({ length: 31 }, (_, i) => ({
        pair_id: `p${i}`,
        qtype: 'mcq',
        a: { stem: `A ${i}` },
        b: { stem: `B ${i}` },
      }));
      const r400Over = await invokeHandler({ mode: 'dedupe_verify', pairs: over30 });
      assert.equal(r400Over.status, 400);
      assert.equal(r400Over.json.error, 'bad_request');

      // 2) 403 forbidden khi is_admin trả false
      globalThis.fetch = async (url) => {
        if (String(url).includes('/rest/v1/rpc/is_admin')) {
          return new Response(JSON.stringify(false), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      };
      const samplePairs = [
        { pair_id: 'p1', qtype: 'mcq', a: { stem: 'Đạo hàm của x^2?' }, b: { stem: 'Tính đạo hàm y = x^2' } },
        { pair_id: 'p2', qtype: 'mcq', a: { stem: 'Tìm cực trị y = x^3 - 3x' }, b: { stem: 'Tìm cực trị y = x^3 - 6x' } },
      ];
      const r403 = await invokeHandler({ mode: 'dedupe_verify', subject: 'Toán 12', pairs: samplePairs });
      assert.equal(r403.status, 403);
      assert.equal(r403.json.error, 'forbidden');

      // 3) 200 OK khi is_admin trả true + Gemini trả verdicts chuẩn
      globalThis.fetch = async (url) => {
        if (String(url).includes('/rest/v1/rpc/is_admin')) {
          return new Response(JSON.stringify(true), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (String(url).includes('generativelanguage.googleapis.com')) {
          const geminiPayload = {
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        verdicts: [
                          { pair_id: 'p1', verdict: 'duplicate' },
                          { pair_id: 'p2', verdict: 'variant' },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          };
          return new Response(JSON.stringify(geminiPayload), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        throw new Error(`Unexpected fetch URL: ${url}`);
      };
      const r200 = await invokeHandler({ mode: 'dedupe_verify', subject: 'Toán 12', pairs: samplePairs });
      assert.equal(r200.status, 200);
      assert.equal(r200.json.ok, true);
      assert.deepEqual(r200.json.verdicts, [
        { pair_id: 'p1', verdict: 'duplicate' },
        { pair_id: 'p2', verdict: 'variant' },
      ]);
      pass('C3. api/convert.js mode="dedupe_verify" (400 bad_request, 403 non-admin, 200 admin verdicts)');
    } finally {
      globalThis.fetch = prevFetch;
      for (const [k, v] of Object.entries(prevEnv)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }
}

// =========================================================================
// (D) lesson-filters.js expandable-card contract + content-router.js routes
// =========================================================================
function runHeaderAndRouterTests() {
  // D1. buildQuizHeaderActions expandable-card contract
  {
    const empty = buildQuizHeaderActions({}, []);
    assert.deepEqual(empty, [], 'Không có subjectId -> trả mảng rỗng');

    const actions = buildQuizHeaderActions(
      { subjectId: 'sub-toan-12', subjectName: 'Toán', gradeId: 12 },
      [{ id: 'les-1', title: 'Bài 1' }]
    );
    assert.equal(actions.length, 1, 'Phải phát đúng 1 thẻ gộp expandable-card');
    const card = actions[0];
    assert.equal(card.layout, 'expandable-card');
    assert.equal(Array.isArray(card.parts) && card.parts.length, 2, 'Thẻ gộp phải có đúng 2 phần (Ngân hàng đề & Ôn câu sai)');

    const [bankPart, wrongPart] = card.parts;
    assert.equal(bankPart.key, 'bank');
    assert.equal(bankPart.ref.type, 'system_bank');
    assert.equal(bankPart.ref.initialTab, 'bank');
    assert.equal(bankPart.ref.subjectId, 'sub-toan-12');

    assert.equal(wrongPart.key, 'wrong');
    assert.equal(wrongPart.ref.type, 'wrong_review');
    assert.equal(wrongPart.ref.initialTab, 'wrong');
    assert.equal(wrongPart.ref.subjectId, 'sub-toan-12');
    pass('D1. lesson-filters.js: hợp đồng expandable-card (system_bank + wrong_review)');
  }

  // D2. content-router.js /de/ngan-hang-* & /de/on-cau-sai-*
  {
    const bankPath = buildContentRoutePath('quiz', 'system_bank', 'Toán học');
    assert.equal(bankPath, '/de/ngan-hang-toan-hoc');
    assert.equal(buildContentRoutePath('quiz', 'bank', 'Sinh học'), '/de/ngan-hang-sinh-hoc');
    assert.equal(buildContentRoutePath('quiz', 'pool', 'Vật lý'), '/de/ngan-hang-vat-ly');

    const wrongPath = buildContentRoutePath('quiz', 'wrong', 'Toán học');
    assert.equal(wrongPath, '/de/on-cau-sai-toan-hoc');

    const parsedBank = parseContentRoutePath(bankPath);
    assert.deepEqual(parsedBank, {
      type: 'quiz_pool',
      slug: 'toan-hoc',
      canonicalPath: '/de/ngan-hang-toan-hoc',
    });

    const parsedWrong = parseContentRoutePath(wrongPath);
    assert.deepEqual(parsedWrong, {
      type: 'quiz_wrong',
      slug: 'toan-hoc',
      canonicalPath: '/de/on-cau-sai-toan-hoc',
    });

    const parsedInit = parseInitialRouteInput('/de/on-cau-sai-hoa-hoc?ref=nav');
    assert.deepEqual(parsedInit, {
      type: 'quiz_wrong',
      slug: 'hoa-hoc',
      canonicalPath: '/de/on-cau-sai-hoa-hoc',
    });

    // Kiểm tra KaTeX vẫn chạy an toàn với trust:false
    const html = katex.renderToString('x^2 + \\frac{1}{2}', { throwOnError: false, trust: false });
    assert.ok(html.includes('katex'), 'KaTeX render cơ bản hoạt động');
    pass('D2. content-router.js: tạo & phân tích đường dẫn /de/ngan-hang-* và /de/on-cau-sai-*');
  }
}

// =========================================================================
// (E) Feature 018 US2: Ghép tệp đáp án là đề đầy đủ (.docx) — MCQ + Đ/S + TLN + không tạo lời giải ảo
// =========================================================================
function xmlEsc(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function makeDocxParagraph(runs) {
  const runXml = runs
    .map((r) => {
      const props = [];
      if (r.bold) props.push('<w:b/>');
      if (r.underline) props.push('<w:u w:val="single"/>');
      if (r.color) props.push(`<w:color w:val="${r.color}"/>`);
      if (r.highlight) props.push(`<w:highlight w:val="${r.highlight}"/>`);
      const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
      return `<w:r>${rPr}<w:t xml:space="preserve">${xmlEsc(r.text)}</w:t></w:r>`;
    })
    .join('');
  return `<w:p>${runXml}</w:p>`;
}

async function buildSyntheticDocxFile(fileName, paragraphSpecs) {
  const zip = new JSZip();
  const body = paragraphSpecs.map((runs) => makeDocxParagraph(runs)).join('');
  const xml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${body}</w:body></w:document>`;
  zip.file('word/document.xml', xml);
  const buf = await zip.generateAsync({ type: 'nodebuffer' });
  return {
    name: fileName,
    size: buf.byteLength,
    async arrayBuffer() {
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    },
    async text() {
      return buf.toString('utf8');
    },
  };
}

async function runFullExamAnswerKeyTests() {
  // E1. Đề 22 câu không đáp án (12 TN + 4 Đ/S + 6 TLN) ghép với tệp .docx đề đầy đủ có đáp án đủ dạng
  {
    const rawExamLines = [
      'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.',
      ...Array.from({ length: 12 }, (_, i) => [
        `Câu ${i + 1}. Tính giá trị nguyên hàm cơ bản số ${i + 1} của biểu thức x^${i + 1}.`,
        `A. Phương án A của câu ${i + 1}`,
        `B. Phương án B của câu ${i + 1}`,
        `C. Phương án C của câu ${i + 1}`,
        `D. Phương án D của câu ${i + 1}`,
      ]).flat(),
      'PHẦN II. Câu trắc nghiệm đúng sai.',
      'Câu 13. Cho hàm số f(x) = 2x + 1 liên tục trên R.',
      'a) Nguyên hàm của f(x) là x^2 + x + C.',
      'b) Giá trị F(1) bằng 5 khi F(0) = 0.',
      'c) Tích phân từ 0 đến 1 của f(x) bằng 2.',
      'd) Đạo hàm của f(x) bằng 4.',
      'Câu 14. Cho hàm số g(x) = cos(x) trên đoạn [0; pi].',
      'a) Nguyên hàm của cos(x) là sin(x) + C.',
      'b) Tích phân từ 0 đến pi/2 của cos(x) bằng 1.',
      'c) Giá trị g(0) bằng 0.',
      'd) Hàm số g(x) nhận giá trị âm trên (0; pi/2).',
      'Câu 15. Cho tích phân I = int_0^2 (3x^2) dx.',
      'a) Giá trị của I bằng 8.',
      'b) Nguyên hàm của 3x^2 là x^3 + C.',
      'c) Nếu đổi cận từ 0 đến 1 thì kết quả bằng 3.',
      'd) Tích phân từ 2 đến 0 bằng 8.',
      'Câu 16. Cho diện tích hình phẳng giới hạn bởi y = x^2, y = 0, x = 0, x = 3.',
      'a) Diện tích hình phẳng bằng 9.',
      'b) Công thức tích phân là int_0^3 x^2 dx.',
      'c) Thể tích vật thể tròn xoay không phụ thuộc pi.',
      'd) Hàm số y = x^2 không âm trên [0; 3].',
      'PHẦN III. Câu trắc nghiệm trả lời ngắn.',
      ...Array.from({ length: 6 }, (_, i) => `Câu ${17 + i}. Tính tích phân xác định bài ngắn số ${i + 1} với cận 0 đến ${i + 2}.`),
    ];

    const scannedExam = scanRawQuizDeterministically(rawExamLines.join('\n'));
    assert.equal(scannedExam.questions.length, 22, 'Đề mẫu phải tách đủ 22 câu');
    assert.equal(scannedExam.diagnostics.missingAnswerCount, 22, 'Đề gốc chưa có đáp án nào');

    const expectedMcqLetters = ['A', 'B', 'C', 'D', 'B', 'C', 'A', 'D', 'C', 'B', 'D', 'A'];
    const keyParagraphs = [[{ text: 'PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.', bold: true }]];
    for (let i = 0; i < 12; i += 1) {
      const correct = expectedMcqLetters[i];
      keyParagraphs.push([{ text: `Câu ${i + 1}. Tính giá trị nguyên hàm cơ bản số ${i + 1} của biểu thức x^${i + 1}.` }]);
      for (const letter of ['A', 'B', 'C', 'D']) {
        const isAns = letter === correct;
        keyParagraphs.push([
          {
            text: `${letter}. Phương án ${letter} của câu ${i + 1}`,
            color: isAns && i % 2 === 0 ? 'FF0000' : undefined,
            underline: isAns && i % 2 === 1,
          },
        ]);
      }
      if (i === 0) {
        keyParagraphs.push([{ text: 'Lời giải: Áp dụng công thức nguyên hàm lũy thừa cơ bản.' }]);
      }
    }

    keyParagraphs.push([{ text: 'PHẦN II. Câu trắc nghiệm đúng sai.', bold: true }]);
    // Câu 13: Đánh dấu bằng màu đỏ trên ý Đúng (a, c Đúng; b, d Sai)
    keyParagraphs.push([{ text: 'Câu 13. Cho hàm số f(x) = 2x + 1 liên tục trên R.' }]);
    keyParagraphs.push([{ text: 'a) Nguyên hàm của f(x) là x^2 + x + C.', color: 'FF0000' }]);
    keyParagraphs.push([{ text: 'b) Giá trị F(1) bằng 5 khi F(0) = 0.' }]);
    keyParagraphs.push([{ text: 'c) Tích phân từ 0 đến 1 của f(x) bằng 2.', color: 'FF0000' }]);
    keyParagraphs.push([{ text: 'd) Đạo hàm của f(x) bằng 4.' }]);

    // Câu 14: Ghi nhãn (Đúng)/(Sai) in đậm ở cuối từng mệnh đề (a, b Đúng; c, d Sai)
    keyParagraphs.push([{ text: 'Câu 14. Cho hàm số g(x) = cos(x) trên đoạn [0; pi].' }]);
    keyParagraphs.push([{ text: 'a) Nguyên hàm của cos(x) là sin(x) + C. ' }, { text: '(Đúng)', bold: true }]);
    keyParagraphs.push([{ text: 'b) Tích phân từ 0 đến pi/2 của cos(x) bằng 1. ' }, { text: '(Đúng)', bold: true }]);
    keyParagraphs.push([{ text: 'c) Giá trị g(0) bằng 0. ' }, { text: '(Sai)', bold: true }]);
    keyParagraphs.push([{ text: 'd) Hàm số g(x) nhận giá trị âm trên (0; pi/2). ' }, { text: '(Sai)', bold: true }]);

    // Câu 15: Đánh dấu bằng gạch chân trên ý Đúng (a, b Đúng; c, d Sai)
    keyParagraphs.push([{ text: 'Câu 15. Cho tích phân I = int_0^2 (3x^2) dx.' }]);
    keyParagraphs.push([{ text: 'a) Giá trị của I bằng 8.', underline: true }]);
    keyParagraphs.push([{ text: 'b) Nguyên hàm của 3x^2 là x^3 + C.', underline: true }]);
    keyParagraphs.push([{ text: 'c) Nếu đổi cận từ 0 đến 1 thì kết quả bằng 3.' }]);
    keyParagraphs.push([{ text: 'd) Tích phân từ 2 đến 0 bằng 8.' }]);

    // Câu 16: Đáp án nằm trong mục Lời giải thật sự (a, b, d Đúng; c Sai)
    keyParagraphs.push([{ text: 'Câu 16. Cho diện tích hình phẳng giới hạn bởi y = x^2, y = 0, x = 0, x = 3.' }]);
    keyParagraphs.push([{ text: 'a) Diện tích hình phẳng bằng 9.' }]);
    keyParagraphs.push([{ text: 'b) Công thức tích phân là int_0^3 x^2 dx.' }]);
    keyParagraphs.push([{ text: 'c) Thể tích vật thể tròn xoay không phụ thuộc pi.' }]);
    keyParagraphs.push([{ text: 'd) Hàm số y = x^2 không âm trên [0; 3].' }]);
    keyParagraphs.push([{ text: 'Lời giải:', bold: true }]);
    keyParagraphs.push([{ text: 'a) Đúng. Vì tích phân từ 0 đến 3 của x^2 bằng 9.' }]);
    keyParagraphs.push([{ text: 'b) Đúng. Do x^2 >= 0 trên [0; 3].' }]);
    keyParagraphs.push([{ text: 'c) Sai. Thể tích tròn xoay luôn có hệ số pi.' }]);
    keyParagraphs.push([{ text: 'd) Đúng. Với mọi x thực thì x^2 >= 0.' }]);

    keyParagraphs.push([{ text: 'PHẦN III. Câu trắc nghiệm trả lời ngắn.', bold: true }]);
    const expectedShorts = ['12', '4,5', '-3', '10', '2,25', '7'];
    for (let i = 0; i < 6; i += 1) {
      keyParagraphs.push([{ text: `Câu ${17 + i}. Tính tích phân xác định bài ngắn số ${i + 1} với cận 0 đến ${i + 2}.` }]);
      keyParagraphs.push([{ text: `Đáp án: ${expectedShorts[i]}` }]);
    }

    const keyDocxFile = await buildSyntheticDocxFile('Toan12_NguyenHam_CoDapAn.docx', keyParagraphs);
    const keyRes = await parseAnswerKeyInput({ file: keyDocxFile, standalone: true });
    assert.equal(keyRes.matched, true, 'Tệp đề đầy đủ .docx phải nhận diện được');

    const merged = mergeAnswerKeyIntoQuestions(scannedExam.questions, keyRes.activeKey);
    assert.equal(merged.matchedCount, 22, `Phải ghép đủ 22/22 câu (thực tế: ${merged.matchedCount})`);
    assert.equal(merged.missingAfterCount, 0, 'Không được còn câu thiếu đáp án sau khi ghép');
    assert.equal(
      merged.explainsAddedCount,
      2,
      `Chỉ được thêm đúng 2 lời giải thật (Câu 1 & Câu 16), không tạo lời giải ảo (thực tế: ${merged.explainsAddedCount})`
    );

    const tfQs = merged.questions.filter((q) => q.qtype === 'tf');
    assert.equal(tfQs.length, 4);
    assert.deepEqual(tfQs[0].answer.values, [true, false, true, false], 'Câu 13 Đ/S (màu đỏ) phải đúng 4/4 ý');
    assert.deepEqual(tfQs[1].answer.values, [true, true, false, false], 'Câu 14 Đ/S (nhãn đậm) phải đúng 4/4 ý');
    assert.deepEqual(tfQs[2].answer.values, [true, true, false, false], 'Câu 15 Đ/S (gạch chân) phải đúng 4/4 ý');
    assert.deepEqual(tfQs[3].answer.values, [true, true, false, true], 'Câu 16 Đ/S (trong Lời giải) phải đúng 4/4 ý');

    const shortQs = merged.questions.filter((q) => q.qtype === 'short');
    assert.deepEqual(
      shortQs.map((q) => q.answer.accepted[0]),
      expectedShorts,
      '6 câu trả lời ngắn phải khớp đúng đáp số'
    );
    pass('E1. Ghép tệp đáp án đề đầy đủ .docx 22/22 câu (12 TN + 4 Đ/S đa kiểu + 6 TLN, 2 lời giải thật, 0 lời giải ảo)');
  }

  // E2. Đánh số lệch (1..22 liên tục vs 1..4 theo phần) & đảo thứ tự câu Đ/S -> khớp chuẩn theo nội dung đề
  {
    const examText = [
      'PHẦN II. Câu trắc nghiệm đúng sai.',
      'Câu 13. Khảo sát tính đơn điệu của hàm bậc ba y = x^3 - 3x trên tập số thực.',
      'a) Đạo hàm y\' = 3x^2 - 3.',
      'b) Hàm số đồng biến trên (-1; 1).',
      'c) Hàm số đạt cực đại tại x = -1.',
      'd) Giá trị cực tiểu bằng 2.',
      'Câu 14. Xét đường thẳng d trong không gian Oxyz đi qua M(1; 2; 3).',
      'a) Điểm M thuộc đường thẳng d.',
      'b) Vectơ chỉ phương là u = (1; 0; 1).',
      'c) Đường thẳng song song trục Oz.',
      'd) Hình chiếu của M lên Oxy là (1; 2; 0).',
    ].join('\n');
    const scanned = scanRawQuizDeterministically(examText);
    assert.equal(scanned.questions.length, 2);

    // Tệp đáp án đánh lại số Câu 1, Câu 2 VÀ đảo thứ tự 2 câu
    const keyParagraphs = [
      [{ text: 'PHẦN II. Câu trắc nghiệm đúng sai.', bold: true }],
      [{ text: 'Câu 1. Xét đường thẳng d trong không gian Oxyz đi qua M(1; 2; 3).' }],
      [{ text: 'a) Điểm M thuộc đường thẳng d. (Đúng)' }],
      [{ text: 'b) Vectơ chỉ phương là u = (1; 0; 1). (Đúng)' }],
      [{ text: 'c) Đường thẳng song song trục Oz. (Sai)' }],
      [{ text: 'd) Hình chiếu của M lên Oxy là (1; 2; 0). (Đúng)' }],
      [{ text: 'Câu 2. Khảo sát tính đơn điệu của hàm bậc ba y = x^3 - 3x trên tập số thực.' }],
      [{ text: 'a) Đạo hàm y\' = 3x^2 - 3. (Đúng)' }],
      [{ text: 'b) Hàm số đồng biến trên (-1; 1). (Sai)' }],
      [{ text: 'c) Hàm số đạt cực đại tại x = -1. (Đúng)' }],
      [{ text: 'd) Giá trị cực tiểu bằng 2. (Sai)' }],
    ];
    const keyFile = await buildSyntheticDocxFile('DapAn_DaoThuTu.docx', keyParagraphs);
    const keyRes = await parseAnswerKeyInput({ file: keyFile, standalone: true });
    const merged = mergeAnswerKeyIntoQuestions(scanned.questions, keyRes.activeKey);
    assert.equal(merged.matchedCount, 2);
    assert.equal(merged.missingAfterCount, 0);
    assert.deepEqual(merged.questions[0].answer.values, [true, false, true, false], 'Câu 13 phải khớp đúng đáp án theo nội dung dù bị đảo thứ tự');
    assert.deepEqual(merged.questions[1].answer.values, [true, true, false, true], 'Câu 14 phải khớp đúng đáp án theo nội dung dù bị đảo thứ tự');
    pass('E2. Ghép đáp án lệch đánh số + đảo thứ tự câu hỏi nhờ chỉ mục nội dung câu hỏi (byStem)');
  }
}

await runRealKhktCorpusTests();
runMarkdownAndDocTests();
await runFingerprintAndDedupeTests();
runHeaderAndRouterTests();
await runFullExamAnswerKeyTests();

process.stdout.write(`\nDONE: ${passed} passed, ${skipped} skipped.\n`);
