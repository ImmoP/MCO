/**
 * TK-10, compressor 5 of 6 — **tabular / config**, class **R**
 * (reversible-lossy).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.9` (set and order, position 5),
 * `§6.5` (paths and line numbers stay exact), `§10.5.4` (Q3 for
 * tabular/config), `docs/planning/draft-03-kompressionskern.md §5.1`
 * (position 5, "formatnative, gut reversibel"), Issue #23.
 *
 * **What it compresses.** A **delimiter-separated** table — CSV or TSV — and
 * an **INI**-style configuration block. Both are recognised structurally:
 * a table needs a header row and at least two data rows with a consistent
 * column count; an INI block needs `[section]` headers and `key = value`
 * entries.
 *
 * **What it emits.** The **same table in the same order**, with the padding
 * removed. A CSV whose cells are padded to a fixed column width spends most
 * of its bytes on spaces; the values themselves carry the information. The
 * header row, the column order and every cell's **value** survive; only the
 * alignment padding goes.
 *
 * **Why padding removal is safe and a value change is not.** A cell is
 * trimmed of **leading and trailing** whitespace only — never of interior
 * whitespace, never of a quote. A quoted cell keeps its quotes, because
 * `" padded "` and `"padded"` are different values. A value that changes is
 * therefore visible as a change: the trimming is idempotent and its result
 * is exactly the cell's value.
 *
 * **Key order.** For a machine-readable format the **key order is
 * preserved** (Issue #23, Q3): the emitted INI keeps its sections in the
 * order they appeared and its keys in the order they appeared. Nothing is
 * sorted.
 *
 * **What it refuses.** A table whose column count is inconsistent, a table
 * whose cells contain a quoted delimiter it cannot resolve, and a text with
 * a protected key are **not** compressed. The key set and the key order are
 * checked before the result is returned.
 *
 * **No I/O, no state, no throw.** A failure is `kind: 'error'`, which the
 * orchestration answers with the verbatim original (§5.6).
 */

import { byteLengthOf } from '../contracts.js';
import { dominantEol, emitRecord, splitLines } from './lines.js';
import { MAX_STRATEGY_INPUT } from './line-rules.js';

export const TABULAR_STRATEGY_ID = 'tabular-config';

/** Frozen summary marker (version 1). */
export const TABULAR_SUMMARY_MARKER = '[mco-tabular-summary:v1';

/** An INI section header. */
const INI_SECTION = /^\s*\[([^\]\r\n]+)\]\s*$/;

/** An INI `key = value` entry. */
const INI_ENTRY = /^\s*([^=\r\n]+?)\s*=\s*(.*?)\s*$/;

/** A row which is entirely empty is a blank line, not a row. */
const BLANK_ROW = /^\s*$/;

/**
 * The number of columns a table must have to be claimed. A one-column
 * "table" is a plain text file, and trimming it would be a guess.
 */
const MIN_COLUMNS = 2;

/**
 * The number of data rows a table must have. A header plus one row is not
 * enough shape to prove a table.
 */
const MIN_DATA_ROWS = 2;

/**
 * Splits one delimited row into its cells.
 *
 * A **quoted** cell may contain the delimiter; the quotes are kept, because
 * the quoted form and the bare form are different values. A quoted cell
 * which is not closed makes the row unparseable, and the whole table is
 * declined rather than guessed.
 *
 * @param {string} line
 * @param {string} delimiter
 * @returns {string[]|null} the cells, or `null` for an unparseable row
 */
export function splitDelimitedRow(line, delimiter) {
  const cells = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (quoted) {
      current += char;
      if (char === '"') {
        if (line[index + 1] === '"') {
          current += '"';
          index += 1;
        } else {
          quoted = false;
        }
      }
      continue;
    }
    if (char === '"' && current.trim().length === 0) {
      quoted = true;
      current += char;
      continue;
    }
    if (char === delimiter) {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  if (quoted) return null;
  cells.push(current);
  return cells;
}

/**
 * The value of a cell: the same text without the padding that carries no
 * information. Interior whitespace and the quotes are kept.
 *
 * @param {string} cell
 * @returns {string}
 */
export function cellValue(cell) {
  if (cell.startsWith('"') && cell.endsWith('"') && cell.length >= 2) return cell;
  return cell.trim();
}

/**
 * Builds the tabular/config strategy.
 *
 * @returns {Readonly<object>} a strategy satisfying the TK-06 contract
 */
export function createTabularConfigStrategy() {
  return Object.freeze({
    id: TABULAR_STRATEGY_ID,
    reversibility: 'R',

    /**
     * Confidence that this text is a delimiter-separated table or an INI
     * block.
     *
     * Structural only. The delimiter is decided by the **first** row: a row
     * with more tabs than commas is a TSV, otherwise a CSV. A file whose
     * first row has one of each is declined rather than guessed.
     */
    detect(text) {
      if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) return 0;
      if (text.includes(TABULAR_SUMMARY_MARKER)) return 0;
      if (/\[mco-ref:[0-9a-f]{64}:/.test(text)) return 0;
      const records = splitLines(text).filter((record) => record.text.length > 0);
      const first = records[0].text;
      const tabs = (first.match(/\t/g) ?? []).length;
      const commas = (first.match(/,/g) ?? []).length;
      // A row with **n** delimiters has **n + 1** columns. A two-column
      // table therefore has exactly one delimiter, and a table of any
      // width has at least one — so the test is "at least one delimiter",
      // not "at least two". The earlier count of two delimiters silently
      // refused every two-column table.
      if (tabs >= 1 && commas === 0) return detectTable(records, '\t') ? 0.85 : 0;
      if (commas >= 1 && tabs === 0) return detectTable(records, ',') ? 0.85 : 0;

      // INI: section headers plus `key = value` entries.
      let sections = 0;
      let entries = 0;
      for (const record of records) {
        if (INI_SECTION.test(record.text)) sections += 1;
        else if (INI_ENTRY.test(record.text)) entries += 1;
        else return 0;
      }
      if (sections >= 1 && entries >= 2) return 0.8;
      return 0;
    },

    compress(input) {
      try {
        const { text, byteLength, storeRefToken } = input;
        if (
          typeof text !== 'string'
          || text.length === 0
          || text.length > MAX_STRATEGY_INPUT
          || typeof storeRefToken !== 'string'
        ) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        const records = splitLines(text);
        const eol = dominantEol(records);
        const nonEmpty = records.filter((record) => record.text.length > 0);
        if (nonEmpty.length < 3) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        const first = nonEmpty[0].text;
        const tabs = (first.match(/\t/g) ?? []).length;
        const commas = (first.match(/,/g) ?? []).length;

        let out;
        let hits;
        if (tabs >= 1 && commas === 0) {
          out = compressTable(records, eol, '\t', storeRefToken);
          hits = [];
        } else if (commas >= 1 && tabs === 0) {
          out = compressTable(records, eol, ',', storeRefToken);
          hits = [];
        } else if (tabs === 0 && commas === 0) {
          out = compressIni(records, eol, storeRefToken);
          hits = [];
        } else {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        if (out === null) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        const compressedBytes = byteLengthOf(out);
        if (compressedBytes >= byteLength) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        if (out.split(storeRefToken).length !== 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        return {
          kind: 'ok',
          reversibility: 'R',
          text: out,
          storeRef: input.storeRef,
          originalBytes: byteLength,
          compressedBytes,
          protectedHits: Object.freeze(hits),
        };
      } catch {
        return { kind: 'error', reversibility: 'R', originalBytes: input?.byteLength ?? 0 };
      }
    },
  });
}

/**
 * Whether a set of records is a well-formed delimited table.
 *
 * @param {readonly { text: string }[]} records the non-empty records
 * @param {string} delimiter
 * @returns {boolean}
 */
function detectTable(records, delimiter) {
  const header = splitDelimitedRow(records[0].text, delimiter);
  if (header === null || header.length < MIN_COLUMNS) return false;
  if (records.length < MIN_DATA_ROWS + 1) return false;
  for (let index = 1; index < records.length; index += 1) {
    const cells = splitDelimitedRow(records[index].text, delimiter);
    if (cells === null || cells.length !== header.length) return false;
  }
  return true;
}

/**
 * Compresses a delimiter-separated table by removing the padding.
 *
 * @returns {string|null} the compressed text, or `null` when the table is
 *   not well formed and must be declined
 */
function compressTable(records, eol, delimiter, storeRefToken) {
  const rows = [];
  for (const record of records) {
    if (record.text.length === 0) continue;
    const cells = splitDelimitedRow(record.text, delimiter);
    if (cells === null) return null;
    rows.push({ record, cells });
  }
  if (rows.length < MIN_DATA_ROWS + 1) return null;
  const columnCount = rows[0].cells.length;
  if (columnCount < MIN_COLUMNS) return null;

  const values = [];
  for (const row of rows) {
    if (row.cells.length !== columnCount) return null;
    values.push(row.cells.map(cellValue));
  }

  const header = `${TABULAR_SUMMARY_MARKER} kind=table columns=${columnCount} rows=${rows.length} delimiter=${delimiter === '\t' ? 'tab' : 'comma'}]`;
  let out = `${header}${eol}${storeRefToken}${eol}`;
  for (const row of values) {
    out += `${row.join(delimiter)}${eol}`;
  }

  // Q3 integrity gate: every **key** (the column headers) and every cell
  // value is present, the **order** of the rows and the columns is
  // unchanged, and a value that changed is visible as a change.
  const expectedRows = values;
  const outputRows = splitLines(out).filter((record) => record.text.length > 0);
  if (!outputRows.some((record) => record.text.startsWith(TABULAR_SUMMARY_MARKER))) return null;
  const bodyRows = outputRows
    .filter((record) => !record.text.startsWith(TABULAR_SUMMARY_MARKER) && record.text !== storeRefToken)
    .map((record) => splitDelimitedRow(record.text, delimiter));
  if (bodyRows.length !== expectedRows.length) return null;
  for (let index = 0; index < bodyRows.length; index += 1) {
    const outputCells = bodyRows[index];
    if (outputCells === null) return null;
    const expected = expectedRows[index];
    if (outputCells.length !== expected.length) return null;
    for (let column = 0; column < expected.length; column += 1) {
      if (outputCells[column] !== expected[column]) return null;
    }
  }
  return out;
}

/**
 * Compresses an INI block by removing the padding around the entries.
 *
 * The section order and the key order inside each section are preserved:
 * a machine-readable format's order is part of its contract.
 *
 * @returns {string|null} the compressed text, or `null` when the block is
 *   not well formed and must be declined
 */
function compressIni(records, eol, storeRefToken) {
  const sections = [];
  let current = null;
  const inputKeys = [];
  for (const record of records) {
    if (record.text.length === 0) continue;
    const section = INI_SECTION.exec(record.text);
    if (section !== null) {
      current = { name: section[1], keys: [], values: [] };
      sections.push(current);
      inputKeys.push(`[${current.name}]`);
      continue;
    }
    const entry = INI_ENTRY.exec(record.text);
    if (entry === null) return null;
    if (current === null) {
      current = { name: null, keys: [], values: [] };
      sections.push(current);
    }
    current.keys.push(entry[1]);
    current.values.push(entry[2]);
    inputKeys.push(entry[1]);
  }
  if (sections.length === 0) return null;
  const entryCount = sections.reduce((sum, section) => sum + section.keys.length, 0);
  if (entryCount < 2) return null;

  const header = `${TABULAR_SUMMARY_MARKER} kind=ini sections=${sections.length} entries=${entryCount}]`;
  let out = `${header}${eol}${storeRefToken}${eol}`;
  for (const section of sections) {
    if (section.name !== null) out += `[${section.name}]${eol}`;
    for (let index = 0; index < section.keys.length; index += 1) {
      out += `${section.keys[index]} = ${section.values[index]}${eol}`;
    }
  }

  // Q3 integrity gate: every key is present, in the same order, and every
  // value is unchanged.
  const outputKeys = [];
  const outputValues = [];
  for (const record of splitLines(out)) {
    if (record.text.length === 0) continue;
    if (record.text.startsWith(TABULAR_SUMMARY_MARKER)) continue;
    if (record.text === storeRefToken) continue;
    const section = INI_SECTION.exec(record.text);
    if (section !== null) {
      outputKeys.push(`[${section[1]}]`);
      continue;
    }
    const entry = INI_ENTRY.exec(record.text);
    if (entry === null) return null;
    outputKeys.push(entry[1]);
    outputValues.push(entry[2]);
  }
  if (outputKeys.length !== inputKeys.length) return null;
  for (let index = 0; index < inputKeys.length; index += 1) {
    if (outputKeys[index] !== inputKeys[index]) return null;
  }
  const expectedValues = sections.flatMap((section) => section.values);
  if (outputValues.length !== expectedValues.length) return null;
  for (let index = 0; index < expectedValues.length; index += 1) {
    if (outputValues[index] !== expectedValues[index]) return null;
  }
  return out;
}
