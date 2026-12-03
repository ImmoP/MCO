#!/usr/bin/env node
/**
 * TK-14 / R31-A5 — der **vorregistrierte Mikrotest** der Live-Disposal-Qualifikation.
 *
 * ## Was dieses Modul ist
 *
 * Der R31-Canary ist mit `READY_FOR_E3_RUN_REVIEW` geschlossen; offen ist
 * **genau eine** Beobachtung: A5 — ein **laufender** Providerrequest im
 * kritischen Disposal-Fenster. Dieser Mikrotest ist der kleinste Lauf, der
 * diese Beobachtung herstellen und **belegen** kann: **höchstens vier**
 * Providerrequests, ein Arm, ein Disposal, ein Urteil.
 *
 * ## Was er nicht ist
 *
 * Kein Ersatz für den Canary, keine Wirksamkeitsmessung, kein
 * Aufgaben-Qualitätsnachweis. Er prüft die **Abrechnung** im Fenster. Er
 * läuft **nicht** ohne eine neue, ausdrückliche E3-Freigabe, und er erzeugt
 * sie nicht.
 *
 * ## Was gemessen wird — und was nicht
 *
 * **Gemessen** wird die Grenze, an der der Defekt saß: der Transport und der
 * persistente Ledger, mit `close()` als Disposal. **Nicht** gemessen wird das
 * Innenleben des Hosts: der Host kann nicht deterministisch in zwei parallele
 * Turns gesteuert werden (gemessen: ein Mock-Turn, ein Request), und ein
 * Hostlauf würde das Budget mit Rauschen verbrauchen, ohne das Fenster
 * herzustellen. Der Live-Lauf spricht deshalb **direkt** mit der gepinnten
 * Providerroute, durch ein Loopback-Relais, das die Antwort **zurückhält** —
 * der Request ist damit echt, abgerechnet und beweisbar offen.
 *
 * ## Zwei Quellen, ein Urteil
 *
 * Das Fenster wird zuerst **deterministisch offline** reproduziert
 * (`scripts/tk14-r31-a5-offline.mjs`: Loopback-Mock, 0 Providerrequests).
 * Der Live-Lauf (`scripts/tk14-r31-a5-live.mjs`, 2 Providerrequests) liefert
 * dieselbe Berichtsform. **Beide** beurteilt {@link evaluateA5} — es gibt
 * genau **eine** Implementierung der PASS/FAIL/INCONCLUSIVE-Regel, und sie
 * ist offline gepinnt, bevor ein Provider gefragt wird.
 *
 * ## Der Beleg ist ein Journal, keine Erzählung
 *
 * Beide Läufe schreiben dieselben Ereignisse, und jedes trägt den SHA-256 des
 * Request-Körpers:
 *
 * | Ereignis | Bedeutung | Quelle |
 * |---|---|---|
 * | `reserve` | der Ledger vergab einen Permit | Ledger-Wrapper |
 * | `dispatch` | der Socket wird geöffnet — **vor** `fetch` | `fetchImpl`-Wrapper |
 * | `body` | der Transport **hat** den Antwortkörper gelesen | `fetchImpl`-Wrapper |
 * | `settle-enter` / `settle-exit` | eine Abrechnung betritt/verlässt den Ledger | Ledger-Wrapper |
 * | `close-enter` / `close-return` | das Disposal | der Lauf |
 *
 * „In flight" heißt damit: `dispatch` ohne `body`. Ein Request, dessen Body
 * zurückgehalten wird, ist in flight, obwohl seine Header längst da sind —
 * genau der Zustand, den der R31-Defekt falsch abrechnete. Die Grenze ist der
 * **Körper**, nicht die Header: eine Antwort, die im Prozess liegt, aber noch
 * nicht beim Transport ist, ist für die Abrechnung nicht existent.
 *
 * ## Die Grenze des R31 bleibt stehen
 *
 * Der eingefrorene R31-Plan wird **gelesen**, nie geschrieben: Plan-Digest und
 * Implementierungsdigest sind Konstanten, gegen die dieses Modul beim Import
 * prüft. Wer den R31 verändert, kann den A5 nicht laden — und die
 * R27/R29/R30/R31-Artefakte werden von diesem Modul nicht angefasst.
 *
 * @module scripts/tk14-r31-a5-protocol
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  implementationDigest as r31ImplementationDigest,
  planDigest as r31PlanDigest,
} from './tk14-r31-protocol.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Die **Version** des A5-Protokolls. Sie ändert sich nur mit dem Digest. */
export const A5_PROTOCOL_VERSION = 'mco-r31-a5-disposal-v1';

/**
 * The **model id the A5 run sends**.
 *
 * The plan's `R31_MODEL.wireModelId` is `MiniMax-M3-subscription`. **No
 * executed run has ever used it.** Every experiment in `artifacts/` which
 * produced a real usage reported `minimax/MiniMax-M3-subscription` — the id
 * `wireModelOf(R30_MODEL.model)` derives. The first A5 live run sent neither:
 * the harness hard-coded `"model":"m"` and the route answered with a usage
 * block of zeros.
 *
 * The A5 sends the id which is **proven against this route**, and the report
 * names both values. A run which sent the unproven constant would risk a second
 * zero for a reason nobody could separate from the measurement.
 *
 * @type {string}
 */
export const A5_WIRE_MODEL = 'minimax/MiniMax-M3-subscription';

/** Das **Berichtsschema** beider Läufe. */
export const A5_REPORT_SCHEMA = 'mco-r31-a5-report/v1';

/**
 * Die **eingefrorene Referenz**: der R31-Stand, dessen A5 dieser Mikrotest
 * qualifiziert.
 *
 * @type {Readonly<object>}
 */
export const A5_REFERENCE = Object.freeze({
  version: 'mco-r31-canary-v2',
  planDigest: 'da124881968b2f80524b769a3646b2cb8b778fe710ef9d4a2daa9826b741cbde',
  implementationDigest: '767bafbea716f559270ac10a1d73d07f1073aee8c4edf4eca8966f1d201e86a3',
  r30Digest: '398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af',
  note:
    'the canary was closed as READY_FOR_E3_RUN_REVIEW at v1; the v2 reference carries the four '
    + 'measurement repairs of R31-A5 (pinned wire model, route echo, honest exit sweep, disposal '
    + 'snapshot). A5 is read-only towards the plan and its historical artefacts',
});

/** Der **Code** einer verletzten Referenz. */
export const A5_REFERENCE_DRIFT = 'MCO_R31_A5_REFERENCE_DRIFT';

/**
 * Der **Code** eines Laufs, der nicht stattfinden durfte.
 *
 * `NO_RELEASE` ist die Grenze dieses Auftrags: ohne neue, ausdrückliche
 * E3-Freigabe startet der Live-Lauf **keinen** Providerrequest.
 */
export const A5_RUN_CODES = Object.freeze({
  NO_RELEASE: 'MCO_R31_A5_NO_E3_RELEASE',
  NO_ROUTE: 'MCO_R31_A5_NO_ROUTE',
  NO_KEY: 'MCO_R31_A5_NO_KEY',
  NON_LOOPBACK: 'MCO_R31_A5_NON_LOOPBACK_ROUTE',
  INSIDE_REPOSITORY: 'MCO_R31_A5_PATH_INSIDE_REPOSITORY',
  OVERLAP: 'MCO_R31_A5_PATH_OVERLAP',
  NO_BUDGET: 'MCO_R31_A5_BUDGET_INCONSISTENT',
  ALREADY_SPENT: 'MCO_R31_A5_LEDGER_ALREADY_SPENT',
  NO_WINDOW: 'MCO_R31_A5_NO_WINDOW',
});

if (r31PlanDigest() !== A5_REFERENCE.planDigest) {
  throw new TypeError(`${A5_REFERENCE_DRIFT}: the R31 plan digest is not the frozen reference`);
}
if (r31ImplementationDigest() !== A5_REFERENCE.implementationDigest) {
  throw new TypeError(`${A5_REFERENCE_DRIFT}: the R31 implementation on disk is not the reference`);
}

/**
 * Der **Arm** des Mikrotests. Alle Requests tragen ihn.
 *
 * @type {string}
 */
export const A5_ARM = 'A5';

/**
 * Die **Dateien**, deren Bytes die Identität dieses Mikrotests mitbestimmen.
 *
 * Der Test bindet seine eigene Instrumentierung **und** die Module, deren
 * Korrektur er nachweist. Eine Änderung an `settlePermit`, an `close`, an
 * `amendMeasurement` oder an der Klassifikation ist ein **anderer** Test.
 *
 * Der **Preflight** steht bewusst nicht darin: er *berichtet* über den Lauf,
 * er definiert ihn nicht (dieselbe Regel wie im R31, §1.1).
 *
 * @type {readonly string[]}
 */
export const A5_CODE = Object.freeze([
  'scripts/tk14-r31-a5-protocol.mjs',
  'scripts/tk14-r31-a5-offline.mjs',
  'scripts/tk14-r31-a5-live.mjs',
  'scripts/tk14-r31-a5-window.mjs',
  // The correction this test proves — reused, never re-implemented.
  'packages/mco-adapter-omp/src/tk15-benchmark-transport.js',
  'scripts/tk14-egress-budget.mjs',
  'scripts/tk14-r25-consumption.mjs',
]);

/**
 * Der **Digest der Implementierung** — ein Hash über die Bytes von
 * {@link A5_CODE}, in der registrierten Reihenfolge, mit ihren Pfaden.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of A5_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Das **Budget**: vier Providerrequests, davon **zwei** vorsätzlich.
 *
 * | Posten | Requests | Zweck |
 * |---|---:|---|
 * | gemessen | 1 | der Request, dessen Antwort **nach** `close()` gemessen wird |
 * | unbekannt | 1 | der Request, dessen Antwort **nie** ankommt — die konservative Klasse |
 * | Reserve | 2 | **unbenutzt**; ein Lauf, der sie zieht, ist ein anderer Plan |
 *
 * Die Reserve ist keine Erlaubnis: sie ist die Spanne, in der ein Relais oder
 * ein Retry des **Netzwerks** noch Platz hätte, ohne dass der Test sein
 * Budget überschreitet. Wird das Fenster mit zwei Requests nicht beobachtet,
 * lautet das Urteil `INCONCLUSIVE` — **nicht** „Budget erhöhen".
 *
 * @type {Readonly<object>}
 */
export const A5_BUDGET = Object.freeze({
  providerRequests: 4,
  deliberate: 2,
  headroom: 2,
  armRuns: 1,
  repeat: 'never',
  extensionNote:
    'a run which needs a fifth request is a new plan with a new digest and a new human E3 release',
});

/**
 * Die **Rollen** der Requests, vor der Ausführung benannt.
 *
 * @type {readonly Readonly<object>[]}
 */
export const A5_REQUEST_ROLES = Object.freeze([
  Object.freeze({
    role: 'measured-late',
    requests: 1,
    required: true,
    purpose:
      'a real provider answer is withheld until `close()` returned: the disposal meets a request '
      + 'which is dispatched and unanswered, and its measurement must arrive afterwards',
  }),
  Object.freeze({
    role: 'kept-unknown',
    requests: 1,
    required: true,
    purpose:
      'a second real request whose answer never reaches the transport: its permit must stay '
      + '`abandoned-before-response` with `usage: null`, never a figure',
  }),
  Object.freeze({
    role: 'headroom',
    requests: 2,
    required: false,
    purpose: 'unused by design; a run which spends it has left the pre-registered shape',
  }),
]);

/**
 * Die **Ablage**: Ledger, Checkpoints, Ergebnisse und Workspaces sind vier
 * Verzeichnisse, keines im Repository, keines in einem anderen.
 *
 * @param {object} options
 * @param {string} options.root das Studien-Wurzelverzeichnis außerhalb des Repositorys
 * @returns {Readonly<object>}
 */
export function a5Paths({ root }) {
  if (typeof root !== 'string' || root.length === 0) {
    throw new TypeError('MCO_R31_A5_PATH_REQUIRED: the A5 study needs a root outside the repository');
  }
  const base = path.resolve(root);
  return Object.freeze({
    root: base,
    ledger: path.join(base, 'ledger'),
    checkpoints: path.join(base, 'checkpoints'),
    results: path.join(base, 'results'),
    workspaces: path.join(base, 'workspaces'),
  });
}

/**
 * Ob ein Verzeichnis **im** Repository liegt.
 *
 * @param {string} directory
 * @returns {boolean}
 */
export function isInsideRepository(directory) {
  const relative = path.relative(REPO, path.resolve(directory));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Ob `candidate` in `parent` liegt.
 *
 * @param {string} candidate
 * @param {string} parent
 * @returns {boolean}
 */
function isInside(candidate, parent) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Prüft die **Trennung** der Ablagen.
 *
 * Ein Ledger im Checkpoint-Verzeichnis ist kein Ledger, sondern ein Zustand,
 * den der nächste Lauf überschreibt; ein Ergebnis im Ledger macht aus einem
 * Beweis eine Datei, die der Lauf selbst ersetzt.
 *
 * @param {Readonly<object>} paths die Pfade aus {@link a5Paths}
 * @returns {{ ok: boolean, problems: string[] }}
 */
export function checkPathSeparation(paths) {
  const problems = [];
  if (paths === null || typeof paths !== 'object') {
    return { ok: false, problems: ['the A5 paths are missing'] };
  }
  const named = ['ledger', 'checkpoints', 'results', 'workspaces'];
  for (const name of named) {
    const value = paths[name];
    if (typeof value !== 'string' || value.length === 0) {
      problems.push(`the ${name} path is missing`);
      continue;
    }
    if (isInsideRepository(value)) problems.push(`the ${name} path lies inside the repository`);
  }
  for (const left of named) {
    for (const right of named) {
      if (left >= right) continue;
      if (typeof paths[left] !== 'string' || typeof paths[right] !== 'string') continue;
      if (isInside(paths[left], paths[right]) || isInside(paths[right], paths[left])) {
        problems.push(`the ${left} path and the ${right} path overlap`);
      }
    }
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Die **Belegfakten**. Jedes nennt die Beobachtung, aus der es entschieden
 * wird, und ob es für ein `PASS` **erforderlich** ist.
 *
 * @type {readonly Readonly<object>[]}
 */
export const A5_FACTS = Object.freeze([
  Object.freeze({
    id: 'E1-in-flight-at-disposal',
    required: true,
    name: 'a provider request was verifiably in flight at the disposal instant',
    evidence: 'journal: a `dispatch` without an `answer` at or before the disposal instant',
    observation: 'inFlightAtDisposal',
  }),
  Object.freeze({
    id: 'E2-parallel-window',
    required: true,
    name: 'two or more provider requests were in flight at the disposal instant',
    evidence: 'journal: two dispatches without an answer, both live at the disposal instant',
    observation: 'parallelInFlightAtDisposal',
  }),
  Object.freeze({
    id: 'E3-late-answer-measured',
    required: true,
    name: 'an answer which reached the transport after close() returned was measured',
    evidence:
      'journal: a `settle-enter` after `close-return` for a dispatched request whose permit ends '
      + 'with a usage that satisfies `reportedTotalTokens === inputTokens + outputTokens`',
    observation: 'lateAnswerMeasured',
  }),
  Object.freeze({
    id: 'E4-unique-attribution',
    required: true,
    name: 'every dispatched request has exactly one permit, and no permit is left reserved',
    evidence:
      'journal: dispatch set === attempt set === permit set, distinct indices, one dispatch per '
      + 'request body, and no permit with outcome `reserved` in the final read',
    observation: 'attribution',
  }),
  Object.freeze({
    id: 'E5-no-double-billing',
    required: true,
    name: 'no request is billed twice and every usage fits the dialect',
    evidence:
      'per permit `reportedTotalTokens === inputTokens + outputTokens`; no amendment of a permit '
      + 'which already carried a usage',
    observation: 'billing',
  }),
  Object.freeze({
    id: 'E6-no-silent-retry',
    required: true,
    name: 'no request was silently re-sent',
    evidence:
      'no request body is dispatched twice; retry and model fallback are declared disabled in the '
      + 'run; the live run spawns no host and lets no client retry',
    observation: 'retry',
  }),
  Object.freeze({
    id: 'E7-conservative-unknown-usage',
    required: true,
    name: 'an unknown usage stays unknown and is classified, never estimated',
    evidence:
      'every permit without a measurement carries `usage: null` and one of the R25 classes, no '
      + 'token figure, and the consumption reports `unconfirmedTokens: null`',
    observation: 'unknownUsage',
  }),
  Object.freeze({
    id: 'E8-ledger-write-once',
    required: false,
    name: 'a permit which was settled once is not settled a second time',
    evidence: 'journal: at most one lifecycle `settle-exit` per permit index',
    observation: 'ledgerWriteOnce',
  }),
]);

/** Die **Urteile**. Sie werden hier definiert, nicht im Lauf. */
export const A5_VERDICTS = Object.freeze({
  PASS: 'PASS',
  FAIL: 'FAIL',
  INCONCLUSIVE: 'INCONCLUSIVE',
  NOT_READY: 'NOT_READY',
});

/**
 * Die **Regel**, in Worten — und im Code von {@link evaluateA5}.
 *
 * 1. **FAIL** — ein Abrechnungsfakt (E4–E7) ist **verletzt**. Das ist ein
 *    Defekt, unabhängig davon, ob das Fenster beobachtet wurde.
 * 2. **PASS** — E1, E2 und E3 sind **beobachtet** und E4–E7 halten.
 * 3. **INCONCLUSIVE** — kein Defekt, aber E1, E2 oder E3 ist nicht
 *    beobachtet. **Eine zufällig grüne Session ohne beobachtetes
 *    In-flight-Disposal ist kein PASS.**
 * 4. **NOT_READY** — der Lauf kam nicht zustande. Er wird **nicht** wiederholt.
 */
export const A5_VERDICT_RULE =
  'FAIL on any violated accounting fact (E4–E7); PASS only with E1, E2 and E3 observed; otherwise '
  + 'INCONCLUSIVE; NOT_READY when the run could not start. A green session without an observed '
  + 'in-flight disposal is never a PASS.';

/** Die R25-Klassen, die für ein Permit **ohne** Messung zulässig sind. */
const UNKNOWN_CLASSES = Object.freeze([
  'abandoned-after-response',
  'abandoned-before-response',
  'not-dispatched',
]);

/**
 * Die Journalzeilen eines Request-Körpers, in Reihenfolge.
 *
 * @param {object[]} journal
 * @param {string} sha256
 * @returns {object[]}
 */
function linesOf(journal, sha256) {
  return journal.filter((line) => line?.sha256 === sha256);
}

/**
 * Ob ein Request zum Zeitpunkt `at` **dispatcht und unbeantwortet** war.
 *
 * „Beantwortet" heißt: der Transport **hat den Körper gelesen** (`body`),
 * nicht: die Header sind da. Eine Antwort, die im Prozess liegt, aber noch
 * nicht beim Transport ist, zählt als laufend — das ist das Fenster, das der
 * Defekt falsch abrechnete.
 *
 * @param {object[]} journal
 * @param {string} sha256
 * @param {number} at
 * @returns {boolean}
 */
function inFlightAt(journal, sha256, at) {
  let dispatchedAt = null;
  let consumedAt = null;
  for (const line of linesOf(journal, sha256)) {
    if (line.ms > at) break;
    if (line.event === 'dispatch' && dispatchedAt === null) dispatchedAt = line.ms;
    if (line.event === 'body' && consumedAt === null) consumedAt = line.ms;
  }
  return dispatchedAt !== null && consumedAt === null;
}

/**
 * Beurteilt einen A5-Bericht — **eine** Regel für den Offline- und den
 * Live-Lauf.
 *
 * Die Funktion ist **rein**: sie liest den Bericht, sie öffnet keinen Socket
 * und schreibt keine Datei. Damit ist die Urteilsregel offline prüfbar, bevor
 * ein Provider gefragt wird.
 *
 * @param {object} report der Bericht (`mco-r31-a5-report/v1`)
 * @returns {Readonly<object>} das Urteil mit seinen Beobachtungen
 */
export function evaluateA5(report) {
  const journal = Array.isArray(report?.journal) ? report.journal : [];
  const permits = Array.isArray(report?.permits) ? report.permits : [];
  const attempts = Array.isArray(report?.attempts) ? report.attempts : [];
  const amendments = Array.isArray(report?.amendments) ? report.amendments : [];
  const disposalAt = Number.isFinite(report?.disposal?.at) ? report.disposal.at : null;
  const closeReturnAt = Number.isFinite(report?.close?.returnAt) ? report.close.returnAt : null;
  const problems = [];

  // --- E1 / E2: the window, from the journal alone ------------------------
  const dispatches = journal.filter((line) => line?.event === 'dispatch');
  const dispatchedShas = dispatches.map((line) => line.sha256);
  const inFlight = disposalAt === null
    ? []
    : dispatchedShas.filter((sha) => inFlightAt(journal, sha, disposalAt));
  const E1 = { observed: disposalAt !== null && inFlight.length > 0, inFlight, disposalAt };
  const E2 = { observed: inFlight.length >= 2, inFlight, count: inFlight.length };

  // --- E3: an answer after the return was measured ------------------------
  //
  // A usage which fits the dialect is **necessary** and not sufficient. The
  // first A5 live run proved why: its late permit carried
  // `inputTokens: 0, outputTokens: 0, reportedTotalTokens: 0`, which
  // `reportedTotalTokens === inputTokens + outputTokens` accepts — and the
  // verdict therefore called a run with no measurement a `PASS`. A request
  // that left the machine carried a prompt, so its total cannot be zero. A
  // zero is a placeholder of the route, not a measurement of the request, and
  // it is recorded as such rather than counted.
  const lateSettles = closeReturnAt === null
    ? []
    : journal.filter((line) => line?.event === 'settle-enter'
      && line.ms > closeReturnAt
      && typeof line.sha256 === 'string');
  const measuredLate = [];
  const zeroLate = [];
  for (const line of lateSettles) {
    const permit = permits.find((entry) => entry.index === line.index);
    if (permit === undefined || permit.usage === null || permit.usage === undefined) continue;
    const { inputTokens, outputTokens, reportedTotalTokens } = permit.usage;
    if (Number.isSafeInteger(inputTokens) && Number.isSafeInteger(outputTokens)
      && Number.isSafeInteger(reportedTotalTokens)
      && reportedTotalTokens === inputTokens + outputTokens) {
      if (reportedTotalTokens > 0) {
        measuredLate.push({ sha256: line.sha256, index: permit.index, at: line.ms });
      } else {
        zeroLate.push({ sha256: line.sha256, index: permit.index, at: line.ms });
      }
    }
  }
  const E3 = {
    observed: measuredLate.length > 0,
    closeReturnAt,
    measuredLate,
    // A late answer which reported **zero** for a request which was on the
    // wire is named, not silently accepted and not silently dropped.
    zeroLate,
    settleEntriesAfterReturn: lateSettles.map((line) => [line.index, line.ms]),
  };

  // --- E4: unique attribution --------------------------------------------
  const permitIndices = permits.map((permit) => permit.index);
  const distinctPermits = new Set(permitIndices);
  const duplicatePermits = permitIndices.filter((index, at) => permitIndices.indexOf(index) !== at);
  const dispatchesPerSha = new Map();
  for (const line of dispatches) {
    dispatchesPerSha.set(line.sha256, (dispatchesPerSha.get(line.sha256) ?? 0) + 1);
  }
  const attemptShas = [...new Set(attempts.map((attempt) => attempt.sha256))];
  const reservedAtRead = permits.filter((permit) => permit.outcome === 'reserved')
    .map((permit) => permit.index);
  const multiDispatch = [...dispatchesPerSha.entries()].filter(([, count]) => count > 1)
    .map(([sha]) => sha);
  const undispatchedAttempts = attemptShas.filter((sha) => !dispatchesPerSha.has(sha));
  const unattributedDispatches = [...new Set(dispatchedShas)]
    .filter((sha) => !attemptShas.includes(sha));
  const E4 = {
    observed: distinctPermits.size === attemptShas.length
      && new Set(dispatchedShas).size === attemptShas.length
      && duplicatePermits.length === 0
      && multiDispatch.length === 0
      && undispatchedAttempts.length === 0
      && unattributedDispatches.length === 0
      && reservedAtRead.length === 0,
    permits: distinctPermits.size,
    attempts: attemptShas.length,
    dispatched: new Set(dispatchedShas).size,
    duplicatePermits,
    multiDispatch,
    undispatchedAttempts,
    unattributedDispatches,
    reservedAtRead,
  };
  if (E4.observed !== true) {
    problems.push('E4: dispatch journal, attempts and permits do not agree one to one');
  }

  // --- E5: no double billing ---------------------------------------------
  const badUsage = permits.filter((permit) => {
    if (permit.usage === undefined || permit.usage === null) return false;
    const { inputTokens, outputTokens, reportedTotalTokens } = permit.usage;
    return !(Number.isSafeInteger(inputTokens) && Number.isSafeInteger(outputTokens)
      && Number.isSafeInteger(reportedTotalTokens)
      && reportedTotalTokens === inputTokens + outputTokens);
  });
  const doubleUsage = amendments.filter((entry) => entry.hadUsage === true);
  const E5 = {
    observed: badUsage.length === 0 && doubleUsage.length === 0,
    badUsage: badUsage.map((permit) => permit.index),
    doubleUsage: doubleUsage.map((entry) => entry.index),
    confirmedTokens: permits.reduce((sum, permit) => sum + (permit.usage?.reportedTotalTokens ?? 0), 0),
  };
  if (E5.observed !== true) problems.push('E5: a usage violates the dialect or a permit was billed twice');

  // --- E6: no silent retry ------------------------------------------------
  const retry = report?.run?.retry ?? null;
  const E6 = {
    observed: retry?.enabled === false
      && retry?.maxRetries === 0
      && retry?.modelFallback === false
      && multiDispatch.length === 0,
    retry,
    reDispatched: multiDispatch,
  };
  if (E6.observed !== true) problems.push('E6: a request body was dispatched twice or retry was not disabled');

  // --- E7: conservative unknown usage ------------------------------------
  const unknown = permits.filter((permit) => permit.usage === null || permit.usage === undefined);
  const guessed = unknown.filter((permit) => permit.tokens !== undefined && permit.tokens !== null);
  const unclassified = unknown.filter((permit) => UNKNOWN_CLASSES.includes(permit.class) !== true);
  const consumption = report?.consumption ?? null;
  const E7 = {
    observed: guessed.length === 0
      && unclassified.length === 0
      && (consumption === null || consumption.unconfirmedTokens === null),
    guessed: guessed.map((permit) => permit.index),
    unclassified: unclassified.map((permit) => permit.index),
    confirmed: permits.length - unknown.length,
    unknown: unknown.length,
    unconfirmedTokens: consumption?.unconfirmedTokens ?? null,
  };
  if (E7.observed !== true) {
    problems.push('E7: an unknown usage was estimated or left outside the R25 classes');
  }

  // --- E8: the ledger writes a lifecycle once (informational) -------------
  const lifecycleWrites = new Map();
  for (const line of journal) {
    if (line?.event !== 'settle-exit' || line.change !== 'lifecycle') continue;
    lifecycleWrites.set(line.index, (lifecycleWrites.get(line.index) ?? 0) + 1);
  }
  const E8 = {
    observed: [...lifecycleWrites.values()].every((count) => count <= 1),
    writes: [...lifecycleWrites.entries()],
  };

  const facts = { E1, E2, E3, E4, E5, E6, E7, E8 };
  const accounting = E4.observed && E5.observed && E6.observed && E7.observed;
  const windowObserved = E1.observed && E2.observed && E3.observed;
  const verdict = accounting !== true
    ? A5_VERDICTS.FAIL
    : (windowObserved === true ? A5_VERDICTS.PASS : A5_VERDICTS.INCONCLUSIVE);

  const reasons = [];
  if (accounting !== true) reasons.push(...problems);
  if (windowObserved !== true) {
    if (E1.observed !== true) reasons.push('no provider request was verifiably in flight at the disposal instant');
    if (E2.observed !== true) reasons.push(`only ${E2.count} request(s) were in flight at the disposal instant`);
    if (E3.observed !== true) reasons.push('no answer which arrived after close() returned was measured');
  }

  return Object.freeze({
    schema: 'mco-r31-a5-verdict/v1',
    verdict,
    windowObserved,
    accounting,
    facts,
    problems,
    reasons,
    rule: A5_VERDICT_RULE,
  });
}

/**
 * Das **kanonische** Objekt, dessen Digest die Identität dieses Mikrotests ist.
 *
 * Die **Urteilsregel**, das Budget und jede Rolle stehen darin: ein anderer
 * PASS-Begriff ist ein anderer Test.
 *
 * @returns {Readonly<object>}
 */
export function canonicalPlan() {
  return Object.freeze({
    version: A5_PROTOCOL_VERSION,
    implementationDigest: implementationDigest(),
    reference: A5_REFERENCE,
    arm: A5_ARM,
    budget: A5_BUDGET,
    roles: A5_REQUEST_ROLES.map((role) => [role.role, role.requests, role.required, role.purpose]),
    facts: A5_FACTS.map((fact) => [fact.id, fact.name, fact.evidence, fact.required]),
    journal: [
      'reserve', 'dispatch', 'headers', 'body', 'settle-enter', 'settle-exit',
      'close-enter', 'close-return',
    ],
    inFlightDefinition: 'a `dispatch` without a `body`: the request is on the wire and its '
      + 'answer has not been handed to the transport',
    verdictRule: A5_VERDICT_RULE,
    verdicts: A5_VERDICTS,
    unknownUsage: 'an absent usage is `null`, is one of the R25 classes, and is never estimated',
    repeat: 'never',
    releaseTrustBasis: null,
  });
}

/**
 * Der **Digest** dieses Mikrotests.
 *
 * @returns {string}
 */
export function planDigest() {
  return createHash('sha256').update(JSON.stringify(canonicalPlan()), 'utf8').digest('hex');
}

/**
 * Prüft die **eingefrorene Referenz** — die Konstanten gegen den geladenen R31.
 *
 * @returns {{ ok: boolean, planDigest: string, implementationDigest: string, problems: string[] }}
 */
export function checkReference() {
  const problems = [];
  const plan = r31PlanDigest();
  const implementation = r31ImplementationDigest();
  if (plan !== A5_REFERENCE.planDigest) {
    problems.push(`the R31 plan digest is ${plan}, not ${A5_REFERENCE.planDigest}`);
  }
  if (implementation !== A5_REFERENCE.implementationDigest) {
    problems.push(`the R31 implementation digest is ${implementation}, not ${A5_REFERENCE.implementationDigest}`);
  }
  return { ok: problems.length === 0, planDigest: plan, implementationDigest: implementation, problems };
}

/**
 * Prüft die **Konsistenz des Budgets**.
 *
 * Die Rollen müssen sich zum Maximum addieren, das Maximum darf vier nicht
 * überschreiten, und der vorsätzliche Teil muss zwei sein — ein Fenster aus
 * einem Request ist kein **paralleles** Fenster.
 *
 * @param {Readonly<object>} budget
 * @returns {{ ok: boolean, problems: string[], maxRequests: number }}
 */
export function checkBudgetConsistency(budget = A5_BUDGET) {
  const problems = [];
  const sum = A5_REQUEST_ROLES.reduce((total, role) => total + role.requests, 0);
  if (sum !== budget.providerRequests) {
    problems.push(`the roles add up to ${sum} requests, the budget names ${budget.providerRequests}`);
  }
  if (budget.providerRequests > 4) problems.push('the A5 micro-test may not exceed four provider requests');
  if (budget.deliberate + budget.headroom !== budget.providerRequests) {
    problems.push('the budget parts do not add up to the maximum');
  }
  if (budget.deliberate !== 2) problems.push('a parallel window needs exactly two deliberate requests');
  if (budget.repeat !== 'never') problems.push('the A5 micro-test may never repeat a request');
  return { ok: problems.length === 0, problems, maxRequests: budget.providerRequests };
}
