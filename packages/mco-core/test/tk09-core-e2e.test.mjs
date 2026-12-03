/**
 * TK-09: core-only E2E acceptance. All three backends execute the same
 * redaction -> confirmed write -> compression -> restore -> loss path.
 * No adapter, provider, gateway or network access is involved.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';

import {
  STORE_MODES,
  createCoreE2E,
  createRedactedStore,
  createMemoryBackend,
  createCompressorRegistry,
  createCompressorSetA,
  deriveStorageId,
  byteLengthOf,
  JOURNAL_ID,
} from '@mco/core';
import { createTk03BackendAdapter } from '../src/store/backends/tk03.js';
import { FileOriginalStore, SqliteOriginalStore } from '../src/store-backends.js';

const SESSION = 'tk09-session-a';
const STAMP = '2026-11-13T12:00:00.000Z';
const TOKEN = 'sk-abcdef0123456789abcdef0123456789';
const registry = createCompressorRegistry(createCompressorSetA());
const log = Array.from({ length: 28 }, (_, i) => [
  `PASS test/module-${i}.test.js`,
  `    ✓ handles the empty case (${i} ms)`,
  `    ✓ handles the populated case (${i} ms)`,
].join('\n')).join('\n') + '\n';
const json = JSON.stringify(
  Array.from({ length: 20 }, (_, i) => ({ id: i, name: `fixture-${i}`, ok: true })),
  null, 2,
) + '\n';

function pipeline(store, mode = 'apply', configuredRegistry = registry) {
  return createCoreE2E({
    store,
    registry: configuredRegistry,
    policy: { mode },
  });
}

/** Keeps the real backends isolated, closes handles and removes all artifacts. */
async function withBackend(name, run) {
  const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), `mco-tk09-${name}-`));
  let legacy;
  try {
    let backend;
    if (name === 'memory') {
      backend = createMemoryBackend();
    } else if (name === 'file') {
      legacy = new FileOriginalStore({ directory });
      backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    } else {
      const { DatabaseSync } = await import('node:sqlite');
      legacy = new SqliteOriginalStore({
        database: new DatabaseSync(nodePath.join(directory, 'originals.sqlite')),
      });
      backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    }
    await run(backend);
  } finally {
    try { await legacy?.close(); } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
}

for (const backendName of ['memory', 'file', 'sqlite']) {
  test(`TK-09 ${backendName}: R compresses only after persisted read and restores exact content`, async () => {
    await withBackend(backendName, async (backend) => {
      const store = createRedactedStore({
        backend, mode: STORE_MODES.APPLY, timestamp: () => STAMP,
      });
      // Only genuine factory-built stores may reach the TK-09 pipeline.
      const core = pipeline(store);
      const result = await core.compress(log, {
        sessionId: SESSION, kind: 'tool-result', toolHint: 'bash', toolName: 'bash',
      });
      assert.equal(result.status, 'compressed', result.reason);
      assert.equal(result.reversibility, 'R');
      assert.equal(result.text.includes('[mco-ref:'), true);
      assert.equal(result.text.includes(TOKEN), false);
      const restored = await core.restore(result.storeRef, SESSION);
      assert.equal(restored.ok, true);
      assert.equal(restored.text, log);
      assert.equal(core.stats().store.originals_lost, 0);

      const deletion = await store.purge({ sessionId: SESSION });
      assert.equal(deletion.ok, true);
      const missing = await core.restore(result.storeRef, SESSION);
      assert.equal(missing.ok, false);
      assert.equal(missing.lost?.code, 'L1');
      assert.equal(missing.text.includes('original unavailable'), true);
      assert.equal(missing.text.includes(log.slice(0, 20)), false);
      assert.equal(core.stats().store.originals_lost, 1);
    });
  });

  test(`TK-09 ${backendName}: L verifies against persisted bytes, without publishing an R reference`, async () => {
    await withBackend(backendName, async (backend) => {
      const store = createRedactedStore({
        backend, mode: STORE_MODES.APPLY, timestamp: () => STAMP,
      });
      const core = pipeline(store);
      const result = await core.compress(json, {
        sessionId: SESSION, kind: 'tool-result', toolHint: 'other',
      });
      assert.equal(result.status, 'compressed', result.reason);
      assert.equal(result.reversibility, 'L');
      assert.equal(Object.hasOwn(result, 'storeRef'), false);
      assert.deepEqual(JSON.parse(result.text), JSON.parse(json));
      const entries = await store.list();
      assert.equal(entries.length, 1);
      const restored = await core.restore(entries[0], SESSION);
      assert.equal(restored.ok, true);
      assert.equal(restored.text, json);
      assert.equal(core.stats().store.originals_lost, 0);
    });
  });
}

test('TK-09: analyze mode never writes or mutates the agent payload', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.ANALYZE });
  const core = pipeline(store, 'analyze');
  const result = await core.compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'original');
  assert.equal(result.text, log);
  assert.equal((await backend.list()).length, 0);
});

test('TK-09: a secret payload is redacted before compression, and the secret never reaches the store', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  const raw = log + `Authorization: Bearer ${TOKEN}\n`;

  // The redacted pipeline: the redaction runs **before** the compression
  // guard, so a catalogue-detected secret no longer forces a bypass that
  // would leave the raw secret in the agent's session. The payload is
  // compressed — and what is compressed and persisted is the **redacted**
  // form, never the raw one.
  const result = await core.compress(raw, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'compressed');
  assert.equal(result.text.includes(TOKEN), false, 'the compressed text carries no secret');
  // The store's own list holds the references; the backend additionally
  // carries the journal entry, which is not a reference.
  assert.equal((await store.list()).length, 1, 'the redacted original is persisted');

  // The persisted bytes are the redacted form, and the restore returns
  // exactly those bytes — the secret is in neither.
  const restored = await core.restore(result.storeRef, SESSION);
  assert.equal(restored.ok, true);
  assert.equal(restored.text.includes(TOKEN), false, 'the restored original carries no secret');
  assert.equal(restored.text, result.redactedOriginal,
    'the restore delivers exactly the redacted persisted form');

  // A direct store write is redacted as well — the store is the last line of
  // defence and it redacts on its own.
  const ref = await store.put(raw, { kind: 'tool-result', sessionId: SESSION });
  const direct = await core.restore(ref, SESSION);
  assert.equal(direct.ok, true);
  assert.equal(direct.text.includes(TOKEN), false);
});

test('TK-09: invalid session authority is rejected without reading the store', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  const out = await core.compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(out.status, 'compressed');
  const foreign = await core.restore(out.storeRef, 'different-session');
  assert.equal(foreign.ok, false);
  assert.equal(foreign.code, 'MCO_RESTORE_REF_INVALID');
  assert.equal(core.stats().store.originals_lost, 0);
  const forged = await core.restore({ ...out.storeRef, authority: '0'.repeat(64) }, SESSION);
  assert.equal(forged.ok, false);
  assert.equal(forged.lost?.code, 'L3');
  assert.equal(core.stats().store.originals_lost, 1);
});

test('TK-09: caller kind is descriptive; authority and trusted journal govern restore', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  const result = await core.compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'compressed');

  const renamed = await core.restore({ ...result.storeRef, kind: 'diagnostic' }, SESSION);
  assert.equal(renamed.ok, true, 'kind is not an authorization field');
  assert.equal(renamed.text, log, 'restore is byte-exact despite descriptive relabelling');
  assert.equal(core.stats().store.originals_lost, 0);

  const hostile = await core.restore(
    { ...result.storeRef, authority: '0'.repeat(64), kind: 'diagnostic' },
    SESSION,
  );
  assert.equal(hostile.ok, false, 'unknown authority must remain denied');
  assert.equal(hostile.lost?.code, 'L3');
  assert.equal(JSON.stringify(hostile).includes(log.slice(0, 30)), false);
  assert.equal(core.stats().store.originals_lost, 1);
});

test('TK-09: mutable reference fields are snapshotted before restore', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  const result = await core.compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'compressed');
  let reads = 0;
  const ref = {
    ...result.storeRef,
    get sessionId() {
      reads += 1;
      return reads === 1 ? SESSION : 'foreign-session';
    },
  };
  const restored = await core.restore(ref, SESSION);
  assert.equal(restored.ok, true);
  assert.equal(restored.text, log);
  assert.equal(reads, 1, 'authorised ref fields must be read only once');
});

test('TK-09: restore preserves an initial UTF-8 BOM exactly', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  const raw = '\uFEFF' + log;
  const ref = await store.put(raw, { kind: 'tool-result', sessionId: SESSION });
  const restored = await core.restore(ref, SESSION);
  assert.equal(restored.ok, true);
  assert.equal(restored.text, raw);
});

test('TK-09: rejects structural fake stores before any persistence', () => {
  let writes = 0;
  const forgedStore = {
    mode: 'apply',
    put: async () => { writes += 1; },
    get: async () => ({ ok: true, content: new Uint8Array() }),
    stats: () => ({}),
  };
  assert.throws(() => pipeline(forgedStore), /createRedactedStore instance/);
  assert.equal(writes, 0);
});

test('TK-09: public store method replacement cannot bypass factory redaction', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  store.put = async () => { throw new Error('untrusted replacement'); };
  store.get = async () => { throw new Error('untrusted replacement'); };
  const result = await core.compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'compressed');
  const restored = await core.restore(result.storeRef, SESSION);
  assert.equal(restored.ok, true);
  assert.equal(restored.text, log);
});

test('TK-09: missing post-write read confirmation bypasses compression', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const originalRead = backend.read.bind(backend);
  backend.read = (id) => id === JOURNAL_ID ? originalRead(id) : Promise.resolve(undefined);
  const result = await pipeline(store).compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'original');
  assert.equal(result.text, log);
  assert.equal(result.reason, 'MCO_COMPRESS_PERSISTENCE_FAILED');
});

test('TK-09: L2 backend read failure does not invent an original', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  const result = await core.compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'compressed');
  const read = backend.read.bind(backend);
  backend.read = (id) => id === JOURNAL_ID
    ? read(id)
    : Promise.reject(new Error(`do not echo ${TOKEN}`));
  const lost = await core.restore(result.storeRef, SESSION);
  assert.equal(lost.ok, false);
  assert.equal(lost.lost?.code, 'L2');
  assert.equal(lost.text.includes(TOKEN), false);
  assert.equal(core.stats().store.originals_lost, 1);
});

test('TK-09: L4 mutated bytes are not returned as an original', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = pipeline(store);
  const result = await core.compress(log, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'compressed');
  await backend.write({
    id: deriveStorageId(result.storeRef.id, SESSION),
    bytes: new TextEncoder().encode('tampered stored data'),
    meta: {},
  });
  const lost = await core.restore(result.storeRef, SESSION);
  assert.equal(lost.ok, false);
  assert.equal(lost.lost?.code, 'L4');
  assert.equal(core.stats().store.originals_lost, 1);
});

test('TK-09: write failure safely bypasses and a bad L round trip is rejected', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const realWrite = backend.write.bind(backend);
  backend.write = async () => { throw new Error(`do not echo ${TOKEN}`); };
  const rejected = await pipeline(store).compress(log, { sessionId: SESSION, toolHint: 'bash' });
  backend.write = realWrite;
  assert.equal(rejected.status, 'original');
  assert.equal(rejected.text, log);
  assert.equal((await backend.list()).length, 0);

  const badL = createCompressorRegistry([{
    id: 'bad-roundtrip',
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
    decode: () => 'not the persisted original',
  }]);
  const pipelineBad = pipeline(store, 'apply', badL);
  const result = await pipelineBad.compress('plain text '.repeat(80), { sessionId: SESSION });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_ROUNDTRIP_FAILED');
});

test('TK-09: class I cannot enter the end-to-end registry', () => {
  assert.throws(() => createCompressorRegistry([{
    id: 'irreversible',
    reversibility: 'I',
    detect: () => 1,
    compress: () => ({ kind: 'ok', text: 'x' }),
  }]), (error) => error?.code === 'MCO_COMPRESS_STRATEGY_UNSAFE_CLASS');
});

test('TK-09: apply policy refuses an analyze-only store', () => {
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: 'analyze' });
  assert.throws(() => pipeline(store, 'apply'), /apply-mode redacted store/);
});
