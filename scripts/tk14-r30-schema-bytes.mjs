#!/usr/bin/env node
/**
 * TK-14 / R30 — die **Offline-Messung** der Werkzeugschemas und des
 * Integrations-Overheads je Arm.
 *
 * ## Was gemessen wird — und was **nicht**
 *
 * Das Werkzeug-Schema eines Arms ist der JSON-Block, den der Host als
 * `tools` an die Route schickt. Er ist **vor** dem ersten Providerrequest
 * vollständig bestimmt: der Host baut ihn aus seinem eigenen Katalog und aus
 * den Werkzeugen, die die Erweiterung des Arms registriert.
 *
 * Gemessen werden deshalb **Bytes**:
 *
 * | Größe | Quelle |
 * |---|---|
 * | Anzahl exponierter Werkzeuge | `tools.length` des Requests |
 * | JSON-Schema-Bytes (UTF-8) | `Buffer.byteLength(JSON.stringify(tools))` |
 * | feste Systemnachricht-Bytes | `messages[0]` mit `role: "system"` |
 * | Werkzeugergebnis-Bytes (roh/veröffentlicht) | die `tool`-Nachricht |
 * | Referenzen im Ergebnis | Zahl und Bytes der `[mco-ref:…]` / Handle-Zeilen |
 *
 * **Keine Token.** Ein Byte ist kein Token: der Tokenizer der Route ist
 * offline nicht beobachtbar, und `bytes / 4` ist eine Schätzung, keine
 * Messung (das ist genau der Fehler, den der R28 §3.8 bei context-mode
 * benannt hat). Der Bericht nennt Bytes und sagt, dass es Bytes sind.
 *
 * ## Wie die Messung entsteht
 *
 * Der **eingefrorene** Host 18.22.0 läuft gegen einen **Loopback-Mock**, der
 * den echten Requestkörper protokolliert. Der Mock ist das Modell: er
 * antwortet mit einem geskripteten Werkzeugaufruf und dann mit Text. Kein
 * Provider, kein Schlüssel, kein echter Endpunkt, kein Budget.
 *
 * Ein Requestkörper enthält den **Systemprompt des Hosts** und den
 * **Nutzerprompt der Aufgabe**. Beide werden **nicht** gespeichert: die
 * Messung schreibt nur Längen, Zählungen und Hashes. Die Fixture-Datei des
 * Workspace ist synthetisch und enthält kein Geheimnis.
 *
 * @module scripts/tk14-r30-schema-bytes
 */

import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { R30_ARMS, R30_ARM_IDS, R30_CONTEXT_MODE, R30_RUNTIME } from './tk14-r30-protocol.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** The arm extension of C and D. */
export const ARM_EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r30-arm-extension.ts');

/** The lifecycle file the arm extension writes into the agent home. */
const LIFECYCLE_FILE = 'tk14-r30-arm-lifecycle.jsonl';

/** The synthetic tool output. 240 lines, no secret, no prompt, no key. */
export const FIXTURE_LINES = 240;

/** The tool call the mock scripts. */
const TOOL_ID = 'call_tk30_schema_0001';

/** The maximum the child may run. */
const MAX_CHILD_MS = 120_000;

/**
 * The synthetic tool output of the measurement.
 *
 * It is **deterministic** and carries no real data: a padded table with one
 * numeric outlier, which is the shape every arm treats differently.
 *
 * @returns {string}
 */
export function fixtureText() {
  const rows = ['SERVICE      REQUESTS   ERRORS   ERROR_RATE   NOTE'];
  for (let index = 0; index < FIXTURE_LINES; index += 1) {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 7 ? 412 : index % 5;
    const rate = index === 7 ? 4.1200 : 0.0500;
    rows.push(`${id}      ${1000 + index}       ${String(errors).padStart(4, ' ')}     ${rate.toFixed(4)}       routine sample row ${index}`);
  }
  return rows.join('\n') + '\n';
}

/**
 * The digest of a string.
 *
 * @param {string} value
 * @returns {string}
 */
function sha256(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * The bytes of a JSON value in UTF-8.
 *
 * @param {unknown} value
 * @returns {number}
 */
function jsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value ?? null), 'utf8');
}

/**
 * The text of a message of either shape.
 *
 * @param {unknown} message
 * @returns {string}
 */
function textOf(message) {
  const record = /** @type {Record<string, unknown>} */ (message ?? {});
  if (typeof record.content === 'string') return record.content;
  if (Array.isArray(record.content)) {
    return record.content
      .filter((block) => /** @type {Record<string, unknown>} */ (block)?.type === 'text')
      .map((block) => String(/** @type {Record<string, unknown>} */ (block).text ?? ''))
      .join('\n');
  }
  return '';
}

/**
 * The role of a message, of either shape.
 *
 * @param {unknown} message
 * @returns {string|null}
 */
function roleOf(message) {
  const record = /** @type {Record<string, unknown>} */ (message ?? {});
  if (typeof record.role !== 'string') return null;
  if (record.role === 'toolResult') return 'tool';
  return record.role;
}

/**
 * One tool call message.
 *
 * @param {string} id
 * @param {string} name
 * @param {object} args
 * @returns {object}
 */
function toolCall(id, name, args) {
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
 * Writes one answer as a stream.
 *
 * @param {import('node:http').ServerResponse} response
 * @param {object} message
 */
function reply(response, message) {
  const finished = message.tool_calls ? 'tool_calls' : 'stop';
  const chunk = (fragment, reason) => JSON.stringify({
    id: 'chatcmpl-tk30-schema',
    object: 'chat.completion.chunk',
    created: 100,
    model: 'fixture',
    choices: [{ index: 0, delta: fragment, finish_reason: reason }],
  });
  response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  response.write('data: ' + chunk(
    message.tool_calls
      ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
      : { role: 'assistant', content: message.content },
    null,
  ) + '\n\n');
  response.write('data: ' + chunk({}, finished) + '\n\n');
  response.end('data: [DONE]\n\n');
}

/**
 * The observation of **one** request body.
 *
 * Nothing of the request body is kept: only lengths, counts and hashes.
 *
 * @param {object} body
 * @returns {object}
 */
export function observeRequest(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  const tools = Array.isArray(body?.tools) ? body.tools : [];
  const system = messages.find((message) => roleOf(message) === 'system') ?? null;
  const toolResults = messages.filter((message) => roleOf(message) === 'tool');
  const resultText = toolResults.length === 0 ? '' : textOf(toolResults[0]);
  const refs = [...resultText.matchAll(/\[mco-ref:[^\]\r\n]+\]/g)].map((match) => match[0]);
  const handles = [...resultText.matchAll(/ctx_[a-z_]+\(\{[^}\r\n]*\}\)/g)].map((match) => match[0]);
  // The **host's own notice**. OMP appends `\n\nWall time: N.NN seconds` to a
  // bash result whenever the command took at least one second, so its
  // presence depends on the machine's load and **not** on the treatment. It
  // is named here and reported next to the raw size — never silently removed,
  // because the notice **is** part of what the agent received.
  const notice = /\n\nWall time: \d+(?:\.\d+)? seconds\n?/.exec(resultText);
  const payloadBytes = notice === null
    ? Buffer.byteLength(resultText, 'utf8')
    : Buffer.byteLength(resultText.slice(0, notice.index), 'utf8');
  const resultBytes = Buffer.byteLength(resultText, 'utf8');
  return {
    toolsCount: tools.length,
    toolsNames: tools.map((tool) => (
      /** @type {Record<string, unknown>} */ (tool)?.function?.name
      ?? /** @type {Record<string, unknown>} */ (tool)?.name
      ?? null
    )).filter((name) => typeof name === 'string'),
    toolsBytes: jsonBytes(tools),
    systemMessageBytes: system === null ? 0 : Buffer.byteLength(textOf(system), 'utf8'),
    systemMessageSha256: system === null ? null : sha256(textOf(system)),
    messageCount: messages.length,
    requestBytes: jsonBytes(body),
    temperature: body?.temperature ?? null,
    maxCompletionTokens: body?.max_completion_tokens ?? null,
    toolResultBytes: resultBytes,
    toolResultPayloadBytes: payloadBytes,
    wallTimeNoticeBytes: resultBytes - payloadBytes,
    toolResultSha256: resultText === '' ? null : sha256(resultText),
    toolResultHead: resultText.slice(0, 200),
    references: refs.length,
    referenceBytes: refs.reduce((sum, ref) => sum + Buffer.byteLength(ref, 'utf8'), 0),
    handles: handles.length,
    handleBytes: handles.reduce((sum, handle) => sum + Buffer.byteLength(handle, 'utf8'), 0),
    v1Frame: resultText.startsWith('[mco-v1 ') || resultText.includes('[mco-v1 chunks='),
  };
}

/**
 * Starts the loopback mock.
 *
 * @returns {Promise<object>}
 */
async function startMock() {
  const observations = [];
  const server = createServer((request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(404); response.end('not found'); return;
    }
    const chunks = [];
    request.on('data', (chunk) => { chunks.push(chunk); });
    request.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* shape */ }
      observations.push(observeRequest(body));
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const toolResults = messages.filter((message) => roleOf(message) === 'tool');
      const message = toolResults.length === 0
        ? toolCall(TOOL_ID, 'bash', { command: 'node tk14-r30-fixture.mjs' })
        : { role: 'assistant', content: 'MCO_TK30_SCHEMA_COMPLETE' };
      reply(response, message);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    observations,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The clone of context-mode.
 *
 * The clone is **read** and never written. Its absence is a named failure,
 * not a silent skip: an arm that cannot be loaded is no arm.
 *
 * @param {object} [options]
 * @param {string} [options.root]
 * @returns {string}
 */
export function contextModeRoot({
  root = process.env.MCO_TK30_CONTEXT_MODE_ROOT ?? 'C:/tmp-mco/context-mode',
} = {}) {
  return path.resolve(root);
}

/**
 * The extension arguments of one arm.
 *
 * Arm **B** loads the third-party plugin; C and D load this study's arm
 * extension; arm A loads neither. Every arm loads the **same** measurement
 * chain — the MCO transport — which is why the transport is not an
 * "extension" here: it is the route the arm speaks through.
 *
 * @param {string} armId
 * @returns {readonly string[]}
 */
export function armExtensions(armId) {
  const arm = R30_ARMS[armId];
  if (arm === undefined) throw new TypeError(`MCO_R30_ARM_UNKNOWN: ${String(armId)}`);
  if (armId === 'A') return Object.freeze([]);
  if (armId === 'B') {
    return Object.freeze([path.resolve(contextModeRoot(), R30_CONTEXT_MODE.extensionFile)]);
  }
  return Object.freeze([ARM_EXTENSION]);
}

/**
 * The environment of one measurement run.
 *
 * @param {object} options
 * @returns {Record<string, string>}
 */
function environmentFor({ armId, agentDir, storeDir, isolationRoot, ompVersion }) {
  const keep = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of keep) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }
  return {
    ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }),
    PI_CODING_AGENT_DIR: agentDir,
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
    NO_COLOR: '1',
    MCO_TK30_ARM: armId,
    MCO_TK30_STORE_DIR: storeDir,
    MCO_TK30_OMP_VERSION: ompVersion,
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    // Arm B writes its own database under the isolated home. It must never
    // see the user's `.omp` or `.context-mode`.
    HOME: path.join(isolationRoot, 'home'),
    USERPROFILE: path.join(isolationRoot, 'home'),
    LOCALAPPDATA: path.join(isolationRoot, 'localappdata'),
    APPDATA: path.join(isolationRoot, 'appdata'),
  };
}

/**
 * The **activation evidence** of an arm — one rule per arm, and none of them
 * is "the output looks shorter".
 *
 * @param {object} options
 * @returns {{ active: boolean, evidence: string }}
 */
export function activationOf({
  armId, first, withResult, lifecycle, originalBytes,
}) {
  const names = first?.toolsNames ?? [];
  const ctxTools = names.filter((name) => name.startsWith('ctx_'));
  const mcoTools = names.filter((name) => name.startsWith('mco_'));
  const startup = lifecycle.find((entry) => entry?.ev === 'session-start') ?? null;
  const replaced = withResult !== null && withResult.toolResultBytes < originalBytes;
  const measured = withResult?.toolResultBytes ?? null;
  if (armId === 'A') {
    return {
      active: ctxTools.length === 0 && mcoTools.length === 0,
      evidence: `no ctx_* tool, no mco_* tool, ${names.length} built-in tool(s)`,
    };
  }
  if (armId === 'B') {
    return {
      active: ctxTools.length > 0 && replaced,
      evidence: `${ctxTools.length} ctx_* tool(s) offered; tool result replaced (${measured} of ${originalBytes} B)`,
    };
  }
  if (armId === 'C') {
    return {
      active: startup?.admitted === true && startup?.v1Active === true
        && withResult?.v1Frame === true && mcoTools.length > 0,
      evidence: `laboratory admitted=${startup?.admitted}, V1 active=${startup?.v1Active}, `
        + `mco_* tool(s)=${mcoTools.length}, frame in result=${withResult?.v1Frame}`,
    };
  }
  return {
    active: startup?.admitted === true && startup?.v1Active === false
      && mcoTools.length > 0 && replaced,
    evidence: `laboratory admitted=${startup?.admitted}, V1 active=${startup?.v1Active}, `
      + `mco_* tool(s)=${mcoTools.length}, result ${measured} of ${originalBytes} B`,
  };
}

/**
 * The **lifecycle** records of one arm.
 *
 * @param {string} file
 * @returns {Promise<object[]>}
 */
async function readLifecycle(file) {
  const text = await readFile(file, 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter((entry) => entry !== null);
}

/**
 * Measures **one** arm.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @param {string} options.armId
 * @param {string|null} [options.contextModeRoot]
 * @returns {Promise<object>}
 */
export async function measureArm({ ompExe, armId, contextModeRoot: cloneRoot = null }) {
  const arm = R30_ARMS[armId];
  if (arm === undefined) throw new TypeError(`MCO_R30_ARM_UNKNOWN: ${String(armId)}`);
  const tempRoot = await mkdtemp(path.join(tmpdir(), `mco-tk30-schema-${armId.toLowerCase()}-`));
  const agentDir = path.join(tempRoot, 'agent');
  const project = path.join(tempRoot, 'project');
  const storeDir = path.join(tempRoot, 'store');
  const isolationRoot = path.join(tempRoot, 'isolation');
  for (const directory of [agentDir, project, storeDir, isolationRoot,
    path.join(isolationRoot, 'home')]) {
    await mkdir(directory, { recursive: true });
  }

  const fixture = fixtureText();
  await writeFile(path.join(project, 'tk14-r30-fixture.mjs'),
    'process.stdout.write(' + JSON.stringify(fixture) + ');\n', 'utf8');

  const mock = await startMock();
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  tk30:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: TK30 Schema Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const palette = arm.restoreTool === true ? 'bash,mco_restore_original' : 'bash';
  const extensions = armExtensions(armId);

  const args = [
    '--no-extensions',
    '--no-title',
    '--no-skills',
    '--model=tk30/fixture',
    '--approval-mode=yolo',
    `--tools=${palette}`,
    '--max-time=90',
    ...extensions.map((file) => `--extension=${file}`),
    '-p',
    'Run the bash tool once on node tk14-r30-fixture.mjs and then answer.',
  ];
  const started = Date.now();
  const child = spawn(ompExe, args, {
    cwd: project,
    env: environmentFor({
      armId, agentDir, storeDir, isolationRoot, ompVersion: R30_RUNTIME.version,
    }),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stdout.resume();
  child.stderr.on('error', () => undefined);
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 2048); });
  const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
  const closed = await new Promise((resolve) => {
    child.on('error', () => resolve({ code: null, signal: null }));
    child.on('close', (code, signal) => resolve({ code, signal }));
  });
  clearTimeout(timer);
  const latencyMs = Date.now() - started;
  await mock.close();

  // The lifecycle is read **before** the temporary tree is removed: it is the
  // only proof that the arm's own treatment was admitted.
  const lifecycle = await readLifecycle(path.join(agentDir, LIFECYCLE_FILE));
  await rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);

  const observations = mock.observations;
  const first = observations[0] ?? null;
  const withResult = observations.find((observation) => observation.toolResultBytes > 0) ?? null;
  const originalBytes = Buffer.byteLength(fixture, 'utf8');
  const activation = activationOf({ armId, first, withResult, lifecycle, originalBytes });
  return {
    arm: armId,
    name: arm.name,
    treatment: arm.treatment,
    extensions: extensions.length,
    extensionFiles: extensions.map((file) => path.basename(file)),
    exitCode: closed.code,
    latencyMs,
    observations: observations.length,
    toolsCount: first?.toolsCount ?? null,
    toolsNames: first?.toolsNames ?? [],
    toolsBytes: first?.toolsBytes ?? null,
    systemMessageBytes: first?.systemMessageBytes ?? null,
    systemMessageSha256: first?.systemMessageSha256 ?? null,
    requestBytes: first?.requestBytes ?? null,
    temperature: first?.temperature ?? null,
    originalBytes,
    publishedBytes: withResult?.toolResultBytes ?? null,
    publishedPayloadBytes: withResult?.toolResultPayloadBytes ?? null,
    wallTimeNoticeBytes: withResult?.wallTimeNoticeBytes ?? null,
    publishedSha256: withResult?.toolResultSha256 ?? null,
    publishedHead: withResult?.toolResultHead ?? null,
    references: withResult?.references ?? 0,
    referenceBytes: withResult?.referenceBytes ?? 0,
    handles: withResult?.handles ?? 0,
    handleBytes: withResult?.handleBytes ?? 0,
    v1Frame: withResult?.v1Frame === true,
    lifecycle,
    treatmentActive: activation.active,
    activationEvidence: activation.evidence,
    stderr: stderr.slice(0, 800),
  };
}

/**
 * Measures all four arms of the study.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @param {string|null} [options.contextModeRoot]
 * @returns {Promise<object>}
 */
export async function measureAllArms({ ompExe, contextModeRoot: cloneRoot = null }) {
  const arms = {};
  for (const armId of R30_ARM_IDS) {
    arms[armId] = await measureArm({ ompExe, armId, contextModeRoot: cloneRoot });
  }
  const overheadOf = (arm) => {
    if (arm?.toolsBytes === null || arm?.toolsBytes === undefined) return null;
    return (arm.toolsBytes ?? 0) + (arm.systemMessageBytes ?? 0);
  };
  const compared = R30_ARM_IDS.map((armId) => {
    const arm = arms[armId];
    const overhead = overheadOf(arm);
    return {
      arm: armId,
      toolsCount: arm.toolsCount,
      toolsBytes: arm.toolsBytes,
      systemMessageBytes: arm.systemMessageBytes,
      integrationOverheadBytes: overhead,
      publishedBytes: arm.publishedBytes,
      publishedPayloadBytes: arm.publishedPayloadBytes,
      wallTimeNoticeBytes: arm.wallTimeNoticeBytes,
      originalBytes: arm.originalBytes,
      contentToOverhead: arm.publishedBytes === null || overhead === null
        ? null
        : Number((arm.publishedBytes / Math.max(1, overhead)).toFixed(3)),
      treatmentActive: arm.treatmentActive,
      activationEvidence: arm.activationEvidence,
    };
  });
  return {
    schema: 'mco-r30-schema-bytes/v1',
    at: new Date().toISOString(),
    runtime: R30_RUNTIME,
    fixtureBytes: Buffer.byteLength(fixtureText(), 'utf8'),
    arms,
    compared,
    note:
      'bytes, never tokens: the tokenizer, the cache and the billing of the route are not '
      + 'observable offline, and a bytes/4 estimate is not a measurement',
    releaseTrustBasis: null,
  };
}

/**
 * The report of the measurement as a Markdown table.
 *
 * @param {object} report
 * @returns {string}
 */
export function reportMarkdown(report) {
  const rows = [
    '| Arm | Werkzeuge | Schema-Bytes | System-Bytes | Integration | Ergebnis-Bytes | Nutz/Overhead |',
    '|---|---:|---:|---:|---:|---:|---:|',
    ...report.compared.map((entry) => `| ${entry.arm} ${R30_ARMS[entry.arm].name} `
      + `| ${entry.toolsCount ?? '—'} | ${entry.toolsBytes ?? '—'} | ${entry.systemMessageBytes ?? '—'} `
      + `| ${entry.integrationOverheadBytes ?? '—'} | ${entry.publishedBytes ?? '—'} `
      + `| ${entry.contentToOverhead ?? '—'} |`),
  ];
  return rows.join('\n') + '\n';
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0
    ? process.argv[index + 1]
    : path.resolve(REPO, R30_RUNTIME.relativePath);
  const rootIndex = process.argv.indexOf('--context-mode');
  const cloneRoot = rootIndex >= 0 ? process.argv[rootIndex + 1] : null;
  const report = await measureAllArms({ ompExe, contextModeRoot: cloneRoot });
  if (process.argv.includes('--markdown')) {
    process.stdout.write(reportMarkdown(report));
  } else {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  }
  process.exitCode = report.compared.every((entry) => entry.treatmentActive === true) ? 0 : 1;
}
