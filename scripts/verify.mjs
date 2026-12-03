#!/usr/bin/env node
/**
 * Proves that the test runnable executed real tests.
 *
 * `node --test` exits 0 when it discovers nothing, so a green CI run that ran
 * zero tests is indistinguishable from a passing suite. That is exactly the
 * failure this script rules out — the TK-01 criterion is "an empty test file
 * per package runs and reports green", which is only meaningful if the runner
 * is proven to be doing work.
 *
 * Three independent checks:
 *   1. every workspace package ships at least one `test/*.test.mjs`;
 *   2. each test file passes on its own (so a package cannot silently drop out);
 *   3. the aggregated discovery run reports the same number of tests as the
 *      sum of the per-file runs, so no file is silently skipped or double-run.
 *
 * Usage: node scripts/verify.mjs [--json]
 */

import { readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

/** Every workspace package must contribute at least one test file. */
export const REQUIRED_PACKAGES = [
  'mco-core',
  'mco-config',
  'mco-benchmarks',
  'mco-adapter-omp',
  'mco-adapter-pi'
];
/** Repository-level suites that must also run. */
export const REPOSITORY_TEST_DIRECTORIES = ['test'];

/**
 * Extracts pass/fail counts from a reporter summary.
 * TAP writes `# pass 3`; the spec reporter writes `ℹ pass 3` (U+2139 + VS16).
 */
export function parseCounts(output) {
  const find = (label) => {
    const pattern = new RegExp(`^[#\\u2139\\s]*${label}\\s+(\\d+)\\s*$`, 'm');
    const match = pattern.exec(output);
    return match ? Number.parseInt(match[1], 10) : undefined;
  };
  return { pass: find('pass'), fail: find('fail') };
}

/** Evaluates one test run. Returns a list of problems. */
export function evaluateRun({ label, code, output }) {
  const problems = [];
  const { pass, fail } = parseCounts(output);
  if (code !== 0) problems.push(`${label}: runner exited with code ${code}`);
  if (pass === undefined) {
    problems.push(`${label}: no test summary; the runner reported no tests`);
    return problems;
  }
  if (pass < 1) problems.push(`${label}: reported 0 passing tests`);
  if (fail === undefined) problems.push(`${label}: no fail count`);
  else if (fail !== 0) problems.push(`${label}: ${fail} failing test(s)`);
  return problems;
}

async function listTestFiles(directory) {
  const out = [];
  async function walk(current) {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return;
      throw error;
    }
    for (const entry of entries) {
      const full = nodePath.join(current, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === 'node_modules') continue;
        await walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.test.mjs')) {
        out.push(full);
      }
    }
  }
  await walk(directory);
  return out.sort();
}

function runNodeTest(argumentsList) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    // Strip the test-context marker: a nested runner would otherwise report to
    // its parent and always exit 0, hiding real failures.
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_TEST_WORKER_ID;
    // Pin machine-parsed nested runs to TAP: the default reporter may emit
    // coloured/spec symbols whose shape varies across Node/terminal versions.
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', ...argumentsList], {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      output += chunk;
    });
    child.stderr.on('data', (chunk) => {
      output += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, output }));
  });
}

async function main() {
  const problems = [];
  const results = [];
  const allFiles = [];

  for (const packageName of REQUIRED_PACKAGES) {
    const files = await listTestFiles(nodePath.join(repoRoot, 'packages', packageName));
    if (files.length === 0) {
      problems.push(`packages/${packageName}: no test/*.test.mjs file`);
      continue;
    }
    allFiles.push(...files);
  }
  for (const directory of REPOSITORY_TEST_DIRECTORIES) {
    const files = await listTestFiles(nodePath.join(repoRoot, directory));
    if (files.length === 0) problems.push(`${directory}/: no *.test.mjs file`);
    allFiles.push(...files);
  }

  for (const file of allFiles) {
    const relative = nodePath.relative(repoRoot, file).split(nodePath.sep).join('/');
    const result = await runNodeTest([file]);
    const runProblems = evaluateRun({ label: relative, ...result });
    results.push({ file: relative, ...parseCounts(result.output) });
    if (runProblems.length) {
      problems.push(...runProblems);
      process.stdout.write(result.output);
    }
  }

  // The **aggregate** run receives the **same explicit file list** as the
  // per-file runs. Without the list, `node --test` discovers files by
  // its **own** rules — and those rules match the *task workspaces* of
  // the benchmark runs (`test/pricing.test.js`, `test/format.test.js`):
  // the fixtures an agent repairs, not tests of the repository. The
  // aggregate would then execute them and count their tests, and the
  // comparison with the per-file sum would be meaningless.
  const aggregate = await runNodeTest(allFiles);
  const aggregateCounts = parseCounts(aggregate.output);
  if (aggregate.code !== 0) {
    problems.push(`workspace suite: runner exited with code ${aggregate.code}`);
    process.stdout.write(aggregate.output);
  }
  if (!aggregateCounts.pass) {
    problems.push('workspace suite: no tests discovered by `node --test`');
    process.stdout.write(aggregate.output);
  } else {
    const perFileTotal = results.reduce((sum, result) => sum + (result.pass ?? 0), 0);
    if (aggregateCounts.pass !== perFileTotal) {
      problems.push(
        `workspace discovery reported ${aggregateCounts.pass} test(s), per-file runs reported ${perFileTotal}`
      );
    }
  }
  if ((aggregateCounts.fail ?? 0) !== 0) problems.push(`workspace suite: ${aggregateCounts.fail} failing`);

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ results, aggregate: aggregateCounts, problems }, null, 2));
  }

  if (problems.length) {
    console.error(`[verify] FAILED on Node ${process.version}:`);
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    `[verify] OK on Node ${process.version}: ${results.length} test file(s) across ${REQUIRED_PACKAGES.length} package(s), ${aggregateCounts.pass} test(s) passed, 0 failed.`
  );
}

const isMain = fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1] ?? '');
if (isMain) await main();
