// scripts/test-phase1-integrity.mjs — Kiểm thử toàn vẹn Spec 013 Pha 1 (+ chế độ --all chạy toàn bộ scripts/test-*.mjs).
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const SCRIPTS_DIR = dirname(__filename);
const REPO_ROOT = resolve(SCRIPTS_DIR, '..');

function toPosixRel(absPath) {
  return relative(REPO_ROOT, absPath).replace(/\\/g, '/');
}

function stripJsComments(source) {
  return source.replace(
    /\/\*[\s\S]*?\*\/|\/\/[^\n]*|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`/g,
    (match) => (match.startsWith('/') ? ' ' : match)
  );
}

function extractRelativeStaticImports(absFilePath) {
  const cleaned = stripJsComments(readFileSync(absFilePath, 'utf8'));
  const specs = new Set();
  const fromRe = /\b(?:import|export)\s+[^;'"]*\bfrom\s+['"]([^'"]+)['"]/g;
  const sideEffectRe = /\bimport\s+['"]([^'"]+)['"]/g;
  let m;
  while ((m = fromRe.exec(cleaned)) !== null) {
    if (m[1].startsWith('.')) specs.add(resolve(dirname(absFilePath), m[1]));
  }
  while ((m = sideEffectRe.exec(cleaned)) !== null) {
    if (m[1].startsWith('.')) specs.add(resolve(dirname(absFilePath), m[1]));
  }
  return [...specs];
}

function buildEquationNativeBuffer(mtefPayload) {
  const hdrLen = 28;
  const minTotal = Math.max(36, hdrLen + mtefPayload.length);
  const out = new Uint8Array(minTotal);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, hdrLen, true);
  dv.setUint32(8, mtefPayload.length, true);
  out.set(mtefPayload, hdrLen);
  return out;
}

async function testNoEditorDocImportCycles() {
  const targetRelPaths = [
    'src/features/editor/doc.js',
    'src/features/editor/doc/doc-sanitize.js',
    'src/features/editor/doc/doc-render.js',
    'src/features/editor/markdown-bridge.js',
  ];

  const targetAbsPaths = targetRelPaths.map((p) => resolve(REPO_ROOT, p));
  for (const absPath of targetAbsPaths) {
    assert.ok(existsSync(absPath), `Thiếu tệp bắt buộc sau khi tách module doc: ${toPosixRel(absPath)}`);
  }

  const graph = new Map();
  const targetSet = new Set(targetRelPaths);
  for (const absPath of targetAbsPaths) {
    const rel = toPosixRel(absPath);
    const deps = extractRelativeStaticImports(absPath).map(toPosixRel);
    graph.set(rel, deps);
  }

  // Kiểm tra không có chu trình trong tập 4 tệp (và cả liên kết gián tiếp giữa chúng)
  const color = new Map(); // 0 = chưa thăm, 1 = đang thăm, 2 = đã xong
  const stack = [];
  function dfs(node) {
    color.set(node, 1);
    stack.push(node);
    for (const dep of graph.get(node) || []) {
      if (!targetSet.has(dep)) continue;
      if (color.get(dep) === 1) {
        const cycleStart = stack.indexOf(dep);
        const cycle = [...stack.slice(cycleStart), dep].join(' -> ');
        assert.fail(`Phát hiện vòng phụ thuộc tĩnh (circular import): ${cycle}`);
      }
      if (!color.get(dep)) dfs(dep);
    }
    stack.pop();
    color.set(node, 2);
  }
  for (const rel of targetRelPaths) {
    if (!color.get(rel)) dfs(rel);
  }

  // Kiểm tra hướng phụ thuộc sạch: doc-sanitize không import ngược, markdown-bridge không import doc.js/doc-render.js
  const sanitizeDeps = graph.get('src/features/editor/doc/doc-sanitize.js') || [];
  assert.ok(
    !sanitizeDeps.includes('src/features/editor/markdown-bridge.js') &&
      !sanitizeDeps.includes('src/features/editor/doc.js') &&
      !sanitizeDeps.includes('src/features/editor/doc/doc-render.js'),
    `doc-sanitize.js phải là lớp lõi không phụ thuộc ngược: ${JSON.stringify(sanitizeDeps)}`
  );

  const mdDeps = graph.get('src/features/editor/markdown-bridge.js') || [];
  assert.ok(
    !mdDeps.includes('src/features/editor/doc.js') && !mdDeps.includes('src/features/editor/doc/doc-render.js'),
    `markdown-bridge.js không được import doc.js hoặc doc-render.js: ${JSON.stringify(mdDeps)}`
  );

  console.log('PASS [1/5] Không có vòng import giữa doc.js, doc-sanitize.js, doc-render.js và markdown-bridge.js');
}

async function testMarkerApplierShortAnswerWithPipe() {
  const { applyScanMarkersToQuiz } = await import(
    pathToFileURL(resolve(REPO_ROOT, 'src/features/upload/marker-applier.js')).href
  );

  const mapped = applyScanMarkersToQuiz([
    {
      lines: [
        'Câu 1: Viết phương trình giá trị tuyệt đối thỏa mãn đề bài.',
        'Đáp án: |x| = 5',
        'Lời giải: Ta rút ra kết quả cuối cùng là |x| = 5.',
      ],
      result: {
        title: 'Đề kiểm tra ký tự pipe',
        compact_questions: ['short|1|| |x| = 5|3'],
        answer_key: [],
      },
    },
  ]);

  assert.equal(mapped.questions.length, 1, 'Phải tái dựng đúng 1 câu trả lời ngắn');
  const q = mapped.questions[0];
  assert.equal(q.qtype, 'short');

  const accepted = Array.isArray(q.answer?.accepted) ? q.answer.accepted : [];
  assert.ok(
    accepted.some((ans) => String(ans).includes('|x| = 5')),
    `Đáp án ngắn chứa dấu "|" bị cắt hỏng: ${JSON.stringify(accepted)}`
  );

  const explainJson = JSON.stringify(q.explain || null);
  assert.ok(
    explainJson.includes('|x| = 5'),
    `Trường giải thích (cột cuối |3) bị lệch khi đáp án chứa "|": ${explainJson}`
  );

  console.log('PASS [2/5] marker-applier.js giữ trọn đáp án ngắn chứa "|" (|x| = 5) và đúng cột lời giải');
}

async function testMtefCorruptHugeMatrixSafe() {
  const { decodeMathTypeOleToLatex } = await import(
    pathToFileURL(resolve(REPO_ROOT, 'src/features/upload/mtef-to-latex.js')).href
  );

  // MTEF v5 với MATRIX hỏng kích thước cực lớn (255 x 255)
  const v5HugePayload = new Uint8Array([
    5, // version 5
    1, 0, 5, 0, // platform, product, productVersion, productSubversion
    0x44, 0x53, 0x4d, 0x54, 0x34, 0x00, // "DSMT4\0"
    0, // equationOptions
    5, // MATRIX tag
    0, // opts (no nudge)
    0, 0, 0, // valign, h_just, v_just
    255, 255, // rows = 255, cols = 255
    0, // END
  ]);

  // MTEF v3 với MATRIX hỏng kích thước cực lớn (255 x 255)
  const v3HugePayload = new Uint8Array([
    3, // version 3
    1, 0, 3, 0, // platform, product, productVer, productSubver
    5, // MATRIX recType = 5
    0, 0, 0, // valign, h_just, v_just
    255, 255, // rows = 255, cols = 255
    0, // END
  ]);

  // MTEF v5 với MATRIX kích thước 0 x 5 (biên dưới không hợp lệ)
  const v5ZeroPayload = new Uint8Array([
    5,
    1, 0, 5, 0,
    0x44, 0x53, 0x4d, 0x54, 0x34, 0x00,
    0,
    5,
    0,
    0, 0, 0,
    0, 5, // rows = 0, cols = 5
    0,
  ]);

  for (const [label, payload] of [
    ['MTEF v5 (255x255)', v5HugePayload],
    ['MTEF v3 (255x255)', v3HugePayload],
    ['MTEF v5 (0x5)', v5ZeroPayload],
  ]) {
    const start = Date.now();
    const res = decodeMathTypeOleToLatex(buildEquationNativeBuffer(payload));
    const elapsed = Date.now() - start;

    assert.ok(elapsed < 500, `${label} chạy quá chậm (${elapsed}ms), có nguy cơ treo`);
    assert.equal(typeof res, 'object', `${label} phải trả đối tượng kết quả hợp lệ`);
    assert.equal(typeof res.latex, 'string', `${label} phải trả chuỗi latex`);
    assert.ok(
      res.latex.length < 4096,
      `${label} sinh chuỗi ma trận quá lớn (${res.latex.length} ký tự) — chưa kẹp rows/cols`
    );
    assert.ok(
      res.partial === true || res.ok === false,
      `${label} phải đánh dấu partial hoặc ok=false khi gặp MATRIX hỏng: ${JSON.stringify(res)}`
    );
  }

  console.log('PASS [3/5] mtef-to-latex.js xử lý an toàn dữ liệu MATRIX hỏng (v5/v3 kích thước lớn & 0)');
}

async function testDecoupledExportsAndShellCoordinator() {
  const segPath = resolve(REPO_ROOT, 'src/ui/segmented-control.js');
  assert.ok(existsSync(segPath), 'Thiếu tệp src/ui/segmented-control.js');
  const segMod = await import(pathToFileURL(segPath).href);
  assert.equal(
    typeof segMod.buildSegmentedControl,
    'function',
    'src/ui/segmented-control.js phải export hàm buildSegmentedControl'
  );

  const sessionPath = resolve(REPO_ROOT, 'src/app/session.js');
  const sessionMod = await import(pathToFileURL(sessionPath).href);
  assert.equal(
    typeof sessionMod.dedupeMyStudentClasses,
    'function',
    'src/app/session.js phải export hàm dedupeMyStudentClasses'
  );
  const deduped = sessionMod.dedupeMyStudentClasses({
    classes: [
      { class_id: 'cls-1', name: '12A1', my_role: 'student' },
      { class_id: 'cls-1', name: '12A1', my_role: 'student' },
      { class_id: 'cls-2', name: '12A2', my_role: 'teacher' },
    ],
  });
  assert.equal(deduped.length, 1, 'dedupeMyStudentClasses phải lọc trùng và chỉ giữ lớp học sinh');
  assert.equal(deduped[0].class_id, 'cls-1');

  const coordPath = resolve(REPO_ROOT, 'src/ui/shell/shell-coordinator.js');
  const coordImports = extractRelativeStaticImports(coordPath).map(toPosixRel);
  assert.ok(
    !coordImports.includes('src/features/profile/personal-class-posts.js'),
    `shell-coordinator.js không được import personal-class-posts.js: ${JSON.stringify(coordImports)}`
  );
  assert.ok(
    coordImports.includes('src/app/session.js'),
    `shell-coordinator.js phải import dedupeMyStudentClasses từ src/app/session.js: ${JSON.stringify(coordImports)}`
  );

  console.log('PASS [4/5] Export segmented-control & session.dedupeMyStudentClasses chuẩn; shell-coordinator tách sạch personal-class-posts');
}

async function testDeadFilesRemoved() {
  const deadFiles = [
    'src/features/upload/upload-modal.js',
    'src/features/classroom/class-stats-post-detail.js',
    'src/features/classroom/class-stats-export.js',
  ];
  const remaining = deadFiles.filter((rel) => existsSync(resolve(REPO_ROOT, rel)));
  assert.deepEqual(remaining, [], `Các tệp dead code chưa được xóa: ${remaining.join(', ')}`);

  console.log('PASS [5/5] 3 tệp dead code (upload-modal, class-stats-post-detail, class-stats-export) đã được gỡ sạch');
}

async function runPhase1IntegrityTests() {
  await testNoEditorDocImportCycles();
  await testMarkerApplierShortAnswerWithPipe();
  await testMtefCorruptHugeMatrixSafe();
  await testDecoupledExportsAndShellCoordinator();
  await testDeadFilesRemoved();
  console.log('ALL PHASE 1 INTEGRITY TESTS PASSED');
}

if (process.argv.includes('--all')) {
  const selfName = basename(__filename);
  const requiredSuites = ['test-architecture-integrity.mjs'];
  const otherTests = readdirSync(SCRIPTS_DIR)
    .filter((name) => /^test-.*\.mjs$/i.test(name) && name !== selfName)
    .sort();
  for (const reqName of requiredSuites) {
    assert.ok(otherTests.includes(reqName), `Thiếu bộ kiểm thử bắt buộc trong --all: scripts/${reqName}`);
  }

  let failed = 0;
  for (const name of otherTests) {
    console.log(`\n=== [test] scripts/${name} ===`);
    const res = spawnSync(process.execPath, [resolve(SCRIPTS_DIR, name)], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    if (res.error) {
      console.error(`FAIL scripts/${name}: ${res.error.message}`);
      failed += 1;
    } else if (res.status !== 0) {
      console.error(`FAIL scripts/${name} (exit code ${res.status})`);
      failed += 1;
    }
  }

  console.log(`\n=== [test] scripts/${selfName} ===`);
  try {
    await runPhase1IntegrityTests();
  } catch (err) {
    console.error(`FAIL scripts/${selfName}:`, err?.stack || err);
    failed += 1;
  }

  const total = otherTests.length + 1;
  if (failed > 0) {
    console.error(`\n[test] FAILED: ${failed}/${total} bộ kiểm thử thất bại.`);
    process.exit(1);
  }
  console.log(`\n[test] ALL PASS (${total}/${total} bộ kiểm thử).`);
} else {
  await runPhase1IntegrityTests();
}
