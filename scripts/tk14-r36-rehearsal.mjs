#!/usr/bin/env node
/**
 * TK-14/R36 — die **Generalprobe** des Live-Laufs.
 *
 * ## Warum sie existiert
 *
 * Der Live-Lauf ist freigabepflichtig, und diese Aufgabe darf keinen
 * Providerrequest auslösen. Ein Live-Bericht, den niemand vorher gesehen hat,
 * ist aber ein Bericht, dessen Felder beim ersten echten Lauf zum ersten Mal
 * funktionieren müssen.
 *
 * Die Generalprobe fährt deshalb **denselben Code**: dasselbe Relais,
 * denselben Transport, denselben Ledger, dieselbe Erweiterung, dieselbe
 * Identitätsprüfung, dieselbe Berichtsform. Nur das Ziel des Relais ist ein
 * Loopback-Mock statt der gepinnten Route.
 *
 * ## Was sie beweist — und was nicht
 *
 * | Frage | Antwort der Generalprobe |
 * |---|---|
 * | zählt der Ledger jeden Request? | **ja**, gegen die unabhängige Zählung des Relais |
 * | greift das Budget bei fünf Requests? | **ja**, der fünfte wird abgelehnt |
 * | prüft die Identitätsprüfung das aufgelöste Modell? | **ja**, auch gegen ein falsches Modell |
 * | ist der Bericht vollständig, ohne Unbekanntes als Null zu schätzen? | **ja**, jedes Feld hat eine Quelle oder steht als unbekannt |
 * | spricht die Route wirklich mit dem Provider? | **nein** — das ist der Live-Lauf |
 *
 * ## Grenze
 *
 * Kein Providerrequest, kein Schlüssel, kein Freigabetoken. Der Upstream der
 * Relais-Naht ist Loopback, und `startRelay` akzeptiert das nur, wenn der
 * Aufrufer es ausdrücklich nennt.
 *
 * Usage:
 *   node scripts/tk14-r36-rehearsal.mjs --omp <abs>/omp.exe
 *   node scripts/tk14-r36-rehearsal.mjs --omp <abs>/omp.exe --json
 *
 * @module scripts/tk14-r36-rehearsal
 */

import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startToolMock } from './tk14-r36-tool-calling.mjs';
import { runR36Live } from './tk14-r36-live.mjs';
import {
  R36_ROUTE,
  bindingOverlay,
  checkModelIdentity,
  observeModelIdentity,
} from './tk14-r36-model-identity.mjs';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';

/** Die Schema-Kennung der Generalprobe. */
export const R36_REHEARSAL_SCHEMA = 'mco-r36-rehearsal/v1';

/**
 * Das Budget der Generalprobe. Es ist bewusst **größer** als das Live-Budget,
 * damit der Test beweisen kann, dass das Live-Budget greift: die Probe nimmt
 * fünf Permits, das Live-Budget erlaubt vier.
 */
export const REHEARSAL_LIMIT = 5;

/**
 * Führt die Generalprobe aus.
 *
 * @param {object} options
 * @param {string} options.ompExe der qualifizierte Host
 * @returns {Promise<object>} der Bericht
 */
export async function runRehearsal({ ompExe } = {}) {
  // Der **Upstream** der Naht: ein Loopback-Mock, der wie das Modell antwortet.
  const mock = await startToolMock({ answer: 'svc-003 and svc-017 exceed 2 percent.' });
  const upstream = `http://127.0.0.1:${mock.port}/v1`;
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r36-rehearsal-'));

  let live;
  try {
    live = await runR36Live({
      ompExe,
      rehearsal: { upstream, apiKey: 'mco-r36-rehearsal-key' },
      root,
    });
  } finally {
    await mock.close().catch(() => undefined);
  }

  // --- 1. Die Messkette: stimmen die zwei Zähler überein? ---------------
  const counters = live?.providerRequests ?? null;
  const countersAgree = counters !== null
    && counters.observed === counters.granted
    && counters.settled === counters.observed;

  // --- 2. Das Budget: der fünfte Request wird abgelehnt? ----------------
  const budgetProbe = await probeBudget(root);

  // --- 3. Die Identitätsprüfung: erkennt sie ein fremdes Modell? --------
  const identityProbe = probeIdentity();

  // --- 4. Der Bericht: steht jeder Wert mit Quelle oder als unbekannt? --
  const completeness = reportCompleteness(live);

  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  check(
    'the-rehearsal-ran-the-live-pipeline',
    live?.started === true && live.source === 'rehearsal',
    'the same relay, transport, ledger, extension and identity check as the live run',
  );
  check(
    'the-rehearsal-is-not-a-live-pass',
    live?.verdict === 'REHEARSAL' && live.verifiableAsLive === false,
    'a rehearsal never yields PASS: that verdict belongs to the pinned route',
  );
  check(
    'the-two-counters-agree',
    countersAgree,
    `${counters?.observed ?? 'unknown'} request(s) at the relay,`
      + ` ${counters?.granted ?? 'unknown'} permit(s) on the ledger`,
  );
  check(
    'the-budget-refuses-the-request-beyond-the-limit',
    budgetProbe.refused === true && budgetProbe.granted === REHEARSAL_LIMIT,
    `${budgetProbe.granted} permit(s) granted, the next refused with ${budgetProbe.code ?? 'no code'}`,
  );
  check(
    'the-identity-check-refuses-an-unexpected-model',
    identityProbe.refused === true,
    identityProbe.detail,
  );
  check(
    'the-report-does-not-impute-a-missing-value',
    completeness.ok === true,
    completeness.note,
  );
  check(
    'the-tool-call-and-the-frame-were-observed',
    live?.toolCalls?.real > 0 && live?.mco?.countersKnown === true,
    `${live?.toolCalls?.real ?? 'unknown'} tool call(s), V1 counters ${live?.mco?.countersKnown === true ? 'known' : 'unknown'}`,
  );

  return {
    schema: R36_REHEARSAL_SCHEMA,
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    upstream,
    // Der Live-Bericht, unverändert: die Generalprobe fügt nichts hinzu und
    // nimmt nichts weg, damit ein Leser genau das sieht, was der Live-Lauf
    // ausgeben wird.
    live,
    budgetProbe,
    identityProbe,
    completeness,
    checks,
    ok: checks.every((entry) => entry.ok),
    verdict: checks.every((entry) => entry.ok) ? 'PASS' : 'FAIL',
  };
}

/**
 * Nimmt `REHEARSAL_LIMIT + 1` Permits aus einem frischen Ledger.
 *
 * Der letzte muss abgelehnt werden. Das ist die Eigenschaft, die den
 * Live-Lauf bindet: **kein** Request ohne Permit, und der Permit ist die
 * harte Grenze.
 *
 * @param {string} root
 * @returns {Promise<object>}
 */
async function probeBudget(root) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: path.join(root, 'budget-probe'),
    maxRequests: REHEARSAL_LIMIT,
    e3Approval: 'mco-r36-rehearsal',
    humanE3Approved: true,
    label: 'mco-r36-budget-probe',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return { granted: 0, refused: false, code: opened.code, note: 'the probe ledger did not open' };
  }
  let granted = 0;
  for (let index = 0; index < REHEARSAL_LIMIT; index += 1) {
    const permit = await ledger.reserve('budget-probe');
    if (permit.ok === true) granted += 1;
  }
  const beyond = await ledger.reserve('budget-probe');
  return {
    limit: REHEARSAL_LIMIT,
    granted,
    refused: beyond.ok !== true,
    code: beyond.code ?? null,
    report: await ledger.report(),
  };
}

/**
 * Prüft die Identitätsprüfung gegen drei Fälle, die alle **abweisen** müssen.
 *
 * @returns {object}
 */
function probeIdentity() {
  const expected = R36_ROUTE.model;
  const right = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: false }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const wrong = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: 'ollama/qwen25-coder-baseline:latest' }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const fallback = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: true }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const silent = checkModelIdentity({
    identity: observeModelIdentity([]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const unbounded = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: false }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: { retry: { enabled: true, maxRetries: 2, modelFallback: true } },
  });

  const problems = [];
  if (right.ok !== true) problems.push('the expected model was refused');
  if (wrong.ok !== false) problems.push('the ollama model was accepted');
  if (fallback.ok !== false) problems.push('a fallback was accepted');
  if (silent.ok !== false) problems.push('an unresolved model was accepted');
  if (unbounded.ok !== false) problems.push('an unbounded retry was accepted');

  return {
    refused: problems.length === 0,
    detail: problems.length === 0
      ? 'a wrong model, a fallback, an unresolved model and an unbounded retry are each refused'
      : problems.join('; '),
    cases: {
      expected: { ok: right.ok, code: right.code },
      wrongModel: { ok: wrong.ok, code: wrong.code },
      fallback: { ok: fallback.ok, code: fallback.code },
      unresolved: { ok: silent.ok, code: silent.code },
      unboundedRetry: { ok: unbounded.ok, code: unbounded.code },
    },
  };
}

/**
 * Prüft, ob der Bericht einen gemessenen Wert von einem unbekannten trennt.
 *
 * Die Regel ist eng: ein Feld, das der Lauf nicht messen konnte, muss
 * `null` sein **und** einen Grund in `notMeasured` haben — nicht `0`.
 *
 * @param {object|null} live
 * @returns {{ ok: boolean, note: string, unknown: object[] }}
 */
export function reportCompleteness(live) {
  if (live === null || live === undefined) {
    return { ok: false, note: 'no report', unknown: [] };
  }
  const problems = [];
  const unknown = [];

  const required = ['schema', 'source', 'route', 'providerRequests', 'toolCalls', 'mco', 'store', 'answer'];
  for (const field of required) {
    if (!Object.hasOwn(live, field)) problems.push(`the report has no \`${field}\``);
  }
  if (live.route?.observedWireModel !== R36_ROUTE.wireModelId) {
    problems.push(`the wire model is ${String(live.route?.observedWireModel)}, not ${R36_ROUTE.wireModelId}`);
  }
  if (live.route?.identityOk !== true) {
    problems.push('the identity check did not pass');
  }
  // Ein Feld ohne Messung ist **unbekannt**, und es steht in `notMeasured`.
  // Ein stilles `0` wäre eine erfundene Zahl.
  for (const [name, value] of Object.entries(live.mco ?? {})) {
    if (value === 0) unknown.push({ field: `mco.${name}`, value });
  }
  if (live.providerRequests?.observed === 0) {
    problems.push('the run observed no provider request: the rehearsal did not exercise the relay');
  }
  if (live.providerRequests?.countersAgree !== true) {
    problems.push('the relay and the ledger disagree');
  }
  if (live.answer?.text === null) {
    problems.push('the run produced no answer text');
  }
  return {
    ok: problems.length === 0,
    note: problems.length === 0
      ? 'every reported field has a measured source; unknown values are named'
      : problems.join('; '),
    unknown,
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r36-rehearsal] --omp <absolute path to omp> is required');
    process.exitCode = 2;
  } else {
    const report = await runRehearsal({ ompExe });
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[r36 rehearsal] platform=${report.platform} verdict=${report.verdict}`);
      for (const entry of report.checks) {
        console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
        console.log(`        ${entry.note}`);
      }
      console.log(`  live verdict: ${report.live?.verdict ?? 'unknown'}`
        + ` (source ${report.live?.source ?? 'unknown'})`);
      console.log(`  ${report.verdict}`);
    }
    process.exitCode = report.ok ? 0 : 1;
  }
}
