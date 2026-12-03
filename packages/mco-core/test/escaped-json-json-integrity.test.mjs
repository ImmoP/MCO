/**
 * SEC #46 follow-up: **JSON content integrity** for redaction.
 *
 * The escaped-key detection from PR #47 works, but a raw-text marker is not a
 * legal JSON token: replacing an unquoted value turned valid JSON into
 * `{"password":[REDACTED:...]}`, which no reader can parse. That path feeds the
 * byte redactor and persisted store content.
 *
 * These tests pin the contract stated in `redact.js`:
 *
 * - valid JSON in ⇒ valid JSON out, or a typed refusal (never invalid JSON);
 * - bytes outside a replaced span are untouched (no re-serialisation);
 * - the only type change is the replaced value itself;
 * - malformed input is tested separately, because "best effort" there is not
 *   the same promise as the JSON-integrity contract.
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
  RedactionContentError,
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
  toolCallId: 'call-json-integrity',
  sessionId: 'session-json-integrity',
  createdAt: '2026-11-12T00:00:00.000Z',
});

/** Valid JSON whose redaction must stay parseable. */
const VALID_JSON_CASES = Object.freeze([
  { name: 'string value', body: '{"dependencies":{"pass\\u0077ord":"12345678"}}', secret: '12345678' },
  { name: 'numeric value', body: '{"dependencies":{"pass\\u0077ord":12345678}}', secret: '12345678' },
  { name: 'integer value at the root', body: '{"pass\\u0077ord":12345678}', secret: '12345678' },
  { name: 'float value', body: '{"pass\\u0077ord":3.14159}', secret: '3.14159' },
  { name: 'exponent value', body: '{"pass\\u0077ord":1e10}', secret: '1e10' },
  { name: 'negative number', body: '{"pass\\u0077ord":-987654}', secret: '-987654' },
  { name: 'boolean true', body: '{"pass\\u0077ord":true}', secret: 'true' },
  { name: 'boolean false', body: '{"pass\\u0077ord":false}', secret: 'false' },
  { name: 'null value', body: '{"pass\\u0077ord":null}', secret: 'null' },
  { name: 'array value', body: '{"pass\\u0077ord":[1,2,3]}', secret: '[1,2,3]' },
  { name: 'object value', body: '{"pass\\u0077ord":{"a":1}}', secret: '{"a":1}' },
  { name: 'literal password name with number', body: '{"password":12345678}', secret: '12345678' },
  { name: 'literal password name with boolean', body: '{"password":true}', secret: 'true' },
  { name: 'literal password name with array', body: '{"password":[12345678]}', secret: '12345678' },
  { name: 'nested document', body: '{"a":{"b":[{"tok\\u0065n":987654}]}}', secret: '987654' },
  { name: 'escaped token', body: '{"dependencies":{"tok\\u0065n":"syntheticvalue987"}}', secret: 'syntheticvalue987' },
  { name: 'escaped cookie', body: '{"dependencies":{"coo\\u006bie":"^0.7.1"}}', secret: '^0.7.1' },
  { name: 'escaped secret', body: '{"dependencies":{"secr\\u0065t":"another1234"}}', secret: 'another1234' },
]);

test('json-integrity: every valid-JSON redaction stays parseable or is typed-refused', () => {
  for (const row of VALID_JSON_CASES) {
    assert.doesNotThrow(() => JSON.parse(row.body), row.name + ': fixture must be valid JSON');
    const result = redactText(row.body);
    assert.ok(
      result.jsonValidity === 'preserved' || result.jsonValidity === 'refused',
      `${row.name}: valid JSON must be preserved or refused, got ${result.jsonValidity}`,
    );
    if (result.jsonValidity === 'preserved') {
      assert.doesNotThrow(() => JSON.parse(result.text), `${row.name}: output must parse`);
      assert.ok(!result.text.includes(row.secret), `${row.name}: secret must be gone`);
    } else {
      assert.equal(result.text, '', `${row.name}: a refusal must not return content`);
    }
  }
});

test('json-integrity: numbers, booleans and null become a JSON string marker, not invalid JSON', () => {
  for (const body of ['{"pass\\u0077ord":12345678}', '{"pass\\u0077ord":true}', '{"pass\\u0077ord":null}']) {
    const result = redactText(body);
    assert.equal(result.jsonValidity, 'preserved');
    assert.equal(result.jsonRepaired, true, 'an unquoted atom needed a quoted replacement');
    const parsed = JSON.parse(result.text);
    assert.equal(typeof parsed.password, 'string');
    assert.equal(parsed.password, '[REDACTED:escaped-json-secret-name]');
    // No original bytes of the value survive, including the literal spellings.
    for (const token of ['12345678', 'true', 'null']) {
      if (body.includes(token)) assert.ok(!result.text.includes(`:${token}`), token);
    }
  }
});

test('json-integrity: container values are replaced wholesale and stay valid', () => {
  const arrayBody = '{"password":[12345678]}';
  const arrayResult = redactText(arrayBody);
  assert.equal(arrayResult.jsonValidity, 'preserved');
  const arrayParsed = JSON.parse(arrayResult.text);
  assert.equal(arrayParsed.password, '[REDACTED:structured-secret-pair]');
  assert.ok(!arrayResult.text.includes('12345678'));

  // SEC #49: an object value behind a **literal** sensitive name used to be
  // invisible (`structured-secret-pair` stops at the `{`), so the raw bytes
  // reached the store. Detection and protection must not depend on how the
  // name is spelled, so both spellings now follow the same contract: the value
  // is replaced wholesale and the document stays valid JSON.
  const objectBody = '{"password":{"nested":"12345678"}}';
  assert.equal(containsSecret(objectBody), true, 'literal name + object value must be detected');
  const objectResult = redactText(objectBody);
  assert.equal(objectResult.jsonValidity, 'preserved');
  assert.equal(JSON.parse(objectResult.text).password, '[REDACTED:structured-secret-pair]');
  assert.ok(!objectResult.text.includes('12345678'));

  const escapedObjectBody = '{"pass\\u0077ord":{"nested":"12345678"}}';
  assert.equal(containsSecret(escapedObjectBody), true);
  const escapedObjectResult = redactText(escapedObjectBody);
  assert.equal(escapedObjectResult.jsonValidity, 'preserved');
  assert.doesNotThrow(() => JSON.parse(escapedObjectResult.text));
  assert.ok(!escapedObjectResult.text.includes('12345678'));
});

test('json-integrity: bytes outside the replaced span are untouched (no re-serialisation)', () => {
  // Deliberate non-canonical bytes: key order, spacing, escape spelling,
  // exponent form and a trailing newline must all survive.
  const body = '{\n  "zeta": 1.50e0,\n  "pass\\u0077ord" : 12345678 ,\n  "alpha":  0.10\n}\n';
  const result = redactText(body);
  assert.equal(result.jsonValidity, 'preserved');
  assert.ok(result.text.includes('"zeta": 1.50e0'), 'number spelling preserved');
  assert.ok(result.text.includes('"alpha":  0.10'), 'spacing and short float preserved');
  assert.ok(result.text.startsWith('{\n'), 'layout preserved');
  assert.ok(result.text.endsWith('}\n'), 'trailing newline preserved');
  assert.ok(result.text.includes('"pass\\u0077ord" :'), 'escaped key spelling and spacing preserved');
  assert.doesNotThrow(() => JSON.parse(result.text));
});

test('json-integrity: "password":"password" redacts the value, never only the key', () => {
  const body = '{"password":"password"}';
  const matches = detectMatches(body, DEFAULT_PATTERNS);
  assert.equal(matches.length, 1);
  assert.equal(body.slice(matches[0].start, matches[0].end), 'password');
  assert.ok(matches[0].start > body.indexOf('password'), 'span is the value, not the key');
  const result = redactText(body);
  assert.equal(result.text, '{"password":"[REDACTED:structured-secret-pair]"}');
  assert.equal(JSON.parse(result.text).password, '[REDACTED:structured-secret-pair]');
});

test('json-integrity: duplicate decoded keys both lose their values', () => {
  const body = '{"pass\\u0077ord":"first1234","password":"second1234"}';
  const result = redactText(body);
  assert.equal(result.jsonValidity, 'preserved');
  assert.ok(!result.text.includes('first1234'));
  assert.ok(!result.text.includes('second1234'));
  assert.doesNotThrow(() => JSON.parse(result.text));
});

test('json-integrity: malformed JSON keeps the best-effort contract and never throws', () => {
  const cases = [
    '{"pass\\u0077ord":"synth1234" trailing',
    '{"pass\\u0077ord":12345678',
    '{"pass\\u0077ord":',
    'not json at all password=12345678',
  ];
  for (const body of cases) {
    const result = redactText(body);
    assert.equal(result.jsonValidity, 'not-json', body);
    assert.equal(typeof result.text, 'string');
    assert.ok(!result.text.includes('12345678'), body + ': secret still removed');
  }
});

test('json-integrity: harmless escapes are not promoted to secret hits', () => {
  const cases = [
    '{"note":"pass\\u0077ord"}',
    '{"path":"C:\\\\temp\\\\x"}',
    '{"escaped":"\\u00e4\\u00f6\\u00fc"}',
    '{"left-pad":"1.2.1"}',
  ];
  for (const body of cases) {
    assert.equal(containsSecret(body), false, body);
    const result = redactText(body);
    assert.equal(result.redacted, false, body);
    assert.equal(result.text, body, body + ': byte-identical when nothing matched');
    assert.equal(result.jsonValidity, 'preserved', body);
  }
});

test('json-integrity: an oversized document falls back to the raw-text contract', () => {
  const filler = 'x'.repeat(1024 * 1024 + 10);
  const body = `{"note":"${filler}","password":"12345678"}`;
  const result = redactText(body);
  assert.equal(result.jsonValidity, 'not-json', 'over budget means no structural promise');
  assert.ok(!result.text.includes('12345678'), 'the secret is still removed');
});

test('json-integrity: store persistence and restore never hold the secret', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  for (const body of ['{"pass\\u0077ord":12345678}', '{"pass\\u0077ord":true}', '{"pass\\u0077ord":null}']) {
    const ref = await store.put(body, { ...META, sizeBytes: Buffer.byteLength(body) });
    const read = await store.get(ref);
    assert.equal(read.ok, true);
    const stored = new TextDecoder().decode(read.content);
    assert.doesNotThrow(() => JSON.parse(stored), 'stored content must parse');
    assert.equal(JSON.parse(stored).password, '[REDACTED:escaped-json-secret-name]');
    assert.ok(!stored.includes('12345678'));
  }
});

test('json-integrity: byte redaction, preview and redactor stay valid and leak-free', () => {
  const body = '{"pass\\u0077ord":12345678}';
  const bytes = redactBytesForStore(new TextEncoder().encode(body));
  const decoded = new TextDecoder().decode(bytes);
  assert.doesNotThrow(() => JSON.parse(decoded));
  assert.ok(!decoded.includes('12345678'));

  const preview = createSafePreview(body, { maxLength: 500 });
  assert.equal(preview.redacted, true);
  assert.ok(!preview.preview.includes('12345678'));
  assert.doesNotThrow(() => JSON.parse(preview.preview));

  const redactor = createRedactor({ strict: true });
  const result = redactor.redact(body);
  assert.doesNotThrow(() => JSON.parse(result.text));
  assert.ok(!result.text.includes('12345678'));
});

test('json-integrity: store path turns a typed refusal into a typed error', () => {
  // A refusal is only reachable for documents where no safe span exists. Force
  // it through a custom catalogue whose match straddles JSON structure.
  const patterns = [{
    id: 'straddle', name: 'straddle',
    pattern: '7890\\}\\}?\\}?', flags: 'g', group: 0,
  }];
  const body = '{"a":1234567890}';
  const result = redactText(body, patterns);
  if (result.jsonValidity === 'refused') {
    assert.equal(result.text, '');
    assert.throws(() => redactTextForStore(body, patterns), RedactionContentError);
    assert.throws(() => redactBytesForStore(new TextEncoder().encode(body), patterns), RedactionContentError);
  } else {
    // If the planner found a safe span, the promise is the weaker (and correct)
    // one: the output must parse.
    assert.doesNotThrow(() => JSON.parse(result.text));
  }
});

test('json-integrity: metadata sanitation still rejects an escaped JSON secret key', () => {
  assert.throws(() => createMetaSanitizer()({ toolName: '{"pass\\u0077ord":"12345678"}' }));
});
