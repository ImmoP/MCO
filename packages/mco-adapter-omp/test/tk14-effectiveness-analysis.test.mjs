/**
 * TK-14 / R2 — the **compression effectiveness** of the first live run.
 *
 * The analysis is offline and reproducible: it reads the run's **own**
 * session transcript (a fixture of the real run) and the run's own
 * original, and it counts what happened. It never estimates, and it
 * never reclassifies the run's end-to-end result.
 *
 * What these tests prove:
 *
 * 1. The transcript really is the run's: six restore calls, all with the
 *    same **bare** reference, all refused.
 * 2. The accesses are classified into the three kinds the task asks for:
 *    a **repeat** of the same original, a **legitimate restore** and a
 *    **new** file operation.
 * 3. The compression is marked as **not used** — and the end-to-end
 *    metric is reported **next to** it, never instead of it.
 * 4. The offline A/B weighs the candidate presentation against the
 *    current one, and it reports the model as a **model**.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import {
  analyse,
  bypassAnalysis,
  candidatePresentation,
  classifyAccess,
  classifyAll,
  readTranscript,
  referenceShapeOf,
  summarise,
} from '../../../scripts/tk14-effectiveness-analysis.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const TRANSCRIPT = path.join(root, 'fixtures/tk14/e3-mco-arm-session.jsonl');

const calls = readTranscript(TRANSCRIPT);
const report = analyse({ transcript: TRANSCRIPT });

/* ===================================================================== *
 * The transcript is the run's own record.                             *
 * ===================================================================== */

test('TK-14-R2: the transcript holds the six restore calls of the run', () => {
  const restores = calls.filter((call) => call.tool === 'mco_restore_original');
  assert.equal(restores.length, 6, 'the run made six restore calls');
  for (const restore of restores) {
    assert.match(restore.text, /^\[mco-restore-error: unavailable or unauthorized\]$/);
  }
});

test('TK-14-R2: every restore call carried the same bare reference', () => {
  const references = calls
    .filter((call) => call.tool === 'mco_restore_original')
    .map((call) => String(call.args?.reference ?? ''));
  assert.equal(new Set(references).size, 1, 'all six calls carried one reference');
  const reference = references[0];
  assert.ok(reference.startsWith('mco-ref:'), 'the reference carried no outer brackets');
  assert.ok(!reference.endsWith(']'));
});

test('TK-14-R2: the summary counts the shape of every transmitted reference', () => {
  const summary = summarise(calls, 'add100.ts');
  assert.deepEqual(
    summary.restoreReferenceShapes,
    { bracketed: 0, bare: 6, other: 0 },
    'all six references of the run were transmitted without their brackets',
  );
});

test('TK-14-R2: the summary counts the failed restores explicitly', () => {
  const summary = summarise(calls, 'add100.ts');
  assert.equal(summary.restoreCalls, 6);
  assert.equal(summary.successfulRestores, 0);
  assert.equal(summary.failedRestores, 6);
});

test('TK-14-R2: the shape of a reference is read from the tool call argument', () => {
  assert.equal(
    referenceShapeOf({ tool: 'mco_restore_original', args: { reference: '[mco-ref:a:b:1:c:d]' }, text: '' }),
    'bracketed',
  );
  assert.equal(
    referenceShapeOf({ tool: 'mco_restore_original', args: { reference: 'mco-ref:a:b:1:c:d' }, text: '' }),
    'bare',
  );
  assert.equal(
    referenceShapeOf({ tool: 'mco_restore_original', args: { reference: 'mco://a' }, text: '' }),
    'other',
  );
  assert.equal(referenceShapeOf({ tool: 'bash', args: {}, text: '' }), 'other');
});

test('TK-14-R2: the transcript holds exactly one compressed tool result', () => {
  const compressed = calls.filter((call) => call.text.includes('[mco-dense-summary:v1'));
  assert.equal(compressed.length, 1, 'one of the nine bash results was compressed');
  assert.equal(report.summary.compressedResults, 1);
});

/* ===================================================================== *
 * The three kinds of access.                                           *
 * ===================================================================== */

test('TK-14-R2: the accesses are separated into repeat, restore and new', () => {
  const kinds = report.accessKinds;
  const restore = kinds.filter((kind) => kind.kind === 'restore');
  const repeat = kinds.filter((kind) => kind.kind === 'repeat');
  const fresh = kinds.filter((kind) => kind.kind === 'new');
  const first = kinds.filter((kind) => kind.kind === 'first');
  assert.equal(restore.length, 6, 'six legitimate restore attempts');
  assert.equal(first.length, 1, 'one first read of the original');
  assert.equal(repeat.length, 5, 'five repetitions of the same original');
  assert.equal(fresh.length, 3, 'the rest are new operations');
});

test('TK-14-R2: the edit and the verification are new operations, not repetitions', () => {
  const kinds = report.accessKinds;
  const edit = kinds.find((kind) => kind.command.includes("old=b'    3 |"));
  assert.ok(edit, 'the edit call is in the transcript');
  assert.equal(edit.kind, 'new', 'the edit is not a read of the original');
});

test('TK-14-R2: the restore tool call is never counted as a repetition', () => {
  assert.equal(
    classifyAccess({ tool: 'mco_restore_original', args: {}, text: '' }, 'add100.ts', true),
    'restore',
  );
});

test('TK-14-R2: a locating call is not a read', () => {
  const locating = classifyAccess({
    tool: 'bash',
    args: { command: 'ls -la; find . -name "add100.ts"' },
    text: '',
  }, 'add100.ts');
  assert.equal(locating, 'new');
});

test('TK-14-R2: the classification carries the state from one call to the next', () => {
  const kinds = classifyAll(calls, 'add100.ts');
  assert.equal(kinds[0].kind, 'new');
  assert.equal(kinds[1].kind, 'first');
  assert.equal(kinds[2].kind, 'repeat');
});

/* ===================================================================== *
 * The compression was applied and never used.                         *
 * ===================================================================== */

test('TK-14-R2: the compression was applied and never used', () => {
  assert.equal(report.summary.compressionUsed, false);
  assert.equal(
    report.summary.compressedResults > 0,
    true,
    'the compression was applied — the finding is about its use, not its absence',
  );
});

test('TK-14-R2: the unused compression is reported next to the end-to-end metric', () => {
  const summary = summarise(calls, 'add100.ts');
  // The diagnosis adds fields; it does not replace the measurement.
  assert.equal(summary.compressedResults, 1);
  assert.equal(summary.compressionUsed, false);
  assert.equal(summary.restoreCalls, 6);
  assert.equal(summary.successfulRestores, 0);
});

test('TK-14-R2: the compressed payload carried the lines the task needed', () => {
  // The finding which decides the whole analysis: the agent did **not**
  // lack the information. It needed the **exact bytes** for its edit,
  // which a lossy summary cannot carry — and which the restore tool
  // would have delivered.
  const original = readFileSync(
    path.join(root, 'fixtures/tk14/e3-add100-listing.txt'), 'utf8',
  );
  const compressed = calls.find((call) => call.text.includes('[mco-dense-summary:v1'));
  assert.ok(compressed, 'the compressed payload is in the transcript');
  // The payload kept the lines the task needed: the multiplier to change
  // and the signature to read.
  assert.ok(compressed.text.includes('return (a + b) * 1;'));
  assert.ok(compressed.text.includes('export function add100(a: number, b: number): number {'));
  // The bytes it dropped were the **boilerplate**: many lines of the
  // same shape, which no task needed.
  assert.equal(original.split('\n').length - compressed.text.split('\n').length > 20, true);
});

/* ===================================================================== *
 * The offline A/B.                                                    *
 * ===================================================================== */

test('TK-14-R2: the compressed payload is smaller than the original', () => {
  assert.equal(report.originalBytes, 1125);
  assert.ok(report.compressedBytes < report.originalBytes);
});

test('TK-14-R2: the candidate costs more bytes than it saves on the payload', () => {
  const candidate = report.presentations.candidate;
  const current = report.presentations.current;
  assert.ok(candidate.payloadBytes > current.payloadBytes, 'the note costs bytes');
  assert.equal(
    candidate.repeatedAccessBytes,
    current.repeatedAccessBytes,
    'the note does not change the accesses the transcript shows',
  );
});

test('TK-14-R2: the model is reported as a model, with its assumption', () => {
  assert.match(report.model.assumption, /the agent re-read/);
  assert.equal(report.model.repeatedAccesses, 5);
  assert.equal(report.model.restoreAttempts, 6);
  assert.equal(report.model.repeatedBytes, 3039);
});

test('TK-14-R2: the candidate presentation keeps the payload and adds one note', () => {
  const candidate = candidatePresentation('[mco-dense-summary:v1 lines=31 kept=7]\nrest');
  assert.match(candidate, /^\[mco-dense-summary:v1 lines=31 kept=7\]/);
  assert.match(candidate, /\[mco-summary-note:/);
  assert.ok(candidate.endsWith('\nrest'));
});

test('TK-14-R2: the candidate presentation leaves an unmarked payload alone', () => {
  assert.equal(candidatePresentation('no marker here'), 'no marker here');
});

/* ===================================================================== *
 * The bypass arm and the restore arm.                                *
 * ===================================================================== */

test('TK-14-R2: the bypass arm does not stop the repetitions on its own', () => {
  // The measured fact: the agent read the original five more times in a
  // run where the payload **was** the whole original. A selective
  // bypass would therefore not have prevented them.
  assert.equal(report.bypass.bypassReads, 5);
  assert.equal(report.bypass.bypassBytes, 3039);
});

test('TK-14-R2: one working restore costs less than the repeated reads', () => {
  assert.equal(report.bypass.restoreCalls, 6);
  assert.equal(report.bypass.restoreBytes, 1125);
  assert.equal(report.bypass.savedBytes, 1914);
  assert.ok(report.bypass.savedBytes > 0, 'the restore replaces the repeats with one read');
});

test('TK-14-R2: the bypass analysis counts the transcript, it does not model it', () => {
  const analysis = bypassAnalysis(calls, 'add100.ts', readFileSync(
    path.join(root, 'fixtures/tk14/e3-add100-listing.txt'), 'utf8',
  ));
  assert.equal(analysis.bypassReads, report.bypass.bypassReads);
  assert.equal(analysis.restoreCalls, report.bypass.restoreCalls);
});

/* ===================================================================== *
 * TK-14-R7 — the analysis must recognise **every** task's compression.
 * ===================================================================== */

test('TK-14-R7: a compressed test log is a compressed result', () => {
  const logCalls = [
    {
      tool: 'bash',
      args: { command: 'cat test-run.log' },
      text: '[mco-log-summary:v1 lines=919 kept=271 omitted=648]\nFAIL  test/parser/tokenizer.test.ts\n',
    },
  ];
  const summary = summarise(logCalls, 'test-run.log');
  assert.equal(summary.compressedResults, 1, 'the log marker is a compression');
  assert.equal(summary.compressionUsed, true, 'the agent did not read the log again');
});

test('TK-14-R7: the analysis asks for the task\'s own file, not the listing\'s', () => {
  const listingCalls = [
    { tool: 'bash', args: { command: 'cat add100.ts' }, text: 'the listing' },
  ];
  const wrongTarget = summarise(listingCalls, 'add100.ts');
  assert.equal(wrongTarget.firstReads, 1, 'the listing task reads its own file');
  const rightTarget = summarise(listingCalls, 'test-run.log');
  assert.equal(rightTarget.firstReads, 0, 'the log task does not read the listing');
});

test('TK-14-R7: every product marker is recognised', () => {
  const markers = [
    '[mco-log-summary:v1',
    '[mco-dense-summary:v1',
    '[mco-diff-summary:v1',
    '[mco-search-summary:v1',
    '[mco-tabular-summary:v1',
  ];
  for (const marker of markers) {
    const summary = summarise([
      { tool: 'bash', args: { command: 'cat add100.ts' }, text: `${marker} lines=3 kept=1 omitted=2\n` },
    ], 'add100.ts');
    assert.equal(summary.compressedResults, 1, `the marker ${marker} is a compression`);
  }
});
