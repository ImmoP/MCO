/**
 * TK-14 / R19 — die **Usage-Vertrauensklassen** der Auswertung.
 *
 * Die Auswertung eines autonomen A/B-Laufs muss **unterscheiden** können
 * zwischen:
 *
 * | Klasse | Bedeutung |
 * |---|---|
 * | `exact-complete-usage` | jede Anfrage hat ihre Usage gemeldet — die Summe ist exakt |
 * | `not-dispatched` | die Anfrage ist **nachweislich** nicht abgefahren — ihr Verbrauch ist null |
 * | `dispatched-without-usage` | die Anfrage ist abgefahren, hat aber keine Usage gemeldet |
 * | `mathematical-lower-bound` | die Summe ist eine **mathematisch belegte** untere Schranke |
 * | `unknown-request-history` | der Zustand der Anfrage ist **nicht rekonstruierbar** |
 *
 * Die histierenden Ergebnisse werden **nicht** rückwirkend geändert:
 * E3 Nr. 12 und E3 Nr. 14 bleiben Klasse 4 — technisch ungültiger
 * Vergleich.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  USAGE_CONFIDENCE,
  classifyRequest,
  compareConfidence,
  usageConfidenceOf,
} from '../scripts/tk14-r19-usage-confidence.mjs';
import {
  LIVE_CLASSES,
  compareArms,
  evaluateArm,
} from '../scripts/tk14-e3-11-live-evaluation.mjs';
import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';

const USAGE = Object.freeze({
  inputTokens: 100,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  reportedTotalTokens: 120,
});

test('TK-14-R19: a request which reported its usage is exact', () => {
  const classified = classifyRequest({ outcome: 'ok', status: 200, dispatched: true, usage: USAGE });
  assert.equal(classified.class, USAGE_CONFIDENCE.EXACT);
  assert.equal(classified.dispatched, true);
});

test('TK-14-R19: a request which provably never left the machine is not a hole', () => {
  const classified = classifyRequest({ outcome: 'aborted', status: null, dispatched: false, usage: null });
  assert.equal(classified.class, USAGE_CONFIDENCE.NOT_DISPATCHED);
  const confidence = usageConfidenceOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'aborted', status: null, dispatched: false, usage: null },
  ]);
  assert.equal(confidence.class, USAGE_CONFIDENCE.EXACT);
  assert.equal(confidence.notDispatched, 1);
  assert.equal(confidence.sumIsExact, true);
  assert.equal(confidence.sumIsLowerBound, false);
});

test('TK-14-R19: a dispatched request without a usage is a hole in the sum', () => {
  const classified = classifyRequest({ outcome: 'abandoned', status: null, dispatched: true, usage: null });
  assert.equal(classified.class, USAGE_CONFIDENCE.DISPATCHED_WITHOUT_USAGE);
  const confidence = usageConfidenceOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true, usage: null },
  ]);
  assert.equal(confidence.class, USAGE_CONFIDENCE.LOWER_BOUND);
  assert.equal(confidence.dispatchedWithoutUsage, 1);
  assert.equal(confidence.sumIsExact, false);
  assert.equal(confidence.sumIsLowerBound, true);
});

test('TK-14-R19: a permit which was never settled has no reconstructable state', () => {
  const classified = classifyRequest({ outcome: 'reserved', status: null, dispatched: null, usage: null });
  assert.equal(classified.class, USAGE_CONFIDENCE.UNKNOWN_HISTORY);
  const confidence = usageConfidenceOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'reserved', status: null, dispatched: null, usage: null },
  ]);
  assert.equal(confidence.class, USAGE_CONFIDENCE.UNKNOWN_HISTORY);
  assert.equal(confidence.unknownHistory, 1);
  assert.equal(confidence.sumIsExact, false);
  assert.equal(confidence.sumIsLowerBound, false);
});

test('TK-14-R19: a permit which cannot be read has no reconstructable state', () => {
  const classified = classifyRequest({ outcome: 'reserved', unreadable: true, usage: null });
  assert.equal(classified.class, USAGE_CONFIDENCE.UNKNOWN_HISTORY);
});

test('TK-14-R19: a permit without a dispatch flag is read from its answer', () => {
  // The permits of E3 Nr. 12 predate the dispatch flag: a route which
  // answered the request has seen it leave the machine.
  const classified = classifyRequest({ outcome: 'ok', status: 200, usage: USAGE });
  assert.equal(classified.class, USAGE_CONFIDENCE.EXACT);
  assert.equal(classified.dispatched, true);
});

test('TK-14-R19: the bound is proven only when the hole belongs to the bypass arm', () => {
  const exact = usageConfidenceOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
  ]);
  const hole = usageConfidenceOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true, usage: null },
  ]);
  const inBypass = compareConfidence(hole, exact);
  assert.equal(inBypass.class, USAGE_CONFIDENCE.LOWER_BOUND);
  assert.equal(inBypass.proven, true);
  const inMco = compareConfidence(exact, hole);
  assert.equal(inMco.class, USAGE_CONFIDENCE.LOWER_BOUND);
  assert.equal(inMco.proven, false);
  const both = compareConfidence(hole, hole);
  assert.equal(both.proven, false);
});

test('TK-14-R19: two exact arms are measured', () => {
  const exact = usageConfidenceOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
  ]);
  const comparison = compareConfidence(exact, exact);
  assert.equal(comparison.class, USAGE_CONFIDENCE.EXACT);
  assert.equal(comparison.measurable, true);
});

test('TK-14-R19: the shape of E3 Nr. 14 stays class 4', () => {
  // The permits of E3 Nr. 14, verbatim: three answered requests and one
  // permit which was never settled.
  const attempts = [
    { index: 0, purpose: 'agent-turn', outcome: 'ok', status: 200, arm: 'A', usage: USAGE, dispatched: true, spent: true },
    { index: 1, purpose: 'agent-turn', outcome: 'ok', status: 200, arm: 'A', usage: USAGE, dispatched: true, spent: true },
    { index: 2, purpose: 'agent-turn', outcome: 'reserved', status: null, arm: 'A', usage: null, dispatched: null, spent: true },
    { index: 3, purpose: 'agent-turn', outcome: 'ok', status: 200, arm: 'A', usage: USAGE, dispatched: true, spent: true },
  ];
  const record = { budgetArm: 'A', arm: 'bypass', hostRan: true, exitCode: 0, routeValid: true, behaviour: {}, quality: { taskStatus: 'solved' } };
  const arm = evaluateArm(record, attempts, null);
  assert.equal(arm.confidence.class, USAGE_CONFIDENCE.UNKNOWN_HISTORY);
  assert.equal(arm.tokens.complete, false);
  assert.equal(arm.usage.unknownHistory, 1);
  assert.equal(arm.usage.notDispatched, 0);
});

test('TK-14-R19: the shape of E3 Nr. 12 stays class 4', () => {
  // The permits of E3 Nr. 12 predate the dispatch flag.
  const attempts = [
    { index: 0, purpose: 'agent-turn', outcome: 'ok', status: 200, arm: 'A', usage: USAGE, dispatched: null, spent: true },
    { index: 4, purpose: 'agent-turn', outcome: 'reserved', status: null, arm: 'A', usage: null, dispatched: null, spent: true },
  ];
  const record = { budgetArm: 'A', arm: 'bypass', hostRan: true, exitCode: 0, routeValid: true, behaviour: {}, quality: { taskStatus: 'solved' } };
  const arm = evaluateArm(record, attempts, null);
  assert.equal(arm.confidence.class, USAGE_CONFIDENCE.UNKNOWN_HISTORY);
  assert.equal(arm.tokens.complete, false);
});

test('TK-14-R19: a pair with an unclear history is not a valid comparison', () => {
  const attemptsA = [
    { index: 0, purpose: 'agent-turn', outcome: 'ok', status: 200, arm: 'A', usage: USAGE, dispatched: true, spent: true },
    { index: 2, purpose: 'agent-turn', outcome: 'reserved', status: null, arm: 'A', usage: null, dispatched: null, spent: true },
  ];
  const attemptsB = [
    { index: 4, purpose: 'agent-turn', outcome: 'ok', status: 200, arm: 'B', usage: USAGE, dispatched: true, spent: true },
  ];
  const lifecycle = { code: null, registered: true, admitted: true, opened: true, authority: 'laboratory', released: true, diagnosis: { compressionApplied: 3 }, transport: null };
  const recordA = { budgetArm: 'A', arm: 'bypass', hostRan: true, exitCode: 0, routeValid: true, behaviour: {}, quality: { taskStatus: 'solved' } };
  const recordB = { budgetArm: 'B', arm: 'mco', hostRan: true, exitCode: 0, routeValid: true, behaviour: {}, quality: { taskStatus: 'solved' } };
  const armA = evaluateArm(recordA, attemptsA, null);
  const armB = evaluateArm(recordB, attemptsB, lifecycle);
  const comparison = compareArms(armA, armB);
  assert.equal(comparison.class, LIVE_CLASSES.INVALID);
  assert.equal(comparison.measured, false);
  assert.equal(comparison.absolute, null);
  assert.equal(comparison.confidence.class, USAGE_CONFIDENCE.UNKNOWN_HISTORY);
});

test('TK-14-R19: the ledger report carries the usage and the dispatch state', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r19-ledger-'));
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: directory,
      maxRequests: 4,
      e3Approval: 'tk14-r19-test',
      humanE3Approved: true,
      label: 'mco-r19-test',
    });
    const opened = await ledger.open();
    assert.equal(opened.ok, true);
    const permit = await ledger.reserve('agent-turn');
    assert.equal(permit.ok, true);
    await ledger.settle(permit.index, {
      outcome: 'ok',
      status: 200,
      usage: USAGE,
      dispatched: true,
    });
    const report = await ledger.report();
    const attempt = report.attempts[0];
    // The **usage** of the request: the figure the route reported.
    assert.deepEqual(attempt.usage, USAGE);
    // The **dispatch** of the request: whether it left the machine.
    assert.equal(attempt.dispatched, true);
    assert.equal(report.dispatched, 1);
    assert.equal(report.outstanding, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
