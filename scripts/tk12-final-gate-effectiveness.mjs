#!/usr/bin/env node
/**
 * TK-12 — effectiveness check of the corrections.
 *
 * For every finding the corresponding fix is taken back (reverted) in the
 * working tree and the **targeted** negative test is run. The test
 * **must** fail: a negative proof which survives the removal of its fix
 * proves nothing.
 *
 * ## The evidence is a single, named test
 *
 * The check runs **one** test at a time, in **isolation**:
 *
 * - only the named test of the named file is executed
 *   (`--test-name-pattern`), so a failure of an unrelated test can never
 *   be mistaken for the effect of the reversion;
 * - the TAP output is parsed, and the verdict is decided on **that**
 *   test's own result line — not on the process exit code and not on a
 *   substring anywhere in the output.
 *
 * ## The statuses
 *
 * | status | meaning |
 * | --- | --- |
 * | `CAUGHT` | the targeted test **ran** and **failed** without the fix |
 * | `NOT CAUGHT` | the targeted test ran and **passed** without the fix: the proof is ineffective |
 * | `INCONCLUSIVE` | the targeted test did not run (import error, timeout, no matching test) |
 * | `FAIL` | the reversion could not be applied at all |
 *
 * An import error, a timeout or the failure of another test therefore
 * never yields `CAUGHT`: the proof of the correction would be unfounded.
 *
 * The script restores the working tree afterwards; it never commits.
 *
 * Usage: node scripts/tk12-final-gate-effectiveness.mjs
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The upper bound for one targeted test run. */
const TEST_TIMEOUT_MS = 120_000;
/**
 * The reversions. Each one undoes exactly one correction and names the
 * **single** test which proves that correction. The test is run in
 * isolation, so only that test's own result decides the verdict.
 */
const LIFECYCLE_TEST = 'packages/mco-adapter-omp/test/tk12-final-gate-lifecycle.test.mjs';
const BINDING_TEST = 'packages/mco-adapter-omp/test/tk12-store-isolation-binding.test.mjs';
const SHUTDOWN_TEST = 'packages/mco-adapter-omp/test/tk12-shutdown-completion.test.mjs';

const REVERSIONS = [
  {
    id: 'finding-1',
    file: 'packages/mco-adapter-omp/src/tk12-release-gate.js',
    // Undo the lock-down of the laboratory environment: the check takes
    // the caller's `env` object again, and the issuer takes the options.
    patches: [
      {
        from: 'export function laboratoryEnvironment() {\n  const env = process.env;',
        to: 'export function laboratoryEnvironment({ env = process.env } = {}) {',
      },
      {
        from: 'export function createOmpLaboratoryIssuer() {',
        to: 'export function createOmpLaboratoryIssuer(options = {}) {',
      },
      {
        from: '      if (!laboratoryEnvironment()) {',
        to: '      if (!laboratoryEnvironment(options)) {',
      },
    ],
    test: {
      file: LIFECYCLE_TEST,
      name: 'proof 1: a synthetic environment never issues a laboratory capability',
    },
  },
  {
    id: 'finding-2',
    file: 'packages/mco-adapter-omp/src/tk12-omp-extension.js',
    // Undo the barrier: the shutdown does not wait for a running
    // initialization, and the initialization does not check the barrier
    // after the backend was created. That is exactly the race the review
    // found: the store was opened *after* the shutdown.
    patches: [
      {
        from: '        const pending = initializing;\n'
          + '        if (pending !== null) {\n'
          + '          await pending.catch(() => undefined);\n'
          + '        }',
        to: '        const pending = null;\n'
          + '        if (pending !== null) {\n'
          + '          await pending.catch(() => undefined);\n'
          + '        }',
      },
      {
        from: '      // The shutdown began while the backend was being created: the\n'
          + '      // backend is released again and the store is never opened.\n'
          + "      if (lifecycleState !== 'initializing') {\n"
          + '        await releaseHandle(handle);\n'
          + '        state.admitted = false;\n'
          + '        report.code = TK12_RELEASE_GATE_CODES.INIT_CLOSED;\n'
          + '        return;\n'
          + '      }',
        to: '      // (reverted: no barrier check after the backend was created)',
      },
    ],
    test: {
      file: LIFECYCLE_TEST,
      name: 'proof 2: a shutdown during a delayed initialization refuses the late admission',
    },
  },
  {
    id: 'finding-3',
    file: 'packages/mco-adapter-omp/src/tk12-release-gate.js',
    // Undo the version check: a contradicting live marker falls back to
    // the laboratory assertion again.
    patches: [
      {
        from: "    if (proof.reported !== null) {\n"
          + '      // The host reports a version and it is not the pinned one. This is a\n'
          + '      // mismatch, not an absence of proof.\n'
          + '      return { holds: false, code: TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH };\n'
          + '    }',
        to: "    if (proof.reported !== null) {\n"
          + '      if (authority === TK12_RELEASE_AUTHORITY.RELEASE) {\n'
          + '        return { holds: false, code: TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH };\n'
          + '      }\n'
          + '    }',
      },
    ],
    test: {
      file: LIFECYCLE_TEST,
      name: 'proof 3: a contradicting live version marker refuses the admission',
    },
  },
  {
    id: 'finding-4',
    file: 'packages/mco-adapter-omp/src/tk12-omp-extension.js',
    // Undo the strict catalogue proof: an unreadable catalogue counts as
    // an unknown, and an unknown is accepted.
    patches: [
      {
        from: "  function hostKnowsTool() {\n"
          + '    const getAllTools = api?.getAllTools;\n'
          + "    if (typeof getAllTools !== 'function') return false;\n"
          + '    let tools;\n'
          + '    try {\n'
          + '      tools = getAllTools.call(api);\n'
          + '    } catch {\n'
          + '      return false;\n'
          + '    }\n'
          + '    if (!Array.isArray(tools)) return false;\n'
          + '    return tools.some((tool) => ownData(tool, \'name\') === RESTORE_TOOL);\n'
          + '  }',
        to: "  function hostKnowsTool() {\n"
          + '    const getAllTools = api?.getAllTools;\n'
          + "    if (typeof getAllTools !== 'function') return null;\n"
          + '    let tools;\n'
          + '    try {\n'
          + '      tools = getAllTools.call(api);\n'
          + '    } catch {\n'
          + '      return null;\n'
          + '    }\n'
          + '    if (!Array.isArray(tools)) return null;\n'
          + '    return tools.some((tool) => ownData(tool, \'name\') === RESTORE_TOOL);\n'
          + '  }',
      },
      {
        from: '      if (hostKnowsTool() !== true) {',
        to: '      if (hostKnowsTool() === false) {',
      },
    ],
    test: {
      file: LIFECYCLE_TEST,
      name: 'proof 4: an unproven tool catalogue keeps the mutation path in bypass',
    },
  },
  {
    id: 'finding-5',
    file: 'packages/mco-adapter-omp/src/tk12-omp-extension.js',
    // Undo the isolated-store demand of the laboratory authority: the
    // extension falls back to the platform default again.
    patches: [
      {
        from: "      if (laboratoryAuthority && (storeFactory === null || laboratoryStore.ok !== true)) {\n"
          + '        report.code = laboratoryStore.ok === true\n'
          + '          ? TK12_RELEASE_GATE_CODES.LAB_STORE_REQUIRED\n'
          + '          : laboratoryStore.code;\n'
          + '        return;\n'
          + '      }',
        to: '      // (reverted: no isolated store demand)',
      },
    ],
    test: {
      file: LIFECYCLE_TEST,
      name: 'proof 1: a laboratory capability never opens the productive standard store',
    },
  },
  {
    id: 'finding-5-native',
    file: 'scripts/tk12-omp-host-integration.mjs',
    // Undo the content comparison: the runner's `snapshotsMatch` degrades
    // to the old lock-file-only proof, so a modified user store is no
    // longer detected.
    patches: [
      {
        from: 'export function snapshotsMatch(before, after) {\n'
          + '  if (before.size !== after.size) return false;\n'
          + '  for (const [key, value] of before) {\n'
          + '    if (!after.has(key)) return false;\n'
          + '    if (after.get(key) !== value) return false;\n'
          + '  }\n'
          + '  return true;\n'
          + '}',
        to: 'export function snapshotsMatch(before, after) {\n'
          + '  // (reverted: the lock file alone was never a proof)\n'
          + '  return true;\n'
          + '}',
      },
    ],
    test: {
      file: LIFECYCLE_TEST,
      name: 'proof 5: a modified user store fails the comparison even without a lock file',
    },
  },
  {
    id: 'finding-6-binding',
    file: 'packages/mco-adapter-omp/src/tk12-omp-extension.js',
    // Undo the **binding** between the declared store directory and the
    // opened store: the check of the directory the handle really opened
    // is removed, so a factory may open the productive store behind a
    // valid laboratory declaration.
    patches: [
      {
        from: "      if (expectedDirectoryForFactory !== null\n"
          + "        && !sameDirectory(handle.directory, expectedDirectoryForFactory)) {",
        to: '      if (false) {',
      },
    ],
    test: {
      file: BINDING_TEST,
      name: 'a valid declared laboratory path with a factory for the productive store is refused',
    },
  },
  {
    id: 'finding-7-settlement',
    file: 'packages/mco-adapter-omp/src/tk12-omp-extension.js',
    // Undo the **settlement** barrier: a second concurrent shutdown
    // resolves the settlement again instead of waiting for the running
    // one, so the settlement answers while the teardown is unfinished.
    patches: [
      {
        from: '      const running = shutdownRun;\n'
          + '      if (running !== null) await running.catch(() => undefined);',
        to: '      shutdown.resolve();',
      },
    ],
    test: {
      file: SHUTDOWN_TEST,
      name: 'two concurrent shutdowns with a delayed close settle only after the release',
    },
  },
];

function read(file) {
  return readFileSync(path.join(ROOT, file), 'utf8');
}

function write(file, content) {
  writeFileSync(path.join(ROOT, file), content, 'utf8');
}

/**
 * Runs **one** named test in isolation and decides its own result.
 *
 * The verdict is read from the TAP output, not from the exit code: the
 * exit code only says that *something* failed. The parser looks for the
 * result line of the named test itself.
 *
 * @param {{ file: string, name: string }} target the test to run
 * @returns {{ status: 'PASSED' | 'FAILED' | 'INCONCLUSIVE', detail: string }}
 */
function runTargetedTest(target) {
  let output = '';
  let timedOut = false;
  try {
    output = String(execFileSync(
      process.execPath,
      [
        '--test',
        '--test-reporter=tap',
        '--test-name-pattern=' + target.name,
        target.file,
      ],
      { cwd: ROOT, stdio: 'pipe', timeout: TEST_TIMEOUT_MS, encoding: 'utf8' },
    ) ?? '');
  } catch (error) {
    output = String(error.stdout ?? '') + String(error.stderr ?? '');
    timedOut = error.killed === true || error.signal === 'SIGTERM';
  }

  // The TAP plan line says how many tests were executed. `1..0` means
  // the name pattern matched nothing: the targeted test did **not** run,
  // and nothing can be concluded from it.
  const plan = /^1\.\.(\d+)$/m.exec(output);
  if (plan === null) {
    return {
      status: 'INCONCLUSIVE',
      detail: 'the test runner produced no TAP plan: the module could not be loaded',
    };
  }
  if (Number(plan[1]) === 0) {
    return {
      status: 'INCONCLUSIVE',
      detail: `no test matched "${target.name}": the targeted test did not run`,
    };
  }
  if (timedOut) {
    return {
      status: 'INCONCLUSIVE',
      detail: 'the targeted test timed out: its result is unknown',
    };
  }
  // The result line of the targeted test itself. A file-level failure
  // (an import error) reports the **file** as `not ok`, not the test.
  const failed = new RegExp('^not ok \\d+ - ' + escapeRegExp(target.name) + '$', 'm');
  const passed = new RegExp('^ok \\d+ - ' + escapeRegExp(target.name) + '$', 'm');
  if (failed.test(output)) {
    return {
      status: 'FAILED',
      detail: `the targeted test failed without the fix: "${target.name}"`,
    };
  }
  if (passed.test(output)) {
    return {
      status: 'PASSED',
      detail: `the targeted test passed without the fix: "${target.name}"`,
    };
  }
  return {
    status: 'INCONCLUSIVE',
    detail: `the targeted test reported no result of its own: "${target.name}"`,
  };
}

/** Escapes a string for use inside a regular expression. */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const results = [];
for (const reversion of REVERSIONS) {
  const original = read(reversion.file);
  let patched = original;
  let applied = true;
  for (const patch of reversion.patches) {
    if (!patched.includes(patch.from)) {
      applied = false;
      results.push({
        id: reversion.id,
        status: 'FAIL',
        detail: `the reversion could not be applied: the anchor was not found: ${patch.from.slice(0, 60)}`,
      });
      break;
    }
    patched = patched.replace(patch.from, patch.to);
  }
  if (!applied) continue;

  write(reversion.file, patched);
  let outcome;
  try {
    outcome = runTargetedTest(reversion.test);
  } finally {
    write(reversion.file, original);
  }
  // `CAUGHT` is only awarded on a **proven** failure of the targeted
  // test. An import error, a timeout or a test which did not run at all
  // is `INCONCLUSIVE` — the correction would be unproven.
  const status = outcome.status === 'FAILED' ? 'CAUGHT'
    : outcome.status === 'PASSED' ? 'NOT CAUGHT'
      : 'INCONCLUSIVE';
  results.push({
    id: reversion.id,
    status,
    detail: outcome.detail,
  });
}

for (const result of results) {
  process.stdout.write(`${result.id.padEnd(20)} ${result.status.padEnd(14)} ${result.detail}\n`);
}
const caught = results.filter((result) => result.status === 'CAUGHT').length;
const inconclusive = results.filter((result) => result.status === 'INCONCLUSIVE').length;
const notCaught = results.filter((result) => result.status === 'NOT CAUGHT').length;
const failed = results.filter((result) => result.status === 'FAIL').length;
process.stdout.write(
  `EFFECTIVENESS ${caught === results.length ? 'PASS' : 'FAIL'}`
  + ` (${caught}/${results.length} CAUGHT, ${notCaught} NOT CAUGHT,`
  + ` ${inconclusive} INCONCLUSIVE, ${failed} FAIL)\n`,
);
process.exitCode = caught === results.length ? 0 : 1;
