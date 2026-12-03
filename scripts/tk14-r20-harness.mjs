#!/usr/bin/env node
/**
 * TK-14 / R20 — the **offline harness** of the paired autonomous evaluation.
 *
 * The harness runs the **real** R19 transport against a **loopback-only**
 * scripted route and the **real** persistent egress ledger. It never starts
 * OMP, never contacts a provider and never proves token efficacy: it proves
 * the **measurement method** — the ordering, the isolation, the accounting,
 * the diagnostics and the quality check.
 *
 * ## The treatment
 *
 * The two arms differ in exactly one thing: the MCO arm compresses the tool
 * output with the **real** log strategy of `@mco/core`, the bypass arm
 * passes it through. Everything else — the prompt, the tool palette, the
 * limits, the fixture, the amount of work — is identical.
 *
 * ## The numbers of the mock
 *
 * The usage the route reports follows the **size of the request** (four
 * bytes per token), and the cache read follows the longest prefix the route
 * has already seen. The number of additional reads of an arm is drawn from
 * the **slot's** seed, so that both arms of a slot do the same work and the
 * repetitions of a task differ in the amount of work. All of these figures
 * are **simulation outputs**: they are the input of the analysis, never a
 * result about a model.
 *
 * @module scripts/tk14-r20-harness
 */

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import {
  appendFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R15_API_NAME,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import {
  R14_TASK_A_FAILURES,
  R14_TASK_B_REFERENCE_PATCH,
  R14_TASK_C_REFERENCE_PATCH,
  R14_TASKS,
  checkTaskQuality,
  materializeTask,
  taskPrompt,
} from './tk14-r14-task-fixtures.mjs';
import {
  aggregateEffects,
  boundsOfCell,
  buildPlan,
  makeRandom,
  measureArm,
} from './tk14-r20-protocol.mjs';
import { createLogBuildStrategy } from '../packages/mco-core/src/compression/strategies/index.js';

export const R20_SCENARIOS = Object.freeze([
  'normal',
  'no-dispatch',
  'no-response',
  'missing-usage',
  'host-cancellation',
  'budget-exhausted',
]);

const MODEL = Object.freeze({ id: 'r20-offline-script', api: R15_API_NAME });
const APPROVAL = 'tk14-r20-offline-harness';
const DEFAULT_REQUESTS_PER_ARM = 40;
const SCENARIO_ARM = 'A';

function hash(value) {
  return createHash('sha256').update(value).digest('hex');
}

/**
 * The **token count** of a text, in the route's simulation dialect.
 *
 * The route counts four bytes per token. Every figure of the mock is a
 * simulation of that kind and is labelled as one.
 *
 * @param {string} text the text
 * @param {number} bytesPerToken the bytes per token
 * @returns {number} the tokens
 */
const tokenCountOf = (text, bytesPerToken) =>
  Math.max(1, Math.ceil(Buffer.byteLength(text, 'utf8') / bytesPerToken));

/**
 * The **provider context** of a request.
 *
 * The context carries the tool output the scripted agent has read. The
 * **tool palette is identical in both arms** — the restore tool is part of
 * it on both sides — so that the treatment (the compression of the tool
 * output) is the only difference between the arms.
 *
 * @param {string} taskId the task
 * @param {string} prompt the prompt of the task
 * @param {readonly string[]} toolOutputs the tool outputs the agent read
 * @returns {object} the provider context
 */
function providerContext(taskId, prompt, toolOutputs = []) {
  const names = R14_TASKS[taskId].toolPalette.split(',').map((name) => name.trim());
  const messages = [{ role: 'system', content: 'offline scripted agent; identical for both arms' },
    { role: 'user', content: prompt }];
  toolOutputs.forEach((output, index) => {
    messages.push({ role: 'assistant', content: [{ type: 'toolCall', id: `call-r20-${index}`,
      name: 'bash', arguments: { command: 'cat' } }] });
    messages.push({ role: 'tool', content: output, tool_call_id: `call-r20-${index}` });
  });
  return {
    systemPrompt: 'offline scripted agent; identical for both arms',
    messages,
    tools: [...names, 'mco_restore_original'].map((name) => ({
      name,
      description: `offline tool ${name}`,
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    })),
    taskId,
  };
}

/**
 * The **state** of a route.
 *
 * @returns {object} the state
 */
function createRouteState() {
  return { requests: [], bodies: new Set(), responses: new Set(), prefixes: new Set() };
}

/**
 * The **cache read** of a request.
 *
 * The route remembers the conversation prefixes it has seen; the longest
 * known prefix of a request is the part a provider would serve from its
 * cache. The cache lives **per cell**, so the second arm of a slot meets
 * the prefix the first arm warmed — the order effect the protocol
 * balances and measures.
 *
 * @param {readonly object[]} messages the messages of the request
 * @param {Set<string>} prefixes the known prefixes
 * @param {number} bytesPerToken the bytes per token
 * @returns {number} the cache read tokens
 */
function cacheReadOf(messages, prefixes, bytesPerToken) {
  for (let length = messages.length; length >= 1; length -= 1) {
    const key = JSON.stringify(messages.slice(0, length));
    if (prefixes.has(key)) return tokenCountOf(key, bytesPerToken);
  }
  return 0;
}

/**
 * The scripted route. It answers deterministically and can reproduce the
 * failure modes of the acceptance slice without any external dependency.
 *
 * The **usage** is derived from the request itself: the prompt tokens
 * follow the size of the request, and the cache read follows the longest
 * prefix the route has already seen. A mock which reported a fixed number
 * would make every difference zero and would prove nothing about the
 * measurement.
 *
 * @param {object} [options]
 * @param {string} [options.scenario] the scenario of the route
 * @param {object} [options.state] the state of the route
 * @param {number} [options.bytesPerToken] the bytes per token of the simulation
 * @param {number} [options.completionTokens] the completion tokens of an answer
 * @returns {Promise<object>} the route
 */
async function startScriptedRoute({
  scenario = 'normal',
  state = createRouteState(),
  bytesPerToken = 4,
  completionTokens = 40,
} = {}) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      // The scenario of the **request**: the state carries it, so that a
      // failure scenario applies to the arm it was aimed at and not to
      // the whole experiment.
      const active = state.scenario ?? scenario;
      if (active === 'no-response') {
        // The route answers a **complete** body which carries no usage:
        // the request left the machine, the answer arrived, and the
        // figures never came. The attempt ends dispatched, with a status
        // and without a usage — a hole in the sum of the arm.
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r20-offline',
          object: 'chat.completion',
          created: 0,
          model: 'r20-offline-script',
          choices: [{ index: 0, message: { role: 'assistant', content: 'offline scripted answer' },
            finish_reason: 'stop' }],
        }));
        return;
      }
      if (active === 'host-cancellation') {
        // The route answers the headers and a **partial** body and stops:
        // the answer never ends, so the usage never arrives. The attempt
        // ends with a status and without a usage — the state of R19's
        // class 3. The client aborts the request as soon as the headers
        // are there, which is what the host does when it stops reading.
        res.writeHead(200, { 'content-type': 'application/json' });
        res.write('{"choices":[{"index":0,"message":{"role":"assistant","content":"half');
        state.cancel = true;
        return;
      }
      const body = Buffer.concat(chunks).toString('utf8');
      let parsed = {};
      try {
        parsed = JSON.parse(body);
      } catch {
        parsed = {};
      }
      const messages = Array.isArray(parsed.messages) ? parsed.messages : [];
      const promptTokens = tokenCountOf(body, bytesPerToken);
      const cacheRead = cacheReadOf(messages, state.prefixes, bytesPerToken);
      // A provider caches the **prefixes** it has seen: every prefix of
      // this conversation is available to the next request.
      for (let length = 1; length <= messages.length; length += 1) {
        state.prefixes.add(JSON.stringify(messages.slice(0, length)));
      }
      const usage = active === 'missing-usage'
        ? { prompt_tokens: promptTokens, completion_tokens: completionTokens }
        : {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
          prompt_tokens_details: { cached_tokens: cacheRead },
          cache_read_input_tokens: cacheRead,
        };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-mco-r20-offline',
        object: 'chat.completion',
        created: 0,
        model: 'r20-offline-script',
        choices: [{
          index: 0,
          message: { role: 'assistant', content: 'offline scripted answer' },
          finish_reason: 'stop',
        }],
        usage,
      }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    state,
    async close() {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

function canonicalAttempts(records) {
  return records.map((entry) => ({
    index: entry.index,
    purpose: entry.purpose ?? null,
    outcome: entry.outcome,
    status: entry.status ?? null,
    arm: entry.arm ?? null,
    usage: entry.usage ?? null,
    dispatched: entry.dispatched ?? null,
    spent: entry.outcome !== 'refused',
  }));
}

async function applyScriptedPatch(taskId, workspaceDir) {
  const reference = taskId === 'tk14-r14-b-multi-file-bugfix'
    ? R14_TASK_B_REFERENCE_PATCH
    : taskId === 'tk14-r14-c-small-bugfix'
      ? R14_TASK_C_REFERENCE_PATCH
      : null;
  if (reference === null) return;
  for (const file of reference.files) {
    const absolute = path.join(workspaceDir, file.path);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, file.content, 'utf8');
  }
}

function scriptedAnswer() {
  return R14_TASK_A_FAILURES
    .map((failure) => `${failure.file}:${failure.line} — ${failure.message}`)
    .join('\n');
}

class Journal {
  constructor(file) {
    this.file = file;
    this.events = [];
    this.sequence = 0;
    this.startedAt = Date.now();
  }

  async write(type, fields = {}) {
    this.sequence += 1;
    const event = {
      sequence: this.sequence,
      monotonicMs: Date.now() - this.startedAt,
      type,
      ...fields,
    };
    this.events.push(event);
    await appendFile(this.file, `${JSON.stringify(event)}\n`, 'utf8');
    return event;
  }
}

function passiveDiagnostics(journal, state, { abortSignal, arm, turn }) {
  return async (url, init = {}) => {
    const body = typeof init.body === 'string' ? init.body : '';
    const digest = hash(body);
    const duplicateBody = state.bodies.has(digest);
    state.bodies.add(digest);
    await journal.write('fetch', {
      arm,
      turn,
      url,
      method: init.method ?? null,
      redirect: init.redirect ?? null,
      abortSignal: {
        present: abortSignal !== undefined && abortSignal !== null,
        aborted: abortSignal?.aborted === true,
      },
      requestBodyBytes: Buffer.byteLength(body, 'utf8'),
      requestBodySha256: digest,
      duplicateBody,
    });
    const response = await globalThis.fetch(url, init);
    // The **host stops reading**: the request is cancelled as soon as the
    // headers are there. The attempt ends dispatched, with a status and
    // without a usage.
    if (state.cancel === true) abortSignal.abort();
    const text = await response.clone().text();
    const responseDigest = hash(text);
    const duplicateResponseBody = state.responses.has(responseDigest);
    state.responses.add(responseDigest);
    state.requests.push({
      requestBodyBytes: Buffer.byteLength(body, 'utf8'),
      requestBodySha256: digest,
      responseBodyBytes: Buffer.byteLength(text, 'utf8'),
      responseBodySha256: responseDigest,
      duplicateBody,
      duplicateResponseBody,
    });
    await journal.write('response', {
      arm,
      turn,
      status: response.status,
      responseHeaders: [...response.headers.keys()].sort(),
      responseBodyBytes: Buffer.byteLength(text, 'utf8'),
      responseBodySha256: responseDigest,
      duplicateResponseBody,
    });
    return response;
  };
}

async function readJournal(file) {
  const text = await readFile(file, 'utf8');
  return text.split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line));
}

/**
 * The **log strategy** of the product, used as the treatment of the MCO
 * arm.
 *
 * The compression of the mock is the **real** compression of `@mco/core`:
 * the mock does not invent a ratio, it runs the strategy which the
 * extension runs. The reference token is a placeholder — the mock has no
 * store — and it is the only part of the treatment which is not the
 * product's own code.
 */
const LOG_STRATEGY = createLogBuildStrategy();

/**
 * The **synthetic test output** of the tasks which are repaired rather
 * than diagnosed.
 *
 * It is log-shaped on purpose: the log strategy recognises it, so that
 * the treatment has the same shape on every task.
 */
const SYNTHETIC_TEST_OUTPUT = (() => {
  const lines = ['> pricing@1.0.0 test', '> node --test'];
  for (let index = 0; index < 118; index += 1) {
    lines.push(`2026-03-14T09:${String(index % 60).padStart(2, '0')}:11.${String(index).padStart(3, '0')}`
      + `Z PASS pricing › case ${index} [worker-${(index % 4) + 1}]`);
  }
  lines.push('2026-03-14T09:59:00.000Z FAIL pricing › totals the order');
  lines.push('    at src/totals.js:42:11');
  lines.push("    TypeError: Cannot read properties of undefined (reading 'subtotal')");
  lines.push('    code: ERR_TEST_FAILURE');
  lines.push('Tests:       1 failed, 118 passed, 119 total');
  return lines.join('\n');
})();

/**
 * The **tool output** the scripted agent reads first.
 *
 * @param {string} taskId the task
 * @param {string} workspaceDir the workspace of the arm
 * @returns {Promise<string>} the output
 */
async function primaryToolOutputOf(taskId, workspaceDir) {
  if (taskId === 'tk14-r14-a-log-diagnosis') {
    return await readFile(path.join(workspaceDir, 'test-run.log'), 'utf8');
  }
  return SYNTHETIC_TEST_OUTPUT;
}

/**
 * The **exploratory read** of the scripted agent.
 *
 * The mock varies the amount of work between the repetitions of a task —
 * the number of additional reads is drawn from the slot's seed. This is a
 * **simulation of the spread between repetitions**, not a measurement of
 * it: it gives the statistics a realistic variance structure to work on.
 *
 * @param {string} primary the first tool output
 * @param {number} index the number of the read
 * @returns {string} the output
 */
function exploratoryOutputOf(primary, index) {
  const lines = primary.split('\n');
  const span = 120;
  const start = (index * 97) % Math.max(1, lines.length - span);
  return lines.slice(start, start + span).join('\n');
}

/**
 * The **compression** of one tool output.
 *
 * @param {string} text the output
 * @returns {object} the compressed output and its sizes
 */
function compressForMco(text) {
  const originalBytes = Buffer.byteLength(text, 'utf8');
  const unchanged = { text, applied: false, originalBytes, compressedBytes: originalBytes };
  if (LOG_STRATEGY.detect(text) < 0.5) return unchanged;
  const storeRefToken = `[mco-ref:${'0'.repeat(64)}:original:${originalBytes}:r20-session:r20-authority]`;
  const result = LOG_STRATEGY.compress({ text, byteLength: originalBytes, storeRefToken });
  if (result.kind !== 'ok') return unchanged;
  return { text: result.text, applied: true, originalBytes, compressedBytes: result.compressedBytes };
}

async function runArm({
  cell,
  arm,
  root,
  journal,
  route,
  ledgerDirectory,
  scenario,
  maxRequestsPerArm,
  seed,
}) {
  const armRoot = path.join(root, `cell-${String(cell.index).padStart(3, '0')}`, `arm-${arm}`);
  const workspaceDir = path.join(armRoot, 'workspace');
  const sessionDir = path.join(armRoot, 'session');
  const homeDir = path.join(armRoot, 'home');
  const storeDir = path.join(armRoot, 'store');
  const appDataDir = path.join(armRoot, 'appdata');
  for (const directory of [sessionDir, homeDir, storeDir, appDataDir]) {
    await mkdir(directory, { recursive: true });
  }
  const snapshot = await materializeTask(cell.taskId, workspaceDir);
  const sessionId = `r20-${cell.index}-${arm}`;
  await writeFile(path.join(sessionDir, 'session.json'), `${JSON.stringify({ sessionId })}\n`, 'utf8');

  // The **work** of the arm: the tool outputs the scripted agent read.
  // The number of the exploratory reads is drawn from the **slot's** seed,
  // so that both arms of a slot do the **same** work and the treatment
  // (the compression) stays the only difference. The repetitions of a
  // task differ in the amount of work — the spread the statistics have to
  // cope with.
  const random = makeRandom(`${seed}|${cell.index}`);
  const primary = await primaryToolOutputOf(cell.taskId, workspaceDir);
  const readings = [primary];
  const exploratory = Math.floor(random() * 9);
  for (let index = 0; index < exploratory; index += 1) {
    readings.push(exploratoryOutputOf(primary, index));
  }
  // The **treatment**: the MCO arm compresses the tool outputs, the
  // bypass arm does not. Everything else — the prompt, the palette, the
  // limits, the fixture — is identical.
  const treated = arm === 'B';
  const outputs = readings.map((text) => (treated ? compressForMco(text) : {
    text,
    applied: false,
    originalBytes: Buffer.byteLength(text, 'utf8'),
    compressedBytes: Buffer.byteLength(text, 'utf8'),
  }));
  const compression = {
    compressions: outputs.filter((output) => output.applied).length,
    originalBytes: outputs.reduce((sum, output) => sum + output.originalBytes, 0),
    compressedBytes: outputs.reduce((sum, output) => sum + output.compressedBytes, 0),
  };
  await journal.write('tool-outputs', {
    cell: cell.index,
    arm,
    readings: readings.length,
    exploratory,
    compressions: compression.compressions,
    originalBytes: compression.originalBytes,
    compressedBytes: compression.compressedBytes,
  });

  const armLedger = new PersistentEgressBudget({
    ledgerPath: ledgerDirectory,
    maxRequests: maxRequestsPerArm * 2,
    declaredMaxRequests: maxRequestsPerArm * 2,
    e3Approval: APPROVAL,
    humanE3Approved: true,
    label: 'mco-r20-offline',
    arm,
    armLimits: { A: maxRequestsPerArm, B: maxRequestsPerArm },
    experimentId: 'mco-r20-offline',
  });
  const opened = await armLedger.open();
  if (opened.ok !== true) throw new Error(`ledger did not open: ${opened.code}`);

  const controller = new AbortController();
  const turn = 1;
  const ledgerProxy = {
    get arm() { return armLedger.arm; },
    async reserve(purpose) {
      const permit = await armLedger.reserve(purpose);
      await journal.write('reservation', {
        cell: cell.index,
        arm,
        sessionId,
        turn,
        purpose,
        granted: permit.ok === true,
        permitIndex: permit.ok === true ? permit.index : null,
        code: permit.code ?? null,
      });
      return permit;
    },
    settle: (index, outcome) => armLedger.settle(index, outcome),
  };

  await journal.write('arm-start', {
    cell: cell.index,
    taskId: cell.taskId,
    repetition: cell.repetition,
    arm,
    sessionId,
    manifestSha256: snapshot.manifestSha256,
    directories: { workspaceDir, sessionDir, homeDir, storeDir, appDataDir },
  });

  const transport = createBenchmarkTransport({
    ledger: ledgerProxy,
    route: route.route,
    modelId: MODEL.id,
    providerName: 'mco-r20-offline',
    fetchImpl: passiveDiagnostics(journal, route.state, {
      abortSignal: controller.signal,
      arm,
      turn,
    }),
  });

  if (scenario === 'no-dispatch') controller.abort();
  // The scenario of the **arm**: the route reads it per request, so that a
  // failure scenario hits the arm it was aimed at.
  route.state.scenario = scenario === 'normal' ? null : scenario;
  route.state.cancel = false;

  const context = providerContext(cell.taskId, taskPrompt(cell.taskId),
    outputs.map((output) => output.text));
  for await (const event of transport.transport(MODEL, context, {
    signal: controller.signal,
  })) {
    await journal.write('transport-event', {
      cell: cell.index,
      arm,
      sessionId,
      turn,
      type: event.type,
      errorCode: event.errorCode ?? event.code ?? null,
    });
  }
  await transport.close();
  await transport.idle();


  // The ledger of the experiment is **shared**: its mirror holds the
  // permits of both arms of the cell. An arm only ever accounts for the
  // permits which carry its own name.
  const attempts = canonicalAttempts(armLedger.requests)
    .filter((attempt) => attempt.arm === arm);
  for (const attempt of attempts) {
    await journal.write('settle', {
      cell: cell.index,
      arm,
      sessionId,
      turn,
      permitIndex: attempt.index,
      outcome: attempt.outcome,
      dispatched: attempt.dispatched,
      usageReported: attempt.usage !== null,
    });
  }

  if (scenario === 'budget-exhausted') {
    const refusal = await armLedger.reserve('budget-exhausted-probe');
    await journal.write('budget-refusal', {
      cell: cell.index,
      arm,
      refused: refusal.ok !== true,
      code: refusal.code ?? null,
    });
  }

  const answer = cell.taskId === 'tk14-r14-a-log-diagnosis' ? scriptedAnswer() : null;
  if (scenario === 'normal') await applyScriptedPatch(cell.taskId, workspaceDir);
  const quality = await checkTaskQuality(cell.taskId, { answer, workspaceDir });
  await journal.write('quality', {
    cell: cell.index,
    arm,
    sessionId,
    status: quality.status,
    reason: quality.reason,
    checks: quality.checks,
  });

  const historyComplete = attempts.every((attempt) => attempt.outcome !== 'reserved');
  const measure = measureArm(attempts, { historyComplete });
  const status = scenario === 'normal' ? 'completed' : 'aborted';
  await journal.write('arm-close', {
    cell: cell.index,
    arm,
    sessionId,
    status,
    requests: measure.requests,
    quality: quality.status,
  });

  return {
    arm,
    status,
    attempts,
    quality,
    measure,
    files: { workspaceDir, sessionDir, homeDir, storeDir, appDataDir },
    sessionId,
    snapshotSha256: snapshot.manifestSha256,
    behaviour: {
      modelRequests: measure.requests.dispatched,
      agentTurns: 1,
      toolCalls: readings.length,
      compressions: compression.compressions,
      originalBytes: compression.originalBytes,
      compressedBytes: compression.compressedBytes,
      restoreCalls: 0,
      durationMs: 0,
    },
  };
}

/**
 * Runs the offline experiment.
 *
 * @param {object} options
 * @param {string} options.root the unique artifact root
 * @param {object} [options.plan] the preregistered plan
 * @param {object} [options.scenario] the deterministic failure scenario
 * @returns {Promise<object>} the result
 */
export async function runOfflineExperiment({
  root,
  plan = buildPlan({ repetitions: 2 }),
  scenario = { kind: 'normal' },
} = {}) {
  if (typeof root !== 'string' || root.length === 0) throw new TypeError('root required');
  if (scenario === null || typeof scenario !== 'object' || !R20_SCENARIOS.includes(scenario.kind)) {
    throw new TypeError('unknown scenario');
  }
  const targetIndex = scenario.cellIndex ?? 0;
  const scenarioArm = scenario.arm ?? SCENARIO_ARM;
  const maxRequestsPerArm = scenario.maxRequestsPerArm
    ?? plan.budget?.requestsPerArm
    ?? DEFAULT_REQUESTS_PER_ARM;
  await mkdir(root, { recursive: true });
  const eventFile = path.join(root, 'events.jsonl');
  const journal = new Journal(eventFile);
  await journal.write('experiment-start', {
    planDigest: plan.digest,
    scenario: scenario.kind,
    mock: true,
    liveOmp: false,
  });

  const routeState = createRouteState();
  const route = await startScriptedRoute({ scenario: scenario.kind, state: routeState });
  const ledgerDirectory = path.join(root, 'ledger');
  const cells = [];
  let integrityFailure = null;
  try {
    for (const planned of plan.cells) {
      const cell = {
        index: planned.index,
        taskId: planned.taskId,
        repetition: planned.repetition,
        order: [...planned.order],
        arms: {},
      };
      // The **cache of the provider** starts cold for every cell: the
      // prefix the first arm warms is the one the second arm meets, and
      // the next cell starts over. That is the order effect the protocol
      // balances and measures.
      route.state.prefixes.clear();
      const scenarioHere = planned.index === targetIndex ? scenario : { kind: 'normal' };
      for (const arm of cell.order) {
        const armScenario = scenarioHere.kind === 'normal'
          ? 'normal'
          : (arm === scenarioArm ? scenarioHere.kind : 'normal');
        const record = await runArm({
          cell,
          arm,
          root,
          journal,
          route,
          ledgerDirectory,
          scenario: armScenario,
          maxRequestsPerArm,
          seed: plan.seed,
        });
        cell.arms[arm] = {
          ...record.measure,
          status: record.status,
          quality: record.quality,
          behaviour: record.behaviour,
          attempts: record.attempts,
          files: record.files,
          sessionId: record.sessionId,
          snapshotSha256: record.snapshotSha256,
        };
      }
      cells.push(cell);
      await journal.write('cell-close', { cell: cell.index, taskId: cell.taskId, repetition: cell.repetition });
    }
  } catch (error) {
    integrityFailure = { code: 'MCO_R20_HARNESS_INTEGRITY_FAILURE', message: error.message };
    await journal.write('integrity-failure', { code: integrityFailure.code });
  } finally {
    await route.close();
  }

  const analysis = integrityFailure === null
    ? aggregateEffects({ cells, plan, resamples: 200, seed: plan.seed })
    : { estimate: null, interval: null, complete: false, canClaimBenefit: false, integrityFailure };
  const ledgerAttempts = canonicalAttempts(await readLedgerPermits(ledgerDirectory));
  const dispatchedPermits = ledgerAttempts.filter((attempt) => attempt.dispatched === true).length;
  const mockReceived = routeState.requests.length;
  const reconciliation = {
    ledgerPermits: ledgerAttempts.length,
    ledgerDispatched: dispatchedPermits,
    mockReceived,
    balanced: dispatchedPermits === mockReceived,
    duplicateBodies: routeState.requests.filter((entry) => entry.duplicateBody === true).length,
    duplicateResponses: routeState.requests.filter((entry) => entry.duplicateResponseBody === true).length,
  };
  await journal.write('experiment-close', { reconciliation });
  const eventRecords = await readJournal(eventFile);

  return {
    plan,
    cells,
    analysis,
    events: eventRecords,
    eventFile,
    observations: {
      routeRequests: routeState.requests,
      reconciliation,
      cells: cells.map((cell) => ({
        taskId: cell.taskId,
        repetition: cell.repetition,
        order: cell.order,
        bounds: boundsOfCell(cell),
        arms: Object.fromEntries(Object.entries(cell.arms).map(([name, arm]) => [name, {
          status: arm.status,
          quality: arm.quality.status,
          requests: arm.requests,
          tokens: arm.tokens,
        }])),
      })),
    },
    limitations: [
      'the route is a deterministic local mock: no provider, no live OMP and no real effectiveness evidence',
      'the scripted patch and the scripted answer are mock evidence; they exercise the real quality checkers, not an agent',
      'compression and restore are observed at the hook seam only; full OMP integration is not proven',
      'a receipt at the mock is evidence of a local request only; no gateway or upstream receipt is claimed',
    ],
    reconciliation,
  };
}

async function readLedgerPermits(directory) {
  const permitsDirectory = path.join(directory, 'permits');
  let names = [];
  try {
    names = (await readdir(permitsDirectory)).sort();
  } catch {
    return [];
  }
  const records = [];
  for (const name of names) {
    try {
      records.push(JSON.parse(await readFile(path.join(permitsDirectory, name), 'utf8')));
    } catch {
      records.push({ index: -1, outcome: 'unreadable', dispatched: null, usage: null });
    }
  }
  return records;
}

export async function createOfflineRoot(prefix = 'mco-r20-offline-') {
  return mkdtemp(path.join(tmpdir(), prefix));
}

export async function removeOfflineRoot(root) {
  await rm(root, { recursive: true, force: true });
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg.startsWith('--') || arg.includes('http'))) {
    throw new Error('offline harness only; live or unknown options are refused');
  }
  const root = args[0] ?? await createOfflineRoot();
  const result = await runOfflineExperiment({ root });
  process.stdout.write(`${JSON.stringify({
    root,
    cells: result.cells.length,
    balanced: result.reconciliation.balanced,
  }, null, 2)}\n`);
}
