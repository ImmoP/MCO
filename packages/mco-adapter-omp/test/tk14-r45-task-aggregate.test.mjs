/**
 * TK-14/R45 — the **task-aware aggregate** of MCO-V1.
 *
 * ## What is pinned here
 *
 * The module replaces a whole table tool result with two derived numbers — a
 * record count and the sum of one integer column — when, and only when, the
 * user's own prompt asks for exactly those two numbers. The tests cover:
 *
 * 1. **recognition** — prompts which ask for a count and a sum are read; the
 *    rest are refused with a named reason;
 * 2. **parsing** — whitespace-aligned and pipe tables are read; ragged,
 *    ambiguous, mixed-type and non-table results are refused;
 * 3. **arithmetic** — the numbers are exact, and they are computed, never
 *    looked up;
 * 4. **fail-closed** — every refusal leaves the original untouched, and no
 *    refusal is silent;
 * 5. **the wire** — the aggregate is published through the OMP safe patch
 *    only when it starts with the marker the producer was told about, and it
 *    never writes to the store.
 *
 * Everything here is offline and deterministic.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { DEFAULT_POLICY, validatePolicy } from '@mco/config';
import { fixtureText, R44_EXPECTED_ERROR_TOTAL, R44_TASK } from '../../../scripts/tk14-r44-fixture.mjs';
import {
  AGGREGATE_CODES,
  AGGREGATE_MARKER,
  MCO_AGGREGATE_MAX_BYTES,
  buildTaskAggregate,
  parseTable,
  parseTaskIntent,
} from '../src/tk14-task-aggregate.js';
import {
  installLocalBeta,
  resolveAggregatePolicy,
} from '../src/tk14-local-beta-entry.js';
import { resetV1RuntimeSwitch } from '../src/tk14-v1-runtime-switch.js';

const SESSION = 'tk45-aggregate-session';
const CALL = 'call_tk45_aggregate';

const SUM_PROMPT = 'Report how many services are listed and the total number of ERRORS.';
/**
 * A whitespace table whose two answers are arithmetic, not a constant.
 *
 * The `NOTE` column is padded so the table is larger than the fixed ~260-byte
 * aggregate prose: a table smaller than the aggregate it would become has no
 * net advantage and is refused by design (`BYPASS_NO_ADVANTAGE`).
 */
const PAD = ('operational note without any digits in it ').repeat(3).trim();
const TINY_TABLE = [
  'NAME  COUNT  NOTE',
  `alpha  3  ${PAD} ${PAD}`,
  `beta  4  ${PAD} ${PAD}`,
  `gamma  5  ${PAD} ${PAD}`,
].join('\n') + '\n';
const TINY_PROMPT = 'How many names are listed, and what is the total number of COUNT?';

/**
 * A table comfortably above the selective window (4 KiB) so the advantage
 * gate has something to accept.
 */
function bigTable({ rows = 200, column = 'UNITS' } = {}) {
  return [
    `ID  ${column}  NOTE`,
    ...Array.from({ length: rows }, (_, index) => `row-${String(index).padStart(3, '0')}  ${index % 7}  ok`),
  ].join('\n') + '\n';
}
const BIG_PROMPT = 'How many IDs are listed, and what is the total number of UNITS?';

function aggregate(input) {
  // The advantage thresholds are the caller's; these unit cases assert the
  // *decision*, so they state the smallest window that lets the decision be
  // made. The defaults are pinned separately (R45/29, R45/17).
  return buildTaskAggregate({
    minBytes: 0, minAdvantageBytes: 0, minAdvantageRatio: 0, ...input,
  });
}

// ------------------------------------------------------------- recognition

test('R45/1: the R44 prompt is read as a count of services and a sum of ERRORS', () => {
  const intent = parseTaskIntent(R44_TASK.prompt);
  assert.equal(intent.ok, true);
  assert.equal(intent.sumNoun, 'errors');
  assert.equal(intent.countNoun, 'services');
});

test('R45/2: a prompt without a count is refused — a sum alone is not this task', () => {
  for (const prompt of [
    'What is the sum of ERRORS?',
    'Summe der ERRORS bitte.',
    '',
    null,
    undefined,
  ]) {
    const intent = parseTaskIntent(prompt);
    assert.equal(intent.ok, false, `prompt ${JSON.stringify(prompt)} must be refused`);
    assert.equal(intent.code, AGGREGATE_CODES.BYPASS_NO_TASK);
  }
});

test('R45/3: a prompt without a sum is refused', () => {
  for (const prompt of [
    'How many services are listed?',
    'Anzahl der Dienste bitte.',
    'Read metrics.txt and describe the file.',
  ]) {
    const intent = parseTaskIntent(prompt);
    assert.equal(intent.ok, false, `prompt ${JSON.stringify(prompt)} must be refused`);
    assert.equal(intent.code, AGGREGATE_CODES.BYPASS_NO_TASK);
  }
});

test('R45/4: the sum phrase is masked before the count is read — one sentence is one request', () => {
  // "the total number of ERRORS" contains "number of ERRORS". If the count
  // pattern matched inside it, the prompt would look like a count of ERRORS
  // and a sum of ERRORS — two requests for one quantity.
  const intent = parseTaskIntent('How many services are listed, and what is the total number of ERRORS?');
  assert.equal(intent.ok, true);
  assert.equal(intent.countNoun, 'services');
  assert.equal(intent.sumNoun, 'errors');
});

test('R45/5: two different sums are ambiguous, not "pick the first"', () => {
  const intent = parseTaskIntent('How many services are listed, the sum of ERRORS and the sum of REQUESTS?');
  assert.equal(intent.ok, false);
  assert.equal(intent.code, AGGREGATE_CODES.BYPASS_AMBIGUOUS_TASK);
});

test('R45/6: a count of the summed noun is ambiguous — one quantity asked twice', () => {
  const intent = parseTaskIntent('How many ERRORS are listed, and what is the total number of ERRORS?');
  assert.equal(intent.ok, false);
  assert.equal(intent.code, AGGREGATE_CODES.BYPASS_AMBIGUOUS_TASK);
});

test('R45/7: a prompt which needs rows, a ranking or a rate is refused', () => {
  const templates = [
    (p) => `${p} Also list every row above 3.`,
    (p) => `${p} Name the highest service.`,
    (p) => `${p} Give the average ERROR_RATE.`,
    (p) => `${p} Sort by ERRORS.`,
    (p) => `${p} Show the exact values verbatim.`,
    (p) => `${p} Which service has the most errors?`,
  ];
  for (const template of templates) {
    const prompt = template('How many services are listed, and what is the total number of ERRORS?');
    const intent = parseTaskIntent(prompt);
    assert.equal(intent.ok, false, `prompt ${JSON.stringify(prompt)} must be refused`);
    assert.equal(intent.code, AGGREGATE_CODES.BYPASS_TASK_NEEDS_ROWS);
  }
});

test('R45/7b: a grouped sum is a different question and is refused', () => {
  // "per service type" / "nach Dienstart" ask for one number **per group**.
  // The aggregate carries one number for the whole table; publishing it would
  // answer a question the user did not ask.
  const prompts = [
    'How many services are listed, and what is the sum of errors per service type?',
    'How many services are listed, and what is the total number of ERRORS grouped by NOTE?',
    'How many services are listed, and what is the sum of errors broken down by region?',
    'Wie viele Dienste sind gelistet, und was ist die Gesamtzahl der Fehler nach Dienstart?',
    'Wie viele Dienste sind gelistet, und was ist die Summe der Fehler je Dienst?',
    'Wie viele Dienste sind gelistet, und was ist die Summe der Fehler pro Dienst?',
  ];
  for (const prompt of prompts) {
    const intent = parseTaskIntent(prompt);
    assert.equal(intent.ok, false, `prompt ${JSON.stringify(prompt)} must be refused`);
    assert.equal(intent.code, AGGREGATE_CODES.BYPASS_TASK_NEEDS_ROWS);
  }
});

test('R45/8: an unbounded prompt (a whole document, not a table) is not a count of records', () => {
  // `how many` needs a noun the parser can carry; a prompt which asks for a
  // total without naming the counted thing is not recognisable.
  const intent = parseTaskIntent('How many are there, and what is the total number of ERRORS?');
  assert.equal(intent.ok, false);
  assert.equal(intent.code, AGGREGATE_CODES.BYPASS_NO_TASK);
});

// ----------------------------------------------------------------- parsing

test('R45/9: a whitespace-aligned table is read into a header and aligned rows', () => {
  const table = parseTable(TINY_TABLE);
  assert.equal(table.ok, true);
  assert.deepEqual(table.header, ['NAME', 'COUNT', 'NOTE']);
  assert.equal(table.rows.length, 3);
  assert.deepEqual(table.rows[1].slice(0, 2), ['beta', '4']);
});

test('R45/10: a tab-separated table is read by the same rule', () => {
  const table = parseTable('NAME\tCOUNT\nalpha\t3\nbeta\t4\n');
  assert.equal(table.ok, true);
  assert.deepEqual(table.header, ['NAME', 'COUNT']);
  assert.deepEqual(table.rows, [['alpha', '3'], ['beta', '4']]);
});

test('R45/11: a pipe table with a rule line is read, and the rule is not data', () => {
  const table = parseTable([
    '| NAME | COUNT |',
    '| --- | ---: |',
    '| alpha | 3 |',
    '| beta | 4 |',
  ].join('\n'));
  assert.equal(table.ok, true);
  assert.deepEqual(table.header, ['NAME', 'COUNT']);
  assert.deepEqual(table.rows, [['alpha', '3'], ['beta', '4']]);
});

test('R45/12: a ragged row is an ambiguous table — the whole result is refused', () => {
  const table = parseTable('NAME  COUNT  NOTE\nalpha  3  a\nbeta  4\n');
  assert.equal(table.ok, false);
  assert.equal(table.code, AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE);
});

test('R45/13: a table with a repeated header name cannot name its summed column', () => {
  const table = parseTable('NAME  COUNT  COUNT\nalpha  3  4\n');
  assert.equal(table.ok, false);
  assert.equal(table.code, AGGREGATE_CODES.BYPASS_AMBIGUOUS_TABLE);
});

test('R45/14: a result which is not a table is refused — prose with numbers included', () => {
  for (const text of [
    '',
    '42',
    'the answer is 42 and the sum is 7\n',
    '{"rows":[{"count":3}]}\n',
    'a,b,c\n1,2,3\n',
  ]) {
    const table = parseTable(text);
    assert.equal(table.ok, false, `text ${JSON.stringify(text)} must be refused`);
  }
});

test('R45/15: a blank line inside the table is permitted — the rows continue across it', () => {
  const table = parseTable('NAME  COUNT\nalpha  3\n\nbeta  4\ngamma  5\n');
  assert.equal(table.ok, true);
  assert.equal(table.rows.length, 3);
  assert.deepEqual(table.rows.map((row) => row[0]), ['alpha', 'beta', 'gamma']);
});

// ------------------------------------------------------- the table region
//
// The result of a real command is not the table and nothing else: the host
// appends its own notices, and the model chains commands. The parser reads
// the **table region** and treats what surrounds it as context — but only
// context it can name. Everything else is refused, because a row that is
// dropped or counted by mistake makes `Records: N` a lie.

/**
 * The R45 fixture's rows, as lines.
 *
 * @param {string} text
 * @returns {string[]}
 */
function fixtureLines(text) {
  return text.replace(/\r\n?/g, '\n').split('\n');
}

test('R45/36: the fixture aggregates to 180 records and the sum of 365', () => {
  const text = fixtureText();
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, 180);
  assert.equal(result.columnSum, 365);
});

test('R45/37: a blank line inside the table is permitted and keeps every row', () => {
  const lines = fixtureLines(fixtureText());
  const text = [...lines.slice(0, 50), '', ...lines.slice(50)].join('\n');
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, 180);
  assert.equal(result.columnSum, 365);
});

test('R45/38: the host\'s own wall-time notice below the table is context, not data', () => {
  const text = `${fixtureText()}\nWall time: 1.23 seconds\n`;
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, 180);
  assert.equal(result.columnSum, 365);
});

test('R45/39: the host\'s exit-code notice below the table is context, not data', () => {
  const text = `${fixtureText()}\nCommand exited with code 0\n`;
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, 180);
  assert.equal(result.columnSum, 365);
});

test('R45/40: unknown output below the table is refused — it may carry rows', () => {
  for (const suffix of [
    '\n42\n',
    '\ntotal  12  3  0.1000  ok\n',
    '\nthe file has 180 lines\n',
  ]) {
    const text = `${fixtureText()}${suffix}`;
    const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
    assert.equal(result.status, 'bypass', `suffix ${JSON.stringify(suffix)} must be refused`);
    assert.equal(result.code, AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE);
  }
});

test('R45/41: a data row behind the table is refused — the completeness is not provable', () => {
  const text = `${fixtureText()}\nsvc-999  9999  5  1.0000  stable\n`;
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE);
});

test('R45/42: a damaged row inside the table refuses the whole result', () => {
  const lines = fixtureLines(fixtureText());
  const text = [...lines.slice(0, 10), 'svc-010  1005', ...lines.slice(11)].join('\n');
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE);
});

test('R45/43: a second table behind the table is refused — two tables are never one', () => {
  const text = `${fixtureText()}\nNAME  COUNT\nalpha  3\n`;
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE);
});

test('R45/44: a grouped question is still refused — the tolerance is about extra output, not the task', () => {
  const prompt = 'How many services are listed, and what is the sum of errors per service type?';
  const result = aggregate({ prompt, text: fixtureText(), minBytes: 4096 });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_TASK_NEEDS_ROWS);
});

test('R45/45: a second dataset aggregates to its own numbers', () => {
  const rows = 137;
  const lines = ['SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE'];
  let sum = 0;
  for (let index = 0; index < rows; index += 1) {
    const errors = index === 5 ? 29 : index === 11 ? 71 : index % 5;
    sum += errors;
    lines.push(`svc-${String(index).padStart(3, '0')}  ${1000 + index}  ${errors}  0.1000  stable`);
  }
  const text = lines.join('\n') + '\n';
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, 137);
  assert.equal(result.columnSum, sum);
});

// -------------------------------------------------------------- arithmetic

test('R45/16: the numbers are computed from the rows, not looked up', () => {
  const result = aggregate({ prompt: TINY_PROMPT, text: TINY_TABLE });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, 3);
  assert.equal(result.columnSum, 12);
});

test('R45/17: the R44 fixture aggregates to the answers the task expects', () => {
  const text = fixtureText();
  const result = aggregate({ prompt: R44_TASK.prompt, text, minBytes: 4096 });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, R44_TASK.expectServiceCount);
  assert.equal(result.columnSum, R44_EXPECTED_ERROR_TOTAL);
  assert.equal(result.originalBytes, Buffer.byteLength(text, 'utf8'));
  assert.ok(result.aggregateBytes < result.originalBytes);
});

test('R45/18: a second table with different rows gives different numbers', () => {
  const row = `${PAD} ${PAD} ${PAD}`;
  const text = [
    'SERVICE  REQUESTS  ERRORS  NOTE',
    `a  1  0  ${row}`,
    `b  2  10  ${row}`,
    `c  3  0  ${row}`,
  ].join('\n') + '\n';
  const result = aggregate({ prompt: R44_TASK.prompt, text });
  assert.equal(result.status, 'aggregate');
  assert.equal(result.recordCount, 3);
  assert.equal(result.columnSum, 10);
});

test('R45/19: the aggregate says what it is and that the rows are absent', () => {
  const result = aggregate({ prompt: TINY_PROMPT, text: TINY_TABLE });
  assert.ok(result.text.startsWith(AGGREGATE_MARKER));
  assert.match(result.text, /Derived aggregate/);
  assert.match(result.text, /NOT included/);
  assert.match(result.text, /Records: 3/);
  assert.match(result.text, /Sum\(COUNT\): 12/);
});

test('R45/20: the sum resolves the plural and the case of the prompt noun', () => {
  const text = `NAME  ERROR  NOTE\nx  2  ${PAD} ${PAD}\ny  5  ${PAD} ${PAD}\n`;
  for (const prompt of [
    'How many rows are listed, and what is the total number of errors?',
    'How many rows are listed, and what is the sum of Error?',
    'Wie viele rows sind gelistet, und was ist die Summe der errors?',
  ]) {
    const result = aggregate({ prompt, text });
    assert.equal(result.status, 'aggregate', `prompt ${JSON.stringify(prompt)}`);
    assert.equal(result.columnSum, 7);
  }
});

// -------------------------------------------------------------- fail closed

test('R45/21: a decimal, signed or textual cell refuses the whole aggregate', () => {
  for (const cell of ['1.5', '-3', '+4', 'n/a', '', '1e3', '0x10']) {
    const text = `NAME  COUNT\na  ${cell}\nb  4\n`;
    const result = aggregate({ prompt: TINY_PROMPT.replace('names', 'NAMEs'), text });
    assert.equal(result.status, 'bypass', `cell ${JSON.stringify(cell)}`);
    assert.ok(
      result.code === AGGREGATE_CODES.BYPASS_UNSUPPORTED_TYPES
        || result.code === AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE,
      `cell ${JSON.stringify(cell)} -> ${result.code}`,
    );
  }
});

test('R45/22: a repeated record value is a grouping, not a record list', () => {
  const text = 'NAME  COUNT\na  3\na  4\nb  5\n';
  const result = aggregate({ prompt: TINY_PROMPT, text });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_AMBIGUOUS_TABLE);
});

test('R45/23: a prompt which names a column the table does not have is refused', () => {
  const result = aggregate({
    prompt: 'How many services are listed, and what is the total number of ERRORS?',
    text: TINY_TABLE,
  });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_AMBIGUOUS_TABLE);
});

test('R45/24: summing the record column is a count in disguise and is refused', () => {
  const text = 'COUNT  NOTE\n3  a\n4  b\n';
  const result = aggregate({ prompt: 'How many rows are listed, and the sum of COUNT?', text });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_AMBIGUOUS_TASK);
});

test('R45/25: a column name which looks like a credential is never echoed', () => {
  const text = 'NAME  API_KEY\nx  3\ny  4\n';
  const result = aggregate({
    prompt: 'How many names are listed, and what is the total number of API_KEY?',
    text,
  });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_UNSAFE_TEXT);
});

test('R45/26: without a prompt there is no task, and no aggregate', () => {
  const result = buildTaskAggregate({ prompt: null, text: fixtureText(), minBytes: 0 });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_NO_TASK);
});

test('R45/27: an empty or oversized result is refused before it is parsed', () => {
  const empty = aggregate({ prompt: TINY_PROMPT, text: '' });
  assert.equal(empty.code, AGGREGATE_CODES.BYPASS_EMPTY);

  const oversized = aggregate({ prompt: TINY_PROMPT, text: 'x'.repeat(MCO_AGGREGATE_MAX_BYTES + 1) });
  assert.equal(oversized.code, AGGREGATE_CODES.BYPASS_TOO_LARGE);
});

test('R45/28: a result below the selective window is not looked at', () => {
  const result = buildTaskAggregate({ prompt: TINY_PROMPT, text: TINY_TABLE, minBytes: 4096 });
  assert.equal(result.status, 'bypass');
  assert.equal(result.code, AGGREGATE_CODES.BYPASS_TOO_SMALL);
});

test('R45/29: an aggregate which does not beat the original by the policy is refused', () => {
  // A table short enough that the aggregate's fixed prose costs as much as
  // the rows it replaces.
  const text = 'NAME  COUNT\na  1\nb  2\n';
  const result = buildTaskAggregate({
    prompt: 'How many NAMEs are listed, and what is the total number of COUNT?',
    text, minBytes: 0,
  });
  assert.equal(result.status, 'bypass');
  assert.ok(
    result.code === AGGREGATE_CODES.BYPASS_NO_ADVANTAGE
      || result.code === AGGREGATE_CODES.BYPASS_UNSAFE_TEXT,
    result.code,
  );
});

test('R45/30: the decision is deterministic — the same bytes give the same aggregate', () => {
  const first = aggregate({ prompt: BIG_PROMPT, text: bigTable() });
  const second = aggregate({ prompt: BIG_PROMPT, text: bigTable() });
  assert.equal(first.status, 'aggregate');
  assert.equal(first.text, second.text);
  assert.equal(first.columnSum, second.columnSum);
});

test('R45/31: every bypass names a code from the module, never a free string', () => {
  const codes = new Set(Object.values(AGGREGATE_CODES));
  const results = [
    aggregate({ prompt: null, text: fixtureText() }),
    aggregate({ prompt: 'summarise it', text: fixtureText() }),
    aggregate({ prompt: TINY_PROMPT, text: '' }),
    aggregate({ prompt: TINY_PROMPT, text: 'x'.repeat(MCO_AGGREGATE_MAX_BYTES + 1) }),
    aggregate({ prompt: TINY_PROMPT, text: 'NAME COUNT\na 1\nb\n' }),
  ];
  for (const result of results) {
    assert.equal(result.status, 'bypass');
    assert.ok(codes.has(result.code), result.code);
  }
});

// -------------------------------------------------------------------- wire

function fakeApi() {
  const handlers = new Map();
  const tools = [];
  return {
    handlers,
    tools,
    zod: {
      string: () => ({ optional() { return { optional: true }; } }),
      number: () => ({ optional() { return { optional: true }; } }),
      object: (properties) => properties,
    },
    registerTool(config) { tools.push(config); },
    on(event, handler) { handlers.set(event, handler); },
    getAllTools() { return tools; },
    async emit(event, payload, ctx) {
      const handler = handlers.get(event);
      return handler === undefined ? undefined : handler(payload, ctx);
    },
  };
}

function context(sessionId = SESSION) {
  return { agent: { kind: 'main' }, sessionManager: { getSessionId: () => sessionId } };
}

function toolEvent(text) {
  return {
    type: 'tool_result',
    toolName: 'bash',
    toolCallId: CALL,
    isError: false,
    content: [{ type: 'text', text }],
    details: {
      wallTimeNoticeEmitted: false, timeoutSeconds: 120, wallTimeMs: 12, trace: {},
    },
    input: { command: 'cat metrics.txt' },
  };
}

function storedOriginals(directory) {
  return readdirSync(directory).filter((name) => name.endsWith('.json') && !name.startsWith('.'));
}

test('R45/32: without the configuration the gate is off, and the result is untouched', async () => {
  assert.equal(resolveAggregatePolicy(DEFAULT_POLICY).enabled, false);
  assert.equal(resolveAggregatePolicy(validatePolicy({})).enabled, false);
  assert.equal(resolveAggregatePolicy(validatePolicy({ v1: { aggregate: { enabled: true } } })).enabled, true);
});

test('R45/33: the aggregate is published through the host, and the store stays empty', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r45-wire-'));
  try {
    const api = fakeApi();
    const beta = await installLocalBeta(api, {
      policy: validatePolicy({
        v1: { enabled: true, mode: 'local-beta', aggregate: { enabled: true } },
      }),
      storeDirectory: path.join(root, 'store'),
    });
    try {
      assert.equal(beta.installed, true);
      await api.emit('session_start', {}, context());
      const afterStart = storedOriginals(beta.storeDirectory);
      await api.emit('before_agent_start', { prompt: R44_TASK.prompt }, context());
      const patch = await api.emit('tool_result', toolEvent(fixtureText()), context());
      const storedDuring = storedOriginals(beta.storeDirectory);
      assert.ok(patch, 'the aggregate must be published');
      assert.equal(patch.content.length, 1);
      assert.ok(patch.content[0].text.startsWith(AGGREGATE_MARKER));
      assert.match(patch.content[0].text, /Records: 180/);
      assert.match(patch.content[0].text, new RegExp(`Sum\\(ERRORS\\): ${R44_EXPECTED_ERROR_TOTAL}`));
      // No reference, therefore nothing to restore, and therefore no stored
      // original: the store's own journal is all that the session created.
      assert.doesNotMatch(patch.content[0].text, /\[mco-ref:/);
      assert.deepEqual(storedDuring, afterStart, 'the aggregate stored nothing');
      assert.equal(beta.aggregateCounters.observed, 1);
      assert.equal(beta.aggregateCounters.aggregated, 1);
      assert.equal(beta.counters.observed, 0, 'the V1 path was not asked');
    } finally {
      beta.dispose();
      resetV1RuntimeSwitch();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R45/34: a bypassed aggregate leaves the original and names its reason', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r45-bypass-'));
  try {
    const api = fakeApi();
    const beta = await installLocalBeta(api, {
      policy: validatePolicy({
        v1: { enabled: true, mode: 'local-beta', aggregate: { enabled: true } },
      }),
      storeDirectory: path.join(root, 'store'),
    });
    try {
      await api.emit('session_start', {}, context());
      // A prompt which needs a row: the gate refuses.
      await api.emit('before_agent_start', {
        prompt: `${R44_TASK.prompt} Also name the service with the most errors.`,
      }, context());
      const patch = await api.emit('tool_result', toolEvent(fixtureText()), context());
      // R47: the bypass is a decision. The V1 excerpt path is **not**
      // consulted — the original is the answer, byte-identical.
      assert.equal(patch, undefined, 'the original passes through unchanged');
      assert.equal(beta.aggregateCounters.bypassed, 1);
      assert.equal(beta.aggregateCounters.reasons[AGGREGATE_CODES.BYPASS_TASK_NEEDS_ROWS], 1);
      assert.equal(beta.aggregateCounters.aggregated, 0);
      // The bypass did **not** fall through to the V1 path.
      assert.equal(beta.counters.observed, 0, 'the V1 path was not asked');
    } finally {
      beta.dispose();
      resetV1RuntimeSwitch();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R45/35: without a captured prompt the aggregate never publishes', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r45-noprompt-'));
  try {
    const api = fakeApi();
    const beta = await installLocalBeta(api, {
      policy: validatePolicy({
        v1: { enabled: true, mode: 'local-beta', aggregate: { enabled: true } },
      }),
      storeDirectory: path.join(root, 'store'),
    });
    try {
      await api.emit('session_start', {}, context());
      const patch = await api.emit('tool_result', toolEvent(fixtureText()), context());
      // R47: no task means no aggregate, and the original is the answer.
      assert.equal(patch, undefined, 'the original passes through unchanged');
      assert.equal(beta.aggregateCounters.reasons[AGGREGATE_CODES.BYPASS_NO_TASK], 1);
      assert.equal(beta.counters.observed, 0, 'the V1 path was not asked');
      assert.equal(existsSync(path.join(beta.storeDirectory, 'index.json')), false);
    } finally {
      beta.dispose();
      resetV1RuntimeSwitch();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
