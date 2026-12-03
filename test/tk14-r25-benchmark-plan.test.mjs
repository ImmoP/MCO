#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests des **präregistrierten Plans**.
 *
 * Die Tests sichern die Eigenschaften ab, auf denen der Plan beruht:
 *
 * 1. der Plan ist eine **Funktion** des Saatwerts — und sein Digest ist
 *    seine Identität;
 * 2. die **Armreihenfolge** ist je Schicht **exakt balanciert**;
 * 3. die **Slotreihenfolge** ist über die Schichten **gemischt**;
 * 4. das **Budget** ist die Summe der Armbudgets, ohne Überhead;
 * 5. die **Wiederholungszahl** ist die des R20: zwanzig je Schicht.
 *
 * @module test/tk14-r25-benchmark-plan.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  R25_ARMS,
  R25_MAX_REQUESTS,
  R25_REQUESTS_PER_ARM,
  armOrderBalance,
  blockStructure,
  budgetOf,
  buildBenchmarkPlan,
} from '../scripts/tk14-r25-benchmark-plan.mjs';
import { R25_STRATA, R25_TASK_IDS } from '../scripts/tk14-r25-task-suite.mjs';

test('TK-14-R25: the plan is a function of the seed and its digest is its identity', () => {
  const first = buildBenchmarkPlan();
  const second = buildBenchmarkPlan();
  assert.equal(first.digest, second.digest);
  // A different seed is a different experiment.
  const other = buildBenchmarkPlan({ seed: 'another-seed' });
  assert.notEqual(other.digest, first.digest);
  // The plan's own content is the same for the same seed.
  assert.deepEqual(first.cells, second.cells);
});

test('TK-14-R25: the plan holds sixty slots — three strata times twenty repetitions', () => {
  const plan = buildBenchmarkPlan();
  assert.equal(plan.cells.length, 60);
  assert.equal(plan.budget.arms, 120);
  assert.equal(plan.tasks.length, 3);
  assert.deepEqual([...plan.tasks].sort(), [...R25_TASK_IDS].sort());
  // Every stratum carries exactly twenty slots.
  for (const stratum of Object.values(R25_STRATA)) {
    const count = plan.cells.filter((cell) => cell.stratum === stratum).length;
    assert.equal(count, 20, `${stratum} carries twenty slots`);
  }
});

test('TK-14-R25: the arm order is exactly balanced in every stratum', () => {
  const plan = buildBenchmarkPlan();
  const balance = armOrderBalance(plan);
  assert.equal(balance.balanced, true);
  for (const row of balance.rows) {
    assert.equal(row.bypassFirst, 10, `${row.stratum} begins with the bypass arm in ten slots`);
    assert.equal(row.mcoFirst, 10, `${row.stratum} begins with the MCO arm in ten slots`);
  }
});

test('TK-14-R25: the slot order is mixed across the strata', () => {
  const plan = buildBenchmarkPlan();
  const blocks = blockStructure(plan);
  // A long block would let a drift of the host look like an effect of
  // the stratum. The interleaving keeps the blocks short.
  assert.ok(blocks.longest <= 2, `the longest block is ${blocks.longest}`);
});

test('TK-14-R25: the budget is the sum of the arm budgets, without overhead', () => {
  const plan = buildBenchmarkPlan();
  const budget = budgetOf(plan);
  assert.equal(budget.requestsPerArm, R25_REQUESTS_PER_ARM);
  assert.equal(budget.arms, 120);
  assert.equal(budget.hardMaximum, 120 * R25_REQUESTS_PER_ARM);
  assert.equal(budget.hardMaximum, R25_MAX_REQUESTS);
  assert.equal(budget.overhead, 0);
  assert.equal(plan.budget.maxRequests, R25_MAX_REQUESTS);
  assert.equal(plan.budget.overheadRequests, 0);
});

test('TK-14-R25: every slot names both arms, in one order', () => {
  const plan = buildBenchmarkPlan();
  for (const cell of plan.cells) {
    assert.equal(cell.order.length, 2);
    assert.deepEqual([...cell.order].sort(), [R25_ARMS.BYPASS, R25_ARMS.MCO]);
  }
});

test('TK-14-R25: the plan refuses an invalid seed and an invalid repetition count', () => {
  assert.throws(() => buildBenchmarkPlan({ seed: '' }), /MCO_R25_PLAN_INVALID_SEED/);
  assert.throws(() => buildBenchmarkPlan({ repetitions: 0 }), /MCO_R25_PLAN_INVALID_REPETITIONS/);
  assert.throws(() => buildBenchmarkPlan({ repetitions: 1.5 }), /MCO_R25_PLAN_INVALID_REPETITIONS/);
});

test('TK-14-R25: the budget is the sum of the arm budgets, without overhead', () => {
  const plan = buildBenchmarkPlan();
  const budget = budgetOf(plan);
  assert.equal(budget.requestsPerArm, R25_REQUESTS_PER_ARM);
  assert.equal(budget.arms, 120);
  assert.equal(budget.hardMaximum, 120 * R25_REQUESTS_PER_ARM);
  assert.equal(budget.hardMaximum, R25_MAX_REQUESTS);
  assert.equal(budget.overhead, 0);
  assert.equal(plan.budget.maxRequests, R25_MAX_REQUESTS);
  assert.equal(plan.budget.overheadRequests, 0);
});

test('TK-14-R25: a smaller plan is a different experiment', () => {
  const small = buildBenchmarkPlan({ repetitions: 2 });
  assert.equal(small.cells.length, 6);
  assert.notEqual(small.digest, buildBenchmarkPlan().digest);
});
