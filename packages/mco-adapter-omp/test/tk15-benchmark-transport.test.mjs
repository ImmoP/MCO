/**
 * TK-14 / R15 — the **MCO-owned benchmark transport**.
 *
 * The transport is the piece which makes the egress control of the
 * autonomous benchmark **complete**: it owns the socket, and every
 * request passes the persistent ledger before the socket is created.
 *
 * These tests pin down the properties the control depends on:
 *
 * - the permit is taken **immediately before** the socket;
 * - a request without a permit never opens a socket;
 * - an aborted request **keeps** its slot;
 * - a failure keeps its slot and reports the failure;
 * - only the loopback route is allowed;
 * - the usage of the answer travels with the events.
 *
 * The suite runs **without a host and without a real provider**: the
 * local mock only plays the route, and the transport refuses every
 * route which is not on the loopback interface.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R15_API_NAME,
  TRANSPORT_CODES,
  TRANSPORT_OUTCOMES,
  createBenchmarkTransport,
  isLoopbackRoute,
} from '../src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from '../../../scripts/tk14-egress-budget.mjs';

/**
 * The **local route mock**.
 *
 * @param {object} [options]
 * @param {number} [options.status] the HTTP status it answers with
 * @param {number} [options.delayMs] the delay before the answer
 * @returns {Promise<object>} the mock
 */
async function startRouteMock({ status = 200, delayMs = 0 } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      requests.push(raw);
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
          model: 'mco-r15-model',
          choices: [{
            index: 0,
            message: { role: 'assistant', content: 'the answer' },
            finish_reason: 'stop',
          }],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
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
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **ledger** of a test.
 *
 * @param {string} directory the directory of the ledger
 * @param {number} maxRequests the limit
 * @returns {Promise<PersistentEgressBudget>} the ledger
 */
async function openLedger(directory, maxRequests) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: directory,
    maxRequests,
    e3Approval: 'tk14-r15-test',
    humanE3Approved: true,
    label: 'mco-r15-test',
  });
  const opened = await ledger.open();
  assert.equal(opened.ok, true, 'the ledger opens');
  return ledger;
}

/**
 * The **context** of the host.
 *
 * @param {object} [options]
 * @returns {object} the context
 */
function providerContext({ tools = true } = {}) {
  return {
    systemPrompt: 'a system prompt',
    messages: [{ role: 'user', content: 'a question' }],
    ...(tools ? { tools: [{ type: 'function', function: { name: 'bash' } }] } : {}),
  };
}

/**
 * The **options** of the host.
 *
 * @param {object} [options]
 * @returns {object} the options
 */
function callOptions({ signal, compaction = false } = {}) {
  return { signal, ...(compaction ? { codexCompaction: true } : {}) };
}

/**
 * The **events** of one transport call.
 *
 * @param {object} owned the transport
 * @param {object} [options]
 * @returns {Promise<object[]>} the events
 */
async function collect(owned, { context = providerContext(), options = callOptions() } = {}) {
  const events = [];
  for await (const event of owned.transport({ id: 'mco-r15-model', api: R15_API_NAME }, context, options)) {
    events.push(event);
  }
  return events;
}

test('TK-14-R15: the api name of the transport is not a reserved built-in name', () => {
  assert.equal(typeof R15_API_NAME, 'string');
  assert.ok(R15_API_NAME.length > 0);
  assert.ok(
    !['openai-completions', 'openai-responses', 'anthropic-messages', 'google-generative-ai']
      .includes(R15_API_NAME),
    'the api name of the benchmark is its own',
  );
});

test('TK-14-R15: the loopback guard accepts the loopback and refuses everything else', () => {
  assert.equal(isLoopbackRoute('http://127.0.0.1:8080/v1'), true);
  assert.equal(isLoopbackRoute('https://api.minimax.example/v1'), false);
  assert.equal(isLoopbackRoute('http://10.0.0.5/v1'), false);
  assert.equal(isLoopbackRoute('not a url'), false);
});

test('TK-14-R15: a request without a permit never opens a socket', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 1);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    await collect(owned);
    const before = mock.requests.length;
    const events = await collect(owned);
    assert.equal(mock.requests.length, before, 'the second request did not reach the mock');
    const error = events.find((event) => event.type === 'error');
    assert.ok(error, 'the refused request answers with an error event');
    assert.equal(error.error.errorCode, 'MCO_R11_EGRESS_LIMIT_REACHED');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: the permit is taken before the socket and the usage travels with the answer', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const events = await collect(owned);
    assert.equal(mock.requests.length, 1, 'the mock served exactly one request');
    const done = events.find((event) => event.type === 'done');
    assert.ok(done, 'the transport finishes with a done event');
    assert.equal(done.message.usage.input, 10);
    assert.equal(done.message.usage.output, 2);
    assert.equal(done.message.usage.totalTokens, 12);
    const text = events.find((event) => event.type === 'text_delta');
    assert.ok(text, 'the answer arrives as a text delta');
    assert.equal(text.delta, 'the answer');
    const report = await ledger.report();
    assert.equal(report.requests, 1, 'the ledger counted the request');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: an aborted request keeps its slot', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const controller = new AbortController();
    controller.abort();
    await collect(owned, { options: callOptions({ signal: controller.signal }) });
    const report = await ledger.report();
    assert.equal(report.requests, 1, 'the aborted request kept its slot');
    assert.equal(owned.state.attempts[0].outcome, TRANSPORT_OUTCOMES.ABORTED);
    assert.equal(mock.requests.length, 0, 'the aborted request never left the machine');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: a failing route keeps its slot and reports the failure', async () => {
  const mock = await startRouteMock({ status: 500 });
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const events = await collect(owned);
    const error = events.find((event) => event.type === 'error');
    assert.ok(error, 'the failure answers with an error event');
    assert.equal(error.error.errorCode, TRANSPORT_CODES.REQUEST_FAILED);
    const report = await ledger.report();
    assert.equal(report.requests, 1, 'the failed request kept its slot');
    assert.equal(owned.state.attempts[0].outcome, TRANSPORT_OUTCOMES.HTTP_ERROR);
    assert.equal(owned.state.attempts[0].status, 500);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: every terminal event carries the complete assistant message the host reads', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const events = await collect(owned);
    const terminal = events.filter((event) => event.type === 'done' || event.type === 'error');
    assert.equal(terminal.length, 1, 'the request ends with exactly one terminal event');
    const message = terminal[0].type === 'done' ? terminal[0].message : terminal[0].error;
    assert.equal(message.role, 'assistant');
    assert.ok(Array.isArray(message.content), 'the content is an array');
    assert.equal(message.api, R15_API_NAME);
    assert.equal(message.provider, 'mco-r15');
    assert.equal(message.model, 'mco-r15-model');
    assert.equal(typeof message.usage.input, 'number');
    assert.equal(typeof message.usage.output, 'number');
    assert.equal(typeof message.usage.cacheRead, 'number');
    assert.equal(typeof message.usage.cacheWrite, 'number');
    assert.equal(typeof message.usage.totalTokens, 'number');
    // The host reads `usage.cost.total` of the final message. A missing
    // `cost` makes the host die with a TypeError instead of reporting
    // the refusal.
    assert.equal(typeof message.usage.cost.total, 'number', 'the cost is structurally present');
    assert.equal(typeof message.timestamp, 'number');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: a refusal carries the complete assistant message the host reads', async () => {
  const mock = await startRouteMock({ status: 500 });
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const events = await collect(owned);
    const error = events.find((event) => event.type === 'error');
    assert.ok(error, 'the failure answers with an error event');
    assert.equal(error.error.errorCode, TRANSPORT_CODES.REQUEST_FAILED);
    assert.equal(error.error.role, 'assistant');
    assert.ok(Array.isArray(error.error.content));
    assert.equal(error.error.stopReason, 'error');
    assert.equal(typeof error.error.usage.cost.total, 'number', 'the cost is structurally present');
    assert.match(error.error.errorMessage, /MCO_R15_TRANSPORT_REQUEST_FAILED/);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: the host throwing into the stream after the answer counts the request once', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const generator = owned.transport(
      { id: 'mco-r15-model', api: R15_API_NAME }, providerContext(), callOptions(),
    );
    const events = [];
    for (;;) {
      const next = await generator.next();
      if (next.done === true) break;
      events.push(next.value.type);
      if (next.value.type === 'done') {
        await assert.rejects(
          generator.throw(new Error('the consumer refuses the final message')),
          /the consumer refuses the final message/,
        );
        break;
      }
    }
    assert.equal(
      events.filter((type) => type === 'done' || type === 'error').length,
      1,
      'the request ends with exactly one terminal event',
    );
    assert.equal(owned.state.attempts.length, 1, 'the attempt is recorded once');
    assert.equal(owned.state.attempts[0].outcome, TRANSPORT_OUTCOMES.OK);
    assert.equal(
      owned.state.attempts.reduce((sum, attempt) => sum + (attempt.usage?.totalTokens ?? 0), 0),
      12,
      'the usage is counted once',
    );
    const report = await ledger.report();
    assert.equal(report.requests, 1, 'the ledger counted the request once');
    assert.equal(report.outstanding, 0);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: the transport refuses a route which is not on the loopback interface', async () => {
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger,
      route: 'https://api.minimax.example/v1/chat/completions',
      modelId: 'mco-r15-model',
      providerName: 'mco-r15',
    });
    const events = await collect(owned);
    const error = events.find((event) => event.type === 'error');
    assert.ok(error, 'the foreign route answers with an error event');
    assert.equal(error.error.errorCode, TRANSPORT_CODES.NON_LOOPBACK_ROUTE);
    const report = await ledger.report();
    assert.equal(report.requests, 0, 'the refused route never spent a permit');
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('TK-14-R15: the compaction of the host passes the same ledger', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    await collect(owned, {
      context: providerContext({ tools: false }),
      options: callOptions({ compaction: true }),
    });
    const attempt = owned.state.attempts[0];
    assert.ok(attempt, 'the compaction was recorded');
    assert.equal(attempt.purpose, 'compaction');
    assert.equal(attempt.compaction, true);
    const report = await ledger.report();
    assert.equal(report.requests, 1, 'the compaction spent a permit');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: parallel requests cannot exceed the limit', async () => {
  const mock = await startRouteMock({ delayMs: 5 });
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 3);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const calls = Array.from({ length: 8 }, () => collect(owned));
    const settled = await Promise.all(calls);
    const errors = settled.flat().filter((event) => event.type === 'error').length;
    assert.equal(mock.requests.length, 3, 'the mock served exactly three requests');
    assert.equal(errors, 5, 'the other five calls were refused');
    const report = await ledger.report();
    assert.equal(report.requests, 3, 'the ledger counted three requests');
    assert.equal(report.remaining, 0);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: the request body carries the conversation of the host', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    await collect(owned);
    const body = JSON.parse(mock.requests[0]);
    assert.equal(body.model, 'mco-r15-model');
    assert.equal(body.messages.length, 1);
    assert.equal(body.messages[0].role, 'user');
    // The tools travel in the **wire** shape. The host's internal tool
    // objects carry the runner, the session and the registration of
    // the tool; those are not part of the wire shape and would put
    // the whole internal state of the tool into every request.
    assert.equal(body.tools.length, 1, 'the tools of the host travel with the request');
    assert.equal(body.tools[0].type, 'function');
    assert.equal(body.tools[0].function.name, 'bash');
    assert.equal(body.tools[0].function.runner, undefined, 'the internal fields are stripped');
    assert.equal(body.stream, false);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: the internal fields of a tool never reach the wire', async () => {
  const mock = await startRouteMock();
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route: mock.route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    // The host's own tool objects carry the runner, the session and
    // the registration of the tool. They are not part of the wire
    // shape, and they are large: the internal state of the tool would
    // ride along in every request.
    const context = {
      systemPrompt: 'a system prompt',
      messages: [{ role: 'user', content: 'a question' }],
      tools: [{
        name: 'bash',
        description: 'run a command',
        parameters: { type: 'object', properties: { command: { type: 'string' } } },
        runner: { extensions: [{ path: 'somewhere' }] },
        session: { id: 'a session' },
        tool: { registeredTool: { definition: { name: 'bash' } } },
      }],
    };
    await collect(owned, { context });
    const body = JSON.parse(mock.requests[0]);
    assert.equal(body.tools.length, 1);
    assert.deepEqual(Object.keys(body.tools[0]), ['type', 'function']);
    assert.deepEqual(Object.keys(body.tools[0].function), ['name', 'description', 'parameters']);
    assert.equal(body.tools[0].function.runner, undefined);
    assert.equal(body.tools[0].function.session, undefined);
    assert.equal(body.tools[0].function.tool, undefined);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await mock.close();
  }
});

test('TK-14-R15: the transport reads the streamed shape of the route', async () => {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (delta, reason, usage) => `data: ${JSON.stringify({
        id: 'chatcmpl-mco-r15',
        object: 'chat.completion.chunk',
        created: 0,
        model: 'mco-r15-model',
        choices: [{ index: 0, delta, finish_reason: reason }],
        ...(usage === undefined ? {} : { usage }),
      })}\n\n`;
      res.write(chunk({
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'bash', arguments: '{"command":"echo hi"}' } }],
      }, null));
      res.write(chunk({}, 'stop', { prompt_tokens: 30, completion_tokens: 8, total_tokens: 38 }));
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const route = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const events = await collect(owned);
    const done = events.find((event) => event.type === 'done');
    assert.ok(done, 'the streamed answer finishes with a done event');
    assert.equal(done.message.usage.input, 30, 'the usage of the last chunk is the usage of the answer');
    assert.equal(done.message.usage.output, 8);
    assert.equal(done.message.usage.totalTokens, 38);
    const call = events.find((event) => event.type === 'toolcall_delta');
    assert.ok(call, 'the tool call of the stream arrives');
    assert.equal(call.delta.name, 'bash');
    assert.deepEqual(call.delta.arguments, { command: 'echo hi' });
  } finally {
    await rm(parent, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});

test('TK-14-R15: the arguments of a tool call travel as an object, not as a JSON string', async () => {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-mco-r15',
        object: 'chat.completion',
        created: 0,
        model: 'mco-r15-model',
        choices: [{
          index: 0,
          message: {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call_1',
              type: 'function',
              function: { name: 'bash', arguments: '{"command":"echo hi"}' },
            }],
          },
          finish_reason: 'tool_calls',
        }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const route = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
  const parent = await mkdtemp(path.join(tmpdir(), 'r15-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'), 5);
    const owned = createBenchmarkTransport({
      ledger, route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const events = await collect(owned);
    const call = events.find((event) => event.type === 'toolcall_delta');
    assert.ok(call, 'the tool call arrives');
    // The host hands the block to the tool's own validation, so the
    // arguments have to be an **object**. A JSON string would reach
    // the tool as a string and the tool would report a missing
    // argument — which is what made the agent loop.
    assert.equal(typeof call.delta.arguments, 'object');
    assert.deepEqual(call.delta.arguments, { command: 'echo hi' });
    const end = events.find((event) => event.type === 'toolcall_end');
    assert.ok(end, 'the tool call finishes');
    assert.deepEqual(end.toolCall.arguments, { command: 'echo hi' });
    assert.equal(end.toolCall.id, 'call_1');
    assert.equal(end.toolCall.name, 'bash');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await new Promise((resolve) => server.close(resolve));
  }
});
