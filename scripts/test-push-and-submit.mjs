// scripts/test-push-and-submit.mjs — Kiểm tra hàm xác nhận nộp bài (Azota/LMS) và payload Web Push.
import assert from 'node:assert/strict';
import { computeQuizSubmitSummary } from '../src/features/content/quiz-submit-confirm.js';
import { buildPushTargetUrl, buildPushPayload } from '../api/_push-worker.js';
import { urlBase64ToUint8Array } from '../src/app/push-client.js';

// 1. Kiểm tra computeQuizSubmitSummary với 3 dạng câu (MCQ, TF 4 ý thiếu 1 phần, TLN)
{
  const questions = [
    { id: 'q1', qtype: 'mcq' },
    { id: 'q2', qtype: 'mcq' },
    { id: 'q3', qtype: 'tf' },
    { id: 'q4', qtype: 'tf' },
    { id: 'q5', qtype: 'short' },
    { id: 'q6', qtype: 'short' },
  ];
  const responses = new Map([
    ['q1', { origIndex: 1, dispIndex: 0 }],
    ['q3', { values: [true, false, true, false] }],
    ['q4', { values: [true, null, false, null] }],
    ['q5', { text: '42' }],
    ['q6', { text: '   ' }],
  ]);

  const s = computeQuizSubmitSummary(questions, responses);
  assert.equal(s.total, 6);
  assert.equal(s.answered, 3);
  assert.equal(s.unanswered, 3);
  assert.equal(s.partialTf, 1);
  assert.deepEqual(
    s.missingItems.map((m) => ({ number: m.number, partial: m.partial })),
    [
      { number: 2, partial: false },
      { number: 4, partial: true },
      { number: 6, partial: false },
    ]
  );

  // Trường hợp trả lời đủ 100%
  responses.set('q2', { origIndex: 0, dispIndex: 0 });
  responses.set('q4', { values: [true, false, true, true] });
  responses.set('q6', { text: 'x = 1' });
  const full = computeQuizSubmitSummary(questions, responses);
  assert.equal(full.answered, 6);
  assert.equal(full.unanswered, 0);
  assert.equal(full.missingItems.length, 0);
}

// 2. Kiểm tra buildPushTargetUrl & buildPushPayload
{
  assert.equal(buildPushTargetUrl({ type: 'class_post', post_id: 'abc-123' }), '/bai/lop-abc-123');
  assert.equal(buildPushTargetUrl({ type: 'revision', contribution_id: 'c-999' }), '/bai/c-999');
  assert.equal(buildPushTargetUrl({ type: 'school', school_id: 's-1' }), '/');
  assert.equal(buildPushTargetUrl(null), '/');

  const payload = buildPushPayload({
    title: 'Bài tự luyện mới - Toán',
    body: 'Đề kiểm tra giữa kì 1',
    kind: 'class_post',
    linkRef: { type: 'class_post', post_id: 'p-42' },
  });
  assert.equal(payload.url, '/bai/lop-p-42');
  assert.equal(payload.tag, 'kv-class_post-p-42');
  assert.equal(payload.title, 'Bài tự luyện mới - Toán');
}

// 3. Kiểm tra chuyển đổi VAPID base64url -> Uint8Array
{
  const arr = urlBase64ToUint8Array('SGVsbG8');
  assert.ok(arr instanceof Uint8Array);
  assert.equal(Buffer.from(arr).toString('utf8'), 'Hello');
}

console.log('ALL PUSH & QUIZ SUBMIT CONFIRM TESTS PASSED');
