import test from 'node:test';
import assert from 'node:assert/strict';
import { createLogBuildStrategy } from '../packages/mco-core/src/compression/strategies/log-build.js';

const strategy = createLogBuildStrategy();

const passingLines = Array.from(
  { length: 120 },
  (_, i) => `  ✔ test ${i + 1} (1ms)`
);

const specLog = [
  '▶ example suite',
  ...passingLines,
  'ℹ tests 120',
  'ℹ pass 120',
  'ℹ fail 0'
].join('\n') + '\n';

test('Node.js Spec is recognized without an npm banner', () => {
  assert.equal(strategy.detect(specLog), 0.85);
});

test('one isolated signal family does not classify arbitrary text', () => {
  assert.equal(strategy.detect('✔ an isolated success\n'), 0);
  assert.equal(strategy.detect('Ordinary prose without test output\n'), 0);
});

test('Node.js Spec can be compressed without losing diagnostics', () => {
  const failure = '  ✖ important test failed';
  const error = '    AssertionError: unexpected result';
  const frame = '      at test (src/example.test.mjs:44:2)';

  const input = [
    '▶ example suite',
    ...passingLines,
    failure,
    error,
    frame,
    'ℹ tests 121',
    'ℹ pass 120',
    'ℹ fail 1'
  ].join('\n') + '\n';

  assert.equal(strategy.detect(input), 0.85);

  const result = strategy.compress({
    text: input,
    byteLength: Buffer.byteLength(input),
    storeRefToken: '[mco-ref:test-only]',
    storeRef: {}
  });

  assert.equal(result.kind, 'ok');
  assert.ok(result.text.includes(failure));
  assert.ok(result.text.includes(error));
  assert.ok(result.text.includes(frame));
  assert.ok(result.text.includes('ℹ fail 1'));
  assert.ok(result.text.includes('[mco-omitted:'));
  assert.ok(Buffer.byteLength(result.text) < Buffer.byteLength(input));
});

test('indented prose with an isolated checkmark is not a Spec log', () => {
  const input = [
    '    ordinary explanatory text',
    '    tests 120 is a text example',
    '  \u2714 an isolated success symbol'
  ].join('\n');

  assert.equal(strategy.detect(input), 0);
});

test('JSON, diffs and prose are not misclassified', () => {
  assert.equal(strategy.detect('{"tests":120,"pass":120}'), 0);
  assert.equal(strategy.detect('diff --git a/x b/x\n+new text'), 0);
  assert.equal(strategy.detect('A normal paragraph.\nAnother sentence.'), 0);
});
