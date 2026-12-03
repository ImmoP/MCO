#!/usr/bin/env node
/**
 * TK-11 native Windows 18.20.0 OFFLINE PILOT. No real credentials/models.
 *
 * Creates an isolated agent home and workspace in the system temp dir,
 * serves a fully synthetic OpenAI-compatible model at 127.0.0.1 only,
 * runs OMP baseline/bypass/mutate with the TK-11 LAB-ONLY extension, captures
 * in-memory raw request bytes and checks the actual OMP session toolResult.
 * No raw tool/session/wire payload is printed or uploaded. The temp profile
 * is removed in finally even when the gate fails.
 *
 * It is NOT an OMP product adapter, nor a replacement for independent
 * review, TK-09 persistence confirmation or TK-14 token measurement.
 */
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyOmpSafeModeEvidence } from '../packages/mco-adapter-omp/src/tk11-safe-mode.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const HOOK = path.resolve(ROOT, '../fixtures/tk11-omp-native-probe.ts');
const SENTINEL = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const TOOL_ID = 'call_mco_stable_0001';
const MAX_REQUEST_BYTES = 1024 * 1024;
const MAX_CHILD_OUTPUT_BYTES = 256 * 1024;
const MAX_EXECUTION_MS = 90_000;

function verdict(ok, code, errorClass = null) {
  return { pass: ok, code, error_class: errorClass };
}

function chunk(delta, finishReason = null) {
  return {
    id: 'chatcmpl-tk11-local', object: 'chat.completion.chunk',
    created: 100, model: 'fixture',
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function firstMessage() {
  return {
    role: 'assistant', content: null,
    tool_calls: [{
      id: TOOL_ID, type: 'function',
      function: { name: 'bash', arguments: JSON.stringify({ command: 'node tk11_fixture.mjs' }) },
    }],
  };
}

function nextMessage() { return { role: 'assistant', content: 'OFFLINE FIXTURE COMPLETE' }; }

function respond(response, body) {
  const hasTool = body.messages.some((msg) => msg?.role === 'tool' || msg?.role === 'toolResult');
  const message = hasTool ? nextMessage() : firstMessage();
  if (!body.stream) {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({
      id: 'chatcmpl-tk11-local', object: 'chat.completion', created: 100,
      model: 'fixture',
      choices: [{ index: 0, message, finish_reason: hasTool ? 'stop' : 'tool_calls' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    }));
    return;
  }
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    'connection': 'keep-alive',
  });
  response.write('data: ' + JSON.stringify(chunk(
    hasTool ? { role: 'assistant', content: message.content }
      : { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] },
  )) + '\n\n');
  response.write('data: ' + JSON.stringify(chunk({}, hasTool ? 'stop' : 'tool_calls')) + '\n\n');
  response.end('data: [DONE]\n\n');
}

async function startLocalProvider() {
  let mode = null;
  const requests = { baseline: [], bypass: [], mutate: [] };
  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)
        || !Object.hasOwn(requests, mode)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    let bytes = 0;
    let overLimit = false;
    req.on('data', (data) => {
      bytes += data.length;
      if (bytes > MAX_REQUEST_BYTES) overLimit = true;
      else buffers.push(data);
    });
    req.on('end', () => {
      if (overLimit) { res.writeHead(413); res.end('request too large'); return; }
      const raw = Buffer.concat(buffers).toString('utf8');
      try {
        const body = JSON.parse(raw);
        if (!Array.isArray(body.messages)) throw Error('invalid');
        requests[mode].push({ raw, body });
        respond(res, body);
      } catch {
        res.writeHead(400); res.end('invalid request');
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    setMode(value) { mode = value; },
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function execute(executable, args, cwd, env) {
  return new Promise((resolve) => {
    const child = spawn(executable, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let length = 0;
    let oversized = false;
    for (const pipe of [child.stdout, child.stderr]) {
      pipe.on('data', (buf) => {
        length += buf.length;
        if (length > MAX_CHILD_OUTPUT_BYTES && !oversized) {
          oversized = true;
          child.kill();
        }
      });
    }
    const timeout = setTimeout(() => child.kill(), MAX_EXECUTION_MS);
    child.on('error', () => { clearTimeout(timeout); resolve({ ok: false }); });
    child.on('close', (code) => { clearTimeout(timeout); resolve({ ok: code === 0 && !oversized }); });
  });
}

async function sessionJsonl(agentDir) {
  const dir = path.join(agentDir, 'sessions');
  const files = [];
  async function walk(parent, depth) {
    if (depth > 6 || files.length > 1000) return;
    for (const e of await readdir(parent, { withFileTypes: true }).catch(() => [])) {
      const p = path.join(parent, e.name);
      if (e.isDirectory()) await walk(p, depth + 1);
      else if (e.isFile() && e.name.endsWith('.jsonl')) files.push(p);
    }
  }
  await walk(dir, 0);
  const ordered = await Promise.all(files.map(async (file) => ({
    file, mtime: (await stat(file)).mtimeMs,
  })));
  ordered.sort((a, b) => b.mtime - a.mtime);
  for (const { file } of ordered) {
    const value = await readFile(file, 'utf8');
    if (value.includes(TOOL_ID) && value.includes('toolResult')) return value;
  }
  return null;
}

function secondWire(captures) {
  for (const entry of captures) {
    if (entry.body.messages.some((msg) => msg?.role === 'tool')) return entry.raw;
  }
  return null;
}

function environment(agentDir, mode, isolationRoot) {
  // Do not pass real credentials or upstream/proxy settings to OMP's child.
  // The per-user variables are **not** inherited: they are removed and
  // replaced by the isolated tree of this run, so the child cannot reach
  // the user's store, the user's configuration or the user's cache on any
  // platform.
  const allowed = {};
  for (const name of [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec',
    'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ]) {
    if (typeof process.env[name] === 'string') allowed[name] = process.env[name];
  }
  const kept = {};
  kept.PI_CODING_AGENT_DIR = agentDir;
  // OMP's own update is switched off for the run: the measurement must
  // not be able to replace the binary it runs against.
  kept.PI_CONFIG_FILES = path.resolve(ROOT, '../fixtures/tk14-r17-update-suppression.yml');
  kept.MCO_TK11_PROBE_ALLOW = 'synthetic-local-only';
  kept.MCO_TK11_PROBE_MODE = mode;
  kept.NO_COLOR = '1';
  // The isolation is applied to the **allow-listed** environment only: the
  // overlay replaces the per-user variables, it never widens the set of
  // variables the child sees.
  return { ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }), ...kept };
}

export async function nativeTk11Pilot({ ompExe } = {}) {
  if (typeof ompExe !== 'string' || !path.isAbsolute(ompExe)) {
    return verdict(false, 'OMP_EXE_REQUIRED');
  }

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk11-native-'));
  let provider;
  try {
    const agentDir = path.join(temp, 'agent');
    const projectDir = path.join(temp, 'project');
    await mkdir(agentDir, { recursive: true });
    await mkdir(projectDir, { recursive: true });

    // The isolated per-user tree of this run: the OMP child must not be
    // able to reach the user's store, configuration or cache.
    const isolationRoot = path.join(temp, 'isolated-user');
    await mkdir(isolationRoot, { recursive: true });
    await writeFile(path.join(projectDir, 'tk11_fixture.mjs'),
      `const lines=Array.from({length:100},(_,i)=>'PASS test/module-'+String(i).padStart(3,'0')+'.js');\n`
      + `console.log(lines.join('\\n'));\n`
      + `console.log('fixture token: ${SENTINEL}');\n`,
      'utf8');

    provider = await startLocalProvider();
    const config = `providers:\n  mco-tk11:\n    baseUrl: http://127.0.0.1:${provider.port}/v1\n`
      + '    api: openai-completions\n    auth: none\n'
      + '    models:\n      - id: fixture\n        name: Offline TK-11 Fixture\n'
      + '        contextWindow: 32768\n        maxTokens: 1024\n        reasoning: false\n';
    await writeFile(path.join(agentDir, 'models.yml'), config, 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'),
      'tools:\n  approvalMode: yolo\n', 'utf8');

    // No online fallback: every model invoked by our CLI is explicitly
    // mco-tk11/fixture. If OMP refuses config, report BLOCKED and stop.
    const prompt = 'Use the bash tool once for the synthetic local fixture. Do not make network calls or run any other command.';
    let mutatedSession = null;
    for (const mode of ['baseline', 'bypass', 'mutate']) {
      provider.setMode(mode);
      const args = [
        '--no-extensions', '--no-title',
        '--model=mco-tk11/fixture',
        '--approval-mode=yolo',
        '--tools=bash',
        '--max-time=70',
        '-p',
      ];
      if (mode !== 'baseline') args.push('--extension=' + HOOK);
      args.push(prompt);
      const child = await execute(ompExe, args, projectDir, environment(agentDir, mode, isolationRoot));
      if (!child.ok) return verdict(false, 'OMP_' + mode.toUpperCase() + '_FAILED');
      if (!secondWire(provider.requests[mode])) {
        return verdict(false, 'NO_TOOL_WIRE_' + mode.toUpperCase());
      }
      if (mode === 'mutate') mutatedSession = await sessionJsonl(agentDir);
    }

    if (mutatedSession === null) return verdict(false, 'SESSION_NOT_FOUND');
    const report = verifyOmpSafeModeEvidence({
      sessionJsonl: mutatedSession,
      mutatedWireBody: secondWire(provider.requests.mutate),
      baselineWireBody: secondWire(provider.requests.baseline),
      bypassWireBody: secondWire(provider.requests.bypass),
      toolCallId: TOOL_ID,
      sentinel: SENTINEL,
    });
    return report;
  } catch {
    // Caller sees only static failure code; no local paths, exception strings,
    // raw wire, session, tool output or synthetic secret.
    return verdict(false, 'NATIVE_PILOT_ERROR');
  } finally {
    if (provider) await provider.close().catch(() => {});
    await rm(temp, { force: true, recursive: true }).catch(() => {});
  }
}

const calledDirectly = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (calledDirectly) {
  const args = process.argv.slice(2);
  const okArgs = args.length === 2 && args[0] === '--omp';
  const report = okArgs
    ? await nativeTk11Pilot({ ompExe: args[1] })
    : verdict(false, 'USAGE');
  process.stdout.write(`TK-11 OMP NATIVE ${report.pass ? 'PASS' : 'BLOCKED'}: ${report.code}`
    + (report.error_class ? ` class=${report.error_class}` : '') + '\n');
  if (!report.pass) process.exitCode = 1;
}
