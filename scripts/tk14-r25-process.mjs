#!/usr/bin/env node
/**
 * TK-14 / R25 — bounded, descendant-aware child-process execution.
 *
 * The target is always spawned directly (never through a shell). On POSIX it
 * leads a detached process group; on Windows `taskkill` addresses its process
 * tree. A controlled stop is graceful first and forceful after `graceMs`.
 * The returned promise does not settle until the target's `close` event and
 * the process-tree termination sequence have both completed.
 *
 * @module scripts/tk14-r25-process
 */

import { spawn } from 'node:child_process';
import path from 'node:path';

const DEFAULT_MAX_WALL_CLOCK_MS = 30_000;
const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;
const DEFAULT_GRACE_MS = 1_000;

export const MANAGED_PROCESS_REASONS = Object.freeze({
  EXIT: 'exit',
  SPAWN_ERROR: 'spawn-error',
  TIMEOUT: 'timeout',
  OUTPUT_LIMIT: 'output-limit',
  ABORT: 'abort',
});

function finiteNumber(name, value, fallback, { allowZero = false } = {}) {
  const actual = value ?? fallback;
  const lowerBound = allowZero ? 0 : Number.EPSILON;
  if (!Number.isFinite(actual) || actual < lowerBound) {
    throw new RangeError(`${name} must be a finite ${allowZero ? 'non-negative' : 'positive'} number`);
  }
  return actual;
}

function taskkillPath() {
  const systemRoot = process.env.SystemRoot;
  return systemRoot ? path.join(systemRoot, 'System32', 'taskkill.exe') : 'taskkill.exe';
}

/**
 * Run one `taskkill` operation without a shell. Its own lifetime is bounded so
 * an operating-system utility failure cannot keep the managed call pending.
 */
function runTaskkill(pid, force, helperTimeoutMs) {
  return new Promise((resolve) => {
    let helper;
    try {
      helper = spawn(taskkillPath(), [
        '/PID', String(pid),
        '/T',
        ...(force ? ['/F'] : []),
      ], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
    } catch {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      helper.off('error', finish);
      helper.off('close', finish);
      resolve();
    };
    const timer = setTimeout(() => {
      helper.kill('SIGKILL');
      finish();
    }, helperTimeoutMs);
    helper.once('error', finish);
    helper.once('close', finish);
  });
}

/**
 * Whether a process still exists.
 *
 * @param {number} pid the process identifier
 * @returns {boolean} whether the process exists
 */
function processExists(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

/**
 * Kills a process tree and waits until the tree is gone.
 *
 * The wait matters: a caller which returns while a descendant still runs
 * hands the machine a process nobody accounts for. The forced pass runs
 * after the grace period, and the wait is bounded so an unkillable
 * process cannot keep the caller pending forever.
 */
async function signalProcessTree(pid, force, helperTimeoutMs) {
  if (!pid) return;
  if (process.platform === 'win32') {
    await runTaskkill(pid, force, helperTimeoutMs);
    return;
  }

  try {
    process.kill(-pid, force ? 'SIGKILL' : 'SIGTERM');
  } catch (error) {
    // ESRCH means the process group has already disappeared, which is the
    // desired state. Other signal failures are reflected by the target's
    // eventual close/error lifecycle rather than masking that lifecycle.
    if (error?.code !== 'ESRCH') {
      try {
        process.kill(pid, force ? 'SIGKILL' : 'SIGTERM');
      } catch {
        // The close event remains the authoritative lifecycle boundary.
      }
    }
  }
}

/**
 * Waits until a process is gone.
 *
 * @param {number} pid the process identifier
 * @param {number} timeoutMs the maximum wait
 * @returns {Promise<boolean>} whether the process is gone
 */
async function waitForExit(pid, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!processExists(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !processExists(pid);
}

function errorView(error) {
  if (!error) return null;
  return {
    name: error.name ?? 'Error',
    message: error.message ?? String(error),
    code: error.code ?? null,
    errno: error.errno ?? null,
    syscall: error.syscall ?? null,
    path: error.path ?? null,
  };
}

function capturedText(chunks, bytes) {
  if (bytes === 0) return '';
  return Buffer.concat(chunks, bytes).toString('utf8');
}

/**
 * Spawns and manages a child process.
 *
 * @param {object} options
 * @param {string} options.command executable path or name
 * @param {string[]} [options.args=[]] argument vector
 * @param {string|URL} [options.cwd] working directory
 * @param {NodeJS.ProcessEnv} [options.env] complete child environment
 * @param {number} [options.maxWallClockMs=30000]
 * @param {number} [options.maxOutputBytes=1048576] combined capture bound
 * @param {AbortSignal} [options.signal]
 * @param {number} [options.graceMs=1000]
 * @returns {Promise<object>} a result whose `reason`/`outcome` is one of
 * `exit`, `spawn-error`, `timeout`, `output-limit`, or `abort`
 */
export async function runManagedProcess({
  command,
  args = [],
  cwd,
  env,
  maxWallClockMs = DEFAULT_MAX_WALL_CLOCK_MS,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  signal,
  graceMs = DEFAULT_GRACE_MS,
} = {}) {
  if (typeof command !== 'string' || command.length === 0) {
    throw new TypeError('command must be a non-empty string');
  }
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== 'string')) {
    throw new TypeError('args must be an array of strings');
  }
  if (signal !== undefined && !(signal instanceof AbortSignal)) {
    throw new TypeError('signal must be an AbortSignal');
  }

  const wallClockMs = finiteNumber('maxWallClockMs', maxWallClockMs, DEFAULT_MAX_WALL_CLOCK_MS);
  const outputLimit = finiteNumber(
    'maxOutputBytes',
    maxOutputBytes,
    DEFAULT_MAX_OUTPUT_BYTES,
    { allowZero: true },
  );
  const terminationGraceMs = finiteNumber(
    'graceMs',
    graceMs,
    DEFAULT_GRACE_MS,
    { allowZero: true },
  );
  const startedAt = Date.now();
  const helperTimeoutMs = Math.max(1_000, terminationGraceMs);

  let child;
  try {
    child = spawn(command, args, {
      cwd,
      env,
      detached: true,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    return {
      outcome: MANAGED_PROCESS_REASONS.SPAWN_ERROR,
      reason: MANAGED_PROCESS_REASONS.SPAWN_ERROR,
      exitCode: null,
      exitSignal: null,
      stdout: '',
      stderr: '',
      outputBytes: 0,
      elapsedMs,
      latencyMs: elapsedMs,
      error: errorView(error),
    };
  }

  return new Promise((resolve) => {
    const stdoutChunks = [];
    const stderrChunks = [];
    let capturedBytes = 0;
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let outputBytes = 0;
    let requestedReason = null;
    let spawnError = null;
    let wallTimer;
    let forceTimer;
    let resolveTermination;
    let terminationDone = null;
    let gracefulTermination = null;

    const capture = (chunks, countBytes) => (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      outputBytes += buffer.length;
      const remaining = outputLimit - capturedBytes;
      if (remaining > 0) {
        const kept = buffer.length <= remaining ? buffer : buffer.subarray(0, remaining);
        chunks.push(kept);
        capturedBytes += kept.length;
        countBytes(kept.length);
      }
      if (outputBytes > outputLimit) requestTermination(MANAGED_PROCESS_REASONS.OUTPUT_LIMIT);
    };
    const captureStdout = capture(stdoutChunks, (bytes) => { stdoutBytes += bytes; });
    const captureStderr = capture(stderrChunks, (bytes) => { stderrBytes += bytes; });

    const requestTermination = (reason) => {
      if (requestedReason !== null) return;
      requestedReason = reason;
      clearTimeout(wallTimer);
      terminationDone = new Promise((terminationResolve) => {
        resolveTermination = terminationResolve;
      });

      // The graceful tree operation starts immediately; the forced pass
      // begins when the grace period expires, even if the platform
      // helper itself is unhealthy.
      gracefulTermination = signalProcessTree(child.pid, false, helperTimeoutMs);
      // The termination promise **always** resolves. It used to be resolved
      // only from inside the forced-pass timer, so a child which closed before
      // that timer fired left `onClose` awaiting a promise nobody would ever
      // settle — a hang with no error and no timeout.
      const finishTermination = () => resolveTermination?.();
      child.once('exit', finishTermination);
      forceTimer = setTimeout(async () => {
        const forcedTermination = signalProcessTree(child.pid, true, helperTimeoutMs);
        await Promise.all([gracefulTermination, forcedTermination]);
        await waitForExit(child.pid, helperTimeoutMs);
        finishTermination();
      }, terminationGraceMs);
      forceTimer.unref?.();
    };

    const onAbort = () => requestTermination(MANAGED_PROCESS_REASONS.ABORT);
    const onError = (error) => {
      spawnError ??= error;
    };
    let settled = false;
    /**
     * Settles the call **once**.
     *
     * It is called from `close` **and** from `exit`. `close` fires when the
     * child ended *and* every stdio stream reached EOF — and a **grandchild**
     * which inherited the pipe keeps that EOF from arriving. The managed
     * process had exited; the call nonetheless stayed pending for ever. The
     * `exit` event is the authoritative end of the **process** the caller
     * asked for, so it settles the call; `close` then arrives later and finds
     * it already settled.
     *
     * The tree has been reaped by then: after a termination request the settle
     * waits for `terminationDone`, which is bounded by the grace period and the
     * helper timeout.
     */
    const settleProcess = async (exitCode, exitSignal) => {
      // `settled` is set **before** the first await: a second caller must see
      // the claim immediately, not after the termination wait.
      if (settled === true) return;
      settled = true;
      // The `error` event may arrive after `close`; keep it from becoming an
      // unhandled event error.
      child.on('error', () => {});
      clearTimeout(wallTimer);
      if (terminationDone) await terminationDone;

      clearTimeout(forceTimer);
      signal?.removeEventListener('abort', onAbort);
      child.off('error', onError);
      child.stdout.off('data', captureStdout);
      child.stderr.off('data', captureStderr);

      // A process which never started has **no exit code**: the failure
      // is the spawn itself, and a negative code would look like a
      // terminated child.
      const failedToStart = spawnError !== null;
      const reason = failedToStart
        ? MANAGED_PROCESS_REASONS.SPAWN_ERROR
        : (requestedReason ?? MANAGED_PROCESS_REASONS.EXIT);
      const elapsedMs = Date.now() - startedAt;
      resolve({
        outcome: reason,
        reason,
        exitCode: failedToStart ? null : exitCode,
        exitSignal: failedToStart ? null : exitSignal,
        stdout: capturedText(stdoutChunks, stdoutBytes),
        stderr: capturedText(stderrChunks, stderrBytes),
        outputBytes,
        elapsedMs,
        latencyMs: elapsedMs,
        error: errorView(spawnError),
      });
    };

    child.stdout.on('data', captureStdout);
    child.stderr.on('data', captureStderr);
    child.once('error', onError);
    child.once('close', (exitCode, exitSignal) => { void settleProcess(exitCode, exitSignal); });
    child.once('exit', (exitCode, exitSignal) => { void settleProcess(exitCode, exitSignal); });
    signal?.addEventListener('abort', onAbort, { once: true });

    wallTimer = setTimeout(
      () => requestTermination(MANAGED_PROCESS_REASONS.TIMEOUT),
      wallClockMs,
    );
    if (signal?.aborted) onAbort();
  });
}
