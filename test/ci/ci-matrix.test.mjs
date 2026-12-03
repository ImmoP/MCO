import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import {
  CI_STEPS,
  MATRIX_ROWS,
  NIGHTLY_NODE_LINE,
  REQUIRED_NODE_LINES,
  WORKFLOW_PATH,
  expandMatrix,
  nightlyJobs,
  renderWorkflow,
  requiredJobs,
  validateMatrix,
  validateWorkflowText
} from '../../tools/ci/generate-matrix.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const workflowText = await readFile(nodePath.join(repoRoot, WORKFLOW_PATH), 'utf8');

const byOs = new Map(MATRIX_ROWS.map((row) => [row.os, row]));

test('CI matrix: the committed workflow matches its source data byte for byte', () => {
  assert.equal(workflowText.replace(/\r\n/g, '\n'), renderWorkflow());
});

test('CI matrix: required rows run the pinned Node 22 and 24 patches', () => {
  assert.deepEqual(REQUIRED_NODE_LINES, ['22.23.4', '24.22.2']);
  const required = requiredJobs();
  assert.equal(required.length, 8, 'four required runners x two Node lines');
  const pairs = new Set(required.map((job) => `${job.os}:${job.node}`));
  for (const os of ['windows-latest', 'ubuntu-24.04', 'macos-latest', 'macos-15-intel']) {
    for (const node of REQUIRED_NODE_LINES) {
      assert.ok(pairs.has(`${os}:${node}`), `missing required job ${os} on Node ${node}`);
    }
  }
});

test('CI matrix: the four mandatory platform rows are present and blocking', () => {
  for (const os of ['windows-latest', 'ubuntu-24.04', 'macos-latest', 'macos-15-intel']) {
    const row = byOs.get(os);
    assert.ok(row, `${os} must appear in the workflow`);
    assert.equal(row.continueOnError, false, `${os} must block a release`);
    assert.deepEqual(row.node, REQUIRED_NODE_LINES, `${os} must test both pinned Node lines`);
  }
});

test('CI matrix: fail-fast is false so one failing row cannot hide the others', () => {
  const occurrences = workflowText.match(/fail-fast: false/g) ?? [];
  assert.equal(occurrences.length, 2, 'both jobs (required + nightly) must set fail-fast: false');
  assert.ok(!/fail-fast: true/.test(workflowText));
});

test('CI matrix: the three nightly rows exist with ARM64 marked continue-on-error', () => {
  const nightly = nightlyJobs();
  assert.deepEqual(
    nightly.map((job) => job.os).sort(),
    ['ubuntu-22.04', 'ubuntu-24.04-arm', 'windows-11-arm']
  );
  assert.equal(byOs.get('ubuntu-22.04').continueOnError, false, 'the glibc floor row is a real signal');
  assert.equal(byOs.get('ubuntu-24.04-arm').continueOnError, true);
  assert.equal(byOs.get('windows-11-arm').continueOnError, true);
});

test('CI matrix: nightly rows are gated to schedule/dispatch, not pull requests', () => {
  const nightlyIndex = workflowText.indexOf('\n  nightly:');
  assert.notEqual(nightlyIndex, -1, 'a dedicated nightly job must exist');
  const nightlyBlock = workflowText.slice(nightlyIndex);
  assert.match(nightlyBlock, /if: .*schedule/);
  assert.match(nightlyBlock, /workflow_dispatch/);
  const requiredBlock = workflowText.slice(0, nightlyIndex);
  assert.ok(!/^\s+if:/m.test(requiredBlock), 'the required job must always run');
});

test('CI matrix: macos-15-intel runs in every pull request, not only nightly', () => {
  const nightlyIndex = workflowText.indexOf('\n  nightly:');
  const requiredBlock = workflowText.slice(0, nightlyIndex);
  assert.match(requiredBlock, /macos-15-intel/, 'macos-15-intel must sit in the required job');
  assert.match(workflowText, /^  pull_request:$/m);
  assert.equal(byOs.get('macos-15-intel').tier, 'required');
});

test('CI matrix: the workflow runs on PR, main and a nightly schedule', () => {
  assert.match(workflowText, /^  pull_request:$/m);
  assert.match(workflowText, /^  push:$/m);
  assert.match(workflowText, /branches: \[main\]/);
  assert.match(workflowText, /cron: '0 4 \* \* \*'/);
});

test('CI matrix: every step is a node/npm invocation (no pwsh quoting risk)', () => {
  for (const step of CI_STEPS) {
    if (step.uses) {
      assert.match(step.uses, /^actions\/[a-z-]+@v\d+$/, `${step.name} must pin a major version`);
      continue;
    }
    assert.ok(
      step.run.startsWith('node ') || step.run.startsWith('npm '),
      `${step.name} must invoke node or npm, got ${step.run}`
    );
  }
  assert.ok(!/^\s+shell:/m.test(workflowText), 'no shell override may be introduced');
});

test('CI matrix: actions are pinned and Node versions come from the matrix', () => {
  assert.match(workflowText, /uses: actions\/checkout@v7/);
  assert.match(workflowText, /uses: actions\/setup-node@v7/);
  assert.match(workflowText, /node-version: '\$\{\{ matrix\.node \}\}'/);
  assert.match(workflowText, /architecture: '\$\{\{ matrix\.arch \}\}'/);
  assert.ok(!/node-version: '?\d/.test(workflowText), 'Node versions must not be hard-coded in a step');
});

test('CI matrix: the workflow runs the guards, the suite and the non-empty proof', () => {
  const runs = CI_STEPS.filter((step) => step.run).map((step) => step.run);
  assert.ok(runs.includes('npm ci'));
  assert.ok(runs.includes('node tools/guards/dependency-graph.mjs'));
  assert.ok(runs.includes('node tools/guards/toolchain.mjs'));
  assert.ok(runs.includes('npm test'));
  assert.ok(runs.includes('node scripts/verify.mjs'), 'a green run must be proven to have executed tests');
});

test('CI matrix: validateMatrix rejects a matrix that drops a required row', () => {
  const broken = MATRIX_ROWS.filter((row) => row.os !== 'macos-15-intel');
  assert.ok(validateMatrix(broken).some((problem) => problem.includes('macos-15-intel')));
});

test('CI matrix: validateMatrix rejects a required row that is continue-on-error', () => {
  const broken = MATRIX_ROWS.map((row) =>
    row.os === 'windows-latest' ? { ...row, continueOnError: true } : row
  );
  assert.ok(validateMatrix(broken).some((problem) => problem.includes('windows-latest')));
});

test('CI matrix: validateMatrix rejects a missing Node line on a required row', () => {
  const broken = MATRIX_ROWS.map((row) =>
    row.os === 'ubuntu-24.04' ? { ...row, node: ['22.23.4'] } : row
  );
  assert.ok(validateMatrix(broken).some((problem) => problem.includes('Node 24.22.2')));
});

test('CI matrix: validateMatrix rejects a floating Node version', () => {
  const broken = MATRIX_ROWS.map((row) =>
    row.os === 'macos-15-intel' ? { ...row, node: ['22.x', '24.x'] } : row
  );
  assert.ok(validateMatrix(broken).some((problem) => problem.includes('exact Node patch')));
});

test('CI matrix: validateMatrix rejects an ARM64 nightly row that is not continue-on-error', () => {
  const broken = MATRIX_ROWS.map((row) =>
    row.os === 'ubuntu-24.04-arm' ? { ...row, continueOnError: false } : row
  );
  assert.ok(validateMatrix(broken).some((problem) => problem.includes('continue-on-error')));
});

test('CI matrix: validateMatrix rejects a nightly row promoted to required', () => {
  const broken = MATRIX_ROWS.map((row) =>
    row.os === 'ubuntu-22.04' ? { ...row, tier: 'required' } : row
  );
  assert.ok(validateMatrix(broken).some((problem) => problem.includes('ubuntu-22.04')));
});

test('CI matrix: validateWorkflowText detects a flipped fail-fast', () => {
  const broken = workflowText.replace('fail-fast: false', 'fail-fast: true');
  assert.ok(validateWorkflowText(broken).some((problem) => problem.includes('fail-fast')));
});

test('CI matrix: validateWorkflowText detects macos-15-intel drifting into the nightly job', () => {
  const moved = workflowText.replace(/macos-15-intel/g, 'macos-latest').replace(
    /\n  nightly:/,
    '\n  nightly:\n    # macos-15-intel moved here by mistake'
  );
  assert.ok(validateWorkflowText(moved).some((problem) => problem.includes('macos-15-intel')));
});

test('CI matrix: every row carries its documented target and node label', () => {
  for (const job of expandMatrix()) {
    assert.ok(job.target.length > 0, `${job.id} needs a target description`);
    assert.match(job.node, /^(22|24|26)\.\d+\.\d+$/);
  }
  assert.equal(NIGHTLY_NODE_LINE, '26.13.0');
});
