# TK-14 / R33 — MCO-V1 als lokale Opt-in-Beta

**Datum:** 20.11.2026
**Basis:** `bc34758` + Arbeitskopie `/work/mco-tk12-windows`
**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — **unverändert**. Kein Providerrequest, kein Push, Merge, CI oder Release.

**Belegregel.** `[MESS]` in diesem Auftrag ausgeführt · `[QUELLE]` im Quelltext gelesen · `[INFERENZ]` Schlussfolgerung · `[UNBEKANNT]` nicht ausführbar.

---

## 1. Ergebnis

MCO-V1 lässt sich ohne Codeänderung einschalten, im Betrieb ausschalten und fällt bei jedem Fehler auf das unveränderte Original zurück.

| | |
|---|---|
| **Status** | **`READY_FOR_LOCAL_BETA_TEST`** auf **Windows x64**, OMP 18.22.0 |
| Linux / macOS | **`NOT_EXECUTED`** — Code ist plattformneutral, aber nicht nativ abgenommen (siehe §6) |
| Release | **weiterhin `BLOCKED`**. `RELEASE_TRUST_BASIS = null` ist unangetastet. |

Die Beta bleibt ein **Laborweg**: sie braucht `MCO_TK12_LAB_ALLOW` **und** ein isoliertes Home. Das ist keine Abschwächung, sondern die vorhandene Invariante — sie ist der Grund, warum dieser Pfad ohne Release-Freigabe überhaupt existieren darf.

---

## 2. Der entscheidende Befund: warum ein Wrapper und kein Patch

`[MESS]` Die drei Dateien, die M2/M3 natürlicherweise ändern würden — `tk12-omp-extension.js`, `tk12-reference-adapter.js`, `tk14-mco-v1.js` — liegen im `R31_CODE`-Digest. Eine Byteänderung an einer davon ändert `A5_REFERENCE.implementationDigest`.

`[QUELLE]` `A5_REFERENCE` steht **in** `canonicalPlan()` (`scripts/tk14-r31-a5-protocol.mjs:680`), und `planDigest()` hasht `JSON.stringify(canonicalPlan())`. Die Referenz hasht sich damit selbst.

`[MESS]` Probe: ein einzelnes `\n` an `tk14-mco-v1.js` → `implementationDigest` `767bafbe…` → `eedfc2a9…`, und der A5-Referenztest schlägt fehl. Nach dem Zurücksetzen ist der Digest wieder `767bafbe…`.

**Folge:** Diese drei Dateien sind durch den eingefrorenen A5-Plan **mathematisch unveränderlich**. Ein Fixpunkt-Digest lässt sich nicht durch eine Quelltextänderung „aktualisieren" — jede Änderung, die den Digest aktualisiert, ändert den Digest.

Deshalb:

| Was | Wo | Warum dort |
|---|---|---|
| Konfiguration | `packages/mco-config/src/index.js` | nicht digestgebunden |
| Ausschalter-Zustand | `src/tk14-v1-runtime-switch.js` (neu) | nicht digestgebunden |
| Einstiegspunkt + Event-Interception | `src/tk14-v1-beta-entry.js` (neu) | nicht digestgebunden |

`[MESS]` Alle fünf eingefrorenen Digests sind nach der Arbeit **byte-gleich**: R30-Plan `398e5bce…`, R31-Plan `da124881…`, R31-Implementierung `767bafbe…`, A5-Plan `6b27b01f…`, A5-Implementierung `770d5bf0…`.

`[INFERENZ]` Das ist die einzige Bauform, die „keine Veränderungen an R30/R31/A5-Plänen und deren historischen Artefakten" **beweisen** kann statt zu behaupten.

---

## 3. M1 — Konfiguration

`[QUELLE]` `packages/mco-config/src/index.js`: neuer Block

```jsonc
{
  "v1": { "enabled": false }   // Default: aus
}
```

- **Default `false`.** `[MESS]` `validatePolicy({}).v1` → `{enabled:false}`.
- **Opt-in nur explizit.** `[MESS]` `{"v1":{"enabled":true}}` → `true`; `MCO_V1_ENABLED=true` ebenso.
- **Ungültig wird abgewiesen, nie geraten.** `[MESS]` `enabled:"true"` → `v1.enabled must be boolean`; `enabled:1` ebenso; `MCO_V1_ENABLED=yes` → `invalid boolean override`.
- **Unbekannte Schlüssel sind ein Fehler.** `[MESS]` `{"v1":{"minWireModel":1}}` → `unknown key in v1`. Ein dokumentierter Schlüssel, den der Code nicht ehrt, wäre ein gebrochenes Versprechen.
- **Alte Konfigurationen unverändert.** `[MESS]` eine Datei ohne `v1`-Block lädt byte-gleich; `v1` ist dann `{enabled:false}`. Keine neuen Pflichtparameter.

Bewusst **nicht** aufgenommen: `minWireModel`, `maxExcerptBytes`. Das Größenfenster und die Auswahlstrategie sind Produktentscheidungen (`MCO_V1_MIN_BYTES`, `MCO_V1_MAX_BYTES`, `createV1Selection`), und ein Konfigurationsschlüssel, der sie nicht wirklich steuert, wäre eine Attrappe.

---

## 4. M2 — Factory-Anbindung

`[QUELLE]` `packages/mco-adapter-omp/src/tk14-v1-beta-entry.js`:

1. `resolveBetaConfiguration()` liest `loadConfig()` und verlangt **beides**: `v1.enabled === true` **und** `laboratoryEnvironment()`.
2. `createOmpLaboratoryApproval()` liefert die Laborfreigabe. Der Release-Aussteller wird nie gefragt; `RELEASE_TRUST_BASIS` wird nie gesetzt.
3. `installOmpExtension(wrapped, approval, { v1: { enabled: true }, … })` — die **eingefrorene Produktionsfabrik**, unverändert.

Damit gilt:

| Anforderung | Nachweis |
|---|---|
| V1 arbeitet automatisch in der bestehenden `tool_result`-Interception | `[MESS]` 11/11 Integrationstests; `[MESS]` nativ: 4 Handler registriert (`session_start`, `before_agent_start`, `tool_result`, `session_shutdown`) |
| Session-/Workspace-Isolation bleibt | `[MESS]` Subagent → keine Publikation; fremde Session → `MCO_OMP_RESTORE_REFUSED`; zweite Session → fremde Referenz abgelehnt |
| R30/R31/A5 unverändert | `[MESS]` alle fünf Digests byte-gleich |
| Legacy unverändert | `[MESS]` 2105/2105 Tests grün, inkl. der 10 Legacy-V1-Tests |
| Keine heimliche Aktivierung durch Testparameter | `[MESS]` der native Lauf übergibt **keinen** V1-Parameter; nur `config.jsonc` bzw. `MCO_V1_ENABLED` schalten |

**Warum der Proxy nötig ist.** `[QUELLE]` `installOmpExtension` registriert seine Handler über `api.on`. Der Einstiegspunkt umhüllt das Host-Objekt mit einem `Proxy`, der **nur** `on('tool_result')` abfängt; `registerTool`, `getAllTools` und alle anderen Methoden werden mit ihrem echten Empfänger durchgereicht. `[MESS]` Ein Spread (`{...api}`) hätte `getAllTools` verloren — die Registrierungsprüfung der Fabrik wäre fehlgeschlagen, und die Beta hätte nie zugelassen. Deshalb `Reflect.get(target, prop, target)` statt Objektkopie.

---

## 5. M3 — Laufzeit-Rückfall

`[QUELLE]` `src/tk14-v1-runtime-switch.js` + der Handler in `tk14-v1-beta-entry.js`:

```js
const toolResultHandler = async (event, ctx) => {
  if (!v1RuntimeEnabled()) return undefined;   // OMP-Pass-Through
  return delegated.toolResult(event, ctx);
};
```

| Anforderung | Umsetzung | Nachweis |
|---|---|---|
| Ausschalter vor **jedem** `tool_result` | Prädikat im Handler, nicht beim Factory-Aufruf | `[MESS]` R33/5 |
| Deaktivierung stoppt weitere V1-Verarbeitung | `undefined` = OMPs natives Pass-Through | `[MESS]` R33/5 |
| Speicher-/Selektionsfehler → Original | V1-Pfad liefert `status:'unchanged'` → Handler gibt `undefined` | `[MESS]` R33/6: echter Schreibfehler, `referencesPublished===0`, Event unverändert |
| Keine beschädigten Teilinhalte | Publikation nur nach erfolgreicher Speicherung | `[MESS]` R33/6 |
| Keine Cross-Session/-Workspace-Zugriffe | bestehende `deriveStorageId(id, sessionId)`-Bindung + Gate | `[MESS]` R33/7 |
| Kein LLM-Request zum Schalten | reine Prozesszustandsänderung | `[QUELLE]` keine Netzwerkabhängigkeit im Modul |

**Reversibilität ist der Kern.** `[QUELLE]` `admit()` verbraucht eine Einmal-Nonce, `revoke()` ist endgültig. Ein Ausschalter auf dieser Basis könnte nur mit Neustart zurückgenommen werden. Der Schalter lässt den Gate-Zustand deshalb **unberührt** und ändert nur die Weiterleitungsentscheidung. `[MESS]` R33/5: aus → Original, wieder an → nächster Event wird verarbeitet, ohne Neustart.

**Warum nicht das Gate.** `[MESS]` Ein Block im Gate-`status()`/`check()` wurde versucht und **verworfen**: dasselbe Gate trägt auch den Legacy-Kompressionspfad und das Wiederherstellen bereits publizierter Referenzen. Eine Sperre dort hätte „Legacy bleibt unverändert" verletzt. Der Versuch ist vollständig zurückgenommen (`tk12-release-gate.js` byte-gleich).

**Bereits gespeicherte Daten.** Sie bleiben durch die bestehende Isolation geschützt: `deriveStorageId(contentId, sessionId)` bindet jeden Eintrag an die Session, und ein fremder Verweis wird abgewiesen — unabhängig davon, ob der Schalter an oder aus ist. `[MESS]` R33/7.

---

## 6. Abnahme

### 6.1 Integrationstests (offline, deterministisch)

`[MESS]` `node --test packages/mco-adapter-omp/test/tk14-r33-v1-beta.test.mjs` → **11/11**

| # | Kriterium | Test | Ergebnis |
|---:|---|---|---|
| 1 | Default `false` → bisheriges Verhalten | `R33/1` (3 Tests) | ✅ |
| 2 | Explizit aktiviert → große Ausgabe verarbeitet | `R33/2-4` | ✅ |
| 3 | Relevante Informationen sofort | `R33/2-4` (`svc-007/023/041` im Auszug) | ✅ |
| 4 | Vollständiges Original wiederherstellbar | `R33/2-4` (byte-gleich) | ✅ |
| 5 | Laufzeit-Deaktivierung ohne Neustart | `R33/5` (2 Tests) | ✅ |
| 6 | Speicher-/Selektionsfehler → Original | `R33/6` (2 Tests) | ✅ |
| 7 | Session-/Workspace-Isolation | `R33/7` (3 Tests) | ✅ |
| 8 | Nativ, ohne WSL/Docker/VM | §6.2 | ✅ Windows |

### 6.2 Nativer Lauf gegen echtes OMP

`[MESS]` OMP **18.22.0** (`sha256:3987213b…`), Windows x64, Node 24.18.0:

```
node scripts/tk14-r33-v1-beta-native.mjs --omp <abs>/.runtime/omp/18.22.0/omp.exe
```

| Modus | Ergebnis | Bytes |
|---|---|---|
| `config.jsonc` → `v1.enabled: true` | **7/7** | 2026 → **734** (Auszug), Restore **243** |
| `config.jsonc` → `v1.enabled: false` | **2/2** | 2026 → **2026** (unverändert) |
| `MCO_V1_ENABLED=true` | **7/7** | 2026 → **734**, Restore **243** |

Der Lauf übergibt **keinen** V1-Schalter — nur die Konfiguration. `[MESS]` `the-configuration-switched-the-beta-on: true`.

### 6.3 Projekt-Gates

| Gate | Ergebnis |
|---|---|
| `node --test` (voll) | `[MESS]` **2105 pass, 0 fail** (57 s) |
| `node tools/guards/dependency-graph.mjs` | `[MESS]` OK, 0 externe Pakete |
| `node tools/guards/toolchain.mjs` | `[MESS]` OK, 324 Dateien, keine API über Node 22.23.4 |
| `node tools/ci/generate-matrix.mjs --check` | `[MESS]` in sync |
| Eingefrorene Digests | `[MESS]` alle fünf byte-gleich |
| `node scripts/verify.mjs` | `[MESS]` **OK**: 141 Testfiles über 5 Pakete, 2105 Tests, **0 failed** (239 s) — jedes File in einem eigenen Prozess |

**Test-Härtung (nachgezogen).** `[MESS]` Fünf Tests riefen `enterLaboratory()`
und `bootBeta()` **vor** ihrem `try` auf. `bootBeta()` enthält Assertions:
scheiterte es, blieb `MCO_TK12_LAB_ALLOW` gesetzt und hätte die folgenden
Tests desselben Prozesses stillschweigend in ein Labor versetzt — ein grüner
Lauf, der nichts beweist. Ein `withBeta()`-Helfer klammert jetzt Bootstrap
und Cleanup. `[MESS]` Probe mit erzwungenem Bootstrap-Fehler: `PROBE`-Test
grün, beide Laborvariablen nach dem Fehler `undefined`.

### 6.4 Plattformmatrix

| Plattform | Status | Grund |
|---|---|---|
| **Windows x64** | **`PASS_NATIVE`** | 7/7 gegen OMP 18.22.0 |
| Linux x64 | **`NOT_EXECUTED`** | kein Host in diesem Auftrag; `APPROVED_PLATFORMS = ['win32']` |
| macOS (arm64/x64) | **`NOT_EXECUTED`** | dito |

`[INFERENZ]` Der Code ist plattformneutral (`node:path`-Flavour je Plattform, `isolatedRunEnvironment` deckt alle drei Layouts ab), aber **nicht ausgeführt** ist nicht **abgenommen**. Eine reale Abnahme braucht einen OMP-18.22.0-Lauf je Plattform; erst danach darf `APPROVED_PLATFORMS` erweitert werden — und das ist eine Freigabeentscheidung, nicht Teil dieses Auftrags.

---

## 7. Aktivieren und Deaktivieren

### Aktivieren (lokal, Windows)

```powershell
# 1. Konfiguration (Pfad aus dem Installationsplan)
#    %APPDATA%\mco\config.jsonc
'{ "v1": { "enabled": true } }' | Set-Content "$env:APPDATA\mco\config.jsonc"

# 2. Einmalig: Isolation für den Laborweg
$lab = "$env:TEMP\mco-lab-$(Get-Random)"
New-Item -ItemType Directory -Force $lab | Out-Null
$env:PI_CODING_AGENT_DIR = $lab
$env:MCO_TK12_LAB_ALLOW  = 'isolated-local-lab-only'

# 3. Beta laden (die Erweiterung liest die Konfiguration selbst)
omp -e C:\MCO-tk12-windows\fixtures\tk14-r33-v1-beta-native.ts
```

### Deaktivieren

| Weg | Wirkung |
|---|---|
| Im Betrieb: `beta.setV1Enabled(false)` | **sofort**, nächster `tool_result` ist das Original, kein Neustart |
| Konfiguration: `"enabled": false` | nächster Start |
| `MCO_V1_ENABLED=false` | überschreibt die Datei für einen Lauf |
| Datei löschen | Default ist aus |

`[QUELLE]` Ein Deaktivieren ruft **kein** `revoke()`: bereits gespeicherte Originale bleiben bis zum Session-Ende abrufbar, und ein erneutes Einschalten funktioniert ohne Neustart.

---

## 8. Erster lokaler OMP-End-to-End-Test — exakter Befehl

```powershell
cd C:\MCO-tk12-windows
node scripts/tk14-r33-v1-beta-native.mjs --omp "$PWD\.runtime\omp\18.22.0\omp.exe"
```

Erwartung: `"ok": true`, `publishedBytes: 734`, `restoredBytes: 243`, `originalBytes: 2026`.

Varianten: `--disabled` (Default-Pfad), `--via-environment` (`MCO_V1_ENABLED`).

---

## 9. Diff

| Datei | Art | Zeilen |
|---|---|---|
| `packages/mco-config/src/index.js` | geändert | +11 |
| `packages/mco-config/test/config.test.mjs` | geändert | +59 |
| `packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js` | **neu** | 82 |
| `packages/mco-adapter-omp/src/tk14-v1-beta-entry.js` | **neu** | 244 |
| `packages/mco-adapter-omp/test/tk14-r33-v1-beta.test.mjs` | **neu** | 455 |
| `fixtures/tk14-r33-v1-beta-native.ts` | **neu** | 123 |
| `scripts/tk14-r33-v1-beta-native.mjs` | **neu** | 366 |

Keine Zeile in `tk12-omp-extension.js`, `tk12-reference-adapter.js`, `tk14-mco-v1.js`, `tk12-release-gate.js`.

---

## 10. Verbleibende Blocker für eine *nutzbare* Beta

Keiner blockiert den lokalen Test. Jeder blockiert den nächsten Schritt.

| # | Blocker | Warum |
|---|---|---|
| **B-1** | **Linux/macOS nicht nativ abgenommen** | `APPROVED_PLATFORMS = ['win32']`; ein Lauf dort scheitert am Gate, nicht am Code |
| **B-2** | **Laborpfad, kein Produktpfad** | `RELEASE_TRUST_BASIS = null`. Ein Nutzer ohne `MCO_TK12_LAB_ALLOW` bekommt nichts. Die Freigabe ist eine Entscheidung, die dieser Auftrag nicht treffen darf |
| **B-3** | **Installation nicht ausgeführt** | `tk14-r22-install-plan.mjs` liefert `writes:false`; die Registrierung ist geplant, nicht gesetzt |
| **B-4** | **Kein Nutzer-UI für den Schalter** | `setV1Enabled()` existiert programmatisch; ein Slash-Command o. ä. fehlt |
| **B-5** | **`createDurableStore` reicht `maxBytes` nicht durch** | `[MESS]` beim Bau von Test 6 entdeckt. Kein Beta-Blocker (die Beta nutzt den Default), aber eine stille Lücke in der Store-Fabrik |

**Nicht** Blocker: M4 (Canary-Executor), die großen Benchmarkstudien, F1–F10 aus R29.

---

## 11. Was dieser Auftrag *nicht* getan hat

- Kein Providerrequest, kein Live-Test, keine Produktivinstallation.
- Kein Push, Merge, Release, CI-Lauf.
- `RELEASE_TRUST_BASIS` nicht angefasst, keine Release-Konstante auf Produktion gesetzt.
- Keine Sicherheitsprüfung umgangen: die Beta ist **streng enger** als der Laborpfad, weil sie zusätzlich `v1.enabled` verlangt.
- R30/R31/A5-Pläne und ihre Artefakte nicht verändert — durch Digest bewiesen, nicht behauptet.
