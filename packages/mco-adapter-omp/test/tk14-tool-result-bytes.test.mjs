/**
 * TK-14-R6 — the **regression test** of the offline acceptances' byte
 * comparison.
 *
 * ## What this test is for
 *
 * The R4 offline acceptance failed in **one** of twelve runs with
 * `MCO_R4_RESTORE_MISMATCH`:
 *
 * ```
 * the restored original has 39350 bytes, the payload has 39325
 * ```
 *
 * The difference was **25 bytes**. The cause was the OMP host's own
 * `Wall time: N.NN seconds` notice: the host appends it to a bash result
 * whenever the command took **1000 ms** or longer, so whether it is there
 * depends on the **machine's load** and not on the payload and not on MCO.
 *
 * The spec (`docs/spec/mco-mvp-spec.md`, "Original-Fassung") defines the
 * original as *"der unveränderte, vollständige Inhalt eines Tool-Results,
 * **wie ihn der Agent vor jeder Bearbeitung durch MCO erzeugt hat**"* — so
 * persisting the notice verbatim is **correct**, and the acceptance's
 * reference (the file on disk) was the wrong one.
 *
 * These tests pin the **fixed** comparison:
 *
 * | # | what is pinned |
 * | --- | --- |
 * | 1 | the payload plus the host's notice is a **named** outcome, not a silent pass |
 * | 2 | the notice is removed **narrowly** — a payload which merely mentions a wall time is untouched |
 * | 3 | a difference which the notice does **not** explain is still a difference |
 * | 4 | the **round trip** has no tolerance at all |
 *
 * **No test in this file calls a provider.**
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  carriesWallTimeNotice,
  compareRoundTripBytes,
  compareToolResultBytes,
  stripWallTimeNotice,
} from '../src/tk14-tool-result-bytes.js';

/** The **payload** the R3/R4 tasks read: it ends with a newline. */
const PAYLOAD = 'FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n';

/**
 * The **host's** wall-time notice, exactly as the host builds it.
 *
 * The host joins `[text, '', notice]` with a newline, so the notice is
 * preceded by a **blank line**. A payload which ends with a newline
 * therefore comes back with that newline **kept** and the notice's blank
 * line **added** after it.
 *
 * @param {string} payload the payload the task reads
 * @param {number} seconds the measured wall time
 * @returns {string}
 */
function hostResult(payload, seconds) {
  return `${payload}\n\nWall time: ${seconds} seconds`;
}

test('the payload itself is byte for byte identical', () => {
  const comparison = compareToolResultBytes(PAYLOAD, PAYLOAD);
  assert.equal(comparison.status, 'identical');
  assert.equal(comparison.bytes, Buffer.byteLength(PAYLOAD));
  assert.equal(comparison.payloadBytes, Buffer.byteLength(PAYLOAD));
});

test('the payload plus the host\'s wall-time notice is a named outcome', () => {
  const comparison = compareToolResultBytes(hostResult(PAYLOAD, 1.23), PAYLOAD);
  assert.equal(comparison.status, 'payload_plus_wall_time_notice');
  assert.match(comparison.reason, /wall-time notice/);
});

test('the reproduced difference is exactly the notice and nothing else', () => {
  // The observed failure: 39350 bytes against a payload of 39325.
  const payload = `${'x'.repeat(39_324)}\n`;
  const result = hostResult(payload, 1.23);
  assert.equal(Buffer.byteLength(payload), 39_325);
  assert.equal(Buffer.byteLength(result), 39_350);
  const comparison = compareToolResultBytes(result, payload);
  assert.equal(comparison.status, 'payload_plus_wall_time_notice');
});

test('the notice is removed narrowly: another mention of a wall time survives', () => {
  const payload = 'the run reported Wall time: 5.00 seconds in its summary\n';
  assert.equal(stripWallTimeNotice(payload), payload);
  const comparison = compareToolResultBytes(payload, payload);
  assert.equal(comparison.status, 'identical');
});

test('a difference which the notice does not explain is still a difference', () => {
  const comparison = compareToolResultBytes(`${PAYLOAD}extra\n`, PAYLOAD);
  assert.equal(comparison.status, 'different_length');
  assert.notEqual(comparison.status, 'payload_plus_wall_time_notice');
});

test('a same-length difference which the notice does not explain is still a difference', () => {
  const comparison = compareToolResultBytes('X'.repeat(PAYLOAD.length), PAYLOAD);
  assert.equal(comparison.status, 'different_bytes');
});

test('a payload without a trailing newline is compared as it is', () => {
  const payload = 'no trailing newline';
  const comparison = compareToolResultBytes(payload, payload);
  assert.equal(comparison.status, 'identical');
});

test('the comparison names a missing text', () => {
  const comparison = compareToolResultBytes(undefined, PAYLOAD);
  assert.equal(comparison.status, 'different_length');
  assert.match(comparison.reason, /no text/);
});

test('the host\'s notice is recognised where it is', () => {
  assert.equal(carriesWallTimeNotice(hostResult(PAYLOAD, 1.23)), true);
  assert.equal(carriesWallTimeNotice(PAYLOAD), false);
});

test('the round trip has no tolerance: the restore must be the stored bytes', () => {
  const stored = hostResult(PAYLOAD, 1.23);
  const comparison = compareRoundTripBytes(stored, stored);
  assert.equal(comparison.status, 'identical');
  assert.equal(comparison.bytes, Buffer.byteLength(stored));
});

test('the round trip refuses a restore which differs from the store', () => {
  const comparison = compareRoundTripBytes(`${hostResult(PAYLOAD, 1.23)}x`, hostResult(PAYLOAD, 1.23));
  assert.equal(comparison.status, 'different_length');
});

test('the round trip refuses a same-length restore which differs from the store', () => {
  const stored = hostResult(PAYLOAD, 1.23);
  const tampered = `X${stored.slice(1)}`;
  const comparison = compareRoundTripBytes(tampered, stored);
  assert.equal(comparison.status, 'different_bytes');
});

test('the round trip names a missing text', () => {
  const comparison = compareRoundTripBytes(undefined, 'abc');
  assert.equal(comparison.status, 'different_length');
  assert.match(comparison.reason, /no text/);
});
