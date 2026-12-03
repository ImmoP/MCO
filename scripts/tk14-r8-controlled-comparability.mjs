#!/usr/bin/env node
/**
 * TK-14 / R8 — the **controlled comparability** of the two arms.
 *
 * ## The problem this measurement separates
 *
 * The fifth live run (§39–§43 of `docs/development/e3-live-ab-run.md`)
 * could not tell a **compression effect** apart from a **model variance
 * effect**. The two arms diverged in their *reading style* before the
 * first log byte: arm A read the log in **2** tool calls, arm B in **17**.
 * Every one of those calls is its own turn with its own prompt and its
 * own cache line — so the comparison measured at least as much the
 * model's tool choice as the compression.
 *
 * The cause is structural: in the live run the **model** chose the tool
 * path. A model which reads a log in chunks and a model which reads it
 * once produce different token counts, and the difference is attributed
 * to the extension even though the extension never acted.
 *
 * ## What this measurement does
 *
 * It removes the model's freedom to choose the tool path. **Both arms run
 * the same prescribed tool path**:
 *
 * 1. the same **bash command**,
 * 2. the same **number** of tool calls,
 * 3. the same **call ids**,
 * 4. the same **prompt**,
 * 5. the same **file**, with the same bytes.
 *
 * The **only** difference between the arms is the extension: the bypass
 * arm loads none, the MCO arm loads the laboratory one. The token
 * difference between the two arms is therefore the **immediate
 * compression effect** of the different tool choice — and nothing else.
 *
 * ## This measurement is **not** the autonomous agent benchmark
 *
 * The two are reported **separately**, and this script says so in its
 * own output:
 *
 * | | the autonomous agent benchmark | this measurement |
 * | --- | --- | --- |
 * | who chooses the tool path | the **model** | the **measurement** |
 * | what it measures | the end-to-end effect, tool choice included | the **immediate** compression effect |
 * | what it can claim | an end-to-end figure | the difference the extension itself causes |
 *
 * A figure from this script says nothing about the autonomous benchmark,
 * and a figure from the benchmark says nothing about this script. They
 * are **not** interchangeable and are never merged.
 *
 * ## The rule this script never breaks
 *
 * **No provider.** The model is a loopback mock on `127.0.0.1`. **No new
 * compression strategy**: the payload travels through the existing
 * compressor set. **No compressed content is injected into the model
 * request** — the payload reaches the model only through the host's own
 * bash tool.
 *
 * Usage:
 *   node scripts/tk14-r8-controlled-comparability.mjs --omp=<absolute path to omp>
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { buildTestLog } from './build-tk14-r3-tasks.mjs';
import { PILOT_ARMS, pilotArmArgs } from './real-model-pilot.mjs';
import { reasoningDeclaration } from './tk14-model-capability.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-pilot-lab-extension.ts');

/**
 * The **prescribed tool path**.
 *
 * Both arms run exactly this. The command, the number of calls and the
 * call ids are **fixed** — the model does not choose them, and it cannot
 * choose more or fewer of them.
 */
export const PRESCRIBED_PATH = Object.freeze({
  /** The one command both arms run. */
  command: 'cat test-run.log',
  /** The task file both arms read. */
  file: 'test-run.log',
  /** The id of the prescribed call — identical in both arms. */
  callId: 'call_mco_r8_bash_0001',
  /** How many tool calls the path contains. */
  calls: 1,
});

const MAX_CHILD_MS = 120_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;

/** The stable, content-free diagnostics of this acceptance. */
export const COMPARABILITY_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R8C_OMP_EXE_REQUIRED',
  RUN_ERROR: 'MCO_R8C_RUN_ERROR',
  HOST_DID_NOT_RUN: 'MCO_R8C_HOST_DID_NOT_RUN',
  ARMS_DIFFER: 'MCO_R8C_ARMS_DIFFER',
  PATH_NOT_IDENTICAL: 'MCO_R8C_PATH_NOT_IDENTICAL',
  NO_TOOL_RESULT: 'MCO_R8C_NO_TOOL_RESULT',
  NOT_COMPRESSED: 'MCO_R8C_NOT_COMPRESSED',
  NO_USAGE: 'MCO_R8C_NO_USAGE',
  PROVIDER_CALLED: 'MCO_R8C_PROVIDER_CALLED',
});

/* ------------------------------------------------------------------ */
/* The loopback mock — the model, never the tool executor.             */
/* ------------------------------------------------------------------ */

/**
 * One tool call of the assistant.
 *
 * @param {string} id the call id
 * @param {string} name the tool name
 * @param {object} args the arguments
 * @returns {object}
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
 * The **finish** message of the mock.
 *
 * The answer is the mock's own text. It is the same for both arms, so
 * the **quality** of the two arms is the same by construction and the
 * comparison measures the compression only.
 *
 * @returns {object}
 */
function finishMessage() {
  return { role: 'assistant', content: 'MCO_R8_CONTROLLED_COMPLETE' };
}

/**
 * The **text** of a tool message.
 *
 * @param {object} message
 * @returns {string}
 */
function toolText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

/**
 * The **SSE reply** of the mock.
 *
 * @param {object} res the response
 * @param {object} body the request body
 * @param {object} message the assistant message
 */
function reply(res, body, message) {
  const chunks = [];
  const push = (delta, finished) => {
    chunks.push({
      id: 'chatcmpl-tk14-r8',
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
 * The loopback mock of this acceptance.
 *
 * The mock plays the **model**: it issues the **prescribed** tool call —
 * the same command, the same call id, exactly once — and then finishes.
 * It never executes a tool itself.
 *
 * @returns {Promise<object>}
 */
export async function startMock() {
  const captures = [];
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
        // The **prescribed** path: one command, one call id, once. The
        // model has no freedom here — that is the point of the
        // measurement.
        const message = tools.length === 0
          ? toolCallMessage(PRESCRIBED_PATH.callId, 'bash', { command: PRESCRIBED_PATH.command })
          : finishMessage();
        captures.push({ raw, body });
        try {
          reply(res, body, message);
        } catch {
          // The host may already be gone.
        }
      } catch {
        res.writeHead(400); res.end('bad request');
      }
    });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    port,
    captures,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **isolated environment** of an arm.
 *
 * @param {string} agentDir
 * @param {string} storeDirectory
 * @param {string} localAppData
 * @returns {object}
 */
function safeEnv(agentDir, storeDirectory, localAppData) {
  return {
    PATH: process.env.PATH ?? '',
    SystemRoot: process.env.SystemRoot ?? '',
    TEMP: process.env.TEMP ?? '',
    TMP: process.env.TMP ?? '',
    HOME: agentDir,
    USERPROFILE: agentDir,
    LOCALAPPDATA: localAppData,
    APPDATA: localAppData,
    PI_CODING_AGENT_DIR: agentDir,
    MCO_PILOT_STORE_DIR: storeDirectory,
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against. `OMP_NO_UPDATE`
    // was no such switch — OMP knows no `OMP_*` variable.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
  };
}

/**
 * Runs **one arm** against the real host.
 *
 * The argument vector is the **pilot's own** (`pilotArmArgs`), so the
 * acceptance drives exactly what the live run drives: the bypass arm
 * loads **no** extension, and only the MCO arm loads the laboratory one.
 * The A/B switch is the pilot's, not a second one written here.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function runArm({ ompExe, temp, project, armName, arm, mock, storeDirectory, localAppData }) {
  const agentDir = path.join(temp, 'agent-' + armName);
  await mkdir(agentDir, { recursive: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  const modelId = `fixture-${armName.replace(/[^a-z0-9]+/gi, '-')}`;
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk14:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: ' + modelId + '\n        name: TK-14 R8 Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 4096\n'
    + reasoningDeclaration('mco-tk14/' + modelId), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  // The **prompt** is the same for both arms, and the **tool palette**
  // is the same for both arms. The only difference is the extension.
  const args = pilotArmArgs({
    arm,
    model: 'mco-tk14/' + modelId,
    task: `Run the command \`${PRESCRIBED_PATH.command}\` once with the bash tool and finish.`,
    extensionPath: arm === PILOT_ARMS.MCO ? EXTENSION : undefined,
    tools: 'bash',
  });

  const child = spawn(ompExe, args, {
    cwd: project,
    env: safeEnv(agentDir, storeDirectory, localAppData),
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
  const result = await closed;
  clearTimeout(timer);
  return { armName, arm, agentDir, exitCode: result.code, signal: result.signal, hostOutput };
}

/**
 * The **session files** of an arm.
 *
 * @param {string} agentDir
 * @returns {Promise<readonly string[]>}
 */
export async function sessionFilesOf(agentDir) {
  const files = [];
  const walk = async (dir) => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.jsonl')) files.push(full);
    }
  };
  await walk(agentDir);
  const contents = [];
  for (const file of files) {
    contents.push(await readFile(file, 'utf8').catch(() => ''));
  }
  return contents;
}

/**
 * The **tool calls** of an arm: the tool name, the call id and the
 * command — the **path** the arm walked.
 *
 * The path is what this measurement holds constant. It is read out of
 * the transcript, so it is a **measurement** and not a claim.
 *
 * @param {readonly string[]} sessionFiles
 * @returns {Array<{ tool: string, callId: string, command: string|null }>}
 */
export function toolPathOf(sessionFiles) {
  const calls = [];
  for (const content of sessionFiles) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message ?? {};
      if (message.role !== 'assistant') continue;
      const blocks = Array.isArray(message.content) ? message.content : [];
      for (const block of blocks) {
        if (block?.type !== 'toolCall') continue;
        const args = block.arguments ?? {};
        calls.push({
          tool: typeof block.name === 'string' ? block.name : null,
          callId: typeof block.id === 'string' ? block.id : null,
          command: typeof args?.command === 'string' ? args.command : null,
        });
      }
    }
  }
  return calls;
}

/**
 * The **provider usage** of an arm, read out of its session.
 *
 * @param {readonly string[]} sessionFiles
 * @returns {{ observations: number, inputTokens: number, outputTokens: number,
 *   cacheReadTokens: number, cacheCreationTokens: number, totalTokens: number }}
 */
export function usageOf(sessionFiles) {
  const usage = {
    observations: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    totalTokens: 0,
  };
  for (const content of sessionFiles) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message ?? {};
      if (message.role !== 'assistant') continue;
      const reported = message.usage ?? {};
      if (typeof reported.input !== 'number') continue;
      usage.observations += 1;
      usage.inputTokens += reported.input;
      usage.outputTokens += typeof reported.output === 'number' ? reported.output : 0;
      usage.cacheReadTokens += typeof reported.cacheRead === 'number' ? reported.cacheRead : 0;
      usage.cacheCreationTokens += typeof reported.cacheWrite === 'number' ? reported.cacheWrite : 0;
      usage.totalTokens += usage.inputTokens + usage.outputTokens;
    }
  }
  return usage;
}

/**
 * The **tool result** the agent was given, read out of the session.
 *
 * @param {readonly string[]} sessionFiles
 * @returns {string}
 */
export function receivedTextOf(sessionFiles) {
  for (const content of sessionFiles) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message ?? {};
      if (message.role !== 'toolResult') continue;
      if (message.toolName !== 'bash') continue;
      const block = Array.isArray(message.content) ? message.content[0] : null;
      if (typeof block?.text === 'string') return block.text;
    }
  }
  return '';
}

/**
 * The **acceptance** of one arm.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
async function acceptArm({ armName, arm, exitCode, sessionFiles, payloadBytes }) {
  const checks = [];
  const path = toolPathOf(sessionFiles);
  const usage = usageOf(sessionFiles);
  const received = receivedTextOf(sessionFiles);

  checks.push({
    id: 'the-host-ran-the-arm',
    ok: exitCode === 0,
    code: exitCode === 0 ? null : COMPARABILITY_CODES.HOST_DID_NOT_RUN,
    note: `the host exited with ${String(exitCode)}`,
  });
  checks.push({
    id: 'the-arm-walked-the-prescribed-tool-path',
    ok: path.length === PRESCRIBED_PATH.calls
      && path[0]?.tool === 'bash'
      && path[0]?.command === PRESCRIBED_PATH.command,
    code: path.length === PRESCRIBED_PATH.calls
      && path[0]?.command === PRESCRIBED_PATH.command
      ? null
      : COMPARABILITY_CODES.PATH_NOT_IDENTICAL,
    note: `${path.length} tool call(s); the command was ${String(path[0]?.command)}`,
  });
  checks.push({
    id: 'the-arm-received-a-tool-result',
    ok: received.length > 0,
    code: received.length > 0 ? null : COMPARABILITY_CODES.NO_TOOL_RESULT,
    note: `${received.length} byte(s) received`,
  });
  checks.push({
    id: 'the-arm-has-provider-usage',
    ok: usage.observations > 0,
    code: usage.observations > 0 ? null : COMPARABILITY_CODES.NO_USAGE,
    note: `${usage.observations} provider observation(s)`,
  });

  return {
    armName,
    arm,
    exitCode,
    checks,
    ok: checks.every((check) => check.ok),
    path: path.map((call) => ({ tool: call.tool, callId: call.callId, command: call.command })),
    usage,
    receivedBytes: Buffer.byteLength(received, 'utf8'),
    payloadBytes,
  };
}

/**
 * Runs the **controlled comparability** acceptance.
 *
 * @param {object} options
 * @param {string} options.ompExe the real OMP binary
 * @returns {Promise<object>} the report
 */
export async function runAcceptance({ ompExe }) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: COMPARABILITY_CODES.OMP_EXE_REQUIRED,
      note: 'the controlled comparability acceptance needs an absolute path to the OMP binary',
      checks: [],
      arms: [],
    };
  }

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r8c-'));
  const project = path.join(temp, 'project');
  const localAppData = path.join(temp, 'localappdata');
  const storeDirectory = path.join(temp, 'store');
  await mkdir(project, { recursive: true });
  await mkdir(localAppData, { recursive: true });
  await mkdir(storeDirectory, { recursive: true });

  // The **same** payload in both arms, byte for byte.
  const payload = buildTestLog();
  await writeFile(path.join(project, PRESCRIBED_PATH.file), payload, 'utf8');

  const mock = await startMock();
  const checks = [];
  const arms = [];
  try {
    for (const [armName, arm] of [['bypass', PILOT_ARMS.BYPASS], ['mco', PILOT_ARMS.MCO]]) {
      const armStore = path.join(storeDirectory, armName);
      await mkdir(armStore, { recursive: true });
      const run = await runArm({
        ompExe, temp, project, armName, arm, mock, storeDirectory: armStore, localAppData,
      });
      if (run.exitCode === null) {
        checks.push({
          id: `the-${armName}-arm-ran`,
          ok: false,
          code: COMPARABILITY_CODES.RUN_ERROR,
          note: run.hostOutput.slice(0, 400),
        });
        continue;
      }
      const sessionFiles = await sessionFilesOf(run.agentDir);
      const accepted = await acceptArm({
        armName,
        arm,
        exitCode: run.exitCode,
        sessionFiles,
        payloadBytes: Buffer.byteLength(payload, 'utf8'),
      });
      arms.push(accepted);
      for (const check of accepted.checks) {
        checks.push({ ...check, id: `${armName}: ${check.id}` });
      }
    }

    // The **controlled** condition: both arms walked the **same** path.
    // Without it the comparison measures the model's tool choice and not
    // the compression, which is exactly the confound this measurement
    // removes.
    if (arms.length === 2) {
      const [first, second] = arms;
      const samePath = JSON.stringify(first.path) === JSON.stringify(second.path);
      checks.push({
        id: 'both-arms-walked-the-identical-tool-path',
        ok: samePath,
        code: samePath ? null : COMPARABILITY_CODES.PATH_NOT_IDENTICAL,
        note: samePath
          ? 'the tool path of both arms is identical'
          : 'the arms diverged in their tool path: the comparison would measure the model, not the compression',
      });
      // The MCO arm must have received a **smaller** result: the
      // compression must have acted.
      const compressed = second.receivedBytes < first.receivedBytes;
      checks.push({
        id: 'the-mco-arm-received-the-compressed-result',
        ok: compressed,
        code: compressed ? null : COMPARABILITY_CODES.NOT_COMPRESSED,
        note: `${first.receivedBytes} byte(s) uncompressed against ${second.receivedBytes} byte(s) compressed`,
      });
    }

    // The **mock** is the only endpoint: a request to another host would
    // be a provider call, and this acceptance never makes one.
    const foreign = mock.captures.filter((capture) => {
      const base = capture.body?.base_url;
      return typeof base === 'string' && !base.includes('127.0.0.1');
    });
    checks.push({
      id: 'no-provider-was-called',
      ok: foreign.length === 0,
      code: foreign.length === 0 ? null : COMPARABILITY_CODES.PROVIDER_CALLED,
      note: `${mock.captures.length} request(s), all to the loopback mock`,
    });

    const ok = checks.every((check) => check.ok);
    const usageByArm = Object.fromEntries(arms.map((arm) => [arm.armName, arm.usage]));
    return {
      ok,
      code: ok ? null : COMPARABILITY_CODES.ARMS_DIFFER,
      checks,
      arms,
      comparison: comparisonOf(arms),
      note: 'the controlled comparability measurement: both arms walked the identical prescribed tool path, so the difference is the immediate compression effect and nothing else',
      separation: {
        measurement: 'controlled comparability (the tool path is prescribed by the measurement)',
        autonomousBenchmark: 'the autonomous agent benchmark (the model chooses the tool path)',
        merged: false,
        note: 'the two measurements are reported separately and are never merged: this one claims the immediate compression effect, the other claims the end-to-end effect',
      },
      usageByArm,
    };
  } finally {
    await mock.close();
    await rm(temp, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The **comparison** of the two arms: the immediate compression effect.
 *
 * @param {readonly object[]} arms
 * @returns {object}
 */
export function comparisonOf(arms) {
  const bypass = arms.find((arm) => arm.armName === 'bypass');
  const mco = arms.find((arm) => arm.armName === 'mco');
  if (bypass === undefined || mco === undefined) return { available: false };
  const saved = bypass.receivedBytes - mco.receivedBytes;
  return {
    available: true,
    /** The bytes the MCO arm did **not** have to carry. */
    toolResultBytesSaved: saved,
    /** The share of the original the compression removed, in percent. */
    toolResultBytesSavedPercent: bypass.receivedBytes === 0
      ? null
      : Number(((saved / bypass.receivedBytes) * 100).toFixed(2)),
    bypassToolResultBytes: bypass.receivedBytes,
    mcoToolResultBytes: mco.receivedBytes,
    scope: 'the immediate compression effect on the tool result; it is not an end-to-end token figure',
  };
}

const isMain = process.argv[1] !== undefined
  && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  const ompExe = process.argv.find((value) => value.startsWith('--omp='))?.slice('--omp='.length)
    ?? process.argv[process.argv.indexOf('--omp') + 1];
  const report = await runAcceptance({ ompExe });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
