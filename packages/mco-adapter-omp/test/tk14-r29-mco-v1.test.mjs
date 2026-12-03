/**
 * TK-14/R29 — MCO-V1 at the host seam.
 *
 * These are deterministic, offline tests against the **real** core, store
 * and adapter factories. They are not native OMP contracts.
 *
 * The properties under test:
 *
 * - the feature flag is **off by default** and the compressed path is then
 *   byte-for-byte the path of today;
 * - the flag is honoured **only** in the laboratory mode;
 * - with the flag on, the agent sees an **excerpt** and a **reference**, and
 *   the store keeps the **whole** original;
 * - the restore serves a **range** and nothing outside the content the
 *   reference names;
 * - a small result, an error result and a result of a foreign session are
 *   left untouched.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  JOURNAL_ID, STORE_MODES, V1_FRAME_MARKER, createCompressorRegistry,
  createCompressorSetA, createMemoryBackend, createRedactedStore,
} from '@mco/core';
import { createOmpSafeModeGate, createOmpSafePatchProducer } from '../src/tk11-safe-mode.js';
import { createOmpReferenceAdapter, OMP_RESTORE_TOOL_NAME } from '../src/tk12-reference-adapter.js';
import {
  APPROVED_OMP_VERSION, TK12_RELEASE_AUTHORITY, createOmpReleaseGate,
} from '../src/tk12-release-gate.js';
import { createMcoV1Counters } from '../src/tk14-mco-v1.js';

const SESSION = 'tk29-session-main';
const FOREIGN = 'tk29-session-foreign';
const CALL = 'call_tk29_example';

/**
 * A metrics table with three outliers. It is the shape of the R27-QF1
 * fixture, rebuilt so that the test carries no dependency on a historical
 * directory.
 *
 * It crosses the **selective** threshold (4 KiB) on purpose: below it the
 * V1 path bypasses the result by design, and the excerpt path — the thing
 * this file proves — would never be reached.
 */
const TABLE = [
  '121 metrics.txt',
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 140 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 3 ? 41 : index === 17 ? 58 : index === 26 ? 62 : (index % 4);
    const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : index === 26 ? 2.1129 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
].join('\n') + '\n';

const PROMPT = 'Find every row whose ERROR_RATE is above 2 percent and report the service '
  + 'name and the rate.';

const DETAILS = Object.freeze({
  wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
  trace: { v: 1, script: 'node test-module.js', history: [{ text: TABLE }], units: [] },
});

function session(id = SESSION, kind = 'main') {
  return { agent: { kind }, sessionManager: { getSessionId: () => id } };
}

function event(overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text: TABLE }],
    details: DETAILS,
    ...overrides,
  };
}

function fakeOmpSchemaBuilder() {
  return {
    string: () => ({
      schemaKind: 'string',
      optional() { return { schemaKind: 'string', optional: true }; },
    }),
    number: () => ({
      schemaKind: 'number',
      optional() { return { schemaKind: 'number', optional: true }; },
    }),
    object: (properties) => ({ schemaKind: 'object', properties }),
  };
}

function setup(options = {}) {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpSafeModeGate();
  const counters = createMcoV1Counters();
  const adapter = createOmpReferenceAdapter({
    store,
    gate,
    // The safe patch admits a candidate only when it knows its marker; the
    // V1 frame joins the admitted markers, exactly as the extension does it.
    patch: createOmpSafePatchProducer({ supportedSummaries: [V1_FRAME_MARKER] }),
    registry: createCompressorRegistry(createCompressorSetA()),
    mode: 'laboratory',
    v1: { enabled: true, laboratory: true, counters },
    ...options,
  });
  let tool = null;
  const accepted = adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool(config) { tool = config; },
  });
  assert.equal(accepted, true);
  return { backend, store, gate, adapter, counters, tool };
}

function attest(gate) {
  const sentinel = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
  const summary = '[mco-log-summary:v1 lines=100 kept=3 omitted=97]\n[mco-omitted: 97 lines]\n';
  const report = gate.attest({
    sessionJsonl: JSON.stringify({ type: 'message', message: {
      role: 'toolResult', toolCallId: CALL, toolName: 'bash',
      content: [{ type: 'text', text: summary }],
      details: {
        wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
        trace: { mco: '[mco-redacted-truncated]', redacted: true, truncated: true },
      },
    } }),
    mutatedWireBody: JSON.stringify({ model: 'mock', messages: [{ role: 'tool', content: summary }] }),
    baselineWireBody: JSON.stringify({ model: 'mock', messages: [] }),
    bypassWireBody: JSON.stringify({ model: 'mock', messages: [] }),
    toolCallId: CALL,
    sentinel,
  });
  assert.equal(report.pass, true, report.code);
}

function referenceOf(patch) {
  const marker = patch?.content?.[0]?.text?.match(/\[mco-ref:[^\]\r\n]+\]/);
  assert.ok(marker, 'the published excerpt must carry the reference to the full original');
  return marker[0];
}

test('TK-14/R29: the feature flag is off by default', () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({
    store, gate, mode: 'laboratory',
    registry: createCompressorRegistry(createCompressorSetA()),
  });
  assert.equal(adapter.v1.enabled, false);
});

test('TK-14/R29: the laboratory mode is the laboratory', () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpSafeModeGate();
  const adapter = createOmpReferenceAdapter({
    store, gate, mode: 'laboratory',
    registry: createCompressorRegistry(createCompressorSetA()),
    v1: { enabled: true },
  });
  assert.equal(adapter.v1.enabled, true, 'the laboratory mode is the laboratory');
});

test('TK-14/R29: the product path without the laboratory keeps the compressed behaviour', () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSION,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
  });
  const adapter = createOmpReferenceAdapter({
    store, gate, mode: 'product',
    patch: createOmpSafePatchProducer(),
    registry: createCompressorRegistry(createCompressorSetA()),
    v1: { enabled: true },
  });
  assert.equal(adapter.v1.enabled, false, 'the product path keeps the compressed behaviour');
});

test('TK-14/R29: with the flag on the agent sees an excerpt and the store keeps the whole', async () => {
  const { adapter, gate, backend, counters } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);

  const original = event();
  const snapshot = JSON.stringify(original);
  const patch = await adapter.handleToolResult(original, session());

  assert.ok(patch, 'the tool result must be replaced');
  const published = patch.content[0].text;
  assert.ok(published.startsWith('[mco-v1 '), 'the excerpt carries the V1 frame');
  assert.ok(published.includes('svc-003'), 'the outlier row is visible');
  assert.ok(published.includes('svc-017'), 'the outlier row is visible');
  assert.ok(published.includes('svc-026'), 'the outlier row is visible');
  assert.ok(published.length < TABLE.length, 'the excerpt is smaller than the original');
  assert.ok(referenceOf(patch), 'the excerpt carries the reference');
  assert.equal(JSON.stringify(original), snapshot, 'the host event itself is never mutated');

  // The store keeps the **whole** original, not the excerpt.
  const stored = (await backend.list()).filter((entry) => entry.id !== JOURNAL_ID);
  assert.equal(stored.length, 1);
  const content = Buffer.from(stored[0].bytes).toString('utf8');
  assert.equal(content, TABLE, 'the stored original is byte-identical');
  assert.equal(counters.published, 1);
  assert.equal(counters.unchanged, 0);
});

test('TK-14/R29: the restore serves the whole original and a range of it', async () => {
  const { adapter, gate, tool } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);
  const patch = await adapter.handleToolResult(event(), session());
  const reference = referenceOf(patch);

  const whole = await tool.execute('call_restore_0001', { reference }, null, null, session());
  assert.equal(whole.isError, false);
  assert.equal(whole.content[0].text, TABLE, 'without a range the whole original is returned');

  const chunk = await tool.execute(
    'call_restore_0002', { reference, chunkId: 'c0' }, null, null, session(),
  );
  assert.equal(chunk.isError, false);
  assert.ok(chunk.content[0].text.length > 0);
  assert.ok(TABLE.includes(chunk.content[0].text), 'the slice belongs to the stored original');

  const lines = await tool.execute(
    'call_restore_0003', { reference, startLine: 4, endLine: 5 }, null, null, session(),
  );
  assert.equal(lines.isError, false);
  assert.equal(lines.content[0].text, 'svc-001  1001  1  0.1000  stable\n'
    + 'svc-002  1002  2  0.1000  stable\n');
});

test('TK-14/R29: the restore refuses a range it cannot resolve', async () => {
  const { adapter, gate, tool } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);
  const patch = await adapter.handleToolResult(event(), session());
  const reference = referenceOf(patch);

  const bad = await tool.execute(
    'call_restore_0004', { reference, chunkId: '../secrets' }, null, null, session(),
  );
  assert.equal(bad.isError, true);
});

test('TK-14/R29: a foreign session cannot restore the reference', async () => {
  const { adapter, gate, tool } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);
  const patch = await adapter.handleToolResult(event(), session());
  const reference = referenceOf(patch);

  const foreign = await tool.execute(
    'call_restore_0005', { reference }, null, null, session(FOREIGN),
  );
  assert.equal(foreign.isError, true);
  assert.equal(foreign.content[0].text.includes(TABLE), false);
});

test('TK-14/R29: a small result and an error result stay untouched', async () => {
  const { adapter, gate, backend } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);

  const small = event({ content: [{ type: 'text', text: 'too small to matter' }] });
  assert.equal(await adapter.handleToolResult(small, session()), undefined);

  const failed = event({ isError: true });
  assert.equal(await adapter.handleToolResult(failed, session()), undefined);

  assert.equal((await backend.list()).length, 0, 'nothing was stored');
});

test('TK-14/R29: a result of a foreign agent kind stays untouched', async () => {
  const { adapter, gate, backend } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);
  assert.equal(await adapter.handleToolResult(event(), session(SESSION, 'sub')), undefined);
  assert.equal((await backend.list()).length, 0);
});

test('TK-14/R29: the tool schema knows the range parameters only when V1 is on', () => {
  const { tool } = setup();
  assert.equal(tool.parameters.properties.reference.schemaKind, 'string');
  assert.equal(tool.parameters.properties.chunkId.schemaKind, 'string');
  assert.equal(tool.parameters.properties.chunkId.optional, true);
  assert.equal(tool.parameters.properties.startLine.schemaKind, 'number');

  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const gate = createOmpSafeModeGate();
  const plain = createOmpReferenceAdapter({
    store, gate, mode: 'laboratory',
    registry: createCompressorRegistry(createCompressorSetA()),
  });
  let plainTool = null;
  plain.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool(config) { plainTool = config; },
  });
  assert.deepEqual(Object.keys(plainTool.parameters.properties), ['reference']);
});
