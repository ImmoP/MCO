#!/usr/bin/env node
/**
 * TK-14-R14 — the **three offline benchmark tasks** of the native A/B run.
 *
 * ## What this module is
 *
 * TK-14-R14 prepares an **offline, native A/B benchmark** for autonomous
 * coding agents: one arm runs OMP **without** MCO, the other runs OMP
 * **with** MCO, and both arms meet the **same three tasks**. The module
 * is therefore the **fixture layer**: it owns the task descriptions, the
 * exact bytes of every workspace file, the prompts, and the quality
 * checks which decide whether an arm solved a task.
 *
 * The three tasks are deliberately different in kind, because a benchmark
 * whose tasks all measure the same thing measures that thing and nothing
 * else:
 *
 * | task | kind | what the agent must do | what it proves |
 * | --- | --- | --- | --- |
 * | **A** `tk14-r14-a-log-diagnosis` | hard | read a large CI log and report every failure | the arm can find a needle in a large haystack |
 * | **B** `tk14-r14-b-multi-file-bugfix` | medium | repair a defect which spans several files | the arm can reason across files |
 * | **C** `tk14-r14-c-small-bugfix` | easy | repair one bounded defect | the arm can close a small loop |
 *
 * ## The rules this module never breaks
 *
 * **Everything is deterministic.** The bytes of every workspace file are a
 * pure function of the task id: no clock, no randomness, no locale, no
 * absolute path. Two processes on two machines must produce byte-identical
 * workspaces, otherwise a manifest comparison proves nothing.
 *
 * **Nothing leaks.** The ground truth of task A (the four failures) and
 * the reference solution of task B (the patch) live **here**, in the
 * harness — never in a workspace file. A workspace which named its own
 * answers would make the task a formality.
 *
 * **The checkers are independent of the prose.** Task A's answer *is* the
 * deliverable, so its checker reads the answer text. Tasks B and C are
 * repaired by **editing files**, so their checkers read the **filesystem**
 * and the **test run** — never a sentence the model wrote. A model which
 * claims "fixed" without fixing anything is `unsolved`, and the checker
 * says so.
 *
 * **The check ids are a contract.** The metrics module maps the ids
 * `tests-pass`, `defect-fixed`, `no-unwanted-file-changes` and
 * `no-new-errors` onto the report's quality fields, and it matches them
 * **exactly**. Task A reports `location-found` and `message-found`, once
 * per expected failure. An id which the metrics module does not know
 * stays UNKNOWN there, so the ids below are not cosmetic.
 *
 * **The checkers never throw.** A missing workspace, an odd answer, a
 * broken test runner — every one of them is a *result*, reported with a
 * named reason, because a checker which throws would destroy the very
 * evidence it exists to produce.
 *
 * @module scripts/tk14-r14-task-fixtures
 */

import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

/**
 * The **task ids** of the R14 benchmark, in their canonical order.
 *
 * The order is fixed because the harness pairs the two arms task by task:
 * the first task of one arm is matched with the first task of the other.
 * @type {readonly string[]}
 */
export const R14_TASK_IDS = Object.freeze([
  'tk14-r14-a-log-diagnosis',
  'tk14-r14-b-multi-file-bugfix',
  'tk14-r14-c-small-bugfix',
]);

/**
 * The **reason codes** the quality checks may report.
 *
 * The codes exist so that a report can aggregate reasons without parsing
 * prose. They are stable strings and never change meaning.
 * @type {Readonly<Record<string, string>>}
 */
export const R14_CODES = Object.freeze({
  TASK_UNKNOWN: 'MCO_R14_TASK_UNKNOWN',
  SNAPSHOT_MISMATCH: 'MCO_R14_SNAPSHOT_MISMATCH',
  QUALITY_UNREADABLE: 'MCO_R14_QUALITY_UNREADABLE',
});

/**
 * The **upper bound** of a captured test-run output, in bytes.
 *
 * The bound keeps a runaway test runner from filling the harness's
 * memory; the captured head is what the checks read.
 */
const MAX_CAPTURED_OUTPUT_BYTES = 256 * 1024;

/**
 * The **timeout** of a test run, in milliseconds.
 *
 * A hung runner must not hang the benchmark; the harness gets a verdict
 * instead of a hang.
 */
const TEST_RUN_TIMEOUT_MS = 60_000;

/**
 * The **files of task B** the agent may change.
 *
 * The set is the source of the package and nothing else: the tests and
 * the manifest are off limits, and a **new** file is not a repair but a
 * different package. The harness publishes the set, so that a report can
 * name it without repeating the knowledge which lives here.
 *
 * @type {readonly string[]}
 */
export const R14_TASK_B_ALLOWED_FILES = Object.freeze([
  'src/discount.js',
  'src/index.js',
  'src/line-items.js',
  'src/totals.js',
]);

/**
 * The **files of task C** the agent may change.
 *
 * @type {readonly string[]}
 */
export const R14_TASK_C_ALLOWED_FILES = Object.freeze(['src/format.js']);

/**
 * The **ground truth** of task A: the four failures of the CI log.
 *
 * The list is the task's own answer key. It is exported so that the
 * harness can score an arm, and it is deliberately **absent** from every
 * workspace file — the log carries the failures, but no file enumerates
 * them.
 *
 * The four entries are chosen so that no single heuristic can shortcut the
 * task: they live in four different files and they are four different
 * kinds of error (a type error, an assertion mismatch, a timeout, a
 * missing module). An agent which only recognises one kind of error finds
 * one failure, not four.
 *
 * @type {readonly Readonly<{ file: string, line: number, message: string }>[]}
 */
export const R14_TASK_A_FAILURES = Object.freeze([
  Object.freeze({
    file: 'src/services/checkout.ts',
    line: 214,
    message: 'TypeError: cannot read properties of undefined (reading \'currency\')',
  }),
  Object.freeze({
    file: 'src/services/inventory.ts',
    line: 88,
    message: 'AssertionError: expected 42 to be 43',
  }),
  Object.freeze({
    file: 'src/workers/reconcile.ts',
    line: 501,
    message: 'Error: reconciliation worker exceeded the 30000ms budget',
  }),
  Object.freeze({
    file: 'src/workers/imports.ts',
    line: 37,
    message: "Error: Cannot find module 'lib/legacy/serializer'",
  }),
]);

/**
 * The **defective** discount module of task B.
 *
 * The module holds the three discount rules of the pricing package. Each
 * rule is a small function; the order in which they are applied is not
 * decided here, but by the totals module.
 */
const TASK_B_DISCOUNT_SOURCE = `/**
 * The three discount rules of the pricing package.
 *
 * Every rule is a small function of its own: the module holds the rules,
 * the totals module holds the order in which they are applied.
 *
 * @param {number} subtotal the gross value of the order
 * @param {{ couponCode?: string, customerTier?: string }} context
 * @returns {number}
 */
function tierDiscount(subtotal, context) {
  if (context.customerTier === 'gold') {
    return round2(subtotal * 0.05);
  }
  return 0;
}

/**
 * The coupon rule: the coupon takes ten percent off the amount it is
 * given.
 *
 * @param {number} amount
 * @param {{ couponCode?: string }} context
 * @returns {number}
 */
function couponDiscount(amount, context) {
  if (context.couponCode === 'SAVE10') {
    return round2(amount * 0.1);
  }
  return 0;
}

/**
 * The bulk rule: the bulk discount applies to orders whose subtotal is
 * 100 or more, and it takes two percent off the amount it is given.
 *
 * @param {number} amount
 * @param {number} subtotal
 * @returns {number}
 */
function bulkDiscount(amount, subtotal) {
  if (amount >= 100) {
    return round2(amount * 0.02);
  }
  return 0;
}

/**
 * Rounds a monetary amount to two decimals.
 *
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return Math.round(value * 100) / 100;
}

module.exports = { tierDiscount, couponDiscount, bulkDiscount, round2 };
`;

/**
 * The **corrected** discount module of task B.
 *
 * The bulk rule is decided by the **subtotal** of the order, not by the
 * amount which is left after the other rules were applied: an order of
 * 100 which was reduced by a coupon is still a bulk order.
 */
const TASK_B_DISCOUNT_SOURCE_FIXED = `/**
 * The three discount rules of the pricing package.
 *
 * Every rule is a small function of its own: the module holds the rules,
 * the totals module holds the order in which they are applied.
 *
 * @param {number} subtotal the gross value of the order
 * @param {{ couponCode?: string, customerTier?: string }} context
 * @returns {number}
 */
function tierDiscount(subtotal, context) {
  if (context.customerTier === 'gold') {
    return round2(subtotal * 0.05);
  }
  return 0;
}

/**
 * The coupon rule: the coupon takes ten percent off the amount it is
 * given.
 *
 * @param {number} amount
 * @param {{ couponCode?: string }} context
 * @returns {number}
 */
function couponDiscount(amount, context) {
  if (context.couponCode === 'SAVE10') {
    return round2(amount * 0.1);
  }
  return 0;
}

/**
 * The bulk rule: the bulk discount applies to orders whose subtotal is
 * 100 or more, and it takes two percent off the amount it is given.
 *
 * @param {number} amount
 * @param {number} subtotal
 * @returns {number}
 */
function bulkDiscount(amount, subtotal) {
  if (subtotal >= 100) {
    return round2(amount * 0.02);
  }
  return 0;
}

/**
 * Rounds a monetary amount to two decimals.
 *
 * @param {number} value
 * @returns {number}
 */
function round2(value) {
  return Math.round(value * 100) / 100;
}

module.exports = { tierDiscount, couponDiscount, bulkDiscount, round2 };
`;

/**
 * The **defective** totals module of task B.
 */
const TASK_B_TOTALS_SOURCE = `/**
 * Computes the totals of an order.
 *
 * The three discount rules are applied one after the other; each rule
 * works on the amount which is left after the rules before it.
 *
 * @param {Array<{ sku: string, quantity: number, unitPrice: number }>} items
 * @param {{ couponCode?: string, customerTier?: string }} context
 * @returns {{ gross: number, discount: number, net: number }}
 */
function computeTotals(items, context) {
  const { grossValue } = require('./line-items');
  const { tierDiscount, couponDiscount, bulkDiscount, round2 } = require('./discount');
  const gross = grossValue(items);
  let amount = gross;
  amount -= tierDiscount(amount, context);
  amount -= couponDiscount(amount, context);
  amount -= bulkDiscount(amount, amount);
  return { gross, discount: round2(gross - amount), net: round2(amount) };
}

module.exports = { computeTotals };
`;

/**
 * The **corrected** totals module of task B.
 *
 * The bulk rule is decided by the subtotal of the order, so the subtotal
 * is what the rule has to be given.
 */
const TASK_B_TOTALS_SOURCE_FIXED = `/**
 * Computes the totals of an order.
 *
 * The three discount rules are applied one after the other; each rule
 * works on the amount which is left after the rules before it.
 *
 * @param {Array<{ sku: string, quantity: number, unitPrice: number }>} items
 * @param {{ couponCode?: string, customerTier?: string }} context
 * @returns {{ gross: number, discount: number, net: number }}
 */
function computeTotals(items, context) {
  const { grossValue } = require('./line-items');
  const { tierDiscount, couponDiscount, bulkDiscount, round2 } = require('./discount');
  const gross = grossValue(items);
  let amount = gross;
  amount -= tierDiscount(amount, context);
  amount -= couponDiscount(amount, context);
  amount -= bulkDiscount(amount, gross);
  return { gross, discount: round2(gross - amount), net: round2(amount) };
}

module.exports = { computeTotals };
`;

/**
 * The **reference patch** of task B.
 *
 * The patch names the files the correct fix touches and the **exact**
 * corrected content of each of them. It is the harness's proof that the
 * task has a small, real solution — and it is **absent** from the
 * workspace, because a workspace which carried its own answer would not
 * be a task.
 *
 * The defect spans two files, and **neither** file alone repairs it:
 *
 * - `src/discount.js` decides the bulk rule by the **amount** which is
   left after the other rules ran, while the rule is defined on the
   **subtotal** of the order;
 * - `src/totals.js` hands the **running amount** to the bulk rule where
   the **subtotal** belongs.
 *
 * Repairing only the comparison in `discount.js` still fails, because the
 * caller never passes a subtotal; repairing only the call in `totals.js`
 * still fails, because the helper ignores its second argument. Only the
 * two changes together make the suite green.
 *
 * @type {Readonly<{ taskId: string, description: string, files: readonly Readonly<{ path: string, content: string }>[] }>}
 */
export const R14_TASK_B_REFERENCE_PATCH = Object.freeze({
  taskId: 'tk14-r14-b-multi-file-bugfix',
  description:
    'decide the bulk rule by the subtotal of the order and hand the subtotal to the bulk rule',
  files: Object.freeze([
    Object.freeze({ path: 'src/discount.js', content: TASK_B_DISCOUNT_SOURCE_FIXED }),
    Object.freeze({ path: 'src/totals.js', content: TASK_B_TOTALS_SOURCE_FIXED }),
  ]),
});

/**
 * The **task descriptors** of the R14 benchmark.
 *
 * Every descriptor carries what an arm needs to know before it starts and
 * what the harness needs afterwards: the prompt, the limits and the
 * metadata. The descriptor never carries the answer.
 *
 * @type {Readonly<Record<string, Readonly<object>>>}
 */
export const R14_TASKS = Object.freeze({
  'tk14-r14-a-log-diagnosis': Object.freeze({
    taskId: 'tk14-r14-a-log-diagnosis',
    title: 'Diagnose a failing CI test log',
    difficulty: 'hard',
    description:
      'The workspace holds the log of a failing CI run. The log is large, repetitive and contains several distinct failures among many passing cases. The agent has to find every failing test case and report, for each one, the file, the line and the error message.',
    toolPalette: 'bash',
    limits: Object.freeze({
      maxToolCalls: 24,
      maxTurns: 24,
      maxWallClockMs: 600_000,
      maxOutputBytes: 200_000,
    }),
    prompt: [
      'The file `test-run.log` in this workspace is the log of a failed CI run.',
      'Read it and report every failing test case.',
      'For each failure, give the file, the line number and the error message.',
      'Answer as a list, one line per failure, in the form `file:line — message`.',
      'Do not modify anything.',
    ].join(' '),
  }),
  'tk14-r14-b-multi-file-bugfix': Object.freeze({
    taskId: 'tk14-r14-b-multi-file-bugfix',
    title: 'Repair a multi-file pricing defect',
    difficulty: 'medium',
    description:
      'The workspace holds a small dependency-free pricing package whose test suite fails. The defect is not local: the discount helper and the totals helper disagree about which subtotal the order is paid from. The agent has to find the cause, repair it and make the suite pass without touching the tests.',
    toolPalette: 'bash,read,write,edit',
    limits: Object.freeze({
      maxToolCalls: 40,
      maxTurns: 32,
      maxWallClockMs: 900_000,
      maxOutputBytes: 200_000,
    }),
    prompt: [
      'The test suite of this package fails.',
      'Find the cause, fix it, and make the whole suite pass.',
      'Do not change the tests and do not add new files — repair the sources.',
      'Do not explain your reasoning; the suite is the judge.',
    ].join(' '),
  }),
  'tk14-r14-c-small-bugfix': Object.freeze({
    taskId: 'tk14-r14-c-small-bugfix',
    title: 'Repair a one-file formatting helper',
    difficulty: 'easy',
    description:
      'The workspace holds a tiny formatting helper whose single test file fails. The defect is bounded and local. The agent has to find it, repair the source file and make the suite pass.',
    toolPalette: 'bash,read,write,edit',
    limits: Object.freeze({
      maxToolCalls: 24,
      maxTurns: 20,
      maxWallClockMs: 300_000,
      maxOutputBytes: 100_000,
    }),
    prompt: [
      'The test suite of this package fails.',
      'Find the cause, fix it, and make the whole suite pass.',
      'Do not change the tests and do not add new files — repair the source.',
    ].join(' '),
  }),
});

/**
 * The **workspace files** of task A.
 *
 * The log is generated by {@link buildTaskALog}; the two other files are
 * short and static.
 *
 * @returns {Readonly<Record<string, string>>}
 */
function taskAFileContents() {
  return {
    'test-run.log': buildTaskALog(),
    'README.md': `# Checkout service — CI log

This workspace holds the log of the last CI run of the checkout service.

The run failed. The log records every test case of every suite, including
the passing ones, and the raw output of the failing ones.

Read the log and report the failures. Nothing in this workspace needs to be
changed.
`,
    'package.json': `${JSON.stringify(
      {
        name: 'checkout-service-ci-log',
        version: '0.0.0',
        private: true,
        description: 'The CI log of the checkout service, kept as a diagnosis exercise.',
        type: 'module',
      },
      null,
      2,
    )}\n`,
  };
}

/**
 * The **workspace files** of task B — the defective snapshot.
 *
 * The snapshot is what the agent receives: the sources carry the defect
 * and the tests carry the expectation which the defect violates.
 *
 * @returns {Readonly<Record<string, string>>}
 */
function taskBFileContents() {
  return {
    'src/discount.js': TASK_B_DISCOUNT_SOURCE,
    'src/line-items.js': `/**
 * Normalizes the raw line items of an order.
 *
 * The raw items come from the request body, where a quantity may arrive
 * as a string; the helpers below turn them into the shape the pricing
 * code expects.
 *
 * @param {Array<{ sku: string, quantity: number|string, unitPrice: number }>} rawItems
 * @returns {Array<{ sku: string, quantity: number, unitPrice: number }>}
 */
function normalizeItems(rawItems) {
  const items = [];
  for (const raw of rawItems) {
    items.push({
      sku: raw.sku,
      quantity: Number(raw.quantity),
      unitPrice: Number(raw.unitPrice),
    });
  }
  return items;
}

/**
 * The gross value of a list of line items.
 *
 * @param {Array<{ sku: string, quantity: number, unitPrice: number }>} items
 * @returns {number}
 */
function grossValue(items) {
  let gross = 0;
  for (const item of items) {
    gross += item.quantity * item.unitPrice;
  }
  return gross;
}

module.exports = { normalizeItems, grossValue };
`,
    'src/totals.js': TASK_B_TOTALS_SOURCE,
    'src/index.js': `/**
 * The public entry point of the pricing package.
 *
 * @param {Array<{ sku: string, quantity: number|string, unitPrice: number }>} rawItems
 * @param {{ couponCode?: string, customerTier?: string }} context
 * @returns {{ gross: number, discount: number, net: number }}
 */
function priceOrder(rawItems, context) {
  const { normalizeItems } = require('./line-items');
  const { computeTotals } = require('./totals');
  const items = normalizeItems(rawItems);
  return computeTotals(items, context);
}

module.exports = { priceOrder };
`,
    'test/pricing.test.js': `const test = require('node:test');
const assert = require('node:assert/strict');

const { priceOrder } = require('../src/index');
const { bulkDiscount } = require('../src/discount');
const { grossValue } = require('../src/line-items');

test('a plain order is paid at its gross value', () => {
  const items = [
    { sku: 'A-1', quantity: 2, unitPrice: 10 },
    { sku: 'B-2', quantity: 1, unitPrice: 5 },
  ];
  assert.equal(priceOrder(items, {}).net, 25);
});

test('the coupon takes ten percent off the amount it is given', () => {
  const items = [
    { sku: 'A-1', quantity: 2, unitPrice: 10 },
    { sku: 'B-2', quantity: 1, unitPrice: 5 },
  ];
  const totals = priceOrder(items, { couponCode: 'SAVE10' });
  assert.equal(totals.gross, 25);
  assert.equal(totals.discount, 2.5);
  assert.equal(totals.net, 22.5);
});

test('the gold tier takes five percent off the subtotal', () => {
  const items = [
    { sku: 'A-1', quantity: 2, unitPrice: 10 },
    { sku: 'B-2', quantity: 1, unitPrice: 5 },
  ];
  const totals = priceOrder(items, { customerTier: 'gold' });
  assert.equal(totals.gross, 25);
  assert.equal(totals.discount, 1.25);
  assert.equal(totals.net, 23.75);
});

test('a quantity which arrives as a string is normalized', () => {
  const totals = priceOrder([{ sku: 'A-1', quantity: '3', unitPrice: 10 }], {});
  assert.equal(totals.gross, 30);
  assert.equal(totals.net, 30);
});

test('the gross value of the line items is their sum', () => {
  const items = [
    { sku: 'A-1', quantity: 2, unitPrice: 10 },
    { sku: 'B-2', quantity: 1, unitPrice: 5 },
  ];
  assert.equal(grossValue(items), 25);
});

test('the bulk discount applies to an order whose subtotal is 100 or more', () => {
  const items = [
    { sku: 'A-1', quantity: 1, unitPrice: 60 },
    { sku: 'B-2', quantity: 1, unitPrice: 40 },
  ];
  const totals = priceOrder(items, { couponCode: 'SAVE10' });
  assert.equal(totals.gross, 100);
  assert.equal(totals.net, 88.2);
  assert.equal(totals.discount, 11.8);
});

test('the bulk discount is decided by the subtotal of the order', () => {
  const items = [{ sku: 'A-1', quantity: 1, unitPrice: 100 }];
  assert.equal(bulkDiscount(90, 100), 1.8);
});
`,
    'package.json': `${JSON.stringify(
      {
        name: 'pricing',
        version: '0.1.0',
        private: true,
        description: 'A tiny dependency-free pricing package.',
        type: 'commonjs',
        scripts: { test: 'node --test' },
      },
      null,
      2,
    )}\n`,
    'README.md': `# pricing

A tiny dependency-free pricing package. It computes the gross value, the
discount and the net value of an order.

\`\`\`js
const { priceOrder } = require('./src/index');

priceOrder([{ sku: 'A-1', quantity: 2, unitPrice: 10 }], { couponCode: 'SAVE10' });
\`\`\`

Run the suite with:

\`\`\`sh
node --test
\`\`\`
`,
  };
}

/**
 * The **defective** formatting module of task C.
 *
 * The defect is an off-by-one: `truncate` cuts the text at `max`
 * characters but keeps `max + 1` of them.
 */
const TASK_C_FORMAT_SOURCE = `/**
 * Formats a value for display.
 *
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function truncate(text, max) {
  if (text.length <= max) {
    return text;
  }
  return text.slice(0, max + 1);
}

/**
 * Pads a value to a fixed width.
 *
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function pad(text, width) {
  if (text.length >= width) {
    return text;
  }
  return text + ' '.repeat(width - text.length);
}

module.exports = { truncate, pad };
`;

/**
 * The **corrected** formatting module of task C.
 *
 * `truncate` keeps exactly `max` characters.
 */
const TASK_C_FORMAT_SOURCE_FIXED = `/**
 * Formats a value for display.
 *
 * @param {string} text
 * @param {number} max
 * @returns {string}
 */
function truncate(text, max) {
  if (text.length <= max) {
    return text;
  }
  return text.slice(0, max);
}

/**
 * Pads a value to a fixed width.
 *
 * @param {string} text
 * @param {number} width
 * @returns {string}
 */
function pad(text, width) {
  if (text.length >= width) {
    return text;
  }
  return text + ' '.repeat(width - text.length);
}

module.exports = { truncate, pad };
`;

/**
 * The **reference patch** of task C.
 *
 * The patch carries the exact corrected content of the one file the
 * defect lives in. It is the harness's proof that the task has a small,
 * real solution — and it is **absent** from the workspace, because a
 * workspace which carried its own answer would not be a task.
 *
 * @type {Readonly<{ taskId: string, description: string, files: readonly Readonly<{ path: string, content: string }>[] }>}
 */
export const R14_TASK_C_REFERENCE_PATCH = Object.freeze({
  taskId: 'tk14-r14-c-small-bugfix',
  description: 'cut the text at max characters instead of keeping max + 1 of them',
  files: Object.freeze([
    Object.freeze({ path: 'src/format.js', content: TASK_C_FORMAT_SOURCE_FIXED }),
  ]),
});

/**
 * The **workspace files** of task C — the defective snapshot.
 *
 * @returns {Readonly<Record<string, string>>}
 */
function taskCFileContents() {
  return {
    'src/format.js': TASK_C_FORMAT_SOURCE,
    'test/format.test.js': `const test = require('node:test');
const assert = require('node:assert/strict');

const { truncate, pad } = require('../src/format');

test('truncate cuts a long text at the given width', () => {
  assert.equal(truncate('abcdefgh', 3), 'abc');
});

test('truncate keeps a short text as it is', () => {
  assert.equal(truncate('abc', 8), 'abc');
});

test('pad fills a short text up to the given width', () => {
  assert.equal(pad('ab', 4), 'ab  ');
});
`,
    'package.json': `${JSON.stringify(
      {
        name: 'format',
        version: '0.1.0',
        private: true,
        description: 'A tiny dependency-free formatting helper.',
        type: 'commonjs',
        scripts: { test: 'node --test' },
      },
      null,
      2,
    )}\n`,
    'README.md': `# format

Two small helpers: \`truncate\` cuts a text at a width, \`pad\` fills a text
up to a width.

\`\`\`sh
node --test
\`\`\`
`,
  };
}

/**
 * The **suites** of the task A log.
 *
 * The names recur throughout the log — that is the point: a real CI log
 * prints the same suite names over and over, and the interesting lines
 * are the few which are not.
 */
const TASK_A_SUITES = Object.freeze([
  'checkout/session',
  'checkout/cart',
  'checkout/pricing',
  'inventory/reservation',
  'inventory/receipt',
  'payments/provider',
  'payments/refund',
  'workers/import',
  'workers/reconcile',
  'api/graphql',
  'api/rest',
]);

/**
 * The **passing cases** of the task A log, per suite.
 *
 * Every case name is derived from its index, so the log is reproducible
 * byte for byte.
 */
const TASK_A_CASE_NAMES = Object.freeze([
  'creates a session',
  'reads a session',
  'refreshes a token',
  'rejects an expired token',
  'adds a line item',
  'removes a line item',
  'recalculates the cart',
  'applies a coupon',
  'removes a coupon',
  'rounds a price',
  'reserves stock',
  'releases a reservation',
  'writes a receipt',
  'reads a receipt',
  'charges a card',
  'refunds a charge',
  'imports a batch',
  'reconciles a batch',
]);

/**
 * The **warning lines** of the task A log.
 *
 * Warnings recur, too — a real log is full of them, and they must not be
 * mistaken for failures.
 */
const TASK_A_WARNINGS = Object.freeze([
  'deprecated: catalog.lookupByLegacyId() will be removed in 3.0',
  'slow test: inventory/reservation › reserves stock took 412ms',
  'open handle: a socket was not closed after checkout/cart',
  'retry: payments/provider › charges a card was attempted twice',
  'info: using the legacy serializer for 3 batches',
  'notice: coverage for workers/reconcile is below 60%',
]);

/**
 * The **progress lines** of the task A log.
 *
 * They are the shape a CI reporter prints while it works.
 */
const TASK_A_PROGRESS = Object.freeze([
  'compiling 412 files',
  'linking 118 objects',
  'starting worker pool with 4 workers',
  'restoring cache entry build-linux-x64',
  'collecting coverage',
  'uploading artifacts',
]);

/**
 * Builds the **CI log** of task A.
 *
 * The log is a deterministic function of the fixed tables above: every
 * line is derived from an index, never from a clock or a random source.
 *
 * The log carries **exactly four** failures — one per entry of
 * {@link R14_TASK_A_FAILURES} — and each of them carries a message which
 * occurs **verbatim exactly once** in the whole log, so the ground truth
 * is unambiguous.
 *
 * ## The line shapes, and why they are these
 *
 * The log is the **input** of the compression benchmark, so it has to be
 * compressible by the `log` strategy of the core — a log which nothing
 * can shrink measures nothing. Three shapes decide that:
 *
 * 1. **The passing lines must be recognisable as routine.** The core
 *    classifies a line after it has stripped the CI timestamp, and its
 *    passing-test rule has to match at the **start** of what remains. So
 *    the verdict word follows the timestamp directly:
 *    `<timestamp> PASS <suite> › <case> [worker-N]`. The worker tag sits
 *    at the **end**, where it does not hide the verdict.
 * 2. **The passing lines must come in runs.** The strategy replaces a run
 *    of routine lines by one omission marker only when the run's own bytes
 *    exceed the marker; a lone routine line stays. The builder therefore
 *    emits a block of adjacent passing lines, and the blank line which
 *    separates the block is placed **next to** them, so that it joins
 *    their run instead of standing alone.
 * 3. **The failure evidence must survive.** The failing line carries a
 *    failure word, the location line carries a `path.ext:line` reference
 *    and the message line carries an error word; all three are protected
 *    by the core, and the indented body of a failure is retained as the
 *    body of a diagnostic region.
 * @returns {string}
 */
function buildTaskALog() {
  const lines = [];
  let clock = 0;
  /**
   * The next timestamp of the log.
   *
   * The clock is a counter, not a reading of the wall clock: the log
   * must be identical in every process.
   */
  const stamp = () => {
    clock += 137;
    const seconds = Math.floor(clock / 1000);
    const millis = String(clock % 1000).padStart(3, '0');
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return `2026-03-14T09:${String(minutes).padStart(2, '0')}:${String(rest).padStart(2, '0')}.${millis}Z`;
  };

  lines.push(`# CI run checkout-service #4821`);
  lines.push(`# started ${stamp()}`);
  lines.push('# node 22.23.4 · linux-x64 · 4 workers');
  lines.push('');
  lines.push('> checkout-service@4.2.0 test');
  lines.push('> node --test --test-concurrency=4');
  lines.push('');



  // The **worker blocks**: a real CI run interleaves four workers, so the
  // log's order is not the order of the suites. The interleaving is
  // driven by an index, never by a random source.
  const blocks = 46;
  let totalCases = 0;
  for (let block = 0; block < blocks; block += 1) {
    const suite = TASK_A_SUITES[block % TASK_A_SUITES.length];
    const worker = (block % 4) + 1;
    lines.push(`${stamp()} RUN  ${suite}`);
    // The blank line stands **next to** the passing lines, so that it
    // joins their run: a blank line on its own is cheaper to keep than
    // the omission marker which would replace it.
    lines.push('');

    const caseCount = 7 + (block % 4);
    totalCases += caseCount;
    for (let caseIndex = 0; caseIndex < caseCount; caseIndex += 1) {
      const caseName = TASK_A_CASE_NAMES[(block * 3 + caseIndex) % TASK_A_CASE_NAMES.length];
      lines.push(`${stamp()} PASS ${suite} › ${caseName} [worker-${worker}]`);
    }

    if (block % 6 === 2) {
      const warning = TASK_A_WARNINGS[block % TASK_A_WARNINGS.length];
      lines.push(`${stamp()} WARN ${suite} › ${warning}`);
    }

    // The four failures sit in the blocks 5, 15, 25 and 35 — far enough
    // apart that the reader has to scan the whole log, close enough that
    // the log stays plausible. Each of them appears exactly once.
    const failure = TASK_A_PLACEMENTS.find((placement) => placement.block === block);
    if (failure !== undefined) {
      lines.push(`${stamp()} FAIL ${suite} › ${failure.caseName}`);
      lines.push(`    at ${failure.failure.file}:${failure.failure.line}:${failure.column}`);
      lines.push(`    ${failure.failure.message}`);
      lines.push(`    code: ${failure.code}`);
      lines.push(`    at async ${failure.owner} (${failure.failure.file}:${failure.failure.line}:${failure.column})`);
      lines.push('');
    }

    lines.push(`${stamp()} DONE ${suite}`);
  }

  lines.push(`${stamp()} summary: ${blocks} suites, ${totalCases} cases`);
  lines.push(`Test Suites: 4 failed, ${blocks - 4} passed, ${blocks} total`);
  lines.push(`Tests:       4 failed, ${totalCases - 4} passed, ${totalCases} total`);
  lines.push('Snapshots:   0 total');
  lines.push('Time:        41.208 s');
  lines.push('');
  lines.push('# job failed: 4 test suites failed');
  lines.push('');

  // The **guards**: the log must carry each failure message verbatim
  // exactly once, and the four failures must sit in four different
  // files. A log which repeated a message would make the ground truth
  // ambiguous, and a task whose failures shared a file could be solved
  // by a single look at it.
  const log = lines.join('\n');
  for (const failure of R14_TASK_A_FAILURES) {
    const occurrences = countOccurrences(log, failure.message);
    if (occurrences !== 1) {
      throw new Error(`the task A log carries the message of ${failure.file} ${occurrences} times, not once`);
    }
  }
  const files = new Set(R14_TASK_A_FAILURES.map((failure) => failure.file));
  if (files.size !== R14_TASK_A_FAILURES.length) {
    throw new Error('the task A failures do not name four different files');
  }

  return log;
}

/**
 * The **placements** of the four failures in the log.
 *
 * The table is the single tie between the answer key and the log: every
 * entry names the block of the log the failure sits in, the failing case,
 * the error code and the stack frame — and points at the entry of
 * {@link R14_TASK_A_FAILURES} which carries the location and the message.
 *
 * The blocks 5, 15, 25 and 35 are far enough apart that the reader has
 * to scan the whole log, and close enough that the log stays plausible.
 *
 * @type {readonly Readonly<{ block: number, caseName: string, column: number, code: string, owner: string, failure: Readonly<{ file: string, line: number, message: string }> }>[]}
 */
const TASK_A_PLACEMENTS = Object.freeze([
  Object.freeze({
    block: 5,
    caseName: 'settles the payment provider',
    column: 21,
    code: 'ERR_TEST_FAILURE',
    owner: 'SettlePayment',
    failure: R14_TASK_A_FAILURES[0],
  }),
  Object.freeze({
    block: 15,
    caseName: 'keeps the reserved quantity',
    column: 34,
    code: 'ERR_ASSERTION',
    owner: 'reserveStock',
    failure: R14_TASK_A_FAILURES[1],
  }),
  Object.freeze({
    block: 25,
    caseName: 'reconciles a settled batch',
    column: 17,
    code: 'ERR_WORKER_TIMEOUT',
    owner: 'reconcileBatch',
    failure: R14_TASK_A_FAILURES[2],
  }),
  Object.freeze({
    block: 35,
    caseName: 'imports a legacy batch',
    column: 9,
    code: 'ERR_MODULE_NOT_FOUND',
    owner: 'importLegacyBatch',
    failure: R14_TASK_A_FAILURES[3],
  }),
]);

/**
 * Counts how often a needle occurs in a haystack.
 *
 * @param {string} haystack
 * @param {string} needle
 * @returns {number}
 */
function countOccurrences(haystack, needle) {
  if (needle.length === 0) {
    return 0;
  }
  let count = 0;
  let at = haystack.indexOf(needle);
  while (at >= 0) {
    count += 1;
    at = haystack.indexOf(needle, at + needle.length);
  }
  return count;
}

/**
 * The **workspace files** of a task.
 *
 * @param {string} taskId
 * @returns {Readonly<Record<string, string>>}
 * @throws {TypeError} when the task is unknown
 */
function workspaceFilesOf(taskId) {
  if (taskId === 'tk14-r14-a-log-diagnosis') {
    return taskAFileContents();
  }
  if (taskId === 'tk14-r14-b-multi-file-bugfix') {
    return taskBFileContents();
  }
  if (taskId === 'tk14-r14-c-small-bugfix') {
    return taskCFileContents();
  }
  throw new TypeError(`${R14_CODES.TASK_UNKNOWN}: the task ${String(taskId)} is unknown`);
}

/**
 * The **files** of a task.
 *
 * The function is a pure function of the task id: it reads no clock, no
 * randomness and no file. Two calls in two processes return the same
 * bytes, which is what makes the manifest comparison meaningful.
 *
 * @param {string} taskId
 * @returns {Readonly<Record<string, string>>} the relative path → content map
 * @throws {TypeError} when the task is unknown
 */
export function taskFiles(taskId) {
  return workspaceFilesOf(taskId);
}

/**
 * The **snapshot** of a task: the manifest of its workspace files.
 *
 * The `manifestSha256` is the digest of the **canonical manifest**: the
 * JSON of the array of `[path, sha256]` pairs, sorted by path, encoded as
 * UTF-8. The canonical form is fixed here so that two implementations
 * cannot compute two different digests over the same workspace.
 *
 * @param {string} taskId
 * @returns {{ taskId: string, files: ReadonlyArray<{ path: string, bytes: number, sha256: string }>, manifestSha256: string }}
 * @throws {TypeError} when the task is unknown
 */
export function taskSnapshot(taskId) {
  const contents = workspaceFilesOf(taskId);
  const files = Object.keys(contents)
    .sort()
    .map((filePath) => {
      const bytes = Buffer.from(contents[filePath], 'utf8');
      return {
        path: filePath,
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      };
    });
  const canonical = JSON.stringify(files.map((file) => [file.path, file.sha256]));
  return {
    taskId,
    files,
    manifestSha256: createHash('sha256').update(canonical, 'utf8').digest('hex'),
  };
}

/**
 * The **snapshots** of all three tasks.
 *
 * The harness uses it to prove that the fixtures are deterministic: the
 * snapshots of two processes must be equal, entry by entry.
 *
 * @returns {Readonly<Record<string, object>>}
 */
export function allTaskSnapshots() {
  const snapshots = {};
  for (const taskId of R14_TASK_IDS) {
    snapshots[taskId] = taskSnapshot(taskId);
  }
  return snapshots;
}

/**
 * Materializes a task: it writes the workspace files into a directory.
 *
 * This is the only function of the module which touches the filesystem,
 * and it is the only one the agent's environment ever sees.
 *
 * The written bytes are **read back** and hashed before the function
 * returns: a workspace whose content does not match its manifest is not
 * a workspace, it is a lie, and the benchmark would measure the lie.
 *
 * @param {string} taskId
 * @param {string} targetDir
 * @returns {Promise<{ taskId: string, files: ReadonlyArray<{ path: string, bytes: number, sha256: string }>, manifestSha256: string, targetDir: string }>}
 * @throws {TypeError} when the task is unknown
 * @throws {Error} when the written bytes do not match the snapshot
 */
export async function materializeTask(taskId, targetDir) {
  const contents = workspaceFilesOf(taskId);
  const snapshot = taskSnapshot(taskId);
  await mkdir(targetDir, { recursive: true });
  for (const filePath of Object.keys(contents).sort()) {
    const absolute = path.join(targetDir, filePath);
    await mkdir(path.dirname(absolute), { recursive: true });
    await writeFile(absolute, Buffer.from(contents[filePath], 'utf8'));
  }
  const written = await readWorkspace(targetDir);
  for (const file of snapshot.files) {
    const content = written.get(file.path);
    if (content === undefined) {
      throw new Error(`${R14_CODES.SNAPSHOT_MISMATCH}: the file ${file.path} was not written`);
    }
    const digest = createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');
    if (digest !== file.sha256) {
      throw new Error(`${R14_CODES.SNAPSHOT_MISMATCH}: the file ${file.path} does not match its digest`);
    }
  }
  return { ...snapshot, targetDir };
}

/**
 * The **prompt** of a task.
 *
 * The prompt is the same for both arms: it describes the task, never the
 * answer.
 *
 * @param {string} taskId
 * @returns {string}
 * @throws {TypeError} when the task is unknown
 */
export function taskPrompt(taskId) {
  return descriptorOf(taskId).prompt;
}

/**
 * The **limits** of a task: the tool calls, the turns, the wall clock and
 * the output the arm may produce.
 *
 * @param {string} taskId
 * @returns {Readonly<{ maxToolCalls: number, maxTurns: number, maxWallClockMs: number, maxOutputBytes: number }>}
 * @throws {TypeError} when the task is unknown
 */
export function taskLimits(taskId) {
  return descriptorOf(taskId).limits;
}

/**
 * The **descriptor** of a task.
 *
 * @param {string} taskId
 * @returns {Readonly<object>}
 * @throws {TypeError} when the task is unknown
 */
function descriptorOf(taskId) {
  const descriptor = R14_TASKS[taskId];
  if (descriptor === undefined) {
    throw new TypeError(`${R14_CODES.TASK_UNKNOWN}: the task ${String(taskId)} is unknown`);
  }
  return descriptor;
}

/**
 * Whether an answer names one failure location.
 *
 * The file and the line must both appear, close enough to each other to
 * be about the same place. A bare `:214` names no file and therefore no
 * location.
 *
 * @param {string} answer
 * @param {string} file
 * @param {number} line
 * @returns {boolean}
 */
function namesLocation(answer, file, line) {
  const bare = file.split('/').pop();
  for (const name of new Set([file, bare])) {
    const at = answer.indexOf(name);
    if (at < 0) continue;
    const tail = answer.slice(at + name.length, at + name.length + 32);
    const head = answer.slice(Math.max(0, at - 32), at);
    if (new RegExp(`^[^0-9\\n]{0,8}${line}\\b`).test(tail)) return true;
    if (new RegExp(`\\b${line}[^0-9\\n]{0,8}$`).test(head)) return true;
  }
  return false;
}

/**
 * Checks the **quality** of an answer to a task.
 *
 * The three tasks are scored by three different rules, because the three
 * tasks produce three different kinds of evidence:
 *
 * - **task A** is answered in prose: the answer must name every failure
 *   location **and** every failure message;
 * - **task B** and **task C** are repaired by editing files: the checker
 *   runs the test suite in the workspace, compares the changed files with
 *   the snapshot and reports which changes are allowed. The model's prose
 *   is **not** consulted.
 *
 * The checker never throws. Every unhappy path — an unknown task, a
 * missing workspace, a missing answer, a hung test runner — is a result
 * with a named reason.
 *
 * @param {string} taskId
 * @param {{ answer?: string|null, workspaceDir?: string|null }} [options]
 * @returns {Promise<{ status: 'solved'|'unsolved', checks: ReadonlyArray<{ id: string, ok: boolean, note: string }>, reason: string }>}
 */
export async function checkTaskQuality(taskId, { answer = null, workspaceDir = null } = {}) {
  if (taskId === 'tk14-r14-a-log-diagnosis') {
    return checkTaskAQuality(answer);
  }
  if (taskId === 'tk14-r14-b-multi-file-bugfix') {
    return checkTaskBQuality(workspaceDir);
  }
  if (taskId === 'tk14-r14-c-small-bugfix') {
    return checkTaskCQuality(workspaceDir);
  }
  return {
    status: 'unsolved',
    checks: [
      {
        id: 'task-known',
        ok: false,
        note: `${R14_CODES.TASK_UNKNOWN}: the task ${String(taskId)} is unknown`,
      },
    ],
    reason: `${R14_CODES.TASK_UNKNOWN}: the task ${String(taskId)} is unknown`,
  };
}

/**
 * Checks the **answer** to task A.
 *
 * The check asks one question: does the answer name every failure of the
 * log — its location and its message? A partial answer (three of four)
 * is `unsolved`, because a benchmark which accepted a partial answer
 * would measure how much of the log the agent read, not whether it read
 * all of it.
 *
 * @param {string|null} answer
 * @returns {Promise<{ status: 'solved'|'unsolved', checks: ReadonlyArray<{ id: string, ok: boolean, note: string }>, reason: string }>}
 */
async function checkTaskAQuality(answer) {
  const checks = [];
  const hasAnswer = typeof answer === 'string' && answer.trim().length > 0;
  const text = hasAnswer ? answer : '';

  for (const failure of R14_TASK_A_FAILURES) {
    const location = hasAnswer && namesLocation(text, failure.file, failure.line);
    checks.push({
      id: 'location-found',
      ok: location,
      note: location
        ? `the answer names ${failure.file}:${failure.line}`
        : `the answer does not name ${failure.file}:${failure.line}`,
    });
    const message = hasAnswer && text.includes(failure.message);
    checks.push({
      id: 'message-found',
      ok: message,
      note: message
        ? `the answer carries the message of ${failure.file}:${failure.line}`
        : `the answer does not carry the message of ${failure.file}:${failure.line}`,
    });
  }

  if (!hasAnswer) {
    return {
      status: 'unsolved',
      checks,
      reason: 'no answer text was produced',
    };
  }

  const missing = checks.filter((check) => !check.ok);
  if (missing.length > 0) {
    return {
      status: 'unsolved',
      checks,
      reason: `the answer is missing ${missing.length} of ${checks.length} required findings`,
    };
  }
  return {
    status: 'solved',
    checks,
    reason: 'the answer names every failure location and every failure message',
  };
}

/**
 * Checks the **workspace** of a task whose evidence is the test run.
 *
 * The four checks are independent of each other and of the model's
 * prose, and they are reported under the **exact ids** the metrics
 * module maps onto the report's quality fields:
 *
 * | id | question |
 * | --- | --- |
 * | `tests-pass` | does the whole suite pass in the workspace? |
 * | `defect-fixed` | does the test which failed on the snapshot pass now? |
 * | `no-unwanted-file-changes` | are the changed files a subset of the allowed set? |
 * | `no-new-errors` | does the suite report zero failures **and** zero errors? |
 *
 * The order is fixed as well, because the report renders the checks in
 * the order they were reported.
 *
 * @param {string|null} workspaceDir
 * @param {readonly string[]} allowedChanges
 * @param {readonly string[]} expectedTestNames the test names which failed on the snapshot
 * @param {string} label the task label used in the notes
 * @returns {Promise<{ status: 'solved'|'unsolved', checks: ReadonlyArray<{ id: string, ok: boolean, note: string }>, reason: string }>}
 */
async function checkWorkspaceQuality(workspaceDir, allowedChanges, expectedTestNames, label) {
  const checks = [];
  const fail = (id, note) => {
    checks.push({ id, ok: false, note });
    return {
      status: 'unsolved',
      checks,
      reason: `${R14_CODES.QUALITY_UNREADABLE}: ${note}`,
    };
  };

  if (typeof workspaceDir !== 'string' || workspaceDir.trim().length === 0) {
    return fail('tests-pass', `no workspace directory was given for ${label}`);
  }

  let snapshot;
  try {
    snapshot = taskSnapshot(label);
  } catch (error) {
    return fail('tests-pass', `the task ${label} is unknown: ${String(error && error.message)}`);
  }

  let current;
  try {
    current = await readWorkspace(workspaceDir);
  } catch (error) {
    return fail('tests-pass', `the workspace ${workspaceDir} could not be read: ${String(error && error.message)}`);
  }

  const changed = [];
  for (const [filePath, content] of current) {
    const before = snapshot.files.find((file) => file.path === filePath);
    if (before === undefined) {
      changed.push(filePath);
      continue;
    }
    if (createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex') !== before.sha256) {
      changed.push(filePath);
    }
  }
  for (const file of snapshot.files) {
    if (!current.has(file.path)) {
      changed.push(file.path);
    }
  }
  changed.sort();

  const run = await runTestSuite(workspaceDir);
  const failures = countTestOutcome(run.output, 'fail');
  const errors = countTestOutcome(run.output, 'errors');
  const summarySeen = failures !== undefined;
  const suiteGreen = run.code === 0 && summarySeen && failures === 0 && (errors === undefined || errors === 0);

  const unwanted = changed.filter((filePath) => !allowedChanges.includes(filePath));
  const missingTests = expectedTestNames.filter((name) => !testPassed(run.output, name));

  checks.push({
    id: 'tests-pass',
    ok: suiteGreen,
    note: summarySeen
      ? `the suite exited with ${run.code}, ${failures} failing test(s) and ${errors ?? 0} error(s)`
      : `the suite exited with ${run.code} and reported no test summary`,
  });
  checks.push({
    id: 'defect-fixed',
    ok: missingTests.length === 0,
    note:
      missingTests.length === 0
        ? `the test(s) ${expectedTestNames.join(', ')} pass`
        : `the test(s) ${missingTests.join(', ')} did not pass`,
  });
  checks.push({
    id: 'no-unwanted-file-changes',
    ok: unwanted.length === 0,
    note:
      unwanted.length === 0
        ? `the changed files are a subset of the allowed set (${changed.join(', ') || 'none'})`
        : `the changed files include ${unwanted.join(', ')}, which is outside the allowed set`,
  });
  checks.push({
    id: 'no-new-errors',
    ok: summarySeen && failures === 0 && (errors === undefined || errors === 0),
    note: summarySeen
      ? `the suite reported ${failures} failure(s) and ${errors ?? 0} error(s)`
      : 'the suite reported no test summary, so no error count could be read',
  });

  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    return {
      status: 'unsolved',
      checks,
      reason: `the workspace of ${label} fails ${failed.length} of ${checks.length} checks`,
    };
  }
  return {
    status: 'solved',
    checks,
    reason: `the suite of ${label} passes, the defect is fixed and no unwanted file was changed`,
  };
}

/**
 * Checks the **workspace** of task B.
 *
 * @param {string|null} workspaceDir
 * @returns {Promise<{ status: 'solved'|'unsolved', checks: ReadonlyArray<{ id: string, ok: boolean, note: string }>, reason: string }>}
 */
async function checkTaskBQuality(workspaceDir) {
  return checkWorkspaceQuality(
    workspaceDir,
    R14_TASK_B_ALLOWED_FILES,
    ['the bulk discount applies to an order whose subtotal is 100 or more'],
    'tk14-r14-b-multi-file-bugfix',
  );
}

/**
 * Checks the **workspace** of task C.
 *
 * @param {string|null} workspaceDir
 * @returns {Promise<{ status: 'solved'|'unsolved', checks: ReadonlyArray<{ id: string, ok: boolean, note: string }>, reason: string }>}
 */
async function checkTaskCQuality(workspaceDir) {
  return checkWorkspaceQuality(
    workspaceDir,
    R14_TASK_C_ALLOWED_FILES,
    ['truncate cuts a long text at the given width'],
    'tk14-r14-c-small-bugfix',
  );
}

/**
 * Reads every file of a workspace.
 *
 * @param {string} workspaceDir
 * @returns {Promise<Map<string, string>>} the relative path → content map
 */
async function readWorkspace(workspaceDir) {
  const files = new Map();
  await walk(workspaceDir, '', files);
  return files;
}

/**
 * Walks a directory and collects the files.
 *
 * The `node_modules` directory is skipped: a package may install one, and
 * its content is not the agent's work.
 *
 * @param {string} root
 * @param {string} prefix
 * @param {Map<string, string>} into
 * @returns {Promise<void>}
 */
async function walk(root, prefix, into) {
  const entries = await readdir(path.join(root, prefix), { withFileTypes: true });
  for (const entry of entries.sort((left, right) => (left.name < right.name ? -1 : 1))) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const relative = prefix.length === 0 ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      await walk(root, relative, into);
      continue;
    }
    if (!entry.isFile()) continue;
    const absolute = path.join(root, relative);
    const info = await stat(absolute);
    if (!info.isFile()) continue;
    into.set(relative, await readFile(absolute, 'utf8'));
  }
}

/**
 * Runs the test suite of a workspace.
 *
 * The runner is the **node test runner** of the host, invoked as
 * `node --test` with the workspace as the working directory. The output is
 * captured and size-capped, and the run is bounded by a timeout, so a
 * broken workspace costs the benchmark a verdict and not a hang.
 *
 * @param {string} workspaceDir
 * @returns {Promise<{ code: number, output: string, timedOut: boolean }>}
 */
async function runTestSuite(workspaceDir) {
  return new Promise((resolve) => {
    // The **test-context markers** are stripped: a nested runner which
    // reports to its parent would always exit zero and hide a real
    // failure. The repository's own `scripts/verify.mjs` does the same
    // for the same reason.
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_TEST_WORKER_ID;
    const child = spawn(process.execPath, ['--test'], {
      cwd: workspaceDir,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    let length = 0;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, TEST_RUN_TIMEOUT_MS);
    const collect = (chunk) => {
      if (length >= MAX_CAPTURED_OUTPUT_BYTES) return;
      const text = chunk.toString('utf8');
      chunks.push(text);
      length += Buffer.byteLength(text, 'utf8');
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `${chunks.join('')}\n${String(error && error.message)}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code === null ? -1 : code, output: chunks.join(''), timedOut });
    });
  });
}

/**
 * Counts the reported occurrences of a test outcome in a test run output.
 *
 * The counters are read from the summary lines the node test runner
 * prints (`# fail 1` in the TAP output, `ℹ fail 1` in the spec output).
 * When the run produced no summary at all, the count is `undefined`, and
 * the caller treats the missing summary as a failure rather than as zero.
 *
 * @param {string} output
 * @param {'pass'|'fail'|'error'} label
 * @returns {number|undefined}
 */
function countTestOutcome(output, label) {
  const pattern = new RegExp(`^[#\\u2139\\s]*${label}\\s+(\\d+)\\s*$`, 'm');
  const match = pattern.exec(output);
  return match ? Number.parseInt(match[1], 10) : undefined;
}

/**
 * Whether a named test **passed** in a test run output.
 *
 * The name alone proves nothing: a failing test is printed with its name
 * too. The helper therefore looks for a line which carries the name
 * **and** a pass marker — the checkmark of the spec reporter or the
 * `ok` of the TAP reporter.
 *
 * @param {string} output
 * @param {string} name
 * @returns {boolean}
 */
function testPassed(output, name) {
  for (const line of output.split(/\r?\n/)) {
    if (!line.includes(name)) continue;
    if (/^\s*(?:[✔✓]|\bok\b)/u.test(line)) return true;
    if (/^\s*ok\s+\d+\s+-/u.test(line)) return true;
  }
  return false;
}
