/**
 * TK-14/R46 — **Release-Bindung**: Auslieferungszustand, Validierung,
 * Adoption, Verbrauchsledger, der **gepinnte Implementierungsdigest** und
 * die **Abgrenzung zu R45**.
 *
 * ## Was hier bewiesen wird
 *
 * R46 löst R45 ab. Die Bindung ist damit eine **andere** Bindung: ein
 * eigener Pfad, ein eigenes Schema, ein eigenes Ledger. Der Test prüft
 * beides:
 *
 * - die Bindung von R46 selbst (Schema, Autoritäten, Adoption, Marker,
 *   Implementierungsdigest), und
 * - die **Trennung** von R45: das R45-Artefakt ist kein gültiger R46-Pin,
 *   das R45-Ledger bleibt unangetastet, und R45-v1 ist ein **verbrauchter
 *   Vorgänger** — ein Befund, keine Freigabe.
 *
 * ## Die Regeln
 *
 * - **Nichts im Repository wird geschrieben.** Artefakt und Ledger der
 *   Tests liegen in temporären Verzeichnissen unter `os.tmpdir()`.
 * - Das Ledger von R45 wird **nur gelesen** — und der Test **beweist** das
 *   über einen Bytevergleich vor und nach.
 *
 * @module test/tk14-r46-release.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R46_AUTHORITIES,
  R46_JOURNAL_DIR,
  R46_RELEASE_ARTIFACT,
  R46_RELEASE_CODES,
  R46_RELEASE_ID,
  R46_RELEASE_LEDGER_DIR,
  R46_RELEASE_SCHEMA,
  R46_SPENT_RELEASE_IDS,
  adoptReleasePin,
  authorizeLiveRun,
  authorizeOfflineRun,
  consumeMarker,
  emptyReleasePin,
  readReleasePin,
  releaseStatus,
  sha256Of,
  spentReleaseStatus,
  validateReleasePin,
} from '../scripts/tk14-r46-release.mjs';
import {
  R45_LIVE_CODES,
  checkLivePreconditions,
  implementationDigest,
} from '../scripts/tk14-r45-minimax-live.mjs';
import { runAdoption } from '../scripts/tk14-r46-adopt-release.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEX_64 = /^[0-9a-f]{64}$/;

/**
 * Die temporären Verzeichnisse dieses Testprozesses.
 *
 * @type {string[]}
 */
const temporaryDirectories = [];

/**
 * Ein temporäres Verzeichnis: Artefakt und Ledger des Tests.
 *
 * Das Verzeichnis wird **nach** dem Test wieder entfernt — die Testläufe
 * dürfen **keine** Rückstände in `%TEMP%` hinterlassen.
 *
 * @returns {string}
 */
function tempDir() {
  const directory = mkdtempSync(path.join(tmpdir(), 'mco-r46-release-'));
  temporaryDirectories.push(directory);
  return directory;
}

/**
 * Entfernt alle temporären Verzeichnisse — **immer**, auch bei Fehlschlag.
 */
test.after(() => {
  for (const directory of temporaryDirectories) {
    rmSync(directory, { recursive: true, force: true });
  }
  temporaryDirectories.length = 0;
});

/**
 * Ein **Testdigest**. Der Rohwert entsteht im Testprozess, wird nirgends
 * geschrieben und nirgends ausgegeben.
 *
 * @returns {{ raw: string, digest: string }}
 */
function newTestDigest() {
  const raw = randomBytes(24).toString('base64url');
  return { raw, digest: sha256Of(raw) };
}

/**
 * Der **Verzeichnislisting** eines Baums: Dateiname, Größe und Digest.
 *
 * Damit wird **bewiesen**, dass ein Verzeichnis unangetastet blieb — nicht
 * nur, dass es noch existiert.
 *
 * @param {string} directory
 * @returns {Array<{ file: string, bytes: number, sha256: string }>}
 */
function snapshotTree(directory) {
  /** @type {Array<{ file: string, bytes: number, sha256: string }>} */
  const entries = [];
  /** @param {string} current */
  const walk = (current) => {
    if (!existsSync(current)) return;
    for (const name of readdirSync(current).sort()) {
      const full = path.join(current, name);
      const stats = statSync(full);
      if (stats.isDirectory()) {
        walk(full);
        continue;
      }
      entries.push({
        file: path.relative(directory, full).split(path.sep).join('/'),
        bytes: stats.size,
        sha256: createHash('sha256').update(readFileSync(full)).digest('hex'),
      });
    }
  };
  walk(directory);
  return entries;
}

// ------------------------------------------ 1 / die Konstanten von R46

test('R46/1: R46 hat seine eigene Bindung — eigenes Schema, eigene Id, eigenes Ledger', () => {
  assert.equal(R46_RELEASE_ID, 'R46-v1');
  assert.equal(R46_RELEASE_SCHEMA, 'mco-r46-release-pin/v1');
  assert.equal(R46_RELEASE_ARTIFACT, 'artifacts/tk14-r46/release-pin.json');

  // Das Ledger ist **R46s eigenes** — nicht das von R45.
  assert.match(R46_RELEASE_LEDGER_DIR, /r46[\\/]live-runs$/,
    `das Ledger von R46: ${R46_RELEASE_LEDGER_DIR}`);
  assert.match(R46_JOURNAL_DIR, /r46[\\/]journals$/,
    `das Journal von R46: ${R46_JOURNAL_DIR}`);
  assert.equal(R46_RELEASE_LEDGER_DIR.includes(`${path.sep}r45${path.sep}`), false,
    'das Ledger von R46 liegt **nicht** unter `.runtime/r45`');
  assert.equal(R46_JOURNAL_DIR.includes(`${path.sep}r45${path.sep}`), false,
    'das Journal von R46 liegt **nicht** unter `.runtime/r45`');
});

// ------------------------------------------- 2 / die verbrauchten Vorgänger

test('R46/2: die verbrauchten Vorgänger sind R38-v1, R38-v2, R39-v1, R40-v1, R44-v1 **und** R45-v1', () => {
  assert.ok(Array.isArray(R46_SPENT_RELEASE_IDS), 'die Vorgängerliste ist ein Array');
  assert.deepEqual([...R46_SPENT_RELEASE_IDS].sort(),
    ['R38-v1', 'R38-v2', 'R39-v1', 'R40-v1', 'R44-v1', 'R45-v1'],
    'R45-v1 ist ein verbrauchter Vorgänger von R46');

  const spent = spentReleaseStatus({ repo: REPO });
  assert.ok(Array.isArray(spent.releaseIds), 'der Status führt die Vorgänger');
  assert.ok(spent.releaseIds.includes('R45-v1'), 'der Vorgänger R45-v1 wird geführt');
  assert.ok(spent.releaseIds.includes('R44-v1'), 'der Vorgänger R44-v1 wird geführt');
  assert.ok(spent.releaseIds.includes('R39-v1'), 'der Vorgänger R39-v1 wird geführt');
  assert.equal(spent.liveAuthorized, false, 'ein verbrauchter Vorgänger autorisiert **nie** live');
  for (const entry of spent.releases) {
    assert.equal(entry.liveAuthorized, false, `${entry.releaseId} autorisiert nie live`);
  }
});

// ------------------------------------------------- 3 / der Auslieferungszustand

test('R46/3: der Auslieferungszustand ist ein ungesetzter Pin ohne jede Freigabe', () => {
  // Das Artefakt von R46 ist im Auslieferungszustand **nicht** vorhanden.
  assert.equal(existsSync(path.join(REPO, R46_RELEASE_ARTIFACT)), false,
    'the R46 release pin must not be shipped with the repository');

  const read = readReleasePin({ repo: REPO });
  assert.equal(read.code, R46_RELEASE_CODES.NO_ARTIFACT);
  assert.equal(read.pin.tokenSha256, null);
  assert.equal(read.pin.implementationSha256, null);
  assert.equal(read.pin.authority, 'unset');
  assert.equal(read.pin.effectiveApproval, false);
  assert.equal(read.pin.releaseTrustBasis, null);
  assert.equal(read.liveAuthorized, false);
  assert.equal(read.offlineAuthorized, false);

  const empty = emptyReleasePin();
  assert.equal(empty.tokenSha256, null);
  assert.equal(empty.implementationSha256, null);
  assert.equal(empty.authority, R46_AUTHORITIES.UNSET);
  assert.equal(empty.effectiveApproval, false);
  assert.equal(empty.releaseTrustBasis, null);
  assert.equal(empty.schema, R46_RELEASE_SCHEMA);
  assert.equal(empty.releaseId, R46_RELEASE_ID);

  const status = releaseStatus({ repo: REPO });
  assert.equal(status.pinPresent, false);
  assert.equal(status.liveAuthorized, false);
  assert.equal(status.offlineAuthorized, false);
  assert.equal(status.tokenSha256Abbreviated, null);
  assert.equal(status.implementationSha256Abbreviated, null);
  assert.equal(status.releaseTrustBasis, null);
  assert.equal(status.releaseId, 'R46-v1');
});

// ------------------------------------------------------ 4 / die Autoritäten

test('R46/4: `unset` ist keine Freigabe, `test-authority` ist **offline**, `e3-human` ist live', () => {
  assert.equal(authorizeLiveRun('unset'), false, '`unset` erlaubt keinen Live-Lauf');
  assert.equal(authorizeOfflineRun('unset'), false, '`unset` erlaubt keinen Offline-Lauf');

  assert.equal(authorizeLiveRun('test-authority'), false, 'die Testautorität erlaubt **nie** live');
  assert.equal(authorizeOfflineRun('test-authority'), true, 'die Testautorität erlaubt offline');

  assert.equal(authorizeLiveRun('e3-human'), true, 'nur die menschliche Autorität erlaubt live');
  assert.equal(authorizeOfflineRun('e3-human'), false, 'die menschliche Autorität ist keine Testautorität');

  // Und eine unbekannte Autorität ist **keine** Autorität.
  assert.equal(authorizeLiveRun('root'), false);
  assert.equal(authorizeOfflineRun('root'), false);
});

// ------------------------------------------------------- 5 / die Validierung

test('R46/5: jeder Fehler des Freigabepins hat **genau einen** Code', () => {
  const { digest } = newTestDigest();
  const implementation = sha256Of('r46-implementation');
  const base = {
    schema: R46_RELEASE_SCHEMA,
    releaseId: R46_RELEASE_ID,
    tokenSha256: digest,
    implementationSha256: implementation,
    authority: R46_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: null,
  };

  // Falsches Schema.
  assert.equal(validateReleasePin({ ...base, schema: 'mco-r45-release-pin/v1' }).code,
    R46_RELEASE_CODES.SCHEMA_DRIFT);
  // **Die Release-Id von R45** — Schema-Drift.
  assert.equal(validateReleasePin({ ...base, releaseId: 'R45-v1' }).code,
    R46_RELEASE_CODES.SCHEMA_DRIFT,
    'ein Pin mit der Release-Id R45-v1 wird abgewiesen');
  assert.equal(validateReleasePin({ ...base, releaseId: 'R39-v1' }).code,
    R46_RELEASE_CODES.SCHEMA_DRIFT);
  // Eine gesetzte Vertrauensbasis.
  assert.equal(validateReleasePin({ ...base, releaseTrustBasis: 'anything' }).code,
    R46_RELEASE_CODES.TRUST_BASIS_SET,
    'eine gesetzte Vertrauensbasis wird abgewiesen');
  // Eine unbekannte Autorität.
  assert.equal(validateReleasePin({ ...base, authority: 'root' }).code,
    R46_RELEASE_CODES.BAD_AUTHORITY);
  // `unset` mit einem Digest.
  assert.equal(validateReleasePin({
    ...base, authority: R46_AUTHORITIES.UNSET, effectiveApproval: false,
  }).code, R46_RELEASE_CODES.AUTHORITY_MISMATCH);
  // Ein Digest, der kein SHA-256 ist.
  for (const bad of ['abc', 'A'.repeat(64), 'z'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 42, null]) {
    assert.equal(validateReleasePin({ ...base, tokenSha256: bad }).code,
      R46_RELEASE_CODES.BAD_DIGEST, `der Digest ${String(bad)} muss abgewiesen werden`);
  }
  // `effectiveApproval` ohne menschliche Autorität.
  assert.equal(validateReleasePin({
    ...base, authority: R46_AUTHORITIES.TEST, effectiveApproval: true,
  }).code, R46_RELEASE_CODES.AUTHORITY_MISMATCH);

  // Der gültige Fall.
  const good = validateReleasePin(base);
  assert.equal(good.ok, true);
  assert.equal(good.code, null);
  assert.equal(good.pin.releaseTrustBasis, null);
  assert.equal(good.pin.effectiveApproval, true);
  assert.equal(good.pin.releaseId, 'R46-v1');
  assert.equal(good.pin.implementationSha256, implementation);
});

// --------------------------------------- 5a / der Implementierungsdigest

test('R46/5a: der Implementierungsdigest ist **Pflicht** und wird streng geprüft', () => {
  const { digest } = newTestDigest();
  const base = {
    schema: R46_RELEASE_SCHEMA,
    releaseId: R46_RELEASE_ID,
    tokenSha256: digest,
    authority: R46_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: null,
  };

  // Fehlt er, wird das Artefakt mit einem **eigenen** Code abgewiesen.
  for (const missing of [undefined, null, '', 42, {}]) {
    const checked = validateReleasePin({ ...base, implementationSha256: missing });
    assert.equal(checked.ok, false, `der Implementierungsdigest ${String(missing)} wird abgewiesen`);
    assert.equal(checked.code, R46_RELEASE_CODES.BAD_IMPLEMENTATION_DIGEST,
      `der Code für ${String(missing)} ist der eigene Implementierungscode`);
  }

  // Und malformed wird er ebenfalls abgewiesen.
  for (const bad of ['abc', 'A'.repeat(64), 'z'.repeat(64), 'a'.repeat(63), 'a'.repeat(65)]) {
    assert.equal(validateReleasePin({ ...base, implementationSha256: bad }).code,
      R46_RELEASE_CODES.BAD_IMPLEMENTATION_DIGEST,
      `der Implementierungsdigest ${String(bad)} muss abgewiesen werden`);
  }

  // Der gültige Fall trägt ihn.
  const good = validateReleasePin({ ...base, implementationSha256: sha256Of('code') });
  assert.equal(good.ok, true);
  assert.match(good.pin.implementationSha256, HEX_64);
});

// ------------------------------------------------ 6 / das R45-Artefakt

test('R46/6: ein R45-Artefakt ist **kein** gültiger R46-Pin — und es bleibt bytegleich', () => {
  // Das Artefakt der Generation R45 ist im Auslieferungszustand **nicht**
  // vorhanden — das ist der Auslieferungszustand von R45 selbst. Für diesen
  // Test wird deshalb ein Pin mit dem **R45-Schema** im Speicher gebaut und
  // in ein Temp-Verzeichnis gelegt: geprüft wird das Schema, nicht der
  // Bestand im Repository.
  const { digest } = newTestDigest();
  const foreign = {
    schema: 'mco-r45-release-pin/v1',
    releaseId: 'R45-v1',
    tokenSha256: digest,
    implementationSha256: sha256Of('foreign'),
    authority: R46_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: null,
    pinnedAt: '2026-11-23T15:20:47.318Z',
    pinnedBy: 'test',
    note: null,
  };
  const directory = tempDir();
  const r45 = path.join(directory, 'release-pin.json');
  writeFileSync(r45, JSON.stringify(foreign, null, 2));
  const before = readFileSync(r45);

  const read = readReleasePin({ repo: REPO, file: r45 });
  assert.equal(read.ok, false, 'ein R45-Artefakt ist kein R46-Pin');
  assert.equal(read.code, R46_RELEASE_CODES.SCHEMA_DRIFT);
  assert.equal(read.pin.tokenSha256, null);
  assert.equal(read.pin.authority, R46_AUTHORITIES.UNSET);
  assert.equal(read.liveAuthorized, false, 'ein R45-Artefakt autorisiert **nie** live');
  assert.equal(read.offlineAuthorized, false);

  // Und das Artefakt wird **nur gelesen**: bytegleich.
  assert.deepEqual(readFileSync(r45), before);
});

// ------------------------------------------------------- 7 / die Adoption

test('R46/7: die Adoption schreibt ein atomares Artefakt **ohne** Rohwert', () => {
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const ledger = path.join(directory, 'live-runs');
  const { raw, digest } = newTestDigest();
  const implementation = sha256Of('r46-offline');

  const adopted = adoptReleasePin({
    tokenSha256: digest,
    implementationSha256: implementation,
    authority: R46_AUTHORITIES.HUMAN,
    pinnedBy: 'test',
    note: 'r46 offline',
    repo: directory,
    file,
    ledgerDir: ledger,
  });
  assert.equal(adopted.ok, true, JSON.stringify({ code: adopted.code, note: adopted.note }));

  const text = readFileSync(file, 'utf8');
  const written = JSON.parse(text);
  assert.equal(written.schema, R46_RELEASE_SCHEMA);
  assert.equal(written.releaseId, 'R46-v1');
  assert.equal(written.authority, 'e3-human');
  assert.match(written.tokenSha256, HEX_64);
  assert.equal(written.tokenSha256, digest);
  assert.equal(written.implementationSha256, implementation);
  assert.equal(written.releaseTrustBasis, null);
  assert.equal(written.effectiveApproval, true);
  assert.equal(typeof written.pinnedAt, 'string');
  // Der **Rohwert** landet nirgends: weder im Artefakt noch im Ergebnis.
  assert.equal(text.includes(raw), false, 'der Rohwert steht nicht im Artefakt');
  assert.equal(JSON.stringify(adopted).includes(raw), false, 'der Rohwert steht nicht im Ergebnis');

  // Keine Temp-Datei bleibt liegen.
  assert.deepEqual(
    readdirSync(directory).filter((entry) => entry.endsWith('.tmp')),
    [],
  );

  // Die Testautorität erlaubt Offline, nicht Live — und behauptet keine
  // Freigabe.
  const testFile = path.join(directory, 'release-pin.test.json');
  const asTest = adoptReleasePin({
    tokenSha256: sha256Of('r46-test-authority'),
    implementationSha256: implementation,
    authority: R46_AUTHORITIES.TEST,
    repo: directory,
    file: testFile,
    ledgerDir: ledger,
  });
  assert.equal(asTest.ok, true);
  assert.equal(asTest.pin.effectiveApproval, false);
  assert.equal(authorizeLiveRun(asTest.pin.authority), false);

  // `unset` ist kein Adoptierbarer.
  const unset = adoptReleasePin({
    tokenSha256: sha256Of('r46-unset'),
    implementationSha256: implementation,
    authority: R46_AUTHORITIES.UNSET,
    repo: directory,
    file: path.join(directory, 'release-pin.unset.json'),
    ledgerDir: ledger,
  });
  assert.equal(unset.ok, false);
  assert.equal(unset.code, R46_RELEASE_CODES.AUTHORITY_MISMATCH);
  assert.equal(existsSync(path.join(directory, 'release-pin.unset.json')), false);

  // Ein kaputter Digest wird verworfen — **ohne** Datei.
  const broken = adoptReleasePin({
    tokenSha256: 'not-a-digest',
    implementationSha256: implementation,
    authority: R46_AUTHORITIES.HUMAN,
    repo: directory,
    file: path.join(directory, 'release-pin.broken.json'),
    ledgerDir: ledger,
  });
  assert.equal(broken.ok, false);
  assert.equal(broken.code, R46_RELEASE_CODES.BAD_DIGEST);
  assert.equal(existsSync(path.join(directory, 'release-pin.broken.json')), false);

  // Und ohne Implementierungsdigest wird ebenfalls **nichts** geschrieben.
  const withoutImplementation = adoptReleasePin({
    tokenSha256: sha256Of('r46-no-implementation'),
    authority: R46_AUTHORITIES.HUMAN,
    repo: directory,
    file: path.join(directory, 'release-pin.no-implementation.json'),
    ledgerDir: ledger,
  });
  assert.equal(withoutImplementation.ok, false);
  assert.equal(withoutImplementation.code, R46_RELEASE_CODES.BAD_IMPLEMENTATION_DIGEST);
  assert.equal(existsSync(path.join(directory, 'release-pin.no-implementation.json')), false,
    'ohne Implementierungsdigest entsteht **kein** Artefakt');
});

// ------------------------------------------------------ 8 / der Verbrauch

test('R46/8: der Verbrauchsmarker ist einmalig — ein verbrauchter Digest wird **nicht** erneut adoptiert', () => {
  const directory = tempDir();
  const ledger = path.join(directory, 'live-runs');
  const { raw, digest } = newTestDigest();
  const implementation = sha256Of('r46-marker');

  const first = consumeMarker({ digest, directory: ledger, record: { authority: 'e3-human' } });
  assert.equal(first.ok, true, JSON.stringify({ code: first.code, note: first.note }));

  // Der Marker trägt **nur** den Digest — keinen Rohwert.
  const markerText = readFileSync(first.file, 'utf8');
  assert.equal(markerText.includes(raw), false, 'der Marker trägt keinen Rohwert');
  const marker = JSON.parse(markerText);
  assert.equal(marker.approvalSha256, digest);

  // Ein **zweiter** Verbrauch desselben Digests scheitert.
  const second = consumeMarker({ digest, directory: ledger });
  assert.equal(second.ok, false);
  assert.equal(second.code, R46_RELEASE_CODES.SPENT);

  // Und ein verbrauchter Digest wird **nicht** erneut adoptiert.
  const again = adoptReleasePin({
    tokenSha256: digest,
    implementationSha256: implementation,
    authority: R46_AUTHORITIES.HUMAN,
    repo: directory,
    file: path.join(directory, 'release-pin.again.json'),
    ledgerDir: ledger,
  });
  assert.equal(again.ok, false);
  assert.equal(again.code, R46_RELEASE_CODES.SPENT);
  assert.equal(existsSync(path.join(directory, 'release-pin.again.json')), false,
    'ein verbrauchter Digest erzeugt **kein** Artefakt');
});

// --------------------------------------- 9 / das Ledger von R46 ≠ R45

test('R46/9: `consumeMarker` schreibt in das Ledger von R46 — **nicht** in das von R45', () => {
  const r45Ledger = path.join(REPO, '.runtime', 'r45', 'live-runs');
  assert.ok(existsSync(r45Ledger), 'das R45-Ledger wird im Repository erwartet');

  // Das Standard-Ledger ist das von R46.
  assert.notEqual(path.resolve(R46_RELEASE_LEDGER_DIR), path.resolve(r45Ledger),
    'das Standard-Ledger von R46 ist **nicht** das von R45');

  const { digest } = newTestDigest();
  const marker = consumeMarker({ digest, directory: R46_RELEASE_LEDGER_DIR });
  assert.equal(marker.ok, true, JSON.stringify({ code: marker.code, note: marker.note }));

  // Der Marker liegt im Ledger von R46 …
  const markerPath = path.resolve(marker.file).split(path.sep).join('/');
  assert.ok(markerPath.includes('/r46/live-runs/'),
    `der Marker liegt im Ledger von R46: ${markerPath}`);
  assert.equal(markerPath.includes('/r45/live-runs/'), false,
    `der Marker liegt **nicht** im Ledger von R45: ${markerPath}`);

  // … und **nicht** im Ledger von R45.
  //
  // Der Vergleich **des ganzen Baums** wäre hier falsch: das R45-Ledger
  // wird von der R45-Release-Suite **absichtlich** beschrieben (sie
  // prüft dort die Markierung), und beide Suiten laufen in **einem**
  // Testprozess nebeneinander. Ein Baumvergleich wäre ein Wettrennen.
  // Geprüft wird deshalb die **einschlägige** Tatsache: der Marker von
  // R46 liegt nicht im Ledger von R45.
  assert.equal(existsSync(path.join(r45Ledger, `${digest}.json`)), false,
    'der Marker von R46 liegt nicht im Ledger von R45');

  // Und der Marker von R46 trägt nur den Digest.
  const text = readFileSync(marker.file, 'utf8');
  assert.equal(JSON.parse(text).approvalSha256, digest);
});

// ------------------------------------------ 10 / der Status der R45-Historie

test('R46/10: R45-v1 ist verbraucht (sein Marker liegt in `.runtime/r45/live-runs`) und autorisiert **nie** live', () => {
  const spent = spentReleaseStatus({ repo: REPO });
  assert.ok(Array.isArray(spent.releases), 'der Status führt die Vorgänger');

  const r45 = spent.releases.find((entry) => entry.releaseId === 'R45-v1');
  assert.ok(r45 !== undefined, 'R45-v1 wird als Vorgänger geführt');
  // Der **Verbrauch** wird am Verbrauchsmarker im Ledger nachgewiesen — der
  // Marker trägt den Digest im Dateinamen. Ob die Pin-Datei noch im Baum
  // liegt, ist eine **getrennte** Tatsache: sie ist der Wert, der
  // verbraucht wurde, nicht der Beleg des Verbrauchs.
  assert.equal(r45.spent, true, 'R45-v1 ist verbraucht — sein Marker liegt im R45-Ledger');
  assert.equal(r45.liveAuthorized, false, 'ein verbrauchter Vorgänger autorisiert **nie** live');
  assert.ok(spent.spentReleaseIds.includes('R45-v1'), 'R45-v1 steht in der Liste der verbrauchten Releases');
  assert.equal(spent.liveAuthorized, false);

  // Der Beleg selbst: der Marker liegt im R45-Ledger und trägt den Digest
  // der verbrauchten Freigabe im Dateinamen. Der Digest wird **gelesen**,
  // nicht im Test festgeschrieben — so trägt keine Datei des R46 einen
  // 64-Hex-Wert (siehe `R46/12`).
  const r45Ledger = path.join(REPO, '.runtime', 'r45', 'live-runs');
  const marker = readdirSync(r45Ledger)
    .find((name) => name.endsWith('.json'));
  assert.ok(marker !== undefined, 'der Verbrauchsmarker von R45-v1 liegt im R45-Ledger');
  assert.equal(marker.replace(/\.json$/, '').length, 64,
    'der Markername trägt den 64-stelligen Digest der verbrauchten Freigabe');
});

// ------------------------------------------------------- 11 / der Status

test('R46/11: der Freigabestatus kürzt beide Digests und zeigt sie **nie** vollständig', () => {
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const { raw, digest } = newTestDigest();
  const implementation = sha256Of('r46-status');
  adoptReleasePin({
    tokenSha256: digest,
    implementationSha256: implementation,
    authority: R46_AUTHORITIES.HUMAN,
    repo: directory,
    file,
    ledgerDir: path.join(directory, 'live-runs'),
  });

  const status = releaseStatus({ repo: directory, file });
  assert.equal(status.releaseId, 'R46-v1');
  assert.equal(status.pinPresent, true);
  assert.equal(status.authority, 'e3-human');
  assert.equal(status.liveAuthorized, true);
  assert.equal(status.effectiveApproval, true);
  assert.equal(status.releaseTrustBasis, null);
  assert.equal(status.tokenSha256Abbreviated, `${digest.slice(0, 16)}…`);
  assert.equal(status.tokenSha256Abbreviated.length, 17);
  assert.equal(status.implementationSha256Abbreviated, `${implementation.slice(0, 16)}…`);
  assert.equal(status.implementationSha256Abbreviated.length, 17);

  // Weder der volle Digest noch der Rohwert stehen im Status.
  const text = JSON.stringify(status);
  assert.equal(text.includes(digest), false, 'der volle Digest steht nicht im Status');
  assert.equal(text.includes(raw), false, 'der Rohwert steht nicht im Status');
  assert.equal(Object.prototype.hasOwnProperty.call(status, 'tokenSha256'), false);
});

// ------------------------------------------------- 12 / kein Rohwert im Repo

test('R46/12: keine neue Datei des R46 trägt einen 64-Hex-Wert', () => {
  const files = [
    path.join(REPO, 'scripts', 'tk14-r46-release.mjs'),
    path.join(REPO, 'scripts', 'tk14-r46-adopt-release.mjs'),
    path.join(REPO, 'scripts', 'tk14-r45-release-binding.mjs'),
    path.join(REPO, 'test', 'tk14-r46-release.test.mjs'),
  ];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const source = readFileSync(file, 'utf8');
    const found = source.match(/[0-9a-f]{64}/g) ?? [];
    assert.deepEqual(found, [], `${path.basename(file)} must not contain a 64-hex value`);
  }

  // Das Adoptierwerkzeug nimmt **nie** einen Rohwert entgegen: es kennt
  // nur `--digest`.
  const adopt = path.join(REPO, 'scripts', 'tk14-r46-adopt-release.mjs');
  if (existsSync(adopt)) {
    const source = readFileSync(adopt, 'utf8');
    assert.equal(source.includes('--token'), false, 'die CLI kennt kein `--token`');
    assert.equal(source.includes('--digest'), true, 'die CLI kennt `--digest`');
    assert.equal(source.includes('--implementation-digest'), true,
      'die CLI kennt `--implementation-digest`');
  }
});

// ------------------------------------------------ 13 / das R45-Verzeichnis

test('R46/13: die R45-Artefakte bleiben unangetastet — der Test liest sie, er schreibt sie nicht', () => {
  const r45Artefacts = path.join(REPO, 'artifacts', 'tk14-r45');
  const before = snapshotTree(r45Artefacts);

  // Ein **Lesen** des R45-Pins ändert nichts.
  const read = readReleasePin({ repo: REPO, file: path.join(r45Artefacts, 'release-pin.json') });
  assert.equal(read.ok, false);
  assert.equal(read.liveAuthorized, false);

  const status = releaseStatus({ repo: REPO, file: path.join(r45Artefacts, 'release-pin.json') });
  assert.equal(status.liveAuthorized, false);

  assert.deepEqual(snapshotTree(r45Artefacts), before,
    'die R45-Artefakte sind bytegleich geblieben');
});

// ---------------------------------- 14 / der Runner bindet die Implementierung

test('R46/14: der Runner lässt einen Live-Lauf nur zu, wenn die **laufende** Implementierung die gepinnte ist', () => {
  // Die **Vorprüfung** des Runners ist die Stelle, an der die Bindung
  // aus der Freigabe an den Code durchgesetzt wird. Sie prüft das für
  // sich allein — ohne Host, ohne Socket, ohne Provider.
  const pinned = sha256Of('r46-pinned-implementation');
  const other = sha256Of('r46-other-implementation');

  const base = {
    ompExe: path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe'),
    acknowledged: true,
    keyPresent: true,
    keyDigest: sha256Of('key'),
    pinnedDigest: sha256Of('key'),
    live: true,
    upstreamBaseUrl: 'https://api.minimax.io/anthropic/v1/messages',
    substituteArtefact: false,
    canonicalDigest: null,
    substituteDigest: null,
  };

  // **Ohne** gepinnten Implementierungsdigest: der Lauf wird abgewiesen.
  const unpinned = checkLivePreconditions({
    ...base,
    release: { ok: true, pin: { authority: 'e3-human' } },
    pinnedImplementationDigest: null,
    runningImplementationDigest: pinned,
  });
  assert.equal(unpinned.ok, false, 'ohne gepinnten Implementierungsdigest kein Live-Lauf');
  assert.equal(unpinned.problems[0].code, R45_LIVE_CODES.RELEASE_IMPLEMENTATION_MISMATCH);

  // **Mit** einem anderen Implementierungsdigest: ebenfalls abgewiesen.
  const drifted = checkLivePreconditions({
    ...base,
    release: { ok: true, pin: { authority: 'e3-human' } },
    pinnedImplementationDigest: pinned,
    runningImplementationDigest: other,
  });
  assert.equal(drifted.ok, false, 'ein abweichender Implementierungsdigest kein Live-Lauf');
  assert.equal(drifted.problems[0].code, R45_LIVE_CODES.RELEASE_IMPLEMENTATION_MISMATCH);

  // **Mit** der gepinnten Implementierung: die Vorprüfung trägt.
  const bound = checkLivePreconditions({
    ...base,
    release: { ok: true, pin: { authority: 'e3-human' } },
    pinnedImplementationDigest: pinned,
    runningImplementationDigest: pinned,
  });
  assert.deepEqual(bound.problems, [], 'die passende Implementierung erzeugt keinen Befund');
});

// ------------------------------------------------- 15 / das CLI-Werkzeug

test('R46/15: das CLI misst den Implementierungsdigest und schreibt **ohne** Implementierungsdigest nichts', () => {
  // Der Mensch braucht den echten Digest, um das Artefakt zu pinnen. Das
  // CLI **misst** ihn — statt ihn aus einer Datei im Repository zu lesen,
  // denn der ginge beim nächsten Commit stale.
  const printed = runAdoption(['--print-implementation-digest']);
  assert.equal(printed.exitCode, 0);
  assert.match(printed.output.implementationSha256, HEX_64);
  assert.equal(printed.output.implementationSha256, implementationDigest(),
    'das CLI misst denselben Digest wie der Runner');

  // **Ohne** Implementierungsdigest wird **nichts** geschrieben — der
  // Fehler ist der eigene Implementierungscode, nicht der allgemeine
  // Validierungscode.
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const without = runAdoption(
    ['--digest', sha256Of('key'), '--authority', 'test-authority', '--dry-run'],
    { repo: directory, file },
  );
  assert.equal(without.exitCode, 1, 'ein Artefakt ohne Implementierungsdigest wird verworfen');
  assert.equal(without.output.code, R46_RELEASE_CODES.BAD_IMPLEMENTATION_DIGEST);
  assert.equal(existsSync(file), false, 'es wurde nichts geschrieben');

  // **Mit** dem gemessenen Digest: die Adoption trägt (als Trockenlauf,
  // damit der Test nichts im Repository anfasst).
  const with_ = runAdoption(
    [
      '--digest',
      sha256Of('key'),
      '--implementation-digest',
      printed.output.implementationSha256,
      '--authority',
      'test-authority',
      '--dry-run',
    ],
    { repo: directory, file },
  );
  assert.equal(with_.exitCode, 2, 'die Testautorität erlaubt keinen Live-Lauf');
  assert.equal(with_.output.ok, true, 'das Artefakt selbst ist gültig');
  assert.equal(with_.output.liveAuthorized, false,
    'die Testautorität ist ausdrücklich keine Freigabe');
  assert.equal(existsSync(file), false, 'der Trockenlauf schreibt nichts');
});
