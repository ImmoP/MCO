#!/usr/bin/env node
/**
 * Renders and validates `.github/workflows/ci.yml`.
 *
 * The workflow is generated from the structured matrix below rather than
 * hand-edited, because the TK-01 acceptance criteria are properties of the
 * matrix: four required rows × Node 22/24, three nightly rows, `fail-fast:
 * false`, `macos-15-intel` in every PR, and `node …` steps only. Encoding them
 * as data lets this module render the file *and* assert it.
 *
 * Two jobs, because "nightly rows run on cron" is a scheduling property, not a
 * row property:
 *   jobs.test     — the four required rows, every PR, every push to main
 *   jobs.nightly  — the three nightly rows, schedule/dispatch only
 *
 * CI runs `--check`, which re-renders the workflow and fails on any difference,
 * so a hand edit cannot survive a pull request.
 *
 * Usage:
 *   node tools/ci/generate-matrix.mjs           # write .github/workflows/ci.yml
 *   node tools/ci/generate-matrix.mjs --check   # fail if the file drifted
 *   node tools/ci/generate-matrix.mjs --print   # print to stdout
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

export const WORKFLOW_PATH = nodePath.join('.github', 'workflows', 'ci.yml');

/**
 * Node versions that must pass on all four required rows (spec §11.2, §11.3).
 *
 * Exact patch versions, not `22.x`: spec §11.4 requires a pinned patch for the
 * macOS x64 target so the experimental tier cannot drift under us, and §11.2
 * forbids `-latest` for floor checks. Pinning one patch for every row keeps all
 * four platforms on the same runtime, which makes a cross-platform failure mean
 * "platform", not "different patch level".
 */
export const REQUIRED_NODE_LINES = ['22.23.4', '24.22.2'];
/** Node version used for the nightly rows. */
export const NIGHTLY_NODE_LINE = '26.13.0';

/**
 * The seven rows of spec §11.2. `node` lists the lines a row runs; `tier`
 * assigns it to a job.
 */
export const MATRIX_ROWS = [
  {
    id: 'windows-x64',
    os: 'windows-latest',
    arch: 'x64',
    node: REQUIRED_NODE_LINES,
    tier: 'required',
    continueOnError: false,
    target: 'Windows 10/11 x64 (CI proxy: Windows Server 2025)'
  },
  {
    id: 'linux-x64',
    os: 'ubuntu-24.04',
    arch: 'x64',
    node: REQUIRED_NODE_LINES,
    tier: 'required',
    continueOnError: false,
    target: 'Linux x64, glibc 2.39'
  },
  {
    id: 'macos-arm64',
    os: 'macos-latest',
    arch: 'arm64',
    node: REQUIRED_NODE_LINES,
    tier: 'required',
    continueOnError: false,
    target: 'macOS ARM64'
  },
  {
    id: 'macos-x64',
    os: 'macos-15-intel',
    arch: 'x64',
    node: REQUIRED_NODE_LINES,
    tier: 'required',
    continueOnError: false,
    target: 'macOS x64 (Node experimental tier; release-blocking for MCO)'
  },
  {
    id: 'linux-x64-floor',
    os: 'ubuntu-22.04',
    arch: 'x64',
    node: ['22.23.4'],
    tier: 'nightly',
    continueOnError: false,
    target: 'glibc floor 2.35'
  },
  {
    id: 'linux-arm64',
    os: 'ubuntu-24.04-arm',
    arch: 'arm64',
    node: [NIGHTLY_NODE_LINE],
    tier: 'nightly',
    continueOnError: true,
    target: 'Linux ARM64 (not a declared MVP target)'
  },
  {
    id: 'windows-arm64',
    os: 'windows-11-arm',
    arch: 'arm64',
    node: [NIGHTLY_NODE_LINE],
    tier: 'nightly',
    continueOnError: true,
    target: 'Windows ARM64 (not a declared MVP target)'
  }
];

/**
 * Test steps, shared by both jobs. Every non-`uses` step invokes `node` or
 * `npm` directly: on Windows the default shell is `pwsh`, so a shell-dependent
 * step would be a portability bug (research §1.4 rule 5).
 */
export const CI_STEPS = [
  { name: 'Checkout', uses: 'actions/checkout@v7' },
  {
    name: 'Set up Node',
    uses: 'actions/setup-node@v7',
    with: {
      'node-version': '${{ matrix.node }}',
      'architecture': '${{ matrix.arch }}',
      cache: 'npm',
      'cache-dependency-path': 'package-lock.json'
    }
  },
  { name: 'Show runtime', run: 'node --version' },
  { name: 'Install workspace', run: 'npm ci' },
  {
    name: 'Guard: dependency direction, packaging, licence',
    run: 'node tools/guards/dependency-graph.mjs'
  },
  { name: 'Guard: no built-in API above Node 22', run: 'node tools/guards/toolchain.mjs' },
  { name: 'Guard: workflow matrix in sync', run: 'node tools/ci/generate-matrix.mjs --check' },
  { name: 'Test', run: 'npm test' },
  { name: 'Verify tests actually ran', run: 'node scripts/verify.mjs' }
];

/** Expands rows into concrete jobs: one entry per (row, node line). */
export function expandMatrix(rows = MATRIX_ROWS) {
  const expanded = [];
  for (const row of rows) {
    for (const node of row.node) expanded.push({ ...row, node });
  }
  return expanded;
}

export const requiredJobs = (rows = MATRIX_ROWS) =>
  expandMatrix(rows.filter((row) => row.tier === 'required'));
export const nightlyJobs = (rows = MATRIX_ROWS) =>
  expandMatrix(rows.filter((row) => row.tier === 'nightly'));

const PLAIN_SCALAR = /^[A-Za-z0-9_.@/-]+$/;

function yamlScalar(value) {
  if (typeof value === 'boolean' || typeof value === 'number') return String(value);
  if (value.startsWith('${{')) return `'${value}'`;
  if (PLAIN_SCALAR.test(value)) return value;
  return `'${value.replace(/'/g, "''")}'`;
}

function renderSteps(lines) {
  lines.push('    steps:');
  for (const step of CI_STEPS) {
    lines.push(`      - name: ${yamlScalar(step.name)}`);
    if (step.uses) lines.push(`        uses: ${step.uses}`);
    if (step.run) lines.push(`        run: ${yamlScalar(step.run)}`);
    if (step.with) {
      lines.push('        with:');
      for (const [key, value] of Object.entries(step.with)) {
        lines.push(`          ${key}: ${yamlScalar(value)}`);
      }
    }
  }
}

/**
 * Renders one job. `condition` is the job-level `if`, emitted verbatim so the
 * scheduling rule is visible in the file rather than implied by the schedule.
 */
function renderJob(lines, { name, jobs, condition }) {
  lines.push(`  ${name}:`);
  lines.push(`    name: \${{ matrix.id }} / node \${{ matrix.node }}`);
  lines.push('    runs-on: ${{ matrix.os }}');
  lines.push('    continue-on-error: ${{ matrix.continue-on-error }}');
  if (condition) lines.push(`    if: ${condition}`);
  lines.push('    strategy:');
  lines.push('      # One failing row must never hide the others (spec §11.2).');
  lines.push('      fail-fast: false');
  lines.push('      matrix:');
  lines.push('        include:');
  for (const job of jobs) {
    lines.push(`          - id: ${job.id}`);
    lines.push(`            os: ${yamlScalar(job.os)}`);
    lines.push(`            arch: ${yamlScalar(job.arch)}`);
    lines.push(`            node: ${yamlScalar(job.node)}`);
    lines.push(`            continue-on-error: ${job.continueOnError}`);
    lines.push(`            target: ${yamlScalar(job.target)}`);
  }
  renderSteps(lines);
}

/** Renders the workflow text. Deterministic: same input, same bytes. */
export function renderWorkflow(rows = MATRIX_ROWS) {
  const lines = [];
  lines.push('# GENERATED FILE - do not edit by hand.');
  lines.push('# Source of truth: tools/ci/generate-matrix.mjs (spec §11.2, TK-01).');
  lines.push('# Regenerate: node tools/ci/generate-matrix.mjs');
  lines.push('# Verified in CI: node tools/ci/generate-matrix.mjs --check');
  lines.push('name: CI');
  lines.push('');
  lines.push('on:');
  lines.push('  push:');
  lines.push('    branches: [main]');
  lines.push('  pull_request:');
  lines.push('  schedule:');
  lines.push("    - cron: '0 4 * * *'");
  lines.push('  workflow_dispatch:');
  lines.push('');
  lines.push('permissions:');
  lines.push('  contents: read');
  lines.push('');
  lines.push('concurrency:');
  lines.push("  group: ci-${{ github.workflow }}-${{ github.ref }}");
  lines.push("  cancel-in-progress: ${{ github.event_name == 'pull_request' }}");
  lines.push('');
  lines.push('jobs:');
  lines.push('  # Four required rows x Node 22/24: every PR, every push to main.');
  renderJob(lines, { name: 'test', jobs: requiredJobs(rows), condition: null });
  lines.push('');
  lines.push('  # Nightly rows: schedule and manual dispatch only. Not release-blocking.');
  renderJob(lines, {
    name: 'nightly',
    jobs: nightlyJobs(rows),
    condition: "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'"
  });
  lines.push('');
  return lines.join('\n');
}

/**
 * Asserts the acceptance criteria against the row *data*, so an invalid matrix
 * cannot be rendered into a plausible-looking file.
 */
export function validateMatrix(rows = MATRIX_ROWS) {
  const problems = [];
  const fail = (message) => problems.push(message);
  const byOs = new Map(rows.map((row) => [row.os, row]));

  for (const os of ['windows-latest', 'ubuntu-24.04', 'macos-latest', 'macos-15-intel']) {
    const row = byOs.get(os);
    if (!row) {
      fail(`required runner ${os} is missing`);
      continue;
    }
    if (row.tier !== 'required') fail(`${os} must be a required row, got ${row.tier}`);
    if (row.continueOnError) fail(`${os} must not be continue-on-error`);
    for (const node of REQUIRED_NODE_LINES) {
      if (!row.node.includes(node)) fail(`${os} is missing Node ${node}`);
    }
  }

  // A floating `22.x` would let the macOS x64 target drift between runs.
  for (const row of rows) {
    for (const node of row.node) {
      if (!/^\d+\.\d+\.\d+$/.test(node)) fail(`${row.os} must pin an exact Node patch, got ${node}`);
    }
  }

  for (const [os, expectedContinue] of [
    ['ubuntu-22.04', false],
    ['ubuntu-24.04-arm', true],
    ['windows-11-arm', true]
  ]) {
    const row = byOs.get(os);
    if (!row) {
      fail(`nightly runner ${os} is missing`);
      continue;
    }
    if (row.tier !== 'nightly') fail(`${os} must be a nightly row, got ${row.tier}`);
    if (row.continueOnError !== expectedContinue) {
      fail(`${os} must have continue-on-error: ${expectedContinue}`);
    }
  }

  for (const row of rows) {
    if (row.os.includes('latest') && row.tier === 'nightly' && row.os !== 'windows-latest') {
      fail(`${row.os} must be a pinned label, never -latest`);
    }
    if (row.arch === 'arm64' && row.tier === 'nightly' && !row.continueOnError) {
      fail(`${row.os} is an ARM64 nightly row and must be continue-on-error`);
    }
  }

  for (const step of CI_STEPS) {
    if (step.uses) {
      if (!/^actions\/[a-z-]+@v\d+$/.test(step.uses)) {
        fail(`step ${JSON.stringify(step.name)} must pin a major action version, got ${step.uses}`);
      }
      continue;
    }
    if (!step.run.startsWith('node ') && !step.run.startsWith('npm ')) {
      fail(`step ${JSON.stringify(step.name)} must invoke node or npm, got ${step.run}`);
    }
  }

  const ids = rows.map((row) => row.id);
  if (new Set(ids).size !== ids.length) fail('matrix row ids must be unique');

  return problems;
}

/**
 * Text-level assertions on the rendered workflow, so a rendering bug cannot
 * pass unnoticed even when the matrix data is correct.
 */
export function validateWorkflowText(text) {
  const problems = [];
  const fail = (message) => problems.push(message);
  if (!/^\s+fail-fast: false$/m.test(text)) fail('fail-fast: false is missing');
  if (/^\s+fail-fast: true$/m.test(text)) fail('fail-fast: true is present');
  if (/^\s+shell:/m.test(text)) fail('a shell override is present; steps must be node/npm');
  if (!/macos-15-intel/.test(text)) fail('macos-15-intel is missing');
  if (!/pull_request:/.test(text)) fail('pull_request trigger is missing');
  if (!/cron:/.test(text)) fail('schedule trigger is missing');
  if (!/continue-on-error: true/.test(text)) fail('no row is continue-on-error');

  // macos-15-intel must live in the required job, not the nightly one.
  const nightlyIndex = text.indexOf('\n  nightly:');
  const macIntelIndex = text.indexOf('macos-15-intel');
  if (nightlyIndex !== -1 && macIntelIndex > nightlyIndex) {
    fail('macos-15-intel must be in the required job, not the nightly job');
  }
  return problems;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1]);
if (isMain) {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const target = nodePath.join(repoRoot, WORKFLOW_PATH);
  const rendered = renderWorkflow();

  const problems = [...validateMatrix(), ...validateWorkflowText(rendered)];
  if (problems.length) {
    console.error('[ci] matrix definition is invalid:');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
  } else if (process.argv.includes('--print')) {
    process.stdout.write(rendered);
  } else if (process.argv.includes('--check')) {
    let current = '';
    try {
      current = await readFile(target, 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    if (current.replace(/\r\n/g, '\n') !== rendered) {
      console.error(`[ci] STALE: ${WORKFLOW_PATH} does not match tools/ci/generate-matrix.mjs`);
      process.exitCode = 1;
    } else {
      console.log(
        `[ci] ${WORKFLOW_PATH} in sync: ${requiredJobs().length} required + ${nightlyJobs().length} nightly jobs.`
      );
    }
  } else {
    await mkdir(nodePath.dirname(target), { recursive: true });
    await writeFile(target, rendered, 'utf8');
    console.log(
      `[ci] wrote ${WORKFLOW_PATH}: ${requiredJobs().length} required + ${nightlyJobs().length} nightly jobs.`
    );
  }
}
