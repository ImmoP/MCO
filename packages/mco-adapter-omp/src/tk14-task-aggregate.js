/**
 * TK-14/R45 — **task-aware aggregation** of a structured table tool result.
 *
 * ## The problem this module answers
 *
 * The V1 path (R29–R43) publishes an *excerpt* of a tool result and offers the
 * original through a reference. That is lossy, and the loss costs a second
 * turn: the model must call the restore tool. For a task which asks for **two
 * numbers over a whole table** — "how many services are listed, and what is
 * the total number of ERRORS" — the second turn exists only because the two
 * numbers are not derivable from any excerpt.
 *
 * They *are* derivable from the table itself, deterministically. This module
 * derives them: a row count and the sum of one integer column, computed from
 * the bytes the tool produced, and nothing else.
 *
 * ## Why this is not a summariser
 *
 * There is no model call, no heuristic ranking and no natural-language
 * generation. The output is a fixed template with two integers in it. The
 * numbers are `Array.prototype.reduce` over the parsed cells; the same input
 * gives the same output on every platform.
 *
 * ## Why it fails closed
 *
 * A wrong aggregate is worse than no aggregate: the model would answer a
 * question the tool result no longer supports, and the original would be
 * gone. Every condition which makes the derivation uncertain is therefore a
 * **bypass**, and a bypass leaves the host's tool result byte-identical:
 *
 * | condition | code |
 * |---|---|
 * | no prompt, or no counting/summing request in it | `…_NO_TASK` |
 * | the prompt asks for a sum and a count of the same thing, or states two different sums | `…_AMBIGUOUS_TASK` |
 * | the prompt needs individual rows, a comparison, a ranking or a rate | `…_TASK_NEEDS_ROWS` |
 * | the result is empty, or above {@link MCO_AGGREGATE_MAX_BYTES} | `…_EMPTY` / `…_TOO_LARGE` |
 * | the result is not a header-bearing table with a uniform field count | `…_PARSE_INCOMPLETE` |
 * | the header is not unique, or the record column is not a key | `…_AMBIGUOUS_TABLE` |
 * | a cell of the summed column is not a non-negative safe integer | `…_UNSUPPORTED_TYPES` |
 * | the aggregate is not byte-stable, or names a credential-like column | `…_UNSAFE_TEXT` |
 * | the aggregate does not beat the original by the policy's advantage | `…_NO_ADVANTAGE` |
 *
 * The thresholds are the **selective policy's** own
 * (`MCO_SELECTIVE_MIN_ADVANTAGE_*`): an aggregate must earn its place by the
 * same rule an excerpt has to.
 *
 * ## What the output says about itself
 *
 * The aggregate is labelled as a **derived** aggregation and says that the
 * rows are not included. A reader of the tool result therefore knows that the
 * individual rows are absent — which is the reason the gate refuses any task
 * that would need one.
 *
 * @module @mco/adapter-omp/tk14-task-aggregate
 */

/**
 * The marker the derived aggregate starts with.
 *
 * It must be the **first** characters of the published text: the OMP safe
 * patch accepts a candidate only when it starts with a marker the producer
 * was told about.
 */
export const AGGREGATE_MARKER = '[mco-aggregate';

/** The largest tool result this module will look at, in bytes. */
export const MCO_AGGREGATE_MAX_BYTES = 2 * 1024 * 1024;

/** The stable codes this module can name. Every one of them is a decision. */
export const AGGREGATE_CODES = Object.freeze({
  /** No prompt, or a prompt which does not ask for a count and a sum. */
  BYPASS_NO_TASK: 'MCO_AGGREGATE_BYPASS_NO_TASK',
  /** The prompt is present but its request is not uniquely determined. */
  BYPASS_AMBIGUOUS_TASK: 'MCO_AGGREGATE_BYPASS_AMBIGUOUS_TASK',
  /** The prompt needs rows, a comparison, a ranking or a rate. */
  BYPASS_TASK_NEEDS_ROWS: 'MCO_AGGREGATE_BYPASS_TASK_NEEDS_ROWS',
  /** The result carries no text at all. */
  BYPASS_EMPTY: 'MCO_AGGREGATE_BYPASS_EMPTY',
  /** The result is larger than {@link MCO_AGGREGATE_MAX_BYTES}. */
  BYPASS_TOO_LARGE: 'MCO_AGGREGATE_BYPASS_TOO_LARGE',
  /** The result is smaller than the selective policy's window. */
  BYPASS_TOO_SMALL: 'MCO_AGGREGATE_BYPASS_TOO_SMALL',
  /** The result is not a table, or its rows do not align with its header. */
  BYPASS_PARSE_INCOMPLETE: 'MCO_AGGREGATE_BYPASS_PARSE_INCOMPLETE',
  /** The header or the record column does not identify rows uniquely. */
  BYPASS_AMBIGUOUS_TABLE: 'MCO_AGGREGATE_BYPASS_AMBIGUOUS_TABLE',
  /** The summed column carries something other than non-negative integers. */
  BYPASS_UNSUPPORTED_TYPES: 'MCO_AGGREGATE_BYPASS_UNSUPPORTED_TYPES',
  /** The aggregate text itself is not safe to publish. */
  BYPASS_UNSAFE_TEXT: 'MCO_AGGREGATE_BYPASS_UNSAFE_TEXT',
  /** The aggregate does not earn the policy's byte advantage. */
  BYPASS_NO_ADVANTAGE: 'MCO_AGGREGATE_BYPASS_NO_ADVANTAGE',
  /** A verified aggregate. */
  AGGREGATE: 'MCO_AGGREGATE_PUBLISH',
});

/**
 * The smallest and largest byte advantage an aggregate must offer.
 *
 * The numbers are re-exported from the selective policy by the caller; these
 * are the fallbacks, so the module is usable on its own.
 */
const DEFAULT_MIN_ADVANTAGE_BYTES = 512;
const DEFAULT_MIN_ADVANTAGE_RATIO = 0.25;

/**
 * The phrases which ask for a **count**. They are patterns, not a language
 * model: a prompt which does not literally contain one of them is not a
 * count request.
 *
 * The German forms are included because the repository's documentation and
 * the operator are German; an English-only recogniser would silently bypass
 * every German task, and a silent bypass is indistinguishable from "MCO
 * cannot do it".
 */
const COUNT_PATTERNS = Object.freeze([
  /\bhow\s+many\s+(?:[a-z]+\s+){0,3}?([a-z][a-z0-9_-]*)/i,
  /\b(?:the\s+)?(?:total\s+)?(?:number|count)\s+of\s+(?:[a-z]+\s+){0,3}?([a-z][a-z0-9_-]*)/i,
  /\banzahl\s+(?:der|von)\s+([a-z\u00e4\u00f6\u00fc\u00df][a-z0-9\u00e4\u00f6\u00fc\u00df_-]*)/i,
  /\bwie\s*viele\s+(?:[a-z\u00e4\u00f6\u00fc\u00df]+\s+){0,3}?([a-z\u00e4\u00f6\u00fc\u00df][a-z0-9\u00e4\u00f6\u00fc\u00df_-]*)/i,
]);

/**
 * Words which are never the thing counted or summed.
 *
 * "how many **are** there" has the shape of a count request but no noun, and
 * a noun of `are` would resolve against no header — or, worse, against a
 * header which happens to be spelled that way. The list is short on purpose:
 * it catches the pronoun and the copula forms of the two languages, and
 * everything else has to be a real word.
 */
const STOP_NOUNS = new Set([
  'are', 'is', 'was', 'were', 'be', 'been', 'there', 'of', 'the', 'a', 'an',
  'in', 'on', 'at', 'to', 'for', 'from', 'and', 'or', 'it', 'them', 'these',
  'those', 'they', 'we', 'you',
]);

function usableNoun(noun) {
  return typeof noun === 'string' && noun.length > 0 && !STOP_NOUNS.has(noun);
}

/**
 * The phrases which ask for a **sum**.
 *
 * `total number of ERRORS` is the R44 shape; `sum of ERRORS` and
 * `Summe der ERRORS` are the obvious siblings. `total ERRORS` without
 * `number of` is deliberately **not** accepted: it is the phrase in which a
 * model's own prose ("a total of 365 errors") occurs, and a tool result is not
 * a prompt. Only the user's prompt is read, and it is read literally.
 */
const SUM_PATTERNS = Object.freeze([
  /\b(?:the\s+)?total\s+number\s+of\s+([a-z][a-z0-9_-]*)/i,
  /\b(?:the\s+)?sum\s+of\s+(?:the\s+)?([a-z][a-z0-9_-]*)/i,
  /\bsum\s+([a-z][a-z0-9_-]*)\s+over\b/i,
  /\b(?:die\s+)?summe\s+(?:der|von)\s+([a-z\u00e4\u00f6\u00fc\u00df][a-z0-9\u00e4\u00f6\u00fc\u00df_-]*)/i,
  /\bgesamtzahl\s+(?:der|von)\s+([a-z\u00e4\u00f6\u00fc\u00df][a-z0-9\u00e4\u00f6\u00fc\u00df_-]*)/i,
]);

/**
 * The phrases which say the task needs something the aggregate does not
 * carry: a row, a comparison, a ranking, a different measure.
 *
 * This list is the **safety net**, not the recognition: recognition is
 * opt-in through {@link COUNT_PATTERNS} and {@link SUM_PATTERNS}, and this
 * list is what makes a prompt which asks for a count *and* a ranking fall
 * back instead of answering half of it.
 */
const NEEDS_ROWS_PATTERNS = Object.freeze([
  /\b(?:which|whose|list|enumerate|name\s+(?:the|a|an|every)|every|each|per\s+row|row[s]?\s+\d+)\b/i,
  /\b(?:top|bottom|first|last|highest|lowest|largest|smallest|biggest|most|least|max|maximum|min|minimum)\b/i,
  /\b(?:median|average|mean|percentile|stddev|standard\s+deviation|variance)\b/i,
  /\b(?:compare|comparison|sort|sorted|order|rank|ranked|distinct|unique|duplicate[s]?)\b/i,
  /\b(?:raw|original|verbatim|quote|exact(?:ly)?|unchanged|full\s+table|all\s+rows)\b/i,
  /\b(?:rate|ratio|percentage|percent)\b/i,
  /\b(?:above|below|greater\s+than|less\s+than|exceed[s]?|at\s+least|at\s+most)\b/i,
  // A **grouped** sum is not a sum. "per service type" and "nach Dienstart"
  // ask for one number per group, and the aggregate carries exactly one
  // number for the whole table — publishing it would answer a different
  // question. `per row` is already covered above; `per` alone is enough.
  /\bper\b/i,
  /\b(?:grouped\s+by|group\s+by|breakdown|broken\s+down|split\s+by|by\s+\w+\s+type)\b/i,
  /\b(?:je|pro)\s+[a-z\u00e4\u00f6\u00fc\u00df]/i,
  /\bnach\s+[a-z\u00e4\u00f6\u00fc\u00df]/i,
  /\b(?:gruppiert|aufgeschl\u00fcsselt|getrennt\s+nach)\b/i,
]);
/**
 * A column name is echoed into the aggregate, so it must be a plain
 * identifier and must not look like a credential.
 */
const SAFE_COLUMN_NAME = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const UNSAFE_COLUMN_NAME = /(?:KEY|TOKEN|SECRET|PASS|PWD|CRED|AUTH|CERT|PRIVATE|SEED|SALT)/i;

/** One field of a whitespace-aligned table is separated by two or more spaces or a tab. */
const FIELD_SEPARATOR = /\t+|\s{2,}/;

/** A cell which may enter the sum. */
const NON_NEGATIVE_INTEGER = /^\d+$/;

function bypass(code, extra = {}) {
  return Object.freeze({
    status: 'bypass',
    code,
    reason: code,
    ...extra,
  });
}

function bytes(text) {
  return Buffer.byteLength(text, 'utf8');
}

/**
 * Masks a span of the prompt so a later pattern cannot match inside it.
 *
 * The mask keeps the length and the line breaks, so an offset which is
 * computed before the mask stays valid — the prompt is never reported, and
 * no offset is, but a mask which changed the length would let a second
 * pattern match a *different* sentence than the one it appears to.
 *
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {string}
 */
function maskSpan(text, start, end) {
  const mask = (segment) => segment.replace(/[^\n]/g, ' ');
  return text.slice(0, start) + mask(text.slice(start, end)) + text.slice(end);
}

/**
 * Reads the **task statement** of a prompt.
 *
 * The result is a decision, never a guess:
 *
 * - `countNoun` names the thing which is counted. It is *not* required to be
 *   a header name — "how many services are listed" counts the listed
 *   records, and the prompt may use the plural where the header uses the
 *   singular;
 * - `sumNoun` names the column which is summed, and it **is** resolved
 *   against the header by {@link buildTaskAggregate};
 * - a prompt which asks for anything else fails closed.
 *
 * @param {string} prompt the captured user prompt
 * @returns {{ ok: boolean, code: string|null, countNoun: string|null, sumNoun: string|null }}
 */
export function parseTaskIntent(prompt) {
  if (typeof prompt !== 'string' || prompt.trim().length === 0) {
    return Object.freeze({ ok: false, code: AGGREGATE_CODES.BYPASS_NO_TASK, countNoun: null, sumNoun: null });
  }

  // 1. The **sum** first: its span is masked before the count is searched, so
  //    "the total number of ERRORS" cannot also be read as "the number of
  //    ERRORS" (a count).
  const sums = [];
  let masked = prompt;
  for (const pattern of SUM_PATTERNS) {
    const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
    let match;
    while ((match = global.exec(prompt)) !== null) {
      const noun = match[1].toLowerCase();
      if (!usableNoun(noun)) continue;
      sums.push({ noun, start: match.index, end: match.index + match[0].length });
      masked = maskSpan(masked, match.index, match.index + match[0].length);
    }
  }
  if (sums.length === 0) {
    return Object.freeze({ ok: false, code: AGGREGATE_CODES.BYPASS_NO_TASK, countNoun: null, sumNoun: null });
  }
  const sumNouns = new Set(sums.map((entry) => entry.noun));
  if (sumNouns.size !== 1) {
    // Two different sums: the aggregate carries one, so it cannot answer.
    return Object.freeze({
      ok: false, code: AGGREGATE_CODES.BYPASS_AMBIGUOUS_TASK, countNoun: null, sumNoun: null,
    });
  }
  const sumNoun = [...sumNouns][0];
  // 2. The **count**, read from the masked prompt: the noun of the sum must
  //    not also be read as the noun of the count.
  const counts = [];
  for (const pattern of COUNT_PATTERNS) {
    const global = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g');
    let match;
    while ((match = global.exec(masked)) !== null) {
      const noun = match[1].toLowerCase();
      if (usableNoun(noun)) counts.push(noun);
    }
  }
  if (counts.length === 0) {
    return Object.freeze({ ok: false, code: AGGREGATE_CODES.BYPASS_NO_TASK, countNoun: null, sumNoun });
  }
  const countNouns = new Set(counts);
  if (countNouns.size !== 1) {
    return Object.freeze({
      ok: false, code: AGGREGATE_CODES.BYPASS_AMBIGUOUS_TASK, countNoun: null, sumNoun,
    });
  }
  const countNoun = [...countNouns][0];

  // 3. A count of the summed column is a count, not a sum. The prompt would
  //    be answered by the aggregate's `Records` line, but the request names
  //    the same quantity twice, and a reader cannot tell which number was
  //    meant. Fail closed.
  const sameNouns = countNoun === sumNoun
    || countNoun.replace(/s$/, '') === sumNoun.replace(/s$/, '');
  if (sameNouns) {
    return Object.freeze({
      ok: false, code: AGGREGATE_CODES.BYPASS_AMBIGUOUS_TASK, countNoun, sumNoun,
    });
  }

  // 4. Anything the aggregate cannot answer fails closed. This runs over the
  //    **whole** prompt, including the spans already read.
  for (const pattern of NEEDS_ROWS_PATTERNS) {
    if (pattern.test(prompt)) {
      return Object.freeze({
        ok: false, code: AGGREGATE_CODES.BYPASS_TASK_NEEDS_ROWS, countNoun, sumNoun,
      });
    }
  }

  return Object.freeze({ ok: true, code: null, countNoun, sumNoun });
}

/**
 * Splits one whitespace-aligned line into its fields.
 *
 * A line which begins or ends with the separator is rejected: the empty field
 * it would produce is an alignment the table does not state.
 *
 * @param {string} line
 * @returns {string[]|null}
 */
function splitWhitespaceLine(line) {
  const trimmed = line.trim();
  if (trimmed.length === 0) return null;
  if (FIELD_SEPARATOR.test(trimmed.slice(0, 1)) || FIELD_SEPARATOR.test(trimmed.slice(-1))) return null;
  const fields = trimmed.split(FIELD_SEPARATOR).map((field) => field.trim());
  if (fields.some((field) => field.length === 0)) return null;
  return fields;
}

/**
 * Splits one `|`-delimited line into its fields.
 *
 * @param {string} line
 * @returns {string[]|null}
 */
function splitPipeLine(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith('|') || !trimmed.endsWith('|') || trimmed.length < 2) return null;
  return trimmed.slice(1, -1).split('|').map((field) => field.trim());
}

/**
 * The **known host notices** the OMP host appends below a bash result.
 *
 * The host builds a bash result as `output + "\n" + "\n" + notice` for each
 * notice it adds, so a notice is always preceded by a blank line and always
 * occupies a line of its own. The two notices below are the ones the host
 * emits itself; the shape is grounded in the host binary
 * (`Wall time: ${ms/1000} seconds`, `Command exited with code ${n}`).
 *
 * They are recognised, not guessed: a line which does not match one of these
 * patterns **exactly** is unknown output and ends the table region.
 */
const HOST_NOTICE_PATTERNS = Object.freeze([
  /^Wall time: \d+(?:\.\d+)? seconds$/,
  /^Command exited with code -?\d+$/,
]);

/**
 * Whether a line is a **known** host notice.
 *
 * @param {string} line
 * @returns {boolean}
 */
function isHostNotice(line) {
  const trimmed = line.trim();
  return HOST_NOTICE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Reads a table out of a tool result.
 *
 * Two shapes are supported, and only two: a **whitespace-aligned** table
 * (fields separated by two or more spaces or a tab, as `column -t` and the
 * R44 metrics file produce) and a **pipe** table (as `psql` and Markdown
 * produce). Everything else — CSV with quotes, JSON, prose with numbers,
 * a table whose rows do not align — is refused with
 * `…_PARSE_INCOMPLETE`.
 *
 * ## The table region
 *
 * The result is **not** required to be the table and nothing else. A real
 * command prints more than the table: the host appends its own notices, and
 * a model frequently chains a second command behind the read
 * (`cat metrics.txt; wc -l metrics.txt`). The parser therefore reads the
 * **table region** — the header plus the maximal run of lines that follow it
 * and split into exactly as many fields as the header — and treats
 * everything around it as *context*.
 *
 * What may surround the region, and nothing else:
 *
 * - **blank lines** — inside the region they are skipped (and the region
 *   continues if a data row follows); outside it they are context;
 * - **known host notices** — the two shapes the OMP host itself appends.
 *
 * Every other line outside the region is **unknown output**, and unknown
 * output is refused. So is a region whose boundary is uncertain: a blank
 * line that is followed by more data-looking lines, a second table, or a
 * line which splits into the header's field count but does not belong to
 * the table. The parser never drops a row it could not place: it either
 * counts the row, or it refuses the whole result.
 *
 * @param {string} text
 * @returns {{ ok: true, header: string[], headerNames: string[], rows: string[][], lines: number,
 *   region: { start: number, end: number }, context: { blank: number, notices: number } }
 *   | { ok: false, code: string }}
 */
export function parseTable(text) {
  if (typeof text !== 'string' || text.trim().length === 0) {
    return { ok: false, code: AGGREGATE_CODES.BYPASS_EMPTY };
  }
  const lines = text.replace(/\r\n?/g, '\n').split('\n');

  const pipes = lines[0].trim().startsWith('|');
  const split = pipes ? splitPipeLine : splitWhitespaceLine;
  const header = split(lines[0]);
  if (header === null || header.length < 2) {
    return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
  }

  let bodyStart = 1;
  if (pipes) {
    // The Markdown/psql rule line: every field is dashes, with optional
    // colons for alignment. It is structure, not data.
    const rule = lines.length > 1 ? split(lines[1]) : null;
    if (rule === null || rule.length !== header.length
        || !rule.every((field) => /^:?-{1,}:?$/.test(field))) {
      return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
    }
    bodyStart = 2;
  }

  // --- Classify every line ----------------------------------------------
  //
  // A line is one of four things:
  //
  // | kind | meaning |
  // |---|---|
  // | `row` | it splits into exactly the header's field count |
  // | `blank` | it is empty |
  // | `notice` | it is one of the known host notices |
  // | `other` | anything else — a ragged row, prose, a second table |
  //
  // The classification is done for the **whole** text first, so the region
  // can be decided without consuming the input while deciding it.
  const kinds = new Array(lines.length).fill('other');
  const fieldsOf = new Array(lines.length).fill(null);
  for (let cursor = bodyStart; cursor < lines.length; cursor += 1) {
    const line = lines[cursor];
    if (line.trim() === '') {
      kinds[cursor] = 'blank';
      continue;
    }
    if (isHostNotice(line)) {
      kinds[cursor] = 'notice';
      continue;
    }
    const fields = split(line);
    if (fields === null) {
      kinds[cursor] = 'other';
      continue;
    }
    fieldsOf[cursor] = fields;
    kinds[cursor] = fields.length === header.length ? 'row' : 'other';
  }

  // --- The table region -------------------------------------------------
  //
  // The rows of a table form **blocks**: maximal runs of consecutive row
  // lines. Blank lines separate the blocks, and a blank line *inside* a
  // table is a legitimate separator between two blocks of the **same**
  // table.
  //
  // The blocks are merged into one table under one rule, and the rule is
  // deliberately conservative:
  //
  // > The blocks belong to one table as long as every block after the first
  // > is followed by more rows **and** is not smaller than the first block.
  // > A **lone trailing row** behind a blank line is not a continuation —
  // > it is output the table does not account for, and the record count
  // > would be a guess.
  //
  // The reason for the conservatism: at the byte level a blank line in the
  // middle of a table and a blank line before an appended row look
  // **identical**. Only the tail tells them apart — a continuation is
  // followed by more rows, an orphan is not. Where the tail does not tell,
  // the parser refuses, because `Records: N` must be a fact and not a
  // plausible guess.
  //
  // The size rule is the second, weaker signal, and it is applied only to
  // the **last** block: a table split by blank lines has blocks of
  // comparable size, and a trailing block much smaller than the first one
  // is not a continuation of it.
  //
  // An `other` line **inside** the region — a ragged row, prose, a second
  // table — is corruption: the table is damaged or the output holds more
  // than one table, and in both cases the record count is not certain. It
  // is refused, and the whole result with it.
  const rows = [];
  const blocks = [];
  let end = bodyStart;
  for (let cursor = bodyStart; cursor < lines.length; cursor += 1) {
    const kind = kinds[cursor];
    if (kind === 'row') {
      rows.push(fieldsOf[cursor]);
      end = cursor + 1;
      if (blocks.length === 0 || blocks[blocks.length - 1].closed) {
        blocks.push({ size: 0, closed: false, start: cursor });
      }
      blocks[blocks.length - 1].size += 1;
      continue;
    }
    if (kind === 'blank') {
      // A blank line only ends the table if the rows behind it cannot be
      // shown to continue the table.
      let next = cursor + 1;
      while (next < lines.length && kinds[next] === 'blank') next += 1;
      if (next >= lines.length || kinds[next] !== 'row') break;
      // A row follows. It continues the table only if more rows follow it;
      // a lone trailing row is output the table does not account for.
      let after = next + 1;
      while (after < lines.length && kinds[after] === 'blank') after += 1;
      if (after >= lines.length || kinds[after] !== 'row') {
        return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
      }
      if (blocks.length > 0) blocks[blocks.length - 1].closed = true;
      cursor = next - 1;
      continue;
    }
    if (kind === 'notice') {
      // A host notice interrupts the table. If a row follows it, the notice
      // was printed into the table's stream and the row order is no longer
      // the table's — refused. If no row follows, it is context.
      let next = cursor + 1;
      while (next < lines.length && kinds[next] === 'blank') next += 1;
      if (next < lines.length && kinds[next] === 'row') {
        return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
      }
      break;
    }
    // `other`: a ragged row or anything unrecognised inside the region.
    return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
  }

  if (rows.length === 0) {
    return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
  }

  // --- The blocks --------------------------------------------------------
  //
  // A trailing block behind a blank line is a **second table** when it
  // begins with a header of its own — the same field names again. Two
  // tables are never one table, and the record count of the first one
  // would be a guess about which table the task meant.
  if (blocks.length > 1) {
    const first = blocks[0].size;
    const last = blocks[blocks.length - 1].size;
    // The trailing block continues the table only if it is not smaller
    // than the block before it. A table which is split once and whose
    // second half is much shorter is indistinguishable from a table plus
    // appended output — and where the two cannot be told apart, the
    // record count is a guess, so the result is refused.
    if (last < first) {
      return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
    }
    // A trailing block which begins with a header of its own is a **second
    // table**: the same field names again. Two tables are never one table.
    const lastBlock = blocks[blocks.length - 1];
    const leading = fieldsOf[lastBlock.start];
    if (leading !== null && leading.length === header.length
        && leading.every((field, index) => field === header[index])) {
      return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
    }
  }

  // (the row count was already checked above)

  // --- The context ------------------------------------------------------
  //
  // Everything outside the region must be blank or a known host notice.
  // Anything else is unknown output, and unknown output is refused: it may
  // carry rows this parser would have had to count, and a row that is
  // dropped silently would make `Records` a lie.
  const context = { blank: 0, notices: 0 };
  for (let cursor = 0; cursor < lines.length; cursor += 1) {
    // The header and, for a pipe table, its rule line are the table's own
    // structure — they are part of the table, not context.
    if (cursor < bodyStart) continue;
    if (cursor < end) continue;
    const kind = kinds[cursor];
    if (kind === 'blank') {
      context.blank += 1;
      continue;
    }
    if (kind === 'notice') {
      context.notices += 1;
      continue;
    }
    // A row or an unknown line outside the region: unknown output.
    return { ok: false, code: AGGREGATE_CODES.BYPASS_PARSE_INCOMPLETE };
  }

  const headerNames = header.map((name) => name.toLowerCase());
  const unique = new Set(headerNames);
  if (unique.size !== headerNames.length || headerNames.some((name) => name.length === 0)) {
    return { ok: false, code: AGGREGATE_CODES.BYPASS_AMBIGUOUS_TABLE };
  }

  return {
    ok: true, header, headerNames, rows, lines: lines.length,
    region: { start: 0, end }, context,
  };
}

/**
 * Resolves the summed column of a table against the parsed intent.
 *
 * @param {object} table the parsed table
 * @param {string} sumNoun the noun the prompt sums
 * @returns {{ ok: true, index: number, name: string } | { ok: false, code: string }}
 */
function resolveSumColumn(table, sumNoun) {
  const noun = sumNoun.toLowerCase();
  const exact = [];
  const plural = [];
  for (const [index, name] of table.headerNames.entries()) {
    if (name === noun) exact.push(index);
    else if (name.replace(/s$/, '') === noun.replace(/s$/, '')) plural.push(index);
  }
  const matches = exact.length > 0 ? exact : plural;
  if (matches.length === 0) {
    // The prompt names a column this table does not have. That is not an
    // aggregate MCO can compute, and guessing the intended column would be
    // inventing the task.
    return { ok: false, code: AGGREGATE_CODES.BYPASS_AMBIGUOUS_TABLE };
  }
  if (matches.length > 1) {
    return { ok: false, code: AGGREGATE_CODES.BYPASS_AMBIGUOUS_TABLE };
  }
  const index = matches[0];
  if (index === 0) {
    // The record column is the first one. Summing it would be a count in
    // disguise and the prompt already asks for a count.
    return { ok: false, code: AGGREGATE_CODES.BYPASS_AMBIGUOUS_TASK };
  }
  return { ok: true, index, name: table.header[index] };
}

/**
 * The aggregate text. Every number is computed; nothing is inserted.
 *
 * The record count appears **once**. A second statement of the same number
 * ("source rows processed") was removed: it is the same fact, and this text
 * exists to be small.
 *
 * @param {object} input
 * @param {string} input.column the header cell of the summed column
 * @param {number} input.records the number of listed records
 * @param {number} input.sum the column's sum
 * @returns {string}
 */
function renderAggregate({ column, records, sum }) {
  return [
    `${AGGREGATE_MARKER} v1]`,
    'Derived aggregate: computed by MCO from the listed rows. The individual rows and the original table are NOT included.',
    `Records: ${records}`,
    `Sum(${column}): ${sum}`,
    'Validation: complete',
    'Transformation: deterministic, task-specific',
    '',
  ].join('\n');
}

/**
 * Decides whether a tool result may be replaced by a **derived aggregate**,
 * and builds it when it may.
 *
 * The function is pure: it reads its arguments, returns a value, and touches
 * no store, no clock and no randomness. The caller owns the decision to
 * publish.
 *
 * @param {object} input
 * @param {string|null} input.prompt the captured user prompt, or `null`
 * @param {string} input.text the tool result
 * @param {number} [input.minBytes] the selective policy's window
 * @param {number} [input.minAdvantageBytes]
 * @param {number} [input.minAdvantageRatio]
 * @returns {object} a frozen decision
 */
export function buildTaskAggregate({
  prompt = null, text = '', minBytes = 0,
  minAdvantageBytes = DEFAULT_MIN_ADVANTAGE_BYTES,
  minAdvantageRatio = DEFAULT_MIN_ADVANTAGE_RATIO,
} = {}) {
  const original = typeof text === 'string' ? text : '';
  const originalBytes = bytes(original);

  const intent = parseTaskIntent(prompt);
  if (intent.ok !== true) {
    return bypass(intent.code, { originalBytes });
  }

  if (original.length === 0) {
    return bypass(AGGREGATE_CODES.BYPASS_EMPTY, { originalBytes });
  }
  if (originalBytes > MCO_AGGREGATE_MAX_BYTES) {
    return bypass(AGGREGATE_CODES.BYPASS_TOO_LARGE, { originalBytes });
  }
  if (originalBytes < minBytes) {
    return bypass(AGGREGATE_CODES.BYPASS_TOO_SMALL, { originalBytes, sumNoun: intent.sumNoun });
  }

  const table = parseTable(original);
  if (table.ok !== true) {
    return bypass(table.code, { originalBytes, sumNoun: intent.sumNoun });
  }

  // The record column must be a key: a table whose first column repeats is a
  // table with a grouping the aggregate would silently flatten.
  const recordValues = table.rows.map((row) => row[0]);
  if (recordValues.some((value) => value.length === 0)
      || new Set(recordValues).size !== recordValues.length) {
    return bypass(AGGREGATE_CODES.BYPASS_AMBIGUOUS_TABLE, { originalBytes, sumNoun: intent.sumNoun });
  }

  const column = resolveSumColumn(table, intent.sumNoun);
  if (column.ok !== true) {
    return bypass(column.code, { originalBytes, sumNoun: intent.sumNoun });
  }
  if (!SAFE_COLUMN_NAME.test(column.name) || UNSAFE_COLUMN_NAME.test(column.name)) {
    return bypass(AGGREGATE_CODES.BYPASS_UNSAFE_TEXT, { originalBytes, sumNoun: intent.sumNoun });
  }

  let sum = 0;
  for (const row of table.rows) {
    const cell = row[column.index];
    if (!NON_NEGATIVE_INTEGER.test(cell)) {
      // A decimal, a signed number, a word or an empty cell: a float sum and
      // a decimal sum are not the same number, and a truncated one would be
      // a different answer.
      return bypass(AGGREGATE_CODES.BYPASS_UNSUPPORTED_TYPES, { originalBytes, sumNoun: intent.sumNoun });
    }
    const value = Number(cell);
    if (!Number.isSafeInteger(value) || !Number.isSafeInteger(sum + value)) {
      return bypass(AGGREGATE_CODES.BYPASS_UNSUPPORTED_TYPES, { originalBytes, sumNoun: intent.sumNoun });
    }
    sum += value;
  }

  const records = table.rows.length;

  const aggregate = renderAggregate({ column: column.name, records, sum });
  const aggregateBytes = bytes(aggregate);
  if (aggregateBytes >= originalBytes) {
    return bypass(AGGREGATE_CODES.BYPASS_NO_ADVANTAGE, {
      originalBytes, aggregateBytes, sumNoun: intent.sumNoun,
    });
  }
  const advantageBytes = originalBytes - aggregateBytes;
  const advantageRatio = advantageBytes / originalBytes;
  if (advantageBytes < minAdvantageBytes || advantageRatio < minAdvantageRatio) {
    return bypass(AGGREGATE_CODES.BYPASS_NO_ADVANTAGE, {
      originalBytes, aggregateBytes, advantageBytes, advantageRatio, sumNoun: intent.sumNoun,
    });
  }

  return Object.freeze({
    status: 'aggregate',
    code: AGGREGATE_CODES.AGGREGATE,
    reason: AGGREGATE_CODES.AGGREGATE,
    text: aggregate,
    columnName: column.name,
    recordCount: records,
    columnSum: sum,
    originalBytes,
    aggregateBytes,
    advantageBytes,
    advantageRatio,
  });
}
