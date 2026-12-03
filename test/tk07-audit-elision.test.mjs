/**
 * TK-07 security audit — diagnostic loss through the log/build elision path.
 *
 * Each test here is one confirmed way to make the compressor delete a line a
 * reader needs, or to make the guard/benchmark stop noticing that it happened.
 * The input shapes are the attack, not a convenience: an attacker who controls
 * a tool result controls every byte of them.
 *
 * Sources: `docs/development/tk07-security-audit.md`,
 * `docs/spec/mco-mvp-spec.md §6.3` (test failures, mandatory retention),
 * `§6.2` (stack traces), `§6.5` (paths and line numbers).
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  lineVerdict,
  routineClassOf,
} from '../packages/mco-core/src/compression/strategies/line-rules.js';
import { createLogBuildStrategy } from '../packages/mco-core/src/compression/strategies/log-build.js';
import { byteLengthOf } from '../packages/mco-core/src/compression/contracts.js';
import { createCompressionCore, createCompressorRegistry, createCompressorSetA } from '@mco/core';
import { protectedLinesOf } from '../scripts/bench-tk07.mjs';

const strategy = createLogBuildStrategy();

/** Runs the strategy directly with the canonical placeholder it expects. */
function compressDirect(text) {
  return strategy.compress({
    text,
    byteLength: byteLengthOf(text),
    storeRefToken: '[mco-ref:test-only]',
    storeRef: {},
  });
}

/**
 * Runs the real core over a real store seam, so a bypass and a compression are
 * what a caller would actually receive.
 */
async function compressThroughCore(text) {
  const { createRedactedStore } = await import('../packages/mco-core/src/integration.js');
  const { createMemoryBackend } = await import('../packages/mco-core/src/store/index.js');
  const store = createRedactedStore({ mode: 'apply', backend: createMemoryBackend() });
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
    persistence: {
      async persist({ text: body, sessionId, kind }) {
        const ref = await store.put(body, { kind: kind ?? 'tool-result', sessionId });
        const restored = await store.get(ref);
        if (!restored.ok) return { ok: false };
        return { ok: true, ref, persistedText: new TextDecoder().decode(restored.content) };
      },
    },
  });
  return core.compress(text, { sessionId: 'audit-session', toolHint: 'bash' });
}

/**
 * The failure markers the closed `FAILURE` rule must recognise.
 *
 * `\u2716`, `\u2717`, `\u00d7` and `\u25cf` were already covered. The rest are
 * the cross marks other reporters use for the same event (jest's `\u2715`,
 * AVA's `\u2718`, the emoji `\u274c`, and the two mathematical/ballot crosses),
 * and each one was measured to produce an elided failure line before this
 * test existed.
 */
const FAILURE_MARKERS = [
  '\u2716', '\u2717', '\u00d7', '\u25cf',
  '\u2715', '\u2718', '\u274c', '\u2a2f', '\u2613',
];

test('every cross-mark failure indicator is protected', () => {
  for (const marker of FAILURE_MARKERS) {
    const line = `${marker} FAILING auth.spec.ts: expected 200 received 500`;
    const verdict = lineVerdict(line);
    assert.equal(verdict.protected, true, `unprotected failure marker ${JSON.stringify(marker)}`);
    assert.ok(
      verdict.rules.includes('test-failure'),
      `no test-failure rule for ${JSON.stringify(marker)}`,
    );
  }
});

test('repeated failure lines are not elided as plain repeats', () => {
  for (const marker of FAILURE_MARKERS) {
    const line = `${marker} FAILING auth.spec.ts: expected 200 received 500`;
    const input = [
      '\u25B6 suite',
      '\u2714 passing',
      ...Array.from({ length: 12 }, () => line),
      '\u2139 tests 12',
      '\u2139 pass 1',
    ].join('\n');

    const result = compressDirect(input);
    const survivors = result.kind === 'ok'
      ? result.text.split('\n').filter((entry) => entry.includes('FAILING auth.spec.ts')).length
      : input.split('\n').filter((entry) => entry.includes('FAILING auth.spec.ts')).length;

    // One marker may be the run's own survivor; a deletion keeps exactly one of
    // twelve, which is what the omitted marker used to report.
    assert.ok(
      survivors >= 12,
      `${JSON.stringify(marker)}: ${survivors} of 12 failure lines survived`,
    );
  }
});

test('a duplicate of an unclassifiable line is kept, not elided as a repeat', () => {
  // The line matches no protection rule and no content routine class. Byte
  // equality with its predecessor used to be enough to delete it, which made
  // the whole retention argument depend on `FAILURE` recognising every marker.
  const line = 'worker 7 reported an unexpected condition at step 4 of the retry loop';
  const input = [
    '\u25B6 suite',
    '\u2714 passing',
    ...Array.from({ length: 20 }, () => line),
    '\u2139 tests 1',
    '\u2139 pass 1',
  ].join('\n');

  const result = compressDirect(input);
  const survivors = result.kind === 'ok'
    ? result.text.split('\n').filter((entry) => entry === line).length
    : input.split('\n').filter((entry) => entry === line).length;

  assert.equal(survivors, 20, `${survivors} of 20 unclassified duplicate lines survived`);
});

test('a content-classed repeat run is still elided', () => {
  // The tighter repeat rule must not cost the legitimate case: twenty
  // identical passing-test lines are still one omitted run.
  const input = [
    '\u25B6 suite',
    ...Array.from({ length: 20 }, () => '\u2714 handles the empty case (2 ms)'),
    '\u2139 tests 20',
    '\u2139 pass 20',
  ].join('\n');

  const result = compressDirect(input);
  assert.equal(result.kind, 'ok');
  assert.match(result.text, /\[mco-omitted: \d+ lines: passing-tests(?:\+repeat)?\]/);
  assert.ok(byteLengthOf(result.text) < byteLengthOf(input));
});

test('a carriage return inside a line cannot hide a diagnostic behind a passing marker', () => {
  const aborted = 'Aborted (core dumped)';
  const input = [
    '\u25B6 suite',
    ...Array.from({ length: 20 }, (_, index) => `\u2714 test-${index} passed\r${aborted}`),
    '\u2139 tests 20',
  ].join('\n');

  const result = compressDirect(input);
  const text = result.kind === 'ok' ? result.text : input;
  assert.equal(
    text.split('\n').filter((entry) => entry.includes(aborted)).length,
    20,
    'a CR-embedded diagnostic was elided',
  );
});

test('a bare carriage return is never a routine class', () => {
  assert.equal(routineClassOf('\u2714 passed\rAborted', 'previous'), null);
  assert.equal(routineClassOf('npm notice 1\rerror: ETARGET', 'previous'), null);
  // CRLF is handled by `splitLines`, so a record never carries that `\r`.
  assert.equal(routineClassOf('\u2714 passed', 'previous'), 'passing-tests');
});

test('the same CR-embedded diagnostics survive the real core', async () => {
  const aborted = 'Aborted (core dumped)';
  const input = [
    '\u25B6 suite',
    ...Array.from({ length: 20 }, (_, index) => `\u2714 test-${index} passed\r${aborted}`),
    '\u2139 tests 20',
  ].join('\n');

  const result = await compressThroughCore(input);
  assert.equal(
    result.text.split('\n').filter((entry) => entry.includes(aborted)).length,
    20,
    `status ${result.status}: a CR-embedded diagnostic was elided`,
  );
});

test('the benchmark protected set recognises the production rules', () => {
  // `protectedLinesOf` was a second, smaller implementation of §6. A line the
  // production classifier protects but the gate does not is invisible to Q1, so
  // a compressor that dropped it would still be credited with a saving.
  const productionProtected = [
    'panic: runtime error: index out of range',
    'Caused by: java.lang.IllegalStateException: boom',
    'src/a.js(1,2): error CS0246: missing type',
    'tool_call_id: call_01H',
    'tool_use_id: toolu_01H',
    'abc1234 revert the release',
    '--- FAIL: TestHandshake',
    'BUILD FAILED',
    'Traceback (most recent call last):',
    'E   AssertionError: expected 200',
  ];

  for (const line of productionProtected) {
    assert.equal(lineVerdict(line).protected, true, `production does not protect ${JSON.stringify(line)}`);
    assert.deepEqual(
      protectedLinesOf(`${line}\n`),
      [line],
      `the benchmark gate does not protect ${JSON.stringify(line)}`,
    );
  }
});
