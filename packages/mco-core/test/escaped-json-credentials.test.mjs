/**
 * SEC #46: adversarial tests for Unicode-escaped JSON secret key spellings and
 * exact capture-group spans. Synthetic credentials only; no frozen corpus data.
 *
 * The old raw-text pair pattern missed "pass\u0077ord". The old detector also
 * used match[0].indexOf(capture), which can pick the key when the value repeats
 * the exact key's bytes. Both are release-sensitive security boundaries.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createMemoryBackend,
  createRedactedStore,
  STORE_MODES,
} from '../src/index.js';
import {
  DEFAULT_PATTERNS,
  containsSecret,
  createMetaSanitizer,
  createRedactor,
  createSafePreview,
  detectMatches,
  redactBytesForStore,
  redactText,
  redactTextForStore,
} from '../src/redaction/index.js';

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call-sec46',
  sessionId: 'session-sec46',
  createdAt: '2026-11-12T00:00:00.000Z',
});

const CASES = Object.freeze([
  { name: 'escaped lower-case letter', body: '{"dependencies":{"pass\\u0077ord":"12345678"}}', secret: '12345678' },
  { name: 'escaped upper-case letter', body: '{"dependencies":{"pass\\u0057ord":"20240101"}}', secret: '20240101' },
  { name: 'escaped first character', body: '{"\\u0070assword":"1.2.1"}', secret: '1.2.1' },
  { name: 'escaped token', body: '{"dependencies":{"tok\\u0065n":"syntheticvalue987"}}', secret: 'syntheticvalue987' },
  { name: 'escaped cookie', body: '{"dependencies":{"coo\\u006bie":"^0.7.1"}}', secret: '^0.7.1' },
  { name: 'multiple escapes', body: '{"p\\u0061ss\\u0077ord":"another1234"}', secret: 'another1234' },
  { name: 'unquoted numeric value', body: '{"dependencies":{"pass\\u0077ord":12345678}}', secret: '12345678' },
  { name: 'quoted escaped quote in value', body: '{"pass\\u0077ord":"abc\\\"def"}', secret: 'abc\\\"def' },
  { name: 'malformed trailing JSON with escaped key', body: '{"pass\\u0077ord":"synth1234" trailing', secret: 'synth1234' },
  { name: 'duplicate decoded JSON keys', body: '{"pass\\u0077ord":"first1234","password":"second1234"}', secret: 'first1234' },
]);

test('sec46: escaped sensitive JSON names remain visible to the strict guard', () => {
  for (const row of CASES) {
    assert.equal(containsSecret(row.body), true, row.name);
    assert.ok(detectMatches(row.body, DEFAULT_PATTERNS).length > 0, row.name);
    const result = redactText(row.body);
    assert.equal(result.redacted, true, row.name);
    assert.ok(!result.text.includes(row.secret), row.name + ': secret must be absent');
    // A green detection test must also prove the *output is usable*. The
    // original defect was exactly this: the secret was gone and the JSON was
    // broken, which a "does not contain" assertion cannot see.
    if (result.jsonValidity === 'preserved') {
      // The fixture was valid JSON, so the output must be too.
      assert.doesNotThrow(() => JSON.parse(result.text), row.name + ': output must stay valid JSON');
    }
    assert.ok(
      result.jsonValidity === 'preserved' || result.jsonValidity === 'not-json',
      row.name + `: unexpected contract state ${result.jsonValidity}`,
    );
    assert.ok(!redactTextForStore(row.body).includes(row.secret), row.name + ': store path');
  }
});

test('sec46: replacement spans cover exact values rather than JSON key tokens', () => {
  const document = '{"password":"password"}';
  const matches = detectMatches(document, DEFAULT_PATTERNS);
  assert.equal(matches.length, 1);
  assert.equal(document.slice(matches[0].start, matches[0].end), 'password');
  assert.ok(matches[0].start > document.indexOf('password'));
  const result = redactText(document);
  assert.equal(result.text, '{"password":"[REDACTED:structured-secret-pair]"}');

  for (const raw of ['password=password', 'token=token']) {
    const redacted = redactText(raw).text;
    const [name, value] = redacted.split('=');
    assert.equal(name, raw.split('=')[0]);
    assert.ok(value.startsWith('[REDACTED:'));
  }
});

test('sec46: custom capture group uses exact indices even when text repeats', () => {
  const patterns = [{
    id: 'test-exact-offset', name: 'test-exact-offset',
    pattern: '(?<prefix>repeat:)(?<value>repeat)', flags: 'g', group: 2,
  }];
  const text = 'repeat:repeat';
  const matches = detectMatches(text, patterns);
  assert.deepEqual(matches.map(({ start, end }) => [start, end]), [[7, 13]]);
  assert.equal(redactText(text, patterns).text, 'repeat:[REDACTED:test-exact-offset]');
});

test('sec46: escaped JSON key with duplicated decoded name redacts both values', () => {
  const body = '{"pass\\u0077ord":"first1234","password":"second1234"}';
  const redacted = redactText(body).text;
  assert.ok(!redacted.includes('first1234'));
  assert.ok(!redacted.includes('second1234'));
  assert.doesNotThrow(() => JSON.parse(redacted));
});

test('sec46: escaped JSON value quoting is preserved and remains parseable', () => {
  const body = '{"pass\\u0077ord":"abc\\\"def"}';
  const redacted = redactText(body).text;
  assert.ok(!redacted.includes('abc'));
  const parsed = JSON.parse(redacted);
  assert.equal(parsed.password, '[REDACTED:escaped-json-secret-name]');
});

test('sec46: a literal escaped backslash is not a decoded sensitive key', () => {
  const benign = '{"pass\\\\u0077ord":"plainText1234"}';
  assert.equal(JSON.parse(benign)['pass\\u0077ord'], 'plainText1234');
  assert.equal(containsSecret(benign), false);
  assert.equal(redactText(benign).text, benign);
  const ordinary = '{"note":"pass\\u0077ord","left-pad":"1.2.1"}';
  assert.equal(containsSecret(ordinary), false);
});

test('sec46: preview and Uint8Array store path do not leak escaped-key values', () => {
  const body = '{"dependencies":{"pass\\u0077ord":"12345678"}}';
  const preview = createSafePreview(body, { maxLength: 500 });
  assert.equal(preview.redacted, true);
  assert.ok(!preview.preview.includes('12345678'));
  const bytes = redactBytesForStore(new TextEncoder().encode(body));
  assert.ok(!new TextDecoder().decode(bytes).includes('12345678'));
  const reusable = createRedactor({ strict: true });
  assert.ok(!reusable.redact(body).text.includes('12345678'));
});

test('sec46: real redacted store persist and restore never contain escaped-key secret', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const body = '{"dependencies":{"pass\\u0077ord":"12345678"}}';
  const ref = await store.put(body, { ...META, sizeBytes: Buffer.byteLength(body) });
  const read = await store.get(ref);
  assert.equal(read.ok, true);
  const stored = new TextDecoder().decode(read.content);
  assert.ok(!stored.includes('12345678'));
  assert.equal(JSON.parse(stored).dependencies.password, '[REDACTED:escaped-json-secret-name]');
});

test('sec46: metadata sanitation rejects an escaped JSON secret key', () => {
  const body = '{"pass\\u0077ord":"12345678"}';
  assert.throws(() => createMetaSanitizer()({ toolName: body }));
});
