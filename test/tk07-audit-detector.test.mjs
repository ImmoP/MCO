/**
 * TK-07 security audit — detector and persistence integrity on adversarial
 * input.
 *
 * Three independent surfaces, each measured before it was written down:
 *
 * 1. a PEM-shaped run of `BEGIN` markers without an `END` was quadratic in the
 *    shipped pattern (1 MiB: 14 576 ms) and is the *first* pattern the secret
 *    detector applies to every tool result. Fixed by a dedicated linear
 *    scanner; the correctness answer is pinned here, the cost and the
 *    differential proof in `tk07-audit-h4-pem.test.mjs`;
 * 2. an unpaired UTF-16 surrogate survives `ansiSgrView`, is counted by
 *    `byteLengthOf`, and is replaced by U+FFFD at the store boundary — so the
 *    persist acknowledgement fails its own content check and the *whole*
 *    compression is refused with a diagnostic that blames persistence;
 * 3. the benchmark's Q1/Q3 failure recognisers are narrower than production's,
 *    which is the blind spot `tk07-audit-elision.test.mjs` pins from the other
 *    side.
 *
 * Sources: `docs/development/tk07-security-audit.md`,
 * `docs/spec/mco-mvp-spec.md §6.3`, `§6.6`, `§13`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { containsSecret } from '@mco/core';
import { ansiSgrView } from '../packages/mco-core/src/compression/ansi-sgr.js';
import { createCompressionCore, createCompressorRegistry, createCompressorSetA } from '@mco/core';

/**
 * A run of PEM `BEGIN` markers with no matching `END`.
 *
 * **Finding H-4, now fixed.** Measured cost of one `containsSecret()` call on
 * the shipped pattern was 768 ms at 256 KiB and 12 476 ms at 1 MiB —
 * quadratic in the run length, because the lazy `[\s\S]*?` scanned to
 * end-of-text from every `BEGIN` offset. The rule is executed by a dedicated
 * linear scanner now (`src/redaction/pem-scanner.js`); a "faster" regex
 * rewrite that also changed *which* spans match would have been a security
 * regression dressed as a fix, so span equality is proven differentially in
 * `tk07-audit-h4-pem.test.mjs`.
 *
 * The complete-block scanner's span semantics are preserved. The separate
 * fail-closed policy now classifies syntactically valid unterminated BEGIN
 * markers as protected; they are not safe to partially redact or store.
 */
const unterminatedPem = (length) => '-----BEGIN PRIVATE KEY-----'.repeat(Math.ceil(length / 27)).slice(0, length);

test('an unterminated PEM marker run is protected, not reported as clean', () => {
  assert.equal(containsSecret(unterminatedPem(1 << 10)), true);
});

test('an unpaired surrogate is refused by the ANSI view instead of reaching the store', () => {
  // The view's contract is "a string a strategy may classify". A lone surrogate
  // is not representable in UTF-8, so it cannot be a byte-exact tool result:
  // accepting it made `persist()` fail its own size/hash confirmation and
  // reported `MCO_COMPRESS_PERSISTENCE_INVALID` for a *content* problem.
  assert.equal(ansiSgrView('a\ud800b'), null);
  assert.equal(ansiSgrView('a\udc00b'), null);
  assert.equal(ansiSgrView('a\ud83d\ude00b'), 'a\ud83d\ude00b', 'a paired surrogate is valid');
});

test('a lone surrogate never reaches persistence', async () => {
  let writes = 0;
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
    persistence: {
      async persist() {
        writes += 1;
        throw new Error('Persistence must not be reached');
      },
    },
  });

  const input = [
    '\u25B6 suite',
    '\u2714 passing',
    '  at fn (a.js:1:1)',
    '\ud800 lone surrogate in a log line',
    ...Array.from({ length: 30 }, (_, index) => `\u2714 test-${index}`),
    '\u2139 tests 30',
  ].join('\n');

  const result = await core.compress(input, { sessionId: 'audit-lone-surrogate', toolHint: 'bash' });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_PROTECTED');
  assert.equal(result.text, input);
  assert.equal(writes, 0);
});

test('U+FFFD substitution is not mistaken for an unpaired surrogate', () => {
  // The replacement character is what a decoder produces for lost bytes. It is
  // a valid, representable character and must stay compressible.
  assert.equal(ansiSgrView('a\ufffdb'), 'a\ufffdb');
});
