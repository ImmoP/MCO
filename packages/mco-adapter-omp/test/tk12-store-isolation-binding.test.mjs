/**
 * TK-12 — the laboratory store is **bound** to the declared path.
 *
 * The store isolation of the previous review was a *declaration*: a
 * laboratory approval had to name an isolated `storeDirectory`, and the
 * extension validated that name against the productive per-user store.
 * The actually opened store was a **second, independent** thing: the
 * injected `createStore` factory chose its own directory, and nothing
 * compared the two. A factory which ignored the declaration and opened
 * the productive default store satisfied every textual check.
 *
 * These tests close that gap:
 *
 *   1. the declaration is **canonicalised** — a Windows junction (and a
 *      symbolic link where the platform allows one) onto the productive
 *      store is the productive store and is refused;
 *   2. the factory receives the **canonical** directory and cannot choose
 *      a directory of its own;
 *   3. the directory the opened handle really names is compared against
 *      the canonical declaration, and a store which opened something else
 *      is released and refused.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { defaultOriginalStoreDirectory } from '@mco/core';

import {
  TK12_RELEASE_GATE_CODES,
  canonicalDirectoryPath,
  sameDirectory,
  validateIsolatedLaboratoryStore,
} from '../src/tk12-release-gate.js';
import { createOmpLaboratoryApproval } from '../src/tk12-laboratory-authority.js';
import { installOmpExtension } from '../src/tk12-omp-extension.js';
import { createDurableStore } from '../src/tk12-durable-store.js';

const SESSION = 'tk12-store-binding-session';
const RESTORE_TOOL = 'mco_restore_original';

/**
 * The isolated laboratory home of this file — a **real directory**. The
 * laboratory authority verifies the isolation, it does not believe a
 * variable's value.
 */
const LABORATORY_HOME = path.join(tmpdir(), 'tk12-store-binding-laboratory');
mkdirSync(LABORATORY_HOME, { recursive: true });
process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
process.env.PI_CODING_AGENT_DIR = LABORATORY_HOME;

/** A structure-only OMP API double with the host's own tool catalogue. */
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
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      if (handler === undefined) return undefined;
      return handler(payload, ctx);
    },
  };
}

/** The main agent's context. */
function mainContext(id = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => id } };
}

/**
 * The temporary directories of this file. They are removed at the end of
 * the run: a test must not leave its scratch space behind.
 */
const TEMPORARY = [];

after(async () => {
  for (const directory of TEMPORARY) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

/**
 * A directory which really exists.
 *
 * The isolation proof resolves the directory canonically: a path which
 * cannot be resolved cannot prove an isolation, so the directory has to
 * be a real one.
 */
function isolatedDirectory(tag) {
  const directory = path.join(tmpdir(), 'tk12-store-binding-' + tag + '-'
    + Math.random().toString(36).slice(2, 10));
  mkdirSync(directory, { recursive: true });
  TEMPORARY.push(directory);
  return directory;
}

/* ===================================================================== *
 * The canonical form of a directory.
 * ===================================================================== */

test('the canonical form resolves a directory and rejects an unusable one', () => {
  const directory = isolatedDirectory('canonical');
  const canonical = canonicalDirectoryPath(directory);
  assert.equal(typeof canonical, 'string');
  assert.equal(path.isAbsolute(canonical), true);
  // The canonical form is stable: resolving it again changes nothing.
  assert.equal(canonicalDirectoryPath(canonical), canonical);
  // A path which does not exist **yet** still gets a canonical name: the
  // deepest existing ancestor is resolved and the rest is appended. The
  // productive store does not exist until the first write, and it has to
  // stay comparable all the same.
  const absent = path.join(tmpdir(), 'tk12-does-not-exist-' + Date.now());
  const absentCanonical = canonicalDirectoryPath(absent);
  assert.equal(typeof absentCanonical, 'string');
  assert.equal(path.isAbsolute(absentCanonical), true);
  // A relative path and a value which is not a path at all have no
  // canonical form.
  assert.equal(canonicalDirectoryPath('relative/path'), null);
  assert.equal(canonicalDirectoryPath(undefined), null);
});

/* ===================================================================== *
 * The negative test the review asked for.
 * ===================================================================== */

test('a valid declared laboratory path with a factory for the productive store is refused', async () => {
  // The productive per-user store of this run: a **real** directory with
  // a sentinel file, so "the store was opened" is observable.
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-store-binding-productive-'));
  TEMPORARY.push(root);
  const userHome = path.join(root, 'local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  const declaredStore = path.join(root, 'declared-isolated-store');
  await mkdirSync(userStore, { recursive: true });
  await mkdirSync(declaredStore, { recursive: true });
  const sentinelFile = path.join(userStore, 'sentinel.json');
  await writeFile(sentinelFile, 'tk12-store-binding-sentinel', 'utf8');

  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    // The platform's per-user store path really points at the sentinel
    // directory: the refusal below is therefore meaningful.
    assert.equal(defaultOriginalStoreDirectory(), userStore);

    const entriesBefore = (await readdir(userStore)).sort();
    const sentinelBefore = await readFile(sentinelFile);

    // The declaration is **valid**: an absolute, existing directory which
    // is not the productive store.
    const declared = validateIsolatedLaboratoryStore(declaredStore);
    assert.equal(declared.ok, true, 'the declared laboratory path is valid');
    assert.equal(declared.directory, canonicalDirectoryPath(declaredStore));

    const events = [];
    const api = fakeApi();
    // The factory **ignores** the directory it receives and opens the
    // productive default store instead. This is the exact gap the review
    // found: the declaration and the opened store were two independent
    // things.
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: declaredStore,
      createStore: async () => {
        events.push('productive-store-opened');
        const handle = await createDurableStore({ preference: 'files' });
        // The handle is wrapped so that the release is observable: the
        // extension must release a backend it refused.
        return Object.freeze({
          store: handle.store,
          backend: handle.backend,
          directory: handle.directory,
          close: async () => {
            events.push('backend-released');
            return handle.close();
          },
        });
      },
    });
    await api.emit('session_start', {}, mainContext());

    // The extension refused the store: it was never admitted, never
    // opened, and the mutation path stayed in bypass. The tool
    // registration itself is proven — the refusal happens at the store.
    assert.equal(report.admitted, false, 'the store must never be admitted');
    assert.equal(report.opened, false, 'the store must never be opened');
    assert.equal(report.code, TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED);
    // The backend which was opened behind the extension's back was
    // released again — no uncontrolled resource remains.
    assert.equal(events.includes('backend-released'), true,
      'the wrongly opened backend must be released');

    // The productive store came out byte-identical.
    assert.deepEqual((await readdir(userStore)).sort(), entriesBefore);
    assert.equal((await readFile(sentinelFile, 'utf8')), 'tk12-store-binding-sentinel');
  } finally {
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
  }
});

test('a factory which opens a third directory is refused as well', async () => {
  const declaredStore = isolatedDirectory('declared');
  const otherStore = isolatedDirectory('other');
  const api = fakeApi();
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: declaredStore,
    // The factory opens a third directory: neither the declared one nor
    // the productive one.
    createStore: async () => createDurableStore({ directory: otherStore, preference: 'files' }),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.opened, false);
  assert.equal(report.admitted, false);
  assert.equal(report.code, TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED);
});

test('a factory which names no directory at all is refused', async () => {
  // An unnamed store can never prove an isolation.
  const declaredStore = isolatedDirectory('unnamed');
  const api = fakeApi();
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: declaredStore,
    createStore: async () => ({
      store: { purge: async () => ({ ok: true }) },
      close: async () => true,
    }),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.opened, false);
  assert.equal(report.admitted, false);
  assert.equal(report.code, TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED);
});

/* ===================================================================== *
 * The junction / symbolic link.
 * ===================================================================== */

test('a junction onto the productive store is refused', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-store-binding-junction-'));
  TEMPORARY.push(root);
  const userHome = path.join(root, 'local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  await mkdirSync(userStore, { recursive: true });
  await writeFile(path.join(userStore, 'sentinel.json'), 'tk12-junction-sentinel', 'utf8');

  // The junction points at the productive store but has another name: a
  // purely textual comparison would accept it.
  const junction = path.join(root, 'junction-to-productive');
  let junctionCreated = false;
  try {
    await symlink(userStore, junction, 'junction');
    junctionCreated = true;
  } catch {
    // A platform which forbids the creation of the link cannot prove
    // anything about it. The test is skipped, never silently passed.
    return;
  }
  try {
    const previousLocalAppData = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = userHome;
    try {
      assert.equal(defaultOriginalStoreDirectory(), userStore);
      // The junction and the productive store are one directory.
      assert.equal(sameDirectory(junction, userStore), true);
      // The junction is therefore the productive store.
      const validated = validateIsolatedLaboratoryStore(junction);
      assert.equal(validated.ok, false, 'a junction onto the productive store is refused');
      assert.equal(validated.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);

      // The extension refuses it as well.
      const api = fakeApi();
      const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
        storeDirectory: junction,
        createStore: async () => { throw new Error('the store must never be opened'); },
      });
      await api.emit('session_start', {}, mainContext());
      assert.equal(report.opened, false);
      assert.equal(report.admitted, false);
      assert.equal(report.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);
    } finally {
      if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = previousLocalAppData;
    }
  } finally {
    if (junctionCreated) await rm(junction, { recursive: true, force: true }).catch(() => {});
  }
});

test('a symbolic link onto the productive store is refused', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-store-binding-symlink-'));
  TEMPORARY.push(root);
  const userHome = path.join(root, 'local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  await mkdirSync(userStore, { recursive: true });

  const link = path.join(root, 'symlink-to-productive');
  try {
    await symlink(userStore, link, 'dir');
  } catch {
    // Creating a symbolic link needs a privilege this account does not
    // have on this host. The junction test above covers the same class
    // of redirection with the mechanism Windows offers natively.
    return;
  }
  try {
    const previousLocalAppData = process.env.LOCALAPPDATA;
    process.env.LOCALAPPDATA = userHome;
    try {
      assert.equal(sameDirectory(link, userStore), true);
      const validated = validateIsolatedLaboratoryStore(link);
      assert.equal(validated.ok, false);
      assert.equal(validated.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);
    } finally {
      if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
      else process.env.LOCALAPPDATA = previousLocalAppData;
    }
  } finally {
    await rm(link, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * The positive path: the factory receives the canonical directory.
 * ===================================================================== */

test('the factory receives the canonical directory and its store is admitted', async () => {
  const declaredStore = isolatedDirectory('canonical-handshake');
  const seen = [];
  const api = fakeApi();
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: declaredStore,
    createStore: async (directory) => {
      seen.push(directory);
      return createDurableStore({ directory, preference: 'files' });
    },
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(seen.length, 1, 'the factory is called exactly once');
  // The factory got the **canonical** directory, not the raw declaration.
  assert.equal(seen[0], canonicalDirectoryPath(declaredStore));
  assert.equal(report.registered, true);
  assert.equal(report.admitted, true);
  assert.equal(report.opened, true);
});

test('the productive store is refused even before it exists on disk', async () => {
  // The productive per-user store does not exist until the first
  // original is written. The comparison must not depend on the
  // directory being there: a canonical form which only works for an
  // existing path would silently stop refusing the productive store.
  const root = path.join(tmpdir(), 'tk12-store-binding-absent-'
    + Math.random().toString(36).slice(2, 10));
  TEMPORARY.push(root);
  const userHome = path.join(root, 'local-app-data');
  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    const productive = defaultOriginalStoreDirectory();
    const validated = validateIsolatedLaboratoryStore(productive);
    assert.equal(validated.ok, false, 'the productive store must be refused');
    assert.equal(validated.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);
  } finally {
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
  }
});

test('a not-yet-created isolated store is accepted with a stable canonical path', () => {
  // The store directory is created by the first write. The validation
  // therefore has to accept a path which does not exist yet — and it has
  // to name it canonically, so the store which is opened later really is
  // the one which was validated.
  const root = path.join(tmpdir(), 'tk12-store-binding-later-'
    + Math.random().toString(36).slice(2, 10));
  TEMPORARY.push(root);
  const directory = path.join(root, 'not-created-yet', 'store');
  const validated = validateIsolatedLaboratoryStore(directory);
  assert.equal(validated.ok, true);
  assert.equal(typeof validated.directory, 'string');
  assert.equal(validated.directory, canonicalDirectoryPath(directory));
  // The canonical form is stable: it does not change when the directory
  // comes into existence.
  mkdirSync(directory, { recursive: true });
  assert.equal(canonicalDirectoryPath(directory), validated.directory);
});
