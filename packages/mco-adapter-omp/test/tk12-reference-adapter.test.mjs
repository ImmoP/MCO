/**
 * TK-12 source-only vertical slice. These are deterministic, synthetic tests
 * against REAL TK-09 core/store factories. They are NOT native OMP contracts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STORE_MODES,
  createMemoryBackend,
  createRedactedStore,
  createCompressorRegistry,
  createCompressorSetA,
  JOURNAL_ID,
} from '@mco/core';
import { createOmpSafeModeGate, createOmpSafePatchProducer } from '../src/tk11-safe-mode.js';
import {
  createOmpReferenceAdapter,
  OMP_RESTORE_TOOL_NAME,
  createRestoreToolRegistration,
  parseOmpStoreRef,
} from '../src/tk12-reference-adapter.js';
import {
  APPROVED_OMP_VERSION,
  TK12_RELEASE_AUTHORITY,
  createOmpLaboratoryIssuer,
  createOmpReleaseGate,
} from '../src/tk12-release-gate.js';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const SESSION = 'tk12-session-main';
const FOREIGN = 'tk12-session-foreign';
const SECRET = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const CALL = 'call_tk12_example';
const LOG = Array.from({ length: 52 }, (_, i) => [
  `PASS test/module-${i}.test.js`,
  `    ✓ handles the empty case (${i} ms)`,
  `    ✓ handles the populated case (${i} ms)`,
].join('\n')).join('\n') + '\n';
const DETAILS = Object.freeze({
  wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
  trace: { v: 1, script: 'node test-module.js', history: [{ text: LOG }], units: [] },
});
const PROOF_SUMMARY = '[mco-log-summary:v1 lines=100 kept=3 omitted=97]\n[mco-omitted: 97 lines]\n';
const RESTORE_TOOL = OMP_RESTORE_TOOL_NAME;

function session(id = SESSION, kind = 'main') {
  return { agent: { kind }, sessionManager: { getSessionId: () => id } };
}
function event(overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text: LOG }],
    details: DETAILS,
    ...overrides,
  };
}
function evidence() {
  const sessionJsonl = JSON.stringify({ type: 'message', message: {
    role: 'toolResult', toolCallId: CALL, toolName: 'bash',
    content: [{ type: 'text', text: PROOF_SUMMARY }],
    details: {
      wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
      trace: { mco: '[mco-redacted-truncated]', redacted: true, truncated: true },
    },
  } });
  const wire = JSON.stringify({ model: 'mock', messages: [{ role: 'tool', content: PROOF_SUMMARY }] });
  const baseline = '{"model":"mock","messages":[]}';
  return {
    sessionJsonl, mutatedWireBody: wire, baselineWireBody: baseline,
    bypassWireBody: baseline, toolCallId: CALL, sentinel: SECRET,
  };
}

function setup() {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({
    store, gate, registry: createCompressorRegistry(createCompressorSetA()),
    mode: 'laboratory',
  });
  return { backend, store, gate, adapter };
}

/**
 * A capability of the isolated laboratory. The laboratory authority issues
 * only inside the marked laboratory environment; the release authority
 * cannot issue at all (the external release approval does not exist).
 */
function laboratoryCapability(sessionId = SESSION) {
  const allow = process.env.MCO_TK12_LAB_ALLOW;
  const home = process.env.PI_CODING_AGENT_DIR;
  // The isolated home is a **real directory**: the laboratory authority
  // verifies the isolation, it does not believe a name.
  const isolated = path.join(tmpdir(), 'tk12-reference-laboratory');
  mkdirSync(isolated, { recursive: true });
  process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
  process.env.PI_CODING_AGENT_DIR = isolated;
  try {
    return createOmpLaboratoryIssuer().mint({
      sessionId, nonce: randomBytes(16).toString('hex'),
    }).capability;
  } finally {
    if (allow === undefined) delete process.env.MCO_TK12_LAB_ALLOW;
    else process.env.MCO_TK12_LAB_ALLOW = allow;
    if (home === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = home;
  }
}

/**
 * The **product** path: the TK-12 release gate decides whether MCO may act,
 * the TK-11 patch producer produces the safe change.
 */
function productSetup(options = {}) {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSION,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
  });
  const adapter = createOmpReferenceAdapter({
    store, gate, patch: createOmpSafePatchProducer(),
    registry: createCompressorRegistry(createCompressorSetA()),
    mode: 'product', ...options,
  });
  return { backend, store, gate, adapter };
}
function fakeOmpSchemaBuilder() {
  // Structure-only fake for unit tests; native OMP supplies a real omptype
  // builder. Never use this fake in an installed extension.
  return {
    string: () => ({ schemaKind: 'string' }),
    object: (properties) => ({ schemaKind: 'object', properties }),
  };
}
function register(adapter) {
  let tool;
  const accepted = adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool(config) { tool = config; },
  });
  assert.equal(accepted, true);
  assert.equal(tool.name, RESTORE_TOOL);
  assert.equal(tool.parameters.schemaKind, 'object');
  assert.equal(tool.parameters.properties.reference.schemaKind, 'string');
  assert.equal(tool.loadMode, 'essential');
  assert.equal(tool.hidden, false);
  assert.equal(tool.defaultInactive, false);
  assert.equal(tool.deferrable, false);
  return tool;
}
function attest(gate) {
  const report = gate.attest(evidence());
  assert.equal(report.pass, true, report.code);
}
function tokenFrom(patch) {
  const marker = patch?.content?.[0]?.text?.match(/\[mco-ref:[^\]\r\n]+\]/);
  assert.ok(marker, 'a compressed class-R payload must include one restore reference');
  return marker[0];
}

test('TK-12: gate starts closed and refuses to persist or modify the event', async () => {
  const { backend, adapter } = setup();
  const before = event();
  const unchanged = JSON.stringify(before);
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(before, session()), undefined);
  assert.equal(JSON.stringify(before), unchanged);
  assert.equal((await backend.list()).length, 0);
});

test('TK-12: fabricated gate or fake store cannot create the apply path', () => {
  const goodStore = createRedactedStore({ backend: createMemoryBackend(), mode: 'apply' });
  const forged = { status: () => ({ pass: true }), transform: () => ({ content: [] }) };
  assert.throws(() => createOmpReferenceAdapter({ store: goodStore, gate: forged }),
    /trusted TK-11 or TK-12 release gate/);
  const gate = createOmpSafeModeGate();
  assert.throws(() => createOmpReferenceAdapter({
    store: { put() {}, get() {}, purge() {} }, gate, mode: 'laboratory',
  }), /createRedactedStore instance/);
  const analyze = createRedactedStore({ backend: createMemoryBackend(), mode: 'analyze' });
  assert.throws(() => createOmpReferenceAdapter({ store: analyze, gate, mode: 'laboratory' }),
    /apply-mode redacted store/);
});

test('TK-12: real TK-09 R compression, TK-11 details patch and session-bound restore', async () => {
  const { backend, gate, adapter } = setup();
  attest(gate);
  assert.equal(adapter.gateStatus().pass, false, 'tool must first be registered');
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  assert.equal((await backend.list()).length, 0);

  const tool = register(adapter);
  assert.equal(adapter.gateStatus().pass, true);
  const original = event();
  const snapshot = JSON.stringify(original);
  const patch = await adapter.handleToolResult(original, session());
  assert.ok(patch, 'a benign compressible log should produce a valid patch');
  assert.equal(JSON.stringify(original), snapshot, 'source event must remain immutable');
  assert.match(patch.content[0].text, /^\[mco-log-summary:v1/);
  assert.ok(patch.content[0].text.length < LOG.length);
  assert.equal(patch.details.trace.redacted, true);
  assert.equal(patch.details.trace.truncated, true);
  assert.equal(patch.details.trace.mco, '[mco-redacted-truncated]');
  assert.equal(JSON.stringify(patch).includes(LOG), false, 'complete original must not survive the patch');

  const token = tokenFrom(patch);
  const ref = parseOmpStoreRef(token, SESSION);
  assert.ok(ref, 'canonical reference must parse in its own session');
  assert.equal(parseOmpStoreRef(token, FOREIGN), null);
  assert.equal((await backend.list()).length > 0, true);

  const restored = await adapter.restoreOriginal(token, session());
  assert.equal(restored.ok, true);
  assert.equal(restored.text, LOG, 'real redacted store restores exact benign input');

  const invocation = await tool.execute(CALL, { reference: token }, null, null, session());
  assert.equal(invocation.isError, false);
  assert.equal(invocation.content[0].text, LOG);

  const denied = await tool.execute(CALL, { reference: token }, null, null, session(FOREIGN));
  assert.equal(denied.isError, true);
  assert.equal(denied.content[0].text.includes(LOG.slice(0, 40)), false);

  const purged = await adapter.purgeSession(session());
  assert.equal(purged.ok, true, 'one valid session must be purged');
  assert.equal((await adapter.restoreOriginal(token, session())).ok, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
});

test('TK-12: corrupt, noncanonical, missing-authority and foreign tokens refuse restore', async () => {
  const { gate, adapter } = setup();
  register(adapter);
  attest(gate);
  const patch = await adapter.handleToolResult(event(), session());
  const token = tokenFrom(patch);
  for (const candidate of [
    token.replace(/:[0-9a-f]{64}\]$/, ':'.concat('0'.repeat(64)) + ']'),
    token.replace(/:(\d+):tk12-session-main:/, ':00001:tk12-session-main:'),
    token.replace(/^\[mco-ref:/, '[mco-ref:BAD'),
    'mco://original/' + '0'.repeat(64),
    token.slice(0, -65) + ']',
    token + '\n' + SECRET,
    token.slice(0, 20),
  ]) {
    const r = await adapter.restoreOriginal(candidate, session());
    assert.equal(r.ok, false);
    assert.equal(JSON.stringify(r).includes(SECRET), false);
    assert.equal(JSON.stringify(r).includes(LOG.slice(0, 40)), false);
  }
  assert.equal((await adapter.restoreOriginal(token, session(FOREIGN))).ok, false);
  assert.equal((await adapter.restoreOriginal(token, session(SESSION, 'sub'))).ok, false);
});

test('TK-12: unsupported agent context, tool, error and content formats bypass', async () => {
  const { gate, adapter } = setup();
  register(adapter);
  attest(gate);
  const cases = [
    [event(), session(SESSION, 'sub')],
    [event(), { sessionManager: { getSessionId: () => SESSION } }],
    [event(), { agent: { kind: 'main' }, sessionManager: {} }],
    [event(), session('bad:session')],
    [event({ toolName: 'read' }), session()],
    [event({ isError: true }), session()],
    [event({ content: [{ type: 'image', data: 'raw' }] }), session()],
    [event({ content: [{ type: 'text', text: 'tiny' }] }), session()],
    [event({ content: [{ type: 'text', text: LOG }, { type: 'image', data: 'raw' }] }), session()],
  ];
  for (const [e, context] of cases) {
    assert.equal(await adapter.handleToolResult(e, context), undefined);
  }
});

test('TK-12: missing or unsupported details bypass BEFORE a store write', async () => {
  const { backend, adapter, gate } = setup();
  register(adapter);
  attest(gate);
  const invalid = [
    event({ details: null }),
    event({ details: undefined }),
    event({ details: { ...DETAILS, extra: SECRET } }),
    event({ details: { trace: DETAILS.trace } }),
    event({ details: { ...DETAILS, trace: null } }),
  ];
  for (const item of invalid) {
    assert.equal(await adapter.handleToolResult(item, session()), undefined);
  }
  assert.equal((await backend.list()).length, 0,
    'no incomplete/malformed trace may cause an orphaned persisted original');
});

test('TK-12: a known secret in the tool text is redacted, never stored raw and never published', async () => {
  const { backend, gate, adapter, store } = setup();
  register(adapter);
  attest(gate);
  const result = await adapter.handleToolResult(event({
    content: [{ type: 'text', text: LOG + '\nAuthorization: Bearer ' + SECRET }],
  }), session());

  // The redacted pipeline: the secret is removed **before** the compression,
  // so the tool result is patched instead of passing through unchanged. The
  // raw secret would otherwise have stayed in the agent's session.
  assert.notEqual(result, undefined, 'a secret-bearing result must be replaced');
  assert.equal(JSON.stringify(result).includes(SECRET), false,
    'the patched tool result carries no raw secret');

  // What was persisted is the **redacted** form, never the raw one.
  const listed = await backend.list();
  assert.equal(listed.length, 2, 'the redacted original and the journal entry');
  for (const entry of listed) {
    const bytes = entry.bytes === undefined ? '' : new TextDecoder().decode(entry.bytes);
    assert.equal(bytes.includes(SECRET), false, 'no persisted entry carries the raw secret');
  }

  // The restore returns the redacted form — exactly what was persisted.
  const token = tokenFrom(result);
  const restored = await adapter.restoreOriginal(token, session());
  assert.equal(restored.ok, true);
  assert.equal(restored.text.includes(SECRET), false);
  assert.equal(restored.text.includes('[REDACTED:'), true,
    'the restored original is the redacted form');
});

test('TK-12: omptype schema builder missing or malformed means no registration and no write', async () => {
  const { backend, adapter, gate } = setup();
  attest(gate);
  let registerCalls = 0;
  const badApis = [
    { registerTool() { registerCalls += 1; } },
    { zod: {}, registerTool() { registerCalls += 1; } },
    { zod: { object: () => ({}) }, registerTool() { registerCalls += 1; } },
    { zod: { object: () => { throw new Error('secret ' + SECRET); },
      string: () => ({}) }, registerTool() { registerCalls += 1; } },
  ];
  for (const api of badApis) {
    assert.equal(adapter.registerRestoreTool(api), false);
  }
  assert.equal(registerCalls, 0);
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  assert.equal((await backend.list()).length, 0);
});

test('TK-12: tool registration throws -> gate stays closed and no persistence', async () => {
  const { adapter, gate, backend } = setup();
  attest(gate);
  const ret = adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool: () => { throw new Error('do not echo ' + SECRET); },
  });
  assert.equal(ret, false);
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  assert.equal((await backend.list()).length, 0);
});

test('TK-12: a backend write failure must never patch or expose an exception', async () => {
  const backend = createMemoryBackend();
  backend.write = async () => { throw new Error('secret: ' + SECRET); };
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });
  register(adapter);
  attest(gate);
  const output = await adapter.handleToolResult(event(), session());
  assert.equal(output, undefined);
  assert.equal((await backend.list()).length, 0);
});

test('TK-12: purge failure locks adapter and never claims successful deletion', async () => {
  const store = createRedactedStore({
    backend: createMemoryBackend(), mode: STORE_MODES.APPLY,
  });
  store.purge = async () => { throw new Error('private ' + SECRET); };
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });
  register(adapter);
  attest(gate);
  const result = await adapter.purgeSession(session());
  assert.equal(result.ok, false);
  assert.equal(result.code, 'MCO_OMP_PURGE_NOT_CONFIRMED');
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session(FOREIGN)), undefined);
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

test('TK-12: session purge waits for an in-flight write and prevents a post-purge original', async () => {
  const backend = createMemoryBackend();
  const originalWrite = backend.write.bind(backend);
  let unblock;
  let signalEntered;
  const blocked = new Promise((resolve) => { unblock = resolve; });
  const entered = new Promise((resolve) => { signalEntered = resolve; });
  backend.write = async (entry) => {
    if (entry.id !== JOURNAL_ID) {
      signalEntered();
      await blocked;
    }
    return originalWrite(entry);
  };

  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' });
  register(adapter);
  attest(gate);
  const pendingTransform = adapter.handleToolResult(event(), session());
  await entered;

  let purgeFinished = false;
  const pendingPurge = adapter.purgeSession(session()).then((r) => {
    purgeFinished = true;
    return r;
  });
  // Admission closes immediately. No second transform may race into storage.
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  await Promise.resolve();
  assert.equal(purgeFinished, false, 'purge must not complete before earlier write settles');

  unblock();
  const [patch, purgeResult] = await Promise.all([pendingTransform, pendingPurge]);
  assert.equal(patch, undefined, 'a closed session must not publish its late reference');
  assert.equal(purgeResult.ok, true);
  assert.equal((await store.list()).length, 0, 'no original may reappear after successful purge');
});

test('TK-12: lifecycle without session identity fails closed and locks writes', async () => {
  const { adapter, gate } = setup();
  register(adapter);
  attest(gate);
  const missingSession = await adapter.purgeSession({ agent: { kind: 'main' }, sessionManager: {} });
  assert.equal(missingSession.ok, false);
  assert.equal(missingSession.code, 'MCO_OMP_PURGE_NOT_CONFIRMED');
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
});

test('TK-12: revoked TK-11 gate prevents any new reference from publishing', async () => {
  const { adapter, gate } = setup();
  register(adapter);
  attest(gate);
  assert.ok(await adapter.handleToolResult(event(), session()));
  gate.attest({}); // missing evidence is a fail-closed revocation
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
});

test('TK-12: the TK-11 content gate cannot open the product path', () => {
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: 'apply' });
  const gate = createOmpSafeModeGate();
  // Without the explicit laboratory mode the adapter refuses the content
  // gate: a caller-supplied attestation must not create a production
  // mutation path.
  assert.throws(() => createOmpReferenceAdapter({ store, gate }),
    /mode:"laboratory"/);
});

test('TK-12: a release gate for another session blocks before any write', async () => {
  const { backend, adapter, gate: releaseGate } = productSetup();
  register(adapter);
  // The capability belongs to another session: the gate stays closed and no
  // store write happens.
  const capability = laboratoryCapability(FOREIGN);
  assert.equal(releaseGate.admit(capability, SESSION).pass, false);
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  assert.equal((await backend.list()).length, 0);
});

test('TK-12: closing the adapter revokes the release gate', async () => {
  const { backend, adapter, gate: releaseGate } = productSetup();
  register(adapter);
  assert.equal(releaseGate.admit(laboratoryCapability(SESSION), SESSION).pass, true);
  assert.equal(adapter.gateStatus().pass, true);
  await adapter.close();
  assert.equal(releaseGate.status().pass, false);
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  assert.equal((await backend.list()).length, 0);
});

test('TK-12: the product path mutates through the release gate and the TK-11 patch', async () => {
  const { backend, adapter, gate: releaseGate } = productSetup();
  // The release gate has no `transform()` method at all: the product path
  // must never ask it for one.
  assert.equal(typeof releaseGate.transform, 'undefined');
  register(adapter);
  assert.equal(releaseGate.admit(laboratoryCapability(SESSION), SESSION).pass, true);
  assert.equal(adapter.gateStatus().pass, true);

  const original = event();
  const snapshot = JSON.stringify(original);
  const patch = await adapter.handleToolResult(original, session());
  assert.ok(patch, 'the product path must shorten the tool result');
  assert.equal(JSON.stringify(original), snapshot, 'the source event stays immutable');
  assert.match(patch.content[0].text, /^\[mco-log-summary:v1/);
  assert.ok(patch.content[0].text.length < LOG.length);
  assert.equal(patch.details.trace.redacted, true);
  assert.equal(patch.details.trace.truncated, true);

  // The stored entry is the **transformed** payload, and the restore
  // delivers exactly the redacted persisted content.
  const token = tokenFrom(patch);
  const listed = await backend.list();
  assert.equal(listed.length > 0, true);
  const restored = await adapter.restoreOriginal(token, session());
  assert.equal(restored.ok, true);
  assert.equal(restored.text, LOG);
});

test('TK-12: the product path without the safe-patch mechanism cannot mutate', async () => {
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  const gate = createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSION,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
  });
  // No TK-11 patch producer: the product path has no safe way to change
  // `content` and `details`, so there is no adapter at all.
  assert.throws(() => createOmpReferenceAdapter({ store, gate, mode: 'product' }),
    /safe-patch mechanism/);
});

test('TK-12: a look-alike patch producer is not a mechanism', () => {
  const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  const gate = createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSION,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
  });
  const forged = { transform: () => ({ content: [], details: {} }) };
  assert.throws(() => createOmpReferenceAdapter({
    store, gate, patch: forged, mode: 'product',
  }), /safe-patch mechanism/);
});

test('TK-12: a failed registration prevents every mutation', async () => {
  const { backend, adapter, gate: releaseGate } = productSetup();
  assert.equal(adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool: () => { throw new Error('the host refuses the tool'); },
  }), false);
  assert.equal(releaseGate.admit(laboratoryCapability(SESSION), SESSION).pass, true);
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(adapter.gateStatus().code, 'MCO_OMP_RESTORE_NOT_REGISTERED');
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  assert.equal((await backend.list()).length, 0);
});

test('TK-12: a receipt keeps the adapter from registering a second tool', async () => {
  const receipt = createRestoreToolRegistration();
  const { backend, adapter, gate: releaseGate } = productSetup({ registration: receipt });
  // An unproven registration keeps the adapter in bypass.
  assert.equal(adapter.toolRegistered(), false);
  let registrations = 0;
  assert.equal(adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool() { registrations += 1; },
  }), false);
  assert.equal(registrations, 0, 'the host integration owns the registration');
  assert.equal(releaseGate.admit(laboratoryCapability(SESSION), SESSION).pass, true);
  assert.equal(adapter.gateStatus().pass, false);
  assert.equal(await adapter.handleToolResult(event(), session()), undefined);
  assert.equal((await backend.list()).length, 0);

  // The proven receipt opens the path without a second registration.
  receipt.confirm({ name: 'mco_restore_original' });
  const confirmed = productSetup({ registration: receipt });
  assert.equal(confirmed.adapter.toolRegistered(), true);
  assert.equal(confirmed.adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool() { registrations += 1; },
  }), true);
  assert.equal(registrations, 0);
});
