/**
 * TK-14 / R18 — the **thinking capability** of the models this repository
 * drives, declared truthfully.
 *
 * ## Why the declaration matters
 *
 * Since **OMP 18.21.0** the host probes the thinking capability of a
 * model whose declaration says nothing about reasoning. The probe asks
 * the model a trivial question **without a tool palette**
 * ("What is 17 times 23? Answer with only the number.") once per
 * candidate reasoning effort — `minimal`, `low`, `medium`, `high`,
 * `xhigh`, `max` and one request without `reasoning_effort` — so
 * **seven** extra requests per (provider, api, endpoint, model) with a
 * cold cache. The result is cached in the `thinking_capability` table of
 * the host's `models.db`.
 *
 * The host's own resolution (read from the bundled JavaScript of
 * `omp/18.22.0`):
 *
 * ```js
 * // e = the model definition, c = an explicit effort list
 * if (e.reasoning === false && !li(e, r) && (a.unverified !== true || c !== undefined)) {
 *   return;                       // no thinking at all — and no probe
 * }
 * const d = !li(e, r) && c === undefined;   // the model does not declare reasoning
 * if (d) {
 *   if ((e.kind ?? "chat") !== "chat" || !A && a.unverified !== true) return;
 *   return { mode: ..., efforts: ct, unverified: true };   // -> the host probes
 * }
 * ```
 *
 * `li(e, r)` is true when the model declares `reasoning: true`. So a
 * model which declares its capability is **never probed**: `reasoning:
 * false` means "this model does not reason" (and then no reasoning
 * effort is sent either), `reasoning: true` means "this model reasons"
 * (and the host uses its default effort range without probing).
 *
 * ## Why the declaration must be true
 *
 * A wrong declaration is not a harmless optimisation: `reasoning: false`
 * on a model which reasons would **silently suppress** its thinking, and
 * `reasoning: true` on a model which does not reason would make the host
 * send a `reasoning_effort` the endpoint does not understand. The
 * capability of every model below is therefore taken from a source which
 * can be checked:
 *
 * - **The local script mocks** answer from a fixed script. They produce
 *   no reasoning tokens, they report a usage without reasoning details,
 *   and they ignore `reasoning_effort`. Their capability is
 *   `reasoning: false`.
 * - **The pinned live route** `manifest/minimax/MiniMax-M3-subscription`
 *   resolves to the MiniMax-M3 model of the manifest gateway. OMP's own
 *   catalog declares that model — `"minimax-m3": { ..., reasoning: true }`
 *   — and the local provider configuration declares the same gateway's
 *   `auto` route with `reasoning: true` and
 *   `compat.supportsReasoningEffort: true`, which is the route the
 *   recorded live runs of this repository used successfully. Its
 *   capability is `reasoning: true`.
 *
 * @module scripts/tk14-model-capability
 */

/** The **pinned live route** of the autonomous benchmark. */
export const PINNED_LIVE_MODEL = 'manifest/minimax/MiniMax-M3-subscription';

/**
 * The **capability** of the models whose source is known.
 *
 * Every entry is a measured or documented fact about a **model**, never
 * a wish to save requests.
 */
export const REASONING_CAPABILITY = Object.freeze({
  [PINNED_LIVE_MODEL]: true,
});

/**
 * The **thinking capability** of a model.
 *
 * @param {string} model the model of the route, e.g. `provider/id`
 * @returns {boolean} whether the model reasons
 */
export function reasoningCapabilityOf(model) {
  if (typeof model === 'string' && REASONING_CAPABILITY[model] !== undefined) {
    return REASONING_CAPABILITY[model];
  }
  // Every other model of this repository is a **local script mock**.
  return false;
}

/**
 * The **YAML** which declares the capability of a model.
 *
 * The fragment is indented for a model entry of `models.yml` (six
 * spaces for the list item, eight for its keys).
 *
 * @param {string} model the model of the route, e.g. `provider/id`
 * @returns {string} the YAML fragment, with a trailing newline
 */
export function reasoningDeclaration(model) {
  return reasoningCapabilityOf(model)
    ? '        reasoning: true\n'
    : '        reasoning: false\n';
}
