#!/usr/bin/env node
/**
 * TK-14/R38 — **Adoption** des Freigabepins. Ein Werkzeug für den Menschen.
 *
 * ## Was dieses Werkzeug tut
 *
 * Es schreibt `artifacts/tk14-r38/release-pin.v2.json` — und sonst nichts. Es
 * startet keinen Lauf, öffnet keinen Socket, verbraucht keinen Marker und
 * ändert keine Datei außer dem Artefakt.
 *
 * ## Warum es den Rohwert nie sieht
 *
 * Der Aufrufer nennt den **SHA-256**, nicht den Token. Ein Rohwert in einem
 * Prozess-Argument steht in der Prozessliste und in der Shell-Historie; ein
 * Digest ist ein öffentlicher Anker. Der Token selbst bleibt beim Menschen.
 *
 * ## Die zwei Autoritäten
 *
 * - `--authority e3-human` schaltet einen **Live**-Lauf frei. Das ist die
 *   einmalige E3-Freigabe, und nur ein Mensch darf sie schreiben.
 * - `--authority test-authority` erzeugt ein Artefakt, das **nur** den
 *   Offline-Pfad gegen Loopback erlaubt. Es ist ausdrücklich keine
 *   Freigabe; `authorizesLiveRun()` gibt dafür `false` zurück, und der
 *   Runner verweigert jeden Lauf gegen die gepinnte Route.
 *
 * `RELEASE_TRUST_BASIS` wird nicht berührt. Es bleibt `null`.
 *
 * Usage:
 *   node scripts/tk14-r38-adopt-release.mjs --status
 *   node scripts/tk14-r38-adopt-release.mjs --digest <64-hex> \
 *     --authority test-authority --pinned-by "<who>" --dry-run
 *   node scripts/tk14-r38-adopt-release.mjs --digest <64-hex> \
 *     --authority e3-human --pinned-by "<who>"
 *
 * @module scripts/tk14-r38-adopt-release
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R38_AUTHORITIES,
  R38_RELEASE_ARTIFACT,
  adoptReleasePin,
  authorizesLiveRun,
  readReleasePin,
  releaseStatus,
} from './tk14-r38-release.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function arg(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : null;
}

/**
 * Die eigentliche Arbeit, ohne `process.argv` — damit sie prüfbar ist.
 *
 * @param {string[]} argv
 * @param {object} [options]
 * @returns {{ exitCode: number, output: object }}
 */
export function runAdoption(argv = [], { repo = REPO } = {}) {
  if (argv.includes('--status')) {
    const status = releaseStatus({ repo });
    return { exitCode: status.liveAuthorized ? 0 : 2, output: status };
  }

  const digest = arg(argv, '--digest');
  const authority = arg(argv, '--authority') ?? R38_AUTHORITIES.TEST;
  const pinnedBy = arg(argv, '--pinned-by');
  const note = arg(argv, '--note');
  const dryRun = argv.includes('--dry-run');

  if (digest === null) {
    return {
      exitCode: 2,
      output: {
        ok: false,
        code: 'MCO_R38_RELEASE_NO_DIGEST',
        note: '--digest <64-hex sha256> is required; the raw token never enters this tool',
        artefact: R38_RELEASE_ARTIFACT,
      },
    };
  }

  const adopted = adoptReleasePin({
    tokenSha256: digest,
    authority,
    pinnedBy,
    note,
    repo,
    dryRun,
  });

  return {
    // Ein Testartefakt ist **kein** Erfolg im Sinne einer Freigabe: der
    // Exitcode sagt, ob ein Live-Lauf jetzt erlaubt wäre.
    exitCode: adopted.ok !== true ? 1 : (authorizesLiveRun(adopted.pin.authority) ? 0 : 2),
    output: {
      ok: adopted.ok,
      code: adopted.code,
      note: adopted.note,
      dryRun,
      written: adopted.ok === true && dryRun !== true,
      artefact: path.relative(repo, adopted.file).split(path.sep).join('/'),
      pin: {
        schema: adopted.pin.schema,
        releaseId: adopted.pin.releaseId,
        tokenSha256: adopted.pin.tokenSha256,
        tokenSha256Abbreviated: adopted.pin.tokenSha256 === null
          ? null
          : `${adopted.pin.tokenSha256.slice(0, 16)}…`,
        authority: adopted.pin.authority,
        effectiveApproval: adopted.pin.effectiveApproval,
        releaseTrustBasis: null,
        pinnedAt: adopted.pin.pinnedAt,
        pinnedBy: adopted.pin.pinnedBy,
      },
      liveAuthorized: adopted.ok === true && authorizesLiveRun(adopted.pin.authority),
      // Der Leser soll nicht raten müssen, was ein Testartefakt bedeutet.
      meaning: authorizesLiveRun(adopted.pin.authority)
        ? 'a human E3 approval: a live run is authorized'
        : 'NOT an approval: only the offline loopback path is authorized',
      // Und die Gegenprobe: was steht nach dem Schreiben wirklich da?
      readBack: dryRun ? null : readReleasePin({ repo }).pin,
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
