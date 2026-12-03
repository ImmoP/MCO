#!/usr/bin/env node
/**
 * Durable recovery state for the R25 study.
 *
 * The state directory is independent of task workspaces. An arm result is
 * committed to its own file before the checkpoint calls that arm completed,
 * so restart can reuse a result even if the process died between those two
 * writes.
 *
 * @module scripts/tk14-r25-recovery
 */

import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { hostname } from 'node:os';
import path from 'node:path';

const STATE_SCHEMA = 'mco-r25-recovery-state/v1';
const RESULT_SCHEMA = 'mco-r25-arm-result/v1';
const STATE_FILE = 'state.json';
const RESULTS_DIRECTORY = 'results';
const LOCK_FILE = 'recovery.lock';

export const R25_RECOVERY_CODES = Object.freeze({
  MISMATCH: 'MCO_R25_RECOVERY_MISMATCH',
  RESUME_REQUIRED: 'MCO_R25_RECOVERY_RESUME_REQUIRED',
  LOCK_CONFLICT: 'MCO_R25_RECOVERY_LOCK_CONFLICT',
  UNREADABLE: 'MCO_R25_RECOVERY_UNREADABLE',
  INVALID_ARGUMENT: 'MCO_R25_RECOVERY_INVALID_ARGUMENT',
  INVALID_TRANSITION: 'MCO_R25_RECOVERY_INVALID_TRANSITION',
});

export class RecoveryError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.name = 'RecoveryError';
    this.code = code;
    this.detail = detail;
  }
}

export class RecoveryMismatchError extends RecoveryError {
  constructor(message, detail = {}) {
    super(R25_RECOVERY_CODES.MISMATCH, message, detail);
    this.name = 'RecoveryMismatchError';
  }
}

export class RecoveryResumeRequiredError extends RecoveryError {
  constructor(message, detail = {}) {
    super(R25_RECOVERY_CODES.RESUME_REQUIRED, message, detail);
    this.name = 'RecoveryResumeRequiredError';
  }
}

export class RecoveryLockConflictError extends RecoveryError {
  constructor(message, detail = {}) {
    super(R25_RECOVERY_CODES.LOCK_CONFLICT, message, detail);
    this.name = 'RecoveryLockConflictError';
  }
}

/**
 * Writes one JSON value through a same-directory temporary file and rename.
 * Readers therefore see either the old complete document or the new one.
 */
export async function atomicWriteJson(targetPath, value) {
  if (typeof targetPath !== 'string' || targetPath.length === 0) {
    throw new RecoveryError(
      R25_RECOVERY_CODES.INVALID_ARGUMENT,
      'atomic JSON write needs a target path',
    );
  }
  let encoded;
  try {
    encoded = `${JSON.stringify(value, null, 2)}\n`;
  } catch (error) {
    throw new RecoveryError(
      R25_RECOVERY_CODES.INVALID_ARGUMENT,
      'value is not JSON serializable',
      { cause: error?.message ?? String(error) },
    );
  }
  if (encoded === 'undefined\n') {
    throw new RecoveryError(
      R25_RECOVERY_CODES.INVALID_ARGUMENT,
      'undefined is not a JSON document',
    );
  }

  const target = path.resolve(targetPath);
  const directory = path.dirname(target);
  await mkdir(directory, { recursive: true });
  const temporary = path.join(
    directory,
    `.${path.basename(target)}.${process.pid}.${randomUUID()}.tmp`,
  );
  let handle;
  try {
    handle = await open(temporary, 'wx', 0o600);
    await handle.writeFile(encoded, 'utf8');
    await handle.sync();
    await handle.close();
    handle = undefined;

    for (let attempt = 0; ; attempt += 1) {
      try {
        await rename(temporary, target);
        return;
      } catch (error) {
        if ((error?.code !== 'EPERM' && error?.code !== 'EACCES') || attempt >= 9) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 5 * (attempt + 1)));
      }
    }
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

function requireText(value, name) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new RecoveryError(
      R25_RECOVERY_CODES.INVALID_ARGUMENT,
      `${name} must be a nonempty string`,
      { [name]: value ?? null },
    );
  }
  return value;
}

function requireArmId(value) {
  const armId = requireText(value, 'armId');
  if (armId.length > 200 || /[\u0000-\u001f]/u.test(armId)) {
    throw new RecoveryError(
      R25_RECOVERY_CODES.INVALID_ARGUMENT,
      'armId is not a valid durable identifier',
      { armId },
    );
  }
  return armId;
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function armResultName(armId) {
  return `${createHash('sha256').update(armId, 'utf8').digest('hex')}.json`;
}

async function readJson(filePath, description, { missing = false } = {}) {
  let raw;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    if (missing && error?.code === 'ENOENT') return null;
    throw new RecoveryError(
      R25_RECOVERY_CODES.UNREADABLE,
      `${description} is not readable`,
      { path: filePath, cause: error?.message ?? String(error) },
    );
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new RecoveryError(
      R25_RECOVERY_CODES.UNREADABLE,
      `${description} is not readable JSON`,
      { path: filePath, cause: error?.message ?? String(error) },
    );
  }
}

function processIsAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

async function acquireLock(stateDir, staleLockMs) {
  const lockPath = path.join(stateDir, LOCK_FILE);
  const token = randomUUID();
  const owner = {
    schema: 'mco-r25-recovery-lock/v1',
    pid: process.pid,
    hostname: hostname(),
    token,
    createdAt: new Date().toISOString(),
  };

  for (;;) {
    let handle;
    try {
      handle = await open(lockPath, 'wx', 0o600);
      await handle.writeFile(`${JSON.stringify(owner, null, 2)}\n`, 'utf8');
      await handle.sync();
      await handle.close();
      return { lockPath, token, owner };
    } catch (error) {
      await handle?.close().catch(() => undefined);
      if (error?.code !== 'EEXIST') throw error;
    }

    let existing = null;
    let information = null;
    try {
      existing = JSON.parse(await readFile(lockPath, 'utf8'));
      information = await stat(lockPath);
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      information = await stat(lockPath).catch(() => null);
    }

    const localDeadOwner = existing?.hostname === hostname()
      && Number.isInteger(existing?.pid)
      && !processIsAlive(existing.pid);
    const unreadableAndOld = existing === null
      && information !== null
      && Date.now() - information.mtimeMs >= staleLockMs;
    if (!localDeadOwner && !unreadableAndOld) {
      throw new RecoveryLockConflictError(
        'the recovery state is already locked',
        { stateDir, owner: existing },
      );
    }

    // Renaming, rather than unlinking, ensures a stale-lock contender can
    // never delete a fresh lock created by another process.
    const stalePath = `${lockPath}.stale.${process.pid}.${randomUUID()}`;
    try {
      await rename(lockPath, stalePath);
      await rm(stalePath, { force: true });
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw new RecoveryLockConflictError(
        'the stale recovery lock could not be claimed safely',
        { stateDir, owner: existing, cause: error?.message ?? String(error) },
      );
    }
  }
}

function metadataMismatch(state, expected) {
  return state?.schema !== STATE_SCHEMA
    || state?.experimentId !== expected.experimentId
    || state?.planDigest !== expected.planDigest
    || state?.plannedCellCount !== expected.plannedCellCount
    || state?.arms === null
    || typeof state?.arms !== 'object'
    || Array.isArray(state?.arms);
}

class RecoveryStore {
  constructor({ stateDir, metadata, state, lock, finalResultPath }) {
    this.stateDir = stateDir;
    this.resultsDir = path.join(stateDir, RESULTS_DIRECTORY);
    this.statePath = path.join(stateDir, STATE_FILE);
    this.finalResultPath = finalResultPath;
    this.metadata = metadata;
    this.state = state;
    this.lock = lock;
    this.released = false;
    this.tail = Promise.resolve();
  }

  enqueue(operation) {
    const pending = this.tail.then(() => {
      if (this.released) {
        throw new RecoveryError(
          R25_RECOVERY_CODES.INVALID_TRANSITION,
          'the recovery store has been released',
        );
      }
      return operation();
    });
    this.tail = pending.catch(() => undefined);
    return pending;
  }

  resultPath(armId) {
    return path.join(this.resultsDir, armResultName(armId));
  }

  async persist() {
    this.state.updatedAt = new Date().toISOString();
    await atomicWriteJson(this.statePath, this.state);
  }

  async readEnvelope(armId, { missing = false } = {}) {
    const envelope = await readJson(
      this.resultPath(armId),
      `result for arm ${armId}`,
      { missing },
    );
    if (envelope === null) return null;
    if (envelope?.schema !== RESULT_SCHEMA
      || envelope?.experimentId !== this.metadata.experimentId
      || envelope?.planDigest !== this.metadata.planDigest
      || envelope?.plannedCellCount !== this.metadata.plannedCellCount
      || envelope?.armId !== armId
      || !hasOwn(envelope, 'result')) {
      throw new RecoveryMismatchError(
        `result for arm ${armId} belongs to different recovery metadata`,
        { armId },
      );
    }
    return envelope;
  }

  async recover() {
    const names = await readdir(this.resultsDir);
    const envelopes = new Map();
    for (const name of names.sort()) {
      if (!name.endsWith('.json')) continue;
      const filePath = path.join(this.resultsDir, name);
      const envelope = await readJson(filePath, `arm result ${name}`);
      const armId = envelope?.armId;
      if (typeof armId !== 'string' || armResultName(armId) !== name
        || envelope?.schema !== RESULT_SCHEMA
        || envelope?.experimentId !== this.metadata.experimentId
        || envelope?.planDigest !== this.metadata.planDigest
        || envelope?.plannedCellCount !== this.metadata.plannedCellCount
        || !hasOwn(envelope, 'result')) {
        throw new RecoveryMismatchError(
          'an arm result does not match the recovery metadata or filename',
          { path: filePath },
        );
      }
      envelopes.set(armId, envelope);
    }

    let changed = false;
    for (const [armId, envelope] of envelopes) {
      const current = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
      if (current?.status !== 'completed') {
        this.state.arms = {
          ...this.state.arms,
          [armId]: this.completedCheckpoint(current, envelope),
        };
        changed = true;
      }
    }
    for (const [armId, arm] of Object.entries(this.state.arms)) {
      if (arm?.status === 'completed') {
        if (!envelopes.has(armId)) {
          throw new RecoveryError(
            R25_RECOVERY_CODES.UNREADABLE,
            `completed arm ${armId} has no durable result`,
            { armId },
          );
        }
      } else if (arm?.status === 'running') {
        this.state.arms = {
          ...this.state.arms,
          [armId]: {
            ...arm,
            status: 'interrupted',
            usage: null,
            armState: null,
            resultState: null,
            interruptedAt: new Date().toISOString(),
            interruption: 'process-ended-before-result',
          },
        };
        changed = true;
      } else if (arm?.status !== 'interrupted') {
        throw new RecoveryError(
          R25_RECOVERY_CODES.UNREADABLE,
          `arm ${armId} has an unknown checkpoint status`,
          { armId, status: arm?.status ?? null },
        );
      }
    }
    if (changed) await this.persist();
  }

  /**
   * Builds the durable envelope of one arm result.
   *
   * The envelope carries the metadata of the study, so a result of
   * another experiment or another plan cannot be adopted, and it
   * carries the usage **as it was reported**: a usage which is absent
   * stays `null` and never becomes a zero.
   */
  buildEnvelope(armId, result, { usage, armState, resultState } = {}) {
    return {
      schema: RESULT_SCHEMA,
      experimentId: this.metadata.experimentId,
      planDigest: this.metadata.planDigest,
      plannedCellCount: this.metadata.plannedCellCount,
      armId,
      completedAt: new Date().toISOString(),
      usage: usage === undefined ? (result?.usage ?? null) : (usage ?? null),
      armState: armState === undefined ? (result?.state ?? null) : (armState ?? null),
      resultState: resultState === undefined ? (result?.state ?? null) : (resultState ?? null),
      result,
    };
  }

  completedCheckpoint(previous, envelope) {
    return {
      ...(previous?.startedAt === undefined ? {} : { startedAt: previous.startedAt }),
      status: 'completed',
      usage: envelope.usage ?? null,
      armState: envelope.armState ?? null,
      resultState: envelope.resultState ?? null,
      completedAt: envelope.completedAt,
      resultFile: armResultName(envelope.armId),
    };
  }

  /** Returns one decision for every supplied arm identifier, in input order. */
  async decisions(armIds) {
    if (!Array.isArray(armIds)) {
      throw new RecoveryError(
        R25_RECOVERY_CODES.INVALID_ARGUMENT,
        'decisions needs an array of arm identifiers',
      );
    }
    await this.tail;
    const output = [];
    for (const supplied of armIds) {
      const armId = requireArmId(
        typeof supplied === 'string' ? supplied : supplied?.armId,
      );
      const checkpoint = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
      if (checkpoint?.status === 'completed') {
        output.push({
          armId,
          decision: 'reuse',
          usage: checkpoint.usage ?? null,
          result: await this.readResult(armId),
        });
      } else if (checkpoint?.status === 'interrupted' || checkpoint?.status === 'running') {
        output.push({ armId, decision: 'skip-interrupted', usage: null, result: null });
      } else {
        output.push({ armId, decision: 'run', usage: null, result: null });
      }
    }
    return output;
  }

  async decision(armId) {
    return (await this.decisions([armId]))[0];
  }

  /** Checkpoints an arm before its child process is launched. */
  start(armId, detail = {}) {
    return this.enqueue(async () => {
      armId = requireArmId(armId);
      const current = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
      if (current !== null) {
        throw new RecoveryError(
          R25_RECOVERY_CODES.INVALID_TRANSITION,
          `arm ${armId} may not be started from ${current.status}`,
          { armId, status: current.status },
        );
      }
      const checkpoint = {
        status: 'running',
        usage: null,
        armState: null,
        resultState: null,
        startedAt: new Date().toISOString(),
        detail,
      };
      this.state.arms = { ...this.state.arms, [armId]: checkpoint };
      await this.persist();
      return checkpoint;
    });
  }

  /** Writes the arm result without yet changing its checkpoint. */
  recordResult(armId, result, {
    usage = undefined, armState = undefined, resultState = undefined,
  } = {}) {
    return this.enqueue(async () => {
      armId = requireArmId(armId);
      const current = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
      if (current?.status === 'completed') return this.readEnvelope(armId);
      if (current?.status !== 'running') {
        throw new RecoveryError(
          R25_RECOVERY_CODES.INVALID_TRANSITION,
          `arm ${armId} has no running checkpoint`,
          { armId, status: current?.status ?? null },
        );
      }
      const envelope = this.buildEnvelope(armId, result, { usage, armState, resultState });
      await atomicWriteJson(this.resultPath(armId), envelope);
      return envelope;
    });
  }

  /** Marks an already durable result completed in the checkpoint. */
  checkpointComplete(armId) {
    return this.enqueue(async () => {
      armId = requireArmId(armId);
      const envelope = await this.readEnvelope(armId);
      const current = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
      if (current?.status === 'completed') return current;
      if (current?.status !== 'running' && current?.status !== 'interrupted') {
        throw new RecoveryError(
          R25_RECOVERY_CODES.INVALID_TRANSITION,
          `arm ${armId} has no recoverable checkpoint`,
          { armId, status: current?.status ?? null },
        );
      }
      const checkpoint = this.completedCheckpoint(current, envelope);
      this.state.arms = { ...this.state.arms, [armId]: checkpoint };
      await this.persist();
      return checkpoint;
    });
  }

  /** Durably writes a result first, then marks its checkpoint completed. */
  complete(armId, result, options = {}) {
    return this.enqueue(async () => {
      armId = requireArmId(armId);
      const current = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
      if (current?.status === 'completed') return current;
      if (current?.status !== 'running') {
        throw new RecoveryError(
          R25_RECOVERY_CODES.INVALID_TRANSITION,
          `arm ${armId} has no running checkpoint`,
          { armId, status: current?.status ?? null },
        );
      }
      const envelope = this.buildEnvelope(armId, result, {
        usage: options.usage,
        armState: options.armState,
        resultState: options.resultState,
      });
      await atomicWriteJson(this.resultPath(armId), envelope);
      const checkpoint = this.completedCheckpoint(current, envelope);
      this.state.arms = { ...this.state.arms, [armId]: checkpoint };
      await this.persist();
      return checkpoint;
    });
  }

  /** Records an unknown interrupted outcome; a completed result always wins. */
  interrupted(armId, detail = {}) {
    return this.enqueue(async () => {
      armId = requireArmId(armId);
      const current = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
      if (current?.status === 'completed') return current;
      const envelope = await this.readEnvelope(armId, { missing: true });
      if (envelope !== null) {
        const checkpoint = this.completedCheckpoint(current, envelope);
        this.state.arms = { ...this.state.arms, [armId]: checkpoint };
        await this.persist();
        return checkpoint;
      }
      const checkpoint = {
        ...(current?.startedAt === undefined ? {} : { startedAt: current.startedAt }),
        status: 'interrupted',
        usage: null,
        armState: null,
        resultState: null,
        interruptedAt: new Date().toISOString(),
        interruption: detail,
      };
      this.state.arms = { ...this.state.arms, [armId]: checkpoint };
      await this.persist();
      return checkpoint;
    });
  }

  /** Reads the raw result of a completed arm. */
  async readResult(armId) {
    armId = requireArmId(armId);
    await this.tail;
    const current = hasOwn(this.state.arms, armId) ? this.state.arms[armId] : null;
    if (current?.status !== 'completed') return null;
    return (await this.readEnvelope(armId)).result;
  }

  /** Atomically writes the final study result and records its completion. */
  finalize(result, targetPath = this.finalResultPath) {
    return this.enqueue(async () => {
      const resolved = path.resolve(requireText(targetPath, 'finalResultPath'));
      await atomicWriteJson(resolved, result);
      this.state.final = {
        completedAt: new Date().toISOString(),
        path: resolved,
      };
      await this.persist();
      return resolved;
    });
  }

  /** Releases this process's lock. */
  async release() {
    await this.tail;
    if (this.released) return;
    let owner = null;
    try {
      owner = JSON.parse(await readFile(this.lock.lockPath, 'utf8'));
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    if (owner !== null && owner.token !== this.lock.token) {
      throw new RecoveryLockConflictError(
        'the recovery lock changed ownership before release',
        { stateDir: this.stateDir, owner },
      );
    }
    if (owner !== null) await rm(this.lock.lockPath);
    this.released = true;
  }
}

/**
 * Opens or initializes a recovery directory.
 *
 * Existing state is accepted only with `resume: true` (or
 * `explicitResume: true`). Metadata must match even when resume was omitted.
 */
export async function openRecoveryStore(options = {}) {
  const stateDir = path.resolve(requireText(
    options.stateDir ?? options.stateDirectory ?? options.directory,
    'stateDir',
  ));
  const metadata = {
    experimentId: requireText(options.experimentId, 'experimentId'),
    planDigest: requireText(options.planDigest, 'planDigest'),
    plannedCellCount: options.plannedCellCount ?? options.plannedCells,
  };
  if (!Number.isInteger(metadata.plannedCellCount) || metadata.plannedCellCount <= 0) {
    throw new RecoveryError(
      R25_RECOVERY_CODES.INVALID_ARGUMENT,
      'plannedCellCount must be a positive integer',
      { plannedCellCount: metadata.plannedCellCount ?? null },
    );
  }
  const resume = options.resume === true || options.explicitResume === true;
  const staleLockMs = Number.isFinite(options.staleLockMs) && options.staleLockMs >= 0
    ? options.staleLockMs
    : 5 * 60_000;
  const finalResultPath = path.resolve(
    options.finalResultPath ?? options.outputPath ?? path.join(stateDir, 'final-result.json'),
  );

  await mkdir(stateDir, { recursive: true });
  const lock = await acquireLock(stateDir, staleLockMs);
  let store;
  try {
    const statePath = path.join(stateDir, STATE_FILE);
    let state = await readJson(statePath, 'recovery state', { missing: true });

    if (state === null) {
      // A durable study root may hold further artifacts of the same
      // study — the ledger, the final report. Only an artifact which
      // belongs to **this** module signals a lost state file, and that
      // is refused: a recovery directory whose metadata is gone must
      // not be adopted as if it were fresh.
      const resultsPath = path.join(stateDir, RESULTS_DIRECTORY);
      let resultsEntries = [];
      try {
        resultsEntries = await readdir(resultsPath);
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
      const resultsStat = await stat(resultsPath).catch(() => null);
      const orphanedResults = resultsEntries.length > 0
        || (resultsStat !== null && !resultsStat.isDirectory());
      if (orphanedResults) {
        throw new RecoveryError(
          R25_RECOVERY_CODES.UNREADABLE,
          'arm results exist but the recovery metadata is missing',
          { stateDir },
        );
      }
      await mkdir(path.join(stateDir, RESULTS_DIRECTORY), { recursive: true });
      const now = new Date().toISOString();
      state = {
        schema: STATE_SCHEMA,
        ...metadata,
        createdAt: now,
        updatedAt: now,
        arms: {},
        final: null,
      };
      await atomicWriteJson(statePath, state);
    } else {
      if (metadataMismatch(state, metadata)) {
        throw new RecoveryMismatchError(
          'recovery state belongs to a different experiment or plan',
          {
            stateDir,
            expected: metadata,
            actual: {
              schema: state?.schema ?? null,
              experimentId: state?.experimentId ?? null,
              planDigest: state?.planDigest ?? null,
              plannedCellCount: state?.plannedCellCount ?? null,
            },
          },
        );
      }
      if (!resume) {
        throw new RecoveryResumeRequiredError(
          'existing recovery state requires an explicit resume',
          { stateDir },
        );
      }
      await mkdir(path.join(stateDir, RESULTS_DIRECTORY), { recursive: true });
    }

    store = new RecoveryStore({ stateDir, metadata, state, lock, finalResultPath });
    if (resume) await store.recover();
    return store;
  } catch (error) {
    if (store !== undefined) {
      await store.release().catch(() => undefined);
    } else {
      const owner = await readJson(lock.lockPath, 'recovery lock').catch(() => null);
      if (owner?.token === lock.token) await rm(lock.lockPath, { force: true }).catch(() => undefined);
    }
    throw error;
  }
}
