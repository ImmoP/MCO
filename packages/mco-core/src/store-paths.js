/**
 * Canonical store-path identities shared by the host adapters.
 *
 * A textual path comparison is not an isolation proof: Windows and macOS
 * are case-insensitive by default, and a junction or symbolic link gives
 * one directory another name. These helpers resolve the deepest existing
 * ancestor and compare the canonical forms.
 */
import { realpathSync, statSync } from 'node:fs';
import path, { isAbsolute } from 'node:path';

import { defaultOriginalStoreDirectory } from './store-backends.js';

/**
 * The canonical form of a directory path.
 *
 * A path which does not exist yet keeps its not-yet-created tail, while the
 * deepest existing ancestor is resolved through links.
 *
 * @param {unknown} directory
 * @returns {string|null}
 */
export function canonicalDirectoryPath(directory) {
  if (typeof directory !== 'string' || directory.length === 0) return null;
  if (!isAbsolute(directory)) return null;
  const resolved = path.resolve(directory);
  try {
    return path.resolve(realpathSync.native(resolved));
  } catch {
    const tail = [];
    let current = resolved;
    for (;;) {
      const parent = path.dirname(current);
      if (parent === current) return null;
      tail.unshift(path.basename(current));
      current = parent;
      try {
        const real = path.resolve(realpathSync.native(current));
        return path.resolve(real, ...tail);
      } catch {
        // Continue with the next ancestor.
      }
    }
  }
}

/** Whether the platform's filesystem treats paths case-insensitively. */
export function isCaseInsensitivePlatform(platform = process.platform) {
  return platform === 'win32' || platform === 'darwin';
}

function comparisonKey(canonical, platform = process.platform) {
  return isCaseInsensitivePlatform(platform) ? canonical.toLowerCase() : canonical;
}

/** Whether two paths denote the same directory. */
export function sameDirectory(left, right, platform = process.platform) {
  const a = canonicalDirectoryPath(left);
  const b = canonicalDirectoryPath(right);
  if (a === null || b === null) return false;
  return comparisonKey(a, platform) === comparisonKey(b, platform);
}

/**
 * Validates an isolated store directory against the productive per-user
 * store and the laboratory home.
 *
 * @param {unknown} directory
 * @param {object} [options]
 * @param {string} [options.laboratoryHome]
 * @returns {{ ok: boolean, code?: string, directory?: string }}
 */
export function validateIsolatedStoreDirectory(directory, options = {}) {
  if (typeof directory !== 'string' || directory.length === 0) {
    return Object.freeze({ ok: false, code: 'MCO_STORE_NOT_ISOLATED' });
  }
  if (!isAbsolute(directory)) {
    return Object.freeze({ ok: false, code: 'MCO_STORE_NOT_ISOLATED' });
  }
  const canonical = canonicalDirectoryPath(directory);
  if (canonical === null) {
    return Object.freeze({ ok: false, code: 'MCO_STORE_NOT_ISOLATED' });
  }
  let userStore = null;
  try {
    userStore = defaultOriginalStoreDirectory();
  } catch {
    return Object.freeze({ ok: false, code: 'MCO_STORE_NOT_ISOLATED' });
  }
  if (sameDirectory(canonical, userStore)) {
    return Object.freeze({ ok: false, code: 'MCO_STORE_IS_PRODUCTIVE' });
  }
  const home = options.laboratoryHome;
  if (typeof home === 'string' && home.length > 0 && isAbsolute(home)
      && sameDirectory(canonical, home)) {
    return Object.freeze({ ok: false, code: 'MCO_STORE_NOT_ISOLATED' });
  }
  return Object.freeze({ ok: true, directory: canonical });
}

/** Whether the path names an existing directory. */
export function isExistingDirectory(directory) {
  try {
    return statSync(directory).isDirectory();
  } catch {
    return false;
  }
}
