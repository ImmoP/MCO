/**
 * TK-14/R46 — die **Freigabe-Bindung** des R46-Live-Tests.
 *
 * ## Warum R46 ein eigener Release ist
 *
 * **Sechs** Vorgänger sind gelaufen und **verbraucht**:
 *
 * | Release | Lauf | Ausgang |
 * |---|---|---|
 * | `R38-v1` | 21.11.2026 | HTTP 429 |
 * | `R38-v2` | 21.11.2026 | HTTP 503 |
 * | `R39-v1` | 21.11.2026 | HTTP 200 (4 Requests), Verdict `PARTIAL`, `MCO_R39_LIVE_BUDGET` |
 * | `R40-v1` | 22.11.2026 | HTTP 200 (7 Requests), Verdict `PARTIAL`, **nicht vergleichbare Arme** |
 * | `R44-v1` | 23.11.2026 | HTTP 200, Verdict `FAIL`, `MCO_R44_LIVE_BUDGET` |
 * | `R45-v1` | 23.11.2026 | HTTP 200, Verdict `FAIL`, `MCO_R45_LIVE_BUDGET`, `MCO_R45_LIVE_CHECKS_FAILED` |
 *
 * Ihre Verbrauchsmarker liegen unter `.runtime/r38/live-runs/`,
 * `.runtime/r39/live-runs/`, `.runtime/r40/live-runs/`,
 * `.runtime/r44/live-runs/` und `.runtime/r45/live-runs/` und werden
 * **nicht** gelöscht. R46 ist deshalb kein weiterer Versuch derselben
 * Freigabe, sondern ein **eigener Release**:
 *
 * | | R45-v1 | R46-v1 |
 * |---|---|---|
 * | Release-Id | `R45-v1` | `R46-v1` |
 * | Artefakt | `artifacts/tk14-r45/release-pin.json` | `artifacts/tk14-r46/release-pin.json` |
 * | Verbrauchsmarker | `.runtime/r45/live-runs/` | `.runtime/r46/live-runs/` |
 * | Journale | `.runtime/r45/journals/` | `.runtime/r46/journals/` |
 * | Reports | `.runtime/r45/reports/` | `.runtime/r46/reports/` |
 * | Autorität | `e3-human` (verbraucht) | neu zu erteilen |
 *
 * R46 **erbt** die R45-Freigabe nicht. Es gibt keine Weitergabe, keine
 * Kopie und keinen geteilten Marker: der alte Digest und ein neuer Digest
 * sind zwei verschiedene Dinge, und nur der neue kann R46 freigeben.
 *
 * ### Warum R45 nicht als Beleg taugt
 *
 * Der R45-Lauf hat **HTTP 200** geliefert und ist am **Budget** gescheitert:
 * Arm A löste die Aufgabe mit drei Requests, Arm B brauchte einen vierten
 * (drei weitergeleitete plus eine Verweigerung durch den Guard) und löste
 * sie nicht. Der Verbrauchsmarker von `R45-v1` liegt unter
 * `.runtime/r45/live-runs/`; der Lauf ist **verbraucht** und wird **nicht**
 * wiederholt. R46 misst denselben Gegenstand erneut, mit dem in R45
 * gemessenen **Budget** von vier Requests je Arm.
 *
 * ### Der Implementierungsdigest
 *
 * R46 pinnt zusätzlich den **Implementierungsdigest** — den SHA-256 über
 * Pfad und Bytes der R46-Codedateien in registrierter Reihenfolge. Er ist
 * ein **Zeichen**, kein Geheimnis: er verrät nichts über den Key und wird
 * nie im Journal oder Report im Klartext geführt.
 *
 * ## Die Trennung von Regel und Wert
 *
 * | Größe | Wo sie lebt | Wer sie ändert |
 * |---|---|---|
 * | **Pin-Wert** (SHA-256) | `artifacts/tk14-r46/release-pin.json` | der menschliche E3-Review, einmal |
 * | **Autorität** (`unset` / `test-authority` / `e3-human`) | dasselbe Artefakt | derselbe Review |
 * | **Regel** | diese Datei | niemand ohne Review |
 *
 * Der Pin ist **Daten**, kein Code: seine Annahme ändert den
 * Implementierungsdigest nicht.
 *
 * ## Der Rohwert kommt nie hier an
 *
 * Diese Datei kennt ausschließlich **Digests** (64 Hex-Zeichen, lowercase).
 * Ein Rohtoken wäre ein Rohtoken in einem Prozessargument, in einer
 * Shell-Historie und in einem Log. Deshalb:
 *
 * - `adoptReleasePin()` nimmt einen Digest entgegen, nie einen Rohwert;
 * - das Artefakt trägt nur den Digest;
 * - `releaseStatus()` zeigt höchstens 16 Hex-Zeichen plus `…`;
 * - der Verbrauchsmarker trägt nur den Digest.
 *
 * ## Der Pin bindet genau eine Credential
 *
 * Der Digest im Artefakt `artifacts/tk14-r46/release-pin.json` ist der
 * **SHA-256 des `MINIMAX_API_KEY`-Werts** — getrimmt, also ohne führende und
 * abschließende Leerzeichen. In R38 war der Pin ebenfalls ein Digest, aber
 * dort war der **Token selbst** die Freigabe-Währung (eine Token-Datei, deren
 * SHA-256 mit dem gepinnten Digest verglichen wurde). In R46 ist der
 * **Provider-Key** die Credential, und der Pin muss sie binden: sonst wäre
 * `e3-human` + *irgendein* Key ein Live-Lauf.
 *
 * Diese Bindung wird **live erzwungen**: der Runner
 * (`scripts/tk14-r46-minimax-live.mjs`, `R46_LIVE_CODES.RELEASE_KEY_MISMATCH`)
 * vergleicht den Digest des benutzten Keys mit dem gepinnten Digest und
 * verweigert den Start mit dem Code `MCO_R46_LIVE_RELEASE_KEY_MISMATCH`. Für
 * den Offline-Pfad (Testautorität `test-authority`) greift die Prüfung
 * **nicht** — ein Testartefakt trägt einen beliebigen Digest.
 *
 * Der **Rohwert** des Keys erreicht dieses Modul **nicht**: er steht weder in
 * diesem Modul noch im Artefakt noch im Journal noch im Report noch in der
 * Kommandozeile; der Verbrauchsmarker trägt weiterhin nur den Digest.
 *
 * ## Die Autorität ist die eigentliche Sperre
 *
 * `e3-human` ist die einzige Autorität, die einen Live-Lauf erlaubt.
 * `test-authority` erlaubt ausschließlich den Offline-Pfad gegen Loopback
 * und ist ausdrücklich **keine** Freigabe. `unset` ist der Auslieferungs-
 * zustand: kein Pin, keine Autorität, kein Lauf.
 *
 * `releaseTrustBasis` bleibt `null`. Dieses Modul liest es nicht, setzt es
 * nicht und kann es nicht setzen.
 *
 * @module scripts/tk14-r46-release
 */

import { createHash } from 'node:crypto';
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** Die Schema-Kennung des Freigabeartefakts von R46. */
export const R46_RELEASE_SCHEMA = 'mco-r46-release-pin/v1';

/** Die Release-Id, an die der Pin von R46 gebunden ist. */
export const R46_RELEASE_ID = 'R46-v1';

/**
 * Das Artefakt, relativ zum Repository.
 *
 * Es ist im Auslieferungszustand **nicht** vorhanden: `readReleasePin()`
 * liefert dann den Auslieferungszustand (`unset`). Das Artefakt entsteht
 * erst durch die Adoption eines Menschen.
 */
export const R46_RELEASE_ARTIFACT = 'artifacts/tk14-r46/release-pin.json';

/**
 * Das **Verbrauchsledger** von R46: hier liegen die Marker der verbrauchten
 * Freigaben. Jede Datei ist ein Digest; die Datei existiert ⇒ der Digest ist
 * verbraucht.
 */
export const R46_RELEASE_LEDGER_DIR = path.join(REPO, '.runtime', 'r46', 'live-runs');

/** Das **Journalverzeichnis** von R46: eine JSONL-Datei je Lauf. */
export const R46_JOURNAL_DIR = path.join(REPO, '.runtime', 'r46', 'journals');

/**
 * Die **verbrauchten Vorgänger** von R46.
 *
 * **Sechs** sind es:
 *
 * | Release | Lauf | Ausgang |
 * |---|---|---|
 * | `R38-v1` | 21.11.2026 | HTTP 429 |
 * | `R38-v2` | 21.11.2026 | HTTP 503 |
 * | `R39-v1` | 21.11.2026 | HTTP 200, Verdict `PARTIAL`, `MCO_R39_LIVE_BUDGET` |
 * | `R40-v1` | 22.11.2026 | HTTP 200, Verdict `PARTIAL`, **nicht vergleichbare Arme** |
 * | `R44-v1` | 23.11.2026 | HTTP 200, Verdict `FAIL`, `MCO_R44_LIVE_BUDGET` |
 * | `R45-v1` | 23.11.2026 | HTTP 200, Verdict `FAIL`, `MCO_R45_LIVE_BUDGET`, `MCO_R45_LIVE_CHECKS_FAILED` |
 *
 * R39-v1 hat **vier** echte MiniMax-Requests gemacht (2 je Arm, alle HTTP
 * 200). Der Lauf ist am **Budget** gescheitert, nicht am Provider — und
 * seine Usage war `UNKNOWN`, weil der Guard die Usage **unvollständig**
 * gemessen hat (siehe `scripts/tk14-r45-guard-relay.mjs`).
 *
 * R40-v1 hat **HTTP 200** geliefert (3 Requests in Arm A, 4 in Arm B) und
 * trotzdem **kein** Vergleichsergebnis: die Arme waren strukturell
 * nicht vergleichbar (Werkzeugschema, abweichende Werkzeugaufrufzahlen).
 *
 * R44-v1 hat **HTTP 200** geliefert und ist am **Budget** gescheitert:
 * Arm A löste die Aufgabe (3 Requests), Arm B brauchte einen vierten
 * Request (3 weitergeleitete + 1 Verweigerung durch den Guard) und löste
 * sie nicht. Der Lauf ist **verbraucht** und wird **nicht** wiederholt.
 *
 * R45-v1 hat **HTTP 200** geliefert und ist ebenfalls am **Budget**
 * gescheitert: Arm A löste die Aufgabe mit drei Requests, Arm B brauchte
 * einen vierten (drei weitergeleitete + eine Verweigerung) und löste sie
 * nicht. Zusätzlich schlug die Prüfung `arm-a-served-the-raw-bytes` fehl
 * (hostseitiger Suffix von 182 B). Der Lauf ist **verbraucht** und wird
 * **nicht** wiederholt.
 *
 * R46 erbt keine dieser Freigaben: eigener Release-Id, eigenes Artefakt,
 * eigener Marker, eigener Ledger. Diese Liste ist der **Beleg** dafür,
 * dass die alten Freigaben abgeschlossen sind — nicht ihre Quelle.
 *
 * @type {ReadonlyArray<string>}
 */
export const R46_SPENT_RELEASE_IDS = Object.freeze([
  'R38-v1', 'R38-v2', 'R39-v1', 'R40-v1', 'R44-v1', 'R45-v1',
]);

/**
 * Die Artefakte der verbrauchten Vorgänger. Sie werden **gelesen, nie
 * geschrieben**; ihr Bestand ist ein Befund.
 *
 * @type {ReadonlyArray<string>}
 */
export const R46_SPENT_RELEASE_ARTIFACTS = Object.freeze([
  'artifacts/tk14-r38/release-pin.json',
  'artifacts/tk14-r38/release-pin.v2.json',
  'artifacts/tk14-r39/release-pin.json',
  'artifacts/tk14-r40/release-pin.json',
  'artifacts/tk14-r44/release-pin.json',
  'artifacts/tk14-r45/release-pin.json',
]);

/**
 * Die verbrauchten Vorgänger mit ihrem Artefakt. Nur lesbar.
 *
 * @type {ReadonlyArray<{ releaseId: string, artefact: string }>}
 */
export const R46_SPENT_RELEASES = Object.freeze([
  Object.freeze({ releaseId: 'R38-v1', artefact: 'artifacts/tk14-r38/release-pin.json' }),
  Object.freeze({ releaseId: 'R38-v2', artefact: 'artifacts/tk14-r38/release-pin.v2.json' }),
  Object.freeze({ releaseId: 'R39-v1', artefact: 'artifacts/tk14-r39/release-pin.json' }),
  Object.freeze({ releaseId: 'R40-v1', artefact: 'artifacts/tk14-r40/release-pin.json' }),
  Object.freeze({ releaseId: 'R44-v1', artefact: 'artifacts/tk14-r44/release-pin.json' }),
  Object.freeze({ releaseId: 'R45-v1', artefact: 'artifacts/tk14-r45/release-pin.json' }),
]);

/**
 * Das **Ledgerverzeichnis** eines verbrauchten Vorgängers — **nur lesbar**.
 *
 * Jeder Vorgänger hat sein **eigenes** Ledger: der Marker von `R44-v1` liegt
 * unter `.runtime/r44/live-runs/`, nicht unter dem von R46. R46 schreibt
 * **nie** in ein fremdes Ledger.
 *
 * @type {ReadonlyArray<{ releaseId: string, ledger: string }>}
 */
export const R46_SPENT_RELEASE_LEDGERS = Object.freeze([
  Object.freeze({ releaseId: 'R38-v1', ledger: '.runtime/r38/live-runs' }),
  Object.freeze({ releaseId: 'R38-v2', ledger: '.runtime/r38/live-runs' }),
  Object.freeze({ releaseId: 'R39-v1', ledger: '.runtime/r39/live-runs' }),
  Object.freeze({ releaseId: 'R40-v1', ledger: '.runtime/r40/live-runs' }),
  Object.freeze({ releaseId: 'R44-v1', ledger: '.runtime/r44/live-runs' }),
  Object.freeze({ releaseId: 'R45-v1', ledger: '.runtime/r45/live-runs' }),
]);


/**
 * Die **Autoritäten**. Nur eine davon erlaubt einen Live-Lauf.
 *
 * @type {Readonly<object>}
 */
export const R46_AUTHORITIES = Object.freeze({
  /** Kein Pin. Der Auslieferungszustand. */
  UNSET: 'unset',
  /**
   * Eine **Testautorität**: ein lokal erzeugter Digest, ausschließlich für
   * Offline-Läufe gegen Loopback. Niemals eine Freigabe.
   */
  TEST: 'test-authority',
  /** Die einmalige menschliche E3-Freigabe. Die einzige, die zählt. */
  HUMAN: 'e3-human',
});

/** Die Ablehnungscodes der Bindung. */
export const R46_RELEASE_CODES = Object.freeze({
  NO_ARTIFACT: 'MCO_R46_RELEASE_NO_ARTIFACT',
  UNREADABLE: 'MCO_R46_RELEASE_UNREADABLE',
  SCHEMA_DRIFT: 'MCO_R46_RELEASE_SCHEMA_DRIFT',
  BAD_DIGEST: 'MCO_R46_RELEASE_BAD_DIGEST',
  BAD_AUTHORITY: 'MCO_R46_RELEASE_BAD_AUTHORITY',
  AUTHORITY_MISMATCH: 'MCO_R46_RELEASE_AUTHORITY_MISMATCH',
  PIN_PENDING: 'MCO_R46_RELEASE_PIN_PENDING',
  TRUST_BASIS_SET: 'MCO_R46_RELEASE_TRUST_BASIS_SET',
  /** Der Digest wurde bereits verbraucht. */
  SPENT: 'MCO_R46_RELEASE_SPENT',
  /** Der Aufrufer nannte keinen Digest. */
  NO_DIGEST: 'MCO_R46_RELEASE_NO_DIGEST',
  /** Der Implementierungsdigest fehlt oder ist nicht 64 Hex-Zeichen. */
  BAD_IMPLEMENTATION_DIGEST: 'MCO_R46_RELEASE_BAD_IMPLEMENTATION_DIGEST',
});

/**
 * Der Auslieferungszustand: **kein** Pin, **keine** Autorität.
 *
 * Er ist der Rückfallwert, wenn das Artefakt fehlt. Ein fehlendes Artefakt
 * ist kein Grund, einen Lauf zu erlauben.
 *
 * @returns {object}
 */
export function emptyReleasePin() {
  return {
    schema: R46_RELEASE_SCHEMA,
    releaseId: R46_RELEASE_ID,
    tokenSha256: null,
    // Der gepinnte Implementierungsdigest. `null` im Auslieferungszustand:
    // ohne angenommene Freigabe ist nichts gepinnt.
    implementationSha256: null,
    authority: R46_AUTHORITIES.UNSET,
    effectiveApproval: false,
    releaseTrustBasis: null,
    pinnedAt: null,
    pinnedBy: null,
    note: 'no release pin has been adopted',
  };
}

/**
 * Prüft ein Freigabeartefakt gegen die Regel.
 *
 * Die Prüfung ist **streng**: ein Artefakt, das sich selbst für freigegeben
 * erklärt, ohne dass die Autorität `e3-human` ist, wird verworfen. Ein
 * Artefakt, das `releaseTrustBasis` setzt, wird ebenfalls verworfen — die
 * Vertrauensbasis ist keine Eigenschaft eines Tokens.
 *
 * Die Release-Id ist Teil der Prüfung: ein R38-Artefakt hat eine andere Id
 * und damit **Schema-Drift** — es wird nicht akzeptiert, auch nicht
 * „hilfsweise".
 *
 * @param {unknown} value
 * @returns {{ ok: boolean, code: string|null, note: string|null, pin: object }}
 */
export function validateReleasePin(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.UNREADABLE,
      note: 'the release pin is not an object',
      pin: emptyReleasePin(),
    };
  }
  if (value.schema !== R46_RELEASE_SCHEMA) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.SCHEMA_DRIFT,
      note: `expected ${R46_RELEASE_SCHEMA}, observed ${String(value.schema)}`,
      pin: emptyReleasePin(),
    };
  }
  if (value.releaseId !== R46_RELEASE_ID) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.SCHEMA_DRIFT,
      note: `expected ${R46_RELEASE_ID}, observed ${String(value.releaseId)}`,
      pin: emptyReleasePin(),
    };
  }
  // Die Vertrauensbasis ist keine Eigenschaft dieses Artefakts.
  if (value.releaseTrustBasis !== null) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.TRUST_BASIS_SET,
      note: 'the release trust basis must stay null',
      pin: emptyReleasePin(),
    };
  }

  const authority = value.authority;
  if (!Object.values(R46_AUTHORITIES).includes(authority)) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.BAD_AUTHORITY,
      note: `unknown authority ${String(authority)}`,
      pin: emptyReleasePin(),
    };
  }

  if (authority === R46_AUTHORITIES.UNSET) {
    // Ein ungesetzter Pin ist kein Fehler des Artefakts — er ist der
    // Zustand „noch keine Freigabe". Ein Digest daneben wäre widersprüchlich.
    if (value.tokenSha256 !== null) {
      return {
        ok: false,
        code: R46_RELEASE_CODES.AUTHORITY_MISMATCH,
        note: 'a token digest is present without an authority',
        pin: emptyReleasePin(),
      };
    }
    if (value.effectiveApproval === true) {
      return {
        ok: false,
        code: R46_RELEASE_CODES.AUTHORITY_MISMATCH,
        note: 'an unset pin may not claim an effective approval',
        pin: emptyReleasePin(),
      };
    }
    return {
      ok: false,
      code: R46_RELEASE_CODES.PIN_PENDING,
      note: 'no release pin has been adopted',
      pin: { ...emptyReleasePin(), ...value, authority, tokenSha256: null },
    };
  }

  if (typeof value.tokenSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.tokenSha256)) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.BAD_DIGEST,
      note: 'the token digest must be 64 lowercase hex characters',
      pin: emptyReleasePin(),
    };
  }

  // `effectiveApproval` darf nur zusammen mit der menschlichen Autorität
  // wahr sein. Ein Testartefakt, das sich freigibt, ist ein Widerspruch.
  if (value.effectiveApproval === true && authority !== R46_AUTHORITIES.HUMAN) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.AUTHORITY_MISMATCH,
      note: `a ${authority} pin may not claim an effective approval`,
      pin: emptyReleasePin(),
    };
  }

  // Der **Implementierungsdigest** muss mitgepinnt werden: ein Artefakt,
  // das eine Freigabe behauptet, ohne den gepinnten Code zu benennen,
  // bindet **keine** Implementierung. Fehlt er oder ist er malformed, wird
  // das Artefakt mit einem **eigenen** Code abgewiesen — nicht stillschweigend
  // akzeptiert.
  if (typeof value.implementationSha256 !== 'string'
    || !/^[0-9a-f]{64}$/.test(value.implementationSha256)) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.BAD_IMPLEMENTATION_DIGEST,
      note: 'the implementation digest must be 64 lowercase hex characters',
      pin: emptyReleasePin(),
    };
  }

  const effectiveApproval = authority === R46_AUTHORITIES.HUMAN
    && value.effectiveApproval === true;

  return {
    ok: true,
    code: null,
    note: null,
    pin: {
      schema: R46_RELEASE_SCHEMA,
      releaseId: R46_RELEASE_ID,
      tokenSha256: value.tokenSha256,
      implementationSha256: value.implementationSha256,
      authority,
      effectiveApproval,
      releaseTrustBasis: null,
      pinnedAt: typeof value.pinnedAt === 'string' ? value.pinnedAt : null,
      pinnedBy: typeof value.pinnedBy === 'string' ? value.pinnedBy : null,
      note: typeof value.note === 'string' ? value.note : null,
    },
  };
}

/**
 * Liest das Freigabeartefakt. **Synchron**, weil der Runner seine Bindung
 * beim Import kennen muss — ein `await` dort wäre wieder Top-Level-Code mit
 * Wartecharakter.
 *
 * Fehlt das Artefakt, ist das der **Auslieferungszustand**: kein Pin,
 * keine Autorität, kein Lauf.
 *
 * @param {object} [options]
 * @param {string} [options.repo]
 * @param {string} [options.file]
 * @returns {{ ok: boolean, code: string|null, note: string|null, pin: object, file: string, liveAuthorized: boolean, offlineAuthorized: boolean }}
 */
export function readReleasePin({ repo = REPO, file = null } = {}) {
  const target = file ?? path.join(repo, R46_RELEASE_ARTIFACT);
  if (!existsSync(target)) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.NO_ARTIFACT,
      note: `no release artefact at ${target}`,
      pin: emptyReleasePin(),
      file: target,
      liveAuthorized: false,
      offlineAuthorized: false,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(target, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.UNREADABLE,
      note: String(error?.message ?? error).slice(0, 200),
      pin: emptyReleasePin(),
      file: target,
      liveAuthorized: false,
      offlineAuthorized: false,
    };
  }
  const checked = validateReleasePin(parsed);
  return {
    ...checked,
    file: target,
    liveAuthorized: authorizeLiveRun(checked.pin.authority),
    offlineAuthorized: authorizeOfflineRun(checked.pin.authority),
  };
}

/**
 * Ob diese Autorität einen **Live**-Lauf erlaubt.
 *
 * Die eine Stelle, an der die Antwort steht. `test-authority` erlaubt ihn
 * nicht, und kein Aufrufer kann das überschreiben.
 *
 * @param {string} authority
 * @returns {boolean}
 */
export function authorizeLiveRun(authority) {
  return authority === R46_AUTHORITIES.HUMAN;
}

/**
 * Ob diese Autorität einen **Offline**-Lauf gegen Loopback erlaubt.
 *
 * @param {string} authority
 * @returns {boolean}
 */
export function authorizeOfflineRun(authority) {
  return authority === R46_AUTHORITIES.TEST;
}

/**
 * Der SHA-256 eines Textes. Dieselbe Funktion wie im Runner; hier lokal,
 * damit dieses Modul den Runner nicht importiert.
 *
 * @param {string} value
 * @returns {string}
 */
export function sha256Of(value) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

/**
 * Schreibt eine Datei **atomar**: erst in eine Temp-Datei im selben
 * Verzeichnis, dann ein `rename` über das Ziel. Ein abgebrochener Lauf
 * hinterlässt entweder das alte Artefakt oder das neue — nie eine halbe
 * Datei.
 *
 * @param {string} target
 * @param {string} body
 */
function writeAtomic(target, body) {
  const directory = path.dirname(target);
  mkdirSync(directory, { recursive: true });
  const temporary = path.join(
    directory,
    `.${path.basename(target)}.${process.pid}.${Date.now()}.tmp`,
  );
  let handle = null;
  try {
    handle = openSync(temporary, 'wx');
    writeFileSync(handle, body, 'utf8');
    closeSync(handle);
    handle = null;
    renameSync(temporary, target);
  } catch (error) {
    if (handle !== null) {
      try { closeSync(handle); } catch { /* der Handle ist schon zu */ }
    }
    try { if (existsSync(temporary)) unlinkSync(temporary); } catch { /* Rest ist egal */ }
    throw error;
  }
}

/**
 * **Adoption**: schreibt das Freigabeartefakt.
 *
 * Das ist der eine Schreibvorgang, den ein E3-Review ausführt. Er nimmt
 * **nie** einen Rohwert entgegen: der Aufrufer nennt den Digest, den er
 * anderswo geprüft hat. Der Digest ist der **SHA-256 des Provider-Keys**
 * (`MINIMAX_API_KEY`, getrimmt) — der **Rohwert** des Keys wird hier **nie**
 * entgegengenommen.
 *
 * Der Marker der Freigabe wird hier **nicht** verbraucht. Adoption und
 * Verbrauch sind getrennt: der Review schaltet frei, der Lauf verbraucht.
 * Ein Digest, dessen Marker schon existiert, wird aber **nicht** erneut
 * adoptiert — er ist verbraucht.
 *
 * @param {object} options
 * @param {string} options.tokenSha256 der Digest des Provider-Keys — der
 *   SHA-256 des `MINIMAX_API_KEY`-Werts (getrimmt), 64 Hex, lowercase. Der
 *   Rohwert wird nie entgegengenommen.
 * @param {string} [options.authority]
 * @param {string} [options.pinnedBy]
 * @param {string} [options.note]
 * @param {string} [options.repo]
 * @param {string} [options.implementationSha256] der gepinnte
 *   Implementierungsdigest — der SHA-256 über Pfad und Bytes der R46-
 *   Codedateien in registrierter Reihenfolge, 64 Hex, lowercase. **Pflicht**
 *   für eine Adoption: ohne ihn bindet das Artefakt keine Implementierung.
 * @param {string} [options.file]
 * @param {boolean} [options.dryRun]
 * @param {string} [options.ledgerDir]
 * @returns {{ ok: boolean, code: string|null, note: string|null, pin: object, file: string }}
 */
export function adoptReleasePin({
  tokenSha256,
  implementationSha256 = null,
  authority = R46_AUTHORITIES.HUMAN,
  pinnedBy = null,
  note = null,
  repo = REPO,
  file = null,
  dryRun = false,
  ledgerDir = R46_RELEASE_LEDGER_DIR,
} = {}) {
  const target = file ?? path.join(repo, R46_RELEASE_ARTIFACT);
  if (authority === R46_AUTHORITIES.UNSET) {
    // `unset` ist der Auslieferungszustand, kein Adoptierbarer.
    return {
      ok: false,
      code: R46_RELEASE_CODES.AUTHORITY_MISMATCH,
      note: 'an adoption needs an authority; unset is the delivery state',
      pin: emptyReleasePin(),
      file: target,
    };
  }
  const candidate = {
    schema: R46_RELEASE_SCHEMA,
    releaseId: R46_RELEASE_ID,
    tokenSha256,
    // Der gepinnte Implementierungsdigest. Er ist **Pflicht**: ein
    // Artefakt ohne gepinnten Code bindet keine Implementierung.
    implementationSha256,
    authority,
    effectiveApproval: authority === R46_AUTHORITIES.HUMAN,
    // Immer null. Ein Digest begründet keine Vertrauensbasis.
    releaseTrustBasis: null,
    pinnedAt: new Date().toISOString(),
    pinnedBy: typeof pinnedBy === 'string' ? pinnedBy : null,
    note: typeof note === 'string' ? note : null,
  };
  const checked = validateReleasePin(candidate);
  if (checked.ok !== true) {
    return { ...checked, file: target };
  }
  // Ein verbrauchter Digest wird nicht erneut freigegeben.
  const marker = path.join(ledgerDir, `${candidate.tokenSha256}.json`);
  if (existsSync(marker)) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.SPENT,
      note: `the release ${candidate.tokenSha256.slice(0, 16)}… was already spent`,
      pin: emptyReleasePin(),
      file: target,
    };
  }
  if (dryRun !== true) {
    writeAtomic(target, `${JSON.stringify(checked.pin, null, 2)}\n`);
  }
  return { ok: true, code: null, note: null, pin: checked.pin, file: target };
}

/**
 * Der **Freigabestatus** für einen Bericht: was gilt, ohne den Digest.
 *
 * Nur der **gekürzte** Digest, die Autorität und die Ableitung
 * „erlaubt / nicht erlaubt". Nie der Rohwert, nie der volle Digest.
 *
 * @param {object} [options]
 * @param {string} [options.repo]
 * @param {string} [options.file]
 * @returns {object}
 */
export function releaseStatus({ repo = REPO, file = null } = {}) {
  const read = readReleasePin({ repo, file });
  const digest = read.pin.tokenSha256;
  const implementation = read.pin.implementationSha256;
  return {
    schema: R46_RELEASE_SCHEMA,
    releaseId: R46_RELEASE_ID,
    artefact: path.relative(repo, read.file).split(path.sep).join('/'),
    // Gibt es überhaupt ein Artefakt?
    artefactPresent: read.code !== R46_RELEASE_CODES.NO_ARTIFACT,
    // Trägt das Artefakt einen Pin?
    pinPresent: digest !== null,
    tokenSha256Abbreviated: digest === null ? null : `${digest.slice(0, 16)}…`,
    // Der gepinnte Implementierungsdigest — ebenfalls **gekürzt**. Er ist
    // ein Zeichen, kein Geheimnis, wird aber nie im vollen Umfang
    // gemeldet.
    implementationSha256Abbreviated: implementation === null
      ? null
      : `${implementation.slice(0, 16)}…`,
    implementationSha256: implementation,
    authority: read.pin.authority,
    liveAuthorized: authorizeLiveRun(read.pin.authority),
    offlineAuthorized: authorizeOfflineRun(read.pin.authority),
    effectiveApproval: read.pin.effectiveApproval,
    releaseTrustBasis: null,
    pinnedAt: read.pin.pinnedAt,
    pinnedBy: read.pin.pinnedBy,
    code: read.code,
    note: read.note,
    // Die verbrauchten Vorgänger: ein Befund, damit R38 sichtbar bleibt,
    // ohne die aktuelle Bindung zu beeinflussen.
    spentReleases: spentReleaseStatus({ repo }),
  };
}

/**
 * Legt den **Verbrauchsmarker** einer Freigabe an.
 *
 * Der Marker entsteht mit dem Flag `wx`: existiert er schon, ist der Digest
 * verbraucht und der Versuch scheitert mit `MCO_R46_RELEASE_SPENT`. Der
 * Inhalt trägt **keinen Rohwert**, nur den Digest und Zeit/Prozess.
 *
 * @param {object} options
 * @param {string} options.digest
 * @param {string} [options.directory]
 * @param {object} [options.record]
 * @returns {{ ok: boolean, code: string|null, note: string|null, file: string|null }}
 */
export function consumeMarker({
  digest,
  directory = R46_RELEASE_LEDGER_DIR,
  record = {},
} = {}) {
  if (typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest)) {
    return {
      ok: false,
      code: R46_RELEASE_CODES.BAD_DIGEST,
      note: 'the release digest is not 64 lowercase hex characters',
      file: null,
    };
  }
  mkdirSync(directory, { recursive: true });
  const file = path.join(directory, `${digest}.json`);
  const body = {
    approvalSha256: digest,
    consumedAt: new Date().toISOString(),
    processId: process.pid,
    platform: process.platform,
    ...safeRecord(record),
  };
  try {
    writeFileSync(file, `${JSON.stringify(body, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') {
      return {
        ok: false,
        code: R46_RELEASE_CODES.SPENT,
        note: `the release ${digest.slice(0, 16)}… was already spent`,
        file,
      };
    }
    return {
      ok: false,
      code: R46_RELEASE_CODES.SPENT,
      note: `the release marker could not be written: ${String(error?.code ?? error)}`,
      file,
    };
  }
  return { ok: true, code: null, note: null, file };
}

/**
 * Entfernt aus einem Marker-Record alles, was einen **Rohwert** tragen
 * könnte. Der Marker ist ein Beleg, kein Schlüsseltresor.
 *
 * @param {object} record
 * @returns {object}
 */
function safeRecord(record) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) return {};
  const forbidden = /^(token|secret|key|apikey|api_key|raw|release|credential|password)$/i;
  const kept = {};
  for (const [key, value] of Object.entries(record)) {
    if (forbidden.test(key)) continue;
    kept[key] = value;
  }
  return kept;
}

/**
 * Der Status der **verbrauchten Vorgänger** — ein Befund, keine Bindung.
 *
 * Diese Funktion liest die Artefakte der abgeschlossenen Releases und
 * meldet ihren Bestand. Sie **schreibt** nichts und sie erteilt **keine**
 * Freigabe: ein verbrauchter Release ist historisch, und `liveAuthorized`
 * bleibt für ihn immer `false`.
 *
 * @param {object} [options]
 * @param {string} [options.repo]
 * @returns {object}
 */
export function spentReleaseStatus({ repo = REPO } = {}) {
  const releases = R46_SPENT_RELEASES.map((entry) => {
    // Das Ledger des Vorgängers — **nur lesbar**. R46 schreibt in sein
    // eigenes Ledger (`.runtime/r46/live-runs/`), niemals in ein fremdes.
    const ledger = R46_SPENT_RELEASE_LEDGERS
      .find((ledgerEntry) => ledgerEntry.releaseId === entry.releaseId)?.ledger
      ?? '.runtime/r38/live-runs';
    const target = path.join(repo, entry.artefact);
    if (!existsSync(target)) {
      // Das Artefakt fehlt — der Auslieferungszustand dieser Generation.
      // Der **Verbrauch** ist trotzdem belegbar: der Verbrauchsmarker im
      // Ledger trägt den Digest im **Dateinamen**. Der Marker ist der
      // maßgebliche Beleg für „verbraucht"; die Pin-Datei ist nur der
      // Wert, der verbraucht wurde. Fehlt sie, bleibt der Verbrauch
      // deshalb sichtbar — und kann nur **mehr** verbraucht aussehen,
      // niemals weniger.
      const ledgerDir = path.join(repo, ledger);
      const markers = existsSync(ledgerDir)
        ? readdirSync(ledgerDir).filter((name) => name.endsWith('.json'))
        : [];
      const spent = markers.length > 0;
      return {
        releaseId: entry.releaseId,
        artefact: entry.artefact,
        ledger,
        present: false,
        spent,
        // Der Marker **ohne** Artefakt: der Digest steht im Dateinamen.
        tokenSha256Abbreviated: spent === true
          ? `${markers[0].slice(0, 16)}…`
          : null,
        authority: null,
        pinnedAt: null,
        pinnedBy: null,
        liveAuthorized: false,
      };
    }
    let parsed = null;
    try {
      parsed = JSON.parse(readFileSync(target, 'utf8'));
    } catch {
      // Ein unlesbares Altartefakt ist ein Befund, kein Absturz: die
      // Gegenwart ist der aktuelle Release, nicht der verbrauchte.
      return {
        releaseId: entry.releaseId,
        artefact: entry.artefact,
        ledger,
        present: true,
        spent: false,
        unreadable: true,
        liveAuthorized: false,
      };
    }
    const digest = typeof parsed?.tokenSha256 === 'string' ? parsed.tokenSha256 : null;
    // Ein Vorgänger gilt als verbraucht, wenn sein Marker in **seinem**
    // Ledger liegt. R46 schreibt in ein eigenes Ledger — der alte Marker
    // wird nur gelesen.
    const marker = digest === null
      ? null
      : path.join(repo, ledger, `${digest}.json`);
    const spent = marker !== null && existsSync(marker);
    return {
      releaseId: typeof parsed?.releaseId === 'string' ? parsed.releaseId : entry.releaseId,
      artefact: entry.artefact,
      ledger,
      present: true,
      spent,
      tokenSha256Abbreviated: digest === null ? null : `${digest.slice(0, 16)}…`,
      authority: typeof parsed?.authority === 'string' ? parsed.authority : null,
      pinnedAt: typeof parsed?.pinnedAt === 'string' ? parsed.pinnedAt : null,
      pinnedBy: typeof parsed?.pinnedBy === 'string' ? parsed.pinnedBy : null,
      // Ein verbrauchter Release autorisiert **nie** wieder etwas.
      liveAuthorized: false,
    };
  });
  return {
    // Die abgeschlossenen Vorgänger — ein Befund, kein Erbe.
    releaseIds: R46_SPENT_RELEASE_IDS.slice(),
    spentReleaseIds: releases.filter((entry) => entry.spent === true).map((entry) => entry.releaseId),
    releases,
    liveAuthorized: false,
    note: 'spent predecessor releases are a finding, never an approval',
  };
}
