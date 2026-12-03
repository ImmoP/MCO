/**
 * TK-14/R34 — B-2 is **blocked by invariant**, and that must stay true.
 *
 * R34 asked for a local beta path that does not depend on the laboratory
 * authority. The proof script (`scripts/tk14-r34-b2-blocker-proof.mjs`) shows
 * that every such route is refused by an existing, intentional invariant
 * rather than by a missing feature. This test pins that conclusion.
 *
 * **Why a test and not only a document.** A blocker that is only described
 * can be removed by a later change without anyone noticing. The properties
 * below are the ones a "local beta" attempt would have to break: a third
 * authority string, a gate the adapter accepts, a capability minted outside
 * the module, or a release issuer that issues without a trust basis. Each is
 * asserted to be impossible right now.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { runBlockerProof } from '../scripts/tk14-r34-b2-blocker-proof.mjs';
import {
  TK12_RELEASE_AUTHORITY,
  createOmpReleaseIssuer,
  createOmpLaboratoryIssuer,
  isOmpReleaseGate,
  laboratoryEnvironment,
} from '../packages/mco-adapter-omp/src/tk12-release-gate.js';
import {
  OMP_APPROVAL_POLICY,
  installOmpExtension,
} from '../packages/mco-adapter-omp/src/tk12-omp-extension.js';
import { APPROVED_OMP_VERSIONS } from '../packages/mco-adapter-omp/src/tk12-release-gate.js';

function fakeApi() {
  const tools = [];
  return {
    zod: { string: () => ({ optional() {} }), number: () => ({ optional() {} }), object: (p) => p },
    registerTool(tool) { tools.push(tool); },
    on() {},
    getAllTools() { return tools; },
  };
}

test('R34/B-2: every non-laboratory activation route is refused', () => {
  const report = runBlockerProof();
  assert.equal(report.allRefused, true, `open routes: ${report.failed.join(', ')}`);
  assert.equal(report.verdict, 'B2_BLOCKED_BY_INVARIANT');
  // The proof must run without touching the trust basis or the network.
  assert.equal(report.releaseTrustBasis, null);
  assert.equal(report.providerRequests, 0);
  for (const route of report.routes) {
    assert.equal(route.refused, true, route.route);
  }
});

test('R34/B-2: there are exactly two authorities and neither is a local beta', () => {
  assert.deepEqual(
    Object.values(TK12_RELEASE_AUTHORITY).sort(),
    ['laboratory', 'release'],
    'a third authority would be a new trust path',
  );
  // The release issuer still refuses without the external trust basis.
  const release = createOmpReleaseIssuer({ approval: { forged: 'yes' } });
  const minted = release.mint({ sessionId: 'r34-blocker-session' });
  assert.equal(minted.ok, false);
  assert.equal(minted.code, 'MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE');
  assert.equal(minted.capability, undefined);
  // The laboratory issuer refuses outside an isolated laboratory, which is
  // the state of a user who only edited `config.jsonc`.
  const previous = {
    allow: process.env.MCO_TK12_LAB_ALLOW,
    home: process.env.PI_CODING_AGENT_DIR,
  };
  delete process.env.MCO_TK12_LAB_ALLOW;
  delete process.env.PI_CODING_AGENT_DIR;
  try {
    assert.equal(laboratoryEnvironment(), false);
    const lab = createOmpLaboratoryIssuer().mint({ sessionId: 'r34-blocker-session' });
    assert.equal(lab.ok, false);
    assert.equal(lab.code, 'MCO_OMP_LAB_NOT_ISOLATED');
  } finally {
    if (previous.allow !== undefined) process.env.MCO_TK12_LAB_ALLOW = previous.allow;
    if (previous.home !== undefined) process.env.PI_CODING_AGENT_DIR = previous.home;
  }
});

test('R34/B-2: a configuration opt-in alone cannot switch V1 on', () => {
  // This is the user's situation: `{"v1":{"enabled":true}}` and nothing else.
  // The extension loads and registers its tool, but V1 stays off.
  const extension = installOmpExtension(fakeApi(), null, { v1: { enabled: true } });
  assert.equal(extension.v1, false);
  assert.equal(extension.code, 'MCO_OMP_RELEASE_NOT_APPROVED');
  assert.equal(extension.authority, null);
});

test('R34/B-2: a forged release-shaped approval is not a capability', () => {
  // A structurally perfect approval is not enough: the capability would have
  // to be branded by the module, and the release issuer has no trust basis.
  const forged = {
    policy: OMP_APPROVAL_POLICY,
    ompVersion: APPROVED_OMP_VERSIONS[0],
    authority: TK12_RELEASE_AUTHORITY.RELEASE,
    capability: Object.freeze({ looks: 'legitimate' }),
  };
  const extension = installOmpExtension(fakeApi(), forged, { v1: { enabled: true } });
  assert.equal(extension.v1, false);
  // The gate refuses the unbranded capability; V1 can never be reached.
  assert.equal(isOmpReleaseGate(forged.capability), false);
});

test('R34/B-2: no undocumented variable activates the beta', async () => {
  // "Keine implizite Aktivierung durch Tests oder Umgebungsvariablen."
  // A laboratory is present throughout, so **only** the configuration can
  // decide. Each probe sets exactly one variable and clears the rest.
  const { mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const pathModule = await import('node:path');
  const { installV1Beta } = await import('../packages/mco-adapter-omp/src/tk14-v1-beta-entry.js');

  const root = pathModule.join(tmpdir(), 'r34-implicit-' + Math.random().toString(36).slice(2, 8));
  mkdirSync(pathModule.join(root, 'agent'), { recursive: true });
  mkdirSync(pathModule.join(root, 'store'), { recursive: true });

  const probes = {
    MCO_V1: '1', MCO_BETA: '1', MCO_TK12_V1: '1', MCO_V1_BETA: '1',
    CI: 'true', NODE_ENV: 'test', MCO_TK12_HI_MODE: 'product', V1_ENABLED: 'true',
  };
  const previous = { ...process.env };
  try {
    process.env.MCO_TK12_LAB_ALLOW = 'isolated-local-lab-only';
    process.env.PI_CODING_AGENT_DIR = pathModule.join(root, 'agent');

    const makeApi = () => {
      const tools = [];
      return {
        zod: { string: () => ({ optional() {} }), number: () => ({ optional() {} }), object: (p) => p },
        registerTool(tool) { tools.push(tool); },
        on() {},
        getAllTools() { return tools; },
      };
    };

    for (const [name, value] of Object.entries(probes)) {
      for (const key of Object.keys(probes)) delete process.env[key];
      delete process.env.MCO_V1_ENABLED;
      process.env[name] = value;
      // No policy is passed, so the loader reads the real configuration —
      // which is absent here and therefore defaults to `enabled: false`.
      const beta = await installV1Beta(makeApi(), {
        storeDirectory: pathModule.join(root, 'store'),
        policy: undefined,
      });
      assert.equal(beta.installed, false, `${name}=${value} must not activate the beta`);
      assert.equal(beta.v1, false);
    }
  } finally {
    for (const key of Object.keys(process.env)) delete process.env[key];
    for (const [key, value] of Object.entries(previous)) process.env[key] = value;
  }
});
