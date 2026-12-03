#!/usr/bin/env node
/**
 * TK-14 / R22 — the **per-user isolation** of a native acceptance run.
 *
 * ## Why this module exists
 *
 * The native runners hand a child process an environment. The product looks
 * for its per-user locations in that environment:
 *
 * - the **store** (`@mco/core`): `%LOCALAPPDATA%\mco\originals` on Windows,
 *   `$XDG_DATA_HOME/mco/originals` (or `~/.local/share/…`) on Linux,
 *   `~/Library/Application Support/mco/originals` on macOS;
 * - the **configuration** (`@mco/config`): `%APPDATA%\mco\config.jsonc`,
 *   `$XDG_CONFIG_HOME/mco/config.jsonc`, `~/Library/Application Support/mco/…`.
 *
 * A runner which only replaces `LOCALAPPDATA` isolates the child **on
 * Windows and nowhere else**. On Linux and macOS the child keeps the real
 * `HOME`, and with it the real productive store — while the sentinel and the
 * watch point at a Windows-shaped directory the child can never reach. The
 * assertion "the user store was not touched" would then be **vacuous**:
 * it would pass on a run which had in fact opened the user's store.
 *
 * This module therefore builds the environment from **one** rule: every
 * variable which carries a per-user location is **removed** from the parent
 * environment and **replaced** by an isolated value.
 *
 * ## The rule
 *
 * | platform | removed and replaced                                  |
 * | -------- | ------------------------------------------------------- |
 * | Windows  | `LOCALAPPDATA`, `APPDATA`, `USERPROFILE`                |
 * | Linux    | `HOME`, `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME` |
 * | macOS    | `HOME`                                                  |
 *
 * The names are matched **case-insensitively** on Windows, because the
 * environment of a Windows process is case-insensitive.
 *
 * @module scripts/tk14-r22-isolation
 */

import { realpathSync } from 'node:fs';
import path, { posix as pathPosix, win32 as pathWin32 } from 'node:path';

import {
  allPerUserEnvironmentVariables,
  canonicalDirectoryPath,
  defaultOriginalStoreDirectory,
  isolatedUserEnvironment,
  perUserEnvironmentVariables,
} from '../packages/mco-core/src/index.js';

/**
 * The variables which carry a per-user location on a platform.
 *
 * @param {string} [platform]
 * @returns {readonly string[]}
 */
export function isolatedVariables(platform = process.platform) {
  return perUserEnvironmentVariables(platform);
}

/**
 * The environment of an isolated run.
 *
 * The parent environment is kept — a child needs `PATH`, the locale and the
 * temporary directory — but every variable which names a per-user location
 * is dropped and replaced by an isolated one.
 *
 * The dropped set is the **union** of the per-user variables of all three
 * platforms: a child is not necessarily platform-aware, and a leftover
 * `XDG_DATA_HOME` would point a Windows child at the productive store of a
 * Linux layout just as well.
 *
 * @param {object} options
 * @param {string} options.root the directory which receives the per-user tree
 * @param {string} [options.platform] the platform of the run
 * @param {Record<string, string|undefined>} [options.env] the parent environment
 * @returns {Record<string, string>}
 */
export function isolatedRunEnvironment({
  root, platform = process.platform, env = process.env,
} = {}) {
  const overlay = isolatedUserEnvironment({ root, platform });
  const removed = allPerUserEnvironmentVariables().map((name) => name.toUpperCase());
  const result = {};
  for (const [key, value] of Object.entries(env)) {
    if (removed.includes(key.toUpperCase())) continue;
    if (typeof value !== 'string') continue;
    result[key] = value;
  }
  return { ...result, ...overlay };
}

/**
 * The **productive store** as it is seen from inside the isolated run.
 *
 * The path is computed with the isolated environment, so it is the directory
 * the child *would* open — and the directory the runner has to watch and
 * the directory it has to put the sentinel into.
 *
 * @param {object} options
 * @param {string} options.root the isolation root
 * @param {string} [options.platform]
 * @param {Record<string, string|undefined>} [options.env]
 * @returns {string}
 */
export function isolatedProductiveStoreDirectory({
  root, platform = process.platform, env = process.env,
} = {}) {
  const overlay = isolatedUserEnvironment({ root, platform });
  return defaultOriginalStoreDirectory({
    platform,
    env: { ...env, ...overlay },
  });
}

/**
 * Validates every write target against the canonical identity of a sandbox.
 *
 * The deepest existing ancestor of every candidate is resolved through
 * symbolic links and Windows junctions. A not-yet-created descendant is
 * accepted only when that canonical ancestor is below the real sandbox root.
 * Callers run this immediately before opening or creating a write target.
 *
 * @param {object} options
 * @param {string} options.root an existing sandbox directory
 * @param {Record<string, string>} options.paths named write targets
 * @returns {{ root: string, paths: Record<string, string> }} canonical paths
 */
export function assertSandboxPaths({ root, paths } = {}) {
  if (typeof root !== 'string' || root.length === 0 || paths === null
      || typeof paths !== 'object' || Array.isArray(paths)) {
    throw new TypeError('the sandbox guard needs a root and named paths');
  }
  let canonicalRoot;
  try {
    canonicalRoot = path.resolve(realpathSync.native(root));
  } catch {
    const error = new Error('the sandbox root cannot be resolved');
    error.code = 'MCO_R23_SANDBOX_ROOT_UNRESOLVED';
    throw error;
  }
  const checked = {};
  for (const [name, candidate] of Object.entries(paths)) {
    const canonical = canonicalDirectoryPath(candidate);
    const relative = canonical === null ? null : path.relative(canonicalRoot, canonical);
    if (canonical === null || relative === null || relative === ''
        || relative.startsWith(`..${path.sep}`) || relative === '..'
        || path.isAbsolute(relative)) {
      const error = new Error(`the ${name} path escapes the sandbox`);
      error.code = 'MCO_R23_SANDBOX_ESCAPE';
      throw error;
    }
    checked[name] = canonical;
  }
  return Object.freeze({
    root: canonicalRoot,
    paths: Object.freeze(checked),
  });
}

/**
 * Whether a directory lies **inside** a root directory.
 *
 * The runner uses it to prove that the store it opened for the measurement
 * is not the productive one — on every platform, not only on Windows.
 *
 * @param {string} directory
 * @param {string} root
 * @param {string} [platform]
 * @returns {boolean}
 */
export function isInsideRoot(directory, root, platform = process.platform) {
  if (typeof directory !== 'string' || directory.length === 0) return false;
  if (typeof root !== 'string' || root.length === 0) return false;
  const path = platform === 'win32' ? pathWin32 : pathPosix;
  const relative = path.relative(path.resolve(root), path.resolve(directory));
  if (relative === '') return true;
  if (relative.startsWith('..')) return false;
  return !path.isAbsolute(relative);
}
