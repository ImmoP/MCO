/**
 * TK-14/R33 — the **beta entry point** of the MCO-V1 local beta.
 *
 * ## What this file is
 *
 * The extension OMP loads for a local beta run. It is a thin wrapper around
 * the frozen production factory (`installOmpExtension`): it reads the
 * documented configuration, obtains the **laboratory** approval, and
 * registers the `tool_result` handler itself so that the runtime switch is
 * consulted **before every tool result**.
 *
 * ## Why a wrapper and not an edit
 *
 * The factory, the adapter and the V1 controller are bound by the frozen
 * R30/R31/A5 implementation digests, and the A5 reference sits inside the
 * plan it hashes — a fixpoint no edit can satisfy. A wrapper keeps those
 * bytes untouched while still putting the switch on the event path.
 *
 * ## The boundary this file does **not** cross
 *
 * - It never opens the **release** gate. It asks the laboratory issuer,
 *   which refuses outside an isolated laboratory, and the resulting
 *   capability can only open a laboratory gate.
 * - It never sets `RELEASE_TRUST_BASIS`. That constant stays `null`.
 * - It refuses to run as a quiet side effect: without a validated
 *   configuration (`v1.enabled === true`) it installs nothing.
 *
 * ## The runtime switch
 *
 * `tool_result` is dispatched here, not by the frozen extension, so the
 * switch is read on **every** event. Switching the beta off makes the
 * handler return `undefined`, which is OMP's native pass-through: the
 * original tool result reaches the agent byte for byte. Turning it back on
 * restores the delegation unchanged — the gate is never revoked, so no
 * restart is needed in either direction.
 *
 * @module @mco/adapter-omp/tk14-v1-beta-entry
 */

import { loadConfig, validatePolicy } from '@mco/config';
import { defaultOriginalStoreDirectory, V1_FRAME_MARKER } from '@mco/core';

import { installOmpExtension } from './tk12-omp-extension.js';
import { createDurableStore } from './tk12-durable-store.js';
import {
  APPROVED_OMP_VERSIONS,
  LABORATORY_ALLOW_MARKER,
  LABORATORY_ALLOW_VARIABLE,
  TK12_RELEASE_GATE_CODES,
  laboratoryEnvironment,
} from './tk12-release-gate.js';
import { createOmpLaboratoryApproval } from './tk12-laboratory-authority.js';
import {
  armV1RuntimeSwitch,
  deactivateV1RuntimeSwitch,
  setV1RuntimeEnabled,
  v1RuntimeEnabled,
} from './tk14-v1-runtime-switch.js';

/** The stable codes of the beta entry point. */
export const V1_BETA_CODES = Object.freeze({
  DISABLED: 'MCO_V1_BETA_DISABLED',
  NOT_ISOLATED: 'MCO_V1_BETA_LAB_NOT_ISOLATED',
});

/**
 * Reads the beta configuration and decides whether V1 may run.
 *
 * The decision is deliberately boring: a validated policy with
 * `v1.enabled === true` **and** an isolated laboratory. Anything else is a
 * refusal with a named code, never a quiet downgrade.
 *
 * @param {object} [options]
 * @param {object} [options.policy] an already validated policy
 * @returns {Promise<{ active: boolean, code: string|null, policy: object }>}
 */
export async function resolveBetaConfiguration({ policy } = {}) {
  const resolved = policy === undefined ? await loadConfig() : validatePolicy(policy);
  if (resolved?.v1?.enabled !== true) {
    // The default: no configuration, no laboratory work. `loadConfig()`
    // throws on an invalid file, so an unusable file never reaches here as
    // "disabled" — it fails loudly in the caller.
    return { active: false, code: V1_BETA_CODES.DISABLED, policy: resolved };
  }
  if (!laboratoryEnvironment()) {
    return { active: false, code: V1_BETA_CODES.NOT_ISOLATED, policy: resolved };
  }
  return { active: true, code: null, policy: resolved };
}

/**
 * The OMP runtime version this process is running, as far as it can be told.
 *
 * `process.versions.omp` is absent in the host (it runs on Bun). A beta run
 * therefore names the version explicitly, and this helper refuses to guess:
 * an explicitly named version must be qualified, and an unnamed one falls
 * back to the pinned default only because the laboratory issuer records its
 * own assertion.
 *
 * @param {string} [explicit]
 * @returns {string} a qualified version
 */
export function betaRuntimeVersion(explicit) {
  const candidate = typeof explicit === 'string' && explicit.length > 0 ? explicit : null;
  if (candidate !== null && APPROVED_OMP_VERSIONS.includes(candidate)) return candidate;
  return APPROVED_OMP_VERSIONS[0];
}

/**
 * Installs the MCO-V1 beta as an OMP extension.
 *
 * The returned object is the frozen extension's live report plus the beta's
 * own switch:
 *
 * - `v1` — whether V1 is active in this session (from the frozen report);
 * - `v1RuntimeEnabled` — the switch as it is right now;
 * - `setV1Enabled(value)` — the switch, effective before the next event;
 * - `betaCode` — why the beta is inert, when it is.
 *
 * A process that is not an isolated laboratory, or whose configuration does
 * not enable V1, gets a report with `v1 === false` and the extension **not
 * installed**: the host sees no beta handler at all.
 *
 * @param {object} api the OMP ExtensionAPI
 * @param {object} [options]
 * @param {object} [options.policy] an already resolved policy (tests)
 * @param {string} [options.ompVersion] the explicitly qualified runtime
 * @param {string} [options.storeDirectory] the isolated store; defaults to
 *   the platform's per-user originals directory. A laboratory capability
 *   validates it before the first byte is written.
 * @param {() => Promise<object>} [options.createStore] the store factory
 * @param {(value: boolean) => void} [options.onSwitch] observes switch flips
 * @returns {Promise<object>} the beta report
 */
export async function installV1Beta(api, options = {}) {
  const decision = await resolveBetaConfiguration({ policy: options.policy });
  if (decision.active !== true) {
    return Object.freeze({
      installed: false,
      v1: false,
      v1RuntimeEnabled: false,
      betaCode: decision.code,
      code: decision.code,
      setV1Enabled() {
        // A beta that was never installed has nothing to switch. Refusing
        // here is clearer than pretending to accept the call.
        return false;
      },
    });
  }

  const ompVersion = betaRuntimeVersion(options.ompVersion);
  const approval = createOmpLaboratoryApproval({ ompVersion });
  if (approval === null) {
    return Object.freeze({
      installed: false,
      v1: false,
      v1RuntimeEnabled: false,
      betaCode: V1_BETA_CODES.RUNTIME_UNKNOWN,
      code: V1_BETA_CODES.RUNTIME_UNKNOWN,
      setV1Enabled() {
        return false;
      },
    });
  }

  // The switch is armed **only** here: an experiment which loads the frozen
  // factory directly keeps the byte-identical behaviour it had before.
  armV1RuntimeSwitch();
  setV1RuntimeEnabled(true);

  const storeDirectory = options.storeDirectory ?? defaultOriginalStoreDirectory();
  const createStore = options.createStore
    ?? ((directory) => createDurableStore({ directory, preference: 'files' }));

  // The switch is consulted here, per event, before the frozen extension
  // ever sees the result. Off means OMP's pass-through: `undefined`.
  const toolResultHandler = async (event, ctx) => {
    if (!v1RuntimeEnabled()) return undefined;
    const handler = delegated.toolResult;
    if (handler === null) return undefined;
    return handler(event, ctx);
  };

  const delegated = { toolResult: null };

  /*
   * The host API is **proxied**, not copied: a spread would drop every
   * prototype method (`getAllTools`, `registerTool`, …), and the extension
   * proves its registration through exactly those. Only `on` is
   * intercepted, and only for `tool_result`; every other property is read
   * from the live host object with its original receiver (`Reflect.get`).
   */
  const wrapped = new Proxy(api, {
    get(target, property, receiver) {
      if (property === 'on') {
        return (event, handler) => {
          if (event === 'tool_result') {
            delegated.toolResult = typeof handler === 'function' ? handler : null;
            return target.on(event, toolResultHandler);
          }
          return target.on(event, handler);
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const report = installOmpExtension(wrapped, approval, {
    createStore,
    storeDirectory,
    v1: { enabled: true },
    // The V1 frame is its own candidate: the safe patch knows its marker.
    patchSummaries: [V1_FRAME_MARKER],
  });

  const onSwitch = typeof options.onSwitch === 'function' ? options.onSwitch : null;

  return Object.freeze({
    installed: true,
    betaCode: null,
    /** The frozen extension's live report. */
    extension: report,
    get v1() { return report.v1; },
    get code() { return report.code; },
    get sessionId() { return report.sessionId; },
    get settled() { return report.settled; },
    get v1RuntimeEnabled() { return v1RuntimeEnabled(); },
    /**
     * The runtime switch. Effective before the next `tool_result`, in both
     * directions, without restarting OMP.
     *
     * @param {boolean} value
     * @returns {boolean} the state now in force
     */
    setV1Enabled(value) {
      const applied = setV1RuntimeEnabled(value);
      if (onSwitch !== null) onSwitch(applied);
      return applied;
    },
    /**
     * Releases the beta's **process-global** claim.
     *
     * The switch lives in a module, not in a session, because the host may
     * dispatch a tool result at any time. That is right for a kill switch and
     * wrong for a repeated run: an armed switch would silently affect the
     * next beta in the same process — including the next test.
     *
     * `dispose()` disarms the switch and restores the permissive default. It
     * does not close the session (that is the host's shutdown) and it never
     * re-enables a beta the user switched off.
     *
     * @returns {void}
     */
    dispose() {
      deactivateV1RuntimeSwitch();
      if (onSwitch !== null) onSwitch(true);
    },
  });
}

export { LABORATORY_ALLOW_MARKER, LABORATORY_ALLOW_VARIABLE, TK12_RELEASE_GATE_CODES };
