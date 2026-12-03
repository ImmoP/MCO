import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  gateProtected,
  gateBehaviour,
  protectedLinesOf,
  runFixture
} from '../scripts/bench-tk07.mjs';

import { ansiSgrView } from '../packages/mco-core/src/compression/ansi-sgr.js';
import { createLogBuildStrategy } from '../packages/mco-core/src/compression/strategies/log-build.js';

test('Q1 and Q3 reject a missing ANSI-colored failure', () => {
  const failure = '\x1b[31mFAIL critical-test\x1b[0m';
  const original = failure + '\n';
  const output = '[mco-omitted: 1 lines: passing-tests]\n';

  assert.deepEqual(protectedLinesOf(original), [failure]);
  assert.equal(gateProtected(original, output, 'compressed').pass, false);
  assert.equal(gateBehaviour('log-build', original, output, 'compressed').pass, false);
});

test('Q1 rejects ANSI-obfuscated secrets in an output', () => {
  const output = 'Bea\x1b[32mrer ABCDEFGHIJKLMNOPQRSTUVWXYZ123456';
  const result = gateProtected(
    'ordinary persisted text',
    output,
    'compressed'
  );

  assert.equal(result.pass, false);
  assert.equal(result.code, 'SECRET_IN_OUTPUT');
});

test('real colored Node.js failure survives full core and store restore', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'mco-ansi-e2e-'));

  try {
    const testFile = join(dir, 'generated.test.mjs');
    const logFile = 'failing-ansi.log';

    const source = [
      "import test from 'node:test';",
      "import assert from 'node:assert/strict';",
      ...Array.from(
        { length: 120 },
        (_, i) => "test('passing-" + i + "', () => assert.equal(4, 4));"
      ),
      "test('BROKEN_DIAGNOSTIC_SENTINEL', () => {",
      "  assert.equal(4, 5, 'MCO_INTENTIONAL_FAILURE');",
      "});"
    ].join('\n');

    writeFileSync(testFile, source, 'utf8');

    const env = { ...process.env, FORCE_COLOR: '1' };
    delete env.NODE_TEST_CONTEXT;
    delete env.NO_COLOR;
    delete env.NODE_DISABLE_COLORS;

    const execution = spawnSync(
      process.execPath,
      ['--test', '--test-reporter=spec', testFile],
      { env, encoding: 'utf8', maxBuffer: 10 * 1024 * 1024 }
    );

    if (execution.error) throw execution.error;
    assert.equal(execution.status, 1);

    const original = (execution.stdout ?? '') + (execution.stderr ?? '');
    assert.ok(original.includes('\x1b['), 'Expected ANSI-colored output');

    writeFileSync(join(dir, logFile), original, 'utf8');

    // The benchmark uses the real core and redacted store.
    // No tokenizer is needed for these functional assertions.
    const result = await runFixture(
      { path: logFile, group: 'log-build', toolHint: 'bash' },
      { available: false },
      { root: dir }
    );

    assert.equal(result.status, 'compressed');
    assert.equal(result.qualityPass, true);
    assert.equal(result.quality.Q1.pass, true);
    assert.equal(result.quality.Q2.pass, true);
    assert.equal(result.quality.Q3.pass, true);
    assert.ok(result.deltaBytes > 0);

    // Independent byte-exact diagnostic check on the strategy output.
    const strategy = createLogBuildStrategy();
    assert.equal(strategy.detect(original), 0.85);

    const candidate = strategy.compress({
      text: original,
      byteLength: Buffer.byteLength(original),
      storeRefToken: '[mco-ref:test-only]',
      storeRef: {}
    });

    assert.equal(candidate.kind, 'ok');

    const diagnostics = original.split(/\r?\n/).filter(line => {
      const view = ansiSgrView(line);
      return view !== null && (
        /^\s+at\s+\S/.test(view) ||
        view.includes('AssertionError') ||
        view.includes('MCO_INTENTIONAL_FAILURE') ||
        view.includes('BROKEN_DIAGNOSTIC_SENTINEL') ||
        view.includes('\u2716') ||
        view.includes('\u2139 fail 1')
      );
    });

    assert.ok(diagnostics.length > 0);

    for (const line of diagnostics) {
      assert.ok(
        candidate.text.includes(line),
        'Original diagnostic line was not retained byte-exactly'
      );
    }

    const view = ansiSgrView(candidate.text);
    assert.ok(view !== null);

    for (const marker of [
      'BROKEN_DIAGNOSTIC_SENTINEL',
      'MCO_INTENTIONAL_FAILURE',
      'AssertionError',
      '\u2139 fail 1'
    ]) {
      assert.ok(view.includes(marker));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
