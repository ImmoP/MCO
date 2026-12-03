#!/usr/bin/env node
/**
 * TK-14 / R31-A5 — der **Preflight** der Live-Disposal-Qualifikation.
 *
 * ## Was er entscheidet
 *
 * Er entscheidet **nicht** über das Fenster — das tut nur ein Lauf. Er
 * entscheidet, ob ein Lauf **stattfinden darf**, und er schreibt das Ergebnis
 * **einmal**, mit genau den Bytes, die geprüft wurden:
 *
 * | Prüfung | Was sie verhindert |
 * |---|---|
 * | die eingefrorene R31-Referenz ist unverändert | ein Test gegen einen anderen Plan |
 * | der A5-Digest ist reproduzierbar | eine stille Neuinterpretation |
 * | die Rolle jedes Requests ist benannt | ein Request, den niemand zuordnet |
 * | das Budget ist vier und nicht erweiterbar | ein Lauf „nur mit einem mehr" |
 * | der Live-Lauf startet ohne Freigabe **keinen** Socket | ein versehentlicher Providerrequest |
 * | Ledger, Checkpoints, Ergebnisse sind getrennt | ein zweiter Lauf, der den ersten überschreibt |
 * | die historischen R27/R29/R30/R31-Artefakte sind unverändert | eine Qualifikation, die ihre eigene Historie umschreibt |
 * | die Offline-Reproduktion urteilt `PASS` | eine Urteilsregel, die offline nicht greift |
 * | ein Bericht **ohne** Fenster urteilt **nicht** `PASS` | ein grüner Lauf ohne Beobachtung |
 *
 * ## Warum die letzten zwei Prüfungen im Preflight stehen
 *
 * Die Urteilsregel ist der eigentliche Gegenstand dieses Auftrags. Ein
 * Preflight, der nur Dateien zählt, würde eine Regel absegnen, die er nie
 * ausgeführt hat. Der Preflight **führt sie aus** — offline, ohne Socket,
 * ohne Provider.
 *
 * @module scripts/tk14-r31-a5-preflight
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import {
  A5_BUDGET,
  A5_CODE,
  A5_FACTS,
  A5_REFERENCE,
  A5_REQUEST_ROLES,
  A5_VERDICTS,
  a5Paths,
  checkBudgetConsistency,
  checkPathSeparation,
  checkReference,
  evaluateA5,
  implementationDigest,
  planDigest,
} from './tk14-r31-a5-protocol.mjs';
import { runOffline } from './tk14-r31-a5-offline.mjs';
import { checkLivePreconditions } from './tk14-r31-a5-live.mjs';
import { runPreflight as runCanaryPreflight } from './tk14-r31-preflight.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** Das **Schema** der A5-Readiness-Akte. */
export const A5_PREFLIGHT_SCHEMA = 'mco-r31-a5-readiness/v1';

/**
 * Die **historischen Artefakte**, deren Bytes dieser Auftrag nicht ändert.
 *
 * Die Digests sind hier **Konstanten**: der Preflight liest die Dateien und
 * vergleicht. Eine Datei, die fehlt, ist ein **Fehler**, kein „nicht
 * vorhanden" — die Historie ist die Vorbedingung, nicht die Kür.
 *
 * @type {Readonly<Record<string,string>>}
 */
export const A5_HISTORY = Object.freeze({
  'docs/development/tk14-r31-live-canary-plan.md':
    '93ada58aa5631939c43a2e684e3b42315fe8534d1057ddb2b175a5085c1fb7d1',
  '.runtime/r31/final/plan.json':
    '3648e01eb4f3a874a8318f0de692e95a4c094aba037c122993e2aa76140411eb',
  '.runtime/r31/final/readiness.json':
    '8080ca7795a4286901e444af33fad4c76714cd4b2fbc5803968a327debecd373',
  'artifacts/tk14-r27/readiness.json':
    'a5ffcb85ae0de957862adb13d3787090b1823627431ffe9f20c3e153f039564e',
  'artifacts/tk14-r27/qf1-readiness.json':
    '61e2ef4a213806588bee68cfc05f1756e3cfb82167e43e63bfd34cd00a0f6792',
  'artifacts/tk14-r27/qf1-ts1-readiness.json':
    '4eae4ca18379d6bd36dfc08bdf41c192dcec71c217c44f47bb7d9807862e66b6',
  'artifacts/tk14-r30/preflight.json':
    '700dd5a0e585aab4ce25115a5f96592174649a0b70c9ab15bde493f8b677298d',
  'artifacts/tk14-r30/study/README.txt':
    '85e6b26aec80eab538c844e04181ff1482c8d969be069e2678961b7df673e656',
  'artifacts/tk14-r30/study/arm-A.json':
    '3510376bcf10d757630148479aee10e3cf39f9bf95b3754f092cfd08924cc785',
  'artifacts/tk14-r30/study/arm-B.json':
    '8cc66fa45c3737f742e6bb6a4e9609a1e2e0d160a3f3794d7c778d395ce895ff',
  'artifacts/tk14-r30/study/arm-C.json':
    'e01565d00e8a71d2222cbc67026f09bb99bd640cdf8c4bc68fbabb7a26acaad4',
  'artifacts/tk14-r30/study/arm-D.json':
    '754ec5966f50c6ac2b63bfad1e6220a13701617a5826d0de584dfac365f6ca16',
  'artifacts/tk14-r30/study/implementations.sha256':
    '93e5e68bebe86394397bb3a1ecb1e4339f39e4996ab964c75637030ab379f22e',
  'artifacts/tk14-r30/study/plan.json':
    '868b8cbb323650d660ba56e55f169ca6ba4948d0fdad947f683b901184180eb8',
});

/** Der Digest einer Datei; fehlt sie, ist der Digest `null`. */
async function digestOf(file) {
  try {
    return createHash('sha256').update(await readFile(file)).digest('hex');
  } catch {
    return null;
  }
}

/**
 * Der Bericht, den die Urteilsregel **nicht** als `PASS` durchlassen darf:
 * ein sauberes, vollständig abgerechnetes Fenster **ohne** Beobachtung.
 *
 * Er entsteht hier als **Konstante** und nicht aus einem Lauf: der Negativfall
 * ist eine Aussage über die Regel, nicht über einen Provider.
 *
 * @returns {object} der Bericht
 */
export function cleanSessionWithoutWindow() {
  return {
    schema: 'mco-r31-a5-report/v1',
    source: 'negative-control',
    run: { retry: { enabled: false, maxRetries: 0, modelFallback: false } },
    disposal: { at: 10, cause: 'none' },
    close: { enterAt: null, returnAt: null },
    journal: [
      { event: 'reserve', ms: 1, index: 0 },
      { event: 'dispatch', ms: 2, sha256: 'a' },
      { event: 'answer', ms: 8, sha256: 'a', index: 0 },
      { event: 'settle-enter', ms: 9, index: 0, sha256: 'a', outcome: 'ok' },
      { event: 'settle-exit', ms: 9, index: 0, sha256: 'a', outcome: 'ok' },
    ],
    attempts: [{ index: 0, sha256: 'a', outcome: 'ok', status: 200 }],
    permits: [{
      index: 0,
      outcome: 'ok',
      status: 200,
      class: 'provider-confirmed',
      usage: {
        inputTokens: 7000, outputTokens: 200, reportedTotalTokens: 7200,
      },
      tokens: 7200,
    }],
    amendments: [],
    consumption: { unconfirmedTokens: null },
  };
}

/**
 * Führt den A5-Preflight aus.
 *
 * @param {object} [options]
 * @param {string} [options.root] das Wurzelverzeichnis für die Offline-Sonde
 * @param {boolean} [options.skipOffline] die Offline-Sonde überspringen
 * @returns {Promise<object>} die Readiness-Akte
 */
export async function runA5Preflight({ root, skipOffline = false } = {}) {
  const checks = [];

  const reference = checkReference();
  checks.push({
    id: 'the-frozen-r31-reference-is-unchanged',
    ok: reference.ok === true,
    detail: reference,
  });

  const digest = planDigest();
  checks.push({
    id: 'the-a5-digest-is-reproducible-and-binds-the-code',
    ok: digest === planDigest() && digest.length === 64
      && implementationDigest() === implementationDigest(),
    detail: {
      digest,
      implementationDigest: implementationDigest(),
      files: A5_CODE.length,
    },
  });

  const budget = checkBudgetConsistency();
  checks.push({
    id: 'the-budget-is-four-requests-and-not-extensible',
    ok: budget.ok === true && budget.maxRequests === 4,
    detail: { ...A5_BUDGET, problems: budget.problems },
  });

  const rolesBound = A5_REQUEST_ROLES.reduce((sum, role) => sum + role.requests, 0) === A5_BUDGET.providerRequests
    && A5_REQUEST_ROLES.every((role) => typeof role.purpose === 'string' && role.purpose.length > 0);
  checks.push({
    id: 'every-request-has-a-role-before-the-run',
    ok: rolesBound,
    detail: A5_REQUEST_ROLES.map((role) => [role.role, role.requests, role.required]),
  });

  const preconditions = checkLivePreconditions({
    root: path.join(REPO, '..', 'mco-r31-a5-study'),
    e3Release: null,
    acknowledged: false,
    apiKey: null,
    runtime: { ok: false },
  });
  checks.push({
    id: 'the-live-run-refuses-without-a-release-and-a-key',
    ok: preconditions.ok === false
      && preconditions.problems.some((problem) => problem.code === 'MCO_R31_A5_NO_E3_RELEASE')
      && preconditions.problems.some((problem) => problem.code === 'MCO_R31_A5_NO_KEY'),
    detail: preconditions.problems.map((problem) => problem.code),
  });

  const goodPaths = a5Paths({ root: path.join(REPO, '..', 'mco-r31-a5-study') });
  const insidePaths = a5Paths({ root: path.join(REPO, '.runtime', 'a5') });
  const overlapping = { ...goodPaths, results: path.join(goodPaths.ledger, 'results') };
  checks.push({
    id: 'ledger-checkpoints-and-results-are-separated',
    ok: checkPathSeparation(goodPaths).ok === true
      && checkPathSeparation(insidePaths).ok === false
      && checkPathSeparation(overlapping).ok === false,
    detail: {
      good: goodPaths,
      insideRepositoryRefused: checkPathSeparation(insidePaths).problems,
      overlapRefused: checkPathSeparation(overlapping).problems,
    },
  });

  const history = {};
  for (const [file, expected] of Object.entries(A5_HISTORY)) {
    history[file] = { expected, actual: await digestOf(path.resolve(REPO, file)) };
  }
  const historyOk = Object.values(history).every((entry) => entry.actual === entry.expected);
  checks.push({
    id: 'the-historical-r27-r30-r31-artefacts-are-unchanged',
    ok: historyOk,
    detail: Object.fromEntries(Object.entries(history)
      .filter(([, entry]) => entry.actual !== entry.expected)
      .map(([file, entry]) => [file, entry])),
  });

  // The **canary** plan is not rewritten by this task; its preflight is read
  // with the probe skipped, so this check costs no socket.
  const canary = await runCanaryPreflight({ skipProbe: true }).catch(() => null);
  checks.push({
    id: 'the-frozen-canary-plan-still-passes-its-own-preflight',
    ok: canary !== null && canary.failedChecks.length === 0,
    detail: canary === null
      ? { note: 'the canary preflight could not be run' }
      : { verdict: canary.verdict, failedChecks: canary.failedChecks, providerRequests: canary.providerRequests },
  });

  // The verdict rule is **executed**, not described.
  const negative = evaluateA5(cleanSessionWithoutWindow());
  checks.push({
    id: 'a-clean-session-without-a-window-is-never-a-pass',
    ok: negative.verdict !== A5_VERDICTS.PASS && negative.windowObserved === false,
    detail: { verdict: negative.verdict, reasons: negative.reasons },
  });

  let offline = null;
  if (skipOffline !== true) {
    offline = await runOffline({ root }).catch((error) => ({
      error: error?.message ?? String(error),
    }));
  }
  checks.push({
    id: 'the-offline-reproduction-observes-the-window',
    ok: skipOffline === true
      ? false
      : offline?.verdict?.verdict === A5_VERDICTS.PASS,
    detail: skipOffline === true
      ? { note: 'the offline probe was skipped; a preflight without it claims nothing' }
      : {
        verdict: offline?.verdict?.verdict ?? null,
        reasons: offline?.verdict?.reasons ?? [offline?.error ?? null],
        facts: offline?.verdict?.facts
          ? Object.fromEntries(Object.entries(offline.verdict.facts)
            .map(([id, fact]) => [id, fact.observed === true]))
          : null,
      },
  });

  const failed = checks.filter((check) => check.ok !== true).map((check) => check.id);
  return {
    schema: A5_PREFLIGHT_SCHEMA,
    at: new Date().toISOString(),
    plan: {
      version: 'mco-r31-a5-disposal-v1',
      digest,
      implementationDigest: implementationDigest(),
      reference: A5_REFERENCE,
      budget: A5_BUDGET,
      roles: A5_REQUEST_ROLES.map((role) => [role.role, role.requests, role.required]),
      facts: A5_FACTS.map((fact) => [fact.id, fact.required]),
    },
    history: Object.fromEntries(Object.entries(history).map(([file, entry]) => [file, entry.actual])),
    offline: offline === null
      ? null
      : { verdict: offline?.verdict?.verdict ?? null, facts: offline?.verdict?.facts ?? null },
    checks,
    failedChecks: failed,
    verdict: failed.length === 0 ? 'READY_FOR_E3_A5_RELEASE_REVIEW' : 'BLOCKED',
    providerRequests: 0,
    releaseTrustBasis: null,
  };
}

/**
 * Die **Identität** einer A5-Readiness-Akte: alles, was ein zweiter Lauf
 * entscheiden würde — **ohne** Zeitstempel und ohne Sondendauern.
 *
 * @param {object} report
 * @returns {string}
 */
export function readinessIdentity(report) {
  return createHash('sha256').update(JSON.stringify({
    schema: report?.schema ?? null,
    plan: report?.plan ?? null,
    checks: (report?.checks ?? []).map((check) => [check.id, check.ok === true]),
    history: report?.history ?? null,
    verdict: report?.verdict ?? null,
    providerRequests: report?.providerRequests ?? null,
    releaseTrustBasis: report?.releaseTrustBasis ?? null,
  }), 'utf8').digest('hex');
}

/**
 * Schreibt die Readiness-Akte **einmalig**.
 *
 * Ein zweiter Lauf mit **derselben Identität** meldet
 * `MCO_R31_A5_READINESS_IDENTICAL`; einer mit anderer Identität meldet
 * `MCO_R31_A5_READINESS_EXISTS` und schreibt **nicht**.
 *
 * @param {object} report
 * @param {string} file
 * @returns {Promise<object>}
 */
export async function writeReadiness(report, file) {
  const { mkdir, writeFile } = await import('node:fs/promises');
  await mkdir(path.dirname(path.resolve(file)), { recursive: true });
  const identity = readinessIdentity(report);
  try {
    await writeFile(file, `${JSON.stringify({ ...report, identity }, null, 2)}\n`, {
      encoding: 'utf8',
      flag: 'wx',
    });
    return { written: true, code: null, identity };
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  const existing = JSON.parse(await readFile(file, 'utf8')).identity ?? null;
  return existing === identity
    ? { written: false, code: 'MCO_R31_A5_READINESS_IDENTICAL', identity }
    : { written: false, code: 'MCO_R31_A5_READINESS_EXISTS', identity };
}

/**
 * Die Readiness-Akte als Markdown.
 *
 * @param {object} report
 * @returns {string}
 */
export function readinessMarkdown(report) {
  const lines = [
    '# TK-14 / R31-A5 — Preflight der Live-Disposal-Qualifikation',
    '',
    `**Urteil:** \`${report.verdict}\` · **Providerrequests:** ${report.providerRequests}`,
    `**A5-Digest:** \`${report.plan.digest}\``,
    `**Implementierung:** \`${report.plan.implementationDigest}\``,
    `**Freigabegrenze:** \`RELEASE_TRUST_BASIS = ${String(report.releaseTrustBasis)}\``,
    '',
    '| # | Prüfung | Ergebnis |',
    '|---:|---|---|',
    ...report.checks.map((check, at) => `| ${at + 1} | \`${check.id}\` | ${check.ok === true ? '✅' : '❌'} |`),
    '',
  ];
  if (report.failedChecks.length > 0) {
    lines.push('## Offen', '', ...report.failedChecks.map((id) => `- \`${id}\``), '');
  }
  return `${lines.join('\n')}\n`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (isMain) {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      output: { type: 'string' },
      markdown: { type: 'boolean', default: false },
      'skip-offline': { type: 'boolean', default: false },
    },
    allowPositionals: false,
  });
  const report = await runA5Preflight({ skipOffline: values['skip-offline'] === true });
  if (typeof values.output === 'string') {
    const written = await writeReadiness(report, path.join(values.output, 'a5-readiness.json'));
    process.stdout.write(`${JSON.stringify({ ...written, verdict: report.verdict }, null, 2)}\n`);
    if (written.code === 'MCO_R31_A5_READINESS_EXISTS') process.exitCode = 3;
  } else if (values.markdown === true) {
    process.stdout.write(readinessMarkdown(report));
  } else {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  if (report.verdict !== 'READY_FOR_E3_A5_RELEASE_REVIEW') process.exitCode = 2;
}
