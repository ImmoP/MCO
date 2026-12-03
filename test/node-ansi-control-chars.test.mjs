import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA
} from '@mco/core';

import { ansiSgrView } from '../packages/mco-core/src/compression/ansi-sgr.js';

const forbidden = [
  0x00, 0x07, 0x08, 0x0b, 0x0c, 0x0e, 0x1a,
  0x1b, 0x1f, 0x7f, 0x80, 0x85, 0x9b, 0x9d, 0x9f
];

test('unknown C0/C1 controls are refused; standard SGR stays valid', () => {
  const valid = 'hello\x1b[32m world\x1b[0m\tok\n';
  assert.equal(ansiSgrView(valid), 'hello world\tok\n');

  for (const code of forbidden) {
    const input = 'Bea' + String.fromCharCode(code) + 'rer';
    assert.equal(
      ansiSgrView(input),
      null,
      'Control character accepted: ' + code.toString(16)
    );
  }
});

test('unknown terminal controls bypass before storage', async () => {
  let writes = 0;

  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
    persistence: {
      async persist() {
        writes++;
        throw new Error('Storage must not be reached');
      }
    }
  });

  for (const code of forbidden) {
    const input = [
      '\u25B6 example suite',
      '\u2714 passing test',
      'Bea' + String.fromCharCode(code) +
        'rer ABCDEFGHIJKLMNOPQRSTUVWXYZ123456',
      '\u2139 tests 1',
      '\u2139 pass 1'
    ].join('\n');

    const result = await core.compress(input, {
      sessionId: 'control-char-test',
      toolHint: 'bash'
    });

    assert.equal(result.status, 'original');
    assert.equal(result.reason, 'MCO_COMPRESS_PROTECTED');
    assert.equal(result.text, input);
    assert.equal(writes, 0);
  }
});
