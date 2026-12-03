/**
 * TK-14 / R4 — the **command line** of the live pilot's task selection.
 *
 * Sources: `docs/development/tk14-r3-live-run-plan.md` §3.2 (the flags of
 * the live run) and §5.1 (the open gap this closes: the R3 tasks were not
 * selectable).
 *
 * **No test in this file calls a provider.** The CLI is exercised in its
 * dry-run and its refusal modes; a live run needs an E3 release, which
 * this repository does not have.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { PILOT_CODES, runCli } from '../../../scripts/real-model-pilot.mjs';
import { TASK_SETS, TASK_SET_TK14_R3_LOG } from '../../../scripts/tk14-r4-task-set.mjs';

test('the task set flag selects the R3 log task in the dry run', async () => {
  const { code, report } = await runCli(['--dry-run', '--task-set', TASK_SET_TK14_R3_LOG]);
  assert.equal(code, 0);
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.providerCalls, 0);
  assert.equal(report.taskSet, TASK_SET_TK14_R3_LOG);
  assert.equal(report.tasks.length, 1);
  assert.equal(report.tasks[0].file, 'test-run.log');
});

test('the task set flag does not authorize a live run', async () => {
  // `--task-set` describes the run; it must never clear the dry-run.
  const { report } = await runCli(['--task-set', TASK_SET_TK14_R3_LOG]);
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.providerCalls, 0);
});

test('a run without the task set flag is unchanged', async () => {
  const { report } = await runCli(['--dry-run']);
  assert.equal(report.taskSet, TASK_SETS.SYNTHETIC);
  assert.equal(report.tasks.length, 3);
  assert.equal(report.tasks[0].file, 'add100.ts');
});

test('an unknown task set is refused before anything runs', async () => {
  const { code, report } = await runCli(['--dry-run', '--task-set', 'tk14-r3-logu']);
  assert.equal(code, 1);
  assert.equal(report.started, false);
  assert.equal(report.code, PILOT_CODES.TASK_SET_UNKNOWN);
  assert.equal(report.providerCalls, 0);
  assert.deepEqual(report.detail.taskSets, ['synthetic', 'tk14-r3-log']);
});
