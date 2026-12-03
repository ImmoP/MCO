/**
 * TK-14 — die **Freigabebindung** des Live-Runners.
 *
 * ## Warum es dieses Modul gibt
 *
 * Der Live-Runner (`scripts/tk14-r45-minimax-live.mjs`) ist ein **Werkzeug**:
 * er misst, er protokolliert, er verbraucht. Die **Freigabe** — welcher
 * Release gilt, welches Artefakt, welches Ledger — ist **Daten**. Solange
 * beides in einer Datei lag, musste jede neue Freigabe eine Kopie des
 * Runners sein: ~4400 Zeilen duplizierter Code für eine neue Id.
 *
 * Dieses Modul trennt die beiden. Es ist **kein** neuer Mechanismus, sondern
 * eine **Verschiebung**: die Konstanten, die der Runner braucht, kommen von
 * hier statt aus dem Release-Modul.
 *
 * ## Die Generationen
 *
 * | Generation | Release-Modul | Release-Id | Status |
 * |---|---|---|---|
 * | `r45` | `scripts/tk14-r45-release.mjs` | `R45-v1` | **verbraucht** — die Freigabe wurde genutzt |
 * | `r46` | `scripts/tk14-r46-release.mjs` | `R46-v1` | **aktiv** — die aktuelle Bindung |
 *
 * ## Die aktive Bindung
 *
 * `ACTIVE_RELEASE` ist `r46`. Das ist eine **Datenentscheidung**, keine
 * Regeländerung: der Guard, die Verdrahtung, das Budget und die Prüfungen
 * bleiben unberührt.
 *
 * Der Runner liest seine Bindung **einmal** beim Import. Ein Wechsel der
 * aktiven Generation ist deshalb ein **Neustart** des Runners — kein
 * Zustandswechsel mitten im Lauf.
 *
 * @module scripts/tk14-r45-release-binding
 */

import * as r45 from './tk14-r45-release.mjs';
import * as r46 from './tk14-r46-release.mjs';

/**
 * Die Release-Module nach Generation. Jede Generation hat **dieselbe**
 * Form: dieselben Namen, dieselbe Semantik.
 *
 * @type {Readonly<Record<string, object>>}
 */
export const RELEASE_GENERATIONS = Object.freeze({
  r45: Object.freeze({
    generation: 'r45',
    module: 'scripts/tk14-r45-release.mjs',
    releaseId: r45.R45_RELEASE_ID,
    releaseSchema: r45.R45_RELEASE_SCHEMA,
    artefact: r45.R45_RELEASE_ARTIFACT,
    ledgerDir: r45.R45_RELEASE_LEDGER_DIR,
    journalDir: r45.R45_JOURNAL_DIR,
    authorities: r45.R45_AUTHORITIES,
    codes: r45.R45_RELEASE_CODES,
    readReleasePin: r45.readReleasePin,
    adoptReleasePin: r45.adoptReleasePin,
    releaseStatus: r45.releaseStatus,
    consumeMarker: r45.consumeMarker,
    authorizeLiveRun: r45.authorizeLiveRun,
    authorizeOfflineRun: r45.authorizeOfflineRun,
  }),
  r46: Object.freeze({
    generation: 'r46',
    module: 'scripts/tk14-r46-release.mjs',
    releaseId: r46.R46_RELEASE_ID,
    releaseSchema: r46.R46_RELEASE_SCHEMA,
    artefact: r46.R46_RELEASE_ARTIFACT,
    ledgerDir: r46.R46_RELEASE_LEDGER_DIR,
    adoptReleasePin: r46.adoptReleasePin,
    journalDir: r46.R46_JOURNAL_DIR,
    authorities: r46.R46_AUTHORITIES,
    codes: r46.R46_RELEASE_CODES,
    readReleasePin: r46.readReleasePin,
    releaseStatus: r46.releaseStatus,
    consumeMarker: r46.consumeMarker,
    authorizeLiveRun: r46.authorizeLiveRun,
    authorizeOfflineRun: r46.authorizeOfflineRun,
  }),
});

/**
 * Die **aktive** Generation. `r46` — die Freigabe von R45 ist verbraucht.
 *
 * @type {string}
 */
export const ACTIVE_RELEASE = 'r46';

/**
 * Die aktive Bindung. Sie enthält **nur** Daten und die Funktionszeiger der
 * aktiven Generation.
 *
 * @type {object}
 */
export const ACTIVE_BINDING = RELEASE_GENERATIONS[ACTIVE_RELEASE];

/**
 * Die Bindung einer Generation. Eine unbekannte Generation ist ein
 * **Programmierfehler** und wirft — stillschweigend auf `r45` zurückzufallen
 * hieße, versehentlich eine verbrauchte Freigabe zu benutzen.
 *
 * @param {string} generation
 * @returns {object}
 */
export function bindingOf(generation = ACTIVE_RELEASE) {
  const binding = RELEASE_GENERATIONS[generation];
  if (binding === undefined) {
    throw new Error(`unknown release generation: ${String(generation)}`);
  }
  return binding;
}
