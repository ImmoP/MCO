/**
 * TK-14/R29 — the MCO-V1 selection: chunking, salience, selection, slices.
 *
 * The properties under test are the ones the design promises:
 *
 * - the chunk boundaries are **deterministic** and **line aligned**;
 * - the published passages are **byte-exact copies** of the stored bytes;
 * - a line which stands out is **never dropped**;
 * - a selection which cannot be trusted leaves the original **untouched**;
 * - a restore resolves to a range **inside** the stored content and to
 *   nothing else.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  buildIntent, chunkBytes, createV1Selection, diagnosticSalience,
  numericOutlierSalience, resolveV1Slice, salientLineFlags, selectChunks,
  splitByteLines, termsOf,
} from '@mco/core';

const TABLE = [
  '121 metrics.txt',
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  'svc-000  1000  40  4.0000  stable',
  'svc-001  1037  1  0.0964  canary',
  'svc-002  1074  2  0.1862  new',
  'svc-003  1111  3  0.2700  migrated',
  'svc-004  1148  4  0.3484  stable',
  'svc-005  1185  1  0.0000  canary',
  'svc-006  1222  1  0.0818  new',
  'svc-007  1259  2  0.1589  migrated',
  'svc-008  1296  3  0.2360  migrated',
  'svc-009  1333  1  0.0751  migrated',
].join('\n') + '\n';

const TABLE_PROMPT = 'The file `metrics.txt` holds a table of services. The column '
  + '`ERROR_RATE` states the error rate in percent. Find every row whose ERROR_RATE '
  + 'is above 2 percent and report the service name and the rate.';

test('TK-14/R29: the line splitter keeps every byte and every terminator', () => {
  const cases = [
    ['a\nb\n', 2],
    ['a\r\nb\r\n', 2],
    ['a\rb\r', 2],
    ['a', 1],
    ['', 0],
  ];
  for (const [input, expected] of cases) {
    const bytes = Buffer.from(input, 'utf8');
    const lines = splitByteLines(bytes);
    assert.equal(lines.length, expected, JSON.stringify(input));
    const rebuilt = Buffer.concat(lines.map((line) => bytes.subarray(line.start, line.end)));
    assert.deepEqual([...rebuilt], [...bytes], 'the lines must rebuild the input byte for byte');
  }
});

test('TK-14/R29: a chunk covers whole lines and is deterministic', () => {
  const bytes = Buffer.from(TABLE, 'utf8');
  const first = chunkBytes(bytes);
  const second = chunkBytes(bytes);
  assert.deepEqual(first.map((chunk) => chunk.id), second.map((chunk) => chunk.id));
  assert.deepEqual(first.map((chunk) => chunk.startByte), second.map((chunk) => chunk.startByte));
  assert.equal(first[0].startByte, 0);
  assert.equal(first[first.length - 1].endByte, bytes.length);
  for (const chunk of first) {
    assert.ok(chunk.endByte > chunk.startByte, 'a chunk is never empty');
    assert.ok(chunk.bytes <= 1024, 'a chunk stays inside the maximum size');
    assert.ok(chunk.startLine >= 1 && chunk.endLine >= chunk.startLine);
  }
});

test('TK-14/R29: an over-long line is split at a code point boundary', () => {
  const line = 'x'.repeat(500) + 'ä'.repeat(10);
  const bytes = Buffer.from(line + '\n', 'utf8');
  const chunks = chunkBytes(bytes, { targetBytes: 256, maxBytes: 256 });
  assert.ok(chunks.length > 1, 'the long line must be split');
  for (const chunk of chunks) {
    const piece = bytes.subarray(chunk.startByte, chunk.endByte);
    assert.equal(piece.toString('utf8').includes('�'), false, 'no split inside a code point');
  }
});

test('TK-14/R29: the numeric outlier of a table column is salient', () => {
  const lines = TABLE.split('\n');
  const numeric = numericOutlierSalience(lines);
  // The row with 40 errors and the rate 4.0000 stands out in its columns.
  assert.equal(numeric[2], true, 'svc-000 must be an outlier');
  assert.equal(numeric[3], false, 'a normal row is not an outlier');
  assert.equal(numeric[4], false);
});

test('TK-14/R29: a passing test is routine and never a diagnostic', () => {
  const lines = [
    '2026-04-02T08:00:00.137Z PASS core/parser › reports the syntax error',
    '2026-04-02T08:00:01.548Z FAIL core/parser › reports the syntax error',
    '    at src/core/parser/index.ts:214:12',
    '    error TS2345: Argument of type string is not assignable.',
  ];
  const diagnostic = diagnosticSalience(lines);
  assert.equal(diagnostic[0], false, 'a passing test is routine');
  assert.equal(diagnostic[1], true, 'a failure is a diagnostic');
  assert.equal(diagnostic[2], true, 'a stack frame is a diagnostic');
  assert.equal(diagnostic[3], true, 'an error line is a diagnostic');
});

test('TK-14/R29: a tool which numbered its lines does not hide the routine ones', () => {
  const lines = [
    '219:2026-04-02T08:00:54.003Z FAIL core/parser › reports the syntax error',
    '       1\t2026-04-02T08:00:54.729Z PASS util/hash › reports the syntax error',
  ];
  const diagnostic = diagnosticSalience(lines);
  assert.equal(diagnostic[0], true);
  assert.equal(diagnostic[1], false, 'the numbered passing test stays routine');
});

test('TK-14/R29: the intent drops the function words', () => {
  const terms = termsOf('the file of the table and the error rate');
  assert.deepEqual(terms, ['file', 'table', 'error', 'rate']);
});

test('TK-14/R29: the selection keeps the salient lines and copies their bytes', () => {
  const selection = createV1Selection();
  const plan = selection.plan({
    text: TABLE,
    intent: { prompt: TABLE_PROMPT, toolInput: { command: 'sed -n 1,60p metrics.txt' } },
  });
  assert.equal(plan.status, 'selected');
  const body = plan.body.toString('utf8');
  assert.ok(body.includes('svc-000'), 'the outlier row must be visible');
  assert.ok(body.includes('4.0000'), 'the outlier rate must be visible');
  // Every published passage is a byte-exact copy of the stored bytes.
  for (const chunk of plan.selected) {
    const copy = Buffer.from(TABLE, 'utf8').subarray(chunk.startByte, chunk.endByte);
    assert.ok(body.includes(copy.toString('utf8')), 'the passage must be a copy of the stored bytes');
  }
});

test('TK-14/R29: a selection which cannot cover the salience leaves the original alone', () => {
  const bytes = Buffer.from(TABLE, 'utf8');
  const chunks = chunkBytes(bytes);
  const selection = selectChunks({
    bytes,
    chunks,
    intent: { terms: [], literals: [] },
    budget: 16,
    maxExcerptBytes: 16,
  });
  assert.equal(selection.status, 'unchanged');
  assert.equal(selection.reason, 'MCO_V1_SALIENCE_OVERFLOW');
});

test('TK-14/R29: an intention which matches everything discriminates nothing', () => {
  const text = Array.from({ length: 40 }, (_, index) => `row ${index} value`).join('\n') + '\n';
  const bytes = Buffer.from(text, 'utf8');
  const chunks = chunkBytes(bytes);
  const selection = selectChunks({
    bytes,
    chunks,
    intent: { terms: ['row'], literals: [] },
  });
  // Every chunk matches, so the ranking says nothing and nothing is chosen.
  assert.equal(selection.status, 'unchanged');
  assert.equal(selection.reason, 'MCO_V1_NO_SELECTION');
});
test('TK-14/R29: a slice resolves inside the stored content and nowhere else', () => {
  const bytes = Buffer.from(TABLE, 'utf8');
  const chunks = chunkBytes(bytes);

  const byChunk = resolveV1Slice({ bytes, chunks, chunkId: 'c0' });
  assert.equal(byChunk.ok, true);
  assert.equal(byChunk.start, 0);
  assert.ok(byChunk.end <= bytes.length);

  const byLines = resolveV1Slice({ bytes, chunks, startLine: 3, endLine: 4 });
  assert.equal(byLines.ok, true);
  assert.equal(bytes.subarray(byLines.start, byLines.end).toString('utf8'),
    'svc-000  1000  40  4.0000  stable\nsvc-001  1037  1  0.0964  canary\n');

  const byBytes = resolveV1Slice({ bytes, chunks, offset: 0, limit: 5 });
  assert.equal(byBytes.ok, true);
  assert.equal(byBytes.end - byBytes.start, 5);

  assert.equal(resolveV1Slice({ bytes, chunks, chunkId: '../etc' }).ok, false);
  assert.equal(resolveV1Slice({ bytes, chunks, chunkId: 'c999' }).ok, false);
  assert.equal(resolveV1Slice({ bytes, chunks, startLine: 0 }).ok, false);
  assert.equal(resolveV1Slice({ bytes, chunks, startLine: 5, endLine: 1 }).ok, false);
  assert.equal(resolveV1Slice({ bytes, chunks, offset: -1 }).ok, false);
});

test('TK-14/R29: the intent carries the prompt and the tool input', () => {
  const intent = buildIntent({
    prompt: 'Find every failing test in build.log',
    toolInput: { command: 'grep -n "FAIL" build.log', pattern: '*.ts' },
  });
  assert.ok(intent.terms.includes('failing'));
  assert.ok(intent.terms.includes('build'));
  assert.ok(intent.literals.includes('fail'));
});

test('TK-14/R29: an empty document has no chunks and no selection', () => {
  const selection = createV1Selection();
  const plan = selection.plan({ text: '', intent: { prompt: 'anything' } });
  assert.equal(plan.status, 'unchanged');
  assert.equal(plan.reason, 'MCO_V1_NO_CHUNKS');
});

test('TK-14/R29: the salience of a document without a table is empty', () => {
  const lines = ['one line', 'another line', 'a third line'];
  assert.deepEqual(salientLineFlags(lines), [false, false, false]);
});
