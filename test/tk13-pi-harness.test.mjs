/**
 * TK-13 — the native Pi harness helpers.
 *
 * These are deterministic, offline unit tests of the **harness**: the wire
 * helpers, the session readers, the evidence classifier and the contract
 * evaluation. They start no Pi process and contact no provider.
 *
 * The native acceptance itself lives in `scripts/tk13-pi-native-contracts.mjs`
 * and `scripts/tk13-pi-host-integration.mjs`; these tests only prove that the
 * harness reads Pi's own shapes correctly and fails closed when the evidence
 * is missing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CONTRACT_NATIVE_CHECKS,
  DIAGNOSTIC_CODES,
  buildSnapshot,
  countToolResults,
  evaluateContracts,
  findPersistedToolResult,
  markerLocations,
  offeredToolNames,
  persistedToolText,
  redactedSpanCheck,
  restoredMatchesRedactedOriginal,
  selectRestoreResultRequest,
  selectToolResultRequest,
  sessionSecretLocations,
  sessionToolResultSummary,
  toolText,
} from '../scripts/tk13-pi-native-contracts.mjs';

const SECRET = 'sk-mcotk13marker7q9x3kd';
const TOOL_ID = 'call_mco_stable_0001';
const MARKER = '[mco-log-summary:v1';

/** A Pi request body in Pi's own OpenAI-completions shape. */
function piRequest({ toolText: text = '', toolCallId = TOOL_ID } = {}) {
  return {
    model: 'fixture',
    messages: [
      { role: 'system', content: 'system' },
      { role: 'user', content: [{ type: 'text', text: 'go' }] },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{
          id: toolCallId,
          type: 'function',
          function: { name: 'bash', arguments: '{"command":"cat f"}' },
        }],
      },
      { role: 'tool', content: text, tool_call_id: toolCallId },
    ],
    stream: true,
    tools: [{
      type: 'function',
      function: { name: 'bash', parameters: { type: 'object' } },
    }, {
      type: 'function',
      function: { name: 'mco_restore_original', parameters: { type: 'object' } },
    }],
  };
}

/** A Pi session JSONL in Pi's own persisted shape. */
function piSession({ toolText: text = '', toolCallId = TOOL_ID, toolName = 'bash' } = {}) {
  return [
    JSON.stringify({
      type: 'session', version: 3, id: 'sess-1', timestamp: '2026-01-01T00:00:00.000Z', cwd: '/tmp',
    }),
    JSON.stringify({
      type: 'message', id: 'e1', parentId: null, timestamp: '2026-01-01T00:00:01.000Z',
      message: { role: 'user', content: [{ type: 'text', text: 'go' }], timestamp: 1 },
    }),
    JSON.stringify({
      type: 'message', id: 'e2', parentId: 'e1', timestamp: '2026-01-01T00:00:02.000Z',
      message: {
        role: 'toolResult', toolCallId, toolName,
        content: [{ type: 'text', text }], isError: false, timestamp: 2,
      },
    }),
  ].join('\n') + '\n';
}

test('toolText reads Pi\'s string tool content', () => {
  assert.equal(toolText({ role: 'tool', content: 'plain' }), 'plain');
  assert.equal(
    toolText({ role: 'tool', content: [{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }] }),
    'a\nb',
  );
  assert.equal(toolText({ role: 'tool' }), '');
});

test('offeredToolNames reads Pi\'s tools array', () => {
  assert.deepEqual(offeredToolNames(piRequest()), ['bash', 'mco_restore_original']);
  assert.deepEqual(offeredToolNames({}), []);
});

test('findPersistedToolResult reads Pi\'s toolResult role, not tool_result', () => {
  const persisted = findPersistedToolResult(piSession({ toolText: 'X' }), TOOL_ID);
  assert.notEqual(persisted, null);
  assert.equal(persisted.role, 'toolResult');
  assert.equal(persistedToolText(persisted), 'X');

  // The snake_case role must not match: an adapter that filters on it drops
  // every entry.
  const snake = piSession({ toolText: 'X' }).replace('"role":"toolResult"', '"role":"tool_result"');
  assert.equal(findPersistedToolResult(snake, TOOL_ID), null);
});

test('findPersistedToolResult refuses an ambiguous or unknown call', () => {
  assert.equal(findPersistedToolResult(piSession(), 'call_other'), null);
  assert.equal(findPersistedToolResult('not json', TOOL_ID), null);
});

test('selectToolResultRequest picks the request that carries the result', () => {
  const capture = { raw: 'RAW', body: piRequest({ toolText: 'result' }) };
  const selected = selectToolResultRequest([capture], TOOL_ID);
  assert.equal(selected, capture);
  assert.equal(selectRestoreResultRequest([capture], TOOL_ID), capture);
  assert.equal(selectToolResultRequest([capture], 'call_missing'), null);
});

test('selectToolResultRequest refuses an ambiguous selection', () => {
  const first = { raw: 'A', body: piRequest({ toolText: 'one' }) };
  const second = { raw: 'B', body: piRequest({ toolText: 'two' }) };
  assert.equal(selectToolResultRequest([first, second], TOOL_ID), null);
});

test('countToolResults counts the answers inside one request', () => {
  const body = piRequest({ toolText: 'r' });
  body.messages.push({ role: 'tool', content: 'r', tool_call_id: TOOL_ID });
  assert.equal(countToolResults([{ raw: 'R', body }], TOOL_ID), 2);
  assert.equal(countToolResults([], TOOL_ID), 0);
});

test('sessionToolResultSummary is content-free', () => {
  const summary = sessionToolResultSummary(piSession({ toolText: MARKER + ' x' }), MARKER);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].toolCallId, TOOL_ID);
  assert.equal(summary[0].toolName, 'bash');
  assert.equal(summary[0].hasMarker, true);
  assert.ok(!JSON.stringify(summary).includes('x"'));
});

test('sessionSecretLocations names the role and the field, never the value', () => {
  const locations = sessionSecretLocations(piSession({ toolText: 'has ' + SECRET }), SECRET);
  assert.equal(locations.length, 1);
  assert.equal(locations[0].role, 'toolResult');
  assert.equal(locations[0].field, 'content.text');
  assert.ok(!JSON.stringify(locations).includes(SECRET));
});

test('markerLocations names the role and the field, never the value', () => {
  const locations = markerLocations(piSession({ toolText: MARKER + ' x' }), MARKER);
  assert.equal(locations.length, 1);
  assert.equal(locations[0].role, 'toolResult');
  assert.equal(locations[0].field, 'content.text');
});

test('restoredMatchesRedactedOriginal compares against the stored bytes', () => {
  const original = 'before ' + SECRET + ' after';
  const redacted = 'before [REDACTED:prefixed-api-key] after';
  assert.equal(restoredMatchesRedactedOriginal(original, redacted).ok, true);
  // The stored bytes are the authority: a value that is not among them fails.
  assert.equal(
    restoredMatchesRedactedOriginal(original, redacted, ['something else']).ok,
    false,
  );
  assert.equal(restoredMatchesRedactedOriginal(original, 'other').ok, false);
  assert.equal(restoredMatchesRedactedOriginal(null, 'x').ok, false);
});

test('redactedSpanCheck constrains what a redaction may change', () => {
  const original = 'keep before ' + SECRET + ' keep after';
  const restored = 'keep before [REDACTED:prefixed-api-key] keep after';
  assert.equal(redactedSpanCheck(original, restored, SECRET).ok, true);
  // A restore that changes more than the secret span fails.
  assert.equal(redactedSpanCheck(original, 'different', SECRET).ok, false);
  // A restore that still carries the secret fails.
  assert.equal(redactedSpanCheck(original, original, SECRET).ok, false);
});

test('buildSnapshot keeps the raw request body, never a re-serialisation', () => {
  const snapshot = buildSnapshot({
    originalText: 'o', marker: MARKER, sentinel: SECRET,
    baseline: { request: piRequest(), raw: 'RAW-BYTES' },
  });
  assert.equal(snapshot.baseline.rawBody, 'RAW-BYTES');
  assert.equal(snapshot.passthrough, null);
});

test('evaluateContracts reports a PASS for a complete snapshot', () => {
  // The shared verifier demands a specific shape: the roles must be
  // exactly system/user/assistant/tool, the original must exceed 500 bytes,
  // the mutated text must stay below 500 bytes and carry the marker, and the
  // passthrough must still carry the secret.
  const original = ('line of the original output\n'.repeat(40)) + SECRET;
  const mutated = MARKER + ' [mco-ref:abc]';
  const baselineBody = piRequest({ toolText: original });
  const passthroughBody = piRequest({ toolText: original });
  const mutateBody = piRequest({ toolText: mutated });
  const evaluation = evaluateContracts({
    originalText: original,
    marker: MARKER,
    sentinel: SECRET,
    baseline: { request: baselineBody, raw: 'A' },
    passthrough: { request: passthroughBody, raw: 'A' },
    mutate: { request: mutateBody, raw: 'B' },
    unknown: {
      request: piRequest({ toolText: 'not found', toolCallId: 'call_unknown' }),
      raw: 'C',
    },
    session: { role: 'toolResult', content: [{ type: 'text', text: mutated }], details: {} },
    restore: {
      ok: true, loops: 0, transport: 'tool',
      registeredName: 'mco_restore_original', content: original,
      advertised: true, redacted: true, sessionMatched: true,
    },
    lost: { lost: true, error: 'gone' },
    passthroughSecretPresent: true,
    mutateWireSecretFree: true,
    sessionSecretFree: true,
    unknownRounds: 1,
  });
  const failures = evaluation.results.filter((result) => result.status !== 'PASS');
  assert.deepEqual(failures.map((failure) => failure.id + ': ' + failure.note), []);
  assert.equal(evaluation.overall, 'PASS');
});

test('the native checks only turn a PASS into a FAIL', () => {
  // C4 requires the untouched passthrough to still carry the secret.
  const check = CONTRACT_NATIVE_CHECKS.C4({ passthroughSecretPresent: false });
  assert.notEqual(check, null);
  assert.equal(check.code, DIAGNOSTIC_CODES.PASSTHROUGH_SECRET_MISSING);
  assert.equal(CONTRACT_NATIVE_CHECKS.C4({ passthroughSecretPresent: true }), null);
});
