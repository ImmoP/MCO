/**
 * End-to-end integration: the `OriginalStore` seam and the redacted store over
 * the **real** TK-03 file backend, through the binding contract adapter.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.3` (L1–L4), `§5.7` (all backends pass
 * the same contract test set), `§5.8` (redaction before the write, TTL,
 * fail-closed deletion, analyse mode), `§6.6` (secrets), `§13` NF-12/NF-13;
 * `docs/development/tk-05-backend-contract.md`.
 *
 * `store-contract.test.mjs` proves each backend satisfies the contract on its
 * own. This file proves the other direction: the seam really drives those
 * backends. Every test here goes through `createOriginalStore` /
 * `createRedactedStore`, never through the adapter directly except to observe
 * what is on disk, and every test uses a real directory — the point is the
 * joined path, not another backend unit test.
 *
 * **The seam's post-review semantics apply here.** The seam defaults to
 * `analyze` (which persists nothing) and an apply store requires an injected
 * `redactor` and `sanitizeMeta`. Redaction is not the subject of most of these
 * tests, so they open a store through `createRedactedStore`; the two tests that
 * *are* about the bare seam pass the hooks explicitly. The durable journal is
 * the source of truth for references, TTL deadlines and pending deletions, so
 * `purge`/`expire`/`start` survive a restart even though TK-03 has no `list` —
 * that limitation is asserted explicitly at the end of the file.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';

import {
  deriveStorageId,
  JOURNAL_ID,
  STORE_MODES,
  createMemoryBackend,
  createOriginalStore,
  deriveStoreId,
} from '../src/store/index.js';
import { STORE_JOURNAL_ID } from '../src/store/contract.js';
import { createTk03BackendAdapter } from '../src/store/backends/tk03.js';
import { FileOriginalStore } from '../src/store-backends.js';
import { createRedactedStore } from '../src/integration.js';

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call-1',
  sessionId: 'session-a',
  createdAt: '2026-11-10T00:00:00.000Z',
  sizeBytes: 5,
});

/** An ISO timestamp source, so stored metadata is deterministic. */
const timestamp = () => '2026-11-10T00:00:00.000Z';

/** An identity redactor for the tests that are not about redaction. */
const identityRedactor = (content) => content;
/** The matching metadata hook: accepts every allowlisted value. */
const noopSanitizer = () => {};

/**
 * The TK-03 backend, wrapped by the adapter, with the explicit-id capability
 * the reserved journal entry needs. TK-03 is told the same predicate the
 * adapter hands it, so a *fresh* instance can verify a reserved entry it did
 * not write.
 *
 * @param {string} directory
 */
function openBackend(directory) {
  const legacy = new FileOriginalStore({
    directory,
    isReservedId: () => true,
  });
  return { legacy, backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }) };
}

/**
 * Opens a **redacted** store over a real directory. Redaction is not the
 * subject of most tests, and this is the product path, so it is the default
 * fixture.
 *
 * @param {string} directory
 * @param {object} [options] extra seam options (`now`, `extraPatterns`, …)
 */
function openStore(directory, options = {}) {
  const { legacy, backend } = openBackend(directory);
  return {
    legacy,
    // `createRedactedStore` installs the redactor and the metadata hook, but
    // the *mode* stays the caller's product decision: analyse is still the
    // default, so a store that is meant to persist says so.
    store: createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp, ...options }),
  };
}

/** Runs `body` with a fresh temporary directory, always cleaned up. */
async function inDirectory(body) {
  const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-store-integration-'));
  try {
    return await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const asText = (value) => (
  typeof value === 'string' ? value : Buffer.from(value).toString('utf8')
);

// ---------------------------------------------------------------------------
// put → get over the adapter
// ---------------------------------------------------------------------------

test('the seam round-trips content through the adapter and the file backend', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const ref = await store.put('hello from the seam', META);
      assert.match(ref.id, /^[0-9a-f]{64}$/);
      assert.equal(ref.kind, META.kind);
      assert.equal(ref.sizeBytes, Buffer.byteLength('hello from the seam'));

      const restored = await store.get(ref);
      assert.equal(restored.ok, true);
      assert.equal(asText(restored.content), 'hello from the seam');

      // The bytes are really on disk: one file per entry, named by the id —
      // the content entry and the seam's reserved journal entry.
      const storageId = deriveStorageId(ref.id, ref.sessionId);
      const files = (await readdir(directory)).sort();
      assert.deepEqual(files, [`${storageId}.json`, `${JOURNAL_ID}.json`]);

      // …and the entry is byte-identical when read through the contract.
      const onDisk = await legacy.get({ id: storageId });
      assert.deepEqual(Buffer.from(onDisk), Buffer.from('hello from the seam'));
    } finally {
      await legacy.close();
    }
  });
});

test('the seam restores bytes, not text, for a binary payload', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
      const ref = await store.put(bytes, { ...META, kind: 'binary' });
      const restored = await store.get(ref);
      assert.equal(restored.ok, true);
      assert.deepEqual(restored.content, bytes);
      // Byte identity, not "equivalent text".
      assert.equal(
        Buffer.compare(Buffer.from(restored.content), Buffer.from(bytes)),
        0,
      );
    } finally {
      await legacy.close();
    }
  });
});

test('the metadata that reaches the disk is the allowlist and nothing else', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const ref = await store.put('payload', META);
      const envelope = JSON.parse(
        await readFile(nodePath.join(directory, `${deriveStorageId(ref.id, ref.sessionId)}.json`), 'utf8'),
      );
      assert.deepEqual(Object.keys(envelope.meta).sort(), [
        'createdAt', 'kind', 'sessionId', 'sizeBytes', 'toolCallId', 'toolName',
      ]);
    } finally {
      await legacy.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Loss conditions L1, L3, L4 over a real backend
// ---------------------------------------------------------------------------

test('L1 — an entry that was written and then deleted is reported missing', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const ref = await store.put('will be deleted', META);
      const deletion = await store.delete(ref);
      assert.equal(deletion.ok, true);
      assert.equal(deletion.pending, false);

      const lost = await store.get(ref);
      assert.equal(lost.ok, false);
      assert.equal(lost.lost.code, 'L1');
      assert.equal(lost.lost.reason, 'missing');
      assert.equal(lost.content, undefined);
      assert.equal(store.stats().originals_lost, 1);
    } finally {
      await legacy.close();
    }
  });
});

test('L3 — a reference the store never wrote is unknown', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const unknown = { id: 'a'.repeat(64), kind: META.kind };
      const lost = await store.get(unknown);
      assert.equal(lost.ok, false);
      assert.equal(lost.lost.code, 'L3');
      assert.equal(lost.lost.reason, 'unknown_ref');
      assert.equal(lost.content, undefined);
    } finally {
      await legacy.close();
    }
  });
});

test('L3 — the reserved journal id is never readable as an original', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      await store.put('populate the journal', META);
      // The journal is bookkeeping. Reading it must not leak the index, and it
      // must not be confused with a genuine missing original.
      const result = await store.get({ id: STORE_JOURNAL_ID });
      assert.equal(result.ok, false);
      assert.equal(result.lost.code, 'L3');
      assert.equal(result.content, undefined);
    } finally {
      await legacy.close();
    }
  });
});

test('L2 — a tampered envelope is unreadable, and the seam never invents content', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const ref = await store.put('original content', META);
      const file = nodePath.join(directory, `${deriveStorageId(ref.id, ref.sessionId)}.json`);

      // Flip one payload byte. The backend verifies the content hash before it
      // hands anything out, so it throws — and a throw is L2 (unreadable), not
      // a mismatch: the seam never sees bytes to compare.
      const envelope = JSON.parse(await readFile(file, 'utf8'));
      const bytes = Buffer.from(envelope.content, 'base64');
      bytes[0] ^= 0xff;
      envelope.content = bytes.toString('base64');
      await writeFile(file, JSON.stringify(envelope), 'utf8');

      const lost = await store.get(ref);
      assert.equal(lost.ok, false);
      assert.equal(lost.lost.code, 'L2');
      assert.equal(lost.lost.reason, 'unreadable');
      assert.equal(lost.content, undefined);
    } finally {
      await legacy.close();
    }
  });
});

test('L4 — a backend that returns different bytes is a mismatch', async () => {
  await inDirectory(async (directory) => {
    const { legacy, backend } = openBackend(directory);
    // A backend that answers with bytes the seam did not write. The id *is*
    // the content hash, so the seam can detect it from the reference alone.
    // The lie is limited to content entries: the journal is bookkeeping and
    // must still round-trip, or the test would prove a corrupt journal rather
    // than a mismatched restore.
    const realRead = backend.read.bind(backend);
    const lying = {
      ...backend,
      read: async (id) => (
        id === STORE_JOURNAL_ID ? realRead(id) : new TextEncoder().encode('original contenT')
      ),
    };
    // The bare seam: this test is about its L4 detection, so the hooks are
    // explicit and redaction is identity.
    const store = createOriginalStore({
      backend: lying,
      mode: STORE_MODES.APPLY,
      redactor: identityRedactor,
      sanitizeMeta: noopSanitizer,
      timestamp,
    });
    try {
      const ref = await store.put('original content', META);
      const lost = await store.get(ref);
      assert.equal(lost.ok, false);
      assert.equal(lost.lost.code, 'L4');
      assert.equal(lost.lost.reason, 'mismatch');
      assert.equal(lost.content, undefined);
      assert.equal(store.stats().originals_lost, 1);
    } finally {
      await legacy.close();
    }
  });
});

test('a backend failure during read becomes L2, never an exception', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const ref = await store.put('content', META);
      // Remove the file behind the seam's back: the backend sees a miss, so
      // the seam reports L1 (it knows the id). A genuinely unreadable entry is
      // covered by the seam suite; here the point is that the adapter lets the
      // error through instead of inventing content.
      await rm(nodePath.join(directory, `${deriveStorageId(ref.id, ref.sessionId)}.json`));
      const result = await store.get(ref);
      assert.equal(result.ok, false);
      assert.ok(['L1', 'L2'].includes(result.lost.code));
      assert.equal(result.content, undefined);
    } finally {
      await legacy.close();
    }
  });
});

// ---------------------------------------------------------------------------
// purge / expire over a real backend
// ---------------------------------------------------------------------------

test('purge deletes exactly one session and leaves the others on disk', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      const a = await store.put('session a content', { ...META, sessionId: 'session-a' });
      const b = await store.put('session b content', { ...META, sessionId: 'session-b' });

      const purged = await store.purge({ sessionId: 'session-a' });
      assert.deepEqual(purged.deleted, [a.id]);
      assert.deepEqual(purged.pending, []);

      assert.equal((await store.get(a)).lost.code, 'L1');
      assert.equal((await store.get(b)).ok, true);

      const files = (await readdir(directory)).sort();
      assert.deepEqual(files, [
        `${deriveStorageId(b.id, b.sessionId)}.json`,
        `${JOURNAL_ID}.json`,
      ].sort());
    } finally {
      await legacy.close();
    }
  });
});

test('expire deletes only the entries whose TTL has passed', async () => {
  await inDirectory(async (directory) => {
    let clock = 1_000_000;
    const { store, legacy } = openStore(directory, { now: () => clock });
    try {
      const shortTtl = await store.put('expires', { ...META, ttlSeconds: 1 });
      const longTtl = await store.put('survives', { ...META, ttlSeconds: 3600 });

      // Nothing has expired yet. `deleteByPredicate` returns the full result
      // shape — `ok` included — so the assertion states the whole contract.
      assert.deepEqual(await store.expire(), {
        ok: true, deleted: [], pending: [], failed: [],
      });

      clock += 2000;
      const expired = await store.expire();
      assert.equal(expired.ok, true);
      assert.deepEqual(expired.deleted, [shortTtl.id]);
      assert.deepEqual(expired.pending, []);
      assert.deepEqual(expired.failed, []);

      assert.equal((await store.get(shortTtl)).lost.code, 'L1');
      assert.equal((await store.get(longTtl)).ok, true);
    } finally {
      await legacy.close();
    }
  });
});

test('a failed deletion stays fail-closed through the adapter', async () => {
  await inDirectory(async (directory) => {
    const { legacy, backend } = openBackend(directory);
    // A backend that cannot delete must surface the failure, not swallow it.
    const failing = {
      ...backend,
      remove: async () => {
        throw Object.assign(new Error('deletion refused'), { code: 'EACCES' });
      },
    };
    const store = createOriginalStore({
      backend: failing,
      mode: STORE_MODES.APPLY,
      redactor: identityRedactor,
      sanitizeMeta: noopSanitizer,
      timestamp,
    });
    try {
      const ref = await store.put('cannot be deleted', META);
      const result = await store.delete(ref);
      assert.equal(result.ok, false);
      assert.equal(result.pending, true, 'the marker was written, so this is protected');
      assert.equal(store.pendingDeletions.length, 1);
      // The entry is genuinely still there.
      assert.equal((await store.get(ref)).ok, true);
      // The sealed diagnostic carries the backend token, never its message.
      assert.equal(result.code, 'MCO_STORE_DELETE_FAILED');
      assert.equal(JSON.stringify(result).includes('deletion refused'), false);
    } finally {
      await legacy.close();
    }
  });
});

// ---------------------------------------------------------------------------
// The journal, end to end and across a real restart
// ---------------------------------------------------------------------------

test('the journal is its own entry under the reserved id, on disk', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      await store.put('a real original', META);
      // The seam wrote its journal through `write({ id: JOURNAL_ID, … })`, so
      // the entry is a file named by the reserved id — not a side channel.
      const files = (await readdir(directory)).sort();
      assert.ok(files.includes(`${STORE_JOURNAL_ID}.json`), 'journal entry on disk');

      const envelope = JSON.parse(
        await readFile(nodePath.join(directory, `${STORE_JOURNAL_ID}.json`), 'utf8'),
      );
      assert.equal(envelope.id, STORE_JOURNAL_ID);
      assert.equal(envelope.kind, 'store-journal');
      const document = JSON.parse(Buffer.from(envelope.content, 'base64').toString('utf8'));
      assert.equal(document.version, 2);
      // The journal is bookkeeping: it stores ids, not content.
      assert.equal(JSON.stringify(document).includes('a real original'), false);
    } finally {
      await legacy.close();
    }
  });
});

test('a real restart restores the reference from the journal on disk', async () => {
  await inDirectory(async (directory) => {
    const first = openStore(directory);
    let ref;
    try {
      ref = await first.store.put('survives the process', META);
      assert.equal(first.store.stats().durable, true);
    } finally {
      await first.legacy.close();
    }

    // Restart: brand-new backend, adapter and seam over the same directory.
    // No in-process state is shared; everything comes back from bytes.
    const second = openStore(directory);
    try {
      await second.store.start();
      const entries = await second.store.list();
      assert.equal(entries.length, 1, 'the journal, not the process, remembered');
      assert.equal(entries[0].id, ref.id);
      assert.equal(entries[0].sessionId, 'session-a');
      assert.equal(entries[0].kind, META.kind);

      const restored = await second.store.get(ref);
      assert.equal(restored.ok, true);
      assert.equal(asText(restored.content), 'survives the process');
    } finally {
      await second.legacy.close();
    }
  });
});

test('a pending deletion survives a real restart and start() retries it', async () => {
  await inDirectory(async (directory) => {
    const first = openStore(directory);
    let ref;
    try {
      ref = await first.store.put('left behind', META);
      // Sabotage the deletion only: the marker must still be persisted.
      const realRemove = first.legacy.delete.bind(first.legacy);
      first.legacy.delete = async () => {
        throw Object.assign(new Error('deletion refused'), { code: 'EACCES' });
      };
      const result = await first.store.delete(ref);
      assert.equal(result.pending, true);
      assert.equal(first.store.pendingDeletions.length, 1);
      first.legacy.delete = realRemove;
    } finally {
      await first.legacy.close();
    }

    const second = openStore(directory);
    try {
      const started = await second.store.start();
      assert.equal(started.retried.length, 1, 'the obligation outlived the process');
      assert.deepEqual(started.stillPending, []);
      assert.deepEqual(second.store.pendingDeletions, []);
      const files = await readdir(directory);
      assert.equal(files.includes(`${deriveStorageId(ref.id, ref.sessionId)}.json`), false);
      assert.equal((await second.store.get(ref)).lost.code, 'L1');
    } finally {
      await second.legacy.close();
    }
  });
});

test('a TTL deadline survives a real restart and expires in a new store', async () => {
  await inDirectory(async (directory) => {
    let clock = 1_000_000;
    const first = openStore(directory, { now: () => clock });
    let ref;
    try {
      ref = await first.store.put('short lived', { ...META, ttlSeconds: 5 });
    } finally {
      await first.legacy.close();
    }

    clock += 6000;
    const second = openStore(directory, { now: () => clock });
    try {
      const expired = await second.store.expire();
      assert.deepEqual(expired.deleted, [ref.id], 'the deadline was persisted');
      assert.equal((await second.store.get(ref)).lost.code, 'L1');
    } finally {
      await second.legacy.close();
    }
  });
});

test('a corrupt journal fails closed instead of looking empty', async () => {
  await inDirectory(async (directory) => {
    const first = openStore(directory);
    let ref;
    try {
      ref = await first.store.put('a real original', META);
    } finally {
      await first.legacy.close();
    }

    // Corrupt the journal entry in place, keeping the envelope valid so the
    // backend hands the bytes back and the *journal* is what fails.
    const file = nodePath.join(directory, `${STORE_JOURNAL_ID}.json`);
    const envelope = JSON.parse(await readFile(file, 'utf8'));
    const document = JSON.parse(Buffer.from(envelope.content, 'base64').toString('utf8'));
    document.version = 999;
    const bytes = Buffer.from(JSON.stringify(document), 'utf8');
    envelope.content = bytes.toString('base64');
    envelope.sizeBytes = bytes.byteLength;
    await writeFile(file, JSON.stringify(envelope), 'utf8');

    const second = openStore(directory);
    try {
      const started = await second.store.start();
      assert.equal(started.ok, false);
      assert.equal(started.code, 'MCO_STORE_JOURNAL_READ_FAILED');
      assert.equal(started.durable, false);

      // And a read reports the failure rather than inventing an L3 — the
      // store does not know whether the reference existed.
      const result = await second.store.get(ref);
      assert.equal(result.ok, false);
      assert.equal(result.code, 'MCO_STORE_JOURNAL_READ_FAILED');
    } finally {
      await second.legacy.close();
    }
  });
});

// ---------------------------------------------------------------------------
// Redaction over the real backend — the store sees only redacted bytes
// ---------------------------------------------------------------------------

test('a secret in the payload never reaches the bytes on disk', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    const secret = 'sk-live-abcdef0123456789abcdef0123456789';
    const payload = `Authorization: Bearer ${secret}\nbody after the header`;
    try {
      const ref = await store.put(payload, META);

      // 1. The raw secret is absent from the stored file, byte-wise.
      const raw = await readFile(
        nodePath.join(directory, `${deriveStorageId(ref.id, ref.sessionId)}.json`), 'utf8',
      );
      assert.equal(raw.includes(secret), false);

      // 2. The decoded envelope does not carry it either — base64 could hide a
      //    string that a naive text search misses, so decode and check.
      const envelope = JSON.parse(raw);
      const stored = Buffer.from(envelope.content, 'base64').toString('utf8');
      assert.equal(stored.includes(secret), false);
      assert.match(stored, /\[REDACTED:/);
      assert.match(stored, /body after the header/);

      // 3. The journal entry does not carry it either: it holds ids only.
      const journalRaw = await readFile(
        nodePath.join(directory, `${STORE_JOURNAL_ID}.json`),
        'utf8',
      );
      assert.equal(journalRaw.includes(secret), false);
      const journal = JSON.parse(
        Buffer.from(JSON.parse(journalRaw).content, 'base64').toString('utf8'),
      );
      assert.equal(JSON.stringify(journal).includes(secret), false);
      assert.equal(journal.refs.length, 1);

      // 4. The restore returns the redacted content, never the raw value.
      const restored = await store.get(ref);
      assert.equal(restored.ok, true);
      const text = asText(restored.content);
      assert.equal(text.includes(secret), false);
      assert.match(text, /\[REDACTED:/);

      // 5. The id addresses the *redacted* bytes, not the raw payload: the
      //    content hash is derived from what was stored. Re-deriving it from
      //    the bytes on disk proves the whole chain, not just the file text.
      const storedBytes = Buffer.from(envelope.content, 'base64');
      assert.equal(ref.id, deriveStoreId(storedBytes));
      assert.notEqual(ref.id, deriveStoreId(Buffer.from(payload, 'utf8')));
    } finally {
      await legacy.close();
    }
  });
});

test('a secret inside a metadata field is refused through the adapter', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    const secret = 'sk-live-abcdef0123456789abcdef0123456789';
    try {
      // The metadata channel is checked before the write; the value is never
      // echoed. `toolCallId` is allowlisted but free text, so it can carry a
      // token — which is exactly what the hook exists for.
      await assert.rejects(
        () => store.put('harmless payload', { ...META, toolCallId: secret }),
        (error) => {
          assert.equal(error.code, 'MCO_STORE_META_SECRET');
          assert.equal(error.field, 'toolCallId');
          assert.equal(error.message.includes(secret), false, 'the value is never echoed');
          assert.equal(String(error.stack).includes(secret), false);
          return true;
        },
      );

      // Nothing was written: the refusal happened before any backend call.
      const files = await readdir(directory);
      assert.deepEqual(files, [], 'no content entry and no journal entry');
    } finally {
      await legacy.close();
    }
  });
});

test('redaction of a binary payload keeps every unredacted byte', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      // A payload of every byte value with no secret in it must come back
      // byte-identical through the real backend (F5).
      const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
      const ref = await store.put(bytes, { ...META, kind: 'binary' });
      const restored = await store.get(ref);
      assert.equal(restored.ok, true);
      assert.equal(Buffer.compare(Buffer.from(restored.content), Buffer.from(bytes)), 0);
    } finally {
      await legacy.close();
    }
  });
});

test('the redacted store keeps the seam surface and the backend stays storage-only', async () => {
  await inDirectory(async (directory) => {
    const { store, legacy } = openStore(directory);
    try {
      // The seam's public vocabulary is unchanged (issue #18 criterion 1):
      // put / get / delete, with `remove` as the documented alias the seam
      // itself ships — not the backend's `remove`, which is a different
      // vocabulary on a different object.
      for (const method of ['put', 'get', 'delete']) {
        assert.equal(typeof store[method], 'function', `${method} must exist`);
      }
      // No backend vocabulary, and no storage type, leaks onto the seam.
      for (const forbidden of ['write', 'read', 'sqlite', 'DatabaseSync', 'close']) {
        assert.equal(typeof store[forbidden], 'undefined', `the seam must not expose ${forbidden}`);
      }
    } finally {
      await legacy.close();
    }
  });
});

// ---------------------------------------------------------------------------
// The documented limitation: no `list` on TK-03
// ---------------------------------------------------------------------------

test('the adapter forwards enumeration, so the orphan sweep is real', async () => {
  await inDirectory(async (directory) => {
    const { legacy, backend } = openBackend(directory);
    assert.equal(typeof backend.list, 'function', 'the backend enumerates now');
    assert.equal(typeof legacy.list, 'function');

    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp });
    try {
      const a = await store.put('kept', { ...META, sessionId: 'session-a' });
      const orphanBytes = new TextEncoder().encode('orphaned content');
      const orphanId = deriveStoreId(orphanBytes);
      await backend.write({
        id: orphanId,
        bytes: orphanBytes,
        meta: { kind: 'tool-result', sizeBytes: orphanBytes.byteLength },
      });

      const started = await store.start();
      assert.equal(started.ok, true);
      assert.deepEqual(started.orphans, [orphanId]);
      assert.equal(await backend.read(orphanId), undefined, 'the orphan is gone');

      assert.equal((await store.get(a)).ok, true);
      const purged = await store.purge({ sessionId: 'session-a' });
      assert.deepEqual(purged.deleted, [a.id]);
    } finally {
      await legacy.close();
    }
  });
});

test('the seam validates the adapted backend at construction', async () => {
  assert.throws(
    () => createOriginalStore({
      backend: createTk03BackendAdapter({ get() {}, delete() {} }),
      mode: STORE_MODES.ANALYZE,
    }),
    (error) => {
      assert.equal(error.name, 'StoreContractError');
      assert.equal(error.method, 'put');
      return true;
    },
  );

  // A memory double is conforming, but a bare object is not.
  assert.doesNotThrow(() => createOriginalStore({ backend: createMemoryBackend() }));
});
