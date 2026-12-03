/**
 * TK-13: the native Pi 0.85.1 adapter.
 *
 * These tests are deterministic and offline. They exercise the real
 * `@mco/core` dispatcher/store seam through the Pi adapter's own interface;
 * they are not native Pi evidence (that is the harness' job).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';
import {
  STORE_MODES,
  createMemoryBackend,
  createRedactedStore,
} from '@mco/core';

import mcoPiExtension, {
  PI_RESTORE_PARAMETERS,
  PI_RESTORE_REFUSAL,
  PI_RESTORE_TOOL_NAME,
  createPiAdapter,
  createPiDurableStore,
  createPiRestoreToolDefinition,
  parsePiStoreRef,
  piAgentKind,
  piSessionId,
} from '../src/index.js';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(await readFile(nodePath.join(packageRoot, 'package.json'), 'utf8'));

const SESSION = 'tk13-pi-session-main';
const FOREIGN = 'tk13-pi-session-foreign';
const CALL = 'call_tk13_example';
const SECRET = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const LOG = Array.from({ length: 52 }, (_, i) => [
  `PASS test/module-${i}.test.js`,
  `    ✓ handles the empty case (${i} ms)`,
  `    ✓ handles the populated case (${i} ms)`,
].join('\n')).join('\n') + '\n';

/**
 * A Pi session context.
 *
 * Pi has no `ctx.agent`: the session identity and the session header are
 * the only facts the adapter may use.
 */
function context(id = SESSION, header = undefined) {
  const manager = {
    getSessionId: () => id,
    getHeader: () => (header === undefined
      ? { type: 'session', id, timestamp: '2026-01-01T00:00:00.000Z', cwd: 'C:/tmp' }
      : header),
    getBranch: () => [],
  };
  return { mode: 'print', hasUI: false, cwd: 'C:/tmp', sessionManager: manager };
}

function childContext(id = 'tk13-pi-session-child') {
  return context(id, {
    type: 'session',
    id,
    timestamp: '2026-01-01T00:00:00.000Z',
    cwd: 'C:/tmp',
    parentSession: 'C:/tmp/parent.jsonl',
  });
}

function event(overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    input: { command: 'npm test' },
    isError: false,
    content: [{ type: 'text', text: LOG }],
    details: undefined,
    ...overrides,
  };
}

function setup(options = {}) {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const adapter = createPiAdapter({ store, ...options });
  return { backend, store, adapter };
}

/** A structure-only Pi API double. */
function fakePi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    registerTool(tool) { tools.push(tool); },
    on(event, handler) { handlers.set(event, handler); },
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      if (handler === undefined) return undefined;
      return handler(payload, ctx);
    },
  };
}

// --- package surface --------------------------------------------------------

test('@mco/adapter-pi: the ESM entry exposes the extension factory', async () => {
  const namespace = await import('@mco/adapter-pi');
  assert.equal(typeof namespace.default, 'function');
  assert.equal(typeof namespace.createPiAdapter, 'function');
  assert.equal(namespace.PI_RESTORE_TOOL_NAME, 'mco_restore_original');
});

test('@mco/adapter-pi: the require entry resolves to a usable surface', () => {
  const namespace = require('@mco/adapter-pi');
  assert.equal(typeof namespace.default, 'function');
  assert.equal(typeof namespace.createPiAdapter, 'function');
  assert.equal(namespace.PI_RESTORE_TOOL_NAME, 'mco_restore_original');
  assert.equal(typeof namespace.parsePiStoreRef, 'function');
});

test('@mco/adapter-pi: the manifest dual-publishes, pins Node and depends only on the core', () => {
  assert.equal(manifest.name, '@mco/adapter-pi');
  assert.equal(manifest.type, 'module');
  const root = manifest.exports['.'];
  assert.equal(root.import, './src/index.js');
  assert.equal(root.require, './src/index.cjs');
  assert.deepEqual(Object.keys(manifest.dependencies), ['@mco/core']);
  assert.equal(manifest.engines.node, '>=22.19.0');
  assert.deepEqual(manifest.pi.extensions, ['./src/index.js']);
});

test('@mco/adapter-pi: the adapter contains no compression logic', async () => {
  const source = await readFile(
    new URL('../src/index.js', import.meta.url), 'utf8',
  );
  for (const forbidden of ['createDiffStrategy', 'createJsonArrayStrategy', 'createLogBuildStrategy', 'createSearchStrategy', 'createTabularConfigStrategy', 'createDenseLinesStrategy']) {
    assert.equal(source.includes(forbidden), false, `${forbidden} belongs to the core`);
  }
  assert.equal(source.includes('@mco/adapter-omp'), false, 'adapters must not depend on each other');
});

// --- session identity -------------------------------------------------------

test('Pi session identity is taken from the session manager, never from ctx.agent', () => {
  assert.equal(piSessionId(context()), SESSION);
  assert.equal(piSessionId({ agent: { kind: 'main' } }), null);
  assert.equal(piSessionId({ sessionManager: { getSessionId: () => 42 } }), null);
  assert.equal(piSessionId({ sessionManager: { getSessionId: () => '' } }), null);
});

test('a session header which names another session is refused', () => {
  const mismatched = context(SESSION, {
    type: 'session', id: FOREIGN, timestamp: '2026-01-01T00:00:00.000Z', cwd: 'C:/tmp',
  });
  assert.equal(piSessionId(mismatched), null);
  assert.equal(piAgentKind(mismatched).kind, 'unknown');
});

test('a child/forked session is classified as a subagent and is never admitted', () => {
  assert.equal(piAgentKind(context()).kind, 'main');
  assert.equal(piAgentKind(childContext()).kind, 'sub');
  assert.equal(piAgentKind({}).kind, 'unknown');
});

// --- registration -----------------------------------------------------------

test('the restore tool is registered exactly once with a Pi-acceptable schema', () => {
  const api = fakePi();
  mcoPiExtension(api, { createStore: async () => { throw new Error('not used'); } });
  assert.equal(api.tools.length, 1);
  assert.equal(api.tools[0].name, 'mco_restore_original');
  assert.equal(api.tools[0].parameters, PI_RESTORE_PARAMETERS);
  assert.equal(PI_RESTORE_PARAMETERS.type, 'object');
  assert.equal(PI_RESTORE_PARAMETERS.properties.reference.type, 'string');
  assert.deepEqual([...PI_RESTORE_PARAMETERS.required], ['reference']);
});

test('an unsupported Pi API is refused without throwing', () => {
  const report = mcoPiExtension({});
  assert.equal(report.code, 'MCO_PI_EXTENSION_API_UNSUPPORTED');
  assert.equal(report.registered, false);
});

test('a failed registration leaves the adapter in bypass', async () => {
  const api = fakePi();
  api.registerTool = () => { throw new Error('registration refused'); };
  const report = mcoPiExtension(api, { createStore: async () => { throw new Error('not used'); } });
  assert.equal(report.registered, false);
  assert.equal(report.code, 'MCO_PI_RESTORE_TOOL_NOT_REGISTERED');
});

// --- fail-closed bypass -----------------------------------------------------

test('without a proven registration the tool result is passed through unchanged', async () => {
  const { adapter, store } = setup();
  await adapter.open();
  const before = event();
  const unchanged = JSON.stringify(before);
  assert.equal(await adapter.handleToolResult(before, context()), undefined);
  assert.equal(JSON.stringify(before), unchanged);
  assert.equal(store.stats().entries, 0);
});

test('without an opened store the tool result is passed through unchanged', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  const before = event();
  const unchanged = JSON.stringify(before);
  assert.equal(await adapter.handleToolResult(before, context()), undefined);
  assert.equal(JSON.stringify(before), unchanged);
  assert.equal(store.stats().entries, 0);
});

test('a missing backend keeps the extension in bypass and never mutates', async () => {
  const api = fakePi();
  const report = mcoPiExtension(api, {
    createStore: async () => { throw new Error('backend unavailable'); },
  });
  await api.emit('session_start', {}, context());
  assert.equal(report.admitted, false);
  assert.equal(report.opened, false);
  assert.equal(report.code, 'MCO_PI_STORE_BACKEND_UNAVAILABLE');
  assert.equal(await api.emit('tool_result', event(), context()), undefined);
});

test('a Pi catalogue which does not know the restore tool keeps the adapter in bypass', async () => {
  const api = fakePi();
  api.getAllTools = () => [];
  const report = mcoPiExtension(api, {
    createStore: async () => ({ store: createRedactedStore({ backend: createMemoryBackend(), mode: 'apply' }) }),
  });
  await api.emit('session_start', {}, context());
  assert.equal(report.admitted, false);
  assert.equal(report.code, 'MCO_PI_RESTORE_TOOL_NOT_REGISTERED');
  assert.equal(await api.emit('tool_result', event(), context()), undefined);
});

test('an unreadable Pi catalogue keeps the adapter in bypass', async () => {
  const api = fakePi();
  api.getAllTools = () => { throw new Error('catalogue unavailable'); };
  const report = mcoPiExtension(api, {
    createStore: async () => ({ store: createRedactedStore({ backend: createMemoryBackend(), mode: 'apply' }) }),
  });
  await api.emit('session_start', {}, context());
  assert.equal(report.admitted, false);
  assert.equal(report.code, 'MCO_PI_RESTORE_TOOL_NOT_REGISTERED');
});

// --- mutation ---------------------------------------------------------------

test('an eligible bash result is compressed and the reference is published', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  await adapter.open();
  const patch = await adapter.handleToolResult(event(), context());
  assert.ok(patch, 'the adapter must publish a patch');
  assert.equal(patch.content.length, 1);
  assert.equal(patch.content[0].type, 'text');
  assert.match(patch.content[0].text, /\[mco-ref:[0-9a-f]{64}:tool-result:\d+:tk13-pi-session-main:[0-9a-f]{64}\]/);
  assert.equal(store.stats().entries, 1);
});

test('a powershell result is compressed as well', async () => {
  const { adapter } = setup({ registrationProven: true });
  await adapter.open();
  const patch = await adapter.handleToolResult(
    event({ toolName: 'powershell', input: { command: 'Get-ChildItem' } }),
    context(),
  );
  assert.ok(patch);
  assert.match(patch.content[0].text, /\[mco-ref:/);
});

test('a non-shell tool result is never mutated', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  await adapter.open();
  assert.equal(await adapter.handleToolResult(event({ toolName: 'read' }), context()), undefined);
  assert.equal(await adapter.handleToolResult(event({ toolName: 'grep' }), context()), undefined);
  assert.equal(store.stats().entries, 0);
});

test('an errored result is never mutated', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  await adapter.open();
  assert.equal(await adapter.handleToolResult(event({ isError: true }), context()), undefined);
  assert.equal(store.stats().entries, 0);
});

test('a result with several content blocks or a non-text block is never mutated', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  await adapter.open();
  assert.equal(await adapter.handleToolResult(
    event({ content: [{ type: 'text', text: LOG }, { type: 'text', text: LOG }] }), context(),
  ), undefined);
  assert.equal(await adapter.handleToolResult(
    event({ content: [{ type: 'image', data: 'AAAA' }] }), context(),
  ), undefined);
  assert.equal(store.stats().entries, 0);
});

test('a short result is never mutated', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  await adapter.open();
  assert.equal(await adapter.handleToolResult(
    event({ content: [{ type: 'text', text: 'ok\n' }] }), context(),
  ), undefined);
  assert.equal(store.stats().entries, 0);
});

test('a null details is the normal case and never an error', async () => {
  const { adapter } = setup({ registrationProven: true });
  await adapter.open();
  const patch = await adapter.handleToolResult(event({ details: null }), context());
  assert.ok(patch);
  // The patch is partial: `details` and `usage` are not part of it, so the
  // host keeps its own values (absent, undefined or null).
  assert.equal(Object.hasOwn(patch, 'details'), false);
  assert.equal(Object.hasOwn(patch, 'usage'), false);
  assert.equal(Object.hasOwn(patch, 'isError'), false);
});

test('optional usage is preserved when it is present', async () => {
  const { adapter } = setup({ registrationProven: true });
  await adapter.open();
  const usage = { input: 10, output: 5, cacheRead: 0, cacheWrite: 0 };
  const patch = await adapter.handleToolResult(event({ usage }), context());
  assert.ok(patch);
  // `usage` is not part of the partial patch, so the host keeps the original
  // usage object untouched.
  assert.equal(Object.hasOwn(patch, 'usage'), false);
});

test('a request body and its headers are never mutated', async () => {
  const { adapter } = setup({ registrationProven: true });
  await adapter.open();
  const request = { body: { messages: [{ role: 'user', content: 'hello' }] } };
  const headers = { authorization: 'Bearer untouched' };
  const before = JSON.stringify({ request, headers });
  await adapter.handleToolResult(event({ input: { command: 'npm test' } }), context());
  assert.equal(JSON.stringify({ request, headers }), before);
  const source = await readFile(new URL('../src/index.js', import.meta.url), 'utf8');
  assert.equal(source.includes('before_provider_headers'), false);
  assert.equal(source.includes('before_provider_request'), false);
});

// --- restore ----------------------------------------------------------------

test('the restore returns the stored redacted original byte-identically', async () => {
  const { adapter } = setup({ registrationProven: true });
  await adapter.open();
  const patch = await adapter.handleToolResult(event(), context());
  const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
  const restored = await adapter.restoreOriginal(reference, context());
  assert.equal(restored.ok, true);
  assert.equal(restored.text, LOG);
});

test('a redacted secret is stored and restored in its redacted form only', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  await adapter.open();
  const payload = `${LOG}\nTOKEN=${SECRET}\n`;
  const patch = await adapter.handleToolResult(
    event({ content: [{ type: 'text', text: payload }] }), context(),
  );
  assert.ok(patch);
  assert.equal(patch.content[0].text.includes(SECRET), false, 'the secret must not reach the wire');
  const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
  const restored = await adapter.restoreOriginal(reference, context());
  assert.equal(restored.ok, true);
  assert.equal(restored.text.includes(SECRET), false, 'the secret must not be restored');
  assert.notEqual(restored.text, payload, 'the restore returns the redacted form');
  assert.equal(store.stats().entries, 1);
});

test('a restore from another session is refused', async () => {
  const { adapter } = setup({ registrationProven: true });
  await adapter.open();
  const patch = await adapter.handleToolResult(event(), context());
  const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
  const denied = await adapter.restoreOriginal(reference, context(FOREIGN));
  assert.equal(denied.ok, false);
  assert.equal(denied.text, PI_RESTORE_REFUSAL);
});

test('a malformed or forged reference is refused', async () => {
  const { adapter } = setup({ registrationProven: true });
  await adapter.open();
  for (const reference of ['', 'nonsense', '[mco-ref:BAD]', '[mco-ref:' + 'a'.repeat(64) + ':tool-result:1:s:'.repeat(1) + 'b'.repeat(64) + ']']) {
    const denied = await adapter.restoreOriginal(reference, context());
    assert.equal(denied.ok, false, reference);
    assert.equal(denied.text, PI_RESTORE_REFUSAL);
  }
});

test('a restore without an admitted session is refused', async () => {
  const { adapter } = setup();
  const denied = await adapter.restoreOriginal('[mco-ref:anything]', context());
  assert.equal(denied.ok, false);
  assert.equal(denied.text, PI_RESTORE_REFUSAL);
});

test('the reference decoder is strict', () => {
  assert.equal(parsePiStoreRef('nonsense', SESSION), null);
  assert.equal(parsePiStoreRef('[mco-ref:' + 'a'.repeat(64) + ':tool-result:1:other:b'.repeat(32) + ']', SESSION), null);
});

// --- extension lifecycle ----------------------------------------------------

test('the extension admits a main session and mutates its bash output', async () => {
  const api = fakePi();
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  const report = mcoPiExtension(api, {
    createStore: async () => ({ store, close: async () => true }),
  });
  await api.emit('session_start', {}, context());
  assert.equal(report.registered, true);
  assert.equal(report.admitted, true);
  assert.equal(report.opened, true);
  assert.equal(report.sessionId, SESSION);
  assert.equal(report.agentKind, 'main');

  const patch = await api.emit('tool_result', event(), context());
  assert.ok(patch);
  assert.match(patch.content[0].text, /\[mco-ref:/);
});

test('a subagent session is never admitted and owns no store', async () => {
  const api = fakePi();
  let storeCalls = 0;
  const report = mcoPiExtension(api, {
    createStore: async () => { storeCalls += 1; return null; },
  });
  await api.emit('session_start', {}, childContext());
  assert.equal(report.agentKind, 'sub');
  assert.equal(report.code, 'MCO_PI_SUBAGENT_NOT_ADMITTED');
  assert.equal(report.admitted, false);
  assert.equal(storeCalls, 0);
  assert.equal(await api.emit('tool_result', event(), childContext()), undefined);
});

test('the session shutdown purges the session and closes the backend', async () => {
  const api = fakePi();
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  let closed = 0;
  const report = mcoPiExtension(api, {
    createStore: async () => ({ store, close: async () => { closed += 1; return true; } }),
  });
  await api.emit('session_start', {}, context());
  await api.emit('tool_result', event(), context());
  await api.emit('session_shutdown', {}, context());
  assert.equal(report.purged, true);
  assert.equal(report.released, true);
  assert.equal(closed, 1);
  assert.equal(await api.emit('tool_result', event(), context()), undefined);
});

test('the restore tool answers with the stored content through the Pi tool interface', async () => {
  const api = fakePi();
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  mcoPiExtension(api, {
    createStore: async () => ({ store, close: async () => true }),
  });
  await api.emit('session_start', {}, context());
  const patch = await api.emit('tool_result', event(), context());
  const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
  const tool = api.tools[0];
  const answer = await tool.execute('call_restore', { reference }, undefined, undefined, context());
  assert.equal(answer.isError, false);
  assert.equal(answer.content[0].text, LOG);
});

test('the restore tool refuses a foreign reference without throwing', async () => {
  const api = fakePi();
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  mcoPiExtension(api, {
    createStore: async () => ({ store, close: async () => true }),
  });
  await api.emit('session_start', {}, context());
  const patch = await api.emit('tool_result', event(), context());
  const reference = patch.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
  const tool = api.tools[0];
  const answer = await tool.execute('call_restore', { reference }, undefined, undefined, context(FOREIGN));
  assert.equal(answer.isError, true);
  assert.equal(answer.content[0].text, PI_RESTORE_REFUSAL);
});

test('a tool definition without an executable is refused', () => {
  assert.equal(createPiRestoreToolDefinition(fakePi(), null), null);
  assert.equal(createPiRestoreToolDefinition({}, () => {}), null);
  assert.equal(createPiRestoreToolDefinition(null, () => {}), null);
});

// --- targeted-review regressions -------------------------------------------

test('a tool result from another session is neither mutated nor restored', async () => {
  const api = fakePi();
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  mcoPiExtension(api, {
    createStore: async () => ({ store, close: async () => true }),
  });
  await api.emit('session_start', {}, context());
  const foreign = await api.emit('tool_result', event(), context(FOREIGN));
  assert.equal(foreign, undefined);
  assert.equal(store.stats().entries, 0);

  const admitted = await api.emit('tool_result', event(), context());
  assert.ok(admitted);
  const reference = admitted.content[0].text.match(/\[mco-ref:[^\]\r\n]+\]/)[0];
  const tool = api.tools[0];
  const answer = await tool.execute('call_restore', { reference }, undefined, undefined, context(FOREIGN));
  assert.equal(answer.isError, true);
  assert.equal(answer.content[0].text, PI_RESTORE_REFUSAL);
});

test('a shutdown for another session never purges the admitted session', async () => {
  const api = fakePi();
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  let closed = 0;
  const report = mcoPiExtension(api, {
    createStore: async () => ({ store, close: async () => { closed += 1; return true; } }),
  });
  await api.emit('session_start', {}, context());
  await api.emit('tool_result', event(), context());
  await api.emit('session_shutdown', {}, context(FOREIGN));
  assert.equal(report.purged, false);
  assert.equal(report.released, true);
  assert.equal(closed, 1);
  assert.equal(store.stats().entries, 1, 'the admitted session must not be purged');
});

test('a shutdown during initialization releases the late store handle and never admits it', async () => {
  const api = fakePi();
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let closed = 0;
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  const report = mcoPiExtension(api, {
    createStore: async () => {
      await pending;
      return { store, close: async () => { closed += 1; return true; } };
    },
  });
  const starting = api.emit('session_start', {}, context());
  const shutdown = api.emit('session_shutdown', {}, context());
  release();
  await Promise.all([starting, shutdown]);
  assert.equal(report.admitted, false);
  assert.equal(report.opened, false);
  assert.equal(closed, 1);
});

test('concurrent session starts open and release exactly one store handle', async () => {
  const api = fakePi();
  let storeCalls = 0;
  let closed = 0;
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  const report = mcoPiExtension(api, {
    createStore: async () => {
      storeCalls += 1;
      return { store, close: async () => { closed += 1; return true; } };
    },
  });
  await Promise.all([
    api.emit('session_start', {}, context()),
    api.emit('session_start', {}, context()),
  ]);
  assert.equal(storeCalls, 1);
  assert.equal(report.admitted, true);
  await api.emit('session_shutdown', {}, context());
  assert.equal(closed, 1);
});

test('a non-null details value is refused before the store is written', async () => {
  const { adapter, store } = setup({ registrationProven: true });
  await adapter.open();
  const result = await adapter.handleToolResult(
    event({ details: { stdout: LOG } }), context(),
  );
  assert.equal(result, undefined);
  assert.equal(store.stats().entries, 0);
});

test('every failed initialization path releases the store handle', async () => {
  for (const failure of ['invalid-store', 'open-failed', 'registration-lost']) {
    const api = fakePi();
    let closed = 0;
    const validStore = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
    const store = failure === 'invalid-store'
      ? null
      : {
        start: async () => failure === 'open-failed'
          ? { ok: false, code: 'MCO_PI_STORE_RECOVERY_FAILED' }
          : { ok: true },
        get: async () => null,
        put: async () => null,
        purge: async () => ({ ok: true }),
      };
    const report = mcoPiExtension(api, {
      createStore: async () => ({
        store: failure === 'invalid-store' ? null : store,
        close: async () => { closed += 1; return true; },
      }),
    });
    if (failure === 'registration-lost') {
      let calls = 0;
      api.getAllTools = () => {
        calls += 1;
        return calls === 1 ? api.tools : [];
      };
    }
    await api.emit('session_start', {}, context());
    assert.equal(report.admitted, false, failure);
    assert.equal(closed, 1, `${failure} must release the handle`);
    assert.equal(validStore.stats().entries, 0);
  }
});

test('a case variant of the productive store is refused as a laboratory store', async () => {
  const root = await mkdtemp(nodePath.join(tmpdir(), 'tk13-pi-productive-'));
  const localAppData = nodePath.join(root, 'local-app-data');
  const productive = nodePath.join(localAppData, 'mco', 'originals');
  await mkdir(nodePath.dirname(productive), { recursive: true });
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = localAppData;
  try {
    const variant = nodePath.join(localAppData, 'MCO', 'ORIGINALS');
    await assert.rejects(
      createPiDurableStore({ directory: variant, preference: 'files', isolated: true }),
      /MCO_STORE_IS_PRODUCTIVE/,
    );
  } finally {
    if (previous === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
    await rm(root, { recursive: true, force: true });
  }
});

test('an injected factory which opens another directory is refused and released', async () => {
  const api = fakePi();
  const declared = await mkdtemp(nodePath.join(tmpdir(), 'tk13-pi-declared-'));
  const other = await mkdtemp(nodePath.join(tmpdir(), 'tk13-pi-other-'));
  let closed = 0;
  const report = mcoPiExtension(api, {
    storeDirectory: declared,
    isolatedStore: true,
    createStore: async () => ({
      store: createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY }),
      directory: other,
      close: async () => { closed += 1; return true; },
    }),
  });
  await api.emit('session_start', {}, context());
  assert.equal(report.admitted, false);
  assert.equal(closed, 1);
  await rm(declared, { recursive: true, force: true });
  await rm(other, { recursive: true, force: true });
});
