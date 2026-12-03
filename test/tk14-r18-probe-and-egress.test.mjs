/**
 * TK-14 / R18 — the **thinking capability probe** and the **egress
 * accounting** of the autonomous benchmark.
 *
 * Two properties are pinned down here, because both decide whether the
 * benchmark measures what it claims to measure:
 *
 * 1. **The capability probe.** Since OMP 18.21.0 the host probes the
 *    thinking capability of a model whose declaration says nothing about
 *    reasoning — seven requests without a tool palette, per model with
 *    a cold cache. A model which declares its capability is not probed.
 *    The declaration has to be **true**: the local script mocks do not
 *    reason, and the pinned live route does (OMP's own catalog declares
 *    `minimax-m3` with `reasoning: true`).
 *
 * 2. **The abandonment.** The host can stop consuming the stream while
 *    the transport waits for its permit. The permit was taken, so the
 *    slot is spent; but the request never left the machine, and the
 *    ledger has to say so. A permit which stays `reserved` can no
 *    longer be compared with the count of the provider.
 *
 * The probe tests run the **qualified** host in a fresh agent home
 * against a local mock and skip when that host is not on the machine.
 * The abandonment tests run the transport alone — no host, no provider.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R15_API_NAME,
  TRANSPORT_OUTCOMES,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';
import {
  PINNED_LIVE_MODEL,
  REASONING_CAPABILITY,
  reasoningCapabilityOf,
  reasoningDeclaration,
} from '../scripts/tk14-model-capability.mjs';
import { BENCHMARK_OMP_VERSION } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import {
  REPOSITORY_ROOT,
  versionedRuntimePath,
} from '../scripts/tk14-r17-runtime-guard.mjs';

const UPDATE_SUPPRESSION = path.resolve(
  REPOSITORY_ROOT, 'fixtures/tk14-r17-update-suppression.yml',
);

/**
 * The **route mock** of the probe tests: it answers every request with
 * a plain text and records whether the request declared a tool palette.
 *
 * @returns {Promise<object>} the mock
 */
async function startRouteMock() {
  const captures = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
      const tools = Array.isArray(body?.tools) ? body.tools : [];
      captures.push({ probe: tools.length === 0, effort: body?.reasoning_effort ?? null });
      const message = { role: 'assistant', content: tools.length === 0 ? '391' : 'DONE' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify({
        id: 'x', object: 'chat.completion.chunk', created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta: message, finish_reason: null }],
      }) + '\n\n');
      res.write('data: ' + JSON.stringify({
        id: 'x', object: 'chat.completion.chunk', created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    captures,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Runs the **qualified host** against the mock in a **fresh** agent home.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string} options.declaration the capability declaration of the model
 * @returns {Promise<object[]>} the captures of the mock
 */
async function runHostAgainstMock({ ompExe, declaration }) {
  const mock = await startRouteMock();
  const home = await mkdtemp(path.join(tmpdir(), 'mco-r18-home-'));
  try {
    await writeFile(path.join(home, 'models.yml'),
      'providers:\n  probe:\n    baseUrl: http://127.0.0.1:' + mock.port + '/v1\n'
      + '    api: openai-completions\n    auth: none\n'
      + '    models:\n      - id: fixture\n        name: Fixture\n'
      + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 4096\n'
      + declaration, 'utf8');
    await writeFile(path.join(home, 'config.yml'),
      'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');
    const child = spawn(ompExe, [
      '--no-extensions', '--no-title', '--no-skills',
      '--model=probe/fixture',
      '--approval-mode=yolo',
      '--max-time=60', '-p',
      'Answer with the single word DONE.',
    ], {
      cwd: home,
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: home,
        HOME: home,
        USERPROFILE: home,
        NO_COLOR: '1',
        PI_CONFIG_FILES: UPDATE_SUPPRESSION,
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve) => {
      child.stdout.on('data', () => undefined);
      child.stderr.on('data', () => undefined);
      child.on('close', resolve);
    });
    return mock.captures;
  } finally {
    await mock.close();
    await rm(home, { recursive: true, force: true });
  }
}

/**
 * Whether the **qualified host** is on this machine.
 *
 * @returns {Promise<boolean>} whether it is there
 */
async function qualifiedHostPresent() {
  const target = versionedRuntimePath(REPOSITORY_ROOT, BENCHMARK_OMP_VERSION);
  return readdir(path.dirname(target)).then(() => true).catch(() => false);
}

/**
 * The **ledger** of a test.
 *
 * @param {string} directory the directory of the ledger
 * @returns {Promise<PersistentEgressBudget>} the ledger
 */
async function openLedger(directory) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: directory,
    maxRequests: 5,
    e3Approval: 'tk14-r18-test',
    humanE3Approved: true,
    label: 'r18-test',
  });
  await ledger.open();
  return ledger;
}

/**
 * The **context** of the host.
 *
 * @returns {object} the context
 */
function providerContext() {
  return {
    systemPrompt: 'a system prompt',
    messages: [{ role: 'user', content: 'a question' }],
    tools: [{ type: 'function', function: { name: 'bash' } }],
  };
}

test('the capability of a model is declared, and the declaration is truthful', () => {
  // The **local script mocks** do not reason: they answer from a script
  // and report a usage without reasoning details.
  assert.equal(reasoningCapabilityOf('mco-r14/r14-bypass'), false);
  assert.equal(reasoningCapabilityOf('mco-r15/mco-r15-model'), false);
  assert.equal(reasoningDeclaration('mco-r15/mco-r15-model'), '        reasoning: false\n');

  // The **pinned live route** does reason: OMP's own catalog declares
  // `minimax-m3` with `reasoning: true`.
  assert.equal(reasoningCapabilityOf(PINNED_LIVE_MODEL), true);
  assert.equal(reasoningDeclaration(PINNED_LIVE_MODEL), '        reasoning: true\n');
  assert.deepEqual(Object.keys(REASONING_CAPABILITY), [PINNED_LIVE_MODEL]);
});

test('every mock harness declares the capability of its model', async () => {
  const harnesses = [
    'scripts/tk12-omp-host-integration.mjs',
    'scripts/tk12-omp-native-contracts.mjs',
    'scripts/tk12-omp-native-pilot.mjs',
    'scripts/tk12-omp-native-restore.mjs',
    'scripts/tk14-r14-autonomous.mjs',
    'scripts/tk14-r15-native-provider.mjs',
    'scripts/tk14-r3-offline-acceptance.mjs',
    'scripts/tk14-r4-offline-acceptance.mjs',
    'scripts/tk14-r8-controlled-comparability.mjs',
    'scripts/tk14-r8-native-multi-original.mjs',
    'scripts/tk11-omp-native-pilot.mjs',
    'scripts/tk14-r5-readiness-repro.mjs',
    'scripts/tk14-r6-tool-call-probe.mjs',
  ];
  for (const harness of harnesses) {
    const text = await readFile(path.join(REPOSITORY_ROOT, harness), 'utf8');
    assert.match(
      text,
      /reasoning: false|reasoningDeclaration\(/,
      `${harness} must declare the capability of its model`,
    );
  }
});

test('the host probes a model which declares nothing', async (t) => {
  if (!await qualifiedHostPresent()) {
    t.skip('the versioned copy of the qualified host is not present on this machine');
    return;
  }
  const captures = await runHostAgainstMock({
    ompExe: versionedRuntimePath(REPOSITORY_ROOT, BENCHMARK_OMP_VERSION),
    declaration: '',
  });
  const probes = captures.filter((capture) => capture.probe);
  assert.equal(probes.length, 7, 'the host probes every reasoning effort');
  // The host sends the probes **concurrently**. Their **arrival order**
  // at the mock is a property of the scheduler, not a promise of the
  // host — the R26 measured four different orders over twelve runs.
  // What the host **does** promise is that it probes each effort
  // **exactly once**: the count and the **set** are the invariant.
  assert.deepEqual(
    [...new Set(probes.map((capture) => capture.effort))].sort(),
    ['high', 'low', 'max', 'medium', 'minimal', 'xhigh', null].sort(),
    'the host probes every reasoning effort exactly once',
  );
});

test('the host probes nothing when the model declares its capability', async (t) => {
  if (!await qualifiedHostPresent()) {
    t.skip('the versioned copy of the qualified host is not present on this machine');
    return;
  }
  const captures = await runHostAgainstMock({
    ompExe: versionedRuntimePath(REPOSITORY_ROOT, BENCHMARK_OMP_VERSION),
    declaration: reasoningDeclaration('mco-r15/mco-r15-model'),
  });
  const probes = captures.filter((capture) => capture.probe);
  assert.equal(probes.length, 0, 'a declared model is not probed');
  assert.equal(captures.length, 1, 'only the agent turn is left');
});

test('two fresh agent homes behave the same way', async (t) => {
  if (!await qualifiedHostPresent()) {
    t.skip('the versioned copy of the qualified host is not present on this machine');
    return;
  }
  const ompExe = versionedRuntimePath(REPOSITORY_ROOT, BENCHMARK_OMP_VERSION);
  const declaration = reasoningDeclaration('mco-r15/mco-r15-model');
  const first = await runHostAgainstMock({ ompExe, declaration });
  const second = await runHostAgainstMock({ ompExe, declaration });
  assert.equal(first.filter((capture) => capture.probe).length, 0);
  assert.equal(second.filter((capture) => capture.probe).length, 0);
  assert.equal(first.length, second.length);
});

test('an abandoned request is named, settles its permit and agrees with the mock', async () => {
  const parent = await mkdtemp(path.join(tmpdir(), 'r18-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    let served = 0;
    const server = createServer((req, res) => {
      served += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'mco-r15-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const route = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
    const owned = createBenchmarkTransport({
      ledger, route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });

    // The **host stops consuming the stream** while the transport is
    // still taking its permit: the generator is closed without ever
    // being awaited to its first event.
    const generator = owned.transport(
      { id: 'mco-r15-model', api: R15_API_NAME }, providerContext(), {},
    );
    const pending = generator.next();
    await generator.return(undefined);
    await pending.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 300));

    const report = await ledger.report();
    assert.equal(owned.state.abandoned.length, 1, 'the transport names the abandonment');
    assert.equal(report.outstanding, 0, 'the permit is settled, not left reserved');
    assert.equal(report.requests, 1, 'the slot of the abandoned request is spent');
    assert.equal(report.dispatched, served, 'the ledger and the mock agree');
    assert.equal(owned.state.attempts[0].outcome, TRANSPORT_OUTCOMES.ABANDONED);
    await new Promise((resolve) => server.close(resolve));
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('a request which left the machine is counted as dispatched', async () => {
  const parent = await mkdtemp(path.join(tmpdir(), 'r18-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    let served = 0;
    const server = createServer((req, res) => {
      served += 1;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'x', object: 'chat.completion', created: 0, model: 'mco-r15-model',
        choices: [{ index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const route = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
    const owned = createBenchmarkTransport({
      ledger, route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const generator = owned.transport(
      { id: 'mco-r15-model', api: R15_API_NAME }, providerContext(), {},
    );
    for await (const event of generator) { void event; }
    const report = await ledger.report();
    assert.equal(report.requests, 1);
    assert.equal(report.dispatched, 1, 'the request left the machine');
    assert.equal(report.outstanding, 0, 'no permit is left reserved');
    assert.equal(served, 1, 'the mock served exactly one request');
    assert.equal(owned.state.attempts[0].outcome, TRANSPORT_OUTCOMES.OK);
    await new Promise((resolve) => server.close(resolve));
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('the ledger report names the permits which were granted without a request', async () => {
  const parent = await mkdtemp(path.join(tmpdir(), 'r18-test-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    const server = createServer((req, res) => {
      res.writeHead(500); res.end('no');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const route = `http://127.0.0.1:${server.address().port}/v1/chat/completions`;
    const owned = createBenchmarkTransport({
      ledger, route, modelId: 'mco-r15-model', providerName: 'mco-r15',
    });
    const generator = owned.transport(
      { id: 'mco-r15-model', api: R15_API_NAME }, providerContext(), {},
    );
    for await (const event of generator) { void event; }
    const report = await ledger.report();
    assert.equal(report.requests, 1, 'the slot is spent');
    assert.equal(report.dispatched, 1, 'the request left the machine');
    assert.equal(report.outstanding, 0);
    assert.equal(owned.state.attempts[0].outcome, TRANSPORT_OUTCOMES.HTTP_ERROR);
    await new Promise((resolve) => server.close(resolve));
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});
