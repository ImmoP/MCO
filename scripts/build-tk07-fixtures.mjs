/**
 * Fixture + golden builder for TK-07 (repository tool, not shipped runtime).
 *
 * Writes the frozen fixture corpus under `fixtures/tk07/` and the frozen
 * reference outputs under `fixtures/tk07/expected/`. Both are committed; the
 * builder is kept so a reviewer can re-derive them and so the reproducibility
 * test can prove the corpus is a pure function of this script.
 *
 * Contract for the goldens:
 * - The session id is the frozen literal `fixture-session` and the authority is
 *   `'a'.repeat(64)`, so a reference token in a golden is a fixed byte string.
 *   The benchmark uses a real store and real references — the goldens only pin
 *   the *strategy* output shape.
 * - A fixture whose strategy declines has no golden: its expected text is the
 *   input itself, recorded as `expectedStatus: "bypass"` in the manifest.
 * - Every fixture carries `origin: mco-authored` (§9.4 decision 9.2/9.4).
 *
 * Usage: node scripts/build-tk07-fixtures.mjs
 */

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import {
  byteLengthOf,
  createCompressorRegistry,
  createCompressionCore,
  createCompressorSetA,
  deriveStoreId,
  redactForStore,
} from '@mco/core';

const root = fileURLToPath(new URL('../fixtures/tk07/', import.meta.url));
const FIXTURE_SESSION = 'fixture-session';
const FIXTURE_AUTHORITY = 'a'.repeat(64);

// --- deterministic fixture bodies ------------------------------------------

function jestRun(iterations) {
  const blocks = [];
  for (let index = 0; index < iterations; index += 1) {
    blocks.push([
      `PASS test/unit/module-${index}.test.js`,
      `  module-${index}`,
      '    ✓ handles the empty case (2 ms)',
      '    ✓ handles the populated case (1 ms)',
      '    ✓ handles the nested case (3 ms)',
      `FAIL test/unit/module-${index}-failure.test.js`,
      `  module-${index}-failure`,
      '    ✓ passes the first assertion (1 ms)',
      '    ✕ fails the second assertion (4 ms)',
      '',
      `  ● module-${index}-failure › fails the second assertion`,
      '',
      '    expect(received).toBe(expected) // Object.is equality',
      '',
      '    Expected: 42',
      '    Received: undefined',
      '',
      '      87 |   const value = await read(ref);',
      `      88 |   expect(value.code).toBe('MCO_STORE_UNKNOWN_REF');`,
      '         |                      ^',
      '      89 |   expect(value.pending).toBe(false);',
      '',
      `      at Object.<anonymous> (test/unit/module-${index}-failure.test.js:88:22)`,
      '      at processTicksAndRejections (node:internal/process/task_queues:95:5)',
    ].join('\n'));
  }
  return `> jest --runInBand\n${blocks.join('\n')}\n\nTest Suites: ${iterations} failed, ${iterations} passed, ${iterations * 2} total\nTests:       ${iterations} failed, ${iterations * 6} passed, ${iterations * 7} total\nSnapshots:   0 total\nTime:        4.128 s\nRan all test suites.\n`;
}

function vitestRun(iterations) {
  const blocks = [];
  for (let index = 0; index < iterations; index += 1) {
    blocks.push([
      ` ✓ test/unit/compressor-${index}.test.mjs (${8 + index} tests) ${20 + index}ms`,
      ` ❯ test/unit/store-${index}.test.mjs (4 tests | 1 failed) ${11 + index}ms`,
      `   × restores session-${index} through its authority ${2 + index}ms`,
      '     → expected [mco-ref:…] to resolve, got MCO_STORE_UNKNOWN_REF',
      '',
    ].join('\n'));
  }
  return [
    ` RUN  v2.1.8 C:/work/mco`,
    '',
    blocks.join('\n'),
    '⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯',
    '',
    ' FAIL  test/unit/store-0.test.mjs > restores session-0 through its authority',
    'AssertionError: expected [mco-ref:…] to resolve, got MCO_STORE_UNKNOWN_REF',
    '',
    '- Expected',
    '+ Received',
    '',
    '- "session-a"',
    '+ "session-b"',
    '',
    ' ❯ test/unit/store-0.test.mjs:142:20',
    "    140|   const store = createRedactedStore({ mode: 'apply', backend });",
    "    141|   const ref = await store.put('body', { kind: 'tool-result', sessionId: 'session-a' });",
    "    142|   const restored = await store.get({ ...ref, sessionId: 'session-b' });",
    '       |                    ^',
    '    143|   expect(restored.ok).toBe(false);',
    '',
    ' Test Files  1 failed | 4 passed (5)',
    '      Tests  1 failed | 133 passed (134)',
    '   Duration  1.42s',
  ].join('\n') + '\n';
}

function tscBuild(iterations) {
  const blocks = [];
  for (let index = 0; index < iterations; index += 1) {
    blocks.push([
      ' 25% building, 4/12 files',
      ' 50% building, 8/12 files',
      `src/module-${index}.ts:${10 + index}:7 - error TS2532: Object is possibly 'undefined'.`,
      `src/module-${index}.ts:${20 + index}:11 - error TS7006: Parameter 'entry' implicitly has an 'any' type.`,
    ].join('\n'));
  }
  return `${blocks.join('\n')}\n\nFound ${iterations * 2} errors in ${iterations} files.\n`;
}

function cargoBuild() {
  return [
    '   Compiling mco-core v0.1.0 (/work/mco/crates/mco-core)',
    'warning: unused variable: `context`',
    '  --> crates/mco-core/src/compressor.rs:42:9',
    '   |',
    '42 |     let context = load();',
    '   |         ^^^^^^^ help: if this is intentional, prefix it with an underscore: `_context`',
    '   |',
    '   = note: `#[warn(unused_variables)]` on by default',
    '',
    '   Compiling mco-cli v0.1.0 (/work/mco/crates/mco-cli)',
    'error[E0308]: mismatched types',
    '  --> crates/mco-cli/src/main.rs:88:24',
    '   |',
    '88 |     let store: Store = create_store(config);',
    '   |                        ^^^^^^^^^^^^^^^^^^^^ expected `Store`, found `Result<Store, StoreError>`',
    '   |',
    '   = note: expected struct `Store`',
    '   = note:    found enum `Result<Store, StoreError>`',
    '',
    'error: could not compile `mco-cli` (bin "mco") due to 1 previous error',
  ].join('\n') + '\n';
}

function goTest() {
  return [
    '=== RUN   TestCompressorJSONArray',
    '--- PASS: TestCompressorJSONArray (0.00s)',
    '=== RUN   TestCompressorLog',
    '--- PASS: TestCompressorLog (0.01s)',
    '=== RUN   TestCompressorDiff',
    '    diff_test.go:42: hunk header changed',
    '--- FAIL: TestCompressorDiff (0.00s)',
    '=== RUN   TestStoreRestore',
    '--- PASS: TestStoreRestore (0.02s)',
    'FAIL',
    'exit status 1',
    'FAIL\tmco/core\t0.041s',
  ].join('\n') + '\n';
}

function pytestRun(iterations) {
  const blocks = [];
  for (let index = 0; index < iterations; index += 1) {
    blocks.push([
      `tests/test_module_${index}.py::test_roundtrip PASSED`,
      `tests/test_module_${index}.py::test_restore PASSED`,
    ].join('\n'));
  }
  return [
    '============================= test session starts ==============================',
    'platform win32 -- Python 3.12.10, pytest-9.1.1',
    'collected 24 items',
    '',
    blocks.join('\n'),
    '',
    '=================================== FAILURES ===================================',
    '___________________________ test_restore ___________________________',
    '',
    '    def test_restore():',
    '>       assert store.get(ref).code == "MCO_STORE_UNKNOWN_REF"',
    'E       AssertionError: assert None == "MCO_STORE_UNKNOWN_REF"',
    '',
    'tests/test_store.py:88: AssertionError',
    '=========================== short test summary info ============================',
    'FAILED tests/test_store.py::test_restore - AssertionError: assert None == ...',
    '========================= 1 failed, 23 passed in 0.42s =========================',
  ].join('\n') + '\n';
}

function pythonTraceback() {
  return [
    'Traceback (most recent call last):',
    '  File "/work/mco/scripts/bench.py", line 118, in <module>',
    '    main()',
    '  File "/work/mco/scripts/bench.py", line 92, in main',
    '    run_fixtures(paths)',
    '  File "/work/mco/scripts/bench.py", line 61, in run_fixtures',
    '    raise RuntimeError("fixture corpus is empty")',
    'RuntimeError: fixture corpus is empty',
    '',
    'During handling of the above exception, another exception occurred:',
    '',
    'Traceback (most recent call last):',
    '  File "/work/mco/scripts/bench.py", line 121, in <module>',
    '    raise SystemExit(1)',
    'SystemExit: 1',
  ].join('\n') + '\n';
}

function npmInstall() {
  const ticks = [];
  for (let index = 1; index <= 20; index += 1) ticks.push(`  ✓ ${index}/20 packages installed`);
  return [
    'npm http fetch GET 200 https://registry.npmjs.org/typescript 42ms (cache miss)',
    'npm http fetch GET 200 https://registry.npmjs.org/esbuild 18ms (cache hit)',
    'npm http fetch GET 200 https://registry.npmjs.org/vitest 27ms (cache hit)',
    'npm timing idealTree Completed in 214ms',
    'npm WARN deprecated inflight@1.0.6: This module is not supported, and leaks memory.',
    ...ticks,
    'added 214 packages, and audited 215 packages in 6s',
    '47 packages are looking for funding',
    'found 0 vulnerabilities',
    'npm ERR! code ELIFECYCLE',
    'npm ERR! errno 1',
    'npm ERR! mco@0.0.0 test: `node --test`',
    'npm ERR! Exit status 1',
  ].join('\n') + '\n';
}

function webpackBuild() {
  const modules = [];
  for (let index = 1; index <= 18; index += 1) {
    modules.push(`  [built] ./src/module-${index}.js 1.2 KiB {main} [depth ${index}]`);
  }
  return [
    'webpack 5.94.0 compiled with 1 error in 2142 ms',
    '',
    'asset main.js 184 KiB [emitted] [minimized] (name: main)',
    'modules by path ./src/ 42.1 KiB',
    ...modules,
    '',
    'ERROR in ./src/index.js 14:9-27',
    "Module not found: Error: Can't resolve './missing.js' in '/work/mco/src'",
    ' @ ./src/index.js 14:9-27',
    ' @ ./entry.js 1:0-28',
  ].join('\n') + '\n';
}

function dotnetBuild() {
  const blocks = [];
  for (let index = 0; index < 10; index += 1) {
    blocks.push(`  Mco.Core -> /work/mco/bin/Debug/net8.0/Mco.Core.dll`);
  }
  return [
    "  Determining projects to restore...",
    ...blocks,
    '  Mco.Core -> /work/mco/bin/Debug/net8.0/Mco.Core.dll',
    '',
    '/work/mco/src/Compression/Dispatcher.cs(120,17): error CS0246: The type or namespace name \'ICompressor\' could not be found (are you missing a using directive or an assembly reference?)',
    '',
    'Build FAILED.',
    '    0 Warning(s)',
    '    1 Error(s)',
    '',
    'Time Elapsed 00:00:02.41',
  ].join('\n') + '\n';
}

function gitLog() {
  return [
    'commit 15a4d176df22350ff0b97c322784df68c1529d57 (HEAD -> feat/tk-06-core-dispatcher)',
    'Author: Example Author <immo@example.invalid>',
    'Date:   Tue Nov 11 19:40:12 2026 +0100',
    '',
    '    docs(tk-06): record the protectedHits input bound',
    '',
    'commit 0a88bd3f6b0e1c7d9a2f4e5c8b7a6d3e2f1c0b9a',
    'Author: Example Author <immo@example.invalid>',
    'Date:   Tue Nov 11 19:12:44 2026 +0100',
    '',
    '    fix(core): bound protectedHits input work before traversal',
    '',
    ' src/compression/orchestration.js | 42 ++++++++++++++++++++++-------',
    ' 1 file changed, 30 insertions(+), 12 deletions(-)',
  ].join('\n') + '\n';
}

function gradleBuild() {
  const blocks = [];
  for (let index = 1; index <= 14; index += 1) {
    blocks.push(`> Task :module-${index}:compileJava`);
    blocks.push('');
  }
  return [
    '> Task :compileJava',
    ...blocks,
    '> Task :test',
    '',
    'CompressorTest > jsonArrayRoundTrip FAILED',
    '    java.lang.AssertionError: expected:<12> but was:<13>',
    '        at org.junit.Assert.fail(Assert.java:89)',
    '        at org.junit.Assert.failNotEquals(Assert.java:835)',
    '        at org.junit.Assert.assertEquals(Assert.java:120)',
    '',
    '14 actionable tasks: 13 executed, 1 up-to-date',
    '',
    'BUILD FAILED in 3s',
  ].join('\n') + '\n';
}

function crlfMixed() {
  return [
    '> app@1.0.0 build',
    '  ✓ bundled module a',
    '  ✓ bundled module b',
    '  ✓ bundled module c',
    'error: cannot resolve "./missing.js" from "src/index.js"',
    '    at Object.<anonymous> (src/index.js:14:9)',
    '  ✓ wrote 3 assets',
    '  ✓ wrote 4 assets',
    '  ✓ wrote 5 assets',
  ].join('\r\n') + '\r\n';
}

function bigJsonArray(iterations) {
  const rows = [];
  for (let index = 0; index < iterations; index += 1) {
    rows.push({
      id: 1000 + index,
      login: `user-${index}`,
      active: index % 3 !== 0,
      score: Number((index * 1.25).toFixed(2)),
      role: index % 2 === 0 ? 'maintainer' : 'contributor',
      createdAt: '2026-11-10T18:45:39Z',
    });
  }
  return JSON.stringify(rows, null, 2) + '\n';
}

function gitDiffMultiFile() {
  const hunk = [];
  for (let index = 0; index < 24; index += 1) {
    hunk.push(` context line ${index} of the surrounding function`);
  }
  hunk.splice(12, 0, '-const oldValue = compute(input);', '+const newValue = compute(input, options);');
  return [
    'diff --git a/src/compression/dispatcher.js b/src/compression/dispatcher.js',
    'index 3f2a1b4..9c8d7e6 100644',
    '--- a/src/compression/dispatcher.js',
    '+++ b/src/compression/dispatcher.js',
    '@@ -118,15 +118,16 @@ export function createDispatcher({ registry, minimumConfidence }) {',
    '   const candidates = [];',
    '   for (const strategy of registry.strategies) {',
    '     let confidence;',
    '     try {',
    '       confidence = strategy.detect(text);',
    '     } catch {',
    '-      continue;',
    '+      diagnostics.push(compressionDiagnostic("MCO_COMPRESS_DETECT_THREW"));',
    '+      continue;',
    '     }',
    '     candidates.push({ strategy, confidence });',
    '   }',
    '   return candidates;',
    ' }',
    'diff --git a/src/store/seam.js b/src/store/seam.js',
    'index 1a2b3c4..5d6e7f8 100644',
    '--- a/src/store/seam.js',
    '+++ b/src/store/seam.js',
    '@@ -396,26 +396,28 @@ function put(content, meta) {',
    ...hunk,
    'diff --git a/test/dispatcher.test.mjs b/test/dispatcher.test.mjs',
    'index 7c8d9e0..1f2a3b4 100644',
    '--- a/test/dispatcher.test.mjs',
    '+++ b/test/dispatcher.test.mjs',
    '@@ -42,4 +42,5 @@',
    '   assert.equal(dispatch.selected.id, "fixture-a");',
    '   assert.equal(dispatch.candidates.length, 2);',
    '+  assert.equal(dispatch.diagnostics.length, 0);',
    ' });',
  ].join('\n') + '\n';
}

function gitDiffRenames() {
  return [
    'diff --git a/docs/old-name.md b/docs/new-name.md',
    'similarity index 88%',
    'rename from docs/old-name.md',
    'rename to docs/new-name.md',
    'index 1111111..2222222 100644',
    '--- a/docs/old-name.md',
    '+++ b/docs/new-name.md',
    '@@ -1,8 +1,9 @@',
    ' # Title',
    ' ',
    ' Some prose that stays.',
    ' ',
    ' More prose.',
    ' ',
    '+A new paragraph.',
    ' ',
    ' Closing prose.',
  ].join('\n') + '\n';
}

function gitDiffBinary() {
  return [
    'diff --git a/assets/logo.png b/assets/logo.png',
    'index 1111111..2222222 100644',
    'Binary files a/assets/logo.png and b/assets/logo.png differ',
    'diff --git a/src/index.js b/src/index.js',
    'index 3333333..4444444 100644',
    '--- a/src/index.js',
    '+++ b/src/index.js',
    '@@ -1,7 +1,7 @@',
    ' const a = 1;',
    ' const b = 2;',
    ' const c = 3;',
    '-const d = 4;',
    '+const d = 5;',
    ' const e = 6;',
    ' const f = 7;',
  ].join('\n') + '\n';
}

function gitDiffNewFile() {
  return [
    'diff --git a/docs/new.md b/docs/new.md',
    'new file mode 100644',
    'index 0000000..5555555',
    '--- /dev/null',
    '+++ b/docs/new.md',
    '@@ -0,0 +1,4 @@',
    '+# New document',
    '+',
    '+First paragraph.',
    '+Second paragraph.',
  ].join('\n') + '\n';
}

function gitDiffCrlf() {
  const lines = [
    'diff --git a/win.txt b/win.txt',
    'index 1111111..2222222 100644',
    '--- a/win.txt',
    '+++ b/win.txt',
    '@@ -1,8 +1,8 @@',
    ' alpha',
    ' beta',
    ' gamma',
    '-old line',
    '+new line',
    ' delta',
    ' epsilon',
    ' zeta',
  ];
  return lines.join('\r\n') + '\r\n';
}

function gitDiffNoContext() {
  return [
    'diff --git a/a.js b/a.js',
    'index 1111111..2222222 100644',
    '--- a/a.js',
    '+++ b/a.js',
    '@@ -1 +1 @@',
    '-const answer = 41;',
    '+const answer = 42;',
  ].join('\n') + '\n';
}

/** A single-line text: below every strategy's floor. */
const tooSmall = 'ok\n';

/** Prose: a README paragraph, no log/diff/JSON shape. */
function prose() {
  return [
    '# MCO — Manifest Context Optimizer',
    '',
    'MCO is a provider-independent context optimisation engine for AI coding',
    'agents. It compresses tool outputs before they reach an LLM, keeps the',
    'originals retrievable, and must not measurably degrade task quality.',
    '',
    'The MVP covers a deterministic, purely local compression core, two agent',
    'adapters, a backend-neutral original store, an offline measurement',
    'substrate, a JSONC configuration and a native CI matrix.',
  ].join('\n') + '\n';
}


/** A long `npm test` run: many passing suites, one failure at the end. */
function jestLongRun() {
  const suites = [];
  for (let index = 0; index < 18; index += 1) {
    suites.push([
      `PASS test/unit/module-${index}.test.mjs`,
      `  module ${index}`,
      '    ✓ handles an empty input (2 ms)',
      '    ✓ handles a populated input (1 ms)',
      '    ✓ handles a nested input (2 ms)',
      '    ✓ handles a unicode input (1 ms)',
    ].join('\n'));
  }
  return [
    '> mco@0.0.0 test',
    '> node --test',
    '',
    ...suites,
    'FAIL test/unit/store.test.mjs',
    '  store',
    '    ✕ refuses a foreign session (4 ms)',
    '',
    '  ● store › refuses a foreign session',
    '',
    '    expect(received).toBe(expected)',
    '',
    '      at Object.<anonymous> (test/unit/store.test.mjs:88:22)',
    '',
    'Tests: 1 failed, 72 passed, 73 total',
    'Time:  3.412 s',
  ].join('\n') + '\n';
}

/** A webpack/esbuild dev-server log: long module list, one build error. */
function webpackDevServer() {
  const modules = [];
  for (let index = 1; index <= 40; index += 1) {
    modules.push(`  [built] ./src/feature-${index}.js 2.4 KiB {main} [depth ${index % 7}]`);
  }
  return [
    'webpack 5.94.0 compiled with 1 error in 1842 ms',
    '',
    'asset main.js 812 KiB [emitted] [minimized] (name: main)',
    'orphan modules 412 KiB [orphan] 120 modules',
    ...modules,
    '',
    'ERROR in ./src/index.js 14:9-27',
    "Module not found: Error: Can't resolve './missing.js' in '/work/mco/src'",
    ' @ ./src/index.js 14:9-27',
  ].join('\n') + '\n';
}

/** A Gradle build: repeated task lines interleaved with blank lines. */
function gradleLongBuild() {
  const blocks = [];
  for (let index = 1; index <= 24; index += 1) {
    blocks.push(`> Task :feature-${index}:compileJava`);
    blocks.push('');
  }
  return [
    '> Task :compileJava',
    '',
    ...blocks,
    '> Task :test',
    '',
    'CompressorTest > diffHunksSurvive FAILED',
    '    java.lang.AssertionError: hunk header changed',
    '        at org.junit.Assert.fail(Assert.java:89)',
    '',
    '24 actionable tasks: 24 executed',
    '',
    'BUILD FAILED in 5s',
  ].join('\n') + '\n';
}

/** A docker build: layer chatter with one failing step. */
function dockerBuild() {
  const layers = [];
  for (let index = 1; index <= 30; index += 1) {
    layers.push(`#${index} [builder ${index}/30] RUN npm run build:part-${index}`);
  }
  return [
    '#1 [internal] load build definition from Dockerfile',
    '#2 [internal] load metadata for docker.io/library/node:22-alpine',
    '#3 [builder 1/30] FROM docker.io/library/node:22-alpine',
    '#4 [builder 2/30] WORKDIR /app',
    ...layers,
    '#31 [builder 31/30] RUN npm run build',
    '#31 0.412 > mco@0.0.0 build',
    '#31 0.913 Error: Cannot find module "./missing.js"',
    '#31 0.913     at Object.<anonymous> (/app/src/index.js:14:9)',
    '#31 ERROR: process "/bin/sh -c npm run build" did not complete successfully: exit code: 1',
    '------',
    ' > [builder 31/30] RUN npm run build:',
    '------',
    'Dockerfile:24',
    'ERROR: failed to solve: process "/bin/sh -c npm run build" did not complete successfully: exit code: 1',
  ].join('\n') + '\n';
}

/** A CI log with timestamps and repeated progress lines. */
function ciPipeline() {
  const steps = [];
  for (let index = 1; index <= 12; index += 1) {
    steps.push(`2026-11-11T09:41:${String(index).padStart(2, '0')}.102Z  ✓ step ${index}/12 finished`);
  }
  return [
    '2026-11-11T09:41:00.001Z  ##[section]Starting: npm ci',
    '2026-11-11T09:41:00.120Z  npm notice New minor version of npm available',
    '2026-11-11T09:41:00.320Z  added 214 packages in 6s',
    ...steps,
    '2026-11-11T09:41:12.900Z  ##[error]Process completed with exit code 1.',
    '2026-11-11T09:41:12.901Z  FAIL src/compression.test.mjs',
    '2026-11-11T09:41:12.902Z  AssertionError: expected 4 to equal 5',
  ].join('\n') + '\n';
}

/** A JSON array of log records: 60 rows, identical schema. */
function jsonLogRecords() {
  const rows = [];
  for (let index = 0; index < 60; index += 1) {
    rows.push({
      ts: `2026-11-11T09:41:${String(index % 60).padStart(2, '0')}.000Z`,
      level: index % 10 === 0 ? 'error' : 'info',
      service: 'mco-core',
      message: index % 10 === 0 ? `failed to persist original ${index}` : `processed tool result ${index}`,
      durationMs: (index * 3) % 97,
    });
  }
  return JSON.stringify(rows, null, 2) + '\n';
}

/** A large diff: five files, each with wide context. */
function gitDiffLarge() {
  const files = [];
  for (let index = 0; index < 5; index += 1) {
    const context = [];
    for (let line = 0; line < 18; line += 1) context.push(` context ${line} in module ${index}`);
    context.splice(9, 0, `-const value${index} = oldCall(input);`, `+const value${index} = newCall(input, opts);`);
    files.push([
      `diff --git a/src/module-${index}.js b/src/module-${index}.js`,
      `index 000${index}000..111${index}111 100644`,
      `--- a/src/module-${index}.js`,
      `+++ b/src/module-${index}.js`,
      `@@ -${10 + index},20 +${10 + index},21 @@ function run${index}() {`,
      ...context,
      ` }`,
    ].join('\n'));
  }
  return files.join('\n') + '\n';
}


/** A canonical pretty array whose strings carry every escape family. */
function escapesFixture() {
  const rows = [
    { a: 'line\nbreak', b: 'quote"inside', c: 'slash\\here' },
    { a: 'tab\there', b: 'quote"inside', c: 'slash\\here' },
  ];
  return JSON.stringify(rows, null, 2) + '\n';
}

/** A canonical pretty array with duplicate keys (built as text, not an object). */
function duplicateKeysFixture() {
  return [
    '[',
    '  {',
    '    "id": 1,',
    '    "id": 2,',
    '    "v": 1',
    '  },',
    '  {',
    '    "id": 3,',
    '    "id": 4,',
    '    "v": 2',
    '  }',
    ']',
    '',
  ].join('\n');
}

// --- fixture definition table ---------------------------------------------

const fixtures = [
  // log/build — one fixture group per output family
  { path: 'log-build/01-jest-failures.txt', group: 'log-build', hint: 'bash', body: jestRun(6), note: 'jest run with failure blocks and stacktraces' },
  { path: 'log-build/02-vitest-stacktrace.txt', group: 'log-build', hint: 'bash', body: vitestRun(4), note: 'vitest run with diff-style failure output' },
  { path: 'log-build/03-tsc-progress.txt', group: 'log-build', hint: 'bash', body: tscBuild(8), note: 'tsc output with progress lines and diagnostics' },
  { path: 'log-build/04-cargo-build.txt', group: 'log-build', hint: 'bash', body: cargoBuild(), note: 'cargo build with one hard error and warnings' },
  { path: 'log-build/05-go-test.txt', group: 'log-build', hint: 'bash', body: goTest(), note: 'go test output with a failing test' },
  { path: 'log-build/06-pytest.txt', group: 'log-build', hint: 'bash', body: pytestRun(10), note: 'pytest run with a failure summary' },
  { path: 'log-build/07-python-traceback.txt', group: 'log-build', hint: 'bash', body: pythonTraceback(), note: 'chained python tracebacks' },
  { path: 'log-build/08-npm-install.txt', group: 'log-build', hint: 'bash', body: npmInstall(), note: 'npm install chatter with progress ticks and a failure' },
  { path: 'log-build/09-webpack-build.txt', group: 'log-build', hint: 'bash', body: webpackBuild(), note: 'webpack build with an emitted module list' },
  { path: 'log-build/10-dotnet-build.txt', group: 'log-build', hint: 'bash', body: dotnetBuild(), note: 'dotnet build with repeated project lines' },
  { path: 'log-build/11-git-log.txt', group: 'log-build', hint: 'bash', body: gitLog(), note: 'git log with commit ids that must survive' },
  { path: 'log-build/12-gradle-build.txt', group: 'log-build', hint: 'bash', body: gradleBuild(), note: 'gradle build with repeated task lines' },
  { path: 'log-build/13-crlf-mixed.txt', group: 'log-build', hint: 'bash', body: crlfMixed(), note: 'CRLF log with an error and a frame path' },
  { path: 'log-build/14-jest-long-run.txt', group: 'log-build', hint: 'bash', body: jestLongRun(), note: 'long passing run with one failure at the end' },
  { path: 'log-build/15-webpack-devserver.txt', group: 'log-build', hint: 'bash', body: webpackDevServer(), note: 'wide module list, one build error' },
  { path: 'log-build/16-gradle-long.txt', group: 'log-build', hint: 'bash', body: gradleLongBuild(), note: 'repeated gradle task lines and blanks' },
  { path: 'log-build/17-docker-build.txt', group: 'log-build', hint: 'bash', body: dockerBuild(), note: 'docker layer chatter with a failing step' },
  { path: 'log-build/18-ci-pipeline.txt', group: 'log-build', hint: 'bash', body: ciPipeline(), note: 'CI log with timestamps and progress ticks' },
  // json-array
  { path: 'json-array/01-api-list.json', group: 'json-array', hint: 'read', body: bigJsonArray(8), note: 'pretty-printed list endpoint payload' },
  { path: 'json-array/02-compact.json', group: 'json-array', hint: 'read', body: '[{"id":1,"ratio":1.0,"exponent":1e3,"negative":-0},{"id":2,"ratio":2.50,"exponent":2e3,"negative":-1}]', note: 'compact array with unusual number spelling' },
  { path: 'json-array/03-mixed-layout.json', group: 'json-array', hint: 'read', body: '[\n  {"id": 1, "name": "a"},\n  {"id": 2,\n   "name": "b"}\n]\n', note: 'non-uniform layout: must bypass' },
  { path: 'json-array/04-unicode.json', group: 'json-array', hint: 'read', body: JSON.stringify([{ name: 'Zürich', emoji: '😀', note: 'café' }, { name: 'Zürich', emoji: '😀', note: 'café' }, { name: '東京', emoji: '🎌', note: 'café' }], null, 2) + '\n', note: 'non-ASCII values, identical layout' },
  { path: 'json-array/05-escapes.json', group: 'json-array', hint: 'read', body: escapesFixture(), note: 'escape sequences kept byte-exactly' },
  { path: 'json-array/06-duplicate-keys.json', group: 'json-array', hint: 'read', body: duplicateKeysFixture(), note: 'duplicate keys and key order preserved' },
  { path: 'json-array/07-empty-array.json', group: 'json-array', hint: 'read', body: '[]\n', note: 'empty array: must bypass' },
  { path: 'json-array/08-nested.json', group: 'json-array', hint: 'read', body: '[{"id":1,"tags":["a","b"]},{"id":2,"tags":["c"]}]', note: 'nested values: must bypass' },
  { path: 'json-array/09-single-element.json', group: 'json-array', hint: 'read', body: '[\n  {\n    "id": 1,\n    "name": "only"\n  }\n]\n', note: 'single element: no schema repetition, must bypass' },
  { path: 'json-array/10-log-records.json', group: 'json-array', hint: 'read', body: jsonLogRecords(), note: '60 uniform log records' },
  // diff
  { path: 'diff/01-multi-file.diff', group: 'diff', hint: 'bash', body: gitDiffMultiFile(), note: 'three files, one large-context hunk' },
  { path: 'diff/02-single-hunk.diff', group: 'diff', hint: 'bash', body: 'diff --git a/README.md b/README.md\nindex aaa1111..bbb2222 100644\n--- a/README.md\n+++ b/README.md\n@@ -1,3 +1,4 @@\n # MCO\n+Manifest Context Optimizer.\n \n See docs/.\n', note: 'small diff: no elidable context' },
  { path: 'diff/03-crlf.diff', group: 'diff', hint: 'bash', body: gitDiffCrlf(), note: 'CRLF diff; terminators must survive' },
  { path: 'diff/04-rename.diff', group: 'diff', hint: 'bash', body: gitDiffRenames(), note: 'rename metadata and one added line' },
  { path: 'diff/05-binary.diff', group: 'diff', hint: 'bash', body: gitDiffBinary(), note: 'binary file section plus a text hunk' },
  { path: 'diff/06-new-file.diff', group: 'diff', hint: 'bash', body: gitDiffNewFile(), note: 'new file: only additions' },
  { path: 'diff/07-no-context.diff', group: 'diff', hint: 'bash', body: gitDiffNoContext(), note: 'single-line hunk with no context' },
  { path: 'diff/08-large.diff', group: 'diff', hint: 'bash', body: gitDiffLarge(), note: 'five files with wide context' },
  // protected / negative group
  { path: 'protected/01-prose.txt', group: 'protected', hint: 'read', body: prose(), note: 'prose: no strategy may claim it' },
  { path: 'protected/02-too-small.txt', group: 'protected', hint: 'bash', body: tooSmall, note: 'below the minimum size' },
  { path: 'protected/03-secret-in-log.txt', group: 'protected', hint: 'bash', body: 'PASS build\n  ✓ step one\n  ✓ step two\nexport OPENAI_API_KEY=sk-abcdefghijklmnop0123456789\n  ✓ step three\n  ✓ step four\n', note: 'secret: the core guard must bypass' },
  { path: 'protected/04-stacktrace-only.txt', group: 'protected', hint: 'bash', body: pythonTraceback(), note: 'stacktrace alone: every frame line must survive' },
  { path: 'protected/05-commit-ids.txt', group: 'protected', hint: 'bash', body: gitLog(), note: 'commit ids and paths must survive verbatim' },
  { path: 'protected/06-instructions.txt', group: 'protected', hint: 'read', body: '## Rules\n\n- Never print secrets.\n- Always run the tests.\n- Keep paths exact.\n', note: 'role-based protection is a caller signal, tested separately' },
  { path: 'protected/07-repo-relative-paths.txt', group: 'protected', hint: 'bash', body: 'PASS src/a.test.js\n  ✓ ok one\n  ✓ ok two\n  ✓ ok three\nFAIL src/deep/nested/b.test.js\n  ✖ broke at src/deep/nested/b.test.js:88:14\n', note: 'nested paths and file:line references' },
  { path: 'protected/08-call-ids.txt', group: 'protected', hint: 'bash', body: 'PASS suite\n  ✓ one\n  ✓ two\n  ✓ three\n[debug] tool_call_id=call_mco_stable_0001 finished\n', note: 'tool-call correlation id' },
];

// --- golden generation -----------------------------------------------------

/**
 * A **deterministic** persistence gate for golden generation.
 *
 * It applies the production redactor (`redactForStore`) exactly as the store
 * seam does before a write, derives the content id with the store's own
 * `deriveStoreId`, and issues an opaque authority that is a pure function of
 * that id. The authority is opaque by contract (§5.3), so substituting a
 * derivable one changes nothing a caller may observe — but it makes the golden
 * token a fixed byte string, which is what a byte-parity gate needs.
 *
 * The real seam is exercised separately, in the integration tests and in the
 * benchmark, where the authority is genuinely store-issued.
 */
function deterministicGate() {
  return {
    async persist({ text, sessionId, kind }) {
      const redacted = redactForStore(text);
      const persistedText = typeof redacted === 'string'
        ? redacted
        : new TextDecoder().decode(redacted);
      const id = deriveStoreId(persistedText);
      const authority = createHash('sha256')
        .update(`mco:fixture-authority:v1\u0000${id}`)
        .digest('hex');
      return {
        ok: true,
        ref: {
          id,
          kind: kind ?? 'tool-result',
          sizeBytes: byteLengthOf(persistedText),
          sessionId,
          authority,
        },
        persistedText,
      };
    },
  };
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

await rm(root, { recursive: true, force: true });
await mkdir(root, { recursive: true });

const manifest = { fixtures: [] };

for (const fixture of fixtures) {
  const target = nodePath.join(root, fixture.path);
  await mkdir(nodePath.dirname(target), { recursive: true });
  const bytes = Buffer.from(fixture.body, 'utf8');
  await writeFile(target, bytes);

  const entry = {
    path: fixture.path,
    group: fixture.group,
    toolHint: fixture.hint,
    origin: 'mco-authored',
    note: fixture.note,
    inputBytes: bytes.byteLength,
    inputSha256: sha256(bytes),
  };

  // Generate the golden through the real orchestration, so the expected output
  // is exactly what a caller receives — not a hand-written imitation.
  const gate = deterministicGate();
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply', minimumConfidence: 0.5 },
    persistence: gate,
  });
  const result = await core.compress(fixture.body, {
    sessionId: FIXTURE_SESSION,
    toolHint: fixture.hint,
    kind: 'tool-result',
    toolName: 'bash',
    toolCallId: 'call_mco_fixture_0001',
  });

  if (result.status === 'compressed') {
    const expectedPath = `expected/${fixture.path}`;
    const expectedTarget = nodePath.join(root, expectedPath);
    await mkdir(nodePath.dirname(expectedTarget), { recursive: true });
    const expectedBytes = Buffer.from(result.text, 'utf8');
    await writeFile(expectedTarget, expectedBytes);
    entry.expectedStatus = 'compressed';
    entry.strategyId = result.strategyId;
    entry.reversibility = result.reversibility;
    entry.expectedPath = expectedPath;
    entry.expectedBytes = expectedBytes.byteLength;
    entry.expectedSha256 = sha256(expectedBytes);
    entry.protectedHits = [...result.protectedHits];
    entry.storeRefId = result.storeRef?.id;
  } else {
    entry.expectedStatus = 'bypass';
    entry.bypassReason = result.reason;
    entry.expectedPath = fixture.path;
  }
  manifest.fixtures.push(entry);
}

// The manifest records the policy it was generated under, so a later run can
// prove it used the same settings.
const policy = {
  mode: 'apply',
  minimumConfidence: 0.5,
  allowedReversibility: ['L', 'R'],
  compressorIds: null,
  minBytes: 0,
  protectedPatterns: [],
  sessionId: FIXTURE_SESSION,
  authority: FIXTURE_AUTHORITY,
};
const document = {
  fixtureSetVersion: 'tk07-setA-v1',
  generatedBy: 'scripts/build-tk07-fixtures.mjs',
  policy,
  strategies: [
    { id: 'json-array', reversibility: 'L' },
    { id: 'diff', reversibility: 'R' },
    { id: 'log', reversibility: 'R' },
  ],
  fixtures: manifest.fixtures,
};
await writeFile(nodePath.join(root, 'manifest.json'), `${JSON.stringify(document, null, 2)}\n`, 'utf8');

const compressed = manifest.fixtures.filter((entry) => entry.expectedStatus === 'compressed').length;
console.log(`wrote ${manifest.fixtures.length} fixtures (${compressed} compressed, ${manifest.fixtures.length - compressed} bypass) under ${root}`);
