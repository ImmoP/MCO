/**
 * TK-12 — the shutdown **completion** covers the whole barrier.
 *
 * OMP dispatches `session_shutdown` as a notification: it does not wait
 * for the handlers. A harness therefore awaits the extension's own
 * `settled` promise to learn whether the store was purged and released.
 *
 * The settlement used to be resolved by **every** shutdown handler. A
 * second `session_shutdown` which arrived while the first one was still
 * running resolved it immediately — so `settled` answered while the
 * initialization was still being finished and the store was still open.
 * A harness which trusts the settlement then read a half-finished
 * teardown as a finished one.
 *
 * These tests pin the corrected behaviour:
 *
 *   1. two concurrent shutdowns with a **delayed** `createStore()`;
 *   2. two concurrent shutdowns with a **delayed** `close()`;
 *   3. the settlement resolves only after the whole barrier.
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createDurableStore } from '../src/tk12-durable-store.js';
import { mkdirSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createOmpLaboratoryApproval } from '../src/tk12-laboratory-authority.js';
import { installOmpExtension } from '../src/tk12-omp-extension.js';

const SESSION = 'tk12-shutdown-completion-session';
const RESTORE_TOOL = 'mco_restore_original';

const LABORATORY_HOME = path.join(tmpdir(), 'tk12-shutdown-completion-laboratory');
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

/** A directory which really exists. */
function isolatedDirectory(tag) {
  const directory = path.join(tmpdir(), 'tk12-shutdown-completion-' + tag + '-'
    + Math.random().toString(36).slice(2, 10));
  mkdirSync(directory, { recursive: true });
  TEMPORARY.push(directory);
  return directory;
}

/**
 * Waits until `predicate` holds.
 *
 * The barrier is observed, not guessed: a fixed sleep would either be
 * too short on a slow host (and fail the test spuriously) or too long
 * (and hide the race the test is about).
 *
 * @param {() => boolean} predicate the condition to wait for
 * @param {number} [timeoutMs] the upper bound
 */
async function waitFor(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('the awaited condition did not hold in time');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

/**
 * A store double around the **real** durable store.
 *
 * The real store is used because the adapter needs the real seam
 * interface; only the `close()` is wrapped, so the release can be
 * delayed and observed. The delay is what makes the barrier observable:
 * a shutdown which resolves the settlement while the release is still
 * running is caught.
 */
async function storeDouble({ directory, events, closeDelayMs = 0, closeGate = null }) {
  const handle = await createDurableStore({ directory, preference: 'files' });
  return Object.freeze({
    store: handle.store,
    directory: handle.directory,
    close: async () => {
      events.push('close-begin');
      if (closeGate !== null) await closeGate;
      if (closeDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, closeDelayMs));
      events.push('close-end');
      return handle.close();
    },
  });
}

test('two concurrent shutdowns with a delayed createStore settle only after the barrier', async () => {
  const events = [];
  let releaseStore;
  const storePending = new Promise((resolve) => { releaseStore = resolve; });
  const directory = isolatedDirectory('delayed-create');

  const api = fakeApi();
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: directory,
    createStore: async (opened) => {
      events.push('store-created');
      await storePending;
      events.push('store-delivered');
      return storeDouble({ directory: opened, events });
    },
  });

  // The initialization is inside `createStore()`.
  const start = api.emit('session_start', {}, mainContext());
  await waitFor(() => events.includes('store-created'));

  // Two shutdowns, one after the other, while the initialization runs.
  const first = api.emit('session_shutdown', {}, mainContext());
  const second = api.emit('session_shutdown', {}, mainContext());

  // The settlement must **not** have resolved yet: the initialization is
  // still running and the store was never opened.
  let settled = false;
  void report.settled.then(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(settled, false, 'the settlement must not resolve before the barrier is processed');

  // The delayed backend arrives after the shutdown began.
  releaseStore();
  await first;
  await second;
  await start;
  await report.settled;

  // The settlement resolved only now, and the answers are final.
  assert.equal(settled, true);
  assert.equal(report.opened, false, 'the store must not be opened behind the shutdown');
  assert.equal(report.admitted, false);
  assert.equal(report.code, 'MCO_OMP_INIT_CLOSED');
  // The store was never opened: nothing was purged and no session was
  // deleted. The backend which arrived late was released again — no
  // uncontrolled resource remains.
  assert.equal(report.purged, false, 'nothing may be purged');
  assert.equal(events.includes('purge'), false, 'nothing may be purged');
  assert.equal(events.includes('close-end'), true, 'the late backend must be released');
});

test('two concurrent shutdowns with a delayed close settle only after the release', async () => {
  const events = [];
  let releaseClose;
  const closeGate = new Promise((resolve) => { releaseClose = resolve; });
  const directory = isolatedDirectory('delayed-close');

  const api = fakeApi();
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: directory,
    createStore: async (opened) => storeDouble({ directory: opened, events, closeGate }),
  });

  await api.emit('session_start', {}, mainContext());
  assert.equal(report.opened, true);

  // The first shutdown begins and blocks inside `close()`. The barrier is
  // observed, not guessed: the purge and the drain run before the
  // release, and their duration is not fixed.
  const first = api.emit('session_shutdown', {}, mainContext());
  await waitFor(() => events.includes('close-begin'));

  // The second shutdown arrives while the release is still running.
  const second = api.emit('session_shutdown', {}, mainContext());

  // The settlement must **not** have resolved: the release is still
  // running and the backend is still held.
  let settled = false;
  void report.settled.then(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(settled, false, 'the settlement must not resolve while the release runs');
  assert.equal(report.released, false, 'the release is not confirmed yet');

  // The release finishes.
  releaseClose();
  await first;
  await second;
  await report.settled;

  assert.equal(settled, true);
  assert.equal(report.purged, true, 'the purge must have happened');
  assert.equal(report.released, true, 'the release must have happened');
  assert.equal(events.includes('close-end'), true);
  // The release ran **once**: the second shutdown did not repeat it.
  assert.equal(events.filter((event) => event === 'close-begin').length, 1,
    'the release must not run twice');
});

test('a shutdown after a finished teardown keeps the settlement resolved', async () => {
  const events = [];
  const directory = isolatedDirectory('after');
  const api = fakeApi();
  const report = installOmpExtension(api, createOmpLaboratoryApproval(), {
    storeDirectory: directory,
    createStore: async (opened) => storeDouble({ directory: opened, events }),
  });

  await api.emit('session_start', {}, mainContext());
  await api.emit('session_shutdown', {}, mainContext());
  await report.settled;
  assert.equal(report.purged, true);
  assert.equal(report.released, true);

  // A late shutdown does not repeat the work and does not break the
  // settlement.
  await api.emit('session_shutdown', {}, mainContext());
  await report.settled;
  assert.equal(events.filter((event) => event === 'close-begin').length, 1,
    'the release must not run twice');
  assert.equal(report.released, true);
});
