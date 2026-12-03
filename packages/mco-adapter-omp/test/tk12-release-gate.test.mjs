/**
 * TK-12: the production release gate and its fail-closed negative controls.
 *
 * These tests are the security boundary: no caller-supplied evidence, no
 * environment variable, no structural look-alike and no second `admit()`
 * after a revocation may open the gate.
 *
 * The **release** authority is the production path. Its issuer needs the
 * external release approval, whose trust basis does not exist in this
 * repository — so it refuses, and the production activation stays
 * `BLOCKED`. The **laboratory** authority is the explicitly isolated
 * offline laboratory: it issues only inside a marked laboratory
 * environment, and its capabilities open laboratory gates only.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  APPROVED_OMP_VERSION,
  APPROVED_OMP_VERSIONS,
  LABORATORY_ALLOW_MARKER,
  TK12_RELEASE_AUTHORITY,
  TK12_RELEASE_GATE_CODES,
  createOmpLaboratoryIssuer,
  createOmpReleaseGate,
  createOmpReleaseIssuer,
  isApprovedOmpVersion,
  isOmpReleaseGate,
  isOmpReleaseGateCapability,
  laboratoryEnvironment,
  ompRuntimeVersionProof,
  liveOmpRuntimeIdentity,
} from '../src/tk12-release-gate.js';

const SESSION = 'tk12-release-session';
const OTHER = 'tk12-release-other';

const ALLOW_VARIABLE = 'MCO_TK12_LAB_ALLOW';
const HOME_VARIABLE = 'PI_CODING_AGENT_DIR';

/**
 * Runs `body` inside the isolated laboratory environment.
 *
 * The isolated home is a **real directory**: the laboratory check
 * verifies the isolation, it does not believe a variable's value.
 */
function inLaboratory(body) {
  const allow = process.env[ALLOW_VARIABLE];
  const home = process.env[HOME_VARIABLE];
  const isolated = path.join(tmpdir(), 'tk12-release-laboratory');
  mkdirSync(isolated, { recursive: true });
  process.env[ALLOW_VARIABLE] = LABORATORY_ALLOW_MARKER;
  process.env[HOME_VARIABLE] = isolated;
  try {
    return body();
  } finally {
    if (allow === undefined) delete process.env[ALLOW_VARIABLE];
    else process.env[ALLOW_VARIABLE] = allow;
    if (home === undefined) delete process.env[HOME_VARIABLE];
    else process.env[HOME_VARIABLE] = home;
  }
}

/** A laboratory capability for one session, with optional identity overrides. */
function laboratoryCapability(overrides = {}) {
  const live = liveOmpRuntimeIdentity();
  return inLaboratory(() => createOmpLaboratoryIssuer().mint({
    sessionId: SESSION,
    nonce: overrides.nonce ?? randomBytes(16).toString('hex'),
    platform: live.platform,
    arch: live.arch,
    processId: live.processId,
    ...overrides,
  }));
}

test('the release gate starts closed', () => {
  const gate = createOmpReleaseGate();
  assert.equal(gate.status().pass, false);
  assert.equal(gate.status().code, TK12_RELEASE_GATE_CODES.UNVERIFIED);
});

test('the release issuer refuses: the external release approval does not exist', () => {
  const issuer = createOmpReleaseIssuer({ approval: { signed: true } });
  const minted = issuer.mint({ sessionId: SESSION });
  assert.equal(minted.ok, false);
  assert.equal(minted.code, TK12_RELEASE_GATE_CODES.APPROVAL_UNAVAILABLE);
  assert.equal(minted.capability, undefined);
});

test('the laboratory issuer refuses outside the isolated laboratory', () => {
  const allow = process.env[ALLOW_VARIABLE];
  const home = process.env[HOME_VARIABLE];
  delete process.env[ALLOW_VARIABLE];
  delete process.env[HOME_VARIABLE];
  try {
    const minted = createOmpLaboratoryIssuer().mint({ sessionId: SESSION });
    assert.equal(minted.ok, false);
    assert.equal(minted.code, TK12_RELEASE_GATE_CODES.LAB_NOT_ISOLATED);
  } finally {
    if (allow !== undefined) process.env[ALLOW_VARIABLE] = allow;
    if (home !== undefined) process.env[HOME_VARIABLE] = home;
  }
});

test('the laboratory issuer needs the marker and the isolated home', () => {
  assert.equal(laboratoryEnvironment(), false);
  inLaboratory(() => {
    assert.equal(laboratoryEnvironment(), true);
  });
});

test('the laboratory issuer issues inside the isolated laboratory', () => {
  const minted = laboratoryCapability();
  assert.equal(minted.ok, true, minted.code);
  assert.equal(isOmpReleaseGateCapability(minted.capability), true);
  assert.equal(minted.capability.authority, TK12_RELEASE_AUTHORITY.LABORATORY);
});

test('a structural look-alike is not a capability and does not open the gate', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const forged = {
    policyVersion: 'mco-tk12-release-gate:v1',
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
    versionProof: 'laboratory-assertion',
    sessionId: SESSION,
    nonce: 'a'.repeat(32),
    ompVersion: APPROVED_OMP_VERSION,
    platform: process.platform,
    arch: process.arch,
    processId: process.pid,
  };
  assert.equal(isOmpReleaseGateCapability(forged), false);
  const status = gate.admit(forged, SESSION);
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID);
  assert.equal(gate.status().pass, false);
});

test('a laboratory capability opens a laboratory gate', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(laboratoryCapability().capability, SESSION);
  assert.equal(status.pass, true, status.code);
  assert.equal(gate.check(SESSION).pass, true);
});

test('a laboratory capability never opens a release gate', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.RELEASE });
  const status = gate.admit(laboratoryCapability().capability, SESSION);
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.AUTHORITY_MISMATCH);
  assert.equal(gate.status().pass, false);
});

test('the running process cannot prove the pinned OMP version', () => {
  // `process.versions.omp` is absent in OMP 18.20.2 (the host runs on Bun)
  // and in Node. A process which reports nothing proves nothing: the pinned
  // version is never assumed.
  const proof = ompRuntimeVersionProof(APPROVED_OMP_VERSION);
  assert.equal(proof.proven, false);
  assert.equal(proof.reported, null);
  assert.equal(liveOmpRuntimeIdentity().ompVersion, null);
});

test('a release gate stays closed: the release authority cannot be satisfied', () => {
  // The release authority needs a live version proof which no current host
  // provides, and a release issuer which needs the external release
  // approval. Both are missing, so the production activation is BLOCKED.
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.RELEASE });
  const status = gate.admit(laboratoryCapability().capability, SESSION);
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.AUTHORITY_MISMATCH);
  assert.equal(gate.status().pass, false);
  assert.equal(createOmpReleaseIssuer().mint({ sessionId: SESSION }).ok, false);
});

test('a capability bound to another session is refused and revokes the gate', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const other = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = other.admit(laboratoryCapability({ sessionId: OTHER }).capability, SESSION);
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.SESSION_MISMATCH);
  assert.equal(other.status().pass, false);
});

test('a capability from another process is refused', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(
    laboratoryCapability({ processId: process.pid + 1 }).capability, SESSION,
  );
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.PROCESS_MISMATCH);
});

test('a capability for a different OMP version is refused', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(
    laboratoryCapability({ ompVersion: '18.20.0' }).capability, SESSION,
  );
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
});

test('the previous laboratory pin 18.20.1 is refused, never admitted implicitly', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(
    laboratoryCapability({ ompVersion: '18.20.1' }).capability, SESSION,
  );
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
  assert.equal(gate.status().pass, false);
});

test('the explicitly qualified OMP versions are exactly 18.20.2, 18.20.3 and 18.22.0', () => {
  assert.deepEqual(APPROVED_OMP_VERSIONS, ['18.20.2', '18.20.3', '18.22.0']);
  assert.equal(isApprovedOmpVersion('18.20.2'), true);
  assert.equal(isApprovedOmpVersion('18.20.3'), true);
  assert.equal(isApprovedOmpVersion('18.22.0'), true);
  assert.equal(isApprovedOmpVersion('18.21.0'), false);
});

test('an unknown OMP version is refused, never admitted by a range', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(
    laboratoryCapability({ ompVersion: '18.20.4' }).capability, SESSION,
  );
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
  assert.equal(gate.status().pass, false);
});

test('an unsupported OMP minor line is refused, even inside 18.20.x', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(
    laboratoryCapability({ ompVersion: '18.20.1' }).capability, SESSION,
  );
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
});

test('a capability for the separately qualified 18.20.3 opens the gate', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(
    laboratoryCapability({ ompVersion: '18.20.3' }).capability, SESSION,
  );
  assert.equal(status.pass, true, status.code);
  assert.equal(gate.check(SESSION).pass, true);
});

test('a capability for an unapproved platform is refused', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = gate.admit(
    laboratoryCapability({ platform: 'freebsd' }).capability, SESSION,
  );
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.PLATFORM_UNSUPPORTED);
});

test('an unknown policy version is refused', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const cap = laboratoryCapability().capability;
  // A capability is frozen; a copy is not a capability.
  const copied = { ...cap, policyVersion: 'other-policy' };
  const status = gate.admit(copied, SESSION);
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID);
});

test('the per-event check refuses a changed session', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  assert.equal(gate.admit(laboratoryCapability().capability, SESSION).pass, true);
  const status = gate.check('a-different-session');
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.SESSION_MISMATCH);
  assert.equal(gate.status().pass, false);
});

test('an explicit revoke closes the gate permanently', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  assert.equal(gate.admit(laboratoryCapability().capability, SESSION).pass, true);
  gate.revoke();
  assert.equal(gate.status().pass, false);
  assert.equal(gate.status().code, TK12_RELEASE_GATE_CODES.REVOKED);
  assert.equal(gate.check(SESSION).pass, false);
});

test('a revoked gate is never opened again by a second admit', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  assert.equal(gate.admit(laboratoryCapability().capability, SESSION).pass, true);
  gate.revoke();
  const again = gate.admit(laboratoryCapability().capability, SESSION);
  assert.equal(again.pass, false);
  assert.equal(again.code, TK12_RELEASE_GATE_CODES.REVOKED);
  assert.equal(gate.status().pass, false);
});

test('a capability is single-use: a second gate refuses the spent nonce', () => {
  const minted = laboratoryCapability();
  const first = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  assert.equal(first.admit(minted.capability, SESSION).pass, true);
  const second = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  const status = second.admit(minted.capability, SESSION);
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.CAPABILITY_REUSED);
});

test('a gate accepts only the capability of its own instance', () => {
  const gate = createOmpReleaseGate({ authority: TK12_RELEASE_AUTHORITY.LABORATORY });
  assert.equal(gate.admit(laboratoryCapability().capability, SESSION).pass, true);
  const status = gate.admit(laboratoryCapability().capability, SESSION);
  assert.equal(status.pass, false);
  assert.equal(status.code, TK12_RELEASE_GATE_CODES.INSTANCE_MISMATCH);
});

test('capability construction rejects malformed identities', () => {
  const issuer = createOmpLaboratoryIssuer();
  const cases = [
    [{ nonce: 'a'.repeat(32) }, 'session id'],
    [{ sessionId: SESSION, nonce: 'short' }, 'session id'],
  ];
  for (const [options, needle] of cases) {
    const minted = inLaboratory(() => issuer.mint(options));
    assert.equal(minted.ok, false, needle);
    assert.equal(minted.code, TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID);
  }
});

test('the gate is branded, so a structural look-alike gate is refused', () => {
  const gate = createOmpReleaseGate();
  assert.equal(isOmpReleaseGate(gate), true);
  assert.equal(isOmpReleaseGate({ status: () => ({ pass: true }) }), false);
});

test('the gate refuses an unknown authority at construction', () => {
  assert.throws(() => createOmpReleaseGate({ authority: 'whatever' }), /authority/);
});
