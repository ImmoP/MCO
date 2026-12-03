/**
 * TK-12 — the two small security gaps of the Windows store path and the
 * injected store factory.
 *
 * Sources: Issue #23/Phase 4 of the MCO transition ticket,
 * `docs/spec/mco-mvp-spec.md §11.7` (c) (case-insensitivity),
 * `docs/spec/mco-mvp-spec.md §5.7` (one writer per backend),
 * `docs/planning/draft-05-laufzeit-storage-ci.md §8` (Windows path traps).
 *
 * **Gap 1 — the case-insensitive path.** Windows and macOS treat a path
 * case-insensitively. `C:\Users\X\AppData\Local\mco\originals` and
 * `c:\users\x\appdata\local\mco\originals` are **one** directory with two
 * spellings. The canonical form of a path which **does not exist yet** keeps
 * the caller's spelling of its not-yet-created tail — and the productive
 * per-user store is exactly such a path, because it does not exist until the
 * first original is written. A case-sensitive comparison therefore called
 * two spellings of the productive store "different directories", and the
 * isolation proof accepted a laboratory store which really *was* the
 * productive one.
 *
 * **Gap 2 — the trust assumption for an injected store factory.** An
 * injected `createStore` factory was handed a canonical directory and the
 * laboratory authority checked the directory the handle really opened. The
 * **release** authority had no such check at all: an injected factory could
 * open **any** directory — the productive per-user store included — and the
 * extension reported success. An injected factory is now held to the
 * directory it was supposed to open.
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { defaultOriginalStoreDirectory } from '@mco/core';

import {
  TK12_RELEASE_GATE_CODES,
  canonicalDirectoryPath,
  isCaseInsensitivePlatform,
  sameDirectory,
  validateIsolatedLaboratoryStore,
  createOmpReleaseIssuer,
} from '../src/tk12-release-gate.js';
import { createOmpLaboratoryApproval } from '../src/tk12-laboratory-authority.js';
import { installOmpExtension } from '../src/tk12-omp-extension.js';
import { createDurableStore } from '../src/tk12-durable-store.js';

const SESSION = 'tk12-path-trust-session';
const RESTORE_TOOL = 'mco_restore_original';

const LABORATORY_HOME = path.join(tmpdir(), 'tk12-path-trust-laboratory');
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

const TEMPORARY = [];

after(async () => {
  for (const directory of TEMPORARY) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

/** A directory which really exists. */
function isolatedDirectory(tag) {
  const directory = path.join(tmpdir(), `tk12-path-trust-${tag}-`
    + Math.random().toString(36).slice(2, 10));
  mkdirSync(directory, { recursive: true });
  TEMPORARY.push(directory);
  return directory;
}

/* ===================================================================== *
 * Gap 1 — the case-insensitive path.
 * ===================================================================== */

test('the case-insensitive platforms are recognised', () => {
  assert.equal(isCaseInsensitivePlatform('win32'), true);
  assert.equal(isCaseInsensitivePlatform('darwin'), true);
  assert.equal(isCaseInsensitivePlatform('linux'), false);
});

test('a not-yet-created path is compared case-insensitively on Windows', () => {
  // The productive per-user store does not exist until the first original
  // is written, so its canonical form keeps the caller's spelling of the
  // not-yet-created tail. Two spellings of that one directory must still
  // be recognised as one directory.
  const root = path.join(tmpdir(), `tk12-path-trust-absent-${Math.random().toString(36).slice(2, 10)}`);
  const lower = path.join(root, 'mco', 'originals');
  const upper = path.join(root, 'MCO', 'ORIGINALS');

  assert.equal(canonicalDirectoryPath(lower) !== null, true);
  assert.equal(canonicalDirectoryPath(upper) !== null, true);

  // On a case-insensitive platform the two are one directory.
  assert.equal(sameDirectory(lower, upper, 'win32'), true);
  // On a case-sensitive platform they are two.
  assert.equal(sameDirectory(lower, upper, 'linux'), false);
});

test('a case variant of the productive store is refused as the productive store', () => {
  const root = path.join(tmpdir(), `tk12-path-trust-user-${Math.random().toString(36).slice(2, 10)}`);
  const userHome = path.join(root, 'local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  mkdirSync(userHome, { recursive: true });

  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    assert.equal(defaultOriginalStoreDirectory(), userStore);

    // A case variant of the productive store. On Windows it names the very
    // same directory, so the laboratory store must be refused — otherwise a
    // laboratory run could write into the productive store.
    const caseVariant = path.join(userHome, 'MCO', 'Originals');
    const validated = validateIsolatedLaboratoryStore(caseVariant);
    assert.equal(validated.ok, false, 'a case variant of the productive store must be refused');
    assert.equal(validated.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);
  } finally {
    if (previous === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
  }
});

test('a laboratory store which differs only in case from the productive one is refused', () => {
  const root = path.join(tmpdir(), `tk12-path-trust-case-${Math.random().toString(36).slice(2, 10)}`);
  const userHome = path.join(root, 'local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  mkdirSync(userStore, { recursive: true });

  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    // The *same* directory, spelled differently.
    const variant = path.join(userHome, 'MCO', 'ORIGINALS');
    assert.equal(sameDirectory(variant, userStore), true);
    const validated = validateIsolatedLaboratoryStore(variant);
    assert.equal(validated.ok, false);
    assert.equal(validated.code, TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE);
  } finally {
    if (previous === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
  }
});

/* ===================================================================== *
 * Gap 2 — the trust assumption for an injected store factory.
 * ===================================================================== */

test('an injected factory which opens a different directory is refused', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-path-trust-factory-'));
  TEMPORARY.push(root);
  const userHome = path.join(root, 'local-app-data');
  const userStore = path.join(userHome, 'mco', 'originals');
  const declaredStore = path.join(root, 'declared-isolated-store');
  await mkdir(userStore, { recursive: true });
  await mkdir(declaredStore, { recursive: true });
  await writeFile(path.join(userStore, 'sentinel.json'), 'tk12-path-trust-sentinel', 'utf8');

  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    const api = fakeApi();
    const seen = [];
    // The factory **ignores** the directory it receives and opens a third
    // one. The declaration and the opened store must not be able to drift
    // apart.
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: declaredStore,
      createStore: async (directory) => {
        seen.push(directory);
        const handle = await createDurableStore({ directory: path.join(root, 'third-store'), preference: 'files' });
        return Object.freeze({
          store: handle.store,
          backend: handle.backend,
          directory: handle.directory,
          close: handle.close,
        });
      },
    });

    await api.emit('session_start', {}, mainContext());
    assert.equal(report.opened, false, 'a factory which opened a third directory must be refused');
    assert.equal(report.code, TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED);
    assert.equal(seen.length, 1, 'the factory must have been called exactly once');
    assert.equal(seen[0], canonicalDirectoryPath(declaredStore),
      'the factory must have received the canonical declaration');
  } finally {
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
  }
});

test('a factory which names no directory at all is refused', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-path-trust-nodir-'));
  TEMPORARY.push(root);
  const userHome = path.join(root, 'local-app-data');
  const declaredStore = path.join(root, 'declared-isolated-store');
  await mkdir(userHome, { recursive: true });
  await mkdir(declaredStore, { recursive: true });

  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    const api = fakeApi();
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: declaredStore,
      createStore: async () => {
        const handle = await createDurableStore({ directory: declaredStore, preference: 'files' });
        // The handle names **no** directory: it cannot prove what it opened.
        return Object.freeze({
          store: handle.store,
          backend: handle.backend,
          directory: null,
          close: handle.close,
        });
      },
    });

    await api.emit('session_start', {}, mainContext());
    assert.equal(report.opened, false, 'a handle which names no directory must be refused');
    assert.equal(report.code, TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED);
  } finally {
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
  }
});

test('a laboratory factory which opens the declared directory is admitted', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-path-trust-ok-'));
  TEMPORARY.push(root);
  const userHome = path.join(root, 'local-app-data');
  const declaredStore = path.join(root, 'declared-isolated-store');
  await mkdir(userHome, { recursive: true });
  await mkdir(declaredStore, { recursive: true });

  const previousLocalAppData = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = userHome;
  try {
    const api = fakeApi();
    const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
      storeDirectory: declaredStore,
      createStore: async (directory) => {
        const handle = await createDurableStore({ directory, preference: 'files' });
        return Object.freeze({
          store: handle.store,
          backend: handle.backend,
          directory: handle.directory,
          close: handle.close,
        });
      },
    });

    await api.emit('session_start', {}, mainContext());
    assert.equal(report.opened, true, 'a factory which opens the declared directory must be admitted');
    assert.equal(api.tools.some((tool) => tool.name === RESTORE_TOOL), true);
  } finally {
    if (previousLocalAppData === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previousLocalAppData;
  }
});

test('the durable store names the canonical directory it really opened', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'tk12-path-trust-handle-'));
  TEMPORARY.push(root);
  const directory = path.join(root, 'a-store');
  const handle = await createDurableStore({ directory, preference: 'files' });
  try {
    assert.equal(typeof handle.directory, 'string');
    assert.equal(handle.directory, canonicalDirectoryPath(directory),
      'the handle must name the canonical form of the directory it opened');
  } finally {
    await handle.close();
  }
});

test('the release authority is unreachable, so the trust gap it carried could not be exploited', () => {
  // The release authority needs an external approval whose trust basis does
  // not exist in this repository, so every mint attempt is refused. The
  // trust gap this file closes — an injected factory which opened an
  // arbitrary directory under the release authority — was therefore
  // **latent**, not exploitable. It is closed anyway: a factory is held to
  // the directory it was supposed to open on **both** authorities, so the
  // gap cannot open when the release trust basis arrives.
  const issuer = createOmpReleaseIssuer();
  const minted = issuer.mint({ sessionId: SESSION });
  assert.equal(minted.ok, false);
  assert.equal(minted.code, TK12_RELEASE_GATE_CODES.APPROVAL_UNAVAILABLE);
});
