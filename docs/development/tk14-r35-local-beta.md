# TK-14 / R35 — MCO-V1: der eigenständige lokale Beta-Modus

**Datum:** 20.11.2026
**Basis:** `bc34758` + Arbeitskopie `/work/mco-tk12-windows`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**. Kein Providerrequest, kein Live-Test, kein Push, Merge, CI oder Release.

**Belegregel.** `[MESS]` in diesem Auftrag ausgeführt · `[QUELLE]` im Quelltext gelesen · `[INFERENZ]` Schlussfolgerung · `[UNBEKANNT]` nicht ausführbar.

---

## 1. Ergebnis

| | |
|---|---|
| **Status** | **`READY_FOR_FIRST_LIVE_BETA_TEST`** auf **Windows x64**, OMP 18.22.0 |
| Linux / macOS | **`NOT_EXECUTED`** — der Code ist plattformneutral, aber nicht nativ abgenommen (§7) |
| Release | **weiterhin `BLOCKED`**. `RELEASE_TRUST_BASIS = null` ist unangetastet |
| Produktiver Store | **nie geschrieben** — durch Pfadprüfung, Marker und eine Messung pro Lauf belegt (§3.4) |
| Volle Suite | **2155 pass, 0 fail** · `verify.mjs` **OK**, 145 Files, 0 failed |
| R35-Digest | `958d7504…a867` |

Die Beta braucht **keine** Laborvariable mehr. Sie ist an drei Dinge gebunden, und alle drei sind lokal prüfbar: `v1.enabled: true`, `v1.mode: "local-beta"` und ein eigener Beta-Store, der kanonisch gegen den Produktiv-Store geprüft wird.

---

## 2. Die Entscheidung: warum eine Schwester-Autorität und kein dritter TK-12-Zweig

### 2.1 Der gemessene Grund

`[MESS]` Ein einzelnes angehängtes `\n` an `tk12-omp-extension.js`:

```
implementationDigest  767bafbe…  ->  14c3f62d…
planDigest            da124881…  ->  97f88d34…
import tk14-r31-a5-protocol.mjs  ->  THROW MCO_R31_A5_REFERENCE_DRIFT
```

Zurückgesetzt ist der Digest wieder `767bafbe…`.

`[QUELLE]` `A5_REFERENCE` steht **in** `canonicalPlan()` (`tk14-r31-a5-protocol.mjs:680`), und `planDigest()` hasht `JSON.stringify(canonicalPlan())`. Die Referenz hasht sich selbst. Eine Quelltextänderung kann diesen Fixpunkt nicht „aktualisieren".

`[QUELLE]` Dieselben Bytes liegen in `R31_CODE` (`tk14-r31-protocol.mjs:98`): `tk12-omp-extension.js`, `tk12-reference-adapter.js`, `tk14-mco-v1.js` und die vier `selection/`-Dateien.

`[INFERENZ]` Eine dritte Autorität **im** eingefrorenen Pfad ist nicht „aufwendig", sondern unerreichbar. Deshalb ist die Beta eine **Schwester**: eigener Einstiegspunkt, eigene Autorität, eigener Store — und sie **komponiert** die getesteten Module, statt sie zu patchen.

### 2.2 Was komponiert wird, und was nicht

| Modul | Verwendung |
|---|---|
| `createCoreE2E` | **komponiert** — Redaktion, Persistenz, Restore |
| `createMcoV1Controller` | **komponiert** — Auswahl, Frame, Slice-Restore |
| `createOmpSafePatchProducer` | **komponiert** — der einzige Mutationsweg |
| `createOmpRestoreToolDefinition` | **komponiert** — ein Definition, eine Registrierung |
| `createDurableStoreLifecycle` | **komponiert** — Recovery, Purge, Close |
| `createV1Selection` | **komponiert** (über den Controller) |
| `installOmpExtension` | **nicht verwendet** — kennt die Beta-Autorität nicht |
| `createOmpReleaseIssuer` / `createOmpLaboratoryIssuer` | **nicht importiert** |

`[MESS]` `test/tk14-r35-beta-freeze.test.mjs` fixiert das: der Einstiegspunkt ruft die eingefrorene Fabrik nicht auf, mintet keine TK-12-Capability und weist `RELEASE_TRUST_BASIS` nie zu.

---

## 3. Aufgabe 1 — die Beta-Vertrauensgrenze

### 3.1 Aktivierung

`[QUELLE]` `packages/mco-config/src/index.js`:

```jsonc
{ "v1": { "enabled": false, "mode": "laboratory", "betaStoreDir": null } }
```

| Schlüssel | Bedeutung | Default |
|---|---|---|
| `v1.enabled` | der Schalter | `false` |
| `v1.mode` | `laboratory` \| `local-beta` | `laboratory` |
| `v1.betaStoreDir` | absoluter Pfad oder `null` (Plattform-Beta-Root) | `null` |

`[MESS]` Default OFF: `validatePolicy({}).v1` → `{enabled:false, mode:'laboratory', betaStoreDir:null}`.
`[MESS]` Eine V1, die **ohne** `mode` eingeschaltet wird, bleibt der R33-Laborpfad: `resolveLocalBetaConfiguration` → `MCO_LOCAL_BETA_MODE_MISMATCH`. Die beiden Pfade können sich nicht gegenseitig ersetzen.
`[MESS]` `mode:"laboratory "` (Tippfehler), `betaStoreDir:"relativ/pfad"` → `TypeError` bei der Validierung, nie geraten.

### 3.2 Der Beta-Store

`[QUELLE]` `defaultLocalBetaStoreDirectory()` leitet den Beta-Root aus dem **Elternverzeichnis** des Produktiv-Stores ab:

| Plattform | produktiv | Beta |
|---|---|---|
| Windows | `%LOCALAPPDATA%\mco\originals` | `%LOCALAPPDATA%\mco\local-beta\originals` |
| Linux | `$XDG_DATA_HOME/mco/originals` | `$XDG_DATA_HOME/mco/local-beta/originals` |
| macOS | `~/Library/Application Support/mco/originals` | `…/mco/local-beta/originals` |

Eine Regel, drei Layouts. Der Name `local-beta` ist Teil des Pfades, damit die beiden Stores **nicht** durch bloßes Ansehen verwechselt werden können.

### 3.3 Die Pfadprüfung

`[QUELLE]` `validateLocalBetaStore()` — vier Antworten, jede eine andere Tatsache:

| Fall | Code |
|---|---|
| nicht absolut / nicht auflösbar | `MCO_LOCAL_BETA_STORE_NOT_ISOLATED` |
| **ist** der Produktiv-Store | `MCO_LOCAL_BETA_STORE_IS_PRODUCTIVE` |
| liegt **unter** dem Produktiv-Store | `MCO_LOCAL_BETA_STORE_UNDER_PRODUCTIVE` |
| fehlt / leer | `MCO_LOCAL_BETA_STORE_REQUIRED` |

`[MESS]` Vier Schreibweisen des Produktiv-Stores (`\`, `/`, `\.`, `\..\originals`) → alle `STORE_IS_PRODUCTIVE`.
`[MESS]` Eine Junction auf den Produktiv-Store → `STORE_IS_PRODUCTIVE`, `sameBetaDirectory(junction, productive) === true`.
`[MESS]` `…\originals2` → **nicht** `UNDER_PRODUCTIVE`. Das ist der Fall, den ein naives `startsWith` falsch macht; die Prüfung vergleicht mit angehängtem Separator.

`[QUELLE]` Die kanonische Form löst den **tiefsten existierenden Vorfahren** auf und hängt den Rest an. Ein Pfad, der noch nicht existiert, bekommt trotzdem eine stabile Identität — genau der Fall des Produktiv-Stores, der bis zum ersten Original nicht existiert.

`[QUELLE]` Nach dem Anlegen wird **erneut** validiert (`prepareLocalBetaStore`): das Anlegen kann die Auflösung ändern, also muss die Zusicherung für das existierende Verzeichnis gelten, nicht für den vorgeschlagenen Namen.

### 3.4 Die drei unabhängigen Schutzschichten

1. **Kanonische Pfadprüfung** — schützt den *Namen*.
2. **Marker-Datei** `.mco-local-beta-store.json` — schützt den *Inhalt*. `removeLocalBetaStore()` verweigert ein Verzeichnis ohne gültigen Marker, auch wenn der Pfad passt.
3. **Messung pro Lauf** — der native Runner nimmt einen Fingerabdruck des Produktiv-Stores vor und nach dem Lauf.

`[MESS]` Nativer Lauf: `the-productive-store-was-not-touched: entries 1 -> 1`. Der produktive Store (`…\AppData\Local\mco\originals`, ein Original vom 14.11.) ist byte-gleich.
`[MESS]` `the-beta-did-not-use-the-isolated-productive-store` — der isolierte Produktiv-Default des Kindprozesses blieb leer.

### 3.5 Capability und Gate

`[QUELLE]` `mintLocalBetaCapability()` bindet: Session, **kanonischen** Store-Pfad, Prozess (pid/platform/arch) und eine Einmal-Nonce.

`[MESS]` Die Capability trägt **kein** `ompVersion` — sie behauptet nichts über den geprüften Build. Diese Behauptung gehört zum Release-Gate, dessen Trust-Basis `null` ist.
`[MESS]` Einmal-Nonce: dieselbe Capability in einem zweiten Gate → `MCO_LOCAL_BETA_CAPABILITY_REUSED`.
`[MESS]` Fremder Store → `STORE_NOT_ISOLATED`; fremde Session → `SESSION_MISMATCH`.
`[MESS]` Ein strukturell perfekter Nachbau → `isLocalBetaCapability === false`, Gate antwortet `CAPABILITY_INVALID`.

**Die Trennung ist technisch, nicht nominell.** `[MESS]` Eine Beta-Approval an `installOmpExtension` → `MCO_OMP_RELEASE_APPROVAL_INVALID`. Eine TK-12-förmige Capability an ein Beta-Gate → `CAPABILITY_INVALID`. Beide Brands leben in modulprivaten `WeakSet`s.

### 3.6 Keine Migration

`[QUELLE]` Es gibt keinen Codepfad, der Labor- oder Produktivdaten in den Beta-Store kopiert. `createDurableStore` öffnet das übergebene Verzeichnis; `createDurableStoreLifecycle.open()` läuft die Recovery **dieses** Stores. Ein leerer Beta-Store bleibt leer, bis die Beta selbst schreibt.

### 3.7 Deaktivierung und Cleanup

| Aktion | Wirkung | Beleg |
|---|---|---|
| `beta.setV1Enabled(false)` | sofort, nächster `tool_result` ist das Original | `[MESS]` R35/6 |
| `"enabled": false` | nächster Start | `[MESS]` `--mode disabled` |
| `beta.dispose()` | gibt den prozessglobalen Anspruch zurück | `[MESS]` R35/8 |
| `session_shutdown` | Purge der Session + Backend-Release | `[MESS]` R35/8 |
| `removeLocalBetaStore(dir)` | löscht **nur** den Beta-Store | `[MESS]` R35/9 (3 Tests) |

`[MESS]` `removeLocalBetaStore` auf dem Produktiv-Store → `STORE_IS_PRODUCTIVE`, Verzeichnis existiert weiter.
`[MESS]` Auf einem unmarkierten Verzeichnis mit Nutzdaten → `MCO_LOCAL_BETA_MARKER_MISSING`, Datei existiert weiter.
`[MESS]` Auf einem nicht existierenden Store → `MCO_LOCAL_BETA_STORE_ABSENT` (bereits der Zielzustand).

---

## 4. Aufgabe 2 — die acht Nachweise

Alle acht sind ausgeführt, offline und nativ.

| # | Nachweis | Beleg |
|---:|---|---|
| 1 | Aktivierung über lokale Konfiguration | `[MESS]` `the-configuration-alone-activated-the-beta` |
| 2 | Große Tool-Ausgaben automatisch abgefangen | `[MESS]` 2026 → **734** Bytes |
| 3 | Relevante Ausschnitte sofort | `[MESS]` `svc-003` + `4.0000` im Frame |
| 4 | Originale vollständig wiederherstellbar | `[MESS]` Voll-Restore byte-gleich; Slice **110** Bytes |
| 5 | Store-Limits funktionieren | `[MESS]` `--mode ceiling` (256) → 2026 → 2026, kein Frame |
| 6 | Deaktivierung vor dem nächsten Tool-Ergebnis | `[MESS]` R35/6, beide Richtungen, kein Neustart |
| 7 | Fehler → unverändertes Original | `[MESS]` R35/7 (3 Tests) |
| 8 | **Keine Laborvariablen erforderlich** | `[MESS]` der Kindprozess hat **kein** `MCO_TK12_LAB_ALLOW` |

**Zu Nachweis 8.** Das ist der Unterschied zu R34. Dort setzte der Runner die Laborvariablen sichtbar, und der Nachweis war nicht erfüllbar. Hier setzt der Runner sie **nicht**; der Lauf prüft ausdrücklich, dass die Beta trotzdem zugelassen wird.

### 4.1 Nativer Lauf (Windows, OMP 18.22.0)

`[MESS]` `node scripts/tk14-r35-local-beta-native.mjs --omp <abs>/.runtime/omp/18.22.0/omp.exe`

| Modus | Prüfungen | Bytes |
|---|---|---|
| `enabled` | **13/13** | 2026 → **734**, Restore **110** |
| `disabled` | **6/6** | 2026 → **2026** |
| `ceiling` (`--store-max-bytes 256`) | **10/10** | 2026 → **2026** (Limit greift) |

---

## 5. Aufgabe 3 — Einfrieren

`[MESS]` Alle fünf historischen Digests byte-gleich:

| Ding | Wert |
|---|---|
| R30-Plan | `398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af` |
| R31-Plan | `da124881968b2f80524b769a3646b2cb8b778fe710ef9d4a2daa9826b741cbde` |
| R31-Implementierung | `767bafbea716f559270ac10a1d73d07f1073aee8c4edf4eca8966f1d201e86a3` |
| A5-Plan | `6b27b01f496c33bb15f669356bf92a863b15563a62ed38a22d70365aa7eb7feb` |
| A5-Implementierung | `770d5bf0…` |

`[MESS]` `checkReference()` → `ok: true`. Der A5-Protokoll-Import gelang — das ist der stärkste Einzelbeleg, weil ein einziges geändertes Byte ihn werfen ließe.

**Neuer, getrennter Beta-Stand** — eigener Digest über zehn Dateien:

```
R35_IMPLEMENTATION_DIGEST = 958d75047148136cddd23a8e12113d393182b1b96db938436cf8e9206fa1a867
```

`[QUELLE]` `R35_CODE` in `test/tk14-r35-beta-freeze.test.mjs`: die zwei neuen Beta-Module, die zwei R33-Beta-Module (Einstiegspunkt und Schalter, **nicht** eingefroren), `mco-config`, die zwei R35-Tests, Fixture, nativer Runner, Live-Runner.

`[INFERENZ]` Der Digest ist **getrennt** vom Readiness-Nachweis: er beschreibt die Beta, nicht die historischen Experimente. Keine historische Testaussage wurde umklassifiziert.

---

## 6. Aufgabe 4 — PowerShell: Installation, Nutzung, Deinstallation

> **Die Befehle sind exakt die, die ausgeführt wurden** (bis auf den Live-Test, §6.6).

### 6.1 Voraussetzungen prüfen

```powershell
cd C:\MCO-tk12-windows
node --version                                   # >= 22
node -e "import('./packages/mco-adapter-omp/src/tk14-runtime-pin.js').then(m=>console.log(m.QUALIFIED_OMP_RUNTIMES))"
$omp = "$PWD\.runtime\omp\18.22.0\omp.exe"
Get-FileHash $omp -Algorithm SHA256              # 3987213b… (pinned)
```

### 6.2 Aktivieren

```powershell
# Der Beta-Store. Standard wäre %LOCALAPPDATA%\mco\local-beta\originals;
# ein eigener Pfad ist erlaubt, solange er absolut und nicht der Produktiv-Store ist.
$betaStore = "$env:LOCALAPPDATA\mco\local-beta\originals"

# Die Aktivierung: genau eine Datei, genau zwei Schlüssel.
New-Item -ItemType Directory -Force "$env:APPDATA\mco" | Out-Null
@'
{
  // MCO-V1 local beta. Delete this file to return to the default (off).
  "v1": {
    "enabled": true,
    "mode": "local-beta",
    "betaStoreDir": null
  }
}
'@ | Set-Content -Encoding utf8 "$env:APPDATA\mco\config.jsonc"
```

### 6.3 Den Beta-Store-Pfad prüfen

```powershell
node --input-type=module -e "
import nodePath from 'node:path';
import { defaultOriginalStoreDirectory } from '@mco/core';
import {
  defaultLocalBetaStoreDirectory, sameBetaDirectory, validateLocalBetaStore,
} from './packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
const productive = defaultOriginalStoreDirectory();
const beta = defaultLocalBetaStoreDirectory();
console.log('productive :', productive);
console.log('beta       :', beta);
console.log('valid      :', validateLocalBetaStore(beta));
console.log('same store :', sameBetaDirectory(beta, productive));
"
```

Erwartet: `valid.ok === true`, `same store === false`.

### 6.4 Eine reale Coding-Aufgabe

```powershell
# Der Beta-Einstiegspunkt ist die Extension. Kein Labor, keine Testdatei.
$env:PI_CODING_AGENT_DIR = "$env:LOCALAPPDATA\mco\agent"

omp --extension=C:\MCO-tk12-windows\fixtures\tk14-r35-local-beta-native.ts `
    -p "Read packages/mco-config/src/index.js and quote the default value of v1.mode."
```

Der Agent liest eine große Datei; MCO ersetzt das Ergebnis durch einen Auszug mit `[mco-ref:…]`, und die relevanten Zeilen sind sofort sichtbar.

### 6.5 Gespeicherte Originale wiederherstellen

```powershell
# Der Agent ruft dies selbst auf; ein Mensch kann es genauso:
#   reference  = [mco-ref:<id>:<kind>:<bytes>:<session>:<authority>]
#   ohne Bereich -> das ganze Original
#   mit Bereich  -> startLine/endLine, offset/limit oder chunkId
```

Im Betrieb ist der Aufruf `mco_restore_original` mit `{ "reference": "[mco-ref:…]" }`. Ohne Bereich kommt das vollständige Original zurück, mit `startLine`/`endLine` der Ausschnitt.

### 6.6 Der vorbereitete Live-Test — **nicht ausgeführt**

```powershell
# Bereitet, nicht gestartet. Verweigert ohne Freigabe und ohne Kosten-Anerkenntnis.
node scripts/tk14-r35-local-beta-live.mjs --omp "$PWD\.runtime\omp\18.22.0\omp.exe"
#   -> verdict: NOT_RUN, providerRequests: 0

# Der eine Lauf, wenn er ausdrücklich freigegeben ist (4 Requests Budget):
node scripts/tk14-r35-local-beta-live.mjs `
  --omp "$PWD\.runtime\omp\18.22.0\omp.exe" `
  --i-have-live-release MCO-R35-LIVE-1 `
  --acknowledge-cost --key-present
```

`[MESS]` Der Aufruf ohne Freigabe liefert `NOT_RUN`, `providerRequests: 0`, Exit 2.

### 6.7 Deaktivieren

```powershell
# Im Betrieb, sofort, ohne Neustart:
#   beta.setV1Enabled($false)     -> der nächste tool_result ist das Original
#   beta.setV1Enabled($true)      -> wieder an, derselbe Prozess

# Über die Konfiguration: nächster Start.
@'
{ "v1": { "enabled": false, "mode": "local-beta" } }
'@ | Set-Content -Encoding utf8 "$env:APPDATA\mco\config.jsonc"

# Pro Lauf, ohne die Datei zu ändern:
$env:MCO_V1_ENABLED = 'false'

# Die Datei löschen: der Default ist aus.
Remove-Item "$env:APPDATA\mco\config.jsonc" -ErrorAction SilentlyContinue
```

### 6.8 Vollständige lokale Deinstallation — ohne den Produktiv-Store

```powershell
# 1. Beta aus.
@'{ "v1": { "enabled": false } }'@ | Set-Content -Encoding utf8 "$env:APPDATA\mco\config.jsonc"

# 2. Beta-Store löschen. Der Aufruf verweigert jeden Store ohne Marker und
#    jeden Pfad, der der Produktiv-Store ist oder darunter liegt.
node --input-type=module -e "
import { removeLocalBetaStore } from './packages/mco-adapter-omp/src/tk14-local-beta-entry.js';
console.log(removeLocalBetaStore(process.argv[1]));
" "$env:LOCALAPPDATA\mco\local-beta\originals"

# 3. Das Beta-Elternverzeichnis, falls leer.
Remove-Item "$env:LOCALAPPDATA\mco\local-beta" -Recurse -Force -ErrorAction SilentlyContinue

# 4. Den Produktiv-Store NICHT anfassen. Zur Kontrolle:
Get-ChildItem "$env:LOCALAPPDATA\mco\originals" | Measure-Object
```

`[INFERENZ]` Schritt 2 kann den Produktiv-Store nicht treffen: `validateLocalBetaStore` verweigert ihn, **und** `removeLocalBetaStore` verlangt zusätzlich den Marker, den nur ein Beta-Store hat.

---

## 7. Abnahme

### 7.1 Gezielte Regressionstests

| Datei | Ergebnis |
|---|---|
| `test/tk14-r35-local-beta.test.mjs` | `[MESS]` **27/27** |
| `test/tk14-r35-beta-freeze.test.mjs` | `[MESS]` **7/7** |
| `packages/mco-config/test/config.test.mjs` | `[MESS]` **23/23** |
| native `enabled` / `disabled` / `ceiling` | `[MESS]` 13/13 · 6/6 · 10/10 |

**Angepasste Bestandstests.** `[MESS]` Vier Zusicherungen in `config.test.mjs` pinnten die alte `v1`-Form (`{enabled}`). Sie prüfen jetzt `{enabled, mode, betaStoreDir}` — eine Vertragsänderung, die der Auftrag verlangt. Keine Testaussage wurde umklassifiziert.

### 7.2 Projekt-Gates

| Gate | Ergebnis |
|---|---|
| `node tools/guards/dependency-graph.mjs` | `[MESS]` OK, 5 Pakete, 0 externe Pakete |
| `node tools/guards/toolchain.mjs` | `[MESS]` OK, 333 Dateien, keine API über Node 22.23.4 |
| `node tools/ci/generate-matrix.mjs --check` | `[MESS]` in sync |
| historische Digests (5) | `[MESS]` alle byte-gleich |
| volle Suite `node --test` | `[MESS]` **2155 pass, 0 fail** (338 s; vorher 2120, +35) |
| `node scripts/verify.mjs` | `[MESS]` **OK**: 145 Testfiles über 5 Pakete, **2155 Tests, 0 failed** (540 s, jedes File im eigenen Prozess) |

### 7.3 Plattformmatrix

| Plattform | Status | Grund |
|---|---|---|
| **Windows x64** | **`PASS_NATIVE`** | 13/13 gegen OMP 18.22.0, drei Modi |
| Linux x64 | **`NOT_EXECUTED`** | kein Host in diesem Auftrag |
| macOS (arm64/x64) | **`NOT_EXECUTED`** | dito |

`[QUELLE]` Der Code ist plattformneutral: `node:path` wird je Plattform gewählt, `defaultLocalBetaStoreDirectory` erbt die Layout-Regel des Produktiv-Stores, `canonicalBetaPath` nutzt `realpathSync.native` (auf allen drei Plattformen vorhanden), und die Case-Faltung ist explizit (`win32`/`darwin`).

`[INFERENZ]` **Nicht ausgeführt ist nicht abgenommen.** Ein Linux-/macOS-Lauf braucht OMP 18.22.0 auf dem jeweiligen Host. `APPROVED_PLATFORMS` bleibt `['win32']`; die Beta erbt diese Grenze nicht, weil sie kein TK-12-Gate öffnet — aber sie ist dort auch nicht gemessen.

---

## 8. Verbleibende Blocker

| # | Blocker | Charakter | Wirkung auf die Beta |
|---|---|---|---|
| **L-1** | **Live-Test nicht ausgeführt** | Freigabe + Budget (4 Requests) | Der Live-Nachweis fehlt; der Offline- und Native-Nachweis steht |
| B-1 | Linux/macOS nicht nativ abgenommen | Nachweis | Beta dort nicht freigegeben |
| B-3 | Installation nicht ausgeführt | Der Installer schreibt nur einen Plan | Der Start ist dokumentiert und läuft, aber es gibt kein `omp plugin install` |
| B-4 | Kein Nutzer-UI für den Schalter | Komfort | `setV1Enabled()` ist programmatisch; kein Slash-Command |
| — | **B-2 ist geschlossen** | — | Die Beta braucht keine Laborautorität mehr |

`[INFERENZ]` **B-2 ist keine Grenze mehr.** Das war R34s einziger Blocker und ist der Grund für `READY_FOR_FIRST_LIVE_BETA_TEST`. Was bleibt, ist ein Nachweis (L-1) und drei Komfort-/Plattformlücken.

**Nicht** Blocker: der Canary-Executor (M4), die Benchmarkstudien, F1–F10 aus R29.

---

## 9. Geänderte und neue Dateien

| Datei | Art | Zweck |
|---|---|---|
| `packages/mco-adapter-omp/src/tk12-local-beta-authority.js` | **neu** | Beta-Autorität: Store-Root, Pfadprüfung, Capability, Gate |
| `packages/mco-adapter-omp/src/tk14-local-beta-entry.js` | **neu** | Host-Bindung: Handler, Store, Purge, Löschung |
| `packages/mco-config/src/index.js` | geändert | `v1.mode`, `v1.betaStoreDir`, `V1_MODES`, zwei Env-Keys |
| `packages/mco-config/test/config.test.mjs` | geändert | die neue `v1`-Form, beide Env-Overrides |
| `test/tk14-r35-local-beta.test.mjs` | **neu** | 27 Tests, die acht Nachweise + Grenze |
| `test/tk14-r35-beta-freeze.test.mjs` | **neu** | 7 Tests, fünf Digests + R35-Digest |
| `fixtures/tk14-r35-local-beta-native.ts` | **neu** | nativer Fixture ohne Laborvariablen |
| `scripts/tk14-r35-local-beta-native.mjs` | **neu** | native Abnahme, drei Modi, Produktiv-Store-Fingerabdruck |
| `scripts/tk14-r35-local-beta-live.mjs` | **neu** | der vorbereitete Live-Test, verweigert ohne Freigabe |

Keine Zeile in `tk12-omp-extension.js`, `tk12-reference-adapter.js`, `tk14-mco-v1.js`, `tk12-release-gate.js` oder den vier `selection/`-Dateien.

---

## 10. Was dieser Auftrag nicht getan hat

- **Kein Providerrequest.** Der Live-Test ist vorbereitet und verweigert den Start.
- **Kein Push, Merge, Release, CI-Lauf.**
- **`RELEASE_TRUST_BASIS` nicht angefasst** — nicht importiert, nicht zugewiesen, nicht umgangen.
- **Keine Sicherheitsprüfung abgeschwächt.** Die Beta ist strenger als der Laborpfad in einer Hinsicht (eigener Store, Marker, Containment-Prüfung) und gleich streng in allen anderen (Redaktion, Größenlimit, Restore-Bindung, Session-Isolation).
- **Keine historischen Artefakte verändert** — durch fünf byte-gleiche Digests und einen erfolgreichen A5-Import bewiesen, nicht behauptet.
- **Kein Schreiben in den Produktiv-Store** — durch Pfadprüfung, Marker und eine Vorher-/Nachher-Messung pro Lauf belegt.
