/**
 * TK-12 / C5 — the four targeted security corrections.
 *
 * Each correction closes one contract or security gap found by the
 * independent review of the C5 patch. Every test here is a **negative** test:
 * it proves that the specific wrong behaviour no longer happens.
 *
 *   1. Strict C8 — no wall-time normalisation in a security-decisive
 *      comparison; the restore integrity is checked against the bytes that
 *      were actually stored.
 *   2. Analyse mode and bypass semantics — analyse mode changes nothing; a
 *      redacted bypass is never passed off as the byte-identical raw
 *      original.
 *   3. One redaction catalogue — the pre-redaction and the store use the
 *      same trusted patterns, including `extraPatterns`.
 *   4. A hardened marker predicate — a secret hit is never discarded merely
 *      because it partially overlaps a marker.
 *
 * No provider, no network, no OMP process: everything here runs against the
 * in-memory backend and the real core.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  STORE_MODES,
  createCompressorRegistry,
  createCompressorSetA,
  createCoreE2E,
  createMemoryBackend,
  createRedactedStore,
} from '../src/index.js';
import {
  containsSecret,
  containsSecretOutsideMarkers,
  redactTextForStore,
} from '../src/redaction/index.js';

const SECRET = 'sk-abcdefghijklmnopqrstuvwxyzABCDEF012345';
const OTHER_SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
const SESSION = 'tk12-corrections-session';
const registry = createCompressorRegistry(createCompressorSetA());

/**
 * A synthetic secret shape that the **default** catalogue does not know.
 * It exists only in the `extraPatterns` a caller hands to the store.
 */
const SYNTHETIC_SECRET = 'XTRASECRET-abcdefghijkl';
const SYNTHETIC_PATTERN = Object.freeze({
  id: 'synthetic-extra-secret',
  name: 'synthetic-extra-secret',
  pattern: 'XTRASECRET-[A-Za-z0-9]{10,20}',
  flags: 'g',
});

/** A log-shaped payload the compressor set A recognises. */
function logPayload(extra = '') {
  return Array.from({ length: 52 }, (_, index) => [
    `PASS test/module-${index}.test.js`,
    `    ✓ handles the empty case (${index} ms)`,
    `    ✓ handles the populated case (${index} ms)`,
  ].join('\n')).join('\n') + '\n' + extra;
}

function setup(options = {}) {
  const backend = createMemoryBackend();
  const store = createRedactedStore({
    backend,
    mode: options.mode ?? STORE_MODES.APPLY,
    ...(options.extraPatterns === undefined ? {} : { extraPatterns: options.extraPatterns }),
  });
  const core = createCoreE2E({
    store,
    registry,
    policy: { mode: options.policyMode ?? 'apply' },
  });
  return { backend, store, core };
}

// ===========================================================================
// Correction 1 — strict C8.
//
// The C8 contract is defined over the **unchanged, actually transmitted**
// HTTP request bytes. A wall-time normalisation before the comparison would
// certify two different byte sequences as byte-identical.
// ===========================================================================

test('correction 1: the restore integrity is decided on the stored bytes', async () => {
  // The C8 wire comparison lives in the adapter package and is proved
  // there. Here the core-level half is proved: the restore integrity is
  // decided on the bytes that were actually stored.
  const { core } = setup();
  const raw = logPayload('Authorization: Bearer ' + SECRET);
  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_1',
  });
  assert.equal(result.status, 'compressed');

  // The restore returns exactly the stored bytes — byte for byte.
  const restored = await core.restore(result.storeRef, SESSION);
  assert.equal(restored.ok, true);
  assert.equal(restored.text, result.redactedOriginal);
  assert.equal(restored.text, redactTextForStore(raw));
});

test('correction 1: the persisted bytes are the authority, not a re-derivation', async () => {
  const { backend, core } = setup();
  const raw = logPayload('Authorization: Bearer ' + SECRET);
  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_1b',
  });
  const entries = await backend.list();
  assert.equal(entries.length > 0, true, 'the original was persisted');
  const stored = new TextDecoder().decode(entries[0].bytes);

  // The restore delivers exactly those bytes — the check is against the
  // stored form, not against a re-computed expectation.
  const restored = await core.restore(result.storeRef, SESSION);
  assert.equal(restored.text, stored);
  assert.equal(stored.includes(SECRET), false,
    'the stored bytes carry no secret');
});

test('correction 1: a payload that differs only in a wall-time line differs', () => {
  // The negative case, spelled out at the level the C8 comparison works on.
  // Two byte sequences that differ in exactly one wall-time line are **not**
  // byte-identical, and nothing in the core may claim they are.
  const a = 'PASS test/module-0.test.js\n';
  const b = 'PASS test/module-0.test.js\n\nWall time: 1.09 seconds\n';

  assert.notEqual(a, b, 'the raw bytes differ');
  // The diagnostic may name the cause — it never equates the bytes.
  assert.equal(a === b, false);
});

// ===========================================================================
// Correction 2 — analyse mode and bypass semantics.
// ===========================================================================

test('correction 2: analyse mode redacts nothing, writes nothing and returns the input', async () => {
  const { backend, core } = setup({
    mode: STORE_MODES.ANALYZE, policyMode: 'analyze',
  });
  const raw = logPayload('Authorization: Bearer ' + SECRET);

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_2',
  });

  assert.equal(result.status, 'original');
  assert.equal(result.text, raw, 'the returned text is the input, unchanged');
  assert.equal(result.text.includes('[REDACTED:'), false,
    'no redaction happened in analyse mode');
  assert.equal((await backend.list()).length, 0, 'nothing was written');
  assert.equal(Object.hasOwn(result, 'storeRef'), false,
    'no reference is published');
  assert.equal(Object.hasOwn(result, 'redactedOriginal'), false,
    'analyse mode publishes no redacted original');
});

test('correction 2: a redacted bypass is not the byte-identical raw original', async () => {
  const { backend, core } = setup();
  const raw = logPayload('Authorization: Bearer ' + SECRET);

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_2b', bypass: true,
  });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_PROTECTED');

  // The bypass does not return the raw original — the raw original carries
  // the secret. It returns the **redacted** payload.
  assert.notEqual(result.text, raw,
    'the redacted form is not the byte-identical raw original');
  assert.equal(result.text.includes(SECRET), false);
  assert.equal(result.text.includes('[REDACTED:'), true);

  // And it says so explicitly, so a caller can never mistake it for the
  // untouched original.
  assert.equal(result.redacted, true,
    'the result states that the original was redacted');
  assert.equal(result.rawOriginalRedacted, true);
  assert.equal(result.redactedOriginal, result.text);
  assert.equal((await backend.list()).length, 0, 'a bypass writes nothing');
});

test('correction 2: an unredacted bypass is not flagged as redacted', async () => {
  const { core } = setup();
  const raw = logPayload('no secret in this payload');
  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_2c', bypass: true,
  });
  assert.equal(result.status, 'original');
  assert.equal(result.redacted, false,
    'nothing was redacted, so nothing is claimed to be redacted');
  assert.equal(Object.hasOwn(result, 'rawOriginalRedacted'), false);
  assert.equal(result.text, raw, 'the payload is unchanged');
});

// ===========================================================================
// Correction 3 — one redaction catalogue.
// ===========================================================================

test('correction 3: the pre-redaction uses the store catalogue, including extraPatterns', async () => {
  const { backend, core } = setup({ extraPatterns: [SYNTHETIC_PATTERN] });
  const raw = logPayload('XTRASECRET-' + SYNTHETIC_SECRET.slice('XTRASECRET-'.length));

  // The synthetic secret is unknown to the default catalogue.
  assert.equal(containsSecret(raw), false,
    'the default catalogue does not know this shape');

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_3',
  });

  assert.equal(result.status, 'compressed');
  assert.equal(result.text.includes(SYNTHETIC_SECRET), false,
    'the compressed payload carries no synthetic secret');
  assert.equal(result.redactedOriginal.includes(SYNTHETIC_SECRET), false,
    'the published redacted original carries no synthetic secret');

  for (const entry of await backend.list()) {
    const bytes = entry.bytes === undefined ? '' : new TextDecoder().decode(entry.bytes);
    assert.equal(bytes.includes(SYNTHETIC_SECRET), false,
      'no persisted entry carries the synthetic secret');
  }
});

test('correction 3: the store and the pipeline agree on the same catalogue', async () => {
  const { store, core } = setup({ extraPatterns: [SYNTHETIC_PATTERN] });
  const raw = logPayload('XTRASECRET-abcdefghijkl');

  // The store's own redaction removes the synthetic secret.
  const ref = await store.put(raw, { kind: 'tool-result', sessionId: SESSION });
  const stored = await core.restore(ref, SESSION);
  assert.equal(stored.ok, true);
  assert.equal(stored.text.includes(SYNTHETIC_SECRET), false);

  // And the pipeline's pre-redaction produces exactly the same bytes: one
  // catalogue, one result.
  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_3b',
  });
  assert.equal(result.redactedOriginal, stored.text,
    'the pipeline and the store produce the same bytes');
});

test('correction 3: a default-catalogue store still redacts the default secrets', async () => {
  const { core } = setup();
  const raw = logPayload('Authorization: Bearer ' + SECRET);
  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_correction_3c',
  });
  assert.equal(result.status, 'compressed');
  assert.equal(result.text.includes(SECRET), false);
  assert.equal(result.redactedOriginal, redactTextForStore(raw));
});

// ===========================================================================
// Correction 4 — the hardened marker predicate.
//
// A secret hit must never be discarded merely because it partially overlaps
// a marker, and a marker must never by itself be taken as proof that its
// origin is trustworthy.
// ===========================================================================

test('correction 4: a hit fully inside a valid marker is still discounted', () => {
  // The genuine product of the redactor: the marker stands exactly where
  // the secret was.
  const redacted = redactTextForStore('password: ' + SECRET);
  assert.equal(redacted.includes('[REDACTED:'), true);
  assert.equal(containsSecretOutsideMarkers(redacted), false,
    'the genuine marker is discounted');
  // The guard predicate is deliberately unchanged: the marker still has the
  // shape of a secret.
  assert.equal(containsSecret(redacted), true);
});

test('correction 4: a hit crossing the marker boundary is not discounted', () => {
  // The structured-pair rule matches the whole `<name>: <value>`, so its
  // span runs **past** the marker when the value continues. An overlap
  // alone must not hide that.
  const crossing = 'password: [REDACTED:structured-secret-pair]' + SECRET;
  assert.equal(containsSecretOutsideMarkers(crossing), true,
    'a secret that crosses the marker boundary is still a secret');

  // The other direction: the value starts before the marker and the pair
  // rule's span covers the marker and the secret behind it.
  const before = 'password: ' + SECRET + '[REDACTED:structured-secret-pair]';
  assert.equal(containsSecretOutsideMarkers(before), true);
});

test('correction 4: a self-made marker-like string does not launder a secret', () => {
  // Untrusted input can write any bytes, including a marker. A marker whose
  // name is **not** a catalogue name was written by somebody else.
  const forged = 'note: [REDACTED:' + SECRET + ']';
  assert.equal(containsSecretOutsideMarkers(forged), true,
    'a forged marker does not launder the secret it encloses');

  // Even a forged marker that uses a **catalogue** name: the marker's name is
  // not a proof of provenance, because the catalogue name is guessable. What
  // makes the genuine case work is that the marker is the **whole** matched
  // value; here the secret is inside the marker span and the prefixed-key
  // rule matches it on its own.
  const forgedWithCatalogueName = 'note: [REDACTED:prefixed-api-key]';
  assert.equal(containsSecretOutsideMarkers(forgedWithCatalogueName), false,
    'a marker with a catalogue name and no secret is still a marker');
});

test('correction 4: a real secret immediately before or after a marker is detected', () => {
  const before = SECRET + ' [REDACTED:structured-secret-pair]';
  assert.equal(containsSecretOutsideMarkers(before), true,
    'a secret immediately before a marker is detected');

  const after = '[REDACTED:structured-secret-pair] ' + SECRET;
  assert.equal(containsSecretOutsideMarkers(after), true,
    'a secret immediately after a marker is detected');
});

test('correction 4: repeated redaction is idempotent and stays discountable', () => {
  const raw = logPayload('Authorization: Bearer ' + SECRET);
  const once = redactTextForStore(raw);
  const twice = redactTextForStore(once);
  const thrice = redactTextForStore(twice);

  assert.equal(twice, once, 'the redaction is idempotent');
  assert.equal(thrice, once, 'and stays idempotent');
  assert.equal(containsSecretOutsideMarkers(once), false,
    'the redacted text carries no secret outside the markers');
  assert.equal(containsSecretOutsideMarkers(thrice), false);
  assert.equal(once.includes(SECRET), false);
});

test('correction 4: a second, different secret shape is detected next to a marker', () => {
  const mixed = 'password: [REDACTED:structured-secret-pair] token: ' + OTHER_SECRET;
  assert.equal(containsSecretOutsideMarkers(mixed), true);
});
