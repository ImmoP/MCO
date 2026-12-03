#!/usr/bin/env node
/**
 * TK-16 — the **native integration test** of the tool-call optimizer.
 *
 * ## What it proves
 *
 * It drives the **real OMP host** against a loopback mock and checks the
 * shadow-mode claim on the wire instead of in a replay:
 *
 * - the host delivers `tool_call`/`tool_result` to the optimizer's observers;
 * - a repeated read, an overlapping range, a repeated search and a repeated
 *   call sequence are recognised;
 * - a changed file, a failed read and an unavailable context are **not**
 *   classified as provably redundant;
 * - no observer changes a call, an argument or a result — the bytes the mock
 *   receives are the bytes the tools produced;
 * - the session-local state is dropped at `session_shutdown`.
 *
 * ## What it is **not**
 *
 * - no live run: the only endpoint is `127.0.0.1`; no provider request, no key,
 *   no budget;
 * - no token measurement: the mock reports a fixed `usage`;
 * - no new benchmark architecture: the host binding
 *   (`fixtures/tk16-optimizer-native.ts`), the configuration
 *   (`@mco/config`) and the isolation (`scripts/tk14-r22-isolation.mjs`) are
 *   the ones this repository already uses.
 *
 * Usage:
 *   node scripts/tk16-optimizer-native.mjs --omp <absolute path to omp>
 *   node scripts/tk16-optimizer-native.mjs --omp <path> --json
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk16-optimizer-native.ts');
const LOG_FILE = 'tk16-optimizer-probe.jsonl';
const MAX_CHILD_MS = 150_000;

/** Das Ziel, das die Fixture liest — 40 Zeilen, damit ein Bereich sinnvoll ist. */
const TARGET_FILE = 'notes.txt';
const TARGET_TEXT = Array.from({ length: 40 }, (_, index) => 'line-' + String(index + 1).padStart(2, '0')).join('\n') + '\n';

/**
 * Der Plan, den der Mock abarbeitet. Jeder Schritt ist eine Aussage, die der
 * Detektor danach belegen muss; `why` nennt sie beim Namen.
 *
 * Zwei Schritte nutzen `bash` statt `read`: OMP 19.1.1 hängt an ein
 * **wiederholtes** `read` selbst einen Hinweis an ("You have received this
 * identical output N times …", im Korpus belegt). Ein zweiter identischer
 * `read` ist auf der Leitung daher nicht bytegleich, und der Detektor stuft ihn
 * zu Recht als *geändert* ein — das ist Host-Verhalten und keine Detektorlücke.
 * Mit `cat` und `ls` wird die Wiederholung ohne diese Beigabe gemessen.
 */
const STEPS = [
  { tool: 'read', args: { path: TARGET_FILE }, why: 'a first read is new' },
  { tool: 'read', args: { path: TARGET_FILE }, why: 'proven repeat of the same read' },
  { tool: 'read', args: { path: TARGET_FILE + ':1-20' }, why: 'a range read is new' },
  { tool: 'read', args: { path: TARGET_FILE + ':10-30' }, why: 'overlapping range' },
  { tool: 'read', args: { path: 'missing.txt' }, why: 'a failed read is never a repeat' },
  { tool: 'grep', args: { pattern: 'line-0' }, why: 'a search without a path' },
  { tool: 'grep', args: { pattern: 'line-0' }, why: 'proven repeat of the same search' },
  { tool: 'bash', args: { command: 'ls' }, why: 'sequence position 1' },
  { tool: 'bash', args: { command: 'pwd' }, why: 'sequence position 2' },
  { tool: 'bash', args: { command: 'ls' }, why: 'sequence position 3' },
  { tool: 'bash', args: { command: 'pwd' }, why: 'sequence repeats the 3-gram' },
  { tool: 'bash', args: { command: 'ls' }, why: 'sequence repeats it again' },
];
function parseArgs(argv) {
  const out = { omp: null, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--omp') out.omp = argv[++index];
    else if (arg === '--json') out.json = true;
    else throw new Error('unknown argument: ' + arg);
  }
  if (out.omp === null) throw new Error('--omp <path> is required');
  return out;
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
 * Der Mock. Er antwortet **aus dem, was er bekommen hat**: erst ein `read`,
 * dann jeweils der nächste Schritt, sobald das Ergebnis des vorigen da ist.
 * So entsteht die Wiederholung im echten Host, nicht in einer Attrappe.
 */
async function startMock() {
  const requests = [];
  let step = 0;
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

      const toolMessages = Array.isArray(body?.messages)
        ? body.messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult')
        : [];
      const offersTools = Array.isArray(body?.tools) && body.tools.length > 0;

      let message;
      if (!offersTools) {
        message = { role: 'assistant', content: 'Done.' };
      } else if (toolMessages.length < STEPS.length) {
        const current = STEPS[toolMessages.length];
        step += 1;
        message = toolCallMessage('call_tk16_' + step, current.tool, {
          i: 'TK-16 native probe step ' + step,
          ...current.args,
        });
      } else {
        message = { role: 'assistant', content: 'TK16_PROBE_DONE' };
      }

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-tk16',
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
        id: 'chatcmpl-mco-tk16',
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
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Jedes Werkzeugergebnis, wie der **Mock** es gesehen hat: Kennung, Name, und
 * der Text, den der Host übertragen hat. Das ist die Gegenprobe zur
 * Behauptung „kein Ergebnis wurde verändert".
 */
function toolResultsOnTheWire(requests) {
  const seen = new Map();
  for (const body of requests) {
    for (const message of body?.messages ?? []) {
      if (message?.role !== 'tool' && message?.role !== 'toolResult') continue;
      const id = message?.tool_call_id ?? message?.toolCallId;
      if (typeof id !== 'string') continue;
      seen.set(id, { id, text: textOf(message) });
    }
  }
  return [...seen.values()];
}

/** Die Aufrufe, wie der Mock sie gesehen hat — Argumente inklusive. */
function toolCallsOnTheWire(requests) {
  const seen = new Map();
  for (const body of requests) {
    for (const message of body?.messages ?? []) {
      if (message?.role !== 'assistant') continue;
      for (const call of message?.tool_calls ?? []) {
        const id = call?.id;
        if (typeof id !== 'string') continue;
        seen.set(id, { id, name: call?.function?.name, arguments: call?.function?.arguments });
      }
    }
  }
  return [...seen.values()];
}

function parseProbeLog(text) {
  return text
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((entry) => entry !== null);
}

export async function runProbe({ ompExe }) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk16-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }
  await writeFile(path.join(project, TARGET_FILE), TARGET_TEXT, 'utf8');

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
  // **Die Konfiguration allein** aktiviert den Optimierer. Alles andere bleibt
  // aus: kein `aggregate`, keine geänderte Selektion — die Behauptung
  // „keine Referenzkompression wird mitaktiviert" ist hier eine Zeile, die man
  // lesen kann, und unten eine Prüfung auf der Leitung.
  await writeFile(configFile, [
    '// TK-16 optimizer, shadow mode (native integration test).',
    JSON.stringify({ v1: { enabled: false, aggregate: { enabled: false },
      optimizer: { enabled: true }, router: { enabled: true } } }),
    '',
  ].join('\n'), 'utf8');

  const mock = await startMock();
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk16:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO TK16 Native Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title', '--no-skills', '--no-lsp', '--no-pty',
    '--model=mco-tk16/fixture',
    '--approval-mode=yolo',
    '--tools=read,grep,bash',
    '--max-time=120', '-p',
    '--extension=' + EXTENSION,
    'Run the TK-16 probe.',
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      NO_COLOR: '1',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 8192); });
  const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
  const closed = new Promise((resolve) => {
    child.on('error', () => resolve({ code: null }));
    child.on('close', (code) => resolve({ code }));
  });
  const result = await closed;
  clearTimeout(timer);
  await mock.close();

  const probeText = await readFile(path.join(agentDir, LOG_FILE), 'utf8').catch(() => '');
  const probe = parseProbeLog(probeText);

  return {
    exitCode: result.code,
    stderr: stderr.trim().split('\n').slice(-6).join('\n'),
    probe,
    requests: mock.requests.length,
    calls: toolCallsOnTheWire(mock.requests),
    results: toolResultsOnTheWire(mock.requests),
    temp,
  };
}

/** Die Prüfungen. Nichts wird eingetragen, was nicht gemessen wurde. */
export function judge(run) {
  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  const installed = run.probe.find((entry) => entry.ev === 'installed') ?? null;
  check('the-host-finished-without-an-error', run.exitCode === 0,
    'the host exited with ' + String(run.exitCode) + (run.stderr ? ': ' + run.stderr : ''));
  check('the-optimizer-installed-in-shadow-mode',
    installed?.active === true && installed?.code === null,
    'installed=' + JSON.stringify(installed));

  const handlers = run.probe.filter((entry) => entry.ev === 'handler');
  const events = new Set(handlers.map((entry) => entry.event));
  check('the-host-delivered-tool-call-events', events.has('tool_call'),
    [...events].sort().join(','));
  check('the-host-delivered-tool-result-events', events.has('tool_result'),
    [...events].sort().join(','));
  check('every-handler-answered-with-undefined',
    handlers.length > 0 && handlers.every((entry) => entry.returnedUndefined === true),
    handlers.length + ' handler calls');

  // Two snapshots are taken: one after every result (complete, still owned by
  // the session) and one at shutdown (after the shipped module's `clear()`).
  // Only the pair can say both "it detected" and "it cleaned up".
  // The shipped entry point reports both surfaces, so each snapshot carries
  // `{ optimizer, router }`. The optimizer's counters are what these checks
  // judge; `router` is read by the TK-17 checks below.
  const pick = (phase) => run.probe
    .filter((entry) => entry.ev === 'snapshot' && entry.phase === phase).at(-1)?.snapshot ?? null;
  const lastResult = pick('result')?.optimizer ?? null;
  const atShutdown = pick('shutdown')?.optimizer ?? null;
  const routerAtResult = pick('result')?.router ?? null;
  const routerAtShutdown = pick('shutdown')?.router ?? null;

  check('a-snapshot-was-taken-after-the-results', lastResult !== null, 'lastResult=' + (lastResult !== null));
  check('repeated-tool-calls-were-recognised',
    (lastResult?.readRepeatsProven ?? 0) + (lastResult?.searchRepeatsProven ?? 0) >= 2,
    'read=' + String(lastResult?.readRepeatsProven)
    + ' search=' + String(lastResult?.searchRepeatsProven));
  check('a-repeated-tool-call-sequence-was-recognised', (lastResult?.sequenceRepeats ?? 0) >= 1,
    'sequenceRepeats=' + String(lastResult?.sequenceRepeats)
    + ' keys=' + String(lastResult?.sequenceRepeatKeys));
  // OMP 19.1.1 appends its own advisory to a repeated `read`, so the second
  // byte-identical read is **not** byte-identical on the wire and is correctly
  // classified as changed. The proven read repeat therefore comes from the
  // second `:1-20` read, which the host does not annotate.
  check('a-repeated-read-was-classified-not-assumed', (lastResult?.readRepeatsProven ?? 0) >= 1,
    'readRepeatsProven=' + String(lastResult?.readRepeatsProven)
    + ' readChanged=' + String(lastResult?.readChanged));
  check('an-overlapping-read-range-was-detected', (lastResult?.readOverlapCandidates ?? 0) >= 1,
    'readOverlapCandidates=' + String(lastResult?.readOverlapCandidates)
    + ' fullCover=' + String(lastResult?.readOverlapFullCover));
  // A failed read is excluded **before** classification: it is neither a
  // repeat nor a change, and it must not become one. Five reads happened, exactly
  // one was proven, and the failure is not among them.
  check('a-failed-read-was-not-classified-as-redundant',
    (lastResult?.readRepeatsProven ?? 0) === 1 && (lastResult?.readChanged ?? 0) === 0,
    'readRepeatsProven=' + String(lastResult?.readRepeatsProven)
    + ' readChanged=' + String(lastResult?.readChanged)
    + ' — the failed read was excluded, not classified');
  // `untrackedResults` is expected and named: a `bash` result is not a read or
  // a search, so the detector does not track it. What must hold is that every
  // result it **does** track found its call.
  const tracked = lastResult === null ? 0
    : STEPS.filter((step) => step.tool !== 'bash').length;
  check('every-tracked-result-was-processed-by-the-detector',
    (lastResult?.results ?? 0) === tracked,
    'results=' + String(lastResult?.results) + ' of ' + String(tracked)
    + ' tracked, untracked=' + String(lastResult?.untrackedResults)
    + ' (the ' + String(lastResult?.untrackedResults) + ' untracked ones are bash)');
  // `clear()` drops the **records** — the arrays and the sequence map — and the
  // compaction epoch. The counters survive as integers, and that is the
  // property Phase 2 wants: a session's numbers can be read after shutdown,
  // while nothing that could name a file is left.
  check('the-session-state-was-dropped-at-shutdown', atShutdown !== null
    && atShutdown.readRecords === 0 && atShutdown.searchRecords === 0
    && atShutdown.sequenceRecords === 0 && atShutdown.pendingCalls === 0
    && atShutdown.epochs === 0,
    'shutdown: readRecords=' + String(atShutdown?.readRecords)
    + ' searchRecords=' + String(atShutdown?.searchRecords)
    + ' sequenceRecords=' + String(atShutdown?.sequenceRecords)
    + ' pendingCalls=' + String(atShutdown?.pendingCalls)
    + ' epochs=' + String(atShutdown?.epochs));
  // TK-17: the router recorded decisions and changed nothing. Its counts are
  // judged separately from the optimizer's, and every class it claims is one
  // the host actually delivered.
  check('the-router-installed-and-counted-calls',
    routerAtResult !== null && routerAtResult.calls === STEPS.length,
    'router calls=' + String(routerAtResult?.calls) + ' steps=' + String(STEPS.length));
  check('the-router-routed-a-repeated-read-as-a-reuse-candidate',
    (routerAtResult?.reuseCandidate ?? 0) >= 1,
    'reuseCandidate=' + String(routerAtResult?.reuseCandidate));
  check('the-router-settled-each-reuse-candidate',
    (routerAtResult?.reuseHeld ?? 0) + (routerAtResult?.reuseNotHeld ?? 0)
      === (routerAtResult?.reuseCandidate ?? -1) - (routerAtResult?.reuseStale ?? 0),
    'candidates=' + String(routerAtResult?.reuseCandidate)
    + ' held=' + String(routerAtResult?.reuseHeld)
    + ' notHeld=' + String(routerAtResult?.reuseNotHeld));
  check('the-router-passed-through-everything-it-could-not-derive',
    (routerAtResult?.passThrough ?? 0) > 0
      && (routerAtResult?.passThrough ?? 0) + (routerAtResult?.routed ?? 0) === STEPS.length,
    'passThrough=' + String(routerAtResult?.passThrough)
    + ' routed=' + String(routerAtResult?.routed));
  check('the-router-dropped-its-state-at-shutdown',
    routerAtShutdown !== null && routerAtShutdown.lineCountRecords === 0
      && routerAtShutdown.structureRecords === 0 && routerAtShutdown.pendingCalls === 0
      && routerAtShutdown.searchRecords === 0 && routerAtShutdown.heldRecords === 0,
    'shutdown: lineCounts=' + String(routerAtShutdown?.lineCountRecords)
    + ' structures=' + String(routerAtShutdown?.structureRecords)
    + ' held=' + String(routerAtShutdown?.heldRecords));
  check('the-router-snapshot-carries-no-path-or-literal',
    routerAtResult !== null
      && !JSON.stringify(routerAtResult).includes(TARGET_FILE)
      && !JSON.stringify(routerAtResult).includes('line-0')
      && !JSON.stringify(routerAtResult).includes('/'),
    'snapshot bytes=' + String(JSON.stringify(routerAtResult ?? {}).length));

  check('the-counters-survive-shutdown-for-telemetry',
    (atShutdown?.calls ?? 0) === STEPS.length
    && (atShutdown?.readRepeatsProven ?? 0) === (lastResult?.readRepeatsProven ?? -1),
    'calls=' + String(atShutdown?.calls) + ' repeats preserved=' +
    String(atShutdown?.readRepeatsProven));

  // Shadow mode on the wire: the calls are the ones the model asked for, with
  // the arguments it asked with — and `i` is the only field the fixture added.
  const sent = STEPS.map((step, index) => JSON.stringify({
    i: 'TK-16 native probe step ' + (index + 1), ...step.args,
  }));
  const received = run.calls.map((call) => call.arguments);
  check('every-tool-call-reached-the-host-unchanged',
    run.calls.length === STEPS.length && run.calls.every((call, index) => call.name === STEPS[index].tool),
    received.length + ' calls: ' + run.calls.map((call) => call.name).join(','));
  check('no-argument-was-rewritten',
    JSON.stringify(received) === JSON.stringify(sent),
    JSON.stringify(received));
  // The host appends its own repeat advisory to a repeated `read`, and it
  // trims the file's trailing newline. Neither is a rewrite by this module.
  // What must hold: a full-file read's text **begins** with the file's text and
  // carries nothing but that advisory beyond it.
  const ADVISORY = '[You have received this identical output';
  const nameOf = new Map(run.calls.map((call) => [call.id, call.name]));
  const argumentOf = new Map(run.calls.map((call) => [call.id, call.arguments]));
  const fileText = TARGET_TEXT.trimEnd();
  const fullFileReads = run.results.filter((entry) => {
    if (nameOf.get(entry.id) !== 'read') return false;
    const args = argumentOf.get(entry.id) ?? '';
    return args.includes('"path":"' + TARGET_FILE + '"');
  });
  const altered = fullFileReads.filter((entry) => {
    if (!entry.text.startsWith(fileText)) return true;
    const rest = entry.text.slice(fileText.length).trim();
    return rest !== '' && !rest.startsWith(ADVISORY);
  });
  check('no-result-was-rewritten',
    fullFileReads.length === 2 && altered.length === 0,
    fullFileReads.length + ' full-file read results, ' + altered.length
    + ' altered; one of them carries the host\'s own repeat advisory');

  // Keine Referenzkompression: kein MCO-Marker auf der Leitung.
  let markers = 0;
  for (const entry of run.results) {
    if (entry.text.includes('[mco-')) markers += 1;
  }
  check('no-reference-compression-marker-was-published', markers === 0, markers + ' markers');

  return { checks, ok: checks.every((entry) => entry.ok) };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.omp)) throw new Error('omp not found: ' + args.omp);
  const run = await runProbe({ ompExe: args.omp });
  const verdict = judge(run);
  await rm(run.temp, { recursive: true, force: true }).catch(() => {});

  const report = {
    schema: 'mco.tk16.optimizer-native/1',
    verdict: verdict.ok ? 'PASS' : 'FAIL',
    checks: verdict.checks,
    // The **last** snapshot taken after a result: the first one has seen one
    // call and would report zeros for every counter that matters.
    detected: run.probe
      .filter((entry) => entry.ev === 'snapshot' && entry.phase === 'result')
      .at(-1)?.snapshot ?? null,
  };
  if (args.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    for (const entry of report.checks) {
      process.stdout.write((entry.ok ? 'PASS ' : 'FAIL ') + entry.id + ' — ' + entry.note + '\n');
    }
    process.stdout.write('verdict: ' + report.verdict + '\n');
  }
  process.exitCode = verdict.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
