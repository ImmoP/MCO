/**
 * TK-14-R5 — the **readiness proof** of an arm.
 *
 * The third live run of the 15.11.2026 read the task's log three times.
 * The first two calls returned the **readiness placeholder** of a
 * supervised service — `NOT ready — readiness timed out after 1s` — and
 * not the file. Nothing in the run said so: the arm looked like it was
 * working while the payload never arrived.
 *
 * The pilot now proves the task's bytes **before** the model runs. The
 * proof is deterministic: it reads the file back from the arm's own
 * workspace and compares it with the task. It never waits, never retries
 * and never sleeps.
 *
 * **No test in this file calls a provider.**
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  PILOT_CODES,
  liveRun,
  proveTaskReadiness,
} from '../../../scripts/real-model-pilot.mjs';

/**
 * A **task** with its declared bytes and digest.
 *
 * @returns {object} the task
 */
function aTask() {
  const content = 'FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n';
  const bytes = Buffer.from(content, 'utf8');
  return {
    kind: 'answer',
    name: 'test-run.log',
    file: 'test-run.log',
    content,
    prompt: 'read it',
    criterion: 'the answer names the failure',
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

/**
 * A **workspace** which carries the task's file.
 *
 * @param {object|null} content what to write, or `null` for no file at all
 * @returns {Promise<{ workspace: string, cleanup: () => Promise<void> }>}
 */
async function aWorkspace(content) {
  const workspace = await mkdtemp(join(tmpdir(), 'mco-r5-readiness-'));
  if (content !== null) {
    await writeFile(join(workspace, 'test-run.log'), content, 'utf8');
  }
  return {
    workspace,
    cleanup: () => rm(workspace, { recursive: true, force: true }).catch(() => {}),
  };
}

test('the readiness proof accepts a workspace which carries the task\'s bytes', async () => {
  const task = aTask();
  const { workspace, cleanup } = await aWorkspace(task.content);
  try {
    const proof = await proveTaskReadiness(workspace, task);
    assert.equal(proof.ok, true);
    assert.equal(proof.bytes, task.bytes);
    assert.equal(proof.sha256, task.sha256);
  } finally {
    await cleanup();
  }
});

test('the readiness proof refuses a workspace without the task\'s file', async () => {
  const task = aTask();
  const { workspace, cleanup } = await aWorkspace(null);
  try {
    const proof = await proveTaskReadiness(workspace, task);
    assert.equal(proof.ok, false);
    assert.equal(proof.bytes, null);
    assert.match(proof.reason, /could not be read/);
  } finally {
    await cleanup();
  }
});

test('the readiness proof refuses a workspace with the wrong bytes', async () => {
  const task = aTask();
  const { workspace, cleanup } = await aWorkspace('something else entirely\n');
  try {
    const proof = await proveTaskReadiness(workspace, task);
    assert.equal(proof.ok, false);
    assert.match(proof.reason, /does not carry the task's bytes/);
    assert.notEqual(proof.sha256, task.sha256);
  } finally {
    await cleanup();
  }
});

test('the readiness proof refuses a workspace with a truncated file', async () => {
  const task = aTask();
  const { workspace, cleanup } = await aWorkspace(task.content.slice(0, 10));
  try {
    const proof = await proveTaskReadiness(workspace, task);
    assert.equal(proof.ok, false);
    assert.match(proof.reason, /does not carry the task's bytes/);
  } finally {
    await cleanup();
  }
});

test('the readiness proof is deterministic: it decides without waiting', async () => {
  const task = aTask();
  const { workspace, cleanup } = await aWorkspace(task.content);
  try {
    const started = Date.now();
    const first = await proveTaskReadiness(workspace, task);
    const second = await proveTaskReadiness(workspace, task);
    const elapsed = Date.now() - started;
    assert.deepEqual(first, second);
    assert.equal(elapsed < 1000, true, 'the proof must not wait');
  } finally {
    await cleanup();
  }
});

test('a run which starts an arm records the arm\'s readiness proof', async () => {
  const report = await liveRun({
    mode: 'live',
    e3Approval: 'offline-test-token',
    humanE3Approved: true,
    budgetUsd: 1,
    maxRequests: 20,
    ompExe: 'C:/nonexistent/omp.exe',
    model: 'manifest/minimax/MiniMax-M3-subscription',
    accessModel: 'flat_rate',
    endpoint: 'https://provider.example/v1',
    taskCount: 1,
    runner: async () => ({
      ok: false,
      latencyMs: 1,
      code: PILOT_CODES.OMP_FAILED,
      exitCode: 1,
      output: '',
      usage: {
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
        costUsd: null,
      },
    }),
  });
  assert.equal(report.abort.triggered, true);
  assert.equal(report.abort.code, PILOT_CODES.OMP_FAILED);
  assert.equal(Array.isArray(report.readiness), true);
  assert.equal(report.readiness.length, 1);
  assert.equal(report.readiness[0].ok, true);
  assert.equal(report.readiness[0].arm, 'bypass');
  assert.equal(report.readiness[0].bytes > 0, true);
});
