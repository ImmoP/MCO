/**
 * TK-14/R43 — the **selective compression** of MCO-V1.
 *
 * The V1 path publishes an *excerpt* of a tool result instead of the result
 * itself. That is a lossy operation, and the loss costs a **second turn**:
 * the model must call the restore tool to see the rest. A result MCO cannot
 * shrink materially therefore costs tokens twice and buys nothing.
 *
 * These tests pin the three decisions of the selective policy:
 *
 * 1. a **small** result goes through untouched — no excerpt, no store write,
 *    no reference, therefore no restore;
 * 2. a **large, redundant** result is compressed and the original comes back
 *    byte for byte;
 * 3. a **precision critical** result goes through untouched — no
 *    condensation, no corruption.
 *
 * The tests are offline and deterministic. The native path over the real
 * OMP host is proved by `scripts/tk14-r35-local-beta-native.mjs`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  JOURNAL_ID, STORE_MODES, V1_FRAME_MARKER, createCompressorRegistry,
  createCompressorSetA, createMemoryBackend, createRedactedStore,
} from '@mco/core';
import { createOmpSafeModeGate, createOmpSafePatchProducer } from '../src/tk11-safe-mode.js';
import { createOmpReferenceAdapter } from '../src/tk12-reference-adapter.js';
import { createMcoV1Counters, MCO_V1_SELECTIVE_MIN_BYTES } from '../src/tk14-mco-v1.js';
import {
  decideSelectiveCompression,
  isPrecisionCritical,
  measureRestoreSchemaOverhead,
  MCO_SELECTIVE_MIN_ADVANTAGE_BYTES,
  MCO_SELECTIVE_MIN_ADVANTAGE_RATIO,
  RESTORE_TOOL_WIRE_SHAPE,
  SELECTIVE_CODES,
} from '../src/tk14-selective-compression.js';

const SESSION = 'tk43-selective-session';
const CALL = 'call_tk43_selective';

/**
 * A metrics table with three outliers.
 *
 * The rows are **redundant** — 140 of them carry the same four numbers — so
 * the excerpt has something to drop and the byte advantage is real.
 */
const REDUNDANT_TABLE = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 140 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 7 ? 41 : index === 23 ? 58 : index === 41 ? 62 : (index % 4);
    const rate = index === 7 ? 4.0000 : index === 23 ? 3.4991 : index === 41 ? 2.1129 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
].join('\n') + '\n';

/**
 * A result **between** the V1's own minimum (1 KiB) and the selective
 * threshold (4 KiB).
 *
 * The two gates are separate layers: the V1's own minimum says "too small
 * to look at at all", the selective threshold says "too small to compress".
 * A fixture below 1 KiB would stop at the first gate and prove nothing
 * about the selective policy.
 */
const SMALL_TABLE = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 40 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 7 ? 41 : index === 23 ? 58 : (index % 4);
    const rate = index === 7 ? 4.0000 : index === 23 ? 3.4991 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
].join('\n') + '\n';

/**
 * A **precision critical** table: the same shape, but the rates carry seven
 * decimals and the file carries a checksum. A rounded rate is a different
 * rate, and a checksum is a checksum — neither may be condensed.
 */
const PRECISION_TABLE = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 140 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 7 ? 41 : index === 23 ? 58 : index === 41 ? 62 : (index % 4);
    const rate = index === 7 ? 4.0000123 : index === 23 ? 3.4991876 : index === 41 ? 2.1129345 : 0.1000004;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(7)}  stable`;
  }),
  'checksum=sha256:9f8e7d6c5b4a39281706f5e4d3c2b1a0',
].join('\n') + '\n';

const PROMPT = 'Name every service whose ERROR_RATE is above 2 percent.';

const DETAILS = Object.freeze({
  wallTimeNoticeEmitted: false, timeoutSeconds: 30, wallTimeMs: 18,
  trace: { v: 1, script: 'node test-module.js', history: [{ text: REDUNDANT_TABLE }], units: [] },
});

function session(id = SESSION, kind = 'main') {
  return { agent: { kind }, sessionManager: { getSessionId: () => id } };
}

function event(text, overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    details: DETAILS,
    input: { command: 'cat metrics.txt' },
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
    patch: createOmpSafePatchProducer({ supportedSummaries: [V1_FRAME_MARKER] }),
    registry: createCompressorRegistry(createCompressorSetA()),
    mode: 'laboratory',
    ...options,
    // The `v1` options are **merged**, not replaced: a caller which states
    // only the selective thresholds keeps the shared counters.
    v1: { enabled: true, laboratory: true, counters, ...(options.v1 ?? {}) },
  });
  let tool = null;
  const accepted = adapter.registerRestoreTool({
    zod: fakeOmpSchemaBuilder(),
    registerTool(config) { tool = config; },
  });
  assert.equal(accepted, true);
  return { backend, store, gate, adapter, counters, tool };
}

/**
 * The safe mode's attestation.
 *
 * The gate certifies the **shape** of a published tool result, not the
 * result's content: it needs a summary the gate knows, the trace marker and
 * a wire body which carries the same summary. The attested text is
 * therefore the gate's own summary, exactly as the R29 tests do it.
 */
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

/* ===================================================================== *
 * 1 — the policy itself
 * ===================================================================== */

test('R43/1: a small result is bypassed, whatever the plan says', () => {
  const decision = decideSelectiveCompression({
    text: 'a short tool result',
    plan: { status: 'selected', frameBytes: 10 },
  });
  assert.equal(decision.decision, 'bypass');
  assert.equal(decision.code, SELECTIVE_CODES.BYPASS_TOO_SMALL);
  assert.equal(decision.expectedBytes, null, 'a bypass expects no published bytes');
});

test('R43/1: the threshold is 4 KiB', () => {
  assert.equal(MCO_V1_SELECTIVE_MIN_BYTES, 4096);
  const justBelow = 'x'.repeat(MCO_V1_SELECTIVE_MIN_BYTES - 1);
  const exactly = 'x'.repeat(MCO_V1_SELECTIVE_MIN_BYTES);
  assert.equal(
    decideSelectiveCompression({ text: justBelow, plan: { status: 'selected', frameBytes: 10 } }).code,
    SELECTIVE_CODES.BYPASS_TOO_SMALL,
  );
  // At exactly 4 KiB the size gate is passed, and the next gate decides.
  assert.notEqual(
    decideSelectiveCompression({ text: exactly, plan: { status: 'selected', frameBytes: 10 } }).code,
    SELECTIVE_CODES.BYPASS_TOO_SMALL,
  );
});

test('R43/1: a large result without a sufficient advantage is bypassed', () => {
  const text = 'y'.repeat(20000);
  const decision = decideSelectiveCompression({
    text,
    // 95 % of the original: the win is real but too small to pay for a turn.
    plan: { status: 'selected', frameBytes: 19000 },
  });
  assert.equal(decision.decision, 'bypass');
  assert.equal(decision.code, SELECTIVE_CODES.BYPASS_NO_ADVANTAGE);
  assert.equal(decision.advantageBytes, 1000);
  assert.ok(decision.advantageRatio < MCO_SELECTIVE_MIN_ADVANTAGE_RATIO);
});

test('R43/1: a large result with a sufficient advantage is compressed', () => {
  const text = 'y'.repeat(20000);
  const decision = decideSelectiveCompression({
    text,
    plan: { status: 'selected', frameBytes: 2000 },
  });
  assert.equal(decision.decision, 'compress');
  assert.equal(decision.code, SELECTIVE_CODES.COMPRESS);
  assert.equal(decision.advantageBytes, 18000);
  assert.ok(decision.advantageRatio >= MCO_SELECTIVE_MIN_ADVANTAGE_RATIO);
  assert.ok(decision.advantageBytes >= MCO_SELECTIVE_MIN_ADVANTAGE_BYTES);
});

test('R43/1: a plan which selected nothing is a bypass', () => {
  const decision = decideSelectiveCompression({
    text: 'z'.repeat(20000),
    plan: { status: 'unchanged', reason: 'MCO_V1_NOTHING_OMITTED' },
  });
  assert.equal(decision.decision, 'bypass');
  assert.equal(decision.code, SELECTIVE_CODES.BYPASS_NO_SELECTION);
});

test('R43/1: the decision is deterministic', () => {
  const plan = { status: 'selected', frameBytes: 2000 };
  const first = decideSelectiveCompression({ text: REDUNDANT_TABLE, plan });
  const second = decideSelectiveCompression({ text: REDUNDANT_TABLE, plan });
  assert.deepEqual(first, second);
});

/* ===================================================================== *
 * 2 — the precision guard
 * ===================================================================== */

test('R43/2: precision critical content is recognised', () => {
  assert.equal(isPrecisionCritical(PRECISION_TABLE), true, 'seven decimals are precision');
  assert.equal(isPrecisionCritical('sha256:9f8e7d6c5b4a39281706f5e4d3c2b1a0'), true);
  assert.equal(isPrecisionCritical('id 123e4567-e89b-12d3-a456-426614174000'), true);
});

test('R43/2: ordinary content is not precision critical', () => {
  assert.equal(isPrecisionCritical(REDUNDANT_TABLE), false, 'four decimals are not precision');
  assert.equal(isPrecisionCritical('x'.repeat(100000)), false, 'a run of letters is not a hash');
  assert.equal(isPrecisionCritical('The service reported an error rate of 4.0 percent.'), false);
});

test('R43/2: a precision critical result is bypassed, whatever the advantage', () => {
  const decision = decideSelectiveCompression({
    text: PRECISION_TABLE,
    // A frame which would be a tenth of the original: the advantage is
    // ample, but the content must not be condensed.
    plan: { status: 'selected', frameBytes: 500 },
  });
  assert.equal(decision.decision, 'bypass');
  assert.equal(decision.code, SELECTIVE_CODES.BYPASS_PRECISION_CRITICAL);
});

/* ===================================================================== *
 * 3 — the schema overhead
 * ===================================================================== */

test('R43/3: the restore schema overhead is measured in bytes, not in tokens', () => {
  const overhead = measureRestoreSchemaOverhead();
  assert.ok(overhead.totalBytes > 0);
  // Die Summe der Teile ist der **Inhalt**; der Rahmen des Hosts
  // (`{"type":"function","function":{…}}`) kommt **dazu**. Beides sind
  // Bytes, und beides wird im Bericht genannt.
  assert.ok(
    overhead.totalBytes >= overhead.nameBytes + overhead.descriptionBytes + overhead.schemaBytes,
    'the wire shape costs at least the sum of its parts',
  );
  assert.equal(
    overhead.totalBytes,
    Buffer.byteLength(JSON.stringify(RESTORE_TOOL_WIRE_SHAPE), 'utf8'),
    'the total is the wire shape as the host sends it',
  );
  assert.equal(typeof overhead.totalBytes, 'number');
  // The figure is a **byte** figure. There is no measured byte-token
  // relation, so the module must not pretend to know one.
  assert.equal(overhead.tokens, undefined, 'there is no token figure here');
});

/* ===================================================================== *
 * 4 — the seam: the three cases end to end
 * ===================================================================== */

test('R43/4: a small result goes through untouched and leaves no trace', async () => {
  const { adapter, gate, backend, counters } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);

  const small = event(SMALL_TABLE);
  const snapshot = JSON.stringify(small);
  const patch = await adapter.handleToolResult(small, session());

  assert.equal(patch, undefined, 'a bypass is a pass-through: the host keeps its own result');
  assert.equal(JSON.stringify(small), snapshot, 'the host event is never mutated');
  assert.equal((await backend.list()).length, 0, 'nothing was stored, so nothing can be restored');
  assert.equal(counters.published, 0);
  assert.equal(counters.bypassed, 1);
  assert.equal(counters.reasons[SELECTIVE_CODES.BYPASS_TOO_SMALL], 1);
});

test('R43/4: a large redundant result is compressed and restores byte for byte', async () => {
  const { adapter, gate, backend, counters, tool } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);

  const original = event(REDUNDANT_TABLE);
  const patch = await adapter.handleToolResult(original, session());

  assert.ok(patch, 'the large result must be intercepted');
  const published = patch.content[0].text;
  assert.ok(published.startsWith(V1_FRAME_MARKER), 'the excerpt carries the V1 frame');
  assert.ok(published.length < REDUNDANT_TABLE.length, 'the excerpt is smaller than the original');

  // The advantage must be **sufficient** — that is the whole point of the
  // selective policy.
  const advantage = REDUNDANT_TABLE.length - published.length;
  assert.ok(advantage >= MCO_SELECTIVE_MIN_ADVANTAGE_BYTES, `advantage ${advantage} bytes`);
  assert.ok(advantage / REDUNDANT_TABLE.length >= MCO_SELECTIVE_MIN_ADVANTAGE_RATIO);

  // The relevant information is there without a restore.
  for (const id of ['svc-007', 'svc-023', 'svc-041']) {
    assert.ok(published.includes(id), `${id} must be visible without a restore`);
  }

  // The store keeps the **whole** original, byte for byte.
  const stored = (await backend.list()).filter((entry) => entry.id !== JOURNAL_ID);
  assert.equal(stored.length, 1);
  assert.equal(Buffer.from(stored[0].bytes).toString('utf8'), REDUNDANT_TABLE);

  // The restore brings it back byte for byte.
  const reference = referenceOf(patch);
  const read = await tool.execute('call_restore_1', { reference }, null, null, session());
  assert.equal(read.isError, false);
  assert.equal(read.content[0].text, REDUNDANT_TABLE, 'the whole original is restored');

  assert.equal(counters.published, 1);
  assert.equal(counters.compressed, 1);
  assert.equal(counters.bypassed, 0);
});

test('R43/4: a precision critical result is not condensed and not corrupted', async () => {
  const { adapter, gate, backend, counters } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);

  const original = event(PRECISION_TABLE);
  const snapshot = JSON.stringify(original);
  const patch = await adapter.handleToolResult(original, session());

  assert.equal(patch, undefined, 'a precision critical result goes through untouched');
  assert.equal(JSON.stringify(original), snapshot, 'the host event is never mutated');
  assert.equal((await backend.list()).length, 0, 'nothing was stored');
  assert.equal(counters.published, 0);
  assert.equal(counters.bypassed, 1);
  assert.equal(counters.reasons[SELECTIVE_CODES.BYPASS_PRECISION_CRITICAL], 1);

  // The content itself is untouched: every rate keeps its seven decimals
  // and the checksum is still there.
  assert.ok(original.content[0].text.includes('4.0000123'));
  assert.ok(original.content[0].text.includes('checksum=sha256:9f8e7d6c5b4a39281706f5e4d3c2b1a0'));
});

/* ===================================================================== *
 * 5 — no repeated publication of the same frame
 * ===================================================================== */

test('R43/5: the same tool call is published only once', async () => {
  const { adapter, gate, backend, counters } = setup();
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);

  const first = await adapter.handleToolResult(event(REDUNDANT_TABLE), session());
  assert.ok(first, 'the first delivery is published');

  const second = await adapter.handleToolResult(event(REDUNDANT_TABLE), session());
  assert.equal(second, undefined, 'the same call must not be published a second time');
  assert.equal(counters.published, 1);
  assert.equal(counters.reasons.MCO_V1_DUPLICATE_TOOL_RESULT, 1);

  // Exactly one original was stored: the second delivery left no second
  // copy and no second reference.
  const stored = (await backend.list()).filter((entry) => entry.id !== JOURNAL_ID);
  assert.equal(stored.length, 1);
});

/* ===================================================================== *
 * 6 — the selective thresholds are the controller's own
 * ===================================================================== */

test('R43/6: the controller uses the selective thresholds', async () => {
  const { adapter, gate, backend, counters } = setup({
    v1: { enabled: true, laboratory: true, selective: { minBytes: 1000000 } },
  });
  attest(gate);
  adapter.v1.capturePrompt(PROMPT);

  const patch = await adapter.handleToolResult(event(REDUNDANT_TABLE), session());
  assert.equal(patch, undefined, 'a raised threshold bypasses even the large result');
  assert.equal((await backend.list()).length, 0);
  assert.equal(counters.bypassed, 1);
});
