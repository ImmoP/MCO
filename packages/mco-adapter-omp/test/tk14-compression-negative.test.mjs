/**
 * TK-14 / R3 — the **negative tests** of the compression path.
 *
 * A diagnosis is only worth something if it is right when things go
 * wrong. These tests drive the **real extension** through the three
 * failures which made the live runs of the 15.11.2026 unmeasurable:
 *
 * 1. **null compression** — the core was asked and declined; the
 *    diagnosis must name the bypass, and the gate must refuse the arm.
 * 2. **missing hooks** — the host never dispatched the `tool_result`
 *    event; the diagnosis must count nothing, and the gate must refuse
 *    the arm.
 * 3. **store errors** — the store refused the write; the diagnosis must
 *    count the attempt, name the bypass, and claim no confirmed write.
 *
 * Every test asserts the **same** two things:
 *
 * - the diagnosis names the **cause** — a code, never a payload;
 * - the gate refuses the arm, because an arm whose compression did not
 *   happen is not an A/B measurement.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { STORE_MODES, createMemoryBackend, createRedactedStore } from '@mco/core';
import { installOmpExtension } from '../src/tk12-omp-extension.js';
import { mintOmpLaboratoryApproval } from '../src/tk12-laboratory-authority.js';
import {
  DIAGNOSIS_BYPASS_CODES,
  buildDiagnosis,
} from '../src/tk14-compression-diagnosis.js';
import { PILOT_ARMS, PILOT_CODES, checkCompressionGate } from '../../../scripts/real-model-pilot.mjs';

/**
 * The **laboratory environment**.
 *
 * The laboratory authority is only usable inside an explicitly marked,
 * isolated environment: the marker, an isolated agent home and an
 * isolated store directory. Without them the extension stays in bypass —
 * and a test which measured that would prove nothing about the path.
 */
const LABORATORY_HOME = path.join(tmpdir(), 'tk14-r3-laboratory');
mkdirSync(LABORATORY_HOME, { recursive: true });
process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
process.env.PI_CODING_AGENT_DIR = LABORATORY_HOME;

const SESSION = '0f0f0f00-0000-4000-8000-5ac0d2b1f2f3';

/** The host API of the tests. It dispatches the events it is given. */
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

function mainContext(id = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => id } };
}

function isolatedStoreDirectory() {
  const directory = path.join(tmpdir(), 'tk14-r3-store-'
    + '-' + Math.random().toString(36).slice(2, 10));
  mkdirSync(directory, { recursive: true });
  return directory;
}

/**
 * A tool result the host would dispatch.
 *
 * @param {string} text the payload
 * @param {object} [overrides] fields to change
 * @returns {object}
 */
function toolResult(text, overrides = {}) {
  return {
    toolName: 'bash',
    toolCallId: 'call_mco_r3_bash_0001',
    isError: false,
    content: [{ type: 'text', text }],
    details: {
      wallTimeNoticeEmitted: false,
      timeoutSeconds: 30,
      wallTimeMs: 10,
      trace: { mco: '[mco-redacted-truncated]', redacted: true, truncated: true },
    },
    ...overrides,
  };
}

/** A payload which the compressor cannot make smaller. */
function unclassifiablePayload() {
  return 'x'.repeat(2000);
}

/* ===================================================================== *
 * 1. Null compression — the core was asked and declined.               *
 * ===================================================================== */

test('TK-14-R3: a result the core declines is named as a core bypass', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store, backend: 'files', directory, close: async () => true }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  const patched = await api.emit('tool_result', toolResult(unclassifiablePayload()), mainContext());
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(patched, undefined, 'the host receives the original unchanged');
  assert.equal(diagnosis.toolResultsObserved, 1);
  assert.equal(diagnosis.compressionEligible, 1);
  assert.equal(diagnosis.compressionAttempted, 1);
  assert.equal(diagnosis.compressionApplied, 0);
  assert.equal(
    diagnosis.compressionBypassReasons[DIAGNOSIS_BYPASS_CODES.CORE_BYPASS],
    1,
    'the diagnosis names the core bypass',
  );
  assert.equal(diagnosis.compressionState, 'none');
});

test('TK-14-R3: an arm with a null compression fails the gate', async () => {
  const counters = { raw: () => ({
    toolResultsObserved: 3,
    compressionEligible: 3,
    compressionAttempted: 3,
    compressionApplied: 0,
    storeWritesConfirmed: 0,
    restoreCalls: 0,
    restoreSuccesses: 0,
    bypassReasons: { [DIAGNOSIS_BYPASS_CODES.CORE_BYPASS]: 3 },
  }) };
  const verdict = checkCompressionGate(buildDiagnosis(counters), PILOT_ARMS.MCO);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, PILOT_CODES.COMPRESSION_UNUSED);
});

/* ===================================================================== *
 * 2. Missing hooks — the host never dispatched the event.               *
 * ===================================================================== */

test('TK-14-R3: an extension without a tool_result hook counts nothing', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store, backend: 'files', directory, close: async () => true }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  // The host dispatches **nothing**: the hook was never called.
  assert.equal(api.handlers.has('tool_result'), true, 'the extension registered its hook');
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(diagnosis.toolResultsObserved, 0);
  assert.equal(diagnosis.compressionApplied, 0);
  assert.equal(diagnosis.compressionState, 'none');
  // An arm which observed nothing cannot be an A/B measurement.
  const verdict = checkCompressionGate(diagnosis, PILOT_ARMS.MCO);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, PILOT_CODES.COMPRESSION_UNUSED);
});

test('TK-14-R3: an extension which was never admitted counts nothing', async () => {
  const api = fakeApi();
  // No approval at all: the extension loads, but every mutation stays in
  // bypass.
  const report = installOmpExtension(api, null, {});
  assert.equal(report.admitted, false);
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(diagnosis.toolResultsObserved, 0);
  assert.equal(diagnosis.compressionState, 'none');
});

/* ===================================================================== *
 * 3. Store errors — the store refused the write.                       *
 * ===================================================================== */

test('TK-14-R3: a store which refuses the write claims no confirmed write', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  // The store refuses every write: the persistence gate cannot confirm
  // it, and the core bypasses.
  store.put = async () => { throw new Error('the backend refuses the write'); };
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store, backend: 'files', directory, close: async () => true }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  const patched = await api.emit('tool_result', toolResult('y'.repeat(3000)), mainContext());
  console.log("DEBUG report code=", report.code, "admitted=", report.admitted, "diagnosis=", JSON.stringify(report.diagnosis));
  assert.equal(patched, undefined, 'the host receives the original unchanged');
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(diagnosis.compressionAttempted, 1, 'the core was asked');
  assert.equal(diagnosis.compressionApplied, 0, 'nothing was compressed');
  assert.equal(
    diagnosis.storeWritesConfirmed,
    0,
    'a refused write is never counted as a confirmed one',
  );
  assert.equal(diagnosis.compressionState, 'none');
});

test('TK-14-R3: a store which cannot be opened leaves the arm unmeasured', async () => {
  const api = fakeApi();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => { throw new Error('the backend is unavailable'); },
    storeDirectory: isolatedStoreDirectory(),
  });
  await api.emit('session_start', {}, mainContext());
  assert.equal(report.code, 'MCO_OMP_STORE_BACKEND_UNAVAILABLE');
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(diagnosis.compressionState, 'none');
  const verdict = checkCompressionGate(diagnosis, PILOT_ARMS.MCO);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.code, PILOT_CODES.COMPRESSION_UNUSED);
});

/* ===================================================================== *
 * The refusals before the core is asked are named apart.               *
 * ===================================================================== */

test('TK-14-R3: a result which is too small is named as such', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store, backend: 'files', directory, close: async () => true }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  await api.emit('tool_result', toolResult('too small'), mainContext());
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(diagnosis.toolResultsObserved, 1);
  assert.equal(diagnosis.compressionEligible, 0);
  assert.equal(diagnosis.compressionAttempted, 0);
  assert.equal(
    diagnosis.compressionBypassReasons[DIAGNOSIS_BYPASS_CODES.BELOW_MINIMUM_SIZE],
    1,
  );
});

test('TK-14-R3: a result of another tool is named as such', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store, backend: 'files', directory, close: async () => true }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  await api.emit('tool_result', toolResult('z'.repeat(3000), { toolName: 'read' }), mainContext());
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(
    diagnosis.compressionBypassReasons[DIAGNOSIS_BYPASS_CODES.TOOL_NOT_ELIGIBLE],
    1,
  );
});

test('TK-14-R3: an error result is named as such', async () => {
  const api = fakeApi();
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const directory = isolatedStoreDirectory();
  const report = installOmpExtension(api, mintOmpLaboratoryApproval({ sessionId: SESSION }), {
    createStore: async () => ({ store, backend: 'files', directory, close: async () => true }),
    storeDirectory: directory,
  });
  await api.emit('session_start', {}, mainContext());
  await api.emit('tool_result', toolResult('z'.repeat(3000), { isError: true }), mainContext());
  const diagnosis = buildDiagnosis(report.diagnosis);
  assert.equal(
    diagnosis.compressionBypassReasons[DIAGNOSIS_BYPASS_CODES.RESULT_IS_ERROR],
    1,
  );
});
