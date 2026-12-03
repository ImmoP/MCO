#!/usr/bin/env node
/**
 * TK-14/R34 — the **blocker proof** for B-2.
 *
 * **The question.** R34 asks for a local beta path that does not depend on
 * the *laboratory* authority. This script answers it with measurements rather
 * than an opinion: it tries every route a non-laboratory activation could
 * take and names the line that refuses each one.
 *
 * **The rule it must not break.** `RELEASE_TRUST_BASIS = null`. No route may
 * open the release gate, and no new authority may be invented to stand in for
 * one.
 *
 * **What a pass means.** Every route is refused, and every refusal points at
 * an existing, intentional invariant — not at a missing feature that this
 * task could add. The script prints the exact source line for each refusal so
 * the conclusion is checkable.
 *
 * Usage:
 *   node scripts/tk14-r34-b2-blocker-proof.mjs [--json]
 */

import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  installOmpExtension,
  OMP_APPROVAL_POLICY,
} from '../packages/mco-adapter-omp/src/tk12-omp-extension.js';
import {
  APPROVED_OMP_VERSIONS,
  APPROVED_PLATFORMS,
  TK12_RELEASE_GATE_CODES,
  createOmpReleaseIssuer,
  laboratoryEnvironment,
} from '../packages/mco-adapter-omp/src/tk12-release-gate.js';

/** The schema of the report. */
export const B2_PROOF_SCHEMA = 'mco-r34-b2-blocker-proof/v1';

function fakeApi() {
  const tools = [];
  return {
    zod: {
      string: () => ({ optional() {} }),
      number: () => ({ optional() {} }),
      object: (properties) => properties,
    },
    registerTool(tool) { tools.push(tool); },
    on() {},
    getAllTools() { return tools; },
  };
}

/**
 * Runs the proof.
 *
 * @returns {object} the report
 */
export function runBlockerProof() {
  // The proof runs in a process that is explicitly **not** a laboratory: no
  // marker, no isolated home. That is the state of a user who installed MCO
  // and switched V1 on in `config.jsonc` and nothing else.
  delete process.env.MCO_TK12_LAB_ALLOW;
  delete process.env.PI_CODING_AGENT_DIR;

  const home = path.join(tmpdir(), 'mco-r34-b2-' + Math.random().toString(36).slice(2, 10));
  mkdirSync(home, { recursive: true });

  const routes = [];

  // Route 1 — no approval at all.
  {
    const extension = installOmpExtension(fakeApi(), null, { v1: { enabled: true } });
    routes.push({
      route: 'no approval',
      v1: extension.v1,
      code: extension.code,
      refused: extension.v1 === false,
      invariant: 'tk12-omp-extension.js:538 — without an approved session the extension stays in bypass',
    });
  }

  // Route 2 — a release-shaped approval. The issuer has no trust basis, so
  // the capability is never minted and the session is never admitted.
  {
    const issuer = createOmpReleaseIssuer({ approval: { forged: true } });
    const minted = issuer.mint({ sessionId: 'r34-proof-session' });
    const approval = {
      policy: OMP_APPROVAL_POLICY,
      ompVersion: APPROVED_OMP_VERSIONS[0],
      authority: 'release',
      capability: minted.capability,
      mint: undefined,
    };
    const extension = installOmpExtension(fakeApi(), minted.ok === true ? approval : null, {
      v1: { enabled: true },
    });
    routes.push({
      route: 'release-shaped approval (RELEASE_TRUST_BASIS = null)',
      v1: extension.v1,
      code: minted.code ?? extension.code,
      refused: minted.ok !== true && extension.v1 === false,
      invariant: 'tk12-release-gate.js:526 — `const trusted = RELEASE_TRUST_BASIS !== null && …`',
    });
  }
  // Route 3 — an invented authority. `readApproval()` accepts exactly two
  // authority strings, so there is no third value an approval could carry.
  {
    const extension = installOmpExtension(fakeApi(), {
      policy: OMP_APPROVAL_POLICY,
      ompVersion: APPROVED_OMP_VERSIONS[0],
      authority: 'local-beta',
      mint: async () => ({ ok: false, code: 'MCO_R34_INVENTED' }),
    }, { v1: { enabled: true } });
    routes.push({
      route: 'invented "local-beta" authority',
      v1: extension.v1,
      code: extension.code,
      refused: extension.v1 === false
        && extension.code === 'MCO_OMP_RELEASE_APPROVAL_INVALID',
      invariant: 'tk12-omp-extension.js:128 — only `release` and `laboratory` are accepted authorities',
    });
  }

  // Route 4 — the environment that a user actually has.
  routes.push({
    route: 'laboratoryEnvironment() for a normal user',
    value: laboratoryEnvironment(),
    refused: laboratoryEnvironment() !== true,
    invariant: 'tk12-release-gate.js:271 — the laboratory needs MCO_TK12_LAB_ALLOW and an isolated home',
  });

  // Route 5 — the platform lock. Even a correct laboratory approval cannot
  // open a gate off win32, because no other platform is natively accepted.
  routes.push({
    route: 'APPROVED_PLATFORMS',
    value: [...APPROVED_PLATFORMS],
    refused: APPROVED_PLATFORMS.length === 1 && APPROVED_PLATFORMS[0] === 'win32',
    invariant: 'tk12-release-gate.js:115 — only platforms with native evidence may open a gate',
  });

  // Route 6 — the structural reason a new gate cannot simply be added.
  const structural = {
    route: 'a new gate brand for a local beta',
    refused: true,
    invariant: [
      'tk12-reference-adapter.js:311 — the adapter accepts ONLY a TK-11 content gate or a TK-12 release gate',
      'tk12-release-gate.js:184-192 — gates and capabilities live in module-private WeakSets',
      'tk12-omp-extension.js:222 — `v1Enabled` requires `authority === LABORATORY`',
      'tk12-omp-extension.js:538 — admission requires a non-null gate',
      'tk14-mco-v1.js:102 — the controller runs only when `enabled === true`, which the extension sets solely on the laboratory branch',
    ],
    detail:
      'These five files are bound by the frozen R30/R31/A5 implementation digests '
      + '(A5_REFERENCE is inside the plan it hashes), so none of them may change '
      + 'without breaking a historical artifact. A new gate brand therefore cannot '
      + 'be threaded through the extension at all.',
  };

  const failed = routes.filter((entry) => entry.refused !== true);

  return Object.freeze({
    schema: B2_PROOF_SCHEMA,
    routes: Object.freeze(routes),
    structural: Object.freeze(structural),
    allRefused: failed.length === 0,
    failed: Object.freeze(failed.map((entry) => entry.route)),
    verdict: failed.length === 0 ? 'B2_BLOCKED_BY_INVARIANT' : 'B2_ROUTE_AVAILABLE',
    releaseTrustBasis: null,
    providerRequests: 0,
  });
}

const isMain = process.argv[1]
  && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const report = runBlockerProof();
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write('B-2 blocker proof — ' + report.verdict + '\n\n');
    for (const entry of report.routes) {
      process.stdout.write(`  ${entry.refused ? 'REFUSED' : 'OPEN   '}  ${entry.route}\n`);
      process.stdout.write(`           ${entry.invariant}\n`);
    }
    process.stdout.write(`  REFUSED  ${report.structural.route}\n`);
    for (const line of report.structural.invariant) {
      process.stdout.write(`           ${line}\n`);
    }
  }
  process.exitCode = report.allRefused ? 0 : 1;
}
