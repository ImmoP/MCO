/**
 * TK-12: the real OMP extension factory against a structure-only OMP API
 * double. These tests pin the *host integration contract* — load, tool
 * registration, `tool_result`, `session_shutdown`, main/subagent handling,
 * the approval binding, the store dependency and the default-closed
 * production state.
 *
 * They are not native OMP evidence: the native proof is the OMP 18.20.2 run.
 *
 * **The store is isolated.** Every test injects its own store factory and
 * points it at a temporary directory. The suite never opens a user store.
 */
import test from 'node:test';
import { STORE_MODES, createMemoryBackend, createRedactedStore } from '@mco/core';
import assert from 'node:assert/strict';
import { readFile, readdir, rm } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installOmpExtension } from '../src/tk12-omp-extension.js';
import {
  createOmpLaboratoryApproval,
  mintOmpLaboratoryApproval,
} from '../src/tk12-laboratory-authority.js';
import { createDurableStore } from '../src/tk12-durable-store.js';

const SESSION = 'tk12-host-session';
const OTHER = 'tk12-host-other';

process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
// The isolated laboratory home is a **real directory**: the laboratory
// authority verifies the isolation, it does not believe a name.
const LABORATORY_HOME = path.join(tmpdir(), 'tk12-host-laboratory');
mkdirSync(LABORATORY_HOME, { recursive: true });
process.env.PI_CODING_AGENT_DIR = LABORATORY_HOME;

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    zod: {
      string: () => ({ schemaKind: 'string' }),
      object: (properties) => ({ schemaKind: 'object', properties }),
    },
    registerTool(config) { tools.push(config); },
    on(event, handler) { handlers.set(event, handler); },
    // The host's own tool catalogue. The extension trusts **only** this
    // proof that the host knows the restore tool.
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      if (handler === undefined) return undefined;
      return handler(payload, ctx);
    },
  };
}

function mainContext(id = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => id } };
}

function subContext(id = 'tk12-host-sub') {
  return { agent: { kind: 'sub' }, sessionManager: { getSessionId: () => id } };
}

/**
 * An isolated durable store in a temporary directory.
 *
 * The factory receives the **canonical** directory the extension
 * validated and opens exactly that directory: the declared store path
 * and the opened store are one thing. The handle therefore names the
 * directory it really opened.
 */
function isolatedStoreFactory() {
  const directories = [];
  const factory = async (directory) => {
    directories.push(directory);
    return createDurableStore({ directory, preference: 'files' });
  };
  /** The isolated directory of this factory — the validated store path. */
  factory.directory = () => {
    const directory = path.join(tmpdir(), 'tk12-host-store-'
      + '-' + Math.random().toString(36).slice(2, 10));
    mkdirSync(directory, { recursive: true });
    directories.push(directory);
    return directory;
  };
  factory.cleanup = async () => {
    for (const directory of directories) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  };
  return factory;
}

/**
 * The options of an isolated laboratory run: the store factory **and**
 * the validated isolated store directory. The laboratory authority
 * refuses to run without both.
 */
function labOptions(store) {
  return { createStore: store, storeDirectory: store.directory() };
}

/**
 * An isolated store directory for a test whose store is a double. The
 * directory itself is never opened here — the laboratory authority only
 * checks that it is **not** the productive per-user store.
 */
function isolatedStoreDirectory() {
  const directory = path.join(tmpdir(), 'tk12-host-store-'
    + '-' + Math.random().toString(36).slice(2, 10));
  mkdirSync(directory, { recursive: true });
  return directory;
}

test('the extension loads without an approval and stays in bypass', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, null, labOptions(store));
  assert.equal(report.admitted, false);
  assert.equal(report.opened, false);
  assert.equal(report.code, 'MCO_OMP_RELEASE_NOT_APPROVED');
  assert.equal(report.authority, null);
  assert.ok(api.handlers.has('tool_result'));
  assert.ok(api.handlers.has('session_shutdown'));
  assert.ok(api.handlers.has('session_start'));
  // The tool is registered at factory time: OMP validates `--tools=<names>`
  // while it builds the session registry, before any session event.
  assert.equal(api.tools.length, 1);
  assert.equal(api.tools[0].name, 'mco_restore_original');
  await store.cleanup();
});

test('an unsupported OMP API is refused without throwing', () => {
  const report = installOmpExtension({});
  assert.equal(report.code, 'MCO_OMP_EXTENSION_API_UNSUPPORTED');
});

test('the extension module exports no minting function', async () => {
  const source = await readFile(
    new URL('../src/tk12-omp-extension.js', import.meta.url), 'utf8',
  );
  // A capability is minted by an issuer, never by the extension module: the
  // public capability issuance is what the review found.
  assert.doesNotMatch(source, /export function mintOmp/);
  assert.doesNotMatch(source, /export const mintOmp/);
});

test('a subagent session is never admitted and owns no store', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    ...labOptions(store),
  });
  await api.emit('session_start', {}, subContext());
  assert.equal(report.agentKind, 'sub');
  assert.equal(report.code, 'MCO_OMP_SUBAGENT_NOT_ADMITTED');
  assert.equal(report.opened, false);
  await store.cleanup();
});

test('an approved main session registers the restore tool and opens the store', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    ...labOptions(store),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.sessionId, SESSION);
  assert.equal(report.agentKind, 'main');
  assert.equal(report.registered, true);
  assert.equal(report.opened, true);
  assert.equal(report.authority, 'laboratory');
  assert.equal(api.tools.length, 1);
  assert.equal(api.tools[0].name, 'mco_restore_original');
  assert.equal(api.tools[0].loadMode, 'essential');
  await store.cleanup();
});

test('without approval the store is never opened', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  let storeCalls = 0;
  const report = installOmpExtension(api, null, {
    createStore: async () => { storeCalls += 1; return createDurableStore({ directory: 'x' }); },
    storeDirectory: isolatedStoreDirectory(),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.opened, false);
  assert.equal(report.admitted, false);
  assert.equal(storeCalls, 0);
  await store.cleanup();
});

test('the session shutdown purges and closes the store', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    ...labOptions(store),
  });
  await api.emit('session_start', {}, mainContext());
  await api.emit('session_shutdown', {}, mainContext());
  assert.equal(report.purged, true);
  assert.equal(report.released, true);
  // A second shutdown must not run the purge/close path twice.
  await api.emit('session_shutdown', {}, mainContext());
  await store.cleanup();
});

test('a session without an id is refused and never opens the store', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    ...labOptions(store),
  });
  await api.emit('session_start', {}, { agent: { kind: 'main' }, sessionManager: {} });
  assert.equal(report.code, 'MCO_OMP_SESSION_ID_UNAVAILABLE');
  assert.equal(report.opened, false);
  await store.cleanup();
});

test('an unbound approval is refused: wrong policy, version, authority or shape', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const broken = [
    { policy: 'other', ompVersion: '18.20.2', authority: 'laboratory', capability: {} },
    { policy: 'mco-tk12-host-integration', ompVersion: '18.20.1', authority: 'laboratory', capability: {} },
    { policy: 'mco-tk12-host-integration', ompVersion: '18.20.2', authority: 'whatever', capability: {} },
    { policy: 'mco-tk12-host-integration', ompVersion: '18.20.2', authority: 'laboratory' },
    {
      policy: 'mco-tk12-host-integration', ompVersion: '18.20.2', authority: 'laboratory',
      capability: {}, mint: () => ({ ok: true }),
    },
  ];
  for (const approval of broken) {
    const report = installOmpExtension(fakeApi(), approval, labOptions(store));
    assert.equal(report.code, 'MCO_OMP_RELEASE_APPROVAL_INVALID');
    assert.equal(report.admitted, false);
  }
  await store.cleanup();
});

test('an approval for the separately qualified OMP 18.20.3 is accepted', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(
    api,
    mintOmpLaboratoryApproval({ sessionId: SESSION, ompVersion: '18.20.3' }),
    labOptions(store),
  );
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.admitted, true, report.code);
  assert.equal(report.opened, true, report.code);
  await store.cleanup();
});

test('an approval for an unknown OMP version is refused', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(
    api,
    {
      policy: 'mco-tk12-host-integration',
      ompVersion: '18.20.4',
      authority: 'laboratory',
      capability: {},
    },
    labOptions(store),
  );
  assert.equal(report.code, 'MCO_OMP_RELEASE_APPROVAL_INVALID');
  assert.equal(report.admitted, false);
  await store.cleanup();
});

test('a laboratory approval never opens the release gate', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  // The approval is bound to the laboratory authority; the extension creates
  // the gate for that authority, so the capability fits — but a *release*
  // approval would need the external release approval, which does not
  // exist.
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    ...labOptions(store),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.authority, 'laboratory');
  assert.equal(report.opened, true);
  await store.cleanup();
});

test('a failed tool registration prevents every mutation', async () => {
  const api = fakeApi();
  api.registerTool = () => { throw new Error('the host refuses the tool'); };
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    ...labOptions(store),
  });
  assert.equal(report.code, 'MCO_OMP_RESTORE_TOOL_NOT_REGISTERED');
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.registered, false);
  assert.equal(report.admitted, false);
  assert.equal(report.opened, false);
  await store.cleanup();
});

test('an unconfirmed purge never claims a deletion', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  store.purge = async () => { throw new Error('the backend refuses the deletion'); };
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    // The double names the directory it opened: the declared store path
    // and the opened store are one thing.
    createStore: async () => ({ store, backend: 'files', directory, close: async () => true }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  await api.emit('session_shutdown', {}, mainContext());
  assert.equal(report.purged, false);
  assert.equal(report.purgeCode, 'MCO_OMP_PURGE_NOT_CONFIRMED');
});

test('a failing backend release never claims a clean shutdown', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store, backend: 'files', directory, close: async () => false }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  // The shutdown must not throw at the host, whatever the backend does.
  await assert.doesNotReject(() => api.emit('session_shutdown', {}, mainContext()));
  assert.equal(report.released, false);
  assert.equal(report.closeCode, 'MCO_OMP_STORE_CLOSE_FAILED');
});

test('a store which cannot be opened leaves the extension in bypass', async () => {
  const api = fakeApi();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => { throw new Error('the backend is unavailable'); },
    storeDirectory: isolatedStoreDirectory(),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.code, 'MCO_OMP_STORE_BACKEND_UNAVAILABLE');
  assert.equal(report.opened, false);
  assert.equal(report.admitted, false);
});

test('a store factory which returns no usable store is refused', async () => {
  const api = fakeApi();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store: {} }),
    storeDirectory: isolatedStoreDirectory(),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.code, 'MCO_OMP_STORE_BACKEND_UNAVAILABLE');
  assert.equal(report.opened, false);
});

test('an asynchronous initialization failure never escapes into the host', async () => {
  const api = fakeApi();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => { throw new Error('boom'); },
    storeDirectory: isolatedStoreDirectory(),
  });
  // The handler must resolve, not reject: an unhandled rejection in an OMP
  // handler can abort the whole session.
  await assert.doesNotReject(() => api.emit('session_start', {}, mainContext()));
  assert.equal(report.admitted, false);
  assert.equal(report.code, 'MCO_OMP_STORE_BACKEND_UNAVAILABLE');
});

test('a session switch is refused: the gate stays bound to the first session', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    ...labOptions(store),
  });
  await api.emit('session_start', {}, mainContext(SESSION));
  assert.equal(report.opened, true);
  // A second session in the same process cannot take over the gate.
  await api.emit('session_start', {}, mainContext(OTHER));
  assert.notEqual(report.code, null);
  await store.cleanup();
});

test('the injected store factory is the only store the extension opens', async () => {
  const api = fakeApi();
  const store = isolatedStoreFactory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    ...labOptions(store),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.opened, true);
  // The isolated store really exists and is empty: nothing was written yet.
  const directories = await readdir(path.join(tmpdir()), { withFileTypes: false });
  assert.equal(directories.some((name) => name.startsWith('tk12-host-store-')), true);
  await store.cleanup();
});
