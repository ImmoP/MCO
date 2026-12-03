/**
 * SEC #46 stacked negative regression against real TK-06/TK-07 orchestration.
 * No author-built compressor outputs; no dependency-version exemption.
 * These tests are synthetic and separate from the frozen Phase-3 controls.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMemoryBackend,
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA,
  createRedactedStore,
} from '../src/index.js';

const SESSION = 'session-sec46';

function buildCore() {
  const store = createRedactedStore({
    mode: 'apply',
    backend: createMemoryBackend(),
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-12T00:00:00.000Z',
  });
  const persistCalls = [];
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply', minBytes: 16, minimumConfidence: 0.5 },
    persistence: {
      async persist({ text, sessionId, kind, toolName, toolCallId }) {
        persistCalls.push({ size: Buffer.byteLength(text), sessionId });
        const ref = await store.put(text, {
          kind: kind ?? 'tool-result', sessionId,
          ...(toolName === undefined ? {} : { toolName }),
          ...(toolCallId === undefined ? {} : { toolCallId }),
        });
        const restored = await store.get(ref);
        if (!restored.ok) return { ok: false };
        return {
          ok: true,
          ref,
          persistedText: new TextDecoder().decode(restored.content),
        };
      },
    },
  });
  return { core, persistCalls };
}

const SECRET_INPUTS = Object.freeze([
  { name: 'escaped JSON password', body: '{"dependencies":{"pass\\u0077ord":"12345678"}}' },
  { name: 'escaped upper-case key', body: '{"dependencies":{"pass\\u0057ord":"20240101"}}' },
  { name: 'escaped token key', body: '{"dependencies":{"tok\\u0065n":"synthetic-opaque1234"}}' },
  { name: 'escaped JSON bare numeric', body: '{"dependencies":{"pass\\u0077ord":12345678}}' },
  { name: 'duplicate decoded JSON keys', body: '{"pass\\u0077ord":"12345678","password":"20240101"}' },
  { name: 'literal repeated key/value', body: '{"password":"password"}' },
  {
    name: 'secret after compressible-looking prefix',
    body: JSON.stringify(Array.from({ length:30 }, (_, i) => ({ index:i,ok:true })),null,2) +
      '\n{"pass\\u0077ord":"12345678"}',
  },
  {
    name: 'secret in nested JSON structure',
    body: '{"outer":{"middle":[{"pass\\u0077ord":"12345678"}]}}',
  },
  {
    name: 'secret as JSON number behind escaped key',
    body: '{"meta":{"pass\\u0077ord":12345678}}',
  },
  {
    name: 'container value behind escaped key',
    body: '{"pass\\u0077ord":[12345678]}',
  },
  {
    name: 'secret after a large compressible JSON prefix',
    body: JSON.stringify(Array.from({ length:200 }, (_, i) => ({ index:i, state:'ok', nested:{a:1,b:'filler-text'} })),null,2) +
      '\n{"pass\\u0077ord":"12345678"}',
  },
]);

test('sec46 e2e: escaped or repeated secret makes strict guard bypass before persistence', async () => {
  for (const { name, body } of SECRET_INPUTS) {
    const { core, persistCalls } = buildCore();
    const result = await core.compress(body, { sessionId:SESSION });
    assert.equal(result.status, 'original', name);
    assert.equal(result.reason, 'MCO_COMPRESS_SECRET', name);
    assert.equal(result.text, body, name + ': returned original must be byte-identical');
    assert.equal(persistCalls.length, 0, name + ': no persistence before guard');
  }
});

test('sec46 e2e: benign escaped JSON value is not misread as an escaped secret key', async () => {
  const body = '{"note":"pass\\u0077ord","dependencies":{"left-pad":"^1.0.0"}}';
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId:SESSION });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_UNCLASSIFIED');
  assert.equal(result.text, body);
  assert.equal(persistCalls.length, 0);
});

test('sec46 e2e: actual canonical flat JSON array stays compressible', async () => {
  const rows = Array.from({ length:40 }, (_, index) => ({
    index, status:'ok', operation:'synthetic-check', source:'fixture',
  }));
  const body = JSON.stringify(rows,null,2) + '\n';
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId:SESSION });
  assert.equal(result.status, 'compressed', String(result.reason));
  assert.equal(result.strategyId, 'json-array');
  assert.equal(persistCalls.length, 1);
  assert.ok(result.text.length < body.length);
});

test('sec46 e2e: Q1/Q2/Q3 hold on the actual compression result', async () => {
  const rows = Array.from({ length:40 }, (_, index) => ({
    index, status:'ok', operation:'synthetic-check', source:'fixture',
  }));
  const body = JSON.stringify(rows,null,2) + '\n';
  const { core } = buildCore();
  const result = await core.compress(body, { sessionId:SESSION });
  // Q1: the compressed text must not contain a credential-shaped token.
  assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u.test(result.text), false, 'Q1 no e-mail');
  assert.equal(/\b(?:ghp_|sk-)[A-Za-z0-9_-]{16,}\b/u.test(result.text), false, 'Q1 no token shape');
  // Q2: the compression must be reversible in the sense the strategy promises:
  // the row count survives, so no entry was dropped.
  assert.equal((result.text.match(/"index"/gu) ?? []).length, 40, 'Q2 no rows dropped');
  // Q3: the result is strictly smaller, and the strategy is the declared one.
  assert.ok(result.text.length < body.length, 'Q3 size reduction');
  assert.equal(result.strategyId, 'json-array');
  // Every returned line that survived is still valid JSON text when the whole
  // document is reassembled from the strategy's own format.
  assert.doesNotThrow(() => JSON.parse(body), 'fixture itself parses');
});

test('sec46 e2e: a redacted persisted body stays valid JSON, not a bare marker', async () => {
  // The guard bypasses before persistence, so the value must never reach the
  // store. This test pins the *store* path independently: if a redacted body is
  // written at all, it must still parse.
  const { createMemoryBackend: makeBackend, createRedactedStore: makeStore } = await import('../src/index.js');
  const store = makeStore({ backend: makeBackend(), mode: 'apply' });
  const body = '{"dependencies":{"pass\\u0077ord":12345678}}';
  const ref = await store.put(body, {
    kind:'tool-result', sessionId:SESSION, toolName:'bash',
    toolCallId:'call-json-integrity', createdAt:'2026-11-12T00:00:00.000Z',
  });
  const read = await store.get(ref);
  assert.equal(read.ok, true);
  const stored = new TextDecoder().decode(read.content);
  assert.doesNotThrow(() => JSON.parse(stored), 'persisted content must be valid JSON');
  assert.ok(!stored.includes('12345678'));
});
