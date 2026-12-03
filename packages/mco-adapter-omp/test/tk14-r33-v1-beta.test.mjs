/**
 * TK-14/R33 — the MCO-V1 **local beta** at the host seam.
 *
 * These tests exercise the beta entry point (`tk14-v1-beta-entry.js`) against
 * the **real** production factory, the real laboratory authority and the real
 * durable store. They are deterministic and offline.
 *
 * The properties pinned here are exactly the R33 acceptance list:
 *
 * 1. default `false` leaves the previous behaviour untouched;
 * 2. an explicit opt-in makes V1 process a large tool result;
 * 3. the relevant information is available immediately;
 * 4. the whole original can be restored;
 * 5. the runtime switch works without a restart;
 * 6. a store or selection failure yields the untouched original;
 * 7. the session isolation stays in force.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { validatePolicy } from '@mco/config';

import { installV1Beta, resolveBetaConfiguration, V1_BETA_CODES } from '../src/tk14-v1-beta-entry.js';
import { createDurableStore } from '../src/tk12-durable-store.js';
import {
  LABORATORY_ALLOW_MARKER,
  LABORATORY_ALLOW_VARIABLE,
  LABORATORY_HOME_VARIABLE,
} from '../src/tk12-release-gate.js';
import { resetV1RuntimeSwitch } from '../src/tk14-v1-runtime-switch.js';

const SESSION = 'tk33-beta-session';
const CALL = 'call_tk33_beta';

/**
 * A metrics table with three outliers.
 *
 * It is big enough to cross **every** size gate: the V1 minimum
 * (`MCO_V1_MIN_BYTES`), the selective threshold (`MCO_V1_SELECTIVE_MIN_BYTES`,
 * 4 KiB) and the diagnosis minimum. A fixture below the selective
 * threshold would be **bypassed** by design — the excerpt path would never
 * be reached and the test would prove nothing.
 */
const TABLE = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 180 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 7 ? 41 : index === 23 ? 58 : index === 41 ? 62 : (index % 4);
    const rate = index === 7 ? 4.0000 : index === 23 ? 3.4991 : index === 41 ? 2.1129 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
].join('\n') + '\n';

const PROMPT = 'Name every service whose ERROR_RATE is above 2 percent.';

/** The isolated laboratory home. It is a **real** directory, not a name. */
let laboratoryHome = null;
let isolationRoot = null;

function enterLaboratory() {
  isolationRoot = path.join(tmpdir(), `mco-r33-${Math.random().toString(36).slice(2, 10)}`);
  laboratoryHome = path.join(isolationRoot, 'agent');
  mkdirSync(laboratoryHome, { recursive: true });
  process.env[LABORATORY_ALLOW_VARIABLE] = LABORATORY_ALLOW_MARKER;
  process.env[LABORATORY_HOME_VARIABLE] = laboratoryHome;
  return { root: isolationRoot, home: laboratoryHome };
}

function leaveLaboratory() {
  delete process.env[LABORATORY_ALLOW_VARIABLE];
  delete process.env[LABORATORY_HOME_VARIABLE];
}

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    zod: {
      string: () => ({ schemaKind: 'string', optional() { return { schemaKind: 'string', optional: true }; } }),
      number: () => ({ schemaKind: 'number', optional() { return { schemaKind: 'number', optional: true }; } }),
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

function mainContext(id = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => id } };
}

/**
 * The `details` shape the safe patch demands.
 *
 * The patch replaces `trace` with a static marker, so the container must be
 * exactly the four known fields: an unrecognised shape is not patchable and
 * the V1 path correctly declines.
 */
const DETAILS = Object.freeze({
  wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
  trace: { v: 1, script: 'node test-module.js', history: [{ text: TABLE }], units: [] },
});

/**
 * A tool result event.
 *
 * Every call gets its **own** tool call id, the way the real host names
 * them: one identifier per call, never reused. A reused id would make the
 * V1 path's duplicate guard treat a **new** call as a repeat of the last
 * one, which is exactly the confusion the guard exists to prevent.
 */
let callSequence = 0;
function toolResult(overrides = {}) {
  callSequence += 1;
  return {
    type: 'tool_result',
    toolName: 'read',
    toolCallId: `${CALL}_${callSequence}`,
    isError: false,
    content: [{ type: 'text', text: TABLE }],
    details: DETAILS,
    input: { path: 'metrics.txt' },
    ...overrides,
  };
}

/** An isolated durable store factory, as the extension demands. */
function storeFactory() {
  const directories = [];
  const factory = async (directory) => {
    directories.push(directory);
    return createDurableStore({ directory, preference: 'files' });
  };
  factory.cleanup = async () => {
    for (const directory of directories) {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  };
  return factory;
}

function storeDirectory(name = 'store') {
  const directory = path.join(isolationRoot, name);
  mkdirSync(directory, { recursive: true });
  return directory;
}

/**
 * Boots a beta session: install, admit, capture the intention.
 *
 * @param {object} [options]
 * @returns {Promise<object>}
 */
async function bootBeta(options = {}) {
  const api = fakeApi();
  const store = storeFactory();
  const beta = await installV1Beta(api, {
    policy: validatePolicy({ v1: { enabled: true } }),
    storeDirectory: storeDirectory(),
    createStore: store,
    ...options,
  });
  assert.equal(beta.installed, true, String(beta.betaCode));
  await api.emit('session_start', {}, mainContext());
  assert.equal(beta.extension.admitted, true, String(beta.extension.code));
  // The intention of the current run, as the host would deliver it.
  await api.emit('before_agent_start', { prompt: PROMPT }, mainContext());
  return { api, beta, store };
}

/**
 * Runs a test body inside a fresh laboratory and cleans up unconditionally.
 *
 * `bootBeta()` asserts internally, so calling it after `enterLaboratory()`
 * and only *then* opening a `try` would leak the laboratory environment into
 * every later test in this process when the bootstrap fails. The cleanup
 * therefore wraps the bootstrap as well.
 *
 * @param {(booted: object) => Promise<void>} body
 * @param {object} [options] forwarded to {@link bootBeta}
 */
async function withBeta(body, options = {}) {
  enterLaboratory();
  let booted = null;
  try {
    booted = await bootBeta(options);
    await body(booted);
  } finally {
    // `dispose()` gives the process-global switch claim back; the store is
    // released separately because it outlives the switch.
    if (booted !== null) booted.beta.dispose();
    if (booted !== null) await booted.store.cleanup();
    leaveLaboratory();
    resetV1RuntimeSwitch();
  }
}

/* ===================================================================== *
 * 1 — the default keeps the previous behaviour
 * ===================================================================== */

test('R33/1: a default configuration installs nothing at all', async () => {
  enterLaboratory();
  try {
    const api = fakeApi();
    const beta = await installV1Beta(api, { policy: validatePolicy({}) });
    assert.equal(beta.installed, false);
    assert.equal(beta.v1, false);
    assert.equal(beta.betaCode, V1_BETA_CODES.DISABLED);
    // The host registered no handler: the extension was never installed.
    assert.equal(api.handlers.size, 0, 'a disabled beta must not touch the host');
    // Asking to switch something on which was never installed is refused.
    assert.equal(beta.setV1Enabled(true), false);
  } finally {
    leaveLaboratory();
    resetV1RuntimeSwitch();
  }
});

test('R33/1: the default decision is "disabled", independent of the environment', async () => {
  // Even inside a laboratory, a policy without the opt-in is inert. The
  // laboratory makes V1 *possible*; the configuration makes it *true*.
  enterLaboratory();
  try {
    const decision = await resolveBetaConfiguration({ policy: validatePolicy({}) });
    assert.equal(decision.active, false);
    assert.equal(decision.code, V1_BETA_CODES.DISABLED);
  } finally {
    leaveLaboratory();
    resetV1RuntimeSwitch();
  }
});

test('R33/1: an opt-in outside the isolated laboratory refuses to install', async () => {
  // No marker, no isolated home: the beta refuses rather than falling back
  // to the release path, which has no trust basis.
  leaveLaboratory();
  try {
    const api = fakeApi();
    const beta = await installV1Beta(api, { policy: validatePolicy({ v1: { enabled: true } }) });
    assert.equal(beta.installed, false);
    assert.equal(beta.betaCode, V1_BETA_CODES.NOT_ISOLATED);
    assert.equal(api.handlers.size, 0);
  } finally {
    resetV1RuntimeSwitch();
  }
});

/* ===================================================================== *
 * 2, 3, 4 — the opt-in processes a large result and stays restorable
 * ===================================================================== */

test('R33/2-4: an explicit opt-in publishes an excerpt and the whole original restores', async () => {
  await withBeta(async ({ api, beta }) => {
    assert.equal(beta.v1, true);
    const patch = await api.emit('tool_result', toolResult(), mainContext());
    assert.ok(patch, 'a large tool result must be intercepted');
    const published = patch.content[0].text;

    // (2) V1 processed the tool result.
    assert.ok(published.startsWith('[mco-v1 '), 'the excerpt carries the V1 frame');
    // (3) The relevant information is there immediately: the outliers and
    // their rates are visible without a restore.
    for (const id of ['svc-007', 'svc-023', 'svc-041']) {
      assert.ok(published.includes(id), `${id} must be visible without a restore`);
    }
    assert.ok(published.includes('4.0000'));
    assert.ok(published.length < TABLE.length, 'the excerpt is smaller than the original');

    // (4) The reference restores the complete original, byte for byte.
    const reference = published.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0];
    assert.ok(reference, 'the excerpt carries a reference');
    const tool = api.tools.find((entry) => entry.name === 'mco_restore_original');
    assert.ok(tool, 'the restore tool is registered');
    const read = await tool.execute(CALL, { reference }, null, null, mainContext());
    assert.equal(read.isError, false, read.content?.[0]?.text);
    assert.equal(read.content[0].text, TABLE, 'the whole original is restored');
  });
});

/* ===================================================================== *
 * 5 — the runtime switch, without a restart
 * ===================================================================== */

test('R33/5: switching off returns the untouched original, switching on resumes', async () => {
  await withBeta(async ({ api, beta }) => {
    // On: the hook publishes.
    const first = await api.emit('tool_result', toolResult(), mainContext());
    assert.ok(first, 'the beta publishes while it is on');

    // Off: the hook is a pass-through. `undefined` is OMP's "not handled",
    // so the host keeps its own tool result byte for byte.
    assert.equal(beta.setV1Enabled(false), false);
    assert.equal(beta.v1RuntimeEnabled, false);
    const event = toolResult();
    const snapshot = JSON.stringify(event);
    const passed = await api.emit('tool_result', event, mainContext());
    assert.equal(passed, undefined, 'a switched-off beta must not handle the event');
    assert.equal(JSON.stringify(event), snapshot, 'the event is not mutated');

    // Back on: no restart, and the next event is handled again.
    assert.equal(beta.setV1Enabled(true), true);
    const again = await api.emit('tool_result', toolResult(), mainContext());
    assert.ok(again, 'switching back on resumes the beta');
  });
});

test('R33/5: the switch refuses a non-boolean instead of guessing', async () => {
  await withBeta(async ({ beta }) => {
    assert.throws(() => beta.setV1Enabled('false'), /MCO_V1_RUNTIME_SWITCH_NOT_BOOLEAN/);
    assert.throws(() => beta.setV1Enabled(0), /MCO_V1_RUNTIME_SWITCH_NOT_BOOLEAN/);
    // A refused call must not have changed the state.
    assert.equal(beta.v1RuntimeEnabled, true);
  });
});

/* ===================================================================== *
 * 6 — a failure yields the original
 * ===================================================================== */

test('R33/6: a persist failure yields the untouched original, never a partial frame', async () => {
  const api = fakeApi();
  // A **real** redacted store whose journal writes succeed — so the session
  // is admitted and recovery passes — but whose **content** writes are
  // refused. This is the case that matters: a publish whose bytes were never
  // stored would hand the agent a reference it can never redeem.
  const { createMemoryBackend, createRedactedStore, STORE_MODES, JOURNAL_ID } = await import('@mco/core');
  const memory = createMemoryBackend();
  const backend = {
    async write(entry) {
      if (entry.id !== JOURNAL_ID) throw new Error('content write refused');
      return memory.write(entry);
    },
    read: (id) => memory.read(id),
    remove: (id) => memory.remove(id),
    list: () => memory.list(),
    has: (id) => memory.has(id),
  };
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  let beta;
  enterLaboratory();
  try {
    const directory = storeDirectory();
    beta = await installV1Beta(api, {
      policy: validatePolicy({ v1: { enabled: true } }),
      storeDirectory: directory,
      createStore: async () => ({
        store, close: async () => true, directory: path.resolve(directory),
      }),
    });
    await api.emit('session_start', {}, mainContext());
    assert.equal(beta.extension.admitted, true, String(beta.extension.code));
    await api.emit('before_agent_start', { prompt: PROMPT }, mainContext());

    const event = toolResult();
    const snapshot = JSON.stringify(event);
    const patch = await api.emit('tool_result', event, mainContext());
    assert.equal(patch, undefined, 'no half-published frame may reach the agent');
    assert.equal(JSON.stringify(event), snapshot, 'the event is not mutated');
    // The refusal is *named*: the V1 path counted it, so an operator can tell
    // a failed store from a selection that found nothing.
    assert.equal(beta.extension.diagnosis.referencesPublished, 0);
  } finally {
    await api.emit('session_shutdown', {}, mainContext()).catch(() => undefined);
    leaveLaboratory();
    resetV1RuntimeSwitch();
  }
});

test('R33/6: a result below the V1 size window is untouched', async () => {
  await withBeta(async ({ api }) => {
    const small = toolResult({ content: [{ type: 'text', text: 'small output\n' }] });
    const patch = await api.emit('tool_result', small, mainContext());
    assert.equal(patch, undefined, 'a small result is not worth a reference');
  });
});

test('R34/B-5: a store size refusal yields the untouched original', async () => {
  // The ceiling is a **real** store limit, not an injected failure: the
  // durable store is built with a ceiling below the table's size, so the
  // seam refuses the write itself with `MCO_STORE_SIZE`. The V1 path must
  // translate that into "the original stays the answer" — never into a
  // reference the agent could not redeem.
  const api = fakeApi();
  enterLaboratory();
  let beta;
  try {
    const directory = storeDirectory('store-ceiling');
    beta = await installV1Beta(api, {
      policy: validatePolicy({ v1: { enabled: true } }),
      storeDirectory: directory,
      // The table is ~2 KB; 512 bytes cannot hold it.
      createStore: (target) => createDurableStore({
        directory: target, preference: 'files', maxBytes: 512,
      }),
    });
    await api.emit('session_start', {}, mainContext());
    assert.equal(beta.extension.admitted, true, String(beta.extension.code));
    await api.emit('before_agent_start', { prompt: PROMPT }, mainContext());

    const event = toolResult();
    const snapshot = JSON.stringify(event);
    const patch = await api.emit('tool_result', event, mainContext());
    assert.equal(patch, undefined, 'an oversized original must not be published');
    assert.equal(JSON.stringify(event), snapshot, 'the host event is untouched');
    assert.equal(
      beta.extension.diagnosis.referencesPublished, 0,
      'nothing was published, so the refusal is visible in the counters',
    );

    // A later small result must still be handled without throwing: the
    // refusal concerned that payload, not a store that gave up.
    const small = toolResult({
      toolCallId: 'call_tk33_small_after_ceiling',
      content: [{ type: 'text', text: 'ok\n'.repeat(20) }],
    });
    assert.equal(await api.emit('tool_result', small, mainContext()), undefined);
  } finally {
    await api.emit('session_shutdown', {}, mainContext()).catch(() => undefined);
    leaveLaboratory();
    resetV1RuntimeSwitch();
  }
});

/* ===================================================================== *
 * 7 — session isolation
 * ===================================================================== */

test('R33/7: a subagent context never receives a publication', async () => {
  await withBeta(async ({ api }) => {
    const subagent = {
      agent: { kind: 'sub' },
      sessionManager: { getSessionId: () => 'tk33-beta-sub' },
    };
    const patch = await api.emit('tool_result', toolResult(), subagent);
    assert.equal(patch, undefined, 'a subagent never touches the main session store');
  });
});

test('R33/7: a foreign session cannot restore the original', async () => {
  await withBeta(async ({ api }) => {
    const patch = await api.emit('tool_result', toolResult(), mainContext());
    const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
    const tool = api.tools.find((entry) => entry.name === 'mco_restore_original');
    const foreign = {
      agent: { kind: 'main' },
      sessionManager: { getSessionId: () => 'tk33-beta-foreign' },
    };
    const read = await tool.execute(CALL, { reference }, null, null, foreign);
    assert.equal(read.isError, true, 'a foreign session must be refused');
    assert.ok(!read.content[0].text.includes('svc-007'), 'no content leaks to a foreign session');
  });
});

test('R33/7: a second session cannot open the first session\'s original', async () => {
  const secondStore = storeFactory();
  let first = null;
  let second = null;
  let secondApi = null;
  enterLaboratory();
  try {
    // Session A publishes a reference.
    first = await bootBeta();
    const firstPatch = await first.api.emit('tool_result', toolResult(), mainContext());
    assert.ok(firstPatch, 'the first session publishes');
    const reference = firstPatch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];

    // A second extension instance has its own gate, its own session and its
    // own store. It must not accept session A's reference.
    secondApi = fakeApi();
    second = await installV1Beta(secondApi, {
      policy: validatePolicy({ v1: { enabled: true } }),
      storeDirectory: storeDirectory('store-second'),
      createStore: secondStore,
    });
    assert.equal(second.installed, true);
    const secondCtx = mainContext('tk33-beta-second');
    await secondApi.emit('session_start', {}, secondCtx);
    assert.equal(second.extension.admitted, true, String(second.extension.code));

    const tool = secondApi.tools.find((entry) => entry.name === 'mco_restore_original');
    assert.ok(tool, 'the second session registers its own restore tool');
    const read = await tool.execute(CALL, { reference }, null, null, secondCtx);
    assert.equal(read.isError, true, 'a reference of another session must be refused');
    assert.ok(!read.content[0].text.includes('svc-007'), 'nothing leaks across sessions');
  } finally {
    if (secondApi !== null) {
      await secondApi.emit('session_shutdown', {}, mainContext('tk33-beta-second'))
        .catch(() => undefined);
    }
    if (first !== null) await first.store.cleanup();
    await secondStore.cleanup();
    leaveLaboratory();
    resetV1RuntimeSwitch();
  }
});
