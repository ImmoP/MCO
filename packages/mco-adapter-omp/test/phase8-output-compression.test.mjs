/**
 * Phase 8 — the two command-aware strategies of the unified extension.
 *
 * Every case is a literal event; no host, no provider, no network. The
 * expected bytes are asserted where a marker is transmitted, because the
 * product's claim is about the bytes on the wire.
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { validatePolicy } from '@mco/config';

import installMcoExtension from '../src/mco-extension.js';
import {
  BUILD_LOG_MARKER,
  BUILD_LOG_ORIGINAL_MARKER,
  GIT_STATUS_MARKER,
  buildBuildLogCompression,
  buildGitStatusCompression,
  compressGitStatusText,
  isCompressibleGitStatus,
  isCompressibleBuildLog,
} from '../src/phase8-output-compression.js';

function host() {
  const handlers = new Map();
  return {
    on(name, handler) {
      handlers.set(name, [...(handlers.get(name) ?? []), handler]);
    },
    async emit(name, payload) {
      let answer;
      for (const handler of handlers.get(name) ?? []) {
        const next = await handler(payload, {});
        if (next !== undefined) {
          assert.equal(answer, undefined, `duplicate answer for ${name}`);
          answer = next;
        }
      }
      return answer;
    },
  };
}

function event(text, overrides = {}, command = 'cargo build') {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: 'call_phase8',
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

function policy(v1 = {}) {
  return validatePolicy({ v1 });
}

const BUILD_PROMPT = 'Build the workspace and report whether it succeeds.';
const GIT_PROMPT = 'Show me what has changed in the working tree.';

const COMPILING = Array.from({ length: 30 }, (_, index) =>
  `   Compiling crate-${String(index).padStart(2, '0')} v0.1.0 (C:/work/crate-${index})`);
const BUILD_OK = [
  ...COMPILING,
  '    Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.15s',
  '',
].join('\n');

const STATUS = [
  'On branch feat/tk13-pi-adapter',
  'Changes to be committed:',
  '  (use "git restore --staged <file>..." to unstage)',
  '\tmodified:   src/a.js',
  '\tnew file:   src/b.js',
  '',
  'Changes not staged for commit:',
  '  (use "git add <file>..." to update what will be committed)',
  '  (use "git restore <file>..." to discard changes in working directory)',
  '\tmodified:   src/c.js',
  '\tdeleted:    src/d.js',
  '',
  'Untracked files:',
  '  (use "git add <file>..." to include in what will be committed)',
  '\tsrc/e.js',
  '\tsrc/f.js',
  '',
  '',
].join('\n');

test('both strategies are off by default and register nothing', async () => {
  const p = validatePolicy({});
  assert.deepEqual(p.v1.buildLog, { enabled: false });
  assert.deepEqual(p.v1.gitStatus, { enabled: false });

  const api = host();
  const installed = await installMcoExtension(api, { policy: policy() });
  assert.equal(installed.buildLog.active, false);
  assert.equal(installed.gitStatus.active, false);
  assert.equal(await api.emit('tool_result', event(BUILD_OK)), undefined);
  assert.equal(await api.emit('tool_result', event(STATUS)), undefined);
});

test('each switch activates exactly its own strategy', async () => {
  const api = host();
  const installed = await installMcoExtension(api, {
    policy: policy({ buildLog: { enabled: true } }),
  });
  assert.equal(installed.buildLog.active, true);
  assert.equal(installed.gitStatus.active, false);
  assert.equal(installed.testLog.active, false);
});

test('a successful build log is compressed and every marker is counted', async () => {
  const original = event(BUILD_OK);
  let prompt = null;
  const api = host();
  api.on('before_agent_start', (payload) => { prompt = payload.prompt; return undefined; });
  await installMcoExtension(api, { policy: policy({ buildLog: { enabled: true } }) });
  await api.emit('before_agent_start', { prompt: BUILD_PROMPT });
  const patch = await api.emit('tool_result', original);
  const output = patch.content[0].text;

  assert.match(output, new RegExp(`^${BUILD_LOG_MARKER.replace(/[[\]]/g, '\\$&')}`));
  assert.ok(output.includes(BUILD_LOG_ORIGINAL_MARKER));
  assert.match(output, /\[mco-omitted: 30 lines: build-progress]/);
  assert.equal(output,
    `${BUILD_LOG_MARKER} lines=31 kept=1 omitted=30]\n`
    + `${BUILD_LOG_ORIGINAL_MARKER}\n`
    + '[mco-omitted: 30 lines: build-progress]\n'
    + '    Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.15s\n'
    + '[mco-process-exit:v1 code=0]\n');
  assert.doesNotMatch(output, /\[mco-ref:/);
  assert.ok(output.includes('Finished `dev` profile'));
  assert.ok(Buffer.byteLength(output) < Buffer.byteLength(BUILD_OK));
  assert.equal(prompt, BUILD_PROMPT);
});

test('a build with a failure, a warning or a detail request passes through', () => {
  const failing = BUILD_OK.replace('Finished `dev`', 'error: could not compile `crate-01`');
  assert.equal(isCompressibleBuildLog(event(failing), BUILD_PROMPT, failing), false);
  assert.equal(buildBuildLogCompression(event(failing), BUILD_PROMPT), null);

  const failingMarker = `${BUILD_OK}error[E0308]: mismatched types\n`;
  assert.equal(buildBuildLogCompression(event(failingMarker), BUILD_PROMPT), null);

  // A warning is kept: either the strategy refuses (no net win around a
  // diagnostic body) or it compresses and the warning text survives.
  const warning = [
    ...COMPILING,
    'warning: unused variable: `x`',
    '  --> src/lib.rs:1:9',
    '    Finished `dev` profile [unoptimized + debuginfo] target(s) in 2.15s',
    '',
  ].join('\n');
  const compressed = buildBuildLogCompression(event(warning), BUILD_PROMPT);
  assert.ok(compressed === null || compressed.includes('warning: unused variable: `x`'));

  for (const prompt of [
    'Return the full build log.',
    'Show the complete output of the compiler.',
    'Print the raw log verbatim.',
  ]) {
    assert.equal(buildBuildLogCompression(event(BUILD_OK), prompt), null);
  }
});

test('unknown, short, failed and truncated results keep the native bytes', () => {
  const cases = [
    event('all good\n'),
    event('▶ suite\n  ✔ test 1 (1ms)\n'),
    event(BUILD_OK, { isError: true }),
    event(BUILD_OK, { toolName: 'read' }),
    event(BUILD_OK, { details: { wallTimeNoticeEmitted: false, timeoutSeconds: 120,
      wallTimeMs: 900, trace: { status: 1 } } }),
    event(BUILD_OK, { details: { wallTimeNoticeEmitted: false, timeoutSeconds: 120,
      wallTimeMs: 900, trace: { status: 0 }, meta: { truncation: { nextOffset: 120 } } } }),
  ];
  for (const candidate of cases) {
    const before = structuredClone(candidate);
    assert.equal(buildBuildLogCompression(candidate, BUILD_PROMPT), null);
    assert.deepEqual(candidate, before);
  }
  assert.equal(buildBuildLogCompression(event(BUILD_OK), null), null);
});

test('git status loses only its hint lines; paths, states and sections stay', () => {
  const compressed = buildGitStatusCompression(event(STATUS, {}, 'git status'), GIT_PROMPT);
  assert.ok(compressed !== null);
  assert.ok(compressed.startsWith(`${GIT_STATUS_MARKER} hints-omitted=4 store=none]`));
  for (const kept of [
    'On branch feat/tk13-pi-adapter',
    'Changes to be committed:',
    'Changes not staged for commit:',
    'Untracked files:',
    'modified:   src/a.js',
    'new file:   src/b.js',
    'modified:   src/c.js',
    'deleted:    src/d.js',
    'src/e.js',
    'src/f.js',
  ]) assert.ok(compressed.includes(kept), `kept: ${kept}`);
  assert.doesNotMatch(compressed, /\(use "git /);
  assert.doesNotMatch(compressed, /\[mco-ref:/);
  assert.ok(Buffer.byteLength(compressed) < Buffer.byteLength(STATUS));
});

test('git porcelain, short output and detail requests are untouched', () => {
  assert.equal(compressGitStatusText(' M src/a.js\n?? src/b.js\n'), null);
  assert.equal(compressGitStatusText('On branch main\n'), null);
  const porcelain = 'On branch main\nChanges not staged for commit:\n\tmodified:   a.js\n';
  assert.equal(compressGitStatusText(porcelain), null, 'nothing to remove');
  assert.equal(buildGitStatusCompression(event(porcelain, {}, 'git status'), GIT_PROMPT), null);
  assert.equal(buildGitStatusCompression(event(STATUS, {}, 'git status'),
    'Give me the complete status output.'), null);
  assert.equal(buildGitStatusCompression(event(STATUS, {}, 'git status'), null), null);
  assert.equal(buildGitStatusCompression(event(STATUS, { isError: true }, 'git status'),
    GIT_PROMPT), null);
  assert.equal(isCompressibleGitStatus(event(STATUS, {}, 'git status'), GIT_PROMPT), true);
});

test('a second pass never re-compresses its own output', () => {
  const buildOutput = buildBuildLogCompression(event(BUILD_OK), BUILD_PROMPT);
  assert.ok(buildOutput !== null);
  assert.equal(buildBuildLogCompression(event(buildOutput), BUILD_PROMPT), null);
  const gitOutput = buildGitStatusCompression(event(STATUS, {}, 'git status'), GIT_PROMPT);
  assert.ok(gitOutput !== null);
  assert.equal(buildGitStatusCompression(event(gitOutput, {}, 'git status'), GIT_PROMPT), null);
});

test('an oversized candidate never replaces a shorter native result', () => {
  // One short hint line does not pay for the 54-byte header.
  const tiny = 'On branch main\nChanges not staged for commit:\n  (use "git x")\n';
  assert.equal(compressGitStatusText(tiny), null);
});

test('only the actual build or git invocation is compressed, never its output shape', () => {
  for (const command of [
    'cargo build --release', 'go build ./...', 'docker build -t x .',
    'npm run build', 'pnpm build', 'cd crates/core && make',
    'dotnet build', 'mvn -q package', 'yarn run build',
  ]) {
    assert.notEqual(buildBuildLogCompression(event(BUILD_OK, {}, command), BUILD_PROMPT), null,
      `build: ${command}`);
  }
  for (const command of [
    'cat build.log', 'echo cargo build', 'node build.js', 'git log --stat',
    'cargo test', 'cargo --version', 'npm test', 'npm run test', 'go test ./...',
    'tail -n 40 build.log', 'npm ci', 'npm install',
  ]) {
    assert.equal(buildBuildLogCompression(event(BUILD_OK, {}, command), BUILD_PROMPT), null,
      `pass-through: ${command}`);
  }

  assert.notEqual(buildGitStatusCompression(event(STATUS, {}, 'git status'), GIT_PROMPT), null);
  for (const command of ['cat status.txt', 'git log --stat', 'git diff', 'echo git status']) {
    assert.equal(buildGitStatusCompression(event(STATUS, {}, command), GIT_PROMPT), null,
      `pass-through: ${command}`);
  }
});
