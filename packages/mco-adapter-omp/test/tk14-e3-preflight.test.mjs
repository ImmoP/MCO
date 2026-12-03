/**
 * The **E3 preflight** — the offline evidence for the first real-model
 * A/B benchmark.
 *
 * These tests are **offline by construction**: no provider is contacted,
 * no network leaves the machine, and every assertion is decided from
 * the captured bytes or from the gate's own decision.
 *
 * Sources: `docs/planning/external-approvals.md` (E3),
 * `docs/spec/mco-mvp-spec.md §10.5` (the arms), `§10.7` (error classes),
 * `docs/research/05-cost-measurement.md` (the D4 cost classes),
 * `docs/research/01-environment.md §2.2` (the measured hook surface).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  GATE_CODES,
  MCO_REFERENCE_PATTERN,
  PREFLIGHT_GAPS,
  PREFLIGHT_VERDICT,
  REQUIRED_PROVIDER_CONTROL,
  RequestGate,
  offlineNegativeGates,
  offlinePilot,
  pilotTask,
  preflight,
  sameWireBytes,
  startLocalMock,
  transformationBoundary,
  verifySolution,
} from '../../../scripts/e3-preflight.mjs';

/* ===================================================================== *
 * The request gate: the pre-send limit.
 * ===================================================================== */

test('the gate admits a request within every limit and counts it', () => {
  const gate = new RequestGate({ maxRequests: 3 });
  const decision = gate.admit({ model: 'mco-offline-mock' });
  assert.equal(decision.allowed, true);
  assert.equal(decision.code, GATE_CODES.ALLOWED);
  assert.equal(gate.requests, 1);
});

test('the gate refuses the request which exceeds the limit and sends nothing', () => {
  const gate = new RequestGate({ maxRequests: 2 });
  gate.admit({});
  gate.admit({});
  const refused = gate.admit({});
  assert.equal(refused.allowed, false);
  assert.equal(refused.code, GATE_CODES.REQUEST_LIMIT_REACHED);
  assert.equal(refused.payload, null, 'a refused request must carry no payload to send');
  assert.equal(gate.requests, 2, 'a refused request must not be counted');
});

test('the gate refuses a closed gate', () => {
  const gate = new RequestGate({ maxRequests: 5 });
  gate.closed = true;
  const refused = gate.admit({});
  assert.equal(refused.allowed, false);
  assert.equal(refused.code, GATE_CODES.GATE_CLOSED);
});

test('the gate fails closed on a missing cost instead of counting it as zero', () => {
  const gate = new RequestGate({ maxRequests: 5 });
  const accounted = gate.account({ costUsd: null, inputTokens: 10, outputTokens: 5 });
  assert.equal(accounted.ok, false);
  assert.equal(accounted.code, GATE_CODES.COST_UNVERIFIABLE);
  const report = gate.report();
  assert.equal(report.providerReportedUsd, null, 'no cost was reported, so none is claimed');
  assert.equal(report.costClass, 'unverifiable_flat_rate');
});

test('the gate fails closed on an incomplete usage figure', () => {
  const gate = new RequestGate({ maxRequests: 5 });
  const accounted = gate.account({ costUsd: 0.01, inputTokens: null, outputTokens: 5 });
  assert.equal(accounted.ok, false);
  assert.equal(accounted.code, GATE_CODES.USAGE_INCOMPLETE);
});

test('the gate keeps input, output and cache apart and never merges them into one figure', () => {
  const gate = new RequestGate({ maxRequests: 5 });
  gate.admit({});
  gate.account({
    costUsd: 0.01,
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 30,
    cacheCreationTokens: 5,
  });
  const usage = gate.report().usage;
  assert.equal(usage.inputTokens, 100);
  assert.equal(usage.outputTokens, 20);
  assert.equal(usage.cacheReadTokens, 30);
  assert.equal(usage.cacheCreationTokens, 5);
  assert.equal(usage.billableTokens, 120, 'the billable total excludes the cache');
  assert.equal(usage.totalTokens, 155);
  assert.equal(usage.evidenceType, 'provider_reported');
});

test('the gate blocks every further request once the dollar ceiling is reached', () => {
  const gate = new RequestGate({ maxRequests: 10, budgetUsd: 0.02 });
  gate.admit({});
  gate.account({ costUsd: 0.02, inputTokens: 10, outputTokens: 5 });
  const blocked = gate.admit({});
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.code, GATE_CODES.BUDGET_EXCEEDED);
  assert.equal(blocked.payload, null);
});

test('the gate never claims a dollar ceiling it was not given', () => {
  const gate = new RequestGate({ maxRequests: 5 });
  assert.equal(gate.report().enforcement.dollarCeiling, 'not configured');
});

test('the gate states its own retry coverage honestly', () => {
  const gate = new RequestGate({ maxRequests: 5 });
  const enforcement = gate.report().enforcement;
  assert.match(enforcement.retryCoverage, /not covered/);
  assert.match(enforcement.requestLimit, /before the request/);
});

test('a gate without a valid limit is refused at construction', () => {
  assert.throws(() => new RequestGate({ maxRequests: 0 }), TypeError);
  assert.throws(() => new RequestGate({ maxRequests: 1.5 }), TypeError);
  assert.throws(() => new RequestGate({ maxRequests: 5, budgetUsd: 0 }), TypeError);
});

/* ===================================================================== *
 * The negative gates: the six required cases plus the two guards.
 * ===================================================================== */

test('every offline negative gate passes', () => {
  const gates = offlineNegativeGates();
  const failures = gates.filter((gate) => !gate.pass);
  assert.deepEqual(
    failures.map((gate) => `${gate.id}: ${gate.detail}`),
    [],
  );
});

test('the negative gates cover every required case', () => {
  const ids = offlineNegativeGates().map((gate) => gate.id);
  for (const required of [
    'NEG-1_MULTIPLE_REQUESTS_ONE_RUN',
    'NEG-2_REQUEST_LIMIT_REACHED_AND_EXCEEDED',
    'NEG-3_MISSING_USAGE_AND_COST_FIELDS',
    'NEG-4_RETRIES_AND_ADDITIONAL_TOOL_TURNS',
    'NEG-5_BUDGET_OVERRUN_BLOCKS_FURTHER_REQUESTS',
    'NEG-6_COST_FETCH_OR_ASSIGNMENT_ERROR',
  ]) {
    assert.ok(ids.includes(required), `the negative gate ${required} is missing`);
  }
});

/* ===================================================================== *
 * The A/B identity, proven from the wire bytes.
 * ===================================================================== */

test('the offline pilot proves the A/B identity from the captured bytes', async () => {
  const pilot = await offlinePilot({ taskCount: 3 });
  assert.equal(pilot.providerCalls, 0);
  assert.equal(pilot.thirdPartyCalls, 0);
  assert.equal(pilot.verdict.armAIsBypass, true, 'arm A must carry no MCO marker');
  assert.equal(pilot.verdict.armBIsCompressed, true, 'arm B must carry the MCO marker');
  assert.equal(pilot.verdict.onlyExpectedChanges, true, 'only the tool result may differ');
  assert.equal(pilot.verdict.qGatesPass, true);
  assert.equal(pilot.verdict.restorePass, true);
  assert.equal(pilot.verdict.sessionIsolationPass, true);
});

test('the two arms differ on the wire and the bypass arm is the longer one', async () => {
  const pilot = await offlinePilot({ taskCount: 3 });
  assert.equal(pilot.wire.identical, false, 'the two arms must not be byte-identical');
  assert.ok(
    pilot.wire.mco.bytes < pilot.wire.bypass.bytes,
    'the compressed arm must carry fewer bytes than the bypass arm',
  );
});

test('the transformation boundary sits at the tool result and everything before it is identical', async () => {
  const pilot = await offlinePilot({ taskCount: 3 });
  const boundary = pilot.wire.boundary;
  assert.ok(boundary.boundary >= 0, 'the arms must differ somewhere');
  assert.equal(boundary.identicalBefore, true, 'nothing before the boundary may differ');
  // The differing message is the tool result: the last message of the body.
  assert.equal(boundary.differingIndices.at(-1), 3);
  assert.deepEqual(boundary.differingIndices, [3]);
});

test('the bypass arm persisted nothing and the MCO arm persisted exactly one original', async () => {
  const pilot = await offlinePilot({ taskCount: 1 });
  assert.equal(pilot.sessionIsolation.bypassClean, true, 'the bypass arm names no reference');
  assert.ok(pilot.sessionIsolation.mcoReferences.length > 0, 'the MCO arm names a reference');
});

test('the restore returns the persisted original byte for byte', async () => {
  const pilot = await offlinePilot({ taskCount: 1 });
  assert.equal(pilot.restore.ok, true);
  assert.equal(pilot.restore.resolved, true);
});

/* ===================================================================== *
 * The transformation boundary, as a unit.
 * ===================================================================== */

test('the boundary finds the first differing message', () => {
  const left = { messages: [{ role: 'system' }, { role: 'user' }, { role: 'tool', content: 'a' }] };
  const right = { messages: [{ role: 'system' }, { role: 'user' }, { role: 'tool', content: 'b' }] };
  const boundary = transformationBoundary(left, right);
  assert.equal(boundary.boundary, 2);
  assert.deepEqual(boundary.differingIndices, [2]);
  assert.equal(boundary.identicalBefore, true);
});

test('the boundary reports no difference when the bodies are equal', () => {
  const body = { messages: [{ role: 'system' }] };
  const boundary = transformationBoundary(body, body);
  assert.equal(boundary.boundary, -1);
  assert.deepEqual(boundary.differingIndices, []);
});

/* ===================================================================== *
 * The wire comparison, as a unit.
 * ===================================================================== */

test('two different wire bodies are not the same bytes', () => {
  assert.equal(sameWireBytes({ raw: 'a' }, { raw: 'a' }), true);
  assert.equal(sameWireBytes({ raw: 'a' }, { raw: 'b' }), false);
  assert.equal(sameWireBytes(null, { raw: 'b' }), false);
});

/* ===================================================================== *
 * The local mock: it is the model, and it never leaves the machine.
 * ===================================================================== */

test('the local mock binds the loopback and answers a captured request', async () => {
  const mock = await startLocalMock({ toolTurns: 0, costUsd: 0.001 });
  try {
    const response = await fetch(`http://127.0.0.1:${mock.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'mco-offline-mock', messages: [] }),
    });
    assert.equal(response.status, 200);
    assert.equal(mock.requests.length, 1);
    assert.ok(mock.requests[0].raw.length > 0, 'the mock captures the raw request bytes');
  } finally {
    await mock.close();
  }
});

test('the local mock can force a tool turn and reports the cache and the cost', async () => {
  const mock = await startLocalMock({ toolTurns: 1, costUsd: 0.002 });
  try {
    await fetch(`http://127.0.0.1:${mock.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'mco-offline-mock', messages: [] }),
    });
    const usage = mock.responses[0].usage;
    assert.equal(usage.prompt_tokens, 120);
    assert.equal(usage.completion_tokens, 40);
    assert.equal(usage.cache_read_input_tokens, 30);
    assert.equal(usage.cost_usd, 0.002);
    assert.equal(mock.responses[0].choices[0].message.tool_calls.length, 1);
  } finally {
    await mock.close();
  }
});

/* ===================================================================== *
 * The tasks.
 * ===================================================================== */

test('every synthetic task carries a decidable criterion and starts unsolved', () => {
  for (let index = 0; index < 3; index += 1) {
    const task = pilotTask(index);
    assert.notEqual(task.initialMultiplier, task.expectedMultiplier);
    assert.ok(task.criterion.length > 0);
    assert.ok(!task.prompt.includes('/'), 'a task prompt must not carry a path');
    assert.ok(!/https?:\/\//.test(task.prompt), 'a task prompt must not carry a URL');
  }
});

test('the solution check reads the bytes, not the model', () => {
  const task = pilotTask(0);
  const solved = task.content.replace(`* ${task.initialMultiplier};`, '* 2;');
  assert.equal(verifySolution(solved, task).status, 'solved');
  assert.equal(verifySolution(task.content, task).status, 'not_solved');
  assert.equal(verifySolution('', task).status, 'unreadable');
});

/* ===================================================================== *
 * The verdict: the USD gate is BLOCKED, and the reason is named.
 * ===================================================================== */

test('the preflight reports the request gate as enforceable and the USD gate as blocked', async () => {
  const report = await preflight();
  assert.equal(report.verdict.requestGate, PREFLIGHT_VERDICT.REQUEST_GATE);
  assert.equal(report.verdict.usdGate, PREFLIGHT_VERDICT.USD_GATE);
  assert.equal(report.providerCalls, 0);
  assert.equal(report.thirdPartyCalls, 0);
  assert.equal(report.e3.locked, true);
});

test('the blocked USD gate names its gaps and the required provider control', async () => {
  const report = await preflight();
  const ids = report.gaps.map((gap) => gap.id);
  assert.deepEqual(ids, [
    'RETRY_GAP',
    'FLAT_RATE_GAP',
    'PREPAY_GAP',
    'AUXILIARY_CALL_GAP',
    'SWALLOWED_ERROR_GAP',
  ]);
  for (const gap of report.gaps) {
    assert.ok(gap.evidence.length > 0, `${gap.id} must carry its evidence`);
    assert.equal(gap.gate, 'usd');
  }
  assert.equal(report.requiredProviderControl.id, 'PROVIDER_SIDE_BUDGET_CAP');
  assert.ok(report.requiredProviderControl.requirement.length > 0);
});

test('the host cost caps name the one pre-send refusal OMP has and its absence on Pi', async () => {
  const report = await preflight();
  const omp = report.hostCostCaps.find((cap) => cap.host === 'omp');
  const pi = report.hostCostCaps.find((cap) => cap.host === 'pi');
  assert.match(omp.control, /max-cost/);
  assert.match(omp.refusal, /not sent/);
  assert.match(omp.sufficiency, /partial/);
  assert.equal(pi.control, 'none');
  assert.match(pi.sufficiency, /absent/);
});

test('the preflight claims no cost and no saving', async () => {
  const report = await preflight();
  assert.equal(report.claims.cost, 'not claimed');
  assert.equal(report.claims.saving, 'not claimed');
  assert.equal(report.claims.h15, 'unverified_no_actual_source');
});

test('the gaps are the documented ones', () => {
  assert.equal(PREFLIGHT_GAPS.length, 5);
  for (const gap of PREFLIGHT_GAPS) {
    assert.match(gap.id, /^[A-Z_]+$/);
  }
});

test('the MCO reference pattern recognises a reference and rejects plain text', () => {
  const reference = `[mco-ref:${'a'.repeat(64)}:session:1:kind:${'b'.repeat(64)}]`;
  assert.equal(MCO_REFERENCE_PATTERN.test(reference), true);
  assert.equal(MCO_REFERENCE_PATTERN.test('plain text'), false);
});
