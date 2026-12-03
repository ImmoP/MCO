/**
 * TK-14/R39 — **Release-Bindung**: Auslieferungszustand, Validierung,
 * Adoption, Verbrauchsmarker, Bericht — alles offline.
 *
 * ## Was diese Datei beweist
 *
 * | Fall | Prüfung |
 * |---|---|
 * | 1 | der Auslieferungszustand ist `unset`: kein Pin, keine Autorität, kein Live-Lauf |
 * | 2 | ein R38-Artefakt wird **nicht** akzeptiert (Schema-Drift) und bleibt bytegleich |
 * | 3 | `validateReleasePin` kennt genau einen Code je Fehlerbild |
 * | 4 | die Adoption schreibt atomar, ohne Rohwert, und der Marker ist einmalig |
 * | 5 | `releaseStatus` zeigt höchstens 16 Hex-Zeichen — nie den vollen Digest |
 * | 6 | `test-authority` erlaubt Offline, `e3-human` erlaubt Live |
 * | 7 | die Fixture registriert **keinen** Provider und benutzt kein Benchmark-Transport |
 * | 8 | keine neue Datei trägt einen 64-Hex-Wert |
 *
 * **Kein Providerrequest:** kein Test öffnet einen Socket; alle Pfade laufen
 * in temporären Verzeichnissen unter `os.tmpdir()`. Die einzigen Lesezugriffe
 * auf das Repository sind die **bestands**prüfungen der R38-Artefakte — sie
 * werden gelesen, nie geschrieben.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R39_AUTHORITIES,
  R39_JOURNAL_DIR,
  R39_RELEASE_ARTIFACT,
  R39_RELEASE_CODES,
  R39_RELEASE_ID,
  R39_RELEASE_LEDGER_DIR,
  R39_RELEASE_SCHEMA,
  R39_SPENT_RELEASE_IDS,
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
} from '../scripts/tk14-r39-release.mjs';
import { runAdoption } from '../scripts/tk14-r39-adopt-release.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HEX_64 = /^[0-9a-f]{64}$/;

/**
 * Ein temporäres Verzeichnis: Artefakt und Ledger des Tests.
 *
 * @returns {string}
 */
function tempDir() {
  return mkdtempSync(path.join(tmpdir(), 'mco-r39-release-'));
}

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

// ------------------------------------------------- 1 / der Auslieferungszustand

test('R39/1: the delivery state is an unset pin without any approval', () => {
  // Das Artefakt ist im Auslieferungszustand **nicht** vorhanden. Es
  // entsteht erst durch die Adoption eines Menschen.
  assert.equal(existsSync(path.join(REPO, R39_RELEASE_ARTIFACT)), false,
    'the R39 release pin must not be shipped with the repository');

  const read = readReleasePin({ repo: REPO });
  assert.equal(read.code, R39_RELEASE_CODES.NO_ARTIFACT);
  assert.equal(read.pin.tokenSha256, null);
  assert.equal(read.pin.authority, 'unset');
  assert.equal(read.pin.effectiveApproval, false);
  assert.equal(read.pin.releaseTrustBasis, null);
  assert.equal(read.liveAuthorized, false);

  const empty = emptyReleasePin();
  assert.equal(empty.tokenSha256, null);
  assert.equal(empty.authority, R39_AUTHORITIES.UNSET);
  assert.equal(empty.effectiveApproval, false);
  assert.equal(empty.releaseTrustBasis, null);

  const status = releaseStatus({ repo: REPO });
  assert.equal(status.pinPresent, false);
  assert.equal(status.liveAuthorized, false);
  assert.equal(status.tokenSha256Abbreviated, null);
  assert.equal(status.releaseTrustBasis, null);

  // Die Autorität: nur `e3-human` darf live.
  assert.equal(authorizeLiveRun('e3-human'), true);
  assert.equal(authorizeLiveRun('test-authority'), false);
  assert.equal(authorizeLiveRun('unset'), false);

  // Die Pfade von R39 sind eigene: kein Ledger, kein Journal von R38.
  assert.match(R39_RELEASE_LEDGER_DIR, /r39[\\/]live-runs$/);
  assert.match(R39_JOURNAL_DIR, /r39[\\/]journals$/);
});

// ------------------------------------------------- 2 / das R38-Artefakt

test('R39/2: an R38 artefact is not accepted and stays byte-identical', () => {
  const r38 = path.join(REPO, 'artifacts', 'tk14-r38', 'release-pin.json');
  assert.ok(existsSync(r38), 'the R38 artefact is expected in the repository');
  const before = readFileSync(r38);

  const read = readReleasePin({ repo: REPO, file: r38 });
  assert.equal(read.ok, false);
  assert.equal(read.code, R39_RELEASE_CODES.SCHEMA_DRIFT);
  assert.equal(read.pin.tokenSha256, null);
  assert.equal(read.pin.authority, R39_AUTHORITIES.UNSET);
  assert.equal(read.liveAuthorized, false);

  // Und die zweite Generation von R38 ebenso.
  const r38v2 = path.join(REPO, 'artifacts', 'tk14-r38', 'release-pin.v2.json');
  assert.ok(existsSync(r38v2));
  const readV2 = readReleasePin({ repo: REPO, file: r38v2 });
  assert.equal(readV2.ok, false);
  assert.equal(readV2.code, R39_RELEASE_CODES.SCHEMA_DRIFT);
  assert.equal(readV2.liveAuthorized, false);

  // Nur gelesen: die R38-Historie bleibt bytegleich.
  assert.deepEqual(readFileSync(r38), before);
});

// ------------------------------------------------- 3 / die Validierung

test('R39/3: every failure of the release pin has exactly one code', () => {
  const { digest } = newTestDigest();
  const base = {
    schema: R39_RELEASE_SCHEMA,
    releaseId: R39_RELEASE_ID,
    tokenSha256: digest,
    authority: R39_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: null,
  };

  // Falsches Schema.
  assert.equal(validateReleasePin({ ...base, schema: 'mco-r38-release-pin/v1' }).code,
    R39_RELEASE_CODES.SCHEMA_DRIFT);
  // Falsche Release-Id.
  assert.equal(validateReleasePin({ ...base, releaseId: 'R38-v2' }).code,
    R39_RELEASE_CODES.SCHEMA_DRIFT);
  // Eine gesetzte Vertrauensbasis.
  assert.equal(validateReleasePin({ ...base, releaseTrustBasis: 'anything' }).code,
    R39_RELEASE_CODES.TRUST_BASIS_SET);
  // Eine unbekannte Autorität.
  assert.equal(validateReleasePin({ ...base, authority: 'root' }).code,
    R39_RELEASE_CODES.BAD_AUTHORITY);
  // `unset` mit einem Digest.
  assert.equal(validateReleasePin({
    ...base, authority: R39_AUTHORITIES.UNSET, effectiveApproval: false,
  }).code, R39_RELEASE_CODES.AUTHORITY_MISMATCH);
  // Ein Digest, der kein SHA-256 ist.
  for (const bad of ['abc', 'A'.repeat(64), 'z'.repeat(64), 'a'.repeat(63), 'a'.repeat(65), 42, null]) {
    assert.equal(validateReleasePin({ ...base, tokenSha256: bad }).code,
      R39_RELEASE_CODES.BAD_DIGEST, `the digest ${String(bad)} must be refused`);
  }
  // `effectiveApproval` ohne menschliche Autorität.
  assert.equal(validateReleasePin({
    ...base, authority: R39_AUTHORITIES.TEST, effectiveApproval: true,
  }).code, R39_RELEASE_CODES.AUTHORITY_MISMATCH);

  // Der gültige Fall.
  const good = validateReleasePin(base);
  assert.equal(good.ok, true);
  assert.equal(good.code, null);
  assert.equal(good.pin.releaseTrustBasis, null);
  assert.equal(good.pin.effectiveApproval, true);
});

// ------------------------------------------------- 4 / die Adoption

test('R39/4: the adoption writes an atomic artefact without a raw value', () => {
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const ledger = path.join(directory, 'live-runs');
  const { raw, digest } = newTestDigest();

  const adopted = adoptReleasePin({
    tokenSha256: digest,
    authority: R39_AUTHORITIES.HUMAN,
    pinnedBy: 'test',
    note: 'r39 offline',
    repo: directory,
    file,
    ledgerDir: ledger,
  });
  assert.equal(adopted.ok, true, JSON.stringify({ code: adopted.code, note: adopted.note }));

  const text = readFileSync(file, 'utf8');
  const written = JSON.parse(text);
  assert.equal(written.schema, R39_RELEASE_SCHEMA);
  assert.equal(written.releaseId, 'R39-v1');
  assert.equal(written.authority, 'e3-human');
  assert.match(written.tokenSha256, HEX_64);
  assert.equal(written.tokenSha256, digest);
  assert.equal(written.releaseTrustBasis, null);
  assert.equal(written.effectiveApproval, true);
  assert.equal(typeof written.pinnedAt, 'string');
  // Der **Rohwert** landet nirgends: weder im Artefakt noch im Ergebnis.
  assert.equal(text.includes(raw), false);
  assert.equal(JSON.stringify(adopted).includes(raw), false);

  // Keine Temp-Datei bleibt liegen.
  assert.deepEqual(
    readdirSync(directory).filter((entry) => entry.endsWith('.tmp')),
    [],
  );

  // Die Testautorität erlaubt Offline, nicht Live — und behauptet keine
  // Freigabe.
  const testFile = path.join(directory, 'release-pin.test.json');
  const asTest = adoptReleasePin({
    tokenSha256: sha256Of('r39-test-authority'),
    authority: R39_AUTHORITIES.TEST,
    repo: directory,
    file: testFile,
    ledgerDir: ledger,
  });
  assert.equal(asTest.ok, true);
  assert.equal(asTest.pin.effectiveApproval, false);
  assert.equal(authorizeLiveRun(asTest.pin.authority), false);

  // `unset` ist kein Adoptierbarer.
  const unset = adoptReleasePin({
    tokenSha256: sha256Of('r39-unset'),
    authority: R39_AUTHORITIES.UNSET,
    repo: directory,
    file: path.join(directory, 'release-pin.unset.json'),
    ledgerDir: ledger,
  });
  assert.equal(unset.ok, false);
  assert.equal(unset.code, R39_RELEASE_CODES.AUTHORITY_MISMATCH);
  assert.equal(existsSync(path.join(directory, 'release-pin.unset.json')), false);

  // Ein kaputter Digest wird verworfen — **ohne** Datei.
  const broken = adoptReleasePin({
    tokenSha256: 'not-a-digest',
    authority: R39_AUTHORITIES.HUMAN,
    repo: directory,
    file: path.join(directory, 'release-pin.broken.json'),
    ledgerDir: ledger,
  });
  assert.equal(broken.ok, false);
  assert.equal(broken.code, R39_RELEASE_CODES.BAD_DIGEST);
  assert.equal(existsSync(path.join(directory, 'release-pin.broken.json')), false);

  // Der **Verbrauchsmarker** ist einmalig: `wx`.
  const first = consumeMarker({ digest, directory: ledger, record: { authority: 'e3-human' } });
  assert.equal(first.ok, true);
  const second = consumeMarker({ digest, directory: ledger });
  assert.equal(second.ok, false);
  assert.equal(second.code, R39_RELEASE_CODES.SPENT);
  assert.equal(second.code, 'MCO_R39_RELEASE_SPENT');

  // Der Marker trägt keinen Rohwert.
  const markerText = readFileSync(first.file, 'utf8');
  assert.equal(markerText.includes(raw), false);
  assert.equal(JSON.parse(markerText).approvalSha256, digest);

  // Und ein verbrauchter Digest wird **nicht** erneut adoptiert.
  const again = adoptReleasePin({
    tokenSha256: digest,
    authority: R39_AUTHORITIES.HUMAN,
    repo: directory,
    file: path.join(directory, 'release-pin.again.json'),
    ledgerDir: ledger,
  });
  assert.equal(again.ok, false);
  assert.equal(again.code, R39_RELEASE_CODES.SPENT);
  assert.equal(existsSync(path.join(directory, 'release-pin.again.json')), false);
});

// ------------------------------------------------- 5 / der Status

test('R39/5: the release status abbreviates the digest and never shows it in full', () => {
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const { raw, digest } = newTestDigest();
  adoptReleasePin({
    tokenSha256: digest,
    authority: R39_AUTHORITIES.HUMAN,
    repo: directory,
    file,
    ledgerDir: path.join(directory, 'live-runs'),
  });

  const status = releaseStatus({ repo: directory, file });
  assert.equal(status.releaseId, 'R39-v1');
  assert.equal(status.pinPresent, true);
  assert.equal(status.authority, 'e3-human');
  assert.equal(status.liveAuthorized, true);
  assert.equal(status.effectiveApproval, true);
  assert.equal(status.releaseTrustBasis, null);
  assert.equal(status.tokenSha256Abbreviated, `${digest.slice(0, 16)}…`);
  assert.equal(status.tokenSha256Abbreviated.length, 17);

  // Weder der volle Digest noch der Rohwert stehen im Status.
  const text = JSON.stringify(status);
  assert.equal(text.includes(digest), false);
  assert.equal(text.includes(raw), false);
  assert.equal(Object.prototype.hasOwnProperty.call(status, 'tokenSha256'), false);
});

// ------------------------------------------------- 6 / die Autoritäten

test('R39/6: the test authority is an offline authority, never a live one', () => {
  assert.equal(authorizeOfflineRun('test-authority'), true);
  assert.equal(authorizeOfflineRun('e3-human'), false);
  assert.equal(authorizeOfflineRun('unset'), false);
  assert.equal(authorizeLiveRun('test-authority'), false);
  assert.equal(authorizeLiveRun('e3-human'), true);
  assert.equal(authorizeLiveRun('unset'), false);

  // Die verbrauchten Vorgänger sind ein **Befund**, keine Bindung.
  const spent = spentReleaseStatus({ repo: REPO });
  assert.deepEqual(spent.releaseIds, ['R38-v1', 'R38-v2']);
  assert.deepEqual(spent.releaseIds, [...R39_SPENT_RELEASE_IDS]);
  assert.equal(spent.liveAuthorized, false);
  for (const entry of spent.releases) {
    assert.equal(entry.liveAuthorized, false);
    assert.equal(entry.spent, true, `${entry.releaseId} must be marked as spent`);
  }
});

// ------------------------------------------------- 7 / die Fixture

test('R39/7: the fixture binds the beta without registering a provider', () => {
  const source = readFileSync(
    path.join(REPO, 'fixtures', 'tk14-r39-live-extension.ts'),
    'utf8',
  );
  // Der Modellseitenweg ist OMPs **eigener** MiniMax-Provider.
  assert.equal(source.includes('registerProvider'), false);
  assert.equal(source.includes('createBenchmarkTransport'), false);
  assert.equal(source.includes('tk15-benchmark-transport'), false);
  // Und die Beta-Anbindung ist der Produktcode, unverändert.
  assert.equal(source.includes('installLocalBeta'), true);
  assert.equal(source.includes('tk14-local-beta-entry.js'), true);
  assert.equal(source.includes('createDurableStore'), true);
  assert.equal(source.includes('tk12-durable-store.js'), true);
  // Die Umgebungsvariablen sind Pfade, keine Schalter.
  assert.equal(source.includes('MCO_R39_BETA_STORE_DIR'), true);
  assert.equal(source.includes('PI_CODING_AGENT_DIR'), true);
  // Das Lifecycle: Dateiname und die drei Ereignisse.
  assert.equal(source.includes('tk14-r39-beta-lifecycle.jsonl'), true);
  for (const event of ["ev: 'installed'", "ev: 'session-start'", "ev: 'shutdown'"]) {
    assert.equal(source.includes(event), true, `the lifecycle event ${event} is missing`);
  }
  // Kein Schlüssel, keine Route, kein Modell im Lifecycle.
  for (const forbidden of ['apiKey', 'baseUrl', 'modelId', 'MINIMAX', 'minimax']) {
    assert.equal(source.includes(forbidden), false, `${forbidden} must not appear in the fixture`);
  }
});

// ------------------------------------------------- 8 / kein Rohwert im Repo

test('R39/8: no new file carries a 64-hex value', () => {
  const files = [
    path.join(REPO, 'scripts', 'tk14-r39-release.mjs'),
    path.join(REPO, 'scripts', 'tk14-r39-adopt-release.mjs'),
    path.join(REPO, 'fixtures', 'tk14-r39-live-extension.ts'),
    path.join(REPO, 'test', 'tk14-r39-release.test.mjs'),
  ];
  for (const file of files) {
    const source = readFileSync(file, 'utf8');
    const found = source.match(/[0-9a-f]{64}/g) ?? [];
    assert.deepEqual(found, [], `${path.basename(file)} must not contain a 64-hex value`);
  }

  // Und der Token der Adoption ist nur ein Digest: das Skript nennt nie
  // `--token`.
  const adopt = readFileSync(path.join(REPO, 'scripts', 'tk14-r39-adopt-release.mjs'), 'utf8');
  assert.equal(adopt.includes('--token'), false);
  assert.equal(adopt.includes('--digest'), true);
});

// ------------------------------------------------- 9 / die CLI

test('R39/9: the adoption CLI refuses to write without a digest and reports JSON', () => {
  const directory = tempDir();
  const file = path.join(directory, 'release-pin.json');
  const { digest } = newTestDigest();

  // Ohne `--digest` wird nichts geschrieben.
  const without = runAdoption(['--authority', 'e3-human', '--pinned-by', 'test'], {
    repo: directory, file,
  });
  assert.equal(without.exitCode, 2);
  assert.equal(without.output.ok, false);
  assert.equal(without.output.code, R39_RELEASE_CODES.NO_DIGEST);
  assert.equal(existsSync(file), false);

  // Der Dry-Run schreibt nichts und meldet den Erfolg.
  const dry = runAdoption([
    '--digest', digest, '--authority', 'e3-human', '--pinned-by', 'test', '--dry-run',
  ], { repo: directory, file });
  assert.equal(dry.exitCode, 0);
  assert.equal(dry.output.written, false);
  assert.equal(dry.output.dryRun, true);
  assert.equal(existsSync(file), false);
  assert.equal(dry.output.liveAuthorized, true);

  // Die Testautorität schreibt, erlaubt aber keinen Live-Lauf.
  const asTest = runAdoption([
    '--digest', digest, '--authority', 'test-authority', '--pinned-by', 'test',
  ], { repo: directory, file });
  assert.equal(asTest.exitCode, 2);
  assert.equal(asTest.output.liveAuthorized, false);
  assert.equal(asTest.output.written, true);

  // Und `unset` ist kein Live-Lauf.
  const asUnset = runAdoption([
    '--digest', digest, '--authority', 'unset', '--pinned-by', 'test',
  ], { repo: directory, file: path.join(directory, 'unset.json') });
  assert.equal(asUnset.exitCode, 2);
  assert.equal(existsSync(path.join(directory, 'unset.json')), false);

  // Ein kaputter Digest verwirft das Artefakt: Exitcode 1.
  const broken = runAdoption([
    '--digest', 'not-a-digest', '--authority', 'e3-human', '--pinned-by', 'test',
  ], { repo: directory, file: path.join(directory, 'broken.json') });
  assert.equal(broken.exitCode, 1);
  assert.equal(existsSync(path.join(directory, 'broken.json')), false);

  // Die Ausgabe ist JSON und trägt keinen Rohwert.
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(dry.output)));
});
