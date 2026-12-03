/**
 * Source-level and pure-function tests for TK-12's native C1–C11 runner.
 *
 * These tests do **not** launch OMP, do not contact a provider and do not
 * produce any credential. They prove the two things that can be decided
 * without the native run:
 *
 *   1. the runner classifies observed evidence correctly — an observed
 *      violation is FAIL, a missing observation is BLOCKED, and neither can
 *      ever become PASS;
 *   2. the negative cases the acceptance depends on really block: a missing
 *      wire capture, a tampered session, a missing tool registration and a
 *      lost store entry.
 *
 * The native run itself is executed by
 * `node scripts/tk12-omp-native-contracts.mjs --omp <omp.exe>`.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import {
  CONTRACT_EVIDENCE,
  CONTRACT_NATIVE_CHECKS,
  DIAGNOSTIC_CODES,
  buildSnapshot,
  countToolResults,
  evaluateContracts,
  findPersistedToolResult,
  fixtureSource,
  markerLocations,
  redactedSpanCheck,
  restoredMatchesRedactedOriginal,
  selectRestoreResultRequest,
  selectToolResultRequest,
  sessionToolResultSummary,
  harnessRuntime,
  ompRuntimeVersion,
  runNativeContracts,
} from '../../../scripts/tk12-omp-native-contracts.mjs';
import { redactTextForStore } from '@mco/core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const runner = path.join(root, 'scripts/tk12-omp-native-contracts.mjs');
const lab = path.join(root, 'fixtures/tk12-omp-native-contracts-probe.ts');

const CALL_ID = 'call_mco_stable_0001';
const RESTORE_ID = 'call_mco_restore_0002';
// The runner's synthetic secret: a catalogue-detected credential shape, so
// the redaction removes it and the C5 check can actually be satisfied.
const SENTINEL = 'sk-mcotk12marker7q9x3kd';
const MARKER = '[mco-log-summary:v1';
const ORIGINAL = 'PASS test/module-0.test.js\n' + 'x'.repeat(600) + '\n' + SENTINEL + '\n';
const MUTATED = MARKER + ' lines=2 kept=0 omitted=2]\n[mco-omitted: 2 lines: passing-tests]\n';


function assistantToolCall(id = CALL_ID) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{ id, type: 'function', function: { name: 'bash', arguments: '{}' } }],
  };
}

function request(text, toolCallId = CALL_ID) {
  return {
    model: 'fixture',
    messages: [
      { role: 'system', content: 'system' },
      { role: 'user', content: 'user' },
      assistantToolCall(toolCallId),
      { role: 'tool', tool_call_id: toolCallId, content: text },
    ],
  };
}

/** A complete, fully observed evidence bundle. */
function evidenceBundle() {
  const baseline = request(ORIGINAL);
  const passthrough = structuredClone(baseline);
  const mutate = request(MUTATED);
  return {
    originalText: ORIGINAL,
    marker: MARKER,
    sentinel: SENTINEL,
    baseline: { request: baseline, raw: JSON.stringify(baseline), toolText: ORIGINAL },
    passthrough: {
      request: passthrough,
      raw: JSON.stringify(passthrough),
      toolText: ORIGINAL,
    },
    mutate: { request: mutate, raw: JSON.stringify(mutate), toolText: MUTATED },
    unknown: {
      request: {
        model: 'fixture',
        messages: [{
          role: 'tool', tool_call_id: 'call_mco_unknown_0003',
          content: 'Tool mco_unknown_tool_probe not found',
        }],
      },
      raw: '',
      toolText: 'Tool mco_unknown_tool_probe not found',
    },
    session: {
      role: 'toolResult',
      content: [{ type: 'text', text: MUTATED }],
      details: { trace: { mco: '[mco-redacted-truncated]', redacted: true, truncated: true } },
    },
    restore: {
      ok: true,
      content: 'PASS test/module-0.test.js\n' + 'x'.repeat(600) + '\n[redacted]\n',
      loops: 0,
      transport: 'tool',
      registeredName: 'mco_restore_original',
      advertised: true,
      redacted: true,
      sessionMatched: true,
    },
    lost: { lost: true, error: 'the stored original was lost', fallback: false },
    passthroughSecretPresent: true,
    sessionSecretFree: true,
    mutateWireSecretFree: true,
    unknownRounds: 1,
  };
}

function statusOf(evaluation, id) {
  return evaluation.results.find((result) => result.id === id);
}

test('the runner evaluates a fully observed bundle as eleven PASS', () => {
  const evaluation = evaluateContracts(evidenceBundle());
  assert.equal(evaluation.results.length, 11);
  assert.equal(evaluation.passed, 11);
  assert.equal(evaluation.failed, 0);
  assert.equal(evaluation.blocked, 0);
  assert.equal(evaluation.overall, 'PASS');
  for (const result of evaluation.results) {
    assert.equal(result.status, 'PASS');
    assert.equal(result.code, DIAGNOSTIC_CODES.VERIFIED);
  }
});

test('a missing wire capture blocks exactly the contracts that need it', () => {
  const evidence = evidenceBundle();
  evidence.mutate = null;
  const evaluation = evaluateContracts(evidence);
  for (const id of ['C1', 'C2', 'C3', 'C5', 'C6', 'C9', 'C10']) {
    assert.equal(statusOf(evaluation, id).status, 'BLOCKED');
    assert.equal(statusOf(evaluation, id).code, DIAGNOSTIC_CODES.NO_MUTATE);
  }
  for (const id of ['C4', 'C7', 'C8', 'C11']) {
    assert.equal(statusOf(evaluation, id).status, 'PASS');
  }
  assert.equal(evaluation.overall, 'BLOCKED');
});

test('a missing passthrough capture blocks C4 and C8 but leaves the rest provable', () => {
  const evidence = evidenceBundle();
  evidence.passthrough = null;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C4').status, 'BLOCKED');
  assert.equal(statusOf(evaluation, 'C4').code, DIAGNOSTIC_CODES.NO_PASSTHROUGH);
  assert.equal(statusOf(evaluation, 'C8').status, 'BLOCKED');
  assert.equal(statusOf(evaluation, 'C1').status, 'BLOCKED');
  assert.equal(statusOf(evaluation, 'C3').status, 'PASS');
  assert.equal(evaluation.overall, 'BLOCKED');
});

test('a missing session blocks C5 instead of greenwashing it', () => {
  const evidence = evidenceBundle();
  evidence.session = null;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C5').status, 'BLOCKED');
  assert.equal(statusOf(evaluation, 'C5').code, DIAGNOSTIC_CODES.NO_SESSION);
  assert.equal(evaluation.overall, 'BLOCKED');
});

test('a tampered session that still carries the secret fails C5', () => {
  const evidence = evidenceBundle();
  evidence.session.details.trace = ORIGINAL;
  evidence.sessionSecretFree = false;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C5').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C5').code, DIAGNOSTIC_CODES.SESSION_SECRET_LEAK);
  assert.equal(evaluation.overall, 'FAIL');
});

test('a secret in the mutated wire body fails C6', () => {
  const evidence = evidenceBundle();
  evidence.mutateWireSecretFree = false;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C6').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C6').code, DIAGNOSTIC_CODES.WIRE_SECRET_LEAK);
});

test('a passthrough without the secret fails C4', () => {
  const evidence = evidenceBundle();
  evidence.passthroughSecretPresent = false;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C4').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C4').code, DIAGNOSTIC_CODES.PASSTHROUGH_SECRET_MISSING);
});

test('a missing tool registration fails C10 instead of passing on the restore alone', () => {
  const evidence = evidenceBundle();
  evidence.restore.advertised = false;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C10').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C10').code, DIAGNOSTIC_CODES.RESTORE_NOT_ADVERTISED);
});

test('a restore loop fails C10', () => {
  const evidence = evidenceBundle();
  evidence.restore.loops = 1;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C10').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C10').code, DIAGNOSTIC_CODES.VIOLATION);
});

test('a restore that is not the redacted original fails C10', () => {
  const evidence = evidenceBundle();
  evidence.restore.redacted = false;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C10').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C10').code, DIAGNOSTIC_CODES.RESTORE_NOT_REDACTED);
});

test('a restore in the wrong session fails C10', () => {
  const evidence = evidenceBundle();
  evidence.restore.sessionMatched = false;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C10').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C10').code, DIAGNOSTIC_CODES.RESTORE_SESSION_MISMATCH);
});

test('a lost store entry blocks C11 when it was never observed and passes when it was', () => {
  const missing = evidenceBundle();
  missing.lost = null;
  const blocked = evaluateContracts(missing);
  assert.equal(statusOf(blocked, 'C11').status, 'BLOCKED');
  assert.equal(statusOf(blocked, 'C11').code, DIAGNOSTIC_CODES.NO_LOST_ORIGINAL);

  const observed = evaluateContracts(evidenceBundle());
  assert.equal(statusOf(observed, 'C11').status, 'PASS');
});

test('a lost original without an explicit error never passes C11', () => {
  const evidence = evidenceBundle();
  evidence.lost = { lost: true, error: '', fallback: false };
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C11').status, 'FAIL');
});

test('an unbounded unknown-tool round fails C7', () => {
  const evidence = evidenceBundle();
  evidence.unknownRounds = 4;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C7').status, 'FAIL');
  assert.equal(statusOf(evaluation, 'C7').code, DIAGNOSTIC_CODES.UNKNOWN_TOOL_LOOP);
});

test('an unobserved MCO marker blocks C3 instead of defaulting to a literal', () => {
  const evidence = evidenceBundle();
  evidence.marker = null;
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C3').status, 'BLOCKED');
  assert.equal(statusOf(evaluation, 'C3').code, DIAGNOSTIC_CODES.NO_MARKER);
  assert.equal(statusOf(evaluation, 'C4').status, 'BLOCKED');
});

test('a divergent tool-result selection is refused instead of guessed', () => {
  const identical = [
    { body: request(ORIGINAL) },
    { body: request(ORIGINAL) },
  ];
  // The history repeats the tool result; identical repeats are the same
  // observation and the first one is the agent's request.
  assert.notEqual(selectToolResultRequest(identical, CALL_ID), null);
  const divergent = [
    { body: request(ORIGINAL) },
    { body: request('a different tool result') },
  ];
  assert.equal(selectToolResultRequest(divergent, CALL_ID), null);
  assert.equal(selectRestoreResultRequest(divergent, CALL_ID), null);
});

test('an auxiliary request without a tool result is never selected', () => {
  const auxiliary = { body: { model: 'fixture', messages: [{ role: 'user', content: 'routing hint' }] } };
  const agent = { body: request(ORIGINAL) };
  assert.equal(selectToolResultRequest([auxiliary], CALL_ID), null);
  assert.equal(selectToolResultRequest([auxiliary, agent], CALL_ID), agent);
});

test('tool results are counted per request, so a second restore is visible', () => {
  const captures = [
    { body: request('x', RESTORE_ID) },
    { body: request('y', RESTORE_ID) },
  ];
  // The history repeats earlier results; the count per request is the number
  // of calls the model actually made.
  assert.equal(countToolResults(captures, RESTORE_ID), 1);
  assert.equal(countToolResults(captures, CALL_ID), 0);
  const doubled = {
    body: {
      model: 'fixture',
      messages: [
        { role: 'tool', tool_call_id: RESTORE_ID, content: 'a' },
        { role: 'tool', tool_call_id: RESTORE_ID, content: 'b' },
      ],
    },
  };
  assert.equal(countToolResults([doubled], RESTORE_ID), 2);
});

test('the persisted tool result is found by the OMP role, never by a guess', () => {
  const session = [
    JSON.stringify({ type: 'message', message: { role: 'user', content: 'x' } }),
    JSON.stringify({
      type: 'message',
      message: {
        role: 'toolResult',
        toolCallId: CALL_ID,
        content: [{ type: 'text', text: MUTATED }],
        details: { trace: { mco: '[mco-redacted-truncated]' } },
      },
    }),
  ].join('\n');
  const persisted = findPersistedToolResult(session, CALL_ID);
  assert.notEqual(persisted, null);
  assert.equal(persisted.role, 'toolResult');
  assert.equal(findPersistedToolResult(session, 'call_other'), null);
  assert.equal(findPersistedToolResult('not json', CALL_ID), null);
});

test('the redacted-span check proves that only the secret span changed', () => {
  const original = 'head ' + SENTINEL + ' tail';
  assert.equal(redactedSpanCheck(original, 'head [redacted] tail', SENTINEL).ok, true);
  assert.equal(redactedSpanCheck(original, 'head ' + SENTINEL + ' tail', SENTINEL).ok, false);
  assert.equal(redactedSpanCheck(original, 'other [redacted] tail', SENTINEL).ok, false);
  assert.equal(redactedSpanCheck(original, 'head  tail', SENTINEL).ok, false);
});

test('the restore must return exactly the redacted original', () => {
  // The sentinel is a catalogue-detected secret, so the redacted original
  // differs from the raw original: the restore must deliver the **redacted**
  // form, never the raw one.
  const original = 'head ' + SENTINEL + ' tail';
  const redacted = redactTextForStore(original);
  assert.notEqual(redacted, original, 'the sentinel is redacted away');
  assert.equal(redacted.includes(SENTINEL), false);

  assert.equal(restoredMatchesRedactedOriginal(original, redacted).ok, true,
    'the redacted form is the expected restore');
  assert.equal(restoredMatchesRedactedOriginal(original, original).ok, false,
    'the raw original is not the expected restore');
  assert.equal(restoredMatchesRedactedOriginal(original, 'other').ok, false);
  assert.equal(restoredMatchesRedactedOriginal(original, 'head [redacted] tail').ok, false);
});

test('the deterministic fixture carries the marker into a routine test line', () => {
  const source = fixtureSource(SENTINEL);
  assert.equal(source.includes(SENTINEL), true);
  assert.equal(source.includes('✓ handles the credential case'), true);
  assert.equal(source.includes('\\u2713'), false);
});

test('the marker location names the role and the field, never the value', () => {
  const session = [
    JSON.stringify({
      type: 'message',
      message: {
        role: 'toolResult',
        toolCallId: RESTORE_ID,
        content: [{ type: 'text', text: 'the original with ' + SENTINEL }],
        details: { trace: { mco: '[mco-redacted-truncated]' } },
      },
    }),
  ].join('\n');
  const locations = markerLocations(session, SENTINEL);
  assert.deepEqual(locations, [{ role: 'toolResult', field: 'content' }]);
  assert.equal(JSON.stringify(locations).includes(SENTINEL), false);
});

test('the session summary reports structure, never content', () => {
  const session = [
    JSON.stringify({
      type: 'message',
      message: {
        role: 'toolResult',
        toolCallId: CALL_ID,
        content: [{ type: 'text', text: MUTATED }],
        details: { trace: { mco: '[mco-redacted-truncated]' } },
      },
    }),
  ].join('\n');
  const summary = sessionToolResultSummary(session, SENTINEL);
  assert.equal(summary.length, 1);
  assert.equal(summary[0].toolCallId, CALL_ID);
  assert.equal(summary[0].hasSummary, true);
  assert.equal(summary[0].hasMarker, false);
  assert.equal(JSON.stringify(summary).includes(SENTINEL), false);
});

test('the contract evidence table covers all eleven contracts', () => {
  const ids = Object.keys(CONTRACT_EVIDENCE);
  assert.equal(ids.length, 11);
  assert.deepEqual(
    ids.slice().sort(),
    ['C1', 'C10', 'C11', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9'],
  );
  for (const [id, required] of Object.entries(CONTRACT_EVIDENCE)) {
    assert.ok(Array.isArray(required) && required.length > 0, id + ' needs evidence');
  }
});

test('the native checks can only turn a PASS into a FAIL', () => {
  const evidence = evidenceBundle();
  assert.equal(CONTRACT_NATIVE_CHECKS.C4(evidence), null);
  assert.equal(CONTRACT_NATIVE_CHECKS.C5(evidence), null);
  assert.equal(CONTRACT_NATIVE_CHECKS.C6(evidence), null);
  assert.equal(CONTRACT_NATIVE_CHECKS.C7(evidence), null);
  assert.equal(CONTRACT_NATIVE_CHECKS.C10(evidence), null);
});

test('the runner and the laboratory fixture exist and stay source-only', async () => {
  const runnerSource = await readFile(runner, 'utf8');
  const labSource = await readFile(lab, 'utf8');
  assert.equal(runnerSource.includes('runNativeContracts'), true);
  assert.equal(runnerSource.includes('verifyAgentContract'), true);
  assert.equal(runnerSource.includes('correlateProviderRequests'), true);
  assert.equal(runnerSource.includes('parseProviderCorrelation'), true);
  assert.equal(runnerSource.includes('hasAdvertisedRestoreTool'), true);
  // The runner must not contain an offline provider of its own.
  assert.equal(runnerSource.includes('api.openai.com'), false);
  assert.equal(runnerSource.includes('generativelanguage'), false);
  // The laboratory fixture must refuse to run outside the marked laboratory.
  assert.equal(labSource.includes('isolated-local-lab-only'), true);
  assert.equal(labSource.includes('MCO_TK12_NC_ALLOW'), true);
  // The fixture must not be a production entry point.
  assert.equal(labSource.includes('from \'@mco/adapter-omp\''), false);
});

test('the snapshot carries only observed values and never a constructed success', () => {
  const snapshot = buildSnapshot(evidenceBundle());
  assert.equal(snapshot.baseline.messages.length, 4);
  assert.equal(snapshot.marker, MARKER);
  const empty = buildSnapshot({});
  assert.equal(empty.baseline, null);
  assert.equal(empty.mutate, null);
  assert.equal(empty.restore, null);
  assert.equal(empty.lost, null);
});

test('the shared verifier hashes the raw transferred bytes for C8, never a re-serialised object', () => {
  const evidence = evidenceBundle();
  // Same parsed object, different transferred bytes: whitespace differs.
  evidence.passthrough.raw = JSON.stringify(evidence.passthrough.request, null, 2);
  const snapshot = buildSnapshot(evidence);
  assert.equal(snapshot.baseline.rawBody, JSON.stringify(evidence.baseline.request));
  assert.notEqual(snapshot.baseline.rawBody, snapshot.passthrough.rawBody);
  const evaluation = evaluateContracts(evidence);
  assert.equal(statusOf(evaluation, 'C8').status, 'FAIL');
});

test('the native runner is not bound to Windows and reports the harness runtime separately', async () => {
  const blocked = await runNativeContracts({});
  assert.equal(blocked.overall, 'BLOCKED');
  assert.equal(blocked.reason, 'MCO_NC_OMP_EXE_REQUIRED');
  const runtime = harnessRuntime();
  assert.equal(runtime.kind, 'node-test-harness');
  assert.equal(runtime.platform, process.platform);
  assert.equal(runtime.arch, process.arch);
  assert.equal(typeof runtime.version, 'string');
});

test('an OMP binary which cannot report a version yields no invented version', async () => {
  const version = await ompRuntimeVersion(path.join(root, 'does-not-exist-omp'));
  assert.equal(version, null);
});

test('the runner source has no Windows-only platform gate and replaces the per-user locations', async () => {
  const source = await readFile(runner, 'utf8');
  assert.equal(source.includes("process.platform !== 'win32'"), false);
  // The per-user variables are **not** inherited: the isolated tree of the
  // run replaces them, on every platform.
  assert.match(source, /isolatedRunEnvironment/);
  assert.doesNotMatch(source, /'LOCALAPPDATA'/);
  assert.doesNotMatch(source, /'XDG_DATA_HOME'/);
  // The temporary directory stays available: the child needs it.
  assert.match(source, /'TMPDIR'/);
});

test('the durable checks are printed and decide the overall verdict', async () => {
  const source = await readFile(runner, 'utf8');
  assert.match(source, /durableFailed\.length > 0/);
  assert.match(source, /durableBlocked\.length > 0/);
  assert.match(source, /for \(const check of run\.durable\?\.checks/);
});

test('a restore refusal must carry the explicit refusal marker, not merely lack content', async () => {
  const source = await readFile(runner, 'utf8');
  assert.match(source, /RESTORE_REFUSED_MARKER/);
  assert.match(source, /\[mco-restore-error: unavailable or unauthorized\]/);
});
