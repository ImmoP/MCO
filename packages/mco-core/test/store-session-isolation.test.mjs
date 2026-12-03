/**
 * Session isolation over the **real** backends — the mandatory regression matrix
 * from the T1/T2/T5/T6 architecture decision.
 *
 * Every case runs twice: over `FileOriginalStore` and over
 * `SqliteOriginalStore` (`node:sqlite`), both through the binding adapter. The
 * in-memory double is used nowhere in this file, so a case that only holds for
 * a test double cannot pass here.
 *
 * The decision under test:
 *
 * - the public content id stays `sha256(redacted bytes)`;
 * - every physical copy is stored under a session-bound namespace key;
 * - a `StoreRef` carries the session and an opaque authority, so a bare hash
 *   resolves nothing and deletes nothing;
 * - session end deletes that session's copies — durable marker first, retried
 *   after a restart, never reported as success unless confirmed;
 * - the journal holds bookkeeping only, and a single writer is enforced.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';

import {
  JOURNAL_ID,
  STORE_MODES,
  StoreLockError,
  createRedactedStore,
  deriveStorageId,
  parseJournal,
} from '../src/index.js';
import { createTk03BackendAdapter } from '../src/store/backends/tk03.js';
import { FileOriginalStore, SqliteOriginalStore } from '../src/store-backends.js';

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call-1',
  sessionId: 'session-a',
  createdAt: '2026-11-10T00:00:00.000Z',
  sizeBytes: 5,
});

const timestamp = () => '2026-11-10T00:00:00.000Z';
const SECRET_A = 'sk-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SECRET_B = 'sk-bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** Runs `body` once per real backend inside its own temporary directory. */
async function forEachRealBackend(t, body) {
  const specs = [
    {
      label: 'file backend',
      files: true,
      async open(directory) {
        const legacy = new FileOriginalStore({ directory });
        return {
          backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }),
          close: () => legacy.close(),
        };
      },
    },
    {
      label: 'node:sqlite backend',
      files: false,
      async open(directory) {
        const sqlite = await import('node:' + 'sqlite');
        const legacy = new SqliteOriginalStore({
          database: new sqlite.DatabaseSync(nodePath.join(directory, 'originals.sqlite')),
        });
        return {
          backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }),
          close: () => legacy.close(),
        };
      },
    },
  ];

  for (const spec of specs) {
    await t.test(spec.label, async (subtest) => {
      const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-isolation-'));
      let opened;
      try {
        opened = await spec.open(directory);
      } catch (error) {
        if (/node:sqlite/.test(String(error)) || error?.code === 'ERR_UNKNOWN_BUILTIN_MODULE') {
          subtest.skip('node:sqlite unavailable');
          await rm(directory, { recursive: true, force: true });
          return;
        }
        throw error;
      }
      try {
        await body({ ...opened, directory, backendHasFiles: spec.files });
      } finally {
        await opened.close();
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
}

/** Opens a redacted store over an already-open real backend. */
function openStore(backend, options = {}) {
  return createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    timestamp,
    ...options,
  });
}

/** The raw bytes of every persisted entry, journal included. */
async function persistedBytes(backend) {
  const chunks = [];
  for (const entry of await backend.list()) {
    const bytes = await backend.read(entry.id);
    if (bytes !== undefined) chunks.push(Buffer.from(bytes));
  }
  return Buffer.concat(chunks);
}

const asText = (value) => (typeof value === 'string' ? value : Buffer.from(value).toString('utf8'));

// ---------------------------------------------------------------------------
// 1–4: identical content in A and B, session end, old ref, survivor
// ---------------------------------------------------------------------------

test('isolation matrix — identical content, session end, old ref, survivor', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const a = await store.put(`token ${SECRET_A} end`, { ...META, sessionId: 'session-a' });
    const b = await store.put(`token ${SECRET_B} end`, { ...META, sessionId: 'session-b' });

    assert.equal(a.id, b.id, 'the public id is still the hash of the redacted bytes');
    assert.equal(a.sessionId, 'session-a');
    assert.equal(b.sessionId, 'session-b');
    assert.notEqual(a.authority, b.authority, 'each ref carries its own authority');
    assert.notEqual(
      deriveStorageId(a.id, a.sessionId),
      deriveStorageId(b.id, b.sessionId),
      'the physical keys are session-bound',
    );
    assert.equal((await backend.list()).length, 3, 'two copies + one journal');

    const purged = await store.purge({ sessionId: 'session-a' });
    assert.deepEqual(purged.deleted, [a.id]);
    assert.deepEqual(purged.pending, []);

    // The old A reference no longer resolves …
    const lost = await store.get(a);
    assert.equal(lost.ok, false);
    assert.equal(lost.lost.code, 'L1');
    assert.equal(lost.content, undefined);

    // … while B is unchanged and still resolvable.
    const restored = await store.get(b);
    assert.equal(restored.ok, true);
    assert.match(asText(restored.content), /^token \[REDACTED:[^\]]+\] end$/);
    assert.equal((await backend.list()).length, 2, 'one copy + journal');
    assert.equal(store.stats().originals_lost, 1);
  });
});

test('isolation matrix — a bare content hash resolves and deletes nothing', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const bound = await store.put('bound content', { ...META, sessionId: 'session-a' });
    const unbound = { id: bound.id, kind: bound.kind, sizeBytes: bound.sizeBytes };

    assert.equal((await store.get(unbound)).lost.code, 'L3');
    const deletion = await store.delete(unbound);
    assert.equal(deletion.ok, false);
    assert.equal(deletion.code, 'MCO_STORE_UNKNOWN_REF');
    assert.equal((await store.get(bound)).ok, true, 'the bound copy is untouched');

    // Knowing the id, the session and the authority separately is not enough:
    // all three must belong to the same record.
    assert.equal((await store.get({ ...bound, authority: 'e'.repeat(64) })).lost.code, 'L3');
    assert.equal((await store.get({ ...bound, sessionId: 'session-z' })).lost.code, 'L3');
    assert.equal((await store.delete({ ...bound, authority: 'e'.repeat(64) })).ok, false);
    assert.equal((await store.get(bound)).ok, true, 'a forged authority deletes nothing');
  });
});

// ---------------------------------------------------------------------------
// 5: independent TTLs
// ---------------------------------------------------------------------------

test('isolation matrix — independent TTLs invalidate only their own session', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    for (const order of ['short-first', 'long-first']) {
      let clock = 1_000_000;
      const store = openStore(backend, { now: () => clock });
      const putShort = () => store.put(`token ${SECRET_A} end`, {
        ...META, sessionId: `short-${order}`, ttlSeconds: 60,
      });
      const putLong = () => store.put(`token ${SECRET_B} end`, {
        ...META, sessionId: `long-${order}`, ttlSeconds: 3600,
      });
      let shortRef;
      let longRef;
      if (order === 'short-first') {
        shortRef = await putShort();
        longRef = await putLong();
      } else {
        longRef = await putLong();
        shortRef = await putShort();
      }

      clock += 61_000;
      const expired = await store.expire();
      assert.equal(expired.ok, true);
      assert.deepEqual(expired.deleted, [shortRef.id], `${order}: only the short ref expires`);
      assert.deepEqual(expired.pending, []);
      assert.equal((await store.get(shortRef)).lost.code, 'L1');
      assert.equal((await store.get(longRef)).ok, true, `${order}: the long TTL is unaffected`);

      const refs = await store.list();
      assert.deepEqual(refs.map((entry) => entry.sessionId), [`long-${order}`]);

      clock += 3_600_000;
      assert.deepEqual((await store.expire()).deleted, [longRef.id]);
    }
  });
});

// ---------------------------------------------------------------------------
// 6: a restart between storage and deletion
// ---------------------------------------------------------------------------

test('isolation matrix — a restart keeps the binding, and deletion still works', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const first = openStore(backend);
    const a = await first.put('survives the restart', { ...META, sessionId: 'session-a' });
    const b = await first.put('also survives', { ...META, sessionId: 'session-b' });

    const second = openStore(backend);
    assert.equal(second.stats().entries, 0, 'nothing is assumed before reading');
    assert.equal((await second.get(a)).ok, true, 'the journal restored the binding');
    assert.equal((await second.get(b)).ok, true);

    const purged = await second.purge({ sessionId: 'session-a' });
    assert.deepEqual(purged.deleted, [a.id]);
    assert.equal((await second.get(a)).lost.code, 'L1');
    assert.equal((await second.get(b)).ok, true);
  });
});

test('isolation matrix — a pending deletion survives a real restart and is retried', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const first = openStore(backend);
    const ref = await first.put('left behind', { ...META, sessionId: 'session-a' });

    const realRemove = backend.remove;
    backend.remove = async () => {
      throw Object.assign(new Error(`refused ${SECRET_A}`), { code: 'EACCES' });
    };
    const result = await first.delete(ref);
    assert.equal(result.ok, false);
    assert.equal(result.pending, true, 'the obligation is durable before the attempt');
    backend.remove = realRemove;

    const second = openStore(backend);
    const started = await second.start();
    assert.equal(started.ok, true);
    assert.equal(started.retried.length, 1);
    assert.deepEqual(started.stillPending, []);
    assert.equal((await second.get(ref)).lost.code, 'L1');
  });
});

// ---------------------------------------------------------------------------
// 7–8: journal-write failure and physical-delete failure
// ---------------------------------------------------------------------------

test('isolation matrix — a failed journal write is never reported as success', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const ref = await store.put('content', { ...META, sessionId: 'session-a' });

    const realWrite = backend.write;
    backend.write = async (entry) => {
      if (entry.id === JOURNAL_ID) throw new Error('disk full');
      return realWrite(entry);
    };
    const result = await store.delete(ref);
    assert.equal(result.ok, false);
    assert.equal(result.pending, false, 'no protection was established, so none is claimed');
    assert.equal(result.code, 'MCO_STORE_JOURNAL_WRITE_FAILED');
    backend.write = realWrite;

    assert.equal((await store.get(ref)).ok, true, 'nothing was actually deleted');

    const retried = await store.delete(ref);
    assert.equal(retried.ok, true);
    assert.equal((await store.get(ref)).lost.code, 'L1');
  });
});

test('isolation matrix — a failed physical delete stays pending and is retried', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const ref = await store.put('undeletable', { ...META, sessionId: 'session-a' });

    const realRemove = backend.remove;
    backend.remove = async () => {
      throw Object.assign(new Error(`refused ${SECRET_A}`), { code: 'EACCES' });
    };
    const result = await store.delete(ref);
    assert.equal(result.ok, false);
    assert.equal(result.pending, true);
    assert.equal(result.code, 'MCO_STORE_DELETE_FAILED');
    assert.equal(JSON.stringify(result).includes(SECRET_A), false, 'no backend text leaks');
    assert.equal(store.pendingDeletions.length, 1);

    const stillFailing = await store.start();
    assert.deepEqual(stillFailing.retried, []);
    assert.equal(stillFailing.stillPending.length, 1);

    backend.remove = realRemove;
    const started = await store.start();
    assert.equal(started.retried.length, 1);
    assert.equal((await store.get(ref)).lost.code, 'L1');
  });
});

// ---------------------------------------------------------------------------
// 9: parallel store instances and single-writer protection
// ---------------------------------------------------------------------------

test('isolation matrix — concurrent writers never lose an update', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const one = openStore(backend);
    const two = openStore(backend);
    const attempts = [
      { store: one, content: 'first writer', sessionId: 'session-a' },
      { store: two, content: 'second writer', sessionId: 'session-b' },
    ];

    // Two writers race. A backend-level lock makes the loser fail explicitly
    // with MCO_STORE_LOCKED; it is never silently admitted. The invariant that
    // matters is that every *successful* put is present in the journal.
    const results = await Promise.allSettled(attempts.map((attempt) => (
      attempt.store.put(attempt.content, { ...META, sessionId: attempt.sessionId })
    )));
    const written = results
      .filter(({ status }) => status === 'fulfilled');
    for (const result of results.filter(({ status }) => status === 'rejected')) {
      assert.equal(result.reason.code, 'MCO_STORE_LOCKED', 'contention is explicit, not silent');
    }
    assert.ok(written.length >= 1, 'at least one writer made progress');

    const entries = await one.list();
    assert.equal(entries.length, written.length, 'no successful put was lost');
    for (const result of written) {
      assert.equal((await one.get(result.value)).ok, true);
    }

    // And a subsequent write still succeeds: the lock did not leak.
    const later = await one.put('after the race', { ...META, sessionId: 'session-late' });
    assert.equal((await one.get(later)).ok, true);
  });
});

test('isolation matrix — overlapping puts in one instance are serialized', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    // The backend lock is re-entrant for one owner, so without an in-instance
    // queue both operations would load the same journal and the second save
    // would drop the first reference. Both must survive.
    const [a, b] = await Promise.all([
      store.put('overlapping one', { ...META, sessionId: 'session-a' }),
      store.put('overlapping two', { ...META, sessionId: 'session-b' }),
    ]);

    const entries = await store.list();
    assert.equal(entries.length, 2, 'neither put lost the other reference');
    assert.equal((await store.get(a)).ok, true);
    assert.equal((await store.get(b)).ok, true);
  });
});

test('isolation matrix — a second writer is refused explicitly, never admitted', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    assert.equal(typeof backend.acquireLock, 'function', 'the real backends lock');

    await backend.acquireLock('other-writer');
    const store = openStore(backend);
    try {
      const result = await store.purge({ all: true });
      assert.equal(result.ok, false);
      assert.equal(result.code, 'MCO_STORE_LOCKED');
      await assert.rejects(
        () => store.put('blocked', { ...META, sessionId: 'session-a' }),
        (error) => {
          assert.ok(error instanceof StoreLockError);
          assert.equal(error.code, 'MCO_STORE_LOCKED');
          return true;
        },
      );
    } finally {
      await backend.releaseLock('other-writer');
    }

    const after = await store.start();
    assert.equal(after.ok, true, 'the lock was released');
    assert.deepEqual(after.retried, []);
  });
});

// ---------------------------------------------------------------------------
// 10: full purge
// ---------------------------------------------------------------------------

test('isolation matrix — purge(all) removes every session copy and keeps the store usable', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const a = await store.put('one', { ...META, sessionId: 'session-a' });
    const b = await store.put('two', { ...META, sessionId: 'session-b' });
    const c = await store.put('one', { ...META, sessionId: 'session-c' });

    const purged = await store.purge({ all: true });
    assert.equal(purged.ok, true);
    assert.deepEqual([...purged.deleted].sort(), [a.id, b.id, c.id].sort());
    assert.deepEqual(purged.pending, []);
    for (const ref of [a, b, c]) {
      assert.equal((await store.get(ref)).lost.code, 'L1');
    }

    const remaining = await backend.list();
    assert.equal(remaining.length, 1, 'only the journal remains');
    assert.equal(remaining[0].id, JOURNAL_ID);

    const again = await store.put('after the purge', { ...META, sessionId: 'session-new' });
    assert.equal((await store.get(again)).ok, true);
  });
});

// ---------------------------------------------------------------------------
// 11: no unredacted secret in store, journal or error channel
// ---------------------------------------------------------------------------

test('isolation matrix — no unredacted secret in the store, the journal or an error', async (t) => {
  await forEachRealBackend(t, async ({ backend, directory, backendHasFiles }) => {
    const store = openStore(backend);
    const payload = `Authorization: Bearer ${SECRET_A}\nx-api-key: ${SECRET_B}`;
    const ref = await store.put(payload, { ...META, sessionId: 'session-a' });

    const bytes = await persistedBytes(backend);
    for (const secret of [SECRET_A, SECRET_B]) {
      assert.equal(bytes.includes(Buffer.from(secret, 'utf8')), false, 'no raw secret persisted');
    }

    // The file backend: scan every byte on disk, not just enumerated entries.
    if (backendHasFiles) {
      const names = await readdir(directory);
      for (const name of names) {
        const raw = await readFile(nodePath.join(directory, name), 'utf8');
        for (const secret of [SECRET_A, SECRET_B]) {
          assert.equal(raw.includes(secret), false, `${name} carries no raw secret`);
        }
      }
      assert.ok(names.includes(`${JOURNAL_ID}.json`), 'the journal entry exists on disk');
      assert.ok(
        names.includes(`${deriveStorageId(ref.id, ref.sessionId)}.json`),
        'the isolated copy exists under its session-bound key',
      );
    }

    // The error channel: a backend error whose message embeds both secrets.
    const realRemove = backend.remove;
    backend.remove = async () => {
      throw Object.assign(new Error(`cannot delete ${SECRET_A} ${SECRET_B}`), { code: 'EACCES' });
    };
    const failed = await store.delete(ref);
    backend.remove = realRemove;
    const channel = JSON.stringify({
      result: failed,
      stats: store.stats(),
      pending: store.pendingDeletions,
    });
    assert.equal(channel.includes(SECRET_A), false);
    assert.equal(channel.includes(SECRET_B), false);
    assert.equal(failed.code, 'MCO_STORE_DELETE_FAILED');
  });
});

test('isolation matrix — the persisted journal holds administration only', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    await store.put(`Authorization: Bearer ${SECRET_A}`, { ...META, sessionId: 'session-a' });

    const journal = Buffer.from(await backend.read(JOURNAL_ID)).toString('utf8');
    const document = JSON.parse(journal);
    assert.equal(document.version, 2);
    assert.equal(document.refs.length, 1);
    assert.equal(document.refs[0].sessionId, 'session-a');
    assert.match(document.refs[0].storageId, /^[0-9a-f]{64}$/);
    assert.match(document.refs[0].authority, /^[0-9a-f]{64}$/);
    assert.equal(journal.includes(SECRET_A), false, 'the journal carries ids, not content');

    // The document is validated on read: an unknown version is an explicit
    // failure, never an empty journal.
    assert.throws(
      () => parseJournal(new TextEncoder().encode('{"version":99,"refs":[]}')),
      (error) => error.code === 'MCO_STORE_JOURNAL_READ_FAILED',
    );
  });
});
