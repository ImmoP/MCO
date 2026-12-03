# TK-14 / R34 — B-5 behoben, B-2 als Invariante bewiesen

**Datum:** 20.11.2026
**Basis:** `bc34758` + Arbeitskopie `/work/mco-tk12-windows`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**. Kein Providerrequest, kein Push, Merge, CI oder Release.

**Belegregel.** `[MESS]` in diesem Auftrag ausgeführt · `[QUELLE]` im Quelltext gelesen · `[INFERENZ]` Schlussfolgerung · `[UNBEKANNT]` nicht ausführbar.

---

## 1. Ergebnis

| Aufgabe | Ergebnis |
|---|---|
| **1 — B-5 Store-Größenbegrenzung** | **behoben**, mit Grenzwert-, Überschreitungs-, Nebenläufigkeits- und Fehlerpfadtests |
| **2 — B-2 eigenständiger Beta-Pfad** | **nicht implementierbar** — Blockernachweis statt Bypass (§4) |
| **3 — Lokaler E2E-Test** | **vorhanden und grün** in vier Modi, inkl. Store-Limit im echten Host (§5) |

**Status: `NOT_READY`.**

Der Grund ist B-2 und nur B-2: MCO-V1 lässt sich ohne Laborautorität **nicht** aktivieren, ohne eine der bestehenden Sicherheitsinvarianten zu brechen. Die Aufgabe verlangt ausdrücklich den Blockernachweis statt eines Bypasses — dieser liegt in §4, ausführbar als `node scripts/tk14-r34-b2-blocker-proof.mjs`, und ist durch fünf Tests fixiert.

`[INFERENZ]` `READY_FOR_FIRST_LIVE_BETA_TEST` wäre eine falsche Aussage: der einzige lauffähige Pfad ist weiterhin der Laborpfad, und ein Nutzer ohne `MCO_TK12_LAB_ALLOW` bekommt nichts.

---

## 2. Aufgabe 1 — B-5

### 2.1 Der Defekt

`[QUELLE]` `createDurableStore()` (`tk12-durable-store.js:146`) las `directory` und `preference`, baute daraus `createRedactedStore({ backend, mode })` — und **verwarf** `options.maxBytes`.

`[QUELLE]` Die Grenze wird eine Ebene tiefer durchgesetzt: `createOriginalStore()` (`store/seam.js:200`) liest `options.maxBytes ?? DEFAULT_MAX_BYTES`, prüft `Number.isInteger(maxBytes) && maxBytes >= 0` und wirft bei Überschreitung `StoreSizeError` (`seam.js:471`).

`[QUELLE]` `createRedactedStore()` reicht seine Optionen per `...seamOptions` weiter (`integration.js:108`) — die Grenze erreicht den Seam also, **sobald sie übergeben wird**. Es fehlte genau ein Argument.

`[MESS]` Vorher:

| Aufruf | Ergebnis vorher |
|---|---|
| `maxBytes: 128`, 4096 Bytes | **akzeptiert** (Grenze ignoriert) |
| `maxBytes: 128`, 64 Bytes | akzeptiert |
| ohne `maxBytes`, 9 MiB | `MCO_STORE_SIZE` (Default 8 MiB) |

### 2.2 Die Korrektur

`[QUELLE]` `createDurableStore` gibt die Grenze jetzt weiter — und **nur**, wenn sie gesetzt ist:

```js
const store = createRedactedStore({
  backend,
  mode: STORE_MODES.APPLY,
  ...(options.maxBytes === undefined || options.maxBytes === null
    ? {}
    : { maxBytes: options.maxBytes }),
});
```

Drei Entscheidungen, die den Ausschlag gaben:

- **Abwesend ≠ ungültig.** `undefined`/`null` heißt „Default des Seams". Der Seam löst mit `??` auf; hier dieselbe Regel zu spiegeln bedeutet **eine** Definition von „nicht gesetzt" statt zwei.
- **Ungültig scheitert bei der Konstruktion.** `-1`, `1.5`, `"128"`, `NaN` → `TypeError` aus dem Seam. Ein Speicher, dessen Grenze still verworfen wurde, ist unbeschränkt und meldet sich als beschränkt.
- **Gemessen wird, was geschrieben wird.** Die Prüfung läuft **nach** der Redaktion (`seam.js:471`) — die Grenze gilt für die gespeicherten Bytes, nicht für die Eingabe.

`[MESS]` Nachher:

| Aufruf | Ergebnis nachher |
|---|---|
| `maxBytes: 128`, 127 Bytes | akzeptiert, 127 gespeichert |
| `maxBytes: 128`, 128 Bytes | akzeptiert, 128 gespeichert (Grenze **inklusiv**) |
| `maxBytes: 128`, 129 Bytes | `MCO_STORE_SIZE` (`maxBytes:128`, `byteLength:129`) |
| `maxBytes: null`, 1024 Bytes | akzeptiert (Default) |
| `maxBytes: -1 / 1.5 / "128" / NaN` | `TypeError` bei der Konstruktion |

### 2.3 Wechselwirkungen

`[MESS]` **Redaktion verkleinert die Nutzlast.** Ein 144-Byte-Payload mit eingebettetem Secret wird als 128 Bytes gespeichert. Die Grenze folgt den gespeicherten Bytes — bewiesen durch einen Test, der die Verkleinerung ausdrücklich behauptet, statt sie zu unterstellen.

`[MESS]` **Nebenläufigkeit.** Zehn gleichzeitige Schreibvorgänge, Grenze 64: fünf kleine (32 B) akzeptiert, fünf große (200 B) mit `MCO_STORE_SIZE` abgewiesen, größter gespeicherter Wert 32 B. Eine Grenze, die nur bei Serialisierung hält, ist keine Grenze.

`[QUELLE]` **Bestehende Aufrufer unverändert.** Alle 15 `createDurableStore()`-Aufrufe im Repo übergeben kein `maxBytes`; sie erhalten weiterhin den 8-MiB-Default. Kein Bestandsverhalten ändert sich.

### 2.4 V1-Rückfall bei Speicherfehler

`[QUELLE]` `core-e2e.js:238` — `persist()` fängt **jeden** Wurf und liefert `{ok:false}`. Die V1-Strecke wertet das als `MCO_V1_PERSIST_FAILED` und gibt `status:'unchanged'` zurück; der Handler liefert `undefined` = OMP-Pass-Through.

`[MESS]` End-to-End mit **echtem** Limit (Tabelle 1453 Bytes, Grenze 512): `patch = undefined`, `bypassReasons = {MCO_DIAG_CORE_BYPASS:1}`, `referencesPublished = 0`. Das Original erreicht den Agenten unverändert; keine Referenz auf nicht gespeicherte Bytes.

`[MESS]` Nativ im echten Host (`--store-max-bytes 256`): 2026 Bytes Original → **2026 Bytes** beim Modell, kein V1-Rahmen.

### 2.5 Tests

`[MESS]` `node --test packages/mco-adapter-omp/test/tk12-durable-store.test.mjs` → **39/39**, davon vier neu:

| Test | Prüft |
|---|---|
| `createDurableStore forwards maxBytes to the store seam` | Weitergabe, inklusive Grenze, Überschreitung, unversehrter Store danach |
| `an absent ceiling keeps the seam default, an invalid one fails closed` | Default, `null`, vier ungültige Werte |
| `the ceiling is measured on the redacted bytes that are stored` | Redaktion verkleinert; Grenze folgt den gespeicherten Bytes |
| `concurrent writers cannot slip past the ceiling` | 10 parallele Schreiber, 5/5 |

`[MESS]` `node --test packages/mco-adapter-omp/test/tk14-r33-v1-beta.test.mjs` → **12/12**, davon neu: `R34/B-5: a store size refusal yields the untouched original`.

---

## 3. Aufgabe 2 — warum kein eigener Beta-Pfad

Die Aufgabe verlangt einen Pfad **ohne** Laborautorität. Ich habe sechs Routen geprüft; alle sechs sind gesperrt, und zwar nicht durch ein fehlendes Feature, sondern durch eine bestehende, beabsichtigte Invariante.

`[MESS]` `node scripts/tk14-r34-b2-blocker-proof.mjs` → `B2_BLOCKED_BY_INVARIANT`, 6/6 abgewiesen.

| # | Route | Ergebnis | Invariante |
|---|---|---|---|
| 1 | keine Freigabe | `v1=false`, `MCO_OMP_RELEASE_NOT_APPROVED` | `tk12-omp-extension.js:538` — ohne zugelassene Session bleibt die Erweiterung im Bypass |
| 2 | release-förmige Freigabe | `MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE` | `tk12-release-gate.js:526` — `RELEASE_TRUST_BASIS !== null` ist die Bedingung |
| 3 | erfundene Autorität `local-beta` | `MCO_OMP_RELEASE_APPROVAL_INVALID` | `tk12-omp-extension.js:128` — genau zwei Autoritäten |
| 4 | `laboratoryEnvironment()` für einen Nutzer | `false` | `tk12-release-gate.js:271` — Marker **und** isoliertes Home |
| 5 | `APPROVED_PLATFORMS` | `["win32"]` | `tk12-release-gate.js:115` — nur plattformen mit nativem Beleg |
| 6 | eine neue Gate-Marke | strukturell unmöglich | fünf Stellen, siehe unten |

### 3.1 Der strukturelle Grund (Route 6)

Eine neue Gate-Marke müsste an **fünf** Stellen durchgereicht werden:

| Stelle | Was sie erzwingt |
|---|---|
| `tk12-reference-adapter.js:311` | akzeptiert **nur** einen TK-11-Content-Gate oder einen TK-12-Release-Gate |
| `tk12-release-gate.js:184-192` | Gates/Capabilities sind modulprivate `WeakSet`s — keine Marke von außen |
| `tk12-omp-extension.js:222` | `v1Enabled` verlangt `authority === LABORATORY` |
| `tk12-omp-extension.js:538` | Zulassung verlangt ein nicht-null Gate |
| `tk14-mco-v1.js:102` | der Controller läuft nur bei `enabled === true` |

`[MESS]` Die ersten beiden und die letzte Datei liegen im eingefrorenen `R31_CODE`-Digest; `A5_REFERENCE` steht **in** dem Plan, den `planDigest()` hasht. Eine Änderung an einer davon bricht historische Artefakte, was dieser Auftrag ausdrücklich verbietet.

`[INFERENZ]` Eine neue Gate-Marke ist damit nicht „aufwendig", sondern **unerreichbar**: sie könnte weder durch die Erweiterung noch durch den Adapter noch in den V1-Controller gelangen, ohne einen eingefrorenen Plan zu brechen.

### 3.2 Der eigentliche Grund (Route 4/5)

`[MESS]` Der Laborvalidator auf dem echten Nutzer-Speicher:

```
user store dir: C:\Users\researcher\AppData\Local\mco\originals
validateIsolatedLaboratoryStore(...) => {ok:false, code:"MCO_OMP_LAB_STORE_IS_PRODUCTIVE"}
```

Das ist der Kern: **eine lokale Beta würde genau in den Speicher schreiben, den das Labor ausdrücklich verweigert.** „Lokale Beta ohne Laborautorität" heißt „in den Produktivspeicher schreiben" — und dafür gibt es per Konstruktion keine Freigabe.

Das ist keine Lücke, die man schließen könnte; es ist die Grenze, die `RELEASE_TRUST_BASIS = null` zieht. Sie aufzuheben ist eine **Freigabeentscheidung** (R32 §2.1 V1-B nennt sie ausdrücklich so) und nicht Teil dieses Auftrags.

### 3.3 Was ich *nicht* getan habe

- Keine dritte Autorität erfunden.
- Keine `WeakSet`-Marke von außen nachgebaut.
- Keine Laborumgebung vorgetäuscht (`MCO_TK12_LAB_ALLOW` + isoliertes Home sind beide nötig **und** geprüft).
- `RELEASE_TRUST_BASIS` nicht angefasst.
- Keinen der fünf eingefrorenen Digests verändert.

`[MESS]` Alle fünf Digests byte-gleich: R30-Plan `398e5bce…`, R31-Plan `da124881…`, R31-Implementierung `767bafbe…`, A5-Plan `6b27b01f…`, A5-Implementierung `770d5bf0…`.

### 3.4 Was trotzdem erfüllt ist

Vier der Anforderungen aus Aufgabe 2 sind unabhängig von der Autorität und **gelten**:

| Anforderung | Stand |
|---|---|
| Default OFF | `[MESS]` `validatePolicy({}).v1` → `{enabled:false}` |
| Explizite Opt-in-Konfiguration | `[MESS]` `{"v1":{"enabled":true}}` bzw. `MCO_V1_ENABLED=true` |
| Keine implizite Aktivierung | `[MESS]` sieben Alternativvariablen geprüft, alle `installed:false`; nur der dokumentierte Schlüssel wirkt |
| Prüfung je `tool_result` | `[MESS]` R33/5 — Ausschalten wirkt vor dem nächsten Event |
| Abschalten ohne Neustart | `[MESS]` R33/5 |
| Fehler → Original | `[MESS]` R33/6, R34/B-5 |
| Keine Cross-Session-Zugriffe | `[MESS]` R33/7 (3 Tests) |
| Legacy unverändert | `[MESS]` 2119/2119 Tests |
| **Ohne Laborautorität** | **nicht erfüllbar** — §3.1/§3.2 |

`[MESS]` Die Nicht-Aktivierung ist jetzt durch fünf Tests fixiert (`test/tk14-r34-b2-blocker.test.mjs`), damit ein späterer Eingriff sie nicht stillschweigend aufhebt.

---

## 4. Aufgabe 3 — lokaler E2E-Test

`[MESS]` OMP **18.22.0** (`sha256:3987213b…`), Windows x64, Node 24.18.0. Vier Modi, alle grün:

| Modus | Ergebnis | Bytes |
|---|---|---|
| `config.jsonc` → aktiviert | **7/7** | 2026 → **734** (Auszug), Restore **243** |
| `config.jsonc` → deaktiviert | **2/2** | 2026 → **2026** |
| `MCO_V1_ENABLED=true` | **7/7** | 2026 → **734**, Restore **243** |
| `--store-max-bytes 256` | **2/2** | 2026 → **2026** (Limit greift, kein Rahmen) |

Zuordnung zu den acht Nachweisen:

| # | Nachweis | Status |
|---|---|---|
| 1 | OMP startet mit MCO-V1 über den Beta-Pfad | ✅ `the-configuration-switched-the-beta-on` |
| 2 | Große Tool-Ausgabe automatisch verarbeitet | ✅ `excerpt-published` |
| 3 | Relevante Informationen unmittelbar | ✅ `excerpt-carries-the-asked-line` (`svc-003`, `4.0000`) |
| 4 | Original vollständig wiederherstellbar | ✅ `restore-with-a-range-delivers-the-slice` |
| 5 | Deaktivierung liefert unveränderte Ausgabe | ✅ `--disabled`, 2026 → 2026 |
| 6 | Store-Limits wirksam | ✅ `--store-max-bytes 256` **und** vier Unit-Tests |
| 7 | **Keine Laborvariablen notwendig** | ❌ **nicht erfüllt** — der Runner setzt `MCO_TK12_LAB_ALLOW`; genau das ist B-2 |
| 8 | Fehler/Cleanup hinterlassen keine aktive Beta | ✅ `dispose()` + 5 Tests |

**Zu Nachweis 7.** Der Test **kann** ihn nicht erfüllen, ohne B-2 zu lösen. Ich habe ihn deshalb nicht umetikettiert: der Runner setzt die Laborvariablen sichtbar, und `--store-max-bytes` ist eine Store-Option, kein V1-Schalter.

`[QUELLE]` **Neu: `dispose()`.** Der Schalter ist prozessglobal (der Host kann jederzeit ein `tool_result` zustellen), also muss jemand die Behauptung zurückgeben — sonst erbt eine zweite Beta im selben Prozess den Zustand der ersten. `dispose()` entwaffnet und stellt den permissiven Default her. `[MESS]` armed `true` → `dispose()` → armed `false`, enabled `true`.

---

## 5. Testresultate

| Gate | Ergebnis |
|---|---|
| Volle Suite `node --test` | `[MESS]` **2119 pass, 0 fail** (40 s; vorher 2105) |
| `node scripts/verify.mjs` | `[MESS]` **OK**: 143 Testfiles über 5 Pakete, **2120 Tests, 0 failed** (185 s, jedes File im eigenen Prozess) |
| `dependency-graph.mjs` | `[MESS]` OK, 0 externe Pakete |
| `toolchain.mjs` | `[MESS]` OK, 327 Dateien, keine API über Node 22.23.4 |
| `generate-matrix.mjs --check` | `[MESS]` in sync |
| Eingefrorene Digests (5) | `[MESS]` alle byte-gleich |

---

## 6. Geänderte Dateien

| Datei | Art | Umfang |
|---|---|---|
| `packages/mco-adapter-omp/src/tk12-durable-store.js` | geändert | +24/−1 |
| `packages/mco-adapter-omp/test/tk12-durable-store.test.mjs` | geändert | +159 |
| `packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js` | geändert (R33-Datei) | `deactivateV1RuntimeSwitch()` |
| `packages/mco-adapter-omp/src/tk14-v1-beta-entry.js` | geändert (R33-Datei) | `dispose()` |
| `packages/mco-adapter-omp/test/tk14-r33-v1-beta.test.mjs` | geändert | +1 Test, Helfer nutzt `dispose()` |
| `fixtures/tk14-r33-v1-beta-native.ts` | geändert | Store-Limit durchreichen |
| `scripts/tk14-r33-v1-beta-native.mjs` | geändert | `--store-max-bytes` |
| `scripts/tk14-r34-b2-blocker-proof.mjs` | **neu** | Blockernachweis |
| `test/tk14-r34-b2-blocker.test.mjs` | **neu** | 5 Tests, fixiert B-2 |
| `test/tk14-r34-beta-cleanup.test.mjs` | **neu** | 5 Tests, Cleanup-Vertrag |

Keine Zeile in `tk12-omp-extension.js`, `tk12-reference-adapter.js`, `tk14-mco-v1.js`, `tk12-release-gate.js`.

---

## 7. PowerShell — Aktivieren, Deaktivieren, lokal starten

```powershell
cd C:\MCO-tk12-windows

# --- Aktivieren (Laborpfad — der einzige, der heute existiert) -------------
'{ "v1": { "enabled": true } }' | Set-Content "$env:APPDATA\mco\config.jsonc"

# --- Lokaler OMP-Start -----------------------------------------------------
$lab = "$env:TEMP\mco-lab-$(Get-Random)"
New-Item -ItemType Directory -Force $lab | Out-Null
$env:PI_CODING_AGENT_DIR = $lab
$env:MCO_TK12_LAB_ALLOW  = 'isolated-local-lab-only'
omp -e C:\MCO-tk12-windows\fixtures\tk14-r33-v1-beta-native.ts

# --- Deaktivieren ----------------------------------------------------------
# im Betrieb:  beta.setV1Enabled(false)     (sofort, kein Neustart)
# Konfiguration: "enabled": false           (nächster Start)
# pro Lauf:    $env:MCO_V1_ENABLED = 'false'

# --- Reproduzierbarer E2E-Test --------------------------------------------
node scripts/tk14-r33-v1-beta-native.mjs --omp "$PWD\.runtime\omp\18.22.0\omp.exe"
node scripts/tk14-r33-v1-beta-native.mjs --omp "$PWD\.runtime\omp\18.22.0\omp.exe" --disabled
node scripts/tk14-r33-v1-beta-native.mjs --omp "$PWD\.runtime\omp\18.22.0\omp.exe" --store-max-bytes 256

# --- Blockernachweis -------------------------------------------------------
node scripts/tk14-r34-b2-blocker-proof.mjs
```

---

## 8. Verbleibende Blocker

| # | Blocker | Charakter |
|---|---|---|
| **B-2** | **Kein Pfad ohne Laborautorität** | **Freigabeentscheidung.** Er verlangt, dass V1 in den Produktivspeicher schreiben darf. `RELEASE_TRUST_BASIS = null` verbietet das per Konstruktion |
| B-1 | Linux/macOS nicht nativ abgenommen | Nachweis; `APPROVED_PLATFORMS = ['win32']` |
| B-3 | Installation nicht ausgeführt | `tk14-r22-install-plan.mjs` liefert `writes:false` |
| B-4 | Kein Nutzer-UI für den Schalter | `setV1Enabled()` ist programmatisch, kein Slash-Command |

`[INFERENZ]` **B-5 ist geschlossen.** B-1, B-3, B-4 sind Nachweis- und Komfortlücken. **B-2 ist die eine Grenze**, die diesen Auftrag an `NOT_READY` bindet — und sie ist keine Implementierungslücke, sondern die Sicherheitsentscheidung, die das Repo bereits getroffen hat.

---

## 9. Was dieser Auftrag nicht getan hat

- Kein Providerrequest, kein Live-Benchmark, keine Produktivinstallation.
- Kein Push, Merge, Release, CI-Lauf.
- `RELEASE_TRUST_BASIS` nicht angefasst.
- Keine Sicherheitsprüfung umgangen — der Blockernachweis ist der Beweis dafür.
- R27–R33-Artefakte und eingefrorene Pläne unverändert.
