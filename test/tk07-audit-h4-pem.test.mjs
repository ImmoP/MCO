/**
 * TK-07 audit finding **H-4** — the PEM private-key detector was quadratic.
 *
 * The shipped pattern
 * (`-----BEGIN(?:[A-Z0-9 ]+)?PRIVATE KEY-----[\s\S]*?-----END…`) scans to
 * end-of-text from *every* `BEGIN` offset when no `END` exists. Measured on the
 * audit commit (Node 24.18.0, Windows x64): 1 561.9 ms at 256 KiB,
 * 24 848.7 ms at 1 MiB, 377 356.9 ms at 4 MiB — the first rule of the
 * catalogue, applied twice per tool result.
 *
 * **What makes a fix acceptable.** A faster matcher is only a fix if it matches
 * the *same* spans. This suite therefore has four parts:
 *
 * - **A — semantics.** Complete blocks, several blocks, `BEGIN` without `END`,
 *   `END` before `BEGIN`, repeated unterminated markers, an unterminated marker
 *   *before* a real key (the case a tempered-dot rewrite silently loses),
 *   mismatched type labels, damaged markers, CRLF/LF/Unicode, text around the
 *   block.
 * - **B — differential.** The shipped regular expression is frozen here as the
 *   reference and compared span-for-span and byte-for-byte against the new
 *   detector on seeded synthetic inputs. Every fixture is synthetic; no real
 *   private key material appears anywhere in this file.
 * - **C — performance.** 64 KiB / 256 KiB / 1 MiB / 4 MiB, both shapes: a run
 *   of unterminated markers and many complete blocks. An absolute ceiling alone
 *   is runner-dependent, so the *scaling ratio* is asserted beside it: the
 *   defect is a quadrupling of cost per doubling of input.
 * - **D — end to end.** `containsSecret`, `detectMatches`, `redactText`, the
 *   store's string and byte paths, `createSafePreview`, and the real
 *   `core.compress()` guard from SEC #49/#50.
 *
 * Sources: `docs/development/tk07-security-audit.md` (H-4),
 * `docs/spec/mco-mvp-spec.md §6.6`, `§13` NF-12, Issues #49 and #50.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { hasUnterminatedPemPrivateKey } from '../packages/mco-core/src/redaction/pem-scanner.js';

import {
  DEFAULT_PATTERNS,
  PEM_PRIVATE_KEY_PATTERN,
  buildMarker,
  compilePattern,
  containsSecret,
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA,
  createMemoryBackend,
  createRedactedStore,
  createSafePreview,
  detectMatches,
  redactText,
  STORE_MODES,
  normalizeStoreId,
  JOURNAL_ID,
} from '@mco/core';

const PEM_ONLY = Object.freeze([PEM_PRIVATE_KEY_PATTERN]);
const MARKER = buildMarker('pem-private-key');

/**
 * The **shipped** expression, frozen as the behavioural reference.
 *
 * It is used only on bounded synthetic input: it is the thing whose span
 * semantics must be preserved, and it is quadratic without a terminator. No
 * production path may compile it.
 */
const REFERENCE_PEM = /-----BEGIN(?:[A-Z0-9 ]+)?PRIVATE KEY-----[\s\S]*?-----END(?:[A-Z0-9 ]+)?PRIVATE KEY-----/g;

/** Reference spans, computed exactly like `RegExp.prototype[Symbol.matchAll]`. */
function referenceSpans(text, regex = REFERENCE_PEM) {
  regex.lastIndex = 0;
  const spans = [];
  let match;
  while ((match = regex.exec(text)) !== null) {
    spans.push({ start: match.index, end: match.index + match[0].length });
    if (match[0].length === 0) regex.lastIndex += 1;
  }
  return spans;
}

/** Spans the production detector reports for the PEM rule alone. */
function detectedSpans(text) {
  return detectMatches(text, PEM_ONLY).map((match) => ({ start: match.start, end: match.end }));
}

/** Applies the documented marker replacement to a list of spans. */
function applySpans(text, spans, name = 'pem-private-key') {
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    out += text.slice(cursor, span.start) + buildMarker(name);
    cursor = span.end;
  }
  return out + text.slice(cursor);
}

/** Elapsed milliseconds for one synchronous call. */
function elapsed(fn) {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

/** Synthetic key material — not a key, not valid base64 of one. */
const BODY = 'MIIEowIBAAKCAQEAxGm7Z8u9bQ1syntheticMaterialNotAKey0123456789';

const block = (label = '', body = BODY) => [
  `-----BEGIN${label === '' ? '' : ` ${label}`} PRIVATE KEY-----`,
  body,
  `-----END${label === '' ? '' : ` ${label}`} PRIVATE KEY-----`,
].join('\n');

const TYPES = Object.freeze([
  '',
  'RSA',
  'EC',
  'OPENSSH',
  'ENCRYPTED',
  'DSA',
  'X',
]);

// ---------------------------------------------------------------------------
// A. Detection semantics
// ---------------------------------------------------------------------------

test('H-4/A: a complete block of every supported type is one span, whole block', () => {
  for (const type of TYPES) {
    const text = block(type);
    const spans = detectedSpans(text);
    assert.deepEqual(spans, referenceSpans(text), `${type || 'generic'}: span differs from the reference`);
    assert.equal(spans.length, 1, `${type || 'generic'}: expected exactly one span`);
    assert.equal(spans[0].start, 0);
    assert.equal(spans[0].end, text.length, `${type || 'generic'}: the block must be matched in full`);
    assert.equal(containsSecret(text), true, `${type || 'generic'}: not detected`);
  }
});

test('H-4/A: a block is redacted completely — no key material survives', () => {
  for (const type of TYPES) {
    const text = block(type);
    const result = redactText(text);
    assert.equal(result.redacted, true, type);
    assert.deepEqual(result.patternIds, ['pem-private-key'], type);
    assert.equal(result.text, MARKER, `${type || 'generic'}: the whole block must be replaced`);
    assert.equal(result.text.includes(BODY), false, `${type}: key body survived`);
    assert.equal(result.text.includes('PRIVATE KEY'), false, `${type}: envelope survived`);
  }
});

test('H-4/A: several complete blocks are found in order and all removed', () => {
  const text = [TYPES[1], TYPES[2], TYPES[3], TYPES[4]].map((type) => block(type)).join('\n\n');
  const spans = detectedSpans(text);
  assert.deepEqual(spans, referenceSpans(text), 'spans differ from the reference');
  assert.equal(spans.length, 4, 'one span per block');
  for (let index = 1; index < spans.length; index += 1) {
    assert.ok(spans[index].start >= spans[index - 1].end, 'spans must be disjoint and ascending');
  }
  const result = redactText(text);
  assert.equal(result.text, `${MARKER}\n\n${MARKER}\n\n${MARKER}\n\n${MARKER}`);
  assert.equal(result.redacted, true);
});

test('H-4/A: incomplete private-key BEGIN is protected but has no redaction span', () => {
  // The H-4 scanner continues to produce only complete PEM spans, exactly
  // like the historical reference; the separate security policy refuses an
  // unsafe partial key instead of letting it reach store or preview.
  for (const text of [
    '-----BEGIN PRIVATE KEY-----',
    `-----BEGIN RSA PRIVATE KEY-----\n${BODY}`,
    '-----BEGIN OPENSSH PRIVATE KEY-----',
  ]) {
    assert.equal(containsSecret(text), true, text.slice(0, 32));
    assert.equal(hasUnterminatedPemPrivateKey(text), true);
    assert.deepEqual(detectedSpans(text), [], 'no complete PEM span');
    const result = redactText(text);
    assert.equal(result.redacted, true);
    assert.equal(result.jsonValidity, 'refused');
    assert.equal(result.text, '', 'no partial key may reach a preview or store');
  }
});

test('H-4/A: an END before a BEGIN only terminates the later block', () => {
  const leading = `-----END RSA PRIVATE KEY-----\ntrailing prose\n`;
  const text = leading + block('RSA');
  const spans = detectedSpans(text);
  assert.deepEqual(spans, referenceSpans(text));
  assert.equal(spans.length, 1);
  assert.equal(spans[0].start, leading.length, 'the span starts at the real BEGIN');
  const result = redactText(text);
  assert.ok(result.text.startsWith(leading), 'text before the block survives byte-identically');
  assert.ok(!result.text.includes(BODY));
});

test('H-4/A: repeated unterminated BEGIN markers do not hide a later valid key', () => {
  // The exact case that made the tempting rewrite
  // (`(?:(?!-----BEGIN)[\s\S])*?`) return zero matches. The reference starts a
  // span at the **earliest** `BEGIN` that can reach an `END`, so the
  // unterminated markers in front lie *inside* the span and are removed with
  // it. Losing the block, or leaving the prefix behind as if it were harmless,
  // are both wrong; this pins the reference behaviour.
  const prefix = '-----BEGIN PRIVATE KEY-----\n'.repeat(64) + BODY + '\n';
  const text = prefix + block('EC');
  const spans = detectedSpans(text);
  assert.deepEqual(spans, referenceSpans(text), 'spans differ from the reference');
  assert.equal(spans.length, 1, 'the real block is still found');
  assert.equal(spans[0].start, 0, 'the span starts at the earliest BEGIN');
  assert.equal(spans[0].end, text.length);
  const result = redactText(text);
  assert.equal(result.text, MARKER, 'the whole span, key material included, is removed');
  assert.equal(result.text.includes(BODY), false, 'no key material survives');
});

test('H-4/A: mismatched BEGIN/END labels still match — no new precondition', () => {
  // The shipped pattern never required the two labels to agree. Adding that
  // requirement would be a detection *loss*, so it must not appear.
  const body = `${BODY}\nmixed-label-material`;
  const text = `-----BEGIN RSA PRIVATE KEY-----\n${body}\n-----END EC PRIVATE KEY-----`;
  assert.deepEqual(detectedSpans(text), referenceSpans(text));
  assert.equal(detectedSpans(text).length, 1);
  assert.equal(containsSecret(text), true);
  assert.equal(redactText(text).text, MARKER);
  assert.equal(redactText(text).text.includes('mixed-label-material'), false);
});

test('H-4/A: damaged or partial markers are neither matches nor disguises', () => {
  const damaged = [
    '-----BEGIN PRIVATE KEY----',
    '-----BEGIN PRIVATE KEY------',
    '----BEGIN PRIVATE KEY-----',
    '-----begin private key-----',
    '-----BEGIN private key-----',
    '-----BEGIN PRIVATE KEY-----X',
    '-----BEGIN RSA PRIVATE-----\nkey',
    '-----BEGINXPRIVATE KEY-----\nnot-a-marker\n-----ENDXPRIVATE KEY-----',
  ];
  for (const [index, text] of damaged.slice(0, 7).entries()) {
    assert.deepEqual(detectedSpans(text), [], JSON.stringify(text));
    // The lexical BEGIN is valid even if followed by additional characters:
    // a complete PEM span requires END, but an incomplete BEGIN is protected.
    const incomplete = index === 1 || index === 5;
    assert.equal(containsSecret(text), incomplete, JSON.stringify(text));
    assert.equal(hasUnterminatedPemPrivateKey(text), incomplete);
  }
  // `BEGINXPRIVATE KEY-----` is a *valid* marker for the shipped pattern: the
  // optional label is the single character `X`. Preserved on purpose.
  const withX = damaged[7];
  assert.deepEqual(detectedSpans(withX), referenceSpans(withX));
  assert.equal(detectedSpans(withX).length, 1);
});

test('H-4/A: a damaged marker does not swallow a valid block after it', () => {
  // The damaged marker is not a `BEGIN` for the reference either, so the span
  // starts at the earlier valid one. What must not happen is that the block is
  // missed entirely: the match still ends at the real `END`, and the text after
  // it survives byte-identically.
  const damaged = '-----BEGIN PRIVATE KEY------\n';
  const text = `-----BEGIN PRIVATE KEY-----\n${damaged}${block('OPENSSH')}\ntrailing`;
  const spans = detectedSpans(text);
  assert.deepEqual(spans, referenceSpans(text));
  assert.equal(spans.length, 1, 'the block is still found');
  assert.equal(spans[0].start, 0, 'the span starts at the earliest BEGIN');
  const result = redactText(text);
  assert.equal(result.text, `${MARKER}\ntrailing`, 'no key material survives, later text does');
  assert.equal(result.text.includes(BODY), false);
});

test('H-4/A: CRLF, LF, Unicode and surrounding text are handled exactly like the reference', () => {
  const surrounds = ['', 'prose before\n', '\u00e4\u00f6\u00fc \u2714 \ud83d\ude00 emoji before\n'];
  const eols = ['\n', '\r\n'];
  for (const before of surrounds) {
    for (const eol of eols) {
      const key = [`-----BEGIN RSA PRIVATE KEY-----`, BODY, '-----END RSA PRIVATE KEY-----'].join(eol);
      const after = '\nprose after \u2714';
      const text = before + key + after;
      const spans = detectedSpans(text);
      assert.deepEqual(spans, referenceSpans(text), `${eol === '\n' ? 'LF' : 'CRLF'} / ${before.length}`);
      assert.equal(spans.length, 1);
      assert.equal(spans[0].start, before.length);
      assert.equal(spans[0].end, before.length + key.length);
      const result = redactText(text);
      assert.equal(result.text, `${before}${MARKER}${after}`, 'surrounding text must survive byte-identically');
    }
  }
});

test('H-4/A: detection is stable across repeated runs (no lastIndex state)', () => {
  const text = `${block('RSA')}\n${block('EC')}\n-----BEGIN PRIVATE KEY-----\n${BODY}`;
  const first = detectedSpans(text);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.deepEqual(detectedSpans(text), first, `attempt ${attempt}`);
    assert.deepEqual(redactText(text).text, redactText(text).text, `attempt ${attempt}`);
  }
  // The exported constant is frozen data and carries no mutable match state.
  assert.equal(Object.isFrozen(PEM_PRIVATE_KEY_PATTERN), true);
});

test('H-4/A: a scanner-backed pattern is authoritative, not its regex source', () => {
  // Pins the design: a scanner-backed rule must not fall back to executing its
  // `pattern` string. A future refactor that drops the scanner and relies on
  // the (quadratic) source would fail here *and* in the differential suite.
  const text = block('RSA');
  assert.deepEqual(detectedSpans(text), [{ start: 0, end: text.length }]);
  const hijacked = [{ ...PEM_PRIVATE_KEY_PATTERN, pattern: '(?!x)x' }];
  assert.deepEqual(
    detectMatches(text, hijacked).map((match) => ({ start: match.start, end: match.end })),
    [{ start: 0, end: text.length }],
    'the scanner, not the replacement source, decides the span',
  );
  assert.equal(containsSecret(text, hijacked), true);
});

test('H-4/A: a scanner-backed rule with a capture group is unusable, not misapplied', () => {
  // A scanner yields whole spans. A definition that asks for a different capture
  // group contradicts its scanner; honouring either half would replace the wrong
  // bytes. Lenient mode skips it, strict mode refuses it.
  const contradictory = { ...PEM_PRIVATE_KEY_PATTERN, id: 'pem-group-2', name: 'pem-group-2', group: 2 };
  assert.deepEqual(detectMatches(block('RSA'), [contradictory]), []);
  assert.equal(containsSecret(block('RSA'), [contradictory]), false);
});

// ---------------------------------------------------------------------------
// B. Differential tests against the frozen reference
// ---------------------------------------------------------------------------

/** Deterministic PRNG (mulberry32), so the corpus is identical on every run. */
function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ATOMS = Object.freeze([
  '-----BEGIN PRIVATE KEY-----',
  '-----BEGIN RSA PRIVATE KEY-----',
  '-----BEGIN EC PRIVATE KEY-----',
  '-----BEGIN OPENSSH PRIVATE KEY-----',
  '-----END PRIVATE KEY-----',
  '-----END RSA PRIVATE KEY-----',
  '-----END EC PRIVATE KEY-----',
  '-----BEGIN',
  '-----END',
  '-----',
  'BEGIN',
  'PRIVATE KEY',
  'PRIVATE KEY-----',
  ' RSA ',
  'A',
  'a',
  ' ',
  '\n',
  '\r\n',
  BODY,
  '\u00e9',
  '\ud83d\ude00',
  '-----BEGIN RSA PRIVATE',
  '-----BEGIN PRIVATE KEY----',
  '-----END RSA PRIVATE KEY----',
  // Complete blocks as single atoms, so the corpus is not dominated by
  // documents that cannot match at all: span preservation, multi-block order
  // and the earliest-BEGIN rule all need real matches to be meaningful.
  block(''),
  block('RSA'),
  block('EC'),
  block('OPENSSH'),
]);

/** Builds one synthetic corpus of `rounds` documents with the given seed. */
function corpus(seed, rounds) {
  const random = mulberry32(seed);
  const documents = [];
  for (let round = 0; round < rounds; round += 1) {
    const count = 1 + Math.floor(random() * 12);
    let text = '';
    for (let atom = 0; atom < count; atom += 1) {
      text += ATOMS[Math.floor(random() * ATOMS.length)];
    }
    documents.push(text);
  }
  return documents;
}

test('H-4/B: spans, order and redaction match the frozen reference on a seeded corpus', () => {
  const documents = corpus(0x11c4, 3000);
  let withBlocks = 0;
  for (const text of documents) {
    const expected = referenceSpans(text);
    const actual = detectedSpans(text);
    assert.deepEqual(actual, expected, `span divergence on ${JSON.stringify(text)}`);
    if (expected.length > 0) withBlocks += 1;
    const unsafeIncomplete = hasUnterminatedPemPrivateKey(text);
    assert.equal(
      redactText(text, PEM_ONLY).text,
      unsafeIncomplete ? '' : applySpans(text, expected),
      `redaction divergence on ${JSON.stringify(text)}`,
    );
    assert.equal(containsSecret(text, PEM_ONLY),
      unsafeIncomplete || expected.length > 0, `containsSecret on ${JSON.stringify(text)}`);
  }
  // The corpus must actually exercise the interesting half, not mostly clean
  // text: a suite that never matches proves nothing about span preservation.
  assert.ok(withBlocks > 1500, `only ${withBlocks} of ${documents.length} documents contain a block`);
});

test('H-4/B: the same corpus yields one match per block and no overlapping spans', () => {
  for (const text of corpus(0x51c7, 1500)) {
    const spans = detectedSpans(text);
    assert.deepEqual(spans, referenceSpans(text));
    for (let index = 0; index < spans.length; index += 1) {
      assert.ok(spans[index].end > spans[index].start, 'a span is never empty');
      if (index > 0) {
        assert.ok(spans[index].start >= spans[index - 1].end, 'spans do not overlap');
      }
      assert.equal(
        text.slice(spans[index].start, spans[index].end).startsWith('-----BEGIN'),
        true,
        'a span starts at a BEGIN marker',
      );
      assert.equal(
        text.slice(spans[index].start, spans[index].end).endsWith('PRIVATE KEY-----'),
        true,
        'a span ends after an END marker',
      );
    }
  }
});

test('H-4/B: full-catalogue detection is unchanged for documents with complete blocks', () => {
  // The other rules in the catalogue must behave exactly as before; the PEM
  // scan is the only thing that changed, and its spans are identical.
  const random = mulberry32(0x49a1);
  for (let round = 0; round < 300; round += 1) {
    const type = TYPES[Math.floor(random() * TYPES.length)];
    const text = `log line ${round}\n${block(type)}\nx-api-key: syntheticvalue${round}abcdef\n`;
    const expected = referenceSpans(text);
    assert.deepEqual(detectedSpans(text), expected);
    const result = redactText(text);
    assert.equal(result.patternIds[0], 'pem-private-key', 'the PEM rule runs first in the catalogue');
    assert.ok(!result.text.includes(BODY), 'no key body survives');
  }
});

test('H-4/B: repeated execution is deterministic', () => {
  const documents = corpus(0x2f2f, 200);
  const first = documents.map((text) => detectedSpans(text));
  const second = documents.map((text) => detectedSpans(text));
  assert.deepEqual(second, first);
  const firstText = documents.map((text) => redactText(text).text);
  const secondText = documents.map((text) => redactText(text).text);
  assert.deepEqual(secondText, firstText);
});

// ---------------------------------------------------------------------------
// C. Performance
// ---------------------------------------------------------------------------

const KIB = 1024;
const BEGIN = '-----BEGIN PRIVATE KEY-----';
const markerRun = (length) => BEGIN.repeat(Math.ceil(length / BEGIN.length)).slice(0, length);
const manyBlocks = (length) => {
  const unit = `${block('RSA')}\n`;
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
};
/**
 * `BEGIN` plus a body and **no `END` anywhere** — the shape the audit
 * exploited. Every marker scans to end-of-text because no terminator exists,
 * so the shipped expression cost O(markers × rest-of-text).
 *
 * `markerRun` is the degenerate variant without a body. It is cheap for *both*
 * matchers (there is no label run to scan), so it pins an absolute ceiling but
 * cannot witness the quadratic term on its own. This distinction is why the
 * original defect needs `unterminatedBlocks`, not `markerRun`.
 */
const unterminatedBlocks = (length) => {
  const unit = `-----BEGIN RSA PRIVATE KEY-----\n${BODY}\n`;
  return unit.repeat(Math.ceil(length / unit.length)).slice(0, length);
};

/**
 * **Why the previous assertion flapped (root cause).**
 *
 * The old helper measured *one* call at 64 KiB, *one* at 1 MiB, and divided.
 * Both are single observations of a process the OS deschedules at will. On this
 * host (Node 24.18.0, Windows x64, 12 cores) the 1 MiB observation had a median
 * of 14 ms and a p99 of 48 ms over 300 samples; the 64 KiB denominator is about
 * 1 ms. One preemption in either sample moves the quotient by an order of
 * magnitude, so the 40× bound passed 296/300 and failed 4/300. GC was measured
 * and is *not* the source: no collection landed inside a sampling window —
 * the variance is pure scheduler variance.
 *
 * **What replaces it.**
 *
 * 1. *Several sizes, minimum of N rounds, interleaved.* Each per-size estimate
 *    is the fastest of `PROFILE_ROUNDS` samples taken round-robin across sizes:
 *    a stall inflates nothing, and drift cannot favour one size. The estimator
 *    is the least-squares slope of log(time) on log(size) — 1.0 for linear work,
 *    2.0 for quadratic work — which is independent of the host's absolute speed
 *    and of any constant offset.
 * 2. *Deterministic work budgets.* String operations are counted through
 *    instrumented `String.prototype` methods: no clock, exactly reproducible.
 *    This catches a JS-side quadratic scanner — a per-marker rescan shows up as
 *    a growing *count per character* — with no timing involved.
 * 3. *A structural invariant.* The PEM expression must never be *compiled* on a
 *    guard path. Counting `RegExp` constructions of that source catches a revert
 *    that drops the scanner and re-enables the expression.
 * 4. *The defect is reproduced, not assumed.* The mutation test restores the
 *    pre-fix expression and asserts the same gate still reports super-linear
 *    growth for it while reporting linear growth for the scanner.
 *
 * Calibration on this host, with 11 busy CPU hogs alongside on 12 cores to model
 * a loaded suite runner, on the unterminated-block shape at 64/128/256 KiB: the
 * scanner's exponent stayed in 0.69–1.19 and the pre-fix expression's in
 * 1.51–2.45, across 154 profiles each. The cut is at 1.35, which leaves margin
 * on both sides rather than a knife edge.
 */

/** Samples kept per size; the per-size estimate is their minimum. */
const PROFILE_ROUNDS = 5;
/** Largest log-log exponent still accepted as linear (see the calibration). */
const MAX_LINEAR_EXPONENT = 1.35;
/** Floor for the log transform, so a sub-microsecond sample stays finite. */
const LOG_FLOOR_MS = 1e-3;

/**
 * Fastest elapsed time per size, sampled round-robin.
 *
 * Every size is warmed once first: the *first* 1 MiB call costs ~16 ms against
 * ~11 ms steady on this host (first-touch page faults and JIT), and that bias
 * must not land on whichever size happens to be measured first.
 *
 * **Aborts as soon as a sample exceeds its budget.** A regression must be
 * *reported*, not waited out: with the pre-fix expression the larger sizes
 * take seconds to minutes, and a gate that hangs diagnoses nothing. The thrown
 * budget error carries the partial profile so the message still names the shape
 * that blew up.
 *
 * @param {{ rounds?: number, budgetMs?: number | number[] }} [options]
 * @returns {number[]} milliseconds, one per size
 */
function measureProfile(run, sizes, { rounds = PROFILE_ROUNDS, budgetMs = Infinity } = {}) {
  const budgetFor = (index) => (Array.isArray(budgetMs) ? budgetMs[index] : budgetMs);
  const best = sizes.map(() => Number.POSITIVE_INFINITY);
  const record = (index) => {
    const ms = elapsed(() => run(sizes[index]));
    best[index] = Math.min(best[index], ms);
    return ms;
  };
  for (let index = 0; index < sizes.length; index += 1) {
    if (record(index) >= budgetFor(index)) {
      throw new Error(`over budget during warm-up: ${describeProfile(sizes, best)}`);
    }
  }

  for (let round = 0; round < rounds; round += 1) {
    for (let index = 0; index < sizes.length; index += 1) {
      if (record(index) >= budgetFor(index)) {
        throw new Error(`over budget: ${describeProfile(sizes, best)}`);
      }
    }
  }
  return best;
}

/** Renders a size/time profile for an assertion message. */
function describeProfile(sizes, times) {
  return sizes
    .map((size, index) => `${size / KIB} KiB ${times[index] === Number.POSITIVE_INFINITY ? '-' : times[index].toFixed(2)} ms`)
    .join(', ');
}

/**
 * Least-squares slope of log(time) on log(size): the empirical exponent.
 *
 * @param {number[]} sizes
 * @param {number[]} times milliseconds
 * @returns {number} ~1 for linear work, ~2 for quadratic work
 */
function scalingExponent(sizes, times) {
  const xs = sizes.map((size) => Math.log(size));
  const ys = times.map((ms) => Math.log(Math.max(ms, LOG_FLOOR_MS)));
  const meanX = xs.reduce((sum, value) => sum + value, 0) / xs.length;
  const meanY = ys.reduce((sum, value) => sum + value, 0) / ys.length;
  let covariance = 0;
  let variance = 0;
  for (let index = 0; index < xs.length; index += 1) {
    covariance += (xs[index] - meanX) * (ys[index] - meanY);
    variance += (xs[index] - meanX) ** 2;
  }
  return covariance / variance;
}

/**
 * Asserts linear scaling: an exponent below `MAX_LINEAR_EXPONENT` at the
 * largest size *and* an absolute ceiling there.
 *
 * The exponent is the property that broke; the ceiling is a second, independent
 * signal so a path that is linear but ruinously slow still fails. The ceiling is
 * also the sampling budget: a regression that would exceed it aborts the profile
 * instead of running to completion, so the failure is reported in seconds.
 */
function assertLinear(label, run, { sizes, ceilingMs, rounds = PROFILE_ROUNDS }) {
  let times;
  try {
    times = measureProfile(run, sizes, { rounds, budgetMs: ceilingMs });
  } catch (error) {
    assert.fail(`${label}: ${error.message}`);
  }
  const largest = times[times.length - 1];
  const exponent = scalingExponent(sizes, times);
  const profile = describeProfile(sizes, times);
  assert.ok(
    largest < ceilingMs,
    `${label}: ${largest.toFixed(1)} ms at ${sizes[sizes.length - 1] / KIB} KiB exceeds ${ceilingMs} ms (${profile})`,
  );
  assert.ok(
    exponent < MAX_LINEAR_EXPONENT,
    `${label}: cost grows as n^${exponent.toFixed(2)} (${profile}); linear work stays below n^${MAX_LINEAR_EXPONENT}`,
  );
}

test('H-4/C: a run of unterminated markers is linear and cheap', () => {
  // 128 KiB → 2 MiB. The smallest sample is ~0.1 ms, so the exponent stays
  // meaningful rather than being dominated by timer resolution.
  assertLinear('unterminated BEGIN run', (length) => containsSecret(markerRun(length)), {
    sizes: [128 * KIB, 512 * KIB, 2048 * KIB],
    ceilingMs: 300,
  });
});

test('H-4/C: many complete blocks stay linear', () => {
  assertLinear('complete blocks', (length) => redactText(manyBlocks(length)).text.length, {
    sizes: [128 * KIB, 256 * KIB, 512 * KIB, 1024 * KIB],
    ceilingMs: 500,
  });
});

test('H-4/C: unterminated blocks stay linear in the scanner and the full pipeline', () => {
  // The shape the audit exploited, measured twice: the PEM rule alone (so a
  // regression is attributed to the scanner) and the complete redaction
  // pipeline (so a regression in span handling, sorting or replacement is
  // caught too).
  const sizes = [128 * KIB, 256 * KIB, 512 * KIB, 1024 * KIB];
  assertLinear(
    'unterminated blocks, PEM rule only',
    (length) => detectMatches(unterminatedBlocks(length), [PEM_PRIVATE_KEY_PATTERN]).length,
    { sizes, ceilingMs: 500 },
  );
  assertLinear(
    'unterminated blocks, full pipeline',
    (length) => redactText(unterminatedBlocks(length)).text.length,
    { sizes, ceilingMs: 500 },
  );
});

// ---------------------------------------------------------------------------
// C2. Deterministic budgets: no clock, no scheduler, no flake
// ---------------------------------------------------------------------------

/**
 * `String.prototype` methods counted by {@link countStringOps}.
 *
 * A JS-side scanner reads text through these, so the count is a deterministic
 * proxy for the work it does: exactly reproducible, no clock, no scheduler. It
 * measures **how many scanning steps** a path takes — not how many characters
 * each step touches. A per-marker rescan to end-of-text therefore shows up as a
 * growing count *per character* (87 → 698 ops/char for a hand-rolled quadratic
 * scanner), but a pathological single native call (`indexOf` over a huge tail)
 * is one operation.
 *
 * That blind spot is why the timing test above is kept beside this one: only
 * the clock sees native backtracking, and only the count is free of noise.
 */
const COUNTED_STRING_METHODS = Object.freeze([
  'charCodeAt', 'codePointAt', 'at',
  'indexOf', 'lastIndexOf', 'startsWith', 'endsWith', 'includes',
  'slice', 'substring', 'substr', 'split', 'concat',
  'replace', 'replaceAll', 'match', 'matchAll', 'search',
  'trim', 'trimStart', 'trimEnd', 'toLowerCase', 'toUpperCase', 'normalize',
]);

/**
 * Runs `fn` and returns how many counted string operations it performed.
 *
 * The prototypes are restored in a `finally`: a throw inside `fn` must never
 * leave a patched global behind for the rest of the process.
 *
 * @param {() => unknown} fn
 * @returns {number}
 */
function countStringOps(fn) {
  const saved = new Map();
  let ops = 0;
  for (const name of COUNTED_STRING_METHODS) {
    const original = String.prototype[name];
    if (typeof original !== 'function') continue;
    saved.set(name, original);
    Object.defineProperty(String.prototype, name, {
      configurable: true,
      writable: true,
      value: function counted(...args) {
        ops += 1;
        return original.apply(this, args);
      },
    });
  }
  try {
    fn();
  } finally {
    for (const [name, original] of saved) {
      Object.defineProperty(String.prototype, name, { configurable: true, writable: true, value: original });
    }
  }
  return ops;
}

test('H-4/C: the scanner does a bounded amount of work per input character', () => {
  // Deterministic: identical on every host, every run, every load level.
  //
  // Measured on this host for the shipped scanner: 0.323 ops/char for a
  // complete-block document, 0.000 for an unterminated one. A hand-rolled
  // quadratic scanner that rescans to end-of-text from every marker measured
  // 87.5 ops/char at 16 KiB and 697.6 at 128 KiB. The budget is orders of
  // magnitude above the shipped constant, so an ordinary refactor passes and a
  // per-marker rescan cannot.
  const OP_BUDGET_PER_CHAR = 8;
  for (const [name, make] of [
    ['complete blocks', manyBlocks],
    ['unterminated blocks', unterminatedBlocks],
    ['unterminated marker run', markerRun],
  ]) {
    const length = 256 * KIB;
    const text = make(length);
    detectMatches(text, DEFAULT_PATTERNS); // warm, outside the measurement
    const opsPerChar = countStringOps(() => redactText(text)) / length;
    assert.ok(
      opsPerChar < OP_BUDGET_PER_CHAR,
      `${name}: ${opsPerChar.toFixed(3)} string operations per character, budget ${OP_BUDGET_PER_CHAR}`,
    );
  }
});

test('H-4/C: the work budget does not grow with the input size', () => {
  // The invariant the timing test can only approximate, asserted exactly: a
  // 4× larger input must not cause more than ~4× the work. A quadratic scanner
  // grows by 16× per 4× input, so the cut sits at 8× — twice linear, half
  // quadratic — and a count has no noise to argue with.
  const GROWTH_PER_FOUR_TIMES = 8;
  const measure = (length) => {
    const text = unterminatedBlocks(length);
    detectMatches(text, DEFAULT_PATTERNS);
    return countStringOps(() => redactText(text));
  };
  const small = measure(32 * KIB);
  const large = measure(128 * KIB);
  assert.ok(
    large <= small * GROWTH_PER_FOUR_TIMES,
    `4× input performed ${small} → ${large} string operations (×${(large / Math.max(small, 1)).toFixed(1)}); `
      + `linear work grows ×4, the budget is ×${GROWTH_PER_FOUR_TIMES}`,
  );
});

/**
 * Counts how often a PEM expression source is **compiled** while `fn` runs.
 *
 * A guard-path revert would drop `PEM_PRIVATE_KEY_PATTERN.scanner` and let
 * `detectMatches` compile the shipped (quadratic) source again. That decision is
 * invisible in the output — the spans are identical — so it is asserted
 * structurally here instead.
 *
 * @param {() => unknown} fn
 * @returns {number}
 */
function countPemCompilations(fn) {
  const NativeRegExp = globalThis.RegExp;
  let compilations = 0;
  const counting = new Proxy(NativeRegExp, {
    construct(target, args, newTarget) {
      const source = args[0];
      const text = source instanceof NativeRegExp ? source.source : source;
      if (typeof text === 'string' && text.includes('-----BEGIN') && text.includes('PRIVATE KEY')) {
        compilations += 1;
      }
      return Reflect.construct(target, args, newTarget === counting ? target : newTarget);
    },
  });
  globalThis.RegExp = counting;
  try {
    fn();
  } finally {
    globalThis.RegExp = NativeRegExp;
  }
  return compilations;
}

test('H-4/C: no guard path compiles the PEM expression', () => {
  // The structural invariant behind H-4: the rule is executed by the scanner,
  // so its (quadratic) source must never become a compiled matcher. Checked for
  // every guard entry point and on the shape that used to be catastrophic.
  const text = unterminatedBlocks(64 * KIB);
  const calls = {
    detectMatches: () => detectMatches(text, DEFAULT_PATTERNS),
    detectMatchesPemOnly: () => detectMatches(text, [PEM_PRIVATE_KEY_PATTERN]),
    containsSecret: () => containsSecret(text),
    redactText: () => redactText(text),
  };
  for (const [name, call] of Object.entries(calls)) {
    assert.equal(countPemCompilations(call), 0, `${name} compiled the PEM expression`);
  }
  // Positive control: the counter does see a compilation when one happens, so a
  // zero above means "not compiled", never "not measured".
  assert.equal(
    countPemCompilations(() => compilePattern(PEM_PRIVATE_KEY_PATTERN)),
    1,
    'the compilation counter must observe an explicit compile',
  );
});

// ---------------------------------------------------------------------------
// C3. Mutation test: the gate still catches the pre-fix defect
// ---------------------------------------------------------------------------

/**
 * The **pre-H-4** rule, restored as a mutation: the shipped source with no
 * scanner. Semantics are identical to the fixed rule on terminated input — the
 * differential suite proves that — so only its cost distinguishes it.
 */
const LEGACY_PEM_PATTERN = Object.freeze({
  id: PEM_PRIVATE_KEY_PATTERN.id,
  name: PEM_PRIVATE_KEY_PATTERN.name,
  pattern: PEM_PRIVATE_KEY_PATTERN.pattern,
  flags: PEM_PRIVATE_KEY_PATTERN.flags,
  group: 0,
});

test('H-4/C: the linearity gate still detects the pre-fix quadratic expression', () => {
  // A performance gate that cannot fail on the defect it was written for is
  // worthless. This restores the shipped expression (without the scanner) and
  // requires the *same* estimator to report super-linear growth for it, while
  // the scanner stays linear on identical input.
  const legacy = Object.freeze([LEGACY_PEM_PATTERN]);
  const sizes = [64 * KIB, 128 * KIB, 256 * KIB];

  // The gate compares ALGORITHMIC search cost, not how fast a new input
  // string can be allocated. Allocating `unterminatedBlocks(length)` inside
  // each timed call made this near-boundary 1.35-exponent assertion sensitive
  // to GC and memory pressure in the aggregated verify runner (observed:
  // 750/750 npm test, then 749/750 verify at n^1.38 on Windows Node 24).
  // Prepare the identical immutable synthetic inputs before the timer, and
  // use extra inexpensive scanner rounds to reject scheduler outliers.
  // Do NOT relax MAX_LINEAR_EXPONENT, absolute budgets, legacy-mutant
  // rejection or the 3x speed separation.
  const inputs = new Map(sizes.map((size) => [size, unterminatedBlocks(size)]));
  const scannerTimes = measureProfile(
    (length) => detectMatches(inputs.get(length), [PEM_PRIVATE_KEY_PATTERN]).length,
    sizes,
    { rounds: 8, budgetMs: 2000 },
  );
  // The mutation is *expected* to be slow, so its budget only stops runaway
  // sampling: the pre-fix expression needs ~50 ms at 256 KiB on this host.
  const legacyTimes = measureProfile(
    (length) => detectMatches(inputs.get(length), legacy).length,
    sizes,
    { rounds: 2, budgetMs: 5000 },
  );
  const scannerExponent = scalingExponent(sizes, scannerTimes);
  const legacyExponent = scalingExponent(sizes, legacyTimes);

  assert.ok(
    scannerExponent < MAX_LINEAR_EXPONENT,
    `the scanner must read as linear, got n^${scannerExponent.toFixed(2)}`,
  );
  assert.ok(
    legacyExponent > MAX_LINEAR_EXPONENT,
    `the pre-fix expression must read as super-linear, got n^${legacyExponent.toFixed(2)}`,
  );
  // Calibrated gap: 0.18–1.19 (scanner) versus 0.86–2.60 (expression) over 805
  // profiles under load. The exponent alone already separates them; the cost
  // ratio is a second, size-independent witness.
  assert.ok(
    legacyTimes[legacyTimes.length - 1] > scannerTimes[scannerTimes.length - 1] * 3,
    `the pre-fix expression must be at least 3× slower at 256 KiB: `
      + `${scannerTimes[scannerTimes.length - 1].toFixed(2)} ms vs ${legacyTimes[legacyTimes.length - 1].toFixed(2)} ms`,
  );
});

test('H-4/C: 4 MiB of adversarial input completes in bounded time', () => {
  // An ascending ladder with a per-rung ceiling: the 256 KiB rung is reached
  // first, so the pre-fix expression (1.5 s there, hours at 4 MiB) fails this
  // test in about a second instead of stalling the suite.
  const rungs = [
    { size: 256 * KIB, ceilingMs: 500 },
    { size: 1 * KIB * KIB, ceilingMs: 1500 },
    { size: 4 * KIB * KIB, ceilingMs: 4000 },
  ];
  const shapes = {
    'unterminated BEGIN run': markerRun,
    'complete blocks': manyBlocks,
    'unterminated blocks': unterminatedBlocks,
    // The prefix is part of the requested size, not added to it — otherwise the
    // ladder compares different lengths against a size-based ceiling.
    'unterminated prefix + blocks': (size) => {
      const prefix = `${BEGIN.repeat(1024)}\n`;
      return prefix + manyBlocks(Math.max(size - prefix.length, 1));
    },
  };
  for (const [name, make] of Object.entries(shapes)) {
    const sizes = rungs.map((rung) => rung.size);
    const ceilings = rungs.map((rung) => rung.ceilingMs);
    const timeShape = (size) => {
      const text = make(size);
      if (text.length !== size) throw new Error(`${name}: ${size} requested, ${text.length} produced`);
      return elapsed(() => containsSecret(text));
    };
    let times;
    try {
      times = measureProfile(timeShape, sizes, { rounds: 2, budgetMs: ceilings });
    } catch (error) {
      assert.fail(`${name}: ${error.message}`);
    }
    for (let index = 0; index < rungs.length; index += 1) {
      assert.ok(
        times[index] < rungs[index].ceilingMs,
        `${name}: ${times[index].toFixed(1)} ms at ${sizes[index] / KIB} KiB exceeds ${rungs[index].ceilingMs} ms`,
      );
    }
  }
});

test('H-4/C: the guard path over the real core is bounded at 1 MiB', async () => {
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'analyze' },
  });
  const text = markerRun(1 * KIB * KIB);
  const start = process.hrtime.bigint();
  const result = await core.compress(text, { toolHint: 'bash' });
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.ok(ms < 1500, `compress() took ${ms.toFixed(1)} ms on 1 MiB of markers`);
  assert.equal(result.text, text, 'a clean bypass returns the input verbatim');
});

// ---------------------------------------------------------------------------
// D. End-to-end security
// ---------------------------------------------------------------------------

/** Content entries of a backend — the journal is bookkeeping, not content. */
async function contentEntries(backend) {
  return (await backend.list()).filter((entry) => normalizeStoreId(entry.id) !== JOURNAL_ID);
}

const META = Object.freeze({
  kind: 'tool-result',
  toolName: 'bash',
  sessionId: 'audit-h4',
  createdAt: '2026-11-13T00:00:00.000Z',
});

test('H-4/D: the store persists no key material, string and byte path', async () => {
  for (const kind of ['string', 'bytes']) {
    const backend = createMemoryBackend();
    const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
    const content = `build log before\n${block('RSA')}\nbuild log after\n`;
    const ref = await store.put(
      kind === 'string' ? content : new TextEncoder().encode(content),
      { ...META },
    );
    const [entry] = await contentEntries(backend);
    assert.ok(entry !== undefined, `${kind}: nothing was persisted`);
    const persisted = new TextDecoder().decode(entry.bytes);
    assert.equal(persisted.includes(BODY), false, `${kind}: key body persisted`);
    assert.equal(persisted.includes('PRIVATE KEY'), false, `${kind}: key envelope persisted`);
    assert.equal(Buffer.from(entry.bytes).includes(Buffer.from(BODY, 'utf8')), false, `${kind}: raw bytes`);
    assert.ok(persisted.includes(MARKER), `${kind}: the marker is persisted instead`);
    assert.ok(persisted.startsWith('build log before\n'), `${kind}: content before survives`);
    assert.ok(persisted.endsWith('\nbuild log after\n'), `${kind}: content after survives`);

    const restored = await store.get(ref);
    assert.equal(restored.ok, true);
    assert.equal(new TextDecoder().decode(restored.content), persisted);
  }
});

test('H-4/D: a safe preview never contains key material, even when truncated', () => {
  const key = block('OPENSSH');
  for (const maxLength of [20, 40, 200, 4000]) {
    const preview = createSafePreview(`tool output\n${key}\nmore output`, { maxLength });
    assert.equal(preview.preview.includes(BODY), false, `maxLength ${maxLength}`);
    assert.equal(preview.preview.includes('PRIVATE KEY'), false, `maxLength ${maxLength}`);
    assert.equal(preview.redacted, true);
    assert.equal(preview.patternIds.includes('pem-private-key'), true);
  }
  const bytes = createSafePreview(new TextEncoder().encode(`x\n${key}\n`), { maxLength: 60 });
  assert.equal(bytes.preview.includes(BODY), false);
  assert.equal(bytes.redacted, true);
});

test('H-4/D: the real core.compress() guard blocks a key and persists nothing', async () => {
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  let persistCalls = 0;
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply', minBytes: 16, minimumConfidence: 0.5 },
    persistence: {
      async persist({ text, sessionId, kind }) {
        persistCalls += 1;
        const ref = await store.put(text, { kind: kind ?? 'tool-result', sessionId });
        const restored = await store.get(ref);
        if (!restored.ok) return { ok: false };
        return { ok: true, ref, persistedText: new TextDecoder().decode(restored.content) };
      },
    },
  });

  const input = [
    '\u25B6 suite',
    '\u2714 test passed',
    block('RSA'),
    '\u2139 tests 1',
    '\u2139 pass 1',
  ].join('\n');
  const result = await core.compress(input, { sessionId: 'audit-h4-core', toolHint: 'bash' });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, input, 'the input is returned verbatim');
  assert.notEqual(result.reason, 'MCO_COMPRESS_UNCLASSIFIED', 'UNCLASSIFIED is not a safety verdict');
  assert.equal(persistCalls, 0, 'no persistence call on a detected key');
  assert.equal((await contentEntries(backend)).length, 0, 'nothing was written');
});

test('H-4/D: key material in a tool-result body never reaches a compressed output', async () => {
  // A body the log strategy would happily compress, with a key in it: the guard
  // runs before dispatch, so the key is neither persisted nor summarised. A
  // bypass returns the caller's own input (it is the value the caller already
  // holds — withholding it would be a second, invented contract); what must not
  // exist is a *compressed* artefact, a store entry, or a placeholder pointing
  // at one.
  const backend = createMemoryBackend();
  const store = createRedactedStore({ backend, mode: STORE_MODES.APPLY });
  const persistCalls = [];
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply', minBytes: 16, minimumConfidence: 0.5 },
    persistence: {
      async persist({ text, sessionId, kind }) {
        persistCalls.push(text);
        const ref = await store.put(text, { kind: kind ?? 'tool-result', sessionId });
        const restored = await store.get(ref);
        if (!restored.ok) return { ok: false };
        return { ok: true, ref, persistedText: new TextDecoder().decode(restored.content) };
      },
    },
  });

  const input = [
    '\u25B6 suite',
    ...Array.from({ length: 40 }, (_, index) => `\u2714 test-${index}`),
    block('EC'),
    '\u2139 tests 40',
    '\u2139 pass 40',
  ].join('\n');

  const result = await core.compress(input, { sessionId: 'audit-h4-leak', toolHint: 'bash' });
  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, input, 'a bypass returns the caller-supplied string, unmodified');
  assert.equal(result.storeRef, undefined, 'no store reference is published');
  assert.equal(result.strategyId, undefined, 'no strategy produced an artefact');
  assert.equal(persistCalls.length, 0, 'the key never reaches the persistence gate');
  assert.equal((await contentEntries(backend)).length, 0, 'nothing was persisted');
});

test('H-4/D: a long unterminated marker run is protected in bounded time', async () => {
  // Incomplete private-key markers still have no complete scanner span;
  // the independent policy detects them as protected without quadratic work.
  const text = `${markerRun(64 * KIB)}`;
  const start = process.hrtime.bigint();
  const protectedInput = containsSecret(text);
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.equal(protectedInput, true);
  assert.ok(ms < 500, `containsSecret took ${ms.toFixed(1)} ms on 64 KiB of markers`);
  assert.deepEqual(detectMatches(text, DEFAULT_PATTERNS), []);
  assert.equal(redactText(text).jsonValidity, 'refused');
});
