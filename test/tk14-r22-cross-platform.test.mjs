/**
 * TK-14 / R22 — the cross-platform contract of MCO V1.
 *
 * The tests here pin the **properties** the cross-platform work established:
 *
 * 1. the configuration and the originals resolve the home directory by the
 *    **same rule** on every platform;
 * 2. an isolated run replaces **every** per-user location of a platform, so
 *    a child cannot reach the user's store, configuration or cache;
 * 3. a compatibility cell may only claim `PASS_NATIVE` with an execution
 *    record, and a static proof is never accepted for a native requirement;
 * 4. the installation plan writes nothing and keeps the user's data.
 *
 * The suite runs **without a provider** and **without an installed host**:
 * the only network it uses is the loopback interface of the transport check.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  allPerUserEnvironmentVariables,
  defaultOriginalStoreDirectory,
  isolatedUserEnvironment,
  perUserEnvironmentVariables,
  resolveUserHome,
} from '../packages/mco-core/src/index.js';
import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import {
  assertSandboxPaths,
  isolatedProductiveStoreDirectory,
  isolatedRunEnvironment,
} from '../scripts/tk14-r22-isolation.mjs';
import {
  R22_FUNCTIONS,
  R22_MATRIX_CODES,
  R22_PLATFORMS,
  R22_STATUS,
  buildMatrix,
  checkCell,
  createCell,
  isNativeProof,
  renderMatrixMarkdown,
  summarizeMatrix,
} from '../scripts/tk14-r22-compatibility-matrix.mjs';
import {
  PLAN_MODE,
  buildInstallPlan,
  representativeHome,
  renderPlanMarkdown,
} from '../scripts/tk14-r22-install-plan.mjs';
import { R22_CHECKS, runNativeAcceptance } from '../scripts/tk14-r22-native-acceptance.mjs';

const PLATFORM_HOMES = Object.freeze({
  win32: 'C:\\Users\\alice',
  linux: '/home/alice',
  darwin: '/Users/alice',
});

/** An environment which names a home, per platform. */
function environmentOf(platform) {
  if (platform === 'win32') return { USERPROFILE: PLATFORM_HOMES.win32, LOCALAPPDATA: 'C:\\Users\\alice\\AppData\\Local' };
  return { HOME: PLATFORM_HOMES[platform] };
}

test('the home directory is the environment first and the operating system second', () => {
  assert.equal(resolveUserHome({ platform: 'linux', env: { HOME: '/srv/data' } }), '/srv/data');
  assert.equal(resolveUserHome({ platform: 'darwin', env: { HOME: '/srv/data' } }), '/srv/data');
  assert.equal(resolveUserHome({ platform: 'win32', env: { USERPROFILE: 'C:\\srv' } }), 'C:\\srv');
  // An explicit value wins over the environment.
  assert.equal(resolveUserHome({ platform: 'linux', env: { HOME: '/srv/data' }, home: '/opt' }), '/opt');
});

test('the Windows home variable is matched case-insensitively', () => {
  assert.equal(resolveUserHome({ platform: 'win32', env: { userprofile: 'C:\\srv' } }), 'C:\\srv');
});

test('the configuration and the originals live in the same tree on every platform', () => {
  for (const platform of R22_PLATFORMS) {
    const env = environmentOf(platform);
    const config = resolveConfigPaths({
      platform, env, baseEnv: {}, cwd: PLATFORM_HOMES[platform], home: PLATFORM_HOMES[platform],
    });
    const store = defaultOriginalStoreDirectory({
      platform, env, home: PLATFORM_HOMES[platform],
    });
    assert.ok(
      config.global.startsWith(PLATFORM_HOMES[platform]),
      `the configuration of ${platform} is not below the home`,
    );
    assert.ok(
      store.startsWith(PLATFORM_HOMES[platform]),
      `the originals of ${platform} are not below the home`,
    );
  }
});

test('the store follows an overridden HOME, not the home of the operating system', () => {
  const store = defaultOriginalStoreDirectory({
    platform: 'linux', env: { HOME: '/srv/data' }, home: null,
  });
  assert.equal(store, path.posix.join('/srv/data', '.local', 'share', 'mco', 'originals'));
});

test('an isolated run replaces every per-user location of the platform', () => {
  for (const platform of R22_PLATFORMS) {
    const overlay = isolatedUserEnvironment({ root: '/tmp/isolated', platform });
    const declared = perUserEnvironmentVariables(platform);
    for (const name of declared) {
      assert.equal(typeof overlay[name], 'string', `${platform} does not replace ${name}`);
      // `HOMEDRIVE` names a drive letter, not a location.
      if (name === 'HOMEDRIVE') continue;
      assert.ok(
        overlay[name].includes('isolated'),
        `${platform} replaces ${name} with a path outside the isolation root`,
      );
    }
  }
});

test('an isolated run removes every per-user location of every platform', () => {
  const env = {
    ...process.env,
    HOME: '/home/the-real-user',
    USERPROFILE: 'C:\\Users\\the-real-user',
    XDG_DATA_HOME: '/home/the-real-user/.local/share',
    XDG_CONFIG_HOME: '/home/the-real-user/.config',
    APPDATA: 'C:\\Users\\the-real-user\\AppData\\Roaming',
    LOCALAPPDATA: 'C:\\Users\\the-real-user\\AppData\\Local',
    OPENAI_API_KEY: 'sk-must-not-reach-the-child',
  };
  for (const platform of R22_PLATFORMS) {
    const isolated = isolatedRunEnvironment({ root: '/tmp/isolated', platform, env });
    for (const name of allPerUserEnvironmentVariables()) {
      // `HOMEDRIVE` names a drive letter, not a location: the isolated
      // profile may well live on the same drive, and the drive alone
      // reveals nothing. A variable which is not set cannot leak.
      if (name === 'HOMEDRIVE' || env[name] === undefined) continue;
      assert.notEqual(
        isolated[name],
        env[name],
        `${platform} let the parent's ${name} through`,
      );
    }
  }
});

test('the isolated store of a run lies inside the isolation root', () => {
  for (const platform of R22_PLATFORMS) {
    const root = platform === 'win32' ? 'C:\\iso' : '/iso';
    const store = isolatedProductiveStoreDirectory({ root, platform, env: {} });
    assert.ok(store.startsWith(root), `${platform} resolves the store outside the isolation root`);
  }
});

test('sandbox paths reject a symlink or junction which escapes the run root', async (t) => {
  const parent = await mkdtemp(path.join(tmpdir(), 'mco-r23-path-escape-'));
  try {
    const root = path.join(parent, 'sandbox');
    const outside = path.join(parent, 'outside');
    const alias = path.join(root, 'alias');
    await mkdir(root);
    await mkdir(outside);
    try {
      await symlink(outside, alias, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      t.skip(`the host cannot create a directory link: ${error?.code ?? 'unknown'}`);
      return;
    }
    assert.throws(
      () => assertSandboxPaths({ root, paths: { store: path.join(alias, 'store') } }),
      error => error?.code === 'MCO_R23_SANDBOX_ESCAPE',
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('sandbox paths accept unresolved descendants only when their canonical ancestor is inside', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r23-contained-'));
  try {
    const paths = {
      home: path.join(root, 'user', 'home'),
      config: path.join(root, 'user', 'config', 'mco', 'config.jsonc'),
      store: path.join(root, 'store'),
      ledger: path.join(root, 'ledger'),
    };
    const report = assertSandboxPaths({ root, paths });
    assert.equal(report.root, await import('node:fs/promises').then(({ realpath }) => realpath(root)));
    assert.deepEqual(Object.keys(report.paths), Object.keys(paths));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a compatibility cell may only claim PASS_NATIVE with an execution record', () => {
  const withoutEvidence = createCell({
    platform: 'win32', function: 'store', status: R22_STATUS.PASS_NATIVE,
  });
  assert.equal(checkCell(withoutEvidence).code, R22_MATRIX_CODES.NATIVE_EVIDENCE_MISSING);

  const foreignEvidence = createCell({
    platform: 'win32', function: 'store', status: R22_STATUS.PASS_NATIVE,
    evidence: { kind: 'native-execution', command: 'node scripts/x.mjs', platform: 'linux' },
  });
  assert.equal(checkCell(foreignEvidence).code, R22_MATRIX_CODES.EVIDENCE_PLATFORM_MISMATCH);

  const proven = createCell({
    platform: 'win32', function: 'store', status: R22_STATUS.PASS_NATIVE,
    evidence: { kind: 'native-execution', command: 'node scripts/x.mjs', platform: 'win32' },
  });
  assert.equal(checkCell(proven).ok, true);
});

test('a static proof is well-formed but never a native proof', () => {
  for (const entry of R22_FUNCTIONS) {
    const cell = createCell({
      platform: 'linux', function: entry.id, status: R22_STATUS.PASS_STATIC,
    });
    assert.equal(checkCell(cell).ok, true, `${entry.id} rejected a well-formed cell`);
    assert.equal(isNativeProof(cell), false, `${entry.id} accepted a static proof as a native proof`);
  }
});

test('a cell which is not a pass has to say why', () => {
  for (const status of [R22_STATUS.NOT_EXECUTED, R22_STATUS.BLOCKED, R22_STATUS.NOT_APPLICABLE]) {
    const cell = createCell({ platform: 'darwin', function: 'restore', status });
    assert.equal(checkCell(cell).code, R22_MATRIX_CODES.REASON_MISSING);
  }
});

test('a matrix without cells is a matrix of NOT_EXECUTED, never of passes', () => {
  const matrix = buildMatrix([]);
  const summary = summarizeMatrix(matrix);
  assert.equal(summary.rows, R22_PLATFORMS.length * R22_FUNCTIONS.length);
  assert.equal(summary.nativeProven, 0);
  assert.equal(summary.byStatus[R22_STATUS.NOT_EXECUTED], summary.rows);
  assert.equal(summary.gaps.length, summary.rows);
});

test('the matrix renders every function on every platform', () => {
  const markdown = renderMatrixMarkdown(buildMatrix([]));
  for (const entry of R22_FUNCTIONS) {
    assert.ok(markdown.includes(`| ${entry.id} |`), `the matrix does not mention ${entry.id}`);
  }
});

test('the installation plan writes nothing and keeps the user data', () => {
  for (const mode of Object.values(PLAN_MODE)) {
    for (const platform of R22_PLATFORMS) {
      const plan = buildInstallPlan({ mode, platform, env: {}, home: representativeHome(platform) });
      assert.equal(plan.writes, false);
      assert.equal(plan.userDataAtRisk, false, `${mode} on ${platform} puts the user data at risk`);
      const store = plan.changes.find((change) => change.path === plan.paths.storeDirectory);
      assert.notEqual(store.change, 'remove', `${mode} on ${platform} removes the originals`);
      assert.equal(store.touchesUserData, true);
    }
  }
});

test('the installation plan names the runtime and the permissions of the platform', () => {
  const windows = buildInstallPlan({ mode: PLAN_MODE.INSTALL, platform: 'win32', env: {}, home: representativeHome('win32') });
  const linux = buildInstallPlan({ mode: PLAN_MODE.INSTALL, platform: 'linux', env: {}, home: representativeHome('linux') });
  assert.ok(windows.runtime.node.includes('22.23.4'));
  assert.ok(windows.runtime.omp.includes('18.20.2'));
  assert.equal(windows.permissions.mode, undefined);
  assert.equal(linux.permissions.mode, '0700');
  assert.ok(linux.paths.storeDirectory.includes('.local/share/mco/originals'));
});

test('the installation plan renders a readable table', () => {
  const plan = buildInstallPlan({ mode: PLAN_MODE.INSTALL, platform: 'linux', env: {}, home: representativeHome('linux') });
  const markdown = renderPlanMarkdown(plan);
  assert.match(markdown, /\| path \| change \| user data \| note \|/);
  assert.match(markdown, /writes: false/);
});

test('the native acceptance covers the ten platform-relevant functions', async () => {
  assert.equal(R22_CHECKS.length, 10);
  const report = await runNativeAcceptance();
  assert.equal(report.checks.length, R22_CHECKS.length);
  for (const check of report.checks) {
    assert.ok(R22_CHECKS.includes(check.id), `the acceptance reported an unknown check ${check.id}`);
    assert.notEqual(check.outcome, 'FAIL', `the check ${check.id} failed: ${check.note}`);
  }
});

test('the native acceptance keeps its artefacts below the directory it was given', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r22-cleanup-'));
  try {
    await runNativeAcceptance({ root });
    const { readdir } = await import('node:fs/promises');
    const entries = await readdir(root);
    assert.ok(entries.length > 0, 'the acceptance wrote nothing below its own directory');
    // The directory belongs to the caller: the runner does not remove it.
    assert.equal(existsSync(root), true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the native acceptance removes the temporary directory it created itself', async () => {
  // The acceptance creates its own directory under the **system** temporary
  // directory and removes it again. The old check diffed a listing of that
  // shared directory before and after the call — so a `mco-r22-*` directory
  // created by a **concurrent** test between the two listings looked exactly
  // like a leak from this one. Under the aggregate runner that happened in
  // roughly one run out of three, and it said nothing about the acceptance.
  //
  // The observation is now the call's **own** directory: the report names its
  // root, and only that path is asserted to be gone. A foreign directory in the
  // shared tmpdir can no longer be attributed to this call.
  const report = await runNativeAcceptance();
  assert.equal(report.paths.root.startsWith(tmpdir()), true, 'the acceptance created its own directory');
  assert.equal(existsSync(report.paths.root), false, 'the acceptance removed the directory it created');
});
