/**
 * SEC #49 / SEC #50 — adversarial regressions against the real store seam.
 *
 * SEC #49: a **literal** sensitive JSON member name with a container value
 * (`{"password":{"nested":"12345678"}}`) was invisible to `detectMatches()`
 * and `containsSecret()`, so the redactor short-circuited and the raw bytes
 * reached the backend. The escaped spelling was covered; the literal one was
 * not, and the redaction result claimed `redacted:false`.
 *
 * SEC #50: `createRedactedStore`'s string path used `redaction.redact(...).text`
 * and therefore turned the typed refusal (`jsonValidity:'refused'`, empty
 * text) into a **successful write of an empty body** with a real store ref.
 *
 * Every credential below is synthetic. Assertions observe the backend, not
 * only return values.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  JOURNAL_ID,
  createMemoryBackend,
  createRedactedStore,
  STORE_MODES,
} from '../src/index.js';
import {
  DEFAULT_PATTERNS,
  createMetaSanitizer,
  createRedactor,
  createSafePreview,
  detectMatches,
  containsSecret,
  redactBytesForStore,
  redactText,
  redactTextForStore,
} from '../src/redaction/index.js';

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call-sec49',
  sessionId: 'session-sec49',
  createdAt: '2026-11-12T00:00:00.000Z',
});

/** Synthetic marker value used by every container fixture. */
const SECRET = '12345678';

/** A backend that records every write so "nothing was persisted" is provable. */
function createCountingBackend() {
  const inner = createMemoryBackend();
  const writes = [];
  return {
    writes,
    inner,
    async write(entry) {
      writes.push(entry);
      return inner.write(entry);
    },
    read: (id) => inner.read(id),
    remove: (id) => inner.remove(id),
    list: () => inner.list(),
    has: (id) => inner.has(id),
  };
}

const decode = (bytes) => new TextDecoder().decode(bytes);

/** Container fixtures: literal and escaped spelling, object and array value. */
const CONTAINER_CASES = Object.freeze([
  {
    name: 'literal name, object value',
    body: '{"password":{"nested":"12345678"}}',
    key: 'password',
  },
  {
    name: 'escaped name, object value',
    body: '{"pass\\u0077ord":{"nested":"12345678"}}',
    key: 'password',
  },
  {
    name: 'literal name, array value',
    body: '{"password":[1,2,3]}',
    key: 'password',
  },
  {
    name: 'escaped name, array value',
    body: '{"pass\\u0077ord":[1,2,3]}',
    key: 'password',
  },
  {
    name: 'literal token name, nested object value',
    body: '{"token":{"a":{"b":"12345678"}}}',
    key: 'token',
  },
  {
    name: 'literal name with duplicate nested containers',
    body: '{"password":{"a":"12345678"},"password":{"b":"87654321"}}',
    key: 'password',
  },
]);

// ---------------------------------------------------------------------------
// SEC #49 — detection parity for literal and escaped names
// ---------------------------------------------------------------------------

test('sec49: a literal sensitive name with a container value is detected like the escaped spelling', () => {
  for (const row of CONTAINER_CASES) {
    assert.doesNotThrow(() => JSON.parse(row.body), `${row.name}: fixture must be valid JSON`);
    assert.equal(containsSecret(row.body), true, `${row.name}: containsSecret`);
    assert.ok(detectMatches(row.body, DEFAULT_PATTERNS).length > 0, `${row.name}: detectMatches`);
  }
});

test('sec49: the container value is replaced wholesale and the document stays valid JSON', () => {
  for (const row of CONTAINER_CASES) {
    const result = redactText(row.body);
    assert.equal(result.redacted, true, `${row.name}: must report a redaction`);
    assert.equal(result.jsonValidity, 'preserved', `${row.name}: must keep the JSON contract`);
    assert.equal(result.text.includes(SECRET), false, `${row.name}: secret must be gone`);
    assert.doesNotThrow(() => JSON.parse(result.text), `${row.name}: output must parse`);
    // No fragment of the container survives behind the sensitive name.
    for (const fragment of ['nested', '87654321', '"a"', '"b"', ':1', ',2']) {
      if (row.body.includes(fragment)) {
        assert.equal(
          result.text.includes(fragment),
          false,
          `${row.name}: container fragment ${fragment} survived`,
        );
      }
    }
    const parsed = JSON.parse(result.text);
    const value = row.key === 'token' ? parsed.token : parsed.password;
    assert.match(String(value), /^\[REDACTED:/, `${row.name}: the value is a marker`);
  }
});

test('sec49: the bounded scanner still owns the replacement span (no second JSON interpretation)', () => {
  // Bytes outside the sensitive value must survive byte-identically.
  const body = '{\n  "zeta": 1.50e0,\n  "password" : {"nested":"12345678"} ,\n  "alpha":  0.10\n}\n';
  const result = redactText(body);
  assert.equal(result.jsonValidity, 'preserved');
  assert.ok(result.text.includes('"zeta": 1.50e0'), 'number spelling preserved');
  assert.ok(result.text.includes('"alpha":  0.10'), 'spacing preserved');
  assert.ok(result.text.startsWith('{\n'), 'layout preserved');
  assert.ok(result.text.endsWith('}\n'), 'trailing newline preserved');
  assert.ok(result.text.includes('"password" :'), 'key spelling preserved');
  assert.equal(result.text.includes(SECRET), false);
  assert.doesNotThrow(() => JSON.parse(result.text));
});

test('sec49: bytes, preview, reusable redactor and metadata channel agree with detection', () => {
  for (const row of CONTAINER_CASES) {
    const bytes = redactBytesForStore(new TextEncoder().encode(row.body));
    assert.equal(decode(bytes).includes(SECRET), false, `${row.name}: byte path`);
    assert.doesNotThrow(() => JSON.parse(decode(bytes)), `${row.name}: byte path JSON`);

    const preview = createSafePreview(row.body, { maxLength: 500 });
    assert.equal(preview.redacted, true, `${row.name}: preview reports a redaction`);
    assert.equal(preview.preview.includes(SECRET), false, `${row.name}: preview content`);
    assert.equal(JSON.stringify(preview).includes(SECRET), false, `${row.name}: preview envelope`);

    const reusable = createRedactor({ strict: true });
    assert.equal(reusable.redact(row.body).text.includes(SECRET), false, `${row.name}: redactor`);

    assert.throws(
      () => createMetaSanitizer()({ toolName: row.body }),
      `${row.name}: metadata must be refused`,
    );
  }
});

test('sec49: a real apply-mode store never persists the container secret', async () => {
  for (const row of CONTAINER_CASES) {
    const backend = createCountingBackend();
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    const ref = await store.put(row.body, META);
    assert.equal(typeof ref.id, 'string', `${row.name}: a ref is returned`);

    // Assert the bytes at rest, not only the value handed back.
    const entries = await backend.list();
    const content = entries.filter((entry) => entry.id !== JOURNAL_ID);
    assert.equal(content.length, 1, `${row.name}: exactly one content object`);
    const stored = decode(content[0].bytes);
    assert.equal(stored.includes(SECRET), false, `${row.name}: backend bytes`);
    assert.equal(JSON.stringify(entries.map((entry) => decode(entry.bytes))).includes(SECRET), false,
      `${row.name}: no backend entry (including the journal) carries the secret`);
    assert.doesNotThrow(() => JSON.parse(stored), `${row.name}: stored JSON parses`);

    const read = await store.get(ref);
    assert.equal(read.ok, true, `${row.name}: restore succeeds`);
    assert.equal(decode(read.content).includes(SECRET), false, `${row.name}: restored content`);
  }
});

test('sec49: key and value being identical keeps the exact capture offset', () => {
  const body = '{"password":"password"}';
  const matches = detectMatches(body, DEFAULT_PATTERNS);
  assert.ok(matches.length >= 1);
  assert.equal(body.slice(matches[0].start, matches[0].end), 'password');
  assert.ok(matches[0].start > body.indexOf('password'), 'span is the value, not the key');

  const container = '{"password":{"password":"nested1234"}}';
  const result = redactText(container);
  assert.equal(result.jsonValidity, 'preserved');
  assert.equal(result.text.includes('nested1234'), false);
  assert.equal(JSON.parse(result.text).password, '[REDACTED:structured-secret-pair]');
});

test('sec49: harmless dependency metadata is still not redacted', () => {
  const harmless = [
    '{"name":"left-pad","version":"1.2.1","dependencies":{"left-pad":"1.2.1"}}',
    '{"scripts":{"test":"node --test"},"private":true}',
    '{"author":"synthetic","license":"MIT"}',
  ];
  for (const body of harmless) {
    assert.equal(containsSecret(body), false, body);
    const result = redactText(body);
    assert.equal(result.text, body, body + ': byte-identical');
    assert.equal(result.redacted, false, body);
  }

  // The Issue #44 decision keeps the dependency-version false positive: a
  // version-shaped credential is indistinguishable from a version reference.
  // This fix must not widen it either — the same input stays a `true` hit and
  // still redacts only the version string.
  const retained = '{"dependencies":{"cookie":"^0.7.1"}}';
  assert.equal(containsSecret(retained), true, 'the documented strict-policy hit stays');
  const retainedResult = redactText(retained);
  assert.equal(retainedResult.jsonValidity, 'preserved');
  assert.equal(retainedResult.text.includes('^0.7.1'), false);
});

test('sec49: a numeric or boolean value stays valid JSON or is typed-refused', () => {
  const cases = [
    { body: '{"password":12345678}', kind: 'number' },
    { body: '{"password":true}', kind: 'literal' },
    { body: '{"password":false}', kind: 'literal' },
    { body: '{"password":null}', kind: 'literal' },
  ];
  for (const row of cases) {
    const result = redactText(row.body);
    assert.ok(
      result.jsonValidity === 'preserved' || result.jsonValidity === 'refused',
      `${row.kind}: ${result.jsonValidity}`,
    );
    if (result.jsonValidity === 'preserved') {
      assert.doesNotThrow(() => JSON.parse(result.text), row.body);
      assert.equal(result.text.includes(SECRET), false, row.body);
    } else {
      assert.equal(result.text, '', `${row.body}: a refusal carries no content`);
    }
  }
});

test('sec49: oversized or too-deep JSON fails closed instead of redacting a fragment', async () => {
  // 1 MiB+ input: the structural scanner has no answer, and the container
  // opener alone cannot express a safe replacement. That must refuse, never
  // emit a document whose container body still holds the secret.
  const filler = 'x'.repeat(1024 * 1024 + 10);
  const oversized = `{"note":"${filler}","password":{"nested":"12345678"}}`;
  const result = redactText(oversized);
  assert.equal(result.redacted, true);
  assert.equal(result.jsonValidity, 'refused', 'over budget must refuse, not leak');
  assert.equal(result.text, '', 'a refusal carries no content at all');
  assert.equal(JSON.stringify(result).includes(SECRET), false);

  // Same for a document deeper than the scanner's depth budget.
  let deep = '{"nested":"12345678"}';
  for (let index = 0; index < 80; index += 1) deep = `{"a":${deep}}`;
  const deepBody = `{"password":${deep}}`;
  const deepResult = redactText(deepBody);
  assert.equal(deepResult.redacted, true, 'deep JSON is detected');
  assert.equal(deepResult.jsonValidity, 'refused', 'depth budget must refuse');
  assert.equal(deepResult.text, '');

  // The store turns that refusal into a typed failure, not an empty write.
  const backend = createCountingBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  await assert.rejects(
    () => store.put(oversized, META),
    (error) => {
      assert.equal(error.name, 'StoreRedactionError');
      assert.equal(error.code, 'MCO_STORE_REDACTION_FAILED');
      assert.equal(String(error.message).includes(SECRET), false);
      return true;
    },
  );
  assert.deepEqual(backend.writes, [], 'a refused oversized put writes nothing');
});

// ---------------------------------------------------------------------------
// SEC #50 — the string store path must propagate a typed refusal
// ---------------------------------------------------------------------------

/**
 * A deterministic valid-JSON input + synthetic custom pattern pair that forces
 * `jsonValidity:'refused'`: the match consumes the closing quote, the comma and
 * the next key, so no safe replacement span exists and the re-parse of the
 * redacted document fails. Verified unconditionally in the first test below.
 */
const REFUSAL_INPUT = '{"a":"x","b":2}';
const REFUSAL_PATTERN = Object.freeze({
  id: 'sec50-straddle',
  name: 'sec50-straddle',
  pattern: 'x","b',
  flags: 'g',
  group: 0,
});

test('sec50: the forced-refusal fixture really produces a typed refusal', () => {
  // Unconditional precondition: no `if (refused) … else PASS` branch.
  const result = redactText(REFUSAL_INPUT, [REFUSAL_PATTERN]);
  assert.equal(result.jsonValidity, 'refused', 'the fixture must force a refusal');
  assert.equal(result.redacted, true);
  assert.equal(result.text, '', 'a refusal returns no content');
  assert.doesNotThrow(() => JSON.parse(REFUSAL_INPUT), 'the input is valid JSON');
});

test('sec50: apply-mode put rejects a refused string without writing anything', async () => {
  const backend = createCountingBackend();
  const store = createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    extraPatterns: [REFUSAL_PATTERN],
  });

  let ref;
  await assert.rejects(
    async () => {
      ref = await store.put(REFUSAL_INPUT, META);
    },
    (error) => {
      // The documented public boundary: the seam maps the internal
      // RedactionContentError to a StoreRedactionError with a static code.
      assert.equal(error.name, 'StoreRedactionError');
      assert.equal(error.code, 'MCO_STORE_REDACTION_FAILED');
      assert.equal(error.message, 'the content was not redacted');
      assert.equal(String(error.stack ?? '').includes('1234567890'), false,
        'the error must not echo the content');
      return true;
    },
  );
  assert.equal(ref, undefined, 'no successful store reference is returned');
  assert.deepEqual(backend.writes, [], 'no content write, no journal write');
  assert.deepEqual(await backend.list(), [], 'the backend is byte-empty');

  // The empty body must never be readable: its id is not in the store.
  const emptyId = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
  assert.equal(await backend.has(emptyId), false, 'nothing was persisted under the empty-body id');
});

test('sec50: apply-mode put rejects a refused byte payload without writing anything', async () => {
  const backend = createCountingBackend();
  const store = createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    extraPatterns: [REFUSAL_PATTERN],
  });
  const bytes = new TextEncoder().encode(REFUSAL_INPUT);

  await assert.rejects(
    () => store.put(bytes, META),
    (error) => {
      assert.equal(error.name, 'StoreRedactionError');
      assert.equal(error.code, 'MCO_STORE_REDACTION_FAILED');
      return true;
    },
  );
  assert.deepEqual(backend.writes, []);
  assert.deepEqual(await backend.list(), []);
});

test('sec50: the refusal never degrades into an empty or original-content write', async () => {
  const backend = createCountingBackend();
  const store = createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    extraPatterns: [REFUSAL_PATTERN],
  });
  await assert.rejects(() => store.put(REFUSAL_INPUT, META));

  const entries = await backend.list();
  assert.equal(entries.length, 0, 'no entry, empty or otherwise');
  assert.equal(JSON.stringify(entries).includes(REFUSAL_INPUT), false);
});

test('sec50: a non-refused custom-pattern put still succeeds and redacts', async () => {
  // Guard against "make it throw always": a normal custom rule must still work.
  const backend = createCountingBackend();
  const store = createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    extraPatterns: [{ id: 'itl', name: 'itl', pattern: 'ITL-[A-Za-z0-9]{12}', flags: 'g', group: 0 }],
  });
  const body = '{"note":"ITL-ABCDEFGHIJKL"}';
  const ref = await store.put(body, META);
  assert.equal(typeof ref.id, 'string');
  const stored = await store.get(ref);
  assert.equal(stored.ok, true);
  assert.equal(decode(stored.content).includes('ITL-ABCDEFGHIJKL'), false);
  assert.equal(JSON.parse(decode(stored.content)).note, '[REDACTED:itl]');
});

test('sec50: the store refusal and the direct store-redaction helper agree', () => {
  assert.throws(
    () => redactTextForStore(REFUSAL_INPUT, [REFUSAL_PATTERN]),
    (error) => error.name === 'RedactionContentError'
      && error.code === 'MCO_REDACTION_UNSUPPORTED_CONTENT',
  );
  assert.throws(
    () => redactBytesForStore(new TextEncoder().encode(REFUSAL_INPUT), [REFUSAL_PATTERN]),
    (error) => error.name === 'RedactionContentError',
  );
});
