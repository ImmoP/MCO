/**
 * Negative regression tests for the **third** TK-05 security review (PR #37,
 * comment 6799529032), over the two **real** backends (the file store and
 * `node:sqlite`).
 *
 *   P1  the expired branch of `get(ref)` must not delete a copy that was
 *       purged (or expired) and re-put into the same session, under a new
 *       authority, between the read-path snapshot and the writer lock.
 *
 * **Why the interleaving is forced, not awaited.** The review's window is
 * "snapshot read, lock not yet held". A `sleep` would make the test a race
 * against the scheduler; the gate below instead parks the read **inside** that
 * window: the first journal read resolves and signals, and the following
 * writer-lock acquisition is held until the competing instance has finished.
 * Each assertion then describes a state the test itself created.
 *
 * **What makes the assertions fail before the fix.** The pre-fix predicate of
 * the TTL branch matched on `storageId` alone. Since
 * `deriveStorageId(contentId, sessionId)` is stable across a purge and a re-put
 * of the same redacted bytes, the parked read deleted the newer, still valid
 * copy: `survivor.ok` and the physical-entry check both failed.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';

import {
  JOURNAL_ID,
  STORE_MODES,
  createRedactedStore,
  deriveStorageId,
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

const CONTENT = 'raced contents';
const SESSION = 'session-a';

/** Runs `body` once per real backend inside its own temporary directory. */
async function forEachRealBackend(t, body) {
  const specs = [
    {
      label: 'file backend',
      async open(directory) {
        const legacy = new FileOriginalStore({ directory });
        return {
          legacy,
          backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }),
          close: () => legacy.close(),
        };
      },
    },
    {
      label: 'node:sqlite backend',
      async open(directory) {
        const sqlite = await import('node:' + 'sqlite');
        const legacy = new SqliteOriginalStore({
          database: new sqlite.DatabaseSync(nodePath.join(directory, 'originals.sqlite')),
        });
        return {
          legacy,
          backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }),
          close: () => legacy.close(),
        };
      },
    },
  ];

  for (const spec of specs) {
    await t.test(spec.label, async (subtest) => {
      const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-round3-'));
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
        await body({ ...opened, directory });
      } finally {
        await opened.close();
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
}

/** Opens a redacted apply store over an already-open real backend. */
function openStore(backend, options = {}) {
  return createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    timestamp: () => new Date(options.now ? options.now() : 0).toISOString(),
    ...options,
  });
}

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
 * Wraps a real backend so the **next** journal read that resolves is treated as
 * the read-path snapshot: the following writer-lock acquisition blocks until
 * `release()`. Only this instance is gated; the competing store keeps using the
 * real backend and therefore the real lock.
 */
function createSnapshotGate(backend) {
  let armed = false;
  let parked = false;
  let markSnapshot;
  const snapshot = new Promise((resolve) => { markSnapshot = resolve; });
  let openGate;
  const unlocked = new Promise((resolve) => { openGate = resolve; });

  return {
    backend: {
      write: (entry) => backend.write(entry),
      read: async (id) => {
        const bytes = await backend.read(id);
        if (armed && !parked && id === JOURNAL_ID) {
          armed = false;
          parked = true;
          markSnapshot();
        }
        return bytes;
      },
      remove: (id) => backend.remove(id),
      acquireLock: async (owner) => {
        // Parked *before* the real lock is taken: exactly the window between
        // the snapshot and the mutation.
        if (parked) await unlocked;
        return backend.acquireLock(owner);
      },
      releaseLock: (owner) => backend.releaseLock(owner),
    },
    /** Arms the gate for the next journal read of this instance. */
    arm() {
      armed = true;
    },
    /** Resolves as soon as the expired snapshot has been read. */
    snapshot,
    release() {
      openGate();
    },
  };
}

/**
 * Drives the review's interleaving against one real backend:
 *
 * 1. the reader holds an expired reference for `(content, session A)` and has
 *    read the matching journal record, with no lock held;
 * 2. a second instance removes that record — `purge` or `expire` — and puts the
 *    identical redacted content into session A again, which reuses
 *    `deriveStorageId`, under a **new** authority;
 * 3. the reader resumes and queues its deletion.
 *
 * The newer copy must survive, the reader's own reference must still be
 * refused, and nothing may be left pending for the live copy.
 *
 * @param {'purge' | 'expire'} removal which removal the second instance runs
 */
async function raceExpiredRead(t, removal) {
  await forEachRealBackend(t, async ({ backend }) => {
    const clock = fakeClock();
    const gate = createSnapshotGate(backend);
    const reader = openStore(gate.backend, { now: clock.now, timestamp: clock.timestamp });
    const writer = openStore(backend, { now: clock.now, timestamp: clock.timestamp });

    const oldRef = await reader.put(CONTENT, { ...META, ttlSeconds: 1 });
    clock.advance(2_000);
    gate.arm();

    let settled = false;
    const pending = reader.get(oldRef).finally(() => { settled = true; });
    await gate.snapshot;
    assert.equal(settled, false, 'the read is parked between snapshot and lock');

    let replacement;
    if (removal === 'purge') {
      const purged = await writer.purge({ sessionId: SESSION });
      assert.deepEqual(purged.deleted, [oldRef.id], 'the old copy really was removed');
      assert.equal(settled, false, 'the purge ran inside the parked window');
      replacement = await writer.put(CONTENT, { ...META, ttlSeconds: null });
    } else {
      const expired = await writer.expire();
      assert.deepEqual(expired.deleted, [oldRef.id], 'the old copy really was expired');
      assert.equal(settled, false, 'the sweep ran inside the parked window');
      replacement = await writer.put(CONTENT, { ...META, ttlSeconds: null });
    }

    assert.equal(settled, false, 'the re-put ran inside the parked window');
    assert.equal(replacement.id, oldRef.id, 'same content id');
    assert.equal(replacement.sessionId, oldRef.sessionId, 'same session');
    assert.notEqual(replacement.authority, oldRef.authority, 'a new authority');

    gate.release();
    const read = await pending;

    // The caller's own reference is expired, so the read stays refused…
    assert.equal(read.ok, false, 'the expired reference resolves nothing');
    assert.equal(read.content, undefined);
    assert.equal(read.lost.code, 'L1');

    // …but the newer copy is untouched.
    const survivor = await writer.get(replacement);
    assert.equal(survivor.ok, true, 'the newer authority still resolves');
    assert.equal(Buffer.from(survivor.content).toString('utf8'), CONTENT);

    const storageId = deriveStorageId(oldRef.id, SESSION);
    assert.equal(
      (await backend.list()).some((entry) => entry.id === storageId),
      true,
      'the newer copy is still physically present',
    );
    assert.deepEqual(reader.pendingDeletions, [], 'no obligation targets the live copy');
  });
}

// ---------------------------------------------------------------------------
// P1 (round 3) — the expired read never deletes a newer session copy
// ---------------------------------------------------------------------------

test('P1 round 3 — a purge and re-put cannot be deleted by a stale expired read', async (t) => {
  await raceExpiredRead(t, 'purge');
});

test('P1 round 3 — an expire sweep and re-put cannot be deleted by a stale expired read', async (t) => {
  await raceExpiredRead(t, 'expire');
});

// ---------------------------------------------------------------------------
// P1 (round 3, same class) — the pending marker never targets a live reference
// ---------------------------------------------------------------------------

/**
 * The local `unrecordedContent` set is the second snapshot: a `put` wrote the
 * content but could not persist its journal record, and a **later** journal
 * write absorbs the remembered storage key as a pending deletion. Between the
 * two, another instance stores the identical redacted bytes into the same
 * session, which reuses `deriveStorageId` and adds a live reference. The absorb
 * must be decided against the journal it is about to write, not against the
 * local observation alone.
 */
test('P1 round 3 — an absorbed unrecorded write is not a live reference', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    let failJournalWrite = true;
    let failRemove = true;
    const faulty = {
      ...backend,
      write: async (entry) => {
        if (failJournalWrite && entry.id === JOURNAL_ID) {
          throw Object.assign(new Error('journal write refused'), { code: 'EIO' });
        }
        return backend.write(entry);
      },
      remove: async (id) => {
        if (failRemove) throw Object.assign(new Error('deletion refused'), { code: 'EACCES' });
        return backend.remove(id);
      },
    };
    const first = openStore(faulty);
    const second = openStore(backend);

    // 1. Instance 1 stores the bytes; its journal write and its compensating
    //    delete both fail, so it remembers the storage key as unrecorded.
    await assert.rejects(
      () => first.put(CONTENT, META),
      (error) => error.code === 'MCO_STORE_JOURNAL_WRITE_FAILED',
    );
    assert.equal(first.pendingDeletions.length, 1, 'the local observation exists');

    // 2. Instance 2 stores the identical bytes into the same session. The
    //    content already exists, so only a journal reference is added — under
    //    a new authority.
    const live = await second.put(CONTENT, META);
    assert.equal((await second.get(live)).ok, true);

    // 3. Instance 1's next journal write absorbs its memory. The live copy must
    //    survive that write and the retry it schedules.
    failJournalWrite = false;
    failRemove = false;
    await first.put('unrelated', { ...META, sessionId: 'session-b' });
    const started = await first.start();
    assert.deepEqual(started.retried, [], 'the live storage key is not retried');
    assert.deepEqual(first.pendingDeletions, []);

    const survivor = await second.get(live);
    assert.equal(survivor.ok, true, 'the live reference still resolves');
    assert.equal(Buffer.from(survivor.content).toString('utf8'), CONTENT);
  });
});
