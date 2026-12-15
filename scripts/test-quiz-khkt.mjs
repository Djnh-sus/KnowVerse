// scripts/test-quiz-khkt.mjs — Kiểm thử tự động cho xáo ý Đ/S + NLC, phân bổ dạng câu theo thứ tự NLC -> Đ/S -> TLN, ngưỡng làm nhanh 1.5s/2.5s và xuất Excel .xlsx.
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  countQuestionsByType,
  normalizeTypeQuotas,
  formatTypeQuotaSummary,
} from '../src/features/editor/quiz-type-quota-modal.js';
import { prepareRunQuestions, gradeSingleQuestion } from '../src/features/content/quiz-runner.js';
import { isAbnormallyFastAnswer } from '../src/features/content/quiz-anti-cheat.js';
import {
  buildClassPostExcelSheets,
  buildWorkbookXlsxBytes,
} from '../src/features/classroom/class-post-excel-export.js';

function makeSamplePool() {
  const pool = [];
  for (let i = 0; i < 6; i += 1) {
    pool.push({
      id: `mcq-${i}`,
      qtype: 'mcq',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Câu NLC ${i}` }] }] },
      options: ['A0', 'B1', 'C2', 'D3'],
      answer: { index: 2 },
      no_shuffle: false,
    });
  }
  for (let i = 0; i < 4; i += 1) {
    pool.push({
      id: `tf-${i}`,
      qtype: 'tf',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Câu ĐS ${i}` }] }] },
      options: ['Ý a', 'Ý b', 'Ý c', 'Ý d'],
      answer: { values: [true, false, true, false] },
      no_shuffle: i === 3,
    });
  }
  for (let i = 0; i < 3; i += 1) {
    pool.push({
      id: `short-${i}`,
      qtype: 'short',
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Câu TLN ${i}` }] }] },
      options: null,
      answer: { accepted: ['42', '42.0'] },
      no_shuffle: false,
    });
  }
  return pool;
}

// 1. Đếm và chuẩn hóa phân bổ dạng câu
{
  const pool = makeSamplePool();
  const counts = countQuestionsByType(pool);
  assert.equal(counts.mcq, 6);
  assert.equal(counts.tf, 4);
  assert.equal(counts.short, 3);
  assert.equal(counts.typesCount, 3);
  assert.equal(counts.total, 13);

  const clamped = normalizeTypeQuotas({ mcq: 99, tf: 2, short: 1 }, counts);
  assert.deepEqual(clamped, { mcq: 6, tf: 2, short: 1 });
  assert.equal(formatTypeQuotaSummary(clamped), '6 NLC · 2 Đ/S · 1 TLN');
  assert.equal(normalizeTypeQuotas({ mcq: 0, tf: 0, short: 0 }, counts), null);
}

// 2. Chọn đúng số lượng từng dạng và giữ đúng thứ tự NLC -> Đ/S -> TLN
{
  const pool = makeSamplePool().reverse(); // Đảo ngược đầu vào để chứng minh tự sắp lại đúng thứ tự
  const run = prepareRunQuestions(pool, {
    typeQuotas: { mcq: 3, tf: 2, short: 1 },
    shuffleQuestions: true,
    shuffleOptions: true,
  });
  assert.equal(run.length, 6);
  assert.deepEqual(
    run.map((q) => q.qtype),
    ['mcq', 'mcq', 'mcq', 'tf', 'tf', 'short']
  );
}

// 3. Xáo ý a/b/c/d cho Đúng/Sai và ánh xạ ngược về chỉ số gốc để chấm điểm chính xác 100%
{
  const pool = makeSamplePool();
  let sawShuffledTf = false;
  for (let trial = 0; trial < 30; trial += 1) {
    const run = prepareRunQuestions(pool, {
      typeQuotas: { mcq: 1, tf: 4, short: 0 },
      shuffleQuestions: false,
      shuffleOptions: true,
    });
    const tfQuestions = run.filter((q) => q.qtype === 'tf');
    assert.equal(tfQuestions.length, 4);

    for (const tfq of tfQuestions) {
      assert.equal(Array.isArray(tfq.displayTfOpts), true);
      assert.equal(tfq.displayTfOpts.length, 4);
      const origSet = new Set(tfq.displayTfOpts.map((it) => it.origIdx));
      assert.deepEqual(Array.from(origSet).sort(), [0, 1, 2, 3]);

      if (tfq.no_shuffle) {
        assert.deepEqual(
          tfq.displayTfOpts.map((it) => it.origIdx),
          [0, 1, 2, 3]
        );
      } else if (tfq.displayTfOpts.some((it, dispIdx) => it.origIdx !== dispIdx)) {
        sawShuffledTf = true;
      }

      // Mô phỏng học sinh trả lời đúng từng ý theo vị trí hiển thị -> map về chỉ số gốc
      const canonical = [null, null, null, null];
      tfq.displayTfOpts.forEach((item) => {
        canonical[item.origIdx] = tfq.answer.values[item.origIdx];
      });
      const graded = gradeSingleQuestion(tfq, { values: canonical });
      assert.equal(graded.is_correct, true);
      assert.equal(graded.points, 1);
      assert.deepEqual(graded.dbResponse, { values: [true, false, true, false] });
    }
  }
  assert.equal(sawShuffledTf, true, 'Cần thấy ít nhất 1 lượt xáo ý Đúng/Sai trong 30 lần thử');

  // Khi shuffleOptions = false: giữ nguyên thứ tự gốc
  const unshuffled = prepareRunQuestions(pool, {
    typeQuotas: { mcq: 1, tf: 2, short: 0 },
    shuffleQuestions: true,
    shuffleOptions: false,
  });
  unshuffled
    .filter((q) => q.qtype === 'tf')
    .forEach((q) => {
      assert.deepEqual(
        q.displayTfOpts.map((it) => it.origIdx),
        [0, 1, 2, 3]
      );
    });
}

// 4. Ngưỡng ghi nhận câu trả lời nhanh bất thường (< 1.5s NLC/TLN, < 2.5s Đ/S)
{
  assert.equal(isAbnormallyFastAnswer(800, 'mcq'), true);
  assert.equal(isAbnormallyFastAnswer(1499, 'mcq'), true);
  assert.equal(isAbnormallyFastAnswer(1500, 'mcq'), false);
  assert.equal(isAbnormallyFastAnswer(1200, 'short'), true);
  assert.equal(isAbnormallyFastAnswer(1600, 'short'), false);
  assert.equal(isAbnormallyFastAnswer(2200, 'tf'), true);
  assert.equal(isAbnormallyFastAnswer(2500, 'tf'), false);
}

// 5. Tạo tệp Excel (.xlsx) 3 sheet hợp lệ đọc lại được bằng JSZip
{
  const sheets = buildClassPostExcelSheets({
    post: { title: 'Kiểm tra Hàm số', class_name: '12A2' },
    gradebook: [
      {
        name: 'Nguyễn Văn An',
        status: 'submitted',
        attempts_count: 2,
        latest_score: 8.5,
        best_score: 9.0,
        latest_duration_sec: 420,
        latest_submitted_at: '2026-12-14T10:00:00.000Z',
        max_tab_switch_count: 1,
        max_fast_answer_count: 0,
      },
    ],
    attempt_history: [
      {
        student_name: 'Nguyễn Văn An',
        attempt_no: 1,
        score: 9.0,
        correct_count: 9,
        question_count: 10,
        duration_sec: 410,
        submitted_at: '2026-12-14T09:30:00.000Z',
        tab_switch_count: 0,
        fast_answer_count: 0,
      },
    ],
    question_analysis: [
      {
        position: 3,
        qtype: 'mcq',
        preview: 'Tìm nguyên hàm của hàm số f(x) = cos(2x)',
        answers_count: 25,
        correct_rate: 40,
        wrong_rate: 60,
        top_distractor: {
          kind: 'mcq',
          option_letter: 'B',
          label: '2sin(2x) + C',
          picked_count: 11,
          picked_rate: 44,
        },
      },
    ],
  });

  assert.equal(sheets.length, 3);
  const bytes = await buildWorkbookXlsxBytes(sheets);
  assert.ok(bytes instanceof Uint8Array && bytes.length > 500);

  const zip = await JSZip.loadAsync(bytes);
  assert.ok(zip.file('[Content_Types].xml'));
  assert.ok(zip.file('xl/workbook.xml'));
  assert.ok(zip.file('xl/styles.xml'));
  assert.ok(zip.file('xl/worksheets/sheet1.xml'));
  assert.ok(zip.file('xl/worksheets/sheet2.xml'));
  assert.ok(zip.file('xl/worksheets/sheet3.xml'));

  const sheet1Xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
  const sheet3Xml = await zip.file('xl/worksheets/sheet3.xml').async('string');
  assert.ok(sheet1Xml.includes('Nguyễn Văn An'), 'Sheet 1 phải chứa tên học sinh tiếng Việt');
  assert.ok(sheet3Xml.includes('2sin(2x) + C'), 'Sheet 3 phải chứa phương án nhiễu');
}

console.log('ALL KHKT QUIZ & EXCEL TESTS PASSED');
