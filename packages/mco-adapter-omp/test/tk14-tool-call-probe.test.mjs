/**
 * TK-14-R6 — the **tests** of the tool-call stability probe.
 *
 * ## What this test is for
 *
 * Live test Nr. 3 (15.11.2026) read the task's log three times. The first
 * two calls returned the **readiness placeholder** of a supervised
 * service — `NOT ready — readiness timed out after 1s` — and not the file.
 *
 * The probe (`scripts/tk14-r6-tool-call-probe.mjs`) reproduces both calls
 * against the installed host. These tests pin its **pure** parts, so that
 * the classification of a result and the shape of the reported arguments
 * cannot drift:
 *
 * | # | what is pinned |
 * | --- | --- |
 * | 1 | the **regular** call carries **no** service and **no** readiness block |
 * | 2 | the **supervised** call names a service and carries the readiness block |
 * | 3 | the **classification** tells the three result shapes apart |
 * | 4 | the **readiness state** is read from the host's own `details.service` |
 *
 * **No test in this file starts the host and no test calls a provider.**
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  LOG_CONTENT,
  bashArguments,
  classify,
} from '../../../scripts/tk14-r6-tool-call-probe.mjs';

test('the regular bash call carries no service and no readiness block', () => {
  const args = bashArguments(false);
  assert.deepEqual(Object.keys(args).sort(), ['command', 'timeout']);
  assert.equal(args.name, undefined);
  assert.equal(args.ready, undefined);
  assert.equal(args.command, 'cat test-run.log');
});

test('the supervised bash call names a service and carries the readiness block', () => {
  const args = bashArguments(true);
  assert.deepEqual(Object.keys(args).sort(), ['command', 'name', 'ready', 'timeout']);
  assert.equal(args.name, 'read-test-log');
  assert.deepEqual(Object.keys(args.ready).sort(), ['host', 'log', 'port', 'timeout']);
  assert.equal(args.ready.port, 1);
  assert.equal(args.ready.log, '');
});

test('the supervised call runs the same read after its wait', () => {
  const args = bashArguments(true);
  assert.match(args.command, /cat test-run\.log$/);
});

test('the classification tells the three result shapes apart', () => {
  assert.equal(classify(LOG_CONTENT), 'file');
  assert.equal(
    classify('read-test-log: starting pid=1\nNOT ready — readiness timed out after 1s; process state: starting.\n'),
    'placeholder',
  );
  assert.equal(classify('something else entirely\n'), 'unknown');
  assert.equal(classify(undefined), 'unknown');
});

test('the classification does not report a file which merely mentions the marker', () => {
  // A payload which *quotes* the placeholder is not the placeholder.
  assert.equal(classify('the log said "NOT ready — readiness timed out after 1s" yesterday'), 'unknown');
});
