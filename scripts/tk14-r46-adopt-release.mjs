#!/usr/bin/env node
/**
 * TK-14/R46 — **Adoption** des Freigabepins von R46. Ein Werkzeug für den
 * Menschen.
 *
 * ## Was dieses Werkzeug tut
 *
 * Es schreibt `artifacts/tk14-r46/release-pin.json` — und sonst nichts. Es
 * startet keinen Lauf, öffnet keinen Socket, verbraucht keinen Marker und
 * ändert keine Datei außer dem Artefakt.
 *
 * ## Welcher Digest übergeben wird
 *
 * Der Aufrufer nennt den **SHA-256 des `MINIMAX_API_KEY`-Werts** — getrimmt,
 * also ohne führende und abschließende Leerzeichen — und **nicht** den Key
 * selbst. Ein Rohwert in einem Prozess-Argument steht in der Prozessliste
 * und in der Shell-Historie; ein Digest ist ein öffentlicher Anker. Der Key
 * selbst bleibt beim Menschen.
 *
 * Der **Rohwert darf nicht als Argument übergeben werden** — er landet sonst
 * in der Prozessliste und in der Shell-Historie.
 *
 * ## Der zweite Digest: die Implementierung
 *
 * `--implementation-digest` nennt den **SHA-256 über Pfad und Bytes der
 * R46-Codedateien** in registrierter Reihenfolge. Er ist **Pflicht**: ein
 * Artefakt, das keine Implementierung benennt, bindet keine Implementierung
 * und wird mit `MCO_R46_RELEASE_BAD_IMPLEMENTATION_DIGEST` verworfen.
 *
 * Er ist ein **Zeichen**, kein Geheimnis: er verrät nichts über den Key. Er
 * wird im Artefakt im Klartext geführt, im Status aber **gekürzt** gemeldet.
 *
 * ## Den Digest bilden, ohne den Rohwert zu tippen
 *
 * Beide Kommandos lesen den Key aus der Umgebung und geben **nur** den
 * Digest in der Terminal-Ausgabe aus; der **Rohwert erscheint dort nicht**.
 * (Hier nur als Text notiert, nicht ausgeführt.)
 *
 * POSIX:
 *
 *   printf %s "$MINIMAX_API_KEY" | sha256sum
 *
 * PowerShell:
 *
 *   ([System.BitConverter]::ToString(([System.Security.Cryptography.SHA256]::Create()).ComputeHash([System.Text.Encoding]::UTF8.GetBytes($env:MINIMAX_API_KEY)))).Replace('-','').ToLower()
 *
 * `sha256sum` schreibt den Digest zusammen mit einem Feldnamen (`-`); für
 * den Digest allein genügt das erste Feld (`| cut -d' ' -f1`). Adoptiert wird
 * **nur** der Digest — der Rohwert bleibt in der Umgebung.
 *
 * ## Die zwei Autoritäten
 *
 * - `--authority e3-human` schaltet einen **Live**-Lauf frei. Das ist die
 *   einmalige E3-Freigabe, und nur ein Mensch darf sie schreiben.
 * - `--authority test-authority` erzeugt ein Artefakt, das **nur** den
 *   Offline-Pfad gegen Loopback erlaubt. Es ist ausdrücklich keine
 *   Freigabe: `authorizeLiveRun()` gibt dafür `false` zurück. Für dieses
 *   Testartefakt trägt der Digest **einen beliebigen** Wert — die
 *   Key-Bindung wird nur **live** geprüft
 *   (`MCO_R46_LIVE_RELEASE_KEY_MISMATCH`, `scripts/tk14-r46-minimax-live.mjs`).
 *
 * `releaseTrustBasis` wird nicht berührt. Es bleibt `null`.
 *
 * ## Die Exitcodes
 *
 * | Code | Bedeutung |
 * |---|---|
 * | `0` | die Adoption ist geschrieben (oder der Dry-Run war erfolgreich) **und** erlaubt einen Live-Lauf |
 * | `1` | das Artefakt wurde verworfen: ungültiger Digest, unbekannte Autorität, Schema-Drift, verbrauchter Digest, fehlender Implementierungsdigest |
 * | `2` | kein Live-Lauf erlaubt: `--authority unset`, `test-authority` oder ein fehlender `--digest` |
 *
 * Usage:
 *   node scripts/tk14-r46-adopt-release.mjs --status
 *   node scripts/tk14-r46-adopt-release.mjs --digest <64-hex> \
 *     --implementation-digest <64-hex> --authority e3-human \
 *     --pinned-by "<who>" --note "<text>" --dry-run
 *   node scripts/tk14-r46-adopt-release.mjs --digest <64-hex> \
 *     --implementation-digest <64-hex> --authority e3-human --pinned-by "<who>"
 *
 * `--digest` ist der **SHA-256 des `MINIMAX_API_KEY`-Werts** (getrimmt). Der
 * **Rohwert des Keys darf nicht als Argument übergeben werden** — er landet
 * sonst in der Prozessliste und in der Shell-Historie.
 *
 * @module scripts/tk14-r46-adopt-release
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R46_AUTHORITIES,
  R46_RELEASE_ARTIFACT,
  R46_RELEASE_CODES,
  R46_RELEASE_SCHEMA,
  adoptReleasePin,
  authorizeLiveRun,
  readReleasePin,
  releaseStatus,
} from './tk14-r46-release.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

import { implementationDigest } from './tk14-r45-minimax-live.mjs';

/**
 * Der Wert einer Option. Ein fehlender Wert ist `null`, nicht `undefined`.
 *
 * @param {string[]} argv
 * @param {string} name
 * @returns {string|null}
 */
function arg(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : null;
}

/**
 * Die eigentliche Arbeit, ohne `process.argv` — damit sie prüfbar ist.
 *
 * @param {string[]} argv
 * @param {object} [options]
 * @param {string} [options.repo]
 * @param {string} [options.file]
 * @returns {{ exitCode: number, output: object }}
 */
export function runAdoption(argv = [], { repo = REPO, file = null } = {}) {
  if (argv.includes('--status')) {
    const status = releaseStatus({ repo, file });
    return { exitCode: status.liveAuthorized ? 0 : 2, output: status };
  }

  // Der Implementierungsdigest, **gemessen** und nicht behauptet. Der
  // Mensch braucht ihn, um das Artefakt zu pinnen — er soll ihn nicht
  // aus einer Datei im Repository ablesen müssen, denn der ginge beim
  // nächsten Commit stale.
  if (argv.includes('--print-implementation-digest')) {
    const measured = implementationDigest();
    return {
      exitCode: 0,
      output: {
        ok: true,
        implementationSha256: measured,
        note: 'the SHA-256 over path and bytes of the R46 code files, in registered order; '
          + 'pin this value with --implementation-digest',
      },
    };
  }
  const digest = arg(argv, '--digest');
  const pinnedImplementation = arg(argv, '--implementation-digest');
  const authority = arg(argv, '--authority') ?? R46_AUTHORITIES.TEST;
  const pinnedBy = arg(argv, '--pinned-by');
  const note = arg(argv, '--note');
  const dryRun = argv.includes('--dry-run');

  if (digest === null) {
    // Ohne Digest wird **nichts** geschrieben. Der Rohwert kommt hier
    // ohnehin nicht an.
    return {
      exitCode: 2,
      output: {
        ok: false,
        code: R46_RELEASE_CODES.NO_DIGEST,
        note: '--digest <64-hex sha256> is required; it is the SHA-256 of the MINIMAX_API_KEY value, the raw key never enters this tool',
        artefact: R46_RELEASE_ARTIFACT,
        written: false,
        liveAuthorized: false,
      },
    };
  }

  const adopted = adoptReleasePin({
    tokenSha256: digest,
    implementationSha256: pinnedImplementation,
    authority,
    pinnedBy,
    note,
    repo,
    file,
    dryRun,
  });

  let exitCode;
  if (adopted.ok !== true) {
    // `unset` ist kein Fehler des Artefakts, sondern „kein Live-Lauf
    // erlaubt". Alles andere — ein ungültiger Digest, eine unbekannte
    // Autorität, ein verbrauchter Digest, ein fehlender Implementierungs-
    // digest — verwirft das Artefakt.
    exitCode = adopted.code === R46_RELEASE_CODES.AUTHORITY_MISMATCH ? 2 : 1;
  } else {
    exitCode = authorizeLiveRun(adopted.pin.authority) ? 0 : 2;
  }

  const digestValue = adopted.ok === true ? adopted.pin.tokenSha256 : null;
  const implementationValue = adopted.ok === true
    ? adopted.pin.implementationSha256
    : null;
  return {
    exitCode,
    output: {
      ok: adopted.ok,
      code: adopted.code,
      note: adopted.note,
      dryRun,
      written: adopted.ok === true && dryRun !== true,
      artefact: path.relative(repo, adopted.file).split(path.sep).join('/'),
      pin: {
        schema: adopted.pin.schema ?? R46_RELEASE_SCHEMA,
        releaseId: adopted.pin.releaseId,
        tokenSha256: digestValue,
        tokenSha256Abbreviated: digestValue === null ? null : `${digestValue.slice(0, 16)}…`,
        implementationSha256: implementationValue,
        implementationSha256Abbreviated: implementationValue === null
          ? null
          : `${implementationValue.slice(0, 16)}…`,
        authority: adopted.pin.authority,
        effectiveApproval: adopted.pin.effectiveApproval,
        releaseTrustBasis: null,
        pinnedAt: adopted.pin.pinnedAt,
        pinnedBy: adopted.pin.pinnedBy,
      },
      liveAuthorized: adopted.ok === true && authorizeLiveRun(adopted.pin.authority),
      // Der Leser soll nicht raten müssen, was ein Testartefakt bedeutet.
      meaning: authorizeLiveRun(adopted.pin.authority)
        ? 'a human E3 approval: a live run is authorized'
        : 'NOT an approval: only the offline loopback path is authorized',
      // Und die Gegenprobe: was steht nach dem Schreiben wirklich da?
      readBack: dryRun ? null : readReleasePin({ repo, file }).pin,
    },
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const result = runAdoption(process.argv.slice(2));
  console.log(JSON.stringify(result.output, null, 2));
  process.exitCode = result.exitCode;
}
