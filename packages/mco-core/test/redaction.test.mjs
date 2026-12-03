import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createRedactor,
  redactText,
  detectMatches,
  composePatterns,
  buildMarker,
  createSafePreview,
  createMetaSanitizer,
  decodeForRedaction,
  decodeLatin1,
  encodeLatin1,
  REDACTION_MARKER_PREFIX,
} from '../src/redaction/index.js';

const SECRET = 'sk-0123456789abcdefghijklmnop';

/** Fixture group FP: harmless text that looks like a secret. */
const FALSE_POSITIVE_FIXTURES = [
  {
    name: 'placeholder prose',
    text: 'Set the api key in your environment before running the demo.',
  },
  {
    name: 'authorization mentioned as header name only',
    text: 'The authorization header is required for this endpoint.',
  },
  {
    name: 'short code-like token',
    text: 'const token = "abc";',
  },
  {
    name: 'sha-like git hash',
    text: 'commit 0123456789abcdef0123456789abcdef01234567',
  },
  {
    name: 'documentation of header syntax',
    text: 'Example: Cookie: <value>; Set-Cookie: <value>',
  },
  {
    name: 'jwt-like word without dots',
    text: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
  },
  {
    name: 'url with basic-auth placeholder',
    text: 'https://user:password@example.com/path',
  },
  {
    name: 'placeholder values after sensitive names',
    text: 'cookie: <value>; password: changeme; token: {token}; secret: ***',
  },
  {
    name: 'generic placeholder prose for api key',
    text: 'x-api-key: <your-value>',
  },
];

/** Fixture group FN: real secrets in unusual but supported forms. */
const FALSE_NEGATIVE_FIXTURES = [
  {
    name: 'bearer token without header name',
    text: `Authorization: Bearer ${'A'.repeat(32)}`,
    secret: 'A'.repeat(32),
  },
  {
    name: 'sk-prefixed key in prose',
    text: `the key is ${SECRET} ok`,
    secret: SECRET,
  },
  {
    name: 'aws-style access key id',
    text: 'AKIAIOSFODNN7EXAMPLE was printed',
    secret: 'AKIAIOSFODNN7EXAMPLE',
  },
  {
    name: 'jwt in json payload',
    text: '{"token":"eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk"}',
    secret: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk',
  },
  {
    name: 'pem private key block',
    text: [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEowIBAAKCAQEAxGm7Z8u9bQ1examplePrivateKeyMaterial',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n'),
    secret: 'MIIEowIBAAKCAQEAxGm7Z8u9bQ1examplePrivateKeyMaterial',
  },
  {
    name: 'json structured pair',
    text: '{"x-api-key": "verysecretvalue123"}',
    secret: 'verysecretvalue123',
  },
  {
    name: 'header structured pair',
    text: 'Set-Cookie: session=abcdef0123456789; Path=/',
    secret: 'abcdef0123456789',
  },
  {
    name: 'cookie pair',
    text: 'Cookie: sid=0123456789abcdef',
    secret: '0123456789abcdef',
  },
  {
    name: 'proxy-authorization pair',
    text: 'Proxy-Authorization: Basic dXNlcjpwYXNzd29yZA==',
    secret: 'dXNlcjpwYXNzd29yZA==',
  },
  {
    name: 'github token',
    text: 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    secret: 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  },
  {
    name: 'authorization header with opaque token',
    text: 'Authorization: 9f8e7d6c5b4a3f2e1d0c',
    secret: '9f8e7d6c5b4a3f2e1d0c',
  },
  {
    name: 'x-api-key header form',
    text: 'X-Api-Key: 4e1f2a9c8b7d6e5f4a3b',
    secret: '4e1f2a9c8b7d6e5f4a3b',
  },
  {
    name: 'password pair in json',
    text: '{"password": "s3cr3t-p4ssw0rd"}',
    secret: 's3cr3t-p4ssw0rd',
  },
  {
    name: 'secret pair with equals separator',
    text: 'client_secret=Q7xR2mNv8Lp4Zt6W',
    secret: 'Q7xR2mNv8Lp4Zt6W',
  },
  {
    name: 'gitlab personal access token',
    text: 'glpat-ABCDEFGHIJKLMNOPQRST',
    secret: 'glpat-ABCDEFGHIJKLMNOPQRST',
  },
  {
    name: 'generic pem private key block',
    text: [
      '-----BEGIN PRIVATE KEY-----',
      'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ',
      '-----END PRIVATE KEY-----',
    ].join('\n'),
    secret: 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ',
  },
  {
    name: 'authorization bearer in json payload',
    text: '{"authorization":"Bearer ZmFrZS10b2tlbi12YWx1ZS1sb25n"}',
    secret: 'ZmFrZS10b2tlbi12YWx1ZS1sb25n',
  },
];

test('redaction: FN fixtures — real secrets are absent from the redacted output', () => {
  for (const fixture of FALSE_NEGATIVE_FIXTURES) {
    const result = redactText(fixture.text);
    assert.ok(result.redacted, `${fixture.name}: expected a redaction`);
    assert.ok(result.redactionCount >= 1, `${fixture.name}: expected a redaction count`);
    assert.ok(
      !result.text.includes(fixture.secret),
      `${fixture.name}: secret must not appear in the redacted text`,
    );
    assert.ok(
      !JSON.stringify(result).includes(fixture.secret),
      `${fixture.name}: secret must not appear anywhere in the result`,
    );
  }
});

test('redaction: FP fixtures — harmless text passes through byte-identically', () => {
  for (const fixture of FALSE_POSITIVE_FIXTURES) {
    const result = redactText(fixture.text);
    assert.equal(result.text, fixture.text, `${fixture.name}: text must be unchanged`);
    assert.equal(result.redactionCount, 0, `${fixture.name}: no redaction expected`);
    assert.equal(result.redacted, false, `${fixture.name}: redacted flag must be false`);
    assert.deepEqual(result.patternIds, [], `${fixture.name}: no pattern ids expected`);
  }
});

test('redaction: restore output (redacted text) never contains the raw secret', () => {
  const raw = `token=${SECRET} and authorization: Bearer ${'B'.repeat(40)}`;
  const redacted = redactText(raw).text;
  assert.ok(!redacted.includes(SECRET));
  assert.ok(!redacted.includes('B'.repeat(40)));
  assert.ok(redacted.includes(REDACTION_MARKER_PREFIX));
});

test('redaction: result is traceable without leaking the secret', () => {
  const result = redactText(`x-api-key: ${SECRET}`);
  assert.equal(result.redacted, true);
  assert.equal(result.redactionCount, 1);
  assert.deepEqual(result.patternIds, ['structured-secret-pair']);
  assert.ok(result.text.includes(REDACTION_MARKER_PREFIX));
  assert.ok(!result.text.includes(SECRET));
});

test('redaction: deterministic across many runs', () => {
  const text = `Authorization: Bearer ${'C'.repeat(30)}\nset-cookie: abcdef123456\n`;
  const first = redactText(text);
  for (let i = 0; i < 100; i += 1) {
    const again = redactText(text);
    assert.equal(again.text, first.text);
    assert.equal(again.redactionCount, first.redactionCount);
    assert.deepEqual(again.patternIds, first.patternIds);
  }
});

test('redaction: CRLF and LF are handled without normalising line endings', () => {
  const lf = `line one\nx-api-key: ${SECRET}\nline three`;
  const crlf = `line one\r\nx-api-key: ${SECRET}\r\nline three`;

  const lfResult = redactText(lf);
  const crlfResult = redactText(crlf);

  assert.ok(lfResult.text.includes('\n'));
  assert.ok(!lfResult.text.includes('\r\n'));
  assert.ok(crlfResult.text.includes('\r\n'));
  assert.equal(crlfResult.text.replaceAll('\r\n', '\n'), lfResult.text);
  assert.equal(lfResult.redactionCount, crlfResult.redactionCount);
});

test('redaction: custom patterns are extensible without core changes', () => {
  const custom = {
    id: 'internal-token',
    name: 'internal-token',
    pattern: '\\bITL-[A-Za-z0-9]{12}\\b',
    flags: 'g',
  };
  const redactor = createRedactor({ extraPatterns: [custom] });
  const result = redactor.redact('value ITL-ABCDEFGH1234 end');
  assert.equal(result.redacted, true);
  assert.ok(!result.text.includes('ITL-ABCDEFGH1234'));
  assert.ok(result.text.includes(buildMarker('internal-token')));
});

test('redaction: composePatterns merges custom and default patterns', () => {
  const patterns = composePatterns([
    { id: 'x', name: 'x', pattern: 'ZZZ-[0-9]{4}' },
  ]);
  assert.ok(patterns.length > 1);
  const result = redactText('has ZZZ-1234 and AKIAIOSFODNN7EXAMPLE', patterns);
  assert.ok(!result.text.includes('ZZZ-1234'));
  assert.ok(!result.text.includes('AKIAIOSFODNN7EXAMPLE'));
});

test('redaction: malformed input never throws and yields a safe result', () => {
  for (const value of [undefined, null, 42, {}, [], Symbol('x'), true]) {
    const result = redactText(value);
    assert.equal(typeof result.text, 'string');
    assert.equal(result.redactionCount, 0);
    assert.equal(result.redacted, false);
  }
});

test('redaction: invalid custom patterns are ignored instead of throwing', () => {
  const redactor = createRedactor({
    extraPatterns: [
      { id: 'broken', name: 'broken', pattern: '([unclosed' },
      null,
      'not-an-object',
    ],
  });
  const result = redactor.redact('plain text');
  assert.equal(result.text, 'plain text');
  assert.equal(result.redactionCount, 0);
});

test('redaction: detection exposes stable match offsets', () => {
  const text = 'x-api-key: abcdefgh';
  const matches = detectMatches(text, composePatterns([]));
  assert.equal(matches.length, 1);
  assert.equal(text.slice(matches[0].start, matches[0].end), 'abcdefgh');
});

// ---------------------------------------------------------------------------
// F5 — strict pattern construction, the byte codec and the preview channel
// ---------------------------------------------------------------------------

test('redaction: the strict catalogue fails fast on a malformed pattern', () => {
  for (const broken of [
    { id: 'broken', name: 'broken', pattern: '([unclosed' },
    { id: 'broken', pattern: 42 },
    null,
    'not-an-object',
  ]) {
    assert.throws(
      () => createRedactor({ strict: true, extraPatterns: [broken] }),
      (error) => {
        assert.equal(error.code, 'MCO_REDACTION_INVALID_PATTERN');
        assert.equal(typeof error.index, 'number', 'the index, not the pattern source');
        return true;
      },
    );
  }

  // A pattern that compiles is accepted, and it really redacts.
  const strict = createRedactor({
    strict: true,
    extraPatterns: [{ id: 'itl', name: 'itl', pattern: 'ITL-[A-Za-z0-9]{12}' }],
  });
  assert.ok(!strict.redact('x ITL-ABCDEFGH1234 y').text.includes('ITL-ABCDEFGH1234'));
});

test('redaction: the byte codec round-trips all 256 values in both views', () => {
  const all = new Uint8Array(256);
  for (let value = 0; value < 256; value += 1) all[value] = value;

  const latin1 = decodeLatin1(all);
  assert.equal(latin1.length, 256);
  assert.deepEqual([...encodeLatin1(latin1)], [...all], 'latin1 is a bijection over 0x00–0xFF');

  // 0x80–0x9F are the bytes windows-1252 would rewrite; the codec must not.
  for (const value of [0x80, 0x81, 0x8d, 0x9f, 0xff]) {
    assert.equal(latin1.charCodeAt(value), value);
  }

  const { text, encode } = decodeForRedaction(all);
  assert.deepEqual([...encode(text)], [...all], 'the redaction view is invertible');
});

test('redaction: a valid UTF-8 payload is not mangled by the codec', () => {
  const bytes = new TextEncoder().encode('line 1\nx-api-key: sk-0123456789abcdefghijklmnop\nline 3');
  const { text, encode } = decodeForRedaction(bytes);
  assert.equal(text, new TextDecoder().decode(bytes), 'valid UTF-8 decodes as itself');
  assert.equal(encode(text).length, bytes.length);
});

test('redaction: the preview redacts before it truncates and stays bounded', () => {
  const secret = 'sk-0123456789abcdefghijklmnop';
  const content = `${'a'.repeat(50)}x-api-key: ${secret}\ntail`;
  const result = createSafePreview(content, { maxLength: 60 });

  assert.equal(result.truncated, true);
  assert.ok(result.preview.length <= 60);
  assert.ok(!result.preview.includes(secret));
  assert.ok(!JSON.stringify(result).includes(secret));

  const harmless = createSafePreview('plain harmless text', { maxLength: 60 });
  assert.equal(harmless.redacted, false);
  assert.equal(harmless.preview, 'plain harmless text');
});

test('redaction: a preview of every byte value does not throw and is bounded', () => {
  const all = new Uint8Array(256);
  for (let value = 0; value < 256; value += 1) all[value] = value;
  const result = createSafePreview(all, { maxLength: 32 });
  assert.equal(typeof result.preview, 'string');
  assert.ok(result.preview.length <= 32);
});

test('redaction: createMetaSanitizer rejects a field carrying a secret and names it', () => {
  const secret = 'sk-0123456789abcdefghijklmnop';
  const sanitize = createMetaSanitizer();
  assert.doesNotThrow(() => sanitize({ kind: 'tool-result', sessionId: 'session-a' }));
  assert.throws(
    () => sanitize({ kind: 'tool-result', sessionId: secret }),
    (error) => {
      assert.equal(error.field, 'sessionId');
      assert.equal(error.message.includes(secret), false);
      return true;
    },
  );
});
