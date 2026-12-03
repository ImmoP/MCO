#!/usr/bin/env node
/**
 * TK-14 / R4 — the **native offline acceptance** of the live task wiring.
 *
 * ## What this script proves
 *
 * The R3 log task was already proven against the real host
 * (`scripts/tk14-r3-offline-acceptance.mjs`): the compression works, and
 * the restore is byte-exact. What was **missing** was the **wiring** into
 * the live pilot — the pilot built its tasks exclusively from
 * `syntheticTask(index)`, so a live run with `--tasks 1` still measured
 * `add100.ts`, the task which measures the detour
 * (`docs/development/tk14-r3-live-run-plan.md` §5.1).
 *
 * This script proves that the wiring works, against the **real OMP host**
 * and with a **loopback mock** as the model:
 *
 * | # | what is proven | how |
 * | --- | --- | --- |
 * | 1 | the task selector really loads the **R3 log task** | the pilot's own task factory is called with the set's name |
 * | 2 | both arms get **identical** starting data | the same task bytes are written into both arm workspaces and compared byte for byte |
 * | 3 | arm A reads the **uncompressed** log output | the bypass arm's tool result carries the original bytes |
 * | 4 | arm B **compresses** the same output | the mco arm's tool result carries the log summary and is smaller |
 * | 5 | the **reference** is valid and the original is **restorable** | the store holds the original, the reference resolves, the restore returns it byte for byte |
 * | 6 | the validity **gate** detects a missing compression | the gate is fed a diagnosis with `compressionApplied: 0` and must refuse it |
 * | 7 | the **model answer's quality** is checked **independently** | the answer check is fed a wrong answer and a right answer, and it separates them |
 * | 8 | a normal **dry run** makes no external provider call | the pilot's dry run is run and reports `providerCalls: 0` |
 *
 * ## Why the host is driven, and not a mock of it
 *
 * The questions are about the **product's** behaviour: does the hook see
 * the tool result, does MCO compress it, does the agent receive the
 * compressed bytes, and does the host resolve the reference. A mock of the
 * adapter would prove the adapter's own logic and nothing about the
 * wiring. The host is therefore the **real** `omp.exe`, and the **model**
 * is a loopback mock on `127.0.0.1`: no provider, no credentials, no
 * network.
 *
 * ## The rule this script never breaks
 *
 * **No new compression strategy.** The log is carried by the existing
 * `log` compressor of set A. **No compressed content is injected into the
 * model request** — the payload reaches the model only through the host's
 * own bash tool, which is what the live pilot does.
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { buildTestLog } from './build-tk14-r3-tasks.mjs';
import {
  TASK_SETS,
  TASK_SET_TK14_R3_LOG,
  TK14_R3_FAILURES,
  tk14R3LogTask,
} from './tk14-r4-task-set.mjs';
import {
  compareRoundTripBytes,
  compareToolResultBytes,
} from '../packages/mco-adapter-omp/src/tk14-tool-result-bytes.js';
import {
  PILOT_ARMS,
  PILOT_CODES,
  checkCompressionGate,
  dryRun,
  qualityChecks,
  pilotArmArgs,
  resolveTaskSet,
  tasksOfPair,
  toolResultsOf,
} from './real-model-pilot.mjs';
import { reasoningDeclaration } from './tk14-model-capability.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-pilot-lab-extension.ts');
const RESTORE_TOOL_NAME = 'mco_restore_original';
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/;
/**
 * The **host's context-shaking marker**.
 *
 * A result which carries it was compressed (or not) and then **shaken**
 * away by the host. The acceptance names it, because a shaken result
 * cannot be the evidence for anything.
 */
const SHAKE_MARKER = '[shaken ';
const MAX_CHILD_MS = 120_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;

/** The stable, content-free diagnostics of this acceptance. */
export const ACCEPTANCE_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R4_OMP_EXE_REQUIRED',
  RUN_ERROR: 'MCO_R4_RUN_ERROR',
  HOST_DID_NOT_RUN: 'MCO_R4_HOST_DID_NOT_RUN',
  TASK_NOT_LOADED: 'MCO_R4_TASK_NOT_LOADED',
  ARMS_DIFFER: 'MCO_R4_ARMS_DIFFER',
  NOT_COMPRESSED: 'MCO_R4_NOT_COMPRESSED',
  INFORMATION_LOST: 'MCO_R4_INFORMATION_LOST',
  NO_REFERENCE: 'MCO_R4_NO_REFERENCE',
  STORE_EMPTY: 'MCO_R4_STORE_EMPTY',
  RESTORE_NOT_OBSERVED: 'MCO_R4_RESTORE_NOT_OBSERVED',
  RESTORE_MISMATCH: 'MCO_R4_RESTORE_MISMATCH',
  GATE_DID_NOT_FIRE: 'MCO_R4_GATE_DID_NOT_FIRE',
  ANSWER_CHECK_BLIND: 'MCO_R4_ANSWER_CHECK_BLIND',
  PROVIDER_CALLED: 'MCO_R4_PROVIDER_CALLED',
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

/**
 * The **answer** the mock model gives.
 *
 * The mock answers like a model which read the log: it names the four
 * failures with their locations and their messages. The answer is the
 * mock's own text, and it is what the **task success** check reads.
 */
function answerText() {
  return [
    'The test run has four failing cases:',
    ...TK14_R3_FAILURES.map((failure) => `${failure.file}:${failure.line} — ${failure.message}`),
  ].join('\n');
}

function finishMessage() {
  return { role: 'assistant', content: answerText() };
}

function toolText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

function reply(res, body, message) {
  const chunks = [];
  const push = (delta, finished) => {
    chunks.push({
      id: 'chatcmpl-tk14-r4',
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
 * The mock plays the **model**: it asks for the bash tool once, and it
 * answers with the four failures. It never executes a tool itself — the
 * host does that, and the **host** is what is being proven.
 *
 * @param {object} options
 * @param {boolean} [options.restore] whether the arm restores afterwards
 * @returns {Promise<object>}
 */
export async function startMock({ restore = false } = {}) {
  const captures = [];
  const bashId = 'call_mco_r4_bash_0001';
  const restoreId = 'call_mco_r4_restore_0001';
  let restored = false;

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
        if (tools.length === 0) {
          message = toolCallMessage(bashId, 'bash', { command: 'cat test-run.log' });
        } else if (!restore) {
          message = finishMessage();
        } else {
          const text = tools.map((tool) => toolText(tool)).join('\n');
          const refs = text.match(REF_PATTERN);
          if (refs === null || restored) {
            message = finishMessage();
          } else {
            restored = true;
            message = toolCallMessage(restoreId, RESTORE_TOOL_NAME, { reference: refs[0] });
          }
        }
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
    bashId,
    restoreId,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **isolated environment** of an arm.
 *
 * The arm gets its own agent home, its own store and its own
 * `LOCALAPPDATA`: the productive per-user store is unreachable from it.
 *
 * @param {string} agentDir
 * @param {string} storeDirectory
 * @param {string} localAppData
 * @param {object} extra
 * @returns {object}
 */
function safeEnv(agentDir, storeDirectory, localAppData, extra) {
  const env = {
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
  for (const [key, value] of Object.entries(extra ?? {})) {
    env[key] = value;
  }
  return env;
}

/**
 * Runs **one arm** against the real host.
 *
 * The arm's argument vector is the **pilot's own** — `pilotArmArgs` — so
 * the acceptance drives exactly what the live run drives, and the only
 * difference between the arms is the extension.
 *
 * @param {object} options
 * @returns {Promise<object>} the observations of the arm
 */
export async function runArm({
  ompExe, temp, project, armName, arm, mock, script, storeDirectory, localAppData, env: extra,
  restore = false,
}) {
  const agentDir = path.join(temp, 'agent-' + armName);
  await mkdir(agentDir, { recursive: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  const modelId = `fixture-${armName.replace(/[^a-z0-9]+/gi, '-')}`;
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk14:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: ' + modelId + '\n        name: TK-14 R4 Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 4096\n'
    + reasoningDeclaration('mco-tk14/' + modelId), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  // The argument vector is the **pilot's own** (`pilotArmArgs`), so the
  // acceptance drives exactly what the live run drives: the **bypass**
  // arm loads **no** extension, and only the **mco** arm loads the
  // laboratory one. The A/B switch is therefore the pilot's, not a
  // second one written here.
  //
  // The **tool palette** is the pilot's: the measured arms get `bash`
  // alone — identical in both arms, which is what the live-run plan
  // demands of an A/B comparison. The **restore** arm is the pilot's
  // separate restore check: it names the restore tool, because the host
  // builds its tool registry before the first session event and a tool
  // which is registered later cannot be selected by name.
  const args = pilotArmArgs({
    arm,
    model: 'mco-tk14/' + modelId,
    task: script ?? 'Run the fixture command once with the bash tool and finish.',
    extensionPath: arm === PILOT_ARMS.MCO ? EXTENSION : undefined,
    tools: restore ? `bash,${RESTORE_TOOL_NAME}` : 'bash',
  });

  const child = spawn(ompExe, args, {
    cwd: project,
    env: safeEnv(agentDir, storeDirectory, localAppData, extra),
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
 * The **stored originals** of a store directory.
 *
 * @param {string} storeDirectory
 * @returns {Promise<readonly { contentId: string, text: string }[]>}
 */
export async function storedOriginals(storeDirectory) {
  let entries;
  try {
    entries = await readdir(storeDirectory, { withFileTypes: true });
  } catch {
    return [];
  }
  const originals = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!entry.name.endsWith('.json')) continue;
    const raw = await readFile(path.join(storeDirectory, entry.name), 'utf8').catch(() => '');
    try {
      const envelope = JSON.parse(raw);
      if (typeof envelope?.content !== 'string' || envelope?.kind !== 'tool-result') continue;
      // The store's **file** backend keeps the original **encoded**; the
      // envelope's `format` says how. A reader which compares the encoded
      // form with the payload compares two different things.
      const content = envelope.format === 'bytes'
        ? Buffer.from(envelope.content, 'base64').toString('utf8')
        : envelope.content;
      originals.push({ contentId: envelope.contentId, text: content });
    } catch {
      // Not an original.
    }
  }
  return originals;
}

/**
 * The **acceptance** of one arm.
 *
 * The checks are **independent of the model's prose**: every one of them
 * reads the bytes — the transcript, the store, the tool result the host
 * produced.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function acceptArm({
  armName, arm, task, payload, restore = false, storeDirectory, sessionFiles,
}) {
  const checks = [];
  const toolResults = toolResultsOf(sessionFiles);
  const bashResults = toolResults.filter((call) => call.tool === 'bash');
  const restoreResults = toolResults.filter((call) => call.tool === RESTORE_TOOL_NAME);

  if (toolResults.length === 0) {
    checks.push({
      id: 'host-ran-the-tool',
      ok: false,
      code: ACCEPTANCE_CODES.HOST_DID_NOT_RUN,
      note: 'the host recorded no tool result at all',
    });
    return { armName, checks, ok: false };
  }
  checks.push({
    id: 'host-ran-the-tool',
    ok: bashResults.length > 0,
    code: bashResults.length > 0 ? null : ACCEPTANCE_CODES.HOST_DID_NOT_RUN,
    note: `the host produced ${bashResults.length} bash result(s)`,
  });

  /**
   * The **result the agent was given**. It is the **first** bash result
   * which the host did not shake away: a shaken result is the host's own
   * context management, and it says nothing about what MCO did.
   */
  const shaken = bashResults.filter((call) => call.text.includes(SHAKE_MARKER));
  const received = (bashResults.find((call) => !call.text.includes(SHAKE_MARKER))
    ?? bashResults[0])?.text ?? '';
  const stored = await storedOriginals(storeDirectory);
  checks.push({
    id: 'the-host-did-not-shake-the-result-away',
    ok: shaken.length === 0,
    code: shaken.length === 0 ? null : ACCEPTANCE_CODES.HOST_DID_NOT_RUN,
    note: shaken.length === 0
      ? 'the host kept the tool result in the session'
      : `the host shook ${shaken.length} result(s) away: the result cannot be the evidence`,
  });

  const compressed = received.includes('[mco-log-summary:v1');
  checks.push({
    id: arm === PILOT_ARMS.MCO
      ? 'mco-compressed-the-log-output'
      : 'the-bypass-arm-read-the-uncompressed-log',
    ok: arm === PILOT_ARMS.MCO ? compressed : !compressed,
    code: (arm === PILOT_ARMS.MCO ? compressed : !compressed)
      ? null
      : ACCEPTANCE_CODES.NOT_COMPRESSED,
    note: arm === PILOT_ARMS.MCO
      ? (compressed
        ? `the agent received ${Buffer.byteLength(received)} bytes instead of ${Buffer.byteLength(payload)}`
        : 'the agent received the original')
      : (compressed
        ? 'the bypass arm received a compressed payload: the arms are not comparable'
        : `the agent received the original ${Buffer.byteLength(received)} bytes`),
  });

  const quality = qualityChecks({ sessionFiles, task, arm });
  checks.push({
    id: 'the-information-survived',
    ok: quality.compressionSufficiency.status === 'sufficient'
      || quality.compressionSufficiency.status === 'not_applicable',
    code: quality.compressionSufficiency.status === 'sufficient'
      || quality.compressionSufficiency.status === 'not_applicable'
      ? null
      : (quality.compressionSufficiency.status === 'not_compressed'
        ? ACCEPTANCE_CODES.NOT_COMPRESSED
        : ACCEPTANCE_CODES.INFORMATION_LOST),
    note: quality.compressionSufficiency.reason,
  });
  // The **task success** check, read from the **model's own answer** in
  // the arm's real transcript. It is independent of the check above: a
  // compression which kept everything and a model which answered wrong
  // are two different findings.
  checks.push({
    id: 'the-model-identified-every-failure',
    ok: quality.taskSuccess.status === 'solved',
    code: quality.taskSuccess.status === 'solved' ? null : ACCEPTANCE_CODES.ANSWER_CHECK_BLIND,
    note: quality.taskSuccess.reason,
  });

  if (!restore) {
    // The **persist check** belongs to the **mco** arm: the bypass arm
    // loads no extension, so it persists nothing — and an empty store
    // there is the proof that the A/B switch really is a switch.
    checks.push({
      id: arm === PILOT_ARMS.MCO
        ? 'the-original-was-persisted-before-the-compression'
        : 'the-bypass-arm-persisted-nothing',
      ok: arm === PILOT_ARMS.MCO ? stored.length > 0 : stored.length === 0,
      code: (arm === PILOT_ARMS.MCO ? stored.length > 0 : stored.length === 0)
        ? null
        : ACCEPTANCE_CODES.STORE_EMPTY,
      note: `the store holds ${stored.length} original(s)`,
    });
    checks.push({
      id: 'the-agent-did-not-read-the-original-again',
      ok: bashResults.length === 1,
      code: bashResults.length === 1 ? null : ACCEPTANCE_CODES.INFORMATION_LOST,
      note: `the agent made ${bashResults.length} bash call(s): the compressed result was sufficient`,
    });
    return { armName, checks, received, ok: checks.every((check) => check.ok) };
  }

  // ---- The restore ----
  checks.push({
    id: 'the-original-was-persisted',
    ok: stored.length > 0,
    code: stored.length > 0 ? null : ACCEPTANCE_CODES.STORE_EMPTY,
    note: `the store holds ${stored.length} original(s)`,
  });
  const reference = received.match(REF_PATTERN);
  checks.push({
    id: 'a-reference-was-published',
    ok: reference !== null,
    code: reference === null ? ACCEPTANCE_CODES.NO_REFERENCE : null,
    note: reference === null ? 'the compressed payload names no reference' : 'the compressed payload names a reference',
  });
  checks.push({
    id: 'the-agent-called-the-restore-tool',
    ok: restoreResults.length > 0,
    code: restoreResults.length > 0 ? null : ACCEPTANCE_CODES.RESTORE_NOT_OBSERVED,
    note: `the agent made ${restoreResults.length} restore call(s)`,
  });
  const restored = (restoreResults.find((call) => !call.text.includes(SHAKE_MARKER))
    ?? restoreResults[0])?.text ?? '';

  /**
   * The **round trip** comes first: the restore must return exactly the
   * bytes the store holds. That is the product's own promise and it has
   * no tolerance.
   *
   * The **payload** comparison comes second, and it is the one which the
   * host's wall-time notice can explain. The host appends
   * `Wall time: N.NN seconds` to a bash result whenever the command took
   * 1000 ms or longer, so whether the notice is there depends on the
   * machine's load and not on the payload. The comparison therefore
   * accepts the payload **plus** the notice as a **named** outcome — the
   * notice is never normalised away and never silently tolerated.
   */
  const persistedEntry = stored.length === 1 ? stored[0] : undefined;
  const roundTrip = compareRoundTripBytes(restored, persistedEntry?.text ?? '');
  checks.push({
    id: 'the-restore-returns-the-stored-original-byte-for-byte',
    ok: roundTrip.status === 'identical',
    code: roundTrip.status === 'identical' ? null : ACCEPTANCE_CODES.RESTORE_MISMATCH,
    note: roundTrip.reason,
  });
  const comparison = compareToolResultBytes(persistedEntry?.text ?? '', payload);
  const payloadAccepted = comparison.status === 'identical'
    || comparison.status === 'payload_plus_wall_time_notice';
  checks.push({
    id: 'the-persisted-original-is-the-payload',
    ok: payloadAccepted,
    code: payloadAccepted ? null : ACCEPTANCE_CODES.RESTORE_MISMATCH,
    note: comparison.reason,
  });
  /**
   * The **notice** is a **diagnostic**, never a failure. The host's own
   * notice is legitimate behaviour, and the arm has already passed the
   * two byte comparisons above. The check says so **explicitly**, so that
   * a run which only passed because the host decorated the result is
   * never read as a plain pass.
   */
  checks.push({
    id: 'the-host-added-no-wall-time-notice-to-the-original',
    ok: true,
    code: null,
    note: comparison.status === 'payload_plus_wall_time_notice'
      ? 'the host appended its own wall-time notice; the original carries the payload plus the notice'
      : 'the original carries the payload and nothing else',
  });
  return { armName, checks, received, ok: checks.every((check) => check.ok) };
}

/* ------------------------------------------------------------------ */
/* The checks which need no host at all.                               */
/* ------------------------------------------------------------------ */

/**
 * The **task selector** check.
 *
 * The selector must really load the **R3 log task** — and the default
 * must stay the synthetic one.
 *
 * @returns {object[]} the checks
 */
export function checkTaskSelector() {
  const checks = [];
  const resolved = resolveTaskSet(TASK_SET_TK14_R3_LOG);
  const tasks = tasksOfPair({ taskSet: resolved, count: 3 });
  const expected = tk14R3LogTask();
  checks.push({
    id: 'the-selector-loads-the-r3-log-task',
    ok: tasks.length === 1
      && tasks[0].file === expected.file
      && tasks[0].content === expected.content
      && tasks[0].prompt === expected.prompt,
    code: tasks.length === 1 && tasks[0].content === expected.content
      ? null
      : ACCEPTANCE_CODES.TASK_NOT_LOADED,
    note: `the set ${resolved} contributed ${tasks.length} task(s): ${tasks.map((task) => task.file).join(', ')}`,
  });
  checks.push({
    id: 'the-default-is-still-the-synthetic-task',
    ok: resolveTaskSet(undefined) === TASK_SETS.SYNTHETIC
      && resolveTaskSet(null) === TASK_SETS.SYNTHETIC
      && tasksOfPair({ taskSet: TASK_SETS.SYNTHETIC, count: 2 }).length === 2,
    code: resolveTaskSet(undefined) === TASK_SETS.SYNTHETIC
      ? null
      : ACCEPTANCE_CODES.TASK_NOT_LOADED,
    note: 'a run which names no set runs the historical synthetic tasks',
  });
  checks.push({
    id: 'the-log-task-is-the-r3-payload',
    ok: expected.content === buildTestLog()
      && Buffer.byteLength(expected.content) === 39325,
    code: expected.content === buildTestLog() ? null : ACCEPTANCE_CODES.TASK_NOT_LOADED,
    note: `the task carries ${Buffer.byteLength(expected.content)} bytes of the R3 test log`,
  });
  return checks;
}

/**
 * The **gate** check.
 *
 * A diagnosis with `compressionApplied: 0` must be **refused** by the
 * gate: a run which compressed nothing is not an A/B measurement of the
 * compression.
 *
 * @returns {object[]} the checks
 */
export function checkValidityGate() {
  const checks = [];
  const notApplied = checkCompressionGate({
    compressionState: 'none',
    compressionApplied: 0,
    compressionUsed: 0,
  }, PILOT_ARMS.MCO);
  checks.push({
    id: 'the-gate-refuses-a-run-which-compressed-nothing',
    ok: notApplied.ok === false && notApplied.code === PILOT_CODES.COMPRESSION_UNUSED,
    code: notApplied.ok === false ? null : ACCEPTANCE_CODES.GATE_DID_NOT_FIRE,
    note: notApplied.ok === false
      ? `the gate refused it with ${notApplied.code}`
      : 'the gate accepted a run which compressed nothing',
  });
  const appliedUnused = checkCompressionGate({
    compressionState: 'applied-unused',
    compressionApplied: 1,
    compressionUsed: 0,
  }, PILOT_ARMS.MCO);
  checks.push({
    id: 'the-gate-refuses-a-compression-which-was-never-used',
    ok: appliedUnused.ok === false && appliedUnused.code === PILOT_CODES.COMPRESSION_UNUSED,
    code: appliedUnused.ok === false ? null : ACCEPTANCE_CODES.GATE_DID_NOT_FIRE,
    note: appliedUnused.ok === false
      ? `the gate refused it with ${appliedUnused.code}`
      : 'the gate accepted a compression which was never used',
  });
  const appliedUsed = checkCompressionGate({
    compressionState: 'applied-used',
    compressionApplied: 1,
    compressionUsed: 1,
  }, PILOT_ARMS.MCO);
  checks.push({
    id: 'the-gate-accepts-an-applied-and-used-compression',
    ok: appliedUsed.ok === true,
    code: appliedUsed.ok === true ? null : ACCEPTANCE_CODES.GATE_DID_NOT_FIRE,
    note: appliedUsed.ok === true
      ? 'the gate accepted it'
      : 'the gate refused an applied and used compression',
  });
  checks.push({
    id: 'the-bypass-arm-is-not-gated',
    ok: checkCompressionGate({ compressionState: 'none' }, PILOT_ARMS.BYPASS).ok === true,
    code: null,
    note: 'the bypass arm is the reference of the comparison, not a participant in it',
  });
  return checks;
}

/**
 * The **answer check** check.
 *
 * The task success check must separate a **right** answer from a
 * **wrong** one, and it must not be satisfied by the tool output alone.
 *
 * @returns {object[]} the checks
 */
export function checkAnswerQuality() {
  const checks = [];
  const right = answerText();
  const wrong = 'The run failed; I could not determine the details.';
  const task = tk14R3LogTask();
  const rightResult = qualityChecks({
    sessionFiles: [assistantSession(right)],
    task,
    arm: PILOT_ARMS.MCO,
  }).taskSuccess;
  checks.push({
    id: 'the-answer-check-accepts-a-correct-answer',
    ok: rightResult.status === 'solved',
    code: rightResult.status === 'solved' ? null : ACCEPTANCE_CODES.ANSWER_CHECK_BLIND,
    note: rightResult.reason,
  });
  const wrongResult = qualityChecks({
    sessionFiles: [assistantSession(wrong)],
    task,
    arm: PILOT_ARMS.MCO,
  }).taskSuccess;
  checks.push({
    id: 'the-answer-check-refuses-a-wrong-answer',
    ok: wrongResult.status !== 'solved',
    code: wrongResult.status !== 'solved' ? null : ACCEPTANCE_CODES.ANSWER_CHECK_BLIND,
    note: wrongResult.reason,
  });
  const emptyResult = qualityChecks({
    sessionFiles: [assistantSession('')],
    task,
    arm: PILOT_ARMS.MCO,
  }).taskSuccess;
  checks.push({
    id: 'the-answer-check-refuses-an-empty-answer',
    ok: emptyResult.status !== 'solved',
    code: emptyResult.status !== 'solved' ? null : ACCEPTANCE_CODES.ANSWER_CHECK_BLIND,
    note: emptyResult.reason,
  });
  return checks;
}

/**
 * A **session file** which carries one assistant message.
 *
 * @param {string} text the assistant's text
 * @returns {string}
 */
function assistantSession(text) {
  return JSON.stringify({
    type: 'message',
    message: { role: 'assistant', content: [{ type: 'text', text }] },
  });
}

/**
 * The **dry run** check.
 *
 * A normal dry run must make **no** external provider call.
 *
 * @returns {Promise<object[]>} the checks
 */
export async function checkDryRun() {
  const checks = [];
  const report = await dryRun({ taskSet: TASK_SET_TK14_R3_LOG, taskCount: 1 });
  checks.push({
    id: 'the-dry-run-makes-no-provider-call',
    ok: report.providerCalls === 0 && report.mode === 'dry-run',
    code: report.providerCalls === 0 ? null : ACCEPTANCE_CODES.PROVIDER_CALLED,
    note: `the dry run reported ${report.providerCalls} provider call(s)`,
  });
  checks.push({
    id: 'the-dry-run-reports-the-log-task',
    ok: report.taskSet === TASK_SET_TK14_R3_LOG
      && report.tasks.length === 1
      && report.tasks[0].file === tk14R3LogTask().file,
    code: report.taskSet === TASK_SET_TK14_R3_LOG ? null : ACCEPTANCE_CODES.TASK_NOT_LOADED,
    note: `the dry run reported ${report.tasks.map((task) => task.file).join(', ')}`,
  });
  return checks;
}

/**
 * The **whole offline acceptance**.
 *
 * @param {object} options
 * @param {string} options.ompExe the real OMP binary
 * @returns {Promise<object>}
 */
export async function runAcceptance({ ompExe }) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: ACCEPTANCE_CODES.OMP_EXE_REQUIRED,
      checks: [],
      arms: [],
    };
  }
  const checks = [];
  // The checks which need no host come first: a wiring which is wrong
  // must be reported before a host is started at all.
  checks.push(...checkTaskSelector());
  checks.push(...checkValidityGate());
  checks.push(...checkAnswerQuality());
  checks.push(...await checkDryRun());

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r4-'));
  const project = path.join(temp, 'project');
  const localAppData = path.join(temp, 'localappdata');
  await mkdir(project, { recursive: true });
  await mkdir(localAppData, { recursive: true });

  const payload = buildTestLog();
  const task = tk14R3LogTask();
  const arms = [];
  try {
    for (const spec of [
      { armName: 'bypass', arm: PILOT_ARMS.BYPASS, restore: false },
      { armName: 'mco', arm: PILOT_ARMS.MCO, restore: false },
      { armName: 'mco-restore', arm: PILOT_ARMS.MCO, restore: true },
    ]) {
      const storeDirectory = path.join(temp, 'store-' + spec.armName);
      await mkdir(storeDirectory, { recursive: true });
      // **The same starting state for every arm**: the same file, the
      // same bytes, written from the same task object.
      await writeFile(path.join(project, task.file), task.content, 'utf8');

      const mock = await startMock({ restore: spec.restore });
      let arm;
      try {
        arm = await runArm({
          ompExe,
          temp,
          project,
          armName: spec.armName,
          arm: spec.arm,
          mock,
          storeDirectory,
          restore: spec.restore,
          localAppData,
          script: task.prompt,
        });
      } finally {
        await mock.close();
      }
      const sessionFiles = await sessionFilesOf(arm.agentDir);
      const accepted = await acceptArm({
        armName: spec.armName,
        arm: spec.arm,
        task,
        payload,
        restore: spec.restore,
        storeDirectory,
        sessionFiles,
      });
      arms.push({
        armName: spec.armName,
        arm: spec.arm,
        restore: spec.restore,
        exitCode: arm.exitCode,
        checks: accepted.checks,
        received: accepted.received,
        ok: accepted.ok,
      });
      checks.push(...accepted.checks);
    }

    /**
     * The **starting data** of the two arms must be identical — and the
     * proof is **byte level**, not a claim about the code: the bypass
     * arm's tool output is the payload **byte for byte**, and the mco
     * arm's tool output is the **compression of that same payload**.
     *
     * The two arms ran in the **same** project directory with the same
     * file written from the same task object, so the bytes they read
     * were the same bytes. The check below reads them back out of the
     * transcripts and compares them.
     */
    const bypassArm = arms.find((entry) => entry.armName === 'bypass');
    const mcoArm = arms.find((entry) => entry.armName === 'mco');
    const bypassReceived = bypassArm?.received ?? '';
    const mcoReceived = mcoArm?.received ?? '';
    checks.push({
      id: 'both-arms-started-from-identical-data',
      ok: bypassReceived === payload
        && mcoReceived !== payload
        && bypassReceived.length > 0
        && mcoReceived.length > 0,
      code: bypassReceived === payload && mcoReceived !== payload
        ? null
        : ACCEPTANCE_CODES.ARMS_DIFFER,
      note: `the bypass arm read ${Buffer.byteLength(bypassReceived)} bytes (the payload, byte for byte), the mco arm read ${Buffer.byteLength(mcoReceived)} bytes (the compression of the same payload)`,
    });
  } finally {
    if (process.env.MCO_TK14_R4_KEEP === '1') {
      process.stdout.write(`kept: ${temp}\n`);
    } else {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return {
    ok: checks.every((check) => check.ok),
    checks,
    arms,
    note: 'the model was a loopback mock on 127.0.0.1; no provider was called',
  };
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const ompExe = process.argv.find((value) => value.startsWith('--omp='))?.slice('--omp='.length)
    ?? process.argv[process.argv.indexOf('--omp') + 1];
  const report = await runAcceptance({ ompExe });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.ok ? 0 : 1;
}
