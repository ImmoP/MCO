/**
 * Issue #44 — the dependency-map exemption was **removed** (Phase 2.1).
 *
 * Phase 2 added an exemption that skipped a `structured-secret-pair` hit when a
 * version-shaped value sat in the dependency map of a package-shaped JSON
 * document. Phase 2.1 established that the proof was syntactic only, and that
 * `"password": "12345678"` / `"password": "20240101"` are realistic weak
 * passwords which the version grammar accepts. No property available at the
 * detector can distinguish a genuine `package.json` from an untrusted document
 * shaped like one, so the exemption is gone from every decision path.
 *
 * This file now has three jobs:
 *
 *   1. `CREDENTIAL_SHAPED` — the cases that motivated the removal. These must
 *      be **redacted**. They are the regression test for the Phase-2 defect.
 *   2. `STRICT_EVERYWHERE` — the dependency-map inputs that Phase 2 exempted
 *      are redacted again, on every channel: redactor, store, preview, bytes,
 *      and metadata.
 *   3. `ANALYSIS_ONLY` — the retained helper still measures dependency spans
 *      but cannot influence a verdict, and nothing imports it for detection.
 *
 * All values are synthetic.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import {
  JOURNAL_ID,
  STORE_MODES,
  createMemoryBackend,
  createRedactedStore,
  normalizeStoreId,
} from '../src/index.js';
import {
  createRedactor,
  createSafePreview,
  containsSecret,
  detectMatches,
  redactText,
  redactTextForStore,
  redactBytesForStore,
  textContainsSecret,
  createMetaSanitizer,
  composePatterns,
  DEFAULT_PATTERNS,
} from '../src/redaction/index.js';
import {
  analyzeDependencySpans,
  isVersionReference,
  isStrictSemver,
} from '../src/redaction/json-dependency-context.js';

/** A synthetic, obviously fake credential-shaped value. */
const SYNTHETIC_KEY = 'sk-synthetic0123456789abcdefXYZ';

const descriptor = (dependencies, extra = {}) =>
  JSON.stringify({ name: 'synthetic-pkg', version: '1.0.0', dependencies, ...extra }, null, 2);

// ---------------------------------------------------------------------------
// 1. The reason the exemption was removed
// ---------------------------------------------------------------------------

/**
 * Credential-shaped values that the version grammar **accepts**. Each one is a
 * realistic weak password, and each one sat inside the exemption's proof.
 */
const CREDENTIAL_SHAPED = [
  { name: 'eight-digit numeric password', dependency: 'password', value: '12345678' },
  { name: 'nine-digit numeric password', dependency: 'password', value: '123456789' },
  { name: 'date-shaped password', dependency: 'password', value: '20240101' },
  { name: 'semver-shaped password', dependency: 'password', value: '1.2.1' },
  { name: 'short numeric password', dependency: 'password', value: '12.3' },
  { name: 'caret-shaped cookie value', dependency: 'cookie', value: '^0.7.1' },
  { name: 'numeric token', dependency: 'token', value: '12345678' },
  { name: 'numeric secret', dependency: 'secret', value: '20240101' },
];

test('issue-44: version-shaped credentials in a package-shaped document are redacted', () => {
  for (const fixture of CREDENTIAL_SHAPED) {
    const text = descriptor({ [fixture.dependency]: fixture.value });
    const result = redactText(text);
    assert.equal(result.redacted, true, `${fixture.name}: must be redacted`);
    assert.equal(
      result.text.includes(`"${fixture.value}"`),
      false,
      `${fixture.name}: the value must not survive`,
    );
    assert.ok(result.text.includes('[REDACTED:'), `${fixture.name}: a marker must be present`);
    assert.equal(containsSecret(text), true, `${fixture.name}: containsSecret must agree`);
  }
});

test('issue-44: the grammar really does accept those values (the reason for removal)', () => {
  // If this ever fails, the exemption would have been safe for that shape — but
  // the exemption is gone regardless, and this test documents *why* it is not
  // enough to rely on the grammar.
  for (const fixture of CREDENTIAL_SHAPED) {
    assert.equal(
      isVersionReference(fixture.value),
      true,
      `${fixture.name}: "${fixture.value}" is syntactically a version reference`,
    );
  }
});

// ---------------------------------------------------------------------------
// 2. Every dependency-map input that Phase 2 exempted is redacted again
// ---------------------------------------------------------------------------

const PREVIOUSLY_EXEMPTED = [
  { name: 'dependencies map', text: descriptor({ cookie: '^0.7.1', password: '1.2.1' }) },
  {
    name: 'devDependencies map',
    text: JSON.stringify({
      name: 'synthetic-pkg', version: '2.3.4',
      devDependencies: { cookie: '~0.7.1', password: '2.0.0' },
    }, null, 2),
  },
  {
    name: 'optional + peer dependency maps',
    text: JSON.stringify({
      name: '@scope/synthetic-pkg', version: '1.0.0',
      optionalDependencies: { secret: '1.0.0' },
      peerDependencies: { token: '>=1.2.3' },
    }),
  },
  { name: 'minified metadata', text: '{"name":"p","version":"1.0.0","dependencies":{"password":"1.2.1"}}' },
  {
    name: 'nested workspace descriptor',
    text: JSON.stringify({
      name: 'root', version: '3.0.0',
      workspaces: [{ name: 'inner', version: '0.0.1', dependencies: { cookie: '0.7.1' } }],
    }),
  },
  { name: 'wildcards', text: descriptor({ cookie: '*', password: '1.x', token: '1.2.x', secret: '^1' }) },
  { name: 'prerelease', text: descriptor({ token: '1.2.3-beta.1', secret: '2.0.0-rc.1+build.5' }) },
  { name: 'union range', text: descriptor({ password: '^1.0.0||^2.0.0' }) },
  { name: 'CRLF', text: descriptor({ password: '1.2.1' }).replace(/\n/gu, '\r\n') },
];

test('issue-44: dependency maps are redacted on every text channel', () => {
  const redactor = createRedactor({ strict: true });
  for (const fixture of PREVIOUSLY_EXEMPTED) {
    const direct = redactText(fixture.text);
    assert.equal(direct.redacted, true, `${fixture.name}: redactText`);
    assert.equal(redactor.redact(fixture.text).redacted, true, `${fixture.name}: createRedactor`);
    assert.equal(
      redactTextForStore(fixture.text) === fixture.text,
      false,
      `${fixture.name}: redactTextForStore`,
    );
    assert.equal(containsSecret(fixture.text), true, `${fixture.name}: containsSecret`);
    assert.ok(detectMatches(fixture.text, DEFAULT_PATTERNS).length > 0, `${fixture.name}: detectMatches`);

    const preview = createSafePreview(fixture.text);
    assert.equal(preview.redacted, true, `${fixture.name}: preview must redact`);
    assert.equal(
      preview.preview.includes('[REDACTED:'),
      true,
      `${fixture.name}: preview carries the marker`,
    );
  }
});

test('issue-44: the byte channel redacts a dependency map too', () => {
  const body = descriptor({ password: '1.2.1' });
  const redacted = redactBytesForStore(new TextEncoder().encode(body));
  const text = new TextDecoder().decode(redacted);
  assert.equal(text.includes('"1.2.1"'), false, 'the version must not survive as bytes');
  assert.ok(text.includes('[REDACTED:'));
});

test('issue-44: no exported function accepts an exemption parameter', () => {
  // A future re-introduction would add an option somewhere; this pins the
  // absence of the Phase-2 shape instead of trusting a code review. Each call
  // passes the removed option explicitly and must still fail closed.
  const text = descriptor({ password: '1.2.1' });
  const attempt = { dependencyContext: true };

  assert.ok(detectMatches(text, DEFAULT_PATTERNS, attempt).length > 0,
    'detectMatches must still report the match');
  assert.equal(containsSecret(text, DEFAULT_PATTERNS, attempt), true,
    'containsSecret must still report a secret');
  assert.equal(redactText(text, DEFAULT_PATTERNS, attempt).redacted, true,
    'redactText must still redact');
  assert.equal(createRedactor({ strict: true, ...attempt }).redact(text).redacted, true,
    'createRedactor must still redact');
  assert.equal(createSafePreview(text, attempt).redacted, true,
    'createSafePreview must still redact');
  assert.ok(redactTextForStore(text, undefined, attempt).includes('[REDACTED:'),
    'redactTextForStore must still redact');
});

// ---------------------------------------------------------------------------
// 3. Store, preview and metadata channels
// ---------------------------------------------------------------------------

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call-44',
  sessionId: 'session-44',
  createdAt: '2026-11-12T00:00:00.000Z',
});

const decodeStored = (bytes) => new TextDecoder('utf-8').decode(bytes);

test('issue-44: the store redacts a dependency map before the write', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const body = descriptor({ cookie: '^0.7.1', password: '1.2.1' });

  const ref = await store.put(body, { ...META, sizeBytes: Buffer.byteLength(body, 'utf8') });
  const entries = (await backend.list()).filter((entry) => normalizeStoreId(entry.id) !== JOURNAL_ID);
  const persisted = decodeStored(entries[0].bytes);

  assert.equal(persisted.includes('"1.2.1"'), false, 'the version is not persisted as-is');
  assert.equal(persisted.includes('"^0.7.1"'), false, 'the cookie range is not persisted as-is');
  assert.ok(persisted.includes('[REDACTED:'), 'a marker is persisted instead');

  const restored = await store.get(ref);
  assert.equal(restored.ok, true);
  assert.equal(decodeStored(restored.content).includes('"1.2.1"'), false);
});

test('issue-44: a real secret next to a dependency map is still removed', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const body = JSON.stringify({
    name: 'p', version: '1.0.0',
    dependencies: { password: '1.2.1' },
    token: SYNTHETIC_KEY,
  }, null, 2);
  const ref = await store.put(body, { ...META, toolCallId: 'call-45' });
  const restored = await store.get(ref);
  const persisted = decodeStored(restored.content);
  assert.equal(persisted.includes(SYNTHETIC_KEY), false);
  assert.equal(persisted.includes('"1.2.1"'), false);
});

test('issue-44: metadata stays strict for JSON-looking values', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  await assert.rejects(
    () => store.put('payload', { ...META, toolName: '{"dependencies":{"password":"1.2.1"}}' }),
    (error) => error?.name === 'StoreMetaError' || error?.name === 'StoreMetaSecretError',
  );
});

test('issue-44: the metadata sanitizer detects a dependency map as a secret', () => {
  const sanitize = createMetaSanitizer();
  assert.doesNotThrow(() => sanitize({ toolName: 'bash' }));
  assert.throws(() => sanitize({ toolName: 'password: 1.2.1' }));
  assert.equal(textContainsSecret(descriptor({ password: '1.2.1' })), true);
});

// ---------------------------------------------------------------------------
// 4. The retained analysis helper is inert
// ---------------------------------------------------------------------------

test('issue-44: the analysis helper still identifies dependency spans', () => {
  const text = descriptor({ cookie: '^0.7.1' });
  const spans = analyzeDependencySpans(text);
  assert.ok(spans instanceof Map);
  assert.equal(spans.size, 1);
  const [{ start, end }] = [...spans.values()];
  assert.equal(text.slice(start, end), '^0.7.1');

  assert.equal(analyzeDependencySpans('{"password":"1.2.1"}'), null);
  assert.equal(analyzeDependencySpans('not json'), null);
  assert.equal(analyzeDependencySpans('{"name":"p","version":"1.0.0","dependencies":{}}'), null);
});

test('issue-44: no detection module imports the analysis helper', async () => {
  // `new URL(relative, base)` joins with `/` on every platform. Concatenating a
  // hardcoded `\` worked only on Windows and made this gate fail on Linux with
  // ENOENT — a test bug, not a product difference.
  const root = new URL('../src/', import.meta.url);
  const modules = [
    'redaction/detect.js',
    'redaction/redact.js',
    'redaction/preview.js',
    'redaction/store-redaction.js',
    'redaction/patterns.js',
    'integration.js',
  ];
  // An `import ... from './json-dependency-context.js'` (or a dynamic import)
  // is what could connect the analysis to a verdict; a prose mention in a
  // comment cannot, and the module header deliberately mentions it.
  const importPattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)["'](?:\.{1,2}\/)*json-dependency-context\.js["']/u;
  for (const relative of modules) {
    const source = await readFile(new URL(relative, root), 'utf8');
    assert.equal(importPattern.test(source), false, `${relative} must not import the diagnostic helper`);
  }
});

test('issue-44: a caller pattern that reuses the built-in id is still enforced', () => {
  const spoofed = {
    id: 'structured-secret-pair',
    name: 'structured-secret-pair',
    pattern: 'cookie["\']?\\s*[:=]\\s*["\']?[^\\s,"\']{2,}',
    flags: 'gi',
    group: 0,
  };
  const text = descriptor({ cookie: '^0.7.1' });
  const result = redactText(text, composePatterns([spoofed]));
  assert.equal(result.redacted, true);
  assert.equal(result.text.includes('^0.7.1'), false);
});

test('issue-44: an unrelated custom pattern still fires', () => {
  const custom = {
    id: 'synthetic-marker',
    name: 'synthetic-marker',
    pattern: 'p4ssw0rd-[A-Za-z0-9]{4,}',
    flags: 'g',
    group: 0,
  };
  const result = redactText(
    descriptor({ password: '1.2.1', secret: 'p4ssw0rd-SYNTH' }),
    composePatterns([custom]),
  );
  assert.equal(result.text.includes('p4ssw0rd-SYNTH'), false);
  assert.equal(result.text.includes('"1.2.1"'), false);
});

// ---------------------------------------------------------------------------
// 5. Grammar and robustness of the analysis helper
// ---------------------------------------------------------------------------

test('issue-44: the version grammar is conservative for secret-shaped text', () => {
  for (const value of ['1', '1.2', '1.2.3', '^1.2.3', '~1.2.3', '>=1.2.3', '1.x', '1.2.*', '*',
    'v1.2.3', '1.2.3-beta.1', '1.2.3+build.7', '1.0.0||^2.0.0']) {
    assert.equal(isVersionReference(value), true, `${value} is a version reference`);
  }
  // Values that are *not* accepted — the exemption would have been narrow, but
  // still wrong, because everything below could equally be a real password.
  for (const value of ['', ' ', ' 1.2.1', '1.2.1 ', 'latest', 'workspace:*', 'file:../x',
    's3cr3t-p4ssw0rd', SYNTHETIC_KEY, '1.2.3 - 2.0.0', '>=1 <2', 'npm:pkg@1.0.0']) {
    assert.equal(isVersionReference(value), false, `${JSON.stringify(value)} must be rejected`);
  }
  assert.equal(isStrictSemver('1.2.3'), true);
  assert.equal(isStrictSemver('1.2'), false);
  assert.equal(isStrictSemver('v1.2.3'), false);
});

test('issue-44: escaped keys and values are not reported', () => {
  assert.equal(
    analyzeDependencySpans('{"name":"p","version":"1.0.0","dependencies":{"pass\\u0077ord":"1.2.1"}}'),
    null,
    'an escaped key is ambiguous',
  );
  assert.equal(
    analyzeDependencySpans('{"name":"p","version":"1.0.0","dependencies":{"password":"1\\u002e2.1"}}'),
    null,
    'an escaped value cannot be offset-mapped',
  );
});

test('issue-44: duplicate keys and pathological documents are refused', () => {
  assert.equal(
    analyzeDependencySpans('{"name":"p","version":"1.0.0","dependencies":{"password":"1.2.1","password":"2.0.0"}}'),
    null,
  );
  assert.equal(analyzeDependencySpans(`${'['.repeat(200)}${']'.repeat(200)}`), null);
  assert.equal(analyzeDependencySpans('x'.repeat(2 * 1024 * 1024)), null);
});

test('issue-44: the built-in catalogue carries no per-pattern exemption flag', () => {
  for (const pattern of DEFAULT_PATTERNS) {
    assert.equal('dependencyContext' in pattern, false, `${pattern.id}`);
    assert.equal('exempt' in pattern, false, `${pattern.id}`);
  }
});
