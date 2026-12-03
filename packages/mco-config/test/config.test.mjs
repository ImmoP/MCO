import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, stat, rm } from 'node:fs/promises';
import nodePath from 'node:path';
import nodeOs from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_POLICY, parseJsonc, resolveConfigPaths, validatePolicy,
  loadConfig, ensurePrivateDirectory,
} from '@mco/config';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(nodePath.join(packageRoot, 'package.json'), 'utf8'));

/** The `v1` block with every documented default. */
const V1_DEFAULTS = Object.freeze({
  enabled: false, mode: 'laboratory', betaStoreDir: null,
  selective: { minBytes: 4096 }, aggregate: { enabled: false }, testLog: { enabled: false },
  buildLog: { enabled: false }, gitStatus: { enabled: false },
  optimizer: { enabled: false }, router: { enabled: false }, readGuard: { enabled: false },
  offload: { enabled: false, minBytes: 4096, queryAware: false },
});

function fakeReader(files) {
  return async file => {
    if (Object.hasOwn(files, file)) return files[file];
    const e = new Error('not found');
    e.code = 'ENOENT';
    throw e;
  };
}

test('package remains ESM-only and dependency-free', () => {
  assert.equal(manifest.name, '@mco/config');
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.engines, undefined);
  assert.equal(manifest.exports['.'], './src/index.js');
  assert.equal(manifest.main, undefined);
});

test('JSONC accepts line comments, block comments and trailing commas in nested structures', () => {
  assert.deepEqual(parseJsonc('{\n// a comment\n"a": [1, 2,], /* block */ "b": {"c": true,},\n}'), {
    a: [1, 2], b: { c: true },
  });
});

test('JSONC leaves //, /* and escaped quotes inside strings untouched', () => {
  const input = String.raw`{"url":"https://site.test/a//b","x":"/* not a comment */","quote":"the \"word\"",}`;
  assert.deepEqual(parseJsonc(input), {
    url: 'https://site.test/a//b', x: '/* not a comment */', quote: 'the "word"',
  });
});

test('JSONC rejects unclosed block comments or invalid JSON with secret-safe error', () => {
  assert.throws(() => parseJsonc('{"key":"sk-live-SENSITIVE", /* open'), /unterminated block comment/);
  assert.throws(() => parseJsonc('{"key":"sk-live-SENSITIVE", ???}'), error => {
    assert.doesNotMatch(error.message, /SENSITIVE/);
    return /JSONC syntax error/.test(error.message);
  });
});

test('defaults are analyze-only, with no payload preview and session-end TTL', () => {
  const config = validatePolicy({});
  assert.equal(config.compress.mode, 'analyze');
  assert.equal(config.log.payloadPreview, false);
  assert.equal(config.store.ttlSeconds, null);
  assert.deepEqual(config.compress.allowedReversibility, ['lossless', 'reversible-lossy']);
});

test('irreversible is a hard error, even when supplied with lossless', () => {
  assert.throws(
    () => validatePolicy({ compress: { allowedReversibility: ['lossless', 'irreversible'] } }),
    /irreversible/
  );
});

test('unknown, malformed and potentially unsafe policy keys are rejected', () => {
  assert.throws(() => validatePolicy({ unknown: { a: 1 } }));
  assert.throws(() => validatePolicy({ compress: { typo: true } }));
  assert.throws(() => validatePolicy(parseJsonc('{"__proto__":{"polluted":true}}')));
  assert.equal({}.polluted, undefined);
  assert.throws(() => validatePolicy({ store: { ttlSeconds: 0 } }));
  assert.throws(() => validatePolicy({ store: { ttlSeconds: -1 } }));
  assert.throws(() => validatePolicy({ compress: { minBytes: -2 } }));
});

test('Windows APPDATA path uses win32 separators regardless of host OS', () => {
  const paths = resolveConfigPaths({
    platform: 'win32', env: { APPDATA: 'C:\\Users\\A\\AppData\\Roaming' },
    home: 'C:\\Users\\A', cwd: 'D:\\work',
  });
  assert.equal(paths.global, 'C:\\Users\\A\\AppData\\Roaming\\mco\\config.jsonc');
  assert.equal(paths.project, 'D:\\work\\.mco\\config.jsonc');
});

test('Windows env variable keys match without case sensitivity', () => {
  const paths = resolveConfigPaths({
    platform: 'win32', env: { appdata: 'D:\\Roaming' },
    home: 'C:\\Users\\A', cwd: 'C:\\repo',
  });
  assert.equal(paths.global, 'D:\\Roaming\\mco\\config.jsonc');
});

test('Linux accepts absolute XDG_CONFIG_HOME and falls back on relative or empty', () => {
  const base = { platform: 'linux', home: '/home/mco', cwd: '/src', env: {} };
  assert.equal(resolveConfigPaths({ ...base, env: { XDG_CONFIG_HOME: '/private/config' } }).global, '/private/config/mco/config.jsonc');
  assert.equal(resolveConfigPaths({ ...base, env: { XDG_CONFIG_HOME: 'relative/path' } }).global, '/home/mco/.config/mco/config.jsonc');
  assert.equal(resolveConfigPaths({ ...base, env: { XDG_CONFIG_HOME: '' } }).global, '/home/mco/.config/mco/config.jsonc');
});

test('macOS uses Library/Application Support and not XDG or Preferences', () => {
  const paths = resolveConfigPaths({
    platform: 'darwin', home: '/Users/abc', cwd: '/Users/abc/repo',
    env: { XDG_CONFIG_HOME: '/ignore' },
  });
  assert.equal(paths.global, '/Users/abc/Library/Application Support/mco/config.jsonc');
  assert.equal(paths.project, '/Users/abc/repo/.mco/config.jsonc');
});

test('configuration is lazy: changing injected XDG after import affects every resolution', () => {
  const env = { XDG_CONFIG_HOME: '/one' };
  const common = { platform: 'linux', cwd: '/src', home: '/home/mco' };
  assert.equal(resolveConfigPaths({ ...common, env }).global, '/one/mco/config.jsonc');
  env.XDG_CONFIG_HOME = '/two';
  assert.equal(resolveConfigPaths({ ...common, env }).global, '/two/mco/config.jsonc');
});

test('loadConfig honors default < global < project < env with nested object merging', async () => {
  const opts = {
    platform: 'linux', home: '/users/mco', cwd: '/workspace',
    env: { XDG_CONFIG_HOME: '/global-config', MCO_COMPRESS_MODE: 'apply', MCO_STORE_BACKEND: 'files' },
  };
  const paths = resolveConfigPaths(opts);
  const files = {
    [paths.global]: '{"compress":{"mode":"analyze","minBytes":100},"store":{"backend":"auto"}}',
    [paths.project]: '{"compress":{"mode":"analyze","minBytes":200},"store":{"ttlSeconds":60}}',
  };
  const got = await loadConfig({ ...opts, readFileFn: fakeReader(files) });
  assert.equal(got.compress.mode, 'apply');
  assert.equal(got.compress.minBytes, 200);
  assert.equal(got.store.backend, 'files');
  assert.equal(got.store.ttlSeconds, 60);
  assert.equal(got.log.payloadPreview, false);
});

test('loadConfig ignores missing files, retaining safe defaults', async () => {
  const got = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo',
    env: { XDG_CONFIG_HOME: '/mco/.config' }, readFileFn: fakeReader({}),
  });
  assert.deepEqual(got, structuredClone(DEFAULT_POLICY));
});

test('Windows environment overrides are case-insensitive in policy loading', async () => {
  const got = await loadConfig({
    platform: 'win32', home: 'C:\\Users\\Test', cwd: 'C:\\work',
    env: { mco_compress_mode: 'apply', mco_store_backend: 'files' },
    readFileFn: fakeReader({}),
  });
  assert.equal(got.compress.mode, 'apply');
  assert.equal(got.store.backend, 'files');
});

test('invalid environment overrides fail closed and do not disclose values', async () => {
  await assert.rejects(
    () => loadConfig({ env: { MCO_COMPRESS_MODE: 'sk-live-SENSITIVE' }, readFileFn: fakeReader({}) }),
    error => {
      assert.doesNotMatch(error.message, /SENSITIVE/);
      return /invalid compress.mode/.test(error.message);
    },
  );
});

test('environment arrays and booleans use validated types', async () => {
  const got = await loadConfig({
    env: { MCO_COMPRESS_ENABLED: 'false', MCO_COMPRESS_ALLOWED_REVERSIBILITY: 'lossless',
      MCO_COMPRESS_MIN_BYTES: '120', MCO_STORE_TTL_SECONDS: 'null' },
    readFileFn: fakeReader({}),
  });
  assert.equal(got.compress.enabled, false);
  assert.deepEqual(got.compress.allowedReversibility, ['lossless']);
  assert.equal(got.compress.minBytes, 120);
  assert.equal(got.store.ttlSeconds, null);
});
test('the TK-20 query-aware switch is a validated boolean override', () => {
  const on = validatePolicy({ v1: { offload: { enabled: true, queryAware: true } } });
  assert.equal(on.v1.offload.queryAware, true);
  // An overlay which names only the switch keeps the strategy off.
  assert.equal(validatePolicy({ v1: { offload: { enabled: false, queryAware: true } } })
    .v1.offload.queryAware, true);
  assert.throws(() => validatePolicy({ v1: { offload: { enabled: true, queryAware: 'true' } } }),
    /queryAware must be boolean/);
  assert.throws(() => validatePolicy({ v1: { offload: { enabled: true, queryAware: 1 } } }),
    /queryAware must be boolean/);
});


test('new directories are created privately (0700 on POSIX)', async () => {
  const root = await mkdtemp(nodePath.join(nodeOs.tmpdir(), 'mco-config-test-'));
  const dir = nodePath.join(root, 'private');
  try {
    await ensurePrivateDirectory(dir);
    const info = await stat(dir);
    assert.equal(info.isDirectory(), true);
    if (process.platform !== 'win32') assert.equal(info.mode & 0o777, 0o700);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('path resolution uses node:path and no dirname globals', () => {
  const fn = resolveConfigPaths.toString();
  assert.doesNotMatch(fn, /__dirname|__filename/);
  assert.match(fn, /path\.join/);
});

test('MCO-V1 is off by default and does not disturb an old configuration', async () => {
  // The default policy names the block, and it is off.
  assert.deepEqual(validatePolicy({}).v1, V1_DEFAULTS);
  assert.deepEqual(DEFAULT_POLICY.v1, V1_DEFAULTS);

  // A configuration written before R33 carries no `v1` key at all. It
  // loads unchanged, and the missing block is simply off.
  const got = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo', env: {},
    readFileFn: fakeReader({
      '/mco/.config/mco/config.jsonc': '{"compress":{"mode":"apply"},"store":{"backend":"files"}}',
    }),
  });
  assert.equal(got.compress.mode, 'apply');
  assert.equal(got.store.backend, 'files');
  assert.deepEqual(got.v1, V1_DEFAULTS);
});

test('MCO-V1 is enabled only by an explicit opt-in', async () => {
  assert.deepEqual(validatePolicy({ v1: { enabled: true } }).v1,
    { ...V1_DEFAULTS, enabled: true });
  const got = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo', env: {},
    readFileFn: fakeReader({
      '/mco/.config/mco/config.jsonc': '{"v1":{"enabled":true}}',
    }),
  });
  assert.equal(got.v1.enabled, true);
  // The environment override is the documented switch for a run.
  const viaEnv = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo',
    env: { MCO_V1_ENABLED: 'true' }, readFileFn: fakeReader({}),
  });
  assert.equal(viaEnv.v1.enabled, true);
  const offAgain = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo',
    env: { MCO_V1_ENABLED: 'false' }, readFileFn: fakeReader({}),
  });
  assert.equal(offAgain.v1.enabled, false);
});

test('the MCO-V1 authority and the beta store are configurable, and a bad value is refused', async () => {
  // The authority is a named value, not a free-form string: a typo must not
  // silently select a different path.
  assert.equal(validatePolicy({ v1: { mode: 'local-beta' } }).v1.mode, 'local-beta');
  assert.throws(() => validatePolicy({ v1: { mode: 'beta' } }), /v1\.mode must be one of/);
  assert.throws(() => validatePolicy({ v1: { mode: 'Local-Beta' } }), /v1\.mode must be one of/);

  // The store directory is either absent or an absolute path. A relative one
  // is refused rather than resolved later, because "relative to what" would be
  // a second, silent decision about where user data lands.
  assert.equal(validatePolicy({ v1: { betaStoreDir: null } }).v1.betaStoreDir, null);
  assert.equal(
    validatePolicy({ v1: { betaStoreDir: 'C:\\beta\\originals' } }).v1.betaStoreDir,
    'C:\\beta\\originals',
  );
  assert.equal(validatePolicy({ v1: { betaStoreDir: '/srv/beta' } }).v1.betaStoreDir, '/srv/beta');
  assert.throws(() => validatePolicy({ v1: { betaStoreDir: 'relative/path' } }),
    /absolute path/);
  assert.throws(() => validatePolicy({ v1: { betaStoreDir: '' } }), /invalid v1\.betaStoreDir/);
  assert.throws(() => validatePolicy({ v1: { betaStoreDir: 42 } }), /invalid v1\.betaStoreDir/);

  // The environment carries both, and the documented names are the only ones.
  const viaEnv = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo',
    env: { MCO_V1_MODE: 'local-beta', MCO_V1_BETA_STORE_DIR: '/srv/beta' },
    readFileFn: fakeReader({}),
  });
  assert.equal(viaEnv.v1.mode, 'local-beta');
  assert.equal(viaEnv.v1.betaStoreDir, '/srv/beta');
});

test('the selective window is configurable, and a bad value is refused', async () => {
  // Das Fenster ist eine **Größe in Bytes**, keine Wahrheitswert-Flagge.
  // `0` bedeutet "kein Fenster" — jedes Ergebnis wird geprüft — und wird
  // nicht mit "aus" verwechselt.
  assert.equal(validatePolicy({ v1: { selective: { minBytes: 1024 } } }).v1.selective.minBytes, 1024);
  assert.equal(validatePolicy({ v1: { selective: { minBytes: 0 } } }).v1.selective.minBytes, 0);

  // Die Konfigurationsdatei darf es nennen:
  const viaFile = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo', env: {},
    readFileFn: fakeReader({
      '/mco/.config/mco/config.jsonc': '{"v1":{"enabled":true,"selective":{"minBytes":2048}}}',
    }),
  });
  assert.equal(viaFile.v1.selective.minBytes, 2048);

  // Und die Umgebung darf es nennen:
  const viaEnv = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo',
    env: { MCO_V1_SELECTIVE_MIN_BYTES: '512' },
    readFileFn: fakeReader({}),
  });
  assert.equal(viaEnv.v1.selective.minBytes, 512);

  // Eine Größe, die keine ist, wird **abgelehnt**, nicht gerundet:
  assert.throws(() => validatePolicy({ v1: { selective: { minBytes: -1 } } }),
    /invalid v1\.selective\.minBytes/);
  assert.throws(() => validatePolicy({ v1: { selective: { minBytes: 1.5 } } }),
    /invalid v1\.selective\.minBytes/);
  assert.throws(() => validatePolicy({ v1: { selective: { minBytes: '4096' } } }),
    /invalid v1\.selective\.minBytes/);
  // Und ein Schlüssel, den der Code nicht ehrt, wird abgelehnt:
  assert.throws(() => validatePolicy({ v1: { selective: { maxBytes: 4096 } } }),
    /unknown key in v1\.selective/);
});

test('an invalid MCO-V1 configuration is refused, never coerced', () => {
  // A string is not a boolean. Guessing would activate a beta nobody asked
  // for, so the value is rejected instead.
  assert.throws(() => validatePolicy({ v1: { enabled: 'true' } }), /v1\.enabled must be boolean/);
  assert.throws(() => validatePolicy({ v1: { enabled: 1 } }), /v1\.enabled must be boolean/);
  // Keys the code does not honour are refused, not ignored: a documented
  // key that does nothing is a broken promise.
  assert.throws(() => validatePolicy({ v1: { minWireModel: 1 } }), /unknown key in v1/);
  // The optimizer is one boolean and nothing else: it measures, it does not
  // decide, so it has no threshold to configure.
  assert.throws(() => validatePolicy({ v1: { optimizer: { minBytes: 1 } } }),
    /unknown key in v1\.optimizer/);
  assert.throws(() => validatePolicy({ v1: { optimizer: { enabled: 'true' } } }),
    /v1\.optimizer\.enabled must be boolean/);
  assert.deepEqual(validatePolicy({ v1: { optimizer: { enabled: true } } }).v1.optimizer,
    { enabled: true });
});
test('format-aware test-log compression is a closed explicit opt-in', async () => {
  assert.equal(validatePolicy({}).v1.testLog.enabled, false);
  assert.equal(validatePolicy({ v1: { testLog: { enabled: true } } }).v1.testLog.enabled, true);
  assert.throws(() => validatePolicy({ v1: { testLog: { enabled: 'true' } } }),
    /v1\.testLog\.enabled must be boolean/);
  assert.throws(() => validatePolicy({ v1: { testLog: { format: 'node' } } }),
    /unknown key in v1\.testLog/);

  const viaFile = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo', env: {},
    readFileFn: fakeReader({
      '/mco/.config/mco/config.jsonc': '{"v1":{"testLog":{"enabled":true}}}',
    }),
  });
  assert.equal(viaFile.v1.testLog.enabled, true);

  const viaEnv = await loadConfig({
    platform: 'linux', home: '/mco', cwd: '/repo',
    env: { MCO_V1_TEST_LOG_ENABLED: 'true' }, readFileFn: fakeReader({}),
  });
  assert.equal(viaEnv.v1.testLog.enabled, true);
});

test('the environment refuses an unusable MCO-V1 override', async () => {
  await assert.rejects(
    () => loadConfig({
      platform: 'linux', home: '/mco', cwd: '/repo',
      env: { MCO_V1_ENABLED: 'yes' }, readFileFn: fakeReader({}),
    }),
    /invalid boolean override/,
  );
});
