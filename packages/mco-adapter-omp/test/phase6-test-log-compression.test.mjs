import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { validatePolicy } from '@mco/config';
import {
  installLocalBeta,
  isSuccessfulNativeNodeSpecResult,
  resolveTestLogPolicy,
} from '../src/tk14-local-beta-entry.js';
import { resetV1RuntimeSwitch } from '../src/tk14-v1-runtime-switch.js';

const SESSION = 'phase6-node-spec';
const CALL = 'call_phase6_node_spec';
const PASSING = Array.from({ length: 120 }, (_, index) => `  ✔ test ${index + 1} (1ms)`);
const SUCCESS = [
  '▶ example suite',
  ...PASSING,
  'ℹ tests 120',
  'diagnostic: retained unexpected output',
  'ℹ suites 1',
  'ℹ pass 120',
  'ℹ fail 0',
  'ℹ cancelled 0',
  'ℹ skipped 0',
  'ℹ todo 0',
  'ℹ duration_ms 123.45',
].join('\n') + '\n';

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    zod: {
      string: () => ({ optional() { return { optional: true }; } }),
      number: () => ({ optional() { return { optional: true }; } }),
      object: (properties) => properties,
    },
    registerTool(config) { tools.push(config); },
    getAllTools() { return tools; },
    on(name, handler) { handlers.set(name, handler); },
    async emit(name, payload, context) {
      return handlers.get(name)?.(payload, context);
    },
  };
}

function context() {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => SESSION } };
}

function toolEvent(text = SUCCESS, overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    details: {
      wallTimeNoticeEmitted: false,
      timeoutSeconds: 120,
      wallTimeMs: 130,
      trace: { status: 0 },
    },
    input: { command: 'node --test' },
    ...overrides,
  };
}

async function withBeta(run) {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-phase6-'));
  const api = fakeApi();
  const beta = await installLocalBeta(api, {
    policy: validatePolicy({
      v1: { enabled: true, mode: 'local-beta', testLog: { enabled: true } },
    }),
    storeDirectory: path.join(root, 'store'),
  });
  try {
    await api.emit('session_start', {}, context());
    await run({ api, beta });
  } finally {
    beta.dispose();
    resetV1RuntimeSwitch();
    await rm(root, { recursive: true, force: true });
  }
}

test('Phase 6 test-log strategy is disabled by default', () => {
  assert.deepEqual(resolveTestLogPolicy(validatePolicy({})), { enabled: false });
  assert.deepEqual(resolveTestLogPolicy(validatePolicy({ v1: { testLog: { enabled: true } } })),
    { enabled: true });
});

test('successful native Node Spec output is compressed before transmission', async () => {
  await withBeta(async ({ api }) => {
    await api.emit('before_agent_start', { prompt: 'Run the tests and report the result.' }, context());
    const event = toolEvent();
    const patch = await api.emit('tool_result', event, context());

    assert.ok(patch);
    const output = patch.content[0].text;
    assert.match(output, /^\[mco-log-summary:v1 /);
    assert.match(output, /\[mco-omitted: 120 lines: passing-tests]/);
    assert.match(output, /ℹ tests 120/);
    assert.match(output, /diagnostic: retained unexpected output/);
    assert.match(output, /ℹ pass 120/);
    assert.match(output, /ℹ fail 0/);
    assert.match(output, /ℹ skipped 0/);
    assert.match(output, /ℹ duration_ms 123\.45/);
    assert.match(output, /\[mco-process-exit:v1 code=0 source=details\.trace\.status]/);
    assert.equal(patch.details.wallTimeMs, event.details.wallTimeMs);
    assert.equal(event.content[0].text, SUCCESS);
    assert.ok(Buffer.byteLength(output) < Buffer.byteLength(SUCCESS));
  });
});

test('failure, ambiguity, warning, unknown format and detail requests pass through', async () => {
  await withBeta(async ({ api, beta }) => {
    const cases = [
      toolEvent(SUCCESS.replace('ℹ pass 120', 'ℹ pass 119').replace('ℹ fail 0', 'ℹ fail 1')),
      toolEvent(SUCCESS.replace('ℹ tests 120', 'ℹ tests 121')),
      toolEvent(SUCCESS.replace('▶ example suite', '▶ example suite\nWarning: unstable test')),
      toolEvent('ordinary Bash output\n'),
      toolEvent(SUCCESS, { details: { wallTimeNoticeEmitted: false, timeoutSeconds: 120,
        wallTimeMs: 130, trace: { status: 1 } } }),
    ];
    for (const event of cases) {
      assert.equal(await api.emit('tool_result', event, context()), undefined);
    }

    await api.emit('before_agent_start', { prompt: 'Return the full log with all test names.' }, context());
    assert.equal(await api.emit('tool_result', toolEvent(), context()), undefined);
    assert.equal(beta.counters.observed, 0, 'format bypasses do not fall into generic V1 excerpts');
  });
});

test('the pure gate requires a complete internally consistent summary', () => {
  assert.equal(isSuccessfulNativeNodeSpecResult(toolEvent(), 'Run the tests.', SUCCESS), true);
  assert.equal(isSuccessfulNativeNodeSpecResult(toolEvent(), 'Run the tests.',
    SUCCESS.replace('ℹ skipped 0\n', '')), false);
  assert.equal(isSuccessfulNativeNodeSpecResult(toolEvent(), 'Show every individual test.', SUCCESS), false);
});
