/**
 * TK-09 failure evidence: TC-F5 and TC-F6 are K2 product-quality failures.
 *
 * Q2 must fail even when the core safely returns the original body after
 * rejecting a bad lossless candidate. These are deterministic, offline,
 * synthetic core tests, not a TK-14 A/B run or an "actual" token claim.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  STORE_MODES,
  byteLengthOf,
  createCoreE2E,
  createCompressorRegistry,
  createCompressorSetA,
  createMemoryBackend,
  createRedactedStore,
} from '@mco/core';
import { gateRoundTrip } from '../scripts/bench-tk07.mjs';
import { classifyTk09Q2 } from '../scripts/tk09-q2-evidence.mjs';

const SESSION = 'tk09-class2-session';
// Use the same known compressible R fixture shape as the passing TK-09 core
// tests; a synthetic log that the dispatcher does not recognise is not a
// valid TC-F5 setup.
const LOG = Array.from({ length: 28 }, (_, i) => [
  `PASS test/module-${i}.test.js`,
  `    ✓ handles the empty case (${i} ms)`,
  `    ✓ handles the populated case (${i} ms)`,
].join('\n')).join('\n') + '\n';

test('TC-F5: lost R original is a reportable K2 product failure (not K1)', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = createCoreE2E({
    store,
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
  });

  const compressed = await core.compress(LOG, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(compressed.status, 'compressed');
  assert.equal(compressed.reversibility, 'R');
  const originalRef = compressed.storeRef;
  const deleted = await store.purge({ sessionId: SESSION });
  assert.equal(deleted.ok, true);

  const restore = await core.restore(originalRef, SESSION);
  assert.equal(restore.ok, false);
  assert.equal(restore.lost?.code, 'L1');
  assert.equal(restore.text.includes(LOG.slice(0, 40)), false);
  assert.ok(core.stats().store.originals_lost > 0);

  const q2 = await gateRoundTrip({
    status: compressed.status,
    reversibility: compressed.reversibility,
    strategyId: compressed.strategyId,
    originalText: LOG,
    persistedText: LOG,
    outputText: compressed.text,
    store,
    storeRef: originalRef,
  });
  assert.equal(q2.pass, false);
  assert.equal(q2.id, 'Q2');
  assert.equal(q2.code, 'STORE_REF_UNRESOLVED');
  assert.equal(q2.lostCode, 'L1');

  const evidence = classifyTk09Q2({
    q2, restore, coreResult: compressed, storeStats: core.stats().store,
  });
  assert.equal(evidence.tc, 'TC-F5');
  assert.equal(evidence.error_class, 'K2');
  assert.equal(evidence.quality_gates.Q2, 'fail');
  assert.equal(evidence.quality_qualified, false);
  assert.equal(evidence.measurement_validity, 'pending_TK14');
  assert.equal(evidence.lost_reason, 'L1');
  assert.ok(evidence.originals_lost > 0);
  assert.equal(evidence.accounting_complete, true);
  assert.equal(JSON.stringify(evidence).includes(LOG.slice(0, 40)), false);
});

test('TC-F6: rejected class-L inverse remains failed Q2 and K2, not greenwashed', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  const deliberatelyBad = createCompressorRegistry([{
    id: 'tk09-f6-bad-inverse',
    reversibility: 'L',
    detect: () => 1,
    compress: ({ text }) => ({
      kind: 'ok',
      reversibility: 'L',
      text: 'x',
      originalBytes: byteLengthOf(text),
      compressedBytes: 1,
      protectedHits: [],
    }),
    decode: () => 'not-the-original',
  }]);
  const core = createCoreE2E({
    store, registry: deliberatelyBad, policy: { mode: 'apply' },
  });
  const input = 'benign diagnostic line\n'.repeat(70);
  const result = await core.compress(input, { sessionId: SESSION });
  assert.equal(result.status, 'original');
  assert.equal(result.text, input, 'safety fallback must remain byte-exact');
  assert.equal(result.reason, 'MCO_COMPRESS_ROUNDTRIP_FAILED');

  const q2 = await gateRoundTrip({
    status: result.status,
    reason: result.reason,
    reversibility: result.reversibility,
    originalText: input,
    persistedText: input,
    outputText: result.text,
    store,
  });
  assert.equal(q2.pass, false);
  assert.equal(q2.code, 'ROUNDTRIP_REFUSED_BEFORE_PUBLISH');

  const evidence = classifyTk09Q2({
    q2, coreResult: result, storeStats: core.stats().store,
  });
  assert.equal(evidence.tc, 'TC-F6');
  assert.equal(evidence.error_class, 'K2');
  assert.equal(evidence.quality_gates.Q2, 'fail');
  assert.equal(evidence.quality_qualified, false);
  assert.equal(evidence.measurement_validity, 'pending_TK14');
  assert.equal(evidence.originals_lost, 0);
  assert.equal(evidence.accounting_complete, true);
  assert.equal(JSON.stringify(evidence).includes(input.slice(0, 40)), false);
});

test('TC-F5/F6: ordinary bypass and uninformed Q2 failure invent no K2 evidence', async () => {
  const cleanBypass = await gateRoundTrip({ status: 'original', reason: 'MCO_COMPRESS_SECRET' });
  assert.equal(cleanBypass.pass, true);
  assert.equal(classifyTk09Q2({ q2: cleanBypass }), null);

  const nonSpecific = { id: 'Q2', pass: false, code: 'UNKNOWN' };
  assert.equal(classifyTk09Q2({ q2: nonSpecific }), null);

  const incompleteCounter = classifyTk09Q2({
    q2: { id: 'Q2', pass: false, code: 'STORE_REF_UNRESOLVED', lostCode: 'L2' },
    storeStats: { originals_lost: 0 },
  });
  assert.equal(incompleteCounter.error_class, 'K2');
  assert.equal(incompleteCounter.accounting_complete, false);
  assert.equal(incompleteCounter.originals_lost, 0);
});
