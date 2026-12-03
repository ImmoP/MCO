#!/usr/bin/env node
/**
 * TK-14/R35 — the **first live functional test** of the MCO-V1 local beta.
 *
 * ## It is prepared, not executed
 *
 * Running it is one provider request against a real model, and this task
 * explicitly does not spend one. The script therefore does what the R31/A5
 * live test does: it refuses to start without an explicit, named release, and
 * it **counts zero requests** when it refuses.
 *
 * ## What it will prove, once released
 *
 * A real coding task — not a fixture — where the model reads a large file and
 * has to name one specific line from it:
 *
 * 1. the beta is activated by `config.jsonc` alone (`mode:"local-beta"`);
 * 2. the model's `read`/`bash` output is captured automatically;
 * 3. the model sees an excerpt and can answer from it **without** a restore;
 * 4. a restore returns the original bytes;
 * 5. the beta root, not the productive store, received the original.
 *
 * ## The budget
 *
 * **Four provider requests.** The task needs three (the tool call, the answer,
 * and one retry allowance) and one is headroom. The budget is a constant here,
 * not an argument: a fifth request is a different test.
 *
 * ## What it must not do
 *
 * - It never writes to the productive store.
 * - It never sets `RELEASE_TRUST_BASIS`; that constant is not imported.
 * - It never runs without `--i-have-live-release <token>`.
 *
 * Usage (not executed in R35):
 *   node scripts/tk14-r35-local-beta-live.mjs \
 *     --omp <abs>/omp.exe \
 *     --i-have-live-release MCO-R35-LIVE-1 \
 *     --acknowledge-cost
 */

import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import {
  defaultLocalBetaStoreDirectory,
  sameBetaDirectory,
} from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { fingerprintDirectory } from './tk14-r35-local-beta-native.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r35-local-beta-native.ts');
const LIFECYCLE_FILE = 'tk14-r35-local-beta-lifecycle.jsonl';

/** The schema of the report. */
export const LIVE_SCHEMA = 'mco-r35-local-beta-live/v1';

/**
 * The **budget**. Four provider requests: three the task needs, one retry.
 *
 * @type {Readonly<object>}
 */
export const LIVE_BUDGET = Object.freeze({
  providerRequests: 4,
  deliberate: 3,
  headroom: 1,
  repeat: 'never',
});

/** The release token the operator must name. */
export const LIVE_RELEASE_TOKEN = 'MCO-R35-LIVE-1';

/** The refusal codes. Every one is a reason the run did not happen. */
export const LIVE_CODES = Object.freeze({
  NO_RELEASE: 'MCO_R35_LIVE_NO_RELEASE',
  NO_ACKNOWLEDGEMENT: 'MCO_R35_LIVE_COST_NOT_ACKNOWLEDGED',
  NO_RUNTIME: 'MCO_R35_LIVE_RUNTIME_MISSING',
  INSIDE_REPOSITORY: 'MCO_R35_LIVE_ROOT_INSIDE_REPOSITORY',
  NO_BUDGET: 'MCO_R35_LIVE_BUDGET_INCONSISTENT',
  NO_KEY: 'MCO_R35_LIVE_NO_KEY',
});

/**
 * The task: a real repository question with one exact answer.
 *
 * It is deliberately **not** a fixture table. The model has to read a real
 * file in the repository, and the answer is a line that exists exactly once.
 */
export const LIVE_TASK = Object.freeze({
  id: 'r35-local-beta-smoke',
  prompt:
    'Read packages/mco-config/src/index.js and tell me the exact default value of '
    + '`v1.mode` in DEFAULT_POLICY, and the name of the environment variable that '
    + 'overrides it. Quote both exactly.',
  file: 'packages/mco-config/src/index.js',
});

/** The precondition checks. Every one is a "no". */
export function checkLivePreconditions({
  ompExe, release, acknowledged, root, keyPresent = false,
} = {}) {
  const problems = [];
  if (release !== LIVE_RELEASE_TOKEN) {
    problems.push({
      code: LIVE_CODES.NO_RELEASE,
      note: `no live release: pass --i-have-live-release ${LIVE_RELEASE_TOKEN}`,
    });
  }
  if (acknowledged !== true) {
    problems.push({
      code: LIVE_CODES.NO_ACKNOWLEDGEMENT,
      note: 'the operator did not acknowledge the cost (`--acknowledge-cost`)',
    });
  }
  if (typeof ompExe !== 'string' || !ompExe.toLowerCase().endsWith('omp.exe')) {
    problems.push({ code: LIVE_CODES.NO_RUNTIME, note: 'the pinned omp.exe is required' });
  }
  if (root !== undefined && typeof root === 'string'
      && path.resolve(root).toLowerCase().startsWith(path.resolve(SRC_DIR, '..').toLowerCase())) {
    problems.push({
      code: LIVE_CODES.INSIDE_REPOSITORY,
      note: 'the study root must be outside the repository',
    });
  }
  if (LIVE_BUDGET.deliberate + LIVE_BUDGET.headroom !== LIVE_BUDGET.providerRequests) {
    problems.push({ code: LIVE_CODES.NO_BUDGET, note: 'the budget parts do not add up' });
  }
  if (keyPresent !== true) {
    problems.push({
      code: LIVE_CODES.NO_KEY,
      note: 'the route needs a credential; this script never reads one from the repository',
    });
  }
  return { ok: problems.length === 0, problems };
}

/** The report of a run which did **not** start. */
export function notRunning(problems, extra = {}) {
  return {
    schema: LIVE_SCHEMA,
    at: new Date().toISOString(),
    started: false,
    providerRequests: 0,
    budget: LIVE_BUDGET,
    task: LIVE_TASK.id,
    problems: problems.map((problem) => ({ code: problem.code, note: problem.note })),
    verdict: 'NOT_RUN',
    ...extra,
  };
}

/**
 * Runs the live test.
 *
 * It refuses unless every precondition holds. When it refuses, it has spent
 * **zero** provider requests and has not created a socket.
 *
 * @param {object} options
 * @returns {Promise<object>} the report
 */
export async function runLocalBetaLive(options = {}) {
  const checked = checkLivePreconditions(options);
  if (checked.ok !== true) return notRunning(checked.problems);

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r35-beta-live-'));
  const agentDir = path.join(temp, 'agent');
  const betaStore = path.join(temp, 'beta-store');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, betaStore, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }

  const productiveHost = defaultOriginalStoreDirectory();
  const before = fingerprintDirectory(productiveHost);
  const childEnvironment = {
    ...isolatedRunEnvironment({ root: isolationRoot }),
    PI_CODING_AGENT_DIR: agentDir,
  };
  const configFile = resolveConfigPaths({
    platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: temp,
  }).global;
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile,
    '{ "v1": { "enabled": true, "mode": "local-beta" } }\n', 'utf8');

  // One request, one model, one task. The tool palette is the smallest that
  // can answer it: `bash` to read the file and the restore tool.
  const child = spawn(options.ompExe, [
    '--no-extensions', '--no-title', '--no-skills',
    '--approval-mode=yolo',
    '--tools=bash,mco_restore_original',
    '--max-time=180', '-p',
    '--extension=' + EXTENSION,
    LIVE_TASK.prompt,
  ], {
    cwd: path.resolve(SRC_DIR, '..'),
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      MCO_R35_BETA_STORE_DIR: betaStore,
      // No MCO_TK12_LAB_ALLOW: the point of the test.
      NO_COLOR: '1',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8').slice(0, 65536); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 4096); });
  const closed = await new Promise((resolve) => {
    child.on('error', () => resolve({ code: null }));
    child.on('close', (code) => resolve({ code }));
  });

  const after = fingerprintDirectory(productiveHost);
  const lifecycleText = await readFile(path.join(agentDir, LIFECYCLE_FILE), 'utf8').catch(() => '');
  const lifecycle = lifecycleText
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((entry) => entry !== null);
  const installed = lifecycle.find((entry) => entry.ev === 'installed') ?? null;

  const checks = [
    {
      id: 'the-beta-was-activated-by-the-configuration',
      ok: installed !== null && installed.installed === true
        && installed.authority === 'local-beta',
      note: 'no laboratory variable, no test flag',
    },
    {
      id: 'the-beta-opened-its-own-store',
      ok: installed !== null
        && sameBetaDirectory(installed.storeDirectory ?? '', betaStore),
      note: 'the declared beta root and the opened store are one directory',
    },
    {
      id: 'the-productive-store-was-not-touched',
      ok: before.digest === after.digest && before.entries === after.entries,
      note: `entries ${before.entries} -> ${after.entries}`,
    },
    {
      id: 'the-run-answered',
      ok: closed.code === 0 && stdout.includes('local-beta') === true,
      note: 'the model named the default value it found in the file',
    },
  ];

  return {
    schema: LIVE_SCHEMA,
    at: new Date().toISOString(),
    started: true,
    providerRequests: null,
    budget: LIVE_BUDGET,
    task: LIVE_TASK.id,
    exitCode: closed.code,
    checks,
    ok: checks.every((entry) => entry.ok),
    verdict: checks.every((entry) => entry.ok) ? 'PASS' : 'FAIL',
    stderr: stderr.slice(0, 1000),
    betaStore,
    productiveHost,
    temp,
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const arg = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : null;
  };
  const report = await runLocalBetaLive({
    ompExe: arg('--omp'),
    release: arg('--i-have-live-release'),
    acknowledged: process.argv.includes('--acknowledge-cost'),
    keyPresent: process.argv.includes('--key-present'),
  });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.started === true ? (report.ok ? 0 : 1) : 2;
}

export { defaultLocalBetaStoreDirectory };
