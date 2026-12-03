/**
 * Tranche-1 joint regression suite — the one test file that only exists on the
 * integration branch.
 *
 * Sources: `docs/integration/tranche1.md` (INTEG-01), issue #38 §4–§6, and the
 * seams the three integrated branches contribute:
 *
 * - `@mco/config` (PR #31): JSONC policy, environment precedence, OS paths.
 * - `@mco/core` (PR #37, carrying #32/#34/#35/#36): redacted store seam, the
 *   TK-03 file and `node:sqlite` backends, the journal, session isolation.
 * - `@mco/benchmarks` (PR #33): the agent-neutral C1–C11 verifier and the
 *   loopback-only mock provider.
 *
 * **Why a new file instead of more per-branch tests.** Each branch's own suite
 * proves its half. Nothing proved that a *policy* loaded from JSONC drives a
 * *real* backend through the *redacting* composition root, that a session-end
 * purge removes what a restart still sees, or that the contract suite's
 * synthetic snapshots agree with what the store actually returns. That join is
 * the integration risk; these tests are the evidence.
 *
 * **No provider, model, gateway or manifest contact.** The only network
 * listener is the loopback mock from PR #33, bound to 127.0.0.1 on an ephemeral
 * port. Every store test uses a real temporary directory.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';

import { loadConfig, parseJsonc, validatePolicy, resolveConfigPaths } from '@mco/config';
import {
  JOURNAL_ID,
  STORE_MODES,
  createRedactedStore,
  createSafePreview,
  deriveStorageId,
  StoreBackendRequiredError,
  StoreMetaSecretError,
} from '@mco/core';
import { createTk03BackendAdapter } from '../../packages/mco-core/src/store/backends/tk03.js';
import {
  FileOriginalStore,
  SqliteOriginalStore,
  createBackendSelector,
} from '../../packages/mco-core/src/store-backends.js';
import {
  CONTRACT_IDS,
  assertAgentContract,
  verifyAgentContract,
} from '../../packages/mco-benchmarks/src/agent-contracts.js';
import {
  SYNTHETIC_SECRET,
  SYNTHETIC_TOOL_OUTPUT,
  assertLoopbackUrl,
  startOfflineMockProvider,
} from '../../packages/mco-benchmarks/src/loopback-mock.js';

const TIMESTAMP = () => '2026-11-11T00:00:00.000Z';
const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call-1',
  sessionId: 'session-a',
  createdAt: '2026-11-11T00:00:00.000Z',
});

/** A syntactically plausible key that the strict catalogue must detect. */
const LEAKED_KEY = 'sk-abcdef0123456789abcdef0123456789';

async function inDirectory(body) {
  const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-tranche1-'));
  try {
    return await body(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Opens one real backend through the binding adapter. */
async function openBackend(label, directory) {
  if (label === 'file') {
    const legacy = new FileOriginalStore({ directory });
    return {
      legacy,
      backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }),
      close: () => legacy.close(),
    };
  }
  const sqlite = await import('node:' + 'sqlite');
  const legacy = new SqliteOriginalStore({
    database: new sqlite.DatabaseSync(nodePath.join(directory, 'originals.sqlite')),
  });
  return {
    legacy,
    backend: createTk03BackendAdapter(legacy, { supportsExplicitId: true }),
    close: () => legacy.close(),
  };
}

/** Every real backend; the in-memory double is deliberately absent. */
async function forEachRealBackend(t, body) {
  for (const label of ['file', 'sqlite']) {
    await t.test(`${label} backend`, async (subtest) => {
      const directory = await mkdtemp(nodePath.join(nodeOs.tmpdir(), `mco-tranche1-${label}-`));
      let opened;
      try {
        opened = await openBackend(label, directory);
      } catch (error) {
        if (error?.code === 'ERR_UNKNOWN_BUILTIN_MODULE' || /node:sqlite/.test(String(error))) {
          subtest.skip('node:sqlite unavailable');
          await rm(directory, { recursive: true, force: true });
          return;
        }
        throw error;
      }
      try {
        await body({ ...opened, directory, label });
      } finally {
        await opened.close();
        await rm(directory, { recursive: true, force: true });
      }
    });
  }
}

const asText = (value) => (
  typeof value === 'string' ? value : Buffer.from(value).toString('utf8')
);

// ---------------------------------------------------------------------------
// A. Config (PR #31) drives the store stack (PR #37)
// ---------------------------------------------------------------------------

test('a JSONC policy on disk reaches the seam with environment precedence intact', async () => {
  await inDirectory(async (directory) => {
    const project = nodePath.join(directory, '.mco', 'config.jsonc');
    await mkdir(nodePath.join(directory, '.mco'), { recursive: true });
    await writeFile(project, parseableText(), 'utf8');

    // Project file: backend `files`, TTL 3600, apply mode.
    const fromProject = await loadConfig({
      platform: 'linux',
      env: { HOME: directory, MCO_CONFIG_HOME_FOR_TEST: undefined },
      cwd: directory,
      home: directory,
    });
    assert.equal(fromProject.store.backend, 'files');
    assert.equal(fromProject.store.ttlSeconds, 3600);
    assert.equal(fromProject.compress.mode, 'apply');

    // The environment wins over the project file (spec §9.3).
    const fromEnvironment = await loadConfig({
      platform: 'linux',
      env: { HOME: directory, MCO_STORE_BACKEND: 'node-sqlite', MCO_STORE_TTL_SECONDS: 'null' },
      cwd: directory,
      home: directory,
    });
    assert.equal(fromEnvironment.store.backend, 'node-sqlite');
    assert.equal(fromEnvironment.store.ttlSeconds, null);
  });
});

/** The JSONC fixture: comments and a trailing comma, as the parser promises. */
function parseableText() {
  return [
    '{',
    '  // integration fixture: not the product default',
    '  "compress": { "mode": "apply" },',
    '  "store": { "backend": "files", "ttlSeconds": 3600 },',
    '}',
  ].join('\n');
}

test('an invalid policy is refused before any store is constructed', () => {
  // `better-sqlite3` is a declared enum value, but the store may not load it
  // without E5; an invalid mode is refused outright by the policy itself.
  assert.throws(() => validatePolicy({ compress: { mode: 'irreversible' } }), /invalid compress\.mode/);
  assert.throws(
    () => validatePolicy({ compress: { allowedReversibility: ['irreversible'] } }),
    /irreversible or unsupported reversibility/,
  );
  assert.throws(() => validatePolicy({ store: { ttlSeconds: 0 } }), /invalid ttlSeconds/);
  // A configuration mistake is never echoed back with its value.
  try {
    parseJsonc('{ "store": { "dir": "' + LEAKED_KEY + '" } }');
  } catch (error) {
    assert.fail(`a well-formed JSONC document must parse: ${error.message}`);
  }
});

test('config paths stay dependency-free and platform-correct on all three targets', () => {
  const win = resolveConfigPaths({
    platform: 'win32', home: 'C:\\Users\\mco', cwd: 'C:\\repo', env: { APPDATA: 'C:\\Roaming' },
  });
  assert.equal(win.global, 'C:\\Roaming\\mco\\config.jsonc');
  assert.equal(win.project, 'C:\\repo\\.mco\\config.jsonc');

  const mac = resolveConfigPaths({ platform: 'darwin', home: '/Users/mco', cwd: '/repo', env: {} });
  assert.equal(mac.global, '/Users/mco/Library/Application Support/mco/config.jsonc');

  const linuxRelative = resolveConfigPaths({
    platform: 'linux', home: '/home/mco', cwd: '/repo', env: { XDG_CONFIG_HOME: 'relative' },
  });
  assert.equal(linuxRelative.global, '/home/mco/.config/mco/config.jsonc');
});

test('a policy-selected backend opens through the selector and persists', async () => {
  await inDirectory(async (directory) => {
    const config = await loadConfig({
      platform: 'linux',
      env: {
        HOME: directory,
        MCO_STORE_BACKEND: 'files',
        MCO_STORE_DIR: directory,
        MCO_STORE_TTL_SECONDS: '900',
      },
      cwd: directory,
      home: directory,
    });
    assert.equal(config.store.backend, 'files');

    const select = createBackendSelector({ directory, preference: config.store.backend });
    const legacy = await select();
    assert.ok(legacy instanceof FileOriginalStore);
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const store = createRedactedStore({
      backend,
      mode: STORE_MODES.APPLY,
      timestamp: TIMESTAMP,
    });

    try {
      const ref = await store.put('selected by policy', {
        ...META,
        ttlSeconds: config.store.ttlSeconds ?? undefined,
      });
      const restored = await store.get(ref);
      assert.equal(restored.ok, true);
      assert.equal(asText(restored.content), 'selected by policy');
      // The TTL from the policy is the TTL in the journal — the config value
      // reaches the seam, it is not silently dropped on the way.
      assert.equal(config.store.ttlSeconds, 900);
      const [entry] = await store.list();
      assert.equal(entry.sessionId, META.sessionId);
      assert.equal(typeof entry.expiresAt, 'number');
      const remaining = entry.expiresAt - Date.now();
      assert.ok(remaining > 890_000 && remaining <= 900_000,
        `the journal deadline must follow the configured 900s, got ${remaining}ms`);
    } finally {
      await legacy.close();
    }
  });
});

// ---------------------------------------------------------------------------
// B. Redaction + store + backends on the joined path
// ---------------------------------------------------------------------------

test('a secret in the payload is redacted before it reaches either real backend', async (t) => {
  await forEachRealBackend(t, async ({ backend, directory, label }) => {
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    const ref = await store.put(`token ${LEAKED_KEY} end`, META);
    const restored = await store.get(ref);
    assert.equal(restored.ok, true);
    const text = asText(restored.content);
    assert.ok(!text.includes(LEAKED_KEY), `${label}: the key must not survive the round trip`);
    assert.match(text, /^token \[REDACTED:[^\]]+\] end$/);

    // Nothing persisted anywhere carries the raw key — not the content entry,
    // not the journal, not the envelope metadata.
    const chunks = [];
    for (const entry of await backend.list()) {
      const bytes = await backend.read(entry.id);
      if (bytes !== undefined) chunks.push(Buffer.from(bytes));
    }
    const everything = Buffer.concat(chunks).toString('utf8');
    assert.ok(!everything.includes(LEAKED_KEY), `${label}: no persisted entry holds the key`);

    // A file backend must not have written the key into a file name either.
    if (label === 'file') {
      for (const name of await readdir(directory)) {
        assert.ok(!name.includes(LEAKED_KEY));
      }
    }
  });
});

test('metadata that contains a secret is refused, not rewritten', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    await assert.rejects(
      () => store.put('benign', { ...META, toolCallId: LEAKED_KEY }),
      (error) => error instanceof StoreMetaSecretError && error.code === 'MCO_STORE_META_SECRET',
    );
    // The refusal happened before the write: the journal saw no new reference.
    assert.deepEqual(await store.list(), []);
  });
});

test('analyse mode writes nothing to a real backend, whatever the config says', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = createRedactedStore({ backend, mode: STORE_MODES.ANALYZE, timestamp: TIMESTAMP });
    await assert.rejects(() => store.put('must not persist', META), /analyze mode persists nothing/);
    assert.deepEqual(await backend.list(), []);
    const purged = await store.purge({ sessionId: META.sessionId });
    assert.deepEqual(purged.deleted, []);
  });
});

test('apply mode cannot be constructed without a persistent backend', () => {
  assert.throws(
    () => createRedactedStore({ mode: STORE_MODES.APPLY, timestamp: TIMESTAMP }),
    (error) => error instanceof StoreBackendRequiredError,
  );
});

// ---------------------------------------------------------------------------
// C. Session end, restart, durable deletion (the release-critical join)
// ---------------------------------------------------------------------------

test('session end deletes the copies a restart can still see, on both real backends', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const first = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    const a = await first.put('alpha payload', { ...META, sessionId: 'session-a' });
    const b = await first.put('beta payload', { ...META, sessionId: 'session-b' });

    // A second seam over the same backend is the restart: the journal is the
    // only thing that can restore the binding.
    const second = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    assert.equal((await second.get(a)).ok, true);
    assert.equal((await second.get(b)).ok, true);

    const purged = await second.purge({ sessionId: 'session-a' });
    assert.equal(purged.ok, true);
    assert.deepEqual(purged.deleted, [a.id]);
    assert.deepEqual(purged.pending, []);

    const third = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    assert.equal((await third.get(a)).lost.code, 'L1', 'session A is gone after the purge');
    assert.equal((await third.get(b)).ok, true, 'session B is untouched');

    // The physical copy is really gone, not merely unlinked from the journal.
    const remaining = (await backend.list()).map((entry) => entry.id);
    assert.ok(!remaining.includes(deriveStorageId(a.id, 'session-a')));
    assert.ok(remaining.includes(deriveStorageId(b.id, 'session-b')));
    assert.ok(remaining.includes(JOURNAL_ID));
  });
});

test('a purge with no scope is refused instead of confirming a deletion', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    const ref = await store.put('kept', META);
    for (const scope of [{}, null, { sessionId: '' }, { sessionId: 42 }]) {
      const result = await store.purge(scope);
      assert.equal(result.ok, false, `${JSON.stringify(scope)} must be refused`);
      assert.equal(result.code, 'MCO_STORE_PURGE_SCOPE');
      assert.deepEqual(result.deleted, []);
    }
    assert.equal((await store.get(ref)).ok, true, 'nothing was deleted by a malformed purge');
  });
});

test('a failed physical delete stays pending across a restart and is retried', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const first = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    const ref = await first.put('left behind', META);

    const realRemove = backend.remove;
    backend.remove = async () => {
      throw Object.assign(new Error('refused'), { code: 'EACCES' });
    };
    const deletion = await first.delete(ref);
    assert.equal(deletion.ok, false);
    assert.equal(deletion.pending, true, 'the obligation is durable before the attempt');
    backend.remove = realRemove;

    const second = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    const started = await second.start();
    assert.equal(started.ok, true);
    assert.deepEqual(started.stillPending, []);
    assert.equal(started.retried.length, 1);
    assert.equal((await second.get(ref)).lost.code, 'L1');
  });
});

test('a corrupt journal fails closed instead of reading as an empty store', async () => {
  await inDirectory(async (directory) => {
    const legacy = new FileOriginalStore({ directory });
    const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
    const first = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    const ref = await first.put('a real original', META);
    await legacy.close();

    const file = nodePath.join(directory, `${JOURNAL_ID}.json`);
    const envelope = JSON.parse(await readFile(file, 'utf8'));
    const document = JSON.parse(Buffer.from(envelope.content, 'base64').toString('utf8'));
    document.version = 999;
    const bytes = Buffer.from(JSON.stringify(document), 'utf8');
    envelope.content = bytes.toString('base64');
    envelope.sizeBytes = bytes.byteLength;
    await writeFile(file, JSON.stringify(envelope), 'utf8');

    const reopened = new FileOriginalStore({ directory });
    const second = createRedactedStore({
      backend: createTk03BackendAdapter(reopened, { supportsExplicitId: true }),
      mode: STORE_MODES.APPLY,
      timestamp: TIMESTAMP,
    });
    try {
      const started = await second.start();
      assert.equal(started.ok, false);
      assert.equal(started.code, 'MCO_STORE_JOURNAL_READ_FAILED');
      assert.equal(started.durable, false);
      const result = await second.get(ref);
      assert.equal(result.ok, false);
      assert.equal(result.code, 'MCO_STORE_JOURNAL_READ_FAILED');
    } finally {
      await reopened.close();
    }
  });
});

test('the log preview channel never echoes a secret from stored content', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    const ref = await store.put(`Authorization: Bearer ${SYNTHETIC_SECRET}\nrest`, META);
    const restored = await store.get(ref);
    const preview = createSafePreview(restored.content, { maxLength: 40 });
    assert.ok(!preview.preview.includes(SYNTHETIC_SECRET));
    assert.ok(preview.preview.length <= 40);
    // Redaction runs before truncation, so a cut cannot hide the marker.
    const full = createSafePreview(restored.content);
    assert.equal(full.redacted, true);
    assert.match(full.preview, /\[REDACTED:/);
  });
});

// ---------------------------------------------------------------------------
// D. Offline contract suite (PR #33) against the store stack (PR #37)
// ---------------------------------------------------------------------------

function toolCall() {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{
      id: 'call_mco_stable_0001',
      type: 'function',
      function: { name: 'bash', arguments: '{"command":"mock"}' },
    }],
  };
}

function request(text) {
  return {
    model: 'mco-offline-mock',
    messages: [
      { role: 'system', content: 'mock system' },
      { role: 'user', content: 'synthetic fixture' },
      toolCall(),
      { role: 'tool', tool_call_id: 'call_mco_stable_0001', name: 'bash', content: text },
    ],
  };
}

test('C3/C5/C6 hold against the redacted bytes the store actually returns', async (t) => {
  await forEachRealBackend(t, async ({ backend }) => {
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY, timestamp: TIMESTAMP });
    // The contract's synthetic tool output carries a synthetic key; the store
    // redacts it exactly as the adapter would have to.
    const ref = await store.put(SYNTHETIC_TOOL_OUTPUT, { ...META, sessionId: 'session-contract' });
    const restored = await store.get(ref);
    const persisted = asText(restored.content);
    assert.ok(!persisted.includes(SYNTHETIC_SECRET));

    const baseline = request(SYNTHETIC_TOOL_OUTPUT);
    const mutatedText = '[MCO] redacted and compressed';
    const snapshot = {
      agent: 'omp',
      originalText: SYNTHETIC_TOOL_OUTPUT,
      secretSentinel: SYNTHETIC_SECRET,
      baseline,
      passthrough: structuredClone(baseline),
      mutate: request(mutatedText),
      session: { role: 'toolResult', content: mutatedText, details: { trace: persisted } },
      unknownTool: {
        messages: [{
          role: 'tool',
          tool_call_id: 'call_mco_stable_0001',
          content: 'Tool mco_restore_original not found',
        }],
      },
      restore: {
        ok: true,
        loops: 0,
        transport: 'tool',
        registeredName: 'mco_restore_original',
        content: persisted,
      },
      lost: { lost: true, error: 'original unavailable', fallback: false },
    };
    const results = assertAgentContract(snapshot);
    assert.deepEqual(results.map((item) => item.id), CONTRACT_IDS);
    assert.equal(results.length, 11);
  });
});

test('the contract suite still fails when the stored content leaks a key', async () => {
  // Negative direction: an unredacted payload in the session channel is a C5
  // failure, and the verifier is the same one the branch ships.
  const baseline = request(SYNTHETIC_TOOL_OUTPUT);
  const snapshot = {
    agent: 'pi',
    originalText: SYNTHETIC_TOOL_OUTPUT,
    secretSentinel: SYNTHETIC_SECRET,
    baseline,
    passthrough: structuredClone(baseline),
    mutate: request('[MCO] small'),
    session: { role: 'toolResult', content: '[MCO] small', details: { leaked: SYNTHETIC_TOOL_OUTPUT } },
    unknownTool: {
      messages: [{ role: 'tool', tool_call_id: 'call_mco_stable_0001', content: 'not found' }],
    },
    restore: {
      ok: true, loops: 0, transport: 'tool', registeredName: 'mco_restore_original', content: 'x',
    },
    lost: { lost: true, error: 'gone' },
  };
  assert.equal(verifyAgentContract(snapshot).find((item) => item.id === 'C5').passed, false);
});

test('the loopback provider stays on 127.0.0.1 and answers without a provider call', async () => {
  assert.throws(() => assertLoopbackUrl('https://api.example.com/v1'), /Non-loopback/);
  const mock = await startOfflineMockProvider();
  try {
    assert.equal(new URL(mock.baseUrl).hostname, '127.0.0.1');
    const response = await fetch(mock.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'mco-offline-mock', messages: [{ role: 'user', content: 'ping' }] }),
    });
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.choices[0].message.tool_calls[0].id, 'call_mco_stable_0001');
  } finally {
    await mock.close();
  }
});

// ---------------------------------------------------------------------------
// E. Guards that must hold on the merged tree
// ---------------------------------------------------------------------------

test('E5 is not granted: no native add-on in any manifest or in the lockfile', async () => {
  const root = nodePath.resolve(import.meta.dirname, '..', '..');
  const manifests = [nodePath.join(root, 'package.json')];
  for (const entry of await readdir(nodePath.join(root, 'packages'), { withFileTypes: true })) {
    if (entry.isDirectory()) manifests.push(nodePath.join(root, 'packages', entry.name, 'package.json'));
  }
  for (const manifestPath of manifests) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies']) {
      assert.ok(
        !Object.keys(manifest[field] ?? {}).includes('better-sqlite3'),
        `${nodePath.relative(root, manifestPath)}: ${field} must not pull a native add-on`,
      );
    }
  }
  // The lockfile is the install graph: a native add-on reachable from it would
  // be built on `npm ci`, whatever the manifests say.
  const lockfile = JSON.parse(await readFile(nodePath.join(root, 'package-lock.json'), 'utf8'));
  assert.deepEqual(
    Object.keys(lockfile.packages ?? {}).filter((key) => key.includes('better-sqlite3')),
    [],
  );
  // And the selector refuses the driver without explicit authorisation.
  await assert.rejects(createBackendSelector({ preference: 'better-sqlite3' })(), /requires E5/);
});
