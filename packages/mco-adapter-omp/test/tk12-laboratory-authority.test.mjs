/**
 * TK-12: the laboratory authority is an **isolated** way to obtain a
 * capability — and nothing else.
 *
 * The laboratory exists because the native host integration has to drive the
 * *production* extension factory against a real OMP process. What it must
 * never become is a general production release API: its capabilities carry
 * the `laboratory` authority and open laboratory gates only.
 */
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  APPROVED_OMP_VERSION,
  APPROVED_OMP_VERSIONS,
  TK12_RELEASE_AUTHORITY,
  TK12_RELEASE_GATE_CODES,
  createOmpReleaseGate,
} from '../src/tk12-release-gate.js';
import {
  TK12_APPROVAL_POLICY,
  createOmpLaboratoryApproval,
  mintOmpLaboratoryApproval,
  mintOmpLaboratoryCapability,
} from '../src/tk12-laboratory-authority.js';

const SESSION = 'tk12-laboratory-session';
const ALLOW = 'MCO_TK12_LAB_ALLOW';
const HOME = 'PI_CODING_AGENT_DIR';

/**
 * Runs `body` inside the marked laboratory environment.
 *
 * The isolated home is a **real directory**: the laboratory authority
 * verifies the isolation, it does not believe a variable's value.
 */
function inLaboratory(body) {
  const allow = process.env[ALLOW];
  const home = process.env[HOME];
  const isolated = path.join(tmpdir(), 'tk12-laboratory-authority');
  mkdirSync(isolated, { recursive: true });
  process.env[ALLOW] = 'isolated-local-lab-only';
  process.env[HOME] = isolated;
  try {
    return body();
  } finally {
    if (allow === undefined) delete process.env[ALLOW];
    else process.env[ALLOW] = allow;
    if (home === undefined) delete process.env[HOME];
    else process.env[HOME] = home;
  }
}

test('the laboratory authority refuses outside the isolated laboratory', () => {
  const allow = process.env[ALLOW];
  const home = process.env[HOME];
  delete process.env[ALLOW];
  delete process.env[HOME];
  try {
    const minted = mintOmpLaboratoryCapability({ sessionId: SESSION });
    assert.equal(minted.ok, false);
    assert.equal(minted.code, TK12_RELEASE_GATE_CODES.LAB_NOT_ISOLATED);
    assert.equal(mintOmpLaboratoryApproval({ sessionId: SESSION }), null);
  } finally {
    if (allow !== undefined) process.env[ALLOW] = allow;
    if (home !== undefined) process.env[HOME] = home;
  }
});

test('the laboratory authority issues inside the isolated laboratory', () => {
  const minted = inLaboratory(() => mintOmpLaboratoryCapability({ sessionId: SESSION }));
  assert.equal(minted.ok, true, minted.code);
  assert.equal(minted.capability.authority, TK12_RELEASE_AUTHORITY.LABORATORY);
});

test('the laboratory approval is bound to the policy, the version and the authority', () => {
  const approval = inLaboratory(() => mintOmpLaboratoryApproval({ sessionId: SESSION }));
  assert.ok(approval);
  assert.equal(approval.policy, TK12_APPROVAL_POLICY);
  assert.equal(approval.ompVersion, APPROVED_OMP_VERSION);
  assert.equal(approval.authority, TK12_RELEASE_AUTHORITY.LABORATORY);
  assert.ok(approval.capability);
});


test('the laboratory authority issues a separately qualified 18.20.3 capability', () => {
  const minted = inLaboratory(() => mintOmpLaboratoryCapability({
    sessionId: SESSION,
    ompVersion: '18.20.3',
  }));
  assert.equal(minted.ok, true, minted.code);
  assert.equal(minted.capability.ompVersion, '18.20.3');
});

test('the laboratory authority refuses an unknown OMP version', () => {
  const minted = inLaboratory(() => mintOmpLaboratoryCapability({
    sessionId: SESSION,
    ompVersion: '18.20.4',
  }));
  assert.equal(minted.ok, false);
  assert.equal(minted.code, TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
  assert.equal(mintOmpLaboratoryApproval({ sessionId: SESSION, ompVersion: '18.20.4' }), null);
  assert.equal(createOmpLaboratoryApproval({ ompVersion: '18.20.4' }), null);
});

test('the approved version list contains no wildcard or range', () => {
  assert.deepEqual(APPROVED_OMP_VERSIONS, ['18.20.2', '18.20.3', '18.22.0']);
  for (const version of APPROVED_OMP_VERSIONS) {
    assert.match(version, /^\d+\.\d+\.\d+$/);
  }
});
test('the session-binding approval mints one capability per session', () => {
  const minted = inLaboratory(() => {
    const approval = createOmpLaboratoryApproval();
    assert.equal(approval.policy, TK12_APPROVAL_POLICY);
    assert.equal(approval.authority, TK12_RELEASE_AUTHORITY.LABORATORY);
    return { first: approval.mint(SESSION), second: approval.mint(SESSION) };
  });
  assert.equal(minted.first.ok, true, minted.first.code);
  assert.equal(minted.second.ok, true, minted.second.code);
  // Two capabilities for the same session are two instances: the nonce is
  // fresh every time, so one cannot be replayed as the other.
  assert.notEqual(minted.first.capability.nonce, minted.second.capability.nonce);
});

test('a laboratory capability opens a laboratory gate and never a release gate', () => {
  const approval = inLaboratory(() => mintOmpLaboratoryApproval({ sessionId: SESSION }));
  const laboratory = createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSION,
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
  });
  assert.equal(laboratory.admit(approval.capability, SESSION).pass, true);

  const release = createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSION,
    authority: TK12_RELEASE_AUTHORITY.RELEASE,
  });
  const refused = release.admit(approval.capability, SESSION);
  assert.equal(refused.pass, false);
  assert.equal(refused.code, TK12_RELEASE_GATE_CODES.AUTHORITY_MISMATCH);
});

test('the laboratory approval is a plain, inspectable object', async () => {
  const source = await readFile(
    new URL('../src/tk12-laboratory-authority.js', import.meta.url), 'utf8',
  );
  // The module is a laboratory component: it is not exported from the
  // package entry and it mints nothing but laboratory capabilities.
  assert.match(source, /LABORATORY/);
  assert.doesNotMatch(source, /TK12_RELEASE_AUTHORITY\.RELEASE/);
  const index = await readFile(
    new URL('../src/index.js', import.meta.url), 'utf8',
  );
  assert.match(index, /export \{\};/);
});
