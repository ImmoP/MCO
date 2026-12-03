#!/usr/bin/env node
/**
 * TK-14 / R3 — the **two reproducible tasks** of the offline acceptance.
 *
 * ## Why these two tasks exist
 *
 * The live runs of the 15.11.2026 failed for a reason which is now
 * **named**: the `add100.ts` listing is a task whose payload the agent
 * must **change byte by byte**. A lossy summary can never satisfy it, so
 * the agent read the original again and again — and the run measured the
 * detour, not the compression.
 *
 * The two tasks below are the opposite of that one, and each of them
 * isolates exactly one property:
 *
 * | task | what the agent needs | what it proves |
 * | --- | --- | --- |
 * | **compression effectiveness** | the **information** of a large tool result | the compressed result is **sufficient** |
 * | **restore regression** | the **exact bytes** of a stored original | the original is retrievable, **byte for byte** |
 *
 * ## What makes them realistic
 *
 * Both tasks are the shape a real coding agent meets: a **test log** which
 * repeats itself (task 1) and a **generated file** whose bytes must be
 * reproduced exactly (task 2). Neither is a synthetic listing whose
 * content the agent has to rewrite.
 *
 * ## The rule this file never breaks
 *
 * **No new compression strategy.** The tasks are built for the compressors
 * which already exist: the dense-line summary and the tabular summary. A
 * task which needed a compressor that does not exist would be a demand
 * for a new strategy, and a strategy without a measurement is a guess.
 *
 * The files are written with the **exact** bytes the acceptance expects,
 * and their hashes are recorded in the manifest: the acceptance compares
 * the restored bytes against the file, not against a recollection.
 */

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'fixtures/tk14-r3');

/**
 * The **task 1 payload**: a test log in which the noise repeats itself.
 *
 * A real test run prints the same **passing** case many times — once per
 * shard, per worker, per retry — and prints the **failing** case a few
 * times. The information the agent needs is the set of distinct failures
 * and their locations; the repetition of the passing cases is noise.
 *
 * The shape matters for the compression, not for the fiction:
 *
 * - the **passing** lines are the routine class the log summary elides;
 * - the **failing** lines are protected and therefore **retained** — the
 *   failure locations and messages survive the compression, which is
 *   exactly what the task asks the agent to find;
 * - the payload is larger than the adapter's minimum (1024 characters).
 *
 * @returns {string}
 */

/** The suites of the run. Their names make the passing lines realistic. */
const SUITES = ['tokenizer', 'lexer', 'evaluator', 'scopes', 'printer', 'reader'];

export function buildTestLog() {
  const failures = [
    {
      file: 'src/parser/tokenizer.ts',
      line: 148,
      error: 'TypeError: cannot read properties of undefined (reading "length")',
    },
    {
      file: 'src/parser/lexer.ts',
      line: 92,
      error: 'AssertionError: expected "if" to be "else"',
    },
    {
      file: 'src/runtime/evaluator.ts',
      line: 311,
      error: 'RangeError: Maximum call stack size exceeded',
    },
    {
      file: 'src/runtime/scopes.ts',
      line: 57,
      error: 'ReferenceError: scopeToken is not defined',
    },
  ];
  const lines = [];
  lines.push('FAIL  test/parser/tokenizer.test.ts');
  lines.push('  ● tokenizer › keeps the comment attached to the token');
  lines.push('');
  // The **shape** of a real shard log: the failing cases come with their
  // indented body, and the passing cases stand at the top level.
  //
  // The indentation is not decoration — it is what ends a **failure
  // region**. A failing case opens one, and every indented line after it
  // belongs to that case; the first top-level line closes it again. That
  // is why the passing cases below carry no indentation: a real reporter
  // prints them that way, and a summary may only elide them once they are
  // outside a failure region.
  for (let shard = 1; shard <= 6; shard += 1) {
    for (const failure of failures) {
      lines.push(`  ● ${failure.file} › shard ${shard}`);
      lines.push('');
      lines.push(`    expect ( received ).toBe ( expected )`);
      lines.push('');
      lines.push(`    - Expected  - 1`);
      lines.push(`    + Received  + 1`);
      lines.push('');
      lines.push(`      at Object.<anonymous> (${failure.file}:${failure.line}:19)`);
      lines.push('');
      lines.push(`    ${failure.error}`);
      lines.push('');
    }
    for (const suite of SUITES) {
      for (let caseIndex = 0; caseIndex < 18; caseIndex += 1) {
        lines.push(`✓ ${suite} › shard ${shard} › case ${caseIndex} keeps its state`);
      }
    }
  }
  lines.push('Test Suites: 1 failed, 12 passed, 13 total');
  lines.push('Tests:       25 failed, 118 passed, 143 total');
  lines.push('Snapshots:   0 total');
  lines.push('Time:        18.442 s');
  lines.push('');
  return lines.join('\n');
}

/**
 * The **task 2 payload**: a generated file whose exact bytes matter.
 *
 * A generated artefact — a lockfile, a snapshot, a checksum manifest — is
 * not something an agent retypes. It is something it copies byte for
 * byte, and a lossy summary is useless for it.
 *
 * The payload is a **manifest of hashes**, one per line, and it is large
 * enough that the dense-line summary compresses it. The lines are
 * **distinct**, so the summary cannot help: the agent needs every one of
 * them.
 *
 * @returns {string}
 */
export function buildByteManifest() {
  const lines = [];
  lines.push('# generated asset manifest — do not edit by hand');
  for (let index = 0; index < 44; index += 1) {
    const digest = createHash('sha256')
      .update(`asset-${index}-payload`)
      .digest('hex');
    const name = `assets/chunk-${String(index).padStart(3, '0')}.bin`;
    lines.push(`${digest}  ${name}  ${4096 + (index % 17) * 512}`);
  }
  lines.push('# end of manifest');
  return `${lines.join('\n')}\n`;
}

/**
 * The **task 1 quality check**.
 *
 * The check is **independent of the model's prose**: it asks whether the
 * information the task needs is present in what the agent was given, and
 * it reads the **bytes** — never a sentence the model wrote.
 *
 * The check has three parts, and every one of them is decided from the
 * payload the agent received:
 *
 * 1. the **failure locations** are present (file and line);
 * 2. the **failure messages** are present;
 * 3. the payload is **smaller** than the original — otherwise nothing was
 *    compressed and the check proves nothing.
 *
 * @param {string} received what the agent was given
 * @param {string} original the original tool result
 * @returns {{ status: 'sufficient'|'insufficient'|'not_compressed', reason: string }}
 */
export function checkCompressionSufficiency(received, original) {
  if (typeof received !== 'string' || received.length === 0) {
    return { status: 'insufficient', reason: 'the agent received nothing' };
  }
  // The **summary marker** is the proof that the result was compressed at
  // all. The check names the marker of the strategy which fits this
  // payload — the log summary — and not a generic one.
  if (!received.includes('[mco-log-summary:v1')) {
    return { status: 'not_compressed', reason: 'the result was not compressed' };
  }
  if (Buffer.byteLength(received) >= Buffer.byteLength(original)) {
    return { status: 'not_compressed', reason: 'the compressed result is not smaller than the original' };
  }
  const locations = [
    'src/parser/tokenizer.ts:148',
    'src/parser/lexer.ts:92',
    'src/runtime/evaluator.ts:311',
    'src/runtime/scopes.ts:57',
  ];
  const missing = locations.filter((location) => !received.includes(location));
  if (missing.length > 0) {
    return {
      status: 'insufficient',
      reason: `the compressed result does not name ${missing.length} failure location(s)`,
    };
  }
  const messages = [
    'cannot read properties of undefined',
    'expected "if" to be "else"',
    'Maximum call stack size exceeded',
    'scopeToken is not defined',
  ];
  const absent = messages.filter((message) => !received.includes(message));
  if (absent.length > 0) {
    return {
      status: 'insufficient',
      reason: `the compressed result does not carry ${absent.length} failure message(s)`,
    };
  }
  return { status: 'sufficient', reason: 'the compressed result carries every failure location and message' };
}


/**
 * Writes the two task payloads and their manifest.
 *
 * @returns {Promise<object>} the manifest
 */
export async function buildTasks() {
  await mkdir(OUT_DIR, { recursive: true });
  const testLog = buildTestLog();
  const manifest = buildByteManifest();
  const files = [
    { path: 'task1-test-log.txt', content: testLog, task: 'compression-effectiveness' },
    { path: 'task2-byte-manifest.txt', content: manifest, task: 'restore-regression' },
  ];
  const entries = [];
  for (const file of files) {
    const bytes = Buffer.from(file.content, 'utf8');
    await writeFile(path.join(OUT_DIR, file.path), bytes);
    entries.push({
      path: file.path,
      task: file.task,
      bytes: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  const doc = {
    taskSuiteVersion: '1.0.0',
    generatedBy: 'scripts/build-tk14-r3-tasks.mjs',
    note: 'two synthetic but realistic tasks: one whose information must survive the compression, one whose bytes must survive the restore',
    files: entries,
  };
  await writeFile(path.join(OUT_DIR, 'manifest.json'), `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
  return doc;
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const doc = await buildTasks();
  process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
}
