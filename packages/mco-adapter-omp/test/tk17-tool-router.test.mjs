import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  PASS_REASONS,
  ROUTE_CODES,
  ROUTER_LIMITS,
  createToolRouter,
  installToolRouter,
} from '../src/tk17-tool-router.js';
import { createToolCallOptimizer } from '../src/tk16-tool-call-optimizer.js';

/** A `read` call. */
function readCall(id, args) {
  return { toolCallId: id, toolName: 'read', input: args };
}

/** A `read` result with a declared line count and the given text. */
function readResult(id, text, { totalLines, isError = false, isDirectory = false } = {}) {
  return {
    toolCallId: id,
    toolName: 'read',
    isError,
    content: [{ type: 'text', text }],
    details: {
      ...(totalLines === undefined ? {} : { totalLines }),
      ...(isDirectory ? { isDirectory: true } : {}),
    },
  };
}

/** A router with its own optimizer, as a session has. */
function pair(options = {}) {
  const optimizer = createToolCallOptimizer({ cwd: '/repo', platform: 'linux' });
  const router = createToolRouter({ cwd: '/repo', platform: 'linux', optimizer, ...options });
  return { optimizer, router, observe(call, result) {
    optimizer.observeToolCall(call);
    const verdict = router.observeToolCall(call);
    if (result !== undefined) {
      optimizer.observeToolResult(result);
      router.observeToolResult(result);
    }
    return verdict;
  } };
}

test('the router is off unless it is asked for', () => {
  const calls = [];
  const handle = installToolRouter({ on: (event) => calls.push(event) }, { enabled: false });
  assert.equal(handle.active, false);
  assert.equal(handle.router, null);
  assert.deepEqual(calls, []);
  assert.equal(handle.snapshot(), null);
});

test('the router installs six handlers and drops its state on shutdown', () => {
  const handlers = new Map();
  const api = { on: (event, handler) => handlers.set(event, (handlers.get(event) ?? []).concat(handler)) };
  const handle = installToolRouter(api, { enabled: true, cwd: '/repo' });
  assert.equal(handle.active, true);
  assert.deepEqual([...handlers.keys()].sort(), [
    'session_branch', 'session_compact', 'session_shutdown', 'session_switch',
    'tool_call', 'tool_result',
  ]);
  handle.router.observeToolCall(readCall('a', { path: 'a.txt' }));
  handle.router.observeToolResult(readResult('a', '{"k":1}\n', { totalLines: 1 }));
  assert.equal(handle.snapshot().structureRecords, 1);
  handlers.get('session_shutdown')[0]({});
  assert.equal(handle.snapshot().structureRecords, 0);
  assert.equal(handle.snapshot().lineCountRecords, 0);
});

test('every handler answers the host with undefined', () => {
  const handlers = new Map();
  const api = { on: (event, handler) => handlers.set(event, handler) };
  installToolRouter(api, { enabled: true, cwd: '/repo' });
  for (const [event, handler] of handlers) {
    assert.equal(handler({}), undefined, event);
  }
});

test('a plain call with nothing measured passes through and names why', () => {
  const { router, observe } = pair();
  const verdict = observe(readCall('a', { path: 'a.txt' }), readResult('a', 'hello\n', { totalLines: 1 }));
  assert.equal(verdict.code, ROUTE_CODES.PASS_THROUGH);
  assert.equal(verdict.reason, PASS_REASONS.NO_MEASURED_TARGET);
  assert.equal(router.snapshot().passNoMeasuredTarget, 1);
  assert.equal(router.snapshot().routed, 0);
});

test('a non-routable tool passes through as such', () => {
  const { router } = pair();
  const verdict = router.observeToolCall({ toolCallId: 'b', toolName: 'bash', input: { command: 'ls' } });
  assert.equal(verdict.code, ROUTE_CODES.PASS_THROUGH);
  assert.equal(verdict.reason, PASS_REASONS.NOT_A_ROUTABLE_TOOL);
  assert.equal(router.snapshot().passNotRoutable, 1);
});

test('a bounded read needs a line count an earlier result declared', () => {
  const { router, observe } = pair();
  // No prior result: the range is not compared against a guess.
  assert.equal(
    observe(readCall('a', { path: 'a.txt', offset: 0, limit: 100 })).reason,
    PASS_REASONS.NO_MEASURED_TARGET,
  );
  // A prior result declares the file has 10 lines.
  observe(readCall('b', { path: 'a.txt' }), readResult('b', 'x\n'.repeat(10), { totalLines: 10 }));
  const verdict = observe(readCall('c', { path: 'a.txt', offset: 0, limit: 100 }));
  assert.equal(verdict.code, ROUTE_CODES.BOUNDED_READ);
  assert.equal(verdict.reason, 'range_past_measured_line_count');
  assert.equal(router.snapshot().boundedRead, 1);
  // 100 requested, 10 available: 90 lines would not have been asked for.
  assert.equal(router.snapshot().boundedUnrequestedLines, 90);
});

test('a read inside the measured line count is not routed', () => {
  const { router, observe } = pair();
  observe(readCall('a', { path: 'a.txt' }), readResult('a', 'x\n'.repeat(10), { totalLines: 10 }));
  const verdict = observe(readCall('b', { path: 'a.txt', offset: 0, limit: 5 }));
  assert.equal(verdict.code, ROUTE_CODES.PASS_THROUGH);
  assert.equal(verdict.reason, PASS_REASONS.RANGE_NOT_PAST_EOF);
  assert.equal(router.snapshot().boundedRead, 0);
});

test('a range selector past the measured end is a bounded read', () => {
  const { router, observe } = pair();
  observe(readCall('a', { path: 'a.txt' }), readResult('a', 'x\n'.repeat(4), { totalLines: 4 }));
  const verdict = observe(readCall('b', { path: 'a.txt:1-200' }));
  assert.equal(verdict.code, ROUTE_CODES.BOUNDED_READ);
  // 200 requested, 4 available: 196 lines would not have been asked for.
  assert.equal(router.snapshot().boundedUnrequestedLines, 196);
});

test('local compute needs an earlier result that was actually structured', () => {
  const { optimizer, router, observe } = pair();
  // Plain text is not structured: a whole read of it is not a compute candidate.
  observe(readCall('a', { path: 'log.txt' }), readResult('a', 'a\nb\nc\n', { totalLines: 3 }));
  // Compacting keeps this from being a plain reuse, so the structure is what
  // decides — and plain text is not structured.
  optimizer.noteCompaction();
  router.noteCompaction();
  const verdict = observe(readCall('b', { path: 'log.txt' }));
  assert.equal(verdict.code, ROUTE_CODES.PASS_THROUGH);
  assert.equal(verdict.reason, PASS_REASONS.NO_OBSERVED_STRUCTURE);
  // JSON is. Compacting first keeps this from being a plain reuse, so the
  // observed structure is what decides.
  observe(readCall('c', { path: 'd.json' }), readResult('c', '{"a":1}\n', { totalLines: 1 }));
  optimizer.noteCompaction();
  router.noteCompaction();
  const structured = observe(readCall('d', { path: 'd.json' }));
  assert.equal(structured.code, ROUTE_CODES.LOCAL_COMPUTE);
  assert.equal(structured.reason, 'whole_read_of_observed_json');
  assert.equal(router.snapshot().localCompute, 1);
});

test('a table is structured, and a file name is never evidence', () => {
  const { optimizer, router, observe } = pair();
  // A brand-new `data.csv`: nothing about it has been observed, so nothing is
  // derivable. Had the router looked at the extension it would have fired here.
  assert.equal(observe(readCall('b', { path: 'data.csv' })).reason,
    PASS_REASONS.NO_MEASURED_TARGET);
  assert.equal(router.snapshot().localCompute, 0);
  // A table under a name that says nothing at all still counts.
  observe(readCall('c', { path: 'blob.bin' }), readResult('c', 'a,b\n1,2\n3,4\n', { totalLines: 3 }));
  optimizer.noteCompaction();
  router.noteCompaction();
  assert.equal(observe(readCall('d', { path: 'blob.bin' })).code, ROUTE_CODES.LOCAL_COMPUTE);
});

test('reuse is offered as a candidate and settled by the arriving result', () => {
  const { router, observe } = pair();
  observe(readCall('a', { path: 'a.txt' }), readResult('a', 'hello\n', { totalLines: 1 }));
  const twice = observe(readCall('b', { path: 'a.txt' }));
  assert.equal(twice.code, ROUTE_CODES.REUSE_CANDIDATE);
  assert.equal(twice.reason, 'earlier_result_still_in_context');
  assert.equal(router.snapshot().reuseCandidate, 1);
  // Nothing is claimed as saved until the result proves it identical.
  assert.equal(router.snapshot().reuseHeld, 0);
  observe(readCall('b2', { path: 'a.txt' }), readResult('b2', 'hello\n', { totalLines: 1 }));
  assert.equal(router.snapshot().reuseHeld, 1);
  assert.equal(router.snapshot().reuseNotHeld, 0);
});

test('a reuse candidate that comes back changed is counted as not held', () => {
  const { router, observe } = pair();
  observe(readCall('a', { path: 'a.txt' }), readResult('a', 'hello\n', { totalLines: 1 }));
  // The host appends its own repeat advisory, so the second result is not
  // byte-identical even though the request was. That is exactly the case the
  // candidate must not be counted as a saving.
  observe(readCall('b', { path: 'a.txt' }), readResult('b', 'hello\n[advisory]\n', { totalLines: 2 }));
  assert.equal(router.snapshot().reuseCandidate, 1);
  assert.equal(router.snapshot().reuseHeld, 0);
  assert.equal(router.snapshot().reuseNotHeld, 1);
});

test('a compaction makes the same request stale, so no reuse is offered', () => {
  const { optimizer, router, observe } = pair();
  observe(readCall('a', { path: 'a.txt' }), readResult('a', 'hello\n', { totalLines: 1 }));
  optimizer.noteCompaction();
  router.noteCompaction();
  const afterCompaction = observe(readCall('c', { path: 'a.txt' }));
  assert.notEqual(afterCompaction.code, ROUTE_CODES.REUSE_CANDIDATE);
  assert.equal(router.snapshot().reuseStale, 1);
});

test('the router never records a call into the optimizer it reads', () => {
  const { optimizer, router } = pair();
  router.observeToolCall(readCall('a', { path: 'a.txt' }));
  router.observeToolResult(readResult('a', 'x\n', { totalLines: 1 }));
  // The optimizer saw nothing: the router asked it a question, it did not
  // answer by writing.
  assert.equal(optimizer.snapshot().calls, 0);
  assert.equal(optimizer.snapshot().readRecords, 0);
});

test('exact search needs a literal this session already searched for', () => {
  const { router } = pair();
  const first = router.observeToolCall({ toolCallId: 'a', toolName: 'grep', input: { pattern: 'needle' } });
  assert.equal(first.code, ROUTE_CODES.PASS_THROUGH);
  assert.equal(first.reason, PASS_REASONS.NO_PRIOR_SEARCH);
  // A different scope for the same literal is a narrowing candidate.
  const second = router.observeToolCall({
    toolCallId: 'b', toolName: 'grep', input: { pattern: 'needle', path: 'src' },
  });
  assert.equal(second.code, ROUTE_CODES.EXACT_SEARCH);
  assert.equal(router.snapshot().exactSearch, 1);
});

test('a failed or directory result teaches the router nothing', () => {
  const { router, observe } = pair();
  observe(readCall('a', { path: 'a.txt' }), readResult('a', 'x\n', { totalLines: 10, isError: true }));
  observe(readCall('b', { path: 'd' }), readResult('b', '', { totalLines: 0, isDirectory: true }));
  assert.equal(router.snapshot().lineCountRecords, 0);
  assert.equal(observe(readCall('c', { path: 'a.txt', offset: 0, limit: 50 })).code,
    ROUTE_CODES.PASS_THROUGH);
});

test('a result whose call was never routed is ignored', () => {
  const { router } = pair();
  router.observeToolResult(readResult('ghost', '{"a":1}\n', { totalLines: 1 }));
  assert.equal(router.snapshot().structureRecords, 0);
});

test('the state is bounded and the eviction is counted', () => {
  const router = createToolRouter({ cwd: '/repo', platform: 'linux', limits: { targets: 2 } });
  for (let index = 0; index < 5; index += 1) {
    const id = 'c' + index;
    router.observeToolCall(readCall(id, { path: id + '.txt' }));
    router.observeToolResult(readResult(id, '{"a":1}\n', { totalLines: 1 }));
  }
  const snapshot = router.snapshot();
  assert.ok(snapshot.lineCountRecords <= 2);
  assert.ok(snapshot.structureRecords <= 2);
  assert.ok(snapshot.evicted > 0);
});

test('the snapshot carries no target, no path and no literal', () => {
  const { router, observe } = pair();
  observe(readCall('a', { path: '/secret/customer-list.csv' }),
    readResult('a', 'a,b\n1,2\n', { totalLines: 2 }));
  router.observeToolCall({ toolCallId: 'b', toolName: 'grep', input: { pattern: 'api_key_sk_live' } });
  const text = JSON.stringify(router.snapshot());
  for (const forbidden of ['customer', 'secret', 'api_key', 'sk_live', 'csv']) {
    assert.equal(text.includes(forbidden), false, forbidden);
  }
});

test('the limits are the documented ones', () => {
  assert.deepEqual(ROUTER_LIMITS, {
    targets: 128, searches: 64, observations: 256, digestChars: 32,
  });
});

test('a malformed event is counted, not thrown', () => {
  const router = createToolRouter({ cwd: '/repo', platform: 'linux' });
  assert.equal(router.observeToolCall(null).reason, PASS_REASONS.UNPARSED);
  assert.equal(router.observeToolCall({}).reason, PASS_REASONS.UNPARSED);
  assert.equal(router.observeToolCall({ toolCallId: 'a', toolName: 'read', input: 'nope' }).reason,
    PASS_REASONS.UNPARSED);
  assert.equal(router.observeToolResult(null), undefined);
});
