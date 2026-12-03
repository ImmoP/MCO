/**
 * TK-14 / R10 — the **controlled context replay**.
 *
 * ## What this suite proves
 *
 * The replay measures the **immediate** token effect of the MCO
 * compression: two model contexts which differ in exactly one position —
 * the tool output — go to the same route. This suite proves that
 * machinery **without a provider and without a host**:
 *
 * - the two contexts are identical outside the tool output;
 * - the compressed arm really carries the product's own published output,
 *   and it keeps every failure location and every failure message;
 * - the replay sends **one** request per arm and nothing else, and the
 *   provider's own usage becomes the measurement;
 * - the refusals hold: no E3 release, no provider call; a loopback
 *   endpoint, no live run.
 *
 * The **local provider mock** plays the model. It is a mock and nothing
 * else: it never executes a tool, and it is only ever used to observe the
 * requests the replay makes. A token measurement never runs against it —
 * the live path refuses a loopback endpoint.
 *
 * The host-driven acceptance runs are separate:
 *   node scripts/tk14-controlled-context-replay.mjs --omp=<path to omp>
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  REPLAY_ARMS,
  REPLAY_ARM_ORDER,
  REPLAY_CODES,
  REPLAY_GENERATION,
  REPLAY_LIMITS,
  REPLAY_ROUTE,
  REPLAY_SYSTEM,
  REPLAY_TASK,
  REPLAY_TOOL,
  buildReplayContexts,
  buildReplayMessages,
  checkCompressionSufficiency,
  checkRoute,
  compareReplayContexts,
  comparisonOfArms,
  manifestHeaders,
  measurementOf,
  prepareFromHook,
  publishThroughHook,
  replayRequest,
  runCli,
  runPreflight,
  runReplay,
  separationBlock,
  sha256Of,
  stripStoreReference,
  wireModelOf,
} from '../../../scripts/tk14-controlled-context-replay.mjs';
import { buildTestLog } from '../../../scripts/build-tk14-r3-tasks.mjs';
import { EgressBudget } from '../../../scripts/tk14-egress-budget.mjs';
import { PILOT_CODES } from '../../../scripts/real-model-pilot.mjs';
import {
  RESPONSE_CODES,
  RESPONSE_OUTCOMES,
} from '../../../scripts/tk14-response-contract.mjs';

/**
 * A **released** egress budget.
 *
 * The replay sends no request without one, so every test which talks to
 * the local mock needs one.
 *
 * @param {number} [maxRequests] the limit
 * @returns {EgressBudget}
 */
function releasedBudget(maxRequests = 2) {
  return new EgressBudget({
    maxRequests,
    e3Approval: 'a-token',
    humanE3Approved: true,
  });
}

/**
 * The **answer** of the mock: it names every failure location and every
 * failure message, so the quality check has something real to judge.
 */
const COMPLETE_ANSWER = [
  'src/parser/tokenizer.ts:148 — cannot read properties of undefined',
  'src/parser/lexer.ts:92 — expected "if" to be "else"',
  'src/runtime/evaluator.ts:311 — Maximum call stack size exceeded',
  'src/runtime/scopes.ts:57 — scopeToken is not defined',
].join('\n');

/**
 * The **local provider mock**.
 *
 * It records every request body it receives and answers with the
 * provider's own usage block. It never executes a tool and it never
 * answers on its own initiative: the reply is a fixed answer, so the
 * comparison of the two arms measures the contexts and not the mock.
 *
 * @param {object} [options]
 * @param {string} [options.answer] the answer the mock returns
 * @param {number} [options.cachedTokens] the cache-read tokens it reports
 * @param {boolean} [options.withUsage] whether it reports a usage block
 * @param {string} [options.finishReason] the finish reason it reports
 * @returns {Promise<object>}
 */
async function startProviderMock({
  answer = COMPLETE_ANSWER, cachedTokens = 0, withUsage = true, finishReason = 'stop',
} = {}) {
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
      const promptTokens = 1000 + bodies.length;
      const completionTokens = 120;
      const payload = {
        id: 'chatcmpl-tk14-r10',
        object: 'chat.completion',
        model: body?.model ?? 'fixture',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: answer },
          finish_reason: finishReason,
        }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
          prompt_tokens_details: { cached_tokens: cachedTokens },
        },
      };
      if (withUsage === false) delete payload.usage;
      res.writeHead(200, {
        'content-type': 'application/json',
        'x-manifest-model': body?.model ?? 'fixture',
        'x-manifest-provider': 'minimax',
        'x-manifest-tier': 'direct',
        'x-manifest-fallback-index': '0',
      });
      res.end(JSON.stringify(payload));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    bodies,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **two contexts** of the replay, built from the product's own
 * compression.
 *
 * @returns {Promise<object>}
 */
async function preparedContexts() {
  const payload = buildTestLog();
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r10-test-'));
  try {
    const preparation = await prepareFromHook({ text: payload, storeDirectory: directory });
    assert.equal(preparation.ok, true, preparation.reason ?? preparation.code);
    const contexts = buildReplayContexts({
      nativeText: preparation.arms[REPLAY_ARMS.NATIVE].text,
      mcoText: preparation.arms[REPLAY_ARMS.MCO].text,
      model: wireModelOf(REPLAY_ROUTE.model),
    });
    return { payload, preparation, contexts };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/* ===================================================================== *
 * The two contexts.                                                      *
 * ===================================================================== */

test('TK-14-R10: the two contexts differ in exactly one position', async () => {
  const { contexts } = await preparedContexts();
  const comparison = compareReplayContexts(contexts);
  assert.equal(comparison.identicalExceptToolOutput, true);
  assert.deepEqual(comparison.differences, []);
  assert.equal(comparison.toolOutputsDiffer, true);
  assert.equal(comparison.model, 'minimax/MiniMax-M3-subscription');
  assert.deepEqual(comparison.generation, { ...REPLAY_GENERATION });
});

test('TK-14-R10: the tool output sits in the same position in both arms', async () => {
  const { contexts } = await preparedContexts();
  const native = contexts.arms[REPLAY_ARMS.NATIVE];
  const mco = contexts.arms[REPLAY_ARMS.MCO];
  assert.equal(native.toolIndex, mco.toolIndex);
  assert.equal(native.body.messages.length, mco.body.messages.length);
  assert.equal(native.body.messages[native.toolIndex].role, 'tool');
  // Everything **but** the tool output is byte-identical.
  const masked = (arm) => {
    const clone = JSON.parse(JSON.stringify(arm.body));
    clone.messages[arm.toolIndex].content = '<masked>';
    return JSON.stringify(clone);
  };
  assert.equal(masked(native), masked(mco));
});

test('TK-14-R10: neither context offers a tool to the model', async () => {
  const { contexts } = await preparedContexts();
  for (const arm of REPLAY_ARM_ORDER) {
    const body = contexts.arms[arm].body;
    assert.equal(body.tools, undefined);
    assert.equal(body.tool_choice, undefined);
    assert.equal(body.stream, false);
  }
});

test('TK-14-R10: the task and the system instructions name no answer', () => {
  // The prompt must not carry a hint: no file, no line, no message of the
  // four failures may appear in the instructions the model reads.
  const forbidden = [
    'src/parser/tokenizer.ts',
    'src/parser/lexer.ts',
    'src/runtime/evaluator.ts',
    'src/runtime/scopes.ts',
    'cannot read properties of undefined',
    'expected "if" to be "else"',
    'Maximum call stack size exceeded',
    'scopeToken is not defined',
  ];
  for (const text of [REPLAY_SYSTEM, REPLAY_TASK]) {
    for (const needle of forbidden) {
      assert.equal(text.includes(needle), false, `the prompt names ${needle}`);
    }
  }
  // The tool path is prescribed, not chosen.
  assert.equal(REPLAY_TOOL.command, 'cat test-run.log');
  assert.equal(REPLAY_TOOL.calls ?? 1, 1);
});

test('TK-14-R10: the text placement keeps the tool output in one position', () => {
  const messages = buildReplayMessages({ toolOutput: 'payload', placement: 'text' });
  assert.equal(messages.length, 3);
  assert.equal(messages[2].role, 'user');
  assert.equal(messages[2].content, 'payload');
  assert.throws(() => buildReplayMessages({ toolOutput: 'payload', placement: 'nowhere' }), TypeError);
});

/* ===================================================================== *
 * The product's own compression.                                         *
 * ===================================================================== */

test('TK-14-R10: the compressed arm carries the product\'s own published output', async () => {
  const payload = buildTestLog();
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r10-test-'));
  try {
    const published = await publishThroughHook({ text: payload, storeDirectory: directory });
    assert.equal(published.ok, true, published.code ?? published.reason);
    assert.equal(published.strategy, 'log');
    assert.equal(published.reversibility, 'R');
    // The **published** text is smaller than the original and carries the
    // product's own summary marker.
    assert.equal(published.publishedBytes < Buffer.byteLength(payload, 'utf8'), true);
    assert.match(published.published, /^\[mco-log-summary:v1/);
    // The store reference is bound to the session, so it is removed before
    // the comparison of two runs.
    assert.match(stripStoreReference(published.published), /^\[mco-log-summary:v1/);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

test('TK-14-R10: every failure location and message survives the compression', async () => {
  const payload = buildTestLog();
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r10-test-'));
  try {
    const published = await publishThroughHook({ text: payload, storeDirectory: directory });
    const sufficiency = checkCompressionSufficiency(published.published, payload);
    assert.equal(sufficiency.status, 'sufficient', sufficiency.reason);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * The preflight.                                                         *
 * ===================================================================== */

test('TK-14-R10: the preflight proves the comparability of the two contexts', async () => {
  const { payload, preparation, contexts } = await preparedContexts();
  const preflight = runPreflight({ contexts, preparation, payload, providerCalls: 0 });
  const failed = preflight.checks.filter((check) => !check.ok);
  assert.deepEqual(failed, [], JSON.stringify(failed, null, 2));
  assert.equal(preflight.ok, true);
  assert.equal(preflight.sufficiency.status, 'sufficient');
  assert.equal(preflight.separation.merged, false);
});

test('TK-14-R10: the preflight refuses a context which differs outside the tool output', async () => {
  const { payload, preparation, contexts } = await preparedContexts();
  contexts.arms[REPLAY_ARMS.MCO].body.messages[0].content = 'a different system instruction';
  const preflight = runPreflight({ contexts, preparation, payload, providerCalls: 0 });
  const check = preflight.checks.find((entry) => entry.id === 'the-variants-differ-only-at-the-defined-context-position');
  assert.equal(check.ok, false);
  assert.equal(check.code, REPLAY_CODES.CONTEXTS_DIFFER);
});

/* ===================================================================== *
 * The replay against a local provider mock.                             *
 * ===================================================================== */

test('TK-14-R10: the replay sends exactly one request per arm', async () => {
  const { contexts } = await preparedContexts();
  const mock = await startProviderMock();
  try {
    const run = await runReplay({
      contexts,
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    assert.equal(run.ok, true);
    assert.equal(run.providerCalls, 2);
    assert.equal(mock.bodies.length, 2);
    // The two requests differ in the tool output and in nothing else.
    const native = mock.bodies[0];
    const mco = mock.bodies[1];
    assert.notEqual(native.messages[3].content, mco.messages[3].content);
    assert.equal(native.messages.length, mco.messages.length);
    assert.equal(native.temperature, mco.temperature);
    assert.equal(native.top_p, mco.top_p);
    assert.equal(native.max_tokens, mco.max_tokens);
    assert.equal(native.model, mco.model);
  } finally {
    await mock.close();
  }
});

test('TK-14-R10: the measurement is the provider\'s own usage and never an estimate', async () => {
  const { contexts } = await preparedContexts();
  const mock = await startProviderMock({ cachedTokens: 250 });
  try {
    const run = await runReplay({
      contexts,
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    const native = run.arms[REPLAY_ARMS.NATIVE];
    const mco = run.arms[REPLAY_ARMS.MCO];
    // The provider reported the total; the replay repeats it and adds
    // nothing of its own.
    assert.equal(native.usage.inputTokens, 1001);
    assert.equal(native.usage.outputTokens, 120);
    assert.equal(native.usage.cacheReadTokens, 250);
    assert.equal(native.measurement.primary.totalTokens, 1121);
    assert.equal(native.measurement.primary.cacheReadIncludedInTotal, true);
    assert.equal(native.measurement.secondary.uncachedInputTokens, 751);
    // The two answers are judged independently of the token count.
    assert.equal(native.quality.status, 'solved');
    assert.equal(mco.quality.status, 'solved');
    assert.equal(native.quality.locationsFound.length, 4);
    assert.equal(native.quality.messagesFound.length, 4);
  } finally {
    await mock.close();
  }
});

test('TK-14-R10: a response without usage yields no token figures at all', () => {
  const measurement = measurementOf([]);
  assert.equal(measurement.primary.totalTokens, null);
  assert.equal(measurement.primary.cacheInclusionBasis, 'unreported');
  // A missing usage block stays UNKNOWN: it is not a zero, and it is
  // not an estimate either.
  assert.equal(measurement.secondary.inputTokens, null);
  assert.equal(measurement.secondary.outputTokens, null);
  assert.equal(measurement.secondary.cacheReadTokens, null);
  assert.equal(measurement.secondary.uncachedInputTokens, null);
  assert.equal(measurement.secondary.quality, null);
});

test('TK-14-R10: the comparison of the two arms names the scope of its figure', async () => {
  const { contexts } = await preparedContexts();
  const mock = await startProviderMock();
  try {
    const run = await runReplay({
      contexts,
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    const comparison = comparisonOfArms(run.arms);
    assert.equal(comparison.available, true);
    assert.equal(comparison.nativeTotalTokens, 1121);
    assert.equal(comparison.mcoTotalTokens, 1122);
    assert.match(comparison.scope, /not an end-to-end figure/);
  } finally {
    await mock.close();
  }
});

test('TK-14-R11: an arm without an answer ends the run before the second arm', async () => {
  const { contexts } = await preparedContexts();
  // The route answers with HTTP 200 and with the right route, but it
  // carries no answer text. The seventh live test ran its second arm
  // after such an arm; a comparison which cannot be formed is not worth
  // a request.
  const mock = await startProviderMock({ answer: '', finishReason: 'length' });
  const budget = releasedBudget();
  try {
    const run = await runReplay({
      contexts,
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget,
    });
    assert.equal(run.ok, false);
    assert.equal(run.abort.code, RESPONSE_CODES.NO_ANSWER_TEXT);
    assert.equal(run.abort.arm, REPLAY_ARMS.NATIVE);
    assert.equal(mock.bodies.length, 1);
    assert.equal(run.providerCalls, 1);
    // The arm is kept with its evidence — the route did answer.
    const native = run.arms[REPLAY_ARMS.NATIVE];
    assert.equal(native.response.outcome, RESPONSE_OUTCOMES.NO_ANSWER);
    assert.equal(native.response.status, 200);
    assert.equal(native.response.finishReason, 'length');
    assert.equal(native.answer.bytes, 0);
    // The route's own usage is still reported; the answer is what is
    // missing.
    assert.equal(native.usage.reportedTotalTokens, 1121);
  } finally {
    await mock.close();
  }
});

test('TK-14-R11: an arm without a usage ends the run before the second arm', async () => {
  const { contexts } = await preparedContexts();
  const mock = await startProviderMock({ withUsage: false });
  try {
    const run = await runReplay({
      contexts,
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    assert.equal(run.ok, false);
    assert.equal(run.abort.code, REPLAY_CODES.USAGE_UNREPORTED);
    assert.equal(mock.bodies.length, 1);
    // The answer is kept; the figures stay UNKNOWN.
    assert.equal(run.arms[REPLAY_ARMS.NATIVE].answer.bytes > 0, true);
    assert.equal(run.arms[REPLAY_ARMS.NATIVE].usage, null);
    assert.equal(run.arms[REPLAY_ARMS.NATIVE].response.usagePresent, false);
  } finally {
    await mock.close();
  }
});

test('TK-14-R11: the arm keeps the evidence of what the route answered', async () => {
  const { contexts } = await preparedContexts();
  const mock = await startProviderMock({ cachedTokens: 250 });
  try {
    const run = await runReplay({
      contexts,
      endpoint: mock.endpoint,
      model: wireModelOf(REPLAY_ROUTE.model),
      apiKey: 'test-key',
      budget: releasedBudget(),
    });
    const native = run.arms[REPLAY_ARMS.NATIVE];
    assert.equal(native.response.outcome, RESPONSE_OUTCOMES.ANSWERED);
    assert.equal(native.response.status, 200);
    assert.equal(native.response.kind, 'json');
    assert.equal(native.response.answerSource, 'message.content');
    assert.equal(native.response.finishReason, 'stop');
    assert.equal(native.response.choices, 1);
    assert.equal(native.response.usagePresent, true);
    assert.equal(native.response.bodyBytes > 0, true);
    assert.equal(typeof native.response.bodySha256, 'string');
    // The body itself is never persisted.
    assert.equal(JSON.stringify(native.response).includes('chatcmpl-tk14-r10'), false);
  } finally {
    await mock.close();
  }
});

test('TK-14-R10: a route drift and a fallback are refused', () => {
  const model = wireModelOf(REPLAY_ROUTE.model);
  const drift = checkRoute({ 'x-manifest-model': 'other/model' }, model);
  assert.equal(drift.ok, false);
  assert.equal(drift.code, PILOT_CODES.ROUTE_DRIFT);
  const fallback = checkRoute({ 'x-manifest-model': model, 'x-manifest-fallback-index': '2' }, model);
  assert.equal(fallback.ok, false);
  assert.equal(fallback.code, PILOT_CODES.ROUTE_FALLBACK_REJECTED);
  const clean = checkRoute({ 'x-manifest-model': model, 'x-manifest-fallback-index': '0' }, model);
  assert.equal(clean.ok, true);
  const resolved = checkRoute({
    'x-manifest-model': 'MiniMax-M3',
    'x-manifest-provider': 'minimax',
    'x-manifest-tier': 'direct',
  }, model);
  assert.equal(resolved.ok, true);
  const wrongProvider = checkRoute({
    'x-manifest-model': 'MiniMax-M3',
    'x-manifest-provider': 'openai',
    'x-manifest-tier': 'direct',
  }, model);
  assert.equal(wrongProvider.ok, false);
  assert.equal(wrongProvider.code, PILOT_CODES.ROUTE_DRIFT);
});

test('TK-14-R10: only the route headers are read from a response', () => {
  const headers = manifestHeaders({
    'x-manifest-model': 'minimax/MiniMax-M3-subscription',
    'x-manifest-fallback-index': '0',
    'content-type': 'application/json',
    authorization: 'Bearer secret',
  });
  assert.deepEqual(Object.keys(headers).sort(), ['x-manifest-fallback-index', 'x-manifest-model']);
  assert.equal(JSON.stringify(headers).includes('secret'), false);
});

/* ===================================================================== *
 * The refusals.                                                          *
 * ===================================================================== */

test('TK-14-R10: without an E3 release the replay prepares and contacts nobody', async () => {
  const out = await temporaryArtefactPath();
  const { code, report } = await runCli(['--dry-run', '--source', 'hook', '--out', out]);
  assert.equal(report.mode, 'offline-preflight');
  assert.equal(report.providerCalls, 0);
  assert.equal(report.usage, null);
  assert.equal(report.measurement, null);
  assert.equal(code, 0);
  await rm(path.dirname(out), { recursive: true, force: true });
});

test('TK-14-R10: a live run without the E3 release is refused before any request', async () => {
  const { code, report } = await runCli([
    '--e3-approval', 'a-token',
    '--endpoint', 'http://100.64.0.10:2100/v1',
    '--omp', path.join(tmpdir(), 'omp.exe'),
  ]);
  assert.equal(report.started, false);
  assert.equal(report.code, PILOT_CODES.E3_REQUIRED);
  assert.equal(report.providerCalls, 0);
  assert.equal(code, 1);
});

test('TK-14-R10: a live run against a loopback endpoint is refused', async () => {
  const { report } = await runCli([
    '--e3-approval', 'a-token',
    '--human-e3-approved',
    '--endpoint', 'https://127.0.0.1:9/v1',
    '--omp', path.join(tmpdir(), 'omp.exe'),
  ]);
  assert.equal(report.started, false);
  assert.equal(report.code, PILOT_CODES.ENDPOINT_LOOPBACK);
  assert.equal(report.providerCalls, 0);
});

test('TK-14-R10: a live run against a plain HTTP endpoint is refused', async () => {
  const { report } = await runCli([
    '--e3-approval', 'a-token',
    '--human-e3-approved',
    '--endpoint', 'http://127.0.0.1:9/v1',
    '--omp', path.join(tmpdir(), 'omp.exe'),
  ]);
  assert.equal(report.started, false);
  assert.equal(report.code, PILOT_CODES.ENDPOINT_NOT_HTTPS);
  assert.equal(report.providerCalls, 0);
});

/**
 * A temporary artefact path.
 *
 * A test must not write into the run-output directory: the artefact of
 * the last real run belongs to that run.
 *
 * @returns {Promise<string>}
 */
async function temporaryArtefactPath() {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r10-artefact-'));
  return path.join(directory, 'report.json');
}

test('TK-14-R10: an unknown placement or preparation source is refused before anything runs', async () => {
  const placement = await runCli(['--dry-run', '--tool-output-placement', 'nowhere']);
  assert.equal(placement.report.started, false);
  assert.equal(placement.report.providerCalls, 0);
  assert.match(placement.report.detail.reason, /the placement nowhere is unknown/);
  const source = await runCli(['--dry-run', '--source', 'elsewhere']);
  assert.equal(source.report.started, false);
  assert.equal(source.report.providerCalls, 0);
  assert.match(source.report.detail.reason, /the preparation source elsewhere is unknown/);
});

test('TK-14-R10: both flag spellings are accepted', async () => {
  const out = await temporaryArtefactPath();
  const { report } = await runCli([
    '--dry-run', '--source=hook', '--tool-output-placement=text', '--out', out,
  ]);
  assert.equal(report.mode, 'offline-preflight');
  assert.equal(report.started, true);
  assert.equal(report.contexts.placement, 'text');
  assert.equal(report.ok, true);
  await rm(path.dirname(out), { recursive: true, force: true });
});

/* ===================================================================== *
 * The artefact.                                                          *
 * ===================================================================== */

test('TK-14-R10: the artefact carries hashes and lengths, never the request body', async () => {
  const { payload, preparation, contexts } = await preparedContexts();
  const report = {
    contexts: {
      arms: Object.fromEntries(REPLAY_ARM_ORDER.map((arm) => [arm, contexts.arms[arm].meta])),
    },
    preparation: {
      arms: Object.fromEntries(REPLAY_ARM_ORDER.map((arm) => [arm, {
        bytes: preparation.arms[arm].bytes,
        sha256: preparation.arms[arm].sha256,
      }])),
    },
  };
  const serialised = JSON.stringify(report);
  // The payload itself is nowhere in the artefact.
  assert.equal(serialised.includes(payload.slice(0, 512)), false);
  // The hashes and the lengths are.
  assert.equal(serialised.includes(sha256Of(payload)), true);
  assert.equal(serialised.includes('"requestSha256"'), true);
  assert.equal(serialised.includes('"requestBytes"'), true);
});

test('TK-14-R10: the separation from the autonomous benchmark is explicit', () => {
  const separation = separationBlock();
  assert.equal(separation.merged, false);
  assert.match(separation.note, /not evidence of a saving by an autonomous agent/);
  assert.notEqual(separation.measurement, separation.autonomousBenchmark);
});

test('TK-14-R10: the request limit of the replay is two', () => {
  assert.equal(REPLAY_LIMITS.maxRequests, 2);
  assert.equal(REPLAY_ARM_ORDER.length, 2);
});
