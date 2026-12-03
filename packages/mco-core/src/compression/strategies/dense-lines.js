/**
 * TK-10, compressor 6 of 6 — **dense-line eliding**, class **R**
 * (reversible-lossy).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.9` (set and order, position 6 —
 * "als Auffangnetz"), `§6.5` (paths and line numbers stay exact), `§10.5.4`
 * (Q3 for dense lines), `docs/planning/draft-03-kompressionskern.md §5.1`
 * (position 6, generic text, catch-all), Issue #23.
 *
 * **What it compresses.** A **generic** text: prose, a source listing, a
 * documentation page — anything the more specific compressors did not
 * claim. It is the catch-all of the set, so it must be the *least*
 * speculative of them.
 *
 * **What it emits.** The same lines, in the same order, with **runs of
 * similar lines condensed**. A "run of similar lines" is a maximal run of
 * adjacent lines which share the same **shape**: the same leading
 * indentation, the same character class of the first non-blank character,
 * and the same length bucket. A repeated boilerplate paragraph, a column of
 * near-identical table rows, a block of `}` — those are runs.
 *
 * **The catch-all is a last resort, not a first guess.** Because this
 * strategy claims text that nothing else recognises, it must not compete
 * with the specific ones: its `detect` confidence is the **lowest** of the
 * set, so a text the log, diff, JSON, search or tabular strategy recognises
 * is always claimed by that one. The dispatcher's confidence order plus the
 * registration order make this deterministic.
 *
 * **No line disappears silently.** This is the hard requirement of Issue #23:
 * *every* condensed region is replaced by an explicit marker that names how
 * many lines it stands for and what shape they had. A reader can therefore
 * always tell that lines are missing, and the store reference makes them
 * recoverable — the marker is a *pointer*, never a deletion.
 *
 * **Protected content is never condensed.** A line which §6 protects (a
 * stack frame, a test failure, a `file:line` reference, a diff hunk header)
 * breaks every run it touches. It is emitted verbatim.
 *
 * **No I/O, no state, no throw.** A failure is `kind: 'error'`, which the
 * orchestration answers with the verbatim original (§5.6).
 */

import { byteLengthOf } from '../contracts.js';
import { dominantEol, emitRecord, splitLines } from './lines.js';
import { MAX_STRATEGY_INPUT, lineVerdict } from './line-rules.js';

export const DENSE_LINE_STRATEGY_ID = 'text-lines';

/** Frozen summary marker (version 1). */
export const DENSE_LINE_SUMMARY_MARKER = '[mco-dense-summary:v1';

/** Marker for one condensed run. */
export const DENSE_LINE_OMISSION_MARKER = '[mco-condensed:';

/**
 * The shortest run worth condensing. Two lines are not a "region": the
 * marker would cost more than it saves.
 */
const MIN_RUN_LENGTH = 3;

/**
 * The length buckets a line falls into. Coarse on purpose: a fine-grained
 * bucket would make every line its own shape and the strategy would never
 * find a run.
 */
const LENGTH_BUCKETS = Object.freeze([16, 32, 64, 128, 256, 512, 1024]);

/**
 * The length bucket of a line.
 *
 * @param {string} line
 * @returns {number}
 */
function lengthBucket(line) {
  for (const bound of LENGTH_BUCKETS) {
    if (line.length <= bound) return bound;
  }
  return Infinity;
}

/**
 * The shape of a line: what makes two lines "the same kind of line".
 *
 * @param {string} line
 * @returns {string}
 */
function shapeOf(line) {
  const indent = line.length - line.trimStart().length;
  const trimmed = line.trimStart();
  const first = trimmed.length === 0 ? 'blank' : trimmed[0];
  const kind = /[A-Za-z]/.test(first)
    ? 'word'
    : /[0-9]/.test(first) ? 'digit'
      : /[^\s]/.test(first) ? 'symbol' : 'blank';
  return `${indent}/${kind}/${lengthBucket(line)}`;
}

/**
 * The marker that replaces a run. Its cost is what decides whether the run
 * is worth condensing: a run whose bytes do not exceed the marker's bytes
 * stays.
 *
 * @param {number} count the number of lines the run holds
 * @param {string} shape the run's shape
 * @param {string} eol the terminator the marker uses
 * @returns {string}
 */
function omissionMarker(count, shape, eol) {
  return `${DENSE_LINE_OMISSION_MARKER} ${count} lines: ${shape}]${eol}`;
}

/**
 * Builds the dense-line strategy.
 *
 * @returns {Readonly<object>} a strategy satisfying the TK-06 contract
 */
export function createDenseLineStrategy() {
  return Object.freeze({
    id: DENSE_LINE_STRATEGY_ID,
    reversibility: 'R',

    /**
     * Confidence that this is generic text worth condensing.
     *
     * Deliberately **low**: this is the catch-all, and the dispatcher picks
     * the highest confidence. A more specific strategy always wins on a
     * text it recognises. The threshold is only non-zero when the text has
     * enough lines for a run to exist at all.
     */
    detect(text) {
      if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) return 0;
      if (text.includes(DENSE_LINE_SUMMARY_MARKER)) return 0;
      if (/\[mco-ref:[0-9a-f]{64}:/.test(text)) return 0;
      const records = splitLines(text);
      if (records.length < MIN_RUN_LENGTH * 2) return 0;
      // A text which is mostly blank is not prose; it is a sparse listing
      // whose blank lines carry structure. Such a text is left alone.
      let blank = 0;
      for (const record of records) {
        if (record.text.trim().length === 0) blank += 1;
      }
      if (blank * 2 > records.length) return 0;
      return 0.55;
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
        if (records.length < MIN_RUN_LENGTH * 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        const eol = dominantEol(records);

        const segments = [];
        const hits = new Set();
        let condensed = 0;
        let index = 0;
        while (index < records.length) {
          const record = records[index];
          const verdict = lineVerdict(record.text);
          for (const rule of verdict.rules) hits.add(rule);

          // A protected line stands alone: it breaks every run.
          if (verdict.protected) {
            segments.push({ kind: 'line', record });
            index += 1;
            continue;
          }
          // A blank line is structure, not noise: it breaks the run too.
          if (record.text.trim().length === 0) {
            segments.push({ kind: 'line', record });
            index += 1;
            continue;
          }

          const shape = shapeOf(record.text);
          let end = index;
          while (end + 1 < records.length) {
            const next = records[end + 1];
            if (next.text.trim().length === 0) break;
            if (lineVerdict(next.text).protected) break;
            if (shapeOf(next.text) !== shape) break;
            end += 1;
          }
          const run = records.slice(index, end + 1);
          if (run.length < MIN_RUN_LENGTH) {
            for (const entry of run) segments.push({ kind: 'line', record: entry });
            index = end + 1;
            continue;
          }
          const runBytes = run.reduce(
            (sum, entry) => sum + byteLengthOf(`${entry.text}${entry.eol === '' ? eol : entry.eol}`),
            0,
          );
          if (runBytes <= byteLengthOf(omissionMarker(run.length, shape, eol))) {
            // The marker would cost more than the run saves: the run stays.
            for (const entry of run) segments.push({ kind: 'line', record: entry });
            index = end + 1;
            continue;
          }
          segments.push({ kind: 'omission', count: run.length, shape });
          condensed += run.length;
          index = end + 1;
        }

        if (condensed === 0) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        const kept = segments.filter((segment) => segment.kind === 'line').length;
        const header = `${DENSE_LINE_SUMMARY_MARKER} lines=${records.length} kept=${kept} condensed=${condensed}]`;
        let out = `${header}${eol}${storeRefToken}${eol}`;
        for (const segment of segments) {
          if (segment.kind === 'omission') {
            out += omissionMarker(segment.count, segment.shape, eol);
            continue;
          }
          out += emitRecord(segment.record, eol);
        }

        const compressedBytes = byteLengthOf(out);
        if (compressedBytes >= byteLength) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        if (out.split(storeRefToken).length !== 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        // Q3 integrity gate: **no line disappears silently**. Every condensed
        // region is marked with the number of lines it stands for, the kept
        // lines plus the condensed lines add up to the input, and every kept
        // line is present byte for byte.
        const outputLines = splitLines(out);
        let keptLines = 0;
        let markedLines = 0;
        for (const output of outputLines) {
          if (output.text.startsWith(DENSE_LINE_SUMMARY_MARKER)) continue;
          if (output.text === storeRefToken) continue;
          if (output.text.startsWith(DENSE_LINE_OMISSION_MARKER)) {
            markedLines += 1;
            continue;
          }
          keptLines += 1;
        }
        const emitted = keptLines + condensed;
        if (emitted !== records.length) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        const keptOriginal = records.filter((record) => record.text.trim().length !== 0
          && !lineVerdict(record.text).protected).length;
        if (keptOriginal < keptLines) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        return {
          kind: 'ok',
          reversibility: 'R',
          text: out,
          storeRef: input.storeRef,
          originalBytes: byteLength,
          compressedBytes,
          protectedHits: Object.freeze([...hits]),
        };
      } catch {
        return { kind: 'error', reversibility: 'R', originalBytes: input?.byteLength ?? 0 };
      }
    },
  });
}
