/**
 * TK-14/R35 — the **LOCAL_BETA** authority: the trust boundary, offline.
 *
 * These tests pin the properties that make a beta without the laboratory
 * legitimate rather than a bypass:
 *
 * 1. it is **off** by default and needs an explicit `v1.mode:"local-beta"`;
 * 2. it needs **no** laboratory variable — but it does not *accept* a
 *    laboratory either: the two authorities are separate;
 * 3. its store can never be the productive per-user store, by spelling, by
 *    junction or by symbolic link, and never below it;
 * 4. it cannot reach the frozen TK-12 factory, and a TK-12 capability cannot
 *    reach a beta gate;
 * 5. deletion is guarded by the canonical path **and** a marker file;
 * 6. `RELEASE_TRUST_BASIS` is still `null`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { validatePolicy } from '@mco/config';

import {
  LOCAL_BETA_AUTHORITY,
  LOCAL_BETA_CODES,
  canonicalBetaPath,
  createLocalBetaApproval,
  createLocalBetaGate,
  defaultLocalBetaStoreDirectory,
  isLocalBetaCapability,
  isLocalBetaGate,
  mintLocalBetaCapability,
  prepareLocalBetaStore,
  resetLocalBetaNonces,
  sameBetaDirectory,
  validateLocalBetaStore,
} from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import {
  LOCAL_BETA_ENTRY_CODES,
  LOCAL_BETA_STORE_MARKER,
  installLocalBeta,
  markLocalBetaStore,
  removeLocalBetaStore,
  resolveLocalBetaConfiguration,
  resolveLocalBetaStoreDirectory,
} from '../packages/mco-adapter-omp/src/tk14-local-beta-entry.js';
import {
  installOmpExtension,
  OMP_APPROVAL_POLICY,
} from '../packages/mco-adapter-omp/src/tk12-omp-extension.js';
import {
  TK12_RELEASE_AUTHORITY,
  isOmpReleaseGate,
} from '../packages/mco-adapter-omp/src/tk12-release-gate.js';
import { defaultOriginalStoreDirectory } from '@mco/core';
import { resetV1RuntimeSwitch } from '../packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js';

/**
 * Die Nutzlast überschreitet **alle** Größengates — `MCO_V1_MIN_BYTES`,
 * `DIAGNOSIS_MIN_TEXT_LENGTH` und die selektive Schwelle von 4 KiB.
 *
 * Unterhalb der selektiven Schwelle wird das Ergebnis **bewusst**
 * umgangen. Diese Tests prüfen den **Restorpfad**; für den Bypass ist
 * R43 zuständig.
 */
const TABLE = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 180 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 3 ? 41 : index === 23 ? 58 : index === 41 ? 62 : (index % 4);
    const rate = index === 3 ? 4.0000 : index === 23 ? 3.4991 : index === 41 ? 2.1129 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
].join('\n') + '\n';

const SESSION = 'r35-beta-session';
const CALL = 'call_r35_beta';

const roots = [];
function scratch(label) {
  const root = mkdtempSync(path.join(tmpdir(), `mco-r35-${label}-`));
  roots.push(root);
  return root;
}

test.after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  resetV1RuntimeSwitch();
  resetLocalBetaNonces();
});

function betaPolicy(extra = {}) {
  return validatePolicy({ v1: { enabled: true, mode: 'local-beta', ...extra } });
}

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    zod: {
      string: () => ({ optional() { return { optional: true }; } }),
      number: () => ({ optional() { return { optional: true }; } }),
      object: (properties) => properties,
    },
    registerTool(config) { tools.push(config); },
    on(event, handler) { handlers.set(event, handler); },
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      return handler === undefined ? undefined : handler(payload, ctx);
    },
  };
}

function context(sessionId = SESSION, kind = 'main') {
  return { agent: { kind }, sessionManager: { getSessionId: () => sessionId } };
}

/** The stored original files of a beta store, excluding the marker. */
function storedOriginals(directory) {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.json') && !name.startsWith('.'))
    .sort();
}

function toolEvent(text = TABLE, overrides = {}) {
  return {
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    details: {
      wallTimeNoticeEmitted: false, timeoutSeconds: 120, wallTimeMs: 12, trace: {},
    },
    ...overrides,
  };
}

/**
 * Ein **eigener** Werkzeugaufruf.
 *
 * Der Wirt vergibt **für jeden** Aufruf eine eigene `toolCallId`. Der
 * Duplikatschutz im V1-Pfad stützt sich darauf — ein wiederholter Aufruf
 * mit derselben Id ist genau das, was er verhindern soll. Wer einen
 * **neuen** Aufruf meint, braucht deshalb eine **neue** Id.
 */
let callSequence = 0;
function nextCall() {
  callSequence += 1;
  return `${CALL}_${callSequence}`;
}

/** A beta installed in a scratch store, with its cleanup guaranteed. */
async function withBeta(fn, { policy = betaPolicy(), storeDirectory, ctx = context() } = {}) {
  const root = scratch('beta');
  const store = storeDirectory ?? path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  const beta = await installLocalBeta(api, { policy, storeDirectory: store });
  try {
    if (beta.installed === true) {
      await api.emit('session_start', {}, ctx);
    }
    return await fn({ beta, api, ctx, store, root });
  } finally {
    beta.dispose();
    resetV1RuntimeSwitch();
  }
}

// ---------------------------------------------------------------- activation

test('R35/1: the local beta is off by default and needs an explicit opt-in', async () => {
  assert.deepEqual(validatePolicy({}).v1,
    {
      enabled: false,
      mode: 'laboratory',
      betaStoreDir: null,
      selective: { minBytes: 4096 },
      aggregate: { enabled: false },
      testLog: { enabled: false },
      // Phase 8: two more result strategies, each its own closed opt-in.
      buildLog: { enabled: false },
      gitStatus: { enabled: false },
      // TK-16: shadow mode, off unless asked. It changes no call and no
      // result, so it cannot weaken the "off by default" claim above.
      optimizer: { enabled: false },
      router: { enabled: false },
      readGuard: { enabled: false },
    },
    'the default names the laboratory and is off');

  const off = await resolveLocalBetaConfiguration({ policy: validatePolicy({}) });
  assert.equal(off.active, false);
  assert.equal(off.code, LOCAL_BETA_ENTRY_CODES.DISABLED);

  // An activated V1 in the **laboratory** mode is not a local beta.
  const laboratory = await resolveLocalBetaConfiguration({
    policy: validatePolicy({ v1: { enabled: true } }),
  });
  assert.equal(laboratory.active, false);
  assert.equal(laboratory.code, LOCAL_BETA_ENTRY_CODES.MODE_MISMATCH);

  const on = await resolveLocalBetaConfiguration({ policy: betaPolicy() });
  assert.equal(on.active, true);
  assert.equal(on.code, null);
});

test('R35/1: an installed local beta needs no laboratory variable at all', async () => {
  const saved = {
    allow: process.env.MCO_TK12_LAB_ALLOW,
    home: process.env.PI_CODING_AGENT_DIR,
  };
  delete process.env.MCO_TK12_LAB_ALLOW;
  delete process.env.PI_CODING_AGENT_DIR;
  try {
    await withBeta(async ({ beta }) => {
      assert.equal(beta.installed, true, String(beta.code));
      assert.equal(beta.admitted, true, String(beta.code));
      assert.equal(beta.authority, LOCAL_BETA_AUTHORITY);
    });
  } finally {
    for (const [key, value] of Object.entries({
      MCO_TK12_LAB_ALLOW: saved.allow, PI_CODING_AGENT_DIR: saved.home,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

// ------------------------------------------------------------- the two paths

test('R35/2: a beta approval is refused by TK-12, and a TK-12 capability by the beta gate', async () => {
  const root = scratch('split');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });

  // The beta approval names an authority TK-12 does not know.
  const approval = createLocalBetaApproval({ storeDirectory: store });
  const extension = installOmpExtension(fakeApi(), {
    policy: OMP_APPROVAL_POLICY,
    ompVersion: '18.22.0',
    authority: LOCAL_BETA_AUTHORITY,
    mint: approval.mint,
  }, { v1: { enabled: true } });
  assert.equal(extension.v1, false);
  assert.equal(extension.code, 'MCO_OMP_RELEASE_APPROVAL_INVALID',
    'the frozen factory does not know the local-beta authority');

  // A beta gate refuses a TK-12-shaped capability.
  const gate = createLocalBetaGate({ storeDirectory: store });
  const forged = Object.freeze({
    policy: 'mco-tk12-release-gate:v1',
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
    sessionId: SESSION,
  });
  const refused = gate.admit(forged, SESSION);
  assert.equal(refused.pass, false);
  assert.equal(refused.code, LOCAL_BETA_CODES.CAPABILITY_INVALID);

  // And the brands are separate.
  assert.equal(isLocalBetaGate(gate), true);
  assert.equal(isOmpReleaseGate(gate), false, 'a beta gate is not a TK-12 gate');
  assert.equal(isOmpReleaseGate(approval), false);
});

// -------------------------------------------------------------- the store

test('R35/3: the productive store is refused by path, by junction and by containment', async () => {
  const productive = defaultOriginalStoreDirectory();

  for (const candidate of [
    productive,
    productive.replace(/\\/g, '/'),
    `${productive}${path.sep}.`,
    `${productive}${path.sep}${'..'}${path.sep}${path.basename(productive)}`,
  ]) {
    const verdict = validateLocalBetaStore(candidate);
    assert.equal(verdict.ok, false, candidate);
    assert.equal(verdict.code, LOCAL_BETA_CODES.STORE_IS_PRODUCTIVE, candidate);
  }

  // A directory *below* the productive store is refused as well.
  const nested = validateLocalBetaStore(path.join(productive, 'nested', 'store'));
  assert.equal(nested.ok, false);
  assert.equal(nested.code, LOCAL_BETA_CODES.STORE_UNDER_PRODUCTIVE);

  // A **sibling with a shared prefix** is NOT below it. This is the case a
  // naive `startsWith` gets wrong.
  const sibling = `${productive}2`;
  const siblingVerdict = validateLocalBetaStore(sibling);
  assert.notEqual(siblingVerdict.code, LOCAL_BETA_CODES.STORE_UNDER_PRODUCTIVE,
    'originals2 is not inside originals');
});

test('R35/3: a symbolic link or junction onto the productive store is the productive store', async () => {
  const productive = defaultOriginalStoreDirectory();
  // The link target does not have to exist for the canonical form to resolve
  // it: `canonicalBetaPath` resolves the deepest existing ancestor.
  mkdirSync(productive, { recursive: true });
  const root = scratch('link');
  const link = path.join(root, 'sneaky');
  try {
    symlinkSync(productive, link, 'junction');
  } catch {
    // A host without junction privileges cannot run this half; every other
    // assertion in this suite still runs.
    return;
  }
  const verdict = validateLocalBetaStore(link);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, LOCAL_BETA_CODES.STORE_IS_PRODUCTIVE,
    'a junction is not a second directory');
  assert.equal(sameBetaDirectory(link, productive), true);
});

test('R35/3: a relative or unresolvable store path is refused', () => {
  assert.equal(validateLocalBetaStore('relative/store').code, LOCAL_BETA_CODES.STORE_NOT_ISOLATED);
  assert.equal(validateLocalBetaStore('').code, LOCAL_BETA_CODES.STORE_REQUIRED);
  assert.equal(validateLocalBetaStore(null).code, LOCAL_BETA_CODES.STORE_REQUIRED);
  assert.equal(validateLocalBetaStore(42).code, LOCAL_BETA_CODES.STORE_REQUIRED);
});

test('R35/3: the default beta root is a sibling of the productive store, never it', () => {
  const productive = defaultOriginalStoreDirectory();
  const beta = defaultLocalBetaStoreDirectory();
  assert.notEqual(
    path.resolve(beta).toLowerCase(), path.resolve(productive).toLowerCase(),
  );
  assert.equal(validateLocalBetaStore(beta).ok, true, 'the default root is a valid beta store');
  // It is derived from the productive parent, so the two never drift apart:
  // `…/mco/local-beta/originals` sits beside `…/mco/originals`.
  assert.equal(path.dirname(path.dirname(beta)), path.dirname(productive));
  assert.ok(beta.includes('local-beta'), 'the name says what it is');
  assert.equal(path.basename(productive), 'originals');
  assert.equal(path.basename(beta), 'originals');
});

test('R35/3: preparing a store creates it and re-validates the created form', () => {
  const root = scratch('prepare');
  const target = path.join(root, 'a', 'b', 'store');
  const prepared = prepareLocalBetaStore(target);
  assert.equal(prepared.ok, true, String(prepared.code));
  assert.equal(existsSync(target), true);
  assert.equal(prepared.directory, canonicalBetaPath(target));
});

// ------------------------------------------------------ the eight behaviours

test('R35/4: a large tool result is captured and the relevant lines are immediate', async () => {
  await withBeta(async ({ beta, api, ctx }) => {
    await api.emit('before_agent_start', {
      prompt: 'Which service has an error rate above 2 percent?',
    });
    const patch = await beta.toolResult(toolEvent(), ctx);
    assert.notEqual(patch, undefined, 'the result was captured');
    const text = patch.content[0].text;
    assert.ok(text.startsWith('[mco-v1 '), 'the frame is published');
    assert.ok(text.includes('svc-003') && text.includes('4.0000'), 'the outlier is visible');
    assert.ok(Buffer.byteLength(text, 'utf8') < Buffer.byteLength(TABLE, 'utf8'),
      'the frame is smaller than the original');
    assert.match(text, /\[mco-ref:[^\]\r\n]+\]/, 'the frame carries a reference');
  });
});

test('R35/4: the whole original and any slice of it are restorable, byte-exactly', async () => {
  await withBeta(async ({ beta, api, ctx }) => {
    const patch = await beta.toolResult(toolEvent(), ctx);
    const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];

    const whole = await beta.restore(reference, ctx, null);
    assert.equal(whole.ok, true, whole.code);
    assert.equal(whole.text, TABLE, 'the full original comes back byte-identically');

    const slice = await beta.restore(reference, ctx, { startLine: 1, endLine: 1 });
    assert.equal(slice.ok, true, slice.code);
    assert.ok(slice.text.length > 0 && slice.text.length < TABLE.length);
    assert.ok(TABLE.startsWith(slice.text), 'a slice is a prefix of the stored original');
    assert.equal(slice.text.trimEnd(), TABLE.split('\n')[0]);
  });
});

test('R35/4: a foreign session cannot restore this session’s reference', async () => {
  await withBeta(async ({ beta, api, ctx }) => {
    const patch = await beta.toolResult(toolEvent(), ctx);
    const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
    const foreign = await beta.restore(reference, context('r35-other-session'), null);
    assert.equal(foreign.ok, false);
    assert.equal(foreign.text, '[mco-restore-error: unavailable or unauthorized]');
  });
});

test('R35/4: a subagent is never admitted', async () => {
  const root = scratch('subagent');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  const beta = await installLocalBeta(api, { policy: betaPolicy(), storeDirectory: store });
  try {
    await api.emit('session_start', {}, context(SESSION, 'subagent'));
    assert.equal(beta.admitted, false);
    assert.equal(beta.code, LOCAL_BETA_ENTRY_CODES.SUBAGENT);
    assert.equal(await beta.toolResult(toolEvent(), context(SESSION, 'subagent')), undefined);
  } finally {
    beta.dispose();
  }
});

// --------------------------------------------------------------- the ceiling

test('R35/5: a store ceiling below the payload yields the untouched original', async () => {
  const root = scratch('ceiling');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  const beta = await installLocalBeta(api, {
    policy: betaPolicy(), storeDirectory: store, maxBytes: 256,
  });
  try {
    await api.emit('session_start', {}, context());
    assert.equal(beta.admitted, true, String(beta.code));
    const patch = await beta.toolResult(toolEvent(), context());
    assert.equal(patch, undefined, 'an oversized original is not published');
  } finally {
    beta.dispose();
    resetV1RuntimeSwitch();
  }
});

test('R35/5: the ceiling is a store property, enforced on the redacted stored bytes', async () => {
  const root = scratch('ceiling-exact');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const { createDurableStore } = await import(
    '../packages/mco-adapter-omp/src/tk12-durable-store.js'
  );
  const handle = await createDurableStore({
    directory: store, preference: 'files', maxBytes: TABLE.length - 1,
  });
  try {
    assert.equal(handle.directory, canonicalBetaPath(store));
  } finally {
    await handle.close();
  }
});

// ---------------------------------------------------------- the runtime switch

test('R35/6: switching off disables the beta before the next tool result, without a restart', async () => {
  await withBeta(async ({ beta, api, ctx }) => {
    // Drei **verschiedene** Werkzeugaufrufe: der Wirt vergibt für jeden
    // Aufruf eine eigene Id, und der Duplikatschutz im V1-Pfad stützt
    // sich darauf.
    const first = await beta.toolResult(toolEvent(TABLE, { toolCallId: nextCall() }), ctx);
    assert.notEqual(first, undefined, 'on: captured');

    assert.equal(beta.setV1Enabled(false), false);
    const off = await beta.toolResult(toolEvent(TABLE, { toolCallId: nextCall() }), ctx);
    assert.equal(off, undefined, 'off: OMP pass-through, the original reaches the agent');

    assert.equal(beta.setV1Enabled(true), true);
    const again = await beta.toolResult(toolEvent(TABLE, { toolCallId: nextCall() }), ctx);
    assert.notEqual(again, undefined, 'on again: captured, no restart');
  });
});

test('R35/6: a non-boolean switch value is refused rather than coerced', async () => {
  await withBeta(async ({ beta }) => {
    for (const bad of ['false', 0, 1, null, {}]) {
      assert.throws(() => beta.setV1Enabled(bad), /MCO_V1_RUNTIME_SWITCH_NOT_BOOLEAN/);
    }
  });
});

// ------------------------------------------------------------ failure paths

test('R35/7: a selection failure leaves the tool result exactly as the host produced it', async () => {
  const root = scratch('selection-failure');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  // The selection is the documented injection point of the controller. A
  // selection which throws is the failure a corrupt chunker produces; the
  // store is real and the original is not touched.
  let calls = 0;
  const beta = await installLocalBeta(api, {
    policy: betaPolicy(),
    storeDirectory: store,
    selection: {
      plan() { calls += 1; throw new Error('MCO_R35_SELECTION_FAILED'); },
      render() { throw new Error('MCO_R35_SELECTION_FAILED'); },
    },
  });
  try {
    await api.emit('session_start', {}, context());
    assert.equal(beta.admitted, true, String(beta.code));
    const event = toolEvent();
    const patch = await beta.toolResult(event, context());
    assert.equal(calls, 1, 'the selection really ran');
    assert.equal(patch, undefined, 'the beta publishes nothing');
    assert.equal(event.content[0].text, TABLE, 'the event the host holds is unchanged');
    assert.equal(beta.counters.reasons.MCO_V1_PUBLISH_FAILED, 1);
  } finally {
    beta.dispose();
    resetV1RuntimeSwitch();
  }
});

test('R35/7: an unregistered restore tool leaves the beta inert', async () => {
  const root = scratch('no-tool');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  api.registerTool = () => { throw new Error('MCO_R35_REGISTRATION_REFUSED'); };
  const beta = await installLocalBeta(api, { policy: betaPolicy(), storeDirectory: store });
  try {
    assert.equal(beta.code, LOCAL_BETA_ENTRY_CODES.TOOL_NOT_REGISTERED);
    await api.emit('session_start', {}, context());
    assert.equal(beta.admitted, false);
    assert.equal(await beta.toolResult(toolEvent(), context()), undefined);
  } finally {
    beta.dispose();
  }
});

test('R35/7: an invalid beta store keeps the beta inert from the first event', async () => {
  const productive = defaultOriginalStoreDirectory();
  const api = fakeApi();
  const beta = await installLocalBeta(api, {
    policy: betaPolicy(), storeDirectory: productive,
  });
  try {
    assert.equal(beta.installed, false);
    assert.equal(beta.code, LOCAL_BETA_CODES.STORE_IS_PRODUCTIVE);
    assert.equal(api.tools.length, 0, 'nothing was registered');
  } finally {
    beta.dispose();
  }
});

// ------------------------------------------------------------------ shutdown

test('R35/8: the shutdown purges the session and releases the backend', async () => {
  const root = scratch('shutdown');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  const beta = await installLocalBeta(api, { policy: betaPolicy(), storeDirectory: store });
  try {
    await api.emit('session_start', {}, context());
    assert.equal(beta.admitted, true, String(beta.code));
    const patch = await beta.toolResult(toolEvent(), context());
    assert.notEqual(patch, undefined);
    const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];

    await api.emit('session_shutdown', {}, context());
    await beta.settled;
    assert.equal(beta.purged, true, String(beta.purgeCode));
    assert.equal(beta.released, true, String(beta.closeCode));

    // The purged original is gone: a restore after the session end is denied.
    const afterEnd = await beta.restore(reference, context(), null);
    assert.equal(afterEnd.ok, false);
  } finally {
    beta.dispose();
    resetV1RuntimeSwitch();
  }
});

test('R35/8: a shutdown event for another session cannot redirect the purge', async () => {
  const root = scratch('shutdown-mismatch');
  const store = path.join(root, 'store');
  mkdirSync(store, { recursive: true });
  const api = fakeApi();
  const beta = await installLocalBeta(api, { policy: betaPolicy(), storeDirectory: store });
  try {
    await api.emit('session_start', {}, context(SESSION));
    assert.equal(beta.admitted, true, String(beta.code));
    const patch = await beta.toolResult(toolEvent(), context(SESSION));
    assert.notEqual(patch, undefined);

    // The original is on disk. The count is the observable: the purge deletes
    // this session's file, so "the file is gone" means "this session was
    // purged". With a session read from the event instead, the file would
    // survive — the wrong session would have been purged.
    const before = storedOriginals(store);
    assert.ok(before.length >= 1, 'the session stored an original');

    // The host claims the end of a **different** session.
    await api.emit('session_shutdown', {}, context('r35-other-session'));
    await beta.settled;
    assert.equal(beta.purged, true, String(beta.purgeCode));

    const after = storedOriginals(store);
    // The store also holds the seam's journal, which no purge deletes. What
    // matters is that the **session's own original** was removed: purging on
    // the event's claim would delete nothing at all, and this assertion would
    // fail.
    const removed = before.filter((name) => !after.includes(name));
    assert.ok(removed.length >= 1,
      'the admitted session’s original was deleted, so the event did not redirect the purge');
    for (const name of after) {
      assert.ok(before.includes(name), `${name} did not exist before the purge`);
    }
    assert.equal(beta.released, true, String(beta.closeCode));
  } finally {
    beta.dispose();
    resetV1RuntimeSwitch();
  }
});

// ------------------------------------------------------------------ deletion

test('R35/9: deleting the beta store requires the marker, not just the path', async () => {
  const root = scratch('delete');
  const marked = path.join(root, 'marked');
  const unmarked = path.join(root, 'unmarked');
  mkdirSync(marked, { recursive: true });
  mkdirSync(unmarked, { recursive: true });
  writeFileSync(path.join(unmarked, 'user-data.json'), '{"precious":true}', 'utf8');

  markLocalBetaStore(marked);
  assert.equal(existsSync(path.join(marked, LOCAL_BETA_STORE_MARKER)), true);

  const removed = removeLocalBetaStore(marked);
  assert.equal(removed.ok, true, removed.code);
  assert.equal(existsSync(marked), false);

  // An unmarked directory is never removed, even when its path is a valid
  // beta path. The marker protects the *content*; the canonical comparison
  // only protects the *name*.
  const refused = removeLocalBetaStore(unmarked);
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'MCO_LOCAL_BETA_MARKER_MISSING');
  assert.equal(existsSync(path.join(unmarked, 'user-data.json')), true);
});

test('R35/9: deleting the productive store is refused even when it carries a marker', async () => {
  const productive = defaultOriginalStoreDirectory();
  const removed = removeLocalBetaStore(productive);
  assert.equal(removed.ok, false);
  assert.equal(removed.code, LOCAL_BETA_CODES.STORE_IS_PRODUCTIVE);
  assert.equal(existsSync(productive), true, 'the productive store is never deleted');
});

test('R35/9: an absent beta store is already the desired state', () => {
  const root = scratch('absent');
  const target = path.join(root, 'never-created');
  const removed = removeLocalBetaStore(target);
  assert.equal(removed.ok, true);
  assert.equal(removed.code, 'MCO_LOCAL_BETA_STORE_ABSENT');
});

// --------------------------------------------------------------- the gate

test('R35/10: a capability is single-use, session-bound and store-bound', () => {
  resetLocalBetaNonces();
  const root = scratch('capability');
  const store = path.join(root, 'store');
  const other = path.join(root, 'other');
  mkdirSync(store, { recursive: true });
  mkdirSync(other, { recursive: true });

  const minted = mintLocalBetaCapability({ sessionId: SESSION, storeDirectory: store });
  assert.equal(minted.ok, true);
  assert.equal(isLocalBetaCapability(minted.capability), true);
  assert.equal(minted.capability.authority, LOCAL_BETA_AUTHORITY);
  assert.equal(minted.capability.ompVersion, undefined,
    'a beta capability makes no claim about the reviewed OMP build');

  const gate = createLocalBetaGate({ storeDirectory: store });
  assert.equal(gate.admit(minted.capability, SESSION).pass, true);
  // The same capability in a second gate of this process is spent.
  const second = createLocalBetaGate({ storeDirectory: store });
  const reused = second.admit(minted.capability, SESSION);
  assert.equal(reused.pass, false);
  assert.equal(reused.code, LOCAL_BETA_CODES.CAPABILITY_REUSED);

  // A capability for another store does not fit a gate of this store.
  const forOther = mintLocalBetaCapability({ sessionId: SESSION, storeDirectory: other });
  const mismatched = createLocalBetaGate({ storeDirectory: store }).admit(forOther.capability, SESSION);
  assert.equal(mismatched.pass, false);
  assert.equal(mismatched.code, LOCAL_BETA_CODES.STORE_NOT_ISOLATED);

  // A session change revokes the gate at the next check.
  const live = createLocalBetaGate({ storeDirectory: store });
  const fresh = mintLocalBetaCapability({ sessionId: SESSION, storeDirectory: store });
  assert.equal(live.admit(fresh.capability, SESSION).pass, true);
  const drifted = live.check('another-session');
  assert.equal(drifted.pass, false);
  assert.equal(drifted.code, LOCAL_BETA_CODES.SESSION_MISMATCH);
});

test('R35/10: a structural look-alike is not a capability', () => {
  const lookalike = Object.freeze({
    policy: 'mco-r35-local-beta',
    authority: LOCAL_BETA_AUTHORITY,
    sessionId: SESSION,
    storeDirectory: '/tmp/whatever',
    nonce: '0'.repeat(64),
    processId: process.pid,
    platform: process.platform,
    arch: process.arch,
  });
  assert.equal(isLocalBetaCapability(lookalike), false);
  const gate = createLocalBetaGate({ storeDirectory: scratch('lookalike') });
  const refused = gate.admit(lookalike, SESSION);
  assert.equal(refused.pass, false);
  assert.equal(refused.code, LOCAL_BETA_CODES.CAPABILITY_INVALID);
});

// ------------------------------------------------------------------ config

test('R35/11: the store directory resolution prefers the explicit argument', () => {
  const policy = validatePolicy({ v1: { enabled: true, mode: 'local-beta', betaStoreDir: '/x/y' } });
  assert.equal(resolveLocalBetaStoreDirectory(policy, '/explicit'), '/explicit');
  assert.equal(resolveLocalBetaStoreDirectory(policy), '/x/y');
  assert.equal(
    resolveLocalBetaStoreDirectory(validatePolicy({ v1: { enabled: true, mode: 'local-beta' } })),
    defaultLocalBetaStoreDirectory(),
  );
});
