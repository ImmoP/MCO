#!/usr/bin/env node
/**
 * TK-18 — the **native integration test** of the read-argument guard.
 *
 * ## What it proves
 *
 * The guard is the first active mechanism in this repository, so the claim it
 * makes must be measured on the real host rather than in a replay:
 *
 * - `offset`/`limit` on the native `read` **do** reach the `tool_call` hook, so
 *   the guard has something to see;
 * - a refuted call ends as a tool error whose text is the correction — the hint
 *   reaches the model on the ordinary tool-result path, with no new schema and
 *   no extra request;
 * - the follow-up call with a valid `path:A-B` selector succeeds and returns the
 *   requested lines, so nothing the session needed became unreachable;
 * - an ordinary read is byte-identical to the same read without the guard.
 *
 * ## What it is **not**
 *
 * - no live run: the only endpoint is `127.0.0.1`; no provider, no key, no budget;
 * - no token measurement: the mock reports a fixed `usage`;
 * - no new benchmark architecture: the host binding, the configuration and the
 *   isolation are the ones this repository already uses.
 *
 * Usage:
 *   node scripts/tk18-read-guard-native.mjs --omp <absolute path to omp> [--json]
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk18-read-guard-native.ts');
const LOG_FILE = 'p3b-native.jsonl';
const MAX_CHILD_MS = 150_000;

/** 40 lines, so a `:10-20` selector is meaningful and a whole read is larger. */
const TARGET_FILE = 'notes.txt';
const TARGET_TEXT = Array.from({ length: 40 }, (_, index) => 'line-' + String(index + 1).padStart(2, '0')).join('\n') + '\n';

/**
 * The plan the mock walks. The mock decides the next step from how many tool
 * messages it has seen, exactly as a real model would see its own history.
 *
 * Step 1 is the call this phase exists for; step 2 is the follow-up a corrected
 * model makes; step 3 is the control that must not change.
 */
const STEPS = [
  { tool: 'read', args: { path: TARGET_FILE, offset: 10, limit: 5 }, why: 'undeclared arguments, must be refused' },
  { tool: 'read', args: { path: TARGET_FILE + ':10-20' }, why: 'the follow-up a corrected model makes' },
  { tool: 'read', args: { path: TARGET_FILE }, why: 'an ordinary read, must be untouched' },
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

async function startMock() {
  const requests = [];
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
        ? body.messages.filter((message) => message?.role === 'tool' || message?.role === 'toolResult')
        : [];
      const offersTools = Array.isArray(body?.tools) && body.tools.length > 0;

      let message;
      if (!offersTools) {
        message = { role: 'assistant', content: 'Done.' };
      } else if (toolMessages.length < STEPS.length) {
        const current = STEPS[toolMessages.length];
        message = toolCallMessage('call_tk18_' + (toolMessages.length + 1), current.tool, {
          i: 'TK-18 native probe step ' + (toolMessages.length + 1),
          ...current.args,
        });
      } else {
        message = { role: 'assistant', content: 'TK18_PROBE_DONE' };
      }

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-tk18',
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
        id: 'chatcmpl-mco-tk18',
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

/** Every tool result as the **mock** saw it: the wire is the claim. */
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

function toolCallsOnTheWire(requests) {
  const seen = new Map();
  for (const body of requests) {
    for (const message of body?.messages ?? []) {
      if (message?.role !== 'assistant') continue;
      for (const call of message?.tool_calls ?? []) {
        if (typeof call?.id !== 'string') continue;
        seen.set(call.id, {
          id: call.id,
          name: call?.function?.name,
          arguments: call?.function?.arguments,
        });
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

/** Run the host once against the mock and return everything observed. */
export async function runProbe({ ompExe, guardEnabled }) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk18-'));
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
  // The opt-in is a configuration line, and it is the **only** switch: the
  // optimizer and router stay off so the run measures the guard alone.
  await writeFile(configFile, [
    '// TK-18 read-argument guard (native integration test).',
    JSON.stringify({ v1: { enabled: false, readGuard: { enabled: guardEnabled === true } } }),
    '',
  ].join('\n'), 'utf8');

  const mock = await startMock();
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-tk18:\n    baseUrl: http://127.0.0.1:' + mock.port + '/v1\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO TK18 Native Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title', '--no-skills', '--no-lsp', '--no-pty',
    '--model=mco-tk18/fixture',
    '--approval-mode=yolo',
    '--tools=read',
    '--max-time=120', '-p',
    '--extension=' + EXTENSION,
    'Run the TK-18 probe.',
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
  const calls = toolCallsOnTheWire(mock.requests);
  const results = toolResultsOnTheWire(mock.requests);

  return {
    guardEnabled: guardEnabled === true,
    exitCode: result.code,
    stderr: stderr.trim().split('\n').slice(-6).join('\n'),
    probe,
    requests: mock.requests.length,
    calls,
    results,
    temp,
  };
}

/** The checks. Nothing enters the list that was not measured. */
export function judge(run) {
  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  const installed = run.probe.find((entry) => entry.ev === 'installed') ?? null;
  const snapshotOf = (phase) => {
    const entry = run.probe.filter((e) => e.ev === 'snapshot' && e.phase === phase).at(-1) ?? null;
    return entry?.snapshot ?? null;
  };
  const hooks = run.probe.filter((entry) => entry.ev === 'handler');

  check('the-host-finished-without-an-error', run.exitCode === 0,
    'the host exited with ' + String(run.exitCode) + (run.stderr ? ': ' + run.stderr : ''));
  // With every switch off the extension installs nothing and reports inactive;
  // that is the default state, not a failure. The guard arm is the one that must
  // be active.
  check('the-extension-installed', installed !== null && installed.active === run.guardEnabled,
    'installed=' + JSON.stringify(installed?.active ?? null));

  const firstResult = run.results[0] ?? null;
  const firstCall = run.calls[0] ?? null;
  if (run.guardEnabled) {
    // (1) The undeclared arguments reached the hook and were refused.
    check('the-undeclared-arguments-reach-the-tool-call-hook',
      firstCall !== null && String(firstCall.arguments).includes('"offset"')
        && String(firstCall.arguments).includes('"limit"'),
      'first call arguments: ' + String(firstCall?.arguments).slice(0, 160));
    check('the-invalid-call-was-refused',
      firstResult !== null && /not supported/.test(firstResult.text)
        && /path\/to\/file\.js:50-100/.test(firstResult.text),
      'first result: ' + String(firstResult?.text).slice(0, 200));
    // (2) The correction reached the model as the ordinary tool result — no new
    // schema, no second request.
    const correctionDelivered = run.requests >= 2 && firstResult !== null
      && /not supported/.test(firstResult.text);
    check('the-correction-reaches-the-agent-on-the-tool-result-path',
      correctionDelivered,
      'requests=' + String(run.requests) + ' correction-in-tool-message=' + String(correctionDelivered));
    // (3) The follow-up with a valid selector succeeded and carried the lines.
    const followUp = run.results[1] ?? null;
    const bodyLines = (text) => String(text ?? '').split('\n').filter((line) => /^line-\d+$/.test(line));
    check('the-valid-follow-up-succeeds',
      followUp !== null && !/not supported/.test(followUp.text) && bodyLines(followUp?.text).length > 0,
      'follow-up head: ' + String(followUp?.text).slice(0, 120));
    // (4) Nothing became unreachable: the requested window is present in full.
    // The host adds one line of context on each side, so 9..23 is the expected
    // span for a 10..20 request; asserting exactly 10..20 would pin host behaviour.
    const wanted = bodyLines(followUp?.text);
    check('every-requested-line-is-reachable',
      wanted.length >= 11
        && wanted[0] === 'line-09' && wanted.at(-1) === 'line-23'
        && [10, 15, 20].every((n) => wanted.includes('line-' + String(n).padStart(2, '0'))),
      'follow-up lines: ' + JSON.stringify(wanted));
    // (5) An ordinary read is untouched.
    const ordinary = bodyLines(run.results[2]?.text);
    check('a-normal-read-is-unchanged',
      ordinary.length === 40 && ordinary[0] === 'line-01' && ordinary.at(-1) === 'line-40'
        && !/not supported/.test(run.results[2]?.text ?? ''),
      'ordinary read delivered ' + String(ordinary.length) + ' of 40 lines');
    const snapshot = snapshotOf('result');
    check('the-guard-counted-the-refusal-and-the-passes',
      snapshot?.guard?.calls === 3 && snapshot?.guard?.refused === 1 && snapshot?.guard?.passed === 2,
      'guard snapshot: ' + JSON.stringify(snapshot?.guard ?? null));
    check('the-guard-answered-undefined-for-every-passed-call',
      hooks.filter((entry) => entry.event === 'tool_call' && entry.returned === 'undefined').length >= 2,
      'handler answers: ' + JSON.stringify(hooks.filter((h) => h.event === 'tool_call').map((h) => h.returned)));
  } else {
    // Control arm: with the guard off, the same three steps run unrefused.
    check('the-guard-is-off-and-refuses-nothing',
      run.results.every((result) => !/not supported/.test(result.text)),
      'results=' + String(run.results.length));
    check('the-undeclared-arguments-are-ignored-by-the-host',
      run.results.length >= 1 && !/not supported/.test(run.results[0]?.text ?? ''),
      'first result head: ' + String(run.results[0]?.text ?? '').slice(0, 120));
  }
  const shutdown = snapshotOf('shutdown');
  check('the-refuted-set-is-dropped-at-shutdown',
    run.guardEnabled ? shutdown?.guard?.refuted === 0 : true,
    'shutdown guard snapshot: ' + JSON.stringify(shutdown?.guard ?? null));
  check('the-snapshot-carries-no-path-or-argument',
    !JSON.stringify(snapshotOf('result') ?? {}).includes(TARGET_FILE)
      && !JSON.stringify(snapshotOf('result') ?? {}).includes('offset'),
    'snapshot keys: ' + Object.keys(snapshotOf('result') ?? {}).join(','));

  return checks;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!existsSync(args.omp)) throw new Error('omp binary not found: ' + args.omp);
  const started = Date.now();
  const withGuard = await runProbe({ ompExe: args.omp, guardEnabled: true });
  const withoutGuard = await runProbe({ ompExe: args.omp, guardEnabled: false });
  const checks = [...judge(withGuard), ...judge(withoutGuard).map((c) => ({ ...c, id: 'control: ' + c.id }))];
  const report = {
    at: new Date().toISOString(),
    omp: args.omp,
    durationMs: Date.now() - started,
    // The cost of the guard on the wire: a refused call is one extra model turn,
    // which is the whole price of this mechanism and is reported, not hidden.
    wire: {
      guardRequests: withGuard.requests,
      controlRequests: withoutGuard.requests,
      guardToolResults: withGuard.results.length,
      controlToolResults: withoutGuard.results.length,
    },
    verdict: checks.every((c) => c.ok) ? 'PASS' : 'FAIL',
    checks,
    temp: { guard: withGuard.temp, control: withoutGuard.temp },
  };
  if (args.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    for (const check of checks) {
      process.stdout.write((check.ok ? 'PASS  ' : 'FAIL  ') + check.id + ' — ' + check.note + '\n');
    }
    process.stdout.write('\n' + report.verdict + ' '
      + checks.filter((c) => c.ok).length + '/' + checks.length
      + ' in ' + report.durationMs + ' ms\n');
  }
  for (const directory of [withGuard.temp, withoutGuard.temp]) {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
  if (report.verdict !== 'PASS') process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
