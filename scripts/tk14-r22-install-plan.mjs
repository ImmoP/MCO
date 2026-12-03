#!/usr/bin/env node
/**
 * TK-14 / R22 — the **installation plan** of MCO V1.
 *
 * ## What it does
 *
 * It computes the **filesystem changes** an installation would make and
 * prints them. It writes **nothing**: there is no `--apply`, and there is
 * no code path which would write. The plan is a *description* of the
 * intended state, and a description is what an operator needs before the
 * first byte is written into a user's home.
 *
 * ## Why a plan and not an installer
 *
 * The installation touches three places a user cares about:
 *
 * - the **configuration** directory (one file, `config.jsonc`);
 * - the **originals** directory (the store, created on first write);
 * - the **OMP extension registration** (the host's own extension list).
 *
 * All three differ per platform, and two of them differ per *host*
 * (Windows: `%LOCALAPPDATA%`; Linux: `$XDG_DATA_HOME`; macOS:
 * `~/Library/Application Support`). A plan which is rendered on the wrong
 * platform is worse than no plan, so the platform is an **argument**, not a
 * guess — and the default is the host the plan runs on.
 *
 * ## The contract the plan states
 *
 * | aspect | rule |
 * | --- | --- |
 * | runtime | Node.js **22.23.4** or **24.22.2** (the two pinned lines) |
 * | OMP | **18.20.2**, **18.20.3** or **18.22.0** (the qualified builds) |
 * | permissions | the store and the configuration directory are private (`0700` on POSIX) |
 * | update | an automatic update may **not** replace a qualified runtime |
 * | rollback | the installation is additive; a rollback removes the registration and the configuration, **keeps** the originals |
 * | uninstallation | the originals survive by default; `--purge` is an explicit, separate act |
 *
 * ## Usage
 *
 * ```bash
 * node scripts/tk14-r22-install-plan.mjs                    # the host's platform
 * node scripts/tk14-r22-install-plan.mjs --platform linux   # a plan for Linux
 * node scripts/tk14-r22-install-plan.mjs --platform darwin --json
 * ```
 *
 * @module scripts/tk14-r22-install-plan
 */

/**
 * The **representative home** of a platform.
 *
 * A plan for a platform which is not the host's platform cannot use the
 * host's home: `C:\Users\alice` is not the home of a Linux user, and a plan
 * which mixes the two is worse than no plan. The representative home is a
 * **placeholder** — it names the shape of the path, not a real user.
 *
 * @param {string} platform
 * @returns {string}
 */
export function representativeHome(platform) {
  if (platform === 'win32') return 'C:\\Users\\mco';
  if (platform === 'darwin') return '/Users/mco';
  return '/home/mco';
}

import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  defaultOriginalStoreDirectory,
  perUserDirectories,
  resolveUserHome,
  SUPPORTED_PLATFORMS,
} from '../packages/mco-core/src/index.js';
import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { QUALIFIED_OMP_VERSIONS } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';

/** The Node lines MCO V1 supports. */
export const SUPPORTED_NODE_LINES = Object.freeze(['22.23.4', '24.22.2']);

/** The modes of the plan. */
export const PLAN_MODE = Object.freeze({
  INSTALL: 'install',
  UPDATE: 'update',
  ROLLBACK: 'rollback',
  UNINSTALL: 'uninstall',
});

/**
 * The **planned changes** of one mode.
 *
 * Every entry names the path, the kind of the change and whether the change
 * touches **user data**. The last flag is the one an operator has to look
 * at: a change which touches user data is never performed silently.
 */
function changesOf(mode, { configFile, storeDirectory, extensionRegistration }) {
  switch (mode) {
    case PLAN_MODE.INSTALL:
      return [
        { path: configFile, change: 'create', touchesUserData: false, note: 'the user configuration' },
        { path: storeDirectory, change: 'create', touchesUserData: true, note: 'the originals directory' },
        { path: extensionRegistration, change: 'register', touchesUserData: false, note: 'the OMP extension registration' },
      ];
    case PLAN_MODE.UPDATE:
      return [
        { path: configFile, change: 'update', touchesUserData: false, note: 'the user configuration' },
        { path: storeDirectory, change: 'keep', touchesUserData: true, note: 'the originals stay untouched' },
        { path: extensionRegistration, change: 'register', touchesUserData: false, note: 'the OMP extension registration' },
      ];
    case PLAN_MODE.ROLLBACK:
      return [
        { path: configFile, change: 'restore', touchesUserData: false, note: 'the previous configuration' },
        { path: storeDirectory, change: 'keep', touchesUserData: true, note: 'the originals survive a rollback' },
        { path: extensionRegistration, change: 'unregister', touchesUserData: false, note: 'the OMP extension registration' },
      ];
    case PLAN_MODE.UNINSTALL:
      return [
        { path: configFile, change: 'remove', touchesUserData: false, note: 'the user configuration' },
        { path: storeDirectory, change: 'keep', touchesUserData: true, note: 'the originals survive an uninstallation' },
        { path: extensionRegistration, change: 'unregister', touchesUserData: false, note: 'the OMP extension registration' },
      ];
    default:
      throw new TypeError(`unknown plan mode: ${mode}`);
  }
}

/**
 * The path of the OMP extension registration of a platform.
 *
 * The registration lives next to the OMP configuration of the user: on
 * Windows in the roaming application data, on Linux and macOS below the
 * user's home.
 *
 * @param {object} options
 * @returns {string}
 */
export function extensionRegistrationPath({ platform, env = process.env, home = null } = {}) {
  const directories = perUserDirectories({ platform, env, home });
  const base = platform === 'win32' ? directories.config : directories.home;
  const flavour = platform === 'win32' ? path.win32 : path.posix;
  return flavour.join(base, '.omp', 'extensions.json');
}

/**
 * Builds the plan of one mode on one platform.
 *
 * @param {object} [options]
 * @param {string} [options.mode] install | update | rollback | uninstall
 * @param {string} [options.platform] win32 | linux | darwin
 * @param {Record<string, string|undefined>} [options.env]
 * @param {string|null} [options.home]
 * @returns {object} the plan
 */
export function buildInstallPlan({
  mode = PLAN_MODE.INSTALL,
  platform = process.platform,
  env = process.env,
  home = null,
} = {}) {
  if (!SUPPORTED_PLATFORMS.includes(platform)) {
    throw new TypeError(`unknown platform: ${platform}`);
  }
  if (!Object.values(PLAN_MODE).includes(mode)) {
    throw new TypeError(`unknown plan mode: ${mode}`);
  }
  const resolvedHome = home !== null
    ? home
    : (platform === process.platform
      ? resolveUserHome({ platform, env, home: null })
      : representativeHome(platform));
  // The plan resolves its paths from the **given** environment only: the
  // live environment of the host must not leak into the plan of another
  // platform.
  const configFile = resolveConfigPaths({
    platform, env, baseEnv: {}, cwd: resolvedHome, home: resolvedHome,
  }).global;
  const storeDirectory = defaultOriginalStoreDirectory({ platform, env, home: resolvedHome });
  const extensionRegistration = extensionRegistrationPath({
    platform, env, home: resolvedHome,
  });
  const changes = changesOf(mode, { configFile, storeDirectory, extensionRegistration });
  return Object.freeze({
    mode,
    platform,
    at: new Date().toISOString(),
    runtime: Object.freeze({
      node: Object.freeze([...SUPPORTED_NODE_LINES]),
      omp: Object.freeze([...QUALIFIED_OMP_VERSIONS]),
      note: 'a version which is not named here is refused',
    }),
    paths: Object.freeze({
      home: resolvedHome,
      configFile,
      storeDirectory,
      extensionRegistration,
    }),
    permissions: Object.freeze(
      platform === 'win32'
        ? Object.freeze({ note: 'Windows has no POSIX mode: the per-user directories inherit the ACL of the user profile' })
        : Object.freeze({ mode: '0700', note: 'the store and the configuration directory are private to the user' }),
    ),
    changes: Object.freeze(changes),
    /** The plan writes nothing. This flag is the guarantee, not a promise. */
    writes: false,
    userDataAtRisk: changes.some((change) => change.touchesUserData && change.change === 'remove'),
  });
}

/**
 * Renders the plan as Markdown.
 *
 * @param {object} plan
 * @returns {string}
 */
export function renderPlanMarkdown(plan) {
  const lines = [];
  lines.push(`## MCO V1 — ${plan.mode} plan for ${plan.platform}`);
  lines.push('');
  lines.push(`**Home:** \`${plan.paths.home}\``);
  lines.push('');
  lines.push('| path | change | user data | note |');
  lines.push('| --- | --- | --- | --- |');
  for (const change of plan.changes) {
    lines.push(`| \`${change.path}\` | ${change.change} | ${change.touchesUserData ? 'yes' : 'no'} | ${change.note} |`);
  }
  lines.push('');
  lines.push(`**Runtime:** Node ${plan.runtime.node.join(' / ')}, OMP ${plan.runtime.omp.join(' / ')}.`);
  lines.push(`**Permissions:** ${plan.permissions.note}.`);
  lines.push(`**This plan writes nothing** (\`writes: ${plan.writes}\`).`);
  return lines.join('\n');
}

/**
 * The command line entry point.
 */
function main() {
  const platformIndex = process.argv.indexOf('--platform');
  const platform = platformIndex >= 0 ? process.argv[platformIndex + 1] : process.platform;
  const modeIndex = process.argv.indexOf('--mode');
  const mode = modeIndex >= 0 ? process.argv[modeIndex + 1] : PLAN_MODE.INSTALL;
  const plan = buildInstallPlan({ platform, mode });
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
  } else {
    process.stdout.write(`${renderPlanMarkdown(plan)}\n`);
  }
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) main();
