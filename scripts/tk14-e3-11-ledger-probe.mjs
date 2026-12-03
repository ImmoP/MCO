#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 11 — the **ledger probes** of the budget preflight.
 *
 * The live run needs three properties of the ledger which the R15
 * acceptance covered **inside** the coverage harness. This script
 * proves them again, on their own, for the E3 Nr. 11 decision:
 *
 * | # | property | how |
 * | --- | --- | --- |
 * | 1 | the ledger **survives a process restart** | a second process opens the same ledger and finds the requests of the first |
 * | 2 | the ledger **enforces the limit** | the request which exceeds the limit is refused **before** the socket |
 * | 3 | the ledger **refuses a second policy** | a process which presents another limit or another release is refused with `LEDGER_MISMATCH` |
 *
 * The script is **offline**: it never opens a socket.
 *
 * @module scripts/tk14-e3-11-ledger-probe
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PersistentEgressBudget } from './tk14-egress-budget.mjs';

/** The **codes** of the probes. */
export const LEDGER_PROBE_CODES = Object.freeze({
  RESTART_LOST_COUNT: 'MCO_E3_11_RESTART_LOST_COUNT',
  LIMIT_NOT_ENFORCED: 'MCO_E3_11_LIMIT_NOT_ENFORCED',
  SECOND_POLICY_ACCEPTED: 'MCO_E3_11_SECOND_POLICY_ACCEPTED',
});

/**
 * Opens a ledger with a fixed policy.
 *
 * @param {string} ledgerPath the directory of the ledger
 * @param {number} maxRequests the hard limit
 * @param {string} [approval] the approval token
 * @returns {Promise<object>} the outcome
 */
async function openLedger(ledgerPath, maxRequests, approval = 'tk14-r15-offline-acceptance') {
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-e3-11-ledger-probe',
  });
  const opened = await ledger.open();
  return { ledger, opened };
}

/**
 * Runs the **ledger probes**.
 *
 * @param {object} [options]
 * @returns {Promise<object>} the report
 */
export async function runLedgerProbes({ root = null } = {}) {
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-e3-11-ledger-'));
  const probes = [];

  /* --- 1 — the restart ------------------------------------------------ */
  const restartDir = path.join(parent, 'restart');
  const first = await openLedger(restartDir, 10);
  if (first.opened.ok !== true) {
    probes.push({
      id: 'process-restart',
      pass: false,
      code: first.opened.code,
      note: 'the first ledger did not open',
    });
  } else {
    const a = await first.ledger.reserve('agent-turn');
    const b = await first.ledger.reserve('auxiliary');
    const spentBefore = first.ledger.spent();

    // The **second process**: a fresh ledger object over the same
    // directory. It must find the requests of the first one.
    const second = await openLedger(restartDir, 10);
    const spentAfter = second.ledger.spent();
    const permits = await second.ledger.report();
    probes.push({
      id: 'process-restart',
      pass: second.opened.ok === true
        && spentBefore === 2
        && spentAfter === 2
        && permits.requests === 2,
      code: second.opened.ok === true
        && spentBefore === 2
        && spentAfter === 2
        && permits.requests === 2
        ? null
        : LEDGER_PROBE_CODES.RESTART_LOST_COUNT,
      reservedFirst: { a: a.ok, b: b.ok },
      spentBefore,
      spentAfter,
      ledgerRequests: permits.requests,
      note: 'the second process found the requests of the first: a restart cannot buy a second budget',
    });
  }

  /* --- 2 — the limit -------------------------------------------------- */
  const limitDir = path.join(parent, 'limit');
  const limited = await openLedger(limitDir, 3);
  const grants = [];
  for (let index = 0; index < 5; index += 1) {
    grants.push(await limited.ledger.reserve('agent-turn'));
  }
  const granted = grants.filter((grant) => grant.ok === true).length;
  const refused = grants.filter((grant) => grant.ok !== true);
  const limitReport = await limited.ledger.report();
  probes.push({
    id: 'limit-enforced',
    pass: granted === 3 && refused.length === 2 && limitReport.requests === 3,
    code: granted === 3 && refused.length === 2 && limitReport.requests === 3
      ? null
      : LEDGER_PROBE_CODES.LIMIT_NOT_ENFORCED,
    granted,
    refused: refused.length,
    refusalCode: refused[0]?.code ?? null,
    ledgerRequests: limitReport.requests,
    note: 'the request which exceeds the limit is refused before the socket',
  });

  /* --- 3 — the second policy ------------------------------------------ */
  const policyDir = path.join(parent, 'policy');
  const firstPolicy = await openLedger(policyDir, 10);
  await firstPolicy.ledger.reserve('agent-turn');
  const otherLimit = await openLedger(policyDir, 99);
  const otherApproval = await openLedger(policyDir, 10, 'another-release');
  probes.push({
    id: 'second-policy-refused',
    pass: otherLimit.opened.ok === false && otherApproval.opened.ok === false,
    code: otherLimit.opened.ok === false && otherApproval.opened.ok === false
      ? null
      : LEDGER_PROBE_CODES.SECOND_POLICY_ACCEPTED,
    otherLimit: { ok: otherLimit.opened.ok, code: otherLimit.opened.code },
    otherApproval: { ok: otherApproval.opened.ok, code: otherApproval.opened.code },
    note: 'the ledger belongs to one experiment: another limit or another release is refused',
  });

  const ok = probes.every((probe) => probe.pass === true);
  const report = {
    ok,
    code: ok ? null : (probes.find((probe) => probe.pass !== true)?.code ?? null),
    probes,
    note: 'the probes never opened a socket; the ledger is the only thing which was exercised',
  };
  if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\//, ''));
if (isMain) {
  const report = await runLedgerProbes();
  console.log(JSON.stringify(report, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
