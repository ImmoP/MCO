/**
 * TK-14/R29 — MCO-V1: salience.
 *
 * **What a salient line is.** A line which carries a fact the agent cannot
 * afford to lose. MCO-V1 keeps two kinds:
 *
 * 1. **A diagnostic.** The line reports a failure, a stack frame, a
 *    `file:line` reference or a diff hunk. These are the lines the shared
 *    protection rules (`lineVerdict`) already protect — with one refinement:
 *    a line which the same module classifies as *routine* (a passing test,
 *    install chatter, a progress line) is not a diagnostic. Without that
 *    refinement every line of a passing test suite would be salient, because
 *    a test named "reports the syntax error" contains the word "error".
 * 2. **A numeric outlier.** In a table, the row whose value does not fit the
 *    column is the answer. The rule is Tukey's fence: a value above
 *    `Q3 + 3·IQR` (or below `Q1 − 3·IQR`) stands out from the rest of its
 *    column. When the column has no spread at all (`IQR = 0`), every value
 *    which differs from the median stands out.
 *
 * **Why the second rule exists.** The task of the table fixture is "find
 * every row whose ERROR_RATE is above 2 percent". No lexical match against
 * that sentence finds the row: the row does not contain the words "error
 * rate" and it does not contain the number 2. The row is found by its
 * *value*, and a value which is an outlier in its column is exactly what the
 * question asks for.
 *
 * **No invention.** The rule reads the document, not the task. It does not
 * guess which column the question is about and it does not look for a
 * threshold the user named; it reports the rows which stand out in their own
 * column. A question about a column without outliers simply finds nothing.
 *
 * **Deterministic and local.** Same lines, same flags — always.
 */

import { lineVerdict, routineClassOf } from '../compression/strategies/line-rules.js';

/** The smallest number of rows which makes a group of lines a table. */
export const V1_MIN_TABLE_ROWS = 8;

/** The smallest number of values which makes a column worth a fence. */
export const V1_MIN_COLUMN_VALUES = 8;

/** Tukey's multiplier for the outer fence. */
export const V1_FENCE_MULTIPLIER = 3;

/**
 * A line-number or label prefix a tool put in front of the line: `219:`,
 * `       3\t`, `#12 `.
 *
 * The shared routine classifier looks at the *beginning* of a line, and a
 * tool which numbered its output puts the number there. Without removing
 * that prefix every numbered "PASS" line would look like a diagnostic,
 * because the word "error" in a test name would no longer be preceded by
 * the "PASS" the classifier looks for.
 */
const LINE_NUMBER_PREFIX = /^\s*#?\d+(?::|\t| )/;

/**
 * The routine class of a line, with a tool's line-number prefix removed.
 *
 * @param {string} line
 * @returns {string|null}
 */
export function routineClassOfLine(line) {
  return routineClassOf(line.replace(LINE_NUMBER_PREFIX, ''));
}

/**
 * The diagnostic salience of every line.
 *
 * @param {readonly string[]} lineTexts
 * @returns {boolean[]}
 */
export function diagnosticSalience(lineTexts) {
  return lineTexts.map((text) => (
    lineVerdict(text).protected === true && routineClassOfLine(text) === null
  ));
}

/**
 * The whitespace separated fields of a line.
 *
 * @param {string} line
 * @returns {string[]}
 */
function fieldsOf(line) {
  const trimmed = line.trim();
  if (trimmed.length === 0) return [];
  return trimmed.split(/\s+/);
}

/**
 * A finite number, or `null`.
 *
 * @param {string} field
 * @returns {number|null}
 */
function numberOf(field) {
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(field)) return null;
  const value = Number(field);
  return Number.isFinite(value) ? value : null;
}

/**
 * The quantile of a sorted list, nearest rank.
 *
 * @param {readonly number[]} sorted
 * @param {number} fraction
 * @returns {number}
 */
function quantile(sorted, fraction) {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil(fraction * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index];
}

/**
 * The numeric outlier salience of every line.
 *
 * @param {readonly string[]} lineTexts
 * @returns {boolean[]}
 */
export function numericOutlierSalience(lineTexts) {
  const flags = new Array(lineTexts.length).fill(false);

  // The dominant group of equally shaped rows is the table. A document
  // without such a group has no columns and therefore no outliers.
  const groups = new Map();
  const fieldCounts = lineTexts.map((text) => fieldsOf(text).length);
  for (let index = 0; index < lineTexts.length; index += 1) {
    const count = fieldCounts[index];
    if (count < 2) continue;
    const group = groups.get(count) ?? [];
    group.push(index);
    groups.set(count, group);
  }
  let rows = [];
  for (const group of groups.values()) {
    if (group.length > rows.length) rows = group;
  }
  if (rows.length < V1_MIN_TABLE_ROWS) return flags;

  const columnCount = fieldCounts[rows[0]];
  for (let column = 0; column < columnCount; column += 1) {
    const values = [];
    const owners = [];
    for (const row of rows) {
      const fields = fieldsOf(lineTexts[row]);
      if (fields.length !== columnCount) continue;
      const value = numberOf(fields[column]);
      if (value === null) continue;
      values.push(value);
      owners.push(row);
    }
    if (values.length < V1_MIN_COLUMN_VALUES) continue;

    const sorted = [...values].sort((left, right) => left - right);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;
    const median = quantile(sorted, 0.5);

    for (let index = 0; index < values.length; index += 1) {
      const value = values[index];
      const outlier = iqr === 0
        ? value !== median
        : value > q3 + V1_FENCE_MULTIPLIER * iqr || value < q1 - V1_FENCE_MULTIPLIER * iqr;
      if (outlier) flags[owners[index]] = true;
    }
  }
  return flags;
}

/**
 * The salient lines of a document.
 *
 * @param {readonly string[]} lineTexts the line texts without their terminators
 * @returns {boolean[]} one flag per line
 */
export function salientLineFlags(lineTexts) {
  if (lineTexts.length === 0) return [];
  const diagnostic = diagnosticSalience(lineTexts);
  const numeric = numericOutlierSalience(lineTexts);
  return lineTexts.map((_, index) => diagnostic[index] === true || numeric[index] === true);
}
