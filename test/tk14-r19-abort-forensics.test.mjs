/**
 * TK-14 / R19 — die **Forensik** der Request-Abbrüche.
 *
 * Die Forensik ordnet jedes Permit einer von **fünf** Klassen zu:
 *
 * | # | Klasse |
 * |---|---|
 * | 1 | `permit-reserved-no-request` — reserviert, aber **kein** Request dispatcht |
 * | 2 | `dispatched-no-response` — dispatcht, aber **keine** Antwort empfangen |
 * | 3 | `stream-aborted` — die Antwort **begann**, der Strom wurde abgebrochen |
 * | 4 | `usage-lost` — die Antwort kam, die Usage ging verloren |
 * | 5 | `unreconstructable` — der Zustand ist **nicht rekonstruierbar** |
 *
 * Die Tests laufen gegen **Fixtures**, nicht gegen die Laufartefakte:
 * die Artefakte sind Laufausgaben und stehen nicht im Repository.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ABORT_CLASSES,
  cacheInference,
  classifyPermit,
} from '../scripts/tk14-r19-abort-forensics.mjs';

const USAGE = Object.freeze({
  inputTokens: 1000,
  outputTokens: 100,
  cacheReadTokens: 0,
  cacheCreationTokens: 0,
  reportedTotalTokens: 1100,
});

test('TK-14-R19: a permit which was never settled and never dispatched is class 1', () => {
  const record = classifyPermit({
    index: 0, purpose: 'agent-turn', outcome: 'reserved', status: null,
    arm: 'A', usage: null, at: '2026-11-17T19:13:04.377Z',
  }, { index: 0, outcome: 'aborted', dispatched: false, status: null, bytes: 0 }, []);
  assert.equal(record.class, ABORT_CLASSES.RESERVED_NO_REQUEST);
  assert.equal(record.dispatched, false);
  assert.equal(record.usage, null);
  assert.equal(record.settledAt, null);
});

test('TK-14-R19: a dispatched request without an answer is class 2', () => {
  const record = classifyPermit({
    index: 2, purpose: 'agent-turn', outcome: 'reserved', status: null,
    arm: 'A', usage: null, at: '2026-11-17T19:13:04.377Z',
  }, {
    index: 2, outcome: 'abandoned', dispatched: true, status: null, bytes: 0,
    error: 'The operation was aborted.',
  }, []);
  assert.equal(record.class, ABORT_CLASSES.DISPATCHED_NO_RESPONSE);
  assert.equal(record.dispatched, true);
  assert.ok(record.evidence.some((line) => line.includes('The operation was aborted.')));
});

test('TK-14-R19: a cut-off answer is class 3', () => {
  const record = classifyPermit({
    index: 2, purpose: 'agent-turn', outcome: 'reserved', status: 200,
    arm: 'A', usage: null, at: '2026-11-17T19:13:04.377Z',
  }, { index: 2, outcome: 'abandoned', dispatched: true, status: 200, bytes: 0 }, []);
  assert.equal(record.class, ABORT_CLASSES.STREAM_ABORTED);
});

test('TK-14-R19: a settled request without a usage is class 4', () => {
  const record = classifyPermit({
    index: 2, purpose: 'agent-turn', outcome: 'abandoned', status: null,
    arm: 'A', usage: null, dispatched: true, at: '2026-11-17T19:13:04.377Z',
  }, { index: 2, outcome: 'abandoned', dispatched: true, status: null, bytes: 0 }, []);
  assert.equal(record.class, ABORT_CLASSES.USAGE_LOST);
});

test('TK-14-R19: a request without any surviving record is class 5', () => {
  const record = classifyPermit({
    index: 4, purpose: 'agent-turn', outcome: 'reserved', status: null,
    arm: 'A', usage: null, at: '2026-11-16T22:06:50.515Z',
  }, null, []);
  assert.equal(record.class, ABORT_CLASSES.UNRECONSTRUCTABLE);
  assert.equal(record.dispatched, null);
  assert.ok(record.evidence.some((line) => line.includes('did not survive')));
});

test('TK-14-R19: a completed request is not an abort', () => {
  const record = classifyPermit({
    index: 0, purpose: 'agent-turn', outcome: 'ok', status: 200,
    arm: 'A', usage: USAGE, dispatched: true,
    at: '2026-11-17T19:13:02.519Z', settledAt: '2026-11-17T19:13:03.464Z',
  }, { index: 0, outcome: 'ok', dispatched: true, status: 200, bytes: 815 }, []);
  assert.equal(record.class, null);
  assert.equal(record.usage.reportedTotalTokens, 1100);
});

test('TK-14-R19: the cache of the provider infers the dispatch of a lost request', () => {
  const records = [
    { index: 0, arm: 'A', class: null, usage: { inputTokens: 1130, cacheReadTokens: 128 } },
    { index: 1, arm: 'A', class: null, usage: { inputTokens: 3464, cacheReadTokens: 128 } },
    { index: 2, arm: 'A', class: null, usage: { inputTokens: 5001, cacheReadTokens: 3456 } },
    { index: 3, arm: 'A', class: null, usage: { inputTokens: 5370, cacheReadTokens: 4992 } },
    { index: 4, arm: 'A', class: ABORT_CLASSES.UNRECONSTRUCTABLE, usage: null },
    { index: 5, arm: 'A', class: null, usage: { inputTokens: 7170, cacheReadTokens: 7040 } },
  ];
  const inference = cacheInference(records);
  const found = inference.get(4);
  assert.ok(found !== undefined, 'the missing request has a cache inference');
  assert.equal(found.dispatched, true);
  assert.match(found.detail, /7040 cached token/);
});

test('TK-14-R19: the cache inference stays silent when the prefix fits an earlier request', () => {
  const records = [
    { index: 0, arm: 'A', class: null, usage: { inputTokens: 9000, cacheReadTokens: 128 } },
    { index: 1, arm: 'A', class: ABORT_CLASSES.UNRECONSTRUCTABLE, usage: null },
    { index: 2, arm: 'A', class: null, usage: { inputTokens: 9100, cacheReadTokens: 9000 } },
  ];
  const inference = cacheInference(records);
  assert.equal(inference.get(1), undefined);
});
