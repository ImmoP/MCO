/**
 * TK-14/R31 — die **Offline-Regression** des Canary-Plans.
 *
 * Die Tests prüfen den Plan, nicht den Lauf: Digest-Reproduzierbarkeit, das
 * 64-Request-Budget, die **abgeleitete** Blockwahl, die unveränderte
 * R30-Referenz, die zeichengleichen Gates und Stop-Regeln, die zwei
 * Erweiterungen je Arm — und dass die Readiness-Akte **nicht** überschrieben
 * wird.
 *
 * Kein Test öffnet einen Socket, startet den Host oder liest einen Schlüssel.
 *
 * @module test/tk14-r31-canary
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  ARM_EXTENSION,
  MEASUREMENT_EXTENSION,
  R31_ACCEPTANCE,
  R31_ARM_RUNS,
  R31_BLOCK,
  R31_BLOCK_ID,
  R31_BUDGET,
  R31_CODE,
  R31_CONTEXT_MODE,
  R31_CONTEXT_MODE_THRESHOLD_BYTES,
  R31_LIMITS,
  R31_MODEL,
  R31_PRECONDITIONS,
  R31_REFERENCE,
  R31_RELEASE_TRUST_BASIS,
  R31_RULE_DIGESTS,
  R31_RUNTIME,
  R31_TASK,
  armManifest,
  canonicalPlan,
  checkBudgetConsistency,
  checkReference,
  hostArgsFor,
  implementationDigest,
  largestFixtureBytes,
  planDigest,
} from '../scripts/tk14-r31-protocol.mjs';
import { runPreflight, writeReadiness } from '../scripts/tk14-r31-preflight.mjs';
import { R27_QUALITY_GATES, R27_STOP_RULES } from '../scripts/tk14-r27-protocol.mjs';
import { paletteOf, planDigest as r30PlanDigest } from '../scripts/tk14-r30-protocol.mjs';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

test('TK-14/R31: the plan names the frozen R30 plan as its reference', () => {
  const reference = checkReference();
  assert.equal(reference.ok, true, reference.problems.join('; '));
  assert.equal(reference.digest, R31_REFERENCE.digest);
  assert.equal(r30PlanDigest(), '398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af');
  assert.equal(R31_REFERENCE.blocks, 48);
  assert.equal(R31_REFERENCE.maxRequests, 3072);
});

test('TK-14/R31: the canary plan digest is reproducible and binds the code', () => {
  assert.equal(planDigest().length, 64);
  assert.equal(planDigest(), planDigest());
  assert.equal(canonicalPlan().implementationDigest, implementationDigest());
  assert.equal(implementationDigest().length, 64);
  // The implementation digest is over the **files**, so it changes when a file
  // changes. A digest which cannot change is decoration.
  assert.ok(R31_CODE.includes('packages/mco-adapter-omp/src/tk15-benchmark-transport.js'));
  assert.ok(R31_CODE.includes(MEASUREMENT_EXTENSION));
  // The report tools do **not** redefine the experiment.
  assert.equal(R31_CODE.includes('scripts/tk14-r31-preflight.mjs'), false);
  assert.equal(R31_CODE.includes('scripts/tk14-r31-disposal-probe.mjs'), false);
});

test('TK-14/R31: the budget is 64 requests in four arm runs with no overhead', () => {
  const budget = checkBudgetConsistency();
  assert.equal(budget.ok, true, budget.problems.join('; '));
  assert.equal(R31_BUDGET.blocks, 1);
  assert.equal(R31_BUDGET.arms, 4);
  assert.equal(R31_BUDGET.armRuns, 4);
  assert.equal(R31_BUDGET.requestsPerArm, 16);
  assert.equal(R31_BUDGET.maxRequests, 64);
  assert.equal(R31_BUDGET.overheadRequests, 0);
  assert.ok(R31_BUDGET.expectedRequests < R31_BUDGET.maxRequests);
});

test('TK-14/R31: the canary cannot buy itself a bigger budget', () => {
  const extended = { ...R31_BUDGET, requestsPerArm: 24, maxRequests: 96 };
  const verdict = checkBudgetConsistency(extended);
  assert.equal(verdict.ok, false);
  assert.ok(verdict.problems.some((problem) => problem.includes('64')));
  assert.equal(R31_LIMITS.repeat, 'never');
  assert.equal(R31_LIMITS.retry.enabled, false);
  assert.equal(R31_LIMITS.retry.maxRetries, 0);
  assert.equal(R31_LIMITS.retry.modelFallback, false);
});

test('TK-14/R31: the block is derived from the frozen order and the B threshold', () => {
  // The rule, re-derived here: the first frozen block of the log stratum whose
  // largest fixture exceeds the context-mode threshold. A block below the
  // threshold would measure arm B as untreated.
  assert.equal(R31_BLOCK.stratum, 'log-intensive');
  assert.ok(largestFixtureBytes(R31_TASK.taskId) > R31_CONTEXT_MODE_THRESHOLD_BYTES);
  assert.equal(R31_BLOCK_ID, R31_BLOCK.blockId);
  assert.deepEqual(R31_ARM_RUNS.map((run) => run.armId), [...R31_BLOCK.order]);
  assert.equal(R31_ARM_RUNS.every((run, position) => run.position === position), true);
  assert.equal(new Set(R31_ARM_RUNS.map((run) => run.armId)).size, 4);
});

test('TK-14/R31: every arm loads the same measurement chain and its own treatment', () => {
  const args = Object.fromEntries(['A', 'B', 'C', 'D'].map((armId) => [armId, hostArgsFor(armId)]));
  for (const armId of ['A', 'B', 'C', 'D']) {
    const extensions = args[armId].filter((entry) => entry.startsWith('--extension='));
    assert.ok(
      extensions.includes(`--extension=${MEASUREMENT_EXTENSION}`),
      `arm ${armId} does not load the measurement chain`,
    );
  }
  // The chain is one file in every arm; only the treatment differs.
  assert.equal(args.A.filter((e) => e.startsWith('--extension=')).length, 1);
  assert.equal(args.B.filter((e) => e.startsWith('--extension=')).length, 2);
  assert.equal(args.C.filter((e) => e.startsWith('--extension=')).length, 2);
  assert.equal(args.D.filter((e) => e.startsWith('--extension=')).length, 2);
  assert.match(args.B.join(' '), /context-mode/);
  // C and D load **the same** treatment file; the flag, not the file, differs.
  assert.ok(args.C.includes(`--extension=${ARM_EXTENSION}`));
  assert.ok(args.D.includes(`--extension=${ARM_EXTENSION}`));
  assert.equal(canonicalPlan().arms[2][5], true, 'C carries the V1 flag');
  assert.equal(canonicalPlan().arms[3][5], false, 'D does not');
});

test('TK-14/R31: the palette differs only by the restore tool', () => {
  const base = new Set(paletteOf(R31_TASK.taskId, 'A').split(','));
  for (const armId of ['B', 'C', 'D']) {
    const arm = new Set(paletteOf(R31_TASK.taskId, armId).split(','));
    const extra = [...arm].filter((name) => !base.has(name));
    const missing = [...base].filter((name) => !arm.has(name));
    assert.deepEqual(missing, [], `arm ${armId} dropped a base tool`);
    assert.deepEqual(
      extra,
      armId === 'A' || armId === 'B' ? [] : ['mco_restore_original'],
      `arm ${armId} adds the wrong tool`,
    );
  }
});

test('TK-14/R31: the gates and the stop rules are the frozen ones, character-identical', () => {
  assert.deepEqual(canonicalPlan().gates.map((gate) => gate[0]), R27_QUALITY_GATES.map((gate) => gate.id));
  assert.deepEqual(canonicalPlan().stops.map((rule) => rule[0]), R27_STOP_RULES.map((rule) => rule.id));
  assert.deepEqual(canonicalPlan().gates.map((gate) => gate[2]), R27_QUALITY_GATES.map((gate) => gate.code));
  assert.deepEqual(canonicalPlan().stops.map((rule) => rule[2]), R27_STOP_RULES.map((rule) => rule.code));
  assert.equal(R31_RULE_DIGESTS.qualityGates.length, 64);
  assert.equal(R31_RULE_DIGESTS.stopRules.length, 64);
});

test('TK-14/R31: the runtime, the model and the route are the frozen ones', () => {
  assert.equal(R31_RUNTIME.version, '18.22.0');
  assert.equal(R31_RUNTIME.sha256, '3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7');
  assert.equal(R31_MODEL.model, 'manifest/minimax/MiniMax-M3-subscription');
  assert.equal(R31_MODEL.route, 'http://100.64.0.10:2100/v1/chat/completions');
  assert.equal(R31_MODEL.accessModel, 'flat_rate');
  assert.equal(R31_MODEL.temperature, null);
  assert.equal(R31_MODEL.fallback, false);
  assert.equal(R31_CONTEXT_MODE.commit, 'c78022e3e6374f982f3959c8014b49bb1add02f1');
});

test('TK-14/R31: every acceptance criterion names the evidence which decides it', () => {
  assert.equal(R31_ACCEPTANCE.length, 8);
  for (const criterion of R31_ACCEPTANCE) {
    assert.ok(criterion.rule.length > 0, `${criterion.id} has no rule`);
    assert.ok(criterion.evidence.length > 0, `${criterion.id} has no evidence`);
  }
  const observation = R31_ACCEPTANCE.find((criterion) => criterion.id === 'A5-in-flight-observation');
  assert.equal(observation.required, true, 'the in-flight observation must be mandatory');
  // The preconditions are named and each names its check.
  assert.equal(R31_PRECONDITIONS.length, 5);
  assert.equal(R31_PRECONDITIONS.every((entry) => entry.decidedBy.length > 0), true);
});

test('TK-14/R31: the four arm manifests differ and name the same chain', () => {
  const digests = ['A', 'B', 'C', 'D'].map((armId) => armManifest(armId));
  assert.equal(new Set(digests.map((manifest) => manifest.digest)).size, 4);
  for (const manifest of digests) {
    assert.equal(manifest.block, R31_BLOCK_ID);
    assert.equal(manifest.budget.maxRequests, 64);
    assert.equal(manifest.releaseTrustBasis, null);
  }
});

test('TK-14/R31: the release trust basis stays null', () => {
  assert.equal(R31_RELEASE_TRUST_BASIS, null);
  assert.equal(canonicalPlan().releaseTrustBasis, null);
});

test('TK-14/R31: the readiness record is written once and never silently replaced', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r31-readiness-'));
  try {
    const report = await runPreflight({ skipProbe: true });
    const file = path.join(directory, 'readiness.json');
    const first = await writeReadiness(report, file);
    assert.equal(first.written, true);
    const second = await writeReadiness(report, file);
    assert.equal(second.written, false);
    assert.equal(second.code, 'MCO_R31_READINESS_IDENTICAL');
    const changed = await writeReadiness({ ...report, verdict: 'BLOCKED' }, file);
    assert.equal(changed.written, false);
    assert.equal(changed.code, 'MCO_R31_READINESS_EXISTS');
    const written = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(written.plan.digest, planDigest());
    assert.equal(written.providerRequests, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-14/R31: the preflight blocks on a plan which does not match the code', async () => {
  // The preflight must not report READY when the transport is not the one the
  // plan names. `skipProbe` keeps the check list short; the digest check is
  // static and always runs.
  const report = await runPreflight({ skipProbe: true, ompExe: path.join(REPO, 'does-not-exist.exe') });
  assert.equal(report.verdict, 'BLOCKED');
  assert.ok(report.failedChecks.includes('the-pinned-runtime-is-the-one-on-disk'));
  assert.equal(report.providerRequests, 0);
  assert.equal(report.releaseTrustBasis, null);
});
