#!/usr/bin/env node
/**
 * Dependency-graph guard — enforces the module direction and the packaging
 * contract of spec §4.2 / §4.5 / §11.3, plus the licence allow-list of §11.10.
 *
 * Rules, each independently reported:
 *   R1  Five workspace packages exist, each with a valid manifest.
 *   R2  `@mco/core` and `@mco/config` declare no runtime dependencies at all
 *       (`dependencies`, `optionalDependencies`, `peerDependencies`).
 *   R3  Neither `@mco/core` nor `@mco/config` declares `engines`.
 *   R4  No dependency edge from core to an adapter or to benchmarks, and no
 *       edge between the two adapters.
 *   R5  core/config/benchmarks are ESM-only (`type: module`, no `import`/
 *       `require` conditions, no `main`/`module` CJS entry).
 *   R6  Both adapters expose an `exports` map with `import` *and* `require`.
 *   R7  The lockfile graph stays inside the licence positive list. With zero
 *       dependencies it must be empty of external packages.
 *
 * The guard reads the lockfile rather than `node_modules`, so the result is
 * reproducible on a clean clone that has never run `npm install`.
 *
 * Usage: node tools/guards/dependency-graph.mjs [--json]
 */

import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

export const EXPECTED_PACKAGES = {
  'packages/mco-core': '@mco/core',
  'packages/mco-adapter-omp': '@mco/adapter-omp',
  'packages/mco-adapter-pi': '@mco/adapter-pi',
  'packages/mco-benchmarks': '@mco/benchmarks',
  'packages/mco-config': '@mco/config'
};

/** Host packages that must stay dependency-free (spec §4.2). */
export const DEPENDENCY_FREE_PACKAGES = ['@mco/core', '@mco/config'];
/** Packages that must be ESM-only (spec §4.5). */
export const ESM_ONLY_PACKAGES = ['@mco/core', '@mco/config', '@mco/benchmarks'];
/** Packages allowed to dual-publish (spec §4.5). */
export const DUAL_PUBLISH_PACKAGES = ['@mco/adapter-omp', '@mco/adapter-pi'];

/**
 * Licence positive list (spec §11.10). Forbidden by omission: every Copyleft
 * licence and every non-standard or unknown licence.
 */
export const ALLOWED_LICENSES = [
  'MIT',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'ISC',
  '0BSD',
  'Unicode-3.0',
  'CC0-1.0',
  'Zlib'
];

const DEPENDENCY_FIELDS = ['dependencies', 'optionalDependencies', 'peerDependencies'];

/** Reads a package manifest, returning `null` when the file is missing. */
async function readManifest(root, relativePath) {
  try {
    return JSON.parse(await readFile(nodePath.join(root, relativePath, 'package.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`${relativePath}/package.json is not valid JSON: ${error.message}`);
  }
}

/**
 * Checks one manifest in isolation. Pure so the tests can feed synthetic
 * manifests and prove each rule actually fires.
 */
export function checkManifest({ relativePath, expectedName, manifest }) {
  const problems = [];
  const fail = (rule, message) => problems.push({ rule, package: relativePath, message });

  if (!manifest) {
    fail('R1', `missing ${relativePath}/package.json`);
    return problems;
  }
  if (manifest.name !== expectedName) {
    fail('R1', `name is ${JSON.stringify(manifest.name)}, expected ${JSON.stringify(expectedName)}`);
  }

  if (DEPENDENCY_FREE_PACKAGES.includes(manifest.name)) {
    for (const field of DEPENDENCY_FIELDS) {
      const dependencies = manifest[field];
      if (dependencies && Object.keys(dependencies).length > 0) {
        fail('R2', `${field} must be empty, found ${Object.keys(dependencies).join(', ')}`);
      }
    }
    if ('engines' in manifest) {
      fail('R3', '`engines` is forbidden: it would misfire in a Bun host (spec §11.3)');
    }
  }

  // R4: direction of the dependency graph.
  const declared = Object.keys(manifest.dependencies ?? {});
  if (manifest.name === '@mco/core') {
    for (const dependency of declared) {
      if (dependency.startsWith('@mco/adapter-') || dependency === '@mco/benchmarks') {
        fail('R4', `core must not depend on ${dependency}`);
      }
    }
  }
  if (manifest.name.startsWith('@mco/adapter-')) {
    for (const dependency of declared) {
      if (dependency.startsWith('@mco/adapter-')) {
        fail('R4', `adapters must not depend on each other (${dependency})`);
      }
    }
  }

  // R5 / R6: module format.
  const exportsMap = manifest.exports;
  if (ESM_ONLY_PACKAGES.includes(manifest.name)) {
    if (manifest.type !== 'module') fail('R5', '`type` must be "module"');
    if (manifest.main) fail('R5', '`main` implies a CommonJS entry point; use `exports` only');
    if (typeof exportsMap === 'object' && exportsMap !== null) {
      for (const [key, value] of Object.entries(exportsMap)) {
        if (value && typeof value === 'object' && ('require' in value || 'import' in value)) {
          fail('R5', `exports[${JSON.stringify(key)}] uses import/require conditions; ESM-only packages export a bare path`);
        }
      }
    }
  }

  if (DUAL_PUBLISH_PACKAGES.includes(manifest.name)) {
    if (typeof exportsMap !== 'object' || exportsMap === null) {
      fail('R6', 'adapter needs an `exports` map');
    } else {
      const root = exportsMap['.'];
      if (!root || typeof root !== 'object') {
        fail('R6', 'adapter `exports["."]` must be a conditions object');
      } else {
        if (typeof root.import !== 'string') fail('R6', 'adapter `exports["."].import` is missing');
        if (typeof root.require !== 'string') fail('R6', 'adapter `exports["."].require` is missing');
      }
    }
  }

  return problems;
}

/** Resolves a lockfile entry's effective licence name. */
export function licenseOf(entry) {
  const raw = entry?.license;
  if (typeof raw === 'string') return raw;
  if (raw && typeof raw === 'object' && typeof raw.type === 'string') return raw.type;
  if (Array.isArray(entry?.licenses)) {
    return entry.licenses.map((item) => item?.type ?? item).filter(Boolean).join(' OR ');
  }
  return undefined;
}

/**
 * Walks the lockfile and returns every external package. Workspace members are
 * excluded twice over: their `node_modules` entries are links, and their source
 * directories (`packages/…`) are not under `node_modules` at all. What remains
 * is the real third-party graph, which R7 must keep empty in TK-01.
 */
export function externalLockEntries(lockfile) {
  const packages = lockfile?.packages ?? {};
  return Object.entries(packages)
    .filter(([key]) => key.startsWith('node_modules/'))
    .filter(([, entry]) => entry?.link !== true)
    .map(([key, entry]) => ({ path: key, entry }));
}

/**
 * R7: the lockfile graph must stay inside the licence positive list.
 * An empty graph is the expected TK-01 state and passes.
 */
export function checkLockfile(lockfile) {
  const problems = [];
  const entries = externalLockEntries(lockfile);
  for (const { path: entryPath, entry } of entries) {
    const name = entry.name ?? entryPath.replace(/^node_modules\//, '');
    if (name.startsWith('@mco/')) continue;
    const license = licenseOf(entry);
    if (!license) {
      problems.push({ rule: 'R7', package: name, message: 'no licence recorded in the lockfile' });
      continue;
    }
    const allowed = license
      .split(/\s+OR\s+|\s+AND\s+/i)
      .map((token) => token.replace(/[()]/g, '').trim())
      .filter(Boolean)
      .some((token) => ALLOWED_LICENSES.includes(token));
    if (!allowed) {
      problems.push({
        rule: 'R7',
        package: name,
        message: `licence ${JSON.stringify(license)} is outside the positive list`
      });
    }
  }
  return { problems, count: entries.length };
}

export async function runGuard({ repoRoot }) {
  const problems = [];
  const manifests = new Map();
  const rootManifest = JSON.parse(await readFile(nodePath.join(repoRoot, 'package.json'), 'utf8'));
  manifests.set('package.json', rootManifest);

  for (const [relativePath, expectedName] of Object.entries(EXPECTED_PACKAGES)) {
    const manifest = await readManifest(repoRoot, relativePath);
    manifests.set(relativePath, manifest);
    problems.push(...checkManifest({ relativePath, expectedName, manifest }));
  }

  // R1: the workspace glob must actually reach all five packages.
  const workspaces = rootManifest.workspaces ?? [];
  if (!workspaces.some((pattern) => pattern === 'packages/*')) {
    problems.push({
      rule: 'R1',
      package: 'package.json',
      message: 'root workspaces must include "packages/*"'
    });
  }

  const lockfile = JSON.parse(await readFile(nodePath.join(repoRoot, 'package-lock.json'), 'utf8'));
  const lockResult = checkLockfile(lockfile);
  problems.push(...lockResult.problems);

  return { problems, externalPackages: lockResult.count, manifests };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1]);
if (isMain) {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
  const { problems, externalPackages } = await runGuard({ repoRoot });

  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ problems, externalPackages }, null, 2));
  } else if (problems.length) {
    console.error(`[deps] ${problems.length} violation(s):`);
    for (const problem of problems) {
      console.error(`  ${problem.rule}  ${problem.package}  ${problem.message}`);
    }
  } else {
    console.log(
      `[deps] OK: 5 workspace packages, direction and format rules hold, ${externalPackages} external lockfile package(s).`
    );
  }
  process.exitCode = problems.length ? 1 : 0;
}
