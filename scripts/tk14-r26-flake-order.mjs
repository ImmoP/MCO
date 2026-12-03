#!/usr/bin/env node
/**
 * TK-14 / R26 — die **Diagnose** der Reihenfolge-Flake des R18-Tests.
 *
 * ## Der Befund
 *
 * `test/tk14-r18-probe-and-egress.test.mjs` prüft, dass der Host **jedes**
 * Reasoning-Effort **einmal** sondiert, und behauptet dazu eine
 * **Reihenfolge**:
 *
 * ```js
 * assert.deepEqual(probes.map((capture) => capture.effort),
 *   ['high', 'minimal', 'low', 'medium', 'xhigh', 'max', null]);
 * ```
 *
 * Der Host sendet die Sonden **nebeneinander**. Die Reihenfolge, in der
 * sie am Mock **ankommen**, ist damit eine **Eigenschaft der
 * Nebenläufigkeit** — des Scheduler, der Anzahl der Kerne und der
 * Last des Rechners — und **nicht** eine Zusage des Hosts.
 *
 * Das Skript führt den Host **mehrfach** gegen denselben Mock und sammelt
 * die **beobachteten** Reihenfolgen. Es beweist oder widerlegt die
 * Behauptung „die Reihenfolge ist stabil".
 *
 * Der Aufruf des Hosts ist **zeichengleich** mit dem des R18-Tests: derselbe
 * Host, dieselben Flags, dasselbe `models.yml`, dasselbe `config.yml`. Nur
 * die **Anzahl** der Runden unterscheidet sich.
 *
 * @module scripts/tk14-r26-flake-order
 */

import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { BENCHMARK_OMP_VERSION } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import {
  REPOSITORY_ROOT,
  versionedRuntimePath,
} from '../scripts/tk14-r17-runtime-guard.mjs';

const UPDATE_SUPPRESSION = path.resolve(
  REPOSITORY_ROOT, 'fixtures/tk14-r17-update-suppression.yml',
);

/**
 * The **expected** order of the R18 test.
 *
 * @type {readonly (string|null)[]}
 */
export const EXPECTED_ORDER = Object.freeze([
  'high', 'minimal', 'low', 'medium', 'xhigh', 'max', null,
]);

/**
 * Starts the **route mock** of the probe diagnosis.
 *
 * @returns {Promise<object>} the mock
 */
async function startRouteMock() {
  const captures = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        body = null;
      }
      const tools = Array.isArray(body?.tools) ? body.tools : [];
      captures.push({ probe: tools.length === 0, effort: body?.reasoning_effort ?? null });
      const message = { role: 'assistant', content: tools.length === 0 ? '391' : 'DONE' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({
        id: 'x', object: 'chat.completion.chunk', created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta: message, finish_reason: null }],
      })}\n\n`);
      res.write(`data: ${JSON.stringify({
        id: 'x', object: 'chat.completion.chunk', created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    captures,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Runs the **qualified host** against the mock in a fresh agent home.
 *
 * @param {object} options the options
 * @param {string} options.ompExe the qualified host
 * @param {string} options.declaration the capability declaration of the model
 * @returns {Promise<object[]>} the captures of the mock
 */
export async function runHostAgainstMock({ ompExe, declaration }) {
  const mock = await startRouteMock();
  const home = await mkdtemp(path.join(tmpdir(), 'mco-r26-home-'));
  try {
    await writeFile(path.join(home, 'models.yml'),
      'providers:\n  probe:\n    baseUrl: http://127.0.0.1:' + mock.port + '/v1\n'
      + '    api: openai-completions\n    auth: none\n'
      + '    models:\n      - id: fixture\n        name: Fixture\n'
      + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 4096\n'
      + declaration, 'utf8');
    await writeFile(path.join(home, 'config.yml'),
      'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');
    const child = spawn(ompExe, [
      '--no-extensions', '--no-title', '--no-skills',
      '--model=probe/fixture',
      '--approval-mode=yolo',
      '--max-time=60', '-p',
      'Answer with the single word DONE.',
    ], {
      cwd: home,
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: home,
        HOME: home,
        USERPROFILE: home,
        NO_COLOR: '1',
        PI_CONFIG_FILES: UPDATE_SUPPRESSION,
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve) => {
      child.stdout.on('data', () => undefined);
      child.stderr.on('data', () => undefined);
      child.on('close', resolve);
    });
    return mock.captures;
  } finally {
    await mock.close();
    await rm(home, { recursive: true, force: true });
  }
}

/**
 * Collects the **observed** probe orders over several runs.
 *
 * @param {number} rounds the number of rounds
 * @returns {Promise<object>} the diagnosis
 */
export async function diagnoseProbeOrder(rounds = 10) {
  const ompExe = versionedRuntimePath(REPOSITORY_ROOT, BENCHMARK_OMP_VERSION);
  const orders = [];
  for (let round = 0; round < rounds; round += 1) {
    const captures = await runHostAgainstMock({ ompExe, declaration: '' });
    const efforts = captures.filter((capture) => capture.probe).map((capture) => capture.effort);
    orders.push(efforts);
  }
  const distinct = [...new Set(orders.map((order) => order.join(',')))];
  return {
    rounds,
    orders,
    distinct,
    stable: distinct.length === 1,
    matchesExpected: distinct.every((order) => order === EXPECTED_ORDER.join(',')),
    expected: EXPECTED_ORDER.join(','),
  };
}
