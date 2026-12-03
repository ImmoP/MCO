/**
 * TK-14-R7 — the **structured trace** of an agent arm.
 *
 * The trace is the answer to the fourth live run's lost diagnosis. It
 * must therefore carry the facts a reader needs — and it must carry
 * **nothing else**: no content, no argument value, no store reference.
 *
 * These tests prove both halves: the facts are there, and the forbidden
 * material is not.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TRACE_UNKNOWN,
  buildArmTrace,
} from '../../../scripts/tk14-arm-trace.mjs';

/* ===================================================================== *
 * The helpers.
 * ===================================================================== */

/**
 * One **assistant turn** with a tool call and a provider-reported usage.
 *
 * @param {object} options
 * @returns {object} the session entry
 */
function assistantTurn({
  id = 'call-1',
  tool = 'bash',
  args = {},
  input = 100,
  output = 20,
  cacheRead = 5,
  stopReason = 'toolUse',
  errorMessage = null,
} = {}) {
  return {
    type: 'message',
    message: {
      role: 'assistant',
      content: [{ type: 'toolCall', id, name: tool, arguments: args }],
      usage: {
        input,
        output,
        cacheRead,
        cacheWrite: 0,
        totalTokens: input + output + cacheRead,
      },
      stopReason,
      errorMessage,
    },
  };
}

/**
 * One **tool result** of the host.
 *
 * @param {string} id the call id it belongs to
 * @param {string} text the text the agent received
 * @returns {object} the session entry
 */
function toolResult(id, text) {
  return {
    type: 'message',
    message: {
      role: 'toolResult',
      toolCallId: id,
      content: [{ type: 'text', text }],
    },
  };
}

/**
 * The **session file** of an arm.
 *
 * @param {object[]} entries the entries
 * @returns {string[]} the file contents
 */
function session(entries) {
  return [`${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`];
}

/**
 * The **extension's report** of an arm.
 *
 * @param {object} diagnosis the counters
 * @returns {object} the report
 */
function extension(diagnosis) {
  return { diagnosis };
}

/* ===================================================================== *
 * The calls.
 * ===================================================================== */

test('the trace names the tool, the argument keys and the result length', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      assistantTurn({ args: { i: 'reading the log', command: 'cat test-run.log', timeout: 30 } }),
      toolResult('call-1', 'FAIL  test/parser/tokenizer.test.ts\n'),
    ]),
  });
  assert.equal(trace.calls.length, 1);
  const call = trace.calls[0];
  assert.equal(call.tool, 'bash');
  const expected = Buffer.byteLength('FAIL  test/parser/tokenizer.test.ts\n', 'utf8');
  assert.deepEqual(call.argumentKeys, ['command', 'i', 'timeout']);
  assert.equal(call.resultBytes, expected);
  assert.equal(call.supervised, false);
  assert.equal(call.compressed, false);
  assert.equal(call.shaken, false);
});

test('the trace never carries an argument value', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      assistantTurn({
        args: {
          i: 'reading the log',
          command: 'cat test-run.log',
          reference: '[mco-ref:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef:tool-result:1125:0f0f0f00-0000-4000-8000-f99b2f84bf21:946d947904800e93e613c73163d3f95d09abc9afe815d9e7f123017608c63bf9]',
        },
      }),
    ]),
  });
  const serialised = JSON.stringify(trace);
  assert.equal(serialised.includes('0123456789abcdef'), false, 'no reference may be carried');
  assert.equal(serialised.includes('test-run.log'), false, 'no argument value may be carried');
  // The **key** is carried, though: the shape of the call is evidence.
  assert.deepEqual(trace.calls[0].argumentKeys, ['command', 'i', 'reference']);
});

test('the command summary names the program and the flags, never the arguments', () => {
  const trace = buildArmTrace({
    arm: 'bypass',
    sessionFiles: session([
      assistantTurn({ args: { command: 'head -50 /secret/path/test-run.log' } }),
    ]),
  });
  const command = trace.calls[0].command;
  assert.equal(command.program, 'head');
  assert.deepEqual(command.flags, ['-50']);
  assert.equal(JSON.stringify(trace).includes('/secret/path'), false);
});

test('a supervised call is recognised as one', () => {
  const trace = buildArmTrace({
    arm: 'bypass',
    sessionFiles: session([
      assistantTurn({
        args: {
          command: 'cat test-run.log',
          name: 'read-test-log',
          ready: { log: '', port: 1, host: '127.0.0.1', timeout: 1 },
        },
      }),
      toolResult('call-1', 'read-test-log: starting pid=1\nNOT ready — readiness timed out after 1s.'),
    ]),
  });
  assert.equal(trace.calls[0].supervised, true);
  assert.deepEqual(trace.calls[0].argumentKeys, ['command', 'name', 'ready']);
  assert.equal(trace.calls[0].resultBytes < 1024, true, 'the placeholder is small');
});

test('a compressed result is named by its marker family', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      assistantTurn({ args: { command: 'cat test-run.log' } }),
      toolResult('call-1', '[mco-log-summary:v1 lines=919 kept=271 omitted=648]\nFAIL  test/parser/tokenizer.test.ts\n'),
    ]),
  });
  assert.equal(trace.calls[0].compressed, true);
  assert.equal(trace.calls[0].marker, 'mco-log-summary:v1');
  assert.equal(trace.calls[0].resultBytes < 39325, true);
});

test('a shaken result is recognised and its token count is reported', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      assistantTurn({ args: { command: 'cat test-run.log' } }),
      toolResult('call-1', '[shaken ~2476 tokens — recover: artifact://1 (region 1)]'),
    ]),
  });
  assert.equal(trace.calls[0].shaken, true);
  assert.equal(trace.calls[0].shakenTokens, 2476);
  assert.equal(trace.calls[0].marker, 'shaken');
  assert.deepEqual(trace.compaction.methods, ['shake']);
  assert.equal(trace.compaction.events, 1);
});

test('the host threshold and context size are unknown, not guessed', () => {
  const trace = buildArmTrace({ arm: 'mco', sessionFiles: session([]) });
  assert.equal(trace.compaction.thresholdTokens, null);
  assert.equal(trace.compaction.contextTokens, null);
});

/* ===================================================================== *
 * The usage.
 * ===================================================================== */

test('the usage of the arm is complete when the provider reported everything', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      assistantTurn({ input: 2514, output: 157, cacheRead: 128 }),
      assistantTurn({ id: 'call-2', input: 163, output: 157, cacheRead: 2688 }),
    ]),
  });
  assert.equal(trace.usage.observations, 2);
  assert.equal(trace.usage.complete, true);
  assert.equal(trace.usage.withoutInput, 0);
  assert.equal(trace.usage.inputTokens, 2677);
  assert.equal(trace.usage.outputTokens, 314);
  assert.equal(trace.usage.cacheReadTokens, 2816);
  assert.equal(trace.turns[0].complete, true);
  assert.equal(trace.turns[0].totalTokens, 2799);
});

test('an unreported figure stays unreported', () => {
  const turn = assistantTurn({ input: 10, output: 20, cacheRead: 0 });
  delete turn.message.usage.input;
  const trace = buildArmTrace({ arm: 'mco', sessionFiles: session([turn]) });
  assert.equal(trace.usage.observations, 1);
  assert.equal(trace.usage.withoutInput, 1);
  assert.equal(trace.usage.complete, false);
  assert.equal(trace.turns[0].input, null);
});

test('a turn which the host discarded is recorded with its reason', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      {
        type: 'message',
        message: {
          role: 'assistant',
          content: [],
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 },
          stopReason: 'error',
          errorMessage: 'Thinking loop detected: the model repeated near-identical content.',
          retryRecovery: { kind: 'auto-retry', status: 'superseded', attempt: 1 },
        },
      },
    ]),
  });
  assert.equal(trace.turns.length, 1);
  assert.equal(trace.turns[0].stopReason, 'error');
  assert.equal(trace.turns[0].retryAttempt, 1);
  assert.equal(trace.turns[0].retryStatus, 'superseded');
  assert.match(trace.turns[0].errorMessage, /Thinking loop detected/);
});

/* ===================================================================== *
 * The hook and the restore.
 * ===================================================================== */

test('the hook counters are carried over, including the strategy and the reasons', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([assistantTurn({ args: { command: 'cat test-run.log' } })]),
    extensionReport: extension({
      toolResultsObserved: 3,
      compressionEligible: 1,
      compressionAttempted: 1,
      compressionApplied: 0,
      bypassReasons: { MCO_DIAG_BELOW_MINIMUM_SIZE: 2 },
      coreReasons: { MCO_COMPRESS_UNCLASSIFIED: 1 },
      strategyIds: ['log-build'],
      storeWritesConfirmed: 0,
      referencesPublished: 0,
      restoreCalls: 0,
      restoreSuccesses: 0,
      restoreFailures: 0,
      events: [{ tool: 'bash', bytes: 39325 }],
      eventsDropped: 0,
    }),
  });
  assert.equal(trace.hook.toolResultsObserved, 3);
  assert.deepEqual(trace.hook.bypassReasons, { MCO_DIAG_BELOW_MINIMUM_SIZE: 2 });
  assert.deepEqual(trace.hook.coreReasons, { MCO_COMPRESS_UNCLASSIFIED: 1 });
  assert.deepEqual(trace.hook.strategyIds, ['log-build']);
  assert.deepEqual(trace.hook.events, [{ tool: 'bash', bytes: 39325 }]);
  assert.equal(trace.restore.status, 'not_called');
});

test('without an extension report the hook is unknown, not empty', () => {
  const trace = buildArmTrace({ arm: 'mco', sessionFiles: session([assistantTurn()]) });
  assert.equal(trace.hook, null);
  assert.equal(trace.restore.status, TRACE_UNKNOWN);
  assert.equal(trace.restore.calls, null);
  assert.equal(trace.coverage.hookObserved, null);
  assert.equal(trace.coverage.allObserved, null);
});

test('the coverage tells a hook which saw everything from one which did not', () => {
  const seen = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      assistantTurn({ id: 'call-1' }),
      assistantTurn({ id: 'call-2' }),
    ]),
    extensionReport: extension({ toolResultsObserved: 2 }),
  });
  assert.equal(seen.coverage.sessionCalls, 2);
  assert.equal(seen.coverage.hookObserved, 2);
  assert.equal(seen.coverage.allObserved, true);

  const unseen = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([
      assistantTurn({ id: 'call-1' }),
      assistantTurn({ id: 'call-2' }),
    ]),
    extensionReport: extension({ toolResultsObserved: 0 }),
  });
  assert.equal(unseen.coverage.allObserved, false);
});

test('a refused restore is named as such', () => {
  const trace = buildArmTrace({
    arm: 'mco',
    sessionFiles: session([assistantTurn()]),
    extensionReport: extension({
      restoreCalls: 2,
      restoreSuccesses: 0,
      restoreFailures: 2,
    }),
  });
  assert.equal(trace.restore.calls, 2);
  assert.equal(trace.restore.failures, 2);
  assert.equal(trace.restore.status, 'refused');
});

/* ===================================================================== *
 * The rule.
 * ===================================================================== */

test('an empty session is an empty trace, not a broken one', () => {
  const trace = buildArmTrace({ arm: 'bypass', sessionFiles: [] });
  assert.deepEqual(trace.calls, []);
  assert.deepEqual(trace.turns, []);
  assert.equal(trace.usage.observations, 0);
  assert.equal(trace.usage.complete, true);
  assert.equal(trace.hook, null);
});

test('a session which was cut in half still yields the turns it did record', () => {
  const broken = `${JSON.stringify(assistantTurn({ input: 10, output: 1, cacheRead: 0 }))}\n{"type":"message","mes`;
  const trace = buildArmTrace({ arm: 'mco', sessionFiles: [broken] });
  assert.equal(trace.usage.observations, 1);
  assert.equal(trace.usage.inputTokens, 10);
});
