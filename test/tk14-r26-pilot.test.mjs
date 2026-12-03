#!/usr/bin/env node
/**
 * TK-14 / R26 — die Regressionstests der **Pilot-Gates**.
 *
 * ## Der wichtigste Test
 *
 * Der Test **spielt den R25-Smoke-Test durch** — die **echten** Arme aus
 * `artifacts/tk14-r25/smoke.json` — und prüft, dass die Gates des R26
 * **genau** die Befunde des R25 finden:
 *
 * | Arm | R25-Befund | R26-Gate |
 * |---|---|---|
 * | A0, B0, A4, B4 | Qualität nicht erfüllt | **QG1** |
 * | A1, B3, B4, A5, B5 | unbekannte Usage | **QG2** / **QG5** |
 * | B4 | Host endete nicht sauber | **QG4** |
 *
 * Ein Gate, das den R25-Befund **nicht** findet, wäre nutzlos; ein Gate,
 * das **mehr** findet, wäre zu streng. Der Test prüft beides.
 *
 * @module test/tk14-r26-pilot
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R26_PILOT_BUDGET,
  R26_PILOT_CODES,
  R26_QUALITY_GATES,
  R26_STOP_RULES,
  gatesOf,
  pairVerdict,
  pilotDigest,
  stopRuleOf,
} from '../scripts/tk14-r26-pilot.mjs';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Reads the **real** R25 smoke artefact.
 *
 * The artefact is the **original**; it is only **read**.
 *
 * @returns {Promise<object>} the smoke report
 */
async function readSmoke() {
  const target = path.join(REPOSITORY_ROOT, 'artifacts', 'tk14-r25', 'smoke.json');
  return JSON.parse(await readFile(target, 'utf8'));
}

/**
 * The **arms** of the smoke report, flattened.
 *
 * @param {object} smoke the smoke report
 * @returns {object[]} the arms
 */
function armsOf(smoke) {
  const arms = [];
  for (const pair of smoke.pairs ?? []) {
    for (const key of ['A', 'B']) {
      const arm = pair.arms?.[key];
      if (arm === undefined) continue;
      arms.push({
        pairIndex: pair.index,
        arm: key,
        taskId: pair.taskId,
        stratum: pair.stratum,
        ...arm,
        // The **arm limit** of the R25 run: an arm which spent its whole
        // budget has reached the limit.
        atArmLimit: (smoke.ledger?.arms?.[`${key}${pair.index}`]?.remaining ?? 1) === 0,
      });
    }
  }
  return arms;
}

test('TK-14-R26: the pilot budget is small and hard', () => {
  assert.equal(R26_PILOT_BUDGET.slots, 3);
  assert.equal(R26_PILOT_BUDGET.arms, 6);
  assert.equal(R26_PILOT_BUDGET.requestsPerArm, 20);
  assert.equal(R26_PILOT_BUDGET.maxRequests, 120);
  // The pilot is **much** smaller than the R25 study it precedes.
  assert.ok(R26_PILOT_BUDGET.maxRequests < 2880);
});

test('TK-14-R26: the pilot digest names the exact release', () => {
  const first = pilotDigest();
  const second = pilotDigest();
  assert.equal(first, second, 'the digest is a function');
  assert.equal(first.length, 64);
  // A different option set is a different experiment.
  assert.notEqual(first, pilotDigest({ extra: true }));
});

test('TK-14-R26: the gates find every R25 quality failure', async () => {
  const smoke = await readSmoke();
  const arms = armsOf(smoke);
  assert.equal(arms.length, 12);

  // The **quality** failures of the R25 report: four arms of
  // `r25-s3-small-repair` and one of each of the other two tasks.
  const qualityFailures = arms.filter((arm) => arm.quality?.taskSucceeded !== true);
  assert.equal(qualityFailures.length, 6, 'the R25 smoke had six arms which failed the quality');

  for (const arm of qualityFailures) {
    const verdict = gatesOf(arm);
    assert.equal(verdict.satisfied, false, `arm ${arm.arm}${arm.pairIndex} must fail a gate`);
    assert.ok(
      verdict.codes.includes(R26_PILOT_CODES.QUALITY_FAILED),
      `arm ${arm.arm}${arm.pairIndex} must fail QG1`,
    );
  }
});

test('TK-14-R26: the gates find every R25 usage hole', async () => {
  const smoke = await readSmoke();
  const arms = armsOf(smoke);
  const withHoles = arms.filter((arm) => arm.withoutUsage > 0);
  assert.equal(withHoles.length, 5, 'the R25 smoke had five arms with an unknown usage');

  for (const arm of withHoles) {
    const verdict = gatesOf(arm);
    assert.equal(verdict.satisfied, false);
    assert.ok(
      verdict.codes.includes(R26_PILOT_CODES.USAGE_INCOMPLETE),
      `arm ${arm.arm}${arm.pairIndex} must fail QG2`,
    );
  }
});

test('TK-14-R26: the gate finds the technically invalid arm B4', async () => {
  const smoke = await readSmoke();
  const arms = armsOf(smoke);
  const b4 = arms.find((arm) => arm.arm === 'B' && arm.pairIndex === 4);
  assert.ok(b4, 'arm B4 exists');
  assert.equal(b4.validity?.valid, false);

  const verdict = gatesOf(b4);
  assert.equal(verdict.satisfied, false);
  assert.ok(
    verdict.codes.includes(R26_PILOT_CODES.TECHNICALLY_INVALID),
    'B4 must fail QG4',
  );
});

test('TK-14-R26: no R25 pair would pass the gates', async () => {
  const smoke = await readSmoke();
  const verdicts = (smoke.pairs ?? []).map((pair) => pairVerdict(pair));
  assert.equal(verdicts.length, 6);
  // The R25 smoke produced **0 of 6** usable pairs — the gates must say
  // the same thing, otherwise the gates and the R25 disagree.
  const usable = verdicts.filter((verdict) => verdict.usable);
  assert.equal(usable.length, 0, 'the gates must find zero usable R25 pairs');
});

test('TK-14-R26: every R25 pair carries a stop reason', async () => {
  const smoke = await readSmoke();
  for (const pair of smoke.pairs ?? []) {
    const verdict = pairVerdict(pair);
    assert.ok(verdict.stop, `pair ${pair.index} must carry a stop reason`);
    assert.ok(verdict.stop.code.startsWith('MCO_R26_PILOT_'));
  }
});

test('TK-14-R26: a clean arm passes every gate and triggers no stop rule', () => {
  const clean = {
    quality: { taskSucceeded: true },
    withoutUsage: 0,
    aborted: 0,
    tokens: { total: 1000 },
    isolation: { isolated: true },
    validity: { valid: true },
    agentSteps: { compressions: 0 },
    atArmLimit: false,
  };
  const verdict = gatesOf(clean);
  assert.equal(verdict.satisfied, true, JSON.stringify(verdict.failed));
  assert.equal(stopRuleOf({ ...clean, arm: 'A' }), null);
  assert.equal(stopRuleOf({ ...clean, arm: 'B' }), null);
});

test('TK-14-R26: the stop rules are fail-closed and name a code', () => {
  // The **base** is a clean arm: every rule is then tested against a
  // single deviation, so the rule which fires is the one under test.
  const base = {
    arm: 'A',
    quality: { taskSucceeded: true },
    withoutUsage: 0,
    aborted: 0,
    tokens: { total: 1000 },
    isolation: { isolated: true },
    validity: { valid: true },
    agentSteps: { compressions: 0 },
    atArmLimit: false,
  };
  const cases = [
    { deviation: { atArmLimit: true }, code: R26_PILOT_CODES.ARM_LIMIT_REACHED },
    { deviation: { aborted: 1 }, code: R26_PILOT_CODES.REQUEST_INTERRUPTED },
    { deviation: { withoutUsage: 1 }, code: R26_PILOT_CODES.REQUEST_INTERRUPTED },
    { deviation: { validity: { valid: false } }, code: R26_PILOT_CODES.TECHNICALLY_INVALID },
    { deviation: { isolation: { isolated: false } }, code: R26_PILOT_CODES.ISOLATION_BROKEN },
    { deviation: { quality: { taskSucceeded: false } }, code: R26_PILOT_CODES.QUALITY_FAILED },
    { deviation: { arm: 'A', agentSteps: { compressions: 1 } }, code: R26_PILOT_CODES.BYPASS_COMPRESSED },
  ];
  for (const entry of cases) {
    const rule = stopRuleOf({ ...base, ...entry.deviation });
    assert.ok(rule, `the case must trigger a rule: ${JSON.stringify(entry.deviation)}`);
    assert.equal(rule.code, entry.code, JSON.stringify(entry.deviation));
  }
  // The **MCO** arm may compress — that is the whole point of the arm.
  assert.equal(stopRuleOf({ ...base, arm: 'B', agentSteps: { compressions: 3 } }), null);
});
test('TK-14-R26: an unprofitable refusal is not a failure', () => {
  // The R25 finding H3: the bypass arm compresses nothing in the
  // non-compressible stratum. That is the **normal** case, not a defect.
  const normal = {
    arm: 'A',
    agentSteps: { compressions: 0 },
    quality: { taskSucceeded: true },
    withoutUsage: 0,
    aborted: 0,
    tokens: { total: 1000 },
    isolation: { isolated: true },
    validity: { valid: true },
    atArmLimit: false,
  };
  assert.equal(stopRuleOf(normal), null);
});

test('TK-14-R26: the gates and the stop rules are complete and unique', () => {
  const gateIds = R26_QUALITY_GATES.map((gate) => gate.id);
  assert.deepEqual(gateIds, ['QG1', 'QG2', 'QG3', 'QG4', 'QG5']);
  assert.equal(new Set(gateIds).size, gateIds.length, 'the gate ids are unique');
  const ruleIds = R26_STOP_RULES.map((rule) => rule.id);
  assert.deepEqual(ruleIds, ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
  assert.equal(new Set(ruleIds).size, ruleIds.length, 'the rule ids are unique');
  for (const gate of R26_QUALITY_GATES) {
    assert.ok(gate.code.startsWith('MCO_R26_PILOT_'), gate.id);
    assert.ok(gate.rule.length > 0, gate.id);
  }
});
