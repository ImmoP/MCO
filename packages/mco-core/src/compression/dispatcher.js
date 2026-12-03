/**
 * The deterministic dispatcher (TK-06).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.1`, `§5.6`, `§5.10`,
 * `docs/planning/draft-03-kompressionskern.md §8.3`,
 * `docs/development/tk-06-implementation.md` rule 2.
 *
 * **Selection rule.** Every registered strategy's `detect` is evaluated once,
 * in registration order. A confidence that is not a finite number in `[0, 1]`
 * is discarded with a diagnostic; a `detect` that throws is discarded with a
 * diagnostic. The remaining candidates are ordered by
 *
 * 1. higher confidence first,
 * 2. earlier registration order second.
 *
 * Nothing else is consulted — not a `Map` iteration, not the locale, not a
 * clock. The tie-break is the registry's explicit order, so the same registry
 * and the same input always select the same strategy.
 *
 * **The tool hint is an optimisation, never truth.** It is forwarded to the
 * strategy in `CompressInput`, where a strategy may use it to narrow its own
 * work. It cannot raise a confidence, cannot force a selection and cannot pick
 * a strategy that `detect` did not rank first. A hint that contradicts the
 * content therefore leaves the selection unchanged.
 *
 * **"Unclassifiable" is a result.** If no strategy clears the confidence
 * threshold, the dispatcher returns `selected: null` with the
 * `MCO_COMPRESS_UNCLASSIFIED` diagnostic. There is no catch-all strategy: a
 * transform of arbitrary bytes would be an irreversible guess, which §5.3
 * forbids.
 */

import {
  compressionDiagnostic,
  normalizeConfidence,
  TOOL_HINTS,
} from './contracts.js';

/** A strategy must be at least this confident to be selected. */
export const DEFAULT_MIN_CONFIDENCE = 0.5;

/**
 * Builds the dispatcher over an immutable registry.
 *
 * @param {object} options
 * @param {{ strategies: readonly object[], get: Function }} options.registry
 * @param {number} [options.minimumConfidence] 0..1, default 0.5
 * @returns {Readonly<{ detect: Function, candidates: Function,
 *   minimumConfidence: number, diagnostics: Readonly<object> }>}
 */
export function createDispatcher({ registry, minimumConfidence = DEFAULT_MIN_CONFIDENCE } = {}) {
  if (registry === null || typeof registry !== 'object' || !Array.isArray(registry.strategies)) {
    throw new TypeError('dispatcher requires an immutable compressor registry');
  }
  const threshold = normalizeConfidence(minimumConfidence);
  if (threshold === null) {
    throw new RangeError('minimumConfidence must be a finite number between 0 and 1');
  }

  const strategies = registry.strategies;

  /**
   * Evaluates every strategy and returns the ordered candidates.
   *
   * The returned list is a fresh array; the strategies themselves are the
   * frozen registry entries. Diagnostics are content-free and ordered by
   * registration, so the trace is deterministic too.
   *
   * @param {string} text
   * @param {{ toolHint?: string }} [options]
   * @returns {Readonly<{ candidates: readonly object[], selected: object | null,
   *   confidence: number, toolHint: string, diagnostics: readonly object[] }>}
   */
  function detect(text, options = {}) {
    if (typeof text !== 'string') {
      throw new TypeError('dispatcher input must be a string');
    }
    const hint = TOOL_HINTS.includes(options.toolHint) ? options.toolHint : 'other';
    const candidates = [];
    const diagnostics = [];

    for (let index = 0; index < strategies.length; index += 1) {
      const strategy = strategies[index];
      let confidence;
      try {
        confidence = normalizeConfidence(strategy.detect(text));
      } catch {
        diagnostics.push(compressionDiagnostic('MCO_COMPRESS_DETECT_FAILED', {
          strategyId: strategy.id,
          phase: 'detect',
        }));
        continue;
      }
      if (confidence === null) {
        diagnostics.push(compressionDiagnostic('MCO_COMPRESS_DETECT_INVALID', {
          strategyId: strategy.id,
          phase: 'detect',
        }));
        continue;
      }
      candidates.push(Object.freeze({ id: strategy.id, strategy, confidence, order: index }));
    }

    // Explicit, total order: confidence descending, then registration order.
    // `Array.prototype.sort` is stable, but the comparator states the rule in
    // full so the outcome does not depend on that guarantee being remembered.
    candidates.sort((left, right) => right.confidence - left.confidence || left.order - right.order);

    const winner = candidates.length > 0 && candidates[0].confidence >= threshold
      ? candidates[0]
      : null;

    if (winner === null) {
      diagnostics.push(compressionDiagnostic('MCO_COMPRESS_UNCLASSIFIED', { phase: 'detect' }));
    }

    return Object.freeze({
      candidates: Object.freeze(candidates.slice()),
      selected: winner === null ? null : winner.strategy,
      confidence: winner === null ? 0 : winner.confidence,
      toolHint: hint,
      diagnostics: Object.freeze(diagnostics),
    });
  }

  return Object.freeze({
    detect,
    candidates: (text, options) => detect(text, options).candidates,
    minimumConfidence: threshold,
  });
}
