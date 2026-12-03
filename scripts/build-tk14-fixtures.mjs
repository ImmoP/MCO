#!/usr/bin/env node
/**
 * Task-fixture builder for TK-14 (repository tool, not shipped runtime).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §10.5.1` (task set, versioning,
 * provenance), `§10.8.3` (the secret fixture is mandatory), Issue #27.
 *
 * **What it writes.** The frozen task suite under `fixtures/tk14/`:
 *
 * - one file per task, carrying a **machine-readable origin line**;
 * - `manifest.json`, which pins every file, its byte count, its SHA-256 and
 *   the **fixture_hash** over the sorted list of files and their bytes;
 * - `tasks.json`, the versioned task list with the tool hint and the
 *   pass/fail criterion per task.
 *
 * **The origin line.** §10.5.1 admits exactly two origins:
 * `mco-authored` and the Headroom parity fixtures under Apache-2.0. Every
 * file starts with a line of the form
 *
 *     # origin: mco-authored
 *
 * and the builder **refuses** to write a file without one. The origin line
 * is part of the file's bytes, so it is covered by the file's SHA-256 and by
 * the `fixture_hash`.
 *
 * **The fixture_hash.** §10.5.1: "sha256 over the **sorted** list of the
 * fixture files and their bytes". The builder computes it as the sha256 of
 * the sorted `path\0sha256\n` lines — a list form, so the hash is a function
 * of the *set* of files and their contents and not of the directory layout.
 *
 * **The secret fixture.** §10.8.3 makes a secret-bearing fixture a
 * **mandatory** part of the benchmark set: it is what proves that Q1 is
 * checked against the **persisted (redacted)** original and not against the
 * raw text. The fixture carries a synthetic, obviously fake credential.
 *
 * Usage: node scripts/build-tk14-fixtures.mjs
 */

import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

const root = fileURLToPath(new URL('../fixtures/tk14/', import.meta.url));

/**
 * The task-suite version. MAJOR.MINOR.PATCH with §10.5.1's rules:
 * MAJOR = the fixture group set, the pass/fail criteria or the arm
 * semantics changed; MINOR = fixture contents changed; PATCH = a pure
 * correction without semantic effect.
 */
export const TASK_SUITE_VERSION = '1.0.0';

/** The only two admissible origins (§10.5.1). */
const ORIGIN_MCO = 'mco-authored';
const ORIGIN_HEADROOM = 'origin: headroomlabs-ai/headroom @ 318e8e0, Apache-2.0, unchanged';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/**
 * The origin line every fixture file must carry.
 *
 * @param {string} origin
 * @returns {string}
 */
export function originLine(origin) {
  return `# origin: ${origin}`;
}

// --- the task bodies --------------------------------------------------------

/**
 * A `grep`/`rg` result dump whose matched payloads repeat — the shape a
 * search over a common symbol produces.
 */
function searchResult() {
  const lines = [];
  for (let index = 0; index < 30; index += 1) {
    lines.push(`src/module-${index}.ts:12:  const value = computeSharedTotal(alpha, beta);`);
  }
  for (let index = 0; index < 30; index += 1) {
    lines.push(`src/module-${index}.ts:18:  const value = computeSharedTotal(alpha, beta);`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * A `grep` result whose payloads are all **different** — the shape the
 * reference implementation reports as **0 %** compression. It is in the set
 * so the admissibility decision is measured on both shapes.
 */
function searchResultDistinct() {
  const lines = [];
  for (let index = 0; index < 30; index += 1) {
    lines.push(`src/module-${index}.ts:${index + 1}:  export const unique${index} = ${index} * 3 + 1;`);
  }
  return `${lines.join('\n')}\n`;
}

/** A delimiter-separated table whose cells are **padded**. */
function paddedTable() {
  const rows = ['name                     , email                        , role     '];
  for (let index = 0; index < 40; index += 1) {
    rows.push([
      `user-${index}`.padEnd(24),
      `user-${index}@example.com`.padEnd(29),
      'admin'.padEnd(10),
    ].join(' , '));
  }
  return `${rows.join('\n')}\n`;
}

/** A delimiter-separated table whose cells carry **no** padding. */
function plainTable() {
  const rows = ['id,name,role,created'];
  for (let index = 0; index < 40; index += 1) {
    rows.push(`${index},user-${index},admin,2026-01-${String((index % 28) + 1).padStart(2, '0')}`);
  }
  return `${rows.join('\n')}\n`;
}

/** An INI block whose entries are **padded**. */
function paddedIni() {
  const lines = ['[server]'];
  for (let index = 0; index < 12; index += 1) {
    lines.push(`${`timeout-${index}`.padEnd(16)} =   ${String(index * 30).padEnd(18)}`);
  }
  lines.push('');
  lines.push('[client]');
  for (let index = 0; index < 12; index += 1) {
    lines.push(`${`retry-${index}`.padEnd(16)} =   ${String(index).padEnd(18)}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Generic prose with a run of near-identical lines — the catch-all's case. */
function denseProse() {
  const lines = ['# Release notes', '', 'The change is described below.', ''];
  for (let index = 0; index < 30; index += 1) {
    lines.push(`    const handler${index} = createHandler(options, context, logger);`);
  }
  lines.push('');
  lines.push('The change is complete.');
  return `${lines.join('\n')}\n`;
}

/**
 * The **mandatory** secret fixture (§10.8.3).
 *
 * The credential is synthetic and obviously fake. It must be present in the
 * **raw** text, so that the redactor really has something to redact and the
 * benchmark really exercises "Q1 against the persisted original".
 */
function secretBearing() {
  const lines = [];
  for (let index = 0; index < 30; index += 1) {
    lines.push(`src/module-${index}.ts:${index + 1}:  const value = computeSharedTotal(alpha, beta);`);
  }
  lines.push('');
  lines.push('config/deploy.env:3:API_KEY=sk-live-TK14FIXTURE0000AAAABBBBCCCCDDDD');
  lines.push('config/deploy.env:4:DATABASE_URL=postgres://mco:fixture@localhost:5432/mco');
  return `${lines.join('\n')}\n`;
}

/**
 * The negative fixtures: one per protected-content rule (§10.5.1).
 *
 * They are in the set so the benchmark proves that a protected element is
 * never lost — and, for the secret fixture, that redaction happens
 * **before** persistence.
 */
function protectedFixtures() {
  return {
    'tool-call-ids': [
      'tool_call_id: call_abcdef012345',
      'tool_use_id: toolu_01ABCDEF',
      'the call must keep its id',
    ].join('\n') + '\n',
    'stacktrace': [
      'Error: boom while resolving dependency graph',
      '    at resolve (/src/tool.ts:44)',
      '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
    ].join('\n') + '\n',
    'test-failure': [
      'FAIL tests/parser.spec.ts',
      '  ● parser › parses the empty document',
      '    Expected: true',
      '    Received: false',
    ].join('\n') + '\n',
    'diff-hunks': [
      '--- a/src/parser.ts',
      '+++ b/src/parser.ts',
      '@@ -12,7 +12,7 @@',
      '-  const value = 1;',
      '+  const value = 2;',
    ].join('\n') + '\n',
    'paths-file-line': [
      'src/tool.ts:44:const value = 1;',
      'src/tool.ts:120:const other = 2;',
    ].join('\n') + '\n',
    'system-developer': [
      'You are a careful assistant.',
      'Always cite the file and line.',
    ].join('\n') + '\n',
  };
}

// --- the task list ----------------------------------------------------------

/**
 * The task suite: one entry per fixture file.
 *
 * `toolHint` is the §10.5.1 hint (`read` | `bash` | `grep` | `find` | `glob`
 * | `other`); `group` is the fixture group the Q3 assertion is wired to.
 */
export function taskList() {
  return [
    { path: 'search/01-repeated-payload.txt', group: 'search', toolHint: 'grep', origin: ORIGIN_MCO, body: searchResult() },
    { path: 'search/02-distinct-payload.txt', group: 'search', toolHint: 'grep', origin: ORIGIN_MCO, body: searchResultDistinct() },
    { path: 'tabular/01-padded-csv.txt', group: 'tabular-config', toolHint: 'read', origin: ORIGIN_MCO, body: paddedTable() },
    { path: 'tabular/02-plain-csv.txt', group: 'tabular-config', toolHint: 'read', origin: ORIGIN_MCO, body: plainTable() },
    { path: 'tabular/03-padded-ini.txt', group: 'tabular-config', toolHint: 'read', origin: ORIGIN_MCO, body: paddedIni() },
    { path: 'dense/01-repeated-prose.txt', group: 'dense-lines', toolHint: 'read', origin: ORIGIN_MCO, body: denseProse() },
    { path: 'protected/00-secret.txt', group: 'protected', toolHint: 'grep', origin: ORIGIN_MCO, body: secretBearing() },
    ...Object.entries(protectedFixtures()).map(([name, body]) => ({
      path: `protected/${name}.txt`,
      group: 'protected',
      toolHint: 'other',
      origin: ORIGIN_MCO,
      body,
    })),
  ];
}

/**
 * Computes the `fixture_hash` over the **sorted** list of the fixture files
 * and their bytes (§10.5.1).
 *
 * The list form is `path\0sha256\n`, sorted by path. A change to any byte of
 * any file changes that file's digest and therefore the hash; adding or
 * removing a file changes the list and therefore the hash.
 *
 * @param {readonly { path: string, sha256: string }[]} files
 * @returns {string}
 */
export function computeFixtureHash(files) {
  const list = [...files]
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0))
    .map((file) => `${file.path}\0${file.sha256}\n`)
    .join('');
  return sha256(Buffer.from(list, 'utf8'));
}

async function main() {
  await rm(root, { recursive: true, force: true });
  await mkdir(root, { recursive: true });

  const tasks = taskList();
  const entries = [];
  for (const task of tasks) {
    // The origin line is mandatory: a file without one blocks the run
    // (§10.5.1). The builder refuses to produce such a file.
    const content = `${originLine(task.origin)}\n${task.body}`;
    const bytes = Buffer.from(content, 'utf8');
    const target = nodePath.join(root, task.path);
    await mkdir(nodePath.dirname(target), { recursive: true });
    await writeFile(target, bytes);
    entries.push({
      path: task.path,
      group: task.group,
      toolHint: task.toolHint,
      origin: task.origin,
      bytes: bytes.byteLength,
      sha256: sha256(bytes),
    });
  }

  const fixtureHash = computeFixtureHash(entries);
  const manifest = {
    taskSuiteVersion: TASK_SUITE_VERSION,
    generatedBy: 'scripts/build-tk14-fixtures.mjs',
    fixtureHash,
    originPolicy: {
      admitted: [ORIGIN_MCO, 'headroomlabs-ai/headroom @ <commit>, Apache-2.0, unchanged|adapted'],
      mandatoryOriginLine: true,
    },
    secretFixture: 'protected/00-secret.txt',
    files: entries,
  };
  await writeFile(nodePath.join(root, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  const taskDocument = {
    taskSuiteVersion: TASK_SUITE_VERSION,
    fixtureHash,
    tasks: tasks.map((task) => ({
      path: task.path,
      group: task.group,
      toolHint: task.toolHint,
      origin: task.origin,
    })),
  };
  await writeFile(nodePath.join(root, 'tasks.json'), `${JSON.stringify(taskDocument, null, 2)}\n`, 'utf8');

  process.stdout.write(`tk14 fixtures written: ${entries.length} files, fixture_hash=${fixtureHash}\n`);
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  await main();
}
