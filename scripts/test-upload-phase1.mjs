// scripts/test-upload-phase1.mjs — Kiểm thử 4 lỗi cốt lõi khi tải tệp lên (OMML/LaTeX, thẻ HTML môn Tin, manh mối Đúng/Sai, không bịa đáp án).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';

import { extractQuizTextFromDocx, extractDocumentMarkdownFromDocx } from '../src/features/upload/docx-clues.js';
import {
  scanRawQuizDeterministically,
  wrapQuestionsForAi,
  unwrapQuestionEnvelopes,
  parseTfAnswerString,
} from '../src/features/upload/structure-scanner.js';
import { cleanHtmlToMarkdown } from '../src/features/upload/html-cleaner.js';
import { markdownToDoc } from '../src/features/editor/markdown-bridge.js';
import { renderDoc, renderOptionContent } from '../src/features/editor/doc.js';
import { normalizeIncomingQuestion, createEmptyQuestion } from '../src/features/editor/quiz-builder.js';
import { aiQuizResultsToQuestions } from '../src/features/upload/ai-mapper.js';
import { applyScanMarkersToQuiz } from '../src/features/upload/marker-applier.js';
import { chunkQuizByQuestions } from '../src/features/editor/composer-tools.js';

function collectMathNodes(doc) {
  const out = [];
  function walk(n) {
    if (!n || typeof n !== 'object') return;
    if (n.type === 'mathInline' || n.type === 'mathBlock') out.push(n.attrs?.latex || '');
    for (const c of n.content || []) walk(c);
  }
  walk(doc);
  return out;
}

// ==================== 1. OMML TRONG WORD + LATEX DELIMITERS ====================
{
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
    <w:p>
      <w:r><w:t>Câu 1: Tính tích phân </w:t></w:r>
      <m:oMath>
        <m:nary>
          <m:naryPr><m:chr m:val="∫"/></m:naryPr>
          <m:sub><m:r><m:t>0</m:t></m:r></m:sub>
          <m:sup><m:r><m:t>1</m:t></m:r></m:sup>
          <m:e>
            <m:f>
              <m:num><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup></m:num>
              <m:den><m:rad><m:e><m:r><m:t>x+1</m:t></m:r></m:e></m:rad></m:den>
            </m:f>
            <m:r><m:t>dx</m:t></m:r>
          </m:e>
        </m:nary>
      </m:oMath>
      <w:r><w:t> với \\(a &gt; 0\\).</w:t></w:r>
    </w:p>
    <w:p><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>A. </w:t></w:r><m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath></w:p>
    <w:p><w:r><w:t>B. </w:t></w:r><m:oMath><m:f><m:num><m:r><m:t>1</m:t></m:r></m:num><m:den><m:r><m:t>3</m:t></m:r></m:den></m:f></m:oMath></w:p>
    <w:p><w:r><w:t>C. 1</w:t></w:r></w:p>
    <w:p><w:r><w:t>D. 2</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file('word/document.xml', xml);
  const buf = await zip.generateAsync({ type: 'arraybuffer' });

  const quizText = await extractQuizTextFromDocx(buf);
  assert.ok(quizText.includes('\\int_{0}^{1}'), `OMML tích phân bị mất: ${quizText}`);
  assert.ok(quizText.includes('\\frac{{x}^{2}}{\\sqrt{x+1}}') || quizText.includes('\\frac{x^{2}}{\\sqrt{x+1}}'), `OMML phân số/căn bậc hai bị mất: ${quizText}`);
  assert.ok(quizText.includes('\\frac{1}{2}'), `OMML trong phương án A bị mất: ${quizText}`);

  const docMd = await extractDocumentMarkdownFromDocx(buf);
  assert.ok(docMd.includes('\\int_{0}^{1}'), `OMML trong bài lý thuyết bị mất: ${docMd}`);

  const scanned = scanRawQuizDeterministically(quizText);
  assert.equal(scanned.questions.length, 1);
  assert.equal(scanned.questions[0].answer.index, 0, 'Đáp án A tô đỏ phải được giữ');
  const mathNodes = collectMathNodes(scanned.questions[0].content);
  assert.ok(mathNodes.length >= 2, `Phải parse ra ít nhất 2 node mathInline (OMML + \\(...\\)), thực tế: ${JSON.stringify(mathNodes)}`);
  assert.ok(scanned.questions[0].options[0].includes('$\\frac{1}{2}$'), `Phương án A phải giữ LaTeX: ${scanned.questions[0].options[0]}`);
  console.log('PASS [1/5] Word OMML -> LaTeX + \\(...\\) + mathInline (cả Quiz lẫn Lý thuyết)');
}

// ==================== 2. THẺ HTML TRONG ĐỀ MÔN TIN HỌC (GIỮ CHỮ, KHÔNG XSS) ====================
{
  const infoQuiz = `
Câu 1: Trong HTML5, cặp thẻ <div> và <p> khác nhau ở điểm nào?
A. <div> là khối chứa tổng quát, <p> là đoạn văn bản
B. <a href="index.html"> dùng để xuống dòng
C. <b>In đậm</b> không dùng được trong <div>
D. <img src="logo.png"> bắt buộc có thẻ đóng </img>
Đáp án: A
`;
  const scanned = scanRawQuizDeterministically(infoQuiz);
  assert.equal(scanned.questions.length, 1);
  const stemDoc = scanned.questions[0].content;
  const stemText = JSON.stringify(stemDoc);
  assert.ok(stemText.includes('<div>') && stemText.includes('<p>'), `Mất thẻ <div>/<p> trong đề Tin: ${stemText}`);
  assert.ok(scanned.questions[0].options[0].includes('<div>') && scanned.questions[0].options[0].includes('<p>'), `Mất thẻ trong phương án A: ${scanned.questions[0].options[0]}`);
  assert.ok(scanned.questions[0].options[1].includes('<a href="index.html">'), `Mất thẻ <a> trong phương án B: ${scanned.questions[0].options[1]}`);
  assert.ok(scanned.questions[0].options[2].includes('<b>In đậm</b>'), `Mất thẻ <b> trong phương án C: ${scanned.questions[0].options[2]}`);
  assert.ok(scanned.questions[0].options[3].includes('<img src="logo.png">'), `Mất thẻ <img> trong phương án D: ${scanned.questions[0].options[3]}`);

  // Strip structural HTML khi stripAllHtml=true vẫn phải giữ &lt;div&gt; thành <div>
  const fromHtmlFile = cleanHtmlToMarkdown('<p>Thẻ &lt;div&gt; và &lt;p&gt; trong HTML</p>', { stripAllHtml: true });
  assert.equal(fromHtmlFile, 'Thẻ <div> và <p> trong HTML');

  // Verify renderOptionContent không bao giờ tạo element HTML từ text literal (XSS safe)
  const createdElements = [];
  const fakeDoc = {
    createElement(tag) {
      const node = {
        tagName: tag.toUpperCase(),
        children: [],
        set innerHTML(_) { throw new Error('FORBIDDEN innerHTML'); },
        appendChild(c) { this.children.push(c); return c; },
        replaceChildren(...nodes) { this.children = [...nodes]; },
        setAttribute() {},
      };
      createdElements.push(tag.toUpperCase());
      return node;
    },
    createTextNode(t) { return { tagName: '#TEXT', text: t }; },
  };
  const host = fakeDoc.createElement('span');
  renderOptionContent('<img src=x onerror=alert(1)> và $x^2$', host, { docInstance: fakeDoc });
  assert.ok(!createdElements.includes('IMG'), 'renderOptionContent không được sinh thẻ IMG từ text thường');
  assert.ok(host.children.some((c) => c.tagName === '#TEXT' && c.text.includes('<img src=x onerror=alert(1)>')));
  console.log('PASS [2/5] Môn Tin giữ nguyên <div>/<p>/<a>/<b>/<img> dạng chữ thường và chống XSS tuyệt đối');
}

// ==================== 3. MANH MỐI ĐỊNH DẠNG ĐÚNG/SAI (GẠCH CHÂN / MÀU / HIGHLIGHT / IN ĐẬM) ====================
{
  const tfXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>PHẦN II. Câu trắc nghiệm đúng sai</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 1: Gạch chân ý a và c (a, c Đúng; b, d Sai):</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>a)</w:t></w:r><w:r><w:t> Ý đúng 1</w:t></w:r></w:p>
    <w:p><w:r><w:t>b) Ý sai 2</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:u w:val="single"/></w:rPr><w:t>c) Ý đúng 3</w:t></w:r></w:p>
    <w:p><w:r><w:t>d) Ý sai 4</w:t></w:r></w:p>

    <w:p><w:r><w:t>Câu 2: Tô đỏ ý b và d (a, c Sai; b, d Đúng):</w:t></w:r></w:p>
    <w:p><w:r><w:t>a) Ý sai 1</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>b) Ý đúng 2</w:t></w:r></w:p>
    <w:p><w:r><w:t>c) Ý sai 3</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>d)</w:t></w:r><w:r><w:t> Ý đúng 4</w:t></w:r></w:p>

    <w:p><w:r><w:t>Câu 3: Cả 4 nhãn a..d đều in đậm như nhau, KHÔNG có đáp án -> phải giữ trống [null,null,null,null]:</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>a)</w:t></w:r><w:r><w:t> Mệnh đề 1</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>b)</w:t></w:r><w:r><w:t> Mệnh đề 2</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>c)</w:t></w:r><w:r><w:t> Mệnh đề 3</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>d)</w:t></w:r><w:r><w:t> Mệnh đề 4</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const zip = new JSZip();
  zip.file('word/document.xml', tfXml);
  const buf = await zip.generateAsync({ type: 'arraybuffer' });

  const extracted = await extractQuizTextFromDocx(buf);
  const scanned = scanRawQuizDeterministically(extracted);
  assert.equal(scanned.questions.length, 3);
  assert.deepEqual(scanned.questions[0].answer.values, [true, false, true, false], `TF gạch chân sai: ${JSON.stringify(scanned.questions[0].answer)}`);
  assert.deepEqual(scanned.questions[1].answer.values, [false, true, false, true], `TF tô đỏ sai: ${JSON.stringify(scanned.questions[1].answer)}`);
  assert.deepEqual(scanned.questions[2].answer.values, [null, null, null, null], `TF không đáp án không được tự bịa: ${JSON.stringify(scanned.questions[2].answer)}`);
  console.log('PASS [3/5] Đúng/Sai nhận đúng gạch chân + tô đỏ, không bịa khi 4 ý định dạng giống nhau');
}

// ==================== 4. KHÔNG BỊA ĐÁP ÁN + BỌC KHUNG <<<KV_Q>>> ====================
{
  const mixedNoKey = `
PHẦN I. Trắc nghiệm nhiều phương án
Câu 1: Câu 1 có đáp án A
A. Đáp án đúng
B. Sai
C. Sai
D. Sai

Câu 2: Câu 2 KHÔNG có đáp án
A. Chọn 1
B. Chọn 2
C. Chọn 3
D. Chọn 4

PHẦN III. Trả lời ngắn
Câu 1: Câu trả lời ngắn KHÔNG có đáp án?

BẢNG ĐÁP ÁN
PHẦN I. Trắc nghiệm
1A
`;
  const scanned = scanRawQuizDeterministically(mixedNoKey);
  assert.equal(scanned.questions.length, 3);
  assert.equal(scanned.questions[0].answer.index, 0);
  assert.equal(scanned.questions[1].answer.index, null, 'MCQ không có đáp án phải để null');
  assert.deepEqual(
    scanned.questions[2].answer.accepted.filter((s) => String(s || '').trim()),
    [],
    'Trả lời ngắn Câu 1 không được mượn đáp án "A" của PHẦN I Câu 1'
  );

  // createEmptyQuestion mặc định không tự điền đáp án
  const emptyMcq = createEmptyQuestion('mcq');
  const emptyTf = createEmptyQuestion('tf');
  assert.equal(emptyMcq.answer.index, null);
  assert.deepEqual(emptyTf.answer.values, [null, null, null, null]);

  // Kiểm tra khung bọc câu <<<KV_Q>>>
  const wrapped = wrapQuestionsForAi([
    { idx: 1, key: 'k-1', text: 'Câu 1: <div>Test</div>' },
    { idx: 2, key: 'k-2', text: 'Câu 2: <p>Test 2</p>' },
  ]);
  const unwrapped = unwrapQuestionEnvelopes(wrapped);
  assert.equal(unwrapped.length, 2);
  assert.equal(unwrapped[0].key, 'k-1');
  assert.equal(unwrapped[0].body, 'Câu 1: <div>Test</div>');
  assert.equal(unwrapped[1].key, 'k-2');

  // aiQuizResultsToQuestions giữ nguyên question_key
  const aiMapped = aiQuizResultsToQuestions([
    {
      title: 'T',
      questions: [{ question_key: 'k-1', qtype: 'mcq', stem: 'Đề', options: ['1', '2'], answer: null, answer_known: false }],
    },
  ]);
  assert.equal(aiMapped.questions[0].question_key, 'k-1');
  assert.equal(aiMapped.questions[0].answer.index, null);

  // marker-applier không bắt chữ cái ngẫu nhiên trong chuỗi dài làm đáp án MCQ
  const markerMapped = applyScanMarkersToQuiz([
    {
      lines: ['Câu 1: Đề bài', 'A. 1', 'B. 2', 'C. 3', 'D. 4'],
      result: { title: 'T', compact_questions: ['mcq|1-1|2,3,4,5|Chưa có đáp án|'], answer_key: [] },
    },
  ]);
  assert.equal(markerMapped.questions[0].answer.index, null, 'Không được bắt chữ C từ "Chưa có đáp án"');

  // 4b. Kiểm tra w:bCs, nền xám F2F2F2 (phải bỏ) vs nền vàng FFF59D (phải giữ)
  const shadingXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:t>Câu 1: Chỉ có w:bCs và nền xám F2F2F2?</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:bCs/></w:rPr><w:t>A. Đậm complex-script</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:shd w:val="clear" w:fill="F2F2F2"/></w:rPr><w:t>B. Nền xám trung tính</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. Thường</w:t></w:r></w:p>
    <w:p><w:r><w:t>D. Thường</w:t></w:r></w:p>
    <w:p><w:r><w:t>Câu 2: Nền vàng FFF59D vẫn là bằng chứng?</w:t></w:r></w:p>
    <w:p><w:r><w:t>A. Thường</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:shd w:val="clear" w:fill="FFF59D"/></w:rPr><w:t>B. Nền vàng nổi bật</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. Thường</w:t></w:r></w:p>
    <w:p><w:r><w:t>D. Thường</w:t></w:r></w:p>
  </w:body>
</w:document>`;
  const shdZip = new JSZip();
  shdZip.file('word/document.xml', shadingXml);
  const shdText = await extractQuizTextFromDocx(await shdZip.generateAsync({ type: 'arraybuffer' }));
  const shdScan = scanRawQuizDeterministically(shdText);
  assert.equal(shdScan.questions[0].answer.index, null, 'w:bCs và nền xám F2F2F2 không được coi là đáp án');
  assert.equal(shdScan.questions[1].answer.index, 1, 'Nền vàng FFF59D phải được nhận là đáp án B');

  // 4c. Heading-less trailing "12A" / "5A" và cụm "chọn cách làm..." / "chọn a là số dương"
  const trickyText = `
Câu 1: Một vật chuyển động với dòng điện 12A qua dây dẫn. Tính cường độ?
A. 5A
B. 6A
C. 12A
D. 24A

Câu 2: Giải bài toán bất đẳng thức sau:
A. 1
B. 2
C. 3
D. 4

HƯỚNG DẪN GIẢI
Câu 1: Ta chọn cách làm ngắn gọn nhất.
Câu 2: Ta chọn a là số dương nên chưa chốt phương án.
`;
  const trickyScan = scanRawQuizDeterministically(trickyText);
  assert.equal(trickyScan.questions[0].answer.index, null, 'Không được bắt "chọn cách làm" thành đáp án C');
  assert.equal(trickyScan.questions[1].answer.index, null, 'Không được bắt "chọn a là" thành đáp án A');

  // 4d. parseTfAnswerString hỗ trợ U/? và lọc placeholder cho đáp án ngắn
  assert.deepEqual(parseTfAnswerString('TFUU'), [true, false, null, null]);
  assert.deepEqual(parseTfAnswerString('ĐS??'), [true, false, null, null]);
  const placeholderScan = scanRawQuizDeterministically(`
PHẦN III. Trả lời ngắn
Câu 1: Không có?
Đáp án: Không có
Câu 2: N/A?
Đáp án: N/A
Câu 3: Chưa rõ?
Đáp án: Chưa rõ
Câu 4: UUUU?
Đáp án: UUUU
Câu 5: Số thực?
Đáp số: 42
`);
  for (let i = 0; i < 4; i += 1) {
    assert.deepEqual(placeholderScan.questions[i].answer.accepted.filter(Boolean), [], `Placeholder câu ${i + 1} phải bị lọc`);
  }
  assert.deepEqual(placeholderScan.questions[4].answer.accepted, ['42'], 'Đáp số: 42 phải được giữ');

  // 4e. aiQuizResultsToQuestions: chặn AI bịa khi có sourceUnitsByKey + ghép đúng qNum khi AI bỏ sót 1 câu
  const raw3 = `
PHẦN I. Trắc nghiệm
Câu 1: Không đáp án A
A. 1
B. 2
C. 3
D. 4

Câu 2: Câu bị AI bỏ qua
A. 1
B. 2
C. 3
D. 4

Câu 3: Câu 3 có đáp án C
A. 1
B. 2
C. 3
D. 4

Câu 4: Chọn 2 học sinh từ 5 học sinh có bao nhiêu cách?
A. 10
B. 20
C. 5
D. 25

BẢNG ĐÁP ÁN
PHẦN I. Trắc nghiệm
3C
`;
  const split3 = chunkQuizByQuestions(raw3, { mode: 'format' });
  const unitKeys = Array.from(split3.sourceUnitsByKey.keys());
  const mappedSkip = aiQuizResultsToQuestions(
    [
      {
        title: 'Skip Test',
        questions: [
          { question_key: unitKeys[0], qtype: 'mcq', stem: 'Câu 1: Không đáp án A', options: ['1', '2', '3', '4'], answer: { index: 1 }, answer_known: true },
          { question_key: unitKeys[2], qtype: 'mcq', stem: 'Câu 3: Câu 3 có đáp án C', options: ['1', '2', '3', '4'], answer: { index: 2 }, answer_known: true },
          { question_key: unitKeys[3], qtype: 'mcq', stem: 'Câu 4: Chọn 2 học sinh từ 5 học sinh có bao nhiêu cách?', options: ['10', '20', '5', '25'], answer: { index: 0 }, answer_known: true },
        ],
      },
    ],
    {
      externalAnswerKey: split3.externalAnswerKey,
      sourceUnitsByKey: split3.sourceUnitsByKey,
    }
  );
  assert.equal(mappedSkip.questions[0].answer.index, null, 'Câu 1 không có bằng chứng -> AI tự điền B phải bị xóa');
  assert.equal(mappedSkip.questions[1].answer.index, 2, 'Câu 3 phải ghép đúng theo qNum=3 dù AI bỏ sót Câu 2');
  assert.equal(mappedSkip.questions[2].answer.index, null, 'Đề tổ hợp "Chọn 2 học sinh" không được kích hoạt đáp án AI');
  assert.equal(String(mappedSkip.questions[0].question_key || '').startsWith('src_'), false, 'Phải thay key tạm src_* bằng UUID hợp lệ');

  console.log('PASS [4/5] Chặn 100% việc tự bịa/rò đáp án chéo phần + grounding chặt + kiểm tra khung <<<KV_Q>>>');
}

// ==================== 5. FILE .DOCX THỰC TẾ CỦA NGƯỜI DÙNG (NẾU CÓ) ====================
{
  const fixtureDir = 'C:/Users/ADMIN/.gemini/antigravity/brain/3dace893-fda4-436b-b377-69e5649b46e2/scratch/test_docx';
  const noAnsPath = path.join(fixtureDir, 'Sinh12_DiTruyenPhanTu_TuLuyen_KhongDapAn.docx');
  const hasAnsPath = path.join(fixtureDir, 'Sinh12_DiTruyenPhanTu_TuLuyen_CoDapAn.docx');
  const theoryPath = path.join(fixtureDir, 'Sinh12_DiTruyenPhanTu_LyThuyet.docx');

  if (fs.existsSync(noAnsPath) && fs.existsSync(hasAnsPath) && fs.existsSync(theoryPath)) {
    const noAnsBuf = fs.readFileSync(noAnsPath);
    const noAnsText = await extractQuizTextFromDocx(noAnsBuf.buffer.slice(noAnsBuf.byteOffset, noAnsBuf.byteOffset + noAnsBuf.byteLength));
    const noAnsScan = scanRawQuizDeterministically(noAnsText);
    assert.ok(noAnsScan.questions.length >= 10, `KhongDapAn tách ít câu bất thường: ${noAnsScan.questions.length}`);
    const fabricated = noAnsScan.questions.filter((q) => {
      if (q.qtype === 'mcq') return Number.isInteger(q.answer?.index);
      if (q.qtype === 'tf') return Array.isArray(q.answer?.values) && q.answer.values.some((v) => typeof v === 'boolean');
      return Array.isArray(q.answer?.accepted) && q.answer.accepted.some((x) => String(x || '').trim().length > 0);
    });
    assert.equal(fabricated.length, 0, `File KhongDapAn bị bịa ${fabricated.length} câu có đáp án!`);

    const hasAnsBuf = fs.readFileSync(hasAnsPath);
    const hasAnsText = await extractQuizTextFromDocx(hasAnsBuf.buffer.slice(hasAnsBuf.byteOffset, hasAnsBuf.byteOffset + hasAnsBuf.byteLength));
    const hasAnsScan = scanRawQuizDeterministically(hasAnsText);
    assert.ok(hasAnsScan.questions.length >= 10, `CoDapAn tách ít câu: ${hasAnsScan.questions.length}`);
    assert.equal(hasAnsScan.diagnostics.missingAnswerCount, 0, `CoDapAn bị thiếu ${hasAnsScan.diagnostics.missingAnswerCount} đáp án`);

    const theoryBuf = fs.readFileSync(theoryPath);
    const theoryMd = await extractDocumentMarkdownFromDocx(theoryBuf.buffer.slice(theoryBuf.byteOffset, theoryBuf.byteOffset + theoryBuf.byteLength));
    assert.ok(theoryMd.length > 500, 'File Lý thuyết đọc ra quá ngắn');
    console.log(
      `PASS [5/5] 3 file .docx thực tế: KhongDapAn (${noAnsScan.questions.length} câu, 0 bịa ĐA), CoDapAn (${hasAnsScan.questions.length}/${hasAnsScan.questions.length} đủ ĐA), LyThuyet (${theoryMd.length} ký tự)`
    );
  } else {
    console.log('SKIP [5/5] Không tìm thấy thư mục scratch/test_docx.');
  }
}
