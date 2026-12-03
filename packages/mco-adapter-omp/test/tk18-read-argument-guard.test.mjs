import assert from 'node:assert/strict';
import test from 'node:test';

import {
  GUARD_REASONS,
  correctionFor,
  installReadArgumentGuard,
  judgeReadCall,
} from '../src/tk18-read-argument-guard.js';

/** A minimal host: collects handlers, lets a test drive them. */
function fakeHost() {
  const handlers = new Map();
  return {
    on(event, handler) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    emit(event, payload) {
      return (handlers.get(event) ?? []).map((handler) => handler(payload, {}));
    },
  };
}

function call(toolCallId, toolName, input) {
  return { type: 'tool_call', toolCallId, toolName, input };
}

test('an undeclared read argument is refused with the valid syntax named', () => {
  const verdict = judgeReadCall(call('c1', 'read', { i: 'why', path: 'a.js', offset: 10, limit: 5 }), new Set());
  assert.equal(verdict.action, 'refuse');
  assert.equal(verdict.reason, GUARD_REASONS.UNSUPPORTED_ARGUMENT);
  assert.deepEqual(verdict.argument, ['offset', 'limit']);
  const reason = correctionFor(verdict.argument);
  // The correction must name the syntax the caller has to use, and must not
  // invent a range: which lines were meant is exactly what is unknown.
  assert.match(reason, /path\/to\/file\.js:50-100/);
  assert.match(reason, /:50-/);
  assert.match(reason, /offset and limit are not supported/);
});

test('one unsupported argument still refuses and names only that argument', () => {
  const only = judgeReadCall(call('c1', 'read', { path: 'a.js', limit: 5 }), new Set());
  assert.equal(only.action, 'refuse');
  assert.deepEqual(only.argument, ['limit']);
  assert.match(correctionFor(only.argument), /is not supported/);
});

test('a valid read passes through, with a selector or without', () => {
  assert.equal(judgeReadCall(call('c1', 'read', { path: 'a.js' }), new Set()).action, 'pass');
  assert.equal(judgeReadCall(call('c2', 'read', { path: 'a.js:10-20' }), new Set()).action, 'pass');
  assert.equal(judgeReadCall(call('c3', 'read', { i: 'reason' }), new Set()).action, 'pass');
});

test('other tools are never touched', () => {
  for (const toolName of ['bash', 'grep', 'glob', 'find', 'edit', 'eval']) {
    const verdict = judgeReadCall(call('c1', toolName, { offset: 1, limit: 2 }), new Set());
    assert.equal(verdict.action, 'pass', toolName);
  }
});

test('the decision depends only on the two proven-unsupported names', () => {
  // Every OMP call carries `i`; that must not switch the guard off, or it would
  // never fire in a real session.
  const withIntent = judgeReadCall(call('c1', 'read', { i: 'reason', path: 'a.js', offset: 3 }), new Set());
  assert.equal(withIntent.action, 'refuse');
  assert.deepEqual(withIntent.argument, ['offset']);
  // An unrelated extra key does not turn a refutable call into a pass either.
  const extra = judgeReadCall(call('c2', 'read', { path: 'a.js', limit: 3, somethingNew: true }), new Set());
  assert.equal(extra.action, 'refuse');
});

test('a malformed or non-object input passes through instead of throwing', () => {
  assert.equal(judgeReadCall(call('c1', 'read', null), new Set()).action, 'pass');
  assert.equal(judgeReadCall(call('c2', 'read', []), new Set()).action, 'pass');
  assert.equal(judgeReadCall(call('c3', 'read', 'a.js'), new Set()).action, 'pass');
  assert.equal(judgeReadCall({ toolName: 'read' }, new Set()).action, 'pass');
});

test('a call id is refuted at most once, so a repeat cannot loop', () => {
  const refuted = new Set();
  const event = call('same-id', 'read', { path: 'a.js', offset: 1 });
  assert.equal(judgeReadCall(event, refuted).action, 'refuse');
  // The host re-delivers the same id only if the model resubmits it; the guard
  // answers once and then lets the host settle it.
  assert.equal(judgeReadCall(event, refuted).action, 'pass');
  // A new id — the ordinary retry — is refuted again, exactly once.
  assert.equal(judgeReadCall(call('new-id', 'read', { path: 'a.js', offset: 1 }), refuted).action, 'refuse');
});

test('the refuted set is bounded, so a long session cannot grow it without limit', () => {
  const refuted = new Set();
  const bound = 3;
  for (let index = 0; index < 10; index += 1) {
    judgeReadCall(call('id-' + index, 'read', { path: 'a.js', offset: 1 }), refuted, bound);
    assert.ok(refuted.size <= bound);
  }
});

test('the installed guard answers the host with a refusal only for the proven case', () => {
  const host = fakeHost();
  const installed = installReadArgumentGuard(host, { enabled: true });
  assert.equal(installed.active, true);

  const [refusal] = host.emit('tool_call', call('c1', 'read', { path: 'a.js', offset: 4 }));
  assert.equal(refusal.block, true);
  assert.match(refusal.reason, /not supported/);

  // A valid call must return `undefined` — anything else would be a change the
  // host could act on for a call this guard has no business touching.
  const [passthrough] = host.emit('tool_call', call('c2', 'read', { path: 'a.js' }));
  assert.equal(passthrough, undefined);

  const [otherTool] = host.emit('tool_call', call('c3', 'bash', { command: 'ls', offset: 1 }));
  assert.equal(otherTool, undefined);

  const snapshot = installed.snapshot();
  assert.equal(snapshot.calls, 3);
  assert.equal(snapshot.refused, 1);
  assert.equal(snapshot.passed, 2);
});

test('the guard is off unless the opt-in is exactly true', () => {
  for (const options of [undefined, {}, { enabled: false }, { enabled: 'true' }, { enabled: 1 }]) {
    const host = fakeHost();
    const installed = installReadArgumentGuard(host, options);
    assert.equal(installed.active, false);
    assert.equal(installed.snapshot(), null);
    assert.deepEqual(host.emit('tool_call', call('c1', 'read', { path: 'a.js', offset: 1 })), []);
  }
});

test('a session boundary drops the refuted set', () => {
  const host = fakeHost();
  const installed = installReadArgumentGuard(host, { enabled: true });
  host.emit('tool_call', call('c1', 'read', { path: 'a.js', offset: 1 }));
  assert.equal(installed.snapshot().refuted, 1);
  host.emit('session_shutdown', {});
  assert.equal(installed.snapshot().refuted, 0);
});

test('the snapshot carries counters only, never a path or an argument', () => {
  const host = fakeHost();
  const installed = installReadArgumentGuard(host, { enabled: true });
  host.emit('tool_call', call('c1', 'read', { path: 'secret/path.js', offset: 7 }));
  const serialised = JSON.stringify(installed.snapshot());
  assert.equal(serialised.includes('secret'), false);
  assert.equal(serialised.includes('path.js'), false);
  assert.equal(serialised.includes('offset'), false);
});
