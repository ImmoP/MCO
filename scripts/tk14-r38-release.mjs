/**
 * TK-14/R38 — die **Freigabe-Bindung**: Pin, Autorität und Adoption.
 *
 * ## Warum das eine eigene Datei ist
 *
 * In R37 war der Pin eine Konstante im Runner. Das hat zwei Nachteile, die
 * beide beim R37-Lauf sichtbar wurden:
 *
 * 1. **Der Pin war Code.** Eine Adoption änderte den Implementierungsdigest.
 *    Der Lauf hätte dann gegen einen anderen Digest als den geprüften
 *    stattgefunden, ohne dass jemand es merkte.
 * 2. **Es gab keine Autorität.** „Der Pin steht da" war gleichbedeutend mit
 *    „der Lauf ist freigegeben". Ein Offline-Test, der den Pin setzte, hätte
 *    einen Live-Lauf ermöglicht.
 *
 * R38 trennt deshalb drei Dinge:
 *
 * | Größe | Wo sie lebt | Wer sie ändert |
 * |---|---|---|
 * | **Pin-Wert** (SHA-256) | `artifacts/tk14-r38/release-pin.v2.json` | der menschliche E3-Review, einmal |
 * | **Autorität** (`unset` / `test-authority` / `e3-human`) | dasselbe Artefakt | derselbe Review |
 * | **Regel** | diese Datei und der Runner | niemand ohne Review |
 *
 * Der Pin ist damit **Daten**, nicht Code: seine Annahme ändert den
 * Implementierungsdigest **nicht**. Das ist der Punkt — der geprüfte Code
 * bleibt der geprüfte Code.
 *
 * ## R38-v2: ein neuer Release, keine Wiederholung
 *
 * R38-v1 ist am 20.11.2026 gelaufen und mit HTTP 429 geendet. Sein Token ist
 * verbraucht; der Marker liegt unter `.runtime/r38/live-runs/` und wird
 * **nicht** gelöscht. R38-v2 ist deshalb ein eigener Release:
 *
 * | | R38-v1 | R38-v2 |
 * |---|---|---|
 * | Release-Id | `R38-v1` | `R38-v2` |
 * | Artefakt | `artifacts/tk14-r38/release-pin.json` | `artifacts/tk14-r38/release-pin.v2.json` |
 * | Marker | verbraucht, bleibt liegen | neu, `wx` |
 * | Implementierungsdigest | `f4c92b1b…11a7` | neu, gemessen |
 *
 * Die Implementierung ist **unverändert** wiederverwendet: derselbe Runner,
 * dieselbe Route, dasselbe Budget, dieselbe Usage-Klassifikation. R38-v2
 * ändert nur die Bindung — deshalb ist der neue Digest eine **Folge**,
 * keine neue Entwicklung.
 *
 * Der Verbrauchsmarker liegt für beide Releases im selben Verzeichnis
 * (`.runtime/r38/live-runs/`), aber unter **verschiedenen** Digest-Dateinamen.
 * Der Einmaligkeitsschutz (`wx`) gilt damit für jeden Token, ob er aus
 * R38-v1 oder R38-v2 stammt.
 *
 * ## Die Autorität ist die eigentliche Sperre
 *
 * Ein Lauf startet nur, wenn die Autorität `e3-human` ist. `test-authority`
 * ist ausdrücklich **keine** Freigabe: sie erlaubt ausschließlich den
 * Offline-Pfad gegen einen Loopback-Mock, sie darf keinen Marker in einem
 * echten Freigabeverzeichnis anlegen, und ihr Urteil heißt nie `PASS`.
 *
 * `RELEASE_TRUST_BASIS` bleibt `null`. Dieses Modul liest es nicht, setzt es
 * nicht und kann es nicht setzen.
 *
 * @module scripts/tk14-r38-release
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** Die Schema-Kennung des Freigabeartefakts. */
export const R38_RELEASE_SCHEMA = 'mco-r38-release-pin/v1';

/** Die Version, an die der Pin gebunden ist. */
export const R38_RELEASE_ID = 'R38-v2';

/**
 * Die **verbrauchten Vorgänger** dieser Release-Familie.
 *
 * R38-v1 ist am 20.11.2026 mit HTTP 429 gelaufen; sein Token ist verbraucht
 * und sein Marker liegt unter `.runtime/r38/live-runs/`. R38-v2 erbt diese
 * Freigabe **nicht**: ein eigener Release-Id, ein eigener Marker, ein neuer
 * Token-Pin. Diese Liste ist der Beleg dafür, dass die alte Freigabe
 * abgeschlossen ist — nicht ihre Quelle.
 *
 * @type {ReadonlyArray<string>}
 */
export const R38_SPENT_RELEASE_IDS = Object.freeze(['R38-v1']);

/**
 * Das Artefakt, relativ zum Repository.
 *
 * R38-v1 schrieb `artifacts/tk14-r38/release-pin.json`. Dieses Artefakt
 * bleibt **unverändert** liegen: es ist der Beleg des verbrauchten Laufs.
 * R38-v2 hat deshalb ein eigenes Artefakt mit eigener Release-Id, und die
 * beiden können sich nicht gegenseitig überschreiben.
 */
export const R38_RELEASE_ARTIFACT = 'artifacts/tk14-r38/release-pin.v2.json';

/**
 * Das Artefakt der **verbrauchten** Vorgänger. Es wird gelesen, nie
 * geschrieben — nur sein Bestand ist ein Befund.
 *
 * @type {ReadonlyArray<string>}
 */
export const R38_SPENT_RELEASE_ARTIFACTS = Object.freeze([
  'artifacts/tk14-r38/release-pin.json',
]);

/**
 * Die **Autoritäten**. Nur eine davon erlaubt einen Live-Lauf.
 *
 * @type {Readonly<object>}
 */
export const R38_AUTHORITIES = Object.freeze({
  /** Kein Pin. Der Auslieferungszustand. */
  UNSET: 'unset',
  /**
   * Eine **Testautorität**: ein lokal erzeugter Token, ausschließlich für
   * Offline-Läufe gegen Loopback. Niemals eine Freigabe.
   */
  TEST: 'test-authority',
  /** Die einmalige menschliche E3-Freigabe. Die einzige, die zählt. */
  HUMAN: 'e3-human',
});

/** Die Ablehnungscodes der Bindung. */
export const R38_RELEASE_CODES = Object.freeze({
  NO_ARTIFACT: 'MCO_R38_RELEASE_NO_ARTIFACT',
  UNREADABLE: 'MCO_R38_RELEASE_UNREADABLE',
  SCHEMA_DRIFT: 'MCO_R38_RELEASE_SCHEMA_DRIFT',
  BAD_DIGEST: 'MCO_R38_RELEASE_BAD_DIGEST',
  BAD_AUTHORITY: 'MCO_R38_RELEASE_BAD_AUTHORITY',
  AUTHORITY_MISMATCH: 'MCO_R38_RELEASE_AUTHORITY_MISMATCH',
  PIN_PENDING: 'MCO_R38_RELEASE_PIN_PENDING',
  TRUST_BASIS_SET: 'MCO_R38_RELEASE_TRUST_BASIS_SET',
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
    schema: R38_RELEASE_SCHEMA,
    releaseId: R38_RELEASE_ID,
    tokenSha256: null,
    authority: R38_AUTHORITIES.UNSET,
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
 * Artefakt, das `RELEASE_TRUST_BASIS` setzt, wird ebenfalls verworfen — die
 * Vertrauensbasis ist keine Eigenschaft eines Tokens.
 *
 * @param {unknown} value
 * @returns {{ ok: boolean, code: string|null, note: string|null, pin: object }}
 */
export function validateReleasePin(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.UNREADABLE,
      note: 'the release pin is not an object',
      pin: emptyReleasePin(),
    };
  }
  if (value.schema !== R38_RELEASE_SCHEMA) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.SCHEMA_DRIFT,
      note: `expected ${R38_RELEASE_SCHEMA}, observed ${String(value.schema)}`,
      pin: emptyReleasePin(),
    };
  }
  if (value.releaseId !== R38_RELEASE_ID) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.SCHEMA_DRIFT,
      note: `expected ${R38_RELEASE_ID}, observed ${String(value.releaseId)}`,
      pin: emptyReleasePin(),
    };
  }
  // Die Vertrauensbasis ist keine Eigenschaft dieses Artefakts.
  if (value.releaseTrustBasis !== null) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.TRUST_BASIS_SET,
      note: 'the release trust basis must stay null',
      pin: emptyReleasePin(),
    };
  }

  const authority = value.authority;
  if (!Object.values(R38_AUTHORITIES).includes(authority)) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.BAD_AUTHORITY,
      note: `unknown authority ${String(authority)}`,
      pin: emptyReleasePin(),
    };
  }

  if (authority === R38_AUTHORITIES.UNSET) {
    // Ein ungesetzter Pin ist kein Fehler des Artefakts — er ist der
    // Zustand „noch keine Freigabe". Ein Token daneben wäre widersprüchlich.
    if (value.tokenSha256 !== null) {
      return {
        ok: false,
        code: R38_RELEASE_CODES.AUTHORITY_MISMATCH,
        note: 'a token digest is present without an authority',
        pin: emptyReleasePin(),
      };
    }
    return {
      ok: false,
      code: R38_RELEASE_CODES.PIN_PENDING,
      note: 'no release pin has been adopted',
      pin: { ...emptyReleasePin(), ...value, authority, tokenSha256: null },
    };
  }

  if (typeof value.tokenSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(value.tokenSha256)) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.BAD_DIGEST,
      note: 'the token digest must be 64 lowercase hex characters',
      pin: emptyReleasePin(),
    };
  }

  // `effectiveApproval` darf nur zusammen mit der menschlichen Autorität
  // wahr sein. Ein Testartefakt, das sich freigibt, ist ein Widerspruch.
  const effectiveApproval = authority === R38_AUTHORITIES.HUMAN
    && value.effectiveApproval === true;
  if (value.effectiveApproval === true && authority !== R38_AUTHORITIES.HUMAN) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.AUTHORITY_MISMATCH,
      note: `a ${authority} pin may not claim an effective approval`,
      pin: emptyReleasePin(),
    };
  }

  return {
    ok: true,
    code: null,
    note: null,
    pin: {
      schema: R38_RELEASE_SCHEMA,
      releaseId: R38_RELEASE_ID,
      tokenSha256: value.tokenSha256,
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
 * Wartecharakter, und genau das hat R37 in den Exitcode 13 geführt.
 *
 * @param {object} [options]
 * @param {string} [options.repo]
 * @param {string} [options.file]
 * @returns {{ ok: boolean, code: string|null, note: string|null, pin: object, file: string }}
 */
export function readReleasePin({ repo = REPO, file = null } = {}) {
  const target = file ?? path.join(repo, R38_RELEASE_ARTIFACT);
  if (!existsSync(target)) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.NO_ARTIFACT,
      note: `no release artefact at ${target}`,
      pin: emptyReleasePin(),
      file: target,
    };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(target, 'utf8'));
  } catch (error) {
    return {
      ok: false,
      code: R38_RELEASE_CODES.UNREADABLE,
      note: String(error?.message ?? error).slice(0, 200),
      pin: emptyReleasePin(),
      file: target,
    };
  }
  return { ...validateReleasePin(parsed), file: target };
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
export function authorizesLiveRun(authority) {
  return authority === R38_AUTHORITIES.HUMAN;
}

/**
 * Ob diese Autorität einen **Offline**-Lauf gegen Loopback erlaubt.
 *
 * @param {string} authority
 * @returns {boolean}
 */
export function authorizesOfflineRun(authority) {
  return authority === R38_AUTHORITIES.TEST;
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
 * **Adoption**: schreibt das Freigabeartefakt.
 *
 * Das ist der eine Schreibvorgang, den ein E3-Review ausführt. Er nimmt
 * **nie** einen Rohwert entgegen: der Aufrufer nennt den Digest, den er
 * anderswo geprüft hat. Ein Rohwert in dieser Funktion wäre ein Rohwert in
 * einem Prozess-Argument, und der steht in der Prozessliste.
 *
 * Der Marker der Freigabe wird hier **nicht** verbraucht. Adoption und
 * Verbrauch sind getrennt: der Review schaltet frei, der Lauf verbraucht.
 *
 * @param {object} options
 * @param {string} options.tokenSha256
 * @param {string} [options.authority]
 * @param {string} [options.pinnedBy]
 * @param {string} [options.note]
 * @param {string} [options.repo]
 * @param {string} [options.file]
 * @param {boolean} [options.dryRun]
 * @returns {{ ok: boolean, code: string|null, note: string|null, pin: object, file: string }}
 */
export function adoptReleasePin({
  tokenSha256, authority = R38_AUTHORITIES.HUMAN, pinnedBy = null, note = null,
  repo = REPO, file = null, dryRun = false,
} = {}) {
  const target = file ?? path.join(repo, R38_RELEASE_ARTIFACT);
  const candidate = {
    schema: R38_RELEASE_SCHEMA,
    releaseId: R38_RELEASE_ID,
    tokenSha256,
    authority,
    effectiveApproval: authority === R38_AUTHORITIES.HUMAN,
    // Immer null. Ein Token begründet keine Vertrauensbasis.
    releaseTrustBasis: null,
    pinnedAt: new Date().toISOString(),
    pinnedBy: typeof pinnedBy === 'string' ? pinnedBy : null,
    note: typeof note === 'string' ? note : null,
  };
  const checked = validateReleasePin(candidate);
  if (checked.ok !== true) {
    return { ...checked, file: target };
  }
  if (dryRun !== true) {
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(checked.pin, null, 2)}\n`, 'utf8');
  }
  return { ok: true, code: null, note: null, pin: checked.pin, file: target };
}

/**
 * Der **Freigabestatus** für einen Bericht: was gilt, ohne den Token.
 *
 * Nur der Digest, die Autorität und die Ableitung „erlaubt / nicht erlaubt".
 * Nie der Rohwert, nie ein Präfix, das mehr als 16 Zeichen zeigt.
 *
 * @param {object} [options]
 * @returns {object}
 */
export function releaseStatus({ repo = REPO, file = null } = {}) {
  const read = readReleasePin({ repo, file });
  return {
    schema: R38_RELEASE_SCHEMA,
    releaseId: R38_RELEASE_ID,
    artefact: path.relative(repo, read.file).split(path.sep).join('/'),
    present: read.code !== R38_RELEASE_CODES.NO_ARTIFACT,
    tokenSha256: read.pin.tokenSha256,
    tokenSha256Abbreviated: read.pin.tokenSha256 === null
      ? null
      : `${read.pin.tokenSha256.slice(0, 16)}…`,
    authority: read.pin.authority,
    effectiveApproval: read.pin.effectiveApproval,
    releaseTrustBasis: null,
    liveAuthorized: authorizesLiveRun(read.pin.authority),
    offlineAuthorized: authorizesOfflineRun(read.pin.authority),
    pinnedAt: read.pin.pinnedAt,
    pinnedBy: read.pin.pinnedBy,
    code: read.code,
    note: read.note,
    // Die verbrauchten Vorgänger: ein Befund, damit R38-v1 sichtbar
    // bleibt, ohne die aktuelle Bindung zu beeinflussen.
    spentReleases: spentReleaseStatus({ repo }),
  };
}

/**
 * Der Status der **verbrauchten Vorgänger** — ein Befund, keine Bindung.
 *
 * Diese Funktion liest die Artefakte der abgeschlossenen Releases und
 * meldet ihren Bestand. Sie **schreibt** nichts und sie erteilt **keine**
 * Freigabe: ein verbrauchter Release ist historisch, und die Ableitung
 * `liveAuthorized` bleibt für ihn immer `false`.
 *
 * @param {object} [options]
 * @returns {object[]}
 */
export function spentReleaseStatus({ repo = REPO } = {}) {
  return R38_SPENT_RELEASE_ARTIFACTS.map((relative) => {
    const target = path.join(repo, relative);
    if (!existsSync(target)) {
      return { releaseId: null, artefact: relative, present: false, spent: false };
    }
    let parsed = null;
    try {
      parsed = JSON.parse(readFileSync(target, 'utf8'));
    } catch {
      // Ein unlesbares Altartefakt ist ein Befund, kein Absturz: die
      // Gegenwart ist der aktuelle Release, nicht der verbrauchte.
      return { releaseId: null, artefact: relative, present: true, spent: false, unreadable: true };
    }
    const releaseId = typeof parsed?.releaseId === 'string' ? parsed.releaseId : null;
    const tokenSha256 = typeof parsed?.tokenSha256 === 'string' ? parsed.tokenSha256 : null;
    // Ein Vorgänger gilt als verbraucht, wenn sein Marker im Ledger liegt.
    const marker = tokenSha256 === null
      ? null
      : path.join(repo, '.runtime', 'r38', 'live-runs', `${tokenSha256}.json`);
    const spent = marker !== null && existsSync(marker);
    return {
      releaseId,
      artefact: relative,
      present: true,
      spent,
      tokenSha256,
      tokenSha256Abbreviated: tokenSha256 === null ? null : `${tokenSha256.slice(0, 16)}…`,
      authority: typeof parsed?.authority === 'string' ? parsed.authority : null,
      pinnedAt: typeof parsed?.pinnedAt === 'string' ? parsed.pinnedAt : null,
      pinnedBy: typeof parsed?.pinnedBy === 'string' ? parsed.pinnedBy : null,
      // Ein verbrauchter Release autorisiert **nie** wieder etwas.
      liveAuthorized: false,
    };
  });
}
