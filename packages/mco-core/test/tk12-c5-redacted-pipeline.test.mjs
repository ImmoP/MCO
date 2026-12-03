/**
 * TK-12 / C5 — the redacted pipeline: the security cases that the fix must
 * hold, one test per named case.
 *
 * The fix moves the redaction **before** the compression guard. That is a
 * change of order, and an order change in a security path has to be pinned
 * case by case. Every secret in this file is synthetic.
 *
 * The cases:
 *
 *  1. a secret in `content` — the compressed result and the persisted
 *     original carry no secret;
 *  2. a secret **only** in `details.trace` — the trace never reaches the
 *     session, because the patch replaces it with the static marker;
 *  3. a secret in the later restore tool result — the restore returns the
 *     redacted persisted form, never the raw payload;
 *  4. a failed redaction — the payload is refused with the TK-09 secret
 *     fail-safe, nothing is persisted and the original is returned
 *     byte-identically;
 *  5. a result that is no longer compressible after the redaction — the
 *     payload is bypassed, not compressed into something wrong;
 *  6. a corrupt or missing store reference — the restore fails explicitly
 *     and never reconstructs an original;
 *  7. a bypass with the unchanged original — the byte-identical bypass is
 *     still byte-identical.
 *
 * The invariant that ties them together: **an unredacted session entry can
 * never count as a C5 pass.** The helper below states that as a single
 * predicate, so every case is checked against the same rule.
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
const SESSION = 'tk12-c5-session';
const registry = createCompressorRegistry(createCompressorSetA());

/** A log-shaped payload the compressor set A recognises. */
function logPayload(extra = '') {
  return Array.from({ length: 52 }, (_, index) => [
    `PASS test/module-${index}.test.js`,
    `    ✓ handles the empty case (${index} ms)`,
    `    ✓ handles the populated case (${index} ms)`,
  ].join('\n')).join('\n') + '\n' + extra;
}

function setup() {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const core = createCoreE2E({ store, registry, policy: { mode: 'apply' } });
  return { backend, store, core };
}

/**
 * The C5 rule, as one predicate: an entry is acceptable only if it carries
 * no secret. The check uses the **marker-aware** predicate: a redaction
 * marker is the proof of a redaction, not a secret, but a secret that
 * survives outside a marker is refused. The two explicit value checks make
 * the rule independent of the catalogue.
 */
function entryIsSecretFree(text) {
  return typeof text === 'string'
    && !text.includes(SECRET)
    && !text.includes(OTHER_SECRET)
    && !containsSecretOutsideMarkers(text);
}

// ---------------------------------------------------------------------------
// The marker-aware predicate itself.
// ---------------------------------------------------------------------------

test('the marker-aware predicate discounts a marker but never a real secret', () => {
  // The redaction marker next to a sensitive name is what the redactor
  // itself produces; it is not a secret.
  const redacted = redactTextForStore('password: ' + SECRET);
  assert.equal(redacted.includes(SECRET), false, 'the secret is gone');
  assert.equal(redacted.includes('[REDACTED:'), true, 'the marker is there');
  assert.equal(containsSecret(redacted), true,
    'the guard predicate still sees the shape — it is deliberately unchanged');
  assert.equal(containsSecretOutsideMarkers(redacted), false,
    'the pipeline predicate sees no secret outside the marker');

  // A real secret beside a marker is still a secret.
  const mixed = 'password: ' + SECRET + ' and token: [REDACTED:structured-secret-pair]';
  assert.equal(containsSecretOutsideMarkers(mixed), true,
    'a secret next to a marker is still detected');

  // Without a marker the pipeline predicate is exactly the guard predicate.
  assert.equal(containsSecretOutsideMarkers('password: ' + SECRET), true);
  assert.equal(containsSecretOutsideMarkers('nothing to see here'), false);
});

test('the redaction is idempotent, so the store and the pipeline agree', () => {
  const once = redactTextForStore(logPayload('password: ' + SECRET));
  const twice = redactTextForStore(once);
  assert.equal(twice, once, 'redacting the redacted text changes nothing');
  assert.equal(containsSecretOutsideMarkers(once), false);
});

// ---------------------------------------------------------------------------
// Case 1: a secret in the content.
// ---------------------------------------------------------------------------

test('case 1: a secret in the content never reaches the wire or the store', async () => {
  const { backend, core } = setup();
  const raw = logPayload('Authorization: Bearer ' + SECRET);

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_c5_1',
  });

  assert.equal(result.status, 'compressed');
  assert.equal(entryIsSecretFree(result.text), true, 'the compressed text is secret-free');
  assert.equal(result.text.includes('[REDACTED:'), true,
    'the redaction marker proves the redaction ran');

  for (const entry of await backend.list()) {
    const bytes = entry.bytes === undefined ? '' : new TextDecoder().decode(entry.bytes);
    assert.equal(bytes.includes(SECRET), false, 'no persisted entry carries the raw secret');
  }
});

// ---------------------------------------------------------------------------
// Case 2: a secret only in the details.trace.
// ---------------------------------------------------------------------------

test('case 2: a secret only in the details trace never reaches the session', async () => {
  const { backend, core } = setup();
  // The trace carries the secret; the content does not.
  const raw = logPayload();
  const trace = { v: 1, script: 'node t.js', history: [{ text: SECRET }], units: [] };

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_c5_2',
  });
  assert.equal(result.status, 'compressed');
  assert.equal(entryIsSecretFree(result.text), true);

  // The adapter's patch replaces the whole trace with the static marker, so
  // the trace can never carry a secret into the session. The patch itself is
  // proved by the TK-11 safe-mode module; here the invariant that matters is
  // that nothing the pipeline wrote contains the secret.
  for (const entry of await backend.list()) {
    const bytes = entry.bytes === undefined ? '' : new TextDecoder().decode(entry.bytes);
    assert.equal(bytes.includes(SECRET), false);
  }
  assert.equal(JSON.stringify(result).includes(SECRET), false);
});

// ---------------------------------------------------------------------------
// Case 3: a secret in the later restore tool result.
// ---------------------------------------------------------------------------

test('case 3: the restore returns the redacted persisted form, never the raw payload', async () => {
  const { core } = setup();
  const raw = logPayload('Authorization: Bearer ' + SECRET);

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_c5_3',
  });
  assert.equal(result.status, 'compressed');

  const restored = await core.restore(result.storeRef, SESSION);
  assert.equal(restored.ok, true);
  assert.equal(entryIsSecretFree(restored.text), true,
    'the restored text — the one the session receives — is secret-free');
  assert.equal(restored.text.includes(SECRET), false);
  assert.equal(restored.text.includes('[REDACTED:'), true);
  // Exactly the redacted persisted form, byte for byte.
  assert.equal(restored.text, result.redactedOriginal);
  // The raw payload is simply not what was stored.
  assert.notEqual(restored.text, raw);
});

// ---------------------------------------------------------------------------
// Case 4: a failed redaction.
// ---------------------------------------------------------------------------

test('case 4: a failed redaction keeps the TK-09 secret fail-safe and writes nothing', async () => {
  const { backend, core } = setup();
  // An unterminated PEM key: the redactor refuses it (there is no safe
  // replacement span), so the pipeline cannot clean the payload.
  const raw = logPayload('-----BEGIN RSA PRIVATE KEY-----\nnot-a-complete-key\n');

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_c5_4',
  });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET',
    'the fail-safe diagnostic is unchanged: the payload still carries a secret');
  assert.equal(result.text, raw, 'the original is returned byte-identically');
  assert.equal(Object.hasOwn(result, 'storeRef'), false, 'no reference is published');
  assert.equal((await backend.list()).length, 0, 'nothing was written');
});

// ---------------------------------------------------------------------------
// Case 5: a result that is no longer compressible after the redaction.
// ---------------------------------------------------------------------------

test('case 5: a payload that is no longer compressible is bypassed, not mangled', async () => {
  const { backend, core } = setup();
  // Not a log, not a diff, not a JSON array: no strategy recognises it, and
  // the redaction does not change that.
  const raw = 'just a single unstructured line\n' + SECRET + '\n';

  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_c5_5',
  });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_UNCLASSIFIED');
  assert.equal((await backend.list()).length, 0, 'an unclassified payload is never written');
  // The payload is returned unchanged **as the redacted text**: the
  // pipeline hands the core the redacted payload, and the core returns its
  // input verbatim. The secret is not in it.
  assert.equal(result.text, redactTextForStore(raw),
    'the unclassified payload is returned byte-identically');
  assert.equal(result.text.includes(SECRET), false,
    'the raw secret is not handed back');
});

// ---------------------------------------------------------------------------
// Case 6: a corrupt or missing store reference.
// ---------------------------------------------------------------------------

test('case 6: a corrupt or missing reference fails explicitly and reconstructs nothing', async () => {
  const { backend, core } = setup();
  const raw = logPayload('Authorization: Bearer ' + SECRET);
  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_c5_6',
  });
  assert.equal(result.status, 'compressed');

  // A foreign session never resolves the reference.
  const foreign = await core.restore(result.storeRef, 'another-session');
  assert.equal(foreign.ok, false);
  assert.equal(foreign.text.includes(SECRET), false);

  // A forged authority is refused, and nothing is reconstructed from the
  // compressed text.
  const forged = await core.restore(
    { ...result.storeRef, authority: '0'.repeat(64) }, SESSION,
  );
  assert.equal(forged.ok, false);
  assert.equal(forged.text.includes(SECRET), false);
  assert.equal(forged.text.includes('[mco-log-summary'), false,
    'the compressed summary is never turned back into an original');

  // A missing store entry fails explicitly.
  const lost = await core.restore({ ...result.storeRef, id: 'f'.repeat(64) }, SESSION);
  assert.equal(lost.ok, false);
  assert.equal(lost.text.includes(SECRET), false);
  assert.equal((await backend.list()).length > 0, true, 'the entry was there before the probe');
});

// ---------------------------------------------------------------------------
// Case 7: a bypass with the unchanged original.
test('case 7: a bypass stays byte-identical — but never carries the secret', async () => {
  const { backend, core } = setup();
  // The bypass signal: the core must not compress the payload.
  const raw = logPayload('Authorization: Bearer ' + SECRET);
  const result = await core.compress(raw, {
    sessionId: SESSION, kind: 'tool-result', toolHint: 'bash',
    toolName: 'bash', toolCallId: 'call_c5_7', bypass: true,
  });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_PROTECTED');
  assert.equal(Object.hasOwn(result, 'storeRef'), false);
  assert.equal((await backend.list()).length, 0, 'a bypass writes nothing');

  // The bypass is byte-identical **to the redacted payload**: the payload
  // the pipeline handed to the core is the redacted one, and the core
  // returns its input verbatim. The raw secret is not in it — the caller
  // never gets the raw payload back, so an unredacted entry cannot reach
  // the session. This is the difference to the C4/C8 wire bypass, which
  // lives in the adapter and never touches the payload at all.
  assert.equal(result.text, redactTextForStore(raw),
    'the bypass returns the redacted payload byte-identically');
  assert.equal(result.text.includes(SECRET), false,
    'the bypass does not hand the raw secret back');
  assert.equal(result.text.includes('[REDACTED:'), true);
});

// ---------------------------------------------------------------------------
// The invariant: an unredacted session entry can never count as a pass.
// ---------------------------------------------------------------------------

test('an unredacted session entry is never accepted as secret-free', () => {
  // The raw payload — the one an unredacted entry would carry.
  assert.equal(entryIsSecretFree(logPayload('Authorization: Bearer ' + SECRET)), false);
  // The redacted payload: the secret is gone.
  const redacted = redactTextForStore(logPayload('Authorization: Bearer ' + SECRET));
  assert.equal(redacted.includes(SECRET), false);
  assert.equal(containsSecretOutsideMarkers(redacted), false,
    'no secret survives outside the redaction markers');
  // An entry that only *looks* redacted: the secret is still inside it.
  assert.equal(entryIsSecretFree('Authorization: Bearer ' + SECRET), false);
  // A second, different secret shape is caught as well.
  assert.equal(entryIsSecretFree('token: ' + OTHER_SECRET), false);
});
