/**
 * TK-14 / E3 Nr. 12 — the **isolation gate** and the **usage completeness**.
 *
 * These are deterministic, offline unit tests of the two rules which the
 * twelfth E3 release depends on:
 *
 * 1. the **start gate** of the live run refuses a pair whose treatment
 *    was not proven isolated, and it refuses **before** any external
 *    request, and
 * 2. the **evaluation** never reports a token change for a pair whose
 *    provider usage is incomplete — a request which reported no usage
 *    leaves a hole in the sum, and the sum is a lower bound.
 *
 * They start no OMP process, open no socket and contact no provider.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  LIVE_CLASSES,
  compareArms,
  evaluateArm,
  lowerBoundAnalysis,
  tokensOf,
} from '../scripts/tk14-e3-11-live-evaluation.mjs';
import {
  R15_RUN_CODES,
  isolationGate,
} from '../scripts/tk14-r15-controlled-run.mjs';

/**
 * The **evidence** of an arm, as the isolation preflight reports it.
 *
 * @param {object} options
 * @returns {object} the evidence
 */
function armEvidence({
  treatment = false,
  compressionApplied = 0,
  storeWrites = 0,
  referencesPublished = 0,
  markers = 0,
} = {}) {
  return {
    arm: treatment ? 'mco' : 'bypass',
    transportLoaded: true,
    mcoInstalled: treatment,
    hookObserved: treatment ? 1 : 0,
    compressionApplied,
    storeWrites,
    referencesPublished,
    markers,
    storeFiles: treatment ? 1 : 0,
  };
}

/**
 * A **green** isolation report.
 *
 * @param {object} [options]
 * @returns {object} the report
 */
function greenReport(options = {}) {
  return {
    ok: true,
    ompSha256: '753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19',
    arms: {
      bypass: armEvidence(),
      mco: armEvidence({
        treatment: true,
        compressionApplied: 1,
        storeWrites: 1,
        referencesPublished: 1,
        markers: 2,
      }),
    },
    negative: {
      detected: true,
      refused: true,
      refusalCode: R15_RUN_CODES.TREATMENT_CONTAMINATED,
      externalRequests: 0,
    },
    ...options,
  };
}

test('the isolation gate refuses a missing proof', () => {
  const verdict = isolationGate(null);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, R15_RUN_CODES.ISOLATION_NOT_PROVEN);
});

test('the isolation gate refuses a report of another host', () => {
  const verdict = isolationGate(greenReport({ ompSha256: '0'.repeat(64) }));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, R15_RUN_CODES.ISOLATION_NOT_PROVEN);
});

test('the isolation gate refuses a host whose version contradicts its digest', () => {
  // The digest belongs to `omp/18.20.3`; a report which names another
  // version for it is a host which was replaced under a familiar
  // version number.
  const verdict = isolationGate(greenReport({ ompVersion: '18.22.0' }));
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, R15_RUN_CODES.ISOLATION_NOT_PROVEN);
});

test('the isolation gate accepts the qualified host of the registry', () => {
  const verdict = isolationGate(greenReport({
    ompSha256: '3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7',
    ompVersion: '18.22.0',
  }));
  assert.equal(verdict.ok, true);
});

test('the isolation gate refuses a contaminated bypass arm', () => {
  const report = greenReport();
  report.arms.bypass = armEvidence({
    treatment: true,
    compressionApplied: 3,
    storeWrites: 3,
    referencesPublished: 3,
    markers: 6,
  });
  const verdict = isolationGate(report);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, R15_RUN_CODES.TREATMENT_CONTAMINATED);
});

test('the isolation gate refuses a bypass arm with a marker only', () => {
  const report = greenReport();
  report.arms.bypass = armEvidence({ markers: 1 });
  const verdict = isolationGate(report);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, R15_RUN_CODES.TREATMENT_CONTAMINATED);
});

test('the isolation gate refuses an MCO arm without compression', () => {
  const report = greenReport();
  report.arms.mco = armEvidence({ treatment: true });
  const verdict = isolationGate(report);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, R15_RUN_CODES.ISOLATION_NOT_PROVEN);
});

test('the isolation gate refuses a pair whose negative test never failed', () => {
  const report = greenReport();
  report.negative = {
    detected: true,
    refused: false,
    refusalCode: null,
    externalRequests: 3,
  };
  const verdict = isolationGate(report);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, R15_RUN_CODES.ISOLATION_NOT_PROVEN);
});

test('the isolation gate accepts an isolated pair', () => {
  const verdict = isolationGate(greenReport());
  assert.equal(verdict.ok, true);
  assert.equal(verdict.code, null);
});

test('the token figures are incomplete when a request reported no usage', () => {
  const usages = [{ inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, reportedTotalTokens: 110 }];
  const complete = tokensOf(usages);
  assert.equal(complete.complete, true);
  assert.equal(complete.lowerBound, false);
  const incomplete = tokensOf(usages, { withoutUsage: 1 });
  assert.equal(incomplete.complete, false);
  assert.equal(incomplete.lowerBound, true);
  assert.equal(incomplete.withoutUsage, 1);
  // The figures are the provider's own: they are not estimated and not
  // completed by the missing request.
  assert.equal(incomplete.totalTokensIncludingCache, 110);
});

test('an arm with a request without usage is not complete', () => {
  const arm = evaluateArm({ budgetArm: 'A', arm: 'bypass', hostRan: true }, [
    {
      index: 0, purpose: 'agent-turn', outcome: 'ok', spent: true,
      usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheCreationTokens: 0, reportedTotalTokens: 11 },
    },
    {
      index: 1, purpose: 'agent-turn', outcome: 'reserved', spent: true, usage: null,
    },
  ]);
  assert.equal(arm.requests, 2);
  assert.equal(arm.usage.complete, false);
  assert.equal(arm.usage.withoutUsage, 1);
  assert.equal(arm.tokens.complete, false);
  assert.equal(arm.tokens.lowerBound, true);
});

test('a pair with an incomplete usage is invalid and reports no token change', () => {
  const record = { budgetArm: 'A', arm: 'bypass', hostRan: true, quality: { taskStatus: 'solved' } };
  const attempts = [
    {
      index: 0, purpose: 'agent-turn', outcome: 'ok', spent: true,
      usage: { inputTokens: 500, outputTokens: 50, cacheReadTokens: 0, cacheCreationTokens: 0, reportedTotalTokens: 550 },
    },
    {
      index: 1, purpose: 'agent-turn', outcome: 'reserved', spent: true, usage: null,
    },
  ];
  const armA = evaluateArm(record, attempts, {
    registered: false,
    diagnosis: { compressionApplied: 0 },
  });
  const armB = evaluateArm(
    { budgetArm: 'B', arm: 'mco', hostRan: true, quality: { taskStatus: 'solved' } },
    [{
      index: 2, purpose: 'agent-turn', outcome: 'ok', spent: true,
      usage: { inputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheCreationTokens: 0, reportedTotalTokens: 110 },
    }],
    { registered: true, diagnosis: { compressionApplied: 1 } },
  );
  const comparison = compareArms(armA, armB);
  assert.equal(comparison.class, LIVE_CLASSES.INVALID);
  assert.equal(comparison.measured, false);
  assert.equal(comparison.absolute, null);
  assert.equal(comparison.relative, null);
  assert.equal(comparison.complete, false);
  // The isolation of the treatment was proven — the missing usage is
  // the only defect, and it is named.
  assert.equal(comparison.treatment.isolated, true);
  assert.match(comparison.reason, /reported no usage/);
});

test('a pair with a complete usage and an isolated treatment is a token saving', () => {
  const usage = (input) => ({
    inputTokens: input, outputTokens: 10, cacheReadTokens: 0,
    cacheCreationTokens: 0, reportedTotalTokens: input + 10,
  });
  const armA = evaluateArm(
    { budgetArm: 'A', arm: 'bypass', hostRan: true, quality: { taskStatus: 'solved' } },
    [{ index: 0, purpose: 'agent-turn', outcome: 'ok', spent: true, usage: usage(500) }],
    { registered: false, diagnosis: { compressionApplied: 0 } },
  );
  const armB = evaluateArm(
    { budgetArm: 'B', arm: 'mco', hostRan: true, quality: { taskStatus: 'solved' } },
    [{ index: 1, purpose: 'agent-turn', outcome: 'ok', spent: true, usage: usage(100) }],
    { registered: true, diagnosis: { compressionApplied: 1 } },
  );
  const comparison = compareArms(armA, armB);
  assert.equal(comparison.class, LIVE_CLASSES.TOKEN_SAVING);
  assert.equal(comparison.measured, true);
  assert.equal(comparison.absolute, -400);
});

test('the lower bounds keep the exact token change unknown', () => {
  const usage = (total) => ({
    inputTokens: total, outputTokens: 0, cacheReadTokens: 0,
    cacheCreationTokens: 0, reportedTotalTokens: total,
  });
  const armA = evaluateArm(
    { budgetArm: 'A', arm: 'bypass', hostRan: true, quality: { taskStatus: 'solved' } },
    [
      { index: 0, purpose: 'agent-turn', outcome: 'ok', spent: true, usage: usage(22_749) },
      { index: 1, purpose: 'agent-turn', outcome: 'reserved', spent: true, usage: null },
    ],
  );
  const armB = evaluateArm(
    { budgetArm: 'B', arm: 'mco', hostRan: true, quality: { taskStatus: 'solved' } },
    [{ index: 2, purpose: 'agent-turn', outcome: 'ok', spent: true, usage: usage(6_509) }],
  );
  const bounds = lowerBoundAnalysis(armA, armB);
  assert.equal(bounds.exactTokenChange, 'UNKNOWN');
  assert.equal(bounds.measuredTotalTokens.armA, 22_749);
  assert.equal(bounds.measuredTotalTokens.armB, 6_509);
  assert.equal(bounds.missingUsage.armA, 1);
  assert.equal(bounds.missingUsage.armB, 0);
  assert.equal(bounds.conservativeAbsoluteTokenSavingLowerBound, 16_240);
  assert.equal(bounds.conservativeRelativeTokenSavingLowerBoundPercent, (16_240 / 22_749) * 100);
  assert.equal(bounds.valid, true);
});

test('the lower bounds reject an unusable bypass total', () => {
  const bounds = lowerBoundAnalysis(
    { tokens: { totalTokensIncludingCache: 0 }, usage: { withoutUsage: 0 } },
    { tokens: { totalTokensIncludingCache: 10 }, usage: { withoutUsage: 0 } },
  );
  assert.equal(bounds.valid, false);
  assert.equal(bounds.conservativeAbsoluteTokenSavingLowerBound, null);
  assert.equal(bounds.conservativeRelativeTokenSavingLowerBoundPercent, null);
});
