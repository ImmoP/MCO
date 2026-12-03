import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createLogBuildStrategy
} from '../packages/mco-core/src/compression/strategies/log-build.js';

import {
  lineVerdict,
  routineClassOf
} from '../packages/mco-core/src/compression/strategies/line-rules.js';

const strategy = createLogBuildStrategy();

const color = (code, text) =>
  `\x1b[${code}m${text}\x1b[0m`;

test('ANSI-colored Node.js Spec output is recognized', () => {
  const input = [
    color(34, '\u25B6 example suite'),
    ...Array.from(
      { length: 120 },
      (_, i) => color(32, `\u2714 passing-${i}`)
    ),
    color(36, '\u2139 tests 120'),
    color(36, '\u2139 pass 120'),
    color(36, '\u2139 fail 0')
  ].join('\n') + '\n';

  assert.equal(strategy.detect(input), 0.85);
});

test('ANSI colors cannot conceal a protected failure', () => {
  const coloredFailure = color(31, 'FAIL');
  const verdict = lineVerdict(coloredFailure);

  assert.equal(verdict.protected, true);
  assert.ok(verdict.rules.includes('test-failure'));
});

test('ANSI-colored success lines are classified as routine', () => {
  const raw = color(32, '\u2714 passing-test (2ms)');

  assert.equal(
    routineClassOf(raw),
    'passing-tests'
  );
});