#!/usr/bin/env node
/**
 * TK-13 — native Pi 0.85.1 host-integration acceptance.
 *
 * **LAB ONLY / never production.** This runner loads the **real**
 * `packages/mco-adapter-pi` extension into the **actually installed** Pi CLI
 * and proves that the native Pi host — not a simulation — performs the
 * restore. Nothing but a loopback mock provider on 127.0.0.1 is contacted.
 * No real provider, no credential, no upload, no production activation.
 *
 * ## What is proved
 *
 * Unlike the C1–C11 runner, this runner makes **native-host** claims:
 *
 * 1. the real adapter extension is **loaded** by Pi,
 * 2. the restore tool is **registered** and **offered** to the model in Pi's
 *    own provider request,
 * 3. Pi's own `bash` tool result is **shortened** by the adapter,
 * 4. the original is **durably stored before** the mutation is published,
 * 5. Pi's native host **executes** the restore tool and receives the stored
 *    bytes,
 * 6. Pi's **session JSONL carries no secret**,
 * 7. the store is **purged** and **released** at `session_shutdown`.
 *
 * Every claim is an observation of the running Pi process: the extension's
 * own report, the captured request bodies, the persisted session file and the
 * store directory. Nothing is constructed.
 *
 * ## Isolation
 *
 * The extension is loaded through a lab-only wrapper
 * (`fixtures/tk13-pi-extension-loader.ts`) that points the adapter's durable
 * store at an **isolated** directory. `~/.pi/agent` and the user's MCO store
 * are never read and never written: the child environment is an allow-list
 * and `PI_CODING_AGENT_DIR` points Pi's whole configuration at the run's own
 * directory.
 *
 * Usage:
 *   node scripts/tk13-pi-host-integration.mjs --pi <absolute path to pi.cmd>
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';

import {
  findPersistedToolResult,
  offeredToolNames,
  persistedToolText,
  piRuntimeVersion,
  readStoreSnapshot,
  safeEnv,
  selectToolResultRequest,
  spawnPi,
  toolCallIdOf,
  toolMessages,
  toolText,
  fixtureOutputText,
  FIXTURE_COMMAND,
  FIXTURE_FILE,
  RESTORE_TOOL_NAME,
} from './tk13-pi-native-contracts.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk13-pi-extension-loader.ts');

const TOOL_ID = 'call_mco_hi_bash_0001';
const RESTORE_ID = 'call_mco_hi_restore_0001';

/**
 * The synthetic secret that stands for a credential in the tool output.
 *
 * It is a catalogue-detected secret, so the redaction removes it from the
 * stored original, from the published summary and from the session.
 */
const SENTINEL = 'sk-mcotk13hostmarker4v7q';

/** The bounded sizes. A child never gets an unbounded amount of data. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;
const MAX_HOST_OUTPUT_BYTES = 4096;
const MAX_CHILD_MS = 120_000;

/** Stable, content-free diagnostics. */
export const HOST_DIAGNOSTIC_CODES = Object.freeze({
  VERIFIED: 'MCO_PHI_CHECK_VERIFIED',
  VIOLATION: 'MCO_PHI_CHECK_VIOLATION',
  NO_EXTENSION: 'MCO_PHI_EXTENSION_NOT_LOADED',
  NO_REGISTRATION: 'MCO_PHI_RESTORE_TOOL_NOT_REGISTERED',
  NOT_ADVERTISED: 'MCO_PHI_RESTORE_TOOL_NOT_ADVERTISED',
  NOT_SHORTENED: 'MCO_PHI_TOOL_RESULT_NOT_SHORTENED',
  NOT_STORED_FIRST: 'MCO_PHI_ORIGINAL_NOT_STORED_BEFORE_MUTATION',
  RESTORE_NOT_EXECUTED: 'MCO_PHI_RESTORE_NOT_EXECUTED_BY_HOST',
  RESTORE_BYTES_MISMATCH: 'MCO_PHI_RESTORE_BYTES_MISMATCH',
  SESSION_SECRET_LEAK: 'MCO_PHI_SESSION_SECRET_LEAK',
  NOT_PURGED: 'MCO_PHI_STORE_NOT_PURGED',
  NOT_RELEASED: 'MCO_PHI_STORE_NOT_RELEASED',
  LIFECYCLE_LIMITATION: 'MCO_PHI_LIFECYCLE_LIMITATION',
  CHILD_FAILED: 'MCO_PHI_CHILD_FAILED',
  EVIDENCE_MISSING: 'MCO_PHI_EVIDENCE_MISSING',
});

function outcome(id, status, code, note) {
  return Object.freeze({ id, status, code, note: note ?? null });
}

/**
 * The assistant tool-call message of the OpenAI Chat Completions shape.
 *
 * @param {string} id the tool call id
 * @param {string} name the tool name
 * @param {object} args the tool arguments
 */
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

/**
 * Replies to a request with an SSE stream.
 *
 * The mock is the **model**: it answers with an assistant message or a tool
 * **call** and never with a tool result. Every tool result in a captured
 * request therefore comes from the native Pi host.
 */
function reply(res, body, message) {
  const finished = message.tool_calls ? 'tool_calls' : 'stop';
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  const chunk = (fragment, reason) => JSON.stringify({
    id: 'chatcmpl-tk13-host', object: 'chat.completion.chunk',
    created: 100, model: body.model ?? 'fixture',
    choices: [{ index: 0, delta: fragment, finish_reason: reason }],
  });
  const delta = message.tool_calls
    ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
    : { role: 'assistant', content: message.content };
  res.write('data: ' + chunk(delta, null) + '\n\n');
  res.write('data: ' + chunk({}, finished) + '\n\n');
  res.write('data: ' + JSON.stringify({
    id: 'chatcmpl-tk13-host', object: 'chat.completion.chunk',
    created: 100, model: body.model ?? 'fixture',
    choices: [],
    usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
  }) + '\n\n');
  res.end('data: [DONE]\n\n');
}

/**
 * The loopback mock.
 *
 * It never forwards anything: it answers from a local script and knows no
 * credential. The endpoint is asserted to be a loopback address before the
 * server is even started.
 */
async function startMock() {
  const captures = [];
  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    const buffers = [];
    let size = 0;
    let overflow = false;
    req.on('data', (data) => {
      size += data.length;
      if (size > MAX_BODY_BYTES) overflow = true;
      else buffers.push(data);
    });
    req.on('end', () => {
      if (overflow) {
        res.writeHead(413);
        res.end('too large');
        return;
      }
      try {
        const raw = Buffer.concat(buffers).toString('utf8');
        const body = JSON.parse(raw);
        if (!Array.isArray(body.messages)) throw Error('bad body');
        const tools = toolMessages(body);
        const answered = tools.some((tool) => toolCallIdOf(tool) === RESTORE_ID);
        const mutated = tools.some((tool) => toolCallIdOf(tool) === TOOL_ID);
        let message;
        if (!mutated) {
          // The first turn: run the fixture's tool once.
          message = toolCallMessage(TOOL_ID, 'bash', { command: FIXTURE_COMMAND });
        } else if (!answered) {
          // The second turn: restore the original the adapter published.
          const text = toolText(tools.find((tool) => toolCallIdOf(tool) === TOOL_ID));
          const reference = /\[mco-ref:[^\]\r\n]+\]/.exec(text)?.[0] ?? null;
          message = reference === null
            ? { role: 'assistant', content: 'TK13_HOST_INTEGRATION_NO_REFERENCE' }
            : toolCallMessage(RESTORE_ID, RESTORE_TOOL_NAME, { reference });
        } else {
          message = { role: 'assistant', content: 'TK13_HOST_INTEGRATION_COMPLETE' };
        }
        captures.push({
          raw,
          body,
          headers: { ...req.headers },
        });
        try {
          reply(res, body, message);
        } catch {
          // The host may already be gone.
        }
      } catch {
        try {
          res.writeHead(422);
          res.end('offline shape not recognized');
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
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Runs one isolated Pi arm with the real adapter extension.
 *
 * @param {object} options the arm's configuration
 * @returns {Promise<object>} the arm's observations
 */
export async function runHostArm({
  piExe, temp, project, mock, storeDirectory,
}) {
  const agentDir = path.join(temp, 'agent-host');
  const sessionDir = path.join(agentDir, 'sessions');
  await mkdir(sessionDir, { recursive: true });
  await mkdir(storeDirectory, { recursive: true });

  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.json'), JSON.stringify({
    providers: {
      mco: {
        baseUrl,
        api: 'openai-completions',
        apiKey: 'x',
        models: [{
          id: 'fixture',
          reasoning: false,
          input: ['text'],
          contextWindow: 32768,
          maxTokens: 1024,
        }],
      },
    },
  }, null, 2), 'utf8');

  const args = [
    '--offline', '-p',
    '--provider', 'mco', '--model', 'fixture',
    '--session-dir', sessionDir,
    '--extension', EXTENSION,
    '--tools', 'bash,' + RESTORE_TOOL_NAME,
    '--no-skills', '--no-prompt-templates', '--no-context-files',
    'Run the bash tool once on the local fixture, then restore the original.',
  ];

  const child = spawnPi(piExe, args, {
    cwd: project,
    env: safeEnv({ agentDir, storeDirectory, allowLab: true }),
  });
  let stdioBytes = 0;
  let hostOutput = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on('data', (chunk) => {
      stdioBytes += chunk.length;
      if (hostOutput.length < MAX_HOST_OUTPUT_BYTES) {
        hostOutput += chunk.toString('utf8').slice(0, MAX_HOST_OUTPUT_BYTES);
      }
      if (stdioBytes > MAX_STDIO_BYTES) child.kill();
    });
  }
  const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
  const closed = new Promise((resolve) => {
    child.on('error', () => resolve({ code: null, signal: null }));
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  const result = await closed;
  clearTimeout(timer);

  const observations = await readJsonLines(
    path.join(agentDir, 'tk13-pi-observations.jsonl'),
  );
  const sessionFiles = await findSessionFiles(sessionDir);
  const sessionTexts = await Promise.all(
    sessionFiles.map((file) => readFile(file, 'utf8').catch(() => '')),
  );

  return {
    agentDir,
    sessionDir,
    captures: mock.captures.slice(),
    observations,
    sessionTexts,
    exitCode: result.code,
    signal: result.signal,
    hostOutput,
  };
}

/** Reads a JSONL file into records. A malformed line becomes `null`. */
async function readJsonLines(file) {
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return [];
  const records = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    try {
      records.push(JSON.parse(line));
    } catch {
      records.push(null);
    }
  }
  return records;
}

/** The session files below a directory. */
async function findSessionFiles(directory) {
  const files = [];
  async function walk(folder, depth = 0) {
    if (depth > 6 || files.length > 1000) return;
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(file);
    }
  }
  await walk(directory);
  return files.sort();
}

/**
 * Evaluates the native-host checks from the observed evidence.
 *
 * Every check is an observation or `null`. A missing observation is BLOCKED
 * with a precise reason, never PASS.
 *
 * @param {object} arm the observed arm
 * @returns {{results: object[], overall: string, passed: number, failed: number, blocked: number}} the evaluation
 */
export function evaluateHostChecks(arm) {
  const results = [];
  const observations = arm.observations ?? [];
  const sessionStart = observations.find((entry) => entry?.ev === 'session_start') ?? null;
  const toolResults = observations.filter((entry) => entry?.ev === 'tool_result');
  const shutdown = observations.find((entry) => entry?.ev === 'session_shutdown') ?? null;

  // --- 1: the extension was loaded ---------------------------------------
  if (sessionStart === null) {
    results.push(outcome(
      'host.extension.loaded', 'BLOCKED', HOST_DIAGNOSTIC_CODES.NO_EXTENSION,
      'the extension never reported a session_start',
    ));
  } else if (sessionStart.registered !== true) {
    results.push(outcome(
      'host.extension.loaded', 'FAIL', HOST_DIAGNOSTIC_CODES.NO_REGISTRATION,
      'the extension did not register the restore tool'
      + (sessionStart.code === null ? '' : ' (' + sessionStart.code + ')'),
    ));
  } else {
    results.push(outcome(
      'host.extension.loaded', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  // --- 2: the restore tool was offered to the model ----------------------
  const offered = arm.captures.some((capture) => offeredToolNames(capture.body)
    .includes(RESTORE_TOOL_NAME));
  const catalogue = Array.isArray(sessionStart?.toolNames)
    && sessionStart.toolNames.includes(RESTORE_TOOL_NAME);
  if (!offered) {
    results.push(outcome(
      'host.restore.advertised', 'BLOCKED', HOST_DIAGNOSTIC_CODES.NOT_ADVERTISED,
      'no captured request offered the restore tool',
    ));
  } else if (!catalogue) {
    results.push(outcome(
      'host.restore.advertised', 'FAIL', HOST_DIAGNOSTIC_CODES.NOT_ADVERTISED,
      'the request offered the restore tool but Pi\'s catalogue did not list it',
    ));
  } else {
    results.push(outcome(
      'host.restore.advertised', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  // --- 3: the tool result was shortened ----------------------------------
  const mutatedCapture = selectToolResultRequest(arm.captures, TOOL_ID);
  const mutatedText = mutatedCapture === null
    ? ''
    : toolText(toolMessages(mutatedCapture.body).find(
      (message) => toolCallIdOf(message) === TOOL_ID,
    ));
  const originalText = fixtureOutputText(SENTINEL);
  if (mutatedCapture === null) {
    results.push(outcome(
      'host.tool_result.shortened', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'no captured request carried the tool result',
    ));
  } else if (mutatedText.length === 0 || mutatedText.length >= originalText.length) {
    results.push(outcome(
      'host.tool_result.shortened', 'FAIL', HOST_DIAGNOSTIC_CODES.NOT_SHORTENED,
      'the published tool result is not shorter than the original',
    ));
  } else {
    results.push(outcome(
      'host.tool_result.shortened', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  // --- 4: the original was stored before the mutation was published ------
  //
  // The extension snapshots the store **inside** the `tool_result` handler,
  // i.e. at the moment the adapter had already written the original and was
  // about to publish the shortened result. A snapshot that holds the
  // original at that point proves the write came first.
  const storeObservation = toolResults.find((entry) => (entry?.storedOriginalCount ?? 0) > 0);
  if (storeObservation === undefined) {
    results.push(outcome(
      'host.original.stored_first', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'the store held no original at the moment the tool result was published',
    ));
  } else {
    results.push(outcome(
      'host.original.stored_first', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  // --- 5: the native host executed the restore --------------------------
  const restoreCapture = selectToolResultRequest(arm.captures, RESTORE_ID);
  const restoreText = restoreCapture === null
    ? ''
    : toolText(toolMessages(restoreCapture.body).find(
      (message) => toolCallIdOf(message) === RESTORE_ID,
    ));
  const restoreObservation = toolResults.find(
    (entry) => entry?.toolName === RESTORE_TOOL_NAME,
  );
  if (restoreCapture === null) {
    results.push(outcome(
      'host.restore.executed', 'BLOCKED', HOST_DIAGNOSTIC_CODES.RESTORE_NOT_EXECUTED,
      'the native host never answered the restore call',
    ));
  } else if (restoreObservation === undefined) {
    results.push(outcome(
      'host.restore.executed', 'FAIL', HOST_DIAGNOSTIC_CODES.RESTORE_NOT_EXECUTED,
      'the restore answer did not come from a host tool result',
    ));
  } else {
    results.push(outcome(
      'host.restore.executed', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  // --- 6: the restore returned the stored bytes --------------------------
  const storedTexts = Array.isArray(arm.storedTexts) ? arm.storedTexts : [];
  if (restoreText.length === 0) {
    results.push(outcome(
      'host.restore.bytes', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'the restore returned no content',
    ));
  } else if (storedTexts.length === 0) {
    results.push(outcome(
      'host.restore.bytes', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'no stored original was observable',
    ));
  } else if (!storedTexts.includes(restoreText)) {
    results.push(outcome(
      'host.restore.bytes', 'FAIL', HOST_DIAGNOSTIC_CODES.RESTORE_BYTES_MISMATCH,
      'the restore did not return the bytes the store persisted',
    ));
  } else {
    results.push(outcome(
      'host.restore.bytes', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  // --- 7: the session carries no secret ----------------------------------
  const sessionText = (arm.sessionTexts ?? []).join('\n');
  const persisted = findPersistedToolResult(sessionText, TOOL_ID);
  const persistedText = persistedToolText(persisted);
  if (sessionText.length === 0) {
    results.push(outcome(
      'host.session.secret_free', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'no session file was persisted',
    ));
  } else if (sessionText.includes(SENTINEL)) {
    results.push(outcome(
      'host.session.secret_free', 'FAIL', HOST_DIAGNOSTIC_CODES.SESSION_SECRET_LEAK,
      'the persisted session file still contains the secret',
    ));
  } else if (persisted === null) {
    results.push(outcome(
      'host.session.secret_free', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'the session file has no tool result for the observed call',
    ));
  } else if (persistedText !== mutatedText) {
    results.push(outcome(
      'host.session.secret_free', 'FAIL', HOST_DIAGNOSTIC_CODES.SESSION_SECRET_LEAK,
      'the persisted tool result differs from the published one',
    ));
  } else {
    results.push(outcome(
      'host.session.secret_free', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  // --- 8: the store was purged and released ------------------------------
  if (shutdown === null) {
    results.push(outcome(
      'host.store.purged', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'the host never reported a session_shutdown',
    ));
  } else if (shutdown.purged !== true) {
    results.push(outcome(
      'host.store.purged', 'FAIL', HOST_DIAGNOSTIC_CODES.NOT_PURGED,
      'the store was not purged at session_shutdown',
    ));
  } else {
    results.push(outcome(
      'host.store.purged', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }
  if (shutdown === null) {
    results.push(outcome(
      'host.store.released', 'BLOCKED', HOST_DIAGNOSTIC_CODES.EVIDENCE_MISSING,
      'the host never reported a session_shutdown',
    ));
  } else if (shutdown.released !== true) {
    results.push(outcome(
      'host.store.released', 'FAIL', HOST_DIAGNOSTIC_CODES.NOT_RELEASED,
      'the store was not released at session_shutdown',
    ));
  } else {
    results.push(outcome(
      'host.store.released', 'PASS', HOST_DIAGNOSTIC_CODES.VERIFIED, null,
    ));
  }

  const blocked = results.filter((result) => result.status === 'BLOCKED').length;
  const failed = results.filter((result) => result.status === 'FAIL').length;
  const passed = results.filter((result) => result.status === 'PASS').length;
  const overall = failed > 0 ? 'FAIL' : blocked > 0 ? 'BLOCKED' : 'PASS';
  return { results, overall, passed, failed, blocked };
}

/**
 * The full native host-integration acceptance.
 *
 * @param {object} options
 * @param {string} options.piExe absolute path of the installed Pi launcher
 * @returns {Promise<object>} the acceptance result
 */
export async function runHostIntegration({ piExe } = {}) {
  if (typeof piExe !== 'string' || !path.isAbsolute(piExe)) {
    return {
      overall: 'BLOCKED', results: [],
      reason: 'MCO_PHI_PI_EXE_REQUIRED',
    };
  }
  const runtime = {
    harness: { kind: 'node-test-harness', version: process.version, platform: process.platform },
    piVersion: await piRuntimeVersion(piExe),
    backend: 'files',
  };
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk13-pi-host-'));
  let mock = null;
  try {
    const project = path.join(temp, 'project');
    await mkdir(project, { recursive: true });
    await writeFile(
      path.join(project, FIXTURE_FILE), fixtureOutputText(SENTINEL), 'utf8',
    );

    mock = await startMock();
    const storeDirectory = path.join(temp, 'store-host');
    const arm = await runHostArm({ piExe, temp, project, mock, storeDirectory });
    arm.storedTexts = await readStoreSnapshot(arm.agentDir);

    const evaluation = evaluateHostChecks(arm);
    const limitations = [{
      id: 'store.purge_at_shutdown',
      observed: true,
      note: 'the adapter purges the session from the store at session_shutdown,'
        + ' so the persisted original is only observable while the session is alive',
    }];

    return {
      overall: evaluation.overall,
      results: evaluation.results,
      passed: evaluation.passed,
      failed: evaluation.failed,
      blocked: evaluation.blocked,
      runtime,
      limitations,
      diagnostics: {
        exitCode: arm.exitCode,
        signal: arm.signal,
        captures: arm.captures.length,
        observations: arm.observations,
        storedOriginalCount: arm.storedTexts.length,
        offeredToolNames: arm.captures.length > 0
          ? offeredToolNames(arm.captures[0].body)
          : [],
      },
    };
  } catch (error) {
    if (process.env.MCO_TK13_PHI_DEBUG === '1') {
      process.stderr.write('DEBUG ' + String(error && error.stack ? error.stack : error) + '\n');
    }
    return {
      overall: 'BLOCKED', results: [],
      reason: 'MCO_PHI_HOST_RUN_ERROR',
    };
  } finally {
    if (mock) await mock.close().catch(() => {});
    // The artifacts are removed by default. `MCO_TK13_PHI_KEEP=1` keeps the
    // isolated directory tree for a manual inspection; nothing outside the
    // temporary directory is ever written.
    if (process.env.MCO_TK13_PHI_KEEP === '1') {
      process.stderr.write('ARTIFACTS ' + temp + '\n');
    } else {
      await rm(temp, { recursive: true, force: true }).catch(() => {});
    }
  }
}

const direct = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose');
  const json = args.includes('--json');
  const rest = args.filter((value) => value !== '--verbose' && value !== '--json');
  const piExe = rest.length === 2 && rest[0] === '--pi' ? rest[1] : null;
  const run = await runHostIntegration({ piExe });
  if (verbose && run.diagnostics !== undefined) {
    process.stdout.write('DIAGNOSTICS ' + JSON.stringify(run.diagnostics) + '\n');
  }
  if (verbose && run.runtime !== undefined) {
    process.stdout.write('RUNTIME ' + JSON.stringify(run.runtime) + '\n');
  }
  if (json) {
    process.stdout.write('REPORT ' + JSON.stringify({
      kind: 'tk13-pi-host-integration',
      overall: run.overall,
      passed: run.passed ?? 0,
      failed: run.failed ?? 0,
      blocked: run.blocked ?? 0,
      reason: run.reason ?? null,
      results: run.results ?? [],
      runtime: run.runtime ?? null,
      limitations: run.limitations ?? [],
    }) + '\n');
  }
  if (run.reason !== null && run.reason !== undefined) {
    process.stdout.write('TK-13 PI HOST INTEGRATION BLOCKED: ' + run.reason + '\n');
    process.exitCode = 1;
  } else {
    for (const result of run.results) {
      process.stdout.write(
        result.id.padEnd(30) + ' ' + result.status.padEnd(7) + ' ' + result.code
        + (result.note === null ? '' : '  (' + result.note + ')') + '\n',
      );
    }
    process.stdout.write(
      'OVERALL ' + run.overall + ': ' + run.passed + ' PASS, '
      + run.failed + ' FAIL, ' + run.blocked + ' BLOCKED\n',
    );
    process.exitCode = run.overall === 'PASS' ? 0 : 1;
  }
}
