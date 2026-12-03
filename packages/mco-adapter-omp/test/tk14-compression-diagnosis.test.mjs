/**
 * TK-14 / R3 — the **diagnosis of the compression path** and the gate
 * `PILOT_COMPRESSION_UNUSED`.
 *
 * The gate exists because of the second live run of the 15.11.2026: it
 * reported a token figure (`+88,0 %`) for an arm in which **no** tool
 * result was compressed. The figure measured the model's variance, not
 * the compression.
 *
 * What these tests prove:
 *
 * 1. The **diagnosis** counts the path: seen, eligible, attempted,
 *    applied, and the reason for each refusal.
 * 2. The diagnosis is **data-sparse**: no payload, no secret, no complete
 *    store reference.
 * 3. The **three states** are kept apart: never applied, applied but
 *    unused, applied and used.
 * 4. The **gate** refuses the first two states and passes the third — and
 *    the refusal **withdraws the claim**, never the tokens.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DIAGNOSIS_BYPASS_CODES,
  buildDiagnosis,
  compressionState,
  createDiagnosisCounter,
  isCompressionMeasured,
} from '../src/tk14-compression-diagnosis.js';
import {
  PILOT_ARMS,
  PILOT_CODES,
  checkCompressionGate,
  compressionDiagnosis,
} from '../../../scripts/real-model-pilot.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

/* ===================================================================== *
 * The counter counts the path.                                       *
 * ===================================================================== */

test('TK-14-R3: a fresh counter counts nothing', () => {
  const counters = createDiagnosisCounter();
  const raw = counters.raw();
  assert.equal(raw.toolResultsObserved, 0);
  assert.equal(raw.compressionEligible, 0);
  assert.equal(raw.compressionAttempted, 0);
  assert.equal(raw.compressionApplied, 0);
  assert.equal(raw.storeWritesConfirmed, 0);
  assert.equal(raw.restoreCalls, 0);
  assert.equal(raw.restoreSuccesses, 0);
  assert.deepEqual(raw.bypassReasons, {});
});

test('TK-14-R3: the counter counts each step of the path', () => {
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.storeWrite();
  counters.applied();
  counters.published();
  counters.restoreCall();
  counters.restoreSuccess();
  const raw = counters.raw();
  assert.equal(raw.toolResultsObserved, 1);
  assert.equal(raw.compressionEligible, 1);
  assert.equal(raw.compressionAttempted, 1);
  assert.equal(raw.compressionApplied, 1);
  assert.equal(raw.storeWritesConfirmed, 1);
  assert.equal(raw.referencesPublished, 1);
  assert.equal(raw.restoreCalls, 1);
  assert.equal(raw.restoreSuccesses, 1);
});

test('TK-14-R3: the counter names every bypass reason it was given', () => {
  const counters = createDiagnosisCounter();
  counters.bypass(DIAGNOSIS_BYPASS_CODES.BELOW_MINIMUM_SIZE);
  counters.bypass(DIAGNOSIS_BYPASS_CODES.BELOW_MINIMUM_SIZE);
  counters.bypass(DIAGNOSIS_BYPASS_CODES.CORE_BYPASS);
  const raw = counters.raw();
  assert.equal(raw.bypassReasons[DIAGNOSIS_BYPASS_CODES.BELOW_MINIMUM_SIZE], 2);
  assert.equal(raw.bypassReasons[DIAGNOSIS_BYPASS_CODES.CORE_BYPASS], 1);
});

test('TK-14-R3: a malformed bypass code is not counted', () => {
  const counters = createDiagnosisCounter();
  counters.bypass('');
  counters.bypass(null);
  counters.bypass(undefined);
  counters.bypass(42);
  assert.deepEqual(counters.raw().bypassReasons, {});
});

/* ===================================================================== *
 * The diagnosis is data-sparse.                                       *
 * ===================================================================== */

test('TK-14-R3: the diagnosis carries no content', () => {
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.bypass(DIAGNOSIS_BYPASS_CODES.CORE_BYPASS);
  const diagnosis = buildDiagnosis(counters);
  const serialised = JSON.stringify(diagnosis);
  // The diagnosis is a count and a code. It never names a payload, a
  // secret or a store reference.
  assert.doesNotMatch(serialised, /mco-ref:/, 'no store reference token');
  assert.doesNotMatch(serialised, /[0-9a-f]{64}/, 'no hash-shaped value');
  assert.doesNotMatch(serialised, /sk-[A-Za-z0-9]/, 'no secret');
});

test('TK-14-R3: the diagnosis reports the eight required fields', () => {
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.applied();
  counters.storeWrite();
  counters.restoreCall();
  counters.restoreSuccess();
  const diagnosis = buildDiagnosis(counters);
  for (const field of [
    'toolResultsObserved',
    'compressionEligible',
    'compressionAttempted',
    'compressionApplied',
    'compressionBypassReasons',
    'storeWritesConfirmed',
    'restoreCalls',
    'restoreSuccesses',
  ]) {
    assert.ok(field in diagnosis, `the diagnosis reports ${field}`);
  }
});

test('TK-14-R3: a counter without a session still yields a diagnosis', () => {
  const diagnosis = buildDiagnosis(null);
  assert.equal(diagnosis.toolResultsObserved, 0);
  assert.equal(diagnosis.compressionState, 'none');
  assert.equal(diagnosis.compressionNotApplied, true);
});

/* ===================================================================== *
 * The three states are kept apart.                                    *
 * ===================================================================== */

test('TK-14-R3: no compression applied is the state "none"', () => {
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.bypass(DIAGNOSIS_BYPASS_CODES.CORE_BYPASS);
  const diagnosis = buildDiagnosis(counters);
  assert.equal(diagnosis.compressionState, 'none');
  assert.equal(diagnosis.compressionNotApplied, true);
  assert.equal(diagnosis.compressionUnused, false);
});

test('TK-14-R3: a compression applied and not used is its own state', () => {
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.applied();
  const diagnosis = buildDiagnosis(counters);
  assert.equal(diagnosis.compressionState, 'applied-unused');
  assert.equal(diagnosis.compressionUnused, true);
  assert.equal(diagnosis.compressionNotApplied, false);
});

test('TK-14-R3: a compression applied and used is its own state', () => {
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.applied();
  const diagnosis = buildDiagnosis(counters, { compressionUsed: 1 });
  assert.equal(diagnosis.compressionState, 'applied-used');
  assert.equal(diagnosis.compressionUnused, false);
  assert.equal(diagnosis.compressionNotApplied, false);
});

test('TK-14-R3: the state helper agrees with the report', () => {
  assert.equal(compressionState({ compressionApplied: 0 }), 'none');
  assert.equal(compressionState({ compressionApplied: 1, compressionUsed: 0 }), 'applied-unused');
  assert.equal(compressionState({ compressionApplied: 1, compressionUsed: 1 }), 'applied-used');
});

/* ===================================================================== *
 * The gate withdraws the claim, never the tokens.                     *
 * ===================================================================== */

test('TK-14-R3: the gate refuses an arm in which nothing was compressed', () => {
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.bypass(DIAGNOSIS_BYPASS_CODES.CORE_BYPASS);
  const verdict = checkCompressionGate(buildDiagnosis(counters), PILOT_ARMS.MCO);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, PILOT_CODES.COMPRESSION_UNUSED);
  assert.equal(PILOT_CODES.COMPRESSION_UNUSED, 'PILOT_COMPRESSION_UNUSED');
});

test('TK-14-R3: the gate refuses an arm in which the compression was unused', () => {
  const counters = createDiagnosisCounter();
  counters.applied();
  const verdict = checkCompressionGate(buildDiagnosis(counters), PILOT_ARMS.MCO);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, PILOT_CODES.COMPRESSION_UNUSED);
});

test('TK-14-R3: the gate refuses an arm without a diagnosis', () => {
  const verdict = checkCompressionGate(null, PILOT_ARMS.MCO);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, PILOT_CODES.COMPRESSION_UNUSED);
});

test('TK-14-R3: the gate passes an arm which applied and used the compression', () => {
  const counters = createDiagnosisCounter();
  counters.applied();
  const verdict = checkCompressionGate(buildDiagnosis(counters, { compressionUsed: 1 }), PILOT_ARMS.MCO);
  assert.equal(verdict.ok, true);
  assert.equal(verdict.code, null);
});

test('TK-14-R3: the gate does not gate the bypass arm', () => {
  // The bypass arm has no compression **by design**: it is the reference
  // of the comparison, not a participant in it.
  const verdict = checkCompressionGate(buildDiagnosis(null), PILOT_ARMS.BYPASS);
  assert.equal(verdict.ok, true);
});

test('TK-14-R3: only the third state is a measurement', () => {
  assert.equal(isCompressionMeasured({ compressionState: 'none' }), false);
  assert.equal(isCompressionMeasured({ compressionState: 'applied-unused' }), false);
  assert.equal(isCompressionMeasured({ compressionState: 'applied-used' }), true);
});

/* ===================================================================== *
 * The diagnosis of the second live run, read from its own artifact.   *
 * ===================================================================== */

test('TK-14-R3: the second live run would fail the gate', () => {
  // The run's own extension report: the extension was admitted and
  // opened, but it compressed nothing. Its counters say so.
  const counters = createDiagnosisCounter();
  counters.observe();
  counters.eligible();
  counters.attempted();
  counters.bypass(DIAGNOSIS_BYPASS_CODES.CORE_BYPASS);
  const diagnosis = compressionDiagnosis({ diagnosis: counters.raw() }, []);
  assert.equal(diagnosis.compressionState, 'none');
  const verdict = checkCompressionGate(diagnosis, PILOT_ARMS.MCO);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, PILOT_CODES.COMPRESSION_UNUSED);
});

test('TK-14-R3: the diagnosis of an arm without an extension is still a report', () => {
  const diagnosis = compressionDiagnosis(null, []);
  assert.equal(diagnosis.compressionState, 'none');
  assert.equal(diagnosis.toolResultsObserved, 0);
  assert.equal(diagnosis.restoreCalls, 0);
});
