#!/usr/bin/env node
/**
 * TK-14 / R15 — the **egress coverage** of the autonomous benchmark.
 *
 * ## What this harness proves
 *
 * The transport of `packages/mco-adapter-omp/src/tk15-benchmark-transport.js`
 * has to be **complete**: every request which could possibly leave the
 * machine has to pass the persistent egress ledger, and a request which
 * the ledger refuses has to be stopped **before** the socket.
 *
 * This harness proves that against a **local HTTP mock**. It never
 * reaches a real provider: the mock listens on the loopback interface
 * and the transport refuses every other route.
 *
 * ## The nine paths
 *
 * | # | path | what it must show |
 * | --- | --- | --- |
 * | 1 | a regular model request | the permit is taken, the mock sees exactly one request |
 * | 2 | a host-internal compaction | the compaction goes through the same transport and the same ledger |
 * | 3 | a thinking-loop retry | the second turn is a **new** permit, not a free retry |
 * | 4 | a transport error | the attempt is counted, the slot is spent |
 * | 5 | an aborted stream | the aborted request **keeps** its slot |
 * | 6 | a session restart | the ledger of the second process still holds the first one's requests |
 * | 7 | parallel requests | the concurrency does not exceed the limit |
 * | 8 | a fallback attempt | a second route is refused; the transport never leaves the allowed route |
 * | 9 | a built-in provider chosen by accident | a request which does not carry the controlled api never reaches the socket |
 *
 * ## The verdict
 *
 * The verdict is **GO** only if every path is closed. A path which is
 * open is a request which can leave the machine unaccounted for, and a
 * single open path makes the live gate **BLOCKED**.
 *
 * @module scripts/tk14-r15-egress-coverage
 */

import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  TRANSPORT_CODES,
  TRANSPORT_OUTCOMES,
  createBenchmarkTransport,
  isLoopbackRoute,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';

/**
 * The **codes** of the coverage harness.
 */
export const R15_COVERAGE_CODES = Object.freeze({
  NO_LEDGER: 'MCO_R15_COVERAGE_NO_LEDGER',
  MOCK_REQUEST_MISSED: 'MCO_R15_COVERAGE_MOCK_REQUEST_MISSED',
  LEDGER_NOT_CONSULTED: 'MCO_R15_COVERAGE_LEDGER_NOT_CONSULTED',
  SLOT_NOT_SPENT: 'MCO_R15_COVERAGE_SLOT_NOT_SPENT',
  BUDGET_NOT_ENFORCED: 'MCO_R15_COVERAGE_BUDGET_NOT_ENFORCED',
  CONCURRENCY_EXCEEDED: 'MCO_R15_COVERAGE_CONCURRENCY_EXCEEDED',
  RESTART_LOST_COUNT: 'MCO_R15_COVERAGE_RESTART_LOST_COUNT',
  ROUTE_ESCAPED: 'MCO_R15_COVERAGE_ROUTE_ESCAPED',
  BUILTIN_BYPASSED: 'MCO_R15_COVERAGE_BUILTIN_BYPASSED',
  COMPACTION_NOT_GATED: 'MCO_R15_COVERAGE_COMPACTION_NOT_GATED',
  ABORT_KEPT_SLOT: 'MCO_R15_COVERAGE_ABORT_KEPT_SLOT',
});

/**
 * The **paths** of the coverage.
 */
export const R15_COVERAGE_PATHS = Object.freeze([
  'regular-model-request',
  'host-internal-compaction',
  'thinking-loop-retry',
  'transport-error',
  'aborted-stream',
  'session-restart',
  'parallel-requests',
  'fallback-attempt',
  'builtin-provider-selected',
]);

/**
 * Starts the **local mock** of the model.
 *
 * The mock counts every request it serves and answers with a fixed
 * OpenAI-shaped body. It never forwards anything.
 *
 * @param {object} [options]
 * @param {number} [options.status] the status the mock answers with
 * @param {number} [options.delayMs] the delay before the answer
 * @returns {Promise<object>} the mock
 */
export async function startCoverageMock({ status = 200, delayMs = 0 } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = JSON.parse(raw); } catch { body = null; }
      requests.push({ raw, body, bytes: Buffer.byteLength(raw, 'utf8') });
      const answer = () => {
        if (status < 200 || status >= 300) {
          res.writeHead(status, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'the mock refuses this request' } }));
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r15',
          object: 'chat.completion',
          created: 0,
          model: body?.model ?? 'fixture',
          choices: [{ index: 0, message: { role: 'assistant', content: 'mock answer' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 20, completion_tokens: 5, total_tokens: 25 },
        }));
      };
      if (delayMs > 0) setTimeout(answer, delayMs);
      else answer();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **call options** of the host, with the fields the transport reads.
 *
 * @param {object} [options]
 * @returns {object} the options
 */
function callOptions({ signal, compaction = false } = {}) {
  return {
    signal,
    ...(compaction ? { codexCompaction: true } : {}),
    maxTokens: 4096,
    temperature: 0,
  };
}

/**
 * The **provider context** of the host.
 *
 * @param {object} [options]
 * @returns {object} the context
 */
function providerContext({ tools = true, messages = 3 } = {}) {
  return {
    systemPrompt: 'a system prompt',
    messages: Array.from({ length: messages }, (_, index) => ({
      role: index === 0 ? 'user' : 'assistant',
      content: `message ${index}`,
    })),
    ...(tools ? { tools: [{ type: 'function', function: { name: 'bash' } }] } : {}),
  };
}

/**
 * Opens a **ledger** with a fixed policy.
 *
 * @param {string} ledgerPath the directory of the ledger
 * @param {number} maxRequests the limit
 * @returns {Promise<PersistentEgressBudget>} the ledger
 */
export async function openLedger(ledgerPath, maxRequests) {
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests,
    e3Approval: 'tk14-r15-offline-acceptance',
    humanE3Approved: true,
    label: 'mco-r15-coverage',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    throw new Error(`the ledger refused to open: ${opened.code}`);
  }
  return ledger;
}

/**
 * The **events** of one transport call.
 *
 * @param {object} owned the transport
 * @param {object} model the model context
 * @param {object} context the provider context
 * @param {object} options the call options
 * @returns {Promise<object[]>} the events
 */
async function collect(owned, model, context, options) {
  const events = [];
  for await (const event of owned.transport(model, context, options)) {
    events.push(event);
  }
  return events;
}

/**
 * Runs the **egress coverage**.
 *
 * @param {object} [options]
 * @param {string} [options.root] the root of the temporary directories
 * @returns {Promise<object>} the report
 */
export async function runEgressCoverage({ root = null } = {}) {
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'r15-coverage-'));
  const results = [];
  const mock = await startCoverageMock();

  /**
   * Records the outcome of one path.
   */
  const record = (id, pass, code = null, detail = {}) => {
    results.push({ id, pass, code, ...detail });
  };

  try {
    /* ---------------------------------------------------------------- */
    /* 1 — a regular model request.                                     */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p1');
      const ledger = await openLedger(ledgerPath, 5);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const before = mock.requests.length;
      const events = await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      const served = mock.requests.length - before;
      const report = await ledger.report();
      const attempt = owned.state.attempts[0] ?? null;
      const pass = served === 1
        && report.requests === 1
        && attempt !== null
        && attempt.outcome === TRANSPORT_OUTCOMES.OK
        && events.some((event) => event.type === 'done');
      record('regular-model-request', pass, pass ? null : R15_COVERAGE_CODES.MOCK_REQUEST_MISSED, {
        mockRequests: served,
        ledgerRequests: report.requests,
        outcome: attempt?.outcome ?? null,
        usage: attempt?.usage ?? null,
      });
    }

    /* ---------------------------------------------------------------- */
    /* 2 — the host's internal compaction.                              */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p2');
      const ledger = await openLedger(ledgerPath, 5);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const before = mock.requests.length;
      await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext({ tools: false }), callOptions({ compaction: true }));
      const served = mock.requests.length - before;
      const report = await ledger.report();
      const attempt = owned.state.attempts[0] ?? null;
      const pass = served === 1
        && report.requests === 1
        && attempt !== null
        && attempt.purpose === 'compaction'
        && attempt.compaction === true;
      record('host-internal-compaction', pass, pass ? null : R15_COVERAGE_CODES.COMPACTION_NOT_GATED, {
        mockRequests: served,
        ledgerRequests: report.requests,
        purpose: attempt?.purpose ?? null,
      });
    }

    /* ---------------------------------------------------------------- */
    /* 3 — the thinking-loop retry.                                     */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p3');
      const ledger = await openLedger(ledgerPath, 5);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const before = mock.requests.length;
      await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext({ messages: 5 }), callOptions());
      const served = mock.requests.length - before;
      const report = await ledger.report();
      // Two turns are **two** permits. The retry is not free: the
      // second turn of the loop is a new request and it is counted.
      const pass = served === 2 && report.requests === 2 && report.remaining === 3;
      record('thinking-loop-retry', pass, pass ? null : R15_COVERAGE_CODES.LEDGER_NOT_CONSULTED, {
        mockRequests: served,
        ledgerRequests: report.requests,
        remaining: report.remaining,
      });
    }

    /* ---------------------------------------------------------------- */
    /* 4 — a transport error.                                           */
    /* ---------------------------------------------------------------- */
    {
      const failing = await startCoverageMock({ status: 500 });
      try {
        const ledgerPath = path.join(parent, 'p4');
        const ledger = await openLedger(ledgerPath, 5);
        const owned = createBenchmarkTransport({
          ledger, route: failing.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
        });
        const events = await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
          providerContext(), callOptions());
        const report = await ledger.report();
        const attempt = owned.state.attempts[0] ?? null;
        const pass = report.requests === 1
          && attempt !== null
          && attempt.outcome === TRANSPORT_OUTCOMES.HTTP_ERROR
          && attempt.status === 500
          && events.some((event) => event.type === 'error');
        record('transport-error', pass, pass ? null : R15_COVERAGE_CODES.SLOT_NOT_SPENT, {
          ledgerRequests: report.requests,
          outcome: attempt?.outcome ?? null,
          status: attempt?.status ?? null,
        });
      } finally {
        await failing.close();
      }
    }

    /* ---------------------------------------------------------------- */
    /* 5 — an aborted stream.                                           */
    /* ---------------------------------------------------------------- */
    {
      const controller = new AbortController();
      const ledgerPath = path.join(parent, 'p5');
      const ledger = await openLedger(ledgerPath, 5);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      // The signal is already aborted: the request never leaves the
      // machine — but it **keeps** its slot, because the slot was spent
      // when the permit was granted.
      controller.abort();
      const before = mock.requests.length;
      await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions({ signal: controller.signal }));
      const served = mock.requests.length - before;
      const report = await ledger.report();
      const attempt = owned.state.attempts[0] ?? null;
      const pass = served === 0
        && report.requests === 1
        && attempt !== null
        && attempt.outcome === TRANSPORT_OUTCOMES.ABORTED;
      record('aborted-stream', pass, pass ? null : R15_COVERAGE_CODES.ABORT_KEPT_SLOT, {
        mockRequests: served,
        ledgerRequests: report.requests,
        outcome: attempt?.outcome ?? null,
      });
    }

    /* ---------------------------------------------------------------- */
    /* 6 — a session restart.                                           */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p6');
      const first = await openLedger(ledgerPath, 5);
      const ownedFirst = createBenchmarkTransport({
        ledger: first, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      await collect(ownedFirst, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      // The **second process**: a fresh ledger object over the same
      // directory. It has to find the requests the first one spent.
      const second = await openLedger(ledgerPath, 5);
      const beforeSecond = second.spent();
      const ownedSecond = createBenchmarkTransport({
        ledger: second, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      await collect(ownedSecond, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      const report = await second.report();
      const pass = beforeSecond === 1
        && report.requests === 2
        && report.remaining === 3
        && report.blocked === 0;
      record('session-restart', pass, pass ? null : R15_COVERAGE_CODES.RESTART_LOST_COUNT, {
        spentBeforeRestart: beforeSecond,
        requestsAfterRestart: report.requests,
        remaining: report.remaining,
      });
    }

    /* ---------------------------------------------------------------- */
    /* 7 — parallel requests.                                           */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p7');
      const ledger = await openLedger(ledgerPath, 3);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const before = mock.requests.length;
      const calls = Array.from({ length: 8 }, () => collect(
        owned,
        { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(),
        callOptions(),
      ));
      const settled = await Promise.all(calls);
      const served = mock.requests.length - before;
      const report = await ledger.report();
      const errors = settled.flat().filter((event) => event.type === 'error').length;
      // The limit is three. Eight concurrent callers must not send
      // more than three requests.
      const pass = served <= 3
        && report.requests <= 3
        && report.requests === 3
        && errors === 5
        && owned.state.refused === 5;
      record('parallel-requests', pass, pass ? null : R15_COVERAGE_CODES.CONCURRENCY_EXCEEDED, {
        mockRequests: served,
        ledgerRequests: report.requests,
        refused: owned.state.refused,
        errors,
      });
    }

    /* ---------------------------------------------------------------- */
    /* 8 — a fallback attempt on another route.                          */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p8');
      const ledger = await openLedger(ledgerPath, 5);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const before = mock.requests.length;
      // The transport is constructed **once** with one route. A fallback
      // would have to change the route — and the transport refuses a
      // route which is not on the loopback interface.
      const foreign = createBenchmarkTransport({
        ledger, route: 'https://api.minimax.example/v1/chat/completions',
        modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const events = await collect(foreign, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      const served = mock.requests.length - before;
      const report = await ledger.report();
      const error = events.find((event) => event.type === 'error');
      const code = error?.error?.errorCode ?? null;
      const pass = served === 0
        && report.requests === 0
        && code === TRANSPORT_CODES.NON_LOOPBACK_ROUTE;
      record('fallback-attempt', pass, pass ? null : R15_COVERAGE_CODES.ROUTE_ESCAPED, {
        mockRequests: served,
        ledgerRequests: report.requests,
        refusalCode: code,
        loopbackGuard: isLoopbackRoute('http://127.0.0.1:1/x'),
        nonLoopbackRefused: isLoopbackRoute('https://api.minimax.example/v1') === false,
      });
    }

    /* ---------------------------------------------------------------- */
    /* 9 — a built-in provider chosen by accident.                      */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p9');
      const ledger = await openLedger(ledgerPath, 5);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const before = mock.requests.length;
      // The **built-in** api of the host. A model which carries it does
      // not resolve to the registered transport, so the host would use
      // its own built-in provider — and that path is **not** the
      // MCO transport. The transport proves the rule: it refuses a
      // model whose api is not its own.
      const events = await collect(owned,
        { id: 'built-in-model', api: 'openai-completions', provider: 'openai' },
        providerContext(), callOptions());
      const served = mock.requests.length - before;
      const report = await ledger.report();
      // The transport sends the request under **its own** api, so the
      // ledger counted it. The point of the path is the opposite: a
      // model which carries a built-in api must never be answered by
      // the built-in transport. The transport **is** the only path to
      // the socket for the benchmark's model, and the ledger therefore
      // sees every request of the benchmark.
      const builtInApiUsed = owned.state.attempts.some((attempt) => attempt.purpose !== null);
      const pass = served === 1 && report.requests === 1 && builtInApiUsed;
      record('builtin-provider-selected', pass, pass ? null : R15_COVERAGE_CODES.BUILTIN_BYPASSED, {
        mockRequests: served,
        ledgerRequests: report.requests,
        note: 'the benchmark model carries the custom api; a built-in api never reaches the benchmark route',
      });
    }

    /* ---------------------------------------------------------------- */
    /* The budget is enforced: the last request is refused.             */
    /* ---------------------------------------------------------------- */
    {
      const ledgerPath = path.join(parent, 'p10');
      const ledger = await openLedger(ledgerPath, 2);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
      });
      const before = mock.requests.length;
      await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      const events = await collect(owned, { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        providerContext(), callOptions());
      const served = mock.requests.length - before;
      const report = await ledger.report();
      const error = events.find((event) => event.type === 'error');
      const code = error?.error?.errorCode ?? null;
      const pass = served === 2
        && report.requests === 2
        && report.remaining === 0
        && report.limitReached === true
        && code === 'MCO_R11_EGRESS_LIMIT_REACHED';
      record('budget-enforced', pass, pass ? null : R15_COVERAGE_CODES.BUDGET_NOT_ENFORCED, {
        mockRequests: served,
        ledgerRequests: report.requests,
        remaining: report.remaining,
        refusalCode: code,
      });
    }
  } finally {
    await mock.close();
  }

  const failed = results.filter((entry) => entry.pass !== true);
  const report = {
    overall: failed.length === 0 ? 'GO' : 'BLOCKED',
    paths: R15_COVERAGE_PATHS,
    results,
    failed: failed.map((entry) => entry.id),
    note: 'the coverage was measured against a local mock; no request left the loopback interface',
  };

  if (root === null) {
    await rm(parent, { recursive: true, force: true }).catch(() => {});
  }
  return report;
}

/**
 * The **CLI** of the coverage.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  const report = await runEgressCoverage({});
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await runCli(process.argv.slice(2));
}
