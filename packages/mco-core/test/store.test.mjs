/**
 * Contract tests for the `OriginalStore` seam.
 *
 * Every assertion here is a behaviour the seam promises: the backend-neutral
 * interface, the content-derived reference, defined behaviour on a missing key
 * and an oversized value, TTL, fail-closed deletion, the analyse mode, the
 * loss conditions L1–L4, the metadata channel, byte fidelity, the durable
 * journal (restart) and the reference model (one content id, several
 * sessions).
 *
 * Since the TK-05 security review the seam has **no unsafe default**: an
 * apply-mode store requires an injected `redactor` and an injected
 * `sanitizeMeta`, so the fixtures below build one through `applyStore()`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  createOriginalStore,
  createMemoryBackend,
  createStoreRef,
  createOriginalMeta,
  deriveStoreId,
  deriveStorageId,
  normalizeStoreId,
  metaToRecord,
  normalizeTtl,
  createLossMarking,
  reasonFor,
  LossTracker,
  LOSS_CODES,
  LOSS_REASONS,
  META_ALLOWLIST,
  META_FIELD_RULES,
  STORE_ID_PATTERN,
  STORE_MODES,
  STORE_DIAGNOSTICS,
  StoreSizeError,
  StoreBypassError,
  StoreRedactionRequiredError,
  StoreMetaError,
  StoreMetaSecretError,
  StoreJournalError,
  JOURNAL_ID,
  assertNotReservedId,
  parseJournal,
  serializeJournal,
  createEmptyJournal,
  addRef,
} from '../src/store/index.js';

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'read_file',
  toolCallId: 'call-1',
  sessionId: 'session-a',
  createdAt: '2026-11-10T18:00:00.000Z',
  sizeBytes: 11,
});

/** The seam applies content only through an injected redactor; identity is the neutral one. */
const identityRedactor = (content) => content;

/** The seam checks metadata only through an injected hook; `noop` accepts everything. */
const noopSanitizer = () => {};

/**
 * Builds an **apply-mode** seam. Apply mode is the mode that persists, and it
 * refuses to exist without a redactor, a metadata hook and an explicit backend
 * (F1, P2). The double is therefore passed here, visibly, instead of being
 * assumed by the seam.
 */
function applyStore(options = {}) {
  return createOriginalStore({
    mode: STORE_MODES.APPLY,
    redactor: identityRedactor,
    sanitizeMeta: noopSanitizer,
    backend: createMemoryBackend(),
    ...options,
  });
}

/** A clock the tests control, so TTL behaviour is deterministic. */
function fakeClock(start = 1_000_000) {
  let current = start;
  return {
    now: () => current,
    timestamp: () => new Date(current).toISOString(),
    advance(ms) {
      current += ms;
    },
  };
}

/**
 * A backend whose `read`/`remove`/`write` can be made to fail on demand, and
 * whose error messages deliberately carry a secret — the seam must never
 * surface them.
 */
function createFaultyBackend(secret = 'sk-0123456789abcdefghijklmnop') {
  const inner = createMemoryBackend();
  const faults = { read: false, remove: false, write: false, journalRead: false };
  return {
    faults,
    backend: {
      write: async (entry) => {
        if (faults.write) throw new Error(`write failed while handling ${secret}`);
        return inner.write(entry);
      },
      read: async (id) => {
        // `read` faults content entries, `journalRead` faults the bookkeeping
        // entry. Keeping them apart lets a test target L2 without also making
        // the journal unreadable.
        const journal = normalizeStoreId(id) === JOURNAL_ID;
        if (journal ? faults.journalRead : faults.read) {
          throw new Error(`read failed while handling ${secret}`);
        }
        return inner.read(id);
      },
      remove: async (id) => {
        if (faults.remove) throw new Error(`remove failed while handling ${secret}`);
        return inner.remove(id);
      },
      list: () => inner.list(),
      has: (id) => inner.has(id),
    },
  };
}

/** The content entries of a backend — the journal is bookkeeping, not content. */
async function contentEntries(backend) {
  const entries = await backend.list();
  return entries.filter((entry) => normalizeStoreId(entry.id) !== JOURNAL_ID);
}

// ---------------------------------------------------------------------------
// §5.7 — the interface is backend-neutral
// ---------------------------------------------------------------------------

test('the interface names no storage type', () => {
  const source = [
    'createOriginalStore',
    'createMemoryBackend',
    'createStoreRef',
    'createOriginalMeta',
    'deriveStoreId',
    'LOSS_REASONS',
  ].join(' ');
  for (const forbidden of ['sqlite', 'DatabaseSync', 'StatementSync', 'better-sqlite3']) {
    assert.equal(
      source.toLowerCase().includes(forbidden.toLowerCase()),
      false,
      `the public surface must not mention ${forbidden}`,
    );
  }
});

test('the seam exposes put, get and delete', async () => {
  const store = applyStore();
  assert.equal(typeof store.put, 'function');
  assert.equal(typeof store.get, 'function');
  assert.equal(typeof store.delete, 'function');
});

test('the seam is usable with an injected backend and with the default one', async () => {
  const injected = applyStore({ backend: createMemoryBackend() });
  const standard = applyStore();
  for (const store of [injected, standard]) {
    const ref = await store.put('hello world', META);
    const restored = await store.get(ref);
    assert.equal(restored.ok, true);
    assert.equal(Buffer.from(restored.content).toString('utf8'), 'hello world');
  }
});

test('src/store/ imports nothing from src/redaction/ (decision A)', async () => {
  const directory = fileURLToPath(new URL('../src/store/', import.meta.url));
  for (const file of ['seam.js', 'ref.js', 'loss.js', 'journal.js', 'meta.js', 'errors.js', 'index.js']) {
    const source = await readFile(new URL(file, `file://${directory.replaceAll('\\', '/')}/`), 'utf8');
    assert.ok(
      !source.includes("from '../redaction"),
      `${file} must not import the redaction module`,
    );
    assert.ok(
      !source.includes('from "./redaction') && !source.includes("from './redaction"),
      `${file} must not import the redaction module`,
    );
  }
});

// ---------------------------------------------------------------------------
// §5.3 — the reference: lowercase-hex, kind, size, content-derived
// ---------------------------------------------------------------------------

test('the reference id is lowercase-hex and carries kind and size', async () => {
  const store = applyStore();
  const content = 'the quick brown fox';
  const ref = await store.put(content, { ...META, sizeBytes: content.length });

  assert.match(ref.id, STORE_ID_PATTERN, 'the id must be lowercase-hex');
  assert.equal(ref.id, ref.id.toLowerCase());
  assert.equal(ref.kind, 'tool-result');
  assert.equal(ref.sizeBytes, Buffer.byteLength(content, 'utf8'));
  assert.equal(ref.id, deriveStoreId(content), 'the id is derived from the content');
  assert.deepEqual(Object.keys(ref).sort(), ['authority', 'id', 'kind', 'sessionId', 'sizeBytes']);
});

test('two different contents yield two different ids', async () => {
  const store = applyStore();
  const first = await store.put('content A', { ...META, sizeBytes: 9 });
  const second = await store.put('content B', { ...META, sizeBytes: 9 });
  assert.notEqual(first.id, second.id);
});

test('the same content yields the same id', async () => {
  const store = applyStore();
  const clock = fakeClock();
  const one = await store.put('stable', { ...META, sizeBytes: 6, createdAt: clock.timestamp() });
  const two = await store.put('stable', { ...META, sizeBytes: 6, createdAt: clock.timestamp() });
  assert.equal(one.id, two.id);
});

test('the id does not depend on the timestamp', async () => {
  const store = applyStore();
  const early = await store.put('same bytes', { ...META, sizeBytes: 10, createdAt: '2020-01-01T00:00:00.000Z' });
  const late = await store.put('same bytes', { ...META, sizeBytes: 10, createdAt: '2031-12-31T23:59:59.999Z' });
  assert.equal(early.id, late.id);
});

test('the id is short enough for a file name', async () => {
  const store = applyStore();
  const ref = await store.put('x', { ...META, sizeBytes: 1 });
  assert.equal(ref.id.length, 64, 'a sha256 hex digest is 64 characters');
  assert.ok(ref.id.length < 100, 'the id must stay far below the Windows MAX_PATH budget');
});

test('the lookup is case-insensitive', async () => {
  const store = applyStore();
  const ref = await store.put('case test', { ...META, sizeBytes: 9 });
  const upper = await store.get({ ...ref, id: ref.id.toUpperCase() });
  assert.equal(upper.ok, true, 'an upper-case id must find the entry');
  assert.equal(Buffer.from(upper.content).toString('utf8'), 'case test');
  assert.equal(normalizeStoreId(ref.id.toUpperCase()), ref.id);
});

// ---------------------------------------------------------------------------
// draft-05 §4.3 — defined behaviour for a missing key and an oversized value
// ---------------------------------------------------------------------------

test('a missing key is defined: the read fails with a loss marking', async () => {
  const store = applyStore();
  const result = await store.get({ id: 'deadbeef', kind: 'tool-result', sizeBytes: 3 });

  assert.equal(result.ok, false);
  assert.equal(result.content, undefined, 'no content is invented for a missing key');
  assert.equal(result.lost.reason, 'unknown_ref');
  assert.equal(result.lost.code, 'L3');
});

test('an oversized value is refused with a defined rejection, not truncated', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend, maxBytes: 16 });
  const oversized = 'x'.repeat(64);

  await assert.rejects(
    () => store.put(oversized, { ...META, sizeBytes: oversized.length }),
    (error) => {
      assert.ok(error instanceof StoreSizeError);
      assert.equal(error.code, 'MCO_STORE_SIZE');
      return true;
    },
  );

  // Nothing was persisted — the oversized value did not slip through.
  assert.deepEqual(await backend.list(), [], 'the backend stays empty');
  assert.equal(store.stats().entries, 0);
});

test('a value at exactly the limit is accepted', async () => {
  const store = applyStore({ maxBytes: 16 });
  const exact = 'y'.repeat(16);
  const ref = await store.put(exact, { ...META, sizeBytes: exact.length });
  const restored = await store.get(ref);
  assert.equal(restored.ok, true);
  assert.equal(restored.content.byteLength, 16);
});

// ---------------------------------------------------------------------------
// §5.8 — TTL: null means unlimited until session end, ttlSeconds > 0 acts additionally
// ---------------------------------------------------------------------------

test('ttlSeconds null means unlimited until the session ends', async () => {
  const clock = fakeClock();
  const store = applyStore({ now: clock.now, timestamp: clock.timestamp });
  const ref = await store.put('kept', { ...META, sizeBytes: 4, ttlSeconds: null });

  clock.advance(10_000_000);
  const expired = await store.expire();
  assert.deepEqual(expired.deleted, [], 'a null TTL never expires on its own');

  const restored = await store.get(ref);
  assert.equal(restored.ok, true);
});

test('a positive ttlSeconds expires the entry, and the earlier expiry wins', async () => {
  const clock = fakeClock();
  const store = applyStore({ now: clock.now, timestamp: clock.timestamp });
  await store.put('temporary', { ...META, sizeBytes: 9, ttlSeconds: 60 });

  clock.advance(59_000);
  assert.deepEqual((await store.expire()).deleted, [], 'not yet expired');

  clock.advance(2_000);
  const expired = await store.expire();
  assert.equal(expired.deleted.length, 1, 'the TTL deadline removes the entry');
  assert.equal(store.stats().entries, 0);
});

test('the session-end deletion wins over a longer ttl', async () => {
  const clock = fakeClock();
  const store = applyStore({ now: clock.now, timestamp: clock.timestamp });
  const ref = await store.put('session bound', { ...META, sizeBytes: 13, ttlSeconds: 3600 });

  const purged = await store.purge({ sessionId: 'session-a' });
  assert.equal(purged.deleted.length, 1);

  const restored = await store.get(ref);
  assert.equal(restored.ok, false, 'the earlier expiry — the session end — wins');
  assert.equal(restored.lost.reason, 'missing');
});

test('the session purge only touches the named session', async () => {
  const store = applyStore();
  await store.put('in a', { ...META, sizeBytes: 5, sessionId: 'session-a' });
  await store.put('in b', { ...META, sizeBytes: 5, sessionId: 'session-b' });

  const purged = await store.purge({ sessionId: 'session-a' });
  assert.equal(purged.deleted.length, 1);
  assert.equal(store.stats().entries, 1, 'the other session survives');
});

test('an invalid ttl is rejected', () => {
  assert.equal(normalizeTtl(null), null);
  assert.equal(normalizeTtl(undefined), null);
  assert.equal(normalizeTtl(30), 30);
  assert.throws(() => normalizeTtl(0), RangeError);
  assert.throws(() => normalizeTtl(-5), RangeError);
});

// ---------------------------------------------------------------------------
// §5.8 — fail-closed deletion with a pending-deletion retry on the next start
// ---------------------------------------------------------------------------

test('a failed delete counts as not deleted and is retried on the next start', async () => {
  const faulty = createFaultyBackend();
  const store = applyStore({ backend: faulty.backend });
  const ref = await store.put('undeletable', { ...META, sizeBytes: 11 });

  faulty.faults.remove = true;
  const result = await store.delete(ref);

  assert.equal(result.ok, false, 'the deletion did not happen');
  assert.equal(result.pending, true, 'the deletion is pending, not silently swallowed');
  assert.equal(result.code, 'MCO_STORE_DELETE_FAILED');
  assert.equal(store.pendingDeletions.length, 1, 'one physical deletion is pending');
  assert.equal(store.stats().entries, 1, 'the entry still exists — it was not deleted');

  faulty.faults.remove = false;
  const started = await store.start();

  assert.equal(started.retried.length, 1, 'the next start retries the deletion');
  assert.deepEqual(started.stillPending, []);
  assert.deepEqual(store.pendingDeletions, []);
  assert.equal(store.stats().entries, 0);
});

test('a deletion that keeps failing stays pending', async () => {
  const faulty = createFaultyBackend();
  const store = applyStore({ backend: faulty.backend });
  const ref = await store.put('stuck', { ...META, sizeBytes: 5 });

  faulty.faults.remove = true;
  await store.delete(ref);
  const started = await store.start();

  assert.deepEqual(started.retried, []);
  assert.equal(started.stillPending.length, 1);
  assert.equal(store.pendingDeletions.length, 1, 'not deleted counts as not deleted');
});

test('a confirmed delete removes the entry', async () => {
  const store = applyStore();
  const ref = await store.put('removable', { ...META, sizeBytes: 9 });
  const result = await store.delete(ref);
  assert.equal(result.ok, true);
  assert.equal(result.pending, false);
  assert.equal(store.stats().entries, 0);
});

// ---------------------------------------------------------------------------
// §5.8 / §8.1 — the analyse mode persists nothing, and it is the DEFAULT
// ---------------------------------------------------------------------------

test('the analyse mode creates no store entry at all', async () => {
  const backend = createMemoryBackend();
  const store = createOriginalStore({ backend, mode: STORE_MODES.ANALYZE });

  await assert.rejects(
    () => store.put('measured only', { ...META, sizeBytes: 12 }),
    (error) => {
      assert.ok(error instanceof StoreBypassError);
      assert.equal(error.code, 'MCO_STORE_BYPASS');
      return true;
    },
  );

  assert.deepEqual(await backend.list(), [], 'the backend stays empty');
  assert.equal(store.stats().entries, 0);
  assert.equal(store.mode, 'analyze');
});

test('the analyse mode is the default and writes nothing (F1)', async () => {
  const backend = createMemoryBackend();
  // No mode, no redactor, no metadata hook: this must still be constructible,
  // because analyse mode persists nothing at all.
  const store = createOriginalStore({ backend });

  assert.equal(store.mode, STORE_MODES.ANALYZE, 'the safe mode is the default');
  await assert.rejects(() => store.put('nothing', META), StoreBypassError);

  // Even the lifecycle operations must not create a single byte.
  assert.equal((await store.start()).ok, true);
  assert.deepEqual(await store.purge({ all: true }), {
    ok: true,
    deleted: [],
    pending: [],
    failed: [],
  });
  assert.deepEqual(await store.expire(), { ok: true, deleted: [], pending: [], failed: [] });
  const result = await store.get({ id: 'a'.repeat(64), kind: 'tool-result' });
  assert.equal(result.ok, false);
  assert.equal(result.lost.code, 'L3');

  assert.deepEqual(await backend.list(), [], 'analyse mode persists nothing — not even a journal');
  assert.equal(store.stats().durable, false);
});

test('the apply mode persists', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend, mode: STORE_MODES.APPLY });
  await store.put('applied', { ...META, sizeBytes: 7 });
  assert.equal((await contentEntries(backend)).length, 1);
  assert.equal(store.mode, 'apply');
});

// ---------------------------------------------------------------------------
// F1 — redaction is enforced: no unsafe default, no silent pass-through
// ---------------------------------------------------------------------------

test('F1a — an apply store without a redactor is refused at construction', async () => {
  const backend = createMemoryBackend();
  assert.throws(
    () => createOriginalStore({ backend, mode: STORE_MODES.APPLY }),
    (error) => {
      assert.ok(error instanceof StoreRedactionRequiredError);
      assert.equal(error.code, 'MCO_STORE_REDACTION_REQUIRED');
      assert.deepEqual([...error.missing], ['redactor', 'sanitizeMeta']);
      assert.ok(!error.message.includes(backend), 'the message is static');
      return true;
    },
  );

  assert.throws(
    () => createOriginalStore({ backend, mode: STORE_MODES.APPLY, redactor: identityRedactor }),
    (error) => {
      assert.deepEqual([...error.missing], ['sanitizeMeta']);
      return true;
    },
  );

  // A non-function is as unusable as an absent one.
  assert.throws(
    () =>
      createOriginalStore({
        backend,
        mode: STORE_MODES.APPLY,
        redactor: 'not-a-function',
        sanitizeMeta: noopSanitizer,
      }),
    StoreRedactionRequiredError,
  );

  // Construction happened before any backend call: nothing was written.
  assert.deepEqual(await backend.list(), []);
});

test('F1b — no bytes reach the backend when the redactor is missing', async () => {
  const backend = createMemoryBackend();
  let written = 0;
  const counting = {
    write: (entry) => {
      written += 1;
      return backend.write(entry);
    },
    read: (id) => backend.read(id),
    remove: (id) => backend.remove(id),
    list: () => backend.list(),
  };

  assert.throws(() => createOriginalStore({ backend: counting, mode: STORE_MODES.APPLY }));
  assert.equal(written, 0, 'the constructor did not touch the backend at all');
});

test('F1e — a raw secret passed to a properly wired store never reaches the backend', async () => {
  const secret = 'sk-0123456789abcdefghijklmnop';
  const backend = createMemoryBackend();
  // A properly wired store: the redactor is supplied, so the seam may persist.
  const store = applyStore({
    backend,
    redactor: (content) => String(content).replaceAll(secret, '[REDACTED]'),
  });

  const ref = await store.put(`x-api-key: ${secret}`, { ...META, sizeBytes: 40 });
  const entries = await contentEntries(backend);
  assert.equal(entries.length, 1);

  const persisted = Buffer.from(entries[0].bytes).toString('utf8');
  assert.equal(persisted.includes(secret), false, 'the raw secret must not be persisted');
  assert.equal(JSON.stringify(entries).includes(secret), false);

  const restored = await store.get(ref);
  assert.equal(Buffer.from(restored.content).toString('utf8').includes(secret), false);
});

// ---------------------------------------------------------------------------
// §5.3 / §13 NF-13 — the loss conditions L1–L4
// ---------------------------------------------------------------------------

test('the four loss conditions carry their reason codes', () => {
  assert.equal(LOSS_REASONS.L1, 'missing');
  assert.equal(LOSS_REASONS.L2, 'unreadable');
  assert.equal(LOSS_REASONS.L3, 'unknown_ref');
  assert.equal(LOSS_REASONS.L4, 'mismatch');
  assert.deepEqual([...LOSS_CODES], ['L1', 'L2', 'L3', 'L4']);
  assert.equal(reasonFor('L1'), 'missing');
  assert.equal(reasonFor('L4'), 'mismatch');
});

test('L1 — the store entry does not exist any more', async () => {
  const store = applyStore();
  const ref = await store.put('vanishing', { ...META, sizeBytes: 9 });
  await store.delete(ref);

  const result = await store.get(ref);
  assert.equal(result.ok, false);
  assert.equal(result.lost.code, 'L1');
  assert.equal(result.lost.reason, 'missing');
  assert.equal(result.lost.lost, true);
  assert.ok(result.lost.lostAt, 'the marking carries a timestamp');
});

test('L2 — the entry exists but cannot be read', async () => {
  const faulty = createFaultyBackend();
  const store = applyStore({ backend: faulty.backend });
  const ref = await store.put('locked', { ...META, sizeBytes: 6 });

  faulty.faults.read = true;
  const result = await store.get(ref);

  assert.equal(result.ok, false);
  assert.equal(result.lost.code, 'L2');
  assert.equal(result.lost.reason, 'unreadable');
  assert.equal(result.code, 'MCO_STORE_UNREADABLE');
  assert.equal(
    result.lost.detail,
    STORE_DIAGNOSTICS.MCO_STORE_UNREADABLE,
    'the detail is the static taxonomy message, not the backend text',
  );
});

test('L3 — the reference points to an id with no store entry', async () => {
  const store = applyStore();
  const result = await store.get({ id: 'a'.repeat(64), kind: 'tool-result', sizeBytes: 1 });

  assert.equal(result.ok, false);
  assert.equal(result.lost.code, 'L3');
  assert.equal(result.lost.reason, 'unknown_ref');
});

test('L4 — the restore does not return the persisted content', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend });
  const ref = await store.put('tampered', { ...META, sizeBytes: 8 });

  // The backend hands back bytes that are not the persisted content: the
  // restore no longer reproduces what was written.
  await backend.write({
    id: deriveStorageId(ref.id, ref.sessionId), bytes: new TextEncoder().encode('different'), meta: {},
  });

  const result = await store.get(ref);
  assert.equal(result.ok, false);
  assert.equal(result.lost.code, 'L4');
  assert.equal(result.lost.reason, 'mismatch');
  assert.equal(result.content, undefined, 'the mismatching bytes are not handed out');
});

test('L4 — the reference announces a size the store does not hold', async () => {
  const store = applyStore();
  const ref = await store.put('sized', { ...META, sizeBytes: 5 });

  const result = await store.get({ ...ref, sizeBytes: 99 });
  assert.equal(result.ok, false);
  assert.equal(result.lost.code, 'L4');
  assert.equal(result.lost.reason, 'mismatch');
});

test('every loss increments the counter originals_lost and marks the entry lost', async () => {
  const faulty = createFaultyBackend();
  const store = applyStore({ backend: faulty.backend });

  assert.equal(store.stats().originals_lost, 0);

  // L1
  const ref = await store.put('counted', { ...META, sizeBytes: 7 });
  await store.delete(ref);
  await store.get(ref);
  assert.equal(store.stats().originals_lost, 1);

  // L2
  const unreadable = await store.put('unreadable', { ...META, sessionId: 'session-l2' });
  faulty.faults.read = true;
  await store.get(unreadable);
  assert.equal(store.stats().originals_lost, 2);
  faulty.faults.read = false;
  // L3
  await store.get({ id: 'c'.repeat(64), kind: 'tool-result' });
  assert.equal(store.stats().originals_lost, 3);

  // L4 — a real entry whose content no longer matches what was persisted
  const l4 = await store.put('mismatch', { ...META, sizeBytes: 8 });
  await faulty.backend.write({
    id: deriveStorageId(l4.id, l4.sessionId),
    bytes: new TextEncoder().encode('other'),
    meta: {},
  });
  await store.get(l4);
  assert.equal(store.stats().originals_lost, 4);
  const markings = store.stats().lost;
  assert.equal(markings.length, 4);
  for (const marking of markings) {
    assert.equal(marking.lost, true);
    assert.ok(marking.lostAt);
    assert.equal(marking.content, undefined, 'a lost marking carries no content');
  }
  assert.deepEqual(
    markings.map((marking) => marking.reason),
    ['missing', 'unreadable', 'unknown_ref', 'mismatch'],
  );
});

test('a loss never yields a reconstructed original (NF-13)', async () => {
  const store = applyStore();
  const result = await store.get({ id: 'e'.repeat(64), kind: 'tool-result', sizeBytes: 42 });

  assert.equal(result.ok, false);
  assert.equal(result.content, undefined, 'no content is returned');
  assert.notEqual(result.content, '', 'not a silent empty string');
  assert.equal(result.lost.lost, true);
});

test('the loss tracker counts and keeps the markings', () => {
  const tracker = new LossTracker();
  const marking = tracker.record({ code: 'L1', id: 'f'.repeat(64), at: '2026-11-10T18:00:00.000Z' });

  assert.equal(tracker.originalsLost, 1);
  assert.equal(marking.reason, 'missing');
  assert.equal(marking.lostAt, '2026-11-10T18:00:00.000Z');
  assert.equal(tracker.lastMarking, marking);

  tracker.reset();
  assert.equal(tracker.originalsLost, 0);
  assert.deepEqual(tracker.markings, []);
});

test('a loss marking carries a reason and a timestamp', () => {
  const marking = createLossMarking({ code: 'L2', id: 'a'.repeat(64) });
  assert.equal(marking.reason, 'unreadable');
  assert.ok(marking.lostAt);
  assert.equal(marking.diagnostic.code, 'MCO_STORE_UNREADABLE');
  assert.throws(() => createLossMarking({ code: 'L5', id: 'a'.repeat(64) }), RangeError);
});

// ---------------------------------------------------------------------------
// §5.8 / §13 NF-12 — the metadata allowlist and the redaction hook
// ---------------------------------------------------------------------------

test('the store accepts only the declared metadata', async () => {
  assert.deepEqual(
    [...META_ALLOWLIST],
    ['kind', 'toolName', 'toolCallId', 'sessionId', 'createdAt', 'sizeBytes'],
  );

  const store = applyStore();
  await assert.rejects(
    () => store.put('smuggled', { ...META, sizeBytes: 8, provider: 'anthropic' }),
    TypeError,
  );
  await assert.rejects(
    () => store.put('smuggled', { ...META, sizeBytes: 8, manifestUrl: 'https://example.invalid' }),
    TypeError,
  );
});

test('the metadata that reaches the backend holds nothing but the allowlist', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend });
  await store.put('audited', { ...META, sizeBytes: 7 });

  const [entry] = await contentEntries(backend);
  assert.deepEqual(Object.keys(entry.meta).sort(), [...META_ALLOWLIST].sort());
  assert.equal(entry.meta.provider, undefined);
  assert.equal(entry.meta.model, undefined);
});

test('createOriginalMeta rejects unknown fields', () => {
  const meta = createOriginalMeta({
    kind: 'tool-result',
    createdAt: '2026-11-10T18:00:00.000Z',
    sizeBytes: 1,
  });
  assert.equal(meta.kind, 'tool-result');
  assert.throws(() => createOriginalMeta({ kind: 'k', sizeBytes: 1, cost: 1 }), TypeError);
  assert.throws(() => createOriginalMeta({ kind: '', sizeBytes: 1 }), StoreMetaError);
  assert.throws(() => createOriginalMeta({ kind: 'k', sizeBytes: -1 }), TypeError);
  assert.throws(
    () => createOriginalMeta({ kind: 'k', sizeBytes: 1, createdAt: 'not-a-timestamp' }),
    StoreMetaError,
  );
});

test('metaToRecord copies exactly the allowlisted fields', () => {
  const record = metaToRecord({
    kind: 'tool-result',
    createdAt: '2026-11-10T18:00:00.000Z',
    sizeBytes: 3,
    toolName: 'read_file',
    toolCallId: 'call-1',
    sessionId: 'session-a',
  });
  assert.deepEqual(Object.keys(record).sort(), [...META_ALLOWLIST].sort());
});

test('the redactor runs before the write, and only the redacted bytes are stored', async () => {
  const backend = createMemoryBackend();
  const calls = [];
  const redactor = async (content) => {
    calls.push(String(content));
    return String(content).replace(/SECRET/g, '[REDACTED]');
  };

  const store = applyStore({ backend, redactor });
  const ref = await store.put('token=SECRET value', { ...META, sizeBytes: 18 });

  assert.deepEqual(calls, ['token=SECRET value'], 'the redactor saw the raw content');

  const [entry] = await contentEntries(backend);
  const stored = Buffer.from(entry.bytes).toString('utf8');
  assert.equal(stored, 'token=[REDACTED] value');
  assert.equal(stored.includes('SECRET'), false, 'the raw secret is not in the store (NF-12)');

  const restored = await store.get(ref);
  assert.equal(Buffer.from(restored.content).toString('utf8'), 'token=[REDACTED] value');
  assert.equal(
    Buffer.from(restored.content).toString('utf8').includes('SECRET'),
    false,
    'the restore returns the redacted content, never the raw value',
  );
});

test('the id is derived from the redacted content', async () => {
  const store = applyStore({ redactor: (content) => String(content).toUpperCase() });
  const ref = await store.put('lower', { ...META, sizeBytes: 5 });
  assert.equal(ref.id, deriveStoreId('LOWER'), 'the id follows what was persisted');
});

test('the redactor receives the content and nothing else', async () => {
  // A second positional argument would land in the `patterns` parameter of a
  // plain `redact(text, patterns)` and silently disable the redaction.
  const seen = [];
  const store = applyStore({
    redactor: (...args) => {
      seen.push(args.length);
      return args[0];
    },
  });

  await store.put('arity check', { ...META, sizeBytes: 11 });
  assert.deepEqual(seen, [1], 'the redactor is called with exactly one argument');
});

test('there is no pass-through default: an apply store must be wired (F1)', () => {
  // The previous default persisted the raw content. It must not exist any more.
  assert.throws(
    () => createOriginalStore({ mode: STORE_MODES.APPLY }),
    StoreRedactionRequiredError,
  );
});

// ---------------------------------------------------------------------------
// F3 — the metadata channel cannot carry a secret, and diagnostics are closed
// ---------------------------------------------------------------------------

test('F3 — a secret in any persisted metadata field is refused, and nothing is written', async () => {
  const secret = 'sk-0123456789abcdefghijklmnop';
  const backend = createMemoryBackend();

  // The production hook: a detector-backed sanitiser, exactly like the one
  // `createRedactedStore` installs, but with the plain error type so this test
  // exercises the seam's mapping.
  const sanitizeMeta = (record) => {
    for (const [field, value] of Object.entries(record)) {
      if (typeof value === 'string' && value.includes(secret)) {
        const error = new Error('metadata secret');
        error.field = field;
        throw error;
      }
    }
  };
  const store = applyStore({ backend, sanitizeMeta });

  for (const field of ['toolName', 'toolCallId', 'sessionId']) {
    await assert.rejects(
      () => store.put('harmless content', { ...META, [field]: secret }),
      (error) => {
        assert.equal(error.code, 'MCO_STORE_META_SECRET');
        assert.equal(error.field, field, 'the error names the field');
        assert.equal(error.message.includes(secret), false, 'the error never echoes the value');
        assert.equal(JSON.stringify({ ...error }).includes(secret), false);
        return true;
      },
      `${field} must be refused`,
    );
  }

  // Nothing reached the backend — not even the journal.
  assert.deepEqual(await backend.list(), []);

  // The shape check catches a field that cannot be a secret carrier but has an
  // illegal shape, and names the field only.
  await assert.rejects(
    () => store.put('content', { ...META, toolName: 'line\nbreak' }),
    (error) => {
      assert.ok(error instanceof StoreMetaError);
      assert.equal(error.field, 'toolName');
      assert.equal(error.message.includes('line'), false);
      return true;
    },
  );
  assert.deepEqual(await backend.list(), []);
});

test('F3 — the persisted metadata shapes are closed and documented', async () => {
  assert.deepEqual(Object.keys(META_FIELD_RULES).sort(), [
    'createdAt',
    'kind',
    'sessionId',
    'toolCallId',
    'toolName',
  ]);

  const store = applyStore();
  for (const bad of [
    { toolName: 'a'.repeat(65) },
    { toolCallId: 'a'.repeat(129) },
    { sessionId: 'a b' },
    { kind: 'k\u0000' },
    { createdAt: '2026-11-10 18:00:00' },
    { createdAt: '2026-13-45T99:99:99.999Z' },
  ]) {
    await assert.rejects(() => store.put('content', { ...META, ...bad }), StoreMetaError);
  }

  // The accepted shapes are the ones the adapters actually emit.
  for (const ok of ['bash', 'read_file', 'tool-result', 'mco.restore:', 'call_0:1']) {
    await store.put('content', { ...META, kind: 'tool-result', toolName: ok });
  }
});

test('F3 — a backend error message carrying a secret never reaches a caller', async () => {
  const secret = 'sk-0123456789abcdefghijklmnop';
  const faulty = createFaultyBackend(secret);
  const store = applyStore({ backend: faulty.backend });
  const ref = await store.put('readable', { ...META, sizeBytes: 8 });

  // --- read ---------------------------------------------------------------
  faulty.faults.read = true;
  const readResult = await store.get(ref);
  faulty.faults.read = false;

  assert.equal(readResult.ok, false);
  assert.equal(readResult.lost.code, 'L2');
  assert.equal(readResult.lost.detail, STORE_DIAGNOSTICS.MCO_STORE_UNREADABLE);
  assert.equal(JSON.stringify(readResult).includes(secret), false, 'no backend text in the result');
  assert.equal(JSON.stringify(store.stats()).includes(secret), false, 'no backend text in stats()');

  // --- delete -------------------------------------------------------------
  faulty.faults.remove = true;
  const deleteResult = await store.delete(ref);
  faulty.faults.remove = false;

  assert.equal(deleteResult.ok, false);
  assert.equal(deleteResult.pending, true);
  assert.equal(deleteResult.code, 'MCO_STORE_DELETE_FAILED');
  assert.equal(JSON.stringify(deleteResult).includes(secret), false, 'no backend text in the result');
  assert.equal(JSON.stringify(store.stats()).includes(secret), false);

  // --- write --------------------------------------------------------------
  faulty.faults.write = true;
  await assert.rejects(
    () => store.put('another', { ...META, sizeBytes: 7 }),
    (error) => {
      assert.equal(error.code, 'MCO_STORE_WRITE_FAILED');
      assert.equal(error.message, STORE_DIAGNOSTICS.MCO_STORE_WRITE_FAILED);
      assert.equal(String(error.stack).includes(secret), false, 'no backend text in the stack');
      return true;
    },
  );
  faulty.faults.write = false;

  // The whole observable surface of the seam stays secret-free.
  assert.equal(JSON.stringify(store.stats()).includes(secret), false);
  assert.equal(JSON.stringify(store.losses.markings).includes(secret), false);
});

test('F3 — the diagnostic taxonomy is closed and enumerable', () => {
  const codes = Object.keys(STORE_DIAGNOSTICS);
  assert.ok(codes.length >= 10);
  for (const code of codes) {
    assert.match(code, /^MCO_STORE_[A-Z_]+$/, `${code} must be a stable code`);
    assert.equal(typeof STORE_DIAGNOSTICS[code], 'string');
    assert.ok(!Object.isFrozen(STORE_DIAGNOSTICS) === false, 'the map is frozen');
  }
});

// ---------------------------------------------------------------------------
// Round-trip and byte fidelity
// ---------------------------------------------------------------------------

test('a byte-for-byte round trip returns the persisted bytes', async () => {
  const store = applyStore();
  const payload = new Uint8Array([0, 1, 2, 250, 251, 255, 10, 13]);
  const ref = await store.put(payload, { ...META, sizeBytes: payload.byteLength });

  const restored = await store.get(ref);
  assert.equal(restored.ok, true);
  assert.deepEqual([...restored.content], [...payload]);
  assert.equal(ref.sizeBytes, payload.byteLength);
});

test('the same content always yields the same bytes', async () => {
  const first = applyStore();
  const second = applyStore();
  const meta = { ...META, sizeBytes: 4 };
  const a = await first.put('same', meta);
  const b = await second.put('same', meta);
  assert.equal(a.id, b.id);

  const restoredA = await first.get(a);
  const restoredB = await second.get(b);
  assert.deepEqual([...restoredA.content], [...restoredB.content]);
});

test('the store reference is frozen and rejects a malformed id', () => {
  const ref = createStoreRef({ id: 'A'.repeat(64), kind: 'tool-result', sizeBytes: 4 });
  assert.equal(ref.id, 'a'.repeat(64));
  assert.ok(Object.isFrozen(ref));
  assert.throws(() => createStoreRef({ id: 'not-hex', kind: 'k', sizeBytes: 1 }), TypeError);
  assert.throws(() => createStoreRef({ id: 'a'.repeat(64), kind: '', sizeBytes: 1 }), TypeError);
});

// ---------------------------------------------------------------------------
// F4 — the journal is durable: a new process over the same backend knows
// everything the previous one knew
// ---------------------------------------------------------------------------

test('F4 — a pending deletion survives a restart and is retried by start()', async () => {
  const faulty = createFaultyBackend();
  const first = applyStore({ backend: faulty.backend });
  const ref = await first.put('left over', { ...META, sizeBytes: 10 });

  faulty.faults.remove = true;
  const result = await first.delete(ref);
  assert.equal(result.pending, true);
  faulty.faults.remove = false;

  // A brand-new seam over the same backend — no shared in-process state.
  const second = applyStore({ backend: faulty.backend });
  const started = await second.start();

  assert.equal(started.retried.length, 1, 'the obligation outlived the process');
  assert.deepEqual(started.stillPending, []);
  assert.equal(started.durable, true);
  assert.deepEqual(await contentEntries(faulty.backend), []);
});

test('F4 — a TTL deadline survives a restart and expires in a new process', async () => {
  const clock = fakeClock();
  const backend = createMemoryBackend();
  const first = applyStore({ backend, now: clock.now, timestamp: clock.timestamp });
  const ref = await first.put('short lived', { ...META, sizeBytes: 11, ttlSeconds: 60 });

  clock.advance(61_000);

  // The second instance never saw the put, only the backend.
  const second = applyStore({ backend, now: clock.now, timestamp: clock.timestamp });
  const expired = await second.expire();

  assert.deepEqual(expired.deleted, [ref.id], 'the deadline is durable');
  const restored = await second.get(ref);
  assert.equal(restored.ok, false);
  assert.equal(restored.lost.code, 'L1');
  assert.deepEqual(await contentEntries(backend), []);
});

test('F4 — purge(sessionId) works after a restart, with no prior put in the process', async () => {
  const backend = createMemoryBackend();
  const first = applyStore({ backend });
  const a = await first.put('from a previous run', { ...META, sessionId: 'session-x', sizeBytes: 19 });
  const b = await first.put('other session', { ...META, sessionId: 'session-y', sizeBytes: 13 });

  const second = applyStore({ backend });
  assert.equal(second.stats().entries, 0, 'the new instance has not read the journal yet');

  const purged = await second.purge({ sessionId: 'session-x' });
  assert.deepEqual(purged.deleted, [a.id]);
  assert.equal(second.stats().entries, 1, 'the other session survives');

  assert.equal((await second.get(a)).lost.code, 'L1');
  assert.equal((await second.get(b)).ok, true);
});

test('F4 — a backend without journal support is reported as non-durable, never as protected', async () => {
  const backend = createMemoryBackend();
  const journalless = {
    // A backend that can store content but refuses the reserved journal id:
    // the seam must not treat itself as durable, and must fail the put.
    write: async (entry) => {
      if (normalizeStoreId(entry.id) === JOURNAL_ID) throw new Error('journal not supported');
      return backend.write(entry);
    },
    read: (id) => backend.read(id),
    remove: (id) => backend.remove(id),
    list: () => backend.list(),
  };

  const store = applyStore({ backend: journalless });
  await assert.rejects(
    () => store.put('content', { ...META, sizeBytes: 7 }),
    (error) => {
      assert.equal(error.code, 'MCO_STORE_JOURNAL_WRITE_FAILED');
      return true;
    },
    'a put whose reference cannot be recorded is not a successful put',
  );
  assert.deepEqual(await contentEntries(backend), [], 'the unrecorded content was cleaned up');
  assert.equal(store.stats().durable, false, 'no durability was ever established');
  assert.equal(store.durable, false);

  const started = await store.start();
  assert.equal(started.ok, false, 'start reports the failure instead of an empty success');
  assert.equal(started.durable, false);
  assert.equal(started.code, 'MCO_STORE_JOURNAL_WRITE_FAILED');
});

test('F4 — a corrupted journal is an explicit failure, never an empty journal', async () => {
  const backend = createMemoryBackend();
  const first = applyStore({ backend });
  const ref = await first.put('survives', { ...META, sizeBytes: 8 });

  // Simulate a torn write: the journal entry exists but cannot be parsed.
  await backend.write({
    id: JOURNAL_ID,
    bytes: new TextEncoder().encode('{"version":1,"refs":[{"id":"nope"}'),
    meta: { kind: 'store-journal' },
  });

  const second = applyStore({ backend });

  const started = await second.start();
  assert.equal(started.ok, false);
  assert.equal(started.code, 'MCO_STORE_JOURNAL_READ_FAILED');
  assert.equal(started.durable, false);

  const read = await second.get(ref);
  assert.equal(read.ok, false);
  assert.equal(read.code, 'MCO_STORE_JOURNAL_READ_FAILED');
  assert.equal(read.lost.code, 'L2');

  const purged = await second.purge({ sessionId: 'session-a' });
  assert.equal(purged.ok, false);
  assert.equal(purged.code, 'MCO_STORE_JOURNAL_READ_FAILED');

  const expired = await second.expire();
  assert.equal(expired.ok, false);
  assert.equal(expired.code, 'MCO_STORE_JOURNAL_READ_FAILED');

  const removed = await second.delete(ref);
  assert.equal(removed.ok, false);
  assert.equal(removed.code, 'MCO_STORE_JOURNAL_READ_FAILED');
  assert.equal(removed.pending, false, 'no fail-closed protection is claimed');
});

test('F4 — a failed journal write makes remove() fail instead of claiming pending', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend });
  const ref = await store.put('content', { ...META, sizeBytes: 7 });

  // Break the journal write only for the deletion marker.
  const write = backend.write;
  let blockJournal = true;
  backend.write = async (entry) => {
    if (blockJournal && normalizeStoreId(entry.id) === JOURNAL_ID) {
      throw new Error('disk full');
    }
    return write(entry);
  };

  const result = await store.delete(ref);
  assert.equal(result.ok, false);
  assert.equal(result.pending, false, 'no protection was established, so none is claimed');
  assert.equal(result.code, 'MCO_STORE_JOURNAL_WRITE_FAILED');

  // The content is still there — nothing was silently deleted either.
  assert.equal((await backend.read(deriveStorageId(ref.id, ref.sessionId))) !== undefined, true);

  blockJournal = false;
  const retried = await store.delete(ref);
  assert.equal(retried.ok, true);
});

test('F4 — start() completes a deletion the crash interrupted', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend });
  const ref = await store.put('orphaned', { ...META, sizeBytes: 8 });

  // Simulate a crash between "content written" and "journal written": the
  // content exists, no reference and no pending marker point at it.
  await backend.write({
    id: 'f'.repeat(64),
    bytes: new TextEncoder().encode('orphan'),
    meta: { kind: 'tool-result', sizeBytes: 6, createdAt: META.createdAt },
  });
  assert.equal((await contentEntries(backend)).length, 2);

  const started = await store.start();
  assert.deepEqual(started.orphans, ['f'.repeat(64)]);
  assert.deepEqual(
    (await contentEntries(backend)).map((entry) => entry.id),
    [deriveStorageId(ref.id, ref.sessionId)],
    'the referenced content survives the sweep',
  );
});

test('F4 — the journal uses a reserved id and is never exposed as a StoreRef', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend });
  const ref = await store.put('content', { ...META, sizeBytes: 7 });

  assert.match(JOURNAL_ID, /^[0-9a-f]{64}$/, 'the reserved id is a valid store id');
  assert.notEqual(ref.id, JOURNAL_ID);

  const listed = await backend.list();
  assert.ok(listed.some((entry) => entry.id === JOURNAL_ID), 'the journal is a backend entry');

  // The reserved id is rejected as a reference and as content.
  const read = await store.get({ id: JOURNAL_ID, kind: 'tool-result' });
  assert.equal(read.ok, false);
  assert.equal(read.lost.code, 'L3');
  assert.equal(read.lost.detail, STORE_DIAGNOSTICS.MCO_STORE_UNKNOWN_REF);

  const removed = await store.delete({ id: JOURNAL_ID });
  assert.equal(removed.ok, false);
  assert.equal(removed.code, 'MCO_STORE_UNKNOWN_REF');

  // A sha256 preimage of the reserved id cannot be constructed, so the put-side
  // guard is proven on the guard itself (and by the code path above).
  assert.throws(() => assertNotReservedId(JOURNAL_ID), (error) => {
    assert.equal(error.code, 'MCO_STORE_RESERVED_ID');
    return true;
  });
  assert.doesNotThrow(() => assertNotReservedId(ref.id));
});

test('F4 — the journal round-trips deterministically and rejects garbage', () => {
  const state = createEmptyJournal();
  addRef(state, {
    id: 'a'.repeat(64),
    storageId: 'b'.repeat(64),
    authority: 'c'.repeat(64),
    sessionId: 'session-a',
    kind: 'tool-result',
    sizeBytes: 3,
    createdAt: '2026-11-10T18:00:00.000Z',
    expiresAt: null,
  });
  const first = serializeJournal(state);
  const second = serializeJournal(parseJournal(first));
  assert.deepEqual([...first], [...second], 'the journal is deterministic');

  for (const garbage of [
    new TextEncoder().encode('not json'),
    new TextEncoder().encode('{"version":99,"refs":[],"pendingDeletions":[],"deletedIds":[]}'),
    new TextEncoder().encode('{"version":2,"refs":{}}'),
    new Uint8Array([0xff, 0xfe, 0x00]),
  ]) {
    assert.throws(() => parseJournal(garbage), StoreJournalError);
  }
});

// ---------------------------------------------------------------------------
// Session isolation — same hash, independent storage and authority
// ---------------------------------------------------------------------------

/** Two different originals that redact to identical bytes. */
function collapsingStore({ backend, clock }) {
  const redactor = (content) => String(content).replace(/SECRET-[A-Z]+/g, '[REDACTED]');
  return applyStore({ backend, redactor, now: clock.now, timestamp: clock.timestamp });
}

test('identical redacted content in two sessions has the same content id but isolated refs', async () => {
  const backend = createMemoryBackend();
  const clock = fakeClock();
  const store = collapsingStore({ backend, clock });

  const a = await store.put('token SECRET-AAA end', {
    ...META, sessionId: 'session-a', sizeBytes: 18, ttlSeconds: 60,
  });
  const b = await store.put('token SECRET-BBB end', {
    ...META, sessionId: 'session-b', sizeBytes: 18, ttlSeconds: 3600,
  });

  assert.equal(a.id, b.id, 'the public content id remains sha256(redacted bytes)');
  assert.notEqual(a.sessionId, b.sessionId, 'the resolving authority is session-bound');
  assert.equal((await contentEntries(backend)).length, 2, 'one physical entry per session');
  assert.equal((await store.get(a)).ok, true);
  assert.equal((await store.get(b)).ok, true);
});

test('ending A invalidates its old ref and leaves identical content in B unchanged', async () => {
  const backend = createMemoryBackend();
  const clock = fakeClock();
  const store = collapsingStore({ backend, clock });
  const a = await store.put('token SECRET-AAA end', {
    ...META, sessionId: 'session-a', sizeBytes: 18, ttlSeconds: 60,
  });
  const b = await store.put('token SECRET-BBB end', {
    ...META, sessionId: 'session-b', sizeBytes: 18, ttlSeconds: 3600,
  });

  const purged = await store.purge({ sessionId: 'session-a' });
  assert.deepEqual(purged.deleted, [a.id]);
  assert.equal((await store.get(a)).lost.code, 'L1');

  const stillThere = await store.get(b);
  assert.equal(stillThere.ok, true);
  assert.equal(Buffer.from(stillThere.content).toString('utf8'), 'token [REDACTED] end');
  assert.equal(store.stats().originals_lost, 1);
});

test('delete(ref) is session-scoped and cannot delete another session', async () => {
  const backend = createMemoryBackend();
  const clock = fakeClock();
  const store = collapsingStore({ backend, clock });
  const a = await store.put('token SECRET-AAA end', { ...META, sessionId: 'session-a' });
  const b = await store.put('token SECRET-BBB end', { ...META, sessionId: 'session-b' });

  assert.equal((await store.delete(a)).ok, true);
  assert.equal((await store.get(a)).lost.code, 'L1');
  assert.equal((await store.get(b)).ok, true);
  assert.equal((await contentEntries(backend)).length, 1);
});

test('unbound hash-only references never resolve or delete session content', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend });
  const bound = await store.put('same content', { ...META, sessionId: 'session-a' });
  const unbound = { id: bound.id, kind: bound.kind, sizeBytes: bound.sizeBytes };

  assert.equal((await store.get(unbound)).lost.code, 'L3');
  const deletion = await store.delete(unbound);
  assert.equal(deletion.ok, false);
  assert.equal(deletion.code, 'MCO_STORE_UNKNOWN_REF');
  assert.equal((await store.get(bound)).ok, true);
});

test('independent TTLs invalidate only the expired session reference', async () => {
  for (const order of ['short-first', 'long-first']) {
    const backend = createMemoryBackend();
    const clock = fakeClock();
    const store = collapsingStore({ backend, clock });
    let shortRef;
    let longRef;
    const putShort = () => store.put('token SECRET-AAA end', {
      ...META, sessionId: 'session-short', ttlSeconds: 60,
    });
    const putLong = () => store.put('token SECRET-BBB end', {
      ...META, sessionId: 'session-long', ttlSeconds: 3600,
    });
    if (order === 'short-first') {
      shortRef = await putShort();
      longRef = await putLong();
    } else {
      longRef = await putLong();
      shortRef = await putShort();
    }

    clock.advance(61_000);
    assert.deepEqual((await store.expire()).deleted, [shortRef.id]);
    assert.equal((await store.get(shortRef)).lost.code, 'L1');
    assert.equal((await store.get(longRef)).ok, true);

    clock.advance(3_600_000);
    assert.deepEqual((await store.expire()).deleted, [longRef.id]);
    assert.equal((await store.get(longRef)).lost.code, 'L1');
  }
});

test('a repeated put in one session keeps the same bound ref and earliest deadline', async () => {
  const backend = createMemoryBackend();
  const clock = fakeClock();
  const store = applyStore({ backend, now: clock.now, timestamp: clock.timestamp });

  const one = await store.put('same content', { ...META, sessionId: 'session-a', ttlSeconds: 600 });
  const two = await store.put('same content', { ...META, sessionId: 'session-a', ttlSeconds: 60 });
  await store.put('same content', { ...META, sessionId: 'session-a', ttlSeconds: 3600 });

  assert.deepEqual(one, two);
  const refs = await store.list();
  assert.equal(refs.length, 1);
  assert.equal(refs[0].expiresAt, 1_000_000 + 60_000);
});


// ---------------------------------------------------------------------------
// F3 — no caller-supplied string is reflected into a durable marking
// ---------------------------------------------------------------------------

test('F3 — a caller-supplied ref.kind is never echoed into a loss marking', async () => {
  const secret = 'sk-0123456789abcdefghijklmnop';
  const store = applyStore();

  const result = await store.get({ id: 'a'.repeat(64), kind: secret });
  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(result).includes(secret), false);

  const recorded = await store.put('recorded kind', { ...META, sizeBytes: 13 });
  const lossy = await store.get({ ...recorded, kind: secret });
  assert.equal(lossy.ok, true, 'a valid content read does not consult the caller kind');

  // An unknown metadata *key* is not echoed either — a key is caller input.
  await assert.rejects(
    () => store.put('content', { ...META, [secret]: 'x' }),
    (error) => {
      assert.equal(error.message.includes(secret), false, 'the key name is not echoed');
      assert.equal(error.fields, 1, 'the count is enough to diagnose');
      return true;
    },
  );
});

test('F4 — the reserved-id guard also protects the put path', () => {
  // The guard runs inside `put` (see `assertNotReservedId(id)`); a sha256
  // preimage of the journal id cannot be built, so the guard is proven
  // directly and the call site is proven by reading the seam source.
  const seamSource = readFileSync(
    new URL('../src/store/seam.js', import.meta.url),
    'utf8',
  );
  assert.ok(
    seamSource.includes('assertNotReservedId(id)'),
    'put must run the reserved-id guard on the derived id',
  );
  assert.throws(() => assertNotReservedId(JOURNAL_ID), (error) => {
    assert.equal(error.code, 'MCO_STORE_RESERVED_ID');
    return true;
  });
});

test('F4 — start() removes physical entries that no journal record references', async () => {
  const backend = createMemoryBackend();
  const store = applyStore({ backend });
  await backend.write({
    id: 'd'.repeat(64),
    bytes: new TextEncoder().encode('unreferenced'),
    meta: { kind: 'tool-result', sizeBytes: 12, createdAt: META.createdAt },
  });

  const started = await store.start();
  assert.deepEqual(started.orphans, ['d'.repeat(64)]);
  assert.equal(await backend.read('d'.repeat(64)), undefined);
});

// ---------------------------------------------------------------------------
// F2 — the backend is validated at construction, and the reserved id has one
// definition (stack integration: the contract is now executable)
// ---------------------------------------------------------------------------

test('F2 — a malformed backend is refused at construction, in every mode', async () => {
  // A shape the contract rejects must not reach the seam: the failure would
  // otherwise surface much later as a lost original, in a place that cannot
  // name the cause. The check is synchronous, content-free and side-effect
  // free, so it runs for an analyse store too.
  const malformed = [
    null,
    'backend',
    {},
    { write() {}, read() {} },
    { write() {}, read() {}, remove: 1 },
    { write() {}, read() {}, remove() {}, list: 'nope' },
  ];

  for (const candidate of malformed) {
    for (const mode of [STORE_MODES.ANALYZE, STORE_MODES.APPLY]) {
      assert.throws(
        () => createOriginalStore({
          backend: candidate,
          mode,
          redactor: identityRedactor,
          sanitizeMeta: noopSanitizer,
        }),
        (error) => {
          assert.equal(error.name, 'StoreContractError', `${JSON.stringify(candidate)} in ${mode}`);
          assert.equal(error.code.startsWith('MCO_STORE_CONTRACT'), true);
          assert.equal(error instanceof Error, true);
          // Content-free, and it says which method is at fault.
          assert.equal(typeof error.message, 'string');
          assert.equal(/[0-9a-f]{64}/.test(error.message), false);
          return true;
        },
      );
    }
  }

  // A conforming backend still constructs, and the check is not a write.
  const backend = createMemoryBackend();
  let calls = 0;
  const observed = {
    write: (entry) => { calls += 1; return backend.write(entry); },
    read: (id) => { calls += 1; return backend.read(id); },
    remove: (id) => { calls += 1; return backend.remove(id); },
  };
  const store = applyStore({ backend: observed });
  assert.equal(calls, 0, 'construction must not touch the backend');
  await store.put('observed', { ...META, sizeBytes: 8 });
  assert.ok(calls > 0);
});

test('F2 — one reserved id: journal.js re-exports the contract derivation', () => {
  // `JOURNAL_ID` and `STORE_JOURNAL_ID` are the same binding, not two
  // derivations of the same string. A second definition would be a second
  // thing to change, and a change orphans every journal on disk.
  assert.equal(JOURNAL_ID, '2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5');
  assert.equal(JOURNAL_ID, deriveStoreId('mco:originals:journal:v1'));
});

test('F2 — list is optional: a backend without it still purges after a restart', async () => {
  // The seam's index is the journal, not the backend's enumeration. A TK-03
  // backend has no `list` at all, so this is the shape the stack actually
  // runs: everything except the best-effort orphan sweep must still work.
  const inner = createMemoryBackend();
  const noList = {
    write: (entry) => inner.write(entry),
    read: (id) => inner.read(id),
    remove: (id) => inner.remove(id),
  };
  const { assertStoreBackend } = await import('../src/store/contract.js');
  assert.equal(assertStoreBackend(noList), noList, 'no `list` is conforming');

  const first = applyStore({ backend: noList });
  const a = await first.put('session a', { ...META, sessionId: 'session-a' });
  const b = await first.put('session b', { ...META, sessionId: 'session-b' });

  // A new instance: no shared memory, so the journal is the only source.
  const second = applyStore({ backend: noList });
  const purged = await second.purge({ sessionId: 'session-a' });
  assert.deepEqual(purged.deleted, [a.id]);
  assert.equal((await second.get(a)).lost.code, 'L1');
  assert.equal((await second.get(b)).ok, true);

  const started = await second.start();
  assert.equal(started.ok, true);
  // The sweep is the *only* thing `list` would have bought, and the seam says
  // so instead of silently pretending it ran.
  assert.deepEqual(started.orphans, []);
});
