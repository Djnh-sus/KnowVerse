// scripts/test-quiz-scanner.mjs — Bộ đề mẫu "huấn luyện" & kiểm thử hồi quy tự động cho bộ quét Web + .docx + AI Format.
// Chạy cục bộ (0ms):  node scripts/test-quiz-scanner.mjs
// Chạy kèm Gemini thật: node scripts/test-quiz-scanner.mjs --live

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';

import { extractQuizTextFromDocx } from '../src/features/upload/docx-clues.js';
import { scanRawQuizDeterministically, detectAndParseJsonInput } from '../src/features/upload/structure-scanner.js';
import { applyScanMarkersToQuiz } from '../src/features/upload/marker-applier.js';
import { aiQuizResultsToQuestions, aiBlocksToTipTapDoc } from '../src/features/upload/ai-mapper.js';
import {
  buildSkeletonTextForScan,
  chunkQuizByQuestions,
  batchJsonItemsForAi,
} from '../src/features/editor/composer-tools.js';

const LETTERS = ['A', 'B', 'C', 'D'];

function build42QuestionThptExam() {
  const lines = [];
  lines.push('ĐỀ ÔN TẬP TỔNG HỢP 42 CÂU (3 PHẦN THPT)');
  lines.push('');
  lines.push('PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn');

  const mcqAns = [];
  for (let i = 1; i <= 28; i += 1) {
    const ansIdx = (i - 1) % 4;
    mcqAns.push(LETTERS[ansIdx]);
    lines.push(`Câu ${i}: Cho biểu thức vật lý/toán học số ${i} với giá trị x = ${i * 2}. Mệnh đề nào đúng?`);
    if (i % 3 === 0) {
      // Dạng 4 phương án nằm ngang trên 1 dòng
      lines.push(`A. Giá trị ${i}   B. Giá trị ${i * 2}   C. Giá trị ${i * 3}   D. Giá trị ${i * 4}`);
    } else {
      lines.push(`A. Phương án A của câu ${i}`);
      lines.push(`B. Phương án B của câu ${i}`);
      lines.push(`C. Phương án C của câu ${i}`);
      lines.push(`D. Phương án D của câu ${i}`);
    }
  }

  lines.push('');
  lines.push('PHẦN II. Câu trắc nghiệm đúng sai');
  const tfAns = ['ĐSĐS', 'SĐĐS', 'ĐĐSS', 'SSĐĐ'];
  for (let i = 1; i <= 4; i += 1) {
    lines.push(`Câu ${i}: Xét tính đúng sai của 4 mệnh đề về chuyên đề số ${i}:`);
    lines.push(`a) Mệnh đề a của câu đúng sai ${i}.`);
    lines.push(`b) Mệnh đề b của câu đúng sai ${i}.`);
    lines.push(`c) Mệnh đề c của câu đúng sai ${i}.`);
    lines.push(`d) Mệnh đề d của câu đúng sai ${i}.`);
  }

  lines.push('');
  lines.push('PHẦN III. Câu trắc nghiệm trả lời ngắn');
  const shortAns = [];
  for (let i = 1; i <= 10; i += 1) {
    const val = i % 2 === 0 ? `${i},5` : String(i * 3);
    shortAns.push(val);
    lines.push(`Câu ${i}: Tính kết quả của bài toán thực tế số ${i} (làm tròn đến chữ số thập phân thứ nhất).`);
  }

  // Bảng đáp án nhiều tầng hàng ở cuối đề
  lines.push('');
  lines.push('BẢNG ĐÁP ÁN');
  lines.push('PHẦN I. Trắc nghiệm nhiều phương án lựa chọn');
  for (let start = 1; start <= 28; start += 10) {
    const end = Math.min(28, start + 9);
    const numRow = ['Câu'];
    const ansRow = ['Đáp án'];
    for (let k = start; k <= end; k += 1) {
      numRow.push(String(k));
      ansRow.push(mcqAns[k - 1]);
    }
    lines.push(numRow.join(' | '));
    lines.push(ansRow.join(' | '));
  }
  lines.push('PHẦN II. Đúng - Sai');
  tfAns.forEach((a, idx) => lines.push(`Câu ${idx + 1}: ${a}`));
  lines.push('PHẦN III. Trả lời ngắn');
  lines.push(`Câu | ${Array.from({ length: 10 }, (_, i) => i + 1).join(' | ')}`);
  lines.push(`Đáp án | ${shortAns.join(' | ')}`);

  // Khối lời giải chi tiết cuối đề
  lines.push('');
  lines.push('HƯỚNG DẪN GIẢI CHI TIẾT');
  lines.push('PHẦN I. Trắc nghiệm');
  lines.push('Câu 1: Áp dụng định nghĩa trực tiếp, chọn A.');
  lines.push('Câu 2: Thay số vào công thức, chọn B.');
  lines.push('PHẦN II. Đúng - Sai');
  lines.push('Câu 1: Ý a, c đúng; ý b, d sai.');
  lines.push('PHẦN III. Trả lời ngắn');
  lines.push('Câu 1: Kết quả tính được bằng 3.');

  return { text: lines.join('\n'), mcqAns, tfAns, shortAns };
}

async function buildMockDocxArrayBuffer() {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">
  <w:body>
    <w:p><w:r><w:t>Câu 1: Đáp án chỉ in đậm riêng chữ B. (không cần in đậm cả câu)?</w:t></w:r></w:p>
    <w:p><w:r><w:t>A. Lựa chọn 1</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>B.</w:t></w:r><w:r><w:t> Lựa chọn đúng chỉ đậm chữ B</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. Lựa chọn 3</w:t></w:r></w:p>
    <w:p><w:r><w:t>D. Lựa chọn 4</w:t></w:r></w:p>

    <w:p><w:r><w:t>Câu 2: Cả 4 nhãn A, B, C, D đều in đậm, nhưng chỉ chữ C. được gạch chân?</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>A. </w:t></w:r><w:r><w:t>Sai 1</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>B. </w:t></w:r><w:r><w:t>Sai 2</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/><w:u w:val="single"/></w:rPr><w:t>C.</w:t></w:r><w:r><w:t> Đúng nhờ gạch chân</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>D. </w:t></w:r><w:r><w:t>Sai 4</w:t></w:r></w:p>

    <w:p><w:r><w:t>Câu 3: Phương án nằm ngang 1 dòng, riêng chữ D. tô màu đỏ?</w:t></w:r></w:p>
    <w:p>
      <w:r><w:t>A. 10   B. 20   C. 30   </w:t></w:r>
      <w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>D.</w:t></w:r>
      <w:r><w:t> 40</w:t></w:r>
    </w:p>

    <w:p><w:r><w:t>Câu 4: Câu có highlight vàng ở phương án A?</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>A. Đáp án highlight</w:t></w:r></w:p>
    <w:p><w:r><w:t>B. Phương án B</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. Phương án C</w:t></w:r></w:p>
    <w:p><w:r><w:t>D. Phương án D</w:t></w:r></w:p>

    <w:p><w:r><w:t>Câu 5: Câu có chữ in đậm ở A nhưng LẠI CÓ dòng Đáp án: D (đáp án tường minh phải ưu tiên hơn)?</w:t></w:r></w:p>
    <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>A.</w:t></w:r><w:r><w:t> Lỡ đậm A</w:t></w:r></w:p>
    <w:p><w:r><w:t>B. Không đậm</w:t></w:r></w:p>
    <w:p><w:r><w:t>C. Không đậm</w:t></w:r></w:p>
    <w:p><w:r><w:t>D. Đáp án thật</w:t></w:r></w:p>
    <w:p><w:r><w:t>Đáp án: D</w:t></w:r></w:p>
  </w:body>
</w:document>`;

  const zip = new JSZip();
  zip.file('word/document.xml', xml);
  return await zip.generateAsync({ type: 'arraybuffer' });
}

// ==================== CA 1: ĐỀ THPT 42 CÂU (0ms WEB SCANNER) ====================
{
  const { text, mcqAns, tfAns, shortAns } = build42QuestionThptExam();
  const t0 = performance.now();
  const res = scanRawQuizDeterministically(text);
  const ms = (performance.now() - t0).toFixed(2);

  assert.equal(res.questions.length, 42, `Phải tách đúng 42 câu, thực tế: ${res.questions.length}`);
  assert.equal(res.diagnostics.mcq, 28, 'Phải có 28 câu MCQ');
  assert.equal(res.diagnostics.tf, 4, 'Phải có 4 câu Đúng/Sai');
  assert.equal(res.diagnostics.short, 10, 'Phải có 10 câu Trả lời ngắn');
  assert.equal(res.diagnostics.missingAnswerCount, 0, '42/42 câu phải đủ đáp án');
  assert.equal(res.diagnostics.confidence, 'high');
  assert.equal(res.diagnostics.explainAppliedCount, 4, 'Phải ghép được 4 lời giải chi tiết cuối đề');

  // Kiểm tra chính xác đáp án từng phần
  for (let i = 0; i < 28; i += 1) {
    assert.equal(res.questions[i].answer.index, LETTERS.indexOf(mcqAns[i]), `Sai đáp án MCQ câu ${i + 1}`);
  }
  assert.deepEqual(res.questions[28].answer.values, [true, false, true, false]);
  assert.deepEqual(res.questions[29].answer.values, [false, true, true, false]);
  assert.deepEqual(res.questions[32].answer.accepted, [shortAns[0]]);
  assert.deepEqual(res.questions[41].answer.accepted, [shortAns[9]]);
  assert.ok(res.questions[0].explain, 'Câu 1 phải có lời giải từ khối Hướng dẫn giải cuối đề');
  console.log(`PASS [1/6] Web scanner 42 câu THPT (3 phần + bảng đáp án nhiều tầng + lời giải cuối đề): 42/42 trong ${ms}ms`);
}

// ==================== CA 2: FILE .DOCX MÀU ĐỎ / HIGHLIGHT / GẠCH CHÂN / IN ĐẬM NHÃN ====================
{
  const buf = await buildMockDocxArrayBuffer();
  const extracted = await extractQuizTextFromDocx(buf);
  assert.ok(extracted && extracted.length > 50, 'Phải trích xuất được văn bản từ .docx');
  const res = scanRawQuizDeterministically(extracted);
  assert.equal(res.questions.length, 5, `Phải tách 5 câu từ .docx, thực tế: ${res.questions.length}`);
  assert.equal(res.questions[0].answer.index, null, 'Câu 1: chỉ in đậm chữ B. không còn được suy đoán -> phải để null');
  assert.equal(res.questions[1].answer.index, 2, 'Câu 2: 4 nhãn đều đậm nhưng chỉ C. gạch chân -> phải ra C (index 2)');
  assert.equal(res.questions[2].answer.index, 3, 'Câu 3: phương án ngang 1 dòng, chữ D. tô đỏ -> phải ra D (index 3)');
  assert.equal(res.questions[3].answer.index, 0, 'Câu 4: highlight vàng phương án A -> phải ra A (index 0)');
  assert.equal(res.questions[4].answer.index, 3, 'Câu 5: có dòng Đáp án: D -> ưu tiên D (index 3) hơn in đậm A');
  console.log('PASS [2/6] .docx XML clue reader (bỏ in đậm thuần / giữ gạch chân / đỏ ngang dòng / highlight / đáp án tường minh)');
}

// ==================== CA 3: TEXT / MARKDOWN / HTML IN ĐẬM HOẶC GẠCH CHÂN CHỈ Ở NHÃN ====================
{
  const mdQuiz = `
Câu 1: Không có dòng đáp án, chỉ in đậm chữ **B.**?
A. Sai 1
**B.** Đúng chỉ đậm chữ B
C. Sai 3
D. Sai 4

Câu 2: Nằm ngang 1 dòng, chỉ gạch chân <u>C.</u>?
A. 1   B. 2   <u>C.</u> 3   D. 4

Câu 3: Cả 4 nhãn đều in đậm nhưng chỉ phương án D in đậm cả câu?
**A.** Sai 1
**B.** Sai 2
**C.** Sai 3
**D. Đúng vì đậm toàn bộ**

Câu 4: Đã có dòng Đáp án: A dù chữ **C.** in đậm?
A. Đáp án thật
B. Nhiễu
**C.** Nhãn đậm
D. Nhiễu
Đáp án: A
Câu 5: Đánh dấu * trước phương án đúng?
A. Sai 1
*B. Đúng nhờ dấu sao
C. Sai 3
D. Sai 4

Câu 6: Đánh dấu gạch chân ++ trước nhãn?
A. 1   B. 2   ++C.++ 3   D. 4
`;
  const res = scanRawQuizDeterministically(mdQuiz);
  assert.equal(res.questions.length, 6);
  assert.equal(res.questions[0].answer.index, null, 'MD Câu 1: chỉ **B.** không được suy đoán -> null');
  assert.equal(res.questions[1].answer.index, 2, 'MD Câu 2: <u>C.</u> ngang dòng -> C');
  assert.equal(res.questions[2].answer.index, null, 'MD Câu 3: chỉ in đậm toàn bộ không được suy đoán -> null');
  assert.equal(res.questions[3].answer.index, 0, 'MD Câu 4: có Đáp án: A -> ưu tiên A');
  assert.equal(res.questions[4].answer.index, 1, 'MD Câu 5: dấu * trước B -> B');
  assert.equal(res.questions[5].answer.index, 2, 'MD Câu 6: gạch chân ++C.++ -> C');
  console.log('PASS [3/6] Text/Markdown/HTML: bỏ in đậm thuần, giữ gạch chân <u>/++ và dấu * / Đáp án tường minh');
}

// ==================== CA 4: CHIA LÔ THEO CÂU + SKELETON + GIẢI MÃ COMPACT_QUESTIONS 42 CÂU ====================
{
  const { text } = build42QuestionThptExam();
  const scanSplit = chunkQuizByQuestions(text, { mode: 'scan' });
  assert.equal(scanSplit.chunks.length, 1, `Đề 42 câu ở Quét nhanh phải gom gọn 1 lô, thực tế: ${scanSplit.chunks.length}`);
  const formatSplit = chunkQuizByQuestions(text, { mode: 'format' });
  assert.ok(formatSplit.chunks.length >= 5 && formatSplit.chunks.length <= 7, `Quét sâu 42 câu phải chia ~6 lô 8 câu, thực tế: ${formatSplit.chunks.length}`);

  // Skeleton phải giữ nguyên số dòng 100%
  const origLines = scanSplit.chunks[0].split('\n');
  const skelLines = buildSkeletonTextForScan(scanSplit.chunks[0]).split('\n');
  assert.equal(skelLines.length, origLines.length, 'Skeleton không được làm lệch số thứ tự dòng');

  // Test giải mã compact_questions với gating nghiêm ngặt (chặn đáp án AI bịa khi đề không có bằng chứng)
  const miniLines = [
    'Câu 1: Đạo hàm của x^2 là?',
    'A. x   **B.** 2x   C. 2   D. x^2',
    'Câu 2: Xét hàm y = x^2:',
    'a) Parabol hướng lên',
    'b) Đồng biến trên R',
    'c) Đỉnh O',
    'd) GTNN = 1',
    'Câu 3: Tính 2 + 3 =',
    'Câu 4: Tính 4 + 5 =',
    'Đáp án: 9',
  ];
  const mapped = applyScanMarkersToQuiz(
    [
      {
        lines: miniLines,
        result: {
          title: 'Mini Compact',
          compact_questions: ['mcq|1-1|2|B|', 'tf|3-3|4,5,6,7|TFTF|', 'short|8-8||5|', 'short|9-9||9|'],
          answer_key: ['1:B'],
        },
      },
    ],
    { hasExplicitKeyHeading: false }
  );
  assert.equal(mapped.questions.length, 4);
  assert.equal(mapped.questions[0].answer.index, null, 'Compact phải chặn **B.** và answer_key khi không có tiêu đề bảng đáp án');
  assert.deepEqual(mapped.questions[1].answer.values, [null, null, null, null], 'Compact phải chặn TF AI tự điền khi đề không có đáp án');
  assert.deepEqual(mapped.questions[2].answer.accepted.filter(Boolean), [], 'Compact phải chặn đáp án ngắn AI tự điền khi đề trống');
  assert.deepEqual(mapped.questions[3].answer.accepted, ['9'], 'Compact phải giữ đáp án ngắn khi có dòng Đáp án: 9 tường minh');
  console.log(`PASS [4/6] chunkQuizByQuestions (scan=${scanSplit.chunks.length} phần, format=${formatSplit.chunks.length} phần) + skeleton + compact_questions gating`);
}

// ==================== CA 5: FLAT MARKDOWN AI-MAPPER + JSON NGOÀI LẪN HTML ====================
{
  const flatDoc = aiBlocksToTipTapDoc([{ title: 'Bài học', markdown: '## 1. Công thức\nTa có $E = mc^2$ và $x < 5$.\n\n- Ý 1\n- Ý 2' }]);
  assert.equal(flatDoc.title, 'Bài học');
  assert.ok(flatDoc.markdown.includes('$E = mc^2$') && flatDoc.markdown.includes('x < 5'));

  const flatQuiz = aiQuizResultsToQuestions([
    {
      title: 'Bộ đề phẳng',
      questions: [
        { qtype: 'mcq', stem: 'Tính $2^3$', options: ['$4$', '$6$', '$8$', '$9$'], answer: { index: 2 }, answer_known: true, explain: 'Vì $2^3 = 8$.' },
      ],
    },
  ]);
  assert.equal(flatQuiz.questions.length, 1);
  assert.equal(flatQuiz.questions[0].answer.index, 2);

  const extJson = detectAndParseJsonInput(
    JSON.stringify([{ q: '<p>Cho x &lt; 5 và H<sub>2</sub>O</p>', choices: ['<b>A1</b>', 'A2', 'A3', 'A4'], answer: 'A' }]),
    'quiz'
  );
  assert.equal(extJson.matched, true);
  assert.equal(extJson.questions[0].answer.index, 0);
  const batches = batchJsonItemsForAi(Array.from({ length: 15 }, (_, i) => ({ id: i, q: 'a'.repeat(300) })));
  assert.ok(batches.length >= 2);
  console.log('PASS [5/6] Flat Markdown ai-mapper + JSON ngoài sạch HTML giữ bất đẳng thức x < 5');
}

// ==================== CA 6 (TÙY CHỌN --live): BENCHMARK ĐỀ 42 CÂU THẬT VỚI GEMINI ====================
if (process.argv.includes('--live')) {
  const envLines = fs.readFileSync('.env.local', 'utf8').split(/\r?\n/);
  for (const l of envLines) {
    if (!l || l.startsWith('#') || !l.includes('=')) continue;
    const i = l.indexOf('=');
    process.env[l.slice(0, i).trim()] = l.slice(i + 1).trim();
  }
  const convertMod = await import(pathToFileURL(path.resolve('api/convert.js')).href);
  const handler = convertMod.default;
  const realFetch = globalThis.fetch;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/rpc/take_ai_quota') || u.includes('/rpc/take_subject_visuals_quota')) {
      return new Response(JSON.stringify({ used: 1, limit: 9999, unlimited: true, user_id: 'live-test-user' }), { status: 200 });
    }
    if (u.includes('/rpc/refund_ai_quota')) return new Response('{}', { status: 200 });
    return realFetch(url, init);
  };

  const invoke = async (bodyObj) => {
    const out = { status: 0, body: null };
    const res = {
      set statusCode(v) { out.status = v; },
      get statusCode() { return out.status; },
      setHeader() {},
      end(str) { out.body = JSON.parse(str); },
    };
    await handler(
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: 'Bearer live-test',
          host: 'localhost:5173',
          origin: 'http://localhost:5173',
        },
        body: bodyObj,
      },
      res
    );
    return out;
  };

  const { text } = build42QuestionThptExam();
  // 6a. Live Quét nhanh (scan) toàn bộ 42 câu trong 1 request duy nhất!
  const scanSplit = chunkQuizByQuestions(text, { mode: 'scan' });
  const tScan0 = Date.now();
  const scanOut = await invoke({
    kind: 'quiz',
    mode: 'scan',
    text: buildSkeletonTextForScan(scanSplit.chunks[0]),
    context: { subject: 'Vật lý', grade: 12 },
  });
  const scanMs = Date.now() - tScan0;
  assert.equal(scanOut.status, 200, `LIVE scan 42 câu lỗi HTTP ${scanOut.status}: ${JSON.stringify(scanOut.body)}`);
  const scanMapped = applyScanMarkersToQuiz(
    [{ lines: scanSplit.chunks[0].split('\n'), result: scanOut.body.result }],
    {
      externalAnswerKey: scanSplit.externalAnswerKey,
      externalExplainKey: scanSplit.externalExplainKey,
      hasExplicitKeyHeading: scanSplit.hasExplicitKeyHeading,
    }
  );
  assert.ok(scanMapped.questions.length >= 40, `LIVE scan 42 câu tách được quá ít: ${scanMapped.questions.length}`);
  console.log(
    `PASS [6a/6] LIVE Quét nhanh 42 câu: HTTP 200 trong ${scanMs}ms (${scanOut.body.model}), tách ${scanMapped.questions.length}/42 câu, thiếu ĐA=${scanMapped.unknownAnswerCount}`
  );

  // 6b. Live Quét sâu (format) 42 câu chạy tuần tự theo lô 12 câu (có retry 1 nhịp khi 503 tạm thời)
  const fmtSplit = chunkQuizByQuestions(text, { mode: 'format' });
  const tFmt0 = Date.now();
  const fmtResults = [];
  for (let idx = 0; idx < fmtSplit.chunks.length; idx += 1) {
    if (idx > 0) await new Promise((r) => setTimeout(r, 300));
    let out = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 1200));
      out = await invoke({
        kind: 'quiz',
        mode: 'format',
        text: fmtSplit.chunks[idx],
        part: { index: idx + 1, total: fmtSplit.chunks.length },
        context: { subject: 'Vật lý', grade: 12 },
      });
      if (out.status === 200) break;
    }
    assert.equal(out.status, 200, `LIVE format lô ${idx + 1} lỗi HTTP ${out.status}: ${JSON.stringify(out.body)}`);
    fmtResults.push(out.body.result);
  }
  const fmtMs = Date.now() - tFmt0;
  const fmtMapped = aiQuizResultsToQuestions(fmtResults, {
    externalAnswerKey: fmtSplit.externalAnswerKey,
    externalExplainKey: fmtSplit.externalExplainKey,
    sourceUnitsByKey: fmtSplit.sourceUnitsByKey,
  });
  assert.ok(fmtMapped.questions.length >= 40, `LIVE format 42 câu tách được quá ít: ${fmtMapped.questions.length}`);
  console.log(
    `PASS [6b/6] LIVE Quét sâu 42 câu (${fmtSplit.chunks.length} phần tuần tự Markdown+$LaTeX$): HTTP 200 trong ${fmtMs}ms, tách ${fmtMapped.questions.length}/42 câu, thiếu ĐA=${fmtMapped.unknownAnswerCount}`
  );

  // 6c. Live kiểm tra file KHÔNG đáp án (docs/fixtures/quiz-no-answers.txt): 0 đáp án bị bịa ở cả scan và format
  const countAnswered = (qs) =>
    qs.filter((q) => {
      if (q.qtype === 'mcq') return Number.isInteger(q.answer?.index);
      if (q.qtype === 'tf') return Array.isArray(q.answer?.values) && q.answer.values.some((v) => typeof v === 'boolean');
      return Array.isArray(q.answer?.accepted) && q.answer.accepted.some((x) => String(x || '').trim().length > 0);
    }).length;

  const noAnsFixture = fs.readFileSync(path.resolve('docs/fixtures/quiz-no-answers.txt'), 'utf8');
  const noAnsScanSplit = chunkQuizByQuestions(noAnsFixture, { mode: 'scan' });
  const noAnsScanOut = await invoke({
    kind: 'quiz',
    mode: 'scan',
    text: buildSkeletonTextForScan(noAnsScanSplit.chunks[0]),
    context: { subject: 'Toán', grade: 12 },
  });
  assert.equal(noAnsScanOut.status, 200, `LIVE no-answer scan lỗi HTTP ${noAnsScanOut.status}: ${JSON.stringify(noAnsScanOut.body)}`);
  const noAnsScanMapped = applyScanMarkersToQuiz(
    [{ lines: noAnsScanSplit.chunks[0].split('\n'), result: noAnsScanOut.body.result }],
    {
      externalAnswerKey: noAnsScanSplit.externalAnswerKey,
      externalExplainKey: noAnsScanSplit.externalExplainKey,
      hasExplicitKeyHeading: noAnsScanSplit.hasExplicitKeyHeading,
    }
  );
  assert.equal(countAnswered(noAnsScanMapped.questions), 0, 'LIVE scan không được bịa đáp án trên quiz-no-answers.txt');

  const noAnsFmtSplit = chunkQuizByQuestions(noAnsFixture, { mode: 'format' });
  const noAnsFmtResults = [];
  for (let idx = 0; idx < noAnsFmtSplit.chunks.length; idx += 1) {
    if (idx > 0) await new Promise((r) => setTimeout(r, 250));
    const out = await invoke({
      kind: 'quiz',
      mode: 'format',
      text: noAnsFmtSplit.chunks[idx],
      part: { index: idx + 1, total: noAnsFmtSplit.chunks.length },
      context: { subject: 'Toán', grade: 12 },
    });
    assert.equal(out.status, 200, `LIVE no-answer format phần ${idx + 1} lỗi HTTP ${out.status}`);
    noAnsFmtResults.push(out.body.result);
  }
  const noAnsFmtMapped = aiQuizResultsToQuestions(noAnsFmtResults, {
    externalAnswerKey: noAnsFmtSplit.externalAnswerKey,
    externalExplainKey: noAnsFmtSplit.externalExplainKey,
    sourceUnitsByKey: noAnsFmtSplit.sourceUnitsByKey,
  });
  assert.equal(countAnswered(noAnsFmtMapped.questions), 0, 'LIVE format không được bịa đáp án trên quiz-no-answers.txt');
  assert.equal('user_id' in (scanOut.body.quota || {}), false, 'Response quota không được lộ user_id');
  console.log(
    `PASS [6c/6] LIVE quiz-no-answers.txt: 0 đáp án bị bịa (scan=${noAnsScanMapped.questions.length} câu, format=${noAnsFmtMapped.questions.length} câu)`
  );
} else {
  console.log('SKIP [6/6] Chạy với cờ --live để test đề 42 câu thật lên Gemini API.');
}
