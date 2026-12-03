/**
 * Negative regression tests for the **second** TK-05 security review (PR #37,
 * comment 6798402309) — one block per confirmed finding, over the two **real**
 * backends (the file store and `node:sqlite`).
 *
 *   P1a  a live writer never loses its lock to a time-based takeover
 *   P1b  `delete(ref)` decides `id + sessionId + authority` inside the writer
 *        lock against the fresh journal (no TOCTOU on an old authority)
 *   P1c  a purge without a usable session id is refused, not a silent success
 *   P2a  `get(ref)` enforces the TTL deadline and queues the deletion
 *   P2b  apply mode cannot be built without an explicit backend
 *
 * Every assertion is written so the pre-fix implementation fails it: the old
 * lock took over any record older than `lockTtlMs`, the old delete matched only
 * `storageId` from a pre-lock snapshot, the old purge returned `ok: true`, the
 * old `get` ignored `expiresAt`, and the old constructor fell back to
 * `createMemoryBackend()`.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import {
  JOURNAL_ID,
  STORE_MODES,
  StoreBackendRequiredError,
  createOriginalStore,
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

const timestamp = () => '2026-11-10T00:00:00.000Z';

/** Short enough that a real wait crosses it, long enough to be unambiguous. */
const SHORT_TTL_MS = 5;
const WAIT_PAST_TTL_MS = 60;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Runs `body` once per real backend inside its own temporary directory.
 *
 * `open(directory, options)` forwards `lockTtlMs`, so the same case can run a
 * holder and a contender with a five-millisecond stale threshold.
 */
async function forEachRealBackend(t, body) {
  const specs = [
    {
      label: 'file backend',
      files: true,
      async open(directory, options) {
        const legacy = new FileOriginalStore({ directory, ...options });
        return {
          legacy,
          backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }),
          close: () => legacy.close(),
        };
      },
    },
    {
      label: 'node:sqlite backend',
      files: false,
      async open(directory, options) {
        const sqlite = await import('node:' + 'sqlite');
        const legacy = new SqliteOriginalStore({
          database: new sqlite.DatabaseSync(nodePath.join(directory, 'originals.sqlite')),
          ...options,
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
      const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-round2-'));
      let opened;
      try {
        opened = await spec.open(directory, {});
      } catch (error) {
        if (/node:sqlite/.test(String(error)) || error?.code === 'ERR_UNKNOWN_BUILTIN_MODULE') {
          subtest.skip('node:sqlite unavailable');
          await rm(directory, { recursive: true, force: true });
          return;
        }
        throw error;
      }
      try {
        await body({
          ...opened,
          directory,
          backendHasFiles: spec.files,
          open: spec.open,
        });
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
    timestamp,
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

/** Starts a real, separate process and waits until it reports readiness. */
async function startChild(args, script) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', script, ...args], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`child did not start: ${output}`)), 20_000);
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      output += chunk;
      if (output.includes('ready')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      if (!output.includes('ready')) {
        clearTimeout(timer);
        reject(new Error(`child exited with ${code}: ${output}`));
      }
    });
  });
  return child;
}

async function stopChild(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGKILL');
  await exited;
}

/** The child script: hold the real backend's lock, then stay alive. */
function holderScript(kind, directory) {
  const moduleUrl = pathToFileURL(
    nodePath.resolve(import.meta.dirname, '..', 'src', 'store-backends.js'),
  ).href;
  return `
    import { FileOriginalStore, SqliteOriginalStore } from ${JSON.stringify(moduleUrl)};
    const [kind, directory] = process.argv.slice(1);
    let legacy;
    if (kind === 'file') {
      legacy = new FileOriginalStore({ directory });
    } else {
      const sqlite = await import('node:sqlite');
      legacy = new SqliteOriginalStore({
        database: new sqlite.DatabaseSync(directory + '/originals.sqlite'),
      });
    }
    await legacy.acquireLock('child-writer');
    process.stdout.write('ready\\n');
    setInterval(() => {}, 1000);
  `;
}

// ---------------------------------------------------------------------------
// P1a — no time-based takeover of a live writer
// ---------------------------------------------------------------------------

test('P1a — a live writer keeps its lock past the TTL', async (t) => {
  await forEachRealBackend(t, async ({ open, directory }) => {
    // Two backend objects over the same location, both with a five-millisecond
    // stale threshold: the pre-fix code stole the lock after the wait.
    const holder = await open(directory, { lockTtlMs: SHORT_TTL_MS });
    const contender = await open(directory, { lockTtlMs: SHORT_TTL_MS });
    try {
      await holder.backend.acquireLock('live-writer');
      await sleep(WAIT_PAST_TTL_MS);

      await assert.rejects(
        () => contender.backend.acquireLock('thief'),
        (error) => {
          assert.equal(error.code, 'MCO_STORE_LOCKED', 'age alone never authorises a takeover');
          return true;
        },
      );

      // The holder can still release, and the store is usable afterwards.
      await holder.backend.releaseLock('live-writer');
      await contender.backend.acquireLock('next-writer');
      await contender.backend.releaseLock('next-writer');
    } finally {
      await contender.close();
      await holder.close();
    }
  });
});

test('P1a — a live writer in another process keeps its lock past the TTL', async (t) => {
  await forEachRealBackend(t, async ({ open, directory, backendHasFiles }) => {
    // A real child process holds the lock through the real backend class, so the
    // probe is a genuine foreign PID rather than this process's own. A takeover
    // here would be the review's exact loss scenario.
    const child = await startChild(
      [backendHasFiles ? 'file' : 'sqlite', directory],
      holderScript(),
    );
    try {
      await sleep(WAIT_PAST_TTL_MS);
      const contender = await open(directory, { lockTtlMs: SHORT_TTL_MS });
      try {
        await assert.rejects(
          () => contender.backend.acquireLock('thief'),
          (error) => error.code === 'MCO_STORE_LOCKED',
          'a live foreign writer is not reaped',
        );
      } finally {
        await contender.close();
      }
    } finally {
      await stopChild(child);
    }

    // Only a provably dead holder is reaped: a leaked lock must not become a
    // permanent outage, but a stolen one would be silent data loss.
    await sleep(WAIT_PAST_TTL_MS);
    const survivor = await open(directory, { lockTtlMs: SHORT_TTL_MS });
    try {
      await survivor.backend.acquireLock('after-crash');
      await survivor.backend.releaseLock('after-crash');
    } finally {
      await survivor.close();
    }
  });
});

test('P1a — a record from another host is never reaped, however old', async (t) => {
  await forEachRealBackend(t, async ({ open, directory, backendHasFiles }) => {
    if (backendHasFiles) {
      await writeFile(nodePath.join(directory, '.mco.lock'), JSON.stringify({
        owner: 'remote-writer',
        token: 'a'.repeat(64),
        host: 'some-other-host',
        pid: 1234,
        // Deliberately ancient: age must not matter.
        at: Date.UTC(2000, 0, 1),
      }), { encoding: 'utf8', mode: 0o600 });
    } else {
      const sqlite = await import('node:' + 'sqlite');
      const db = new sqlite.DatabaseSync(nodePath.join(directory, 'originals.sqlite'));
      try {
        db.prepare('INSERT OR REPLACE INTO store_lock (id, owner, token, host, pid, acquired_at) VALUES (1, ?, ?, ?, ?, ?)')
          .run('remote-writer', 'a'.repeat(64), 'some-other-host', 1234, Date.UTC(2000, 0, 1));
      } finally {
        db.close();
      }
    }

    const contender = await open(directory, { lockTtlMs: SHORT_TTL_MS });
    try {
      await assert.rejects(
        () => contender.backend.acquireLock('thief'),
        (error) => error.code === 'MCO_STORE_LOCKED',
        'a holder on another host cannot be proven dead, so it keeps its lock',
      );
    } finally {
      await contender.close();
    }
  });
});

test('P1a — a former holder cannot release the lock of the writer that took over', async (t) => {
  await forEachRealBackend(t, async ({ open, directory, backendHasFiles }) => {
    const first = await open(directory, { lockTtlMs: SHORT_TTL_MS });
    const second = await open(directory, { lockTtlMs: SHORT_TTL_MS });
    try {
      // Two acquisitions under the same owner string, with the lock lost in
      // between (a crash reap, an operator removal). The token, not the owner
      // name, decides which acquisition may release.
      await first.backend.acquireLock('same-owner');
      if (backendHasFiles) {
        await rm(nodePath.join(directory, '.mco.lock'), { force: true });
      } else {
        const sqlite = await import('node:' + 'sqlite');
        const db = new sqlite.DatabaseSync(nodePath.join(directory, 'originals.sqlite'));
        try {
          db.prepare('DELETE FROM store_lock WHERE id = 1').run();
        } finally {
          db.close();
        }
      }
      await second.backend.acquireLock('same-owner');

      // A late release from the first acquisition must not drop the second's.
      await first.backend.releaseLock('same-owner');
      await assert.rejects(
        () => first.backend.acquireLock('third-writer'),
        (error) => error.code === 'MCO_STORE_LOCKED',
        'the second acquisition still holds the lock',
      );
    } finally {
      await second.backend.releaseLock('same-owner');
      await second.close();
      await first.close();
    }
  });
});

test('P1a — a short TTL does not corrupt the journal under real contention', async (t) => {
  await forEachRealBackend(t, async ({ open, directory }) => {
    const holder = await open(directory, { lockTtlMs: SHORT_TTL_MS });
    const store = openStore(holder.backend);
    try {
      const before = await store.put('before the contention', { ...META, sessionId: 'session-a' });
      await holder.backend.acquireLock('live-writer');
      await sleep(WAIT_PAST_TTL_MS);
      await assert.rejects(
        () => store.put('blocked', { ...META, sessionId: 'session-b' }),
        (error) => error.code === 'MCO_STORE_LOCKED',
      );
      await holder.backend.releaseLock('live-writer');

      const after = await store.put('after the contention', { ...META, sessionId: 'session-b' });
      assert.equal((await store.get(before)).ok, true, 'the earlier reference was not lost');
      assert.equal((await store.get(after)).ok, true);
      assert.equal((await store.list()).length, 2);
    } finally {
      await holder.close();
    }
  });
});

// ---------------------------------------------------------------------------
// P1b — delete(ref) authorises inside the lock
// ---------------------------------------------------------------------------

test('P1b — an old authority cannot delete a newer copy of the same session entry', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const stale = openStore(backend);
    const fresh = openStore(backend);

    // Instance 1 writes A/H, keeps the old ref, and has already loaded the
    // journal (the `put` does). Instance 2 ends session A, then writes the same
    // bytes into session A again, under a **new** authority.
    const oldRef = await stale.put('identical contents', { ...META });
    const purged = await fresh.purge({ sessionId: 'session-a' });
    assert.deepEqual(purged.deleted, [oldRef.id]);
    const newRef = await fresh.put('identical contents', { ...META });
    assert.equal(newRef.id, oldRef.id, 'same content id');
    assert.equal(newRef.sessionId, oldRef.sessionId, 'same session');
    assert.notEqual(newRef.authority, oldRef.authority, 'different authority');

    // The stale delete must not match the fresh record.
    const removal = await stale.delete(oldRef);
    assert.equal(removal.ok, false, 'the stale authority deletes nothing');
    assert.equal(removal.code, 'MCO_STORE_UNKNOWN_REF');

    const stillThere = await fresh.get(newRef);
    assert.equal(stillThere.ok, true, 'the new copy survived the stale authority');
    assert.equal(Buffer.from(stillThere.content).toString('utf8'), 'identical contents');
  });
});

test('P1b — a re-put between the caller read and the writer lock is not deleted', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const first = openStore(backend);
    const second = openStore(backend);
    const ref = await first.put('raced contents', { ...META });

    // The replacement lands before the delete reaches the lock; the predicate
    // must see the fresh journal, not the snapshot the caller read.
    await second.purge({ sessionId: 'session-a' });
    const replacement = await second.put('raced contents', { ...META });

    const removal = await first.delete(ref);
    assert.equal(removal.ok, false);
    assert.equal((await second.get(replacement)).ok, true);
  });
});

test('P1b — deleting the caller own bound ref still succeeds exactly once', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const ref = await store.put('to be deleted', { ...META });

    const removal = await store.delete(ref);
    assert.deepEqual(removal, { ok: true, pending: false });
    assert.equal((await store.get(ref)).lost.code, 'L1');

    // The same call again is a refusal, never a second success.
    const again = await store.delete(ref);
    assert.equal(again.ok, false);
    assert.equal(again.code, 'MCO_STORE_UNKNOWN_REF');
  });
});

// ---------------------------------------------------------------------------
// P1c — malformed purge scopes are refused
// ---------------------------------------------------------------------------

test('P1c — purge without a usable session id is refused, not a silent success', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const ref = await store.put('kept', { ...META });

    const scopes = [{}, { sessionId: '' }, { sessionId: 'not a valid id!' }, null, 'session-a'];
    for (const scope of scopes) {
      const result = await store.purge(scope);
      assert.equal(result.ok, false, `${JSON.stringify(scope)} must not confirm a deletion`);
      assert.equal(result.code, 'MCO_STORE_PURGE_SCOPE');
      assert.equal(result.deleted.length, 0);
      assert.ok(result.message.length > 0, 'the refusal carries a static diagnostic');
    }

    assert.equal((await store.get(ref)).ok, true, 'the malformed calls deleted nothing');
    assert.equal((await store.list()).length, 1);
  });
});

test('P1c — a purge that cannot record its obligation is not a success', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = openStore(backend);
    const ref = await store.put('kept', { ...META });

    const failing = {
      ...backend,
      write: async (entry) => {
        if (entry.id === JOURNAL_ID) {
          throw Object.assign(new Error('journal write refused'), { code: 'EIO' });
        }
        return backend.write(entry);
      },
    };
    const broken = openStore(failing);
    const result = await broken.purge({ sessionId: 'session-a' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'MCO_STORE_JOURNAL_WRITE_FAILED');
    assert.equal(result.pending.length, 0, 'no protection is claimed');
    assert.equal((await store.get(ref)).ok, true, 'the content is still there');
  });
});

// ---------------------------------------------------------------------------
// P2a — the TTL bound holds in the read path
// ---------------------------------------------------------------------------

test('P2a — get refuses an expired original without a prior expire() call', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const clock = fakeClock();
    const store = openStore(backend, { now: clock.now, timestamp: clock.timestamp });
    const ref = await store.put('short lived', { ...META, ttlSeconds: 1 });

    assert.equal((await store.get(ref)).ok, true, 'inside the deadline it resolves');

    clock.advance(2_000);
    const expired = await store.get(ref);
    assert.equal(expired.ok, false, 'the read path enforces the deadline');
    assert.equal(expired.content, undefined);
    assert.equal(expired.lost.code, 'L1');
    assert.equal(store.stats().originals_lost, 1);

    // The deletion went through the fail-closed path, so nothing is left over.
    assert.deepEqual(store.pendingDeletions, []);
    const remaining = await backend.list();
    assert.equal(
      remaining.some((entry) => entry.id === deriveStorageId(ref.id, 'session-a')),
      false,
      'the expired copy is physically gone',
    );

    const again = await store.get(ref);
    assert.equal(again.ok, false);
    assert.equal(again.lost.code, 'L1', 'the tombstone proves a confirmed deletion');
  });
});

test('P2a — a failed TTL deletion still refuses the read and stays pending', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const clock = fakeClock();
    let refuseRemove = false;
    const faulty = {
      ...backend,
      remove: async (id) => {
        if (refuseRemove) throw Object.assign(new Error('deletion refused'), { code: 'EACCES' });
        return backend.remove(id);
      },
    };
    const store = openStore(faulty, { now: clock.now, timestamp: clock.timestamp });
    const ref = await store.put('undeletable', { ...META, ttlSeconds: 1 });
    clock.advance(2_000);
    refuseRemove = true;

    const result = await store.get(ref);
    assert.equal(result.ok, false);
    assert.equal(result.pending, true, 'the durable obligation exists');
    assert.equal(result.code, 'MCO_STORE_DELETE_FAILED');
    assert.equal(store.pendingDeletions.length, 1);

    refuseRemove = false;
    const started = await store.start();
    assert.deepEqual(started.stillPending, []);
    assert.deepEqual(store.pendingDeletions, []);
  });
});

test('P2a — a TTL of null is still unlimited in the read path', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const clock = fakeClock();
    const store = openStore(backend, { now: clock.now, timestamp: clock.timestamp });
    const ref = await store.put('kept', { ...META, ttlSeconds: null });
    clock.advance(10_000_000);
    const result = await store.get(ref);
    assert.equal(result.ok, true);
    assert.equal(Buffer.from(result.content).toString('utf8'), 'kept');
  });
});

// ---------------------------------------------------------------------------
// P2b — apply mode needs an explicit backend
// ---------------------------------------------------------------------------

test('P2b — apply mode without an explicit backend is refused at construction', async () => {
  const redactor = (content) => content;
  const sanitizeMeta = () => {};

  assert.throws(
    () => createOriginalStore({ mode: STORE_MODES.APPLY, redactor, sanitizeMeta }),
    (error) => {
      assert.ok(error instanceof StoreBackendRequiredError);
      assert.equal(error.code, 'MCO_STORE_BACKEND_REQUIRED');
      return true;
    },
  );

  assert.throws(
    () => createRedactedStore({ mode: STORE_MODES.APPLY }),
    (error) => error.code === 'MCO_STORE_BACKEND_REQUIRED',
    'the production factory cannot fall back to the memory double either',
  );

  // Analyse mode persists nothing, so the implicit double stays constructible.
  const analyse = createOriginalStore();
  assert.equal(analyse.mode, STORE_MODES.ANALYZE);
  assert.equal((await analyse.start()).durable, false);
});
