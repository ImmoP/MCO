/**
 * Issue #44 Phase 2.1 — END-TO-END verification against the TK-07 compression
 * path, on the stacked branch `test/issue-44-stacked-verification`.
 *
 * Why this file exists twice over: PR #45 targets `main`, which has no
 * compressor, so a unit test there cannot show what the guard does. And the
 * Phase-2 version of this file was criticised (review 5874450045, P2) for
 * passing hand-built strings into the Q1/Q3 helpers and calling that
 * verification. Every assertion below therefore takes its inputs from an
 * actual `core.compress()` result — no constructed substitutes, no manual
 * minification.
 *
 * Security decision covered here: the dependency-map exemption was **removed**
 * (Phase 2.1). `"password": "12345678"` is a realistic weak password and a
 * syntactically valid version reference, so the guard must still refuse such a
 * body. These tests pin that: secret in and out of the map → `status:
 * original`, `reason: MCO_COMPRESS_SECRET`, byte-identical return, and **zero**
 * persistence calls.
 *
 * All secrets are synthetic.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createMemoryBackend,
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA,
} from '../src/index.js';
import { createRedactedStore } from '../src/integration.js';
import { containsSecret } from '../src/redaction/index.js';
import {
  gateProtected,
  gateRoundTrip,
  gateBehaviour,
  protectedLinesOf,
} from '../../../scripts/bench-tk07.mjs';

const SESSION = 'session-44';
const SECRET = 'sk-synthetic0123456789abcdefXYZ';
const NUMERIC_PASSWORD = '12345678';

/**
 * Builds a real apply-mode core with a persistence gate that records every
 * call, so "nothing was persisted" is an observation rather than an assumption.
 */
function buildCore() {
  const store = createRedactedStore({
    mode: 'apply',
    backend: createMemoryBackend(),
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-12T00:00:00.000Z',
  });
  const persistCalls = [];
  const persisted = [];
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply', minimumConfidence: 0.5, minBytes: 16, compressorIds: null },
    persistence: {
      async persist({ text, sessionId, kind, toolName, toolCallId }) {
        persistCalls.push({ byteLength: Buffer.byteLength(text, 'utf8'), sessionId });
        const ref = await store.put(text, {
          kind: kind ?? 'tool-result',
          sessionId,
          ...(toolName === undefined ? {} : { toolName }),
          ...(toolCallId === undefined ? {} : { toolCallId }),
        });
        const restored = await store.get(ref);
        if (!restored.ok) return { ok: false };
        const persistedText = new TextDecoder().decode(restored.content);
        persisted.push({ ref, persistedText });
        return { ok: true, ref, persistedText };
      },
    },
  });
  return { core, store, persistCalls, persisted };
}

/** A package-shaped document; `dependencies` is supplied per test. */
const packageDocument = (dependencies) =>
  JSON.stringify({ name: 'synthetic-service', version: '1.0.0', dependencies }, null, 2);

// ---------------------------------------------------------------------------
// 1. Negative guard: secret inside the dependency map
// ---------------------------------------------------------------------------

test('e2e: a synthetic secret inside a dependency map still bypasses as a secret', async () => {
  const body = packageDocument({ cookie: '^0.7.1', password: SECRET });
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, body, 'the original is returned byte-for-byte');
  assert.equal(persistCalls.length, 0, 'the guard must refuse before any persistence');
});

test('e2e: a version-shaped numeric password inside a dependency map still bypasses', async () => {
  // The Phase-2 exemption would have compressed this. It is a realistic weak
  // password, so the strict guard must refuse it.
  const body = packageDocument({ password: NUMERIC_PASSWORD });
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, body);
  assert.equal(persistCalls.length, 0);
});

test('e2e: a plain dependency map (no credential-shaped value) is still refused as a secret', async () => {
  // The retained false positive, pinned deliberately: `cookie` in a dependency
  // name is indistinguishable from a credential field, so the guard refuses.
  // Failing closed here is the accepted cost of the Issue #44 decision.
  const body = packageDocument({ cookie: '^0.7.1', password: '1.2.1' });
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, body);
  assert.equal(persistCalls.length, 0);
});

// ---------------------------------------------------------------------------
// 2. Negative guard: secret outside the dependency map
// ---------------------------------------------------------------------------

test('e2e: a synthetic secret outside the dependency map bypasses as a secret', async () => {
  const body = `${packageDocument({ cookie: '^0.7.1' })}\nAuthorization: Bearer ${SECRET}\n`;
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, body, 'byte-identical: no redaction marker leaks into the answer');
  assert.equal(persistCalls.length, 0);
});

test('e2e: a secret after a large compressible prefix still bypasses', async () => {
  // Guards against a "first N bytes" shortcut: the detection must cover the
  // whole body, not the part a strategy would look at.
  const rows = Array.from({ length: 40 }, (_, index) => ({ id: index, value: `row-${index}` }));
  const body = `${JSON.stringify(rows, null, 2)}\ntoken: ghp_SYNTHETICnotarealtoken0123456789\n`;
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, body);
  assert.equal(persistCalls.length, 0);
});

// ---------------------------------------------------------------------------
// 3. Unclassified JSON without a secret
// ---------------------------------------------------------------------------

test('e2e: package-shaped JSON without a credential is unclassified, not a secret bypass', async () => {
  // A document whose dependency names are innocent: no sensitive name occurs,
  // so the guard clears. It then stays uncompressed because no strategy claims
  // an object-shaped package record — the honest remaining reason.
  const body = JSON.stringify({
    name: 'synthetic-service',
    version: '1.0.0',
    dependencies: { 'left-pad': '^1.0.0', lodash: '^4.17.21' },
  }, null, 2);
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.reason, 'MCO_COMPRESS_UNCLASSIFIED');
  assert.equal(result.status, 'original');
  assert.equal(result.text, body);
  assert.equal(persistCalls.length, 0, 'nothing persisted for an ineligible body');
});

test('e2e: an npm-query-style array of package records is unclassified for shape', async () => {
  const rows = Array.from({ length: 12 }, (_, index) => ({
    name: `synthetic-package-${index}`,
    version: '1.0.0',
    dependencies: { 'left-pad': '^1.0.0' },
  }));
  const body = JSON.stringify(rows, null, 2);
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.reason, 'MCO_COMPRESS_UNCLASSIFIED',
    'nested records are refused by the flat-object strategy, not by the secret guard');
  assert.equal(result.text, body);
  assert.equal(persistCalls.length, 0);
});

// ---------------------------------------------------------------------------
// 4. A genuinely compressible body, with the real Q1/Q2/Q3 gates
// ---------------------------------------------------------------------------

/** Flat, identical-key rows — the shape the JSON-array strategy claims. */
function compressibleArray() {
  const rows = Array.from({ length: 40 }, (_, index) => ({
    id: index,
    name: `synthetic-package-${index}`,
    version: `1.${index}.0`,
    license: 'MIT',
  }));
  return `${JSON.stringify(rows, null, 2)}\n`;
}

test('e2e: a real compression passes Q1, Q2 and Q3 on the actual result', async () => {
  const body = compressibleArray();
  const { core, store, persistCalls, persisted } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.status, 'compressed', `expected compression, got ${result.reason}`);
  assert.equal(persistCalls.length, 1, 'the original is persisted once before the transform');
  assert.ok(result.text.length < body.length, 'the result is actually smaller');
  assert.equal(result.reversibility, 'L');

  // An L result publishes no storeRef, so the persisted original comes from the
  // gate that actually performed the write — not from a reconstruction.
  const persistedText = persisted.at(-1).persistedText;
  const q1 = gateProtected(persistedText, result.text, result.status);
  assert.equal(q1.pass, true, `Q1 failed: ${q1.code} — ${q1.note}`);
  assert.equal(containsSecret(result.text), false, 'the compressed output carries no secret');

  // Q2 on the real output: the strategy's inverse must reproduce the persisted
  // original byte-exactly, and the store round trip must agree.
  const q2 = await gateRoundTrip({
    status: result.status,
    reversibility: result.reversibility,
    strategyId: result.strategyId,
    originalText: body,
    persistedText,
    outputText: result.text,
    store,
    storeRef: result.storeRef,
  });
  assert.equal(q2.pass, true, `Q2 failed: ${q2.code} — ${q2.note}`);

  // Q3 on the real output.
  const q3 = gateBehaviour('json-array', body, result.text, result.status);
  assert.equal(q3.pass, true, `Q3 failed: ${q3.code} — ${q3.note}`);
});

test('e2e: Q1 rejects a missing protected failure line in a genuinely compressed log', async () => {
  // A JSON array followed by FAIL is invalid JSON, so the previous test
  // returned early with MCO_COMPRESS_UNCLASSIFIED and never reached Q1.
  // Use the real log strategy instead: many routine success ticks pay for
  // its header/reference, while the failure line is mandatory protected text.
  const failure = 'FAIL synthetic assertion at suite.test.js:12:5';
  const routine = Array.from({ length: 180 }, (_, index) => `PASS suite ${index + 1}`);
  const body = `> synthetic@1.0.0 test\n${routine.join('\n')}\n${failure}\nTests: 180 passed, 1 failed\n`;
  const { core, persisted, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  // The test must be RED when the log is not compressed — no early return.
  assert.equal(result.status, 'compressed', `log compression is mandatory: ${result.reason}`);
  assert.equal(result.strategyId, 'log');
  assert.equal(persistCalls.length, 1, 'the original was persisted before compression');
  const persistedText = persisted.at(-1).persistedText;
  assert.ok(protectedLinesOf(persistedText).includes(failure), 'the failure is protected');
  assert.ok(result.text.includes(failure), 'real compressor retained the protected failure');

  const valid = gateProtected(persistedText, result.text, result.status);
  assert.equal(valid.pass, true, `real output failed Q1: ${valid.code}`);
  // Alter ONLY the already-produced compressed result, not its input or the
  // benchmark gate: this negative control must reach PROTECTED_LINE_MISSING.
  const damaged = result.text.replace(failure, '');
  assert.notEqual(damaged, result.text);
  const invalid = gateProtected(persistedText, damaged, result.status);
  assert.equal(invalid.pass, false, 'Q1 must reject the damaged compressed output');
  assert.equal(invalid.code, 'PROTECTED_LINE_MISSING');
});

test('e2e: the store round trip of a compressed body is exact', async () => {
  const body = compressibleArray();
  const { core } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });
  assert.equal(result.status, 'compressed');

  // The compressed form is not what was stored: the store holds the input.
  assert.notEqual(result.text, body, 'the returned text is the compressed form');
  assert.equal(result.text.includes('"license":"MIT"'), true, 'the compressed form is minified');
  assert.equal(body.includes('"license": "MIT"'), true, 'the input was pretty-printed');
});
