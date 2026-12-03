/**
 * TK-14 / R31-A5 — die **Offline-Regression** der Live-Disposal-Qualifikation.
 *
 * ## Was hier gepinnt wird
 *
 * 1. **Die Referenz.** Der A5 prüft beim Import den eingefrorenen R31-Plan und
 *    dessen Implementierung. Ein R31, der sich ändert, kann den A5 nicht
 *    laden.
 * 2. **Das Budget.** Vier Providerrequests, zwei davon vorsätzlich. Eine
 *    fünfte Anfrage ist ein anderer Plan.
 * 3. **Die Trennung.** Ledger, Checkpoints, Ergebnisse und Workspaces
 *    überlappen nicht und liegen nicht im Repository.
 * 4. **Die Urteilsregel — in beide Richtungen.** Ein Fenster mit zwei
 *    laufenden Requests, einer späten Messung und einem unbekannten Rest ist
 *    `PASS`; eine saubere Session **ohne** Fenster ist `INCONCLUSIVE`; eine
 *    doppelt abgerechnete Usage ist `FAIL`.
 * 5. **Das Fenster selbst.** Der Offline-Lauf stellt es her: zwei Dispatchs
 *    ohne Antwort beim `close()`, eine Antwort **nach** dem Return, ein
 *    Permit, das nie antwortet.
 * 6. **Der Live-Lauf startet nicht ohne Freigabe.** Ohne Token und ohne
 *    Bestätigung bleibt der Prozess bei `NOT_READY` und stellt **null**
 *    Providerrequests.
 * 7. **Die Historie.** Die R27/R29/R30/R31-Artefakte tragen die Digests, die
 *    der Auftrag vorgefunden hat.
 *
 * Kein Test öffnet einen Socket außer an `127.0.0.1`, und **kein** Test liest
 * einen Schlüssel.
 *
 * @module test/tk14-r31-a5
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  A5_ARM,
  A5_WIRE_MODEL,
  A5_BUDGET,
  A5_CODE,
  A5_FACTS,
  A5_REFERENCE,
  A5_REQUEST_ROLES,
  A5_RUN_CODES,
  A5_VERDICTS,
  a5Paths,
  canonicalPlan,
  checkBudgetConsistency,
  checkPathSeparation,
  checkReference,
  evaluateA5,
  implementationDigest,
  isInsideRepository,
  planDigest,
} from '../scripts/tk14-r31-a5-protocol.mjs';
import { runOffline } from '../scripts/tk14-r31-a5-offline.mjs';
import { checkLivePreconditions, runLive, startRelay } from '../scripts/tk14-r31-a5-live.mjs';
import { MEASUREMENT_EXTENSION } from '../scripts/tk14-r31-protocol.mjs';
import {
  A5_HISTORY,
  cleanSessionWithoutWindow,
  readinessIdentity,
  runA5Preflight,
  writeReadiness,
} from '../scripts/tk14-r31-a5-preflight.mjs';
import { permitsOnDisk, startMock } from '../scripts/tk14-r31-a5-window.mjs';
import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('TK-14/R31-A5: the frozen R31 plan is the reference, and it is loaded, not copied', () => {
  const reference = checkReference();
  assert.equal(reference.ok, true, reference.problems.join('; '));
  assert.equal(reference.planDigest, A5_REFERENCE.planDigest);
  assert.equal(reference.implementationDigest, A5_REFERENCE.implementationDigest);
});

test('TK-14/R31-A5: the A5 digest is reproducible and binds the modules it uses', () => {
  assert.equal(planDigest(), planDigest());
  assert.match(planDigest(), /^[0-9a-f]{64}$/);
  assert.match(implementationDigest(), /^[0-9a-f]{64}$/);
  // The proof of the S2-1 correction is part of the identity.
  assert.ok(A5_CODE.includes('packages/mco-adapter-omp/src/tk15-benchmark-transport.js'));
  assert.ok(A5_CODE.includes('scripts/tk14-egress-budget.mjs'));
  assert.ok(A5_CODE.includes('scripts/tk14-r25-consumption.mjs'));
  // The preflight reports; it does not define the experiment.
  assert.ok(!A5_CODE.includes('scripts/tk14-r31-a5-preflight.mjs'));
  const again = canonicalPlan();
  assert.equal(again.budget.providerRequests, 4);
  assert.equal(again.releaseTrustBasis, null);
});

test('TK-14/R31-A5: four provider requests, two of them deliberate, never repeated', () => {
  const budget = checkBudgetConsistency();
  assert.equal(budget.ok, true, budget.problems.join('; '));
  assert.equal(budget.maxRequests, 4);
  const sum = A5_REQUEST_ROLES.reduce((total, role) => total + role.requests, 0);
  assert.equal(sum, 4, 'every request has a role');
  assert.equal(A5_BUDGET.deliberate, 2, 'a parallel window needs two requests');
  assert.equal(A5_BUDGET.repeat, 'never');
  assert.equal(checkBudgetConsistency({ ...A5_BUDGET, providerRequests: 5 }).ok, false);
  assert.equal(checkBudgetConsistency({ ...A5_BUDGET, deliberate: 1 }).ok, false);
  assert.equal(checkBudgetConsistency({ ...A5_BUDGET, repeat: 'once' }).ok, false);
});

test('TK-14/R31-A5: ledger, checkpoints, results and workspaces never overlap', () => {
  const good = a5Paths({ root: path.join(REPO, '..', 'mco-r31-a5-study') });
  assert.equal(checkPathSeparation(good).ok, true);
  for (const name of ['ledger', 'checkpoints', 'results', 'workspaces']) {
    assert.equal(isInsideRepository(good[name]), false, `${name} lives outside the repository`);
  }
  const inside = a5Paths({ root: path.join(REPO, '.runtime', 'a5') });
  assert.equal(checkPathSeparation(inside).ok, false, 'a study inside the repository is refused');
  const overlapping = { ...good, results: path.join(good.ledger, 'results') };
  assert.equal(checkPathSeparation(overlapping).ok, false, 'results inside the ledger are refused');
});

test('TK-14/R31-A5: an observed window is a PASS — offline, deterministically', async () => {
  const report = await runOffline();
  const verdict = report.verdict;
  assert.equal(verdict.verdict, A5_VERDICTS.PASS, JSON.stringify(verdict.reasons));
  assert.equal(verdict.windowObserved, true);
  assert.equal(verdict.accounting, true);
  assert.equal(verdict.facts.E1.observed, true);
  assert.equal(verdict.facts.E2.observed, true);
  assert.equal(verdict.facts.E3.observed, true);
  // Two dispatches, both unanswered at the disposal instant.
  assert.equal(verdict.facts.E2.count, 2);
  // One permit carries its late measurement, one stays honestly unknown.
  // An unmeasured permit has **no** `usage` member at all — not a `null` one.
  // That absence is the honest record: the ledger never wrote a figure.
  const confirmed = report.permits.filter((permit) => permit.usage !== undefined && permit.usage !== null);
  const unknown = report.permits.filter((permit) => permit.usage === undefined || permit.usage === null);
  assert.equal(confirmed.length, 1);
  assert.equal(unknown.length, 1);
  assert.equal(unknown[0].class, 'abandoned-after-response');
  assert.equal(unknown[0].tokens, null, 'an unknown usage is never a number');
  assert.equal(report.consumption.unconfirmedTokens, null);
});

test('TK-14/R31-A5: the offline window is deterministic — three runs, one verdict', async () => {
  const verdicts = [];
  for (let at = 0; at < 3; at += 1) {
    const report = await runOffline();
    verdicts.push(`${report.verdict.verdict}:${report.permits.map((permit) => permit.class).sort().join(',')}`);
  }
  assert.equal(new Set(verdicts).size, 1, verdicts.join(' | '));
});

test('TK-14/R31-A5: a clean session without a window is never a PASS', () => {
  const verdict = evaluateA5(cleanSessionWithoutWindow());
  assert.equal(verdict.verdict, A5_VERDICTS.INCONCLUSIVE);
  assert.equal(verdict.windowObserved, false);
  assert.equal(verdict.accounting, true, 'the accounting of that session is clean');
  assert.ok(verdict.reasons.some((reason) => /in flight/.test(reason)));
});

test('TK-14/R31-A5: a missing timestamp is not an observation', () => {
  const base = cleanSessionWithoutWindow();
  const noDisposal = evaluateA5({ ...base, disposal: { at: null } });
  assert.equal(noDisposal.verdict, A5_VERDICTS.INCONCLUSIVE);
  assert.equal(noDisposal.facts.E1.observed, false);
  const unmeasuredLate = evaluateA5({
    ...base,
    disposal: { at: 3 },
    close: { enterAt: 4, returnAt: 5 },
    journal: [
      ...base.journal,
      { event: 'close-enter', ms: 4, cause: 'engineered' },
      { event: 'close-return', ms: 5, cause: 'engineered' },
      { event: 'settle-enter', ms: 6, index: 0, sha256: 'a', outcome: 'abandoned' },
      { event: 'settle-exit', ms: 7, index: 0, sha256: 'a', outcome: 'abandoned' },
    ],
    permits: [{ ...base.permits[0], usage: null, class: 'abandoned-before-response', tokens: null }],
  });
  assert.equal(unmeasuredLate.facts.E3.observed, false);
  assert.notEqual(unmeasuredLate.verdict, A5_VERDICTS.PASS);
});

test('TK-14/R31-A5: a double-billed usage is a FAIL, not an INCONCLUSIVE', () => {
  const base = cleanSessionWithoutWindow();
  const doubled = evaluateA5({
    ...base,
    permits: [
      { ...base.permits[0], index: 0 },
      { ...base.permits[0], index: 0 },
    ],
    amendments: [{ index: 0, hadUsage: true, written: true }],
  });
  assert.equal(doubled.verdict, A5_VERDICTS.FAIL);
  assert.ok(doubled.problems.length > 0);

  const badDialect = evaluateA5({
    ...base,
    permits: [{
      ...base.permits[0],
      usage: {
        inputTokens: 7000, outputTokens: 200, reportedTotalTokens: 7300,
      },
      tokens: 7300,
    }],
  });
  assert.equal(badDialect.verdict, A5_VERDICTS.FAIL);
  assert.equal(badDialect.facts.E5.observed, false);
});

test('TK-14/R31-A5: a retried body and a guessed usage are FAILs', () => {
  const base = cleanSessionWithoutWindow();
  const retried = evaluateA5({
    ...base,
    journal: [
      ...base.journal,
      { event: 'dispatch', ms: 20, sha256: 'a' },
      { event: 'answer', ms: 21, sha256: 'a', index: 0 },
    ],
  });
  assert.equal(retried.verdict, A5_VERDICTS.FAIL);
  assert.equal(retried.facts.E6.observed, false);

  const retryEnabled = evaluateA5({
    ...base,
    run: { retry: { enabled: true, maxRetries: 3, modelFallback: false } },
  });
  assert.equal(retryEnabled.verdict, A5_VERDICTS.FAIL);

  const guessed = evaluateA5({
    ...base,
    permits: [{
      ...base.permits[0], usage: null, class: 'abandoned-before-response', tokens: 7200,
    }],
    consumption: { unconfirmedTokens: 7200 },
  });
  assert.equal(guessed.verdict, A5_VERDICTS.FAIL);
  assert.equal(guessed.facts.E7.observed, false);
});

test('TK-14/R31-A5: every required fact names its evidence before a run', () => {
  const required = A5_FACTS.filter((fact) => fact.required === true).map((fact) => fact.id);
  assert.deepEqual(required, [
    'E1-in-flight-at-disposal',
    'E2-parallel-window',
    'E3-late-answer-measured',
    'E4-unique-attribution',
    'E5-no-double-billing',
    'E6-no-silent-retry',
    'E7-conservative-unknown-usage',
  ]);
  for (const fact of A5_FACTS) {
    assert.ok(typeof fact.evidence === 'string' && fact.evidence.length > 10, fact.id);
    assert.ok(typeof fact.observation === 'string' && fact.observation.length > 3, fact.id);
  }
});

test('TK-14/R31-A5: the live run refuses without a release, without a key and inside the repository', () => {
  const refused = checkLivePreconditions({
    root: path.join(REPO, '..', 'mco-r31-a5-study'),
    e3Release: null,
    acknowledged: false,
    apiKey: null,
    runtime: { ok: false },
  });
  assert.equal(refused.ok, false);
  const codes = refused.problems.map((problem) => problem.code);
  assert.ok(codes.includes(A5_RUN_CODES.NO_RELEASE));
  assert.ok(codes.includes(A5_RUN_CODES.NO_KEY));
  assert.ok(codes.includes(A5_RUN_CODES.NO_ROUTE));

  const inside = checkLivePreconditions({
    root: path.join(REPO, '.runtime', 'a5'),
    e3Release: 'e3-test',
    acknowledged: true,
    apiKey: 'key',
    runtime: { ok: true, version: '18.22.0', sha256: 'x' },
  });
  assert.equal(inside.ok, false);
  assert.ok(inside.problems.some((problem) => problem.code === A5_RUN_CODES.OVERLAP
    || problem.code === A5_RUN_CODES.INSIDE_REPOSITORY));
});

test('TK-14/R31-A5: an unapproved live run makes zero provider requests', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a5-refused-'));
  try {
    const report = await runLive({
      root: path.join(directory, 'study'),
      e3Release: null,
      acknowledged: false,
      apiKey: null,
    });
    assert.equal(report.verdict.verdict, A5_VERDICTS.NOT_READY);
    assert.equal(report.providerRequests, 0);
    assert.ok(report.verdict.reasons.some((reason) => /E3 release/.test(reason)));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-14/R31-A5: the arm is one, and every permit carries it', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a5-arm-'));
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(directory, 'ledger'),
      maxRequests: 4,
      e3Approval: 'a5-arm-test',
      humanE3Approved: true,
      label: 'a5-arm',
      arm: A5_ARM,
      armLimits: { [A5_ARM]: 2 },
      experimentId: 'a5-arm',
    });
    const opened = await ledger.open();
    assert.equal(opened.ok, true);
    // The arm budget is the deliberate part: two requests, not four.
    assert.equal(await ledger.reserve('one').then((permit) => permit.ok), true);
    assert.equal(await ledger.reserve('two').then((permit) => permit.ok), true);
    const third = await ledger.reserve('three');
    assert.equal(third.ok, false);
    assert.equal(third.code, 'MCO_R11_EGRESS_ARM_LIMIT_REACHED');
    const permits = await permitsOnDisk(path.join(directory, 'ledger'));
    assert.equal(permits.length, 2, 'a refused permit writes no record');
    for (const permit of permits) assert.equal(permit.arm, A5_ARM);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-14/R31-A5: the offline mock withholds the body — the permit stays reserved until the answer', async () => {
  const mock = await startMock();
  try {
    const response = await fetch(mock.route, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"model":"m"}',
    });
    assert.equal(response.status, 200);
    let settled = false;
    const body = response.text().then((text) => { settled = true; return text; });
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(settled, false, 'the body is not there before the release');
    mock.answer(0);
    const text = await body;
    assert.equal(JSON.parse(text).usage.total_tokens, 7200);
  } finally {
    await mock.close();
  }
});

test('TK-14/R31-A5: the preflight is green, offline, with zero provider requests', async () => {
  const report = await runA5Preflight();
  assert.deepEqual(report.failedChecks, [], report.failedChecks.join('; '));
  assert.equal(report.verdict, 'READY_FOR_E3_A5_RELEASE_REVIEW');
  assert.equal(report.providerRequests, 0);
  assert.equal(report.releaseTrustBasis, null);
  assert.equal(report.checks.length, 10);
});

test('TK-14/R31-A5: the readiness record is written once and never silently replaced', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'a5-readiness-'));
  try {
    const report = await runA5Preflight();
    const file = path.join(directory, 'a5-readiness.json');
    const first = await writeReadiness(report, file);
    assert.equal(first.written, true);
    const second = await writeReadiness(report, file);
    assert.equal(second.written, false);
    assert.equal(second.code, 'MCO_R31_A5_READINESS_IDENTICAL');
    const changed = await writeReadiness({ ...report, verdict: 'BLOCKED' }, file);
    assert.equal(changed.written, false);
    assert.equal(changed.code, 'MCO_R31_A5_READINESS_EXISTS');
    assert.notEqual(readinessIdentity(report), readinessIdentity({ ...report, verdict: 'BLOCKED' }));
    const written = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(written.plan.digest, planDigest());
    assert.equal(written.providerRequests, 0);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-14/R31-A5: the preflight blocks when the offline window is not reproduced', async () => {
  const report = await runA5Preflight({ skipOffline: true });
  assert.equal(report.verdict, 'BLOCKED');
  assert.ok(report.failedChecks.includes('the-offline-reproduction-observes-the-window'));
  assert.equal(report.providerRequests, 0);
});

test('TK-14/R31-A5: the historical R27/R30/R31 artefacts are unchanged', async () => {
  for (const [file, expected] of Object.entries(A5_HISTORY)) {
    const digest = createHash('sha256')
      .update(await readFile(path.resolve(REPO, file)))
      .digest('hex');
    assert.equal(digest, expected, file);
  }
});

/**
 * A **fake provider** on loopback: it answers each request with a buffered
 * chat-completion and its usage, and counts what it saw. It is the only way to
 * exercise the **relay** and the live window end to end without a provider
 * request — the relay is what decides whether the pin holds.
 *
 * @returns {Promise<object>}
 */
async function startFakeProvider() {
  const { createServer } = await import('node:http');
  const seen = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      seen.push(Buffer.concat(chunks).toString('utf8'));
      setTimeout(() => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          id: 'chatcmpl-fake',
          object: 'chat.completion',
          created: 0,
          model: 'm',
          choices: [{
            index: 0,
            message: { role: 'assistant', content: 'ok' },
            finish_reason: 'stop',
          }],
          usage: { prompt_tokens: 7000, completion_tokens: 200, total_tokens: 7200 },
        }));
      }, 20);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    seen,
    url: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('TK-14/R31-A5: the relay speaks to one pinned host and refuses every other', async () => {
  await assert.rejects(
    startRelay({ upstream: 'http://192.0.2.10:2100/v1/chat/completions', apiKey: 'k' }),
    /NON_LOOPBACK/,
  );
  await assert.rejects(
    startRelay({ upstream: 'http://127.0.0.1:2100/v1/chat/completions', apiKey: 'k' }),
    /NON_LOOPBACK/,
    'a loopback upstream needs the explicit rehearsal seam',
  );
  const relay = await startRelay({ apiKey: 'k' });
  try {
    assert.match(relay.localRoute, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    assert.equal(relay.release(0), false, 'there is no withheld body before a request');
  } finally {
    await relay.drop();
  }
});

test('TK-14/R31-A5: the live window rehearses end to end against a local provider', async () => {
  const provider = await startFakeProvider();
  const directory = await mkdtemp(path.join(tmpdir(), 'a5-rehearsal-'));
  try {
    const report = await runLive({
      root: path.join(directory, 'study'),
      e3Release: 'a5-rehearsal-release',
      acknowledged: true,
      rehearsal: { upstream: provider.url, apiKey: 'a5-rehearsal-key' },
    });
    assert.equal(report.verdict.verdict, A5_VERDICTS.PASS, JSON.stringify(report.verdict.reasons));
    // A rehearsal is **machine-distinguishable** from a live run: it has its
    // own source and no approval digest. A report which called it `live`
    // could be cited as a live proof, which it is not.
    assert.equal(report.source, 'rehearsal');
    assert.equal(report.plan.approvalSha256, null);
    assert.equal(provider.seen.length, 2, 'the fake provider saw exactly the two deliberate requests');
    assert.equal(report.run.providerRequests, 2);
    assert.equal(report.run.peakParallel, 2, 'both requests were open at once');
    assert.equal(report.permits.length, 2);
    assert.equal(new Set(report.permits.map((permit) => permit.index)).size, 2);
    assert.equal(new Set(report.attempts.map((attempt) => attempt.sha256)).size, 2);
    assert.equal(report.permits.filter((permit) => permit.class === 'provider-confirmed').length, 1);
    assert.equal(report.permits.filter((permit) => permit.class === 'abandoned-after-response').length, 1);
    assert.equal(
      report.permits.find((permit) => permit.class === 'abandoned-after-response').tokens,
      null,
      'an unknown usage is never a number',
    );
  } finally {
    await provider.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-14/R31-A5: a zero-token usage is a route placeholder, never the late measurement', () => {
  // The first live A5 run carried `inputTokens: 0, outputTokens: 0,
  // reportedTotalTokens: 0` on the permit which was settled after `close()`.
  // The dialect check (`total === input + output`) accepts it, and the verdict
  // therefore called a run **without a measurement** a PASS.
  const base = cleanSessionWithoutWindow();
  const zeroUsage = {
    inputTokens: 0, outputTokens: 0, cacheReadTokens: null,
    cacheCreationTokens: null, reportedTotalTokens: 0,
  };
  const report = {
    ...base,
    disposal: { at: 3 },
    close: { enterAt: 4, returnAt: 5 },
    // Only the disposal's own settle lines: the base fixture carries a clean
    // settle at ms 9 which would be counted here as a second late settle.
    journal: [
      { event: 'dispatch', ms: 2, sha256: 'a' },
      { event: 'close-enter', ms: 4, cause: 'engineered' },
      { event: 'close-return', ms: 5, cause: 'engineered' },
      { event: 'settle-enter', ms: 6, index: 0, sha256: 'a', change: 'measurement' },
      { event: 'settle-exit', ms: 7, index: 0, sha256: 'a', change: 'measurement' },
    ],
    permits: [{ ...base.permits[0], usage: zeroUsage, tokens: 0 }],
  };
  const verdict = evaluateA5(report);
  assert.equal(verdict.facts.E3.observed, false, 'a zero is not a measurement of a dispatched request');
  assert.deepEqual(verdict.facts.E3.zeroLate, [{ sha256: 'a', index: 0, at: 6 }]);
  assert.equal(verdict.verdict, A5_VERDICTS.INCONCLUSIVE);
});

test('TK-14/R31-A5: the window puts the pinned wire model on the wire', async () => {
  // The first live run sent `"model":"m"`. The route answered a usage block of
  // zeros, and nothing in the report could distinguish a refused model from a
  // failed measurement.
  const report = await runOffline();
  const dispatches = report.journal.filter((line) => line.event === 'dispatch');
  assert.equal(dispatches.length, 2);
  // The id has to be the one which produced real usage on this route, not the
  // plan constant the plan declares and no run has ever sent.
  assert.equal(A5_WIRE_MODEL, 'minimax/MiniMax-M3-subscription');
  for (const line of dispatches) {
    assert.equal(line.wireModel, A5_WIRE_MODEL,
      'the id every executed run on this route reported must travel');
  }
  const bodies = report.journal.filter((line) => line.event === 'body');
  assert.equal(bodies.length, 1, 'only one answer reached the transport');
  assert.equal(bodies[0].echo.hasUsage, true);
  assert.equal(bodies[0].echo.totalTokens, 7200);
});

test('TK-14/R31-A5: the transport reports which requests it held open at the disposal', async () => {
  const report = await runOffline();
  // The transport's own snapshot, not the harness's reading of the journal.
  assert.equal(typeof report.disposal.transportAt, 'number');
  assert.equal(report.disposal.openAtDisposal.length, 2);
  for (const entry of report.disposal.openAtDisposal) {
    assert.equal(entry.dispatched, true);
    assert.equal(entry.answered, false, 'the body had not reached the transport');
    assert.equal(typeof entry.dispatchedAt, 'number');
    assert.equal(typeof entry.reservedAt, 'number');
  }
  // An attempt carries the three instants, so an overlap is checkable rather
  // than asserted.
  for (const attempt of report.attempts) {
    assert.equal(typeof attempt.reservedAt, 'number');
    assert.equal(typeof attempt.dispatchedAt, 'number');
    assert.equal(typeof attempt.settledAt, 'number');
  }
});

test('TK-14/R31-A5: the exit sweep of the measurement chain does not claim "not dispatched"', async () => {
  // A permit which is still `reserved` may or may not have been dispatched.
  // Writing `dispatched: false` there makes R25 read `not-dispatched` and count
  // the request as an exact zero — the one thing an unknown must never become.
  const { readFileSync } = await import('node:fs');
  const source = readFileSync(path.resolve(REPO, MEASUREMENT_EXTENSION), 'utf8');
  const at = source.indexOf('const sweepAtExit');
  assert.ok(at > 0, 'the sweep exists');
  const sweep = source.slice(at, at + 2600);
  assert.equal(/dispatched:\s*false/.test(sweep), false,
    'the sweep must leave `dispatched` absent instead of asserting false');
  // The exit fallback must not start an async write: an `exit` handler cannot
  // await, so `void report()` there writes nothing at all.
  assert.equal(/process\.on\('exit'[\s\S]{0,400}void report\(\)/.test(source), false);
  assert.match(source, /process\.on\('exit'[\s\S]{0,600}writeFileSync/);
});
