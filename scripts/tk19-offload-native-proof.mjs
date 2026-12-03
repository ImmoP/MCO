#!/usr/bin/env node
/**
 * TK-19 / E2E-01 — the **native** OMP 19.4.1 proof of the reversible read
 * offload.
 *
 * ## What it proves
 *
 * A compressed journal entry is not evidence: the question is what the
 * **provider** sees. This runner therefore drives a real OMP process against a
 * loopback-only OpenAI-shaped mock and inspects the captured request bodies:
 *
 * 1. the tool message for the large `read` result is **smaller** than the file
 *    and carries the offload marker plus a canonical reference;
 * 2. the restore tool call returns the file **byte-identically**;
 * 3. the extension's own `mco.offload-metrics/1` record reconciles original,
 *    transmitted and retrieved bytes.
 *
 * ## Isolation
 *
 * The child gets an allow-listed environment with every per-user variable
 * (store, config, cache) replaced by a temporary tree, an isolated
 * `PI_CODING_AGENT_DIR`, and a local `models.yml` that points at the loopback
 * mock. No real provider, no credential, no user configuration is read or
 * written. The bundle is built into a temporary directory; nothing is linked
 * into the user's plugin tree.
 *
 * Usage: `node scripts/tk19-offload-native-proof.mjs [--keep]`
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdtemp, mkdir, readFile, readdir, rm, writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = path.resolve(ROOT, '../packages/mco-adapter-omp/src/mco-extension.js');
const RESTORE_TOOL = 'mco_restore_original';
const READ_TOOL = 'read';
const MAX_CHILD_MS = 240_000;
const MAX_REQUEST_BYTES = 8 * 1024 * 1024;

/** The synthetic fixture. No real content, no secret, > 8 KiB. */
const FIXTURE_LINES = Array.from({ length: 260 }, (_, index) =>
  `paragraph ${index + 1}: the synthetic fixture keeps this sentence because it is prose, not noise.`);
const FIXTURE_TEXT = `# Synthetic read fixture\n\n${FIXTURE_LINES.join('\n')}\n`;

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function verdict(name, ok, detail) {
  return { name, pass: ok === true, detail };
}

/** A loopback OpenAI-shaped mock with a three-step script. */
async function startMock({ filePath, restore }) {
  const requests = [];
  let restoreReference = null;
  const server = createServer((request, response) => {
    if (request.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(request.url)) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    const chunks = [];
    let size = 0;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!Array.isArray(body.messages)) throw new Error('bad messages');
      } catch {
        response.writeHead(400);
        response.end('invalid request');
        return;
      }
      requests.push({ messages: body.messages, body });
      const toolMessages = body.messages.filter((message) => message.role === 'tool');
      const answer = (message) => {
        const payload = {
          id: 'chatcmpl-tk19-native',
          object: 'chat.completion',
          model: 'tk19-fixture',
          choices: [{ index: 0, message, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        };
        if (body.stream) {
          response.writeHead(200, { 'content-type': 'text/event-stream' });
          payload.choices[0].delta = message;
          payload.choices[0].finish_reason = 'stop';
          delete payload.choices[0].message;
          response.write('data: ' + JSON.stringify(payload) + '\n\n');
          response.end('data: [DONE]\n\n');
          return;
        }
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(payload));
      };

      if (toolMessages.length === 0) {
        // Step 1: ask for the large read.
        answer({
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_tk19_read_0001',
            type: 'function',
            function: { name: READ_TOOL, arguments: JSON.stringify({ path: filePath }) },
          }],
        });
        return;
      }
      const readMessage = toolMessages.find((message) => message.tool_call_id === 'call_tk19_read_0001');
      // The reference arm has no restore tool: asking it to call one would
      // produce a tool error and loop until the time limit.
      if (restore !== true && readMessage !== undefined) {
        answer({ role: 'assistant', content: 'done' });
        return;
      }
      if (readMessage !== undefined && restoreReference === null) {
        const text = contentText(readMessage);
        const match = /\[mco-offload-ref:v1 (\[mco-ref:[^\]]+\])\]/.exec(text ?? '');
        restoreReference = match?.[1] ?? null;
        // Step 2: restore with the reference the provider actually saw.
        answer({
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_tk19_restore_0001',
            type: 'function',
            function: {
              name: RESTORE_TOOL,
              arguments: JSON.stringify(restoreReference === null
                ? { reference: 'missing' }
                : { reference: restoreReference }),
            },
          }],
        });
        return;
      }
      // Step 3: finish.
      answer({ role: 'assistant', content: 'done' });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  return {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    requests,
    get reference() { return restoreReference; },
    close: () => new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))),
  };
}

function contentText(message) {
  const content = message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return undefined;
}

/** Builds the real production bundle with the OMP-embedded Bun. */
async function buildBundle(outDir) {
  const outfile = path.join(outDir, 'mco-extension.js');
  await mkdir(outDir, { recursive: true });
  const omp = process.platform === 'win32'
    ? path.join(process.env.LOCALAPPDATA ?? '', 'omp', 'omp.exe')
    : 'omp';
  const build = spawn(omp, [
    'build', ENTRY,
    '--outfile', outfile,
    '--target', 'bun',
    '--format', 'esm',
    '--minify',
  ], {
    env: { ...process.env, BUN_BE_BUN: '1' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  build.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const code = await new Promise((resolve) => build.on('close', resolve));
  if (code !== 0) throw new Error(`bundle build failed: ${stderr.slice(0, 400)}`);
  const source = await readFile(outfile, 'utf8');
  return { outfile, bytes: Buffer.byteLength(source), hash: sha256(source), source };
}

function childEnvironment({ agentDir, isolationRoot, offload }) {
  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec',
    'COMSPEC', 'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }
  return {
    ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }),
    PI_CODING_AGENT_DIR: agentDir,
    ...(offload === true
      ? { MCO_V1_OFFLOAD_ENABLED: 'true', MCO_V1_OFFLOAD_MIN_BYTES: '4096' }
      : {}),
    NO_COLOR: '1',
  };
}

/**
 * Runs one OMP arm in its own isolated home and returns what the provider saw.
 *
 * @param {object} options
 * @param {string} options.omp the OMP executable
 * @param {string} options.base temp directory of the run
 * @param {string} options.name arm name, also the agent home suffix
 * @param {string} options.filePath the fixture
 * @param {string|null} options.extension the bundle to load, or `null` for the
 *   reference arm
 * @returns {Promise<{exitCode: number|null, readText: string|undefined,
 *   restored: string|undefined, reference: string|null, requests: number,
 *   agentDir: string, hostOutput: string}>}
 */
async function runArm({ omp, base, name, filePath, extension }) {
  const agentDir = path.join(base, `agent-${name}`);
  const isolationRoot = path.join(base, 'isolated-user');
  await mkdir(agentDir, { recursive: true });
  await mkdir(isolationRoot, { recursive: true });

  const mock = await startMock({ filePath, restore: extension !== null });
  try {
    await writeFile(path.join(agentDir, 'models.yml'), [
      'providers:',
      '  tk19:',
      `    baseUrl: ${mock.baseUrl}`,
      '    api: openai-completions',
      '    auth: none',
      '    models:',
      '      - id: fixture',
      '        name: TK-19 Native Fixture',
      '        supportsTools: true',
      '        contextWindow: 65536',
      '        maxTokens: 1024',
      '',
    ].join('\n'), 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'),
      'tools:\n  format: native\n  approvalMode: yolo\nupdate:\n  auto: false\nstartup:\n  checkUpdate: false\n',
      'utf8');

    const args = [
      '--no-extensions', '--no-title',
      '--model=tk19/fixture',
      '--approval-mode=yolo',
      `--tools=${extension === null ? READ_TOOL : `${READ_TOOL},${RESTORE_TOOL}`}`,
      '--max-time=180', '-p',
    ];
    if (extension !== null) args.push(`--extension=${extension}`);
    args.push('Read the synthetic fixture once, then finish.');

    const child = spawn(omp, args, {
      cwd: path.dirname(filePath),
      env: childEnvironment({ agentDir, isolationRoot, offload: extension !== null }),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let hostOutput = '';
    const collect = (chunk) => { if (hostOutput.length < 4096) hostOutput += chunk.toString('utf8'); };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
    const exitCode = await new Promise((resolve) => {
      child.on('error', () => resolve(null));
      child.on('close', (code) => resolve(code));
    });
    clearTimeout(timer);

    const readMessage = mock.requests
      .map((request) => request.messages.find((item) => item.tool_call_id === 'call_tk19_read_0001'))
      .find((message) => message !== undefined);
    const restoreMessage = mock.requests
      .map((request) => request.messages.find((item) => item.tool_call_id === 'call_tk19_restore_0001'))
      .find((message) => message !== undefined);
    return {
      exitCode,
      readText: readMessage === undefined ? undefined : contentText(readMessage),
      restored: restoreMessage === undefined ? undefined : contentText(restoreMessage),
      reference: mock.reference,
      requests: mock.requests.length,
      agentDir,
      hostOutput,
    };
  } finally {
    await mock.close().catch(() => {});
  }
}

async function main() {
  const keep = process.argv.includes('--keep');
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-tk19-native-'));
  const project = path.join(temp, 'project');
  const bundleDir = path.join(temp, 'bundle');
  await mkdir(project, { recursive: true });

  const checks = [];
  try {
    const filePath = path.join(project, 'fixture.md');
    await writeFile(filePath, FIXTURE_TEXT, 'utf8');

    const bundle = await buildBundle(bundleDir);
    checks.push(verdict('bundle contains the restore tool', bundle.source.includes(RESTORE_TOOL),
      `${bundle.bytes} bytes, sha256 ${bundle.hash.slice(0, 16)}…`));
    checks.push(verdict('bundle contains the offload marker', bundle.source.includes('mco-offload'),
      'marker string present'));

    const omp = process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA ?? '', 'omp', 'omp.exe')
      : 'omp';

    // --- the reference arm: the host's own read result, no extension ----
    const bare = await runArm({ omp, base: temp, name: 'bare', filePath, extension: null });
    checks.push(verdict('reference arm: OMP exited 0', bare.exitCode === 0,
      bare.exitCode === 0 ? 'exit 0' : `exit ${bare.exitCode}`));
    const originalText = bare.readText;
    checks.push(verdict('reference arm: provider saw the read result',
      typeof originalText === 'string',
      `${bare.requests} requests captured`));

    // --- the offload arm -------------------------------------------------
    const arm = await runArm({ omp, base: temp, name: 'offload', filePath, extension: bundle.outfile });
    checks.push(verdict('offload arm: OMP exited 0', arm.exitCode === 0,
      arm.exitCode === 0 ? 'exit 0' : `exit ${arm.exitCode}; host output: ${arm.hostOutput.slice(0, 300)}`));

    const originalBytes = typeof originalText === 'string' ? Buffer.byteLength(originalText, 'utf8') : null;
    const transmittedBytes = typeof arm.readText === 'string' ? Buffer.byteLength(arm.readText, 'utf8') : null;
    checks.push(verdict('offload arm: provider saw the read tool message',
      typeof arm.readText === 'string', `${arm.requests} requests captured`));
    checks.push(verdict('provider-visible result is smaller than the host original',
      transmittedBytes !== null && originalBytes !== null && transmittedBytes < originalBytes,
      `host original ${originalBytes ?? 'n/a'} B → transmitted ${transmittedBytes ?? 'n/a'} B`));
    checks.push(verdict('provider-visible result carries the offload marker',
      typeof arm.readText === 'string' && arm.readText.includes('[mco-offload:v1'),
      'marker present on the wire'));
    checks.push(verdict('provider-visible result carries a canonical reference',
      typeof arm.readText === 'string' && /\[mco-offload-ref:v1 \[mco-ref:[^\]]+\]\]/.test(arm.readText),
      arm.reference === null ? 'no reference' : `reference ${arm.reference.slice(0, 24)}…`));
    checks.push(verdict('the reference arm published no offload marker',
      typeof originalText === 'string' && !originalText.includes('[mco-offload'),
      'reference arm is untouched'));

    // --- restore ---------------------------------------------------------
    const restoredBytes = typeof arm.restored === 'string' ? Buffer.byteLength(arm.restored, 'utf8') : null;
    checks.push(verdict('host executed the restore tool', typeof arm.restored === 'string',
      typeof arm.restored === 'string' ? `${restoredBytes} B` : 'not observed'));
    checks.push(verdict('restore is byte-identical to the host original',
      typeof arm.restored === 'string' && arm.restored === originalText,
      typeof arm.restored === 'string' && originalText !== undefined
        ? `sha256 ${sha256(arm.restored).slice(0, 16)}… vs ${sha256(originalText).slice(0, 16)}…`
        : 'no text'));

    // --- metrics ---------------------------------------------------------
    const record = await findOffloadMetrics(arm.agentDir);
    checks.push(verdict('offload metrics were persisted', record !== null,
      record === null ? 'no mco.offload-metrics/1 entry' : 'record found'));
    if (record !== null) {
      checks.push(verdict('metrics reconcile original > transmitted',
        record.bytes.original > record.bytes.transmitted,
        `original ${record.bytes.original} B, transmitted ${record.bytes.transmitted} B, retrieved ${record.bytes.retrieved} B`));
      checks.push(verdict('metrics agree with the provider-visible message',
        record.bytes.transmitted === transmittedBytes,
        `metrics ${record.bytes.transmitted} B vs wire ${transmittedBytes ?? 'n/a'} B`));
      checks.push(verdict('metrics agree with the host original',
        record.bytes.original === originalBytes,
        `metrics ${record.bytes.original} B vs host ${originalBytes ?? 'n/a'} B`));
      checks.push(verdict('metrics recorded at least one restore',
        record.restore.calls >= 1,
        `${record.restore.calls} call(s), ${record.restore.failures} failure(s)`));
      checks.push(verdict('metrics recorded the retrieved bytes',
        record.bytes.retrieved === originalBytes,
        `retrieved ${record.bytes.retrieved} B`));
      checks.push(verdict('no store or patch failures', record.failures.store === 0 && record.failures.patch === 0,
        `store ${record.failures.store}, patch ${record.failures.patch}`));
    }

    const failed = checks.filter((check) => check.pass !== true);
    console.log('TK-19 native OMP 19.4.1 proof');
    console.log(`bundle : ${bundle.outfile}`);
    console.log(`         ${bundle.bytes} bytes, sha256 ${bundle.hash}`);
    console.log(`fixture: ${Buffer.byteLength(FIXTURE_TEXT, 'utf8')} bytes on disk, sha256 ${sha256(FIXTURE_TEXT)}`);
    console.log(`host original (read result): ${originalBytes ?? 'n/a'} B`);
    console.log(`transmitted preview        : ${transmittedBytes ?? 'n/a'} B`);
    if (record !== null) {
      console.log(`metrics: original ${record.bytes.original} B, transmitted ${record.bytes.transmitted} B, `
        + `retrieved ${record.bytes.retrieved} B, patches ${record.patches}`);
    }
    for (const check of checks) {
      console.log(`${check.pass ? 'PASS' : 'FAIL'}  ${check.name} — ${check.detail}`);
    }
    console.log(failed.length === 0 ? 'RESULT: PASS' : `RESULT: FAIL (${failed.length})`);
    process.exitCode = failed.length === 0 ? 0 : 1;
  } finally {
    if (keep !== true) await rm(temp, { recursive: true, force: true }).catch(() => {});
    else console.log(`kept: ${temp}`);
  }
}

/** Finds the `mco.offload-metrics/1` custom entry in the isolated session files. */
async function findOffloadMetrics(agentDir) {
  const sessions = path.join(agentDir, 'sessions');
  const files = [];
  const walk = async (directory) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.name.endsWith('.jsonl')) files.push(full);
    }
  };
  await walk(sessions);
  for (const file of files) {
    const text = await readFile(file, 'utf8').catch(() => '');
    for (const line of text.split(/\r?\n/)) {
      if (!line.includes('mco.offload-metrics/1')) continue;
      try {
        const record = JSON.parse(line);
        if (record?.customType === 'mco.offload-metrics/1' && record.data?.schema === 'mco.offload-metrics/1') {
          return record.data;
        }
      } catch {
        // A malformed line is not the record.
      }
    }
  }
  return null;
}

main().catch((error) => {
  console.error('native proof failed:', error?.message ?? error);
  process.exitCode = 1;
});
