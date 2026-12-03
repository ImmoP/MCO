#!/usr/bin/env node
/**
 * TK-12 / Issue #40 — the **native restore acceptance**.
 *
 * The contract runner (`tk12-omp-native-contracts.mjs`) already proves the
 * single-session chain: write, abrupt end, recover, restore, refuse after
 * the purge, refuse a foreign reference, refuse a lost original.
 *
 * This runner proves the parts that runner does **not**:
 *
 * 1. **Two sessions in one store.** Session A and session B store an
 *    original each, in the *same* store directory, in *separate* OMP
 *    processes. The storage key is derived from the content id **and** the
 *    session id, so the two copies are physically distinct files.
 * 2. **Session A ends.** A's purge must remove A's record and A's file, and
 *    nothing else.
 * 3. **After A's purge:**
 *    - A's reference no longer resolves — the host must refuse it
 *      explicitly, never reconstruct it from the compressed text;
 *    - A's stored original file is **gone** from the store directory;
 *    - **session B is untouched** — B's file is still on disk, B's
 *      reference still resolves, and B's restore still returns B's bytes.
 * 4. **A failed purge is retried.** A purge whose deletion cannot be
 *    confirmed leaves a durable pending marker; the **next** process must
 *    retry it and report the retry.
 *
 * **A mock answer is never a proof.** The loopback mock is the *model*: it
 * answers with an assistant message or a tool **call**, never with a tool
 * result. Every tool result in a captured request was produced by the OMP
 * host, and every byte compared here comes from the store directory or from
 * the host's own tool result.
 *
 * **The store is isolated.** The OMP child gets a replaced `LOCALAPPDATA`
 * and an explicit temporary store directory. No user store is opened.
 *
 * Usage:
 *   node scripts/tk12-omp-native-restore.mjs --omp <absolute path to omp>
 *
 * `MCO_TK12_NR_KEEP=1` keeps the temporary directories of the run and
 * prints their path. It is a diagnostic aid; the default removes them.
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { copyFile, cp, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { JOURNAL_ID } from '@mco/core';
import { fixtureSource } from './tk12-omp-native-contracts.mjs';

import {
  classifyRestoreResult,
  contentFileNames,
  readJournal,
  refsOfSession,
  referencesIn,
  storageIdOf,
  storedOriginalTexts,
  toolResultText,
} from '../packages/mco-adapter-omp/src/tk12-restore-probe.js';
import { reasoningDeclaration } from './tk14-model-capability.mjs';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';


const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk12-omp-native-contracts-probe.ts');
const RESTORE_TOOL_NAME = 'mco_restore_original';
const TOOL_ID = 'call_mco_nr_bash_0001';
const RESTORE_ID = 'call_mco_nr_restore_0001';
/**
 * The second, catalogue-detected secret. The laboratory attestation is
 * checked against it, so it must be present in the child's environment.
 */
const DETECTED_SECRET = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/;
const MAX_CHILD_MS = 120_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;

/**
 * The sentinel is a catalogue-shaped credential. The redaction removes it
 * before the compression, so it must survive neither in the session nor in
 * the store — and the restore must return the **redacted** original, never
 * the raw one.
 */
const SENTINEL = 'sk-mcotk12restoremark6v7q';

/** Stable, content-free diagnostics. */
export const RESTORE_DIAGNOSTIC_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_NR_OMP_EXE_REQUIRED',
  RUN_ERROR: 'MCO_NR_RUN_ERROR',
  REFERENCE_MISSING: 'MCO_NR_REFERENCE_MISSING',
  SESSION_MISSING: 'MCO_NR_SESSION_MISSING',
  STORE_NOT_WRITTEN: 'MCO_NR_STORE_NOT_WRITTEN',
  RESTORE_NOT_OBSERVED: 'MCO_NR_RESTORE_NOT_OBSERVED',
  RESTORE_MISMATCH: 'MCO_NR_RESTORE_MISMATCH',
  PURGE_NOT_CONFIRMED: 'MCO_NR_PURGE_NOT_CONFIRMED',
  RETRY_NOT_OBSERVED: 'MCO_NR_RETRY_NOT_OBSERVED',
});

/* ------------------------------------------------------------------ */
/* The loopback mock — the model, never the tool executor.             */
/* ------------------------------------------------------------------ */

function toolCallMessage(id, name, args) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    }],
  };
}

function finishMessage() {
  return { role: 'assistant', content: 'TK12_NR_COMPLETE' };
}

function toolText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

/**
 * The tool texts of a request, joined.
 *
 * @param {readonly object[]} tools
 * @returns {string}
 */
function textOf(tools) {
  return tools.map((tool) => toolText(tool)).join('\n');
}

function toolCallIdOf(message) {
  return message?.tool_call_id ?? message?.toolCallId ?? null;
}

function reply(res, body, message) {
  const chunks = [];
  const push = (delta, finished) => {
    chunks.push({
      id: 'chatcmpl-tk12-nr',
      object: 'chat.completion.chunk',
      created: 0,
      model: body?.model ?? 'fixture',
      choices: [{ index: 0, delta, finish_reason: finished ? 'stop' : null }],
    });
  };
  if (message.tool_calls !== undefined) {
    push({ role: 'assistant', content: null, tool_calls: message.tool_calls }, false);
    push({}, true);
  } else {
    push({ role: 'assistant', content: message.content }, false);
    push({}, true);
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const chunk of chunks) {
    res.write('data: ' + JSON.stringify(chunk) + '\n\n');
  }
  res.write('data: [DONE]\n\n');
  res.end();
}

/**
 * The loopback mock.
 *
 * `begin(script, options)` arms it for the next arm:
 *
 * - `bash-then-restore` — call the bash tool once, then call the restore
 *   tool with the reference the host put into the bash result;
 * - `restore-only` — call the restore tool with an explicitly supplied
 *   reference (used to restore a reference a *previous* session produced).
 *
 * @returns {Promise<object>}
 */
export async function startMock() {
  const captures = [];
  /**
   * The **arms** of the mock. Two OMP processes talk to the same mock at
   * the same time, so the mock cannot hold one global script: it holds one
   * script per **arm**, and it routes a request to the arm whose tool call
   * id the request already carries. A request which carries none of them
   * belongs to the arm which is currently expecting its first call.
   */
  const arms = [];

  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    let size = 0;
    let overflow = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) overflow = true;
      else buffers.push(chunk);
    });
    req.on('end', async () => {
      if (overflow) { res.writeHead(413); res.end('too large'); return; }
      try {
        const raw = Buffer.concat(buffers).toString('utf8');
        const body = JSON.parse(raw);
        const messages = Array.isArray(body?.messages) ? body.messages : [];
        const tools = messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult');
        const arm = routeArm(arms, body, tools);
        let message;
        if (arm === null) {
          // No arm claimed the request. An auxiliary provider call (OMP's
          // own skill-routing hints) lands here; it is answered with a
          // plain message and never decides a verdict.
          message = finishMessage();
        } else if (arm.script === 'restore-only') {
          const answered = tools.some((tool) => toolCallIdOf(tool) === arm.restoreId);
          message = !answered && arm.restoreReference !== null
            ? toolCallMessage(arm.restoreId, RESTORE_TOOL_NAME, { reference: arm.restoreReference })
            : finishMessage();
          if (arm.onRestore !== null && message.tool_calls !== undefined) {
            await arm.onRestore(arm.restoreReference);
          }
        } else if (tools.length === 0) {
          message = toolCallMessage(arm.bashId, 'bash', { command: 'node tk12_fixture.mjs' });
        } else if (tools.length === 1) {
          const text = toolText(tools[0]);
          const refs = text.match(REF_PATTERN);
          message = refs !== null && refs.length === 1
            ? toolCallMessage(arm.restoreId, RESTORE_TOOL_NAME, { reference: refs[0] })
            : finishMessage();
        } else if (tools.length >= 2) {
          // The arm already produced its bash result **and** its restore
          // result. This is the point where an abrupt end is meaningful:
          // the record is written and the restore has been answered.
          message = finishMessage();
          if (arm.onMutated !== null) {
            await arm.onMutated(textOf(tools), null);
          }
        } else {
          message = finishMessage();
        }
        captures.push({ raw, body, arm: arm?.name ?? null });
        try {
          reply(res, body, message);
        } catch {
          // The host may already be gone.
        }
      } catch {
        try {
          res.writeHead(422); res.end('offline shape not recognized');
        } catch {
          // The host may already be gone.
        }
      }
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    captures,
    port: server.address().port,
    /**
     * Registers an arm. The arm is identified by its **tool call ids**:
     * a request which already carries one of them belongs to that arm.
     */
    register(arm) {
      arms.push(arm);
      return arm;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The arm a request belongs to.
 *
 * The routing is by the **model the request names**. Every arm of the run
 * gets its own model id, so the request itself says which arm it belongs
 * to — no guessing, and no shared state between concurrent arms.
 *
 * The tool call ids are the **second** discriminator: a request which
 * already carries an arm's tool call belongs to that arm even if the model
 * field was rewritten in between.
 *
 * @param {readonly object[]} arms
 * @param {object} body the request body
 * @param {readonly object[]} tools the request's tool messages
 * @returns {object|null}
 */
function routeArm(arms, body, tools) {
  // The **model** is the primary discriminator. It is the one fact which
  // cannot be stale: a resumed session still names its own model, while
  // its tool history carries the ids of the arm which wrote it.
  const model = typeof body?.model === 'string' ? body.model : '';
  for (const arm of arms) {
    if (model.endsWith(arm.modelId)) return arm;
  }
  // The tool call ids are the fallback: a request which already carries an
  // arm's restore call belongs to that arm.
  const ids = new Set(tools.map((tool) => toolCallIdOf(tool)).filter((id) => id !== null));
  for (const arm of arms) {
    if (ids.has(arm.restoreId)) return arm;
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* The arm runner                                                       */
/* ------------------------------------------------------------------ */

/**
 * The environment of the OMP child.
 *
 * The per-user variables are **not** inherited: they are removed and
 * replaced by the isolated tree of this run, so the child cannot reach the
 * user's store, the user's configuration or the user's cache on any platform.
 *
 * @param {string} agentDir
 * @param {string} mode the laboratory mode
 * @param {string} storeDirectory the isolated store
 * @param {string} isolationRoot the isolated per-user tree
 * @returns {Record<string, string>}
 */
function safeEnv(agentDir, mode, storeDirectory, isolationRoot) {
  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const name of allow) {
    if (typeof process.env[name] === 'string') allowed[name] = process.env[name];
  }
  const env = {};
  env.PI_CODING_AGENT_DIR = agentDir;
  // OMP's own update is switched off for the run: the measurement must
  // not be able to replace the binary it runs against.
  env.PI_CONFIG_FILES = path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml');
  env.MCO_TK12_NC_ALLOW = 'isolated-local-lab-only';
  env.MCO_TK12_NC_MODE = mode;
  env.MCO_TK12_NC_STORE_DIR = storeDirectory;
  env.MCO_TK12_NC_SENTINEL = SENTINEL;
  env.MCO_TK12_NC_DETECTED_SECRET = DETECTED_SECRET;
  env.NO_COLOR = '1';
  // The isolation is applied to the **allow-listed** environment only: the
  // overlay replaces the per-user variables, it never widens the set of
  // variables the child sees.
  return { ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }), ...env };
}

/**
 * Runs one OMP arm and returns what was observed.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function runRestoreArm(options) {
  const {
    ompExe, temp, project, armName, mock, script, storeDirectory,
    isolationRoot, resume, restoreReference, agentName,
  } = options;
  // Each arm owns its **tool call ids** and its **model id**. The mock
  // routes a request by them, so two arms can talk to the same mock at the
  // same time.
  //
  // The model id is the primary discriminator: the request itself names
  // the arm it belongs to.
  const modelId = `fixture-${armName.replace(/[^a-z0-9]+/gi, '-')}`;
  const bashId = `call_mco_nr_bash_${armName.replace(/[^a-z0-9]+/gi, '_')}`;
  const restoreId = `call_mco_nr_restore_${armName.replace(/[^a-z0-9]+/gi, '_')}`;
  // The mock's callback may need to stop this arm — an abrupt end is
  // exactly how the durable chain leaves a record behind. The kill
  // function is created before the registration, so the callback never
  // sees an uninitialised handle.
  const kill = () => child.kill('SIGKILL');
  mock.register({
    name: armName,
    modelId,
    script,
    bashId,
    restoreId,
    restoreReference: restoreReference ?? null,
    onRestore: options.onRestore ?? null,
    onMutated: options.onMutated === null ? null : async (text, reference) => {
      await options.onMutated(text, reference, { kill });
    },
    started: false,
  });

  const agentDir = path.join(temp, 'agent-' + (agentName ?? armName));
  await mkdir(agentDir, { recursive: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk12:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: ' + modelId + '\n        name: TK-12 Native Restore Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + reasoningDeclaration('mco-tk12/fixture'), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const args = [
    '--no-extensions', '--no-title',
    '--model=mco-tk12/' + modelId,
    '--approval-mode=yolo', '--tools=bash,' + RESTORE_TOOL_NAME,
    '--max-time=90', '-p',
    '--extension=' + EXTENSION,
  ];
  if (resume !== undefined) args.push('--resume=' + resume);
  args.push('Use the bash tool once on the synthetic local fixture and finish.');

  const child = spawn(ompExe, args, {
    cwd: project,
    env: safeEnv(agentDir, 'durable', storeDirectory, isolationRoot),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdioBytes = 0;
  let hostOutput = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      stdioBytes += chunk.length;
      if (hostOutput.length < 4096) hostOutput += chunk.toString('utf8').slice(0, 4096);
      if (stdioBytes > MAX_STDIO_BYTES) child.kill();
    });
  }
  const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
  const closed = new Promise((resolve) => {
    child.on('error', () => resolve({ code: null, signal: null }));
    child.on('close', (code, signal) => resolve({ code, signal }));
  });

  /**
   * The **finish** of the arm: the process has ended, and the observations
   * are read back.
   *
   * The arm is split in two on purpose: a session must stay **alive** while
   * another session writes into the same store. A caller which waits for
   * the process to end has already lost that session — its shutdown
   * purged it.
   */
  /**
   * The captures of **this** arm, as they are now.
   *
   * The mock serves every arm of the run, so an unfiltered capture list
   * would mix the sessions. The list is read live, because a caller needs
   * the arm's tool result **while** the arm is still running.
   */
  const captures = () => mock.captures.filter((capture) => capture?.arm === armName);

  /**
   * The **finish** of the arm: the process has ended, and the observations
   * are read back.
   *
   * The arm is split in two on purpose: a session must stay **alive** while
   * another session writes into the same store. A caller which waits for
   * the process to end has already lost that session — its shutdown
   * purged it.
   */
  const finish = async () => {
    const result = await closed;
    clearTimeout(timer);
    const lifecycle = await readJsonLines(path.join(agentDir, 'tk12-nc-lifecycle.jsonl'));
    let session = null;
    try {
      session = JSON.parse(await readFile(path.join(agentDir, 'tk12-nc-session.json'), 'utf8'));
    } catch {
      session = null;
    }
    return {
      armName,
      agentDir,
      bashId,
      restoreId,
      captures: captures(),
      lifecycle,
      session,
      exitCode: result.code,
      signal: result.signal,
      hostOutput,
    };
  };

  return { child, finish, captures, bashId, restoreId, kill: () => child.kill('SIGKILL') };
}

/**
 * Reads a JSON-lines file.
 *
 * @param {string} file
 * @returns {Promise<readonly object[]>}
 */
async function readJsonLines(file) {
  const raw = await readFile(file, 'utf8').catch(() => '');
  const entries = [];
  for (const line of raw.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      // A truncated line is not an observation.
    }
  }
  return entries;
}

/**
 * The lifecycle record of one kind.
 *
 * The **last** record of that kind wins. A resumed session runs the
 * extension a second time, so the lifecycle file holds two `open` records;
 * the one which matters is the one of the **resumed** process.
 *
 * @param {readonly object[]} lifecycle
 * @param {string} kind
 * @returns {object|undefined}
 */
function lifecycleRecord(lifecycle, kind) {
  const matching = lifecycle.filter((record) => record?.ev === kind);
  return matching.length === 0 ? undefined : matching[matching.length - 1];
}

/* ------------------------------------------------------------------ */
/* The acceptance                                                       */
/* ------------------------------------------------------------------ */

/**
 * Runs the whole native restore acceptance.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function runNativeRestore({ ompExe, timeoutMs = 30_000 }) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-nr-'));
  const project = path.join(temp, 'project');
  const isolationRoot = path.join(temp, 'isolated-user');
  await mkdir(project, { recursive: true });
  await mkdir(isolationRoot, { recursive: true });
  // The bash fixture the arm's tool call runs. It is deterministic and
  // harmless: a synthetic test log, nothing else. It is large enough for
  // the log strategy to compress it — a one-line result is below the
  // compression threshold and would never produce a reference.
  await writeFile(path.join(project, 'tk12_fixture.mjs'), fixtureSource(SENTINEL), 'utf8');

  const storeDirectory = path.join(temp, 'store');
  await mkdir(storeDirectory, { recursive: true });

  const mock = await startMock();
  const checks = [];
  const report = {
    storeDirectory,
    checks,
    sessions: {},
  };

  try {
    /* --- 1: session A writes an original, then dies abruptly --------- */
    // The store is **single-writer** (§5.7): two OMP processes cannot write
    // into the same backend at the same time. The two sessions therefore
    // run **one after the other**, and session A is ended *abruptly* — no
    // shutdown callback runs, so its record survives in the store.
    const armA = await runRestoreArm({
      ompExe, temp, project, armName: 'write-a', mock, script: 'bash-then-restore',
      storeDirectory, isolationRoot, agentName: 'session-a',
      onMutated: async (_text, _reference, arm) => {
        // Abrupt end: the process dies without a shutdown callback, so the
        // store keeps A's persisted original and its journal entry.
        arm.kill();
      },
    });
    const finishedA1 = await armA.finish();
    const refA = referenceOf(finishedA1.captures);
    const sessionA = await sessionIdOf(finishedA1);

    checks.push({
      id: 'restore.session-a-wrote',
      status: refA === null ? 'BLOCKED' : 'PASS',
      code: refA === null ? RESTORE_DIAGNOSTIC_CODES.REFERENCE_MISSING : null,
      note: 'session A compressed a tool result and the host carries a session-bound reference',
    });
    if (refA === null || sessionA === null) return report;

    /* --- 2: session B writes an original, in the SAME store ----------- */
    // A's record is still there — the abrupt end did not purge it. B's
    // write must therefore land **beside** A's record, not on top of it.
    const armB = await runRestoreArm({
      ompExe, temp, project, armName: 'write-b', mock, script: 'bash-then-restore',
      storeDirectory, isolationRoot, agentName: 'session-b',
      onMutated: async (_text, _reference, arm) => {
        // B ends abruptly too: B's record must still be there when A is
        // purged, or there would be nothing left to compare.
        arm.kill();
      },
    });
    const finishedB = await armB.finish();
    const refB = referenceOf(finishedB.captures);
    const sessionB = await sessionIdOf(finishedB);

    checks.push({
      id: 'restore.session-b-wrote',
      status: refB === null ? 'BLOCKED' : 'PASS',
      code: refB === null ? RESTORE_DIAGNOSTIC_CODES.REFERENCE_MISSING : null,
      note: 'session B compressed a tool result in the same store',
    });
    if (refB === null || sessionB === null) return report;

    /* --- 3: the journal knows both sessions --------------------------- */
    const journalBefore = await readJournal(storeDirectory, JOURNAL_ID);
    const refsA = refsOfSession(journalBefore.refs, sessionA);
    const refsB = refsOfSession(journalBefore.refs, sessionB);
    const storageA = storageIdOf(refsA[0]);
    const storageB = storageIdOf(refsB[0]);
    report.sessions = {
      a: { sessionId: sessionA, storageId: storageA },
      b: { sessionId: sessionB, storageId: storageB },
    };

    checks.push({
      id: 'restore.two-sessions-two-storage-ids',
      status: storageA !== null && storageB !== null && storageA !== storageB ? 'PASS' : 'FAIL',
      code: null,
      note: 'the two sessions own two distinct storage ids, so they cannot share a file',
    });

    /* --- 4: the restore returns the redacted persisted original -------- */
    // The bytes the store actually wrote, read back from the envelopes.
    const storedBefore = await storedOriginalTexts(storeDirectory);
    const restoredA = toolResultText(finishedA1.captures, finishedA1.restoreId);
    const restoredAClass = classifyRestoreResult(restoredA);
    const restoredMatches = restoredA !== null && storedBefore.includes(restoredA);
    checks.push({
      id: 'restore.byte-exact-against-stored',
      status: restoredAClass.status === 'restored' && restoredMatches ? 'PASS' : 'FAIL',
      code: restoredAClass.status === 'restored' && restoredMatches
        ? null
        : RESTORE_DIAGNOSTIC_CODES.RESTORE_MISMATCH,
      note: 'the host returned exactly the bytes the store persisted',
    });

    /* --- 5: session A is resumed and ends ----------------------------- */
    // The resumed process runs the shutdown, which purges session A. The
    // purge is confirmed by the **store's own answer**, not by the
    // shutdown event.
    const purgeArm = await runRestoreArm({
      ompExe, temp, project, armName: 'purge-a', mock, script: 'restore-only',
      storeDirectory, isolationRoot, agentName: 'session-a',
      resume: sessionA, restoreReference: refA,
    });
    const finishedPurge = await purgeArm.finish();
    const purgeA = lifecycleRecord(finishedPurge.lifecycle, 'purge');
    const purgedA = purgeA !== undefined && purgeA.ok === true;
    checks.push({
      id: 'restore.session-a-purged',
      status: purgedA ? 'PASS' : 'FAIL',
      code: purgedA ? null : RESTORE_DIAGNOSTIC_CODES.PURGE_NOT_CONFIRMED,
      note: 'session A ended and the store confirmed the purge',
    });

    /* --- 6: after A's purge ------------------------------------------- */
    const filesAfter = await contentFileNames(storeDirectory);
    const aFileGone = storageA === null ? false : !filesAfter.includes(`${storageA}.json`);
    const bFilePresent = storageB === null ? false : filesAfter.includes(`${storageB}.json`);
    checks.push({
      id: 'restore.a-original-deleted',
      status: aFileGone ? 'PASS' : 'FAIL',
      code: aFileGone ? null : RESTORE_DIAGNOSTIC_CODES.STORE_NOT_WRITTEN,
      note: "session A's stored original file is gone from the store directory",
    });
    checks.push({
      id: 'restore.b-original-untouched',
      status: bFilePresent ? 'PASS' : 'FAIL',
      code: bFilePresent ? null : RESTORE_DIAGNOSTIC_CODES.STORE_NOT_WRITTEN,
      note: "session B's stored original file is still present after session A's purge",
    });

    // The journal must no longer hold A's ref, and must still hold B's.
    const journalAfter = await readJournal(storeDirectory, JOURNAL_ID);
    const refsAAfter = refsOfSession(journalAfter.refs, sessionA);
    const refsBAfter = refsOfSession(journalAfter.refs, sessionB);
    checks.push({
      id: 'restore.a-reference-dropped',
      status: refsAAfter.length === 0 ? 'PASS' : 'FAIL',
      code: null,
      note: "the journal no longer holds session A's reference",
    });
    checks.push({
      id: 'restore.b-reference-kept',
      status: refsBAfter.length === refsB.length && refsB.length > 0 ? 'PASS' : 'FAIL',
      code: null,
      note: "the journal still holds session B's reference",
    });

    /* --- 6b: a purge which cannot delete, and its retry ---------------- */
    // The store is **fail-closed**: a deletion which cannot be confirmed is
    // never reported as a confirmed deletion, and the obligation survives
    // in the journal. The **next** process must retry it.
    //
    // The failure is produced honestly: while the host is running, the
    // stored original is replaced by a **directory of the same name**, so
    // the backend can no longer unlink that path.
    const retryStore = path.join(temp, 'store-retry');
    await mkdir(retryStore, { recursive: true });
    const retryWrite = await runRestoreArm({
      ompExe, temp, project, armName: 'retry-write', mock, script: 'bash-then-restore',
      storeDirectory: retryStore, isolationRoot, agentName: 'session-retry',
      onMutated: async (_text, _reference, arm) => { arm.kill(); },
    });
    const finishedRetry = await retryWrite.finish();
    const retryJournal = await readJournal(retryStore, JOURNAL_ID);
    const retrySession = await sessionIdOf(finishedRetry);
    const retryRefs = refsOfSession(retryJournal.refs, retrySession);
    const retryStorage = storageIdOf(retryRefs[0]);

    // The purge runs in a resumed session. Before it can delete, the
    // stored original is replaced by a directory of the same name.
    const purgeFailArm = await runRestoreArm({
      ompExe, temp, project, armName: 'retry-purge-fail', mock, script: 'restore-only',
      storeDirectory: retryStore, isolationRoot, agentName: 'session-retry',
      resume: retrySession, restoreReference: referenceOf(finishedRetry.captures),
      onRestore: async () => {
        if (retryStorage === null) return;
        const target = path.join(retryStore, `${retryStorage}.json`);
        await rm(target, { force: true, recursive: true });
        await mkdir(target, { recursive: true });
      },
    });
    const finishedPurgeFail = await purgeFailArm.finish();
    const purgeRecord = lifecycleRecord(finishedPurgeFail.lifecycle, 'purge');
    const purgeFailed = purgeRecord !== undefined
      && purgeRecord.ok === false
      && purgeRecord.code === 'MCO_OMP_PURGE_NOT_CONFIRMED';
    checks.push({
      id: 'restore.failed-purge-is-not-confirmed',
      status: purgeFailed ? 'PASS' : 'FAIL',
      code: purgeFailed ? null : RESTORE_DIAGNOSTIC_CODES.PURGE_NOT_CONFIRMED,
      note: 'a purge which cannot delete reports the failure, never a confirmed deletion',
    });

    // The journal must carry the **pending deletion**: the obligation has
    // to survive the process.
    const journalPending = await readJournal(retryStore, JOURNAL_ID);
    const pendingRecorded = journalPending.pendingDeletions.length > 0;
    checks.push({
      id: 'restore.failed-purge-records-the-obligation',
      status: pendingRecorded ? 'PASS' : 'FAIL',
      code: null,
      note: 'the journal carries the pending deletion across the process boundary',
    });

    // The obstruction is removed: the path is a directory again, so the
    // deletion can succeed this time. The **next** process must retry it.
    // The retry is observable in the `open` result: the store reports how
    // many deletions it retried.
    if (retryStorage !== null) {
      await rm(path.join(retryStore, `${retryStorage}.json`), { force: true, recursive: true });
    }
    const retryArm = await runRestoreArm({
      ompExe, temp, project, armName: 'retry-recover', mock, script: 'restore-only',
      storeDirectory: retryStore, isolationRoot, agentName: 'session-retry-recover',
    });
    const finishedRetryArm = await retryArm.finish();
    const openRecord = lifecycleRecord(finishedRetryArm.lifecycle, 'open');
    // The lab fixture reports the counts as **numbers**, not as arrays.
    const retried = typeof openRecord?.retried === 'number'
      ? openRecord.retried
      : (Array.isArray(openRecord?.retried) ? openRecord.retried.length : 0);
    const stillPending = typeof openRecord?.stillPending === 'number'
      ? openRecord.stillPending
      : (Array.isArray(openRecord?.stillPending) ? openRecord.stillPending.length : 0);
    checks.push({
      id: 'restore.pending-purge-is-retried',
      status: retried > 0 ? 'PASS' : 'FAIL',
      code: retried > 0 ? null : RESTORE_DIAGNOSTIC_CODES.RETRY_NOT_OBSERVED,
      note: 'the next process retried the deletion the previous one could not confirm',
    });
    checks.push({
      id: 'restore.retry-clears-the-obligation',
      status: stillPending === 0 ? 'PASS' : 'FAIL',
      code: null,
      note: 'no deletion stayed pending after the retry',
    });

    /* --- 7: A's reference no longer resolves --------------------------- */
    // A **fresh** process offers A's reference. The host must refuse it
    // explicitly — never reconstruct it from the compressed text.
    const refusedArm = await runRestoreArm({
      ompExe, temp, project, armName: 'restore-a-after-purge', mock, script: 'restore-only',
      storeDirectory, isolationRoot, agentName: 'session-a',
      resume: sessionA, restoreReference: refA,
    });
    const refused = await refusedArm.finish();
    const refusedText = toolResultText(refused.captures, refusedArm.restoreId);
    const refusedClass = classifyRestoreResult(refusedText);
    const refusedExplicitly = refusedClass.status === 'refused'
      && refusedText !== null
      && !refusedText.includes('PASS test/module-0.test.js');
    checks.push({
      id: 'restore.a-reference-not-resolvable',
      status: refusedExplicitly ? 'PASS' : 'FAIL',
      code: refusedExplicitly ? null : RESTORE_DIAGNOSTIC_CODES.RESTORE_NOT_OBSERVED,
      note: "session A's reference no longer resolves and is refused explicitly",
    });

    /* --- 8: B's reference still resolves ------------------------------- */
    // The stored bytes are read **now**, before the restore arm runs: the
    // restore arm resumes B's session, and its own shutdown purges B.
    const storedForB = await storedOriginalTexts(storeDirectory);

    // Each restore arm resumes B's session, and that session's own
    // shutdown purges B's original. The two checks therefore run against
    // their **own copies** of the store, both taken before any restore
    // arm runs: each check finds the original alive.
    const bareStore = path.join(temp, 'store-bare');
    await mkdir(bareStore, { recursive: true });
    for (const name of await readdir(storeDirectory)) {
      if (!name.endsWith('.json')) continue;
      await copyFile(path.join(storeDirectory, name), path.join(bareStore, name));
    }
    const canonicalStore = path.join(temp, 'store-canonical');
    await mkdir(canonicalStore, { recursive: true });
    for (const name of await readdir(storeDirectory)) {
      if (!name.endsWith('.json')) continue;
      await copyFile(path.join(storeDirectory, name), path.join(canonicalStore, name));
    }
    // The bytes the store holds for B, read **before** any restore arm
    // runs: the arm resumes B's session, and that session's shutdown
    // purges B's original from the store it used.
    const storedForBare = await storedOriginalTexts(bareStore);
    const storedForCanonical = await storedOriginalTexts(canonicalStore);
    // The bare arm resumes B's session, and the resumed session's history
    // has to be **there**: OMP reads the session from the agent home, so
    // the bare arm gets its **own copy** of that home. The copy is taken
    // **before** any restore arm runs: the first resume's shutdown ends
    // the session, and a second one would find nothing left to resume.
    const bareHome = path.join(temp, 'agent-session-b-bare');
    await cp(path.join(temp, 'agent-session-b'), bareHome, { recursive: true });
    /* --- 8a: the model-transcribed shape resolves too ------------------ */
    // The first live A/B run (MiniMax M3, 15.11.2026) showed that a
    // **model** hands the reference to the restore tool **without** its
    // outer square brackets — six times, every call identical, every call
    // refused. This check drives the **real host** with exactly that
    // shape: the bare token, transcribed as the model transcribed it.
    //
    // It runs against its **own copy** of the store: the restore arm
    // resumes B's session, and that session's own shutdown purges B's
    // original. The copy keeps the two checks independent.
    const bareB = refB !== null && refB.startsWith('[') && refB.endsWith(']')
      ? refB.slice(1, -1)
      : refB;
    const restoreBare = await runRestoreArm({
      ompExe, temp, project, armName: 'restore-b-bare', mock, script: 'restore-only',
      storeDirectory: bareStore, isolationRoot, agentName: 'session-b-bare',
      resume: sessionB, restoreReference: bareB,
    });
    const restoredBare = await restoreBare.finish();
    const restoredBareText = toolResultText(restoredBare.captures, restoreBare.restoreId);
    const restoredBareClass = classifyRestoreResult(restoredBareText);
    const restoredBareMatches = restoredBareText !== null && storedForBare.includes(restoredBareText);
    checks.push({
      id: 'restore.b-reference-without-brackets-still-resolvable',
      status: restoredBareClass.status === 'restored' && restoredBareMatches ? 'PASS' : 'FAIL',
      code: restoredBareClass.status === 'restored' && restoredBareMatches
        ? null
        : RESTORE_DIAGNOSTIC_CODES.RESTORE_MISMATCH,
      note: 'the reference the model transcribed — without the outer brackets — restores through the real host',
    });


    // The restore runs in session **B** — the tool refuses before it
    // touches the store when the session was not admitted, so the arm has
    // to resume B's session rather than start a fresh one.
    const restoreB = await runRestoreArm({
      ompExe, temp, project, armName: 'restore-b', mock, script: 'restore-only',
      storeDirectory: canonicalStore, isolationRoot, agentName: 'session-b',
      resume: sessionB, restoreReference: refB,
    });
    const restoredB = await restoreB.finish();
    const restoredBText = toolResultText(restoredB.captures, restoreB.restoreId);
    const restoredBClass = classifyRestoreResult(restoredBText);
    const restoredBMatches = restoredBText !== null && storedForCanonical.includes(restoredBText);
    checks.push({
      id: 'restore.b-reference-still-resolvable',
      status: restoredBClass.status === 'restored' && restoredBMatches ? 'PASS' : 'FAIL',
      code: restoredBClass.status === 'restored' && restoredBMatches
        ? null
        : RESTORE_DIAGNOSTIC_CODES.RESTORE_MISMATCH,
      note: "session B's reference still resolves and returns exactly its own bytes",
    });
  } finally {
    await mock.close();
  }

  return report;
}

/**
 * Waits until **two** sessions have a record in the journal.
 *
 * The journal is the authority: a record exists only once the store wrote
 * it. The wait has a deadline — a store which never receives the second
 * record must not hang the acceptance.
 *
 * @param {string} storeDirectory
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
async function waitForBothSessions(storeDirectory, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const journal = await readJournal(storeDirectory, JOURNAL_ID);
    const sessions = new Set(journal.refs.map((ref) => ref?.sessionId).filter((id) => typeof id === 'string'));
    if (sessions.size >= 2) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

/**
 * The session id an arm's session carries.
 *
 * @param {object} arm
 * @returns {string|null}
 */
async function sessionIdOf(arm) {
  const id = arm?.session?.sessionId;
  if (typeof id === 'string' && id.length > 0) return id;
  try {
    const parsed = JSON.parse(await readFile(path.join(arm.agentDir, 'tk12-nc-session.json'), 'utf8'));
    return typeof parsed?.sessionId === 'string' && parsed.sessionId.length > 0 ? parsed.sessionId : null;
  } catch {
    return null;
  }
}

/**
 * The reference the host carried after the arm's bash result.
 *
 * @param {object} arm
 * @returns {string|null}
 */
function referenceOf(captures) {
  for (const capture of captures) {
    const messages = Array.isArray(capture?.body?.messages) ? capture.body.messages : [];
    for (const message of messages) {
      if (message?.role !== 'tool' && message?.role !== 'toolResult') continue;
      const references = referencesIn(toolText(message));
      if (references.length === 1) return references[0];
    }
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* The command-line entry point                                         */
/* ------------------------------------------------------------------ */

/**
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv) {
  let ompExe = null;
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] === '--omp') { ompExe = argv[index + 1]; index += 1; }
  }
  if (ompExe === null || ompExe.length === 0) {
    process.stdout.write(`${JSON.stringify({
      ok: false,
      code: RESTORE_DIAGNOSTIC_CODES.OMP_EXE_REQUIRED,
      note: 'the native restore acceptance needs an absolute path to the OMP binary',
    })}\n`);
    return 1;
  }

  const report = await runNativeRestore({ ompExe });
  const failed = report.checks.filter((check) => check.status === 'FAIL');
  const blocked = report.checks.filter((check) => check.status === 'BLOCKED');
  process.stdout.write(`${JSON.stringify({
    ok: failed.length === 0 && blocked.length === 0,
    sessions: report.sessions,
    checks: report.checks,
    summary: {
      pass: report.checks.filter((check) => check.status === 'PASS').length,
      fail: failed.length,
      blocked: blocked.length,
    },
  }, null, 2)}\n`);
  return failed.length === 0 && blocked.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  process.exitCode = await main(process.argv.slice(2));
}
