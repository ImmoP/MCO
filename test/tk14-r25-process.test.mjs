#!/usr/bin/env node
/**
 * TK-14 / R25 — managed child-process lifecycle tests.
 *
 * Every child is a synthetic local Node process. The process-tree test uses
 * only a test-owned directory under the operating system's temporary area.
 *
 * @module test/tk14-r25-process.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { runManagedProcess } from '../scripts/tk14-r25-process.mjs';

const node = process.execPath;

function nodeCommand(source, ...args) {
  return {
    command: node,
    args: ['--input-type=module', '-e', source, ...args],
  };
}

async function waitForFile(file, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      await access(file);
      return;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`timed out waiting for ${file}`);
}

test('TK-14-R25: a managed process captures normal completion', async () => {
  const result = await runManagedProcess({
    ...nodeCommand("process.stdout.write('out'); process.stderr.write('err')"),
    maxWallClockMs: 2_000,
    maxOutputBytes: 1_024,
    graceMs: 100,
  });

  assert.equal(result.outcome, 'exit');
  assert.equal(result.exitCode, 0);
  assert.equal(result.exitSignal, null);
  assert.equal(result.stdout, 'out');
  assert.equal(result.stderr, 'err');
  assert.equal(result.error, null);
});

test('TK-14-R25: AbortSignal cancellation waits for the child to close', async () => {
  const controller = new AbortController();
  const pending = runManagedProcess({
    ...nodeCommand('setInterval(() => {}, 1_000)'),
    maxWallClockMs: 5_000,
    signal: controller.signal,
    graceMs: 50,
  });
  setTimeout(() => controller.abort(), 50);

  const result = await pending;
  assert.equal(result.outcome, 'abort');
  assert.ok(result.exitCode !== null || result.exitSignal !== null);
});

test('TK-14-R25: wall-clock expiry is reported as a timeout', async () => {
  const result = await runManagedProcess({
    maxWallClockMs: 50,
    ...nodeCommand('setInterval(() => {}, 1_000)'),
    maxOutputBytes: 1_024,
    graceMs: 50,
  });

  assert.equal(result.outcome, 'timeout');
  assert.ok(result.exitCode !== null || result.exitSignal !== null);
});

test('TK-14-R25: exceeding the bounded capture terminates the child', async () => {
  const result = await runManagedProcess({
    ...nodeCommand("process.stdout.write('0123456789'); setInterval(() => {}, 1_000)"),
    maxWallClockMs: 2_000,
    maxOutputBytes: 4,
    graceMs: 50,
  });

  assert.equal(result.outcome, 'output-limit');
  assert.equal(Buffer.byteLength(result.stdout), 4);
  assert.ok(result.outputBytes > 4);
});

test('TK-14-R25: spawn failure has its own outcome', async () => {
  const missing = path.join(tmpdir(), `mco-r25-missing-${process.pid}-${Date.now()}`);
  const result = await runManagedProcess({
    command: missing,
    args: [],
    maxWallClockMs: 2_000,
    maxOutputBytes: 1_024,
    graceMs: 50,
  });

  assert.equal(result.outcome, 'spawn-error');
  assert.equal(result.exitCode, null);
  assert.equal(result.error?.code, 'ENOENT');
});

test('TK-14-R25: cancellation terminates a spawned descendant before settling', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r25-process-'));
  const startedMarker = path.join(root, 'descendant-started');
  const escapedMarker = path.join(root, 'descendant-escaped');
  const controller = new AbortController();
  const descendant = [
    "import { writeFileSync } from 'node:fs'",
    'const [started, escaped] = process.argv.slice(1)',
    "writeFileSync(started, 'started')",
    "setTimeout(() => writeFileSync(escaped, 'escaped'), 2_000)",
  ].join(';');
  const parent = [
    "import { spawn } from 'node:child_process'",
    'const [started, escaped, source] = process.argv.slice(1)',
    'const child = spawn(process.execPath, [\'--input-type=module\', \'-e\', source, started, escaped], { stdio: \'ignore\' })',
    'child.unref()',
    'setInterval(() => {}, 1_000)',
  ].join(';');

  try {
    const pending = runManagedProcess({
      ...nodeCommand(parent, startedMarker, escapedMarker, descendant),
      maxWallClockMs: 10_000,
      maxOutputBytes: 1_024,
      signal: controller.signal,
      graceMs: 100,
    });

    await waitForFile(startedMarker);
    controller.abort();
    const result = await pending;
    assert.equal(result.outcome, 'abort');

    // The descendant writes its marker long after the abort: if the tree
    // were still alive, the marker would appear.
    await new Promise((resolve) => setTimeout(resolve, 2_500));
    await assert.rejects(access(escapedMarker), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R25: an inherited pipe held by a grandchild does not suspend the call', async () => {
  // `close` fires only when the child ended **and** every stdio stream reached
  // EOF. A grandchild which inherited the pipe keeps that EOF from arriving, so
  // a call which waited for `close` alone stayed pending for ever although the
  // process the caller asked for had exited. That is not a slow child; it is a
  // hang with no error and no timeout — and under the aggregate runner it ate
  // the whole run.
  const source = [
    "import { spawn } from 'node:child_process'",
    // The grandchild inherits the parent's stdout/stderr pipes and survives it.
    "spawn(process.execPath, ['-e', 'setTimeout(()=>{}, 6000)'], { detached: true, stdio: 'inherit' }).unref()",
    'setInterval(() => {}, 1_000)',
  ].join(';');
  const controller = new AbortController();
  const startedAt = Date.now();
  setTimeout(() => controller.abort(), 100);
  const result = await runManagedProcess({
    ...nodeCommand(source),
    maxWallClockMs: 8_000,
    signal: controller.signal,
    graceMs: 50,
  });
  assert.equal(result.outcome, 'abort');
  assert.ok(
    Date.now() - startedAt < 4_000,
    'the call must settle on the process exit, not on the pipe EOF',
  );
});
