import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import { checkSource, loadBaseline } from '../../tools/guards/toolchain.mjs';
import { runGuard as runDependencyGuard } from '../../tools/guards/dependency-graph.mjs';
import { validateMatrix, MATRIX_ROWS } from '../../tools/ci/generate-matrix.mjs';
import { evaluateRun, parseCounts } from '../../scripts/verify.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/**
 * Environment for nested runs. A test that starts `node --test` inherits
 * `NODE_TEST_CONTEXT`, which makes the child report to the outer runner and
 * exit 0 regardless of failures. Stripping it restores standalone exit codes,
 * which is what these tests assert on.
 */
function childEnv() {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_WORKER_ID;
  return env;
}

/** Runs a command and returns `{ code, output }` without throwing. */
function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: repoRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv(),
      ...options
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

/**
 * The verifier reads a structured summary, not human-facing reporter styling.
 * These samples pin both the explicit TAP format used for nested runs and the
 * spec-style summary that a user may still see in an interactive npm test.
 */
test('runner self-test: verifier recognizes TAP and spec summary counts', () => {
  assert.deepEqual(parseCounts('# tests 1\n# pass 0\n# fail 1\n'), { pass: 0, fail: 1 });
  assert.deepEqual(parseCounts('# tests 1\n# pass 1\n# fail 0\n'), { pass: 1, fail: 0 });
  assert.deepEqual(parseCounts('ℹ tests 1\nℹ pass 0\nℹ fail 1\n'), { pass: 0, fail: 1 });
});

/**
 * The acceptance criterion is "the runner works", not "the runner exits 0".
 * A failing test must make the suite exit non-zero, otherwise a green matrix
 * would prove nothing.
 */
test('runner self-test: a failing test turns the suite red', async () => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-red-'));
  try {
    await writeFile(
      nodePath.join(directory, 'failing.test.mjs'),
      [
        "import { test } from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('deliberately failing', () => { assert.equal(1, 2); });",
        ''
      ].join('\n'),
      'utf8'
    );
    const { code, output } = await run(process.execPath, ['--test', '--test-reporter=tap', 'failing.test.mjs'], {
      cwd: directory
    });
    assert.notEqual(code, 0, 'a failing test must exit non-zero');
    const counts = parseCounts(output);
    assert.equal(counts.fail, 1, `expected one failure, output was:\n${output}`);
    assert.ok(evaluateRun({ label: 'failing.test.mjs', code, output }).length > 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('runner self-test: a passing test turns the suite green', async () => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-green-'));
  try {
    await writeFile(
      nodePath.join(directory, 'passing.test.mjs'),
      [
        "import { test } from 'node:test';",
        "import assert from 'node:assert/strict';",
        "test('deliberately passing', () => { assert.equal(1, 1); });",
        ''
      ].join('\n'),
      'utf8'
    );
    const { code, output } = await run(process.execPath, ['--test', '--test-reporter=tap', 'passing.test.mjs'], {
      cwd: directory
    });
    assert.equal(code, 0);
    assert.deepEqual(evaluateRun({ label: 'passing.test.mjs', code, output }), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * A directory with no test file exits 0 on `node --test`. `verify.mjs` must
 * therefore reject an empty run; otherwise "no tests ran" could pass as green.
 */
test('runner self-test: an empty run is rejected by the verifier', async () => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-empty-'));
  try {
    const { code, output } = await run(process.execPath, ['--test', '--test-reporter=tap'], { cwd: directory });
    assert.equal(code, 0, 'node --test exits 0 with no tests: that is the hazard');
    const problems = evaluateRun({ label: 'empty', code, output });
    assert.ok(problems.length > 0, 'an empty run must not be accepted as green');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/**
 * The guard must fail a real pull request. Running the CLI against a temporary
 * violating file proves the wiring (exit code + message), not just the pure
 * function the unit tests cover.
 */
test('guard CLI: exits non-zero and names the offending API on a violation', async () => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-guard-'));
  try {
    const file = nodePath.join(directory, 'violating.mjs');
    await writeFile(file, "import * as fsp from 'node:fs/promises';\nawait fsp.mkdtempDisposable('/tmp');\n", 'utf8');
    const { code, output } = await run(process.execPath, ['tools/guards/toolchain.mjs', file]);
    assert.equal(code, 1, `expected exit 1, output was:\n${output}`);
    assert.match(output, /mkdtempDisposable/);
    assert.match(output, /Node v22\./);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('guard CLI: exits zero on clean first-party source', async () => {
  const { code, output } = await run(process.execPath, ['tools/guards/toolchain.mjs']);
  assert.equal(code, 0, output);
  assert.match(output, /\[toolchain\] OK/);
});

test('guard CLI: the dependency guard passes on the real workspace', async () => {
  const { code, output } = await run(process.execPath, ['tools/guards/dependency-graph.mjs']);
  assert.equal(code, 0, output);
  assert.match(output, /\[deps\] OK/);
});

test('guard CLI: the CI generator reports the committed workflow as in sync', async () => {
  const { code, output } = await run(process.execPath, ['tools/ci/generate-matrix.mjs', '--check']);
  assert.equal(code, 0, output);
  assert.match(output, /in sync/);
});

/**
 * The committed baseline must be reproducible: a stale baseline would let a
 * forbidden API slip through as "available on the floor".
 */
test('baseline: the committed floor data matches the pinned Node versions', async () => {
  const baseline = await loadBaseline(repoRoot);
  assert.equal(baseline.floor.version, 'v22.23.4');
  assert.deepEqual(baseline.comparisonVersions, ['v24.22.2', 'v26.13.0']);
  // `mkdtempDisposable` is the canonical Node 24+ file API used by the tests.
  assert.ok(baseline.aboveFloor.members['fs/promises'].includes('mkdtempDisposable'));
  assert.ok(!baseline.modules['fs/promises'].includes('mkdtempDisposable'));
});

test('workspace: the lockfile contains no external package', async () => {
  const lockfile = JSON.parse(await readFile(nodePath.join(repoRoot, 'package-lock.json'), 'utf8'));
  const external = Object.keys(lockfile.packages ?? {}).filter(
    (key) => key.startsWith('node_modules/') && lockfile.packages[key].link !== true
  );
  assert.deepEqual(external, [], 'TK-01 may not introduce a single external dependency');
});

test('security: no secrets, store content or provider config in the scaffold', async () => {
  const files = ['package.json', 'packages/mco-core/package.json', 'packages/mco-config/package.json'];
  const forbidden = [/api[_-]?key\s*[:=]/i, /secret\s*[:=]/i, /token\s*[:=]/i, /password\s*[:=]/i];
  for (const relative of files) {
    const text = await readFile(nodePath.join(repoRoot, relative), 'utf8');
    for (const pattern of forbidden) {
      assert.ok(!pattern.test(text), `${relative} must not contain credentials (${pattern})`);
    }
  }
});
