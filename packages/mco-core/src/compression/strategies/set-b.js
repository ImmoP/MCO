/**
 * TK-10 — **compressor set B**: search result, tabular/config, dense-line
 * eliding.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.9` (set and order), Issue #23.
 *
 * **Registration order is deliberate.** The dispatcher breaks confidence ties
 * by registration order, so the order below is the documented precedence:
 *
 * 1. `search` (R) — a `grep`/`rg` result dump. The most specific shape of
 *    the three.
 * 2. `tabular-config` (R) — a delimiter-separated table or an INI block.
 * 3. `text-lines` (R) — dense-line eliding, the **catch-all**.
 *
 * The catch-all is registered **last** and carries the **lowest** confidence
 * of the whole MVP catalogue, so it can only win when no specific strategy
 * recognised the text. That is the property §5.9 asks of position 6
 * ("Auffangnetz"): it must not take a text that a specific compressor
 * understands better.
 *
 * **Admissibility.** The admissibility decision of each member of this set is
 * a **measurement**, not a declaration: `docs/development/tk-10-admissibility.md`
 * records it, and the TK-14 benchmark produces the numbers. A member whose
 * measurement shows no reduction is **not admitted** to the MVP catalogue,
 * and the benchmark output names it as such.
 *
 * Like set A, no strategy in this set is class I, none performs I/O, none
 * holds state, none consults a clock, a locale or the environment, and none
 * throws: a failure is `kind: 'error'`, which the orchestration answers with
 * the verbatim original (§5.6).
 */

export {
  SEARCH_ELISION_MARKER,
  SEARCH_STRATEGY_ID,
  SEARCH_SUMMARY_MARKER,
  createSearchStrategy,
  isSearchMatchLine,
  parseSearchMatch,
} from './search-result.js';

export {
  TABULAR_STRATEGY_ID,
  TABULAR_SUMMARY_MARKER,
  cellValue,
  createTabularConfigStrategy,
  splitDelimitedRow,
} from './tabular-config.js';

export {
  DENSE_LINE_OMISSION_MARKER,
  DENSE_LINE_STRATEGY_ID,
  DENSE_LINE_SUMMARY_MARKER,
  createDenseLineStrategy,
} from './dense-lines.js';

import { createSearchStrategy } from './search-result.js';
import { createTabularConfigStrategy } from './tabular-config.js';
import { createDenseLineStrategy } from './dense-lines.js';

/**
 * Builds the three TK-10 strategies in their documented order.
 *
 * @returns {readonly object[]} fresh frozen strategy objects
 */
export function createCompressorSetB() {
  return Object.freeze([
    createSearchStrategy(),
    createTabularConfigStrategy(),
    createDenseLineStrategy(),
  ]);
}
