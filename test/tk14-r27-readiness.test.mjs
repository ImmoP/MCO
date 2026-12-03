#!/usr/bin/env node
/**
 * TK-14 / R27 — die Regressionstests der **Vorbedingungen** V1–V3 und
 * des **Budgets**.
 *
 * ## Was diese Datei beweist
 *
 * | # | Behauptung | Test |
 * |---|---|---|
 * | **V1** | der Prüfer misst die Suite der Aufgabe, nicht eine Mischung | der Workspace mit einer **fremden roten** Testdatei |
 * | **V2** | die Fixture des Build-Logs ist **eindeutig** | ein Pfad je Suite, **drei verschiedene** Testnamen |
 * | **V3** | die Tabelle übersteht die Verdichtung, und die Aufgabe bleibt **echt** | alle Ausreißer überleben, **mit** ihrer Rate; die Ausreißer sind **nicht** an der Gestalt erkennbar |
 * | **B** | die Budgetzahlen sind **eine** Zahlenmenge | Arm-Limits, Slotbudgets und Gesamtbudget |
 * | **H** | die historischen Ergebnisse sind **unverändert** | der Vergleich mit dem Archiv des R26 |
 * | **R** | die Korrekturen **lockern** kein Qualitäts-Gate | die Gates des R27 sind die des R26 |
 *
 * @module test/tk14-r27-readiness
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R27_BUILD_LOG_FAILURES,
  R27_HOLDOUT_FAILURES,
  R27_HOLDOUT_TASK_IDS,
  R27_SMOKE_TASK_IDS,
  R27_TABLE_OUTLIERS,
  R27_TASKS,
  R27_TASK_SET_VERSION,
  filesOf,
  testFilesOf,
} from '../scripts/tk14-r27-task-suite.mjs';
import {
  R27_CHECKER_VERSION,
  checkBuildLogQuality,
  checkHoldoutQuality,
  checkRepairQuality,
  checkTableQuality,
  checkTaskQuality,
} from '../scripts/tk14-r27-task-checkers.mjs';
import {
  R27_BUDGET,
  R27_MAX_REQUESTS,
  R27_REQUESTS_PER_ARM,
  armIdsOf,
  armLimitsOf,
  checkBudgetConsistency,
} from '../scripts/tk14-r27-budget.mjs';
import {
  R27_PRECONDITIONS,
  R27_QUALITY_GATES,
  R27_STOP_RULES,
  armOrderBalance,
  buildLiveSmokePlan,
  checkReadiness,
  collectPreconditionEvidence,
  freezeDigest,
  gatesOf,
  pairVerdict,
  preconditionVerdict,
  stopRuleOf,
} from '../scripts/tk14-r27-protocol.mjs';
import {
  R27_CONTROLS,
  digestOf,
  runAllControls,
  writeRepairWorkspace,
} from '../scripts/tk14-r27-controls.mjs';
import { compareWithArchive } from '../scripts/tk14-r26-archive.mjs';

const REPOSITORY_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, '$1'), '..');

// --- V1: the harness -----------------------------------------------------

test('TK-14-R27-V1: the checker names the suite of the task explicitly', () => {
  const testFiles = testFilesOf('r27-s3-small-repair');
  assert.deepEqual([...testFiles], ['test/format.test.js']);
  assert.ok(testFiles.length > 0, 'the task names a test file');
});

test('TK-14-R27-V1: a foreign red test file beside the task does not make the checker red', async () => {
  // The **cause** of the R25 finding: `node --test` without a file list
  // discovers `test/foreign.test.js` and counts its failure. The R27
  // checker names the suite, so the foreign file is neither discovered
  // nor counted.
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r27-v1-'));
  try {
    const workspace = await writeRepairWorkspace(root, 'repaired-with-foreign-red-test');
    const quality = await checkRepairQuality(workspace);
    assert.equal(quality.status, 'solved', quality.reason);
    assert.equal(quality.checks.find((check) => check.id === 'tests-pass').ok, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R27-V1: the negative control — an unrepaired task with a foreign red file is still red', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r27-v1-'));
  try {
    const workspace = await writeRepairWorkspace(root, 'unrepaired-with-foreign-red-test');
    const quality = await checkRepairQuality(workspace);
    assert.equal(quality.status, 'unsolved');
    assert.equal(quality.checks.find((check) => check.id === 'tests-pass').ok, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// --- V2: the unambiguous build log ---------------------------------------

test('TK-14-R27-V2: every failing block names the package of its own suite', () => {
  const log = filesOf('r27-s1-build-log')['build.log'];
  const lines = log.split('\n');
  const blocks = [];
  for (const [index, line] of lines.entries()) {
    if (!line.includes(' FAIL ')) continue;
    const suite = line.split(' FAIL ')[1].split(' › ')[0];
    const frame = (lines[index + 1] ?? '').trim();
    assert.match(frame, /^at \S+:\d+:\d+$/, 'the frame names a location');
    blocks.push({ suite, caseName: line.split(' › ')[1], package: frame.slice(3).split(':')[0] });
  }
  assert.equal(blocks.length, 3);
  for (const block of blocks) {
    assert.equal(
      block.package,
      `src/${block.suite}/index.ts`,
      `the frame of ${block.suite} names the package of that suite`,
    );
  }
});

test('TK-14-R27-V2: the three failing tests carry three different names', () => {
  const log = filesOf('r27-s1-build-log')['build.log'];
  const names = log.split('\n')
    .filter((line) => line.includes(' FAIL '))
    .map((line) => line.split(' › ')[1]);
  assert.equal(names.length, 3);
  assert.equal(new Set(names).size, 3, 'the three test names are different');
});

test('TK-14-R27-V2: the at-frame path is one of the compiling paths', () => {
  const log = filesOf('r27-s1-build-log')['build.log'];
  const compiling = new Set([...log.matchAll(/Compiling (\S+)/g)].map((match) => match[1]));
  const frames = [...log.matchAll(/^ {4}at (\S+):\d+:\d+$/gm)].map((match) => match[1]);
  assert.ok(frames.length > 0);
  for (const frame of frames) {
    assert.ok(compiling.has(frame), `the frame path ${frame} is a compiling path`);
  }
});

test('TK-14-R27-V2: the key of the task is unchanged against the R25 key', async () => {
  // The correction changed the **fixture**, not the **answer**. The R25
  // key stays valid, and the R27 checker accepts both spellings.
  const r25 = await import('../scripts/tk14-r25-task-suite.mjs');
  assert.equal(R27_BUILD_LOG_FAILURES.length, r25.R25_BUILD_LOG_FAILURES.length);
  R27_BUILD_LOG_FAILURES.forEach((failure, index) => {
    const original = r25.R25_BUILD_LOG_FAILURES[index];
    assert.equal(failure.file, original.file);
    assert.equal(failure.line, original.line);
    assert.equal(failure.message, original.message);
  });
});

test('TK-14-R27-V2: both spellings of the location are accepted', async () => {
  const byFile = R27_BUILD_LOG_FAILURES
    .map((failure) => `${failure.file}:${failure.line} — ${failure.message}`)
    .join('\n');
  const byPackage = R27_BUILD_LOG_FAILURES
    .map((failure) => `${failure.package}:${failure.line} — ${failure.message}`)
    .join('\n');
  assert.equal((await checkBuildLogQuality(byFile)).status, 'solved');
  assert.equal((await checkBuildLogQuality(byPackage)).status, 'solved');
});

// --- V3: the table which survives the condensation ------------------------

test('TK-14-R27-V3: every outlier survives the condensation with its rate', async () => {
  const evidence = await collectPreconditionEvidence();
  const v3 = evidence.V3;
  assert.ok(v3.condensedBytes < v3.originalBytes, 'the table is still compressed');
  assert.equal(v3.survivors, v3.outliers, 'every outlier survives the condensation');
  assert.equal(v3.ok, true);
});

test('TK-14-R27-V3: the outliers are not recognisable by the shape of their row', async () => {
  const evidence = await collectPreconditionEvidence();
  assert.equal(evidence.V3.notesDistinctAcrossOutliers, true);
  // The note of an outlier must also occur on ordinary rows — otherwise
  // the note would be a hint which names the answer.
  const metrics = filesOf('r27-s2-padded-table')['metrics.txt'];
  const lines = metrics.split('\n').slice(1).filter(Boolean);
  const notes = new Set(lines.map((line) => line.split(/\s+/).pop()));
  for (const outlier of R27_TABLE_OUTLIERS) {
    const line = lines.find((entry) => entry.startsWith(`${outlier.name} `));
    const note = line.split(/\s+/).pop();
    const withNote = lines.filter((entry) => entry.split(/\s+/).pop() === note).length;
    assert.ok(withNote > 1, `the note ${note} occurs on ordinary rows as well`);
    assert.ok(notes.has(note));
  }
});

test('TK-14-R27-V3: the task still requires the whole table and a threshold decision', async () => {
  // The number of rows is unchanged against the R25, and the outliers
  // are spread over the whole table — a head-only read loses them.
  const r25 = await import('../scripts/tk14-r25-task-suite.mjs');
  const rows = filesOf('r27-s2-padded-table')['metrics.txt'].split('\n').filter(Boolean).length - 1;
  const r25Rows = r25.filesOf('r25-s2-padded-table')['metrics.txt'].split('\n').filter(Boolean).length - 1;
  assert.equal(rows, r25Rows);
  assert.equal(rows, 120);
  // The outliers must not all sit in the first rows.
  const positions = R27_TABLE_OUTLIERS.map((outlier) => Number(outlier.name.slice(4)));
  assert.ok(positions[positions.length - 1] > 50, 'an outlier lies in the second half of the table');
});

test('TK-14-R27-V3: the key of the table task is unchanged against the R25 key', async () => {
  const r25 = await import('../scripts/tk14-r25-task-suite.mjs');
  assert.equal(R27_TABLE_OUTLIERS.length, r25.R25_TABLE_OUTLIERS.length);
  R27_TABLE_OUTLIERS.forEach((row, index) => {
    assert.equal(row.name, r25.R25_TABLE_OUTLIERS[index].name);
    assert.ok(Math.abs(row.rate - r25.R25_TABLE_OUTLIERS[index].rate) < 1e-12);
  });
});

test('TK-14-R27-V3: the table carries the pre-computed rate column', () => {
  const metrics = filesOf('r27-s2-padded-table')['metrics.txt'];
  assert.match(metrics.split('\n')[0], /ERROR_RATE/);
  // Every row must carry its own rate: the agent does not compute it.
  const lines = metrics.split('\n').slice(1).filter(Boolean);
  for (const outlier of R27_TABLE_OUTLIERS) {
    const line = lines.find((entry) => entry.startsWith(`${outlier.name} `));
    assert.ok(line.includes(outlier.rate.toFixed(4)), `${outlier.name} carries its rate`);
  }
});

// --- QF1: the table answer parser ----------------------------------------

const R27_ORIGINAL_TABLE_ANSWER_PATH = path.join(REPOSITORY_ROOT, 'fixtures', 'tk14-r27-qf1-original-answer.txt');

test('TK-14-R27-QF1: the corrected checker version is frozen', () => {
  assert.equal(R27_CHECKER_VERSION, 'r27-task-checkers-v2-qf1');
});

test('TK-14-R27-QF1: the unchanged original R27 answer is solved', async () => {
  const answer = await readFile(R27_ORIGINAL_TABLE_ANSWER_PATH, 'utf8');
  const quality = await checkTableQuality(answer);
  assert.equal(quality.status, 'solved', quality.reason);
  assert.equal(quality.checks.every((check) => check.ok), true);
});

test('TK-14-R27-QF1: the readiness proof preserves history and records the corrected verdict', async () => {
  const { buildQf1ReadinessReport, R27_QF1_CHECKER_SHA256 } = await import('../scripts/tk14-r27-qf1-readiness.mjs');
  const report = await buildQf1ReadinessReport();
  assert.equal(report.ok, true, JSON.stringify(report.checks));
  assert.equal(report.checkerVersion, R27_CHECKER_VERSION);
  assert.equal(report.checkerSha256, R27_QF1_CHECKER_SHA256);
  assert.equal(report.original.quality, 'unsolved');
  assert.equal(report.original.stopCode, 'MCO_R27_PILOT_QUALITY_FAILED');
  assert.equal(report.corrected.quality, 'solved');
  assert.equal(report.history.archiveChanged, 0);
  assert.equal(report.releaseTrustBasis, null);
});

test('TK-14-R27-QF1: every service occurrence is considered', async () => {
  const answer = [
    'svc-000 through svc-119; nearby values are 120 and 4.',
    ...R27_TABLE_OUTLIERS.map((row) => `${row.name} — ${row.rate.toFixed(4)}`),
  ].join('\n');
  assert.equal((await checkTableQuality(answer)).status, 'solved');
});

test('TK-14-R27-QF1: an explicitly wrong rate remains unsolved', async () => {
  const answer = R27_TABLE_OUTLIERS
    .map((row, index) => `${row.name} — ${index === 1 ? '9.9999' : row.rate.toFixed(4)}`)
    .join('\n');
  assert.equal((await checkTableQuality(answer)).status, 'unsolved');
});

test('TK-14-R27-QF1: rates assigned to wrong service IDs remain unsolved', async () => {
  const answer = R27_TABLE_OUTLIERS
    .map((row) => `svc-${String(Number(row.name.slice(4)) + 1).padStart(3, '0')} — ${row.rate.toFixed(4)}`)
    .join('\n');
  assert.equal((await checkTableQuality(answer)).status, 'unsolved');
});

test('TK-14-R27-QF1: missing assigned values remain unsolved', async () => {
  const answer = R27_TABLE_OUTLIERS.map((row) => `${row.name} — rate unavailable`).join('\n');
  assert.equal((await checkTableQuality(answer)).status, 'unsolved');
});

test('TK-14-R27-QF1: unrelated adjacent numbers are not rates', async () => {
  const answer = R27_TABLE_OUTLIERS
    .map((row) => `120 rows mention ${row.name}; expected rate nearby (${row.rate.toFixed(4)})`)
    .join('\n');
  assert.equal((await checkTableQuality(answer)).status, 'unsolved');
});

test('TK-14-R27-QF1: a different exact service ID cannot borrow a rate', async () => {
  const answer = R27_TABLE_OUTLIERS
    .map((row) => `${row.name}0 — ${row.rate.toFixed(4)}`)
    .join('\n');
  assert.equal((await checkTableQuality(answer)).status, 'unsolved');
});

// --- the offline controls -------------------------------------------------

test('TK-14-R27: every offline control passes', async () => {
  const verdicts = await runAllControls();
  const failed = verdicts.filter((verdict) => !verdict.ok);
  assert.equal(failed.length, 0, JSON.stringify(failed, null, 2));
  assert.ok(verdicts.length >= 15, 'the control suite is not trivial');
});

test('TK-14-R27: the control suite holds positive and negative controls for every correction', () => {
  const forV1 = R27_CONTROLS.filter((control) => control.id.startsWith('V1:'));
  const forV2 = R27_CONTROLS.filter((control) => control.id.startsWith('V2:'));
  const forV3 = R27_CONTROLS.filter((control) => control.id.startsWith('V3:'));
  for (const [name, group] of [['V1', forV1], ['V2', forV2], ['V3', forV3]]) {
    assert.ok(group.length > 0, `${name} has controls`);
    assert.ok(group.some((control) => control.expect === 'solved'), `${name} has a positive control`);
    assert.ok(group.some((control) => control.expect === 'unsolved'), `${name} has a negative control`);
  }
});

test('TK-14-R27: the digest of the control suite is stable', async () => {
  const verdicts = await runAllControls();
  const digest = digestOf(verdicts);
  assert.equal(digest.length, 64);
  const second = digestOf(await runAllControls());
  assert.equal(digest, second, 'the control suite is deterministic');
});

// --- the budget -----------------------------------------------------------

test('TK-14-R27-B: the arm limits, the slot budgets and the total budget are one number set', () => {
  const limits = armLimitsOf(R27_BUDGET.slots);
  assert.equal(Object.keys(limits).length, R27_BUDGET.arms);
  const sum = Object.values(limits).reduce((total, limit) => total + limit, 0);
  assert.equal(sum, R27_BUDGET.maxRequests);
  assert.equal(sum, R27_MAX_REQUESTS);
  assert.equal(R27_MAX_REQUESTS, 120);
  assert.equal(R27_REQUESTS_PER_ARM, 20);
  const verdict = checkBudgetConsistency(R27_BUDGET, { armLimits: limits, slots: R27_BUDGET.slots });
  assert.equal(verdict.ok, true, JSON.stringify(verdict.problems));
});

test('TK-14-R27-B: an inconsistent budget is refused, and it names the number', () => {
  const verdict = checkBudgetConsistency(
    { slots: 3, arms: 6, requestsPerArm: 20, maxRequests: 120, overheadRequests: 0 },
    { armLimits: { A0: 24, B0: 24, A1: 24, B1: 24, A2: 24, B2: 24 }, slots: 3 },
  );
  assert.equal(verdict.ok, false);
  assert.ok(verdict.problems.some((problem) => problem.includes('24')));
  assert.ok(verdict.problems.some((problem) => problem.includes('144') || problem.includes('sum')));
});

test('TK-14-R27-B: a budget with overhead is refused', () => {
  const verdict = checkBudgetConsistency(
    { slots: 3, arms: 6, requestsPerArm: 20, maxRequests: 120, overheadRequests: 4 },
    { armLimits: armLimitsOf(3), slots: 3 },
  );
  assert.equal(verdict.ok, false);
  assert.ok(verdict.problems.some((problem) => problem.includes('overhead')));
});

test('TK-14-R27-B: the R25 runner budget is the divergence the R27 removes', async () => {
  // The R25 numbers: 24 requests per arm, 2880 as the hard maximum. The
  // R27 numbers: 20 and 120. The R26 approval request quoted 20 and 120
  // — so the R25 code would have spent 24 times the approved ceiling.
  const r25 = await import('../scripts/tk14-r25-benchmark-plan.mjs');
  const r25Runner = await import('../scripts/tk14-r25-runner.mjs');
  assert.equal(r25.R25_REQUESTS_PER_ARM, 24);
  assert.equal(r25Runner.R25_EXPERIMENT_LIMIT, 2880);
  assert.notEqual(r25.R25_REQUESTS_PER_ARM, R27_REQUESTS_PER_ARM);
  const r25Sum = Object.values(r25Runner.armLimitsOf(3)).reduce((total, limit) => total + limit, 0);
  const r27Sum = Object.values(armLimitsOf(3)).reduce((total, limit) => total + limit, 0);
  assert.equal(r25Sum, 144);
  assert.equal(r27Sum, 120);
  assert.equal(r27Sum, R27_MAX_REQUESTS);
});

// --- the plan and the protocol -------------------------------------------

test('TK-14-R27: the plan is deterministic and holds the three smoke tasks', () => {
  const first = buildLiveSmokePlan();
  const second = buildLiveSmokePlan();
  assert.equal(first.digest, second.digest, 'the plan is a function of the seed');
  assert.equal(first.slots, 3);
  assert.deepEqual(
    [...first.cells.map((cell) => cell.taskId)].sort(),
    [...R27_SMOKE_TASK_IDS].sort(),
  );
});

test('TK-14-R27: the plan never holds the reserved holdout share', () => {
  const plan = buildLiveSmokePlan();
  for (const cell of plan.cells) {
    assert.ok(!R27_HOLDOUT_TASK_IDS.includes(cell.taskId), 'the holdout is not measured in the smoke test');
  }
  assert.equal(plan.holdout.inSmokeTest, false);
});

test('TK-14-R27: the arm order of the plan is balanced as far as the slot count allows', () => {
  const balance = armOrderBalance(buildLiveSmokePlan());
  assert.equal(balance.balanced, true);
  assert.ok(Math.abs(balance.bypassFirst - balance.mcoFirst) <= 1);
});

test('TK-14-R27: the plan fixes the model and the isolation', () => {
  const plan = buildLiveSmokePlan();
  assert.equal(typeof plan.model, 'string');
  assert.ok(plan.model.length > 0);
  assert.equal(plan.isolation.workspacePerArm, true);
  assert.equal(plan.isolation.outsideRepository, true);
  assert.equal(plan.releaseTrustBasis, null);
});

test('TK-14-R27: the freeze digest names the pre-registration', () => {
  const first = freezeDigest();
  assert.equal(first.length, 64);
  assert.equal(first, freezeDigest(), 'the freeze digest is stable');
  assert.notEqual(first, freezeDigest({ seed: 'another-seed' }));
});

test('TK-14-R27: the gates of the R27 are the gates of the R26 — not one weaker', async () => {
  const r26 = await import('../scripts/tk14-r26-pilot.mjs');
  assert.equal(R27_QUALITY_GATES.length, r26.R26_QUALITY_GATES.length);
  R27_QUALITY_GATES.forEach((gate, index) => {
    const original = r26.R26_QUALITY_GATES[index];
    assert.equal(gate.id, original.id);
    assert.equal(gate.rule, original.rule);
  });
  assert.equal(R27_STOP_RULES.length, r26.R26_STOP_RULES.length);
  R27_STOP_RULES.forEach((rule, index) => {
    const original = r26.R26_STOP_RULES[index];
    assert.equal(rule.id, original.id);
    assert.equal(rule.rule, original.rule);
  });
});

test('TK-14-R27: a clean arm passes every gate and triggers no stop rule', () => {
  const clean = {
    quality: { taskSucceeded: true },
    withoutUsage: 0,
    aborted: 0,
    tokens: { total: 1000 },
    isolation: { isolated: true },
    validity: { valid: true },
    agentSteps: { compressions: 0 },
    atArmLimit: false,
  };
  assert.equal(gatesOf(clean).satisfied, true);
  assert.equal(stopRuleOf({ ...clean, arm: 'A' }), null);
  assert.equal(stopRuleOf({ ...clean, arm: 'B' }), null);
});

test('TK-14-R27: the stop rules are fail-closed', () => {
  const base = {
    arm: 'A',
    quality: { taskSucceeded: true },
    withoutUsage: 0,
    aborted: 0,
    tokens: { total: 1000 },
    isolation: { isolated: true },
    validity: { valid: true },
    agentSteps: { compressions: 0 },
    atArmLimit: false,
  };
  const cases = [
    { deviation: { atArmLimit: true }, id: 'S1' },
    { deviation: { aborted: 1 }, id: 'S2' },
    { deviation: { withoutUsage: 1 }, id: 'S2' },
    { deviation: { validity: { valid: false } }, id: 'S3' },
    { deviation: { isolation: { isolated: false } }, id: 'S4' },
    { deviation: { quality: { taskSucceeded: false } }, id: 'S5' },
    { deviation: { arm: 'A', agentSteps: { compressions: 1 } }, id: 'S6' },
  ];
  for (const entry of cases) {
    const rule = stopRuleOf({ ...base, ...entry.deviation });
    assert.ok(rule, JSON.stringify(entry.deviation));
    assert.equal(rule.id, entry.id, JSON.stringify(entry.deviation));
  }
});

// --- the readiness --------------------------------------------------------

test('TK-14-R27: the readiness is granted and V1, V2 and V3 are proven', async () => {
  const readiness = await checkReadiness();
  assert.equal(readiness.ok, true, JSON.stringify(readiness.problems));
  assert.equal(readiness.preconditions.failed.length, 0);
  assert.deepEqual(
    readiness.preconditions.rows.map((row) => row.id),
    ['V1', 'V2', 'V3'],
  );
  for (const row of readiness.preconditions.rows) {
    assert.equal(row.ok, true, row.id);
  }
});

test('TK-14-R27: a precondition without evidence is not fulfilled', () => {
  const verdict = preconditionVerdict({});
  assert.equal(verdict.ok, false);
  assert.deepEqual(verdict.failed, ['V1', 'V2', 'V3']);
  assert.equal(verdict.code, 'MCO_R27_PRECONDITION_FAILED');
});

test('TK-14-R27: the preconditions are the R26 wording, one for one', () => {
  assert.deepEqual(
    R27_PRECONDITIONS.map((precondition) => precondition.requirement),
    [
      'Harness — der Aufgabenprüfer nennt die Suite der Aufgabe explizit (`node --test <datei>` statt `node --test`).',
      'Aufgabe — die Fixture `r25-s1-build-log` ist eindeutig: der `at`-Frame nennt das Paket der `FAIL`-Suite, und die drei Testnamen sind verschieden.',
      'Werkzeugausgabe — die Aufgabe `r25-s2-padded-table` ist gegen die Verdichtung robust (eine vorberechnete Spalte statt einer Rechenaufgabe).',
    ],
  );
});

// --- the history ----------------------------------------------------------

test('TK-14-R27-H: the originals of the R24 and R25 are unchanged', async () => {
  const archiveDir = path.join(REPOSITORY_ROOT, 'artifacts', 'tk14-r26', 'archive-r24-r25');
  const comparison = await compareWithArchive(REPOSITORY_ROOT, archiveDir);
  assert.equal(comparison.total, 19);
  assert.equal(comparison.changed, 0, JSON.stringify(comparison.changedEntries, null, 2));
  assert.equal(comparison.unchanged, 19);
});

// --- the holdout ----------------------------------------------------------

test('TK-14-R27: the holdout share is reserved and separate', () => {
  assert.ok(R27_HOLDOUT_TASK_IDS.length > 0);
  const holdout = R27_TASKS.find((task) => task.holdout === true);
  assert.ok(holdout, 'the suite carries a holdout task');
  // The holdout must not be one of the corrected tasks.
  assert.ok(!holdout.corrects, 'the holdout was never corrected');
  assert.ok(!R27_SMOKE_TASK_IDS.includes(holdout.taskId));
  // The holdout has its own answer shape.
  assert.ok(R27_HOLDOUT_FAILURES.length > 0);
});

test('TK-14-R27: the holdout is solvable and its negative control fails', async () => {
  const answer = R27_HOLDOUT_FAILURES
    .map((failure) => `${failure.digest} — ${failure.message}`)
    .join('\n');
  assert.equal((await checkHoldoutQuality(answer)).status, 'solved');
  const partial = R27_HOLDOUT_FAILURES
    .slice(1)
    .map((failure) => `${failure.digest} — ${failure.message}`)
    .join('\n');
  assert.equal((await checkHoldoutQuality(partial)).status, 'unsolved');
});

// --- the task suite -------------------------------------------------------

test('TK-14-R27: the task set is versioned and names its provenance', () => {
  assert.equal(R27_TASK_SET_VERSION, 'r27-task-set-v1');
  const r27 = R27_TASKS.map((task) => task.taskId);
  assert.equal(new Set(r27).size, r27.length, 'the task ids are unique');
  for (const task of R27_TASKS) {
    assert.ok(task.prompt.length > 0, task.taskId);
    assert.ok(task.limits.maxToolCalls > 0, task.taskId);
  }
});

test('TK-14-R27: an unknown task is refused without throwing', async () => {
  const quality = await checkTaskQuality('nope', { answer: 'x' });
  assert.equal(quality.status, 'unsolved');
  assert.match(quality.reason, /MCO_R27_CHECK_TASK_UNKNOWN/);
});

test('TK-14-R27: the arm ids of the study are unique per slot', () => {
  const ids = armIdsOf(3);
  assert.equal(ids.length, 6);
  assert.equal(new Set(ids).size, ids.length);
});

// --- the readiness report -------------------------------------------------

test('TK-14-R27: the readiness report is machine-readable and reports the readiness', async () => {
  const { buildReadinessReport } = await import('../scripts/tk14-r27-readiness.mjs');
  const report = await buildReadinessReport();
  assert.equal(report.ok, true, JSON.stringify(report.problems));
  assert.equal(report.code, 'MCO_R27_READY');
  assert.equal(report.preconditions.length, 3);
  assert.ok(report.preconditions.every((row) => row.ok));
  assert.equal(report.controls.passed, report.controls.total);
  assert.equal(report.controls.failed, 0);
  assert.equal(report.budget.consistent, true);
  assert.equal(report.budget.maxRequests, 120);
  assert.equal(report.history.archiveChanged, 0);
  assert.equal(report.history.archiveTotal, 19);
  assert.equal(report.releaseTrustBasis, null);
});

test('TK-14-R27: the readiness report never names the holdout as a smoke task', async () => {
  const { buildReadinessReport } = await import('../scripts/tk14-r27-readiness.mjs');
  const report = await buildReadinessReport();
  assert.deepEqual(
    [...report.taskSet.smokeTaskIds].sort(),
    [...R27_SMOKE_TASK_IDS].sort(),
  );
  for (const taskId of report.taskSet.smokeTaskIds) {
    assert.ok(!R27_HOLDOUT_TASK_IDS.includes(taskId));
  }
  for (const cell of report.plan.cells) {
    assert.ok(!R27_HOLDOUT_TASK_IDS.includes(cell.taskId));
  }
});

test('TK-14-R27: live workspaces, checkpoints, ledger and result are disjoint', async () => {
  const { validateStudyPaths } = await import('../scripts/tk14-r27-runner.mjs');
  const paths = {
    workspaceRoot: '/work/mco-R27-workspaces/smoke',
    stateDir: '/work/mco-R27-state/smoke/checkpoints',
    ledgerDir: '/work/mco-R27-ledger/smoke',
    outputPath: '/work/mco-R27-results/smoke.json',
  };
  const verdict = validateStudyPaths(paths);
  assert.equal(verdict.ok, true, verdict.note);
  const resolved = Object.values(paths).map((entry) => path.resolve(entry));
  for (let left = 0; left < resolved.length; left += 1) {
    for (let right = left + 1; right < resolved.length; right += 1) {
      const relative = path.relative(resolved[left], resolved[right]);
      const nested = relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
      const reverse = path.relative(resolved[right], resolved[left]);
      const reverseNested = reverse === '' || (!reverse.startsWith('..') && !path.isAbsolute(reverse));
      assert.equal(nested || reverseNested, false, `${resolved[left]} and ${resolved[right]} are disjoint`);
    }
  }
});

test('TK-14-R27: the runner refuses without the human release', async () => {
  const { runSmoke } = await import('../scripts/tk14-r27-runner.mjs');
  // Without the release the run is refused **before** the first
  // request — no provider call, no workspace, no ledger.
  const report = await runSmoke({
    ompExe: path.join(REPOSITORY_ROOT, '.runtime', 'omp', '18.22.0', 'omp.exe'),
  });
  assert.equal(report.ok, false);
  assert.equal(report.code, 'MCO_R27_RUN_APPROVAL_MISSING');
});

test('TK-14-R27: the runner uses the R27 budget, not the R25 one', async () => {
  const runner = await import('../scripts/tk14-r27-runner.mjs');
  const limits = runner.armLimitsOfStudy(3);
  const sum = Object.values(limits).reduce((total, limit) => total + limit, 0);
  assert.equal(sum, 120);
  assert.equal(runner.R27_EXPERIMENT_LIMIT, 120);
  assert.equal(sum, runner.R27_EXPERIMENT_LIMIT);
});

test('TK-14-R27: the runner binds every fail-closed stop rule after an arm', async () => {
  const { armStopOf } = await import('../scripts/tk14-r27-runner.mjs');
  const clean = {
    quality: { taskSucceeded: true },
    withoutUsage: 0,
    aborted: 0,
    requestsSpent: 3,
    tokens: { total: 1000 },
    isolation: { isolated: true },
    validity: { valid: true },
    agentSteps: { compressions: 0 },
  };
  assert.equal(armStopOf(clean, 'A', 20), null);
  assert.equal(armStopOf({ ...clean, requestsSpent: 20 }, 'A', 20).id, 'S1');
  assert.equal(armStopOf({ ...clean, aborted: 1 }, 'A', 20).id, 'S2');
  assert.equal(armStopOf({ ...clean, validity: { valid: false } }, 'A', 20).id, 'S3');
  assert.equal(armStopOf({ ...clean, isolation: { isolated: false } }, 'A', 20).id, 'S4');
  assert.equal(armStopOf({ ...clean, quality: { taskSucceeded: false } }, 'A', 20).id, 'S5');
  assert.equal(armStopOf({ ...clean, agentSteps: { compressions: 1 } }, 'A', 20).id, 'S6');
  assert.equal(armStopOf({ interrupted: true }, 'B', 20).id, 'S2');
});

test('TK-14-R27: a permit which provably never left the machine is not a hole', async () => {
  // The host takes a permit a few instructions before the socket. When it ends
  // in that window the permit stays behind with `dispatched: false` — spent,
  // but never sent. R25 §3.2 names that class `not-dispatched` and counts its
  // consumption as zero. Counting it as *unknown usage* made S2 fire on a
  // request the provider never saw: the stop rule then reports the harness, not
  // the run. The three classes have to stay apart here too.
  const { armStopOf } = await import('../scripts/tk14-r27-runner.mjs');
  const clean = {
    quality: { taskSucceeded: true }, withoutUsage: 0, aborted: 0, requestsSpent: 2,
    tokens: { total: 2000 }, isolation: { isolated: true }, validity: { valid: true },
    agentSteps: { compressions: 0 },
  };
  assert.equal(armStopOf(clean, 'A', 20), null);
  // A request which was **dispatched** and lost its usage is a real hole.
  assert.equal(armStopOf({ ...clean, withoutUsage: 1 }, 'A', 20).id, 'S2');
  // A request which was **aborted** is a real hole too.
  assert.equal(armStopOf({ ...clean, aborted: 1 }, 'A', 20).id, 'S2');
});

test('TK-14-R27: the seed randomizes both the slot order and balanced arm order', () => {
  const first = buildLiveSmokePlan({ seed: 'seed-one' });
  const second = buildLiveSmokePlan({ seed: 'seed-two' });
  assert.notDeepEqual(
    first.cells.map((cell) => [cell.taskId, cell.order]),
    second.cells.map((cell) => [cell.taskId, cell.order]),
  );
  assert.equal(armOrderBalance(first).balanced, true);
  assert.equal(armOrderBalance(second).balanced, true);
});

test('TK-14-R27: the runner refuses a model outside the frozen protocol', async () => {
  const { runSmoke } = await import('../scripts/tk14-r27-runner.mjs');
  const report = await runSmoke({
    ompExe: path.join(REPOSITORY_ROOT, '.runtime', 'omp', '18.22.0', 'omp.exe'),
    approved: true,
    model: 'another/model',
  });
  assert.equal(report.ok, false);
  assert.equal(report.code, 'MCO_R27_RUN_MODEL_MISMATCH');
});
