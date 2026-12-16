// scripts/test-architecture-integrity.mjs — Kiểm thử toàn vẹn kiến trúc (Lộ trình Mục 4.B.6):
// 1) Chống circular ESM import toàn bộ src/**/*.js
// 2) api/_convert/* + api/convert.js (escape thẻ prompt, pipe '|', đúng 5 route top-level, subject_visuals, dedupe-verify, hedged-race)
// 3) Fuzzing mtef-to-latex.js (buffer rỗng, header cụt, MATRIX 0/9999/âm, nhiễu ngẫu nhiên)
// 4) validator.js (mcq/tf/short hợp lệ & không hợp lệ, thân câu rỗng, giải thích rỗng)
// 5) Classic scripts VM load test (js/study-data/* -> subjects-data -> lite-icons -> detail-content -> lite-detail & js/portal/* -> portal.js)
// 6) public/sw.js VM routing test (network-only, Cache-First, SWR, offline HTML tiếng Việt, SKIP_WAITING)
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';

const __filename = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(__filename), '..');

function toPosixRel(absPath) {
  return relative(REPO_ROOT, absPath).replace(/\\/g, '/');
}

function walkFiles(dir, exts, out = []) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const abs = resolve(dir, ent.name);
    if (ent.isDirectory()) walkFiles(abs, exts, out);
    else if (exts.includes(extname(ent.name).toLowerCase())) out.push(abs);
  }
  return out;
}

function stripJsCommentsAndLiterals(source) {
  // Giữ nguyên chuỗi literal nhưng loại bỏ comment để không bắt nhầm import trong comment
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g,
    (match) => (match.startsWith('/') ? ' ' : match)
  );
}

function extractStaticRelativeImports(absFilePath) {
  const cleaned = stripJsCommentsAndLiterals(readFileSync(absFilePath, 'utf8'));
  const specs = new Set();
  // Tĩnh: import ... from './x.js' | export ... from './x.js' | import './x.js'
  const fromRe = /(?:^|[;\n])\s*(?:import|export)\s+(?:type\s+)?[\s\S]*?\bfrom\s+['"]([^'"]+)['"]/g;
  const sideEffectRe = /(?:^|[;\n])\s*import\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = fromRe.exec(cleaned)) !== null) {
    if (m[1].startsWith('.')) specs.add(resolve(dirname(absFilePath), m[1]));
  }
  while ((m = sideEffectRe.exec(cleaned)) !== null) {
    if (m[1].startsWith('.')) specs.add(resolve(dirname(absFilePath), m[1]));
  }
  return [...specs];
}

// ============================================================================
// 1. CHỐNG CIRCULAR ESM IMPORT TOÀN BỘ src/**/*.js
// ============================================================================
function testNoCircularEsmImportsInSrc() {
  const srcRoot = resolve(REPO_ROOT, 'src');
  const allSrcFiles = walkFiles(srcRoot, ['.js', '.mjs']).sort();
  assert.ok(allSrcFiles.length > 50, `Kỳ vọng nhiều tệp trong src/, thực tế chỉ thấy ${allSrcFiles.length}`);

  const graph = new Map();
  const missingImports = [];
  for (const absPath of allSrcFiles) {
    const rel = toPosixRel(absPath);
    const deps = [];
    for (const targetAbs of extractStaticRelativeImports(absPath)) {
      if (!targetAbs.endsWith('.js') && !targetAbs.endsWith('.mjs')) {
        // Bỏ qua import CSS tĩnh (ví dụ ./ui/styles.css) nhưng vẫn kiểm tra tệp tồn tại
        if (!existsSync(targetAbs)) {
          missingImports.push(`${rel} -> ${toPosixRel(targetAbs)}`);
        }
        continue;
      }
      if (!existsSync(targetAbs)) {
        missingImports.push(`${rel} -> ${toPosixRel(targetAbs)}`);
        continue;
      }
      deps.push(toPosixRel(targetAbs));
    }
    graph.set(rel, deps);
  }

  assert.deepEqual(missingImports, [], `Có import tĩnh trỏ tới tệp không tồn tại:\n${missingImports.join('\n')}`);

  const color = new Map(); // 0: chưa thăm, 1: đang trên stack, 2: đã xong
  const stack = [];
  const cycles = [];

  function dfs(node) {
    color.set(node, 1);
    stack.push(node);
    for (const dep of graph.get(node) || []) {
      const state = color.get(dep) || 0;
      if (state === 1) {
        const startIdx = stack.indexOf(dep);
        cycles.push([...stack.slice(startIdx), dep].join(' -> '));
      } else if (state === 0) {
        dfs(dep);
      }
    }
    stack.pop();
    color.set(node, 2);
  }

  for (const rel of graph.keys()) {
    if (!color.get(rel)) dfs(rel);
  }

  assert.deepEqual(cycles, [], `Phát hiện vòng lặp import tĩnh trong src/:\n${cycles.join('\n')}`);
  console.log(`PASS [1/6] Đồ thị ESM tĩnh src/ (${allSrcFiles.length} tệp): 0 circular import, 0 import hỏng`);
}

// ============================================================================
// 2. API/_CONVERT + API/CONVERT.JS
// ============================================================================
function createMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    writableEnded: false,
    setHeader(k, v) {
      this.headers[k.toLowerCase()] = v;
    },
    end(chunk = '') {
      this.body += String(chunk);
      this.writableEnded = true;
    },
    on() {},
    off() {},
    json() {
      return this.body ? JSON.parse(this.body) : null;
    },
  };
  return res;
}

async function testApiConvertAndHelpers() {
  // 2a. Đúng 5 route top-level không bắt đầu bằng '_' trong api/
  const apiDir = resolve(REPO_ROOT, 'api');
  const topLevelRoutes = readdirSync(apiDir)
    .filter((name) => !name.startsWith('_'))
    .sort();
  assert.deepEqual(
    topLevelRoutes,
    ['convert.js', 'delete-account.js', 'email-review.js', 'push.js', 'send-mail.js'],
    `api/ phải có đúng 5 route top-level, thực tế: ${JSON.stringify(topLevelRoutes)}`
  );

  // 2b. Escape thẻ prompt chống prompt injection
  const constantsMod = await import(pathToFileURL(resolve(REPO_ROOT, 'api/_convert/constants.js')).href);
  const { escapeClosingPromptTag } = constantsMod;
  const escapedDoc = escapeClosingPromptTag('Nội dung </tai_lieu> và </  TAI_LIEU > kết thúc', 'tai_lieu');
  assert.ok(!/<\/\s*tai_lieu\s*>/i.test(escapedDoc), `Chưa escape hết thẻ </tai_lieu>: ${escapedDoc}`);
  assert.ok(escapedDoc.includes('<\\/tai_lieu>'));

  const escapedPairs = escapeClosingPromptTag('Câu hỏi </cac_cap_cau_hoi> và </ CAC_CAP_CAU_HOI >', 'cac_cap_cau_hoi');
  assert.ok(!/<\/\s*cac_cap_cau_hoi\s*>/i.test(escapedPairs), `Chưa escape hết thẻ </cac_cap_cau_hoi>: ${escapedPairs}`);
  assert.ok(escapedPairs.includes('<\\/cac_cap_cau_hoi>'));

  // 2c. Sanitizer & marker giữ trọn đáp án chứa ký tự '|'
  const sanitizersMod = await import(pathToFileURL(resolve(REPO_ROOT, 'api/_convert/sanitizers.js')).href);
  const { splitCompactQuestionRow, sanitizeScanQuizResult } = sanitizersMod;

  const rowWithExp = splitCompactQuestionRow('short|1-2|| |x| = 5|4-5', 10);
  assert.equal(rowWithExp.qtype, 'short');
  assert.equal(rowWithExp.ansSpec.trim(), '|x| = 5');
  assert.equal(rowWithExp.expSpec.trim(), '4-5');

  const rowWithoutExp = splitCompactQuestionRow('short|1|| |x| = 5', 3);
  assert.equal(rowWithoutExp.ansSpec.trim(), '|x| = 5');
  assert.equal(rowWithoutExp.expSpec, '');

  const sanitizedScan = sanitizeScanQuizResult(
    {
      title: 'Đề kiểm tra giá trị tuyệt đối',
      compact_questions: ['short|1|| |x| = 5|3', 'short|2|| |a| + |b| = 10'],
      answer_key: ['1:|x| = 5'],
    },
    5
  );
  assert.ok(sanitizedScan && sanitizedScan.compact_questions.length === 2);
  assert.equal(sanitizedScan.compact_questions[0], 'short|1-1|||x| = 5|3-3');
  assert.equal(sanitizedScan.compact_questions[1], 'short|2-2|||a| + |b| = 10|');

  const markerMod = await import(pathToFileURL(resolve(REPO_ROOT, 'src/features/upload/marker-applier.js')).href);
  const mapped = markerMod.applyScanMarkersToQuiz([
    {
      lines: ['Câu 1: Giải phương trình.', 'Đáp án: |x| = 5', 'Giải thích: Vì |x| = 5 nên x = ±5.'],
      result: { title: 'Test', compact_questions: [sanitizedScan.compact_questions[0]], answer_key: [] },
    },
  ]);
  assert.equal(mapped.questions.length, 1);
  assert.ok(mapped.questions[0].answer?.accepted?.includes('|x| = 5'));

  // 2d. subject_visuals validation & sanitizer
  const visualsMod = await import(pathToFileURL(resolve(REPO_ROOT, 'api/_convert/subject-visuals.js')).href);
  const { buildFallbackSubjectVisuals, sanitizeSubjectVisuals, handleSubjectVisualsRequest } = visualsMod;

  const mathFb = buildFallbackSubjectVisuals('Toán', 'Toán học');
  assert.equal(mathFb.card_icon, 'integral');
  assert.equal(mathFb.satellites.length, 4);

  const cleanedVis = sanitizeSubjectVisuals(
    {
      card_icon: 'nonexistent_icon',
      deco: ['atom', 'INVALID', 'atom'],
      satellites: ['<script>x</script>', 'E=mc²'],
    },
    'Lý',
    'Vật lý'
  );
  assert.equal(cleanedVis.card_icon, 'atom');
  assert.ok(cleanedVis.deco.length >= 5 && cleanedVis.deco.length <= 6);
  assert.equal(cleanedVis.satellites.length, 4);
  assert.ok(cleanedVis.satellites.every((s) => !s.includes('<') && !s.includes('>')));

  const resUnauth = createMockRes();
  await handleSubjectVisualsRequest({
    req: { headers: {} },
    res: resUnauth,
    bodyData: { name: 'Toán' },
    startedAt: Date.now(),
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'anon',
  });
  assert.equal(resUnauth.statusCode, 401);

  const resBadVis = createMockRes();
  await handleSubjectVisualsRequest({
    req: { headers: { authorization: 'Bearer fake-token' } },
    res: resBadVis,
    bodyData: { name: '   ', fullName: '' },
    startedAt: Date.now(),
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'anon',
  });
  assert.equal(resBadVis.statusCode, 400);

  // 2e. dedupe-verify sanitizers
  const dedupeMod = await import(pathToFileURL(resolve(REPO_ROOT, 'api/_convert/dedupe-verify.js')).href);
  assert.equal(dedupeMod.sanitizeDedupePairs([]), null);
  assert.equal(
    dedupeMod.sanitizeDedupePairs([
      { pair_id: 'p1', qtype: 'mcq', a: { stem: 'A' }, b: { stem: 'B' } },
      { pair_id: 'p1', qtype: 'mcq', a: { stem: 'C' }, b: { stem: 'D' } },
    ]),
    null,
    'Phải từ chối pair_id trùng'
  );
  const validPairs = dedupeMod.sanitizeDedupePairs([
    { pair_id: 'p1', qtype: 'mcq', a: { stem: 'Tìm đạo hàm <script>bad</script>' }, b: { stem: 'Tính đạo hàm' } },
  ]);
  assert.equal(validPairs?.length, 1);
  assert.ok(!validPairs[0].a.stem.includes('<script>'));

  const verdicts = dedupeMod.sanitizeDedupeVerdicts(
    { verdicts: [{ pair_id: 'p1', verdict: 'duplicate' }, { pair_id: 'unknown', verdict: 'variant' }] },
    ['p1', 'p2']
  );
  assert.deepEqual(verdicts, [
    { pair_id: 'p1', verdict: 'duplicate' },
    { pair_id: 'p2', verdict: 'distinct' },
  ]);

  // 2f. hedged-race các nhánh điều khiển & validate (không gọi mạng)
  const raceMod = await import(pathToFileURL(resolve(REPO_ROOT, 'api/_convert/hedged-race.js')).href);
  const { HedgedGeminiRace, raceGeminiCandidates } = raceMod;

  const emptyRace = await raceGeminiCandidates({
    candidates: [],
    apiKey: 'k',
    effectiveMode: 'scan',
    kind: 'quiz',
    lineCount: 10,
    systemInstruction: '',
    userPrompt: '',
    responseSchema: {},
    startedAt: Date.now(),
  });
  assert.equal(emptyRace.ok, false);
  assert.equal(emptyRace.aborted, false);

  const ac = new AbortController();
  ac.abort();
  const abortedRace = await raceGeminiCandidates({
    candidates: ['gemini-flash-lite-latest'],
    apiKey: 'k',
    effectiveMode: 'scan',
    kind: 'quiz',
    lineCount: 10,
    systemInstruction: '',
    userPrompt: '',
    responseSchema: {},
    startedAt: Date.now(),
    clientAbortSignal: ac.signal,
  });
  assert.equal(abortedRace.ok, false);
  assert.equal(abortedRace.aborted, true);

  const expiredRace = await raceGeminiCandidates({
    candidates: ['gemini-flash-lite-latest'],
    apiKey: 'k',
    effectiveMode: 'scan',
    kind: 'quiz',
    lineCount: 10,
    systemInstruction: '',
    userPrompt: '',
    responseSchema: {},
    startedAt: Date.now() - 60000,
  });
  assert.equal(expiredRace.ok, false);
  assert.equal(expiredRace.lastFailure?.status, 504);
  assert.equal(expiredRace.lastFailure?.errStatus, 'BUDGET_EXCEEDED');

  // Kiểm tra nhánh handleCallSuccess của HedgedGeminiRace
  const raceUnit = new HedgedGeminiRace({
    candidates: ['m1'],
    apiKey: 'k',
    effectiveMode: 'format',
    kind: 'knowledge',
    lineCount: 1,
    systemInstruction: '',
    userPrompt: '',
    responseSchema: {},
    startedAt: Date.now(),
  });
  let resolvedUnit = null;
  raceUnit.resolve = (val) => {
    resolvedUnit = val;
  };
  raceUnit.handleCallSuccess({ model: 'm1' }, '{bad json');
  assert.equal(raceUnit.lastFailure?.errStatus, 'BAD_JSON');
  raceUnit.handleCallSuccess({ model: 'm1' }, JSON.stringify({ title: 'No body' }));
  assert.equal(raceUnit.lastFailure?.errStatus, 'SCHEMA_MISMATCH');
  raceUnit.handleCallSuccess({ model: 'm1' }, JSON.stringify({ title: 'Bài 1', markdown: '## Nội dung' }));
  assert.equal(resolvedUnit?.ok, true);
  assert.equal(resolvedUnit?.result?.title, 'Bài 1');

  // 2g. api/convert.js nhánh HTTP guard (405 / 403 / 400)
  const convertMod = await import(pathToFileURL(resolve(REPO_ROOT, 'api/convert.js')).href);
  const res405 = createMockRes();
  await convertMod.default({ method: 'GET', headers: { host: 'knowverse.app' } }, res405);
  assert.equal(res405.statusCode, 405);

  const res403 = createMockRes();
  await convertMod.default(
    { method: 'POST', headers: { host: 'knowverse.app', origin: 'https://evil.example' } },
    res403
  );
  assert.equal(res403.statusCode, 403);

  const res400 = createMockRes();
  await convertMod.default(
    {
      method: 'POST',
      headers: { host: 'knowverse.app', origin: 'https://knowverse.app', 'content-type': 'text/plain' },
    },
    res400
  );
  assert.equal(res400.statusCode, 400);

  console.log('PASS [2/6] api/_convert/* & api/convert.js (5 route top-level, escape thẻ prompt, đáp án "|", visuals, dedupe, hedged-race)');
}

// ============================================================================
// 3. FUZZING mtef-to-latex.js
// ============================================================================
function buildEqNative(mtefPayload) {
  const hdrLen = 28;
  const out = new Uint8Array(Math.max(36, hdrLen + mtefPayload.length));
  const dv = new DataView(out.buffer);
  dv.setUint16(0, hdrLen, true);
  dv.setUint32(8, mtefPayload.length, true);
  out.set(mtefPayload, hdrLen);
  return out;
}

function makePrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

async function testMtefFuzzing() {
  const { decodeMathTypeOleToLatex } = await import(
    pathToFileURL(resolve(REPO_ROOT, 'src/features/upload/mtef-to-latex.js')).href
  );

  const edgeCases = [
    ['null', null],
    ['undefined', undefined],
    ['empty Uint8Array', new Uint8Array(0)],
    ['empty ArrayBuffer', new ArrayBuffer(0)],
    ['1-byte buffer', new Uint8Array([0x05])],
    ['truncated EqNative header (12B)', new Uint8Array(12).fill(0x1c)],
    ['truncated OLE2 magic', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00])],
    [
      'MTEF v5 MATRIX 0x0',
      buildEqNative(new Uint8Array([5, 1, 0, 5, 0, 0x44, 0x53, 0x4d, 0x54, 0x34, 0, 0, 5, 0, 0, 0, 0, 0, 0, 0])),
    ],
    [
      'MTEF v5 MATRIX 9999-truncated/high bytes (0xff, 0xff)',
      buildEqNative(new Uint8Array([5, 1, 0, 5, 0, 0x44, 0x53, 0x4d, 0x54, 0x34, 0, 0, 5, 0, 0, 0, 0, 9999 & 0xff, (9999 >> 8) & 0xff, 0])),
    ],
    [
      'MTEF v5 MATRIX signed-negative byte (0xfe, 0xff)',
      buildEqNative(new Uint8Array([5, 1, 0, 5, 0, 0x44, 0x53, 0x4d, 0x54, 0x34, 0, 0, 5, 0, 0, 0, 0, 0xfe, 0xff, 0])),
    ],
    [
      'MTEF v3 MATRIX 0x0',
      buildEqNative(new Uint8Array([3, 1, 0, 3, 0, 5, 0, 0, 0, 0, 0, 0])),
    ],
    [
      'MTEF v3 MATRIX negative/huge (0xff, 0x80)',
      buildEqNative(new Uint8Array([3, 1, 0, 3, 0, 5, 0, 0, 0, 0xff, 0x80, 0])),
    ],
    [
      'MTEF v5 deeply nested MATRIX/TMPL',
      buildEqNative(
        new Uint8Array([
          5, 1, 0, 5, 0, 0x44, 0x53, 0x4d, 0x54, 0x34, 0, 0,
          ...Array.from({ length: 120 }, () => [3, 0, 11, 0]).flat(),
          0,
        ])
      ),
    ],
  ];

  const startAll = Date.now();
  for (const [label, input] of edgeCases) {
    const t0 = Date.now();
    const res = decodeMathTypeOleToLatex(input);
    assert.ok(Date.now() - t0 < 300, `mtef-to-latex chạy quá lâu trên case ${label}`);
    assert.equal(typeof res, 'object', `Kết quả phải là object trên case ${label}`);
    assert.equal(typeof res.latex, 'string', `latex phải là string trên case ${label}`);
    assert.ok(res.latex.length < 32768, `latex quá dài trên case ${label}: ${res.latex.length}`);
  }

  // 200 buffer nhiễu ngẫu nhiên (deterministic seed)
  const rand = makePrng(0x20260417);
  for (let i = 0; i < 200; i += 1) {
    const len = 1 + Math.floor(rand() * 320);
    const raw = new Uint8Array(len);
    for (let j = 0; j < len; j += 1) raw[j] = Math.floor(rand() * 256);

    let sample = raw;
    if (i % 3 === 1) {
      // Bọc trong Equation Native với MTEF v5 header
      const payload = new Uint8Array(12 + raw.length);
      payload.set([5, 1, 0, 5, 0, 0x44, 0x53, 0x4d, 0x54, 0x34, 0, 0], 0);
      payload.set(raw, 12);
      sample = buildEqNative(payload);
    } else if (i % 3 === 2) {
      // Bọc trong Equation Native với MTEF v3 header
      const payload = new Uint8Array(5 + raw.length);
      payload.set([3, 1, 0, 3, 0], 0);
      payload.set(raw, 5);
      sample = buildEqNative(payload);
    }

    const res = decodeMathTypeOleToLatex(sample);
    assert.equal(typeof res, 'object');
    assert.equal(typeof res.latex, 'string');
    assert.ok(res.latex.length < 65536, `Fuzz #${i} sinh latex bất thường (${res.latex.length})`);
  }

  const totalMs = Date.now() - startAll;
  assert.ok(totalMs < 3000, `Toàn bộ bộ fuzz MTEF chạy quá chậm: ${totalMs}ms`);
  console.log(`PASS [3/6] Fuzzing mtef-to-latex.js (${edgeCases.length} biên + 200 nhiễu ngẫu nhiên, ${totalMs}ms, 0 crash/treo)`);
}

// ============================================================================
// 4. VALIDATOR.JS
// ============================================================================
function pDoc(text) {
  return {
    type: 'doc',
    content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }],
  };
}

async function testValidator() {
  const { validateContributionDraft } = await import(
    pathToFileURL(resolve(REPO_ROOT, 'src/features/editor/validator.js')).href
  );

  // 4a. Bộ đề hợp lệ đủ 3 dạng mcq + tf + short (gồm cả giải thích rỗng hợp lệ vì tùy chọn)
  const validQuiz = validateContributionDraft({
    kind: 'quiz',
    title: 'Đề ôn tập Giải tích 12',
    body: { session_question_count: 3 },
    questions: [
      {
        question_key: 'q-mcq',
        qtype: 'mcq',
        content: pDoc('Đạo hàm của x² là gì?'),
        options: [pDoc('2x'), pDoc('x'), pDoc('x²'), pDoc('2')],
        answer: { index: 0 },
        explain: pDoc('Áp dụng công thức (x^n)\' = n·x^(n-1).'),
      },
      {
        question_key: 'q-tf',
        qtype: 'tf',
        content: pDoc('Xét các mệnh đề sau về hàm số bậc ba:'),
        options: [pDoc('Ý a'), pDoc('Ý b'), pDoc('Ý c'), pDoc('Ý d')],
        answer: { values: [true, false, true, false] },
        explain: null,
      },
      {
        question_key: 'q-short',
        qtype: 'short',
        content: pDoc('Tìm x biết |x| = 5 và x > 0.'),
        answer: { accepted: ['5'] },
        explain: pDoc(''),
      },
    ],
  });
  assert.equal(validQuiz.hasErrors, false, `Đề hợp lệ không được báo lỗi: ${JSON.stringify(validQuiz.items)}`);
  assert.equal(validQuiz.invalidQuestionKeys.size, 0);

  // 4b. Bộ đề không hợp lệ: thiếu đáp án ở cả mcq/tf/short, thân câu rỗng, giải thích rỗng, session_question_count vượt tổng
  const invalidQuiz = validateContributionDraft({
    kind: 'quiz',
    title: '   ',
    body: { session_question_count: 10 },
    questions: [
      {
        question_key: 'bad-mcq',
        qtype: 'mcq',
        content: pDoc(''),
        options: [pDoc('Chỉ 1 đáp án')],
        answer: {},
        explain: pDoc(''),
      },
      {
        question_key: 'bad-tf',
        qtype: 'tf',
        content: pDoc('Câu đúng sai thiếu ý và thiếu đáp án'),
        options: [pDoc('a'), pDoc('b'), pDoc('')],
        answer: { values: [true, null, false, true] },
        explain: null,
      },
      {
        question_key: 'bad-short',
        qtype: 'short',
        content: pDoc('Câu ngắn không có đáp án'),
        answer: { accepted: ['   ', ''] },
        explain: null,
      },
    ],
  });
  assert.equal(invalidQuiz.hasErrors, true);
  const codes = new Set(invalidQuiz.items.map((i) => i.code));
  assert.ok(codes.has('title_required'));
  assert.ok(codes.has('empty_stem'));
  assert.ok(codes.has('bad_options_count'));
  assert.ok(codes.has('missing_answer'));
  assert.ok(codes.has('bad_tf_options'));
  assert.ok(codes.has('missing_tf_answer'));
  assert.ok(codes.has('missing_short_answer'));
  assert.ok(codes.has('session_count_exceeds_total'));
  assert.ok(invalidQuiz.invalidQuestionKeys.has('bad-mcq'));
  assert.ok(invalidQuiz.invalidQuestionKeys.has('bad-tf'));
  assert.ok(invalidQuiz.invalidQuestionKeys.has('bad-short'));

  // 4c. Bài kiến thức rỗng & ngắn
  const emptyKnowledge = validateContributionDraft({ kind: 'knowledge', title: 'Bài 1', body: pDoc('') });
  assert.equal(emptyKnowledge.hasErrors, true);
  assert.ok(emptyKnowledge.items.some((i) => i.code === 'empty_body'));

  const shortKnowledge = validateContributionDraft({ kind: 'knowledge', title: 'Bài 1', body: pDoc('Ngắn') });
  assert.equal(shortKnowledge.hasErrors, false);
  assert.ok(shortKnowledge.items.some((i) => i.severity === 'warning' && i.code === 'short_body'));

  console.log('PASS [4/6] validator.js (mcq/tf/short hợp lệ & sai, thân câu rỗng, giải thích rỗng, kiểm biên)');
}

// ============================================================================
// 5. CLASSIC SCRIPTS VM LOAD TEST (STUDY-DATA/LITE & PORTAL)
// ============================================================================
function createMockClassList() {
  const set = new Set();
  return {
    add(...cls) {
      cls.forEach((c) => set.add(c));
    },
    remove(...cls) {
      cls.forEach((c) => set.delete(c));
    },
    toggle(c, force) {
      if (force === undefined) {
        if (set.has(c)) {
          set.delete(c);
          return false;
        }
        set.add(c);
        return true;
      }
      if (force) set.add(c);
      else set.delete(c);
      return Boolean(force);
    },
    contains(c) {
      return set.has(c);
    },
  };
}

function createMockElement(tag = 'div', overrides = {}) {
  const attrs = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    id: '',
    className: '',
    classList: createMockClassList(),
    dataset: {},
    style: {},
    hidden: false,
    textContent: '',
    innerHTML: '',
    children: [],
    parentNode: null,
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    append(...nodes) {
      this.children.push(...nodes.filter(Boolean));
    },
    appendChild(node) {
      if (node) this.children.push(node);
      return node;
    },
    replaceChildren(...nodes) {
      this.children = nodes.filter(Boolean);
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    closest() {
      return null;
    },
    focus() {},
    getContext() {
      return null;
    },
    ...overrides,
  };
  return el;
}

function createStorageMock() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(String(k), String(v)),
    removeItem: (k) => map.delete(String(k)),
    clear: () => map.clear(),
  };
}

function createBrowserVmContext({ webgl2 = false, reducedMotion = false, deviceMemory = 8, hardwareConcurrency = 8, innerWidth = 1440, coarsePointer = false } = {}) {
  const timers = [];
  const docEl = createMockElement('html', { clientWidth: innerWidth });
  const bodyEl = createMockElement('body');
  const headEl = createMockElement('head');

  const documentMock = {
    documentElement: docEl,
    body: bodyEl,
    head: headEl,
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: () => null,
    addEventListener() {},
    removeEventListener() {},
    createElement(tag) {
      if (String(tag).toLowerCase() === 'canvas') {
        return createMockElement('canvas', {
          getContext(type) {
            if (type === 'webgl2' && webgl2) {
              return { getExtension: () => ({ loseContext() {} }) };
            }
            return null;
          },
        });
      }
      return createMockElement(tag);
    },
    createElementNS(_ns, tag) {
      return createMockElement(tag);
    },
  };

  const ctx = {
    console,
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    RegExp,
    JSON,
    Promise,
    Error,
    URL,
    URLSearchParams,
    CustomEvent: class CustomEvent {
      constructor(type, init = {}) {
        this.type = type;
        this.detail = init.detail;
      }
    },
    document: documentMock,
    location: {
      protocol: 'https:',
      origin: 'https://knowverse.app',
      href: 'https://knowverse.app/',
      pathname: '/',
      search: '',
      hash: '',
      reload() {},
    },
    history: {
      replaceState() {},
      pushState() {},
    },
    navigator: {
      deviceMemory,
      hardwareConcurrency,
      userAgent: 'KnowVerse-Test-VM',
    },
    localStorage: createStorageMock(),
    sessionStorage: createStorageMock(),
    innerWidth,
    innerHeight: 900,
    scrollY: 0,
    scrollTo() {},
    name: '',
    matchMedia(query) {
      if (query.includes('prefers-reduced-motion')) return { matches: reducedMotion };
      if (query.includes('pointer: coarse')) return { matches: coarsePointer };
      return { matches: false };
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    requestAnimationFrame: () => 0,
    cancelAnimationFrame() {},
    setTimeout(fn, ms) {
      const id = setTimeout(fn, ms);
      if (typeof id.unref === 'function') id.unref();
      timers.push(id);
      return id;
    },
    clearTimeout(id) {
      clearTimeout(id);
    },
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  ctx.self = ctx;

  const vmCtx = vm.createContext(ctx);
  const cleanup = () => {
    for (const id of timers) clearTimeout(id);
    timers.length = 0;
  };
  return { ctx: vmCtx, cleanup };
}

function runClassicScripts(vmCtx, relPaths) {
  for (const rel of relPaths) {
    const abs = resolve(REPO_ROOT, rel);
    assert.ok(existsSync(abs), `Thiếu classic script: ${rel}`);
    const code = readFileSync(abs, 'utf8');
    vm.runInContext(code, vmCtx, { filename: rel });
  }
}

function testClassicScriptsVmLoad() {
  // 5a. StudyData + LiteIcons + UIDetailContent + LiteDetail
  const studyEnv = createBrowserVmContext();
  try {
    runClassicScripts(studyEnv.ctx, [
      'js/study-data/icon-paths.js',
      'js/study-data/color-engine.js',
      'js/study-data/class-assignments.js',
      'js/subjects-data.js',
      'js/lite/lite-icons.js',
      'js/ui/detail-content.js',
      'js/lite/lite-detail.js',
    ]);

    const { StudyData, LiteIcons, UIDetailContent, LiteDetail } = studyEnv.ctx;
    assert.ok(StudyData && typeof StudyData.setSubjects === 'function', 'Thiếu window.StudyData');
    assert.ok(LiteIcons && LiteIcons.ui, 'Thiếu window.LiteIcons');
    assert.ok(UIDetailContent && typeof UIDetailContent.filterItems === 'function', 'Thiếu window.UIDetailContent');
    assert.ok(LiteDetail && typeof LiteDetail.open === 'function', 'Thiếu window.LiteDetail');

    // Xác minh StudyData.SUBJECTS giữ nguyên tham chiếu (mutate in-place)
    const refBefore = StudyData.SUBJECTS;
    StudyData.setSubjects({
      'Toán': {
        fullName: 'Toán học',
        lessons: [
          { title: 'Đạo hàm và ứng dụng', meta: 'Chương 1' },
          { title: 'Tích phân xác định', meta: 'Chương 2' },
        ],
      },
    });
    assert.equal(StudyData.SUBJECTS, refBefore, 'StudyData.setSubjects làm mất tham chiếu SUBJECTS');
    StudyData.addSubject('Lý', { fullName: 'Vật lý' });
    assert.equal(StudyData.SUBJECTS, refBefore, 'StudyData.addSubject làm mất tham chiếu SUBJECTS');
    StudyData.updateSubject('Lý', { count: 9 });
    assert.equal(StudyData.SUBJECTS, refBefore, 'StudyData.updateSubject làm mất tham chiếu SUBJECTS');
    assert.equal(StudyData.SUBJECTS['Toán'].fullName, 'Toán học');

    // Tìm kiếm không dấu "dao ham" -> "Đạo hàm"
    assert.equal(StudyData.normalizeSearchText('Đạo hàm'), 'dao ham');
    const filtered = UIDetailContent.filterItems(StudyData.SUBJECTS['Toán'].lessons, 'dao ham');
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].title, 'Đạo hàm và ứng dụng');
  } finally {
    studyEnv.cleanup();
  }

  // 5b. js/portal/* -> js/portal.js (kiểm tra cả nhánh khuyến nghị 'lite' và '3d')
  const portalScripts = [
    'js/portal/asset-manifest.js',
    'js/portal/storage.js',
    'js/portal/boot-veil.js',
    'js/portal/mode-modals.js',
    'js/portal/account-menu.js',
    'js/portal/offline-login.js',
    'js/portal.js',
  ];

  const lowSpecEnv = createBrowserVmContext({ webgl2: false, deviceMemory: 4, hardwareConcurrency: 4 });
  try {
    runClassicScripts(lowSpecEnv.ctx, portalScripts);
    assert.ok(lowSpecEnv.ctx.KnowVersePortal, 'Thiếu window.KnowVersePortal');
    assert.equal(lowSpecEnv.ctx.KnowVersePortal.detectRecommendedUiMode(), 'lite');
  } finally {
    lowSpecEnv.cleanup();
  }

  const highSpecEnv = createBrowserVmContext({ webgl2: true, deviceMemory: 16, hardwareConcurrency: 8, innerWidth: 1440 });
  try {
    runClassicScripts(highSpecEnv.ctx, portalScripts);
    assert.equal(highSpecEnv.ctx.KnowVersePortal.detectRecommendedUiMode(), '3d');
    highSpecEnv.ctx.__KV_ASSET_VER__ = 'vtest123';
    assert.equal(
      highSpecEnv.ctx.KVPortalParts.assetManifest.withAssetVersion('js/app.js'),
      'js/app.js?v=vtest123'
    );
  } finally {
    highSpecEnv.cleanup();
  }

  console.log('PASS [5/6] Classic scripts VM load (StudyData giữ tham chiếu SUBJECTS, tìm "dao ham" -> "Đạo hàm", KnowVersePortal.detectRecommendedUiMode)');
}

// ============================================================================
// 6. PUBLIC/SW.JS VM ROUTING TEST
// ============================================================================
async function testServiceWorkerRoutingVm() {
  const swSource = readFileSync(resolve(REPO_ROOT, 'public/sw.js'), 'utf8');
  const listeners = new Map();
  const cacheBuckets = new Map();
  let skipWaitingCalled = 0;
  let fetchCalls = [];
  let fetchHandler = async (req) => new Response(`net:${req.url}`, { status: 200 });

  function getBucket(name) {
    if (!cacheBuckets.has(name)) cacheBuckets.set(name, new Map());
    const store = cacheBuckets.get(name);
    return {
      async match(req) {
        const key = typeof req === 'string' ? req : req.url;
        return store.get(key);
      },
      async put(req, res) {
        const key = typeof req === 'string' ? req : req.url;
        store.set(key, res);
      },
    };
  }

  class MockResponse {
    constructor(body = '', init = {}) {
      this._body = String(body);
      this.status = init.status ?? 200;
      this.statusText = init.statusText ?? 'OK';
      this.ok = this.status >= 200 && this.status < 300;
      this.type = init.type ?? 'basic';
      this.headers = new Map(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    }
    clone() {
      return new MockResponse(this._body, {
        status: this.status,
        statusText: this.statusText,
        type: this.type,
        headers: Object.fromEntries(this.headers.entries()),
      });
    }
    async text() {
      return this._body;
    }
  }

  class MockRequest {
    constructor(url, init = {}) {
      this.url = typeof url === 'string' ? new URL(url, 'https://knowverse.app').href : url.url;
      this.method = init.method || 'GET';
      this.mode = init.mode || 'cors';
    }
  }

  const selfMock = {
    location: { origin: 'https://knowverse.app' },
    clients: {
      claim: async () => {},
      matchAll: async () => [],
      openWindow: async () => {},
    },
    registration: {
      showNotification: async () => {},
    },
    skipWaiting() {
      skipWaitingCalled += 1;
      return Promise.resolve();
    },
    addEventListener(type, fn) {
      listeners.set(type, fn);
    },
  };

  const swCtx = vm.createContext({
    self: selfMock,
    URL,
    Response: MockResponse,
    Request: MockRequest,
    caches: {
      open: async (name) => getBucket(name),
      keys: async () => [...cacheBuckets.keys()],
      delete: async (name) => cacheBuckets.delete(name),
    },
    fetch: async (req) => {
      const url = typeof req === 'string' ? req : req.url;
      fetchCalls.push(url);
      return fetchHandler(typeof req === 'string' ? new MockRequest(req) : req);
    },
    console,
  });

  vm.runInContext(swSource, swCtx, { filename: 'public/sw.js' });

  const onFetch = listeners.get('fetch');
  const onMessage = listeners.get('message');
  assert.equal(typeof onFetch, 'function', 'sw.js phải đăng ký listener fetch');
  assert.equal(typeof onMessage, 'function', 'sw.js phải đăng ký listener message');

  function dispatchFetch(req) {
    let responded = false;
    let responsePromise = null;
    const waitPromises = [];
    onFetch({
      request: req,
      respondWith(p) {
        responded = true;
        responsePromise = Promise.resolve(p);
      },
      waitUntil(p) {
        waitPromises.push(Promise.resolve(p));
      },
    });
    return { responded, responsePromise, waitPromises };
  }

  // 6a. Non-GET, /api/*, Supabase cross-origin, /sw.js -> đi mạng trực tiếp (không intercept)
  for (const req of [
    new MockRequest('https://knowverse.app/assets/x.js', { method: 'POST' }),
    new MockRequest('https://knowverse.app/api/convert', { method: 'GET' }),
    new MockRequest('https://abc.supabase.co/rest/v1/profiles', { method: 'GET' }),
    new MockRequest('https://knowverse.app/sw.js', { method: 'GET' }),
  ]) {
    const ev = dispatchFetch(req);
    assert.equal(ev.responded, false, `Request ${req.method} ${req.url} phải bỏ qua SW (network-only)`);
  }

  // 6b. /assets/* -> Cache-First
  fetchCalls = [];
  fetchHandler = async (req) => new MockResponse(`v1:${req.url}`, { status: 200, type: 'basic' });
  const assetReq = new MockRequest('https://knowverse.app/assets/index-hash1.js');
  const firstAsset = dispatchFetch(assetReq);
  assert.equal(firstAsset.responded, true);
  assert.equal(await (await firstAsset.responsePromise).text(), 'v1:https://knowverse.app/assets/index-hash1.js');
  assert.equal(fetchCalls.length, 1);

  fetchHandler = async (req) => new MockResponse(`v2:${req.url}`, { status: 200, type: 'basic' });
  const secondAsset = dispatchFetch(assetReq);
  assert.equal(secondAsset.responded, true);
  assert.equal(await (await secondAsset.responsePromise).text(), 'v1:https://knowverse.app/assets/index-hash1.js');
  assert.equal(fetchCalls.length, 1, 'Cache-First không được gọi fetch lại khi đã có trong cache');

  // 6c. /js/* -> Stale-While-Revalidate (SWR)
  fetchCalls = [];
  fetchHandler = async () => new MockResponse('portal-v1', { status: 200, type: 'basic' });
  const jsReq = new MockRequest('https://knowverse.app/js/portal.js?v=abc');
  const firstJs = dispatchFetch(jsReq);
  assert.equal(firstJs.responded, true);
  assert.equal(await (await firstJs.responsePromise).text(), 'portal-v1');
  assert.equal(fetchCalls.length, 1);

  fetchHandler = async () => new MockResponse('portal-v2', { status: 200, type: 'basic' });
  const secondJs = dispatchFetch(jsReq);
  assert.equal(secondJs.responded, true);
  assert.equal(await (await secondJs.responsePromise).text(), 'portal-v1', 'SWR phải trả ngay bản cache cũ');
  await Promise.all(secondJs.waitPromises);
  assert.equal(fetchCalls.length, 2, 'SWR phải gọi mạng nền để làm mới cache');

  const thirdJs = dispatchFetch(jsReq);
  assert.equal(await (await thirdJs.responsePromise).text(), 'portal-v2', 'Lần sau SWR phải trả bản mới đã cập nhật');
  await Promise.all(thirdJs.waitPromises);

  // 6d. navigate rớt mạng -> trả trang offline HTML tiếng Việt
  fetchHandler = async () => {
    throw new Error('offline');
  };
  const navReq = new MockRequest('https://knowverse.app/', { method: 'GET', mode: 'navigate' });
  const navEv = dispatchFetch(navReq);
  assert.equal(navEv.responded, true);
  const offlineRes = await navEv.responsePromise;
  assert.equal(offlineRes.status, 503);
  assert.ok(String(offlineRes.headers.get('content-type') || '').includes('text/html'));
  const offlineHtml = await offlineRes.text();
  assert.ok(offlineHtml.includes('Bạn đang ngoại tuyến'), 'Trang offline phải có thông điệp tiếng Việt');
  assert.ok(offlineHtml.includes('Thử lại'), 'Trang offline phải có nút Thử lại');

  // 6e. message SKIP_WAITING -> kích hoạt self.skipWaiting()
  onMessage({ data: { type: 'OTHER' } });
  assert.equal(skipWaitingCalled, 0);
  onMessage({ data: { type: 'SKIP_WAITING' } });
  assert.equal(skipWaitingCalled, 1);

  console.log('PASS [6/6] public/sw.js VM routing (network-only, Cache-First /assets/*, SWR /js/*, offline HTML tiếng Việt, SKIP_WAITING)');
}

async function runAll() {
  testNoCircularEsmImportsInSrc();
  await testApiConvertAndHelpers();
  await testMtefFuzzing();
  await testValidator();
  testClassicScriptsVmLoad();
  await testServiceWorkerRoutingVm();
  console.log('ALL ARCHITECTURE INTEGRITY TESTS PASSED (6/6)');
}

await runAll();
