/**
 * End-to-end tests for the integration layer: the store seam with the **real**
 * redactor and the **real** metadata sanitiser attached.
 *
 * The point of these tests is the wiring, not the seam and not the detector:
 * a wired store must redact, must refuse to be unwired, and must round-trip
 * arbitrary bytes byte-identically outside a redacted span.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  createRedactedStore,
  redactForStore,
  createMemoryBackend,
  createOriginalStore,
  deriveStoreId,
  STORE_MODES,
  STORE_DIAGNOSTICS,
  JOURNAL_ID,
  StoreBypassError,
  StoreMetaSecretError,
  StoreRedactionError,
  RedactionPatternError,
  createSafePreview,
  createRedactor,
  normalizeStoreId,
} from '@mco/core';

const SECRET = 'sk-0123456789abcdefghijklmnop';
const HARMLESS_BEFORE = 'build log line 1\nbuild log line 2\n';
const HARMLESS_AFTER = '\ntrailing output line\n';

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  toolCallId: 'call_mco_tk05_0001',
  sessionId: 'session-tk05',
  createdAt: '2026-11-10T00:00:00.000Z',
  sizeBytes: 0,
});

/** Decodes persisted bytes for inspection. */
function decode(bytes) {
  return new TextDecoder('utf-8').decode(bytes);
}

/** The content entries of a backend — the journal is bookkeeping, not content. */
async function contentEntries(backend) {
  return (await backend.list()).filter((entry) => normalizeStoreId(entry.id) !== JOURNAL_ID);
}

test('the wired store persists redacted bytes and never the raw secret (NF-12)', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  const content = `${HARMLESS_BEFORE}x-api-key: ${SECRET}${HARMLESS_AFTER}`;
  const ref = await store.put(content, { ...META });

  // --- positive: the secret is absent from the persisted bytes ------------
  const entries = await contentEntries(backend);
  assert.equal(entries.length, 1, 'exactly one content entry was written');
  const persisted = decode(entries[0].bytes);
  assert.ok(
    !persisted.includes(SECRET),
    'the raw secret must not be in the persisted bytes (NF-12)',
  );
  assert.ok(
    !Buffer.from(entries[0].bytes).includes(Buffer.from(SECRET, 'utf8')),
    'the raw secret must not be present in the persisted byte sequence',
  );
  assert.ok(
    persisted.includes('[REDACTED:'),
    'the persisted bytes must carry the redaction marker',
  );

  // --- negative: the harmless content survives byte-identically ----------
  assert.ok(
    persisted.startsWith(HARMLESS_BEFORE),
    'the content before the secret must survive byte-identically',
  );
  assert.ok(
    persisted.endsWith(HARMLESS_AFTER),
    'the content after the secret must survive byte-identically',
  );
  assert.ok(persisted.includes('build log line 1'));
  assert.ok(persisted.includes('trailing output line'));

  // The restored content is the redacted content — not the raw one, and not
  // a reconstruction of it (NF-12/NF-13).
  const restored = await store.get(ref);
  assert.equal(restored.ok, true);
  const restoredText = decode(restored.content);
  assert.ok(
    !restoredText.includes(SECRET),
    'the restore must not return the raw secret (NF-12)',
  );
  assert.ok(
    restoredText.startsWith(HARMLESS_BEFORE) && restoredText.endsWith(HARMLESS_AFTER),
    'the restore must preserve the harmless content',
  );
});

test('the wired store derives a lowercase-hex id from the redacted content', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  const ref = await store.put(`x-api-key: ${SECRET}`, { ...META });

  assert.match(ref.id, /^[0-9a-f]{64}$/, `the id must be lowercase hex, got: ${ref.id}`);
  assert.equal(ref.id, ref.id.toLowerCase());
  assert.deepEqual(Object.keys(ref).sort(), ['authority', 'id', 'kind', 'sessionId', 'sizeBytes']);
});

test('the id is derived from the redacted content, not from the raw one', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  const first = await store.put(`x-api-key: ${SECRET}`, { ...META });
  const again = await store.put(`x-api-key: ${SECRET}`, { ...META });
  const different = await store.put('plain harmless content', { ...META });

  assert.equal(first.id, again.id, 'the same content yields the same id');
  assert.notEqual(
    first.id,
    different.id,
    'different redacted content yields different ids',
  );

  // The id follows what was **persisted** — the redacted bytes — not the
  // raw input. Two different secrets may well collapse onto the same
  // redacted text and therefore onto the same id; that is the documented
  // consequence of an irreversible redaction, and the reference model in the
  // journal keeps both sessions resolvable (F6).
  const [entry] = await contentEntries(backend);
  assert.equal(first.id, deriveStoreId(entry.bytes), 'the id is the hash of the persisted bytes');
  assert.notEqual(
    first.id,
    deriveStoreId(`x-api-key: ${SECRET}`),
    'the id must not be the hash of the raw content',
  );
});

test('the analyse mode creates no entry at all through the wired store', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.ANALYZE });

  await assert.rejects(
    () => store.put(`x-api-key: ${SECRET}`, { ...META }),
    StoreBypassError,
    'the analyse mode must refuse to persist',
  );

  assert.deepEqual(await backend.list(), [], 'the analyse mode must not write anything at all');
});

test('the redactor handed to the seam takes the content and nothing else', () => {
  // A second positional argument would land in the `patterns` parameter of
  // `redact(text, patterns)` and silently disable the redaction.
  assert.equal(typeof redactForStore, 'function');
  assert.equal(redactForStore.length, 1, 'the redactor must declare exactly one parameter');

  const result = redactForStore(`x-api-key: ${SECRET}`);
  assert.ok(!String(result).includes(SECRET), 'the redactor removes the secret');
  assert.ok(String(result).includes('[REDACTED:'), 'the redactor leaves the marker behind');
});

test('F1c — createRedactedStore cannot be unwired by a caller-supplied redactor', async () => {
  const backend = createMemoryBackend();

  // A malicious / naive redactor passed by the caller is refused outright
  // rather than silently ignored: a wiring mistake must be visible.
  assert.throws(
    () => createRedactedStore({ backend, redactor: (content) => content }),
    TypeError,
  );
  assert.throws(
    () => createRedactedStore({ backend, sanitizeMeta: () => {} }),
    TypeError,
  );

  // The refused constructions above wrote nothing.
  assert.deepEqual(await backend.list(), [], 'a refused factory wrote nothing');

  // The bypass is impossible *and* the honest path still redacts: the same
  // caller options without the injected redactor produce a redacting store.
  const honest = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const ref = await honest.put(`x-api-key: ${SECRET}`, { ...META });
  assert.equal(decode((await honest.get(ref)).content).includes(SECRET), false);
});

test('F1 — an analyse store accepts a redactor but never invokes or persists it', async () => {
  const backend = createMemoryBackend();
  let calls = 0;
  const store = createOriginalStore({
    backend,
    mode: STORE_MODES.ANALYZE,
    redactor: (content) => {
      calls += 1;
      return content;
    },
    sanitizeMeta: () => {},
  });

  assert.equal(store.mode, STORE_MODES.ANALYZE);
  await assert.rejects(() => store.put(`x-api-key: ${SECRET}`, META), StoreBypassError);
  assert.equal(calls, 0, 'put refuses before the redactor runs');
  assert.deepEqual(await backend.list(), []);
});

test('F1d — through createRedactedStore the analyse mode is still the default', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend });
  assert.equal(store.mode, STORE_MODES.ANALYZE, 'the safe mode is the default');
  await assert.rejects(() => store.put(`x-api-key: ${SECRET}`, META), StoreBypassError);
  assert.deepEqual(await backend.list(), []);
});

test('F3 — createRedactedStore refuses metadata that still contains a secret', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  for (const field of ['toolName', 'toolCallId', 'sessionId']) {
    // A shape-legal field that nevertheless carries a secret: the strict shape
    // check passes, the injected detector does not.
    await assert.rejects(
      () => store.put('harmless content', { ...META, [field]: SECRET }),
      (error) => {
        assert.ok(error instanceof StoreMetaSecretError);
        assert.equal(error.code, 'MCO_STORE_META_SECRET');
        assert.equal(error.field, field);
        assert.equal(error.message.includes(SECRET), false, 'the error never echoes the value');
        assert.equal(JSON.stringify({ ...error }).includes(SECRET), false);
        return true;
      },
      `${field} with a secret must be refused`,
    );
  }

  assert.deepEqual(await backend.list(), [], 'nothing was written');
  assert.equal(JSON.stringify(store.stats()).includes(SECRET), false);
});

test('F5 — a redactor that throws, rejects or returns garbage fails the put and writes nothing', async () => {
  const cases = {
    'throws': () => {
      throw new Error(`boom while redacting ${SECRET}`);
    },
    'rejects': async () => {
      throw new Error(`boom while redacting ${SECRET}`);
    },
    'returns a number': () => 42,
    'returns an object': () => ({ content: 'x' }),
    'returns null': () => null,
  };

  for (const [name, redactor] of Object.entries(cases)) {
    const backend = createMemoryBackend();
    const store = createOriginalStore({
      backend,
      mode: STORE_MODES.APPLY,
      redactor,
      sanitizeMeta: () => {},
    });

    await assert.rejects(
      () => store.put(`x-api-key: ${SECRET}`, META),
      (error) => {
        assert.equal(
          error.code,
          'MCO_STORE_REDACTION_FAILED',
          `${name}: the failure is typed and closed`,
        );
        assert.equal(
          error.message,
          STORE_DIAGNOSTICS.MCO_STORE_REDACTION_FAILED,
          `${name}: the message is static`,
        );
        assert.equal(String(error.stack).includes(SECRET), false, `${name}: no secret in the stack`);
        return true;
      },
      name,
    );

    assert.deepEqual(await backend.list(), [], `${name}: nothing was written`);
    assert.equal(store.stats().entries, 0, `${name}: no reference was recorded`);
  }
});

test('F5 — unsupported content types fail the put in apply mode', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  for (const content of [42, { secret: SECRET }, null, undefined, ['x']]) {
    await assert.rejects(
      () => store.put(content, META),
      (error) => {
        assert.equal(error.code, 'MCO_STORE_REDACTION_FAILED');
        assert.equal(JSON.stringify(String(error)).includes(SECRET), false);
        return true;
      },
    );
  }
  assert.deepEqual(await backend.list(), [], 'nothing was written');
});

test('F5 — a malformed pattern set is refused at construction, not ignored', () => {
  // The lenient default keeps working for callers that need it…
  assert.doesNotThrow(() =>
    createRedactor({ extraPatterns: [{ id: 'broken', pattern: '([unclosed' }] }),
  );

  // …but the strict/production path fails fast.
  assert.throws(
    () => createRedactor({ strict: true, extraPatterns: [{ id: 'broken', pattern: '([unclosed' }] }),
    RedactionPatternError,
  );
  assert.throws(
    () => createRedactor({ strict: true, extraPatterns: [null] }),
    RedactionPatternError,
  );
  assert.throws(
    () => createRedactedStore({ extraPatterns: [{ id: 'broken', pattern: '([unclosed' }] }),
    RedactionPatternError,
  );

  // The error names an index, never the pattern source.
  try {
    createRedactedStore({ extraPatterns: [{ id: 'x', pattern: '([unclosed' }] });
    assert.fail('expected a pattern error');
  } catch (error) {
    assert.equal(error.message.includes('unclosed'), false);
    assert.equal(typeof error.index, 'number');
  }
});

test('F5 — every byte value round-trips byte-identically through the wired store', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  const all = new Uint8Array(256);
  for (let value = 0; value < 256; value += 1) all[value] = value;

  for (const payload of [all, new Uint8Array([...all, ...all, ...all])]) {
    const ref = await store.put(payload, { ...META, sizeBytes: payload.byteLength });
    const restored = await store.get(ref);
    assert.equal(restored.ok, true);
    assert.equal(restored.content.byteLength, payload.byteLength);
    assert.deepEqual([...restored.content], [...payload], 'no byte may change');
  }
});

test('F5 — a non-UTF-8 payload keeps every byte outside the redacted span', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  // 0x80–0x9F are exactly the bytes windows-1252 (what TextDecoder('latin1')
  // really is) would rewrite. The codec must be a bijection.
  const prefix = new Uint8Array([0x00, 0x80, 0x81, 0x9f, 0xff, 0xfe]);
  const secret = Buffer.from(`\nx-api-key: ${SECRET}\n`, 'ascii');
  const suffix = new Uint8Array([0x01, 0x9d, 0x90]);
  const payload = new Uint8Array([...prefix, ...secret, ...suffix]);

  const ref = await store.put(payload, { ...META });
  const [entry] = await contentEntries(backend);

  assert.equal(
    Buffer.from(entry.bytes).includes(Buffer.from(SECRET, 'ascii')),
    false,
    'the secret is gone',
  );
  assert.deepEqual(
    [...entry.bytes.subarray(0, prefix.length)],
    [...prefix],
    'every byte before the redacted span survives',
  );
  assert.deepEqual(
    [...entry.bytes.subarray(entry.bytes.length - suffix.length)],
    [...suffix],
    'every byte after the redacted span survives',
  );

  const restored = await store.get(ref);
  assert.equal(restored.ok, true);
  assert.deepEqual([...restored.content], [...entry.bytes], 'the restore is the persisted bytes');
});

test('the wired store is not the pass-through default', async () => {
  // A wiring mistake here is silent, so the difference is asserted explicitly:
  // the seam has no default redactor any more, so the "unwired" side can only
  // be a seam wired to identity — which is exactly what a caller must not be
  // able to reach through `createRedactedStore`.
  const wired = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
  const identity = createOriginalStore({
    backend: createMemoryBackend(),
    mode: STORE_MODES.APPLY,
    redactor: (content) => content,
    sanitizeMeta: () => {},
  });

  const wiredRef = await wired.put(`x-api-key: ${SECRET}`, { ...META });
  const plainRef = await identity.put(`x-api-key: ${SECRET}`, { ...META });

  const wiredText = decode((await wired.get(wiredRef)).content);
  const plainText = decode((await identity.get(plainRef)).content);

  assert.ok(!wiredText.includes(SECRET), 'the wired store redacts');
  assert.ok(plainText.includes(SECRET), 'an identity seam would have persisted the secret');
});

// ---------------------------------------------------------------------------
// F3 — the preview channel is closed, and tested
// ---------------------------------------------------------------------------

test('F3 — a preview never contains a secret and is bounded', () => {
  const content = `${HARMLESS_BEFORE}x-api-key: ${SECRET}${HARMLESS_AFTER}`;
  const preview = createSafePreview(content);

  assert.equal(preview.redacted, true);
  assert.equal(preview.preview.includes(SECRET), false);
  assert.equal(JSON.stringify(preview).includes(SECRET), false);
  assert.ok(preview.preview.includes('build log line 1'), 'the harmless text survives');
  assert.equal(preview.truncated, false);
});

test('F3 — truncation happens after redaction, never before', () => {
  // The secret starts just before the cut and ends after it. Truncating first
  // would leave a partial key in the preview and hide it from the detector.
  const maxLength = 60;
  const padding = 'a'.repeat(maxLength - 10);
  const content = `${padding}x-api-key: ${SECRET}\ntail`;
  const preview = createSafePreview(content, { maxLength });

  assert.equal(preview.truncated, true);
  assert.equal(preview.preview.length <= maxLength, true, 'the bound holds');
  assert.equal(preview.preview.includes(SECRET.slice(0, 12)), false, 'not even a prefix survives');
  assert.equal(JSON.stringify(preview).includes(SECRET), false);
});

test('F3 — a preview of arbitrary bytes does not throw', () => {
  const bytes = new Uint8Array(256);
  for (let value = 0; value < 256; value += 1) bytes[value] = value;

  const preview = createSafePreview(bytes);
  assert.equal(typeof preview.preview, 'string');
  assert.ok(preview.preview.length <= 200);

  for (const value of [42, {}, [], null, undefined]) {
    const result = createSafePreview(value);
    assert.equal(typeof result.preview, 'string');
    assert.equal(result.preview.includes('42'), false, 'an object is not echoed');
  }
});

test('F3 — the preview path and the store path agree on what a secret is', () => {
  const content = `Authorization: Bearer ${'B'.repeat(40)}`;
  const preview = createSafePreview(content);
  assert.equal(preview.preview.includes('B'.repeat(40)), false);
  assert.equal(preview.redactionCount >= 1, true);
});

// ---------------------------------------------------------------------------
// F6 — with the real redactor, two different originals collapse onto one id
// ---------------------------------------------------------------------------

test('F6 — two different secrets collapse onto one content id across two sessions', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });

  const otherSecret = 'sk-fedcba9876543210zyxwvuts';
  const a = await store.put(`x-api-key: ${SECRET}`, {
    ...META,
    sessionId: 'session-a',
    ttlSeconds: 60,
  });
  const b = await store.put(`x-api-key: ${otherSecret}`, {
    ...META,
    sessionId: 'session-b',
    ttlSeconds: 3600,
  });

  assert.equal(a.id, b.id, 'different secrets, same redacted bytes, same id');
  assert.equal((await contentEntries(backend)).length, 2, 'one isolated content entry per session');

  const purged = await store.purge({ sessionId: 'session-a' });
  assert.deepEqual(purged.deleted, [a.id]);
  assert.equal((await store.get(a)).lost.code, 'L1');
  const restored = await store.get(b);
  assert.equal(restored.ok, true, 'session B still restores');
  assert.equal(store.stats().originals_lost, 1);
  assert.equal(decode(restored.content).includes(SECRET), false);

  const final = await store.purge({ sessionId: 'session-b' });
  assert.deepEqual(final.deleted, [b.id]);
  assert.deepEqual(await contentEntries(backend), []);
});

test('F5 — extraPatterns reach the byte path and the metadata channel', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    extraPatterns: [{ id: 'itl', name: 'itl', pattern: 'ITL-[A-Za-z0-9]{12}' }],
  });

  // The custom rule works on text…
  const ref = await store.put('value ITL-ABCDEFGH1234 end', { ...META });
  const restored = await store.get(ref);
  assert.equal(decode(restored.content).includes('ITL-ABCDEFGH1234'), false);

  // …on bytes…
  const bytes = Buffer.from('value ITL-ZYXWVUTS9876 end', 'utf8');
  const byteRef = await store.put(new Uint8Array(bytes), { ...META });
  assert.equal(decode((await store.get(byteRef)).content).includes('ITL-ZYXWVUTS9876'), false);

  // …and on the metadata channel.
  await assert.rejects(
    () => store.put('content', { ...META, toolName: 'ITL-ABCDEFGH1234' }),
    (error) => {
      assert.equal(error.code, 'MCO_STORE_META_SECRET');
      assert.equal(error.field, 'toolName');
      return true;
    },
  );
});
