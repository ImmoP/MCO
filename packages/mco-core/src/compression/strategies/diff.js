/**
 * TK-07, compressor 3 of 3 — **diff**, class **R** (reversible-lossy).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §6.4` (hunk headers, paths, line
 * numbers and `+`/`-`/context markers stay; hunks may be thinned, never
 * changed), `§6.5` (paths and line numbers), `§5.3` (class R duties),
 * `docs/development/tk-07-implementation.md § Scope and order`.
 *
 * **The only thing it removes is context.** A diff line is a `+`, a `-` or a
 * context line (space). Changed lines are never touched; context lines are
 * elided only when they are not adjacent to a changed line, so the one line a
 * reader uses to place a change is always present. Every retained line is
 * emitted with its own bytes and terminator, so a `+`/`-`/space marker is
 * never rewritten and no path or number is regenerated.
 *
 * **Hunk headers are copied verbatim.** §6.4 says a hunk may be *thinned*,
 * not *changed*: an `@@ -a,b +c,d @@` header describes the original file
 * positions, and rewriting `b`/`d` to the reduced count would silently
 * invalidate them. The header therefore keeps its original numbers, and the
 * thinning is reported in one marker **per elided run** instead. That is also
 * why the output is **not** claimed to be patch-applicable: it is not a patch,
 * and saying otherwise would be the precise defect §6.4 warns about. The
 * summary line states `patch-applicable=no` and carries the restore reference.
 *
 * **File headers survive untouched** (`diff --git`, `index`, `---`, `+++`,
 * mode lines, `\ No newline at end of file`), because they are how the reader
 * names the files.
 *
 * **A run is only elided when it pays.** The marker costs bytes; a context run
 * shorter than its own marker is kept in full. That is why a small diff can
 * legitimately produce no saving — the strategy then answers `kind: 'error'`
 * and the orchestration returns the verbatim original.
 */

import { byteLengthOf } from '../contracts.js';
import { dominantEol, emitRecord, splitLines } from './lines.js';
import { MAX_STRATEGY_INPUT, lineVerdict } from './line-rules.js';

export const DIFF_STRATEGY_ID = 'diff';

/** Frozen summary marker (version 1). */
export const DIFF_SUMMARY_MARKER = '[mco-diff-summary:v1';

/** Marker for one elided context run. */
export const DIFF_OMISSION_MARKER = '[mco-omitted:';

/** Header prefixes that belong to a file section, never to a hunk body. */
const FILE_HEADERS = Object.freeze([
  'diff --git ',
  'diff --cc ',
  'diff --combined ',
  'index ',
  '--- ',
  '+++ ',
  'new file mode ',
  'deleted file mode ',
  'old mode ',
  'new mode ',
  'similarity index ',
  'dissimilarity index ',
  'rename from ',
  'rename to ',
  'copy from ',
  'copy to ',
  'Binary files ',
  'GIT binary patch',
  'Submodule ',
  '\\ No newline at end of file',
]);

function isHunkHeader(line) {
  return line.startsWith('@@ ');
}

function isFileHeader(line) {
  return FILE_HEADERS.some((prefix) => line.startsWith(prefix));
}

function isMarkerLine(line) {
  if (line.length === 0) return false;
  const marker = line[0];
  return marker === ' ' || marker === '+' || marker === '-';
}

function isChangedLine(line) {
  return line.startsWith('+') || line.startsWith('-');
}

/**
 * Splits a diff into one group per hunk. `body` holds the contiguous lines
 * that follow the header, so re-emission is a single forward pass.
 *
 * @param {readonly { text: string, eol: string }[]} records
 * @returns {readonly { header: object, body: readonly object[], start: number }[]}
 */
function segmentHunks(records) {
  const groups = [];
  let current = null;
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (isHunkHeader(record.text)) {
      current = { header: record, body: [], start: index };
      groups.push(current);
      continue;
    }
    if (current === null) continue;
    if (isFileHeader(record.text) || !isMarkerLine(record.text)) {
      current = null;
      continue;
    }
    current.body.push(record);
  }
  return groups;
}

/**
 * Decides which body lines survive: every changed line, every line directly
 * adjacent to a changed line, and both boundary lines of the hunk. The rest is
 * a candidate run, elided only when it is longer than its own marker.
 *
 * @param {readonly { text: string, eol: string }[]} body
 * @param {string} eol the terminator the marker will use
 * @returns {{ kept: readonly object[], omitted: number }}
 */
function thinHunk(body, eol) {
  const length = body.length;
  if (length === 0) return { kept: [], omitted: 0 };
  const keep = new Array(length).fill(false);
  for (let index = 0; index < length; index += 1) {
    if (!isChangedLine(body[index].text)) continue;
    keep[index] = true;
    if (index > 0) keep[index - 1] = true;
    if (index + 1 < length) keep[index + 1] = true;
  }
  keep[0] = true;
  keep[length - 1] = true;

  const kept = [];
  let omitted = 0;
  let index = 0;
  while (index < length) {
    if (keep[index]) {
      kept.push(body[index]);
      index += 1;
      continue;
    }
    let end = index;
    while (end + 1 < length && !keep[end + 1]) end += 1;
    const run = body.slice(index, end + 1);
    const runBytes = run.reduce(
      (sum, record) => sum + byteLengthOf(`${record.text}${record.eol === '' ? eol : record.eol}`),
      0,
    );
    const marker = `${DIFF_OMISSION_MARKER} ${run.length} context lines]`;
    if (runBytes > byteLengthOf(`${marker}${eol}`)) {
      kept.push({ omission: run.length });
      omitted += run.length;
    } else {
      kept.push(...run);
    }
    index = end + 1;
  }
  return { kept, omitted };
}

/**
 * Builds the diff strategy.
 *
 * @returns {Readonly<object>} a strategy satisfying the TK-06 contract
 */
export function createDiffStrategy() {
  return Object.freeze({
    id: DIFF_STRATEGY_ID,
    reversibility: 'R',

    /**
     * Confidence that this text is a unified diff. Structural markers only:
     * a `diff --git`/`diff --cc` line plus a hunk header, two diff file
     * headers plus a hunk header, or two git headers. A text with a single
     * `---` rule is not a diff.
     */
    detect(text) {
      if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) return 0;
      if (text.includes(DIFF_SUMMARY_MARKER)) return 0;
      if (/\[mco-ref:[0-9a-f]{64}:/.test(text)) return 0;
      const records = splitLines(text);
      let gitHeaders = 0;
      let fileHeaders = 0;
      let hunks = 0;
      for (const record of records) {
        if (record.text.startsWith('diff --git ') || record.text.startsWith('diff --cc ')) {
          gitHeaders += 1;
        } else if (record.text.startsWith('--- ') || record.text.startsWith('+++ ')) {
          fileHeaders += 1;
        } else if (isHunkHeader(record.text)) {
          hunks += 1;
        }
      }
      if (gitHeaders >= 1 && hunks >= 1) return 0.95;
      if (fileHeaders >= 2 && hunks >= 1) return 0.85;
      if (gitHeaders >= 2) return 0.75;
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
        const groups = segmentHunks(records);
        if (groups.length === 0) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        const eol = dominantEol(records);

        let omittedTotal = 0;
        let keptCount = 0;
        const thinned = groups.map((group) => {
          const { kept, omitted } = thinHunk(group.body, eol);
          omittedTotal += omitted;
          keptCount += kept.filter((entry) => entry.omission === undefined).length;
          return { group, kept };
        });
        if (omittedTotal === 0) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        const hits = new Set(['diff-hunks']);
        for (const record of records) {
          for (const rule of lineVerdict(record.text).rules) hits.add(rule);
        }

        const header = `${DIFF_SUMMARY_MARKER} hunks=${groups.length} kept-lines=${keptCount} omitted=${omittedTotal} patch-applicable=no]`;
        let out = `${header}${eol}${storeRefToken}${eol}`;

        // One forward pass: copy every record, and where a hunk header appears,
        // emit its thinned body instead of the original one.
        const byStart = new Map(thinned.map((entry) => [entry.group.start, entry]));
        let index = 0;
        while (index < records.length) {
          const entry = byStart.get(index);
          if (entry === undefined) {
            out += emitRecord(records[index], eol);
            index += 1;
            continue;
          }
          out += emitRecord(records[index], eol);
          for (const line of entry.kept) {
            if (line.omission !== undefined) {
              out += `${DIFF_OMISSION_MARKER} ${line.omission} context lines]${eol}`;
            } else {
              out += emitRecord(line, eol);
            }
          }
          index += 1 + entry.group.body.length;
        }

        const compressedBytes = byteLengthOf(out);
        if (compressedBytes >= byteLength) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        if (out.split(storeRefToken).length !== 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        // §6.4 integrity gate: the changed lines must appear in the output, in
        // the same order and the same count, byte for byte. A thinning that
        // dropped or reordered one would change the diff.
        const inputChanged = records.filter((record) => isChangedLine(record.text)).map((record) => record.text);
        const outputChanged = splitLines(out)
          .filter((record) => isChangedLine(record.text))
          .map((record) => record.text);
        if (
          inputChanged.length !== outputChanged.length
          || inputChanged.some((line, position) => line !== outputChanged[position])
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
          protectedHits: Object.freeze([...hits]),
        };
      } catch {
        return { kind: 'error', reversibility: 'R', originalBytes: input?.byteLength ?? 0 };
      }
    },
  });
}
