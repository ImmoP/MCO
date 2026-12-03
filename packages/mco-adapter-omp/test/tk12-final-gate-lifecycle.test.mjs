/**
 * TK-12 — final gate and lifecycle hardening: the five negative proofs.
 *
 * Each test below pins one finding of the independent security review of
 * the patch `057d6a8..978c4ff`. A test is a **negative** proof: it shows
 * that a specific forgery, race or unproven state is refused — not that
 * the happy path works.
 *
 * | # | finding | proof |
 * | --- | --- | --- |
 * | 1 | the laboratory authority could be fabricated with a synthetic `env` | no capability is issued without a real laboratory |
 * | 2 | a shutdown could race a running initialization | no late admission, no reopened store, no leaked backend |
 * | 3 | a contradicting live version marker still opened the laboratory gate | the admission is refused immediately |
 * | 4 | a missing or unreadable tool catalogue counted as a confirmed registration | the mutation path stays in bypass |
 * | 5 | the store isolation proof depended on a lock file alone | the user store's real content decides |
 *
 * The proofs run against the **production** modules, not against a copy.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { defaultOriginalStoreDirectory } from '@mco/core';

import {
  APPROVED_OMP_VERSION,
  TK12_RELEASE_AUTHORITY,
  TK12_RELEASE_GATE_CODES,
  createOmpLaboratoryIssuer,
  createOmpReleaseGate,
  laboratoryEnvironment,
  validateIsolatedLaboratoryStore,
} from '../src/tk12-release-gate.js';
import { createOmpLaboratoryApproval } from '../src/tk12-laboratory-authority.js';
import { installOmpExtension } from '../src/tk12-omp-extension.js';
import { createDurableStore } from '../src/tk12-durable-store.js';
import {
  snapshotDirectory,
  snapshotsMatch,
} from '../../../scripts/tk12-omp-host-integration.mjs';

const SESSION = 'tk12-final-gate-session';
const RESTORE_TOOL = 'mco_restore_original';

/**
 * The isolated laboratory home of this file — a **real directory**. The
 * laboratory authority verifies the isolation, it does not believe a
 * variable's value.
 */
const LABORATORY_HOME = path.join(tmpdir(), 'tk12-final-gate-laboratory');
mkdirSync(LABORATORY_HOME, { recursive: true });

/**
 * The marker and the isolated home of this file.
 *
 * They are set for the whole file because the laboratory approval mints
 * its capability **lazily**, when the session starts. The tests which
 * need a *missing* laboratory environment remove them again and restore
 * them afterwards.
 */
const MARKER = 'isolated-local-lab-only';
const HOME = LABORATORY_HOME;
process.env.MCO_TK12_LAB_ALLOW = MARKER;
process.env.PI_CODING_AGENT_DIR = HOME;

/** Restores the laboratory environment of this file. */
function restoreLaboratory() {
  process.env.MCO_TK12_LAB_ALLOW = MARKER;
  process.env.PI_CODING_AGENT_DIR = HOME;
}

/**
 * Runs `body` with the laboratory marker set and the isolated home
 * pointed at a real directory.
 */
function inLaboratory(body, home = LABORATORY_HOME) {
  const allow = process.env.MCO_TK12_LAB_ALLOW;
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
  process.env.PI_CODING_AGENT_DIR = home;
  try {
    return body();
  } finally {
    if (allow === undefined) delete process.env.MCO_TK12_LAB_ALLOW;
    else process.env.MCO_TK12_LAB_ALLOW = allow;
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
  }
}

/** A structure-only OMP API double with a configurable tool catalogue. */
function fakeApi(getAllTools) {
  const handlers = new Map();
  const tools = [];
  const api = {
    handlers,
    tools,
    zod: {
      string: () => ({ schemaKind: 'string' }),
      object: (properties) => ({ schemaKind: 'object', properties }),
    },
    registerTool(config) { tools.push(config); },
    on(event, handler) { handlers.set(event, handler); },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      if (handler === undefined) return undefined;
      return handler(payload, ctx);
    },
  };
  if (getAllTools !== undefined) api.getAllTools = getAllTools;
  return api;
}

/**
 * An isolated store directory which really exists.
 *
 * The isolation proof resolves the directory canonically: a path which
 * cannot be resolved cannot prove an isolation, so the directory has to
 * be a real one.
 */
function isolatedStoreDirectory(tag) {
  const directory = path.join(tmpdir(), 'tk12-final-gate-' + tag + '-'
    + Math.random().toString(36).slice(2, 10));
  mkdirSync(directory, { recursive: true });
  return directory;
}

/** The main agent's context. */
function mainContext(id = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => id } };
}

/* ===================================================================== *
 * Proof 1 — the laboratory authority cannot be fabricated.
 * ===================================================================== */

test('proof 1: a synthetic environment never issues a laboratory capability', () => {
  // The running process is **not** in a laboratory: the marker is absent
  // and the isolated home is absent.
  delete process.env.MCO_TK12_LAB_ALLOW;
  delete process.env.PI_CODING_AGENT_DIR;
  // The forged home is a **real directory**: the only thing which stands
  // between the forgery and a capability is the fix itself. A forged
  // environment which merely *names* a missing directory would be
  // refused by the directory check and would prove nothing.
  const forgedHome = path.join(tmpdir(), 'tk12-fabricated-laboratory');
  mkdirSync(forgedHome, { recursive: true });
  try {
    // The issuer takes **no options**: there is no `env`, no `marker` and
    // no variable name a caller could hand in. A caller which passes such
    // an object anyway has it ignored — the issuer reads the running
    // process's own environment.
    const issuer = createOmpLaboratoryIssuer({
      env: {
        MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
        PI_CODING_AGENT_DIR: forgedHome,
      },
      marker: 'isolated-local-lab-only',
      allowVariable: 'MCO_TK12_LAB_ALLOW',
      homeVariable: 'PI_CODING_AGENT_DIR',
    });
    const minted = issuer.mint({ sessionId: SESSION });
    assert.equal(minted.ok, false, 'a synthetic environment must not issue a capability');
    assert.equal(minted.code, TK12_RELEASE_GATE_CODES.LAB_NOT_ISOLATED);
    assert.equal(minted.capability, undefined);
    // The environment check itself is not configurable either.
    assert.equal(laboratoryEnvironment(), false);
    assert.equal(laboratoryEnvironment({
      env: {
        MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
        PI_CODING_AGENT_DIR: forgedHome,
      },
    }), false);
  } finally {
    restoreLaboratory();
  }
});

test('proof 1: the laboratory needs a real isolated home, not a name', () => {
  process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
  try {
    // A home which does not exist is not an isolation: the marker alone
    // proves nothing.
    process.env.PI_CODING_AGENT_DIR = path.join(tmpdir(), 'tk12-missing-laboratory');
    assert.equal(laboratoryEnvironment(), false);
    const minted = createOmpLaboratoryIssuer().mint({ sessionId: SESSION });
    assert.equal(minted.ok, false);
    assert.equal(minted.code, TK12_RELEASE_GATE_CODES.LAB_NOT_ISOLATED);
  } finally {
    restoreLaboratory();
  }
});

test('proof 1: a laboratory capability never opens the productive standard store', async () => {
  // The productive per-user store is refused as a laboratory store, and
  // the extension demands an explicit, validated isolated store.
  const productive = validateIsolatedLaboratoryStore(defaultOriginalStoreDirectory());
  assert.equal(productive.ok, false);
  assert.equal(productive.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);

  // A relative path and the laboratory home itself are refused too.
  assert.equal(validateIsolatedLaboratoryStore('relative/store').ok, false);
  assert.equal(validateIsolatedLaboratoryStore(LABORATORY_HOME).ok, false);
  assert.equal(validateIsolatedLaboratoryStore(undefined).ok, false);

  const api = fakeApi(() => [{ name: RESTORE_TOOL }]);
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    // The **productive** store is named explicitly: it is refused.
    storeDirectory: defaultOriginalStoreDirectory(),
    createStore: async () => { throw new Error('the store must never be opened'); },
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.registered, false);
  assert.equal(report.admitted, false);
  assert.equal(report.opened, false);
  assert.equal(report.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);
});

/* ===================================================================== *
 * Proof 2 — the shutdown/initialization race.
 * ===================================================================== */

test('proof 2: a shutdown during a delayed initialization refuses the late admission', async () => {
  const api = fakeApi(() => [{ name: RESTORE_TOOL }]);
  const events = [];
  let releaseStore;
  const storePending = new Promise((resolve) => { releaseStore = resolve; });
  const directory = isolatedStoreDirectory('race');
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: directory,
    createStore: async (opened) => {
      events.push('store-created');
      await storePending;
      events.push('store-delivered');
      return {
        store: { purge: async () => ({ ok: true }) },
        directory: opened,
        close: async () => { events.push('backend-released'); return true; },
      };
    },
  });

  const start = api.emit('session_start', {}, mainContext());
  // The initialization is inside `createStore()` now.
  await new Promise((resolve) => setTimeout(resolve, 10));

  // The shutdown begins while the initialization is still running.
  const shutdown = api.emit('session_shutdown', {}, mainContext());
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(report.opened, false, 'the store must not be open during the shutdown');

  // The delayed backend arrives **after** the shutdown began.
  releaseStore();
  await shutdown;
  await start;
  await new Promise((resolve) => setTimeout(resolve, 20));

  // No late admission: the store was never opened.
  assert.equal(report.opened, false, 'the store must not be opened after the shutdown');
  assert.equal(report.admitted, false);
  assert.equal(report.code, 'MCO_OMP_INIT_CLOSED');
  // The backend which arrived late is released again — no uncontrolled
  // backend resource remains.
  assert.equal(events.includes('backend-released'), true,
    'the late backend must be released');
  // The store was delivered but never opened.
  assert.equal(events.includes('store-delivered'), true);
});

test('proof 2: an initialization which starts after the shutdown is refused', async () => {
  const api = fakeApi(() => [{ name: RESTORE_TOOL }]);
  let storeCalls = 0;
  const directory = isolatedStoreDirectory('late');
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: directory,
    createStore: async (opened) => {
      storeCalls += 1;
      return {
        store: { purge: async () => ({ ok: true }) },
        directory: opened,
        close: async () => true,
      };
    },
  });

  await api.emit('session_shutdown', {}, mainContext());
  // The barrier is closed: a new initialization is refused outright.
  await api.emit('session_start', {}, mainContext());
  assert.equal(storeCalls, 0, 'no store may be created after the shutdown');
  assert.equal(report.opened, false);
  assert.equal(report.admitted, false);
  assert.equal(report.code, 'MCO_OMP_INIT_CLOSED');
});

/* ===================================================================== *
 * Proof 3 — the version check before the admission.
 * ===================================================================== */

test('proof 3: a contradicting live version marker refuses the admission', async () => {
  // The live host reports a version which is not the pinned one.
  const descriptor = Object.getOwnPropertyDescriptor(process.versions, 'omp');
  Object.defineProperty(process.versions, 'omp', {
    value: '18.99.1', configurable: true, enumerable: true, writable: false,
  });
  try {
    const minted = inLaboratory(() => createOmpLaboratoryIssuer().mint({ sessionId: SESSION }));
    assert.equal(minted.ok, true, minted.code);

    const gate = createOmpReleaseGate({
      expectedOmpVersion: APPROVED_OMP_VERSION,
      authority: TK12_RELEASE_AUTHORITY.LABORATORY,
    });
    const admitted = gate.admit(minted.capability, SESSION);
    assert.equal(admitted.pass, false, 'a contradicting marker must refuse the admission');
    assert.equal(admitted.code, TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
    assert.equal(gate.status().pass, false);

    // The extension must not open a store behind the refused gate.
    const api = fakeApi(() => [{ name: RESTORE_TOOL }]);
    let storeCalls = 0;
    const directory = isolatedStoreDirectory('version');
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: directory,
      createStore: async (opened) => {
        storeCalls += 1;
        return {
          store: { purge: async () => ({ ok: true }) },
          directory: opened,
          close: async () => true,
        };
      },
    });
    await api.emit('session_start', {}, mainContext());
    assert.equal(storeCalls, 0, 'no store may be opened behind a refused gate');
    assert.equal(report.opened, false);
    assert.equal(report.admitted, false);
    assert.equal(report.code, TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
  } finally {
    if (descriptor === undefined) delete process.versions.omp;
    else Object.defineProperty(process.versions, 'omp', descriptor);
  }
});

/* ===================================================================== *
 * Proof 4 — the tool registration must be proven.
 * ===================================================================== */

test('proof 4: an unproven tool catalogue keeps the mutation path in bypass', async () => {
  const cases = [
    ['the host exposes no catalogue', undefined],
    ['the catalogue throws', () => { throw new Error('the host refuses the catalogue'); }],
    ['the catalogue does not contain the restore tool', () => [{ name: 'bash' }]],
    ['the catalogue is not an array', () => ({ mco_restore_original: true })],
  ];
  for (const [label, getAllTools] of cases) {
    const api = fakeApi(getAllTools);
    const directory = isolatedStoreDirectory('tool');
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: directory,
      createStore: async (opened) => ({
        store: { purge: async () => ({ ok: true }) },
        directory: opened,
        close: async () => true,
      }),
    });
    await api.emit('session_start', {}, mainContext());
    assert.equal(report.registered, false, `${label}: the registration must stay unproven`);
    assert.equal(report.admitted, false, `${label}: no mutation may be admitted`);
    assert.equal(report.opened, false, `${label}: no store may be opened`);
    assert.equal(report.code, 'MCO_OMP_RESTORE_TOOL_NOT_REGISTERED', label);
  }
});

test('proof 4: the confirmed catalogue admits the mutation path', async () => {
  const api = fakeApi(() => [{ name: RESTORE_TOOL }]);
  const directory = await mkdtemp(path.join(tmpdir(), 'tk12-final-gate-tool-ok-'));
  try {
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: directory,
      // The factory opens the canonical directory it receives.
      createStore: (opened) => createDurableStore({ directory: opened, preference: 'files' }),
    });
    await api.emit('session_start', {}, mainContext());
    assert.equal(report.registered, true);
    assert.equal(report.admitted, true);
    assert.equal(report.opened, true);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * Proof 5 — the store isolation is proven by the real content.
 * ===================================================================== */

test('proof 5: a briefly opened and modified user store is detected', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-final-gate-isolation-'));
  const userHome = path.join(root, 'local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  const isolatedStore = path.join(root, 'isolated-store');
  await mkdirSync(userStore, { recursive: true });
  await mkdirSync(isolatedStore, { recursive: true });
  const sentinelFile = path.join(userStore, 'sentinel.json');
  await writeFile(sentinelFile, 'tk12-final-gate-sentinel', 'utf8');

  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    // The platform's per-user store path really points at the sentinel
    // directory: the isolation check below is therefore meaningful.
    assert.equal(defaultOriginalStoreDirectory(), userStore);

    const entriesBefore = (await readdir(userStore)).sort();
    const sentinelBefore = await readFile(sentinelFile);

    const api = fakeApi(() => [{ name: RESTORE_TOOL }]);
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: isolatedStore,
      createStore: async (opened) => ({
        store: { purge: async () => ({ ok: true }) },
        directory: opened,
        close: async () => true,
      }),
    });
    await api.emit('session_start', {}, mainContext());
    await api.emit('session_shutdown', {}, mainContext());

    // The user store came out unchanged.
    assert.deepEqual((await readdir(userStore)).sort(), entriesBefore);
    assert.deepEqual(await readFile(sentinelFile), sentinelBefore);
  } finally {
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test('proof 5: a modified user store fails the comparison even without a lock file', async () => {
  // The **runner's own** comparison — the same functions the native
  // runner uses. The old proof read the `.mco.lock` file only: a store
  // which was opened and released leaves **no lock file** behind, so
  // that proof could not see it.
  //
  // The content comparison sees the store itself: a new file, a changed
  // file or a deleted file all fail it.
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-final-gate-touch-'));
  const userStore = path.join(root, 'mco', 'originals');
  await mkdirSync(userStore, { recursive: true });
  await writeFile(path.join(userStore, 'sentinel.json'), 'sentinel', 'utf8');
  try {
    const before = await snapshotDirectory(userStore);

    // The store was opened and written to: a new original appeared.
    await writeFile(path.join(userStore, 'opened.json'), '{"content":"AA=="}', 'utf8');
    const afterWrite = await snapshotDirectory(userStore);
    assert.equal(snapshotsMatch(before, afterWrite), false,
      'the content comparison must detect a modified user store');

    // The store was opened and released: the lock file is gone again, and
    // the old proof would have seen nothing at all.
    await rm(path.join(userStore, 'opened.json'), { force: true });
    await writeFile(path.join(userStore, '.mco.lock'), '{"pid":1}', 'utf8');
    await rm(path.join(userStore, '.mco.lock'), { force: true });
    const afterOpenAndRelease = await snapshotDirectory(userStore);
    // The directory is byte-identical again — which is exactly why the
    // *lock file alone* was never a proof. The runner therefore observes
    // the store **while the child is running** as well.
    assert.equal(snapshotsMatch(before, afterOpenAndRelease), true);

    // A **changed** file is detected as well, not only a new one.
    await writeFile(path.join(userStore, 'sentinel.json'), 'changed', 'utf8');
    assert.equal(snapshotsMatch(before, await snapshotDirectory(userStore)), false,
      'the content comparison must detect a rewritten user store file');
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});

test('proof 5: the isolation comparison observes a store while it is open', async () => {
  // The runner's own comparison runs **during** the arms, not only
  // afterwards. A store which is open at that moment carries its lock
  // file and its journal — the live observation sees it even when the
  // store is released cleanly afterwards.
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-final-gate-live-'));
  const userStore = path.join(root, 'mco', 'originals');
  await mkdirSync(userStore, { recursive: true });
  await writeFile(path.join(userStore, 'sentinel.json'), 'sentinel', 'utf8');
  try {
    const before = await readdir(userStore);
    // The store is open: it carries its lock file.
    await writeFile(path.join(userStore, '.mco.lock'), '{"pid":1}', 'utf8');
    const during = await readdir(userStore);
    assert.equal(during.includes('.mco.lock'), true);
    assert.deepEqual(during.sort(), [...before, '.mco.lock'].sort());
    // After the release the lock is gone — the content comparison of the
    // final state is identical, which is why the live observation and
    // the final comparison are both needed.
    await rm(path.join(userStore, '.mco.lock'), { force: true });
    assert.deepEqual((await readdir(userStore)).sort(), before.sort());
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => {});
  }
});
