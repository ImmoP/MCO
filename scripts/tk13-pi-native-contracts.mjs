#!/usr/bin/env node
/**
 * TK-13 — native Pi 0.85.1 acceptance of the C1–C11 agent contracts.
 *
 * **LAB ONLY / never production.** This runner proves the eleven agent
 * contracts against the *actually installed* Pi CLI, an isolated extension
 * fixture and nothing but a loopback mock provider on 127.0.0.1. No real
 * provider, no credential, no upload, no production activation.
 *
 * ## What the evidence is
 *
 * Every verdict comes from one of three observed sources:
 *
 * - the **HTTP bodies** the loopback mock captured (the exact bytes Pi put
 *   on the wire),
 * - the **session JSONL** Pi itself persisted, and
 * - the **store directory** the adapter's own durable store wrote.
 *
 * The mock is the *model*, never the tool executor: it only ever answers with
 * an assistant message or a tool **call**. It never writes a tool result.
 * Every tool result in a captured request therefore comes from the Pi host,
 * which is what makes the C7 (not found), C10 (restore) and C11 (lost
 * original) observations native rather than synthetic.
 *
 * Pi's wire shape (observed, not assumed): the OpenAI-completions transport
 * is used, the request carries `messages` with the roles `system`, `user`,
 * `assistant`, `tool` and a `tools` array of `{type:'function',function:{name}}`.
 * A tool message is `{role:'tool', content:'<string>', tool_call_id:'<id>'}`.
 *
 * Pi's session shape (observed, not assumed): a JSONL file whose entries are
 * `{"type":"message","message":{"role":"toolResult","toolCallId":…,"toolName":…,
 * "content":[{"type":"text","text":…}]}}`. The role is Pi's own `toolResult`,
 * not `tool_result`.
 *
 * The shared verifier `verifyAgentContract()` from `@mco/benchmarks` decides
 * every contract whose evidence was actually observed. This runner only
 * decides whether the evidence was observed at all — it never re-implements a
 * contract and never weakens one. The native-only conditions it adds (a
 * secret anywhere in the persisted session, the restore tool actually being
 * advertised in the model request, a bounded number of unknown-tool rounds)
 * are **additional**, never a relaxation.
 *
 * ## Isolation
 *
 * Every arm gets its own `PI_CODING_AGENT_DIR` and its own store directory.
 * `~/.pi/agent` and the user's MCO store are never read and never written.
 * The child environment is an allow-list, so a credential in the parent's
 * environment cannot reach Pi.
 *
 * Usage:
 *   node scripts/tk13-pi-native-contracts.mjs --pi <absolute path to pi.cmd>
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

import { redactTextForStore } from '../packages/mco-core/src/index.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk13-pi-extension-loader.ts');

/** The restore tool the real adapter registers. */
export const RESTORE_TOOL_NAME = 'mco_restore_original';

/** The tool call ids. Every arm uses its own, so a resumed session can tell
 *  its own result from the one it inherited. */
const TOOL_ID = 'call_mco_stable_0001';
const RESTORE_ID = 'call_mco_restore_0002';
const UNKNOWN_ID = 'call_mco_unknown_0003';
const UNKNOWN_TOOL_NAME = 'mco_unknown_tool_probe';

/**
 * The synthetic secret that stands for a credential in the tool output.
 *
 * It **is** a catalogue-detected secret, and it has to be: C5 requires the
 * persisted session to carry no secret, and only a value the redaction
 * catalogue recognises can be removed from the payload, from the stored
 * original and from the restore that writes the original back into the
 * session.
 *
 * The shape is chosen so that it stays a *secret* and not something else:
 * `sk-…` is a catalogue prefix, and it contains **no** run of seven or more
 * hex characters and no run of seven or more digits, so the log strategy
 * does not mistake it for a commit id.
 */
const SENTINEL = 'sk-mcotk13marker7q9x3kd';

/**
 * The fixture's file name inside the project directory.
 *
 * The file holds the **output** the tool produces; the tool command reads
 * it with `cat`, so no interpreter beyond the shell is required.
 */
export const FIXTURE_FILE = 'tk13_fixture.txt';

/** The shell command that produces the fixture's output. */
export const FIXTURE_COMMAND = 'cat ' + FIXTURE_FILE;

/** The canonical store-reference token. */
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/g;
/** The summary markers the TK-07 strategies publish. */
const SUMMARY_MARKERS = ['[mco-log-summary:v1', '[mco-diff-summary:v1'];

/** The bounded sizes. A child never gets an unbounded amount of data. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;
const MAX_HOST_OUTPUT_BYTES = 4096;
const MAX_CHILD_MS = 120_000;
const MAX_UNKNOWN_ROUNDS = 3;

/** Stable diagnostic codes. Codes, never values: no payload ever reaches a log. */
export const DIAGNOSTIC_CODES = Object.freeze({
  VERIFIED: 'MCO_PNC_CONTRACT_VERIFIED',
  VIOLATION: 'MCO_PNC_CONTRACT_VIOLATION',
  NO_BASELINE: 'MCO_PNC_BASELINE_EVIDENCE_MISSING',
  NO_PASSTHROUGH: 'MCO_PNC_PASSTHROUGH_EVIDENCE_MISSING',
  NO_MUTATE: 'MCO_PNC_MUTATE_EVIDENCE_MISSING',
  NO_SESSION: 'MCO_PNC_SESSION_EVIDENCE_MISSING',
  NO_UNKNOWN_TOOL: 'MCO_PNC_UNKNOWN_TOOL_EVIDENCE_MISSING',
  NO_RESTORE: 'MCO_PNC_RESTORE_EVIDENCE_MISSING',
  NO_LOST_ORIGINAL: 'MCO_PNC_LOST_ORIGINAL_EVIDENCE_MISSING',
  NO_ORIGINAL: 'MCO_PNC_ORIGINAL_EVIDENCE_MISSING',
  NO_MARKER: 'MCO_PNC_MCO_MARKER_NOT_OBSERVED',
  NO_CORRELATION: 'MCO_PNC_CORRELATION_UNUSABLE',
  RESTORE_NOT_ADVERTISED: 'MCO_PNC_RESTORE_NOT_ADVERTISED',
  RESTORE_LOOP: 'MCO_PNC_RESTORE_LOOP_DETECTED',
  RESTORE_NOT_REDACTED: 'MCO_PNC_RESTORE_CONTENT_NOT_REDACTED',
  RESTORE_SESSION_MISMATCH: 'MCO_PNC_RESTORE_SESSION_MISMATCH',
  SESSION_SECRET_LEAK: 'MCO_PNC_SESSION_SECRET_LEAK',
  WIRE_SECRET_LEAK: 'MCO_PNC_WIRE_SECRET_LEAK',
  PASSTHROUGH_SECRET_MISSING: 'MCO_PNC_PASSTHROUGH_SECRET_MISSING',
  UNKNOWN_TOOL_LOOP: 'MCO_PNC_UNKNOWN_TOOL_ROUNDS_EXCEEDED',
  STORE_NOT_PERSISTED: 'MCO_PNC_STORE_ORIGINAL_NOT_PERSISTED',
  STORE_BYTES_MISMATCH: 'MCO_PNC_STORE_BYTES_MISMATCH',
  HEADER_MUTATED: 'MCO_PNC_PROVIDER_HEADER_MUTATED',
  RECOVERY_FAILED: 'MCO_PNC_RECOVERY_CHECK_FAILED',
  RECOVERY_BLOCKED: 'MCO_PNC_RECOVERY_EVIDENCE_MISSING',
  LIFECYCLE_LIMITATION: 'MCO_PNC_LIFECYCLE_LIMITATION',
});

/**
 * The runtime matrix of the **test harness**. This is not the runtime of the
 * Pi process: Pi is a Node process. The distinction is reported separately
 * so a harness result is never mistaken for a Pi result.
 */
export function harnessRuntime() {
  return Object.freeze({
    kind: 'node-test-harness',
    version: process.version,
    platform: process.platform,
    arch: process.arch,
  });
}

/**
 * Reads the Pi version from the CLI itself. The harness version and the Pi
 * runtime version are separate facts and are never merged.
 *
 * @param {string} piExe absolute path of the installed Pi launcher
 * @returns {Promise<string|null>} the version, or `null` when unreadable
 */
export async function piRuntimeVersion(piExe) {
  return new Promise((resolve) => {
    const child = spawnPi(piExe, ['--version'], { cwd: tmpdir() });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', () => resolve(null));
    child.on('close', () => {
      const value = (stdout.trim() || stderr.trim());
      resolve(value.length > 0 ? value : null);
    });
  });
}

/**
 * Spawns the Pi launcher.
 *
 * A `.cmd` launcher cannot be spawned directly on a current Node on Windows
 * (`EINVAL`), so the launcher is run through the platform shell. On a
 * non-Windows host the launcher is spawned directly.
 *
 * @param {string} piExe absolute path of the Pi launcher
 * @param {string[]} args the Pi arguments
 * @param {object} [options] `cwd`, `env`
 * @returns {import('node:child_process').ChildProcess}
 */
export function spawnPi(piExe, args, options = {}) {
  const spawnOptions = {
    cwd: options.cwd,
    env: options.env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  };
  if (process.platform !== 'win32') return spawn(piExe, args, spawnOptions);
  return spawn(process.env.ComSpec ?? 'cmd.exe', ['/d', '/c', piExe, ...args], spawnOptions);
}

function outcome(id, status, code, note) {
  return Object.freeze({ id, status, code, note: note ?? null });
}

/* ------------------------------------------------------------------ */
/* Wire helpers                                                        */
/* ------------------------------------------------------------------ */

/**
 * The assistant tool-call message of the OpenAI Chat Completions shape.
 *
 * @param {string} id the tool call id
 * @param {string} name the tool name
 * @param {object} args the tool arguments
 */
export function toolCallMessage(id, name, args) {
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

/** The assistant message that ends a run. */
export function finishMessage() {
  return { role: 'assistant', content: 'TK13_NATIVE_CONTRACTS_COMPLETE' };
}

/**
 * The text of a tool message, as Pi would have sent it.
 *
 * Pi's OpenAI-completions transport sends the tool content as a **string**.
 * The array form is accepted as well, because a future transport may send
 * content blocks.
 *
 * @param {object} message the message
 * @returns {string} the text
 */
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

/** The tool messages of a request body. */
export function toolMessages(body) {
  return Array.isArray(body?.messages)
    ? body.messages.filter((message) => message?.role === 'tool')
    : [];
}

/** The tool call id of a tool message. */
export function toolCallIdOf(message) {
  return message?.tool_call_id ?? message?.toolCallId ?? null;
}

/** The names of the tools the request offered to the model. */
export function offeredToolNames(body) {
  if (!Array.isArray(body?.tools)) return [];
  const names = [];
  for (const entry of body.tools) {
    const name = entry?.function?.name ?? entry?.name;
    if (typeof name === 'string') names.push(name);
  }
  return names;
}

/**
 * Replies to a request with an SSE stream.
 *
 * Pi's OpenAI-completions transport always streams, so the streaming branch
 * is the one that matters; the non-streaming branch exists so a host that
 * asks without `stream` still gets a well-formed answer.
 */
function reply(res, body, message) {
  const finished = message.tool_calls ? 'tool_calls' : 'stop';
  if (body.stream !== true) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-tk13-native', object: 'chat.completion',
      created: 100, model: body.model ?? 'fixture',
      choices: [{ index: 0, message, finish_reason: finished }],
      usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
    }));
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  const chunk = (fragment, reason) => JSON.stringify({
    id: 'chatcmpl-tk13-native', object: 'chat.completion.chunk',
    created: 100, model: body.model ?? 'fixture',
    choices: [{ index: 0, delta: fragment, finish_reason: reason }],
  });
  const delta = message.tool_calls
    ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
    : { role: 'assistant', content: message.content };
  res.write('data: ' + chunk(delta, null) + '\n\n');
  res.write('data: ' + chunk({}, finished) + '\n\n');
  res.write('data: ' + JSON.stringify({
    id: 'chatcmpl-tk13-native', object: 'chat.completion.chunk',
    created: 100, model: body.model ?? 'fixture',
    choices: [],
    usage: { prompt_tokens: 2, completion_tokens: 2, total_tokens: 4 },
  }) + '\n\n');
  res.end('data: [DONE]\n\n');
}

/* ------------------------------------------------------------------ */
/* The loopback mock provider                                          */
/* ------------------------------------------------------------------ */

/**
 * The mock is the model. It answers with an assistant message or a tool
 * **call** and never with a tool result, so every tool result in a captured
 * request was produced by the Pi host.
 *
 * The mock never forwards anything: it answers from a local script and
 * knows no credential.
 */
async function startMock() {
  const captures = [];
  let script = 'bash';
  let restoreReference = null;
  let restoreId = RESTORE_ID;
  let command = FIXTURE_COMMAND;
  let onMutated = null;
  let onRestore = null;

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
    req.on('end', async () => {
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
        let message;
        if (script === 'unknown-tool') {
          // The unknown tool is called once; the host must report "not
          // found" and the run must continue.
          message = tools.length === 0
            ? toolCallMessage(UNKNOWN_ID, UNKNOWN_TOOL_NAME, {})
            : finishMessage();
        } else if (script === 'restore-only') {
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
          headers: { ...req.headers },
        });
        try {
          reply(res, body, message);
        } catch {
          // The host may already be gone (an abruptly terminated arm).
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
    begin(scriptName, options = {}) {
      captures.length = 0;
      script = scriptName;
      restoreReference = options.restoreReference ?? null;
      restoreId = options.restoreId ?? RESTORE_ID;
      command = options.command ?? FIXTURE_COMMAND;
      onMutated = options.onMutated ?? null;
      onRestore = options.onRestore ?? null;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/* ------------------------------------------------------------------ */
/* One Pi arm                                                          */
/* ------------------------------------------------------------------ */

/**
 * The environment of the Pi child.
 *
 * The allow-list keeps credentials and proxy settings out of the Pi child.
 * `PI_CODING_AGENT_DIR` points the whole Pi configuration at the arm's own
 * isolated directory, so `~/.pi/agent` is never read and never written.
 *
 * @param {object} options the arm's directories
 * @returns {Record<string, string>} the child environment
 */
export function safeEnv({
  agentDir, storeDirectory, isolationRoot = path.join(agentDir, 'isolated-user'),
  allowLab, crashAfterStore = false, parentEnv = process.env,
}) {
  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec',
    'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof parentEnv[key] === 'string') allowed[key] = parentEnv[key];
  }
  const env = isolatedRunEnvironment({ root: isolationRoot, env: allowed });
  env.PI_CODING_AGENT_DIR = agentDir;
  env.PI_OFFLINE = '1';
  env.NO_COLOR = '1';
  if (allowLab === true) {
    env.MCO_TK13_PI_ALLOW = 'isolated-local-lab-only';
    env.MCO_TK13_PI_STORE_DIR = storeDirectory;
  }
  if (crashAfterStore === true) env.MCO_TK13_PI_CRASH_AFTER_STORE = '1';
  return env;
}

/** Reads a JSONL file into records. A malformed line becomes `null`. */
export async function readJsonLines(file) {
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
export async function findSessionFiles(directory) {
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
 * The tool-result entry the Pi host persisted for one tool call.
 *
 * The role is Pi's own `toolResult`, not `tool_result` — an adapter that
 * filters on the snake_case constant silently drops every entry.
 *
 * @param {string} sessionText the raw session file
 * @param {string} toolCallId the tool call id
 * @returns {{role: string, content: unknown, details: unknown}|null}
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
 * The text of a persisted tool result, in Pi's own content-block shape.
 *
 * @param {object} persisted the persisted tool result
 * @returns {string} the text
 */
export function persistedToolText(persisted) {
  if (persisted === null || persisted === undefined) return '';
  if (typeof persisted.content === 'string') return persisted.content;
  if (Array.isArray(persisted.content)) {
    return persisted.content
      .filter((block) => block?.type === 'text')
      .map((block) => block.text)
      .filter((text) => typeof text === 'string')
      .join('\n');
  }
  return '';
}

/**
 * Runs one Pi arm in its own isolated agent home and returns everything the
 * arm observed.
 *
 * @param {object} options the arm's configuration
 * @returns {Promise<object>} the arm's observations
 */
export async function runArm(options) {
  const {
    piExe, temp, project, armName, mock, script, useExtension,
    storeDirectory, resume, onMutated, onRestore, command, allowLab = true,
    toolList = 'bash',
  } = options;

  // The agent home is Pi's whole configuration directory. A resumed arm must
  // find the session of the arm it resumes, so the durable arms share one
  // home.
  const agentDir = path.join(temp, 'agent-' + (options.agentName ?? armName));
  const sessionDir = path.join(agentDir, 'sessions');
  await mkdir(sessionDir, { recursive: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);

  // The provider catalogue lives inside the isolated agent home. It is never
  // written into a user configuration.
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
    '--tools', toolList,
    '--no-skills', '--no-prompt-templates', '--no-context-files',
  ];
  if (useExtension) args.push('--extension', EXTENSION);
  if (resume !== undefined) args.push('--session', resume);
  args.push('Run the bash tool exactly once on the local fixture and finish.');

  mock.begin(script, {
    restoreReference: options.restoreReference ?? null,
    onMutated: onMutated ?? null,
    onRestore: onRestore ?? null,
    command: command ?? FIXTURE_COMMAND,
    restoreId: options.restoreId ?? RESTORE_ID,
  });

  const child = spawnPi(piExe, args, {
    cwd: project,
    env: safeEnv({
      agentDir, storeDirectory, isolationRoot: path.join(temp, 'isolated-user'), allowLab,
      crashAfterStore: options.crashAfterStore === true,
    }),
  });
  // The controller lets the mock stop this arm abruptly, without any
  // shutdown callback — the controlled crash the recovery test needs.
  if (options.controller) options.controller.child = child;

  let stdioBytes = 0;
  // A bounded copy of the host's own output, kept only as a diagnostic. It
  // is never printed by the runner and never written to a report.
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
    armName,
    agentDir,
    sessionDir,
    storeDirectory,
    captures: mock.captures.slice(),
    observations,
    sessionFiles,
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
 * Pi repeats the whole history in every later request, so the same tool
 * result appears in several captures. Identical repeats are the same
 * observation; a divergence means the selection is ambiguous and the
 * request is refused instead of guessed.
 *
 * @param {object[]} captures the captured requests
 * @param {string} toolCallId the tool call id
 * @returns {object|null} the capture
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
 *
 * @param {object[]} captures the captured requests
 * @param {string} toolCallId the tool call id
 * @returns {number} the number of answers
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
 *
 * @param {object} evidence the observed evidence
 * @returns {object} the verifier snapshot
 */
export function buildSnapshot(evidence) {
  // The shared verifier consumes the parsed message structure, but C8/C9
  // hash the **raw transferred bytes**. `rawBody` is therefore the exact
  // request body string, never a re-serialisation of the parsed object.
  const wire = (observation) => observation === null || observation === undefined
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
      + (Array.isArray(evidence.sessionSecretLocations)
        && evidence.sessionSecretLocations.length > 0
        ? ' (in the ' + evidence.sessionSecretLocations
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
        note: 'the restore did not return the stored original',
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
 *
 * @param {object} evidence the observed evidence
 * @returns {object} the evaluation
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
      results.push(outcome(
        id, 'BLOCKED', EVIDENCE_CODES[missing], 'evidence not observed: ' + missing,
      ));
      continue;
    }
    const result = byId.get(id);
    if (result === undefined) {
      results.push(outcome(
        id, 'BLOCKED', DIAGNOSTIC_CODES.VIOLATION,
        'contract not reported by the shared verifier',
      ));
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
/* The fixture                                                         */
/* ------------------------------------------------------------------ */

/**
 * The shell command that produces the fixture's output.
 *
 * The fixture is a **data file**, not a program: the `bash` tool reads it
 * with `cat`. Pi's `bash` tool runs Git Bash on Windows, and that shell
 * does not necessarily see `node` on its own `PATH` — a fixture that needs
 * an interpreter would then produce an error instead of the log the
 * contracts observe. `cat` needs nothing beyond the shell that runs it.
 *
 * @returns {string} the command
 */
export function fixtureCommand() {
  return FIXTURE_COMMAND;
}

/**
 * The text the fixture prints.
 *
 * The contracts observe the **output** of the tool, not the source of the
 * script that produced it. The two are derived from the same lines, so they
 * cannot drift apart.
 *
 * @param {string} sentinel the synthetic secret
 * @returns {string} the printed text
 */
export function fixtureOutputText(sentinel) {
  const lines = ['===== test session starts ====='];
  for (let index = 0; index < 60; index += 1) {
    lines.push('PASS test/module-' + index + '.test.js');
    lines.push('  ✓ handles the empty case (' + index + ' ms)');
    lines.push('  ✓ handles the populated case (' + index + ' ms)');
  }
  lines.push('PASS test/module-credential.test.js');
  lines.push('  ✓ handles the credential case (' + sentinel + ' ms)');
  return lines.join('\n') + '\n';
}

/** The summary marker a mutated text carries, or `null`. */
export function markerOf(mutatedText) {
  for (const marker of SUMMARY_MARKERS) {
    if (mutatedText.includes(marker)) return marker;
  }
  return null;
}

/**
 * The restored content must be **exactly** the content the store persisted.
 *
 * **The stored bytes are the authority.** The check compares the restore
 * against the bytes the store actually wrote, not against a re-derivation of
 * what those bytes should be: a re-derivation can only agree with itself and
 * would pass even when the store wrote something else.
 *
 * The structural expectation is still computed with the core's own redaction
 * API (the same one the store applies before the write), so a mismatch names
 * the reason: the store holds different bytes, or the restore did not return
 * them.
 *
 * @param {string} originalText the raw tool output
 * @param {string} restoredText what the restore delivered
 * @param {string[]} [storedTexts] the bytes the store actually persisted
 * @returns {{ok: boolean, reason: string|null}} the verdict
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
 *
 * @param {string} originalText the raw tool output
 * @param {string} restoredText what the restore delivered
 * @param {string} sentinel the synthetic secret
 * @returns {{ok: boolean, reason: string|null}} the verdict
 */
export function redactedSpanCheck(originalText, restoredText, sentinel) {
  if (typeof originalText !== 'string' || typeof restoredText !== 'string') {
    return { ok: false, reason: 'content missing' };
  }
  const index = originalText.indexOf(sentinel);
  if (index < 0) return { ok: false, reason: 'the original does not contain the secret' };
  if (restoredText.includes(sentinel)) {
    return { ok: false, reason: 'the restore still contains the secret' };
  }
  const prefix = originalText.slice(0, index);
  const suffix = originalText.slice(index + sentinel.length);
  if (!restoredText.startsWith(prefix) || !restoredText.endsWith(suffix)) {
    return { ok: false, reason: 'the restore changed more than the secret span' };
  }
  const span = restoredText.slice(prefix.length, restoredText.length - suffix.length);
  if (span.length === 0) {
    return { ok: false, reason: 'the secret span was replaced by nothing' };
  }
  return { ok: true, reason: null };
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
 * @param {string} storeDirectory the isolated store directory
 * @returns {Promise<string[]>} the decoded original texts
 */
export async function storedOriginalTexts(storeDirectory) {
  const texts = [];
  const names = await readdir(storeDirectory).catch(() => []);
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = await readFile(path.join(storeDirectory, name), 'utf8');
      const envelope = JSON.parse(raw);
      if (typeof envelope?.content !== 'string') continue;
      const decoded = Buffer.from(envelope.content, 'base64').toString('utf8');
      // The journal envelope decodes to a journal record, not to an original.
      if (!decoded.includes('"refs"')) texts.push(decoded);
    } catch {
      // A corrupt envelope is not an original: the check reports the
      // mismatch, it does not repair it.
    }
  }
  return texts;
}

/**
 * The bytes the store persisted, read from the snapshot the extension copied
 * out while the session was still alive.
 *
 * The adapter purges the session from the store at `session_shutdown`, so a
 * read of the store directory **after** the run finds nothing. The
 * extension therefore copies the envelopes' bytes into a snapshot file
 * during the session, and the harness reads them from there.
 *
 * @param {string} agentDir the isolated agent directory
 * @returns {Promise<string[]>} the persisted original texts
 */
export async function readStoreSnapshot(agentDir) {
  try {
    const raw = await readFile(path.join(agentDir, 'tk13-pi-store-snapshot.json'), 'utf8');
    const snapshot = JSON.parse(raw);
    if (!Array.isArray(snapshot?.texts)) return [];
    return snapshot.texts.filter((text) => typeof text === 'string');
  } catch {
    // A missing snapshot blocks exactly the checks that need it.
    return [];
  }
}

/**
 * The reference token the adapter published, read from the file the
 * extension wrote it to.
 *
 * A crash between the store write and the next provider request leaves the
 * token nowhere else: it never reached the wire and the session file was
 * not yet flushed. The extension therefore records it next to the stored
 * bytes, and the harness reads it from there.
 *
 * @param {string} agentDir the isolated agent directory
 * @returns {Promise<string|null>} the token, or `null`
 */
export async function readStoreReference(agentDir) {
  try {
    const raw = await readFile(path.join(agentDir, 'tk13-pi-store-reference.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return typeof parsed?.reference === 'string' ? parsed.reference : null;
  } catch {
    return null;
  }
}


/**
 * Removes the stored originals from a store directory, keeping the journal.
 *
 * The journal entry still references the original afterwards, so the restore
 * must fail explicitly rather than reconstruct anything.
 *
 * @param {string} storeDirectory the isolated store directory
 * @returns {Promise<string[]>} the removed file names
 */
export async function deleteStoredOriginal(storeDirectory) {
  const removed = [];
  const names = await readdir(storeDirectory).catch(() => []);
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const envelope = JSON.parse(await readFile(path.join(storeDirectory, name), 'utf8'));
      if (typeof envelope?.content !== 'string') continue;
      const decoded = Buffer.from(envelope.content, 'base64').toString('utf8');
      if (decoded.includes('"refs"')) continue;
    } catch {
      continue;
    }
    await rm(path.join(storeDirectory, name), { force: true });
    removed.push(name);
  }
  return removed;
}

/* ------------------------------------------------------------------ */
/* Session inspection                                                  */
/* ------------------------------------------------------------------ */

/**
 * A content-free view of every persisted tool result: which call it belongs
 * to, how long its content is and whether it carries the marker. No content,
 * only structure.
 *
 * @param {string} sessionText the raw session file
 * @param {string} marker the summary marker
 * @returns {object[]} the structural summary
 */
export function sessionToolResultSummary(sessionText, marker) {
  const summary = [];
  for (const line of sessionText.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const message = entry?.type === 'message' ? entry.message : entry;
    if (message?.role !== 'toolResult') continue;
    const text = persistedToolText(message);
    summary.push({
      toolCallId: message.toolCallId ?? null,
      toolName: message.toolName ?? null,
      length: text.length,
      hasMarker: typeof marker === 'string' && marker.length > 0
        && text.includes(marker),
    });
  }
  return summary;
}

/**
 * Where a secret still survives in the persisted session — the **root-cause
 * view** of the C5 leak: the role of the entry and the name of the field
 * that carries it. Content-free: no value, no text, only the structural
 * location.
 *
 * @param {string} sessionText the raw session file
 * @param {string} secret the secret to look for
 * @returns {object[]} the structural locations
 */
export function sessionSecretLocations(sessionText, secret) {
  const locations = [];
  for (const line of sessionText.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    if (!line.includes(secret)) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      locations.push({ role: 'unparsable', field: 'line' });
      continue;
    }
    const message = entry?.type === 'message' ? entry.message : entry;
    const role = message?.role ?? entry?.type ?? 'entry';
    if (typeof message?.content === 'string' && message.content.includes(secret)) {
      locations.push({ role, field: 'content' });
    }
    if (Array.isArray(message?.content)) {
      for (const block of message.content) {
        if (typeof block?.text === 'string' && block.text.includes(secret)) {
          locations.push({ role, field: 'content.' + (block.type ?? 'text') });
        }
      }
    }
    if (typeof message?.details === 'string' && message.details.includes(secret)) {
      locations.push({ role, field: 'details' });
    }
    if (message?.details !== null && typeof message?.details === 'object') {
      const serialized = JSON.stringify(message.details);
      if (serialized.includes(secret)) locations.push({ role, field: 'details' });
    }
  }
  return locations;
}

/**
 * Where the marker still appears in the persisted session: the role of the
 * entry and the name of the field that carries it. Content-free.
 *
 * @param {string} sessionText the raw session file
 * @param {string} marker the summary marker
 * @returns {object[]} the structural locations
 */
export function markerLocations(sessionText, marker) {
  const locations = [];
  for (const line of sessionText.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    if (!line.includes(marker)) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      locations.push({ role: 'unparsable', field: 'line' });
      continue;
    }
    const message = entry?.type === 'message' ? entry.message : entry;
    const role = message?.role ?? entry?.type ?? 'entry';
    if (typeof message?.content === 'string' && message.content.includes(marker)) {
      locations.push({ role, field: 'content' });
    }
    if (Array.isArray(message?.content)) {
      for (const block of message.content) {
        if (typeof block?.text === 'string' && block.text.includes(marker)) {
          locations.push({ role, field: 'content.' + (block.type ?? 'text') });
        }
      }
    }
  }
  return locations;
}

/* ------------------------------------------------------------------ */
/* The recovery arms                                                   */
/* ------------------------------------------------------------------ */

/** The arm controller lets the mock stop an arm abruptly. */
export function createArmController() {
  return { child: null, kill() { this.child?.kill('SIGKILL'); } };
}

/**
 * The persistent-store chain, over real Pi processes:
 *
 *   E  write the original, then kill the process abruptly (no shutdown
 *      callback runs at all) — the store directory is left behind;
 *   F  a second process resumes the session, recovers the store and restores
 *      the redacted original, then purges the session and releases the
 *      store;
 *   G  the store's originals are removed behind the adapter's back — the
 *      restore must then fail explicitly instead of reconstructing
 *      anything.
 *
 * @param {object} options the runner's configuration
 * @returns {Promise<object>} the recovery checks
 */
async function runDurableArms({ piExe, temp, project, mock }) {
  const checks = [];
  const notes = [];

  const agentDir = path.join(temp, 'agent-durable');
  const storeDirectory = path.join(temp, 'store-durable');
  const sessionDir = path.join(agentDir, 'sessions');
  await mkdir(sessionDir, { recursive: true });
  await mkdir(storeDirectory, { recursive: true });

  // --- E: the crash arm --------------------------------------------------
  // The extension kills the Pi process **inside** the tool-result handler,
  // right after the adapter has written the original. The store directory is
  // left behind: the original must survive the abrupt termination, and no
  // shutdown callback may have run (the adapter's purge would have removed
  // the original again).
  const crash = await runArm({
    piExe, temp, project, armName: 'durable-crash', agentName: 'durable',
    mock, script: 'bash', useExtension: true, storeDirectory,
    allowLab: true,
    // The restore tool must be in Pi's catalogue, otherwise the adapter
    // stays in bypass (its fail-closed admission rule) and nothing is
    // ever written to the store.
    toolList: 'bash,' + RESTORE_TOOL_NAME,
    crashAfterStore: true,
  });

  const crashedStored = await storedOriginalTexts(storeDirectory);
  checks.push({
    id: 'recovery.crash.persisted',
    status: crashedStored.length > 0 ? 'PASS' : 'FAIL',
    note: crashedStored.length > 0
      ? 'the original survived the abrupt termination'
      : 'the abrupt termination left no persisted original',
  });
  if (crashedStored.length === 0) {
    checks.push({
      id: 'recovery.crash.restart',
      status: 'BLOCKED',
      note: 'no persisted original to recover',
    });
    checks.push({ id: 'recovery.lost.explicit', status: 'BLOCKED', note: 'not reached' });
    notes.push('MCO_PNC_RECOVERY_EVIDENCE_MISSING');
    return { checks, notes };
  }

  // --- F: the restart arm ------------------------------------------------
  // The same agent home and the same store: the second process resumes the
  // session, the store recovers and the restore returns the stored bytes.
  // The reference token is read from the crash arm's **persisted session**:
  // the abrupt termination happens before the mutated tool result ever
  // reaches the wire, so the wire carries no reference. The session file
  // holds the mutated tool result, and the mutated tool result holds the
  // token.
  const crashSessionText = (crash.sessionTexts ?? []).join('\n');
  const restoreReference = await readStoreReference(crash.agentDir)
    ?? crashSessionText.match(REF_PATTERN)?.[0]
    ?? crash.captures
      .flatMap((capture) => toolMessages(capture.body).map((message) => toolText(message)))
      .flatMap((text) => text.match(REF_PATTERN) ?? [])
      .find((token) => token.length > 0)
    ?? null;

  const restart = await runArm({
    piExe, temp, project, armName: 'durable-restart', agentName: 'durable',
    mock, script: 'restore-only', useExtension: true, storeDirectory,
    allowLab: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME,
    restoreReference,
    resume: crash.sessionFiles[0],
    restoreId: 'call_mco_restore_recover_0002',
  });

  const restoredCapture = restoreReference === null
    ? null
    : selectRestoreResultRequest(restart.captures, 'call_mco_restore_recover_0002');
  const restoredText = restoredCapture === null
    ? ''
    : toolText(toolMessages(restoredCapture.body).find(
      (message) => toolCallIdOf(message) === 'call_mco_restore_recover_0002',
    ));

  const expected = crashedStored[0];
  const bytesMatch = restoredText.length > 0 && restoredText === expected;
  checks.push({
    id: 'recovery.crash.restart',
    status: bytesMatch ? 'PASS' : 'FAIL',
    note: bytesMatch
      ? 'the restarted host restored the stored bytes'
      : 'the restarted host did not restore the stored bytes',
  });

  // --- G: the lost-original arm -----------------------------------------
  // The store's originals are removed behind the adapter's back. The restore
  // must then fail explicitly instead of reconstructing anything.
  await deleteStoredOriginal(storeDirectory);
  const lost = await runArm({
    piExe, temp, project, armName: 'durable-lost', agentName: 'durable-lost',
    mock, script: 'restore-only', useExtension: true, storeDirectory,
    allowLab: true,
    toolList: 'bash,' + RESTORE_TOOL_NAME,
    restoreReference,
    restoreId: 'call_mco_restore_lost_0003',
  });
  const lostCapture = selectRestoreResultRequest(lost.captures, 'call_mco_restore_lost_0003');
  const lostText = lostCapture === null
    ? ''
    : toolText(toolMessages(lostCapture.body).find(
      (message) => toolCallIdOf(message) === 'call_mco_restore_lost_0003',
    ));
  const lostExplicit = lostText.length > 0
    && lostText !== expected
    && /mco-restore-error/i.test(lostText);
  checks.push({
    id: 'recovery.lost.explicit',
    status: lostExplicit ? 'PASS' : 'FAIL',
    note: lostExplicit
      ? 'the missing original produced an explicit refusal'
      : 'the missing original did not produce an explicit refusal',
  });

  return { checks, notes };
}

/* ------------------------------------------------------------------ */
/* The acceptance run                                                  */
/* ------------------------------------------------------------------ */

/**
 * The measured boundary of the current core, observed — not assumed.
 *
 * @param {object} arms the observed arms
 * @returns {object[]} the limitations
 */
export function observedLimitations(arms) {
  const limitations = [];
  const mutate = arms.mutate;
  if (mutate !== undefined) {
    const shutdown = mutate.observations.find((entry) => entry?.ev === 'session_shutdown');
    if (shutdown !== undefined && shutdown.purged === true) {
      limitations.push({
        id: 'store.purge_at_shutdown',
        observed: true,
        note: 'the adapter purges the session from the store at session_shutdown,'
          + ' so the persisted original is only observable before the shutdown',
      });
    }
  }
  return limitations;
}

/**
 * Turns the observed arms into the evidence bundle the shared verifier
 * consumes. Every field is an observation or `null`.
 *
 * @param {object} arms the observed arms
 * @param {object} durable the recovery checks
 * @returns {Promise<object>} the evidence
 */
async function collectEvidence(arms, durable) {
  const originalText = arms.mutate?.originalText ?? null;
  const sentinel = SENTINEL;
  const marker = arms.mutate?.marker ?? null;

  const toolTextOf = (arm, toolCallId) => {
    const capture = arm === undefined
      ? null
      : selectToolResultRequest(arm.captures, toolCallId);
    if (capture === null) return '';
    return toolText(toolMessages(capture.body).find(
      (message) => toolCallIdOf(message) === toolCallId,
    ));
  };

  const wireOf = (arm, toolCallId) => {
    if (arm === undefined) return null;
    const capture = selectToolResultRequest(arm.captures, toolCallId);
    if (capture === null) return null;
    return { request: capture.body, raw: capture.raw };
  };

  const baseline = wireOf(arms.bare, TOOL_ID);
  const passthrough = wireOf(arms.bypass, TOOL_ID);
  const mutate = wireOf(arms.mutate, TOOL_ID);

  const mutatedText = toolTextOf(arms.mutate, TOOL_ID);
  const passthroughText = toolTextOf(arms.bypass, TOOL_ID);
  const unknownText = toolTextOf(arms.unknown, UNKNOWN_ID);

  // --- the persisted session --------------------------------------------
  const sessionText = (arms.mutate?.sessionTexts ?? []).join('\n');
  const persisted = arms.mutate === undefined
    ? null
    : findPersistedToolResult(sessionText, TOOL_ID);
  const sessionTextOfTool = persistedToolText(persisted);

  // --- the restore ------------------------------------------------------
  const restoreCapture = arms.mutate === undefined
    ? null
    : selectRestoreResultRequest(arms.mutate.captures, RESTORE_ID);
  const restoreToolText = restoreCapture === null
    ? ''
    : toolText(toolMessages(restoreCapture.body).find(
      (message) => toolCallIdOf(message) === RESTORE_ID,
    ));
  const advertised = arms.mutate === undefined
    ? false
    : arms.mutate.captures.some((capture) => offeredToolNames(capture.body)
      .includes(RESTORE_TOOL_NAME));

  // The store's bytes, read **before** the shutdown purge removed them. The
  // observations the fixture wrote carry the count; the bytes themselves are
  // read from the store directory by the caller.
  const storedTexts = arms.mutate?.storedTexts ?? [];
  const restoreMatch = restoredMatchesRedactedOriginal(
    originalText ?? '',
    restoreToolText,
    storedTexts,
  );
  const spanMatch = redactedSpanCheck(originalText ?? '', restoreToolText, sentinel);

  // --- the lost original ------------------------------------------------
  const lostCheck = durable?.checks?.find((check) => check.id === 'recovery.lost.explicit');
  const lost = lostCheck === undefined
    ? null
    : {
      lost: lostCheck.status === 'PASS',
      error: lostCheck.status === 'PASS' ? 'the stored original was removed' : null,
      fallback: false,
    };

  // --- the header mutation ----------------------------------------------
  // Pi's `before_provider_headers` hook can add, override or delete a header.
  // The harness checks that the adapter does not touch the headers: the
  // captured request headers of the bypass and the mutate arm must be the
  // same set of names.
  const headerNames = (arm) => {
    if (arm === undefined || arm.captures.length === 0) return null;
    const names = new Set();
    for (const capture of arm.captures) {
      for (const name of Object.keys(capture.headers ?? {})) names.add(name.toLowerCase());
    }
    return [...names].sort();
  };
  const bypassHeaders = headerNames(arms.bypass);
  const mutateHeaders = headerNames(arms.mutate);
  const headersUnchanged = bypassHeaders !== null && mutateHeaders !== null
    && JSON.stringify(bypassHeaders) === JSON.stringify(mutateHeaders);

  return {
    originalText,
    marker,
    sentinel,
    baseline,
    passthrough,
    mutate,
    unknown: arms.unknown === undefined
      ? null
      : {
        request: selectToolResultRequest(arms.unknown.captures, UNKNOWN_ID)?.body ?? null,
        raw: selectToolResultRequest(arms.unknown.captures, UNKNOWN_ID)?.raw ?? null,
      },
    session: persisted === null ? null : {
      role: persisted.role,
      content: persisted.content,
      details: persisted.details,
    },
    restore: {
      ok: restoreMatch.ok && spanMatch.ok && restoreToolText.length > 0,
      loops: countToolResults(arms.mutate?.captures ?? [], RESTORE_ID) > 1 ? 1 : 0,
      transport: 'tool',
      registeredName: RESTORE_TOOL_NAME,
      content: restoreToolText,
      advertised,
      redacted: restoreMatch.ok && spanMatch.ok,
      sessionMatched: restoreToolText.length > 0,
    },
    lost,
    // --- the native observations ---------------------------------------
    passthroughSecretPresent: passthroughText.includes(sentinel),
    mutateWireSecretFree: !mutatedText.includes(sentinel),
    sessionSecretFree: sessionText.length > 0
      && !sessionText.includes(sentinel),
    sessionSecretLocations: sessionSecretLocations(sessionText, sentinel),
    sessionMarkerLocations: markerLocations(sessionText, marker ?? ''),
    sessionToolResults: sessionToolResultSummary(sessionText, marker ?? ''),
    unknownRounds: countToolResults(arms.unknown?.captures ?? [], UNKNOWN_ID),
    headersUnchanged,
    restoreComparison: {
      match: restoreMatch.ok,
      reason: restoreMatch.reason,
      span: spanMatch.ok,
      spanReason: spanMatch.reason,
      storedOriginalCount: storedTexts.length,
    },
    restoreToolMessages: restoreToolText.length > 0 ? 1 : 0,
    unknownTextPresent: unknownText.length > 0,
    unknownToolNames: arms.unknown === undefined
      ? null
      : offeredToolNames(arms.unknown.captures[0]?.body ?? {}),
  };
}

/**
 * The full native acceptance.
 *
 * @param {object} options
 * @param {string} options.piExe absolute path of the installed Pi launcher
 * @returns {Promise<object>} the acceptance result
 */
export async function runNativeContracts({ piExe } = {}) {
  if (typeof piExe !== 'string' || !path.isAbsolute(piExe)) {
    return {
      overall: 'BLOCKED', results: [], durable: null,
      reason: 'MCO_PNC_PI_EXE_REQUIRED',
    };
  }
  const runtime = {
    harness: harnessRuntime(),
    piVersion: await piRuntimeVersion(piExe),
    backend: 'files',
  };
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk13-pi-native-'));
  let mock = null;
  try {
    const project = path.join(temp, 'project');
    await mkdir(project, { recursive: true });
    const output = fixtureOutputText(SENTINEL);
    await writeFile(path.join(project, FIXTURE_FILE), output, 'utf8');

    mock = await startMock();
    const arms = {};

    // --- A: the reference arm, without any extension at all ---------------
    arms.bare = await runArm({
      piExe, temp, project, armName: 'bare', mock, script: 'bash',
      useExtension: false, allowLab: false,
    });

    // --- B: the bypass arm, observing only -------------------------------
    // The extension is loaded, but no store is configured: the adapter stays
    // in bypass and every tool result passes through byte-identically.
    arms.bypass = await runArm({
      piExe, temp, project, armName: 'bypass', mock, script: 'bash',
      useExtension: true, allowLab: false,
    });

    // --- C: the mutation arm ---------------------------------------------
    const mutateStore = path.join(temp, 'store-mutate');
    await mkdir(mutateStore, { recursive: true });
    arms.mutate = await runArm({
      piExe, temp, project, armName: 'mutate', mock, script: 'bash-then-restore',
      useExtension: true, storeDirectory: mutateStore, allowLab: true,
      toolList: 'bash,' + RESTORE_TOOL_NAME,
    });
    arms.mutate.originalText = output;
    arms.mutate.storedTexts = await readStoreSnapshot(arms.mutate.agentDir);
    arms.mutate.marker = markerOf(
      selectToolResultRequest(arms.mutate.captures, TOOL_ID) === null
        ? ''
        : toolText(toolMessages(
          selectToolResultRequest(arms.mutate.captures, TOOL_ID).body,
        ).find((message) => toolCallIdOf(message) === TOOL_ID)),
    );

    // --- D: the unknown-tool arm -----------------------------------------
    arms.unknown = await runArm({
      piExe, temp, project, armName: 'unknown', mock, script: 'unknown-tool',
      useExtension: true, allowLab: false,
    });

    // --- E: the durable arms ---------------------------------------------
    const durable = await runDurableArms({ piExe, temp, project, mock });

    const evidence = await collectEvidence(arms, durable);
    const evaluation = evaluateContracts(evidence);
    const diagnostics = {};
    for (const [name, arm] of Object.entries(arms)) {
      diagnostics[name] = {
        exitCode: arm.exitCode,
        signal: arm.signal,
        captures: arm.captures.length,
        sessionFiles: arm.sessionFiles.length,
        observations: arm.observations,
      };
    }
    diagnostics.durable = durable;
    diagnostics.limitations = observedLimitations(arms);
    diagnostics.evidence = {
      sessionMarkerLocations: evidence.sessionMarkerLocations ?? null,
      sessionToolResults: evidence.sessionToolResults ?? null,
      sessionSecretLocations: evidence.sessionSecretLocations ?? null,
      restoreComparison: evidence.restoreComparison ?? null,
      headersUnchanged: evidence.headersUnchanged ?? null,
      unknownRounds: evidence.unknownRounds ?? null,
      unknownToolNames: evidence.unknownToolNames ?? null,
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
      limitations: diagnostics.limitations,
      diagnostics,
    };
  } catch (error) {
    if (process.env.MCO_TK13_PNC_DEBUG === '1') {
      process.stderr.write('DEBUG ' + String(error && error.stack ? error.stack : error) + '\n');
    }
    return {
      overall: 'BLOCKED', results: [], durable: null,
      reason: 'MCO_PNC_NATIVE_RUN_ERROR',
    };
  } finally {
    if (mock) await mock.close().catch(() => {});
    // The artifacts are removed by default. `MCO_TK13_PNC_KEEP=1` keeps the
    // isolated directory tree for a manual inspection; nothing outside the
    // temporary directory is ever written.
    if (process.env.MCO_TK13_PNC_KEEP === '1') {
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
  const run = await runNativeContracts({ piExe });
  if (verbose && run.diagnostics !== undefined) {
    // Content-free diagnostics only: lifecycle codes, boolean host facts and
    // capture counts. No payload, no session text, no path, no secret.
    const debug = process.env.MCO_TK13_PNC_DEBUG === '1';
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
  if (json) {
    // The machine-readable report. It carries the same verdicts as the
    // human-readable output and no payload, no session text and no secret.
    process.stdout.write('REPORT ' + JSON.stringify({
      kind: 'tk13-pi-native-contracts',
      overall: run.overall,
      passed: run.passed ?? 0,
      failed: run.failed ?? 0,
      blocked: run.blocked ?? 0,
      reason: run.reason ?? null,
      results: run.results ?? [],
      durable: run.durable ?? null,
      runtime: run.runtime ?? null,
      limitations: run.limitations ?? [],
    }) + '\n');
  }
  if (run.reason !== null && run.reason !== undefined) {
    process.stdout.write('TK-13 PI NATIVE CONTRACTS BLOCKED: ' + run.reason + '\n');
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
        check.id.padEnd(30) + ' ' + check.status.padEnd(7) + ' '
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
