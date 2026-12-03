/**
 * The immutable compressor registry (TK-06).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.1`, `§5.2`, `§5.3`, `§5.10`,
 * `docs/development/tk-06-implementation.md` rule 1.
 *
 * **Strict admission.** Registration validates the whole strategy object
 * before it can be dispatched to:
 *
 * - a stable `id` of bounded printable shape,
 * - a declared class **L** or **R** — **I is refused**, because an
 *   irreversible transform of content an agent reads is forbidden (§5.3),
 * - `detect(text)` returning a numeric confidence 0..1,
 * - `compress(input)` and, for **L**, a `decode(text)` inverse.
 *
 * Duplicate ids are refused rather than shadowed: a second strategy with the
 * same id would make the registry order decide which implementation runs.
 *
 * **Errors are content-free.** A rejection names the offending *id* (a value
 * the strategy itself declared) and never text, a return value or a captured
 * error message.
 *
 * The registry is frozen: it is a value, not a growing list, so registration
 * order is fixed once and the dispatcher's tie-break is reproducible.
 */

import {
  ALLOWED_REVERSIBILITY,
  CompressionContractError,
  STRATEGY_ID_PATTERN,
} from './contracts.js';

/**
 * @typedef {object} CompressInput
 * @property {string} text the tool-result body, unchanged
 * @property {'read'|'bash'|'grep'|'find'|'glob'|'other'} [toolHint]
 * @property {number} byteLength UTF-8 byte length of `text`
 */

/**
 * @typedef {object} CompressResult
 * @property {'ok'|'error'} kind
 * @property {'L'|'R'} reversibility
 * @property {string} [text] the compressed form; for R it carries the reference
 * @property {object} [storeRef] for R only: the session-bound reference
 * @property {number} originalBytes
 * @property {number} compressedBytes
 * @property {readonly string[]} [protectedHits]
 * @property {string} [reason] a content-free reason for `kind: 'error'`
 */

/**
 * Validates one strategy's shape. Pure, synchronous and side-effect free.
 *
 * @param {unknown} strategy
 * @returns {Readonly<{ id: string, reversibility: 'L'|'R', detect: Function,
 *   compress: Function, decode?: Function }>}
 * @throws {CompressionContractError}
 */
export function validateStrategy(strategy) {
  if (strategy === null || typeof strategy !== 'object') {
    throw new CompressionContractError('MCO_COMPRESS_STRATEGY_INVALID');
  }
  const { id, reversibility, detect, compress, decode } = strategy;
  if (typeof id !== 'string' || !STRATEGY_ID_PATTERN.test(id)) {
    throw new CompressionContractError('MCO_COMPRESS_STRATEGY_INVALID');
  }
  const detail = { strategyId: id };
  if (!ALLOWED_REVERSIBILITY.includes(reversibility)) {
    throw new CompressionContractError('MCO_COMPRESS_STRATEGY_UNSAFE_CLASS', detail);
  }
  if (typeof detect !== 'function' || typeof compress !== 'function') {
    throw new CompressionContractError('MCO_COMPRESS_STRATEGY_INVALID', detail);
  }
  if (reversibility === 'L' && typeof decode !== 'function') {
    // An L strategy without an inverse cannot prove its round trip, and an
    // unproven lossless claim is exactly what §5.4 forbids.
    throw new CompressionContractError('MCO_COMPRESS_STRATEGY_INVALID', detail);
  }
  if (decode !== undefined && typeof decode !== 'function') {
    throw new CompressionContractError('MCO_COMPRESS_STRATEGY_INVALID', detail);
  }
  return Object.freeze({
    id,
    reversibility,
    detect,
    compress,
    ...(decode === undefined ? {} : { decode }),
  });
}

/**
 * Builds the immutable registry.
 *
 * The strategies are validated in the caller's order and that order is kept:
 * it is the dispatcher's explicit registration-order tie-break, never an
 * accident of a `Set` or `Map` iteration.
 *
 * @param {Iterable<object>} [strategies]
 * @returns {Readonly<{ strategies: readonly object[], get: (id: string) => object | undefined,
 *   has: (id: string) => boolean, size: number, ids: readonly string[] }>}
 * @throws {CompressionContractError}
 */
export function createCompressorRegistry(strategies = []) {
  if (strategies === null || typeof strategies !== 'object' || typeof strategies[Symbol.iterator] !== 'function') {
    throw new CompressionContractError('MCO_COMPRESS_STRATEGY_INVALID');
  }

  const accepted = [];
  const byId = new Map();
  for (const candidate of strategies) {
    const strategy = validateStrategy(candidate);
    if (byId.has(strategy.id)) {
      throw new CompressionContractError('MCO_COMPRESS_DUPLICATE_ID', { strategyId: strategy.id });
    }
    byId.set(strategy.id, strategy);
    accepted.push(strategy);
  }

  const ordered = Object.freeze(accepted);
  const ids = Object.freeze(ordered.map((strategy) => strategy.id));

  /** @param {string} id */
  function get(id) {
    return typeof id === 'string' ? byId.get(id) : undefined;
  }

  /** @param {string} id */
  function has(id) {
    return typeof id === 'string' && byId.has(id);
  }

  return Object.freeze({
    strategies: ordered,
    ids,
    size: ordered.length,
    get,
    has,
  });
}

