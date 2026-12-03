/**
 * TK-14/R29 — MCO-V1: the selector.
 *
 * **What it does.** It chooses the chunks of a stored original which the
 * agent should see immediately, within a byte budget.
 *
 * **Two signals, two budgets.**
 *
 * 1. **Salience** (mandatory). A chunk which carries a line that stands out
 *    — a diagnostic, or a numeric outlier in a table column — is selected.
 *    Salience is not negotiable: when the salient chunks do not fit into the
 *    *hard* limit, the selection gives up and the original stays untouched.
 *    Within the hard limit the salient chunks are always published, even
 *    when they exceed the *target* budget: a fact beats a byte.
 * 2. **Intent** (additive). The remaining budget goes to the chunks which
 *    match the terms of the task intention — the user's prompt and the tool's
 *    own input. The score is an IDF-weighted term coverage over the chunks
 *    of this very document, plus a bonus for a literal which the tool input
 *    quoted and the chunk contains. The intent only contributes when it
 *    **discriminates**: when more than half of the chunks match it, the
 *    ranking says nothing, and a selection which cannot say anything is not
 *    published.
 *
 * **No LLM, no network, no clock.** The score is a pure function of the
 * document and the intention; the same inputs always produce the same
 * selection.
 *
 * **The conservative direction.** When the selection cannot be trusted to
 * cover the intention — too much salient content for the hard limit, no
 * usable intention at all, or nothing to gain — the result is `unchanged`:
 * the caller keeps the original. A selection which might hide a fact is
 * worse than no selection at all.
 */

import { chunkBytes, V1_CHUNK_MAX_BYTES, V1_CHUNK_TARGET_BYTES } from './chunker.js';

/** The target budget for the published excerpt, in bytes. */
export const V1_EXCERPT_BUDGET_BYTES = 1024;

/**
 * The hard limit for the published excerpt, in bytes.
 *
 * The target budget is what the excerpt normally costs. The hard limit is
 * what it may cost when the salient content alone needs more — a fact which
 * is not published is a fact which is lost.
 */
export const V1_MAX_EXCERPT_BYTES = 8192;

/** The bonus a literal from the tool input earns in a chunk which has it. */
export const V1_LITERAL_BONUS = 4;

/** The shortest term which carries a signal. */
const V1_MIN_TERM_LENGTH = 2;

/** A literal shorter than this is noise (`'a'`, `'|'`). */
const V1_MIN_LITERAL_LENGTH = 3;

/** The maximum number of terms one intention contributes. */
const V1_MAX_TERMS = 64;

/** The maximum number of literals one tool input contributes. */
const V1_MAX_LITERALS = 16;

/**
 * The function words which carry no signal.
 *
 * They are removed from the intention because a prompt is mostly function
 * words, and a term which every chunk contains discriminates nothing. The
 * list is short and closed: an unknown word is kept.
 */
export const V1_STOP_WORDS = Object.freeze(new Set([
  'an', 'and', 'any', 'are', 'as', 'at', 'be', 'but', 'by', 'can', 'did',
  'does', 'do', 'each', 'every', 'for', 'from', 'had', 'has', 'have', 'how',
  'into', 'is', 'it', 'its', 'just', 'not', 'of', 'on', 'one', 'only', 'or',
  'other', 'our', 'out', 'over', 'own', 'per', 'same', 'shall', 'should', 'so',
  'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there',
  'these', 'they', 'this', 'those', 'to', 'too', 'under', 'up', 'use', 'very',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who',
  'whom', 'why', 'will', 'with', 'would', 'you', 'your',
]));

/**
 * The tokens of a text: lower case, alphanumeric runs of at least two
 * characters, without the function words.
 *
 * @param {string} text
 * @returns {string[]}
 */
export function termsOf(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const terms = [];
  for (const match of text.toLowerCase().matchAll(/[a-z0-9][a-z0-9_]*/g)) {
    const term = match[0];
    if (term.length < V1_MIN_TERM_LENGTH) continue;
    if (V1_STOP_WORDS.has(term)) continue;
    terms.push(term);
    if (terms.length >= V1_MAX_TERMS) break;
  }
  return terms;
}

/**
 * The literals a tool input quotes: the substrings inside single quotes,
 * double quotes or backticks.
 *
 * @param {readonly string[]} values
 * @returns {string[]}
 */
export function literalsOf(values) {
  const literals = [];
  for (const value of values) {
    if (typeof value !== 'string' || value.length === 0) continue;
    for (const match of value.matchAll(/'([^']{3,})'|"([^"]{3,})"|`([^`]{3,})`/g)) {
      const literal = match[1] ?? match[2] ?? match[3];
      if (typeof literal !== 'string') continue;
      literals.push(literal.toLowerCase());
      if (literals.length >= V1_MAX_LITERALS) return literals;
    }
  }
  return literals;
}

/**
 * The string values of a tool input, one level deep.
 *
 * @param {unknown} input
 * @returns {string[]}
 */
export function toolInputStrings(input) {
  if (input === null || typeof input !== 'object') return [];
  const values = [];
  for (const key of Object.keys(input).sort()) {
    const value = input[key];
    if (typeof value === 'string' && value.length > 0) values.push(value);
    else if (Array.isArray(value)) {
      for (const entry of value) {
        if (typeof entry === 'string' && entry.length > 0) values.push(entry);
      }
    }
  }
  return values;
}

/**
 * The intention of one tool result: the terms and the literals.
 *
 * @param {object} [intent]
 * @param {string} [intent.prompt] the user's prompt of the current agent run
 * @param {unknown} [intent.toolInput] the tool's own input
 * @returns {{ terms: string[], literals: string[] }}
 */
export function buildIntent(intent = {}) {
  const prompt = typeof intent.prompt === 'string' ? intent.prompt : '';
  const inputStrings = toolInputStrings(intent.toolInput);
  const terms = [...termsOf(prompt)];
  for (const value of inputStrings) terms.push(...termsOf(value));
  const unique = [];
  const seen = new Set();
  for (const term of terms) {
    if (seen.has(term)) continue;
    seen.add(term);
    unique.push(term);
    if (unique.length >= V1_MAX_TERMS) break;
  }
  return { terms: unique, literals: literalsOf(inputStrings) };
}

/**
 * Scores every chunk against the intention.
 *
 * @param {readonly object[]} chunks
 * @param {Uint8Array} bytes
 * @param {{ terms: string[], literals: string[] }} intent
 * @returns {readonly number[]} the score per chunk
 */
export function scoreChunks(chunks, bytes, intent) {
  const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
  const chunkText = chunks.map((chunk) => decoder
    .decode(bytes.subarray(chunk.startByte, chunk.endByte))
    .toLowerCase());
  const chunkTerms = chunkText.map((text) => new Set(termsOf(text)));

  const documentFrequency = new Map();
  for (const terms of chunkTerms) {
    for (const term of terms) {
      documentFrequency.set(term, (documentFrequency.get(term) ?? 0) + 1);
    }
  }
  const total = Math.max(1, chunks.length);
  const idf = (term) => Math.log((total + 1) / ((documentFrequency.get(term) ?? 0) + 1)) + 1;

  const literalEntries = intent.literals.map((literal) => ({
    literal,
    weight: Math.log((total + 1) / (1 + chunkText.filter((text) => text.includes(literal)).length)) + 1,
  }));

  return chunks.map((chunk, index) => {
    let score = 0;
    for (const term of intent.terms) {
      if (!chunkTerms[index].has(term)) continue;
      score += idf(term);
    }
    for (const entry of literalEntries) {
      if (!chunkText[index].includes(entry.literal)) continue;
      score += V1_LITERAL_BONUS * entry.weight;
    }
    return score;
  });
}

/**
 * Chooses the chunks.
 *
 * @param {object} options
 * @param {Uint8Array} options.bytes the stored bytes
 * @param {readonly object[]} [options.chunks]
 * @param {{ terms: string[], literals: string[] }} [options.intent]
 * @param {number} [options.budget] the target budget
 * @param {number} [options.maxExcerptBytes] the hard limit
 * @param {number} [options.targetBytes]
 * @param {number} [options.maxBytes]
 * @returns {object} the selection
 */
export function selectChunks(options = {}) {
  const bytes = options.bytes ?? new Uint8Array(0);
  const budget = options.budget ?? V1_EXCERPT_BUDGET_BYTES;
  const maxExcerptBytes = options.maxExcerptBytes ?? V1_MAX_EXCERPT_BYTES;
  const chunks = options.chunks ?? chunkBytes(bytes, {
    targetBytes: options.targetBytes ?? V1_CHUNK_TARGET_BYTES,
    maxBytes: options.maxBytes ?? V1_CHUNK_MAX_BYTES,
  });
  const intent = options.intent ?? { terms: [], literals: [] };

  const unchanged = (reason, scores) => Object.freeze({
    status: 'unchanged',
    reason,
    selected: Object.freeze([]),
    omitted: Object.freeze([]),
    scores: Object.freeze(scores ?? []),
    budget,
    maxExcerptBytes,
  });

  if (chunks.length === 0) return unchanged('MCO_V1_NO_CHUNKS');

  const scores = scoreChunks(chunks, bytes, intent);
  const mandatory = chunks.filter((chunk) => chunk.salient === true);
  const mandatoryBytes = mandatory.reduce((sum, chunk) => sum + chunk.bytes, 0);

  if (mandatoryBytes > maxExcerptBytes) {
    // Too much of the document is worth keeping. Cutting would drop a fact,
    // and a dropped fact is worse than a large tool result.
    return unchanged('MCO_V1_SALIENCE_OVERFLOW', scores);
  }

  const chosen = new Set(mandatory.map((chunk) => chunk.ordinal));
  let used = mandatoryBytes;

  const matching = chunks
    .map((chunk, index) => ({ chunk, score: scores[index] }))
    .filter((entry) => entry.score > 0 && !chosen.has(entry.chunk.ordinal));
  const discriminating = matching.length * 2 <= chunks.length;

  if (discriminating) {
    const byScore = [...matching].sort((left, right) => (
      right.score - left.score || left.chunk.ordinal - right.chunk.ordinal
    ));
    for (const entry of byScore) {
      if (used + entry.chunk.bytes > budget) continue;
      chosen.add(entry.chunk.ordinal);
      used += entry.chunk.bytes;
    }
  }

  const selected = chunks.filter((chunk) => chosen.has(chunk.ordinal));
  if (selected.length === chunks.length) {
    // Everything is selected: publishing the chunks would publish the
    // original, and a reference to a full original nobody needs is overhead.
    return unchanged('MCO_V1_NOTHING_OMITTED', scores);
  }

  if (selected.length === 0) return unchanged('MCO_V1_NO_SELECTION', scores);

  const selectedSet = new Set(selected.map((chunk) => chunk.ordinal));
  const omitted = chunks.filter((chunk) => !selectedSet.has(chunk.ordinal));
  return Object.freeze({
    status: 'selected',
    reason: 'MCO_V1_SELECTED',
    selected: Object.freeze(selected),
    omitted: Object.freeze(omitted),
    scores: Object.freeze(scores),
    budget,
    maxExcerptBytes,
    discriminating,
    mandatoryBytes,
  });
}
