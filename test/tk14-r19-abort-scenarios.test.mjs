/**
 * TK-14 / R19 — die **Abbruch-Szenarien** des autonomen Benchmarks.
 *
 * Der Abbruch eines laufenden Requests ist unter 18.20.3 (E3 Nr. 12)
 * und unter 18.22.0 (E3 Nr. 14) aufgetreten. Beide Läufe hinterließen
 * ein Permit mit dem Outcome `reserved`: ein Permit, das **nie
 * abgerechnet** wurde. Der Ledger-Eintrag allein sagt nichts darüber,
 * **wie** der Abbruch zustande kam.
 *
 * Diese Tests fahren die sechs Abbruchpunkte **lokal und
 * deterministisch** nach — gegen einen Mock auf der Loopback-Schnittstelle,
 * gegen das echte Ledger und gegen den echten Transport. Es geht **kein**
 * Request an einen Provider.
 *
 * Sie prüfen je Szenario:
 *
 * - die **erwarteten Zustandsüberführungen** (Outcome, Dispatch, Status,
 *   Usage, Anzahl der Anfragen);
 * - dass **keine unkontrollierte Anfrage** den Mock erreicht;
 * - dass **kein Permit wiederverwendet** wird;
 * - dass das **Budget fail-closed** bleibt;
 * - dass der **Terminal-Message-Vertrag** eingehalten wird;
 * - dass die Usage **weder erfunden noch doppelt** gezählt wird;
 * - dass **kein Generator hängen** bleibt.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ABORT_SCENARIOS,
  REPORTED_USAGE,
  runAbortScenarios,
} from '../scripts/tk14-r19-abort-scenarios.mjs';
import { TRANSPORT_OUTCOMES } from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';

test('TK-14-R19: the six abort scenarios run and every check holds', async () => {
  const report = await runAbortScenarios();
  const failed = report.scenarios
    .flatMap((record) => record.checks.filter((check) => check.ok !== true))
    .map((check) => `${check.id}: ${check.detail}`);
  assert.deepEqual(failed, [], `these checks failed: ${failed.join('; ')}`);
  assert.equal(report.scenarios.length, ABORT_SCENARIOS.length);
  assert.equal(report.ok, true);
});

test('TK-14-R19: every scenario names its own state transitions', async () => {
  const report = await runAbortScenarios();
  for (const record of report.scenarios) {
    assert.ok(record.transitions.length > 0, `${record.id} names no transition`);
    for (const transition of record.transitions) {
      assert.equal(
        transition.ok,
        true,
        `${record.id}: the transition ${transition.id} expected ${JSON.stringify(transition.expected)} and saw ${JSON.stringify(transition.observed)}`,
      );
    }
  }
});

test('TK-14-R19: the abort before the dispatch never opens a socket', async () => {
  const report = await runAbortScenarios();
  const scenario = report.scenarios.find((record) => record.id === 'before-dispatch');
  assert.equal(scenario.observed.mockRequests, 0);
  assert.equal(scenario.observed.ledgerUsage, null);
  const transition = scenario.transitions.find((entry) => entry.id === 'outcome');
  assert.equal(transition.observed, TRANSPORT_OUTCOMES.ABORTED);
});

test('TK-14-R19: the abort after the dispatch keeps the slot and the dispatch flag', async () => {
  const report = await runAbortScenarios();
  const scenario = report.scenarios.find((record) => record.id === 'after-dispatch');
  assert.equal(scenario.observed.mockRequests, 1);
  assert.equal(scenario.observed.ledgerUsage, null);
  const outcome = scenario.transitions.find((entry) => entry.id === 'outcome');
  const dispatched = scenario.transitions.find((entry) => entry.id === 'dispatched');
  assert.equal(outcome.observed, TRANSPORT_OUTCOMES.ABANDONED);
  assert.equal(dispatched.observed, true);
});

test('TK-14-R19: the abort at the usage event keeps the usage and counts it once', async () => {
  const report = await runAbortScenarios();
  const scenario = report.scenarios.find((record) => record.id === 'at-usage');
  const usage = scenario.transitions.find((entry) => entry.id === 'usage');
  assert.deepEqual(usage.observed, REPORTED_USAGE);
  assert.equal(scenario.observed.ledgerUsageSum, REPORTED_USAGE.reportedTotalTokens);
});

test('TK-14-R19: the host which abandons the turn leaves no open permit behind', async () => {
  const report = await runAbortScenarios();
  const scenario = report.scenarios.find((record) => record.id === 'host-cancellation');
  // The permit of an abandoned turn is **settled**: it never stays
  // `reserved`. A permit which stays `reserved` is the state of the
  // permits of E3 Nr. 12 and E3 Nr. 14.
  const outcome = scenario.transitions.find((entry) => entry.id === 'outcome');
  assert.notEqual(outcome.observed, 'reserved');
  assert.equal(outcome.observed, TRANSPORT_OUTCOMES.OK);
  // The usage of the answer is not lost when the host stops reading.
  const usage = scenario.transitions.find((entry) => entry.id === 'usage');
  assert.deepEqual(usage.observed, REPORTED_USAGE);
});

test('TK-14-R19: the budget of a spent arm refuses the next request', async () => {
  const report = await runAbortScenarios();
  assert.equal(report.budget.ok, true);
  assert.equal(report.budget.served, 1);
  assert.equal(report.budget.requests, 1);
  assert.equal(report.budget.refusals.length, 2);
  for (const record of report.scenarios) {
    const check = record.checks.find((entry) => entry.id === 'budget-fail-closed');
    assert.equal(check.ok, true, `${record.id}: ${check.detail}`);
  }
});

test('TK-14-R19: no scenario leaves a generator or a settlement behind', async () => {
  const report = await runAbortScenarios();
  for (const record of report.scenarios) {
    const check = record.checks.find((entry) => entry.id === 'no-hanging-generator');
    assert.equal(check.ok, true, `${record.id}: ${check.detail}`);
  }
});
