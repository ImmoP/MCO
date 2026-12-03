/**
 * TK-16 — the **offline** tests of the tool-call optimizer.
 *
 * What is pinned here is the whole phase-1 contract:
 *
 * 1. **off by default** — without the opt-in no handler is registered;
 * 2. **shadow only** — every observer answers `undefined`, on every event,
 *    including when it detects something;
 * 3. **proven vs. candidate** — a byte-identical repeat of the same read or
 *    search is *proven* only while no compaction has intervened; after one it
 *    is a *candidate*;
 * 4. **ranges** — a read's identity is its resolved target **and** range, a
 *    partially covered range is a candidate, never a proven repeat;
 * 5. **bounds and teardown** — the state is bounded and dropped on
 *    `session_shutdown`;
 * 6. **no payload** — the snapshot carries counts, never a path, an argument
 *    or a byte of a tool result.
 *
 * No host, no provider, no network. Everything here is a literal event.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  OPTIMIZER_CODES,
  OPTIMIZER_LIMITS,
  createToolCallOptimizer,
  installToolCallOptimizer,
} from '../src/tk16-tool-call-optimizer.js';

const CWD = 'C:/repo';

let callSeq = 0;

function readCall(path, extra = {}) {
  callSeq += 1;
  return {
    type: 'tool_call',
    toolCallId: `call_${callSeq}`,
    toolName: 'read',
    input: { i: 'reading something', path, ...extra },
  };
}

function resultOf(call, text, details = { totalLines: 10 }) {
  return {
    type: 'tool_result',
    toolCallId: call.toolCallId,
    toolName: call.toolName,
    isError: false,
    content: [{ type: 'text', text }],
    details,
  };
}

function read(optimizer, path, text, details = { totalLines: 10 }) {
  const call = readCall(path);
  optimizer.observeToolCall(call);
  return optimizer.observeToolResult(resultOf(call, text, details));
}

function searchCall(toolName, input) {
  callSeq += 1;
  return { type: 'tool_call', toolCallId: `call_${callSeq}`, toolName, input };
}

function search(optimizer, toolName, input, text) {
  const call = searchCall(toolName, input);
  optimizer.observeToolCall(call);
  return optimizer.observeToolResult(resultOf(call, text, {}));
}

function detector(overrides = {}) {
  return createToolCallOptimizer({ cwd: CWD, platform: 'win32', ...overrides });
}

test('the optimizer is off unless the configuration opts in', () => {
  const registered = [];
  const api = { on: (event) => registered.push(event) };
  const inert = installToolCallOptimizer(api, {});
  assert.equal(inert.active, false);
  assert.equal(inert.code, OPTIMIZER_CODES.DISABLED);
  assert.equal(inert.optimizer, null);
  assert.equal(inert.snapshot(), null);
  assert.deepEqual(registered, []);
});

test('an opted-in install registers observers and answers the host with nothing', () => {
  const handlers = new Map();
  const api = { on: (event, handler) => handlers.set(event, handler) };
  const installed = installToolCallOptimizer(api, { enabled: true, cwd: CWD });
  assert.equal(installed.active, true);
  assert.equal(installed.code, null);
  assert.deepEqual([...handlers.keys()].sort(),
    ['session_branch', 'session_compact', 'session_shutdown', 'session_switch',
      'tool_call', 'tool_result']);

  const call = readCall('package.json');
  const result = resultOf(call, '{"name":"x"}');
  // Shadow mode is the return value: `undefined` is OMP's pass-through.
  assert.equal(handlers.get('tool_call')(call), undefined);
  assert.equal(handlers.get('tool_result')(result), undefined);
  assert.equal(handlers.get('session_compact')(), undefined);
  assert.equal(installed.snapshot().calls, 1);
  assert.equal(installed.snapshot().results, 1);
  // A switch starts a different session in the same process: the previous
  // session's records must not describe it.
  assert.equal(handlers.get('session_switch')({ reason: 'new' }), undefined);
  assert.equal(installed.snapshot().readRecords, 0);
  assert.equal(handlers.get('session_shutdown')(), undefined);
  assert.equal(installed.snapshot().readRecords, 0);
});

test('a byte-identical repeat of the same read is proven', () => {
  const optimizer = detector();
  const text = 'line one\nline two\n';
  assert.equal(read(optimizer, 'package.json', text), undefined);
  read(optimizer, 'package.json', text);
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.readRepeatsProven, 1);
  assert.equal(snapshot.readRepeatsCandidate, 0);
  assert.equal(snapshot.provenBytes, Buffer.byteLength(text));
  assert.equal(snapshot.candidateBytes, 0);
});

test('a repeated read with changed content is not a repeat at all', () => {
  const optimizer = detector();
  read(optimizer, 'package.json', 'a\n');
  read(optimizer, 'package.json', 'b\n');
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.readRepeatsProven, 0);
  assert.equal(snapshot.readRepeatsCandidate, 0);
  assert.equal(snapshot.readChanged, 1);
});

test('the intent text and the path spelling do not decide identity', () => {
  const optimizer = detector();
  const text = 'same bytes\n';
  const first = readCall('package.json');
  optimizer.observeToolCall(first);
  optimizer.observeToolResult(resultOf(first, text));
  // Same file, absolute path, different `i`.
  const second = readCall('C:/repo/package.json', { i: 'a different phrasing' });
  optimizer.observeToolCall(second);
  optimizer.observeToolResult(resultOf(second, text));
  assert.equal(optimizer.snapshot().readRepeatsProven, 1);
});

test('a different read range is not a repeat', () => {
  const optimizer = detector();
  read(optimizer, 'file.js:1-20', 'a\n', { totalLines: 100 });
  read(optimizer, 'file.js:40-60', 'b\n', { totalLines: 100 });
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.readRepeatsProven, 0);
  assert.equal(snapshot.readRepeatsCandidate, 0);
  // Nothing of 40-60 was returned before, so this is not an overlap either.
  assert.equal(snapshot.readOverlapCandidates, 0);
});

test('two different unknown ranges are not the same read', () => {
  const optimizer = detector();
  // `offset` without `limit` is not a range this detector can name, so the raw
  // arguments decide: identical text under a different `offset` is not a
  // repeat, it is a second unclassifiable read.
  const once = extra => {
    const call = readCall('file.js', extra);
    optimizer.observeToolCall(call);
    optimizer.observeToolResult(resultOf(call, 'a\n', { totalLines: 100 }));
  };
  once({ offset: 200 });
  once({ offset: 169, limit: 15 });
  assert.equal(optimizer.snapshot().readRepeatsProven, 0);
  assert.equal(optimizer.snapshot().readRepeatsCandidate, 0);
  // The same unknown range again *is* a repeat of the first call.
  once({ offset: 200 });
  assert.equal(optimizer.snapshot().readRepeatsProven, 1);
  // `offset` alone is unclassifiable, `offset` + `limit` is a named range.
  assert.equal(optimizer.snapshot().readRangeUnresolved, 2);
});

test('a search without a path searches the session cwd, as the host does', () => {
  const optimizer = detector();
  search(optimizer, 'grep', { pattern: 'TODO' }, 'src/a.js:1:TODO\n');
  search(optimizer, 'grep', { pattern: 'TODO' }, 'src/a.js:1:TODO\n');
  assert.equal(optimizer.snapshot().searchRepeatsProven, 1);
  assert.equal(optimizer.snapshot().unsupported, 0);
});

test('an overlapping read range is a candidate with covered lines', () => {
  const optimizer = detector();
  read(optimizer, 'file.js:1-50', 'x\n'.repeat(49), { totalLines: 100 });
  read(optimizer, 'file.js:25-75', 'y\n'.repeat(50), { totalLines: 100 });
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.readOverlapCandidates, 1);
  // `1-50` is [0,50), `25-75` is [24,75): 26 lines were already available.
  assert.equal(snapshot.overlapLines, 26);
  assert.equal(snapshot.readOverlapFullCover, 0);
  assert.equal(snapshot.readRepeatsCandidate, 0);
  assert.ok(snapshot.overlapEstimateBytes > 0);
});

test('a read fully covered by an earlier range is still only a candidate', () => {
  const optimizer = detector();
  read(optimizer, 'file.js:1-50', 'x\n'.repeat(49), { totalLines: 100 });
  read(optimizer, 'file.js:10-20', 'same\n', { totalLines: 100 });
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.readOverlapCandidates, 1);
  assert.equal(snapshot.readOverlapFullCover, 1);
  // `10-20` is [9,20), which lies inside [0,50): 11 lines.
  assert.equal(snapshot.overlapLines, 11);
  // A covered range is not a proven repeat: the bytes were never compared.
  assert.equal(snapshot.readRepeatsProven, 0);
});

test('a compaction demotes a repeat from proven to candidate', () => {
  const optimizer = detector();
  const text = 'line\n'.repeat(10);
  read(optimizer, 'file.js', text);
  optimizer.noteCompaction();
  read(optimizer, 'file.js', text);
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.readRepeatsProven, 0);
  assert.equal(snapshot.readRepeatsCandidate, 1);
  assert.equal(snapshot.provenBytes, 0);
  assert.equal(snapshot.candidateBytes, Buffer.byteLength(text));
  assert.equal(snapshot.epochs, 1);
});

test('an identical repeated search is proven; different arguments are not', () => {
  const optimizer = detector();
  search(optimizer, 'grep', { pattern: 'TODO', path: 'src' }, 'src/a.js:1:TODO\n');
  search(optimizer, 'grep', { pattern: 'TODO', path: 'src' }, 'src/a.js:1:TODO\n');
  search(optimizer, 'grep', { pattern: 'TODO', path: 'src' }, 'src/a.js:1:TODO\nsrc/b.js:2:TODO\n');
  search(optimizer, 'grep', { pattern: 'FIXME', path: 'src' }, 'src/c.js:3:FIXME\n');
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.searchRepeatsProven, 1);
  assert.equal(snapshot.searchChanged, 1);
});

test('a repeated 3-gram of tool calls is counted once as a loop candidate', () => {
  const optimizer = detector();
  const sequence = [
    ['read', { path: 'a.js' }],
    ['read', { path: 'b.js' }],
    ['grep', { pattern: 'x', path: '.' }],
  ];
  const run = () => {
    for (const [toolName, input] of sequence) {
      if (toolName === 'read') read(optimizer, input.path, 'text\n');
      else search(optimizer, toolName, input, 'hit\n');
    }
  };
  run();
  assert.equal(optimizer.snapshot().sequenceRepeats, 0);
  run();
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.sequenceRepeats, 1);
  assert.equal(snapshot.sequenceRepeatKeys, 1);
});

test('the state is bounded and says how much it evicted', () => {
  const optimizer = detector({
    limits: { ...OPTIMIZER_LIMITS, reads: 2, sequences: 2 },
  });
  for (let index = 0; index < 6; index += 1) read(optimizer, `f${index}.js`, `${index}\n`);
  assert.equal(optimizer.snapshot().readRecords, 2);
  assert.equal(optimizer.snapshot().evicted, 4);
});

test('a directory, an error and a non-text result are not read repetitions', () => {
  const optimizer = detector();
  const call = readCall('src');
  optimizer.observeToolCall(call);
  optimizer.observeToolResult({
    ...resultOf(call, 'a.js\nb.js\n'),
    details: { isDirectory: true, resolvedPath: 'C:\\repo\\src' },
  });
  const failed = readCall('missing.js');
  optimizer.observeToolCall(failed);
  optimizer.observeToolResult({ ...resultOf(failed, 'not found'), details: { error: 'ENOENT' } });
  assert.equal(optimizer.snapshot().readRecords, 0);
  assert.equal(optimizer.snapshot().unsupported, 1);
});

test('a result without a matching call is counted, never guessed', () => {
  const optimizer = detector();
  optimizer.observeToolResult({
    type: 'tool_result', toolCallId: 'call_unknown', toolName: 'read',
    content: [{ type: 'text', text: 'x' }], details: { totalLines: 1 },
  });
  assert.equal(optimizer.snapshot().untrackedResults, 1);
  assert.equal(optimizer.snapshot().results, 0);
});

test('the snapshot carries counts, never a path, an argument or content', () => {
  const optimizer = detector();
  const secret = 'sk-live-DO-NOT-LEAK';
  read(optimizer, 'secrets/token.txt', secret);
  read(optimizer, 'secrets/token.txt', secret);
  search(optimizer, 'grep', { pattern: 'BEGIN PRIVATE KEY', path: 'keys' }, secret);
  const serialized = JSON.stringify(optimizer.snapshot());
  assert.doesNotMatch(serialized, /secrets|token\.txt|PRIVATE KEY|sk-live/);
  for (const value of Object.values(optimizer.snapshot())) {
    assert.equal(typeof value === 'number' || typeof value === 'boolean', true, serialized);
  }
});

test('the observers are safe without an event, and never throw', () => {
  const optimizer = detector();
  for (const value of [undefined, null, 1, 'tool_call', {}, { toolCallId: 7 }]) {
    assert.equal(optimizer.observeToolCall(value), undefined);
    assert.equal(optimizer.observeToolResult(value), undefined);
  }
  // None of them carried a call id and a tool name, so none was counted.
  assert.equal(optimizer.snapshot().calls, 0);
  assert.equal(optimizer.snapshot().results, 0);
});

test('the read range is taken from the documented selector forms', () => {
  const optimizer = detector();
  // `:1-10` is [0,10), `:11-20` is [10,20): adjacent, not overlapping.
  read(optimizer, 'file.js:1-10', 'a\n'.repeat(10), { totalLines: 100 });
  read(optimizer, 'file.js:11-20', 'b\n'.repeat(10), { totalLines: 100 });
  assert.equal(optimizer.snapshot().readOverlapCandidates, 0);
  // `:5-15` is [4,15): 6 lines from the first result, 5 from the second.
  read(optimizer, 'file.js:5-15', 'c\n'.repeat(11), { totalLines: 100 });
  const snapshot = optimizer.snapshot();
  assert.equal(snapshot.readOverlapCandidates, 1);
  assert.equal(snapshot.overlapLines, 11);
  assert.equal(snapshot.readOverlapFullCover, 1);
});
