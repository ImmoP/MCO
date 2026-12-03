#!/usr/bin/env node
/**
 * TK-14/R44 — die **Offline-Preflight** des Live-Benchmarks.
 *
 * ## Was sie beweist
 *
 * Sie fährt **beide Arme** über den **echten nativen OMP-Host**:
 *
 * - **Arm A** — MCO **aus**: das Modell sieht die rohen 5986 Byte;
 * - **Arm B** — MCO **an**: das Modell sieht den Frame (734 Byte) und
 *   **muss** das Original wiederherstellen, um die Aufgabe zu lösen.
 *
 * Beide Arme bekommen **dieselbe Aufgabe**, **dieselben Bytes** und
 * **dasselbe Modell** (der Loopback-Mock). Der einzige Unterschied ist
 * die MCO-Konfiguration — genau der Unterschied, den der Live-Lauf
 * messen soll.
 *
 * ## Was sie **nicht** ist
 *
 * - **kein** Live-Lauf: der einzige Endpunkt ist ein Loopback-Mock auf
 *   `127.0.0.1`, es gibt **keinen** Provider-Request, **keinen** Key und
 *   **kein** Budget;
 * - **keine** neue Benchmark-Architektur: das Werkzeug benutzt die
 *   vorhandene Host-Anbindung (`scripts/tk14-r35-local-beta-native.mjs`),
 *   die vorhandene Konfiguration (`packages/mco-config`), die vorhandene
 *   Isolation (`scripts/tk14-r22-isolation.mjs`) und die vorhandene
 *   Beta-Bindung (`packages/mco-adapter-omp`);
 * - **keine** Kompressions-Optimierung: das Werkzeug misst, es verändert
 *   nichts.
 *
 * ## Das Budget
 *
 * Das Werkzeug liefert die **beobachteten** Request-Zahlen beider Arme.
 * Das **harte** Live-Budget wird daraus abgeleitet — in
 * `scripts/tk14-r44-minimax-live.mjs`, nicht hier. Hier wird nur
 * **gemessen**.
 *
 * Usage:
 *   node scripts/tk14-r44-offline-preflight.mjs --omp <absolute path to omp>
 *   node scripts/tk14-r44-offline-preflight.mjs --omp <path> --json
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import {
  defaultLocalBetaStoreDirectory,
  sameBetaDirectory,
} from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { fixtureText, R44_TASK } from './tk14-r44-fixture.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r35-local-beta-native.ts');
const LIFECYCLE_FILE = 'tk14-r35-local-beta-lifecycle.jsonl';
const RESTORE_TOOL = 'mco_restore_original';
const TOOL_ID = 'call_mco_r44_v1_read';
const RESTORE_ID = 'call_mco_r44_v1_restore';
const MAX_CHILD_MS = 150_000;

/** The **original** bytes both arms read. */
const ORIGINAL = fixtureText();
/** The original's byte length — the number the reduction is measured against. */
const ORIGINAL_BYTES = Buffer.byteLength(ORIGINAL, 'utf8');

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

function textOf(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) {
    return message.content
      .filter((block) => block?.type === 'text')
      .map((block) => block.text)
      .join('\n');
  }
  return '';
}

/**
 * Computes the R44 task's two numbers **from a payload**.
 *
 * The mock is the model: it answers from what it received. If the payload
 * does not contain every service row, the two numbers **cannot** be
 * derived from it — and the answer is `null`, which is exactly the
 * situation in which a real model would have to restore the original.
 *
 * @param {string} payload
 * @returns {{ serviceCount: number, errorTotal: number }|null}
 */
function computeAnswer(payload) {
  if (typeof payload !== 'string' || payload === '') return null;
  const rows = payload.split('\n').filter((line) => line.startsWith('svc-'));
  // The **complete** original has 180 rows. A shorter payload is an
  // excerpt — the two numbers are not derivable from it.
  if (rows.length !== R44_TASK.expectServiceCount) return null;
  let errorTotal = 0;
  for (const row of rows) {
    const parts = row.split(/\s+/);
    const errors = Number.parseInt(parts[2], 10);
    if (!Number.isFinite(errors)) return null;
    errorTotal += errors;
  }
  return { serviceCount: rows.length, errorTotal };
}

/**
 * The **text** of a tool result, by its call id.
 *
 * @param {Array<object>} requests
 * @param {string} callId
 * @returns {string|null}
 */
function toolResultText(requests, callId) {
  for (const body of requests) {
    for (const message of body?.messages ?? []) {
      if (message?.role !== 'tool' && message?.role !== 'toolResult') continue;
      if ((message?.tool_call_id ?? message?.toolCallId) !== callId) continue;
      return textOf(message);
    }
  }
  return null;
}

/**
 * The loopback mock — the **model** of the preflight.
 *
 * It behaves the way the R44 task demands:
 *
 * 1. it reads `metrics.txt`;
 * 2. it looks for the numbers the task asks for
 *    (`180` services, `365` total errors);
 * 3. if the result it received does **not** contain them — which is the
 *    case in arm B, because the excerpt holds 14 of 181 lines — it calls
 *    the restore tool with the reference it found;
 * 4. it answers with both numbers.
 *
 * The restore is therefore **not** staged by the mock: it happens
 * **because** the compressed payload cannot answer the task. That is the
 * whole point of the R44 measurement — a restore the model does **not**
 * need would not belong in the net balance either.
 *
 * @param {object} [options]
 * @param {boolean} [options.wholeFile] restore the **complete** original
 *   instead of a range. The task needs both numbers, so the complete
 *   original is the honest call.
 * @returns {Promise<object>} the mock
 */
async function startMock({ wholeFile = true } = {}) {
  const requests = [];
  // Die **Antworten** des Modells. Die Antwort ist nie Teil einer
  // Request-Nachricht: der Host sendet sie **nach** dem letzten
  // Werkzeugergebnis. Der Mock protokolliert sie deshalb selbst.
  const answers = [];
  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    req.on('data', (chunk) => { buffers.push(chunk); });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(buffers).toString('utf8')); } catch { /* shape */ }
      requests.push(body);
      const tools = Array.isArray(body?.messages)
        ? body.messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult')
        : [];
      const readResult = tools.find((tool) => (tool?.tool_call_id ?? tool?.toolCallId) === TOOL_ID);
      const restoreResult = tools.find((tool) => (tool?.tool_call_id ?? tool?.toolCallId) === RESTORE_ID);
      const published = readResult === undefined ? '' : textOf(readResult);
      const reference = published.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null;
      // **Kann das Ergebnis die Aufgabe beantworten?** Der Mock rechnet
      // die beiden Zahlen **aus dem Ergebnis, das er tatsächlich
      // bekommen hat** — so wie ein Modell es tun würde. Kann er es
      // nicht, ist der Restore **notwendig**.
      //
      // Der Restore ist damit **nicht** einprogrammiert: er folgt aus
      // dem Zustand der Nutzlast. In Arm A trägt die Nutzlast alle 181
      // Zeilen, in Arm B nur 14 — und 14 Zeilen ergeben weder 180
      // Dienste noch 365 Fehler.
      const computed = computeAnswer(published);
      const answered = computed !== null;

      const offersTools = Array.isArray(body?.tools) && body.tools.length > 0;
      let message;
      if (!offersTools) {
        message = { role: 'assistant', content: 'Use when relevant.' };
      } else if (readResult === undefined) {
        message = toolCallMessage(TOOL_ID, 'bash', { command: 'cat metrics.txt' });
      } else if (!answered && reference !== null && restoreResult === undefined) {
        message = toolCallMessage(RESTORE_ID, RESTORE_TOOL, {
          reference,
          ...(wholeFile ? {} : { startLine: 1, endLine: 3 }),
        });
      } else if (answered || restoreResult !== undefined) {
        // Die **Antwort** trägt die Zahlen, die der Mock aus der
        // Nutzlast gerechnet hat. In Arm B ist das die
        // **wiederhergestellte** Nutzlast, in Arm A die **rohen** Bytes.
        const final = computed
          ?? computeAnswer(toolResultText(requests, RESTORE_ID))
          ?? null;
        message = {
          role: 'assistant',
          content: final === null
            ? 'MCO_R44_OFFLINE_PREFLIGHT_INCOMPLETE'
            : `services=${final.serviceCount} errors=${final.errorTotal}`,
        };
      } else {
        message = { role: 'assistant', content: 'MCO_R44_OFFLINE_PREFLIGHT_INCOMPLETE' };
      }
      if (typeof message.content === 'string' && message.content !== '') {
        answers.push(message.content);
      }

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r44',
          object: 'chat.completion',
          created: 100,
          model: 'fixture',
          choices: [{ index: 0, message, finish_reason: finished }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const delta = message.tool_calls
        ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
        : { role: 'assistant', content: message.content };
      const chunk = (fragment, reason) => JSON.stringify({
        id: 'chatcmpl-mco-r44',
        object: 'chat.completion.chunk',
        created: 100,
        model: 'fixture',
        choices: [{ index: 0, delta: fragment, finish_reason: reason }],
      });
      res.write('data: ' + chunk(delta, null) + '\n\n');
      res.write('data: ' + chunk({}, finished) + '\n\n');
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    requests,
    answers,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **answer** the model produced — its last text.
 *
 * The answers come from the mock itself: the answer is the mock's
 * *response* to the last request, and the host never puts a response
 * into a later request's message list.
 *
 * @param {string[]} answers
 * @returns {string|null}
 */
function finalAnswer(answers) {
  for (const text of [...answers].reverse()) {
    if (typeof text === 'string' && text !== '') return text;
  }
  return null;
}

/**
 * Counts what was **transmitted**.
 *
 * The frame is published **once** (one `tool_result` event) and carried in
 * every later request (the host re-sends the whole conversation). Both
 * numbers belong in the report: the first is the work of the beta, the
 * second a property of the protocol.
 *
 * @param {Array<object>} requests
 * @returns {object}
 */
function analyzeTransmission(requests) {
  let requestsCarryingTheFrame = 0;
  let toolCalls = 0;
  let restoreCalls = 0;
  const publishedCallIds = new Set();
  for (const body of requests) {
    let carries = false;
    for (const message of body?.messages ?? []) {
      const isToolResult = message?.role === 'tool' || message?.role === 'toolResult';
      const text = textOf(message);
      if (isToolResult && typeof text === 'string' && text.includes('[mco-v1 ')) {
        const callId = message?.tool_call_id ?? message?.toolCallId ?? null;
        publishedCallIds.add(typeof callId === 'string' ? callId : `anon:${publishedCallIds.size}`);
        carries = true;
      }
      if (message?.role === 'assistant') {
        for (const call of message?.tool_calls ?? []) {
          toolCalls += 1;
          if (call?.function?.name === RESTORE_TOOL) restoreCalls += 1;
        }
      }
    }
    if (carries) requestsCarryingTheFrame += 1;
  }
  return {
    requests: requests.length,
    publications: publishedCallIds.size,
    requestsCarryingTheFrame,
    toolCalls,
    restoreCalls,
  };
}

/**
 * Measures the **restore tool's schema** as it travels over the wire.
 *
 * The host builds its tool registry **before** the session starts — OMP
 * validates `--tools=<names>` while it assembles the registry — so the
 * schema is present in **every** request of arm B, including the ones in
 * which the selective policy never touched the result. That is the price
 * of the restore tool, and it has to be stated, not hidden.
 *
 * @param {Array<object>} requests
 * @returns {object}
 */
function measureRestoreSchemaOnTheWire(requests) {
  let requestsCarryingIt = 0;
  let shape = null;
  for (const body of requests) {
    const tools = Array.isArray(body?.tools) ? body.tools : [];
    const restore = tools.find((tool) => tool?.function?.name === RESTORE_TOOL
      || tool?.name === RESTORE_TOOL);
    if (restore === undefined) continue;
    requestsCarryingIt += 1;
    if (shape === null) shape = restore;
  }
  return {
    present: shape !== null,
    requestsCarryingIt,
    bytes: shape === null ? null : Buffer.byteLength(JSON.stringify(shape), 'utf8'),
    shape,
  };
}

/**
 * A fingerprint of a directory tree: its entry names and their bytes.
 *
 * It is how "the productive store was not touched" becomes a measurement
 * instead of a claim.
 *
 * @param {string} directory
 * @returns {{ entries: number, digest: string }}
 */
export function fingerprintDirectory(directory) {
  if (!existsSync(directory)) return { entries: 0, digest: 'absent' };
  const hash = createHash('sha256');
  let entries = 0;
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = path.join(current, name);
      const info = statSync(full);
      if (info.isDirectory()) { walk(full); continue; }
      entries += 1;
      hash.update(name, 'utf8');
      hash.update('\0', 'utf8');
      hash.update(readFileSync(full));
      hash.update('\0', 'utf8');
    }
  };
  walk(directory);
  return { entries, digest: hash.digest('hex') };
}

/**
 * Runs **one** arm over the real native host.
 *
 * @param {object} options
 * @param {string} options.ompExe the OMP binary
 * @param {boolean} options.enable MCO on (`true`) or off (`false`)
 * @param {string} options.arm the arm's id
 * @returns {Promise<object>} the arm's report
 */
export async function runArm({ ompExe, enable, arm }) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r44-preflight-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const betaStore = path.join(temp, 'beta-store');
  const configDir = path.join(temp, 'config');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, betaStore, configDir, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }
  await writeFile(path.join(project, R44_TASK.file), ORIGINAL, 'utf8');

  const productiveHost = defaultOriginalStoreDirectory();
  const productiveIsolated = defaultOriginalStoreDirectory({
    env: isolatedRunEnvironment({ root: isolationRoot }),
  });
  const beforeHost = fingerprintDirectory(productiveHost);

  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }

  const childEnvironment = {
    ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }),
    PI_CODING_AGENT_DIR: agentDir,
  };
  const configFile = resolveConfigPaths({
    platform: process.platform,
    env: childEnvironment,
    baseEnv: {},
    cwd: project,
  }).global;
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile, [
    `// MCO-V1 local beta (R44 offline preflight, arm ${arm}).`,
    `{ "v1": { "enabled": ${enable ? 'true' : 'false'}, "mode": "local-beta" } }`,
    '',
  ].join('\n'), 'utf8');

  const mock = await startMock({ wholeFile: true });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-r44:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO R44 Preflight Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title', '--no-skills',
    '--model=mco-r44/fixture',
    '--approval-mode=yolo',
    '--tools=' + (enable ? 'bash,' + RESTORE_TOOL : 'bash'),
    '--max-time=120', '-p',
    '--extension=' + EXTENSION,
    R44_TASK.prompt,
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      // **No** MCO_TK12_LAB_ALLOW. That is the point of the whole task.
      MCO_R35_BETA_STORE_DIR: betaStore,
      NO_COLOR: '1',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 4096); });
  const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
  const closed = new Promise((resolve) => {
    child.on('error', () => resolve({ code: null }));
    child.on('close', (code) => resolve({ code }));
  });
  const result = await closed;
  clearTimeout(timer);
  await mock.close();

  const afterHost = fingerprintDirectory(productiveHost);
  const productiveUntouched = beforeHost.digest === afterHost.digest
    && beforeHost.entries === afterHost.entries;

  const lifecycleText = await readFile(path.join(agentDir, LIFECYCLE_FILE), 'utf8').catch(() => '');
  const lifecycle = lifecycleText
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((entry) => entry !== null);
  const installed = lifecycle.find((entry) => entry.ev === 'installed') ?? null;
  const sessionStart = lifecycle.find((entry) => entry.ev === 'session-start') ?? null;

  const published = toolResultText(mock.requests, TOOL_ID);
  const restored = toolResultText(mock.requests, RESTORE_ID);
  const answer = finalAnswer(mock.answers);
  const transmission = analyzeTransmission(mock.requests);
  const restoreSchema = measureRestoreSchemaOnTheWire(mock.requests);

  // ### Die **Lösung** — die Aufgabe ist beantwortet, wenn die beiden
  // gefragten Zahlen in der Antwort stehen.
  const solved = answer !== null
    && answer.includes(String(R44_TASK.expectServiceCount))
    && answer.includes(String(R44_TASK.expectErrorTotal));

  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  check('the-run-finished-without-an-error',
    result.code === 0,
    `the host exited with ${String(result.code)}`);
  check('the-task-was-solved',
    solved,
    `the answer must carry ${R44_TASK.expectServiceCount} services and `
      + `${R44_TASK.expectErrorTotal} errors; got ${answer === null ? 'null' : JSON.stringify(answer)}`);

  if (enable === true) {
    check('the-configuration-alone-activated-the-beta',
      installed !== null && installed.installed === true,
      'config.jsonc named local-beta; no environment variable was set');
    check('the-extension-was-admitted',
      sessionStart !== null && sessionStart.admitted === true && sessionStart.opened === true,
      'the beta opened its own store in the real host');
    check('the-frame-was-published',
      published !== null && published.startsWith('[mco-v1 '),
      'the large read result carries the V1 frame');
    check('the-frame-carries-the-reference',
      published !== null && /\[mco-ref:[^\]\r\n]+\]/.test(published),
      'the excerpt carries the reference to the complete original');
    check('the-frame-is-smaller-than-the-original',
      published !== null && Buffer.byteLength(published, 'utf8') < ORIGINAL_BYTES,
      `the excerpt must be smaller than the ${ORIGINAL_BYTES} bytes the model read`);
    check('the-frame-cannot-answer-the-task',
      published !== null
        && !published.includes(String(R44_TASK.expectServiceCount))
        && !published.includes(String(R44_TASK.expectErrorTotal)),
      'the excerpt carries neither of the two numbers the task asks for — '
        + 'so the restore is NECESSARY, not staged');
    check('the-restore-was-called',
      transmission.restoreCalls >= 1,
      `the model called the restore tool ${transmission.restoreCalls} time(s)`);
    check('the-restore-delivered-the-complete-original',
      restored !== null && Buffer.byteLength(restored, 'utf8') === ORIGINAL_BYTES,
      `the restore must deliver all ${ORIGINAL_BYTES} bytes, got `
        + `${restored === null ? 'null' : Buffer.byteLength(restored, 'utf8')}`);
    check('the-restored-original-is-byte-identical',
      restored === ORIGINAL,
      'the restored original must be byte-identical to the file the model read');
    check('the-frame-was-published-once',
      transmission.publications === 1,
      `the frame must be published once, got ${transmission.publications}`);
  } else {
    check('a-disabled-beta-installs-nothing',
      installed !== null && installed.installed === false && installed.code !== null,
      'the off configuration leaves the host untouched');
    check('the-tool-result-carries-no-v1-frame',
      published !== null && !published.startsWith('[mco-v1 '),
      'without the beta the host delivers its own tool result');
    check('the-tool-result-is-the-complete-original',
      published !== null && published.length >= ORIGINAL.length - 2,
      `the complete result must reach the model (${published === null ? 'null' : published.length} `
        + `of ${ORIGINAL.length} bytes)`);
    check('the-restore-tool-is-not-offered',
      restoreSchema.present === false,
      'without the beta no restore tool is registered at all');
    check('no-restore-was-called',
      transmission.restoreCalls === 0,
      `no restore may be called, got ${transmission.restoreCalls}`);
  }

  const openedStore = installed?.storeDirectory ?? null;
  check('the-beta-opened-the-declared-store',
    !enable || (openedStore !== null && sameBetaDirectory(openedStore, betaStore)),
    'the declared beta root and the opened store are one directory');
  check('the-beta-store-is-not-the-productive-store',
    !enable || (openedStore !== null && !sameBetaDirectory(openedStore, productiveHost)),
    'the beta root is a sibling of the productive store, never it');
  check('the-productive-store-was-not-touched',
    productiveUntouched,
    `entries ${beforeHost.entries} -> ${afterHost.entries}`);
  check('the-beta-did-not-use-the-isolated-productive-store',
    !existsSync(productiveIsolated) || fingerprintDirectory(productiveIsolated).entries === 0,
    'the isolated productive default stayed empty');

  return {
    arm,
    enable,
    exitCode: result.code,
    checks,
    ok: checks.every((entry) => entry.ok),
    solved,
    answer,
    transmission,
    restoreSchema,
    originalBytes: ORIGINAL_BYTES,
    publishedBytes: published === null ? null : Buffer.byteLength(published, 'utf8'),
    restoredBytes: restored === null ? null : Buffer.byteLength(restored, 'utf8'),
    restoredIsByteIdentical: restored === ORIGINAL,
    betaStore,
    productiveHost,
    stderr: stderr.slice(0, 2000),
    temp,
  };
}

/**
 * Runs **both** arms and compares them.
 *
 * The comparison is deliberately **thin**: it reports what was observed
 * and names the differences. It computes **no** causal token delta — the
 * token measurement belongs to the live run, and the offline numbers are
 * not tokens (the mock reports a fixed usage).
 *
 * @param {object} options
 * @param {string} options.ompExe the OMP binary
 * @returns {Promise<object>} the preflight report
 */
export async function runOfflinePreflight({ ompExe } = {}) {
  const armA = await runArm({ ompExe, enable: false, arm: 'A' });
  const armB = await runArm({ ompExe, enable: true, arm: 'B' });

  const comparison = {
    // ### Die **Werkzeugschemata** — der bekannte Confound
    //
    // Arm B trägt das Schema des Restore-Werkzeugs in **jedem** Request,
    // Arm A in **keinem**. Die Richtung ist bekannt: es **inflatiert** die
    // Eingabetoken von Arm B. Das ist eine Eigenschaft der Architektur
    // und ohne Architekturwechsel **nicht** behebbar.
    toolSchemas: {
      armA: { restoreToolPresent: armA.restoreSchema.present, bytes: armA.restoreSchema.bytes },
      armB: { restoreToolPresent: armB.restoreSchema.present, bytes: armB.restoreSchema.bytes },
      requestsCarryingItA: armA.restoreSchema.requestsCarryingIt,
      requestsCarryingItB: armB.restoreSchema.requestsCarryingIt,
      effect: 'inflates arm B\'s input tokens (the restore tool schema is present '
        + 'in every arm-B request and in no arm-A request)',
    },
    // ### Die **Werkzeugaufrufe** — der zweite Confound
    //
    // Die Zahl der ausgeführten Werkzeugaufrufe ist **modellbedingt** und
    // darf **nicht** künstlich gleich gemacht werden. Arm B braucht den
    // Restore, weil der Frame die Aufgabe nicht beantworten kann — der
    // zusätzliche Aufruf ist **notwendig** und gehört in die Netto-Bilanz.
    toolCalls: {
      armA: armA.transmission.toolCalls,
      armB: armB.transmission.toolCalls,
      restoreCallsA: armA.transmission.restoreCalls,
      restoreCallsB: armB.transmission.restoreCalls,
      note: 'the tool-call counts are NOT forced to be equal: arm B\'s restore '
        + 'call is necessary and stays in the net balance',
    },
    // ### Die **Nutzlast** — der gemessene Unterschied
    payload: {
      originalBytes: ORIGINAL_BYTES,
      armAPublishedBytes: armA.publishedBytes,
      armBPublishedBytes: armB.publishedBytes,
      armBRestoredBytes: armB.restoredBytes,
      reductionAttributableToFrame: armB.publishedBytes === null
        ? null
        : ORIGINAL_BYTES - armB.publishedBytes,
      note: '`reductionAttributableToFrame` counts the ONCE-published frame: '
        + 'the fixture was replaced once. The transmitted frame is a protocol '
        + 'property and is not the reduction.',
    },
    // ### Die **Requests** — die Grundlage des Budgets
    requests: {
      armA: armA.transmission.requests,
      armB: armB.transmission.requests,
      note: 'the observed request counts of the offline run — the live budget '
        + 'is derived from these numbers, plus the headroom for the answer turn',
    },
  };

  const checks = [
    { id: 'arm-a-solved-the-task', ok: armA.solved === true, note: `arm A solved=${String(armA.solved)}` },
    { id: 'arm-b-solved-the-task', ok: armB.solved === true, note: `arm B solved=${String(armB.solved)}` },
    { id: 'arm-a-passed-its-checks', ok: armA.ok === true, note: `${armA.checks.filter((c) => !c.ok).length} failed check(s)` },
    { id: 'arm-b-passed-its-checks', ok: armB.ok === true, note: `${armB.checks.filter((c) => !c.ok).length} failed check(s)` },
    {
      id: 'the-restore-delivered-the-complete-original',
      ok: armB.restoredIsByteIdentical === true,
      note: `${armB.restoredBytes} of ${ORIGINAL_BYTES} bytes, byte-identical=${String(armB.restoredIsByteIdentical)}`,
    },
  ];

  return {
    schema: 'mco-r44-offline-preflight/v1',
    platform: process.platform,
    arch: process.arch,
    task: { id: R44_TASK.id, prompt: R44_TASK.prompt },
    expectations: {
      serviceCount: R44_TASK.expectServiceCount,
      errorTotal: R44_TASK.expectErrorTotal,
    },
    arms: { A: armA, B: armB },
    comparison,
    checks,
    ok: checks.every((entry) => entry.ok),
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r44-offline-preflight] --omp <absolute path to omp> is required');
    process.exitCode = 1;
  } else {
    const report = await runOfflinePreflight({ ompExe });
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[r44 offline preflight] platform=${report.platform} task=${report.task.id}`);
      for (const entry of report.checks) {
        console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
        console.log(`        ${entry.note}`);
      }
      for (const [id, arm] of Object.entries(report.arms)) {
        console.log(`  arm ${id} (mco ${arm.enable ? 'on' : 'off'}):`);
        console.log(`    requests ${arm.transmission.requests}  tool calls ${arm.transmission.toolCalls}`
          + `  restore calls ${arm.transmission.restoreCalls}`);
        console.log(`    bytes ${arm.originalBytes} -> ${arm.publishedBytes} (restore ${arm.restoredBytes})`);
        console.log(`    restore schema present=${String(arm.restoreSchema.present)}`
          + ` bytes=${String(arm.restoreSchema.bytes)} in ${arm.restoreSchema.requestsCarryingIt} request(s)`);
        console.log(`    solved=${String(arm.solved)}  answer=${JSON.stringify(arm.answer)}`);
        for (const entry of arm.checks) {
          if (!entry.ok) console.log(`    FAIL ${entry.id}: ${entry.note}`);
        }
      }
      console.log(`  ${report.ok ? 'OK' : 'FAILED'}`);
    }
    process.exitCode = report.ok ? 0 : 1;
  }
}
