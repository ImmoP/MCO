/**
 * TK-14 / R8 — the **host-free** logic of the two new acceptances.
 *
 * ## What this suite proves
 *
 * The two new acceptances drive the **real** OMP host, which needs the
 * binary and a minute of wall time. Their **logic** — the prescribed tool
 * path, the measurement of that path, the separation from the autonomous
 * benchmark — is proved here without a host and without a provider.
 *
 * The host-driven runs themselves are the acceptance runs:
 *
 * - `node scripts/tk14-r8-controlled-comparability.mjs --omp=<path>`
 * - `node scripts/tk14-r8-native-multi-original.mjs --omp=<path>`
 *
 * ## What this suite does **not** do
 *
 * It drives no host and no provider. Every assertion is about the pure
 * functions the acceptances use.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  COMPARABILITY_CODES,
  PRESCRIBED_PATH,
  comparisonOf,
  runAcceptance as runComparability,
} from '../../../scripts/tk14-r8-controlled-comparability.mjs';
import {
  MULTI_ORIGINAL_CODES,
  payloads,
  restoreCallsOf,
  restoreResultsOf,
  runAcceptance as runMultiOriginal,
} from '../../../scripts/tk14-r8-native-multi-original.mjs';

/* ===================================================================== *
 * The prescribed tool path.                                              *
 * ===================================================================== */

test('TK-14-R8: the prescribed tool path is one command with one call id', () => {
  assert.equal(PRESCRIBED_PATH.calls, 1);
  assert.equal(PRESCRIBED_PATH.command, 'cat test-run.log');
  assert.equal(PRESCRIBED_PATH.file, 'test-run.log');
  // The call id is **fixed**: the two arms must issue the same call, or
  // the comparison would not be controlled.
  assert.match(PRESCRIBED_PATH.callId, /^call_mco_r8_bash_\d+$/);
});

/* ===================================================================== *
 * The refusal without a host.                                            *
 * ===================================================================== */

test('TK-14-R8: the controlled comparability refuses without an OMP binary', async () => {
  const report = await runComparability({ ompExe: '' });
  assert.equal(report.ok, false);
  assert.equal(report.code, COMPARABILITY_CODES.OMP_EXE_REQUIRED);
  assert.deepEqual(report.arms, []);
});

test('TK-14-R8: the native multi-original acceptance refuses without an OMP binary', async () => {
  const report = await runMultiOriginal({ ompExe: '' });
  assert.equal(report.ok, false);
  assert.equal(report.code, MULTI_ORIGINAL_CODES.OMP_EXE_REQUIRED);
  assert.deepEqual(report.checks, []);
});

/* ===================================================================== *
 * The comparison of the two arms.                                       *
 * ===================================================================== */

test('TK-14-R8: the comparison reports the immediate compression effect', () => {
  const comparison = comparisonOf([
    { armName: 'bypass', receivedBytes: 39325 },
    { armName: 'mco', receivedBytes: 6476 },
  ]);
  assert.equal(comparison.available, true);
  assert.equal(comparison.toolResultBytesSaved, 32849);
  assert.equal(comparison.toolResultBytesSavedPercent, 83.53);
  assert.equal(comparison.bypassToolResultBytes, 39325);
  assert.equal(comparison.mcoToolResultBytes, 6476);
  // The scope is **explicit**: the figure is the tool result's saving,
  // not an end-to-end token claim.
  assert.match(comparison.scope, /not an end-to-end token figure/);
});

test('TK-14-R8: the comparison is unavailable when an arm is missing', () => {
  assert.equal(comparisonOf([{ armName: 'bypass', receivedBytes: 10 }]).available, false);
  assert.equal(comparisonOf([]).available, false);
});

/* ===================================================================== *
 * The separation from the autonomous benchmark.                          *
 * ===================================================================== */

test('TK-14-R8: the controlled measurement is separated from the benchmark', async () => {
  const report = await runComparability({ ompExe: 'C:/nonexistent/omp.exe' });
  // The separation is stated in the report **itself**, not only in the
  // prose: a reader of the artifact must see that the two measurements
  // are not interchangeable.
  assert.equal(report.separation.merged, false);
  assert.match(report.separation.measurement, /tool path is prescribed/);
  assert.match(report.separation.autonomousBenchmark, /model chooses the tool path/);
});

/* ===================================================================== *
 * The payloads of the native acceptance.                                *
 * ===================================================================== */

test('TK-14-R8: the native payloads are seven distinct compressible logs', async () => {
  const texts = payloads();
  assert.equal(texts.length, 7);
  // Every payload is **distinct**: a store with identical originals would
  // not exercise the multi-original path.
  assert.equal(new Set(texts).size, 7);
  // Every payload is large enough for the adapter's minimum, and every
  // one carries the routine lines the log summary elides.
  for (const text of texts) {
    assert.ok(text.length > 1024, 'a payload must exceed the adapter minimum');
    assert.match(text, /✓ .* keeps its state/);
    assert.match(text, /● /);
  }
});

test('TK-14-R8: the native payloads compress with the existing log strategy', async () => {
  const { createCompressorRegistry, createCompressorSetA, createCompressorSetB } = await import('@mco/core');
  const registry = createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]);
  const strategy = registry.get('log');
  const token = `[mco-ref:${'a'.repeat(64)}:tool-result:100:session-x:${'b'.repeat(64)}]`;
  for (const text of payloads()) {
    const result = strategy.compress({
      text,
      byteLength: Buffer.byteLength(text, 'utf8'),
      storeRefToken: token,
    });
    assert.equal(result.kind, 'ok', 'every payload must be compressible');
    assert.ok(result.compressedBytes < result.originalBytes);
  }
});

/* ===================================================================== *
 * The transcript readers.                                               *
 * ===================================================================== */

test('TK-14-R8: the restore calls and the restore results are read in order', () => {
  const session = [
    JSON.stringify({
      type: 'message',
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'c1', name: 'mco_restore_original', arguments: { reference: '[mco-ref:aaa]' } }],
      },
    }),
    JSON.stringify({
      type: 'message',
      message: {
        role: 'toolResult',
        toolName: 'mco_restore_original',
        toolCallId: 'c1',
        isError: false,
        content: [{ type: 'text', text: 'the original' }],
      },
    }),
    JSON.stringify({
      type: 'message',
      message: {
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'c2', name: 'mco_restore_original', arguments: { reference: '[mco-ref:bbb]' } }],
      },
    }),
    JSON.stringify({
      type: 'message',
      message: {
        role: 'toolResult',
        toolName: 'mco_restore_original',
        toolCallId: 'c2',
        isError: true,
        content: [{ type: 'text', text: '[mco-restore-error: unavailable or unauthorized]' }],
      },
    }),
  ].join('\n');
  const calls = restoreCallsOf([session]);
  assert.deepEqual(calls, ['[mco-ref:aaa]', '[mco-ref:bbb]']);
  // Only the **successful** result is a restore: a refused one is not a
  // restore and must never be compared against an original.
  const results = restoreResultsOf([session]);
  assert.equal(results.length, 1);
  assert.equal(results[0].text, 'the original');
});
