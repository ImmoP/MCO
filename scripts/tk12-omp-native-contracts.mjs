#!/usr/bin/env node
/**
 * TK-12 — native OMP 18.20.0 acceptance of the C1–C11 agent contracts.
 *
 * **LAB ONLY / never production.** This runner proves the eleven agent
 * contracts against the *actually installed* OMP binary, an isolated
 * extension fixture and nothing but a loopback mock provider on 127.0.0.1.
 * No real provider, no credential, no upload, no production activation.
 *
 * ## What the evidence is
 *
 * Every verdict comes from one of two observed sources:
 *
 * - the **HTTP bodies** the loopback mock captured, and
 * - the **host events** OMP itself emitted (`before_provider_request`,
 *   `tool_result`, `session_start`, `session_shutdown`).
 *
 * The mock is the *model*, never the tool executor: it only ever answers with
 * an assistant message or a tool **call**. It never writes a tool result.
 * Every tool result in a captured request therefore comes from the OMP host,
 * which is what makes the C7 (`not found`), C10 (restore) and C11 (lost
 * original) observations native rather than synthetic.
 *
 * The SHA-256 correlation between OMP's own `before_provider_request` hook and
 * the captured bodies selects the **agent** requests. OMP also issues
 * auxiliary provider calls (skill routing hints) to the same endpoint; those
 * never reach the hook. A correlation that is missing, malformed or
 * ambiguous stays **fail-closed**: the affected contract is BLOCKED, never
 * PASS.
 *
 * The shared verifier `verifyAgentContract()` from `@mco/benchmarks` decides
 * every contract whose evidence was actually observed. This runner only
 * decides whether the evidence was observed at all — it never re-implements a
 * contract and never weakens one. The native-only conditions it adds (a
 * secret anywhere in the persisted session, the restore tool actually being
 * advertised in the model request, a bounded number of unknown-tool
 * rounds) are **additional**, never a relaxation.
 *
 * Usage:
 *   node scripts/tk12-omp-native-contracts.mjs --omp <absolute path to omp.exe>
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { verifyAgentContract, CONTRACT_IDS } from '../packages/mco-benchmarks/src/agent-contracts.js';
import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import {
  parseProviderCorrelation,
  correlateProviderRequests,
  hasAdvertisedRestoreTool,
} from './tk12-omp-native-pilot.mjs';

import { redactTextForStore } from '../packages/mco-core/src/index.js';
import { reasoningDeclaration } from './tk14-model-capability.mjs';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';


const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk12-omp-native-contracts-probe.ts');

const TOOL_ID = 'call_mco_stable_0001';
const RESTORE_ID = 'call_mco_restore_0002';
/**
 * The synthetic secret that stands for a credential in the tool output.
 *
 * It **is** a catalogue-detected secret, and it has to be: C5 requires the
 * persisted session to carry no secret, and only a value the redaction
 * catalogue recognises can be removed from the payload, from the stored
 * original and from the restore that writes the original back into the
 * session.
 *
 * It was deliberately **not** a credential shape in the first TK-12 run. The
 * reason was the defect this branch fixes: the compression guard judged the
 * **raw** payload, so a catalogue-detected secret was refused
 * (`MCO_COMPRESS_SECRET`), nothing was persisted and the raw secret stayed
 * in the session. A catalogue-shaped sentinel therefore switched the whole
 * experiment off before a single contract could be observed. With the
 * redacted pipeline the guard judges the **redacted** payload, so the
 * sentinel is redacted first and the experiment observes the real path.
 *
 * The shape is chosen so that it stays a *secret* and not something else:
 *
 * - `sk-…` is a catalogue prefix, so the value is detected and replaced;
 * - it contains **no** run of seven or more hex characters and no run of
 *   seven or more digits, so the log strategy does not mistake it for a
 *   commit id and keep the line in the compressed text (which would break
 *   C3 and C6).
 */
const SENTINEL = 'sk-mcotk12marker7q9x3kd';
/**
 * A second catalogue-detected secret, used by the `detected` arm to measure
 * the boundary case with a value that differs from the sentinel in every
 * character.
 */
const DETECTED_SECRET = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const UNKNOWN_ID = 'call_mco_unknown_0003';
const UNKNOWN_TOOL_NAME = 'mco_unknown_tool_probe';
const RESTORE_TOOL_NAME = 'mco_restore_original';
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/g;
const REF_DECODER = /^\[mco-ref:([0-9a-f]{64}):([A-Za-z0-9._-]{1,64}):([0-9]{1,12}):([A-Za-z0-9._-]{1,128}):([0-9a-f]{64})\]$/;
const SUMMARY_MARKERS = ['[mco-log-summary:v1', '[mco-diff-summary:v1'];
const JOURNAL_DOMAIN = 'mco:originals:journal:v1';
/** The adapter's explicit, content-free restore refusals. */
const RESTORE_REFUSED_MARKER = '[mco-restore-error: unavailable or unauthorized]';
const RESTORE_UNAVAILABLE_MARKER = '[mco-restore-error: original unavailable; reason=';

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;
const MAX_CHILD_MS = 120_000;
const MAX_UNKNOWN_ROUNDS = 3;
const JOURNAL_ID = createHash('sha256').update(JOURNAL_DOMAIN, 'utf8').digest('hex');

/** Stable diagnostic codes. Codes, never values: no payload ever reaches a log. */
export const DIAGNOSTIC_CODES = Object.freeze({
  VERIFIED: 'MCO_NC_CONTRACT_VERIFIED',
  VIOLATION: 'MCO_NC_CONTRACT_VIOLATION',
  NO_BASELINE: 'MCO_NC_BASELINE_EVIDENCE_MISSING',
  NO_PASSTHROUGH: 'MCO_NC_PASSTHROUGH_EVIDENCE_MISSING',
  NO_MUTATE: 'MCO_NC_MUTATE_EVIDENCE_MISSING',
  NO_SESSION: 'MCO_NC_SESSION_EVIDENCE_MISSING',
  NO_UNKNOWN_TOOL: 'MCO_NC_UNKNOWN_TOOL_EVIDENCE_MISSING',
  NO_RESTORE: 'MCO_NC_RESTORE_EVIDENCE_MISSING',
  NO_LOST_ORIGINAL: 'MCO_NC_LOST_ORIGINAL_EVIDENCE_MISSING',
  NO_ORIGINAL: 'MCO_NC_ORIGINAL_EVIDENCE_MISSING',
  NO_MARKER: 'MCO_NC_MCO_MARKER_NOT_OBSERVED',
  NO_CORRELATION: 'MCO_NC_CORRELATION_UNUSABLE',
  RESTORE_NOT_ADVERTISED: 'MCO_NC_RESTORE_NOT_ADVERTISED',
  RESTORE_LOOP: 'MCO_NC_RESTORE_LOOP_DETECTED',
  RESTORE_NOT_REDACTED: 'MCO_NC_RESTORE_CONTENT_NOT_REDACTED',
  RESTORE_SESSION_MISMATCH: 'MCO_NC_RESTORE_SESSION_MISMATCH',
  SESSION_SECRET_LEAK: 'MCO_NC_SESSION_SECRET_LEAK',
  WIRE_SECRET_LEAK: 'MCO_NC_WIRE_SECRET_LEAK',
  PASSTHROUGH_SECRET_MISSING: 'MCO_NC_PASSTHROUGH_SECRET_MISSING',
  UNKNOWN_TOOL_LOOP: 'MCO_NC_UNKNOWN_TOOL_ROUNDS_EXCEEDED',
  DURABLE_FAILED: 'MCO_NC_DURABLE_CHECK_FAILED',
  DURABLE_BLOCKED: 'MCO_NC_DURABLE_EVIDENCE_MISSING',
});

/**
 * The runtime matrix of the **test harness**. This is not the runtime of
 * the OMP process: OMP is a self-contained Bun binary. The distinction is
 * reported separately so a Node result is never mistaken for a Bun result.
 */
export function harnessRuntime() {
  return Object.freeze({
    kind: 'node-test-harness',
    version: process.version,
    platform: process.platform,
    arch: process.arch,
    bunVersion: process.versions.bun ?? null,
  });
}

/**
 * Reads the OMP version from the binary itself. The harness version and the
 * OMP runtime version are separate facts and are never merged.
 */
export async function ompRuntimeVersion(ompExe) {
  return new Promise((resolve) => {
    const child = spawn(ompExe, ['--version'], {
      stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', () => resolve(null));
    child.on('close', () => {
      const value = (stdout.trim() || stderr.trim()).replace(/^omp\//, '');
      resolve(value.length > 0 ? value : null);
    });
  });
}

function outcome(id, status, code, note) {
  return Object.freeze({ id, status, code, note: note ?? null });
}

/* ------------------------------------------------------------------ */
/* Wire helpers                                                        */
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
  return { role: 'assistant', content: 'TK12_NATIVE_CONTRACTS_COMPLETE' };
}

/** The text of a tool message, as the agent would have sent it. */
export function toolText(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) {
    return message.content
      .filter((block) => block?.type === 'text')
      .map((block) => block.text)
      .filter((text) => typeof text === 'string')
      .join('\n');
  }
  return '';
}

function toolMessages(body) {
  return Array.isArray(body?.messages)
    ? body.messages.filter((message) => message?.role === 'tool' || message?.role === 'toolResult')
    : [];
}

function toolCallIdOf(message) {
  return message?.tool_call_id ?? message?.toolCallId ?? null;
}

function reply(res, body, message) {
  const finished = message.tool_calls ? 'tool_calls' : 'stop';
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-tk12-native', object: 'chat.completion',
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
    id: 'chatcmpl-tk12-native', object: 'chat.completion.chunk',
    created: 100, model: 'fixture',
    choices: [{ index: 0, delta: fragment, finish_reason: reason }],
  });
  res.write('data: ' + chunk(delta, null) + '\n\n');
  res.write('data: ' + chunk({}, finished) + '\n\n');
  res.end('data: [DONE]\n\n');
}

/* ------------------------------------------------------------------ */
/* The loopback mock provider                                          */
/* ------------------------------------------------------------------ */

/**
 * The mock is the model. It answers with an assistant message or a tool
 * **call** and never with a tool result, so every tool result in a captured
 * request was produced by the OMP host.
 */
async function startMock() {
  const captures = [];
  let script = 'bash';
  let restoreReference = null;
  let onMutated = null;
  let onRestore = null;
  let command = 'node tk12_fixture.mjs';
  // Each arm uses its own restore call id: a resumed session carries the
  // earlier restore result in its history, and an arm must be able to tell
  // its own restore result from the one it inherited.
  let restoreId = RESTORE_ID;

  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    let size = 0;
    let overflow = false;
    req.on('data', (data) => {
      size += data.length;
      if (size > MAX_BODY_BYTES) overflow = true;
      else buffers.push(data);
    });
    req.on('end', async () => {
      if (overflow) { res.writeHead(413); res.end('too large'); return; }
      try {
        const raw = Buffer.concat(buffers).toString('utf8');
        const body = JSON.parse(raw);
        if (!Array.isArray(body.messages) || body.model !== 'fixture') throw Error('bad body');
        const tools = toolMessages(body);
        let message;
        if (script === 'unknown-tool') {
          message = tools.length === 0
            ? toolCallMessage(UNKNOWN_ID, UNKNOWN_TOOL_NAME, {})
            : finishMessage();
        } else if (script === 'restore-only') {
          // The restore is offered as long as no restore result is in the
          // history yet. A resumed session already carries the earlier tool
          // results, so the request is not empty — the decision must not
          // depend on the request being empty.
          const answered = tools.some((tool) => toolCallIdOf(tool) === restoreId);
          message = !answered && restoreReference !== null
            ? toolCallMessage(restoreId, RESTORE_TOOL_NAME, { reference: restoreReference })
            : finishMessage();
          if (onRestore !== null && message.tool_calls !== undefined) {
            // Awaited before the response goes out: the arm must be able to
            // change the store while the host is still running.
            await onRestore(restoreReference);
          }
        } else if (tools.length === 0) {
          message = toolCallMessage(TOOL_ID, 'bash', { command });
        } else if (tools.length === 1) {
          const text = toolText(tools[0]);
          const refs = text.match(REF_PATTERN);
          if (script === 'bash-then-restore' && refs !== null && refs.length === 1) {
            message = toolCallMessage(restoreId, RESTORE_TOOL_NAME, { reference: refs[0] });
            if (onMutated !== null) {
              // Awaited before the response goes out: the arm that ends
              // abruptly must die before the host can act on the request.
              await onMutated(text, refs[0]);
            }
          } else {
            message = finishMessage();
          }
        } else {
          message = finishMessage();
        }
        captures.push({
          raw,
          body,
          bodyDigest: createHash('sha256').update(raw).digest('hex'),
        });
        try {
          reply(res, body, message);
        } catch {
          // The host may already be gone (an abruptly terminated arm).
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
      onRestore = options.onRestore ?? null;
      command = options.command ?? 'node tk12_fixture.mjs';
      restoreId = options.restoreId ?? RESTORE_ID;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/* ------------------------------------------------------------------ */
/* One OMP arm                                                         */
/* ------------------------------------------------------------------ */

function safeEnv(agentDir, mode, storeDirectory, sentinel, detectedSecret, isolationRoot) {
  // The allow-list keeps credentials and proxy settings out of the OMP
  // child. The per-user variables are **not** inherited: they are removed
  // and replaced by the isolated tree of this run, so the child cannot
  // reach the user's store, the user's configuration or the user's cache
  // on any platform.
  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec',
    'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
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
  env.MCO_TK12_NC_ALLOW = 'isolated-local-lab-only';
  env.MCO_TK12_NC_MODE = mode;
  env.MCO_TK12_NC_SENTINEL = sentinel;
  env.MCO_TK12_NC_DETECTED_SECRET = detectedSecret;
  env.NO_COLOR = '1';
  if (storeDirectory !== undefined) env.MCO_TK12_NC_STORE_DIR = storeDirectory;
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
    try {
      records.push(JSON.parse(line));
    } catch {
      records.push(null);
    }
  }
  return records;
}

async function findSessionFiles(agentDir) {
  const files = [];
  async function walk(folder, depth = 0) {
    if (depth > 6 || files.length > 1000) return;
    for (const entry of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
      const file = path.join(folder, entry.name);
      if (entry.isDirectory()) await walk(file, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) files.push(file);
    }
  }
  await walk(path.join(agentDir, 'sessions'));
  return files.sort();
}

/**
 * The tool-result entry the OMP host persisted for one tool call. The role is
 * OMP's own `toolResult`, not `tool_result` (an adapter that filters on the
 * snake_case constant silently drops every entry).
 */
export function findPersistedToolResult(sessionText, toolCallId) {
  let entries;
  try {
    entries = sessionText.split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
  } catch {
    return null;
  }
  const matches = entries.filter((entry) => {
    const message = entry?.type === 'message' ? entry.message : entry;
    return message?.role === 'toolResult' && message.toolCallId === toolCallId;
  });
  if (matches.length !== 1) return null;
  const entry = matches[0];
  const message = entry?.type === 'message' ? entry.message : entry;
  if (message === null || typeof message !== 'object') return null;
  return {
    role: message.role,
    content: message.content,
    details: message.details,
  };
}

/**
 * Runs one OMP arm in its own isolated agent home and returns everything the
 * arm observed.
 */
async function runArm(options) {
  const {
    ompExe, temp, project, armName, mock, script, mode, useExtension,
    toolList, storeDirectory, sentinel, resume, onMutated, command,
  } = options;

  // The agent home is the OMP session store. A resumed arm must find the
  // session of the arm it resumes, so the durable arms share one home.
  const agentDir = path.join(temp, 'agent-' + (options.agentName ?? armName));
  await mkdir(agentDir, { recursive: true });

  // The isolated per-user tree of this run. Every OMP child of the run
  // shares it: it is the directory which replaces the user's home.
  const isolationRoot = path.join(temp, 'isolated-user');
  await mkdir(isolationRoot, { recursive: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk12:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: TK-12 Native Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + reasoningDeclaration('mco-tk12/fixture'), 'utf8');
  // The disposable profile forces the native tool catalogue. It is written
  // into the temporary agent home only, never into a user configuration.
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const args = [
    '--no-extensions', '--no-title',
    '--model=mco-tk12/fixture',
    '--approval-mode=yolo', '--tools=' + toolList,
    '--max-time=90', '-p',
  ];
  if (useExtension) args.push('--extension=' + EXTENSION);
  if (resume !== undefined) args.push('--resume=' + resume);
  args.push('Use the bash tool once on the synthetic local fixture and finish.');

  mock.begin(script, {
    restoreReference: options.restoreReference ?? null,
    onMutated: onMutated ?? null,
    onRestore: options.onRestore ?? null,
    command: command ?? 'node tk12_fixture.mjs',
    restoreId: options.restoreId ?? RESTORE_ID,
  });

  const child = spawn(ompExe, args, {
    cwd: project,
    env: safeEnv(agentDir, mode, storeDirectory, sentinel, DETECTED_SECRET, isolationRoot),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  // The controller lets the mock stop this arm abruptly, without any
  // shutdown callback — the controlled crash the recovery test needs.
  if (options.controller) options.controller.child = child;
  let stdioBytes = 0;
  // A bounded copy of the host's own output, kept only as a diagnostic. It
  // is never printed by the runner and never written to a report.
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
  const result = await closed;
  clearTimeout(timer);

  const correlation = parseProviderCorrelation(
    await readFile(path.join(agentDir, 'tk12-nc-provider-correlation.jsonl'), 'utf8').catch(() => ''),
  );
  const host = await readJsonLines(path.join(agentDir, 'tk12-nc-host-observations.jsonl'));
  const lifecycle = await readJsonLines(path.join(agentDir, 'tk12-nc-lifecycle.jsonl'));
  let session = null;
  try {
    session = JSON.parse(await readFile(path.join(agentDir, 'tk12-nc-session.json'), 'utf8'));
  } catch {
    session = null;
  }
  const sessionFiles = await findSessionFiles(agentDir);
  const sessionTexts = await Promise.all(
    sessionFiles.map((file) => readFile(file, 'utf8').catch(() => '')),
  );

  return {
    armName,
    agentDir,
    captures: mock.captures.slice(),
    correlation,
    host,
    lifecycle,
    session,
    sessionTexts,
    exitCode: result.code,
    signal: result.signal,
    hostOutput,
  };
}

/* ------------------------------------------------------------------ */
/* Evidence extraction                                                 */
/* ------------------------------------------------------------------ */

/**
 * The agent request that carries the tool result of one tool call.
 *
 * The selection is **content based**: the request must contain a tool
 * message whose `tool_call_id` is the given id, and the matching assistant
 * tool call. An auxiliary request carries a single `user` message and no tool
 * message at all, so it can never be selected.
 *
 * OMP repeats the whole history in every later request, so the same tool
 * result appears in several captures. Identical repeats are the same
 * observation; a divergence means the selection is ambiguous and the
 * request is refused instead of guessed.
 */
export function selectToolResultRequest(captures, toolCallId) {
  const matches = captures.filter((capture) => {
    const tools = toolMessages(capture.body);
    if (!tools.some((message) => toolCallIdOf(message) === toolCallId)) return false;
    const assistant = capture.body.messages.find((message) => message?.role === 'assistant'
      && Array.isArray(message.tool_calls)
      && message.tool_calls.some((call) => call.id === toolCallId));
    return assistant !== undefined;
  });
  if (matches.length === 0) return null;
  const texts = new Set(matches.map((capture) => toolText(
    toolMessages(capture.body).find((message) => toolCallIdOf(message) === toolCallId),
  )));
  if (texts.size !== 1) return null;
  return matches[0];
}

/** The request that carries the tool result of the restore call. */
export function selectRestoreResultRequest(captures, toolCallId) {
  return selectToolResultRequest(captures, toolCallId);
}

/**
 * How often a tool call was answered: the largest number of tool results for
 * one call id inside a **single** request. The history repeats earlier
 * results, so the count per request — not the count over all requests — is
 * the number of calls the model actually made.
 */
export function countToolResults(captures, toolCallId) {
  let highest = 0;
  for (const capture of captures) {
    let count = 0;
    for (const message of toolMessages(capture.body)) {
      if (toolCallIdOf(message) === toolCallId) count += 1;
    }
    if (count > highest) highest = count;
  }
  return highest;
}

/**
 * Builds the shared-verifier snapshot from the observed evidence. Every field
 * is either an observation or `null`; nothing is constructed.
 */
export function buildSnapshot(evidence) {
  // The shared verifier consumes the parsed message structure, but C8/C9
  // hash the **raw transferred bytes**. `rawBody` is therefore the exact
  // request body string, never a re-serialisation of the parsed object.
  const wire = observation => observation === null || observation === undefined
    ? null
    : { ...observation.request, rawBody: observation.raw };
  return {
    originalText: evidence.originalText,
    marker: evidence.marker,
    secretSentinel: evidence.sentinel,
    baseline: wire(evidence.baseline),
    passthrough: wire(evidence.passthrough),
    mutate: wire(evidence.mutate),
    unknownTool: wire(evidence.unknown),
    session: evidence.session ?? null,
    restore: evidence.restore ?? null,
    lost: evidence.lost ?? null,
  };
}

/**
 * The evidence every contract depends on. A missing item blocks exactly the
 * contracts that need it and leaves the others alone.
 */
export const CONTRACT_EVIDENCE = Object.freeze({
  C1: ['baseline', 'passthrough', 'mutate'],
  C2: ['baseline', 'passthrough', 'mutate'],
  C3: ['mutate', 'originalText', 'marker'],
  C4: ['passthrough', 'originalText', 'marker', 'sentinel'],
  C5: ['mutate', 'session'],
  C6: ['mutate', 'sentinel'],
  C7: ['unknown'],
  C8: ['baseline', 'passthrough'],
  C9: ['baseline', 'mutate'],
  C10: ['mutate', 'restore'],
  C11: ['lost'],
});

const EVIDENCE_CODES = Object.freeze({
  baseline: DIAGNOSTIC_CODES.NO_BASELINE,
  passthrough: DIAGNOSTIC_CODES.NO_PASSTHROUGH,
  mutate: DIAGNOSTIC_CODES.NO_MUTATE,
  session: DIAGNOSTIC_CODES.NO_SESSION,
  unknown: DIAGNOSTIC_CODES.NO_UNKNOWN_TOOL,
  restore: DIAGNOSTIC_CODES.NO_RESTORE,
  lost: DIAGNOSTIC_CODES.NO_LOST_ORIGINAL,
  originalText: DIAGNOSTIC_CODES.NO_ORIGINAL,
  marker: DIAGNOSTIC_CODES.NO_MARKER,
  sentinel: DIAGNOSTIC_CODES.NO_ORIGINAL,
});

/**
 * Native-only conditions, added **on top of** the shared verifier. They can
 * only turn a PASS into a FAIL; they never relax a contract.
 */
export const CONTRACT_NATIVE_CHECKS = Object.freeze({
  C4: (evidence) => (evidence.passthroughSecretPresent === true ? null : {
    code: DIAGNOSTIC_CODES.PASSTHROUGH_SECRET_MISSING,
    note: 'the untouched passthrough request does not contain the secret',
  }),
  C5: (evidence) => (evidence.sessionSecretFree === true ? null : {
    code: DIAGNOSTIC_CODES.SESSION_SECRET_LEAK,
    note: 'the persisted session file still contains the secret'
      + (Array.isArray(evidence.sessionMarkerLocations)
        && evidence.sessionMarkerLocations.length > 0
        ? ' (in the ' + evidence.sessionMarkerLocations
          .map((entry) => (entry.role ?? 'entry') + '.' + entry.field)
          .join(', ') + ')'
        : ''),
  }),
  C6: (evidence) => (evidence.mutateWireSecretFree === true ? null : {
    code: DIAGNOSTIC_CODES.WIRE_SECRET_LEAK,
    note: 'the mutated wire request still contains the secret',
  }),
  C7: (evidence) => (evidence.unknownRounds <= MAX_UNKNOWN_ROUNDS ? null : {
    code: DIAGNOSTIC_CODES.UNKNOWN_TOOL_LOOP,
    note: 'the unknown tool was called more often than the bounded limit',
  }),
  C10: (evidence) => {
    if (evidence.restore.advertised !== true) {
      return {
        code: DIAGNOSTIC_CODES.RESTORE_NOT_ADVERTISED,
        note: 'the restore tool was not advertised in the model request',
      };
    }
    if (evidence.restore.redacted !== true) {
      return {
        code: DIAGNOSTIC_CODES.RESTORE_NOT_REDACTED,
        note: 'the restore did not return the redacted original',
      };
    }
    if (evidence.restore.sessionMatched !== true) {
      return {
        code: DIAGNOSTIC_CODES.RESTORE_SESSION_MISMATCH,
        note: 'the restore was not executed in the session that owns the reference',
      };
    }
    return null;
  },
});

/**
 * Evaluates C1–C11 from the observed evidence.
 *
 * The shared verifier decides every contract whose evidence was observed.
 * This function decides only whether the evidence was observed at all — a
 * missing observation is BLOCKED with a precise reason, never PASS.
 */
export function evaluateContracts(evidence) {
  const snapshot = buildSnapshot(evidence);
  const verified = verifyAgentContract(snapshot);
  const byId = new Map(verified.map((result) => [result.id, result]));
  const results = [];
  for (const id of CONTRACT_IDS) {
    const required = CONTRACT_EVIDENCE[id];
    const missing = required.find((item) => {
      const value = evidence[item];
      if (value === null || value === undefined) return true;
      if (typeof value === 'string') return value.length === 0;
      return false;
    });
    if (missing !== undefined) {
      results.push(outcome(id, 'BLOCKED', EVIDENCE_CODES[missing], 'evidence not observed: ' + missing));
      continue;
    }
    const result = byId.get(id);
    if (result === undefined) {
      results.push(outcome(id, 'BLOCKED', DIAGNOSTIC_CODES.VIOLATION, 'contract not reported by the shared verifier'));
      continue;
    }
    const native = CONTRACT_NATIVE_CHECKS[id]?.(evidence) ?? null;
    if (!result.passed) {
      // The shared verifier already found the violation. A native check that
      // also fires names the more precise cause.
      results.push(outcome(
        id, 'FAIL',
        native?.code ?? DIAGNOSTIC_CODES.VIOLATION,
        result.note ?? native?.note ?? 'contract violated',
      ));
      continue;
    }
    results.push(native === null
      ? outcome(id, 'PASS', DIAGNOSTIC_CODES.VERIFIED, null)
      : outcome(id, 'FAIL', native.code, native.note));
  }
  const blocked = results.filter((result) => result.status === 'BLOCKED').length;
  const failed = results.filter((result) => result.status === 'FAIL').length;
  const passed = results.filter((result) => result.status === 'PASS').length;
  const overall = failed > 0 ? 'FAIL' : blocked > 0 ? 'BLOCKED' : 'PASS';
  return { results, overall, passed, failed, blocked };
}

/* ------------------------------------------------------------------ */
/* The acceptance run                                                  */
/* ------------------------------------------------------------------ */

/**
 * The deterministic bash fixture.
 *
 * Its output is a long log of routine test lines — the shape the TK-07 log
 * strategy elides — plus exactly one routine line that carries the synthetic
 * marker. The marker therefore survives into the untouched original and into
 * the bypass, and disappears from the compressed text and from the session.
 */
export function fixtureSource(sentinel) {
  const lines = [];
  for (let index = 0; index < 52; index += 1) {
    lines.push("console.log('PASS test/module-" + index + ".test.js');");
    lines.push("console.log('    ✓ handles the empty case (" + index + " ms)');");
    lines.push("console.log('    ✓ handles the populated case (" + index + " ms)');");
  }
  // The marker sits in a routine test line, so the log strategy elides the
  // whole run: the compressed text must not carry the marker, while the
  // untouched original still does.
  lines.push("console.log('    ✓ handles the credential case (" + sentinel + " ms)');");
  return lines.join('\n') + '\n';
}

function markerOf(mutatedText) {
  for (const marker of SUMMARY_MARKERS) {
    if (mutatedText.includes(marker)) return marker;
  }
  return null;
}

/**
 * The restored content must be **exactly** the content the store persisted —
 * the redacted original.
 *
 * **The stored bytes are the authority.** The check compares the restore
 * against the bytes the store actually wrote, not against a re-derivation of
 * what those bytes should be: a re-derivation can only agree with itself and
 * would pass even when the store wrote something else.
 *
 * The structural expectation is still computed with the core's own redaction
 * API (the same one the store applies before the write — spec §6.6: the
 * redaction happens before the write, once and irreversible; the restore
 * returns the redacted content), so a mismatch names the reason: the store
 * holds different bytes, or the restore did not return them.
 *
 * @param {string} originalText the raw tool output
 * @param {string} restoredText what the restore delivered
 * @param {string[]} [storedTexts] the bytes the store actually persisted
 * @returns {{ ok: boolean, reason: string | null }}
 */
export function restoredMatchesRedactedOriginal(originalText, restoredText, storedTexts = null) {
  if (typeof originalText !== 'string' || typeof restoredText !== 'string') {
    return { ok: false, reason: 'content missing' };
  }
  let redacted;
  try {
    redacted = redactTextForStore(originalText);
  } catch {
    return { ok: false, reason: 'the original cannot be redacted' };
  }
  // When the stored bytes are observable, they are what counts.
  if (Array.isArray(storedTexts) && storedTexts.length > 0) {
    if (!storedTexts.includes(restoredText)) {
      return { ok: false, reason: 'the restore is not among the stored originals' };
    }
    return { ok: true, reason: null };
  }
  if (restoredText !== redacted) {
    return { ok: false, reason: 'the restore is not the redacted original' };
  }
  return { ok: true, reason: null };
}

/**
 * The structural variant: everything outside the secret span survives
 * byte-identically and the secret itself does not survive. It does not
 * re-implement the redactor; it only constrains what a redaction may change.
 */
export function redactedSpanCheck(originalText, restoredText, sentinel) {
  if (typeof originalText !== 'string' || typeof restoredText !== 'string') {
    return { ok: false, reason: 'content missing' };
  }
  const index = originalText.indexOf(sentinel);
  if (index < 0) return { ok: false, reason: 'the original does not contain the secret' };
  if (restoredText.includes(sentinel)) return { ok: false, reason: 'the restore still contains the secret' };
  const prefix = originalText.slice(0, index);
  const suffix = originalText.slice(index + sentinel.length);
  if (!restoredText.startsWith(prefix) || !restoredText.endsWith(suffix)) {
    return { ok: false, reason: 'the restore changed more than the secret span' };
  }
  const span = restoredText.slice(prefix.length, restoredText.length - suffix.length);
  if (span.length === 0) return { ok: false, reason: 'the secret span was replaced by nothing' };
  return { ok: true, reason: null };
}

/**
 * Removes the stored originals from a store directory, keeping the journal.
 *
 * The journal entry still references the original afterwards, so the
 * restore must fail explicitly rather than reconstruct anything.
 *
 * @param {string} storeDirectory
 * @returns {Promise<string[]>} the removed file names
 */
async function deleteStoredOriginal(storeDirectory) {
  const removed = [];
  for (const entry of await readdir(storeDirectory, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    if (entry.name.replace(/\.json$/, '') === JOURNAL_ID) continue;
    await rm(path.join(storeDirectory, entry.name), { force: true });
    removed.push(entry.name);
  }
  return removed;
}

async function storeEntries(storeDirectory) {
  const names = [];
  for (const entry of await readdir(storeDirectory, { withFileTypes: true }).catch(() => [])) {
    if (entry.isFile() && entry.name.endsWith('.json')) names.push(entry.name);
  }
  return names;
}

/**
 * The bytes the store **actually persisted**, decoded from the file
 * backend's envelope.
 *
 * The restore integrity check must compare against the bytes on disk, not
 * against a re-derivation of what those bytes *should* be. A re-derivation
 * can only agree with itself: it would pass even when the store wrote
 * something else entirely. Reading the stored envelope closes that gap.
 *
 * The journal entry is skipped: it is a store-internal record, not an
 * original.
 *
 * @param {string} storeDirectory
 * @returns {Promise<string[]>} the decoded original texts
 */
export async function storedOriginalTexts(storeDirectory) {
  const texts = [];
  for (const name of await storeEntries(storeDirectory)) {
    if (name.replace(/\.json$/, '') === JOURNAL_ID) continue;
    try {
      const raw = await readFile(path.join(storeDirectory, name), 'utf8');
      const envelope = JSON.parse(raw);
      if (typeof envelope?.content !== 'string') continue;
      texts.push(Buffer.from(envelope.content, 'base64').toString('utf8'));
    } catch {
      // A corrupt envelope is not an original: the check reports the
      // mismatch, it does not repair it.
    }
  }
  return texts;
}

/**
 * The persistent-store chain, over real OMP processes:
 *
 *   E  write the original, then kill the process abruptly (no shutdown
 *      callback runs at all) — the store directory is left behind;
 *   F  a second process resumes the session, recovers the store and restores
 *      the redacted original, then purges the session and releases the
 *      backend on `session_shutdown`;
 *   G  a third process resumes the same session and is refused, because the
 *      session was purged;
 *   H  a fourth process loses the stored original while the journal still
 *      references it — the restore must fail explicitly.
 */
async function runDurableArms({ ompExe, temp, project, mock }) {
  const report = {
    storeDirectory: null,
    write: null,
    restore: null,
    refuse: null,
    lost: null,
    checks: [],
    notes: [],
  };
  const storeDirectory = path.join(temp, 'store');
  await mkdir(storeDirectory, { recursive: true });
  report.storeDirectory = storeDirectory;

  // --- E: persist, then die abruptly ------------------------------------
  // The arm controller lets the mock stop this arm abruptly.
  const writeController = createArmController();
  const writeArm = await runArm({
    ompExe, temp, project, armName: 'durable-write', mock,
    script: 'bash-then-restore', mode: 'durable', useExtension: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME, storeDirectory, sentinel: SENTINEL,
    agentName: 'durable',
    controller: writeController,
    onMutated: async () => {
      // Abrupt end: the process dies without any shutdown callback, so the
      // store keeps the persisted original and its journal entry.
      writeController.kill();
    },
  });
  report.write = {
    exitCode: writeArm.exitCode,
    signal: writeArm.signal,
    lifecycle: writeArm.lifecycle,
    storeEntries: await storeEntries(storeDirectory),
    sessionId: writeArm.session?.sessionId ?? null,
  };
  report.checks.push({
    id: 'durable.persisted',
    status: report.write.storeEntries.length > 1 ? 'PASS' : 'FAIL',
    note: 'the store directory holds the journal and the persisted original',
  });
  // The bytes the store **actually persisted**, captured while they are
  // still on disk: the abrupt process end left the directory behind, and
  // the restore arm below purges the session on shutdown — after which the
  // stored original is legitimately gone.
  const storedOriginals = await storedOriginalTexts(storeDirectory);
  report.storedOriginals = storedOriginals;
  const writeRequest = selectToolResultRequest(writeArm.captures, TOOL_ID);
  const writeRef = writeRequest === null
    ? null
    : (toolText(toolMessages(writeRequest.body)[0]).match(REF_PATTERN) ?? [])[0] ?? null;
  const backendObservation = writeArm.lifecycle.find((record) => record?.ev === 'backend');
  report.backend = backendObservation?.code ?? null;
  report.checks.push({
    id: 'durable.backend-observed',
    status: backendObservation?.code === 'files' ? 'PASS' : 'FAIL',
    note: 'the OMP process reported the persistent file backend it actually opened',
  });
  if (writeRef === null || writeArm.session?.sessionId == null) {
    report.notes.push('MCO_NC_DURABLE_REFERENCE_MISSING');
    report.checks.push({
      id: 'durable.reference-observed',
      status: 'BLOCKED',
      note: 'the durable write arm exposed no session-bound reference',
    });
    return report;
  }
  const sessionId = writeArm.session.sessionId;
  // Each durable arm gets its own restore call id: a resumed session carries
  // the earlier history, and an arm must be able to tell its own restore
  // result from the one it inherited.
  const restoreCallId = 'call_mco_restore_0003';
  const refuseCallId = 'call_mco_restore_0004';

  // --- F: a second process recovers and restores -------------------------
  const restoreArm = await runArm({
    ompExe, temp, project, armName: 'durable-restore', mock,
    script: 'restore-only', mode: 'durable', useExtension: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME, storeDirectory, sentinel: SENTINEL,
    restoreReference: writeRef, resume: sessionId, agentName: 'durable',
    restoreId: restoreCallId,
  });
  const restoreRequest = selectRestoreResultRequest(restoreArm.captures, restoreCallId);
  const restoredText = restoreRequest === null
    ? null
    : toolText(toolMessages(restoreRequest.body).find((m) => toolCallIdOf(m) === restoreCallId));
  // The restore must return the **original**, not the compressed summary.
  // The marker is part of that original: the redaction catalogue does not
  // recognise it, so the stored original keeps it (see the limitations).
  const restoredIsOriginal = restoredText !== null
    && !SUMMARY_MARKERS.some((marker) => restoredText.includes(marker))
    && restoredText.includes('PASS test/module-0.test.js');
  // **The restore integrity is checked against the bytes the store actually
  // persisted.** The restore must deliver exactly what was on disk — not a
  // re-derivation of it, and not a summary.
  //
  // The bytes were read **before** this arm ran: the restore arm purges the
  // session on shutdown, so afterwards the stored original is legitimately
  // gone and the directory no longer holds it.
  const restoredMatchesStoredBytes = restoredText !== null
    && storedOriginals.includes(restoredText);
  report.restore = {
    sessionId: restoreArm.session?.sessionId ?? null,
    restored: restoredIsOriginal,
    matchesStoredBytes: restoredMatchesStoredBytes,
    storedOriginalCount: storedOriginals.length,
    lifecycle: restoreArm.lifecycle,
    correlation: restoreArm.correlation.length,
    exitCode: restoreArm.exitCode,
    hostOutput: restoreArm.hostOutput,
  };
  report.checks.push({
    id: 'durable.restored-after-abrupt-end',
    status: restoredIsOriginal ? 'PASS' : 'FAIL',
    note: 'the stored original survived the abrupt process end and was restored',
  });
  report.checks.push({
    id: 'durable.restore-matches-stored-bytes',
    status: restoredMatchesStoredBytes ? 'PASS' : 'FAIL',
    note: 'the restore delivered exactly the bytes the store persisted',
  });
  const restoreOpen = restoreArm.lifecycle.find((record) => record?.ev === 'open');
  // `durable` is earned by the seam: it is true only when the journal was
  // read from or written to the backend. A first run has no journal yet,
  // so the second process must show the journal-backed recovery.
  const recoveryGateObserved = restoreOpen !== undefined
    && restoreOpen.ok === true
    && restoreOpen.code === 'MCO_OMP_STORE_OPENED'
    && restoreOpen.durable === true;
  report.checks.push({
    id: 'durable.recovery-gate',
    status: recoveryGateObserved ? 'PASS' : 'FAIL',
    note: 'the second OMP process observed a confirmed, durable recovery before restoring',
  });

  // --- G: the purged session is refused ----------------------------------
  const refuseArm = await runArm({
    ompExe, temp, project, armName: 'durable-refuse', mock,
    script: 'restore-only', mode: 'durable', useExtension: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME, storeDirectory, sentinel: SENTINEL,
    restoreReference: writeRef, resume: sessionId, agentName: 'durable',
    restoreId: refuseCallId,
  });
  const refuseRequest = selectRestoreResultRequest(refuseArm.captures, refuseCallId);
  const refuseText = refuseRequest === null
    ? null
    : toolText(toolMessages(refuseRequest.body).find((m) => toolCallIdOf(m) === refuseCallId));
  const refused = refuseText !== null
    && (refuseText.includes(RESTORE_REFUSED_MARKER)
      || refuseText.includes(RESTORE_UNAVAILABLE_MARKER))
    && !refuseText.includes(SENTINEL)
    && !refuseText.includes('PASS test/module-0.test.js');
  report.refuse = { refused, lifecycle: refuseArm.lifecycle, hostOutput: refuseArm.hostOutput };
  report.checks.push({
    id: 'durable.restore-refused-after-purge',
    status: refused ? 'PASS' : 'FAIL',
    note: 'the restore after the purge is refused instead of returning content',
  });

  // --- I: a foreign session may not restore the reference ------------------
  // A fresh session (no resume) offers the restore with the reference of the
  // other session. The session binding must refuse it.
  const foreignArm = await runArm({
    ompExe, temp, project, armName: 'durable-foreign', mock,
    script: 'restore-only', mode: 'durable', useExtension: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME, storeDirectory, sentinel: SENTINEL,
    restoreReference: writeRef, agentName: 'durable-foreign',
    restoreId: 'call_mco_restore_0005',
  });
  const foreignRequest = selectRestoreResultRequest(foreignArm.captures, 'call_mco_restore_0005');
  const foreignText = foreignRequest === null
    ? null
    : toolText(toolMessages(foreignRequest.body)
      .find((m) => toolCallIdOf(m) === 'call_mco_restore_0005'));
  const foreignRefused = foreignText !== null
    && (foreignText.includes(RESTORE_REFUSED_MARKER)
      || foreignText.includes(RESTORE_UNAVAILABLE_MARKER))
    && !foreignText.includes(SENTINEL)
    && !foreignText.includes('PASS test/module-0.test.js');
  report.foreign = {
    refused: foreignRefused,
    sessionId: foreignArm.session?.sessionId ?? null,
    ownerSessionId: sessionId,
  };
  report.checks.push({
    id: 'durable.session-isolation',
    status: foreignRefused ? 'PASS' : 'FAIL',
    note: 'a reference of another session does not resolve in a foreign session',
  });

  // --- J: a purge that cannot be confirmed fails closed --------------------
  // Its own store and its own session: the main session is purged by arm G,
  // and this arm must still have something to delete when it shuts down.
  const purgeStore = path.join(temp, 'store-purge');
  await mkdir(purgeStore, { recursive: true });
  const purgeController = createArmController();
  const purgeWriteArm = await runArm({
    ompExe, temp, project, armName: 'durable-purge-write', mock,
    script: 'bash-then-restore', mode: 'durable', useExtension: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME, storeDirectory: purgeStore, sentinel: SENTINEL,
    agentName: 'durable-purge', controller: purgeController,
    onMutated: async () => { purgeController.kill(); },
  });
  const purgeSessionId = purgeWriteArm.session?.sessionId ?? null;
  // The stored original is replaced by a directory of the same name while
  // the host is running: the backend can no longer unlink that path, so the
  // deletion of the session's content cannot be confirmed. The purge must
  // report the failure instead of a confirmed deletion.
  const purgeFailArm = await runArm({
    ompExe, temp, project, armName: 'durable-purge-fail', mock,
    script: 'restore-only', mode: 'durable', useExtension: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME, storeDirectory: purgeStore, sentinel: SENTINEL,
    restoreReference: writeRef, resume: purgeSessionId ?? undefined,
    agentName: 'durable-purge', restoreId: 'call_mco_restore_0006',
    onRestore: async () => {
      const entry = (await storeEntries(purgeStore))
        .find((name) => name.replace(/\.json$/, '') !== JOURNAL_ID);
      if (entry === undefined) return;
      const target = path.join(purgeStore, entry);
      await rm(target, { force: true, recursive: true });
      await mkdir(target, { recursive: true });
    },
  });
  const purgeRecord = purgeFailArm.lifecycle.find((record) => record?.ev === 'purge');
  const closeRecord = purgeFailArm.lifecycle.find((record) => record?.ev === 'close');
  const purgeFailed = purgeRecord !== undefined
    && purgeRecord.ok === false
    && purgeRecord.code === 'MCO_OMP_PURGE_NOT_CONFIRMED';
  const shutdownDrained = purgeRecord !== undefined
    && closeRecord !== undefined
    && purgeFailArm.lifecycle.indexOf(purgeRecord) < purgeFailArm.lifecycle.indexOf(closeRecord);
  report.purgeFailure = {
    purgeFailed,
    shutdownDrained,
    purgeCode: purgeRecord?.code ?? null,
    closeCode: closeRecord?.code ?? null,
  };
  report.checks.push({
    id: 'durable.failed-purge-is-not-confirmed',
    status: purgeFailed ? 'PASS' : 'FAIL',
    note: 'a purge that cannot delete reports the failure, never a confirmed deletion',
  });
  report.checks.push({
    id: 'durable.shutdown-drains-the-purge',
    status: shutdownDrained ? 'PASS' : 'FAIL',
    note: 'the backend is released only after the purge has settled',
  });
  // --- H: a lost original must fail explicitly ---------------------------
  const lostDirectory = path.join(temp, 'store-lost');
  await mkdir(lostDirectory, { recursive: true });
  const lostArm = await runArm({
    ompExe, temp, project, armName: 'durable-lost', mock,
    script: 'bash-then-restore', mode: 'durable', useExtension: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME, storeDirectory: lostDirectory, sentinel: SENTINEL,
    onMutated: async () => {
      // The actual loss: the stored original is removed while the journal
      // still references it. Nothing is prepared — the real store directory
      // of the real run is changed underneath the running host.
      await deleteStoredOriginal(lostDirectory);
    },
  });
  const lostRequest = selectRestoreResultRequest(lostArm.captures, RESTORE_ID);
  const lostText = lostRequest === null
    ? null
    : toolText(toolMessages(lostRequest.body).find((m) => toolCallIdOf(m) === RESTORE_ID));
  const lostExplicit = lostText !== null
    && lostText.includes(RESTORE_UNAVAILABLE_MARKER)
    && !lostText.includes(SENTINEL)
    && !lostText.includes('PASS test/module-0.test.js');
  report.lost = {
    explicit: lostExplicit,
    lifecycle: lostArm.lifecycle,
    entries: await storeEntries(lostDirectory),
  };
  report.checks.push({
    id: 'durable.lost-original-fails-explicitly',
    status: lostExplicit ? 'PASS' : 'FAIL',
    note: 'a lost original produces an explicit error, never a reconstruction',
  });
  return report;
}

/**
 * The measured boundary of the current core, observed — not assumed.
 *
 * A catalogue-detected secret in the tool output makes the TK-09 compression
 * guard refuse the payload (`MCO_COMPRESS_SECRET`). The tool result then
 * passes through byte-identically and nothing is persisted. The report
 * states this as a named limitation instead of hiding it behind a green
 * result.
 */
export function observedLimitations(arms) {
  const arm = arms.detected;
  if (arm === undefined) return [];
  const request = selectToolResultRequest(arm.captures, TOOL_ID);
  const text = request === null ? null : toolText(toolMessages(request.body)[0]);
  const bypasses = arm.lifecycle
    .filter((record) => record?.ev === 'patch')
    .flatMap((record) => Object.keys(record.bypasses ?? {}));
  const sessionText = arm.sessionTexts.find((text) => text.includes(TOOL_ID)) ?? '';
  return [{
    id: 'core.secret-guard',
    observed: text !== null && text.includes(DETECTED_SECRET),
    passthroughUnchanged: text !== null && text.includes(DETECTED_SECRET),
    compressed: text !== null && SUMMARY_MARKERS.some((marker) => text.includes(marker)),
    bypassCodes: [...new Set(bypasses)].sort(),
    sessionKeepsSecret: sessionText.includes(DETECTED_SECRET),
  }];
}

/**
 * A content-free view of every persisted tool result: which call it belongs
 * to, how long its content is and whether it carries the marker or the MCO
 * summary. No content, only structure.
 */
export function sessionToolResultSummary(sessionText, marker) {
  const summary = [];
  let entries;
  try {
    entries = sessionText.split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
  } catch {
    return summary;
  }
  for (const entry of entries) {
    const message = entry?.type === 'message' ? entry.message : entry;
    if (message?.role !== 'toolResult') continue;
    const content = JSON.stringify(message.content ?? null);
    summary.push({
      toolCallId: message.toolCallId ?? null,
      length: content.length,
      hasMarker: content.includes(marker),
      hasSummary: content.includes('[mco-log-summary:v1') || content.includes('[mco-diff-summary:v1'),
      detailsKeys: message.details && typeof message.details === 'object'
        ? Object.keys(message.details).sort()
        : null,
    });
  }
  return summary;
}
/**
 * Where the marker still appears in the persisted session: the role of the
 * entry and the name of the field that carries it. Content-free: no value,
 * no text, only the structural location.
 */
export function markerLocations(sessionText, marker) {
  const locations = [];
  let entries;
  try {
    entries = sessionText.split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
  } catch {
    return locations;
  }
  for (const entry of entries) {
    const message = entry?.type === 'message' ? entry.message : entry;
    if (message === null || typeof message !== 'object') continue;
    for (const [field, value] of Object.entries(message)) {
      if (typeof value === 'string') {
        if (value.includes(marker)) locations.push({ role: message.role ?? null, field });
        continue;
      }
      if (value !== null && typeof value === 'object'
          && JSON.stringify(value).includes(marker)) {
        locations.push({ role: message.role ?? null, field });
      }
    }
  }
  return locations;
}

/**
 * Where a secret still survives in the persisted session — the **root-cause
 * view**. Content-free: it reports the role of the entry, the name of the
 * field that carries the secret, which tool call the entry belongs to and
 * the length of the carrying value. Never the value itself.
 *
 * The distinction that matters for C5 is between the *sources*:
 *
 * - `content` of the compressed call — the mutated tool result itself;
 * - `details.trace` — the trace the host persists next to the result;
 * - a **later** entry of another tool call — typically the restore, which
 *   writes the stored original back into the session.
 *
 * @param {string} sessionText
 * @param {string} secret
 * @returns {Array<{role: string|null, field: string, toolCallId: string|null, length: number}>}
 */
export function sessionSecretLocations(sessionText, secret) {
  const locations = [];
  let entries;
  try {
    entries = sessionText.split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
  } catch {
    return locations;
  }

  /** The JSON path of the first string leaf that carries the secret. */
  const findLeaf = (value, path) => {
    if (typeof value === 'string') {
      return value.includes(secret) ? { field: path, length: value.length } : null;
    }
    if (Array.isArray(value)) {
      for (const [index, item] of value.entries()) {
        const found = findLeaf(item, path + '[' + index + ']');
        if (found !== null) return found;
      }
      return null;
    }
    if (value !== null && typeof value === 'object') {
      for (const [key, item] of Object.entries(value)) {
        const found = findLeaf(item, path === '' ? key : path + '.' + key);
        if (found !== null) return found;
      }
    }
    return null;
  };

  for (const entry of entries) {
    const message = entry?.type === 'message' ? entry.message : entry;
    if (message === null || typeof message !== 'object') continue;
    const toolCallId = message.toolCallId ?? message.tool_call_id ?? null;
    for (const [field, value] of Object.entries(message)) {
      if (field === 'toolCallId' || field === 'tool_call_id') continue;
      const found = findLeaf(value, field);
      if (found === null) continue;
      locations.push({
        role: message.role ?? null,
        field: found.field,
        toolCallId,
        length: found.length,
      });
    }
  }
  return locations;
}

/**
 * Turns the observed arms into the evidence bundle the shared verifier
 * consumes. Every field is an observation or `null`.
 */
async function collectEvidence(arms, durable) {
  const evidence = {
    originalText: null,
    marker: null,
    sentinel: SENTINEL,
    baseline: null,
    passthrough: null,
    mutate: null,
    unknown: null,
    session: null,
    restore: null,
    lost: null,
    passthroughSecretPresent: false,
    sessionSecretFree: false,
    mutateWireSecretFree: false,
    unknownRounds: 0,
  };

  const bareRequest = selectToolResultRequest(arms.bare.captures, TOOL_ID);
  const observeRequest = selectToolResultRequest(arms.observe.captures, TOOL_ID);
  const mutateRequest = selectToolResultRequest(arms.mutate.captures, TOOL_ID);
  const unknownRequest = selectToolResultRequest(arms.unknown.captures, UNKNOWN_ID);

  if (bareRequest !== null) {
    evidence.baseline = {
      request: bareRequest.body,
      raw: bareRequest.raw,
      toolText: toolText(toolMessages(bareRequest.body)[0]),
    };
  }
  if (observeRequest !== null) {
    evidence.passthrough = {
      request: observeRequest.body,
      raw: observeRequest.raw,
      toolText: toolText(toolMessages(observeRequest.body)[0]),
    };
  }
  if (mutateRequest !== null) {
    evidence.mutate = {
      request: mutateRequest.body,
      raw: mutateRequest.raw,
      toolText: toolText(toolMessages(mutateRequest.body)[0]),
    };
  }
  if (unknownRequest !== null) {
    evidence.unknown = {
      request: unknownRequest.body,
      raw: unknownRequest.raw,
      toolText: toolText(toolMessages(unknownRequest.body)[0]),
    };
  }

  if (evidence.baseline !== null) evidence.originalText = evidence.baseline.toolText;
  if (evidence.mutate !== null) {
    const marker = markerOf(evidence.mutate.toolText);
    if (marker !== null) evidence.marker = marker;
  }
  if (evidence.passthrough !== null) {
    evidence.passthroughSecretPresent = evidence.passthrough.raw.includes(SENTINEL);
  }
  if (evidence.mutate !== null) {
    evidence.mutateWireSecretFree = !evidence.mutate.raw.includes(SENTINEL);
  }
  evidence.unknownRounds = countToolResults(arms.unknown.captures, UNKNOWN_ID);

  // The session the OMP host persisted, taken from the real session JSONL.
  const sessionText = arms.mutate.sessionTexts.find((text) => text.includes(TOOL_ID)) ?? null;
  if (sessionText !== null) {
    evidence.sessionSecretFree = !sessionText.includes(SENTINEL);
    evidence.sessionMarkerLocations = markerLocations(sessionText, SENTINEL);
    evidence.sessionToolResults = sessionToolResultSummary(sessionText, SENTINEL);
    // The root-cause view: where the secret still survives, per field and
    // per tool call. Content-free.
    evidence.sessionSecretLocations = sessionSecretLocations(sessionText, SENTINEL);
    const persisted = findPersistedToolResult(sessionText, TOOL_ID);
    if (persisted !== null) evidence.session = persisted;
  }

  // The same view for the catalogue-detected arm: the payload the TK-09
  // guard used to refuse, so the two sources can be told apart.
  evidence.detectedSecretLocations = arms.detected.sessionTexts.flatMap((text) =>
    sessionSecretLocations(text, DETECTED_SECRET));

  // The restore: it must have been offered in the model request that
  // produced the restore call, and the OMP host must have executed it.
  const restoreRequest = selectRestoreResultRequest(arms.mutate.captures, RESTORE_ID);
  if (restoreRequest !== null && evidence.mutate !== null) {
    // The restore result is the tool message of the restore call — not the
    // first tool message of the request, which is still the bash result.
    const restoredMessage = toolMessages(restoreRequest.body)
      .find((message) => toolCallIdOf(message) === RESTORE_ID);
    const restoredText = toolText(restoredMessage);
    const advertised = hasAdvertisedRestoreTool(evidence.mutate.request);
    const results = countToolResults(arms.mutate.captures, RESTORE_ID);
    const refMatch = REF_DECODER.exec(
      (evidence.mutate.toolText.match(REF_PATTERN) ?? [])[0] ?? '',
    );
    const sessionMatched = refMatch !== null
      && arms.mutate.session?.sessionId != null
      && refMatch[4] === arms.mutate.session.sessionId;
    // The restore is checked against the bytes the store **actually
    // persisted**, not against a re-derivation of them.
    const redacted = evidence.originalText !== null
      && restoredMatchesRedactedOriginal(
        evidence.originalText,
        restoredText,
        durable?.storedOriginals ?? null,
      ).ok;
    evidence.restore = {
      ok: redacted,
      content: restoredText,
      loops: Math.max(0, results - 1),
      transport: 'tool',
      registeredName: RESTORE_TOOL_NAME,
      advertised,
      redacted,
      sessionMatched,
    };
    evidence.restoreComparison = {
      originalLength: evidence.originalText?.length ?? null,
      restoredLength: restoredText.length,
      matchesRedactedOriginal: redacted,
    };
    evidence.restoreToolMessages = toolMessages(restoreRequest.body).map((message) => ({
      toolCallId: toolCallIdOf(message),
      length: toolText(message).length,
      hasMarker: toolText(message).includes(SENTINEL),
      hasSummary: SUMMARY_MARKERS.some((marker) => toolText(message).includes(marker)),
    }));
  }

  // The lost original: the restore must have failed explicitly.
  if (durable?.lost?.explicit === true) {
    evidence.lost = {
      lost: true,
      error: 'the stored original was lost; the restore was refused',
      fallback: false,
    };
  }

  return evidence;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

/** The arm controller lets the mock stop an arm abruptly. */
function createArmController() {
  return { child: null, kill() { this.child?.kill('SIGKILL'); } };
}

/**
 * The full native acceptance.
 *
 * @param {object} options
 * @param {string} options.ompExe absolute path of the installed OMP binary
 */
export async function runNativeContracts({ ompExe } = {}) {
  if (typeof ompExe !== 'string' || !path.isAbsolute(ompExe)) {
    return { overall: 'BLOCKED', results: [], durable: null, reason: 'MCO_NC_OMP_EXE_REQUIRED' };
  }
  const runtime = {
    harness: harnessRuntime(),
    ompVersion: await ompRuntimeVersion(ompExe),
    backend: 'files',
  };
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk12-native-contracts-'));
  let mock = null;
  try {
    const project = path.join(temp, 'project');
    await mkdir(project, { recursive: true });
    await writeFile(path.join(project, 'tk12_fixture.mjs'), fixtureSource(SENTINEL), 'utf8');
    await writeFile(path.join(project, 'tk12_fixture_detected.mjs'), fixtureSource(DETECTED_SECRET), 'utf8');

    mock = await startMock();
    const arms = {};

    // --- A: the reference arm, without any extension at all ---------------
    arms.bare = await runArm({
      ompExe, temp, project, armName: 'bare', mock, script: 'bash',
      mode: 'bypass', useExtension: false, toolList: 'bash', sentinel: SENTINEL,
    });

    // --- B: the bypass arm, observing only -------------------------------
    arms.observe = await runArm({
      ompExe, temp, project, armName: 'observe', mock, script: 'bash',
      mode: 'bypass', useExtension: true, toolList: 'bash', sentinel: SENTINEL,
    });

    // --- C: the mutation arm ---------------------------------------------
    arms.mutate = await runArm({
      ompExe, temp, project, armName: 'mutate', mock, script: 'bash-then-restore',
      mode: 'mutate', useExtension: true, toolList: 'bash,' + RESTORE_TOOL_NAME,
      sentinel: SENTINEL,
    });

    // --- D: the unknown-tool arm -----------------------------------------
    arms.unknown = await runArm({
      ompExe, temp, project, armName: 'unknown', mock, script: 'unknown-tool',
      mode: 'mutate', useExtension: true, toolList: 'bash,' + RESTORE_TOOL_NAME,
      sentinel: SENTINEL,
    });

    // --- E: the durable arms ---------------------------------------------
    const durable = await runDurableArms({ ompExe, temp, project, mock });

    // --- F: the catalogue-detected arm ------------------------------------
    // The tool output carries a secret the redaction catalogue detects. The
    // TK-09 compression guard refuses such a payload, so this arm measures
    // the fail-safe itself: no compression, no persisted original and a tool
    // result that passes through byte-identically.
    arms.detected = await runArm({
      ompExe, temp, project, armName: 'detected', mock, script: 'bash',
      mode: 'mutate', useExtension: true, toolList: 'bash,' + RESTORE_TOOL_NAME,
      sentinel: DETECTED_SECRET, command: 'node tk12_fixture_detected.mjs',
    });

    const evidence = await collectEvidence(arms, durable);
    const evaluation = evaluateContracts(evidence);
    const diagnostics = {};
    for (const [name, arm] of Object.entries(arms)) {
      diagnostics[name] = {
        exitCode: arm.exitCode,
        signal: arm.signal,
        correlation: arm.correlation.length,
        sessionId: arm.session?.sessionId ?? null,
        lifecycle: arm.lifecycle,
        host: arm.host,
      };
    }
    const limitations = observedLimitations(arms);
    diagnostics.durable = durable;
    diagnostics.limitations = limitations;
    diagnostics.evidence = {
      sessionMarkerLocations: evidence.sessionMarkerLocations ?? null,
      sessionToolResults: evidence.sessionToolResults ?? null,
      // The root-cause view of the C5 leak: role, field and tool call of
      // every place the secret still survives. Content-free.
      sessionSecretLocations: evidence.sessionSecretLocations ?? null,
      detectedSecretLocations: evidence.detectedSecretLocations ?? null,
      restoreComparison: evidence.restoreComparison ?? null,
      restoreToolMessages: evidence.restoreToolMessages ?? null,
    };
    diagnostics.runtime = runtime;
    // The durable chain is part of the acceptance gate: a failing durable
    // check turns the overall verdict into FAIL, and a missing durable
    // observation turns it into BLOCKED. C1–C11 can never mask a broken
    // store lifecycle.
    const durableChecks = durable?.checks ?? [];
    const durableFailed = durableChecks.filter((check) => check.status === 'FAIL');
    const durableBlocked = durableChecks.filter((check) => check.status === 'BLOCKED');
    const durableMissing = (durable?.notes ?? []).length > 0;
    diagnostics.durableVerdict = {
      failed: durableFailed.map((check) => check.id),
      blocked: durableBlocked.map((check) => check.id),
      missing: durableMissing,
    };
    let overall = evaluation.overall;
    if (durableFailed.length > 0) overall = 'FAIL';
    else if (durableBlocked.length > 0 || durableMissing) overall = 'BLOCKED';
    return {
      overall,
      results: evaluation.results,
      passed: evaluation.passed,
      failed: evaluation.failed,
      blocked: evaluation.blocked,
      durable,
      runtime,
      limitations,
      diagnostics,
    };
  } catch (error) {
    if (process.env.MCO_TK12_NC_DEBUG === '1') {
      process.stderr.write('DEBUG ' + String(error && error.stack ? error.stack : error) + '\n');
    }
    return { overall: 'BLOCKED', results: [], durable: null, reason: 'MCO_NC_NATIVE_RUN_ERROR' };
  } finally {
    if (mock) await mock.close().catch(() => {});
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

const direct = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (direct) {
  const args = process.argv.slice(2);
  const verbose = args.includes('--verbose');
  const ompArgs = args.filter((value) => value !== '--verbose');
  const ompExe = ompArgs.length === 2 && ompArgs[0] === '--omp' ? ompArgs[1] : null;
  const run = await runNativeContracts({ ompExe });
  if (verbose && run.diagnostics !== undefined) {
    // Content-free diagnostics only: lifecycle codes, boolean host facts and
    // correlation counts. No payload, no session text, no path, no secret.
    // The host's own console output is only included in the explicit debug
    // mode, because it could contain content.
    const debug = process.env.MCO_TK12_NC_DEBUG === '1';
    const diagnostics = debug
      ? run.diagnostics
      : JSON.parse(JSON.stringify(run.diagnostics, (key, value) => (
        key === 'hostOutput' ? undefined : value
      )));
    process.stdout.write('DIAGNOSTICS ' + JSON.stringify(diagnostics) + '\n');
  }
  if (verbose && run.runtime !== undefined) {
    process.stdout.write('RUNTIME ' + JSON.stringify(run.runtime) + '\n');
  }
  if (run.reason !== null && run.reason !== undefined) {
    process.stdout.write('TK-12 NATIVE CONTRACTS BLOCKED: ' + run.reason + '\n');
    process.exitCode = 1;
  } else {
    for (const result of run.results) {
      process.stdout.write(
        result.id.padEnd(4) + ' ' + result.status.padEnd(7) + ' ' + result.code
        + (result.note === null ? '' : '  (' + result.note + ')') + '\n',
      );
    }
    for (const check of run.durable?.checks ?? []) {
      process.stdout.write(
        check.id.padEnd(43) + ' ' + check.status.padEnd(7) + ' '
        + (check.note ?? '') + '\n',
      );
    }
    process.stdout.write(
      'OVERALL ' + run.overall + ': ' + run.passed + ' PASS, '
      + run.failed + ' FAIL, ' + run.blocked + ' BLOCKED\n',
    );
    process.exitCode = run.overall === 'PASS' ? 0 : 1;
  }
}
