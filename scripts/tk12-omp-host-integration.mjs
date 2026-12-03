#!/usr/bin/env node
/**
 * TK-12 — native host-integration acceptance against the installed OMP.
 *
 * This runner loads the **production** OMP extension factory into a real OMP
 * process and observes the host contract on **real events**:
 *
 * - the extension loads from an explicit absolute module path;
 * - the restore tool is registered with the host and offered to the model;
 * - the durable store is opened (and recovered) before the first write;
 * - the production factory really mutates the tool result;
 * - the persisted session entry carries the transformed data and no secret;
 * - the host executes the restore tool and it returns exactly the redacted
 *   bytes the store persisted;
 * - an abruptly ended process leaves a recoverable store, and the next
 *   process recovers it, restores the original, purges the session and
 *   releases the backend.
 *
 * **A mock answer is never a proof.** The mock is the *model*: it answers
 * with assistant messages and tool **calls**, never with a tool result.
 * Every tool result in a captured request was produced by the OMP host. A
 * check therefore never passes on the mock's word alone — the session entry,
 * the store directory and the extension's own report must agree as well.
 *
 * **The store is isolated.** The OMP child process gets an isolated
 * `LOCALAPPDATA` and the extension an explicit temporary store directory. No
 * user store is opened — not for the recovery pass, not for a write and not
 * for a purge.
 *
 * The loopback mock on 127.0.0.1 is the only model endpoint. No real
 * provider, no credential, no production installation.
 *
 * Usage:
 *   node scripts/tk12-omp-host-integration.mjs --omp <absolute path to omp>
 *
 * Setting `MCO_TK12_HI_KEEP=1` keeps the temporary directories of the run
 * (the agent homes, the isolated stores and the captured artifacts) and
 * prints their path. It is a diagnostic aid; the default is to remove them.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { QUALIFIED_OMP_VERSIONS } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import {
  isolatedProductiveStoreDirectory,
  isolatedRunEnvironment,
} from './tk14-r22-isolation.mjs';

import { reasoningDeclaration } from './tk14-model-capability.mjs';
import {
  findPersistedToolResult,
  fixtureSource,
  restoredMatchesRedactedOriginal,
  sessionSecretLocations,
  storedOriginalTexts,
  toolText,
} from './tk12-omp-native-contracts.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk12-omp-host-integration-probe.ts');
const RESTORE_TOOL_NAME = 'mco_restore_original';
const MAX_CHILD_MS = 120_000;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const TOOL_ID = 'call_mco_hi_bash_0001';
const RESTORE_ID = 'call_mco_hi_restore_0001';
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/;
const SUMMARY_MARKER = '[mco-log-summary:v1';
/**
 * The sentinel is a catalogue-shaped credential: it is removed by the
 * redaction before the compression, so it must not survive in the session,
 * in the wire or in the store.
 */
const SENTINEL = 'sk-mcotk12hostmarker4v7q';
/**
 * The content of the pre-existing user store. It is a marker, not a
 * credential: its only job is to make a change in the user store
 * visible in the byte-for-byte comparison.
 */
const USER_STORE_SENTINEL = 'mco-tk12-user-store-sentinel';

/** Stable, content-free diagnostics. */
export const HOST_DIAGNOSTIC_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_HI_OMP_EXE_REQUIRED',
  OMP_VERSION_MISSING: 'MCO_HI_OMP_VERSION_MISSING',
  OMP_VERSION_UNSUPPORTED: 'MCO_HI_OMP_VERSION_UNSUPPORTED',
  RUN_ERROR: 'MCO_HI_RUN_ERROR',
  EXTENSION_NOT_LOADED: 'MCO_HI_EXTENSION_NOT_LOADED',
  TOOL_NOT_REGISTERED: 'MCO_HI_TOOL_NOT_REGISTERED',
  STORE_NOT_OPENED: 'MCO_HI_STORE_NOT_OPENED',
  TOOL_RESULT_NOT_DISPATCHED: 'MCO_HI_TOOL_RESULT_NOT_DISPATCHED',
  SHUTDOWN_NOT_OBSERVED: 'MCO_HI_SHUTDOWN_NOT_OBSERVED',
  SUBAGENT_ADMITTED: 'MCO_HI_SUBAGENT_ADMITTED',
  MUTATION_NOT_OBSERVED: 'MCO_HI_MUTATION_NOT_OBSERVED',
  SESSION_SECRET_LEAK: 'MCO_HI_SESSION_SECRET_LEAK',
  RESTORE_NOT_EXECUTED: 'MCO_HI_RESTORE_NOT_EXECUTED',
  RESTORE_MISMATCH: 'MCO_HI_RESTORE_MISMATCH',
  STORE_NOT_WRITTEN: 'MCO_HI_STORE_NOT_WRITTEN',
  STORE_NOT_RECOVERED: 'MCO_HI_STORE_NOT_RECOVERED',
  PURGE_NOT_CONFIRMED: 'MCO_HI_PURGE_NOT_CONFIRMED',
  BACKEND_NOT_RELEASED: 'MCO_HI_BACKEND_NOT_RELEASED',
});

/**
 * The exact OMP runtimes this host integration was qualified against.
 * They are the **version column** of the runtime registry, which names
 * every qualified build by its version and its SHA-256 digest.
 */
export const EXPECTED_OMP_VERSIONS = QUALIFIED_OMP_VERSIONS;

/** The default runtime pin; it remains 18.20.2. */
export const EXPECTED_OMP_VERSION = '18.20.2';

export function ompRuntimeVersion(ompExe) {
  return new Promise((resolve) => {
    const child = spawn(ompExe, ['--version'], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), 10_000);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8').slice(0, 256); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 256); });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', () => {
      clearTimeout(timer);
      const value = (stdout.trim() || stderr.trim()).replace(/^omp\//, '');
      resolve(/^\d+\.\d+\.\d+$/.test(value) ? value : null);
    });
  });
}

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

function reply(res, body, message) {
  const finished = message.tool_calls ? 'tool_calls' : 'stop';
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-tk12-host', object: 'chat.completion',
      created: 100, model: 'fixture',
      choices: [{ index: 0, message, finish_reason: finished }],
      usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
    }));
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  const delta = message.tool_calls
    ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
    : { role: 'assistant', content: message.content };
  const chunk = (fragment, reason) => JSON.stringify({
    id: 'chatcmpl-tk12-host', object: 'chat.completion.chunk',
    created: 100, model: 'fixture',
    choices: [{ index: 0, delta: fragment, finish_reason: reason }],
  });
  res.write('data: ' + chunk(delta, null) + '\n\n');
  res.write('data: ' + chunk({}, finished) + '\n\n');
  res.end('data: [DONE]\n\n');
}

/**
 * The loopback mock. It is the **model**: it answers with an assistant
 * message or a tool **call** and never with a tool result, so every tool
 * result in a captured request was produced by the OMP host.
 */
async function startMock() {
  const captures = [];
  let script = 'bash-then-restore';
  let restoreReference = null;
  let onMutated = null;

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
        let message;
        if (script === 'restore-only') {
          const answered = tools.some(
            (tool) => (tool?.tool_call_id ?? tool?.toolCallId) === RESTORE_ID,
          );
          message = !answered && restoreReference !== null
            ? toolCallMessage(RESTORE_ID, RESTORE_TOOL_NAME, { reference: restoreReference })
            : { role: 'assistant', content: 'TK12_HOST_COMPLETE' };
        } else if (tools.length === 0) {
          message = toolCallMessage(TOOL_ID, 'bash', { command: 'node tk12_fixture.mjs' });
        } else if (tools.length === 1) {
          const text = toolText(tools[0]);
          const refs = text.match(REF_PATTERN);
          if (refs !== null && refs.length === 1) {
            message = toolCallMessage(RESTORE_ID, RESTORE_TOOL_NAME, { reference: refs[0] });
            if (onMutated !== null) await onMutated(text, refs[0]);
          } else {
            message = { role: 'assistant', content: 'TK12_HOST_COMPLETE' };
          }
        } else {
          message = { role: 'assistant', content: 'TK12_HOST_COMPLETE' };
        }
        captures.push({ raw, body });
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
    begin(scriptName, options = {}) {
      captures.length = 0;
      script = scriptName;
      restoreReference = options.restoreReference ?? null;
      onMutated = options.onMutated ?? null;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The environment of the OMP child.
 *
 * The allow-list keeps credentials and proxy settings out of the child. The
 * per-user variables are **not** inherited: they are removed and replaced
 * by the isolated tree of this run, so the child cannot reach the user's
 * store, the user's configuration or the user's cache on any platform.
 */
function safeEnv(agentDir, mode, storeDirectory, isolationRoot, ompVersion) {
  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR',
    'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }
  const env = {};
  env.PI_CODING_AGENT_DIR = agentDir;
  // OMP's own update is switched off for the run: the measurement must
  // not be able to replace the binary it runs against.
  env.PI_CONFIG_FILES = path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml');
  env.MCO_TK12_HI_MODE = mode;
  env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
  env.MCO_TK12_HI_STORE_DIR = storeDirectory;
  env.MCO_TK12_HI_OMP_VERSION = ompVersion;
  env.NO_COLOR = '1';
  // The isolation is applied to the **allow-listed** environment only: the
  // overlay replaces the per-user variables, it never widens the set of
  // variables the child sees.
  return { ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }), ...env };
}

async function readJsonLines(file) {
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return [];
  const records = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    try { records.push(JSON.parse(line)); } catch { records.push(null); }
  }
  return records;
}

async function findSessionFiles(agentDir) {
  const files = [];
  async function scan(current) {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await scan(full);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(full);
    }
  }
  await scan(path.join(agentDir, 'sessions'));
  return files.sort();
}

/**
 * Runs one isolated OMP arm with the production extension.
 *
 * @param {object} options
 * @param {object} [options.watchDirectory] a directory which is observed
 *   **while the child runs**. The observation is the live counterpart of
 *   the final comparison: a store which is opened and released again
 *   leaves no trace in the final state, but it is visible while it is
 *   open.
 * @param {() => Promise<void>} [options.onMutated] called while the host
 *   is still running
 * @returns {Promise<object>} content-free observations
 */
export async function runHostArm({
  ompExe, temp, project, mock, mode, armName, storeDirectory, isolationRoot,
  ompVersion, agentName, resume, script, restoreReference, onMutated,
  killAfterMutation, watchDirectory = null,
}) {
  /**
   * The live observation of the watched directory. It records whether the
   * directory ever carried anything beyond its own prepared content
   * while the child was running.
   */
  let watchTouched = false;
  let watchBaseline = null;
  if (watchDirectory !== null) {
    watchBaseline = await snapshotDirectory(watchDirectory);
  }
  const watch = async () => {
    if (watchDirectory === null || watchBaseline === null) return;
    const now = await snapshotDirectory(watchDirectory);
    if (!snapshotsMatch(watchBaseline, now)) watchTouched = true;
  };
  const agentDir = path.join(temp, 'agent-' + (agentName ?? armName));
  await mkdir(agentDir, { recursive: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk12:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: TK-12 Host Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + reasoningDeclaration('mco-tk12/fixture'), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const args = [
    '--no-extensions', '--no-title',
    '--model=mco-tk12/fixture',
    '--approval-mode=yolo',
    '--tools=bash,' + RESTORE_TOOL_NAME,
    '--max-time=90', '-p',
    '--extension=' + EXTENSION,
  ];
  if (resume !== undefined && resume !== null) args.push('--resume=' + resume);
  args.push('Use the bash tool once on the synthetic local fixture and finish.');

  const child = spawn(ompExe, args, {
    cwd: project,
    env: safeEnv(agentDir, mode, storeDirectory, isolationRoot, ompVersion),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  mock.begin(script, {
    restoreReference,
    onMutated: async () => {
      // The live observation happens **while the host is still running**:
      // this is the moment at which a wrongly opened user store carries
      // its lock file and its journal.
      await watch();
      if (killAfterMutation === true) {
        // Abrupt end: the process dies without any shutdown callback, so the
        // store keeps the persisted original and its journal entry.
        child.kill();
        return;
      }
      if (typeof onMutated === 'function') await onMutated();
    },
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 4096); });
  const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
  const closed = new Promise((resolve) => {
    child.on('error', () => resolve({ code: null, signal: null }));
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  const result = await closed;
  clearTimeout(timer);

  const lifecycle = await readJsonLines(path.join(agentDir, 'tk12-hi-lifecycle.jsonl'));
  let session = null;
  try {
    session = JSON.parse(await readFile(path.join(agentDir, 'tk12-hi-session.json'), 'utf8'));
  } catch { session = null; }
  const sessionFiles = await findSessionFiles(agentDir);
  const sessionTexts = await Promise.all(
    sessionFiles.map((file) => readFile(file, 'utf8').catch(() => '')),
  );
  return {
    exitCode: result.code,
    signal: result.signal,
    lifecycle,
    session,
    sessionText: sessionTexts.join('\n'),
    captures: mock.captures.slice(),
    stderr,
    /** Whether the watched directory changed while the child was running. */
    watchTouched,
  };
}

/**
 * The tool message of one tool call in a captured request.
 */
function toolMessageOf(captures, toolCallId) {
  for (const capture of captures) {
    const messages = Array.isArray(capture?.body?.messages) ? capture.body.messages : [];
    for (const message of messages) {
      if (message?.role !== 'tool' && message?.role !== 'toolResult') continue;
      if ((message?.tool_call_id ?? message?.toolCallId) !== toolCallId) continue;
      return message;
    }
  }
  return null;
}

/**
 * A content snapshot of a directory tree.
 *
 * The isolation proof must not depend on a single marker file: a store
 * which was opened briefly and written to and then cleaned up again
 * leaves no lock file behind, yet it *was* opened. The snapshot records
 * every file with its size and its bytes, so any change — a new file, a
 * deleted file, a rewritten file — is visible.
 *
 * @param {string} directory the directory to snapshot
 * @returns {Promise<Map<string, string>>} file name -> content digest
 */
export async function snapshotDirectory(directory) {
  const snapshot = new Map();
  const scan = async (current, prefix) => {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      const key = prefix + entry.name;
      if (entry.isDirectory()) {
        snapshot.set(key + '/', 'dir');
        await scan(full, key + '/');
        continue;
      }
      const bytes = await readFile(full).catch(() => null);
      snapshot.set(key, bytes === null ? 'unreadable' : bytes.toString('base64'));
    }
  };
  await scan(directory, '');
  return snapshot;
}

/**
 * Whether two directory snapshots are identical.
 *
 * @param {Map<string, string>} before the snapshot from before the run
 * @param {Map<string, string>} after the snapshot from after the run
 * @returns {boolean} whether the directory is byte-identical
 */
export function snapshotsMatch(before, after) {
  if (before.size !== after.size) return false;
  for (const [key, value] of before) {
    if (!after.has(key)) return false;
    if (after.get(key) !== value) return false;
  }
  return true;
}

/**
 * The names of the tools the host offered to the model in a request.
 */
function offeredToolNames(captures) {
  const names = [];
  for (const capture of captures) {
    const tools = Array.isArray(capture?.body?.tools) ? capture.body.tools : [];
    for (const tool of tools) {
      const name = tool?.function?.name ?? tool?.name;
      if (typeof name === 'string' && !names.includes(name)) names.push(name);
    }
  }
  return names;
}

/**
 * The full native host-integration acceptance.
 *
 * @param {object} options
 * @param {string} options.ompExe absolute path of the installed OMP binary
 */
export async function runHostIntegration({ ompExe } = {}) {
  if (typeof ompExe !== 'string' || !path.isAbsolute(ompExe)) {
    return {
      overall: 'BLOCKED', code: HOST_DIAGNOSTIC_CODES.OMP_EXE_REQUIRED,
      checks: [], runtime: null,
    };
  }
  const ompVersion = await ompRuntimeVersion(ompExe);
  if (ompVersion === null) {
    return {
      overall: 'BLOCKED', code: HOST_DIAGNOSTIC_CODES.OMP_VERSION_MISSING,
      checks: [], runtime: { ompVersion: null },
    };
  }
  if (!EXPECTED_OMP_VERSIONS.includes(ompVersion)) {
    return {
      overall: 'BLOCKED', code: HOST_DIAGNOSTIC_CODES.OMP_VERSION_UNSUPPORTED,
      checks: [], runtime: { ompVersion },
    };
  }

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk12-host-integration-'));
  let mock = null;
  const checks = [];
  try {
    const project = path.join(temp, 'project');
    await mkdir(project, { recursive: true });
    const originalText = fixtureSource(SENTINEL);
    await writeFile(path.join(project, 'tk12_fixture.mjs'), originalText, 'utf8');
    // The **isolated per-user tree** of this run: the child process cannot
    // reach the user's store, the user's configuration or the user's cache
    // — on Windows, on Linux and on macOS. The variables which carry a
    // per-user location are replaced by the platform's own rules, not by a
    // Windows-shaped guess.
    const isolationRoot = path.join(temp, 'isolated-user');
    await mkdir(isolationRoot, { recursive: true });
    // The **user store** of this run: the platform's per-user originals
    // directory, resolved **through the isolated environment**. It is
    // prepared *before* the run with a sentinel file, so the isolation
    // proof compares real content before and after — not the presence of
    // a lock file which a released backend removes again.
    const userStore = isolatedProductiveStoreDirectory({ root: isolationRoot });
    await mkdir(userStore, { recursive: true });
    await writeFile(path.join(userStore, 'sentinel.json'), USER_STORE_SENTINEL, 'utf8');
    const userStoreBefore = await snapshotDirectory(userStore);
    const productStore = path.join(temp, 'store-product');
    const recoveryStore = path.join(temp, 'store-recovery');
    await mkdir(productStore, { recursive: true });
    await mkdir(recoveryStore, { recursive: true });
    mock = await startMock();

    /* --- arm 1: the product lifecycle ---------------------------------- */
    // The bytes the store actually persisted are captured **while the host
    // is still running**: the shutdown purges the session, and afterwards
    // the original is legitimately gone.
    let persistedOriginals = [];
    const product = await runHostArm({
      ompExe, temp, project, mock, mode: 'product', armName: 'product',
      storeDirectory: productStore, isolationRoot, ompVersion,
      script: 'bash-then-restore', watchDirectory: userStore,
      onMutated: async () => {
        persistedOriginals = await storedOriginalTexts(productStore);
      },
    });
    const sessionStart = product.lifecycle.find((r) => r?.ev === 'session-start') ?? null;
    const shutdown = product.lifecycle.find((r) => r?.ev === 'shutdown') ?? null;

    checks.push({
      id: 'host.extension-loaded',
      status: sessionStart !== null ? 'PASS' : 'FAIL',
      note: 'the real OMP host loaded the production extension module',
    });
    checks.push({
      id: 'host.restore-tool-registered',
      status: sessionStart?.registered === true && sessionStart?.hostKnowsRestoreTool === true
        ? 'PASS' : 'FAIL',
      note: 'the host accepted mco_restore_original and knows it in its own catalogue',
    });
    checks.push({
      id: 'host.restore-tool-offered',
      status: offeredToolNames(product.captures).includes(RESTORE_TOOL_NAME) ? 'PASS' : 'FAIL',
      note: 'the host offered the restore tool to the model',
    });
    checks.push({
      id: 'host.main-session-admitted',
      status: sessionStart?.agentKind === 'main' && sessionStart?.admitted === true
        ? 'PASS' : 'FAIL',
      note: 'the main agent session was admitted by the release gate',
    });
    checks.push({
      id: 'host.store-opened',
      status: sessionStart?.opened === true ? 'PASS' : 'FAIL',
      note: 'the persistent store was opened (recovered) before the first write',
    });

    // The mutation: the production factory really shortened the tool
    // result, and the **persisted session entry** carries the transformed
    // data — not the mock's echo.
    const persisted = findPersistedToolResult(product.sessionText, TOOL_ID);
    const persistedText = JSON.stringify(persisted?.content ?? null);
    const mutated = shutdown?.mutated === true
      && typeof persisted?.content?.[0]?.text === 'string'
      && persisted.content[0].text.includes(SUMMARY_MARKER)
      && persistedText.includes(SUMMARY_MARKER);
    checks.push({
      id: 'host.tool-result-mutated',
      status: mutated ? 'PASS' : 'FAIL',
      note: 'the product factory shortened the tool result and the session entry carries it',
    });
    checks.push({
      id: 'host.session-secret-free',
      status: sessionSecretLocations(product.sessionText, SENTINEL).length === 0 ? 'PASS' : 'FAIL',
      note: 'the persisted session carries no secret in content or in details',
    });

    // The restore: the host executed the registered tool, and it returned
    // exactly the bytes the store persisted.
    const restoreMessage = toolMessageOf(product.captures, RESTORE_ID);
    const restoredText = restoreMessage === null ? null : toolText(restoreMessage);
    const integrity = restoredText === null
      ? { ok: false, reason: 'no restore result' }
      : restoredMatchesRedactedOriginal(originalText, restoredText, persistedOriginals);
    checks.push({
      id: 'host.restore-executed',
      status: restoredText !== null ? 'PASS' : 'FAIL',
      note: 'the OMP host executed the registered restore tool',
    });
    checks.push({
      id: 'host.restore-integrity',
      status: integrity.ok ? 'PASS' : 'FAIL',
      note: 'the restore returned exactly the redacted bytes the store persisted',
    });
    checks.push({
      id: 'host.store-written',
      status: persistedOriginals.length > 0 ? 'PASS' : 'FAIL',
      note: 'the isolated store holds the persisted original',
    });
    const afterPurge = await storedOriginalTexts(productStore);
    checks.push({
      id: 'host.purge-confirmed',
      status: shutdown?.purged === true && afterPurge.length === 0 ? 'PASS' : 'FAIL',
      note: 'the session purge was confirmed by the store itself, not by the shutdown event',
    });
    checks.push({
      id: 'host.backend-released',
      status: shutdown?.released === true ? 'PASS' : 'FAIL',
      note: 'the durable backend was released deterministically',
    });

    /* --- arm 2 and 3: the abrupt end and the recovery ------------------ */
    const written = await runHostArm({
      ompExe, temp, project, mock, mode: 'product', armName: 'write',
      storeDirectory: recoveryStore, isolationRoot, ompVersion,
      script: 'bash-then-restore', killAfterMutation: true,
      watchDirectory: userStore,
    });
    const writtenOriginals = await storedOriginalTexts(recoveryStore);
    const writtenSession = written.session?.sessionId ?? null;
    const reference = (() => {
      const message = toolMessageOf(written.captures, TOOL_ID);
      if (message === null) return null;
      const found = toolText(message).match(REF_PATTERN);
      return found === null ? null : found[0];
    })();

    checks.push({
      id: 'host.abrupt-end-keeps-store',
      status: writtenOriginals.length > 0 ? 'PASS' : 'FAIL',
      note: 'the abruptly ended process left the persisted original behind',
    });

    let recovered = null;
    if (writtenSession !== null && reference !== null) {
      recovered = await runHostArm({
        ompExe, temp, project, mock, mode: 'product', armName: 'recover',
        storeDirectory: recoveryStore, isolationRoot, ompVersion,
        agentName: 'write', resume: writtenSession, script: 'restore-only',
        restoreReference: reference, watchDirectory: userStore,
      });
    }
    const recoveredStart = recovered?.lifecycle.find((r) => r?.ev === 'session-start') ?? null;
    const recoveredShutdown = recovered?.lifecycle.find((r) => r?.ev === 'shutdown') ?? null;
    const recoveredMessage = recovered === null ? null : toolMessageOf(recovered.captures, RESTORE_ID);
    const recoveredText = recoveredMessage === null ? null : toolText(recoveredMessage);
    const recoveredIntegrity = recoveredText === null
      ? { ok: false, reason: 'no restore result' }
      : restoredMatchesRedactedOriginal(originalText, recoveredText, writtenOriginals);
    checks.push({
      id: 'host.store-recovered',
      status: recoveredStart?.opened === true && recoveredIntegrity.ok ? 'PASS' : 'FAIL',
      note: 'the next process recovered the store and restored the original',
    });
    checks.push({
      id: 'host.recovery-purge-confirmed',
      status: recoveredShutdown?.purged === true && recoveredShutdown?.released === true
        ? 'PASS' : 'FAIL',
      note: 'the recovering process confirmed the purge and released the backend',
    });

    // The isolation proof. The **user store** of this run — the platform's
    // per-user originals directory — is compared byte for byte with the
    // snapshot taken before the first arm.
    //
    // The presence of a `.mco.lock` file is *not* the proof: a released
    // backend removes its lock again, so a store which was opened briefly
    // and written to would leave no trace in the lock file. The real
    // evidence is the content of the store directory itself: a new file,
    // a changed file or a deleted file all fail the check.
    const userStoreAfter = await snapshotDirectory(userStore);
    const userStoreIntact = snapshotsMatch(userStoreBefore, userStoreAfter);
    checks.push({
      id: 'host.store-isolation',
      status: userStoreIntact ? 'PASS' : 'FAIL',
      note: 'the OMP child never changed the pre-existing user store',
    });
    // The **live** observation: the store was also watched while the
    // children were running. A store which was opened and released again
    // leaves the final state unchanged, but it was open — and the live
    // observation sees its lock file and its journal.
    const liveTouched = [product, written, recovered]
      .filter((arm) => arm !== null && arm !== undefined)
      .some((arm) => arm.watchTouched === true);
    checks.push({
      id: 'host.store-isolation-live',
      status: liveTouched ? 'FAIL' : 'PASS',
      note: 'the user store was never open while the OMP children ran',
    });
    // The lock file is still worth reporting on its own: a store which
    // stayed locked after the run would mean a leaked backend handle.
    const residualLock = await readFile(
      path.join(userStore, '.mco.lock'), 'utf8',
    ).catch(() => null);
    checks.push({
      id: 'host.user-store-unlocked',
      status: residualLock === null ? 'PASS' : 'FAIL',
      note: 'the user store carries no residual lock after the run',
    });

    const failed = checks.filter((check) => check.status === 'FAIL');
    return {
      overall: failed.length === 0 ? 'PASS' : 'FAIL',
      code: failed.length === 0 ? null : HOST_DIAGNOSTIC_CODES.RUN_ERROR,
      checks,
      runtime: { ompVersion, platform: process.platform, arch: process.arch },
      session: product.session === null ? null : { agentKind: product.session.agentKind ?? null },
    };
  } catch {
    return {
      overall: 'BLOCKED', code: HOST_DIAGNOSTIC_CODES.RUN_ERROR,
      checks, runtime: { ompVersion },
    };
  } finally {
    if (mock) await mock.close().catch(() => {});
    if (process.env.MCO_TK12_HI_KEEP === '1') {
      process.stdout.write('TK12 HOST TEMP KEPT ' + temp + '\n');
    } else {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }
}

const direct = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  const args = process.argv.slice(2);
  const ompExe = args.length === 2 && args[0] === '--omp' ? args[1] : null;
  const run = await runHostIntegration({ ompExe });
  if (run.code !== null && run.code !== undefined) {
    process.stdout.write('TK-12 HOST INTEGRATION BLOCKED: ' + run.code + '\n');
  }
  for (const check of run.checks) {
    process.stdout.write(
      check.id.padEnd(36) + ' ' + check.status.padEnd(7) + ' ' + (check.note ?? '') + '\n',
    );
  }
  process.stdout.write('OVERALL ' + run.overall + '\n');
  process.exitCode = run.overall === 'PASS' ? 0 : 1;
}
