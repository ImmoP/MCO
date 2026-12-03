/**
 * TK-14/R33 — the **runtime switch** of the MCO-V1 local beta.
 *
 * ## Why a separate module
 *
 * The switch has to be consulted **before every `tool_result`**, not once at
 * factory time. The file which dispatches that event
 * (`tk12-omp-extension.js`) is bound by the frozen R30/R31/A5 implementation
 * digests: changing one byte changes the A5 plan digest, and the A5 reference
 * lives *inside* the plan it hashes — a fixpoint no edit can satisfy. The
 * switch therefore lives here, and the beta entry point consults it in the
 * handler it registers itself, before delegating to the frozen extension.
 *
 * ## What it can and cannot do
 *
 * A kill switch may only ever **reduce** capability, so its default state is
 * the permissive one and turning it back on restores exactly the state that
 * existed before. It can therefore never activate V1: activation is the
 * configuration block (`v1.enabled`) plus the laboratory authority, and this
 * module reads neither.
 *
 * ## Why it is armed, not always-on
 *
 * The same extension also runs in experiments that are not a user's beta. An
 * **unarmed** process therefore reports the switch as unset, and the beta
 * entry point is the only caller of {@link armV1RuntimeSwitch}.
 *
 * ## Reversibility
 *
 * Disabling never revokes the gate. `admit()` spends a single-use nonce and
 * `revoke()` is terminal, so a switch built on either could not be undone
 * without a restart. The gate keeps its admitted state untouched; only the
 * *decision to delegate* changes, for as long as the switch says so.
 */

/** Whether the beta wired the switch in this process. */
let armed = false;

/** Whether the beta currently lets a tool result reach V1. */
let enabled = true;

/** Arms the switch. Called once, by the beta entry point. */
export function armV1RuntimeSwitch() {
  armed = true;
}

/** Whether the switch is wired in this process. */
export function v1RuntimeSwitchArmed() {
  return armed;
}

/**
 * Turns V1 processing on or off for the **next** tool result.
 *
 * Takes effect before the next event, in both directions, without a restart.
 * A non-boolean is refused rather than coerced: a switch that guesses is not
 * a switch.
 *
 * @param {boolean} value
 * @returns {boolean} the state now in force
 */
export function setV1RuntimeEnabled(value) {
  if (typeof value !== 'boolean') {
    throw new TypeError('MCO_V1_RUNTIME_SWITCH_NOT_BOOLEAN');
  }
  enabled = value;
  return enabled;
}

/** Whether V1 processing is currently allowed. */
export function v1RuntimeEnabled() {
  return enabled;
}

/**
 * Releases the beta's claim on the process.
 *
 * The switch is **process-global** — the host may dispatch a tool result at
 * any time — so something has to give the claim back, or a second beta in
 * the same process inherits the first one's state. Disarming restores the
 * permissive default, which is the state an unarmed process has: it blocks
 * nothing and activates nothing.
 *
 * Disarming never re-enables a beta the user switched off *while it was
 * armed*: the caller disposes a beta it owns, and a fresh install starts
 * from the documented default anyway.
 */
export function deactivateV1RuntimeSwitch() {
  armed = false;
  enabled = true;
}

/**
 * Resets the switch. Test-only: this state is process-global and must not
 * leak between test cases.
 */
export function resetV1RuntimeSwitch() {
  armed = false;
  enabled = true;
}
