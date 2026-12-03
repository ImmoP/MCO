#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **Auswertung** der Studie.
 *
 * Die Tests sichern die Eigenschaften ab, auf denen die Auswertung
 * beruht:
 *
 * 1. die **Vorzeichenkonvention** gilt in jedem Paar;
 * 2. ein Paar mit einer **Lücke** geht in **kein** Maß ein — die
 *    Einbeziehung wird **einmal** entschieden;
 * 3. die **Spanne** beweist die Richtung, auch wenn die Zahl es nicht
 *    tut;
 * 4. eine Schicht **ohne** Messung macht M2 **unbestimmt**, nicht null.
 *
 * @module test/tk14-r25-study-analysis.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  analyseStudy,
  classifyStudyPair,
  spanOf,
  verdictOf,
} from '../scripts/tk14-r25-study-analysis.mjs';
import { R25_STRATA } from '../scripts/tk14-r25-task-suite.mjs';

/**
 * Builds an **arm** of a study artefact.
 *
 * @param {object} options the shape of the arm
 * @returns {object} the arm
 */
function armOf({ tokens = 1000, withoutUsage = 0, solved = true, isolated = true, toolCalls = 4, compressions = 0, restores = 0 } = {}) {
  return {
    requestsSpent: 4,
    answered: 4 - withoutUsage,
    withoutUsage,
    aborted: withoutUsage,
    tokens: {
      total: withoutUsage === 0 ? tokens : null,
      knownSum: tokens,
      lowerBound: withoutUsage === 0 ? null : tokens,
      unconfirmedTokens: null,
    },
    observed: {
      inputTokens: tokens - 100,
      outputTokens: 100,
      cacheReadTokens: 500,
      cacheCreationTokens: 0,
      totalTokensIncludingCache: tokens,
      uncachedTokens: tokens - 500,
    },
    agentSteps: { toolCalls, compressions, restoreCalls: restores },
    latencyMs: 1000,
    quality: { taskSucceeded: solved },
    isolation: { isolated },
  };
}

/**
 * Builds a **pair** of a study artefact.
 *
 * @param {object} options the shape of the pair
 * @returns {object} the pair
 */
function pairOf({ taskId = 't-a', stratum = R25_STRATA.LOG_INTENSIVE, repetition = 1, bypass = {}, mco = {} } = {}) {
  return {
    taskId,
    stratum,
    repetition,
    order: ['A', 'B'],
    arms: { A: armOf(bypass), B: armOf(mco) },
  };
}

test('TK-14-R25: the sign convention is positive when the MCO arm spent fewer tokens', () => {
  const entry = classifyStudyPair(pairOf({ bypass: { tokens: 1000 }, mco: { tokens: 600 } }));
  assert.equal(entry.signConvention.savingTokens, 400);
  assert.ok(entry.signConvention.savingTokens > 0);
  assert.ok(Math.abs(
    entry.signConvention.relativeFromDifference - entry.signConvention.relativeFromRatio,
  ) < 1e-12);
});

test('TK-14-R25: a pair with a hole is excluded from both measures', () => {
  const entry = classifyStudyPair(pairOf({
    bypass: { tokens: 1000, withoutUsage: 1 },
    mco: { tokens: 600 },
  }));
  assert.equal(entry.comparable, false);
  assert.ok(entry.failedRules.includes('I1-exact-usage'));
});

test('TK-14-R25: a pair which failed the quality is excluded', () => {
  const entry = classifyStudyPair(pairOf({ bypass: { solved: false } }));
  assert.equal(entry.comparable, false);
  assert.ok(entry.failedRules.includes('I2-quality'));
});

test('TK-14-R25: a pair whose treatment was not isolated is excluded', () => {
  const entry = classifyStudyPair(pairOf({ bypass: { isolated: false } }));
  assert.equal(entry.comparable, false);
  assert.ok(entry.failedRules.includes('I3-isolation'));
});

test('TK-14-R25: the span proves the direction when the number is unknown', () => {
  // The hole sits in the bypass arm: the difference can only shrink, so
  // the saving is at least the lower end of the span.
  const span = spanOf(
    armOf({ tokens: 1000, withoutUsage: 1 }),
    armOf({ tokens: 600 }),
  );
  assert.equal(span.measured, 400);
  assert.equal(span.direction, 'saving');
  assert.ok(span.lower < span.upper);
});

test('TK-14-R25: a hole in the MCO arm shrinks the saving but does not change it', () => {
  // The unknown request of the MCO arm **adds** to its total, so the
  // true difference is **smaller** than the measured one. The span runs
  // from `measured − unknown` up to `measured` — and the saving stays
  // positive across the whole span.
  const span = spanOf(
    armOf({ tokens: 1000 }),
    armOf({ tokens: 600, withoutUsage: 1 }),
  );
  assert.equal(span.measured, 400);
  assert.ok(span.lower < span.upper);
  assert.equal(span.direction, 'saving');
});


test('TK-14-R25: M1 holds only the compressible strata', () => {
  const study = {
    pairs: [
      pairOf({ taskId: 't-log', stratum: R25_STRATA.LOG_INTENSIVE, bypass: { tokens: 1000 }, mco: { tokens: 600 } }),
      pairOf({ taskId: 't-table', stratum: R25_STRATA.STRUCTURED_LARGE, bypass: { tokens: 1000 }, mco: { tokens: 600 } }),
      pairOf({ taskId: 't-small', stratum: R25_STRATA.NON_COMPRESSIBLE, bypass: { tokens: 1000 }, mco: { tokens: 1000 } }),
    ],
  };

  const analysis = analyseStudy(study);
  assert.equal(analysis.measures.conditional.includedPairs, 2);
  assert.equal(analysis.measures.conditional.savingTokens, 800);
  assert.ok(analysis.measures.conditional.relative > 0);
});

test('TK-14-R25: M2 is unstated when a stratum carries no measurement', () => {
  const study = {
    pairs: [
      pairOf({ taskId: 't-log', stratum: R25_STRATA.LOG_INTENSIVE, bypass: { tokens: 1000 }, mco: { tokens: 600 } }),
      pairOf({ taskId: 't-table', stratum: R25_STRATA.STRUCTURED_LARGE, bypass: { tokens: 1000, withoutUsage: 1 }, mco: { tokens: 600 } }),
      pairOf({ taskId: 't-small', stratum: R25_STRATA.NON_COMPRESSIBLE, bypass: { tokens: 1000 }, mco: { tokens: 1000 } }),
    ],
  };
  const analysis = analyseStudy(study);
  assert.equal(analysis.measures.overall.complete, false);
  assert.equal(analysis.measures.overall.overall, null);
  // The weighted mean over the **measured** strata is reported beside it.
  assert.ok(analysis.measures.overall.weightedMean !== null);
});

test('TK-14-R25: the claim needs a direction in both measures and the minimum effect', () => {
  const measures = {
    conditional: { relative: 0.2, savingTokens: 200, includedPairs: 10 },
    overall: { overall: 0.1, weightedMean: 0.1, complete: true },
  };
  assert.equal(verdictOf(measures).claimAllowed, true);
  // Below the minimum effect of 10 % there is no claim.
  const weak = {
    conditional: { relative: 0.05, savingTokens: 50, includedPairs: 10 },
    overall: { overall: 0.1, weightedMean: 0.1, complete: true },
  };
  assert.equal(verdictOf(weak).claimAllowed, false);
  // An unstated overall measure blocks the claim as well.
  const partial = {
    conditional: { relative: 0.2, savingTokens: 200, includedPairs: 10 },
    overall: { overall: null, weightedMean: 0.2, complete: false },
  };
  assert.equal(verdictOf(partial).claimAllowed, false);
});

test('TK-14-R25: the analysis counts the exclusions, the balance and the steps', () => {
  const study = {
    pairs: [
      pairOf({ bypass: { tokens: 1000, toolCalls: 5, compressions: 0 }, mco: { tokens: 600, toolCalls: 6, compressions: 2, restores: 1 } }),
      pairOf({ repetition: 2, bypass: { tokens: 1000, withoutUsage: 1 }, mco: { tokens: 600 } }),
    ],
  };
  const analysis = analyseStudy(study);
  assert.equal(analysis.exclusions['I1-exact-usage'], 1);
  assert.equal(analysis.balance.A.requests, 8);
  assert.equal(analysis.balance.B.requests, 8);
  assert.equal(analysis.balance.A.unknown, 1);
  assert.equal(analysis.steps.bypassToolCalls, 9);
  assert.equal(analysis.steps.mcoToolCalls, 10);
  assert.equal(analysis.steps.mcoRestores, 1);
  assert.equal(analysis.steps.mcoCompressions, 2);
});
