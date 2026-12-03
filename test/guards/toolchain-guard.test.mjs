import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

import {
  checkSource,
  collectSourceFiles,
  loadBaseline,
  normalizeSpecifier,
  parseAllows,
  tokenize
} from '../../tools/guards/toolchain.mjs';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const baseline = await loadBaseline(repoRoot);

/** Runs the guard over a synthetic file and returns reported members. */
function violationsFor(source) {
  return checkSource({ file: 'synthetic.mjs', source, baseline }).map(
    (violation) => `${violation.member}@${violation.line}`
  );
}

test('toolchain guard: the committed baseline describes the Node 22 floor', () => {
  assert.equal(baseline.floor.line, '22');
  assert.match(baseline.floor.version, /^v22\./);
  assert.deepEqual(baseline.comparisonVersions, ['v24.22.2', 'v26.13.0']);

  // Spot checks that anchor the baseline to observable platform facts.
  assert.ok(baseline.modules.fs.includes('glob'), 'fs.glob exists on Node 22');
  assert.ok(!baseline.modules.sqlite, 'node:sqlite must not be a floor module');
  assert.ok(baseline.aboveFloor.specifiers.includes('sqlite'));
  assert.ok(baseline.aboveFloor.members.util.includes('styleText') === false);
  assert.ok(baseline.aboveFloor.members.crypto.includes('randomUUIDv7'));
});

test('toolchain guard: rejects a specifier that does not exist on Node 22', () => {
  const violations = violationsFor("import { DatabaseSync } from 'node:sqlite';\n");
  assert.ok(violations.includes('sqlite@1'), `expected sqlite, got ${violations.join(', ')}`);
});

test('toolchain guard: rejects named imports of an added member', () => {
  const violations = violationsFor("import { mkdtempDisposable } from 'node:fs/promises';\n");
  assert.ok(violations.includes('mkdtempDisposable@1'), violations.join(', '));
});

test('toolchain guard: rejects member access through a namespace import', () => {
  const source = [
    "import * as fsp from 'node:fs/promises';",
    "const handle = await fsp.mkdtempDisposable('/tmp');"
  ].join('\n');
  assert.ok(violationsFor(source).includes('mkdtempDisposable@2'));
});

test('toolchain guard: rejects member access through the default import', () => {
  const source = ["import crypto from 'node:crypto';", "const id = crypto.randomUUIDv7();"].join('\n');
  assert.ok(violationsFor(source).includes('randomUUIDv7@2'));
});

test('toolchain guard: resolves `import { promises as fsp }` to the promises surface', () => {
  const source = [
    "import { promises as fsp } from 'node:fs';",
    "await fsp.mkdtempDisposable('/tmp');"
  ].join('\n');
  assert.ok(violationsFor(source).includes('mkdtempDisposable@2'), 'alias must be resolved');
});

test('toolchain guard: rejects destructured require of an added member', () => {
  const source = [
    "const { randomUUIDv7 } = require('node:crypto');",
    'const id = randomUUIDv7();'
  ].join('\n');
  assert.ok(violationsFor(source).includes('randomUUIDv7@1'));
});

test('toolchain guard: rejects globals and statics added after Node 22', () => {
  const source = ['const p = Promise.try(() => 1);', "const r = RegExp.escape('a.b');", "const b = Uint8Array.fromBase64('AA==');"].join('\n');
  const violations = violationsFor(source);
  assert.ok(violations.includes('Promise.try@1'), violations.join(', '));
  assert.ok(violations.includes('RegExp.escape@2'), violations.join(', '));
  assert.ok(violations.includes('Uint8Array.fromBase64@3'), violations.join(', '));
});

test('toolchain guard: rejects process APIs added after Node 22', () => {
  const violations = violationsFor('process.addUncaughtExceptionCaptureCallback(() => {});\n');
  assert.ok(violations.includes('process.addUncaughtExceptionCaptureCallback@1'), violations.join(', '));
});

test('toolchain guard: ignores comments and string literals', () => {
  const source = [
    '// fs.openAsBlobSync is documented here, not called',
    '/* Promise.try is Node 24+ */',
    'const note = "fsp.mkdtempDisposable and RegExp.escape";',
    'const tpl = `Uint8Array.fromBase64 ${1 + 1}`;'
  ].join('\n');
  assert.deepEqual(violationsFor(source), []);
});

test('toolchain guard: still sees code inside a template substitution', () => {
  const source = 'const value = `${Promise.try(() => 1)}`;\n';
  assert.ok(violationsFor(source).includes('Promise.try@1'), 'substitutions are code');
});

test('toolchain guard: accepts floor-compatible code', () => {
  const source = [
    "import { readFile } from 'node:fs/promises';",
    "import nodePath from 'node:path';",
    "const text = await readFile(nodePath.join(process.cwd(), 'x'), 'utf8');",
    'const id = crypto.randomUUID?.() ?? 1;',
    'setTimeout(() => {}, 0);'
  ].join('\n');
  assert.deepEqual(violationsFor(source), []);
});

test('toolchain guard: honours a line-scoped exemption directive', () => {
  const source = [
    "import * as fsp from 'node:fs/promises';",
    '// toolchain-guard-allow: mkdtempDisposable — capability probe for Node 24 hosts',
    "const probe = typeof fsp.mkdtempDisposable === 'function';",
    "const used = await fsp.mkdtempDisposable('/tmp');"
  ].join('\n');
  const violations = violationsFor(source);
  assert.deepEqual(
    violations,
    ['mkdtempDisposable@4'],
    'the directive covers its own line and the next one, not the whole file'
  );
});

test('toolchain guard: an exemption without a reason is not honoured', () => {
  const source = [
    "import * as fsp from 'node:fs/promises';",
    '// toolchain-guard-allow:',
    'await fsp.mkdtempDisposable("/tmp");'
  ].join('\n');
  assert.ok(violationsFor(source).includes('mkdtempDisposable@3'));
});

test('toolchain guard: parseAllows records directive members by line', () => {
  const allows = parseAllows('// toolchain-guard-allow: a, b — because\n');
  assert.deepEqual([...allows.keys()].sort(), ['a', 'b']);
  assert.deepEqual([...allows.get('a')], [1]);
});

test('toolchain guard: normalizeSpecifier strips the node: prefix only', () => {
  assert.equal(normalizeSpecifier('node:fs'), 'fs');
  assert.equal(normalizeSpecifier('fs'), 'fs');
  assert.equal(normalizeSpecifier('node:fs/promises'), 'fs/promises');
});

test('toolchain guard: tokenizer separates code, comments and strings', () => {
  const source = "a('x'); // comment\nb(`y${c}`); /* block */";
  const tokens = tokenize(source);
  assert.equal(tokens.comments.length, 2);
  assert.ok(tokens.strings.length >= 3);
});

test('toolchain guard: the repository itself is clean', async () => {
  const files = [];
  for (const directory of ['packages', 'tools', 'scripts']) {
    files.push(...(await collectSourceFiles(nodePath.join(repoRoot, directory))));
  }
  assert.ok(files.length > 0, 'guard must find source files to scan');

  const violations = [];
  for (const file of files) {
    const source = await readFile(file, 'utf8');
    for (const violation of checkSource({ file, source, baseline })) {
      violations.push(`${nodePath.relative(repoRoot, file)}:${violation.line} ${violation.member}`);
    }
  }
  assert.deepEqual(violations, [], 'first-party source must stay on the Node 22 floor');
});
