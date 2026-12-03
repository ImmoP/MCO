/**
 * TK-14 / R13 — the **controlled reproducibility** of the token saving.
 *
 * ## What this suite proves
 *
 * The experiment of R13 runs **three** controlled A/B pairs with a
 * **shared** request budget of six. This suite proves the machinery of
 * that experiment **without a provider and without a host**:
 *
 * - the **order** of the arms is the prescribed one — the second pair
 *   starts with the MCO arm — and the requests leave the machine in that
 *   order;
 * - the **global limit of six requests** holds, and it holds **across
 *   processes**: a second process finds the requests the first one spent;
 * - the run **stops** after a technically unusable answer, after a
 *   missing provider usage and after a failed quality gate, and it does
 *   not continue with the next pair;
 * - every measurement and every ledger entry **survives an abort**;
 * - the analysis computes the absolute and the relative change, the
 *   median and the range — and it keeps the ninth run **outside** the
 *   sample.
 *
 * The **local provider mock** plays the model. It is a mock and nothing
 * else: it never executes a tool, it never answers on its own
 * initiative and it is only used to observe the requests the experiment
 * makes. A token measurement never runs against it — the live path
 * refuses a loopback endpoint.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  R13_CODES,
  R13_LIMITS,
  R13_PAIRS,
  R13_REFERENCE,
  analysePairs,
  checkReference,
  historicalReference,
  liveRun,
  medianOf,
  pairPlan,
  proveBudgetCap,
  rangeOf,
  readReference,
  runPairs,
} from '../../../scripts/tk14-r13-reproducibility.mjs';
import {
  REPLAY_ARMS,
  REPLAY_ROUTE,
  buildReplayContexts,
  wireModelOf,
} from '../../../scripts/tk14-controlled-context-replay.mjs';
import {
  EGRESS_CODES,
  PersistentEgressBudget,
} from '../../../scripts/tk14-egress-budget.mjs';
import { buildTestLog } from '../../../scripts/build-tk14-r3-tasks.mjs';

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * The **answer** of the mock: it names every failure location and every
 * failure message, so the quality gate has something real to judge.
 */
const COMPLETE_ANSWER = [
  'src/parser/tokenizer.ts:148 — cannot read properties of undefined',
  'src/parser/lexer.ts:92 — expected "if" to be "else"',
  'src/runtime/evaluator.ts:311 — Maximum call stack size exceeded',
  'src/runtime/scopes.ts:57 — scopeToken is not defined',
].join('\n');

/**
 * An **incomplete** answer: it names two of the four failures.
 */
const INCOMPLETE_ANSWER = [
  'src/parser/tokenizer.ts:148 — cannot read properties of undefined',
  'src/parser/lexer.ts:92 — expected "if" to be "else"',
].join('\n');

/**
 * The **local provider mock**.
 *
 * It records every request it receives and answers with the provider's
 * own usage block. The reply is a function of the request number, so a
 * test can make the third request fail without touching the others.
 *
 * @param {object} [options]
 * @param {(index: number) => object} [options.respond] the reply of the n-th request
 * @returns {Promise<object>}
 */
async function startProviderMock({ respond } = {}) {
  const bodies = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        res.writeHead(400); res.end('bad request'); return;
      }
      bodies.push(body);
      const index = bodies.length - 1;
      const reply = respond === undefined ? completeReply(body, index) : respond(index, body);
      if (reply === null) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end('{"error":{"message":"the mock failed"}}');
        return;
      }
      if (reply.raw !== undefined) {
        res.writeHead(reply.status ?? 200, { 'content-type': reply.contentType ?? 'application/json' });
        res.end(reply.raw);
        return;
      }
      res.writeHead(200, {
        'content-type': 'application/json',
        'x-manifest-model': body?.model ?? 'fixture',
        'x-manifest-provider': 'minimax',
        'x-manifest-tier': 'direct',
        'x-manifest-fallback-index': '0',
        ...(reply.outputModality === undefined
          ? {}
          : { 'x-manifest-output-modality': reply.outputModality }),
      });
      res.end(JSON.stringify(reply.payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    bodies,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **complete reply** of the mock.
 *
 * @param {object} body the request body
 * @param {number} index the number of the request
 * @returns {object}
 */
function completeReply(body, index) {
  const promptTokens = 1000 + index;
  const completionTokens = 120;
  return {
    payload: {
      id: 'chatcmpl-tk14-r13',
      object: 'chat.completion',
      model: body?.model ?? 'fixture',
      choices: [{
        index: 0,
        message: { role: 'assistant', content: COMPLETE_ANSWER },
        finish_reason: 'stop',
      }],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
        prompt_tokens_details: { cached_tokens: 10 },
      },
    },
  };
}

/**
 * The **contexts** of the experiment.
 *
 * The tool output of the tests is short: the mock does not read it and
 * the quality gate reads the **answer**. The frozen benchmark is
 * checked separately, against the real fixture.
 *
 * @returns {object}
 */
function testContexts() {
  const nativeText = 'the original tool output of the test'.repeat(4);
  const mcoText = 'the published, compressed tool output of the test';
  const contexts = buildReplayContexts({
    nativeText,
    mcoText,
    model: wireModelOf(REPLAY_ROUTE.model),
  });
  return contexts;
}

/**
 * A **persistent budget** on a throwaway ledger.
 *
 * @param {string} directory the directory of the ledger
 * @param {number} [maxRequests] the limit
 * @returns {PersistentEgressBudget}
 */
function persistentBudget(directory, maxRequests = R13_LIMITS.maxRequests) {
  return new PersistentEgressBudget({
    ledgerPath: path.join(directory, 'ledger'),
    maxRequests,
    e3Approval: 'a-token',
    humanE3Approved: true,
    label: 'r13-test',
  });
}

/**
 * A throwaway directory.
 *
 * @returns {Promise<{ directory: string, remove: () => Promise<void> }>}
 */
async function scratch() {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r13-test-'));
  return {
    directory,
    remove: () => rm(directory, { recursive: true, force: true }),
  };
}

/* ===================================================================== *
 * The plan.                                                              *
 * ===================================================================== */

test('TK-14-R13: the plan is three pairs in the prescribed order', () => {
  const plan = pairPlan();
  assert.equal(plan.length, 6);
  assert.equal(R13_LIMITS.maxRequests, 6);
  assert.equal(R13_LIMITS.maxRequestsPerArm, 1);
  assert.deepEqual(
    R13_PAIRS.map((entry) => [...entry.order]),
    [
      [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO],
      [REPLAY_ARMS.MCO, REPLAY_ARMS.NATIVE],
      [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO],
    ],
  );
  // Every arm of every pair carries its own request and its own
  // conversation: nothing is carried from one arm to the next.
  const conversations = plan.map((step) => step.conversationId);
  assert.equal(new Set(conversations).size, 6);
  for (const step of plan) assert.equal(step.requests, 1);
});

test('TK-14-R13: the arms alternate — the second pair starts with the MCO arm', async () => {
  const mock = await startProviderMock();
  const directory = await scratch();
  try {
    const budget = persistentBudget(directory.directory);
    const run = await runPairs({
      contexts: testContexts(),
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget,
    });
    assert.equal(run.ok, true);
    assert.equal(mock.bodies.length, 6);
    // The tool output of the original arm is the long one, the output of
    // the MCO arm the short one. The order of the requests therefore
    // shows which arm ran when.
    const order = mock.bodies.map((body) => {
      const tool = body.messages.find((message) => message.role === 'tool');
      return tool.content.length > 100 ? REPLAY_ARMS.NATIVE : REPLAY_ARMS.MCO;
    });
    assert.deepEqual(order, [
      REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO,
      REPLAY_ARMS.MCO, REPLAY_ARMS.NATIVE,
      REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO,
    ]);
    // Every pair carries the order it was prescribed.
    assert.deepEqual(run.pairs.map((pair) => pair.order), [
      [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO],
      [REPLAY_ARMS.MCO, REPLAY_ARMS.NATIVE],
      [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO],
    ]);
  } finally {
    await directory.remove();
    await mock.close();
  }
});

/* ===================================================================== *
 * The global request limit.                                              *
 * ===================================================================== */

test('TK-14-R13: the global limit of six requests holds', async () => {
  const proof = await proveBudgetCap();
  assert.equal(proof.ok, true);
  assert.equal(proof.limit, 6);
  assert.equal(proof.granted, 6);
  assert.equal(proof.refused, true);
  assert.equal(proof.refusalCode, EGRESS_CODES.LIMIT_REACHED);
});

test('TK-14-R13: the budget survives the end of the process', async () => {
  const directory = await scratch();
  try {
    const ledgerPath = path.join(directory.directory, 'ledger');
    // The **child process** spends one permit of the shared ledger.
    const child = await execFileAsync(
      process.execPath,
      [path.join(ROOT, 'fixtures', 'tk14-r13-ledger-child.mjs'), ledgerPath, '6', 'a-token'],
      { cwd: ROOT },
    );
    const result = JSON.parse(child.stdout.trim());
    assert.equal(result.ok, true);
    // The **parent** opens the same ledger and finds the spent request.
    const budget = persistentBudget(directory.directory);
    const opened = await budget.open();
    assert.equal(opened.ok, true);
    assert.equal(budget.spent(), 1);
    assert.equal(budget.remaining, 5);
    // Five more permits are granted; the seventh is refused.
    for (let index = 0; index < 5; index += 1) {
      const permit = await budget.reserve('parent-process');
      assert.equal(permit.ok, true);
    }
    const refused = await budget.reserve('parent-process');
    assert.equal(refused.ok, false);
    assert.equal(refused.code, EGRESS_CODES.LIMIT_REACHED);
    const report = await budget.report();
    assert.equal(report.requests, 6);
    assert.equal(report.remaining, 0);
  } finally {
    await directory.remove();
  }
});

test('TK-14-R13: a ledger of another experiment is refused', async () => {
  const directory = await scratch();
  try {
    const ledgerPath = path.join(directory.directory, 'ledger');
    const first = new PersistentEgressBudget({
      ledgerPath,
      maxRequests: 6,
      e3Approval: 'the-first-approval',
      humanE3Approved: true,
    });
    assert.equal((await first.open()).ok, true);
    // Another limit on the same ledger is a second budget: it is refused.
    const second = new PersistentEgressBudget({
      ledgerPath,
      maxRequests: 12,
      e3Approval: 'the-first-approval',
      humanE3Approved: true,
    });
    const opened = await second.open();
    assert.equal(opened.ok, false);
    assert.equal(opened.code, EGRESS_CODES.LEDGER_MISMATCH);
  } finally {
    await directory.remove();
  }
});

test('TK-14-R13: no permit without a release', async () => {
  const directory = await scratch();
  try {
    const budget = new PersistentEgressBudget({
      ledgerPath: path.join(directory.directory, 'ledger'),
      maxRequests: 6,
      e3Approval: null,
      humanE3Approved: false,
    });
    const opened = await budget.open();
    assert.equal(opened.ok, false);
    assert.equal(opened.code, EGRESS_CODES.NO_APPROVAL);
    const permit = await budget.reserve('probe');
    assert.equal(permit.ok, false);
    assert.equal(permit.code, EGRESS_CODES.NO_APPROVAL);
  } finally {
    await directory.remove();
  }
});

/* ===================================================================== *
 * The abort conditions.                                                  *
 * ===================================================================== */

test('TK-14-R13: the run stops after a technically unusable answer', async () => {
  const mock = await startProviderMock({
    respond: (index) => (index === 0
      ? { raw: 'this is not a provider body', status: 200 }
      : completeReply({}, index)),
  });
  const directory = await scratch();
  try {
    const budget = persistentBudget(directory.directory);
    const run = await runPairs({
      contexts: testContexts(),
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget,
    });
    assert.equal(run.ok, false);
    assert.notEqual(run.abort, null);
    // The second arm of the first pair was **not** started.
    assert.equal(mock.bodies.length, 1);
    assert.equal(run.pairs[0].valid, false);
    assert.equal(run.pairs[1].arms[REPLAY_ARMS.NATIVE], undefined);
    // The attempt stays on the ledger.
    const report = await budget.report();
    assert.equal(report.requests, 1);
    assert.equal(report.attempts.length, 1);
  } finally {
    await directory.remove();
    await mock.close();
  }
});

test('TK-14-R13: the run stops when the provider reports no usage', async () => {
  const mock = await startProviderMock({
    respond: (index) => {
      const reply = completeReply({}, index);
      if (index === 0) delete reply.payload.usage;
      return reply;
    },
  });
  const directory = await scratch();
  try {
    const budget = persistentBudget(directory.directory);
    const run = await runPairs({
      contexts: testContexts(),
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget,
    });
    assert.equal(run.ok, false);
    assert.equal(run.abort.code, 'MCO_R10_USAGE_UNREPORTED');
    assert.equal(mock.bodies.length, 1);
    assert.equal(run.pairs[0].valid, false);
    // The figures stay UNKNOWN instead of becoming zeros.
    const arm = run.pairs[0].arms[REPLAY_ARMS.NATIVE];
    assert.equal(arm.measurement.primary.totalTokens, null);
    assert.equal(arm.measurement.secondary.inputTokens, null);
  } finally {
    await directory.remove();
    await mock.close();
  }
});

test('TK-14-R13: the run stops after a failed quality gate and does not continue', async () => {
  const mock = await startProviderMock({
    respond: (index) => {
      const reply = completeReply({}, index);
      reply.payload.choices[0].message.content = INCOMPLETE_ANSWER;
      return reply;
    },
  });
  const directory = await scratch();
  try {
    const budget = persistentBudget(directory.directory);
    const run = await runPairs({
      contexts: testContexts(),
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget,
    });
    assert.equal(run.ok, false);
    assert.equal(run.abort.code, R13_CODES.QUALITY_GATE_FAILED);
    // The pair is documented as **not successful** …
    assert.equal(run.pairs[0].valid, false);
    assert.equal(typeof run.pairs[0].reason, 'string');
    // … and the run did not continue with the second pair.
    assert.equal(mock.bodies.length, 1);
    assert.equal(run.pairs.length, 3);
    assert.equal(run.pairs[1].arms[REPLAY_ARMS.MCO], undefined);
    assert.equal(run.pairs[2].arms[REPLAY_ARMS.NATIVE], undefined);
  } finally {
    await directory.remove();
    await mock.close();
  }
});

test('TK-14-R13: a route which answers in another modality is refused', async () => {
  const mock = await startProviderMock({
    respond: (index) => ({ ...completeReply({}, index), outputModality: 'audio' }),
  });
  const directory = await scratch();
  try {
    const budget = persistentBudget(directory.directory);
    const run = await runPairs({
      contexts: testContexts(),
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget,
    });
    assert.equal(run.ok, false);
    assert.equal(run.abort.code, R13_CODES.OUTPUT_MODALITY_UNEXPECTED);
    assert.equal(run.abort.detail.expected, 'text');
    // The message format of the benchmark is `text`; another modality
    // would measure another thing, so the run stops after one request.
    assert.equal(mock.bodies.length, 1);
    assert.equal(run.pairs[0].valid, false);
  } finally {
    await directory.remove();
    await mock.close();
  }
});

test('TK-14-R13: every measurement and every ledger entry survives an abort', async () => {
  const mock = await startProviderMock({
    respond: (index) => {
      if (index === 1) return { raw: 'this is not a provider body', status: 200 };
      return completeReply({}, index);
    },
  });
  const directory = await scratch();
  try {
    const budget = persistentBudget(directory.directory);
    const run = await runPairs({
      contexts: testContexts(),
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget,
    });
    assert.equal(run.ok, false);
    // The first arm of the first pair was measured and is still there.
    const first = run.pairs[0].arms[REPLAY_ARMS.NATIVE];
    assert.notEqual(first, undefined);
    assert.equal(typeof first.measurement.primary.totalTokens, 'number');
    assert.equal(first.quality.status, 'solved');
    assert.equal(first.latencyMs > 0, true);
    assert.equal(typeof first.request.sha256, 'string');
    // The second arm failed on the wire and is documented as such.
    const second = run.pairs[0].arms[REPLAY_ARMS.MCO];
    assert.notEqual(second, undefined);
    assert.equal(second.response.outcome, 'unusable');
    assert.equal(second.usage, null);
    // Both attempts are on the ledger.
    const report = await budget.report();
    assert.equal(report.requests, 2);
    assert.equal(report.attempts.length, 2);
    assert.equal(report.attempts[0].outcome, 'answered');
  } finally {
    await directory.remove();
    await mock.close();
  }
});

/* ===================================================================== *
 * The gates of the live path.                                            *
 * ===================================================================== */

test('TK-14-R13: the live path sends no request without a release', async () => {
  const mock = await startProviderMock();
  const directory = await scratch();
  try {
    const report = await liveRun({
      e3Approval: null,
      humanE3Approved: false,
      maxRequests: R13_LIMITS.maxRequests,
      ompExe: path.join(ROOT, 'fixtures', 'tk14-r13-ledger-child.mjs'),
      model: REPLAY_ROUTE.model,
      endpoint: mock.endpoint,
      accessModel: 'flat_rate',
      ledger: path.join(directory.directory, 'ledger'),
    });
    assert.equal(report.started, false);
    assert.equal(report.ok, false);
    assert.equal(report.providerCalls, 0);
    assert.equal(mock.bodies.length, 0);
  } finally {
    await directory.remove();
    await mock.close();
  }
});

test('TK-14-R13: a request limit below the plan is refused', async () => {
  const directory = await scratch();
  try {
    // The **documented** endpoint of the exception. The refusal happens
    // before the route proof and before the first byte leaves the
    // machine: the test performs no outbound operation at all.
    const report = await liveRun({
      e3Approval: 'a-token',
      humanE3Approved: true,
      maxRequests: R13_LIMITS.maxRequests - 2,
      ompExe: path.join(ROOT, 'fixtures', 'tk14-r13-ledger-child.mjs'),
      model: REPLAY_ROUTE.model,
      endpoint: 'http://100.64.0.10:2100/v1',
      accessModel: 'flat_rate',
      ledger: path.join(directory.directory, 'ledger'),
    });
    assert.equal(report.started, false);
    assert.equal(report.code, R13_CODES.PLAN_INVALID);
    assert.equal(report.providerCalls, 0);
    assert.equal(report.detail.needed, R13_LIMITS.maxRequests);
  } finally {
    await directory.remove();
  }
});

/* ===================================================================== *
 * The analysis.                                                          *
 * ===================================================================== */

/**
 * A **pair** with two measured arms.
 *
 * @param {number} pair the number of the pair
 * @param {number} nativeTotal the total tokens of the original arm
 * @param {number} mcoTotal the total tokens of the MCO arm
 * @returns {object}
 */
function measuredPair(pair, nativeTotal, mcoTotal) {
  const arm = (name, total) => ({
    arm: name,
    measurement: {
      primary: { totalTokens: total },
      secondary: {
        inputTokens: total - 10,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
        uncachedInputTokens: total - 10,
        latencyMs: 100,
      },
    },
    latencyMs: 100,
    quality: { status: 'solved', locationsFound: [], messagesFound: [] },
    request: { sha256: 'a-hash' },
  });
  return {
    pair,
    order: [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO],
    valid: true,
    reason: null,
    arms: {
      [REPLAY_ARMS.NATIVE]: arm(REPLAY_ARMS.NATIVE, nativeTotal),
      [REPLAY_ARMS.MCO]: arm(REPLAY_ARMS.MCO, mcoTotal),
    },
  };
}

test('TK-14-R13: the analysis computes the changes, the median and the range', () => {
  const pairs = [
    measuredPair(1, 10_000, 2_000),
    measuredPair(2, 12_000, 3_000),
    measuredPair(3, 8_000, 2_000),
  ];
  const analysis = analysePairs({ pairs });
  assert.equal(analysis.sample.pairs, 3);
  assert.deepEqual(analysis.sample.excluded, []);
  // The absolute changes are 8 000, 9 000 and 6 000 tokens.
  assert.deepEqual(
    analysis.perPair.map((entry) => entry.absoluteChangeTokens),
    [8_000, 9_000, 6_000],
  );
  // The relative changes are 80 %, 75 % and 75 %.
  assert.deepEqual(
    analysis.perPair.map((entry) => entry.relativeChangePercent),
    [80, 75, 75],
  );
  assert.equal(analysis.median.relativeChangePercent, 75);
  assert.equal(analysis.median.absoluteChangeTokens, 8_000);
  assert.equal(analysis.range.relativeChangePercent.min, 75);
  assert.equal(analysis.range.relativeChangePercent.max, 80);
  assert.equal(analysis.range.relativeChangePercent.span, 5);
  assert.equal(analysis.range.absoluteChangeTokens.span, 3_000);
  // The uncached tokens change with the total.
  assert.deepEqual(
    analysis.perPair.map((entry) => entry.uncachedAbsoluteChangeTokens),
    [8_000, 9_000, 6_000],
  );
});

test('TK-14-R13: a failed pair is excluded and named', () => {
  const failed = measuredPair(2, 12_000, 3_000);
  failed.valid = false;
  failed.reason = 'the arm did not solve the task';
  const analysis = analysePairs({ pairs: [measuredPair(1, 10_000, 2_000), failed] });
  assert.equal(analysis.sample.pairs, 1);
  assert.equal(analysis.sample.excluded.length, 1);
  assert.equal(analysis.sample.excluded[0].pair, 2);
  assert.equal(analysis.median.relativeChangePercent, 80);
});

test('TK-14-R13: the median and the range of an empty sample are unknown', () => {
  assert.equal(medianOf([]), null);
  assert.equal(medianOf([3, 1, 2]), 2);
  assert.equal(medianOf([4, 1, 2, 3]), 2.5);
  const range = rangeOf([]);
  assert.equal(range.min, null);
  assert.equal(range.max, null);
  assert.equal(range.span, null);
});

test('TK-14-R13: the ninth run is a historical reference and not a member of the sample', () => {
  const reference = historicalReference();
  assert.equal(reference.run, 9);
  assert.equal(reference.includedInSample, false);
  assert.equal(reference.nativeTotalTokens, 11_245);
  assert.equal(reference.mcoTotalTokens, 2_337);
  assert.equal(reference.absoluteChangeTokens, 8_908);
  assert.equal(reference.relativeChangePercent, 79.22);
  const analysis = analysePairs({ pairs: [measuredPair(1, 10_000, 2_000)] });
  assert.equal(analysis.sample.pairs, 1);
  assert.equal(analysis.median.relativeChangePercent, 80);
});

/* ===================================================================== *
 * The frozen benchmark.                                                  *
 * ===================================================================== */

test('TK-14-R13: the artefact of the reference run agrees with the pinned constants', async () => {
  const reference = await readReference();
  assert.equal(reference.ok, true);
  assert.equal(reference.code, null);
  assert.deepEqual(reference.differences, []);
  assert.equal(reference.consistency.providerCalls, 2);
  assert.equal(reference.consistency.quality[REPLAY_ARMS.NATIVE], 'solved');
  assert.equal(reference.consistency.quality[REPLAY_ARMS.MCO], 'solved');
});

test('TK-14-R13: the original arm of the frozen benchmark is reproduced byte for byte', async () => {
  const payload = buildTestLog();
  assert.equal(Buffer.byteLength(payload, 'utf8'), R13_REFERENCE.payloadBytes);
  const contexts = buildReplayContexts({
    nativeText: payload,
    mcoText: 'the compressed arm is not part of this check',
    model: wireModelOf(REPLAY_ROUTE.model),
  });
  const native = contexts.arms[REPLAY_ARMS.NATIVE].meta;
  assert.equal(native.requestSha256, R13_REFERENCE.arms[REPLAY_ARMS.NATIVE].requestSha256);
  assert.equal(native.requestBytes, R13_REFERENCE.arms[REPLAY_ARMS.NATIVE].requestBytes);
  // The message structure is the structure of the ninth run.
  assert.deepEqual(native.messages.map((message) => message.role), [
    'system', 'user', 'assistant', 'tool',
  ]);
  assert.equal(native.messages[3].contentBytes, R13_REFERENCE.payloadBytes);
});

test('TK-14-R13: a preparation which does not match the reference is a named finding', () => {
  const check = checkReference({
    reference: { ok: true, artefact: 'artefact' },
    contexts: {
      model: 'minimax/MiniMax-M3-subscription',
      placement: 'tool',
      arms: {
        [REPLAY_ARMS.NATIVE]: { meta: { requestSha256: 'a-different-hash', requestBytes: 1 } },
        [REPLAY_ARMS.MCO]: { meta: { requestSha256: 'a-different-hash', requestBytes: 1 } },
      },
      comparison: { identicalExceptToolOutput: true },
    },
    preparation: {
      arms: {
        [REPLAY_ARMS.NATIVE]: { text: 'x', bytes: 1 },
        [REPLAY_ARMS.MCO]: { text: 'x', bytes: 1 },
      },
    },
    crossCheck: { identicalWithoutTheReference: true },
    payload: 'the payload',
  });
  assert.equal(check.ok, false);
  assert.equal(check.code, R13_CODES.REFERENCE_MISMATCH);
  assert.equal(check.unexplainedDeviations.length > 0, true);
});
