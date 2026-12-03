import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogBuildStrategy } from '../packages/mco-core/src/compression/strategies/log-build.js';

test('real failing Node.js Spec output retains diagnostic evidence', () => {
  const dir = mkdtempSync(join(tmpdir(), 'mco-spec-failure-'));
  const file = join(dir, 'failure.test.mjs');

  try {
    const source = [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      ...Array.from({ length: 120 }, (_, i) =>
        `test('passing-${i}', () => assert.equal(4, 4));`
      ),
      "test('BROKEN_DIAGNOSTIC_SENTINEL', () => {",
      "  assert.equal(4, 5, 'MCO_INTENTIONAL_FAILURE');",
      "});"
    ].join('\n');

    writeFileSync(file, source, 'utf8');

    // Allow a fresh, independent Node.js test-runner process.
    const childEnv = { ...process.env };
    delete childEnv.NODE_TEST_CONTEXT;
    childEnv.FORCE_COLOR = '0';

    const run = spawnSync(
      process.execPath,
      ['--test', '--test-reporter=spec', file],
      { encoding: 'utf8', maxBuffer: 10 * 1024 * 1024, env: childEnv }
    );

    if (run.error) throw run.error;
    assert.equal(run.status, 1);

    const original = (run.stdout ?? '') + (run.stderr ?? '');
    const strategy = createLogBuildStrategy();

    assert.equal(strategy.detect(original), 0.85);

    const result = strategy.compress({
      text: original,
      byteLength: Buffer.byteLength(original),
      storeRefToken: '[mco-ref:test-only]',
      storeRef: {}
    });

    assert.equal(result.kind, 'ok');

    for (const required of [
      'BROKEN_DIAGNOSTIC_SENTINEL',
      'MCO_INTENTIONAL_FAILURE',
      'AssertionError',
      '\u2139 fail 1'
    ]) {
      assert.ok(result.text.includes(required), `Missing diagnostic: ${required}`);
    }

    const frames = original.split(/\r?\n/).filter(
      line => /^\s*at \S/.test(line)
    );

    assert.ok(frames.length > 0);
    for (const frame of frames) {
      assert.ok(result.text.includes(frame), 'Stack frame lost');
    }

    assert.ok(
      Buffer.byteLength(result.text) < Buffer.byteLength(original),
      'No compression achieved'
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
