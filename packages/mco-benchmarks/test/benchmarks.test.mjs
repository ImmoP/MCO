import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(nodePath.join(packageRoot, 'package.json'), 'utf8'));

test('@mco/benchmarks: module loads and exposes no product surface yet', async () => {
  const namespace = await import('@mco/benchmarks');
  assert.deepEqual(Object.keys(namespace), [], 'TK-01 must not ship a benchmark API surface');
});

test('@mco/benchmarks: format contract is ESM-only', () => {
  assert.equal(manifest.name, '@mco/benchmarks');
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.exports['.'], './src/index.js');
  assert.equal(manifest.main, undefined, 'ESM-only: no CommonJS entry point');
  assert.equal(manifest.engines, undefined, 'no engines field outside the host packages');
});
