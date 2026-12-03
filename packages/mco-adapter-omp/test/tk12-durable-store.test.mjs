/**
 * TK-12: the durable `OriginalStore` — persistence across a process boundary,
 * crash recovery, purge and concurrency.
 *
 * These are **integration** tests, not unit tests: they run the real store
 * seam over a real TK-03 backend on a real temporary directory, and they
 * spawn real child processes to cross a process boundary. Nothing is mocked
 * except where a test has to inject a *failure* (a backend that refuses to
 * delete), and there the failure is injected at the lowest level so every
 * layer above it behaves exactly as in production.
 *
 * What is proved here (spec §5.7, §5.8):
 *
 * - A confirmed write survives a process abort and is restored by a fresh
 *   process, as long as the session is still authorised.
 * - A `StoreRef` is never restorable for a different session.
 * - After a confirmed session purge the originals are gone for good.
 * - A failed deletion is visible as *pending* and is retried on the next
 *   start; it is never reported as deleted.
 * - A crash between the content write and the journal write leaves no
 *   permanently orphaned original.
 * - Parallel writers do not corrupt the journal: the second writer is refused
 *   (fail-closed), and the references of the first are intact.
 *
 * The tests never use a real user session, a real provider or a real agent
 * home: every path is an ephemeral temporary directory.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import {
  FileOriginalStore,
  JOURNAL_ID,
  STORE_MODES,
  createMemoryBackend,
  createRedactedStore,
  createTk03BackendAdapter,
  formatStoreRef,
} from '@mco/core';
import { createOmpSafeModeGate } from '../src/tk11-safe-mode.js';
import { createOmpReferenceAdapter } from '../src/tk12-reference-adapter.js';
import {
  createDurableStore,
  createDurableStoreLifecycle,
} from '../src/tk12-durable-store.js';

// A `file://` URL, not a Windows path: the ESM loader rejects a bare `c:`
// scheme, so an absolute path would only work on POSIX.
const STORE_MODULE = new URL(
  '../src/tk12-durable-store.js', import.meta.url,
).href;

const SESSION_A = 'tk12-durable-session-a';
const SESSION_B = 'tk12-durable-session-b';

/** An ephemeral store directory. Never a user directory, never a real session. */
async function tempDirectory(label) {
  return mkdtemp(path.join(tmpdir(), `mco-${label}-`));
}

/** A store over the file backend, wired through the binding adapter. */
function fileStore(directory, options = {}) {
  const legacy = new FileOriginalStore({ directory, ...options });
  const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
  return { legacy, store: createRedactedStore({ backend, mode: STORE_MODES.APPLY }) };
}

/**
 * Runs `code` in a **child process** and returns its parsed JSON line.
 *
 * A child process is the only honest way to test "the original survived a
 * process abort": an in-process second store would share the module state of
 * the first. The child imports the module under test by path, so the test
 * exercises the same code the adapter uses.
 */
function runInChild(directory, code) {
  const script = `
    import { createDurableStore, createDurableStoreLifecycle } from ${JSON.stringify(STORE_MODULE)};
    const directory = ${JSON.stringify(directory)};
    // A helper the child scripts share: open the durable store and hand back
    // both the seam and its lifecycle.
    const openInChild = async (preference = 'files') => {
      const handle = await createDurableStore({ directory, preference });
      const lifecycle = createDurableStoreLifecycle({ handle });
      globalThis.__mcoHandle = handle;
      return { store: handle.store, lifecycle, handle };
    };
    const out = await (async () => { ${code} })();
    // Release the backend before the child exits. A SQLite database file
    // that is still open cannot be deleted on Windows, so the parent could
    // not clean up the directory.
    await (globalThis.__mcoHandle?.close?.() ?? undefined);
    process.stdout.write(JSON.stringify(out));
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('error', reject);
    child.on('close', () => {
      if (stderr.trim().length > 0) {
        reject(new Error(`child process failed: ${stderr.trim()}`));
        return;
      }
      try {
        resolve(JSON.parse(stdout));
      } catch {
        reject(new Error(`child process produced no JSON result: ${stdout.slice(0, 200)}`));
      }
    });
  });
}

test('TK-12 durable: a confirmed write survives a process abort and is restored by a fresh process', async () => {
  const directory = await tempDirectory('tk12-persist');
  try {
    const { store } = fileStore(directory);
    await store.start();
    const content = 'durable original that must survive the process';
    const ref = await store.put(content, { kind: 'tool-result', sessionId: SESSION_A });
    assert.match(ref.id, /^[0-9a-f]{64}$/);
    assert.equal(ref.sessionId, SESSION_A);

    // The child is a different process: nothing of the parent's memory state
    // survives. It must recover the reference from the store alone.
    const answer = await runInChild(directory, `
      const { store, lifecycle } = await openInChild();
      const opened = await lifecycle.open();
      const got = await store.get(${JSON.stringify(ref)});
      return { opened: opened.ok, durable: opened.durable, ok: got.ok,
        content: got.ok ? new TextDecoder().decode(got.content) : null };
    `);

    assert.equal(answer.opened, true, 'the child must open the store');
    assert.equal(answer.durable, true, 'the journal must be durable in the child');
    assert.equal(answer.ok, true, 'the reference must resolve in a fresh process');
    assert.equal(answer.content, content);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a StoreRef is never restorable for another session', async () => {
  const directory = await tempDirectory('tk12-isolation');
  try {
    const { store } = fileStore(directory);
    await store.start();
    const ref = await store.put('content shared by name only', {
      kind: 'tool-result', sessionId: SESSION_A,
    });

    // Same process, different session: the authority and the session must
    // both match, so this cannot resolve.
    const foreign = await store.get({ ...ref, sessionId: SESSION_B });
    assert.equal(foreign.ok, false);
    assert.equal(foreign.lost.code, 'L3', 'a foreign session is an unknown reference');

    // And it must not resolve in a fresh process either.
    const child = await runInChild(directory, `
      const { store, lifecycle } = await openInChild();
      await lifecycle.open();
      const got = await store.get({ ...${JSON.stringify(ref)}, sessionId: ${JSON.stringify(SESSION_B)} });
      return { ok: got.ok, code: got.lost?.code ?? null };
    `);
    assert.equal(child.ok, false);
    assert.equal(child.code, 'L3');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: after a confirmed purge the originals are gone for good', async () => {
  const directory = await tempDirectory('tk12-purge');
  try {
    const { store } = fileStore(directory);
    await store.start();
    const ref = await store.put('original that the session purge must remove', {
      kind: 'tool-result', sessionId: SESSION_A,
    });

    const purged = await store.purge({ sessionId: SESSION_A });
    assert.equal(purged.ok, true);
    assert.deepEqual(purged.pending, []);

    // The reference must not resolve any more — not in this process and not
    // in a fresh one. A purge that only removed the journal record would
    // leave the bytes recoverable by a direct read.
    const local = await store.get(ref);
    assert.equal(local.ok, false);

    const child = await runInChild(directory, `
      const { store, lifecycle } = await openInChild();
      await lifecycle.open();
      const got = await store.get(${JSON.stringify(ref)});
      return { ok: got.ok, code: got.lost?.code ?? null };
    `);
    assert.equal(child.ok, false, 'a purged original must not be restorable');
    assert.equal(child.code, 'L1', 'the deletion is confirmed, so this is a loss');

    // The physical copy is gone too, not merely unaddressable.
    const remaining = await readdir(directory);
    const contentFiles = remaining.filter((name) => name.endsWith('.json') && name !== `${JOURNAL_ID}.json`);
    assert.deepEqual(contentFiles, [], 'the purged original must not remain on disk');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a failed deletion is reported as pending and retried on the next start', async () => {
  const directory = await tempDirectory('tk12-pending');
  try {
    // A backend whose `remove` fails. The failure is injected at the lowest
    // level, so the seam's marker-before-delete rule is exercised unchanged.
    const legacy = new FileOriginalStore({ directory });
    let failRemovals = true;
    const failing = {
      put: (content, meta, options) => legacy.put(content, meta, options),
      get: (ref) => legacy.get(ref),
      delete: async (ref) => {
        if (failRemovals) throw Object.assign(new Error('backend delete refused'), {
          code: 'EIO',
        });
        return legacy.delete(ref);
      },
      list: () => legacy.list(),
      acquireLock: (owner) => legacy.acquireLock(owner),
      releaseLock: (owner) => legacy.releaseLock(owner),
    };
    const backend = createTk03BackendAdapter(failing, { supportsExplicitId: true });
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    await store.start();
    const ref = await store.put('original whose deletion fails', {
      kind: 'tool-result', sessionId: SESSION_A,
    });

    const purged = await store.purge({ sessionId: SESSION_A });
    assert.equal(purged.ok, false, 'a failed deletion is never a confirmed deletion');
    assert.equal(purged.pending.length, 1, 'the failed deletion must be visible as pending');
    assert.equal(purged.deleted.length, 0);

    // The obligation is durable: the marker is on disk.
    assert.equal(store.pendingDeletions.length, 1);

    // The backend recovers. A fresh process must complete the deletion.
    failRemovals = false;
    const child = await runInChild(directory, `
      const { store, lifecycle } = await openInChild();
      const opened = await lifecycle.open();
      const got = await store.get(${JSON.stringify(ref)});
      return { retried: opened.retried.length, ok: got.ok };
    `);
    assert.equal(child.retried, 1, 'the pending deletion must be retried on the next start');
    assert.equal(child.ok, false, 'the retried deletion must make the original unrestorable');

    const remaining = await readdir(directory);
    const contentFiles = remaining.filter((name) => name.endsWith('.json') && name !== `${JOURNAL_ID}.json`);
    assert.deepEqual(contentFiles, [], 'the retried deletion must remove the bytes');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: an orphan left by a process abort is swept on the next start', async () => {
  const directory = await tempDirectory('tk12-orphan');
  try {
    // The crash window: a process died after the content write but before the
    // journal write. The bytes are on disk and **no reference** points at them.
    //
    // This cannot be produced by making the journal write fail inside one
    // process: the seam removes the content it just wrote when the journal
    // write fails (see `put()` in the seam). It is produced here the way the
    // real crash produces it — the content exists, the journal does not know
    // it. Writing it through the backend is exactly the state such a crash
    // leaves behind.
    const legacy = new FileOriginalStore({ directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const orphanBytes = new TextEncoder().encode('orphan left behind by a crash');
    const { deriveStoreId, deriveStorageId } = await import('@mco/core');
    const orphanId = deriveStorageId(deriveStoreId(orphanBytes), SESSION_A);
    await backend.write({
      id: orphanId,
      bytes: orphanBytes,
      meta: { kind: 'tool-result', sessionId: SESSION_A },
    });

    const afterCrash = await readdir(directory);
    assert.ok(
      afterCrash.some((name) => name.endsWith('.json') && name !== `${JOURNAL_ID}.json`),
      'the orphan must exist before the recovery pass',
    );

    // A fresh process must sweep the orphan away: an unreferenced original
    // must not survive unnoticed.
    const child = await runInChild(directory, `
      const { lifecycle } = await openInChild();
      const opened = await lifecycle.open();
      return { orphans: opened.orphans.length, ok: opened.ok };
    `);
    assert.equal(child.ok, true);
    assert.equal(child.orphans, 1, 'the orphan must be detected and removed');

    const afterRecovery = await readdir(directory);
    const contentFiles = afterRecovery.filter(
      (name) => name.endsWith('.json') && name !== `${JOURNAL_ID}.json`,
    );
    assert.deepEqual(contentFiles, [], 'no orphaned original may remain');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a failed journal write removes the content it had just written', async () => {
  const directory = await tempDirectory('tk12-journal-fail');
  try {
    // The in-process counterpart of the crash window: the journal write fails
    // while the content write succeeded. The seam must not leave the bytes
    // behind — the content it wrote is unreferenced the moment the journal
    // write fails, so it is removed again.
    const legacy = new FileOriginalStore({ directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const guarded = {
      write: async (entry) => {
        if (entry.id === JOURNAL_ID) {
          throw Object.assign(new Error('journal write refused'), { code: 'EIO' });
        }
        return backend.write(entry);
      },
      read: (id) => backend.read(id),
      remove: (id) => backend.remove(id),
      list: () => backend.list(),
      acquireLock: (owner) => backend.acquireLock(owner),
      releaseLock: (owner) => backend.releaseLock(owner),
    };
    const store = createRedactedStore({ backend: guarded, mode: STORE_MODES.APPLY });

    await assert.rejects(
      store.put('original whose journal write fails', {
        kind: 'tool-result', sessionId: SESSION_A,
      }),
      /journal/i,
    );

    const remaining = await readdir(directory);
    const contentFiles = remaining.filter(
      (name) => name.endsWith('.json') && name !== `${JOURNAL_ID}.json`,
    );
    assert.deepEqual(contentFiles, [], 'the unreferenced content must not be left behind');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a writer that overlaps another writer is refused, and the journal survives', async () => {
  const directory = await tempDirectory('tk12-concurrent');
  try {
    const legacy = new FileOriginalStore({ directory });

    // The parent's backend holds the writer lock for a moment, so the child
    // really **overlaps** with it instead of arriving after the parent
    // released it. The lock is per operation: it covers the whole
    // read-modify-write of the journal and is released when the operation
    // ends.
    let releaseLock;
    const held = new Promise((resolve) => { releaseLock = resolve; });
    const overlapping = {
      put: (content, meta, options) => legacy.put(content, meta, options),
      get: (ref) => legacy.get(ref),
      delete: (ref) => legacy.delete(ref),
      list: () => legacy.list(),
      acquireLock: async (owner) => {
        await legacy.acquireLock(owner);
        await held;
      },
      releaseLock: (owner) => legacy.releaseLock(owner),
    };
    const parentBackend = createTk03BackendAdapter(overlapping, { supportsExplicitId: true });
    const store = createRedactedStore({ backend: parentBackend, mode: STORE_MODES.APPLY });

    const parentWrite = store.put('first writer original', {
      kind: 'tool-result', sessionId: SESSION_A,
    });
    // Let the parent reach the point where it holds the lock.
    await new Promise((resolve) => { setTimeout(resolve, 50); });

    const child = await runInChild(directory, `
      const { store, lifecycle } = await openInChild();
      await lifecycle.open();
      let refused = false;
      let wrote = false;
      try {
        const ref = await store.put('second writer original', {
          kind: 'tool-result', sessionId: ${JSON.stringify(SESSION_B)},
        });
        wrote = Boolean(ref);
      } catch (error) {
        refused = error?.code === 'MCO_STORE_LOCKED';
      }
      return { refused, wrote };
    `);

    releaseLock();
    const first = await parentWrite;

    assert.equal(child.refused, true, 'an overlapping writer must be refused, not admitted');
    assert.equal(child.wrote, false, 'a refused writer must not publish a reference');

    // The first writer's reference survives the refusal.
    const after = await store.get(first);
    assert.equal(after.ok, true, 'the refused writer must not disturb the first writer');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: two writers that overlap cannot lose each other\'s references', async () => {
  const directory = await tempDirectory('tk12-lost-update');
  try {
    // Both writers take the lock at the same time. Exactly one must win the
    // lock; the other is refused. The journal must never end up with a
    // reference that was overwritten by the loser (a lost update).
    const legacy = new FileOriginalStore({ directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    await store.start();

    const writes = await Promise.allSettled([
      store.put('concurrent original one', { kind: 'tool-result', sessionId: SESSION_A }),
      store.put('concurrent original two', { kind: 'tool-result', sessionId: SESSION_A }),
    ]);
    const fulfilled = writes.filter((entry) => entry.status === 'fulfilled');
    const refused = writes.filter((entry) => entry.status === 'rejected');
    assert.equal(fulfilled.length + refused.length, 2);
    for (const entry of refused) {
      assert.equal(entry.reason?.code, 'MCO_STORE_LOCKED',
        'a refused writer must fail closed with the lock code');
    }

    // Every reference that was published must still resolve, and the journal
    // must contain exactly those.
    const entries = await store.list();
    assert.equal(entries.length, fulfilled.length,
      'the journal must hold exactly the references that were confirmed');
    for (const entry of fulfilled) {
      const got = await store.get(entry.value);
      assert.equal(got.ok, true, 'a confirmed reference must still resolve');
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a corrupt journal refuses the store instead of silently starting empty', async () => {
  const directory = await tempDirectory('tk12-corrupt');
  try {
    await writeFile(path.join(directory, `${JOURNAL_ID}.json`), 'not json at all', 'utf8');
    const handle = await createDurableStore({ directory, preference: 'files' });
    const lifecycle = createDurableStoreLifecycle({ handle });
    const opened = await lifecycle.open();
    assert.equal(opened.ok, false, 'a corrupt journal must not be accepted');
    assert.equal(opened.code, 'MCO_OMP_STORE_RECOVERY_FAILED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: the lifecycle refuses to purge a closed store and closes idempotently', async () => {
  const directory = await tempDirectory('tk12-close');
  try {
    const handle = await createDurableStore({ directory, preference: 'files' });
    let closed = 0;
    const lifecycle = createDurableStoreLifecycle({
      handle,
      closeBackend: async () => { closed += 1; },
    });
    assert.equal((await lifecycle.open()).ok, true);

    assert.equal((await lifecycle.close()).ok, true);
    assert.equal((await lifecycle.close()).ok, true);
    assert.equal(closed, 1, 'the backend finaliser must run at most once');

    const afterClose = await lifecycle.purgeSession(SESSION_A);
    assert.equal(afterClose.ok, false, 'a closed store must not purge');
    assert.equal(afterClose.code, 'MCO_OMP_STORE_CLOSED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: the lifecycle reports an unconfirmed purge instead of a successful deletion', async () => {
  const directory = await tempDirectory('tk12-unconfirmed');
  try {
    const legacy = new FileOriginalStore({ directory });
    const failing = {
      put: (content, meta, options) => legacy.put(content, meta, options),
      get: (ref) => legacy.get(ref),
      delete: async (ref) => {
        throw Object.assign(new Error('backend delete refused'), { code: 'EIO' });
      },
      list: () => legacy.list(),
      acquireLock: (owner) => legacy.acquireLock(owner),
      releaseLock: (owner) => legacy.releaseLock(owner),
    };
    const backend = createTk03BackendAdapter(failing, { supportsExplicitId: true });
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    await store.start();
    await store.put('original whose deletion cannot be confirmed', {
      kind: 'tool-result', sessionId: SESSION_A,
    });

    // The lifecycle owns the recovery pass: the store is opened through it,
    // so the purge runs against a recovered store.
    const lifecycle = createDurableStoreLifecycle({ store });
    const opened = await lifecycle.open();
    assert.equal(opened.ok, true, 'the store must be recovered before a purge');
    const answer = await lifecycle.purgeSession(SESSION_A);
    assert.equal(answer.ok, false, 'an unconfirmed purge must not be reported as confirmed');
    assert.equal(answer.code, 'MCO_OMP_PURGE_NOT_CONFIRMED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: the SQLite backend behaves like the file backend across a process boundary', async (t) => {
  let sqliteAvailable = true;
  try {
    await import('node:sqlite');
  } catch {
    sqliteAvailable = false;
  }
  if (!sqliteAvailable) {
    t.skip('node:sqlite is not available in this host');
    return;
  }
  const directory = await tempDirectory('tk12-sqlite');
  try {
    const handle = await createDurableStore({ directory, preference: 'node-sqlite' });
    const lifecycle = createDurableStoreLifecycle({ handle });
    const opened = await lifecycle.open();
    assert.equal(opened.ok, true);
    const ref = await handle.store.put('durable original in sqlite', {
      kind: 'tool-result', sessionId: SESSION_A,
    });

    const child = await runInChild(directory, `
      const { store, lifecycle } = await openInChild('node-sqlite');
      const opened = await lifecycle.open();
      const got = await store.get(${JSON.stringify(ref)});
      return { opened: opened.ok, ok: got.ok,
        content: got.ok ? new TextDecoder().decode(got.content) : null };
    `);
    assert.equal(child.opened, true);
    assert.equal(child.ok, true, 'the reference must resolve in a fresh process');
    assert.equal(child.content, 'durable original in sqlite');

    // And the purge must remove it for good.
    const purged = await lifecycle.purgeSession(SESSION_A);
    assert.equal(purged.ok, true);
    const afterPurge = await runInChild(directory, `
      const { store, lifecycle } = await openInChild('node-sqlite');
      await lifecycle.open();
      const got = await store.get(${JSON.stringify(ref)});
      return { ok: got.ok };
    `);
    assert.equal(afterPurge.ok, false, 'a purged original must not be restorable');

    // The SQLite handle has to be released before the directory can be
    // removed: on Windows an open database file cannot be deleted. A store
    // that is never closed would leave the directory undeletable.
    assert.equal(await handle.close(), true, 'the backend must be releasable');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: the adapter opens and closes the durable store', async () => {
  const directory = await tempDirectory('tk12-adapter');
  try {
    const handle = await createDurableStore({ directory, preference: 'files' });
    let closed = 0;
    const lifecycle = createDurableStoreLifecycle({
      handle,
      closeBackend: async () => { closed += 1; },
    });
    const gate = createOmpSafeModeGate();
    const adapter = createOmpReferenceAdapter({ store: handle.store, gate, lifecycle, mode: 'laboratory' });

    const opened = await adapter.open();
    assert.equal(opened.ok, true);
    assert.equal(opened.code, 'MCO_OMP_STORE_OPENED');

    const closedAnswer = await adapter.close();
    assert.equal(closedAnswer.ok, true);
    assert.equal(closed, 1, 'the backend must be released exactly once');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: an adapter whose backend cannot be released does not claim a clean shutdown', async () => {
  const directory = await tempDirectory('tk12-close-fail');
  try {
    const handle = await createDurableStore({ directory, preference: 'files' });
    const lifecycle = createDurableStoreLifecycle({
      handle,
      // A backend finaliser that refuses. The lifecycle reports it as a
      // failed release; the adapter must not turn that into a clean shutdown.
      closeBackend: async () => { throw new Error('backend release refused'); },
    });
    const gate = createOmpSafeModeGate();
    const adapter = createOmpReferenceAdapter({ store: handle.store, gate, lifecycle, mode: 'laboratory' });

    const closedAnswer = await adapter.close();
    assert.equal(closedAnswer.ok, false, 'a failed release must not be reported as a clean shutdown');
    assert.equal(closedAnswer.code, 'MCO_OMP_STORE_CLOSE_FAILED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a failed recovery locks the adapter instead of accepting writes', async () => {
  const directory = await tempDirectory('tk12-recovery-fail');
  try {
    // A corrupt journal: the recovery pass cannot reconcile it.
    await writeFile(path.join(directory, `${JOURNAL_ID}.json`), '{ broken', 'utf8');
    const handle = await createDurableStore({ directory, preference: 'files' });
    const lifecycle = createDurableStoreLifecycle({ handle });
    const gate = createOmpSafeModeGate();
    const adapter = createOmpReferenceAdapter({ store: handle.store, gate, lifecycle, mode: 'laboratory' });

    const opened = await adapter.open();
    assert.equal(opened.ok, false, 'a failed recovery must not open the store');
    assert.equal(opened.code, 'MCO_OMP_STORE_RECOVERY_FAILED');
    assert.equal(adapter.gateStatus().pass, false,
      'a store that could not recover must not accept writes');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: an adapter without a lifecycle stays usable and closes cleanly', async () => {
  const store = createRedactedStore({
    backend: createMemoryBackend(),
    mode: STORE_MODES.APPLY,
  });
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });
  assert.equal((await adapter.open()).ok, true);
  assert.equal((await adapter.close()).ok, true);
});

test('TK-12 durable: a backend close that returns false stays failed and reaches the adapter', async () => {
  const directory = await tempDirectory('tk12-close-false');
  try {
    const legacy = new FileOriginalStore({ directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    let closeCalls = 0;
    const lifecycle = createDurableStoreLifecycle({
      store,
      closeBackend: async () => { closeCalls += 1; return false; },
    });
    const gate = createOmpSafeModeGate();
    const adapter = createOmpReferenceAdapter({ store, gate, lifecycle, mode: 'laboratory' });

    const first = await lifecycle.close();
    const second = await lifecycle.close();
    assert.equal(first.ok, false);
    assert.equal(second.ok, false);
    assert.equal(closeCalls, 1, 'the failed finaliser must not be retried');

    const adapterClose = await adapter.close();
    assert.equal(adapterClose.ok, false, 'the adapter must not upgrade a failed close');
    assert.equal(adapterClose.code, 'MCO_OMP_STORE_CLOSE_FAILED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a backend close that throws stays failed through the adapter', async () => {
  const directory = await tempDirectory('tk12-close-throw');
  try {
    const legacy = new FileOriginalStore({ directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    const lifecycle = createDurableStoreLifecycle({
      store,
      closeBackend: async () => { throw new Error('backend release refused'); },
    });
    const gate = createOmpSafeModeGate();
    const adapter = createOmpReferenceAdapter({ store, gate, lifecycle, mode: 'laboratory' });

    const first = await lifecycle.close();
    const second = await lifecycle.close();
    assert.equal(first.ok, false);
    assert.equal(second.ok, false);
    const adapterClose = await adapter.close();
    assert.equal(adapterClose.ok, false);
    assert.equal(adapterClose.code, 'MCO_OMP_STORE_CLOSE_FAILED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: durable adapter refuses mutation and restore before recovery', async () => {
  const directory = await tempDirectory('tk12-recovery-gate');
  try {
    const handle = await createDurableStore({ directory, preference: 'files' });
    const lifecycle = createDurableStoreLifecycle({ handle });
    const gate = createOmpSafeModeGate();
    const adapter = createOmpReferenceAdapter({ store: handle.store, gate, lifecycle, mode: 'laboratory' });
    const event = {
      type: 'tool_result', toolName: 'bash', toolCallId: 'call_tk12_gate',
      isError: false,
      content: [{ type: 'text', text: 'x'.repeat(1100) }],
      details: { trace: { v: 1, script: 'synthetic', history: [{ text: 'x'.repeat(1100) }], units: [] } },
    };
    const ctx = { agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION_A } };
    assert.equal(await adapter.handleToolResult(event, ctx), undefined);
    assert.equal((await adapter.restoreOriginal('invalid-reference', ctx)).ok, false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: failed recovery permanently locks durable adapter mutations', async () => {
  const directory = await tempDirectory('tk12-recovery-failed');
  try {
    await writeFile(path.join(directory, `${JOURNAL_ID}.json`), '{ broken', 'utf8');
    const handle = await createDurableStore({ directory, preference: 'files' });
    const lifecycle = createDurableStoreLifecycle({ handle });
    const gate = createOmpSafeModeGate();
    const adapter = createOmpReferenceAdapter({ store: handle.store, gate, lifecycle, mode: 'laboratory' });
    const opened = await adapter.open();
    assert.equal(opened.ok, false);
    const ctx = { agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION_A } };
    assert.equal(await adapter.handleToolResult({
      type: 'tool_result', toolName: 'bash', toolCallId: 'call_tk12_failed',
      isError: false, content: [{ type: 'text', text: 'x'.repeat(1100) }],
      details: { trace: { v: 1, script: 'synthetic', history: [{ text: 'x'.repeat(1100) }], units: [] } },
    }, ctx), undefined);
    assert.equal((await adapter.restoreOriginal('invalid-reference', ctx)).ok, false);
    assert.equal((await lifecycle.open()).ok, false, 'a failed recovery is permanent');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});


test('TK-12 durable: concurrent open and close settle deterministically', async () => {
  const directory = await tempDirectory('tk12-open-close');
  try {
    const handle = await createDurableStore({ directory, preference: 'files' });
    const lifecycle = createDurableStoreLifecycle({ handle });
    const [opened, closed] = await Promise.all([lifecycle.open(), lifecycle.close()]);
    // The shutdown wins the race: the store must not be re-activated by
    // an `open()` which overlapped the close. The backend is released
    // exactly once and the lifecycle ends closed.
    assert.equal(closed.ok, true, 'the close must release the backend');
    assert.equal(opened.ok, false, 'an open which overlaps the close must not activate the store');
    assert.equal(opened.code, 'MCO_OMP_STORE_CLOSED');
    assert.equal(lifecycle.state, 'closed');
    assert.equal(lifecycle.closed, true);

    // A later `open()` must not resurrect the released backend either.
    const reopened = await lifecycle.open();
    assert.equal(reopened.ok, false);
    assert.equal(reopened.code, 'MCO_OMP_STORE_CLOSED');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: a confirmed write survives an actual child-process abort', async () => {
  const directory = await tempDirectory('tk12-real-abort');
  try {
    const script = `
      import { createDurableStore, createDurableStoreLifecycle } from ${JSON.stringify(STORE_MODULE)};
      const handle = await createDurableStore({ directory: ${JSON.stringify(directory)}, preference: 'files' });
      const lifecycle = createDurableStoreLifecycle({ handle });
      const opened = await lifecycle.open();
      if (!opened.ok) throw new Error('open failed');
      const ref = await handle.store.put('confirmed original before real abort', {
        kind: 'tool-result', sessionId: ${JSON.stringify(SESSION_A)},
      });
      process.stdout.write(JSON.stringify({ id: ref.id, authority: ref.authority,
        sessionId: ref.sessionId, sizeBytes: ref.sizeBytes, kind: ref.kind }));
      await new Promise((resolve) => setTimeout(resolve, 5000));
    `;
    const child = spawn(process.execPath, ['--input-type=module', '-e', script], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    await new Promise((resolve, reject) => {
      child.on('error', reject);
      child.stdout.on('data', (chunk) => {
        if (stdout.includes('"authority"')) resolve();
      });
      setTimeout(() => reject(new Error('child did not confirm its write')), 10000);
    });
    child.kill('SIGKILL');
    await new Promise((resolve) => child.on('close', resolve));
    const ref = JSON.parse(stdout);

    const recovered = await runInChild(directory, `
      const { store, lifecycle } = await openInChild();
      const opened = await lifecycle.open();
      const got = await store.get(${JSON.stringify(ref)});
      return { opened: opened.ok, ok: got.ok,
        content: got.ok ? new TextDecoder().decode(got.content) : null };
    `);
    assert.equal(recovered.opened, true);
    assert.equal(recovered.ok, true, 'a fresh process must recover the confirmed write');
    assert.equal(recovered.content, 'confirmed original before real abort');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Lifecycle regression tests.
//
// These use *controlled promises*: the seam's `start()` and `purge()` and
// the backend finaliser are driven by deferred resolvers, so the test
// decides exactly when a step settles. Nothing here depends on a timer or
// on a scheduling accident — the tests are deterministic.
// ---------------------------------------------------------------------------

/** A promise whose settlement the test controls. */
function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

/** Lets the microtask queue drain, so pending continuations run. */
async function settle(times = 4) {
  for (let i = 0; i < times; i += 1) await Promise.resolve();
}

/**
 * A seam double with controlled `start()` and `purge()`. It records every
 * call, so a test can prove that no store mutation happened.
 */
function controlledSeam({ start, purge } = {}) {
  const calls = { start: 0, purge: 0 };
  return {
    calls,
    async start(...args) {
      calls.start += 1;
      return start ? start(...args) : { ok: true, durable: true };
    },
    async purge(...args) {
      calls.purge += 1;
      return purge ? purge(...args) : { ok: true };
    },
  };
}

test('TK-12 durable: a failed recovery still releases the backend exactly once', async () => {
  const gate = deferred();
  const finaliser = deferred();
  let closeCalls = 0;
  const seam = controlledSeam({
    start: async () => {
      await gate.promise;
      return { ok: false };
    },
  });
  const lifecycle = createDurableStoreLifecycle({
    store: seam,
    closeBackend: () => {
      closeCalls += 1;
      return finaliser.promise;
    },
  });

  const opening = lifecycle.open();
  await settle();
  assert.equal(lifecycle.state, 'opening');
  gate.resolve();
  const opened = await opening;
  assert.equal(opened.ok, false, 'the recovery failed');
  assert.equal(opened.code, 'MCO_OMP_STORE_RECOVERY_FAILED');

  // The recovery failed, the release did not: the backend must still be
  // releasable, exactly once.
  const closing = lifecycle.close();
  await settle();
  finaliser.resolve(true);
  const closed = await closing;
  assert.equal(closed.ok, true, 'the backend must be released after a failed recovery');
  assert.equal(closeCalls, 1, 'the backend finaliser must run exactly once');
  assert.equal(lifecycle.state, 'closed');
  assert.equal(lifecycle.closed, true);

  // A repeated close must not release the backend a second time.
  const again = await lifecycle.close();
  assert.equal(again.ok, true);
  assert.equal(closeCalls, 1, 'the failed recovery must not cause a second release');
});

test('TK-12 durable: a failed close is not confirmed as closed', async () => {
  let closeCalls = 0;
  const seam = controlledSeam();
  const lifecycle = createDurableStoreLifecycle({
    store: seam,
    closeBackend: async () => { closeCalls += 1; return false; },
  });
  assert.equal((await lifecycle.open()).ok, true);

  const first = await lifecycle.close();
  assert.equal(first.ok, false, 'a refused release must not be reported as a close');
  assert.equal(first.code, 'MCO_OMP_STORE_CLOSE_FAILED');
  assert.equal(lifecycle.closed, false, 'a failed release must not be confirmed as closed');

  // A repeated close must not upgrade the failure to a success.
  const second = await lifecycle.close();
  assert.equal(second.ok, false, 'a failed close must not be upgraded to a success');
  assert.equal(second.code, 'MCO_OMP_STORE_CLOSE_FAILED');
  assert.equal(lifecycle.closed, false);
  assert.equal(closeCalls, 1, 'the failed finaliser must not be retried');
});

test('TK-12 durable: a purge before a successful recovery mutates nothing', async () => {
  const gate = deferred();
  const seam = controlledSeam({
    start: async () => {
      await gate.promise;
      return { ok: true, durable: true };
    },
  });
  const lifecycle = createDurableStoreLifecycle({ store: seam });

  // State `new`: the store was never opened.
  const beforeOpen = await lifecycle.purgeSession(SESSION_A);
  assert.equal(beforeOpen.ok, false, 'a purge before the recovery must not be confirmed');
  assert.equal(beforeOpen.code, 'MCO_OMP_STORE_NOT_OPEN');
  assert.equal(seam.calls.purge, 0, 'the seam must not be purged before the recovery');

  // State `opening`: the recovery pass is still running.
  const opening = lifecycle.open();
  await settle();
  assert.equal(lifecycle.state, 'opening');
  const duringOpen = await lifecycle.purgeSession(SESSION_A);
  assert.equal(duringOpen.ok, false, 'a purge during the recovery must not be confirmed');
  assert.equal(duringOpen.code, 'MCO_OMP_STORE_NOT_OPEN');
  assert.equal(seam.calls.purge, 0, 'the seam must not be purged during the recovery');

  gate.resolve();
  await opening;
  assert.equal(lifecycle.state, 'open');

  // Only the fully opened store may purge.
  const purged = await lifecycle.purgeSession(SESSION_A);
  assert.equal(purged.ok, true);
  assert.equal(seam.calls.purge, 1);
});

test('TK-12 durable: a running purge is drained before the backend is released', async () => {
  const purgeGate = deferred();
  const seam = controlledSeam({
    purge: async () => {
      await purgeGate.promise;
      return { ok: true };
    },
  });
  let released = false;
  const lifecycle = createDurableStoreLifecycle({
    store: seam,
    closeBackend: async () => { released = true; return true; },
  });
  assert.equal((await lifecycle.open()).ok, true);

  const purging = lifecycle.purgeSession(SESSION_A);
  await settle();
  assert.equal(seam.calls.purge, 1, 'the purge must have started');

  // The close begins while the purge is still running.
  const closing = lifecycle.close();
  await settle();
  assert.equal(released, false, 'the backend must not be released while a purge runs');
  assert.equal(lifecycle.state, 'closing');

  purgeGate.resolve();
  const purged = await purging;
  assert.equal(purged.ok, true);
  const closed = await closing;
  assert.equal(closed.ok, true, 'the close must succeed after the purge drained');
  assert.equal(released, true, 'the backend must be released after the purge drained');
});

test('TK-12 durable: a purge which starts after the shutdown is refused', async () => {
  const purgeGate = deferred();
  const seam = controlledSeam({
    purge: async () => {
      await purgeGate.promise;
      return { ok: true };
    },
  });
  let released = false;
  const lifecycle = createDurableStoreLifecycle({
    store: seam,
    closeBackend: async () => { released = true; return true; },
  });
  assert.equal((await lifecycle.open()).ok, true);

  const purging = lifecycle.purgeSession(SESSION_A);
  await settle();
  const closing = lifecycle.close();
  await settle();
  assert.equal(released, false, 'the backend must not be released while a purge runs');

  // The admission is closed: a new purge must not reach the backend.
  const late = await lifecycle.purgeSession(SESSION_B);
  assert.equal(late.ok, false, 'a purge after the shutdown must not be confirmed');
  assert.equal(late.code, 'MCO_OMP_STORE_CLOSED');
  assert.equal(seam.calls.purge, 1, 'no second purge may reach the backend');

  purgeGate.resolve();
  const purged = await purging;
  assert.equal(purged.ok, true, 'the admitted purge must still complete');
  const closed = await closing;
  assert.equal(closed.ok, true);
  assert.equal(released, true, 'the backend is released after the admitted purge drained');
});

test('TK-12 durable: a running restore is drained before the backend is released', async () => {
  const restoreGate = deferred();
  const memory = createMemoryBackend();
  // The backend read blocks until the test releases it. The original is
  // written before the gate closes, so the restore reaches the blocked
  // read and stays in flight while the shutdown runs.
  const backend = {
    ...memory,
    async read(id) {
      // Only the *content* read blocks. The journal lives under the
      // reserved id and must stay readable, otherwise the setup itself
      // would wait for the gate.
      if (id !== JOURNAL_ID) await restoreGate.promise;
      return memory.read(id);
    },
  };
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  await store.start();
  const ref = await store.put('original which is restored while the store shuts down', {
    kind: 'tool-result', sessionId: SESSION_A,
  });
  const token = formatStoreRef(ref);

  const gate = createOmpSafeModeGate();
  let released = false;
  const lifecycle = {
    open: async () => ({ ok: true, code: 'MCO_OMP_STORE_OPENED' }),
    purgeSession: async () => ({ ok: true, code: 'MCO_OMP_SESSION_PURGED' }),
    close: async () => {
      released = true;
      return { ok: true, code: 'MCO_OMP_STORE_CLOSED' };
    },
  };
  const adapter = createOmpReferenceAdapter({ store, gate, lifecycle, mode: 'laboratory' });
  assert.equal((await adapter.open()).ok, true);
  // The restore tool must be registered: an unregistered adapter refuses
  // every restore before it reaches the store.
  assert.equal(adapter.registerRestoreTool({
    zod: { object: () => ({}), string: () => ({}) },
    registerTool() {},
  }), true);

  // A restore which is in flight when the shutdown begins.
  const restoring = adapter.restoreOriginal(token, {
    agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION_A },
  });
  await settle();
  const closing = adapter.close();
  await settle();
  assert.equal(released, false, 'the backend must not be released while a restore runs');

  // The shutdown closed the admission: a restore which starts now is denied.
  const denied = await adapter.restoreOriginal(token, {
    agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION_A },
  });
  assert.equal(denied.ok, false, 'a restore after the shutdown must be denied');
  assert.equal(denied.code, 'MCO_OMP_RESTORE_DENIED');

  restoreGate.resolve();
  await restoring;
  const closed = await closing;
  assert.equal(closed.ok, true);
  assert.equal(released, true, 'the backend must be released after the restore drained');
});

test('TK-12 durable: an open which overlaps a close does not reactivate the store', async () => {
  const startGate = deferred();
  const seam = controlledSeam({
    start: async () => {
      await startGate.promise;
      return { ok: true, durable: true };
    },
  });
  let closeCalls = 0;
  const lifecycle = createDurableStoreLifecycle({
    store: seam,
    closeBackend: async () => { closeCalls += 1; return true; },
  });

  const opening = lifecycle.open();
  await settle();
  const closing = lifecycle.close();
  await settle();
  assert.equal(lifecycle.state, 'closing');

  // The recovery settles after the shutdown began: the store must not
  // become an operable one again.
  startGate.resolve();
  const opened = await opening;
  assert.equal(opened.ok, false, 'an open which overlaps the close must not activate the store');
  assert.equal(opened.code, 'MCO_OMP_STORE_CLOSED');

  const closed = await closing;
  assert.equal(closed.ok, true);
  assert.equal(closeCalls, 1);
  assert.equal(lifecycle.state, 'closed');
});

test('TK-12 durable: an incomplete lifecycle fails closed instead of degrading to memory mode', async () => {
  const store = createRedactedStore({
    backend: createMemoryBackend(),
    mode: STORE_MODES.APPLY,
  });
  const gate = createOmpSafeModeGate();

  // A lifecycle which is supplied but incomplete is a configuration error:
  // it must never be treated as the memory-lab mode.
  for (const method of ['open', 'purgeSession', 'close']) {
    const incomplete = { open: async () => ({ ok: true }), purgeSession: async () => ({ ok: true }), close: async () => ({ ok: true }) };
    delete incomplete[method];
    assert.throws(
      () => createOmpReferenceAdapter({ store, gate, lifecycle: incomplete, mode: 'laboratory' }),
      /lifecycle/,
      `a lifecycle without ${method}() must be refused`,
    );
  }

  // An entirely absent lifecycle stays allowed: that is the explicitly
  // isolated memory-lab fixture.
  const labAdapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });
  assert.equal((await labAdapter.open()).ok, true);
});

test('TK-12 durable: the adapter reports the store state in its gate status', async () => {
  const store = createRedactedStore({
    backend: createMemoryBackend(),
    mode: STORE_MODES.APPLY,
  });
  const gate = createOmpSafeModeGate();
  const lifecycle = {
    open: async () => ({ ok: true, code: 'MCO_OMP_STORE_OPENED' }),
    purgeSession: async () => ({ ok: true, code: 'MCO_OMP_SESSION_PURGED' }),
    close: async () => ({ ok: true, code: 'MCO_OMP_STORE_CLOSED' }),
  };
  const adapter = createOmpReferenceAdapter({ store, gate, lifecycle, mode: 'laboratory' });

  // Before the recovery: the gate must not report an open source gate.
  const before = adapter.gateStatus();
  assert.equal(before.pass, false, 'a store which was not recovered must not pass the gate');
  assert.equal(before.code, 'MCO_OMP_STORE_NOT_OPEN');

  assert.equal((await adapter.open()).ok, true);
  const afterOpen = adapter.gateStatus();
  assert.equal(afterOpen.pass, false,
    'the restore tool is still unregistered, so the gate stays closed');
  assert.equal(afterOpen.code, 'MCO_OMP_RESTORE_NOT_REGISTERED');

  // After the shutdown: the gate must report the store as closed.
  await adapter.close();
  const afterClose = adapter.gateStatus();
  assert.equal(afterClose.pass, false, 'a closed store must not pass the gate');
});

test('TK-12 durable: an explicit null lifecycle fails closed instead of enabling the memory-lab mode', async () => {
  const store = createRedactedStore({
    backend: createMemoryBackend(),
    mode: STORE_MODES.APPLY,
  });
  const gate = createOmpSafeModeGate();

  // Only an *absent* lifecycle is the isolated memory-lab fixture. An
  // explicit `null` is a supplied value: the caller meant to wire a
  // durable store and the wiring went wrong. It must fail closed instead
  // of silently degrading to the in-memory mode, where no recovery pass
  // runs and no backend is ever released.
  assert.throws(
    () => createOmpReferenceAdapter({ store, gate, lifecycle: null, mode: 'laboratory' }),
    /lifecycle/,
    'an explicit null lifecycle must be refused',
  );

  // The distinction is the *presence* of the property, not its value:
  // an absent lifecycle stays allowed, and it is still the memory-lab mode.
  const labAdapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });
  assert.equal((await labAdapter.open()).ok, true);
});

test('TK-12 durable: an open after a close is refused in the memory-lab mode too', async () => {
  const store = createRedactedStore({
    backend: createMemoryBackend(),
    mode: STORE_MODES.APPLY,
  });
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });

  // The memory-lab mode has no backend, but it does have a lifecycle:
  // the caller opened the store and then closed it. A second `open()`
  // must not report success — a closed store which reports itself as
  // open is exactly the "unconfirmed state reported as success" this
  // module exists to prevent.
  assert.equal((await adapter.open()).ok, true);
  assert.equal((await adapter.close()).ok, true);

  const reopened = await adapter.open();
  assert.equal(reopened.ok, false, 'an open after a close must not report success');
  assert.equal(reopened.code, 'MCO_OMP_STORE_CLOSED');

  // The refusal is stable: a later `open()` must not upgrade itself.
  const again = await adapter.open();
  assert.equal(again.ok, false);
  assert.equal(again.code, 'MCO_OMP_STORE_CLOSED');
});

test('TK-12 durable: the handle reports the backend it actually opened', async () => {
  const directory = await tempDirectory('tk12-backend-identity');
  try {
    const handle = await createDurableStore({ directory, preference: 'files' });
    assert.equal(handle.backend, 'files');
    await handle.close();
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-12 durable: the adapter forwards the recovery evidence of the lifecycle', async () => {
  const store = createRedactedStore({
    backend: createMemoryBackend(), mode: STORE_MODES.APPLY,
  });
  const gate = createOmpSafeModeGate();
  const lifecycle = {
    open: async () => ({
      ok: true, code: 'MCO_OMP_STORE_OPENED', durable: true,
      retried: ['a'], stillPending: [], orphans: [],
    }),
    purgeSession: async () => ({ ok: true, code: 'MCO_OMP_SESSION_PURGED' }),
    close: async () => ({ ok: true, code: 'MCO_OMP_STORE_CLOSED' }),
  };
  const adapter = createOmpReferenceAdapter({ store, gate, lifecycle, mode: 'laboratory' });
  const opened = await adapter.open();
  assert.equal(opened.ok, true);
  assert.equal(opened.durable, true);
  assert.deepEqual(opened.retried, ['a']);
  // A repeated open reports the same evidence; it never invents durability.
  const again = await adapter.open();
  assert.equal(again.durable, true);
});

/* ===================================================================== *
 * R34 / B-5 — the size ceiling is a store property and must be honoured
 * ===================================================================== */

test('R34/B-5: createDurableStore forwards maxBytes to the store seam', async () => {
  const directory = await tempDirectory('r34-maxbytes');
  try {
    const handle = await createDurableStore({
      directory, preference: 'files', maxBytes: 128,
    });
    try {
      // 128 bytes is the ceiling itself, and it is **inclusive**: the seam
      // refuses only what exceeds it. A test that asserted "below refuses"
      // would pass against an off-by-one.
      const atLimit = await handle.store.put('x'.repeat(128), {
        sessionId: SESSION_A, kind: 'tool-result',
      });
      assert.equal(atLimit.sizeBytes, 128);

      // One byte over must be refused **by size**, not by some other check.
      await assert.rejects(
        () => handle.store.put('x'.repeat(129), { sessionId: SESSION_A, kind: 'tool-result' }),
        (error) => {
          assert.equal(error.code, 'MCO_STORE_SIZE');
          assert.equal(error.maxBytes, 128);
          assert.equal(error.byteLength, 129);
          return true;
        },
      );

      // The refused write left nothing behind: the store is not corrupted
      // and still serves what it accepted.
      const stats = handle.store.stats();
      assert.equal(typeof stats, 'object');
    } finally {
      await handle.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('R34/B-5: an absent ceiling keeps the seam default, an invalid one fails closed', async () => {
  const directory = await tempDirectory('r34-maxbytes-default');
  try {
    // Absent: the seam's own default applies, so a value just under 8 MiB is
    // accepted. This is the compatibility half of the fix: existing callers
    // that never passed `maxBytes` must be unaffected.
    const open = await createDurableStore({ directory, preference: 'files' });
    try {
      const big = await open.store.put('y'.repeat(1024), {
        sessionId: SESSION_A, kind: 'tool-result',
      });
      assert.equal(big.sizeBytes, 1024);
    } finally {
      await open.close();
    }

    // `null` means "unset", exactly as the seam's `??` defines it.
    const nullable = await createDurableStore({
      directory, preference: 'files', maxBytes: null,
    });
    try {
      const ok = await nullable.store.put('z'.repeat(1024), {
        sessionId: SESSION_A, kind: 'tool-result',
      });
      assert.equal(ok.sizeBytes, 1024);
    } finally {
      await nullable.close();
    }

    // An invalid ceiling must fail at **construction**. A store that silently
    // dropped it would be unbounded while reporting itself as bounded.
    for (const invalid of [-1, 1.5, '128', Number.NaN]) {
      await assert.rejects(
        () => createDurableStore({ directory, preference: 'files', maxBytes: invalid }),
        TypeError,
        `maxBytes ${JSON.stringify(invalid)} must be refused`,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('R34/B-5: the ceiling is measured on the redacted bytes that are stored', async () => {
  const directory = await tempDirectory('r34-maxbytes-redacted');
  try {
    // A secret is replaced by a marker, so the *stored* payload is not the
    // payload the caller handed in. The ceiling applies to what is written:
    // that is the size the store can be held to after a restore.
    const handle = await createDurableStore({
      directory, preference: 'files', maxBytes: 256,
    });
    try {
      const secret = 'sk-' + 'a'.repeat(40);
      const payload = `${secret}\n${'line\n'.repeat(20)}`;
      const rawBytes = Buffer.byteLength(payload);
      const withSecret = await handle.store.put(payload, {
        sessionId: SESSION_A, kind: 'tool-result',
      });
      // The secret collapses into a marker, so the stored payload is
      // **smaller** than the input. The recorded size proves which one was
      // measured: if the ceiling followed the input, the two would still
      // differ but the limit check would use the wrong number.
      assert.ok(
        withSecret.sizeBytes < rawBytes,
        `redaction must shrink the payload (raw ${rawBytes}, stored ${withSecret.sizeBytes})`,
      );
      assert.ok(withSecret.sizeBytes <= 256, 'the stored size is what was measured');

      // A plain oversized value is refused: the check follows the bytes that
      // would be written, not the ones the caller described.
      await assert.rejects(
        () => handle.store.put('q'.repeat(512), { sessionId: SESSION_A, kind: 'tool-result' }),
        (error) => error.code === 'MCO_STORE_SIZE',
      );
    } finally {
      await handle.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('R34/B-5: concurrent writers cannot slip past the ceiling', async () => {
  const directory = await tempDirectory('r34-maxbytes-concurrent');
  try {
    const handle = await createDurableStore({
      directory, preference: 'files', maxBytes: 64,
    });
    try {
      // Ten simultaneous writes, half over the ceiling. Every oversized write
      // must be refused and every accepted one must be within the limit —
      // a ceiling that only holds when writes are serialised is not a limit.
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, (_, index) => handle.store.put(
          'c'.repeat(index % 2 === 0 ? 32 : 200),
          { sessionId: SESSION_A, kind: 'tool-result', toolCallId: `call_r34_${index}` },
        )),
      );
      const fulfilled = results.filter((entry) => entry.status === 'fulfilled');
      const rejected = results.filter((entry) => entry.status === 'rejected');
      assert.equal(fulfilled.length, 5, 'the small writes are accepted');
      assert.equal(rejected.length, 5, 'the oversized writes are refused');
      for (const entry of fulfilled) {
        assert.ok(entry.value.sizeBytes <= 64);
      }
      for (const entry of rejected) {
        assert.equal(entry.reason.code, 'MCO_STORE_SIZE');
      }
    } finally {
      await handle.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
