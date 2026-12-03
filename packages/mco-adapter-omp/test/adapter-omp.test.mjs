import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const manifest = JSON.parse(await readFile(nodePath.join(packageRoot, 'package.json'), 'utf8'));

test('@mco/adapter-omp: ESM entry loads and exposes no product surface yet', async () => {
  const namespace = await import('@mco/adapter-omp');
  assert.deepEqual(Object.keys(namespace), [], 'TK-01 must not ship an adapter surface');
});

test('@mco/adapter-omp: require entry resolves through the `require` condition', () => {
  const namespace = require('@mco/adapter-omp');
  assert.equal(typeof namespace, 'object');
  assert.deepEqual(Object.keys(namespace), []);
});

test('@mco/adapter-omp: manifest dual-publishes and declares every workspace package it imports', () => {
  assert.equal(manifest.name, '@mco/adapter-omp');
  assert.equal(manifest.type, 'module');
  const root = manifest.exports['.'];
  assert.equal(root.import, './src/index.js');
  assert.equal(root.require, './src/index.cjs');
  // `@mco/config` was missing while `tk16-tool-call-optimizer.js` already
  // imported it: a declared-vs-imported gap that made the module unloadable
  // outside the repo. The set is pinned so the next undeclared import fails
  // here rather than at a user's extension discovery.
  assert.deepEqual(Object.keys(manifest.dependencies).sort(), ['@mco/config', '@mco/core']);
});
