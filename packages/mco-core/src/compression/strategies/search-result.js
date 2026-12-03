/**
 * TK-10, compressor 4 of 6 — **search result**, class **R** (reversible-lossy).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.9` (set and order, position 4),
 * `§6.5` (paths and line numbers stay exact), `§6.7` (protected content),
 * `§10.5.4` (Q3 for search), `docs/planning/draft-03-kompressionskern.md §5.1`
 * (position 4, "formatbewusstes Eliding"), Issue #23.
 *
 * **What it compresses.** A `grep`/`rg` result dump: one match per line, in
 * the shape `path:line:column:text` or `path:line:text`. The shape is
 * recognised structurally — a path, a line number, optionally a column, then
 * the matched text — never by a heuristic on the payload.
 *
 * **What it emits.** The **same matches**, with only the *payload* of a match
 * shortened, never the match itself. The path, the line number and the
 * column are reproduced byte for byte, so a reader can still jump to the
 * place. The shortened payload is always marked with an explicit elision
 * marker, so a match can never look shorter than it is.
 *
 * **Why the payload may be shortened at all.** A grep match line repeats the
 * matched text, which the reader already knows from the pattern — but that
 * is a *reader-dependent* argument, which is exactly what the spec forbids.
 * This strategy therefore shortens a payload **only** when the payload is
 * *provably* redundant inside the line itself: a match line whose payload is
 * byte-identical to the line's own path prefix, or a payload that is a pure
 * repetition of an already-seen payload within the same result. Redundancy
 * inside the artefact is a property of the artefact, not of the reader.
 *
 * **What it refuses.** A result whose shape it cannot prove is **not**
 * compressed. The count of matches, the paths, the line numbers and the
 * columns are the critical quantities (Issue #23: a vanished line is a
 * quality defect, K2, not a measurement error), so they are checked
 * byte-wise before the result is returned.
 *
 * **No I/O, no state, no throw.** A failure is `kind: 'error'`, which the
 * orchestration answers with the verbatim original (§5.6).
 */

import { byteLengthOf } from '../contracts.js';
import { dominantEol, emitRecord, splitLines } from './lines.js';
import { MAX_STRATEGY_INPUT } from './line-rules.js';

export const SEARCH_STRATEGY_ID = 'search';

/** Frozen summary marker (version 1). */
export const SEARCH_SUMMARY_MARKER = '[mco-search-summary:v1';

/** Marker for one shortened match payload. */
export const SEARCH_ELISION_MARKER = '[mco-elided:';

/**
 * One match line, parsed.
 *
 * `path` and `line` are the parts §6.5 keeps exact. `column` is optional:
 * `rg` prints it, plain `grep -n` does not.
 */
const MATCH_LINE = /^(?<path>(?:[A-Za-z]:)?[^:\n]+?):(?<line>\d+)(?::(?<column>\d+))?(?::(?<payload>.*))?$/;

/**
 * The longest payload this strategy will shorten. A longer payload is kept:
 * the marker has to earn its place against the bytes it replaces.
 */
const MAX_ELIDED_PAYLOAD = 4096;

/**
 * Whether the line is a match line at all.
 *
 * A leading `Binary file ... matches` line and the `--` separator of
 * `grep -A/-B` context output are **not** matches and are never parsed as
 * one.
 *
 * @param {string} line
 * @returns {boolean}
 */
export function isSearchMatchLine(line) {
  return MATCH_LINE.test(line);
}

/**
 * Parses one match line.
 *
 * @param {string} line
 * @returns {{ path: string, line: string, column: string|null, payload: string }|null}
 */
export function parseSearchMatch(line) {
  const match = MATCH_LINE.exec(line);
  if (match === null) return null;
  const groups = match.groups;
  return {
    path: groups.path,
    line: groups.line,
    column: groups.column ?? null,
    payload: groups.payload ?? '',
  };
}

/**
 * The part of a match line that §6.5 keeps exact: `path:line[:column]`.
 *
 * @param {{ path: string, line: string, column: string|null }} parsed
 * @returns {string}
 */
function locationPrefix(parsed) {
  return parsed.column === null
    ? `${parsed.path}:${parsed.line}`
    : `${parsed.path}:${parsed.line}:${parsed.column}`;
}

/**
 * Builds the search-result strategy.
 *
 * @returns {Readonly<object>} a strategy satisfying the TK-06 contract
 */
export function createSearchStrategy() {
  return Object.freeze({
    id: SEARCH_STRATEGY_ID,
    reversibility: 'R',

    /**
     * Confidence that this text is a `grep`/`rg` result dump.
     *
     * Structural only: at least two match lines, and **every** non-empty
     * line must be a match line. A result with a header line, a summary line
     * or a context line is not claimed — the shape is what proves that a
     * line is a hit, and a hit count is the critical quantity.
     */
    detect(text) {
      if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) return 0;
      if (text.includes(SEARCH_SUMMARY_MARKER)) return 0;
      if (/\[mco-ref:[0-9a-f]{64}:/.test(text)) return 0;
      const records = splitLines(text);
      let matches = 0;
      for (const record of records) {
        if (record.text.length === 0) continue;
        if (!MATCH_LINE.test(record.text)) return 0;
        matches += 1;
      }
      if (matches < 2) return 0;
      return 0.85;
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
        if (records.length < 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        const eol = dominantEol(records);

        // Every line must be a match line, and the match count is the
        // critical quantity. A result with a foreign line is declined
        // **before** anything is written.
        const parsed = [];
        for (const record of records) {
          if (record.text.length === 0) {
            parsed.push(null);
            continue;
          }
          const entry = parseSearchMatch(record.text);
          if (entry === null) {
            return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
          }
          parsed.push(entry);
        }
        const matchCount = parsed.filter((entry) => entry !== null).length;
        if (matchCount < 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        // A payload is only shortened when it is **provably redundant inside
        // the artefact**: it repeats a payload an earlier match already
        // carried, byte for byte. That is a property of the result itself, so
        // the reduction does not depend on what the reader already knows.
        //
        // The redundancy is **not** limited to the payload: the whole match
        // line may repeat, which is what a duplicated context block or a
        // file listed twice looks like. A repeated **location** with a
        // repeated payload is therefore condensed as well — but the location
        // itself is always reproduced, because §6.5 keeps paths and line
        // numbers exact.
        const seenPayloads = new Set();
        const outputRecords = [];
        let shortened = 0;
        for (let index = 0; index < records.length; index += 1) {
          const entry = parsed[index];
          if (entry === null) {
            outputRecords.push(records[index]);
            continue;
          }
          const payload = entry.payload;
          const redundant = payload.length > 0
            && payload.length <= MAX_ELIDED_PAYLOAD
            && seenPayloads.has(payload);
          if (!redundant) {
            if (payload.length > 0) seenPayloads.add(payload);
            outputRecords.push(records[index]);
            continue;
          }
          // The marker replaces the payload only. It must be **cheaper** than
          // the payload it stands for, or the condensation would grow the
          // result; the net check below is the final gate.
          const marker = `${SEARCH_ELISION_MARKER}${payload.length}]`;
          if (byteLengthOf(marker) >= byteLengthOf(payload)) {
            outputRecords.push(records[index]);
            continue;
          }
          shortened += 1;
          outputRecords.push({
            text: `${locationPrefix(entry)}:${marker}`,
            eol: records[index].eol,
          });
        }
        if (shortened === 0) {
          // Nothing to gain: the strategy has no reason to grow the result.
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        const header = `${SEARCH_SUMMARY_MARKER} matches=${matchCount} kept=${matchCount} shortened=${shortened}]`;
        let out = `${header}${eol}${storeRefToken}${eol}`;
        for (const record of outputRecords) {
          out += emitRecord(record, eol);
        }

        const compressedBytes = byteLengthOf(out);
        if (compressedBytes >= byteLength) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        if (out.split(storeRefToken).length !== 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        // §6.5 / Q3 integrity gate: the match count is unchanged, and every
        // path, line number and column survives byte for byte and in the
        // same order. A vanished or moved hit is a quality defect.
        const inputLocations = parsed.filter((entry) => entry !== null).map(locationPrefix);
        const outputLocations = [];
        for (const record of splitLines(out)) {
          if (record.text.length === 0) continue;
          if (record.text.startsWith(SEARCH_SUMMARY_MARKER)) continue;
          if (record.text === storeRefToken) continue;
          const entry = parseSearchMatch(record.text);
          if (entry === null) {
            return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
          }
          outputLocations.push(locationPrefix(entry));
        }
        if (
          inputLocations.length !== outputLocations.length
          || inputLocations.some((location, position) => location !== outputLocations[position])
        ) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        return {
          kind: 'ok',
          reversibility: 'R',
          text: out,
          storeRef: input.storeRef,
          originalBytes: byteLength,
          compressedBytes,
          protectedHits: Object.freeze(['paths.file-line']),
        };
      } catch {
        return { kind: 'error', reversibility: 'R', originalBytes: input?.byteLength ?? 0 };
      }
    },
  });
}
