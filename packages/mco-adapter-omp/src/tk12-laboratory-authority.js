/**
 * TK-12: the **laboratory** authority — the explicitly isolated offline
 * laboratory's own way to obtain a capability.
 *
 * **This is not a production release API.** It cannot open a release gate:
 * a capability minted here carries the `laboratory` authority, and a gate
 * created for the `release` authority refuses it with
 * `MCO_OMP_RELEASE_AUTHORITY_MISMATCH`. The separation is technical, not a
 * naming convention: the two authorities are different brands inside
 * `tk12-release-gate.js`, and the gate accepts exactly one of them.
 *
 * **Why it exists at all.** The native host integration has to drive the
 * *production* extension factory — not a laboratory copy of it — against a
 * real OMP process. Without a way to obtain a capability in that isolated
 * run, the product path could never be exercised end to end. The laboratory
 * authority is that way, and it is deliberately hard to reach by accident:
 *
 * - the issuer inside `tk12-release-gate.js` refuses to issue unless the
 *   laboratory marker **and** an isolated laboratory home are present, and
 *   that check lives inside the trust boundary, not in the caller;
 * - the approval it produces is marked `laboratory` and can only open a
 *   laboratory gate;
 * - the store it points at is the isolated laboratory store (see
 *   `installOmpExtension`'s `createStore` dependency), never a user store.
 *
 * The release authority lives in `tk12-release-gate.js` and needs the
 * external release approval, whose trust basis does not exist in this
 * repository. While that is missing, the production activation stays
 * `BLOCKED`.
 */

import {
  APPROVED_OMP_VERSIONS,
  APPROVED_OMP_VERSION,
  TK12_RELEASE_AUTHORITY,
  createOmpLaboratoryIssuer,
} from './tk12-release-gate.js';

/** The policy the extension factory binds an approval to. */
export const TK12_APPROVAL_POLICY = 'mco-tk12-host-integration';

/**
 * Mints a laboratory capability for one session.
 *
 * @param {object} [options]
 * @param {string} options.sessionId the live session id
 * @param {string} [options.ompVersion] the explicitly approved runtime
 * @returns {{ ok: boolean, capability?: object, code?: string }}
 */
export function mintOmpLaboratoryCapability({ sessionId, ompVersion = APPROVED_OMP_VERSIONS[0] } = {}) {
  if (!APPROVED_OMP_VERSIONS.includes(ompVersion)) {
    return Object.freeze({ ok: false, code: 'MCO_OMP_RELEASE_RUNTIME_MISMATCH' });
  }
  return createOmpLaboratoryIssuer().mint({ sessionId, ompVersion });
}

/**
 * Builds the approval the extension factory accepts: a capability which is
 * already bound to one session.
 *
 * @param {object} [options]
 * @param {string} options.sessionId the live session id
 * @param {string} [options.ompVersion] the explicitly approved runtime
 * @returns {object|null} the approval, or `null` when the laboratory is not
 *   isolated (the caller must then keep the extension in bypass)
 */
export function mintOmpLaboratoryApproval({ sessionId, ompVersion = APPROVED_OMP_VERSIONS[0] } = {}) {
  const minted = mintOmpLaboratoryCapability({ sessionId, ompVersion });
  if (minted.ok !== true) return null;
  return Object.freeze({
    policy: TK12_APPROVAL_POLICY,
    ompVersion,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
    capability: minted.capability,
  });
}

/**
 * Builds the session-binding approval: the factory mints one capability per
 * session, bound to that session and to that instance.
 *
 * @returns {object} the approval
 */
export function createOmpLaboratoryApproval({ ompVersion = APPROVED_OMP_VERSIONS[0] } = {}) {
  if (!APPROVED_OMP_VERSIONS.includes(ompVersion)) return null;
  return Object.freeze({
    policy: TK12_APPROVAL_POLICY,
    ompVersion,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
    mint(sessionId) {
      return mintOmpLaboratoryCapability({ sessionId, ompVersion });
    },
  });
}
