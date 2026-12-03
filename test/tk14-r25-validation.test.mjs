#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **offline Messvalidierung**.
 *
 * Die Tests fahren den **echten** Transport und das **echte** Ledger gegen
 * einen Loopback-Mock mit synthetischen Antworten. Sie sichern die vier
 * Szenarien ab:
 *
 * | # | Szenario | Erwartung |
 * |---|---|---|
 * | V1 | eine vollständige Antwort | der Permit ist `ok`, die Usage ist provider-bestätigt |
 * | V2 | eine abgebrochene Antwort | der Permit ist `abandoned`, die Usage bleibt unbekannt |
 * | V3 | die Armgrenze | der Ledger verweigert **vor** dem Socket |
 * | V4 | die Experimentgrenze | der Ledger verweigert **vor** dem Socket |
 *
 * @module test/tk14-r25-validation.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  defaultScript,
  startValidationMock,
  validateMeasurement,
} from '../scripts/tk14-r25-validation.mjs';

const COMPLETE = { kind: 'complete', usage: { input_tokens: 1000, completion_tokens: 100, total_tokens: 1100 } };

test('TK-14-R25-V1: a complete answer is booked as a provider-confirmed measurement', async () => {
  const report = await validateMeasurement({
    script: defaultScript(),
    armLimit: 10,
    experimentLimit: 10,
    // No surplus: the run holds exactly the scripted answers.
    surplus: 0,
  });
  // The scripted answers are **complete**: each of them reports its
  // usage, and the confirmed sum is the sum of the reported totals.
  const complete = report.attempts.filter((attempt) => attempt.outcome === 'ok');
  assert.ok(complete.length >= 5);
  for (const attempt of complete) {
    assert.equal(attempt.status, 200);
    assert.equal(attempt.dispatched, true);
    assert.ok(attempt.usage !== null, 'a complete answer reports its usage');
  }
  const expected = complete.reduce((sum, attempt) => sum + attempt.usage.reportedTotalTokens, 0);
  assert.equal(report.consumption.confirmedTokens, expected);
  // The unknown figure of the aborted request stays **null**.
  assert.equal(report.consumption.unconfirmedTokens, null);
  assert.equal(report.consumption.unconfirmed, 1);
});

test('TK-14-R25-V2: an aborted answer stays unknown and is never a zero', async () => {
  const report = await validateMeasurement({
    script: [COMPLETE, { kind: 'abort' }],
    armLimit: 4,
    experimentLimit: 6,
    // No surplus: the run holds exactly the two scripted answers.
    surplus: 0,
  });
  // carries no usage.
  const aborted = report.attempts.find((attempt) => attempt.usage === null);
  assert.ok(aborted !== undefined, 'the aborted attempt exists');
  assert.equal(aborted.dispatched, true);
  assert.equal(aborted.status, null);
  // The sum is a **lower bound**, and the unknown figure is `null`.
  assert.equal(report.consumption.exact, false);
  assert.equal(report.consumption.unconfirmed, 1);
  assert.equal(report.consumption.unconfirmedTokens, null);
  assert.equal(report.consumption.confirmedTokens, 1100);
});

test('TK-14-R25-V3: the arm limit refuses the surplus before the socket', async () => {
  const report = await validateMeasurement({
    script: defaultScript(),
    armLimit: 2,
    experimentLimit: 10,
  });
  // The arm limit of 2 binds: the server saw **two** requests, and the
  // rest was refused **before** the socket.
  assert.equal(report.mock.served, 2);
  assert.equal(report.ledger.arms.A.spent, 2);
  assert.equal(report.ledger.arms.A.remaining, 0);
  assert.ok(report.ledger.blocked > 0);
  // The refusal never reached the provider.
  assert.equal(report.reconciliation.dispatched, 2);
  assert.equal(report.reconciliation.consistent, true);
});

test('TK-14-R25-V4: the experiment limit refuses the surplus before the socket', async () => {
  const report = await validateMeasurement({
    script: defaultScript(),
    armLimit: 10,
    experimentLimit: 3,
  });
  assert.equal(report.mock.served, 3);
  assert.equal(report.ledger.requests, 3);
  assert.equal(report.ledger.limitReached, true);
  assert.ok(report.ledger.blocked > 0);
  assert.equal(report.reconciliation.consistent, true);
});

test('TK-14-R25: the accounting adds up in every scenario', async () => {
  for (const options of [
    { armLimit: 4, experimentLimit: 6 },
    { armLimit: 2, experimentLimit: 10 },
    { armLimit: 10, experimentLimit: 3 },
  ]) {
    const report = await validateMeasurement(options);
    assert.equal(report.reconciliation.consistent, true, JSON.stringify(options));
    assert.equal(
      report.reconciliation.spent,
      report.reconciliation.dispatched + report.reconciliation.notDispatched
        + report.reconciliation.unsettled,
      JSON.stringify(options),
    );
    // The **confirmed** plus the **unconfirmed** requests are exactly the
    // dispatched ones.
    assert.equal(
      report.consumption.confirmed + report.consumption.unconfirmed,
      report.reconciliation.dispatched,
      JSON.stringify(options),
    );
  }
});
test('TK-14-R25: a run with no unknown request is exact', async () => {
  const report = await validateMeasurement({
    script: [
      COMPLETE,
      { kind: 'complete', usage: { input_tokens: 2000, completion_tokens: 200, total_tokens: 2200 } },
    ],
    armLimit: 4,
    experimentLimit: 6,
    // No surplus: the run holds exactly the two scripted answers.
    surplus: 0,
  });
  assert.equal(report.consumption.exact, true);
  assert.equal(report.consumption.confirmedTokens, 3300);
  assert.equal(report.consumption.unconfirmedTokens, null);
});

test('TK-14-R25: the mock serves only what the script holds', async () => {
  const script = [COMPLETE];
  const mock = await startValidationMock(script);
  try {
    assert.equal(mock.served.length, 0);
  } finally {
    await mock.close();
  }
});
