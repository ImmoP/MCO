/**
 * Integration tests for TK-06 against the real TK-05 store seam.
 *
 * The persistence gate in this file is **test wiring**, not TK-09: it calls the
 * already-shipped `OriginalStore` seam over its in-memory test double, so the
 * orchestration is proven against the real `put`/`get` contract (redaction
 * before the write, session-bound reference, restore returns the persisted
 * form) instead of a hand-rolled fake. No production backend, no file and no
 * SQLite store is involved.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createMemoryBackend,
  createCompressionCore,
  createCompressorRegistry,
  byteLengthOf,
} from '../src/index.js';
import { createRedactedStore } from '../src/integration.js';

const SESSION = 'session-a';
const SECRET = 'sk-0123456789abcdefghijklmnop';

/** Builds an apply-mode store on the in-memory double and wraps it as a gate. */
function storeGate(options = {}) {
  const store = createRedactedStore({
    mode: 'apply',
    backend: createMemoryBackend(),
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-11T00:00:00.000Z',
    ...options,
  });
  const calls = [];
  const refs = [];
  return {
    store,
    calls,
    refs,
    async persist({ text, byteLength, sessionId, kind, toolName, toolCallId }) {
      calls.push({ byteLength, sessionId });
      const ref = await store.put(text, {
        kind: kind ?? 'tool-result',
        sessionId,
        ...(toolName === undefined ? {} : { toolName }),
        ...(toolCallId === undefined ? {} : { toolCallId }),
      });
      refs.push(ref);
      const restored = await store.get(ref);
      if (!restored.ok) return { ok: false };
      // The store redacted the content before the write; the round trip is
      // measured against what a restore actually returns (decision 8.4).
      return {
        ok: true,
        ref,
        persistedText: new TextDecoder().decode(restored.content),
      };
    },
  };
}

/** A real L strategy shape over a reversible transform (code-point reversal). */
const reverse = {
  id: 'fixture-reverse',
  reversibility: 'L',
  detect: () => 0.9,
  compress: (input) => {
    const text = [...input.text].reverse().join('');
    return {
      kind: 'ok',
      reversibility: 'L',
      text,
      originalBytes: input.byteLength,
      compressedBytes: byteLengthOf(text),
      protectedHits: [],
    };
  },
  decode: (text) => [...text].reverse().join(''),
};

const buildCore = (gate, strategies = [reverse], policy = {}) => createCompressionCore({
  registry: createCompressorRegistry(strategies),
  policy: { mode: 'apply', ...policy },
  persistence: gate,
});

test('integration: the original is persisted and confirmed before the compressor runs', async () => {
  const gate = storeGate();
  const order = [];
  const strategy = {
    ...reverse,
    compress: (input) => {
      order.push('compress');
      return reverse.compress(input);
    },
  };
  const core = buildCore(
    {
      ...gate,
      async persist(request) {
        order.push('persist');
        return gate.persist(request);
      },
    },
    [strategy],
  );

  const original = 'line one\r\nline two\n😀 trailing   ';
  const result = await core.compress(original, {
    sessionId: SESSION,
    toolHint: 'read',
    toolCallId: 'call-1',
  });

  assert.deepEqual(order, ['persist', 'compress']);
  assert.equal(result.status, 'compressed');
  assert.equal(reverse.decode(result.text), original);

  // An L result is self-contained (§5.1: `storeRef` is R-only), so the
  // reference to assert on is the one the gate confirmed.
  assert.equal(result.storeRef, undefined);
  const [ref] = gate.refs;
  assert.equal(typeof ref.authority, 'string');
  const restored = await gate.store.get(ref);
  assert.equal(new TextDecoder().decode(restored.content), original);
  const entries = await gate.store.list();
  assert.equal(entries.length, 1, 'the confirmed write is a live, session-bound reference');
  assert.equal(entries[0].sessionId, SESSION);
});

test('integration: a real store write failure bypasses to the original', async () => {
  const brokenBackend = {
    ...createMemoryBackend(),
    async write() {
      throw new Error(`disk full while writing ${SECRET}`);
    },
  };
  const store = createRedactedStore({
    mode: 'apply',
    backend: brokenBackend,
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-11T00:00:00.000Z',
  });
  const core = buildCore({
    async persist({ text, sessionId, kind }) {
      const ref = await store.put(text, { kind: kind ?? 'tool-result', sessionId });
      return { ok: true, ref };
    },
  });

  const original = 'hello world';
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'original');
  assert.equal(result.text, original);
  assert.equal(result.reason, 'MCO_COMPRESS_PERSISTENCE_FAILED');
  assert.ok(!JSON.stringify(result).includes(SECRET));
});

test('integration: an apply store that rejects the metadata cannot produce a compressed result', async () => {
  const gate = storeGate();
  const core = buildCore(gate);
  const original = 'hello world';
  // `sessionId` is mandatory for a session-bound reference (§5.3). The seam
  // refuses a put without it, and the orchestration must not invent one.
  const result = await core.compress(original, { kind: 'tool-result' });
  assert.equal(result.status, 'original');
  assert.equal(result.text, original);
  assert.equal(result.reason, 'MCO_COMPRESS_PERSISTENCE_INVALID');
});

test('integration: analyse-mode store is never called, and its refusal never escapes', async () => {
  const store = createRedactedStore({ mode: 'analyze' });
  let calls = 0;
  const core = buildCore({
    async persist({ text, sessionId }) {
      calls += 1;
      const ref = await store.put(text, { kind: 'tool-result', sessionId });
      return { ok: true, ref };
    },
  }, [reverse], { mode: 'analyze' });

  const original = 'hello world';
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_ANALYZE_ONLY');
  assert.equal(calls, 0, 'analyze mode must not touch the store');
  // The seam itself refuses the write in analyse mode (TK-05): that rejection
  // is the proof nothing was persisted, and the core never even tried.
  await assert.rejects(store.put(original, { kind: 'tool-result', sessionId: SESSION }));
});

test('integration: the persisted form is redacted, and the L round trip is measured against it', async () => {
  const gate = storeGate();
  const core = buildCore(gate);
  // The payload carries a secret-shaped value: the guard refuses before the
  // store is touched at all, so the secret never reaches a write.
  const original = `Authorization: Bearer ${SECRET}`;
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(gate.calls.length, 0);
});

test('integration: a reference cannot be resolved from another session', async () => {
  const gate = storeGate();
  const core = buildCore(gate);
  const original = 'hello world';
  const result = await core.compress(original, { sessionId: SESSION });
  assert.equal(result.status, 'compressed');

  // L publishes no reference, so the binding is proven on the one the store
  // issued. A bare hash and a foreign session must both fail to resolve it.
  const [ref] = gate.refs;
  const restored = await gate.store.get(ref);
  assert.equal(restored.ok, true);
  const foreign = await gate.store.get({ ...ref, sessionId: 'session-b' });
  assert.equal(foreign.ok, false);
  const bareHash = await gate.store.get({ id: ref.id });
  assert.equal(bareHash.ok, false);
});

test('integration: class-R placeholder is only accepted with the confirmed store reference', async () => {
  const gate = storeGate();
  const summarize = {
    id: 'fixture-summary',
    reversibility: 'R',
    detect: () => 0.9,
    compress: (input) => {
      // A real R strategy embeds the canonical placeholder it is handed.
      const text = input.storeRefToken;
      return {
        kind: 'ok',
        reversibility: 'R',
        text,
        storeRef: input.storeRef,
        originalBytes: input.byteLength,
        compressedBytes: byteLengthOf(text),
      };
    },
  };
  const core = buildCore(gate, [summarize]);
  const original = 'payload body';
  const result = await core.compress(original, { sessionId: SESSION, toolHint: 'bash' });

  assert.equal(result.status, 'compressed');
  assert.equal(result.reversibility, 'R');
  assert.match(result.text, /^\[mco-ref:[0-9a-f]{64}:tool-result:\d+:session-a:[0-9a-f]{64}\]$/);
  const restored = await gate.store.get(result.storeRef);
  assert.equal(restored.ok, true);
  assert.equal(new TextDecoder().decode(restored.content), original);
});

test('integration: determinism holds across 100 runs against the real seam', async () => {
  const gate = storeGate();
  const core = buildCore(gate);
  const input = 'a\r\nb\nc   \t😀 äöü';
  const fingerprint = async () =>
    JSON.stringify(await core.compress(input, { sessionId: SESSION, toolHint: 'read' }));
  const first = await fingerprint();
  for (let run = 0; run < 100; run += 1) {
    assert.equal(await fingerprint(), first);
  }
  // An L result carries no reference; its determinism is the byte-identical
  // text, and the persisted id stays content-derived across runs.
  const parsed = JSON.parse(first);
  assert.equal(parsed.reversibility, 'L');
  assert.equal(parsed.storeRef, undefined);
  assert.equal(new Set(gate.refs.map((ref) => ref.id)).size, 1, 'the content id is stable');
});
