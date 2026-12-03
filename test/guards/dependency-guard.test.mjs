import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import {
  ALLOWED_LICENSES,
  DEPENDENCY_FREE_PACKAGES,
  DUAL_PUBLISH_PACKAGES,
  ESM_ONLY_PACKAGES,
  EXPECTED_PACKAGES,
  checkLockfile,
  checkManifest,
  externalLockEntries,
  licenseOf,
  runGuard
} from '../../tools/guards/dependency-graph.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

/** Minimal valid manifest for a given package name. */
function manifestFor(name, overrides = {}) {
  const base = { name, version: '0.0.0', private: true, type: 'module', exports: { '.': './src/index.js' } };
  if (DUAL_PUBLISH_PACKAGES.includes(name)) {
    base.exports = { '.': { import: './src/index.js', require: './src/index.cjs' } };
  }
  return { ...base, ...overrides };
}

function rulesFor(name, overrides) {
  return checkManifest({
    relativePath: `packages/${name}`,
    expectedName: name,
    manifest: manifestFor(name, overrides)
  }).map((problem) => problem.rule);
}

test('dependency guard: the repository satisfies every rule', async () => {
  const { problems, externalPackages } = await runGuard({ repoRoot });
  assert.deepEqual(problems, []);
  assert.equal(externalPackages, 0, 'no external package may enter the lockfile in TK-01');
});

test('dependency guard: all five packages exist with the expected names', async () => {
  for (const [directory, expectedName] of Object.entries(EXPECTED_PACKAGES)) {
    const manifest = JSON.parse(await readFile(nodePath.join(repoRoot, directory, 'package.json'), 'utf8'));
    assert.equal(manifest.name, expectedName, `${directory} must be named ${expectedName}`);
  }
});

test('dependency guard: R1 fires on a wrong name', () => {
  const problems = checkManifest({
    relativePath: 'packages/mco-core',
    expectedName: '@mco/core',
    manifest: { name: '@mco/wrong' }
  });
  assert.deepEqual(problems.map((problem) => problem.rule), ['R1']);
});

test('dependency guard: R2 fires when a host package gains any runtime dependency', () => {
  for (const name of DEPENDENCY_FREE_PACKAGES) {
    assert.ok(rulesFor(name, { dependencies: { 'left-pad': '1.0.0' } }).includes('R2'), `${name}/{dependencies}`);
    assert.ok(rulesFor(name, { optionalDependencies: { x: '1' } }).includes('R2'), `${name}/{optionalDependencies}`);
    assert.ok(rulesFor(name, { peerDependencies: { x: '1' } }).includes('R2'), `${name}/{peerDependencies}`);
  }
});

test('dependency guard: R3 fires when a host package declares engines', () => {
  for (const name of DEPENDENCY_FREE_PACKAGES) {
    assert.ok(rulesFor(name, { engines: { node: '>=24' } }).includes('R3'), name);
  }
});

test('dependency guard: R4 fires on a forbidden dependency edge', () => {
  assert.ok(rulesFor('@mco/core', { dependencies: { '@mco/adapter-omp': '0.0.0' } }).includes('R4'));
  assert.ok(rulesFor('@mco/core', { dependencies: { '@mco/benchmarks': '0.0.0' } }).includes('R4'));
  assert.ok(rulesFor('@mco/adapter-omp', { dependencies: { '@mco/adapter-pi': '0.0.0' } }).includes('R4'));
  assert.ok(rulesFor('@mco/adapter-pi', { dependencies: { '@mco/adapter-omp': '0.0.0' } }).includes('R4'));
});

test('dependency guard: R4 accepts the required adapter-to-core edge', () => {
  assert.deepEqual(rulesFor('@mco/adapter-omp', { dependencies: { '@mco/core': '0.0.0' } }), []);
});

test('dependency guard: R5 fires when an ESM-only package is not ESM-only', () => {
  for (const name of ESM_ONLY_PACKAGES) {
    assert.ok(rulesFor(name, { type: 'commonjs' }).includes('R5'), `${name} type`);
    assert.ok(rulesFor(name, { main: './index.js' }).includes('R5'), `${name} main`);
    assert.ok(
      rulesFor(name, { exports: { '.': { import: './a.js', require: './a.cjs' } } }).includes('R5'),
      `${name} dual export`
    );
  }
});

test('dependency guard: R6 fires when an adapter lacks dual publish', () => {
  for (const name of DUAL_PUBLISH_PACKAGES) {
    assert.ok(rulesFor(name, { exports: { '.': './src/index.js' } }).includes('R6'), `${name} bare export`);
    assert.ok(
      rulesFor(name, { exports: { '.': { import: './src/index.js' } } }).includes('R6'),
      `${name} missing require`
    );
    assert.ok(rulesFor(name, { exports: undefined }).includes('R6'), `${name} missing exports`);
  }
});

test('dependency guard: R7 accepts an empty lockfile graph', () => {
  const lockfile = { lockfileVersion: 3, packages: { '': { name: 'mco' } } };
  assert.deepEqual(checkLockfile(lockfile).problems, []);
  assert.equal(externalLockEntries(lockfile).length, 0);
});

test('dependency guard: R7 ignores workspace links', () => {
  const lockfile = {
    lockfileVersion: 3,
    packages: {
      '': { name: 'mco' },
      'node_modules/@mco/core': { resolved: 'packages/mco-core', link: true },
      'packages/mco-core': { name: '@mco/core', version: '0.0.0', license: 'UNLICENSED' }
    }
  };
  assert.deepEqual(checkLockfile(lockfile).problems, []);
});

test('dependency guard: R7 rejects a licence outside the positive list', () => {
  const lockfile = {
    lockfileVersion: 3,
    packages: {
      'node_modules/gpl-thing': { name: 'gpl-thing', version: '1.0.0', license: 'GPL-3.0-only' }
    }
  };
  const { problems } = checkLockfile(lockfile);
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /outside the positive list/);
});

test('dependency guard: R7 flags a dependency with no licence field', () => {
  const lockfile = {
    lockfileVersion: 3,
    packages: { 'node_modules/mystery': { name: 'mystery', version: '1.0.0' } }
  };
  assert.match(checkLockfile(lockfile).problems[0].message, /no licence/);
});

test('dependency guard: R7 accepts every licence on the positive list', () => {
  const packages = {};
  ALLOWED_LICENSES.forEach((license, index) => {
    packages[`node_modules/dep-${index}`] = { name: `dep-${index}`, version: '1.0.0', license };
  });
  assert.deepEqual(checkLockfile({ lockfileVersion: 3, packages }).problems, []);
});

test('dependency guard: R7 handles SPDX expressions and legacy licence objects', () => {
  assert.equal(licenseOf({ license: { type: 'MIT' } }), 'MIT');
  assert.equal(licenseOf({ licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] }), 'MIT OR Apache-2.0');
  const lockfile = {
    lockfileVersion: 3,
    packages: {
      'node_modules/dual': { name: 'dual', version: '1.0.0', license: '(MIT OR GPL-3.0-only)' }
    }
  };
  assert.deepEqual(checkLockfile(lockfile).problems, []);
});

test('dependency guard: the root workspace glob reaches all packages', async () => {
  const rootManifest = JSON.parse(await readFile(nodePath.join(repoRoot, 'package.json'), 'utf8'));
  assert.ok(rootManifest.workspaces.includes('packages/*'));
  assert.equal(rootManifest.private, true);
  assert.equal(rootManifest.dependencies, undefined, 'the workspace root must stay dependency-free');
});
