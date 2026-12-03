/**
 * The **per-user locations** of the supported platforms.
 *
 * MCO stores two things next to the user: the **configuration**
 * (`@mco/config`) and the **originals** (`@mco/core`). Both have to answer
 * the same question — "where is the home directory of this user?" — with the
 * same answer. When they disagree, a user who relocates their home (a
 * container, `HOME=/srv/data`, a service account) gets the configuration in
 * one tree and the originals in another, and the second one keeps growing
 * inside a directory the user no longer owns.
 *
 * ## The rule
 *
 * 1. an **explicit** value wins (a caller which knows the home);
 * 2. otherwise the **environment** of the platform:
 *    - Windows: `USERPROFILE` (the name is matched case-insensitively),
 *    - Linux and macOS: `HOME`;
 * 3. otherwise the **operating system**: `os.homedir()`.
 *
 * `os.homedir()` is the *last* resort and never the first: on POSIX it reads
 * the passwd database (or `HOME` on some platforms) and therefore ignores a
 * `HOME` which the caller has just set — which is exactly the case an
 * isolated run and an installation plan need.
 *
 * ## The platform flavour of the path
 *
 * The functions here take an explicit `platform` so a **plan** for another
 * platform can be rendered on this host. The path arithmetic therefore uses
 * `path.win32` for `win32` and `path.posix` everywhere else: a Windows plan
 * rendered on Linux has Windows separators, and a POSIX plan rendered on
 * Windows has POSIX separators.
 *
 * @module @mco/core/platform-home
 */

import nodeOs from 'node:os';
import nodePath from 'node:path';

/** The platforms MCO V1 supports natively. */
export const SUPPORTED_PLATFORMS = Object.freeze(['win32', 'linux', 'darwin']);

/**
 * The environment variable which names the home directory of a platform.
 *
 * `USERPROFILE` is the Windows one; `HOME` is the POSIX one. macOS has
 * `HOME` as well, and it is the variable every POSIX tool honours.
 */
export const HOME_VARIABLE = Object.freeze({
  win32: 'USERPROFILE',
  linux: 'HOME',
  darwin: 'HOME',
});

/**
 * The path flavour of a platform.
 *
 * @param {string} platform win32 | linux | darwin
 * @returns {typeof nodePath.win32|typeof nodePath.posix}
 */
export function pathFlavour(platform = process.platform) {
  return platform === 'win32' ? nodePath.win32 : nodePath.posix;
}

/**
 * Reads one environment variable with the **case rules of the platform**.
 *
 * Windows environment variable names are case-insensitive; POSIX names are
 * not. A lookup which ignores that answers "not set" for `appdata` on
 * Windows, and the product then falls back to a directory it did not mean.
 *
 * @param {Record<string, string|undefined>} env
 * @param {string} name
 * @param {string} [platform]
 * @returns {string|undefined}
 */
export function readEnvironmentValue(env, name, platform = process.platform) {
  if (env === null || typeof env !== 'object') return undefined;
  if (platform === 'win32') {
    const upper = name.toUpperCase();
    const found = Object.keys(env).find((key) => key.toUpperCase() === upper);
    return found === undefined ? undefined : env[found];
  }
  return env[name];
}

/**
 * The home directory of the current user.
 *
 * @param {object} [options]
 * @param {string} [options.platform] the platform to decide for
 * @param {Record<string, string|undefined>} [options.env] the environment
 * @param {string|null} [options.home] an explicit home directory
 * @returns {string}
 */
export function resolveUserHome({
  platform = process.platform, env = process.env, home = null,
} = {}) {
  if (typeof home === 'string' && home.length > 0) return home;
  const variable = HOME_VARIABLE[platform] ?? 'HOME';
  const fromEnvironment = readEnvironmentValue(env, variable, platform);
  if (typeof fromEnvironment === 'string' && fromEnvironment.length > 0) return fromEnvironment;
  return nodeOs.homedir();
}

/**
 * The per-user directories of a platform, **relative to its home**.
 *
 * The names are the ones the platform itself uses. They are returned as
 * *relative* segments so a caller can compose them with the home of the
 * platform it actually runs on — the composition is what differs between
 * Windows and POSIX, not the segments themselves.
 *
 * | purpose   | Windows                       | Linux                    | macOS                              |
 * | --------- | ----------------------------- | ------------------------ | ---------------------------------- |
 * | `config`  | `AppData\Roaming`             | `.config`                | `Library\Application Support`      |
 * | `data`    | `AppData\Local`               | `.local\share`           | `Library\Application Support`      |
 * | `state`   | `AppData\Local`               | `.local\state`           | `Library\Application Support`      |
 * | `cache`   | `AppData\Local`               | `.cache`                 | `Library\Caches`                   |
 *
 * @param {string} [platform]
 * @returns {{ config: string[], data: string[], state: string[], cache: string[] }}
 */
export function perUserRelativeDirectories(platform = process.platform) {
  if (platform === 'win32') {
    return Object.freeze({
      config: Object.freeze(['AppData', 'Roaming']),
      data: Object.freeze(['AppData', 'Local']),
      state: Object.freeze(['AppData', 'Local']),
      cache: Object.freeze(['AppData', 'Local']),
    });
  }
  if (platform === 'darwin') {
    return Object.freeze({
      config: Object.freeze(['Library', 'Application Support']),
      data: Object.freeze(['Library', 'Application Support']),
      state: Object.freeze(['Library', 'Application Support']),
      cache: Object.freeze(['Library', 'Caches']),
    });
  }
  return Object.freeze({
    config: Object.freeze(['.config']),
    data: Object.freeze(['.local', 'share']),
    state: Object.freeze(['.local', 'state']),
    cache: Object.freeze(['.cache']),
  });
}

/**
 * The absolute per-user directories of a platform.
 *
 * @param {object} [options]
 * @param {string} [options.platform]
 * @param {Record<string, string|undefined>} [options.env]
 * @param {string|null} [options.home]
 * @returns {{ home: string, config: string, data: string, state: string, cache: string }}
 */
export function perUserDirectories({
  platform = process.platform, env = process.env, home = null,
} = {}) {
  const path = pathFlavour(platform);
  const resolvedHome = resolveUserHome({ platform, env, home });
  const relative = perUserRelativeDirectories(platform);
  return Object.freeze({
    home: resolvedHome,
    config: path.join(resolvedHome, ...relative.config),
    data: path.join(resolvedHome, ...relative.data),
    state: path.join(resolvedHome, ...relative.state),
    cache: path.join(resolvedHome, ...relative.cache),
  });
}

/**
 * The environment overlay which redirects **every** per-user location of a
 * platform into `root`.
 *
 * This is the isolation primitive of the native acceptance runs and of the
 * installation plan: a child process which receives this overlay cannot
 * reach the productive per-user store, the productive configuration or the
 * productive cache — on any of the three platforms.
 *
 * The overlay replaces the variables **and** the variables' relatives:
 *
 * - Windows: `LOCALAPPDATA`, `APPDATA` and `USERPROFILE`;
 * - macOS: `HOME` (the store and the configuration both live below it);
 * - Linux: `HOME` **and** the four `XDG_*` variables, because `XDG_DATA_HOME`
 *   wins over `HOME` for the store and a leftover `XDG_DATA_HOME` would
 *   otherwise point at the productive tree even with an isolated `HOME`.
 *
 * The returned object is frozen and contains **only** the changed variables:
 * the caller merges it into the environment it hands to the child.
 *
 * @param {object} options
 * @param {string} options.root the directory which receives the per-user tree
 * @param {string} [options.platform]
 * @returns {Readonly<Record<string, string>>}
 */
export function isolatedUserEnvironment({
  root, platform = process.platform,
} = {}) {
  if (typeof root !== 'string' || root.length === 0) {
    throw new TypeError('the isolated user environment needs a root directory');
  }
  const path = pathFlavour(platform);
  const base = path.resolve(root);
  const overlay = {};
  if (platform === 'win32') {
    const profile = path.join(base, 'UserProfile');
    overlay.LOCALAPPDATA = path.join(base, 'AppData', 'Local');
    overlay.APPDATA = path.join(base, 'AppData', 'Roaming');
    overlay.USERPROFILE = profile;
    // A Windows process may honour `HOME` as well: the isolation has to
    // cover it, or the real home would leak through a POSIX-conformant
    // tool. `HOMEDRIVE` and `HOMEPATH` are the legacy spelling of the same
    // place; they are pointed at the isolated profile so a `cmd` script
    // still finds a home — just not the user's one.
    overlay.HOME = profile;
    const parsed = path.parse(profile);
    overlay.HOMEDRIVE = parsed.root.endsWith(path.sep)
      ? parsed.root.slice(0, -1)
      : parsed.root;
    overlay.HOMEPATH = parsed.dir.slice(parsed.root.length);
    return Object.freeze(overlay);
  }
  const home = path.join(base, 'home');
  overlay.HOME = home;
  if (platform === 'linux') {
    overlay.XDG_DATA_HOME = path.join(home, '.local', 'share');
    overlay.XDG_CONFIG_HOME = path.join(home, '.config');
    overlay.XDG_STATE_HOME = path.join(home, '.local', 'state');
    overlay.XDG_CACHE_HOME = path.join(home, '.cache');
  }
  return Object.freeze(overlay);
}

/**
 * The environment variables which carry a **per-user location** on a
 * platform. They are the ones an isolated run has to replace.
 *
 * @param {string} [platform]
 * @returns {readonly string[]}
 */
export function perUserEnvironmentVariables(platform = process.platform) {
  if (platform === 'win32') {
    return Object.freeze(['LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH']);
  }
  if (platform === 'linux') {
    return Object.freeze(['HOME', 'XDG_DATA_HOME', 'XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME']);
  }
  return Object.freeze(['HOME']);
}

/**
 * The **union** of the per-user variables of all supported platforms.
 *
 A child process is not necessarily platform-aware: a POSIX-conformant
 * tool on Windows still honours `HOME`, and a tool which honours
 `XDG_DATA_HOME` on Windows would find the productive store. The isolation
 therefore removes **every** known per-user variable, whichever platform
 named it, and replaces the ones of its own platform.
 *
 @returns {readonly string[]}
 */
export function allPerUserEnvironmentVariables() {
  return Object.freeze([
    ...new Set([
      ...perUserEnvironmentVariables('win32'),
      ...perUserEnvironmentVariables('linux'),
      ...perUserEnvironmentVariables('darwin'),
    ]),
  ]);
}
