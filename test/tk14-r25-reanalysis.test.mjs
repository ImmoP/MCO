#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **unabhängigen Nachanalyse**.
 *
 * Die Tests sichern die Invarianten ab, die der R25 gegen den R24-Lauf
 * gestellt hat:
 *
 * 1. die **Vorzeichenkonvention** ist in jedem Paar widerspruchsfrei;
 * 2. die **Nenner** sind der Bypass-Arm desselben Paares;
 * 3. die **Ausschlüsse** sind einzeln klassifiziert und **kein** Paar
 *    verschwindet;
 * 4. die vier **Zählungen** stimmen überein;
 * 5. **nichts** wird rekonstruiert.
 *
 * @module test/tk14-r25-reanalysis.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  R25_EXCLUSION,
  aggregateOf,
  classifyPair,
  reconcileRun,
  reanalyse,
} from '../scripts/tk14-r25-reanalysis.mjs';

const USAGE = Object.freeze({
  inputTokens: 1000,
  outputTokens: 100,
  cacheReadTokens: 400,
  cacheCreationTokens: 0,
  reportedTotalTokens: 1100,
});

/**
 * Builds a **pair** for the tests.
 *
 * @param {object} options the shape of the pair
 * @returns {object} the pair
 */
function pairOf({ taskId = 't-a', repetition = 1, bypassTokens, mcoTokens, bypassHole = 0, mcoHole = 0, bypassSolved = true, mcoSolved = true } = {}) {
  const attempts = (tokens, holes) => {
    const list = [];
    if (tokens !== null) {
      list.push({ spent: true, outcome: 'ok', status: 200, dispatched: true, usage: { ...USAGE, reportedTotalTokens: tokens, inputTokens: tokens - USAGE.outputTokens, outputTokens: USAGE.outputTokens, cacheReadTokens: 0 } });
    }
    for (let index = 0; index < holes; index += 1) {
      list.push({ spent: true, outcome: 'abandoned', status: null, dispatched: true });
    }
    return list;
  };
  return {
    taskId,
    repetition,
    order: ['A', 'B'],
    arms: {
      A: {
        quality: { taskSucceeded: bypassSolved },
        record: { budgetArm: `A${repetition}`, ledger: { attempts: attempts(bypassTokens, bypassHole) } },
      },
      B: {
        quality: { taskSucceeded: mcoSolved },
        record: { budgetArm: `B${repetition}`, ledger: { attempts: attempts(mcoTokens, mcoHole) } },
      },
    },
  };
}

test('TK-14-R25: the sign convention is positive when the MCO arm spent fewer tokens', () => {
  const entry = classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600 }));
  assert.equal(entry.signConvention.savingTokens, 500);
  assert.ok(entry.signConvention.savingTokens > 0);
  assert.ok(Math.abs(entry.signConvention.relativeFromDifference - entry.signConvention.relativeFromRatio) < 1e-12);
  assert.equal(entry.signConvention.consistent, true);
});

test('TK-14-R25: the sign convention is negative when the MCO arm spent more', () => {
  const entry = classifyPair(pairOf({ bypassTokens: 600, mcoTokens: 1100 }));
  assert.equal(entry.signConvention.savingTokens, -500);
  assert.ok(entry.signConvention.savingTokens < 0);
  assert.equal(entry.signConvention.consistent, true);
});

test('TK-14-R25: the denominator is the bypass arm of the same pair', () => {
  const entry = classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600 }));
  assert.equal(entry.denominator, 1100);
  // The relative effect is the saving over the bypass arm.
  assert.equal(entry.signConvention.relativeFromDifference, 500 / 1100);
});

test('TK-14-R25: a pair without a hole in either arm is comparable', () => {
  const entry = classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600 }));
  assert.equal(entry.exclusion, null);
  assert.equal(entry.comparable, true);
});

test('TK-14-R25: every exclusion reason is named', () => {
  assert.equal(
    classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600, bypassHole: 1 })).exclusion,
    R25_EXCLUSION.HOLE_IN_BYPASS,
  );
  assert.equal(
    classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600, mcoHole: 1 })).exclusion,
    R25_EXCLUSION.HOLE_IN_MCO,
  );
  assert.equal(
    classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600, bypassHole: 1, mcoHole: 1 })).exclusion,
    R25_EXCLUSION.HOLE_IN_BOTH,
  );
  assert.equal(
    classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600, bypassSolved: false })).exclusion,
    R25_EXCLUSION.QUALITY_FAILED,
  );
});

test('TK-14-R25: an excluded pair keeps its figures — it is not dropped', () => {
  const entry = classifyPair(pairOf({ bypassTokens: 1100, mcoTokens: 600, bypassHole: 1 }));
  assert.equal(entry.comparable, false);
  // The measured difference is still reported, together with the span.
  assert.equal(entry.signConvention.savingTokens, 500);
  assert.notEqual(entry.span.lower, null);
});

test('TK-14-R25: the aggregate counts every pair, comparable or not', () => {
  const classifications = [
    classifyPair(pairOf({ taskId: 't-a', repetition: 1, bypassTokens: 1100, mcoTokens: 600 })),
    classifyPair(pairOf({ taskId: 't-a', repetition: 2, bypassTokens: 1100, mcoTokens: 600, bypassHole: 1 })),
    classifyPair(pairOf({ taskId: 't-b', repetition: 1, bypassTokens: 1100, mcoTokens: 600 })),
  ];
  const aggregate = aggregateOf(classifications);
  assert.equal(aggregate.totalPairs, 3);
  assert.equal(aggregate.comparablePairs, 2);
  // The pooled figure weights every comparable pair by its size.
  assert.equal(aggregate.pooled.bypassTokens, 2200);
  assert.equal(aggregate.pooled.mcoTokens, 1200);
  assert.equal(aggregate.pooled.savingTokens, 1000);
  // The equal-task figure weights every task once. The task with an
  // excluded pair contributes **nothing** — its mean is over one pair.
  assert.equal(aggregate.equalTask.participatingTasks, 2);
  assert.equal(aggregate.equalTask.meanSavingTokens, 500);
});

test('TK-14-R25: a task without a comparable pair contributes nothing to the equal-task figure', () => {
  const classifications = [
    classifyPair(pairOf({ taskId: 't-a', repetition: 1, bypassTokens: 1100, mcoTokens: 600 })),
    classifyPair(pairOf({ taskId: 't-b', repetition: 1, bypassTokens: 1100, mcoTokens: 600, bypassHole: 1 })),
  ];
  const aggregate = aggregateOf(classifications);
  assert.equal(aggregate.equalTask.participatingTasks, 1);
  assert.equal(aggregate.equalTask.meanSavingTokens, 500);
  // The pooled figure, by contrast, is over the one comparable pair.
  assert.equal(aggregate.pooled.savingTokens, 500);
});

test('TK-14-R25: the reconciliation adds up and never imputes', () => {
  const pilot = {
    ledger: { requests: 3 },
    pairs: [pairOf({ bypassTokens: 1100, mcoTokens: 600, bypassHole: 1 })],
  };
  const reconciliation = reconcileRun(pilot);
  // Arm A: one confirmed + one hole. Arm B: one confirmed.
  assert.equal(reconciliation.totals.permits, 3);
  assert.equal(reconciliation.totals.dispatched, 3);
  assert.equal(reconciliation.totals.confirmed, 2);
  assert.equal(reconciliation.totals.unconfirmed, 1);
  assert.equal(reconciliation.totals.unconfirmedTokens, null);
  assert.equal(reconciliation.agreement.permitsEqualSpent, true);
  assert.equal(reconciliation.agreement.spentEqualDispatchedPlusNotDispatched, true);
  assert.equal(reconciliation.agreement.confirmedPlusUnconfirmedEqualDispatched, true);
  assert.equal(reconciliation.agreement.everyArmConsistent, true);
});

test('TK-14-R25: the re-analysis reports its invariants', () => {
  const pilot = {
    plan: { digest: 'x', executedCells: 1 },
    ledger: { requests: 2 },
    pairs: [pairOf({ bypassTokens: 1100, mcoTokens: 600 })],
  };
  const reanalysis = reanalyse(pilot);
  assert.equal(reanalysis.invariants.signConsistent, true);
  assert.equal(reanalysis.invariants.noReconstruction, true);
  assert.equal(reanalysis.invariants.ledgerAgrees, true);
  assert.equal(reanalysis.invariants.everyArmConsistent, true);
  assert.equal(reanalysis.releaseTrustBasis, null);
});
