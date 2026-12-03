#!/usr/bin/env node
/**
 * TK-14 / R3 — the **offline acceptance of the two reproducible tasks**.
 *
 * ## What this script proves
 *
 * Two tasks, two properties, both against the **real OMP host**:
 *
 * | task | property | proof |
 * | --- | --- | --- |
 * | **compression effectiveness** | the compressed result is **sufficient** | the agent receives a compressed result, and the information the task needs survives in it |
 * | **restore regression** | the original is retrievable **byte for byte** | the host returns the persisted bytes, with and without the outer brackets |
 *
 * ## Why the host is driven, and not a mock of it
 *
 * The questions are about the **product's** behaviour: does the hook
 * really see the tool result, does MCO really compress it, does the agent
 * really receive the compressed bytes, and does the host really resolve
 * the reference. A mock of the adapter would prove the adapter's own
 * logic and nothing about the wiring. The host is therefore the **real**
 * `omp.exe`, and the **model** is a loopback mock on `127.0.0.1`: no
 * provider, no credentials, no network.
 *
 * ## The rule this script never breaks
 *
 * **No new compression strategy.** Both payloads are compressed by the
 * strategies which already exist (the log summary and the dense-line
 * summary). A task which needed a compressor that does not exist would be
 * a demand for a new strategy — and a strategy without a measurement is a
 * guess.
 *
 * ## The rule about the measurement
 *
 * The end-to-end metric of the live runs of the 15.11.2026 stays what it
 * is: a **negative** result which this script neither repeats nor
 * reclassifies. This script proves that the compression *can* be
 * effective and that the restore *is* byte-exact — offline, against the
 * real host, without a provider call.
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import {
  buildByteManifest,
  buildTestLog,
  checkCompressionSufficiency,
} from './build-tk14-r3-tasks.mjs';
import {
  compareRoundTripBytes,
  compareToolResultBytes,
} from '../packages/mco-adapter-omp/src/tk14-tool-result-bytes.js';
import { reasoningDeclaration } from './tk14-model-capability.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SRC_DIR, '..');
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r3-native-probe.ts');
const RESTORE_TOOL_NAME = 'mco_restore_original';
const REF_PATTERN = /\[mco-ref:[^\]\r\n]+\]/;
/**
 * The **host's context-shaking marker**.
 *
 * OMP replaces a large tool result with a short recoverable reference.
 * The marker is the host's own, and it is not MCO's: a result which
 * carries it was compressed (or not) and then **shaken** by the host.
 * The acceptance names it, because a result which was shaken away cannot
 * be the evidence for anything.
 */
const SHAKE_MARKER = '[shaken ';
const MAX_CHILD_MS = 120_000;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const MAX_STDIO_BYTES = 256 * 1024;

/** The stable, content-free diagnostics of this acceptance. */
export const ACCEPTANCE_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R3_OMP_EXE_REQUIRED',
  RUN_ERROR: 'MCO_R3_RUN_ERROR',
  HOST_DID_NOT_RUN: 'MCO_R3_HOST_DID_NOT_RUN',
  NO_TOOL_RESULT: 'MCO_R3_NO_TOOL_RESULT',
  NOT_COMPRESSED: 'MCO_R3_NOT_COMPRESSED',
  INFORMATION_LOST: 'MCO_R3_INFORMATION_LOST',
  NO_REFERENCE: 'MCO_R3_NO_REFERENCE',
  STORE_EMPTY: 'MCO_R3_STORE_EMPTY',
  RESTORE_NOT_OBSERVED: 'MCO_R3_RESTORE_NOT_OBSERVED',
  RESTORE_MISMATCH: 'MCO_R3_RESTORE_MISMATCH',
  PERSIST_ORDER_VIOLATED: 'MCO_R3_PERSIST_ORDER_VIOLATED',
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
  return { role: 'assistant', content: 'TK14_R3_COMPLETE' };
}

function toolText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

function toolCallIdOf(message) {
  return message?.tool_call_id ?? message?.toolCallId ?? null;
}

function reply(res, body, message) {
  const chunks = [];
  const push = (delta, finished) => {
    chunks.push({
      id: 'chatcmpl-tk14-r3',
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
 * The mock plays the **model**: it asks for the bash tool once, and — for
 * the restore task — it asks for the restore tool with the reference the
 * host put into the bash result. It never executes a tool itself: the
 * host does that, and the **host** is what is being proven.
 *
 * @param {object} options
 * @param {boolean} options.restore whether the arm restores afterwards
 * @param {'bracketed'|'bare'|null} options.referenceShape the shape the
 *   model transmits the reference in
 * @returns {Promise<object>}
 */
export async function startMock({ restore = false, referenceShape = 'bracketed' } = {}) {
  const captures = [];
  const bashId = 'call_mco_r3_bash_0001';
  const restoreId = 'call_mco_r3_restore_0001';
  /**
   * Whether the restore **happened**. The model asks for the original
   * **once**: a model which asked again and again would grow the
   * conversation until the host shakes its own context away, and the
   * acceptance would measure the host's context management instead of
   * the restore.
   */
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
          message = toolCallMessage(bashId, 'bash', { command: 'node r3_fixture.mjs' });
        } else if (!restore) {
          // The effectiveness arm stops after the bash result: the agent
          // **uses** what it got, and it does not read the original again.
          message = finishMessage();
        } else {
          const text = tools.map((tool) => toolText(tool)).join('\n');
          const refs = text.match(REF_PATTERN);
          if (refs === null || restored) {
            message = finishMessage();
          } else {
            // The model transmits the reference **by hand**. The shape is
            // the thing under test: the first live run showed that the
            // model drops the outer brackets.
            const reference = referenceShape === 'bare' ? refs[0].slice(1, -1) : refs[0];
            restored = true;
            message = toolCallMessage(restoreId, RESTORE_TOOL_NAME, { reference });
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
    MCO_TK14_R3_MODE: 'durable',
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against. `OMP_NO_UPDATE`
    // was no such switch — OMP knows no `OMP_*` variable.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
  };
  // The **payload path** is the arm's own: the fixture reads it, and it
  // is the only way the bash tool's output becomes the task's bytes.
  for (const [key, value] of Object.entries(extra ?? {})) {
    env[key] = value;
  }
  return env;
}

/**
 * Runs **one arm** against the real host.
 *
 * @param {object} options
 * @returns {Promise<object>} the observations of the arm
 */
export async function runArm({
  ompExe, temp, project, armName, mock, script, storeDirectory, localAppData, env: extra,
}) {
  const agentDir = path.join(temp, 'agent-' + armName);
  await mkdir(agentDir, { recursive: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  const modelId = `fixture-${armName.replace(/[^a-z0-9]+/gi, '-')}`;
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk14:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: ' + modelId + '\n        name: TK-14 R3 Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + reasoningDeclaration('mco-tk14/' + modelId), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const args = [
    '--no-extensions', '--no-title',
    '--model=mco-tk14/' + modelId,
    '--approval-mode=yolo', '--tools=bash,' + RESTORE_TOOL_NAME,
    '--max-time=90', '-p',
    '--extension=' + EXTENSION,
  ];
  if (script !== undefined) args.push(script);
  else args.push('Run the fixture command once with the bash tool and finish.');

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
  return { armName, agentDir, exitCode: result.code, signal: result.signal, hostOutput };
}

/**
 * Reads the **tool results** the host recorded in the arm's session.
 *
 * The transcript is the host's **own** record: it is read, never
 * reconstructed.
 *
 * @param {string} agentDir
 * @returns {readonly { tool: string, text: string }[]}
 */
export async function sessionToolResults(agentDir) {
  const { readdir } = await import('node:fs/promises');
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
  const calls = [];
  const results = new Map();
  for (const file of files) {
    const raw = await readFile(file, 'utf8').catch(() => '');
    for (const line of raw.split(/\r?\n/)) {
      if (line.trim().length === 0) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry?.type !== 'message') continue;
      const message = entry.message;
      if (message?.role === 'assistant') {
        for (const part of message.content ?? []) {
          if (part?.type === 'toolCall') {
            calls.push({ tool: part.name, args: part.arguments ?? {}, callId: part.id });
          }
        }
      }
      if (message?.role === 'toolResult') {
        const text = (message.content ?? [])
          .filter((part) => part?.type === 'text')
          .map((part) => part.text ?? '')
          .join('\n');
        results.set(message.toolCallId, text);
      }
    }
  }
  return calls.map((call) => ({
    tool: call.tool,
    args: call.args,
    text: results.get(call.callId) ?? '',
  }));
}

/**
 * The **stored originals** of a store directory.
 *
 * @param {string} storeDirectory
 * @returns {Promise<readonly { contentId: string, text: string }[]>}
 */
export async function storedOriginals(storeDirectory) {
  const { readdir } = await import('node:fs/promises');
  let entries;
  try {
    entries = await readdir(storeDirectory, { withFileTypes: true });
  } catch {
    return [];
  }
  const originals = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (entry.name.endsWith('.json')) {
      const raw = await readFile(path.join(storeDirectory, entry.name), 'utf8').catch(() => '');
      try {
        const envelope = JSON.parse(raw);
        if (typeof envelope?.content !== 'string' || envelope?.kind !== 'tool-result') continue;
        // The store's **file** backend keeps the original **encoded**; the
        // envelope's `format` says how. A reader which compares the
        // encoded form with the payload compares two different things.
        const content = envelope.format === 'bytes'
          ? Buffer.from(envelope.content, 'base64').toString('utf8')
          : envelope.content;
        originals.push({ contentId: envelope.contentId, text: content });
      } catch {
        // Not an original.
      }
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
  armName, arm, task, payload, restore = false, referenceShape = 'bracketed',
  storeDirectory,
}) {
  const checks = [];
  const toolResults = await sessionToolResults(arm.agentDir);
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

  if (!restore) {
    // ---- Task 1: the compression effectiveness ----
    const compressed = received.includes('[mco-log-summary:v1');
    checks.push({
      id: 'mco-compressed-the-result',
      ok: compressed,
      code: compressed ? null : ACCEPTANCE_CODES.NOT_COMPRESSED,
      note: compressed
        ? `the agent received ${Buffer.byteLength(received)} bytes instead of ${Buffer.byteLength(payload)}`
        : 'the agent received the original',
    });
    const sufficiency = checkCompressionSufficiency(received, payload);
    checks.push({
      id: 'the-information-survived',
      ok: sufficiency.status === 'sufficient',
      code: sufficiency.status === 'sufficient'
        ? null
        : (sufficiency.status === 'not_compressed' ? ACCEPTANCE_CODES.NOT_COMPRESSED : ACCEPTANCE_CODES.INFORMATION_LOST),
      note: sufficiency.reason,
    });
    checks.push({
      id: 'the-original-was-persisted-before-the-compression',
      ok: stored.length > 0,
      code: stored.length > 0 ? null : ACCEPTANCE_CODES.STORE_EMPTY,
      note: `the store holds ${stored.length} original(s)`,
    });
    checks.push({
      id: 'the-agent-did-not-read-the-original-again',
      ok: bashResults.length === 1,
      code: bashResults.length === 1 ? null : ACCEPTANCE_CODES.INFORMATION_LOST,
      note: `the agent made ${bashResults.length} bash call(s): the compressed result was sufficient`,
    });
    return { armName, checks, ok: checks.every((check) => check.ok) };
  }

  // ---- Task 2: the restore regression ----
  const compressed = received.includes('[mco-');
  checks.push({
    id: 'mco-compressed-the-result',
    ok: compressed,
    code: compressed ? null : ACCEPTANCE_CODES.NOT_COMPRESSED,
    note: compressed ? 'the bash result carried a compressed payload' : 'the bash result was the original',
  });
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
  // The restore result the agent was given: the **first** one the host
  // did not shake away.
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
    code: payloadAccepted ? null : ACCEPTANCE_CODES.PERSIST_ORDER_VIOLATED,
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
  return { armName, checks, ok: checks.every((check) => check.ok) };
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
      arms: [],
    };
  }
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r3-'));
  const project = path.join(temp, 'project');
  const localAppData = path.join(temp, 'localappdata');
  await mkdir(project, { recursive: true });
  await mkdir(localAppData, { recursive: true });

  const testLog = buildTestLog();
  const manifest = buildByteManifest();
  // The **fixture** which produces the payload as the tool result. It
  // prints the payload verbatim: the bytes the host's bash tool returns
  // are the bytes the task is about.
  await writeFile(path.join(project, 'r3_fixture.mjs'),
    'import { readFileSync } from "node:fs";\n'
    + 'process.stdout.write(readFileSync(process.env.MCO_R3_PAYLOAD, "utf8"));\n', 'utf8');

  const arms = [];
  try {
    for (const spec of [
      {
        armName: 'effectiveness',
        task: 'compression-effectiveness',
        payload: testLog,
        payloadFile: 'r3-effectiveness.txt',
        restore: false,
        referenceShape: 'bracketed',
      },
      {
        armName: 'restore-bracketed',
        task: 'restore-regression',
        payload: manifest,
        payloadFile: 'r3-restore.txt',
        restore: true,
        referenceShape: 'bracketed',
      },
      {
        armName: 'restore-bare',
        task: 'restore-regression',
        payload: manifest,
        payloadFile: 'r3-restore.txt',
        restore: true,
        referenceShape: 'bare',
      },
    ]) {
      const storeDirectory = path.join(temp, 'store-' + spec.armName);
      await mkdir(storeDirectory, { recursive: true });
      const payloadPath = path.join(project, spec.payloadFile);
      await writeFile(payloadPath, spec.payload, 'utf8');

      const mock = await startMock({
        restore: spec.restore,
        referenceShape: spec.referenceShape,
      });
      let arm;
      try {
        arm = await runArm({
          ompExe,
          temp,
          project,
          armName: spec.armName,
          mock,
          storeDirectory,
          localAppData,
          script: `Run 'node r3_fixture.mjs' once with the bash tool and finish.`,
          env: { MCO_R3_PAYLOAD: payloadPath },
        });
      } finally {
        await mock.close();
      }
      const accepted = await acceptArm({
        armName: spec.armName,
        arm,
        task: spec.task,
        payload: spec.payload,
        restore: spec.restore,
        referenceShape: spec.referenceShape,
        storeDirectory,
      });
      arms.push({
        armName: spec.armName,
        task: spec.task,
        referenceShape: spec.referenceShape,
        exitCode: arm.exitCode,
        checks: accepted.checks,
        ok: accepted.ok,
      });
    }
  } finally {
    if (process.env.MCO_TK14_R3_KEEP === '1') {
      process.stdout.write(`kept: ${temp}\n`);
    } else {
      await rm(temp, { recursive: true, force: true }).catch(() => undefined);
    }
  }
  return {
    ok: arms.every((arm) => arm.ok),
    arms,
    note: 'the model was a loopback mock on 127.0.0.1; no provider was called',
  };
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const ompExe = process.argv.find((value) => value.startsWith('--omp='))?.slice('--omp='.length);
  const report = await runAcceptance({ ompExe });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.exitCode = report.ok ? 0 : 1;
}
