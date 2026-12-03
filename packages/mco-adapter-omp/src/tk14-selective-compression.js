/**
 * TK-14/R43 — the **selective compression** policy of MCO-V1.
 *
 * **Why this module exists.** The V1 path publishes an *excerpt* instead of a
 * tool result. That is a **lossy** operation, and the loss costs a second
 * turn: the model must call the restore tool to see the rest. A result which
 * MCO cannot shrink **materially** therefore costs tokens twice — once for
 * the frame overhead (header, footer, the restore tool's schema in every
 * later request) and once for the extra turn — and buys nothing.
 *
 * So the V1 path decides **per result** whether compressing is worth it.
 * The decision is a pure function of the bytes and the plan, it never
 * throws, and it never depends on anything but its own arguments.
 *
 * **The three rules.**
 *
 * 1. **Bypass.** A result below `MCO_SELECTIVE_MIN_BYTES` (4 KiB) is passed
 *    through **unchanged**: no excerpt, no store write, no reference, no
 *    restore. The agent reads exactly what it would have read without MCO.
 * 2. **Advantage.** A larger result is compressed only when the plan
 *    expects a **sufficient byte advantage** — the published frame must be
 *    smaller than the original by at least
 *    `MCO_SELECTIVE_MIN_ADVANTAGE_RATIO` (a quarter), and smaller by at
 *    least `MCO_SELECTIVE_MIN_ADVANTAGE_BYTES`. Both conditions must hold;
 *    a frame which is *slightly* smaller is not worth a restore turn.
 * 3. **Precision.** A result which looks **precision-critical** is passed
 *    through **unchanged**, whatever its size. Numbers with many decimals,
 *    hashes, checksums and long identifiers are the content whose rounding
 *    or truncation destroys its meaning.
 *
 * **Why the rules are conservative.** A wrong "compress" decision costs a
 * restore turn and possibly a fact. A wrong "bypass" decision costs only
 * the bytes the excerpt would have saved. The asymmetry is the whole design.
 *
 * **The thresholds are initial values, not a performance limit.** They are
 * named constants so a later measurement can move them without touching the
 * decision logic.
 */

/**
 * The smallest result MCO-V1 looks at, in bytes.
 *
 * Below this size an excerpt cannot pay for the restore turn, and the
 * frame's own overhead (header plus footer plus the reference token) is
 * already a visible share of the result.
 */
export const MCO_SELECTIVE_MIN_BYTES = 4096;

/**
 * The smallest byte advantage an excerpt must offer, as a share of the
 * original size.
 *
 * A quarter means: the agent must read **at most three quarters** of the
 * original bytes to learn what it would have learned from all of them.
 */
export const MCO_SELECTIVE_MIN_ADVANTAGE_RATIO = 0.25;

/**
 * The smallest byte advantage an excerpt must offer, in absolute bytes.
 *
 * Below this the win is invisible next to the noise of a request.
 */
export const MCO_SELECTIVE_MIN_ADVANTAGE_BYTES = 512;

/**
 * The number of decimals from which a number is read as **precision
 * critical**.
 */
export const MCO_SELECTIVE_PRECISION_DECIMALS = 6;

/**
 * The stable codes this module can name.
 *
 * Every code is a **decision**, not an error: a bypass is a correct
 * outcome, not a failure.
 */
export const SELECTIVE_CODES = Object.freeze({
  /** The result is smaller than the threshold: pass it through. */
  BYPASS_TOO_SMALL: 'MCO_SELECTIVE_BYPASS_TOO_SMALL',
  /** The content is precision critical: pass it through. */
  BYPASS_PRECISION_CRITICAL: 'MCO_SELECTIVE_BYPASS_PRECISION_CRITICAL',
  /** The plan expects too little advantage: pass it through. */
  BYPASS_NO_ADVANTAGE: 'MCO_SELECTIVE_BYPASS_NO_ADVANTAGE',
  /** The plan has nothing selected: pass it through. */
  BYPASS_NO_SELECTION: 'MCO_SELECTIVE_BYPASS_NO_SELECTION',
  /** The plan is selected and the advantage is sufficient: compress. */
  COMPRESS: 'MCO_SELECTIVE_COMPRESS',
});

/**
 * The signals of a **precision critical** content.
 *
 * Every signal is deliberately narrow, and a false positive costs a bypass
 * (the result goes through unchanged), while a false negative costs a
 * restore turn. The bias is therefore towards **precision**: the signals
 * match shapes which do not occur in prose by accident.
 */
const PRECISION_SIGNALS = Object.freeze([
  // A number with six or more decimals: `0.123456789`. A rounded figure
  // is a different figure.
  /\d+\.\d{6,}/,
  // A **git-style** hash: 40 hex digits which carry at least one digit and
  // at least one letter. A run of `x` is not a hash.
  /\b(?=[0-9a-fA-F]*\d)(?=[0-9a-fA-F]*[a-fA-F])[0-9a-fA-F]{32,}\b/,
  // A **short** hash with a separator: `sha256:ab12cd34`.
  /\b(?:sha(?:1|256|512)|md5|checksum|hash|digest)\s*[:=]\s*[0-9a-fA-F]{8,}\b/i,
  // A UUID.
  /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/,
  // A base64 blob: at least 24 characters, at least one digit, at least one
  // upper case letter and at least one lower case letter. A prose word has
  // none of that.
  /\b(?=[A-Za-z0-9+/]*\d)(?=[A-Za-z0-9+/]*[A-Z])(?=[A-Za-z0-9+/]*[a-z])[A-Za-z0-9+/]{24,}={0,2}\b/,
]);

/**
 * Whether the content looks **precision critical**.
 *
 * The test is a **sample**, not the whole text: a result which carries one
 * precise number somewhere is precise, and a whole-text scan over a large
 * result would cost more than the decision is worth. The sample is taken
 * from the **beginning and the end** of the text — the places where a
 * summary lives — plus a bounded number of evenly spaced windows.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function isPrecisionCritical(text) {
  if (typeof text !== 'string' || text.length === 0) return false;
  const sample = sampleOf(text);
  return PRECISION_SIGNALS.some((signal) => signal.test(sample));
}

/**
 * The bytes of the text which the precision test inspects.
 *
 * The sample is deterministic: the head, the tail and a bounded number of
 * evenly spaced windows in between. It never depends on the wall clock, on
 * the hash seed or on the iteration order of a map.
 *
 * @param {string} text
 * @param {number} [windowBytes] the size of one window, in characters
 * @param {number} [windows] the number of windows between head and tail
 * @returns {string}
 */
function sampleOf(text, windowBytes = 4096, windows = 8) {
  if (text.length <= windowBytes * (windows + 2)) return text;
  const head = text.slice(0, windowBytes);
  const tail = text.slice(text.length - windowBytes);
  const span = text.length - windowBytes * 2;
  const parts = [head];
  for (let index = 1; index <= windows; index += 1) {
    const start = Math.floor((span * index) / (windows + 1));
    parts.push(text.slice(start, start + windowBytes));
  }
  parts.push(tail);
  return parts.join('\n');
}

/**
 * The **text level** screen of the selective policy.
 *
 * It answers two questions which depend on the content alone, not on what
 * the selection would do with it:
 *
 * 1. is the result big enough to be worth an excerpt at all?
 * 2. does the result carry content which an excerpt could **distort**?
 *
 * The screen runs **before** the selection. A precision critical result
 * must never be condensed, whether or not the selection happened to find
 * a chunk to drop.
 *
 * @param {object} input
 * @param {string} input.text the original text
 * @param {number} [input.minBytes]
 * @returns {{ decision: 'bypass', code: string, reason: string, originalBytes: number }|null}
 *   `null` when the text passes the screen.
 */
export function screenSelectiveContent({
  text, minBytes = MCO_SELECTIVE_MIN_BYTES,
} = {}) {
  const original = typeof text === 'string' ? text : '';
  const originalBytes = Buffer.byteLength(original, 'utf8');

  if (originalBytes < minBytes) {
    return Object.freeze({
      decision: 'bypass',
      code: SELECTIVE_CODES.BYPASS_TOO_SMALL,
      reason: SELECTIVE_CODES.BYPASS_TOO_SMALL,
      originalBytes,
    });
  }

  if (isPrecisionCritical(original)) {
    return Object.freeze({
      decision: 'bypass',
      code: SELECTIVE_CODES.BYPASS_PRECISION_CRITICAL,
      reason: SELECTIVE_CODES.BYPASS_PRECISION_CRITICAL,
      originalBytes,
    });
  }

  return null;
}

/**
 * Decides whether a tool result is compressed.
 *
 * The decision needs the **plan** because the plan knows what the excerpt
 * would cost: the body it carries and the frame's own overhead. A decision
 * taken before the plan existed could only guess.
 *
 * @param {object} input
 * @param {string} input.text the original text
 * @param {object} [input.plan] the plan of the selection (`status`,
 *   `originalBytes`, `frameBytes`)
 * @param {number} [input.minBytes]
 * @param {number} [input.minAdvantageRatio]
 * @param {number} [input.minAdvantageBytes]
 * @returns {{ decision: 'compress'|'bypass', code: string, reason: string, originalBytes: number, expectedBytes: number|null, advantageBytes: number|null, advantageRatio: number|null }}
 */
export function decideSelectiveCompression({
  text, plan = null, minBytes = MCO_SELECTIVE_MIN_BYTES,
  minAdvantageRatio = MCO_SELECTIVE_MIN_ADVANTAGE_RATIO,
  minAdvantageBytes = MCO_SELECTIVE_MIN_ADVANTAGE_BYTES,
} = {}) {
  const original = typeof text === 'string' ? text : '';
  const originalBytes = Buffer.byteLength(original, 'utf8');

  if (originalBytes < minBytes) {
    return Object.freeze({
      decision: 'bypass',
      code: SELECTIVE_CODES.BYPASS_TOO_SMALL,
      reason: SELECTIVE_CODES.BYPASS_TOO_SMALL,
      originalBytes,
      expectedBytes: null,
      advantageBytes: null,
      advantageRatio: null,
    });
  }

  if (isPrecisionCritical(original)) {
    return Object.freeze({
      decision: 'bypass',
      code: SELECTIVE_CODES.BYPASS_PRECISION_CRITICAL,
      reason: SELECTIVE_CODES.BYPASS_PRECISION_CRITICAL,
      originalBytes,
      expectedBytes: null,
      advantageBytes: null,
      advantageRatio: null,
    });
  }

  if (plan === null || plan.status !== 'selected') {
    return Object.freeze({
      decision: 'bypass',
      code: SELECTIVE_CODES.BYPASS_NO_SELECTION,
      reason: SELECTIVE_CODES.BYPASS_NO_SELECTION,
      originalBytes,
      expectedBytes: null,
      advantageBytes: null,
      advantageRatio: null,
    });
  }

  const expectedBytes = Number.isFinite(plan.frameBytes) ? plan.frameBytes : null;
  if (expectedBytes === null) {
    return Object.freeze({
      decision: 'bypass',
      code: SELECTIVE_CODES.BYPASS_NO_ADVANTAGE,
      reason: SELECTIVE_CODES.BYPASS_NO_ADVANTAGE,
      originalBytes,
      expectedBytes: null,
      advantageBytes: null,
      advantageRatio: null,
    });
  }

  const advantageBytes = originalBytes - expectedBytes;
  const advantageRatio = originalBytes > 0 ? advantageBytes / originalBytes : 0;

  if (advantageBytes < minAdvantageBytes || advantageRatio < minAdvantageRatio) {

    return Object.freeze({
      decision: 'bypass',
      code: SELECTIVE_CODES.BYPASS_NO_ADVANTAGE,
      reason: SELECTIVE_CODES.BYPASS_NO_ADVANTAGE,
      originalBytes,
      expectedBytes,
      advantageBytes,
      advantageRatio,
    });
  }

  return Object.freeze({
    decision: 'compress',
    code: SELECTIVE_CODES.COMPRESS,
    reason: SELECTIVE_CODES.COMPRESS,
    originalBytes,
    expectedBytes,
    advantageBytes,
    advantageRatio,
  });
}
/**
 * The **wire shape** of the restore tool's schema, as the host sends it.
 *
 * The host puts the tool's name, its description and its parameter schema
 * into **every** request, whether or not the model will ever call it. This
 * is the price of the restore tool, and it is the price MCO pays in the
 * **bypass** case too: the tool is registered at **factory** time, before
 * any session exists, because OMP validates `--tools=<names>` while it
 * builds the session registry.
 * The shape below is the one the host **actually sends** in the `tools[]`
 * array — measured on the real host on 22.11.2026 (the R43 native run).
 * It is stated here as a **constant** rather than derived from the host's
 * builder, so the figure is reproducible without a host and cannot drift
 * silently with a host change.
 *
 * **Two figures, do not mix them up:**
 *
 * | figure | bytes | what it is |
 * |---|---|---|
 * | wire shape (this constant) | 531 | what the host puts on the wire, wrapper included — **this is what costs tokens** |
 * | tool definition | 484 | name + description + the adapter's parameters, without the host's `{"type":"function",…}` wrapper |
 *
 * The 484 figure is the one the R40 run recorded offline; the 531 figure is
 * the one measured on the wire. The difference is the host's wrapper and
 * the `additionalProperties:false` its schema builder adds.
 */
export const RESTORE_TOOL_WIRE_SHAPE = Object.freeze({
  type: 'function',
  function: Object.freeze({
    name: 'mco_restore_original',
    description: 'Read the redacted original of a tool result in this session. '
      + 'Without a range the whole original is returned; with `chunkId`, '
      + '`startLine`/`endLine` or `offset`/`limit` only that range.',
    parameters: Object.freeze({
      type: 'object',
      properties: Object.freeze({
        reference: Object.freeze({ type: 'string' }),
        chunkId: Object.freeze({ type: 'string' }),
        startLine: Object.freeze({ type: 'number' }),
        endLine: Object.freeze({ type: 'number' }),
        offset: Object.freeze({ type: 'number' }),
        limit: Object.freeze({ type: 'number' }),
      }),
      required: Object.freeze(['reference']),
      additionalProperties: false,
    }),
  }),
});

/**
 * The bytes the restore tool costs in **every** request of a session.
 *
 * The number is a **byte** figure and it stays one: there is no measured
 * byte-token relation, and inventing one would dress an estimate up as a
 * measurement.
 *
 * The figure is measured over the **wire shape** — the same JSON the host
 * sends in the `tools[]` array — and not over the adapter's logical
 * parameters, so it includes the host's `{"type":"function","function":{…}}`
 * wrapper.
 *
 * @param {object} [shape] the wire shape to measure
 * @returns {{ totalBytes: number, nameBytes: number, descriptionBytes: number, schemaBytes: number }}
 */
export function measureRestoreSchemaOverhead(shape = RESTORE_TOOL_WIRE_SHAPE) {
  const inner = shape?.function ?? shape;
  const nameBytes = Buffer.byteLength(JSON.stringify(inner.name), 'utf8');
  const descriptionBytes = Buffer.byteLength(JSON.stringify(inner.description), 'utf8');
  const schemaBytes = Buffer.byteLength(JSON.stringify(inner.parameters), 'utf8');
  const totalBytes = Buffer.byteLength(JSON.stringify(shape), 'utf8');
  return Object.freeze({
    totalBytes,
    nameBytes,
    descriptionBytes,
    schemaBytes,
  });
}

