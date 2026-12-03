/**
 * SEC #49 / SEC #50 on the TK-07 stack — real `core.compress()` end to end.
 *
 * PR #47 carries the detector/store fix; this suite proves the *stacked*
 * orchestration (TK-06 dispatcher + TK-07 compressor set A + the redacting
 * store) behaves the same way. No fixture here is an author-built compressor
 * output, and every credential is synthetic.
 *
 * Two distinct contracts are pinned:
 *
 * 1. a detected secret → `status:'original'`, `reason:'MCO_COMPRESS_SECRET'`,
 *    the exact input returned, and **zero** persistence calls. `UNCLASSIFIED`
 *    is explicitly rejected: it means "no strategy matched", which is not
 *    evidence that the payload was safe.
 * 2. a refused JSON transformation never becomes a write. It stops at the store
 *    as `StoreRedactionError`, again with zero persistence.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA,
  createMemoryBackend,
  createRedactedStore,
  JOURNAL_ID,
} from '../src/index.js';

const SESSION = 'session-sec49-stack';

/** A persistence gate that records its own calls, so "nothing persisted" is proved. */
function buildCore(options = {}) {
  const backend = options.backend ?? createMemoryBackend();
  const store = createRedactedStore({
    mode: 'apply',
    backend,
    ...(options.extraPatterns === undefined ? {} : { extraPatterns: options.extraPatterns }),
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-12T00:00:00.000Z',
  });
  const persistCalls = [];
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply', minBytes: 16, minimumConfidence: 0.5 },
    persistence: {
      async persist({ text, sessionId, kind, toolName, toolCallId }) {
        persistCalls.push({ text, sessionId });
        const ref = await store.put(text, {
          kind: kind ?? 'tool-result',
          sessionId,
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
  return { core, persistCalls, backend, store };
}

/** Container-shaped secrets behind literal **and** escaped names. */
/** The subset that is one JSON document — safe for the direct store path. */
const DOCUMENT_CONTAINER_SECRETS = Object.freeze([
  { name: 'literal password + object', body: '{"password":{"nested":"12345678"}}' },
  { name: 'escaped password + object', body: '{"pass\\u0077ord":{"nested":"12345678"}}' },
  { name: 'literal password + array', body: '{"password":["12345678","87654321"]}' },
  { name: 'escaped password + array', body: '{"pass\\u0077ord":["12345678","87654321"]}' },
  { name: 'literal token + nested object', body: '{"token":{"a":{"b":"synthetic1234"}}}' },
  { name: 'escaped token + nested object', body: '{"tok\\u0065n":{"a":{"b":"synthetic1234"}}}' },
  { name: 'literal duplicate container keys', body: '{"password":{"a":"12345678"},"password":{"b":"87654321"}}' },
  { name: 'container secret behind a deep nesting level', body: '{"outer":{"middle":[{"inner":{"password":{"nested":"12345678"}}}]}}' },
]);

const CONTAINER_SECRETS = Object.freeze([
  { name: 'literal password + object', body: '{"password":{"nested":"12345678"}}' },
  { name: 'escaped password + object', body: '{"pass\\u0077ord":{"nested":"12345678"}}' },
  { name: 'literal password + array', body: '{"password":["12345678","87654321"]}' },
  { name: 'escaped password + array', body: '{"pass\\u0077ord":["12345678","87654321"]}' },
  { name: 'literal token + nested object', body: '{"token":{"a":{"b":"synthetic1234"}}}' },
  { name: 'escaped token + nested object', body: '{"tok\\u0065n":{"a":{"b":"synthetic1234"}}}' },
  { name: 'literal duplicate container keys', body: '{"password":{"a":"12345678"},"password":{"b":"87654321"}}' },
  {
    name: 'container secret after a compressible JSON prefix',
    body: JSON.stringify(Array.from({ length: 40 }, (_, index) => ({
      index, status: 'ok', operation: 'synthetic-check',
    })), null, 2) + '\n{"password":{"nested":"12345678"}}',
  },
  {
    name: 'container secret behind a deep nesting level',
    body: '{"outer":{"middle":[{"inner":{"password":{"nested":"12345678"}}}]}}',
  },
]);

test('sec49 e2e: a container secret makes the TK-07 guard bypass before any persistence', async () => {
  for (const row of CONTAINER_SECRETS) {
    const { core, persistCalls, backend } = buildCore();
    const result = await core.compress(row.body, { sessionId: SESSION });

    assert.equal(result.status, 'original', row.name);
    assert.equal(result.reason, 'MCO_COMPRESS_SECRET', row.name);
    assert.notEqual(result.reason, 'MCO_COMPRESS_UNCLASSIFIED', row.name);
    assert.equal(result.text, row.body, `${row.name}: returned text must be byte-identical`);
    assert.equal(persistCalls.length, 0, `${row.name}: no persistence before the guard`);
    assert.deepEqual(await backend.list(), [], `${row.name}: the backend stayed empty`);
  }
});

test('sec50 e2e: a forced JSON refusal never reaches persistence and never becomes a write', async () => {
  // The same deterministic refusal fixture as the unit suite: the pattern
  // consumes the closing quote, the comma and the next key, so no safe span
  // exists. The input is above `minBytes`, so the guard asks the detector and
  // the store is the only place that can refuse.
  const refusalInput = '{"a":"x","b":2}';
  const refusalPattern = {
    id: 'sec50-straddle', name: 'sec50-straddle', pattern: 'x","b', flags: 'g', group: 0,
  };
  const { core, persistCalls, backend } = buildCore({ extraPatterns: [refusalPattern] });

  const result = await core.compress(refusalInput, { sessionId: SESSION });
  assert.equal(result.status, 'original', 'a failed persistence returns the original');
  assert.equal(result.text, refusalInput, 'the exact input is handed back');
  // The failure is reported, not swallowed into a successful write.
  assert.notEqual(result.status, 'compressed');
  assert.equal(persistCalls.length, 0, 'no persistence is attempted for a refused body');

  const entries = await backend.list();
  assert.equal(entries.filter((entry) => entry.id !== JOURNAL_ID).length, 0,
    'no content object was written');
  for (const entry of entries) {
    assert.equal(new TextDecoder().decode(entry.bytes).includes('"a":"x"'), false,
      'no backend entry carries the refused input');
  }
});

test('sec49 e2e: a container secret is redacted before the direct store write', async () => {
  // Documents that are *one* JSON document: the scanner widens the container
  // span and the store persists a redacted, still-valid body.
  for (const row of DOCUMENT_CONTAINER_SECRETS) {
    const backend = createMemoryBackend();
    const store = createRedactedStore({ mode: 'apply', backend });
    const ref = await store.put(row.body, {
      kind: 'tool-result', sessionId: SESSION, toolName: 'bash', toolCallId: 'call-sec49',
    });
    const entries = await backend.list();
    const content = entries.filter((entry) => entry.id !== JOURNAL_ID);
    assert.equal(content.length, 1, `${row.name}: one content object`);
    const stored = new TextDecoder().decode(content[0].bytes);
    assert.equal(stored.includes('12345678'), false, `${row.name}: backend bytes`);
    assert.equal(stored.includes('synthetic1234'), false, `${row.name}: backend bytes (token)`);
    assert.doesNotThrow(() => JSON.parse(stored), `${row.name}: stored JSON parses`);
    const restored = await store.get(ref);
    assert.equal(restored.ok, true);
  }
});

test('sec49 e2e: a container secret embedded in prose is refused, never partially written', async () => {
  // No structural answer exists (the body is not one JSON document), so the
  // only safe outcomes are "nothing written" or "secret removed". Deleting the
  // lone `{` and keeping the container body was the SEC #49 defect; the store
  // must now refuse with a typed error and leave the backend empty.
  const backend = createMemoryBackend();
  const store = createRedactedStore({ mode: 'apply', backend });
  const body = 'log line: {"password":{"nested":"12345678"}} end';
  await assert.rejects(
    () => store.put(body, {
      kind: 'tool-result', sessionId: SESSION, toolName: 'bash', toolCallId: 'call-sec49',
    }),
    (error) => {
      assert.equal(error.name, 'StoreRedactionError');
      assert.equal(error.code, 'MCO_STORE_REDACTION_FAILED');
      assert.equal(String(error.message).includes('12345678'), false);
      return true;
    },
  );
  assert.deepEqual(await backend.list(), [], 'nothing was written');
});

test('sec49-stack: genuine compression of harmless data still succeeds', async () => {
  // Guard against "the guard refuses everything now": a real compression must
  // still produce a compressed result and persist it exactly once.
  const rows = Array.from({ length: 40 }, (_, index) => ({
    index, status: 'ok', operation: 'synthetic-check', source: 'fixture',
  }));
  const body = JSON.stringify(rows, null, 2) + '\n';
  const { core, persistCalls } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });

  assert.equal(result.status, 'compressed', String(result.reason));
  assert.equal(result.strategyId, 'json-array');
  assert.equal(persistCalls.length, 1, 'exactly one persistence call');
  assert.ok(result.text.length < body.length, 'the result is strictly smaller');
});

test('sec49-stack: Q1, Q2 and Q3 hold on a genuinely compressed result', async () => {
  const rows = Array.from({ length: 40 }, (_, index) => ({
    index, status: 'ok', operation: 'synthetic-check', source: 'fixture',
  }));
  const body = JSON.stringify(rows, null, 2) + '\n';
  const { core } = buildCore();
  const result = await core.compress(body, { sessionId: SESSION });
  assert.equal(result.status, 'compressed', String(result.reason));

  // Q1 — no credential-shaped token survives.
  assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u.test(result.text), false, 'Q1 no e-mail');
  assert.equal(/\b(?:ghp_|glpat-|sk-)[A-Za-z0-9_-]{16,}\b/u.test(result.text), false, 'Q1 no token shape');
  assert.equal(/-----BEGIN[ A-Z]*PRIVATE KEY-----/u.test(result.text), false, 'Q1 no PEM block');
  // Q2 — no row was dropped, so the strategy's reversibility claim holds.
  assert.equal((result.text.match(/"index"/gu) ?? []).length, 40, 'Q2 no rows dropped');
  // Q3 — strictly smaller, via the declared strategy.
  assert.ok(result.text.length < body.length, 'Q3 size reduction');
  assert.equal(result.strategyId, 'json-array');
});

test('sec49-stack: the guard answer and the store answer agree on what a secret is', async () => {
  // One catalogue decides both: a payload the guard calls safe must not be
  // refused by the store, and vice versa. A disagreement is the SEC #49 class
  // of bug (a hit the compressor guard could not see).
  const probes = [
    ...CONTAINER_SECRETS.map((row) => ({ name: row.name, body: row.body, secret: true })),
    {
      name: 'harmless JSON array',
      body: JSON.stringify(
        Array.from({ length: 40 }, (_, index) => ({ index, status: 'ok', source: 'fixture' })),
        null,
        2,
      ) + '\n',
      secret: false,
    },
  ];
  for (const probe of probes) {
    const { core, persistCalls } = buildCore();
    const result = await core.compress(probe.body, { sessionId: SESSION });
    if (probe.secret) {
      assert.equal(result.reason, 'MCO_COMPRESS_SECRET', probe.name);
      assert.equal(persistCalls.length, 0, probe.name);
    } else {
      assert.equal(result.status, 'compressed', probe.name);
      assert.equal(persistCalls.length, 1, probe.name);
    }
  }
});
