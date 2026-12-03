# Entwurf 05 — Laufzeit, Storage, Distribution und CI-Gate

**Ticket:** [#5 Laufzeit, Storage, Distribution und CI-Gate festlegen](https://github.com/mco-research/mco/issues/5)
**Status:** Entwurf (Draft) zur menschlichen Bestätigung. Kein Merge, kein Issue-Kommentar, kein Produktionscode, keine Installation.
**Datum:** 2026-11-10
**Bindende Grundlage:** Der kanonische Entscheidungskommentar **„Verbindliche menschliche Entscheidungen (D1–D6)"** in Issue #2 (<https://github.com/mco-research/mco/issues/2#issuecomment-6771226771>). Dieser Entwurf wiederholt D1–D6 nicht, sondern verweist darauf.

**Evidenz-Konventionen:**
- `[QUELLE]` = direkt belegt mit Pfad + Zeile (Repos) oder Pfad + Abschnitt (Dokumente in diesem Repo).
- `[MESSUNG]` = an diesem Host gemessen (`docs/research/01-environment.md`, `docs/research/03-integration-surfaces.md`).
- `[INFERENZ]` = meine Schlussfolgerung aus den belegten Fakten.
- Externe Quellen sind mit der Quellen-ID (`S…`) aus `docs/research/04-cross-platform.md` §9 referenziert.

---

## 1. Kernentscheidung in einem Absatz

> **Runtime:** TypeScript/Node ≥ 22 als gemeinsame Sprache und Laufzeit-Semantik; der Kern ist **version-agnostisch** (kein `engines`-Zwang, kein Nutzung von Node-APIs oberhalb des von Bun garantierten Kompatibilitätsniveaus). **Node 24 LTS** ist die Referenz- und Entwicklungsversion; **Node 26 LTS** das geprüfte Ziel. **Bun** (OMP) und **Node** (Pi) sind beide一等wertige Hosts — der Kern muss in beiden ohne Build-Schritt laufen.
> **Modulformat:** **ESM** als einziges Format für `mco-core`/`mco-config`/`mco-benchmarks`; **Dual-Publish** (`exports`-Map mit `import`/`require`-Bedingungen) nur für die Adapter-Pakote, weil Bun und Node unterschiedliche Auflösung priorisieren.
> **Storage:** **`node:sqlite`** als Primär-Store hinter einem `OriginalStore`-Interface, **`better-sqlite3` als Drop-in-Fallback**, **dateibasierter Store als Notfallpfad** (immer verfügbar). Interface-Seam in `mco-core`.
> **Config:** `mco-config` — JSON mit Kommentar-Support (JSONC), **eine** Datei, plattformspezifisch abgelegt nach XDG/Apple/Windows-Konventionen, plus **Umgebungsvariablen-Overrides** mit einem einzigen Präfix.
> **Distribution:** **npm-Workspace-Monorepo** als Quelle der Wahrheit; **kein** gebündeltes npm-Paket für OMP (OMP ist ein self-contained Bun-Binary → die Extension muss **gebündelt** werden), **kein** npm-Paket für Pi (Extension-Discovery + Node ≥ 22).
> **CI:** `windows-latest`, `ubuntu-24.04`, `macos-latest`, `macos-15-intel` = **release-blockierend**; `ubuntu-22.04` (glibc-Floor), `ubuntu-24.04-arm`, `windows-11-arm` = **nightly**; `macos-15-intel` **zusätzlich** in jedem PR.
> **Signing/Notarisation:** **kein Release-Gate im MVP** — ehrlich als *bekannte Lücke* dokumentiert, mit der Bedingung, wann sie zum Gate wird.

---

## 2. Runtime-Realität pro Host

### 2.1 Was tatsächlich läuft

| Host | Runtime | Beleg |
|---|---|---|
| **OMP** (`omp/18.18.6`) | **self-contained Bun-Binary** — `omp.exe`, 249.985.024 Bytes, `Bun v1.4.4` im Binary-String, **kein externes Node oder Bun nötig** | `[MESSUNG: docs/research/01-environment.md:119-121]` |
| **Pi** (`0.85.1`) | **Node**, npm global, `engines: {"node": ">=22.19.0"}`; Launcher `C:\Users\researcher\AppData\Roaming\npm\pi{,.cmd,.ps1}` | `[MESSUNG: docs/research/01-environment.md:242-244]` |
| **MCO als eigener Prozess (später)** | Node | `[INFERENZ aus D3/Ticket-Frage]` |
| **CI-Runner** | Node 22.23.4 Default; gecacht 22.23.4 und 24.22.2; npm 10.9.9 auf `windows-2025`, `ubuntu-24.04`, `macos-15-arm64` | `[QUELLE: docs/research/04-cross-platform.md:58-64]` |
| **Dieser Host** | Node **24.18.0** (x64), npm 12.0.2, Bun **nicht** auf PATH (nur in `omp.exe` eingebettet) | `[MESSUNG: docs/research/01-environment.md:293-294, 297]` |

### 2.2 Die Konsequenz für eine gemeinsame Codebasis

**Der Kern muss in zwei Runtime-Dialekten laufen.** Das ist die zentrale Design-Konstante, nicht eine Randbedingung.

| Aspekt | Bun (OMP) | Node (Pi, CLI, CI) | Konsequenz für MCO |
|---|---|---|---|
| Modulauflösung | ESM nativ, `import` von `.ts`/`.js`; CJS-Interop vorhanden | ESM nativ; CJS via `require()` | **ESM als kanonisches Format**, CJS nur als Published-Interop |
| `node:sqlite` | **nicht garantiert** — Bun bringt eigene `bun:sqlite` mit, `node:sqlite` ist in Bun nicht der Standard | verfügbar ab 22.5 (RC), 24.15/25.7 | **Speicher-Backend darf zur Laufzeit variieren** → Interface-Seam zwingend |
| `node:fs`, `node:path`, `node:crypto` | kompatibel | kompatibel | unkritisch |
| Web-Standards (`fetch`, `crypto.subtle`, `structuredClone`) | kompatibel | kompatibel | unkritisch |
| `process.on('SIGTERM')` | — | **auf Windows nie zugestellt** | **Shutdown nie über SIGTERM** (siehe §8) |
| `require()` von ESM | Bun erlaubt es; Node ≥ 22.12 kann ESM aus CJS laden (`require(esm)`), ohne Top-Level-await | | Dual-Publish ist sicher, aber **kein CJS-`require()` eines ESM-Moduls mit Top-Level-await** |
| Native Addons | Node-API-Kompatibilität | Node-API | **kein** natives Addon im MVP |

> **Die harte Schlussfolgerung:** Der Kern darf **keine** Node-API verwenden, die Bun nicht garantiert. Der wichtigste Kandidat ist `node:sqlite` — Bun liefert `bun:sqlite`, das eine **eigene** API hat (`bun:sqlite` ≠ `node:sqlite` in Oberfläche und Verhalten).

> `[QUELLE]` Bun existiert in diesem Repo **nicht** als installierte Runtime — nur als eingebettetes Bun in `omp.exe`. Es gibt auf diesem Host **keine** Bun-Toolchain, mit der wir Bun-Kompatibilität heute überhaupt testen könnten. `[MESSUNG: docs/research/01-environment.md:297]` Das ist eine **Testlücke**, die vor dem OMP-Adapter geschlossen werden muss (siehe §9.3).

**Konsequenz für die Storage-Wahl (§5):** Der Kern darf `node:sqlite` **nicht unbedingt** voraussetzen. Er muss ein Backend wählen, das auf dem konkreten Host verfügbar ist, und das **dateibasierte** Backend muss immer funktionieren.

### 2.3 Runtime-Floor

| Frage | Antwort | Begründung |
|---|---|---|
| **Untergrenze** | **Node ≥ 22** | Pi verlangt `>=22.19.0`; `node:sqlite` existiert ab 22.5; `require(esm)` ab 22.12. `[QUELLE: docs/research/01-environment.md:244; docs/research/04-cross-platform.md:318]` |
| **Referenzversion** | **Node 24 LTS** (Maintenance-LTS seit 2025-10-28, EOL 2028-04-30) | `[QUELLE: docs/research/04-cross-platform.md:155-156]` — und genau die ist auf diesem Host installiert (24.18.0). `[MESSUNG: docs/research/01-environment.md:293]` |
| **Zielversion** | **Node 26 LTS** (Active-LTS seit 2026-10-28, EOL 2029-04-30) | `[QUELLE: docs/research/04-cross-platform.md:156]` |
| **Was NICHT** | keine ungeraden Linien (v20 EOL 2026-04-30, v25 EOL 2026-06-01, v27 Alpha) | `[QUELLE: docs/research/04-cross-platform.md:159-161]` |
| **Linux-Floor** | glibc ≥ 2.34 → Ubuntu 22.04+, Debian 12+, RHEL 9+; **ab Node 25 zusätzlich `libatomic` zur Laufzeit** | `[QUELLE: docs/research/04-cross-platform.md:183-184]` |
| **macOS-Floor** | ≥ 13.5 | `[QUELLE: docs/research/04-cross-platform.md:176-177]` |
| **Windows-Floor** | ≥ Windows 10 / Server 2016 | `[QUELLE: docs/research/04-cross-platform.md:174]` |

### 2.4 Muss der Kern version-agnostisch sein?

**Ja — im Sinne: keine Node-Version-Sonderfälle im Quellcode.**

Konkret heißt das:

1. **Keine Verwendung von APIs, die erst in Node 24+ oder 26+ existieren.** Jede genutzte Built-in-API muss auf **Node 22** funktionieren. Das ist eine **CI-Regel**, kein Kommentar: ein „Node-22-Kompatibilitäts-Check" läuft in der Matrix mit.
2. **Kein `engines`-Feld mit einer engen Untergrenze** in `mco-core`/`mco-config`. Der Kern wird **in** den Host geladen (Bun oder Node) — ein `engines`-Feld würde in einem Bun-Host falsch rot anschlagen. **Stattdessen:** eine `runtime-compat`-Deklaration in `mco-config` (das Format, nicht die Semantik), plus ein **Laufzeit-Check beim Start**, der eine verständliche Meldung gibt.
3. **Node 22 ist der Kompatibilitäts-Floor, Node 24 ist die Entwicklungsversion, Node 26 ist das Testziel.** `[INFERENZ]` Diese Dreiteilung folgt aus: Pi zwingt ≥ 22, der Host hat 24, die CI soll 26 mitprüfen.
4. **Kein `import.meta.resolve`, kein `process.getBuiltinModule` als Fundament**, keine Top-Level-await in CJS-Pfaden.
5. **`node:sqlite` ist versionskritisch** (RC-Status) → der Store wird **nicht** direkt gegen `node:sqlite` gebaut, sondern gegen ein Interface (§5.2).

> **Was NICHT version-agnostisch sein muss:** die **Adapter** (`mco-adapter-omp`, `mco-adapter-pi`) — sie sprechen die jeweilige Agent-API, deren Versionen unabhängig steigen. Sie sind an die installierte Agentversion gebunden und werden gegen **diese** verifiziert (D2: „Alle verwendeten Schnittstellen sind für die installierten Versionen zu verifizieren").

---

## 3. Modulformat (ESM/CJS)

### 3.1 Was die Hosts jeweils unterstützen

| | OMP (Bun 1.4.4) | Pi (Node ≥ 22.19) | Node 24/26 (CLI, CI) |
|---|---|---|---|
| ESM (`.mjs` / `"type":"module"`) | nativ | nativ | nativ |
| `import` einer `.ts`-Datei | **ja** (Bun transpiliert TypeScript nativ) | **ja** (Pi lädt `.ts`-Extensions aus `~/.pi/agent/extensions/*.ts`) | nein (ohne Loader) |
| CJS (`require`) | ja | ja | ja |
| `require()` eines ESM-Moduls | ja | ja ab 22.12 (`require(esm)`) | ja ab 22.12 |
| ESM mit Top-Level-await | ja | ja | ja |

`[QUELLE: docs/research/01-environment.md:210 (OMP-Extensions sind TS/JS-Module), docs/research/01-environment.md:246, 284 (Pi-Extensions sind `*.ts`), docs/research/03-integration-surfaces.md:39-40, 55]`

### 3.2 Entscheidung

| Paket | Format | Begründung |
|---|---|---|
| `mco-core` | **ESM-only** (`"type": "module"`, `exports: {".": "./dist/index.js"}`) | Reiner Kern, keine CJS-Konsumenten im MVP. Node 24 kann ESM aus CJS laden; Bun kann ESM direkt. |
| `mco-config` | **ESM-only** | wie `mco-core` |
| `mco-benchmarks` | **ESM-only** | CLI-Tool, `node dist/cli.js` |
| `mco-adapter-omp` | **Dual-Publish** (`exports` mit `import`/`require`-Bedingungen) | Wird in einen **Bun**-Host geladen, der möglicherweise CJS lädt. |
| `mco-adapter-pi` | **Dual-Publish** | Wird in einen **Node**-Host geladen. |

**Konkrete `exports`-Map für die Adapter:**

```jsonc
{
  "type": "module",
  "exports": {
    ".": {
      "import":  "./dist/index.js",
      "require": "./dist/index.cjs"
    },
    "./package.json": "./package.json"
  }
}
```

### 3.3 Was daraus folgt

- **Kein Default-Export-Zwang.** Named Exports verwenden (`export function compressToolResult(...)`), weil Bun- und Node-ESM-Interop mit `default` bei CJS-Consumenten zu Interop-Fallen führt. `[INFERENZ]`
- **Kein `__dirname`/`__filename`** in ESM-Paketen. Für Pfad-Arbeit ausschließlich `node:path` + `import.meta.url` (oder `node:url`'s `fileURLToPath`). *Regel aus der Quell-Evidenz:* „Never construct paths with string concatenation. `node:path` + `node:url` (`pathToFileURL`) only." `[QUELLE: docs/research/04-cross-platform.md:242]`
- **Der Build erzeugt beide Formate.** Für CJS: `tsc` mit separatem `tsconfig.cjs.json` (`module: commonjs`) in `dist/cjs/`, plus ein `dist/index.cjs`, das auf `./dist/index.js` re-exportiert. Die `exports`-Map zeigt auf `dist/index.cjs`. `[INFERENZ]`
- **Source-Maps und `declaration`** in beiden Formaten.
- **Keine `.ts`-Dateien im veröffentlichten Artefakt** — nur `dist/`. Bun kann `.ts` laden, aber das ist eine Bun-Fähigkeit und darf nicht zur Voraussetzung werden.

### 3.4 Ein Sonderfall: der OMP-Adapter wird **gebündelt**

Siehe §6.3. Kurzfassung: Weil OMP ein **self-contained Bun-Binary ohne externe Node-Installation** ist, `[MESSUNG: docs/research/01-environment.md:121]` darf der OMP-Adapter **nicht** zur Installationszeit aus einem npm-Registry-Paket aufgelöst werden. Die Extension muss den Kern **inline gebündelt** enthalten.

> `[INFERENZ]` Konsequenz: `mco-adapter-omp` wird **nicht** als npm-Paket veröffentlicht, sondern als **Bundle-Artefakt** (`dist/omp-extension.js`, self-contained). Das ist der einzige Punkt, an dem Bun-spezifisches Bundling nötig wird.

---

## 4. Storage für den Original-Store

### 4.1 Die drei Kandidaten

| Option | Natur | Reife | Packaging | Fazit |
|---|---|---|---|---|
| **`node:sqlite`** | in Node eingebaut (`Database` sync, `StatementSync`, `backup()`, `timeout` = busy timeout) | **Stability 1.2 „Release candidate"** (RC seit v24.15/v25.7) | kein Addon, kein Install-Script, **überlebt SEA-Bundling ohne Temp-Datei-Extraktion** | **Primär** |
| **`better-sqlite3` 13.x** | natives Addon, Node-API | stabil | 8 Prebuilds im Tarball (`darwin-arm64/x64`, `linux-x64/arm64`, `linuxmusl-x64/arm64`, `win32-x64/arm64`), **kein `install`/`postinstall`-Script** | **Fallback** |
| **dateibasierter Store** | eigene Dateien | trivial | keine Abhängigkeit | **Notfallpfad** |

`[QUELLE: docs/research/04-cross-platform.md:316-322, 215-219]`

### 4.2 Entscheidung: Reihenfolge und Auswahlregel

```
1. node:sqlite verfügbar?   → verwenden (kein natives Addon, überlebt SEA)
2. sonst better-sqlite3?     → verwenden (Prebuilds decken alle vier Ziele ab)
3. sonst dateibasierter Store → verwenden (immer verfügbar)
```

**Der dateibasierte Store ist kein Fallback für kaputte Implementierungen, sondern der garantierte Notfallpfad.** Er wird **parallel** implementiert und getestet, damit „SQLite ist auf diesem Host nicht verfügbar" (Bun ohne `node:sqlite`!) **kein Feature-Ausfall** ist.

> **Der Bun-Fall ist der wichtigste Grund für den dateibasierten Pfad:** OMP läuft unter Bun 1.4.4. `[MESSUNG: docs/research/01-environment.md:121]` Ob Bun `node:sqlite` anbietet, ist **aus den vorliegenden Quellen nicht belegt** — Bun bringt `bun:sqlite` mit, und `node:sqlite` ist in Bun nicht der dokumentierte Standard. `[INFERENZ]` **Wir können das auf diesem Host nicht testen** (kein Bun installiert). Deshalb ist der dateibasierte Pfad **kein Nice-to-have**, sondern die Absicherung der MVP-Pflicht „OMP **und** Pi" (D3).

### 4.3 Das Interface-Seam

Das Seam liegt in `mco-core` (D6: `mco-core` = „Kompression, Policies, Original-Verwaltung"). `[QUELLE: docs/planning/decision-intake.md:23]`

```
OriginalStore
  put(content: string | Uint8Array, meta: OriginalMeta): Promise<StoreRef>
  get(ref: StoreRef): Promise<string | Uint8Array | undefined>
  delete(ref: StoreRef): Promise<void>
  // OriginalMeta: { kind, toolName?, toolCallId?, sessionId?, createdAt, sizeBytes }
```

**Eigenschaften des Seams:**
- **Kein SQLite-Typ im Interface.** Kein `DatabaseSync`, kein `StatementSync`, kein `sqlite3`-Handle. Wer die konkrete Backendklasse sieht, hat das Interface verlassen.
- **Ein Backend pro Prozess** (Auswahl bei der ersten Benutzung, Ergebnis gecacht).
- **Alle drei Backends müssen denselben Contract-Test-Satz bestehen** (Round-Trip, `get` nach `put`, `delete`, Verhalten bei fehlendem Key, Verhalten bei übergroßem Wert).
- **Der Compressor darf den Store nicht kennen** (siehe Entwurf 03 §9.1): Der Store wird **vor** dem Compressor beauftragt, die Compression-Logik kennt den Store nicht.

### 4.4 Pfadregeln pro OS

| Zweck | Windows | Linux (XDG) | macOS |
|---|---|---|---|
| **App-Daten / Original-Store** | `%LOCALAPPDATA%\<Vendor>\<App>` | `$XDG_DATA_HOME` → `~/.local/share/<app>` | `~/Library/Application Support/<bundle-id>/` |
| **Config** | `%APPDATA%` (Roaming) | `$XDG_CONFIG_HOME` → `~/.config` | `~/Library/Application Support/...` |
| **State/Logs** | `%LOCALAPPDATA%` | `$XDG_STATE_HOME` → `~/.local/state` | `~/Library/Logs/<app>` |
| **Cache** | `%LOCALAPPDATA%` | `$XDG_CACHE_HOME` → `~/.cache` | `~/Library/Caches/<bundle-id>/` |

`[QUELLE: docs/research/04-cross-platform.md:338-346]`

**Implementierungsregeln (verbindlich):**

1. **Eine** `paths.ts` mit Drei-Wege-Switch. **Lazy auflösen** — kein Modul-Ladezeit-Konstante, weil das Tests unmöglich macht und `%LOCALAPPDATA%`-Änderungen unsichtbar bliebe. `[QUELLE: docs/research/04-cross-platform.md:351]`
2. **Nur `node:path` + `node:url`**, keine String-Konkatenation. `[QUELLE: docs/research/04-cross-platform.md:242]`
3. **XDG-Regeln sind MUST-level:** Werte müssen absolut sein; relative/leere werden ignoriert; Verzeichnisse mit Modus 0700. `[QUELLE: docs/research/04-cross-platform.md:348]`
4. **macOS hat kein XDG** — der Default muss `~/Library/...` sein, auch wenn viele CLI-Tools `XDG_*` honorieren, wenn sie explizit gesetzt sind. `[QUELLE: docs/research/04-cross-platform.md:350]`
5. **macOS: niemals Dateien direkt in `Preferences` anlegen.** `[QUELLE: docs/research/04-cross-platform.md:349]`
6. **Nie `node_modules`-Tiefe ausnutzen**; kurzer Installations-Root (z. B. `C:\mco`). `[QUELLE: docs/research/04-cross-platform.md:240]`
7. **`.gitattributes`: `* text=auto eol=lf`** plus `*.node binary`, `*.sqlite binary`, `*.db binary`. `[QUELLE: docs/research/04-cross-platform.md:364]`
8. **Dateinamen nie case-sensitiv vergleichen** (Windows und macOS sind insensitive). `[QUELLE: docs/research/04-cross-platform.md:365]`
9. **Nie auf Verzeichnis-Iterationsreihenfolge verlassen** — explizit sortieren. `[QUELLE: docs/research/04-cross-platform.md:366]`

### 4.5 Die vier Storage-Fallen

#### (a) WAL

- WAL ist eine **dauerhafte** Datenbankeigenschaft; sie überlebt Close/Reopen und gilt danach für alle Prozesse. `[QUELLE: docs/research/04-cross-platform.md:328]`
- **WAL funktioniert nicht über Netzwerk-Dateisysteme.** Wenn `PRAGMA journal_mode=WAL` nicht gewährleistet werden kann, **liefert das Pragma den vorherigen Modus zurück, statt zu fehlschlagen** — man muss **den zurückgegebenen String prüfen**, nicht annehmen, dass es geklappt hat. `[QUELLE: docs/research/04-cross-platform.md:329]`
- Default-Autocheckpoint bei **1000 Seiten**; langlebige Reader blockieren Checkpoints und die WAL wächst. Auf einen nie abgeschlossenen Checkpoint achten. `[QUELLE: docs/research/04-cross-platform.md:331]`
- Die Page-Size ist im WAL-Modus **nicht mehr änderbar**. `[QUELLE: docs/research/04-cross-platform.md:332]`

**MCO-Regeln:**
- WAL **nur** aktivieren, wenn der Rückgabewert `wal` ist; sonst auf dem vorherigen Modus bleiben (kein Fail).
- **Ein** Schreibprozess (Single-Writer-Design) plus **nicht-null `timeout`** (Busy-Timeout). Keine POSIX-Lock-Semantik annehmen — Windows nutzt eine andere Implementierung (`os_win.c`) mit anderen Fehlermodi. `[QUELLE: docs/research/04-cross-platform.md:334]`
- **Vor jedem Shutdown:** `wal_checkpoint(TRUNCATE)`. `[QUELLE: docs/research/04-cross-platform.md:391]`

#### (b) OneDrive / Dropbox / iCloud-Platzhalter

- **Nie** die Datenbank unter einem **synchronisierten Ordner** ablegen — Platzhalter-Dateien sind keine POSIX-Semantik-Dateisysteme, das ist die klassische „my database got corrupted"-Story auf Windows **und** macOS. `[QUELLE: docs/research/04-cross-platform.md:333]`
- Weitere Korruptionsvektoren: kaputtes/fehlendes Locking (Netzwerk-Freigaben, NFS), Umbenennen/Löschen der DB während der Nutzung, Löschen eines Hot Journals, Kopieren der DB **ohne** `-wal`/`-shm`. `[QUELLE: docs/research/04-cross-platform.md:333]`

**MCO-Regel:** Der Original-Store liegt **unter `%LOCALAPPDATA%` / `~/.local/share` / `~/Library/Application Support`** — also **nicht** in `Documents`, `Desktop` oder einem OneDrive-Ordner. Optionaler Config-Pfad **darf** in einem synchronisierten Ordner liegen (dort steht nur JSON), der **Store** nicht.

#### (c) Case-Insensitivity

- Windows: NTFS standardmäßig **case-insensitiv** (POSIX-Semantik opt-in pro Verzeichnis); Microsoft: „Do not assume case sensitivity." macOS: APFS standardmäßig **insensitiv**. `[QUELLE: docs/research/04-cross-platform.md:359]` Linux: sensitiv.
- **Konsequenz:** Der Store-Key muss **case-insensitiv kollisionsfrei** sein. Ein Content-Hash in **Kleinbuchstaben-Hex** ist per Konstruktion case-invariant-frei. `[INFERENZ]` — deshalb: **Hash-IDs immer lowercase-hex.**
- Test-Fixtures mit **gemischten Case-Geschwistern** (`Foo.txt` + `foo.txt`) brechen auf 2 von 3 OS-Familien still — **vermeiden oder gate'n**. `[QUELLE: docs/research/04-cross-platform.md:368]`

#### (d) Die Maximum-Path-Falle auf Windows

- **Windows: 260 Zeichen**, sofern nicht `LongPathsEnabled=1` **und** das Executable-Manifest `longPathAware` deklariert; dann bis 32.767 mit `\\?\`. `[QUELLE: docs/research/04-cross-platform.md:235]`
- Es bittet am härtesten bei `node_modules/.pnpm/...`-Tiefen. `[QUELLE: docs/research/04-cross-platform.md:240]`
- **Rename/Delete einer offenen Datei** schlägt fehl (`EPERM`/`EBUSY`). `fs.rm`/`fs.rmdir` akzeptieren `maxRetries`/`retryDelay` **genau dafür**. `[QUELLE: docs/research/04-cross-platform.md:243, 360]`

**MCO-Regeln:**
- **Kurze Store-Keys** (Hash, keine sprechenden Pfade im Dateinamen).
- **Keine `node_modules`-Nesting-Tiefe** im Installationspfad; Installations-Root kurz halten.
- **Jedes `rename`/`unlink` auf einer möglicherweise offenen Datei läuft über einen Retry-Helper** mit `maxRetries`/`retryDelay`.
- **Kein eigener `.exe`-Build im MVP** → das `longPathAware`-Manifest ist kein Thema für den MVP; es wird erst relevant, wenn MCO selbst eine `.exe` ausliefert (siehe §7.6).

### 4.6 Was genau in den Store geschrieben wird

- **Der Originalinhalt** des Tool-Results, **byteweise**.
- **Metadaten:** Art, Tool-Name, Tool-Call-ID, Session-ID, Erstellungszeitpunkt, Größe.
- **Keine** Inhalte, die als Secret redigiert wurden (siehe Entwurf 03 §7.6) — der Store ist kein Secret-Dump.
- **Keine** Provider-/Manifest-Metadaten.

---

## 5. Wo die Konfiguration liegt und in welchem Format

### 5.1 Ablage

| OS | Pfad | Datei |
|---|---|---|
| Windows | `%APPDATA%\mco\config.jsonc` | Roaming, weil Konfiguration mit dem Benutzer wandern soll |
| Linux | `$XDG_CONFIG_HOME/mco/config.jsonc` → `~/.config/mco/config.jsonc` | XDG |
| macOS | `~/Library/Application Support/mco/config.jsonc` | Apple-Konvention |

`[QUELLE: docs/research/04-cross-platform.md:338-346]`

**Zusätzlich, projektlokal (optional, überschreibt global):** `<cwd>/.mco/config.jsonc` — analog zu OMPs `<cwd>/.omp/config.yml`-Overlay. `[QUELLE: docs/research/01-environment.md:125]` `[INFERENZ]`

### 5.2 Format

**JSONC (JSON mit Kommentaren)** — bewusst gewählt:

| Kandidat | Warum nicht / warum |
|---|---|
| JSON | streng, aber ohne Kommentare; ein Config-Format ohne Kommentare ist bei Betriebsparametern unpraktisch |
| **JSONC** | **Gewählt.** Kommentare erlaubt, tolerant gegenüber trailing commas, ein Parser reicht |
| YAML | OMP nutzt YAML, Pi nutzt JSON — aber YAML braucht eine **zusätzliche Dependency** (yaml/js-yaml) und hat bekannte Typ-Ambiguitäten. Für einen Kern mit möglichst wenigen Dependencies ist JSONC besser. `[INFERENZ]` |
| TOML | braucht Parser; Vorteil ist für MCO nicht relevant |
| `node:sqlite` als Config-Speicher | Overkill und problematisch mit dem Sync-Folder-Verbot |

**Parser:** JSONC muss MCO **selbst** parsen (≈ 60 Zeilen: Kommentar-Stripping außerhalb von Strings + trailing-comma-Toleranz). `[INFERENZ]` Damit bleibt `mco-config` **dependency-frei** — wichtig, weil der Kern in einen self-contained Bun-Binary-Host geladen wird.

### 5.3 Konfigurationsschema (Vorschlag)

```
{
  // --- Kompression ---
  "compress": {
    "enabled": true,             // Default im MVP: Analyse-only (siehe D2)
    "mode": "analyze",           // "analyze" | "apply"  — MVP: "analyze"
    "compressorIds": ["json-array", "log", "diff", "search", "tabular-config", "text-lines"],
    "allowedReversibility": ["lossless", "reversible-lossy"],   // "irreversible" nie
    "minBytes": 0,               // unterhalb → unverändert
    "protectedPatterns": []      // Erweiterung der Protected-Content-Regeln
  },
  // --- Original-Store ---
  "store": {
    "backend": "auto",           // "auto" | "node-sqlite" | "better-sqlite3" | "files"
    "dir": null,                 // null → OS-Default (siehe §4.4)
    "ttlSeconds": null           // null = bis Session-Ende (offen, siehe Entwurf 03 O1)
  },
  // --- Pfade ---
  "paths": { "config": null, "store": null, "logs": null },
  // --- Diagnose ---
  "log": { "level": "info", "payloadPreview": false }
}
```

**Umgebungsvariablen-Overrides** mit **einem** Präfix: `MCO_<PFAD>`, z. B. `MCO_STORE_BACKEND=files`, `MCO_COMPRESS_MODE=apply`. `[INFERENZ]` Vorteil: `mco-config` bleibt ein reines Dateiformat-Modul ohne Prozess-Env-Abhängigkeit; die Env-Auflösung sitzt in einer dünnen Schicht darüber.

**Priorität:** Umgebungsvariable > projektlokale Config > globale Config > Defaults. `[INFERENZ]`

---

## 6. Distribution

### 6.1 Monorepo-Layout

**npm-Workspace-Monorepo** als Quelle der Wahrheit. Kein Turborepo/Nx im MVP (zusätzliche Toolchain-Abhängigkeit ohne Nutzen in dieser Größe). `[INFERENZ]`

```
mco/
├─ package.json                  # workspaces: ["packages/*"]
├─ tsconfig.base.json
├─ .gitattributes                # * text=auto eol=lf
├─ packages/
│  ├─ mco-core/
│  │  ├─ package.json            # name: "@mco/core", type: module
│  │  ├─ src/
│  │  │  ├─ compress/            # Compressor-Registry, Dispatcher
│  │  │  │  ├─ json-array.ts
│  │  │  │  ├─ log.ts
│  │  │  │  ├─ diff.ts
│  │  │  │  ├─ search.ts
│  │  │  │  ├─ tabular-config.ts
│  │  │  │  └─ text-lines.ts
│  │  │  ├─ policy/              # Policy-Parsen, -Validierung
│  │  │  ├─ store/               # OriginalStore-Interface + 3 Backends
│  │  │  ├─ protect/             # Protected-Content-Regeln, Secret-Redaktion
│  │  │  └─ index.ts
│  │  └─ test/
│  ├─ mco-adapter-omp/
│  │  ├─ package.json            # type: module, exports import/require
│  │  ├─ src/index.ts            # default export function (pi: ExtensionAPI)
│  │  └─ bundling/               # Build → self-contained dist
│  ├─ mco-adapter-pi/
│  │  ├─ package.json
│  │  └─ src/index.ts
│  ├─ mco-benchmarks/
│  │  ├─ package.json            # bin: mco-bench
│  │  └─ src/cli.ts
│  └─ mco-config/
│     ├─ package.json
│     └─ src/{paths.ts,jsonc.ts,schema.ts}
├─ fixtures/                     # Byte-Paritäts-Fixtures (Entwurf 03 §10.2)
├─ docs/
└─ .github/workflows/ci.yml
```

**Paketnamen:** Die D6 nennt die **Modulnamen** `mco-core`, `mco-adapter-omp`, `mco-adapter-pi`, `mco-benchmarks`, `mco-config`. `[QUELLE: docs/planning/decision-intake.md:23]` Auf npm sollten sie scoped sein (`@mco/core` etc.), weil unscoped `mco-core` sehr wahrscheinlich vergeben ist — **die Verfügbarkeit der Namen ist noch zu prüfen** (offener Punkt N5).

**Abhängigkeitsregel:** `mco-core` und `mco-config` haben **null Runtime-Dependencies**. Das ist der härteste Hebel: ein dependency-freier Kern lässt sich in jeden Host laden, ohne Install-Skripte, ohne Prebuild-Matrix, ohne Audit-Oberfläche. `[INFERENZ]`

**Abhängigkeitsrichtung (strict, per `dependencies` in den Adaptern):**
```
mco-adapter-omp ─┐
mco-adapter-pi ──┼─→ mco-core ─→ (nichts)
mco-benchmarks ──┤
mco-config ──────┘   (mco-config ist dependency-frei; mco-core darf es optional nutzen)
```

> **Striktheit:** `mco-core` darf **nicht** von `mco-adapter-*` oder `mco-benchmarks` abhängen. `mco-adapter-*` dürfen **nicht** voneinander abhängen. Das ist die technische Form von „gemeinsamer Kern → OMP-Referenz → Pi auf demselben Kern" (D3). `[INFERENZ]`

### 6.2 Was wo veröffentlicht wird

| Artefakt | Publikation | Begründung |
|---|---|---|
| `mco-core`, `mco-config` | npm (public oder private Registry) | Die Pi-Extension braucht den Kern zur Installationszeit. |
| `mco-adapter-pi` | npm | Pi lädt `~/.pi/agent/extensions/*.ts` bzw. ein npm-Paket; `settings.json#packages` existiert bereits als Mechanismus. `[MESSUNG: docs/research/01-environment.md:247, 259]` |
| `mco-adapter-omp` | **kein npm-Paket** — **gebündeltes Artefakt** | Siehe §6.3. |
| `mco-benchmarks` | npm mit `bin` | `mco-bench` als CLI. |

### 6.3 Wie eine OMP-Extension den Kern konsumiert

**Der Kern wird in die Extension gebündelt.** Begründung:

- OMP ist ein **self-contained Bun-Binary**; es gibt **kein externes Node und kein externes Bun**. `[MESSUNG: docs/research/01-environment.md:121]`
- Eine OMP-Extension ist ein **TS/JS-Modul mit `default export function (pi: ExtensionAPI)`**. Discovery-Wurzeln: `<cwd>/.omp/extensions` und `~/.omp/agent/extensions`; außerdem `--extension/-e <file>`, `--hook <file>` (Alias), `--plugin-dir`. `[QUELLE: docs/research/01-environment.md:210]`
- Eine Extension, die zur Laufzeit `import("@mco/core")` auflöst, setzt voraus, dass `node_modules` neben der Extension existiert. Bei einem self-contained Binary ist das **fragil** und plattformabhängig.

**Bündelungs-Anforderungen:**
1. **Single-File-Bundle** mit **keinem** dynamischen `import()` von Workspace-Paketen.
2. **Keine nativen Addons** (kein `.node`) — sonst müsste zur Laufzeit in eine echte Datei materialisiert werden, was für Bun nicht der dokumentierte Pfad ist. `[QUELLE: docs/research/04-cross-platform.md:197]`
3. **Keine Top-Level-await** im Bundle (CJS-Kompatibilität).
4. **Deterministische Bundle-Reihenfolge**, damit zwei Builds desselben Commits identische Bytes ergeben (Reproduzierbarkeit der Benchmarks). `[INFERENZ]`
5. **Die Bundle-Größe ist Teil des Benchmarks**, nicht nur eine Build-Metrik: Jedes Byte im Bundle wird bei jedem OMP-Start geladen.

**Welcher Bundler?** *Offener Punkt N1* — siehe §11. Die Constraint-Liste ist: ESM-Eingang, einzelne Datei, kein dynamischer Import externer Pakete, deterministische Ausgabe, keine nativen Addons, Cross-Platform.

### 6.4 Wie Pi den Kern konsumiert

- **Extension-Discovery:** `~/.pi/agent/extensions/*.ts`, `*/index.ts`, `.pi/extensions/*`. `[QUELLE: docs/research/03-integration-surfaces.md:55]`
- **Node ≥ 22.19.0** ist Pflicht. `[MESSUNG: docs/research/01-environment.md:244]`
- **Paketmechanismus existiert und funktioniert:** `settings.json` hat `"packages": ["git:github.com/DietrichGebert/ponytail"]` — ein echtes Drittanbieter-Extension-Paket, das den Plugin-Pfad belegt. `[MESSUNG: docs/research/01-environment.md:247, 259]`
- **Pi-Erweiterungen können `.ts` laden** → der Kern darf entweder als `.ts`/`.js` neben der Extension liegen oder als npm-Abhängigkeit aufgelöst werden.
- **Wichtig:** Pi persistiert `tool_result`-Rewrites in die Session-JSONL. `[MESSUNG: docs/research/03-integration-surfaces.md:166, 227]` Der MCO-Adapter für Pi **muss** das Original **vor** dem Patch in den eigenen Store schreiben — sonst ist das Original unwiederbringlich verloren. Das ist eine harte Anforderung aus der Qualitätsinvariante „sicherer Original-Fallback". `[INFERENZ]`

> **Konflikt mit dem „nur Analyse"-Modus (D2):** Im Analyse-Modus wird **nichts** gepatcht — dann entsteht kein Verlustproblem. Der Store-Pfad wird erst im `apply`-Modus relevant. Beide Modi nutzen denselben Code; nur der `apply`-Modus schreibt.

### 6.5 Der eigene Prozess (später)

- **Eigener Node-Prozess**, gestartet als CLI. Distribution als **npm-Paket** und optional als **Node-SEA-Binary** pro Ziel.
- **SEA-Regeln, falls es je dazu kommt:** pro Ziel auf **demselben** Runner bauen; bei Cross-Assembly müssen `useCodeCache` und `useSnapshot` **aus** sein, sonst crasht das Ergebnis auf dem Ziel; das injizierte Script muss **vorgebündelt** sein (nur Built-ins ladbar); Native Addons können nicht aus dem SEA-VFS geladen werden. `[QUELLE: docs/research/04-cross-platform.md:190-197, 209]`
- `vercel/pkg` ist deprecated und archiviert → **nicht** verwenden. `[QUELLE: docs/research/04-cross-platform.md:200]`
- **Ein gebautes Binary ist kein Beweis, dass es läuft.** Cross-gebaute Artefakte müssen **auf dem Ziel-OS ausgeführt** werden. `[QUELLE: docs/research/04-cross-platform.md:209, 470]`

> **Für den MVP ist der eigene Prozess NICHT erforderlich.** D2: native Extensions für OMP und Pi, primär `tool_result`; HTTP-Proxy außerhalb des MVP. Der eigene Prozess wird erst relevant, wenn Kompression „außerhalb" des Agentenprozesses gebraucht wird (Speicher-Druck, gemeinsamer Store über Agents hinweg).

### 6.6 `mco-benchmarks` — Rolle

- **CLI** (`mco-bench`), die Fixtures gegen die Kompressoren laufen lässt und **reproduzierbare** Ergebnisse ausgibt (Invariante „reproduzierbare Benchmarks").
- **Jeder Lauf protokolliert:** Commit, Policy-Version, Kompressor-Version, Fixture-Hash, Node-Version, Plattform, Ergebnis-Hash. Ohne diese Felder sind Läufe nicht vergleichbar.
- **Keine Benchmark-Zahlen aus Headroom oder Fermat übernehmen** — Headrooms eigene Latenzangaben widersprechen sich (0,21 ms p50 vs. 189 ms p50 bei 10,2K Tokens, v0.3.7), und der Proof-Table ist „reproducible but synthetic". `[QUELLE: docs/research/02-headroom-fermat.md:338-345]`

---

## 7. CI-Matrix

### 7.1 Die Matrix (verbindlicher Vorschlag)

Ausgangspunkt ist die in `docs/research/04-cross-platform.md` §1.4 vorgeschlagene Matrix. `[QUELLE: docs/research/04-cross-platform.md:79-137]` Die D3-Pflicht (`windows-latest`, `ubuntu-latest`, `macos-latest`, ggf. Intel-Mac) ist erfüllt. `[QUELLE: docs/planning/decision-intake.md:20]`

| Runner-Label | Arch | Repräsentiert | Node-Versionen | Gate | Schedule |
|---|---|---|---|---|---|
| **`windows-latest`** (Windows Server 2025) | x64 | Windows x64 | 22.x, 24.x | **release-blockierend** | jeder PR |
| **`ubuntu-24.04`** | x64 | Linux x64 (glibc 2.39) | 22.x, 24.x | **release-blockierend** | jeder PR |
| **`macos-latest`** (macOS 26, arm64) | arm64 | macOS ARM64 | 22.x, 24.x | **release-blockierend** | jeder PR |
| **`macos-15-intel`** | x64 | macOS x64 (**Experimental**-Tier) | 22.x, 24.x | **release-blockierend** | jeder PR |
| `ubuntu-22.04` | x64 | glibc-Floor (2.35) | 22.x | nightly | `cron` |
| `ubuntu-24.04-arm` | arm64 | Linux ARM64 (später) | 22.x | nightly, `continue-on-error` | `cron` |
| `windows-11-arm` | arm64 | Windows ARM64 (später) | 24.x | nightly, `continue-on-error` | `cron` |

**Node-Versionen:** Die Matrix im Research-Vorschlag nutzt `node: [24.x, 26.x]`. `[QUELLE: docs/research/04-cross-platform.md:117]` **Hier wird abweichend `[22.x, 24.x]` vorgeschlagen**, weil 22 der Kompatibilitäts-Floor ist (§2.3) und Pi `>=22.19.0` verlangt. **26.x wird in einer eigenen Nightly-Zeile** (nicht release-blockierend) geprüft, solange 26 erst seit 2026-10-28 Active-LTS ist. `[INFERENZ]`

**Matrix-Regeln:**
1. **`fail-fast: false`** — ein fehlschlagendes OS darf die anderen nicht verdecken. `[QUELLE: docs/research/04-cross-platform.md:140]`
2. **Distribution-Versionen pinnen, nie `-latest`**, für die Floor-Checks; `-latest` nur, wo man früh Breaks finden will. `[QUELLE: docs/research/04-cross-platform.md:141]`
3. `macos-15-intel` und `macos-26-intel` sind für Node-Arbeit austauschbar; `macos-15-intel` bevorzugen (älteres macOS, vermeidet macOS-26-Toolchain-Drift). `[QUELLE: docs/research/04-cross-platform.md:142]`
4. `windows-11-arm` und `ubuntu-24.04-arm` als `continue-on-error: true`, bis ARM64 ein erklärtes Ziel ist — sie kosten nichts und liefern Signal. `[QUELLE: docs/research/04-cross-platform.md:143]`
5. **Auf Windows ist die Default-Shell `pwsh`, nicht bash.** Entweder `defaults.run.shell: bash` auf Workflow-Ebene — oder besser: **jeder Schritt ist `node …`**. Logik in `node scripts/foo.mjs`, keine `cmd`-vs-bash-Quoting-Differenzen, keine `/`-only-Pfad-Literale. `[QUELLE: docs/research/04-cross-platform.md:65-66, 144]`
6. **macOS x64 wird auf jedem PR laufen** (es ist das fragile Ziel). `[QUELLE: docs/research/04-cross-platform.md:182, 564]`

### 7.2 Kosten und Limits

- Matrix-Limit **256 Jobs pro Workflow-Lauf**; Free-Plan **20 parallele Jobs, max. 5 parallele macOS-Jobs** → eine 6-Zeilen-Matrix **wartet** auf macOS (echte Wall-Clock-Kosten, kein Fehler). `[QUELLE: docs/research/04-cross-platform.md:71]`
- **macOS kostet ~10× Linux** (macOS $0.062/min gegen Linux x64 $0.006/min). `[QUELLE: docs/research/04-cross-platform.md:75]`
- Pro Job max. 6 h, Workflow max. 35 Tage. `[QUELLE: docs/research/04-cross-platform.md:72]`

> `[INFERENZ]` Deshalb: `macos-15-intel` auf **jedem PR** (nicht nightly), aber die **macOS-26-Intel**-Variante **nicht** zusätzlich — sie wäre redundant. Und die Floor-/ARM-Zeilen ausschließlich nightly.

### 7.3 Die „Server-Runner ist kein Windows-Client-Nachweis"-Lücke

**Das Problem, wörtlich:** D3 stellt fest: „Ein Server-Runner ist kein Nachweis für die Unterstützung von Windows-10/11-Clients." `[QUELLE: docs/planning/decision-intake.md:20]` D3 fordert Windows **10/11** x64. `windows-latest` ist **Windows Server 2025**. `[QUELLE: docs/research/04-cross-platform.md:43]`

**Was der Server-Runner außerdem nicht abdeckt** (belegt):
- **Windows-Runner laufen als Administrator mit deaktiviertem UAC** — CI reproduziert das Verhalten von Endnutzer-Rechten/Firewall **nicht**. „Treat Windows-specific UX as untestable in CI beyond code paths." `[QUELLE: docs/research/04-cross-platform.md:67]`
- **Windows 10 ist EOL (2025-10-14)**, wird von Node (≥ Win10) und `uv` (≥ Win10) aber weiterhin unterstützt. `[QUELLE: docs/research/04-cross-platform.md:480, 550]`
- **`windows-11-arm`** existiert und ist GA, ist aber **nicht** `windows-latest`. `[QUELLE: docs/research/04-cross-platform.md:52]`

**Konkrete Mitigation — vier Ebenen:**

| Ebene | Maßnahme | Beleg/Basis |
|---|---|---|
| **M1 — Code-Pfad-Abdeckung im PR** | Ein Windows-Job, der die **plattformspezifischen Codepfade** explizit ausführt: Pfad-Längen-Berechnung, `EPERM`-Rename-Retry, Shutdown-Pfad, Case-Insensitivity-Kollision, `node:sqlite`-PRAGMA-Rückgabewert. Das ist die im Research-Vorschlag benannte `scripts/smoke-windows.mjs` („path length, EPERM rename, shutdown path"). | `[QUELLE: docs/research/04-cross-platform.md:133-134]` |
| **M2 — Manuelle Client-Matrix (dokumentiert, wiederkehrend)** | Eine gepflegte Checkliste, die auf **echten Windows-10- und Windows-11-x64-Clients** (nicht Server) manuell durchlaufen wird: Extension laden, Tool-Result komprimieren, Original wiederherstellen, Store schreiben, Bypass, Shutdown. Ergebnis wird **protokolliert** (Datum, OS-Build, Node-Version, Ergebnis). **Ein Server-Job ersetzt das nicht.** | `[INFERENZ]`, gestützt durch `[QUELLE: docs/research/04-cross-platform.md:67]` |
| **M3 — Selbstgehosteter Windows-Client-Runner (optional, Phase 2)** | Ein **eigener** Windows-10/11-x64-Runner (self-hosted) als Matrix-Zeile. Das eliminiert die Lücke. **Nicht MVP** — es braucht eine Windows-Maschine und Wartung. | `[INFERENZ]` |
| **M4 — Ehrliche Dokumentation** | README/Install-Doku sagt explizit: „Windows 10/11 x64 ist supported; CI-Freigabe erfolgt auf Windows Server 2025 x64; Client-Verhalten unter Windows 10 und 11 ist durch eine manuelle Matrix abgedeckt." **Kein Claim, der die Lücke verdeckt.** | `[INFERENZ]` |

> **Ehrliche Einordnung:** M2 ist im MVP die **einzige** Abdeckung für echte Windows-Clients. Sie ist **manuell, nicht automatisiert**, und das ist eine **bekannte, akzeptierte Lücke**, die dokumentiert wird — nicht eine Behauptung, die CI leisten kann. *Ein Server-Runner ist kein Windows-Client-Nachweis* heißt: **behaupten** kann man es nicht; **manuell nachweisen** kann man es.

### 7.4 macOS x64: die Experimental-Tier-Absicherung

**Das Risiko:** Node führt macOS x64 als **Experimental**. Tier-Definition: „May not compile or test suite may not pass… **Test failures on experimental platforms do not block releases.**" Die eigene Node-Projekt-Empfehlung: „For production applications, run Node.js on supported platforms only (Tier 1 or 2)." `[QUELLE: docs/research/04-cross-platform.md:177-181]`

> **Konsequenz, die man nicht übersehen darf:** Weil macOS x64 bei Node ein Experimental-Tier ist, **blockiert ein Fehlschlag dort upstream-seitig kein Release** — die MCO-CI muss das explizit umkehren, sonst fällt das Ziel stillschweigend weg.

**Absicherung (verbindlich):**

1. **macOS x64 ist bei MCO release-blockierend**, obwohl es bei Node Experimental ist. `[INFERENZ]`
2. **Gepinnte Node-Patch-Version** für macOS x64 (kein `latest`). `[QUELLE: docs/research/04-cross-platform.md:182]`
3. **`macos-15-intel` läuft in jedem PR.** `[QUELLE: docs/research/04-cross-platform.md:182]`
4. **Dokumentierte Abweichung:** README nennt das Experimental-Tier und dass der Node-Projekt „test failures on experimental platforms do not block releases" — MCO hebt das für dieses Ziel bewusst auf. `[QUELLE: docs/research/04-cross-platform.md:181]`
5. **Der macOS-Build-Host muss das älteste unterstützte macOS sein** (relevant bei PyInstaller/Nuitka; für Node-Builds gilt: `macos-15-intel` ist bereits das ältere Ziel). `[QUELLE: docs/research/04-cross-platform.md:282]`
6. **Ein „Experimental"-Ziel darf nicht stillschweigend verrotten** — es wird im selben PR wie jedes andere Ziel gepflegt. `[INFERENZ]`
7. **Strategisches Restrisiko:** macOS 26 ist die letzte Intel-Version; macOS 27 ist die letzte mit Rosetta — danach laufen Intel-only-Binaries auf Apple Silicon nicht mehr. Native `arm64`-Builds sind daher Pflicht; `arm64`-unter-Rosetta ersetzt das macOS-x64-Ziel **nicht**. `[QUELLE: docs/research/04-cross-platform.md:16, 460, 469]`

### 7.5 Portable Test-Suite vs. OS-spezifische Smoke-Tests

**Portabler Teil (läuft auf jedem Runner, plattformunabhängig):**

| Testblock | Inhalt |
|---|---|
| **Kompressor-Byte-Parität** | alle Fixture-Gruppen (Entwurf 03 §10.2) |
| **Round-Trip / Idempotenz / Determinismus** | je Compressor |
| **Protected-Content-Invarianten** | IDs, Stack-Trace-Kern, Test-Fehler, Diff-Header, Pfade, Zeilennummern, Secret-Redaktion, Instruktionsblöcke |
| **Fail-Safe** | erzwungener Wurf → Original |
| **Admissibilität** | keine Klasse I; keine Protected-Content-Verletzung |
| **Policy-Parsing** (JSONC) | inkl. Kommentar- und Trailing-Comma-Fälle |
| **Store-Contract** | derselben Test-Satz gegen **alle drei** Backends (`node:sqlite`, `better-sqlite3`, Dateien) |
| **Config-Auflösung** | Prioritätsregeln, Env-Overrides, OS-Default-Pfade (mit injiziertem `HOME`/`APPDATA`/`XDG_*`) |
| **Adapter-Contract** | gemeinsame Contract-Tests für OMP- und Pi-Adapter (D3: „gemeinsame Adapter-Contract-Tests") |
| **Toolchain-Guard** | Check, dass keine API oberhalb Node 22 verwendet wird |

**OS-spezifische Smoke-Tests (je Runner):**

| Smoke-Test | Windows | Linux | macOS |
|---|---|---|---|
| Pfad-Auflösung & OS-Default-Verzeichnisse | ✅ | ✅ | ✅ |
| **Pfad-Länge / MAX_PATH** | ✅ | — | — |
| **Rename/EPERM-Retry** auf offene Datei | ✅ | — | — |
| **Case-Insensitivity-Kollision** | ✅ | — | ✅ (APFS) |
| **SQLite-WAL-Pragma-Rückgabewert prüfen** | ✅ | ✅ | ✅ |
| **Single-Writer-/Busy-Timeout-Verhalten** | ✅ | ✅ | ✅ |
| **Store-Pfad nicht in einem Sync-Ordner** | ✅ (OneDrive-Standardpfad) | ✅ | ✅ (iCloud) |
| **Shutdown-Pfad** (bounded, idempotent) | ✅ | ✅ | ✅ |
| **glibc-Floor / `libatomic`** | — | ✅ (`ubuntu-22.04`) | — |
| **`~/Library`-Pfade, quarantine-freier Lauf** | — | — | ✅ |
| **Line-Ending-Normalisierung** (CRLF/LF) | ✅ | ✅ | ✅ |

> **Hinweis:** `fs.watch` wird für den MVP **nicht** benötigt; falls doch, gilt chokidar v6 + enge Scopes + **Full-Rescan** bei Overflow/`EPERM` — und der Watcher ist **nie** die Quelle der Wahrheit. `[QUELLE: docs/research/04-cross-platform.md:398-402]`

### 7.6 Release-Gate-Definition

**Ein Release ist blockiert, wenn:**
1. eine der vier Pflichtzeilen (`windows-latest`, `ubuntu-24.04`, `macos-latest`, `macos-15-intel`) fehlschlägt, oder
2. ein Byte-Paritäts-Gate fehlschlägt, oder
3. ein Protected-Content-Gate fehlschlägt, oder
4. ein Fail-Safe-Gate fehlschlägt, oder
5. der Adapter-Contract-Test für OMP **oder** Pi fehlschlägt.

**Nightly-Zeilen (`ubuntu-22.04`, `ubuntu-24.04-arm`, `windows-11-arm`) blockieren kein Release**; sie sind Frühwarnung. `continue-on-error: true` für die ARM-Zeilen, bis ARM64 ein erklärtes Ziel ist. `[QUELLE: docs/research/04-cross-platform.md:143]`

---

## 8. Plattformfremde Prozess-Semantik (das, was die CI-Matrix nicht fängt)

Diese Punkte gehören in den MVP, weil sie **Korrektheits**- und nicht Komfortfragen sind.

| # | Falle | Regel |
|---|---|---|
| P1 | **Windows hat keine Signale.** `SIGINT`/`SIGTERM`/`SIGKILL` via `process.kill` → **unbedingte Beendigung**. libuv: Watcher für `SIGILL, SIGABRT, SIGFPE, SIGSEGV, SIGTERM, SIGKILL` werden auf Windows **nie** empfangen. `SIGHUP` wird erzeugt, wenn das Konsolenfenster geschlossen wird — mit **~10 s** bis zur unbedingten Beendigung. `[QUELLE: docs/research/04-cross-platform.md:385-387]` | **Shutdown nie als „SIGTERM behandeln" ausdrücken** (auf Windows ein No-op). **Kontrollkanal** nutzen: Loopback-/IPC-„shutdown"-Request, geerbte Named Pipe oder explizites `mco stop`. `SIGHUP`/`SIGBREAK` unter Windows als Best-Effort-Extra, `SIGINT`/`SIGTERM` unter POSIX. Shutdown-Pfad **idempotent und begrenzt (< ein paar Sekunden)**. `[QUELLE: docs/research/04-cross-platform.md:388-392]` |
| P2 | **Nie `0.0.0.0`/`::` binden** — Wildcard-Bind löst unter Windows den Firewall-Dialog aus; **Nicht-Admin-Benutzer bekommen eine Block-Regel, selbst wenn sie „Allow" klicken.** `[QUELLE: docs/research/04-cross-platform.md:406-407]` | Nur `127.0.0.1` (optional `::1`). Der MVP bindet **gar nichts** (kein HTTP-Proxy). |
| P3 | **Windows-Env ist case-insensitiv**, Node sortiert Env-Keys lexikografisch und übergibt **nur den ersten Treffer** → `PATH` und `Path` im selben Objekt ist ein echter Bug. Bei gesetztem `env` **ohne** `PATH` fällt Unix auf `/usr/bin:/bin` zurück, Windows nutzt `process.PATH`. `[QUELLE: docs/research/04-cross-platform.md:379-380]` | **Immer `process.env` mergen**, nie ein frisches Env-Objekt bauen. |
| P4 | **`.bat`/`.cmd` sind unter Windows nicht per `execFile` startbar.** Auf Windows ist eine `.js`-Datei ohne Interpreter nicht ausführbar → immer den Interpreter (`process.execPath` für Node) **plus** Skriptpfad spawnen. `[QUELLE: docs/research/04-cross-platform.md:378, 381]` | Keine Shell-Skripte in der MCO-Logik. **Nie POSIX-Shell-Abhängigkeit** (`grep`/`sed`/`fork`/`chmod`/Symlinks) — Endnutzer haben keine Bash. `[QUELLE: docs/research/04-cross-platform.md:457]` |
| P5 | **Proxy-Konfiguration:** Node ≥ 22.21/24.5 unterstützt `--use-env-proxy` / `NODE_USE_ENV_PROXY=1` (Stability 1.1), liest aber **nicht** den Windows-WinINET/WinHTTP-Systemproxy aus der Registry. `[QUELLE: docs/research/04-cross-platform.md:409]` | Im MVP irrelevant (kein Netzwerk-Client). Für später: Proxy-Konfiguration **explizit** machen. |
| P6 | **Service/Daemon-Installation** — auf Windows braucht ein Dienst das SCM-Protokoll (Shim nötig), macOS braucht `launchd`, Linux `systemd` (mit `loginctl enable-linger` für Logout-Survivability). `[QUELLE: docs/research/04-cross-platform.md:412-420]` | **Empfehlung: Vordergrund-CLI, kein OS-Service.** Drei getrennte Implementierungen, falls je nötig. `[QUELLE: docs/research/04-cross-platform.md:420]` |

---

## 9. Build- und Test-Toolchain

### 9.1 Was auf dieser Maschine vorhanden ist

| Werkzeug | Status |
|---|---|
| Node | **24.18.0** (x64) ✅ `[MESSUNG: docs/research/01-environment.md:293]` |
| npm | **12.0.2** ✅ `[MESSUNG: docs/research/01-environment.md:294]` |
| pnpm | **nicht installiert** ❌ `[MESSUNG: docs/research/01-environment.md:295]` |
| corepack | **0.35.0** ✅ `[MESSUNG: docs/research/01-environment.md:296]` |
| Bun | **nicht auf PATH** — nur eingebettet in `omp.exe` (v1.4.4) ❌ `[MESSUNG: docs/research/01-environment.md:297]` |
| TypeScript-Compiler (`tsc`) | **nicht vorhanden** ❌ |
| Test-Runner | **nicht vorhanden** ❌ (Node bringt einen eingebauten Test-Runner mit — `node:test` — der **ohne Installation** nutzbar ist) |
| Bundler | **nicht vorhanden** ❌ |
| Git | 2.51.0 ✅ |
| gh | 2.97.0 ✅ |

### 9.2 Was installiert werden müsste — **blockiert pending approval**

Die Erlaubnisgrenzen dieser Sitzung verbieten Installationen ausdrücklich. `[QUELLE: docs/planning/decision-intake.md:32]`

| # | Paket | Zweck | Blockiert? |
|---|---|---|---|
| I1 | `typescript` (dev) | `tsc` für Build, `tsc --noEmit` für Typprüfung | **Ja — Freigabe nötig** |
| I2 | `vitest` **oder** `node:test` | Test-Runner. **`node:test` ist eingebaut und braucht 0 Installationen** → **bevorzugt**, um die Installationsabhängigkeit klein zu halten. `[INFERENZ]` | node:test: **nein**; vitest: **ja** |
| I3 | Bundler (`esbuild` **oder** `rollup` **oder** `bun build`) | OMP-Extension-Bundle | **Ja — Freigabe nötig** (und siehe N1) |
| I4 | `better-sqlite3` (optional runtime) | Fallback-Store-Backend | **Ja — Freigabe nötig**; hat Prebuilds, kein Install-Script, aber npm-Publish des Pakets erfordert die Dependency im Lockfile |
| I5 | Lint/Format | optional | **Ja** |

> **Ehrlicher Status:** Der MVP-Kern ist so gebaut, dass er mit **TypeScript + `node:test`** allein auskommt. **`node:sqlite` ist eingebaut**, der dateibasierte Store ist dependency-frei, `mco-config` parst JSONC selbst. **Die einzigen echten Installationen sind `typescript` und ein Bundler** — und der Bundler wird erst für die OMP-Extension gebraucht, nicht für den Kern.

> **Klarstellung zu npm-Skript-Gating:** `better-sqlite3` hat **kein** `install`/`postinstall`-Script, also ist die npm-11-Install-Script-Allowlist für diese Dependency unkritisch. `[QUELLE: docs/research/04-cross-platform.md:219]`

### 9.3 Testlücken, die ehrlich benannt werden müssen

| Lücke | Warum sie existiert | Mitigation |
|---|---|---|
| **Keine Bun-Laufzeit auf diesem Host** → Bun-Kompatibilität des Kerns ist heute **nicht** testbar | Bun ist nur in `omp.exe` eingebettet, nicht auf PATH. `[MESSUNG: docs/research/01-environment.md:297]` | Bun-Kompatibilität wird **im OMP-Adapter-Test** implizit geprüft (der Adapter läuft ja in Bun). Zusätzlich: eine **Node-22-Kompatibilitätszeile** in der Matrix als Proxy für „keine API oberhalb Node 22". `[INFERENZ]` |
| **`node:sqlite` in Bun unbekannt** | aus den Quellen nicht belegt | dateibasierter Store als garantierter Pfad (§4.2) |
| **Windows-Client-Evidenz** | Server-Runner ≠ Client (§7.3) | manuelle Matrix M2, ehrlich dokumentiert |
| **Kein Windows-10-Client in CI** | Windows 10 ist EOL; `windows-latest` = Server 2025 | manuelle Matrix M2 |
| **Pi ist aktuell nicht funktionsfähig** (tote `localhost:2099`, Schlüssel `M005` abgelehnt) | `[MESSUNG: docs/research/01-environment.md:279-283]` | **Konfigurationsänderungen sind in dieser Sitzung verboten.** Der Pi-Adapter wird gegen die **dokumentierte** Pi-API gebaut und per **Extension-Contract-Test** (ohne echten Gateway) verifiziert; die echte End-to-End-Verifikation ist ein **späterer, menschlich freizugebender** Schritt. |

---

## 10. Signing und Notarisation — ehrlich bewertet

### 10.1 Was die Fakten sagen

| Plattform | Anforderung | Beleg |
|---|---|---|
| **macOS** | Distribution außerhalb des App Stores erfordert **Developer ID**-Signierung mit **Hardened Runtime**, **secure timestamp** und **Notarisation** via `notarytool` + `stapler`. Mitgliedschaft: **99 USD/Jahr**. Seit 2023 können `altool`/Xcode ≤ 13 nicht mehr hochladen. | `[QUELLE: docs/research/04-cross-platform.md:287, 503]` |
| **macOS ARM64** | `codesign` **vor** dem Lauf erforderlich | `[QUELLE: docs/research/04-cross-platform.md:432]` |
| **Windows** | Authenticode ist **optional für die Ausführung**, aber **SmartScreen** warnt ohne Reputation („If there's no reputation, the item is marked as a higher risk and presents a warning"). Seit **2023-06-01** müssen private Code-Signing-Schlüssel in einem **Hardware-Kryptomodul** (FIPS 140-2 L2) erzeugt/gespeichert/verwendet werden → **kein `.pfx` in CI-Secrets**, sondern Cloud-Signing-Dienst oder Hardware-Token. | `[QUELLE: docs/research/04-cross-platform.md:288, 504, 513, 524]` |
| **Linux** | kein OS-Signing; `.tar.gz`/AppImage/deb + Checksummen | `[QUELLE: docs/research/04-cross-platform.md:289]` |

### 10.2 Entscheidung

> **Für den MVP ist Signing/Notarisation KEIN Release-Gate.**

**Begründung, die nicht beschönigt:**
- Der MVP liefert **keine** selbständig lauffähigen Binaries. Die Artefakte sind (a) npm-Pakete für Pi, (b) ein **gebündeltes JS-Artefakt** für OMP, (c) Quellcode. Ein JS-Bundle auf Node/Bun braucht **keine** Code-Signatur, um zu laufen.
- Notarisation ist **nur** für macOS-Distribution **außerhalb** des App Stores relevant und setzt Apple-Developer-Program-Mitgliedschaft voraus (99 USD/Jahr) — **das ist eine Budget- und Beschaffungsfrage, die den MVP nicht blockieren darf.** `[QUELLE: docs/research/04-cross-platform.md:287]`
- Ein Windows-Cloud-Signing-Dienst, der von einem GitHub-Runner aus funktioniert, ist **eine eigene Beschaffungsaufgabe** — sie darf nicht als MVP-Gate eingeführt werden, solange sie nicht beauftragt ist. `[QUELLE: docs/research/04-cross-platform.md:288]`

**Was stattdessen gilt (verbindlich):**

1. **Harte Zusage in der Doku:** „MCO ist im MVP **nicht** signiert und **nicht** notarisiert. Auf macOS kann Gatekeeper beim ersten Start nachfragen; auf Windows kann SmartScreen warnen. Beides ist erwartetes Verhalten und **kein** Fehlerindikator." — **Diese Aussage muss in README und Install-Doku stehen.** Es gibt keine Gatekeeper-/SmartScreen-Umgehung und keinen Notarization-Sketch.
2. **Trigger für die Umstellung zum Gate** (sobald eines eintrifft): (a) MCO liefert ein eigenständiges Binary/Installer aus, (b) MCO wird außerhalb des App Stores an Endnutzer verteilt (macOS), (c) die SmartScreen-Warnung wird als Supportproblem gemeldet. `[INFERENZ]`
3. **Der Signing-Workflow gehört in einen separaten Release-Workflow**, nicht in die PR-CI. `[QUELLE: docs/research/04-cross-platform.md:472]`
4. **Wenn Signing später kommt:** pro Ziel auf dem Ziel-OS bauen und **auf dem Ziel testen**; macOS auf dem **ältesten** unterstützten macOS bauen. `[QUELLE: docs/research/04-cross-platform.md:282, 470]`
5. **Linux:** Checksummen veröffentlichen. `[QUELLE: docs/research/04-cross-platform.md:289]`

---

## 11. Restliche offene Punkte (echte menschliche Entscheidungen)

| ID | Offener Punkt | Warum nicht entscheidbar | Vorschlag |
|---|---|---|---|
| **N1** | Welcher **Bundler** für die OMP-Extension? (`esbuild`, `rollup`, `bun build --compile` ist keine Option — es erzeugt ein Binary, nicht ein Bundle) | Erfordert Installation; Entscheidung über Toolchain-Treiber. | `esbuild` oder `rollup`; Kriterien: ESM-Eingang, Single-File, kein dynamischer Import externer Pakete, deterministische Ausgabe, keine nativen Addons. **Entscheidung braucht Installationsfreigabe.** |
| **N2** | Wird der **dateibasierte Store** tatsächlich implementiert, oder reicht `node:sqlite` + `better-sqlite3`? | Bun-`node:sqlite`-Verfügbarkeit ist aus den Quellen **nicht belegt**, und Bun ist auf diesem Host **nicht testbar**. | **Ja, implementieren.** Er ist die einzige Absicherung, dass OMP (Bun) und Pi (Node) beide MVP-pflichtig bleiben (D3). |
| **N3** | **Verteilungskanal** der npm-Pakete: öffentliche npm-Registry, GitHub Packages oder ein privates Repository? | Der GitHub-Token hat `repo`-Scope; `gh` ist verfügbar. Eine Veröffentlichung in die öffentliche npm-Registry ist eine **Sichtbarkeitsentscheidung**. | **Private Registry oder GitHub Packages** für den MVP, öffentlich erst bei bewusster Freigabe. |
| **N4** | **Paketnamen**: `@mco/*` (scoped) oder unscoped `mco-core` etc.? | Die Verfügbarkeit unscoped-Namen auf npm ist unbekannt. | Scoped `@mco/*` — mit Prüfung der Scope-Verfügbarkeit. |
| **N5** | Wird der **eigene MCO-Prozess** (CLI/Server) im MVP gebaut? | D2 beschränkt den MVP auf native Extensions; der eigene Prozess ist im Ticket-Fragekatalog genannt, aber nicht in D2/D3/D6 vorgesehen. | **Nein für den MVP.** `mco-benchmarks` ist die einzige CLI. |
| **N6** | **Node-Version in der CI-Matrix**: `[22.x, 24.x]` (mein Vorschlag) oder `[24.x, 26.x]` (Research-Vorschlag)? | Trade-off: 22 deckt den Floor ab, 26 ist das aktuelle Active-LTS. | `[22.x, 24.x]` release-blockierend, `26.x` nightly, bis 26 länger etabliert ist. |
| **N7** | **Signing-Budget**: 99 USD/Jahr Apple Developer Program + Windows-Cloud-Signing — beauftragen? | Budgetfrage des Menschen. | **Nein für den MVP** (§10.2), mit dokumentierter Auslösebedingung. |
| **N8** | Wie wird der **manuelle Windows-Client-Test** organisatorisch sichergestellt (wer, wie oft, wo protokolliert)? | Organisatorisch; ohne benannte Person bleibt M2 ungültig. | Benannte Person + Fälligkeit + Ort der Protokolle festlegen, **bevor** ein Release „Windows 10/11 unterstützt" behauptet. |
| **N9** | Soll der Original-Store **standardmäßig im Analyse-Modus** überhaupt angelegt werden (Platzbedarf, DSGVO) oder erst beim ersten `apply`? | D2 setzt Analyse-only für den MVP; die Speicherung von Originalinhalten ist eine Datenhaltungsentscheidung. | **Im Analyse-Modus wird nichts persistiert.** Der Store entsteht erst im `apply`-Modus. |
| **N10** | **Config-Format**: JSONC selbst parsen (dependency-frei) oder eine YAML-/TOML-Dependency aufnehmen? | Trade-off Dependency-Anzahl vs. Bedienkomfort. | **JSONC selbst parsen** — dependency-freier Kern ist der wichtigere Hebel. |
| **N11** | Werden **Config-Dateien** in einem synchronisierten Ordner (OneDrive/Dropbox) zugelassen? | Der **Store** ist dort verboten; die **Config** ist unkritisch, aber Nutzer werden es versuchen. | Config ja (mit Warnung), Store nein (hart). |
| **N12** | **Signatur/Verifikation** der npm-Pakete (Provenance-Attestierung) — im MVP? | Supply-Chain-Härtung vs. Aufwand. | **Nein** für den MVP, aber `npm publish` mit `--provenance` ist im Release-Workflow vorgesehen, sobald die Registry es unterstützt. `[INFERENZ]` |

---

## 12. Verworfene Alternativen

| Alternative | Verworfen weil |
|---|---|
| **Bun als gemeinsame Laufzeit des Kerns** | Bun ist nur in `omp.exe` eingebettet, nicht auf PATH, nicht testbar auf diesem Host; Bun bringt `bun:sqlite` statt `node:sqlite`; der Kern soll in Node (Pi, CLI, CI) und Bun (OMP) laufen. `[MESSUNG: docs/research/01-environment.md:121, 297]` |
| **`bun build --compile` als OMP-Distribution** | Erzeugt ein eigenständiges Binary, nicht das, was eine OMP-Extension braucht; Bun-Adoption invalidiert zudem die Node-Prämisse. `[QUELLE: docs/research/04-cross-platform.md:207]` |
| **CJS als kanonisches Format** | ESM ist in beiden Hosts nativ; CJS-Interop erzeugt `default`-Fallstricke und verhindert Top-Level-await. `[INFERENZ]` |
| **Dual-Publish überall** | Für `mco-core`/`mco-config`/`mco-benchmarks` gibt es im MVP keine CJS-Konsumenten; Dual-Publish verdoppelt die Testmatrix ohne Nutzen. |
| **`better-sqlite3` als Primär-Store** | Native Addon → Prebuild-Matrix, und aus einem SEA-VFS nicht ladbar; `node:sqlite` überlebt SEA-Bundling ohne Temp-Datei-Extraktion. `[QUELLE: docs/research/04-cross-platform.md:197, 322]` |
| **Nur `node:sqlite`, kein dateibasierter Fallback** | Bun-`node:sqlite` ist unbelegt; ohne Fallback wäre OMP (MVP-pflichtig) gefährdet. `[INFERENZ]` |
| **SQLite als Config-Speicher** | Overkill; kollidiert mit dem Sync-Folder-Verbot und dem WAL-Verbot bei Netzwerkpfaden. |
| **YAML als Config-Format** | Extra-Dependency in einem Kern, der in einen self-contained Bun-Host geladen wird; außerdem nutzen die beiden Hosts ohnehin unterschiedliche Formate (OMP YAML, Pi JSON). `[MESSUNG: docs/research/01-environment.md:125, 251-260]` |
| **npm-Paket für die OMP-Extension** | OMP ist ein self-contained Bun-Binary ohne externe Node-Installation; eine zur Laufzeit aufgelöste `node_modules`-Abhängigkeit ist fragil. Die Extension wird **gebündelt**. `[MESSUNG: docs/research/01-environment.md:121]` |
| **Verzicht auf macOS x64 (Experimental-Tier) einführen** | D3 fordert macOS **ARM64 + x64**; das Weglassen wäre eine stille Zielverkleinerung. Der Experimental-Tier wird **dokumentiert und mit einem eigenen release-blockierenden Job** abgefangen. `[QUELLE: docs/research/04-cross-platform.md:181-182; D3]` |
| **`ubuntu-latest` / `macos-latest` ungepinnt** | `ubuntu-latest` wandert auf 26.04 und würde den glibc-Floor verschieben; `macos-latest` ist arm64 — wer Intel annimmt, irrt. Versionen pinnen. `[QUELLE: docs/research/04-cross-platform.md:50, 53]` |
| **CI-Matrix ohne manuellen Windows-Client-Test** | D3 sagt explizit: Server-Runner ist kein Windows-Client-Nachweis. Die Matrix bleibt ein Proxy; die Client-Evidenz kommt aus dem manuellen Test. `[QUELLE: docs/planning/decision-intake.md:20]` |
| **Signing/Notarisation als MVP-Release-Gate** | Erfordert Budget (99 USD/Jahr) und eine Windows-Cloud-Signing-Beschaffung, ohne Nutzen für JS-Artefakte. Wird als **dokumentierte Lücke** mit Auslösebedingung geführt. `[QUELLE: docs/research/04-cross-platform.md:287-288]` |
| **OS-Service/Daemon-Installation** | Windows braucht SCM-Protokoll + Shim + Admin-Rechte, macOS `launchd`, Linux `systemd` + `enable-linger` — drei Implementierungen. Der MVP braucht keinen Service. `[QUELLE: docs/research/04-cross-platform.md:412-420]` |
| **Node-SEA als primäre MVP-Distribution** | SEA ist „Stability 1.1 — Active development"; Native Addons sind aus dem VFS nicht ladbar; `vercel/pkg` ist deprecated. Für den MVP reichen npm-Pakete + ein JS-Bundle. `[QUELLE: docs/research/04-cross-platform.md:190-200]` |
| **`fail-fast: true` in der Matrix** | Ein fehlschlagendes OS darf die anderen nicht verdecken — sonst fällt genau das fragile macOS-x64-Ziel stillschweigend weg. `[QUELLE: docs/research/04-cross-platform.md:140]` |

---

## 13. Entscheidungsvorschlag

MCO läuft als **TypeScript-Kern auf Node ≥ 22**, wobei **Node 24 LTS** die Referenz- und **Node 26 LTS** das Testziel ist und der Kern **version-agnostisch** bleibt (keine API oberhalb Node 22, `engines`-Feld nur als Kompatibilitäts-*Deklaration* in `mco-config`, plus Laufzeit-Check), weil OMP als **self-contained Bun-Binary** und Pi als **Node ≥ 22.19** laufen — der Kern muss in beiden Dialekten ohne Build-Schritt funktionieren, was `node:sqlite` und Bun-spezifische APIs als harte Risiken markiert und einen **dateibasierten Store als garantierten Notfallpfad** erzwingt; das Modulformat ist **ESM** für `mco-core`/`mco-config`/`mco-benchmarks` und **Dual-Publish** für die Adapter, der Original-Store liegt hinter einem **SQLite-freien `OriginalStore`-Interface** mit drei Backends (`node:sqlite` primär, `better-sqlite3` als Prebuild-Fallback, Dateien als Notfallpfad), nutzt **WAL nur bei bestätigtem Pragma-Rückgabewert**, **keinen** Single-Writer-Timeout-Fehler, **nie** einen synchronisierten Ordner, **lowercase-Hex**-Hash-IDs gegen Case-Insensitivity-Kollisionen und Retry-Helper um `rename`/`unlink` wegen `EPERM`/`EBUSY` unter Windows sowie `MAX_PATH` (260 Zeichen) durch kurze Schlüssel und flache Pfade; die Konfiguration liegt als **dependency-frei selbstgeparstes JSONC** unter `%APPDATA%`/`$XDG_CONFIG_HOME`/`~/Library/Application Support` mit `MCO_*`-Env-Overrides; die Distribution ist ein **npm-Workspace-Monorepo** (`mco-core`, `mco-adapter-omp`, `mco-adapter-pi`, `mco-benchmarks`, `mco-config`) mit **null Runtime-Dependencies** im Kern, wobei die OMP-Extension den Kern **gebündelt** mitbringt (weil OMP keine externe Node-Installation hat) und Pi ihn über Extension-Discovery und das bestehende `settings.json#packages`-Mechanismus bezieht; die **CI-Matrix** hat `windows-latest`, `ubuntu-24.04`, `macos-latest` und `macos-15-intel` als **release-blockierend** (macOS x64 läuft in **jedem** PR, weil Node es als Experimental-Tier führt und upstreamseitig keine Releases blockieren würde), `ubuntu-22.04`, `ubuntu-24.04-arm` und `windows-11-arm` als Nightly mit `continue-on-error`, `fail-fast: false`, `pwsh`-sichere `node scripts/*.mjs`-Schritte und Node 22/24; die **„Server-Runner ist kein Windows-Client-Nachweis"-Lücke** wird durch vier Ebenen adressiert — Windows-spezifische Smoke-Tests im PR, eine **dokumentierte manuelle Windows-10/11-Client-Matrix**, einen optionalen selbstgehosteten Windows-Client-Runner in Phase 2 und eine ehrliche Doku-Aussage —, wobei eingeräumt wird, dass im MVP nur die **manuelle** Matrix echte Client-Evidenz liefert; **Signing und Notarisation sind ausdrücklich kein MVP-Gate**, sondern eine dokumentierte Lücke mit benannten Auslösebedingungen; und der Toolchain-Stand ist ehrlich benannt: `node:test` und `node:sqlite` brauchen **keine** Installation, **`typescript` und ein Bundler sind die einzigen nötigen Installationen und blockieren pending Freigabe**, während die **Bun-Kompatibilität des Kerns auf diesem Host mangels installiertem Bun derzeit nicht testbar** ist.

---

## 14. Belege

| # | Beleg | Fundstelle |
|---|---|---|
| E1 | Kanonische menschliche Entscheidungen D1–D6, Qualitätsinvarianten, Erlaubnisgrenzen | Issue #2, Kommentar „Verbindliche menschliche Entscheidungen (D1–D6)", <https://github.com/mco-research/mco/issues/2#issuecomment-6771226771> |
| E2 | D2: native Extensions für OMP **und** Pi, primär `tool_result`, Kontext nur Analyse/Messung, HTTP-Proxy außerhalb des MVP, Schnittstellen gegen installierte Versionen verifizieren | `docs/planning/decision-intake.md:19` |
| E3 | D3: beide Agenten MVP-pflichtig; Reihenfolge Kern → OMP → Pi → gemeinsame Adapter-Contract-Tests; Windows 10/11 x64, Linux x64, macOS ARM64+x64, ohne WSL/Docker/VM; CI-Pflicht; „Ein Server-Runner ist kein Nachweis für die Unterstützung von Windows-10/11-Clients." | `docs/planning/decision-intake.md:20` |
| E4 | D6: Modulstruktur `mco-core`/`mco-adapter-omp`/`mco-adapter-pi`/`mco-benchmarks`/`mco-config`; `mco-core` = Kompression, Policies, Original-Verwaltung | `docs/planning/decision-intake.md:23` |
| E5 | D4: actual/calculated/estimated getrennt; Ziel ≥ 15 % tatsächliche Kostensenkung | `docs/planning/decision-intake.md:21` |
| E6 | Erlaubnisgrenzen: keine Installationen, kein Commit/Push/Merge, kein Produktionscode | `docs/planning/decision-intake.md:32` |
| E7 | OMP: `omp/18.18.6`, self-contained Bun-Binary, `Bun v1.4.4`, kein externes Node/Bun; Config-Verzeichnis `~/.omp/agent`; YAML-Config mit Projekt-Overlay | `docs/research/01-environment.md:119-125` (Messung) |
| E8 | OMP-Extension-Form und Discovery-Wurzeln (`<cwd>/.omp/extensions`, `~/.omp/agent/extensions`, `--extension`, `--hook`, `--plugin-dir`) | `docs/research/01-environment.md:210` (Messung) |
| E9 | OMP-Event-Surface (`before_provider_request`, `context`, `tool_result`, `tool_call`, `after_provider_response`; **kein** `before_provider_headers`) | `docs/research/01-environment.md:212-213` (Messung) |
| E10 | Pi: `0.85.1`, npm global, `engines.node >= 22.19.0`, Config `~/.pi/agent`, `settings.json` mit `packages`-Mechanismus, `.ts`-Extensions | `docs/research/01-environment.md:242-259` (Messung) |
| E11 | Pi-`tool_result`-Rewrites **persistieren** in die Session-JSONL → Original muss vor dem Patch gespeichert werden | `docs/research/03-integration-surfaces.md:166, 227` (Messung) |
| E12 | Pi ist aktuell **nicht funktionsfähig** (totes `localhost:2099`, Schlüssel `M005`) | `docs/research/01-environment.md:279-283` (Messung) |
| E13 | Host-Toolchain: Node 24.18.0, npm 12.0.2, pnpm fehlt, corepack 0.35.0, Bun **nicht** auf PATH, Python 3.12.10, uv 0.12.2 | `docs/research/01-environment.md:293-300` (Messung) |
| E14 | Runner-Labels und Architekturen; `macos-latest` = **arm64**; `windows-latest` = Windows Server 2025; `macos-15-intel`/`macos-26-intel`; `ubuntu-24.04-arm`; `windows-11-arm` | `docs/research/04-cross-platform.md:36-53` |
| E15 | Node-Versionen auf Runnern; Windows-Default-Shell `pwsh`; Windows-Runner als Admin mit deaktiviertem UAC | `docs/research/04-cross-platform.md:58-67` |
| E16 | Matrix-Limit 256 Jobs; Free-Plan 20 Jobs / max. 5 macOS; macOS ~10× Linux-Preis; 6 h/Job | `docs/research/04-cross-platform.md:71-75` |
| E17 | Vorgeschlagene Matrix + Regeln (fail-fast false, pinnen, Intel-Mac bevorzugen, ARM continue-on-error, `node`-Schritte) | `docs/research/04-cross-platform.md:79-144` |
| E18 | Node-Release-Linien v20–v27, Status/EOL; Empfehlung 24/26 | `docs/research/04-cross-platform.md:150-163` |
| E19 | OS-Tier-Tabelle: Windows x64 Tier 1 (≥ Win10/Server 2016), Linux x64/arm64 Tier 1 (glibc ≥ 2.34), macOS arm64 Tier 1 (≥ 13.5), **macOS x64 Experimental** | `docs/research/04-cross-platform.md:165-177` |
| E20 | Experimental-Tier-Definition und Node-Empfehlung; Mitigation (Patch pinnen, `macos-15-intel` je PR, Tier ehrlich dokumentieren) | `docs/research/04-cross-platform.md:179-186` |
| E21 | glibc-Floor 2.34 und `libatomic` ab Node 25; offizielle Binaries für alle vier Ziele | `docs/research/04-cross-platform.md:183-185` |
| E22 | SEA: Stability 1.1, `useCodeCache`/`useSnapshot` bei Cross-Assembly aus, nur Built-ins ladbar, Native Addons nicht aus VFS ladbar, `vercel/pkg` deprecated | `docs/research/04-cross-platform.md:190-200` |
| E23 | `better-sqlite3@13.0.3`: Node-API, 8 Prebuilds, **kein** `install`/`postinstall`-Script, npm-11-Allowlist unkritisch; node-gyp-Toolchain-Anforderungen | `docs/research/04-cross-platform.md:213-221` |
| E24 | npm-Ordner/MAX_PATH/Case-Sensitivity/Locking-Tabelle; praktische Regeln (kurzer Root, `node:path`+`node:url`, Retry-Helper) | `docs/research/04-cross-platform.md:225-243` |
| E25 | Wheel-Lücken: `torch` ohne macOS x64/Windows arm64; `onnxruntime` ohne macOS x64; „compiles at install time" inakzeptabel | `docs/research/04-cross-platform.md:302-308` |
| E26 | `node:sqlite` vs. `better-sqlite3` vs. `sqlite3`; Empfehlung `node:sqlite` hinter Interface, RC-Risiko, `better-sqlite3` als Fallback | `docs/research/04-cross-platform.md:316-322` |
| E27 | WAL: persistent, kein Netzs-FS, **Pragma liefert vorherigen Modus zurück statt zu scheitern**, Autocheckpoint 1000 Seiten, Page-Size fix; Windows-Locking anders; **Sync-Ordner verboten** | `docs/research/04-cross-platform.md:326-334` |
| E28 | Pfadkonventionen pro OS (App-Daten, Config, State, Cache, Sockets); XDG-MUST-Regeln; Apple-Regeln; lazy auflösen | `docs/research/04-cross-platform.md:336-351` |
| E29 | Zeilenenden, Case-Sensitivity (Windows/macOS unsensitiv), Rename/Delete offener Dateien, Locking; `.gitattributes`- und Fixture-Regeln | `docs/research/04-cross-platform.md:353-368` |
| E30 | Windows-Signale: `SIGTERM` nicht zugestellt, `SIGHUP` bei Konsolenschließung mit ~10 s; Kontrollkanal-Empfehlung; `wal_checkpoint(TRUNCATE)` vor Shutdown; bounded/idempotent | `docs/research/04-cross-platform.md:383-392` |
| E31 | `fs.watch`-Caveats, inotify-Limits, chokidar-Empfehlung, Rescan statt Vertrauen | `docs/research/04-cross-platform.md:396-402` |
| E32 | Firewall-Prompt bei Wildcard-Bind; Nicht-Admin bekommt Block-Regel; nur `127.0.0.1`/`::1` | `docs/research/04-cross-platform.md:404-408` |
| E33 | Proxy-Handling `--use-env-proxy`, keine WinINET-Registry-Integration | `docs/research/04-cross-platform.md:409` |
| E34 | Service-Installation je OS; Empfehlung Vordergrund-CLI statt OS-Service | `docs/research/04-cross-platform.md:412-420` |
| E35 | Kompatibilitätsmatrix je Komponente und Ziel | `docs/research/04-cross-platform.md:424-446` |
| E36 | „Do not put ML in MCO's core or its sidecar" | `docs/research/04-cross-platform.md:453` |
| E37 | Risikorangliste R1–R14 (macOS x64 Experimental, Signing, MAX_PATH, `node:sqlite`-RC, glibc/`libatomic`, Firewall, Windows 10 EOL, `node:sqlite` kompilierbar aus) | `docs/research/04-cross-platform.md:466-481` |
| E38 | Signing/Notarisation: Apple Developer ID + Hardened Runtime + `notarytool`/`stapler`, 99 USD/Jahr; Windows HSM-Pflicht seit 2023-06-01, SmartScreen-Warnung; Linux nur Checksummen; Signing in separatem Release-Workflow | `docs/research/04-cross-platform.md:287-289, 472` |
| E39 | Empfehlungen des Research-Dokuments (Runtime 24→26, npm+SEA, `node:sqlite`+Fallback, Control-Channel-Shutdown, Loopback-only, chokidar, CI-Matrix, Signing als Release-Voraussetzung) | `docs/research/04-cross-platform.md:555-565` |
| E40 | Adapter-Contract-Anforderung: gemeinsame Contract-Tests für OMP und Pi (D3-Reihenfolge) | `docs/planning/decision-intake.md:20` |
| E41 | Cache-Spine-Regeln: `tools[]`, `model`, Bilder, Thinking-Blöcke nicht anfassen; deterministische Kompression; `tool_result` als stabilster Ort | `docs/research/03-integration-surfaces.md:238-243, 277-288` |
| E42 | Provider-Header-Sensitivitätsliste (`authorization, cookie, set-cookie, proxy-authorization, x-api-key`) | `docs/research/03-integration-surfaces.md:205` |
| E43 | OMP-MCP-/Konfigurationsrealität: `~/.omp/agent` mit `config.yml`, `models.yml`, `mcp.json`, `RULES.md`, `sessions/`, `blobs/` | `docs/research/01-environment.md:124` (Messung) |
