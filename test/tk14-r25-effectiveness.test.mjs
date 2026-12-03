#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **zwei Wirksamkeitsmaße**.
 *
 * Die Tests sichern die Eigenschaften ab, auf denen die beiden Maße
 * beruhen:
 *
 * 1. ein Paar, das eine Einchlussregel verfehlt, geht in **keinem** der
 *    beiden Maße ein — es gibt keinen Cherry-Picking-Pfad;
 * 2. **M1** enthält nur die Schichten, in denen MCO wirken kann;
 * 3. **M2** enthält **alle** Schichten der vorab festgelegten Mischung,
 *    und eine Schicht ohne Messung macht die Gesamtzahl **unbestimmt**
 *    statt zu null;
 * 4. die Vorzeichenkonvention gilt in beiden Maßen: **positiv** heißt
 *    Ersparnis.
 *
 * @module test/tk14-r25-effectiveness.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  R25_COMPRESSIBLE_STRATA,
  effectOf,
  inclusionOf,
  measuresOf,
} from '../scripts/tk14-r25-effectiveness.mjs';
import { R25_MIX, R25_STRATA } from '../scripts/tk14-r25-task-suite.mjs';

/**
 * Builds an **arm** for the tests.
 *
 * The arm carries the **count** of the requests without a usage: the
 * inclusion rule I1 is decided from it.
 *
 * @param {object} options the shape of the arm
 * @returns {object} the arm
 */
function armOf({ tokens = 1100, unknown = 0 } = {}) {
  return {
    tokens: {
      total: unknown === 0 ? tokens : null,
      knownSum: tokens,
      lowerBound: unknown === 0 ? null : tokens,
    },
    withoutUsage: unknown,
  };
}

/**
 * Builds a **classified pair** for the tests.
 *
 * @param {object} options the shape of the pair
 * @returns {object} the pair
 */
function entryOf({
  taskId = 't-a', repetition = 1, bypassTokens = 1100, mcoTokens = 600,
  solved = true, isolated = true, bypassUnknown = 0, mcoUnknown = 0,
} = {}) {
  return {
    taskId,
    repetition,
    exclusion: null,
    comparable: true,
    solvedA: solved,
    solvedB: solved,
    denominator: bypassTokens,
    bypass: armOf({ tokens: bypassTokens, unknown: bypassUnknown }),
    mco: armOf({ tokens: mcoTokens, unknown: mcoUnknown }),
    signConvention: { savingTokens: bypassTokens - mcoTokens },
    isolation: { isolated },
  };
}

const STRATA = {
  't-log': R25_STRATA.LOG_INTENSIVE,
  't-table': R25_STRATA.STRUCTURED_LARGE,
  't-small': R25_STRATA.NON_COMPRESSIBLE,
};

test('TK-14-R25: a pair which misses a rule is named with the rule', () => {
  const verdict = inclusionOf(entryOf({ bypassUnknown: 1 }));
  assert.equal(verdict.included, false);
  assert.deepEqual(verdict.failed, ['I1-exact-usage']);
});

test('TK-14-R25: a pair which fails the quality is named', () => {
  const verdict = inclusionOf(entryOf({ solved: false }));
  assert.equal(verdict.included, false);
  assert.ok(verdict.failed.includes('I2-quality'));
});

test('TK-14-R25: a pair whose treatment was not isolated is named', () => {
  const verdict = inclusionOf(entryOf({ isolated: false }));
  assert.equal(verdict.included, false);
  assert.deepEqual(verdict.failed, ['I3-isolation']);
});

test('TK-14-R25: a clean pair passes every rule', () => {
  const verdict = inclusionOf(entryOf());
  assert.equal(verdict.included, true);
  assert.deepEqual(verdict.failed, []);
});

test('TK-14-R25: the effect is positive when the MCO arm spent fewer tokens', () => {
  assert.ok(effectOf(entryOf({ bypassTokens: 1100, mcoTokens: 600 })) > 0);
  assert.ok(effectOf(entryOf({ bypassTokens: 600, mcoTokens: 1100 })) < 0);
  assert.equal(effectOf(entryOf({ bypassTokens: 0, mcoTokens: 0 })), null);
});

test('TK-14-R25: the conditional measure holds only the compressible strata', () => {
  const entries = [
    entryOf({ taskId: 't-log', bypassTokens: 1100, mcoTokens: 600 }),
    entryOf({ taskId: 't-table', bypassTokens: 1100, mcoTokens: 600 }),
    entryOf({ taskId: 't-small', bypassTokens: 1100, mcoTokens: 1100 }),
  ];
  const measures = measuresOf(entries, { stratumOf: STRATA });
  // Only the two compressible strata enter M1.
  assert.equal(measures.conditional.includedPairs, 2);
  assert.equal(measures.conditional.bypassTokens, 2200);
  assert.equal(measures.conditional.mcoTokens, 1200);
  assert.equal(measures.conditional.savingTokens, 1000);
  assert.ok(measures.conditional.relative > 0);
});

test('TK-14-R25: the overall measure holds every stratum of the mix', () => {
  const entries = [
    entryOf({ taskId: 't-log', bypassTokens: 1100, mcoTokens: 600 }),
    entryOf({ taskId: 't-table', bypassTokens: 1100, mcoTokens: 600 }),
    entryOf({ taskId: 't-small', bypassTokens: 1100, mcoTokens: 1100 }),
  ];
  const measures = measuresOf(entries, { stratumOf: STRATA });
  assert.equal(measures.overall.complete, true);
  assert.equal(measures.overall.contributions.length, 3);
  // The third stratum contributes its weight with a **zero** effect — the
  // treatment cannot act there, and that is a fact, not a gap.
  const small = measures.overall.contributions
    .find((entry) => entry.stratum === R25_STRATA.NON_COMPRESSIBLE);
  assert.equal(small.meanEffect, 0);
  assert.equal(small.contribution, 0);
  // The overall effect is the weighted mean of the stratum effects.
  const expected = (1 / 3) * (500 / 1100) + (1 / 3) * (500 / 1100) + (1 / 3) * 0;
  assert.ok(Math.abs(measures.overall.overall - expected) < 1e-12);
});

test('TK-14-R25: a stratum without a measurement leaves the overall figure unstated', () => {
  const entries = [
    entryOf({ taskId: 't-log', bypassTokens: 1100, mcoTokens: 600 }),
    entryOf({ taskId: 't-table', bypassTokens: 1100, mcoTokens: 600 }),
    // The third stratum has **no** included pair at all.
    entryOf({ taskId: 't-small', bypassUnknown: 1, mcoUnknown: 1 }),
  ];
  const measures = measuresOf(entries, { stratumOf: STRATA });
  assert.equal(measures.overall.complete, false);
  assert.equal(measures.overall.overall, null);
  // The weighted mean over the **measured** strata is still reported — it
  // is beside the figure, not a substitute for it.
  assert.ok(measures.overall.weightedMean !== null);
});

test('TK-14-R25: an excluded pair enters neither measure', () => {
  const entries = [
    entryOf({ taskId: 't-log', bypassTokens: 1100, mcoTokens: 600 }),
    entryOf({ taskId: 't-log', repetition: 2, bypassTokens: 1100, mcoTokens: 600, bypassUnknown: 1 }),
    entryOf({ taskId: 't-table', bypassTokens: 1100, mcoTokens: 600 }),
    entryOf({ taskId: 't-small', bypassTokens: 1100, mcoTokens: 1100 }),
  ];
  const measures = measuresOf(entries, { stratumOf: STRATA });
  // The excluded pair is in **neither** measure.
  assert.equal(measures.conditional.includedPairs, 2);
  assert.equal(measures.conditional.bypassTokens, 2200);
  // And the per-stratum figure counts it as excluded.
  assert.equal(measures.byStratum[R25_STRATA.LOG_INTENSIVE].pairs, 2);
  assert.equal(measures.byStratum[R25_STRATA.LOG_INTENSIVE].includedPairs, 1);
  assert.equal(measures.byStratum[R25_STRATA.LOG_INTENSIVE].excludedPairs, 1);
  assert.equal(measures.byStratum[R25_STRATA.LOG_INTENSIVE].exclusions['I1-exact-usage'], 1);
});

test('TK-14-R25: the two compressible strata are the ones of the suite', () => {
  assert.deepEqual([...R25_COMPRESSIBLE_STRATA].sort(), [
    R25_STRATA.LOG_INTENSIVE,
    R25_STRATA.STRUCTURED_LARGE,
  ].sort());
});

test('TK-14-R25: the mix and the measures are required', () => {
  assert.throws(() => measuresOf(null), /MCO_R25_EFFECT_PAIRS_REQUIRED/);
  assert.throws(() => measuresOf([], { mix: null }), /MCO_R25_EFFECT_MIX_REQUIRED/);
});

test('TK-14-R25: the default mix is the pre-registered one', () => {
  const entries = [
    entryOf({ taskId: 't-log' }),
    entryOf({ taskId: 't-table' }),
    entryOf({ taskId: 't-small' }),
  ];
  const withDefault = measuresOf(entries, { stratumOf: STRATA });
  const withExplicit = measuresOf(entries, { stratumOf: STRATA, mix: R25_MIX });
  assert.equal(withDefault.overall.overall, withExplicit.overall.overall);
});
