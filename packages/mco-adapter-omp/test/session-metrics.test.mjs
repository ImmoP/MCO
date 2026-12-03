/**
 * One persisted `mco.session-metrics/1` record per session: counters only, the
 * bytes actually transmitted, and the gate's rejections. No path, no prompt,
 * no tool content.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { validatePolicy } from '@mco/config';

import installMcoExtension from '../src/mco-extension.js';

const PASSING = Array.from({ length: 120 }, (_, index) => `  ✔ test ${index + 1} (1ms)`);
const TEST_LOG = [
  '▶ example suite',
  ...PASSING,
  'ℹ tests 120',
  'ℹ suites 1',
  'ℹ pass 120',
  'ℹ fail 0',
  'ℹ cancelled 0',
  'ℹ skipped 0',
  'ℹ todo 0',
  'ℹ duration_ms 123.45',
].join('\n') + '\n';

const COMPILING = Array.from({ length: 30 }, (_, index) =>
  `   Compiling crate-${String(index).padStart(2, '0')} v0.1.0 (C:/work/crate-${index})`);
const BUILD_LOG = [
  ...COMPILING,
  '    Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.15s',
  '',
].join('\n');

const GIT_STATUS = [
  'On branch feat/tk13-pi-adapter',
  'Changes not staged for commit:',
  '  (use "git add <file>..." to update what will be committed)',
  '\tmodified:   src/c.js',
  '',
].join('\n');

function host() {
  const handlers = new Map();
  const entries = [];
  return {
    entries,
    on(name, handler) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    appendEntry(customType, data) { entries.push({ customType, data }); },
    async emit(name, payload) {
      let answer;
      for (const handler of handlers.get(name) ?? []) {
        const next = await handler(payload, {});
        if (next !== undefined) answer = next;
      }
      return answer;
    },
  };
}

function event(text, command, overrides = {}) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: `call_${command.replaceAll(' ', '_')}`,
    isError: false,
    content: [{ type: 'text', text }],
    input: { command },
    details: {
      wallTimeNoticeEmitted: false,
      timeoutSeconds: 120,
      wallTimeMs: 900,
      trace: { status: 0 },
    },
    ...overrides,
  };
}

const PROMPT = 'Run the build and the tests, then show the working tree state.';

function policy(v1) {
  return validatePolicy({ v1 });
}

const ALL = {
  testLog: { enabled: true },
  buildLog: { enabled: true },
  gitStatus: { enabled: true },
  readGuard: { enabled: true },
};

test('one record per session counts observed, compressed and transmitted bytes', async () => {
  const api = host();
  await installMcoExtension(api, { policy: policy(ALL) });
  await api.emit('before_agent_start', { prompt: PROMPT });

  const testPatch = await api.emit('tool_result', event(TEST_LOG, 'node --test'));
  const buildPatch = await api.emit('tool_result', event(BUILD_LOG, 'npm run build'));
  const gitPatch = await api.emit('tool_result', event(GIT_STATUS, 'git status'));
  await api.emit('tool_result', event('ordinary output\n', 'echo hi'));

  assert.ok(testPatch && buildPatch && gitPatch);
  assert.equal(api.entries.length, 0, 'nothing is written before the session ends');
  await api.emit('session_shutdown', { type: 'session_shutdown' });

  assert.equal(api.entries.length, 1);
  const { customType, data } = api.entries[0];
  assert.equal(customType, 'mco.session-metrics/1');
  assert.equal(data.blockedReads, 0);
  assert.deepEqual(Object.keys(data).sort(),
    ['blockedReads', 'build', 'policy', 'schema', 'strategies']);
  // Provenance: the closed switch set, the mode, and this build's own version.
  assert.deepEqual(data.policy, {
    enabled: false, testLog: true, buildLog: true, gitStatus: true,
    optimizer: false, router: false, readGuard: true, offload: false, mode: 'laboratory',
  });
  assert.deepEqual(Object.keys(data.build ?? {}).sort(), ['name', 'version']);
  assert.match(data.build.version, /^\d+\.\d+\.\d+/);

  const expectations = [
    ['testLog', testPatch, TEST_LOG],
    ['buildLog', buildPatch, BUILD_LOG],
    ['gitStatus', gitPatch, GIT_STATUS],
  ];
  for (const [name, patch, original] of expectations) {
    const record = data.strategies[name];
    assert.deepEqual(Object.keys(record).sort(), [
      'active', 'compressed', 'observed', 'originalBytes', 'passed',
      'patchRejected', 'transmittedBytes',
    ]);
    assert.equal(record.active, true);
    assert.equal(record.observed, 4, `${name} sees every result`);
    assert.equal(record.compressed, 1);
    assert.equal(record.passed, 3);
    assert.equal(record.patchRejected, 0);
    assert.equal(record.originalBytes, Buffer.byteLength(original));
    assert.equal(record.transmittedBytes, Buffer.byteLength(patch.content[0].text));
    assert.ok(record.transmittedBytes < record.originalBytes);
  }

  // The record is counters only: no content, path, prompt or marker survives.
  const serialized = JSON.stringify(data);
  for (const forbidden of ['crate-', 'example suite', 'src/c.js', 'C:/work', 'mco-log-summary']) {
    assert.equal(serialized.includes(forbidden), false, `record leaks ${forbidden}`);
  }
});

test('an unknown extra details field is observed and refused, not compressed', async () => {
  const api = host();
  await installMcoExtension(api, { policy: policy(ALL) });
  await api.emit('before_agent_start', { prompt: PROMPT });
  const extra = event(BUILD_LOG, 'npm run build', {
    details: {
      wallTimeNoticeEmitted: false,
      timeoutSeconds: 120,
      wallTimeMs: 900,
      trace: { status: 0 },
      unexpected: 'x',
    },
  });
  assert.equal(await api.emit('tool_result', extra), undefined);
  await api.emit('session_shutdown', { type: 'session_shutdown' });

  const record = api.entries[0].data.strategies.buildLog;
  assert.equal(record.observed, 1);
  assert.equal(record.compressed, 0);
  assert.equal(record.patchRejected, 1);
  assert.equal(record.originalBytes, 0);
  assert.equal(record.transmittedBytes, 0);
});

test('a session that saw no result writes nothing, and a failed write cannot break the close', async () => {
  const quiet = host();
  await installMcoExtension(quiet, { policy: policy(ALL) });
  await quiet.emit('session_shutdown', { type: 'session_shutdown' });
  assert.equal(quiet.entries.length, 0);

  const failing = host();
  failing.appendEntry = () => { throw new Error('disk full'); };
  await installMcoExtension(failing, { policy: policy(ALL) });
  await failing.emit('before_agent_start', { prompt: PROMPT });
  await failing.emit('tool_result', event(TEST_LOG, 'node --test'));
  await assert.doesNotReject(() => failing.emit('session_shutdown', { type: 'session_shutdown' }));
});

test('a host without appendEntry registers no metrics handler', async () => {
  const api = host();
  delete api.appendEntry;
  const installed = await installMcoExtension(api, { policy: policy(ALL) });
  await api.emit('before_agent_start', { prompt: PROMPT });
  await api.emit('tool_result', event(TEST_LOG, 'node --test'));
  await assert.doesNotReject(() => api.emit('session_shutdown', { type: 'session_shutdown' }));
  assert.equal(installed.testLog.snapshot().compressed, 1);
});
