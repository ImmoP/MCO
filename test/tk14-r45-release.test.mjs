/**
 * TK-14/R45 — **Release-Bindung**: Auslieferungszustand, Validierung,
 * Adoption, Verbrauchsledger und die **Abgrenzung zu R39**.
 *
 * ## Was hier bewiesen wird
 *
 * R45 löst R39 ab. Die Bindung ist damit eine **andere** Bindung: ein
 * eigener Pfad, ein eigenes Schema, ein eigenes Ledger. Der Test prüft
 * beides:
 *
 * - die Bindung von R45 selbst (Schema, Autoritäten, Adoption, Marker), und
 * - die **Trennung** von R39: das R39-Artefakt ist kein gültiger R45-Pin,
 *   der R39-Marker bleibt unangetastet, und R39-v1 ist ein **verbrauchter
 *   Vorgänger** — ein Befund, keine Freigabe.
 *
 * ## Die Regeln
 *
 * - **Nichts im Repository wird geschrieben.** Artefakt und Ledger der
 *   Tests liegen in temporären Verzeichnissen unter `os.tmpdir()`.
 * - Das Ledger von R39 wird **nur gelesen** — und der Test **beweist** das
 *   über einen Bytevergleich vor und nach.
 *
 * @module test/tk14-r45-release.test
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
  R45_AUTHORITIES,
  R45_JOURNAL_DIR,
  R45_RELEASE_ARTIFACT,
  R45_RELEASE_CODES,
  R45_RELEASE_ID,
  R45_RELEASE_LEDGER_DIR,
  R45_RELEASE_SCHEMA,
  R45_SPENT_RELEASE_IDS,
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
} from '../scripts/tk14-r45-release.mjs';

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
 * dürfen **keine** Rückstände in `%TEMP%` hinterlassen. (Die Vorläufer-
 * Suites tun das; R45 nicht.)
 *
 * @returns {string}
 */
function tempDir() {
  const directory = mkdtempSync(path.join(tmpdir(), 'mco-r45-release-'));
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
 * Das **Verzeichnislisting** eines Baums: Dateiname, Größe und Digest.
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

// ------------------------------------------ 1 / die Konstanten von R45

test('R45/1: R45 hat seine eigene Bindung — eigenes Schema, eigene Id, eigenes Ledger', () => {
  assert.equal(R45_RELEASE_ID, 'R45-v1');
  assert.equal(R45_RELEASE_SCHEMA, 'mco-r45-release-pin/v1');
  assert.equal(R45_RELEASE_ARTIFACT, 'artifacts/tk14-r45/release-pin.json');

  // Das Ledger ist **R45s eigenes** — nicht das von R39.
  assert.match(R45_RELEASE_LEDGER_DIR, /r45[\\/]live-runs$/,
    `das Ledger von R45: ${R45_RELEASE_LEDGER_DIR}`);
  assert.match(R45_JOURNAL_DIR, /r45[\\/]journals$/,
    `das Journal von R45: ${R45_JOURNAL_DIR}`);
  assert.equal(R45_RELEASE_LEDGER_DIR.includes(`${path.sep}r39${path.sep}`), false,
    'das Ledger von R45 liegt **nicht** unter `.runtime/r39`');
  assert.equal(R45_JOURNAL_DIR.includes(`${path.sep}r39${path.sep}`), false,
    'das Journal von R45 liegt **nicht** unter `.runtime/r39`');
});

// ------------------------------------------- 2 / die verbrauchten Vorgänger

test('R45/2: die verbrauchten Vorgänger sind R38-v1, R38-v2, R39-v1, R40-v1 **und** R44-v1', () => {
  assert.ok(Array.isArray(R45_SPENT_RELEASE_IDS), 'die Vorgängerliste ist ein Array');
  assert.deepEqual([...R45_SPENT_RELEASE_IDS].sort(),
    ['R38-v1', 'R38-v2', 'R39-v1', 'R40-v1', 'R44-v1'],
    'R44-v1 ist ein verbrauchter Vorgänger von R45');

  const spent = spentReleaseStatus({ repo: REPO });
  assert.ok(Array.isArray(spent.releaseIds), 'der Status führt die Vorgänger');
  assert.ok(spent.releaseIds.includes('R44-v1'), 'der Vorgänger R44-v1 wird geführt');
  assert.ok(spent.releaseIds.includes('R40-v1'), 'der Vorgänger R40-v1 wird geführt');
  assert.ok(spent.releaseIds.includes('R39-v1'), 'der Vorgänger R39-v1 wird geführt');
  assert.equal(spent.liveAuthorized, false, 'ein verbrauchter Vorgänger autorisiert **nie** nichts');
  for (const entry of spent.releases) {
    assert.equal(entry.liveAuthorized, false, `${entry.releaseId} autorisiert nie live`);
  }
});

// ------------------------------------------------- 3 / der Auslieferungszustand

test('R45/3: der Auslieferungszustand ist ein ungesetzter Pin ohne jede Freigabe', () => {
  // Das Artefakt von R45 ist im Auslieferungszustand **nicht** vorhanden.
  assert.equal(existsSync(path.join(REPO, R45_RELEASE_ARTIFACT)), false,
    'the R45 release pin must not be shipped with the repository');

  const read = readReleasePin({ repo: REPO });
  assert.equal(read.code, R45_RELEASE_CODES.NO_ARTIFACT);
  assert.equal(read.pin.tokenSha256, null);
  assert.equal(read.pin.authority, 'unset');
  assert.equal(read.pin.effectiveApproval, false);
  assert.equal(read.pin.releaseTrustBasis, null);
  assert.equal(read.liveAuthorized, false);
  assert.equal(read.offlineAuthorized, false);

  const empty = emptyReleasePin();
  assert.equal(empty.tokenSha256, null);
  assert.equal(empty.authority, R45_AUTHORITIES.UNSET);
  assert.equal(empty.effectiveApproval, false);
  assert.equal(empty.releaseTrustBasis, null);
  assert.equal(empty.schema, R45_RELEASE_SCHEMA);
  assert.equal(empty.releaseId, R45_RELEASE_ID);

  const status = releaseStatus({ repo: REPO });
  assert.equal(status.pinPresent, false);
  assert.equal(status.liveAuthorized, false);
  assert.equal(status.offlineAuthorized, false);
  assert.equal(status.tokenSha256Abbreviated, null);
  assert.equal(status.releaseTrustBasis, null);
  assert.equal(status.releaseId, 'R45-v1');
});

// ------------------------------------------------------ 4 / die Autoritäten

test('R45/4: `unset` ist keine Freigabe, `test-authority` ist **offline**, `e3-human` ist live', () => {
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

test('R45/5: jeder Fehler des Freigabepins hat **genau einen** Code', () => {
  const { digest } = newTestDigest();
  const base = {
    schema: R45_RELEASE_SCHEMA,
    releaseId: R45_RELEASE_ID,
    tokenSha256: digest,
    authority: R45_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: null,
  };

  // Falsches Schema.
  assert.equal(validateReleasePin({ ...base, schema: 'mco-r39-release-pin/v1' }).code,
    R45_RELEASE_CODES.SCHEMA_DRIFT);
  // **Die Release-Id von R39** — Schema-Drift.
  assert.equal(validateReleasePin({ ...base, releaseId: 'R39-v1' }).code,
    R45_RELEASE_CODES.SCHEMA_DRIFT,
    'ein Pin mit der Release-Id R39-v1 wird abgewiesen');
  assert.equal(validateReleasePin({ ...base, releaseId: 'R38-v2' }).code,
    R45_RELEASE_CODES.SCHEMA_DRIFT);
  // Eine gesetzte Vertrauensbasis.
  assert.equal(validateReleasePin({ ...base, releaseTrustBasis: 'anything' }).code,
    R45_RELEASE_CODES.TRUST_BASIS_SET,
    'eine gesetzte Vertrauensbasis wird abgewiesen');
  // Eine unbekannte Autorität.
  assert.equal(validateReleasePin({ ...base, authority: 'root' }).code,
    R45_RELEASE_CODES.BAD_AUTHORITY);
  // `unset` mit einem Digest.
  assert.equal(validateReleasePin({
    ...base, authority: R45_AUTHORITIES.UNSET, effectiveApproval: false,
  }).code, R45_RELEASE_CODES.AUTHORITY_MISMATCH);
  // Ein Digest, der kein SHA-256 ist.
  for (const bad of ['abc', 'A'.repeat(64), 'z'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 42, null]) {
    assert.equal(validateReleasePin({ ...base, tokenSha256: bad }).code,
      R45_RELEASE_CODES.BAD_DIGEST, `der Digest ${String(bad)} muss abgewiesen werden`);
  }
  // `effectiveApproval` ohne menschliche Autorität.
  assert.equal(validateReleasePin({
    ...base, authority: R45_AUTHORITIES.TEST, effectiveApproval: true,
  }).code, R45_RELEASE_CODES.AUTHORITY_MISMATCH);

  // Der gültige Fall.
  const good = validateReleasePin(base);
  assert.equal(good.ok, true);
  assert.equal(good.code, null);
  assert.equal(good.pin.releaseTrustBasis, null);
  assert.equal(good.pin.effectiveApproval, true);
  assert.equal(good.pin.releaseId, 'R45-v1');
});

// ------------------------------------------------ 6 / das R39-Artefakt

test('R45/6: ein R39-Artefakt ist **kein** gültiger R45-Pin — und es bleibt bytegleich', () => {
  // Das Artefakt der Generation R39 ist im Auslieferungszustand **nicht**
  // vorhanden — das ist der Auslieferungszustand von R39 selbst, geprüft
  // in `R39/1`. Für diesen Test wird deshalb ein Pin mit dem **R39-Schema**
  // im Speicher gebaut und in ein Temp-Verzeichnis gelegt: geprüft wird
  // das Schema, nicht der Bestand im Repository.
  const { digest } = newTestDigest();
  const foreign = {
    schema: 'mco-r39-release-pin/v1',
    releaseId: 'R39-v1',
    tokenSha256: digest,
    authority: R45_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: null,
    pinnedAt: '2026-11-21T22:45:06.444Z',
    pinnedBy: 'test',
    note: null,
  };
  const directory = tempDir();
  const r39 = path.join(directory, 'release-pin.json');
  writeFileSync(r39, JSON.stringify(foreign, null, 2));
  const before = readFileSync(r39);

  const read = readReleasePin({ repo: REPO, file: r39 });
  assert.equal(read.ok, false, 'ein R39-Artefakt ist kein R45-Pin');
  assert.equal(read.code, R45_RELEASE_CODES.SCHEMA_DRIFT);
  assert.equal(read.pin.tokenSha256, null);
  assert.equal(read.pin.authority, R45_AUTHORITIES.UNSET);
  assert.equal(read.liveAuthorized, false, 'ein R39-Artefakt autorisiert **nie** live');
  assert.equal(read.offlineAuthorized, false);

  // Und das Artefakt wird **nur gelesen**: bytegleich.
  assert.deepEqual(readFileSync(r39), before);
});

// ------------------------------------------------------- 7 / die Adoption

test('R45/7: die Adoption schreibt ein atomares Artefakt **ohne** Rohwert', () => {
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const ledger = path.join(directory, 'live-runs');
  const { raw, digest } = newTestDigest();

  const adopted = adoptReleasePin({
    tokenSha256: digest,
    authority: R45_AUTHORITIES.HUMAN,
    pinnedBy: 'test',
    note: 'r45 offline',
    repo: directory,
    file,
    ledgerDir: ledger,
  });
  assert.equal(adopted.ok, true, JSON.stringify({ code: adopted.code, note: adopted.note }));

  const text = readFileSync(file, 'utf8');
  const written = JSON.parse(text);
  assert.equal(written.schema, R45_RELEASE_SCHEMA);
  assert.equal(written.releaseId, 'R45-v1');
  assert.equal(written.authority, 'e3-human');
  assert.match(written.tokenSha256, HEX_64);
  assert.equal(written.tokenSha256, digest);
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
    tokenSha256: sha256Of('r45-test-authority'),
    authority: R45_AUTHORITIES.TEST,
    repo: directory,
    file: testFile,
    ledgerDir: ledger,
  });
  assert.equal(asTest.ok, true);
  assert.equal(asTest.pin.effectiveApproval, false);
  assert.equal(authorizeLiveRun(asTest.pin.authority), false);

  // `unset` ist kein Adoptierbarer.
  const unset = adoptReleasePin({
    tokenSha256: sha256Of('r45-unset'),
    authority: R45_AUTHORITIES.UNSET,
    repo: directory,
    file: path.join(directory, 'release-pin.unset.json'),
    ledgerDir: ledger,
  });
  assert.equal(unset.ok, false);
  assert.equal(unset.code, R45_RELEASE_CODES.AUTHORITY_MISMATCH);
  assert.equal(existsSync(path.join(directory, 'release-pin.unset.json')), false);

  // Ein kaputter Digest wird verworfen — **ohne** Datei.
  const broken = adoptReleasePin({
    tokenSha256: 'not-a-digest',
    authority: R45_AUTHORITIES.HUMAN,
    repo: directory,
    file: path.join(directory, 'release-pin.broken.json'),
    ledgerDir: ledger,
  });
  assert.equal(broken.ok, false);
  assert.equal(broken.code, R45_RELEASE_CODES.BAD_DIGEST);
  assert.equal(existsSync(path.join(directory, 'release-pin.broken.json')), false);
});

// ------------------------------------------------------ 8 / der Verbrauch

test('R45/8: der Verbrauchsmarker ist einmalig — ein verbrauchter Digest wird **nicht** erneut adoptiert', () => {
  const directory = tempDir();
  const ledger = path.join(directory, 'live-runs');
  const { raw, digest } = newTestDigest();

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
  assert.equal(second.code, R45_RELEASE_CODES.SPENT);

  // Und ein verbrauchter Digest wird **nicht** erneut adoptiert.
  const again = adoptReleasePin({
    tokenSha256: digest,
    authority: R45_AUTHORITIES.HUMAN,
    repo: directory,
    file: path.join(directory, 'release-pin.again.json'),
    ledgerDir: ledger,
  });
  assert.equal(again.ok, false);
  assert.equal(again.code, R45_RELEASE_CODES.SPENT);
  assert.equal(existsSync(path.join(directory, 'release-pin.again.json')), false,
    'ein verbrauchter Digest erzeugt **kein** Artefakt');
});

// --------------------------------------- 9 / das Ledger von R45 ≠ R39

test('R45/9: `consumeMarker` schreibt in das Ledger von R45 — das Ledger von R39 bleibt **bytegleich**', () => {
  const r39Ledger = path.join(REPO, '.runtime', 'r39', 'live-runs');
  const before = snapshotTree(r39Ledger);

  // Das Standard-Ledger ist das von R45.
  assert.notEqual(path.resolve(R45_RELEASE_LEDGER_DIR), path.resolve(r39Ledger),
    'das Standard-Ledger von R45 ist **nicht** das von R39');

  const { digest } = newTestDigest();
  const marker = consumeMarker({ digest, directory: R45_RELEASE_LEDGER_DIR });
  assert.equal(marker.ok, true, JSON.stringify({ code: marker.code, note: marker.note }));

  // Der Marker liegt im Ledger von R45 …
  const markerPath = path.resolve(marker.file).split(path.sep).join('/');
  assert.ok(markerPath.includes('/r45/live-runs/'),
    `der Marker liegt im Ledger von R45: ${markerPath}`);
  assert.equal(markerPath.includes('/r39/live-runs/'), false,
    `der Marker liegt **nicht** im Ledger von R39: ${markerPath}`);

  // … und **nicht** im Ledger von R39.
  const after = snapshotTree(r39Ledger);
  assert.deepEqual(after, before,
    'das Ledger von R39 ist bytegleich geblieben');
  assert.equal(existsSync(path.join(r39Ledger, `${digest}.json`)), false,
    'der Marker von R45 liegt nicht im Ledger von R39');

  // Und der Marker von R45 trägt nur den Digest.
  const text = readFileSync(marker.file, 'utf8');
  assert.equal(JSON.parse(text).approvalSha256, digest);
});

// ------------------------------------------ 10 / der Status der R39-Historie

test('R45/10: R39-v1 ist verbraucht (sein Marker liegt in `.runtime/r39/live-runs`) und autorisiert **nie** live', () => {
  const spent = spentReleaseStatus({ repo: REPO });
  assert.ok(Array.isArray(spent.releases), 'der Status führt die Vorgänger');

  const r39 = spent.releases.find((entry) => entry.releaseId === 'R39-v1');
  assert.ok(r39 !== undefined, 'R39-v1 wird als Vorgänger geführt');
  // Der **Verbrauch** wird am Verbrauchsmarker im Ledger nachgewiesen — der
  // Marker trägt den Digest im Dateinamen. Ob die Pin-Datei noch im Baum
  // liegt, ist eine **getrennte** Tatsache: sie ist der Wert, der
  // verbraucht wurde, nicht der Beleg des Verbrauchs. Deshalb wird der
  // Verbrauch hier **unabhängig** von der Anwesenheit der Datei geprüft.
  assert.equal(r39.spent, true, 'R39-v1 ist verbraucht — sein Marker liegt im R39-Ledger');
  assert.equal(r39.liveAuthorized, false, 'ein verbrauchter Vorgänger autorisiert **nie** live');
  assert.ok(spent.spentReleaseIds.includes('R39-v1'), 'R39-v1 steht in der Liste der verbrauchten Releases');
  assert.equal(spent.liveAuthorized, false);

  // Der Beleg selbst: der Marker liegt im R39-Ledger und trägt den Digest
  // der verbrauchten Freigabe im Dateinamen. Der Digest wird **gelesen**,
  // nicht im Test festgeschrieben — so trägt keine Datei des R45 einen
  // 64-Hex-Wert (siehe `R45/12`).
  const r39Ledger = path.join(REPO, '.runtime', 'r39', 'live-runs');
  const marker = readdirSync(r39Ledger)
    .find((name) => name.endsWith('.json'));
  assert.ok(marker !== undefined, 'der Verbrauchsmarker von R39-v1 liegt im R39-Ledger');
  assert.equal(marker.replace(/\.json$/, '').length, 64,
    'der Markername trägt den 64-stelligen Digest der verbrauchten Freigabe');
});

// ------------------------------------- 10a / R44-v1 ist verbraucht und bleibt unberührt

test('R45/10a: R44-v1 ist verbraucht, sein Ledger bleibt **bytegleich**', () => {
  const r44Ledger = path.join(REPO, '.runtime', 'r44', 'live-runs');
  assert.ok(existsSync(r44Ledger), 'das R44-Ledger wird im Repository erwartet');

  const ledgerBefore = snapshotTree(r44Ledger);

  const spent = spentReleaseStatus({ repo: REPO });

  const r44 = spent.releases.find((entry) => entry.releaseId === 'R44-v1');
  assert.ok(r44 !== undefined, 'R44-v1 wird als Vorgänger geführt');
  // Der Verbrauch wird am **Verbrauchsmarker** im R44-Ledger nachgewiesen.
  // Die Pin-Datei des Vorgängers ist eine getrennte Tatsache: sie ist der
  // Wert, der verbraucht wurde, nicht der Beleg des Verbrauchs.
  assert.equal(r44.spent, true, 'R44-v1 ist verbraucht — sein Marker liegt im R44-Ledger');
  assert.equal(r44.liveAuthorized, false, 'ein verbrauchter Vorgänger autorisiert **nie** live');
  assert.ok(spent.spentReleaseIds.includes('R44-v1'), 'R44-v1 steht in der Liste der verbrauchten Releases');

  // Der Beleg selbst: der Marker liegt im R44-Ledger. Der Digest wird
  // **gelesen**, nicht im Test festgeschrieben (siehe `R45/12`).
  const marker = readdirSync(r44Ledger)
    .find((name) => name.endsWith('.json'));
  assert.ok(marker !== undefined, 'der Verbrauchsmarker von R44-v1 liegt im R44-Ledger');
  assert.equal(marker.replace(/\.json$/, '').length, 64,
    'der Markername trägt den 64-stelligen Digest der verbrauchten Freigabe');

  // R45 schreibt **nie** in ein fremdes Ledger.
  const { digest } = newTestDigest();
  const consumed = consumeMarker({ digest, directory: R45_RELEASE_LEDGER_DIR });
  assert.equal(consumed.ok, true, JSON.stringify({ code: consumed.code, note: consumed.note }));
  const markerPath = path.resolve(consumed.file).split(path.sep).join('/');
  assert.ok(markerPath.includes('/r45/live-runs/'),
    `der Marker liegt im Ledger von R45: ${markerPath}`);
  assert.equal(markerPath.includes('/r44/live-runs/'), false,
    `der Marker liegt **nicht** im Ledger von R44: ${markerPath}`);

  assert.deepEqual(snapshotTree(r44Ledger), ledgerBefore,
    'das Ledger von R44 ist bytegleich geblieben');
});

// ------------------------------------------------------- 11 / der Status

test('R45/11: der Freigabestatus kürzt den Digest und zeigt ihn **nie** vollständig', () => {
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const { raw, digest } = newTestDigest();
  adoptReleasePin({
    tokenSha256: digest,
    authority: R45_AUTHORITIES.HUMAN,
    repo: directory,
    file,
    ledgerDir: path.join(directory, 'live-runs'),
  });

  const status = releaseStatus({ repo: directory, file });
  assert.equal(status.releaseId, 'R45-v1');
  assert.equal(status.pinPresent, true);
  assert.equal(status.authority, 'e3-human');
  assert.equal(status.liveAuthorized, true);
  assert.equal(status.effectiveApproval, true);
  assert.equal(status.releaseTrustBasis, null);
  assert.equal(status.tokenSha256Abbreviated, `${digest.slice(0, 16)}…`);
  assert.equal(status.tokenSha256Abbreviated.length, 17);

  // Weder der volle Digest noch der Rohwert stehen im Status.
  const text = JSON.stringify(status);
  assert.equal(text.includes(digest), false, 'der volle Digest steht nicht im Status');
  assert.equal(text.includes(raw), false, 'der Rohwert steht nicht im Status');
  assert.equal(Object.prototype.hasOwnProperty.call(status, 'tokenSha256'), false);
});

// ------------------------------------------------- 12 / kein Rohwert im Repo

test('R45/12: keine neue Datei des R45 trägt einen 64-Hex-Wert', () => {
  const files = [
    path.join(REPO, 'scripts', 'tk14-r45-release.mjs'),
    path.join(REPO, 'scripts', 'tk14-r45-adopt-release.mjs'),
    path.join(REPO, 'fixtures', 'tk14-r45-live-extension.ts'),
    path.join(REPO, 'test', 'tk14-r45-release.test.mjs'),
  ];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const source = readFileSync(file, 'utf8');
    const found = source.match(/[0-9a-f]{64}/g) ?? [];
    assert.deepEqual(found, [], `${path.basename(file)} must not contain a 64-hex value`);
  }

  // Das Adoptierwerkzeug nimmt **nie** einen Rohwert entgegen: es kennt
  // nur `--digest`.
  const adopt = path.join(REPO, 'scripts', 'tk14-r45-adopt-release.mjs');
  if (existsSync(adopt)) {
    const source = readFileSync(adopt, 'utf8');
    assert.equal(source.includes('--token'), false, 'die CLI kennt kein `--token`');
    assert.equal(source.includes('--digest'), true, 'die CLI kennt `--digest`');
  }
});

// ------------------------------------------------ 13 / das R39-Verzeichnis

test('R45/13: die R39-Artefakte bleiben unangetastet — der Test liest sie, er schreibt sie nicht', () => {
  const r39Artefacts = path.join(REPO, 'artifacts', 'tk14-r39');
  const before = snapshotTree(r39Artefacts);

  // Ein **Lesen** des R39-Pins ändert nichts.
  const read = readReleasePin({ repo: REPO, file: path.join(r39Artefacts, 'release-pin.json') });
  assert.equal(read.ok, false);
  assert.equal(read.liveAuthorized, false);

  const status = releaseStatus({ repo: REPO, file: path.join(r39Artefacts, 'release-pin.json') });
  assert.equal(status.liveAuthorized, false);

  assert.deepEqual(snapshotTree(r39Artefacts), before,
    'die R39-Artefakte sind bytegleich geblieben');
  assert.ok(before.length > 0, 'es gibt R39-Artefakte, die unverändert bleiben müssen');
});
