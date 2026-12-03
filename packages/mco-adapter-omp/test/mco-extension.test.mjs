import assert from 'node:assert/strict';
import test from 'node:test';

import { validatePolicy } from '@mco/config';

import installMcoExtension from '../src/mco-extension.js';
import {
  TEST_LOG_ORIGINAL_MARKER,
  buildTestLogCompression,
} from '../src/test-log-compression.js';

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

function host() {
  const handlers = new Map();
  const tools = [];
  const schemas = [];
  const instructions = [];
  return {
    cwd: 'E:/repo',
    handlers,
    tools,
    schemas,
    instructions,
    on(name, handler) {
      const existing = handlers.get(name) ?? [];
      existing.push(handler);
      handlers.set(name, existing);
    },
    registerTool(tool) { tools.push(tool); },
    registerToolSchema(schema) { schemas.push(schema); },
    addSystemPrompt(text) { instructions.push(text); },
    async emit(name, payload, context) {
      let answer;
      for (const handler of handlers.get(name) ?? []) {
        const next = await handler(payload, context);
        if (next !== undefined) {
          assert.equal(answer, undefined, `duplicate active answer for ${name}`);
          answer = next;
        }
      }
      return answer;
    },
  };
}

function event(text = SUCCESS, overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: 'call_node_spec',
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

function policy(v1 = {}) {
  return validatePolicy({ v1 });
}

const PROMPT = 'Run the tests and report whether they pass.';

test('one extension path loads all four independently configured policies', async () => {
  const api = host();
  const installed = await installMcoExtension(api, { policy: policy({
    enabled: false,
    mode: 'laboratory',
    optimizer: { enabled: true },
    router: { enabled: true },
    readGuard: { enabled: true },
    testLog: { enabled: true },
  }) });

  assert.equal(installed.optimizer.active, true);
  assert.equal(installed.router.active, true);
  assert.equal(installed.guard.active, true);
  assert.equal(installed.testLog.active, true);
  assert.deepEqual(api.tools, []);
  assert.deepEqual(api.schemas, []);
  assert.deepEqual(api.instructions, []);
});

test('TK17 can be enabled without TK16', async () => {
  const api = host();
  const installed = await installMcoExtension(api, { policy: policy({
    optimizer: { enabled: false }, router: { enabled: true },
  }) });
  assert.equal(installed.optimizer.active, false);
  assert.equal(installed.router.active, true);
});

test('TK16 and TK17 observe but never answer or mutate an event', async () => {
  const api = host();
  await installMcoExtension(api, { policy: policy({
    optimizer: { enabled: true }, router: { enabled: true },
  }) });
  const call = { toolCallId: 'observe', toolName: 'read', input: { path: 'a.txt:1-2' } };
  const result = { toolCallId: 'observe', toolName: 'read', isError: false,
    content: [{ type: 'text', text: 'one\ntwo\n' }], details: { totalLines: 2 } };
  const beforeCall = structuredClone(call);
  const beforeResult = structuredClone(result);

  assert.equal(await api.emit('tool_call', call), undefined);
  assert.equal(await api.emit('tool_result', result), undefined);
  assert.deepEqual(call, beforeCall);
  assert.deepEqual(result, beforeResult);
});

test('TK18 blocks only offset and limit on read', async () => {
  const api = host();
  await installMcoExtension(api, { policy: policy({ readGuard: { enabled: true } }) });

  assert.deepEqual(await api.emit('tool_call', {
    toolCallId: 'bad', toolName: 'read', input: { path: 'a.txt', offset: 2 },
  }), { block: true, reason: 'The native `read` tool takes only a `path`; offset is not supported and was ignored. To read a line range, put the selector in the path: `path/to/file.js:50-100` (inclusive, 1-indexed), or `:50-` from line 50 onward. Then call `read` again.' });
  for (const value of [
    { toolCallId: 'valid', toolName: 'read', input: { path: 'a.txt:2-3' } },
    { toolCallId: 'future', toolName: 'read', input: { path: 'a.txt', future: true } },
    { toolCallId: 'bash', toolName: 'bash', input: { offset: 2 } },
  ]) assert.equal(await api.emit('tool_call', value), undefined);
});

test('successful Node Spec output is compressed with every transmitted marker counted', async () => {
  const api = host();
  await installMcoExtension(api, { policy: policy({ testLog: { enabled: true } }) });
  await api.emit('before_agent_start', { prompt: PROMPT });
  const original = event();
  const before = structuredClone(original);
  const patch = await api.emit('tool_result', original);
  const output = patch.content[0].text;

  assert.deepEqual(original, before, 'an already transmitted event is not mutated');
  assert.match(output, /^\[mco-log-summary:v1 /);
  assert.match(output, /\[mco-omitted: 120 lines: passing-tests]/);
  assert.match(output, new RegExp(TEST_LOG_ORIGINAL_MARKER.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.doesNotMatch(output, /\[mco-ref:/);
  assert.match(output, /\[mco-process-exit:v1 code=0 source=details\.trace\.status]/);
  const originalBytes = Buffer.byteLength(SUCCESS);
  const transmittedBytes = Buffer.byteLength(output);
  assert.deepEqual({ originalBytes, transmittedBytes, savedBytes: originalBytes - transmittedBytes },
    { originalBytes: 2584, transmittedBytes: 395, savedBytes: 2189 });
});

test('unknown, incomplete, failed, warning, and detail-sensitive results pass byte-identically', async () => {
  const cases = [
    event('ordinary Bash output\n'),
    event(SUCCESS.replace('ℹ skipped 0\n', '')),
    event(SUCCESS.replace('ℹ fail 0', 'ℹ fail 1').replace('ℹ pass 120', 'ℹ pass 119')),
    event(SUCCESS.replace('▶ example suite', '▶ example suite\nWarning: unstable test')),
    event(SUCCESS, { details: { wallTimeNoticeEmitted: false, timeoutSeconds: 120,
      wallTimeMs: 130, trace: { status: 1 } } }),
  ];
  for (const candidate of cases) {
    const before = structuredClone(candidate);
    assert.equal(buildTestLogCompression(candidate, PROMPT), null);
    assert.deepEqual(candidate, before);
  }
  assert.equal(buildTestLogCompression(event(), null), null, 'missing task context passes through');
  assert.equal(buildTestLogCompression(event(), 'Return the full log with every test name.'), null);
});

test('other tools never enter historical compression, store, restore, schema, or prompt paths', async () => {
  const api = host();
  await installMcoExtension(api, { policy: policy({ testLog: { enabled: true } }) });
  await api.emit('before_agent_start', { prompt: PROMPT });
  const other = event(SUCCESS, { toolName: 'read' });
  const before = structuredClone(other);

  assert.equal(await api.emit('tool_result', other), undefined);
  assert.deepEqual(other, before);
  assert.deepEqual(api.tools, []);
  assert.deepEqual(api.schemas, []);
  assert.deepEqual(api.instructions, []);
});

test('fully disabled configuration registers nothing and preserves native execution', async () => {
  const api = host();
  const installed = await installMcoExtension(api, { policy: policy() });
  const call = { toolCallId: 'native', toolName: 'read', input: { path: 'a.txt', offset: 2 } };
  const result = event();

  assert.equal(installed.active, false);
  assert.equal(api.handlers.size, 0);
  assert.equal(await api.emit('tool_call', call), undefined);
  assert.equal(await api.emit('tool_result', result), undefined);
  assert.deepEqual(api.tools, []);
});
