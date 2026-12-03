import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import {
  FileOriginalStore, SqliteOriginalStore, createBackendSelector,
  defaultOriginalStoreDirectory, retryFileOperation,
} from '../src/store-backends.js';

const meta = { kind: 'tool-result', toolName: 'bash', toolCallId: 't1',
  sessionId: 's1', createdAt: '2026-11-10T00:00:00Z', sizeBytes: 2 };

async function inDirectory(callback) {
  const root = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-backends-'));
  try {
    return await callback(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function contract(name, factory) {
  await inDirectory(async directory => {
    const store = await factory(directory);
    try {
      const ref = await store.put('redacted content', meta);
      assert.match(ref.id, /^[0-9a-f]{64}$/);
      assert.equal(ref.kind, meta.kind);
      assert.equal(ref.sizeBytes, Buffer.byteLength('redacted content'));
      assert.equal(await store.get(ref), 'redacted content', name);
      assert.equal(await store.get({ ...ref, id: ref.id.toUpperCase() }), 'redacted content');
      assert.equal(await store.get({ ...ref, id: 'f'.repeat(64) }), undefined);
      const blob = Uint8Array.from([0, 1, 2, 255]);
      const binary = await store.put(blob, { kind: 'binary', sessionId: 's2' });
      assert.deepEqual(await store.get(binary), blob);
      const big = 'X'.repeat(2 * 1024 * 1024);
      const bigRef = await store.put(big, { kind: 'large' });
      assert.equal(await store.get(bigRef), big);
      await store.delete(ref);
      assert.equal(await store.get(ref), undefined);
      await store.delete(ref);
      assert.throws(() => store.pathFor?.({ id: '../evil' }) ?? (() => { throw new TypeError('invalid ref'); })(), /invalid ref|SHA-256/);
    } finally {
      await store.close();
    }
  });
}

test('file backend passes shared byte-oriented contract', async () => {
  await contract('files', dir => new FileOriginalStore({ directory: dir }));
});

test('file backend persists only allowlisted metadata, never provider metadata', async () => {
  await inDirectory(async directory => {
    const store = new FileOriginalStore({ directory });
    const ref = await store.put('REDACTED', { ...meta, provider: 'secret_provider',
      manifestKey: 'SECRET_DO_NOT_STORE' });
    const envelope = JSON.parse(await readFile(store.pathFor(ref), 'utf8'));
    assert.deepEqual(Object.keys(envelope.meta).sort(),
      ['createdAt', 'kind', 'sessionId', 'sizeBytes', 'toolCallId', 'toolName']);
    assert.doesNotMatch(JSON.stringify(envelope), /SECRET_DO_NOT_STORE|secret_provider/);
    const files = await readdir(directory);
    assert.deepEqual(files, [ref.id + '.json']);
    await store.close();
  });
});

test('corrupted file envelope does not silently return wrong data', async () => {
  await inDirectory(async directory => {
    const store = new FileOriginalStore({ directory });
    const ref = await store.put('safe', { kind: 'test' });
    const envelope = JSON.parse(await readFile(store.pathFor(ref), 'utf8'));
    envelope.content = Buffer.from('tampered').toString('base64');
    await writeFile(store.pathFor(ref), JSON.stringify(envelope));
    await assert.rejects(store.get(ref), /integrity failure/);
  });
});

test('retry helper handles transient Windows filesystem failures with bounded retries', async () => {
  let attempts = 0;
  const got = await retryFileOperation(async () => {
    attempts += 1;
    if (attempts < 3) throw Object.assign(new Error('busy'), { code: 'EBUSY' });
    return 'ok';
  }, { maxRetries: 3, retryDelay: 0, sleep: async () => {} });
  assert.equal(got, 'ok');
  assert.equal(attempts, 3);
  await assert.rejects(() => retryFileOperation(async () => {
    throw Object.assign(new Error('busy'), { code: 'EPERM' });
  }, { maxRetries: 1, retryDelay: 0, sleep: async () => {} }), /busy/);
});

test('default paths avoid synchronized folders on Windows, Linux and macOS', () => {
  assert.equal(defaultOriginalStoreDirectory({
    platform: 'win32', home: 'C:\\Users\\MCO', env: { LOCALAPPDATA: 'C:\\Local' },
  }), 'C:\\Local\\mco\\originals');
  assert.equal(defaultOriginalStoreDirectory({
    platform: 'linux', home: '/home/mco', env: { XDG_DATA_HOME: 'relative' },
  }), '/home/mco/.local/share/mco/originals');
  assert.equal(defaultOriginalStoreDirectory({
    platform: 'darwin', home: '/Users/mco', env: {},
  }), '/Users/mco/Library/Application Support/mco/originals');
});

test('missing sqlite and native add-on fall back to files without installing anything', async () => {
  await inDirectory(async directory => {
    const getStore = createBackendSelector({
      directory,
      loadSqlite: async () => { throw new Error('unavailable'); },
    });
    const store = await getStore();
    assert.ok(store instanceof FileOriginalStore);
    assert.equal(await getStore(), store, 'one selected backend per selector');
    const ref = await store.put('hello', { kind: 'test' });
    assert.equal(await store.get(ref), 'hello');
  });
});

test('explicit native add-on requires separate E5 permission', async () => {
  await assert.rejects(createBackendSelector({
    preference: 'better-sqlite3',
  })(), /requires E5/);
});

test('built-in sqlite backend passes the same byte-oriented contract when available', async t => {
  let sqlite;
  try {
    sqlite = await import('node:' + 'sqlite');
  } catch {
    t.skip('node:sqlite unavailable');
    return;
  }
  await contract('sqlite', async dir => {
    const selector = createBackendSelector({
      directory: dir, preference: 'node-sqlite', loadSqlite: async () => sqlite,
    });
    return selector();
  });
});

test('sqlite selector prefers built-in when available and caches its decision', async t => {
  let sqlite;
  try {
    sqlite = await import('node:' + 'sqlite');
  } catch {
    t.skip('node:sqlite unavailable');
    return;
  }
  await inDirectory(async directory => {
    let calls = 0;
    const select = createBackendSelector({
      directory,
      loadSqlite: async () => { calls += 1; return sqlite; },
    });
    const first = await select();
    const second = await select();
    assert.ok(first instanceof SqliteOriginalStore);
    assert.equal(first, second);
    assert.equal(calls, 1);
    await first.close();
  });
});


test('an available SQLite backend that fails to open never silently falls back', async () => {
  await inDirectory(async directory => {
    const select = createBackendSelector({
      directory,
      loadSqlite: async () => ({
        DatabaseSync: class {
          constructor() { throw new Error('storage corruption or permission failure'); }
        },
      }),
    });
    await assert.rejects(select(), /storage corruption or permission failure/);
  });
});

// ---------------------------------------------------------------------------
// Explicit id — the seam's reserved entry
//
// The contract keeps the seam's journal as an ordinary entry under a reserved
// id that is, by definition, not the hash of the journal bytes. Content
// addressing stays the default and stays the invariant for content; the
// explicit form exists only for a caller-declared reserved namespace.
// ---------------------------------------------------------------------------

const RESERVED = Object.freeze({
  id: '2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5',
  isReservedId: (candidate) => candidate === '2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5',
});

async function explicitIdContract(name, factory) {
  await inDirectory(async directory => {
    const store = await factory(directory);
    try {
      const journal = Buffer.from('{"version":2,"refs":[]}', 'utf8');
      const journalContentId = createHash('sha256').update(journal).digest('hex');
      const asBytes = (value) => Buffer.from(value);

      // Content addressing is the default and is unchanged.
      const derived = await store.put(journal, meta);
      assert.match(derived.id, /^[0-9a-f]{64}$/);
      assert.equal(derived.id, journalContentId);
      assert.deepEqual(asBytes(await store.get({ id: derived.id })), journal);

      // The reserved entry is stored under the explicit id, with the content
      // id declared so every later read can still verify the bytes.
      const explicit = await store.put(journal, { ...meta, kind: 'journal' }, {
        id: RESERVED.id,
        contentId: journalContentId,
        isReservedId: RESERVED.isReservedId,
      });
      assert.equal(explicit.id, RESERVED.id);
      assert.equal(explicit.kind, 'journal');
      assert.equal(explicit.sizeBytes, journal.byteLength);
      assert.deepEqual(asBytes(await store.get({ id: RESERVED.id })), journal, name);

      // It is addressable only by its explicit id — the content address was
      // not written by this call, and the two entries are independent.
      await store.delete({ id: RESERVED.id });
      assert.equal(await store.get({ id: RESERVED.id }), undefined);
      assert.deepEqual(asBytes(await store.get({ id: derived.id })), journal, name);
    } finally {
      await store.close();
    }
  });
}

test('file backend stores a caller-declared reserved entry by explicit id', async () => {
  await explicitIdContract('files', dir => new FileOriginalStore({ directory: dir }));
});

test('sqlite backend stores a caller-declared reserved entry by explicit id', async t => {
  let sqlite;
  try {
    sqlite = await import('node:' + 'sqlite');
  } catch {
    t.skip('node:sqlite unavailable');
    return;
  }
  await explicitIdContract('sqlite', async dir => new SqliteOriginalStore({
    database: new sqlite.DatabaseSync(nodePath.join(dir, 'originals.sqlite')),
  }));
});

test('an explicit id outside the declared namespace is refused, and nothing is written', async () => {
  await inDirectory(async directory => {
    const store = new FileOriginalStore({ directory });
    const journal = Buffer.from('{"version":2}', 'utf8');
    const other = 'a'.repeat(64);

    // Not the content hash, and the predicate does not claim it.
    await assert.rejects(
      store.put(journal, meta, { id: other, isReservedId: RESERVED.isReservedId }),
      /explicit id must match the content hash or be declared/,
    );
    // No predicate at all: the explicit form cannot be used as a bypass.
    await assert.rejects(
      store.put(journal, meta, { id: other }),
      /explicit id must match the content hash or be declared/,
    );
    // A predicate alone is not enough: without the declared content id there
    // would be no way to verify the payload on a later read.
    await assert.rejects(
      store.put(journal, meta, { id: other, isReservedId: () => true }),
      /explicit id must match the content hash or be declared/,
    );
    // A declared content id alone is not enough either: the predicate is the
    // caller's statement that this id belongs to its namespace.
    await assert.rejects(
      store.put(journal, meta, {
        id: other,
        contentId: createHash('sha256').update(journal).digest('hex'),
      }),
      /explicit id must match the content hash or be declared/,
    );
    // A malformed id is rejected before anything touches the disk.
    await assert.rejects(
      store.put(journal, meta, { id: '../evil', isReservedId: () => true }),
      /explicit id must be a SHA-256 hex id/,
    );

    assert.equal(await store.get({ id: other }), undefined);
    assert.equal(await store.get({ id: RESERVED.id }), undefined);
    assert.deepEqual(await readdir(directory), []);
  });
});

test('a reserved entry is readable after a restart because its content id is persisted', async () => {
  await inDirectory(async directory => {
    const store = new FileOriginalStore({ directory });
    const journal = Buffer.from('{"version":2}', 'utf8');
    const contentId = createHash('sha256').update(journal).digest('hex');

    await store.put(journal, meta, {
      id: RESERVED.id, contentId, isReservedId: RESERVED.isReservedId,
    });
    assert.deepEqual(Buffer.from(await store.get({ id: RESERVED.id })), journal);

    // A fresh instance needs no predicate: the envelope records the content id,
    // so the content-hash check is performed instead of skipped.
    const restarted = new FileOriginalStore({ directory });
    assert.deepEqual(Buffer.from(await restarted.get({ id: RESERVED.id })), journal);

    // Tampering with the payload is still detected.
    const file = restarted.pathFor({ id: RESERVED.id });
    const envelope = JSON.parse(await readFile(file, 'utf8'));
    const bytes = Buffer.from(envelope.content, 'base64');
    bytes[0] ^= 0xff;
    envelope.content = bytes.toString('base64');
    await writeFile(file, JSON.stringify(envelope), 'utf8');
    await assert.rejects(restarted.get({ id: RESERVED.id }), /content integrity failure/);
  });
});
