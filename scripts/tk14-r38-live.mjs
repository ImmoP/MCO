#!/usr/bin/env node
/**
 * TK-14/R38 — der **Live-Lauf mit kontrolliertem Shutdown**, versioniert
 * neben R36 und R37.
 *
 * ## Was R38 repariert
 *
 * Der freigegebene R37-Lauf vom 20.11.2026 endete mit Node-Exitcode `13`
 * (`unsettled top-level await`). Die Ursache ist ein **Modulzyklus mit
 * Top-Level-`await`**:
 *
 * ```
 * tk14-r37-live.mjs      ── static ──▶ nichts
 * tk14-r37-rehearsal.mjs ── static ──▶ tk14-r37-live.mjs      (Bindings)
 * tk14-r37-live.mjs      ── dynamic ─▶ tk14-r37-rehearsal.mjs (fixtureText)
 * ```
 *
 * Sobald `tk14-r37-live.mjs` als **Einstieg** läuft, liegt der Live-Runner
 * auf dem Auswertungsstapel; sein `await import('./tk14-r37-rehearsal.mjs')`
 * wartet auf ein Modul, das seinerseits auf den Abschluss des Live-Runners
 * wartet. Kein Fehler, keine Ausnahme — nur ein leerer Event-Loop. Node
 * meldet `13`. Das Belegverzeichnis des Laufs (`%TEMP%\mco-r37-live-3Vscot`)
 * enthält folgerichtig **nur leere Verzeichnisse**: nichts wurde gestartet.
 *
 * R38 entfernt den Zyklus an der Wurzel und macht ihn danach **prüfbar**:
 *
 * 1. `scripts/tk14-r38-fixture.mjs` ist ein **Blattmodul** ohne
 *    Repository-Importe. Beide Seiten dürfen es statisch importieren.
 * 2. `startRelay().close()` ist **begrenzt**: es nimmt keine neuen
 *    Verbindungen an, bricht laufende Upstream-Requests über einen
 *    `AbortController` ab und zerstört nach Ablauf der Frist alle
 *    verbliebenen Sockets. Es kann nicht mehr unbegrenzt warten.
 * 3. Ein Kind-Timeout **tötet den Prozessbaum** und wird klassifiziert; er
 *    löst keinen zweiten Request aus.
 * 4. Ein dauerhaftes Journal existiert **vor** dem Start und überlebt einen
 *    fehlgeschlagenen Cleanup — es liegt außerhalb des flüchtigen
 *    Arbeitsbereichs.
 *
 * ## Was R38 nicht tut
 *
 * - Es ändert **keine** R36- oder R37-Datei. Deren Digests sind Bindungen.
 * - Es sendet keinen Providerrequest. Der Offline-Pfad ist Loopback.
 * - Es erfindet **keine** Freigabe. Die R37-Freigabe ist verbraucht; R38
 *   hat **keinen** gepinnten Token und verweigert einen Live-Start, bis ein
 *   neuer E3-Token in einer eigenen Prüfung gepinnt wird.
 * - Es gibt unbekannte Usage **nie** als `null` aus: `usageKnown: false`
 *   und `usageClassification: 'UNKNOWN'` sind die ehrlichen Felder.
 *
 * ## Erweiterung
 *
 * R38 benutzt die **byte-eingefrorene** R37-Erweiterung
 * (`fixtures/tk14-r37-live-extension.ts`, SHA-256 `84162734…cfdb`) als
 * Host-Seite. Eine Kopie wäre ein zweiter Kompressionspfad und damit ein
 * zweiter Fehlerort; der Digest ist stattdessen gepinnt und wird geprüft.
 * Die Variablennamen `MCO_R37_*` sind ein Internum dieser eingefrorenen
 * Fixture und werden von R38 gesetzt, nicht geändert.
 *
 * ## Das Relais
 *
 * Der Permit wird **vor** dem Socket genommen. Deshalb zählt jeder Versuch:
 * HTTP 429, Transportfehler und ein abgebrochener Request. `seen.length` ist
 * die Zahl der Sockets, die dieser Prozess geöffnet hat — keine Schätzung.
 * Ein Abbruch erzeugt **keinen** neuen Socket.
 *
 * Usage:
 *   node scripts/tk14-r38-live.mjs --omp <abs>/omp.exe
 *     → verdict NOT_RUN, providerRequests 0, Journal geschrieben
 *
 *   node scripts/tk14-r38-live.mjs --release-status
 *     → die Bindung, ohne Lauf und ohne Socket
 *
 *   node scripts/tk14-r38-live.mjs --omp <abs>/omp.exe \
 *     --release-file <pfad> --acknowledge-cost
 *     → der Live-Lauf gegen die gepinnte Route
 *
 *   node scripts/tk14-r38-live.mjs --omp <abs>/omp.exe \
 *     --release-file <pfad> --acknowledge-cost \
 *     --loopback-upstream http://127.0.0.1:<port>/v1
 *     → derselbe Einstiegspunkt **offline**; nur unter der Testautorität
 * @module scripts/tk14-r38-live
 */

import { createHash } from 'node:crypto';
import http, { createServer } from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import { sameBetaDirectory } from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { qualifiedRuntimeFor } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { permitsOnDisk } from './tk14-r31-a5-window.mjs';
import { fingerprintDirectory } from './tk14-r35-local-beta-native.mjs';
import {
  R36_KEY_VARIABLE,
  bindingOverlay,
  checkModelIdentity,
  observeModelIdentity,
  providerOf,
  readRouteConfiguration,
  wireModelOf,
} from './tk14-r36-model-identity.mjs';
import {
  R38_AUTHORITIES,
  authorizesLiveRun,
  authorizesOfflineRun,
  readReleasePin,
  releaseStatus,
} from './tk14-r38-release.mjs';
import { R38_TASK, fixtureText } from './tk14-r38-fixture.mjs';
import { createRunJournal } from './tk14-r38-journal.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const EXTENSION = path.resolve(REPO, 'fixtures/tk14-r37-live-extension.ts');
const RESTORE_TOOL = 'mco_restore_original';

/**
 * Die Freigabebindung, **synchron** gelesen.
 *
 * Synchron, weil die Bindung beim Import feststehen muss. Ein `await` hier
 * wäre Top-Level-Code mit Wartecharakter — genau die Form, die R37 in den
 * Exitcode 13 geführt hat. `readFileSync` blockiert für eine Datei von
 * wenigen hundert Byte; das ist der Preis für eine Bindung, die vor dem
 * ersten Byte gilt.
 */
const RELEASE = readReleasePin({ repo: REPO });

/** Die Schema-Kennung des R38-Berichts. */
export const R38_LIVE_SCHEMA = 'mco-r38-live/v1';

/** Die Version, an die Bericht und Journal gebunden sind. */
export const R38_VERSION = 'R38';

/**
 * Der **R37-Digest**, den R38 unverändert vorfinden muss.
 *
 * R38 verändert keine R37-Datei; dieser Wert ist die Messung dafür. Er ist
 * zugleich der Digest, unter dem die R37-Freigabe verbraucht wurde.
 */
export const R37_IMPLEMENTATION_DIGEST = '8bb3f4782b3c0e847ed49eda502ab3d60f39f1943ad70b98cf6843810c2c2a85';

/** Der eingefrorene R36-Implementierungsdigest. */
export const R36_FROZEN_IMPLEMENTATION = '7e4dfe3ed865abec66559a0681fa3ffad3156e530025168116f18b5aef1437d5';

/** Der SHA-256 der eingefrorenen R37-Erweiterung. */
export const R37_FIXTURE_SHA256 = '84162734090ac9269f3ea282f162eea409d7ec811055916d092951b7ba57cfdb';

/**
 * Der **R38-v2-Freigabepin**, gelesen aus dem Freigabeartefakt.
 *
 * R37 trug den Pin als Konstante. R38 trennt Regel und Wert: der Pin ist
 * **Daten** (`artifacts/tk14-r38/release-pin.v2.json`), die Annahme ändert
 * den Implementierungsdigest **nicht**. Damit bleibt der geprüfte Code der
 * geprüfte Code, auch nachdem eine Freigabe adoptiert wurde.
 *
 * Der Auslieferungszustand ist `null`: kein Pin, keine Autorität. Die
 * R38-v1-Freigabe (`9c2b5c0a…4dc`) ist verbraucht und wird **nicht** geerbt;
 * sie bleibt als abgeschlossener Vorgänger sichtbar.
 *
 * @type {string|null}
 */
export const R38_TOKEN_SHA256 = RELEASE.pin.tokenSha256;

/**
 * Die **Autorität** der Freigabe. Nur `e3-human` erlaubt einen Live-Lauf.
 *
 * @type {string}
 */
export const R38_RELEASE_AUTHORITY = RELEASE.pin.authority;

/** Die Route. Unverändert gegenüber R36/R37 — R38 ist kein neuer Benchmark. */
export const R38_ROUTE = Object.freeze({
  model: 'manifest/minimax/MiniMax-M3-subscription',
  provider: 'manifest',
  wireModelId: 'minimax/MiniMax-M3-subscription',
  modelId: 'minimax/MiniMax-M3-subscription',
  endpoint: 'http://100.64.0.10:2100/v1',
  accessModel: 'flat_rate',
  reasoning: true,
});

/** Das Budget. Vier Requests, keine Wiederholung, kein Modellwechsel. */
export const R38_LIVE_BUDGET = Object.freeze({
  providerRequests: 4,
  deliberate: 3,
  headroom: 1,
  repeat: 'never',
  dispatchedCountsOnError: true,
  automaticRetries: false,
  modelFallback: false,
});

/**
 * Die **Fristen** des Shutdowns. Sie sind Konstanten, damit „begrenzt" eine
 * Zahl hat und nicht eine Absicht. Jede ist pro Lauf überschreibbar — ein
 * Test braucht Millisekunden, ein Lauf Sekunden.
 *
 * @type {Readonly<object>}
 */
export const R38_TIMING = Object.freeze({
  /** Wie lange `close()` auf Drain wartet, bevor es Sockets zerstört. */
  relayCloseMs: 2_000,
  /** Wie lange ein einzelner Upstream-Request laufen darf. */
  forwardMs: 120_000,
  /** Wie lange nach `SIGTERM` gewartet wird, bevor `SIGKILL` folgt. */
  childKillGraceMs: 2_000,
  /** Die Wachhundfrist des Kindprozesses im Live-Lauf. */
  childMs: 300_000,
  /** Das Poll-Intervall des Drain-Wächters. */
  pollMs: 10,
});

/** Die Ablehnungs- und Klassifikationscodes. */
export const R38_LIVE_CODES = Object.freeze({
  NO_RELEASE_PIN: 'MCO_R38_LIVE_NO_RELEASE_PIN',
  NO_ACKNOWLEDGEMENT: 'MCO_R38_LIVE_COST_NOT_ACKNOWLEDGED',
  NO_RUNTIME: 'MCO_R38_LIVE_RUNTIME_MISSING',
  RUNTIME_NOT_QUALIFIED: 'MCO_R38_LIVE_RUNTIME_NOT_QUALIFIED',
  NO_KEY: 'MCO_R38_LIVE_NO_KEY',
  NO_JOURNAL: 'MCO_R38_LIVE_NO_JOURNAL',
  HISTORY_DRIFT: 'MCO_R38_LIVE_HISTORY_DRIFT',
  ROUTE_UNPINNED: 'MCO_R38_LIVE_ROUTE_UNPINNED',
  RELEASE_SPENT: 'MCO_R38_LIVE_RELEASE_SPENT',
  RELAY_SHUTDOWN_FORCED: 'MCO_R38_LIVE_RELAY_SHUTDOWN_FORCED',
  RELAY_SHUTDOWN_INCOMPLETE: 'MCO_R38_LIVE_RELAY_SHUTDOWN_INCOMPLETE',
  CHILD_TIMEOUT: 'MCO_R38_LIVE_CHILD_TIMEOUT',
  CHILD_SPAWN_FAILED: 'MCO_R38_LIVE_CHILD_SPAWN_FAILED',
  HTTP_429: 'MCO_R38_LIVE_HTTP_429',
  USAGE_UNKNOWN: 'MCO_R38_LIVE_USAGE_UNKNOWN',
});

/**
 * Die Dateien, deren Bytes die **R38-Identität** ausmachen.
 *
 * R37 erscheint hier **nicht**: es ist Historie, und Historie wird geprüft,
 * nicht mitgeschrieben.
 */
export const R38_CODE = Object.freeze([
  'scripts/tk14-r38-adopt-release.mjs',
  'scripts/tk14-r38-fixture.mjs',
  'scripts/tk14-r38-journal.mjs',
  'scripts/tk14-r38-live.mjs',
  'scripts/tk14-r38-release.mjs',
  'test/tk14-r38-lifecycle.test.mjs',
  'test/tk14-r38-release.test.mjs',
]);

/**
 * Die Bytes, die R38 **benutzt** und deshalb pinnt, ohne sie zu besitzen.
 *
 * @type {ReadonlyArray<{ path: string, sha256: string }>}
 */
export const R38_DEPENDENCIES = Object.freeze([
  { path: 'fixtures/tk14-r37-live-extension.ts', sha256: R37_FIXTURE_SHA256 },
  { path: 'scripts/tk14-r37-live.mjs', sha256: null },
  { path: 'scripts/tk14-r37-rehearsal.mjs', sha256: null },
  { path: 'scripts/tk14-r36-model-identity.mjs', sha256: null },
  { path: 'scripts/tk14-egress-budget.mjs', sha256: null },
  { path: 'scripts/tk14-r22-isolation.mjs', sha256: null },
  { path: 'scripts/tk14-r31-a5-window.mjs', sha256: null },
  { path: 'scripts/tk14-r35-local-beta-native.mjs', sha256: null },
  { path: 'packages/mco-adapter-omp/src/tk15-benchmark-transport.js', sha256: null },
  { path: 'packages/mco-adapter-omp/src/tk14-local-beta-entry.js', sha256: null },
  { path: 'packages/mco-adapter-omp/src/tk12-durable-store.js', sha256: null },
  { path: 'packages/mco-adapter-omp/src/tk14-runtime-pin.js', sha256: null },
  { path: 'packages/mco-adapter-omp/src/tk12-local-beta-authority.js', sha256: null },
  { path: 'packages/mco-core/src/index.js', sha256: null },
  { path: 'packages/mco-config/src/index.js', sha256: null },
]);

/** Das dauerhafte Journalverzeichnis. Außerhalb jedes `%TEMP%`-Bereichs. */
export const R38_JOURNAL_DIR = path.join(REPO, '.runtime', 'r38', 'journals');

/** Das Verbrauchsverzeichnis der R38-Freigaben. Getrennt von dem der R37. */
const RELEASE_LEDGER_DIR = path.join(REPO, '.runtime', 'r38', 'live-runs');

/** Der SHA-256 eines Textes. */
export function sha256Of(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Der **R38-Digest**: SHA-256 über Pfad und Bytes jeder Datei in
 * {@link R38_CODE}, in der registrierten Reihenfolge.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R38_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    const file = path.resolve(REPO, relative);
    hash.update(existsSync(file) ? readFileSync(file) : Buffer.alloc(0));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Der Digest einer **einzelnen** Datei, wie R38 sie vorfindet.
 *
 * @param {string} relative
 * @returns {string|null}
 */
export function fileDigest(relative) {
  const file = path.resolve(REPO, relative);
  if (!existsSync(file)) return null;
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

/**
 * Die Bytes der R37-Dateien, aus denen R37 seinen Digest rechnet.
 *
 * R38 **importiert R37 nicht** — ein Import würde den Zyklus wieder
 * aufbauen. Es liest die Bytes und rechnet denselben Digest nach.
 *
 * @returns {string}
 */
export function r37ImplementationDigest() {
  const files = [
    'fixtures/tk14-r37-live-extension.ts',
    'scripts/tk14-r37-live.mjs',
    'scripts/tk14-r37-rehearsal.mjs',
    'scripts/tk14-r37-readiness.mjs',
    'test/tk14-r37-live.test.mjs',
  ];
  const hash = createHash('sha256');
  for (const relative of files) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Prüft, ob die **Historie** unverändert ist: R37-Bytes, R36-Bytes und die
 * eingefrorene R37-Erweiterung, die R38 als Host-Seite benutzt.
 *
 * Drei Messungen, weil R38 drei Dinge behauptet: „R37 ist unangetastet",
 * „R36 ist unangetastet" und „der benutzte Host-Pfad ist der eingefrorene".
 *
 * @returns {{ ok: boolean, code: string|null, detail: object }}
 */
export function verifyHistory() {
  const r37 = r37ImplementationDigest();
  if (r37 !== R37_IMPLEMENTATION_DIGEST) {
    return {
      ok: false,
      code: R38_LIVE_CODES.HISTORY_DRIFT,
      detail: { expected: R37_IMPLEMENTATION_DIGEST, observed: r37, source: 'r37-code' },
    };
  }
  const fixture = fileDigest('fixtures/tk14-r37-live-extension.ts');
  if (fixture !== R37_FIXTURE_SHA256) {
    return {
      ok: false,
      code: R38_LIVE_CODES.HISTORY_DRIFT,
      detail: { expected: R37_FIXTURE_SHA256, observed: fixture, source: 'r37-fixture' },
    };
  }
  const r36 = r36ImplementationDigest();
  if (r36 !== R36_FROZEN_IMPLEMENTATION) {
    return {
      ok: false,
      code: R38_LIVE_CODES.HISTORY_DRIFT,
      detail: { expected: R36_FROZEN_IMPLEMENTATION, observed: r36, source: 'r36-code' },
    };
  }
  return {
    ok: true,
    code: null,
    detail: { r37, r36, fixture },
  };
}

/**
 * Der R36-Digest, aus den Bytes des Repositories gerechnet.
 *
 * @returns {string}
 */
export function r36ImplementationDigest() {
  const files = [
    'scripts/tk14-r36-model-identity.mjs',
    'scripts/tk14-r36-tool-calling.mjs',
    'scripts/tk14-r36-live.mjs',
    'scripts/tk14-r36-rehearsal.mjs',
    'scripts/tk14-r36-readiness.mjs',
    'fixtures/tk14-r36-live-extension.ts',
    'test/tk14-r36-tool-calling.test.mjs',
  ];
  const hash = createHash('sha256');
  for (const relative of files) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Prüft den Host: Version **und** Digest, gegen denselben Eintrag der
 * Registry.
 *
 * Der Kindprozess von `--version` hat **keine** Frist in R37. Hier hat er
 * eine: ein Host, der auf `--version` nicht antwortet, ist ein Host, dessen
 * Lauf man nicht startet.
 *
 * @param {string} ompExe
 * @param {object} [options]
 * @param {number} [options.timeoutMs]
 * @returns {Promise<{ ok: boolean, code: string|null, detail: object }>}
 */
export async function verifyRuntime(ompExe, { timeoutMs = 30_000 } = {}) {
  if (typeof ompExe !== 'string' || !existsSync(ompExe)) {
    return { ok: false, code: R38_LIVE_CODES.NO_RUNTIME, detail: { ompExe } };
  }
  const sha256 = createHash('sha256').update(readFileSync(ompExe)).digest('hex');
  const version = await new Promise((resolve) => {
    const child = spawn(ompExe, ['--version'], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'],
    });
    let out = '';
    const timer = setTimeout(() => { killTree(child); resolve(null); }, timeoutMs);
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8').slice(0, 2048); });
    child.on('error', () => { clearTimeout(timer); resolve(null); });
    child.on('close', () => { clearTimeout(timer); resolve(out.trim()); });
  });
  const reported = typeof version === 'string' ? version.replace(/^.*\//, '').trim() : null;
  const qualified = qualifiedRuntimeFor({ version: reported, sha256 });
  if (qualified.runtime === null) {
    return {
      ok: false,
      code: R38_LIVE_CODES.RUNTIME_NOT_QUALIFIED,
      detail: { reported, sha256, reason: qualified.code },
    };
  }
  return {
    ok: true,
    code: null,
    detail: { version: qualified.runtime.version, sha256, label: qualified.runtime.label },
  };
}

/**
 * Der Bericht eines Laufs, der **nicht** gestartet ist.
 *
 * `providerRequests: 0` ist keine Schätzung: es ist die Zahl der Sockets,
 * die dieser Prozess geöffnet hat. Und die Aussage hängt am Journal, nicht
 * am Bericht — der Bericht kann verloren gehen, das Journal nicht.
 *
 * @param {object[]} problems
 * @param {object} [extra]
 * @returns {object}
 */
export function notRunning(problems, extra = {}) {
  return {
    schema: R38_LIVE_SCHEMA,
    version: R38_VERSION,
    at: new Date().toISOString(),
    started: false,
    providerRequests: 0,
    refusedBeforeDispatch: problems.map((problem) => problem.code),
    budget: R38_LIVE_BUDGET,
    route: {
      requestedModel: R38_ROUTE.model,
      provider: R38_ROUTE.provider,
      wireModelId: R38_ROUTE.wireModelId,
      endpoint: R38_ROUTE.endpoint,
      releasePin: R38_TOKEN_SHA256,
    },
    task: R38_TASK.id,
    problems: problems.map((problem) => ({ code: problem.code, note: problem.note })),
    verdict: 'NOT_RUN',
    failureCode: problems.length > 0 ? problems[0].code : null,
    ...extra,
  };
}

/**
 * Die Vorbedingungen. Jede ist ein „nein", und keine öffnet einen Socket.
 *
 * @param {object} options
 * @returns {{ ok: boolean, problems: object[] }}
 */
export function checkLivePreconditions({
  ompExe, release, acknowledged, model = R38_ROUTE.model, endpoint = R38_ROUTE.endpoint,
  keyInEnvironment = false, releasePin = R38_TOKEN_SHA256,
  authority = R38_RELEASE_AUTHORITY, offline = false,
} = {}) {
  const problems = [];
  // **Die Autorität zuerst.** Ein Digest allein ist keine Freigabe: ein
  // Testartefakt trägt ebenfalls einen Digest. Nur `e3-human` erlaubt einen
  // **Live**-Lauf; `offline` erlaubt ausschließlich die Testautorität und
  // ausschließlich gegen Loopback. Beide Zweige sind getrennt, damit keine
  // der beiden Rollen in die andere rutschen kann.
  const authorityOk = offline === true
    ? authorizesOfflineRun(authority) === true
    : authorizesLiveRun(authority) === true;
  if (authorityOk !== true) {
    problems.push({
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: offline === true
        ? `the release authority is ${String(authority)}, not test-authority; the offline `
          + 'path exists only under an explicit test authority'
        : `the release authority is ${String(authority)}, not e3-human; only a human `
          + 'E3 approval authorizes a live run',
    });
  } else if (typeof releasePin !== 'string' || !/^[0-9a-f]{64}$/.test(releasePin)) {
    problems.push({
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: 'no R38 release token is pinned; the R37 release is spent and is not inherited',
    });
  } else if (typeof release !== 'string' || sha256Of(release) !== releasePin) {
    problems.push({
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: `no release matches the pinned digest ${releasePin.slice(0, 16)}…`,
    });
  }
  if (acknowledged !== true) {
    problems.push({
      code: R38_LIVE_CODES.NO_ACKNOWLEDGEMENT,
      note: 'the operator did not acknowledge the cost (`--acknowledge-cost`)',
    });
  }
  if (typeof ompExe !== 'string' || path.basename(ompExe).toLowerCase() !== 'omp.exe') {
    problems.push({ code: R38_LIVE_CODES.NO_RUNTIME, note: 'the pinned omp.exe is required' });
  }
  if (R38_LIVE_BUDGET.deliberate + R38_LIVE_BUDGET.headroom
      !== R38_LIVE_BUDGET.providerRequests) {
    problems.push({
      code: 'MCO_R38_LIVE_BUDGET_INCONSISTENT',
      note: 'the budget parts do not add up',
    });
  }
  if (keyInEnvironment !== true) {
    problems.push({
      code: R38_LIVE_CODES.NO_KEY,
      note: `${R36_KEY_VARIABLE} is not in the environment of this process`,
    });
  }
  if (providerOf(model) !== R38_ROUTE.provider || wireModelOf(model) !== R38_ROUTE.wireModelId) {
    problems.push({
      code: R38_LIVE_CODES.ROUTE_UNPINNED,
      note: `${String(model)} is not ${R38_ROUTE.model}`,
    });
  }
  if (endpoint !== R38_ROUTE.endpoint) {
    problems.push({
      code: R38_LIVE_CODES.ROUTE_UNPINNED,
      note: `${String(endpoint)} is not ${R38_ROUTE.endpoint}`,
    });
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Wartet auf ein Prädikat — **begrenzt**.
 *
 * Kein `setInterval` ohne Ende, kein `await server.close()` ohne Frist: der
 * Timer ist die Grenze, und die Rückgabe nennt, ob sie erreicht wurde.
 *
 * @param {() => boolean} predicate
 * @param {number} timeoutMs
 * @param {number} [pollMs]
 * @returns {Promise<{ drained: boolean, waitedMs: number }>}
 */
function waitUntil(predicate, timeoutMs, pollMs = R38_TIMING.pollMs) {
  const started = Date.now();
  return new Promise((resolve) => {
    const tick = () => {
      if (predicate()) {
        resolve({ drained: true, waitedMs: Date.now() - started });
        return;
      }
      const waited = Date.now() - started;
      if (waited >= timeoutMs) {
        resolve({ drained: false, waitedMs: waited });
        return;
      }
      const timer = setTimeout(tick, Math.min(pollMs, Math.max(1, timeoutMs - waited)));
      timer.unref?.();
    };
    tick();
  });
}

/**
 * Beendet einen Prozessbaum.
 *
 * Ein `child.kill()` erreicht unter Windows nur den direkten Kindprozess;
 * ein Enkel (der `bash`-Werkzeugaufruf des Hosts) überlebte R37 und hielte
 * das Relais offen. `taskkill /T` beendet den Baum. Auf POSIX läuft das Kind
 * in einer eigenen Gruppe, damit `-pid` die Gruppe erreicht.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @param {NodeJS.Signals} [signal]
 * @returns {void}
 */
function killTree(child, signal = 'SIGKILL') {
  if (child === null || child === undefined || child.pid === undefined) return;
  if (process.platform === 'win32') {
    // `/T` = Baum, `/F` = erzwungen. Der Prozess ist bereits tot? Dann ist
    // der Exit-Code von `taskkill` ohne Belang.
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true, stdio: 'ignore',
      }).on('error', () => undefined);
    } catch {
      child.kill(signal);
    }
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    try {
      child.kill(signal);
    } catch {
      // Der Prozess ist schon fort.
    }
  }
}

/**
 * **Eine** Weiterleitung, mit genau einem Socket.
 *
 * Warum nicht `fetch`: Undici legt beim Abbruch einen **Ersatzsocket** an
 * (gemessen: eine Weiterleitung, zwei Verbindungen am Upstream). Genau das
 * verbietet der Auftrag — ein Abbruch darf keinen Request erzeugen. Ein
 * `http.request` mit `agent: false` hat einen Socket, und `destroy()`
 * beendet ihn. Ein zweiter Socket ist damit ausgeschlossen, nicht nur
 * unwahrscheinlich.
 *
 * Die Funktion **wiederholt nichts**: kein Retry, kein Redirect, kein
 * Agent-Pool, der einen toten Socket ersetzt.
 *
 * @param {object} options
 * @param {URL} options.target der gepinnte Upstream
 * @param {string} options.raw der unveränderte Request-Körper
 * @param {string} options.apiKey
 * @param {AbortSignal|null} [options.signal]
 * @param {number} [options.timeoutMs]
 * @param {() => void} [options.onAbort]
 * @returns {Promise<object>}
 */
function forwardUpstream({
  target, raw, apiKey, signal = null, timeoutMs = R38_TIMING.forwardMs, onAbort = () => undefined,
}) {
  return new Promise((resolve, reject) => {
    const transport = target.protocol === 'https:' ? https : http;
    const request = transport.request({
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port === '' ? undefined : target.port,
      path: `${target.pathname.replace(/\/+$/, '')}/chat/completions`,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        'content-length': Buffer.byteLength(raw),
      },
      // **Kein** Pool: ein Socket pro Weiterleitung, und niemand ersetzt ihn.
      agent: false,
    }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', (error) => {
        cleanup();
        reject(error);
      });
      response.on('end', () => {
        cleanup();
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
        const code = parsed?.error?.code ?? parsed?.error?.type ?? parsed?.code ?? null;
        resolve({
          status: response.statusCode ?? 0,
          text,
          contentType: response.headers['content-type'] ?? 'application/json',
          retryAfter: typeof response.headers['retry-after'] === 'string'
            ? response.headers['retry-after']
            : null,
          usage: parsed?.usage ?? null,
          // **Unbekannt ist nicht null**, und diese Funktion sagt, welches
          // von beiden gilt.
          usageKnown: parsed?.usage !== null && parsed?.usage !== undefined,
          errorCode: typeof code === 'string' ? code.slice(0, 120) : null,
        });
      });
    });

    function cleanup() {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', abortNow);
    }
    function abortNow() {
      onAbort();
      // `destroy` beendet den Socket; es legt keinen neuen an.
      request.destroy(new Error('MCO_R38_RELAY_FORWARD_ABORTED'));
    }
    const timer = setTimeout(() => {
      onAbort();
      request.destroy(new Error('MCO_R38_RELAY_FORWARD_TIMEOUT'));
    }, timeoutMs);
    timer.unref?.();

    if (signal !== null) {
      if (signal.aborted) abortNow();
      else signal.addEventListener('abort', abortNow, { once: true });
    }

    request.on('error', (error) => {
      cleanup();
      reject(error);
    });
    request.end(raw);
  });
}

/**
 * Das **Relais** mit kontrolliertem Shutdown.
 *
 * Es nimmt den Request auf Loopback an, reicht ihn **genau einmal** weiter
 * und zählt selbst. Der Permit wird vor dem Socket genommen; deshalb ist
 * `seen.length` die Zahl der tatsächlich geöffneten Upstream-Sockets.
 *
 * Der Shutdown ist der Unterschied zu R37:
 *
 * 1. `server.close()` nimmt keine neuen Verbindungen mehr an.
 * 2. `closeIdleConnections()` gibt Keep-Alive-Sockets sofort frei.
 * 3. Laufende Weiterleitungen werden über **einen** `AbortController`
 *    abgebrochen — der Abbruch erzeugt keinen neuen Socket.
 * 4. Nach `timeoutMs` werden alle verbliebenen Sockets zerstört.
 * 5. Das Ergebnis nennt `forced`, `waitedMs` und `openAtClose`, statt
 *    `undefined` zu verschlucken.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function startRelay({
  upstream = R38_ROUTE.endpoint, apiKey, allowLoopbackUpstream = false,
  maxForwards = R38_LIVE_BUDGET.providerRequests,
  forwardMs = R38_TIMING.forwardMs,
} = {}) {
  const target = new URL(upstream);
  const loopbackUpstream = allowLoopbackUpstream === true
    && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
  if (loopbackUpstream !== true && target.hostname !== new URL(R38_ROUTE.endpoint).hostname) {
    throw new TypeError(`${R38_LIVE_CODES.ROUTE_UNPINNED}: the relay may only speak to ${R38_ROUTE.endpoint}`);
  }
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    throw new TypeError(`${R38_LIVE_CODES.NO_KEY}: the relay needs ${R36_KEY_VARIABLE}`);
  }

  /** @type {object[]} */
  const seen = [];
  const overLimit = [];
  /** @type {Set<import('node:net').Socket>} */
  const sockets = new Set();
  /** Der eine Abbruch für alle laufenden Weiterleitungen. */
  const abort = new AbortController();

  let openForwards = 0;
  let peakOpen = 0;
  let forwarded = 0;
  let answered = 0;
  let aborted = 0;
  let closed = false;
  let lastClose = null;

  const server = createServer((request, response) => {
    const reply = (status, headers, body) => {
      if (response.writableEnded || response.destroyed) return;
      try {
        response.writeHead(status, headers);
        response.end(body);
      } catch {
        // Der Client ist fort. Das ist kein Fehler des Relais.
      }
    };

    if (request.method !== 'POST' || request.url !== '/chat/completions') {
      reply(404, {}, 'not found');
      return;
    }
    const chunks = [];
    let size = 0;
    let overflow = false;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) overflow = true;
      else chunks.push(chunk);
    });
    request.on('end', () => {
      // Ein Request, der **während** des Shutdowns eintrifft, wird
      // abgewiesen. Er erzeugt keinen Socket.
      if (closed) {
        reply(503, { 'content-type': 'application/json' }, JSON.stringify({
          error: { code: 'MCO_R38_RELAY_CLOSED' },
        }));
        return;
      }
      if (overflow) {
        reply(413, {}, 'too large');
        return;
      }
      if (seen.length + overLimit.length >= maxForwards) {
        overLimit.push({ at: new Date().toISOString(), bytes: size });
        reply(429, { 'content-type': 'application/json' }, JSON.stringify({
          error: { code: 'MCO_R38_RELAY_LIMIT' },
        }));
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        reply(400, {}, 'bad request');
        return;
      }
      const tools = Array.isArray(body?.tools) ? body.tools : [];
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const toolMessages = messages.filter(
        (message) => message?.role === 'tool' || message?.role === 'toolResult',
      );
      const published = toolMessages.map((message) => textOfMessage(message));
      const frameBytes = published
        .filter((text) => text.startsWith('[mco-v1 '))
        .reduce((sum, text) => sum + Buffer.byteLength(text, 'utf8'), 0);
      const record = {
        index: seen.length,
        at: new Date().toISOString(),
        bytes: Buffer.byteLength(raw, 'utf8'),
        bodySha256: sha256Of(raw),
        model: typeof body?.model === 'string' ? body.model : null,
        toolNames: tools.map((tool) => tool?.function?.name ?? tool?.name).filter(Boolean),
        roles: messages.map((message) => message?.role),
        toolResults: toolMessages.length,
        publishedBytes: frameBytes,
        frameSeen: frameBytes > 0,
        referenceSeen: published.some((text) => /\[mco-ref:[^\]\r\n]+\]/.test(text)),
        restoreCalls: tools.map((tool) => tool?.function?.name ?? tool?.name)
          .filter((name) => name === RESTORE_TOOL).length,
        upstreamStatus: null,
        upstreamAnswered: false,
        // **Unbekannt ist nicht null.** `usage` bleibt `null`, aber
        // `usageKnown` sagt, ob das Feld gemessen wurde.
        usage: null,
        usageKnown: false,
        retryAfter: null,
        errorCode: null,
        abortReason: null,
        completedAt: null,
      };
      seen.push(record);

      forwarded += 1;
      openForwards += 1;
      peakOpen = Math.max(peakOpen, openForwards);

      // Eine Frist pro Weiterleitung. Sie bricht den Request ab, sie
      // wiederholt ihn nicht.
      const timer = setTimeout(() => {
        record.abortReason = 'forward-timeout';
        abort.abort(new Error('MCO_R38_FORWARD_TIMEOUT'));
      }, forwardMs);
      timer.unref?.();

      // **Ein** Versuch. Kein Retry, kein Redirect, kein zweiter Socket.
      forwardUpstream({
        target,
        raw,
        apiKey,
        signal: abort.signal,
        timeoutMs: forwardMs,
        onAbort: () => { record.abortReason = 'forward-timeout'; },
      }).then((answer) => {
        record.upstreamStatus = answer.status;
        record.upstreamAnswered = true;
        answered += 1;
        record.retryAfter = answer.retryAfter;
        record.usage = answer.usage;
        record.usageKnown = answer.usageKnown;
        record.errorCode = answer.errorCode;
        reply(answer.status, { 'content-type': answer.contentType }, answer.text);
      }).catch((error) => {
        record.upstreamAnswered = false;
        record.abortReason = record.abortReason
          ?? (abort.signal.aborted ? 'shutdown' : 'transport-error');
        record.error = String(error?.message ?? error).slice(0, 200);
        record.usageKnown = false;
        if (record.abortReason === 'shutdown') aborted += 1;
        reply(502, { 'content-type': 'application/json' }, JSON.stringify({ error: 'relay-failed' }));
      }).finally(() => {
        clearTimeout(timer);
        record.completedAt = new Date().toISOString();
        openForwards -= 1;
      });
    });
  });

  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  /**
   * Der **begrenzte** Shutdown.
   *
   * @param {object} [options]
   * @param {number} [options.timeoutMs]
   * @returns {Promise<{ closed: boolean, forced: boolean, waitedMs: number, openAtClose: number, pendingForward: number, aborted: number, socketsDestroyed: number }>}
   */
  const close = async ({ timeoutMs = R38_TIMING.relayCloseMs } = {}) => {
    if (lastClose !== null) return lastClose;
    closed = true;
    const started = Date.now();
    const pendingForward = openForwards;
    const openAtClose = sockets.size;

    // Keine neuen Verbindungen; Keep-Alive-Sockets sofort freigeben.
    server.close();
    server.closeIdleConnections?.();

    // Laufende Weiterleitungen dürfen nicht unbegrenzt halten. Der Abbruch
    // ist idempotent: ein bereits beendeter Request merkt ihn nicht.
    if (openForwards > 0) abort.abort(new Error('MCO_R38_RELAY_SHUTDOWN'));

    const drained = await waitUntil(
      () => openForwards === 0 && sockets.size === 0,
      timeoutMs,
    );

    let socketsDestroyed = 0;
    if (!drained.drained) {
      // Die harte Grenze: alles, was jetzt noch offen ist, wird zerstört.
      for (const socket of sockets) {
        socketsDestroyed += 1;
        socket.destroy();
      }
      server.closeAllConnections?.();
      // Kurz nachfassen, damit der Zähler den tatsächlichen Zustand nennt.
      await waitUntil(() => openForwards === 0 && sockets.size === 0, 50);
    }

    lastClose = {
      closed: true,
      forced: !drained.drained || socketCount() > 0,
      waitedMs: Date.now() - started,
      openAtClose,
      pendingForward,
      aborted,
      socketsDestroyed,
      openForwards,
      openSockets: socketCount(),
    };
    return lastClose;
  };

  function socketCount() {
    return sockets.size;
  }

  return {
    seen,
    overLimit,
    upstream,
    port: server.address().port,
    get peakOpen() { return peakOpen; },
    get open() { return openForwards; },
    get openForwards() { return openForwards; },
    get openSockets() { return socketCount(); },
    get forwarded() { return forwarded; },
    get answered() { return answered; },
    get aborted() { return aborted; },
    close,
  };
}

/**
 * Führt einen Lauf aus.
 *
 * Die Reihenfolge ist der Punkt: das **Journal** existiert zuerst, dann
 * kommen Vorbedingungen, dann die Freigabe, dann Relais und Kind. Ein
 * Fehlschlag vor dem Relais hinterlässt deshalb ein Journal mit
 * `providerRequests: 0` — und nicht die Behauptung, es sei null gewesen.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @param {string|null} [options.release]
 * @param {boolean} [options.acknowledged]
 * @param {object|null} [options.rehearsal] Loopback-Ziel statt der Route
 * @param {string} [options.journalDir]
 * @param {string|null} [options.runId]
 * @param {number} [options.childMs]
 * @param {number} [options.relayCloseMs]
 * @param {number} [options.forwardMs]
 * @returns {Promise<object>} der Bericht
 */
export async function runR38Live(options = {}) {
  const rehearsal = options.rehearsal ?? null;
  /**
   * Der **gepinnte Live-Einstiegspunkt, offline gefahren.**
   *
   * Das ist der Pfad, den ein Live-Lauf nimmt — dieselben Vorbedingungen,
   * dieselbe Freigabe, derselbe Marker, dieselbe Route —, nur mit einem
   * Loopback-Upstream. Er existiert, weil der Auftrag ihn verlangt: der
   * Einstiegspunkt muss **vollständig** geprüft sein, bevor ihm ein Mensch
   * einen Token gibt. Ein Rehearsal prüft die Messkette; dieser Pfad prüft
   * das Gate.
   *
   * Er ist **kein** Live-Lauf: das Urteil heißt `LIVE_PATH_OFFLINE`, nie
   * `PASS`, und `verifiableAsLive` ist `false`.
   */
  const liveLoopback = options.liveLoopback ?? null;
  if (rehearsal !== null && liveLoopback !== null) {
    return notRunning([{
      code: 'MCO_R38_LIVE_TWO_TARGETS',
      note: 'rehearsal and liveLoopback are exclusive',
    }]);
  }
  // Die Bindung steht **vor** jedem Gate. Sonst prüfte ein Lauf eine
  // Autorität, die nicht die seine ist.
  const binding = options.releaseRoot === undefined
    ? RELEASE
    : readReleasePin({ repo: options.releaseRoot });
  // Ein **Ersatz**-Artefakt darf niemals eine menschliche Freigabe
  // behaupten. Sonst könnte eine Testumgebung einen Live-Lauf erzeugen,
  // indem sie `releaseRoot` auf ein selbstgeschriebenes Artefakt zeigt —
  // genau die Hintertür, die R38 schließen soll.
  if (options.releaseRoot !== undefined
      && binding.pin.authority === R38_AUTHORITIES.HUMAN) {
    return notRunning([{
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: 'a substitute release artefact may not claim the human authority',
    }]);
  }
  const releaseAuthority = binding.pin.authority;
  const releasePin = binding.pin.tokenSha256;

  if (liveLoopback !== null && authorizesOfflineRun(releaseAuthority) !== true) {
    // Nur eine Testautorität darf den Live-Einstiegspunkt offline fahren.
    // Eine menschliche Freigabe gehört an die echte Route, nicht an einen
    // Mock: dort wäre sie ein verbrauchter Marker ohne Aussage.
    return notRunning([{
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: 'the live path may only be exercised offline under a test authority; '
        + `the authority is ${String(releaseAuthority)}`,
    }]);
  }
  const journalDir = options.journalDir ?? R38_JOURNAL_DIR;
  const digest = implementationDigest();

  // **Vor** allem anderen: das Journal. Ohne Journal kein Lauf.
  let journal;
  try {
    journal = createRunJournal({
      directory: journalDir,
      implementationDigest: digest,
      runId: options.runId ?? null,
    });
  } catch (error) {
    return notRunning([{
      code: R38_LIVE_CODES.NO_JOURNAL,
      note: `the durable journal could not be created: ${String(error?.message ?? error)}`,
    }]);
  }

  const journalNote = { journal: { id: journal.id, file: journal.file } };

  const environmentKey = process.env[R36_KEY_VARIABLE];
  const keyInEnvironment = typeof environmentKey === 'string' && environmentKey.length > 0;
  const release = options.release === undefined ? null : options.release;

  if (rehearsal === null) {
    journal.write({ phase: 'preconditions' });
    const checked = checkLivePreconditions({
      ...options, release, keyInEnvironment, releasePin, authority: releaseAuthority,
      offline: liveLoopback !== null,
    });
    if (checked.ok !== true) {
      journal.update({ errorClassification: 'PRECONDITION_FAILED' });
      journal.write({
        phase: 'refused',
        errorClassification: checked.problems[0]?.code ?? 'PRECONDITION_FAILED',
      });
      return notRunning(checked.problems, journalNote);
    }

    journal.write({ phase: 'history' });
    const history = verifyHistory();
    if (history.ok !== true) {
      journal.update({ errorClassification: R38_LIVE_CODES.HISTORY_DRIFT });
      journal.write({ phase: 'refused', errorClassification: R38_LIVE_CODES.HISTORY_DRIFT });
      return notRunning([{
        code: history.code, note: JSON.stringify(history.detail),
      }], journalNote);
    }

    journal.write({ phase: 'runtime' });
    const runtime = await verifyRuntime(options.ompExe, { timeoutMs: options.runtimeMs ?? 30_000 });
    if (runtime.ok !== true) {
      journal.update({ errorClassification: runtime.code });
      journal.write({ phase: 'refused', errorClassification: runtime.code });
      return notRunning([{
        code: runtime.code, note: JSON.stringify(runtime.detail),
      }], journalNote);
    }
  }

  const apiKey = typeof options.apiKey === 'string' && options.apiKey.length > 0
    ? options.apiKey
    : (rehearsal?.apiKey ?? environmentKey);
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    journal.update({ errorClassification: R38_LIVE_CODES.NO_KEY });
    journal.write({ phase: 'refused', errorClassification: R38_LIVE_CODES.NO_KEY });
    return notRunning([{
      code: R38_LIVE_CODES.NO_KEY,
      note: `${R36_KEY_VARIABLE} is not in the environment of this process`,
    }], journalNote);
  }

  // Die Freigabe wird **vor** dem ersten Socket verbraucht. Ein Rehearsal
  // hat keine, weil es keine verbrauchen könnte.
  if (rehearsal === null) {
    const spend = await spendRelease(release, {
      authority: releaseAuthority,
      releasePin,
      ...(options.releaseDir === undefined ? {} : { directory: options.releaseDir }),
    });
    if (spend.ok !== true) {
      journal.update({ errorClassification: spend.code });
      journal.write({ phase: 'refused', errorClassification: spend.code });
      return notRunning([{ code: spend.code, note: spend.note }], {
        ...journalNote,
        releaseMarker: spend.file,
      });
    }
    journal.update({ releaseConsumed: true });
    journal.write({ phase: 'release-spent', releaseMarker: spend.file });
  } else {
    journal.update({ releaseConsumed: false });
    journal.write({ phase: 'rehearsal-start' });
  }

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r38-live-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const betaStore = path.join(temp, 'beta-store');
  const ledgerDir = path.join(temp, 'ledger');
  const isolationRoot = path.join(temp, 'isolation');
  const cleanup = async () => {
    // Der Arbeitsbereich gehört dem Aufrufer. Ein Fehlschlag hier ist ein
    // Befund: das Journal liegt **außerhalb** und bleibt erhalten.
    try {
      await rm(temp, { recursive: true, force: true });
      return { removed: true, error: null };
    } catch (error) {
      return { removed: false, error: String(error?.message ?? error).slice(0, 200) };
    }
  };

  let relay = null;
  let shutdown = null;
  let closedChild = null;
  let latencyMs = 0;
  let stdout = '';
  let stderr = '';

  try {
    for (const directory of [agentDir, project, betaStore, ledgerDir, isolationRoot]) {
      await mkdir(directory, { recursive: true });
    }

    const original = fixtureText();
    await writeFile(path.join(project, R38_TASK.file), original, 'utf8');

    const productiveHost = defaultOriginalStoreDirectory();
    const before = fingerprintDirectory(productiveHost);
    const childEnvironment = {
      ...isolatedRunEnvironment({ root: isolationRoot }),
      PI_CODING_AGENT_DIR: agentDir,
    };

    const configFile = resolveConfigPaths({
      platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: project,
    }).global;
    await mkdir(path.dirname(configFile), { recursive: true });
    await writeFile(configFile,
      // Das **selektive Fenster** steht hier ausdrücklich: die Fixture
      // dieses Laufs ist kleiner als das Produktfenster (4 KiB), und der
      // Lauf prüft den **Restorpfad**. Ein Laborlauf darf das Fenster
      // nur **verkleinern** — das Produktfenster selbst bleibt 4 KiB.
      '{ "v1": { "enabled": true, "mode": "local-beta",'
      + ' "selective": { "minBytes": 1024 } } }\n', 'utf8');

    await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'),
      'tools:\n  format: native\n  xdev: false\n', 'utf8');
    const overlay = bindingOverlay();
    const overlayPath = path.join(agentDir, 'r38-binding.yml');
    await writeFile(overlayPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8');

    journal.write({ phase: 'relay-start' });
    const upstreamTarget = rehearsal?.upstream ?? liveLoopback ?? R38_ROUTE.endpoint;
    relay = await startRelay({
      upstream: upstreamTarget,
      apiKey,
      allowLoopbackUpstream: rehearsal !== null || liveLoopback !== null,
      ...(options.forwardMs === undefined ? {} : { forwardMs: options.forwardMs }),
    });
    journal.update({ relayShutdown: 'running' });
    journal.write({ phase: 'relay-up', port: relay.port });

    const loopbackRoute = `http://127.0.0.1:${relay.port}/chat/completions`;
    const startedAt = Date.now();

    const child = spawn(path.resolve(options.ompExe), [
      '--no-extensions', '--no-title', '--no-skills',
      `--model=${R38_ROUTE.model}`,
      '--approval-mode=yolo',
      `--tools=bash,${RESTORE_TOOL}`,
      `--max-time=${rehearsal?.maxTime ?? 240}`,
      `--config=${overlayPath}`,
      `--extension=${EXTENSION}`,
      '-p',
      R38_TASK.prompt,
    ], {
      cwd: project,
      env: {
        ...childEnvironment,
        PI_CONFIG_FILES: path.resolve(REPO, 'fixtures/tk14-r17-update-suppression.yml'),
        // Die eingefrorene R37-Erweiterung liest diese Namen. Sie werden
        // gesetzt, nicht geändert — die Bytes bleiben die gepinnten.
        MCO_R37_LEDGER_DIR: ledgerDir,
        MCO_R37_ROUTE: loopbackRoute,
        MCO_R37_ALLOWED_ROUTES: loopbackRoute,
        MCO_R37_MAX_REQUESTS: String(R38_LIVE_BUDGET.providerRequests),
        MCO_R37_ARM: 'r38-live',
        MCO_R37_EXPERIMENT_ID: 'mco-r38-live',
        MCO_R37_E3_APPROVAL: rehearsal === null ? 'mco-r38-live' : 'mco-r38-rehearsal',
        MCO_R37_API_KEY: apiKey,
        MCO_R37_BETA_STORE_DIR: betaStore,
        NO_COLOR: '1',
      },
      windowsHide: true,
      // Eigene Prozessgruppe: nur so erreicht ein Abbruch auch die Enkel.
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8').slice(0, 65536); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 8192); });

    const childMs = options.childMs
      ?? rehearsal?.childMs
      ?? R38_TIMING.childMs;
    const graceMs = options.childKillGraceMs ?? R38_TIMING.childKillGraceMs;
    journal.write({ phase: 'child-start', pid: child.pid ?? null, childMs });

    closedChild = await new Promise((resolve) => {
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        resolve(value);
      };
      const watchdog = setTimeout(async () => {
        // **Timeout ist ein Befund, kein zweiter Versuch.** Der Baum wird
        // beendet; ein Providerrequest entsteht dadurch nicht.
        journal.update({ errorClassification: R38_LIVE_CODES.CHILD_TIMEOUT });
        journal.write({ phase: 'child-timeout', pid: child.pid ?? null });
        killTree(child, 'SIGTERM');
        await waitUntil(() => settled, graceMs);
        killTree(child, 'SIGKILL');
        settle({ code: null, signal: 'SIGKILL', timedOut: true });
      }, childMs);
      watchdog.unref?.();
      child.on('error', (error) => {
        journal.update({ errorClassification: R38_LIVE_CODES.CHILD_SPAWN_FAILED });
        journal.write({
          phase: 'child-error',
          error: String(error?.message ?? error).slice(0, 200),
        });
        settle({ code: null, signal: null, timedOut: false, spawnFailed: true });
      });
      child.on('exit', (code, signal) => {
        settle({ code, signal, timedOut: false });
      });
    });
    latencyMs = Date.now() - startedAt;

    journal.update({
      childExitCode: closedChild.code,
      ...(closedChild.timedOut ? { errorClassification: R38_LIVE_CODES.CHILD_TIMEOUT } : {}),
    });
    journal.write({
      phase: 'child-exit',
      exitCode: closedChild.code,
      signal: closedChild.signal,
      timedOut: closedChild.timedOut === true,
    });

    // Der **begrenzte** Shutdown. Er kann nicht mehr hängen.
    journal.write({ phase: 'relay-close', openForwards: relay.openForwards });
    const relayClose = await relay.close({
      timeoutMs: options.relayCloseMs ?? R38_TIMING.relayCloseMs,
    });
    shutdown = {
      relay: relayClose,
      relayState: 'closed',
      classification: relayClose.forced
        ? R38_LIVE_CODES.RELAY_SHUTDOWN_FORCED
        : 'CLEAN',
    };
    journal.update({
      relayShutdown: relayClose.forced ? 'forced' : 'clean',
      openRequests: relay.openForwards,
    });
    journal.write({
      phase: 'relay-closed',
      forced: relayClose.forced,
      waitedMs: relayClose.waitedMs,
      openAtClose: relayClose.openAtClose,
      pendingForward: relayClose.pendingForward,
      socketsDestroyed: relayClose.socketsDestroyed,
      classification: shutdown.classification,
    });

    const after = fingerprintDirectory(productiveHost);
    const reportFile = await readJson(path.join(agentDir, 'tk14-r37-transport-report.json'));
    const permits = await permitsOnDisk(ledgerDir).catch(() => []);
    const sessionFiles = await readSessionFiles(agentDir);
    const routeConfiguration = await readRouteConfiguration(agentDir);
    const identity = observeModelIdentity(sessionFiles);

    const identityCheck = checkModelIdentity({
      identity,
      expected: R38_ROUTE.model,
      toolsDeclared: true,
      overlay,
    });

    const granted = permits.filter((permit) => permit.outcome !== 'refused');
    const settled = permits.filter((permit) => permit.outcome === 'ok');
    const unanswered = granted.filter((permit) => permit.outcome !== 'ok'
      && permit.outcome !== 'refused');
    const relayAnswered = relay.seen.filter((request) => request.upstreamAnswered === true);
    const relayUsageKnown = relay.seen.filter((request) => request.usageKnown === true);
    const unknownUsage = relay.seen.filter((request) => request.usageKnown !== true);
    const upstreamStatuses = relay.seen.map((request) => request.upstreamStatus);
    const http429 = classifyHttp429(relay.seen);

    journal.update({
      grantedDispatches: granted.length,
      dispatchedDispatches: permits.filter((permit) => permit.dispatched === true).length,
      openRequests: relay.openForwards,
      httpStatus: upstreamStatuses.find((status) => typeof status === 'number') ?? null,
    });

    const checks = [];
    const skipped = [];
    const check = (id, ok, note, unknown = null) => checks.push({
      id, ok: ok === true, note, ...(unknown === null ? {} : { unknown }),
    });
    const notMeasured = (id, note) => skipped.push({ id, note });

    check(
      'the-resolved-model-identity-is-the-expected-one',
      identityCheck.ok === true,
      identityCheck.ok
        ? `resolved ${identity.models.join(', ')}`
        : identityCheck.detail.problems.map((problem) => problem.note).join('; '),
    );
    check(
      'the-beta-was-activated-by-the-configuration',
      reportFile?.beta?.installed === true && reportFile?.beta?.admitted === true,
      'config.jsonc alone activated the beta; no laboratory variable was set',
    );
    check(
      'the-beta-opened-its-own-store',
      typeof reportFile?.beta?.storeDirectory === 'string'
        && sameBetaDirectory(reportFile.beta.storeDirectory, betaStore),
      'the declared beta root and the opened store are one directory',
    );
    check(
      'the-productive-store-was-not-touched',
      before.digest === after.digest && before.entries === after.entries,
      `entries ${before.entries} -> ${after.entries}`,
    );
    check(
      'the-model-emitted-a-structured-tool-call',
      relay.seen.length > 0 && (relay.seen[0]?.toolNames ?? []).includes('bash')
        && relay.seen.some((request) => request.toolResults >= 1),
      'a request carries a tool-role message: the host executed a structured call',
    );
    check(
      'every-provider-request-passed-the-ledger',
      granted.length === relay.seen.length,
      `${relay.seen.length} request(s) at the relay, ${granted.length} permit(s) on the ledger`,
    );
    check(
      'no-request-was-sent-twice',
      relay.forwarded === relay.seen.length && relay.seen.length <= R38_LIVE_BUDGET.providerRequests,
      `${relay.forwarded} forward(s) for ${relay.seen.length} socket(s)`,
    );
    check(
      'the-budget-was-not-exceeded',
      granted.length <= R38_LIVE_BUDGET.providerRequests
        && relay.seen.length <= R38_LIVE_BUDGET.providerRequests,
      `${granted.length} of ${R38_LIVE_BUDGET.providerRequests} permitted request(s) used`,
    );
    check(
      'the-relay-held-its-own-ceiling',
      relay.overLimit.length === 0 || relay.seen.length === R38_LIVE_BUDGET.providerRequests,
      `${relay.seen.length} forwarded, ${relay.overLimit.length} refused by the relay ceiling`,
    );
    // Der Shutdown ist eine **Messung**, keine Zusicherung.
    check(
      'the-relay-shutdown-was-bounded-and-complete',
      relayClose.openForwards === 0
        && relayClose.openSockets === 0
        && relayClose.waitedMs <= (options.relayCloseMs ?? R38_TIMING.relayCloseMs) + 1_000,
      `waited ${relayClose.waitedMs}ms, forced=${relayClose.forced}, `
        + `open=${relayClose.openForwards}/${relayClose.openSockets}`,
    );
    check(
      'the-journal-survived-the-run',
      journal.read().length > 0 && journal.read().at(-1)?.phase !== 'start',
      `${journal.read().length} record(s) in ${journal.file}`,
    );
    // Usage wird **einmal** gezählt und aus derselben Zählung klassifiziert.
    // Zwei getrennte Prädikate waren der R38-Defekt: das Ledger-Prädikat
    // hielt `undefined` für eine Messung, das Relais-Prädikat nicht.
    const usage = classifyUsage({ permits, requests: relay.seen });
    const { usageComplete } = usage;
    // Unbekannte Usage wird **benannt**, nicht genullt.
    check(
      'unknown-usage-is-reported-as-unknown',
      unknownUsage.every((request) => request.usageKnown === false && request.usage === null),
      `${unknownUsage.length} request(s) without a measurement; classification `
        + `${usage.usageClassification}`,
    );
    if (permits.length === 0) {
      notMeasured('usage-is-complete', 'no permit exists: nothing was measured');
    } else {
      check(
        'usage-is-complete',
        usageComplete,
        usageComplete
          ? `${usage.measured} of ${usage.dispatched} dispatched permit(s) carry a measurement`
          : `${usage.unmeasured.length} of ${usage.dispatched} dispatched permit(s) and `
            + `${usage.unknownUsage} relay request(s) ended without a measurement — UNKNOWN`,
      );
    }

    const answer = stdout.trim();
    const relayModel = relay.seen[0]?.model ?? null;

    const report = {
      schema: R38_LIVE_SCHEMA,
      version: R38_VERSION,
      at: new Date().toISOString(),
      // Drei Quellen, drei Aussagen: `live` gegen die gepinnte Route,
      // `rehearsal` gegen den Mock, `live-path-offline` **der Live-Pfad**
      // gegen den Mock. Nur die erste ist als live verifizierbar.
      source: rehearsal !== null
        ? 'rehearsal'
        : (liveLoopback !== null ? 'live-path-offline' : 'live'),
      verifiableAsLive: rehearsal === null && liveLoopback === null,
      started: true,
      latencyMs,
      exitCode: closedChild.code,
      child: {
        exitCode: closedChild.code,
        signal: closedChild.signal ?? null,
        timedOut: closedChild.timedOut === true,
        spawnFailed: closedChild.spawnFailed === true,
      },
      budget: R38_LIVE_BUDGET,
      task: R38_TASK.id,
      route: {
        requestedModel: R38_ROUTE.model,
        requestedProvider: R38_ROUTE.provider,
        expectedWireModelId: R38_ROUTE.wireModelId,
        observedWireModel: relayModel,
        resolvedModels: identity.models,
        resolvedFallback: identity.fallbacks.length > 0,
        configurationProviders: routeConfiguration.providers,
        configurationModels: routeConfiguration.models,
        endpoint: R38_ROUTE.endpoint,
        upstreamUsed: rehearsal?.upstream ?? liveLoopback ?? R38_ROUTE.endpoint,
        accessModel: R38_ROUTE.accessModel,
        identityOk: identityCheck.ok,
        identityProblems: identityCheck.detail.problems,
        retry: overlay.retry,
        releasePin,
        releaseAuthority,
      },
      providerRequests: {
        observed: relay.seen.length,
        granted: granted.length,
        settled: settled.length,
        unanswered: unanswered.length,
        dispatched: permits.filter((permit) => permit.dispatched === true).length,
        countersAgree: granted.length === relay.seen.length,
        budget: R38_LIVE_BUDGET.providerRequests,
        peakParallel: relay.peakOpen,
        relayCeilingRefusals: relay.overLimit.length,
        upstreamStatuses,
        // **Nie eine Null für eine unbekannte Größe.** Und eine Quelle:
        // `usageComplete`, `usageClassification` und `unknownUsage` stammen
        // aus **einer** Zählung über Ledger und Relais.
        usageComplete,
        usageClassification: usage.usageClassification,
        relayUsageKnown: relayUsageKnown.length,
        unknownUsage: usage.unknownUsage,
        permits: permits.map((permit) => ({
          index: permit.index,
          outcome: permit.outcome,
          status: permit.status,
          dispatched: permit.dispatched ?? null,
          usage: permit.usage ?? null,
        })),
      },
      http429,
      toolCalls: {
        real: relay.seen.filter((request) => request.toolResults > 0).length,
        toolResultsSeenByRelay: relay.seen.reduce((sum, request) => sum + request.toolResults, 0),
        toolNames: relay.seen[0]?.toolNames ?? null,
      },
      mco: {
        counters: reportFile?.beta?.counters ?? null,
        countersKnown: reportFile?.beta?.counters !== null
          && reportFile?.beta?.counters !== undefined,
        frameSeen: relay.seen.some((request) => request.frameSeen === true),
        referenceSeen: relay.seen.some((request) => request.referenceSeen === true),
        publishedBytes: publishedBytesOf(relay.seen),
        originalBytes: Buffer.byteLength(original, 'utf8'),
        restoredBytes: restoredBytesOf(relay.seen),
        restoreCalls: reportFile?.beta?.counters?.restoreCalls
          ?? relay.seen.reduce((sum, request) => sum + (request.restoreCalls ?? 0), 0),
        restoreFailures: reportFile?.beta?.counters?.restoreFailures ?? null,
        restoreAnswered: relay.seen.some((request) => request.toolResults >= 2),
        observedByBeta: reportFile?.beta?.counters?.observed ?? null,
      },
      store: {
        betaStore,
        productiveHost,
        openedByBeta: reportFile?.beta?.storeDirectory ?? null,
        productiveUntouched: before.digest === after.digest && before.entries === after.entries,
      },
      transport: reportFile?.transport ?? null,
      answer: {
        text: answer.length === 0 ? null : answer.slice(0, 2000),
        empty: answer.length === 0,
        solved: answer.includes('svc-003') && answer.includes('svc-017'),
      },
      shutdown: {
        ...shutdown,
        child: {
          exitCode: closedChild.code,
          signal: closedChild.signal ?? null,
          timedOut: closedChild.timedOut === true,
        },
      },
      journal: {
        id: journal.id,
        file: journal.file,
        records: journal.read().length,
        degraded: journal.degraded,
        lastPhase: journal.read().at(-1)?.phase ?? null,
      },
      checks,
      notMeasured: skipped,
      stderr: stderr.slice(0, 2000),
      ok: checks.every((entry) => entry.ok),
      verdict: http429.observed
        ? 'FAIL'
        : liveLoopback !== null
          // Der Live-Pfad gegen einen Mock ist **kein** PASS. Er beweist das
          // Gate, nicht den Provider; ein PASS würde beides verwechseln.
          ? (checks.every((entry) => entry.ok) ? 'LIVE_PATH_OFFLINE' : 'FAIL')
          : rehearsal !== null
            ? (checks.every((entry) => entry.ok) ? 'REHEARSAL' : 'REHEARSAL_FAILED')
            : (checks.every((entry) => entry.ok) ? 'PASS' : 'FAIL'),
      failureCode: http429.observed
        ? R38_LIVE_CODES.HTTP_429
        : (checks.every((entry) => entry.ok) ? null : classifyFailure(checks, closedChild, journal)),
    };

    journal.update({
      errorClassification: report.failureCode ?? journal.state.errorClassification,
    });
    journal.write({
      phase: 'report',
      verdict: report.verdict,
      failureCode: report.failureCode,
      providerRequests: relay.seen.length,
      relayShutdown: journal.state.relayShutdown,
    });

    return Object.assign(report, {
      cleanup: async () => {
        const removed = await cleanup();
        journal.write({ phase: 'cleanup', ...removed });
        return removed;
      },
    });
  } catch (error) {
    // Ein unerwarteter Fehler darf den Shutdown nicht überspringen.
    journal.update({
      errorClassification: journal.state.errorClassification === 'NONE'
        ? 'UNEXPECTED_ERROR'
        : journal.state.errorClassification,
    });
    journal.write({
      phase: 'error',
      error: String(error?.message ?? error).slice(0, 300),
    });
    if (relay !== null) {
      try {
        await relay.close({ timeoutMs: options.relayCloseMs ?? R38_TIMING.relayCloseMs });
      } catch {
        // Das Journal hat den Zustand; ein zweiter Fehler hilft nicht.
      }
    }
    journal.write({ phase: 'aborted' });
    const failed = notRunning([{
      code: 'MCO_R38_LIVE_UNEXPECTED',
      note: String(error?.message ?? error).slice(0, 300),
    }], { ...journalNote, started: true, verdict: 'FAIL', http429: null });
    return Object.assign(failed, { cleanup });
  }
}

/**
 * Die Klassifikation eines Fehlschlags, aus den **Messungen** statt aus einer
 * Annahme.
 *
 * @param {object[]} checks
 * @param {object} child
 * @param {object} journal
 * @returns {string}
 */
function classifyFailure(checks, child, journal) {
  const failed = new Set(checks.filter((check) => !check.ok).map((check) => check.id));
  if (child?.timedOut === true) return R38_LIVE_CODES.CHILD_TIMEOUT;
  if (child?.spawnFailed === true) return R38_LIVE_CODES.CHILD_SPAWN_FAILED;
  if (failed.has('the-relay-shutdown-was-bounded-and-complete')) {
    return R38_LIVE_CODES.RELAY_SHUTDOWN_INCOMPLETE;
  }
  if (failed.has('usage-is-complete')
      && journal?.state?.errorClassification === R38_LIVE_CODES.CHILD_TIMEOUT) {
    return R38_LIVE_CODES.USAGE_UNKNOWN;
  }
  if (failed.has('every-provider-request-passed-the-ledger')
      || failed.has('no-request-was-sent-twice')
      || failed.has('the-budget-was-not-exceeded')) {
    return 'MCO_R38_LIVE_REQUEST_ACCOUNTING';
  }
  if (failed.has('the-resolved-model-identity-is-the-expected-one')) {
    return 'MCO_R38_LIVE_IDENTITY';
  }
  return 'MCO_R38_LIVE_CHECKS_FAILED';
}

/**
 * Klassifiziert die HTTP-429-Antworten **dieses** Laufs.
 *
 * @param {object[]} requests
 * @returns {object}
 */
export function classifyHttp429(requests) {
  const hits = requests.filter((request) => request.upstreamStatus === 429);
  if (hits.length === 0) {
    return {
      observed: false,
      requests: 0,
      retryAfterSeen: false,
      errorCodeSeen: false,
      retryAfter: null,
      errorCode: null,
      path: 'not-exercised',
      failClosed: null,
    };
  }
  const retryAfter = hits.map((hit) => hit.retryAfter).find((value) => typeof value === 'string'
    && value.length > 0) ?? null;
  const errorCode = hits.map((hit) => hit.errorCode).find((value) => typeof value === 'string'
    && value.length > 0) ?? null;
  const requestsAfterFirst429 = requests.length - (requests.indexOf(hits[0]) + 1);
  return {
    observed: true,
    requests: hits.length,
    status: 429,
    retryAfterSeen: retryAfter !== null,
    errorCodeSeen: errorCode !== null,
    retryAfter,
    errorCode,
    requestsAfterFirst429,
    failClosed: requestsAfterFirst429 === 0,
    path: 'fail-closed',
  };
}

/**
 * Klassifiziert die **Usage** eines Laufs aus Ledger *und* Relais.
 *
 * Der R38-v1-Lauf trug `usageComplete: true` **und**
 * `usageClassification: 'COMPLETE'` bei `unknownUsage: 1`. Die Ursache ist
 * eine Typverwechslung: ein HTTP-429-Permit trägt **kein** `usage`-Feld,
 * also `undefined`, und `undefined !== null` ist wahr. Ein Permit ohne
 * Messung passierte damit die Vollständigkeitsprüfung, während das Relais
 * denselben Request als „ohne Messung" zählte.
 *
 * Diese Funktion zählt **einmal** und leitet alle drei Felder daraus ab:
 *
 * - `usageComplete` ist nur wahr, wenn ein Permit existiert, jeder Permit
 *   final ist, **jeder** nicht verweigerte Permit eine Usage trägt und
 *   **kein** Request des Relais ohne Messung blieb;
 * - `usageClassification` ist `COMPLETE` genau dann, wenn
 *   `usageComplete` wahr ist, sonst `UNKNOWN`;
 * - `unknownUsage` ist die Zahl der Requests, die das Relais ohne Messung
 *   sah — dieselbe Zahl, gegen die `usageComplete` geprüft wurde.
 *
 * Ein **verweigerter** Permit hat keinen Socket erzeugt und kann deshalb
 * keine Messung tragen; er ist keine Lücke und wird nicht mitgezählt.
 * Ein `reserved`-Permit ist ein offener Vorgang, kein Messergebnis.
 *
 * @param {object} [input]
 * @param {object[]} [input.permits] die Permits des Ledgers
 * @param {object[]} [input.requests] die Requests des Relais
 * @returns {{ usageComplete: boolean, usageClassification: 'COMPLETE'|'UNKNOWN',
 *   unknownUsage: number, measured: number, dispatched: number,
 *   unmeasured: number[] }}
 */
export function classifyUsage({ permits = [], requests = [] } = {}) {
  const list = Array.isArray(permits) ? permits : [];
  const seen = Array.isArray(requests) ? requests : [];
  const final = list.filter((permit) => permit?.outcome !== 'reserved');
  const dispatched = final.filter((permit) => permit?.outcome !== 'refused');
  const unmeasured = dispatched.filter(
    (permit) => permit?.usage === null || permit?.usage === undefined,
  );
  // „Ohne Messung" heißt: das Feld wurde nicht beobachtet. Ein Request, der
  // nie beantwortet wurde, bleibt ebenfalls ohne Messung — beides ist eine
  // unbekannte Größe, keine Null.
  const unknownUsage = seen.filter((request) => request?.usageKnown !== true).length;
  const usageComplete = list.length > 0
    && final.length === list.length
    && unmeasured.length === 0
    && unknownUsage === 0;
  return {
    usageComplete,
    usageClassification: usageComplete ? 'COMPLETE' : 'UNKNOWN',
    unknownUsage,
    measured: dispatched.length - unmeasured.length,
    dispatched: dispatched.length,
    unmeasured: unmeasured.map((permit) => permit.index),
  };
}

/**
 * Legt den **Verbrauchsmarker** einer Freigabe an.
 *
 * @param {object} options
 * @param {string} options.digest
 * @param {string} [options.directory]
 * @param {object} [options.record]
 * @returns {Promise<{ ok: boolean, code: string|null, note: string|null, file: string|null }>}
 */
export async function consumeMarker({ digest, directory = RELEASE_LEDGER_DIR, record = {} } = {}) {
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
    return { ok: false, code: R38_LIVE_CODES.NO_RELEASE_PIN, note: 'no digest to spend', file: null };
  }
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, `${digest}.json`);
  const body = {
    approvalSha256: digest,
    consumedAt: new Date().toISOString(),
    processId: process.pid,
    platform: process.platform,
    ...record,
  };
  try {
    await writeFile(file, `${JSON.stringify(body, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') {
      return {
        ok: false,
        code: R38_LIVE_CODES.RELEASE_SPENT,
        note: `the release ${digest.slice(0, 16)}… was already spent (${file})`,
        file,
      };
    }
    return {
      ok: false,
      code: R38_LIVE_CODES.RELEASE_SPENT,
      note: `the release marker could not be written: ${String(error?.code ?? error)}`,
      file,
    };
  }
  return { ok: true, code: null, note: null, file };
}

/**
 * Verbraucht eine Freigabe — **nur** gegen den R38-Pin.
 *
 * Solange `R38_TOKEN_SHA256` `null` ist, gibt es keinen gültigen Token. Die
 * R37-Freigabe wird **nicht** geerbt: ihr Marker existiert, und ein zweiter
 * Verbrauch scheitert an `wx`.
 *
 * @param {string|null} release
 * @param {object} [options]
 * @returns {Promise<{ ok: boolean, code: string|null, note: string|null, file: string|null }>}
 */
export async function spendRelease(release, {
  directory = RELEASE_LEDGER_DIR, authority = R38_RELEASE_AUTHORITY,
  releasePin = R38_TOKEN_SHA256,
} = {}) {
  // Die Testautorität darf die **Einmaligkeit prüfen**, aber nur in einem
  // Verzeichnis, das nicht das Freigabeverzeichnis ist. Ein Marker im echten
  // Ledger wäre der Verbrauch einer Freigabe, die es nicht gibt.
  const human = authorizesLiveRun(authority) === true;
  if (human !== true && authority !== R38_AUTHORITIES.TEST) {
    return {
      ok: false,
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: `the release authority is ${String(authority)}; nothing was spent`,
      file: null,
    };
  }
  if (human !== true && path.resolve(directory) === path.resolve(RELEASE_LEDGER_DIR)) {
    return {
      ok: false,
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: 'a test authority may not write into the release ledger',
      file: null,
    };
  }
  if (typeof releasePin !== 'string' || !/^[0-9a-f]{64}$/.test(releasePin)) {
    return {
      ok: false,
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: 'no release token is pinned; nothing was spent',
      file: null,
    };
  }
  if (typeof release !== 'string' || release.length === 0) {
    return { ok: false, code: R38_LIVE_CODES.NO_RELEASE_PIN, note: 'no release token to spend', file: null };
  }
  const digest = sha256Of(release);
  if (digest !== releasePin) {
    return {
      ok: false,
      code: R38_LIVE_CODES.NO_RELEASE_PIN,
      note: `the token does not hash to ${releasePin.slice(0, 16)}…; nothing was spent`,
      file: null,
    };
  }
  return consumeMarker({
    digest,
    directory,
    record: {
      implementationDigest: implementationDigest(),
      budget: R38_LIVE_BUDGET.providerRequests,
      model: R38_ROUTE.model,
      // Der Marker sagt, unter welcher Autorität er entstand. Ein Testmarker
      // ist damit von einem echten unterscheidbar, auch nach dem Lauf.
      authority,
    },
  });
}

/**
 * Die **größte** veröffentlichte Werkzeugantwort, die das Relais gesehen hat.
 *
 * @param {object[]} requests
 * @returns {number|null}
 */
function publishedBytesOf(requests) {
  const sizes = requests
    .map((request) => request.publishedBytes)
    .filter((size) => typeof size === 'number' && size > 0);
  if (sizes.length === 0) return null;
  return Math.max(...sizes);
}

/**
 * Die Bytes des **wiederhergestellten** Originals, wie das Relais sie sah.
 *
 * @param {object[]} requests
 * @returns {number|null}
 */
function restoredBytesOf(requests) {
  const sizes = requests
    .map((request) => request.restoredBytes)
    .filter((size) => typeof size === 'number' && size > 0);
  if (sizes.length === 0) return null;
  return Math.max(...sizes);
}

/**
 * Der Text einer Draht-Nachricht.
 *
 * @param {unknown} message
 * @returns {string}
 */
function textOfMessage(message) {
  if (message === null || typeof message !== 'object') return '';
  const content = message.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block) => block !== null && typeof block === 'object' && block.type === 'text')
    .map((block) => (typeof block.text === 'string' ? block.text : ''))
    .join('\n');
}

async function readJson(file) {
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readSessionFiles(agentDir) {
  const { readdir } = await import('node:fs/promises');
  const root = path.join(agentDir, 'sessions');
  const files = [];
  const walk = async (directory) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.name.endsWith('.jsonl') || entry.name === 'changes.jsonl') continue;
      files.push(await readFile(full, 'utf8').catch(() => ''));
    }
  };
  await walk(root);
  return files;
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const arg = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : null;
  };
  // `--release-status`: nur die Bindung, kein Lauf, kein Socket.
  if (process.argv.includes('--release-status')) {
    const status = releaseStatus({ repo: REPO });
    console.log(JSON.stringify(status, null, 2));
    process.exitCode = status.liveAuthorized ? 0 : 2;
  } else {
    // Der Token kommt **nicht** aus `argv`.
    const releaseFile = arg('--release-file');
    const fileToken = releaseFile === null
      ? null
      : await readFile(path.resolve(releaseFile), 'utf8').catch(() => null);
    const release = typeof fileToken === 'string' && fileToken.trim().length > 0
      ? fileToken.trim()
      : (typeof process.env.MCO_R38_RELEASE_TOKEN === 'string'
        ? process.env.MCO_R38_RELEASE_TOKEN
        : null);
    const report = await runR38Live({
      ompExe: arg('--omp'),
      release,
      acknowledged: process.argv.includes('--acknowledge-cost'),
      journalDir: arg('--journal-dir') ?? R38_JOURNAL_DIR,
      // `--release-dir`: das Verzeichnis des Verbrauchsmarkers. Ohne diese
      // Option landet der Marker im echten Ledger. Sie ist für den
      // **Offline**-Nachweis nötig: eine Testautorität darf dort nicht
      // schreiben, und ein echter Marker wäre ein Verbrauch einer Freigabe,
      // die es nicht gibt.
      ...(arg('--release-dir') === null ? {} : { releaseDir: arg('--release-dir') }),
      // `--release-root`: das Verzeichnis, in dem das Freigabeartefakt
      // liegt. Es erlaubt, den **Offline**-Nachweis zu fahren, ohne das
      // echte Artefakt anzufassen. Ein solches Ersatzartefakt darf
      // ausdrücklich **keine** menschliche Autorität behaupten — das prüft
      // `runR38Live`, und der Pin wird auch gegen dieses Wurzelverzeichnis
      // gelesen.
      ...(arg('--release-root') === null ? {} : { releaseRoot: arg('--release-root') }),
      // `--loopback-upstream`: der Live-Einstiegspunkt **offline**. Das
      // Ziel muss ein Loopback sein, und der Pfad ist nur unter der
      // Testautorität offen — eine menschliche Freigabe wird damit nie
      // umgangen, denn `runR38Live` verweigert diesen Zweig für `e3-human`.
      ...(arg('--loopback-upstream') === null
        ? {}
        : { liveLoopback: arg('--loopback-upstream') }),
    });
    console.log(JSON.stringify(report, null, 2));
    if (typeof report.cleanup === 'function') await report.cleanup();
    process.exitCode = report.started === true
      ? (report.ok && (report.verdict === 'PASS' || report.verdict === 'REHEARSAL') ? 0 : 1)
      : 2;
  }
}
