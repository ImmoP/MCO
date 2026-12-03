#!/usr/bin/env node
/**
 * TK-14/R39 — der **Live-Lauf über OMPs nativen MiniMax-Provider**.
 *
 * ## Was dieser Lauf ist
 *
 * R38 lief über eine **eigene** Erweiterung, die den Provider und den
 * Transport selbst baute. R39 macht das **nicht**: der Lauf benutzt OMPs
 * **eingebauten** `minimax`-Provider (Anthropic-Messages-Draht) und misst,
 * was die **echte** Kompression im echten Host bewirkt. Vor dem Provider
 * steht ein **Guard-Relay** (`scripts/tk14-r39-guard-relay.mjs`), der
 * - den echten Key **ersetzt** (der Key kommt nie aus dem Kind heraus),
 * - **höchstens zwei** echte Upstream-Requests pro Arm zulässt,
 * - jeden Request als **Fakten** (Zahlen, Namen, Flags) festhält, ohne
 *   einen Body zu speichern.
 *
 * ## Die zwei Arme
 *
 * | Arm | MCO | Werkzeuge | Erwartung |
 * |---|---|---|---|
 * | A | aus | `bash` | das Werkzeugergebnis trägt die **rohen** 2026 Byte — **benannt** verglichen: `identical` oder `payload_plus_wall_time_notice` |
 * | B | an | `bash`, `mco_restore_original` | das Werkzeugergebnis trägt einen **V1-Frame** mit Referenz |
 *
 * Die Reihenfolge ist **A zuerst**: das Kontrollergebnis darf nicht unter
 * einem Providerfehler verschwinden. Beide Arme benutzen **denselben**
 * Prompt und **dieselben** Fixture-Bytes (`scripts/tk14-r38-fixture.mjs`);
 * R39 ändert diese Datei **nicht**.
 *
 * ## Der Byte-Vergleich
 *
 * Der Guard speichert **keine** Bodies — er zählt nur Bytes. Der Text des
 * Werkzeugergebnisses steht im **OMP-Session-Journal** (eine Nachricht mit
 * `role: "toolResult"`, dem `toolName` und einem `content`-Block des Typs
 * `text`); von dort holt der Lauf ihn und stellt ihn gegen die Fixture —
 * über die **Produktfunktion** `compareToolResultBytes()`
 * (`packages/mco-adapter-omp/src/tk14-tool-result-bytes.js`).
 *
 * Der Host hängt an ein bash-Ergebnis seinen **eigenen** Zeitvermerk
 * (`\n\nWall time: N.NN seconds`), wenn der Befehl **≥ 1000 ms** gedauert
 * hat. Das ist die **Maschinenlast**, nicht die Nutzlast und nicht MCO. Der
 * Vergleich meldet deshalb **benannt**: `identical` **oder**
 * `payload_plus_wall_time_notice` — beides die rohe Nutzlast, der zweite
 * Zustand **benennt** den Zeitvermerk. **Nichts** wird stillschweigend
 * normalisiert; `different_length` und `different_bytes` bleiben rot.
 *
 * ## Die Confounds (das ist der ehrliche Teil)
 *
 * Arm B bietet **ein Werkzeug mehr** an. `mco_restore_original` ist
 * `loadMode: 'essential'` — der Host bietet es an, sobald MCO läuft, auch
 * wenn `--tools=bash` gesetzt ist. Der Draht-Request von Arm B enthält
 * deshalb **das Schema dieses Werkzeugs**, der von Arm A nicht. Der
 * beobachtete Token-Delta ist damit eine **konservative Untergrenze** des
 * reinen Kompressionseffekts. Die Größe des Schemas wird **offline** aus der
 * Produktdefinition gemessen (`createOmpRestoreToolDefinition`), nie geraten.
 *
 * ## Die Grenzen
 *
 * - **Vier** echte Upstream-Requests insgesamt (2 pro Arm, je Arm ein
 *   eigener Guard ⇒ strukturell erzwungen), **kein** Retry, **kein**
 *   Fallback, **kein** Produktionszugriff, **eigener** Beta-Store.
 * - **Die Routing-Vorprüfung** (Canary auf `127.0.0.1`) läuft **vor** dem
 *   Verbrauch der Freigabe und vor dem ersten echten Request: sie beweist,
 *   dass der Host die `models.yml` benutzt. Ohne diesen Beweis könnte ein
 *   Tippfehler den Request an das **echte** MiniMax schicken.
 * - Ein **Budget-Verweigerung** ist ein **Befund**, kein Produktfehler: der
 *   dritte Request in einem Arm wird **vor** dem Socket abgewiesen. Die
 *   Antwort-Checks sind dann **nicht anwendbar** und stehen in
 *   `notMeasured`.
 * - **Nach dem ersten Providerfehler endet der Arm**: der Guard weist jeden
 *   weiteren Request **vor** dem Socket mit `MCO_R39_UPSTREAM_ERROR` ab (kein
 *   Forward, kein weiterer Upstream-Kontakt) und der Runner startet **keinen**
 *   weiteren Arm. `verdict: FAIL`, `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`.
 * - Die **Urteile**: `PASS` (live, alle Pflicht-Checks grün, kein Arm am
 *   Budget, Tokenvergleich `COMPLETE`), `PARTIAL` (Pflicht-Checks grün, aber
 *   ein Arm am Budget oder der Tokenvergleich `UNKNOWN` — **kein**
 *   Erfolg: `ok` bleibt `false`), `FAIL` (ein Pflicht-Check rot),
 *   `NOT_RUN` (Vorprüfung verweigert) und `LIVE_PATH_OFFLINE` (offline gegen
 *   den Mock — **nie** `PASS`).
 * - Der Key kommt **ausschließlich** aus der Umgebung
 *   (`process.env.MINIMAX_API_KEY`), wird **nie** geloggt, **nie** in das
 *   Journal, **nie** in `argv`, **nie** in die Kind-Umgebung geschrieben.
 *   Das Kind bekommt einen **Platzhalter** unter einem **eigenen** Namen
 *   (`MCO_R39_PLACEHOLDER_KEY`), den die `models.yml` des Kindes in ihrem
 *   `apiKey:`-Feld nennt. `MINIMAX_API_KEY` ist im Kind **entfernt**: so
 *   erreicht ein **verworfener** Provider (der auf sein eingebautes
 *   `api.minimax.io` zurückfällt) **keinen** Key — der Host bricht **vor**
 *   dem Socket ab (gemessen: „No API key found for minimax", null
 *   Requests).
 * - Ein Lauf gegen einen **Mock** ist **kein** `PASS`: er beweist das Gate,
 *   nicht den Provider. Das Urteil lautet dann `LIVE_PATH_OFFLINE`.
 * - Die **Vorprüfung** öffnet **keinen** Socket. Fehlt die Freigabe, der
 *   Key, die Laufzeit oder die Bestätigung, ist das Urteil `NOT_RUN`.
 *
 * ## Nutzung
 *
 *   node scripts/tk14-r39-minimax-live.mjs --status
 *     → die Bindung, ohne Lauf und ohne Socket
 *
 *   node scripts/tk14-r39-minimax-live.mjs --omp <abs>/omp.exe \
 *     --release-file <pfad> --acknowledge-cost
 *     → der Live-Lauf gegen MiniMax (höchstens 4 echte Requests)
 *
 *   node scripts/tk14-r39-minimax-live.mjs --omp <abs>/omp.exe \
 *     --release-file <test-artefakt> --loopback-upstream http://127.0.0.1:<port>
 *     → derselbe Pfad **offline**; nur unter der Testautorität
 *
 * @module scripts/tk14-r39-minimax-live
 */

import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import { sameBetaDirectory } from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { createOmpRestoreToolDefinition } from '../packages/mco-adapter-omp/src/tk12-reference-adapter.js';
import { compareRoundTripBytes, compareToolResultBytes } from '../packages/mco-adapter-omp/src/tk14-tool-result-bytes.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { fingerprintDirectory } from './tk14-r35-local-beta-native.mjs';
import {
  bindingOverlay,
  checkModelIdentity,
  observeModelIdentity,
  providerOf,
  wireModelOf,
} from './tk14-r36-model-identity.mjs';
import { R38_TASK, fixtureText } from './tk14-r38-fixture.mjs';
import { R39_GUARD_CODES, startGuardRelay } from './tk14-r39-guard-relay.mjs';
import {
  R39_AUTHORITIES,
  R39_RELEASE_ARTIFACT,
  R39_RELEASE_ID,
  R39_RELEASE_LEDGER_DIR,
  authorizeLiveRun,
  authorizeOfflineRun,
  consumeMarker,
  readReleasePin,
  releaseStatus,
} from './tk14-r39-release.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** Die **einzige** Erweiterung des Laufs. Sie wird **nicht** verändert. */
const R39_EXTENSION = path.resolve(REPO, 'fixtures/tk14-r39-live-extension.ts');

/** Das Werkzeug, dessen Aufrufe der Runner zählt. */
const R39_RESTORE_TOOL = 'mco_restore_original';

/**
 * Der **Platzhalter**, den das Kind sieht. Der echte Key ist im Kind
 * **nie** vorhanden — er liegt ausschließlich im Guard.
 */
const R39_KEY_PLACEHOLDER = 'mco-r39-placeholder';

/**
 * Der **Name** der Platzhalter-Variablen des Kindes.
 *
 * Er ist **absichtlich** nicht `MINIMAX_API_KEY`: der Host löst den
 * `apiKey:`-Eintrag der `models.yml` **als Env-Namen** auf. Zeigt die
 * `models.yml` auf **diesen** Namen, findet der **eingebaute** Provider
 * (der auf `MINIMAX_API_KEY` hört) **keinen** Key — der Host bricht **vor**
 * dem Socket ab („No API key found for minimax"). Genau das ist der
 * Schutz gegen den **Verwurf** der `models.yml`: ohne `MINIMAX_API_KEY`
 * im Kind kann ein verworfener Provider **keinen** Request nach außen
 * erzeugen (gemessen, §2.4.2).
 */
const R39_PLACEHOLDER_KEY_VARIABLE = 'MCO_R39_PLACEHOLDER_KEY';

/** Das Werkzeug, das der echte Provider erwartet. */
const R39_UPDATE_SUPPRESSION = path.resolve(REPO, 'fixtures/tk14-r17-update-suppression.yml');

/** Die Schema-Kennung des R39-Berichts. */
export const R39_LIVE_SCHEMA = 'mco-r39-minimax-live/v1';

/** Die Version, an die Bericht und Journal gebunden sind. */
export const R39_VERSION = 'R39';

/** Die Schema-Kennung des R39-Journals. */
export const R39_JOURNAL_SCHEMA = 'mco-r39-journal/v1';

/**
 * Die Route: OMPs **eingebauter** `minimax`-Provider, Anthropic-Draht.
 *
 * `accessModel: 'subscription'` heißt: der Key ist derselbe
 * MiniMax-Subscription-Key, flach/quota-basiert — es gibt keinen zweiten
 * Zahlungsweg; die Katalog-Listenpreise sind nur ein hypothetischer
 * Gegenwert, kein Abrechnungsmaß.
 *
 * **Die Bindung des Pins:** der Digest im Freigabeartefakt ist der
 * **SHA-256 des `MINIMAX_API_KEY`-Werts** (ohne führende und abschließende
 * Leerzeichen). Der E3-Review adoptiert damit den **Digest des Keys**, nicht
 * den Key: der Rohwert erreicht weder das Artefakt noch das Journal noch
 * den Report noch die Kommandozeile. Live wird diese Bindung **erzwungen**
 * (`MCO_R39_LIVE_RELEASE_KEY_MISMATCH`).
 *
 * @type {Readonly<object>}
 */
export const R39_ROUTE = Object.freeze({
  model: 'minimax/MiniMax-M3',
  provider: 'minimax',
  wireModelId: 'MiniMax-M3',
  modelId: 'MiniMax-M3',
  endpoint: 'https://api.minimax.io/anthropic/v1/messages',
  accessModel: 'subscription',
  reasoning: true,
  keyVariable: 'MINIMAX_API_KEY',
});

/**
 * Das Budget. Vier echte Requests insgesamt, **zwei** je Arm, **kein**
 * Retry, **kein** Modellwechsel.
 *
 * @type {Readonly<object>}
 */
export const R39_LIVE_BUDGET = Object.freeze({
  providerRequests: 4,
  perArmRequests: 2,
  repeat: 'never',
  automaticRetries: false,
  modelFallback: false,
});

/**
 * Die beiden Arme. **A zuerst**: das Kontrollergebnis darf nicht unter
 * einem Providerfehler verschwinden.
 *
 * @type {ReadonlyArray<Readonly<object>>}
 */
export const R39_ARMS = Object.freeze([
  Object.freeze({
    id: 'A',
    label: 'MCO_OFF',
    v1Enabled: false,
    tools: Object.freeze(['bash']),
  }),
  Object.freeze({
    id: 'B',
    label: 'MCO_ON',
    v1Enabled: true,
    tools: Object.freeze(['bash', 'mco_restore_original']),
  }),
]);

/**
 * Die Dateien, deren Bytes die **R39-Identität** ausmachen.
 *
 * @type {ReadonlyArray<string>}
 */
export const R39_CODE = Object.freeze([
  'scripts/tk14-r39-adopt-release.mjs',
  'scripts/tk14-r39-guard-relay.mjs',
  'scripts/tk14-r39-minimax-live.mjs',
  'scripts/tk14-r39-release.mjs',
  'fixtures/tk14-r39-live-extension.ts',
  'test/tk14-r39-release.test.mjs',
  'test/tk14-r39-guard-relay.test.mjs',
  'test/tk14-r39-minimax-live.test.mjs',
]);

/**
 * Die Pfade, die R39 **benutzt** und deshalb pinnt, ohne sie zu besitzen.
 *
 * `packages/mco-adapter-omp/src/tk12-local-beta-entry.js` existiert in
 * diesem Repository **nicht** (der Live-Einstiegspunkt heißt
 * `tk14-local-beta-entry.js`); sein Digest ist deshalb `null` — ein
 * fehlender Digest ist ein Befund, kein geratener Wert.
 *
 * @type {ReadonlyArray<string>}
 */
const R39_DEPENDENCY_PATHS = Object.freeze([
  'scripts/tk14-r38-fixture.mjs',
  'scripts/tk14-r36-model-identity.mjs',
  'scripts/tk14-r22-isolation.mjs',
  'scripts/tk14-r35-local-beta-native.mjs',
  'scripts/tk14-r39-guard-relay.mjs',
  'scripts/tk14-r39-release.mjs',
  'fixtures/tk14-r39-live-extension.ts',
  'packages/mco-adapter-omp/src/tk12-local-beta-entry.js',
  'packages/mco-adapter-omp/src/tk12-durable-store.js',
  'packages/mco-adapter-omp/src/tk12-local-beta-authority.js',
  'packages/mco-adapter-omp/src/tk14-tool-result-bytes.js',
  'packages/mco-core/src/index.js',
  'packages/mco-config/src/index.js',
]);

/** Die Ablehnungs- und Klassifikationscodes des Laufs. */
export const R39_LIVE_CODES = Object.freeze({
  NO_RELEASE_PIN: 'MCO_R39_LIVE_NO_RELEASE_PIN',
  RELEASE_NOT_LIVE_AUTHORIZED: 'MCO_R39_LIVE_RELEASE_NOT_LIVE_AUTHORIZED',
  RELEASE_DIGEST_MISMATCH: 'MCO_R39_LIVE_RELEASE_DIGEST_MISMATCH',
  RELEASE_KEY_MISMATCH: 'MCO_R39_LIVE_RELEASE_KEY_MISMATCH',
  RELEASE_SPENT: 'MCO_R39_LIVE_RELEASE_SPENT',
  NO_ACKNOWLEDGEMENT: 'MCO_R39_LIVE_COST_NOT_ACKNOWLEDGED',
  NO_RUNTIME: 'MCO_R39_LIVE_RUNTIME_MISSING',
  NO_KEY: 'MCO_R39_LIVE_NO_KEY',
  NO_JOURNAL: 'MCO_R39_LIVE_NO_JOURNAL',
  CHILD_TIMEOUT: 'MCO_R39_LIVE_CHILD_TIMEOUT',
  CHILD_SPAWN_FAILED: 'MCO_R39_LIVE_CHILD_SPAWN_FAILED',
  UPSTREAM_ESCAPED: 'MCO_R39_LIVE_UPSTREAM_ESCAPED',
  USAGE_UNKNOWN: 'MCO_R39_LIVE_USAGE_UNKNOWN',
  IDENTITY: 'MCO_R39_LIVE_IDENTITY',
  CHECKS_FAILED: 'MCO_R39_LIVE_CHECKS_FAILED',
  BUDGET: 'MCO_R39_LIVE_BUDGET',
});

/**
 * Die Fristen. Sie sind Konstanten, damit „begrenzt" eine Zahl hat.
 *
 * @type {Readonly<object>}
 */
export const R39_TIMING = Object.freeze({
  /** Wie lange `close()` auf Drain wartet, bevor es als erzwungen gilt. */
  relayCloseMs: 2_000,
  /** Wie lange ein einzelner Upstream-Request laufen darf. */
  forwardMs: 120_000,
  /** Wie lange nach `SIGTERM` gewartet wird, bevor `SIGKILL` folgt. */
  childKillGraceMs: 2_000,
  /** Die Wachhundfrist des Kindprozesses. */
  childMs: 300_000,
  /** Das Poll-Intervall des Drain-Wächters. */
  pollMs: 10,
  /** Wie viele Bytes vom Kind (stdout+stderr) die Vorprüfung behält. */
  childOutputBytes: 8_000,
});

/** Das dauerhafte Journalverzeichnis. Außerhalb jedes `%TEMP%`-Bereichs. */
export const R39_JOURNAL_DIR = path.join(REPO, '.runtime', 'r39', 'journals');

/**
 * Das Verbrauchsverzeichnis der **Offline**-Marker. Es liegt neben dem
 * Journal, damit ein Testmarker **nie** im Ledger der menschlichen
 * Freigabe landet.
 */
const R39_OFFLINE_LEDGER_DIR = path.join(REPO, '.runtime', 'r39', 'live-runs-offline');

/** Die SHA-256 eines Textes. */
export function sha256Of(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Ein Digest **abgekürzt**: die ersten 16 Hex-Zeichen plus `…`.
 *
 * Der vollständige Digest eines Keys gehört **nicht** in eine Note, einen
 * Report oder ein Journal — er ist der Schlüssel in Verbrauchsform.
 *
 * @param {string|null} digest
 * @returns {string}
 */
function abbreviateDigest(digest) {
  return typeof digest === 'string' && digest.length > 0
    ? `${digest.slice(0, 16)}…`
    : 'none';
}

/**
 * Der Digest einer **einzelnen** Datei. Eine fehlende Datei hat **keinen**
 * Digest — `null`, nie ein geratener Wert.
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
 * Der **R39-Digest**: SHA-256 über Pfad und Bytes jeder Datei in
 * {@link R39_CODE}, in der registrierten Reihenfolge. Eine fehlende Datei
 * zählt mit **leeren** Bytes.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R39_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    const file = path.resolve(REPO, relative);
    hash.update(existsSync(file) ? readFileSync(file) : Buffer.alloc(0));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Die Bytes, die R39 **benutzt** und deshalb pinnt, ohne sie zu besitzen.
 *
 * Die Digests werden **gemessen** (Importzeit), nicht behauptet: eine
 * fehlende Datei hat `null`.
 *
 * @type {ReadonlyArray<{ path: string, sha256: string|null }>}
 */
export const R39_DEPENDENCIES = Object.freeze(
  R39_DEPENDENCY_PATHS.map((relative) => Object.freeze({
    path: relative,
    sha256: fileDigest(relative),
  })),
);

/**
 * Die **Identität** des Restore-Werkzeugs, **offline** gemessen.
 *
 * Die Definition entsteht im Produkt (`createOmpRestoreToolDefinition`),
 * der Guard speichert **keine** Bodies — die Schema-Bytes können also nur
 * offline entstehen. Der `api`-Stub bildet die Zod-Form als JSON ab; ein
 * Stub, der nichts zurückgibt, würde eine wertlose Länge messen.
 *
 * @returns {{ nameBytes: number, descriptionBytes: number, schemaBytes: number, totalBytes: number }|null}
 */
function measureRestoreToolSchema() {
  const zodString = () => ({
    type: 'string',
    optional() { return { type: 'string', optional: true }; },
  });
  const zodNumber = () => ({
    type: 'number',
    optional() { return { type: 'number', optional: true }; },
  });
  const api = {
    registerTool() { /* der Stub registriert nichts */ },
    zod: {
      object(shape) { return { type: 'object', properties: shape }; },
      string: zodString,
      number: zodNumber,
    },
  };
  try {
    const definition = createOmpRestoreToolDefinition(api, async () => ({}), { v1: true });
    if (definition === null || definition === undefined) return null;
    const schemaBytes = Buffer.byteLength(JSON.stringify(definition.parameters ?? null), 'utf8');
    const descriptionBytes = Buffer.byteLength(String(definition.description ?? ''), 'utf8');
    const nameBytes = Buffer.byteLength(String(definition.name ?? ''), 'utf8');
    return {
      nameBytes,
      descriptionBytes,
      schemaBytes,
      totalBytes: nameBytes + descriptionBytes + schemaBytes,
    };
  } catch {
    // Kein geratener Wert: ohne Definition keine Zahl.
    return null;
  }
}

/** Die gemessene Größe des Restore-Werkzeugschemas (offline, Produktdefinition). */
const R39_RESTORE_TOOL_SCHEMA = measureRestoreToolSchema();

/**
 * Die **Lauf-Id**: ein Zeitstempel, die Prozessid und acht Hex-Zeichen.
 *
 * Der Zeitstempel ist ISO — aber ein Doppelpunkt ist unter Windows **kein
 * legaler Dateiname**. Er wird deshalb zu einem Bindestrich: die Lauf-Id
 * bleibt eindeutig und sortierbar, der Dateiname bleibt legal.
 *
 * @returns {string}
 */
function newRunId() {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return `${stamp}-${process.pid}-${randomBytes(4).toString('hex')}`;
}

/**
 * Das **dauerhafte Journal** eines Laufs.
 *
 * Synchron geschrieben (`appendFileSync`): ein Prozess, der über ein Signal
 * endet, schreibt sonst nichts mehr. Ohne Key, ohne Header, ohne Body.
 *
 * @param {object} options
 * @returns {object}
 */
function createJournal({ directory, digest, runId }) {
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${runId}.jsonl`);
  /** @type {object[]} */
  const records = [];
  let seq = 0;
  let degraded = false;

  /**
   * Schreibt **eine** Zeile.
   *
   * @param {string} phase
   * @param {object} [extra]
   * @returns {object}
   */
  function write(phase, extra = {}) {
    seq += 1;
    const record = {
      schema: R39_JOURNAL_SCHEMA,
      version: R39_VERSION,
      implementationDigest: digest,
      runId,
      seq,
      at: new Date().toISOString(),
      phase,
      ...extra,
    };
    try {
      appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8');
      records.push(record);
    } catch {
      // Ein Journal, das nicht schreiben kann, ist **degradiert** — der
      // Bericht sagt es; der Lauf bricht nicht ab.
      degraded = true;
    }
    return record;
  }

  return {
    id: runId,
    file,
    write,
    records,
    read: () => records,
    degraded: () => degraded,
  };
}

/**
 * Die Vorprüfung. Sie öffnet **keinen** Socket: jede Frage wird beantwortet,
 * ohne dass ein Provider erreicht wird.
 *
 * @param {object} options
 * @returns {{ ok: boolean, problems: object[] }}
 */
export function checkLivePreconditions({
  ompExe = null,
  release = null,
  acknowledged = false,
  keyPresent = false,
  keyDigest = null,
  pinnedDigest = null,
  live = true,
  upstreamBaseUrl = null,
  substituteArtefact = false,
  canonicalDigest = null,
  substituteDigest = null,
} = {}) {
  const problems = [];

  if (typeof ompExe !== 'string' || ompExe.length === 0
      || !existsSync(ompExe)
      || path.basename(ompExe).toLowerCase() !== 'omp.exe') {
    problems.push({
      code: R39_LIVE_CODES.NO_RUNTIME,
      note: 'the pinned omp.exe is required and must exist',
    });
  }

  if (release === null || release.ok !== true) {
    problems.push({
      code: R39_LIVE_CODES.NO_RELEASE_PIN,
      note: release?.note ?? 'no release artefact could be read',
    });
  } else {
    const authority = release.pin.authority;
    const authorized = live === true
      ? authorizeLiveRun(authority) === true
      : authorizeOfflineRun(authority) === true;
    if (authorized !== true) {
      problems.push({
        code: R39_LIVE_CODES.RELEASE_NOT_LIVE_AUTHORIZED,
        note: live === true
          ? `the release authority is ${String(authority)}, not e3-human; only a human `
            + 'E3 approval authorizes a live run'
          : `the release authority is ${String(authority)}, not test-authority; the offline `
            + 'path exists only under an explicit test authority',
      });
    }
    if (substituteArtefact === true && authority === R39_AUTHORITIES.HUMAN) {
      // Ein **Ersatzartefakt** darf die menschliche Autorität nicht
      // beanspruchen: sonst könnte jeder ein selbstgeschriebenes Artefakt
      // vorlegen und einen Live-Lauf erzeugen.
      problems.push({
        code: R39_LIVE_CODES.RELEASE_NOT_LIVE_AUTHORIZED,
        note: 'a substitute release artefact may not claim the human authority',
      });
    }
    if (substituteArtefact === true && canonicalDigest !== null
        && canonicalDigest !== substituteDigest) {
      problems.push({
        code: R39_LIVE_CODES.RELEASE_DIGEST_MISMATCH,
        note: 'the substitute release artefact carries another digest than the pinned one',
      });
    }
    // **Die Bindung an genau einen Key.** Der Digest des Artefakts ist der
    // SHA-256 des `MINIMAX_API_KEY`-Werts; live muss der benutzte Key
    // **denselben** Digest haben. Ohne diese Prüfung wäre `e3-human` +
    // *irgendein* Key ein Live-Lauf — die Freigabe wäre an keine
    // Credential gebunden. Für den Offline-Pfad (Testautorität) gilt die
    // Prüfung **nicht**: ein Testartefakt trägt einen beliebigen Digest.
    if (live === true && authority === R39_AUTHORITIES.HUMAN) {
      if (typeof pinnedDigest !== 'string' || !/^[0-9a-f]{64}$/.test(pinnedDigest)) {
        problems.push({
          code: R39_LIVE_CODES.RELEASE_KEY_MISMATCH,
          note: 'the release artefact carries no usable digest',
        });
      } else if (keyDigest !== pinnedDigest) {
        // Beide Digests **abgekürzt**: der ganze Digest und der Key
        // bleiben draußen.
        problems.push({
          code: R39_LIVE_CODES.RELEASE_KEY_MISMATCH,
          note: `the key in use does not match the pinned digest `
            + `(${abbreviateDigest(keyDigest)} vs ${abbreviateDigest(pinnedDigest)})`,
        });
      }
    }
  }

  if (live === true && acknowledged !== true) {
    problems.push({
      code: R39_LIVE_CODES.NO_ACKNOWLEDGEMENT,
      note: 'the operator did not acknowledge the cost (`--acknowledge-cost`)',
    });
  }

  if (keyPresent !== true) {
    problems.push({
      code: R39_LIVE_CODES.NO_KEY,
      note: `${R39_ROUTE.keyVariable} is not in the environment of this process`,
    });
  }

  if (live === true) {
    // Ein **Live**-Lauf darf nur auf die gepinnte Route zeigen. Ein Mock
    // unter `e3-human` wäre kein Beweis, sondern ein verbrauchter Marker.
    const pinned = new URL(R39_ROUTE.endpoint);
    let host = null;
    try {
      host = new URL(upstreamBaseUrl ?? '').origin;
    } catch {
      host = null;
    }
    if (host !== pinned.origin) {
      problems.push({
        code: R39_LIVE_CODES.RELEASE_NOT_LIVE_AUTHORIZED,
        note: `a live run must use ${pinned.origin}; ${String(host)} is not the pinned route`,
      });
    }
  }

  return { ok: problems.length === 0, problems };
}

/**
 * Die `models.yml` — **genau** drei Schlüssel: `baseUrl`, `apiKey` und
 * `compat`.
 *
 * `apiKey:` nennt **den Namen** der Platzhalter-Variablen
 * (`MCO_R39_PLACEHOLDER_KEY`), **nicht** den echten Key: der Host löst den
 * Namen zur Laufzeit auf (gemessen — der Request trug den **Wert** der
 * Variablen). Der eingebaute `minimax`-Provider hört dagegen auf
 * `MINIMAX_API_KEY`; das Kind bekommt diese Variable **nicht** — darum
 * bricht der Host **vor** dem Socket ab, falls die Datei verworfen wird
 * (gemessen, §2.4.2).
 *
 * `models:`, `discovery:` und `modelOverrides:` sind verboten: gemessen
 * entkoppeln sie den Provider vom Loopback, und ein ungültiges
 * `modelOverrides` verwirft die **ganze** Datei — der Request ginge dann an
 * das echte MiniMax. Der einzige Unterschied zwischen der Vorprüfung und
 * dem echten Lauf ist die Portnummer.
 *
 * @param {string} baseUrl
 * @param {object} [options]
 * @param {boolean} [options.invalid] `true` ⇒ die Datei ist **ungültig**
 *   (ein ungültiges `modelOverrides`) ⇒ der Host verwirft sie **ganz**
 *   (gemessen). Das ist der **Test-Naht** des Verwurf-Falls; im
 *   Normalfall ist sie `false`.
 * @returns {string}
 */
function modelsYaml(baseUrl, { invalid = false } = {}) {
  const lines = [
    'providers:',
    '  minimax:',
    `    baseUrl: ${baseUrl}`,
    `    apiKey: ${R39_PLACEHOLDER_KEY_VARIABLE}`,
    '    compat:',
    '      supportsContextManagement: false',
  ];
  if (invalid === true) {
    // Der **Verwurf**: `modelOverrides` ist ein **verbotener** Schlüssel,
    // und `42` ist **kein** Objekt ⇒ OMP verwirft die **ganze** Datei
    // („custom providers disabled") und fällt auf seinen **eingebauten**
    // Provider zurück (gemessen). Der `baseUrl` bleibt der **Loopback**-
    // Adresse — die Datei nennt **keine** fremde Adresse.
    lines.push('    modelOverrides: 42');
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * Die **Kind-Umgebung**: isoliert und **ohne** den echten Key.
 *
 * Der Platzhalter trägt einen **eigenen** Namen
 * (`MCO_R39_PLACEHOLDER_KEY`), und die `models.yml` des Kindes nennt
 * **diesen** Namen. Der echte `MINIMAX_API_KEY` wird **entfernt** — im
 * Live-Lauf steckt er in `process.env` und würde sonst in das Kind
 * gelangen. Das ist der Schutz gegen den **Verwurf** der `models.yml`:
 * fiele die Datei weg, fiele der Provider auf sein **eingebautes** `baseUrl`
 * (`api.minimax.io`) zurück; **ohne** `MINIMAX_API_KEY` im Kind findet er
 * **keinen** Key und bricht **vor** dem Socket ab (gemessen: „No API key
 * found for minimax", **null** Requests).
 *
 * @param {object} options
 * @param {string} options.isolationRoot der isolierte Wurzelbaum
 * @param {string} options.agentDir das `PI_CODING_AGENT_DIR` des Kindes
 * @returns {Record<string, string>}
 */
function childEnvironmentFor({ isolationRoot, agentDir }) {
  const environment = {
    ...isolatedRunEnvironment({ root: isolationRoot }),
    PI_CODING_AGENT_DIR: agentDir,
    // **Nie** der echte Key — das Kind kennt nur den Platzhalter. Der echte
    // Key liegt ausschließlich im Guard.
    [R39_PLACEHOLDER_KEY_VARIABLE]: R39_KEY_PLACEHOLDER,
    NO_COLOR: '1',
  };
  // Der echte Key (im Live-Lauf in `process.env`) darf **nicht** in das
  // Kind: er gehört **ausschließlich** in den Guard.
  for (const key of Object.keys(environment)) {
    if (key.toUpperCase() === R39_ROUTE.keyVariable.toUpperCase()) delete environment[key];
  }
  return environment;
}

/**
 * Die `config.yml` — genau diese drei Blöcke.
 *
 * `providers.cacheRetention: none` ist **global**: MiniMax unterstützt
 * `cache_control` für M3 nicht, und OMPs Selbstheilungs-Retry würde einen
 * **zusätzlichen** Upstream-Request erzeugen — das würde das Budget des
 * Arms auffressen.
 *
 * @returns {string}
 */
function configYaml() {
  return [
    'tools:',
    '  format: native',
    '  xdev: false',
    'providers:',
    '  cacheRetention: none',
    '',
  ].join('\n');
}

/**
 * Prüft eine Adresse auf **Loopback** und gibt sie normalisiert zurück.
 *
 * Der Wächter der Test-Naht: eine Adresse, die **nicht** auf `127.0.0.1`
 * zeigt, wird **niemals** in eine `models.yml` geschrieben. Damit kann die
 * Naht keinen externen Socket erzeugen — sie kann nur **scheitern**.
 *
 * @param {unknown} value
 * @returns {string|null} die Adresse oder `null`, wenn sie **nicht** auf
 *   `127.0.0.1` zeigt
 */
function loopbackBaseUrl(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  /** @type {URL|null} */
  let parsed = null;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.hostname !== '127.0.0.1') return null;
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Die **Routing-Vorprüfung** — der Umleitungsschutz.
 *
 * OMP verwirft eine `models.yml`, die er nicht validieren kann, **als
 * Ganzes**; der Provider fällt dann auf sein eingebautes `baseUrl` zurück
 * und der Request geht an das **echte** `api.minimax.io`. Ein Tippfehler
 * wäre damit ein Produktionszugriff — zweimal beim Messen passiert
 * (401 vom echten MiniMax).
 *
 * Die Vorprüfung beweist deshalb, dass der Host die `models.yml`
 * **benutzt**: ein **Canary** auf `127.0.0.1` zählt die eingehenden POSTs.
 * Der Canary antwortet absichtlich **nicht** mit SSE — für den
 * Routing-Nachweis genügt „der Request kam hier an“.
 *
 * Der Vorprüfungs-Request ist **Loopback** und zählt **nicht** gegen das
 * Budget von vier Upstream-Requests: er erreicht MiniMax nie.
 *
 * ### Die Test-Naht (`providerBaseUrl`)
 *
 * `providerBaseUrl` ist eine **Test-Naht**: sie schreibt **statt** der
 * Canary-Adresse eine andere Adresse in die `models.yml` des Kindes. Sie
 * ist **ausschließlich** über die Programm-API erreichbar (`runR39Live({
 * preflightProviderBaseUrl })`) — die Kommandozeile kennt **keine**
 * Option dafür.
 *
 * Die Naht ist **fail-sicher**:
 *
 * 1. Sie akzeptiert **nur** eine `127.0.0.1`-Adresse. Jede andere Adresse
 *    (auch `api.minimax.io`) wird **abgewiesen** — die Vorprüfung
 *    verschiebt dann **gar nichts** und meldet `routingProved: false`.
 * 2. Sie kann **nie** ein `routingProved` erzwingen: der Canary zählt
 *    weiterhin nur die Requests, die **bei ihm** ankommen. Zeigt die
 *    `models.yml` auf eine andere Adresse, kommt **kein** Request beim
 *    Canary an — die Vorprüfung **scheitert**.
 *
 * Der Naht dient damit genau **einem** Zweck: den **negativen** Fall zu
 * belegen — die fehlgeschlagene Umleitung, die den Lauf **vor** dem
 * Verbrauch der Freigabe und **vor** jedem echten Request abbricht.
 *
 * @param {object} options
 * @param {string} options.ompExe der gepinnte Host
 * @param {number} [options.childMs] die Frist für das Kind
 * @param {number} [options.childKillGraceMs] die Frist zwischen SIGTERM und SIGKILL
 * @param {string|null} [options.providerBaseUrl] **die Test-Naht** — siehe oben
 * @param {boolean} [options.invalidModels] **die zweite Test-Naht**: `true`
 *   ⇒ die `models.yml` des Kindes ist **ungültig** ⇒ der Host verwirft sie
 *   **ganz** und fällt auf seinen **eingebauten** Provider zurück. Die Naht
 *   ist **fail-sicher**: sie kann **nie** ein `routingProved` erzwingen —
 *   der Canary zählt weiterhin nur seine **eigenen** POSTs, und der
 *   verworfene Provider erreicht MiniMax **nicht** (das Kind kennt den
 *   echten `MINIMAX_API_KEY` **nicht**).
 * @returns {Promise<object>}
 */
async function runRedirectPreflight({
  ompExe,
  childMs = 60_000,
  childKillGraceMs = 2_000,
  providerBaseUrl = null,
  invalidModels = false,
}) {
  // Die **Test-Naht** — geprüft **vor** jedem Socket. Eine Adresse, die
  // nicht auf `127.0.0.1` zeigt, wird **nicht** verwendet: die
  // Vorprüfung verschiebt **gar nichts** und scheitert.
  let seamBaseUrl = null;
  if (providerBaseUrl !== null && providerBaseUrl !== undefined) {
    seamBaseUrl = loopbackBaseUrl(providerBaseUrl);
    if (seamBaseUrl === null) {
      return {
        performed: false,
        routingProved: false,
        canaryRequests: 0,
        childExitCode: null,
        childBaseUrl: null,
        childStdout: '',
        childStderr: '',
        note: 'the test seam refuses a non-loopback address — the routing '
          + `check was not performed: ${String(providerBaseUrl).slice(0, 120)}`,
      };
    }
  }

  let posts = 0;
  const server = http.createServer((request, response) => {
    if (request.method === 'POST') posts += 1;
    request.resume();
    request.on('end', () => undefined);
    const body = JSON.stringify({
      type: 'error',
      error: { type: 'canary', message: 'routing check' },
    });
    try {
      response.writeHead(400, {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
      });
      response.end(body);
    } catch {
      // Der Client ist fort.
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve(undefined);
    });
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;

  // Die Adresse, die in die `models.yml` des Kindes geschrieben wird: der
  // Canary — **oder**, über die Test-Naht, eine andere Loopback-Adresse.
  const childBaseUrl = seamBaseUrl ?? `http://127.0.0.1:${port}/anthropic`;

  let root = null;
  let performed = false;
  let childExitCode = null;
  let note = '';
  let childStdout = '';
  let childStderr = '';

  try {
    root = await mkdtemp(path.join(tmpdir(), 'mco-r39-preflight-'));
    const agentDir = path.join(root, 'agent');
    const project = path.join(root, 'project');
    const isolationRoot = path.join(root, 'isolation');
    await mkdir(agentDir, { recursive: true });
    await mkdir(project, { recursive: true });
    await mkdir(isolationRoot, { recursive: true });

    const childEnvironment = childEnvironmentFor({ isolationRoot, agentDir });
    if (existsSync(R39_UPDATE_SUPPRESSION)) childEnvironment.PI_CONFIG_FILES = R39_UPDATE_SUPPRESSION;

    // Die Vorprüfung braucht **keine** Beta: `v1.enabled: false` ⇒ keine
    // Store-Anlage, keine Verlängerung.
    const configFile = resolveConfigPaths({
      platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: project,
    }).global;
    await mkdir(path.dirname(configFile), { recursive: true });
    await writeFile(configFile,
      '{ "v1": { "enabled": false, "mode": "local-beta" } }\n', 'utf8');

    const overlay = bindingOverlay();
    const bindingPath = path.join(agentDir, 'r39-binding.yml');
    await writeFile(bindingPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8');
    await writeFile(path.join(agentDir, 'models.yml'),
      modelsYaml(childBaseUrl, { invalid: invalidModels === true }), 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'), configYaml(), 'utf8');

    const child = spawn(path.resolve(ompExe), [
      '--no-extensions',
      '--no-title',
      '--no-skills',
      `--extension=${R39_EXTENSION}`,
      `--model=${R39_ROUTE.model}`,
      '--approval-mode=yolo',
      '--tools=bash',
      // Die **eigene** Frist des Kindes ist **weiter** als die übliche
      // Wächterfrist (`childMs`, 60 s): sonst kappt der Host die **eigene**
      // Fehlermeldung („Couldn't connect to …") genau dann, wenn sie die
      // Ursache erklärt. Der Wächter bleibt die **einzige** bindende
      // Grenze.
      '--max-time=180',
      `--config=${bindingPath}`,
      '-p',
      'Say OK.',
    ], {
      cwd: project,
      env: childEnvironment,
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    // Das **Gespräch** des Kindes wird **behalten**: es ist der Beleg, dass
    // das Kind ausschließlich die konfigurierte Adresse versucht hat. Es
    // ist **begrenzt** — mehr wird nicht gebraucht und nicht behalten.
    child.stdout?.on('data', (chunk) => {
      if (childStdout.length < R39_TIMING.childOutputBytes) {
        childStdout += chunk.toString('utf8');
      }
    });
    child.stderr?.on('data', (chunk) => {
      if (childStderr.length < R39_TIMING.childOutputBytes) {
        childStderr += chunk.toString('utf8');
      }
    });
    performed = true;

    const closed = await new Promise((resolve) => {
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        resolve(value);
      };
      const watchdog = setTimeout(async () => {
        killTree(child, 'SIGTERM');
        await waitUntil(() => settled, childKillGraceMs);
        killTree(child, 'SIGKILL');
        settle({ code: null, signal: 'SIGKILL' });
      }, childMs);
      watchdog.unref?.();
      child.on('error', () => settle({ code: null, signal: null }));
      child.on('exit', (code) => settle({ code, signal: null }));
    });
    childExitCode = closed.code;
  } catch (error) {
    note = String(error?.message ?? error).slice(0, 200);
  } finally {
    // Der Canary wird **immer** geschlossen, der Baum **immer** entfernt.
    await new Promise((resolve) => {
      server.close(() => resolve(undefined));
      server.closeAllConnections?.();
    });
    if (root !== null) await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }

  const routingProved = performed === true && posts >= 1;
  // Das **Gespräch** des Kindes: der Beleg, **woran** es gescheitert ist.
  const childOutput = `${childStdout}\n${childStderr}`.trim();
  const cause = childOutput === ''
    ? (note !== ''
      ? `the routing check failed: ${note}`
      : 'the host sent no request to the canary: the models.yml was not honoured')
    : 'the host sent no request to the canary: the models.yml was not honoured'
      + ` — the child reported: ${childOutput.slice(0, 1_200)}`;
  return {
    performed,
    routingProved,
    canaryRequests: posts,
    childExitCode,
    // Die Adresse, die in der `models.yml` des Kindes stand — **immer**
    // eine Loopback-Adresse.
    childBaseUrl,
    childStdout: childStdout.slice(0, 4_000),
    childStderr: childStderr.slice(0, 4_000),
    note: routingProved === true
      ? `the host sent ${posts} request(s) to the canary: the models.yml was honoured`
      : cause,
  };
}

/**
 * Der Bericht eines Laufs, der **nicht** gestartet ist.
 *
 * @param {object[]} problems
 * @param {object} [extra]
 * @returns {object}
 */
export function notRunning(problems, extra = {}) {
  return {
    schema: R39_LIVE_SCHEMA,
    version: R39_VERSION,
    at: new Date().toISOString(),
    source: 'live',
    verifiableAsLive: false,
    started: false,
    latencyMs: 0,
    exitCode: null,
    child: null,
    budget: R39_LIVE_BUDGET,
    task: R38_TASK.id,
    preflight: {
      performed: false,
      routingProved: false,
      canaryRequests: 0,
      childExitCode: null,
      childBaseUrl: null,
      childStdout: '',
      childStderr: '',
      note: 'not performed',
    },
    route: {
      model: R39_ROUTE.model,
      provider: R39_ROUTE.provider,
      wireModelId: R39_ROUTE.wireModelId,
      endpoint: R39_ROUTE.endpoint,
      accessModel: R39_ROUTE.accessModel,
      identityOk: false,
      identityProblems: [],
      releasePin: null,
      releaseAuthority: null,
    },
    arms: [],
    comparison: null,
    store: { betaStore: null, productiveUntouched: null, productiveHost: null },
    checks: [],
    notMeasured: [],
    // Die **Ablehnungsgründe**: sie sagen, **warum** kein Lauf entstanden
    // ist — ohne sie wäre ein `NOT_RUN` nicht unterscheidbar von einem
    // Lauf, der nie stattfand.
    problems: problems.map((problem) => ({ code: problem.code, note: problem.note })),
    ok: false,
    verdict: 'NOT_RUN',
    failureCode: problems.length > 0 ? problems[0].code : null,
    ...extra,
  };
}

/**
 * Beendet einen **Prozessbaum**.
 *
 * `child.kill()` erreicht unter Windows nur den direkten Kindprozess; ein
 * Enkel (der `bash`-Werkzeugaufruf des Hosts) würde den Guard offenhalten.
 * `taskkill /T` beendet den Baum. Auf POSIX läuft das Kind in einer eigenen
 * Gruppe, damit `-pid` die Gruppe erreicht.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @param {NodeJS.Signals} [signal]
 * @returns {void}
 */
function killTree(child, signal = 'SIGKILL') {
  if (child === null || child === undefined || child.pid === undefined) return;
  if (process.platform === 'win32') {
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
 * Wartet auf ein Prädikat — **begrenzt**.
 *
 * @param {() => boolean} predicate
 * @param {number} timeoutMs
 * @param {number} [pollMs]
 * @returns {Promise<{ drained: boolean, waitedMs: number }>}
 */
function waitUntil(predicate, timeoutMs, pollMs = R39_TIMING.pollMs) {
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
 * Die Dateien des OMP-Session-Journals unter dem Agenten-Heim.
 *
 * @param {string} agentDir
 * @returns {Promise<string[]>}
 */
async function readSessionFiles(agentDir) {
  const root = path.join(agentDir, 'sessions');
  /** @type {string[]} */
  const files = [];
  const walk = async (directory) => {
    /** @type {import('node:fs').Dirent[]} */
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

/**
 * Der Text einer Assistant-Nachricht.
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

/**
 * Eine Zahl oder `null` — **nie** `0` als Platzhalter für „nicht gemessen".
 *
 * @param {unknown} value
 * @returns {number|null}
 */
function numberOrNull(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Die **Usage** und die **Antwort** aus dem OMP-Session-Journal.
 *
 * Das Journal ist die **zweite**, unabhängige Quelle: sie zählt, was der
 * Host selbst gemessen hat, während der Guard zählt, was auf dem Draht
 * ankam. Beide müssen übereinstimmen, sonst ist die Usage `UNKNOWN`.
 *
 * @param {string[]} sessionFiles
 * @returns {{ usages: object[], answer: string|null }}
 */
function observeSessionUsage(sessionFiles) {
  /** @type {object[]} */
  const usages = [];
  /** @type {string|null} */
  let answer = null;

  for (const content of sessionFiles) {
    for (const line of String(content).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      /** @type {any} */
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const message = entry?.type === 'message'
        ? entry.message
        : (entry?.role !== undefined ? entry : null);
      if (message === null || typeof message !== 'object') continue;
      if (message.role !== 'assistant') continue;

      const usage = message.usage ?? null;
      if (usage !== null && typeof usage === 'object') {
        usages.push({
          input: numberOrNull(usage.input),
          output: numberOrNull(usage.output),
          cacheRead: numberOrNull(usage.cacheRead),
          cacheWrite: numberOrNull(usage.cacheWrite),
          totalTokens: numberOrNull(usage.totalTokens),
        });
      }
      const text = textOfMessage(message);
      if (text.length > 0) answer = text;
    }
  }

  return { usages, answer };
}

/**
 * Die **Werkzeugergebnisse** aus dem OMP-Session-Journal.
 *
 * Der Guard speichert **keine** Bodies — er zählt nur Bytes. Für einen
 * Byte-Vergleich mit **benanntem** Ausgang braucht der Lauf den **Text**,
 * und der einzige Ort, an dem der Host den Text eines Werkzeugergebnisses
 * hinterlässt, ist das Session-Journal: eine Nachricht mit der Rolle
 * `toolResult`, dem Namen des Werkzeugs (`toolName`) und einem
 * `content`-Block des Typs `text`.
 *
 * @param {string[]} sessionFiles
 * @returns {Array<{ toolName: string|null, text: string, bytes: number }>}
 */
function observeToolResults(sessionFiles) {
  /** @type {Array<{ toolName: string|null, text: string, bytes: number }>} */
  const results = [];
  for (const content of sessionFiles) {
    for (const line of String(content).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      /** @type {any} */
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      const message = entry?.type === 'message'
        ? entry.message
        : (entry?.role !== undefined ? entry : null);
      if (message === null || typeof message !== 'object') continue;
      if (message.role !== 'toolResult') continue;
      const text = textOfMessage(message);
      results.push({
        toolName: typeof message.toolName === 'string' ? message.toolName : null,
        text,
        bytes: Buffer.byteLength(text, 'utf8'),
      });
    }
  }
  return results;
}

/**
 * Das **Nutzlast-Werkzeugergebnis** eines Arms: das größte Ergebnis des
 * Werkzeugs `bash` — das Werkzeug, das die Fixture gelesen hat. Gibt es
 * kein `bash`-Ergebnis, gilt das größte überhaupt.
 *
 * @param {Array<{ toolName: string|null, text: string, bytes: number }>} toolResults
 * @returns {{ toolName: string|null, text: string, bytes: number }|null}
 */
function payloadCandidate(toolResults) {
  const bash = toolResults.filter((entry) => entry.toolName === 'bash');
  const pool = bash.length > 0 ? bash : toolResults;
  /** @type {{ toolName: string|null, text: string, bytes: number }|null} */
  let best = null;
  for (const entry of pool) {
    if (best === null || entry.bytes > best.bytes) best = entry;
  }
  return best;
}

/**
 * Der **benannte** Vergleich des Nutzlast-Werkzeugergebnisses gegen die
 * Fixture.
 *
 * Die Produktfunktion `compareToolResultBytes()` unterscheidet vier
 * **benannte** Zustände. Der Host hängt an ein bash-Ergebnis seinen
 * eigenen Zeitvermerk (`\n\nWall time: N.NN seconds`), wenn der Befehl
 * ≥ 1000 ms gedauert hat — das ist die **Maschinenlast**, nicht die
 * Nutzlast. Der Zustand `payload_plus_wall_time_notice` **benennt** diesen
 * Unterschied; er wird nicht stillschweigend weg-normalisiert.
 *
 * @param {Array<{ toolName: string|null, text: string, bytes: number }>} toolResults
 * @param {string} payload
 * @returns {{ status: string, bytes: number, payloadBytes: number, reason: string, toolName: string|null }}
 */
export function compareArmPayload(toolResults, payload) {
  const candidate = payloadCandidate(toolResults);
  if (candidate === null) {
    return {
      status: 'not_measurable',
      bytes: 0,
      payloadBytes: Buffer.byteLength(payload ?? '', 'utf8'),
      reason: 'the session journal carries no tool result — the comparison could not be made',
      toolName: null,
    };
  }
  const comparison = compareToolResultBytes(candidate.text, payload);
  return { ...comparison, toolName: candidate.toolName };
}

/**
 * Ob ein benannter Vergleich die **vollständige** Nutzlast belegt.
 *
 * `identical` und `payload_plus_wall_time_notice` sind **beide** eine
 * vollständige Nutzlast: der zweite Zustand enthält **nur** den
 * Zeitvermerk des Hosts zusätzlich, und der wird benannt.
 *
 * @param {{ status: string }|null|undefined} comparison
 * @returns {boolean}
 */
export function payloadIsComplete(comparison) {
  return comparison?.status === 'identical'
    || comparison?.status === 'payload_plus_wall_time_notice';
}

/**
 * Die **Referenz** des V1-Rahmens: `[mco-ref:<contentId>:<kind>:<size>:<session>:<authority>]`.
 *
 * Die `contentId` ist der **Inhaltsadress** des persistierten Originals —
 * der Store nennt das persistierte Original so. Damit lässt sich prüfen,
 * ob der Store das Original noch hält.
 *
 * @param {string} text
 * @returns {{ contentId: string, kind: string, sizeBytes: number }|null}
 */
function parseMcoReference(text) {
  const match = /\[mco-ref:([0-9a-f]{64}):([A-Za-z0-9._-]{1,64}):(\d{1,12}):/.exec(String(text ?? ''));
  if (match === null) return null;
  return {
    contentId: match[1],
    kind: match[2],
    sizeBytes: Number(match[3]),
  };
}

/**
 * Das **persistierte Original** aus dem Store — wenn er es noch hält.
 *
 * Der Store legt jedes Original als **Envelope** ab: der Dateiname ist die
 * Namespace-Id des Eintrags, das Feld `contentId` ist der Inhaltsadress
 * des Originals, und `content` trägt die Bytes (Base64). Beim Sessionende
 * räumt der Store den Namespace auf — dann ist das Original **nicht mehr
 * messbar**, und das wird **benannt**, nicht behauptet.
 *
 * @param {string|null} storeDirectory
 * @param {string} contentId
 * @returns {Promise<string|null>}
 */
async function readPersistedOriginal(storeDirectory, contentId) {
  if (typeof storeDirectory !== 'string' || storeDirectory.length === 0) return null;
  /** @type {import('node:fs').Dirent[]} */
  let entries = [];
  try {
    entries = await readdir(storeDirectory, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const raw = await readFile(path.join(storeDirectory, entry.name), 'utf8').catch(() => '');
    if (raw.length === 0) continue;
    /** @type {any} */
    let envelope = null;
    try {
      envelope = JSON.parse(raw);
    } catch {
      continue;
    }
    if (envelope?.contentId !== contentId) continue;
    if (typeof envelope?.content !== 'string') continue;
    const bytes = Buffer.from(envelope.content, 'base64');
    if (bytes.length === 0) continue;
    return bytes.toString('utf8');
  }
  return null;
}

/**
 * Der **benannte** Vergleich des Restore-Ergebnisses.
 *
 * Zwei Vergleiche, zwei Aussagen:
 *
 * | Vergleich | Frage |
 * |---|---|
 * | `payload` | ist der Restore die Nutzlast (gegebenenfalls **plus** der Zeitvermerk)? |
 * | `roundTrip` | ist der Restore **genau** das, was der Store hält? |
 *
 * Der Roundtrip hat **keine** Toleranz: der Restore liefert, was persistiert
 * wurde. Fehlt das persistierte Original (der Store räumt den Namespace am
 * Sessionende auf), ist der Roundtrip **nicht messbar** — und das wird so
 * gesagt, statt eine Gleichheit zu behaupten, die nicht gemessen wurde.
 *
 * @param {Array<{ toolName: string|null, text: string, bytes: number }>} toolResults
 * @param {string} payload
 * @param {string|null} persisted
 * @returns {object}
 */
export function compareArmRestore(toolResults, payload, persisted) {
  const restored = toolResults.find((entry) => entry.toolName === R39_RESTORE_TOOL);
  if (restored === undefined) {
    return {
      measured: false,
      payload: null,
      roundTrip: null,
      note: 'the session journal carries no restore result — the restore was not observed',
    };
  }
  const payloadComparison = compareToolResultBytes(restored.text, payload);
  const roundTrip = persisted === null
    ? {
      status: 'not_measurable',
      bytes: restored.bytes,
      persistedBytes: null,
      reason: 'the store does not hold the persisted original any more — '
        + 'the round trip could not be measured',
    }
    : compareRoundTripBytes(restored.text, persisted);
  return {
    measured: true,
    payload: payloadComparison,
    roundTrip,
    note: 'the restore result stands in the session journal',
  };
}

/**
 * Die Usage eines Requests aus **beiden** Quellen, klassifiziert.
 *
 * `COMPLETE` nur, wenn der Guard **und** das Session-Journal denselben
 * Request kennen und **dieselben** Zahlen tragen. Fehlt eine Quelle oder
 * weichen die Zahlen ab, ist die Usage `UNKNOWN` — und `UNKNOWN` ist ein
 * Ergebnis, keine Auslassung.
 *
 * @param {object|null} guardRecord
 * @param {object|null} sessionUsage
 * @returns {object}
 */
function classifyRequestUsage(guardRecord, sessionUsage) {
  const guard = guardRecord !== null
    && guardRecord?.usage?.known === true
    && numberOrNull(guardRecord.usage.inputTokens) !== null
    ? guardRecord.usage
    : null;
  const session = sessionUsage !== null && numberOrNull(sessionUsage?.input) !== null
    ? sessionUsage
    : null;

  const base = {
    guard: guard === null ? null : {
      inputTokens: guard.inputTokens,
      outputTokens: guard.outputTokens,
      cacheReadTokens: guard.cacheReadTokens,
    },
    session: session === null ? null : {
      input: session.input,
      output: session.output,
      cacheRead: session.cacheRead,
    },
  };

  if (guard === null || session === null) {
    return {
      ...base,
      classification: 'UNKNOWN',
      reason: guard === null
        ? 'the guard measured no usage for this request'
        : 'the session journal measured no usage for this request',
    };
  }
  const equal = guard.inputTokens === session.input
    && guard.outputTokens === session.output
    && (guard.cacheReadTokens ?? 0) === (session.cacheRead ?? 0);
  if (equal !== true) {
    return { ...base, classification: 'UNKNOWN', reason: 'the two sources disagree' };
  }
  return { ...base, classification: 'COMPLETE', reason: null };
}

/**
 * Das **Beta-Lebenszyklus-Protokoll** der Erweiterung.
 *
 * @param {string} agentDir
 * @returns {Promise<object>}
 */
async function readBetaLifecycle(agentDir) {
  const file = path.join(agentDir, 'tk14-r39-beta-lifecycle.jsonl');
  const content = await readFile(file, 'utf8').catch(() => '');
  /** @type {any[]} */
  const entries = [];
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{')) continue;
    try {
      entries.push(JSON.parse(trimmed));
    } catch {
      // Eine kaputte Zeile ist ein Befund, kein Absturz.
    }
  }
  const installed = entries.find((entry) => entry?.ev === 'installed') ?? null;
  const session = entries.find((entry) => entry?.ev === 'session-start') ?? null;
  return {
    installed: installed?.ok === true,
    admitted: session?.admitted === true,
    opened: session?.opened === true,
    registered: session?.registered === true,
    v1: session?.v1 === true,
    code: typeof installed?.code === 'string' ? installed.code : null,
    storeDirectory: typeof installed?.storeDirectory === 'string' ? installed.storeDirectory : null,
    records: entries.length,
  };
}

/**
 * Die Messung **eines** Arms.
 *
 * @param {object} guard
 * @param {object[]} sessionFiles
 * @returns {object}
 */
function measureArm(guard, sessionFiles) {
  const records = guard.records;
  const forwarded = records.filter((record) => record.forwarded === true);
  const refusals = records
    .filter((record) => typeof record.refusal === 'string' && record.refusal.length > 0)
    .map((record) => ({ n: record.n, code: record.refusal }));

  const toolNames = [];
  for (const record of records) {
    for (const name of record.toolNames ?? []) {
      if (!toolNames.includes(name)) toolNames.push(name);
    }
  }

  const sum = (key) => records.reduce((total, record) => total + (record[key] ?? 0), 0);

  const session = observeSessionUsage(sessionFiles);
  const usage = records.map((record, index) => ({
    index,
    n: record.n,
    ...classifyRequestUsage(record, session.usages[index] ?? null),
  }));

  const identity = observeModelIdentity(sessionFiles);
  // Die **Texte** der Werkzeugergebnisse — aus dem Session-Journal. Sie
  // bleiben intern: der Report trägt den **Vergleich**, nicht die Nutzlast.
  const toolResults = observeToolResults(sessionFiles);

  return {
    requests: {
      incoming: records.length,
      forwarded: forwarded.length,
      refusals,
      upstreamStatuses: records.map((record) => record.upstreamStatus),
      models: records.map((record) => record.model),
    },
    usage: {
      known: usage.length > 0 && usage.every((entry) => entry.classification === 'COMPLETE'),
      classification: usage.length > 0 && usage.every((entry) => entry.classification === 'COMPLETE')
        ? 'COMPLETE'
        : 'UNKNOWN',
      requests: usage,
      unknown: usage.filter((entry) => entry.classification !== 'COMPLETE').length,
      measured: usage.filter((entry) => entry.classification === 'COMPLETE').length,
    },
    toolCalls: {
      assistantToolUseCount: sum('assistantToolUseCount'),
      toolNames,
      toolResultCount: sum('toolResultCount'),
      restoreCalls: sum('restoreCalls'),
      toolResultBytes: sum('toolResultBytes'),
      toolResultBytesByRequest: records.map((record) => record.toolResultBytes ?? 0),
      publishedBytes: sum('publishedBytes'),
      publishedBytesByRequest: records.map((record) => record.publishedBytes ?? 0),
      frameSeen: records.some((record) => record.frameSeen === true),
      referenceSeen: records.some((record) => record.referenceSeen === true),
      assistantTextBytes: sum('assistantTextBytes'),
      requestBytes: records.map((record) => record.requestBytes),
    },
    answer: {
      text: session.answer === null ? null : session.answer.slice(0, 2000),
      truncated: session.answer !== null && session.answer.length > 2000,
      empty: session.answer === null,
      solved: typeof session.answer === 'string'
        && session.answer.includes('svc-003')
        && session.answer.includes('svc-017'),
    },
    identity: {
      observed: identity.observed,
      models: identity.models,
      fallbacks: identity.fallbacks,
    },
    // Die **Texte** der Werkzeugergebnisse. Sie sind **intern**: der Report
    // trägt den benannten Vergleich, nicht die Nutzlast selbst.
    toolResults,
  };
}

/**
 * Die **Klassifikation** eines Fehlschlags, aus den **Messungen**.
 *
 * @param {object[]} checks
 * @param {object[]} arms
 * @returns {string}
 */
function classifyFailure(checks, arms) {
  const failed = new Set(checks.filter((check) => check.ok !== true).map((check) => check.id));
  if (arms.some((arm) => arm.child?.timedOut === true)) return R39_LIVE_CODES.CHILD_TIMEOUT;
  if (arms.some((arm) => arm.child?.spawnFailed === true)) return R39_LIVE_CODES.CHILD_SPAWN_FAILED;
  if (arms.some((arm) => arm.requests?.refusals?.some((refusal) => refusal.code === R39_GUARD_CODES.UPSTREAM))) {
    return R39_LIVE_CODES.UPSTREAM_ESCAPED;
  }
  if (failed.has('the-provider-budget-was-not-exceeded')
      || failed.has('arm-a-stayed-within-its-per-arm-budget')
      || failed.has('arm-b-stayed-within-its-per-arm-budget')) {
    return R39_LIVE_CODES.BUDGET;
  }
  if (failed.has('the-resolved-model-identity-is-the-expected-one')) return R39_LIVE_CODES.IDENTITY;
  if (failed.has('the-token-comparison-was-measured')
      || failed.has('the-usage-was-measured-in-both-arms')) {
    return R39_LIVE_CODES.USAGE_UNKNOWN;
  }
  return R39_LIVE_CODES.CHECKS_FAILED;
}

/**
 * Führt **einen** Arm aus: Verzeichnisse, Konfiguration, Guard, Kind.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
async function runArm({
  arm,
  runId,
  journalDir,
  journal,
  upstreamBaseUrl,
  apiKey,
  ompExe,
  maxTimeSeconds,
  childMs,
  childKillGraceMs,
  relayCloseMs,
  forwardMs,
}) {
  const root = await mkdtemp(path.join(tmpdir(), `mco-r39-live-${arm.id}-`));
  const agentDir = path.join(root, 'agent');
  const project = path.join(root, 'project');
  const betaStore = path.join(root, 'beta-store');
  const isolationRoot = path.join(root, 'isolation');

  await mkdir(agentDir, { recursive: true });
  await mkdir(project, { recursive: true });
  await mkdir(isolationRoot, { recursive: true });
  if (arm.v1Enabled === true) await mkdir(betaStore, { recursive: true });

  // **Dieselben** Bytes in **beiden** Armen: sonst wären die Berichte
  // nicht vergleichbar.
  const original = fixtureText();
  await writeFile(path.join(project, R38_TASK.file), original, 'utf8');

  const productiveHost = defaultOriginalStoreDirectory();
  const productiveBefore = fingerprintDirectory(productiveHost);

  const childEnvironment = childEnvironmentFor({ isolationRoot, agentDir });
  if (arm.v1Enabled === true) childEnvironment.MCO_R39_BETA_STORE_DIR = betaStore;
  if (existsSync(R39_UPDATE_SUPPRESSION)) childEnvironment.PI_CONFIG_FILES = R39_UPDATE_SUPPRESSION;

  // Die globale `config.jsonc` des **isolierten** Heims. Sie ist die
  // einzige Aktivierung des MCO — kein Laboratoriumsmerkmal.
  const configFile = resolveConfigPaths({
    platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: project,
  }).global;
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile,
    // Das **selektive Fenster** steht hier ausdrücklich: die Fixture
    // dieses Laufs ist 2026 Byte und damit **kleiner** als das
    // Produktfenster (4 KiB). Der Lauf misst den Kompressions- und den
    // Restorpfad, also verlangt er diese Pfade ausdrücklich. Ein
    // Laborlauf darf das Fenster nur **verkleinern** — das Produktfenster
    // selbst bleibt 4 KiB.
    `{ "v1": { "enabled": ${arm.v1Enabled === true ? 'true' : 'false'}, "mode": "local-beta",`
    + ' "selective": { "minBytes": 1024 } } }\n',
    'utf8');

  // Die **Überlagerung** des Hosts: kein Retry, kein Modellwechsel. Sie ist
  // eine **prozesslokale** Datei (`--config`) und berührt die globale
  // Installation nicht.
  const overlay = bindingOverlay();
  const bindingPath = path.join(agentDir, 'r39-binding.yml');
  await writeFile(bindingPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8');

  /** @type {object|null} */
  let guard = null;
  /** @type {object|null} */
  let child = null;
  let closed = { code: null, signal: null, timedOut: false, spawnFailed: false };
  let relayShutdown = { closed: false, forced: false, waitedMs: 0 };
  let stdout = '';
  let stderr = '';
  let startedAt = Date.now();
  let failure = null;

  journal.write({ phase: 'arm-start', arm: arm.id, label: arm.label, v1Enabled: arm.v1Enabled });

  try {
    guard = await startGuardRelay({
      upstreamBaseUrl,
      apiKey,
      maxUpstreamRequests: R39_LIVE_BUDGET.perArmRequests,
      journalPath: path.join(journalDir, `${runId}-arm-${arm.id}-guard.jsonl`),
      forwardTimeoutMs: forwardMs,
    });

    // Die `models.yml` bindet den **eingebauten** `minimax`-Provider auf den
    // Guard: genau zwei Schlüssel, kein `models:`, kein `discovery:`, kein
    // `modelOverrides:`.
    await writeFile(path.join(agentDir, 'models.yml'), modelsYaml(guard.baseUrl), 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'), configYaml(), 'utf8');

    const argv = [
      '--no-extensions',
      '--no-title',
      '--no-skills',
      `--extension=${R39_EXTENSION}`,
      `--model=${R39_ROUTE.model}`,
      '--approval-mode=yolo',
      `--tools=${arm.tools.join(',')}`,
      `--max-time=${maxTimeSeconds}`,
      `--config=${bindingPath}`,
      '-p',
      R38_TASK.prompt,
    ];

    startedAt = Date.now();
    child = spawn(path.resolve(ompExe), argv, {
      cwd: project,
      env: childEnvironment,
      // Eigene Prozessgruppe: nur so erreicht ein Abbruch auch die Enkel.
      detached: process.platform !== 'win32',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout?.on('data', (chunk) => { stdout += chunk.toString('utf8').slice(0, 65536); });
    child.stderr?.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 8192); });

    journal.write({ phase: 'child-start', arm: arm.id, pid: child.pid ?? null, childMs });

    closed = await new Promise((resolve) => {
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(watchdog);
        resolve(value);
      };
      const watchdog = setTimeout(async () => {
        // **Ein Timeout ist ein Befund, kein zweiter Versuch.** Der Baum wird
        // beendet; ein Providerrequest entsteht dadurch nicht.
        journal.write({ phase: 'child-timeout', arm: arm.id, pid: child.pid ?? null });
        killTree(child, 'SIGTERM');
        await waitUntil(() => settled, childKillGraceMs);
        killTree(child, 'SIGKILL');
        settle({ code: null, signal: 'SIGKILL', timedOut: true, spawnFailed: false });
      }, childMs);
      watchdog.unref?.();
      child.on('error', (error) => {
        journal.write({
          phase: 'child-error',
          arm: arm.id,
          error: String(error?.message ?? error).slice(0, 200),
        });
        settle({ code: null, signal: null, timedOut: false, spawnFailed: true });
      });
      child.on('exit', (code, signal) => {
        settle({ code, signal, timedOut: false, spawnFailed: false });
      });
    });

    journal.write({
      phase: 'child-exit',
      arm: arm.id,
      exitCode: closed.code,
      signal: closed.signal,
      timedOut: closed.timedOut === true,
    });
  } catch (error) {
    failure = String(error?.message ?? error).slice(0, 300);
    journal.write({ phase: 'arm-error', arm: arm.id, error: failure });
  } finally {
    // Der Guard wird **immer** geschlossen — auch nach einem Fehler.
    if (guard !== null) {
      const closeStarted = Date.now();
      let forced = false;
      await Promise.race([
        guard.close().then(() => undefined),
        new Promise((resolve) => {
          const timer = setTimeout(() => { forced = true; resolve(undefined); }, relayCloseMs);
          timer.unref?.();
        }),
      ]);
      relayShutdown = {
        closed: true,
        forced,
        waitedMs: Date.now() - closeStarted,
        records: guard.records.length,
      };
      journal.write({ phase: 'guard-closed', arm: arm.id, ...relayShutdown });
    }
  }

  const productiveAfter = fingerprintDirectory(productiveHost);
  const sessionFiles = await readSessionFiles(agentDir);
  const measurement = guard === null
    ? {
      requests: { incoming: 0, forwarded: 0, refusals: [], upstreamStatuses: [], models: [] },
      usage: { known: false, classification: 'UNKNOWN', requests: [], unknown: 0, measured: 0 },
      toolCalls: {
        assistantToolUseCount: 0,
        toolNames: [],
        toolResultCount: 0,
        restoreCalls: 0,
        toolResultBytes: 0,
        toolResultBytesByRequest: [],
        publishedBytes: 0,
        publishedBytesByRequest: [],
        frameSeen: false,
        referenceSeen: false,
        assistantTextBytes: 0,
        requestBytes: [],
      },
      answer: { text: null, truncated: false, empty: true, solved: false },
      identity: { observed: false, models: [], fallbacks: [] },
      toolResults: [],
    }
    : measureArm(guard, sessionFiles);

  const identityCheck = checkModelIdentity({
    identity: { observed: measurement.identity.observed, models: measurement.identity.models, fallbacks: measurement.identity.fallbacks },
    expected: R39_ROUTE.model,
    toolsDeclared: true,
    overlay,
  });

  const beta = arm.v1Enabled === true
    ? await readBetaLifecycle(agentDir)
    : {
      installed: false,
      admitted: false,
      opened: false,
      registered: false,
      v1: false,
      code: null,
      storeDirectory: null,
      records: 0,
    };

  const originalBytes = Buffer.byteLength(original, 'utf8');
  // Der **benannte** Vergleich des Nutzlast-Werkzeugergebnisses gegen die
  // Fixture. Der Text kommt aus dem **Session-Journal** — der Guard
  // speichert keine Bodies, er zählt nur Bytes. Der Vergleich nennt seinen
  // Ausgang: `identical` oder `payload_plus_wall_time_notice` (der Host
  // hängt den eigenen Zeitvermerk an, wenn der Befehl ≥ 1000 ms dauerte).
  const payloadComparison = compareArmPayload(measurement.toolResults, original);
  // Das **persistierte Original**: der V1-Rahmen nennt es über seinen
  // Inhaltsadress. Am Sessionende räumt der Store den Namespace auf — dann
  // ist der Roundtrip **nicht messbar**, und das wird so gesagt.
  const reference = parseMcoReference(payloadCandidate(measurement.toolResults)?.text ?? '');
  const persisted = reference === null
    ? null
    : await readPersistedOriginal(
      arm.v1Enabled === true ? betaStore : null,
      reference.contentId,
    );
  const restoreComparison = compareArmRestore(measurement.toolResults, original, persisted);
  // Ein **Restore-Nachweis**: der benannte Vergleich, wenn der Restore im
  // Session-Journal steht; sonst — und das ist eine **Größenmessung**, keine
  // Gleichheit — die Größe des Werkzeugergebnisses.
  const restoreAttempted = measurement.toolCalls.restoreCalls > 0;
  const restoreCompleted = restoreAttempted === true
    && (restoreComparison.measured === true
      ? payloadIsComplete(restoreComparison.payload)
      : measurement.toolCalls.toolResultBytesByRequest.some((bytes) => bytes >= originalBytes));
  const budgetExhausted = measurement.requests.refusals
    .some((refusal) => refusal.code === R39_GUARD_CODES.BUDGET);

  const report = {
    id: arm.id,
    label: arm.label,
    v1Enabled: arm.v1Enabled,
    tools: arm.tools.slice(),
    requests: measurement.requests,
    refusals: measurement.requests.refusals.map((refusal) => refusal.code),
    budgetExhausted,
    // **Der Providerfehler in diesem Arm**: der Arm trägt eine
    // UPSTREAM-Ablehnung. Er ist damit der Arm, nach dem der Lauf endet.
    upstreamError: measurement.requests.refusals
      .some((refusal) => refusal.code === R39_GUARD_CODES.UPSTREAM),
    // **Der Lauf wurde nach diesem Arm beendet** — vom Arm-Loop gesetzt,
    // wenn dieser Arm den Providerfehler trug.
    abortedAfterUpstreamError: false,
    restoreAttempted,
    restoreCompleted,
    usage: measurement.usage,
    toolCalls: measurement.toolCalls,
    payloadComparison,
    restoreComparison,
    answer: measurement.answer,
    mco: {
      ...beta,
      betaStoreIsProductive: beta.storeDirectory === null
        ? null
        : sameBetaDirectory(beta.storeDirectory, defaultOriginalStoreDirectory()),
    },
    identity: {
      ...measurement.identity,
      ok: identityCheck.ok,
      problems: identityCheck.detail.problems,
      expected: R39_ROUTE.model,
      expectedProvider: providerOf(R39_ROUTE.model),
      expectedWireModel: wireModelOf(R39_ROUTE.model),
    },
    relayShutdown,
    child: {
      exitCode: closed.code,
      signal: closed.signal ?? null,
      timedOut: closed.timedOut === true,
      spawnFailed: closed.spawnFailed === true,
    },
    store: {
      betaStore: arm.v1Enabled === true ? betaStore : null,
      productiveHost,
      productiveUntouched: productiveBefore.digest === productiveAfter.digest
        && productiveBefore.entries === productiveAfter.entries,
    },
    stdout: stdout.slice(0, 2000),
    stderr: stderr.slice(0, 2000),
    failure,
    latencyMs: Date.now() - startedAt,
  };

  journal.write({
    phase: 'arm-end',
    arm: arm.id,
    requests: report.requests.incoming,
    forwarded: report.requests.forwarded,
    solved: report.answer.solved,
  });

  return {
    report,
    cleanup: async () => {
      try {
        await rm(root, { recursive: true, force: true });
        return { removed: true, error: null };
      } catch (error) {
        return { removed: false, error: String(error?.message ?? error).slice(0, 200) };
      }
    },
  };
}

/**
 * Führt den **R39-Lauf** aus.
 *
 * @param {object} [options]
 * @param {string} [options.ompExe] der gepinnte `omp.exe`
 * @param {string} [options.upstreamBaseUrl] der echte Upstream ohne `/anthropic`
 * @param {boolean} [options.live] `true` = Live-Lauf, `false` = Loopback
 * @param {string|null} [options.releaseFile] der Pfad des Freigabeartefakts
 * @param {boolean} [options.acknowledgedCost] die Kostenbestätigung
 * @param {string|null} [options.apiKey] der Key — sonst aus der Umgebung
 * @param {string|null} [options.journalDir] das dauerhafte Journalverzeichnis
 * @param {string|null} [options.releaseDir] das Verbrauchsverzeichnis der Freigabe
 * @param {number} [options.preflightMs] die Frist des Kindes in der Vorprüfung
 * @param {string|null} [options.preflightProviderBaseUrl] **die Test-Naht**
 *   der Routing-Vorprüfung — **ausschließlich** über die Programm-API
 *   erreichbar: sie schreibt **statt** der Canary-Adresse eine **andere
 *   Loopback-Adresse** in die `models.yml` des Kindes. Sie kann **nie** ein
 *   `routingProved` erzwingen — sie kann nur **scheitern** (siehe
 *   `runRedirectPreflight`). Die Kommandozeile kennt **keine** Option dafür.
 * @param {boolean} [options.preflightInvalidModels] **die zweite Test-Naht**
 *   der Routing-Vorprüfung — **ausschließlich** über die Programm-API
 *   erreichbar: `true` ⇒ die `models.yml` des Kindes ist **ungültig** ⇒
 *   der Host verwirft sie **ganz** und fällt auf seinen **eingebauten**
 *   Provider zurück. Sie kann **nie** ein `routingProved` erzwingen — sie
 *   kann nur **scheitern** (siehe `runRedirectPreflight`).
 * @returns {Promise<object>}
 */
export async function runR39Live(options = {}) {
  const live = options.live !== false;
  const upstreamBaseUrl = options.upstreamBaseUrl ?? 'https://api.minimax.io';
  const acknowledgedCost = options.acknowledgedCost === true;
  const journalDir = options.journalDir ?? R39_JOURNAL_DIR;
  const ompExe = options.ompExe ?? null;
  const releaseFile = options.releaseFile ?? null;

  // Der Key kommt **ausschließlich** aus der Umgebung. Die Option existiert
  // nur für den **Offline**-Pfad, wo es einen Platzhalter gibt.
  const rawKey = typeof options.apiKey === 'string' && options.apiKey.length > 0
    ? options.apiKey
    : (process.env[R39_ROUTE.keyVariable] ?? null);
  // **Einmal** normalisieren: getrimmt. Diese Form ist sowohl das Material
  // für den **Guard** als auch das Material für den **Digest** — zwei
  // Formen desselben Keys wären zwei verschiedene Bindungen.
  const apiKey = typeof rawKey === 'string' ? rawKey.trim() : null;
  const keyPresent = typeof apiKey === 'string' && apiKey.length > 0;
  // Der Digest des **benutzten** Keys. Er verlässt diese Datei nur als
  // Vergleichswert — nie als Teil eines Reports oder eines Journals.
  const keyDigest = keyPresent === true ? sha256Of(apiKey) : null;

  const release = readReleasePin({ repo: REPO, file: releaseFile });
  const canonical = path.resolve(REPO, R39_RELEASE_ARTIFACT);
  const substitute = releaseFile !== null && path.resolve(releaseFile) !== canonical;
  const canonicalDigest = fileDigest(path.relative(REPO, canonical));
  const substituteDigest = release.pin.tokenSha256;

  const checked = checkLivePreconditions({
    ompExe,
    release,
    acknowledged: acknowledgedCost,
    keyPresent,
    keyDigest,
    pinnedDigest: release.pin.tokenSha256,
    live,
    upstreamBaseUrl,
    substituteArtefact: substitute,
    canonicalDigest,
    substituteDigest,
  });

  const digest = implementationDigest();

  // **Vor** allem anderen: das Journal. Ohne Journal kein Lauf.
  /** @type {object|null} */
  let journal = null;
  try {
    journal = createJournal({ directory: journalDir, digest, runId: newRunId() });
    journal.write({ phase: 'start', live, upstreamBaseUrl });
  } catch (error) {
    return notRunning([{
      code: R39_LIVE_CODES.NO_JOURNAL,
      note: `the durable journal could not be created: ${String(error?.message ?? error)}`,
    }], { source: live ? 'live' : 'live-path-offline' });
  }

  const journalNote = {
    journal: { id: journal.id, file: journal.file },
    source: live ? 'live' : 'live-path-offline',
  };

  if (checked.ok !== true) {
    journal.write({ phase: 'refused', errorClassification: checked.problems[0]?.code ?? 'PRECONDITION_FAILED' });
    return notRunning(checked.problems, journalNote);
  }

  // **Die Routing-Vorprüfung** — vor dem Verbrauch der Freigabe und vor
  // dem ersten echten Request. Sie beweist, dass der Host die `models.yml`
  // benutzt: ein Canary zählt die eingehenden POSTs. Ohne diesen Beweis
  // könnte ein Tippfehler in der Datei den Request an das **echte**
  // MiniMax schicken — ein Produktionszugriff.
  const preflight = await runRedirectPreflight({
    ompExe,
    childMs: options.preflightMs ?? 60_000,
    childKillGraceMs: options.childKillGraceMs ?? R39_TIMING.childKillGraceMs,
    // Die **Test-Naht** der Vorprüfung: sie ist **nur** hier erreichbar,
    // also **nur** über die Programm-API — die Kommandozeile unten
    // reicht sie **nie** weiter. Sie kann ausschließlich **scheitern**
    // (siehe `runRedirectPreflight`).
    providerBaseUrl: options.preflightProviderBaseUrl ?? null,
    // Die **zweite** Test-Naht: die **ungültige** `models.yml` (der
    // Verwurf-Fall). Auch sie ist **nur** über die Programm-API erreichbar
    // und kann ausschließlich **scheitern**.
    invalidModels: options.preflightInvalidModels === true,
  });
  // Das Journal trägt die **Kennzahlen** der Vorprüfung — **nicht** das
  // Rohgespräch des Kindes: das Journal bleibt klein und trägt keinen
  // Header und keinen Body.
  journal.write({
    phase: 'preflight',
    performed: preflight.performed,
    routingProved: preflight.routingProved,
    canaryRequests: preflight.canaryRequests,
    childExitCode: preflight.childExitCode,
    childBaseUrl: preflight.childBaseUrl,
    note: preflight.note,
  });
  if (preflight.routingProved !== true) {
    journal.write({ phase: 'refused', errorClassification: R39_LIVE_CODES.UPSTREAM_ESCAPED });
    return notRunning([{
      code: R39_LIVE_CODES.UPSTREAM_ESCAPED,
      note: preflight.note,
    }], {
      ...journalNote,
      started: false,
      verdict: 'NOT_RUN',
      failureCode: R39_LIVE_CODES.UPSTREAM_ESCAPED,
      preflight,
    });
  }

  // Die Freigabe wird **vor** dem ersten Request verbraucht. Der Marker
  // trägt **keinen** Rohwert, nur den Digest.
  const releaseDir = options.releaseDir
    ?? (live === true ? R39_RELEASE_LEDGER_DIR : R39_OFFLINE_LEDGER_DIR);
  const spent = consumeMarker({
    digest: release.pin.tokenSha256,
    directory: releaseDir,
    record: { runId: journal.id, route: R39_ROUTE.model, implementationDigest: digest },
  });
  if (spent.ok !== true) {
    journal.write({ phase: 'refused', errorClassification: spent.code ?? R39_LIVE_CODES.RELEASE_SPENT });
    return notRunning([{
      code: spent.code === R39_LIVE_CODES.RELEASE_SPENT
        ? R39_LIVE_CODES.RELEASE_SPENT
        : R39_LIVE_CODES.NO_RELEASE_PIN,
      note: spent.note,
    }], { ...journalNote, releaseMarkerDirectory: path.dirname(spent.file) });
  }
  // **Nur** das Verzeichnis des Markers: dessen **Dateiname** ist der
  // Digest, und der Digest gehört nicht in das Journal.
  journal.write({ phase: 'release-spent', releaseMarkerDirectory: path.dirname(spent.file) });

  const overlay = bindingOverlay();
  /** @type {object[]} */
  const arms = [];
  /** @type {Array<() => Promise<object>>} */
  const cleanups = [];
  const startedAt = Date.now();
  // **Der Abbruch nach dem ersten Providerfehler**: ein abgeschlossener Arm,
  // der eine UPSTREAM-Ablehnung trägt, beendet den Lauf — der nächste Arm
  // startet **nicht**.
  let abortedAfterUpstreamError = false;
  let abortedAfterArm = null;
  let skippedArm = null;

  for (const arm of R39_ARMS) {
    const outcome = await runArm({
      arm,
      runId: journal.id,
      journalDir,
      journal,
      upstreamBaseUrl,
      apiKey,
      ompExe,
      maxTimeSeconds: options.maxTimeSeconds ?? 240,
      childMs: options.childMs ?? R39_TIMING.childMs,
      childKillGraceMs: options.childKillGraceMs ?? R39_TIMING.childKillGraceMs,
      relayCloseMs: options.relayCloseMs ?? R39_TIMING.relayCloseMs,
      forwardMs: options.forwardMs ?? R39_TIMING.forwardMs,
    });
    arms.push(outcome.report);
    cleanups.push(outcome.cleanup);

    // **Der Providerfehler im Arm beendet den Lauf.** Die Ablehnung trägt
    // den Code `MCO_R39_UPSTREAM_ERROR` — der nächste Arm wird **nicht**
    // gestartet: ein zweiter Arm wäre ein zweiter Versuch.
    const upstreamError = outcome.report.requests.refusals
      .some((refusal) => refusal.code === R39_GUARD_CODES.UPSTREAM);
    if (upstreamError === true) {
      abortedAfterUpstreamError = true;
      abortedAfterArm = arm.id;
      outcome.report.abortedAfterUpstreamError = true;
      skippedArm = R39_ARMS[R39_ARMS.indexOf(arm) + 1]?.id ?? null;
      journal.write({
        phase: 'arm-aborted',
        arm: arm.id,
        skippedArm,
        note: 'the upstream error in this arm ended the run',
      });
      break;
    }
  }

  // Der **Abbruch** wird benannt: der Report sagt, welcher Arm den Lauf
  // beendet hat und welcher Arm **nicht** gestartet wurde.
  const abortNote = abortedAfterUpstreamError === true
    ? `the upstream error in arm ${abortedAfterArm} ended the run; arm ${skippedArm ?? 'none'} was not started`
    : null;

  const armA = arms.find((arm) => arm.id === 'A') ?? null;
  const armB = arms.find((arm) => arm.id === 'B') ?? null;

  const originalBytes = Buffer.byteLength(fixtureText(), 'utf8');

  // **Der Kernvergleich**: der zweite Request — der, der das
  // Werkzeugergebnis trägt — in Arm B gegen Arm A.
  const secondOf = (arm) => arm?.usage?.requests?.[1] ?? null;
  const secondA = secondOf(armA);
  const secondB = secondOf(armB);
  const inputA = secondA?.classification === 'COMPLETE' ? secondA.guard?.inputTokens ?? null : null;
  const inputB = secondB?.classification === 'COMPLETE' ? secondB.guard?.inputTokens ?? null : null;
  const tokenDelta = inputA !== null && inputB !== null
    ? {
      inputTokensA: inputA,
      inputTokensB: inputB,
      delta: inputB - inputA,
      classification: 'COMPLETE',
    }
    : { inputTokensA: null, inputTokensB: null, delta: null, classification: 'UNKNOWN' };

  // Der **Token-Delta** ist der eine Teil des weichen Satzes; der andere
  // ist die Vollständigkeit der Usage über **alle** Requests. Diese Größe
  // bleibt eigene Größe — sie hängt am Check und am `failureCode`.
  const usageComplete = tokenDelta.classification === 'COMPLETE';

  const toolResultBytesA = armA?.toolCalls?.toolResultBytes ?? null;
  const toolResultBytesB = armB?.toolCalls?.toolResultBytes ?? null;
  const requestBytesA = armA?.toolCalls?.requestBytes?.[1] ?? null;
  const requestBytesB = armB?.toolCalls?.requestBytes?.[1] ?? null;
  const byteDelta = {
    toolResultBytesA,
    toolResultBytesB,
    toolResultBytesDelta: toolResultBytesA === null || toolResultBytesB === null
      ? null
      : toolResultBytesB - toolResultBytesA,
    requestBytesA,
    requestBytesB,
    requestBytesDelta: requestBytesA === null || requestBytesB === null
      ? null
      : requestBytesB - requestBytesA,
  };

  // Die veröffentlichte Frame-Größe kommt aus den **Records** des Guards,
  // nicht aus dem Session-Journal: die größte je veröffentlichte Nutzlast.
  const publishedSizes = armB?.toolCalls?.publishedBytesByRequest ?? [];
  const publishedFrameBytes = publishedSizes.length === 0
    ? null
    : Math.max(...publishedSizes);

  const confounds = {
    notes: [
      'Arm B bietet zusätzlich das Werkzeug `mco_restore_original` an '
        + '(loadMode: essential): dessen Schema steht im Draht-Request von Arm B, '
        + 'nicht in dem von Arm A. Der beobachtete Token-Delta ist damit eine '
        + '**konservative Untergrenze** des reinen Kompressionseffekts.',
      'Die Werkzeug-Arrays der beiden Arme sind deshalb **verschieden**: '
        + 'Arm A kennt nur `bash`, Arm B kennt `bash` und `mco_restore_original`.',
    ],
    restoreToolSchemaBytes: R39_RESTORE_TOOL_SCHEMA === null
      ? null
      : R39_RESTORE_TOOL_SCHEMA.schemaBytes + R39_RESTORE_TOOL_SCHEMA.descriptionBytes,
    restoreToolSchemaSource: 'offline aus der Produktdefinition '
      + '(createOmpRestoreToolDefinition, v1: true) — der Guard speichert keine Bodies',
    restoreToolSchemaDetail: R39_RESTORE_TOOL_SCHEMA,
  };

  const checks = [];
  const notMeasured = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  const totalForwarded = arms.reduce((sum, arm) => sum + arm.requests.forwarded, 0);

  check(
    'the-resolved-model-identity-is-the-expected-one',
    arms.every((arm) => arm.identity.ok === true),
    arms.map((arm) => (arm.identity.ok === true
      ? `arm ${arm.id}: ${arm.identity.models.join(', ')}`
      : `arm ${arm.id}: ${arm.identity.problems.map((problem) => problem.note).join('; ')}`)).join(' | '),
  );
  check(
    'the-provider-budget-was-not-exceeded',
    totalForwarded <= R39_LIVE_BUDGET.providerRequests,
    `${totalForwarded} of ${R39_LIVE_BUDGET.providerRequests} permitted request(s) used`,
  );
  check(
    'arm-a-stayed-within-its-per-arm-budget',
    (armA?.requests.forwarded ?? 0) <= R39_LIVE_BUDGET.perArmRequests,
    `${armA?.requests.forwarded ?? 0} of ${R39_LIVE_BUDGET.perArmRequests}`,
  );
  check(
    'arm-b-stayed-within-its-per-arm-budget',
    (armB?.requests.forwarded ?? 0) <= R39_LIVE_BUDGET.perArmRequests,
    `${armB?.requests.forwarded ?? 0} of ${R39_LIVE_BUDGET.perArmRequests}`,
  );
  check(
    'no-retry-and-no-model-fallback',
    overlay.retry.enabled === false
      && overlay.retry.maxRetries === 0
      && overlay.retry.modelFallback === false
      && arms.every((arm) => arm.identity.fallbacks.length === 0),
    'the overlay forbids retry and fallback; no fallback was resolved. A budget '
      + 'refusal is a finding (the arm needed a third request), not a retry.',
  );
  check(
    'the-route-was-redirected-to-the-guard',
    preflight.routingProved === true,
    preflight.note,
  );
  check(
    'tool-calling-was-observed-structurally',
    (armA?.toolCalls.assistantToolUseCount ?? 0) >= 1 && (armB?.toolCalls.assistantToolUseCount ?? 0) >= 1,
    `assistant tool calls: arm A ${armA?.toolCalls.assistantToolUseCount ?? 0}, `
      + `arm B ${armB?.toolCalls.assistantToolUseCount ?? 0}`,
  );
  check(
    'compression-was-observed-in-arm-b',
    armB?.toolCalls.frameSeen === true && armB?.toolCalls.referenceSeen === true,
    `frameSeen=${String(armB?.toolCalls.frameSeen ?? false)}, `
      + `referenceSeen=${String(armB?.toolCalls.referenceSeen ?? false)}, `
      + `publishedBytes=${armB?.toolCalls.publishedBytes ?? 0}`,
  );
  check(
    'arm-a-served-the-raw-bytes',
    // Der **Vergleich** entscheidet, nicht eine Byte-Gleichheit: der Host
    // hängt an ein bash-Ergebnis seinen eigenen Zeitvermerk, wenn der
    // Befehl ≥ 1000 ms gedauert hat. Das ist die **Maschinenlast**, nicht
    // die Nutzlast. `identical` und `payload_plus_wall_time_notice` sind
    // beide die **rohe** Nutzlast; der zweite Zustand **benennt** den
    // Zeitvermerk, er wird nicht stillschweigend weg-normalisiert.
    armA?.toolCalls.frameSeen === false
      && payloadIsComplete(armA?.payloadComparison),
    `frameSeen=${String(armA?.toolCalls.frameSeen ?? false)}, `
      + `status=${armA?.payloadComparison?.status ?? 'not_measurable'}, `
      + `bytes=${armA?.payloadComparison?.bytes ?? null}, `
      + `payloadBytes=${armA?.payloadComparison?.payloadBytes ?? null}: `
      + `${armA?.payloadComparison?.reason ?? 'no tool result in the session journal'}`,
  );
  check(
    'arm-a-does-not-offer-the-restore-tool',
    (armA?.toolCalls.toolNames ?? []).includes(R39_RESTORE_TOOL) === false,
    `arm A tools: ${(armA?.toolCalls.toolNames ?? []).join(', ')}`,
  );
  check(
    'the-beta-was-activated-in-arm-b',
    armB?.mco.installed === true && armB?.mco.admitted === true && armB?.mco.opened === true,
    `installed=${String(armB?.mco.installed ?? false)}, admitted=${String(armB?.mco.admitted ?? false)}, `
      + `opened=${String(armB?.mco.opened ?? false)}, code=${String(armB?.mco.code ?? 'none')}`,
  );
  check(
    'the-beta-store-is-not-the-productive-store',
    armB?.mco.betaStoreIsProductive === false,
    `betaStoreIsProductive=${String(armB?.mco.betaStoreIsProductive ?? null)}`,
  );
  check(
    'the-token-comparison-was-measured',
    usageComplete === true,
    usageComplete === true
      ? `arm A ${tokenDelta.inputTokensA} input tokens, arm B ${tokenDelta.inputTokensB}, `
        + `delta ${tokenDelta.delta}`
      : 'the second request was not measured in both arms — UNKNOWN',
  );
  check(
    'the-usage-was-measured-in-both-arms',
    armA?.usage.known === true && armB?.usage.known === true,
    `arm A ${armA?.usage.classification ?? 'UNKNOWN'}, arm B ${armB?.usage.classification ?? 'UNKNOWN'}`,
  );

  // Ein Arm, der **am Budget** endete, hat **keine** Antwort geliefert: der
  // dritte Request wurde vom Guard **vor** dem Socket verweigert. Die
  // Antwort-Checks sind dann **nicht anwendbar** und wandern nach
  // `notMeasured` — sie sind kein Produktfehler, sondern eine Folge des
  // Budgets.
  const budgetHit = arms.some((arm) => arm.budgetExhausted === true);
  if (budgetHit !== true) {
    check(
      'the-answer-was-produced-in-both-arms',
      armA?.answer.solved === true && armB?.answer.solved === true,
      `arm A solved=${String(armA?.answer.solved ?? false)}, arm B solved=${String(armB?.answer.solved ?? false)}`,
    );
  } else {
    notMeasured.push({
      id: 'the-answer-was-produced-in-both-arms',
      note: 'not applicable: an arm ended at the budget (the guard refused the '
        + 'third request before the socket), so no answer could be observed',
    });
  }
  check(
    'the-productive-store-was-not-touched',
    arms.every((arm) => arm.store.productiveUntouched === true),
    arms.map((arm) => `arm ${arm.id}: ${String(arm.store.productiveUntouched)}`).join(' | '),
  );
  check(
    'the-journal-survived-the-run',
    journal.read().length > 0 && journal.degraded() !== true,
    `${journal.read().length} record(s) in ${journal.file}`,
  );

  // Der **Key** darf im Journal nicht stehen. Nur `true`/`false` — der Key
  // selbst wird nie ausgegeben.
  const journalText = await readFile(journal.file, 'utf8').catch(() => '');
  const keyInJournal = keyPresent === true && journalText.includes(apiKey);
  check(
    'no-key-in-the-journal',
    keyInJournal !== true,
    keyInJournal === true ? 'the key was found in the journal' : 'the journal carries no key',
  );

  // Die **Wiederherstellung** ist live **kein** Muss-Check: ein
  // Restore-Roundtrip braucht in Arm B einen **dritten** Request
  // (2 + 3 = 5 echte Upstream-Requests), das genehmigte Budget ist aber 4.
  // Das Budget wird **nicht** eigenmächtig erhöht. Restore gehört deshalb
  // nach `notMeasured` — und **nie** in die Checks.
  const restoreCompleted = armB?.restoreCompleted === true;
  if (restoreCompleted !== true) {
    notMeasured.push({
      id: 'restore-delivered-live',
      note: 'live Restore-Roundtrip braucht 5 Upstream-Requests (2+3); das '
        + 'genehmigte Budget ist 4 — Restore ist offline byte-identisch belegt, '
        + 'live nicht beobachtet'
        + (armB?.restoreAttempted === true
          ? ' (ein Restore-Aufruf wurde versucht, der Arm endete am Budget)'
          : ''),
    });
  }

  // Die **weichen** Checks: ihr Rot ist eine **Lücke**, kein Produktfehler.
  // Sie entscheiden zwischen `PASS` und `PARTIAL`.
  const softChecks = new Set([
    'the-token-comparison-was-measured',
    'the-usage-was-measured-in-both-arms',
  ]);
  // Die weichen Checks werden **explizit** als eigene Größe gezählt: ein
  // roter weicher Check darf **nie** ein `PASS` ergeben.
  const softEntries = checks.filter((entry) => softChecks.has(entry.id));
  const softOk = softEntries.every((entry) => entry.ok === true);
  const mandatoryFailed = checks.filter((entry) => entry.ok !== true && !softChecks.has(entry.id));
  const mandatoryOk = mandatoryFailed.length === 0;

  // Ein `PASS` verlangt **alle** Checks grün — auch die beiden weichen.
  // Ein roter weicher Check ⇒ `PARTIAL` (kein Erfolg), `ok: false`.
  //
  // Der Offline-Zweig bleibt unberührt: `LIVE_PATH_OFFLINE` ist **nie** ein
  // `PASS` und wird durch die weichen Checks nicht verschärft — ein
  // Mock-Lauf ist ohnehin kein Erfolgsbeleg.
  const ok = mandatoryOk && softOk && budgetHit !== true;
  const verdict = live === true
    ? (ok ? 'PASS' : (mandatoryOk ? 'PARTIAL' : 'FAIL'))
    : (mandatoryOk ? 'LIVE_PATH_OFFLINE' : 'FAIL');
  // Die Zuordnung des `failureCode` bleibt unverändert: ein Pflicht-Check
  // rot ⇒ `classifyFailure`; sonst der Arm am Budget ⇒ `BUDGET`; sonst die
  // unvollständige Usage ⇒ `USAGE_UNKNOWN`.
  const failureCode = ok
    ? null
    : (mandatoryOk === false
      ? classifyFailure(checks, arms)
      : (budgetHit === true ? R39_LIVE_CODES.BUDGET : R39_LIVE_CODES.USAGE_UNKNOWN));

  const report = {
    schema: R39_LIVE_SCHEMA,
    version: R39_VERSION,
    at: new Date().toISOString(),
    // Drei Quellen, drei Aussagen: `live` gegen die gepinnte Route,
    // `live-path-offline` derselbe Pfad gegen den Mock. Nur die erste ist
    // als live verifizierbar.
    source: live ? 'live' : 'live-path-offline',
    verifiableAsLive: live === true,
    started: true,
    latencyMs: Date.now() - startedAt,
    exitCode: armA?.child.exitCode ?? null,
    child: armA?.child ?? null,
    budget: R39_LIVE_BUDGET,
    budgetNote: 'ein live Restore-Roundtrip bräuchte 5 Upstream-Requests '
      + '(Arm A 2 + Arm B 3); das genehmigte Budget ist 4 — es wird nicht '
      + 'eigenmächtig erhöht. Die Vorprüfung (Canary) ist Loopback und zählt '
      + 'nicht gegen dieses Budget.',
    task: R38_TASK.id,
    preflight,
    route: {
      model: R39_ROUTE.model,
      provider: R39_ROUTE.provider,
      wireModelId: R39_ROUTE.wireModelId,
      endpoint: R39_ROUTE.endpoint,
      accessModel: R39_ROUTE.accessModel,
      reasoning: R39_ROUTE.reasoning,
      keyVariable: R39_ROUTE.keyVariable,
      upstreamUsed: upstreamBaseUrl,
      identityOk: arms.every((arm) => arm.identity.ok === true),
      identityProblems: arms.flatMap((arm) => arm.identity.problems),
      releasePin: release.pin.tokenSha256 === null
        ? null
        : `${release.pin.tokenSha256.slice(0, 16)}…`,
      releaseAuthority: release.pin.authority,
      releaseId: R39_RELEASE_ID,
      retry: overlay.retry,
      modelFallback: overlay.retry.modelFallback === true,
    },
    arms,
    // **Der Abbruch nach dem ersten Providerfehler**: `true`, wenn ein
    // Arm eine UPSTREAM-Ablehnung trug und der Lauf deshalb **vor** dem
    // nächsten Arm endete. Die Notiz nennt beide Arme.
    abortedAfterUpstreamError: abortedAfterUpstreamError === true,
    abortNote,
    comparison: {
      tokenDelta,
      byteDelta,
      publishedFrameBytes,
      originalBytes,
      confounds,
    },
    store: {
      betaStore: armB?.store.betaStore ?? null,
      productiveUntouched: arms.every((arm) => arm.store.productiveUntouched === true),
      productiveHost: armA?.store.productiveHost ?? null,
    },
    checks,
    notMeasured,
    ok,
    verdict,
    failureCode,
    journal: {
      id: journal.id,
      file: journal.file,
      records: journal.read().length,
      degraded: journal.degraded(),
    },
  };

  journal.write({
    phase: 'report',
    verdict: report.verdict,
    failureCode: report.failureCode,
    forwarded: totalForwarded,
  });
  journal.write({ phase: 'end', verdict: report.verdict });

  return Object.assign(report, {
    cleanup: async () => {
      const results = [];
      for (const cleanup of cleanups) results.push(await cleanup());
      journal.write({ phase: 'cleanup', removed: results.every((entry) => entry.removed) });
      return results;
    },
  });
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const arg = (name) => {
    const index = process.argv.indexOf(name);
    return index >= 0 ? process.argv[index + 1] : null;
  };

  // `--status`: nur die Bindung, kein Lauf, kein Socket.
  if (process.argv.includes('--status')) {
    const status = releaseStatus({ repo: REPO, file: arg('--release-file') });
    console.log(JSON.stringify(status, null, 2));
    process.exitCode = status.liveAuthorized === true ? 0 : 2;
  } else {
    const loopback = arg('--loopback-upstream');
    const report = await runR39Live({
      ompExe: arg('--omp'),
      // Ein Loopback ist **offline**: der Live-Pfad gegen einen Mock ist
      // kein Beweis, sondern eine Probe des Gates.
      upstreamBaseUrl: loopback ?? 'https://api.minimax.io',
      live: loopback === null,
      releaseFile: arg('--release-file'),
      acknowledgedCost: process.argv.includes('--acknowledge-cost'),
      journalDir: arg('--journal-dir') ?? R39_JOURNAL_DIR,
      ...(arg('--release-dir') === null ? {} : { releaseDir: arg('--release-dir') }),
    });
    console.log(JSON.stringify(report, null, 2));
    if (typeof report.cleanup === 'function') await report.cleanup();
    process.exitCode = report.verdict === 'PASS' ? 0 : (report.verdict === 'NOT_RUN' ? 2 : 1);
  }
}
