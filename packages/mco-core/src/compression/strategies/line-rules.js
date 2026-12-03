/**
 * Shared line classification for the TK-07 line-oriented strategies
 * (`log`, `diff`).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §6.1` (ids), `§6.2` (stacktraces),
 * `§6.3` (test failures, conservative dedup, mandatory anomaly retention),
 * `§6.5` (paths and line numbers),
 * `docs/development/tk-07-implementation.md § Scope and order`.
 *
 * **Retention is decided first.** `lineVerdict` answers two questions for one
 * line: is it protected (§6), and which closed rule tokens apply. Only when a
 * line is *not* protected is `routineClassOf` asked whether it may be elided.
 * That order is the whole safety argument: a line that carries an error, a
 * failure, a frame, a `file:line` reference or a tool-call id is never a
 * candidate for elision, whatever else it looks like.
 *
 * **The bias is retention.** `error|fail|exception|panic|traceback` is matched
 * case-insensitively on purpose: keeping one such line costs a line, losing
 * one is a §6.3 violation.
 *
 * **No rule rewrites a line.** The conservative dedup rule of §6.3 ("normalise
 * only the trailing region after `:` or `=`) is satisfied by *not normalising*:
 * duplicate detection uses byte equality, so a kept line is always its own
 * original bytes. Nothing is trimmed, re-spaced or re-encoded.
 *
 * **The routine classes are a closed set of known-noise shapes**, each of which
 * occurs in the output of a real build or test tool. An unmatched line is kept:
 * an unknown format is not guessed at.
 */

import { ansiSgrView } from '../ansi-sgr.js';

/** Longest input a strategy accepts; above this it declines (§5.6 fail-safe). */
export const MAX_STRATEGY_INPUT = 4 * 1024 * 1024;

/** Stack frames: V8 `at fn (path:line:col)`, Python `File "…", line N`. */
const STACK_FRAME = [
  /^\s+at\s+\S/,
  /^\s+File ".+", line \d+/,
  /^Traceback \(most recent call last\):/,
  /^\s+\.\.\. \d+ more$/,
  /^Caused by: /,
  /^\s+\d+:\s+0x[0-9a-f]+/,
  /^\s+at\s+\S+\s+\(.*:\d+:\d+\)$/,
];

/**
 * Test-failure and build-error indicators that must stay readable (§6.3).
 *
 * **The cross marks are a complete enumeration, not a sample.** Every glyph a
 * reporter uses for a failed case is listed, because a marker the rule misses
 * is not merely unrecognised: it also fails `routineClassOf`'s passing-test
 * test, so the line falls through to the `repeat` rule and a run of identical
 * failures is collapsed into one omission marker. `\u2715`/`\u2718`/`\u274c`/
 * `\u2a2f`/`\u2613` were measured to do exactly that before they were added
 * (`docs/development/tk07-security-audit.md`, finding H-2).
 */
const FAILURE = [
  /^(?:not ok|FAIL|FAILED)\b|^\s*[\u2716\u2717\u00d7\u25cf\u2715\u2718\u274c\u2a2f\u2613](?:\s|$)/,
  /^\s+not ok\b/,
  /\bAssertionError\b/,
  /\bAssertionFailedError\b/,
  /^npm ERR!/,
  /^\s*\d+ failing\b/,
  /^error\[E\d+\]:/,
  /^error: /,
  /^E\s{2,}/,
  /^--- FAIL:/,
  /^panic: /,
  /^fatal error: /,
  /^BUILD FAILED\b/,
  /^Build FAILED\b/,
  // A failure word anywhere in the line. `\bfailing\b` is listed separately
  // because `\bfail` does not match it — a line reading `FAILING auth.spec.ts`
  // was unprotected for that reason alone.
  /\b(?:fail|fails|failed|failing|failure)\b/,
];

/** Anomaly vocabulary; matched case-insensitively to keep the safe side. */
const ANOMALY = /\b(error|fail|failure|failed|exception|fatal|panic|traceback|crash|assert)\b/i;

/**
 * A `path.ext:line[:col]` reference — §6.5 keeps it exact.
 *
 * **The leading boundary assertion is load-bearing for performance, not for
 * matching.** Without it the engine retries the whole match at every offset,
 * and because the character class contains `.` itself, a long run of `a`, `a.`,
 * `a1` or `a/` makes that retry quadratic: measured 93.9 ms at 10 000
 * characters and 8 802.6 ms at 80 000 (`docs/development/tk07-security-audit.md`,
 * finding H-1). With the assertion the same inputs take 0.1–0.5 ms, and the
 * accepted language is unchanged for every path shape the rule exists to keep:
 * the assertion only forbids a match starting *inside* a longer word, and such a
 * match would have been the tail of one starting at that word's first character.
 */
const PATH_WITH_LINE = /(?<![A-Za-z0-9_./\\-])[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]+:\d+(?::\d+)?/;

/** A tool-call correlation id (§6.1). */
const TOOL_CALL_ID = /\b(?:tool_(?:call|use)_id)\b|\bcall_[A-Za-z0-9]{6,}\b/;

/**
 * A CI log's own line prefix: an ISO-8601 timestamp or a wall-clock time.
 * Stripped **for classification only** — never from the output. A CI log
 * prefixes every line, so without this a `✓ step 3/12` line and a `FAIL …`
 * line would both be unrecognisable, and the protected check would miss the
 * failure line's label.
 */
const LOG_PREFIX = /^\s*(?:#\d+ |\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\s+|\d{2}:\d{2}:\d{2}(?:\.\d+)?\s+)/;

/** The line as the classifiers see it: without a CI timestamp prefix. */
function classifyText(line) {
  return (ansiSgrView(line) ?? line).replace(LOG_PREFIX, '');
}

/** A `@@ -a,b +c,d @@` hunk header (§6.4). */
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;

/** Every routine class, in the order the omission marker reports them. */
export const ROUTINE_CLASSES = Object.freeze([
  'passing-tests',
  'build-progress',
  'install-chatter',
  'progress',
  'blank',
]);

const PASSING_TEST = /^\s*(?:(?:✓|✔|√)(?:\s|$)|(?:ok \d+|PASS|passed)\b)/;
const INSTALL_CHATTER = /^\s*(?:npm (?:notice|http|timing|verb|sill|WARN|warn)\b|added \d+ packages|audited \d+ packages|found \d+ vulnerabilities|\d+ packages are looking for funding|(?:Downloading|Downloaded|Fetching|Resolving|Installing|Extracting|Linking)\s)/i;
const PROGRESS_LINE = /^\s*(?:(?:\[?[#=*.\- ]{3,}\]?\s*)?\d{1,3}%\s*|\d{1,3}% (?:building|emitting|checking|initialising)\b.*)$/;

/**
 * Build-progress shapes. Each is one tool's own progress line, and every one of
 * them carries no diagnostic: the diagnostic lines of the same tools
 * (`error[E0308]`, `error CS0246`, `Module not found`) are matched by
 * `FAILURE`/`ANOMALY` first and therefore never reach this list.
 *
 * **A code-frame gutter is deliberately absent.** `    5 |   const x = y;`
 * looks like tsc context, but outside an open failure region it is a frame
 * whose header has been separated from it — and eliding it deletes the line the
 * diagnostic was pointing at. Inside a region `isDiagnosticBody` already keeps
 * it, which is the only place it is provably context rather than evidence.
 */
const BUILD_PROGRESS = [
  /^> Task :[\w-]+(?::[\w-]+)*$/, // Gradle task start (a failed task says FAILED)
  /^\s+\[built\] \./, // webpack module listing
  /^\s*\w[\w.-]* -> \S+\.(?:dll|so|dylib|exe)$/, // MSBuild/cargo output artefacts
  /^\s+(?:Compiling|Finished|Running) \S+ v/, // cargo progress
  /^\s*=== RUN\s+\S+$/, // go test start (a failure arrives on the next line)
  /^\s*--+ PASS: /,
  /^\s*collecting \.\.\./,
  /^#\d+ \[[\w-]+ \d+\/\d+\] /, // docker build step
  /^##\[section\]/, // CI pipeline section marker
  /^\s*platform \S+ -- Python/,
  /^\s*collected \d+ items/,
];

/**
 * Whether a line names a commit id — a hex run of 7–40 characters that
 * contains at least one digit, so an ordinary hex word is not mistaken for
 * one. Such a line is protected because a commit reference is an identifier
 * the reader must keep, but the closed rule vocabulary of §6.1–§6.8 has no
 * token for it, so it contributes **no** `protectedHits` entry.
 *
 * @param {string} line
 * @returns {boolean}
 */
export function hasCommitId(line) {
  for (const match of line.matchAll(/\b[0-9a-f]{7,40}\b/g)) {
    if (/\d/.test(match[0])) return true;
  }
  return false;
}

/**
 * The verdict for one line: whether §6 protects it, and which rule tokens the
 * `protectedHits` field may report for it.
 *
 * @param {string} line
 * @returns {Readonly<{ protected: boolean, rules: readonly string[] }>}
 */
export function lineVerdict(line) {
  if (ansiSgrView(line) === null) {
    return Object.freeze({ protected: true, rules: Object.freeze([]) });
  }
  const text = classifyText(line);
  const rules = [];
  if (STACK_FRAME.some((pattern) => pattern.test(text))) rules.push('stacktrace');
  if (FAILURE.some((pattern) => pattern.test(text)) || ANOMALY.test(text)) {
    rules.push('test-failure');
  }
  if (PATH_WITH_LINE.test(text)) rules.push('paths.file-line');
  if (TOOL_CALL_ID.test(text)) rules.push('tool-call-ids');
  if (HUNK_HEADER.test(text)) rules.push('diff-hunks');
  // A commit id is not a §6 rule token; it is retained anyway, and the closed
  // vocabulary is not widened to say so.
  const protectedLine = rules.length > 0 || hasCommitId(text);
  return Object.freeze({ protected: protectedLine, rules: Object.freeze(rules) });
}

/**
 * Lines that belong to a diagnostic **body**: a code frame, an expectation, a
 * caret marker, a `= note:` or `-->` annotation, or an indented continuation.
 *
 * This predicate is only consulted *inside* an open failure or stack region,
 * where the region's own marker already proved that a diagnostic started. It
 * is what keeps the evidence of a failure — the quoted source line, the
 * `Expected:`/`Received:` pair, the caret — from being elided while its header
 * stays: §6.3 requires the message and the error class to remain readable, and
 * a message whose evidence has been cut out is not readable.
 *
 * @param {string} line
 * @returns {boolean}
 */
function isDiagnosticBody(line) {
  if (line.length === 0) return true;
  if (/^\s/.test(line)) return true;
  return DIAGNOSTIC_BODY.some((pattern) => pattern.test(line));
}

const DIAGNOSTIC_BODY = [
  /^\s*\d+ \|/, // jest/vitest code frame gutter
  /^\s*\|\s*\^/, // caret under the failing expression
  /^\s*\^+\s*$/, // bare caret
  /^(?:Expected|Received):/, // jest expectation pair
  /^E\s+/, // pytest assertion detail
  /^=+ .* =+$/, // pytest section rule inside a failure block
  /^_{3,} .* _{3,}$/, // pytest failure heading
  /^(?:error|warning): /,
  /^--> /,
  /^= note: /,
  /^\d+ \| /,
];

/**
 * Computes the per-record verdict of a whole text, including the **region**
 * rule that a single line cannot express.
 *
 * A region opens at a line that is protected by a failure or stacktrace
 * marker, and stays open while the following lines are diagnostic body lines
 * (indented continuations, code frames, expectation pairs, blanks). It closes
 * at the first top-level line that is not itself a failure marker — typically
 * the next `PASS`, a summary or an unrelated log line. Every line inside an
 * open region is retained, which is how §6.2's "no line deleted inside a
 * stack-trace region" and §6.3's "failure evidence stays readable" hold for
 * multi-line blocks and not merely for the marker line.
 *
 * **Over-retention is the intended direction.** A region that stays open one
 * line too long costs bytes; one that closes one line too early loses evidence.
 *
 * @param {readonly { text: string }[]} records
 * @returns {readonly Readonly<{ protected: boolean, rules: readonly string[] }>[]}
 */
export function annotateRecords(records) {
  const verdicts = [];
  let inRegion = false;
  for (const record of records) {
    const verdict = lineVerdict(record.text);
    const text = classifyText(record.text);
    const opensRegion = verdict.rules.includes('test-failure') || verdict.rules.includes('stacktrace');
    if (opensRegion) {
      inRegion = true;
      verdicts.push(verdict);
      continue;
    }
    if (inRegion) {
      // A blank line is body; a top-level line that is neither diagnostic body
      // nor protected ends the region, and is classified on its own merits.
      if (isDiagnosticBody(text)) {
        verdicts.push(Object.freeze({ protected: true, rules: verdict.rules }));
        continue;
      }
      inRegion = false;
    }
    verdicts.push(verdict);
  }
  return Object.freeze(verdicts);
}

/**
 * The routine class of an unprotected line, or `null` when it must be kept.
 *
 * **Repetition alone is not a routine class.** Byte equality with the
 * predecessor used to be enough on its own, which made every retention
 * guarantee depend on `FAILURE` recognising a marker: a glyph, word or format
 * the rule missed fell through to `repeat`, and a run of identical diagnostics
 * collapsed into one omission marker. A repeat is therefore only routine when
 * the line is *already* noise by content — twenty identical passing-test lines,
 * not twenty identical unclassified lines — and it is then elided as that
 * class. The §6.3 dedup rule is still met the same way as before: nothing is
 * normalised, so nothing can be over-normalised.
 *
 * **A carriage return makes a line unclassifiable.** `\r` returns the cursor to
 * column 0, so everything after it overwrites what a terminal shows. A record
 * `✓ test passed\rAborted (core dumped)` *displays* as the abort and *classifies*
 * as a passing test; eliding it deletes evidence the reader would have seen.
 * `splitLines` already consumes `\r\n`, so a `\r` reaching this point is a bare
 * one and the line is kept.
 *
 * @param {string} line the record text, without its terminator
 * @returns {string | null}
 */
export function routineClassOf(line) {
  if (ansiSgrView(line) === null) return null;
  if (line.length === 0) return 'blank';
  if (line.includes('\r')) return null;
  const text = classifyText(line);
  if (PASSING_TEST.test(text)) return 'passing-tests';
  if (BUILD_PROGRESS.some((pattern) => pattern.test(text))) return 'build-progress';
  if (INSTALL_CHATTER.test(text)) return 'install-chatter';
  if (PROGRESS_LINE.test(text)) return 'progress';
  return null;
}
