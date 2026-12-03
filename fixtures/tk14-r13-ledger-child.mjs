#!/usr/bin/env node
/**
 * TK-14 / R13 — a **child process** which takes one permit from the
 * shared egress ledger.
 *
 * The fixture exists for one reason: the budget of the experiment has
 * to hold **across processes**, and that can only be shown by a process
 * which spends a permit and a process which does not. The child writes
 * its result to the standard output and never touches a provider.
 *
 * Usage:
 *   node fixtures/tk14-r13-ledger-child.mjs <ledger path> <limit> <approval>
 */

import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';

const [ledgerPath, limit, approval] = process.argv.slice(2);

const budget = new PersistentEgressBudget({
  ledgerPath,
  maxRequests: Number(limit),
  e3Approval: approval ?? 'the-child-process',
  humanE3Approved: true,
  label: 'r13-child',
});

const permit = await budget.reserve('child-process');
process.stdout.write(`${JSON.stringify({
  ok: permit.ok,
  code: permit.code,
  index: permit.index,
})}\n`);
