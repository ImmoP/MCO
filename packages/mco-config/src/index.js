import nodePath from 'node:path';
import nodeOs from 'node:os';
import { readFile, mkdir } from 'node:fs/promises';

// Safe defaults: analyze mode never mutates messages or persists tool payloads.
export const DEFAULT_POLICY = Object.freeze({
  compress: Object.freeze({
    enabled: true,
    mode: 'analyze',
    compressorIds: Object.freeze(['json-array', 'log', 'diff', 'search', 'tabular-config', 'text-lines']),
    allowedReversibility: Object.freeze(['lossless', 'reversible-lossy']),
    minBytes: 0,
    protectedPatterns: Object.freeze([]),
  }),
  store: Object.freeze({ backend: 'auto', dir: null, ttlSeconds: null }),
  paths: Object.freeze({ config: null, store: null, logs: null }),
  log: Object.freeze({ level: 'info', payloadPreview: false }),
  // MCO-V1 is a **local beta** and is off unless the user says otherwise.
  //
  // `mode` selects the **authority** the beta runs under, and the two are not
  // interchangeable:
  //
  // - `laboratory` (the default) is the R33 path: it needs the laboratory
  //   marker *and* an isolated home, and its store is the validated isolated
  //   laboratory store;
  // - `local-beta` is the R35 path: it needs no laboratory at all, and it
  //   writes exclusively into its own beta root, which is validated against
  //   the productive per-user store before the first byte.
  //
  // The default is `laboratory`, so a configuration written before R35 keeps
  // exactly the behaviour it had. `betaStoreDir` names the beta store; `null`
  // means "the platform's beta root" (`…/mco/local-beta/originals`), which is
  // resolved at install time from the same per-user rules as the productive
  // store.
  //
  // Only these keys are configurable: the size window and the selection
  // policy are the product's, and a key which the code does not honour would
  // be a promise the configuration cannot keep.
  //
  // `selective` is the **one** exception, and it exists because the
  // selective policy is a *size window* like `compress.minBytes`: below it
  // a tool result is passed through unchanged. It is configurable so that a
  // laboratory run can state the window it measures against; the default is
  // the product's window (4 KiB). The keys are closed — the code honours
  // exactly these two, and a key it does not honour would be a promise the
  // configuration cannot keep.
  // `aggregate` is the R45 gate. It is **off** by default: replacing a table
  // with a derived aggregate is only correct when the user's own prompt asks
  // for exactly what the aggregate carries, and a product must not decide
  // that on its own. Enabled, the gate still refuses every task it cannot
  // recognise unambiguously; the switch only says "this run may try".
  // `testLog` enables one format-aware strategy for complete, successful
  // native Node.js test output. The adapter still fails closed on ambiguity.
  v1: Object.freeze({
    enabled: false,
    mode: 'laboratory',
    betaStoreDir: null,
    selective: Object.freeze({ minBytes: 4096 }),
    aggregate: Object.freeze({ enabled: false }),
    testLog: Object.freeze({ enabled: false }),
    // Phase 8: two independently switchable result strategies. `buildLog`
    // reuses the core log strategy behind a closed success gate; `gitStatus`
    // removes only git's own `(use "git …")` hint lines. Both off by default.
    buildLog: Object.freeze({ enabled: false }),
    gitStatus: Object.freeze({ enabled: false }),
    // The TK-16 tool-call optimizer is **shadow mode only**: it counts
    // repeats and never changes a call or a result. Off by default.
    optimizer: Object.freeze({ enabled: false }),
    // The TK-17 tool router **records routing decisions only**: it counts which
    // alternative was derivable and changes nothing. Off by default, and its
    // only key is the opt-in.
    router: Object.freeze({ enabled: false }),
    // The TK-18 read-argument guard is the first **active** mechanism: it
    // refuses a `read` carrying `offset`/`limit`, which the native tool does
    // not accept. Off by default; the only key is the opt-in.
    readGuard: Object.freeze({ enabled: false }),
    // TK-19/E2E-01: the reversible read-result offload. `enabled` is the
    // switch **of this strategy**; `v1.enabled` stays inert here exactly as it
    // always was for this entry point. `minBytes` is the size window below
    // which a result is never offloaded. `queryAware` (TK-20) selects the
    // preview shape — query-relevant excerpts instead of a head only — and is
    // a second, independent opt-in.
    offload: Object.freeze({ enabled: false, minBytes: 4096, queryAware: false }),
  }),
});

/** The authorities an activated MCO-V1 may run under. */
export const V1_MODES = Object.freeze(['laboratory', 'local-beta']);

const SCHEMA = Object.freeze({
  compress: ['enabled', 'mode', 'compressorIds', 'allowedReversibility', 'minBytes', 'protectedPatterns'],
  store: ['backend', 'dir', 'ttlSeconds'],
  paths: ['config', 'store', 'logs'],
  log: ['level', 'payloadPreview'],
  v1: ['enabled', 'mode', 'betaStoreDir', 'selective', 'aggregate', 'testLog', 'buildLog', 'gitStatus', 'optimizer', 'router', 'readGuard', 'offload'],
});

const ENV_KEYS = Object.freeze({
  MCO_COMPRESS_ENABLED: ['compress', 'enabled'],
  MCO_COMPRESS_MODE: ['compress', 'mode'],
  MCO_COMPRESS_COMPRESSOR_IDS: ['compress', 'compressorIds'],
  MCO_COMPRESS_ALLOWED_REVERSIBILITY: ['compress', 'allowedReversibility'],
  MCO_COMPRESS_MIN_BYTES: ['compress', 'minBytes'],
  MCO_STORE_BACKEND: ['store', 'backend'],
  MCO_STORE_DIR: ['store', 'dir'],
  MCO_STORE_TTL_SECONDS: ['store', 'ttlSeconds'],
  MCO_LOG_LEVEL: ['log', 'level'],
  MCO_LOG_PAYLOAD_PREVIEW: ['log', 'payloadPreview'],
  MCO_V1_ENABLED: ['v1', 'enabled'],
  MCO_V1_MODE: ['v1', 'mode'],
  MCO_V1_BETA_STORE_DIR: ['v1', 'betaStoreDir'],
  MCO_V1_SELECTIVE_MIN_BYTES: ['v1', 'selective', 'minBytes'],
  MCO_V1_AGGREGATE_ENABLED: ['v1', 'aggregate', 'enabled'],
  MCO_V1_TEST_LOG_ENABLED: ['v1', 'testLog', 'enabled'],
  MCO_V1_BUILD_LOG_ENABLED: ['v1', 'buildLog', 'enabled'],
  MCO_V1_GIT_STATUS_ENABLED: ['v1', 'gitStatus', 'enabled'],
  MCO_V1_OPTIMIZER_ENABLED: ['v1', 'optimizer', 'enabled'],
  MCO_V1_ROUTER_ENABLED: ['v1', 'router', 'enabled'],
  MCO_V1_READ_GUARD_ENABLED: ['v1', 'readGuard', 'enabled'],
  MCO_V1_OFFLOAD_ENABLED: ['v1', 'offload', 'enabled'],
  MCO_V1_OFFLOAD_MIN_BYTES: ['v1', 'offload', 'minBytes'],
  MCO_V1_OFFLOAD_QUERY_AWARE: ['v1', 'offload', 'queryAware'],
});

const isRecord = value => value !== null && typeof value === 'object' &&
  !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

function invalid(reason) {
  // Do not echo raw values: configuration mistakes may contain credentials.
  throw new TypeError('Invalid MCO configuration: ' + reason);
}

export function parseJsonc(input) {
  if (typeof input !== 'string') invalid('expected JSONC text');
  const out = [];
  let quoted = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const c = input[i];
    const next = input[i + 1];
    if (quoted) {
      out.push(c);
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') {
      quoted = true;
      out.push(c);
      continue;
    }
    if (c === '/' && next === '/') {
      out.push(' ', ' ');
      i += 2;
      while (i < input.length && input[i] !== '\n' && input[i] !== '\r') {
        out.push(' ');
        i += 1;
      }
      i -= 1;
      continue;
    }
    if (c === '/' && next === '*') {
      out.push(' ', ' ');
      i += 2;
      let closed = false;
      while (i < input.length) {
        if (input[i] === '*' && input[i + 1] === '/') {
          out.push(' ', ' ');
          i += 1;
          closed = true;
          break;
        }
        out.push(input[i] === '\n' || input[i] === '\r' ? input[i] : ' ');
        i += 1;
      }
      if (!closed) invalid('unterminated block comment');
      continue;
    }
    out.push(c);
  }
  if (quoted) invalid('unterminated string');
  // Comments have been replaced with whitespace; strip trailing commas only
  // when immediately followed by a closing bracket/brace outside strings.
  quoted = false;
  escaped = false;
  for (let i = 0; i < out.length; i += 1) {
    const c = out[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') {
      quoted = true;
      continue;
    }
    if (c !== ',') continue;
    let j = i + 1;
    while (j < out.length && /\s/.test(out[j])) j += 1;
    if (out[j] === '}' || out[j] === ']') out[i] = ' ';
  }
  try {
    return JSON.parse(out.join(''));
  } catch {
    invalid('JSONC syntax error');
  }
}

function mergePolicy(base, overlay) {
  if (!isRecord(overlay)) invalid('expected a top-level object');
  const result = structuredClone(base);
  for (const [section, part] of Object.entries(overlay)) {
    if (!Object.hasOwn(SCHEMA, section) || !isRecord(part)) invalid('unknown section or invalid object');
    for (const [key, value] of Object.entries(part)) {
      if (!SCHEMA[section].includes(key)) invalid('unknown key in ' + section);
      result[section][key] = value;
    }
  }
  return result;
}

export function validatePolicy(value) {
  const p = mergePolicy(DEFAULT_POLICY, value);
  const oneOf = (x, values) => values.includes(x);
  if (typeof p.compress.enabled !== 'boolean') invalid('compress.enabled must be boolean');
  if (!oneOf(p.compress.mode, ['analyze', 'apply'])) invalid('invalid compress.mode');
  if (!Array.isArray(p.compress.compressorIds) ||
      !p.compress.compressorIds.every(x => typeof x === 'string' && x.length > 0)) {
    invalid('invalid compressorIds');
  }
  if (!Array.isArray(p.compress.allowedReversibility) ||
      p.compress.allowedReversibility.length === 0 ||
      !p.compress.allowedReversibility.every(x => oneOf(x, ['lossless', 'reversible-lossy']))) {
    invalid('irreversible or unsupported reversibility is forbidden');
  }
  if (!Number.isSafeInteger(p.compress.minBytes) || p.compress.minBytes < 0) invalid('invalid minBytes');
  if (!Array.isArray(p.compress.protectedPatterns) ||
      !p.compress.protectedPatterns.every(x => typeof x === 'string')) invalid('invalid protectedPatterns');
  if (!oneOf(p.store.backend, ['auto', 'files', 'node-sqlite', 'better-sqlite3'])) invalid('invalid store.backend');
  if (p.store.dir !== null && (typeof p.store.dir !== 'string' || !p.store.dir)) invalid('invalid store.dir');
  if (p.store.ttlSeconds !== null &&
      (!Number.isSafeInteger(p.store.ttlSeconds) || p.store.ttlSeconds <= 0)) invalid('invalid ttlSeconds');
  for (const x of ['config', 'store', 'logs']) {
    if (p.paths[x] !== null && (typeof p.paths[x] !== 'string' || !p.paths[x])) invalid('invalid paths.' + x);
  }
  if (!oneOf(p.log.level, ['debug', 'info', 'warn', 'error'])) invalid('invalid log.level');
  if (typeof p.log.payloadPreview !== 'boolean') invalid('invalid payloadPreview');
  // MCO-V1 is an on/off switch only. Anything but a boolean is refused
  // rather than coerced: `enabled: "true"` is a configuration mistake, and
  // a beta which guesses at it would be active for a user who did not say so.
  if (typeof p.v1.enabled !== 'boolean') invalid('v1.enabled must be boolean');
  // The authority. A third value is not "unknown mode, pick one": it is a
  // configuration which names an authority the code cannot honour, and
  // silently falling back to either one would run a beta under an authority
  // the user did not choose.
  if (!V1_MODES.includes(p.v1.mode)) invalid('v1.mode must be one of ' + V1_MODES.join('|'));
  // `null` means "the platform beta root"; a named directory has to be an
  // absolute path. A relative path is refused here rather than resolved
  // later, because "relative to what" would be a second, silent decision
  // about where user data lands.
  if (p.v1.betaStoreDir !== null) {
    if (typeof p.v1.betaStoreDir !== 'string' || !p.v1.betaStoreDir) invalid('invalid v1.betaStoreDir');
    if (!nodePath.win32.isAbsolute(p.v1.betaStoreDir)
        && !nodePath.posix.isAbsolute(p.v1.betaStoreDir)) {
      invalid('v1.betaStoreDir must be an absolute path');
    }
  }
  // The **selective** window. It is a size, in bytes, and it is the one
  // number the laboratory may state: below it a tool result is passed
  // through unchanged. A non-integer or a negative window would be a
  // configuration mistake — "no window" is `0`, not "off".
  if (!isRecord(p.v1.selective)) invalid('invalid v1.selective');
  for (const key of Object.keys(p.v1.selective)) {
    if (key !== 'minBytes') invalid('unknown key in v1.selective');
  }
  if (!Number.isSafeInteger(p.v1.selective.minBytes) || p.v1.selective.minBytes < 0) {
    invalid('invalid v1.selective.minBytes');
  }
  // The **aggregate** gate. One boolean, and only one: the transformations
  // themselves are the code's, not the configuration's. A non-boolean is a
  // configuration mistake, not a "probably wanted" — a switch which guesses
  // is a switch nobody can trust.
  if (!isRecord(p.v1.aggregate)) invalid('invalid v1.aggregate');
  for (const key of Object.keys(p.v1.aggregate)) {
    if (key !== 'enabled') invalid('unknown key in v1.aggregate');
  }
  if (typeof p.v1.aggregate.enabled !== 'boolean') {
    invalid('v1.aggregate.enabled must be boolean');
  }
  // The format-aware test-log path is one closed opt-in switch. Detection,
  // success criteria and the selected compressor remain code-owned.
  if (!isRecord(p.v1.testLog)) invalid('invalid v1.testLog');
  for (const key of Object.keys(p.v1.testLog)) {
    if (key !== 'enabled') invalid('unknown key in v1.testLog');
  }
  if (typeof p.v1.testLog.enabled !== 'boolean') {
    invalid('v1.testLog.enabled must be boolean');
  }
  // Phase 8: one closed opt-in switch per strategy, exactly like `testLog`.
  for (const name of ['buildLog', 'gitStatus']) {
    if (!isRecord(p.v1[name])) invalid('invalid v1.' + name);
    for (const key of Object.keys(p.v1[name])) {
      if (key !== 'enabled') invalid('unknown key in v1.' + name);
    }
    if (typeof p.v1[name].enabled !== 'boolean') {
      invalid('v1.' + name + '.enabled must be boolean');
    }
  }
  // The **optimizer** is shadow mode: one boolean, and it may only say "on".
  // It has no size window and no threshold, because it measures instead of
  // deciding, and a threshold it does not honour would be a broken promise.
  if (!isRecord(p.v1.optimizer)) invalid('invalid v1.optimizer');
  for (const key of Object.keys(p.v1.optimizer)) {
    if (key !== 'enabled') invalid('unknown key in v1.optimizer');
  }
  if (typeof p.v1.optimizer.enabled !== 'boolean') {
    invalid('v1.optimizer.enabled must be boolean');
  }
  // The **router** records a decision and never acts on it. Like the optimizer
  // it has one boolean and no threshold, because a threshold would be a policy
  // this phase has no evidence to set.
  if (!isRecord(p.v1.router)) invalid('invalid v1.router');
  for (const key of Object.keys(p.v1.router)) {
    if (key !== 'enabled') invalid('unknown key in v1.router');
  }
  if (typeof p.v1.router.enabled !== 'boolean') {
    invalid('v1.router.enabled must be boolean');
  }
  // The **read guard** is active, so its shape matters more than the observers':
  // one boolean and no threshold, because a threshold would be a policy with no
  // evidence behind it.
  if (!isRecord(p.v1.readGuard)) invalid('invalid v1.readGuard');
  for (const key of Object.keys(p.v1.readGuard)) {
    if (key !== 'enabled') invalid('unknown key in v1.readGuard');
  }
  if (typeof p.v1.readGuard.enabled !== 'boolean') {
    invalid('v1.readGuard.enabled must be boolean');
  }
  // TK-19/E2E-01: the reversible read offload. `enabled` is a boolean, and
  // `minBytes` is a positive size window. `v1.enabled` is **not** consulted —
  // it never was for this entry — so its existing meaning is untouched.
  // TK-20 adds `queryAware`, the opt-in for the query-relevant preview; it
  // does not change any existing value, and an overlay that omits it keeps
  // the default (`false`).
  if (!isRecord(p.v1.offload)) invalid('invalid v1.offload');
  for (const key of Object.keys(p.v1.offload)) {
    if (key !== 'enabled' && key !== 'minBytes' && key !== 'queryAware') {
      invalid('unknown key in v1.offload');
    }
  }
  if (typeof p.v1.offload.enabled !== 'boolean') {
    invalid('v1.offload.enabled must be boolean');
  }
  if (p.v1.offload.queryAware !== undefined
      && typeof p.v1.offload.queryAware !== 'boolean') {
    invalid('v1.offload.queryAware must be boolean');
  }
  // A nested section replaces the default wholesale, so an overlay may state
  // only the switch. An absent `minBytes` then means the product window; a
  // present one must be a positive size.
  if (p.v1.offload.minBytes !== undefined
      && (!Number.isSafeInteger(p.v1.offload.minBytes) || p.v1.offload.minBytes <= 0)) {
    invalid('invalid v1.offload.minBytes');
  }
  return p;
}

/**
 * The environment a resolution starts from.
 *
 * The **live** environment is the default, because that is what a user
 * means by "my configuration". A caller which renders a plan for another
 * platform — or which isolates a run — needs a different starting point:
 * with the live environment merged in, a plan for Windows rendered on a
 * Linux host would name the *host's* `APPDATA`, and an isolated run would
 * inherit the user's `HOME`.
 *
 * The two packages of the product resolve their per-user locations from
 * **one** environment: `@mco/core` never reads `process.env` behind the
 * caller's back, and `@mco/config` does not either.
 *
 * @param {Record<string, string|undefined>|null} baseEnv
 * @param {Record<string, string|undefined>|null} overrides
 * @param {string} platform
 * @returns {Record<string, string|undefined>}
 */
export function normalizedEnvironmentFrom(baseEnv, overrides, platform) {
  const result = { ...(baseEnv ?? {}) };
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (platform === 'win32') {
      for (const existing of Object.keys(result)) {
        if (existing.toUpperCase() === key.toUpperCase()) delete result[existing];
      }
    }
    result[key] = value;
  }
  return result;
}

function envGet(env, name, platform) {
  if (platform === 'win32') {
    const found = Object.keys(env).find(x => x.toUpperCase() === name.toUpperCase());
    return found === undefined ? undefined : env[found];
  }
  return env[name];
}

function parseEnvValue(text, field) {
  if (field === 'enabled' || field === 'payloadPreview' || field === 'queryAware') {
    if (text === 'true' || text === '1') return true;
    if (text === 'false' || text === '0') return false;
    invalid('invalid boolean override');
  }
  if (field === 'minBytes' || field === 'ttlSeconds') {
    if (field === 'ttlSeconds' && text === 'null') return null;
    if (!/^\d+$/.test(text)) invalid('invalid numeric override');
    return Number(text);
  }
  if (field === 'compressorIds' || field === 'allowedReversibility') {
    if (text.trim().startsWith('[')) {
      try {
        const val = JSON.parse(text);
        if (!Array.isArray(val)) invalid('invalid array override');
        return val;
      } catch {
        invalid('invalid array override');
      }
    }
    return text.split(',').map(x => x.trim());
  }
  return text;
}

function environmentOverlay(env, platform) {
  const overlay = {};
  for (const [key, path] of Object.entries(ENV_KEYS)) {
    const raw = envGet(env, key, platform);
    if (raw === undefined || raw === '') continue;
    // The path may be deeper than one level (`v1.selective.minBytes`), so
    // the walk is explicit: a fixed depth would silently drop a key.
    let node = overlay;
    for (const [index, segment] of path.entries()) {
      if (index === path.length - 1) {
        node[segment] = parseEnvValue(raw, segment);
        break;
      }
      if (!Object.hasOwn(node, segment)) node[segment] = {};
      node = node[segment];
    }
  }
  return overlay;
}

export function resolveConfigPaths({ platform = process.platform, env: overrides,
  baseEnv = process.env, cwd = process.cwd(), home } = {}) {
  const path = platform === 'win32' ? nodePath.win32 : nodePath.posix;
  const env = normalizedEnvironmentFrom(baseEnv, overrides, platform);
  const resolvedHome = home ?? envGet(env, platform === 'win32' ? 'USERPROFILE' : 'HOME', platform) ?? nodeOs.homedir();
  let directory;
  if (platform === 'win32') {
    const appData = envGet(env, 'APPDATA', platform);
    directory = appData && path.isAbsolute(appData)
      ? appData : path.join(resolvedHome, 'AppData', 'Roaming');
  } else if (platform === 'darwin') {
    directory = path.join(resolvedHome, 'Library', 'Application Support');
  } else {
    const xdg = envGet(env, 'XDG_CONFIG_HOME', platform);
    directory = xdg && path.isAbsolute(xdg)
      ? xdg : path.join(resolvedHome, '.config');
  }
  return {
    global: path.join(directory, 'mco', 'config.jsonc'),
    project: path.join(cwd, '.mco', 'config.jsonc'),
  };
}

export async function ensurePrivateDirectory(directory, { mkdirFn = mkdir } = {}) {
  await mkdirFn(directory, { recursive: true, mode: 0o700 });
}

export async function loadConfig({ platform = process.platform, env: overrides,
  baseEnv = process.env, cwd = process.cwd(), home, readFileFn = readFile } = {}) {
  const env = normalizedEnvironmentFrom(baseEnv, overrides, platform);
  const paths = resolveConfigPaths({ platform, env, baseEnv: {}, cwd, home });
  const readOptional = async filename => {
    try {
      return parseJsonc(await readFileFn(filename, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') return {};
      throw error;
    }
  };
  let config = mergePolicy(DEFAULT_POLICY, await readOptional(paths.global));
  config = mergePolicy(config, await readOptional(paths.project));
  config = mergePolicy(config, environmentOverlay(env, platform));
  return validatePolicy(config);
}
