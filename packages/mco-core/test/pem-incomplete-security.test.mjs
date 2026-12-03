/**
 * Incomplete PEM envelope policy (Windows-first security hardening).
 *
 * A syntactically valid private-key BEGIN without a following END is
 * protected but cannot be safely partially redacted: compression bypasses
 * and persistence refuses. This is stricter than the H-4 scanner's legacy
 * complete-block-only redaction span. All inputs are synthetic.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  hasUnterminatedPemPrivateKey,
  scanPemPrivateKeys,
} from '../src/redaction/pem-scanner.js';
import {
  containsSecret,
  createSafePreview,
  redactText,
  redactTextForStore,
  redactBytesForStore,
} from '../src/redaction/index.js';
import {
  createCoreE2E,
  createRedactedStore,
  createMemoryBackend,
  createCompressorRegistry,
  createCompressorSetA,
  STORE_MODES,
} from '../src/index.js';

const HEADER = '-----BEGIN PRIVATE KEY-----';
const FOOTER = '-----END PRIVATE KEY-----';
const PARTIAL = `${HEADER}\nMII-example-only-synthetic-key-body\n`;
const COMPLETE = `${HEADER}\nMII-example-only-synthetic-key-body\n${FOOTER}\n`;
const SESSION = 'pem-incomplete-session-1';
const META = { kind: 'tool-result', sessionId: SESSION };

test('PEM fail-closed: incomplete key marker is protected, not a redaction span', () => {
  assert.deepEqual([...scanPemPrivateKeys(PARTIAL)], []);
  assert.equal(hasUnterminatedPemPrivateKey(PARTIAL), true);
  assert.equal(containsSecret(PARTIAL), true);

  const result = redactText(PARTIAL);
  assert.equal(result.jsonValidity, 'refused');
  assert.equal(result.text, '');
  assert.equal(result.redacted, true);
  assert.deepEqual(result.patternIds, ['pem-unterminated']);
  assert.equal(createSafePreview(PARTIAL).preview, '');
  assert.equal(createSafePreview(new TextEncoder().encode(PARTIAL)).preview, '');
  assert.throws(() => redactTextForStore(PARTIAL), (e) => e.code === 'MCO_REDACTION_UNSUPPORTED_CONTENT');
  assert.throws(() => redactBytesForStore(new TextEncoder().encode(PARTIAL)),
    (e) => e.code === 'MCO_REDACTION_UNSUPPORTED_CONTENT');
});

test('PEM fail-closed: every standard BEGIN label without an END is refused', () => {
  for (const label of ['', 'RSA ', 'EC ', 'OPENSSH ', 'ENCRYPTED ']) {
    const raw = `-----BEGIN ${label}PRIVATE KEY-----\nSYNTHETIC\n`;
    assert.equal(hasUnterminatedPemPrivateKey(raw), true, label);
    assert.equal(containsSecret(raw), true, label);
    assert.equal(redactText(raw).jsonValidity, 'refused', label);
  }
});

test('PEM fail-closed: complete blocks keep existing deterministic redaction', () => {
  assert.equal(hasUnterminatedPemPrivateKey(COMPLETE), false);
  assert.equal(containsSecret(COMPLETE), true);
  const result = redactText(COMPLETE);
  assert.notEqual(result.jsonValidity, 'refused');
  assert.equal(result.text.includes('MII-example-only'), false);
  assert.equal(result.text.includes('[REDACTED:pem-private-key]'), true);
  assert.equal([...scanPemPrivateKeys(COMPLETE)].length, 1);
});

test('PEM fail-closed: mixed complete and trailing incomplete block is refused as a whole', () => {
  const mixed = COMPLETE + 'safe diagnostic\n' + PARTIAL;
  assert.equal(hasUnterminatedPemPrivateKey(mixed), true);
  assert.equal(redactText(mixed).text, '');
  assert.equal(createSafePreview(mixed).preview, '');
});

test('PEM fail-closed: near-misses and public-key envelopes remain eligible', () => {
  const cases = [
    'BEGIN PRIVATE KEY\nnot a PEM envelope',
    '-----BEGIN PUBLIC KEY-----\nSYNTHETIC\n',
    '-----END PRIVATE KEY-----\n',
    '-----BEGIN PRIVATE KEY----\n',
    '-----BEGIN private key-----\n',
  ];
  for (const sample of cases) {
    assert.equal(hasUnterminatedPemPrivateKey(sample), false, sample);
    assert.notEqual(redactText(sample).jsonValidity, 'refused', sample);
  }
});

test('PEM fail-closed: repeated unclosed markers are bounded and always refused', () => {
  const hostile = PARTIAL.repeat(1024);
  assert.equal(hasUnterminatedPemPrivateKey(hostile), true);
  assert.equal(containsSecret(hostile), true);
  assert.equal(redactText(hostile).jsonValidity, 'refused');
});

test('PEM fail-closed: direct Store puts refuse content before any backend write', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  await assert.rejects(
    () => store.put(PARTIAL, META),
    (e) => e.code === 'MCO_STORE_REDACTION_FAILED',
  );
  await assert.rejects(
    () => store.put(new TextEncoder().encode(PARTIAL), META),
    (e) => e.code === 'MCO_STORE_REDACTION_FAILED',
  );
  assert.equal((await backend.list()).length, 0);
});

test('PEM fail-closed: incomplete marker cannot enter persisted metadata', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  // The metadata allowlist is ASCII-printable but excludes spaces. The PEM
  // header is therefore rejected by shape validation *before* the detector;
  // either way it must never be written or echoed in the diagnostic.
  await assert.rejects(
    () => store.put('clean body', { ...META, toolName: HEADER }),
    (e) => {
      assert.equal(e.code, 'MCO_STORE_META_INVALID');
      assert.equal(e.message.includes(HEADER), false);
      return true;
    },
  );
  assert.equal((await backend.list()).length, 0);
});

test('PEM fail-closed: TK-09 compress bypasses without writing a StoreRef', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = createCoreE2E({
    store,
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
  });
  const log = Array.from({ length: 60 }, (_, i) => `PASS test/task-${i}.test.js\n`).join('');
  const unsafe = log + PARTIAL;
  const result = await core.compress(unsafe, { sessionId: SESSION, toolHint: 'bash' });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, unsafe, 'core bypass is byte-identical: agent adapter must enforce wire policy');
  assert.equal(Object.hasOwn(result, 'storeRef'), false);
  assert.equal((await backend.list()).length, 0);
});
