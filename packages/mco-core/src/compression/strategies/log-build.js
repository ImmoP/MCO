/**
 * TK-07, compressor 2 of 3 — **log / build output**, class **R**
 * (reversible-lossy). Implemented first, per the ticket's early-measurement
 * order.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.1`, `§5.3` (class R duties),
 * `§5.5`, `§6.2` (stacktraces), `§6.3` (test failures and the conservative
 * dedup rule), `§6.5` (paths and line numbers),
 * `docs/development/tk-07-implementation.md § Scope and order`.
 *
 * **What it removes, and only that.** A line is elided only when
 * `routineClassOf` names it as one of a **closed** set of noise classes:
 * passing-test ticks, progress bars, package-manager chatter, blank runs and
 * immediate repeats. Every other line is copied byte-identically, in order,
 * with its own terminator. A stacktrace, an error, a failure, a `file:line`
 * reference, a commit id or a tool-call id is therefore never a candidate:
 * the classifier decides *retention* first and routine-ness second.
 *
 * **Nothing disappears silently.** Each elided run is replaced by exactly one
 * `[mco-omitted: N lines: <class>]` marker, and the header states the totals
 * and the restore reference. The original bytes stay in the store — the
 * reference is the canonical `[mco-ref:…]` token the orchestration confirmed,
 * embedded verbatim and exactly once (§5.3 V1).
 *
 * **The conservative dedup rule (§6.3) is met by not deduplicating.** Repeats
 * are elided, not normalised: no line's trailing region is rewritten, so the
 * prefix/trailing rule cannot be violated. The marker reports how many
 * identical lines were collapsed.
 *
 * **Profitability is checked, not assumed.** The output — header, reference
 * token and markers included — must be strictly smaller than the input in
 * UTF-8 bytes. Otherwise the strategy answers `kind: 'error'` and the
 * orchestration returns the verbatim original. The reference token's ~210
 * bytes are therefore part of the decision, never subtracted from it.
 */

import { byteLengthOf } from '../contracts.js';
import { ansiSgrView } from '../ansi-sgr.js';
import { dominantEol, emitRecord, splitLines } from './lines.js';
import {
  MAX_STRATEGY_INPUT,
  annotateRecords,
  routineClassOf,
} from './line-rules.js';

export const LOG_STRATEGY_ID = 'log';

/** Frozen header marker; every number it states is a count, never content. */
export const LOG_SUMMARY_MARKER = '[mco-log-summary:v1';

/** Marker for one elided run. */
export const LOG_OMISSION_MARKER = '[mco-omitted:';

/**
 * The smallest elision that can pay: the marker for a run must be shorter than
 * the run it replaces. The check is done per run in `partition`, in the input's
 * own terminator, so a saving is never assumed — a one-line blank run is kept
 * because its marker would be larger.
 */
const OMISSION_MARKER_COST = (count, label, eol) =>
  byteLengthOf(`${LOG_OMISSION_MARKER} ${count} lines: ${label}]${eol}`);

/**
 * Marker families that identify tool output. A family is one recognisable
 * shape per producing tool; `detect` needs **two** distinct families, so one
 * stray `error:` sentence in prose is not enough. Each pattern is structural
 * (a line shape, not a keyword frequency heuristic), and the list is closed:
 * a text outside it is not claimed.
 */
const SIGNAL_FAMILIES = Object.freeze([
  // Test runners
  /^\s*\u25B6\s+\S/m,
  /^\s*\u2139\s+(?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms)\b/m,
  /^(?:PASS|FAIL|FAILED|not ok \d+|ok \d+)\b/m,
  /^\s*(?:✓|✔|✖|×|✗)\s/m,
  /^\s*\u276f\s+\S/m,
  /^\s*=== RUN\s+\S+$/m,
  /^\s*--- (?:PASS|FAIL): /m,
  /^={3,} .* (?:passed|failed)/m,
  /^Test Suites: |^Test Files\s|^Tests:\s/m,
  /^collected \d+ items/m,
  // Package managers and installers
  /^npm (?:ERR!|notice|http|timing|WARN|warn)\b/m,
  /^(?:added|audited) \d+ packages/m,
  /^found \d+ vulnerabilities/m,
  /^\d+ packages are looking for funding/m,
  // Compilers and bundlers
  /^error\[E\d+\]:/m,
  /^\s{2,}\S+\.\w+\(\d+,\d+\): error [A-Z]+\d+:/m,
  /^\S+\.[cm]?[jt]sx?:\d+:\d+ - error TS\d+:/m,
  /\.[cm]?[jt]sx?\(?\d+\)?:\d+ - error TS\d+:/m,
  /^webpack \d+\.\S+ compiled/m,
  /^> Task :[\w-]+(?::[\w-]+)*$/m,
  /^\s+(?:Compiling|Finished|Running) \S+ v/m,
  /^\s*\w[\w.-]* -> \S+\.(?:dll|so|dylib|exe)$/m,
  /^Module not found: |Cannot find module /m,
  /^  \[built\] \./m,
  // Stack traces and runtime failures
  /^\s+at\s+\S/m,
  /^Traceback \(most recent call last\):/m,
  /^\s+File ".+", line \d+/m,
  /^BUILD FAILED\b|^Build FAILED\b/m,
  /^\s*\d{1,3}%\s*building/m,
  /^\s+\d{1,3}%\s*$/m,
  /^\s+\d+ \| /m,
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/m,
]);

/**
 * Builds that are recognised by their banner alone, even when only one of the
 * families above is present.
 */
const BANNER = /^(?:> \S+@\S+ \S+|\s*RUN\s+v\d|\s*❯\s+\S|=====+ test session starts|\[INFO\]|npm ERR!|#\d+ \[|##\[section\])/m;

/**
 * Counts distinct signal families (a family counts once, however often it
 * occurs — this is a shape test, not a frequency score).
 *
 * @param {string} text
 * @returns {number}
 */
/**
 * Removes the per-line prefix a CI runner or a container builder puts in front
 * of the tool's own output (`2026-11-11T09:41:00Z  `, `#31 `). The prefix is
 * kept in the output — this is a *classification* view only, so a signal inside
 * a prefixed line is still recognised as that tool's signal.
 *
 * @param {string} text
 * @returns {string}
 */
function classificationView(text) {
  return text
    .replace(/^\s*#\d+ /gm, '')
    .replace(/^\s*\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\s+/gm, '');
}

function signalCount(text) {
  const view = classificationView(text);
  let count = 0;
  for (const pattern of SIGNAL_FAMILIES) {
    if (pattern.test(view)) count += 1;
  }
  return count;
}

/**
 * Partitions the records into kept lines and elided runs.
 *
 * **Two conditions, both necessary.** A run is elided only when (a) every line
 * in it is an unprotected member of the *same* closed routine class, and (b)
 * the run's own bytes exceed the marker that replaces it. Condition (b) is a
 * measurement, not a threshold: the marker costs what it costs, so a short run
 * stays, whatever the input size.
 *
 * @param {readonly { text: string, eol: string }[]} records
 * @param {string} eol the terminator a marker would use
 * @returns {{ segments: readonly object[], omitted: number, hits: readonly string[] }}
 */
function partition(records, eol) {
  const segments = [];
  const hits = new Set();
  let omitted = 0;
  const verdicts = annotateRecords(records);

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    const verdict = verdicts[index];
    for (const rule of verdict.rules) hits.add(rule);

    if (verdict.protected) {
      segments.push({ kind: 'line', record });
      continue;
    }
    const klass = routineClassOf(record.text);
    if (klass === null) {
      segments.push({ kind: 'line', record });
      continue;
    }

    // A run is maximal over *adjacent elidable* lines, even when their routine
    // classes differ: a build that alternates a task line with a blank line is
    // one noisy region, not two. The marker names the classes it ate.
    const classes = [klass];
    let end = index;
    while (end + 1 < records.length) {
      const next = records[end + 1];
      if (verdicts[end + 1].protected) break;
      const nextClass = routineClassOf(next.text);
      if (nextClass === null) break;
      if (!classes.includes(nextClass)) classes.push(nextClass);
      end += 1;
    }
    const run = records.slice(index, end + 1);
    const runBytes = run.reduce(
      (sum, entry) => sum + byteLengthOf(`${entry.text}${entry.eol === '' ? eol : entry.eol}`),
      0,
    );
    const label = classes.join('+');
    if (runBytes > OMISSION_MARKER_COST(run.length, label, eol)) {
      segments.push({ kind: 'omission', count: run.length, label });
      omitted += run.length;
    } else {
      for (const entry of run) segments.push({ kind: 'line', record: entry });
    }
    index = end;
  }

  return { segments, omitted, hits: Object.freeze([...hits]) };
}

/**
 * Builds the log/build strategy.
 *
 * @returns {Readonly<object>} a strategy satisfying the TK-06 contract
 */
export function createLogBuildStrategy() {
  return Object.freeze({
    id: LOG_STRATEGY_ID,
    reversibility: 'R',

    /**
     * Confidence that this is build/test/log output. Below the dispatcher's
     * threshold on prose, JSON, diffs and already-compressed text.
     */
    detect(text) {
      if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) return 0;
      const view = ansiSgrView(text);
      if (view === null) return 0;
      // An already-summarised text is not a second input: re-compressing it
      // would embed a second reference and break idempotence. The test is the
      // *own* marker plus a **canonical** reference token, not the bare prefix:
      // an ordinary log line may quote `[mco-ref:…]` as prose (this corpus
      // does), and refusing to compress it would be a false negative.
      if (view.includes(LOG_SUMMARY_MARKER)) return 0;
      if (/\[mco-ref:[0-9a-f]{64}:/.test(view)) return 0;
      if (view.startsWith('diff --git ') || view.startsWith('--- ')) return 0;
      const trimmed = view.trimStart();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) return 0;

      const signals = signalCount(view);
      if (signals >= 2) return 0.85;
      if (signals === 1 && BANNER.test(view)) return 0.75;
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
        if (records.length < 2) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        const eol = dominantEol(records);
        const { segments, omitted, hits } = partition(records, eol);
        if (omitted === 0) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }

        const kept = segments.filter((segment) => segment.kind === 'line').length;
        const header = `${LOG_SUMMARY_MARKER} lines=${records.length} kept=${kept} omitted=${omitted}]`;
        let out = `${header}${eol}${storeRefToken}${eol}`;
        for (const segment of segments) {
          if (segment.kind === 'omission') {
            out += `${LOG_OMISSION_MARKER} ${segment.count} lines: ${segment.label}]${eol}`;
            continue;
          }
          out += emitRecord(segment.record, eol);
        }

        const compressedBytes = byteLengthOf(out);
        if (compressedBytes >= byteLength) {
          return { kind: 'error', reversibility: 'R', originalBytes: byteLength };
        }
        // The reference must be present exactly once and unchanged; the
        // orchestration re-checks this, but a strategy that cannot prove its
        // own placeholder is not a strategy.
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
          protectedHits: hits,
        };
      } catch {
        return { kind: 'error', reversibility: 'R', originalBytes: input?.byteLength ?? 0 };
      }
    },
  });
}
