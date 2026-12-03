/**
 * TK-14 — the task suite, the A/B arms, the quality gates and the
 * aggregation.
 *
 * Sources: Issue #27, `docs/spec/mco-mvp-spec.md §10.5` (task set, arms,
 * gates, aggregation), `§10.6` (prefix hash), `§10.7` (error classes),
 * `§10.8` (artefacts), `§10.9` (what may not be claimed).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import {
  BENCH_SUGGESTIONS,
  ERROR_CLASSES,
  FIXING_HARBOUR,
  aggregateArms,
  buildAdmissibilityMatrix,
  buildReport,
  classifyRun,
  commonPrefixHash,
  exitCodeFor,
  markdown,
  prefixHash,
  runBaselineNoMco,
  runBenchmark,
  splitOriginLine,
  transformationBoundary,
  validateHarbour,
  writeArtefacts,
} from '../../../scripts/bench-tk14.mjs';
import { loadTokenizer } from '../../../scripts/bench-tk07.mjs';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const fixtureRoot = nodePath.join(repoRoot, 'fixtures', 'tk14');

const tokenizer = await loadTokenizer(undefined);

/* ===================================================================== *
 * The task set (§10.5.1).
 * ===================================================================== */

test('every fixture file carries an origin line, and the fixture hash covers the files', async () => {
  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  assert.match(manifest.taskSuiteVersion, /^\d+\.\d+\.\d+$/);
  assert.match(manifest.fixtureHash, /^[0-9a-f]{64}$/);
  for (const file of manifest.files) {
    const content = await readFile(nodePath.join(fixtureRoot, file.path), 'utf8');
    assert.match(content, /^# origin: \S/m, `${file.path} must carry an origin line`);
  }
  // The secret fixture is a **mandatory** part of the set (§10.8.3).
  assert.notEqual(
    manifest.files.find((file) => file.path.includes('secret')),
    undefined,
    'the benchmark set must contain a secret fixture',
  );
});

test('a fixture without an origin line blocks the run', async () => {
  // A **real** fixture file which carries no origin line. The run has to
  // refuse it — §10.5.1: "a file without an origin line blocks the run".
  const root = nodePath.join(repoRoot, '.tmp-tk14-no-origin');
  const { mkdir, writeFile, rm } = await import('node:fs/promises');
  await mkdir(root, { recursive: true });
  try {
    await writeFile(nodePath.join(root, 'no-origin.txt'), 'src/a.ts:1:hello\n', 'utf8');
    await assert.rejects(
      () => runBenchmark({
        root,
        n: 1,
        tokenizer,
        entries: [{ path: 'no-origin.txt', group: 'x', toolHint: 'read' }],
      }),
      /origin line blocks the run/,
    );
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test('the origin line is metadata and is not part of the payload', () => {
  const withOrigin = '# origin: mco-authored\nsrc/a.ts:1:x\n';
  const split = splitOriginLine(withOrigin);
  assert.equal(split.origin, 'mco-authored');
  assert.equal(split.payload, 'src/a.ts:1:x\n');
  // A file **without** an origin line has no origin and is blocked later.
  assert.equal(splitOriginLine('src/a.ts:1:x\n').origin, null);
  // An origin line in the middle of a payload is part of that payload.
  const middle = 'src/a.ts:1:x\n# origin: mco-authored\nsrc/b.ts:2:y\n';
  assert.equal(splitOriginLine(middle).payload, middle);
});

/* ===================================================================== *
 * The arms (§10.5.2).
 * ===================================================================== */

test('there are exactly two arms, and the third run is a C8 assert only', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const arms = new Set(result.runs.map((run) => run.arm));
  assert.deepEqual([...arms].sort(), ['baseline', 'compressed']);
  // The `baseline-no-mco` run produces no arm statistic.
  assert.ok(result.c8Asserts.length > 0);
  for (const assert_ of result.c8Asserts) {
    assert.equal(assert_.isMeasurementArm, false);
    assert.equal(assert_.byteIdentical, true);
  }
  const aggregatedTasks = new Set(result.aggregation.tasks.map((task) => task.task));
  for (const assert_ of result.c8Asserts) {
    assert.equal(aggregatedTasks.has(assert_.task), true,
      'the C8 assert shares the task, but it contributes no statistic of its own');
  }
});

test('arm A persists nothing and arm B persists exactly one original', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  for (const run of result.runs) {
    if (run.arm === 'baseline') {
      assert.equal(run.persistedOriginals, 0, 'the bypass arm must leave the store empty');
    }
  }
  // Arm B holds exactly one original unless the run never reached the
  // persistence gate at all.
  for (const run of result.runs.filter((entry) => entry.arm === 'compressed')) {
    if (run.status === 'compressed') {
      assert.equal(run.persistedOriginals, 1, 'the compressed arm must hold exactly one original');
    }
  }
});

test('the baseline-no-mco run is an assert and produces no statistic', () => {
  const result = runBaselineNoMco('some text');
  assert.equal(result.label, 'baseline-no-mco');
  assert.equal(result.isMeasurementArm, false);
  assert.equal(result.byteIdentical, true);
});

/* ===================================================================== *
 * The fixing and validation harbours (§10.5.3).
 * ===================================================================== */

test('a controlled run agrees with the fixing harbour', () => {
  const run = {
    response: {
      requested_model: FIXING_HARBOUR.requested_model,
      resolved_model: FIXING_HARBOUR.requested_model,
      provider: FIXING_HARBOUR.provider,
      routing_tier: FIXING_HARBOUR.routing_tier,
      fallback_index: FIXING_HARBOUR.fallback_index,
      stream: FIXING_HARBOUR.stream,
    },
  };
  assert.equal(validateHarbour(run).controlled, true);
});

test('a route drift is detected and names the drifted variable', () => {
  const run = {
    response: {
      requested_model: FIXING_HARBOUR.requested_model,
      resolved_model: 'another-model',
      provider: FIXING_HARBOUR.provider,
      routing_tier: FIXING_HARBOUR.routing_tier,
      fallback_index: FIXING_HARBOUR.fallback_index,
      stream: FIXING_HARBOUR.stream,
    },
  };
  const harbour = validateHarbour(run);
  assert.equal(harbour.controlled, false);
  assert.ok(harbour.drift.includes('model'));
});

test('the prefix hash covers the tools, the system prompt and the messages', () => {
  const request = {
    tools: [{ name: 'bash' }],
    system: 'system',
    messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'u' }],
  };
  const changed = { ...request, messages: [...request.messages, { role: 'tool', content: 't' }] };
  assert.notEqual(prefixHash(request), prefixHash(changed));
});

test('the common prefix hash is the same for both arms, and the boundary is the tool result', () => {
  const base = {
    tools: [{ name: 'bash' }],
    system: 'system',
    messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'u' }],
  };
  const armA = { ...base, messages: [...base.messages, { role: 'tool', content: 'original' }] };
  const armB = { ...base, messages: [...base.messages, { role: 'tool', content: 'compressed' }] };
  // The common prefix is the part **up to** the transformation boundary.
  assert.equal(commonPrefixHash(armA), commonPrefixHash(armB));
  assert.equal(transformationBoundary(armA), 2);
  assert.notEqual(prefixHash(armA), prefixHash(armB));
});

/* ===================================================================== *
 * The quality gates (§10.5.4).
 * ===================================================================== */

test('the quality half passes to 100 % over the whole task set', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  assert.equal(result.aggregation.qualityPassRate, 1,
    'the quality half must pass to 100 %; a lower rate unqualifies the arm');
});

test('the secret fixture produces neither a false failure nor a false success', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const secretRuns = result.runs.filter((run) => run.task.includes('secret'));
  assert.ok(secretRuns.length > 0, 'the secret fixture must be part of the set');
  for (const run of secretRuns) {
    // The content is refused by the guard: the secret never reaches a
    // compressor, and the run is **valid** — it is a correct refusal, not
    // a measurement error.
    assert.equal(run.errorClass.class, ERROR_CLASSES.VALID);
    assert.equal(run.quality === null || run.quality.pass === true, true);
  }
  // The secret never appears in a compressed output.
  for (const run of result.runs) {
    if (run.status === 'compressed') {
      assert.equal(run.outputText.includes('sk-live-TK14FIXTURE'), false,
        'a secret must never reach a compressed output');
    }
  }
});

/* ===================================================================== *
 * The aggregation (§10.5.5).
 * ===================================================================== */

test('the aggregation sums the medians and never averages over the tasks', () => {
  const runs = [
    { task: 'a', group: 'g', arm: 'baseline', tokens: { input: 100, output: 100 }, quality: null },
    { task: 'a', group: 'g', arm: 'compressed', tokens: { input: 100, output: 60 }, quality: { pass: true } },
    { task: 'b', group: 'g', arm: 'baseline', tokens: { input: 100, output: 100 }, quality: null },
    { task: 'b', group: 'g', arm: 'compressed', tokens: { input: 100, output: 80 }, quality: { pass: true } },
  ];
  const aggregation = aggregateArms(runs);
  assert.equal(aggregation.tokenDeltaTotal, 60, 'the sum of the medians');
  assert.equal(aggregation.tokenInputTotal, 200);
  assert.equal(aggregation.tokenOutputTotal, 140);
  assert.equal(aggregation.tokenReductionRatio, 0.3);
  assert.equal(aggregation.metric, 'tokens');
});

test('the sign rule blocks the arm statement when a task consumes more', () => {
  const runs = [
    { task: 'a', group: 'g', arm: 'baseline', tokens: { input: 100, output: 100 }, quality: null },
    { task: 'a', group: 'g', arm: 'compressed', tokens: { input: 100, output: 60 }, quality: { pass: true } },
    { task: 'b', group: 'g', arm: 'baseline', tokens: { input: 100, output: 100 }, quality: null },
    { task: 'b', group: 'g', arm: 'compressed', tokens: { input: 100, output: 140 }, quality: { pass: true } },
  ];
  const aggregation = aggregateArms(runs);
  assert.equal(aggregation.regressingTasks, 1);
  assert.deepEqual(aggregation.regressingTaskNames, ['b']);
  assert.equal(aggregation.signRule.reportable, false,
    'a task which consumed more blocks the arm statement');
});

test('the sign rule also blocks the arm statement when the quality half is below 100 %', () => {
  const runs = [
    { task: 'a', group: 'g', arm: 'baseline', tokens: { input: 100, output: 100 }, quality: null },
    { task: 'a', group: 'g', arm: 'compressed', tokens: { input: 100, output: 60 }, quality: { pass: false } },
  ];
  const aggregation = aggregateArms(runs);
  assert.equal(aggregation.qualityPassRate, 0);
  assert.equal(aggregation.signRule.reportable, false);
});

test('the suggestions are marked as suggestions and recorded', () => {
  assert.equal(BENCH_SUGGESTIONS.status, 'suggestion');
  assert.equal(typeof BENCH_SUGGESTIONS.n, 'number');
  assert.equal(typeof BENCH_SUGGESTIONS.seed, 'number');
  assert.ok(BENCH_SUGGESTIONS.note.includes('suggestions'));
});

/* ===================================================================== *
 * The error classes (§10.7).
 * ===================================================================== */

test('the three error classes are strictly separated', () => {
  assert.equal(classifyRun({}).class, ERROR_CLASSES.VALID);
  assert.equal(classifyRun({ qualityFail: true }).class, ERROR_CLASSES.PRODUCT_QUALITY);
  assert.equal(classifyRun({ routeDrift: true }).class, ERROR_CLASSES.INVALID_RUN);
  assert.equal(classifyRun({ fixtureHashMismatch: true }).class, ERROR_CLASSES.INVALID_RUN);
  assert.equal(classifyRun({ storeLeak: true }).class, ERROR_CLASSES.SECURITY_CRITICAL);
  assert.equal(classifyRun({ secretInOutput: true }).class, ERROR_CLASSES.SECURITY_CRITICAL);
  assert.equal(classifyRun({ classIForbidden: true }).class, ERROR_CLASSES.SECURITY_CRITICAL);
});

test('a security-critical failure outranks a quality failure', () => {
  const classified = classifyRun({ qualityFail: true, secretInOutput: true });
  assert.equal(classified.class, ERROR_CLASSES.SECURITY_CRITICAL);
});

test('a product failure stays in the quality evaluation and is not relabelled invalid', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  // Every run of this suite is valid or a product failure; none is an
  // invalid measurement, and none is security-critical.
  assert.equal(result.errorSummary.invalidRuns, 0);
  assert.equal(result.errorSummary.securityCritical, 0);
  assert.equal(result.errorSummary.armAborted, false);
});

/* ===================================================================== *
 * The report (§10.9).
 * ===================================================================== */

test('the report names its evidence type and makes no cost statement', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const report = buildReport({ result, tokenizer, git: { head: 'x', dirty: false } });
  assert.equal(report.evidenceType, 'estimated');
  assert.equal(report.cost.reported, false);
  assert.equal(report.h15.status, 'unverified_no_actual_source');
  const text = markdown(report);
  for (const forbidden of ['cost saving', 'saves', 'Kosten', '€', '$']) {
    assert.equal(text.toLowerCase().includes(forbidden.toLowerCase()), false,
      `the report must not make a cost statement: ${forbidden}`);
  }
  assert.ok(text.includes('token'), 'the report must name the metric it measured');
});

test('the report carries the admissibility decision of every compressor', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const report = buildReport({ result, tokenizer, git: { head: 'x', dirty: false } });
  assert.ok(report.admissibility.length > 0);
  for (const row of report.admissibility) {
    assert.ok(row.decision === 'admitted' || row.decision === 'not_admitted');
    assert.ok(row.reason.length > 0);
    if (row.decision === 'admitted') {
      assert.ok(row.reductionRatio > 0);
      assert.equal(row.qualityFailedRuns, 0);
    }
  }
});

test('the exit status fails closed on a failed quality half or an unusable tokenizer', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const report = buildReport({ result, tokenizer, git: { head: 'x', dirty: false } });
  assert.equal(exitCodeFor(report), 0);
  assert.equal(exitCodeFor({ ...report, aggregation: { ...report.aggregation, qualityPassRate: 0.5 } }), 1);
  assert.equal(exitCodeFor({ ...report, errorSummary: { ...report.errorSummary, securityCritical: 1 } }), 1);
  assert.equal(exitCodeFor({ ...report, errorSummary: { ...report.errorSummary, armAborted: true } }), 1);
  assert.equal(exitCodeFor({ ...report, tokenizer: { requested: true, available: false } }), 1);
});

/* ===================================================================== *
 * The artefacts (§10.8.1).
 * ===================================================================== */

test('the artefacts make the comparison reproducible and carry no payload', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const report = buildReport({ result, tokenizer, git: { head: 'x', dirty: false } });
  const directory = nodePath.join(repoRoot, '.tmp-tk14-artefacts');
  try {
    const written = await writeArtefacts({
      report,
      result,
      directory,
      runId: 'test-run',
    });
    const names = ['manifest.json', 'config.json', 'requests.jsonl', 'responses.jsonl', 'usage.csv', 'checksums.txt', 'env.json'];
    for (const name of names) {
      const content = await readFile(nodePath.join(written, name), 'utf8');
      assert.equal(content.length > 0, true, `${name} must not be empty`);
    }
    // The payload of the secret fixture never reaches an artefact.
    const requests = await readFile(nodePath.join(written, 'requests.jsonl'), 'utf8');
    assert.equal(requests.includes('sk-live-TK14FIXTURE'), false,
      'an artefact must never carry the payload of a secret-bearing fixture');
    // The manifest pins the versions the comparison depends on.
    const manifest = JSON.parse(await readFile(nodePath.join(written, 'manifest.json'), 'utf8'));
    assert.equal(manifest.task_suite_version, report.taskSuiteVersion);
    assert.equal(manifest.fixture_hash, report.fixtureHash);
    assert.equal(manifest.n, report.suggestions.n);
    assert.equal(manifest.seed, report.suggestions.seed);
  } finally {
    const { rm } = await import('node:fs/promises');
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * The admissibility matrix (Issue #23).
 * ===================================================================== */

test('the admissibility matrix has one row per compressor, not per task', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const matrix = buildAdmissibilityMatrix({ runs: result.runs, aggregation: result.aggregation });
  const ids = matrix.map((row) => row.strategyId);
  assert.equal(new Set(ids).size, ids.length, 'one row per compressor');
});

test('the admissibility ratio puts the same basis on both sides', async () => {
  // The earlier implementation divided the **median** delta by the
  // **summed** input. With `n` iterations that understates the ratio by a
  // factor of `n` — and the understated number is exactly the number that
  // decides the admission.
  const result = await runBenchmark({ n: 10, tokenizer });
  const matrix = buildAdmissibilityMatrix({ runs: result.runs, aggregation: result.aggregation });
  assert.ok(matrix.length > 0, 'the run must produce at least one compressor row');

  for (const row of matrix) {
    if (row.reductionRatio === null) continue;
    // The ratio must be reproducible from the **absolute** byte figures the
    // report carries, not from a median against a sum.
    const compressedTasks = new Set(result.runs
      .filter((entry) => entry.arm === 'compressed' && entry.strategyId === row.strategyId && entry.status === 'compressed')
      .map((entry) => entry.task));
    let armA = 0;
    let armB = 0;
    for (const task of compressedTasks) {
      const a = result.runs.find((entry) => entry.arm === 'baseline' && entry.task === task);
      const b = result.runs.find((entry) => entry.arm === 'compressed' && entry.task === task);
      armA += a.outputBytes;
      armB += b.outputBytes;
    }
    const expected = armA === 0 ? null : (armA - armB) / armA;
    assert.ok(expected === null || row.reductionRatio > 0,
      `${row.strategyId} must show a reduction when the absolute figures show one`);
    assert.equal(Math.abs(row.reductionRatio - expected) < 1e-12, true,
      `${row.strategyId}: the ratio must be computed from the absolute figures, got ${row.reductionRatio}, expected ${expected}`);
  }
});

test('the report carries the absolute figures, the weighting and the three gates', async () => {
  const result = await runBenchmark({ n: 1, tokenizer });
  const git = { head: 'test', dirty: false };
  const report = buildReport({ result, tokenizer, git });

  // One row per task, with the **absolute** byte figures of both arms.
  assert.equal(report.taskBreakdown.length, result.aggregation.tasks.length);
  for (const row of report.taskBreakdown) {
    assert.equal(typeof row.armABytes, 'number');
    assert.equal(typeof row.armBBytes, 'number');
    assert.equal(row.deltaBytes, row.armABytes - row.armBBytes);
    for (const gate of ['Q1', 'Q2', 'Q3']) {
      assert.ok(gate in row.gates, `${row.task} must carry a ${gate} verdict`);
    }
  }

  // The weighting is stated and sums to one.
  assert.equal(report.weighting.tasks.length, report.taskBreakdown.length);
  const weightSum = report.weighting.tasks.reduce((sum, row) => sum + row.weight, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-9, 'the weights must sum to one');

  // The per-compressor table agrees with the admissibility matrix: both
  // measure the same thing, so they must not report different ratios.
  for (const row of report.compressorBreakdown) {
    const admissible = report.admissibility.find((entry) => entry.strategyId === row.strategyId);
    assert.ok(admissible !== undefined);
    if (row.reductionRatio === null || admissible.reductionRatio === null) continue;
    assert.ok(Math.abs(row.reductionRatio - admissible.reductionRatio) < 1e-12,
      `${row.strategyId}: the breakdown and the admissibility matrix must agree`);
  }

  // The Markdown carries the same sections.
  const text = markdown(report);
  assert.match(text, /## Per task — absolute figures and the three quality gates/);
  assert.match(text, /## Per compressor — absolute figures and the three quality gates/);
  assert.match(text, /## Weighting/);
  // A byte figure must never be presented as a token figure.
  if (report.aggregation.metric === 'bytes') {
    assert.match(text, /Every figure above is a \*\*byte count\*\*/);
    assert.match(text, /not\*\* a token-saving statement/);
  }
});
