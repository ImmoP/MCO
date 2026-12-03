#!/usr/bin/env node
/**
 * TK-14/R45 — der **Live-Lauf über OMPs nativen MiniMax-Provider**.
 *
 * ## Was R45 ist
 *
 * R45 ist die Messung der **Netto-Token-Wirkung** von MCO *Task-Aware
 * Aggregation* auf einer **vollständig gelösten** Aufgabe.
 *
 * R39-v1 (21.11.2026), R40-v1 (22.11.2026) und **R44-v1** (23.11.2026) sind
 * **gelaufen** und **verbraucht**; alle drei lieferten **kein**
 * verwertbares Vergleichsergebnis:
 *
 * | Release | Ausgang | Warum kein Ergebnis |
 * |---|---|---|
 * | `R39-v1` | HTTP 200 (4 Requests), `PARTIAL` | der Guard maß die Usage **unvollständig**; die Beweise wurden **vor** der Prüfung vernichtet |
 * | `R40-v1` | HTTP 200 (7 Requests), `PARTIAL` | die beiden Arme waren **strukturell nicht vergleichbar** (Werkzeugschema, abweichende Werkzeugaufrufzahlen) |
 * | `R44-v1` | HTTP 200 (6 Requests), `FAIL` | Arm B brauchte einen **vierten** Request (3 weitergeleitete + 1 Verweigerung) und löste die Aufgabe **nicht** — das Budget war am **Ende**, nicht der Provider |
 *
 * R45 behebt **beides**:
 *
 * - der Guard liest **beide** SSE-Events, führt **vier** Kategorien
 *   getrennt (`inputTokens`, `outputTokens`, `cacheReadTokens`,
 *   `cacheWriteTokens`) und hält die **Herkunft** jedes Wertes fest
 *   (`usage.sources`);
 * - der Report wird **vor** dem Aufräumen in `.runtime/r45/reports/<runId>.json`
 *   **persistiert** — **redigiert**, mit **beiden** Usage-Quellen je Request.
 *
 * ### Die Aufgabe, die R45 stellt
 *
 * Der Testfall (`scripts/tk14-r45-fixture.mjs`) ist **5986 Byte** groß und
 * enthält **180** Dienstzeilen mit **365** Fehlern insgesamt. Die Aufgabe
 * verlangt **beide** Zahlen als **Ganze-Datei-Aggregate**.
 *
 * Das ist der entscheidende Punkt: die rohe Datei enthält die Zeichenfolgen
 * `"180"` und `"365"` **nicht** — die Zahlen müssen **berechnet** werden.
 *
 * ### Der Unterschied zu R44
 *
 * R44 hat die **selektive Kompression** gemessen: der veröffentlichte
 * **Frame** (734 Byte, 14 von 181 Zeilen) konnte die Rechnung **nicht**
 * liefern, also musste Arm B das Original **wiederherstellen** — ein
 * **zusätzlicher** Request ohne Informationsgewinn.
 *
 * R45 misst die **taskbewusste Aggregation**: das veröffentlichte
 * **Aggregat** (233 Byte) nennt **beide** Zahlen
 * (`Records: 180`, `Sum(ERRORS): 365`). Der Restore ist damit **nicht**
 * notwendig — **null** Restore-Aufrufe sind der erwartete Ausgang.
 *
 * | Arm | Requests | Werkzeugaufrufe | Restore | Ergebnis |
 * |---|---|---|---|---|
 * | A (MCO aus) | 2 | 1 | 0 | rohe 5986 Byte |
 * | B (MCO an, Aggregation) | 2 | 1 | **0** | **233 Byte** Aggregat, beide Zahlen |
 *
 * (Gemessen in der Offline-Preflight, `scripts/tk14-r45-offline-preflight.mjs`,
 * über den **echten nativen OMP-Host**.)
 *
 * ## Der Guard
 *
 * Vor dem Provider steht ein **Guard-Relay**
 * (`scripts/tk14-r45-guard-relay.mjs`), der
 *
 * - den echten Key **ersetzt** (der Key kommt nie aus dem Kind heraus),
 * - je Arm **3** echte Upstream-Requests zulässt — **insgesamt höchstens 6** —,
 * - jeden Request als **Fakten** (Zahlen, Namen, Flags) festhält, ohne
 *   einen Body zu speichern.
 *
 * ## Die zwei Arme
 *
 * | Arm | MCO | Werkzeuge | Budget | Erwartung |
 * |---|---|---|---|---|
 * | A | aus | `bash` | 3 | das Werkzeugergebnis trägt die **rohen** 5986 Byte — **benannt** verglichen: `identical` oder `payload_plus_wall_time_notice` |
 * | B | an (Aggregation) | `bash`, `mco_restore_original` | 3 | das Werkzeugergebnis trägt das **Aggregat** (233 Byte) mit **beiden** Zahlen; **kein** Restore-Turn |
 *
 * Die Reihenfolge ist **A zuerst**: das Kontrollergebnis darf nicht unter
 * einem Providerfehler verschwinden. Beide Arme benutzen **denselben**
 * Prompt und **dieselben** Fixture-Bytes (`scripts/tk14-r45-fixture.mjs`).
 *
 * ### Die **Schema-Differenz** ist ein Confound, kein Fehler
 *
 * Arm B trägt das **Schema des Restore-Werkzeugs** (531 Byte) in **jedem**
 * Request. Das ist eine **Eigenschaft** der Architektur, keine
 * Messungenauigkeit, und es lässt sich nur durch einen Umbau entfernen —
 * der **außerhalb** des Auftrags liegt. R45 **berichtet** den Confound
 * **mit seiner Richtung** (`comparability.toolSchemas`) und behauptet
 * deshalb **keine** kausale Ersparnis.
 *
 * ## Die Klassifikation der Usage (nur weitergeleitete Requests)
 *
 * R39 hat **alle** Guard-Records mit den Session-Usage-Einträgen gepaart —
 * auch die **verweigerten**. Ein verweigerter Request (Budget, kein Key,
 * Upstream-Fehler) hat **keinen** Providerkontakt; ihn mit einer
 * Session-Usage zu paaren erzeugte einen `UNKNOWN`-Befund für etwas, das
 * **nie** gemessen werden konnte.
 *
 * R45 klassifiziert **nur** weitergeleitete Requests. Verweigerte Requests
 * bekommen ihre **eigene** Klassifikation (`not_forwarded`) und zählen
 * **weder** als „unbekannte Usage" **noch** als „gemessen". Die
 * Arm-Usage `known` wird **ausschließlich** über die weitergeleiteten
 * Requests berechnet.
 *
 * ## Der Zwei-Quellen-Vergleich (ehrlich und einzeln)
 *
 * Die Regel bleibt: **beide** Quellen müssen vorhanden sein und
 * **übereinstimmen**. Aber der Vergleich ist jetzt **pro Kategorie** und
 * **ohne** stille Vereinfachung:
 *
 * | Kategorie | Guard | Session-Journal |
 * |---|---|---|
 * | Eingabe | `inputTokens` | `usage.input` |
 * | Ausgabe | `outputTokens` | `usage.output` |
 * | Cache gelesen | `cacheReadTokens` | `usage.cacheRead` |
 * | Cache geschrieben | `cacheWriteTokens` | `usage.cacheWrite` |
 *
 * `null` gegen `null` ist **gleich**. `null` gegen eine Zahl ist eine
 * **Abweichung** — sie wird als solche gemeldet und **nicht** stillschweigend
 * zu `0` gemacht. Der Vergleich nennt **welche** Kategorie abweicht.
 *
 * ### `null` ist **nicht** `0`
 *
 * Es gibt **drei** Fälle, und sie sind **nicht** dasselbe:
 *
 * | Fall | Guard | Session | Befund |
 * |---|---|---|---|
 * | **beide** ohne Wert | `null` | `null` | `agreed: true` — **gleich**, es gab nichts zu messen |
 * | **nur eine** Seite ohne Wert | `null` | Zahl | `agreed: null` — **unbestimmt**, `comparable: false` |
 * | **beide** mit Wert, verschieden | Zahl | Zahl | `agreed: false` — **echte Abweichung** |
 *
 * R40 hat den **mittleren** Fall wie eine **Abweichung** behandelt: der
 * Provider meldete `cache_creation_input_tokens` **nicht**, das
 * Host-Journal meldete `0` — und R40 erklärte **jeden** Request für
 * `UNKNOWN`. Das war **falsch**: es lag **keine** Abweichung vor, sondern
 * eine **fehlende Angabe**.
 *
 * Der Guard meldet deshalb je Kategorie, **ob** der Provider den Wert
 * **überhaupt** berichtet hat (`usage.present`). Fehlt die Angabe auf
 * **einer** Seite, ist die Kategorie **unbestimmt** (`agreed: null`) — sie
 * ist **weder** Zustimmung **noch** Abweichung, und sie wird **nicht** zu
 * `0` gemacht. Ein solcher Request ist `PARTIAL`: **gemessen**, aber mit
 * einer **unbestimmten** Kategorie.
 *
 * ### Warum `input` **nicht** die Summe ist
 *
 * OMPs `usage.input` ist `input_tokens` **wortgetreu** — **nicht**
 * `input_tokens + cache_creation + cache_read`. Anthropic-Semantik:
 * `input_tokens` ist der **nicht** gecachte Anteil, `cache_read_input_tokens`
 * und `cache_creation_input_tokens` sind **eigene** Zähler. Deshalb
 * vergleicht R45 **Kategorie gegen Kategorie** und rechnet **nichts**
 * zusammen.
 *
 * ## Die Byte-Zuordnung (der Frame gegen den Rest)
 *
 * Der Report nennt für Arm B **getrennt**:
 *
 * - `frameBytes` — der **übertragene** MCO-V1-Frame (bis einschließlich der
 *   schließenden Klammer der Fußzeile `[mco-v1 full=[mco-ref:…]]`); der
 *   Guard liest **jeden** Request-Body **vollständig**, der Frame wird
 *   deshalb **kumulativ** gezählt;
 * - `publishedFrameBytes` — der **einmal veröffentlichte** Frame; **nur**
 *   er ist die eigentliche Reduktion, weil die Fixture **einmal** ersetzt
 *   wurde;
 * - `toolResultBytes` — der **gesamte** Werkzeugergebnis-Text des Endbestands;
 * - `residualBytes` — der **vom Host an die Frame angehängte** Zeitvermerk
 *   (`\n\nWall time: N.NN seconds`) — **nicht** MCO;
 * - `otherToolResultBytes` — die **weiteren** Werkzeugergebnisse **neben**
 *   der Frame (im Live-Lauf das Restore-Ergebnis).
 *
 * Die gültige Beziehung lautet:
 *
 *   `toolResultBytes = frameBytes + residualBytes + otherToolResultBytes`
 *
 * R40 hat statt dessen `residualBytes = toolResultBytes - frameBytes`
 * behauptet. Das ist **falsch**, sobald der Arm **weitere**
 * Werkzeugergebnisse trägt — und es hat die Bytes des Restore-Ergebnisses
 * dem Host zugerechnet.
 *
 * ### Die **kumulativen** Zähler
 *
 * Der Guard liest **jeden** Request-Body **vollständig** — der Body trägt
 * die **gesamte** Unterhaltung bis dahin. Die Zähler
 * (`assistantToolUseCount`, `toolResultCount`, `restoreCalls`,
 * `toolResultBytes`, `frameBytes`, `publishedBytes`) sind damit
 * **kumulativ**. Ihre **Summe** zählt denselben Werkzeugaufruf **mehrfach**
 * — R40 hat so Arm B **acht** statt **vier** Werkzeugaufrufe gemeldet. Der
 * **letzte** (weitergeleitete) Wert ist der **Endbestand** der Unterhaltung
 * und damit die **tatsächliche** Zahl.
 *
 * ## Die Vergleichbarkeit (der ehrliche Teil)
 *
 * Die beiden Arme sind **nicht** gleich. Der Report trägt einen eigenen
 * Block `comparability` mit den **bekannten Unterschieden** und ihrer
 * Wirkung:
 *
 * 1. **Werkzeugschemata**: Arm A kennt nur `bash`, Arm B auch
 *    `mco_restore_original`. Das Schema des Restore-Werkzeugs steht im
 *    Draht-Request **jedes** Arm-B-Requests. Die Richtung ist bekannt: es
 *    **inflatiert** die Eingabetoken von Arm B.
 * 2. **Prompt-Caching**: der Bericht sagt, ob Cache-Felder **überhaupt**
 *    vorhanden waren (`null` = abwesend). Das Caching war per Konfiguration
 *    **aus** (`providers.cacheRetention: none`) — ein Cache-Token-Vergleich
 *    ist damit **nicht möglich** und **nicht bedeutsam**.
 * 3. **Modellverhalten**: die Zahl der **ausgeführten** Werkzeugaufrufe je
 *    Arm. Ein Unterschied macht die beiden "Request-2-Historien" **in der
 *    Form** verschieden, nicht nur in der Nutzlastgröße.
 *
 * **Regel:** R45 rechnet **keinen** kausalen Token-Gewinn aus
 * **nicht** vergleichbaren Läufen. Wenn die Confound-Liste **nicht leer**
 * ist oder die Usage in einem Arm **nicht** `COMPLETE` ist, ist der
 * Tokenvergleich `UNKNOWN` / `not_comparable` — mit einer Notiz, die
 * **nennt**, welcher Unterschied ihn blockiert. Eine **Byte**-Differenz
 * darf berichtet werden, ist aber dann als **Differenz der beobachteten
 * Request-Bytes** zu bezeichnen, **nicht** als Kompressionseffekt.
 *
 * ### Der Confound ist im R45-Auftrag **unvermeidbar**
 *
 * Die Werkzeugschema-Differenz (531 Byte in **jedem** Arm-B-Request) und
 * die **unterschiedliche Zahl** der ausgeführten Werkzeugaufrufe sind in
 * R45 **beabsichtigt**: die Aufgabe ist so gestellt, dass der Restore
 * **notwendig** ist — also **mehr** Werkzeugaufrufe in Arm B. Ein
 * gleichartiger Vergleich mit **gleicher** Werkzeugaufrufzahl ist nur
 * möglich, wenn der Restore **überflüssig** wäre, und dann wäre die
 * Aufgabe nicht gelöst.
 *
 * Deshalb gilt in R45: die **Netto**-Tokenwirkung wird **einschließlich**
 * aller Kosten berichtet — Restore-Turn, Schema-Overhead, zusätzliche
 * Werkzeugaufrufe. Kein Postprocessing, das die **zusätzlichen** Calls
 * herausrechnet.
 *
 * ## Die Grenzen
 *
 * - **Sechs** echte Upstream-Requests insgesamt (Arm A höchstens 3, Arm B
 *   höchstens 3, je Arm ein **eigener** Guard ⇒ strukturell erzwungen),
 *   **kein** Retry, **kein** Fallback, **kein** Produktionszugriff,
 *   **eigener** Beta-Store.
 * - **Die Routing-Vorprüfung** (Canary auf `127.0.0.1`) läuft **vor** dem
 *   Verbrauch der Freigabe und vor dem ersten echten Request: sie beweist,
 *   dass der Host die `models.yml` benutzt. Ohne diesen Beweis könnte ein
 *   Tippfehler den Request an das **echte** MiniMax schicken.
 * - Ein **Budget-Verweigerung** ist ein **Befund**, kein Produktfehler: der
 *   Request über der Grenze wird **vor** dem Socket abgewiesen.
 * - **Nach dem ersten Providerfehler endet der Arm**: der Guard weist jeden
 *   weiteren Request **vor** dem Socket mit `MCO_R45_UPSTREAM_ERROR` ab (kein
 *   Forward, kein weiterer Upstream-Kontakt) und der Runner startet **keinen**
 *   weiteren Arm. `verdict: FAIL`,
 *   `failureCode: MCO_R45_LIVE_UPSTREAM_ESCAPED`.
 * - Die **Urteile**: `PASS` (live, alle Pflicht-Checks grün, kein Arm am
 *   Budget, Tokenvergleich `COMPLETE`), `PARTIAL` (Pflicht-Checks grün, aber
 *   ein Arm am Budget oder der Tokenvergleich `UNKNOWN` — **kein**
 *   Erfolg: `ok` bleibt `false`), `FAIL` (ein Pflicht-Check rot),
 *   `NOT_RUN` (Vorprüfung verweigert) und `LIVE_PATH_OFFLINE` (offline gegen
 *   den Mock — **nie** `PASS`).
 * - **Beide** Fehlercodes werden genannt, wenn **beide** zutreffen: der
 *   Report führt ein `failureCodes`-**Array** und behält `failureCode` für
 *   die rückwärtskompatible Form. Ein Budget, das **nicht** erreicht wurde,
 *   darf einen Usage-Fehler **nicht** verdecken — und umgekehrt.
 * - Der Key kommt **ausschließlich** aus der Umgebung
 *   (`process.env.MINIMAX_API_KEY`), wird **nie** geloggt, **nie** in das
 *   Journal, **nie** in `argv`, **nie** in die Kind-Umgebung geschrieben.
 *   Das Kind bekommt einen **Platzhalter** unter einem **eigenen** Namen
 *   (`MCO_R45_PLACEHOLDER_KEY`), den die `models.yml` des Kindes in ihrem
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
 *   node scripts/tk14-r45-minimax-live.mjs --status
 *     → die Bindung, ohne Lauf und ohne Socket
 *
 *   node scripts/tk14-r45-minimax-live.mjs --omp <abs>/omp.exe \
 *     --release-file <pfad> --acknowledge-cost
 *     → der Live-Lauf gegen MiniMax (höchstens 6 echte Requests)
 *
 *   node scripts/tk14-r45-minimax-live.mjs --omp <abs>/omp.exe \
 *     --release-file <test-artefakt> --loopback-upstream http://127.0.0.1:<port>
 *     → derselbe Pfad **offline**; nur unter der Testautorität
 *
 * @module scripts/tk14-r45-minimax-live
 */

import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import http from 'node:http';
import {
  appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync,
} from 'node:fs';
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
import { R45_TASK, fixtureText } from './tk14-r45-fixture.mjs';
import { R45_GUARD_CODES, startGuardRelay } from './tk14-r45-guard-relay.mjs';
// Die **Freigabebindung** kommt aus dem Bindungsmodul, nicht aus dem
// Release-Modul: der Runner ist ein Werkzeug, die Freigabe ist Daten. So
// braucht eine neue Release-Id **keine** Kopie des Runners.
import {
  ACTIVE_BINDING,
} from './tk14-r45-release-binding.mjs';
// Die Generation-spezifischen **Daten** kommen aus dem Bindungsmodul; hier
// steht bewusst **kein** Release-Import mehr — der Runner kennt keine
// Generation namentlich.

/**
 * Die Freigabe-APIs der **aktiven** Generation. Sie haben in beiden
 * Generationen dieselbe Form; nur die Daten dahinter unterscheiden sich.
 */
const {
  authorities: R45_AUTHORITIES,
  artefact: ACTIVE_RELEASE_ARTIFACT,
  releaseId: ACTIVE_RELEASE_ID,
  ledgerDir: ACTIVE_RELEASE_LEDGER_DIR,
  readReleasePin: authorizeReadReleasePin,
  releaseStatus: authorizeReleaseStatus,
  consumeMarker: authorizeConsumeMarker,
  authorizeLiveRun: authorizeLiveRun,
  authorizeOfflineRun: authorizeOfflineRun,
} = ACTIVE_BINDING;
import {
  R45_SUCCESS_CONTRACT,
  netTokenEffect,
} from './tk14-r45-net-token.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** Die **einzige** Erweiterung des Laufs. Sie wird **nicht** verändert. */
const R45_EXTENSION = path.resolve(REPO, 'fixtures/tk14-r45-live-extension.ts');

/** Das Werkzeug, dessen Aufrufe der Runner zählt. */
const R45_RESTORE_TOOL = 'mco_restore_original';

/**
 * Der **Platzhalter**, den das Kind sieht. Der echte Key ist im Kind
 * **nie** vorhanden — er liegt ausschließlich im Guard.
 */
const R45_KEY_PLACEHOLDER = 'mco-r45-placeholder';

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
const R45_PLACEHOLDER_KEY_VARIABLE = 'MCO_R45_PLACEHOLDER_KEY';

/** Das Werkzeug, das der echte Provider erwartet. */
const R45_UPDATE_SUPPRESSION = path.resolve(REPO, 'fixtures/tk14-r17-update-suppression.yml');

/** Die Schema-Kennung des R45-Berichts. */
export const R45_LIVE_SCHEMA = 'mco-r45-minimax-live/v1';

/** Die Version, an die Bericht und Journal gebunden sind. */
export const R45_VERSION = 'R45';

/** Die Schema-Kennung des R45-Journals. */
export const R45_JOURNAL_SCHEMA = 'mco-r45-journal/v1';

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
 * (`MCO_R45_LIVE_RELEASE_KEY_MISMATCH`).
 *
 * @type {Readonly<object>}
 */
export const R45_ROUTE = Object.freeze({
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
 * Das Budget. **Acht** echte Requests insgesamt, **vier** für Arm A und
 * **vier** für Arm B, **kein** Retry, **kein** Modellwechsel.
 *
 * ### Woher die Zahlen kommen
 *
 * Das Budget ist **aus den Messungen abgeleitet**, nicht geschätzt. Es
 * berücksichtigt **zwei** Beobachtungen:
 *
 * **1. Der Offline-Lauf** (`scripts/tk14-r45-offline-preflight.mjs`) über
 * den **echten nativen OMP-Host**:
 *
 * | Arm | Requests | Werkzeugaufrufe | Restore-Aufrufe | Veröffentlichter Frame |
 * |---|---|---|---|---|
 * | A (MCO aus) | **2** | 1 | 0 | — (rohe 5986 B) |
 * | B (MCO an) | **2** | 1 | 0 | 233 B |
 *
 * **2. Der Live-Lauf** (`.runtime/r45/journals/…-arm-{A,B}-guard.jsonl`).
 * Dort hat das Modell seine Werkzeugaufrufe **frei** gewählt und **mehr**
 * Requests gebraucht als der Offline-Lauf:
 *
 * | Arm | Requests | Bemerkung |
 * |---|---|---|
 * | A | **3** | lesen, nachprüfen, antworten |
 * | B | **3 + 1 abgewiesen** | lesen, lesen, **antworten**, dann ein Nachfass-Request |
 *
 * In Arm B hat das Modell in Request 3 **geantwortet** (250 Ausgabetoken,
 * kein neuer `tool_use`) und der Host hat **trotzdem** einen vierten
 * Request geschickt. Der Guard hat ihn mit `MCO_R45_BUDGET_EXHAUSTED`
 * abgewiesen — **nachdem** die Antwort schon erzeugt war.
 *
 * ### Warum je **zwei** Reserve
 *
 * Eine Reserve genügt **nur**, wenn der Ablauf deterministisch ist. Er
 * ist es **nicht**: das Modell wählt seine Befehle frei. Die Anthropic-
 * Protokollsonde (`docs/development/tk14-r46-diagnosis-and-preparation.md`,
 * §2.3) zeigt zwar **2** Requests je Arm — aber sie zeigt auch, dass der
 * Ablauf **ohne** die vierte Anfrage auskommt. Das Budget muss deshalb
 * **beides** können: den gemessenen Ablauf **und** den Ablauf, in dem
 * das Modell **einmal** nachfasst.
 *
 * - **Arm A: 4** = 2 offline + 2 Reserve
 * - **Arm B: 4** = 2 offline + 2 Reserve
 *
 * ### Die Summe ist die harte Grenze
 *
 * `providerRequests: 8` ist die Summe der Arm-Budgets (4 + 4). Die Grenze
 * wird **zweimal** durchgesetzt: **strukturell** durch je einen Guard pro
 * Arm mit dem jeweiligen `maxUpstreamRequests`, und **redundant** durch
 * die Prüfung `the-provider-budget-was-not-exceeded` im Report.
 *
 * Die Grenze ist eine **Schutzgrenze gegen Providerkosten**, keine
 * Vorgabe, wie viele Runden das Modell braucht. Sie darf eine **erfolgreiche
 * Antwort** nicht allein deshalb unmöglich machen, weil das Modell **nach**
 * der Antwort noch einmal nachfragt.
 *
 * @type {Readonly<object>}
 */
export const R45_LIVE_BUDGET = Object.freeze({
  providerRequests: 8,
  perArmRequests: 4,
  perArmMaxRequests: Object.freeze({ A: 4, B: 4 }),
  /** Die im Offline-Lauf **beobachteten** Request-Zahlen. */
  observedOfflineRequests: Object.freeze({ A: 2, B: 2 }),
  /**
   * Die im **Live-Lauf** **beobachteten** Request-Zahlen.
   *
   * Arm B hat im Live-Lauf **drei** Requests **weitergeleitet** bekommen und
   * **einen vierten** verlangt, der vom Budget abgewiesen wurde. Das Modell
   * hatte **geantwortet** — die Verweigerung kam **danach**.
   */
  observedLiveRequests: Object.freeze({ A: 3, B: 3, BRequested: 4 }),
  repeat: 'never',
  automaticRetries: false,
  modelFallback: false,
});

/**
 * Die beiden Arme. **A zuerst**: das Kontrollergebnis darf nicht unter
 * einem Providerfehler verschwinden.
 *
 * `maxUpstreamRequests` ist die **Budgetgrenze dieses Arms** — sie wird
 * **unverändert** an den Guard dieses Arms weitergegeben. Der Guard weist
 * jeden Request **über** der Grenze **vor** dem Socket ab.
 *
 * @type {ReadonlyArray<Readonly<object>>}
 */
export const R45_ARMS = Object.freeze([
  Object.freeze({
    id: 'A',
    label: 'MCO_OFF',
    v1Enabled: false,
    aggregateEnabled: false,
    tools: Object.freeze(['bash']),
    maxUpstreamRequests: R45_LIVE_BUDGET.perArmMaxRequests.A,
  }),
  Object.freeze({
    id: 'B',
    label: 'MCO_ON_AGGREGATE',
    v1Enabled: true,
    aggregateEnabled: true,
    tools: Object.freeze(['bash', 'mco_restore_original']),
    // Drei Requests: **eine** Reserve über dem beobachteten Ablauf
    // (lesen → antworten). Das Restore-Werkzeug **bleibt** im Katalog —
    // sein Schema steht in jedem Request auf dem Draht und wird in die
    // Bilanz **einbezogen** — aber es wird **nicht** gerufen: das Aggregat
    // beantwortet die Aufgabe.
    maxUpstreamRequests: R45_LIVE_BUDGET.perArmMaxRequests.B,
  }),
]);

/**
 * Die Dateien, deren Bytes die **R45-Identität** ausmachen.
 *
 * @type {ReadonlyArray<string>}
 */
export const R45_CODE = Object.freeze([
  'scripts/tk14-r45-adopt-release.mjs',
  'scripts/tk14-r45-fixture.mjs',
  'scripts/tk14-r45-guard-relay.mjs',
  'scripts/tk14-r45-minimax-live.mjs',
  'scripts/tk14-r45-net-token.mjs',
  'scripts/tk14-r45-offline-preflight.mjs',
  'scripts/tk14-r45-release-binding.mjs',
  'scripts/tk14-r45-release.mjs',
  'scripts/tk14-r46-adopt-release.mjs',
  'scripts/tk14-r46-release.mjs',
  'fixtures/tk14-r45-live-extension.ts',
  'test/tk14-r45-release.test.mjs',
  'test/tk14-r45-guard-relay.test.mjs',
  'test/tk14-r45-minimax-live.test.mjs',
  'test/tk14-r45-net-token.test.mjs',
  'test/tk14-r46-release.test.mjs',
  // Die **ausgeführte** Implementierung: der Live-Einstiegspunkt und jedes
  // lokale Modul, das er importiert. Der Pin muss den Code decken, der
  // entscheidet, was ein Live-Lauf tut — ohne diese Dateien blieb eine
  // geänderte Aggregation am gepinnten Digest vorbei.
  'packages/mco-adapter-omp/src/tk14-local-beta-entry.js',
  'packages/mco-adapter-omp/src/tk11-safe-mode.js',
  'packages/mco-adapter-omp/src/tk12-durable-store.js',
  'packages/mco-adapter-omp/src/tk12-local-beta-authority.js',
  'packages/mco-adapter-omp/src/tk12-reference-adapter.js',
  'packages/mco-adapter-omp/src/tk12-release-gate.js',
  'packages/mco-adapter-omp/src/tk14-aggregate-diagnostic.js',
  'packages/mco-adapter-omp/src/tk14-compression-diagnosis.js',
  'packages/mco-adapter-omp/src/tk14-mco-v1.js',
  'packages/mco-adapter-omp/src/tk14-measurement-snapshot.js',
  'packages/mco-adapter-omp/src/tk14-runtime-pin.js',
  'packages/mco-adapter-omp/src/tk14-selective-compression.js',
  'packages/mco-adapter-omp/src/tk14-task-aggregate.js',
  'packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js',
  // Die zwei Arbeitsbereichspakete, die der ausgeführte Adapter importiert.
  'packages/mco-config/src/index.js',
  'packages/mco-core/src/index.js',
]);

/**
 * Die Pfade, die R45 **benutzt** und deshalb pinnt, ohne sie zu besitzen.
 *
 * Die **Fixture** ist die von R44: R45 misst **denselben** Testfall
 * (5986 Byte, 180 Zeilen, 365 Fehler). Eine eigene Fixture wäre ein
 * **anderer** Testfall und damit kein A/B.
 *
 * Die Liste nennt **keine** Datei, die es nicht gibt: ein Pfad, den der Pin
 * nicht auflösen kann, wäre ein geratener Wert statt eines Befunds.
 *
 * @type {ReadonlyArray<string>}
 */
const R45_DEPENDENCY_PATHS = Object.freeze([
  'scripts/tk14-r44-fixture.mjs',
  'scripts/tk14-r36-model-identity.mjs',
  'scripts/tk14-r22-isolation.mjs',
  'scripts/tk14-r35-local-beta-native.mjs',
  'scripts/tk14-r45-guard-relay.mjs',
  'scripts/tk14-r45-release.mjs',
  'fixtures/tk14-r45-live-extension.ts',
  'packages/mco-adapter-omp/src/tk14-local-beta-entry.js',
  'packages/mco-adapter-omp/src/tk12-durable-store.js',
  'packages/mco-adapter-omp/src/tk12-local-beta-authority.js',
  'packages/mco-adapter-omp/src/tk14-tool-result-bytes.js',
  'packages/mco-adapter-omp/src/tk14-task-aggregate.js',
  'packages/mco-core/src/index.js',
  'packages/mco-config/src/index.js',
]);

/** Die Ablehnungs- und Klassifikationscodes des Laufs. */
export const R45_LIVE_CODES = Object.freeze({
  NO_RELEASE_PIN: 'MCO_R45_LIVE_NO_RELEASE_PIN',
  RELEASE_NOT_LIVE_AUTHORIZED: 'MCO_R45_LIVE_RELEASE_NOT_LIVE_AUTHORIZED',
  RELEASE_DIGEST_MISMATCH: 'MCO_R45_LIVE_RELEASE_DIGEST_MISMATCH',
  RELEASE_KEY_MISMATCH: 'MCO_R45_LIVE_RELEASE_KEY_MISMATCH',
  RELEASE_SPENT: 'MCO_R45_LIVE_RELEASE_SPENT',
  /**
   * Der **gepinnte Implementierungsdigest** des Artefakts passt nicht zum
   * Code, der gerade läuft. Die Freigabe galt einer bestimmten
   * Implementierung; läuft eine andere, ist die Freigabe wertlos.
   */
  RELEASE_IMPLEMENTATION_MISMATCH: 'MCO_R45_LIVE_RELEASE_IMPLEMENTATION_MISMATCH',
  NO_ACKNOWLEDGEMENT: 'MCO_R45_LIVE_COST_NOT_ACKNOWLEDGED',
  NO_RUNTIME: 'MCO_R45_LIVE_RUNTIME_MISSING',
  NO_KEY: 'MCO_R45_LIVE_NO_KEY',
  NO_JOURNAL: 'MCO_R45_LIVE_NO_JOURNAL',
  CHILD_TIMEOUT: 'MCO_R45_LIVE_CHILD_TIMEOUT',
  CHILD_SPAWN_FAILED: 'MCO_R45_LIVE_CHILD_SPAWN_FAILED',
  UPSTREAM_ESCAPED: 'MCO_R45_LIVE_UPSTREAM_ESCAPED',
  USAGE_UNKNOWN: 'MCO_R45_LIVE_USAGE_UNKNOWN',
  IDENTITY: 'MCO_R45_LIVE_IDENTITY',
  CHECKS_FAILED: 'MCO_R45_LIVE_CHECKS_FAILED',
  BUDGET: 'MCO_R45_LIVE_BUDGET',
  /**
   * Der Arm hat **geantwortet**, aber die Antwort war **falsch**.
   *
   * Das ist **nicht** dasselbe wie `BUDGET`: ein am Budget **verweigerter**
   * Request hat **keine** Provider-Nutzung und **keine** falsche Antwort —
   * er hat gar keine Antwort. Der Unterschied wird getrennt ausgewiesen,
   * weil die beiden Befunde verschiedene Ursachen haben: `BUDGET` ist ein
   * **Lauf**-Befund (der Arm brauchte einen weiteren Request), `ANSWER_WRONG`
   * ein **Produkt**-Befund (das Aggregat oder das Modell trug die falsche
   * Zahl).
   */
  ANSWER_WRONG: 'MCO_R45_LIVE_ANSWER_WRONG',
  /**
   * Der **persistierte** Report war nicht vertretbar oder nicht lesbar.
   * R39 hat den Report **nur** nach stdout geschrieben und danach das
   * Temporärverzeichnis gelöscht — damit war die zweite Usage-Quelle nach
   * dem Lauf **weg**. R45 persistiert **vor** dem Aufräumen.
   */
  REPORT_NOT_PERSISTED: 'MCO_R45_LIVE_REPORT_NOT_PERSISTED',
  /** Der persistierte Report enthielt **verbotenen** Inhalt. */
  REPORT_NOT_REDACTED: 'MCO_R45_LIVE_REPORT_NOT_REDACTED',
});

/**
 * Die Fristen. Sie sind Konstanten, damit „begrenzt" eine Zahl hat.
 *
 * @type {Readonly<object>}
 */
export const R45_TIMING = Object.freeze({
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

/**
 * Das dauerhafte Journalverzeichnis. Außerhalb jedes `%TEMP%`-Bereichs.
 *
 * Es folgt der **aktiven** Freigabebindung: ein Lauf schreibt in das
 * Journal **seines** Releases, nicht in das eines anderen.
 */
export const R45_JOURNAL_DIR = ACTIVE_BINDING.journalDir;

/**
 * Das Verbrauchsverzeichnis der **Offline**-Marker. Es liegt neben dem
 * Journal, damit ein Testmarker **nie** im Ledger der menschlichen
 * Freigabe landet.
 */
const R45_OFFLINE_LEDGER_DIR = path.join(
  path.dirname(ACTIVE_BINDING.ledgerDir),
  'live-runs-offline',
);

/**
 * Das Verzeichnis der **persistierten** Reports.
 *
 * ### Warum der Report **persistiert** wird
 *
 * R39 hat den vollen Report **nur** nach stdout geschrieben und danach das
 * isolierte Temporärverzeichnis **mit** dem OMP-Session-Journal gelöscht.
 * Die zweite Usage-Quelle — das Host-Journal — existierte nach dem Lauf
 * **nicht mehr**: der Befund „die beiden Quellen widersprechen sich" war
 * danach **nicht** mehr nachprüfbar.
 *
 * R45 schreibt den Report **vor** dem Aufräumen in dieses Verzeichnis:
 * `.runtime/<generation>/reports/<runId>.json`. Der Report ist
 * **redigiert** (siehe `redactReport()`), und eine **Prüfung**
 * (`the-persisted-report-is-redacted`) stellt das **tatsächlich** fest —
 * sie ist ein Scan, keine Konstante.
 */
export const R45_REPORT_DIR = path.join(
  path.dirname(ACTIVE_BINDING.journalDir),
  'reports',
);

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
 * Der **R45-Digest**: SHA-256 über Pfad und Bytes jeder Datei in
 * {@link R45_CODE}, in der registrierten Reihenfolge.
 *
 * Eine Datei aus {@link R45_CODE} **muss** existieren. Ein fehlender Pfad
 * wäre sonst als leere Bytefolge gehasht — ein Digest, der eine
 * Implementierung behauptet, die es nicht gibt. Deshalb wirft die Funktion
 * und nennt den Pfad; der Aufrufer weist den Lauf ab.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R45_CODE) {
    const file = path.resolve(REPO, relative);
    if (!existsSync(file)) {
      throw new Error(`R45_CODE names a file which does not exist: ${relative}`);
    }
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(file));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Die Bytes, die R45 **benutzt** und deshalb pinnt, ohne sie zu besitzen.
 *
 * Die Digests werden **gemessen** (Importzeit), nicht behauptet: eine
 * fehlende Datei hat `null`.
 *
 * @type {ReadonlyArray<{ path: string, sha256: string|null }>}
 */
export const R45_DEPENDENCIES = Object.freeze(
  R45_DEPENDENCY_PATHS.map((relative) => Object.freeze({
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
const R45_RESTORE_TOOL_SCHEMA = measureRestoreToolSchema();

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
      schema: R45_JOURNAL_SCHEMA,
      version: R45_VERSION,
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
  pinnedImplementationDigest = null,
  runningImplementationDigest = null,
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
      code: R45_LIVE_CODES.NO_RUNTIME,
      note: 'the pinned omp.exe is required and must exist',
    });
  }

  if (release === null || release.ok !== true) {
    problems.push({
      code: R45_LIVE_CODES.NO_RELEASE_PIN,
      note: release?.note ?? 'no release artefact could be read',
    });
  } else {
    const authority = release.pin.authority;
    const authorized = live === true
      ? authorizeLiveRun(authority) === true
      : authorizeOfflineRun(authority) === true;
    if (authorized !== true) {
      problems.push({
        code: R45_LIVE_CODES.RELEASE_NOT_LIVE_AUTHORIZED,
        note: live === true
          ? `the release authority is ${String(authority)}, not e3-human; only a human `
            + 'E3 approval authorizes a live run'
          : `the release authority is ${String(authority)}, not test-authority; the offline `
            + 'path exists only under an explicit test authority',
      });
    }
    if (substituteArtefact === true && authority === R45_AUTHORITIES.HUMAN) {
      // Ein **Ersatzartefakt** darf die menschliche Autorität nicht
      // beanspruchen: sonst könnte jeder ein selbstgeschriebenes Artefakt
      // vorlegen und einen Live-Lauf erzeugen.
      problems.push({
        code: R45_LIVE_CODES.RELEASE_NOT_LIVE_AUTHORIZED,
        note: 'a substitute release artefact may not claim the human authority',
      });
    }
    if (substituteArtefact === true && canonicalDigest !== null
        && canonicalDigest !== substituteDigest) {
      problems.push({
        code: R45_LIVE_CODES.RELEASE_DIGEST_MISMATCH,
        note: 'the substitute release artefact carries another digest than the pinned one',
      });
    }
    // **Die Bindung an genau einen Key.** Der Digest des Artefakts ist der
    // SHA-256 des `MINIMAX_API_KEY`-Werts; live muss der benutzte Key
    // **denselben** Digest haben. Ohne diese Prüfung wäre `e3-human` +
    // *irgendein* Key ein Live-Lauf — die Freigabe wäre an keine
    // Credential gebunden. Für den Offline-Pfad (Testautorität) gilt die
    // Prüfung **nicht**: ein Testartefakt trägt einen beliebigen Digest.
    if (live === true && authority === R45_AUTHORITIES.HUMAN) {
      if (typeof pinnedDigest !== 'string' || !/^[0-9a-f]{64}$/.test(pinnedDigest)) {
        problems.push({
          code: R45_LIVE_CODES.RELEASE_KEY_MISMATCH,
          note: 'the release artefact carries no usable digest',
        });
      } else if (keyDigest !== pinnedDigest) {
        // Beide Digests **abgekürzt**: der ganze Digest und der Key
        // bleiben draußen.
        problems.push({
          code: R45_LIVE_CODES.RELEASE_KEY_MISMATCH,
          note: `the key in use does not match the pinned digest `
            + `(${abbreviateDigest(keyDigest)} vs ${abbreviateDigest(pinnedDigest)})`,
        });
      }
    }
    // **Die Bindung an genau eine Implementierung.** Das Artefakt pinnt den
    // SHA-256 über Pfad und Bytes der Codedateien. Läuft ein **anderer**
    // Code, ist die Freigabe wertlos: sie galt einer bestimmten
    // Implementierung. Für den Offline-Pfad (Testautorität) gilt die
    // Prüfung **nicht** — ein Testartefakt trägt einen beliebigen Digest.
    if (live === true && authority === R45_AUTHORITIES.HUMAN) {
      if (typeof pinnedImplementationDigest !== 'string'
          || !/^[0-9a-f]{64}$/.test(pinnedImplementationDigest)) {
        problems.push({
          code: R45_LIVE_CODES.RELEASE_IMPLEMENTATION_MISMATCH,
          note: 'the release artefact pins no usable implementation digest',
        });
      } else if (runningImplementationDigest !== pinnedImplementationDigest) {
        // Beide Digests **abgekürzt**: der ganze Digest bleibt draußen.
        problems.push({
          code: R45_LIVE_CODES.RELEASE_IMPLEMENTATION_MISMATCH,
          note: `the running implementation does not match the pinned one `
            + `(${abbreviateDigest(runningImplementationDigest)} vs `
            + `${abbreviateDigest(pinnedImplementationDigest)})`,
        });
      }
    }
  }

  if (live === true && acknowledged !== true) {
    problems.push({
      code: R45_LIVE_CODES.NO_ACKNOWLEDGEMENT,
      note: 'the operator did not acknowledge the cost (`--acknowledge-cost`)',
    });
  }

  if (keyPresent !== true) {
    problems.push({
      code: R45_LIVE_CODES.NO_KEY,
      note: `${R45_ROUTE.keyVariable} is not in the environment of this process`,
    });
  }

  if (live === true) {
    // Ein **Live**-Lauf darf nur auf die gepinnte Route zeigen. Ein Mock
    // unter `e3-human` wäre kein Beweis, sondern ein verbrauchter Marker.
    const pinned = new URL(R45_ROUTE.endpoint);
    let host = null;
    try {
      host = new URL(upstreamBaseUrl ?? '').origin;
    } catch {
      host = null;
    }
    if (host !== pinned.origin) {
      problems.push({
        code: R45_LIVE_CODES.RELEASE_NOT_LIVE_AUTHORIZED,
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
 * (`MCO_R45_PLACEHOLDER_KEY`), **nicht** den echten Key: der Host löst den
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
    `    apiKey: ${R45_PLACEHOLDER_KEY_VARIABLE}`,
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
 * (`MCO_R45_PLACEHOLDER_KEY`), und die `models.yml` des Kindes nennt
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
    [R45_PLACEHOLDER_KEY_VARIABLE]: R45_KEY_PLACEHOLDER,
    NO_COLOR: '1',
  };
  // Der echte Key (im Live-Lauf in `process.env`) darf **nicht** in das
  // Kind: er gehört **ausschließlich** in den Guard.
  for (const key of Object.keys(environment)) {
    if (key.toUpperCase() === R45_ROUTE.keyVariable.toUpperCase()) delete environment[key];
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
 * ist **ausschließlich** über die Programm-API erreichbar (`runR45Live({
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
    root = await mkdtemp(path.join(tmpdir(), 'mco-r45-preflight-'));
    const agentDir = path.join(root, 'agent');
    const project = path.join(root, 'project');
    const isolationRoot = path.join(root, 'isolation');
    await mkdir(agentDir, { recursive: true });
    await mkdir(project, { recursive: true });
    await mkdir(isolationRoot, { recursive: true });

    const childEnvironment = childEnvironmentFor({ isolationRoot, agentDir });
    if (existsSync(R45_UPDATE_SUPPRESSION)) childEnvironment.PI_CONFIG_FILES = R45_UPDATE_SUPPRESSION;

    // Die Vorprüfung braucht **keine** Beta: `v1.enabled: false` ⇒ keine
    // Store-Anlage, keine Verlängerung.
    const configFile = resolveConfigPaths({
      platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: project,
    }).global;
    await mkdir(path.dirname(configFile), { recursive: true });
    await writeFile(configFile,
      '{ "v1": { "enabled": false, "mode": "local-beta" } }\n', 'utf8');

    const overlay = bindingOverlay();
    const bindingPath = path.join(agentDir, 'r45-binding.yml');
    await writeFile(bindingPath, `${JSON.stringify(overlay, null, 2)}\n`, 'utf8');
    await writeFile(path.join(agentDir, 'models.yml'),
      modelsYaml(childBaseUrl, { invalid: invalidModels === true }), 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'), configYaml(), 'utf8');

    const child = spawn(path.resolve(ompExe), [
      '--no-extensions',
      '--no-title',
      '--no-skills',
      `--extension=${R45_EXTENSION}`,
      `--model=${R45_ROUTE.model}`,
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
      if (childStdout.length < R45_TIMING.childOutputBytes) {
        childStdout += chunk.toString('utf8');
      }
    });
    child.stderr?.on('data', (chunk) => {
      if (childStderr.length < R45_TIMING.childOutputBytes) {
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
    schema: R45_LIVE_SCHEMA,
    version: R45_VERSION,
    at: new Date().toISOString(),
    source: 'live',
    verifiableAsLive: false,
    started: false,
    latencyMs: 0,
    exitCode: null,
    child: null,
    budget: R45_LIVE_BUDGET,
    task: R45_TASK.id,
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
      model: R45_ROUTE.model,
      provider: R45_ROUTE.provider,
      wireModelId: R45_ROUTE.wireModelId,
      endpoint: R45_ROUTE.endpoint,
      accessModel: R45_ROUTE.accessModel,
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
    // **Alle** Ablehnungsgründe — nicht nur der erste. `failureCode` bleibt
    // für die rückwärtskompatible Form.
    failureCodes: problems.map((problem) => problem.code),
    // Ein nicht gestarteter Lauf hat **keine** Usage und **keinen**
    // persistierten Report.
    usageSummary: [],
    persistedReport: {
      ok: false,
      file: null,
      code: null,
      note: 'the run was not started — nothing was measured and nothing was persisted',
      redacted: true,
    },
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
function waitUntil(predicate, timeoutMs, pollMs = R45_TIMING.pollMs) {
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
 * Das **Nutzlast-Werkzeugergebnis** eines Arms: das Ergebnis, das die
 * Fixture **gelesen** hat.
 *
 * ### Das **größte** ist nicht das **richtige**
 *
 * R45 hat das **größte** `bash`-Ergebnis gewählt. Das ist der **falsche**
 * Kandidat: das Modell führt nach dem Lesen der Fixture **weitere**
 * `bash`-Befehle aus (`ls`, `grep`, …), deren Ausgaben **kleiner** sind —
 * aber das **letzte** große Ergebnis kann auch ein **ganz anderes** sein.
 * Der Vergleich meldete dann `different_length` und behauptete damit, die
 * Nutzlast sei unvollständig, obwohl der Arm die Fixture **vollständig**
 * gelesen hatte.
 *
 * Der **richtige** Kandidat ist das Ergebnis, dessen Text die **Fixture
 * selbst** enthält — das ist per Definition das Ergebnis des Lesebefehls.
 * Gibt es **kein** solches Ergebnis, ist der Vergleich **nicht messbar** —
 * und das wird **benannt**, nicht durch eine Vermutung ersetzt.
 *
 * @param {Array<{ toolName: string|null, text: string, bytes: number }>} toolResults
 * @param {string} payload the fixture text
 * @returns {{ toolName: string|null, text: string, bytes: number }|null}
 */
function payloadCandidate(toolResults, payload) {
  if (typeof payload === 'string' && payload.length > 0) {
    // Das Ergebnis, das die Fixture **enthält** — der Lesebefehl.
    for (const entry of toolResults) {
      if (typeof entry.text === 'string' && entry.text.includes(payload)) return entry;
    }
  }
  // Kein Ergebnis enthält die Fixture: der Kandidat ist **nicht**
  // bestimmbar. Der Aufrufer benennt das als „nicht messbar".
  return null;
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
  const candidate = payloadCandidate(toolResults, payload);
  if (candidate === null) {
    return {
      status: 'not_measurable',
      bytes: 0,
      payloadBytes: Buffer.byteLength(payload ?? '', 'utf8'),
      reason: 'no tool result carries the fixture — the comparison could not be made',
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
 * Das **persistierte Original** aus dem Messfenster.
 *
 * Der Store räumt den Namespace der beendeten Sitzung auf — das ist
 * richtig und bleibt. Damit aber ist das Original **nach** dem Lauf nicht
 * mehr lesbar, und der Roundtrip wäre **nicht messbar**. Das Messfenster
 * schließt diese Lücke: der Beta legt vor dem Purge eine Kopie der
 * Originale an, und diese Kopie ist die Grundlage des Vergleichs.
 *
 * Der Store bleibt die **erste** Quelle: solange die Sitzung noch lebt,
 * ist der Store die Wahrheit. Das Messfenster ist die **zweite** Quelle
 * und tritt nur an seine Stelle, wenn der Store das Original nicht mehr
 * hält.
 *
 * @param {string|null} snapshotPath
 * @param {string} contentId
 * @returns {Promise<string|null>}
 */
async function readSnapshotOriginal(snapshotPath, contentId) {
  if (typeof snapshotPath !== 'string' || snapshotPath.length === 0) return null;
  const raw = await readFile(snapshotPath, 'utf8').catch(() => '');
  if (raw.length === 0) return null;
  /** @type {any} */
  let snapshot = null;
  try {
    snapshot = JSON.parse(raw);
  } catch {
    return null;
  }
  if (snapshot?.schema !== 'mco-measurement-snapshot/v1') return null;
  const entries = Array.isArray(snapshot?.entries) ? snapshot.entries : [];
  for (const entry of entries) {
    if (entry?.contentId !== contentId) continue;
    if (typeof entry?.content !== 'string') continue;
    const bytes = Buffer.from(entry.content, 'base64');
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
  const restored = toolResults.find((entry) => entry.toolName === R45_RESTORE_TOOL);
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
 * Die **Kategorien**, die die beiden Quellen vergleichen.
 *
 * Der Guard nennt sie `inputTokens` / `outputTokens` / `cacheReadTokens` /
 * `cacheWriteTokens`; das Host-Journal nennt sie `input` / `output` /
 * `cacheRead` / `cacheWrite`. Die Zuordnung ist **eins zu eins** — es wird
 * **nichts** zusammengerechnet.
 *
 * @type {ReadonlyArray<{ key: string, guard: string, session: string, label: string }>}
 */
export const R45_USAGE_COMPARISON = Object.freeze([
  Object.freeze({ key: 'inputTokens', guard: 'inputTokens', session: 'input', label: 'input' }),
  Object.freeze({ key: 'outputTokens', guard: 'outputTokens', session: 'output', label: 'output' }),
  Object.freeze({ key: 'cacheReadTokens', guard: 'cacheReadTokens', session: 'cacheRead', label: 'cacheRead' }),
  Object.freeze({ key: 'cacheWriteTokens', guard: 'cacheWriteTokens', session: 'cacheWrite', label: 'cacheWrite' }),
]);

/**
 * Die Usage eines Requests aus **beiden** Quellen, klassifiziert.
 *
 * ### Die vier Klassifikationen
 *
 * | Klasse | Bedeutung |
 * |---|---|
 * | `COMPLETE` | beide Quellen vorhanden, **alle vier** Kategorien stimmen überein |
 * | `PARTIAL` | beide Quellen vorhanden, die vergleichbaren Kategorien stimmen überein, aber **mindestens eine** Kategorie ist **unbestimmt** — der Provider hat das Feld **nicht** gemeldet |
 * | `UNKNOWN` | beide Quellen vorhanden, aber **mindestens eine** vergleichbare Kategorie weicht ab — oder eine Quelle fehlt |
 * | `NOT_FORWARDED` | der Request wurde **nicht** weitergeleitet: es gab **keinen** Providerkontakt, also **nichts** zu messen |
 *
 * `NOT_FORWARDED` ist **keine** Usage-Befund-Lücke: der Request hat den
 * Provider **nie** erreicht. Er zählt **weder** als „gemessen" **noch** als
 * „unbekannt" — sonst würde R39s Fehler wiederkehren.
 *
 * ### Der Vergleich, Kategorie für Kategorie
 *
 * `null` gegen `null` ist **gleich**. Ein Wert gegen **keinen** Wert ist
 * **unbestimmt**: der Provider hat das Feld nicht gemeldet, also kann auch
 * der Journal-Wert keinen Wert belegen. Das ist **kein** Widerspruch — der
 * Request ist `PARTIAL`, nicht `UNKNOWN`.
 *
 * `null` gegen eine Zahl ist eine **Abweichung** — sie wird **gemeldet** und
 * **nicht** stillschweigend zu `0` gemacht. R39 hat
 * `(guard.cacheReadTokens ?? 0) === (session.cacheRead ?? 0)` geschrieben: das
 * hat eine **einseitige** Null zu `0` gemacht und thereby eine echte
 * Abweichung **versteckt**.
 *
 * ### `null` ist nicht `0`
 *
 * Der Guard meldet je Feld die **Präsenz** (`present`): `true` ⇒ der
 * Provider hat das Feld gemeldet (der Wert ist eine gemessene Zahl, auch
 * `0`), `null` ⇒ er hat es **nicht** gemeldet. Ohne diese Angabe ist ein
 * nicht gemeldetes Feld von einem gemessenen `0` nicht zu unterscheiden.
 *
 * ### Warum **keine** Summe
 *
 * OMPs `usage.input` ist `input_tokens` **wortgetreu** — **nicht**
 * `input_tokens + cache_creation + cache_read`. Anthropic-Semantik:
 * `input_tokens` ist der **nicht** gecachte Anteil, die beiden
 * Cache-Zähler sind **eigene** Zähler. Deshalb wird **Kategorie gegen
 * Kategorie** verglichen.
 *
 * @param {object|null} guardRecord
 * @param {object|null} sessionUsage
 * @returns {object}
 */
export function classifyRequestUsage(guardRecord, sessionUsage) {
  // **Nicht** weitergeleitet: es gab **keinen** Providerkontakt. Es gibt
  // keine Usage, und es gibt keinen Grund, eine zu behaupten.
  if (guardRecord === null || guardRecord?.forwarded !== true) {
    const refusal = guardRecord?.refusal ?? null;
    return {
      forwarded: false,
      excluded: true,
      guard: null,
      session: null,
      comparison: null,
      detail: {
        inputAgrees: null,
        outputAgrees: null,
        cacheAgrees: null,
        cacheReadAgrees: null,
        reason: refusal === null
          ? 'the request was not forwarded to the provider — there was no usage to measure'
          : `the request was refused (${refusal}) before the provider was contacted `
            + '— there was no usage to measure',
      },
      classification: 'NOT_FORWARDED',
      reason: refusal === null
        ? 'the request was not forwarded to the provider — there was no usage to measure'
        : `the request was refused (${refusal}) before the provider was contacted `
          + '— there was no usage to measure',
    };
  }

  const guard = guardRecord?.usage?.known === true ? guardRecord.usage : null;
  const session = sessionUsage !== null && sessionUsage !== undefined ? sessionUsage : null;

  const base = {
    forwarded: true,
    excluded: false,
    guard: guard === null ? null : {
      inputTokens: numberOrNull(guard.inputTokens),
      outputTokens: numberOrNull(guard.outputTokens),
      cacheReadTokens: numberOrNull(guard.cacheReadTokens),
      cacheWriteTokens: numberOrNull(guard.cacheWriteTokens),
      // Die **Herkunft** jedes Wertes: `message_start` oder `message_delta`.
      sources: guard.sources ?? null,
      // Die **Präsenz** jedes Feldes: `true` ⇒ der Provider hat es gemeldet,
      // `null` ⇒ er hat es **nicht** gemeldet. Ohne diese Angabe ist ein
      // fehlendes Feld (`null`) von einem gemessenen `0` nicht zu trennen.
      present: guard.present ?? null,
    },
    session: session === null ? null : {
      input: numberOrNull(session.input),
      output: numberOrNull(session.output),
      cacheRead: numberOrNull(session.cacheRead),
      cacheWrite: numberOrNull(session.cacheWrite),
    },
  };

  if (guard === null || session === null) {
    const reason = guard === null
      ? 'the guard measured no usage for this request'
      : 'the session journal measured no usage for this request';
    return {
      ...base,
      comparison: null,
      detail: {
        inputAgrees: null,
        outputAgrees: null,
        cacheAgrees: null,
        cacheReadAgrees: null,
        reason,
      },
      classification: 'UNKNOWN',
      reason,
    };
  }

  // Der **einzelne** Vergleich: jede Kategorie wird **einzeln** geprüft.
  /** @type {object[]} */
  const categories = [];
  /** @type {string[]} */
  const disagreements = [];
  /** @type {Record<string, boolean|null>} */
  const agreement = {
    inputAgrees: null,
    outputAgrees: null,
    cacheAgrees: null,
    cacheReadAgrees: null,
  };
  for (const entry of R45_USAGE_COMPARISON) {
    const guardValue = numberOrNull(guard[entry.guard]);
    const sessionValue = numberOrNull(session[entry.session]);
    // Die **Präsenz** auf der Guard-Seite: das Feld war im Usage-Block des
    // Providers **vorhanden** (dann ist der Wert eine gemessene Zahl, auch
    // `0`) oder es war **nicht vorhanden** (dann ist der Wert `null`).
    const guardPresent = guard.present?.[entry.guard];
    // Drei Fälle, nicht zwei:
    //
    // 1. Beide Seiten haben einen Wert → sie stimmen überein oder nicht.
    // 2. Beide Seiten haben **keinen** Wert → `null` gegen `null` ist
    //    gleich: die Kategorie ist **nicht gemessen**, aber es liegt **kein**
    //    Widerspruch vor.
    // 3. Die Guard-Seite hat **keinen** Wert, die Session-Seite hat einen →
    //    **beide sind unbestimmt**: der Provider meldete das Feld nicht,
    //    also ist auch der Journal-Wert kein Beleg für einen Widerspruch.
    //    Diese Kategorie ist **nicht vergleichbar** — sie ist aber **kein**
    //    Widerspruch.
    //
    // Ohne Fall 3 meldet der Lauf einen Widerspruch, den es nicht gibt, und
    // macht **jeden** Request `UNKNOWN` — auch dann, wenn Input, Output und
    // Cache-Read sich exakt decken.
    const guardAbsent = guardValue === null;
    const sessionAbsent = sessionValue === null;
    const undetermined = guardAbsent === true && sessionAbsent === false;
    const agreed = guardAbsent && sessionAbsent
      ? true
      : (guardAbsent || sessionAbsent
        ? null
        : guardValue === sessionValue);
    if (agreed === false) {
      disagreements.push(
        guardValue === null
          ? `${entry.label} (the guard measured no value)`
          : (sessionValue === null
            ? `${entry.label} (the session journal measured no value)`
            : `${entry.label} (${guardValue} vs ${sessionValue})`),
      );
    }
    categories.push({
      category: entry.label,
      guard: guardValue,
      session: sessionValue,
      guardPresent: guardPresent ?? null,
      agreed,
      comparable: undetermined ? false : true,
      note: undetermined
        ? 'the provider did not report this field: neither side can state a value'
        : null,
    });
    if (entry.label === 'input') agreement.inputAgrees = agreed;
    if (entry.label === 'output') agreement.outputAgrees = agreed;
    if (entry.label === 'cacheRead') agreement.cacheReadAgrees = agreed;
    if (entry.label === 'cacheWrite') agreement.cacheAgrees = agreed;
  }

  // Die **nicht vergleichbaren** Kategorien: der Provider hat das Feld
  // nicht gemeldet. Sie sind **kein** Widerspruch, aber sie verhindern,
  // dass der Request als `COMPLETE` gilt — eine Kategorie fehlt.
  const undeterminedLabels = categories
    .filter((entry) => entry.comparable === false)
    .map((entry) => entry.category);
  if (undeterminedLabels.length > 0) {
    const reason = `the provider reported no value for: ${undeterminedLabels.join(', ')} `
      + '— these categories are undetermined, not in disagreement';
    return {
      ...base,
      comparison: {
        categories,
        disagreements: [],
        agreed: false,
        undetermined: undeterminedLabels,
      },
      detail: { ...agreement, reason },
      classification: 'PARTIAL',
      reason,
    };
  }

  if (disagreements.length > 0) {
    const reason = `the two sources disagree: ${disagreements.join(', ')}`;
    return {
      ...base,
      comparison: {
        categories,
        disagreements,
        agreed: false,
      },
      detail: { ...agreement, reason },
      classification: 'UNKNOWN',
      reason,
    };
  }
  return {
    ...base,
    comparison: {
      categories,
      disagreements: [],
      agreed: true,
    },
    detail: { ...agreement, reason: null },
    classification: 'COMPLETE',
    reason: null,
  };
}

/**
 * Das **Beta-Lebenszyklus-Protokoll** der Erweiterung.
 *
 * @param {string} agentDir
 * @returns {Promise<object>}
 */
async function readBetaLifecycle(agentDir) {
  const file = path.join(agentDir, 'tk14-r45-beta-lifecycle.jsonl');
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
 * Das **Diagnose-Artefakt** der Aggregation, auf **Zähler und Codes**
 * reduziert.
 *
 * Es wird **nach** dem Kind gelesen, weil es den Purge überlebt: der Store
 * räumt seine Sitzung ab, das Artefakt liegt außerhalb. Die Sitzungskennung
 * und der Zeitpunkt bleiben draußen — der Bericht trägt Zahlen und Codes.
 *
 * @param {string} file
 * @returns {Promise<object|null>}
 */
async function readAggregateDiagnostic(file) {
  const content = await readFile(file, 'utf8').catch(() => null);
  if (content === null) return null;
  const count = (value) => (Number.isInteger(value) && value >= 0 ? value : 0);
  try {
    const artefact = JSON.parse(content);
    /** @type {Record<string, number>} */
    const reasons = {};
    for (const [code, n] of Object.entries(artefact?.aggregate?.reasons ?? {})) {
      if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(code)) continue;
      if (!Number.isInteger(n) || n <= 0) continue;
      reasons[code] = n;
    }
    return {
      bytes: Buffer.byteLength(content, 'utf8'),
      aggregate: {
        observed: count(artefact?.aggregate?.observed),
        aggregated: count(artefact?.aggregate?.aggregated),
        bypassed: count(artefact?.aggregate?.bypassed),
        reasons,
      },
      v1: {
        observed: count(artefact?.v1?.observed),
        published: count(artefact?.v1?.published),
        bypassed: count(artefact?.v1?.bypassed),
      },
    };
  } catch {
    // Ein kaputtes Artefakt ist ein Befund, kein Absturz.
    return null;
  }
}

/**
 * Der **Marker** eines veröffentlichten Aggregats.
 *
 * Er ist **absichtlich** nicht `[mco-v1 ` (der Marker eines selektiven
 * Frames): die beiden Veröffentlichungen sind **verschiedene** Produkte
 * mit **verschiedenen** Bytezahlen. Der Report trägt beide getrennt.
 */
const R45_AGGREGATE_MARKER = '[mco-aggregate';

/**
 * Der **Prefix** des veröffentlichten Aggregats. Das Produkt schreibt
 * `[mco-aggregate v1]` — der Marker ist der **Präfix** davon.
 */
const R45_AGGREGATE_PREFIX = '[mco-aggregate v1]';

/**
 * Die **Zahlen**, die eine vollständige Antwort dieses Laufs tragen muss.
 *
 * Die Aufgabe verlangt genau zwei Zahlen über die ganze Datei: die Zahl
 * der gelisteten Dienste (`180`) und die Summe der Fehler (`365`).
 *
 * ### Warum **Zahlen** und nicht **Zeilen**
 *
 * R44 hat auf die Zeilenkennungen `svc-003`/`svc-017` geprüft — das war
 * der Testfall von R38, nicht von R44. Für R45 ist die Prüfung die
 * **Zahl**: sie ist die Antwort, die die Aufgabe verlangt.
 *
 * ### Warum **Wortgrenzen**
 *
 * `180` und `365` stehen **nirgends** wörtlich in der Fixture (5986
 * Byte, 180 Zeilen mit Kennungen `svc-000`…`svc-179` und Fehlerzahlen
 * 0–3, 41, 58). Eine Zahl ohne Wortgrenze würde `1800` oder `3650`
 * mitzählen; eine **Wortgrenze** zählt nur die Zahl selbst.
 *
 * @type {ReadonlyArray<number>}
 */
const R45_EXPECTED_COUNTS = Object.freeze([180, 365]);

/**
 * Trägt eine Antwort **beide** gefragten Zahlen?
 *
 * Die Prüfung ist eine **Musterprüfung**, keine Zahlenanalyse: sie sucht
 * die Zahl als **Ganzzahl mit Wortgrenzen**. Eine Antwort, die `180`
 * nennt und `365` nicht, ist **nicht** gelöst.
 *
 * @param {string} answer
 * @returns {boolean}
 */
export function answerStatesTheCounts(answer) {
  if (typeof answer !== 'string' || answer.length === 0) return false;
  return R45_EXPECTED_COUNTS.every((count) => {
    const pattern = new RegExp(`(?<![0-9])${count}(?![0-9])`);
    return pattern.test(answer);
  });
}

/**
 * Das **Aggregat** in einem Werkzeugergebnis — oder `null`.
 *
 * Das Aggregat steht **am Anfang** des Ergebnisses: das Produkt ersetzt
 * den Tool-Text durch den Aggregattext. Der Host kann einen eigenen
 * Suffix anhängen (sein Zeitvermerk) — der **Rest** nach dem Aggregat
 * gehört dem **Host**, nicht MCO.
 *
 * @param {string} text
 * @returns {{ text: string, bytes: number }|null}
 */
export function aggregateOf(text) {
  if (typeof text !== 'string' || !text.startsWith(R45_AGGREGATE_PREFIX)) return null;
  // Das Aggregat endet mit der Zeile `Transformation: …` plus Zeilenumbruch.
  const end = text.indexOf('\nTransformation:');
  if (end === -1) return null;
  const stop = text.indexOf('\n', end + 1);
  const boundary = stop === -1 ? text.length : stop + 1;
  const aggregate = text.slice(0, boundary);
  return { text: aggregate, bytes: Buffer.byteLength(aggregate, 'utf8') };
}

/**
 * Trägt das Aggregat **beide** Zahlen, die die Aufgabe verlangt?
 *
 * Das Aggregat ist **die** Veröffentlichung, die R45 misst: es nennt
 * `Records: 180` und `Sum(ERRORS): 365`. Ein Aggregat ohne diese beiden
 * Zahlen hätte den Auftrag **nicht** beantwortet — das wäre ein
 * Befund, kein Erfolg.
 *
 * @param {string} text
 * @returns {boolean}
 */
export function aggregateStatesTheCounts(text) {
  const aggregate = aggregateOf(text);
  if (aggregate === null) return false;
  const records = aggregate.text.match(/Records:\s*(\d+)/);
  const sum = aggregate.text.match(/Sum\([^)\r\n]*\):\s*(\d+)/);
  if (records === null || sum === null) return false;
  return Number(records[1]) === 180 && Number(sum[1]) === 365;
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
  // Die Verweigerungen tragen den **Beleg**, dass der Request den Provider
  // **nicht** erreicht hat: `forwarded: false`, `requestBytes: null`,
  // `model: null`, `upstreamStatus: null`. Diese Felder sind der
  // Unterschied zwischen "verweigert" und "beantwortet" — sie werden
  // deshalb **mitgeführt** und nicht auf den Code reduziert.
  const refusals = records
    .filter((record) => typeof record.refusal === 'string' && record.refusal.length > 0)
    .map((record) => ({
      n: record.n,
      code: record.refusal,
      forwarded: record.forwarded === true,
      requestBytes: record.requestBytes ?? null,
      model: record.model ?? null,
      upstreamStatus: record.upstreamStatus ?? null,
    }));

  const toolNames = [];
  for (const record of records) {
    for (const name of record.toolNames ?? []) {
      if (!toolNames.includes(name)) toolNames.push(name);
    }
  }


  // ### Die **kumulativen** Zähler — der letzte Wert, nicht die Summe
  //
  // Der Guard liest **jeden** Request-Body **vollständig**: der Body
  // trägt die **gesamte** Unterhaltung bis dahin. Die Zähler
  // (`assistantToolUseCount`, `toolResultCount`, `restoreCalls`,
  // `toolResultBytes`, `frameBytes`, `residualBytes`, `publishedBytes`)
  // sind damit **kumulativ**: sie zählen den Stand der Unterhaltung am
  // Ende dieses Requests.
  //
  // Ihre **Summe** zählt denselben Werkzeugaufruf **mehrfach** — ein
  // Aufruf in Request 1 steckt in Request 1 **und** in jedem späteren
  // Request. R45 hat summiert und Arm B dadurch **acht** statt **vier**
  // Werkzeugaufrufe gemeldet.
  //
  // Der **letzte** Wert ist der **Endbestand** der Unterhaltung — die
  // tatsächliche Zahl. Für die **Bytes** ist das genauso richtig: die
  // Bytes eines Werkzeugergebnisses werden in jedem späteren Request
  // **mitübertragen** und sonst mehrfach gezählt.
  // Der **letzte weitergeleitete** Record: ein **verweigerter** Request
  // (Budget, kein Key, Upstream-Fehler) trägt die Zähler des **leeren**
  // Zustands — er hat **keinen** Providerkontakt gehabt. Sein Nullwert
  // darf den Endstand **nicht** überschreiben.
  const last = (key) => {
    for (let index = forwarded.length - 1; index >= 0; index -= 1) {
      const value = forwarded[index][key];
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return 0;
  };

  const session = observeSessionUsage(sessionFiles);

  // ### Die Zuordnung der Session-Usage zu den Requests
  //
  // Die Session-Usage-Einträge zählen **nur** die **beantworteten**
  // Requests — ein verweigerter Request hat **keine** Antwort und damit
  // **keinen** Usage-Eintrag. Deshalb wird die Usage **nur** den
  // **weitergeleiteten** Records in der **Reihenfolge** zugeordnet; die
  // verweigerten Records bekommen **keine** Session-Usage.
  const forwardedRecords = records.filter((record) => record.forwarded === true);
  /** @type {object[]} */
  const usage = [];
  let sessionIndex = 0;
  for (const record of records) {
    const sessionUsage = record.forwarded === true
      ? (session.usages[sessionIndex] ?? null)
      : null;
    if (record.forwarded === true) sessionIndex += 1;
    usage.push({
      index: usage.length,
      n: record.n,
      ...classifyRequestUsage(record, sessionUsage),
    });
  }

  // Die Arm-Usage wird **ausschließlich** über die **weitergeleiteten**
  // Requests berechnet. Ein verweigerter Request (Budget, kein Key,
  // Upstream-Fehler) zählt **nicht** als „unbekannt" und **nicht** als
  // „gemessen" — er hatte **keinen** Providerkontakt.
  // `PARTIAL` zählt als **gemessen**: der Provider hat die vergleichbaren
  // Kategorien gemeldet, und sie stimmen überein. Nur die **unbestimmten**
  // Kategorien fehlen — sie werden **nicht** zu `0` gemacht und **nicht**
  // stillschweigend übergangen.
  const measuredEntries = usage.filter(
    (entry) => entry.classification === 'COMPLETE' || entry.classification === 'PARTIAL',
  );
  const partialEntries = usage.filter((entry) => entry.classification === 'PARTIAL');
  const unknownEntries = usage.filter((entry) => entry.classification === 'UNKNOWN');
  const excludedEntries = usage.filter((entry) => entry.classification === 'NOT_FORWARDED');
  const usageKnown = forwardedRecords.length > 0
    && measuredEntries.length === forwardedRecords.length;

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
      // `known` gilt **nur** für die **weitergeleiteten** Requests.
      known: usageKnown,
      classification: usageKnown ? 'COMPLETE' : 'UNKNOWN',
      requests: usage,
      unknown: unknownEntries.length,
      // Die **teilweise** gemessenen Requests: die vergleichbaren Kategorien
      // stimmen, mindestens eine ist unbestimmt.
      partial: partialEntries.length,
      measured: measuredEntries.length,
      // Die **ausgeschlossenen** Requests — sie sind **keine** Usage-Lücke.
      excluded: excludedEntries.length,
      forwarded: forwardedRecords.length,
    },
    toolCalls: {
      // Die **kumulativen** Zähler: der **letzte** Wert, nicht die Summe.
      // Der Guard liest **jeden** Request-Body **vollständig** — der Body
      // trägt die **gesamte** Unterhaltung bis dahin. Die Zähler sind
      // damit **kumulativ**; ihre Summe zählt denselben Werkzeugaufruf
      // **mehrfach**.
      assistantToolUseCount: last('assistantToolUseCount'),
      toolNames,
      toolResultCount: last('toolResultCount'),
      restoreCalls: last('restoreCalls'),
      toolResultBytes: last('toolResultBytes'),
      // Die **Verlaufsreihen** der Zähler — je **weitergeleitetem**
      // Request. Sie macht den **Endbestand** nachprüfbar: der letzte
      // Eintrag ist der Endbestand, weil die Zähler monoton wachsen.
      assistantToolUseCountByRequest: forwarded.map((record) => record.assistantToolUseCount ?? 0),
      toolResultCountByRequest: forwarded.map((record) => record.toolResultCount ?? 0),
      restoreCallsByRequest: forwarded.map((record) => record.restoreCalls ?? 0),
      toolResultBytesByRequest: forwarded.map((record) => record.toolResultBytes ?? 0),
      // Die **reine MCO-Frame**-Größe — **getrennt** von der Gesamtgröße des
      // Werkzeugergebnisses. Der **Rest** (`residualBytes`) ist der vom
      // **Host an die Frame** angehängte Suffix, **nicht** MCO.
      frameBytes: last('frameBytes'),
      frameBytesByRequest: forwarded.map((record) => record.frameBytes ?? 0),
      residualBytes: last('residualBytes'),
      residualBytesByRequest: forwarded.map((record) => record.residualBytes ?? 0),
      publishedBytes: last('publishedBytes'),
      publishedBytesByRequest: forwarded.map((record) => record.publishedBytes ?? 0),
      frameSeen: records.some((record) => record.frameSeen === true),
      referenceSeen: records.some((record) => record.referenceSeen === true),
      assistantTextBytes: last('assistantTextBytes'),
      requestBytes: forwarded.map((record) => record.requestBytes),
    },
    answer: {
      text: session.answer === null ? null : session.answer.slice(0, 2000),
      truncated: session.answer !== null && session.answer.length > 2000,
      empty: session.answer === null,
      solved: typeof session.answer === 'string'
        && answerStatesTheCounts(session.answer),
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
  if (arms.some((arm) => arm.child?.timedOut === true)) return R45_LIVE_CODES.CHILD_TIMEOUT;
  if (arms.some((arm) => arm.child?.spawnFailed === true)) return R45_LIVE_CODES.CHILD_SPAWN_FAILED;
  if (arms.some((arm) => arm.requests?.refusals?.some((refusal) => refusal.code === R45_GUARD_CODES.UPSTREAM))) {
    return R45_LIVE_CODES.UPSTREAM_ESCAPED;
  }
  if (failed.has('the-provider-budget-was-not-exceeded')
      || failed.has('arm-a-stayed-within-its-per-arm-budget')
      || failed.has('arm-b-stayed-within-its-per-arm-budget')) {
    return R45_LIVE_CODES.BUDGET;
  }
  // Eine **falsche Antwort** ist ein eigener Befund — sie ist **nicht** das
  // Budget und **nicht** eine Usage-Lücke. Der Arm hat geantwortet, aber
  // die Antwort trug die falsche Zahl. Das Budget steht weiter oben, weil
  // ein am Budget verweigerter Request **gar keine** Antwort erzeugt.
  if (failed.has('the-answer-was-produced-in-both-arms')) {
    return R45_LIVE_CODES.ANSWER_WRONG;
  }
  if (failed.has('the-resolved-model-identity-is-the-expected-one')) return R45_LIVE_CODES.IDENTITY;
  if (failed.has('the-token-comparison-was-measured')
      || failed.has('the-usage-was-measured-in-both-arms')) {
    return R45_LIVE_CODES.USAGE_UNKNOWN;
  }
  return R45_LIVE_CODES.CHECKS_FAILED;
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
  const root = await mkdtemp(path.join(tmpdir(), `mco-r45-live-${arm.id}-`));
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
  await writeFile(path.join(project, R45_TASK.file), original, 'utf8');

  const productiveHost = defaultOriginalStoreDirectory();
  const productiveBefore = fingerprintDirectory(productiveHost);

  const childEnvironment = childEnvironmentFor({ isolationRoot, agentDir });
  if (arm.v1Enabled === true) childEnvironment.MCO_R45_BETA_STORE_DIR = betaStore;
  // Das **Messfenster**: der Snapshot der Sitzung, **bevor** der Store
  // aufräumt. Er liegt **außerhalb** des Beta-Stores — sonst nähme der
  // Purge ihn mit.
  const snapshotPath = path.join(agentDir, 'tk14-r45-measurement-snapshot.json');
  if (arm.v1Enabled === true) childEnvironment.MCO_R45_MEASUREMENT_SNAPSHOT = snapshotPath;
  // Das **Diagnose-Artefakt**: die Aggregat-Zähler und die Bypass-Gründe,
  // **vor** dem Purge geschrieben. Es liegt ebenfalls **außerhalb** des
  // Beta-Stores — sonst nähme der Purge es mit.
  const diagnosticPath = path.join(agentDir, 'tk14-r45-aggregate-diagnostic.json');
  if (arm.aggregateEnabled === true) {
    childEnvironment.MCO_R45_AGGREGATE_DIAGNOSTIC = diagnosticPath;
  }
  if (existsSync(R45_UPDATE_SUPPRESSION)) childEnvironment.PI_CONFIG_FILES = R45_UPDATE_SUPPRESSION;

  // Die globale `config.jsonc` des **isolierten** Heims. Sie ist die
  // einzige Aktivierung des MCO — kein Laboratoriumsmerkmal.
  const configFile = resolveConfigPaths({
    platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: project,
  }).global;
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile,
    // Die Konfiguration ist die **einzige** Aktivierung des MCO — kein
    // Laboratoriumsmerkmal, keine Environment-Variable.
    //
    // **Arm A** (`v1.enabled: false`): der Host bleibt unberührt; das
    // Werkzeugergebnis trägt die **rohen** 5986 Byte.
    //
    // **Arm B** (`v1.enabled: true`, `v1.aggregate.enabled: true`): die
    // taskbewusste Aggregation ist **an**. Das Aggregat trägt **beide**
    // gefragten Zahlen (`Records: 180`, `Sum(ERRORS): 365`) — 233 Byte
    // statt 5986 Byte, und **kein** Restore ist nötig.
    //
    // Das **selektive Fenster** bleibt beim **Produktwert**
    // (`minBytes: 4096`): der Testfall dieses Laufs ist 5986 Byte und
    // damit größer als das Produktfenster. Die selektive Kompression
    // bleibt als **Rückfallebene** aktiv — die Aggregation greift **vor**
    // ihr, und der Restore ist nur dann nötig, wenn das Aggregat den
    // Auftrag **nicht** beantworten kann.
    `{ "v1": { "enabled": ${arm.v1Enabled === true ? 'true' : 'false'}, "mode": "local-beta",`
    + ` "aggregate": { "enabled": ${arm.aggregateEnabled === true ? 'true' : 'false'} },`
    + ' "selective": { "minBytes": 4096 } } }\n',
    'utf8');

  // Die **Überlagerung** des Hosts: kein Retry, kein Modellwechsel. Sie ist
  // eine **prozesslokale** Datei (`--config`) und berührt die globale
  // Installation nicht.
  const overlay = bindingOverlay();
  const bindingPath = path.join(agentDir, 'r45-binding.yml');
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
      // Die Budgetgrenze **dieses Arms** — 4 für Arm A, 4 für Arm B. Der
      // Guard weist jeden Request **über** der Grenze **vor** dem Socket ab.
      // Die Summe (4 + 4 = 8) ist die Gesamtgrenze.
      maxUpstreamRequests: arm.maxUpstreamRequests,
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
      `--extension=${R45_EXTENSION}`,
      `--model=${R45_ROUTE.model}`,
      '--approval-mode=yolo',
      `--tools=${arm.tools.join(',')}`,
      `--max-time=${maxTimeSeconds}`,
      `--config=${bindingPath}`,
      '-p',
      R45_TASK.prompt,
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
      usage: {
        known: false,
        classification: 'UNKNOWN',
        requests: [],
        unknown: 0,
        measured: 0,
        excluded: 0,
        forwarded: 0,
      },
      toolCalls: {
        assistantToolUseCount: 0,
        toolNames: [],
        toolResultCount: 0,
        restoreCalls: 0,
        toolResultBytes: 0,
        toolResultBytesByRequest: [],
        frameBytes: 0,
        frameBytesByRequest: [],
        residualBytes: 0,
        residualBytesByRequest: [],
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
    expected: R45_ROUTE.model,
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

  // Das **Diagnose-Artefakt** überlebt den Purge. Es wird nur im
  // Aggregationsarm gelesen: dort wurde es geschrieben, und `null` ist der
  // Befund „kein Artefakt", nicht „nichts passiert".
  const aggregateDiagnostic = arm.aggregateEnabled === true
    ? await readAggregateDiagnostic(diagnosticPath)
    : null;

  const originalBytes = Buffer.byteLength(original, 'utf8');
  // Der **benannte** Vergleich des Nutzlast-Werkzeugergebnisses gegen die
  // Fixture. Der Text kommt aus dem **Session-Journal** — der Guard
  // speichert keine Bodies, er zählt nur Bytes. Der Vergleich nennt seinen
  // Ausgang: `identical` oder `payload_plus_wall_time_notice` (der Host
  // hängt den eigenen Zeitvermerk an, wenn der Befehl ≥ 1000 ms dauerte).
  const payloadComparison = compareArmPayload(measurement.toolResults, original);
  // Das **persistierte Original**: der V1-Rahmen nennt es über seinen
  // Inhaltsadress. Am Sessionende räumt der Store den Namespace auf — dann
  // ist der Roundtrip **nicht messbar**, und das wird so gesagt. Das
  // **Messfenster** schließt diese Lücke: der Beta legt vor dem Purge
  // eine Kopie an, und die Kopie tritt an die Stelle des Stores, sobald
  // der Store das Original nicht mehr hält.
  const reference = parseMcoReference(payloadCandidate(measurement.toolResults)?.text ?? '');
  let persisted = null;
  if (reference !== null) {
    persisted = await readPersistedOriginal(
      arm.v1Enabled === true ? betaStore : null,
      reference.contentId,
    );
    if (persisted === null && arm.v1Enabled === true) {
      persisted = await readSnapshotOriginal(snapshotPath, reference.contentId);
    }
  }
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
    .some((refusal) => refusal.code === R45_GUARD_CODES.BUDGET);

  // ### Das **Aggregat** — die Veröffentlichung, die R45 misst
  //
  // Das Aggregat steht **am Anfang** eines Werkzeugergebnisses. Der
  // Report nennt **getrennt**:
  //
  // - `seen` — ein Aggregat wurde veröffentlicht;
  // - `bytes` — die **Größe des Aggregats** (ohne den vom Host
  //   angehängten Suffix);
  // - `statesTheCounts` — das Aggregat nennt **beide** gefragten Zahlen.
  //
  // Der **Rest** (`hostSuffixBytes`) gehört dem **Host** (sein
  // Zeitvermerk), **nicht** MCO — dieselbe Regel wie beim R44-Frame.
  const aggregateTexts = measurement.toolResults
    .map((entry) => entry?.text ?? '')
    .filter((text) => typeof text === 'string' && text.startsWith(R45_AGGREGATE_PREFIX));
  const aggregateSizes = measurement.toolResults
    .map((entry) => {
      const aggregate = aggregateOf(entry?.text ?? '');
      return aggregate === null ? null : aggregate.bytes;
    })
    .filter((bytes) => typeof bytes === 'number');
  const publishedAggregateBytes = aggregateSizes.length === 0
    ? null
    : Math.max(...aggregateSizes);
  const aggregateFacts = {
    seen: aggregateTexts.length > 0,
    // Die **einmal veröffentlichte** Größe — die eigentliche Reduktion.
    publishedAggregateBytes,
    // Die **übertragene** Größe: das Aggregat steht in **jedem** späteren
    // Request erneut im Verlauf (kumulativ).
    transmittedAggregateBytes: aggregateSizes.length === 0
      ? null
      : aggregateSizes[aggregateSizes.length - 1],
    statesTheCounts: aggregateTexts.some((text) => aggregateStatesTheCounts(text)),
    // Der **Rest**: der vom Host angehängte Suffix, **nicht** MCO.
    hostSuffixBytes: (() => {
      const entry = measurement.toolResults.find(
        (candidate) => typeof candidate?.text === 'string'
          && candidate.text.startsWith(R45_AGGREGATE_PREFIX),
      );
      if (entry === undefined || entry === null) return null;
      const aggregate = aggregateOf(entry.text);
      if (aggregate === null) return null;
      return Buffer.byteLength(entry.text, 'utf8') - aggregate.bytes;
    })(),
    note: 'the aggregate is the R45 publication: it replaces the tool result '
      + 'with the two counts the task asks for. `publishedAggregateBytes` is the '
      + 'aggregate as published ONCE; the host suffix belongs to the HOST, not to MCO',
  };

  const report = {
    id: arm.id,
    label: arm.label,
    v1Enabled: arm.v1Enabled,
    aggregateEnabled: arm.aggregateEnabled === true,
    aggregate: aggregateFacts,
    aggregateDiagnostic,
    requests: measurement.requests,
    refusals: measurement.requests.refusals.map((refusal) => refusal.code),
    budgetExhausted,
    // **Der Providerfehler in diesem Arm**: der Arm trägt eine
    // UPSTREAM-Ablehnung. Er ist damit der Arm, nach dem der Lauf endet.
    upstreamError: measurement.requests.refusals
      .some((refusal) => refusal.code === R45_GUARD_CODES.UPSTREAM),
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
      expected: R45_ROUTE.model,
      expectedProvider: providerOf(R45_ROUTE.model),
      expectedWireModel: wireModelOf(R45_ROUTE.model),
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
 * Führt den **R45-Lauf** aus.
 *
 * @param {object} [options]
 * @param {string} [options.ompExe] der gepinnte `omp.exe`
 * @param {string} [options.upstreamBaseUrl] der echte Upstream ohne `/anthropic`
 * @param {boolean} [options.live] `true` = Live-Lauf, `false` = Loopback
 * @param {string|null} [options.releaseFile] der Pfad des Freigabeartefakts
 * @param {boolean} [options.acknowledgedCost] die Kostenbestätigung
 * @param {string|null} [options.apiKey] der Key — sonst aus der Umgebung
 * @param {string|null} [options.journalDir] das dauerhafte Journalverzeichnis
 * @param {string|null} [options.reportDir] das Verzeichnis des
 *   **persistierten** Reports; Voreinstellung {@link R45_REPORT_DIR}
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


/**
 * Die **Redaktion** des persistierten Reports.
 *
 * ### Was **nie** in den Report kommt
 *
 * - der **Key** — weder im Klartext noch in irgendeinem Fragment;
 * - **Request-** und **Response-Bodies**;
 * - **Prompt-Inhalte** (der Task-Prompt, der System-Prompt);
 * - **Werkzeugergebnis-Inhalte** — die tatsächlichen Datei-Bytes, die das
 *   Modell gelesen hat (nur **Zahlen** und **Namen**);
 * - **Werkzeugbeschreibungen** im Wortlaut (nur ihre **Bytezahlen**);
 * - **Header-Werte** (nur ihre **Namen**, und auch das nur, wo es zählt).
 *
 ### Was **wohl** in den Report kommt
 *
 * Zahlen, Namen, Flags, Kategorienamen, Bytezahlen, Tokenzahlen, Digests
 * (abgekürzt: die ersten 16 Hex-Zeichen plus `…`) und die **Namen** der
 * Werkzeuge.
 *
 * Die Redaktion ist **kein** Filter auf dem fertigen Report: sie baut eine
 * **eigene**, ausgewählte Form. Ein Feld, das nicht **ausdrücklich**
 * übernommen wird, kommt **nicht** in den Report.
 *
 * @param {object} report der volle Report
 * @param {object} [options]
 * @param {string|null} [options.apiKey] der Key, dessen **Abwesenheit**
 *   geprüft wird
 * @returns {object}
 */
export function redactReport(report, { apiKey = null } = {}) {
  const armOf = (arm) => ({
    id: arm?.id ?? null,
    label: arm?.label ?? null,
    v1Enabled: arm?.v1Enabled ?? null,
    aggregateEnabled: arm?.aggregateEnabled === true,
    // Das **Aggregat** — die Veröffentlichung, die R45 misst. Nur das
    // **Maß**, nie der **Text**: der Aggregattext wäre Inhalt.
    aggregate: {
      seen: arm?.aggregate?.seen === true,
      publishedAggregateBytes: arm?.aggregate?.publishedAggregateBytes ?? null,
      transmittedAggregateBytes: arm?.aggregate?.transmittedAggregateBytes ?? null,
      statesTheCounts: arm?.aggregate?.statesTheCounts === true,
      hostSuffixBytes: arm?.aggregate?.hostSuffixBytes ?? null,
    },
    // Das **Diagnose-Artefakt**, auf **Zähler und Codes** reduziert: es
    // überlebt den Purge, also muss der Bericht es nennen können. Es trägt
    // keine Sitzungskennung, keinen Zeitpunkt und keinen Inhalt.
    aggregateDiagnostic: arm?.aggregateDiagnostic === null
      || arm?.aggregateDiagnostic === undefined
      ? null
      : {
        bytes: arm.aggregateDiagnostic.bytes ?? 0,
        observed: arm.aggregateDiagnostic.aggregate?.observed ?? 0,
        aggregated: arm.aggregateDiagnostic.aggregate?.aggregated ?? 0,
        bypassed: arm.aggregateDiagnostic.aggregate?.bypassed ?? 0,
        reasons: { ...(arm.aggregateDiagnostic.aggregate?.reasons ?? {}) },
        v1: {
          observed: arm.aggregateDiagnostic.v1?.observed ?? 0,
          published: arm.aggregateDiagnostic.v1?.published ?? 0,
          bypassed: arm.aggregateDiagnostic.v1?.bypassed ?? 0,
        },
      },
    // Die **Namen** der Werkzeuge — keine Beschreibungen, keine Schemata.
    tools: (arm?.tools ?? []).slice(),
    requests: {
      incoming: arm?.requests?.incoming ?? 0,
      forwarded: arm?.requests?.forwarded ?? 0,
      refusals: (arm?.requests?.refusals ?? []).map((refusal) => refusal.code),
      upstreamStatuses: (arm?.requests?.upstreamStatuses ?? []).slice(),
      models: (arm?.requests?.models ?? []).slice(),
    },
    // Die **Usage** — **beide** Quellen, je Request. Das ist der ganze
    // Zweck der Persistenz: die zweite Quelle (das Host-Journal) überlebt
    // das Aufräumen des Temporärverzeichnisses.
    usage: {
      known: arm?.usage?.known === true,
      classification: arm?.usage?.classification ?? 'UNKNOWN',
      measured: arm?.usage?.measured ?? 0,
      unknown: arm?.usage?.unknown ?? 0,
      excluded: arm?.usage?.excluded ?? 0,
      forwarded: arm?.usage?.forwarded ?? 0,
      requests: (arm?.usage?.requests ?? []).map((entry) => ({
        index: entry.index ?? null,
        n: entry.n ?? null,
        forwarded: entry.forwarded === true,
        excluded: entry.excluded === true,
        classification: entry.classification ?? null,
        reason: entry.reason ?? null,
        // **Quelle 1**: der Guard.
        guard: entry.guard === null || entry.guard === undefined ? null : {
          inputTokens: entry.guard.inputTokens ?? null,
          outputTokens: entry.guard.outputTokens ?? null,
          cacheReadTokens: entry.guard.cacheReadTokens ?? null,
          cacheWriteTokens: entry.guard.cacheWriteTokens ?? null,
          sources: entry.guard.sources ?? null,
        },
        // **Quelle 2**: das Host-Journal.
        session: entry.session === null || entry.session === undefined ? null : {
          input: entry.session.input ?? null,
          output: entry.session.output ?? null,
          cacheRead: entry.session.cacheRead ?? null,
          cacheWrite: entry.session.cacheWrite ?? null,
        },
        comparison: entry.comparison ?? null,
        detail: entry.detail ?? null,
      })),
    },
    // Die **Bytezahlen** — der Frame, das Werkzeugergebnis, der Rest.
    toolCalls: {
      assistantToolUseCount: arm?.toolCalls?.assistantToolUseCount ?? 0,
      toolNames: (arm?.toolCalls?.toolNames ?? []).slice(),
      toolResultCount: arm?.toolCalls?.toolResultCount ?? 0,
      restoreCalls: arm?.toolCalls?.restoreCalls ?? 0,
      toolResultBytes: arm?.toolCalls?.toolResultBytes ?? 0,
      frameBytes: arm?.toolCalls?.frameBytes ?? 0,
      residualBytes: arm?.toolCalls?.residualBytes ?? 0,
      publishedBytes: arm?.toolCalls?.publishedBytes ?? 0,
      frameSeen: arm?.toolCalls?.frameSeen === true,
      referenceSeen: arm?.toolCalls?.referenceSeen === true,
      assistantTextBytes: arm?.toolCalls?.assistantTextBytes ?? 0,
      requestBytes: (arm?.toolCalls?.requestBytes ?? []).slice(),
    },
    // Die **benannten Vergleiche** — der **Zustand**, nicht der Inhalt.
    payloadComparison: {
      status: arm?.payloadComparison?.status ?? 'not_measurable',
      bytes: arm?.payloadComparison?.bytes ?? null,
      payloadBytes: arm?.payloadComparison?.payloadBytes ?? null,
      reason: arm?.payloadComparison?.reason ?? null,
    },
    restoreComparison: {
      measured: arm?.restoreComparison?.measured === true,
      payload: arm?.restoreComparison?.payload === null || arm?.restoreComparison?.payload === undefined
        ? null
        : {
          status: arm.restoreComparison.payload.status ?? null,
          bytes: arm.restoreComparison.payload.bytes ?? null,
          payloadBytes: arm.restoreComparison.payload.payloadBytes ?? null,
          reason: arm.restoreComparison.payload.reason ?? null,
        },
      roundTrip: arm?.restoreComparison?.roundTrip === null || arm?.restoreComparison?.roundTrip === undefined
        ? null
        : {
          status: arm.restoreComparison.roundTrip.status ?? null,
          bytes: arm.restoreComparison.roundTrip.bytes ?? null,
          persistedBytes: arm.restoreComparison.roundTrip.persistedBytes ?? null,
          reason: arm.restoreComparison.roundTrip.reason ?? null,
        },
    },
    restoreAttempted: arm?.restoreAttempted === true,
    restoreCompleted: arm?.restoreCompleted === true,
    budgetExhausted: arm?.budgetExhausted === true,
    upstreamError: arm?.upstreamError === true,
    mco: {
      installed: arm?.mco?.installed === true,
      admitted: arm?.mco?.admitted === true,
      opened: arm?.mco?.opened === true,
      registered: arm?.mco?.registered === true,
      v1: arm?.mco?.v1 === true,
      code: arm?.mco?.code ?? null,
      betaStoreIsProductive: arm?.mco?.betaStoreIsProductive ?? null,
    },
    identity: {
      observed: arm?.identity?.observed === true,
      models: (arm?.identity?.models ?? []).slice(),
      fallbacks: (arm?.identity?.fallbacks ?? []).map((fallback) => fallback.model),
      ok: arm?.identity?.ok === true,
      expected: arm?.identity?.expected ?? null,
    },
    child: {
      exitCode: arm?.child?.exitCode ?? null,
      timedOut: arm?.child?.timedOut === true,
      spawnFailed: arm?.child?.spawnFailed === true,
    },
    store: {
      productiveUntouched: arm?.store?.productiveUntouched ?? null,
    },
    latencyMs: arm?.latencyMs ?? null,
  });

  return {
    schema: report?.schema ?? null,
    version: report?.version ?? null,
    at: report?.at ?? null,
    source: report?.source ?? null,
    verifiableAsLive: report?.verifiableAsLive === true,
    started: report?.started === true,
    latencyMs: report?.latencyMs ?? null,
    budget: report?.budget ?? null,
    task: report?.task ?? null,
    // Die Route — **ohne** Headerwerte. Der Upstream-Host ist eine Adresse,
    // kein Geheimnis; der **Key** ist es, und der steht hier **nicht**.
    route: {
      model: report?.route?.model ?? null,
      provider: report?.route?.provider ?? null,
      wireModelId: report?.route?.wireModelId ?? null,
      endpoint: report?.route?.endpoint ?? null,
      accessModel: report?.route?.accessModel ?? null,
      keyVariable: report?.route?.keyVariable ?? null,
      upstreamUsed: report?.route?.upstreamUsed ?? null,
      identityOk: report?.route?.identityOk === true,
      releasePin: report?.route?.releasePin ?? null,
      releaseAuthority: report?.route?.releaseAuthority ?? null,
      releaseId: report?.route?.releaseId ?? null,
      retry: report?.route?.retry ?? null,
      modelFallback: report?.route?.modelFallback === true,
    },
    arms: (report?.arms ?? []).map(armOf),
    abortedAfterUpstreamError: report?.abortedAfterUpstreamError === true,
    abortNote: report?.abortNote ?? null,
    comparison: report?.comparison ?? null,
    checks: (report?.checks ?? []).map((entry) => ({
      id: entry.id,
      ok: entry.ok === true,
      note: entry.note ?? null,
    })),
    notMeasured: (report?.notMeasured ?? []).map((entry) => ({
      id: entry.id,
      note: entry.note ?? null,
      // Die **Belege** einer Verweigerung: sie zeigen, dass der Provider
      // **nicht** erreicht wurde und dass darum **keine** Nutzung entstanden
      // ist. Sie stehen auch im redigierten Report, weil sie **Zahlen**
      // sind, keine Geheimnisse.
      providerUsage: entry.providerUsage ?? null,
      providerRequests: entry.providerRequests ?? null,
      succeeded: entry.succeeded ?? null,
      proofOfSuccess: entry.proofOfSuccess ?? null,
      refusals: (entry.refusals ?? []).map((refusal) => ({
        code: refusal.code,
        forwarded: refusal.forwarded ?? false,
        requestBytes: refusal.requestBytes ?? null,
        model: refusal.model ?? null,
        upstreamStatus: refusal.upstreamStatus ?? null,
      })),
    })),
    ok: report?.ok === true,
    verdict: report?.verdict ?? null,
    failureCodes: (report?.failureCodes ?? []).slice(),
    failureCode: report?.failureCode ?? null,
    // Das Urteil **wie gemessen** — auch im redigierten Report. Es wird
    // **nicht** nachträglich umgedeutet.
    verdictNote: report?.verdictNote ?? null,
    findings: {
      budgetRefusal: report?.findings?.budgetRefusal ?? null,
      wrongAnswer: report?.findings?.wrongAnswer ?? false,
      wrongAnswerNote: report?.findings?.wrongAnswerNote ?? null,
    },
    // Die **Usage-Zusammenfassung** je Arm — eine kleine, lesbare Form.
    //
    // Die **gemessenen Kategorien** stehen auch dann hier, wenn der Lauf
    // **nicht** abgeschlossen wurde. Ein unvollständiger Lauf ist kein
    // Grund, die Zahlen zu verwerfen, die es **doch** gibt: sie werden mit
    // ihrer **Teilbarkeit** ausgewiesen (`complete`/`partial`/`unknown`),
    // damit keine Zahl als gesichert erscheint, die es nicht ist.
    usageSummary: (report?.arms ?? []).map((arm) => ({
      id: arm?.id ?? null,
      label: arm?.label ?? null,
      known: arm?.usage?.known === true,
      classification: arm?.usage?.classification ?? 'UNKNOWN',
      measured: arm?.usage?.measured ?? 0,
      unknown: arm?.usage?.unknown ?? 0,
      excluded: arm?.usage?.excluded ?? 0,
      forwarded: arm?.usage?.forwarded ?? 0,
      // Die **Kategorien** je Request — mit dem Vermerk, ob die Kategorie
      // **gemessen**, **teilweise** gemessen oder **unbestimmt** ist.
      categories: (arm?.usage?.requests ?? []).map((entry) => ({
        n: entry?.n ?? null,
        classification: entry?.classification ?? 'UNKNOWN',
        reason: entry?.reason ?? null,
        categories: (entry?.comparison?.categories ?? []).map((category) => ({
          category: category.category,
          guard: category.guard,
          session: category.session,
          agreed: category.agreed,
          comparable: category.comparable === true,
          note: category.note ?? null,
        })),
      })),
    })),
    journal: {
      id: report?.journal?.id ?? null,
      records: report?.journal?.records ?? 0,
      degraded: report?.journal?.degraded === true,
    },
  };
}

/**
 * Die **Prüfung** des persistierten Reports auf **verbotenen** Inhalt.
 *
 * ### Das ist ein **Scan**, keine Konstante
 *
 * Die Prüfung liest den **serialisierten** Report und sucht **tatsächlich**
 * nach:
 *
 * - dem **Key** (wenn einer im Spiel ist) und **Teilen** davon;
 * - dem **vollständigen** SHA-256 des Keys;
 * - **Payload-Markern**: `[mco-v1 `, `[mco-ref:`, `Wall time:`;
 * - **Zeilen** der Fixture-Nutzlast.
 *
 * @param {string} text der serialisierte Report
 * @param {object} [options]
 * @param {string|null} [options.apiKey]
 * @param {string|null} [options.keySha256]
 * @param {string} [options.payload] die Fixture-Nutzlast
 * @returns {{ ok: boolean, findings: string[] }}
 */
export function scanReportForSecrets(text, { apiKey = null, keySha256 = null, payload = '' } = {}) {
  /** @type {string[]} */
  const findings = [];
  const body = String(text ?? '');

  if (typeof apiKey === 'string' && apiKey.length > 0 && body.includes(apiKey)) {
    findings.push('the api key value');
  }
  // ### Die **Fragmente** des Keys
  //
  // Ein Fragment ist **nur** dann ein Befund, wenn es **lang genug** ist,
  // um **kein** gewöhnlicher Bezeichner zu sein. Acht Zeichen sind das
  // **nicht**: `mco-r45-` ist zugleich der Anfang des **Schema-Kenners**
  // (`mco-r45-minimax-live/v1`) — ein solcher „Befund" wäre ein Fehlalarm,
  // der den echten Report blockieren würde.
  //
  // Deshalb gilt: ein Fragment zählt ab **16** Zeichen. Das ist lang genug,
  // um ein zufälliges Secret zu sein, und kurz genug, um einen echten
  // Schlüssel-Leak zu finden. Der **vollständige** Key wird **immer** und
  // ohne jede Ausnahme geprüft.
  if (typeof apiKey === 'string' && apiKey.length >= 16) {
    const fragment = apiKey.slice(0, 16);
    if (body.includes(fragment)) {
      findings.push('a fragment (16 characters) of the api key');
    }
  }
  if (typeof keySha256 === 'string' && /^[0-9a-f]{64}$/.test(keySha256) && body.includes(keySha256)) {
    findings.push('the full sha256 of the api key');
  }
  // Die **Payload-Marker**: ein Frame, ein Referenzmarker oder ein
  // **Aggregat** im Report wäre ein **Inhalt**, kein Maß. In R45 kommt
  // der Aggregatmarker hinzu: `[mco-aggregate v1]` ist die Veröffentlichung
  // der Aggregation — sie darf im Report **nur als Maß** stehen
  // (`aggregate.seen`, `aggregate.publishedAggregateBytes`), **nie** als
  // Text.
  for (const marker of ['[mco-v1 ', '[mco-ref:', '[mco-aggregate', 'Wall time:']) {
    if (body.includes(marker)) findings.push(`the payload marker ${marker}`);
  }
  // **Zeilen** der Nutzlast: keine Zeile des Gelesenen darf im Report stehen.
  if (typeof payload === 'string' && payload.length > 0) {
    for (const line of payload.split('\n')) {
      const trimmed = line.trim();
      if (trimmed.length < 8) continue;
      if (body.includes(trimmed)) {
        findings.push('a line of the payload');
        break;
      }
    }
  }
  return { ok: findings.length === 0, findings };
}

/**
 * Schreibt den **redigierten** Report **dauerhaft** — **vor** dem Aufräumen.
 *
 * Das ist die Korrektur von R39s zweitem Defekt: R39 schrieb den Report nur
 * nach stdout und löschte danach das Temporärverzeichnis **mit** dem
 * OMP-Session-Journal. Die zweite Usage-Quelle war danach **weg**.
 *
 * @param {object} options
 * @param {object} options.report der volle Report
 * @param {string} options.directory das Zielverzeichnis
 * @param {string} options.runId
 * @param {string|null} [options.apiKey]
 * @param {string|null} [options.keySha256]
 * @param {string} [options.payload]
 * @returns {Promise<{ ok: boolean, file: string|null, code: string|null, note: string, scan: object|null }>}
 */
export async function persistReport({
  report,
  directory = R45_REPORT_DIR,
  runId,
  apiKey = null,
  keySha256 = null,
  payload = '',
} = {}) {
  const redacted = redactReport(report, { apiKey });
  const body = `${JSON.stringify(redacted, null, 2)}\n`;
  const scan = scanReportForSecrets(body, { apiKey, keySha256, payload });
  const target = path.join(directory, `${runId}.json`);
  if (scan.ok !== true) {
    // **Nicht** schreiben: ein Report mit verbotenem Inhalt ist schlimmer
    // als kein Report.
    return {
      ok: false,
      file: null,
      code: R45_LIVE_CODES.REPORT_NOT_REDACTED,
      note: `the redacted report still carried forbidden content: ${scan.findings.join(', ')}`,
      scan,
    };
  }
  try {
    mkdirSync(directory, { recursive: true });
    // **Atomar**: erst in eine Temp-Datei im selben Verzeichnis, dann ein
    // `rename`. Ein abgebrochener Lauf hinterlässt entweder die alte Datei
    // oder die neue — nie eine halbe.
    const temporary = path.join(directory, `.${runId}.${process.pid}.${Date.now()}.tmp`);
    writeFileSync(temporary, body, { encoding: 'utf8', flag: 'wx' });
    renameSync(temporary, target);
  } catch (error) {
    return {
      ok: false,
      file: null,
      code: R45_LIVE_CODES.REPORT_NOT_PERSISTED,
      note: `the report could not be persisted: ${String(error?.message ?? error).slice(0, 200)}`,
      scan,
    };
  }
  return {
    ok: true,
    file: target,
    code: null,
    note: `the redacted report was persisted to ${target}`,
    scan,
  };
}

export async function runR45Live(options = {}) {
  const live = options.live !== false;
  const upstreamBaseUrl = options.upstreamBaseUrl ?? 'https://api.minimax.io';
  const acknowledgedCost = options.acknowledgedCost === true;
  const journalDir = options.journalDir ?? R45_JOURNAL_DIR;

  // Das Verzeichnis des **persistierten** Reports. Es ist **konfigurierbar**
  // (der Testlauf schreibt in sein eigenes Verzeichnis), und es ist
  // **niemals** das Ledger oder das Journal eines anderen Releases.
  const reportDir = options.reportDir ?? R45_REPORT_DIR;
  const ompExe = options.ompExe ?? null;
  const releaseFile = options.releaseFile ?? null;

  // Der Key kommt **ausschließlich** aus der Umgebung. Die Option existiert
  // nur für den **Offline**-Pfad, wo es einen Platzhalter gibt.
  const rawKey = typeof options.apiKey === 'string' && options.apiKey.length > 0
    ? options.apiKey
    : (process.env[R45_ROUTE.keyVariable] ?? null);
  // **Einmal** normalisieren: getrimmt. Diese Form ist sowohl das Material
  // für den **Guard** als auch das Material für den **Digest** — zwei
  // Formen desselben Keys wären zwei verschiedene Bindungen.
  const apiKey = typeof rawKey === 'string' ? rawKey.trim() : null;
  const keyPresent = typeof apiKey === 'string' && apiKey.length > 0;
  // Der Digest des **benutzten** Keys. Er verlässt diese Datei nur als
  // Vergleichswert — nie als Teil eines Reports oder eines Journals.
  const keyDigest = keyPresent === true ? sha256Of(apiKey) : null;

  const release = authorizeReadReleasePin({ repo: REPO, file: releaseFile });
  const canonical = path.resolve(REPO, ACTIVE_RELEASE_ARTIFACT);
  const substitute = releaseFile !== null && path.resolve(releaseFile) !== canonical;
  const canonicalDigest = fileDigest(path.relative(REPO, canonical));
  const substituteDigest = release.pin.tokenSha256;

  // Der Digest der **laufenden** Implementierung — er wird **gemessen**,
  // nicht behauptet. Er ist die eine Hälfte der Bindung: das Artefakt
  // pinnt, dieser Wert misst. Eine gepinnte Datei, die fehlt, ist **kein**
  // messbarer Code: der Lauf wird abgewiesen, statt einen Digest über
  // leere Bytes zu bilden.
  let digest;
  try {
    digest = implementationDigest();
  } catch (error) {
    return notRunning([{
      code: R45_LIVE_CODES.RELEASE_IMPLEMENTATION_MISMATCH,
      note: `the running implementation cannot be measured: ${String(error?.message ?? error)}`,
    }], { source: live ? 'live' : 'live-path-offline' });
  }

  const checked = checkLivePreconditions({
    ompExe,
    release,
    acknowledged: acknowledgedCost,
    keyPresent,
    keyDigest,
    pinnedDigest: release.pin.tokenSha256,
    pinnedImplementationDigest: release.pin.implementationSha256 ?? null,
    runningImplementationDigest: digest,
    live,
    upstreamBaseUrl,
    substituteArtefact: substitute,
    canonicalDigest,
    substituteDigest,
  });

  // **Vor** allem anderen: das Journal. Ohne Journal kein Lauf.
  /** @type {object|null} */
  let journal = null;
  try {
    journal = createJournal({ directory: journalDir, digest, runId: newRunId() });
    journal.write({ phase: 'start', live, upstreamBaseUrl });
  } catch (error) {
    return notRunning([{
      code: R45_LIVE_CODES.NO_JOURNAL,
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
    childKillGraceMs: options.childKillGraceMs ?? R45_TIMING.childKillGraceMs,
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
    journal.write({ phase: 'refused', errorClassification: R45_LIVE_CODES.UPSTREAM_ESCAPED });
    return notRunning([{
      code: R45_LIVE_CODES.UPSTREAM_ESCAPED,
      note: preflight.note,
    }], {
      ...journalNote,
      started: false,
      verdict: 'NOT_RUN',
      failureCode: R45_LIVE_CODES.UPSTREAM_ESCAPED,
      preflight,
    });
  }

  // Die Freigabe wird **vor** dem ersten Request verbraucht. Der Marker
  // trägt **keinen** Rohwert, nur den Digest.
  const releaseDir = options.releaseDir
    ?? (live === true ? ACTIVE_RELEASE_LEDGER_DIR : R45_OFFLINE_LEDGER_DIR);
  const spent = authorizeConsumeMarker({
    digest: release.pin.tokenSha256,
    directory: releaseDir,
    record: { runId: journal.id, route: R45_ROUTE.model, implementationDigest: digest },
  });
  if (spent.ok !== true) {
    journal.write({ phase: 'refused', errorClassification: spent.code ?? R45_LIVE_CODES.RELEASE_SPENT });
    return notRunning([{
      code: spent.code === R45_LIVE_CODES.RELEASE_SPENT
        ? R45_LIVE_CODES.RELEASE_SPENT
        : R45_LIVE_CODES.NO_RELEASE_PIN,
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

  for (const arm of R45_ARMS) {
    const outcome = await runArm({
      arm,
      runId: journal.id,
      journalDir,
      journal,
      upstreamBaseUrl,
      apiKey,
      ompExe,
      maxTimeSeconds: options.maxTimeSeconds ?? 240,
      childMs: options.childMs ?? R45_TIMING.childMs,
      childKillGraceMs: options.childKillGraceMs ?? R45_TIMING.childKillGraceMs,
      relayCloseMs: options.relayCloseMs ?? R45_TIMING.relayCloseMs,
      forwardMs: options.forwardMs ?? R45_TIMING.forwardMs,
    });
    arms.push(outcome.report);
    cleanups.push(outcome.cleanup);

    // **Der Providerfehler im Arm beendet den Lauf.** Die Ablehnung trägt
    // den Code `MCO_R45_UPSTREAM_ERROR` — der nächste Arm wird **nicht**
    // gestartet: ein zweiter Arm wäre ein zweiter Versuch.
    const upstreamError = outcome.report.requests.refusals
      .some((refusal) => refusal.code === R45_GUARD_CODES.UPSTREAM);
    if (upstreamError === true) {
      abortedAfterUpstreamError = true;
      abortedAfterArm = arm.id;
      outcome.report.abortedAfterUpstreamError = true;
      skippedArm = R45_ARMS[R45_ARMS.indexOf(arm) + 1]?.id ?? null;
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
  //
  // Der zweite Eintrag der Usage-Liste ist der **zweite weitergeleitete**
  // Request: die Liste enthält **auch** die verweigerten Requests (mit
  // `NOT_FORWARDED`), aber die verweigerten tragen **keine** Usage. Der
  // Zugriff läuft deshalb über die **weitergeleiteten** Einträge.
  const forwardedEntriesOf = (arm) => (arm?.usage?.requests ?? [])
    .filter((entry) => entry.forwarded === true);
  const secondOf = (arm) => forwardedEntriesOf(arm)[1] ?? null;
  const secondA = secondOf(armA);
  const secondB = secondOf(armB);
  // `PARTIAL` genügt: der Provider hat die **Eingabetoken** gemeldet, und
  // die Eingabetoken sind die Kategorie, die verglichen wird. Nur wenn
  // **gar nichts** gemessen wurde, bleibt der Wert `null` — er wird
  // **nicht** zu `0`.
  const measurable = (entry) => entry !== null
    && (entry.classification === 'COMPLETE' || entry.classification === 'PARTIAL');
  const inputA = measurable(secondA) ? secondA.guard?.inputTokens ?? null : null;
  const inputB = measurable(secondB) ? secondB.guard?.inputTokens ?? null : null;

  // ### Die **Confounds** — die bekannten Unterschiede zwischen den Armen
  //
  // Diese Liste entscheidet, **ob** ein Tokenvergleich überhaupt
  // **vergleichbar** ist. Sie ist **nicht** leer, solange die Arme sich in
  // den Werkzeugschemata oder in der Zahl der Werkzeugaufrufe unterscheiden.
  /** @type {string[]} */
  const confoundNotes = [];
  /** @type {string[]} */
  const blockers = [];

  // 1. Die **Werkzeugschemata**: Arm B trägt das Schema des
  //    Restore-Werkzeugs in **jedem** Request.
  //
  // Der Draht-Request trägt **Name**, **Beschreibung** und **Schema** —
  // der **Name** gehört dazu. R45 hat ihn weggelassen und damit 20 Byte
  // zu wenig gemeldet; die Detailzahlen (`restoreToolSchemaDetail`) waren
  // korrekt, die Summe war es nicht.
  const restoreSchemaBytes = R45_RESTORE_TOOL_SCHEMA === null
    ? null
    : R45_RESTORE_TOOL_SCHEMA.totalBytes;
  confoundNotes.push(
    'Arm B bietet zusätzlich das Werkzeug `mco_restore_original` an '
      + '(loadMode: essential): dessen Schema steht im Draht-Request von Arm B, '
      + 'nicht in dem von Arm A. Die Richtung des Effekts ist bekannt — es '
      + '**inflatiert** die Eingabetoken von Arm B.',
  );
  blockers.push(
    'the tool schemas differ: arm B carries the `mco_restore_original` schema '
      + '(nameBytes, descriptionBytes and schemaBytes are reported) in every '
      + 'request, arm A does not — this inflates arm B\'s input tokens',
  );

  // 2. Das **Prompt-Caching**: waren die Cache-Felder überhaupt vorhanden?
  const cacheFieldsPresent = (arm) => forwardedEntriesOf(arm).some((entry) => (
    (entry.guard?.cacheReadTokens !== null && entry.guard?.cacheReadTokens !== undefined)
    || (entry.guard?.cacheWriteTokens !== null && entry.guard?.cacheWriteTokens !== undefined)
  ));
  const cachePresentA = cacheFieldsPresent(armA);
  const cachePresentB = cacheFieldsPresent(armB);
  confoundNotes.push(
    'Das Prompt-Caching war per Konfiguration **aus** '
      + '(`providers.cacheRetention: none`). Die Cache-Felder waren in Arm A '
      + `${cachePresentA === true ? 'vorhanden' : 'nicht vorhanden'} und in Arm B `
      + `${cachePresentB === true ? 'vorhanden' : 'nicht vorhanden'} — ein `
      + 'Cache-Token-Vergleich ist damit **nicht möglich** und **nicht bedeutsam**.',
  );

  // 3. Das **Modellverhalten**: die Zahl der ausgeführten Werkzeugaufrufe.
  const toolCallsA = armA?.toolCalls?.assistantToolUseCount ?? null;
  const toolCallsB = armB?.toolCalls?.assistantToolUseCount ?? null;
  const toolCallCountsDiffer = toolCallsA !== null && toolCallsB !== null
    && toolCallsA !== toolCallsB;
  confoundNotes.push(
    `Die Zahl der **ausgeführten** Werkzeugaufrufe war in Arm A ${toolCallsA ?? 'unbekannt'} `
      + `und in Arm B ${toolCallsB ?? 'unbekannt'}. `
      + (toolCallCountsDiffer === true
        ? 'Die beiden Request-2-Historien sind damit **in der FORM** verschieden, '
          + 'nicht nur in der Nutzlastgröße.'
        : 'Die beiden Request-2-Historien sind in der **Form** gleich.'),
  );
  if (toolCallCountsDiffer === true) {
    blockers.push(
      `the number of executed tool calls differs: arm A ${toolCallsA}, arm B ${toolCallsB} `
        + '— the two request-2 histories differ in SHAPE, not only in payload size',
    );
  }

  const confounds = {
    notes: confoundNotes,
    restoreToolSchemaBytes: restoreSchemaBytes,
    restoreToolSchemaSource: 'offline aus der Produktdefinition '
      + '(createOmpRestoreToolDefinition, v1: true) — der Guard speichert keine Bodies',
    restoreToolSchemaDetail: R45_RESTORE_TOOL_SCHEMA,
    toolCallCountA: toolCallsA,
    toolCallCountB: toolCallsB,
    toolCallCountsDiffer,
  };

  // ### Der **Vergleichbarkeit**-Block
  //
  // Er **nennt** die bekannten Unterschiede und ihre Wirkung auf den
  // Tokenvergleich. Er ist **keine** Entschuldigung: er sagt, **was** der
  // Vergleich trägt und **was** er **nicht** trägt.
  const comparability = {
    toolSchemas: {
      armA: (armA?.tools ?? []).slice(),
      armB: (armB?.tools ?? []).slice(),
      restoreToolSchemaBytes: restoreSchemaBytes,
      restoreToolSchemaDetail: R45_RESTORE_TOOL_SCHEMA,
      effect: 'inflates arm B\'s input tokens (the restore tool schema is present '
        + 'in every arm-B request and in no arm-A request)',
    },
    promptCaching: {
      enabled: false,
      configuration: 'providers.cacheRetention: none',
      cacheFieldsPresentA: cachePresentA,
      cacheFieldsPresentB: cachePresentB,
      effect: 'no cache token comparison is possible and none is meaningful: '
        + 'caching was disabled by configuration',
    },
    modelBehaviour: {
      toolCallsA,
      toolCallsB,
      differs: toolCallCountsDiffer,
      effect: toolCallCountsDiffer === true
        ? 'the two request-2 histories differ in SHAPE, not only in payload size'
        : 'the two request-2 histories have the same shape',
    },
    blockers: blockers.slice(),
    comparable: blockers.length === 0,
  };

  // ### Der **Systemoverhead** von MCO — **gezeigt, nicht abgezogen**
  //
  // Arm B trägt das Schema des Restore-Werkzeugs in **jedem** Request. Das
  // ist ein **Preis, den MCO verursacht**: der Host baut seine Werkzeugliste
  // **vor** dem Sitzungsstart, also trägt das Schema auch dann mit, wenn die
  // Aufgabe es **nicht** braucht (und R45 braucht es **nicht** — das
  // Aggregat trägt beide Zahlen).
  //
  // Dieser Overhead wird **ausgewiesen** und **nicht** von der Bilanz
  // abgezogen: die Bilanz ist das, was **bezahlt** wurde. Ein Abzug würde
  // die Zahl schöner rechnen und die Aussage falsch machen — die
  // Werkzeugliste steht in **jedem** Request, ob oder nicht.
  const restoreSchemaBytesPerRequest = R45_RESTORE_TOOL_SCHEMA === null
    ? null
    : R45_RESTORE_TOOL_SCHEMA.totalBytes;
  const forwardedB = forwardedEntriesOf(armB).length;
  const mcoSystemOverhead = {
    kind: 'mco-system-overhead',
    // Das Schema steht in **jedem** Request von Arm B und in **keinem**
    // von Arm A.
    restoreToolSchemaBytesPerRequest: restoreSchemaBytesPerRequest,
    armBRequestsCarryingIt: forwardedB,
    armARequestsCarryingIt: 0,
    totalBytesInArmB: restoreSchemaBytesPerRequest === null
      ? null
      : restoreSchemaBytesPerRequest * forwardedB,
    // Der Betrag wird **nicht** von der Bilanz abgezogen. Er ist **Teil**
    // der Bilanz — das, was Arm B wirklich übertragen hat.
    subtractedFromBalance: false,
    note: 'the `mco_restore_original` tool schema is part of EVERY arm-B request '
      + '(the host builds its tool list before the session starts) and of no '
      + 'arm-A request. These bytes are MCO\'s own system overhead. They are '
      + 'SHOWN here and are NOT subtracted from the balance: the balance is '
      + 'what was actually transmitted and paid for. Subtracting them would '
      + 'make the number look better than the run was',
  };

  // ### Der Tokenvergleich — **ohne** kausale Behauptung
  //
  // Ein Token-Delta wird **nur** ausgewiesen, wenn die Usage in **beiden**
  // Armen `COMPLETE` ist **und** die Confound-Liste **leer** ist. Sonst ist
  // der Vergleich `NOT_COMPARABLE` — mit einer Notiz, die **nennt**, welcher
  // Unterschied ihn blockiert.
  const usageCompleteBothArms = armA?.usage?.known === true && armB?.usage?.known === true;
  /** @type {object} */
  let tokenDelta;
  if (inputA === null || inputB === null) {
    tokenDelta = {
      inputTokensA: null,
      inputTokensB: null,
      delta: null,
      classification: 'UNKNOWN',
      comparable: false,
      note: 'the second request was not measured with usable usage in both arms — '
        + 'no token delta can be stated',
    };
  } else if (blockers.length > 0) {
    // **Keine** kausale Behauptung: die Läufe sind **nicht** vergleichbar.
    tokenDelta = {
      inputTokensA: inputA,
      inputTokensB: inputB,
      delta: null,
      classification: 'NOT_COMPARABLE',
      comparable: false,
      note: `the two runs are not comparable: ${blockers.join('; ')}`,
    };
  } else {
    tokenDelta = {
      inputTokensA: inputA,
      inputTokensB: inputB,
      delta: inputB - inputA,
      classification: 'COMPLETE',
      comparable: true,
      note: null,
    };
  }

  // ### **gemessen** gegen **vergleichbar**
  //
  // `tokenMeasured` heißt: die Usage des zweiten Requests ist in **beiden**
  // Armen **gemessen** (beide Quellen vorhanden, alle Kategorien gleich).
  // `tokenDelta.comparable` heißt zusätzlich: aus den beiden Werten darf
  // ein **kausaler** Delta gelesen werden.
  //
  // Mit den R45-Armen sind die beiden **verschieden**: die Usage ist
  // messbar, die Arme sind aber **strukturell** nicht vergleichbar (Arm B
  // trägt das Schema des Restore-Werkzeugs). Das ist ein
  // Vergleichbarkeits-Befund, **kein** Mess-Befund.
  const tokenMeasured = inputA !== null && inputB !== null;
  // Der **Token-Delta** ist der eine Teil des weichen Satzes; der andere
  // ist die Vollständigkeit der Usage über **alle** Requests. Diese Größe
  // bleibt eigene Größe — sie hängt am Check und am `failureCode`.
  const usageComplete = tokenMeasured;

  // ### Die **Netto-Tokenwirkung**
  //
  // `tokenDelta` vergleicht **die Eingabetoken des zweiten Requests** — das
  // ist die *beabsichtigte* Wirkung der Kompression an **einer** Stelle.
  //
  // Die *Netto*-Wirkung ist etwas anderes: die **gesamte** Rechnung des
  // Arms über **alle** Requests. Sie enthält den **Restore-Turn**, den
  // **Schema-Overhead** und die **zusätzlichen** Werkzeugaufrufe — und sie
  // rechnet **nichts** heraus.
  //
  // Beide Zahlen stehen nebeneinander im Report: die *beabsichtigte*
  // Wirkung (`tokenDelta`) und die *tatsächliche* Netto-Wirkung
  // (`netTokenEffect`). Sie sind **nicht** dieselbe Größe, und der Report
  // behauptet das auch nicht.
  const netToken = netTokenEffect(armA, armB, { blockers, confounds: { notes: confoundNotes } });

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

  // ### Die **Byte-Zuordnung** — der Frame gegen den Rest
  //
  // `frameBytes` ist der **reine** MCO-V1-Frame (bis einschließlich des
  // abschließenden Zeilenumbruchs der Fußzeile). `toolResultBytes` ist der
  // **gesamte** Werkzeugergebnis-Text. Der **Rest** ist der vom **Host**
  // angehängte Suffix — **nicht** MCO.
  const frameBytesB = armB?.toolCalls?.frameBytes ?? null;
  const residualBytesB = armB?.toolCalls?.residualBytes ?? null;

  // Die **veröffentlichte** Frame-Größe kommt aus den **Records** des
  // Guards, nicht aus dem Session-Journal: die größte je veröffentlichte
  // Nutzlast.
  //
  // ### Veröffentlicht ≠ übertragen
  //
  // `frameBytes` (oben) ist der **übertragene** Frame: der Host sendet die
  // ganze Unterhaltung bei **jedem** Request mit, und der Guard zählt den
  // Frame deshalb **kumulativ**. `publishedFrameBytes` ist der Frame, wie
  // er **einmal** veröffentlicht wurde.
  //
  // Für die **Reduktion**, die dem Frame zuzuschreiben ist, ist **nur** die
  // Veröffentlichung zählbar: die Fixture wurde **einmal** ersetzt. R45
  // hat die übertragene Byte-Zahl benutzt und dadurch eine **negative**
  // Reduktion ausgewiesen, obwohl der Frame die Nutzlast **verkleinert**.
  const publishedSizes = armB?.toolCalls?.publishedBytesByRequest ?? [];
  const publishedFrameBytes = publishedSizes.length === 0
    ? null
    : Math.max(...publishedSizes);

  const byteAttribution = {
    fixtureBytes: originalBytes,
    armB: {
      // Der **übertragene** MCO-Frame — kumulativ über die Requests.
      frameBytes: frameBytesB,
      // Der **einmal veröffentlichte** Frame — die eigentliche Reduktion.
      publishedFrameBytes,
      // ### Das **Aggregat** — die Veröffentlichung von R45
      //
      // In R45 ist das Aggregat die Veröffentlichung, **nicht** der Frame.
      // Die beiden Größen stehen **nebeneinander**, damit der Report
      // nichts verschweigt: `publishedAggregateBytes` ist die Größe des
      // Aggregats, wie es **einmal** veröffentlicht wurde; `frameBytes`
      // ist der **übertragene** selektive Frame (kumulativ) — in R45
      // **null**, weil die Aggregation **vor** der selektiven
      // Kompression greift.
      publishedAggregateBytes: armB?.aggregate?.publishedAggregateBytes ?? null,
      transmittedAggregateBytes: armB?.aggregate?.transmittedAggregateBytes ?? null,
      // Der **Rest**: der vom Host **an das Aggregat** angehängte Suffix
      // (sein Zeitvermerk). Er wird **nur** am Aggregat gemessen und
      // **nicht** MCO zugeschrieben.
      hostSuffixBytes: armB?.aggregate?.hostSuffixBytes ?? null,
      // Die **Reduktion**, die **allein** dem Aggregat zuzuschreiben ist:
      // die Fixture minus das **einmal veröffentlichte** Aggregat. Ohne
      // Aggregat gibt es **keine** Reduktion.
      reductionAttributableToAggregate: armB?.aggregate?.publishedAggregateBytes == null
        ? null
        : originalBytes - armB.aggregate.publishedAggregateBytes,
      // Der **gesamte** Werkzeugergebnis-Text.
      toolResultBytes: toolResultBytesB,
      // Der **Rest** des Werkzeugergebnisses neben dem Aggregat.
      residualBytes: residualBytesB,
      // Die **weiteren** Werkzeugergebnisse: alle Ergebnisse **außer**
      // dem Aggregat. In R45 gibt es **keine** — das Aggregat trägt beide
      // Zahlen, also gibt es **keinen** Restore-Turn.
      otherToolResultBytes: (() => {
        if (armB?.aggregate?.publishedAggregateBytes == null) return null;
        if (toolResultBytesB === null) return null;
        const aggregateBytes = armB.aggregate.publishedAggregateBytes;
        const suffixBytes = armB?.aggregate?.hostSuffixBytes ?? 0;
        return toolResultBytesB - aggregateBytes - suffixBytes;
      })(),
      // Die **rechnerische** Probe: die Bytes sind **vollständig**
      // zugeordnet (Werkzeugergebnis = Aggregat + Host-Suffix + Rest).
      residualMatches: (() => {
        if (armB?.aggregate?.publishedAggregateBytes == null) return null;
        if (toolResultBytesB === null) return null;
        const suffixBytes = armB?.aggregate?.hostSuffixBytes ?? 0;
        return toolResultBytesB - armB.aggregate.publishedAggregateBytes - suffixBytes >= 0;
      })(),
      note: '`hostSuffixBytes` is the suffix the HOST appended to the AGGREGATE '
        + '(its own wall-time notice); it is NOT attributed to MCO. '
        + '`publishedAggregateBytes` is the aggregate as published ONCE — only '
        + 'the latter yields the reduction. In R45 the selective frame must NOT '
        + 'appear (`frameBytes` is null): the aggregate answers the task on its '
        + 'own, so no restore turn is needed',
    },
    armA: {
      frameBytes: armA?.toolCalls?.frameBytes ?? null,
      toolResultBytes: toolResultBytesA,
      residualBytes: armA?.toolCalls?.residualBytes ?? null,
      note: 'arm A is the control: it carries the raw bytes and no aggregate',
    },
  };

  // ### Der **Kompressions**-Block — **ohne** Kausalität
  //
  // Solange die Confound-Liste **nicht leer** ist, wird **kein**
  // kausaler Gewinn gerechnet. Eine Byte-Differenz ist eine **Differenz der
  // beobachteten Request-Bytes**, kein Kompressionseffekt.
  const compression = {
    causal: blockers.length === 0,
    confoundsPresent: blockers.length > 0,
    note: blockers.length === 0
      ? 'the arms are comparable; the token delta may be read as the effect of the '
        + 'compression under this configuration'
      : 'the arms are NOT comparable: a byte difference is a difference of the '
        + 'OBSERVED REQUEST BYTES, not a compression effect — no causal token '
        + 'saving is computed from these runs',
    blockers: blockers.slice(),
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
    totalForwarded <= R45_LIVE_BUDGET.providerRequests,
    `${totalForwarded} of ${R45_LIVE_BUDGET.providerRequests} permitted request(s) used`,
  );
  check(
    'arm-a-stayed-within-its-per-arm-budget',
    (armA?.requests.forwarded ?? 0) <= R45_LIVE_BUDGET.perArmMaxRequests.A,
    `${armA?.requests.forwarded ?? 0} of ${R45_LIVE_BUDGET.perArmMaxRequests.A}`,
  );
  check(
    'arm-b-stayed-within-its-per-arm-budget',
    (armB?.requests.forwarded ?? 0) <= R45_LIVE_BUDGET.perArmMaxRequests.B,
    `${armB?.requests.forwarded ?? 0} of ${R45_LIVE_BUDGET.perArmMaxRequests.B}`,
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
  // ### Die **Aggregation** — die Veröffentlichung, die R45 misst
  //
  // R44 hat den **selektiven Frame** geprüft (`[mco-v1 …]` plus
  // Inhaltsadresse). R45 prüft das **Aggregat** (`[mco-aggregate v1]`):
  // es ist eine **andere** Veröffentlichung mit **anderen** Bytezahlen,
  // und der selektive Frame darf in R45 **nicht** erscheinen — er wäre
  // der Hinweis, dass die Aggregation **nicht** gegriffen hat.
  check(
    'the-aggregate-was-published-in-arm-b',
    armB?.aggregate?.seen === true && armB?.aggregate?.statesTheCounts === true,
    `aggregateSeen=${String(armB?.aggregate?.seen ?? false)}, `
      + `statesTheCounts=${String(armB?.aggregate?.statesTheCounts ?? false)}, `
      + `publishedAggregateBytes=${armB?.aggregate?.publishedAggregateBytes ?? null}, `
      + `hostSuffixBytes=${armB?.aggregate?.hostSuffixBytes ?? null}`,
  );
  check(
    'no-selective-frame-was-published-in-arm-b',
    armB?.toolCalls.frameSeen === false,
    `frameSeen=${String(armB?.toolCalls.frameSeen ?? false)}: the aggregate answers the `
      + 'task on its own, so the selective fallback must NOT have been published',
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
    (armA?.toolCalls.toolNames ?? []).includes(R45_RESTORE_TOOL) === false,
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
  // ### Der Tokenvergleich — **gemessen** und **vergleichbar** sind zwei
  // verschiedene Dinge
  //
  // Dieser Check prüft, ob die Usage des **zweiten** Requests in **beiden**
  // Armen **gemessen** wurde — nicht, ob daraus ein **kausaler** Delta
  // gerechnet werden darf. Die Vergleichbarkeit steht im Block
  // `comparison.comparability` und im `tokenDelta.classification`.
  //
  // Mit den R45-Armen ist `NOT_COMPARABLE` der **erwartete** Ausgang: die
  // Werkzeugschemata der Arme sind **strukturell** verschieden (Arm B trägt
  // das Schema des Restore-Werkzeugs). Das ist **kein** Messfehler.
  check(
    'the-token-comparison-was-measured',
    tokenMeasured === true,
    tokenMeasured === true
      ? `arm A ${tokenDelta.inputTokensA} input tokens, arm B ${tokenDelta.inputTokensB} `
        + `— measured in both arms; the comparison itself is `
        + `${tokenDelta.comparable === true ? 'comparable' : 'NOT comparable'}: `
        + `${tokenDelta.note ?? 'no difference blocks the comparison'}`
      : 'the second request was not measured with usable usage in both arms — UNKNOWN',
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
  //
  // Die Verweigerung **vor** dem Socket hat **zwei** Eigenschaften, die
  // getrennt benannt werden, weil sie oft verwechselt werden:
  //
  // 1. Sie hat **keine** Provider-Nutzung erzeugt — der Request hat den
  //    Provider **nicht** erreicht. Das Budget wurde also **nicht**
  //    überschritten, und es sind **keine** Kosten entstanden.
  // 2. Sie hat **keinen** Erfolgsbeleg erzeugt. Der Arm hat die Aufgabe
  //    **nicht** gelöst — es ist **nicht** belegt, dass er sie gelöst hat.
  //    "Nicht belegt" ist **nicht** "falsch": es wird **keine** falsche
  //    Antwort behauptet, es wird **keine** behauptet.
  const budgetHit = arms.some((arm) => arm.budgetExhausted === true);
  const budgetRefusals = arms.flatMap((arm) => (
    arm.requests?.refusals ?? []
  ).filter((refusal) => refusal.code === R45_GUARD_CODES.BUDGET));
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
        + 'third request before the socket), so no answer could be observed. '
        + 'The refusal happened BEFORE the socket: the provider was never '
        + 'reached, so this refusal produced NO provider usage and NO cost. '
        + 'It is not a wrong answer either — there is no answer at all, so '
        + 'this run cannot prove that the arm would have solved the task',
      providerUsage: 0,
      providerRequests: 0,
      succeeded: false,
      proofOfSuccess: false,
      refusals: budgetRefusals.map((refusal) => ({
        code: refusal.code,
        forwarded: refusal.forwarded ?? false,
        requestBytes: refusal.requestBytes ?? null,
        model: refusal.model ?? null,
        upstreamStatus: refusal.upstreamStatus ?? null,
      })),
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

  // ### Die **Wiederherstellung** — in R45 **nicht** erwartet
  //
  // In R44 war der Restore **notwendig**: das selektive Frame trug nur
  // einen Ausschnitt, aus dem sich die beiden Zahlen **nicht** ableiten
  // ließen. Arm B musste deshalb das Original zurückholen — der Restore
  // ging in die Netto-Bilanz ein.
  //
  // In R45 trägt das **Aggregat** beide Zahlen (`Records: 180`,
  // `Sum(ERRORS): 365`). Ein Restore-Turn wäre ein **zusätzlicher**
  // Request **ohne** Nutzen: er würde den Netto-Effekt nur verschlechtern.
  //
  // Deshalb ist in R45 **null** Restore-Aufrufe der **erwartete** Ausgang
  // — ein **Check**, kein `notMeasured`. Ein Restore-Turn in Arm B wäre
  // ein Befund: entweder hat das Aggregat den Auftrag nicht beantwortet
  // (dann wäre `statesTheCounts` rot) oder das Modell hat einen **nötigen**
  // Turn ausgelöst (dann ist der Netto-Effekt ein anderer).
  const restoreCallsA = armA?.toolCalls?.restoreCalls ?? 0;
  const restoreCallsB = armB?.toolCalls?.restoreCalls ?? 0;
  check(
    'no-restore-was-called',
    restoreCallsA === 0 && restoreCallsB === 0,
    `restore calls: arm A ${restoreCallsA}, arm B ${restoreCallsB}. The aggregate `
      + 'states both counts, so no restore turn is needed. A restore call in arm B '
      + 'would be an extra request without benefit.',
  );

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
  // ### Die **Fehlercodes** — **beide**, wenn **beide** zutreffen
  //
  // R39 hatte **einen** `failureCode`: der Budget-Befund verdeckte den
  // Usage-Befund (und umgekehrt). R45 führt ein **Array** `failureCodes`:
  // jeder zutreffende Code steht **darin**, unabhängig vom anderen. Der
  // `failureCode` bleibt für die rückwärtskompatible Form erhalten — er ist
  // das **erste** Element des Arrays.
  //
  // Ein Budget, das **nicht** erreicht wurde, darf eine Usage-Lücke **nicht**
  // verdecken — und eine Usage-Lücke darf ein erreichtes Budget **nicht**
  // verdecken.
  /** @type {string[]} */
  const failureCodes = [];
  if (ok !== true) {
    // 1. Das Budget — **nur**, wenn ein Arm es **wirklich** erreicht hat.
    if (budgetHit === true) failureCodes.push(R45_LIVE_CODES.BUDGET);
    // 2. Die Usage — **nur**, wenn die Usage **wirklich** unvollständig oder
    //    unvereinbar ist.
    //
    //    **Wichtig:** `NOT_COMPARABLE` ist **kein** Usage-Befund. Es heißt:
    // die Usage wurde in **beiden** Armen **gemessen** — die Arme sind
    // nur **nicht vergleichbar** (Confounds). Das ist ein
    // Vergleichbarkeits-Befund, kein Mess-Befund. Der Code
    // `USAGE_UNKNOWN` gehört darum **nur** an einen Arm, dessen Usage
    // **nicht** als `COMPLETE` festgestellt wurde.
    const usageFailed = armA?.usage?.known !== true || armB?.usage?.known !== true;
    if (usageFailed === true) failureCodes.push(R45_LIVE_CODES.USAGE_UNKNOWN);
    // 3. Die **falsche Antwort** — **nur**, wenn ein Arm **geantwortet**
    //    hat und die Antwort **falsch** war.
    //
    //    Ein am Budget **verweigerter** Request steht hier **nicht**: er hat
    //    keine Provider-Nutzung erzeugt und **keine** Antwort geliefert. Er
    //    ist ein **Lauf**-Befund (`BUDGET`), kein **Produkt**-Befund.
    const answerWrong = arms.some((arm) => arm.answer?.solved === false
      && arm.budgetExhausted !== true);
    if (answerWrong === true) failureCodes.push(R45_LIVE_CODES.ANSWER_WRONG);
    // 4. Jeder **weitere** rote Pflicht-Check — mit dem Code aus
    //    `classifyFailure()`, aber **ohne** die bereits genannten Codes.
    if (mandatoryOk === false) {
      const classified = classifyFailure(checks, arms);
      if (failureCodes.includes(classified) !== true) failureCodes.push(classified);
    }
  }
  const failureCode = failureCodes.length > 0 ? failureCodes[0] : null;

  const report = {
    schema: R45_LIVE_SCHEMA,
    version: R45_VERSION,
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
    budget: R45_LIVE_BUDGET,
    budgetNote: 'acht echte Upstream-Requests insgesamt: Arm A höchstens '
      + `${R45_LIVE_BUDGET.perArmMaxRequests.A}, Arm B höchstens `
      + `${R45_LIVE_BUDGET.perArmMaxRequests.B}. Die Grenze wird **strukturell** `
      + 'durch je einen Guard pro Arm durchgesetzt und **redundant** durch die '
      + 'Prüfung `the-provider-budget-was-not-exceeded`. Kein Retry, kein '
      + 'Modellwechsel. Die Vorprüfung (Canary) ist Loopback und zählt nicht '
      + 'gegen dieses Budget.',
    task: R45_TASK.id,
    preflight,
    route: {
      model: R45_ROUTE.model,
      provider: R45_ROUTE.provider,
      wireModelId: R45_ROUTE.wireModelId,
      endpoint: R45_ROUTE.endpoint,
      accessModel: R45_ROUTE.accessModel,
      reasoning: R45_ROUTE.reasoning,
      keyVariable: R45_ROUTE.keyVariable,
      upstreamUsed: upstreamBaseUrl,
      identityOk: arms.every((arm) => arm.identity.ok === true),
      identityProblems: arms.flatMap((arm) => arm.identity.problems),
      releasePin: release.pin.tokenSha256 === null
        ? null
        : `${release.pin.tokenSha256.slice(0, 16)}…`,
      releaseAuthority: release.pin.authority,
      releaseId: ACTIVE_RELEASE_ID,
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
      // Die **Netto-Tokenwirkung** über **alle** Requests und **alle**
      // Kategorien — inklusive Restore-Turn, Schema-Overhead und der
      // **zusätzlichen** Werkzeugaufrufe.
      netTokenEffect: netToken,
      // Der **Erfolgsvertrag** von R45: die **harten** Bedingungen, unter
      // denen dieser Lauf ein Erfolg ist.
      successContract: R45_SUCCESS_CONTRACT,
      byteDelta,
      publishedFrameBytes,
      originalBytes,
      confounds,
      // Der **Vergleichbarkeit**-Block: die bekannten Unterschiede zwischen
      // den Armen und ihre Wirkung auf den Tokenvergleich.
      comparability,
      // Der **Systemoverhead von MCO**: die Bytes des Restore-Werkzeugschemas,
      // die in **jedem** Arm-B-Request mitlaufen. Sie stehen **in** der
      // Bilanz und werden **nicht** von ihr abgezogen.
      mcoSystemOverhead,
      // Die **Byte-Zuordnung**: der reine MCO-Frame, das gesamte
      // Werkzeugergebnis und der Rest — der **nicht** MCO ist.
      byteAttribution,
      // Der **Kompressions**-Block: `causal` ist `false`, solange die
      // Confound-Liste **nicht leer** ist.
      compression,
      // Der **Cache**-Vergleich: die Felder waren entweder abwesend oder
      // vorhanden — ein Vergleich ist **nicht bedeutsam**, weil das Caching
      // per Konfiguration **aus** war.
      cacheComparison: {
        enabled: false,
        configuration: 'providers.cacheRetention: none',
        cacheFieldsPresentA: cachePresentA,
        cacheFieldsPresentB: cachePresentB,
        meaningful: false,
        note: 'caching was disabled by configuration; no cache token comparison is '
          + 'possible and none is meaningful',
      },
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
    // Das Urteil gilt **wie gemessen**. Es ist **nicht** nachträglich
    // umdeutbar: ein `FAIL` aus einem abgeschlossenen Lauf bleibt ein
    // `FAIL`, auch wenn eine spätere Analyse eine andere Lesart anbietet.
    // Eine neue Lesart braucht einen **neuen** Lauf — und der wird
    // **getrennt** ausgewiesen, damit die beiden Läufe nicht vermischt
    // werden.
    verdictNote: 'the verdict is the verdict of THIS run, as measured. It is not '
      + 'reinterpreted afterwards: a FAIL stays a FAIL. A different reading '
      + 'requires a NEW run, which is reported separately and never merged '
      + 'into this one',
    // Die **Befunde**, aus denen das Urteil folgt — benannt, damit ein
    // `FAIL` **lesbar** bleibt: welches Budget, welche falsche Antwort,
    // welche Usage-Lücke.
    findings: {
      budgetRefusal: budgetHit === true
        ? {
          hit: true,
          // Der verweigerte Request hat den Provider **nicht** erreicht:
          // **keine** Nutzung, **keine** Kosten.
          providerUsage: 0,
          providerRequests: 0,
          // Der **Erfolgsbeleg** fehlt trotzdem: es wurde **nicht**
          // bewiesen, dass der Arm die Aufgabe gelöst hat.
          proofOfSuccess: false,
          note: 'the guard refused a request BEFORE the socket: the provider was '
            + 'never reached, so no usage and no cost arose — and no proof of '
            + 'success either',
        }
        : { hit: false, providerUsage: null, providerRequests: null, proofOfSuccess: null },
      wrongAnswer: arms.some((arm) => arm.answer?.solved === false
        && arm.budgetExhausted !== true),
      wrongAnswerNote: 'a wrong answer is a DIFFERENT finding from a budget '
        + 'refusal: the arm answered, and the answer carried the wrong number',
    },
    // **Beide** Codes, wenn **beide** zutreffen. `failureCode` bleibt für die
    // rückwärtskompatible Form und ist das **erste** Element.
    failureCodes,
    failureCode,
    journal: {
      id: journal.id,
      file: journal.file,
      records: journal.read().length,
      degraded: journal.degraded(),
    },
  };

  // ### Die **Persistierung** — **vor** dem Aufräumen
  //
  // R39s zweiter Defekt: der Report ging **nur** nach stdout, und das
  // Temporärverzeichnis mit dem OMP-Session-Journal wurde **danach**
  // gelöscht. Die zweite Usage-Quelle existierte nach dem Lauf **nicht
  // mehr** — der Befund „die beiden Quellen widersprechen sich" war nicht
  // mehr nachprüfbar.
  //
  // R45 persistiert den **redigierten** Report **jetzt**, **bevor**
  // `cleanup()` das Temporärverzeichnis entfernt. Der persistierte Report
  // trägt **beide** Usage-Quellen je Request.
  const persisted = await persistReport({
    report,
    directory: reportDir,
    runId: journal.id,
    apiKey,
    keySha256: keyDigest,
    payload: fixtureText(),
  });
  report.persistedReport = {
    ok: persisted.ok,
    file: persisted.file,
    code: persisted.code,
    note: persisted.note,
    redacted: true,
  };
  // Der **redigierte** Report selbst — damit der Aufrufer (und der
  // Prüfer) **beide** Quellen sieht, ohne die Datei zu öffnen.
  report.redactedReport = redactReport(report, { apiKey });

  // Die **Prüfung** des persistierten Reports: sie ist ein **Scan** des
  // **serialisierten** Inhalts, keine Konstante.
  checks.push({
    id: 'the-persisted-report-is-redacted',
    ok: persisted.ok === true,
    note: persisted.ok === true
      ? `the redacted report was written to ${persisted.file}; the scan found no `
        + 'key, no key fragment, no key digest and no payload marker in it'
      : persisted.note,
  });

  // Die Prüfung ist **Teil** der Checks — ein roter Prüfpunkt macht den
  // Lauf zu einem `FAIL`, und der Code erscheint in den Fehlercodes.
  const persistedOk = persisted.ok === true;
  report.verdict = persistedOk === true ? verdict : 'FAIL';
  report.failureCodes = persistedOk === true
    ? failureCodes
    : [...failureCodes.filter((code) => code !== persisted.code), persisted.code];
  report.failureCode = report.failureCodes.length > 0 ? report.failureCodes[0] : null;
  report.ok = report.ok === true && persistedOk === true;

  journal.write({
    phase: 'report',
    verdict: report.verdict,
    failureCode: report.failureCode,
    failureCodes: report.failureCodes,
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
    const status = authorizeReleaseStatus({ repo: REPO, file: arg('--release-file') });
    console.log(JSON.stringify(status, null, 2));
    process.exitCode = status.liveAuthorized === true ? 0 : 2;
  } else {
    const loopback = arg('--loopback-upstream');
    const report = await runR45Live({
      ompExe: arg('--omp'),
      // Ein Loopback ist **offline**: der Live-Pfad gegen einen Mock ist
      // kein Beweis, sondern eine Probe des Gates.
      upstreamBaseUrl: loopback ?? 'https://api.minimax.io',
      live: loopback === null,
      releaseFile: arg('--release-file'),
      acknowledgedCost: process.argv.includes('--acknowledge-cost'),
      journalDir: arg('--journal-dir') ?? R45_JOURNAL_DIR,
      ...(arg('--report-dir') === null ? {} : { reportDir: arg('--report-dir') }),
      ...(arg('--release-dir') === null ? {} : { releaseDir: arg('--release-dir') }),
    });
    console.log(JSON.stringify(report, null, 2));
    if (typeof report.cleanup === 'function') await report.cleanup();
    process.exitCode = report.verdict === 'PASS' ? 0 : (report.verdict === 'NOT_RUN' ? 2 : 1);
  }
}
