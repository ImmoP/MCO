/**
 * Conformance suite for the **binding backend contract** (`src/store/contract.js`).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` ("all three backends must pass the
 * same contract test set"), `§5.8` (fail-closed deletion), `§13` NF-13;
 * `docs/development/tk-05-backend-contract.md`.
 *
 * One table-driven suite runs against
 *   (a) the in-memory test double of the seam,
 *   (b) `FileOriginalStore` (TK-03) wrapped by the adapter,
 *   (c) `SqliteOriginalStore` (TK-03) wrapped by the adapter,
 * plus a fourth, separately labelled branch: a `FileOriginalStore` + adapter
 * **without** the explicit-id capability, so the fail-closed path is exercised
 * against a real backend and not only against a double.
 *
 * **The assertions are behavioural.** No test reads the backends' internals, no
 * test asserts on their wording, no test inspects an on-disk envelope or a
 * database row: a backend that satisfies the contract may store the bytes any
 * way it likes. What is asserted is what the contract promises — the bytes that
 * come back, the absence signal, whether an error is visible, and which id an
 * entry is addressable under.
 *
 * **The prose cannot drift.** Every requirement id in
 * `BACKEND_CONTRACT_REQUIREMENTS` is registered by the test that covers it, and
 * the last test asserts that the registered set equals the exported keys. A new
 * requirement without a test fails the suite; a deleted test without a deleted
 * requirement fails it too.
 *
 * **The reserved id needs a declared capability.** The journal is an ordinary
 * entry under `STORE_JOURNAL_ID`, which is by definition not the hash of the
 * journal bytes, so a purely content-addressed backend cannot address it. TK-03
 * gained an optional explicit-id form (`docs/development/tk-05-backend-contract.md
 * §5a`), and the adapter declares that capability rather than sniffing it. The
 * suite runs the journal round-trip on all three backends **and** pins the
 * refusal on a backend without the capability, so neither behaviour can change
 * silently.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdtemp, rm } from 'node:fs/promises';

import {
  assertStoreBackend,
  BACKEND_CONTRACT_REQUIREMENTS,
  JOURNAL_CONTRACT,
  STORE_BACKEND_METHODS,
  STORE_BACKEND_OPTIONAL_METHODS,
  STORE_CONTRACT_CODES,
  STORE_JOURNAL_ID,
  StoreContractError,
} from '../src/store/contract.js';
import {
  createTk03BackendAdapter,
  TK03_ADAPTER_CODES,
} from '../src/store/backends/tk03.js';
import { createMemoryBackend, deriveStoreId } from '../src/store/index.js';
import { FileOriginalStore, SqliteOriginalStore } from '../src/store-backends.js';

const encoder = new TextEncoder();

/** The metadata shape the seam hands to a backend. */
const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call-1',
  sessionId: 'session-a',
  createdAt: '2026-11-10T00:00:00.000Z',
  sizeBytes: 12,
});

// ---------------------------------------------------------------------------
// Requirement coverage — registered at definition time, not at run time
// ---------------------------------------------------------------------------

/** @type {Set<string>} */
const covered = new Set();

/**
 * Registers the requirement ids a test covers. Unknown ids are rejected here so
 * a typo cannot silently leave a requirement uncovered.
 *
 * @param {string[]} ids
 */
function cover(ids) {
  for (const id of ids) {
    assert.ok(
      Object.hasOwn(BACKEND_CONTRACT_REQUIREMENTS, id),
      `unknown contract requirement id: ${id}`,
    );
    covered.add(id);
  }
}

/**
 * Declares a top-level test that covers the given requirements.
 *
 * @param {string} name
 * @param {string[]} ids
 * @param {() => Promise<void>} body
 */
function contractTest(name, ids, body) {
  cover(ids);
  test(name, body);
}

// ---------------------------------------------------------------------------
// The three backends under test
// ---------------------------------------------------------------------------

/**
 * @typedef {object} BackendSpec
 * @property {string} label
 * @property {boolean} [needsSqlite]
 * @property {(directory: string, sqlite: any) => { backend: object, close: () => Promise<void> }} open
 * @property {'reserved-id' | 'content-addressed'} journal how this backend
 *   responds to a write under the reserved journal id: it either stores the
 *   entry (`reserved-id`) or refuses it (`content-addressed`, a backend with
 *   no explicit-id capability).
 * @property {boolean} [adapter] whether `backend` is the TK-03 adapter, i.e.
 *   whether an id is enforced at all. The in-memory double stores whatever id
 *   it is given; id enforcement is the adapter's, not the contract's.
 */

/** @type {BackendSpec[]} */
const BACKEND_SPECS = [
  {
    label: 'in-memory test double',
    open: () => ({
      backend: assertStoreBackend(createMemoryBackend()),
      close: async () => {},
    }),
    journal: 'reserved-id',
    adapter: false,
  },
  {
    label: 'FileOriginalStore through the adapter',
    open: (directory) => {
      const store = new FileOriginalStore({
        directory,
        isReservedId: (id) => id === STORE_JOURNAL_ID,
      });
      return {
        backend: createTk03BackendAdapter(store, { supportsExplicitId: true }),
        close: () => store.close(),
      };
    },
    journal: 'reserved-id',
    adapter: true,
  },
  {
    label: 'SqliteOriginalStore through the adapter',
    needsSqlite: true,
    open: (directory, sqlite) => {
      const store = new SqliteOriginalStore({
        database: new sqlite.DatabaseSync(nodePath.join(directory, 'originals.sqlite')),
        isReservedId: (id) => id === STORE_JOURNAL_ID,
      });
      return {
        backend: createTk03BackendAdapter(store, { supportsExplicitId: true }),
        close: () => store.close(),
      };
    },
    journal: 'reserved-id',
    adapter: true,
  },
];

/**
 * A backend without the explicit-id capability ("a legacy-shaped double"):
 * content addressing only. The adapter must refuse a non-content id against
 * it rather than pretend.
 *
 * @type {BackendSpec}
 */
const CONTENT_ADDRESSED_SPEC = {
  label: 'content-addressed backend without the explicit-id capability',
  open: (directory) => {
    const store = new FileOriginalStore({ directory });
    return {
      backend: createTk03BackendAdapter(store),
      close: () => store.close(),
    };
  },
  journal: 'content-addressed',
  adapter: true,
};

/**
 * Runs `body` against the given backends (all three by default), as one
 * subtest each so an absent `node:sqlite` skips only that branch.
 *
 * @param {import('node:test').TestContext} t
 * @param {(backend: object, spec: BackendSpec) => Promise<void>} body
 * @param {BackendSpec[]} [specs]
 */
async function forEachBackend(t, body, specs = BACKEND_SPECS) {
  for (const spec of specs) {
    await t.test(spec.label, async (subtest) => {
      let sqlite;
      if (spec.needsSqlite) {
        try {
          sqlite = await import('node:' + 'sqlite');
        } catch {
          subtest.skip('node:sqlite unavailable');
          return;
        }
      }
      const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-contract-'));
      const opened = spec.open(directory, sqlite);
      try {
        await body(opened.backend, spec);
      } finally {
        await opened.close();
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
}

/** Writes bytes under their derived id — the contract's normal path. */
async function put(backend, bytes, meta = META) {
  const id = deriveStoreId(bytes);
  await backend.write({ id, bytes, meta });
  return id;
}

// ---------------------------------------------------------------------------
// Required and optional surface
// ---------------------------------------------------------------------------

contractTest('the contract exposes three required methods and two optional ones', [
  'no-storage-type',
  'required-method-write',
  'required-method-read',
  'required-method-remove',
], async () => {
  assert.deepEqual([...STORE_BACKEND_METHODS], ['write', 'read', 'remove']);
  assert.deepEqual([...STORE_BACKEND_OPTIONAL_METHODS], ['has', 'list']);
  assert.ok(Object.isFrozen(STORE_BACKEND_METHODS));
  assert.ok(Object.isFrozen(STORE_BACKEND_OPTIONAL_METHODS));
});

contractTest('the contract surface names no storage type', ['no-storage-type'], async () => {
  // Only the runtime surface is inspected — export names, the documented
  // journal rule and the messages a caller can ever see. A comment may explain
  // why a storage module is *not* imported; that is prose, not a surface.
  const surfaces = [
    ...Object.keys(BACKEND_CONTRACT_REQUIREMENTS),
    ...Object.values(BACKEND_CONTRACT_REQUIREMENTS),
    JOURNAL_CONTRACT.domain,
    JOURNAL_CONTRACT.id,
    JOURNAL_CONTRACT.rule,
    JOURNAL_CONTRACT.rationale,
  ];

  for (const bad of [null, {}, { write() {}, read() {} }, { write: 1, read() {}, remove() {} }]) {
    try {
      assertStoreBackend(bad);
    } catch (error) {
      surfaces.push(error.message, error.code);
    }
  }
  assert.ok(surfaces.length > 0);

  for (const text of surfaces) {
    const lower = text.toLowerCase();
    for (const forbidden of ['sqlite', 'database', 'node:fs', 'filesystem', 'better-']) {
      assert.equal(
        lower.includes(forbidden),
        false,
        `the contract surface must name no storage type (${forbidden})`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// assertStoreBackend — synchronous, typed, content-free
// ---------------------------------------------------------------------------

contractTest('assertStoreBackend accepts a complete backend and returns it unchanged', [
  'contract-assertion',
], () => {
  const backend = { write() {}, read() {}, remove() {} };
  assert.equal(assertStoreBackend(backend), backend);
  const withOptionals = {
    write() {}, read() {}, remove() {}, has() {}, list() {},
  };
  assert.equal(assertStoreBackend(withOptionals), withOptionals);
});

contractTest('assertStoreBackend rejects every malformed shape with its documented code', [
  'backend-object',
  'contract-assertion',
], () => {
  const reject = (candidate, code, method) => {
    let caught;
    try {
      assertStoreBackend(candidate);
    } catch (error) {
      caught = error;
    }
    assert.ok(caught instanceof StoreContractError, 'a StoreContractError must be thrown');
    assert.equal(caught.code, code);
    if (method !== undefined) assert.equal(caught.method, method);
    // Content-free: a fixed sentence, and the stringified error carries no value.
    assert.equal(typeof caught.message, 'string');
    assert.equal(caught.message.length > 0, true);
    assert.equal(/[0-9a-f]{64}/.test(caught.message), false);
    return caught;
  };

  reject(null, STORE_CONTRACT_CODES.BACKEND_OBJECT);
  reject(undefined, STORE_CONTRACT_CODES.BACKEND_OBJECT);
  reject('backend', STORE_CONTRACT_CODES.BACKEND_OBJECT);
  reject(42, STORE_CONTRACT_CODES.BACKEND_OBJECT);

  for (const missing of STORE_BACKEND_METHODS) {
    const candidate = { write() {}, read() {}, remove() {} };
    delete candidate[missing];
    reject(candidate, STORE_CONTRACT_CODES.METHOD_MISSING, missing);
  }

  for (const broken of STORE_BACKEND_METHODS) {
    const candidate = { write() {}, read() {}, remove() {} };
    candidate[broken] = 'not a function';
    reject(candidate, STORE_CONTRACT_CODES.METHOD_NOT_FUNCTION, broken);
  }

  for (const optional of STORE_BACKEND_OPTIONAL_METHODS) {
    const candidate = { write() {}, read() {}, remove() {} };
    candidate[optional] = 0;
    reject(candidate, STORE_CONTRACT_CODES.OPTIONAL_NOT_FUNCTION, optional);
  }
});

// ---------------------------------------------------------------------------
// Round-trip — byte identity, for text and for every byte value
// ---------------------------------------------------------------------------

contractTest('write and read round-trip UTF-8 text byte-identically', [
  'required-method-write',
  'required-method-read',
  'read-byte-identity',
], async (t) => {
  await forEachBackend(t, async (backend) => {
    const bytes = encoder.encode('Grüße aus München — 日本語 — \u{1F680}\n');
    const id = await put(backend, bytes);
    const restored = await backend.read(id);
    assert.ok(restored instanceof Uint8Array);
    assert.deepEqual(restored, bytes);
  });
});

contractTest('write and read round-trip all 256 byte values', [
  'read-byte-identity',
], async (t) => {
  await forEachBackend(t, async (backend) => {
    const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
    const id = await put(backend, bytes);
    const restored = await backend.read(id);
    assert.ok(restored instanceof Uint8Array);
    assert.deepEqual(restored, bytes);
    // Byte-identity, not "equivalent text": the buffer is compared as bytes.
    assert.equal(Buffer.compare(Buffer.from(restored), Buffer.from(bytes)), 0);
  });
});

contractTest('write and read round-trip content that is not valid UTF-8', [
  'read-byte-identity',
], async (t) => {
  await forEachBackend(t, async (backend) => {
    const bytes = Uint8Array.from([0xff, 0xfe, 0x00, 0x80, 0xc3, 0x28, 0xf0, 0x9f]);
    const id = await put(backend, bytes);
    assert.deepEqual(await backend.read(id), bytes);
  });
});

// ---------------------------------------------------------------------------
// Absence and removal
// ---------------------------------------------------------------------------

contractTest('read of an unknown id returns undefined and nothing else', [
  'read-absent-undefined',
], async (t) => {
  await forEachBackend(t, async (backend) => {
    assert.equal(await backend.read('f'.repeat(64)), undefined);
    // The absence signal is exactly `undefined`: an empty buffer is *content*,
    // not a miss, and a falsy check would conflate the two.
    const empty = await put(backend, new Uint8Array(0));
    const restored = await backend.read(empty);
    assert.ok(restored instanceof Uint8Array);
    assert.equal(restored.byteLength, 0);
    assert.notEqual(restored, undefined);
  });
});

contractTest('remove of an unknown id is a no-op', ['remove-idempotent'], async (t) => {
  await forEachBackend(t, async (backend) => {
    await backend.remove('e'.repeat(64));
    await backend.remove('e'.repeat(64));
    assert.equal(await backend.read('e'.repeat(64)), undefined);
  });
});

contractTest('remove makes read return undefined, and repeat removal stays a no-op', [
  'required-method-remove',
  'remove-makes-read-absent',
], async (t) => {
  await forEachBackend(t, async (backend) => {
    const bytes = encoder.encode('content that will be removed');
    const id = await put(backend, bytes);
    assert.deepEqual(await backend.read(id), bytes);

    await backend.remove(id);
    assert.equal(await backend.read(id), undefined);

    await backend.remove(id);
    assert.equal(await backend.read(id), undefined);
    assert.equal(await backend.read('d'.repeat(64)), undefined);
  });
});

// ---------------------------------------------------------------------------
// Errors are visible — the seam must stay fail-closed
// ---------------------------------------------------------------------------

/** A legacy backend whose methods can be made to fail. */
function failingLegacy() {
  const calls = { put: 0, get: 0, delete: 0, close: 0 };
  const failure = () => Object.assign(new Error('backend refused'), { code: 'EIO' });
  return {
    calls,
    fail: { put: false, get: false, delete: false },
    async put() {
      calls.put += 1;
      if (this.fail.put) throw failure();
      return { id: deriveStoreId(new Uint8Array()) };
    },
    async get() {
      calls.get += 1;
      if (this.fail.get) throw failure();
      return undefined;
    },
    async delete() {
      calls.delete += 1;
      if (this.fail.delete) throw failure();
    },
    async close() {
      calls.close += 1;
    },
  };
}

contractTest('an error from write, read or remove reaches the caller unchanged', [
  'errors-visible',
], async () => {
  for (const method of ['put', 'get', 'delete']) {
    const legacy = failingLegacy();
    legacy.fail[method] = true;
    const backend = createTk03BackendAdapter(legacy);
    const call = {
      put: () => backend.write({ id: deriveStoreId(new Uint8Array()), bytes: new Uint8Array(), meta: META }),
      get: () => backend.read('a'.repeat(64)),
      delete: () => backend.remove('a'.repeat(64)),
    }[method];
    await assert.rejects(call, (error) => {
      assert.equal(error.code, 'EIO');
      return true;
    });
  }
});

contractTest('read is byte-oriented whether the backend stored text or bytes', [
  'read-byte-identity',
], async () => {
  // TK-03 keeps a `format` flag: a value written as a string comes back as a
  // string, a value written as bytes comes back as bytes. A UTF-8 text payload
  // and the byte-identical blob must therefore read back as the same bytes.
  const text = 'Grüße — 日本語';
  const asBytes = encoder.encode(text);
  const store = new Map();
  const legacy = {
    async put(content, meta) {
      const bytes = typeof content === 'string' ? encoder.encode(content) : Uint8Array.from(content);
      const id = deriveStoreId(bytes);
      store.set(id, { bytes, asText: typeof content === 'string' });
      return { id, kind: meta.kind, sizeBytes: bytes.byteLength };
    },
    async get(ref) {
      const entry = store.get(ref.id);
      if (!entry) return undefined;
      return entry.asText ? new TextDecoder().decode(entry.bytes) : entry.bytes;
    },
    async delete(ref) {
      store.delete(ref.id);
    },
  };
  const backend = createTk03BackendAdapter(legacy);
  const id = deriveStoreId(asBytes);

  await legacy.put(text, META);
  assert.deepEqual(await backend.read(id), asBytes);

  store.clear();
  await legacy.put(asBytes, META);
  assert.deepEqual(await backend.read(id), asBytes);
});

// ---------------------------------------------------------------------------
// The id is the address — a content-addressed backend may not re-address it
// ---------------------------------------------------------------------------

/** A legacy backend that stores under an id of its own choosing. */
function legacyReturning(returnedId) {
  const calls = { put: 0 };
  return {
    calls,
    async put() {
      calls.put += 1;
      return { id: returnedId, kind: META.kind, sizeBytes: 0 };
    },
    async get() {
      return undefined;
    },
    async delete() {},
  };
}

contractTest('write rejects a returned id that differs from the requested one', [
  'write-id-identity',
], async () => {
  const bytes = encoder.encode('payload');
  const requested = deriveStoreId(bytes);

  for (const returned of [deriveStoreId(encoder.encode('other payload')), 'A'.repeat(64)]) {
    const legacy = legacyReturning(returned);
    const backend = createTk03BackendAdapter(legacy);
    await assert.rejects(
      backend.write({ id: requested, bytes, meta: META }),
      (error) => {
        assert.ok(error instanceof StoreContractError);
        assert.equal(error.code, TK03_ADAPTER_CODES.ID_MISMATCH);
        assert.equal(error.returnedIdWellFormed, /^[0-9a-f]{64}$/.test(returned.toLowerCase()));
        // Content-free: neither id appears in the message.
        assert.equal(error.message.includes(requested), false);
        assert.equal(error.message.includes(returned), false);
        return true;
      },
    );
  }

  const malformed = legacyReturning('not-an-id');
  await assert.rejects(
    createTk03BackendAdapter(malformed).write({ id: requested, bytes, meta: META }),
    (error) => {
      assert.equal(error.code, TK03_ADAPTER_CODES.ID_MISMATCH);
      assert.equal(error.returnedIdWellFormed, false);
      assert.equal(error.message.includes('not-an-id'), false);
      return true;
    },
  );
});

contractTest('a non-content id is refused unless the caller declares a reserved namespace', [
  'write-id-identity',
  'reserved-id-namespace',
], async (t) => {
  // The id is not `sha256(bytes)`. A backend without the capability can only
  // store these bytes under another id, so the adapter must refuse and must
  // not leave an orphan entry behind. A backend with the capability may store
  // exactly one such id — the reserved journal — and nothing else.
  const bytes = encoder.encode('journal payload');
  const arbitrary = 'b'.repeat(64);

  await forEachBackend(t, async (backend, spec) => {
    if (spec.journal === 'content-addressed') {
      await assert.rejects(
        backend.write({ id: STORE_JOURNAL_ID, bytes, meta: META }),
        (error) => {
          assert.equal(error.code, TK03_ADAPTER_CODES.ID_MISMATCH);
          assert.equal(error.message.includes(STORE_JOURNAL_ID), false);
          return true;
        },
      );
      // Nothing was written under the derived id either.
      assert.equal(await backend.read(deriveStoreId(bytes)), undefined);
      return;
    }

    // The reserved id is stored …
    await backend.write({ id: STORE_JOURNAL_ID, bytes, meta: META });
    assert.deepEqual(await backend.read(STORE_JOURNAL_ID), bytes);
    await backend.remove(STORE_JOURNAL_ID);

    // The memory double stores whatever id it is given: id enforcement lives
    // in the adapter, so only an adapter can be held to the namespace rule.
    if (spec.adapter !== true) return;

    // … but the namespace is exactly one id wide: any other non-content id
    // is still refused, so "reserved" cannot become a general bypass.
    await assert.rejects(
      backend.write({ id: arbitrary, bytes, meta: META }),
      (error) => {
        assert.equal(error.code, TK03_ADAPTER_CODES.ID_MISMATCH);
        assert.equal(error.message.includes(arbitrary), false);
        return true;
      },
    );
    assert.equal(await backend.read(arbitrary), undefined);
  });
});

// ---------------------------------------------------------------------------
// Metadata is restricted to the allowlist
// ---------------------------------------------------------------------------

contractTest('write passes only allowlisted metadata to the backend', ['meta-allowlist'], async () => {
  const seen = [];
  const legacy = {
    async put(_content, meta) {
      seen.push(meta);
      return { id: deriveStoreId(encoder.encode('payload')) };
    },
    async get() {
      return undefined;
    },
    async delete() {},
  };
  const backend = createTk03BackendAdapter(legacy);
  const bytes = encoder.encode('payload');

  await backend.write({
    id: deriveStoreId(bytes),
    bytes,
    meta: {
      ...META,
      provider: 'openai',
      model: 'gpt-x',
      costUsd: 0.42,
      apiKey: 'sk-should-not-travel',
    },
  });

  assert.equal(seen.length, 1);
  assert.deepEqual(Object.keys(seen[0]).sort(), [
    'createdAt', 'kind', 'sessionId', 'sizeBytes', 'toolCallId', 'toolName',
  ]);
  assert.equal('provider' in seen[0], false);
  assert.equal('apiKey' in seen[0], false);
});

// ---------------------------------------------------------------------------
// The journal, persisted as an ordinary entry
// ---------------------------------------------------------------------------

contractTest('the journal round-trips as an ordinary entry under its reserved id', [
  'journal-as-entry',
  'reserved-id-namespace',
], async (t) => {
  // The reserved id is the SHA-256 of a fixed domain-separation string, so it
  // is derived rather than configured and cannot collide with a content id.
  assert.match(STORE_JOURNAL_ID, /^[0-9a-f]{64}$/);
  assert.notEqual(STORE_JOURNAL_ID, deriveStoreId(encoder.encode('')));
  // The reserved id is the hash of the domain string itself, so it is derived
  // and documented rather than a constant somebody typed.
  assert.equal(STORE_JOURNAL_ID, deriveStoreId(encoder.encode(JOURNAL_CONTRACT.domain)));

  await forEachBackend(t, async (backend) => {
    const journal = encoder.encode(JSON.stringify({ version: 1, entries: ['a', 'b'], session: 'session-a' }));
    const meta = { ...META, kind: 'journal', sizeBytes: journal.byteLength };

    await backend.write({ id: STORE_JOURNAL_ID, bytes: journal, meta });
    assert.deepEqual(await backend.read(STORE_JOURNAL_ID), journal);

    // Byte-identical, not merely equivalent after a parse.
    assert.equal(
      Buffer.compare(Buffer.from(await backend.read(STORE_JOURNAL_ID)), Buffer.from(journal)),
      0,
    );

    await backend.remove(STORE_JOURNAL_ID);
    assert.equal(await backend.read(STORE_JOURNAL_ID), undefined);
  });
});

contractTest('a backend without the explicit-id capability refuses the reserved entry', [
  'journal-as-entry',
  'reserved-id-namespace',
], async (t) => {
  // The capability is declared, never sniffed: an adapter built without it
  // keeps the strict content-addressed behaviour and fails closed, so the
  // journal is never silently written under the wrong id.
  await forEachBackend(t, async (backend) => {
    const journal = encoder.encode('{"version":1}');
    await assert.rejects(
      backend.write({ id: STORE_JOURNAL_ID, bytes: journal, meta: META }),
      (error) => {
        assert.equal(error.code, TK03_ADAPTER_CODES.ID_MISMATCH);
        return true;
      },
    );
    assert.equal(await backend.read(STORE_JOURNAL_ID), undefined);
    // Content entries keep working on the very same backend.
    const id = await put(backend, journal);
    assert.deepEqual(await backend.read(id), journal);
  }, [CONTENT_ADDRESSED_SPEC]);
});

// ---------------------------------------------------------------------------
// Construction and shutdown
// ---------------------------------------------------------------------------

contractTest('the adapter validates the wrapped backend at construction time', [
  'contract-assertion',
], () => {
  const reject = (candidate, code, method) => {
    assert.throws(
      () => createTk03BackendAdapter(candidate),
      (error) => {
        assert.ok(error instanceof StoreContractError);
        assert.equal(error.code, code);
        if (method !== undefined) assert.equal(error.method, method);
        return true;
      },
    );
  };

  reject(null, TK03_ADAPTER_CODES.LEGACY_OBJECT);
  reject('legacy', TK03_ADAPTER_CODES.LEGACY_OBJECT);

  for (const missing of ['put', 'get', 'delete']) {
    const candidate = { put() {}, get() {}, delete() {} };
    delete candidate[missing];
    reject(candidate, TK03_ADAPTER_CODES.LEGACY_METHOD_MISSING, missing);
  }

  for (const broken of ['put', 'get', 'delete', 'close']) {
    const candidate = { put() {}, get() {}, delete() {}, close() {} };
    candidate[broken] = 'not a function';
    reject(candidate, TK03_ADAPTER_CODES.LEGACY_METHOD_NOT_FUNCTION, broken);
  }

  const adapter = createTk03BackendAdapter({ put() {}, get() {}, delete() {} });
  assert.equal(assertStoreBackend(adapter), adapter);
  assert.deepEqual(
    Object.keys(adapter).sort(),
    ['close', 'read', 'remove', 'write'],
  );
});

contractTest('close forwards once and is idempotent', ['close-idempotent'], async () => {
  const legacy = failingLegacy();
  const backend = createTk03BackendAdapter(legacy);
  await backend.close();
  await backend.close();
  await backend.close();
  assert.equal(legacy.calls.close, 1);

  // A custom finaliser behaves the same way.
  let finalised = 0;
  const custom = createTk03BackendAdapter(failingLegacy(), {
    close: async () => {
      finalised += 1;
    },
  });
  await custom.close();
  await custom.close();
  assert.equal(finalised, 1);
});

// ---------------------------------------------------------------------------
// One reserved id, one error class — the integration invariants
// ---------------------------------------------------------------------------

test('the reserved id has exactly one definition, and its value is fixed', async () => {
  // Two derivations of the same string would be two things to change, and a
  // change orphans every journal on disk. The exact value is spelled out so an
  // accidental edit fails here rather than at somebody's upgrade.
  assert.equal(STORE_JOURNAL_ID, '2d61ca945ef6abfb3bdf248de8717a364c395e55a589eb570ca80daaace1dca5');

  const store = await import('../src/store/index.js');
  assert.equal(store.JOURNAL_ID, STORE_JOURNAL_ID, 'journal.js must re-export, not re-derive');
  assert.equal(store.JOURNAL_DOMAIN, JOURNAL_CONTRACT.domain, 'one domain string');
  assert.equal(JOURNAL_CONTRACT.id, STORE_JOURNAL_ID);

  // Derived, not typed: the id is the hash of the domain string.
  assert.equal(STORE_JOURNAL_ID, deriveStoreId(encoder.encode(JOURNAL_CONTRACT.domain)));
});

test('there is exactly one StoreContractError class in the package', async () => {
  // Two classes of the same name make `instanceof` depend on the import path.
  // Both modules must hand out the same binding, and it must belong to the one
  // store error hierarchy.
  const errors = await import('../src/store/errors.js');
  const store = await import('../src/store/index.js');
  const pkg = await import('../src/index.js');

  assert.equal(StoreContractError, errors.StoreContractError);
  assert.equal(store.StoreContractError, errors.StoreContractError);
  assert.equal(pkg.StoreContractError, errors.StoreContractError);
  assert.ok(new StoreContractError() instanceof errors.StoreError);

  // The properties every caller relies on survive the unified constructor.
  const detailed = new StoreContractError('a fixed sentence', {
    code: 'MCO_TEST_CODE',
    method: 'write',
    field: 'id',
    returnedIdWellFormed: false,
  });
  assert.equal(detailed.code, 'MCO_TEST_CODE');
  assert.equal(detailed.method, 'write');
  assert.equal(detailed.field, 'id');
  assert.equal(detailed.returnedIdWellFormed, false);
  assert.equal(detailed.name, 'StoreContractError');

  // No details: the taxonomy code is the default, and the message is static.
  const plain = new StoreContractError();
  assert.equal(plain.code, 'MCO_STORE_CONTRACT');
  assert.equal(plain.message, 'the store backend does not satisfy the contract');
});

test('the seam validates the injected backend at construction', async () => {
  const { createOriginalStore, STORE_MODES: modes } = await import('../src/store/index.js');
  const noop = () => {};

  // A malformed adapted backend must not reach the seam. Apply mode is the
  // case that matters; analyse mode is checked too, because the check is free.
  for (const mode of [modes.ANALYZE, modes.APPLY]) {
    assert.throws(
      () => createOriginalStore({
        backend: { write() {} },
        mode,
        redactor: noop,
        sanitizeMeta: noop,
      }),
      (error) => {
        assert.equal(error.name, 'StoreContractError');
        assert.equal(error.method, 'read');
        return true;
      },
    );
  }

  // A conforming adapted backend constructs.
  const store = new FileOriginalStore({ directory: await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-seam-')) });
  try {
    const backend = createTk03BackendAdapter(store, { supportsExplicitId: true });
    assert.doesNotThrow(() => createOriginalStore({
      backend,
      mode: modes.APPLY,
      redactor: noop,
      sanitizeMeta: noop,
    }));
  } finally {
    await store.close();
    await rm(store.directory, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// The prose and the tests cannot drift
// ---------------------------------------------------------------------------

test('every documented contract requirement is covered by a test', () => {
  assert.deepEqual(
    [...covered].sort(),
    Object.keys(BACKEND_CONTRACT_REQUIREMENTS).sort(),
    'BACKEND_CONTRACT_REQUIREMENTS and the tests have drifted apart',
  );
});
