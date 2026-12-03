#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **Aufgaben-Suite**.
 *
 * Die Tests sichern die Eigenschaften ab, auf denen die Suite beruht:
 *
 * 1. die **Komprimierbarkeit** jeder Aufgabe ist **gemessen**, nicht
 *    behauptet — und die gemessene Schicht stimmt mit der deklarierten
 *    überein;
 * 2. die **Schichten** sind **getrennt**: eine compressible Aufgabe ist
 *    keine nicht-compressible;
 * 3. die **Einheitsregeln** sind **vorab** festgelegt und **unverändert**;
 * 4. die **Mischung** der Schichten ist **vorab** festgelegt und
 *    summiert sich zu eins;
 * 5. die **Dateien** sind **deterministisch**: zwei Aufrufe liefern
 *    dieselben Bytes.
 *
 * @module test/tk14-r25-task-suite.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  R25_EVALUATION,
  R25_INCLUSION,
  R25_MIX,
  R25_REPETITIONS_PER_STRATUM,
  R25_SEED,
  R25_STRATA,
  R25_TASKS,
  R25_TASK_IDS,
  filesOf,
  taskOf,
} from '../scripts/tk14-r25-task-suite.mjs';
import { probeWorkspace, stratumOf } from '../scripts/tk14-r25-stratum-probe.mjs';

test('TK-14-R25: the suite has one task per stratum', () => {
  assert.equal(R25_TASKS.length, 3);
  assert.equal(R25_TASK_IDS.length, 3);
  const strata = R25_TASKS.map((task) => task.stratum);
  assert.deepEqual([...new Set(strata)].sort(), [
    R25_STRATA.LOG_INTENSIVE,
    R25_STRATA.NON_COMPRESSIBLE,
    R25_STRATA.STRUCTURED_LARGE,
  ].sort());
});

test('TK-14-R25: the compressibility of every task is measured and matches its stratum', async () => {
  for (const task of R25_TASKS) {
    const files = filesOf(task.taskId);
    const probe = await probeWorkspace(files);
    const measured = stratumOf(probe, task.kind);
    assert.equal(measured, task.stratum, `${task.taskId} measures as ${measured}`);
  }
});

test('TK-14-R25: the two compressible strata really compress', async () => {
  for (const task of R25_TASKS) {
    const probe = await probeWorkspace(filesOf(task.taskId));
    if (task.stratum === R25_STRATA.NON_COMPRESSIBLE) {
      // The third stratum exists precisely to measure the case in which
      // MCO **cannot** act. A task which compresses would destroy the
      // stratum.
      assert.equal(probe.compressible, false, `${task.taskId} must not be compressible`);
      assert.equal(probe.compressibleFiles, 0);
      continue;
    }
    assert.equal(probe.compressible, true, `${task.taskId} must be compressible`);
    assert.ok(probe.compressibleFiles >= 1);
    // The compression must be **worthwhile**: the ratio is the size of
    // the compressed output over the size of the original.
    assert.ok(probe.ratio < 0.8, `${task.taskId} compresses to ${probe.ratio}`);
  }
});

test('TK-14-R25: the strata are separated — no task of one stratum is compressible like another', async () => {
  const probes = [];
  for (const task of R25_TASKS) {
    probes.push({ task, probe: await probeWorkspace(filesOf(task.taskId)) });
  }
  const compressible = probes.filter((entry) => entry.probe.compressible);
  const inert = probes.filter((entry) => !entry.probe.compressible);
  assert.equal(compressible.length, 2);
  assert.equal(inert.length, 1);
});

test('TK-14-R25: the inclusion rules are fixed before the run', () => {
  assert.equal(R25_INCLUSION.length, 4);
  assert.deepEqual(R25_INCLUSION.map((rule) => rule.id), [
    'I1-exact-usage',
    'I2-quality',
    'I3-isolation',
    'I4-plan',
  ]);
  // Every rule carries a **text**: a rule without a text cannot be
  // applied by anybody else.
  for (const rule of R25_INCLUSION) {
    assert.equal(typeof rule.rule, 'string');
    assert.ok(rule.rule.length > 10, `${rule.id} states its rule`);
  }
});

test('TK-14-R25: the evaluation rules are fixed before the run', () => {
  assert.equal(R25_EVALUATION.length, 6);
  assert.deepEqual(R25_EVALUATION.map((rule) => rule.id), [
    'E1-primary-metric',
    'E2-effect-size',
    'E3-aggregation',
    'E4-conditional',
    'E5-overall',
    'E6-no-imputation',
  ]);
});

test('TK-14-R25: the pre-registered mix of the strata sums to one', () => {
  const sum = Object.values(R25_MIX).reduce((total, weight) => total + weight, 0);
  assert.ok(Math.abs(sum - 1) < 1e-12, `the mix sums to ${sum}`);
  // Every stratum of the suite has a weight.
  for (const stratum of Object.values(R25_STRATA)) {
    assert.equal(typeof R25_MIX[stratum], 'number', `${stratum} has a weight`);
  }
});

test('TK-14-R25: the repetitions are the twenty the R20 requires', () => {
  assert.equal(R25_REPETITIONS_PER_STRATUM, 20);
});

test('TK-14-R25: the seed names the experiment', () => {
  assert.equal(R25_SEED, 'mco-r25-autonomous-effectiveness-v1');
});

test('TK-14-R25: the files of a task are deterministic', () => {
  for (const taskId of R25_TASK_IDS) {
    const first = filesOf(taskId);
    const second = filesOf(taskId);
    assert.deepEqual(Object.keys(first), Object.keys(second));
    for (const key of Object.keys(first)) {
      assert.equal(first[key], second[key], `${taskId}/${key} is deterministic`);
    }
  }
});

test('TK-14-R25: an unknown task is refused', () => {
  assert.throws(() => filesOf('nope'), /MCO_R25_TASK_UNKNOWN/);
  assert.throws(() => taskOf('nope'), /MCO_R25_TASK_UNKNOWN/);
});

test('TK-14-R25: the tasks carry their own limits and palette', () => {
  for (const task of R25_TASKS) {
    assert.ok(task.limits.maxToolCalls > 0);
    assert.ok(task.limits.maxTurns > 0);
    assert.ok(task.limits.maxWallClockMs > 0);
    assert.ok(task.toolPalette.length > 0);
    assert.ok(task.prompt.length > 20);
  }
});
