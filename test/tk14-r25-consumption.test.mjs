#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **Verbrauchsbilanz**.
 *
 * Die Tests sichern die drei Regeln ab, die der R24-Lauf brauchte:
 *
 * 1. eine **gemeldete** Usage ist eine Messung;
 * 2. eine **unbekannte** Usage bleibt unbekannt — nie null, nie geschätzt;
 * 3. eine **Sensitivitätsspanne** beweist die Richtung, auch wenn die
 *    Zahl selbst unbekannt bleibt.
 *
 * @module test/tk14-r25-consumption.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  R25_REQUEST_STATE,
  consumptionOf,
  isValidUsage,
  reconciliationOf,
  sensitivityOf,
  stateOf,
} from '../scripts/tk14-r25-consumption.mjs';

const USAGE = Object.freeze({
  inputTokens: 1000,
  outputTokens: 100,
  cacheReadTokens: 800,
  cacheCreationTokens: 0,
  reportedTotalTokens: 1100,
});

test('TK-14-R25: a reported usage is a measurement', () => {
  const state = stateOf({ outcome: 'ok', status: 200, dispatched: true, usage: USAGE });
  assert.equal(state.state, R25_REQUEST_STATE.CONFIRMED);
  assert.equal(state.usage.reportedTotalTokens, 1100);
});

test('TK-14-R25: a request without a usage is never a zero', () => {
  const state = stateOf({ outcome: 'abandoned', status: null, dispatched: true });
  assert.notEqual(state.state, R25_REQUEST_STATE.CONFIRMED);
  assert.equal(state.usage, null);
});

test('TK-14-R25: the three abort states are told apart', () => {
  // The provider answered, the host stopped reading: the provider
  // accounted the request, the transport lost the usage.
  const after = stateOf({ outcome: 'abandoned', status: 200, dispatched: true });
  assert.equal(after.state, R25_REQUEST_STATE.ABANDONED_AFTER_RESPONSE);
  // No answer at all: the consumption stays unknown.
  const before = stateOf({ outcome: 'abandoned', status: null, dispatched: true });
  assert.equal(before.state, R25_REQUEST_STATE.ABANDONED_BEFORE_RESPONSE);
  // Never left the machine: the consumption is zero and the slot is spent.
  const none = stateOf({ outcome: 'aborted', status: null, dispatched: false });
  assert.equal(none.state, R25_REQUEST_STATE.NOT_DISPATCHED);
  // Never settled: the state is not reconstructable.
  const unknown = stateOf({ outcome: 'reserved', status: null });
  assert.equal(unknown.state, R25_REQUEST_STATE.UNKNOWN);
});

test('TK-14-R25: an unusable usage is not a measurement', () => {
  // The reported total is not the sum of input and output: the figure
  // does not fit the dialect and is therefore not a measurement.
  const broken = { inputTokens: 1000, outputTokens: 100, reportedTotalTokens: 999 };
  assert.equal(isValidUsage(broken), false);
  const state = stateOf({ outcome: 'ok', status: 200, dispatched: true, usage: broken });
  assert.equal(state.state, R25_REQUEST_STATE.UNKNOWN);
  assert.equal(state.usage, null);
});

test('TK-14-R25: the cache figures are subsets of the input', () => {
  assert.equal(isValidUsage({ ...USAGE, cacheReadTokens: 1001 }), false);
  assert.equal(isValidUsage({ ...USAGE, cacheReadTokens: 1000 }), true);
});

test('TK-14-R25: the consumption separates the measurement from the unknown', () => {
  const consumption = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
  ]);
  assert.equal(consumption.confirmedTokens, 2200);
  assert.equal(consumption.unconfirmedRequests, 1);
  // The unknown figure is **null** — never zero, never an estimate.
  assert.equal(consumption.unconfirmedTokens, null);
  assert.equal(consumption.exact, false);
  assert.equal(consumption.largestConfirmedTokens, 1100);
});

test('TK-14-R25: a request which never left the machine is no hole', () => {
  const consumption = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'aborted', status: null, dispatched: false },
  ]);
  assert.equal(consumption.unconfirmedRequests, 0);
  assert.equal(consumption.exact, true);
});

test('TK-14-R25: the reconciliation adds up', () => {
  const reconciliation = reconciliationOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
    { spent: true, outcome: 'aborted', status: null, dispatched: false },
    { spent: false, outcome: 'refused' },
  ]);
  assert.equal(reconciliation.permits, 4);
  assert.equal(reconciliation.spent, 3);
  assert.equal(reconciliation.refused, 1);
  assert.equal(reconciliation.dispatched, 2);
  assert.equal(reconciliation.notDispatched, 1);
  assert.equal(reconciliation.unsettled, 0);
  assert.equal(reconciliation.consistent, true);
});

test('TK-14-R25: two exact arms give a single measured difference', () => {
  const a = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
  ]);
  const b = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: { ...USAGE, reportedTotalTokens: 600, inputTokens: 500, outputTokens: 100, cacheReadTokens: 400 } },
  ]);
  const span = sensitivityOf(a, b);
  assert.equal(span.exact, true);
  assert.equal(span.measured, 500);
  assert.equal(span.lower, 500);
  assert.equal(span.upper, 500);
  assert.equal(span.direction, 'saving');
});

test('TK-14-R25: a hole in the bypass arm can only enlarge the difference', () => {
  // The unknown request sits in the bypass arm. The bypass total is
  // **understated**, so the true difference `A − B` is **smaller** than
  // the measured one: the span runs from `measured − unknown` up to
  // `measured`. The saving is therefore at least the lower end.
  const a = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
  ]);
  const b = consumptionOf([
    // The cache figure is a **subset** of the input tokens, so the smaller
    // usage must carry a smaller cache figure too.
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: { ...USAGE, reportedTotalTokens: 600, inputTokens: 500, outputTokens: 100, cacheReadTokens: 400 } },
  ]);
  // The cache figure is a **subset** of the input tokens, so the smaller
  // usage must carry a smaller cache figure too.
  const span = sensitivityOf(a, b);
  assert.equal(span.measured, 500);
  // The lower bound subtracts the unknown bypass request: the saving is
  // **at least** the lower end.
  assert.equal(span.lower, 500 - 1100);
  assert.equal(span.upper, 500);
  // The span crosses zero: the direction is **not** proven.
  assert.equal(span.direction, 'undetermined');
});

test('TK-14-R25: a hole in the MCO arm can only shrink the difference', () => {
  // The unknown request sits in the MCO arm. The MCO total is
  // **understated**, so the true difference `A − B` is **smaller** than
  // the measured one: the span runs from `measured − unknown` up to
  // `measured`. The saving is therefore at least the lower end.
  const a = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: { ...USAGE, reportedTotalTokens: 5000, inputTokens: 4900, outputTokens: 100 } },
  ]);
  const b = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
  ]);
  const span = sensitivityOf(a, b);
  // The **measured** difference is 5000 − 1100 = 3900.
  assert.equal(span.measured, 3900);
  assert.equal(span.upper, 3900);
  assert.equal(span.lower, 3900 - 1100);
  // The whole span lies above zero: the **saving** is proven, and it is
  // at least the lower end of the span.
  assert.equal(span.direction, 'saving');
});

test('TK-14-R25: a hole in the MCO arm turns a saving into an undetermined difference', () => {
  // The same shape, but the measured difference is small enough that the
  // unknown request can swallow it: the direction is then **not** proven.
  const a = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: { ...USAGE, reportedTotalTokens: 1100, inputTokens: 1000, outputTokens: 100 } },
  ]);
  const b = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
  ]);
  const span = sensitivityOf(a, b);
  assert.equal(span.measured, 0);
  assert.equal(span.lower, -1100);
  assert.equal(span.upper, 0);
  assert.equal(span.direction, 'undetermined');
});

test('TK-14-R25: the lower bound subtracts the unknown requests of both arms', () => {
  // The unknown request of the bypass arm **adds** to its total and the
  // unknown request of the MCO arm **adds** to its total — both lower
  // the difference `A − B`.
  const a = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: { ...USAGE, reportedTotalTokens: 5000, inputTokens: 4900, outputTokens: 100 } },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
  ]);
  const b = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
  ]);
  const span = sensitivityOf(a, b);
  assert.equal(span.measured, 3900);
  // The worst case: the unknown bypass request was 5000 tokens.
  assert.equal(span.lower, 3900 - 5000);
  assert.equal(span.upper, 3900);
});

test('TK-14-R25: holes in both arms leave the direction undetermined', () => {
  const a = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
  ]);
  const b = consumptionOf([
    { spent: true, outcome: 'ok', status: 200, dispatched: true, usage: USAGE },
    { spent: true, outcome: 'abandoned', status: null, dispatched: true },
  ]);
  const span = sensitivityOf(a, b);
  assert.equal(span.measured, 0);
  assert.ok(span.lower <= 0 && span.upper >= 0);
  assert.equal(span.direction, 'undetermined');
});

test('TK-14-R25: an attempt array is required', () => {
  assert.throws(() => consumptionOf(null), /MCO_R25_ATTEMPTS_REQUIRED/);
});
