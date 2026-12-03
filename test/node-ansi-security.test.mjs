import test from 'node:test';
import assert from 'node:assert/strict';

import {
  containsSecret,
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA
} from '@mco/core';

import { ansiSgrView } from '../packages/mco-core/src/compression/ansi-sgr.js';

function createProbe() {
  let writes = 0;
  const core = createCompressionCore({
    registry: createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
    persistence: {
      async persist() {
        writes++;
        throw new Error('Persistence must not be reached');
      }
    }
  });
  return { core, writes: () => writes };
}

test('SGR-obfuscated secret bypasses before persistence', async () => {
  const secret = 'Bea\x1b[32mrer ABCDEFGHIJKLMNOPQRSTUVWXYZ123456';
  const input = [
    '\u25B6 test suite',
    '\u2714 passing test',
    secret,
    '\u2139 tests 1',
    '\u2139 pass 1'
  ].join('\n');

  assert.equal(containsSecret(input), false);
  assert.equal(containsSecret(ansiSgrView(input)), true);

  const probe = createProbe();
  const result = await probe.core.compress(input, {
    sessionId: 'ansi-secret-test',
    toolHint: 'bash'
  });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_SECRET');
  assert.equal(result.text, input);
  assert.equal(probe.writes(), 0);
});

test('unknown ANSI control sequence bypasses before persistence', async () => {
  const input = [
    '\u25B6 test suite',
    '\u2714 passing test',
    '\x1b[2J',
    '\u2139 tests 1',
    '\u2139 pass 1'
  ].join('\n');

  const probe = createProbe();
  const result = await probe.core.compress(input, {
    sessionId: 'ansi-unknown-test',
    toolHint: 'bash'
  });

  assert.equal(result.status, 'original');
  assert.equal(result.reason, 'MCO_COMPRESS_PROTECTED');
  assert.equal(probe.writes(), 0);
});
