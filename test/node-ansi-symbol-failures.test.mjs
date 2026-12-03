import test from 'node:test';
import assert from 'node:assert/strict';

import { lineVerdict } from '../packages/mco-core/src/compression/strategies/line-rules.js';
import { protectedLinesOf, gateBehaviour } from '../scripts/bench-tk07.mjs';

test('plain and ANSI-colored symbolic failures remain protected', () => {
  const markers = ['\u2716', '\u2717', '\u00d7', '\u25cf'];

  for (const marker of markers) {
    const base = marker + ' case-123';
    const lines = [
      base,
      '  ' + base,
      '\x1b[31m' + base + '\x1b[0m',
      '\x1b[31m  ' + base + '\x1b[0m'
    ];

    for (const line of lines) {
      const verdict = lineVerdict(line);

      assert.equal(verdict.protected, true, 'Unprotected symbolic failure');
      assert.ok(verdict.rules.includes('test-failure'));

      assert.deepEqual(protectedLinesOf(line + '\n'), [line]);

      const q3 = gateBehaviour(
        'log-build',
        line + '\n',
        '[mco-omitted: 1 lines: passing-tests]\n',
        'compressed'
      );

      assert.equal(q3.pass, false, 'Q3 missed a deleted failure');
    }
  }
});
