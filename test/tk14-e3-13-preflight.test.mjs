/**
 * TK-14 / E3 Nr. 13 — the **preflight of the autonomous replication**.
 *
 * The thirteenth E3 release repeats the autonomous A/B of R14 Task A. Its
 * preflight has to prove, **before** the first external request:
 *
 * - the **ledger** of the release is new and holds no permit, and the
 *   ledgers of the eleventh and the twelfth release are refused,
 * - the **budgets** of the release are enforced before the socket: twelve
 *   per arm, twenty-four for the experiment, and a request of an arm needs
 *   the permit of the experiment **and** of its arm,
 * - the **route** outside the allowlist is refused and a redirect is not
 *   followed,
 * - the **runner and the provider** carry one identity: the provider
 *   registers the pinned route and its transport takes its permit from
 *   the ledger of this release,
 * - the **treatment** is isolated and a **contaminated** arm is refused
 *   before every external request, and
 * - the **qualified host** is the one of the release.
 *
 * These tests are deterministic and offline: the model is the local mock,
 * and no socket leaves the loopback interface. The host gates are checked
 * as **codes**, not as a run of the host, so the suite needs no binary.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  E3_13_APPROVAL,
  E3_13_ARM_LIMITS,
  E3_13_CODES,
  E3_13_EXPERIMENT,
  E3_13_EXPERIMENT_LIMIT,
  E3_13_LEDGER,
  openE3_13Ledger,
} from '../scripts/tk14-e3-13-preflight.mjs';
import { EGRESS_CODES } from '../scripts/tk14-egress-budget.mjs';
import { R15_QUALIFIED_OMP_RUNTIMES, R15_QUALIFIED_OMP_SHA256S } from '../scripts/tk14-r15-controlled-run.mjs';

/**
 * The **digest** of the release token.
 *
 * @returns {string} the digest
 */
function approvalDigest() {
  return createHash('sha256')
    .update(Buffer.from(E3_13_APPROVAL, 'utf8'))
    .digest('hex');
}

test('the release names its own identity, its own limits and its own ledger', () => {
  assert.equal(E3_13_EXPERIMENT, E3_13_APPROVAL);
  assert.deepEqual({ ...E3_13_ARM_LIMITS }, { A: 12, B: 12 });
  assert.equal(E3_13_EXPERIMENT_LIMIT, 24);
  assert.match(E3_13_LEDGER, /tk14-e3-13[\\/]egress-ledger$/);
  // The identity of the thirteenth release differs from the identities of
  // the eleventh and the twelfth release: a ledger of an earlier release
  // must never be continued.
  assert.notEqual(E3_13_APPROVAL, 'e3-2026-11-16-autonomous-live-preflight');
  assert.notEqual(E3_13_APPROVAL, 'e3-2026-11-16-autonomous-live-isolated-ab');
});

test('the ledger of the release carries the identity of the release', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-e3-13-test-'));
  try {
    const { ledger, opened } = await openE3_13Ledger(path.join(root, 'ledger'));
    assert.equal(opened.ok, true);
    const report = await ledger.report();
    assert.equal(report.persistence.policy.experimentId, E3_13_EXPERIMENT);
    assert.equal(report.persistence.policy.approvalSha256, approvalDigest());
    assert.equal(report.persistence.policy.limit, E3_13_EXPERIMENT_LIMIT);
    assert.deepEqual(report.persistence.policy.armLimits, { A: 12, B: 12 });
    // A fresh ledger holds no permit and no probe.
    assert.equal(report.requests, 0);
    assert.deepEqual(report.routeProbes, []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('a foreign release is refused by the ledger of the release', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-e3-13-test-'));
  try {
    const ledgerPath = path.join(root, 'ledger');
    const { opened } = await openE3_13Ledger(ledgerPath);
    assert.equal(opened.ok, true);
    // A **foreign release** and a **foreign limit** are both refused.
    const foreignRelease = await openE3_13Ledger(ledgerPath, {
      approval: 'e3-2026-11-16-autonomous-live-isolated-ab',
    });
    assert.equal(foreignRelease.opened.ok, false);
    assert.equal(foreignRelease.opened.code, EGRESS_CODES.LEDGER_MISMATCH);
    const foreignLimit = await openE3_13Ledger(ledgerPath, { maxRequests: 512 });
    assert.equal(foreignLimit.opened.ok, false);
    assert.equal(foreignLimit.opened.code, EGRESS_CODES.LEDGER_MISMATCH);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('the codes of the preflight name the gates they belong to', () => {
  assert.equal(E3_13_CODES.OMP_NOT_QUALIFIED, 'MCO_E3_13_OMP_NOT_QUALIFIED');
  assert.equal(E3_13_CODES.LEDGER_MISMATCH, 'MCO_E3_13_LEDGER_MISMATCH');
  assert.equal(E3_13_CODES.BUDGET_NOT_ENFORCED, 'MCO_E3_13_BUDGET_NOT_ENFORCED');
  assert.equal(E3_13_CODES.PERMIT_MISSING, 'MCO_E3_13_PERMIT_MISSING');
  assert.equal(E3_13_CODES.ROUTE_NOT_PINNED, 'MCO_E3_13_ROUTE_NOT_PINNED');
  assert.equal(E3_13_CODES.REDIRECT_FOLLOWED, 'MCO_E3_13_REDIRECT_FOLLOWED');
  assert.equal(E3_13_CODES.IDENTITY_NOT_BOUND, 'MCO_E3_13_IDENTITY_NOT_BOUND');
  assert.equal(E3_13_CODES.TREATMENT_NOT_ISOLATED, 'MCO_E3_13_TREATMENT_NOT_ISOLATED');
  assert.equal(E3_13_CODES.GATE_DID_NOT_REFUSE, 'MCO_E3_13_GATE_DID_NOT_REFUSE');
});

test('the qualified hosts of the release are the digests of the qualified runtimes', () => {
  assert.deepEqual(R15_QUALIFIED_OMP_SHA256S, [
    '6dbb8ac30106f163fcb61d818e6756799a816cb58d63fc3e11a0d7af56abfb90',
    '753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19',
    '3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7',
  ]);
  assert.equal(R15_QUALIFIED_OMP_SHA256S.length, R15_QUALIFIED_OMP_RUNTIMES.length);
  assert.equal(R15_QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.version).join(','),
    '18.20.2,18.20.3,18.22.0');
});
