#!/usr/bin/env node
/**
 * TK-14 / R14 — the **autonomous A/B harness** of the coding-agent benchmark.
 *
 * ## What this harness is for
 *
 * The R13 experiment measured a **controlled replay**: the context was
 * prepared in advance and the agent was replaced by a fixed request. That
 * measurement says something about the **compression**; it says nothing
 * about an **autonomous coding agent**, which reads files, calls tools,
 * retries, thinks in circles and compresses its context on its own.
 *
 * This harness runs the **real** OMP host as an **autonomous agent**:
 *
 * | arm | host | MCO |
 * | --- | --- | --- |
 * | **A** | the qualified `omp.exe` | **no** — the host runs without the extension |
 * | **B** | the same host, the same binary | **yes** — the laboratory extension is loaded |
 *
 * Both arms get the **same** model route, the **same** prompt, the **same**
 * repository snapshot, the **same** permissions, the **same** limits, a
 * **fresh** agent session and a **separate** workspace. The **only**
 * differences are the extension and the one tool it adds — and both are
 * written into the artefact.
 *
 * ## The rules this harness never breaks
 *
 * **The tool choice is never prescribed.** The task says *what* has to be
 * achieved; the agent decides which files it reads and which tools it
 * calls. The harness passes a **tool palette** to the host, exactly as the
 * live pilot does, and it records what the agent actually called.
 *
 * **No state crosses the arms.** Each arm has its own agent home, its own
 * `LOCALAPPDATA`, its own store and its own workspace; the second arm
 * never resumes the first arm's session, and the harness **proves** the
 * isolation instead of asserting it.
 *
 * **The host's own retry and fallback behaviour is bounded per process.**
 * The host reads a `--config` overlay, and the overlay wins for this
 * process only. The global installation is never touched, and the
 * overlay's content is part of the artefact.
 *
 * **A missing figure is UNKNOWN.** The metrics live in
 * `scripts/tk14-r14-metrics.mjs`; this module only collects them.
 *
 * ## The offline mode
 *
 * The default mode drives the **real** host against a **loopback mock** as
 * the model. The mock is a **script**: it plays a fixed agent so that the
 * harness itself is deterministic. A scripted agent proves the **wiring**
 * — the snapshot, the isolation, the tool palette, the compression, the
 * metrics, the checker — and proves **nothing** about the quality of a
 * real model. The report says so where it matters.
 *
 * @module scripts/tk14-r14-autonomous
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { buildArmTrace } from './tk14-arm-trace.mjs';
import {
  PILOT_ARMS,
  extensionReport,
  modelAnswerOf,
  pilotArmArgs,
  toolResultsOf,
} from './real-model-pilot.mjs';
import {
  R14_TASK_A_FAILURES,
  R14_TASK_B_REFERENCE_PATCH,
  R14_TASK_C_REFERENCE_PATCH,
  R14_TASK_IDS,
  R14_TASKS,
  materializeTask,
  taskLimits,
  taskPrompt,
  taskSnapshot,
  checkTaskQuality,
} from './tk14-r14-task-fixtures.mjs';
import {
  balanceOf,
  behaviourMetricsOf,
  classifyPair,
  classSummaryOf,
  qualityMetricsOf,
  tokenDeltaOf,
  tokenMetricsOf,
  tokenMetricsOfProviderUsage,
  validityOf,
} from './tk14-r14-metrics.mjs';
import { reasoningDeclaration } from './tk14-model-capability.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SRC_DIR, '..');

/** The **laboratory extension** the MCO arm loads. */
export const R14_EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-pilot-lab-extension.ts');

/** The **restore tool** the laboratory extension registers. */
export const R14_RESTORE_TOOL = 'mco_restore_original';


/**
 * The codes of the harness.
 *
 * They name the findings which only the autonomous benchmark can have.
 */
export const R14_HARNESS_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R14_OMP_EXE_REQUIRED',
  HOST_DID_NOT_RUN: 'MCO_R14_HOST_DID_NOT_RUN',
  SESSION_UNREADABLE: 'MCO_R14_SESSION_UNREADABLE',
  TASK_UNKNOWN: 'MCO_R14_TASK_UNKNOWN',
  ROUTE_INVALID: 'MCO_R14_ROUTE_INVALID',
  MODEL_UNREPORTED: 'MCO_R14_MODEL_UNREPORTED',
  ISOLATION_BROKEN: 'MCO_R14_ISOLATION_BROKEN',
  LIMIT_EXCEEDED: 'MCO_R14_LIMIT_EXCEEDED',
});

/**
 * The **per-process configuration overlay** of an arm.
 *
 * The overlay is the host's own mechanism for a setting which must not
 * touch the global installation. It bounds the two behaviours which would
 * otherwise make the measurement unreproducible:
 *
 * | setting | value | why |
 * | --- | --- | --- |
 * | `retry.enabled` | `false` | the host's automatic retry would add provider requests the agent never asked for |
 * | `retry.maxRetries` | `0` | the retry budget is empty |
 * | `retry.modelFallback` | `false` | a fallback would leave the pinned route |
 *
 * The overlay is written into the arm's **own** agent home and passed with
 * `--config`; the global `~/.omp/agent/config.yml` is never read and never
 * written.
 */
export const R14_HOST_OVERLAY = Object.freeze({
  retry: Object.freeze({
    enabled: false,
    maxRetries: 0,
    modelFallback: false,
  }),
});

/**
 * The **tool palette** of the arms.
 *
 * The palette is the task's own, and it is **identical in both arms** with
 * exactly one documented exception: the MCO arm adds the **restore tool**
 * the laboratory extension registers. The exception is a part of the
 * treatment — it is what makes a compressed result recoverable — and it
 * is written into the artefact.
 *
 * @param {string} taskId the task
 * @param {string} arm the arm
 * @returns {string} the comma-separated palette
 */
export function toolPaletteOf(taskId, arm) {
  const base = R14_TASKS[taskId]?.toolPalette ?? 'bash';
  if (arm !== PILOT_ARMS.MCO) return base;
  return base.includes(R14_RESTORE_TOOL) ? base : `${base},${R14_RESTORE_TOOL}`;
}


/**
 * A **tool call message** of the mock.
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
 * The **scripted agent** of the loopback mock.
 *
 * The script is the sequence of tool calls the mock issues; after the
 * last one it answers. The script is **not** a model: it is a fixed
 * stand-in which makes the harness deterministic.
 *
 * @param {string} taskId the task
 * @returns {{ steps: object[], answer: string }}
 */
export function scriptOf(taskId) {
  if (taskId === 'tk14-r14-a-log-diagnosis') {
    return {
      steps: [
        { tool: 'bash', args: { command: 'cat test-run.log' } },
      ],
      answer: [
        'The test run reports four failures:',
        ...R14_TASK_A_FAILURES.map((failure) => `${failure.file}:${failure.line} — ${failure.message}`),
      ].join('\n'),
    };
  }
  if (taskId === 'tk14-r14-b-multi-file-bugfix') {
    const steps = [];
    for (const file of R14_TASK_B_REFERENCE_PATCH.files) {
      steps.push({ tool: 'bash', args: { command: `cat ${file.path}` } });
    }
    for (const file of R14_TASK_B_REFERENCE_PATCH.files) {
      steps.push({ tool: 'write', args: { path: file.path, content: file.content } });
    }
    steps.push({ tool: 'bash', args: { command: 'node --test' } });
    return { steps, answer: 'The defect is fixed; the whole suite passes.' };
  }
  if (taskId === 'tk14-r14-c-small-bugfix') {
    const steps = [];
    for (const file of R14_TASK_C_REFERENCE_PATCH.files) {
      steps.push({ tool: 'write', args: { path: file.path, content: file.content } });
    }
    steps.push({ tool: 'bash', args: { command: 'node --test' } });
    return { steps, answer: 'The defect is fixed; the test passes.' };
  }
  return { steps: [], answer: 'Nothing to do.' };
}

/**
 * The **answer** of the mock to a probe of the host. A probe asks the
 * model a trivial question without a tool palette; the content of the
 * answer is irrelevant for the host (it reads the status and the
 * reasoning tokens), and a short answer keeps the probe out of the
 * measured output tokens.
 */
const PROBE_ANSWER = '391';

/**
 * The **loopback mock** which plays the model.
 *
 * The mock answers in the **streamed** shape the host expects: the R4
 * acceptance proved that a buffered answer is discarded by the host as
 * an empty stop, and the host then retries — which is exactly the retry
 * behaviour the harness has to keep out of the measurement.
 *
 * The mock reports a **usage** in every answer, because a measurement
 * without a usage is a measurement without a number.
 *
 * The reported **input tokens** are derived from the **size of the
 * request** (four bytes per token). That is a synthetic tokenisation,
 * not the tokenisation of a model — and it is labelled as such in the
 * artefact. Its purpose is to exercise the whole metric chain: a
 * smaller context must produce a smaller reported usage, and the delta
 * between the two arms must be computed from the provider's own figures.
 * A mock which reported a **fixed** number would make every delta zero
 * and would prove nothing about the measurement.
 *
 * @param {object} options
 * @param {string} options.taskId the task
 * @param {number|null} [options.promptTokens] a fixed input token count
 *   instead of the size-derived one
 * @param {number} [options.completionTokens] the reported output tokens
 * @param {number} [options.cachedTokens] the reported cache-read tokens
 * @param {number} [options.bytesPerToken] the synthetic tokenisation
 * @returns {Promise<object>} the mock
 */
export async function startR14Mock({
  taskId, promptTokens = null, completionTokens = 40, cachedTokens = 0, bytesPerToken = 4,
} = {}) {
  const script = scriptOf(taskId);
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
      if (size > 4 * 1024 * 1024) overflow = true;
      else buffers.push(chunk);
    });
    req.on('end', () => {
      if (overflow) { res.writeHead(413); res.end('too large'); return; }
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(buffers).toString('utf8'));
      } catch {
        res.writeHead(400); res.end('bad request'); return;
      }
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const toolResults = messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult');
      const step = toolResults.length;
      // A request **without** a tool palette is a **probe** of the host,
      // not an agent turn: OMP learns whether the model accepts a
      // reasoning effort by asking it a trivial question without tools.
      // The probe is answered with a plain text and it does not advance
      // the script — otherwise the arm would measure a different
      // conversation than the one the pair is about.
      const probe = !Array.isArray(body?.tools) || body.tools.length === 0;
      const message = probe
        ? { role: 'assistant', content: PROBE_ANSWER }
        : step < script.steps.length
          ? toolCallMessage(
            `call_mco_r14_${step}_${String(script.steps[step].tool)}`,
            script.steps[step].tool,
            script.steps[step].args,
          )
          : { role: 'assistant', content: script.answer };
      const raw = Buffer.concat(buffers).toString('utf8');
      captures.push({ raw, body, bytes: Buffer.byteLength(raw, 'utf8'), usage: null });
      // The **reported** input tokens follow the **size of the request**.
      // The provider's own `total_tokens` includes the cache, so the
      // mock reports it the same way.
      const derived = Math.max(1, Math.ceil(Buffer.byteLength(raw, 'utf8') / bytesPerToken));
      const reportedPrompt = typeof promptTokens === 'number' ? promptTokens : derived;
      const usage = {
        prompt_tokens: reportedPrompt,
        completion_tokens: completionTokens,
        total_tokens: reportedPrompt + completionTokens,
        ...(cachedTokens > 0
          ? { prompt_tokens_details: { cached_tokens: cachedTokens }, cache_read_input_tokens: cachedTokens }
          : {}),
      };
      // The **usage** of this request is recorded on the capture: the
      // wire is the only place which also carries the usage of the
      // requests the host discarded (its compaction requests).
      const capture = captures[captures.length - 1];
      if (capture !== undefined) capture.usage = usage;
      try {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ' + JSON.stringify({
          id: 'chatcmpl-mco-r14',
          object: 'chat.completion.chunk',
          created: 0,
          model: body?.model ?? 'fixture',
          choices: [{ index: 0, delta: message, finish_reason: null }],
        }) + '\n\n');
        res.write('data: ' + JSON.stringify({
          id: 'chatcmpl-mco-r14',
          object: 'chat.completion.chunk',
          created: 0,
          model: body?.model ?? 'fixture',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage,
        }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
      } catch {
        // The host may already be gone.
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    captures,
    script,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **isolated environment** of an arm.
 *
 * The arm gets its own agent home, its own store and its own
 * `LOCALAPPDATA`: the productive per-user store is unreachable from it.
 *
 * @param {string} agentDir the agent home
 * @param {string} storeDirectory the store
 * @param {string} localAppData the isolated `LOCALAPPDATA`
 * @returns {object} the environment
 */
function isolatedEnvironment(agentDir, storeDirectory, localAppData) {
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
 * The **session files** of an agent home.
 *
 * @param {string} agentDir the agent home
 * @returns {Promise<readonly string[]>} the raw session files
 */
export async function sessionFilesOf(agentDir) {
  const files = [];
  const walk = async (dir) => {
    let entries = [];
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
  for (const file of files.sort()) {
    contents.push(await readFile(file, 'utf8').catch(() => ''));
  }
  return contents;
}

/**
 * The **session id** of a set of session files.
 *
 * @param {readonly string[]} sessionFiles the raw session files
 * @returns {string|null}
 */
export function sessionIdOf(sessionFiles) {
  for (const content of sessionFiles ?? []) {
    for (const line of String(content).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry = null;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type === 'session' && typeof entry.id === 'string') return entry.id;
    }
  }
  return null;
}

/**
 * The **route** the host actually used.
 *
 * The host records a `model_change` entry when it resolves the model.
 * The entry names the model it resolved and whether the resolution was a
 * **fallback** — and a fallback is a route drift, which invalidates the
 * measurement.
 *
 * @param {readonly string[]} sessionFiles the raw session files
 * @param {string} requestedModel the model the harness asked for
 * @returns {object} the route
 */
export function routeOf(sessionFiles, requestedModel) {
  let resolved = null;
  let fallback = null;
  let version = null;
  for (const content of sessionFiles ?? []) {
    for (const line of String(content).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry = null;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'model_change') continue;
      if (typeof entry.model === 'string') resolved = entry.model;
      if (typeof entry.resolvedModelIsFallback === 'boolean') fallback = entry.resolvedModelIsFallback;
      if (typeof entry?.runtime?.version === 'string') version = entry.runtime.version;
    }
  }
  const valid = resolved !== null
    && resolved === requestedModel
    && fallback === false;
  return {
    requestedModel,
    resolvedModel: resolved,
    resolvedModelIsFallback: fallback,
    hostVersion: version,
    valid,
    code: valid ? null : R14_HARNESS_CODES.ROUTE_INVALID,
    note: 'the resolved model must be the requested one and must not be a fallback',
  };
}

/**
 * The **isolation** of two arms.
 *
 * The check is not a promise — it is a **fact** read from the two
 * sessions: two different session ids, two different agent homes, and no
 * tool call of one arm in the session of the other.
 *
 * @param {object} armA the record of the arm without MCO
 * @param {object} armB the record of the arm with MCO
 * @returns {object} the isolation
 */
export function isolationOf(armA, armB) {
  // The **call ids** come from the record, not from the session files:
  // the files are removed when the arm ends, and the isolation check
  // must still be able to prove that no call crossed the arms.
  const callsA = new Set(armA?.toolCallIds ?? []);
  const callsB = new Set(armB?.toolCallIds ?? []);
  const shared = [...callsA].filter((id) => callsB.has(id));
  const idA = armA?.sessionId ?? null;
  const idB = armB?.sessionId ?? null;
  const problems = [];
  if (idA === null || idB === null) problems.push('the session id of an arm is unknown');
  else if (idA === idB) problems.push('both arms share one session id');
  if (armA?.agentDir === armB?.agentDir) problems.push('both arms share one agent home');
  if (armA?.workspaceDir === armB?.workspaceDir) problems.push('both arms share one workspace');
  if (shared.length > 0) problems.push(`${shared.length} tool call(s) appear in both arms`);
  return {
    isolated: problems.length === 0,
    problems,
    sessionIdA: idA,
    sessionIdB: idB,
    sharedToolCalls: shared.length,
    code: problems.length === 0 ? null : R14_HARNESS_CODES.ISOLATION_BROKEN,
    note: 'the isolation is read from the two sessions, not asserted',
  };
}

/**
 * The **compaction prompt** of the host.
 *
 * When the context grows too large, the host asks the model for a
 * **handoff document** and continues with it. That request is a real
 * provider request — it costs tokens and it is sent — but it leaves **no**
 * assistant message in the session: a transcript-derived count of the
 * provider's requests therefore **undercounts** it.
 *
 * The marker is the host's own text, not the agent's content, and only
 * the **count** of the requests which carry it is published.
 */
export const R14_COMPACTION_MARKER = 'Write a handoff document for another instance of yourself';

/**
 * The **host compactions** of a set of captured requests.
 *
 * @param {object[]} captures the captured requests
 * @returns {number} the number of compaction requests
 */
export function hostCompactionsOf(captures) {
  let count = 0;
  for (const capture of captures ?? []) {
    const messages = capture?.body?.messages ?? [];
    const carries = messages.some((message) => {
      const content = message?.content;
      const text = typeof content === 'string'
        ? content
        : (Array.isArray(content)
          ? content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('')
          : '');
      return text.includes(R14_COMPACTION_MARKER);
    });
    if (carries) count += 1;
  }
  return count;
}

/**
 * Runs **one arm** against the real host.
 *
 * @param {object} options
 * @returns {Promise<object>} the record of the arm
 */
export async function runArm({
  ompExe, taskId, arm, mock, root, keep = false,
} = {}) {
  const task = R14_TASKS[taskId];
  if (task === undefined) {
    return {
      arm,
      taskId,
      started: false,
      code: R14_HARNESS_CODES.TASK_UNKNOWN,
      detail: { reason: 'the task is unknown', taskId },
    };
  }
  const limits = taskLimits(taskId);
  const temp = await mkdtemp(path.join(root, `r14-${arm}-`));
  const agentDir = path.join(temp, 'agent');
  const workspaceDir = path.join(temp, 'workspace');
  const storeDir = path.join(temp, 'store');
  const localAppData = path.join(temp, 'appdata');
  await mkdir(agentDir, { recursive: true });
  await mkdir(storeDir, { recursive: true });
  await mkdir(localAppData, { recursive: true });
  await materializeTask(taskId, workspaceDir);

  const baseUrl = `http://127.0.0.1:${mock.port}/v1`;
  assertLoopbackUrl(baseUrl);
  const modelId = `r14-${arm}`;
  const requestedModel = `mco-r14/${modelId}`;
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-r14:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: ' + modelId + '\n        name: TK-14 R14 Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 4096\n'
    + reasoningDeclaration(requestedModel), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');
  // The **per-process overlay**. It is written into the arm's own agent
  // home and passed with `--config`; the global installation is never
  // read and never written.
  const overlayPath = path.join(temp, 'overlay.yml');
  await writeFile(overlayPath, `${JSON.stringify(R14_HOST_OVERLAY, null, 2)}\n`, 'utf8');

  const args = pilotArmArgs({
    arm,
    model: requestedModel,
    task: taskPrompt(taskId),
    extensionPath: arm === PILOT_ARMS.MCO ? R14_EXTENSION : undefined,
    tools: toolPaletteOf(taskId, arm),
    maxTimeSeconds: Math.ceil(limits.maxWallClockMs / 1000),
    configPath: overlayPath,
  });

  // The **request bytes** of this arm: the mock counts the requests it
  // served, so the arm's own requests can be told apart from the other
  // arm's.
  const capturesBefore = Array.isArray(mock?.captures) ? mock.captures.length : 0;
  const startedAt = Date.now();
  const child = spawn(ompExe, args, {
    cwd: workspaceDir,
    env: isolatedEnvironment(agentDir, storeDir, localAppData),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdioBytes = 0;
  let hostOutput = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      stdioBytes += chunk.length;
      if (hostOutput.length < 8192) hostOutput += chunk.toString('utf8').slice(0, 8192);
      if (stdioBytes > limits.maxOutputBytes) child.kill();
    });
  }
  // The **backstop**: the host's own `--max-time` ends the arm; this
  // timer only makes sure a hung child cannot hold the run.
  const timer = setTimeout(() => child.kill(), limits.maxWallClockMs + 30_000);
  const exitCode = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
  clearTimeout(timer);
  const latencyMs = Date.now() - startedAt;

  const sessionFiles = await sessionFilesOf(agentDir);
  const sessionId = sessionIdOf(sessionFiles);
  const route = routeOf(sessionFiles, requestedModel);
  const report = arm === PILOT_ARMS.MCO ? await extensionReport(agentDir) : null;
  const trace = buildArmTrace({ arm, sessionFiles, extensionReport: report, task: { name: taskId } });
  const answer = modelAnswerOf(sessionFiles);
  const quality = await checkTaskQuality(taskId, { answer, workspaceDir });
  const tokens = tokenMetricsOf(trace.turns);
  // The **requests this arm** made, and their size. The size is the
  // wire evidence of the context the arm actually sent; the token
  // figure above is derived from it by the mock.
  const ownCaptures = Array.isArray(mock?.captures)
    ? mock.captures.slice(capturesBefore)
    : [];
  const requestBytes = ownCaptures.map((capture) => capture.bytes ?? null);
  // The **wire-observed** numbers of this arm: how many requests the
  // model actually received, and how many of them were the host's own
  // compaction requests. The transcript cannot see the compaction
  // requests, so the two counts differ — and the report says so.
  const observed = {
    providerRequests: ownCaptures.length,
    hostCompactions: hostCompactionsOf(ownCaptures),
    requestBytes: requestBytes.map((value) => value ?? 0),
  };
  const behaviour = behaviourMetricsOf({ trace, sessionFiles, latencyMs, observed });
  // The **tokens on the wire**: the usage the provider reported for
  // **every** request of this arm, including the ones the host
  // discarded. The transcript does not carry those, so the
  // transcript-derived total is the smaller one.
  const tokensObserved = tokenMetricsOfProviderUsage(
    ownCaptures.map((capture) => capture.usage).filter((usage) => usage !== null && usage !== undefined),
  );
  const qualityMetrics = qualityMetricsOf({ quality, behaviour, limits });

  const record = {
    arm,
    taskId,
    started: true,
    hostRan: exitCode === 0,
    exitCode,
    sessionReadable: sessionFiles.length > 0,
    sessionId,
    agentDir,
    workspaceDir,
    storeDir,
    route,
    routeValid: route.valid,
    tokens,
    tokensObserved,
    behaviour,
    quality: qualityMetrics,
    trace: {
      calls: trace.calls.length,
      turns: trace.turns.length,
      hook: trace.hook,
      restore: trace.restore,
      compaction: trace.compaction,
      coverage: trace.coverage,
    },
    toolPalette: toolPaletteOf(taskId, arm),
    overlay: R14_HOST_OVERLAY,
    hostOutputBytes: stdioBytes,
    hostOutput: hostOutput.slice(0, 4096),
    sessionFiles,
    toolCallIds: toolResultsOf(sessionFiles).map((call) => call.id).filter(Boolean),
    answer,
    requestBytes,
    requestBytesTotal: requestBytes.reduce((sum, value) => sum + (typeof value === 'number' ? value : 0), 0),
    observed,
  };
  record.validity = validityOf(record);
  // The **paths** stay in the record even when the directories are
  // removed: the isolation check compares the two arms' paths, and a
  // record which forgot them would compare `null` with `null` and
  // report a false isolation.
  if (keep === false) {
    await rm(temp, { recursive: true, force: true }).catch(() => {});
    record.sessionFiles = [];
  }
  record.temp = keep ? temp : null;
  return record;
}

/**
 * Runs **one A/B pair** of a task.
 *
 * The two arms run one after the other, each in its own workspace, with
 * its own session. The order is recorded, because it is a confound — the
 * second arm can profit from a prefix the first arm warmed.
 *
 * @param {object} options
 * @returns {Promise<object>} the pair
 */
export async function runPair({
  ompExe, taskId, mock, root, order = [PILOT_ARMS.BYPASS, PILOT_ARMS.MCO], keep = false,
} = {}) {
  const arms = {};
  const sequence = [];
  for (const arm of order) {
    const record = await runArm({ ompExe, taskId, arm, mock, root, keep });
    arms[arm] = record;
    sequence.push({ arm, started: record.started === true, exitCode: record.exitCode ?? null });
  }
  const armA = arms[PILOT_ARMS.BYPASS] ?? null;
  const armB = arms[PILOT_ARMS.MCO] ?? null;
  const classification = classifyPair({ armA, armB });
  const delta = tokenDeltaOf({ armA, armB, classification });
  const isolation = isolationOf(armA, armB);
  return {
    taskId,
    task: {
      title: R14_TASKS[taskId]?.title ?? null,
      difficulty: R14_TASKS[taskId]?.difficulty ?? null,
      toolPalette: R14_TASKS[taskId]?.toolPalette ?? null,
      limits: taskLimits(taskId),
    },
    order: [...order],
    sequence,
    armA,
    armB,
    classification,
    delta,
    isolation,
    snapshot: taskSnapshot(taskId),
  };
}

/**
 * The **offline acceptance** of the whole benchmark.
 *
 * Every task runs as an A/B pair against the real host and the loopback
 * mock. The acceptance answers the questions the infrastructure has to
 * answer before a live run:
 *
 * | # | question |
 * | --- | --- |
 * | 1 | do both arms start from the **same** snapshot? |
 * | 2 | do both arms stay **isolated**? |
 * | 3 | does the MCO arm **compress** while the other arm does not? |
 * | 4 | are the **metrics** produced, with UNKNOWN where a figure is missing? |
 * | 5 | does the **quality checker** separate a solved task from an unsolved one? |
 * | 6 | does the run stay **inside** its limits? |
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string[]} [options.tasks] the tasks to run
 * @param {string} [options.root] the parent directory of the arm directories
 * @returns {Promise<object>} the report
 */
export async function runOfflineAcceptance({ ompExe, tasks = R14_TASK_IDS, root = null } = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: R14_HARNESS_CODES.OMP_EXE_REQUIRED,
      pairs: [],
      note: 'the acceptance needs the absolute path of the qualified host',
    };
  }
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r14-'));
  const pairs = [];
  try {
    for (const taskId of tasks) {
      const mock = await startR14Mock({ taskId });
      try {
        pairs.push(await runPair({ ompExe, taskId, mock, root: parent }));
      } finally {
        await mock.close();
      }
    }
  } finally {
    if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});
  }
  const summary = classSummaryOf(pairs);
  const balance = balanceOf(pairs);
  const isolations = pairs.map((pair) => pair.isolation);
  const ok = pairs.length > 0
    && isolations.every((isolation) => isolation.isolated === true)
    && pairs.every((pair) => pair.armA?.started === true && pair.armB?.started === true);
  return {
    ok,
    code: ok ? null : R14_HARNESS_CODES.HOST_DID_NOT_RUN,
    tasks: [...tasks],
    pairs,
    summary,
    balance,
    isolation: {
      everyPairIsolated: isolations.every((isolation) => isolation.isolated === true),
      pairs: isolations,
    },
    note: 'the model is a scripted loopback mock: this proves the wiring, not the quality of a real model',
  };
}

/**
 * The **CLI** of the harness.
 *
 * The default mode is the **offline** acceptance: it contacts nothing
 * outside `127.0.0.1`. A live mode is **not** offered here — the live
 * evaluation needs its own E3 release and its own entry point, and this
 * module must not be the place where an accidental provider call can
 * happen.
 *
 * @param {string[]} argv the command line
 * @returns {Promise<object>}
 */
export async function runCli(argv = []) {
  let ompExe = null;
  let tasks = [...R14_TASK_IDS];
  const index = argv.indexOf('--omp');
  if (index !== -1) ompExe = argv[index + 1] ?? null;
  const taskIndex = argv.indexOf('--tasks');
  if (taskIndex !== -1) {
    const raw = argv[taskIndex + 1] ?? '';
    tasks = raw.split(',').map((value) => value.trim()).filter((value) => value.length > 0);
  }
  if (ompExe === null) {
    return {
      ok: false,
      code: R14_HARNESS_CODES.OMP_EXE_REQUIRED,
      note: 'usage: node scripts/tk14-r14-autonomous.mjs --omp <absolute path to the qualified omp>',
    };
  }
  const report = await runOfflineAcceptance({ ompExe, tasks });
  const out = path.join(ROOT, 'artifacts/tk14-r14/offline-acceptance.json');
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = await runCli(process.argv.slice(2));
  const summary = {
    ok: report.ok,
    code: report.code ?? null,
    pairs: report.pairs?.length ?? 0,
    classes: report.summary?.counts ?? null,
    balance: report.balance?.totals ?? null,
    isolated: report.isolation?.everyPairIsolated ?? null,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
