/**
 * TK-07 security audit — super-linear matching on adversarial input.
 *
 * Sources: `docs/development/tk07-security-audit.md`,
 * `docs/spec/mco-mvp-spec.md §6.5` (paths and line numbers), `§13` NF-9.
 *
 * **Why a wall-clock bound and not a scaling ratio.** The defect is a
 * backtracking blow-up: `PATH_WITH_LINE` was unanchored and its own character
 * class contained `.`, so one `.test()` on a long single line retried the
 * whole match at every offset (measured: 335 ms at 20 000 characters,
 * 6 684 ms at 80 000 — quadratic). A ratio assertion between two small inputs
 * is noise-dominated; an absolute bound on an input the strategy legitimately
 * accepts (80 000 characters is far below `MAX_STRATEGY_INPUT`) is the
 * property that matters, and the margin against the fixed implementation is
 * four orders of magnitude.
 *
 * **The bound is a ceiling, not a measurement claim.** A machine that cannot
 * run 80 000 characters of line classification in 500 ms has a different
 * problem; the fixed code needs ~1 ms here.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  lineVerdict,
  routineClassOf,
  annotateRecords,
} from '../packages/mco-core/src/compression/strategies/line-rules.js';
import { ansiSgrView } from '../packages/mco-core/src/compression/ansi-sgr.js';
import { createCompressionCore, createCompressorRegistry, createCompressorSetA } from '@mco/core';

/** Elapsed milliseconds for one synchronous call. */
function elapsed(fn) {
  const start = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - start) / 1e6;
}

/** A shape that reaches every unanchored matcher in `lineVerdict`. */
const ADVERSARIAL_LONG_LINE = 'a.'.repeat(40_000); // 80 000 characters, no `:`
const ADVERSARIAL_WORD = 'a'.repeat(80_000);

test('lineVerdict stays linear on a long single line without a file:line', () => {
  for (const line of [ADVERSARIAL_LONG_LINE, ADVERSARIAL_WORD]) {
    // Warm up once so the bound measures the matcher, not first-call JIT.
    lineVerdict(line);
    const ms = elapsed(() => lineVerdict(line));
    assert.ok(ms < 500, `lineVerdict took ${ms.toFixed(1)} ms on ${line.length} chars`);
  }
});

test('routineClassOf and annotateRecords stay linear on the same line', () => {
  routineClassOf(ADVERSARIAL_LONG_LINE, 'previous');
  const msClass = elapsed(() => routineClassOf(ADVERSARIAL_LONG_LINE, 'previous'));
  assert.ok(msClass < 500, `routineClassOf took ${msClass.toFixed(1)} ms`);

  const records = Object.freeze([
    Object.freeze({ text: '\u2713 pass', eol: '\n' }),
    Object.freeze({ text: '  at fn (a.js:1:1)', eol: '\n' }),
    Object.freeze({ text: ADVERSARIAL_LONG_LINE, eol: '\n' }),
    Object.freeze({ text: '\u2139 tests 1', eol: '' }),
  ]);
  annotateRecords(records);
  const msAnnotate = elapsed(() => annotateRecords(records));
  assert.ok(msAnnotate < 500, `annotateRecords took ${msAnnotate.toFixed(1)} ms`);
});

test('the guard and dispatch path stay linear on one long line', async () => {
  const input = [
    '\u25B6 suite',
    '\u2714 passing test',
    ADVERSARIAL_LONG_LINE,
    '\u2139 tests 1',
    '\u2139 pass 1',
  ].join('\n');

  const seen = [];
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'analyze' },
    onDiagnostic: (diagnostic) => seen.push(diagnostic.code),
  });

  const ms = await (async () => {
    const start = process.hrtime.bigint();
    const result = await core.compress(input, { toolHint: 'bash' });
    assert.equal(result.status, 'original');
    return Number(process.hrtime.bigint() - start) / 1e6;
  })();

  assert.ok(ms < 2000, `compress() took ${ms.toFixed(1)} ms on ${input.length} chars`);
});

test('a long line is still recognised as protected when it carries a file:line', () => {
  const line = 'a'.repeat(70_000) + ' src/app.ts:12:5';
  const ms = elapsed(() => lineVerdict(line));
  assert.ok(ms < 500, `lineVerdict took ${ms.toFixed(1)} ms on a protected long line`);
  assert.deepEqual(lineVerdict(line).rules, ['paths.file-line']);
});

test('path detection is unchanged at word boundaries', () => {
  // The boundary assertion must not lose a reference that starts after
  // whitespace, punctuation, a quote or the start of the string. A stack frame
  // legitimately carries both rules, so the assertion is membership, not
  // equality.
  for (const line of [
    'src/app.ts:3:5',
    '  at fn (src/app.ts:3:5)',
    '"C:\\src\\app.ts:4:2"',
    'x=lib/a.b.c:1',
    'see [a.ts:1]',
    './main.js:1:1',
  ]) {
    assert.ok(
      lineVerdict(line).rules.includes('paths.file-line'),
      `${line}: no paths.file-line rule`,
    );
  }
  assert.deepEqual(lineVerdict('ab:1').rules, []);
  assert.deepEqual(lineVerdict('.ts:1').rules, []);
});

test('the classification view strips complete SGR and refuses a truncated one', () => {
  assert.equal(ansiSgrView('\x1b[31mred\x1b[0m'), 'red');
  // A complete sequence at end-of-line is ordinary output, not damage.
  assert.equal(ansiSgrView('a\x1b[31m'), 'a');
  // A truncated sequence is not an SGR sequence: it leaves a bare ESC, which
  // the view refuses.
  assert.equal(ansiSgrView('a\x1b[31'), null);
});
