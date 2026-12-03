#!/usr/bin/env node
/**
 * TK-14/R29 — offline intent probe runner.
 *
 * **Question.** Which task intention is really available at the moment the
 * OMP `tool_result` hook runs? The R29 architecture depends on the answer:
 * the selection must not need an additional LLM call, so the intention has
 * to come from the host.
 *
 * **Method.** The real, pinned OMP runtime is started against a **loopback
 * mock** on 127.0.0.1. The mock is the model: it answers with a tool call
 * and never with a tool result. The probe extension records the *shape* of
 * the events the host delivers — never their payload — and the runner turns
 * the records into a content-free answer.
 *
 * **Boundaries.** No provider request, no credential, no user store, no
 * budget, no live benchmark. The OMP child gets an isolated agent directory
 * and an isolated per-user environment. `RELEASE_TRUST_BASIS` is not touched.
 *
 * Usage:
 *   node scripts/tk14-r29-intent-probe.mjs [--omp <absolute path to omp>] [--json]
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { QUALIFIED_OMP_VERSIONS } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import { reasoningDeclaration } from './tk14-model-capability.mjs';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r29-intent-probe.ts');
const RECORD_FILE = 'tk14-r29-intent-probe.jsonl';
const TOOL_ID = 'call_mco_r29_probe_0001';
const MAX_CHILD_MS = 120_000;

/** The fixture the bash tool writes: 400 lines, so the result is eligible. */
const FIXTURE_LINES = 400;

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
 * Answers one provider request. The host asks for a **stream**, so the
 * answer is an SSE stream; a plain JSON body would be parsed as an empty
 * turn and the agent would loop without ever executing a tool.
 */
function reply(res, body, message) {
  const finished = message.tool_calls ? 'tool_calls' : 'stop';
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      id: 'chatcmpl-mco-r29-probe',
      object: 'chat.completion',
      created: 100,
      model: 'fixture',
      choices: [{ index: 0, message, finish_reason: finished }],
      usage: { prompt_tokens: 8, completion_tokens: 4, total_tokens: 12 },
    }));
    return;
  }
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  const chunk = (fragment, reason) => JSON.stringify({
    id: 'chatcmpl-mco-r29-probe',
    object: 'chat.completion.chunk',
    created: 100,
    model: 'fixture',
    choices: [{ index: 0, delta: fragment, finish_reason: reason }],
  });
  res.write('data: ' + chunk(message.tool_calls
    ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
    : { role: 'assistant', content: message.content }, null) + '\n\n');
  res.write('data: ' + chunk({}, finished) + '\n\n');
  res.end('data: [DONE]\n\n');
}

/**
  * The loopback mock. It answers with exactly one tool call and then a
  * final assistant message; it never produces a tool result.
  */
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
      const tools = Array.isArray(body?.messages)
        ? body.messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult')
        : [];
      const message = tools.length === 0
        ? toolCallMessage(TOOL_ID, 'bash', { command: 'node probe-fixture.mjs' })
        : { role: 'assistant', content: 'MCO_R29_PROBE_COMPLETE' };
      reply(res, body, message);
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

/** The environment of the OMP child: allow-listed, with an isolated per-user tree. */
function safeEnv(agentDir, isolationRoot) {
  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }
  return {
    ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }),
    PI_CODING_AGENT_DIR: agentDir,
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
    NO_COLOR: '1',
  };
}

/**
 * The answer this probe produces. Every field is a shape or a count — never
 * a payload.
 */
export function summarizeIntentProbe(records) {
  const before = records.filter((r) => r?.kind === 'before_agent_start');
  const toolResults = records.filter((r) => r?.kind === 'tool_result');
  const first = toolResults[0] ?? null;
  const prompt = before.length > 0 ? before[before.length - 1] : null;
  const inputKeys = first ? Object.keys(first.inputShape ?? {}) : [];
  return {
    beforeAgentStartCount: before.length,
    beforeAgentStartReasons: [...new Set(before.map((r) => r.reason ?? null))],
    toolResultCount: toolResults.length,
    toolResultEventKeys: first ? first.eventKeys : [],
    toolResultCtxKeys: first ? first.ctxKeys : [],
    toolResultCtxOwnKeys: first ? first.ctxOwnKeys : [],
    ctxAgentKind: first ? first.ctxAgentKind : null,
    ctxSessionManager: first ? first.ctxSessionManager : null,
    toolInputKeys: inputKeys,
    toolInputStringValueLengths: first ? first.inputStringValueLengths : {},
    promptAvailable: prompt !== null,
    promptLength: prompt?.promptLength ?? null,
    promptPrefix: prompt?.promptPrefix ?? null,
    promptCarriesBeforeFirstToolResult:
      before.length > 0 && toolResults.length > 0
        ? before[0].count <= toolResults[0].beforeAgentStartCount
        : null,
    contentBytes: first ? first.contentBytes : null,
  };
}

/** Runs the probe. Returns the content-free summary and the raw records. */
export async function runIntentProbe({ ompExe, keep = false } = {}) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r29-intent-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const isolationRoot = path.join(temp, 'isolation');
  await mkdir(agentDir, { recursive: true });
  await mkdir(project, { recursive: true });
  await mkdir(isolationRoot, { recursive: true });

  // The fixture the bash tool reads: deterministic, synthetic, no secrets.
  const lines = ['svc-000 1000 40 4.0000 stable'];
  for (let i = 1; i < FIXTURE_LINES; i += 1) {
    lines.push(`svc-${String(i).padStart(3, '0')} ${1000 + i} ${40 + (i % 7)} 0.0000 stable`);
  }
  await writeFile(path.join(project, 'probe-fixture.mjs'),
    'process.stdout.write(' + JSON.stringify(lines.join('\n') + '\n') + ');\n', 'utf8');

  const mock = await startMock();
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-r29:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO R29 Probe Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + reasoningDeclaration('mco-r29/fixture'), 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title',
    '--model=mco-r29/fixture',
    '--approval-mode=yolo',
    '--tools=bash',
    '--max-time=90', '-p',
    '--extension=' + EXTENSION,
    'Run the bash tool once on probe-fixture.mjs and finish.',
  ], {
    cwd: project,
    env: safeEnv(agentDir, isolationRoot),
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

  const raw = await readFile(path.join(agentDir, RECORD_FILE), 'utf8').catch(() => '');
  const records = raw.split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((entry) => entry !== null);

  const summary = {
    exitCode: result.code,
    // The host issues background requests of its own (thinking-capability
    // probes, skill routing hints). Only a request which carries a tool
    // catalogue belongs to the agent turn.
    providerRequests: mock.requests.length,
    agentRequests: mock.requests.filter((body) => Array.isArray(body?.tools)).length,
    ...summarizeIntentProbe(records),
  };
  if (keep === false) await rm(temp, { recursive: true, force: true });
  return { summary, records, stderr: stderr.slice(0, 2000), temp };
}

function resolveOmpExe(argv) {
  const index = argv.indexOf('--omp');
  if (index >= 0 && index + 1 < argv.length) return argv[index + 1];
  const qualified = QUALIFIED_OMP_VERSIONS.find((entry) => entry.version === '18.22.0');
  return qualified ? path.resolve('.runtime/omp/18.22.0/omp.exe') : null;
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const ompExe = resolveOmpExe(process.argv);
  if (ompExe === null) {
    console.error('[r29-intent] no qualified OMP runtime found');
    process.exitCode = 1;
  } else {
    const { summary } = await runIntentProbe({ ompExe });
    if (process.argv.includes('--json')) console.log(JSON.stringify(summary, null, 2));
    else console.log(JSON.stringify(summary, null, 2));
    process.exitCode = summary.toolResultCount > 0 ? 0 : 1;
  }
}
